/* Studio DataQuality — page « Types cibles » (vanilla JS, sans build).
 * Référentiel des types du modèle cible : lister, créer, éditer, supprimer,
 * et consulter l'analyse des champs mappés en cible sur le type sélectionné.
 * Registre local : output/target-types.json (via /api/types) — la typologie
 * de référence vit dans src/target.js. */

const els = {
  metaLine: document.getElementById('meta-line'),
  metaChips: document.getElementById('meta-chips'),
  list: document.getElementById('type-list'),
  removed: document.getElementById('type-removed'),
  detail: document.getElementById('detail'),
  search: document.getElementById('type-search'),
  newBtn: document.getElementById('btn-new-type'),
  footer: document.getElementById('footer'),
};

const fmt = (n) => (n === null || n === undefined ? '—' : Number(n).toLocaleString('fr-FR'));
const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const state = {
  types: [], // lignes GET /api/types (définition + origin + usage)
  removed: [], // types du code supprimés localement (bouchons)
  selected: null,
  mode: 'view', // 'view' | 'edit' | 'create'
  detail: null, // payload GET /api/types/:key/fields
  error: null,
  query: '',
};

const ORIGIN_BADGES = {
  code: '',
  edited: '<span class="tbadge edit" title="Définition éditée localement (target-types.json) — « Rétablir la définition du code » annule">✎ édition locale</span>',
  custom: '<span class="tbadge custom" title="Type créé depuis le dashboard (target-types.json)">+ créé</span>',
  removed: '<span class="tbadge del" title="Supprimé localement — le code conserve sa définition">supprimé</span>',
};

/* ——— Chargement ——— */

async function api(url, options) {
  const res = await fetch(url, options);
  let body = null;
  try {
    body = await res.json();
  } catch {
    /* réponse non-JSON */
  }
  if (!res.ok) {
    const err = new Error((body && body.error) || `HTTP ${res.status}`);
    err.status = res.status;
    err.body = body;
    throw err;
  }
  return body;
}

async function loadTypes() {
  try {
    const data = await api('api/types');
    state.types = data.types;
    state.removed = data.removed;
    const created = data.types.filter((t) => t.origin !== 'code').length;
    els.metaLine.textContent = `${data.types.length} types cibles · ${fmt(data.scalarLeaves)} feuilles value typées`;
    els.metaChips.innerHTML =
      `<span class="chip">modèle du ${esc(new Date(data.generatedAt).toLocaleDateString('fr-FR'))}</span>` +
      `<span class="chip">${created} édition(s) locale(s)</span>` +
      (data.removed.length ? `<span class="chip">${data.removed.length} suppression(s)</span>` : '');
    els.footer.innerHTML =
      '<span>Registre local : <code>output/target-types.json</code> — la typologie de référence vit dans ' +
      '<code>src/target.js</code>. Retirer une entrée du registre rétablit la définition du code.</span>';
  } catch (err) {
    els.metaLine.textContent = err.status === 404 ? 'modèle cible absent' : 'API injoignable';
    els.detail.innerHTML = `<p class="empty-state">${esc(err.message)}<br><span class="muted">${esc((err.body && err.body.detail) || '')}</span></p>`;
    return false;
  }
  return true;
}

/* ——— Liste latérale ——— */

function visibleTypes() {
  const q = state.query.trim().toLowerCase();
  if (!q) return state.types;
  return state.types.filter((t) =>
    [t.key, t.label, t.structure, t.description, t.referentiel].some((s) => String(s || '').toLowerCase().includes(q))
  );
}

function renderList() {
  els.list.innerHTML = '';
  const rows = visibleTypes();
  if (rows.length === 0) {
    els.list.innerHTML = '<p class="muted pad">aucun type ne correspond</p>';
    return;
  }
  for (const t of rows) {
    const b = document.createElement('button');
    b.className = 'type-item' + (t.key === state.selected ? ' sel' : '');
    b.innerHTML =
      `<span class="ti-name t-${esc(t.key)}">${esc(t.label || t.key)}</span>` +
      `<span class="ti-key mono">${esc(t.key)}</span>` +
      `<span class="ti-usage">${fmt(t.usage.fields)} champ${t.usage.fields > 1 ? 's' : ''}</span>` +
      (t.origin !== 'code' ? '<span class="ti-dot" title="édition locale">✎</span>' : '');
    b.addEventListener('click', () => select(t.key));
    els.list.appendChild(b);
  }

  // Types du code supprimés localement : rétablissables.
  els.removed.hidden = state.removed.length === 0;
  els.removed.innerHTML = state.removed
    .map(
      (t) =>
        `<div class="removed-row"><span class="mono strike">${esc(t.key)}</span>` +
        `<span class="muted">${esc(t.label || '')}</span>` +
        `<button class="ghost tiny" data-restore="${esc(t.key)}">Rétablir le code</button></div>`
    )
    .join('');
  els.removed.querySelectorAll('[data-restore]').forEach((b) =>
    b.addEventListener('click', () => restoreType(b.dataset.restore))
  );
}

/* ——— Détail ——— */

async function select(key) {
  state.selected = key;
  state.mode = 'view';
  state.error = null;
  state.detail = null;
  history.replaceState(null, '', '#type=' + encodeURIComponent(key));
  renderList();
  renderDetail();
  try {
    state.detail = await api(`api/types/${encodeURIComponent(key)}/fields`);
  } catch (err) {
    state.detail = { error: err.message };
  }
  if (state.selected === key && state.mode === 'view') renderDetail();
}

function definitionRows(t) {
  const line = (k, v, mono = false) =>
    v ? `<div class="def-line"><span class="dl-k">${k}</span><span class="dl-v${mono ? ' mono' : ''}">${esc(v)}</span></div>` : '';
  return (
    line('Description', t.description) +
    line('Structure', t.structure, true) +
    line('Restitution', t.rendu) +
    line('Référentiel', t.referentiel) +
    line('Normalisation', t.normalisation) +
    line('Validation', t.validation)
  );
}

const SORT_ICONS = { conserver: '≈', transformer: '→', restructurer: '⌘', fusionner: '⇉', abandonner: '✗' };

function renderDetail() {
  const t = state.types.find((x) => x.key === state.selected);
  if (state.mode === 'create') {
    renderForm(null);
    return;
  }
  if (!t) {
    els.detail.innerHTML = '<p class="empty-state">Sélectionnez un type cible…</p>';
    return;
  }
  if (state.mode === 'edit') {
    renderForm(t);
    return;
  }

  const d = state.detail;
  const errBanner = state.error ? `<div class="alert">⚠ ${esc(state.error)}</div>` : '';
  const loading = !d ? '<p class="muted">chargement de l’analyse…</p>' : '';
  const detailErr = d && d.error ? `<div class="alert">⚠ ${esc(d.error)}</div>` : '';
  const fields = d && d.fields ? d.fields : [];
  const containers = d && d.containers ? d.containers : [];
  const summary = d && d.summary;

  els.detail.innerHTML = `
    <div class="type-head">
      <div>
        <h2 class="t-name t-${esc(t.key)}">${esc(t.label || t.key)}</h2>
        <div class="type-head-badges">
          <span class="tbadge key mono">${esc(t.key)}</span>
          ${ORIGIN_BADGES[t.origin] || ''}
          <span class="tbadge">${fmt(t.usage.fields)} champ(s) mappé(s)</span>
          <span class="tbadge" title="Conteneurs du dictionnaire R1 (src/target.js) dont les feuilles dérivent vers ce type">${fmt(t.usage.containers)} conteneur(s) R1</span>
        </div>
      </div>
      <div class="type-actions">
        <a class="ghost tiny" href="index.html#cible=${encodeURIComponent(t.key)}" title="Ouvrir les valeurs agrégées de ce type dans le dashboard">→ Valeurs cibles</a>
        ${t.usage.fields > 0
          ? `<a class="ghost tiny" href="api/types/${encodeURIComponent(t.key)}/values" download title="Télécharger TOUTES les valeurs de ce type : CSV « ; » (une ligne par variante brute, une par champ), prêt pour Excel. L’agrégat complet est aussi en ?format=json.">⬇ Télécharger les valeurs</a>`
          : ''}
        ${t.origin === 'edited' ? '<button id="btn-reset-type" class="ghost tiny" title="Retirer l\'édition locale : retour à la définition de src/target.js">↩ Rétablir le code</button>' : ''}
        <button id="btn-edit-type" class="ghost tiny">✎ Modifier</button>
        <button id="btn-del-type" class="ghost tiny danger">✗ Supprimer</button>
      </div>
    </div>

    ${errBanner}
    <div class="type-def-card">${definitionRows(t) || '<p class="muted">Définition vide — cliquez sur Modifier.</p>'}</div>

    <h3 class="sec-title">Analyse — champs mappés en cible</h3>
    ${loading}${detailErr}
    ${summary ? `
      <div class="kv-grid">
        <div class="kv"><div class="k">Champs</div><div class="v">${fmt(summary.fields)}</div></div>
        <div class="kv"><div class="k">Occurrences</div><div class="v">${fmt(summary.occurrences)}</div></div>
        <div class="kv"><div class="k">Distinctes</div><div class="v">${fmt(summary.distinct)}</div><span class="sub">somme par champ</span></div>
        <div class="kv"><div class="k">Sorts</div><div class="v small">${Object.entries(summary.parSort).map(([s, n]) => `${esc(SORT_ICONS[s] || '')} ${esc(s)} <b>${fmt(n)}</b>`).join(' · ') || '—'}</div></div>
        <div class="kv"><div class="k">Statuts</div><div class="v small">${Object.entries(summary.parStatut).map(([s, n]) => `${esc(s)} <b>${fmt(n)}</b>`).join(' · ') || '—'}</div></div>
      </div>
      ${fields.length ? `
      <table class="fields-table">
        <thead><tr><th>Chemin</th><th>Catégorie</th><th class="num">Occ.</th><th class="num">Distinctes</th><th>Sort</th><th>Statut</th><th>Règle</th></tr></thead>
        <tbody>
          ${fields
            .map(
              (f) => `<tr>
            <td><a class="mono path" href="index.html#path=${encodeURIComponent(f.path)}" title="Ouvrir l’analyse de ce champ">${esc(f.path)}</a>${f.edited ? ' <span title="fiche éditée à la main">✎</span>' : ''}</td>
            <td class="muted">${esc(f.category)}</td>
            <td class="num">${fmt(f.occurrences)}${f.valuesApproximate ? '≈' : ''}</td>
            <td class="num">${fmt(f.distinct)}${f.valuesApproximate ? '≈' : ''}</td>
            <td>${esc(SORT_ICONS[f.sort] || '')} ${esc(f.sort)}</td>
            <td>${f.status === 'à arbitrer' ? '⚠ ' : ''}${esc(f.status)}</td>
            <td class="mono small">${esc(f.rule)}</td>
          </tr>`
            )
            .join('')}
        </tbody>
      </table>` : '<p class="muted">Aucun champ n’est mappé sur ce type actuellement.</p>'}

      ${containers.length ? `
      <h3 class="sec-title">Conteneurs du dictionnaire R1 → ce type</h3>
      <ul class="cont-list">
        ${containers
          .map(
            (c) =>
              `<li><code class="mono">${esc(c.name)}</code> <span class="muted small">(${esc(c.sort)}${c.status === 'à arbitrer' ? ' · ⚠ à arbitrer' : ''})</span>${c.note ? `<div class="cont-note">${esc(c.note)}</div>` : ''}</li>`
          )
          .join('')}
      </ul>
      <p class="muted small">Ces conteneurs re-typent automatiquement leurs nouvelles feuilles <code>.value</code> vers ce type : tant qu’ils existent, le type ne peut pas être supprimé (éditez <code>src/target.js</code> pour les réaffecter).</p>` : ''}
    ` : ''}
  `;

  const editBtn = document.getElementById('btn-edit-type');
  if (editBtn) editBtn.addEventListener('click', () => { state.mode = 'edit'; renderDetail(); });
  const delBtn = document.getElementById('btn-del-type');
  if (delBtn) delBtn.addEventListener('click', () => removeType(t));
  const resetBtn = document.getElementById('btn-reset-type');
  if (resetBtn) resetBtn.addEventListener('click', () => restoreType(t.key));
}

/* ——— Formulaires (création / édition) ——— */

function formField(name, label, value, { textarea = false, hint = '', mono = false, placeholder = '' } = {}) {
  const id = 'f-' + name;
  const input = textarea
    ? `<textarea id="${id}" name="${name}" rows="${name === 'normalisation' ? 4 : 2}" placeholder="${esc(placeholder)}">${esc(value)}</textarea>`
    : `<input id="${id}" name="${name}" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}" class="${mono ? 'mono-input' : ''}" ${name === 'key' ? 'pattern="[a-z][a-z0-9_-]{1,29}"' : ''} />`;
  return `<label class="form-row" for="${id}"><span class="fr-k">${label}</span>${input}${hint ? `<span class="fr-hint">${hint}</span>` : ''}</label>`;
}

function renderForm(t) {
  const create = t === null;
  const v = (k) => (t && t[k]) || '';
  els.detail.innerHTML = `
    <div class="type-head"><div>
      <h2 class="t-name">${create ? 'Nouveau type cible' : 'Modifier « ' + esc(t.key) + ' »'}</h2>
      <div class="type-head-badges"><span class="muted small">Enregistré dans <code>output/target-types.json</code>${create ? '' : ' — “✎ édition locale” remplace la définition du code'}</span></div>
    </div></div>
    ${state.error ? `<div class="alert">⚠ ${esc(state.error)}</div>` : ''}
    <form id="type-form" class="type-form">
      ${create
        ? formField('key', 'Clé (identifiant)', '', { hint: 'minuscules, 2–30 caractères [a-z0-9_-] — immuable après création', placeholder: 'ex. : monnaie', mono: false })
        : `<div class="form-row"><span class="fr-k">Clé</span><input type="text" value="${esc(t.key)}" disabled /><span class="fr-hint">La clé identifie le type — pour la changer, créez le nouveau type puis remappez les champs.</span></div>`}
      ${formField('label', 'Nom (label)', v('label'), { placeholder: 'ex. : Lieu', hint: 'affiché partout dans le dashboard' })}
      ${formField('description', 'Description', v('description'), { textarea: true, placeholder: 'Ce que représente la donnée en cible…' })}
      ${formField('structure', 'Structure', v('structure'), { placeholder: 'ex. : { pays, région, ville, uri }', mono: true, hint: 'forme cible des valeurs' })}
      ${formField('rendu', 'Restitution', v('rendu'), { placeholder: 'ex. : « Pays/Région/Ville »' })}
      ${formField('referentiel', 'Référentiel', v('referentiel'), { placeholder: 'ex. : GeoNames, notices internes…' })}
      ${formField('normalisation', 'Normalisation', v('normalisation'), { textarea: true })}
      ${formField('validation', 'Validation', v('validation'), { textarea: true })}
      <div class="form-actions">
        <button type="submit" class="primary">Enregistrer</button>
        <button type="button" id="btn-cancel-form" class="ghost tiny">Annuler</button>
      </div>
    </form>
  `;
  document.getElementById('btn-cancel-form').addEventListener('click', () => {
    state.error = null;
    state.mode = 'view';
    renderDetail();
  });
  document.getElementById('type-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const body = {};
    for (const [k, val] of fd.entries()) body[k] = val;
    try {
      if (create) {
        const r = await api('api/types', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        state.error = null;
        await refresh();
        select(r.type.key);
      } else {
        await api(`api/types/${encodeURIComponent(t.key)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        state.error = null;
        await refresh();
        select(t.key);
      }
    } catch (err) {
      state.error = err.message;
      renderDetail();
    }
  });
}

async function removeType(t) {
  const used = t.usage.fields > 0 || t.usage.containers > 0;
  const warn = used ? ` — type utilisé (${t.usage.fields} champs, ${t.usage.containers} conteneurs) : le serveur refusera tant que des champs y sont mappés.` : '';
  if (!window.confirm(`Supprimer le type cible « ${t.label || t.key} » ?${warn}`)) return;
  try {
    await api(`api/types/${encodeURIComponent(t.key)}`, { method: 'DELETE' });
    state.error = null;
    state.selected = null;
    await refresh();
    if (state.types.length) select(state.types[0].key);
    else els.detail.innerHTML = '<p class="empty-state">Plus aucun type.</p>';
  } catch (err) {
    state.error =
      err.status === 409
        ? err.message + (err.body && err.body.detail ? ' — ' + err.body.detail : '')
        : err.message;
    renderList();
    renderDetail();
  }
}

async function refresh() {
  await loadTypes();
  if (state.selected && !state.types.some((t) => t.key === state.selected)) state.selected = null;
  renderList();
}

async function restoreType(key) {
  try {
    await api(`api/types/${encodeURIComponent(key)}/restore`, { method: 'POST' });
    state.error = null;
    await refresh();
    select(key);
  } catch (err) {
    state.error = err.message;
    renderDetail();
  }
}

/* ——— Bootstrap ——— */

(async function main() {
  const ok = await loadTypes();
  if (!ok) return;
  els.newBtn.addEventListener('click', () => {
    state.mode = 'create';
    state.selected = null;
    state.error = null;
    renderList();
    renderDetail();
  });
  els.search.addEventListener('input', (e) => {
    state.query = e.target.value;
    renderList();
  });
  const m = location.hash.match(/^#type=(.+)$/);
  const wanted = m && decodeURIComponent(m[1]);
  const initial = state.types.some((t) => t.key === wanted) ? wanted : state.types.length ? state.types[0].key : null;
  if (initial) select(initial);
  else renderList();
})();
