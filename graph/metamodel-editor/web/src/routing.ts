export type Tab = 'node-types' | 'relation-types' | 'references' | 'preview';

export type Route =
  | { name: 'metamodels' }
  | { name: 'metamodel'; id: string; tab: Tab; listId?: string }
  | { name: 'migration'; reference?: string };

const TABS: Tab[] = ['node-types', 'relation-types', 'references', 'preview'];

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts[0] === 'migration') {
    const reference = parts[1] ? decodeURIComponent(parts[1]) : undefined;
    return reference ? { name: 'migration', reference } : { name: 'migration' };
  }
  if (parts[0] === 'metamodels' && parts[1]) {
    const id = decodeURIComponent(parts[1]);
    const candidate = parts[2] as Tab | undefined;
    const tab: Tab = candidate && TABS.includes(candidate) ? candidate : 'node-types';
    const listId =
      tab === 'references' && parts[3] ? decodeURIComponent(parts[3]) : undefined;
    return listId
      ? { name: 'metamodel', id, tab, listId }
      : { name: 'metamodel', id, tab };
  }
  return { name: 'metamodels' };
}

export function hashFor(id: string, tab: Tab = 'node-types', listId?: string): string {
  const base = `#/metamodels/${encodeURIComponent(id)}/${tab}`;
  if (tab === 'references' && listId) {
    return `${base}/${encodeURIComponent(listId)}`;
  }
  return base;
}

export function migrationHash(reference?: string): string {
  return reference ? `#/migration/${encodeURIComponent(reference)}` : '#/migration';
}
