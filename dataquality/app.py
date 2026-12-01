#!/usr/bin/env python3
"""Explorateur & atomiseur des champs `*.value` de Studium.

- Explorateur : distribution des valeurs brutes (base DuckDB).
- Atomisation : pipeline en entonnoir (règles du Manuel → clustering →
  prêt pour la future passe LLM), piloté depuis la web UI, exécuté par un
  worker détaché qui écrit dans data/atomisation.sqlite.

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
from atomstore import ENTITY_TYPES

DB_PATH = Path(__file__).resolve().parent / "data" / "fields.duckdb"
MAX_PARETO_BARS = 200

st.set_page_config(page_title="Studium · Champs *.value & atomisation", layout="wide")

TYPE_COLORS = {
    "Fait": "#6b7280",
    "Lieu": "#2f9e44",
    "Moment": "#1971c2",
    "PersonnePhysique": "#7048e8",
    "PersonneMorale": "#e8590c",
    "Document": "#c2255c",
}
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
    for e in entities:
        color = TYPE_COLORS.get(e.get("type"), "#6b7280")
        label = html.escape(str(e.get("label", "")))
        if len(str(e.get("label", ""))) > 48:
            label = label[:45] + "…"
        uncert = " ?" if e.get("uncertain") else ""
        cluster = e.get("source") == "cluster"
        title = (" title='Entité portée par le centroïde de son cluster "
                 "(résidu regroupé par similarité)'" if cluster else "")
        chips.append(
            f"<span{title} style='background:{color}22;color:{color};"
            f"border:1px {'dotted' if cluster else ('dashed' if e.get('uncertain') else 'solid')} {color};"
            f"border-radius:10px;padding:1px 8px;margin:1px;"
            f"font-size:0.8em;white-space:nowrap;display:inline-block'>"
            f"<b>{html.escape(e.get('type',''))}</b> · {label}{uncert}</span>"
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
        types_f = st.multiselect("Type d'entité", ENTITY_TYPES, key="ba_types")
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
        with col_t:
            t = st.selectbox("Type", ENTITY_TYPES,
                             index=ENTITY_TYPES.index(e.get("type", "Fait")),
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
        nt = st.selectbox("Type", ENTITY_TYPES, key="add_type")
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


def render_fiche_table(rows: list[dict], atoms_map: dict,
                       gaz: dict) -> tuple[str, int, int]:
    head = ("<tr style='text-align:left;border-bottom:2px solid #555'>"
            "<th>Champ</th><th>Valeur brute</th>"
            "<th>Transformation proposée</th><th>Origine</th></tr>")
    body, n_done, n_computed = [], 0, 0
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
            if body else ""), n_done, n_computed


def render_tab_transformation():
    st.caption(
        "Pour une fiche (individu) donnée : les valeurs brutes de chaque "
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
    table_html, n_done, n_computed = render_fiche_table(
        visible[:cap_n], atoms_map, get_gaz())
    if len(visible) > cap_n:
        st.info(f"Affichage limité à {cap_n} lignes sur {len(visible)} "
                "— affinez avec la sélection de champs.")
    if not table_html:
        st.info("Aucune ligne pour cette sélection de champs.")
        return
    st.markdown(table_html, unsafe_allow_html=True)
    st.caption(
        f"{n_done} valeur(s) issue(s) des jobs d'atomisation, "
        f"{n_computed} pré-calculée(s) à la volée. Pour mémoriser un champ, "
        "lancez son job dans l'onglet « 🧩 Atomisation »."
    )


# ---------------------------------------------------------------- UI
st.title("🔎 Studium · champs `*.value`")

if not DB_PATH.exists():
    st.error(
        f"Base introuvable : `{DB_PATH}`.\n\n"
        "Lancez d'abord l'extraction : `.venv/bin/python extract.py`"
    )
    st.stop()

fields = load_fields()
tab_explore, tab_atom, tab_transf = st.tabs(
    ["📊 Explorateur de champs", "🧩 Atomisation", "🔀 Transformation"]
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
