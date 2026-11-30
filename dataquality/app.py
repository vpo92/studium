#!/usr/bin/env python3
"""Explorateur des champs `*.value` de Studium (base DuckDB extraite par extract.py).

Lancement :
    .venv/bin/streamlit run app.py
"""

from __future__ import annotations

import math
from pathlib import Path

import duckdb
import pandas as pd
import plotly.graph_objects as go
import streamlit as st

DB_PATH = Path(__file__).resolve().parent / "data" / "fields.duckdb"
MAX_PARETO_BARS = 200

st.set_page_config(page_title="Studium · Explorateur de champs *.value", layout="wide")


# ---------------------------------------------------------------- data layer
@st.cache_resource
def get_conn() -> duckdb.DuckDBPyConnection:
    return duckdb.connect(str(DB_PATH), read_only=True)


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


@st.cache_data(ttl=300, show_spinner=False)
def load_values(field: str, search: str, limit: int, offset: int) -> pd.DataFrame:
    conn = get_conn()
    where = "field = ?"
    params: list = [field]
    if search:
        where += ' AND lower(value) LIKE ?'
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


@st.cache_data(ttl=300, show_spinner=False)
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


@st.cache_data(ttl=300, show_spinner=False)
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
        # taux de répétition : part des occurrences qui ne sont pas une 1re fois
        "repetition": (1 - distinct / occ) if occ else 0.0,
    }


@st.cache_data(ttl=300, show_spinner=False)
def refs_for_value(field: str, value: str | None) -> tuple[int, list[str]]:
    row = get_conn().execute(
        "SELECT cardinality(refs), refs FROM field_values WHERE field = ? AND value IS NOT DISTINCT FROM ?",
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


# ---------------------------------------------------------------- UI liste
st.title("🔎 Explorateur de champs `*.value` — Studium")

if not DB_PATH.exists():
    st.error(
        f"Base introuvable : `{DB_PATH}`.\n\n"
        "Lancez d'abord l'extraction : `.venv/bin/python extract.py`"
    )
    st.stop()

fields = load_fields()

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

visible = fields[fields["Champ"].str.contains(search, case=False, regex=False)] if search else fields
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

# ---------------------------------------------------------------- UI détail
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

    # -- Pareto
    top = st.slider(
        "Valeurs affichées dans le graphique de Pareto",
        min_value=10, max_value=min(150, MAX_PARETO_BARS), value=30, step=10,
    )
    pareto = load_pareto(choice, top)
    fig = go.Figure()
    labels = [v if len(v) <= 60 else v[:57] + "…" for v in pareto["value"].fillna("(vide)")]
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
    coverage_note = (
        f"Les {len(pareto)} valeurs les plus fréquentes couvrent "
        f"{pareto['coverage'].iloc[-1]:.1%} du volume d'occurrences du champ."
    )
    st.caption(coverage_note)

    # -- tableau paginé des valeurs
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
    st.caption(f"{total_filtered:,} valeurs uniques".replace(",", " ") + (f" · filtre « {v_search} »" if v_search else ""))

    # -- références liées à la valeur sélectionnée
    sel = event.selection
    if sel and sel.rows:
        picked = table.iloc[sel.rows[0]]
        value = picked["Valeur brute"]
        n_refs, refs = refs_for_value(choice, value)
        st.markdown(f"##### Individus liés à la valeur « {str(value)[:80]}{'…' if len(str(value)) > 80 else ''} »")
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
        st.info("Sélectionnez une ligne du tableau pour afficher les identifiants d'individus (`reference`) associés à la valeur.")
