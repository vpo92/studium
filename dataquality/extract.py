#!/usr/bin/env python3
"""Extracteur des champs porteurs de valeur (`*.value`) de Studium.

Lit les fiches individus de la base MongoDB (lecture seule, streaming),
extrait chaque couple (chemin du champ, valeur brute) et le lien vers la
fiche (`reference`), puis consolide le tout dans une base analytique
DuckDB locale.

Les blocs `metadata.*` / `meta.*` sont ignorés : seules les valeurs
métier portées par les clés `value` sont conservées.

Usage :
    python extract.py                       # corpus complet -> data/fields.duckdb
    python extract.py --limit 1000          # test sur 1000 fiches
    python extract.py --append              # ajoute aux tables existantes
    python extract.py --mongo-uri mongodb://hote:27017 --db studium --collection prosopography

Source never modified : la base MongoDB n'est ouverte qu'en lecture.
"""

from __future__ import annotations

import argparse
import os
import sys
import time
from pathlib import Path

import duckdb
from pymongo import MongoClient

# Clés techniques à ne jamais parcourir.
# `meta` / `metadata` portent les annotations internes (dates, lieux, liens…)
# et ne sont pas des valeurs métier ; `raw` est le texte brut de la fiche.
SKIP_KEYS = {"_id", "meta", "metadata", "raw"}

DEFAULT_MONGO_URI = os.environ.get(
    "MONGODB_URI", "mongodb://studium_mongo:27017"
)
DEFAULT_DB = os.environ.get("MONGODB_DB", "studium")
DEFAULT_COLLECTION = "prosopography"
DEFAULT_OUT = Path(__file__).resolve().parent / "data" / "fields.duckdb"

FLUSH_EVERY = 50_000  # occurrences bufferisées avant COPY vers DuckDB


def collect_value_fields(doc: dict) -> list[tuple[str, object]]:
    """Retourne [(chemin, valeur_brute)] pour chaque clé `value` du document.

    La notation `[]` marque le passage dans un tableau :
    `identity.status[].value`. Les blocs `meta`/`metadata` sont ignorés.
    """
    out: list[tuple[str, object]] = []

    def walk(obj: object, prefix: str, depth: int) -> None:
        if depth > 12:  # garde-fou, la profondeur réelle max observée est ~5
            return
        if isinstance(obj, dict):
            for key, child in obj.items():
                if key in SKIP_KEYS:
                    continue
                path = f"{prefix}.{key}" if prefix else key
                if key == "value":
                    out.append((path, child))
                else:
                    walk(child, path, depth + 1)
        elif isinstance(obj, list):
            for item in obj:
                walk(item, f"{prefix}[]" if prefix else "[]", depth + 1)

    walk(doc, "", 0)
    return out


def normalize_value(value: object) -> str | None:
    """Valeur brute conservée telle quelle ; les scalaires non-texte sont
    sérialisés en JSON pour rester comparables dans DuckDB."""
    if value is None:
        return None
    if isinstance(value, str):
        return value
    import json

    return json.dumps(value, ensure_ascii=False, sort_keys=True)


def connect_source(uri: str, db_name: str, collection: str, limit: int | None):
    client = MongoClient(uri, serverSelectionTimeoutMS=10_000)
    client.admin.command("ping")  # échoue vite si la source est injoignable
    coll = client[db_name][collection]
    total = coll.estimated_document_count()
    projection = {"raw": 0}  # le texte brut de la fiche n'est pas un champ *.value
    find = coll.find({}, projection)
    cursor = find.limit(limit).batch_size(500) if limit else find.batch_size(500)
    return client, cursor, min(total, limit) if limit else total


def init_schema(conn: duckdb.DuckDBPyConnection, append: bool) -> None:
    if not append:
        conn.execute("DROP TABLE IF EXISTS occurrences")
        conn.execute("DROP TABLE IF EXISTS field_values")
        conn.execute("DROP TABLE IF EXISTS fields")
        conn.execute("DROP TABLE IF EXISTS extraction_meta")
    conn.execute(
        """CREATE TABLE IF NOT EXISTS occurrences (
            field     VARCHAR,
            value     VARCHAR,
            reference VARCHAR
        )"""
    )
    conn.execute(
        """CREATE TABLE IF NOT EXISTS extraction_meta (
            key   VARCHAR PRIMARY KEY,
            value VARCHAR
        )"""
    )


def build_aggregates(conn: duckdb.DuckDBPyConnection) -> None:
    """Table dédupliquée (champ, valeur) + synthèse par champ."""
    conn.execute("DROP TABLE IF EXISTS field_values")
    conn.execute(
        """CREATE TABLE field_values AS
        SELECT field,
               value,
               COUNT(*)              AS occurrences,
               LIST(DISTINCT reference) AS refs
        FROM occurrences
        GROUP BY field, value"""
    )
    conn.execute("DROP TABLE IF EXISTS fields")
    conn.execute(
        """CREATE TABLE fields AS
        SELECT v.field,
               v.occurrences,
               v.distinct_values,
               o.distinct_references
        FROM (
            SELECT field,
                   SUM(occurrences) AS occurrences,
                   COUNT(*)         AS distinct_values
            FROM field_values
            GROUP BY field
        ) v
        JOIN (
            SELECT field, COUNT(DISTINCT reference) AS distinct_references
            FROM occurrences
            GROUP BY field
        ) o USING (field)
        ORDER BY v.occurrences DESC"""
    )


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Extrait les champs *.value de Studium vers DuckDB."
    )
    parser.add_argument(
        "--mongo-uri", default=DEFAULT_MONGO_URI,
        help=f"URI MongoDB (défaut : {DEFAULT_MONGO_URI})",
    )
    parser.add_argument("--db", default=DEFAULT_DB, help="Base source (défaut : studium)")
    parser.add_argument(
        "--collection", default=DEFAULT_COLLECTION,
        help=f"Collection des fiches individus (défaut : {DEFAULT_COLLECTION})",
    )
    parser.add_argument(
        "--out", type=Path, default=DEFAULT_OUT,
        help=f"Chemin de la base DuckDB (défaut : {DEFAULT_OUT})",
    )
    parser.add_argument(
        "--limit", type=int, default=None,
        help="Traite seulement les N premières fiches (tests)",
    )
    parser.add_argument(
        "--append", action="store_true",
        help="Ajoute aux tables existantes au lieu de reconstruire",
    )
    args = parser.parse_args(argv)

    args.out.parent.mkdir(parents=True, exist_ok=True)

    print(f"Source  : {args.mongo_uri}  base={args.db}  collection={args.collection}")
    print(f"Cible   : {args.out}")
    client, cursor, expected = connect_source(
        args.mongo_uri, args.db, args.collection, args.limit
    )
    print(f"Fiches à traiter : {expected}")

    conn = duckdb.connect(str(args.out))
    init_schema(conn, append=args.append)

    buffer: list[tuple[str, str | None, str]] = []
    docs = 0
    t0 = time.time()
    appender = conn.appender("occurrences")

    def flush() -> None:
        for row in buffer:
            appender.append_row(*row)
        appender.flush()
        buffer.clear()

    try:
        for doc in cursor:
            docs += 1
            reference = doc.get("reference")
            reference = str(reference) if reference is not None else str(doc.get("_id"))
            for path, raw_value in collect_value_fields(doc):
                buffer.append((path, normalize_value(raw_value), reference))
            if len(buffer) >= FLUSH_EVERY:
                flush()
                rate = docs / max(time.time() - t0, 1e-6)
                print(f"  {docs}/{expected} fiches ({rate:.0f}/s)", flush=True)
        flush()
    finally:
        appender.flush()
        client.close()

    elapsed = time.time() - t0
    print(f"Extraction : {docs} fiches, {elapsed:.1f}s")

    print("Consolidation des agrégats…")
    build_aggregates(conn)

    n_occ = conn.execute("SELECT COUNT(*) FROM occurrences").fetchone()[0]
    n_fields = conn.execute("SELECT COUNT(*) FROM fields").fetchone()[0]
    conn.execute(
        """INSERT OR REPLACE INTO extraction_meta VALUES
            ('generated_at', ?), ('source_uri', ?), ('source_db', ?),
            ('source_collection', ?), ('documents', ?), ('occurrences', ?)""",
        [
            time.strftime("%Y-%m-%dT%H:%M:%S"),
            args.mongo_uri, args.db, args.collection, str(docs), str(n_occ),
        ],
    )
    conn.execute("CHECKPOINT")
    conn.close()

    print(f"Base prête : {n_fields} champs, {n_occ} occurrences → {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
