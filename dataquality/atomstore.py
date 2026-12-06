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

# Types par défaut (liste initiale des « types cible » des entités extraites)
# avec leur couleur d'affichage ; ils sont semés dans `entity_types` au
# premier `init()` puis la table SQLite devient la source de vérité (onglet
# « 🏷️ Types cible » de l'interface).
DEFAULT_TYPE_COLORS = {
    "Fait": "#6b7280",
    "Lieu": "#2f9e44",
    "Moment": "#1971c2",
    "PersonnePhysique": "#7048e8",
    "PersonneMorale": "#e8590c",
    "Document": "#c2255c",
}

ENTITY_TYPES = list(DEFAULT_TYPE_COLORS)

# Amorce du mapping « champ *.value → relation » pour le modèle
# nœud/relations (verbe de l'arête sujet → entité). Semée une seule fois ;
# entièrement modifiable/étendu via l'onglet « 🔗 Relations ».
DEFAULT_FIELD_RELATIONS = {
    "identity.nameVariant[].value": ("aussi nommé(e)", None),
    "identity.gender[].value": ("genre", None),
    "identity.status[].value": ("qualité : est", None),
    "identity.datesOfActivity[].value": ("actif — date", "Moment"),
    "origin.birthPlace[].value": ("né(e) à", "Lieu"),
    "origin.diocese[].value": ("du diocèse de", "Lieu"),
    "curriculum.grades[].value": ("a obtenu le grade de", None),
    "curriculum.university[].value": ("a étudié à", None),
    "curriculum.universityCollege[].value": ("a étudié au collège de", None),
    "ecclesiasticalCareer.secularPosition[].value": ("fonction séculière", None),
    "professionalCareer.universityFunction[].value": ("fonction universitaire", None),
    "bibliography.workReferences[].value": ("cité dans l'ouvrage", "Document"),
    "bibliography.bookReferences[].value": ("cité dans le livre", "Document"),
    "bibliography.otherBases[].value": ("référencé dans", None),
    "relationalInsertion.familyNetwork[].value": ("lien familial", None),
    "relationalInsertion.studentProfessorRelationships[].value": ("élève ou maître de", None),
    "textualProduction.religion.opus[].manuscrits[].value": ("présent dans le manuscrit", "Document"),
}

# La fiche prosopographique a pour SUJET une PersonnePhysique identifiée par
# la `reference` racine du document MongoDB : c'est une propriété obligatoire
# du type, posée au schéma et portée par l'entité sujet (voir
# atomize.subject_entity).
SUBJECT_TYPE = "PersonnePhysique"
REFERENCE_PROP = {
    "name": "reference",
    "dtype": "texte",
    "required": True,
    "description": ("Identifiant de la fiche prosopographique (racine "
                    "`reference` du document MongoDB) ; toutes les entités "
                    "extraites de la fiche sont rattachées à ce sujet."),
}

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

-- Définition des « types cible » des entités extraites (onglet Types cible).
-- La table remplace la liste codée en dur : création/édition/suppression
-- depuis l'UI ; `atoms.entities` (JSON) référence les types par leur nom.
CREATE TABLE IF NOT EXISTS entity_types (
    name        TEXT PRIMARY KEY,
    color       TEXT NOT NULL DEFAULT '#6b7280',
    description TEXT,
    active      INTEGER NOT NULL DEFAULT 1,  -- inactif = masqué des sélecteurs
    position    INTEGER NOT NULL DEFAULT 0,  -- ordre d'affichage
    created_at  TEXT,
    updated_at  TEXT
);

-- Propriétés (attributs de schéma) portées par chaque type cible.
CREATE TABLE IF NOT EXISTS entity_type_props (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    type_name   TEXT NOT NULL REFERENCES entity_types(name) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    dtype       TEXT NOT NULL DEFAULT 'texte',
    required    INTEGER NOT NULL DEFAULT 0,
    description TEXT,
    UNIQUE (type_name, name)
);

-- Petits marqueurs de migration/initialisation (une ligne par étape déjà
-- appliquée, pour ne pas réinsister après une suppression volontaire).
CREATE TABLE IF NOT EXISTS atom_meta (
    key   TEXT PRIMARY KEY,
    value TEXT
);

-- Mapping champ *.value → relation sémantique (onglet « 🔗 Relations ») :
-- dans le modèle nœud/relations, l'arête sujet → entité issue d'un champ
-- reçoit le verbe défini ici (défaut : chemin du champ).
CREATE TABLE IF NOT EXISTS field_relations (
    field       TEXT PRIMARY KEY,   -- chemin complet du champ *.value
    verb        TEXT NOT NULL,      -- libellé de la relation, sujet → entité
    target_type TEXT,               -- type cible attendu (informationnel)
    note        TEXT,
    updated_at  TEXT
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
    conn.execute("PRAGMA foreign_keys=ON")
    return conn


def init(path: Path | str = DB_PATH) -> None:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    conn = connect(path)
    conn.executescript(SCHEMA)
    seed_entity_types(conn)
    ensure_reference_prop(conn)
    seed_field_relations(conn)
    conn.close()


# --------------------------------------------------------- types cible

def seed_entity_types(conn) -> None:
    """Insère les types par défaut au premier démarrage (table vide)."""
    n = conn.execute("SELECT COUNT(*) FROM entity_types").fetchone()[0]
    if n:
        return
    for i, (name, color) in enumerate(DEFAULT_TYPE_COLORS.items()):
        conn.execute(
            """INSERT INTO entity_types(name, color, position, created_at, updated_at)
               VALUES(?,?,?, datetime('now'), datetime('now'))""",
            [name, color, i],
        )


def ensure_reference_prop(conn) -> None:
    """Attache (une seule fois) la propriété obligatoire `reference` au type
    PersonnePhysique : chaque objet prosopography donne suite à une entité
    sujet portant la `reference` racine du document. Le marqueur `atom_meta`
    évite de réinsister si l'utilisateur retire ensuite cette propriété."""
    if conn.execute(
            "SELECT 1 FROM atom_meta WHERE key='seed_ref_prop_v1'").fetchone():
        return
    if conn.execute("SELECT 1 FROM entity_types WHERE name=?",
                    [SUBJECT_TYPE]).fetchone():
        conn.execute(
            """INSERT OR IGNORE INTO entity_type_props
               (type_name, name, dtype, required, description) VALUES(?,?,?,?,?)""",
            [SUBJECT_TYPE, REFERENCE_PROP["name"], REFERENCE_PROP["dtype"],
             1, REFERENCE_PROP["description"]],
        )
    conn.execute("INSERT OR REPLACE INTO atom_meta VALUES"
                 "('seed_ref_prop_v1', datetime('now'))")


def list_entity_types(conn, include_inactive: bool = True) -> list[dict]:
    sql = """SELECT t.*,
                    (SELECT COUNT(*) FROM entity_type_props p
                      WHERE p.type_name = t.name) AS n_props
             FROM entity_types t"""
    if not include_inactive:
        sql += " WHERE active = 1"
    sql += " ORDER BY position, name"
    return [dict(r) for r in conn.execute(sql).fetchall()]


def get_entity_type(conn, name: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM entity_types WHERE name = ?", [name]).fetchone()
    return dict(row) if row else None


def active_type_names(conn) -> list[str]:
    return [r[0] for r in conn.execute(
        "SELECT name FROM entity_types WHERE active = 1 ORDER BY position, name"
    ).fetchall()]


def type_colors(conn) -> dict[str, str]:
    return {r[0]: r[1] for r in conn.execute(
        "SELECT name, color FROM entity_types").fetchall()}


def create_entity_type(conn, name: str, color: str,
                       description: str | None = None) -> None:
    name = (name or "").strip()
    if not name:
        raise ValueError("Le nom du type est obligatoire.")
    if any(c.isspace() for c in name):
        raise ValueError("Le nom d'un type ne peut pas contenir d'espace "
                         "(il sert d'identifiant dans les entités JSON).")
    if get_entity_type(conn, name):
        raise ValueError(f"Le type « {name} » existe déjà.")
    position = conn.execute(
        "SELECT COALESCE(MAX(position), -1) + 1 FROM entity_types").fetchone()[0]
    conn.execute(
        """INSERT INTO entity_types(name, color, description, position,
                                    created_at, updated_at)
           VALUES(?,?,?,?, datetime('now'), datetime('now'))""",
        [name, color, (description or "").strip() or None, position],
    )


def update_entity_type(conn, name: str, color: str, description: str | None,
                       active: bool) -> None:
    conn.execute(
        """UPDATE entity_types SET color=?, description=?, active=?,
                updated_at=datetime('now')
           WHERE name=?""",
        [color, (description or "").strip() or None, 1 if active else 0, name],
    )


def type_usage(conn, name: str) -> tuple[int, int]:
    """(nb atomes concernés, nb d'entités de ce type) dans `atoms.entities`."""
    row = conn.execute(
        """SELECT COUNT(*) AS n_atoms, COALESCE(SUM(m), 0) AS n_entities
           FROM (SELECT (SELECT COUNT(*) FROM json_each(a.entities) j
                          WHERE json_extract(j.value, '$.type') = ?) AS m
                 FROM atoms a
                 WHERE EXISTS (SELECT 1 FROM json_each(a.entities) k
                               WHERE json_extract(k.value, '$.type') = ?))""",
        [name, name],
    ).fetchone()
    return row["n_atoms"], row["n_entities"]


def type_usage_map(conn) -> dict[str, tuple[int, int]]:
    """Usages de tous les types d'un seul scan JSON de `atoms.entities` :
    {type: (nb atomes, nb entités)}."""
    rows = conn.execute(
        """SELECT json_extract(j.value, '$.type') AS t,
                  COUNT(*) AS n_entities,
                  COUNT(DISTINCT a.rowid) AS n_atoms
           FROM atoms a, json_each(a.entities) j
           GROUP BY t""").fetchall()
    return {r["t"]: (r["n_atoms"], r["n_entities"]) for r in rows}


def rename_entity_type(conn, old: str, new: str) -> int:
    """Renomme un type en cascade (définitions, propriétés, entités stockées
    dans `atoms.entities`). Retourne le nombre d'atomes mis à jour."""
    new = (new or "").strip()
    if not new or any(c.isspace() for c in new):
        raise ValueError("Nom de type invalide (vide ou contient un espace).")
    if new == old:
        return 0
    if get_entity_type(conn, new):
        raise ValueError(f"Le type « {new} » existe déjà.")
    conn.execute("BEGIN IMMEDIATE")
    try:
        # le renommage de la clé primaire `entity_types.name` fait transiter
        # les enfants (props) par un état « orphelin » : vérification des
        # FK différée jusqu'au COMMIT.
        conn.execute("PRAGMA defer_foreign_keys=ON")
        conn.execute("UPDATE entity_types SET name=?, updated_at=datetime('now') "
                     "WHERE name=?", [new, old])
        conn.execute("UPDATE entity_type_props SET type_name=? WHERE type_name=?",
                     [new, old])
        cur = conn.execute(
            """UPDATE atoms
               SET entities = (
                       SELECT json_group_array(
                                  CASE WHEN json_extract(j.value, '$.type') = ?
                                       THEN json_patch(j.value, json_object('type', ?))
                                       ELSE j.value END)
                       FROM json_each(atoms.entities) j),
                   updated_at = datetime('now')
               WHERE EXISTS (SELECT 1 FROM json_each(atoms.entities) k
                             WHERE json_extract(k.value, '$.type') = ?)""",
            [old, new, old],
        )
        conn.execute("COMMIT")
        return cur.rowcount
    except Exception:
        conn.execute("ROLLBACK")
        raise


def delete_entity_type(conn, name: str) -> None:
    """Supprime un type (ses propriétés en cascade). À ne appeler que si le
    type n'est plus utilisé par des atomes — l'UI bloque sinon."""
    conn.execute("DELETE FROM entity_types WHERE name = ?", [name])


# ------------------------------------------------- propriétés des types

PROP_DTYPES = ["texte", "nombre", "date", "booléen", "liste", "référence"]


def list_type_props(conn, type_name: str) -> list[dict]:
    return [dict(r) for r in conn.execute(
        """SELECT * FROM entity_type_props WHERE type_name = ?
           ORDER BY id""", [type_name]).fetchall()]


def replace_type_props(conn, type_name: str, props: list[dict]) -> None:
    """Réécrit la liste complète des propriétés d'un type (éditeur du tab).
    props : [{name, dtype, required, description}, ...]."""
    names = [(p.get("name") or "").strip() for p in props]
    for n in names:
        if not n:
            raise ValueError("Chaque propriété doit avoir un nom.")
    if len(set(names)) != len(names):
        raise ValueError("Les noms de propriétés doivent être uniques.")
    conn.execute("BEGIN IMMEDIATE")
    try:
        conn.execute("DELETE FROM entity_type_props WHERE type_name = ?",
                     [type_name])
        for p in props:
            conn.execute(
                """INSERT INTO entity_type_props(type_name, name, dtype,
                                                 required, description)
                   VALUES(?,?,?,?,?)""",
                [type_name, p["name"].strip(),
                 p.get("dtype") or "texte",
                 1 if p.get("required") else 0,
                 (p.get("description") or "").strip() or None],
            )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise


# ------------------------------------------- mapping champ → relation

def list_field_relations(conn) -> list[dict]:
    return [dict(r) for r in conn.execute(
        "SELECT * FROM field_relations ORDER BY field").fetchall()]


def get_field_relation(conn, field: str) -> dict | None:
    row = conn.execute("SELECT * FROM field_relations WHERE field = ?",
                       [field]).fetchone()
    return dict(row) if row else None


def upsert_field_relation(conn, field: str, verb: str,
                          target_type: str | None = None,
                          note: str | None = None) -> None:
    field = (field or "").strip()
    verb = (verb or "").strip()
    if not field:
        raise ValueError("Le champ est obligatoire.")
    if not verb:
        raise ValueError("Le libellé de la relation est obligatoire.")
    conn.execute(
        """INSERT INTO field_relations(field, verb, target_type, note, updated_at)
           VALUES(?,?,?,?, datetime('now'))
           ON CONFLICT(field) DO UPDATE SET
               verb=excluded.verb, target_type=excluded.target_type,
               note=excluded.note, updated_at=datetime('now')""",
        [field, verb, (target_type or "").strip() or None,
         (note or "").strip() or None],
    )


def delete_field_relation(conn, field: str) -> None:
    conn.execute("DELETE FROM field_relations WHERE field = ?", [field])


def seed_field_relations(conn) -> None:
    """Applique une seule fois l'amorce du mapping (marqueur `atom_meta`,
    pour ne pas réinsister après des suppressions volontaires)."""
    if conn.execute(
            "SELECT 1 FROM atom_meta WHERE key='seed_relations_v1'").fetchone():
        return
    for field, (verb, target) in DEFAULT_FIELD_RELATIONS.items():
        conn.execute(
            """INSERT OR IGNORE INTO field_relations(field, verb, target_type, updated_at)
               VALUES(?,?,?, datetime('now'))""", [field, verb, target],
        )
    conn.execute("INSERT OR REPLACE INTO atom_meta VALUES"
                 "('seed_relations_v1', datetime('now'))")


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
