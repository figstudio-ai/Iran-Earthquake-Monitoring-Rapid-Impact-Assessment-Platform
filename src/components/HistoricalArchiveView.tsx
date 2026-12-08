import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  History,
  Play,
  RefreshCw,
  Search,
} from 'lucide-react';
import { matchesHistoricalQuery, resolveSourceRecordUrl } from '../core/eventEngine';
import { HISTORICAL_SCENARIOS } from '../core/iranData';
import type {
  AlertDeliveryRecord,
  EventRevision,
  HistoricalFdsnRecord,
  HistoricalScenario,
  OutboxJob,
  SourceHealthStatus,
  SourceRecord,
} from '../core/types';
import { formatDateTime, formatNum, STRINGS, type Lang } from '../i18n';
import { DataTable, type DataTableColumn } from './DataTable';
import type { EventSummaryItem } from './MonitorView';

interface UnifiedLogsResponse {
  summary: {
    totalEvents: number;
    historicalEventsCount: number;
    liveEventsCount: number;
    totalSourceRecords: number;
    totalRevisions: number;
    totalOutboxJobs: number;
    totalDeliveries: number;
  };
  sourceRecords: Array<{
    eventId: string;
    isReplay: boolean;
    provinceEn: string;
    provinceFa: string;
    sourceRecord: SourceRecord;
  }>;
  revisions: Array<{
    eventId: string;
    isReplay: boolean;
    revision: EventRevision;
  }>;
  outboxJobs: OutboxJob[];
  deliveryLogs: AlertDeliveryRecord[];
}

interface HistoricalArchiveViewProps {
  lang: Lang;
  events: EventSummaryItem[];
  sourceHealth?: SourceHealthStatus[];
  onRunReplay: (scenarioId: string, openDetail?: boolean) => Promise<void>;
  onBatchLoadAll: () => Promise<void>;
  onImportFdsnRecords: (records: HistoricalFdsnRecord[], openFirstDetail?: boolean) => Promise<void>;
  onOpenEventDetail: (eventId: string) => void;
}

type ArchiveSubTab = 'landmark' | 'fdsn' | 'logs';
type EraFilter = 'all' | 'pre1970' | '1970_1999' | '2000_2014' | '2015_present';
type LogCategory = 'sourceRecords' | 'revisions' | 'outboxJobs' | 'deliveryLogs';

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function csvEscape(val: unknown): string {
  const s = val === undefined || val === null ? '' : String(val);
  if (/[",\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export const HistoricalArchiveView: React.FC<HistoricalArchiveViewProps> = ({
  lang,
  events,
  sourceHealth,
  onRunReplay,
  onBatchLoadAll,
  onImportFdsnRecords,
  onOpenEventDetail,
}) => {
  const t = STRINGS[lang];
  const [subTab, setSubTab] = useState<ArchiveSubTab>('landmark');

  // Sub-tab 1: Curated Landmark Iran Historical Catalog
  const [searchLandmark, setSearchLandmark] = useState('');
  const [eraFilter, setEraFilter] = useState<EraFilter>('all');
  const [provinceFilter, setProvinceFilter] = useState('ALL');
  const [minMagLandmark, setMinMagLandmark] = useState<number>(0);
  const [busyScenarioId, setBusyScenarioId] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);

  // Sub-tab 2: Live FDSN Instrumental Catalog (1900–Present)
  const currentYear = new Date().getUTCFullYear();
  const [fdsnAgency, setFdsnAgency] = useState('USGS');
  const [startYear, setStartYear] = useState(1970);
  const [endYear, setEndYear] = useState(currentYear);
  const [minMagFdsn, setMinMagFdsn] = useState(5.5);
  const [limitFdsn, setLimitFdsn] = useState(150);
  const [fdsnSearch, setFdsnSearch] = useState('');
  const [fdsnRecords, setFdsnRecords] = useState<HistoricalFdsnRecord[]>([]);
  const [fdsnLoading, setFdsnLoading] = useState(false);
  const [fdsnError, setFdsnError] = useState<string | null>(null);
  const [fdsnFetchedOnce, setFdsnFetchedOnce] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [importingBatch, setImportingBatch] = useState(false);

  // Sub-tab 3: Unified Data & Audit Logs
  const [logsData, setLogsData] = useState<UnifiedLogsResponse | null>(null);
  const [logsLoading, setLogsLoading] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logCategory, setLogCategory] = useState<LogCategory>('sourceRecords');
  const [logSearch, setLogSearch] = useState('');

  const visibleLandmarkRef = useRef<HistoricalScenario[]>([]);
  const hasSyncedLandmarkRef = useRef(false);
  const visibleFdsnRef = useRef<HistoricalFdsnRecord[]>([]);
  const hasSyncedFdsnRef = useRef(false);
  const visibleLogSourcesRef = useRef<UnifiedLogsResponse['sourceRecords']>([]);
  const visibleLogRevisionsRef = useRef<UnifiedLogsResponse['revisions']>([]);
  const visibleLogJobsRef = useRef<UnifiedLogsResponse['outboxJobs']>([]);
  const visibleLogDeliveriesRef = useRef<UnifiedLogsResponse['deliveryLogs']>([]);

  const syncVisibleLandmark = useCallback((rows: HistoricalScenario[]) => {
    hasSyncedLandmarkRef.current = true;
    visibleLandmarkRef.current = rows;
  }, []);
  const syncVisibleFdsn = useCallback((rows: HistoricalFdsnRecord[]) => {
    hasSyncedFdsnRef.current = true;
    visibleFdsnRef.current = rows;
  }, []);
  const syncVisibleLogSources = useCallback((rows: UnifiedLogsResponse['sourceRecords']) => {
    visibleLogSourcesRef.current = rows;
  }, []);
  const syncVisibleLogRevisions = useCallback((rows: UnifiedLogsResponse['revisions']) => {
    visibleLogRevisionsRef.current = rows;
  }, []);
  const syncVisibleLogJobs = useCallback((rows: UnifiedLogsResponse['outboxJobs']) => {
    visibleLogJobsRef.current = rows;
  }, []);
  const syncVisibleLogDeliveries = useCallback((rows: UnifiedLogsResponse['deliveryLogs']) => {
    visibleLogDeliveriesRef.current = rows;
  }, []);

  const replayEventByScenario = useMemo(() => {
    const map = new Map<string, EventSummaryItem>();
    for (const ev of events) {
      if (ev.replayScenarioId) {
        map.set(ev.replayScenarioId, ev);
      }
    }
    return map;
  }, [events]);

  const landmarkProvinces = useMemo(() => {
    const set = new Set<string>();
    for (const s of HISTORICAL_SCENARIOS) {
      set.add(s.provinceEn);
    }
    return Array.from(set).sort();
  }, []);

  const filteredLandmark = useMemo(() => {
    return HISTORICAL_SCENARIOS.filter((sc) => {
      if (sc.magnitude < minMagLandmark) return false;
      if (provinceFilter !== 'ALL' && sc.provinceEn !== provinceFilter) return false;
      if (eraFilter === 'pre1970' && sc.yearGregorian >= 1970) return false;
      if (eraFilter === '1970_1999' && (sc.yearGregorian < 1970 || sc.yearGregorian > 1999)) return false;
      if (eraFilter === '2000_2014' && (sc.yearGregorian < 2000 || sc.yearGregorian > 2014)) return false;
      if (eraFilter === '2015_present' && sc.yearGregorian < 2015) return false;
      return matchesHistoricalQuery(searchLandmark, sc.magnitude, [
        sc.scenarioId,
        sc.titleEn,
        sc.titleFa,
        sc.provinceEn,
        sc.provinceFa,
        sc.faultNameEn,
        sc.faultNameFa,
        sc.summaryEn,
        sc.summaryFa,
        sc.yearGregorian,
        sc.yearJalali,
      ]);
    });
  }, [searchLandmark, eraFilter, provinceFilter, minMagLandmark]);

  const fetchFdsnArchive = useCallback(async () => {
    setFdsnLoading(true);
    setFdsnError(null);
    try {
      const qs = new URLSearchParams({
        agency: fdsnAgency,
        startYear: String(startYear),
        endYear: String(endYear),
        minMag: String(minMagFdsn),
        limit: String(limitFdsn),
      });
      const res = await fetch(`/api/v1/historical/fdsn?${qs.toString()}`);
      const body = await res.json();
      if (!res.ok) {
        throw new Error(body.error || 'FDSN archive query failed');
      }
      setFdsnRecords(body.records ?? []);
      setFdsnFetchedOnce(true);
    } catch (err) {
      setFdsnError(err instanceof Error ? err.message : 'Unable to query FDSN archive');
    } finally {
      setFdsnLoading(false);
    }
  }, [fdsnAgency, startYear, endYear, minMagFdsn, limitFdsn]);

  const fetchUnifiedLogs = useCallback(async () => {
    setLogsLoading(true);
    setLogsError(null);
    try {
      const res = await fetch('/api/v1/logs');
      if (!res.ok) throw new Error('Failed to load audit logs');
      const data = (await res.json()) as UnifiedLogsResponse;
      setLogsData(data);
    } catch (err) {
      setLogsError(err instanceof Error ? err.message : 'Failed to load logs');
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (subTab === 'fdsn' && !fdsnFetchedOnce && !fdsnLoading) {
      fetchFdsnArchive();
    } else if (subTab === 'logs') {
      fetchUnifiedLogs();
    }
  }, [subTab, fdsnFetchedOnce, fdsnLoading, fetchFdsnArchive, fetchUnifiedLogs]);

  // Also load logs summary once on mount for KPI badge counts
  useEffect(() => {
    fetchUnifiedLogs();
  }, [fetchUnifiedLogs]);

  const filteredFdsn = useMemo(() => {
    if (!fdsnSearch.trim()) return fdsnRecords;
    return fdsnRecords.filter((r) =>
      matchesHistoricalQuery(fdsnSearch, r.magnitude, [
        r.externalEventId,
        r.regionEn,
        r.regionFa,
        r.provinceEn,
        r.provinceFa,
        r.seismotectonicZone,
        r.originTimeUtc,
      ])
    );
  }, [fdsnRecords, fdsnSearch]);

  const handleComputeLandmark = async (scenarioId: string) => {
    setBusyScenarioId(scenarioId);
    try {
      await onRunReplay(scenarioId, true);
    } finally {
      setBusyScenarioId(null);
    }
  };

  const handleBatchLoadClick = async () => {
    setBatchLoading(true);
    try {
      await onBatchLoadAll();
      await fetchUnifiedLogs();
    } finally {
      setBatchLoading(false);
    }
  };

  const handleImportSingleFdsn = async (rec: HistoricalFdsnRecord) => {
    setImportingId(rec.externalEventId);
    try {
      await onImportFdsnRecords([rec], true);
    } finally {
      setImportingId(null);
    }
  };

  const handleImportBatchFdsn = async () => {
    const rowsToImport = hasSyncedFdsnRef.current ? visibleFdsnRef.current : filteredFdsn;
    if (rowsToImport.length === 0) return;
    setImportingBatch(true);
    try {
      await onImportFdsnRecords(rowsToImport.slice(0, 50), false);
      await fetchUnifiedLogs();
    } finally {
      setImportingBatch(false);
    }
  };

  const exportLandmarkCsv = () => {
    const activeRows = hasSyncedLandmarkRef.current ? visibleLandmarkRef.current : filteredLandmark;
    const headers = [
      'scenarioId',
      'yearGregorian',
      'yearJalali',
      'originTimeUtc',
      'titleEn',
      'titleFa',
      'magnitude',
      'depthKm',
      'latitude',
      'longitude',
      'provinceEn',
      'faultNameEn',
      'historicalFatalities',
      'historicalInjuries',
      'historicalDisplaced',
    ];
    const rows = activeRows.map((s) =>
      [
        s.scenarioId,
        s.yearGregorian,
        s.yearJalali,
        s.originTimeUtc,
        s.titleEn,
        s.titleFa,
        s.magnitude,
        s.depthKm,
        s.latitude,
        s.longitude,
        s.provinceEn,
        s.faultNameEn,
        s.historicalFatalities ?? '',
        s.historicalInjuries ?? '',
        s.historicalDisplaced ?? '',
      ]
        .map(csvEscape)
        .join(',')
    );
    triggerDownload(
      `iran-historical-earthquakes-${activeRows.length}.csv`,
      [headers.join(','), ...rows].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const exportFdsnCsv = () => {
    const activeRows = hasSyncedFdsnRef.current ? visibleFdsnRef.current : filteredFdsn;
    const headers = [
      'externalEventId',
      'originTimeUtc',
      'magnitude',
      'magnitudeType',
      'depthKm',
      'latitude',
      'longitude',
      'provinceEn',
      'seismotectonicZone',
      'regionEn',
      'stationCount',
      'azimuthalGap',
    ];
    const rows = activeRows.map((r) =>
      [
        r.externalEventId,
        r.originTimeUtc,
        r.magnitude,
        r.magnitudeType,
        r.depthKm,
        r.latitude,
        r.longitude,
        r.provinceEn,
        r.seismotectonicZone,
        r.regionEn,
        r.stationCount ?? '',
        r.azimuthalGap ?? '',
      ]
        .map(csvEscape)
        .join(',')
    );
    triggerDownload(
      `iran-usgs-fdsn-${startYear}-${endYear}.csv`,
      [headers.join(','), ...rows].join('\n'),
      'text/csv;charset=utf-8'
    );
  };

  const exportLogsJson = () => {
    if (!logsData) return;
    const exportedPayload = {
      ...logsData,
      exportedCategory: logCategory,
      filteredAndSorted: {
        sourceRecords:
          logCategory === 'sourceRecords' ? visibleLogSourcesRef.current : filteredLogItems.sources,
        revisions:
          logCategory === 'revisions' ? visibleLogRevisionsRef.current : filteredLogItems.revisions,
        outboxJobs:
          logCategory === 'outboxJobs' ? visibleLogJobsRef.current : filteredLogItems.jobs,
        deliveryLogs:
          logCategory === 'deliveryLogs' ? visibleLogDeliveriesRef.current : filteredLogItems.deliveries,
      },
    };
    triggerDownload(
      `iran-seismic-audit-logs.json`,
      JSON.stringify(exportedPayload, null, 2),
      'application/json'
    );
  };

  const historicalLoadedCount = events.filter((e) => e.isReplay).length;

  const filteredLogItems = useMemo(() => {
    if (!logsData) return { sources: [], revisions: [], jobs: [], deliveries: [] };
    return {
      sources: logsData.sourceRecords.filter((item) =>
        matchesHistoricalQuery(logSearch, item.sourceRecord.magnitude, [
          item.eventId,
          item.provinceEn,
          item.provinceFa,
          item.sourceRecord.agency,
          item.sourceRecord.externalEventId,
          item.sourceRecord.regionEn,
          item.sourceRecord.regionFa,
          item.sourceRecord.payloadChecksum,
        ])
      ),
      revisions: logsData.revisions.filter((item) =>
        matchesHistoricalQuery(logSearch, item.revision.solution.magnitude, [
          item.eventId,
          item.revision.revisionId,
          item.revision.triggerReason,
          item.revision.policyDecision,
          item.revision.solution.regionEn,
          item.revision.solution.provinceEn,
        ])
      ),
      jobs: logsData.outboxJobs.filter((j) =>
        matchesHistoricalQuery(logSearch, null, [
          j.jobId,
          j.eventId,
          j.jobType,
          j.status,
          j.note,
          j.idempotencyKey,
        ])
      ),
      deliveries: logsData.deliveryLogs.filter((d) =>
        matchesHistoricalQuery(logSearch, null, [
          d.deliveryId,
          d.eventId,
          d.subscriptionName,
          d.channel,
          d.alertTier,
        ])
      ),
    };
  }, [logsData, logSearch]);

  const landmarkColumns = useMemo<DataTableColumn<HistoricalScenario>[]>(
    () => [
      {
        key: 'year',
        header: lang === 'fa' ? 'سال / تاریخ' : 'Year / Origin',
        sortValue: (sc) => sc.originTimeUtc,
        searchValue: (sc) => `${sc.yearGregorian} ${sc.yearJalali} ${sc.originTimeUtc}`,
        numericSearchValue: (sc) => sc.yearGregorian,
        searchPlaceholder: lang === 'fa' ? 'مثلاً >=2000' : 'Year / >=2000',
        cellClassName: 'whitespace-nowrap font-mono tabular-nums align-top',
        render: (sc) => (
          <>
            <div className="font-semibold text-[var(--ink-primary)]">
              {sc.yearGregorian} / {sc.yearJalali} ش
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {sc.originTimeUtc.slice(0, 10)}
            </div>
          </>
        ),
      },
      {
        key: 'mag',
        header: t.colMag,
        sortValue: (sc) => sc.magnitude,
        searchValue: (sc) => `${sc.magnitude.toFixed(1)} ${sc.depthKm} ${sc.latitude} ${sc.longitude}`,
        numericSearchValue: (sc) => sc.magnitude,
        searchPlaceholder: lang === 'fa' ? 'مثلاً >=6.5' : '>=6.5',
        cellClassName: 'whitespace-nowrap font-mono tabular-nums align-top',
        render: (sc) => (
          <>
            <span className="text-sm font-bold text-[var(--ink-primary)]">
              M {formatNum(sc.magnitude, lang, 1)}
            </span>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {sc.depthKm} km · {sc.latitude.toFixed(2)}, {sc.longitude.toFixed(2)}
            </div>
          </>
        ),
      },
      {
        key: 'title',
        header: lang === 'fa' ? 'رخداد و شرح' : 'Earthquake & Summary',
        sortValue: (sc) => (lang === 'fa' ? sc.titleFa : sc.titleEn),
        searchValue: (sc) => `${sc.scenarioId} ${sc.titleEn} ${sc.titleFa} ${sc.summaryEn} ${sc.summaryFa}`,
        searchPlaceholder: lang === 'fa' ? 'عنوان / شرح...' : 'Title / summary...',
        cellClassName: 'max-w-md align-top',
        render: (sc) => (
          <>
            <div className="font-semibold text-[var(--ink-primary)]">
              {lang === 'fa' ? sc.titleFa : sc.titleEn}
            </div>
            <p className="text-[11px] text-[var(--ink-secondary)] mt-0.5 leading-relaxed">
              {lang === 'fa' ? sc.summaryFa : sc.summaryEn}
            </p>
          </>
        ),
      },
      {
        key: 'province',
        header: lang === 'fa' ? 'استان و گسل مسبب' : 'Province & Fault',
        sortValue: (sc) => (lang === 'fa' ? sc.provinceFa : sc.provinceEn),
        searchValue: (sc) => `${sc.provinceEn} ${sc.provinceFa} ${sc.faultNameEn} ${sc.faultNameFa}`,
        searchPlaceholder: lang === 'fa' ? 'استان / گسل...' : 'Province / fault...',
        cellClassName: 'whitespace-nowrap align-top',
        render: (sc) => (
          <>
            <div className="font-medium text-[var(--ink-primary)]">
              {lang === 'fa' ? sc.provinceFa : sc.provinceEn}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)]">
              {lang === 'fa' ? sc.faultNameFa : sc.faultNameEn}
            </div>
          </>
        ),
      },
      {
        key: 'impact',
        header: lang === 'fa' ? 'تلفات و خسارت تاریخی' : 'Historical Impact',
        sortValue: (sc) => sc.historicalFatalities ?? -1,
        searchValue: (sc) =>
          `${sc.historicalFatalities ?? ''} ${sc.historicalInjuries ?? ''} ${sc.historicalDisplaced ?? ''}`,
        numericSearchValue: (sc) => sc.historicalFatalities ?? null,
        searchPlaceholder: lang === 'fa' ? 'فوت / >=1000' : 'Count / >=1000',
        cellClassName: 'whitespace-nowrap font-mono tabular-nums align-top',
        render: (sc) => (
          <>
            {typeof sc.historicalFatalities === 'number' ? (
              <div>
                {lang === 'fa' ? 'فوت:' : 'Fatalities:'}{' '}
                <strong className="text-[var(--ink-primary)]">
                  {formatNum(sc.historicalFatalities, lang)}
                </strong>
              </div>
            ) : null}
            {typeof sc.historicalInjuries === 'number' ? (
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'مصدوم:' : 'Injuries:'} {formatNum(sc.historicalInjuries, lang)}
              </div>
            ) : null}
            {typeof sc.historicalDisplaced === 'number' ? (
              <div className="text-[11px] text-[var(--ink-secondary)]">
                {lang === 'fa' ? 'آواره:' : 'Displaced:'} {formatNum(sc.historicalDisplaced, lang)}
              </div>
            ) : null}
          </>
        ),
      },
      {
        key: 'analyze',
        header: lang === 'fa' ? 'تحلیل و بازپخش' : 'Analyze',
        align: 'end',
        sortValue: (sc) => replayEventByScenario.get(sc.scenarioId)?.eventId ?? 'zzz',
        searchValue: (sc) => {
          const ev = replayEventByScenario.get(sc.scenarioId);
          return ev ? `${ev.eventId} computed open` : 'pending uncomputed';
        },
        searchPlaceholder: lang === 'fa' ? 'وضعیت / شناسه...' : 'EQ ID / status...',
        cellClassName: 'whitespace-nowrap align-top',
        render: (sc) => {
          const computedEv = replayEventByScenario.get(sc.scenarioId);
          const isBusy = busyScenarioId === sc.scenarioId;
          return (
            <div className="flex flex-col items-end gap-1.5">
              <button
                type="button"
                disabled={isBusy}
                onClick={() => handleComputeLandmark(sc.scenarioId)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white disabled:opacity-60"
              >
                <Play className="w-3 h-3" />
                {isBusy
                  ? lang === 'fa'
                    ? 'در حال محاسبه...'
                    : 'Computing...'
                  : lang === 'fa'
                    ? 'محاسبه و بررسی'
                    : 'Compute & Inspect'}
              </button>
              {computedEv && (
                <button
                  type="button"
                  onClick={() => onOpenEventDetail(computedEv.eventId)}
                  className="text-[11px] font-mono text-[var(--accent-seismic)] hover:underline"
                >
                  {computedEv.eventId} ({lang === 'fa' ? 'بازبینی' : 'Open'})
                </button>
              )}
            </div>
          );
        },
      },
    ],
    [lang, t.colMag, replayEventByScenario, busyScenarioId]
  );

  const fdsnColumns = useMemo<DataTableColumn<HistoricalFdsnRecord>[]>(
    () => [
      {
        key: 'time',
        header: t.colTime,
        sortValue: (rec) => rec.originTimeUtc,
        searchValue: (rec) => `${rec.originTimeUtc} ${rec.externalEventId}`,
        searchPlaceholder: lang === 'fa' ? 'تاریخ / ID...' : 'Date / USGS ID...',
        cellClassName: 'whitespace-nowrap font-mono tabular-nums',
        render: (rec) => (
          <>
            <div className="text-[var(--ink-primary)]">{formatDateTime(rec.originTimeUtc, lang)}</div>
            <div className="text-[11px] text-[var(--ink-secondary)]">{rec.externalEventId}</div>
          </>
        ),
      },
      {
        key: 'mag',
        header: t.colMag,
        sortValue: (rec) => rec.magnitude,
        searchValue: (rec) => `${rec.magnitude.toFixed(1)} ${rec.magnitudeType}`,
        numericSearchValue: (rec) => rec.magnitude,
        searchPlaceholder: lang === 'fa' ? '>=5.5' : '>=5.5',
        cellClassName: 'whitespace-nowrap font-mono font-bold',
        render: (rec) => (
          <>
            M {formatNum(rec.magnitude, lang, 1)}{' '}
            <span className="font-normal text-[var(--ink-secondary)]">{rec.magnitudeType}</span>
          </>
        ),
      },
      {
        key: 'depth',
        header: t.colDepth,
        sortValue: (rec) => rec.depthKm,
        searchValue: (rec) => `${rec.depthKm.toFixed(1)} km`,
        numericSearchValue: (rec) => rec.depthKm,
        searchPlaceholder: '<=20',
        cellClassName: 'whitespace-nowrap font-mono tabular-nums',
        render: (rec) => `${formatNum(rec.depthKm, lang, 1)} km`,
      },
      {
        key: 'region',
        header: t.colRegion,
        sortValue: (rec) => (lang === 'fa' ? rec.regionFa : rec.regionEn),
        searchValue: (rec) => `${rec.regionEn} ${rec.regionFa} ${rec.provinceEn} ${rec.provinceFa}`,
        searchPlaceholder: lang === 'fa' ? 'منطقه / استان...' : 'Region / province...',
        render: (rec) => (
          <>
            <div className="font-medium text-[var(--ink-primary)]">
              {lang === 'fa' ? rec.regionFa : rec.regionEn}
            </div>
            <div className="text-[11px] text-[var(--ink-secondary)] flex items-center gap-2">
              <span>{lang === 'fa' ? rec.provinceFa : rec.provinceEn}</span>
              {rec.usgsUrl && (
                <a
                  href={rec.usgsUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-[var(--accent-seismic)] hover:underline"
                >
                  USGS <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>
          </>
        ),
      },
      {
        key: 'coords',
        header: lang === 'fa' ? 'مختصات و پهنه' : 'Coords & Zone',
        sortValue: (rec) => rec.seismotectonicZone,
        searchValue: (rec) =>
          `${rec.latitude.toFixed(2)} ${rec.longitude.toFixed(2)} ${rec.seismotectonicZone}`,
        searchPlaceholder: lang === 'fa' ? 'پهنه / مختصات...' : 'Zone / coords...',
        cellClassName: 'whitespace-nowrap font-mono text-[11px] text-[var(--ink-secondary)]',
        render: (rec) => (
          <>
            <div>
              {rec.latitude.toFixed(2)}, {rec.longitude.toFixed(2)}
            </div>
            <div>{rec.seismotectonicZone}</div>
          </>
        ),
      },
      {
        key: 'analyze',
        header: lang === 'fa' ? 'اجرای مدل' : 'Analyze',
        align: 'end',
        sortValue: (rec) => replayEventByScenario.get(`fdsn_${rec.externalEventId}`)?.eventId ?? 'zzz',
        searchValue: (rec) => {
          const ex = replayEventByScenario.get(`fdsn_${rec.externalEventId}`);
          return ex ? `${ex.eventId} computed` : 'run shakemap';
        },
        searchPlaceholder: lang === 'fa' ? 'وضعیت...' : 'Status / EQ...',
        cellClassName: 'whitespace-nowrap',
        render: (rec) => {
          const existing = replayEventByScenario.get(`fdsn_${rec.externalEventId}`);
          const isBusy = importingId === rec.externalEventId;
          return existing ? (
            <button
              type="button"
              onClick={() => onOpenEventDetail(existing.eventId)}
              className="px-3 py-1 text-xs font-semibold rounded border border-[var(--accent-seismic)] text-[var(--accent-seismic)]"
            >
              {existing.eventId}
            </button>
          ) : (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => handleImportSingleFdsn(rec)}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white disabled:opacity-60"
            >
              <Play className="w-3 h-3" />
              {isBusy
                ? lang === 'fa'
                  ? 'در حال اجرا...'
                  : 'Running...'
                : lang === 'fa'
                  ? 'اجرای ShakeMap'
                  : 'Run ShakeMap'}
            </button>
          );
        },
      },
    ],
    [lang, t.colTime, t.colMag, t.colDepth, t.colRegion, replayEventByScenario, importingId]
  );

  type LogSourceItem = UnifiedLogsResponse['sourceRecords'][number];
  type LogRevisionItem = UnifiedLogsResponse['revisions'][number];

  const sourceLogColumns = useMemo<DataTableColumn<LogSourceItem>[]>(
    () => [
      {
        key: 'eventId',
        header: t.colEventId,
        sortValue: (row) => row.eventId,
        searchValue: (row) => row.eventId,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (row) => (
          <button
            type="button"
            onClick={() => onOpenEventDetail(row.eventId)}
            className="text-[var(--accent-seismic)] font-semibold hover:underline"
          >
            {row.eventId}
          </button>
        ),
      },
      {
        key: 'agency',
        header: lang === 'fa' ? 'مرجع و شناسه خارجی' : 'Agency & External ID',
        sortValue: (row) => `${row.sourceRecord.agency} ${row.sourceRecord.externalEventId}`,
        searchValue: (row) => `${row.sourceRecord.agency} ${row.sourceRecord.externalEventId}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (row) => (
          <>
            <span className="font-semibold">{row.sourceRecord.agency}</span> ·{' '}
            <span className="text-[var(--ink-secondary)]">{row.sourceRecord.externalEventId}</span>
            {resolveSourceRecordUrl(row.sourceRecord) && (
              <>
                {' '}
                <a
                  href={resolveSourceRecordUrl(row.sourceRecord)!}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-0.5 text-[var(--accent-seismic)] hover:underline"
                >
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </>
            )}
          </>
        ),
      },
      {
        key: 'time',
        header: t.colTime,
        sortValue: (row) => row.sourceRecord.originTimeUtc,
        searchValue: (row) => row.sourceRecord.originTimeUtc,
        cellClassName: 'font-mono whitespace-nowrap text-[var(--ink-secondary)]',
        render: (row) => formatDateTime(row.sourceRecord.originTimeUtc, lang),
      },
      {
        key: 'magDepth',
        header: `${t.colMag} / ${t.colDepth}`,
        sortValue: (row) => row.sourceRecord.magnitude,
        searchValue: (row) =>
          `${row.sourceRecord.magnitude.toFixed(1)} ${row.sourceRecord.magnitudeType} ${row.sourceRecord.depthKm.toFixed(1)}`,
        numericSearchValue: (row) => row.sourceRecord.magnitude,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (row) => (
          <>
            M {formatNum(row.sourceRecord.magnitude, lang, 1)} ({row.sourceRecord.magnitudeType}) ·{' '}
            {formatNum(row.sourceRecord.depthKm, lang, 1)} km
          </>
        ),
      },
      {
        key: 'region',
        header: t.colRegion,
        sortValue: (row) => (lang === 'fa' ? row.sourceRecord.regionFa : row.sourceRecord.regionEn),
        searchValue: (row) => `${row.sourceRecord.regionEn} ${row.sourceRecord.regionFa} ${row.provinceEn} ${row.provinceFa}`,
        render: (row) => (lang === 'fa' ? row.sourceRecord.regionFa : row.sourceRecord.regionEn),
      },
      {
        key: 'checksum',
        header: lang === 'fa' ? 'چک‌سام SHA' : 'Payload Checksum',
        sortValue: (row) => row.sourceRecord.payloadChecksum,
        searchValue: (row) => row.sourceRecord.payloadChecksum,
        cellClassName: 'font-mono text-[11px] text-[var(--ink-secondary)]',
        render: (row) => row.sourceRecord.payloadChecksum,
      },
    ],
    [lang, t.colEventId, t.colTime, t.colMag, t.colDepth, t.colRegion, onOpenEventDetail]
  );

  const revisionLogColumns = useMemo<DataTableColumn<LogRevisionItem>[]>(
    () => [
      {
        key: 'revId',
        header: lang === 'fa' ? 'شناسه نسخه' : 'Revision ID',
        sortValue: (item) => item.revision.revisionId,
        searchValue: (item) => `${item.revision.revisionId} ${item.eventId}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (item) => (
          <button
            type="button"
            onClick={() => onOpenEventDetail(item.eventId)}
            className="text-[var(--accent-seismic)] font-semibold hover:underline"
          >
            {item.revision.revisionId}
          </button>
        ),
      },
      {
        key: 'policy',
        header: lang === 'fa' ? 'سیاست پردازش' : 'Policy Decision',
        sortValue: (item) => item.revision.policyDecision,
        searchValue: (item) => `${item.revision.policyDecision} ${item.revision.status}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (item) => item.revision.policyDecision,
      },
      {
        key: 'magDepth',
        header: `${t.colMag} / ${t.colDepth}`,
        sortValue: (item) => item.revision.solution.magnitude,
        searchValue: (item) =>
          `${item.revision.solution.magnitude.toFixed(1)} ${item.revision.solution.depthKm.toFixed(1)}`,
        numericSearchValue: (item) => item.revision.solution.magnitude,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (item) => (
          <>
            M {formatNum(item.revision.solution.magnitude, lang, 1)} ·{' '}
            {formatNum(item.revision.solution.depthKm, lang, 1)} km
          </>
        ),
      },
      {
        key: 'reason',
        header: lang === 'fa' ? 'علت ثبت' : 'Trigger Reason',
        sortValue: (item) => item.revision.triggerReason,
        searchValue: (item) => item.revision.triggerReason,
        render: (item) => item.revision.triggerReason,
      },
      {
        key: 'created',
        header: lang === 'fa' ? 'زمان ثبت' : 'Timestamp',
        sortValue: (item) => item.revision.createdAtUtc,
        searchValue: (item) => item.revision.createdAtUtc,
        cellClassName: 'font-mono whitespace-nowrap text-[var(--ink-secondary)]',
        render: (item) => formatDateTime(item.revision.createdAtUtc, lang),
      },
    ],
    [lang, t.colMag, t.colDepth, onOpenEventDetail]
  );

  const outboxJobColumns = useMemo<DataTableColumn<OutboxJob>[]>(
    () => [
      {
        key: 'jobId',
        header: 'Job ID',
        sortValue: (job) => job.jobId,
        searchValue: (job) => job.jobId,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (job) => job.jobId,
      },
      {
        key: 'eventId',
        header: t.colEventId,
        sortValue: (job) => job.eventId,
        searchValue: (job) => `${job.eventId} R${job.targetRevision}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (job) => (
          <button
            type="button"
            onClick={() => onOpenEventDetail(job.eventId)}
            className="text-[var(--accent-seismic)] hover:underline"
          >
            {job.eventId} (R{job.targetRevision})
          </button>
        ),
      },
      {
        key: 'jobType',
        header: lang === 'fa' ? 'نوع' : 'Type',
        sortValue: (job) => job.jobType,
        searchValue: (job) => job.jobType,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (job) => job.jobType,
      },
      {
        key: 'status',
        header: lang === 'fa' ? 'وضعیت' : 'Status',
        sortValue: (job) => job.status,
        searchValue: (job) => job.status,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (job) => job.status,
      },
      {
        key: 'note',
        header: lang === 'fa' ? 'شرح عملیات' : 'Note',
        sortValue: (job) => job.note,
        searchValue: (job) => job.note,
        render: (job) => job.note,
      },
    ],
    [lang, t.colEventId, onOpenEventDetail]
  );

  const deliveryLogColumns = useMemo<DataTableColumn<AlertDeliveryRecord>[]>(
    () => [
      {
        key: 'deliveryId',
        header: 'Delivery ID',
        sortValue: (d) => d.deliveryId,
        searchValue: (d) => d.deliveryId,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (d) => d.deliveryId,
      },
      {
        key: 'eventId',
        header: t.colEventId,
        sortValue: (d) => d.eventId,
        searchValue: (d) => `${d.eventId} ${d.releaseId}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (d) => (
          <button
            type="button"
            onClick={() => onOpenEventDetail(d.eventId)}
            className="text-[var(--accent-seismic)] hover:underline"
          >
            {d.eventId}
          </button>
        ),
      },
      {
        key: 'rule',
        header: lang === 'fa' ? 'قانون اشتراک' : 'Rule',
        sortValue: (d) => d.subscriptionName,
        searchValue: (d) => d.subscriptionName,
        render: (d) => d.subscriptionName,
      },
      {
        key: 'channelTier',
        header: lang === 'fa' ? 'کانال و سطح' : 'Channel & Tier',
        sortValue: (d) => `${d.channel} ${d.alertTier} ${d.status}`,
        searchValue: (d) => `${d.channel} ${d.alertTier} ${d.status}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (d) => `${d.channel} · ${d.alertTier.toUpperCase()} (${d.status})`,
      },
      {
        key: 'deliveredAt',
        header: lang === 'fa' ? 'زمان ارسال' : 'Delivered At',
        sortValue: (d) => d.deliveredAtUtc,
        searchValue: (d) => d.deliveredAtUtc,
        cellClassName: 'font-mono whitespace-nowrap text-[var(--ink-secondary)]',
        render: (d) => formatDateTime(d.deliveredAtUtc, lang),
      },
    ],
    [lang, t.colEventId, onOpenEventDetail]
  );

  return (
    <div className="space-y-6">
      {/* Header & Summary KPIs (Isolated to Historical Archive Tab) */}
      <section className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-[var(--ink-primary)]">
              {lang === 'fa'
                ? 'آرشیو جامع زلزله‌های تاریخی ایران و لاگ کامل داده‌ها (۱۹۰۹ تا امروز)'
                : 'Historical Earthquakes Archive & Complete Seismic Data Logs (1909–Present)'}
            </h1>
            <p className="text-xs text-[var(--ink-secondary)] mt-1">
              {lang === 'fa'
                ? 'کاتالوگ تاریخی ایران، جست‌وجوی مستقیم آرشیو دستگاهی USGS و لاگ کامل رکوردهای خام، نسخه‌ها و هشدارها در این تب نگهداری می‌شوند تا کاشی‌های صفحه پایش زنده شلوغ نشوند.'
                : 'Curated historical ruptures, live USGS multi-decade queries, and raw ingestion/revision audit logs live here without cluttering the Live Monitor tiles.'}
            </p>
          </div>
          <div className="text-xs text-[var(--ink-secondary)] font-mono">
            {t.modelBasedDisclaimer}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 pt-2 border-t border-[var(--border-hairline)]">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-md p-3.5">
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'زلزله‌های شاخص تاریخی' : 'Landmark Iran Catalog'}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
              {formatNum(HISTORICAL_SCENARIOS.length, lang)}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
              {lang === 'fa' ? '۱۹۰۹ سیلاخور تا ۲۰۲۴ کاشمر' : '1909 Silakhor – 2024 Kashmar'}
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-md p-3.5">
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'تحلیل‌های تاریخی بارگذاری‌شده' : 'Computed Historical Runs'}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
              {formatNum(historicalLoadedCount, lang)}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'دارای ShakeMap و ارزیابی پیامد' : 'With ShakeMap & Impact Grid'}
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-md p-3.5">
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'رکوردهای آرشیو USGS FDSN' : 'Live USGS FDSN Results'}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
              {fdsnFetchedOnce ? formatNum(fdsnRecords.length, lang) : '1900+'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'جست‌وجوی مستقیم ۱۹۰۰ تا امروز' : 'On-demand instrumental query'}
            </div>
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-canvas)] rounded-md p-3.5">
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'کل لاگ‌ها و چک‌سام‌ها' : 'Audit Logs & Checksums'}
            </div>
            <div className="mt-1 text-xl font-mono font-semibold tabular-nums text-[var(--ink-primary)]">
              {logsData
                ? formatNum(
                    logsData.summary.totalSourceRecords +
                      logsData.summary.totalRevisions +
                      logsData.summary.totalOutboxJobs,
                    lang
                  )
                : '—'}
            </div>
            <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'گزارش خام، بازبینی و Outbox' : 'Sources · Revisions · Outbox'}
            </div>
          </div>
        </div>
      </section>

      {/* Sub-tab Switcher */}
      <div
        role="tablist"
        aria-label={lang === 'fa' ? 'بخش‌های آرشیو تاریخی' : 'Historical Archive Sections'}
        className="flex flex-wrap gap-2 border-b border-[var(--border-hairline)] pb-3"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'landmark'}
          onClick={() => setSubTab('landmark')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md border transition-colors ${
            subTab === 'landmark'
              ? 'bg-[var(--accent-seismic)] text-white border-transparent'
              : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-hairline)] hover:border-[var(--accent-seismic)]'
          }`}
        >
          <History className="w-3.5 h-3.5" />
          {lang === 'fa'
            ? `زلزله‌های تاریخی شاخص (${formatNum(HISTORICAL_SCENARIOS.length, lang)})`
            : `Landmark Historical Catalog (${HISTORICAL_SCENARIOS.length})`}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'fdsn'}
          onClick={() => setSubTab('fdsn')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md border transition-colors ${
            subTab === 'fdsn'
              ? 'bg-[var(--accent-seismic)] text-white border-transparent'
              : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-hairline)] hover:border-[var(--accent-seismic)]'
          }`}
        >
          <Database className="w-3.5 h-3.5" />
          {lang === 'fa'
            ? 'کاتالوگ دستگاهی کامل USGS (۱۹۰۰ تا امروز)'
            : 'Full USGS Instrumental Catalog (1900–Present)'}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'logs'}
          onClick={() => setSubTab('logs')}
          className={`inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-md border transition-colors ${
            subTab === 'logs'
              ? 'bg-[var(--accent-seismic)] text-white border-transparent'
              : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-hairline)] hover:border-[var(--accent-seismic)]'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          {lang === 'fa' ? 'لاگ کامل داده‌ها، نسخه‌ها و هشدارها' : 'All Earthquake Data & Audit Logs'}
        </button>
      </div>

      {/* SUB-TAB 1: Landmark Historical Iran Catalog (1909–2024) */}
      {subTab === 'landmark' && (
        <section className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                {lang === 'fa'
                  ? `فهرست ${formatNum(HISTORICAL_SCENARIOS.length, lang)} زلزله تاریخی بزرگ و مخرب ایران (۱۲۸۷ تا ۱۴۰۳ شمسی)`
                  : `${HISTORICAL_SCENARIOS.length} Landmark Destructive Earthquakes in Iran (1909–2024)`}
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={exportLandmarkCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent-seismic)]"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  {lang === 'fa' ? 'خروجی CSV' : 'Export CSV'}
                </button>
                <button
                  type="button"
                  onClick={handleBatchLoadClick}
                  disabled={batchLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white disabled:opacity-60"
                >
                  <Play className="w-3.5 h-3.5" />
                  {batchLoading
                    ? lang === 'fa'
                      ? 'در حال پردازش...'
                      : 'Computing All...'
                    : lang === 'fa'
                      ? `محاسبه و بارگذاری همه (${formatNum(HISTORICAL_SCENARIOS.length, lang)}) در لاگ`
                      : `Compute All ${HISTORICAL_SCENARIOS.length} into Logs`}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[var(--ink-secondary)] absolute top-2.5 start-2.5 pointer-events-none" />
                <input
                  id="historical-search-input"
                  type="search"
                  value={searchLandmark}
                  onChange={(e) => setSearchLandmark(e.target.value)}
                  placeholder={
                    lang === 'fa'
                      ? 'جست‌وجو بر اساس منطقه، استان یا بزرگی (مثلاً طبس، ۷٫۴)...'
                      : 'Search by region or magnitude (e.g. Tabas, 7.4)...'
                  }
                  aria-label={
                    lang === 'fa'
                      ? 'جست‌وجو در زلزله‌های تاریخی بر اساس منطقه یا بزرگی'
                      : 'Search historical earthquakes by region or magnitude'
                  }
                  className="w-full ps-8 pe-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
                />
              </div>

              <select
                aria-label={lang === 'fa' ? 'بازه زمانی' : 'Historical Era'}
                value={eraFilter}
                onChange={(e) => setEraFilter(e.target.value as EraFilter)}
                className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
              >
                <option value="all">{lang === 'fa' ? 'همه دوره‌ها (۱۹۰۹–۲۰۲۴)' : 'All Eras (1909–2024)'}</option>
                <option value="pre1970">{lang === 'fa' ? 'پیش از ۱۹۷۰ (۱۹۰۹–۱۹۶۹)' : 'Pre-1970 (1909–1969)'}</option>
                <option value="1970_1999">{lang === 'fa' ? 'دهه‌های ۱۹۷۰ تا ۱۹۹۹' : '1970–1999'}</option>
                <option value="2000_2014">{lang === 'fa' ? '۲۰۰۰ تا ۲۰۱۴' : '2000–2014'}</option>
                <option value="2015_present">{lang === 'fa' ? '۲۰۱۵ تا امروز' : '2015–Present'}</option>
              </select>

              <select
                aria-label={lang === 'fa' ? 'استان' : 'Province'}
                value={provinceFilter}
                onChange={(e) => setProvinceFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
              >
                <option value="ALL">{lang === 'fa' ? 'همه استان‌های ایران' : 'All Provinces'}</option>
                {landmarkProvinces.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>

              <select
                aria-label={lang === 'fa' ? 'حداقل بزرگی' : 'Minimum Magnitude'}
                value={minMagLandmark}
                onChange={(e) => setMinMagLandmark(Number(e.target.value))}
                className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] text-[var(--ink-primary)]"
              >
                <option value={0}>{lang === 'fa' ? 'همه بزرگی‌ها' : 'All Magnitudes'}</option>
                <option value={5.5}>M 5.5+</option>
                <option value={6.0}>M 6.0+</option>
                <option value={6.5}>M 6.5+</option>
                <option value={7.0}>M 7.0+</option>
              </select>
            </div>
          </div>

          <DataTable
            lang={lang}
            rows={filteredLandmark}
            columns={landmarkColumns}
            getRowKey={(sc) => sc.scenarioId}
            onProcessedRowsChange={syncVisibleLandmark}
            compact
            emptyMessage={
              lang === 'fa'
                ? 'زلزله تاریخی مطابق با منطقه یا بزرگی جست‌وجوشده یافت نشد.'
                : 'No historical earthquakes matched the entered region or magnitude filter.'
            }
          />
        </section>
      )}

      {/* SUB-TAB 2: Live USGS Instrumental Catalog (1900–Present) */}
      {subTab === 'fdsn' && (
        <section className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                  {lang === 'fa'
                    ? 'استعلام مستقیم کاتالوگ دستگاهی USGS ComCat برای ایران (۱۹۰۰ تا امروز)'
                    : 'Live USGS ComCat Historical Archive Query (Iran Box 24°–41°N, 43°–64°E)'}
                </h2>
                <p className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                  {lang === 'fa'
                    ? 'داده‌ها مستقیماً از وب‌سرویس FDSN مرکز USGS دریافت شده و برای هر رکورد امکان اجرای فوری ShakeMap و برآورد پیامد وجود دارد.'
                    : 'Queries live USGS FDSN catalog records directly across multi-decade bounds and lets you compute full ShakeMap + Rapid Impact for any earthquake.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={exportFdsnCsv}
                  disabled={filteredFdsn.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] disabled:opacity-50"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  {lang === 'fa' ? 'خروجی CSV' : 'Export CSV'}
                </button>
                <button
                  type="button"
                  onClick={handleImportBatchFdsn}
                  disabled={importingBatch || filteredFdsn.length === 0}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] hover:border-[var(--accent-seismic)] disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {importingBatch
                    ? lang === 'fa'
                      ? 'در حال ورود...'
                      : 'Importing...'
                    : lang === 'fa'
                      ? `ثبت ${Math.min(50, filteredFdsn.length)} رکورد در لاگ`
                      : `Import Top ${Math.min(50, filteredFdsn.length)} into Logs`}
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-7 gap-2.5 text-xs items-end">
              <div>
                <label htmlFor="fdsn-agency" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'منبع FDSN' : 'FDSN Source'}
                </label>
                <select
                  id="fdsn-agency"
                  value={fdsnAgency}
                  onChange={(e) => setFdsnAgency(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                >
                  {(sourceHealth && sourceHealth.length > 0
                    ? sourceHealth.map((s) => s.agency)
                    : ['USGS', 'EMSC', 'GFZ', 'ISC', 'RESIF', 'GA']
                  ).map((ag) => (
                    <option key={ag} value={ag}>
                      {ag}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fdsn-start-year" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'از سال (میلادی)' : 'Start Year'}
                </label>
                <input
                  id="fdsn-start-year"
                  type="number"
                  min={1900}
                  max={currentYear}
                  value={startYear}
                  onChange={(e) => setStartYear(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>

              <div>
                <label htmlFor="fdsn-end-year" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'تا سال (میلادی)' : 'End Year'}
                </label>
                <input
                  id="fdsn-end-year"
                  type="number"
                  min={1900}
                  max={currentYear}
                  value={endYear}
                  onChange={(e) => setEndYear(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>

              <div>
                <label htmlFor="fdsn-min-mag" className="block text-[var(--ink-secondary)] mb-1">
                  {t.minMagLabel}
                </label>
                <select
                  id="fdsn-min-mag"
                  value={minMagFdsn}
                  onChange={(e) => setMinMagFdsn(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value={4.5}>M 4.5+</option>
                  <option value={5.0}>M 5.0+</option>
                  <option value={5.5}>M 5.5+</option>
                  <option value={6.0}>M 6.0+</option>
                  <option value={6.5}>M 6.5+</option>
                </select>
              </div>

              <div>
                <label htmlFor="fdsn-limit" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'سقف رکورد' : 'Max Records'}
                </label>
                <select
                  id="fdsn-limit"
                  value={limitFdsn}
                  onChange={(e) => setLimitFdsn(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value={50}>50</option>
                  <option value={150}>150</option>
                  <option value={300}>300</option>
                  <option value={500}>500</option>
                </select>
              </div>

              <div>
                <label htmlFor="fdsn-filter-text" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'فیلتر منطقه یا بزرگی' : 'Search Region or Magnitude'}
                </label>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[var(--ink-secondary)] absolute top-2.5 start-2.5 pointer-events-none" />
                  <input
                    id="fdsn-filter-text"
                    type="search"
                    value={fdsnSearch}
                    onChange={(e) => setFdsnSearch(e.target.value)}
                    placeholder={
                      lang === 'fa' ? 'منطقه یا بزرگی (مثلاً کرمان، ۶٫۲)...' : 'Region or mag (e.g. Kerman, 6.2)...'
                    }
                    className="w-full ps-8 pe-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={fetchFdsnArchive}
                disabled={fdsnLoading}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white font-semibold disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${fdsnLoading ? 'animate-spin' : ''}`} />
                {fdsnLoading
                  ? lang === 'fa'
                    ? 'در حال استعلام...'
                    : 'Querying...'
                  : lang === 'fa'
                    ? 'استعلام از USGS'
                    : 'Query USGS Archive'}
              </button>
            </div>
          </div>

          {fdsnError && (
            <div className="p-4 text-xs text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 border-b border-[var(--border-hairline)]">
              {fdsnError}
            </div>
          )}

          {fdsnLoading ? (
            <div className="p-6 space-y-2.5" aria-busy="true">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-11 rounded bg-[var(--bg-subtle)] animate-pulse" />
              ))}
            </div>
          ) : (
            <DataTable
              lang={lang}
              rows={filteredFdsn}
              columns={fdsnColumns}
              getRowKey={(rec) => rec.externalEventId}
              onProcessedRowsChange={syncVisibleFdsn}
              maxHeightClassName="max-h-[600px]"
              compact
              emptyMessage={
                lang === 'fa'
                  ? 'رکوردی در این بازه یافت نشد.'
                  : 'No USGS historical events matched the selected filters.'
              }
            />
          )}
        </section>
      )}

      {/* SUB-TAB 3: All Earthquake Data & Audit Logs */}
      {subTab === 'logs' && (
        <section className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
          <div className="p-4 border-b border-[var(--border-hairline)] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                  {lang === 'fa'
                    ? 'لاگ کامل داده‌های خام لرزه‌ای، چک‌سام‌ها، نسخه‌ها و صف پردازش'
                    : 'Complete Raw Source Records, Payload Checksums, Revisions & Outbox Logs'}
                </h2>
                <p className="text-[11px] text-[var(--ink-secondary)] mt-0.5">
                  {lang === 'fa'
                    ? 'ردیابی کامل چرخه عمر تمام زلزله‌های ثبت‌شده و بازپخش‌های تاریخی همراه با امضای SHA و وضعیت تحویل هشدارها.'
                    : 'Full ingestion provenance, revision policy decisions, asynchronous ShakeMap/Impact jobs, and idempotent alert delivery logs.'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={fetchUnifiedLogs}
                  disabled={logsLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${logsLoading ? 'animate-spin' : ''}`} />
                  {lang === 'fa' ? 'به‌روزرسانی' : 'Refresh'}
                </button>
                <button
                  type="button"
                  onClick={exportLogsJson}
                  disabled={!logsData}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white disabled:opacity-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  {lang === 'fa' ? 'خروجی JSON' : 'Export JSON'}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap gap-1.5">
                {(
                  [
                    ['sourceRecords', lang === 'fa' ? 'گزارش‌های خام' : 'Source Records', logsData?.summary.totalSourceRecords ?? 0],
                    ['revisions', lang === 'fa' ? 'نسخه‌ها و سیاست پردازش' : 'Revisions', logsData?.summary.totalRevisions ?? 0],
                    ['outboxJobs', lang === 'fa' ? 'صف Outbox' : 'Outbox Jobs', logsData?.summary.totalOutboxJobs ?? 0],
                    ['deliveryLogs', lang === 'fa' ? 'لاگ ارسال هشدار' : 'Alert Deliveries', logsData?.summary.totalDeliveries ?? 0],
                  ] as [LogCategory, string, number][]
                ).map(([cat, label, count]) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setLogCategory(cat)}
                    className={`px-3 py-1.5 rounded border font-medium transition-colors ${
                      logCategory === cat
                        ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                        : 'bg-[var(--bg-canvas)] text-[var(--ink-primary)] border-[var(--border-hairline)]'
                    }`}
                  >
                    {label} ({formatNum(count, lang)})
                  </button>
                ))}
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-3.5 h-3.5 text-[var(--ink-secondary)] absolute top-2.5 start-2.5 pointer-events-none" />
                <input
                  type="search"
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  placeholder={lang === 'fa' ? 'جست‌وجو در لاگ‌ها و چک‌سام...' : 'Filter IDs, checksum, agency...'}
                  aria-label={lang === 'fa' ? 'فیلتر لاگ‌ها' : 'Filter audit logs'}
                  className="w-full ps-8 pe-3 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                />
              </div>
            </div>
          </div>

          {logsError && (
            <div className="p-4 text-xs text-rose-700 bg-rose-50 dark:bg-rose-950/30">{logsError}</div>
          )}

          <div>
            {logCategory === 'sourceRecords' && (
              <DataTable
                lang={lang}
                rows={filteredLogItems.sources}
                columns={sourceLogColumns}
                getRowKey={(row) => row.sourceRecord.sourceRecordId}
                onProcessedRowsChange={syncVisibleLogSources}
                maxHeightClassName="max-h-[560px]"
                compact
              />
            )}

            {logCategory === 'revisions' && (
              <DataTable
                lang={lang}
                rows={filteredLogItems.revisions}
                columns={revisionLogColumns}
                getRowKey={(item) => item.revision.revisionId}
                onProcessedRowsChange={syncVisibleLogRevisions}
                maxHeightClassName="max-h-[560px]"
                compact
              />
            )}

            {logCategory === 'outboxJobs' && (
              <DataTable
                lang={lang}
                rows={filteredLogItems.jobs}
                columns={outboxJobColumns}
                getRowKey={(job) => job.jobId}
                onProcessedRowsChange={syncVisibleLogJobs}
                maxHeightClassName="max-h-[560px]"
                compact
              />
            )}

            {logCategory === 'deliveryLogs' && (
              <DataTable
                lang={lang}
                rows={filteredLogItems.deliveries}
                columns={deliveryLogColumns}
                getRowKey={(d) => d.deliveryId}
                onProcessedRowsChange={syncVisibleLogDeliveries}
                maxHeightClassName="max-h-[560px]"
                compact
                emptyMessage={
                  lang === 'fa' ? 'هنوز هشداری ثبت نشده است.' : 'No alert deliveries logged.'
                }
              />
            )}
          </div>
        </section>
      )}
    </div>
  );
};
