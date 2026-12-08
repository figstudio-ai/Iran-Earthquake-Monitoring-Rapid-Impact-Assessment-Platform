import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCcw } from 'lucide-react';
import {
  filterAndSortRecords,
  type SortState,
  type TableColumnDef,
} from '../core/tableUtils';
import { formatNum, type Lang } from '../i18n';

export interface DataTableColumn<T> extends TableColumnDef<T> {
  header: string;
  align?: 'start' | 'end';
  headerClassName?: string;
  cellClassName?: string;
  searchPlaceholder?: string;
  render: (row: T) => React.ReactNode;
}

interface DataTableProps<T> {
  lang: Lang;
  rows: readonly T[];
  columns: DataTableColumn<T>[];
  getRowKey: (row: T, index: number) => string;
  onRowClick?: (row: T) => void;
  getRowClassName?: (row: T) => string;
  emptyMessage?: string;
  maxHeightClassName?: string;
  defaultSort?: SortState | null;
  stickyHeader?: boolean;
  compact?: boolean;
  onProcessedRowsChange?: (rows: T[]) => void;
  tableClassName?: string;
}

export function DataTable<T>({
  lang,
  rows,
  columns,
  getRowKey,
  onRowClick,
  getRowClassName,
  emptyMessage,
  maxHeightClassName,
  defaultSort = null,
  stickyHeader = true,
  compact = false,
  onProcessedRowsChange,
  tableClassName = '',
}: DataTableProps<T>) {
  const [sortState, setSortState] = useState<SortState | null>(defaultSort);
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});

  const processedRows = useMemo(
    () => filterAndSortRecords(rows, columns, columnFilters, sortState),
    [rows, columns, columnFilters, sortState]
  );

  useEffect(() => {
    if (onProcessedRowsChange) {
      onProcessedRowsChange(processedRows);
    }
  }, [processedRows, onProcessedRowsChange]);

  const activeFiltersCount = useMemo(
    () => Object.values(columnFilters).filter((v) => v.trim() !== '').length,
    [columnFilters]
  );

  const toggleSort = (columnKey: string) => {
    setSortState((prev) => {
      if (!prev || prev.columnKey !== columnKey) {
        return { columnKey, direction: 'asc' };
      }
      if (prev.direction === 'asc') {
        return { columnKey, direction: 'desc' };
      }
      return null;
    });
  };

  const resetTableControls = () => {
    setColumnFilters({});
    setSortState(defaultSort);
  };

  const cellPad = compact ? 'py-2 px-2.5' : 'py-2.5 px-3';
  const showMetaBar = activeFiltersCount > 0 || (sortState !== null && sortState !== defaultSort);

  return (
    <div className="w-full">
      {showMetaBar && (
        <div className="no-print flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-[11px]">
          <span className="font-mono tabular-nums text-[var(--ink-secondary)]">
            {lang === 'fa'
              ? `نمایش ${formatNum(processedRows.length, lang)} از ${formatNum(rows.length, lang)} رکورد`
              : `Showing ${formatNum(processedRows.length, lang)} of ${formatNum(rows.length, lang)} records`}
          </span>
          <button
            type="button"
            onClick={resetTableControls}
            className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-seismic)] hover:underline"
          >
            <RotateCcw className="w-3 h-3" />
            {lang === 'fa' ? 'بازنشانی مرتب‌سازی و فیلتر ستون‌ها' : 'Reset column filters & sort'}
          </button>
        </div>
      )}

      <div className={`overflow-x-auto ${maxHeightClassName ?? ''}`}>
        <table className={`w-full text-xs border-collapse ${tableClassName}`}>
          <thead
            className={`bg-[var(--bg-subtle)] text-[var(--ink-secondary)] ${
              stickyHeader ? 'sticky top-0 z-10' : ''
            }`}
          >
            {/* Row 1: Sortable Column Headers */}
            <tr className="border-b border-[var(--border-hairline)]">
              {columns.map((col) => {
                const isSorted = sortState?.columnKey === col.key;
                const ariaSort = isSorted
                  ? sortState.direction === 'asc'
                    ? 'ascending'
                    : 'descending'
                  : 'none';
                const alignEnd = col.align === 'end';
                return (
                  <th
                    key={col.key}
                    scope="col"
                    aria-sort={ariaSort}
                    className={`${compact ? 'py-2 px-2.5' : 'py-2.5 px-3'} font-medium whitespace-nowrap ${
                      alignEnd ? 'text-end' : 'text-start'
                    } ${col.headerClassName ?? ''}`}
                  >
                    <button
                      type="button"
                      onClick={() => toggleSort(col.key)}
                      title={
                        lang === 'fa'
                          ? `مرتب‌سازی بر اساس ${col.header}`
                          : `Sort by ${col.header}`
                      }
                      className={`inline-flex items-center gap-1 font-medium transition-colors rounded focus-visible:outline-2 focus-visible:outline-[var(--accent-seismic)] ${
                        alignEnd ? 'flex-row-reverse' : ''
                      } ${
                        isSorted
                          ? 'text-[var(--accent-seismic)] font-semibold'
                          : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      <span>{col.header}</span>
                      {isSorted ? (
                        sortState.direction === 'asc' ? (
                          <ArrowUp className="w-3 h-3 shrink-0" aria-hidden="true" />
                        ) : (
                          <ArrowDown className="w-3 h-3 shrink-0" aria-hidden="true" />
                        )
                      ) : (
                        <ArrowUpDown className="w-3 h-3 opacity-45 shrink-0" aria-hidden="true" />
                      )}
                    </button>
                  </th>
                );
              })}
            </tr>

            {/* Row 2: Per-Column Search Inputs */}
            <tr className="no-print border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/80">
              {columns.map((col) => (
                <th key={`${col.key}-search`} className="px-2 py-1.5 font-normal">
                  <input
                    type="search"
                    value={columnFilters[col.key] ?? ''}
                    onChange={(e) =>
                      setColumnFilters((prev) => ({
                        ...prev,
                        [col.key]: e.target.value,
                      }))
                    }
                    placeholder={
                      col.searchPlaceholder ??
                      (lang === 'fa' ? 'فیلتر...' : 'Filter...')
                    }
                    aria-label={
                      lang === 'fa'
                        ? `جست‌وجو در ستون ${col.header}`
                        : `Search ${col.header} column`
                    }
                    className="w-full min-w-[68px] px-2 py-1 text-[11px] font-normal rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] placeholder:text-[var(--ink-secondary)]/70 focus:outline-none focus:border-[var(--accent-seismic)]"
                  />
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-[var(--border-hairline)]">
            {processedRows.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="py-8 px-4 text-center text-[var(--ink-secondary)]"
                >
                  {emptyMessage ??
                    (lang === 'fa'
                      ? 'رکوردی مطابق با جست‌وجوی ستون‌ها یافت نشد.'
                      : 'No records matched the column filters.')}
                </td>
              </tr>
            ) : (
              processedRows.map((row, idx) => (
                <tr
                  key={getRowKey(row, idx)}
                  onClick={onRowClick ? () => onRowClick(row) : undefined}
                  className={`${
                    onRowClick ? 'cursor-pointer' : ''
                  } hover:bg-[var(--bg-subtle)]/60 transition-colors ${
                    getRowClassName ? getRowClassName(row) : ''
                  }`}
                >
                  {columns.map((col) => (
                    <td
                      key={col.key}
                      className={`${cellPad} ${
                        col.align === 'end' ? 'text-end' : 'text-start'
                      } ${col.cellClassName ?? ''}`}
                    >
                      {col.render(row)}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
