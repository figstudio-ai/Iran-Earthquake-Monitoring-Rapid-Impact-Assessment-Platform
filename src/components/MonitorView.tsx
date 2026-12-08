import React, { useMemo, useState } from 'react';
import { Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { PRESET_CUSTOM_FDSN_ADAPTORS } from '../core/fdsnAdaptors';
import type {
  AlertTier,
  EarthquakeEvent,
  FdsnWireFormat,
  PreferredSolution,
  SourceAgency,
  SourceHealthStatus,
} from '../core/types';
import { formatDateTime, formatNum, getAlertTierColors, getMmiRoman, STRINGS, type Lang } from '../i18n';
import { DataTable, type DataTableColumn } from './DataTable';
import { IranWebGisMap } from './IranWebGisMap';
import { MapLayerSelector, type MonitorOverlayLayer } from './MapLayerSelector';

export interface EventSummaryItem {
  eventId: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  latestRevision: number;
  latestReleaseId: string;
  status: EarthquakeEvent['status'];
  isReplay: boolean;
  replayScenarioId?: string;
  preferred: PreferredSolution;
  sourceCount: number;
  agencies: SourceAgency[];
  alertTier: AlertTier;
  maxMmi: number;
  maxPgaG: number;
  exposedPopViPlus: number;
  directLossMillionUsd: number;
  expectedFatalities: number;
}

interface MonitorViewProps {
  lang: Lang;
  events: EventSummaryItem[];
  selectedEventId: string | null;
  selectedFullEvent: EarthquakeEvent | null;
  sourceHealth: SourceHealthStatus[];
  loading: boolean;
  onSelectEvent: (eventId: string) => void;
  onOpenEventDetail: (eventId: string) => void;
  onOpenHistoricalArchive: () => void;
  onAddFdsnAdaptor?: (payload: {
    agency: string;
    labelEn: string;
    endpointUrl: string;
    format: FdsnWireFormat;
    minMagnitude: number;
  }) => Promise<{ ok: boolean; error?: string }>;
  onRemoveFdsnAdaptor?: (agency: string) => Promise<void>;
}

export const MonitorView: React.FC<MonitorViewProps> = ({
  lang,
  events,
  selectedEventId,
  selectedFullEvent,
  sourceHealth,
  loading,
  onSelectEvent,
  onOpenEventDetail,
  onOpenHistoricalArchive,
  onAddFdsnAdaptor,
  onRemoveFdsnAdaptor,
}) => {
  const t = STRINGS[lang];
  const [search, setSearch] = useState('');
  const [minMag, setMinMag] = useState<number>(0);
  const [tierFilter, setTierFilter] = useState<'all' | AlertTier>('all');
  const [previewLayer, setPreviewLayer] = useState<MonitorOverlayLayer>('mmi');

  const [showAddAdaptor, setShowAddAdaptor] = useState(false);
  const [adaptorAgency, setAdaptorAgency] = useState('');
  const [adaptorLabel, setAdaptorLabel] = useState('');
  const [adaptorUrl, setAdaptorUrl] = useState('');
  const [adaptorFormat, setAdaptorFormat] = useState<FdsnWireFormat>('text');
  const [adaptorMinMag, setAdaptorMinMag] = useState(3.0);
  const [adaptorSubmitting, setAdaptorSubmitting] = useState(false);
  const [adaptorError, setAdaptorError] = useState<string | null>(null);

  const handleSubmitAdaptor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onAddFdsnAdaptor) return;
    setAdaptorError(null);
    setAdaptorSubmitting(true);
    try {
      const res = await onAddFdsnAdaptor({
        agency: adaptorAgency,
        labelEn: adaptorLabel,
        endpointUrl: adaptorUrl,
        format: adaptorFormat,
        minMagnitude: adaptorMinMag,
      });
      if (!res.ok) {
        setAdaptorError(res.error || 'Failed to register FDSN adaptor');
      } else {
        setAdaptorAgency('');
        setAdaptorLabel('');
        setAdaptorUrl('');
        setShowAddAdaptor(false);
      }
    } finally {
      setAdaptorSubmitting(false);
    }
  };

  const filteredEvents = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (ev.isReplay) return false;
      if (ev.preferred.magnitude < minMag) return false;
      if (tierFilter !== 'all' && ev.alertTier !== tierFilter) return false;
      if (q) {
        const hay = [
          ev.eventId,
          ev.preferred.regionEn,
          ev.preferred.regionFa,
          ev.preferred.provinceEn,
          ev.preferred.provinceFa,
          ev.agencies.join(' '),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [events, search, minMag, tierFilter]);

  const peakMag = useMemo(() => {
    if (filteredEvents.length === 0) return 0;
    return Math.max(...filteredEvents.map((e) => e.preferred.magnitude));
  }, [filteredEvents]);

  const totalExposedViPlus = useMemo(() => {
    return filteredEvents.reduce((sum, e) => sum + e.exposedPopViPlus, 0);
  }, [filteredEvents]);

  const connectedFeeds = useMemo(() => {
    return sourceHealth.filter((s) => s.status === 'connected').length;
  }, [sourceHealth]);

  const activeRelease = useMemo(() => {
    if (!selectedFullEvent) return null;
    return (
      selectedFullEvent.releases.find((r) => r.releaseId === selectedFullEvent.latestReleaseId) ??
      selectedFullEvent.releases[selectedFullEvent.releases.length - 1] ??
      null
    );
  }, [selectedFullEvent]);

  const activeShakeMap = useMemo(() => {
    if (!selectedFullEvent) return null;
    return (
      selectedFullEvent.shakeMaps.find((s) => s.productId === activeRelease?.shakeMapProductId) ??
      selectedFullEvent.shakeMaps[selectedFullEvent.shakeMaps.length - 1] ??
      null
    );
  }, [selectedFullEvent, activeRelease]);

  const activeImpact = useMemo(() => {
    if (!selectedFullEvent) return null;
    return (
      selectedFullEvent.impacts.find((i) => i.productId === activeRelease?.impactProductId) ??
      selectedFullEvent.impacts[selectedFullEvent.impacts.length - 1] ??
      null
    );
  }, [selectedFullEvent, activeRelease]);

  const selectedSummary = useMemo(() => {
    if (!selectedEventId) return null;
    return events.find((e) => e.eventId === selectedEventId) ?? null;
  }, [events, selectedEventId]);

  const resetAllFilters = () => {
    setSearch('');
    setMinMag(0);
    setTierFilter('all');
  };

  const tierRank: Record<AlertTier, number> = { green: 1, yellow: 2, orange: 3, red: 4 };

  const catalogColumns = useMemo<DataTableColumn<EventSummaryItem>[]>(
    () => [
      {
        key: 'eventId',
        header: t.colEventId,
        sortValue: (ev) => ev.eventId,
        searchValue: (ev) => `${ev.eventId} ${ev.agencies.join(' ')} R${ev.latestRevision}`,
        searchPlaceholder: 'EQ / USGS...',
        cellClassName: 'whitespace-nowrap',
        render: (ev) => (
          <div>
            <div className="font-mono font-semibold text-[var(--ink-primary)]">{ev.eventId}</div>
            <div className="text-[11px] font-mono text-[var(--ink-secondary)]">
              {ev.agencies.join('/')} · R{ev.latestRevision}
            </div>
          </div>
        ),
      },
      {
        key: 'mag',
        header: t.colMag,
        align: 'end',
        sortValue: (ev) => ev.preferred.magnitude,
        searchValue: (ev) => `${ev.preferred.magnitude.toFixed(1)} ${ev.preferred.depthKm}`,
        numericSearchValue: (ev) => ev.preferred.magnitude,
        searchPlaceholder: '>=4.5',
        cellClassName: 'whitespace-nowrap font-mono tabular-nums',
        render: (ev) => (
          <div>
            <div className="text-sm font-bold text-[var(--ink-primary)]">
              M {formatNum(ev.preferred.magnitude, lang, 1)}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {formatNum(ev.preferred.depthKm, lang, 1)} km
            </div>
          </div>
        ),
      },
      {
        key: 'region',
        header: t.colRegion,
        sortValue: (ev) => (lang === 'fa' ? ev.preferred.regionFa : ev.preferred.regionEn),
        searchValue: (ev) =>
          `${ev.preferred.regionEn} ${ev.preferred.regionFa} ${ev.preferred.provinceEn} ${ev.preferred.provinceFa}`,
        searchPlaceholder: lang === 'fa' ? 'منطقه / استان...' : 'Region...',
        cellClassName: 'max-w-[190px]',
        render: (ev) => (
          <div>
            <div className="font-semibold text-[var(--ink-primary)] truncate" title={lang === 'fa' ? ev.preferred.regionFa : ev.preferred.regionEn}>
              {lang === 'fa' ? ev.preferred.regionFa : ev.preferred.regionEn}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)] truncate">
              {lang === 'fa' ? ev.preferred.provinceFa : ev.preferred.provinceEn} · MMI {getMmiRoman(ev.maxMmi)}
            </div>
          </div>
        ),
      },
      {
        key: 'tier',
        header: t.colImpact,
        sortValue: (ev) => tierRank[ev.alertTier] ?? 0,
        searchValue: (ev) => `${ev.alertTier} ${t.tiers[ev.alertTier]}`,
        searchPlaceholder: lang === 'fa' ? 'سطح...' : 'Tier...',
        cellClassName: 'whitespace-nowrap',
        render: (ev) => {
          const tierStyle = getAlertTierColors(ev.alertTier);
          return (
            <div className="flex flex-col items-start gap-1">
              <span
                className={`text-[11px] font-medium px-2 py-0.5 rounded border ${tierStyle.bg} ${tierStyle.text} ${tierStyle.border} whitespace-nowrap`}
              >
                {t.tiers[ev.alertTier]}
              </span>
              <span className="text-[10px] font-mono text-[var(--ink-secondary)]">
                {formatDateTime(ev.preferred.originTimeUtc, lang)}
              </span>
            </div>
          );
        },
      },
      {
        key: 'inspect',
        header: lang === 'fa' ? 'بررسی' : 'Inspect',
        align: 'end',
        sortValue: (ev) => ev.preferred.originTimeUtc,
        searchValue: (ev) => `${ev.eventId} ${ev.status} ${ev.preferred.originTimeUtc}`,
        searchPlaceholder: lang === 'fa' ? 'وضعیت...' : 'Status...',
        cellClassName: 'whitespace-nowrap',
        render: (ev) => (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenEventDetail(ev.eventId);
            }}
            className="text-xs font-medium text-[var(--accent-seismic)] hover:underline whitespace-nowrap"
          >
            {lang === 'fa' ? 'جزئیات کامل' : 'Inspect'}
          </button>
        ),
      },
    ],
    [lang, t.colEventId, t.colMag, t.colRegion, t.colImpact, t.tiers, onOpenEventDetail]
  );

  return (
    <div className="space-y-6">
      {/* 4-Column KPI Strip */}
      <section aria-label="Platform Summary Metrics" className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
          <div className="text-xs font-medium text-[var(--ink-secondary)]">{t.kpiEvents}</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
            {formatNum(filteredEvents.length, lang)}
          </div>
          <div className="mt-1 text-xs text-[var(--ink-secondary)]">
            {lang === 'fa' ? 'کاتالوگ ملی یکپارچه' : 'Unified National Catalog'}
          </div>
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
          <div className="text-xs font-medium text-[var(--ink-secondary)]">{t.kpiMaxMag}</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
            M {formatNum(peakMag, lang, 1)}
          </div>
          <div className="mt-1 text-xs text-[var(--ink-secondary)]">
            {lang === 'fa' ? 'بیشینه در فیلتر فعال' : 'Maximum in active view'}
          </div>
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
          <div className="text-xs font-medium text-[var(--ink-secondary)]">{t.kpiExposed}</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
            {formatNum(totalExposedViPlus, lang)}
          </div>
          <div className="mt-1 text-xs text-[var(--ink-secondary)]">
            {lang === 'fa' ? 'مجموع برآوردی مدل‌محور' : 'Aggregate model estimate'}
          </div>
        </div>

        <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
          <div className="text-xs font-medium text-[var(--ink-secondary)]">{t.kpiActiveFeeds}</div>
          <div className="mt-1.5 text-2xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
            {formatNum(connectedFeeds, lang)} / {formatNum(sourceHealth.length, lang)}
          </div>
          <div className="mt-1 text-xs text-[var(--ink-secondary)]">
            USGS · EMSC · GFZ FDSN
          </div>
        </div>
      </section>

      {/* Main Split: WebGIS Map + Event Catalog */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Map Column (7 cols on XL) */}
        <div className="xl:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--ink-primary)]">
              {lang === 'fa' ? 'نقشه پایش لرزه‌ای و پهنه‌بندی شدت' : 'National Seismic Monitoring & ShakeMap Preview'}
            </h2>
            {selectedFullEvent && (
              <span className="text-xs font-mono tabular-nums text-[var(--ink-secondary)]">
                {selectedFullEvent.eventId} · M {formatNum(selectedFullEvent.preferred.magnitude, lang, 1)}
              </span>
            )}
          </div>

          <MapLayerSelector
            lang={lang}
            activeLayer={previewLayer}
            onChange={setPreviewLayer}
            maxMmi={activeShakeMap?.maxMmi ?? selectedSummary?.maxMmi ?? null}
            maxPgaG={activeShakeMap?.maxPgaG ?? selectedSummary?.maxPgaG ?? null}
            exposedPopViPlus={activeImpact?.exposedPopViPlus ?? selectedSummary?.exposedPopViPlus ?? null}
            disabled={!activeShakeMap}
          />

          <IranWebGisMap
            lang={lang}
            events={filteredEvents.map((e) => ({
              eventId: e.eventId,
              latitude: e.preferred.latitude,
              longitude: e.preferred.longitude,
              magnitude: e.preferred.magnitude,
              depthKm: e.preferred.depthKm,
              regionEn: e.preferred.regionEn,
              regionFa: e.preferred.regionFa,
              alertTier: e.alertTier,
              isReplay: e.isReplay,
            }))}
            selectedEventId={selectedEventId}
            onSelectEvent={(id) => onSelectEvent(id)}
            activeShakeMap={activeShakeMap}
            activeLayer={previewLayer}
          />

          {selectedFullEvent && (
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg px-4 py-3 text-sm">
              <div className="space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-[var(--accent-seismic)]">
                    {selectedFullEvent.eventId}
                  </span>
                  <span className="text-[var(--ink-secondary)]">·</span>
                  <span className="font-semibold text-[var(--ink-primary)]">
                    M {formatNum(selectedFullEvent.preferred.magnitude, lang, 1)}{' '}
                    {lang === 'fa' ? selectedFullEvent.preferred.regionFa : selectedFullEvent.preferred.regionEn}
                  </span>
                </div>
                <div className="text-xs text-[var(--ink-secondary)]">
                  {t.modelBasedDisclaimer}
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenEventDetail(selectedFullEvent.eventId)}
                className="px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white transition-colors whitespace-nowrap shrink-0"
              >
                {lang === 'fa' ? 'باز کردن صفحه کامل رخداد (۱۴ تب)' : 'Open 14-Tab Event Workspace'}
              </button>
            </div>
          )}
        </div>

        {/* Catalog Column (5 cols on XL) */}
        <div className="xl:col-span-5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[var(--ink-primary)]">{t.catalogTitle}</h2>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={onOpenHistoricalArchive}
                  className="text-xs font-medium text-[var(--accent-seismic)] hover:underline whitespace-nowrap"
                >
                  {lang === 'fa' ? 'تب زلزله‌های تاریخی ←' : 'Historical Earthquakes →'}
                </button>
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  {t.resetFilters}
                </button>
              </div>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-[var(--ink-secondary)] absolute top-2.5 start-3 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
                aria-label={t.searchPlaceholder}
                className="w-full ps-9 pe-3 py-1.5 text-sm rounded-md border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)] focus:outline-none focus:border-[var(--accent-seismic)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <label htmlFor="min-mag-select" className="block text-[var(--ink-secondary)] mb-1">
                  {t.minMagLabel}
                </label>
                <select
                  id="min-mag-select"
                  value={minMag}
                  onChange={(e) => setMinMag(Number(e.target.value))}
                  className="w-full px-2 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                >
                  <option value={0}>M 0+</option>
                  <option value={3}>M 3.0+</option>
                  <option value={4}>M 4.0+</option>
                  <option value={5}>M 5.0+</option>
                  <option value={6}>M 6.0+</option>
                </select>
              </div>

              <div>
                <label htmlFor="tier-filter-select" className="block text-[var(--ink-secondary)] mb-1">
                  {t.tierLabel}
                </label>
                <select
                  id="tier-filter-select"
                  value={tierFilter}
                  onChange={(e) => setTierFilter(e.target.value as 'all' | AlertTier)}
                  className="w-full px-2 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                >
                  <option value="all">{t.tierAll}</option>
                  <option value="green">{t.tiers.green}</option>
                  <option value="yellow">{t.tiers.yellow}</option>
                  <option value="orange">{t.tiers.orange}</option>
                  <option value="red">{t.tiers.red}</option>
                </select>
              </div>
            </div>
          </div>

          {loading ? (
            <div className="p-6 space-y-3" aria-busy="true">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="h-14 rounded bg-[var(--bg-subtle)] animate-pulse" />
              ))}
            </div>
          ) : filteredEvents.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <div className="text-sm font-semibold text-[var(--ink-primary)]">{t.emptyCatalogTitle}</div>
              <p className="text-xs text-[var(--ink-secondary)]">{t.emptyCatalogDesc}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-primary)]"
                >
                  {t.resetFilters}
                </button>
                <button
                  type="button"
                  onClick={onOpenHistoricalArchive}
                  className="px-3 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
                >
                  {lang === 'fa' ? 'مشاهده آرشیو زلزله‌های تاریخی' : 'Open Historical Earthquakes'}
                </button>
              </div>
            </div>
          ) : (
            <DataTable
              lang={lang}
              rows={filteredEvents}
              columns={catalogColumns}
              getRowKey={(ev) => ev.eventId}
              onRowClick={(ev) => onSelectEvent(ev.eventId)}
              getRowClassName={(ev) =>
                ev.eventId === selectedEventId
                  ? 'bg-teal-50/60 dark:bg-teal-950/25'
                  : ''
              }
              maxHeightClassName="max-h-[540px]"
              compact
              emptyMessage={t.emptyCatalogDesc}
            />
          )}
        </div>
      </section>

      {/* Real Data Acquisition Source Health Strip */}
      <section className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
              {lang === 'fa'
                ? 'وضعیت زیرسامانه دریافت اطلاعات لرزه‌ای (S01 Adapters)'
                : 'Seismic Acquisition Source Adapters (S01)'}
            </h3>
            <span className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa'
                ? 'تطبیق خودکار چندمنبعی + نگهداری آرشیو خام'
                : 'Independent FDSN REST adaptors · Raw checksum archiving'}
            </span>
          </div>
          {onAddFdsnAdaptor && (
            <button
              type="button"
              onClick={() => {
                setAdaptorError(null);
                setShowAddAdaptor((v) => !v);
              }}
              className="no-print inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent-seismic)] text-xs font-medium text-[var(--ink-primary)]"
            >
              {showAddAdaptor ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              {lang === 'fa' ? 'افزودن آداپتور FDSN' : 'Add FDSN Adaptor'}
            </button>
          )}
        </div>

        {showAddAdaptor && onAddFdsnAdaptor && (
          <form
            onSubmit={handleSubmitAdaptor}
            className="no-print border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-md p-3 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[var(--ink-primary)]">
                {lang === 'fa' ? 'ثبت سرویس REST جدید FDSNWS Event' : 'Register Additional FDSNWS Event REST Adaptor'}
              </span>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'پیش‌تنظیم آماده:' : 'Presets:'}
                </span>
                {PRESET_CUSTOM_FDSN_ADAPTORS.map((preset) => (
                  <button
                    key={preset.agency}
                    type="button"
                    onClick={() => {
                      setAdaptorAgency(preset.agency);
                      setAdaptorLabel(preset.labelEn);
                      setAdaptorUrl(preset.endpointUrl);
                      setAdaptorFormat(preset.format);
                      setAdaptorMinMag(preset.minMagnitude);
                    }}
                    className="px-2 py-0.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent-seismic)] font-mono"
                  >
                    + {preset.agency}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5 text-xs items-end">
              <div>
                <label className="block text-[11px] text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'کد مرکز' : 'Agency Code'}
                </label>
                <input
                  type="text"
                  required
                  value={adaptorAgency}
                  onChange={(e) => setAdaptorAgency(e.target.value.toUpperCase())}
                  placeholder="INGV"
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'عنوان نمایشی' : 'Display Label'}
                </label>
                <input
                  type="text"
                  value={adaptorLabel}
                  onChange={(e) => setAdaptorLabel(e.target.value)}
                  placeholder="INGV Italy FDSN"
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'نشانی HTTPS FDSNWS' : 'HTTPS FDSNWS Endpoint URL'}
                </label>
                <input
                  type="url"
                  required
                  value={adaptorUrl}
                  onChange={(e) => setAdaptorUrl(e.target.value)}
                  placeholder="https://webservices.ingv.it/fdsnws/event/1/query"
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'قالب داده' : 'Wire Format'}
                </label>
                <select
                  value={adaptorFormat}
                  onChange={(e) => setAdaptorFormat(e.target.value as FdsnWireFormat)}
                  className="w-full px-2 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
                >
                  <option value="text">FDSN Text (pipe)</option>
                  <option value="geojson">USGS GeoJSON</option>
                  <option value="emsc_json">EMSC JSON</option>
                </select>
              </div>
              <div className="flex items-end gap-2">
                <div className="w-20">
                  <label className="block text-[11px] text-[var(--ink-secondary)] mb-1">Min M</label>
                  <input
                    type="number"
                    step="0.1"
                    min="1.0"
                    max="8.0"
                    value={adaptorMinMag}
                    onChange={(e) => setAdaptorMinMag(Number(e.target.value))}
                    className="w-full px-2 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={adaptorSubmitting}
                  className="flex-1 px-3 py-1.5 rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white font-semibold disabled:opacity-60"
                >
                  {adaptorSubmitting
                    ? lang === 'fa'
                      ? 'آزمایش...'
                      : 'Testing...'
                    : lang === 'fa'
                      ? 'ثبت و همگام‌سازی'
                      : 'Connect'}
                </button>
              </div>
            </div>

            {adaptorError && (
              <div className="text-xs text-rose-700 dark:text-rose-300">{adaptorError}</div>
            )}
          </form>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {sourceHealth.map((src) => {
            const isConnected = src.status === 'connected';
            const isOffline = src.status === 'offline';
            const statusText = isConnected
              ? lang === 'fa'
                ? '● متصل'
                : '● Connected'
              : isOffline
                ? lang === 'fa'
                  ? '○ آفلاین'
                  : '○ Offline'
                : lang === 'fa'
                  ? '▲ با خطا / محدود'
                  : '▲ Degraded';
            const formatLabel =
              src.format === 'geojson'
                ? 'GeoJSON'
                : src.format === 'emsc_json'
                  ? 'JSON'
                  : 'FDSN-Text';
            return (
              <div
                key={src.agency}
                className="border border-[var(--border-hairline)] rounded-md p-3 bg-[var(--bg-canvas)] flex flex-col justify-between gap-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[var(--ink-primary)] truncate">
                      {lang === 'fa' ? src.labelFa : src.labelEn}
                    </div>
                    <div className="text-[11px] font-mono text-[var(--ink-secondary)] truncate" title={src.endpointUrl}>
                      {src.agency} · {formatLabel}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`text-xs font-medium ${
                        isConnected
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : isOffline
                            ? 'text-slate-600 dark:text-slate-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {statusText}
                    </span>
                    {src.isBuiltin === false && onRemoveFdsnAdaptor && (
                      <button
                        type="button"
                        onClick={() => onRemoveFdsnAdaptor(src.agency)}
                        title={lang === 'fa' ? 'حذف آداپتور سفارشی' : 'Remove custom adaptor'}
                        aria-label={`Remove ${src.agency}`}
                        className="p-1 rounded border border-[var(--border-hairline)] hover:border-rose-500 text-[var(--ink-secondary)] hover:text-rose-600"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="text-xs font-mono tabular-nums text-[var(--ink-secondary)] flex flex-wrap gap-2">
                  <span>
                    {lang === 'fa' ? 'رکورد:' : 'Ingested:'} {formatNum(src.recordsIngested, lang)}
                  </span>
                  {src.lastLatencyMs !== null && (
                    <>
                      <span>·</span>
                      <span>{src.lastLatencyMs} ms</span>
                    </>
                  )}
                </div>
                {src.note && (
                  <div className="text-[11px] text-[var(--ink-secondary)] truncate" title={src.note}>
                    {src.note}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
