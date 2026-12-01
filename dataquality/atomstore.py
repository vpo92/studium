"""Magasin SQLite des entités atomisées, clusters et jobs d'atomisation.

SQLite (mode WAL) car le pipeline tourne dans un worker en arrière-plan
(écrivain) pendant que l'interface Streamlit lit et édite les entités :
DuckDB, mono-écrivain, ne le permet pas. La base analytique
`data/fields.duckdb` reste la source des valeurs/occurrences/refs.

Les valeurs sont dédoublonnées par champ (une ligne `atoms` par
(field, value)) : une correction manuelle sur une valeur s'applique donc
d'office à toutes ses occurrences — la table `occurrences` de DuckDB fait
le lien avec les individus (`reference`).
"""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

DB_PATH = Path(__file__).resolve().parent / "data" / "atomisation.sqlite"

ENTITY_TYPES = [
    "Fait",
    "Lieu",
    "Moment",
    "PersonnePhysique",
    "PersonneMorale",
    "Document",
]

SCHEMA = """
CREATE TABLE IF NOT EXISTS atom_jobs (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    field         TEXT NOT NULL,
    scope         TEXT NOT NULL CHECK (scope IN ('sample','full')),
    sample_size   INTEGER,
    status        TEXT NOT NULL DEFAULT 'queued'
                  CHECK (status IN ('queued','running','stopping','stopped',
                                    'done','error')),
    phase         TEXT NOT NULL DEFAULT 'passe1'
                  CHECK (phase IN ('passe1','passe2')),
    total         INTEGER DEFAULT 0,
    processed     INTEGER DEFAULT 0,
    n_rules       INTEGER DEFAULT 0,
    n_residu      INTEGER DEFAULT 0,
    n_clusters    INTEGER DEFAULT 0,
    pid           INTEGER,
    message       TEXT,
    stop_requested INTEGER NOT NULL DEFAULT 0,
    created_at    TEXT,
    started_at    TEXT,
    updated_at    TEXT,
    finished_at   TEXT
);

CREATE TABLE IF NOT EXISTS atoms (
    field       TEXT NOT NULL,
    value       TEXT NOT NULL,
    status      TEXT NOT NULL CHECK (status IN ('regle','residu','manuel')),
    entities    TEXT NOT NULL DEFAULT '[]',   -- JSON [{type,label,uncertain,source}]
    flags       TEXT NOT NULL DEFAULT '{}',   -- JSON {uncertain_whole, unbalanced, ...}
    cluster_id  INTEGER,
    occurrences INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT,
    PRIMARY KEY (field, value)
);
CREATE INDEX IF NOT EXISTS idx_atoms_cluster ON atoms(cluster_id);

CREATE TABLE IF NOT EXISTS clusters (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    field          TEXT NOT NULL,
    representative TEXT NOT NULL,
    n_members      INTEGER NOT NULL DEFAULT 0,
    sum_occ        INTEGER NOT NULL DEFAULT 0,
    llm_status     TEXT NOT NULL DEFAULT 'ready', -- prêt pour la future passe LLM
    created_at     TEXT
);
CREATE INDEX IF NOT EXISTS idx_clusters_field ON clusters(field);

CREATE TABLE IF NOT EXISTS atom_audit (
    id      INTEGER PRIMARY KEY AUTOINCREMENT,
    field   TEXT NOT NULL,
    value   TEXT NOT NULL,
    action  TEXT NOT NULL,
    before  TEXT,
    after   TEXT,
    ts      TEXT
);

-- Gazettes des lieux dérivées du corpus lui-même (valeurs birthPlace /
-- diocese / university uniquement — jamais les blocs metadata.*),
-- utilisées par la passe 1 pour typer les lieux entre parenthèses.
CREATE TABLE IF NOT EXISTS gaz_places (
    norm  TEXT PRIMARY KEY,   -- clé normalisée (minuscules, chaînage épuré)
    label TEXT NOT NULL,      -- forme canonique la plus fréquente
    freq  INTEGER NOT NULL DEFAULT 0
);
"""


def connect(path: Path | str = DB_PATH) -> sqlite3.Connection:
    """Connexion WAL : écrivain unique (worker) + lectures/éditions UI.

    `check_same_thread=False` : le cache de ressources Streamlit partage la
    connexion entre les threads des sessions ; WAL + busy_timeout couvrent
    la concurrence réelle (worker détaché = autre processus).
    """
    conn = sqlite3.connect(str(path), timeout=30, isolation_level=None,
                           check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    conn.execute("PRAGMA busy_timeout=15000")
    return conn


def init(path: Path | str = DB_PATH) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = connect(path)
    conn.executescript(SCHEMA)
    conn.close()


# ---------------------------------------------------------------- jobs

def create_job(conn, field: str, scope: str, sample_size: int | None) -> int:
    cur = conn.execute(
        """INSERT INTO atom_jobs(field, scope, sample_size, status, created_at, updated_at)
           VALUES(?,?,?,?, datetime('now'), datetime('now'))""",
        [field, scope, sample_size, "queued"],
    )
    return cur.lastrowid


def get_job(conn, job_id: int):
    return conn.execute("SELECT * FROM atom_jobs WHERE id=?", [job_id]).fetchone()


def running_job_for_field(conn, field: str):
    return conn.execute(
        """SELECT * FROM atom_jobs
           WHERE field=? AND status IN ('queued','running','stopping')
           ORDER BY id DESC LIMIT 1""",
        [field],
    ).fetchone()


def request_stop(conn, job_id: int) -> None:
    conn.execute(
        "UPDATE atom_jobs SET stop_requested=1, updated_at=datetime('now') WHERE id=?",
        [job_id],
    )


def mark_resumable(conn, job_id: int) -> None:
    """Re-puts a stopped/error job back in the queue (worker relaunched by the UI)."""
    conn.execute(
        """UPDATE atom_jobs SET status='queued', stop_requested=0,
                  message=NULL, updated_at=datetime('now') WHERE id=?""",
        [job_id],
    )


# ---------------------------------------------------------------- atoms

def upsert_atoms(conn, rows) -> None:
    """rows: iterable of (field, value, status, entities_list, flags_dict, occurrences)."""
    conn.executemany(
        """INSERT INTO atoms(field, value, status, entities, flags, occurrences, updated_at)
           VALUES(?,?,?,?,?,?, datetime('now'))
           ON CONFLICT(field, value) DO UPDATE SET
               status=excluded.status,
               entities=excluded.entities,
               flags=excluded.flags,
               occurrences=excluded.occurrences,
               updated_at=excluded.updated_at
           WHERE atoms.status != 'manuel'""",
        [
            (f, v, st, json.dumps(ent, ensure_ascii=False),
             json.dumps(fl, ensure_ascii=False), occ)
            for (f, v, st, ent, fl, occ) in rows
        ],
    )


def save_manual_edit(conn, field: str, value: str, entities, old_entities) -> None:
    conn.execute("BEGIN")
    try:
        conn.execute(
            """UPDATE atoms SET status='manuel', entities=?, updated_at=datetime('now')
               WHERE field=? AND value=?""",
            [json.dumps(entities, ensure_ascii=False), field, value],
        )
        conn.execute(
            """INSERT INTO atom_audit(field, value, action, before, after, ts)
               VALUES(?,?,?,?,?, datetime('now'))""",
            [field, value, "edition_manuelle",
             json.dumps(old_entities, ensure_ascii=False),
             json.dumps(entities, ensure_ascii=False)],
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


def reset_field_atoms(conn, field: str) -> None:
    """Efface les entités ET clusters d'un champ (relance à zéro)."""
    conn.execute(
        """DELETE FROM atoms WHERE field=? AND status != 'manuel'""", [field]
    )
    conn.execute("DELETE FROM clusters WHERE field=? AND llm_status='ready'", [field])
    conn.execute("UPDATE atoms SET cluster_id=NULL WHERE field=? AND cluster_id IS NOT NULL", [field])
