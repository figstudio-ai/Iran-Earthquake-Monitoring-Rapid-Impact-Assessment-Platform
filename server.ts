import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { haversineKm } from './src/core/eventEngine.ts';
import { extractUsgsDetailTelemetry, isValidUsgsEventId } from './src/core/usgsDetail.ts';
import { ACTIVE_FAULT_TRACES, HISTORICAL_SCENARIOS, SEISMOTECTONIC_ZONES } from './src/core/iranData.ts';
import type {
  AlertTier,
  EventStatus,
  FdsnWireFormat,
  HistoricalFdsnRecord,
  SourceAgency,
} from './src/core/types.ts';
import { PlatformPersistence } from './src/server/store.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const persistence = new PlatformPersistence();

const VALID_ALERT_TIERS = new Set<AlertTier>(['green', 'yellow', 'orange', 'red']);
const VALID_STATUSES = new Set<EventStatus>(['preliminary', 'validated', 'reviewed', 'retracted']);
const VALID_FDSN_FORMATS = new Set<FdsnWireFormat>(['text', 'geojson', 'emsc_json']);

export function createApp() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Public API v1 — Events
  app.get('/api/v1/events', async (req, res) => {
    await persistence.ensureInitialLiveSync();
    const minMag = req.query.minMag ? Number(req.query.minMag) : 0;
    const maxDepth = req.query.maxDepth ? Number(req.query.maxDepth) : 500;
    const province = typeof req.query.province === 'string' ? req.query.province.trim() : 'ALL';
    const alertTier = typeof req.query.alertTier === 'string' ? req.query.alertTier.trim() : 'ALL';
    const stream = typeof req.query.stream === 'string' ? req.query.stream.trim() : 'all';
    const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
    const lat = req.query.lat ? Number(req.query.lat) : null;
    const lon = req.query.lon ? Number(req.query.lon) : null;
    const radiusKm = req.query.radiusKm ? Number(req.query.radiusKm) : null;

    const events = persistence.listEvents().filter((ev) => {
      if (Number.isFinite(minMag) && ev.preferred.magnitude < minMag) return false;
      if (Number.isFinite(maxDepth) && ev.preferred.depthKm > maxDepth) return false;
      if (province !== 'ALL' && ev.preferred.provinceEn !== province) return false;
      if (stream === 'live' && ev.isReplay) return false;
      if (stream === 'replay' && !ev.isReplay) return false;

      const latestRel = ev.releases.find((r) => r.releaseId === ev.latestReleaseId) ?? ev.releases[ev.releases.length - 1];
      if (alertTier !== 'ALL' && latestRel?.alertTier !== alertTier) return false;

      if (
        lat !== null &&
        lon !== null &&
        radiusKm !== null &&
        Number.isFinite(lat) &&
        Number.isFinite(lon) &&
        Number.isFinite(radiusKm)
      ) {
        const d = haversineKm(lat, lon, ev.preferred.latitude, ev.preferred.longitude);
        if (d > radiusKm) return false;
      }

      if (search) {
        const haystack = [
          ev.eventId,
          ev.preferred.regionEn,
          ev.preferred.regionFa,
          ev.preferred.provinceEn,
          ev.preferred.provinceFa,
          ev.preferred.primaryAgency,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(search)) return false;
      }
      return true;
    });

    const summaries = events.map((ev) => {
      const latestRel =
        ev.releases.find((r) => r.releaseId === ev.latestReleaseId) ??
        ev.releases[ev.releases.length - 1];
      const latestSm =
        ev.shakeMaps.find((s) => s.productId === latestRel?.shakeMapProductId) ??
        ev.shakeMaps[ev.shakeMaps.length - 1];
      const latestIm =
        ev.impacts.find((i) => i.productId === latestRel?.impactProductId) ??
        ev.impacts[ev.impacts.length - 1];

      return {
        eventId: ev.eventId,
        createdAtUtc: ev.createdAtUtc,
        updatedAtUtc: ev.updatedAtUtc,
        latestRevision: ev.latestRevision,
        latestReleaseId: ev.latestReleaseId,
        status: ev.status,
        isReplay: ev.isReplay,
        replayScenarioId: ev.replayScenarioId,
        preferred: ev.preferred,
        sourceCount: ev.sourceRecords.length,
        agencies: Array.from(new Set(ev.sourceRecords.map((s) => s.agency))),
        alertTier: latestRel?.alertTier ?? 'green',
        maxMmi: latestSm?.maxMmi ?? 0,
        maxPgaG: latestSm?.maxPgaG ?? 0,
        exposedPopViPlus: latestIm?.exposedPopViPlus ?? 0,
        directLossMillionUsd: latestIm?.directLossMillionUsd ?? 0,
        expectedFatalities: Math.round(latestIm?.expectedFatalitiesExact ?? 0),
      };
    });

    res.json({
      count: summaries.length,
      events: summaries,
    });
  });

  app.get('/api/v1/events/:id', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    return res.json(ev);
  });

  app.get('/api/v1/events/:id/sources', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    return res.json({ eventId: ev.eventId, sourceRecords: ev.sourceRecords });
  });

  app.get('/api/v1/events/:id/revisions', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    return res.json({ eventId: ev.eventId, revisions: ev.revisions, releases: ev.releases });
  });

  app.get('/api/v1/events/:id/products', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    return res.json({
      eventId: ev.eventId,
      latestReleaseId: ev.latestReleaseId,
      releases: ev.releases,
      shakeMaps: ev.shakeMaps.map(({ cells: _cells, ...meta }) => meta),
      impacts: ev.impacts,
    });
  });

  app.get('/api/v1/events/:id/summary', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    const releaseId = typeof req.query.releaseId === 'string' ? req.query.releaseId : ev.latestReleaseId;
    const rel = ev.releases.find((r) => r.releaseId === releaseId) ?? ev.releases[ev.releases.length - 1];
    const sm = ev.shakeMaps.find((s) => s.productId === rel?.shakeMapProductId);
    const im = ev.impacts.find((i) => i.productId === rel?.impactProductId);
    return res.json({
      eventId: ev.eventId,
      status: ev.status,
      preferred: ev.preferred,
      release: rel,
      shakeMapMeta: sm ? (({ cells: _c, ...meta }) => meta)(sm) : null,
      impact: im ?? null,
    });
  });

  app.get('/api/v1/events/:id/shakemaps', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    return res.json({ eventId: ev.eventId, shakeMaps: ev.shakeMaps });
  });

  app.get('/api/v1/events/:id/impacts', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    return res.json({ eventId: ev.eventId, impacts: ev.impacts });
  });

  app.get('/api/v1/events/:id/usgs-detail', async (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    try {
      const payload = await persistence.getOrFetchUsgsDetailForEvent(req.params.id, forceRefresh);
      if (!payload) {
        return res.status(404).json({
          error: 'No USGS ComCat source record associated with this event.',
        });
      }
      return res.json(payload);
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch USGS GeoJSON Detail feed',
      });
    }
  });

  app.get('/api/v1/usgs/detail/:externalEventId', async (req, res) => {
    const extId = String(req.params.externalEventId ?? '').trim();
    if (!isValidUsgsEventId(extId)) {
      return res.status(400).json({ error: 'Invalid USGS ComCat event identifier.' });
    }
    try {
      const detail = await persistence.fetchUsgsDetailByExternalId(extId);
      return res.json({
        externalEventId: extId,
        detail,
        telemetry: extractUsgsDetailTelemetry(detail),
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to fetch USGS GeoJSON Detail feed',
      });
    }
  });

  app.get('/api/v1/products/:pid', (req, res) => {
    for (const ev of persistence.listEvents()) {
      const sm = ev.shakeMaps.find((s) => s.productId === req.params.pid);
      if (sm) return res.json(sm);
      const im = ev.impacts.find((i) => i.productId === req.params.pid);
      if (im) return res.json(im);
    }
    return res.status(404).json({ error: 'Product not found' });
  });

  app.get('/api/v1/products/:pid/statistics', (req, res) => {
    for (const ev of persistence.listEvents()) {
      const sm = ev.shakeMaps.find((s) => s.productId === req.params.pid);
      if (sm) {
        return res.json({
          productId: sm.productId,
          eventId: sm.eventId,
          revisionNumber: sm.revisionNumber,
          maxMmi: sm.maxMmi,
          maxPgaG: sm.maxPgaG,
          maxPgvCms: sm.maxPgvCms,
          maxSa03G: sm.maxSa03G,
          maxSa10G: sm.maxSa10G,
          meanSigma: sm.meanSigma,
          cellCount: sm.cells.length,
          checksum: sm.checksum,
        });
      }
      const im = ev.impacts.find((i) => i.productId === req.params.pid);
      if (im) {
        return res.json({
          productId: im.productId,
          eventId: im.eventId,
          revisionNumber: im.revisionNumber,
          alertTier: im.alertTier,
          exposedPopViPlus: im.exposedPopViPlus,
          directLossMillionUsd: im.directLossMillionUsd,
          expectedFatalitiesExact: im.expectedFatalitiesExact,
          damage: im.damage,
          checksum: im.checksum,
        });
      }
    }
    return res.status(404).json({ error: 'Product not found' });
  });

  app.get('/api/v1/products/:pid/download', (req, res) => {
    for (const ev of persistence.listEvents()) {
      const sm = ev.shakeMaps.find((s) => s.productId === req.params.pid);
      if (sm) {
        const geojson = {
          type: 'FeatureCollection',
          metadata: {
            productId: sm.productId,
            eventId: sm.eventId,
            revisionNumber: sm.revisionNumber,
            conditioningMode: sm.conditioningMode,
            checksum: sm.checksum,
          },
          features: sm.cells.map((cell) => ({
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [cell.lon, cell.lat] },
            properties: {
              cellId: cell.cellId,
              mmi: cell.mmi,
              pgaG: cell.pgaG,
              pgvCms: cell.pgvCms,
              sa03G: cell.sa03G,
              sa10G: cell.sa10G,
              vs30: cell.vs30,
              sigmaTotal: cell.sigmaTotal,
              populationExposed: cell.populationExposed,
              ds34Buildings: cell.ds34Buildings,
              directLossMillionUsd: cell.directLossMillionUsd,
            },
          })),
        };
        res.setHeader('Content-Disposition', `attachment; filename="${sm.productId}.geojson"`);
        return res.json(geojson);
      }
      const im = ev.impacts.find((i) => i.productId === req.params.pid);
      if (im) {
        res.setHeader('Content-Disposition', `attachment; filename="${im.productId}.json"`);
        return res.json(im);
      }
    }
    return res.status(404).json({ error: 'Product not found' });
  });

  app.get('/api/v1/events/:id/reports', (req, res) => {
    const ev = persistence.getEvent(req.params.id);
    if (!ev) return res.status(404).json({ error: 'Event not found' });
    const releaseId = typeof req.query.releaseId === 'string' ? req.query.releaseId : ev.latestReleaseId;
    const rel = ev.releases.find((r) => r.releaseId === releaseId) ?? ev.releases[ev.releases.length - 1];
    if (!rel) return res.status(404).json({ error: 'Release not found' });
    const sm = ev.shakeMaps.find((s) => s.productId === rel.shakeMapProductId);
    const im = ev.impacts.find((i) => i.productId === rel.impactProductId);
    const rev = ev.revisions.find((r) => r.revisionNumber === rel.revisionNumber);
    return res.json({
      eventId: ev.eventId,
      release: rel,
      revision: rev,
      preferred: rev?.solution ?? ev.preferred,
      shakeMapSummary: sm
        ? {
            productId: sm.productId,
            maxMmi: sm.maxMmi,
            maxPgaG: sm.maxPgaG,
            maxPgvCms: sm.maxPgvCms,
            ruptureLengthKm: sm.ruptureLengthKm,
            faultStrikeDeg: sm.faultStrikeDeg,
            gmpeWeights: sm.gmpeWeights,
            conditioningMode: sm.conditioningMode,
            checksum: sm.checksum,
          }
        : null,
      impact: im ?? null,
    });
  });

  app.get('/api/v1/meta/overview', (_req, res) => {
    const snap = persistence.getStoreSnapshot();
    res.json({
      sourceHealth: snap.sourceHealth,
      outboxJobs: snap.outboxJobs.slice(0, 40),
      subscriptions: snap.subscriptions,
      deliveryLogs: snap.deliveryLogs.slice(0, 50),
      historicalScenarios: HISTORICAL_SCENARIOS.map((s) => ({
        scenarioId: s.scenarioId,
        titleEn: s.titleEn,
        titleFa: s.titleFa,
        yearGregorian: s.yearGregorian,
        yearJalali: s.yearJalali,
        originTimeUtc: s.originTimeUtc,
        latitude: s.latitude,
        longitude: s.longitude,
        depthKm: s.depthKm,
        magnitude: s.magnitude,
        provinceEn: s.provinceEn,
        provinceFa: s.provinceFa,
        faultNameEn: s.faultNameEn,
        faultNameFa: s.faultNameFa,
        strikeDeg: s.strikeDeg,
        historicalFatalities: s.historicalFatalities,
        historicalInjuries: s.historicalInjuries,
        historicalDisplaced: s.historicalDisplaced,
        summaryEn: s.summaryEn,
        summaryFa: s.summaryFa,
        sourceCount: s.sourceRecords.length + (s.revisionUpdateRecord ? 1 : 0),
      })),
      seismotectonicZones: SEISMOTECTONIC_ZONES,
      faultTraces: ACTIVE_FAULT_TRACES,
    });
  });

  app.get('/api/v1/logs', (_req, res) => {
    res.json(persistence.getUnifiedLogs());
  });

  app.get('/api/v1/historical/fdsn', async (req, res) => {
    const currentYear = new Date().getUTCFullYear();
    const startYearRaw = req.query.startYear ? Number(req.query.startYear) : 1970;
    const endYearRaw = req.query.endYear ? Number(req.query.endYear) : currentYear;
    const minMagRaw = req.query.minMag ? Number(req.query.minMag) : 5.0;
    const limitRaw = req.query.limit ? Number(req.query.limit) : 150;
    const agencyRaw = typeof req.query.agency === 'string' ? req.query.agency.trim().toUpperCase() : 'USGS';

    const startYear = Math.max(1900, Math.min(currentYear, Number.isFinite(startYearRaw) ? Math.floor(startYearRaw) : 1970));
    const endYear = Math.max(startYear, Math.min(currentYear, Number.isFinite(endYearRaw) ? Math.floor(endYearRaw) : currentYear));
    const minMag = Math.max(2.5, Math.min(9.0, Number.isFinite(minMagRaw) ? minMagRaw : 5.0));
    const limit = Math.max(1, Math.min(500, Number.isFinite(limitRaw) ? Math.floor(limitRaw) : 150));

    try {
      const payload = await persistence.queryLiveHistoricalFdsn({
        startYear,
        endYear,
        minMag,
        limit,
        agency: agencyRaw || 'USGS',
      });
      return res.json(payload);
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to reach FDSN historical archive',
      });
    }
  });

  // FDSN REST Adaptor Registry & Management
  app.get('/api/v1/sources/adaptors', (_req, res) => {
    return res.json(persistence.listFdsnAdaptors());
  });

  app.post('/internal/v1/sources/adaptors', async (req, res) => {
    const body = req.body as Record<string, unknown>;
    const agency = typeof body.agency === 'string' ? body.agency.trim() : '';
    const labelEn = typeof body.labelEn === 'string' ? body.labelEn.trim() : '';
    const labelFa = typeof body.labelFa === 'string' ? body.labelFa.trim() : undefined;
    const endpointUrl = typeof body.endpointUrl === 'string' ? body.endpointUrl.trim() : '';
    const format = (typeof body.format === 'string' ? body.format.trim() : 'text') as FdsnWireFormat;
    const minMagnitude = body.minMagnitude !== undefined ? Number(body.minMagnitude) : 3.0;
    const bboxStyle = body.bboxStyle === 'short' ? 'short' : 'standard';

    if (!agency || !endpointUrl) {
      return res.status(400).json({ error: 'Agency code and FDSN endpoint URL are required.' });
    }
    if (!VALID_FDSN_FORMATS.has(format)) {
      return res.status(400).json({ error: 'Invalid wire format (must be text, geojson, or emsc_json).' });
    }

    try {
      const result = await persistence.addCustomFdsnAdaptor({
        agency,
        labelEn: labelEn || `${agency.toUpperCase()} FDSN`,
        labelFa,
        endpointUrl,
        format,
        minMagnitude,
        bboxStyle,
      });
      return res.status(201).json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Unable to register FDSN adaptor.',
      });
    }
  });

  app.delete('/internal/v1/sources/adaptors/:agency', (req, res) => {
    const removed = persistence.removeCustomFdsnAdaptor(req.params.agency);
    if (!removed) {
      return res.status(404).json({ error: 'Custom FDSN adaptor not found (built-in adaptors cannot be deleted).' });
    }
    return res.json({ deleted: true });
  });

  // Alert subscriptions CRUD
  app.get('/api/v1/alerts/subscriptions', (_req, res) => {
    const snap = persistence.getStoreSnapshot();
    res.json({ subscriptions: snap.subscriptions, deliveryLogs: snap.deliveryLogs });
  });

  app.post('/api/v1/alerts/subscriptions', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const nameEn = typeof body.nameEn === 'string' ? body.nameEn.trim() : '';
    const nameFa = typeof body.nameFa === 'string' && body.nameFa.trim() ? body.nameFa.trim() : nameEn;
    const provinceEn = typeof body.provinceEn === 'string' ? body.provinceEn.trim() : 'ALL';
    const minMagnitude = Number(body.minMagnitude);
    const minAlertTier = body.minAlertTier as AlertTier;
    const channel = body.channel as AlertSubscriptionChannel;
    const targetAddress = typeof body.targetAddress === 'string' ? body.targetAddress.trim() : '';

    if (!nameEn || !targetAddress) {
      return res.status(400).json({ error: 'Subscription name and target address are required.' });
    }
    if (!Number.isFinite(minMagnitude) || minMagnitude < 1 || minMagnitude > 9) {
      return res.status(400).json({ error: 'Minimum magnitude must be between 1.0 and 9.0.' });
    }
    if (!VALID_ALERT_TIERS.has(minAlertTier)) {
      return res.status(400).json({ error: 'Invalid alert tier.' });
    }
    if (!['webhook', 'email', 'sms', 'api'].includes(String(channel))) {
      return res.status(400).json({ error: 'Invalid delivery channel.' });
    }

    const created = persistence.createSubscription({
      nameEn,
      nameFa,
      provinceEn,
      minMagnitude: Number(minMagnitude.toFixed(1)),
      minAlertTier,
      channel,
      targetAddress,
      active: true,
    });
    return res.status(201).json(created);
  });

  app.patch('/api/v1/alerts/subscriptions/:id', (req, res) => {
    const updated = persistence.toggleSubscription(req.params.id);
    if (!updated) return res.status(404).json({ error: 'Subscription not found' });
    return res.json(updated);
  });

  app.delete('/api/v1/alerts/subscriptions/:id', (req, res) => {
    const deleted = persistence.deleteSubscription(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Subscription not found' });
    return res.json({ deleted: true });
  });

  // Internal Orchestration & Ingestion Routes
  app.post('/internal/v1/sync', async (req, res) => {
    const force = Boolean(req.query.force === '1' || req.body?.force);
    const result = await persistence.syncLiveFdsnFeeds({ force });
    res.json(result);
  });

  app.post('/internal/v1/alerts/retry', async (_req, res) => {
    const result = await persistence.retryPendingDeliveries(true);
    res.json(result);
  });

  app.post('/internal/v1/replay/:scenarioId', (req, res) => {
    const result = persistence.runHistoricalReplay(req.params.scenarioId);
    if (!result) return res.status(404).json({ error: 'Unknown historical scenario' });
    return res.json(result);
  });

  app.post('/internal/v1/historical/batch-load', (_req, res) => {
    const result = persistence.runBatchHistoricalLoad();
    return res.json(result);
  });

  app.post('/internal/v1/historical/import', (req, res) => {
    const body = req.body as { records?: unknown };
    if (!Array.isArray(body?.records) || body.records.length === 0) {
      return res.status(400).json({ error: 'Provide a non-empty records array to import.' });
    }
    const validRecords: HistoricalFdsnRecord[] = [];
    for (const raw of body.records.slice(0, 250)) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      const lat = Number(r.latitude);
      const lon = Number(r.longitude);
      const mag = Number(r.magnitude);
      const depthKm = Number(r.depthKm ?? 10);
      const externalEventId = typeof r.externalEventId === 'string' ? r.externalEventId.trim() : '';
      const originTimeUtc = typeof r.originTimeUtc === 'string' ? r.originTimeUtc : '';
      if (
        !externalEventId ||
        !originTimeUtc ||
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        !Number.isFinite(mag)
      ) {
        continue;
      }
      const rawAgency = typeof r.agency === 'string' ? r.agency.trim().toUpperCase() : 'USGS';
      validRecords.push({
        externalEventId,
        agency: persistence.isKnownAgency(rawAgency) ? (rawAgency as SourceAgency) : 'USGS',
        originTimeUtc,
        latitude: lat,
        longitude: lon,
        depthKm: Number.isFinite(depthKm) ? Math.max(2, depthKm) : 10,
        magnitude: mag,
        magnitudeType:
          r.magnitudeType === 'Mww' || r.magnitudeType === 'Mw' || r.magnitudeType === 'mb'
            ? r.magnitudeType
            : 'ML',
        regionEn: typeof r.regionEn === 'string' ? r.regionEn : 'Iran Region',
        regionFa: typeof r.regionFa === 'string' ? r.regionFa : 'ایران',
        provinceEn: typeof r.provinceEn === 'string' ? r.provinceEn : 'Tehran',
        provinceFa: typeof r.provinceFa === 'string' ? r.provinceFa : 'تهران',
        seismotectonicZone:
          r.seismotectonicZone === 'alborz' ||
          r.seismotectonicZone === 'central_iran' ||
          r.seismotectonicZone === 'azerbaijan' ||
          r.seismotectonicZone === 'kopeh_dagh' ||
          r.seismotectonicZone === 'makran'
            ? r.seismotectonicZone
            : 'zagros',
        stationCount: typeof r.stationCount === 'number' ? r.stationCount : undefined,
        azimuthalGap: typeof r.azimuthalGap === 'number' ? r.azimuthalGap : undefined,
        usgsUrl: typeof r.usgsUrl === 'string' ? r.usgsUrl : undefined,
      });
    }
    if (validRecords.length === 0) {
      return res.status(400).json({ error: 'No valid historical FDSN records supplied.' });
    }
    const result = persistence.importHistoricalFdsnRecords(validRecords);
    return res.status(201).json(result);
  });

  app.post('/internal/v1/source-records', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const agency = body.agency as SourceAgency;
    const latitude = Number(body.latitude);
    const longitude = Number(body.longitude);
    const depthKm = Number(body.depthKm ?? 10);
    const magnitude = Number(body.magnitude);
    const regionEn = typeof body.regionEn === 'string' ? body.regionEn.trim() : 'Iran Region';
    const regionFa = typeof body.regionFa === 'string' ? body.regionFa.trim() : regionEn;

    if (!agency || !persistence.isKnownAgency(agency)) {
      return res.status(400).json({ error: 'Invalid agency code' });
    }
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || !Number.isFinite(magnitude)) {
      return res.status(400).json({ error: 'Invalid latitude, longitude, or magnitude' });
    }

    const result = persistence.ingestRawRecord({
      agency,
      externalEventId:
        typeof body.externalEventId === 'string' && body.externalEventId.trim()
          ? body.externalEventId.trim()
          : `MANUAL-${Date.now()}`,
      receivedAtUtc: new Date().toISOString(),
      originTimeUtc:
        typeof body.originTimeUtc === 'string' ? body.originTimeUtc : new Date().toISOString(),
      latitude,
      longitude,
      depthKm: Number.isFinite(depthKm) ? Math.max(1, depthKm) : 10,
      magnitude,
      magnitudeType: 'Mw',
      regionEn,
      regionFa,
      stationCount: 45,
      azimuthalGap: 35,
    });
    return res.status(201).json(result);
  });

  app.post('/internal/v1/events/:id/review', (req, res) => {
    const body = req.body as Record<string, unknown>;
    const status = body.status as EventStatus | undefined;
    if (status && !VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid event status' });
    }
    const magnitude = body.magnitude !== undefined ? Number(body.magnitude) : undefined;
    const depthKm = body.depthKm !== undefined ? Number(body.depthKm) : undefined;
    if (magnitude !== undefined && (!Number.isFinite(magnitude) || magnitude < 1 || magnitude > 9.5)) {
      return res.status(400).json({ error: 'Invalid magnitude' });
    }
    if (depthKm !== undefined && (!Number.isFinite(depthKm) || depthKm < 1 || depthKm > 300)) {
      return res.status(400).json({ error: 'Invalid depthKm' });
    }

    const updated = persistence.reviewOrModifyEvent(req.params.id, {
      magnitude,
      depthKm,
      status,
      note: typeof body.note === 'string' ? body.note.trim() : undefined,
    });
    if (!updated) return res.status(404).json({ error: 'Event not found' });
    return res.json(updated);
  });

  app.post('/internal/v1/events/:id/reprocess', (req, res) => {
    const simulateLateJob = Boolean(req.body?.simulateLateJob);
    const result = persistence.reprocessEvent(req.params.id, simulateLateJob);
    if (!result.event) return res.status(404).json({ error: 'Event not found' });
    return res.json(result);
  });

  return app;
}

type AlertSubscriptionChannel = 'webhook' | 'email' | 'sms' | 'api';

async function startServer() {
  const app = createApp();
  const httpServer = http.createServer(app);
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
        watch: process.env.DISABLE_HMR === 'true' ? null : undefined,
      },
      appType: 'spa',
    });
    app.get('/@vite/client', async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest('/@vite/client');
        if (!transformed?.code) return next();
        const patchedCode = transformed.code.replace(
          'transport.connect(createHMRHandler(handleMessage));',
          '/* HMR WebSocket disabled */'
        );
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache');
        return res.send(patchedCode);
      } catch {
        return next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Iran Earthquake Platform listening on http://localhost:${PORT}`);
    void persistence.ensureInitialLiveSync();
    const autoSyncTimer = setInterval(() => {
      void persistence.syncLiveFdsnFeeds();
    }, 60_000);
    autoSyncTimer.unref();
  });
}

startServer();
