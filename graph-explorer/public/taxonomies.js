const $ = id => document.getElementById(id);

const els = {
  status: $('status'),
  tabs: $('taxonomy-tabs'),
  meta: $('taxonomy-meta'),
  title: $('editor-title'),
  description: $('editor-description'),
  reload: $('reload-button'),
  discard: $('discard-button'),
  save: $('save-button'),
  banner: $('dirty-banner'),
  search: $('taxonomy-search'),
  count: $('taxonomy-count'),
  entries: $('entries'),
  addForm: $('add-form'),
  addLabel: $('add-term-label'),
  addInput: $('add-term'),
  addButton: $('add-button'),
  viewToggle: $('view-toggle'),
  hierarchyPanel: $('hierarchy-panel'),
  hierarchyTree: $('hierarchy-tree'),
  hierarchyEmpty: $('hierarchy-empty'),
  hierarchySummary: $('hierarchy-summary'),
  hierarchyAddGroup: $('hierarchy-add-group'),
  hierarchyExpand: $('hierarchy-expand'),
  hierarchyCollapse: $('hierarchy-collapse'),
};

const state = {
  snapshot: null,
  taxonomies: new Map(),
  drafts: new Map(),
  baselines: new Map(),
  activeKey: null,
  busy: false,
  view: 'list',
  collapsedGroups: new Set(),
};

let rowSequence = 0;
const nextId = () => `row-${++rowSequence}`;

function normalize(value) {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[’‘`´]/g, "'")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanTerm(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

function slugify(value) {
  return normalize(value).replace(/ /g, '-') || 'noeud';
}

function nextNodeId(prefix, label, usedIds) {
  const base = `${prefix}:${slugify(label)}`;
  let id = base;
  let suffix = 2;
  while (usedIds.has(id)) {
    id = `${base}-${suffix}`;
    suffix += 1;
  }
  usedIds.add(id);
  return id;
}

function draftNodeIds(draft) {
  return new Set([
    ...draft.groups.map(group => group.id),
    ...draft.terms.map(row => row.nodeId).filter(Boolean),
  ]);
}

function setStatus(message, level = 'info') {
  if (!message) {
    els.status.hidden = true;
    els.status.textContent = '';
    els.status.className = 'status';
    return;
  }
  els.status.hidden = false;
  els.status.className = `status ${level}`;
  els.status.textContent = message;
}

async function api(path, options = {}) {
  const url = String(path).replace(/^\/+/, '');
  const response = await fetch(url, {
    ...options,
    headers: {
      Accept: 'application/json',
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers || {}),
    },
  });

  let body = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const error = new Error(body?.message || `Erreur HTTP ${response.status}`);
    error.status = response.status;
    error.code = body?.code;
    throw error;
  }
  return body;
}

function draftFromTaxonomy(taxonomy) {
  const aliasesByTerm = new Map();
  Object.entries(taxonomy.aliases || {}).forEach(([alias, target]) => {
    const key = normalize(target);
    if (!aliasesByTerm.has(key)) {
      aliasesByTerm.set(key, []);
    }
    aliasesByTerm.get(key).push(alias);
  });

  const nodes = Array.isArray(taxonomy.nodes) ? taxonomy.nodes : [];
  const termNodes = new Map(
    nodes
      .filter(node => node.level === 'term')
      .map(node => [normalize(node.label), node])
  );
  const groups = nodes
    .filter(node => node.level === 'group')
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map(node => ({
      id: node.id,
      label: node.label,
      description: node.description || '',
    }));

  if (taxonomy.supportsHierarchy && !groups.length && (taxonomy.terms || []).length) {
    groups.push({
      id: 'group:non-classe',
      label: 'Non classé',
      description: 'Termes sans groupe défini.',
    });
  }

  const usedIds = new Set([
    ...groups.map(group => group.id),
    ...Array.from(termNodes.values()).map(node => node.id),
  ]);
  const terms = (taxonomy.terms || []).map(term => {
    const node = termNodes.get(normalize(term));
    return {
      id: nextId(),
      nodeId: node?.id || nextNodeId('term', term, usedIds),
      value: term,
      parent: node?.parent || groups[0]?.id || null,
      aliases: (aliasesByTerm.get(normalize(term)) || []).map(alias => ({
        id: nextId(),
        value: alias,
      })),
    };
  });

  return {
    key: taxonomy.key,
    group: taxonomy.group,
    label: taxonomy.label,
    description: taxonomy.description,
    supportsAliases: Boolean(taxonomy.supportsAliases),
    supportsHierarchy: Boolean(taxonomy.supportsHierarchy) || groups.length > 0,
    addLabel: taxonomy.addLabel || null,
    addPlaceholder: taxonomy.addPlaceholder || null,
    groups,
    terms,
  };
}

function serializeDraft(draft) {
  const terms = [];
  const aliases = {};

  draft.terms.forEach(row => {
    const term = cleanTerm(row.value);
    if (!term) {
      return;
    }
    terms.push(term);
    if (!draft.supportsAliases) {
      return;
    }
    row.aliases.forEach(aliasRow => {
      const alias = cleanTerm(aliasRow.value);
      if (alias) {
        aliases[alias] = term;
      }
    });
  });

  if (!draft.supportsHierarchy) {
    return { terms, aliases };
  }

  const nodes = [];
  draft.groups.forEach((group, index) => {
    nodes.push({
      id: group.id,
      label: cleanTerm(group.label),
      level: 'group',
      description: cleanTerm(group.description),
      parent: null,
      order: index + 1,
    });
  });
  draft.terms.forEach((row, index) => {
    const term = cleanTerm(row.value);
    if (!term) {
      return;
    }
    nodes.push({
      id: row.nodeId,
      label: term,
      level: 'term',
      description: '',
      parent: row.parent,
      order: index + 1,
    });
  });

  return { terms, aliases, nodes };
}

function serializedString(draft) {
  return JSON.stringify(serializeDraft(draft));
}

function isDirty(key) {
  const draft = state.drafts.get(key);
  if (!draft) {
    return false;
  }
  return serializedString(draft) !== state.baselines.get(key);
}

function dirtyKeys() {
  return [...state.drafts.keys()].filter(key => isDirty(key));
}

function activeDraft() {
  return state.activeKey ? state.drafts.get(state.activeKey) : null;
}

function statsFor(draft) {
  const terms = draft.terms.filter(row => cleanTerm(row.value));
  const aliases = draft.supportsAliases
    ? terms.reduce((total, row) => total + row.aliases.filter(alias => cleanTerm(alias.value)).length, 0)
    : 0;
  return { terms: terms.length, aliases };
}

function applySnapshot(snapshot) {
  state.snapshot = snapshot;
  state.taxonomies = new Map((snapshot.taxonomies || []).map(item => [item.key, item]));
  state.drafts = new Map();
  state.baselines = new Map();
  els.search.value = '';

  (snapshot.taxonomies || []).forEach(taxonomy => {
    const draft = draftFromTaxonomy(taxonomy);
    state.drafts.set(taxonomy.key, draft);
    state.baselines.set(taxonomy.key, serializedString(draft));
  });

  if (!state.activeKey || !state.drafts.has(state.activeKey)) {
    state.activeKey = snapshot.taxonomies?.[0]?.key ?? null;
  }

  renderTabs();
  renderMeta();
  renderEditor();
  updateChrome();
}

function renderTabs() {
  els.tabs.replaceChildren();

  state.snapshot?.taxonomies?.forEach(taxonomy => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'taxonomy-tab';
    button.dataset.key = taxonomy.key;
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-controls', 'entries');

    const label = document.createElement('span');
    label.className = 'taxonomy-tab-label';
    label.textContent = taxonomy.label;

    const group = document.createElement('span');
    group.className = `taxonomy-group group-${normalize(taxonomy.group)}`;
    group.textContent = taxonomy.group;

    const count = document.createElement('span');
    count.className = 'taxonomy-tab-count';

    const dot = document.createElement('span');
    dot.className = 'dirty-dot';
    dot.setAttribute('aria-label', 'Modifications non enregistrées');
    dot.hidden = true;

    button.append(label, group, count, dot);
    button.addEventListener('click', () => selectTaxonomy(taxonomy.key));
    els.tabs.appendChild(button);
  });

  updateTabStates();
}

function updateTabStates() {
  els.tabs.querySelectorAll('.taxonomy-tab').forEach(button => {
    const key = button.dataset.key;
    const draft = state.drafts.get(key);
    const active = key === state.activeKey;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.tabIndex = active ? 0 : -1;

    const stats = draft ? statsFor(draft) : { terms: 0 };
    button.querySelector('.taxonomy-tab-count').textContent = String(stats.terms);
    button.querySelector('.dirty-dot').hidden = !isDirty(key);
  });
}

function renderMeta() {
  els.meta.replaceChildren();
  const snapshot = state.snapshot;
  if (!snapshot) {
    return;
  }

  const rows = [
    ['Fichiers', `${snapshot.files?.taxonomies ?? '—'} + ${snapshot.files?.geo ?? '—'}`],
    ['Version', `révision ${snapshot.revision}`],
  ];

  if (snapshot.updatedAt) {
    const date = new Date(snapshot.updatedAt);
    if (!Number.isNaN(date.getTime())) {
      rows.push(['Dernière écriture', date.toLocaleString('fr-FR')]);
    }
  }

  rows.forEach(([label, value]) => {
    const row = document.createElement('div');
    row.className = 'meta-row';
    const key = document.createElement('span');
    key.className = 'meta-label';
    key.textContent = label;
    const val = document.createElement('span');
    val.className = 'meta-value';
    val.textContent = value;
    row.append(key, val);
    els.meta.appendChild(row);
  });
}

function selectTaxonomy(key) {
  if (!state.drafts.has(key)) {
    return;
  }
  state.activeKey = key;
  els.search.value = '';
  renderEditor();
  updateTabStates();
  updateChrome();
}

function renderEditor() {
  const draft = activeDraft();
  if (!draft) {
    els.title.textContent = 'Aucune taxonomie';
    els.description.textContent = '';
    els.entries.replaceChildren();
    els.hierarchyPanel.hidden = true;
    return;
  }

  els.title.textContent = draft.label;
  els.description.textContent = draft.description || '';
  els.addLabel.textContent = draft.addLabel || `Ajouter dans « ${draft.label} »`;
  els.addInput.placeholder = draft.addPlaceholder
    || (draft.supportsAliases ? 'Nouveau terme canonique' : 'Nouveau nom');
  els.addInput.value = '';

  updateViewToggle(draft);
  if (state.view === 'hierarchy' && draft.supportsHierarchy) {
    els.entries.hidden = true;
    els.addForm.hidden = true;
    els.hierarchyPanel.hidden = false;
    renderHierarchy(draft);
    updateChrome();
    return;
  }

  els.entries.hidden = false;
  els.addForm.hidden = false;
  els.hierarchyPanel.hidden = true;
  els.entries.replaceChildren();
  draft.terms.forEach((row, index) => {
    els.entries.appendChild(createRow(draft, row, index));
  });
  refreshEmptyState();
  applySearch(els.search.value);
  updateChrome();
}

function updateViewToggle(draft) {
  const supported = Boolean(draft?.supportsHierarchy);
  els.viewToggle.hidden = !supported;
  if (!supported) {
    state.view = 'list';
  }
  els.viewToggle.querySelectorAll('button').forEach(button => {
    const active = button.dataset.view === state.view;
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
    button.classList.toggle('active', active);
  });
}

function setView(view) {
  state.view = view === 'hierarchy' ? 'hierarchy' : 'list';
  els.search.value = '';
  renderEditor();
}

function makeHierarchyButton(label, className, onClick, title = '') {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `button button-small ${className}`.trim();
  button.textContent = label;
  if (title) {
    button.title = title;
  }
  button.addEventListener('click', onClick);
  return button;
}

function renderHierarchy(draft) {
  els.hierarchyTree.replaceChildren();
  els.hierarchyEmpty.hidden = draft.groups.length > 0;

  if (!draft.groups.length) {
    updateHierarchySummary(draft);
    return;
  }

  draft.groups.forEach((group, groupIndex) => {
    const card = document.createElement('section');
    card.className = 'hierarchy-group';
    card.dataset.groupId = group.id;

    const collapsed = state.collapsedGroups.has(group.id);
    if (collapsed) {
      card.classList.add('hierarchy-collapsed');
    }

    const header = document.createElement('div');
    header.className = 'hierarchy-group-header';

    const toggle = makeHierarchyButton(
      collapsed ? '▸' : '▾',
      'hierarchy-toggle',
      () => {
        if (state.collapsedGroups.has(group.id)) {
          state.collapsedGroups.delete(group.id);
        } else {
          state.collapsedGroups.add(group.id);
        }
        renderHierarchy(draft);
      },
      collapsed ? 'Déplier le groupe' : 'Replier le groupe'
    );
    toggle.setAttribute('aria-expanded', collapsed ? 'false' : 'true');

    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'hierarchy-group-label';
    labelInput.value = group.label;
    labelInput.setAttribute('aria-label', `Libellé du groupe ${groupIndex + 1}`);
    labelInput.addEventListener('input', () => {
      group.label = labelInput.value;
      updateChrome();
    });

    const descriptionInput = document.createElement('input');
    descriptionInput.type = 'text';
    descriptionInput.className = 'hierarchy-group-description';
    descriptionInput.value = group.description || '';
    descriptionInput.placeholder = 'Description du groupe';
    descriptionInput.setAttribute('aria-label', `Description du groupe ${group.label || groupIndex + 1}`);
    descriptionInput.addEventListener('input', () => {
      group.description = descriptionInput.value;
      updateChrome();
    });

    const children = draft.terms.filter(row => row.parent === group.id);
    const count = document.createElement('span');
    count.className = 'hierarchy-count';
    count.textContent = `${children.filter(row => cleanTerm(row.value)).length}`;

    const actions = document.createElement('div');
    actions.className = 'hierarchy-group-actions';
    const addTerm = makeHierarchyButton('+ Terme', '', () => addHierarchyTerm(draft, group.id));
    const moveUp = makeHierarchyButton('↑', '', () => moveHierarchyGroup(draft, groupIndex, -1), 'Monter le groupe');
    moveUp.disabled = groupIndex === 0;
    const moveDown = makeHierarchyButton('↓', '', () => moveHierarchyGroup(draft, groupIndex, 1), 'Descendre le groupe');
    moveDown.disabled = groupIndex === draft.groups.length - 1;
    const remove = makeHierarchyButton('Supprimer', 'button-danger', () => removeHierarchyGroup(draft, group));
    actions.append(addTerm, moveUp, moveDown, remove);

    header.append(toggle, labelInput, descriptionInput, count, actions);
    card.appendChild(header);

    const terms = document.createElement('div');
    terms.className = 'hierarchy-terms';
    if (!children.length) {
      const empty = document.createElement('div');
      empty.className = 'hierarchy-empty-terms';
      empty.textContent = 'Aucun terme dans ce groupe.';
      terms.appendChild(empty);
    } else {
      children.forEach(row => {
        terms.appendChild(createHierarchyTerm(draft, row));
      });
    }
    card.appendChild(terms);

    card.dataset.search = normalize([group.label, group.description].join(' '));
    els.hierarchyTree.appendChild(card);
  });

  updateHierarchySummary(draft);
  applyHierarchySearch(els.search.value);
}

function createHierarchyTerm(draft, row) {
  const line = document.createElement('div');
  line.className = 'hierarchy-term';
  line.dataset.search = normalize([
    row.value,
    ...row.aliases.map(alias => alias.value),
  ].join(' '));

  const labelInput = document.createElement('input');
  labelInput.type = 'text';
  labelInput.className = 'hierarchy-term-label';
  labelInput.value = row.value;
  labelInput.placeholder = 'Terme';
  labelInput.setAttribute('aria-label', `Terme ${row.value || 'sans libellé'}`);
  labelInput.addEventListener('input', () => {
    row.value = labelInput.value;
    updateChrome();
  });

  const parentSelect = document.createElement('select');
  parentSelect.className = 'hierarchy-parent-select';
  parentSelect.setAttribute('aria-label', `Groupe parent de ${row.value || 'ce terme'}`);
  draft.groups.forEach(group => {
    const option = document.createElement('option');
    option.value = group.id;
    option.textContent = group.label || '(groupe sans libellé)';
    option.selected = group.id === row.parent;
    parentSelect.appendChild(option);
  });
  parentSelect.addEventListener('change', () => {
    row.parent = parentSelect.value;
    renderHierarchy(draft);
    updateChrome();
  });

  const aliasCount = document.createElement('span');
  aliasCount.className = 'hierarchy-alias-count';
  aliasCount.textContent = `${row.aliases.length} alias`;

  const remove = makeHierarchyButton('Supprimer', 'button-danger', () => removeHierarchyTerm(draft, row));

  line.append(labelInput, parentSelect, aliasCount, remove);
  return line;
}

function updateHierarchySummary(draft) {
  const terms = draft.terms.filter(row => cleanTerm(row.value));
  els.hierarchySummary.textContent =
    `${draft.groups.length} groupe${draft.groups.length > 1 ? 's' : ''}`
    + ` · ${terms.length} terme${terms.length > 1 ? 's' : ''}`;
}

function applyHierarchySearch(rawQuery) {
  const draft = activeDraft();
  if (!draft) {
    return;
  }
  const query = normalize(rawQuery);
  if (!query) {
    els.hierarchyTree.querySelectorAll('.hierarchy-group, .hierarchy-term').forEach(node => {
      node.hidden = false;
    });
    updateHierarchySummary(draft);
    return;
  }

  let visibleGroups = 0;
  let visibleTerms = 0;
  els.hierarchyTree.querySelectorAll('.hierarchy-group').forEach(card => {
    const groupMatch = (card.dataset.search || '').includes(query);
    let cardHasVisibleTerm = false;
    card.querySelectorAll('.hierarchy-term').forEach(term => {
      const match = groupMatch || (term.dataset.search || '').includes(query);
      term.hidden = !match;
      if (match) {
        cardHasVisibleTerm = true;
        visibleTerms += 1;
      }
    });
    card.hidden = !groupMatch && !cardHasVisibleTerm;
    if (!card.hidden) {
      visibleGroups += 1;
      const tree = card.querySelector('.hierarchy-terms');
      if (tree) {
        const empty = tree.querySelector('.hierarchy-empty-terms');
        if (empty) {
          empty.hidden = cardHasVisibleTerm;
        }
      }
    }
  });
  els.hierarchySummary.textContent =
    `${visibleGroups} groupe${visibleGroups > 1 ? 's' : ''}`
    + ` · ${visibleTerms} terme${visibleTerms > 1 ? 's' : ''} visible${visibleTerms > 1 ? 's' : ''}`;
}

function addHierarchyGroup(draft) {
  const id = nextNodeId('group', 'Nouveau groupe', draftNodeIds(draft));
  draft.groups.push({ id, label: 'Nouveau groupe', description: '' });
  renderHierarchy(draft);
  updateChrome();
  const labels = els.hierarchyTree.querySelectorAll('.hierarchy-group-label');
  const input = labels[labels.length - 1];
  input?.focus();
  input?.select();
  setStatus('Groupe ajouté au brouillon. Modifie son libellé puis enregistre.', 'info');
}

function addHierarchyTerm(draft, parentId) {
  const nodeId = nextNodeId('term', 'Nouveau terme', draftNodeIds(draft));
  draft.terms.push({
    id: nextId(),
    nodeId,
    value: '',
    parent: parentId,
    aliases: [],
  });
  renderHierarchy(draft);
  updateChrome();
  const rows = els.hierarchyTree.querySelectorAll('.hierarchy-term-label');
  const input = rows[rows.length - 1];
  input?.focus();
  setStatus('Terme ajouté au brouillon. Saisis son libellé puis enregistre.', 'info');
}

function moveHierarchyGroup(draft, index, delta) {
  const target = index + delta;
  if (target < 0 || target >= draft.groups.length) {
    return;
  }
  const [group] = draft.groups.splice(index, 1);
  draft.groups.splice(target, 0, group);
  renderHierarchy(draft);
  updateChrome();
}

function removeHierarchyGroup(draft, group) {
  const children = draft.terms.filter(row => row.parent === group.id);
  if (children.length) {
    setStatus(
      `Le groupe « ${group.label} » contient ${children.length} terme(s) : déplace-les avant de le supprimer.`,
      'danger'
    );
    return;
  }
  draft.groups = draft.groups.filter(item => item !== group);
  state.collapsedGroups.delete(group.id);
  renderHierarchy(draft);
  updateChrome();
  setStatus(`Groupe « ${group.label} » supprimé du brouillon.`, 'info');
}

function removeHierarchyTerm(draft, term) {
  draft.terms = draft.terms.filter(item => item !== term);
  renderHierarchy(draft);
  updateChrome();
  setStatus(`Terme « ${term.value || 'sans libellé'} » supprimé du brouillon.`, 'info');
}

function refreshEmptyState() {
  const existing = els.entries.querySelector('.taxonomy-empty');
  const draft = activeDraft();
  const hasRows = draft && draft.terms.length > 0;

  if (hasRows) {
    existing?.remove();
    return;
  }

  if (!existing) {
    const empty = document.createElement('div');
    empty.className = 'empty-state taxonomy-empty';
    empty.textContent = 'Cette taxonomie ne contient aucune entrée.';
    els.entries.appendChild(empty);
  }
}

function updateRowSearch(wrapper, row) {
  const values = [row.value, ...row.aliases.map(alias => alias.value)];
  wrapper.dataset.search = normalize(values.join(' '));
}

function createRow(draft, row, index) {
  const wrapper = document.createElement('div');
  wrapper.className = 'taxonomy-row';
  wrapper.dataset.id = row.id;

  const line = document.createElement('div');
  line.className = 'term-line';

  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'term-input';
  input.value = row.value;
  input.placeholder = 'Terme';
  input.setAttribute('aria-label', `Terme ${index + 1}`);
  line.appendChild(input);

  let aliasPanel = null;
  let aliasButton = null;

  if (draft.supportsAliases) {
    aliasButton = document.createElement('button');
    aliasButton.type = 'button';
    aliasButton.className = 'button button-small alias-toggle';
    aliasButton.setAttribute('aria-expanded', 'false');
    line.appendChild(aliasButton);
  }

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'button button-small button-danger';
  remove.textContent = 'Supprimer';
  remove.setAttribute('aria-label', `Supprimer ${row.value || 'cette entrée'}`);
  line.appendChild(remove);

  wrapper.appendChild(line);

  const syncAliases = () => {
    if (!aliasButton || !aliasPanel) {
      return;
    }
    const count = row.aliases.length;
    aliasButton.textContent = count ? `Alias (${count})` : 'Ajouter un alias';
    renderAliasPanel(draft, row, aliasPanel, syncAliases);
    updateRowSearch(wrapper, row);
  };

  if (draft.supportsAliases) {
    aliasPanel = document.createElement('div');
    aliasPanel.className = 'alias-panel';
    aliasPanel.hidden = true;
    aliasButton.addEventListener('click', () => {
      aliasPanel.hidden = !aliasPanel.hidden;
      aliasButton.setAttribute('aria-expanded', aliasPanel.hidden ? 'false' : 'true');
    });
    wrapper.appendChild(aliasPanel);
    syncAliases();
  } else {
    updateRowSearch(wrapper, row);
  }

  input.addEventListener('input', () => {
    row.value = input.value;
    updateRowSearch(wrapper, row);
    updateChrome();
    applySearch(els.search.value);
  });

  remove.addEventListener('click', () => {
    const position = draft.terms.indexOf(row);
    if (position >= 0) {
      draft.terms.splice(position, 1);
    }
    wrapper.remove();
    refreshEmptyState();
    updateChrome();
    applySearch(els.search.value);
    setStatus('Entrée supprimée. « Annuler » restaure l’état précédent.', 'info');
  });

  return wrapper;
}

function renderAliasPanel(draft, row, panel, syncAliases) {
  panel.replaceChildren();

  if (row.aliases.length) {
    const chips = document.createElement('div');
    chips.className = 'alias-chips';
    row.aliases.forEach(alias => {
      const chip = document.createElement('span');
      chip.className = 'alias-chip';
      const label = document.createElement('span');
      label.textContent = alias.value;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'alias-remove';
      remove.textContent = '×';
      remove.title = `Retirer l'alias « ${alias.value} »`;
      remove.setAttribute('aria-label', `Retirer l'alias ${alias.value}`);
      remove.addEventListener('click', () => {
        row.aliases = row.aliases.filter(item => item !== alias);
        syncAliases();
        updateChrome();
        applySearch(els.search.value);
      });
      chip.append(label, remove);
      chips.appendChild(chip);
    });
    panel.appendChild(chips);
  }

  const form = document.createElement('form');
  form.className = 'alias-form';
  form.autocomplete = 'off';

  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Nouvel alias';
  input.setAttribute('aria-label', `Ajouter un alias à ${row.value || 'ce terme'}`);

  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'button button-small';
  submit.textContent = 'Ajouter';

  form.append(input, submit);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const value = cleanTerm(input.value);
    if (!value) {
      input.focus();
      return;
    }

    const key = normalize(value);
    if (!key) {
      setStatus('Alias invalide.', 'danger');
      return;
    }

    const termKeys = new Set(
      serializeDraft(draft).terms.map(term => normalize(term))
    );
    if (termKeys.has(key) && key !== normalize(row.value)) {
      setStatus(`« ${value} » est déjà un terme de cette taxonomie.`, 'danger');
      return;
    }

    const duplicate = draft.terms.some(candidate =>
      candidate.aliases.some(alias => normalize(alias.value) === key)
    );
    if (duplicate) {
      setStatus(`L'alias « ${value} » existe déjà dans cette taxonomie.`, 'danger');
      return;
    }

    row.aliases.push({ id: nextId(), value });
    syncAliases();
    updateChrome();
    applySearch(els.search.value);
    panel.querySelector('.alias-form input')?.focus();
  });

  panel.appendChild(form);
}

function applySearch(rawQuery) {
  const query = normalize(rawQuery);
  const rows = [...els.entries.querySelectorAll('.taxonomy-row')];
  let visible = 0;

  rows.forEach(wrapper => {
    const haystack = wrapper.dataset.search || '';
    const match = !query || haystack.includes(query);
    wrapper.hidden = !match;
    if (match) {
      visible += 1;
    }
  });

  updateCount(rows.length, visible, query);
}

function updateCount(total, visible, query) {
  const draft = activeDraft();
  if (!draft) {
    els.count.textContent = '';
    return;
  }
  const stats = statsFor(draft);
  let text = `${stats.terms} entrée${stats.terms > 1 ? 's' : ''}`;
  if (draft.supportsAliases) {
    text += ` · ${stats.aliases} alias`;
  }
  if (query) {
    text += ` · ${visible}/${total} affichée${visible > 1 ? 's' : ''}`;
  }
  els.count.textContent = text;
}

function updateChrome() {
  const draft = activeDraft();
  const key = state.activeKey;
  const dirty = key ? isDirty(key) : false;
  const anythingDirty = dirtyKeys().length > 0;

  els.save.disabled = state.busy || !dirty;
  els.discard.disabled = state.busy || !dirty;
  els.reload.disabled = state.busy;
  els.addButton.disabled = state.busy;
  els.addInput.disabled = state.busy || !draft;
  els.hierarchyAddGroup.disabled = state.busy;
  els.banner.hidden = !dirty;

  updateTabStates();
  if (state.view === 'hierarchy' && draft?.supportsHierarchy) {
    if (normalize(els.search.value)) {
      applyHierarchySearch(els.search.value);
    } else {
      updateHierarchySummary(draft);
    }
  } else {
    updateCount(
      els.entries.querySelectorAll('.taxonomy-row').length,
      [...els.entries.querySelectorAll('.taxonomy-row')].filter(row => !row.hidden).length,
      normalize(els.search.value)
    );
  }

  document.title = anythingDirty
    ? '• Studium — Taxonomies'
    : 'Studium — Taxonomies';
}

function addTerm(rawValue) {
  const draft = activeDraft();
  if (!draft) {
    return;
  }
  const value = cleanTerm(rawValue);
  if (!value) {
    els.addInput.focus();
    return;
  }

  let nodeId = null;
  let parent = null;
  if (draft.supportsHierarchy) {
    if (!draft.groups.length) {
      draft.groups.push({
        id: 'group:non-classe',
        label: 'Non classé',
        description: 'Termes sans groupe défini.',
      });
    }
    nodeId = nextNodeId('term', value, draftNodeIds(draft));
    parent = draft.groups[0].id;
  }

  const row = { id: nextId(), nodeId, value, parent, aliases: [] };
  draft.terms.push(row);
  const wrapper = createRow(draft, row, draft.terms.length - 1);
  els.entries.appendChild(wrapper);
  refreshEmptyState();
  els.addInput.value = '';
  els.search.value = '';
  applySearch('');
  updateChrome();
  wrapper.querySelector('.term-input')?.focus();
  wrapper.scrollIntoView({ block: 'nearest' });
}

function validateDraft(draft) {
  const payload = serializeDraft(draft);
  const seen = new Map();

  payload.terms.forEach(term => {
    if (term.length > 160) {
      throw new Error(`« ${term.slice(0, 40)}… » dépasse 160 caractères.`);
    }
    const key = normalize(term);
    if (!key) {
      throw new Error(`« ${term} » ne contient aucun caractère exploitable.`);
    }
    if (seen.has(key)) {
      throw new Error(`Doublon : « ${seen.get(key)} » et « ${term} » ont la même clé.`);
    }
    seen.set(key, term);
  });

  if (payload.nodes) {
    const ids = new Set();
    const labels = new Map();
    const groups = new Set();
    payload.nodes.forEach(node => {
      if (!node.id || !node.id.startsWith(`${node.level}:`)) {
        throw new Error(`Identifiant de nœud invalide : « ${node.id || node.label} ».`);
      }
      if (ids.has(node.id)) {
        throw new Error(`Identifiant de nœud dupliqué : « ${node.id} ».`);
      }
      const labelKey = `${node.level}:${normalize(node.label)}`;
      if (!normalize(node.label)) {
        throw new Error('Un nœud de hiérarchie a un libellé vide.');
      }
      if (labels.has(labelKey)) {
        throw new Error(
          `Libellé ${node.level === 'group' ? 'de groupe' : 'de terme'} dupliqué : `
          + `« ${labels.get(labelKey)} » et « ${node.label} ».`
        );
      }
      ids.add(node.id);
      labels.set(labelKey, node.label);
      if (node.level === 'group') {
        groups.add(node.id);
      }
    });
    payload.nodes
      .filter(node => node.level === 'term')
      .forEach(node => {
        if (!node.parent || !groups.has(node.parent)) {
          throw new Error(`Le terme « ${node.label} » n'a pas de groupe parent valide.`);
        }
      });
  }

  if (draft.supportsAliases) {
    const aliasSeen = new Map();
    const termByKey = new Map(payload.terms.map(term => [normalize(term), term]));
    draft.terms.forEach(row => {
      const target = cleanTerm(row.value);
      if (!target) {
        return;
      }
      row.aliases.forEach(aliasRow => {
        const alias = cleanTerm(aliasRow.value);
        if (!alias) {
          return;
        }
        const aliasKey = normalize(alias);
        const targetKey = normalize(target);
        if (aliasKey !== targetKey && termByKey.has(aliasKey)) {
          throw new Error(`L'alias « ${alias} » est déjà un terme (« ${termByKey.get(aliasKey)} »).`);
        }
        if (aliasSeen.has(aliasKey)) {
          throw new Error(`L'alias « ${aliasSeen.get(aliasKey)} » est défini deux fois.`);
        }
        aliasSeen.set(aliasKey, alias);
      });
    });
  }

  if (draft.key === 'datingTypes') {
    const terms = new Set(payload.terms.map(normalize));
    const aliases = new Map(
      Object.entries(payload.aliases).map(([alias, target]) => [normalize(alias), normalize(target)])
    );
    const resolve = raw => {
      const key = normalize(raw);
      return terms.has(key) ? key : aliases.get(key);
    };
    ['SIMPLE', 'NEAR', 'BEFORE', 'AFTER'].forEach(type => {
      if (!resolve(type)) {
        throw new Error(
          `T10 : le type source « ${type} » n'est résolu par aucun terme ni alias.`
        );
      }
    });
  }

  if (draft.key === 'precisions' || draft.key === 'granularities') {
    if (!payload.terms.some(term => normalize(term) === 'year')) {
      throw new Error('T10 : la valeur « year » doit rester présente.');
    }
  }

  if (draft.key === 'zones' || draft.key === 'cities') {
    const otherKey = draft.key === 'zones' ? 'cities' : 'zones';
    const other = state.drafts.get(otherKey);
    if (other) {
      const otherTerms = new Map(
        serializeDraft(other).terms.map(term => [normalize(term), term])
      );
      payload.terms.forEach(term => {
        const key = normalize(term);
        if (otherTerms.has(key)) {
          throw new Error(
            `« ${term} » est déjà présent dans « ${other.label} » : une entrée ne peut pas être à la fois zone et ville.`
          );
        }
      });
    }
  }

  return payload;
}

async function saveActive() {
  const draft = activeDraft();
  if (!draft || state.busy) {
    return;
  }

  let payload;
  try {
    payload = validateDraft(draft);
  } catch (error) {
    setStatus(error.message, 'danger');
    return;
  }

  state.busy = true;
  updateChrome();
  setStatus(`Enregistrement de « ${draft.label} »…`, 'info');

  try {
    const data = await api(`api/taxonomies/${encodeURIComponent(draft.key)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });

    const entry = (data.taxonomies || []).find(item => item.key === draft.key);
    if (!entry) {
      throw new Error('La réponse du serveur ne contient pas la taxonomie enregistrée.');
    }

    state.snapshot = {
      ...state.snapshot,
      revision: data.revision,
      updatedAt: data.updatedAt,
      files: data.files,
      taxonomies: data.taxonomies,
    };
    state.taxonomies.set(draft.key, entry);

    const fresh = draftFromTaxonomy(entry);
    state.drafts.set(draft.key, fresh);
    state.baselines.set(draft.key, serializedString(fresh));

    renderMeta();
    renderEditor();
    updateTabStates();
    const stats = statsFor(fresh);
    setStatus(
      `« ${fresh.label} » enregistrée : ${stats.terms} entrée${stats.terms > 1 ? 's' : ''}${fresh.supportsAliases ? `, ${stats.aliases} alias` : ''}.`,
      'success'
    );
  } catch (error) {
    setStatus(`Échec de l'enregistrement : ${error.message}`, 'danger');
  } finally {
    state.busy = false;
    updateChrome();
  }
}

function discardActive() {
  const draft = activeDraft();
  if (!draft) {
    return;
  }
  const serverEntry = state.taxonomies.get(draft.key);
  if (!serverEntry) {
    return;
  }
  const fresh = draftFromTaxonomy(serverEntry);
  state.drafts.set(draft.key, fresh);
  renderEditor();
  updateTabStates();
  setStatus('Modifications annulées.', 'info');
}

async function reloadTaxonomies() {
  if (state.busy) {
    return;
  }
  if (dirtyKeys().length && !window.confirm(
    'Des modifications non enregistrées seront perdues. Recharger les taxonomies depuis le disque ?'
  )) {
    return;
  }

  state.busy = true;
  updateChrome();
  setStatus('Relecture des fichiers de taxonomies…', 'info');

  try {
    const data = await api('api/taxonomies/reload', { method: 'POST' });
    applySnapshot(data);
    setStatus('Taxonomies rechargées depuis le disque.', 'success');
  } catch (error) {
    setStatus(`Échec du rechargement : ${error.message}`, 'danger');
  } finally {
    state.busy = false;
    updateChrome();
  }
}

els.save.addEventListener('click', saveActive);
els.discard.addEventListener('click', discardActive);
els.reload.addEventListener('click', reloadTaxonomies);

els.search.addEventListener('input', () => {
  if (state.view === 'hierarchy' && activeDraft()?.supportsHierarchy) {
    applyHierarchySearch(els.search.value);
  } else {
    applySearch(els.search.value);
  }
});

els.viewToggle.addEventListener('click', event => {
  const button = event.target.closest('button[data-view]');
  if (!button) {
    return;
  }
  setView(button.dataset.view);
});

els.hierarchyAddGroup.addEventListener('click', () => {
  const draft = activeDraft();
  if (draft) {
    addHierarchyGroup(draft);
  }
});

els.hierarchyExpand.addEventListener('click', () => {
  const draft = activeDraft();
  if (!draft) {
    return;
  }
  state.collapsedGroups.clear();
  renderHierarchy(draft);
});

els.hierarchyCollapse.addEventListener('click', () => {
  const draft = activeDraft();
  if (!draft) {
    return;
  }
  state.collapsedGroups = new Set(draft.groups.map(group => group.id));
  renderHierarchy(draft);
});

els.addForm.addEventListener('submit', event => {
  event.preventDefault();
  addTerm(els.addInput.value);
});

document.addEventListener('keydown', event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    if (!els.save.disabled) {
      saveActive();
    }
  }
});

window.addEventListener('beforeunload', event => {
  if (dirtyKeys().length) {
    event.preventDefault();
    event.returnValue = '';
  }
});

async function init() {
  state.busy = true;
  updateChrome();
  setStatus('Chargement des taxonomies…', 'info');
  try {
    const data = await api('api/taxonomies');
    applySnapshot(data);
    setStatus('');
  } catch (error) {
    setStatus(`Impossible de charger les taxonomies : ${error.message}`, 'danger');
    els.entries.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Les taxonomies n’ont pas pu être chargées.';
    els.entries.appendChild(empty);
  } finally {
    state.busy = false;
    updateChrome();
  }
}

init();
