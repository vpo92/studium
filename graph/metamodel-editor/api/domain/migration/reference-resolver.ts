import type { ReferenceItem, ReferenceListDocument } from '../../../shared/types.ts';
import { cleanText, normKey } from './normalize.ts';

export interface ResolvedItem {
  listId: string;
  item: ReferenceItem;
}

interface IndexedList {
  listId: string;
  byKey: Map<string, ReferenceItem[]>;
  items: ReferenceItem[];
}

function itemKeys(item: ReferenceItem): string[] {
  const keys = new Set<string>();
  const idKey = normKey(item.id.replace(/[-_]+/g, ' '));
  if (idKey) keys.add(idKey);
  const labelKey = normKey(item.label);
  if (labelKey) keys.add(labelKey);
  for (const alias of item.aliases || []) {
    const key = normKey(alias);
    if (key) keys.add(key);
  }
  return [...keys];
}

export class ReferenceResolver {
  private readonly lists = new Map<string, IndexedList>();

  constructor(documents: Record<string, ReferenceListDocument>) {
    for (const [listId, doc] of Object.entries(documents)) {
      const items = doc.items.filter((item) => item.active && item.metadata?.grouping !== true);
      const byKey = new Map<string, ReferenceItem[]>();
      for (const item of items) {
        for (const key of itemKeys(item)) {
          const bucket = byKey.get(key) ?? [];
          bucket.push(item);
          byKey.set(key, bucket);
        }
      }
      this.lists.set(listId, { listId, byKey, items });
    }
  }

  resolveExact(listId: string, name: string): ResolvedItem | null {
    const key = normKey(cleanText(name));
    if (!key) return null;
    const matches = this.lists.get(listId)?.byKey.get(key) ?? [];
    if (matches.length === 0) return null;
    const sorted = [...matches].sort((a, b) => a.id.localeCompare(b.id));
    return { listId, item: sorted[0] };
  }

  resolveName(listId: string, name: string, preferredType?: string): ResolvedItem | null {
    const key = normKey(cleanText(name));
    if (!key) return null;
    const exact = this.lists.get(listId)?.byKey.get(key) ?? [];
    if (exact.length > 0) {
      const preferred = preferredType
        ? exact.find((item) => item.metadata?.institutionType === preferredType)
        : undefined;
      const item = preferred ?? [...exact].sort((a, b) => a.id.localeCompare(b.id))[0];
      return { listId, item };
    }
    if (listId !== 'moral-entities' && listId !== 'places') return null;
    const list = this.lists.get(listId);
    if (!list) return null;
    const candidates = list.items.filter((item) => {
      if (preferredType && item.metadata?.institutionType !== preferredType) return false;
      const labelKey = normKey(item.label);
      return (
        labelKey.endsWith(` ${key}`) ||
        labelKey.endsWith(` d ${key}`) ||
        labelKey.endsWith(` de ${key}`) ||
        labelKey.endsWith(` du ${key}`) ||
        labelKey.endsWith(` des ${key}`) ||
        labelKey.includes(` ${key} `)
      );
    });
    if (candidates.length === 0) return null;
    const sorted = candidates.sort((a, b) => {
      const aExact = normKey(a.label).endsWith(` ${key}`) ? 1 : 0;
      const bExact = normKey(b.label).endsWith(` ${key}`) ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      return a.label.length - b.label.length || a.id.localeCompare(b.id);
    });
    return { listId, item: sorted[0] };
  }

  resolveInText(listId: string, text: string): ResolvedItem | null {
    const list = this.lists.get(listId);
    const haystack = ` ${normKey(text)} `;
    if (!list || !haystack.trim()) return null;
    let best: { item: ReferenceItem; length: number } | null = null;
    for (const item of list.items) {
      const candidates = itemKeys(item).filter((key) => key.length >= 3);
      for (const key of candidates) {
        if (!haystack.includes(` ${key} `)) continue;
        if (!best || key.length > best.length) best = { item, length: key.length };
      }
    }
    return best ? { listId, item: best.item } : null;
  }
}
