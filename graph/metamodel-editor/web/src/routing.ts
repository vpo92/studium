export type Tab = 'node-types' | 'relation-types' | 'preview';

export type Route =
  | { name: 'metamodels' }
  | { name: 'metamodel'; id: string; tab: Tab };

const TABS: Tab[] = ['node-types', 'relation-types', 'preview'];

export function parseHash(hash: string): Route {
  const cleaned = hash.replace(/^#\/?/, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts[0] === 'metamodels' && parts[1]) {
    const id = decodeURIComponent(parts[1]);
    const candidate = parts[2] as Tab | undefined;
    const tab: Tab = candidate && TABS.includes(candidate) ? candidate : 'node-types';
    return { name: 'metamodel', id, tab };
  }
  return { name: 'metamodels' };
}

export function hashFor(id: string, tab: Tab = 'node-types'): string {
  return `#/metamodels/${encodeURIComponent(id)}/${tab}`;
}
