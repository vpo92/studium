#!/usr/bin/env python3
"""Explorateur & atomiseur des champs `*.value` de Studium.

- Explorateur : distribution des valeurs brutes (base DuckDB).
- Atomisation : pipeline en entonnoir (règles du Manuel → clustering →
  prêt pour la future passe LLM), piloté depuis la web UI, exécuté par un
  worker détaché qui écrit dans data/atomisation.sqlite.
- Transformation : vue avant/après par fiche (individu).
- Types cible : définition (création/édition/suppression) des types
  d'entités et de leurs propriétés, persistée dans SQLite.
- Relations : mapping éditable champ `*.value` → verbe de relation,
  utilisé par les arêtes du modèle nœud/relations (onglet Transformation).

Lancement :
    .venv/bin/streamlit run app.py
"""

from __future__ import annotations

import html
import json
import math
import os
from datetime import datetime, timezone
from pathlib import Path

import duckdb
import pandas as pd
import plotly.graph_objects as go
import streamlit as st

import atomize
import atomstore

DB_PATH = Path(__file__).resolve().parent / "data" / "fields.duckdb"
MAX_PARETO_BARS = 200

st.set_page_config(page_title="Studium · Champs *.value & atomisation", layout="wide")

STATUS_LABELS = {
    "regle": ("🟢 règle", "#2b8a3e"),
    "residu": ("⏳ résidu → IA", "#e67700"),
    "manuel": ("✏️ manuel", "#5f3dc4"),
}


# ---------------------------------------------------------------- data layer
@st.cache_resource
def get_conn() -> duckdb.DuckDBPyConnection:
    return duckdb.connect(str(DB_PATH), read_only=True)


@st.cache_resource
def get_sq():
    atomstore.init()
    return atomstore.connect()


# ------------------------------------------------- types cible (définitions)
@st.cache_data(ttl=120, show_spinner=False)
def load_type_defs() -> list[dict]:
    """Définitions des types cible (nom, couleur, description, propriétés) ;
    la table SQLite `entity_types` est la source de vérité depuis l'onglet
    « 🏷️ Types cible » (au premier `init()`, une table vide est semée avec
    les types par défaut)."""
    return atomstore.list_entity_types(get_sq())


def type_names() -> list[str]:
    """Types actifs, dans l'ordre de définition (pour les sélecteurs)."""
    return [t["name"] for t in load_type_defs() if t["active"]]


def type_color_map() -> dict[str, str]:
    """Couleur par type, y compris types inactifs (les badges existants
    gardent leur couleur)."""
    return {t["name"]: t["color"] for t in load_type_defs()}


def entity_type_options(current: str | None = None) -> list[str]:
    """Types proposés à l'édition : types actifs +, le cas échéant, le type
    actuel de l'entité (inactif ou supprimé) pour ne pas le perdre."""
    opts = type_names()
    if current and current not in opts:
        opts.append(current)
    return opts


@st.cache_data(ttl=300, show_spinner=False)
def load_field_relations() -> dict:
    """Mapping champ *.value → relation (verbe, type attendu, note) ;
    entretenu par l'onglet « 🔗 Relations »."""
    return {r["field"]: r for r in atomstore.list_field_relations(get_sq())}


@st.cache_data(ttl=300)
def load_fields() -> pd.DataFrame:
    return get_conn().execute(
        """SELECT field        AS "Champ",
                  occurrences  AS "Occurrences",
                  distinct_values AS "Valeurs uniques",
                  distinct_references AS "Individus liés"
           FROM fields
           ORDER BY occurrences DESC"""
    ).df()


@st.cache_data(ttl=60, show_spinner=False)
def load_values(field: str, search: str, limit: int, offset: int) -> pd.DataFrame:
    conn = get_conn()
    where = "field = ?"
    params: list = [field]
    if search:
        where += " AND lower(value) LIKE ?"
        params.append(f"%{search.lower()}%")
    params += [limit, offset]
    return conn.execute(
        f"""SELECT value AS "Valeur brute",
                   occurrences AS "Occurrences",
                   COALESCE(cardinality(refs), 0) AS "Individus"
            FROM field_values
            WHERE {where}
            ORDER BY occurrences DESC, value
            LIMIT ? OFFSET ?""",
        params,
    ).df()


@st.cache_data(ttl=60, show_spinner=False)
def load_pareto(field: str, top: int) -> pd.DataFrame:
    """Couverture cumulée des occurrences par les valeurs les plus fréquentes."""
    conn = get_conn()
    df = conn.execute(
        """WITH ranked AS (
               SELECT value, occurrences,
                      SUM(occurrences) OVER (ORDER BY occurrences DESC, value
                          ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS cum,
                      SUM(occurrences) OVER (PARTITION BY field) AS total
               FROM field_values WHERE field = ?)
           SELECT COALESCE(value, '(vide)') AS value, occurrences, cum, total
           FROM ranked ORDER BY occurrences DESC, value LIMIT ?""",
        [field, top],
    ).df()
    if not df.empty:
        df["coverage"] = df["cum"] / df["total"]
    return df


@st.cache_data(ttl=60, show_spinner=False)
def field_stats(field: str) -> dict:
    row = get_conn().execute(
        """SELECT occurrences, distinct_values, distinct_references
           FROM fields WHERE field = ?""",
        [field],
    ).fetchone()
    occ, distinct, refs = row
    return {
        "occurrences": occ,
        "distinct": distinct,
        "refs": refs,
        # taux de répétition : part des occurrences qui ne sont pas une première
        "repetition": (1 - distinct / occ) if occ else 0.0,
    }


@st.cache_data(ttl=60, show_spinner=False)
def refs_for_value(field: str, value: str | None) -> tuple[int, list[str]]:
    row = get_conn().execute(
        "SELECT cardinality(refs), refs FROM field_values "
        "WHERE field = ? AND value IS NOT DISTINCT FROM ?",
        [field, value],
    ).fetchone()
    if not row:
        return 0, []
    count, refs = row
    return count or 0, list(refs or [])


def value_counts(field: str, search: str) -> int:
    conn = get_conn()
    if search:
        n = conn.execute(
            "SELECT COUNT(*) FROM field_values WHERE field = ? AND lower(value) LIKE ?",
            [field, f"%{search.lower()}%"],
        ).fetchone()[0]
    else:
        n = conn.execute(
            "SELECT COUNT(*) FROM field_values WHERE field = ?", [field]
        ).fetchone()[0]
    return n


# ------------------------------------------------------------- atomisation
def pid_alive(pid: int | None) -> bool:
    if not pid:
        return False
    try:
        os.kill(int(pid), 0)
        return True
    except (OSError, ValueError):
        return False


def job_eta(job) -> float | None:
    """Estimation linéaire du temps restant (passe 1), en secondes."""
    if not job["started_at"] or not job["total"]:
        return None
    try:
        t0 = datetime.strptime(job["started_at"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        elapsed = (now - t0).total_seconds()
        if job["processed"] <= 0 or elapsed <= 0:
            return None
        rate = job["processed"] / elapsed
        if job["processed"] >= job["total"] and job["phase"] == "passe2":
            return None
        return (job["total"] - job["processed"]) / rate
    except (ValueError, ZeroDivisionError):
        return None


@st.cache_data(ttl=30, show_spinner=False)
def load_atoms(field: str, status_f: str, types_f: tuple[str, ...],
               search: str, limit: int, offset: int) -> list[dict]:
    sq = get_sq()
    where = ["a.field = ?"]
    params: list = [field]
    if status_f != "Tous":
        key = {"Résolu par règles": "regle",
               "Résidu (prêt IA)": "residu",
               "Correction manuelle": "manuel"}[status_f]
        where.append("a.status = ?")
        params.append(key)
    if types_f:
        conds = " OR ".join(
            "EXISTS (SELECT 1 FROM json_each(a.entities) j"
            " WHERE json_extract(j.value,'$.type') = ?)" for _ in types_f)
        where.append("(" + conds + ")")
        params += list(types_f)
    if search:
        where.append("lower(a.value) LIKE ?")
        params.append(f"%{search.lower()}%")
    rows = sq.execute(
        f"""SELECT a.value, a.status, a.entities, a.flags, a.cluster_id, a.occurrences,
                   c.representative AS centroid
            FROM atoms a
            LEFT JOIN clusters c ON c.id = a.cluster_id
            WHERE {' AND '.join(where)}
            ORDER BY a.occurrences DESC, a.value LIMIT ? OFFSET ?""",
        params + [limit, offset],
    ).fetchall()
    return [dict(r) for r in rows]


@st.cache_data(ttl=30, show_spinner=False)
def count_atoms(field: str, status_f: str, types_f: tuple[str, ...], search: str) -> int:
    sq = get_sq()
    where = ["field = ?"]
    params: list = [field]
    if status_f != "Tous":
        key = {"Résolu par règles": "regle",
               "Résidu (prêt IA)": "residu",
               "Correction manuelle": "manuel"}[status_f]
        where.append("status = ?")
        params.append(key)
    if types_f:
        conds = " OR ".join(
            "EXISTS (SELECT 1 FROM json_each(entities) j"
            " WHERE json_extract(j.value,'$.type') = ?)" for _ in types_f)
        where.append("(" + conds + ")")
        params += list(types_f)
    if search:
        where.append("lower(value) LIKE ?")
        params.append(f"%{search.lower()}%")
    return sq.execute(f"SELECT COUNT(*) FROM atoms WHERE {' AND '.join(where)}",
                      params).fetchone()[0]


def entity_badges(entities: list[dict]) -> str:
    chips = []
    colors = type_color_map()
    for e in entities:
        color = colors.get(e.get("type"), "#6b7280")
        label = html.escape(str(e.get("label", "")))
        if len(str(e.get("label", ""))) > 48:
            label = label[:45] + "…"
        uncert = " ?" if e.get("uncertain") else ""
        props = e.get("props") or {}
        props_html = ""
        if props:
            txt = " ".join(f"{k}={v}" for k, v in props.items())
            if len(txt) > 40:
                txt = txt[:37] + "…"
            props_html = (f" <span style='opacity:0.75' "
                          f"title='{html.escape(json.dumps(props, ensure_ascii=False), quote=True)}'>"
                          f"{html.escape(txt)}</span>")
        cluster = e.get("source") == "cluster"
        title = (" title='Entité portée par le centroïde de son cluster "
                 "(résidu regroupé par similarité)'" if cluster else "")
        chips.append(
            f"<span{title} style='background:{color}22;color:{color};"
            f"border:1px {'dotted' if cluster else ('dashed' if e.get('uncertain') else 'solid')} {color};"
            f"border-radius:10px;padding:1px 8px;margin:1px;"
            f"font-size:0.8em;white-space:nowrap;display:inline-block'>"
            f"<b>{html.escape(e.get('type',''))}</b> · {label}{uncert}{props_html}</span>"
        )
    return " ".join(chips) or "<span style='color:#999'>—</span>"


def render_atom_table(rows: list[dict]) -> str:
    head = ("<tr style='text-align:left;border-bottom:2px solid #555'>"
            "<th>Statut</th><th>Valeur brute</th><th>Entités extraites</th>"
            "<th>Occ.</th></tr>")
    body = []
    for r in rows:
        label, color = STATUS_LABELS.get(r["status"], (r["status"], "#555"))
        raw = html.escape(str(r["value"] or ""))
        if len(raw) > 120:
            raw = raw[:117] + "…"
        ents = json.loads(r["entities"] or "[]")
        body.append(
            f"<tr style='border-bottom:1px solid #eee'>"
            f"<td style='color:{color};white-space:nowrap'>{label}</td>"
            f"<td><code>{raw}</code></td>"
            f"<td>{entity_badges(ents)}</td>"
            f"<td>{r['occurrences']}</td></tr>"
        )
    return f"<table style='width:100%;border-collapse:collapse'>{head}{''.join(body)}</table>"


def render_tab_atomisation(fields: pd.DataFrame):
    st.caption(
        "Entonnoir : Passe 1 règles déterministes (Manuel de la base) → "
        "Passe 2 clustering du résidu (rapidfuzz + n-grammes) → centroïdes "
        "marqués « prêts » pour la passe LLM (hors périmètre actuel)."
    )
    a_left, a_right = st.columns([2, 1])
    with a_left:
        field = st.selectbox(
            "Champ à atomiser", sorted(fields["Champ"].tolist()), key="atom_field",
            format_func=lambda c: (
                f"{c}  "
                f"({int(fields.loc[fields['Champ'] == c, 'Valeurs uniques'].iloc[0]):,} valeurs uniques)"
            ).replace(",", " "),
        )
    sq = get_sq()

    job = atomstore.running_job_for_field(sq, field)
    if job is None:
        recent = sq.execute(
            "SELECT * FROM atom_jobs WHERE field=? ORDER BY id DESC LIMIT 1", [field]
        ).fetchone()
        last = dict(recent) if recent else None
        c1, c2, _ = st.columns([1, 1, 2])
        with c1:
            if st.button("⚙️ Échantillon (200)", width="stretch"):
                jid = atomstore.create_job(sq, field, "sample", 200)
                atomize.spawn_worker(jid)
                st.cache_data.clear()
                st.rerun()
        with c2:
            if st.button("🚀 Champ complet", width="stretch"):
                jid = atomstore.create_job(sq, field, "full", None)
                atomize.spawn_worker(jid)
                st.cache_data.clear()
                st.rerun()
        if last:
            st.caption(
                (f"Dernier job #{last['id']} — statut {last['status']} · "
                 f"{last['processed']:,}/{last['total']:,} valeurs · "
                 f"{last['n_rules']:,} résolues par règles · "
                 f"{last['n_clusters']:,} centroïdes prêts pour l'IA.").replace(",", " ")
            )
            if last["status"] in ("stopped", "error"):
                bc1, bc2, _ = st.columns([1, 1, 2])
                with bc1:
                    if st.button("▶️ Reprendre", width="stretch", key=f"resume_{field}"):
                        atomstore.mark_resumable(sq, last["id"])
                        atomize.spawn_worker(last["id"])
                        st.cache_data.clear()
                        st.rerun()
                with bc2:
                    if st.button("🗑️ Réinitialiser le champ", width="stretch",
                                 key=f"reset_{field}"):
                        atomstore.reset_field_atoms(sq, field)
                        st.cache_data.clear()
                        st.rerun()
            elif last["status"] == "done":
                if st.button("🗑️ Réinitialiser le champ (efface atomisés et clusters)",
                             key=f"reset_{field}"):
                    atomstore.reset_field_atoms(sq, field)
                    st.cache_data.clear()
                    st.rerun()
        return None  # pas de job actif : progression masquée
    return job


@st.fragment(run_every=2.0)
def job_progress(job_id: int, field: str):
    sq = get_sq()
    job = dict(atomstore.get_job(sq, job_id))
    if job["status"] == "done":
        st.success(
            f"✅ Job #{job_id} terminé — {job['n_rules']} valeurs résolues par "
            f"règles, {job['n_residu']} résidus regroupés en "
            f"{job['n_clusters']} centroïdes prêts pour la passe LLM."
        )
    elif job["status"] == "error":
        st.error(f"❌ Job #{job_id} en erreur : {job['message']}")
    else:
        total = job["total"] or 1
        frac = min(job["processed"] / total, 1.0)
        phase = "Passe 1 · règles déterministes" if job["phase"] == "passe1" else \
                "Passe 2 · clustering du résidu"
        if job["status"] == "queued":
            st.info("⏳ Job en file — lancement du worker…")
            if not pid_alive(job["pid"]):
                atomize.spawn_worker(job_id)
            return
        st.progress(frac, text=f"{phase} — {job['processed']:,} / {job['total']:,} valeurs"
                    .replace(",", " "))
        p_rules = job["n_rules"] / max(job["processed"], 1)
        eta = job_eta(job)
        c1, c2, c3, c4 = st.columns(4)
        c1.metric("Résolu par règles", f"{job['n_rules']:,}".replace(",", " "),
                  f"{p_rules:.0%} du traité")
        c2.metric("Résidu", f"{job['n_residu']:,}".replace(",", " "))
        c3.metric("Centroides", f"{job['n_clusters']:,}".replace(",", " ") if job["phase"] == "passe2" else "—")
        c4.metric("ETA", f"{eta:.0f} s" if eta else "—")
        if job["status"] == "running" and not pid_alive(job["pid"]):
            sq.execute(
                "UPDATE atom_jobs SET status='stopped', message='worker perdu', "
                "finished_at=datetime('now'), updated_at=datetime('now') WHERE id=?",
                [job_id],
            )
            st.warning("Worker interrompu (processus disparu) — reprise possible.")
        elif job["status"] == "running":
            if st.button("⏹ Demander l'arrêt"):
                atomstore.request_stop(sq, job_id)
                st.toast("Arrêt demandé au worker.")
        if job["status"] == "stopping":
            st.warning("Arrêt en cours…")


def render_before_after(field: str):
    sq = get_sq()
    n_atoms = sq.execute("SELECT COUNT(*) FROM atoms WHERE field=?", [field]).fetchone()[0]
    if not n_atoms:
        st.info("Aucune valeur atomisée pour ce champ — lancez un job ci-dessus.")
        return

    st.markdown("#### Tableau avant / après")
    f1, f2, f3 = st.columns([1, 2, 2])
    with f1:
        status_f = st.selectbox("Statut", ["Tous", "Résolu par règles",
                                           "Résidu (prêt IA)", "Correction manuelle"],
                                key="ba_status")
    with f2:
        types_f = st.multiselect("Type d'entité", type_names(), key="ba_types")
    with f3:
        search = st.text_input("Rechercher dans les valeurs", key="ba_search",
                               placeholder="ex. Avignon")

    total = count_atoms(field, status_f, tuple(types_f), search)
    page_size = st.selectbox("Lignes par page", [10, 25, 50], index=1, key="ba_psize")
    pages = max(1, math.ceil(total / page_size))
    page = st.number_input(f"Page (1–{pages})", 1, pages, 1, key="ba_page")
    rows = load_atoms(field, status_f, tuple(types_f), search,
                      page_size, (page - 1) * page_size)
    st.markdown(render_atom_table(rows), unsafe_allow_html=True)
    st.caption(f"{total:,} valeurs dans le filtre".replace(",", " "))

    if not rows:
        return

    st.markdown("#### Édition manuelle")
    st.caption(
        "La correction s'applique à la valeur dédoublonnée : elle est "
        "répercutée sur **toutes ses occurrences** et tous les individus liés."
    )
    occ_map = {r["value"]: r["occurrences"] for r in rows}
    pick = st.selectbox(
        "Valeur à corriger",
        list(occ_map),
        format_func=lambda v: (
            f"{v[:70]}… ({occ_map[v]} occ.)" if len(v) > 70
            else f"{v}  ({occ_map[v]} occ.)"
        ),
        key="ba_pick",
    )
    row = next(r for r in rows if r["value"] == pick)
    entities = json.loads(row["entities"] or "[]")
    flags = json.loads(row["flags"] or "{}")
    n_occ, n_refs = field_stats_occ_refs(field, pick)
    centroid_line = (
        f"**Centroïde du cluster :** `{row['centroid'][:120]}`  \n"
        if row.get("centroid") else ""
    )
    st.markdown(
        f"**Brut :** `{pick if len(pick) <= 200 else pick[:200] + '…'}`  \n"
        f"**Nettoyé :** `{flags.get('clean') or '—'}`  \n{centroid_line}"
        f"impact : {n_occ:,} occurrence(s), {n_refs:,} individu(s) lié(s)"
        .replace(",", " ")
    )

    edited: list[dict] = []
    for i, e in enumerate(entities):
        col_t, col_l, col_u, col_d = st.columns([2, 4, 1, 1])
        cur = e.get("type")
        opts = entity_type_options(cur)
        with col_t:
            t = st.selectbox("Type", opts,
                             index=opts.index(cur) if cur in opts else 0,
                             key=f"et_{i}")
        with col_l:
            lab = st.text_input("Libellé", e.get("label", ""), key=f"el_{i}",
                                label_visibility="collapsed")
        with col_u:
            unc = st.checkbox("Incertain", e.get("uncertain", False), key=f"eu_{i}")
        with col_d:
            st.markdown("<div style='height:28px'></div>", unsafe_allow_html=True)
            drop = st.checkbox("Suppr.", False, key=f"ed_{i}")
        if not drop and lab.strip():
            ne = dict(e)
            ne.update({"type": t, "label": lab.strip(), "uncertain": unc,
                       "source": "manuel"})
            edited.append(ne)

    with st.expander("➕ Ajouter une entité"):
        nt_opts = type_names() or [t["name"] for t in load_type_defs()]
        nt = st.selectbox("Type", nt_opts, key="add_type")
        nl = st.text_input("Libellé", key="add_label")
        nu = st.checkbox("Incertain", key="add_unc")

    if st.button("💾 Enregistrer la correction", type="primary"):
        if nl.strip():
            edited.append({"type": nt, "label": nl.strip(), "uncertain": nu,
                           "source": "manuel"})
        atomstore.save_manual_edit(sq, field, pick, edited, entities)
        st.cache_data.clear()
        st.toast(f"Valeur « {pick[:40]} » corrigée — répercutée sur {n_occ:,} "
                 "occurrences.".replace(",", " "))
        st.rerun()

    n_edits = sq.execute(
        "SELECT COUNT(*) FROM atom_audit WHERE field=?", [field]).fetchone()[0]
    if n_edits:
        with st.expander(f"📜 Historique des corrections manuelles ({n_edits})"):
            audit = sq.execute(
                """SELECT value, action, before, after, ts FROM atom_audit
                   WHERE field=? ORDER BY id DESC LIMIT 25""", [field]).fetchall()
            st.dataframe(
                pd.DataFrame([dict(a) for a in audit]),
                hide_index=True, width="stretch",
            )


def field_stats_occ_refs(field: str, value: str) -> tuple[int, int]:
    conn = get_conn()
    row = conn.execute(
        "SELECT occurrences, COALESCE(cardinality(refs),0) FROM field_values "
        "WHERE field=? AND value IS NOT DISTINCT FROM ?", [field, value]
    ).fetchone()
    return (row[0], row[1]) if row else (0, 0)


def render_clusters(field: str):
    sq = get_sq()
    clusters = sq.execute(
        """SELECT id, representative, n_members, sum_occ FROM clusters
           WHERE field=? ORDER BY sum_occ DESC LIMIT 10""", [field]).fetchall()
    if not clusters:
        return
    st.markdown("#### Centroïdes du résidu (file d'attente de la passe LLM)")
    st.dataframe(
        pd.DataFrame([dict(c) for c in clusters]),
        hide_index=True, width="stretch",
        column_config={
            "representative": "Représentant (centroïde)",
            "n_members": "Membres",
            "sum_occ": "Occurrences cumulées",
        },
    )
    st.caption("Ces représentants sont marqués `llm_status='ready'` : la passe 3 "
               "(Ollama, à venir) n'en traitera qu'un seul par groupe.")


# ------------------------------------------------------------- transformation
@st.cache_data(ttl=600, show_spinner=False)
def get_gaz() -> dict:
    """Gazetier des lieux (construit au premier besoin)."""
    sq = get_sq()
    gaz = atomize.load_gazetteer(sq)
    if not gaz:
        gaz = atomize.build_gazetteer(sq)
    return gaz


@st.cache_data(ttl=300, show_spinner=False)
def load_fiche_values(reference: str) -> list[dict]:
    conn = get_conn()
    rows = conn.execute(
        """SELECT field, value, COUNT(*) AS n FROM occurrences
           WHERE reference = ?
           GROUP BY field, value ORDER BY field, n DESC, value""",
        [reference],
    ).fetchall()
    return [{"field": r[0], "value": r[1], "n": r[2]} for r in rows]


@st.cache_data(ttl=30, show_spinner=False)
def fiche_atoms_map(fields: tuple[str, ...]) -> dict:
    """(champ, valeur) -> (statut mémorisé, entités stockées) pour les champs
    déjà passés par un job d'atomisation."""
    if not fields:
        return {}
    sq = get_sq()
    out: dict = {}
    CHUNK = 400  # limite SQLite ? max_number_expression_arg : requêtes par lots
    fl = list(fields)
    for i in range(0, len(fl), CHUNK):
        batch = fl[i:i + CHUNK]
        rows = sq.execute(
            f"""SELECT field, value, status, entities FROM atoms
                WHERE field IN ({','.join('?' * len(batch))})""",
            batch,
        ).fetchall()
        for r in rows:
            out[(r["field"], r["value"])] = (
                r["status"], json.loads(r["entities"] or "[]"))
    return out


SOURCE_LABELS = {
    "regle": ("📥 job · règles", "#2b8a3e"),
    "residu": ("📥 job · cluster (Fait)", "#e67700"),
    "manuel": ("✏️ correction manuelle", "#5f3dc4"),
}


# ------------------------------------------------ modèle nœud / relations
def _dot_escape(text: str) -> str:
    return (str(text).replace("\\", "\\\\").replace('"', '\\"')
            .replace("\n", " ").replace("\r", " "))


def _light(hexcolor: str, factor: float = 0.86) -> str:
    """Teinte pastel (mélange avec le blanc) pour le fond des nœuds."""
    h = str(hexcolor or "").lstrip("#")
    if len(h) != 6:
        return "#f1f3f5"
    try:
        r, g, b = (int(h[i:i + 2], 16) for i in (0, 2, 4))
    except ValueError:
        return "#f1f3f5"
    mix = lambda c: int(c + (255 - c) * factor)
    return f"#{mix(r):02x}{mix(g):02x}{mix(b):02x}"


def _short_field(field: str) -> str:
    return field.replace("[]", "").replace(".value", "")


def collect_fiche_graph(ref: str, subj_label: str,
                        graph_rows: list[tuple[str, list[dict]]]
                        ) -> tuple[dict, dict]:
    """Agregre le modèle produit par la transformation d'une fiche :
    nœuds d'entités dédupliqués par (type, libellé), arêtes indexées par
    champ porteur. Les entités PersonnePhysique au nom du sujet fusionnent
    dans le nœud sujet (champs « nommants », ex. identity.name)."""
    subj_type = atomize.SUBJECT_TYPE
    subject_fields: dict[str, int] = {}
    nodes: dict[tuple[str, str], dict] = {}
    for field, ents in graph_rows:
        for e in ents or []:
            t = str(e.get("type") or "?")
            lab = str(e.get("label") or "").strip()
            if not lab:
                continue
            if (t == subj_type and subj_label
                    and lab.casefold() == subj_label.casefold()):
                subject_fields[field] = subject_fields.get(field, 0) + 1
                continue
            nd = nodes.setdefault((t, lab), {"fields": {}, "uncertain": False})
            nd["fields"][field] = nd["fields"].get(field, 0) + 1
            nd["uncertain"] = nd["uncertain"] or bool(e.get("uncertain"))
    return nodes, subject_fields


def _edge_label(fields: list[str], rels: dict, mode: str) -> str:
    """Libellé d'arête : verbe du mapping si cartographié, sinon chemin
    court du champ ; `mode` choisit l'affichage verbe / chemin / les deux."""
    def one(f: str) -> str:
        verb = (rels.get(f) or {}).get("verb")
        if not verb:
            return _short_field(f)
        if mode == "verbes":
            return verb
        if mode == "complet":
            return f"{verb} · {_short_field(f)}"
        return _short_field(f)          # mode « champs » : ignorés ici

    labels = [one(f) for f in fields] if mode != "champs" else \
        [_short_field(f) for f in fields]
    out = ", ".join(labels[:2])
    if len(labels) > 2:
        out += f" +{len(labels) - 2}"
    return out


def build_fiche_dot(ref: str, subj_label: str, nodes: dict,
                    defs: dict[str, dict], relations: dict | None = None,
                    label_mode: str = "verbes") -> str:
    """Source Graphviz (digraphe en étoile) : entité sujet PersonnePhysique
    + un nœud par entité extraite, une arête par entité étiquetée de la
    relation du mapping champ → verbe (à défaut, du champ porteur)."""
    subj_type = atomize.SUBJECT_TYPE
    subj_color = defs.get(subj_type, {}).get("color", "#7048e8")
    lab = subj_label or f"fiche {ref}"
    if len(lab) > 44:
        lab = lab[:41] + "…"
    lines = [
        "digraph fiche {",
        "  rankdir=LR;",
        '  graph [fontname="Helvetica", nodesep=0.12, ranksep=0.8];',
        '  node [shape=box, style=filled, fontname="Helvetica", fontsize=10,'
        ' margin="0.16,0.08"];',
        '  edge [fontname="Helvetica", fontsize=8, color="#adb5bd",'
        ' fontcolor="#868e96", arrowsize=0.7];',
        f'  subj [label="{_dot_escape(subj_type)}\\n{_dot_escape(lab)}\\n'
        f'reference={_dot_escape(ref)}", fillcolor="{subj_color}",'
        ' fontcolor="white", peripheries=2];',
    ]
    for i, ((t, nlab), nd) in enumerate(sorted(nodes.items())):
        color = defs.get(t, {}).get("color", "#6b7280")
        shown = nlab if len(nlab) <= 44 else nlab[:41] + "…"
        unc = " ?" if nd.get("uncertain") else ""
        lines.append(
            f'  n{i} [label="{_dot_escape(t)}\\n{_dot_escape(shown)}{unc}",'
            f' fillcolor="{_light(color)}", color="{color}"];')
        fields = sorted(nd["fields"], key=lambda f: (-nd["fields"][f], f))
        rel = _edge_label(fields, relations or {}, label_mode)
        dash = "style=dashed, " if nd.get("uncertain") else ""
        lines.append(f'  subj -> n{i} [{dash}label="{_dot_escape(rel)}"];')
    lines.append("}")
    return "\n".join(lines)


def build_fiche_plotly(ref: str, subj_label: str, nodes: dict,
                       defs: dict[str, dict], relations: dict | None,
                       label_mode: str):
    """Vue radiale interactive (plotly) : sujet au centre, entités en cercle
    groupées par type ; survol = relation, champs, occurrences."""
    rels = relations or {}
    items = sorted(nodes.items(), key=lambda kv: (kv[0][0], kv[0][1]))
    n = len(items)
    import math as _m
    fig = go.Figure()
    pos: dict[tuple[str, str], tuple[float, float]] = {}
    R = 1.0
    for i, (key, _nd) in enumerate(items):
        ang = _m.pi / 2 - 2 * _m.pi * i / max(n, 1)
        pos[key] = (R * _m.cos(ang), R * _m.sin(ang))

    def rel_info(field: str) -> str:
        verb = (rels.get(field) or {}).get("verb")
        if not verb:
            return _short_field(field)
        return {"verbes": verb, "complet": f"{verb} · {_short_field(field)}",
                "champs": _short_field(field)}[label_mode]

    # arêtes (traits fins) + étiquettes au 2/3 du rayon (masquées si > 45)
    show_labels = n <= 45
    ex, ey, lx, ly, ltext, lhover = [], [], [], [], [], []
    for key, (x, y) in pos.items():
        ex += [0, x, None]
        ey += [0, y, None]
        fields = sorted(nodes[key]["fields"],
                        key=lambda f: (-nodes[key]["fields"][f], f))
        rel = _edge_label(fields, rels, label_mode)
        if show_labels:
            lx.append(x * 0.66); ly.append(y * 0.66)
            ltext.append(rel if len(rel) <= 28 else rel[:26] + "…")
            detail = "<br>".join(
                f"{rel_info(f)}  ({nodes[key]['fields'][f]}×)" for f in fields)
            lhover.append(detail)
    fig.add_scatter(x=ex, y=ey, mode="lines", hoverinfo="skip",
                    line=dict(color="#ced4da", width=1), showlegend=False)
    if show_labels:
        fig.add_scatter(x=lx, y=ly, mode="text", text=ltext,
                        textfont=dict(size=7, color="#495057"),
                        textposition="middle center",
                        customdata=lhover, showlegend=False,
                        hovertemplate="%{customdata}<extra></extra>")

    # nœuds d'entités
    mx, my, mtext, mcolor, mh, msize = [], [], [], [], [], []
    for key, (x, y) in pos.items():
        t, lab = key
        nd = nodes[key]
        mx.append(x); my.append(y)
        mtext.append(lab if len(lab) <= 34 else lab[:31] + "…")
        mcolor.append(defs.get(t, {}).get("color", "#6b7280"))
        fields = sorted(nd["fields"],
                        key=lambda f: (-nd["fields"][f], f))
        mh.append(f"<b>{t}</b> · {lab}"
                  + (" — incertain" if nd["uncertain"] else "")
                  + "<br>" + rel_info(fields[0]))
        msize.append(13)
    # étiquettes à l'extérieur du cercle, ancrées selon le quadrant
    anchors = ["middle right" if x > 0.35 else
               "middle left" if x < -0.35 else
               ("bottom center" if y > 0 else "top center")
               for x, _y in zip(mx, my)]
    fig.add_scatter(x=mx, y=my, mode="markers+text", text=mtext,
                    textposition=anchors,
                    textfont=dict(size=8, color="#343a46"),
                    marker=dict(color=mcolor, size=msize,
                                line=dict(width=1, color="#ffffff")),
                    customdata=mh, hovertemplate="%{customdata}<extra></extra>",
                    showlegend=False)

    # sujet au centre
    subj_color = defs.get(atomize.SUBJECT_TYPE, {}).get("color", "#7048e8")
    fig.add_scatter(x=[0], y=[0], mode="markers+text",
                    text=[f"◉ {subj_label or ('fiche ' + ref)}"],
                    textposition="bottom center",
                    textfont=dict(size=10, color=subj_color),
                    marker=dict(symbol="circle", size=26, color=subj_color,
                                line=dict(width=2, color="#ffffff")),
                    customdata=[f"<b>{atomize.SUBJECT_TYPE}</b> (sujet)<br>"
                                f"reference = {ref}"],
                    hovertemplate="%{customdata}<extra></extra>",
                    showlegend=False)

    height = max(430, 16 * n + 220) if n <= 45 else 700
    fig.update_layout(
        height=height,
        margin=dict(l=40, r=40, t=30, b=60),
        xaxis=dict(visible=False, range=[-1.55, 1.55]),
        yaxis=dict(visible=False, range=[-1.35, 1.35], scaleanchor="x"),
        showlegend=False,
        hovermode="closest",
    )
    return fig


def render_fiche_graph(ref: str, name: str,
                       graph_rows: list[tuple[str, list[dict]]]):
    st.markdown("#### 🕸️ Modèle nœud / relations")
    st.caption(
        "La transformation produit une entité sujet **PersonnePhysique** "
        f"portant la `reference` racine (`{ref}`) ; chaque entité extraite "
        "des valeurs est un nœud relié au sujet par une arête étiquetée de "
        "la **relation** définie dans l'onglet « 🔗 Relations » (à défaut, "
        "du chemin du champ porteur). Le nom du sujet lui-même "
        "(identity.name…) fusionne dans son nœud central. **Survolez** un "
        "nœud ou une étiquette pour le détail (relations, champs, "
        "occurrences) ; les nœuds sont groupés par type (mêmes couleur et "
        "ordre)."
    )
    defs = {t["name"]: t for t in load_type_defs()}
    relations = load_field_relations()
    subj_label = "" if name == "—" else name
    nodes, subject_fields = collect_fiche_graph(ref, subj_label, graph_rows)
    if not nodes:
        st.info("Aucune entité extraite pour cette sélection de champs — "
                "pas de modèle nœud/relations à afficher.")
        return
    present = sorted({t for t, _ in nodes})
    keep = st.multiselect("Types de nœuds affichés", present, default=present,
                          key="graph_types")
    cap = st.selectbox("Nœuds maximums", ["30", "60", "120", "tout"], index=2,
                       key="graph_cap",
                       help="Au-delà, seules les entités les plus reliées au "
                            "sujet restent affichées (tout le détail reste "
                            "dans le tableau).")
    ctrl1, ctrl2 = st.columns(2)
    with ctrl1:
        rendu = st.radio(
            "Type de rendu", ["Interactif", "Graphviz"], index=0,
            horizontal=True, key="graph_render",
            help="Interactif (défaut) : survol, zoom et déplacement à la "
                 "souris. Graphviz : disposition hiérarchique statique.",
        )
    with ctrl2:
        mode = st.radio(
            "Étiquettes des arêtes",
            ["verbes", "complet", "champs"], index=0, horizontal=True,
            key="graph_label_mode",
            format_func=lambda m: {"verbes": "Verbes du mapping",
                                   "complet": "Verbes + champs",
                                   "champs": "Chemins de champs"}[m],
            help="Les verbes se définissent dans l'onglet « 🔗 Relations » ; "
                 "un champ non cartographié reste étiqueté par son chemin.",
        )
    if not keep:
        st.info("Aucun type sélectionné.")
        return
    shown = {k: v for k, v in nodes.items() if k[0] in keep}
    ranked = sorted(shown.items(),
                    key=lambda kv: (len(kv[1]["fields"]),
                                    sum(kv[1]["fields"].values())),
                    reverse=True)
    n_cap = {"30": 30, "60": 60, "120": 120, "tout": len(ranked)}[cap]
    kept = dict(ranked[:n_cap])
    hidden = len(ranked) - len(kept)

    dot = build_fiche_dot(ref, subj_label, kept, defs, relations, mode)
    if rendu == "Graphviz":
        st.graphviz_chart(dot, width="stretch")
    else:
        st.plotly_chart(
            build_fiche_plotly(ref, subj_label, kept, defs, relations, mode),
            width="stretch",
        )

    chips = []
    for t in present:
        n_t = sum(1 for (tt, _) in kept if tt == t)
        if not n_t:
            continue
        color = defs.get(t, {}).get("color", "#6b7280")
        chips.append(
            f"<span style='background:{color}22;color:{color};"
            f"border:1px solid {color};border-radius:10px;padding:1px 8px;"
            f"margin-right:4px;font-size:0.8em'>{t} · {n_t}</span>")
    st.markdown(" ".join(chips), unsafe_allow_html=True)
    involved = {f for nd in kept.values() for f in nd["fields"]}
    cartographies = sum(1 for f in involved if (relations.get(f) or {}).get("verb"))
    st.caption(
        f"{len(kept)} nœud(s) + entité sujet · {len(kept)} relation(s)"
        + (f" · {hidden} entité(s) masquée(s) par la limite" if hidden else "")
        + f" · {cartographies}/{len(involved)} champ(s) cartographié(s)"
        + (f" · {len(subject_fields)} champ(s) nommant directement le sujet"
           if subject_fields else "")
    )
    st.download_button(
        "⬇️ Exporter le modèle (DOT / Graphviz)", data=dot,
        file_name=f"modele_fiche_{ref}.dot", mime="text/vnd.graphviz",
        key="graph_dot_dl",
    )


def render_fiche_table(rows: list[dict], atoms_map: dict,
                       gaz: dict
                       ) -> tuple[str, int, int, list[tuple[str, list[dict]]]]:
    head = ("<tr style='text-align:left;border-bottom:2px solid #555'>"
            "<th>Champ</th><th>Valeur brute</th>"
            "<th>Transformation proposée</th><th>Origine</th></tr>")
    body, n_done, n_computed = [], 0, 0
    graph_rows: list[tuple[str, list[dict]]] = []
    for r in rows:
        field, value = r["field"], r["value"]
        shown = html.escape(str(value if value is not None else "(vide)"))
        if len(shown) > 160:
            shown = shown[:157] + "…"
        key = (field, value)
        if key in atoms_map:
            status, ents = atoms_map[key]
            src_label, src_color = SOURCE_LABELS.get(status, (status, "#555"))
            n_done += 1
        else:
            ents, _flags, _clean = atomize.apply_rules(value, gaz, field)
            if ents:
                src_label, src_color = "⚡ pré-calcul (règles)", "#1971c2"
            else:
                src_label, src_color = "⚡ pré-calcul · résidu", "#868e96"
            n_computed += 1
        if ents:
            graph_rows.append((field, ents))
        badges = entity_badges(ents) if ents else "<span style='color:#999'>—</span>"
        body.append(
            "<tr style='border-bottom:1px solid #eee'>"
            f"<td style='white-space:nowrap'><code>{html.escape(field)}</code>"
            + (f" <b style='color:#888'>×{r['n']}</b>" if r["n"] > 1 else "")
            + "</td>"
            f"<td><code>{shown}</code></td>"
            f"<td>{badges}</td>"
            f"<td style='color:{src_color};white-space:nowrap;font-size:0.85em'>{src_label}</td>"
            "</tr>"
        )
    return (f"<table style='width:100%;border-collapse:collapse'>{head}{''.join(body)}</table>"
            if body else ""), n_done, n_computed, graph_rows


def render_tab_transformation():
    st.caption(
        "Pour une fiche (individu) donnée : d'abord le **modèle "
        "nœud/relations** produit par la transformation (synthèse "
        "visuelle), puis le détail ligne à ligne — valeurs brutes de chaque "
        "champ `*.value` et leur découpage proposé en entités typées. "
        "Les champs déjà atomisés affichent le résultat mémorisé (jobs, "
        "clustering, corrections manuelles) ; les autres sont "
        "pré-calculés à la volée par le moteur de règles."
    )
    c1, c2 = st.columns([1, 3])
    with c1:
        ref = st.text_input("Numéro de fiche (reference)", key="transf_ref",
                            placeholder="ex. 23693").strip()
    with c2:
        st.markdown(
            "<div style='margin-top:28px'>Exemples : "
            + " · ".join(
                f"<code>{ex}</code>" for ex in
                ("23693", "1533", "12000", "51944", "58754"))
            + "</div>",
            unsafe_allow_html=True,
        )
    if not ref:
        st.info("Saisissez un numéro de fiche pour afficher ses transformations.")
        return
    rows = load_fiche_values(ref)
    if not rows:
        st.warning(f"Aucune valeur `*.value` trouvée pour la fiche **{ref}** "
                   "(vérifiez le numéro).")
        return
    name = next((r["value"] for r in rows
                 if r["field"] == "identity.name[].value" and r["value"]), "—")
    st.success(f"Fiche **{ref}** — {name} · {len(rows)} (champ, valeur) distincts")

    # Règle de modèle : l'objet prosopography donne suite à une entité sujet
    # PersonnePhysique portant la `reference` racine en propriété obligatoire.
    subject = atomize.subject_entity(ref, None if name == "—" else name)
    subj_color = type_color_map().get(atomize.SUBJECT_TYPE, "#7048e8")
    st.markdown(
        "<div style='background:#f8f9fb;border:1px solid #d6dae1;"
        f"border-left:4px solid {subj_color};border-radius:6px;"
        "padding:8px 12px;margin:6px 0 10px'>"
        "<span style='color:#555'>Objet <code>prosopography</code> → "
        "entité sujet&nbsp;: </span>"
        + entity_badges([subject])
        + "<div style='color:#77808d;font-size:0.85em;margin-top:4px'>"
        "Le champ <code>reference</code> est à la <b>racine</b> du document "
        "(ce n'est pas un champ <code>*.value</code>, il n'apparaît donc pas "
        "dans le tableau ci-dessous) : il devient la propriété obligatoire "
        "<code>reference</code> de cette PersonnePhysique — définie dans "
        "l'onglet « 🏷️ Types cible » — et rattache toutes les entités "
        "extraites des valeurs de la fiche.</div></div>",
        unsafe_allow_html=True,
    )
    # sélection des champs avec auto-complete intégré (multiselect) ; la
    # saisie libre partielle reste acceptée (allow_creation) et filtre en
    # sous-chaîne. Aucun champ coché = tous les champs.
    field_options = sorted({r["field"] for r in rows})
    chosen = st.multiselect(
        "Filtrer les champs", field_options,
        placeholder="ex. curriculum, status…",
        key="transf_fields",
        accept_new_options=True,
        help="Tapez quelques caractères : les noms de champ correspondants "
             "sont proposés. Plusieurs selections combinables (OU) ; une "
             "sous-chaîne libre (ex. « identity ») est acceptée. Vide = tout.",
    ) or []

    def _keep(field: str) -> bool:
        if not chosen:
            return True
        return any(c.lower() in field.lower() or c == field for c in chosen)

    visible = [r for r in rows if _keep(r["field"])]
    if len(visible) > 100:
        cap = st.selectbox("Lignes affichées", ["100", "500", "tout"],
                           index=0, key="transf_cap",
                           help=f"{len(visible)} (champ, valeur) après filtre ; "
                           "limitez l'affichage pour les très grosses fiches.")
        cap_n = {"100": 100, "500": 500, "tout": len(visible)}[cap]
    else:
        cap_n = len(visible)
    atoms_map = fiche_atoms_map(tuple(sorted({r["field"] for r in rows})))
    table_html, n_done, n_computed, graph_rows = render_fiche_table(
        visible[:cap_n], atoms_map, get_gaz())
    if len(visible) > cap_n:
        st.info(f"Affichage limité à {cap_n} lignes sur {len(visible)} "
                "— affinez avec la sélection de champs.")
    if not table_html:
        st.info("Aucune ligne pour cette sélection de champs.")
        return

    # d'abord la synthèse visuelle (modèle nœud/relations), puis le détail
    render_fiche_graph(ref, name, graph_rows)
    st.divider()
    st.markdown("#### 📋 Détail ligne à ligne")
    st.markdown(table_html, unsafe_allow_html=True)
    st.caption(
        f"{n_done} valeur(s) issue(s) des jobs d'atomisation, "
        f"{n_computed} pré-calculée(s) à la volée. Pour mémoriser un champ, "
        "lancez son job dans l'onglet « 🧩 Atomisation »."
    )


@st.cache_data(ttl=120, show_spinner=False)
def load_type_usage() -> dict:
    """Usages (atomes, entités) de chaque type cible — un seul scan JSON."""
    return atomstore.type_usage_map(get_sq())


def render_tab_types():
    st.caption(
        "Définition des **types cible** des entités extraites : création, "
        "édition (couleur, description, activation, renommage), suppression, "
        "et propriétés de chaque type. Ces types alimentent les filtres, les "
        "sélecteurs d'entités et la couleur des badges des autres onglets."
    )
    sq = get_sq()
    types = atomstore.list_entity_types(sq)
    usage = load_type_usage()

    # -------------------------------------------------------- vue d'ensemble
    head = ("<tr style='text-align:left;border-bottom:2px solid #555'>"
            "<th>Type</th><th>Description</th><th>Statut</th>"
            "<th>Propriétés</th><th>Atomes · Entités utilisant le type</th></tr>")
    body = []
    for t in types:
        n_atoms, n_ents = usage.get(t["name"], (0, 0))
        chip = (f"<span style='background:{t['color']}22;color:{t['color']};"
                f"border:1px solid {t['color']};border-radius:10px;"
                f"padding:1px 8px;font-size:0.85em;white-space:nowrap'>"
                f"<b>{html.escape(t['name'])}</b></span>")
        body.append(
            "<tr style='border-bottom:1px solid #eee'>"
            f"<td style='white-space:nowrap'>{chip}</td>"
            f"<td>{html.escape(t['description'] or '—')}</td>"
            f"<td style='white-space:nowrap'>{'🟢 actif' if t['active'] else '⚪ inactif'}</td>"
            f"<td>{t['n_props']}</td>"
            f"<td style='white-space:nowrap'>{n_atoms:,} · {n_ents:,}</td></tr>"
            .replace(",", " ")
        )
    st.markdown(
        f"<table style='width:100%;border-collapse:collapse'>{head}{''.join(body)}</table>",
        unsafe_allow_html=True,
    )
    st.divider()

    col_create, col_manage = st.columns([1, 2])

    def _flash(section: str, message: str) -> None:
        st.session_state["tt_err"] = (section, message)

    # ------------------------------------------------------------- création
    def _create_type():
        name = (st.session_state.get("tt_new_name") or "").strip()
        try:
            atomstore.create_entity_type(sq, name,
                                         st.session_state["tt_new_color"],
                                         st.session_state.get("tt_new_desc"))
        except ValueError as err:
            _flash("create", str(err))
        else:
            # callback = exécuté avant les widgets : modifier tt_sel est licite
            st.session_state["tt_sel"] = name
            st.session_state.pop("tt_new_name", None)
            st.session_state.pop("tt_new_desc", None)
            st.cache_data.clear()
            st.toast(f"Type « {name} » créé.")

    with col_create:
        st.markdown("#### ➕ Créer un type cible")
        n_name = st.text_input("Nom (identifiant, sans espace)",
                               key="tt_new_name", placeholder="ex. Fonction")
        n_color = st.color_picker("Couleur du badge", value="#0d9488",
                                  key="tt_new_color")
        n_desc = st.text_input("Description", key="tt_new_desc",
                               placeholder="rôle de ce type dans le corpus…")
        st.button("✅ Créer le type", type="primary", width="stretch",
                  key="tt_create_btn", disabled=not n_name.strip(),
                  on_click=_create_type)
        if st.session_state.get("tt_err", ("",))[0] == "create":
            st.error(st.session_state.pop("tt_err")[1])

    # --------------------------------------------------------- édition / props
    with col_manage:
        st.markdown("#### ✏️ Éditer un type et ses propriétés")
        if not types:
            st.info("Aucun type défini — créez-en un à gauche.")
            return
        names = [t["name"] for t in types]
        sel = st.selectbox(
            "Type à gérer", names, key="tt_sel",
            format_func=lambda n: (
                n + ("" if next(t for t in types if t["name"] == n)["active"]
                     else "  ·  inactif")),
        )
        t = atomstore.get_entity_type(sq, sel)
        # absent de la carte des usages = aucune entité stockée de ce type
        n_atoms, n_ents = usage.get(sel, (0, 0))

        e_name = st.text_input(
            "Nom", t["name"], key=f"tt_edit_name_{sel}",
            help="Renommer un type déjà utilisé met à jour toutes les "
                 "entités stockées (atoms.entities) en cascade.",
        )
        c1, c2 = st.columns([1, 3])
        with c1:
            e_color = st.color_picker("Couleur", t["color"],
                                      key=f"tt_edit_color_{sel}")
        with c2:
            e_desc = st.text_input("Description", t["description"] or "",
                                   key=f"tt_edit_desc_{sel}")
        e_active = st.checkbox("Type actif (proposé dans les sélecteurs et "
                               "les filtres d'entités)", bool(t["active"]),
                               key=f"tt_edit_active_{sel}")

        def _save_type(old: str):
            new = (st.session_state.get(f"tt_edit_name_{old}") or "").strip()
            try:
                target = old
                if new and new != old:
                    atomstore.rename_entity_type(sq, old, new)
                    target = new
                atomstore.update_entity_type(
                    sq, target,
                    st.session_state[f"tt_edit_color_{old}"],
                    st.session_state.get(f"tt_edit_desc_{old}"),
                    st.session_state[f"tt_edit_active_{old}"],
                )
            except ValueError as err:
                _flash("save", str(err))
            else:
                if target != old:
                    st.session_state["tt_sel"] = target
                st.cache_data.clear()
                st.toast(f"Type « {target} » mis à jour.")

        def _delete_type(name: str):
            atomstore.delete_entity_type(sq, name)
            st.session_state.pop("tt_sel", None)
            st.cache_data.clear()
            st.toast(f"Type « {name} » supprimé.")

        renamed = e_name.strip() != sel and e_name.strip() != ""
        confirm = False
        if renamed and n_ents:
            confirm = st.checkbox(
                f"⚠️ {n_ents:,} entités stockées utilisent « {sel} » — "
                "je confirme la mise à jour en cascade de leurs types."
                .replace(",", " "),
                key=f"tt_rename_confirm_{sel}",
            )
        b1, b2, _ = st.columns([1, 1, 2])
        with b1:
            st.button("💾 Enregistrer", type="primary", width="stretch",
                      key=f"tt_save_{sel}",
                      disabled=(renamed and n_ents and not confirm),
                      on_click=_save_type, args=(sel,))
        with b2:
            with st.expander("🗑️ Supprimer ce type"):
                if n_ents:
                    st.warning(
                        f"Suppression impossible : le type est utilisé par "
                        f"{n_atoms:,} valeur(s) atomisée(s) "
                        f"({n_ents:,} entités). Décochez « Type actif » pour "
                        "le retirer des sélecteurs, ou commencez par "
                        "réattribuer ses entités (onglet Atomisation → "
                        "édition manuelle).".replace(",", " ")
                    )
                else:
                    del_ok = st.checkbox("Confirmer la suppression (propriétés "
                                         "comprises)", key=f"tt_del_{sel}")
                    st.button("🗑️ Supprimer", width="stretch",
                              key=f"tt_del_btn_{sel}", disabled=not del_ok,
                              on_click=_delete_type, args=(sel,))
        if st.session_state.get("tt_err", ("",))[0] == "save":
            st.error(st.session_state.pop("tt_err")[1])

        # ------------------------------------------------------ propriétés
        st.markdown(f"##### 🧩 Propriétés du type « {sel} »")
        st.caption("Attributs attendus pour les entités de ce type "
                   "(schéma indicatif pour la passe LLM et les corrections "
                   "manuelles).")
        props = atomstore.list_type_props(sq, sel)
        dtypes = atomstore.PROP_DTYPES
        h1, h2, h3, h4, h5 = st.columns([2, 1.4, 0.9, 3.1, 0.7])
        h1.markdown("**Nom**")
        h2.markdown("**Donnée**")
        h3.markdown("**Oblig.**")
        h4.markdown("**Description**")
        h5.markdown("")
        for i, p in enumerate(props):
            c1, c2, c3, c4, c5 = st.columns([2, 1.4, 0.9, 3.1, 0.7])
            with c1:
                st.text_input("Nom", p["name"], label_visibility="collapsed",
                              key=f"tp_n_{sel}_{i}")
            with c2:
                st.selectbox("Type de donnée", dtypes,
                             index=dtypes.index(p["dtype"])
                             if p["dtype"] in dtypes else 0,
                             label_visibility="collapsed",
                             key=f"tp_t_{sel}_{i}")
            with c3:
                st.checkbox("Obligatoire", bool(p["required"]),
                            label_visibility="collapsed",
                            key=f"tp_r_{sel}_{i}")
            with c4:
                st.text_input("Description", p["description"] or "",
                              label_visibility="collapsed",
                              key=f"tp_d_{sel}_{i}")
            with c5:
                st.markdown("<div style='height:28px'></div>",
                            unsafe_allow_html=True)
                st.checkbox("Supprimer", False, key=f"tp_x_{sel}_{i}")
        if not props:
            st.caption("_Aucune propriété définie pour ce type._")

        with st.expander("➕ Ajouter une propriété"):
            c1, c2, c3 = st.columns([2, 1.4, 0.9])
            with c1:
                st.text_input("Nom", key=f"tp_new_n_{sel}")
            with c2:
                st.selectbox("Type de donnée", dtypes, key=f"tp_new_t_{sel}")
            with c3:
                st.markdown("<div style='height:28px'></div>",
                            unsafe_allow_html=True)
                st.checkbox("Obligatoire", key=f"tp_new_r_{sel}")
            st.text_input("Description", key=f"tp_new_d_{sel}")

        def _save_props(tname: str, n_existing: int):
            rows: list[dict] = []
            for i in range(n_existing):
                if st.session_state.get(f"tp_x_{tname}_{i}"):
                    continue
                rows.append({
                    "name": st.session_state.get(f"tp_n_{tname}_{i}") or "",
                    "dtype": st.session_state.get(f"tp_t_{tname}_{i}", "texte"),
                    "required": st.session_state.get(f"tp_r_{tname}_{i}", False),
                    "description": st.session_state.get(f"tp_d_{tname}_{i}") or "",
                })
            nn = (st.session_state.get(f"tp_new_n_{tname}") or "").strip()
            if nn:
                rows.append({
                    "name": nn,
                    "dtype": st.session_state.get(f"tp_new_t_{tname}", "texte"),
                    "required": st.session_state.get(f"tp_new_r_{tname}", False),
                    "description": st.session_state.get(f"tp_new_d_{tname}") or "",
                })
            try:
                atomstore.replace_type_props(sq, tname, rows)
            except ValueError as err:
                _flash("props", str(err))
            else:
                # réinitialise toutes les saisies (les index de lignes ont
                # pu se décaler après suppressions)
                for k in (f"tp_new_n_{tname}", f"tp_new_t_{tname}",
                          f"tp_new_r_{tname}", f"tp_new_d_{tname}"):
                    st.session_state.pop(k, None)
                for i in range(n_existing):
                    for pre in ("tp_n", "tp_t", "tp_r", "tp_d", "tp_x"):
                        st.session_state.pop(f"{pre}_{tname}_{i}", None)
                st.cache_data.clear()
                st.toast(f"Propriétés du type « {tname} » enregistrées.")

        st.button("💾 Enregistrer les propriétés", key=f"tp_save_{sel}",
                  on_click=_save_props, args=(sel, len(props)))
        if st.session_state.get("tt_err", ("",))[0] == "props":
            st.error(st.session_state.pop("tt_err")[1])


def render_tab_relations():
    st.caption(
        "Mapping des champs `*.value` vers des **relations sémantiques** : "
        "dans le modèle nœud/relations de l'onglet « 🔀 Transformation », "
        "l'arête entité sujet → entité extraite issue d'un champ porte le "
        "verbe défini ici (ex. `origin.birthPlace[].value` → « né(e) à »). "
        "Un champ non cartographié reste étiqueté par son chemin."
    )
    sq = get_sq()
    rels = atomstore.list_field_relations(sq)
    rels_map = {r["field"]: r for r in rels}
    flds = load_fields()
    occ_by_field = dict(zip(flds["Champ"], flds["Occurrences"]))

    occ_total = int(flds["Occurrences"].sum())
    occ_map = sum(int(occ_by_field.get(f, 0)) for f in rels_map)
    c1, c2, c3 = st.columns(3)
    c1.metric("Relations définies", f"{len(rels):,}".replace(",", " "))
    c2.metric("Couverture du volume de valeurs",
              f"{occ_map / occ_total:.1%}" if occ_total else "—",
              help="Part des occurrences portées par des champs cartographiés.")
    c3.metric("Champs du corpus", f"{len(flds):,}".replace(",", " "))

    # ------------------------------------------------------ relations listées
    st.markdown("#### Relations définies")
    if rels:
        head = ("<tr style='text-align:left;border-bottom:2px solid #555'>"
                "<th>Champ</th><th>Relation (sujet → entité)</th>"
                "<th>Type attendu</th><th>Note</th><th>Occurrences</th></tr>")
        colors = type_color_map()
        body = []
        for r in sorted(rels, key=lambda x: -occ_by_field.get(x["field"], 0)):
            t = r["target_type"]
            color = colors.get(t, "#6b7280")
            tt = (f"<span style='background:{color}22;color:{color};"
                  f"border:1px solid {color};border-radius:10px;padding:1px 8px;"
                  f"font-size:0.8em'>{html.escape(t)}</span>"
                  if t else "<span style='color:#999'>tout type</span>")
            body.append(
                "<tr style='border-bottom:1px solid #eee'>"
                f"<td><code>{html.escape(r['field'])}</code></td>"
                "<td><b>→</b> "
                f"<span style='background:#1971c222;color:#1971c2;"
                "border:1px solid #1971c2;border-radius:10px;padding:1px 8px;"
                f"font-size:0.85em'>{html.escape(r['verb'])}</span></td>"
                f"<td>{tt}</td><td>{html.escape(r['note'] or '—')}</td>"
                f"<td>{occ_by_field.get(r['field'], 0):,}</td></tr>"
                .replace(",", " ")
            )
        st.markdown(
            f"<table style='width:100%;border-collapse:collapse'>{head}{''.join(body)}</table>",
            unsafe_allow_html=True,
        )
        orphelins = [r["field"] for r in rels if r["field"] not in occ_by_field]
        if orphelins:
            st.caption("Champs cartographiés absents du corpus actuel "
                       "(extraction plus ancienne ?) : "
                       + " · ".join(f"`{f}`" for f in orphelins))
    else:
        st.info("Aucune relation définie — le graphe utilise pour l'instant "
                "les chemins de champs.")

    st.divider()

    # ------------------------------------------------------------- éditeur
    st.markdown("#### ✏️ Cartographier un champ")
    mapped_first = [f for f in flds["Champ"] if f in rels_map]
    rest = [f for f in flds["Champ"] if f not in rels_map]
    extra = sorted(set(rels_map) - set(mapped_first) - set(rest))
    options = mapped_first + rest + extra
    if not options:
        st.warning("Aucun champ disponible dans la base extraite.")
        return

    def _fmt(f: str) -> str:
        r = rels_map.get(f)
        occ = int(occ_by_field.get(f, 0))
        return (f"{f}  —  {r['verb']}" if r else f"{f}") + \
            f"  ({occ:,} occ.)".replace(",", " ")

    sel = st.selectbox("Champ à cartographier", options, key="rel_sel",
                       format_func=_fmt,
                       help="Les champs déjà cartographiés apparaissent en "
                            "tête ; la zone de recherche filtre par "
                            "sous-chaîne.")
    r = rels_map.get(sel) or {}
    verb = st.text_input("Relation (sujet → entité)", value=r.get("verb", ""),
                         key=f"rel_verb_{sel}",
                         placeholder="ex. né(e) à, a obtenu le grade de…")
    type_opts = ["— peu importe —"] + [t["name"] for t in load_type_defs()]
    cur_tt = r.get("target_type")
    if cur_tt and cur_tt not in type_opts:
        type_opts.append(cur_tt)
    tt = st.selectbox("Type attendu de l'entité liée (informatif)", type_opts,
                      index=type_opts.index(cur_tt) if cur_tt in type_opts else 0,
                      key=f"rel_tt_{sel}",
                      help="Rappel du type que ce champ produit "
                           "habituellement ; n'altère pas l'extraction.")
    note = st.text_input("Note", value=r.get("note") or "",
                         key=f"rel_note_{sel}",
                         placeholder="précisions d'usage, source du manuel…")
    b1, b2, _ = st.columns([1, 1, 2])
    with b1:
        if st.button("💾 Enregistrer la relation", type="primary",
                     width="stretch", key=f"rel_save_{sel}"):
            try:
                atomstore.upsert_field_relation(
                    sq, sel, verb,
                    None if tt.startswith("—") else tt, note)
            except ValueError as err:
                st.error(str(err))
            else:
                st.cache_data.clear()
                st.toast(f"Champ « {sel} » → « {verb.strip()} ».")
                st.rerun()
    with b2:
        if sel in rels_map:
            if st.button("🗑️ Retirer la cartographie", width="stretch",
                         key=f"rel_del_{sel}"):
                atomstore.delete_field_relation(sq, sel)
                for k in (f"rel_verb_{sel}", f"rel_tt_{sel}", f"rel_note_{sel}"):
                    st.session_state.pop(k, None)
                st.cache_data.clear()
                st.toast(f"Cartographie de « {sel} » retirée.")
                st.rerun()

    with st.expander("🎯 Suggérer : champs majeurs non cartographiés"):
        if not rest:
            st.success("Tous les champs du corpus sont cartographiés.")
        else:
            rows_ = [{"Champ": f, "Occurrences": int(occ_by_field.get(f, 0))}
                     for f in rest[:15]]
            st.dataframe(pd.DataFrame(rows_), hide_index=True, width="stretch")
            st.caption("Sélectionnez l'un d'eux dans le champ ci-dessus pour "
                       "lui donner un verbe de relation.")


# ---------------------------------------------------------------- UI
st.title("🔎 Studium · champs `*.value`")

if not DB_PATH.exists():
    st.error(
        f"Base introuvable : `{DB_PATH}`.\n\n"
        "Lancez d'abord l'extraction : `.venv/bin/python extract.py`"
    )
    st.stop()

fields = load_fields()
tab_explore, tab_atom, tab_transf, tab_types, tab_rel = st.tabs(
    ["📊 Explorateur de champs", "🧩 Atomisation", "🔀 Transformation",
     "🏷️ Types cible", "🔗 Relations"]
)

# ============================ onglet 1 : explorateur
with tab_explore:
    st.subheader("Champs porteurs de valeur")
    left, right = st.columns([1, 2])
    with left:
        search = st.text_input(
            "Rechercher un champ",
            placeholder="ex. status, manuscrits…",
            help="Filtre par sous-chaîne (insensible à la casse) sur le chemin complet.",
        )
    with right:
        st.caption(
            f"{len(fields):,} champs · {int(fields['Occurrences'].sum()):,} occurrences au total"
            .replace(",", " ")
        )

    visible = (fields[fields["Champ"].str.contains(search, case=False, regex=False)]
               if search else fields)
    st.dataframe(
        visible,
        hide_index=True,
        width="stretch",
        height=min(420, 36 * len(visible) + 40),
        column_config={
            "Occurrences": st.column_config.NumberColumn(format="%d"),
            "Valeurs uniques": st.column_config.NumberColumn(format="%d"),
            "Individus liés": st.column_config.NumberColumn(format="%d"),
        },
    )

    candidates = visible["Champ"].tolist()
    choice = st.selectbox(
        "Champ à analyser",
        candidates,
        index=0 if candidates else None,
        disabled=not candidates,
        format_func=lambda c: f"{c}  ({int(fields.loc[fields['Champ'] == c, 'Occurrences'].iloc[0]):,} occ.)".replace(",", " "),
    )

    if choice:
        st.divider()
        st.subheader(f"Champ `{choice}`")
        stats = field_stats(choice)

        k1, k2, k3, k4 = st.columns(4)
        k1.metric("Occurrences totales", f"{stats['occurrences']:,}".replace(",", " "))
        k2.metric("Valeurs uniques", f"{stats['distinct']:,}".replace(",", " "))
        k3.metric(
            "Taux de répétition",
            f"{stats['repetition']:.2%}",
            help="Part des occurrences qui ne sont pas une première (1 − valeurs uniques/occurrences).",
        )
        k4.metric("Individus liés", f"{stats['refs']:,}".replace(",", " "))

        top = st.slider(
            "Valeurs affichées dans le graphique de Pareto",
            min_value=10, max_value=min(150, MAX_PARETO_BARS), value=30, step=10,
        )
        pareto = load_pareto(choice, top)
        fig = go.Figure()
        fig.add_bar(name="Occurrences", x=list(range(len(pareto))), y=pareto["occurrences"],
                    marker_color="#4c78a8", hovertext=pareto["value"],
                    hovertemplate="%{hovertext}<br>%{y} occ.<extra></extra>")
        fig.add_scatter(name="Couverture cumulée", x=list(range(len(pareto))),
                        y=pareto["coverage"] * 100, yaxis="y2", mode="lines+markers",
                        line=dict(color="#f58518", width=2),
                        hovertemplate="%{y:.1f}% du volume cumulé<extra></extra>")
        fig.update_layout(
            height=420,
            margin=dict(l=10, r=10, t=40, b=10),
            xaxis=dict(title=f"Top {len(pareto)} des valeurs uniques", tickvals=[]),
            yaxis=dict(title="Occurrences"),
            yaxis2=dict(title="Couverture cumulée (%)", overlaying="y", side="right",
                        range=[0, 105], showgrid=False),
            legend=dict(orientation="h", y=1.08),
        )
        st.plotly_chart(fig, width="stretch")
        st.caption(
            f"Les {len(pareto)} valeurs les plus fréquentes couvrent "
            f"{pareto['coverage'].iloc[-1]:.1%} du volume d'occurrences du champ."
        )

        st.markdown("#### Valeurs uniques")
        v_search = st.text_input(
            "Filtrer les valeurs", placeholder="ex. Paris",
            key=f"vsearch_{choice}",
        )
        total_filtered = value_counts(choice, v_search)
        page_size = st.selectbox(
            "Lignes par page", [10, 25, 50, 100], index=1, key=f"psize_{choice}"
        )
        pages = max(1, math.ceil(total_filtered / page_size))
        page = st.number_input(
            f"Page (1–{pages})", min_value=1, max_value=pages, value=1,
            key=f"page_{choice}",
        )
        table = load_values(choice, v_search, page_size, (page - 1) * page_size)
        event = st.dataframe(
            table,
            hide_index=True,
            width="stretch",
            on_select="rerun",
            selection_mode="single-row",
            key=f"table_{choice}",
        )
        st.caption(f"{total_filtered:,} valeurs uniques".replace(",", " ")
                   + (f" · filtre « {v_search} »" if v_search else ""))

        sel = event.selection
        if sel and sel.rows:
            picked = table.iloc[sel.rows[0]]
            value = picked["Valeur brute"]
            n_refs, refs = refs_for_value(choice, value)
            st.markdown(f"##### Individus liés à la valeur « {str(value)[:80]}"
                        f"{'…' if len(str(value)) > 80 else ''} »")
            st.caption(f"{n_refs:,} référence(s) distincte(s)".replace(",", " "))
            shown = refs[:50]
            st.code(", ".join(shown) or "(aucune)", language=None)
            if n_refs > len(shown):
                st.caption(f"… et {n_refs - len(shown)} autres.")
            st.download_button(
                "Télécharger toutes les références (CSV)",
                data="reference\n" + "\n".join(refs),
                file_name=f"{choice.replace('[', '_').replace(']', '_')}.csv",
                mime="text/csv",
            )
        else:
            st.info("Sélectionnez une ligne du tableau pour afficher les "
                    "identifiants d'individus (`reference`) associés à la valeur.")

# ============================ onglet 2 : atomisation
with tab_atom:
    active_job = render_tab_atomisation(fields)
    if active_job:
        job_progress(active_job["id"], active_job["field"])
    cur_field = st.session_state.get("atom_field")
    if cur_field:
        render_before_after(cur_field)
        render_clusters(cur_field)

# ============================ onglet 3 : transformation par fiche
with tab_transf:
    render_tab_transformation()

# ============================ onglet 4 : définition des types cible
with tab_types:
    render_tab_types()

# ============================ onglet 5 : mapping champs → relations
with tab_rel:
    render_tab_relations()
