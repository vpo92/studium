/* Studio DataQuality — exploration du modèle (vanilla JS, sans build) */

const els = {
  tree: document.getElementById('tree'),
  detail: document.getElementById('detail'),
  metaLine: document.getElementById('meta-line'),
  metaChips: document.getElementById('meta-chips'),
  search: document.getElementById('search'),
  fStructure: document.getElementById('filter-structure'),
  fType: document.getElementById('filter-type'),
  fTarget: document.getElementById('filter-target'),
  expand: document.getElementById('btn-expand'),
  collapse: document.getElementById('btn-collapse'),
  count: document.getElementById('visible-count'),
  footer: document.getElementById('footer'),
  modal: document.getElementById('detail-modal'),
  closeDetail: document.getElementById('btn-close-detail'),
  tabTree: document.getElementById('tab-tree'),
  tabTarget: document.getElementById('tab-target'),
  tvModal: document.getElementById('target-values-modal'),
  tvBody: document.getElementById('tv-body'),
  tvClose: document.getElementById('btn-close-tv'),
};

let INVENTORY = null;
let TARGET = null; // modèle cible (output/target-model.json), null si non généré
const NODE_BY_PATH = new Map();
let selectedPath = null;

const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('fr-FR'));
const pct = (n) => `${n.toLocaleString('fr-FR')} %`;
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ANALYSE_ICON =
  '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true">' +
  '<path fill="currentColor" d="M4 13h3v7H4zM10.5 4h3v16h-3zM17 9h3v11h-3z"/></svg>';

function mainType(node) {
  return node.types.length > 0 ? node.types[0].type : 'null';
}

function rateClass(rate) {
  if (rate >= 80) return 'rate';
  if (rate > 0) return 'rate low';
  return 'rate zero';
}

/* ——— Modèle cible ——— */

function ficheOf(path) {
  return TARGET ? TARGET.fields[path] || null : null;
}

function targetBadgeHtml(path) {
  const f = ficheOf(path);
  if (!f) return '';
  const label = TARGET.types[f.type] ? TARGET.types[f.type].label : f.type;
  const agg = f.rule === 'AGG';
  const arbitre = f.status === 'à arbitrer';
  const cls = 'badge cible t-' + f.type + (agg ? ' agg' : '') + (arbitre ? ' arbitre' : '');
  const title =
    (agg ? 'Agrégat du sous-arbre — ' : 'Modélisation cible (règle ' + f.rule + ', sort : ' + f.sort + ')') +
    (f.edited ? ' · ✎ édition manuelle' : '') +
    (arbitre ? ' · à arbitrer' : '') +
    (' · ' + f.status);
  return `<span class="${cls}" title="${esc(title)}">${agg ? '≡' : '→'}&nbsp;${esc(label)}${f.edited ? ' ✎' : ''}${arbitre ? ' ⚠' : ''}</span>`;
}

/* ——— Rendu de l’arborescence ——— */

function renderRow(node) {
  const row = document.createElement('div');
  row.className = 'field-row';
  row.dataset.path = node.path;
  const isArr = node.name.endsWith('[]');
  const label = isArr ? node.name.slice(0, -2) : node.name;
  row.innerHTML =
    `<span class="fname${isArr ? ' array' : ''}">${esc(label)}</span>` +
    (node.structure ? `<span class="badge struct">${esc(node.structure)}</span>` : '') +
    `<span class="badge type">${esc(mainType(node))}</span>` +
    targetBadgeHtml(node.path) +
    (node.kind === 'field'
      ? `<span class="badge ${rateClass(node.occurrenceRate)}">${pct(node.occurrenceRate)}</span>`
      : `<span class="badge type">${fmt(node.occurrences)} occ.</span>`) +
    `<button class="btn-analyse" title="Analyser ce champ" aria-label="Analyser ${esc(node.path)}">${ANALYSE_ICON}<span>Analyser</span></button>`;
  row.querySelector('.btn-analyse').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    select(node.path);
  });
  return row;
}

function renderNode(node) {
  NODE_BY_PATH.set(node.path, node);
  const wrap = document.createElement(node.children.length > 0 ? 'details' : 'div');
  wrap.className = node.children.length > 0 ? 'node' : 'leaf';
  wrap.dataset.path = node.path;
  if (node.children.length > 0) {
    const summary = document.createElement('summary');
    summary.appendChild(renderRow(node));
    wrap.appendChild(summary);
    const kids = document.createElement('div');
    kids.className = 'children';
    for (const c of node.children) kids.appendChild(renderNode(c));
    wrap.appendChild(kids);
  } else {
    wrap.appendChild(renderRow(node));
  }
  return wrap;
}

function renderTree() {
  els.tree.innerHTML = '';
  for (const cat of INVENTORY.categories) {
    const det = document.createElement('details');
    det.className = 'category';
    det.open = true;
    det.dataset.count = cat.fields.length;
    det.innerHTML =
      `<summary>${esc(cat.label)} <span class="cat-count">${cat.fields.length} racine(s) · ${fmt(
        cat.documentsPresent
      )} doc.</span></summary>`;
    const kids = document.createElement('div');
    kids.className = 'children';
    for (const f of cat.fields) kids.appendChild(renderNode(f));
    det.appendChild(kids);
    els.tree.appendChild(det);
  }
}

/* ——— Recherche & filtres ——— */

function nodeMatchesSelf(node, term, struct, type, targetType) {
  if (term && !node.path.toLowerCase().includes(term)) return false;
  if (struct && node.structure !== struct) return false;
  if (type && !node.types.some((t) => t.type === type)) return false;
  if (targetType) {
    const f = ficheOf(node.path);
    if (!f) return false;
    if (targetType === '__arbitre') {
      if (f.status !== 'à arbitrer') return false;
    } else if (f.type !== targetType) {
      return false;
    }
  }
  return true;
}

function applyFilters() {
  const term = els.search.value.trim().toLowerCase();
  const struct = els.fStructure.value;
  const type = els.fType.value;
  const targetType = els.fTarget ? els.fTarget.value : '';
  const filtering = Boolean(term || struct || type || targetType);
  let visible = 0;

  const visit = (node, el) => {
    const selfOk = !filtering || nodeMatchesSelf(node, term, struct, type, targetType);
    let childOk = false;
    if (node.children.length > 0 && el.tagName === 'DETAILS') {
      const kids = el.querySelector(':scope > .children');
      node.children.forEach((c, i) => {
        childOk = visit(c, kids.children[i]) || childOk;
      });
      if (filtering) el.open = childOk || selfOk;
    }
    const show = selfOk || childOk;
    el.classList.toggle('hidden-node', !show);
    if (selfOk && node.children.length === 0) visible += 1;
    return show;
  };

  const catEls = [...els.tree.querySelectorAll(':scope > .category')];
  INVENTORY.categories.forEach((cat, ci) => {
    const catEl = catEls[ci];
    if (!catEl) return;
    const kidsEl = catEl.querySelector(':scope > .children');
    let anyVisible = false;
    cat.fields.forEach((field, fi) => {
      anyVisible = visit(field, kidsEl.children[fi]) || anyVisible;
    });
    catEl.classList.toggle('hidden-node', filtering && !anyVisible);
    if (filtering && anyVisible) catEl.open = true;
  });

  els.count.textContent = filtering ? `${visible} champ(s) cible(s)` : `${visible} champ(s)`;
}

/* ——— Analyse des valeurs (page Analyse) ——— */

let analysisCache = new Map(); // path -> payload {summary, groups, …}
let valuesView = null; // {path, offset, q, total}

function analysisSectionHtml(node) {
  return `<div class="section-title">Valeurs &amp; rapprochements</div>
    <div class="values-analysis" id="values-analysis">
      <span class="va-hint">liste complète, nettoyage de la ponctuation et regroupement des valeurs similaires — analyse en cours…</span>
    </div>`;
}

function fmtDelta(before, after) {
  const d = before - after;
  return d > 0 ? ` <span class="delta">−${fmt(d)}</span>` : '';
}

function summaryHtml(s) {
  return `<div class="kv-grid">
    <div class="kv"><div class="k">Occurrences</div><div class="v">${fmt(s.occurrences)}</div></div>
    <div class="kv"><div class="k">Distinctes brutes</div><div class="v">${fmt(s.distinctRaw)}</div></div>
    <div class="kv"><div class="k">Après nettoyage</div><div class="v">${fmt(s.distinctNormalized)}${fmtDelta(s.distinctRaw, s.distinctNormalized)}</div></div>
    <div class="kv"><div class="k">Après rapprochement</div><div class="v">${fmt(s.distinctMerged)}${fmtDelta(s.distinctRaw, s.distinctMerged)}<span class="sub">${s.reductionPct.toLocaleString('fr-FR')} % de moins</span></div></div>
    <div class="kv"><div class="k">Regroupements proposés</div><div class="v">${fmt(s.proposedGroups)}<span class="sub">${fmt(s.valuesInGroups)} valeurs concernées</span></div></div>
    <div class="kv"><div class="k">Sans ponctuation</div><div class="v">${fmt(s.noPunctuation)}<span class="sub">sur ${fmt(s.distinctRaw)} distinctes</span></div></div>
  </div>
  ${s.emptyAfterCleaning > 0 ? `<div class="warn">⚠ ${fmt(s.emptyAfterCleaning)} occurrence(s) deviennent vides après nettoyage (ponctuation seule, ex. « ? »).</div>` : ''}
  ${s.reorderedAway > 0 ? `<div class="va-note">${fmt(s.reorderedAway)} fusion(s) supplémentaires obtenues en ignorant l'ordre des mots.</div>` : ''}`;
}

function groupHtml(g) {
  const variants = g.variants
    .map((v) => `<div class="value-row"><span class="val">${esc(v.value)}</span><span class="cnt">${fmt(v.count)}</span></div>`)
    .join('');
  const forms = g.normalizedForms.length > 1 ? g.normalizedForms.map((f) => `<code>${esc(f)}</code>`).join(' + ') : `<code>${esc(g.normalized)}</code>`;
  const canonical = g.canonicalEmpty ? '<i>(vide — ponctuation seule)</i>' : esc(g.canonical);

  // Rendu dans le modèle cible (ex. lieu → « Pays / Région / Ville »).
  let title, extra = '';
  if (g.cible) {
    const rendu = g.cible.parts
      .map((p, i) => `${i ? '<span class="lv-sep">/</span>' : ''}<span class="lv lv-${esc(p.niveau)}">${esc(p.label)}</span>`)
      .join(' ');
    title = `${rendu}${g.cible.inconnues.length ? ` <span class="lv lv-inconnu" title="terme non rattaché : à ajouter au référentiel">+ ${esc(g.cible.inconnues.join(' '))}</span>` : ''}`;
    const ecarts = g.cible.ecarts.map((e) => `<div class="group-ecart">⚠ ${esc(e)}</div>`).join('');
    extra = `<div class="group-brute">forme brute proposée : ${canonical} <span class="va-hint">(variante la plus fréquente « ${esc(g.source)} » sans sa ponctuation)</span></div>${ecarts}`;
  } else {
    title = canonical;
    const src = `<span class="va-hint"> (variante la plus fréquente « ${esc(g.source)} » sans sa ponctuation)</span>`;
    extra = `<div class="group-brute">${src}${g.canonicalEmpty !== true ? ' <span class="badge rate low">non cartographié — à ajouter au référentiel</span>' : ''}</div>`;
  }
  return `<details class="group">
    <summary>
      <span class="group-canonical">${title}</span>
      <span class="badge struct">${g.variants.length} variantes</span>
      <span class="group-total">${fmt(g.total)} occ.</span>
    </summary>
    <div class="group-body">
      ${extra}
      <div class="group-norm">clé : ${forms}${g.reordered ? ' <span class="badge type">ordre des mots ignoré</span>' : ''}</div>
      ${variants}
    </div>
  </details>`;
}

function renderAnalysis(path, payload) {
  const box = document.getElementById('values-analysis');
  if (!box || box.dataset.path !== path) return;
  const groups = payload.groups.slice(0, 30);
  const cibleBanner = payload.target
    ? `<div class="cible-banner">
        <span class="cb-type">→ ${esc(payload.target.label)}</span>
        <span>regroupements restitués dans le modèle cible <b>${esc(payload.target.label)}</b> (pays / région / ville) —
        ${fmt(payload.target.rendered)} groupe(s) mappé(s) sur ${fmt(payload.groups.length)} affichables${
          payload.target.withEcart ? `, <b>${fmt(payload.target.withEcart)}</b> écart(s) source/référentiel signalés` : ''
        }.</span>
      </div>`
    : '';
  box.innerHTML = `
    ${summaryHtml(payload.summary)}
    <div class="section-title">Regroupements proposés ${payload.groups.length > 30 ? `(top 30 sur ${fmt(payload.groups.length)})` : `(${fmt(payload.summary.proposedGroups)})`}</div>
    ${cibleBanner}
    ${groups.length > 0 ? groups.map(groupHtml).join('') : '<p class="va-note">Aucun regroupement proposé : toutes les valeurs distinctes restent différentes après nettoyage.</p>'}
    <div class="section-title">Toutes les valeurs (${fmt(payload.summary.distinctRaw)})</div>
    <div class="values-toolbar">
      <input id="values-filter" type="search" placeholder="Filtrer les valeurs…" value="${esc(valuesView && valuesView.path === path ? valuesView.q : '')}" />
      <a class="ghost tiny" href="api/field/values?path=${encodeURIComponent(path)}&format=csv" download
        title="Télécharger TOUTES les valeurs distinctes de ce champ telles qu'elles sont en base : CSV « ; » (valeur, occurrences, part), une ligne par valeur, sans pagination ni filtre. Le tableau complet est aussi en ?format=json.">⬇ Télécharger les valeurs</a>
      <span class="va-hint" id="values-count"></span>
    </div>
    <div id="values-list"></div>
    <button class="ghost" id="btn-values-more" hidden>Afficher 500 de plus</button>`;
  box.dataset.loaded = '1';

  box.querySelector('#values-filter').addEventListener('input', (e) => {
    valuesView = { path, q: e.target.value.trim(), offset: 0 };
    loadValuesPage(path);
  });
  box.querySelector('#btn-values-more').addEventListener('click', () => {
    if (valuesView) valuesView.offset += 500;
    loadValuesPage(path, true);
  });
  if (!valuesView || valuesView.path !== path) valuesView = { path, q: '', offset: 0 };
  loadValuesPage(path);
}

async function loadValuesPage(path, append = false) {
  const list = document.getElementById('values-list');
  if (!list || !valuesView || valuesView.path !== path) return;
  const params = new URLSearchParams({ path, limit: '500', offset: String(valuesView.offset) });
  if (valuesView.q) params.set('q', valuesView.q);
  const res = await fetch(`api/field/values?${params}`);
  const box = document.getElementById('values-analysis');
  if (!box || box.dataset.path !== path) return; // la sélection a changé entre-temps
  if (!res.ok) {
    list.innerHTML = '<p class="va-note">Liste complète indisponible — relancer « npm run extract ».</p>';
    return;
  }
  const payload = await res.json();
  const rows = payload.slice
    .map((r) => `<div class="value-row"><span class="val">${esc(r.value)}</span><span class="cnt">${fmt(r.count)}</span></div>`)
    .join('');
  if (append) list.insertAdjacentHTML('beforeend', rows);
  else list.innerHTML = rows;
  document.getElementById('values-count').textContent =
    `${fmt(payload.total)} valeur(s)${valuesView.q ? ` pour « ${valuesView.q} »` : ''} — ${fmt(Math.min(valuesView.offset + payload.slice.length, payload.total))} affichée(s)`;
  document.getElementById('btn-values-more').hidden = valuesView.offset + payload.slice.length >= payload.total;
}

async function loadAnalysis(path) {
  const box = document.getElementById('values-analysis');
  if (!box) return;
  box.dataset.path = path;
  box.innerHTML = '<span class="va-hint">analyse en cours…</span>';
  if (analysisCache.has(path)) {
    renderAnalysis(path, analysisCache.get(path));
    return;
  }
  let res;
  try {
    res = await fetch(`api/field/analysis?path=${encodeURIComponent(path)}`);
  } catch (err) {
    box.innerHTML = `<p class="warn">API injoignable (${esc(err.message)}).</p>`;
    return;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    box.innerHTML = `<p class="warn">${esc(err.error || 'analyse indisponible')}</p>` +
      (err.detail ? `<p class="va-note">${esc(err.detail)}</p>` : '');
    return;
  }
  const payload = await res.json();
  analysisCache.set(path, payload);
  renderAnalysis(path, payload);
}

/* ——— Fiche de modélisation cible (panneau détail) ——— */

const SORT_LABELS = {
  conserver: ['Conserver', 'var(--teal)'],
  transformer: ['Transformer (normaliser)', 'var(--blue)'],
  restructurer: ['Restructurer (extraire)', 'var(--purple)'],
  fusionner: ['Fusionner', 'var(--amber)'],
  abandonner: ['Abandonner', 'var(--rose)'],
  'n/a': ['—', 'var(--muted)'],
};

function targetSectionHtml(node) {
  if (!TARGET) {
    return `<div class="section-title">Modélisation cible</div>
      <p class="va-note">Modèle cible non généré — lancer <code class="path">npm run target</code> pour pré-remplir les fiches.</p>`;
  }
  const f = ficheOf(node.path);
  if (!f) {
    return `<div class="section-title">Modélisation cible</div>
      <p class="va-note">Aucune fiche pour ce chemin (nœud sans feuille scalaire profilée).</p>`;
  }
  const t = TARGET.types[f.type] || {};
  const [sortLabel, sortColor] = SORT_LABELS[f.sort] || [f.sort, 'var(--muted)'];
  const agg = f.rule === 'AGG';
  const arbitre = f.status === 'à arbitrer';
  const valider = f.status === 'validé';
  const statusClass = arbitre ? 'warn-st' : valider ? 'val-st' : 'ok-st';
  const statusText = arbitre ? '⚠ à arbitrer' : valider ? '✔ validé' : '✓ proposé';
  const sig = f.signals;
  const signalChips = [];
  if (sig) {
    if (sig.inlineMarkers) signalChips.push('<span class="badge cible t-texte">marqueurs $…%…&amp; dans les valeurs</span>');
    if (sig.punctuationNoise) signalChips.push('<span class="badge rate low">ponctuation de saisie</span>');
    if (sig.distinct !== null && sig.occurrences > 0 && sig.distinct / Math.max(sig.occurrences, 1) > 0.8)
      signalChips.push('<span class="badge rate low">quasi 1 valeur = 1 occurrence</span>');
    if (sig.valuesApproximate) signalChips.push('<span class="badge type">distinct ≈ (plafond mémoire)</span>');
  }
  return `<div class="section-title">Modélisation cible${agg ? ' (agrégat du sous-arbre)' : ''}</div>
    <div class="target-card ${arbitre ? 'arbitre' : ''}" data-target-card="${esc(node.path)}">
      <div class="target-head">
        <span class="target-type t-${esc(f.type)}">${esc(t.label || f.type)}</span>
        <span class="target-sort" style="color:${sortColor}">${esc(sortLabel)}</span>
        <span class="target-status ${statusClass}">${statusText}</span>
        ${f.edited ? `<span class="target-edited" title="fiche éditée à la main (overrides) — règle d'origine : ${esc(f.rule)}">✎ éditée</span>` : ''}
        <span class="target-rule" title="règle de dérivation appliquée">${f.edited ? 'règle ' : ''}${esc(f.rule)}</span>
        <button class="btn-target-edit" data-act="target-edit" data-path="${esc(node.path)}">⚙&nbsp;Paramétrer</button>
      </div>
      ${agg && f.note ? `<p class="target-note">${esc(f.note)}</p>` : ''}
      ${!agg && t.structure ? `<div class="target-grid">
        <div class="tt"><div class="k">Structure cible</div><div class="v mono">${esc(t.structure)}</div></div>
        <div class="tt"><div class="k">Restitution</div><div class="v">${esc(t.rendu || '—')}</div></div>
        <div class="tt"><div class="k">Référentiel</div><div class="v">${esc(t.referentiel || '—')}</div></div>
        <div class="tt"><div class="k">Cardinalité</div><div class="v">${esc(f.cardinalite || '—')}</div></div>
        <div class="tt wide"><div class="k">Règle de normalisation</div><div class="v">${esc(t.normalisation || '—')}</div></div>
        <div class="tt wide"><div class="k">Validation</div><div class="v">${esc(t.validation || '—')}</div></div>
      </div>` : ''}
      ${f.note && !agg ? `<p class="target-note">${esc(f.note)}</p>` : ''}
      ${signalChips.length ? `<div class="target-signals">${signalChips.join('')}</div>` : ''}
      ${arbitre ? '<p class="target-review">À passer en séance de revue (étape 4 du mode opératoire) : la règle est incertaine, ne pas migrer tel quel.</p>' : ''}
      <div class="target-edit" data-edit-for="${esc(node.path)}" hidden></div>
    </div>`;
}

/* ——— Édition de la fiche cible (page Analyse → ⚙ Paramétrer) ——— */

function selectHtml(name, options, current, labels) {
  const opts = options
    .map((o) => `<option value="${esc(o)}"${o === current ? ' selected' : ''}>${esc(labels && labels[o] ? labels[o] : o)}</option>`)
    .join('');
  return `<select name="${name}">${opts}</select>`;
}

const CARDINALITES = ['plusieurs par conteneur', 'unique par notice', 'unique (scalaire)'];

function targetEditorHtml(path, f) {
  const typeKeys = Object.keys(TARGET.types);
  const sorts = TARGET.sorts || ['conserver', 'transformer', 'restructurer', 'fusionner', 'abandonner'];
  const statuses = TARGET.statuses || ['proposé', 'à arbitrer', 'validé'];
  const typeLabels = {};
  for (const k of Object.keys(TARGET.types)) typeLabels[k] = TARGET.types[k].label || k;
  const sortLabels = {};
  for (const s of sorts) sortLabels[s] = (SORT_LABELS[s] && SORT_LABELS[s][0]) || s;
  return `<form class="tedit-form" autocomplete="off">
    <div class="tedit-grid">
      <label><span>Type cible</span>${selectHtml('type', typeKeys, f.type, typeLabels)}</label>
      <label><span>Sort (migration)</span>${selectHtml('sort', sorts, f.sort, sortLabels)}</label>
      <label><span>Statut</span>${selectHtml('status', statuses, f.status)}</label>
      <label><span>Cardinalité</span>
        <input name="cardinalite" list="card-list-${CSS.escape(path)}" value="${esc(f.cardinalite || '')}" maxlength="120" />
        <datalist id="card-list-${CSS.escape(path)}">${CARDINALITES.map((c) => `<option value="${esc(c)}"></option>`).join('')}</datalist>
      </label>
      <label class="tedit-wide"><span>Note de modélisation</span>
        <textarea name="note" rows="4" maxlength="4000" placeholder="Préciser la cible, le référentiel retenu, la décision d’arbitrage…">${esc(f.note || '')}</textarea>
      </label>
    </div>
    <div class="tedit-actions">
      <button type="submit" class="ghost tedit-save">Enregistrer</button>
      ${f.edited ? '<button type="button" class="ghost tedit-reset">Rétablir la règle</button>' : ''}
      <button type="button" class="ghost tedit-cancel">Annuler</button>
      <span class="tedit-status" role="status"></span>
    </div>
    <p class="tedit-help">L’édition alimente <code class="path">output/target-overrides.json</code> (versionné, diffable).
      Le type choisi reste gouverné par son gabarit dans <code class="path">src/target.js</code> ; pour un gabarit réutilisable,
      mieux vaut corriger la règle (dictionnaire des conteneurs).</p>
  </form>`;
}

async function saveTargetFiche(path, payload, statusEl, onDone) {
  statusEl.textContent = 'enregistrement…';
  try {
    const res = await fetch('api/field/target', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, ...payload }),
    });
    const data = await res.json();
    if (!res.ok) {
      statusEl.textContent = '✗ ' + (data.error || res.status);
      return;
    }
    TARGET.fields[path] = data.fiche;
    if (data.stats) TARGET.stats = data.stats;
    statusEl.textContent = '✓ enregistré';
    if (onDone) onDone(path);
  } catch (err) {
    statusEl.textContent = '✗ ' + err.message;
  }
}

async function resetTargetFiche(path, statusEl, onDone) {
  statusEl.textContent = 'rétablissement…';
  try {
    const res = await fetch('api/field/target?path=' + encodeURIComponent(path), { method: 'DELETE' });
    const data = await res.json();
    if (!res.ok) {
      statusEl.textContent = '✗ ' + (data.error || res.status);
      return;
    }
    if (data.fiche) TARGET.fields[path] = data.fiche;
    else delete TARGET.fields[path];
    if (data.stats) TARGET.stats = data.stats;
    statusEl.textContent = '✓ rétabli (règle)';
    if (onDone) onDone(path);
  } catch (err) {
    statusEl.textContent = '✗ ' + err.message;
  }
}

/** Ouvre le formulaire d'édition dans la fiche affichée pour `path`. */
function openTargetEditor(path) {
  const card = els.detail.querySelector(`.target-card[data-target-card="${CSS.escape(path)}"]`);
  if (!card) return;
  const holder = card.querySelector('.target-edit');
  const f = TARGET.fields[path];
  if (!f) return;
  if (!holder.hidden) {
    holder.hidden = true;
    holder.innerHTML = '';
    return;
  }
  holder.innerHTML = targetEditorHtml(path, f);
  holder.hidden = false;
  const form = holder.querySelector('form');
  const statusEl = holder.querySelector('.tedit-status');
  form.querySelector('.tedit-cancel').addEventListener('click', () => {
    holder.hidden = true;
    holder.innerHTML = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    saveTargetFiche(
      path,
      {
        type: fd.get('type'),
        sort: fd.get('sort'),
        status: fd.get('status'),
        cardinalite: fd.get('cardinalite'),
        note: fd.get('note'),
      },
      statusEl,
      () => reloadTargetChrome(path)
    );
  });
  const resetBtn = holder.querySelector('.tedit-reset');
  if (resetBtn)
    resetBtn.addEventListener('click', () => resetTargetFiche(path, statusEl, () => reloadTargetChrome(path)));
  holder.querySelector('[name="type"]').focus();
}

/** Après un enregistrement : rafraîchir badges, filtres, chips sans recharger. */
function reloadTargetChrome(path) {
  const row = els.tree.querySelector(`.field-row[data-path="${CSS.escape(path)}"]`);
  if (row) {
    const old = row.querySelector('.badge.cible');
    const tmp = document.createElement('div');
    tmp.innerHTML = targetBadgeHtml(path);
    const fresh = tmp.firstElementChild;
    if (old && fresh) old.replaceWith(fresh);
  }
  renderMeta();
  fillFilters(); // recalcule les compteurs du filtre cible
  applyFilters();
  const node = NODE_BY_PATH.get(path);
  if (node) setTimeout(() => renderDetail(node), 450); // referme sur la fiche à jour
}

/* ——— Panneau détail ——— */

function typeBars(node) {
  const max = Math.max(...node.types.map((t) => t.count), 1);
  return node.types
    .map(
      (t) =>
        `<div class="bar-row"><span>${esc(t.type)}</span>
         <span class="bar"><i style="width:${Math.max((t.count / max) * 100, 2).toFixed(1)}%"></i></span>
         <span class="bar-num">${fmt(t.count)} · ${t.pct.toLocaleString('fr-FR')} %</span></div>`
    )
    .join('');
}

function renderDetail(node) {
  const cat = INVENTORY.categories.find((c) =>
    c.fields.some((f) => node.path === f.path || node.path.startsWith(f.path + '.') || node.path.startsWith(f.path + '['))
  );
  const isArray = node.arrayLength !== null && node.arrayLength !== undefined;
  let html = `<div class="detail">
    <h2>${esc(node.name)}</h2>
    <div class="breadcrumb">${cat ? esc(cat.label) + ' · ' : ''}<code class="path" title="cliquer pour copier">${esc(node.path)}</code></div>
    <div class="badges">
      ${node.structure ? `<span class="badge struct">${esc(node.structure)}</span>` : ''}
      <span class="badge type">${esc(node.kind === 'arrayItem' ? 'élément de tableau' : 'champ')}</span>
      ${node.types.map((t) => `<span class="badge type">${esc(t.type)} ${t.pct.toLocaleString('fr-FR')} %</span>`).join('')}
    </div>
    <div class="kv-grid">
      <div class="kv"><div class="k">Occurrences</div><div class="v">${fmt(node.occurrences)}</div></div>
      ${node.occurrenceRate !== null ? `<div class="kv"><div class="k">Taux de présence</div><div class="v">${pct(node.occurrenceRate)}</div></div>` : ''}
      <div class="kv"><div class="k">Nuls</div><div class="v">${fmt(node.nulls)}</div></div>
      ${isArray ? `<div class="kv"><div class="k">Longueurs</div><div class="v">${node.arrayLength.min}–${node.arrayLength.max} (moy. ${node.arrayLength.avg})</div></div>` : ''}
      ${isArray ? `<div class="kv"><div class="k">Tableaux vides</div><div class="v">${fmt(node.arrayLength.empty)}</div></div>` : ''}
      ${node.types.some((t) => t.type !== 'array') && node.types.some((t) => t.type !== 'object' && t.type !== 'array')
        ? `<div class="kv"><div class="k">Valeurs distinctes</div><div class="v">${fmt(node.distinct)}${node.valuesApproximate ? ' ≥' : ''}</div></div>`
        : ''}
    </div>
    ${targetSectionHtml(node)}`;

  if (node.types.length > 0) {
    html += `<div class="section-title">Distribution des types</div>${typeBars(node)}`;
  }
  const valueRows = collectTopValues(node);
  if (valueRows.length > 0) {
    html += `<div class="section-title">Valeurs les plus fréquentes</div>${valueRows
      .map((r) => `<div class="value-row"><span class="val">${esc(r.value)}</span><span class="cnt">${fmt(r.count)}</span></div>`)
      .join('')}`;
  }
  const samples = collectSamples(node);
  if (samples.length > 0) {
    html += `<div class="section-title">Échantillons</div>${samples.map((s) => `<span class="sample-chip">${esc(s)}</span>`).join('')}`;
  }
  if (node.children.length > 0) {
    html += `<div class="section-title">Composition</div>
      <p style="font-size:13px;color:var(--muted)">${node.children.length} sous-champs directs :
      ${node.children.map((c) => `<code class="path" data-goto="${esc(c.path)}">${esc(c.name)}</code>`).join(', ')}</p>`;
  }
  if (node.truncated) html += `<div class="warn">⚠ profondeur maximale atteinte, des sous-champs ne sont pas explorés.</div>`;
  if (node.valuesApproximate) html += `<div class="warn">⚠ nombre de valeurs distinctes tronqué (borne de mémoire).</div>`;
  if (node.hasValues || node.topValues.length > 0) html += analysisSectionHtml(node);
  html += '</div>';
  els.detail.innerHTML = html;

  if (els.detail.querySelector('#values-analysis')) loadAnalysis(node.path);

  els.detail.querySelectorAll('button[data-act="target-edit"]').forEach((b) =>
    b.addEventListener('click', () => openTargetEditor(b.dataset.path))
  );
  els.detail.querySelectorAll('code.path[data-goto]').forEach((c) =>
    c.addEventListener('click', () => select(c.dataset.goto))
  );
  const pathCode = els.detail.querySelector('code.path');
  if (pathCode)
    pathCode.addEventListener('click', () => navigator.clipboard && navigator.clipboard.writeText(node.path));
}

function collectTopValues(node, acc = []) {
  if (node.topValues.length > 0) acc.push(...node.topValues.map((v) => ({ ...v, path: node.path })));
  node.children.forEach((c) => acc.length < 15 && collectTopValues(c, acc));
  return acc.sort((a, b) => b.count - a.count).slice(0, 12);
}

function collectSamples(node, acc = []) {
  if (node.samples.length > 0) acc.push(...node.samples);
  node.children.forEach((c) => acc.length < 6 && collectSamples(c, acc));
  return acc.slice(0, 6);
}

/* ——— Onglet « Valeurs cibles » : modale type cible → toutes les valeurs + variantes ——— */

let tvView = null; // { type, q, onlyVariants, offset, seq }

function tvDefaultType() {
  const counts = TARGET.stats.byType;
  return Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
}

function tvTypeOptions(current) {
  const counts = TARGET.stats.byType;
  return Object.keys(TARGET.types)
    .filter((k) => counts[k])
    .sort((a, b) => counts[b] - counts[a])
    .map(
      (k) =>
        `<option value="${esc(k)}"${k === current ? ' selected' : ''}>${esc(TARGET.types[k].label || k)} — ${fmt(
          counts[k]
        )} champ(s)</option>`
    )
    .join('');
}

function openTargetValues(type) {
  els.tvModal.hidden = false;
  document.body.classList.add('modal-open');
  els.tabTarget.classList.add('active');
  els.tabTarget.setAttribute('aria-selected', 'true');
  els.tabTree.classList.remove('active');
  els.tabTree.setAttribute('aria-selected', 'false');
  const panel = els.tvModal.querySelector('.detail-panel');
  if (panel) panel.scrollTop = 0;

  const t = type && TARGET && TARGET.types[type] ? type : TARGET ? tvDefaultType() : null;
  history.replaceState(null, '', '#cible=' + encodeURIComponent(t || ''));
  if (!TARGET) {
    els.tvBody.innerHTML = `<div class="empty-state"><p>Modèle cible non généré.<br/>
      <span style="font-size:12px">Lancer <code>npm run target</code> puis recharger la page.</span></p></div>`;
    return;
  }
  els.tvBody.innerHTML = `
    <div class="tv-controls">
      <label class="tv-type"><span>Type cible</span><select id="tv-type">${tvTypeOptions(t)}</select></label>
      <div class="search tv-search">
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M15.5 14h-.79l-.28-.27A6.47 6.47 0 0 0 16 9.5 6.5 6.5 0 1 0 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z"/></svg>
        <input id="tv-search" type="search" placeholder="Filtrer les valeurs (forme retenue ou variante)…" autocomplete="off" />
      </div>
      <label class="tv-only"><input type="checkbox" id="tv-only" /> avec variantes uniquement</label>
    </div>
    <div id="tv-summary"></div>
    <div class="tv-toolbar"><span class="va-hint" id="tv-meta"></span></div>
    <div id="tv-list"></div>
    <button class="ghost" id="tv-more" hidden>Afficher 100 de plus</button>`;

  tvView = { type: t, q: '', onlyVariants: false, offset: 0, seq: 0 };
  els.tvBody.querySelector('#tv-type').addEventListener('change', (e) => {
    const onlyVariants = els.tvBody.querySelector('#tv-only').checked;
    els.tvBody.querySelector('#tv-search').value = '';
    tvView = { type: e.target.value, q: '', onlyVariants, offset: 0, seq: tvView.seq + 1 };
    history.replaceState(null, '', '#cible=' + encodeURIComponent(e.target.value));
    loadTargetValues(false);
  });
  let tvTimer = null;
  els.tvBody.querySelector('#tv-search').addEventListener('input', (e) => {
    clearTimeout(tvTimer);
    const q = e.target.value.trim();
    tvTimer = setTimeout(() => {
      if (!tvView) return;
      tvView = { ...tvView, q, offset: 0, seq: tvView.seq + 1 };
      loadTargetValues(false);
    }, 250);
  });
  els.tvBody.querySelector('#tv-only').addEventListener('change', (e) => {
    if (!tvView) return;
    tvView = { ...tvView, onlyVariants: e.target.checked, offset: 0, seq: tvView.seq + 1 };
    loadTargetValues(false);
  });
  els.tvBody.querySelector('#tv-more').addEventListener('click', () => {
    if (!tvView) return;
    tvView.offset += 100;
    loadTargetValues(true);
  });
  loadTargetValues(false);
}

function closeTargetValues() {
  els.tvModal.hidden = true;
  document.body.classList.remove('modal-open');
  els.tvBody.innerHTML = '';
  els.tabTarget.classList.remove('active');
  els.tabTarget.setAttribute('aria-selected', 'false');
  els.tabTree.classList.add('active');
  els.tabTree.setAttribute('aria-selected', 'true');
  tvView = null;
  history.replaceState(null, '', location.pathname + location.search);
}

function tvBannerHtml(p) {
  const s = p.summary;
  const tpl = TARGET.types[p.type] || {};
  return `<div class="cible-banner">
      <span class="cb-type">→ ${esc(p.label)}</span>
      <span><b>${fmt(s.fields)}</b> champ(s) identifié(s) « ${esc(p.label.toLowerCase())} » ·
        <b>${fmt(s.distinctRaw)}</b> valeurs distinctes (tous champs) → <b>${fmt(s.values)}</b> valeurs cibles
        fusionnées <span class="delta">−${fmt(s.distinctRaw - s.values)}</span>
        (${s.reductionPct.toLocaleString('fr-FR')} %) · <b>${fmt(s.valuesWithVariants)}</b> avec variantes ·
        <b>${fmt(s.valuesInMultipleFields)}</b> présente(s) dans plusieurs champs.
        ${tpl.structure ? ` Structure cible : <code class="tv-struct">${esc(tpl.structure)}</code>.` : ''}</span>
    </div>
    ${p.fieldsWithoutValues ? `<p class="va-note">${fmt(p.fieldsWithoutValues)} champ(s) de ce type sans valeurs exportées — relancer « npm run extract ».</p>` : ''}
    <div class="section-title">Valeurs identifiées en cible</div>`;
}

/** Groupe fusionné, même vocabulaire visuel que la modale d’analyse (groupHtml). */
function tvGroupHtml(g, type) {
  let title, extra = '';
  if (g.cible) {
    const rendu = g.cible.parts
      .map((p, i) => `${i ? '<span class="lv-sep">/</span>' : ''}<span class="lv lv-${esc(p.niveau)}">${esc(p.label)}</span>`)
      .join(' ');
    title = `${rendu}${g.cible.inconnues.length ? ` <span class="lv lv-inconnu" title="terme non rattaché : à ajouter au référentiel">+ ${esc(g.cible.inconnues.join(' '))}</span>` : ''}`;
    const ecarts = (g.cible.ecarts || []).map((e) => `<div class="group-ecart">⚠ ${esc(e)}</div>`).join('');
    extra = `<div class="group-brute">forme brute retenue : ${g.canonicalEmpty ? '<i>(vide — ponctuation seule)</i>' : esc(g.canonical)} <span class="va-hint">(variante la plus fréquente « ${esc(g.source)} » sans sa ponctuation)</span></div>${ecarts}`;
  } else {
    title = g.canonicalEmpty ? '<i>(vide — ponctuation seule)</i>' : esc(g.canonical);
    extra = `<div class="group-brute"><span class="va-hint">variante la plus fréquente « ${esc(g.source)} » sans sa ponctuation</span>${
      type === 'lieu' && !g.canonicalEmpty ? ' <span class="badge rate low">non cartographié — à ajouter au référentiel</span>' : ''
    }</div>`;
  }
  const variants = g.variants
    .map(
      (v) =>
        `<div class="value-row"><span class="val">${esc(v.value)}${
          v.fieldCount > 1 ? ` <span class="va-hint">· ${v.fieldCount} champ(s)</span>` : ''
        }</span><span class="cnt">${fmt(v.count)}</span></div>`
    )
    .join('');
  const forms =
    g.normalizedForms.map((f) => `<code>${esc(f)}</code>`).join(' + ') +
    (g.reordered ? ' <span class="badge type">ordre des mots ignoré</span>' : '');
  const fields =
    g.fields
      .map(
        (f) =>
          `<code class="path" data-goto="${esc(f.path)}" title="${fmt(f.count)} occurrence(s) dans ce champ — cliquer pour ouvrir l'analyse">${esc(f.path)}</code>`
      )
      .join(' · ') + (g.fieldCount > g.fields.length ? ` <span class="va-hint">+${g.fieldCount - g.fields.length} autre(s)</span>` : '');
  return `<details class="group">
    <summary>
      <span class="group-canonical">${title}</span>
      ${g.variantCount > 1 ? `<span class="badge struct">${fmt(g.variantCount)} variantes</span>` : '<span class="badge type">forme unique</span>'}
      ${g.fieldCount > 1 ? `<span class="badge cible t-${esc(type)}" title="la valeur apparaît dans ${g.fieldCount} champs de ce type">${fmt(g.fieldCount)} champs</span>` : ''}
      <span class="group-total">${fmt(g.total)} occ.</span>
    </summary>
    <div class="group-body">
      ${extra}
      <div class="group-norm">clé : ${forms}</div>
      ${variants}
      ${g.variantsTruncated ? `<p class="va-hint">… ${fmt(g.variantCount - g.variants.length)} variante(s) supplémentaire(s) non affichée(s).</p>` : ''}
      ${g.fieldCount > 1 ? `<div class="tv-fields"><span class="va-hint">présente dans :</span> ${fields}</div>` : `<div class="tv-fields">${fields}</div>`}
    </div>
  </details>`;
}

async function loadTargetValues(append) {
  const view = tvView;
  const list = document.getElementById('tv-list');
  if (!list || !view) return;
  if (!append) {
    document.getElementById('tv-summary').innerHTML = '';
    document.getElementById('tv-meta').textContent = '';
    list.innerHTML =
      '<span class="va-hint">agrégation des valeurs de ce type… (première ouverture un peu longue, puis en cache)</span>';
  }
  const params = new URLSearchParams({ type: view.type, limit: '100', offset: String(view.offset) });
  if (view.q) params.set('q', view.q);
  if (view.onlyVariants) params.set('onlyVariants', '1');
  let res;
  try {
    res = await fetch('api/target/values?' + params);
  } catch (err) {
    list.innerHTML = `<p class="warn">API injoignable (${esc(err.message)}).</p>`;
    return;
  }
  const errBody = res.ok ? null : await res.json().catch(() => ({}));
  if (tvView !== view) return; // le type / le filtre a changé entre-temps
  if (!res.ok) {
    list.innerHTML = `<p class="warn">${esc((errBody && errBody.error) || 'agrégation indisponible')}</p>` +
      (errBody && errBody.detail ? `<p class="va-note">${esc(errBody.detail)}</p>` : '');
    return;
  }
  const payload = await res.json();
  if (!append) document.getElementById('tv-summary').innerHTML = tvBannerHtml(payload);
  const rows = payload.slice.map((g) => tvGroupHtml(g, payload.type)).join('');
  if (append) list.insertAdjacentHTML('beforeend', rows);
  else list.innerHTML = rows || '<p class="va-note">Aucune valeur ne correspond au filtre.</p>';
  const shown = Math.min(view.offset + payload.slice.length, payload.total);
  document.getElementById('tv-meta').textContent =
    `${fmt(payload.total)} valeur(s)${view.q ? ` pour « ${view.q} »` : ''} sur ${fmt(payload.totalAll)} fusionnées — ${fmt(
      shown
    )} affichée(s)`;
  document.getElementById('tv-more').hidden = shown >= payload.total;
}

/* ——— Modale détail ——— */

function openDetail() {
  els.modal.hidden = false;
  document.body.classList.add('modal-open');
  const panel = els.modal.querySelector('.detail-panel');
  if (panel) panel.scrollTop = 0;
}

function closeDetail() {
  els.modal.hidden = true;
  document.body.classList.remove('modal-open');
  selectedPath = null;
  history.replaceState(null, '', location.pathname + location.search);
  document.querySelectorAll('.field-row.selected').forEach((r) => r.classList.remove('selected'));
}

function select(path) {
  selectedPath = path;
  history.replaceState(null, '', '#path=' + encodeURIComponent(path));
  document.querySelectorAll('.field-row.selected').forEach((r) => r.classList.remove('selected'));
  const row = els.tree.querySelector(`.field-row[data-path="${CSS.escape(path)}"]`);
  if (row) {
    row.classList.add('selected');
    let el = row.parentElement;
    while (el && el !== els.tree) {
      if (el.tagName === 'DETAILS') el.open = true;
      el = el.parentElement;
    }
    row.scrollIntoView({ block: 'nearest' });
  }
  const node = NODE_BY_PATH.get(path);
  if (node) {
    renderDetail(node);
    openDetail();
  }
}

/* ——— En-tête / pied ——— */

function renderMeta() {
  const m = INVENTORY.meta;
  els.metaLine.textContent = `${m.database} · ${m.collection} · ${fmt(m.documentsScanned)} documents scannés le ${new Date(
    m.generatedAt
  ).toLocaleString('fr-FR')}`;
  const chips = [
    `<span class="chip">collection <b>${esc(m.collection)}</b></span>`,
    `<span class="chip">documents <b>${fmt(m.documentsScanned)}</b>${m.documentsTotal && m.documentsTotal !== m.documentsScanned ? ` / ${fmt(m.documentsTotal)}` : ''}</span>`,
    `<span class="chip">mode <b>${esc(m.scanMode)}</b></span>`,
    `<span class="chip">chemins <b>${fmt(m.fieldCount)}</b></span>`,
    `<span class="chip">durée <b>${(m.durationMs / 1000).toFixed(1)} s</b></span>`,
  ];
  if (m.errors > 0) chips.push(`<span class="chip">⚠ <b>${m.errors}</b> doc(s) en erreur</span>`);
  if (TARGET) {
    const s = TARGET.stats;
    const typed = Object.keys(s.byType).length;
    let edited = 0;
    let valides = 0;
    for (const f of Object.values(TARGET.fields)) {
      if (f.edited) edited += 1;
      if (f.status === 'validé') valides += 1;
    }
    chips.push(
      `<span class="chip cible-chip">modèle cible : <b>${fmt(s.scalar)}</b> feuilles / <b>${typed}</b> types · <b>${fmt(
        s.byStatus['à arbitrer'] || 0
      )}</b> à arbitrer</span>`
    );
    if (edited || valides)
      chips.push(`<span class="chip cible-chip">✎ <b>${fmt(edited)}</b> éditée(s) · ✔ <b>${fmt(valides)}</b> validée(s)</span>`);
  } else {
    chips.push('<span class="chip">modèle cible : <b>non généré</b> — npm run target</span>');
  }
  els.metaChips.innerHTML = chips.join('');
  els.footer.innerHTML =
    `<span>Studium DataQuality — ticket #21</span><span>${esc(m.tool)}</span>` +
    `<span><a href="api/inventory">inventory.json</a></span>` +
    `<span><a href="api/target">target-model.json</a></span>` +
    `<span><a href="api/health">santé</a></span>`;
}

function fillFilters() {
  const structs = new Set();
  const types = new Set();
  const walk = (n) => {
    if (n.structure) structs.add(n.structure);
    n.types.forEach((t) => types.add(t.type));
    n.children.forEach(walk);
  };
  INVENTORY.categories.forEach((c) => c.fields.forEach(walk));
  if (els.fStructure.options.length <= 1)
    [...structs].sort().forEach((s) => els.fStructure.insertAdjacentHTML('beforeend', `<option value="${esc(s)}">${esc(s)}</option>`));
  if (els.fType.options.length <= 1)
    [...types].sort().forEach((t) => els.fType.insertAdjacentHTML('beforeend', `<option value="${esc(t)}">${esc(t)}</option>`));
  if (TARGET && els.fTarget) {
    const counts = TARGET.stats.byType;
    const keep = els.fTarget.value;
    els.fTarget.innerHTML = '<option value="">Types cible — tous</option><option value="__arbitre">⚠ à arbitrer</option>';
    Object.keys(counts)
      .sort((a, b) => counts[b] - counts[a])
      .forEach((k) => {
        const label = TARGET.types[k] ? TARGET.types[k].label : k;
        els.fTarget.insertAdjacentHTML(
          'beforeend',
          `<option value="${esc(k)}">${esc(label)} (${fmt(counts[k])})</option>`
        );
      });
    if ([...els.fTarget.options].some((o) => o.value === keep)) els.fTarget.value = keep;
    els.fTarget.hidden = false;
  }
}

/* ——— Boot ——— */

async function boot() {
  // URLs relatives : fonctionne aussi derrière un proxy avec préfixe de chemin
  // (/proxy/3100/, etc.). Les liens absolus '/api/…' casse le fetch dans ce cas.
  let res;
  try {
    res = await fetch('api/inventory');
  } catch (err) {
    els.metaLine.textContent = 'API injoignable';
    els.tree.innerHTML = `<div class="empty-state"><p>Impossible de joindre <code>api/inventory</code> (${esc(err.message)}).<br/>
      <span style="font-size:12px">Le serveur est-il démarré&nbsp;? Ouvrez l’URL servie par « npm run serve »
      (http://localhost:3100), pas le fichier index.html directement.</span></p></div>`;
    return;
  }
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    els.tree.innerHTML = `<div class="empty-state"><p>${esc(err.error || 'erreur')}<br/>
      <span style="font-size:12px">Générer l’inventaire : <code>npm run extract -- --uri mongodb://…</code></span></p></div>`;
    els.metaLine.textContent = 'aucun inventaire';
    return;
  }
  INVENTORY = await res.json();
  try {
    const tres = await fetch('api/target');
    if (tres.ok) TARGET = await tres.json();
  } catch {
    /* modèle cible non généré — l'UI reste utilisable sans */
  }
  renderMeta();
  renderTree();
  fillFilters();
  applyFilters();

  els.search.addEventListener('input', applyFilters);
  els.fStructure.addEventListener('change', applyFilters);
  els.fType.addEventListener('change', applyFilters);
  if (els.fTarget) els.fTarget.addEventListener('change', applyFilters);
  els.expand.addEventListener('click', () => els.tree.querySelectorAll('details').forEach((d) => (d.open = true)));
  els.collapse.addEventListener('click', () => els.tree.querySelectorAll('details').forEach((d) => (d.open = false)));
  els.closeDetail.addEventListener('click', closeDetail);
  els.modal.addEventListener('click', (e) => {
    if (e.target === els.modal) closeDetail();
  });

  // Onglet « Valeurs cibles » : clique sur l'onglet → ouvre la modale ; la
  // fermer fait revenir à l'onglet « Arborescence ».
  els.tabTarget.addEventListener('click', () => openTargetValues());
  els.tabTree.addEventListener('click', closeTargetValues);
  els.tvClose.addEventListener('click', closeTargetValues);
  els.tvModal.addEventListener('click', (e) => {
    if (e.target === els.tvModal) closeTargetValues();
  });
  // liens vers les champs d'origine : ferme la modale cible, ouvre l'analyse du champ
  els.tvBody.addEventListener('click', (e) => {
    const goto = e.target.closest('code.path[data-goto]');
    if (!goto) return;
    closeTargetValues();
    select(goto.dataset.goto);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!els.tvModal.hidden) closeTargetValues();
    else if (!els.modal.hidden) closeDetail();
  });

  const m = location.hash.match(/^#path=(.+)$/);
  const c = location.hash.match(/^#cible=(.+)$/);
  if (m) select(decodeURIComponent(m[1]));
  else if (c) openTargetValues(decodeURIComponent(c[1]));
}

boot();
