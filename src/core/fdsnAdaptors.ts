import { inferNearestProvince, inferSeismotectonicZone, parseFdsnJsonResponse } from './eventEngine.ts';
import { splitUsgsCommaList, validateUsgsDetailUrl, type UsgsPagerAlert } from './usgsDetail.ts';
import type {
  FdsnAdaptorConfig,
  HistoricalFdsnRecord,
  SourceAgency,
  SourceRecord,
} from './types.ts';

export const BUILTIN_FDSN_ADAPTORS: FdsnAdaptorConfig[] = [
  {
    agency: 'USGS',
    labelEn: 'USGS ComCat FDSN',
    labelFa: 'مرکز زمین‌شناسی آمریکا (USGS)',
    endpointUrl: 'https://earthquake.usgs.gov/fdsnws/event/1/query',
    format: 'geojson',
    minMagnitude: 2.8,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: true,
  },
  {
    agency: 'EMSC',
    labelEn: 'EMSC SeismicPortal FDSN',
    labelFa: 'مرکز زلزله‌نگاری اروپا-مدیترانه (EMSC)',
    endpointUrl: 'https://www.seismicportal.eu/fdsnws/event/1/query',
    format: 'emsc_json',
    minMagnitude: 2.8,
    bboxStyle: 'short',
    enabled: true,
    isBuiltin: true,
  },
  {
    agency: 'GFZ',
    labelEn: 'GFZ GEOFON FDSN',
    labelFa: 'مرکز علوم زمین آلمان (GFZ)',
    endpointUrl: 'https://geofon.gfz-potsdam.de/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: true,
  },
  {
    agency: 'ISC',
    labelEn: 'ISC Bulletin FDSN',
    labelFa: 'مرکز بین‌المللی زلزله‌شناسی (ISC)',
    endpointUrl: 'https://www.isc.ac.uk/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: true,
  },
  {
    agency: 'RESIF',
    labelEn: 'EPOS-France / RESIF FDSN',
    labelFa: 'شبکه لرزه‌نگاری فرانسه (RESIF)',
    endpointUrl: 'https://api.franceseisme.fr/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: true,
  },
  {
    agency: 'GA',
    labelEn: 'Geoscience Australia / AusPass FDSN',
    labelFa: 'سازمان علوم زمین استرالیا (GA)',
    endpointUrl: 'https://auspass.edu.au/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: true,
  },
];

export const PRESET_CUSTOM_FDSN_ADAPTORS: FdsnAdaptorConfig[] = [
  {
    agency: 'INGV',
    labelEn: 'INGV Italy FDSN (Euro-Med)',
    labelFa: 'مؤسسه ژئوفیزیک ایتالیا (INGV)',
    endpointUrl: 'https://webservices.ingv.it/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: false,
  },
  {
    agency: 'IPGP',
    labelEn: 'IPGP Global FDSN',
    labelFa: 'مؤسسه فیزیک زمین پاریس (IPGP)',
    endpointUrl: 'https://ws.ipgp.fr/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: false,
  },
  {
    agency: 'BGS',
    labelEn: 'BGS UK FDSN',
    labelFa: 'سازمان زمین‌شناسی بریتانیا (BGS)',
    endpointUrl: 'https://eida.bgs.ac.uk/fdsnws/event/1/query',
    format: 'text',
    minMagnitude: 3.0,
    bboxStyle: 'standard',
    enabled: true,
    isBuiltin: false,
  },
];

export function normalizeMagType(raw?: string): SourceRecord['magnitudeType'] {
  const val = (raw ?? '').toLowerCase();
  if (val === 'mww') return 'Mww';
  if (val === 'mw' || val === 'mwc' || val === 'mwb') return 'Mw';
  if (val === 'mb') return 'mb';
  return 'ML';
}

export function validateFdsnEndpointUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return null;
    }
    if (!parsed.pathname.toLowerCase().includes('fdsnws/event')) {
      return null;
    }
    return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  } catch {
    return null;
  }
}

export function buildFdsnEventLink(
  agency: SourceAgency,
  externalEventId: string,
  baseEndpointUrl?: string
): string | undefined {
  const ext = externalEventId.trim();
  if (!ext) return undefined;
  const upper = agency.toUpperCase();
  if (upper === 'USGS') {
    return `https://earthquake.usgs.gov/earthquakes/eventpage/${encodeURIComponent(ext)}`;
  }
  if (upper === 'EMSC') {
    return `https://www.seismicportal.eu/eventdetails.html?unid=${encodeURIComponent(ext)}`;
  }
  if (upper === 'GFZ') {
    return `https://geofon.gfz-potsdam.de/eqinfo/event.php?id=${encodeURIComponent(ext)}`;
  }
  if (upper === 'ISC') {
    return `https://www.isc.ac.uk/cgi-bin/web-db-run?event_id=${encodeURIComponent(ext)}&request=COMPREHENSIVE`;
  }
  if (upper === 'RESIF') {
    return `https://www.franceseisme.fr/en/${encodeURIComponent(ext)}`;
  }
  if (upper === 'GA') {
    const gaShortId = ext.replace(/^smi:local\//i, '');
    return `https://earthquakes.ga.gov.au/event/${encodeURIComponent(gaShortId)}`;
  }
  if (baseEndpointUrl) {
    return `${baseEndpointUrl}?eventid=${encodeURIComponent(ext)}`;
  }
  return undefined;
}

/**
 * Parses standard FDSN Event Web Service pipe-delimited `format=text` responses
 * (supporting both 14-column standard FDSNWS headers and compact 8-column headers).
 */
export function parseFdsnTextCatalog(
  text: string,
  options: {
    agency: SourceAgency;
    endpointUrl?: string;
    faAgencyTag?: string;
    receivedAtUtc?: string;
  }
): Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return [];

  let colIndex = {
    eventId: 0,
    time: 1,
    lat: 2,
    lon: 3,
    depth: 4,
    magType: 9,
    mag: 10,
    locationName: 12,
    eventType: 13,
  };

  for (const line of lines) {
    if (line.startsWith('#')) {
      const headers = line
        .slice(1)
        .split('|')
        .map((h) => h.trim().toLowerCase());
      const findIdx = (...candidates: string[]) =>
        headers.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));
      const eventIdIdx = findIdx('eventid');
      const timeIdx = findIdx('time');
      const latIdx = findIdx('latitude');
      const lonIdx = findIdx('longitude');
      const depthIdx = findIdx('depth');
      const magTypeIdx = findIdx('magtype', 'magnitudetype');
      const magIdx = headers.findIndex(
        (h) => h === 'magnitude' || h === 'mag'
      );
      const locIdx = findIdx('eventlocationname', 'location');
      const typeIdx = findIdx('eventtype');

      if (eventIdIdx >= 0 && timeIdx >= 0 && latIdx >= 0 && lonIdx >= 0 && magIdx >= 0) {
        colIndex = {
          eventId: eventIdIdx,
          time: timeIdx,
          lat: latIdx,
          lon: lonIdx,
          depth: depthIdx >= 0 ? depthIdx : 4,
          magType: magTypeIdx >= 0 ? magTypeIdx : Math.max(5, magIdx - 1),
          mag: magIdx,
          locationName: locIdx >= 0 ? locIdx : headers.length - 1,
          eventType: typeIdx,
        };
      }
      break;
    }
  }

  const receivedAt = options.receivedAtUtc ?? new Date().toISOString();
  const tagFa = options.faAgencyTag ?? String(options.agency);
  const out: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[] = [];

  for (const line of lines) {
    if (line.startsWith('#')) continue;
    const parts = line.split('|').map((p) => p.trim());
    if (parts.length < 7) continue;

    if (colIndex.eventType >= 0 && colIndex.eventType < parts.length) {
      const evType = (parts[colIndex.eventType] || '').toLowerCase();
      if (evType && evType !== 'earthquake' && evType !== 'induced or triggered event') {
        continue;
      }
    }

    const extId = parts[colIndex.eventId];
    const timeRaw = parts[colIndex.time];
    const lat = Number(parts[colIndex.lat]);
    const lon = Number(parts[colIndex.lon]);
    const depth = Number(parts[colIndex.depth]);
    const mag = Number(parts[colIndex.mag]);
    const magType = parts[colIndex.magType];
    const regionRaw = parts[colIndex.locationName] || 'Iran Region';

    if (!extId || !timeRaw || !Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(mag)) {
      continue;
    }
    const parsedTime = new Date(timeRaw);
    if (Number.isNaN(parsedTime.getTime())) continue;

    out.push({
      agency: options.agency,
      externalEventId: extId,
      receivedAtUtc: receivedAt,
      originTimeUtc: parsedTime.toISOString(),
      latitude: lat,
      longitude: lon,
      depthKm: Math.max(2, Number.isFinite(depth) ? Math.abs(depth) : 10),
      magnitude: mag,
      magnitudeType: normalizeMagType(magType),
      regionEn: regionRaw,
      regionFa: `${regionRaw} (گزارش ${tagFa})`,
      sourceUrl: buildFdsnEventLink(options.agency, extId, options.endpointUrl),
    });
  }

  return out;
}

export function formatFdsnUtc(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return iso.replace(/\.\d+Z$/, '').replace(/Z$/, '');
  }
  return parsed.toISOString().replace(/\.\d{3}Z$/, '');
}

export function buildFdsnQueryUrl(
  adaptor: Pick<FdsnAdaptorConfig, 'endpointUrl' | 'format' | 'minMagnitude' | 'bboxStyle'>,
  options: {
    sinceIso?: string | null;
    endIso?: string | null;
    minMagOverride?: number;
    limit: number;
  }
): string {
  const url = new URL(adaptor.endpointUrl);
  const minMag = options.minMagOverride ?? adaptor.minMagnitude;
  if (adaptor.format === 'geojson') {
    url.searchParams.set('format', 'geojson');
  } else if (adaptor.format === 'emsc_json') {
    url.searchParams.set('format', 'json');
  } else {
    url.searchParams.set('format', 'text');
  }

  if (adaptor.bboxStyle === 'short') {
    url.searchParams.set('minlat', '24');
    url.searchParams.set('maxlat', '41');
    url.searchParams.set('minlon', '43');
    url.searchParams.set('maxlon', '64');
    url.searchParams.set('minmag', String(minMag));
  } else {
    url.searchParams.set('minlatitude', '24');
    url.searchParams.set('maxlatitude', '41');
    url.searchParams.set('minlongitude', '43');
    url.searchParams.set('maxlongitude', '64');
    url.searchParams.set('minmagnitude', String(minMag));
  }

  url.searchParams.set('limit', String(options.limit));
  url.searchParams.set('nodata', '204');

  if (adaptor.format === 'geojson') {
    url.searchParams.set('orderby', 'time');
  }
  if (options.sinceIso) {
    url.searchParams.set('starttime', formatFdsnUtc(options.sinceIso));
  }
  if (options.endIso) {
    url.searchParams.set('endtime', formatFdsnUtc(options.endIso));
  }

  return url.toString();
}

export async function fetchFdsnAdaptorRecords(
  adaptor: FdsnAdaptorConfig,
  options: { sinceIso?: string | null; limit?: number; timeoutMs?: number } = {}
): Promise<Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[]> {
  const limit = options.limit ?? (options.sinceIso ? 500 : 25);
  const timeoutMs = options.timeoutMs ?? 8000;
  const effectiveSinceIso =
    options.sinceIso ??
    (adaptor.agency === 'ISC'
      ? new Date(Date.now() - 90 * 86_400_000).toISOString()
      : undefined);
  const queryUrl = buildFdsnQueryUrl(adaptor, {
    sinceIso: effectiveSinceIso,
    limit,
  });

  if (adaptor.format === 'geojson') {
    const res = await fetch(queryUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await parseFdsnJsonResponse<{
      features?: Array<{
        id: string;
        properties: {
          mag: number;
          magType?: string;
          place?: string;
          time: number;
          nst?: number | null;
          gap?: number | null;
          dmin?: number | null;
          rms?: number | null;
          felt?: number | null;
          cdi?: number | null;
          mmi?: number | null;
          alert?: string | null;
          sig?: number | null;
          tsunami?: number | null;
          types?: string | null;
          detail?: string | null;
          url?: string;
        };
        geometry: { coordinates: [number, number, number] };
      }>;
    }>(res, String(adaptor.agency));
    if (!data?.features?.length) return [];

    const receivedAt = new Date().toISOString();
    const out: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[] = [];
    for (const f of data.features) {
      if (typeof f.properties?.mag !== 'number' || !f.geometry?.coordinates) continue;
      const [lon, lat, depth] = f.geometry.coordinates;
      const place = f.properties.place || 'Iran Region';
      const extId = String(f.id);
      const alertRaw = f.properties.alert?.toLowerCase();
      const usgsAlert: UsgsPagerAlert | undefined =
        alertRaw === 'green' || alertRaw === 'yellow' || alertRaw === 'orange' || alertRaw === 'red'
          ? alertRaw
          : undefined;
      const productTypes = splitUsgsCommaList(f.properties.types);

      out.push({
        agency: adaptor.agency,
        externalEventId: extId,
        receivedAtUtc: receivedAt,
        originTimeUtc: new Date(f.properties.time).toISOString(),
        latitude: Number(lat),
        longitude: Number(lon),
        depthKm: Math.max(2, Math.abs(Number(depth ?? 10))),
        magnitude: Number(f.properties.mag),
        magnitudeType: normalizeMagType(f.properties.magType),
        regionEn: place,
        regionFa: `${place} (گزارش ${adaptor.agency})`,
        stationCount: typeof f.properties.nst === 'number' ? f.properties.nst : undefined,
        azimuthalGap: typeof f.properties.gap === 'number' ? f.properties.gap : undefined,
        sourceUrl: f.properties.url || buildFdsnEventLink(adaptor.agency, extId, adaptor.endpointUrl),
        detailUrl:
          adaptor.agency === 'USGS'
            ? validateUsgsDetailUrl(f.properties.detail) ??
              `https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/${encodeURIComponent(extId)}.geojson`
            : undefined,
        dminDeg: typeof f.properties.dmin === 'number' ? f.properties.dmin : undefined,
        rmsSec: typeof f.properties.rms === 'number' ? f.properties.rms : undefined,
        feltCount: typeof f.properties.felt === 'number' ? f.properties.felt : undefined,
        cdiMax: typeof f.properties.cdi === 'number' ? f.properties.cdi : undefined,
        usgsMmi: typeof f.properties.mmi === 'number' ? f.properties.mmi : undefined,
        usgsAlert,
        significance: typeof f.properties.sig === 'number' ? f.properties.sig : undefined,
        tsunamiFlag: f.properties.tsunami === 1 ? 1 : 0,
        productTypes: productTypes.length > 0 ? productTypes : undefined,
      });
    }
    return out;
  }

  if (adaptor.format === 'emsc_json') {
    const res = await fetch(queryUrl, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await parseFdsnJsonResponse<{
      features?: Array<{
        id: string;
        properties: {
          mag: number;
          magtype?: string;
          flynn_region?: string;
          time: string;
        };
        geometry: { coordinates: [number, number, number] };
      }>;
    }>(res, String(adaptor.agency));
    if (!data?.features?.length) return [];

    const receivedAt = new Date().toISOString();
    const out: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[] = [];
    for (const f of data.features) {
      if (typeof f.properties?.mag !== 'number' || !f.geometry?.coordinates) continue;
      const [lon, lat, depth] = f.geometry.coordinates;
      const region = f.properties.flynn_region || 'IRAN REGION';
      const extId = String(f.id);
      out.push({
        agency: adaptor.agency,
        externalEventId: extId,
        receivedAtUtc: receivedAt,
        originTimeUtc: new Date(f.properties.time).toISOString(),
        latitude: Number(lat),
        longitude: Number(lon),
        depthKm: Math.max(2, Math.abs(Number(depth ?? 10))),
        magnitude: Number(f.properties.mag),
        magnitudeType: normalizeMagType(f.properties.magtype),
        regionEn: region,
        regionFa: `${region} (گزارش ${adaptor.agency})`,
        sourceUrl: buildFdsnEventLink(adaptor.agency, extId, adaptor.endpointUrl),
      });
    }
    return out;
  }

  // Standard FDSN pipe-delimited text format (GFZ, ISC, RESIF, GA, ETHZ, BGS, INGV, custom)
  const res = await fetch(queryUrl, {
    headers: { Accept: 'text/plain' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 204 || res.status === 205) return [];
  if (!res.ok) throw new Error(`${adaptor.agency} HTTP ${res.status}`);
  const text = await res.text();
  if (!text.trim()) return [];

  return parseFdsnTextCatalog(text, {
    agency: adaptor.agency,
    endpointUrl: adaptor.endpointUrl,
    faAgencyTag: String(adaptor.agency),
  });
}

export function sourceRecordsToHistoricalFdsn(
  records: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[]
): HistoricalFdsnRecord[] {
  return records.map((r) => {
    const prov = inferNearestProvince(r.latitude, r.longitude);
    const zone = inferSeismotectonicZone(r.latitude, r.longitude);
    return {
      externalEventId: r.externalEventId,
      agency: r.agency,
      originTimeUtc: r.originTimeUtc,
      latitude: Number(r.latitude.toFixed(3)),
      longitude: Number(r.longitude.toFixed(3)),
      depthKm: Number(r.depthKm.toFixed(1)),
      magnitude: Number(r.magnitude.toFixed(1)),
      magnitudeType: r.magnitudeType,
      regionEn: r.regionEn,
      regionFa: `${r.regionEn} (${prov.provinceFa})`,
      provinceEn: prov.provinceEn,
      provinceFa: prov.provinceFa,
      seismotectonicZone: zone,
      stationCount: r.stationCount,
      azimuthalGap: r.azimuthalGap,
      usgsUrl: r.sourceUrl,
    };
  });
}
