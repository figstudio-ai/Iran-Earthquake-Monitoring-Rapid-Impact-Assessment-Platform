import type {
  AlertDeliveryRecord,
  AlertSubscription,
  EarthquakeEvent,
  OutboxJob,
  SourceHealthStatus,
} from './types.ts';

export interface CachedPlatformSnapshot<TEventSummary = unknown> {
  events: TEventSummary[];
  sourceHealth: SourceHealthStatus[];
  outboxJobs: OutboxJob[];
  subscriptions: AlertSubscription[];
  deliveryLogs: AlertDeliveryRecord[];
  cachedAtUtc: string;
}

export type OfflineMutationKind =
  | 'create_subscription'
  | 'toggle_subscription'
  | 'delete_subscription'
  | 'review_event'
  | 'inject_source';

export interface QueuedOfflineMutation {
  id: string;
  createdAtUtc: string;
  kind: OfflineMutationKind;
  url: string;
  method: 'POST' | 'PATCH' | 'DELETE';
  body?: unknown;
  summaryLabel: string;
}

const SNAPSHOT_KEY = 'iran_eq_offline_snapshot_v1';
const FULL_EVENTS_KEY = 'iran_eq_offline_full_events_v1';
const QUEUE_KEY = 'iran_eq_offline_mutation_queue_v1';
const MAX_CACHED_FULL_EVENTS = 12;

function getStorage(): Storage | null {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // ignore storage access errors
  }
  return null;
}

export function loadCachedSnapshot<TEventSummary>(): CachedPlatformSnapshot<TEventSummary> | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedPlatformSnapshot<TEventSummary>;
    if (!parsed || !Array.isArray(parsed.events)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function saveCachedSnapshot<TEventSummary>(
  snapshot: Omit<CachedPlatformSnapshot<TEventSummary>, 'cachedAtUtc'>
): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const payload: CachedPlatformSnapshot<TEventSummary> = {
      ...snapshot,
      outboxJobs: snapshot.outboxJobs.slice(0, 60),
      deliveryLogs: snapshot.deliveryLogs.slice(0, 80),
      cachedAtUtc: new Date().toISOString(),
    };
    storage.setItem(SNAPSHOT_KEY, JSON.stringify(payload));
  } catch {
    // ignore quota errors
  }
}

export function loadCachedFullEvent(eventId: string): EarthquakeEvent | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(FULL_EVENTS_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, EarthquakeEvent>;
    return map?.[eventId] ?? null;
  } catch {
    return null;
  }
}

export function saveCachedFullEvent(event: EarthquakeEvent): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    const raw = storage.getItem(FULL_EVENTS_KEY);
    const map: Record<string, EarthquakeEvent> = raw ? (JSON.parse(raw) as Record<string, EarthquakeEvent>) : {};
    // Strip heavy grid cell arrays if needed while keeping ShakeMap metadata & full 169-cell grid
    delete map[event.eventId];
    const entries = Object.entries(map);
    const trimmed = entries.slice(-Math.max(0, MAX_CACHED_FULL_EVENTS - 1));
    const next: Record<string, EarthquakeEvent> = Object.fromEntries(trimmed);
    next[event.eventId] = event;
    storage.setItem(FULL_EVENTS_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

export function loadQueuedMutations(): QueuedOfflineMutation[] {
  const storage = getStorage();
  if (!storage) return [];
  try {
    const raw = storage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueuedOfflineMutation[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveQueuedMutations(queue: QueuedOfflineMutation[]): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // ignore
  }
}

export function enqueueOfflineMutation(
  entry: Omit<QueuedOfflineMutation, 'id' | 'createdAtUtc'>
): QueuedOfflineMutation[] {
  const existing = loadQueuedMutations();
  const next: QueuedOfflineMutation[] = [
    ...existing,
    {
      ...entry,
      id: `Q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      createdAtUtc: new Date().toISOString(),
    },
  ];
  saveQueuedMutations(next);
  return next;
}

export async function flushOfflineMutations(
  fetchImpl: typeof fetch = fetch
): Promise<{
  appliedCount: number;
  remainingQueue: QueuedOfflineMutation[];
  failedError: string | null;
}> {
  const queue = loadQueuedMutations();
  if (queue.length === 0) {
    return { appliedCount: 0, remainingQueue: [], failedError: null };
  }

  let appliedCount = 0;
  const remaining: QueuedOfflineMutation[] = [];
  let failedError: string | null = null;

  for (let i = 0; i < queue.length; i += 1) {
    const item = queue[i];
    try {
      const res = await fetchImpl(item.url, {
        method: item.method,
        headers: item.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
        body: item.body !== undefined ? JSON.stringify(item.body) : undefined,
      });
      if (!res.ok) {
        if (res.status >= 400 && res.status < 500) {
          // Drop malformed client-rejected entry instead of blocking rest of queue forever
          continue;
        }
        throw new Error(`HTTP ${res.status}`);
      }
      appliedCount += 1;
    } catch (err) {
      failedError = err instanceof Error ? err.message : 'Replay failed while offline';
      remaining.push(...queue.slice(i));
      break;
    }
  }

  saveQueuedMutations(remaining);
  return { appliedCount, remainingQueue: remaining, failedError };
}

export function computeClientRetryDelaySec(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 60;
  return Math.min(120, 15 * Math.pow(2, consecutiveFailures - 1));
}
