import type {
  MetamodelDocument,
  MetamodelSummary,
  NodeType,
  NodeTypeInput,
  NodeTypePatch,
  RelationType,
  RelationTypeInput,
  RelationTypePatch,
} from '../../shared/types.ts';
import { api, ApiError, type ApiIssue } from './api-client.ts';
import { hashFor, parseHash, type Route, type Tab } from './routing.ts';
import {
  initTheme,
  isThemePreference,
  readThemePreference,
  setThemePreference,
} from './theme.ts';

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

function field(labelText: string, control: HTMLElement, hint?: string): HTMLElement {
  return h(
    'label',
    { class: 'field' },
    h('span', { class: 'field-label', text: labelText }),
    control,
    hint ? h('span', { class: 'field-hint', text: hint }) : null
  );
}

function formatDate(value: string): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeStyle: 'short' }).format(date);
}

// ---------------------------------------------------------------------------
// État applicatif
// ---------------------------------------------------------------------------

let summaries: MetamodelSummary[] = [];
let doc: MetamodelDocument | null = null;
let route: Route = parseHash(window.location.hash);
let busy = false;
let conflict = false;
let errorMessage = '';
let notice = '';
let activeModalCleanup: (() => void) | null = null;

function setError(error: unknown): void {
  if (error instanceof ApiError) {
    if (error.status === 412) {
      conflict = true;
      errorMessage = '';
      return;
    }
    const details = error.issues.map((issue) => `${issue.path || 'document'} : ${issue.message}`).join(' · ');
    errorMessage = details ? `${error.detail} — ${details}` : error.message;
  } else {
    errorMessage = error instanceof Error ? error.message : 'Erreur inconnue';
  }
  conflict = false;
}

async function refreshSummaries(): Promise<void> {
  summaries = await api.listMetamodels();
}

async function reloadCurrent(): Promise<void> {
  conflict = false;
  errorMessage = '';
  route = parseHash(window.location.hash);
  if (route.name === 'metamodels') {
    doc = null;
    await refreshSummaries();
    renderApp();
    return;
  }
  try {
    const [list, loaded] = await Promise.all([
      api.listMetamodels(),
      api.getMetamodel(route.id),
    ]);
    summaries = list;
    doc = loaded;
    localStorage.setItem('daphne.lastMetamodel', loaded.id);
  } catch (error) {
    doc = null;
    setError(error);
    try {
      await refreshSummaries();
    } catch {
      // message déjà positionné
    }
  }
  renderApp();
}

async function handleRouteChange(): Promise<void> {
  busy = true;
  conflict = false;
  errorMessage = '';
  notice = '';
  route = parseHash(window.location.hash);
  renderApp();
  await reloadCurrent();
  busy = false;
  renderApp();
}

async function afterMutation(updated: MetamodelDocument, message: string): Promise<void> {
  doc = updated;
  conflict = false;
  errorMessage = '';
  notice = message;
  try {
    await refreshSummaries();
  } catch (error) {
    setError(error);
  }
  renderApp();
}

function navigate(hash: string): void {
  if (window.location.hash === hash) {
    void handleRouteChange();
  } else {
    window.location.hash = hash;
  }
}

// ---------------------------------------------------------------------------
// Modales
// ---------------------------------------------------------------------------

function closeModal(): void {
  if (activeModalCleanup) {
    activeModalCleanup();
    activeModalCleanup = null;
  }
}

function openModal(title: string, content: HTMLElement): void {
  closeModal();
  const overlay = h('div', { class: 'modal-overlay' });
  const dialog = h(
    'div',
    { class: 'modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h(
      'div',
      { class: 'modal-header' },
      h('h2', { text: title }),
      h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Fermer', onClick: closeModal }, '×')
    ),
    h('div', { class: 'modal-body' }, content)
  );
  overlay.append(dialog);
  overlay.addEventListener('mousedown', (event) => {
    if (event.target === overlay) closeModal();
  });
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  activeModalCleanup = () => {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
  };
}

function showFormError(
  box: HTMLElement,
  error: unknown,
  onConflict?: () => void
): void {
  if (error instanceof ApiError && error.status === 412) {
    closeModal();
    conflict = true;
    errorMessage = '';
    onConflict?.();
    renderApp();
    return;
  }
  box.replaceChildren();
  box.hidden = false;
  if (error instanceof ApiError) {
    box.append(h('strong', { text: error.title }));
    box.append(h('p', { text: error.detail }));
    if (error.issues.length > 0) {
      box.append(
        h(
          'ul',
          { class: 'issue-list' },
          ...error.issues.map((issue: ApiIssue) =>
            h('li', { text: `${issue.path || 'document'} — ${issue.message}` })
          )
        )
      );
    }
  } else {
    box.append(h('p', { text: error instanceof Error ? error.message : 'Erreur inconnue' }));
  }
}

function appendActions(
  form: HTMLElement,
  submitLabel: string,
  submitClass = 'btn primary'
): HTMLButtonElement {
  const submit = h('button', { class: submitClass, type: 'submit' }, submitLabel);
  const cancel = h('button', { class: 'btn ghost', type: 'button', onClick: closeModal }, 'Annuler');
  form.append(h('div', { class: 'form-actions' }, cancel, submit));
  return submit;
}

function openCreateMetamodelModal(): void {
  const errorBox = h('div', { class: 'form-errors', hidden: true });
  const idInput = h('input', {
    type: 'text',
    name: 'id',
    required: true,
    pattern: '[a-z][a-z0-9_-]{0,63}',
    placeholder: 'ex. daphne-v2',
  });
  const nameInput = h('input', { type: 'text', name: 'name', required: true, maxlength: 80 });
  const descInput = h('textarea', { name: 'description', rows: 3, maxlength: 500 });
  const form = h(
    'form',
    { class: 'form' },
    errorBox,
    field('Identifiant (id)', idInput, 'Minuscules, chiffres, _ ou - ; immuable ; nom du fichier <id>.json.'),
    field('Nom', nameInput),
    field('Description', descInput)
  );
  appendActions(form, 'Créer le méta-modèle');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const created = await api.createMetamodel({
        id: idInput.value.trim(),
        name: nameInput.value.trim(),
        description: descInput.value,
      });
      closeModal();
      notice = `Méta-modèle ${created.name} créé sur disque.`;
      await refreshSummaries();
      navigate(hashFor(created.id, 'node-types'));
    } catch (error) {
      showFormError(errorBox, error);
    }
  });
  openModal('Nouveau méta-modèle', form);
  idInput.focus();
}

function openRenameMetamodelModal(summary: MetamodelSummary): void {
  const errorBox = h('div', { class: 'form-errors', hidden: true });
  const nameInput = h('input', { type: 'text', name: 'name', required: true, maxlength: 80, value: summary.name });
  const descInput = h('textarea', { name: 'description', rows: 3, maxlength: 500 });
  descInput.value = summary.description;
  const form = h(
    'form',
    { class: 'form' },
    errorBox,
    h('p', { class: 'muted', text: `Fichier : data/metamodels/${summary.id}.json` }),
    field('Nom', nameInput),
    field('Description', descInput)
  );
  appendActions(form, 'Enregistrer');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const updated = await api.patchMetamodel(
        summary.id,
        { name: nameInput.value.trim(), description: descInput.value },
        summary.revision
      );
      closeModal();
      if (doc?.id === updated.id) doc = updated;
      notice = `Méta-modèle ${updated.name} renommé.`;
      await refreshSummaries();
      renderApp();
    } catch (error) {
      showFormError(errorBox, error, renderApp);
    }
  });
  openModal('Renommer le méta-modèle', form);
  nameInput.focus();
}

function openConfirmModal(
  title: string,
  message: string,
  confirmLabel: string,
  action: (errorBox: HTMLElement) => Promise<void>
): void {
  const errorBox = h('div', { class: 'form-errors', hidden: true });
  const form = h('form', { class: 'form' }, errorBox, h('p', { text: message }));
  const submit = appendActions(form, confirmLabel, 'btn danger');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    submit.disabled = true;
    try {
      await action(errorBox);
    } catch (error) {
      showFormError(errorBox, error, renderApp);
    } finally {
      submit.disabled = false;
    }
  });
  openModal(title, form);
}

function openNodeModal(node?: NodeType): void {
  if (!doc) return;
  const editing = Boolean(node);
  const errorBox = h('div', { class: 'form-errors', hidden: true });
  const idInput = h('input', {
    type: 'text',
    name: 'id',
    required: true,
    pattern: '[A-Za-z][A-Za-z0-9_]*',
    value: node?.id ?? '',
    disabled: editing,
  });
  const labelInput = h('input', { type: 'text', name: 'label', required: true, maxlength: 80, value: node?.label ?? '' });
  const descInput = h('textarea', { name: 'description', rows: 3, maxlength: 500 });
  descInput.value = node?.description ?? '';
  const groupInput = h('input', { type: 'text', name: 'group', maxlength: 80, value: node?.group ?? '' });
  const colorInput = h('input', { type: 'color', name: 'color', value: node?.color ?? '#F2C94C' });
  const parentSelect = h('select', { name: 'parentId' });
  parentSelect.append(h('option', { value: '' }, '— Aucun —'));
  for (const candidate of doc.nodeTypes) {
    if (candidate.id === node?.id) continue;
    const option = h('option', { value: candidate.id }, `${candidate.label} (${candidate.id})`);
    if (node?.parentId === candidate.id) option.selected = true;
    parentSelect.append(option);
  }
  const form = h(
    'form',
    { class: 'form' },
    errorBox,
    field('Identifiant (id)', idInput, editing ? 'Identifiant immuable.' : 'Lettres, chiffres et underscores ; immuable après création.'),
    field('Libellé', labelInput),
    field('Description', descInput),
    h('div', { class: 'form-row' }, field('Groupe', groupInput), field('Couleur', colorInput)),
    field('Type parent (héritage)', parentSelect)
  );
  appendActions(form, editing ? 'Enregistrer' : 'Créer le type de nœud');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const id = editing ? node!.id : idInput.value.trim();
    const payload: NodeTypeInput = {
      id,
      label: labelInput.value.trim(),
      description: descInput.value,
      group: groupInput.value.trim(),
      color: colorInput.value,
      parentId: parentSelect.value || null,
    };
    try {
      const updated = editing
        ? await api.updateNodeType(
            doc!.id,
            node!.id,
            {
              label: payload.label,
              description: payload.description,
              group: payload.group,
              color: payload.color,
              parentId: payload.parentId,
            } satisfies NodeTypePatch,
            doc!.revision
          )
        : await api.createNodeType(doc!.id, payload, doc!.revision);
      closeModal();
      await afterMutation(updated, editing ? `Type ${node!.label} modifié.` : `Type ${id} créé.`);
    } catch (error) {
      showFormError(errorBox, error);
    }
  });
  openModal(editing ? `Modifier ${node!.label}` : 'Nouveau type de nœud', form);
  (editing ? labelInput : idInput).focus();
}

function openDeleteNodeModal(node: NodeType): void {
  if (!doc) return;
  openConfirmModal(
    'Supprimer le type de nœud',
    `Supprimer définitivement le type « ${node.label} » (${node.id}) du méta-modèle ${doc.name} ?`,
    'Supprimer',
    async (errorBox) => {
      const updated = await api.deleteNodeType(doc!.id, node.id, doc!.revision);
      closeModal();
      await afterMutation(updated, `Type ${node.id} supprimé.`);
    }
  );
}

function openRelationModal(relation?: RelationType): void {
  if (!doc) return;
  const editing = Boolean(relation);
  const errorBox = h('div', { class: 'form-errors', hidden: true });
  const idInput = h('input', {
    type: 'text',
    name: 'id',
    required: true,
    pattern: '[A-Za-z][A-Za-z0-9_]*',
    value: relation?.id ?? '',
    disabled: editing,
  });
  const labelInput = h('input', { type: 'text', name: 'label', required: true, maxlength: 80, value: relation?.label ?? '' });
  const descInput = h('textarea', { name: 'description', rows: 2, maxlength: 500 });
  descInput.value = relation?.description ?? '';
  const directedInput = h('input', { type: 'checkbox', name: 'directed', checked: relation?.directed ?? true });

  const sourceChecks: HTMLInputElement[] = [];
  const targetChecks: HTMLInputElement[] = [];
  const preview = h('div', { class: 'relation-preview' });

  const updatePreview = () => {
    const sourceIds = sourceChecks.filter((c) => c.checked).map((c) => c.value);
    const targetIds = targetChecks.filter((c) => c.checked).map((c) => c.value);
    const relLabel = labelInput.value.trim() || idInput.value.trim() || 'Relation';
    const arrow = directedInput.checked ? '→' : '—';
    preview.textContent = `${sourceIds.join(', ') || '…'} —${relLabel}${arrow} ${targetIds.join(', ') || '…'}`;
  };

  const buildChecks = (name: string, selected: string[], bucket: HTMLInputElement[]) => {
    const list = h('div', { class: 'check-grid' });
    for (const node of doc!.nodeTypes) {
      const checkbox = h('input', {
        type: 'checkbox',
        name,
        value: node.id,
        checked: selected.includes(node.id),
      });
      checkbox.addEventListener('change', updatePreview);
      bucket.push(checkbox);
      list.append(
        h(
          'label',
          { class: 'check-item' },
          checkbox,
          h('span', { class: 'swatch small', style: `background:${node.color}` }),
          h('span', { text: `${node.label} (${node.id})` })
        )
      );
    }
    if (doc!.nodeTypes.length === 0) {
      list.append(h('p', { class: 'muted', text: 'Aucun type de nœud disponible.' }));
    }
    return list;
  };

  labelInput.addEventListener('input', updatePreview);
  idInput.addEventListener('input', updatePreview);
  directedInput.addEventListener('change', updatePreview);

  const form = h(
    'form',
    { class: 'form' },
    errorBox,
    field('Identifiant (id)', idInput, editing ? 'Identifiant immuable.' : 'Lettres, chiffres et underscores ; immuable après création.'),
    field('Libellé', labelInput),
    field('Description', descInput),
    h('label', { class: 'check-inline' }, directedInput, h('span', { text: 'Relation orientée (source → cible)' })),
    h(
      'div',
      { class: 'endpoint-section' },
      h('h3', { text: 'Types source autorisés' }),
      buildChecks('source', relation?.source.nodeTypeIds ?? [], sourceChecks)
    ),
    h(
      'div',
      { class: 'endpoint-section' },
      h('h3', { text: 'Types cible autorisés' }),
      buildChecks('target', relation?.target.nodeTypeIds ?? [], targetChecks)
    ),
    preview
  );
  appendActions(form, editing ? 'Enregistrer' : 'Créer le type de relation');

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const sourceIds = sourceChecks.filter((c) => c.checked).map((c) => c.value);
    const targetIds = targetChecks.filter((c) => c.checked).map((c) => c.value);
    if (sourceIds.length === 0 || targetIds.length === 0) {
      errorBox.hidden = false;
      errorBox.replaceChildren(
        h('p', { text: 'Sélectionnez au moins un type source et un type cible.' })
      );
      return;
    }
    const id = editing ? relation!.id : idInput.value.trim();
    const payload: RelationTypeInput = {
      id,
      label: labelInput.value.trim(),
      description: descInput.value,
      directed: directedInput.checked,
      source: { nodeTypeIds: sourceIds },
      target: { nodeTypeIds: targetIds },
    };
    try {
      const updated = editing
        ? await api.updateRelationType(
            doc!.id,
            relation!.id,
            {
              label: payload.label,
              description: payload.description,
              directed: payload.directed,
              source: payload.source,
              target: payload.target,
            } satisfies RelationTypePatch,
            doc!.revision
          )
        : await api.createRelationType(doc!.id, payload, doc!.revision);
      closeModal();
      await afterMutation(
        updated,
        editing ? `Relation ${relation!.label} modifiée.` : `Relation ${id} créée.`
      );
    } catch (error) {
      showFormError(errorBox, error);
    }
  });

  openModal(editing ? `Modifier ${relation!.label}` : 'Nouveau type de relation', form);
  updatePreview();
  (editing ? labelInput : idInput).focus();
}

function openDeleteRelationModal(relation: RelationType): void {
  if (!doc) return;
  openConfirmModal(
    'Supprimer le type de relation',
    `Supprimer définitivement la relation « ${relation.label} » (${relation.id}) du méta-modèle ${doc.name} ?`,
    'Supprimer',
    async () => {
      const updated = await api.deleteRelationType(doc!.id, relation.id, doc!.revision);
      closeModal();
      await afterMutation(updated, `Relation ${relation.id} supprimée.`);
    }
  );
}

function openImportConfirmModal(parsed: unknown): void {
  const candidate = parsed as Partial<MetamodelDocument>;
  const errorBox = h('div', { class: 'form-errors', hidden: true });
  const counts = `${candidate.nodeTypes?.length ?? 0} type(s) de nœud, ${candidate.relationTypes?.length ?? 0} type(s) de relation`;
  const form = h(
    'form',
    { class: 'form' },
    errorBox,
    h('p', { text: 'Le fichier JSON est valide. L’import créera un nouveau fichier sur disque.' }),
    h(
      'ul',
      { class: 'summary-list' },
      h('li', { text: `Identifiant : ${String(candidate.id ?? '—')}` }),
      h('li', { text: `Nom : ${String(candidate.name ?? '—')}` }),
      h('li', { text: counts })
    )
  );
  appendActions(form, 'Importer ce méta-modèle');
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    try {
      const imported = await api.importMetamodel(parsed);
      closeModal();
      notice = `Méta-modèle ${imported.name} importé sur disque.`;
      await refreshSummaries();
      navigate(hashFor(imported.id, 'node-types'));
    } catch (error) {
      showFormError(errorBox, error);
    }
  });
  openModal('Importer un méta-modèle', form);
}

async function handleImportFile(file: File): Promise<void> {
  try {
    const text = await file.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      throw new Error('Le fichier sélectionné n’est pas un JSON valide.');
    }
    await api.validateDocument(parsed);
    openImportConfirmModal(parsed);
  } catch (error) {
    setError(error);
    renderApp();
  }
}

// ---------------------------------------------------------------------------
// Rendu
// ---------------------------------------------------------------------------

function renderHeader(): HTMLElement {
  const select = h('select', { class: 'model-select', 'aria-label': 'Méta-modèle actif' });
  select.append(h('option', { value: '' }, 'Gérer les méta-modèles…'));
  for (const summary of summaries) {
    if (!summary.valid) continue;
    const option = h('option', { value: summary.id }, `${summary.name} (${summary.id})`);
    if (doc?.id === summary.id) option.selected = true;
    select.append(option);
  }
  if (doc && !summaries.some((s) => s.id === doc!.id)) {
    const option = h('option', { value: doc.id, selected: true }, `${doc.name} (${doc.id})`);
    select.append(option);
  }
  select.addEventListener('change', () => {
    if (select.value) navigate(hashFor(select.value, 'node-types'));
    else navigate('#/metamodels');
  });

  const importInput = h('input', {
    type: 'file',
    accept: 'application/json,.json',
    class: 'visually-hidden',
    'aria-label': 'Importer un fichier JSON',
  });
  importInput.addEventListener('change', () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (file) void handleImportFile(file);
  });

  const status = doc
    ? `Révision ${doc.revision} · ${busy ? 'Enregistrement…' : 'Enregistré'}`
    : busy
      ? 'Chargement…'
      : 'Aucun méta-modèle actif';

  const exportControl = doc
    ? h('a', { class: 'btn ghost', href: api.exportUrl(doc.id), download: `${doc.id}.json` }, 'Exporter')
    : h('button', { class: 'btn ghost', type: 'button', disabled: true }, 'Exporter');

  const themeSelect = h('select', {
    class: 'theme-select',
    'aria-label': 'Thème d’affichage',
    title: 'Thème d’affichage',
  });
  themeSelect.append(
    h('option', { value: 'auto' }, 'Thème : auto'),
    h('option', { value: 'light' }, 'Thème : clair'),
    h('option', { value: 'dark' }, 'Thème : sombre')
  );
  themeSelect.value = readThemePreference();
  themeSelect.addEventListener('change', () => {
    if (isThemePreference(themeSelect.value)) setThemePreference(themeSelect.value);
  });

  return h(
    'header',
    { class: 'app-header' },
    h(
      'div',
      { class: 'brand' },
      h('a', { href: '#/metamodels', class: 'brand-link' }, 'DAPHNE'),
      h('span', { class: 'brand-sub', text: 'Éditeur de méta-modèles' })
    ),
    h('div', { class: 'header-center' }, select),
    h(
      'div',
      { class: 'header-actions' },
      h('span', { class: `status-pill ${conflict ? 'danger' : ''}`, text: status }),
      themeSelect,
      importInput,
      h('button', { class: 'btn ghost', type: 'button', onClick: () => importInput.click() }, 'Importer'),
      exportControl
    )
  );
}

function renderSidebar(): HTMLElement {
  const nav = h('nav', { class: 'sidebar', 'aria-label': 'Navigation' });
  const listActive = route.name === 'metamodels';
  nav.append(
    h(
      'a',
      { class: `nav-item ${listActive ? 'active' : ''}`, href: '#/metamodels' },
      h('span', { text: 'Méta-modèles' }),
      h('span', { class: 'nav-count', text: String(summaries.length) })
    )
  );
  if (doc && route.name === 'metamodel' && route.id === doc.id) {
    const tabs: Array<{ tab: Tab; label: string }> = [
      { tab: 'node-types', label: 'Types de nœuds' },
      { tab: 'relation-types', label: 'Types de relations' },
      { tab: 'preview', label: 'Aperçu' },
    ];
    nav.append(h('div', { class: 'sidebar-section', text: 'Méta-modèle actif' }));
    for (const item of tabs) {
      nav.append(
        h(
          'a',
          {
            class: `nav-item ${route.tab === item.tab ? 'active' : ''}`,
            href: hashFor(doc.id, item.tab),
          },
          h('span', { text: item.label })
        )
      );
    }
    nav.append(
      h('div', { class: 'sidebar-meta' },
        h('div', { text: doc.name }),
        h('code', { text: `${doc.id}.json` })
      )
    );
  }
  return nav;
}

function renderBanners(): HTMLElement | null {
  if (conflict) {
    return h(
      'div',
      { class: 'banner danger', role: 'alert' },
      h('span', { text: 'Ce méta-modèle a été modifié ailleurs (révision obsolète).' }),
      h(
        'button',
        {
          class: 'btn small',
          type: 'button',
          onClick: () => {
            conflict = false;
            void reloadCurrent();
          },
        },
        'Recharger le méta-modèle'
      )
    );
  }
  if (errorMessage) {
    return h(
      'div',
      { class: 'banner danger', role: 'alert' },
      h('span', { text: errorMessage }),
      h(
        'button',
        {
          class: 'btn small ghost',
          type: 'button',
          onClick: () => {
            errorMessage = '';
            renderApp();
          },
        },
        'Fermer'
      )
    );
  }
  if (notice) {
    return h(
      'div',
      { class: 'banner success', role: 'status' },
      h('span', { text: notice }),
      h(
        'button',
        {
          class: 'btn small ghost',
          type: 'button',
          onClick: () => {
            notice = '';
            renderApp();
          },
        },
        'Fermer'
      )
    );
  }
  return null;
}

function renderMetamodelsView(): HTMLElement {
  const container = h('section', { class: 'view' });
  container.append(
    h(
      'div',
      { class: 'view-header' },
      h(
        'div',
        {},
        h('h1', { text: 'Méta-modèles' }),
        h('p', { class: 'muted', text: 'Chaque méta-modèle est stocké dans un fichier JSON distinct sur le disque.' })
      ),
      h(
        'div',
        { class: 'view-actions' },
        h('button', { class: 'btn primary', type: 'button', onClick: openCreateMetamodelModal }, '+ Nouveau méta-modèle')
      )
    )
  );

  if (summaries.length === 0) {
    container.append(
      h(
        'div',
        { class: 'empty-state' },
        h('h2', { text: 'Aucun méta-modèle' }),
        h('p', { text: 'Créez un méta-modèle vide ou importez un fichier JSON existant.' }),
        h(
          'button',
          { class: 'btn primary', type: 'button', onClick: openCreateMetamodelModal },
          'Créer un méta-modèle'
        )
      )
    );
    return container;
  }

  const table = h('table', { class: 'data-table' });
  table.append(
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { text: 'Nom' }),
        h('th', { text: 'Identifiant / fichier' }),
        h('th', { text: 'Contenu' }),
        h('th', { text: 'Révision' }),
        h('th', { text: 'Mise à jour' }),
        h('th', { text: 'Actions' })
      )
    )
  );
  const tbody = h('tbody');
  for (const summary of summaries) {
    const actions = h('td', { class: 'actions-cell' });
    if (summary.valid) {
      actions.append(
        h('a', { class: 'btn small', href: hashFor(summary.id, 'node-types') }, 'Ouvrir'),
        h(
          'button',
          { class: 'btn small ghost', type: 'button', onClick: () => openRenameMetamodelModal(summary) },
          'Renommer'
        ),
        h(
          'a',
          { class: 'btn small ghost', href: api.exportUrl(summary.id), download: `${summary.id}.json` },
          'Exporter'
        ),
        h(
          'button',
          { class: 'btn small danger', type: 'button', onClick: () => openDeleteMetamodelModal(summary) },
          'Supprimer'
        )
      );
    }
    const row = h(
      'tr',
      {},
      h(
        'td',
        {},
        h('strong', { text: summary.name }),
        summary.valid ? null : h('div', { class: 'error-inline', text: summary.error ?? 'Fichier invalide' })
      ),
      h('td', {}, h('code', { text: `${summary.id}.json` })),
      h(
        'td',
        {},
        summary.valid
          ? `${summary.nodeTypeCount} type(s) de nœud · ${summary.relationTypeCount} relation(s)`
          : h('span', { class: 'badge danger', text: 'Invalide' })
      ),
      h('td', { text: summary.valid ? String(summary.revision) : '—' }),
      h('td', { text: formatDate(summary.updatedAt) }),
      actions
    );
    tbody.append(row);
  }
  table.append(tbody);
  container.append(h('div', { class: 'table-wrap' }, table));
  return container;
}

function openDeleteMetamodelModal(summary: MetamodelSummary): void {
  openConfirmModal(
    'Supprimer le méta-modèle',
    `Supprimer le méta-modèle « ${summary.name} » ? Le fichier data/metamodels/${summary.id}.json sera supprimé du disque (une sauvegarde est conservée).`,
    'Supprimer définitivement',
    async () => {
      await api.deleteMetamodel(summary.id, summary.revision);
      closeModal();
      if (doc?.id === summary.id) doc = null;
      notice = `Méta-modèle ${summary.name} supprimé.`;
      await refreshSummaries();
      if (route.name === 'metamodel' && route.id === summary.id) {
        navigate('#/metamodels');
      } else {
        renderApp();
      }
    }
  );
}

function renderNodeTypesView(): HTMLElement {
  if (!doc) return h('div');
  const container = h('section', { class: 'view' });
  container.append(
    h(
      'div',
      { class: 'view-header' },
      h(
        'div',
        {},
        h('h1', { text: `Types de nœuds — ${doc.name}` }),
        h('p', { class: 'muted', text: `${doc.nodeTypes.length} type(s) de nœud dans ${doc.id}.json` })
      ),
      h(
        'div',
        { class: 'view-actions' },
        h('button', { class: 'btn primary', type: 'button', onClick: () => openNodeModal() }, '+ Nouveau type de nœud')
      )
    )
  );
  if (doc.nodeTypes.length === 0) {
    container.append(
      h(
        'div',
        { class: 'empty-state' },
        h('h2', { text: 'Aucun type de nœud' }),
        h('p', { text: 'Ajoutez les entités du méta-modèle (personnes, factoids, documents, temps…).' }),
        h('button', { class: 'btn primary', type: 'button', onClick: () => openNodeModal() }, 'Créer un type de nœud')
      )
    );
    return container;
  }
  const labelById = new Map(doc.nodeTypes.map((node) => [node.id, node.label]));
  const table = h('table', { class: 'data-table' });
  table.append(
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { text: '' }),
        h('th', { text: 'Libellé / identifiant' }),
        h('th', { text: 'Groupe' }),
        h('th', { text: 'Parent' }),
        h('th', { text: 'Description' }),
        h('th', { text: 'Actions' })
      )
    )
  );
  const tbody = h('tbody');
  for (const node of doc.nodeTypes) {
    tbody.append(
      h(
        'tr',
        {},
        h('td', {}, h('span', { class: 'swatch', style: `background:${node.color}`, title: node.color })),
        h(
          'td',
          {},
          h('strong', { text: node.label }),
          h('div', {}, h('code', { text: node.id }))
        ),
        h('td', { text: node.group || '—' }),
        h('td', { text: node.parentId ? `${labelById.get(node.parentId) ?? node.parentId} (${node.parentId})` : '—' }),
        h('td', { class: 'description-cell', text: node.description || '—' }),
        h(
          'td',
          { class: 'actions-cell' },
          h('button', { class: 'btn small ghost', type: 'button', onClick: () => openNodeModal(node) }, 'Modifier'),
          h('button', { class: 'btn small danger', type: 'button', onClick: () => openDeleteNodeModal(node) }, 'Supprimer')
        )
      )
    );
  }
  table.append(tbody);
  container.append(h('div', { class: 'table-wrap' }, table));
  return container;
}

function renderRelationTypesView(): HTMLElement {
  if (!doc) return h('div');
  const container = h('section', { class: 'view' });
  container.append(
    h(
      'div',
      { class: 'view-header' },
      h(
        'div',
        {},
        h('h1', { text: `Types de relations — ${doc.name}` }),
        h('p', { class: 'muted', text: `${doc.relationTypes.length} type(s) de relation dans ${doc.id}.json` })
      ),
      h(
        'div',
        { class: 'view-actions' },
        h('button', { class: 'btn primary', type: 'button', onClick: () => openRelationModal() }, '+ Nouveau type de relation')
      )
    )
  );
  if (doc.relationTypes.length === 0) {
    container.append(
      h(
        'div',
        { class: 'empty-state' },
        h('h2', { text: 'Aucun type de relation' }),
        h('p', { text: 'Définissez les relations entre types de nœuds (source, cible, orientation).' }),
        h('button', { class: 'btn primary', type: 'button', onClick: () => openRelationModal() }, 'Créer un type de relation')
      )
    );
    return container;
  }
  const labelById = new Map(doc.nodeTypes.map((node) => [node.id, node.label]));
  const chips = (ids: string[]) =>
    h(
      'div',
      { class: 'chips' },
      ...ids.map((id) => h('span', { class: 'chip', title: id, text: labelById.get(id) ?? id }))
    );
  const table = h('table', { class: 'data-table' });
  table.append(
    h(
      'thead',
      {},
      h(
        'tr',
        {},
        h('th', { text: 'Relation' }),
        h('th', { text: 'Types source' }),
        h('th', { text: 'Types cible' }),
        h('th', { text: 'Orientation' }),
        h('th', { text: 'Actions' })
      )
    )
  );
  const tbody = h('tbody');
  for (const relation of doc.relationTypes) {
    tbody.append(
      h(
        'tr',
        {},
        h(
          'td',
          {},
          h('strong', { text: relation.label }),
          h('div', {}, h('code', { text: relation.id })),
          relation.description ? h('div', { class: 'description-cell small', text: relation.description }) : null
        ),
        h('td', {}, chips(relation.source.nodeTypeIds)),
        h('td', {}, chips(relation.target.nodeTypeIds)),
        h('td', { text: relation.directed ? 'Orientée →' : 'Non orientée' }),
        h(
          'td',
          { class: 'actions-cell' },
          h('button', { class: 'btn small ghost', type: 'button', onClick: () => openRelationModal(relation) }, 'Modifier'),
          h('button', { class: 'btn small danger', type: 'button', onClick: () => openDeleteRelationModal(relation) }, 'Supprimer')
        )
      )
    );
  }
  table.append(tbody);
  container.append(h('div', { class: 'table-wrap' }, table));
  return container;
}

function renderPreviewView(): HTMLElement {
  if (!doc) return h('div');
  const container = h('section', { class: 'view' });
  const filter = h('select', { class: 'model-select', 'aria-label': 'Filtrer par type de nœud' });
  filter.append(h('option', { value: '' }, 'Tous les types'));
  const groups = [...new Set(doc.nodeTypes.map((node) => node.group || 'Sans groupe'))].sort();
  for (const group of groups) {
    const optGroup = h('optgroup', { label: group });
    for (const node of doc.nodeTypes.filter((n) => (n.group || 'Sans groupe') === group)) {
      optGroup.append(h('option', { value: node.id }, `${node.label} (${node.id})`));
    }
    filter.append(optGroup);
  }
  container.append(
    h(
      'div',
      { class: 'view-header' },
      h(
        'div',
        {},
        h('h1', { text: `Aperçu — ${doc.name}` }),
        h('p', { class: 'muted', text: `${doc.nodeTypes.length} types de nœuds · ${doc.relationTypes.length} types de relations` })
      ),
      h('div', { class: 'view-actions' }, filter)
    )
  );

  if (doc.nodeTypes.length === 0) {
    container.append(
      h('div', { class: 'empty-state' }, h('p', { text: 'Aucun type de nœud à afficher.' }))
    );
    return container;
  }

  const svgNs = 'http://www.w3.org/2000/svg';
  const svgEl = (tag: string, attrs: Record<string, string> = {}) => {
    const el = document.createElementNS(svgNs, tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
    return el;
  };

  const draw = (selectedId: string) => {
    const sortedNodes = [...doc!.nodeTypes].sort((a, b) => {
      const g = (a.group || '').localeCompare(b.group || '');
      return g !== 0 ? g : a.label.localeCompare(b.label);
    });
    const cols = 4;
    const cellW = 240;
    const cellH = 104;
    const marginX = 30;
    const marginY = 30;
    const width = cols * cellW + marginX * 2;
    const rows = Math.ceil(sortedNodes.length / cols);
    const height = rows * cellH + marginY * 2;
    const centers = new Map<string, { x: number; y: number; w: number; h: number }>();
    sortedNodes.forEach((node, index) => {
      const col = index % cols;
      const row = Math.floor(index / cols);
      centers.set(node.id, {
        x: marginX + col * cellW,
        y: marginY + row * cellH,
        w: cellW - 28,
        h: 74,
      });
    });

    const svg = svgEl('svg', {
      viewBox: `0 0 ${width} ${height}`,
      class: 'preview-svg',
      role: 'img',
      'aria-label': `Schéma du méta-modèle ${doc!.name}`,
    });
    const defs = svgEl('defs');
    const marker = svgEl('marker', {
      id: 'arrowhead',
      markerWidth: '8',
      markerHeight: '8',
      refX: '7',
      refY: '4',
      orient: 'auto-start-reverse',
    });
    marker.append(svgEl('path', { d: 'M0,0 L8,4 L0,8 z', class: 'arrowhead' }));
    defs.append(marker);
    svg.append(defs);

    const edgesLayer = svgEl('g', { class: 'edges' });
    const nodesLayer = svgEl('g', { class: 'nodes' });
    svg.append(edgesLayer, nodesLayer);

    for (const relation of doc!.relationTypes) {
      const highlighted =
        selectedId !== '' &&
        (relation.source.nodeTypeIds.includes(selectedId) ||
          relation.target.nodeTypeIds.includes(selectedId));
      const dimmed = selectedId !== '' && !highlighted;
      let labelled = false;
      for (const sourceId of relation.source.nodeTypeIds) {
        for (const targetId of relation.target.nodeTypeIds) {
          const sourceBox = centers.get(sourceId);
          const targetBox = centers.get(targetId);
          if (!sourceBox || !targetBox) continue;
          const x1 = sourceBox.x + sourceBox.w / 2;
          const y1 = sourceBox.y + sourceBox.h / 2;
          const x2 = targetBox.x + targetBox.w / 2;
          const y2 = targetBox.y + targetBox.h / 2;
          if (x1 === x2 && y1 === y2) continue;
          const mx = (x1 + x2) / 2;
          const my = (y1 + y2) / 2;
          const dx = x2 - x1;
          const dy = y2 - y1;
          const len = Math.max(1, Math.hypot(dx, dy));
          const bend = ((sourceId < targetId ? 1 : -1) * Math.min(26, len / 7));
          const cx = mx + (-dy / len) * bend;
          const cy = my + (dx / len) * bend;
          const path = svgEl('path', {
            d: `M ${x1} ${y1} Q ${cx} ${cy} ${x2} ${y2}`,
            class: `edge ${highlighted ? 'highlight' : ''} ${dimmed ? 'dimmed' : ''}`,
            fill: 'none',
            ...(relation.directed ? { 'marker-end': 'url(#arrowhead)' } : {}),
          });
          const title = svgEl('title');
          title.textContent = `${relation.label} : ${sourceId} → ${targetId}`;
          path.append(title);
          edgesLayer.append(path);
          if (!labelled) {
            labelled = true;
            const label = svgEl('text', {
              x: String(cx),
              y: String(cy - 4),
              class: `edge-label ${highlighted ? 'highlight' : ''} ${dimmed ? 'dimmed' : ''}`,
              'text-anchor': 'middle',
            });
            label.textContent = relation.label;
            edgesLayer.append(label);
          }
        }
      }
    }

    for (const node of sortedNodes) {
      const box = centers.get(node.id)!;
      const group = svgEl('g', { class: `node-box ${selectedId === node.id ? 'selected' : ''}` });
      group.append(
        svgEl('rect', {
          x: String(box.x),
          y: String(box.y),
          width: String(box.w),
          height: String(box.h),
          rx: '10',
          fill: `${node.color}22`,
          stroke: node.color,
          'stroke-width': selectedId === node.id ? '3' : '1.5',
        })
      );
      const label = svgEl('text', {
        x: String(box.x + 12),
        y: String(box.y + 27),
        class: 'node-label',
      });
      label.textContent = node.label;
      const idText = svgEl('text', {
        x: String(box.x + 12),
        y: String(box.y + 47),
        class: 'node-id',
      });
      idText.textContent = node.id;
      const meta = svgEl('text', {
        x: String(box.x + 12),
        y: String(box.y + 64),
        class: 'node-meta',
      });
      meta.textContent = `${node.group || 'Sans groupe'}${node.parentId ? ` · hérite de ${node.parentId}` : ''}`;
      group.append(label, idText, meta);
      const groupTitle = svgEl('title');
      groupTitle.textContent = node.description || node.label;
      group.append(groupTitle);
      nodesLayer.append(group);
    }

    svg.addEventListener('click', (event) => {
      const target = event.target as Element;
      const rect = target.closest('g.node-box');
      if (!rect) return;
      const text = rect.querySelector('.node-id')?.textContent ?? '';
      filter.value = filter.value === text ? '' : text;
      draw(filter.value);
    });

    const wrap = container.querySelector('.preview-wrap');
    if (wrap) wrap.replaceChildren(svg);
  };

  filter.addEventListener('change', () => draw(filter.value));
  container.append(h('div', { class: 'preview-wrap' }));
  draw('');
  return container;
}

function renderMain(): HTMLElement {
  if (route.name === 'metamodels') {
    return renderMetamodelsView();
  }
  if (busy && !doc) {
    return h('section', { class: 'view' }, h('div', { class: 'empty-state' }, h('p', { text: 'Chargement du méta-modèle…' })));
  }
  if (!doc || doc.id !== route.id) {
    return h(
      'section',
      { class: 'view' },
      h(
        'div',
        { class: 'empty-state' },
        h('h2', { text: 'Méta-modèle introuvable' }),
        h('p', { text: `Impossible de charger le méta-modèle « ${route.id} ».` }),
        h('a', { class: 'btn primary', href: '#/metamodels' }, 'Retour à la liste')
      )
    );
  }
  if (route.tab === 'node-types') return renderNodeTypesView();
  if (route.tab === 'relation-types') return renderRelationTypesView();
  return renderPreviewView();
}

function renderApp(): void {
  const app = document.querySelector<HTMLElement>('#app');
  if (!app) return;
  route = parseHash(window.location.hash);
  app.replaceChildren();
  app.append(renderHeader());
  const banner = renderBanners();
  if (banner) app.append(banner);
  app.append(h('div', { class: 'layout' }, renderSidebar(), h('main', { class: 'main' }, renderMain())));
}

function syncThemeSelects(): void {
  const preference = readThemePreference();
  document.querySelectorAll<HTMLSelectElement>('.theme-select').forEach((select) => {
    select.value = preference;
  });
}

initTheme();
window.addEventListener('daphne:themechange', syncThemeSelects);
window.addEventListener('storage', syncThemeSelects);

window.addEventListener('hashchange', () => {
  void handleRouteChange();
});

async function bootstrap(): Promise<void> {
  busy = true;
  renderApp();
  try {
    await refreshSummaries();
    if (!window.location.hash) {
      const last = localStorage.getItem('daphne.lastMetamodel');
      const candidate = summaries.find((summary) => summary.id === last && summary.valid);
      if (candidate) {
        window.location.hash = hashFor(candidate.id, 'node-types');
        return;
      }
      window.location.hash = '#/metamodels';
    }
  } catch (error) {
    setError(error);
  }
  busy = false;
  await reloadCurrent();
}

void bootstrap();
