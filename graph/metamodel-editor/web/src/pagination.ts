export const REFERENCE_PAGE_SIZE = 100;

export interface PaginatedResult<T> {
  items: T[];
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
  startIndex: number;
  endIndex: number;
}

export function getPageCount(totalItems: number, pageSize = REFERENCE_PAGE_SIZE): number {
  if (!Number.isFinite(totalItems) || totalItems <= 0) return 1;
  return Math.max(1, Math.ceil(totalItems / pageSize));
}

export function clampPage(page: number, totalItems: number, pageSize = REFERENCE_PAGE_SIZE): number {
  const totalPages = getPageCount(totalItems, pageSize);
  const numeric = Number.isFinite(page) ? Math.trunc(page) : 1;
  return Math.min(totalPages, Math.max(1, numeric));
}

export function paginateItems<T>(
  items: T[],
  page: number,
  pageSize = REFERENCE_PAGE_SIZE
): PaginatedResult<T> {
  const totalItems = items.length;
  const totalPages = getPageCount(totalItems, pageSize);
  const safePage = clampPage(page, totalItems, pageSize);
  const startIndex = (safePage - 1) * pageSize;
  const endIndex = Math.min(totalItems, startIndex + pageSize);
  return {
    items: items.slice(startIndex, endIndex),
    page: safePage,
    pageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  };
}
