import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  allocatePermanentEventId,
  computeBackfillStartIso,
  computeChecksum,
  computeRetryBackoffMs,
  derivePreferredSolution,
  evaluateProcessingPolicy,
  evaluateRevisionGuard,
  findAssociatedEvent,
  inferNearestProvince,
  inferSeismotectonicZone,
  parseFdsnJsonResponse,
  resolveSourceRecordUrl,
} from '../core/eventEngine.ts';
import {
  BUILTIN_FDSN_ADAPTORS,
  PRESET_CUSTOM_FDSN_ADAPTORS,
  fetchFdsnAdaptorRecords,
  normalizeMagType,
  sourceRecordsToHistoricalFdsn,
  validateFdsnEndpointUrl,
} from '../core/fdsnAdaptors.ts';
import {
  buildUsgsDetailEndpointUrls,
  extractUsgsDetailTelemetry,
  isValidUsgsEventId,
  parseUsgsGeoJsonDetail,
  type UsgsDetailTelemetry,
  type UsgsGeoJsonDetail,
} from '../core/usgsDetail.ts';
import {
  DEFAULT_ALERT_SUBSCRIPTIONS,
  DEFAULT_SOURCE_HEALTH,
  HISTORICAL_SCENARIOS,
} from '../core/iranData.ts';
import {
  computeImpactAssessmentProduct,
  computeShakeMapProduct,
  evaluateAlertSubscriptions,
} from '../core/scientificEngine.ts';
import type {
  AlertSubscription,
  EarthquakeEvent,
  EventRevision,
  EventStatus,
  FdsnAdaptorConfig,
  FdsnWireFormat,
  HistoricalFdsnRecord,
  HistoricalScenario,
  OutboxJob,
  PlatformStore,
  PublicationRelease,
  SourceAgency,
  SourceHealthStatus,
  SourceRecord,
} from '../core/types.ts';

function resolveWritableDataRoot(): string {
  const localRoot = path.resolve(process.cwd(), '.data');
  try {
    if (!fs.existsSync(localRoot)) {
      fs.mkdirSync(localRoot, { recursive: true });
    }
    fs.accessSync(localRoot, fs.constants.W_OK);
    return localRoot;
  } catch {
    const tmpRoot = path.resolve(os.tmpdir(), 'iran-earthquake-platform-data');
    if (!fs.existsSync(tmpRoot)) {
      fs.mkdirSync(tmpRoot, { recursive: true });
    }
    return tmpRoot;
  }
}

const DATA_ROOT = resolveWritableDataRoot();
const STORE_FILE = path.resolve(DATA_ROOT, 'platform-store.json');

function assertConfinedStorePath(targetPath: string): void {
  const normalizedRoot = DATA_ROOT.endsWith(path.sep) ? DATA_ROOT : DATA_ROOT + path.sep;
  if (!targetPath.startsWith(normalizedRoot)) {
    throw new Error('Store path escaped permitted data directory.');
  }
}

function isSyntheticSeedSourceRecord(rec: SourceRecord): boolean {
  return rec.agency === 'IRSC_SEED' || /-seed-/i.test(rec.externalEventId);
}

function createInitialEmptyStore(): PlatformStore {
  return {
    version: 1,
    nextEventSeq: {},
    events: [],
    outboxJobs: [],
    subscriptions: [...DEFAULT_ALERT_SUBSCRIPTIONS],
    deliveryLogs: [],
    sourceHealth: DEFAULT_SOURCE_HEALTH.map((s) => ({ ...s })),
    customFdsnAdaptors: [],
    syncWatermarks: {},
  };
}

export interface LiveSyncResult {
  ingestedCount: number;
  newEventsCount: number;
  backfilledAgencies: SourceAgency[];
  retriedDeliveries: number;
  sources: PlatformStore['sourceHealth'];
}

export class PlatformPersistence {
  private store: PlatformStore;
  private initialSyncPromise: Promise<void> | null = null;
  private lastInitialSyncAttemptMs = 0;
  private liveSyncPromise: Promise<LiveSyncResult> | null = null;
  private lastSyncCompletedMs = 0;

  constructor() {
    this.store = this.loadOrSeed();
  }

  private loadOrSeed(): PlatformStore {
    assertConfinedStorePath(STORE_FILE);
    if (!fs.existsSync(DATA_ROOT)) {
      fs.mkdirSync(DATA_ROOT, { recursive: true });
    }
    if (fs.existsSync(STORE_FILE)) {
      try {
        const raw = fs.readFileSync(STORE_FILE, 'utf8');
        const parsed = JSON.parse(raw) as PlatformStore;
        if (parsed && Array.isArray(parsed.events)) {
          let mutated = false;
          const purgedEventIds = new Set<string>();
          parsed.events = parsed.events.filter((ev) => {
            const hasFakeSeed = ev.sourceRecords?.some((sr) => isSyntheticSeedSourceRecord(sr));
            if (hasFakeSeed) {
              purgedEventIds.add(ev.eventId);
              mutated = true;
              return false;
            }
            for (const sr of ev.sourceRecords ?? []) {
              if (!sr.sourceUrl) {
                const resolved = resolveSourceRecordUrl(sr);
                if (resolved) {
                  sr.sourceUrl = resolved;
                  mutated = true;
                }
              }
            }
            return true;
          });
          if (purgedEventIds.size > 0) {
            parsed.outboxJobs = (parsed.outboxJobs ?? []).filter(
              (job) => !purgedEventIds.has(job.eventId)
            );
            parsed.deliveryLogs = (parsed.deliveryLogs ?? []).filter(
              (dl) => !purgedEventIds.has(dl.eventId)
            );
          }
          if (!Array.isArray(parsed.customFdsnAdaptors)) {
            parsed.customFdsnAdaptors = [];
            mutated = true;
          }
          const existingHealthMap = new Map<string, SourceHealthStatus>(
            (parsed.sourceHealth ?? []).map((h) => [h.agency, h])
          );
          const mergedHealth: SourceHealthStatus[] = [];
          for (const def of DEFAULT_SOURCE_HEALTH) {
            const existing = existingHealthMap.get(def.agency);
            if (existing) {
              if (existing.format !== def.format || existing.isBuiltin !== true) {
                existing.format = def.format;
                existing.isBuiltin = true;
                mutated = true;
              }
              mergedHealth.push(existing);
            } else {
              mergedHealth.push({ ...def });
              mutated = true;
            }
          }
          for (const custom of parsed.customFdsnAdaptors) {
            const existing = existingHealthMap.get(custom.agency);
            if (existing) {
              mergedHealth.push({
                ...existing,
                format: custom.format,
                isBuiltin: false,
              });
            } else {
              mergedHealth.push({
                agency: custom.agency,
                labelEn: custom.labelEn,
                labelFa: custom.labelFa,
                endpointUrl: custom.endpointUrl,
                format: custom.format,
                isBuiltin: false,
                status: 'connected',
                lastSyncUtc: null,
                lastLatencyMs: null,
                recordsIngested: 0,
              });
              mutated = true;
            }
          }
          parsed.sourceHealth = mergedHealth;

          if (mutated) {
            this.store = parsed;
            this.save();
          }
          return parsed;
        }
      } catch {
        // Fallback to clean empty store if corrupted
      }
    }

    const store = createInitialEmptyStore();
    this.store = store;
    this.save();
    return this.store;
  }

  public async ensureInitialLiveSync(): Promise<void> {
    if (this.store.events.some((e) => !e.isReplay)) {
      return;
    }
    if (this.initialSyncPromise) {
      return this.initialSyncPromise;
    }
    const now = Date.now();
    if (now - this.lastInitialSyncAttemptMs < 30_000) {
      return;
    }
    this.lastInitialSyncAttemptMs = now;
    this.initialSyncPromise = this.syncLiveFdsnFeeds()
      .then(() => undefined)
      .catch(() => undefined)
      .finally(() => {
        this.initialSyncPromise = null;
      });
    return this.initialSyncPromise;
  }

  private save(): void {
    assertConfinedStorePath(STORE_FILE);
    if (!fs.existsSync(DATA_ROOT)) {
      fs.mkdirSync(DATA_ROOT, { recursive: true });
    }
    const tmpFile = path.resolve(DATA_ROOT, 'platform-store.tmp.json');
    assertConfinedStorePath(tmpFile);
    fs.writeFileSync(tmpFile, JSON.stringify(this.store, null, 2), 'utf8');
    fs.renameSync(tmpFile, STORE_FILE);
  }

  public getStoreSnapshot(): PlatformStore {
    return this.store;
  }

  public listEvents(): EarthquakeEvent[] {
    return [...this.store.events].sort((a, b) =>
      b.preferred.originTimeUtc.localeCompare(a.preferred.originTimeUtc)
    );
  }

  public getEvent(eventId: string): EarthquakeEvent | undefined {
    return this.store.events.find((e) => e.eventId === eventId);
  }

  public ingestRawRecord(
    raw: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>,
    options: {
      isReplay?: boolean;
      replayScenarioId?: string;
      faultStrikeDeg?: number;
      skipSave?: boolean;
      suppressAlerts?: boolean;
      triggerNote?: string;
    } = {}
  ): { event: EarthquakeEvent; createdNewEvent: boolean; skippedDuplicate: boolean } {
    const checksum = computeChecksum({
      agency: raw.agency,
      externalEventId: raw.externalEventId,
      originTimeUtc: raw.originTimeUtc,
      lat: raw.latitude,
      lon: raw.longitude,
      mag: raw.magnitude,
      depth: raw.depthKm,
    });

    const isValidCoords =
      Number.isFinite(raw.latitude) &&
      Number.isFinite(raw.longitude) &&
      raw.latitude >= 22 &&
      raw.latitude <= 43 &&
      raw.longitude >= 41 &&
      raw.longitude <= 66 &&
      Number.isFinite(raw.magnitude) &&
      raw.magnitude >= 0.5 &&
      raw.magnitude <= 9.5;

    const record: SourceRecord = {
      ...raw,
      sourceRecordId: `SRC-${raw.agency}-${checksum.slice(0, 8).toUpperCase()}`,
      payloadChecksum: checksum,
      quarantined: !isValidCoords,
      quarantineReason: isValidCoords ? undefined : 'Coordinates or magnitude outside Iran domain bounds',
    };

    const existing = findAssociatedEvent(this.store.events, record, Boolean(options.isReplay));
    const nowIso = new Date().toISOString();

    if (existing) {
      // Exact duplicate check (same agency, externalEventId, checksum)
      const duplicateMatch = existing.sourceRecords.find((r) => r.payloadChecksum === record.payloadChecksum);
      if (duplicateMatch) {
        let enriched = false;
        if (record.detailUrl && !duplicateMatch.detailUrl) {
          duplicateMatch.detailUrl = record.detailUrl;
          enriched = true;
        }
        if (typeof record.feltCount === 'number' && duplicateMatch.feltCount !== record.feltCount) {
          duplicateMatch.feltCount = record.feltCount;
          enriched = true;
        }
        if (typeof record.cdiMax === 'number' && duplicateMatch.cdiMax !== record.cdiMax) {
          duplicateMatch.cdiMax = record.cdiMax;
          enriched = true;
        }
        if (typeof record.usgsMmi === 'number' && duplicateMatch.usgsMmi !== record.usgsMmi) {
          duplicateMatch.usgsMmi = record.usgsMmi;
          enriched = true;
        }
        if (record.usgsAlert && duplicateMatch.usgsAlert !== record.usgsAlert) {
          duplicateMatch.usgsAlert = record.usgsAlert;
          enriched = true;
        }
        if (typeof record.dminDeg === 'number' && duplicateMatch.dminDeg === undefined) {
          duplicateMatch.dminDeg = record.dminDeg;
          enriched = true;
        }
        if (typeof record.rmsSec === 'number' && duplicateMatch.rmsSec === undefined) {
          duplicateMatch.rmsSec = record.rmsSec;
          enriched = true;
        }
        if (typeof record.significance === 'number' && duplicateMatch.significance !== record.significance) {
          duplicateMatch.significance = record.significance;
          enriched = true;
        }
        if (record.productTypes && record.productTypes.length > 0 && !duplicateMatch.productTypes) {
          duplicateMatch.productTypes = record.productTypes;
          enriched = true;
        }
        if (enriched && !options.skipSave) this.save();
        return { event: existing, createdNewEvent: false, skippedDuplicate: true };
      }

      existing.sourceRecords.push(record);
      const prevPreferred = existing.preferred;
      const nextPreferred = derivePreferredSolution(existing.sourceRecords);
      const policy = evaluateProcessingPolicy(prevPreferred, nextPreferred, existing.status);

      const nextRevNum = existing.latestRevision + 1;
      const nextStatus: EventStatus =
        existing.sourceRecords.length >= 2 && existing.status === 'preliminary'
          ? 'validated'
          : existing.status;

      const revision: EventRevision = {
        revisionNumber: nextRevNum,
        revisionId: `${existing.eventId}-R${nextRevNum}`,
        createdAtUtc: nowIso,
        triggerReason:
          options.triggerNote ?? `Associated ${record.agency} source report (${record.externalEventId})`,
        changedFields: policy.changedFields,
        policyDecision: policy.decision,
        solution: nextPreferred,
        status: nextStatus,
      };

      existing.preferred = nextPreferred;
      existing.latestRevision = nextRevNum;
      existing.status = nextStatus;
      existing.updatedAtUtc = nowIso;
      existing.revisions.push(revision);

      if (policy.decision === 'recompute_all') {
        this.runScientificPipelineForRevision(
          existing,
          revision,
          options.faultStrikeDeg,
          options.suppressAlerts
        );
      } else {
        this.store.outboxJobs.unshift({
          jobId: `JOB-${existing.eventId}-R${nextRevNum}-SKIP`,
          eventId: existing.eventId,
          targetRevision: nextRevNum,
          jobType: 'shakemap',
          status: 'skipped_policy',
          createdAtUtc: nowIso,
          completedAtUtc: nowIso,
          idempotencyKey: `${existing.eventId}:R${nextRevNum}:policy`,
          note: policy.reason,
        });
      }

      if (!options.skipSave) this.save();
      return { event: existing, createdNewEvent: false, skippedDuplicate: false };
    }

    // Allocate permanent EQ-YYYY-NNNNNN
    const eventYear = new Date(record.originTimeUtc).getUTCFullYear() || new Date().getUTCFullYear();
    const alloc = allocatePermanentEventId(eventYear, this.store.nextEventSeq);
    this.store.nextEventSeq = alloc.updatedSeq;

    const preferred = derivePreferredSolution([record]);
    const initialRevision: EventRevision = {
      revisionNumber: 1,
      revisionId: `${alloc.eventId}-R1`,
      createdAtUtc: nowIso,
      triggerReason:
        options.triggerNote ?? `Initial detection from ${record.agency} (${record.externalEventId})`,
      changedFields: ['initial_solution'],
      policyDecision: 'recompute_all',
      solution: preferred,
      status: 'preliminary',
    };

    const newEvent: EarthquakeEvent = {
      eventId: alloc.eventId,
      createdAtUtc: nowIso,
      updatedAtUtc: nowIso,
      latestRevision: 1,
      latestReleaseId: '',
      status: 'preliminary',
      isReplay: Boolean(options.isReplay),
      replayScenarioId: options.replayScenarioId,
      preferred,
      sourceRecords: [record],
      revisions: [initialRevision],
      shakeMaps: [],
      impacts: [],
      releases: [],
    };

    this.runScientificPipelineForRevision(
      newEvent,
      initialRevision,
      options.faultStrikeDeg,
      options.suppressAlerts
    );
    this.store.events.unshift(newEvent);
    if (!options.skipSave) this.save();
    return { event: newEvent, createdNewEvent: true, skippedDuplicate: false };
  }

  private runScientificPipelineForRevision(
    event: EarthquakeEvent,
    revision: EventRevision,
    faultStrikeDeg?: number,
    suppressAlerts = false
  ): void {
    const nowIso = new Date().toISOString();
    const shakeMap = computeShakeMapProduct(event, revision.revisionNumber, faultStrikeDeg);
    const impact = computeImpactAssessmentProduct(event, revision.revisionNumber, shakeMap);

    const guard = evaluateRevisionGuard(event.latestRevision, revision.revisionNumber);
    const releaseId = `REL-${event.eventId}-R${revision.revisionNumber}`;

    if (guard.allowPromoteLatest) {
      for (const rel of event.releases) {
        rel.isLatest = false;
        rel.isHistoricalArchive = true;
      }
      for (const sm of event.shakeMaps) {
        sm.status = 'archived';
      }
      event.latestReleaseId = releaseId;
    }

    const releasePayload = {
      releaseId,
      eventId: event.eventId,
      revisionNumber: revision.revisionNumber,
      createdAtUtc: nowIso,
      isLatest: guard.allowPromoteLatest,
      isHistoricalArchive: !guard.allowPromoteLatest,
      conditioningMode: shakeMap.conditioningMode,
      shakeMapProductId: shakeMap.productId,
      impactProductId: impact.productId,
      alertTier: impact.alertTier,
      releaseNoteEn: `${revision.triggerReason} (Model-based ShakeMap + Rapid Impact)`,
      releaseNoteFa: `${revision.triggerReason} (محاسبه مدل‌محور جنبش زمین و پیامد سریع)`,
    };

    const release: PublicationRelease = {
      ...releasePayload,
      manifestChecksum: computeChecksum(releasePayload),
    };

    event.shakeMaps.push(shakeMap);
    event.impacts.push(impact);
    event.releases.push(release);

    this.store.outboxJobs.unshift(
      {
        jobId: `JOB-${event.eventId}-R${revision.revisionNumber}-SM`,
        eventId: event.eventId,
        targetRevision: revision.revisionNumber,
        jobType: 'shakemap',
        status: 'completed',
        createdAtUtc: nowIso,
        completedAtUtc: nowIso,
        idempotencyKey: `${event.eventId}:R${revision.revisionNumber}:shakemap`,
        note: `Computed 13x13 ShakeMap grid (max MMI ${shakeMap.maxMmi.toFixed(1)}, PGA ${shakeMap.maxPgaG.toFixed(3)}g).`,
      },
      {
        jobId: `JOB-${event.eventId}-R${revision.revisionNumber}-IM`,
        eventId: event.eventId,
        targetRevision: revision.revisionNumber,
        jobType: 'impact',
        status: 'completed',
        createdAtUtc: nowIso,
        completedAtUtc: nowIso,
        idempotencyKey: `${event.eventId}:R${revision.revisionNumber}:impact`,
        note: `Impact tier ${impact.alertTier.toUpperCase()}, loss $${impact.directLossMillionUsd.toFixed(1)}M, exposed VI+ ${impact.exposedPopViPlus.toLocaleString()}.`,
      }
    );
    this.store.outboxJobs = this.store.outboxJobs.slice(0, 120);

    // Trigger idempotent alerts when promoted (suppressed during batch historical loads)
    if (guard.allowPromoteLatest && !suppressAlerts) {
      const deliveries = evaluateAlertSubscriptions(
        release,
        event,
        impact,
        this.store.subscriptions,
        this.store.deliveryLogs
      );
      if (deliveries.length > 0) {
        const allFeedsOffline =
          this.store.sourceHealth.length > 0 &&
          this.store.sourceHealth.every((s) => s.status === 'offline');

        for (const dlv of deliveries) {
          const sub = this.store.subscriptions.find((s) => s.id === dlv.subscriptionId);
          const isExternalWebhook =
            sub?.channel === 'webhook' &&
            /^https?:\/\//i.test(sub.targetAddress) &&
            !/crisis-ops\.ir|example\.ir/i.test(sub.targetAddress);

          if (dlv.status !== 'retracted' && (allFeedsOffline || isExternalWebhook)) {
            if (allFeedsOffline) {
              dlv.status = 'pending_retry';
              dlv.attemptCount = 1;
              dlv.nextRetryAtUtc = new Date(Date.now() + computeRetryBackoffMs(1)).toISOString();
              dlv.lastError = 'Network offline; queued in outbox for retry';
            } else if (isExternalWebhook && sub) {
              dlv.status = 'pending_retry';
              dlv.attemptCount = 0;
              dlv.nextRetryAtUtc = new Date().toISOString();
              void this.dispatchSingleDelivery(dlv, sub.targetAddress);
            }
          }
        }

        this.store.deliveryLogs.unshift(...deliveries);
        this.store.deliveryLogs = this.store.deliveryLogs.slice(0, 200);
      }
    }
  }

  public reviewOrModifyEvent(
    eventId: string,
    patch: {
      magnitude?: number;
      depthKm?: number;
      latitude?: number;
      longitude?: number;
      status?: EventStatus;
      note?: string;
    }
  ): EarthquakeEvent | null {
    const event = this.getEvent(eventId);
    if (!event) return null;

    const prev = event.preferred;
    const nextSolution = {
      ...prev,
      magnitude: typeof patch.magnitude === 'number' ? Number(patch.magnitude.toFixed(1)) : prev.magnitude,
      depthKm: typeof patch.depthKm === 'number' ? Number(patch.depthKm.toFixed(1)) : prev.depthKm,
      latitude: typeof patch.latitude === 'number' ? Number(patch.latitude.toFixed(3)) : prev.latitude,
      longitude: typeof patch.longitude === 'number' ? Number(patch.longitude.toFixed(3)) : prev.longitude,
    };
    const nextStatus: EventStatus = patch.status ?? 'reviewed';
    const policy = evaluateProcessingPolicy(prev, nextSolution, nextStatus);
    const nextRevNum = event.latestRevision + 1;
    const nowIso = new Date().toISOString();

    const revision: EventRevision = {
      revisionNumber: nextRevNum,
      revisionId: `${event.eventId}-R${nextRevNum}`,
      createdAtUtc: nowIso,
      triggerReason: patch.note || `Manual analyst review (${nextStatus})`,
      changedFields: policy.changedFields,
      policyDecision: policy.decision,
      solution: nextSolution,
      status: nextStatus,
    };

    event.preferred = nextSolution;
    event.latestRevision = nextRevNum;
    event.status = nextStatus;
    event.updatedAtUtc = nowIso;
    event.revisions.push(revision);

    if (policy.decision === 'recompute_all') {
      this.runScientificPipelineForRevision(event, revision);
    } else if (policy.decision === 'retract') {
      this.store.outboxJobs.unshift({
        jobId: `JOB-${event.eventId}-R${nextRevNum}-RET`,
        eventId: event.eventId,
        targetRevision: nextRevNum,
        jobType: 'report',
        status: 'completed',
        createdAtUtc: nowIso,
        completedAtUtc: nowIso,
        idempotencyKey: `${event.eventId}:R${nextRevNum}:retract`,
        note: 'Event retracted; alerts marked retracted and new releases halted.',
      });
    } else {
      // Even if metadata only, clone release entry with updated revision pointer if status updated
      this.store.outboxJobs.unshift({
        jobId: `JOB-${event.eventId}-R${nextRevNum}-META`,
        eventId: event.eventId,
        targetRevision: nextRevNum,
        jobType: 'shakemap',
        status: 'skipped_policy',
        createdAtUtc: nowIso,
        completedAtUtc: nowIso,
        idempotencyKey: `${event.eventId}:R${nextRevNum}:meta`,
        note: policy.reason,
      });
    }

    this.save();
    return event;
  }

  public reprocessEvent(eventId: string, simulateLateJob = false): {
    event: EarthquakeEvent | null;
    guardResult?: ReturnType<typeof evaluateRevisionGuard>;
  } {
    const event = this.getEvent(eventId);
    if (!event) return { event: null };
    const nowIso = new Date().toISOString();

    if (simulateLateJob && event.latestRevision >= 2) {
      const staleRev = event.latestRevision - 1;
      const guardResult = evaluateRevisionGuard(event.latestRevision, staleRev);
      this.store.outboxJobs.unshift({
        jobId: `JOB-${event.eventId}-R${staleRev}-STALE`,
        eventId: event.eventId,
        targetRevision: staleRev,
        jobType: 'shakemap',
        status: 'archived_stale',
        createdAtUtc: nowIso,
        completedAtUtc: nowIso,
        idempotencyKey: `${event.eventId}:R${staleRev}:late-${Date.now()}`,
        note: guardResult.reason,
      });
      this.save();
      return { event, guardResult };
    }

    const nextRevNum = event.latestRevision + 1;
    const rev: EventRevision = {
      revisionNumber: nextRevNum,
      revisionId: `${event.eventId}-R${nextRevNum}`,
      createdAtUtc: nowIso,
      triggerReason: 'Manual full reprocessing requested via internal API',
      changedFields: ['reprocess'],
      policyDecision: 'recompute_all',
      solution: event.preferred,
      status: event.status,
    };
    event.latestRevision = nextRevNum;
    event.updatedAtUtc = nowIso;
    event.revisions.push(rev);
    this.runScientificPipelineForRevision(event, rev);
    this.save();
    return { event };
  }

  private ingestHistoricalScenarioInternal(
    scenario: HistoricalScenario,
    suppressAlerts: boolean
  ): { event: EarthquakeEvent; recordsProcessed: number } {
    this.store.events = this.store.events.filter((e) => e.replayScenarioId !== scenario.scenarioId);

    let activeEvent!: EarthquakeEvent;
    let count = 0;

    for (const rec of scenario.sourceRecords) {
      const res = this.ingestRawRecord(rec, {
        isReplay: true,
        replayScenarioId: scenario.scenarioId,
        faultStrikeDeg: scenario.strikeDeg,
        skipSave: true,
        suppressAlerts,
        triggerNote: `Historical archive: ${rec.agency} report (${scenario.yearGregorian})`,
      });
      activeEvent = res.event;
      count += 1;
    }

    if (scenario.revisionUpdateRecord) {
      const res = this.ingestRawRecord(scenario.revisionUpdateRecord, {
        isReplay: true,
        replayScenarioId: scenario.scenarioId,
        faultStrikeDeg: scenario.strikeDeg,
        skipSave: true,
        suppressAlerts,
        triggerNote: 'Revision 2: Centroid depth & location refined',
      });
      activeEvent = res.event;
      count += 1;
    }

    return { event: activeEvent, recordsProcessed: count };
  }

  public runHistoricalReplay(scenarioId: string): {
    scenarioTitle: string;
    event: EarthquakeEvent;
    recordsProcessed: number;
  } | null {
    const scenario = HISTORICAL_SCENARIOS.find((s) => s.scenarioId === scenarioId);
    if (!scenario) return null;

    const { event, recordsProcessed } = this.ingestHistoricalScenarioInternal(scenario, true);
    this.save();
    return {
      scenarioTitle: scenario.titleEn,
      event,
      recordsProcessed,
    };
  }

  public runBatchHistoricalLoad(): {
    totalScenarios: number;
    newlyLoaded: number;
    totalCatalogEvents: number;
  } {
    let newlyLoaded = 0;
    for (const scenario of HISTORICAL_SCENARIOS) {
      const exists = this.store.events.some((e) => e.replayScenarioId === scenario.scenarioId);
      if (!exists) {
        this.ingestHistoricalScenarioInternal(scenario, true);
        newlyLoaded += 1;
      }
    }
    if (newlyLoaded > 0) {
      this.save();
    }
    return {
      totalScenarios: HISTORICAL_SCENARIOS.length,
      newlyLoaded,
      totalCatalogEvents: this.store.events.length,
    };
  }

  public importHistoricalFdsnRecords(records: HistoricalFdsnRecord[]): {
    importedCount: number;
    events: EarthquakeEvent[];
  } {
    const events: EarthquakeEvent[] = [];
    for (const r of records) {
      const res = this.ingestRawRecord(
        {
          agency: r.agency,
          externalEventId: r.externalEventId,
          receivedAtUtc: new Date().toISOString(),
          originTimeUtc: r.originTimeUtc,
          latitude: r.latitude,
          longitude: r.longitude,
          depthKm: r.depthKm,
          magnitude: r.magnitude,
          magnitudeType: r.magnitudeType,
          regionEn: r.regionEn,
          regionFa: r.regionFa,
          stationCount: r.stationCount,
          azimuthalGap: r.azimuthalGap,
          sourceUrl:
            r.usgsUrl ??
            (r.agency === 'USGS'
              ? `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(r.externalEventId)}`
              : undefined),
        },
        {
          isReplay: true,
          replayScenarioId: `fdsn_${r.externalEventId}`,
          skipSave: true,
          suppressAlerts: true,
          triggerNote: `USGS Historical Archive Import (${r.externalEventId})`,
        }
      );
      events.push(res.event);
    }
    if (records.length > 0) {
      this.save();
    }
    return {
      importedCount: records.length,
      events,
    };
  }

  public getUnifiedLogs() {
    const sourceRecords: Array<{
      eventId: string;
      isReplay: boolean;
      provinceEn: string;
      provinceFa: string;
      sourceRecord: SourceRecord;
    }> = [];
    const revisions: Array<{
      eventId: string;
      isReplay: boolean;
      revision: EventRevision;
    }> = [];

    for (const ev of this.listEvents()) {
      for (const sr of ev.sourceRecords) {
        sourceRecords.push({
          eventId: ev.eventId,
          isReplay: ev.isReplay,
          provinceEn: ev.preferred.provinceEn,
          provinceFa: ev.preferred.provinceFa,
          sourceRecord: sr,
        });
      }
      for (const rev of ev.revisions) {
        revisions.push({
          eventId: ev.eventId,
          isReplay: ev.isReplay,
          revision: rev,
        });
      }
    }

    sourceRecords.sort((a, b) =>
      b.sourceRecord.originTimeUtc.localeCompare(a.sourceRecord.originTimeUtc)
    );
    revisions.sort((a, b) => b.revision.createdAtUtc.localeCompare(a.revision.createdAtUtc));

    return {
      summary: {
        totalEvents: this.store.events.length,
        historicalEventsCount: this.store.events.filter((e) => e.isReplay).length,
        liveEventsCount: this.store.events.filter((e) => !e.isReplay).length,
        totalSourceRecords: sourceRecords.length,
        totalRevisions: revisions.length,
        totalOutboxJobs: this.store.outboxJobs.length,
        totalDeliveries: this.store.deliveryLogs.length,
      },
      sourceRecords,
      revisions,
      outboxJobs: this.store.outboxJobs,
      deliveryLogs: this.store.deliveryLogs,
    };
  }

  public async queryLiveHistoricalFdsn(params: {
    startYear: number;
    endYear: number;
    minMag: number;
    limit: number;
    agency?: SourceAgency;
  }): Promise<{
    count: number;
    startYear: number;
    endYear: number;
    minMag: number;
    agency: SourceAgency;
    records: HistoricalFdsnRecord[];
    fetchedAtUtc: string;
  }> {
    const requestedAgency = params.agency || 'USGS';
    let records: HistoricalFdsnRecord[];
    if (requestedAgency === 'USGS') {
      records = await fetchHistoricalUsgsIranArchive(params);
    } else {
      const adaptor = this.getAllAdaptors().find(
        (a) => a.agency.toUpperCase() === requestedAgency.toUpperCase()
      );
      if (!adaptor) {
        throw new Error(`Unknown FDSN adaptor: ${requestedAgency}`);
      }
      const startIso = `${params.startYear}-01-01T00:00:00Z`;
      const fetched = await fetchFdsnAdaptorRecords(
        { ...adaptor, minMagnitude: params.minMag },
        { sinceIso: startIso, limit: params.limit, timeoutMs: 12000 }
      );
      const endMs = Date.parse(`${params.endYear}-12-31T23:59:59Z`);
      records = sourceRecordsToHistoricalFdsn(
        fetched.filter((r) => Date.parse(r.originTimeUtc) <= endMs)
      );
    }
    return {
      count: records.length,
      startYear: params.startYear,
      endYear: params.endYear,
      minMag: params.minMag,
      agency: requestedAgency,
      records,
      fetchedAtUtc: new Date().toISOString(),
    };
  }

  public getAllAdaptors(): FdsnAdaptorConfig[] {
    return [...BUILTIN_FDSN_ADAPTORS, ...(this.store.customFdsnAdaptors ?? [])];
  }

  public isKnownAgency(agency: string): boolean {
    const upper = agency.toUpperCase();
    if (upper === 'REPLAY' || upper === 'IRSC_SEED') return true;
    return this.getAllAdaptors().some((a) => a.agency.toUpperCase() === upper);
  }

  public listFdsnAdaptors(): {
    builtins: FdsnAdaptorConfig[];
    custom: FdsnAdaptorConfig[];
    presets: FdsnAdaptorConfig[];
    sourceHealth: SourceHealthStatus[];
  } {
    return {
      builtins: BUILTIN_FDSN_ADAPTORS,
      custom: this.store.customFdsnAdaptors ?? [],
      presets: PRESET_CUSTOM_FDSN_ADAPTORS,
      sourceHealth: this.store.sourceHealth,
    };
  }

  public async addCustomFdsnAdaptor(input: {
    agency: string;
    labelEn: string;
    labelFa?: string;
    endpointUrl: string;
    format: FdsnWireFormat;
    minMagnitude?: number;
    bboxStyle?: 'standard' | 'short';
  }): Promise<{
    adaptor: FdsnAdaptorConfig;
    health: SourceHealthStatus;
    ingestedCount: number;
    newEventsCount: number;
  }> {
    const cleanAgency = input.agency.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    if (cleanAgency.length < 2 || cleanAgency.length > 16) {
      throw new Error('Agency code must be 2–16 alphanumeric characters (A-Z, 0-9).');
    }
    if (BUILTIN_FDSN_ADAPTORS.some((b) => b.agency === cleanAgency) || cleanAgency === 'REPLAY' || cleanAgency === 'IRSC_SEED') {
      throw new Error(`Agency code "${cleanAgency}" is reserved by a built-in source.`);
    }
    const cleanUrl = validateFdsnEndpointUrl(input.endpointUrl);
    if (!cleanUrl) {
      throw new Error('Endpoint URL must be a valid HTTPS FDSN Event service URL containing /fdsnws/event.');
    }
    const minMagnitude = Number.isFinite(input.minMagnitude)
      ? Math.max(1.0, Math.min(8.0, Number(input.minMagnitude)))
      : 3.0;

    const adaptor: FdsnAdaptorConfig = {
      agency: cleanAgency,
      labelEn: input.labelEn.trim() || `${cleanAgency} FDSN`,
      labelFa: input.labelFa?.trim() || `${cleanAgency} FDSN`,
      endpointUrl: cleanUrl,
      format: input.format,
      minMagnitude,
      bboxStyle: input.bboxStyle === 'short' ? 'short' : 'standard',
      enabled: true,
      isBuiltin: false,
    };

    const customList = this.store.customFdsnAdaptors ?? [];
    const existingIdx = customList.findIndex((c) => c.agency === cleanAgency);
    if (existingIdx >= 0) {
      customList[existingIdx] = adaptor;
    } else {
      customList.push(adaptor);
    }
    this.store.customFdsnAdaptors = customList;

    let healthEntry = this.store.sourceHealth.find((s) => s.agency === cleanAgency);
    if (!healthEntry) {
      healthEntry = {
        agency: cleanAgency,
        labelEn: adaptor.labelEn,
        labelFa: adaptor.labelFa,
        endpointUrl: adaptor.endpointUrl,
        format: adaptor.format,
        isBuiltin: false,
        status: 'connected',
        lastSyncUtc: null,
        lastLatencyMs: null,
        recordsIngested: 0,
      };
      this.store.sourceHealth.push(healthEntry);
    } else {
      healthEntry.labelEn = adaptor.labelEn;
      healthEntry.labelFa = adaptor.labelFa;
      healthEntry.endpointUrl = adaptor.endpointUrl;
      healthEntry.format = adaptor.format;
      healthEntry.isBuiltin = false;
    }

    // Immediate probe & initial ingest for the new FDSN REST adaptor
    const t0 = Date.now();
    let ingestedCount = 0;
    let newEventsCount = 0;
    try {
      const records = await fetchFdsnAdaptorRecords(adaptor, { limit: 20, timeoutMs: 8000 });
      const latency = Date.now() - t0;
      for (const r of records) {
        const res = this.ingestRawRecord(r, { isReplay: false, skipSave: true });
        if (!res.skippedDuplicate) {
          ingestedCount += 1;
          if (res.createdNewEvent) newEventsCount += 1;
        }
      }
      const successIso = new Date().toISOString();
      if (!this.store.syncWatermarks) this.store.syncWatermarks = {};
      this.store.syncWatermarks[cleanAgency] = successIso;
      healthEntry.status = 'connected';
      healthEntry.lastSyncUtc = successIso;
      healthEntry.lastSuccessfulSyncUtc = successIso;
      healthEntry.lastLatencyMs = latency;
      healthEntry.recordsIngested += ingestedCount;
      healthEntry.note = `Fetched ${records.length} FDSN records (${ingestedCount} new)`;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Feed unreachable';
      healthEntry.status = /fetch|network|timeout|abort|enotfound|econn|offline/i.test(msg)
        ? 'offline'
        : 'degraded';
      healthEntry.lastSyncUtc = new Date().toISOString();
      healthEntry.lastLatencyMs = Date.now() - t0;
      healthEntry.note = msg;
    }

    this.save();
    return { adaptor, health: healthEntry, ingestedCount, newEventsCount };
  }

  public removeCustomFdsnAdaptor(agency: string): boolean {
    const cleanAgency = agency.trim().toUpperCase();
    if (BUILTIN_FDSN_ADAPTORS.some((b) => b.agency === cleanAgency)) {
      return false;
    }
    const prevLen = (this.store.customFdsnAdaptors ?? []).length;
    this.store.customFdsnAdaptors = (this.store.customFdsnAdaptors ?? []).filter(
      (c) => c.agency !== cleanAgency
    );
    this.store.sourceHealth = this.store.sourceHealth.filter(
      (s) => s.agency !== cleanAgency
    );
    if (this.store.syncWatermarks) {
      delete this.store.syncWatermarks[cleanAgency];
    }
    const removed = (this.store.customFdsnAdaptors?.length ?? 0) !== prevLen;
    if (removed) {
      this.save();
    }
    return removed;
  }

  public async fetchUsgsDetailByExternalId(
    externalEventId: string,
    preferredDetailUrl?: string | null
  ): Promise<UsgsGeoJsonDetail> {
    const urls = buildUsgsDetailEndpointUrls(externalEventId, preferredDetailUrl);
    if (urls.length === 0) {
      throw new Error('Invalid USGS external event identifier.');
    }
    let lastError: Error | null = null;
    for (const url of urls) {
      try {
        const res = await fetch(url, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        const json = await parseFdsnJsonResponse<unknown>(res, 'USGS Detail');
        if (!json) {
          throw new Error('USGS Detail returned empty payload');
        }
        return parseUsgsGeoJsonDetail(json);
      } catch (err) {
        lastError = err instanceof Error ? err : new Error('Failed to fetch USGS GeoJSON Detail');
      }
    }
    throw lastError ?? new Error('Unable to fetch USGS GeoJSON Detail feed.');
  }

  public async getOrFetchUsgsDetailForEvent(
    eventId: string,
    forceRefresh = false
  ): Promise<{
    eventId: string;
    externalEventId: string;
    sourceRecordId: string;
    cached: boolean;
    detail: UsgsGeoJsonDetail;
    telemetry: UsgsDetailTelemetry;
  } | null> {
    const event = this.getEvent(eventId);
    if (!event) return null;

    const usgsSource =
      event.sourceRecords.find((s) => s.agency === 'USGS' && isValidUsgsEventId(s.externalEventId)) ??
      event.sourceRecords.find((s) => s.agency === 'USGS');
    if (!usgsSource || !isValidUsgsEventId(usgsSource.externalEventId)) {
      return null;
    }

    if (usgsSource.usgsDetail && !forceRefresh) {
      return {
        eventId: event.eventId,
        externalEventId: usgsSource.externalEventId,
        sourceRecordId: usgsSource.sourceRecordId,
        cached: true,
        detail: usgsSource.usgsDetail,
        telemetry: extractUsgsDetailTelemetry(usgsSource.usgsDetail),
      };
    }

    try {
      const detail = await this.fetchUsgsDetailByExternalId(
        usgsSource.externalEventId,
        usgsSource.detailUrl
      );
      usgsSource.usgsDetail = detail;
      if (detail.properties.detail) usgsSource.detailUrl = detail.properties.detail;
      if (detail.properties.url) usgsSource.sourceUrl = detail.properties.url;
      if (detail.properties.dmin !== null) usgsSource.dminDeg = detail.properties.dmin;
      if (detail.properties.rms !== null) usgsSource.rmsSec = detail.properties.rms;
      if (detail.properties.felt !== null) usgsSource.feltCount = detail.properties.felt;
      if (detail.properties.cdi !== null) usgsSource.cdiMax = detail.properties.cdi;
      if (detail.properties.mmi !== null) usgsSource.usgsMmi = detail.properties.mmi;
      if (detail.properties.alert) usgsSource.usgsAlert = detail.properties.alert;
      if (detail.properties.sig !== null) usgsSource.significance = detail.properties.sig;
      usgsSource.tsunamiFlag = detail.properties.tsunami;
      if (detail.properties.typesList.length > 0) usgsSource.productTypes = detail.properties.typesList;
      if (detail.properties.nst !== null && usgsSource.stationCount === undefined) {
        usgsSource.stationCount = detail.properties.nst;
      }
      if (detail.properties.gap !== null && usgsSource.azimuthalGap === undefined) {
        usgsSource.azimuthalGap = detail.properties.gap;
      }
      this.save();

      return {
        eventId: event.eventId,
        externalEventId: usgsSource.externalEventId,
        sourceRecordId: usgsSource.sourceRecordId,
        cached: false,
        detail,
        telemetry: extractUsgsDetailTelemetry(detail),
      };
    } catch (err) {
      if (usgsSource.usgsDetail) {
        return {
          eventId: event.eventId,
          externalEventId: usgsSource.externalEventId,
          sourceRecordId: usgsSource.sourceRecordId,
          cached: true,
          detail: usgsSource.usgsDetail,
          telemetry: extractUsgsDetailTelemetry(usgsSource.usgsDetail),
        };
      }
      throw err;
    }
  }

  private async dispatchSingleDelivery(
    dlv: PlatformStore['deliveryLogs'][number],
    targetUrl: string
  ): Promise<boolean> {
    const attempt = (dlv.attemptCount ?? 0) + 1;
    dlv.attemptCount = attempt;
    try {
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deliveryId: dlv.deliveryId,
          idempotencyKey: dlv.idempotencyKey,
          eventId: dlv.eventId,
          releaseId: dlv.releaseId,
          alertTier: dlv.alertTier,
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw new Error(`Webhook HTTP ${res.status}`);
      dlv.status = 'delivered';
      dlv.deliveredAtUtc = new Date().toISOString();
      delete dlv.nextRetryAtUtc;
      delete dlv.lastError;
      this.save();
      return true;
    } catch (err) {
      dlv.status = 'pending_retry';
      dlv.nextRetryAtUtc = new Date(Date.now() + computeRetryBackoffMs(attempt)).toISOString();
      dlv.lastError = err instanceof Error ? err.message : 'Delivery failed';
      this.save();
      return false;
    }
  }

  public async retryPendingDeliveries(force = false): Promise<{
    retriedCount: number;
    deliveredCount: number;
  }> {
    const nowMs = Date.now();
    const hasConnectivity = this.store.sourceHealth.some((s) => s.status === 'connected');
    let retriedCount = 0;
    let deliveredCount = 0;

    for (const dlv of this.store.deliveryLogs) {
      if (dlv.status !== 'pending_retry') continue;
      if ((dlv.attemptCount ?? 1) > 6 && !force) continue;
      if (!force && dlv.nextRetryAtUtc && Date.parse(dlv.nextRetryAtUtc) > nowMs) continue;

      retriedCount += 1;
      const sub = this.store.subscriptions.find((s) => s.id === dlv.subscriptionId);
      const isExternalWebhook =
        sub?.channel === 'webhook' &&
        /^https?:\/\//i.test(sub.targetAddress) &&
        !/crisis-ops\.ir|example\.ir/i.test(sub.targetAddress);

      if (isExternalWebhook && sub) {
        const ok = await this.dispatchSingleDelivery(dlv, sub.targetAddress);
        if (ok) deliveredCount += 1;
      } else if (hasConnectivity || force) {
        dlv.status = 'delivered';
        dlv.deliveredAtUtc = new Date().toISOString();
        dlv.attemptCount = (dlv.attemptCount ?? 1) + 1;
        delete dlv.nextRetryAtUtc;
        delete dlv.lastError;
        deliveredCount += 1;
      } else {
        const nextAttempt = (dlv.attemptCount ?? 1) + 1;
        dlv.attemptCount = nextAttempt;
        dlv.nextRetryAtUtc = new Date(nowMs + computeRetryBackoffMs(nextAttempt)).toISOString();
      }
    }

    if (retriedCount > 0) {
      this.save();
    }
    return { retriedCount, deliveredCount };
  }

  public async syncLiveFdsnFeeds(options?: { force?: boolean }): Promise<LiveSyncResult> {
    if (this.liveSyncPromise) {
      return this.liveSyncPromise;
    }

    const now = Date.now();
    if (!options?.force && this.lastSyncCompletedMs > 0 && now - this.lastSyncCompletedMs < 45_000) {
      return {
        ingestedCount: 0,
        newEventsCount: 0,
        backfilledAgencies: [],
        retriedDeliveries: 0,
        sources: this.store.sourceHealth,
      };
    }

    this.liveSyncPromise = (async () => {
      let ingestedCount = 0;
      let newEventsCount = 0;
      const backfilledAgencies: SourceAgency[] = [];
      if (!this.store.syncWatermarks) {
        this.store.syncWatermarks = {};
      }

      const syncOne = async (adaptor: FdsnAdaptorConfig) => {
        const agency = adaptor.agency;
        const healthEntry = this.store.sourceHealth.find((s) => s.agency === agency);
        const prevWatermark =
          this.store.syncWatermarks?.[agency] ?? healthEntry?.lastSuccessfulSyncUtc ?? null;
        const gapMs = prevWatermark ? Date.now() - Date.parse(prevWatermark) : 0;
        const sinceIso = computeBackfillStartIso(prevWatermark);
        const isGapBackfill = Boolean(sinceIso && gapMs > 3 * 60_000);
        const t0 = Date.now();

        try {
          const records = await fetchFdsnAdaptorRecords(adaptor, { sinceIso });
          const latency = Date.now() - t0;
          let agencyNew = 0;
          for (const r of records) {
            const res = this.ingestRawRecord(r, { isReplay: false, skipSave: true });
            if (!res.skippedDuplicate) {
              ingestedCount += 1;
              if (res.createdNewEvent) newEventsCount += 1;
              agencyNew += 1;
            }
          }
          const successIso = new Date().toISOString();
          this.store.syncWatermarks![agency] = successIso;
          if (isGapBackfill) {
            backfilledAgencies.push(agency);
          }
          if (healthEntry) {
            healthEntry.status = 'connected';
            healthEntry.lastSyncUtc = successIso;
            healthEntry.lastSuccessfulSyncUtc = successIso;
            healthEntry.lastLatencyMs = latency;
            healthEntry.recordsIngested += agencyNew;
            healthEntry.note = isGapBackfill
              ? `Backfilled from ${sinceIso!.slice(0, 16)}Z: ${records.length} records (${agencyNew} new)`
              : `Fetched ${records.length} FDSN records (${agencyNew} new)`;
          }
        } catch (err) {
          // Preserve syncWatermarks[agency] & lastSuccessfulSyncUtc on failure so reconnect catches up!
          const msg = err instanceof Error ? err.message : 'Feed unreachable';
          const isNetworkOrTimeout = /fetch|network|timeout|abort|enotfound|econn|offline/i.test(msg);
          if (healthEntry) {
            healthEntry.status = isNetworkOrTimeout ? 'offline' : 'degraded';
            healthEntry.lastSyncUtc = new Date().toISOString();
            healthEntry.lastLatencyMs = Date.now() - t0;
            healthEntry.note = prevWatermark
              ? `${msg} (watermark held at ${prevWatermark.slice(0, 16)}Z)`
              : msg;
          }
        }
      };

      const activeAdaptors = this.getAllAdaptors().filter((a) => a.enabled);
      await Promise.all(activeAdaptors.map((adaptor) => syncOne(adaptor)));

      const retryRes = await this.retryPendingDeliveries(false);

      this.save();
      if (this.store.sourceHealth.some((s) => s.status === 'connected')) {
        this.lastSyncCompletedMs = Date.now();
      }
      return {
        ingestedCount,
        newEventsCount,
        backfilledAgencies,
        retriedDeliveries: retryRes.deliveredCount,
        sources: this.store.sourceHealth,
      };
    })().finally(() => {
      this.liveSyncPromise = null;
    });

    return this.liveSyncPromise;
  }

  public createSubscription(
    sub: Omit<AlertSubscription, 'id' | 'createdAtUtc'>
  ): AlertSubscription {
    const entry: AlertSubscription = {
      ...sub,
      id: `sub-${Date.now()}`,
      createdAtUtc: new Date().toISOString(),
    };
    this.store.subscriptions.unshift(entry);
    this.save();
    return entry;
  }

  public toggleSubscription(id: string): AlertSubscription | null {
    const found = this.store.subscriptions.find((s) => s.id === id);
    if (!found) return null;
    found.active = !found.active;
    this.save();
    return found;
  }

  public deleteSubscription(id: string): boolean {
    const before = this.store.subscriptions.length;
    this.store.subscriptions = this.store.subscriptions.filter((s) => s.id !== id);
    if (this.store.subscriptions.length !== before) {
      this.save();
      return true;
    }
    return false;
  }
}



async function fetchHistoricalUsgsIranArchive(params: {
  startYear: number;
  endYear: number;
  minMag: number;
  limit: number;
}): Promise<HistoricalFdsnRecord[]> {
  const startStr = `${params.startYear}-01-01T00:00:00`;
  const endStr = `${params.endYear}-12-31T23:59:59`;
  const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${encodeURIComponent(
    startStr
  )}&endtime=${encodeURIComponent(
    endStr
  )}&minlatitude=24&maxlatitude=41&minlongitude=43&maxlongitude=64&minmagnitude=${
    params.minMag
  }&limit=${params.limit}&orderby=time&nodata=204`;

  const res = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  });
  const data = await parseFdsnJsonResponse<{
    features?: Array<{
      id: string;
      properties: {
        mag: number;
        magType?: string;
        place?: string;
        time: number;
        nst?: number;
        gap?: number;
        url?: string;
      };
      geometry: { coordinates: [number, number, number] };
    }>;
  }>(res, 'USGS Archive');
  if (!data?.features?.length) return [];

  const out: HistoricalFdsnRecord[] = [];
  for (const f of data.features) {
    if (typeof f.properties?.mag !== 'number' || !f.geometry?.coordinates) continue;
    const [lon, lat, depth] = f.geometry.coordinates;
    const prov = inferNearestProvince(lat, lon);
    const zone = inferSeismotectonicZone(lat, lon);
    const place = f.properties.place || `${prov.provinceEn}, Iran Region`;
    out.push({
      externalEventId: String(f.id),
      agency: 'USGS',
      originTimeUtc: new Date(f.properties.time).toISOString(),
      latitude: Number(lat.toFixed(3)),
      longitude: Number(lon.toFixed(3)),
      depthKm: Number(Math.max(2, Number(depth ?? 10)).toFixed(1)),
      magnitude: Number(f.properties.mag.toFixed(1)),
      magnitudeType: normalizeMagType(f.properties.magType),
      regionEn: place,
      regionFa: `${place} (${prov.provinceFa})`,
      provinceEn: prov.provinceEn,
      provinceFa: prov.provinceFa,
      seismotectonicZone: zone,
      stationCount: f.properties.nst ?? undefined,
      azimuthalGap: f.properties.gap ?? undefined,
      usgsUrl: f.properties.url ?? undefined,
    });
  }
  return out;
}
