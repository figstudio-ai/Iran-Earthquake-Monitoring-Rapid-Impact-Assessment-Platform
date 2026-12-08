import test from 'node:test';
import assert from 'node:assert/strict';
import {
  allocatePermanentEventId,
  computeBackfillStartIso,
  computeChecksum,
  computeRetryBackoffMs,
  derivePreferredSolution,
  evaluateProcessingPolicy,
  evaluateRevisionGuard,
  findAssociatedEvent,
  matchesHistoricalQuery,
  parseFdsnJsonResponse,
  resolveSourceRecordUrl,
} from './eventEngine';
import {
  computeClientRetryDelaySec,
  enqueueOfflineMutation,
  flushOfflineMutations,
  loadQueuedMutations,
} from './offlineCache';
import { HISTORICAL_SCENARIOS } from './iranData';
import {
  computeImpactAssessmentProduct,
  computeShakeMapProduct,
  evaluateAlertSubscriptions,
} from './scientificEngine';
import {
  buildUsgsDetailEndpointUrls,
  extractUsgsDetailTelemetry,
  parseUsgsGeoJsonDetail,
  splitUsgsCommaList,
  validateUsgsDetailUrl,
} from './usgsDetail';
import {
  BUILTIN_FDSN_ADAPTORS,
  buildFdsnQueryUrl,
  parseFdsnTextCatalog,
  validateFdsnEndpointUrl,
} from './fdsnAdaptors';
import {
  compareSortValues,
  filterAndSortRecords,
  matchesColumnQuery,
  type TableColumnDef,
} from './tableUtils';
import type {
  AlertSubscription,
  EarthquakeEvent,
  PublicationRelease,
  SourceRecord,
} from './types';

function makeSource(overrides: Partial<SourceRecord> = {}): SourceRecord {
  return {
    sourceRecordId: 'SRC-1',
    agency: 'EMSC',
    externalEventId: 'EMSC-TEST-1',
    receivedAtUtc: '2026-04-01T10:03:00Z',
    originTimeUtc: '2026-04-01T10:00:00Z',
    latitude: 34.48,
    longitude: 45.88,
    depthKm: 12.0,
    magnitude: 6.2,
    magnitudeType: 'Mw',
    regionEn: 'Kermanshah, Iran',
    regionFa: 'کرمانشاه، ایران',
    stationCount: 65,
    azimuthalGap: 35,
    payloadChecksum: 'abc123',
    ...overrides,
  };
}

test('allocatePermanentEventId increments sequential EQ-YYYY-NNNNNN identifiers', () => {
  const first = allocatePermanentEventId(2026, {});
  assert.equal(first.eventId, 'EQ-2026-000001');
  const second = allocatePermanentEventId(2026, first.updatedSeq);
  assert.equal(second.eventId, 'EQ-2026-000002');
});

test('derivePreferredSolution ranks higher-authority Mw/Mww records with more stations first', () => {
  const emsc = makeSource({ agency: 'EMSC', magnitude: 6.1, magnitudeType: 'mb', stationCount: 40 });
  const usgs = makeSource({
    sourceRecordId: 'SRC-2',
    agency: 'USGS',
    externalEventId: 'us123',
    magnitude: 6.4,
    magnitudeType: 'Mww',
    stationCount: 180,
  });
  const preferred = derivePreferredSolution([emsc, usgs]);
  assert.equal(preferred.primaryAgency, 'USGS');
  assert.equal(preferred.magnitude, 6.4);
  assert.equal(preferred.provinceEn, 'Kermanshah');
});

test('findAssociatedEvent matches concurrent agency reports within spatio-temporal window', () => {
  const rec1 = makeSource();
  const preferred = derivePreferredSolution([rec1]);
  const event: EarthquakeEvent = {
    eventId: 'EQ-2026-000001',
    createdAtUtc: rec1.receivedAtUtc,
    updatedAtUtc: rec1.receivedAtUtc,
    latestRevision: 1,
    latestReleaseId: 'REL-1',
    status: 'preliminary',
    isReplay: false,
    preferred,
    sourceRecords: [rec1],
    revisions: [],
    shakeMaps: [],
    impacts: [],
    releases: [],
  };

  const nearUsgs = makeSource({
    sourceRecordId: 'SRC-2',
    agency: 'USGS',
    externalEventId: 'us999',
    originTimeUtc: '2026-04-01T10:00:18Z',
    latitude: 34.55,
    longitude: 45.92,
    magnitude: 6.4,
  });
  const matched = findAssociatedEvent([event], nearUsgs, false);
  assert.equal(matched?.eventId, 'EQ-2026-000001');

  const farEvent = makeSource({
    sourceRecordId: 'SRC-3',
    agency: 'USGS',
    externalEventId: 'us888',
    originTimeUtc: '2026-04-01T10:00:00Z',
    latitude: 29.1,
    longitude: 58.3,
    magnitude: 5.1,
  });
  assert.equal(findAssociatedEvent([event], farEvent, false), null);
});

test('evaluateProcessingPolicy triggers recompute only on effective physical change or retraction', () => {
  const prev = derivePreferredSolution([makeSource({ magnitude: 5.4, depthKm: 12 })]);
  const minor = derivePreferredSolution([makeSource({ magnitude: 5.45, depthKm: 13 })]);
  const policyMinor = evaluateProcessingPolicy(prev, minor, 'validated');
  assert.equal(policyMinor.decision, 'metadata_only');

  const major = derivePreferredSolution([makeSource({ magnitude: 5.9, depthKm: 12 })]);
  const policyMajor = evaluateProcessingPolicy(prev, major, 'validated');
  assert.equal(policyMajor.decision, 'recompute_all');

  const retracted = evaluateProcessingPolicy(prev, prev, 'retracted');
  assert.equal(retracted.decision, 'retract');
});

test('evaluateRevisionGuard prevents stale R1 jobs from overwriting active R2 release', () => {
  const lateR1 = evaluateRevisionGuard(2, 1);
  assert.equal(lateR1.allowPromoteLatest, false);
  assert.equal(lateR1.archiveOnly, true);

  const currentR2 = evaluateRevisionGuard(2, 2);
  assert.equal(currentR2.allowPromoteLatest, true);
  assert.equal(currentR2.archiveOnly, false);
});

test('ShakeMap and Rapid Impact engines produce valid calibrated outputs with non-negative states', () => {
  const majorPreferred = derivePreferredSolution([
    makeSource({
      latitude: 29.05,
      longitude: 58.34,
      depthKm: 6.0,
      magnitude: 6.6,
      magnitudeType: 'Mw',
      originTimeUtc: '2003-12-26T01:56:52Z',
    }),
  ]);
  const sm = computeShakeMapProduct({ eventId: 'EQ-2003-000001', preferred: majorPreferred }, 1, 177);
  assert.equal(sm.cells.length, 169);
  assert.equal(sm.qcPassed, true);
  assert.ok(sm.maxMmi >= 7.5, `Expected Bam max MMI >= 7.5, got ${sm.maxMmi}`);
  assert.ok(sm.maxPgaG >= 0.2, `Expected Bam max PGA >= 0.2g, got ${sm.maxPgaG}`);

  const weightSum = sm.gmpeWeights.reduce((acc, w) => acc + w.weight, 0);
  assert.ok(Math.abs(weightSum - 1) < 1e-6);

  const impact = computeImpactAssessmentProduct({ eventId: 'EQ-2003-000001', preferred: majorPreferred }, 1, sm);
  assert.ok(impact.exposedPopViPlus > 50000);
  assert.ok(impact.directLossMillionUsd > 50);
  assert.ok(impact.expectedFatalitiesExact > 10);
  assert.ok(impact.damage.ds0None >= 0 && impact.damage.ds4Complete >= 0);
  assert.equal(impact.isNighttimeLocal, true); // 01:56 UTC = 05:26 IRST
  assert.ok(impact.alertTier === 'orange' || impact.alertTier === 'red');

  // Calibrated moderate shallow M4.7 Khoy event should remain Green-tier with bounded low loss
  const modPreferred = derivePreferredSolution([
    makeSource({
      sourceRecordId: 'SRC-KHOY-MOD',
      latitude: 38.55,
      longitude: 44.96,
      depthKm: 10.0,
      magnitude: 4.7,
      magnitudeType: 'Mw',
      originTimeUtc: '2026-04-02T09:15:00Z',
    }),
  ]);
  const modSm = computeShakeMapProduct({ eventId: 'EQ-2026-000099', preferred: modPreferred }, 1);
  const modImpact = computeImpactAssessmentProduct({ eventId: 'EQ-2026-000099', preferred: modPreferred }, 1, modSm);
  assert.equal(modImpact.alertTier, 'green', `Expected M4.7 Khoy alertTier green, got ${modImpact.alertTier} (loss=${modImpact.directLossMillionUsd})`);
  assert.ok(modImpact.directLossMillionUsd < 10, `Expected M4.7 Khoy loss < $10M, got ${modImpact.directLossMillionUsd}`);
});

test('evaluateAlertSubscriptions enforces province, magnitude, tier, and idempotency', () => {
  const preferred = derivePreferredSolution([makeSource({ magnitude: 6.4 })]);
  const sm = computeShakeMapProduct({ eventId: 'EQ-2026-000001', preferred }, 1);
  const impact = computeImpactAssessmentProduct({ eventId: 'EQ-2026-000001', preferred }, 1, sm);
  const event: EarthquakeEvent = {
    eventId: 'EQ-2026-000001',
    createdAtUtc: '2026-04-01T10:03:00Z',
    updatedAtUtc: '2026-04-01T10:03:00Z',
    latestRevision: 1,
    latestReleaseId: 'REL-EQ-2026-000001-R1',
    status: 'validated',
    isReplay: false,
    preferred,
    sourceRecords: [],
    revisions: [],
    shakeMaps: [sm],
    impacts: [impact],
    releases: [],
  };
  const release: PublicationRelease = {
    releaseId: 'REL-EQ-2026-000001-R1',
    eventId: event.eventId,
    revisionNumber: 1,
    createdAtUtc: '2026-04-01T10:04:00Z',
    isLatest: true,
    isHistoricalArchive: false,
    conditioningMode: 'model_based',
    shakeMapProductId: sm.productId,
    impactProductId: impact.productId,
    alertTier: impact.alertTier,
    manifestChecksum: computeChecksum('rel1'),
    releaseNoteEn: 'Initial release',
    releaseNoteFa: 'انتشار اولیه',
  };
  const subs: AlertSubscription[] = [
    {
      id: 'sub-1',
      nameEn: 'Kermanshah Desk',
      nameFa: 'میز کرمانشاه',
      provinceEn: 'Kermanshah',
      minMagnitude: 5.0,
      minAlertTier: 'green',
      channel: 'webhook',
      targetAddress: 'https://example.ir/hook',
      active: true,
      createdAtUtc: '2026-01-01T00:00:00Z',
    },
    {
      id: 'sub-2',
      nameEn: 'Tehran Only',
      nameFa: 'فقط تهران',
      provinceEn: 'Tehran',
      minMagnitude: 4.0,
      minAlertTier: 'green',
      channel: 'email',
      targetAddress: 't@example.ir',
      active: true,
      createdAtUtc: '2026-01-01T00:00:00Z',
    },
  ];

  const firstDeliveries = evaluateAlertSubscriptions(release, event, impact, subs, []);
  assert.equal(firstDeliveries.length, 1);
  assert.equal(firstDeliveries[0].subscriptionId, 'sub-1');

  // Re-evaluating against existing logs must return 0 duplicate deliveries
  const secondDeliveries = evaluateAlertSubscriptions(release, event, impact, subs, firstDeliveries);
  assert.equal(secondDeliveries.length, 0);
});

test('HISTORICAL_SCENARIOS covers 1909-2024 Iranian historical earthquakes with valid ShakeMap outputs', () => {
  assert.ok(
    HISTORICAL_SCENARIOS.length >= 40,
    `Expected at least 40 Iran historical earthquakes, got ${HISTORICAL_SCENARIOS.length}`
  );
  const years = HISTORICAL_SCENARIOS.map((s) => s.yearGregorian);
  assert.ok(Math.min(...years) <= 1909, 'Catalog should start by 1909 Silakhor');
  assert.ok(Math.max(...years) >= 2024, 'Catalog should extend to 2024');

  for (const s of HISTORICAL_SCENARIOS) {
    assert.ok(s.latitude >= 24 && s.latitude <= 41, `Invalid lat for ${s.scenarioId}`);
    assert.ok(s.longitude >= 43 && s.longitude <= 64, `Invalid lon for ${s.scenarioId}`);
    assert.ok(s.sourceRecords.length >= 1, `Missing sourceRecords for ${s.scenarioId}`);
  }

  const tabas = HISTORICAL_SCENARIOS.find((s) => s.scenarioId === 'tabas_1978');
  assert.ok(tabas, '1978 Tabas earthquake must exist in historical catalog');
  const preferred = derivePreferredSolution(
    tabas.sourceRecords.map((r, i) => ({
      ...r,
      sourceRecordId: `SRC-HIST-${i}`,
      payloadChecksum: computeChecksum(r),
    }))
  );
  const sm = computeShakeMapProduct({ eventId: 'EQ-1978-000001', preferred }, 1, tabas.strikeDeg);
  const im = computeImpactAssessmentProduct({ eventId: 'EQ-1978-000001', preferred }, 1, sm);
  assert.ok(sm.maxMmi >= 8.0, `Expected Tabas max MMI >= 8.0, got ${sm.maxMmi}`);
  assert.equal(im.alertTier, 'red', `Expected Tabas alertTier red, got ${im.alertTier}`);
});

test('resolveSourceRecordUrl blocks synthetic seed IDs and resolves genuine USGS/EMSC/GFZ links', () => {
  assert.equal(
    resolveSourceRecordUrl({ agency: 'EMSC', externalEventId: 'EMSC-SEED-KERMANSHAH-01' }),
    null
  );
  assert.equal(
    resolveSourceRecordUrl({ agency: 'USGS', externalEventId: 'us6000ugds' }),
    'https://earthquake.usgs.gov/earthquakes/eventpage/us6000ugds'
  );
  assert.equal(
    resolveSourceRecordUrl({ agency: 'EMSC', externalEventId: '20261207_0000256' }),
    'https://www.seismicportal.eu/eventdetails.html?unid=20261207_0000256'
  );
  assert.equal(
    resolveSourceRecordUrl({ agency: 'GFZ', externalEventId: 'gfz2026abcd' }),
    'https://geofon.gfz-potsdam.de/eqinfo/event.php?id=gfz2026abcd'
  );
});

test('matchesHistoricalQuery filters historical records by region or magnitude in EN and FA digits', () => {
  const fields = ['Tabas', 'طبس', 'South Khorasan', '1978'];
  assert.equal(matchesHistoricalQuery('tabas', 7.4, fields), true);
  assert.equal(matchesHistoricalQuery('7.4', 7.4, fields), true);
  assert.equal(matchesHistoricalQuery('M 7.4', 7.4, fields), true);
  assert.equal(matchesHistoricalQuery('۷٫۴', 7.4, fields), true);
  assert.equal(matchesHistoricalQuery('>=7.0', 7.4, fields), true);
  assert.equal(matchesHistoricalQuery('7.5+', 7.4, fields), false);
  assert.equal(matchesHistoricalQuery('6.6', 7.4, fields), false);
});

import { IRAN_PROVINCE_BOUNDARIES, WORLD_LAND_DATA } from './iranGeoData';
import {
  decodeWorldLandMerc,
  findProvinceAndZone,
  geoLL,
  gridXY,
  inverseMerc,
  merc,
} from './geoProjection';
import { buildKmGridModel, cellAtKm, computeMmiContours } from './kmGridEngine';

test('IRAN_PROVINCE_BOUNDARIES contains all 31 provinces with 4 partitioned response zones each (124 total)', () => {
  assert.equal(IRAN_PROVINCE_BOUNDARIES.length, 31);
  let totalZones = 0;
  for (const prov of IRAN_PROVINCE_BOUNDARIES) {
    assert.equal(prov.services.length, 4, `Province ${prov.key} must have 4 response zones`);
    assert.ok(prov.rings.length >= 1, `Province ${prov.key} must have boundary polygons`);
    assert.ok(
      prov.services.every((s) => s.area > 0),
      `Province ${prov.key} zone areas must be positive`
    );
    totalZones += prov.services.length;
  }
  assert.equal(totalZones, 124);
});

test('Lambert Equal Area (1 km grid) and Web Mercator projections round-trip accurately', () => {
  const tehranLon = 51.389;
  const tehranLat = 35.689;
  const [gx, gy] = gridXY(tehranLon, tehranLat);
  const [lon1, lat1] = geoLL(gx, gy);
  assert.ok(Math.abs(lon1 - tehranLon) < 1e-4);
  assert.ok(Math.abs(lat1 - tehranLat) < 1e-4);

  const [mx, my] = merc(tehranLon, tehranLat);
  const [lon2, lat2] = inverseMerc(mx, my);
  assert.ok(Math.abs(lon2 - tehranLon) < 1e-4);
  assert.ok(Math.abs(lat2 - tehranLat) < 1e-4);

  const zone = findProvinceAndZone(tehranLon, tehranLat, IRAN_PROVINCE_BOUNDARIES);
  assert.ok(zone, 'Tehran coordinates should resolve inside an Iranian province');
  assert.equal(zone.provinceKey, 'Tehran');
  assert.ok(zone.zoneNumber >= 1 && zone.zoneNumber <= 4);
});

test('WORLD_LAND_DATA decodes Natural Earth 1:10m land polygons into valid Web Mercator rings', () => {
  const shapes = decodeWorldLandMerc(WORLD_LAND_DATA);
  assert.ok(shapes.length > 100, `Expected > 100 Natural Earth land shapes, got ${shapes.length}`);
  for (const shape of shapes.slice(0, 25)) {
    assert.ok(shape.rings.length >= 1);
    assert.ok(shape.rings[0].length >= 3);
    assert.ok(shape.bounds.every(Number.isFinite));
  }
});

test('1 km grid engine builds ShakeMap-aligned cells, inspects epicenter cell, and generates MMI contours', () => {
  const preferred = derivePreferredSolution([
    makeSource({
      sourceRecordId: 'SRC-BAM-1KM',
      latitude: 29.05,
      longitude: 58.34,
      depthKm: 6.0,
      magnitude: 6.6,
      magnitudeType: 'Mw',
      originTimeUtc: '2003-12-26T01:56:52Z',
    }),
  ]);
  const sm = computeShakeMapProduct({ eventId: 'EQ-2003-000001', preferred }, 1, 177);
  const model = buildKmGridModel(
    {
      eventId: 'EQ-2003-000001',
      latitude: preferred.latitude,
      longitude: preferred.longitude,
      magnitude: preferred.magnitude,
      depthKm: preferred.depthKm,
    },
    sm,
    IRAN_PROVINCE_BOUNDARIES
  );

  assert.equal(model.centers.length, 124);
  const epiCell = cellAtKm(model, model.ex, model.ey);
  assert.ok(epiCell, 'Epicenter 1 km cell should be inspectable');
  assert.ok(epiCell.mmi >= 7.5, `Expected Bam epicenter 1 km MMI >= 7.5, got ${epiCell.mmi}`);
  assert.ok(epiCell.pgaG >= 0.2, `Expected Bam epicenter 1 km PGA >= 0.2g, got ${epiCell.pgaG}`);
  assert.ok(epiCell.vs30 >= 220 && epiCell.vs30 <= 760);
  assert.equal(epiCell.center?.provinceKey, 'Kerman');
  assert.ok(epiCell.center && epiCell.center.number >= 1 && epiCell.center.number <= 4);

  const contours = computeMmiContours(model, 4);
  assert.ok(contours.length >= 2, 'Expected multiple MMI contour bands around M6.6 Bam');
  assert.ok(contours.some((c) => c.level >= 7), 'Expected MMI VII+ contour band');
});

test('computeBackfillStartIso applies 15-minute overlap buffer and 30-day lookback cap', () => {
  const nowMs = Date.parse('2026-12-08T12:00:00.000Z');
  assert.equal(computeBackfillStartIso(null, nowMs), null);
  assert.equal(computeBackfillStartIso('invalid', nowMs), null);

  // 2 hours offline -> starts 15 min before watermark
  const twoHoursAgo = '2026-12-08T10:00:00.000Z';
  assert.equal(computeBackfillStartIso(twoHoursAgo, nowMs), '2026-12-08T09:45:00.000Z');

  // 45 days offline -> capped at 30 days ago
  const fortyFiveDaysAgo = new Date(nowMs - 45 * 86_400_000).toISOString();
  const capped = computeBackfillStartIso(fortyFiveDaysAgo, nowMs);
  assert.equal(capped, new Date(nowMs - 30 * 86_400_000).toISOString());
});

test('server outbox and client sync exponential backoff scale and cap properly', () => {
  assert.equal(computeRetryBackoffMs(1), 30_000);
  assert.equal(computeRetryBackoffMs(2), 60_000);
  assert.equal(computeRetryBackoffMs(3), 120_000);
  assert.equal(computeRetryBackoffMs(10), 600_000);

  assert.equal(computeClientRetryDelaySec(0), 60);
  assert.equal(computeClientRetryDelaySec(1), 15);
  assert.equal(computeClientRetryDelaySec(2), 30);
  assert.equal(computeClientRetryDelaySec(3), 60);
  assert.equal(computeClientRetryDelaySec(8), 120);
});

test('offline mutation queue stores actions and replays them FIFO upon reconnect', async () => {
  const mem = new Map<string, string>();
  const prevWindow = (globalThis as unknown as { window?: unknown }).window;
  (globalThis as unknown as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => mem.get(k) ?? null,
      setItem: (k: string, v: string) => mem.set(k, v),
      removeItem: (k: string) => mem.delete(k),
    },
  };

  try {
    enqueueOfflineMutation({
      kind: 'create_subscription',
      url: '/api/v1/alerts/subscriptions',
      method: 'POST',
      body: { nameEn: 'Rule 1' },
      summaryLabel: 'Rule 1',
    });
    enqueueOfflineMutation({
      kind: 'review_event',
      url: '/internal/v1/events/EQ-2026-000001/review',
      method: 'POST',
      body: { status: 'reviewed' },
      summaryLabel: 'Review EQ-2026-000001',
    });
    assert.equal(loadQueuedMutations().length, 2);

    // First call succeeds, second throws network error -> only second remains queued
    let callCount = 0;
    const partialFetch = (async () => {
      callCount += 1;
      if (callCount === 1) {
        return new Response(JSON.stringify({ ok: true }), { status: 201 });
      }
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;

    const firstFlush = await flushOfflineMutations(partialFetch);
    assert.equal(firstFlush.appliedCount, 1);
    assert.equal(firstFlush.remainingQueue.length, 1);
    assert.equal(firstFlush.remainingQueue[0].kind, 'review_event');

    // Reconnect succeeds -> queue drains completely
    const secondFlush = await flushOfflineMutations((async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })) as typeof fetch);
    assert.equal(secondFlush.appliedCount, 1);
    assert.equal(secondFlush.remainingQueue.length, 0);
    assert.equal(loadQueuedMutations().length, 0);
  } finally {
    (globalThis as unknown as { window?: unknown }).window = prevWindow;
  }
});

test('parseUsgsGeoJsonDetail parses geojson_detail.php Feature, products, preferredWeight order, and telemetry', () => {
  const sampleFixture = {
    type: 'Feature',
    id: 'us7000iran1',
    geometry: {
      type: 'Point',
      coordinates: [45.88, 34.48, 14.2],
    },
    properties: {
      mag: 6.3,
      place: '22 km NNE of Sarpol-e Zahab, Iran',
      time: 1700000000000,
      updated: 1700003600000,
      tz: null,
      url: 'https://earthquake.usgs.gov/earthquakes/eventpage/us7000iran1',
      detail: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/us7000iran1.geojson',
      felt: 412,
      cdi: 7.4,
      mmi: 7.8,
      alert: 'orange',
      status: 'reviewed',
      tsunami: 0,
      sig: 890,
      net: 'us',
      code: '7000iran1',
      ids: ',us7000iran1,iscgem999,',
      sources: ',us,isc,',
      types: ',origin,shakemap,losspager,dyfi,',
      nst: 148,
      dmin: 0.42,
      rms: 0.68,
      gap: 28,
      magType: 'mww',
      type: 'earthquake',
      title: 'M 6.3 - 22 km NNE of Sarpol-e Zahab, Iran',
      products: {
        origin: [
          {
            id: 'urn:usgs-product:pt:origin:pt1',
            type: 'origin',
            code: 'pt1',
            source: 'pt',
            updateTime: 1700001000000,
            status: 'UPDATE',
            preferredWeight: 60,
            properties: { 'horizontal-error': '5.1', 'vertical-error': '3.2' },
            contents: {},
          },
          {
            id: 'urn:usgs-product:us:origin:us7000iran1',
            type: 'origin',
            code: 'us7000iran1',
            source: 'us',
            updateTime: 1700003500000,
            status: 'UPDATE',
            preferredWeight: 180,
            properties: {
              'horizontal-error': '2.4',
              'vertical-error': '1.8',
              'num-phases-used': '162',
              'review-status': 'reviewed',
            },
            contents: {
              'quakeml.xml': {
                contentType: 'application/xml',
                lastModified: 1700003500000,
                length: 48200,
                url: 'https://earthquake.usgs.gov/archive/product/origin/us7000iran1/us/1700003500000/quakeml.xml',
              },
            },
          },
        ],
        shakemap: [
          {
            id: 'urn:usgs-product:us:shakemap:us7000iran1',
            type: 'shakemap',
            code: 'us7000iran1',
            source: 'us',
            updateTime: 1700003600000,
            status: 'UPDATE',
            preferredWeight: 200,
            properties: {
              maxmmi: '7.8',
              maxpga: '34.5',
              maxpgv: '41.2',
            },
            contents: {
              'download/grid.xml': {
                contentType: 'application/xml',
                lastModified: 1700003600000,
                length: 120400,
                url: 'https://earthquake.usgs.gov/archive/product/shakemap/us7000iran1/us/1700003600000/download/grid.xml',
              },
              'download/cont_mmi.json': {
                contentType: 'application/json',
                lastModified: 1700003600000,
                length: 15200,
                url: 'https://earthquake.usgs.gov/archive/product/shakemap/us7000iran1/us/1700003600000/download/cont_mmi.json',
              },
            },
          },
        ],
        losspager: [
          {
            id: 'urn:usgs-product:us:losspager:us7000iran1',
            type: 'losspager',
            code: 'us7000iran1',
            source: 'us',
            updateTime: 1700003600000,
            status: 'UPDATE',
            preferredWeight: 190,
            properties: {
              alertlevel: 'orange',
              maxmmi: '8',
            },
            contents: {},
          },
        ],
      },
    },
  };

  const detail = parseUsgsGeoJsonDetail(sampleFixture, '2026-12-08T00:00:00.000Z');
  assert.equal(detail.id, 'us7000iran1');
  assert.equal(detail.geometry.longitude, 45.88);
  assert.equal(detail.geometry.latitude, 34.48);
  assert.equal(detail.geometry.depthKm, 14.2);
  assert.deepEqual(detail.properties.idsList, ['us7000iran1', 'iscgem999']);
  assert.deepEqual(detail.properties.sourcesList, ['us', 'isc']);
  assert.deepEqual(detail.properties.typesList, ['origin', 'shakemap', 'losspager', 'dyfi']);
  assert.equal(detail.properties.alert, 'orange');
  assert.equal(detail.properties.felt, 412);
  assert.equal(detail.properties.dmin, 0.42);
  assert.equal(detail.properties.rms, 0.68);

  // Higher preferredWeight product sorted first
  assert.equal(detail.products.origin[0].source, 'us');
  assert.equal(detail.products.origin[0].preferredWeight, 180);
  // JSON files prioritized before XML inside contents
  assert.equal(detail.products.shakemap[0].contents[0].path, 'download/cont_mmi.json');

  const telemetry = extractUsgsDetailTelemetry(detail);
  assert.equal(telemetry.horizontalErrorKm, 2.4);
  assert.equal(telemetry.verticalErrorKm, 1.8);
  assert.equal(telemetry.numPhasesUsed, 162);
  assert.equal(telemetry.shakeMapMaxMmi, 7.8);
  assert.equal(telemetry.shakeMapMaxPgaPctG, 34.5);
  assert.equal(telemetry.pagerAlertLevel, 'orange');

  // SSRF / URL safety checks
  assert.equal(validateUsgsDetailUrl('http://evil.example.com/detail.json'), null);
  assert.equal(validateUsgsDetailUrl('https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/us7000iran1.geojson') !== null, true);
  assert.deepEqual(splitUsgsCommaList(',us,isc,'), ['us', 'isc']);
  assert.equal(buildUsgsDetailEndpointUrls('../bad').length, 0);
  assert.equal(buildUsgsDetailEndpointUrls('us7000iran1').length, 2);
});

test('tableUtils filters and sorts records across columns with EN/FA numerals and numeric operators', () => {
  interface SampleRow {
    id: string;
    province: string;
    magnitude: number;
    depthKm: number | null;
  }

  const rows: SampleRow[] = [
    { id: 'EQ-2', province: 'Tehran', magnitude: 5.4, depthKm: 12 },
    { id: 'EQ-10', province: 'Kerman', magnitude: 6.6, depthKm: 6 },
    { id: 'EQ-1', province: 'Kerman', magnitude: 6.1, depthKm: 18 },
    { id: 'EQ-3', province: 'Fars', magnitude: 4.9, depthKm: null },
  ];

  const columns: TableColumnDef<SampleRow>[] = [
    {
      key: 'id',
      sortValue: (r) => r.id,
      searchValue: (r) => r.id,
    },
    {
      key: 'province',
      sortValue: (r) => r.province,
      searchValue: (r) => r.province,
    },
    {
      key: 'magnitude',
      sortValue: (r) => r.magnitude,
      searchValue: (r) => String(r.magnitude),
      numericSearchValue: (r) => r.magnitude,
    },
    {
      key: 'depthKm',
      sortValue: (r) => r.depthKm,
      searchValue: (r) => (r.depthKm === null ? '' : String(r.depthKm)),
      numericSearchValue: (r) => r.depthKm,
    },
  ];

  assert.equal(matchesColumnQuery('6.6', '>=۶٫۰', 6.6), true);
  assert.equal(matchesColumnQuery('6.6', '5.5..6.5', 6.6), false);
  assert.equal(matchesColumnQuery('12', '10+', 12), true);
  assert.equal(matchesColumnQuery('Kerman', 'ker'), true);

  // Numeric sort puts missing (null) depthKm at the bottom regardless of asc/desc
  const sortedDepthAsc = filterAndSortRecords(rows, columns, {}, { columnKey: 'depthKm', direction: 'asc' });
  assert.deepEqual(
    sortedDepthAsc.map((r) => r.id),
    ['EQ-10', 'EQ-2', 'EQ-1', 'EQ-3']
  );

  // Multi-column filtering + natural string sort descending on ID
  const filteredAndSorted = filterAndSortRecords(
    rows,
    columns,
    { province: 'kerman', magnitude: '>=6.0' },
    { columnKey: 'id', direction: 'desc' }
  );
  assert.deepEqual(
    filteredAndSorted.map((r) => r.id),
    ['EQ-10', 'EQ-1']
  );

  // Natural sort comparison handles EQ-2 < EQ-10 properly
  assert.ok(compareSortValues('EQ-2', 'EQ-10', 'asc') < 0);
});

test('parseFdsnJsonResponse handles HTTP 204 No Content and empty bodies without throwing JSON errors', async () => {
  const noContentRes = new Response(null, { status: 204 });
  assert.equal(await parseFdsnJsonResponse(noContentRes, 'EMSC'), null);

  const empty200Res = new Response('   ', { status: 200 });
  assert.equal(await parseFdsnJsonResponse(empty200Res, 'EMSC'), null);

  const validRes = new Response(JSON.stringify({ features: [{ id: 'ev1' }] }), { status: 200 });
  const parsed = await parseFdsnJsonResponse<{ features: Array<{ id: string }> }>(validRes, 'EMSC');
  assert.equal(parsed?.features.length, 1);

  const errStatusRes = new Response('Bad Gateway', { status: 502 });
  await assert.rejects(() => parseFdsnJsonResponse(errStatusRes, 'EMSC'), /EMSC HTTP 502/);

  const badJsonRes = new Response('<html>Oops</html>', { status: 200 });
  await assert.rejects(() => parseFdsnJsonResponse(badJsonRes, 'EMSC'), /EMSC invalid JSON response/);
});

test('FDSN REST adaptors parse ISC/RESIF/GA text bulletins, validate HTTPS URLs, and resolve links', () => {
  assert.equal(BUILTIN_FDSN_ADAPTORS.length, 6);

  // Header-aware pipe-delimited text parsing (RESIF padded header + quarry blast exclusion + smi:local GA IDs)
  const sampleText = [
    '# EventID | Time | Latitude | Longitude | Depth/km | Author | Catalog | Contributor | ContributorID | MagnitudeType | Magnitude | MagnitudeAuthor | EventLocationName | EventType',
    'fr2026txyidf|2026-06-12T11:13:06.175Z|34.4800|45.8800|10.0|scautoloc|Namazu|EOST|EOST|Mw|5.2|scmag|Kermanshah, Iran|earthquake',
    'fr2026quarry|2026-06-12T12:00:00.000Z|35.1000|51.4000|0.0|scautoloc|Namazu|EOST|EOST|ML|2.9|scmag|Tehran Quarry|quarry blast',
  ].join('\n');

  const resifRecords = parseFdsnTextCatalog(sampleText, {
    agency: 'RESIF',
    endpointUrl: 'https://api.franceseisme.fr/fdsnws/event/1/query',
    receivedAtUtc: '2026-06-12T11:15:00.000Z',
  });
  assert.equal(resifRecords.length, 1);
  assert.equal(resifRecords[0].externalEventId, 'fr2026txyidf');
  assert.equal(resifRecords[0].magnitudeType, 'Mw');
  assert.equal(resifRecords[0].sourceUrl, 'https://www.franceseisme.fr/en/fr2026txyidf');

  assert.equal(
    resolveSourceRecordUrl({ agency: 'ISC', externalEventId: '646817086' }),
    'https://www.isc.ac.uk/cgi-bin/web-db-run?event_id=646817086&request=COMPREHENSIVE'
  );
  assert.equal(
    resolveSourceRecordUrl({ agency: 'GA', externalEventId: 'smi:local/ga2026ofsaev' }),
    'https://earthquakes.ga.gov.au/event/ga2026ofsaev'
  );

  // SSRF protection on custom FDSNWS REST URLs
  assert.equal(validateFdsnEndpointUrl('http://127.0.0.1/fdsnws/event/1/query'), null);
  assert.equal(validateFdsnEndpointUrl('https://192.168.1.50/fdsnws/event/1/query'), null);
  assert.equal(validateFdsnEndpointUrl('https://example.com/not-fdsn'), null);
  assert.equal(
    validateFdsnEndpointUrl('https://webservices.ingv.it/fdsnws/event/1/query/'),
    'https://webservices.ingv.it/fdsnws/event/1/query'
  );

  const builtUrl = buildFdsnQueryUrl(
    {
      endpointUrl: 'https://www.isc.ac.uk/fdsnws/event/1/query',
      format: 'text',
      minMagnitude: 3.0,
      bboxStyle: 'standard',
    },
    { sinceIso: '2026-12-08T00:00:00Z', limit: 25 }
  );
  assert.match(builtUrl, /format=text/);
  assert.match(builtUrl, /nodata=204/);
  assert.match(builtUrl, /minlatitude=24/);
  assert.match(builtUrl, /starttime=2026-12-08T00%3A00%3A00(&|$)/);
});

