import { normalizeSearchDigits } from './eventEngine';

export type SortDirection = 'asc' | 'desc';

export interface SortState {
  columnKey: string;
  direction: SortDirection;
}

export interface TableColumnDef<T> {
  key: string;
  sortValue: (row: T) => string | number | null | undefined;
  searchValue: (row: T) => string;
  numericSearchValue?: (row: T) => number | null | undefined;
}

export function matchesColumnQuery(
  textValue: string | number | null | undefined,
  rawQuery: string,
  numericValue?: number | null
): boolean {
  const q = normalizeSearchDigits(rawQuery).trim().toLowerCase();
  if (!q) return true;

  if (typeof numericValue === 'number' && Number.isFinite(numericValue)) {
    const opMatch = q.match(/^(>=|<=|>|<|=)\s*(-?\d+(?:\.\d+)?)$/);
    if (opMatch) {
      const op = opMatch[1];
      const target = Number(opMatch[2]);
      if (Number.isFinite(target)) {
        if (op === '>=') return numericValue >= target;
        if (op === '<=') return numericValue <= target;
        if (op === '>') return numericValue > target;
        if (op === '<') return numericValue < target;
        return Math.abs(numericValue - target) < 0.051;
      }
    }

    const plusMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*\+$/);
    if (plusMatch) {
      const target = Number(plusMatch[1]);
      if (Number.isFinite(target)) return numericValue >= target;
    }

    const rangeMatch = q.match(/^(-?\d+(?:\.\d+)?)\s*(?:\.\.|-)\s*(-?\d+(?:\.\d+)?)$/);
    if (rangeMatch) {
      const min = Number(rangeMatch[1]);
      const max = Number(rangeMatch[2]);
      if (Number.isFinite(min) && Number.isFinite(max)) {
        return numericValue >= Math.min(min, max) && numericValue <= Math.max(min, max);
      }
    }
  }

  const normalizedHay = normalizeSearchDigits(
    textValue === null || textValue === undefined ? '' : String(textValue)
  )
    .toLowerCase()
    .trim();

  return normalizedHay.includes(q);
}

export function compareSortValues(
  a: string | number | null | undefined,
  b: string | number | null | undefined,
  direction: SortDirection
): number {
  const aMissing = a === null || a === undefined || a === '';
  const bMissing = b === null || b === undefined || b === '';
  if (aMissing && bMissing) return 0;
  if (aMissing) return 1;
  if (bMissing) return -1;

  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number' && Number.isFinite(a) && Number.isFinite(b)) {
    cmp = a - b;
  } else {
    cmp = String(a).localeCompare(String(b), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  }

  return direction === 'asc' ? cmp : -cmp;
}

export function filterAndSortRecords<T>(
  rows: readonly T[],
  columns: readonly TableColumnDef<T>[],
  columnFilters: Record<string, string>,
  sortState: SortState | null
): T[] {
  const activeFilterEntries = Object.entries(columnFilters)
    .map(([key, val]) => ({
      col: columns.find((c) => c.key === key),
      query: val,
    }))
    .filter((entry): entry is { col: TableColumnDef<T>; query: string } =>
      Boolean(entry.col && entry.query.trim() !== '')
    );

  const filtered =
    activeFilterEntries.length === 0
      ? [...rows]
      : rows.filter((row) =>
          activeFilterEntries.every(({ col, query }) =>
            matchesColumnQuery(
              col.searchValue(row),
              query,
              col.numericSearchValue ? col.numericSearchValue(row) : undefined
            )
          )
        );

  if (!sortState) return filtered;
  const sortCol = columns.find((c) => c.key === sortState.columnKey);
  if (!sortCol) return filtered;

  return filtered
    .map((row, idx) => ({ row, idx }))
    .sort((a, b) => {
      const cmp = compareSortValues(
        sortCol.sortValue(a.row),
        sortCol.sortValue(b.row),
        sortState.direction
      );
      return cmp !== 0 ? cmp : a.idx - b.idx;
    })
    .map((item) => item.row);
}
