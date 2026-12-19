import { describe, expect, it } from 'vitest';
import {
  clampPage,
  getPageCount,
  paginateItems,
  REFERENCE_PAGE_SIZE,
} from '../../web/src/pagination.ts';

describe('pagination des référentiels', () => {
  const items = Array.from({ length: 250 }, (_, index) => index + 1);

  it('fixe la taille de page à 100', () => {
    expect(REFERENCE_PAGE_SIZE).toBe(100);
  });

  it('calcule le nombre de pages', () => {
    expect(getPageCount(0)).toBe(1);
    expect(getPageCount(1)).toBe(1);
    expect(getPageCount(100)).toBe(1);
    expect(getPageCount(101)).toBe(2);
    expect(getPageCount(250)).toBe(3);
  });

  it('borne la page demandée', () => {
    expect(clampPage(0, 250)).toBe(1);
    expect(clampPage(-4, 250)).toBe(1);
    expect(clampPage(2, 250)).toBe(2);
    expect(clampPage(99, 250)).toBe(3);
    expect(clampPage(Number.NaN, 250)).toBe(1);
  });

  it('découpe les enregistrements par page de 100', () => {
    const first = paginateItems(items, 1);
    expect(first.items).toHaveLength(100);
    expect(first.items[0]).toBe(1);
    expect(first.items[99]).toBe(100);
    expect(first).toMatchObject({
      page: 1,
      pageSize: 100,
      totalItems: 250,
      totalPages: 3,
      startIndex: 0,
      endIndex: 100,
    });

    const second = paginateItems(items, 2);
    expect(second.items).toHaveLength(100);
    expect(second.items[0]).toBe(101);
    expect(second.items[99]).toBe(200);

    const last = paginateItems(items, 3);
    expect(last.items).toHaveLength(50);
    expect(last.items[0]).toBe(201);
    expect(last.items[49]).toBe(250);
    expect(last).toMatchObject({ page: 3, startIndex: 200, endIndex: 250 });
  });

  it('gère une liste vide et une page hors limites', () => {
    expect(paginateItems([], 1)).toEqual({
      items: [],
      page: 1,
      pageSize: 100,
      totalItems: 0,
      totalPages: 1,
      startIndex: 0,
      endIndex: 0,
    });
    const clamped = paginateItems(items, 12);
    expect(clamped.page).toBe(3);
    expect(clamped.items).toHaveLength(50);
  });
});
