import { IRAN_EXPOSURE_DISTRICTS, SEISMOTECTONIC_ZONES } from './iranData.ts';
import type {
  EarthquakeEvent,
  PreferredSolution,
  SeismotectonicZoneId,
  SourceAgency,
  SourceRecord,
} from './types.ts';

const EARTH_RADIUS_KM = 6371;

export function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) * Math.cos(toRadians(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function computeChecksum(input: unknown): string {
  const str = typeof input === 'string' ? input : JSON.stringify(input);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i += 1) {
    const ch = str.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `${part1}${part2}`;
}

export function inferNearestProvince(lat: number, lon: number): {
  provinceEn: string;
  provinceFa: string;
} {
  let best = IRAN_EXPOSURE_DISTRICTS[0];
  let minD = Infinity;
  for (const dist of IRAN_EXPOSURE_DISTRICTS) {
    const d = haversineKm(lat, lon, dist.lat, dist.lon);
    if (d < minD) {
      minD = d;
      best = dist;
    }
  }
  return { provinceEn: best.provinceEn, provinceFa: best.provinceFa };
}

export function inferSeismotectonicZone(lat: number, lon: number): SeismotectonicZoneId {
  let bestZone = SEISMOTECTONIC_ZONES[0].id;
  let minD = Infinity;
  for (const zone of SEISMOTECTONIC_ZONES) {
    const d = haversineKm(lat, lon, zone.centroidLat, zone.centroidLon);
    if (d < minD) {
      minD = d;
      bestZone = zone.id;
    }
  }
  return bestZone;
}

const AGENCY_PRIORITY_SCORE: Partial<Record<string, number>> = {
  USGS: 34,
  ISC: 32,
  GFZ: 30,
  EMSC: 27,
  RESIF: 26,
  GA: 25,
  IRSC_SEED: 25,
  REPLAY: 22,
};

export function scoreSourceRecord(record: SourceRecord): number {
  let score = AGENCY_PRIORITY_SCORE[record.agency] ?? 18;
  if (record.magnitudeType === 'Mww' || record.magnitudeType === 'Mw') score += 20;
  else if (record.magnitudeType === 'mb') score += 10;
  else score += 6;

  if (typeof record.stationCount === 'number') {
    score += Math.min(25, record.stationCount / 10);
  }
  if (typeof record.azimuthalGap === 'number' && record.azimuthalGap > 0) {
    score += Math.max(0, 15 - record.azimuthalGap / 10);
  }
  return score;
}

export function derivePreferredSolution(records: SourceRecord[]): PreferredSolution {
  const validRecords = records.filter((r) => !r.quarantined);
  const pool = validRecords.length > 0 ? validRecords : records;

  const sorted = [...pool].sort((a, b) => {
    const diff = scoreSourceRecord(b) - scoreSourceRecord(a);
    if (Math.abs(diff) > 0.01) return diff;
    return b.receivedAtUtc.localeCompare(a.receivedAtUtc);
  });

  const best = sorted[0];
  const province = inferNearestProvince(best.latitude, best.longitude);
  const zone = inferSeismotectonicZone(best.latitude, best.longitude);

  return {
    originTimeUtc: best.originTimeUtc,
    latitude: Number(best.latitude.toFixed(3)),
    longitude: Number(best.longitude.toFixed(3)),
    depthKm: Number(best.depthKm.toFixed(1)),
    magnitude: Number(best.magnitude.toFixed(1)),
    magnitudeType: best.magnitudeType,
    primaryAgency: best.agency,
    regionEn: best.regionEn,
    regionFa: best.regionFa,
    provinceEn: province.provinceEn,
    provinceFa: province.provinceFa,
    seismotectonicZone: zone,
  };
}

export function findAssociatedEvent(
  events: EarthquakeEvent[],
  incoming: SourceRecord,
  isReplayMode = false
): EarthquakeEvent | null {
  // Check exact externalEventId match first inside same replay/live stream
  for (const ev of events) {
    if (Boolean(ev.isReplay) !== Boolean(isReplayMode)) continue;
    if (
      ev.sourceRecords.some(
        (r) => r.agency === incoming.agency && r.externalEventId === incoming.externalEventId
      )
    ) {
      return ev;
    }
  }

  const incomingTimeMs = Date.parse(incoming.originTimeUtc);
  if (Number.isNaN(incomingTimeMs)) return null;

  const maxDistKm = incoming.magnitude >= 6.0 ? 140 : 95;
  let bestMatch: EarthquakeEvent | null = null;
  let bestDist = Infinity;

  for (const ev of events) {
    if (Boolean(ev.isReplay) !== Boolean(isReplayMode)) continue;
    const evTimeMs = Date.parse(ev.preferred.originTimeUtc);
    const deltaSec = Math.abs(incomingTimeMs - evTimeMs) / 1000;
    if (deltaSec > 120) continue;

    const distKm = haversineKm(
      ev.preferred.latitude,
      ev.preferred.longitude,
      incoming.latitude,
      incoming.longitude
    );
    const deltaMag = Math.abs(ev.preferred.magnitude - incoming.magnitude);

    if (distKm <= maxDistKm && deltaMag <= 1.2 && distKm < bestDist) {
      bestDist = distKm;
      bestMatch = ev;
    }
  }

  return bestMatch;
}

export function evaluateProcessingPolicy(
  prev: PreferredSolution | null,
  next: PreferredSolution,
  nextStatus?: EarthquakeEvent['status']
): {
  decision: 'recompute_all' | 'metadata_only' | 'retract';
  changedFields: string[];
  reason: string;
} {
  if (nextStatus === 'retracted') {
    return {
      decision: 'retract',
      changedFields: ['status'],
      reason: 'Event retracted by review policy; halt processing and preserve archive.',
    };
  }
  if (!prev) {
    return {
      decision: 'recompute_all',
      changedFields: ['initial_solution'],
      reason: 'Initial event registration triggers full ShakeMap and Impact pipeline.',
    };
  }

  const changedFields: string[] = [];
  const dMag = Math.abs(next.magnitude - prev.magnitude);
  const dLocKm = haversineKm(prev.latitude, prev.longitude, next.latitude, next.longitude);
  const dDepth = Math.abs(next.depthKm - prev.depthKm);

  if (dMag >= 0.05) changedFields.push('magnitude');
  if (dLocKm >= 0.5) changedFields.push('location');
  if (dDepth >= 0.5) changedFields.push('depth_km');
  if (next.primaryAgency !== prev.primaryAgency) changedFields.push('primary_agency');
  if (next.regionEn !== prev.regionEn) changedFields.push('region');

  if (dMag >= 0.15 || dLocKm >= 5.0 || dDepth >= 5.0) {
    return {
      decision: 'recompute_all',
      changedFields,
      reason: `Effective physical delta (ΔM=${dMag.toFixed(2)}, Δloc=${dLocKm.toFixed(1)}km, Δz=${dDepth.toFixed(1)}km) triggers ShakeMap + Impact recomputation.`,
    };
  }

  return {
    decision: 'metadata_only',
    changedFields: changedFields.length > 0 ? changedFields : ['source_record_added'],
    reason: 'Minor concordant update recorded without re-running spatial ground-motion models.',
  };
}

export function evaluateRevisionGuard(
  currentLatestRevision: number,
  finishingJobRevision: number
): { allowPromoteLatest: boolean; archiveOnly: boolean; reason: string } {
  if (finishingJobRevision < currentLatestRevision) {
    return {
      allowPromoteLatest: false,
      archiveOnly: true,
      reason: `Revision Guard blocked stale R${finishingJobRevision} from overwriting active R${currentLatestRevision}; archived historically.`,
    };
  }
  return {
    allowPromoteLatest: true,
    archiveOnly: false,
    reason: `Revision R${finishingJobRevision} matches active revision R${currentLatestRevision}; eligible for latest release promotion.`,
  };
}

export function allocatePermanentEventId(
  year: number,
  nextEventSeq: Record<string, number>
): { eventId: string; updatedSeq: Record<string, number> } {
  const key = String(year);
  const seq = (nextEventSeq[key] ?? 0) + 1;
  return {
    eventId: `EQ-${key}-${String(seq).padStart(6, '0')}`,
    updatedSeq: {
      ...nextEventSeq,
      [key]: seq,
    },
  };
}

export function resolveSourceRecordUrl(
  record: Pick<SourceRecord, 'agency' | 'externalEventId' | 'sourceUrl'>
): string | null {
  if (record.sourceUrl && /^https?:\/\//i.test(record.sourceUrl)) {
    return record.sourceUrl;
  }
  const ext = (record.externalEventId ?? '').trim();
  if (!ext || /-seed-/i.test(ext)) return null;
  if (record.agency === 'USGS' && /^[a-z]{2}[a-z0-9]{4,}$/i.test(ext)) {
    return `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(ext)}`;
  }
  if (record.agency === 'EMSC' && /^\d{8}_\d+$/i.test(ext)) {
    return `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(ext)}`;
  }
  if (record.agency === 'GFZ' && /^gfz\d{4}[a-z0-9]+$/i.test(ext)) {
    return `https://geofon.gfz-potsdam.de/eqinfo/event.php?id=${encodeURIComponent(ext)}`;
  }
  if (record.agency === 'ISC' && /^\d{6,}$/.test(ext)) {
    return `https://www.isc.ac.uk/cgi-bin/web-db-run?event_id=${encodeURIComponent(ext)}&request=COMPREHENSIVE`;
  }
  if (record.agency === 'RESIF' && /^fr\d{4}[a-z0-9]+$/i.test(ext)) {
    return `https://www.franceseisme.fr/en/${encodeURIComponent(ext)}`;
  }
  if (record.agency === 'GA' && /^(?:smi:local\/)?ga\d{4}[a-z0-9]+$/i.test(ext)) {
    const shortId = ext.replace(/^smi:local\//i, '');
    return `https://earthquakes.ga.gov.au/event/${encodeURIComponent(shortId)}`;
  }
  return null;
}

export function normalizeSearchDigits(input: string): string {
  return input
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[٫،]/g, '.');
}

export function matchesHistoricalQuery(
  rawQuery: string,
  magnitude: number | null | undefined,
  textFields: Array<string | number | undefined | null>
): boolean {
  const trimmed = normalizeSearchDigits(rawQuery).trim().toLowerCase();
  if (!trimmed) return true;

  if (typeof magnitude === 'number' && Number.isFinite(magnitude)) {
    // Threshold forms: ">=7", "> 6.5", "7.0+", "m6.5+", "mw>=7"
    const thresholdMatch = trimmed.match(/^(?:(?:mw|mww|mb|ml|m)\s*)?(>=|>)\s*(\d+(?:\.\d+)?)$/)
      ?? trimmed.match(/^(?:(?:mw|mww|mb|ml|m)\s*)?(\d+(?:\.\d+)?)\s*\+$/);
    if (thresholdMatch) {
      const op = thresholdMatch[1] === '>' || thresholdMatch[1] === '>=' ? thresholdMatch[1] : '>=';
      const numStr = thresholdMatch[1] === '>' || thresholdMatch[1] === '>=' ? thresholdMatch[2] : thresholdMatch[1];
      const target = Number(numStr);
      if (Number.isFinite(target) && target > 0 && target <= 9.5) {
        return op === '>' ? magnitude > target : magnitude >= target;
      }
    }

    // Direct magnitude forms: "7.4", "m 7.4", "m7.4", "mw 7.4", "M6", "7"
    const magMatch = trimmed.match(/^(?:(?:mw|mww|mb|ml|m)\s*)?(\d(?:\.\d{1,2})?)$/);
    if (magMatch) {
      const magToken = magMatch[1];
      const magFixed = magnitude.toFixed(1);
      if (magToken.includes('.')) {
        if (magFixed === Number(magToken).toFixed(1) || magFixed.startsWith(magToken)) {
          return true;
        }
      } else {
        if (Math.floor(magnitude) === Number(magToken)) {
          return true;
        }
      }
    }
  }

  const hay = normalizeSearchDigits(
    [
      ...textFields.filter((f) => f !== undefined && f !== null).map(String),
      typeof magnitude === 'number' && Number.isFinite(magnitude)
        ? `m${magnitude.toFixed(1)} m ${magnitude.toFixed(1)} mw ${magnitude.toFixed(1)}`
        : '',
    ].join(' ')
  ).toLowerCase();

  return hay.includes(trimmed);
}

/**
 * Computes the FDSN backfill `starttime` ISO timestamp from a persisted agency watermark
 * using a 15-minute overlap buffer (for agency revisions) capped at a 30-day lookback window.
 */
export function computeBackfillStartIso(
  lastSuccessfulSyncUtc: string | null | undefined,
  nowMs = Date.now(),
  overlapMinutes = 15,
  maxLookbackDays = 30
): string | null {
  if (!lastSuccessfulSyncUtc) return null;
  const watermarkMs = Date.parse(lastSuccessfulSyncUtc);
  if (Number.isNaN(watermarkMs)) return null;
  const minWindowMs = nowMs - maxLookbackDays * 86_400_000;
  const startMs = Math.min(nowMs - 60_000, Math.max(minWindowMs, watermarkMs - overlapMinutes * 60_000));
  return new Date(startMs).toISOString();
}

/**
 * Exponential backoff delay (ms) for alert delivery outbox retries: 30s, 60s, 120s, 240s, capped at 600s.
 */
export function computeRetryBackoffMs(attemptCount: number): number {
  const safeAttempt = Math.max(1, Math.floor(attemptCount));
  return Math.min(600_000, 30_000 * Math.pow(2, safeAttempt - 1));
}

/**
 * Parses an FDSN Event Web Service JSON/GeoJSON HTTP response safely.
 * Per FDSN specification (nodata=204), HTTP 204 No Content or an empty body
 * indicates zero matching events for the query window and returns `null`.
 */
export async function parseFdsnJsonResponse<T>(
  res: Pick<Response, 'ok' | 'status' | 'text'>,
  agencyLabel: string
): Promise<T | null> {
  if (res.status === 204 || res.status === 205) {
    return null;
  }
  if (!res.ok) {
    throw new Error(`${agencyLabel} HTTP ${res.status}`);
  }
  const rawText = await res.text();
  if (!rawText || rawText.trim() === '') {
    return null;
  }
  try {
    return JSON.parse(rawText) as T;
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'invalid JSON payload';
    throw new Error(`${agencyLabel} invalid JSON response: ${detail}`);
  }
}
