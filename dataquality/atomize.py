#!/usr/bin/env python3
"""Moteur d'atomisation des valeurs brutes en entités typées.

Passe 1 — règles déterministes issues du Manuel de la base Studium
(édition 06/03/2014, §2 à §5) :

* balises natives : `%…%` → Moment, `$…$` → PersonnePhysique,
  `&…&` → Document, `*…` → Lieu, `£…` → PersonneMorale ;
* signe de chaînage `=` (VILLA=DEI → Villa Dei) ;
* incertitude `?` (début de paragraphe = global, collé à une date = borne) ;
* nettoyage : tabulations/`/` de commentaire, ponctuation finale (`;` `.` `:`) ;
* motifs structurels réguliers : lignes « MS. ville, bibl. cote »,
  « Diocèse de X », siècles « XIIIe siècle » ;
* lieux entre parenthèses « (Paris) » validés par un gazetier de lieux
  dérivé des seules valeurs du corpus (birthPlace / diocese / university,
  jamais les blocs metadata.*).

Passe 2 — clustering du résidu (valeurs sans entité) : normalisation, puis
similarité lexicale (rapidfuzz) combinée à une proximité TF-IDF numpy,
gloutonne avec blocking ; un centroïde (représentant) par groupe, marqué
`llm_status='ready'` pour la future passe LLM (hors périmètre).

Exécution : worker en arrière-plan lancé par l'interface (ou la CLI),
état et progression dans `data/atomisation.sqlite` (voir atomstore.py),
valeurs lues dans `data/fields.duckdb` (lecture seule).

CLI :
    python atomize.py --job-id 3              # exécute le job n°3
    python atomize.py --field "identity.status[].value" --scope sample
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from pathlib import Path

import duckdb
from rapidfuzz import fuzz

import atomstore
from atomstore import ENTITY_TYPES  # noqa: F401  (repris par l'UI)

FIELDS_DB = Path(__file__).resolve().parent / "data" / "fields.duckdb"

# --------------------------------------------------------------- passe 1

TOKEN_RE = re.compile(
    r"\$(?P<personne>[^$]*)\$"
    r"|&(?P<document>[^&]*)&"
    r"|(?P<q1>\?)?\s?%(?P<moment>[^%]*)%(?:\s?(?P<q2>\?))?"
)
# Marqueurs préfixés (pas de clôture) : *lieu et £institution.
# Terme = mot capitalisé ou majuscules, éventuellement suivi de mots
# majuscules ou chaînés par `=` ; s'arrête sur ponctuation/espace.
PREFIX_TERM = r"[^\s,;:.)(%$&£*?!/]+"
LIEU_RE = re.compile(rf"\*({PREFIX_TERM}(?:\s+[A-ZÀ-Ÿ][^\s,;:.)(%$&£*?!/]*)*)")
# institution : terme simple ou chaîné par `=` (jamais d'extension par espace,
# "£Piacenza en %…" ne doit capturer que « Piacenza »)
INST_RE = re.compile(rf"£({PREFIX_TERM}(?:=[^\s,;:.)(%$&£*?!]*)*)")
SIECLE_RE = re.compile(
    r"\b([IVXLCivxlc]+)\s?(er|ème|eme|e|i[eè]me)\s?(siècle|s\.)\b"
)
MS_RE = re.compile(
    r"^MS\.?\s+(?P<ville>[^,;(]{2,40})\s*,\s*(?P<reste>[^;]{2,120})"
)
DIOCESE_RE = re.compile(r"^Dioc[èe]se\s+d(?:e\s+|')(?P<l>[A-ZÀ-Ÿ][^.;,]*)", re.IGNORECASE)
FOLIO_RE = re.compile(r"\bf\.\s*\d+[vrxcs]?(\s*[-–]\s*\d+[vrxcs]?)?", re.IGNORECASE)


def clean_label(text: str) -> str:
    """Étiquette normale : chaînage `=` → espace, espaces réduits, ponctuation collée."""
    text = text.replace("=", " ").replace("= ", " ")
    text = re.sub(r"\s+", " ", text).strip(" \t;,.:·")
    return text


def parse_moment(inner: str) -> tuple[str, list[str]]:
    """Interprète l'intérieur d'un `%…%` selon le manuel (§4).

    Retourne (libellé normalisé, bornes qualificatives vides/vers/avant/après).
    """
    inner = inner.strip()
    bounds = [b.strip() for b in inner.split("-")]
    if len(bounds) == 1:
        bounds = inner.split(":") if ":" in inner else bounds
        if len(bounds) > 1:  # ex. "%1223:%" ou "%:1403%" tout seul → borne seule
            nums = [b for b in bounds if b]
            if len(nums) == 1:
                return nums[0], ["avant" if inner.startswith(":") else "après"]
    parsed = []
    for b in bounds:
        vers = b.startswith(":")
        b2 = b.strip(": ").strip()
        parsed.append((b2, vers))
    if all(not b for b, _ in parsed):
        return "?", ["vide"]
    parts = []
    quals = []
    for b, vers in parsed:
        if not b:
            parts.append("?")
            continue
        if vers:
            parts.append(f"vers {b}")
            quals.append("vers")
        else:
            parts.append(b)
    label = " – ".join(parts) if len(parts) > 1 else parts[0]
    return label, quals


def norm_gaz(name: str) -> str:
    """Clé du gazetier : minuscules, chaînage `=` épuré, ponctuation retirée."""
    t = name.lower().replace("=", " ")
    t = re.sub(r"[$%&*£]+", " ", t)
    t = re.sub(r"\s+", " ", t)
    return t.strip(" ,;.:·-'’")


# Noms d'institutions/frères/années jamais lieux (le champ university porte
# aussi des « Nation … ») : préfixes excluant l'entrée du gazetier.
GAZ_STOP_PREFIX = re.compile(
    r"^(nation|coll[èe]ge|couvent|abbaye|universit[ée]|chapitre|ordre|"
    r"eglise|[ée]glise|prieure|prieur[ée]|doyenn[ée]|saint-si[èe]ge|"
    r"facult[ée]|école|ecole|maison|hopital|h[ôo]telieu)\b",
    re.IGNORECASE,
)
PAREN_RE = re.compile(r"\(([^()]{2,60})\)")


def build_gazetteer(sq, force: bool = False) -> dict[str, str]:
    """Référentiel des lieux dérivé des seuls champs `*.value` du corpus
    (birthPlace, diocese, university) — aucun usage des blocs metadata.

    Retourne {clé normalisée : forme canonique}.
    """
    if not force and sq.execute("SELECT COUNT(*) FROM gaz_places").fetchone()[0]:
        return load_gazetteer(sq)
    conn = duckdb.connect(str(FIELDS_DB), read_only=True)
    freq: dict[str, int] = {}
    best: dict[str, str] = {}

    def add(name: str, weight: int) -> None:
        name = re.sub(r"\s+", " ", name.replace("=", " ")).strip(" '’.-,;:")
        norm = norm_gaz(name)
        if not norm or len(norm) < 2:
            return
        if GAZ_STOP_PREFIX.match(norm) or re.fullmatch(r"\d+", norm):
            return
        freq[norm] = freq.get(norm, 0) + weight
        best.setdefault(norm, name)  # première surface rencontrée (ordre par fréquence)

    for value, occ in conn.execute(
        "SELECT value, occurrences FROM field_values "
        "WHERE field='origin.birthPlace[].value' ORDER BY occurrences DESC, value"
    ).fetchall():
        t = re.sub(r"[$%&*£]", "", value or "").replace("=", " ")
        t = t.strip().strip("?.; ")
        for frag in re.split(r"[(,) ;:]", t):
            f = frag.strip(" '’.-?")
            if (2 <= len(f) <= 40 and len(f.split()) <= 4
                    and re.match(r"^[A-ZÀ-Ÿ]", f) and not f.isdigit()):
                add(f, occ)
    for value, occ in conn.execute(
        "SELECT value, occurrences FROM field_values "
        "WHERE field='origin.diocese[].value' ORDER BY occurrences DESC, value"
    ).fetchall():
        m = re.match(r"^Dioc[èe]se\s+d(?:e\s+|')([^.;,?]+)",
                     re.sub(r"[$%&*£]", "", value or "").strip(), re.IGNORECASE)
        if m:
            add(m.group(1), occ)
    for value, occ in conn.execute(
        "SELECT value, occurrences FROM field_values "
        "WHERE field='curriculum.university[].value' ORDER BY occurrences DESC, value"
    ).fetchall():
        t = re.sub(r"[$%&*£]", "", value or "").strip().strip("?;., ")
        m = re.match(r"^([A-ZÀ-Ÿ][^,(]{1,38})", t)
        if m and len(m.group(1).split()) <= 3:
            add(m.group(1), occ)
    conn.close()

    sq.execute("DELETE FROM gaz_places")
    sq.executemany(
        "INSERT INTO gaz_places(norm, label, freq) VALUES(?,?,?)",
        [(norm, best[norm], freq[norm]) for norm in freq],
    )
    return load_gazetteer(sq)


def load_gazetteer(sq) -> dict[str, str]:
    return {r["norm"]: r["label"] for r in
            sq.execute("SELECT norm, label FROM gaz_places").fetchall()}


def apply_rules(value: str | None, gaz: dict[str, str] | None = None
                ) -> tuple[list[dict], dict, str]:
    """Passe 1 : entités typées + drapeaux + texte nettoyé, selon le manuel.

    Retourne (entities, flags, cleaned). `entities` = liste de
    {type, label, uncertain, source='rule'}.
    """
    entities: list[dict] = []
    flags: dict = {"uncertain_whole": False, "unbalanced": [], "comment_prefix": False}
    if value is None:
        return [], flags, ""

    text = value.replace("\t", " ")
    # commentaire de paragraphe (§2.3) : préfixe "/"
    if text.lstrip().startswith("/"):
        flags["comment_prefix"] = True
        text = text.lstrip().lstrip("/").lstrip()

    # incertitude globale (§5) : "?" en tête de paragraphe, avant tout marqueur
    stripped = text.lstrip()
    if stripped.startswith("?") and not stripped.startswith("?%"):
        flags["uncertain_whole"] = True
        text = stripped[1:].lstrip()

    spans = []

    def flush_between(a: int, b: int) -> None:
        """Cherche *lieu / £institution dans le texte hors des spans balisés."""
        chunk = text[a:b]
        for m in LIEU_RE.finditer(chunk):
            label = clean_label(m.group(1))
            if label:
                entities.append({"type": "Lieu", "label": label,
                                 "uncertain": False, "source": "rule"})
        for m in INST_RE.finditer(chunk):
            label = clean_label(m.group(1))
            if label:
                entities.append({"type": "PersonneMorale", "label": label,
                                 "uncertain": False, "source": "rule"})

    last = 0
    for m in TOKEN_RE.finditer(text):
        flush_between(last, m.start())
        last = m.end()
        if m.group("personne") is not None:
            label = clean_label(m.group("personne"))
            for sub in INST_RE.finditer(m.group("personne")):
                inst = clean_label(sub.group(1))
                if inst:
                    entities.append({"type": "PersonneMorale", "label": inst,
                                     "uncertain": False, "source": "rule"})
            label = INST_RE.sub(lambda s: clean_label(s.group(1)), label)
            label = LIEU_RE.sub(lambda s: s.group(1), label)
            if label:
                entities.append({"type": "PersonnePhysique", "label": label,
                                 "uncertain": flags["uncertain_whole"], "source": "rule"})
        elif m.group("document") is not None:
            label = clean_label(m.group("document"))
            label = re.sub(r"[%$£*]", "", label)
            if label:
                entities.append({"type": "Document", "label": label,
                                 "uncertain": flags["uncertain_whole"], "source": "rule"})
        else:  # %moment%
            raw_inner = m.group("moment")
            label, quals = parse_moment(raw_inner)
            uncertain = bool(m.group("q1") or m.group("q2")
                             or flags["uncertain_whole"])
            entities.append({"type": "Moment", "label": label,
                             "uncertain": uncertain, "source": "rule",
                             "precision": quals or None})
        # un `%` collé à une date est consommé par le span

    flush_between(last, len(text))

    # délimiteurs dépareillés → signal de qualité, parsing tolérant
    for ch, name in (("$", "$…$"), ("%", "%…%"), ("&", "&…&")):
        if text.count(ch) % 2 == 1:
            flags["unbalanced"].append(name)

    # texte « nettoyé » : marqueurs retirés, chaînage, ponctuation de séparation
    cleaned = TOKEN_RE.sub("", text)
    cleaned = cleaned.replace("*", "").replace("£", "").replace("=", " ")
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    cleaned = cleaned.strip(" ;.:,·")
    # point d'interrogation final isolé = doute sur l'ensemble (signal pour la suite)
    flags["trailing_question"] = False
    if cleaned.endswith("?"):
        flags["trailing_question"] = True
        cleaned = cleaned[:-1].strip(" ;.:,·")

    # ---- motifs structurels réguliers sur le résidu nettoyé
    if not entities:
        if m := MS_RE.match(cleaned):
            ville = clean_label(m.group("ville"))
            if ville:
                entities.append({"type": "Lieu", "label": ville,
                                 "uncertain": flags["uncertain_whole"], "source": "rule"})
            doc = clean_label("MS. " + m.group("reste"))
            if doc:
                entities.append({"type": "Document", "label": doc,
                                 "uncertain": flags["uncertain_whole"], "source": "rule"})
            if fol := FOLIO_RE.search(cleaned):
                entities[-1]["folio"] = clean_label(fol.group(0))
        elif m := DIOCESE_RE.match(cleaned):
            nom = clean_label(m.group("l"))
            pre = "d’" if nom[:1].lower() in "aeiouyh" else "de "
            inst = clean_label(f"Diocèse {pre}{nom}")
            if inst:
                entities.append({"type": "PersonneMorale", "label": inst,
                                 "uncertain": flags["uncertain_whole"], "source": "rule"})

    # siècle non balisé (§4 : %1201-1300% = XIIIe) — complémentaire, tous champs
    for m in SIECLE_RE.finditer(cleaned):
        roman = m.group(1).upper()
        if any(c in "IVXLCDM" for c in roman) and len(roman) <= 6:
            entities.append({"type": "Moment", "label": f"{roman}e siècle",
                             "uncertain": flags["uncertain_whole"],
                             "source": "rule", "precision": ["siècle"]})

    # — lieux entre parenthèses validés par le gazetier du corpus :
    # « Étudiant (Paris) en %1464% ? » → Lieu Paris même sans balise `*`
    # (le manuel indexe les lieux avec `*`, mais la saisie l'omet souvent ;
    # le nom n'est typé que s'il figure dans le référentiel des lieux).
    if gaz:
        seen_lieux = {norm_gaz(e["label"]) for e in entities if e["type"] == "Lieu"}
        for m in PAREN_RE.finditer(cleaned):
            token = m.group(1).strip().strip("'’.")
            uncertain = token.endswith("?")
            token = token.rstrip("? ").strip()
            norm = norm_gaz(token)
            if not norm or norm in seen_lieux:
                continue
            label = gaz.get(norm)
            if label:
                seen_lieux.add(norm)
                entities.append({"type": "Lieu", "label": label,
                                 "uncertain": uncertain, "source": "rule",
                                 "precision": ["parenthèse"]})

    if flags["uncertain_whole"]:
        for e in entities:
            e["uncertain"] = True

    return entities, flags, cleaned


# --------------------------------------------------------------- passe 2

def norm_key(text: str) -> str:
    """Clé de normalisation pour le regroupement exact avant fuzzy."""
    t = text.lower()
    t = t.replace("=", " ")
    t = re.sub(r"[$%&*£]", "", t)
    t = re.sub(r"[^a-z0-9àâäéèêëîïôöùûüçœæ'’\- ]+", "", t)
    t = re.sub(r"\s+", " ", t).strip(" -'’")
    return t


class NgramIndex:
    """Similarite par n-grammes de caracteres (2,3) haches en largeur fixe.

    Proxy « semantique » leger, sans modele : vecteurs normalises L2,
    cosine par matrice numpy par bloc de centrodes (memoire bornee).
    """

    WIDTH = 4096
    MAX_ROWS = 3000  # au-dela, fuzzy seul (memoire bornee)

    def __init__(self):
        import numpy as np

        self.np = np
        self.rows = None
        self.n = 0

    def vector(self, text: str):
        import zlib

        np = self.np
        v = np.zeros(self.WIDTH, dtype=np.float32)
        t = text.lower()
        counts: dict[int, int] = {}
        for n in (2, 3):
            for i in range(len(t) - n + 1):
                idx = zlib.crc32(t[i:i + n].encode()) & (self.WIDTH - 1)
                counts[idx] = counts.get(idx, 0) + 1
        for idx, k in counts.items():
            v[idx] += 1 + np.log(k)
        norm = float(np.linalg.norm(v))
        return v / norm if norm else v

    def add(self, vec) -> bool:
        np = self.np
        if self.n >= self.MAX_ROWS:
            return False
        if self.rows is None:
            self.rows = np.zeros((64, self.WIDTH), dtype=np.float32)
        if self.n == self.rows.shape[0]:
            grown = np.zeros((self.rows.shape[0] * 2, self.WIDTH), dtype=np.float32)
            grown[: self.n] = self.rows[: self.n]
            self.rows = grown
        self.rows[self.n] = vec
        self.n += 1
        return True

    def best(self, vec) -> float:
        if self.n == 0:
            return 0.0
        sims = self.rows[: self.n].dot(vec)
        return float(self.np.max(sims))


FUZZY_W = 0.6
TFIDF_W = 0.4
MERGE_THRESHOLD = 0.86
BLOCK_PREFIX = 4


def cluster_residus(values: list[tuple[str, int]], stop_check=None):
    """Regroupe les valeurs residuelles (valeur, occurrences) par similarite.

    Glouton avec blocking prefixe + bande de longueur ; la premiere valeur
    (la plus frequente, liste triee en amont) devient le centroide.
    Retourne (assigned {valeur: repr}, liste des centroide-dicts, stoppe).
    """
    blocks: dict[str, list[dict]] = {}
    seen_norm: dict[str, str] = {}  # normalise -> repr (fusion exacte rapide)
    assigned: dict[str, str] = {}
    reps: list[dict] = []
    stopped = False

    for n, (value, occ) in enumerate(values):
        key = norm_key(value) or value.strip()
        prefix = key[:BLOCK_PREFIX]
        block = blocks.setdefault(prefix, [])
        target = None
        if key in seen_norm:
            target = seen_norm[key]
        elif block:
            flen = len(key)
            cand = [rep for rep in block
                    if abs(len(rep["key"]) - flen) <= max(10, 0.4 * flen)]
            vec = None
            best_score, best_rep = 0.0, None
            for rep in cand:
                f = fuzz.ratio(key, rep["key"]) / 100.0
                tf = 0.0
                if rep.get("index") is not None:
                    if vec is None:
                        vec = rep["index"].vector(key)
                    tf = rep["index"].best(vec)
                score = FUZZY_W * f + TFIDF_W * tf
                if score > best_score:
                    best_score, best_rep = score, rep
            if best_rep is not None and best_score >= MERGE_THRESHOLD:
                target = best_rep["value"]
        if target is None:
            target = value
            index = NgramIndex()
            vec = index.vector(key)
            if not index.add(vec):
                index = None
            block.append({"key": key, "value": value, "index": index})
            reps.append({"value": value})
        seen_norm.setdefault(key, target)
        assigned[value] = target
        if stop_check and n and n % 5000 == 0 and stop_check():
            stopped = True
            break
    return assigned, reps, stopped


# --------------------------------------------------------------- worker

def load_field_values(field: str, scope: str, sample_size: int | None):
    conn = duckdb.connect(str(FIELDS_DB), read_only=True)
    limit = sample_size if scope == "sample" else None
    q = """SELECT value, occurrences FROM field_values
           WHERE field = ? ORDER BY occurrences DESC, value"""
    rows = conn.execute(q, [field]).fetchall()
    if limit:
        rows = rows[:limit]
    conn.close()
    return rows


def already_done(sq: sqlite3.Connection, field: str) -> set[str]:
    return {r[0] for r in sq.execute(
        "SELECT value FROM atoms WHERE field=?", [field]).fetchall()}


def _is_uncertain(flags_json: str | None) -> bool:
    """Drapeau global d'incertitude d'une valeur (résidu → Fait incertain)."""
    if not flags_json:
        return False
    try:
        f = json.loads(flags_json)
    except (ValueError, TypeError):
        return False
    return bool(f.get("uncertain_whole") or f.get("trailing_question"))


FAIT_STRIP = " ;:.·,-?!"


def fait_label(representative: str, flags_json: str | None) -> str:
    """Libellé canonique du Fait : texte du centroïde nettoyé.

    Reprend le texte déjà épuré en passe 1 (flags['clean'] : balises et
    ponctuation de séparation retirées) sinon nettoie légèrement le brut ;
    « Magister ? » → « Magister », « Maître ès arts ; » → « Maître ès arts ».
    Le pointement/doute éventuel n'est pas perdu : il reste porté par
    l'attribut uncertain du Fait.
    """
    lab = None
    if flags_json:
        try:
            lab = json.loads(flags_json).get("clean")
        except (ValueError, TypeError):
            lab = None
    if not lab:
        lab = representative
    lab = re.sub(r"[$%&*£]", "", lab or "").replace("=", " ")
    lab = re.sub(r"\s+", " ", lab).strip()
    lab = lab.strip(FAIT_STRIP) or (representative or "").strip()
    return lab


def run_job(job_id: int, sleep_poll: float = 1.0) -> int:
    """Exécute le job (reprise incluse) ; retourne le code de sortie."""
    sq = atomstore.connect()
    job = atomstore.get_job(sq, job_id)
    if job is None:
        print(f"job {job_id} introuvable", file=sys.stderr)
        return 2
    field = job["field"]
    rows = load_field_values(field, job["scope"], job["sample_size"])
    done = already_done(sq, field)
    todo = [(v, o) for (v, o) in rows if v not in done]
    total = len(rows)  # scope figé au lancement
    sq.execute(
        """UPDATE atom_jobs SET status='running', phase='passe1', pid=?, total=?,
               processed=?, started_at=COALESCE(started_at, datetime('now')),
               updated_at=datetime('now'), message=NULL WHERE id=?""",
        [os.getpid(), total, total - len(todo), job_id],
    )

    def job_state() -> int:
        return sq.execute("SELECT stop_requested, status FROM atom_jobs WHERE id=?",
                          [job_id]).fetchone()[0]

    t0 = time.time()
    processed = total - len(todo)
    n_rules = sq.execute(
        "SELECT COUNT(*) FROM atoms WHERE field=? AND status='regle'", [field]
    ).fetchone()[0]

    batch: list = []

    def flush(force=False):
        nonlocal batch
        if batch and (force or len(batch) >= 500):
            atomstore.upsert_atoms(sq, batch)
            batch = []

    gaz = load_gazetteer(sq)
    if not gaz:
        gaz = build_gazetteer(sq)
        print(f"Gazetier des lieux construit : {len(gaz)} noms "
              "(dérivés des valeurs birthPlace/diocese/university).", flush=True)

    stop = False
    for value, occ in todo:
        entities, flags, cleaned = apply_rules(value, gaz)
        if cleaned and cleaned != (value or "").strip():
            flags["clean"] = cleaned
        status = "regle" if entities else "residu"
        if status == "regle":
            n_rules += 1
        batch.append((field, value, status, entities, flags, occ))
        processed += 1
        if len(batch) >= 500:
            flush(force=True)
            sq.execute(
                """UPDATE atom_jobs SET processed=?, n_rules=?,
                   n_residu=processed-n_rules, updated_at=datetime('now')
                   WHERE id=?""",
                [processed, n_rules, job_id],
            )
        if processed % 5000 == 0:
            rate = (processed - (total - len(todo))) / max(time.time() - t0, 1e-6)
            eta = (total - processed) / max(rate, 1)
            print(f"  passe1 {processed}/{total} ({rate:.0f}/s, eta {eta:.0f}s)",
                  flush=True)
        if sleep_poll and processed % 2000 == 0 and job_state():
            stop = True
            break
    flush(force=True)
    sq.execute(
        """UPDATE atom_jobs SET processed=?, n_rules=?, n_residu=processed-n_rules,
           updated_at=datetime('now') WHERE id=?""",
        [processed, n_rules, job_id],
    )
    if stop:
        sq.execute("UPDATE atom_jobs SET status='stopped', message='arrêt pendant la passe 1',"
                   " finished_at=datetime('now'), updated_at=datetime('now') WHERE id=?",
                   [job_id])
        print("Job arrêté pendant la passe 1.", flush=True)
        return 0

    # ---- passe 2 : clustering du résidu en attente de centroïdes
    residus = sq.execute(
        """SELECT value, occurrences, flags FROM atoms
           WHERE field=? AND status='residu' AND cluster_id IS NULL
           ORDER BY occurrences DESC, value""",
        [field],
    ).fetchall()
    sq.execute("UPDATE atom_jobs SET phase='passe2', updated_at=datetime('now') WHERE id=?",
               [job_id])
    n_clusters = 0
    if residus:
        t1 = time.time()
        assigned, reps, stopped2 = cluster_residus(
            [(r[0], r[1]) for r in residus], stop_check=job_state,
        )
        if stopped2:
            sq.execute(
                "UPDATE atom_jobs SET status='stopped', "
                "message='arret pendant la passe 2', finished_at=datetime('now'), "
                "updated_at=datetime('now') WHERE id=?", [job_id])
            print("Job arrete pendant la passe 2.", flush=True)
            sq.close()
            return 0
        # agrège les stats de cluster puis persiste atomiquement
        v_flags = {r[0]: r[2] for r in residus}
        occ = dict((r[0], r[1]) for r in residus)
        stats: dict[str, list[int]] = {}
        for v, t in assigned.items():
            st_ = stats.setdefault(t, [0, 0])
            st_[0] += 1
            st_[1] += occ.get(v, 0)
        # Le centroïde devient une entité « Fait » (source 'cluster') portée
        # par chaque membre : la valeur apparaît comme un fait atomique dont
        # le libellé canonique est le représentant du groupe. La passe LLM
        # pourra ensuite préciser ou remplacer ce Fait.
        uncertain_vals = {v for v in assigned
                          if _is_uncertain(v_flags.get(v))}
        now = time.strftime("%Y-%m-%dT%H:%M:%S")
        sq.execute("BEGIN")
        try:
            for rep in reps:
                n_mem, n_occ = stats.get(rep["value"], (0, 0))
                cur = sq.execute(
                    """INSERT INTO clusters(field, representative, n_members, sum_occ,
                       llm_status, created_at) VALUES(?,?,?,?,'ready',?)""",
                    [field, rep["value"], n_mem, n_occ, now],
                )
                rep["id"] = cur.lastrowid
            rep_id = {r["value"]: r["id"] for r in reps}
            sq.executemany(
                "UPDATE atoms SET cluster_id=? WHERE field=? AND value=?",
                [(rep_id[t], field, v) for v, t in assigned.items()],
            )
            sq.executemany(
                """UPDATE atoms SET entities=?
                   WHERE field=? AND value=? AND status='residu'""",
                [(json.dumps([{"type": "Fait", "label": fait_label(t, v_flags.get(t)),
                                "uncertain": v in uncertain_vals,
                                "source": "cluster"}], ensure_ascii=False),
                  field, v)
                 for v, t in assigned.items()],
            )
            sq.execute("COMMIT")
        except Exception:
            sq.execute("ROLLBACK")
            raise
        n_clusters = len(reps)
        print(f"  passe2 : {len(residus)} résidus → {n_clusters} centroïdes "
              f"({time.time()-t1:.1f}s)", flush=True)

    final = "stopped" if job_state() else "done"
    sq.execute(
        """UPDATE atom_jobs SET status=?, n_clusters=?, n_rules=?, processed=?,
           n_residu=(SELECT COUNT(*) FROM atoms WHERE field=? AND status='residu'),
           finished_at=datetime('now'), updated_at=datetime('now'),
           message=? WHERE id=?""",
        [final, n_clusters, n_rules, processed, field,
         "arrêté pendant la passe 2" if final == "stopped" else None, job_id],
    )
    print(f"Job {job_id} {'arrêté' if final == 'stopped' else 'terminé'} : "
          f"{processed}/{total} valeurs, {n_rules} résolues par règles, "
          f"{n_clusters} centroïdes prêts pour la passe LLM.", flush=True)
    sq.close()
    return 0


def spawn_worker(job_id: int) -> int:
    """Lance le worker détaché (survit au rechargement de la page Streamlit)."""
    log = open(Path(atomstore.DB_PATH).with_suffix(".log"), "a")
    proc = subprocess.Popen(
        [sys.executable, str(Path(__file__).resolve()), "--job-id", str(job_id)],
        stdout=log, stderr=log,
        start_new_session=True, cwd=str(Path(__file__).resolve().parent),
    )
    sq = atomstore.connect()
    sq.execute("UPDATE atom_jobs SET pid=?, updated_at=datetime('now') WHERE id=?",
               [proc.pid, job_id])
    sq.close()
    return proc.pid


def main() -> int:
    parser = argparse.ArgumentParser(description="Worker d'atomisation des valeurs.")
    parser.add_argument("--job-id", type=int, help="id du job atom_jobs à exécuter")
    parser.add_argument("--field", help="lancer directement un job sur ce champ")
    parser.add_argument("--scope", choices=["sample", "full"], default="sample")
    parser.add_argument("--sample-size", type=int, default=200)
    parser.add_argument("--foreground", action="store_true",
                        help="exécuter dans ce processus au lieu de détacher")
    parser.add_argument("--rebuild-gazetteer", action="store_true",
                        help="reconstruire le gazetier des lieux et quitter")
    args = parser.parse_args()

    atomstore.init()
    sq = atomstore.connect()
    if args.rebuild_gazetteer:
        gaz = build_gazetteer(sq, force=True)
        print(f"Gazetier reconstruit : {len(gaz)} lieux.")
        return 0
    if args.field:
        existing = atomstore.running_job_for_field(sq, args.field)
        if existing:
            print(f"Un job est déjà actif sur ce champ (id {existing['id']}, "
                  f"{existing['status']}).", file=sys.stderr)
            return 1
        job_id = atomstore.create_job(sq, args.field, args.scope, args.sample_size)
        print(f"Job {job_id} créé pour {args.field} ({args.scope}).")
    elif args.job_id is not None:
        job_id = args.job_id
    else:
        parser.error("--field ou --job-id est requis")
    sq.close()

    if args.foreground or args.job_id is not None:
        try:
            return run_job(job_id)
        except Exception as exc:  # noqa: BLE001
            sq = atomstore.connect()
            sq.execute("UPDATE atom_jobs SET status='error', message=?, "
                       "updated_at=datetime('now'), finished_at=datetime('now') WHERE id=?",
                       [f"{type(exc).__name__}: {exc}"[:500]], [job_id])
            raise
    else:
        pid = spawn_worker(job_id)
        print(f"Worker détaché lancé (pid {pid}) pour le job {job_id}.")
        return 0


if __name__ == "__main__":
    sys.exit(main())
