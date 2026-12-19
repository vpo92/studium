import cytoscape, { type Core, type ElementDefinition } from 'cytoscape';
import type { MetamodelDocument } from '../../shared/types.ts';
import type {
  MigrationDiagnostic,
  MigrationGraph,
  MigrationResponse,
  MigrationUnmappedField,
} from '../../shared/migration.ts';
import { api, ApiError } from './api-client.ts';
import { migrationHash } from './routing.ts';

type Child = Node | string | null | undefined | false;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') el.className = String(value);
    else if (key === 'style') el.setAttribute('style', String(value));
    else if (key === 'text') el.textContent = String(value);
    else if (key.startsWith('on') && typeof value === 'function') {
      el.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
    } else if (key === 'hidden') {
      if (value) el.hidden = true;
    } else if (key in el && !key.startsWith('data-') && !key.startsWith('aria-')) {
      (el as unknown as Record<string, unknown>)[key] = value;
    } else {
      el.setAttribute(key, value === true ? '' : String(value));
    }
  }
  for (const child of children) {
    if (child === null || child === undefined || child === false) continue;
    el.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return el;
}

const FALLBACK_PALETTE = [
  '#2d5f82',
  '#d79232',
  '#7b8a94',
  '#2f8f83',
  '#9a6fb0',
  '#6e7fc7',
  '#b47a9e',
  '#4f9d69',
  '#b7a58d',
  '#6f8f99',
];

const FALLBACK_NODE_LABELS: Record<string, string> = {
  Physical_person: 'Personne',
  Name: 'Nom',
  Factoid: 'Fait',
  FactoidType: 'Type de fait',
  Role: 'Rôle',
  Rank: 'Grade',
  Place: 'Lieu',
  Zone: 'Zone',
  Domain: 'Domaine',
  Moral_entity: 'Institution',
  Person: 'Personne citée',
  Document: 'Document',
  DocumentType: 'Type de document',
  Edition: 'Édition',
  Exemplaire: 'Exemplaire',
  Incipit: 'Incipit',
  Instant: 'Date',
  TimeInterval: 'Intervalle',
  Time: 'Temps',
};

function cssVar(name: string, fallback: string): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}

function escapePointerSegment(value: string): string {
  return value.replace(/~/g, '~0').replace(/\//g, '~1');
}

function pointerFromSegments(segments: string[]): string {
  return segments.length ? `/${segments.map(escapePointerSegment).join('/')}` : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function valueType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function nodeColor(type: string, metamodel: MetamodelDocument | null): string {
  const fromModel = metamodel?.nodeTypes.find((item) => item.id === type)?.color;
  if (fromModel) return fromModel;
  let hash = 0;
  for (const char of type) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
}

function nodeTypeLabel(type: string, metamodel: MetamodelDocument | null): string {
  return metamodel?.nodeTypes.find((item) => item.id === type)?.label ?? FALLBACK_NODE_LABELS[type] ?? type;
}

function graphStyles(metamodel: MetamodelDocument | null) {
  const text = cssVar('--text', '#172033');
  const surface = cssVar('--surface', '#ffffff');
  const edge = cssVar('--edge', '#94a3b8');
  const edgeLabel = cssVar('--edge-label', '#475569');
  return [
    {
      selector: 'node',
      style: {
        'background-color': (ele: { data: (key: string) => unknown }) =>
          nodeColor(String(ele.data('type')), metamodel),
        label: 'data(label)',
        color: text,
        'font-size': 11,
        'text-valign': 'bottom',
        'text-halign': 'center',
        'text-margin-y': 5,
        'text-wrap': 'wrap',
        'text-max-width': 150,
        width: 'label',
        height: 'label',
        padding: '10px',
        shape: 'round-rectangle',
        'border-width': 1,
        'border-color': cssVar('--border', '#d9e1ec'),
        'overlay-opacity': 0,
      },
    },
    {
      selector: 'edge',
      style: {
        width: 1.2,
        'line-color': edge,
        'target-arrow-color': edge,
        'target-arrow-shape': 'triangle',
        'arrow-scale': 0.7,
        'curve-style': 'bezier',
        label: 'data(type)',
        'font-size': 8,
        color: edgeLabel,
        'text-rotation': 'autorotate',
        'text-background-color': surface,
        'text-background-opacity': 0.85,
        'text-background-padding': '2px',
        'overlay-opacity': 0,
      },
    },
    {
      selector: '.dimmed',
      style: { opacity: 0.2 },
    },
    {
      selector: '.highlighted',
      style: {
        'border-width': 3,
        'border-color': cssVar('--primary', '#2563eb'),
        'line-color': cssVar('--primary', '#2563eb'),
        'target-arrow-color': cssVar('--primary', '#2563eb'),
      },
    },
  ];
}

function metaLabel(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}

export function renderMigrationView(initialReference?: string): HTMLElement {
  const container = h('section', { class: 'view migration-view' });
  const form = h('form', { class: 'migration-form', autocomplete: 'off' });
  const refInput = h('input', {
    type: 'text',
    name: 'reference',
    id: 'migration-reference',
    required: true,
    maxlength: 64,
    pattern: '[A-Za-z0-9][A-Za-z0-9._\\-]{0,63}',
    placeholder: 'ex. 23693',
    value: initialReference ?? '',
    'aria-describedby': 'migration-reference-help',
  });
  const submitButton = h('button', { class: 'btn primary', type: 'submit' }, 'Visualiser la migration');
  const status = h('div', { class: 'migration-status', role: 'status', 'aria-live': 'polite' });
  form.append(
    h('label', { class: 'field migration-ref-field' },
      h('span', { class: 'field-label', text: 'Référence de la fiche' }),
      h('div', { class: 'migration-ref-row' }, refInput, submitButton)
    ),
    h('p', { id: 'migration-reference-help', class: 'field-hint', text: 'Référence Studium récupérée via l’API racine (ex. 23693).' }),
    status
  );

  const toolbarMeta = h('div', { class: 'migration-meta muted' });
  const content = h('div', { class: 'migration-panels' });
  const treePanel = h('section', { class: 'panel migration-panel tree-panel' });
  const treeHeader = h('div', { class: 'panel-header' });
  const treeTitle = h('div', {},
    h('h2', { text: 'Fiche source' }),
    h('p', { class: 'muted', text: 'JSON récupéré via l’API Studium' })
  );
  const treeControls = h('div', { class: 'panel-actions' });
  const searchInput = h('input', {
    type: 'search',
    class: 'tree-search',
    placeholder: 'Filtrer clé/valeur…',
    'aria-label': 'Filtrer la fiche source',
  });
  const rawLabel = h('label', { class: 'check-inline tree-raw-toggle' });
  const rawCheckbox = h('input', { type: 'checkbox' });
  rawLabel.append(rawCheckbox, h('span', { text: 'raw' }));
  treeControls.append(searchInput, rawLabel);
  treeHeader.append(treeTitle, treeControls);
  const tree = h('div', { class: 'tree migration-tree', id: 'migration-tree' });
  treePanel.append(treeHeader, tree);

  const graphPanel = h('section', { class: 'panel migration-panel graph-panel' });
  const graphHeader = h('div', { class: 'panel-header' });
  const graphSummary = h('p', { class: 'muted', text: 'Aucun graphe converti.' });
  graphHeader.append(h('div', {}, h('h2', { text: 'Graphe DAPHNE' }), graphSummary));
  const graphActions = h('div', { class: 'panel-actions' });
  const zoomInButton = h('button', { class: 'btn small', type: 'button', disabled: true, title: 'Zoom avant' }, '+');
  const zoomOutButton = h('button', { class: 'btn small', type: 'button', disabled: true, title: 'Zoom arrière' }, '−');
  const fitButton = h('button', { class: 'btn small', type: 'button', disabled: true }, 'Ajuster');
  const relayoutButton = h('button', { class: 'btn small', type: 'button', disabled: true }, 'Disposition');
  const fullscreenButton = h('button', { class: 'btn small', type: 'button', disabled: true }, 'Plein écran');
  const exportJsonButton = h('button', { class: 'btn small ghost', type: 'button', disabled: true }, 'JSON');
  const exportPngButton = h('button', { class: 'btn small ghost', type: 'button', disabled: true }, 'PNG');
  graphActions.append(zoomOutButton, zoomInButton, fitButton, relayoutButton, fullscreenButton, exportJsonButton, exportPngButton);
  graphHeader.append(graphActions);
  const graphWrap = h('div', { class: 'migration-graph-wrap' });
  const graphContainer = h('div', { class: 'migration-graph', id: 'migration-graph', 'aria-label': 'Graphe DAPHNE' });
  const graphEmpty = h('div', { class: 'empty-state migration-graph-empty' }, 'Saisis une référence pour afficher le graphe DAPHNE.');
  graphWrap.append(graphContainer, graphEmpty);
  const legend = h('div', { class: 'migration-legend', hidden: true });
  graphPanel.append(graphHeader, graphWrap, legend);

  const sidePanel = h('aside', { class: 'migration-panel migration-side' });
  const sideTabs = h('div', { class: 'migration-tabs', role: 'tablist' });
  const detailsTab = h('button', { class: 'tab-btn active', type: 'button', role: 'tab', 'aria-selected': 'true' }, 'Détails');
  const warningsTab = h('button', { class: 'tab-btn', type: 'button', role: 'tab', 'aria-selected': 'false' }, 'Avertissements (0)');
  const unmappedTab = h('button', { class: 'tab-btn', type: 'button', role: 'tab', 'aria-selected': 'false' }, 'Non mappés (0)');
  sideTabs.append(detailsTab, warningsTab, unmappedTab);
  const detailsPane = h('div', { class: 'migration-side-pane' });
  const warningsPane = h('div', { class: 'migration-side-pane', hidden: true });
  const unmappedPane = h('div', { class: 'migration-side-pane', hidden: true });
  detailsPane.append(h('p', { class: 'muted', text: 'Clique un nœud ou une relation du graphe pour voir ses propriétés et sa traçabilité.' }));
  sidePanel.append(sideTabs, detailsPane, warningsPane, unmappedPane);

  const metaBar = h('div', { class: 'migration-meta-bar' });
  content.append(treePanel, graphPanel, sidePanel);
  container.append(
    h('div', { class: 'migration-header' },
      h('div', {}, h('h1', { text: 'Migration d’une fiche Studium vers DAPHNE' }), h('p', { class: 'muted', text: 'Sections reference, identity, origin et curriculum — lecture seule.' })),
      form
    ),
    toolbarMeta,
    status,
    content,
    metaBar
  );

  let currentResponse: MigrationResponse | null = null;
  let currentMetamodel: MetamodelDocument | null = null;
  let cy: Core | null = null;
  let currentGraph: MigrationGraph | null = null;
  let selectedPath: string | null = null;
  let loadToken = 0;
  let fullscreen = false;

  function setStatus(message: string, level: 'info' | 'danger' | 'success' = 'info'): void {
    status.replaceChildren();
    if (!message) {
      status.hidden = true;
      status.className = 'migration-status';
      return;
    }
    status.hidden = false;
    status.className = `migration-status ${level}`;
    status.append(h('span', { text: message }));
  }

  function showTab(tab: 'details' | 'warnings' | 'unmapped'): void {
    const map = [
      ['details', detailsTab, detailsPane],
      ['warnings', warningsTab, warningsPane],
      ['unmapped', unmappedTab, unmappedPane],
    ] as const;
    for (const [key, button, pane] of map) {
      const active = key === tab;
      button.classList.toggle('active', active);
      button.setAttribute('aria-selected', String(active));
      pane.hidden = !active;
    }
  }
  detailsTab.addEventListener('click', () => showTab('details'));
  warningsTab.addEventListener('click', () => showTab('warnings'));
  unmappedTab.addEventListener('click', () => showTab('unmapped'));

  function toggleFullscreen(): void {
    fullscreen = !fullscreen;
    container.classList.toggle('is-fullscreen', fullscreen);
    fullscreenButton.textContent = fullscreen ? 'Quitter le plein écran' : 'Plein écran';
    if (cy) cy.resize();
    requestAnimationFrame(() => {
      if (cy) cy.fit(cy.elements(':visible'), 40);
    });
  }
  fullscreenButton.addEventListener('click', toggleFullscreen);
  const onKeyDown = (event: KeyboardEvent) => {
    if (!container.isConnected) {
      document.removeEventListener('keydown', onKeyDown);
      return;
    }
    if (event.key === 'Escape' && fullscreen) toggleFullscreen();
  };
  document.addEventListener('keydown', onKeyDown);

  function sourcePathsForElement(data: { sourcePaths?: string[] }): string[] {
    return Array.isArray(data.sourcePaths) ? data.sourcePaths : [];
  }

  function pathMatches(sourcePaths: string[], target: string): boolean {
    return sourcePaths.some((path) => path === target || path.startsWith(`${target}/`));
  }

  function highlightGraphForPath(path: string | null): void {
    if (!cy) return;
    cy.elements().removeClass('highlighted dimmed');
    if (!path) return;
    const matched = cy.elements().filter((ele) => pathMatches(sourcePathsForElement(ele.data()), path));
    if (matched.length === 0) return;
    cy.elements().addClass('dimmed');
    matched.removeClass('dimmed').addClass('highlighted');
  }

  function focusTreePath(path: string): void {
    selectedPath = path;
    const nodes = tree.querySelectorAll<HTMLElement>('[data-path]');
    for (const node of nodes) node.classList.toggle('selected', node.dataset.path === path);
    const target = [...nodes].find((node) => node.dataset.path === path);
    if (target) {
      let parent = target.parentElement;
      while (parent && parent !== tree) {
        if (parent.tagName === 'DETAILS') (parent as HTMLDetailsElement).open = true;
        parent = parent.parentElement;
      }
      target.scrollIntoView({ block: 'nearest' });
    }
    highlightGraphForPath(path);
  }

  function renderTree(filterText = ''): void {
    tree.replaceChildren();
    if (!currentResponse) {
      tree.append(h('div', { class: 'empty-state' }, 'Charge une fiche pour afficher son JSON.'));
      return;
    }
    const filter = filterText.trim().toLocaleLowerCase('fr');
    const fiche = currentResponse.source.fiche;
    const renderNode = (
      key: string,
      value: unknown,
      segments: string[],
      depth: number
    ): HTMLElement | null => {
      if (!rawCheckbox.checked && key === 'raw' && segments.length === 1) return null;
      const path = pointerFromSegments(segments);
      const type = valueType(value);
      const selfText = `${key} ${path} ${type === 'string' || type === 'number' || type === 'boolean' ? String(value) : ''}`.toLocaleLowerCase('fr');
      const selfMatches = !filter || selfText.includes(filter);
      if (type === 'array' || type === 'object') {
        const entries = type === 'array'
          ? (value as unknown[]).map((item, index) => [String(index), item] as const)
          : Object.entries(value as Record<string, unknown>);
        if (entries.length === 0) {
          if (!selfMatches) return null;
          const leaf = h('div', { class: 'tree-leaf empty', 'data-path': path },
            h('span', { class: 'tree-key', text: key }),
            h('span', { class: 'tree-value', text: type === 'array' ? '[]' : '{}' })
          );
          leaf.addEventListener('click', () => focusTreePath(path));
          return leaf;
        }
        const children: HTMLElement[] = [];
        for (const [childKey, childValue] of entries) {
          const child = renderNode(childKey, childValue, [...segments, childKey], depth + 1);
          if (child) children.push(child);
        }
        if (children.length === 0 && !selfMatches) return null;
        const details = h('details', { class: 'tree-branch', open: Boolean(filter) || depth < 2 });
        const summary = h('summary', { 'data-path': path },
          h('span', { class: 'tree-key', text: key }),
          h('span', { class: 'badge', text: type === 'array' ? `[${entries.length}]` : `{${entries.length}}` })
        );
        summary.addEventListener('click', () => {
          selectedPath = path;
          tree.querySelectorAll<HTMLElement>('[data-path]').forEach((node) =>
            node.classList.toggle('selected', node.dataset.path === path)
          );
          highlightGraphForPath(path);
        });
        details.append(summary);
        const childWrap = h('div', { class: 'tree-children' });
        if (selfMatches && filter) {
          for (const [childKey, childValue] of entries) {
            const full = renderNode(childKey, childValue, [...segments, childKey], depth + 1);
            if (full) childWrap.append(full);
          }
        } else {
          for (const child of children) childWrap.append(child);
        }
        details.append(childWrap);
        return details;
      }
      if (!selfMatches) return null;
      const display = type === 'string' ? (value === '' ? '""' : String(value)) : metaLabel(value);
      const leaf = h('button', { class: 'tree-leaf', type: 'button', 'data-path': path, title: path },
        h('span', { class: 'tree-key', text: key }),
        h('span', { class: `tree-value ${type}`, text: display }),
        h('span', { class: 'badge', text: type })
      );
      leaf.addEventListener('click', () => focusTreePath(path));
      return leaf;
    };
    const rendered: HTMLElement[] = [];
    for (const [key, value] of Object.entries(fiche)) {
      const node = renderNode(key, value, [key], 0);
      if (node) rendered.push(node);
    }
    if (rendered.length === 0) {
      tree.append(h('div', { class: 'empty-state' }, 'Aucun champ ne correspond au filtre.'));
    } else {
      tree.append(...rendered);
    }
  }

  function renderDiagnostics(): void {
    warningsPane.replaceChildren();
    unmappedPane.replaceChildren();
    if (!currentResponse) {
      warningsTab.textContent = 'Avertissements (0)';
      unmappedTab.textContent = 'Non mappés (0)';
      return;
    }
    const warnings: MigrationDiagnostic[] = currentResponse.diagnostics.warnings;
    const unmapped: MigrationUnmappedField[] = currentResponse.diagnostics.unmapped;
    warningsTab.textContent = `Avertissements (${warnings.length})`;
    unmappedTab.textContent = `Non mappés (${unmapped.length})`;
    if (warnings.length === 0) {
      warningsPane.append(h('p', { class: 'muted', text: 'Aucun avertissement.' }));
    } else {
      for (const warning of warnings) {
        const item = h('div', { class: 'diag-item warning' },
          h('div', { class: 'diag-head' },
            h('code', { text: warning.code }),
            warning.sourcePath
              ? h('button', { class: 'link-btn', type: 'button', onClick: () => focusTreePath(warning.sourcePath!) }, warning.sourcePath)
              : null
          ),
          h('p', { text: warning.message })
        );
        warningsPane.append(item);
      }
    }
    if (unmapped.length === 0) {
      unmappedPane.append(h('p', { class: 'muted', text: 'Aucun champ non mappé.' }));
    } else {
      for (const item of unmapped) {
        unmappedPane.append(
          h('div', { class: 'diag-item' },
            h('div', { class: 'diag-head' },
              h('button', { class: 'link-btn', type: 'button', onClick: () => focusTreePath(item.sourcePath) }, item.sourcePath),
              h('span', { class: 'badge', text: item.reason })
            )
          )
        );
      }
    }
  }

  function renderDetails(data: Record<string, unknown> | null): void {
    detailsPane.replaceChildren();
    if (!data) {
      detailsPane.append(h('p', { class: 'muted', text: 'Clique un nœud ou une relation du graphe pour voir ses propriétés et sa traçabilité.' }));
      return;
    }
    showTab('details');
    detailsPane.append(
      h('div', { class: 'details-header' },
        h('span', { class: 'badge primary', text: String(data.type ?? '') }),
        h('h3', { text: String(data.label ?? data.id ?? '') })
      ),
      h('p', { class: 'muted mono', text: String(data.id ?? '') })
    );
    if (isRecord(data.properties) && Object.keys(data.properties).length > 0) {
      detailsPane.append(h('h4', { text: 'Propriétés' }));
      detailsPane.append(h('pre', { class: 'details-json', text: JSON.stringify(data.properties, null, 2) }));
    }
    const sourcePaths = asStringArray(data.sourcePaths);
    detailsPane.append(h('h4', { text: 'Traçabilité source' }));
    if (sourcePaths.length === 0) {
      detailsPane.append(h('p', { class: 'muted', text: 'Aucun chemin source associé.' }));
    } else {
      const list = h('div', { class: 'source-path-list' });
      for (const path of sourcePaths) {
        list.append(
          h('button', { class: 'link-btn mono', type: 'button', onClick: () => focusTreePath(path) }, path)
        );
      }
      detailsPane.append(list);
    }
  }

  function asStringArray(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  }

  function renderLegend(): void {
    legend.replaceChildren();
    if (!currentResponse || !cy) {
      legend.hidden = true;
      return;
    }
    const byType = currentResponse.graph.summary.nodesByType;
    const types = Object.keys(byType).sort((a, b) => nodeTypeLabel(a, currentMetamodel).localeCompare(nodeTypeLabel(b, currentMetamodel), 'fr'));
    if (types.length === 0) {
      legend.hidden = true;
      return;
    }
    legend.hidden = false;
    legend.append(h('span', { class: 'legend-title', text: 'Types :' }));
    for (const type of types) {
      const checkbox = h('input', { type: 'checkbox', checked: true });
      checkbox.addEventListener('change', () => applyTypeVisibility());
      const item = h('label', { class: 'legend-item', 'data-type': type },
        checkbox,
        h('span', { class: 'legend-swatch', style: `background:${nodeColor(type, currentMetamodel)}` }),
        h('span', { text: `${nodeTypeLabel(type, currentMetamodel)} (${byType[type]})` })
      );
      legend.append(item);
    }
  }

  function applyTypeVisibility(): void {
    if (!cy) return;
    const hidden = new Set<string>();
    legend.querySelectorAll<HTMLElement>('.legend-item').forEach((item) => {
      const checkbox = item.querySelector<HTMLInputElement>('input[type="checkbox"]');
      if (checkbox && !checkbox.checked) hidden.add(item.dataset.type ?? '');
    });
    cy.nodes().forEach((node) => {
      if (hidden.has(String(node.data('type')))) node.style('display', 'none');
      else node.style('display', 'element');
    });
    cy.edges().forEach((edge) => {
      const sourceType = String(edge.source().data('type'));
      const targetType = String(edge.target().data('type'));
      edge.style('display', hidden.has(sourceType) || hidden.has(targetType) ? 'none' : 'element');
    });
  }

  function applyGraphTheme(): void {
    if (!cy) return;
    cy.style(graphStyles(currentMetamodel) as never);
    if (graphContainer) {
      graphContainer.style.background = cssVar('--surface-2', '#eef2f8');
    }
  }

  function destroyGraph(): void {
    if (cy) {
      cy.destroy();
      cy = null;
    }
  }

  function renderGraph(): void {
    destroyGraph();
    if (!currentResponse || !currentGraph) {
      graphEmpty.hidden = false;
      graphEmpty.textContent = 'Saisis une référence pour afficher le graphe DAPHNE.';
      graphSummary.textContent = 'Aucun graphe converti.';
      legend.hidden = true;
      [zoomInButton, zoomOutButton, fitButton, relayoutButton, fullscreenButton, exportJsonButton, exportPngButton].forEach((button) => {
        button.disabled = true;
      });
      return;
    }
    const graph = currentGraph;
    if (graph.nodes.length === 0) {
      graphEmpty.hidden = false;
      graphEmpty.textContent = 'La conversion ne produit aucun nœud pour cette fiche.';
      graphSummary.textContent = '0 nœud · 0 relation';
      legend.hidden = true;
      return;
    }
    graphEmpty.hidden = true;
    graphSummary.textContent = `${graph.summary.nodeCount} nœud(s) · ${graph.summary.edgeCount} relation(s)`;
    const elements: ElementDefinition[] = [
      ...graph.nodes.map((node) => ({
        group: 'nodes' as const,
        data: {
          id: node.data.id,
          label: node.data.label,
          type: node.data.type,
          properties: node.data.properties,
          sourcePaths: node.data.sourcePaths,
        },
      })),
      ...graph.edges.map((edge) => ({
        group: 'edges' as const,
        data: {
          id: edge.data.id,
          source: edge.data.source,
          target: edge.data.target,
          label: edge.data.label,
          type: edge.data.type,
          properties: edge.data.properties,
          sourcePaths: edge.data.sourcePaths,
        },
      })),
    ];
    cy = cytoscape({
      container: graphContainer,
      elements,
      style: graphStyles(currentMetamodel) as never,
      layout: { name: 'cose', animate: false, fit: true, padding: 36, nodeRepulsion: 350000, idealEdgeLength: 110, numIter: 800 },
      minZoom: 0.15,
      maxZoom: 3,
      wheelSensitivity: 0.2,
    });
    graphContainer.style.background = cssVar('--surface-2', '#eef2f8');
    cy.on('tap', 'node, edge', (event) => {
      const data = event.target.data() as Record<string, unknown>;
      renderDetails(data);
      const paths = asStringArray(data.sourcePaths);
      if (paths[0]) focusTreePath(paths[0]);
    });
    cy.on('tap', (event) => {
      if (event.target === cy) {
        cy?.elements().removeClass('highlighted dimmed');
        renderDetails(null);
      }
    });
    [zoomInButton, zoomOutButton, fitButton, relayoutButton, fullscreenButton, exportJsonButton, exportPngButton].forEach((button) => {
      button.disabled = false;
    });
    renderLegend();
  }

  zoomInButton.addEventListener('click', () => {
    if (cy) cy.zoom({ level: Math.min(cy.maxZoom(), cy.zoom() * 1.25), renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  });
  zoomOutButton.addEventListener('click', () => {
    if (cy) cy.zoom({ level: Math.max(cy.minZoom(), cy.zoom() / 1.25), renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  });
  fitButton.addEventListener('click', () => {
    if (cy) cy.fit(cy.elements(':visible'), 40);
  });
  relayoutButton.addEventListener('click', () => {
    if (!cy) return;
    cy.layout({ name: 'cose', animate: false, fit: true, padding: 36, nodeRepulsion: 350000, idealEdgeLength: 110, numIter: 800 }).run();
  });
  exportJsonButton.addEventListener('click', () => {
    if (!currentResponse) return;
    const blob = new Blob([`${JSON.stringify(currentResponse, null, 2)}\n`], { type: 'application/json' });
    downloadBlob(blob, `migration-${currentResponse.source.reference}.json`);
  });
  exportPngButton.addEventListener('click', () => {
    if (!cy || !currentResponse) return;
    try {
      const png = cy.png({ output: 'blob', full: true, scale: 2, bg: cssVar('--surface', '#ffffff') });
      if (png instanceof Blob) downloadBlob(png, `migration-${currentResponse.source.reference}.png`);
    } catch {
      setStatus('Export PNG impossible dans ce navigateur.', 'danger');
    }
  });

  function downloadBlob(blob: Blob, filename: string): void {
    const url = URL.createObjectURL(blob);
    const link = h('a', { href: url, download: filename });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  rawCheckbox.addEventListener('change', () => renderTree(searchInput.value));
  searchInput.addEventListener('input', () => renderTree(searchInput.value));

  async function loadReference(reference: string): Promise<void> {
    const token = ++loadToken;
    const trimmed = reference.trim();
    if (!trimmed) {
      setStatus('Saisis une référence de fiche.', 'danger');
      refInput.focus();
      return;
    }
    setStatus('Chargement de la fiche et conversion…', 'info');
    submitButton.disabled = true;
    try {
      const response = await api.getMigration(trimmed, 'daphne');
      if (token !== loadToken) return;
      currentResponse = response;
      currentGraph = response.graph;
      let metamodel: MetamodelDocument | null = null;
      try {
        metamodel = await api.getMetamodel(response.metamodel.id);
      } catch {
        metamodel = null;
      }
      if (token !== loadToken) return;
      currentMetamodel = metamodel;
      selectedPath = null;
      refInput.value = response.source.reference || trimmed;
      status.hidden = true;
      toolbarMeta.textContent = `Référence ${response.source.reference} · ${response.metamodel.name} rév. ${response.metamodel.revision} · ${response.meta.durationMs} ms · ${response.meta.inputsHash.slice(0, 22)}…`;
      metaBar.textContent = '';
      metaBar.append(
        h('span', { text: `API Studium → ${response.metamodel.id}` }),
        h('span', { text: `Fiche ${response.source.reference}` }),
        h('span', { text: `Rév. méta-modèle ${response.metamodel.revision}` }),
        h('span', { text: `Référentiels : ${Object.entries(response.meta.referenceListRevisions).map(([id, rev]) => `${id} r${rev}`).join(', ') || '—'}` }),
        h('code', { text: response.meta.inputsHash })
      );
      renderTree(searchInput.value);
      renderDiagnostics();
      renderDetails(null);
      renderGraph();
    } catch (error) {
      if (token !== loadToken) return;
      currentResponse = null;
      currentGraph = null;
      destroyGraph();
      legend.hidden = true;
      tree.replaceChildren(h('div', { class: 'empty-state' }, 'Aucune fiche chargée.'));
      graphEmpty.hidden = false;
      graphEmpty.textContent = 'Aucune fiche chargée.';
      graphSummary.textContent = 'Aucun graphe converti.';
      renderDiagnostics();
      renderDetails(null);
      const message = error instanceof ApiError
        ? `${error.title} — ${error.detail}`
        : error instanceof Error
          ? error.message
          : 'Erreur inconnue';
      setStatus(message, 'danger');
    } finally {
      if (token === loadToken) submitButton.disabled = false;
    }
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const reference = refInput.value.trim();
    if (!reference) {
      setStatus('Saisis une référence de fiche.', 'danger');
      refInput.focus();
      return;
    }
    const targetHash = migrationHash(reference);
    if (window.location.hash === targetHash) {
      void loadReference(reference);
    } else {
      window.location.hash = targetHash;
    }
  });

  const onThemeChange = () => {
    if (!container.isConnected) {
      window.removeEventListener('daphne:themechange', onThemeChange);
      return;
    }
    applyGraphTheme();
  };
  window.addEventListener('daphne:themechange', onThemeChange);

  if (initialReference) {
    void loadReference(initialReference);
  } else {
    renderTree();
    renderDiagnostics();
    renderDetails(null);
    renderGraph();
  }

  return container;
}
