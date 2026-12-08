import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, FileText, RefreshCw } from 'lucide-react';
import {
  extractUsgsDetailTelemetry,
  isValidUsgsEventId,
  type UsgsDetailTelemetry,
  type UsgsGeoJsonDetail,
  type UsgsProductContent,
} from '../core/usgsDetail';
import type { EarthquakeEvent, SourceRecord } from '../core/types';
import { formatDateTime, formatNum, getAlertTierColors, type Lang } from '../i18n';
import { DataTable, type DataTableColumn } from './DataTable';

interface UsgsDetailPanelProps {
  lang: Lang;
  event: EarthquakeEvent;
}

interface UsgsDetailApiResponse {
  eventId: string;
  externalEventId: string;
  sourceRecordId: string;
  cached: boolean;
  detail: UsgsGeoJsonDetail;
  telemetry: UsgsDetailTelemetry;
}

function formatBytes(bytes: number | null, lang: Lang): string {
  if (bytes === null || !Number.isFinite(bytes)) return '—';
  if (bytes < 1024) return `${formatNum(bytes, lang)} B`;
  if (bytes < 1024 * 1024) return `${formatNum(bytes / 1024, lang, 1)} KB`;
  return `${formatNum(bytes / (1024 * 1024), lang, 2)} MB`;
}

export const UsgsDetailPanel: React.FC<UsgsDetailPanelProps> = ({ lang, event }) => {
  const usgsSource: SourceRecord | undefined = event.sourceRecords.find(
    (s) => s.agency === 'USGS' && isValidUsgsEventId(s.externalEventId)
  );

  const [detail, setDetail] = useState<UsgsGeoJsonDetail | null>(usgsSource?.usgsDetail ?? null);
  const [cached, setCached] = useState<boolean>(Boolean(usgsSource?.usgsDetail));
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedProductType, setSelectedProductType] = useState<string>('');

  const loadDetail = useCallback(
    async (forceRefresh = false) => {
      if (!usgsSource) return;
      setLoading(true);
      setError(null);
      try {
        const suffix = forceRefresh ? '?refresh=1' : '';
        const res = await fetch(`/api/v1/events/${encodeURIComponent(event.eventId)}/usgs-detail${suffix}`);
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(body.error || `HTTP ${res.status}`);
        }
        const data = (await res.json()) as UsgsDetailApiResponse;
        setDetail(data.detail);
        setCached(data.cached);
        setSelectedProductType((prev) =>
          prev && data.detail.products[prev] ? prev : data.detail.productTypes[0] ?? ''
        );
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : lang === 'fa'
              ? 'دریافت جزئیات USGS ناموفق بود'
              : 'Unable to load USGS GeoJSON Detail feed'
        );
      } finally {
        setLoading(false);
      }
    },
    [event.eventId, usgsSource, lang]
  );

  useEffect(() => {
    if (!usgsSource) {
      setDetail(null);
      setError(null);
      return;
    }
    if (usgsSource.usgsDetail) {
      setDetail(usgsSource.usgsDetail);
      setCached(true);
      setSelectedProductType(usgsSource.usgsDetail.productTypes[0] ?? '');
      return;
    }
    setDetail(null);
    void loadDetail(false);
  }, [event.eventId, usgsSource, loadDetail]);

  if (!usgsSource) return null;

  const telemetry = detail ? extractUsgsDetailTelemetry(detail) : null;
  const activeProductType =
    detail && selectedProductType && detail.products[selectedProductType]
      ? selectedProductType
      : detail?.productTypes[0] ?? '';
  const activeProducts = detail && activeProductType ? detail.products[activeProductType] ?? [] : [];

  const alertColors = detail?.properties.alert ? getAlertTierColors(detail.properties.alert) : null;

  type PropRow = { key: string; value: string };
  const propertyColumns = useMemo<DataTableColumn<PropRow>[]>(
    () => [
      {
        key: 'key',
        header: lang === 'fa' ? 'کلید ویژگی' : 'Property',
        sortValue: (r) => r.key,
        searchValue: (r) => r.key,
        cellClassName: 'font-mono text-[11px] text-[var(--ink-secondary)]',
        render: (r) => r.key,
      },
      {
        key: 'value',
        header: lang === 'fa' ? 'مقدار' : 'Value',
        align: 'end',
        sortValue: (r) => {
          const num = Number(r.value);
          return r.value !== '' && Number.isFinite(num) ? num : r.value;
        },
        searchValue: (r) => r.value,
        numericSearchValue: (r) => {
          const num = Number(r.value);
          return r.value !== '' && Number.isFinite(num) ? num : null;
        },
        cellClassName: 'font-mono text-[11px] text-[var(--ink-primary)]',
        render: (r) => (
          <span className="break-all" title={r.value}>
            {r.value}
          </span>
        ),
      },
    ],
    [lang]
  );

  const contentColumns = useMemo<DataTableColumn<UsgsProductContent>[]>(
    () => [
      {
        key: 'path',
        header: lang === 'fa' ? 'فایل خروجی' : 'File Path',
        sortValue: (c) => c.path,
        searchValue: (c) => c.path,
        cellClassName: 'font-mono text-[11px]',
        render: (c) => (
          <a
            href={c.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 text-[var(--accent-seismic)] hover:underline"
          >
            <FileText className="w-3 h-3 shrink-0" />
            <span>{c.path}</span>
          </a>
        ),
      },
      {
        key: 'contentType',
        header: lang === 'fa' ? 'نوع MIME' : 'MIME Type',
        sortValue: (c) => c.contentType,
        searchValue: (c) => c.contentType,
        cellClassName: 'font-mono text-[10px] text-[var(--ink-secondary)] whitespace-nowrap',
        render: (c) => c.contentType,
      },
      {
        key: 'length',
        header: lang === 'fa' ? 'اندازه' : 'Size',
        align: 'end',
        sortValue: (c) => c.length ?? -1,
        searchValue: (c) => formatBytes(c.length, lang),
        numericSearchValue: (c) => c.length ?? null,
        cellClassName: 'font-mono text-[10px] text-[var(--ink-secondary)] whitespace-nowrap',
        render: (c) => formatBytes(c.length, lang),
      },
    ],
    [lang]
  );

  return (
    <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
              {lang === 'fa'
                ? 'جزئیات رسمی USGS GeoJSON Detail (محصولات ComCat)'
                : 'USGS GeoJSON Detail Specification & Products (geojson_detail.php)'}
            </h3>
            <span className="font-mono text-xs font-semibold text-[var(--accent-seismic)]">
              {usgsSource.externalEventId}
            </span>
          </div>
          <p className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
            {lang === 'fa'
              ? 'متادیتای کامل Feature، پارامترهای کیفیت مکان‌یابی (nst/gap/dmin/rms) و محصولات contributed از ComCat'
              : 'Full GeoJSON Feature properties, hypocenter quality metrics (nst, gap, dmin, rms), and ComCat products'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {detail?.properties.url && (
            <a
              href={detail.properties.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)]"
            >
              {lang === 'fa' ? 'صفحه USGS' : 'USGS Page'}
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
          <button
            type="button"
            onClick={() => void loadDetail(true)}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            {lang === 'fa' ? 'به‌روزرسانی از USGS' : 'Refresh Detail'}
          </button>
        </div>
      </div>

      {loading && !detail ? (
        <div className="p-5 space-y-3" aria-busy="true">
          <div className="h-5 w-1/3 rounded bg-[var(--bg-subtle)] animate-pulse" />
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-14 rounded bg-[var(--bg-subtle)] animate-pulse" />
            ))}
          </div>
        </div>
      ) : error && !detail ? (
        <div className="p-4 text-xs flex flex-wrap items-center justify-between gap-2 text-amber-800 dark:text-amber-300 bg-amber-50/70 dark:bg-amber-950/20">
          <span>
            {lang === 'fa'
              ? `خطا در دریافت خوراک جزئیات USGS (${error}). پارامترهای خلاصه همچنان در جدول بالا موجود است.`
              : `Unable to retrieve live USGS Detail feed (${error}). Summary parameters remain available above.`}
          </span>
          <button
            type="button"
            onClick={() => void loadDetail(true)}
            className="px-2.5 py-1 rounded border border-amber-400/50 bg-[var(--bg-surface)] text-[var(--ink-primary)] font-medium"
          >
            {lang === 'fa' ? 'تلاش مجدد' : 'Retry'}
          </button>
        </div>
      ) : detail ? (
        <div className="p-4 space-y-5">
          {/* Top GeoJSON Detail Properties Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
            <div className="border border-[var(--border-hairline)] rounded p-2.5 bg-[var(--bg-canvas)]">
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'شبکه / وضعیت' : 'Net · Status'}
              </div>
              <div className="mt-1 font-mono font-semibold text-[var(--ink-primary)]">
                {(detail.properties.net ?? 'us').toUpperCase()} · {detail.properties.status ?? '—'}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
                sig: {detail.properties.sig !== null ? formatNum(detail.properties.sig, lang) : '—'}
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] rounded p-2.5 bg-[var(--bg-canvas)]">
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'هشدار PAGER / سونامی' : 'PAGER / Tsunami'}
              </div>
              <div className="mt-1 font-mono font-semibold flex items-center gap-1.5">
                {alertColors && detail.properties.alert ? (
                  <span className={`px-1.5 py-0.5 rounded border text-[11px] uppercase ${alertColors.bg} ${alertColors.text} ${alertColors.border}`}>
                    {detail.properties.alert}
                  </span>
                ) : (
                  <span className="text-[var(--ink-primary)]">—</span>
                )}
                <span className="text-[11px] text-[var(--ink-secondary)]">
                  · T:{detail.properties.tsunami}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
                {cached ? (lang === 'fa' ? 'ذخیره محلی' : 'Cached') : (lang === 'fa' ? 'زنده' : 'Live')}
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] rounded p-2.5 bg-[var(--bg-canvas)]">
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'ایستگاه (nst) / شکاف (gap)' : 'Stations (nst) / Gap'}
              </div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--ink-primary)]">
                {detail.properties.nst !== null ? formatNum(detail.properties.nst, lang) : '—'} /{' '}
                {detail.properties.gap !== null ? `${formatNum(detail.properties.gap, lang, 0)}°` : '—'}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
                phases: {telemetry?.numPhasesUsed !== null && telemetry?.numPhasesUsed !== undefined ? formatNum(telemetry.numPhasesUsed, lang) : '—'}
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] rounded p-2.5 bg-[var(--bg-canvas)]">
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'فاصله کمینه (dmin) / RMS' : 'Min Dist (dmin) / RMS'}
              </div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--ink-primary)]">
                {detail.properties.dmin !== null ? `${formatNum(detail.properties.dmin, lang, 2)}°` : '—'} ·{' '}
                {detail.properties.rms !== null ? `${formatNum(detail.properties.rms, lang, 2)}s` : '—'}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
                ±H:{telemetry?.horizontalErrorKm !== null && telemetry?.horizontalErrorKm !== undefined ? `${telemetry.horizontalErrorKm.toFixed(1)}km` : '—'} · ±Z:{telemetry?.verticalErrorKm !== null && telemetry?.verticalErrorKm !== undefined ? `${telemetry.verticalErrorKm.toFixed(1)}km` : '—'}
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] rounded p-2.5 bg-[var(--bg-canvas)]">
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'گزارش مردمی (DYFI)' : 'DYFI (felt / cdi)'}
              </div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--ink-primary)]">
                {detail.properties.felt !== null ? formatNum(detail.properties.felt, lang) : '0'} /{' '}
                {detail.properties.cdi !== null ? formatNum(detail.properties.cdi, lang, 1) : '—'}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)]">
                ShakeMap MMI: {detail.properties.mmi !== null ? formatNum(detail.properties.mmi, lang, 1) : '—'}
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] rounded p-2.5 bg-[var(--bg-canvas)]">
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'به‌روزرسانی فید' : 'Feed Updated'}
              </div>
              <div className="mt-1 font-mono tabular-nums font-semibold text-[var(--ink-primary)] truncate">
                {detail.properties.updated
                  ? formatDateTime(new Date(detail.properties.updated).toISOString(), lang)
                  : '—'}
              </div>
              <div className="mt-0.5 font-mono text-[10px] text-[var(--ink-secondary)] truncate">
                [{detail.geometry.longitude.toFixed(3)}, {detail.geometry.latitude.toFixed(3)}, {detail.geometry.depthKm.toFixed(1)}km]
              </div>
            </div>
          </div>

          {/* ComCat IDs, Sources & Types */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs border border-[var(--border-hairline)] rounded p-3 bg-[var(--bg-canvas)]">
            <div>
              <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'شناسه‌های مرتبط (ids):' : 'Associated IDs (ids):'}
              </span>
              <div className="mt-1 font-mono text-[11px] text-[var(--ink-primary)] break-all">
                {detail.properties.idsList.length > 0 ? detail.properties.idsList.join(', ') : detail.id}
              </div>
            </div>
            <div>
              <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'شبکه‌های مشارکت‌کننده (sources):' : 'Contributing Sources (sources):'}
              </span>
              <div className="mt-1 font-mono text-[11px] text-[var(--ink-primary)]">
                {detail.properties.sourcesList.length > 0 ? detail.properties.sourcesList.join(', ') : 'us'}
              </div>
            </div>
            <div>
              <span className="text-[11px] font-medium text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'انواع محصول (types):' : 'Available Types (types):'}
              </span>
              <div className="mt-1 font-mono text-[11px] text-[var(--ink-primary)] break-words">
                {detail.properties.typesList.length > 0 ? detail.properties.typesList.join(', ') : '—'}
              </div>
            </div>
          </div>

          {/* Contributed Products Explorer */}
          {detail.productTypes.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[var(--ink-secondary)]">
                  {lang === 'fa'
                    ? `محصولات ثبت‌شده در ComCat (${formatNum(detail.productTypes.length, lang)} دسته)`
                    : `Contributed ComCat Products (${detail.productTypes.length} types)`}
                </h4>
                <div className="flex flex-wrap gap-1">
                  {detail.productTypes.map((pType) => {
                    const isSelected = pType === activeProductType;
                    return (
                      <button
                        key={pType}
                        type="button"
                        onClick={() => setSelectedProductType(pType)}
                        className={`px-2.5 py-1 text-[11px] font-mono rounded border transition-colors ${
                          isSelected
                            ? 'border-[var(--accent-seismic)] bg-teal-50/70 dark:bg-teal-950/40 text-[var(--accent-seismic)] font-semibold'
                            : 'border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {pType} ({detail.products[pType].length})
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-3">
                {activeProducts.map((prod, idx) => {
                  const propRows = Object.entries(prod.properties).map(([key, value]) => ({
                    key,
                    value,
                  }));
                  return (
                    <div
                      key={`${prod.id}-${idx}`}
                      className="border border-[var(--border-hairline)] rounded-md bg-[var(--bg-canvas)] overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 text-xs">
                        <div className="flex flex-wrap items-center gap-2 font-mono">
                          <span className="font-semibold text-[var(--ink-primary)]">
                            {prod.source.toUpperCase()} · {prod.code}
                          </span>
                          <span className="text-[var(--ink-secondary)]">
                            preferredWeight={prod.preferredWeight}
                          </span>
                          <span className="text-[var(--ink-secondary)]">· {prod.status}</span>
                          {idx === 0 && (
                            <span className="font-sans text-[11px] font-semibold text-[var(--accent-seismic)]">
                              {lang === 'fa' ? '(محصول ترجیحی)' : '(Preferred)'}
                            </span>
                          )}
                        </div>
                        {prod.updateTime && (
                          <span className="font-mono text-[11px] text-[var(--ink-secondary)]">
                            {formatDateTime(new Date(prod.updateTime).toISOString(), lang)}
                          </span>
                        )}
                      </div>

                      <div className="p-3 grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs">
                        {propRows.length > 0 && (
                          <div className="lg:col-span-6 space-y-1.5">
                            <div className="text-[11px] font-medium text-[var(--ink-secondary)]">
                              {lang === 'fa' ? 'ویژگی‌های محصول (properties)' : 'Product Properties'} ({propRows.length})
                            </div>
                            <div className="border border-[var(--border-hairline)] rounded overflow-hidden bg-[var(--bg-surface)]">
                              <DataTable
                                lang={lang}
                                rows={propRows}
                                columns={propertyColumns}
                                getRowKey={(r) => r.key}
                                maxHeightClassName="max-h-56"
                                compact
                              />
                            </div>
                          </div>
                        )}

                        <div className={propRows.length > 0 ? 'lg:col-span-6 space-y-1.5' : 'lg:col-span-12 space-y-1.5'}>
                          <div className="text-[11px] font-medium text-[var(--ink-secondary)]">
                            {lang === 'fa'
                              ? `فایل‌های خروجی (${formatNum(prod.contents.length, lang)})`
                              : `Product Contents (${prod.contents.length} files)`}
                          </div>
                          {prod.contents.length === 0 ? (
                            <div className="text-[11px] text-[var(--ink-secondary)]">
                              {lang === 'fa' ? 'فایل قابل دانلود ثبت نشده است.' : 'No downloadable content artifacts listed.'}
                            </div>
                          ) : (
                            <div className="border border-[var(--border-hairline)] rounded overflow-hidden bg-[var(--bg-surface)]">
                              <DataTable
                                lang={lang}
                                rows={prod.contents}
                                columns={contentColumns}
                                getRowKey={(c) => c.path}
                                maxHeightClassName="max-h-56"
                                compact
                              />
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
};
