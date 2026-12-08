import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Moon, Plus, RefreshCw, Sun, WifiOff, X } from 'lucide-react';
import {
  computeClientRetryDelaySec,
  enqueueOfflineMutation,
  flushOfflineMutations,
  loadCachedFullEvent,
  loadCachedSnapshot,
  loadQueuedMutations,
  saveCachedFullEvent,
  saveCachedSnapshot,
} from './core/offlineCache';
import type {
  AlertDeliveryRecord,
  AlertSubscription,
  AlertTier,
  EarthquakeEvent,
  EventStatus,
  FdsnWireFormat,
  HistoricalFdsnRecord,
  OutboxJob,
  SourceAgency,
  SourceHealthStatus,
} from './core/types';
import { AlertsAndReportsView } from './components/AlertsAndReportsView';
import { EventDetailView } from './components/EventDetailView';
import { HistoricalArchiveView } from './components/HistoricalArchiveView';
import { MonitorView, type EventSummaryItem } from './components/MonitorView';
import { RoadmapAndApiView } from './components/RoadmapAndApiView';
import { formatDateTime, formatNum, STRINGS, type Lang } from './i18n';

type ActiveSection = 'monitor' | 'archive' | 'event' | 'alerts' | 'roadmap';
const AUTO_SYNC_INTERVAL_SEC = 60;

export default function App() {
  const [lang, setLang] = useState<Lang>('en');
  const [darkMode, setDarkMode] = useState<boolean>(false);
  const [section, setSection] = useState<ActiveSection>('monitor');

  const [events, setEvents] = useState<EventSummaryItem[]>([]);
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [selectedFullEvent, setSelectedFullEvent] = useState<EarthquakeEvent | null>(null);

  const [sourceHealth, setSourceHealth] = useState<SourceHealthStatus[]>([]);
  const [outboxJobs, setOutboxJobs] = useState<OutboxJob[]>([]);
  const [subscriptions, setSubscriptions] = useState<AlertSubscription[]>([]);
  const [deliveryLogs, setDeliveryLogs] = useState<AlertDeliveryRecord[]>([]);

  const [loading, setLoading] = useState<boolean>(true);
  const [syncing, setSyncing] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [usingCachedSnapshot, setUsingCachedSnapshot] = useState<boolean>(false);
  const [cachedAtUtc, setCachedAtUtc] = useState<string | null>(null);
  const [queuedCount, setQueuedCount] = useState<number>(() => loadQueuedMutations().length);
  const [nextSyncSec, setNextSyncSec] = useState<number>(AUTO_SYNC_INTERVAL_SEC);
  const [bannerMessage, setBannerMessage] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const selectedEventIdRef = useRef<string | null>(null);
  selectedEventIdRef.current = selectedEventId;
  const langRef = useRef<Lang>(lang);
  langRef.current = lang;
  const consecutiveFailuresRef = useRef<number>(0);
  const wasOfflineRef = useRef<boolean>(typeof navigator !== 'undefined' ? !navigator.onLine : false);

  // Manual Source Record Modal
  const [showInjectModal, setShowInjectModal] = useState(false);
  const [injAgency, setInjAgency] = useState<SourceAgency>('USGS');
  const [injLat, setInjLat] = useState('35.69');
  const [injLon, setInjLon] = useState('51.45');
  const [injDepth, setInjDepth] = useState('10');
  const [injMag, setInjMag] = useState('5.6');
  const [injRegion, setInjRegion] = useState('East Tehran - Damavand Corridor');

  const t = STRINGS[lang];

  // Sync HTML dir/lang and dark class
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'fa' ? 'rtl' : 'ltr';
  }, [lang]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
  }, [darkMode]);

  const fetchFullEvent = useCallback(async (eventId: string) => {
    try {
      const res = await fetch(`/api/v1/events/${encodeURIComponent(eventId)}`);
      if (!res.ok) throw new Error('Event fetch failed');
      const data = (await res.json()) as EarthquakeEvent;
      saveCachedFullEvent(data);
      setSelectedFullEvent(data);
    } catch {
      const cached = loadCachedFullEvent(eventId);
      if (cached) {
        setSelectedFullEvent(cached);
      }
    }
  }, []);

  const refreshAllData = useCallback(
    async (preferredSelectionId?: string): Promise<boolean> => {
      try {
        setErrorBanner(null);
        const [evRes, metaRes] = await Promise.all([
          fetch('/api/v1/events'),
          fetch('/api/v1/meta/overview'),
        ]);
        if (!evRes.ok || !metaRes.ok) {
          throw new Error('Failed to load seismic platform API');
        }
        const evData = (await evRes.json()) as { events: EventSummaryItem[] };
        const metaData = (await metaRes.json()) as {
          sourceHealth: SourceHealthStatus[];
          outboxJobs: OutboxJob[];
          subscriptions: AlertSubscription[];
          deliveryLogs: AlertDeliveryRecord[];
        };

        setEvents(evData.events);
        setSourceHealth(metaData.sourceHealth);
        setOutboxJobs(metaData.outboxJobs);
        setSubscriptions(metaData.subscriptions);
        setDeliveryLogs(metaData.deliveryLogs);

        saveCachedSnapshot({
          events: evData.events,
          sourceHealth: metaData.sourceHealth,
          outboxJobs: metaData.outboxJobs,
          subscriptions: metaData.subscriptions,
          deliveryLogs: metaData.deliveryLogs,
        });
        setUsingCachedSnapshot(false);
        setCachedAtUtc(new Date().toISOString());
        setIsOnline(true);

        const targetId =
          preferredSelectionId ??
          (selectedEventIdRef.current && evData.events.some((e) => e.eventId === selectedEventIdRef.current)
            ? selectedEventIdRef.current
            : evData.events[0]?.eventId ?? null);

        setSelectedEventId(targetId);
        if (targetId) {
          await fetchFullEvent(targetId);
        } else {
          setSelectedFullEvent(null);
        }
        return true;
      } catch (err) {
        const cached = loadCachedSnapshot<EventSummaryItem>();
        if (cached) {
          setEvents(cached.events);
          setSourceHealth(cached.sourceHealth);
          setOutboxJobs(cached.outboxJobs);
          setSubscriptions(cached.subscriptions);
          setDeliveryLogs(cached.deliveryLogs);
          setUsingCachedSnapshot(true);
          setCachedAtUtc(cached.cachedAtUtc);

          const targetId =
            preferredSelectionId ??
            (selectedEventIdRef.current && cached.events.some((e) => e.eventId === selectedEventIdRef.current)
              ? selectedEventIdRef.current
              : cached.events[0]?.eventId ?? null);
          setSelectedEventId(targetId);
          if (targetId) {
            const cachedEvent = loadCachedFullEvent(targetId);
            if (cachedEvent) setSelectedFullEvent(cachedEvent);
          }
          setErrorBanner(null);
        } else {
          setErrorBanner(err instanceof Error ? err.message : 'Unable to reach platform backend');
        }
        return false;
      } finally {
        setLoading(false);
      }
    },
    [fetchFullEvent]
  );

  // Initial load + URL /earthquakes/:id check
  useEffect(() => {
    const match = window.location.pathname.match(/^\/earthquakes\/(EQ-\d{4}-\d+)$/);
    if (match) {
      const urlId = match[1];
      setSection('event');
      refreshAllData(urlId);
    } else {
      refreshAllData();
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleSelectEvent = async (eventId: string) => {
    setSelectedEventId(eventId);
    await fetchFullEvent(eventId);
  };

  const handleOpenEventDetail = async (eventId: string) => {
    setSelectedEventId(eventId);
    await fetchFullEvent(eventId);
    setSection('event');
    window.history.pushState({}, '', `/earthquakes/${eventId}`);
  };

  const navigateSection = (target: ActiveSection) => {
    setSection(target);
    if (target === 'event' && selectedEventId) {
      window.history.pushState({}, '', `/earthquakes/${selectedEventId}`);
    } else if (window.location.pathname !== '/') {
      window.history.pushState({}, '', '/');
    }
  };

  const runAutoSyncCycle = useCallback(
    async (forceCatchUp = false) => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setIsOnline(false);
        wasOfflineRef.current = true;
        return;
      }

      setSyncing(true);
      try {
        const flushed = await flushOfflineMutations();
        setQueuedCount(flushed.remainingQueue.length);

        const syncRes = await fetch(`/internal/v1/sync${forceCatchUp ? '?force=1' : ''}`, {
          method: 'POST',
        });
        if (!syncRes.ok) throw new Error('Automatic FDSN sync failed');
        const data = (await syncRes.json()) as {
          ingestedCount: number;
          newEventsCount: number;
          backfilledAgencies?: SourceAgency[];
          retriedDeliveries?: number;
        };

        const refreshed = await refreshAllData(selectedEventIdRef.current ?? undefined);
        if (!refreshed) throw new Error('Backend refresh unavailable');

        const recovered = wasOfflineRef.current || forceCatchUp;
        wasOfflineRef.current = false;
        consecutiveFailuresRef.current = 0;
        setIsOnline(true);
        setNextSyncSec(AUTO_SYNC_INTERVAL_SEC);

        const backfilledList = data.backfilledAgencies ?? [];
        const hasCatchUpUpdates =
          data.newEventsCount > 0 ||
          backfilledList.length > 0 ||
          flushed.appliedCount > 0 ||
          (data.retriedDeliveries ?? 0) > 0;

        if (recovered && hasCatchUpUpdates) {
          setBannerMessage(
            langRef.current === 'fa'
              ? `اتصال برقرار شد: ${data.newEventsCount} رخداد جدید جبران و ${flushed.appliedCount} اقدام آفلاین و ${data.retriedDeliveries ?? 0} اعلان معوق همگام‌سازی شد.`
              : `Connection restored: caught up ${data.newEventsCount} new event(s), replayed ${flushed.appliedCount} offline action(s), and retried ${data.retriedDeliveries ?? 0} alert(s).`
          );
        } else if (data.newEventsCount > 0) {
          setBannerMessage(
            langRef.current === 'fa'
              ? `همگام‌سازی خودکار FDSN: ${data.ingestedCount} گزارش جدید پردازش و ${data.newEventsCount} رخداد اضافه شد.`
              : `Auto-sync complete: processed ${data.ingestedCount} reports (${data.newEventsCount} new events).`
          );
        }
      } catch {
        consecutiveFailuresRef.current += 1;
        wasOfflineRef.current = true;
        const backoffSec = computeClientRetryDelaySec(consecutiveFailuresRef.current);
        setNextSyncSec(backoffSec);
        await refreshAllData(selectedEventIdRef.current ?? undefined);
      } finally {
        setSyncing(false);
      }
    },
    [refreshAllData]
  );

  // Automatic 1-minute sync + exponential backoff + immediate reconnect catch-up
  useEffect(() => {
    const countdownTimer = window.setInterval(() => {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        return;
      }
      setNextSyncSec((prev) => {
        if (prev <= 1) {
          void runAutoSyncCycle(wasOfflineRef.current);
          return AUTO_SYNC_INTERVAL_SEC;
        }
        return prev - 1;
      });
    }, 1000);

    const handleOnline = () => {
      setIsOnline(true);
      void runAutoSyncCycle(true);
    };

    const handleOffline = () => {
      setIsOnline(false);
      wasOfflineRef.current = true;
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.clearInterval(countdownTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [runAutoSyncCycle]);

  const handleRunReplay = async (scenarioId: string, openDetail = true) => {
    setBannerMessage(null);
    setErrorBanner(null);
    try {
      const res = await fetch(`/internal/v1/replay/${encodeURIComponent(scenarioId)}`, {
        method: 'POST',
      });
      if (!res.ok) throw new Error('Replay execution failed');
      const data = (await res.json()) as { event: EarthquakeEvent; recordsProcessed: number };
      await refreshAllData(data.event.eventId);
      if (openDetail) {
        setSection('event');
        window.history.pushState({}, '', `/earthquakes/${data.event.eventId}`);
      }
      setBannerMessage(
        lang === 'fa'
          ? `بازپخش تاریخی با ${data.recordsProcessed} گزارش چندمنبعی اجرا شد (${data.event.eventId} · نسخه ${data.event.latestRevision}).`
          : `Historical replay executed (${data.recordsProcessed} multi-agency records → ${data.event.eventId}, R${data.event.latestRevision}).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Replay failed');
    }
  };

  const handleBatchLoadAllHistorical = async () => {
    setBannerMessage(null);
    setErrorBanner(null);
    try {
      const res = await fetch('/internal/v1/historical/batch-load', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Batch load failed');
      await refreshAllData();
      setBannerMessage(
        lang === 'fa'
          ? `${data.newlyLoaded} زلزله تاریخی جدید از مجموع ${data.totalScenarios} سناریو در لاگ و تحلیل ذخیره شد.`
          : `Computed & archived ${data.newlyLoaded} new historical Iran earthquakes (${data.totalScenarios} landmark total).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'Batch load failed');
    }
  };

  const handleImportFdsnRecords = async (
    records: HistoricalFdsnRecord[],
    openFirstDetail = false
  ) => {
    setBannerMessage(null);
    setErrorBanner(null);
    try {
      const res = await fetch('/internal/v1/historical/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ records }),
      });
      const data = (await res.json()) as { importedCount: number; events: EarthquakeEvent[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'FDSN import failed');
      const firstId = data.events?.[0]?.eventId;
      await refreshAllData(firstId);
      if (openFirstDetail && firstId) {
        setSection('event');
        window.history.pushState({}, '', `/earthquakes/${firstId}`);
      }
      setBannerMessage(
        lang === 'fa'
          ? `${data.importedCount} رخداد از آرشیو USGS دریافت و تحلیل شد.`
          : `Imported & analyzed ${data.importedCount} USGS historical record(s).`
      );
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : 'USGS archive import failed');
    }
  };

  const handleInjectSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorBanner(null);
    const payload = {
      agency: injAgency,
      latitude: Number(injLat),
      longitude: Number(injLon),
      depthKm: Number(injDepth),
      magnitude: Number(injMag),
      regionEn: injRegion,
      regionFa: injRegion,
    };

    const queueReportOffline = () => {
      const updated = enqueueOfflineMutation({
        kind: 'inject_source',
        url: '/internal/v1/source-records',
        method: 'POST',
        body: payload,
        summaryLabel: `${injAgency} M${injMag} ${injRegion}`,
      });
      setQueuedCount(updated.length);
      setShowInjectModal(false);
      setBannerMessage(
        lang === 'fa'
          ? `در حالت آفلاین، گزارش در صف همگام‌سازی ذخیره شد (${updated.length} مورد در صف).`
          : `Saved offline: source report queued for automatic sync on reconnect (${updated.length} pending).`
      );
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueReportOffline();
      return;
    }

    try {
      const res = await fetch('/internal/v1/source-records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Injection failed');
      setShowInjectModal(false);
      await refreshAllData(body.event.eventId);
      setBannerMessage(
        lang === 'fa'
          ? `گزارش آزمایشی در ${body.event.eventId} ثبت و تحلیل شد.`
          : `Source report ingested into ${body.event.eventId} (R${body.event.latestRevision}).`
      );
    } catch (err) {
      if (err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        queueReportOffline();
      } else {
        setErrorBanner(err instanceof Error ? err.message : 'Failed to inject record');
      }
    }
  };

  const handleReviewSubmit = async (
    eventId: string,
    payload: { magnitude: number; depthKm: number; status: EventStatus; note: string }
  ) => {
    const queueReviewOffline = () => {
      const updated = enqueueOfflineMutation({
        kind: 'review_event',
        url: `/internal/v1/events/${encodeURIComponent(eventId)}/review`,
        method: 'POST',
        body: payload,
        summaryLabel: `Review ${eventId} (${payload.status})`,
      });
      setQueuedCount(updated.length);
      setBannerMessage(
        lang === 'fa'
          ? `بازبینی ${eventId} در صف آفلاین ذخیره شد و با برقراری اتصال اعمال می‌شود.`
          : `Offline review queued for ${eventId}; will sync automatically on reconnect.`
      );
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueReviewOffline();
      return;
    }

    try {
      const res = await fetch(`/internal/v1/events/${encodeURIComponent(eventId)}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const err = await res.json();
        setErrorBanner(err.error || 'Review update failed');
        return;
      }
      await refreshAllData(eventId);
      setBannerMessage(
        lang === 'fa'
          ? `بازبینی رخداد ${eventId} ثبت و سیاست پردازش اعمال شد.`
          : `Review revision applied to ${eventId}.`
      );
    } catch (err) {
      if (err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        queueReviewOffline();
      } else {
        setErrorBanner(err instanceof Error ? err.message : 'Review update failed');
      }
    }
  };

  const handleReprocess = async (eventId: string, simulateLateJob: boolean) => {
    const res = await fetch(`/internal/v1/events/${encodeURIComponent(eventId)}/reprocess`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ simulateLateJob }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      event: EarthquakeEvent;
      guardResult?: { reason: string };
    };
    await refreshAllData(eventId);
    return data.guardResult?.reason ?? `Reprocessed ${eventId} → R${data.event.latestRevision}.`;
  };

  const handleAddFdsnAdaptor = async (payload: {
    agency: string;
    labelEn: string;
    endpointUrl: string;
    format: FdsnWireFormat;
    minMagnitude: number;
  }): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await fetch('/internal/v1/sources/adaptors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        ingestedCount?: number;
        newEventsCount?: number;
        adaptor?: { agency: string };
      };
      if (!res.ok) {
        return { ok: false, error: body.error || 'Failed to add FDSN adaptor.' };
      }
      await refreshAllData(selectedEventIdRef.current ?? undefined);
      setBannerMessage(
        lang === 'fa'
          ? `آداپتور FDSN (${body.adaptor?.agency ?? payload.agency}) افزوده شد و ${body.ingestedCount ?? 0} گزارش (${body.newEventsCount ?? 0} رخداد جدید) دریافت شد.`
          : `Registered FDSN adaptor ${body.adaptor?.agency ?? payload.agency}: ingested ${body.ingestedCount ?? 0} records (${body.newEventsCount ?? 0} new).`
      );
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Network error registering adaptor' };
    }
  };

  const handleRemoveFdsnAdaptor = async (agency: string) => {
    const res = await fetch(`/internal/v1/sources/adaptors/${encodeURIComponent(agency)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      setErrorBanner(body.error || 'Unable to remove custom FDSN adaptor');
      return;
    }
    await refreshAllData(selectedEventIdRef.current ?? undefined);
  };

  const handleCreateSubscription = async (payload: {
    nameEn: string;
    nameFa: string;
    provinceEn: string;
    minMagnitude: number;
    minAlertTier: AlertTier;
    channel: AlertSubscription['channel'];
    targetAddress: string;
  }) => {
    const queueSubOffline = () => {
      const updated = enqueueOfflineMutation({
        kind: 'create_subscription',
        url: '/api/v1/alerts/subscriptions',
        method: 'POST',
        body: payload,
        summaryLabel: payload.nameEn,
      });
      setQueuedCount(updated.length);
      setSubscriptions((prev) => [
        {
          ...payload,
          id: `offline-sub-${Date.now()}`,
          active: true,
          createdAtUtc: new Date().toISOString(),
        },
        ...prev,
      ]);
      setBannerMessage(
        lang === 'fa'
          ? `قانون هشدار به صورت آفلاین در صف ذخیره شد (${updated.length} مورد).`
          : `Alert rule queued offline; will register on server upon reconnect (${updated.length} pending).`
      );
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueSubOffline();
      return;
    }

    try {
      const res = await fetch('/api/v1/alerts/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = await res.json();
        throw new Error(body.error || 'Failed to save rule');
      }
      await refreshAllData();
    } catch (err) {
      if (err instanceof TypeError || (typeof navigator !== 'undefined' && !navigator.onLine)) {
        queueSubOffline();
      } else {
        throw err;
      }
    }
  };

  const handleToggleSubscription = async (id: string) => {
    const queueToggleOffline = () => {
      const updated = enqueueOfflineMutation({
        kind: 'toggle_subscription',
        url: `/api/v1/alerts/subscriptions/${encodeURIComponent(id)}`,
        method: 'PATCH',
        summaryLabel: `Toggle ${id}`,
      });
      setQueuedCount(updated.length);
      setSubscriptions((prev) => prev.map((s) => (s.id === id ? { ...s, active: !s.active } : s)));
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueToggleOffline();
      return;
    }
    try {
      await fetch(`/api/v1/alerts/subscriptions/${encodeURIComponent(id)}`, { method: 'PATCH' });
      await refreshAllData();
    } catch {
      queueToggleOffline();
    }
  };

  const handleDeleteSubscription = async (id: string) => {
    const queueDeleteOffline = () => {
      const updated = enqueueOfflineMutation({
        kind: 'delete_subscription',
        url: `/api/v1/alerts/subscriptions/${encodeURIComponent(id)}`,
        method: 'DELETE',
        summaryLabel: `Delete ${id}`,
      });
      setQueuedCount(updated.length);
      setSubscriptions((prev) => prev.filter((s) => s.id !== id));
    };

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      queueDeleteOffline();
      return;
    }
    try {
      await fetch(`/api/v1/alerts/subscriptions/${encodeURIComponent(id)}`, { method: 'DELETE' });
      await refreshAllData();
    } catch {
      queueDeleteOffline();
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--ink-primary)]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="no-print border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]">
        <div className="max-w-[1440px] mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          {/* Zone 1: Single-element brand wordmark */}
          <button
            type="button"
            onClick={() => navigateSection('monitor')}
            className="text-lg font-display font-bold tracking-tight text-[var(--ink-primary)] whitespace-nowrap shrink-0 text-start"
          >
            {t.brandTitle}
          </button>

          {/* Zone 2: Single-line navigation links */}
          <nav aria-label="Primary Navigation" className="hidden md:flex items-center gap-6 text-sm font-medium">
            {(
              [
                ['monitor', t.navMonitor],
                ['archive', t.navArchive],
                ['event', t.navEvent],
                ['alerts', t.navAlerts],
                ['roadmap', t.navRoadmap],
              ] as [ActiveSection, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => navigateSection(id)}
                className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                  section === id
                    ? 'border-[var(--accent-seismic)] text-[var(--ink-primary)] font-semibold'
                    : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 primary CTA */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setShowInjectModal(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              {t.addSourceBtn}
            </button>
          </div>
        </div>
      </header>

      {/* Workspace Control Toolbar */}
      <div className="no-print border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
        <div className="max-w-[1440px] mx-auto px-6 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          {/* Mobile quick nav */}
          <div className="flex md:hidden items-center gap-2 overflow-x-auto">
            {(
              [
                ['monitor', t.navMonitor],
                ['archive', t.navArchive],
                ['event', t.navEvent],
                ['alerts', t.navAlerts],
                ['roadmap', t.navRoadmap],
              ] as [ActiveSection, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => navigateSection(id)}
                className={`px-2.5 py-1 rounded whitespace-nowrap ${
                  section === id
                    ? 'bg-[var(--accent-seismic)] text-white font-semibold'
                    : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {/* Automatic 1-minute sync cadence & offline resilience status */}
          <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-[var(--ink-secondary)]">
            {!isOnline ? (
              <>
                <WifiOff className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span className="text-amber-700 dark:text-amber-300">
                  {t.offlinePausedLabel}
                  {queuedCount > 0 ? ` · ${formatNum(queuedCount, lang)} ${t.queuedSuffix}` : ''}
                </span>
              </>
            ) : (
              <>
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    syncing ? 'animate-spin text-[var(--accent-seismic)]' : 'text-[var(--ink-secondary)]'
                  }`}
                />
                <span>
                  {syncing
                    ? t.autoSyncing
                    : lang === 'fa'
                    ? `${t.autoSyncLabel} (${formatNum(nextSyncSec, lang)} ثانیه)`
                    : `${t.autoSyncLabel} (${formatNum(nextSyncSec, lang)}s)`}
                  {queuedCount > 0 ? ` · ${formatNum(queuedCount, lang)} ${t.queuedSuffix}` : ''}
                </span>
              </>
            )}
          </div>

          {/* Language & Theme toggles */}
          <div className="flex items-center gap-2">
            <div
              role="group"
              aria-label="Language Switcher"
              className="flex items-center p-0.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)]"
            >
              <button
                type="button"
                onClick={() => setLang('en')}
                className={`px-2.5 py-1 rounded-xs font-medium transition-colors ${
                  lang === 'en'
                    ? 'bg-[var(--accent-seismic)] text-white'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                EN
              </button>
              <button
                type="button"
                onClick={() => setLang('fa')}
                className={`px-2.5 py-1 rounded-xs font-medium transition-colors ${
                  lang === 'fa'
                    ? 'bg-[var(--accent-seismic)] text-white'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                فارسی
              </button>
            </div>

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              aria-label={darkMode ? t.lightMode : t.darkMode}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? t.lightMode : t.darkMode}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-6 py-6 space-y-5">
        {(!isOnline || usingCachedSnapshot) && (
          <div className="no-print flex items-center justify-between gap-3 px-4 py-2.5 rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 shrink-0" />
              <span>
                {lang === 'fa'
                  ? `حالت آفلاین فعال است — داده‌ها از آخرین نسخه ذخیره‌شده (${cachedAtUtc ? formatDateTime(cachedAtUtc, lang) : 'محلی'}) نمایش داده می‌شوند و تغییرات در صف همگام‌سازی خودکار قرار می‌گیرند.`
                  : `Offline mode active — displaying cached local snapshot (${cachedAtUtc ? formatDateTime(cachedAtUtc, lang) : 'local'}). Queued edits & missed earthquakes will sync automatically on reconnect.`}
              </span>
            </div>
          </div>
        )}

        {bannerMessage && (
          <div className="no-print flex items-center justify-between gap-3 px-4 py-2.5 rounded-md border border-teal-300 bg-teal-50 dark:bg-teal-950/30 dark:border-teal-800 text-xs text-teal-900 dark:text-teal-200">
            <span>{bannerMessage}</span>
            <button
              type="button"
              onClick={() => setBannerMessage(null)}
              aria-label="Dismiss notification"
              className="text-current opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {errorBanner && (
          <div className="no-print flex items-center justify-between gap-3 px-4 py-2.5 rounded-md border border-rose-300 bg-rose-50 dark:bg-rose-950/30 dark:border-rose-800 text-xs text-rose-800 dark:text-rose-200">
            <span>{errorBanner}</span>
            <button
              type="button"
              onClick={() => setErrorBanner(null)}
              aria-label="Dismiss error"
              className="text-current opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {section === 'monitor' && (
          <MonitorView
            lang={lang}
            events={events}
            selectedEventId={selectedEventId}
            selectedFullEvent={selectedFullEvent}
            sourceHealth={sourceHealth}
            loading={loading}
            onSelectEvent={handleSelectEvent}
            onOpenEventDetail={handleOpenEventDetail}
            onOpenHistoricalArchive={() => navigateSection('archive')}
            onAddFdsnAdaptor={handleAddFdsnAdaptor}
            onRemoveFdsnAdaptor={handleRemoveFdsnAdaptor}
          />
        )}

        {section === 'archive' && (
          <HistoricalArchiveView
            lang={lang}
            events={events}
            sourceHealth={sourceHealth}
            onRunReplay={handleRunReplay}
            onBatchLoadAll={handleBatchLoadAllHistorical}
            onImportFdsnRecords={handleImportFdsnRecords}
            onOpenEventDetail={handleOpenEventDetail}
          />
        )}

        {section === 'event' && (
          selectedFullEvent ? (
            <EventDetailView
              lang={lang}
              event={selectedFullEvent}
              outboxJobs={outboxJobs}
              onBack={() => navigateSection('monitor')}
              onReviewSubmit={handleReviewSubmit}
              onReprocess={handleReprocess}
            />
          ) : loading ? (
            <div className="space-y-4" aria-busy="true">
              <div className="h-28 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] animate-pulse" />
              <div className="h-96 rounded-lg bg-[var(--bg-surface)] border border-[var(--border-hairline)] animate-pulse" />
            </div>
          ) : (
            <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-10 text-center space-y-3">
              <p className="text-sm text-[var(--ink-secondary)]">{t.selectEventPrompt}</p>
              <button
                type="button"
                onClick={() => navigateSection('monitor')}
                className="px-4 py-2 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
              >
                {t.backToMonitor}
              </button>
            </div>
          )
        )}

        {section === 'alerts' && (
          <AlertsAndReportsView
            lang={lang}
            subscriptions={subscriptions}
            deliveryLogs={deliveryLogs}
            events={events}
            selectedFullEvent={selectedFullEvent}
            onSelectEventForReport={handleSelectEvent}
            onCreateSubscription={handleCreateSubscription}
            onToggleSubscription={handleToggleSubscription}
            onDeleteSubscription={handleDeleteSubscription}
          />
        )}

        {section === 'roadmap' && (
          <RoadmapAndApiView
            lang={lang}
            sampleEventId={selectedEventId ?? events[0]?.eventId ?? 'EQ-2026-000001'}
          />
        )}
      </main>

      {/* Inject Source Report Modal */}
      {showInjectModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="inject-modal-title"
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleInjectSource}
            className="w-full max-w-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 id="inject-modal-title" className="text-base font-bold">
                {lang === 'fa' ? 'ثبت گزارش لرزه‌ای جدید (آزمون S01/S02)' : 'Inject Seismic Source Report'}
              </h2>
              <button
                type="button"
                onClick={() => setShowInjectModal(false)}
                aria-label="Close modal"
                className="text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label htmlFor="inj-agency" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'مرکز گزارش‌دهنده' : 'Agency'}
                </label>
                <select
                  id="inj-agency"
                  value={injAgency}
                  onChange={(e) => setInjAgency(e.target.value as SourceAgency)}
                  className="w-full px-2.5 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value="USGS">USGS</option>
                  <option value="EMSC">EMSC</option>
                  <option value="GFZ">GFZ</option>
                </select>
              </div>
              <div>
                <label htmlFor="inj-mag" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'بزرگی (Mw)' : 'Magnitude'}
                </label>
                <input
                  id="inj-mag"
                  type="number"
                  step="0.1"
                  min="1.0"
                  max="9.0"
                  value={injMag}
                  onChange={(e) => setInjMag(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>
              <div>
                <label htmlFor="inj-lat" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'عرض جغرافیایی' : 'Latitude'}
                </label>
                <input
                  id="inj-lat"
                  type="number"
                  step="0.01"
                  value={injLat}
                  onChange={(e) => setInjLat(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>
              <div>
                <label htmlFor="inj-lon" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'طول جغرافیایی' : 'Longitude'}
                </label>
                <input
                  id="inj-lon"
                  type="number"
                  step="0.01"
                  value={injLon}
                  onChange={(e) => setInjLon(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>
              <div>
                <label htmlFor="inj-depth" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'عمق (km)' : 'Depth (km)'}
                </label>
                <input
                  id="inj-depth"
                  type="number"
                  step="1"
                  value={injDepth}
                  onChange={(e) => setInjDepth(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>
              <div>
                <label htmlFor="inj-region" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'منطقه' : 'Region Label'}
                </label>
                <input
                  id="inj-region"
                  type="text"
                  value={injRegion}
                  onChange={(e) => setInjRegion(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowInjectModal(false)}
                className="px-4 py-2 text-xs font-medium rounded border border-[var(--border-hairline)]"
              >
                {lang === 'fa' ? 'انصراف' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
              >
                {lang === 'fa' ? 'ارسال و پردازش' : 'Submit & Process'}
              </button>
            </div>
          </form>
        </div>
      )}

      <footer className="no-print border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] py-3 px-6 text-xs text-[var(--ink-secondary)]">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2">
          <span>{t.modelBasedDisclaimer}</span>
          <span className="font-mono">
            Iran Earthquake Monitoring & Rapid Impact Assessment Platform
          </span>
        </div>
      </footer>
    </div>
  );
}
