/* Studio DataQuality — exploration du modèle (vanilla JS, sans build) */

const els = {
  tree: document.getElementById('tree'),
  detail: document.getElementById('detail'),
  metaLine: document.getElementById('meta-line'),
  metaChips: document.getElementById('meta-chips'),
  search: document.getElementById('search'),
  fStructure: document.getElementById('filter-structure'),
  fType: document.getElementById('filter-type'),
  expand: document.getElementById('btn-expand'),
  collapse: document.getElementById('btn-collapse'),
  count: document.getElementById('visible-count'),
  footer: document.getElementById('footer'),
};

let INVENTORY = null;
const NODE_BY_PATH = new Map();
let selectedPath = null;

const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('fr-FR'));
const pct = (n) => `${n.toLocaleString('fr-FR')} %`;
const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function mainType(node) {
  return node.types.length > 0 ? node.types[0].type : 'null';
}

function rateClass(rate) {
  if (rate >= 80) return 'rate';
  if (rate > 0) return 'rate low';
  return 'rate zero';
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
    (node.kind === 'field'
      ? `<span class="badge ${rateClass(node.occurrenceRate)}">${pct(node.occurrenceRate)}</span>`
      : `<span class="badge type">${fmt(node.occurrences)} occ.</span>`);
  row.addEventListener('click', (e) => {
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

function nodeMatchesSelf(node, term, struct, type) {
  if (term && !node.path.toLowerCase().includes(term)) return false;
  if (struct && node.structure !== struct) return false;
  if (type && !node.types.some((t) => t.type === type)) return false;
  return true;
}

function applyFilters() {
  const term = els.search.value.trim().toLowerCase();
  const struct = els.fStructure.value;
  const type = els.fType.value;
  const filtering = Boolean(term || struct || type);
  let visible = 0;

  const visit = (node, el) => {
    const selfOk = !filtering || nodeMatchesSelf(node, term, struct, type);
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
    </div>`;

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
  html += '</div>';
  els.detail.innerHTML = html;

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
  if (node) renderDetail(node);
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
  els.metaChips.innerHTML = chips.join('');
  els.footer.innerHTML =
    `<span>Studium DataQuality — ticket #21</span><span>${esc(m.tool)}</span>` +
    `<span><a href="api/inventory">inventory.json</a></span><span><a href="api/health">santé</a></span>`;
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
  [...structs].sort().forEach((s) => els.fStructure.insertAdjacentHTML('beforeend', `<option value="${esc(s)}">${esc(s)}</option>`));
  [...types].sort().forEach((t) => els.fType.insertAdjacentHTML('beforeend', `<option value="${esc(t)}">${esc(t)}</option>`));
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
  renderMeta();
  renderTree();
  fillFilters();
  applyFilters();

  els.search.addEventListener('input', applyFilters);
  els.fStructure.addEventListener('change', applyFilters);
  els.fType.addEventListener('change', applyFilters);
  els.expand.addEventListener('click', () => els.tree.querySelectorAll('details').forEach((d) => (d.open = true)));
  els.collapse.addEventListener('click', () => els.tree.querySelectorAll('details').forEach((d) => (d.open = false)));

  const m = location.hash.match(/^#path=(.+)$/);
  if (m) select(decodeURIComponent(m[1]));
}

boot();
