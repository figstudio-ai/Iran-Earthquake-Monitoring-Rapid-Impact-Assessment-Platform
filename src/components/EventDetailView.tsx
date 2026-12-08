import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Download, ExternalLink, ShieldAlert } from 'lucide-react';
import { resolveSourceRecordUrl } from '../core/eventEngine';
import { SEISMOTECTONIC_ZONES } from '../core/iranData';
import type {
  EarthquakeEvent,
  EventRevision,
  EventStatus,
  MapLayerType,
  MmiExposureBin,
  OutboxJob,
  ProvinceImpactRow,
  ReportTemplateType,
  ShakeMapGridCell,
  SourceRecord,
  TypologyBreakdown,
} from '../core/types';
import {
  formatDateTime,
  formatNum,
  getAlertTierColors,
  getMmiRoman,
  STRINGS,
  type Lang,
} from '../i18n';
import { DataTable, type DataTableColumn } from './DataTable';
import { IranWebGisMap } from './IranWebGisMap';
import { ReportSheet } from './ReportSheet';
import { UsgsDetailPanel } from './UsgsDetailPanel';

export type EventDetailTabId =
  | 'overview'
  | 'details'
  | 'shakemap'
  | 'observations'
  | 'exposure'
  | 'damage'
  | 'loss'
  | 'casualties'
  | 'infrastructure'
  | 'emergency'
  | 'reports'
  | 'versions'
  | 'downloads'
  | 'methodology';

interface EventDetailViewProps {
  lang: Lang;
  event: EarthquakeEvent;
  outboxJobs: OutboxJob[];
  onBack: () => void;
  onReviewSubmit: (
    eventId: string,
    payload: { magnitude: number; depthKm: number; status: EventStatus; note: string }
  ) => Promise<void>;
  onReprocess: (eventId: string, simulateLateJob: boolean) => Promise<string | null>;
}

const TAB_ORDER: EventDetailTabId[] = [
  'overview',
  'details',
  'shakemap',
  'observations',
  'exposure',
  'damage',
  'loss',
  'casualties',
  'infrastructure',
  'emergency',
  'reports',
  'versions',
  'downloads',
  'methodology',
];

export const EventDetailView: React.FC<EventDetailViewProps> = ({
  lang,
  event,
  outboxJobs,
  onBack,
  onReviewSubmit,
  onReprocess,
}) => {
  const t = STRINGS[lang];
  const [activeTab, setActiveTab] = useState<EventDetailTabId>('overview');
  const [selectedReleaseId, setSelectedReleaseId] = useState<string>(event.latestReleaseId);
  const [mapLayer, setMapLayer] = useState<MapLayerType>('mmi');
  const [selectedCell, setSelectedCell] = useState<ShakeMapGridCell | null>(null);
  const [reportTemplate, setReportTemplate] = useState<ReportTemplateType>('rapid_impact_report');

  // Review / edit form state
  const [revMag, setRevMag] = useState(String(event.preferred.magnitude));
  const [revDepth, setRevDepth] = useState(String(event.preferred.depthKm));
  const [revStatus, setRevStatus] = useState<EventStatus>(event.status);
  const [revNote, setRevNote] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reprocessMsg, setReprocessMsg] = useState<string | null>(null);

  useEffect(() => {
    setSelectedReleaseId(event.latestReleaseId);
    setRevMag(String(event.preferred.magnitude));
    setRevDepth(String(event.preferred.depthKm));
    setRevStatus(event.status);
    setSelectedCell(null);
  }, [event.eventId, event.latestReleaseId, event.preferred.magnitude, event.preferred.depthKm, event.status]);

  const activeRelease = useMemo(() => {
    return (
      event.releases.find((r) => r.releaseId === selectedReleaseId) ??
      event.releases[event.releases.length - 1]
    );
  }, [event.releases, selectedReleaseId]);

  const activeShakeMap = useMemo(() => {
    return (
      event.shakeMaps.find((s) => s.productId === activeRelease?.shakeMapProductId) ??
      event.shakeMaps[event.shakeMaps.length - 1]
    );
  }, [event.shakeMaps, activeRelease]);

  const activeImpact = useMemo(() => {
    return (
      event.impacts.find((i) => i.productId === activeRelease?.impactProductId) ??
      event.impacts[event.impacts.length - 1]
    );
  }, [event.impacts, activeRelease]);

  const activeRevision = useMemo(() => {
    return (
      event.revisions.find((r) => r.revisionNumber === activeRelease?.revisionNumber) ??
      event.revisions[event.revisions.length - 1]
    );
  }, [event.revisions, activeRelease]);

  const activeSolution = activeRevision?.solution ?? event.preferred;
  const tierColors = getAlertTierColors(activeRelease?.alertTier ?? 'green');
  const zoneInfo = SEISMOTECTONIC_ZONES.find((z) => z.id === activeSolution.seismotectonicZone);
  const eventJobs = useMemo(
    () => outboxJobs.filter((j) => j.eventId === event.eventId),
    [outboxJobs, event.eventId]
  );

  const sourceColumns = useMemo<DataTableColumn<SourceRecord>[]>(
    () => [
      {
        key: 'agency',
        header: lang === 'fa' ? 'مرکز' : 'Agency',
        sortValue: (src) => src.agency,
        searchValue: (src) => src.agency,
        cellClassName: 'font-mono font-semibold whitespace-nowrap',
        render: (src) => src.agency,
      },
      {
        key: 'extId',
        header: lang === 'fa' ? 'شناسه بیرونی' : 'External ID',
        sortValue: (src) => src.externalEventId,
        searchValue: (src) => src.externalEventId,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (src) => {
          const verifyUrl = resolveSourceRecordUrl(src);
          return (
            <div className="flex flex-wrap items-center gap-2">
              <span>{src.externalEventId}</span>
              {verifyUrl && (
                <a
                  href={verifyUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-sans font-medium text-[var(--accent-seismic)] hover:underline"
                >
                  {lang === 'fa' ? 'مشاهده منبع' : 'Verify'}
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          );
        },
      },
      {
        key: 'mag',
        header: lang === 'fa' ? 'بزرگی' : 'Mag',
        align: 'end',
        sortValue: (src) => src.magnitude,
        searchValue: (src) => `${src.magnitudeType} ${src.magnitude.toFixed(1)}`,
        numericSearchValue: (src) => src.magnitude,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (src) => `${src.magnitudeType} ${src.magnitude.toFixed(1)}`,
      },
      {
        key: 'depth',
        header: lang === 'fa' ? 'عمق' : 'Depth',
        align: 'end',
        sortValue: (src) => src.depthKm,
        searchValue: (src) => `${src.depthKm.toFixed(1)} km`,
        numericSearchValue: (src) => src.depthKm,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (src) => `${src.depthKm.toFixed(1)} km`,
      },
      {
        key: 'stations',
        header: lang === 'fa' ? 'ایستگاه' : 'Sta.',
        align: 'end',
        sortValue: (src) => src.stationCount ?? -1,
        searchValue: (src) => (src.stationCount !== undefined ? String(src.stationCount) : ''),
        numericSearchValue: (src) => src.stationCount ?? null,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (src) => src.stationCount ?? '—',
      },
      {
        key: 'origin',
        header: lang === 'fa' ? 'زمان مبدا' : 'Origin Time',
        sortValue: (src) => src.originTimeUtc,
        searchValue: (src) => src.originTimeUtc,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (src) => formatDateTime(src.originTimeUtc, lang),
      },
    ],
    [lang]
  );

  const exposureColumns = useMemo<DataTableColumn<MmiExposureBin>[]>(
    () => {
      const maxPop = Math.max(1, ...(activeImpact?.mmiExposureBins.map((b) => b.population) ?? [1]));
      return [
        {
          key: 'binLabel',
          header: lang === 'fa' ? 'رده شدت (MMI)' : 'MMI Bin',
          sortValue: (b) => b.minMmi,
          searchValue: (b) => `MMI ${b.binLabel}`,
          numericSearchValue: (b) => b.minMmi,
          cellClassName: 'font-mono font-semibold whitespace-nowrap',
          render: (b) => `MMI ${b.binLabel}`,
        },
        {
          key: 'minMmi',
          header: lang === 'fa' ? 'آستانه MMI' : 'Min MMI',
          align: 'end',
          sortValue: (b) => b.minMmi,
          searchValue: (b) => String(b.minMmi),
          numericSearchValue: (b) => b.minMmi,
          cellClassName: 'font-mono tabular-nums whitespace-nowrap',
          render: (b) => formatNum(b.minMmi, lang, 1),
        },
        {
          key: 'population',
          header: lang === 'fa' ? 'جمعیت در معرض' : 'Exposed Population',
          align: 'end',
          sortValue: (b) => b.population,
          searchValue: (b) => String(b.population),
          numericSearchValue: (b) => b.population,
          cellClassName: 'font-mono tabular-nums',
          render: (b) => {
            const pct = (b.population / maxPop) * 100;
            return (
              <div className="flex items-center justify-end gap-3">
                <div className="hidden sm:block w-36 h-2.5 bg-[var(--bg-subtle)] rounded overflow-hidden">
                  <div
                    className="h-full bg-[var(--accent-seismic)]"
                    style={{ width: `${Math.max(b.population > 0 ? 2 : 0, pct)}%` }}
                  />
                </div>
                <span className="whitespace-nowrap">{formatNum(b.population, lang)}</span>
              </div>
            );
          },
        },
        {
          key: 'buildings',
          header: lang === 'fa' ? 'ساختمان‌ها' : 'Buildings',
          align: 'end',
          sortValue: (b) => b.buildings,
          searchValue: (b) => String(b.buildings),
          numericSearchValue: (b) => b.buildings,
          cellClassName: 'font-mono tabular-nums whitespace-nowrap',
          render: (b) => formatNum(b.buildings, lang),
        },
      ];
    },
    [lang, activeImpact]
  );

  const typologyColumns = useMemo<DataTableColumn<TypologyBreakdown>[]>(
    () => [
      {
        key: 'typology',
        header: lang === 'fa' ? 'تیپ سازه‌ای' : 'Structural Class',
        sortValue: (r) => (lang === 'fa' ? r.labelFa : r.labelEn),
        searchValue: (r) => `${r.typology} ${r.labelEn} ${r.labelFa}`,
        cellClassName: 'font-medium',
        render: (r) => (lang === 'fa' ? r.labelFa : r.labelEn),
      },
      {
        key: 'totalBuildings',
        header: lang === 'fa' ? 'کل در معرض' : 'Total Exposed',
        align: 'end',
        sortValue: (r) => r.totalBuildings,
        searchValue: (r) => String(r.totalBuildings),
        numericSearchValue: (r) => r.totalBuildings,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => formatNum(r.totalBuildings, lang),
      },
      {
        key: 'ds34Buildings',
        header: lang === 'fa' ? 'خرابی گسترده/کامل' : 'DS3–DS4 Count',
        align: 'end',
        sortValue: (r) => r.ds34Buildings,
        searchValue: (r) => String(r.ds34Buildings),
        numericSearchValue: (r) => r.ds34Buildings,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => formatNum(r.ds34Buildings, lang),
      },
      {
        key: 'loss',
        header: lang === 'fa' ? 'خسارت مستقیم ($M)' : 'Loss ($M)',
        align: 'end',
        sortValue: (r) => r.directLossMillionUsd,
        searchValue: (r) => r.directLossMillionUsd.toFixed(2),
        numericSearchValue: (r) => r.directLossMillionUsd,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => `$${formatNum(r.directLossMillionUsd, lang, 2)}`,
      },
    ],
    [lang]
  );

  const provinceImpactColumns = useMemo<DataTableColumn<ProvinceImpactRow>[]>(
    () => [
      {
        key: 'province',
        header: lang === 'fa' ? 'استان' : 'Province',
        sortValue: (r) => (lang === 'fa' ? r.provinceFa : r.provinceEn),
        searchValue: (r) => `${r.provinceEn} ${r.provinceFa}`,
        cellClassName: 'font-medium whitespace-nowrap',
        render: (r) => (lang === 'fa' ? r.provinceFa : r.provinceEn),
      },
      {
        key: 'maxMmi',
        header: 'Max MMI',
        align: 'end',
        sortValue: (r) => r.maxMmi,
        searchValue: (r) => `${getMmiRoman(r.maxMmi)} ${r.maxMmi.toFixed(1)}`,
        numericSearchValue: (r) => r.maxMmi,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => getMmiRoman(r.maxMmi),
      },
      {
        key: 'exposedPop',
        header: lang === 'fa' ? 'جمعیت VI+' : 'Exposed VI+',
        align: 'end',
        sortValue: (r) => r.exposedPopViPlus,
        searchValue: (r) => String(r.exposedPopViPlus),
        numericSearchValue: (r) => r.exposedPopViPlus,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => formatNum(r.exposedPopViPlus, lang),
      },
      {
        key: 'ds34',
        header: lang === 'fa' ? 'ساختمان DS3–4' : 'DS3–4 Bldgs',
        align: 'end',
        sortValue: (r) => r.ds34Buildings,
        searchValue: (r) => String(r.ds34Buildings),
        numericSearchValue: (r) => r.ds34Buildings,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => formatNum(r.ds34Buildings, lang),
      },
      {
        key: 'loss',
        header: lang === 'fa' ? 'خسارت ($M)' : 'Loss ($M)',
        align: 'end',
        sortValue: (r) => r.directLossMillionUsd,
        searchValue: (r) => r.directLossMillionUsd.toFixed(2),
        numericSearchValue: (r) => r.directLossMillionUsd,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => `$${formatNum(r.directLossMillionUsd, lang, 2)}`,
      },
      {
        key: 'displaced',
        header: lang === 'fa' ? 'بی‌خانمان' : 'Displaced',
        align: 'end',
        sortValue: (r) => r.displacedPopulation,
        searchValue: (r) => String(r.displacedPopulation),
        numericSearchValue: (r) => r.displacedPopulation,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (r) => formatNum(r.displacedPopulation, lang),
      },
    ],
    [lang]
  );

  const revisionColumns = useMemo<DataTableColumn<EventRevision>[]>(
    () => [
      {
        key: 'revisionId',
        header: lang === 'fa' ? 'نسخه' : 'Revision',
        sortValue: (rev) => rev.revisionNumber,
        searchValue: (rev) => `${rev.revisionId} R${rev.revisionNumber}`,
        numericSearchValue: (rev) => rev.revisionNumber,
        cellClassName: 'font-mono font-semibold whitespace-nowrap',
        render: (rev) => rev.revisionId,
      },
      {
        key: 'mag',
        header: lang === 'fa' ? 'بزرگی / عمق' : 'Mag / Depth',
        align: 'end',
        sortValue: (rev) => rev.solution.magnitude,
        searchValue: (rev) => `${rev.solution.magnitude.toFixed(1)} ${rev.solution.depthKm}`,
        numericSearchValue: (rev) => rev.solution.magnitude,
        cellClassName: 'font-mono tabular-nums whitespace-nowrap',
        render: (rev) => `M ${rev.solution.magnitude.toFixed(1)} · ${rev.solution.depthKm} km`,
      },
      {
        key: 'policy',
        header: lang === 'fa' ? 'سیاست پردازش' : 'Policy',
        sortValue: (rev) => rev.policyDecision,
        searchValue: (rev) => `${rev.policyDecision} ${rev.status}`,
        cellClassName: 'font-mono text-[var(--accent-seismic)] whitespace-nowrap',
        render: (rev) => rev.policyDecision,
      },
      {
        key: 'reason',
        header: lang === 'fa' ? 'علت ثبت' : 'Trigger Reason',
        sortValue: (rev) => rev.triggerReason,
        searchValue: (rev) => rev.triggerReason,
        render: (rev) => rev.triggerReason,
      },
      {
        key: 'createdAt',
        header: lang === 'fa' ? 'زمان' : 'Timestamp',
        align: 'end',
        sortValue: (rev) => rev.createdAtUtc,
        searchValue: (rev) => rev.createdAtUtc,
        cellClassName: 'font-mono text-[var(--ink-secondary)] whitespace-nowrap',
        render: (rev) => formatDateTime(rev.createdAtUtc, lang),
      },
    ],
    [lang]
  );

  const outboxColumns = useMemo<DataTableColumn<OutboxJob>[]>(
    () => [
      {
        key: 'jobId',
        header: 'Job ID',
        sortValue: (j) => j.jobId,
        searchValue: (j) => j.jobId,
        cellClassName: 'font-mono font-semibold whitespace-nowrap',
        render: (j) => j.jobId,
      },
      {
        key: 'jobType',
        header: lang === 'fa' ? 'نوع' : 'Type',
        sortValue: (j) => j.jobType,
        searchValue: (j) => `${j.jobType} R${j.targetRevision}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (j) => `${j.jobType} (R${j.targetRevision})`,
      },
      {
        key: 'status',
        header: lang === 'fa' ? 'وضعیت' : 'Status',
        sortValue: (j) => j.status,
        searchValue: (j) => j.status,
        cellClassName: 'font-mono text-[var(--accent-seismic)] whitespace-nowrap',
        render: (j) => j.status,
      },
      {
        key: 'note',
        header: lang === 'fa' ? 'شرح عملیات' : 'Note',
        sortValue: (j) => j.note,
        searchValue: (j) => j.note,
        render: (j) => j.note,
      },
      {
        key: 'completedAt',
        header: lang === 'fa' ? 'اتمام' : 'Completed',
        align: 'end',
        sortValue: (j) => j.completedAtUtc,
        searchValue: (j) => j.completedAtUtc,
        cellClassName: 'font-mono text-[var(--ink-secondary)] whitespace-nowrap',
        render: (j) => formatDateTime(j.completedAtUtc, lang),
      },
    ],
    [lang]
  );

  const handleReviewForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const magNum = Number(revMag);
    const depthNum = Number(revDepth);
    if (!Number.isFinite(magNum) || !Number.isFinite(depthNum)) return;
    setSubmittingReview(true);
    try {
      await onReviewSubmit(event.eventId, {
        magnitude: magNum,
        depthKm: depthNum,
        status: revStatus,
        note: revNote.trim() || 'Analyst review update',
      });
      setRevNote('');
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleReprocess = async (simulateLate: boolean) => {
    const msg = await onReprocess(event.eventId, simulateLate);
    setReprocessMsg(msg);
  };

  return (
    <div className="space-y-5">
      {/* Event Identity Header & Release Selector */}
      <section className="no-print border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
          >
            {lang === 'fa' ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
            {t.backToMonitor}
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="release-selector" className="text-xs text-[var(--ink-secondary)]">
              {t.releaseLabel}:
            </label>
            <select
              id="release-selector"
              value={activeRelease?.releaseId ?? ''}
              onChange={(e) => setSelectedReleaseId(e.target.value)}
              className="px-2.5 py-1 text-xs font-mono rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
            >
              {[...event.releases].reverse().map((rel) => (
                <option key={rel.releaseId} value={rel.releaseId}>
                  {rel.releaseId} ({rel.isLatest ? t.latestBadge : t.historicalBadge})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-secondary)]">
              <span className="font-mono font-semibold text-[var(--accent-seismic)]">
                {event.eventId}
              </span>
              <span>·</span>
              <span>{t.statuses[event.status]}</span>
              <span>·</span>
              <span>
                {lang === 'fa' ? 'مدل‌محور (Model-Based)' : 'Model-Based'}
              </span>
              <span>·</span>
              <span>{activeSolution.primaryAgency}</span>
            </div>
            <h1 className="mt-1.5 text-2xl font-bold text-[var(--ink-primary)]">
              M {formatNum(activeSolution.magnitude, lang, 1)} —{' '}
              {lang === 'fa' ? activeSolution.regionFa : activeSolution.regionEn}
            </h1>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums text-[var(--ink-secondary)]">
              <span>{formatDateTime(activeSolution.originTimeUtc, lang)}</span>
              <span>·</span>
              <span>
                {activeSolution.latitude.toFixed(3)}°N, {activeSolution.longitude.toFixed(3)}°E
              </span>
              <span>·</span>
              <span>
                {lang === 'fa' ? 'عمق' : 'Depth'} {formatNum(activeSolution.depthKm, lang, 1)} km
              </span>
              <span>·</span>
              <span>{lang === 'fa' ? activeSolution.provinceFa : activeSolution.provinceEn}</span>
            </div>
          </div>

          <div
            className={`px-3 py-1.5 rounded-md border text-xs font-semibold whitespace-nowrap ${tierColors.bg} ${tierColors.text} ${tierColors.border}`}
          >
            {t.tiers[activeRelease?.alertTier ?? 'green']}
          </div>
        </div>

        {activeRelease && !activeRelease.isLatest && (
          <div className="flex items-center gap-2 px-3 py-2 rounded border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>
              {lang === 'fa'
                ? `شما در حال مشاهده نسخه آرشیوی (${activeRelease.releaseId}) هستید. آخرین نسخه فعال: ${event.latestReleaseId}`
                : `Viewing archived release (${activeRelease.releaseId}). Active latest release is ${event.latestReleaseId}.`}
            </span>
          </div>
        )}
      </section>

      {/* 14-Tab Navigation Bar */}
      <nav
        aria-label={lang === 'fa' ? 'تب‌های صفحه رخداد' : 'Event Workspace Tabs'}
        className="no-print flex items-center gap-1 overflow-x-auto pb-1 border-b border-[var(--border-hairline)]"
      >
        {TAB_ORDER.map((tabId) => {
          const isFuture = tabId === 'observations' || tabId === 'infrastructure' || tabId === 'emergency';
          const isActive = activeTab === tabId;
          return (
            <button
              key={tabId}
              type="button"
              onClick={() => setActiveTab(tabId)}
              className={`px-3 py-2 text-xs font-medium rounded-t-md border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                isActive
                  ? 'border-[var(--accent-seismic)] text-[var(--accent-seismic)] bg-[var(--bg-surface)]'
                  : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              {t.tabs[tabId]}
              {isFuture && (
                <span className="ms-1 text-[10px] opacity-65">
                  ({tabId === 'observations' ? 'P4' : tabId === 'infrastructure' ? 'P5' : 'P6'})
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Tab Content Panels */}
      <section className="space-y-6">
        {activeTab === 'overview' && activeShakeMap && activeImpact && (
          <div className="space-y-6">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'حداکثر شدت مرکالی' : 'Peak Intensity (MMI)'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {getMmiRoman(activeShakeMap.maxMmi)}{' '}
                  <span className="text-sm font-normal text-[var(--ink-secondary)]">
                    ({activeShakeMap.maxMmi.toFixed(1)})
                  </span>
                </div>
                <div className="mt-1 text-xs font-mono text-[var(--ink-secondary)]">
                  PGA {activeShakeMap.maxPgaG.toFixed(3)} g · PGV {activeShakeMap.maxPgvCms.toFixed(1)} cm/s
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'جمعیت در معرض VI+' : 'Exposed Population (VI+)'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(activeImpact.exposedPopViPlus, lang)}
                </div>
                <div className="mt-1 text-xs text-[var(--ink-secondary)]">
                  {formatNum(activeImpact.affectedProvincesCount, lang)}{' '}
                  {lang === 'fa' ? 'استان متاثر' : 'affected provinces'}
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'خسارت اقتصادی مستقیم' : 'Direct Economic Loss'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  ${formatNum(activeImpact.directLossMillionUsd, lang, 1)}M
                </div>
                <div className="mt-1 text-xs font-mono text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'بازه:' : 'Range:'} ${activeImpact.uncertaintyRange.lossLowMillionUsd}M–$
                  {activeImpact.uncertaintyRange.lossHighMillionUsd}M
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'تلفات انسانی برآوردی' : 'Estimated Fatalities'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(Math.round(activeImpact.expectedFatalitiesExact), lang)}
                </div>
                <div className="mt-1 text-xs font-mono text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'بازه عدم قطعیت:' : 'Range:'} {activeImpact.uncertaintyRange.fatalitiesLow}–
                  {activeImpact.uncertaintyRange.fatalitiesHigh}
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-semibold">
                  {lang === 'fa' ? 'داشبورد لایه‌های مکانی رخداد' : 'Interactive Event Layer Explorer'}
                </h2>
                <div className="flex flex-wrap gap-1 p-1 bg-[var(--bg-subtle)] rounded-md border border-[var(--border-hairline)]">
                  {(['mmi', 'pga', 'pgv', 'exposure', 'damage', 'loss', 'casualties'] as MapLayerType[]).map(
                    (lyr) => (
                      <button
                        key={lyr}
                        type="button"
                        onClick={() => setMapLayer(lyr)}
                        className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                          mapLayer === lyr
                            ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                            : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                        }`}
                      >
                        {t.layers[lyr]}
                      </button>
                    )
                  )}
                </div>
              </div>

              <IranWebGisMap
                lang={lang}
                events={[
                  {
                    eventId: event.eventId,
                    latitude: activeSolution.latitude,
                    longitude: activeSolution.longitude,
                    magnitude: activeSolution.magnitude,
                    depthKm: activeSolution.depthKm,
                    regionEn: activeSolution.regionEn,
                    regionFa: activeSolution.regionFa,
                    alertTier: activeRelease?.alertTier ?? 'green',
                    isReplay: event.isReplay,
                  },
                ]}
                selectedEventId={event.eventId}
                activeShakeMap={activeShakeMap}
                activeLayer={mapLayer}
                zoomToShakeMap={true}
                onCellSelect={setSelectedCell}
                selectedCellId={selectedCell?.cellId}
              />
            </div>
          </div>
        )}

        {activeTab === 'details' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
              <div className="p-4 border-b border-[var(--border-hairline)]">
                <h2 className="text-base font-semibold">
                  {lang === 'fa'
                    ? 'رکوردهای دریافتی از مراکز گزارش‌دهنده (S01/S02)'
                    : 'Multi-Agency Source Records (S01 / S02)'}
                </h2>
                <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                  {event.isReplay
                    ? lang === 'fa'
                      ? 'رکورد آرشیو تاریخی / استعلام FDSN؛ لینک‌های رسمی در دسترس برای استعلام مستقیم فعال هستند.'
                      : 'Historical archive / FDSN catalog record; verified agency event links open directly.'
                    : lang === 'fa'
                      ? 'داده زنده دریافت‌شده از فیدهای رسمی FDSN مراکز USGS، EMSC و GFZ؛ برای راستی‌آزمایی روی شناسه هر منبع کلیک کنید.'
                      : 'Live FDSN feed provenance from USGS, EMSC, and GFZ. Click Verify to inspect the official agency catalog record.'}
                </p>
              </div>
              <DataTable
                lang={lang}
                rows={event.sourceRecords}
                columns={sourceColumns}
                getRowKey={(src) => src.sourceRecordId}
                compact
              />
            </div>

            <form
              onSubmit={handleReviewForm}
              className="lg:col-span-5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4"
            >
              <div>
                <h2 className="text-base font-semibold">
                  {lang === 'fa' ? 'بازبینی کارشناس و سیاست پردازش (S02/S03)' : 'Analyst Review & Policy Trigger'}
                </h2>
                <p className="mt-1 text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa'
                    ? 'تغییر مؤثر بزرگی (≥۰٫۱۵) یا عمق (≥۵ km) موجب بازمحاسبه کامل ShakeMap و پیامد در نسخه جدید می‌شود.'
                    : 'Effective shifts (ΔM ≥ 0.15 or ΔDepth ≥ 5 km) automatically trigger a new ShakeMap & Impact release.'}
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label htmlFor="rev-mag" className="block text-[var(--ink-secondary)] mb-1">
                    {lang === 'fa' ? 'بزرگی (Mw)' : 'Magnitude'}
                  </label>
                  <input
                    id="rev-mag"
                    type="number"
                    step="0.1"
                    min="1.0"
                    max="9.5"
                    value={revMag}
                    onChange={(e) => setRevMag(e.target.value)}
                    className="w-full px-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="rev-depth" className="block text-[var(--ink-secondary)] mb-1">
                    {lang === 'fa' ? 'عمق (km)' : 'Depth (km)'}
                  </label>
                  <input
                    id="rev-depth"
                    type="number"
                    step="1"
                    min="1"
                    max="300"
                    value={revDepth}
                    onChange={(e) => setRevDepth(e.target.value)}
                    className="w-full px-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                  />
                </div>
              </div>

              <div className="text-xs">
                <label htmlFor="rev-status" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'وضعیت اعتبارسنجی' : 'Validation Status'}
                </label>
                <select
                  id="rev-status"
                  value={revStatus}
                  onChange={(e) => setRevStatus(e.target.value as EventStatus)}
                  className="w-full px-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value="preliminary">{t.statuses.preliminary}</option>
                  <option value="validated">{t.statuses.validated}</option>
                  <option value="reviewed">{t.statuses.reviewed}</option>
                  <option value="retracted">{t.statuses.retracted}</option>
                </select>
              </div>

              <div className="text-xs">
                <label htmlFor="rev-note" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'یادداشت بازبینی' : 'Revision Note'}
                </label>
                <input
                  id="rev-note"
                  type="text"
                  value={revNote}
                  onChange={(e) => setRevNote(e.target.value)}
                  placeholder={lang === 'fa' ? 'مثلاً اصلاح عمق کانونی' : 'e.g., Refined centroid depth'}
                  className="w-full px-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                />
              </div>

              <button
                type="submit"
                disabled={submittingReview}
                className="w-full py-2 text-xs font-semibold rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white disabled:opacity-60"
              >
                {submittingReview
                  ? lang === 'fa'
                    ? 'در حال ثبت نسخه...'
                    : 'Applying Revision...'
                  : lang === 'fa'
                    ? 'ثبت بازبینی و ارزیابی سیاست پردازش'
                    : 'Submit Review Revision'}
              </button>
            </form>

            <div className="lg:col-span-12">
              <UsgsDetailPanel lang={lang} event={event} />
            </div>
          </div>
        )}

        {activeTab === 'shakemap' && activeShakeMap && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1 p-1 bg-[var(--bg-subtle)] rounded-md border border-[var(--border-hairline)]">
                {(['mmi', 'pga', 'pgv'] as MapLayerType[]).map((lyr) => (
                  <button
                    key={lyr}
                    type="button"
                    onClick={() => setMapLayer(lyr)}
                    className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                      mapLayer === lyr
                        ? 'bg-[var(--bg-surface)] text-[var(--ink-primary)] shadow-xs'
                        : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {t.layers[lyr]}
                  </button>
                ))}
              </div>
              <div className="text-xs font-mono text-[var(--ink-secondary)]">
                {activeShakeMap.productId} · {activeShakeMap.cells.length} grid cells
              </div>
            </div>

            <IranWebGisMap
              lang={lang}
              events={[
                {
                  eventId: event.eventId,
                  latitude: activeSolution.latitude,
                  longitude: activeSolution.longitude,
                  magnitude: activeSolution.magnitude,
                  depthKm: activeSolution.depthKm,
                  regionEn: activeSolution.regionEn,
                  regionFa: activeSolution.regionFa,
                  alertTier: activeRelease?.alertTier ?? 'green',
                  isReplay: event.isReplay,
                },
              ]}
              selectedEventId={event.eventId}
              activeShakeMap={activeShakeMap}
              activeLayer={mapLayer === 'pga' || mapLayer === 'pgv' ? mapLayer : 'mmi'}
              zoomToShakeMap={true}
              onCellSelect={setSelectedCell}
              selectedCellId={selectedCell?.cellId}
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4 space-y-3">
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'درخت منطقی GMPE و پارامترهای چشمه' : 'GMPE Logic Tree & Rupture Parameters'}
                </h3>
                <div className="space-y-2 text-xs">
                  {activeShakeMap.gmpeWeights.map((w) => (
                    <div key={w.modelId} className="space-y-1">
                      <div className="flex justify-between">
                        <span>{w.label}</span>
                        <span className="font-mono font-semibold">{(w.weight * 100).toFixed(0)}%</span>
                      </div>
                      <div className="h-2 bg-[var(--bg-subtle)] rounded overflow-hidden">
                        <div
                          className="h-full bg-[var(--accent-seismic)]"
                          style={{ width: `${w.weight * 100}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4 space-y-3">
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'گیت‌های کنترل کیفیت (S08 QC)' : 'Automated Quality Control Gates (S08)'}
                </h3>
                <ul className="space-y-2 text-xs">
                  {activeShakeMap.qcNotes.map((note, idx) => (
                    <li key={idx} className="flex items-start gap-2 text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                      <span className="text-[var(--ink-primary)]">{note}</span>
                    </li>
                  ))}
                  <li className="text-[var(--ink-secondary)] font-mono">
                    SA(0.3s) max: {activeShakeMap.maxSa03G.toFixed(3)} g · SA(1.0s) max: {activeShakeMap.maxSa10G.toFixed(3)} g
                  </li>
                </ul>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'exposure' && activeImpact && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[var(--border-hairline)]">
              <h2 className="text-base font-semibold">
                {lang === 'fa'
                  ? 'توزیع جمعیت و ساختمان‌های در معرض بر حسب شدت مرکالی (MMI)'
                  : 'Population & Building Exposure by Mercalli Intensity (MMI)'}
              </h2>
            </div>
            <DataTable
              lang={lang}
              rows={activeImpact.mmiExposureBins}
              columns={exposureColumns}
              getRowKey={(b) => b.binLabel}
              compact
            />
          </div>
        )}

        {activeTab === 'damage' && activeImpact && (
          <div className="space-y-6">
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4">
              <h2 className="text-base font-semibold">
                {lang === 'fa' ? 'توزیع وضعیت خرابی سازه‌ای (DS0 تا DS4)' : 'Structural Damage States (DS0 – DS4)'}
              </h2>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                {[
                  ['DS0 · None', activeImpact.damage.ds0None],
                  ['DS1 · Slight', activeImpact.damage.ds1Slight],
                  ['DS2 · Moderate', activeImpact.damage.ds2Moderate],
                  ['DS3 · Extensive', activeImpact.damage.ds3Extensive],
                  ['DS4 · Complete', activeImpact.damage.ds4Complete],
                ].map(([label, val]) => (
                  <div
                    key={String(label)}
                    className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                  >
                    <div className="text-[var(--ink-secondary)]">{label}</div>
                    <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                      {formatNum(Math.round(Number(val)), lang)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
              <div className="p-4 border-b border-[var(--border-hairline)]">
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'تفکیک خرابی بر اساس تیپ سازه‌ای' : 'Damage Breakdown by Building Typology'}
                </h3>
              </div>
              <DataTable
                lang={lang}
                rows={activeImpact.typologyBreakdown}
                columns={typologyColumns}
                getRowKey={(row) => row.typology}
                compact
              />
            </div>
          </div>
        )}

        {activeTab === 'loss' && activeImpact && (
          <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'خسارت مستقیم کل' : 'Total Direct Economic Loss'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  ${formatNum(activeImpact.directLossMillionUsd, lang, 2)}M
                </div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'خسارت سازه‌ای / محتویات' : 'Structural / Contents Split'}
                </div>
                <div className="mt-1 text-base font-mono font-semibold tabular-nums">
                  ${formatNum(activeImpact.structuralLossMillionUsd, lang, 1)}M / $
                  {formatNum(activeImpact.contentsLossMillionUsd, lang, 1)}M
                </div>
              </div>
              <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'حجم آوار برآوردی' : 'Estimated Debris Mass'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(activeImpact.debrisThousandTons, lang, 1)} kt
                </div>
              </div>
            </div>

            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
              <div className="p-4 border-b border-[var(--border-hairline)]">
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'توزیع استانی خسارت و پیامد' : 'Provincial Impact Distribution'}
                </h3>
              </div>
              <DataTable
                lang={lang}
                rows={activeImpact.provinceImpacts}
                columns={provinceImpactColumns}
                getRowKey={(row) => row.provinceEn}
                compact
              />
            </div>
          </div>
        )}

        {activeTab === 'casualties' && activeImpact && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                {lang === 'fa' ? 'برآورد پیامدهای انسانی و آوارگی' : 'Human Casualty & Displacement Estimates'}
              </h2>
              <span className="text-xs font-mono text-[var(--ink-secondary)]">
                {activeImpact.isNighttimeLocal ? 'Nighttime Occupancy' : 'Daytime Occupancy'} (Factor:{' '}
                {activeImpact.daytimeOccupancyFactor})
              </span>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="p-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'فوت‌شدگان برآوردی (عدد صحیح)' : 'Estimated Fatalities'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(Math.round(activeImpact.expectedFatalitiesExact), lang)}
                </div>
                <div className="mt-1 text-[11px] font-mono text-[var(--ink-secondary)]">
                  Exact E[F]: {activeImpact.expectedFatalitiesExact.toFixed(3)}
                </div>
              </div>
              <div className="p-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'مصدومان شدید' : 'Severe Injuries'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(Math.round(activeImpact.expectedSevereInjuriesExact), lang)}
                </div>
                <div className="mt-1 text-[11px] font-mono text-[var(--ink-secondary)]">
                  Exact E[S]: {activeImpact.expectedSevereInjuriesExact.toFixed(3)}
                </div>
              </div>
              <div className="p-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'مصدومان سرپایی' : 'Minor Injuries'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(Math.round(activeImpact.expectedMinorInjuriesExact), lang)}
                </div>
              </div>
              <div className="p-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'جمعیت بی‌خانمان / نیازمند اسکان' : 'Displaced Population'}
                </div>
                <div className="mt-1 text-2xl font-mono font-bold tabular-nums">
                  {formatNum(Math.round(activeImpact.displacedPopulationExact), lang)}
                </div>
              </div>
            </div>
          </div>
        )}

        {activeTab === 'reports' && activeRelease && (
          <ReportSheet
            lang={lang}
            event={event}
            release={activeRelease}
            shakeMap={activeShakeMap}
            impact={activeImpact}
            template={reportTemplate}
            onTemplateChange={setReportTemplate}
          />
        )}

        {activeTab === 'versions' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
              <div>
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'کنترل بازپردازش و آزمون Revision Guard' : 'Reprocessing & Revision Guard Controls'}
                </h3>
                <p className="text-xs text-[var(--ink-secondary)]">
                  {lang === 'fa'
                    ? 'آزمون رفتار سامانه در برابر اتمام دیرهنگام پردازش نسخه قدیمی بدون بازنویسی نسخه جدید.'
                    : 'Trigger an on-demand reprocessing cycle or simulate a late R1 result blocked by Revision Guard.'}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleReprocess(false)}
                  className="px-3 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
                >
                  {lang === 'fa' ? 'بازپردازش نسخه فعال' : 'Reprocess Event'}
                </button>
                {event.latestRevision >= 2 && (
                  <button
                    type="button"
                    onClick={() => handleReprocess(true)}
                    className="px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                  >
                    {lang === 'fa' ? 'آزمون تأخیر نسخه قدیمی' : 'Simulate Late R1 Guard'}
                  </button>
                )}
              </div>
            </div>

            {reprocessMsg && (
              <div className="p-3 rounded border border-teal-300 bg-teal-50 dark:bg-teal-950/30 dark:border-teal-800 text-xs">
                {reprocessMsg}
              </div>
            )}

            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
              <div className="p-4 border-b border-[var(--border-hairline)]">
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'تاریخچه نسخه‌های رخداد (Revisions)' : 'Immutable Revision History'}
                </h3>
              </div>
              <DataTable
                lang={lang}
                rows={[...event.revisions].reverse()}
                columns={revisionColumns}
                getRowKey={(rev) => rev.revisionId}
                compact
              />
            </div>

            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
              <div className="p-4 border-b border-[var(--border-hairline)]">
                <h3 className="text-sm font-semibold">
                  {lang === 'fa' ? 'صف وظایف Outbox رخداد' : 'Event Outbox Job Audit'}
                </h3>
              </div>
              <DataTable
                lang={lang}
                rows={eventJobs}
                columns={outboxColumns}
                getRowKey={(job) => job.jobId}
                compact
              />
            </div>
          </div>
        )}

        {activeTab === 'downloads' && activeShakeMap && activeImpact && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-3">
              <div className="text-sm font-semibold">ShakeMap Spatial Grid (GeoJSON)</div>
              <div className="text-xs font-mono text-[var(--ink-secondary)]">
                {activeShakeMap.productId} · {activeShakeMap.cells.length} cells · Checksum:{' '}
                {activeShakeMap.checksum}
              </div>
              <a
                href={`/api/v1/products/${encodeURIComponent(activeShakeMap.productId)}/download`}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
              >
                <Download className="w-3.5 h-3.5" />
                {lang === 'fa' ? 'دانلود GeoJSON' : 'Download GeoJSON'}
              </a>
            </div>

            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-3">
              <div className="text-sm font-semibold">Rapid Impact Statistics (JSON)</div>
              <div className="text-xs font-mono text-[var(--ink-secondary)]">
                {activeImpact.productId} · Checksum: {activeImpact.checksum}
              </div>
              <a
                href={`/api/v1/products/${encodeURIComponent(activeImpact.productId)}/download`}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
              >
                <Download className="w-3.5 h-3.5" />
                {lang === 'fa' ? 'دانلود آمار JSON' : 'Download Impact JSON'}
              </a>
            </div>
          </div>
        )}

        {activeTab === 'methodology' && activeShakeMap && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4 text-sm">
            <h2 className="text-base font-semibold">
              {lang === 'fa' ? 'روش‌شناسی علمی و فرضیات مدل‌سازی' : 'Scientific Methodology & Model Assumptions'}
            </h2>
            <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
              {lang === 'fa'
                ? 'محاسبات فازهای ۱ تا ۳ به‌صورت مدل‌محور و قطعی با ترکیب روابط کاهندگی منطقه‌ای ایران (درخت منطقی GMPE)، مقیاس‌گذاری طول گسلش ولز و کوپراسمیت، ضرایب ساختگاهی Vs30، تبدیل شدت وردن و منحنی‌های شکنندگی لگ‌نرمال در چهار رده سازه‌ای انجام می‌شوند.'
                : 'Phases 1–3 execute deterministic model-based ground-motion and rapid impact pipelines using regionally weighted Iranian GMPE logic trees, Wells & Coppersmith subsurface rupture scaling, Vs30 basin amplification proxies, Worden et al. (2012) GMICE intensity conversion, and lognormal fragility curves across four Iranian residential structural classes.'}
            </p>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-1">
                <div className="font-semibold">
                  {lang === 'fa' ? 'پهنه لرزه‌زمین‌ساختی:' : 'Seismotectonic Province:'}
                </div>
                <div>{zoneInfo ? (lang === 'fa' ? zoneInfo.nameFa : zoneInfo.nameEn) : activeSolution.seismotectonicZone}</div>
              </div>
              <div className="p-4 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] space-y-1">
                <div className="font-semibold">
                  {lang === 'fa' ? 'مدل‌های خانواده پروژه:' : 'Linked Scientific Model Families:'}
                </div>
                <div className="font-mono">Risk-EQ (Ground Motion) · SysCat (Residential Fragility)</div>
              </div>
            </div>
          </div>
        )}

        {(activeTab === 'observations' || activeTab === 'infrastructure' || activeTab === 'emergency') && (
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-semibold">
                {t.tabs[activeTab]} —{' '}
                {activeTab === 'observations'
                  ? 'Phase 4 Roadmap Preview (S04 / Observation Conditioning)'
                  : activeTab === 'infrastructure'
                    ? 'Phase 5 Roadmap Preview (IndusCat / FiCat-EQ Lifelines)'
                    : 'Phase 6 Roadmap Preview (GovernCat / ResiCat Decision Support)'}
              </h2>
              <span className="text-xs font-mono text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'در نقشه راه فازهای ۴–۶' : 'Scheduled in Roadmap Phases 4–6'}
              </span>
            </div>
            <p className="text-xs text-[var(--ink-secondary)]">
              {activeTab === 'observations'
                ? lang === 'fa'
                  ? 'در فاز ۴، رکوردهای شتاب‌نگاری BHRC/IIEES پس از کنترل کیفیت به روش درون‌یابی شرطی MVN وارد شده و نقشه جنبش زمین و عدم قطعیت P05/P50/P95 را اصلاح می‌کنند.'
                  : 'In Phase 4, quality-controlled strong-motion records (BHRC/IIEES) condition ShakeMap grids via multivariate normal interpolation and derive correlated P05/P50/P95 uncertainty bounds.'
                : activeTab === 'infrastructure'
                  ? lang === 'fa'
                    ? 'در فاز ۵، شریان‌های حیاتی (برق، گاز، آب، بیمارستان‌ها و محورهای جاده‌ای) و پورتفوی بیمه‌ای FiCat-EQ با این نقشه شدت تلاقی داده می‌شوند.'
                    : 'In Phase 5, lifelines (power, gas, water, hospitals, highways) and FiCat-EQ insurance portfolios intersect directly with this ShakeMap intensity footprint.'
                  : lang === 'fa'
                    ? 'در فاز ۶ (GovernCat / ResiCat)، خروجی جمعیت بی‌خانمان و مصدومان شدید این رخداد برای برآورد چادر، تیم جست‌وجو و نجات، و تحلیل شکاف ظرفیت استانی استفاده می‌شود.'
                    : 'In Phase 6 (GovernCat / ResiCat), displaced population and severe injury outputs feed shelter tent quotas, SAR deployments, and provincial capacity gap analysis.'}
            </p>
            {activeImpact && activeTab === 'emergency' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs pt-2">
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--ink-secondary)]">
                    {lang === 'fa' ? 'برآورد چادر اسکان اضطراری (پیش‌نمایش)' : 'Indicative Shelter Tents (Preview)'}
                  </div>
                  <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                    {formatNum(Math.ceil(activeImpact.displacedPopulationExact / 4.2), lang)}
                  </div>
                </div>
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--ink-secondary)]">
                    {lang === 'fa' ? 'تخت بیمارستانی تروما مورد نیاز' : 'Indicative Trauma Beds'}
                  </div>
                  <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                    {formatNum(Math.round(activeImpact.expectedSevereInjuriesExact), lang)}
                  </div>
                </div>
                <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                  <div className="text-[var(--ink-secondary)]">
                    {lang === 'fa' ? 'تیم‌های عملیاتی SAR پیشنهادی' : 'Indicative SAR Teams'}
                  </div>
                  <div className="mt-1 text-lg font-mono font-bold tabular-nums">
                    {formatNum(Math.max(2, Math.ceil(activeImpact.damage.ds4Complete / 45)), lang)}
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
