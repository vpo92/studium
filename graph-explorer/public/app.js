const $ = id => document.getElementById(id);

const els = {
  form: $('load-form'),
  input: $('reference'),
  loadButton: $('load-button'),
  convertButton: $('convert-button'),
  sourceBadge: $('source-badge'),
  status: $('status'),
  tree: $('tree'),
  expandAll: $('expand-all'),
  collapseAll: $('collapse-all'),
  graph: $('graph'),
  graphPanel: document.querySelector('.graph-panel'),
  graphEmpty: $('graph-empty'),
  graphSummary: $('graph-summary'),
  fitButton: $('fit-button'),
  relayoutButton: $('relayout-button'),
  fullscreenButton: $('fullscreen-button'),
  legend: $('legend'),
  warnings: $('warnings'),
  nodeDetails: $('node-details'),
  nodeDetailsTitle: $('node-details-title'),
  nodeDetailsBody: $('node-details-body'),
  nodeDetailsClose: $('node-details-close'),
};

const state = {
  reference: null,
  loaded: null,
  graph: null,
  cy: null,
  busy: false,
  fullscreen: false,
  hiddenTypes: new Set(),
};

const TYPE_COLORS = {
  PhysicalPerson: '#2d5f82',
  Name: '#7f96cf',
  Factoid: '#d79232',
  FactoidType: '#b7a58d',
  FactoidTypeGroup: '#8f806c',
  Participate: '#7b8a94',
  Role: '#6f8f99',
  RoleGroup: '#4c7180',
  Document: '#2f8f83',
  DocumentType: '#7fb6ae',
  Instant: '#5b9d63',
  TimeInterval: '#3f8f52',
  Place: '#4f9d69',
  Zone: '#8abf6a',
  MoralEntity: '#9a6fb0',
  Person: '#6e7fc7',
};

const TYPE_LABELS = {
  PhysicalPerson: 'Personne',
  Name: 'Nom',
  Factoid: 'Fait',
  FactoidType: 'Type de fait',
  FactoidTypeGroup: 'Groupe de types de fait',
  Participate: 'Participation',
  Role: 'Rôle ou grade',
  RoleGroup: 'Groupe de rôles',
  Document: 'Document',
  DocumentType: 'Type de document',
  DocumentTypeGroup: 'Groupe de types de document',
  Instant: 'Date',
  TimeInterval: 'Intervalle',
  Place: 'Lieu',
  Zone: 'Zone',
  MoralEntity: 'Institution',
  Person: 'Personne citée',
};

const COSE_LAYOUT = {
  name: 'cose',
  animate: false,
  fit: true,
  padding: 36,
  nodeRepulsion: 420000,
  idealEdgeLength: 100,
  edgeElasticity: 110,
  gravity: 80,
  numIter: 1000,
  randomize: true,
  componentSpacing: 90,
};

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

function updateButtons() {
  els.loadButton.disabled = state.busy;
  els.convertButton.disabled = state.busy || !state.loaded;
  els.fitButton.disabled = state.busy || !state.cy;
  els.relayoutButton.disabled = state.busy || !state.cy;
  els.fullscreenButton.disabled = state.busy || !state.cy;
}

function setBusy(busy, message) {
  state.busy = busy;
  if (busy && message) {
    setStatus(message, 'info');
  }
  updateButtons();
}

// Plein écran : on combine l'API Fullscreen (masque le reste du navigateur)
// avec une classe CSS de repli (navigateurs ou contextes qui la refusent).
function refreshGraphSize() {
  if (!state.cy) {
    return;
  }
  state.cy.resize();
  fitGraph();
}

function fitGraph() {
  if (!state.cy) {
    return;
  }
  const visible = state.cy.elements(':visible');
  if (visible.length) {
    state.cy.fit(visible, 40);
  }
}

function applyFullscreenUi(active) {
  state.fullscreen = active;
  els.graphPanel.classList.toggle('is-fullscreen', active);
  document.body.classList.toggle('graph-fullscreen', active);
  els.fullscreenButton.textContent = active ? 'Quitter le plein écran' : 'Plein écran';
  els.fullscreenButton.setAttribute('aria-pressed', String(active));
  els.fullscreenButton.title = active
    ? 'Quitter le plein écran (Échap)'
    : 'Afficher le graphe en plein écran';

  // Le conteneur change de taille : Cytoscape doit recalculer son rendu.
  window.requestAnimationFrame(refreshGraphSize);
}

async function toggleFullscreen() {
  if (!state.cy) {
    return;
  }

  if (state.fullscreen) {
    applyFullscreenUi(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      try {
        await document.exitFullscreen();
      } catch {
        // La classe CSS suffit comme repli.
      }
    }
    return;
  }

  applyFullscreenUi(true);
  if (els.graphPanel.requestFullscreen) {
    try {
      await els.graphPanel.requestFullscreen();
    } catch {
      // Refus du navigateur : on conserve le plein écran CSS.
    }
  }
}

// Chemins relatifs : la page peut être servie sous /proxy/3010/ sans que
// l'application ait besoin de connaître ce préfixe.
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

function typeOf(value) {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

function createLeaf(key, value, type) {
  const leaf = document.createElement('div');
  leaf.className = 'tree-leaf';

  if (key !== null && key !== undefined) {
    const keyNode = document.createElement('span');
    keyNode.className = 'tree-key';
    keyNode.textContent = String(key);
    leaf.appendChild(keyNode);
  }

  const valueNode = document.createElement('span');
  valueNode.className = `tree-value ${type}`;
  if (type === 'string') {
    valueNode.textContent = value === '' ? '""' : String(value);
  } else if (type === 'null') {
    valueNode.textContent = 'null';
  } else if (type === 'undefined') {
    valueNode.textContent = 'undefined';
  } else {
    valueNode.textContent = String(value);
  }
  leaf.appendChild(valueNode);

  const badge = document.createElement('span');
  badge.className = 'badge';
  badge.textContent = type;
  leaf.appendChild(badge);

  return leaf;
}

function renderValue(container, key, value, depth) {
  const type = typeOf(value);

  if (type === 'array') {
    if (!value.length) {
      container.appendChild(createLeaf(key, '[]', 'array'));
      return;
    }
    const details = document.createElement('details');
    details.className = 'tree-branch';
    details.open = depth < 2;

    const summary = document.createElement('summary');
    const keyNode = document.createElement('span');
    keyNode.className = 'tree-key';
    keyNode.textContent = String(key);
    const badge = document.createElement('span');
    badge.className = 'badge array';
    badge.textContent = `array[${value.length}]`;
    summary.append(keyNode, ' ', badge);
    details.appendChild(summary);

    const children = document.createElement('div');
    children.className = 'tree-children';
    value.forEach((item, index) => {
      renderValue(children, `[${index}]`, item, depth + 1);
    });
    details.appendChild(children);
    container.appendChild(details);
    return;
  }

  if (type === 'object') {
    const entries = Object.entries(value);
    if (!entries.length) {
      container.appendChild(createLeaf(key, '{}', 'object'));
      return;
    }
    const details = document.createElement('details');
    details.className = 'tree-branch';
    details.open = depth < 2;

    const summary = document.createElement('summary');
    const keyNode = document.createElement('span');
    keyNode.className = 'tree-key';
    keyNode.textContent = String(key);
    const badge = document.createElement('span');
    badge.className = 'badge object';
    badge.textContent = 'object';
    summary.append(keyNode, ' ', badge);
    details.appendChild(summary);

    const children = document.createElement('div');
    children.className = 'tree-children';
    entries.forEach(([childKey, childValue]) => {
      renderValue(children, childKey, childValue, depth + 1);
    });
    details.appendChild(children);
    container.appendChild(details);
    return;
  }

  container.appendChild(createLeaf(key, value, type));
}

function renderTree(sections) {
  els.tree.replaceChildren();

  if (!Array.isArray(sections) || !sections.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'Aucune section à afficher.';
    els.tree.appendChild(empty);
    return;
  }

  sections.forEach(section => {
    const details = document.createElement('details');
    details.className = 'tree-root';
    details.open = true;

    const summary = document.createElement('summary');
    const label = document.createElement('span');
    label.textContent = section.label || section.key;
    const key = document.createElement('code');
    key.textContent = section.key;
    const description = document.createElement('span');
    description.className = 'muted';
    description.textContent = section.description ? ` · ${section.description}` : '';
    summary.append(label, ' ', key, description);
    details.appendChild(summary);

    const children = document.createElement('div');
    children.className = 'tree-children';
    if (section.value === null || section.value === undefined) {
      children.appendChild(createLeaf(section.key, 'absent', 'null'));
    } else {
      renderValue(children, section.key, section.value, 0);
    }
    details.appendChild(children);
    els.tree.appendChild(details);
  });
}

function showSource(loaded) {
  if (!loaded?.sourceLabel && !loaded?.source) {
    els.sourceBadge.hidden = true;
    return;
  }
  const text = loaded.sourceLabel || loaded.source;
  els.sourceBadge.hidden = false;
  els.sourceBadge.textContent = text;
  els.sourceBadge.title = text;
}

function resetGraph() {
  if (state.cy) {
    state.cy.destroy();
    state.cy = null;
  }
  state.hiddenTypes.clear();
  if (state.fullscreen) {
    applyFullscreenUi(false);
    if (document.fullscreenElement && document.exitFullscreen) {
      document.exitFullscreen().catch(() => {});
    }
  }
  els.graph.replaceChildren();
  els.graphEmpty.hidden = false;
  els.legend.hidden = true;
  els.legend.replaceChildren();
  els.warnings.hidden = true;
  els.warnings.replaceChildren();
  els.nodeDetails.hidden = true;
  els.nodeDetailsBody.textContent = '';
  els.graphSummary.textContent = 'Aucun graphe converti.';
  updateButtons();
}

function colorFor(type) {
  return TYPE_COLORS[type] || '#78909c';
}

function labelForType(type) {
  return TYPE_LABELS[type] || type;
}

function applyTypeFilter() {
  if (!state.cy) {
    return;
  }
  const hidden = state.hiddenTypes;
  state.cy.batch(() => {
    state.cy.nodes().forEach(node => {
      if (hidden.has(node.data('type'))) {
        node.hide();
      } else {
        node.show();
      }
    });
    // Cytoscape ne masque pas les arêtes dont une extrémité est cachée :
    // on les cache explicitement pour éviter des liens qui pendent dans le vide.
    state.cy.edges().forEach(edge => {
      const hideEdge =
        hidden.has(edge.source().data('type')) || hidden.has(edge.target().data('type'));
      if (hideEdge) {
        edge.hide();
      } else {
        edge.show();
      }
    });
  });
}

function renderLegend(graph) {
  const byType = graph?.summary?.by_type || {};
  const entries = Object.entries(byType).sort(([a], [b]) => a.localeCompare(b));
  if (!entries.length) {
    els.legend.hidden = true;
    return;
  }

  els.legend.replaceChildren();
  entries.forEach(([type, count]) => {
    const item = document.createElement('label');
    item.className = 'legend-item';
    item.title = `Afficher ou masquer les nœuds « ${labelForType(type)} »`;

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = !state.hiddenTypes.has(type);
    checkbox.setAttribute('aria-label', `Afficher les nœuds ${labelForType(type)}`);
    item.classList.toggle('is-off', !checkbox.checked);

    checkbox.addEventListener('change', () => {
      if (checkbox.checked) {
        state.hiddenTypes.delete(type);
      } else {
        state.hiddenTypes.add(type);
      }
      item.classList.toggle('is-off', !checkbox.checked);
      applyTypeFilter();
    });

    const swatch = document.createElement('span');
    swatch.className = 'legend-swatch';
    swatch.style.backgroundColor = colorFor(type);

    const label = document.createElement('span');
    label.textContent = `${labelForType(type)} (${count})`;

    item.append(checkbox, swatch, label);
    els.legend.appendChild(item);
  });
  els.legend.hidden = false;
}

function showNodeDetails(data) {
  els.nodeDetails.hidden = false;
  els.nodeDetailsTitle.textContent = `${labelForType(data.type)} · ${data.id}`;
  els.nodeDetailsBody.textContent = JSON.stringify(
    {
      labels: data.labels,
      properties: data.properties,
    },
    null,
    2
  );
}

function hideNodeDetails() {
  els.nodeDetails.hidden = true;
  els.nodeDetailsBody.textContent = '';
}

function graphStyle() {
  return [
    {
      selector: 'node',
      style: {
        'background-color': 'data(color)',
        'label': 'data(label)',
        'color': '#24343d',
        'font-size': 10,
        'font-family': 'system-ui, sans-serif',
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 4,
        'text-wrap': 'wrap',
        'text-max-width': 130,
        'min-zoomed-font-size': 7,
        'width': 28,
        'height': 28,
        'border-width': 2,
        'border-color': '#ffffff',
      },
    },
    {
      selector: 'node[type = "PhysicalPerson"]',
      style: {
        'width': 58,
        'height': 58,
        'font-size': 12,
        'font-weight': 'bold',
        'border-width': 3,
        'border-color': '#173b4b',
      },
    },
    {
      selector: 'node[type = "Name"]',
      style: {
        'shape': 'round-rectangle',
        'width': 48,
        'height': 28,
      },
    },
    {
      selector: 'node[type = "Factoid"]',
      style: {
        'shape': 'round-rectangle',
        'width': 54,
        'height': 30,
      },
    },
    {
      selector: 'node[type = "FactoidType"], node[type = "Role"]',
      style: {
        'shape': 'hexagon',
        'width': 40,
        'height': 34,
      },
    },
    {
      selector: 'node[type = "FactoidTypeGroup"], node[type = "RoleGroup"], node[type = "DocumentTypeGroup"]',
      style: {
        'shape': 'round-rectangle',
        'width': 54,
        'height': 30,
        'font-weight': 'bold',
        'font-size': 11,
      },
    },
    {
      selector: 'node[type = "Document"]',
      style: {
        'shape': 'rectangle',
        'width': 54,
        'height': 34,
      },
    },
    {
      selector: 'node[type = "DocumentType"]',
      style: {
        'shape': 'tag',
        'width': 44,
        'height': 28,
      },
    },
    {
      selector: 'node[type = "Participate"]',
      style: {
        'shape': 'ellipse',
        'width': 36,
        'height': 26,
      },
    },
    {
      selector: 'node[type = "Instant"]',
      style: {
        'shape': 'diamond',
        'width': 34,
        'height': 34,
      },
    },
    {
      selector: 'node[type = "TimeInterval"]',
      style: {
        'shape': 'round-rectangle',
        'width': 52,
        'height': 28,
      },
    },
    {
      selector: 'node[type = "Place"]',
      style: {
        'shape': 'diamond',
        'width': 36,
        'height': 30,
      },
    },
    {
      selector: 'node[type = "Zone"]',
      style: {
        'shape': 'round-diamond',
        'width': 40,
        'height': 32,
      },
    },
    {
      selector: 'node[type = "MoralEntity"]',
      style: {
        'shape': 'hexagon',
        'width': 42,
        'height': 34,
      },
    },
    {
      selector: 'node[type = "Person"]',
      style: {
        'shape': 'round-rectangle',
        'width': 44,
        'height': 28,
      },
    },
    {
      selector: 'edge',
      style: {
        'width': 1.4,
        'line-color': '#a9b8c0',
        'target-arrow-color': '#a9b8c0',
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.8,
        'curve-style': 'bezier',
        'label': 'data(label)',
        'color': '#5c6f79',
        'font-size': 8,
        'font-family': 'system-ui, sans-serif',
        'text-rotation': 'autorotate',
        'text-background-color': '#fbfdfe',
        'text-background-opacity': 0.88,
        'text-background-padding': '2px',
        'text-wrap': 'wrap',
        'text-max-width': 110,
        'min-zoomed-font-size': 7,
      },
    },
    {
      selector: 'edge[type = "Main_name"], edge[type = "Named"]',
      style: {
        'line-color': '#7f96cf',
        'target-arrow-color': '#7f96cf',
      },
    },
    {
      selector: 'edge[type = "HasType"]',
      style: {
        'line-style': 'dashed',
        'line-color': '#b7a58d',
        'target-arrow-color': '#b7a58d',
      },
    },
    {
      selector: 'edge[type = "OccuredAt"]',
      style: {
        'line-color': '#5b9d63',
        'target-arrow-color': '#5b9d63',
      },
    },
    {
      selector: 'edge[type = "HAS_PARTICIPATION"], edge[type = "PARTICIPATES_IN"]',
      style: {
        'line-color': '#7b8a94',
        'target-arrow-color': '#7b8a94',
      },
    },
    {
      selector: 'edge[type = "WITH_ROLE"]',
      style: {
        'line-style': 'dashed',
        'line-color': '#6f8f99',
        'target-arrow-color': '#6f8f99',
      },
    },
    {
      selector: 'edge[type = "WITH_RANK"]',
      style: {
        'line-style': 'dashed',
        'line-color': '#8a6f5a',
        'target-arrow-color': '#8a6f5a',
      },
    },
    {
      selector: 'edge[type = "LinkedTo"], edge[type = "AttachedTo"]',
      style: {
        'line-style': 'dashed',
        'line-color': '#2f8f83',
        'target-arrow-color': '#2f8f83',
      },
    },
    {
      selector: 'edge[type = "TookPlaceAt"], edge[type = "TookPlaceIn"], edge[type = "isLocated"], edge[type = "locatedIn"]',
      style: {
        'line-color': '#4f9d69',
        'target-arrow-color': '#4f9d69',
      },
    },
    {
      selector: 'edge[type = "hasRoleIn"], edge[type = "hasFunctionIn"]',
      style: {
        'line-color': '#9a6fb0',
        'target-arrow-color': '#9a6fb0',
      },
    },
    {
      selector: 'edge[type = "ReferTo"]',
      style: {
        'line-style': 'dashed',
        'line-color': '#8a9aa3',
        'target-arrow-color': '#8a9aa3',
      },
    },
    {
      selector: 'node:selected',
      style: {
        'border-width': 4,
        'border-color': '#b35c1e',
      },
    },
  ];
}

function renderGraph(graph) {
  if (state.cy) {
    state.cy.destroy();
    state.cy = null;
  }
  els.graph.replaceChildren();
  hideNodeDetails();

  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length === 0) {
    els.graphEmpty.hidden = false;
    els.graphEmpty.textContent = 'Le graphe est vide.';
    els.graphSummary.textContent = 'Aucun nœud généré.';
    els.legend.hidden = true;
    updateButtons();
    return;
  }

  if (typeof window.cytoscape !== 'function') {
    setStatus('Cytoscape n\'a pas pu être chargé. Vérifie le fichier /vendor/cytoscape.min.js.', 'danger');
    return;
  }

  const elements = [
    ...graph.nodes.map(node => ({
      data: {
        ...node.data,
        color: colorFor(node.data.type),
      },
    })),
    ...graph.edges,
  ];

  state.cy = window.cytoscape({
    container: els.graph,
    elements,
    // Réglages de performance du viewport : le rendu HiDPI est plafonné à 1.5
    // (le canvas est sinon 4× plus gros sur un écran Retina) et les arêtes sont
    // masquées pendant le déplacement, puis restaurées au relâchement.
    wheelSensitivity: 2,
    minZoom: 0.05,
    maxZoom: 5,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 1.5),
    hideEdgesOnViewport: true,
    textureOnViewport: true,
    style: graphStyle(),
    layout: COSE_LAYOUT,
  });

  state.cy.on('tap', 'node', event => {
    showNodeDetails(event.target.data());
  });
  state.cy.on('tap', event => {
    if (event.target === state.cy) {
      hideNodeDetails();
    }
  });

  // Un nouveau rendu peut conserver les filtres d'un graphe précédent.
  applyTypeFilter();

  els.graphEmpty.hidden = true;
  els.graphSummary.textContent = `${graph.summary?.nodes ?? graph.nodes.length} nœuds · ${graph.summary?.edges ?? graph.edges.length} relations · fiche ${graph.reference}`;
  renderLegend(graph);
  updateButtons();
}

function renderWarnings(warnings, label = 'Avertissements') {
  if (!Array.isArray(warnings) || !warnings.length) {
    els.warnings.hidden = true;
    els.warnings.replaceChildren();
    return;
  }

  const title = document.createElement('strong');
  title.textContent = `${label} (${warnings.length})`;
  const list = document.createElement('ul');
  warnings.forEach(warning => {
    const item = document.createElement('li');
    const code = document.createElement('code');
    code.textContent = warning.code || 'warning';
    item.append(code, ' ', warning.message || '');
    list.appendChild(item);
  });
  els.warnings.replaceChildren(title, list);
  els.warnings.hidden = false;
}

function updateUrl(reference) {
  const url = new URL(window.location.href);
  if (reference) {
    url.searchParams.set('reference', reference);
  } else {
    url.searchParams.delete('reference');
  }
  window.history.replaceState(null, '', url.toString());
}

async function loadFiche(reference) {
  if (state.busy) {
    return;
  }
  const value = String(reference ?? '').trim();
  if (!value) {
    setStatus('Saisis une référence de fiche.', 'danger');
    els.input.focus();
    return;
  }

  state.loaded = null;
  state.graph = null;
  resetGraph();
  setBusy(true, `Chargement de la fiche ${value}…`);

  try {
    const data = await api(`api/references/${encodeURIComponent(value)}`);
    state.loaded = data;
    state.reference = data.reference;
    els.input.value = data.reference;
    renderTree(data.sections);
    showSource(data);
    renderWarnings(data.warnings, 'Chargement');
    updateUrl(data.reference);
    setStatus(`Fiche ${data.reference} chargée. Clique sur « Convertir en graphe ».`, 'success');
  } catch (error) {
    els.tree.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = error.message;
    els.tree.appendChild(empty);
    els.sourceBadge.hidden = true;
    setStatus(error.message, 'danger');
  } finally {
    setBusy(false);
  }
}

async function convert() {
  if (state.busy || !state.loaded) {
    return;
  }

  setBusy(true, `Conversion de la fiche ${state.reference}…`);

  try {
    const data = await api('api/convert', {
      method: 'POST',
      body: JSON.stringify({ reference: state.reference }),
    });
    state.graph = data.graph;
    renderGraph(data.graph);
    showSource(data);
    renderWarnings(data.warnings, 'Conversion');
    setStatus(
      `Graphe généré : ${data.graph.summary.nodes} nœuds et ${data.graph.summary.edges} relations.`,
      'success'
    );
  } catch (error) {
    resetGraph();
    setStatus(error.message, 'danger');
  } finally {
    setBusy(false);
  }
}

els.form.addEventListener('submit', event => {
  event.preventDefault();
  loadFiche(els.input.value);
});

els.convertButton.addEventListener('click', convert);

els.expandAll.addEventListener('click', () => {
  els.tree.querySelectorAll('details').forEach(details => {
    details.open = true;
  });
});

els.collapseAll.addEventListener('click', () => {
  els.tree.querySelectorAll('details').forEach(details => {
    details.open = false;
  });
});

els.fitButton.addEventListener('click', () => {
  fitGraph();
});

els.relayoutButton.addEventListener('click', () => {
  if (state.cy) {
    state.cy.layout(COSE_LAYOUT).run();
  }
});

els.fullscreenButton.addEventListener('click', () => {
  toggleFullscreen();
});

// Sortie du plein écran natif via Échap ou via le navigateur.
document.addEventListener('fullscreenchange', () => {
  if (document.fullscreenElement) {
    // Les dimensions définitives ne sont connues qu'une fois le plein écran
    // effectif : on réajuste le rendu à ce moment-là.
    window.requestAnimationFrame(refreshGraphSize);
    return;
  }
  if (state.fullscreen) {
    applyFullscreenUi(false);
  }
});

// Sortie au clavier : le navigateur gère Échap pour le plein écran natif, mais
// on sécurise aussi le cas du repli CSS.
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && state.fullscreen) {
    toggleFullscreen();
  }
});

els.nodeDetailsClose.addEventListener('click', hideNodeDetails);

window.addEventListener('resize', () => {
  if (state.cy) {
    state.cy.resize();
  }
});

document.querySelectorAll('.example').forEach(button => {
  button.addEventListener('click', () => {
    els.input.value = button.dataset.reference || '';
    loadFiche(els.input.value);
  });
});

const initialReference = new URL(window.location.href).searchParams.get('reference');
if (initialReference) {
  els.input.value = initialReference;
  loadFiche(initialReference);
}

updateButtons();
