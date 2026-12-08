export type UsgsPagerAlert = 'green' | 'yellow' | 'orange' | 'red';

export interface UsgsProductContent {
  path: string;
  contentType: string;
  lastModified: number | null;
  length: number | null;
  url: string;
}

export interface UsgsDetailProduct {
  id: string;
  type: string;
  code: string;
  source: string;
  updateTime: number | null;
  status: string;
  preferredWeight: number;
  properties: Record<string, string>;
  contents: UsgsProductContent[];
}

export interface UsgsGeoJsonDetail {
  id: string;
  geometry: {
    longitude: number;
    latitude: number;
    depthKm: number;
  };
  properties: {
    mag: number | null;
    place: string | null;
    time: number;
    updated: number | null;
    tz: number | null;
    url: string | null;
    detail: string | null;
    felt: number | null;
    cdi: number | null;
    mmi: number | null;
    alert: UsgsPagerAlert | null;
    status: string | null;
    tsunami: 0 | 1;
    sig: number | null;
    net: string | null;
    code: string | null;
    ids: string | null;
    idsList: string[];
    sources: string | null;
    sourcesList: string[];
    types: string | null;
    typesList: string[];
    nst: number | null;
    dmin: number | null;
    rms: number | null;
    gap: number | null;
    magType: string | null;
    type: string | null;
    title: string | null;
  };
  products: Record<string, UsgsDetailProduct[]>;
  productTypes: string[];
  fetchedAtUtc: string;
}

export interface UsgsDetailTelemetry {
  horizontalErrorKm: number | null;
  verticalErrorKm: number | null;
  numPhasesUsed: number | null;
  reviewStatus: string | null;
  shakeMapMaxMmi: number | null;
  shakeMapMaxPgaPctG: number | null;
  shakeMapMaxPgvCms: number | null;
  pagerAlertLevel: string | null;
  pagerMaxMmi: number | null;
  dyfiMaxMmi: number | null;
  dyfiResponses: number | null;
}

const VALID_ALERTS = new Set<UsgsPagerAlert>(['green', 'yellow', 'orange', 'red']);
const VALID_USGS_EVENT_ID = /^[a-z0-9_-]{3,40}$/i;

export function splitUsgsCommaList(raw: unknown): string[] {
  if (typeof raw !== 'string') return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isValidUsgsEventId(externalEventId: string): boolean {
  return VALID_USGS_EVENT_ID.test(externalEventId.trim());
}

export function validateUsgsDetailUrl(rawUrl: unknown): string | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.hostname !== 'earthquake.usgs.gov' && !parsed.hostname.endsWith('.usgs.gov')) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function buildUsgsDetailEndpointUrls(
  externalEventId: string,
  preferredDetailUrl?: string | null
): string[] {
  const urls: string[] = [];
  const safeDetail = validateUsgsDetailUrl(preferredDetailUrl);
  if (safeDetail) urls.push(safeDetail);

  const cleanId = externalEventId.trim();
  if (isValidUsgsEventId(cleanId)) {
    const encoded = encodeURIComponent(cleanId);
    const feedDetailUrl = `https://earthquake.usgs.gov/earthquakes/feed/v1.0/detail/${encoded}.geojson`;
    const fdsnEventUrl = `https://earthquake.usgs.gov/fdsnws/event/1/query?eventid=${encoded}&format=geojson`;
    if (!urls.includes(feedDetailUrl)) urls.push(feedDetailUrl);
    if (!urls.includes(fdsnEventUrl)) urls.push(fdsnEventUrl);
  }
  return urls;
}

function asNullableNumber(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function asNullableString(v: unknown): string | null {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : null;
}

function parseAlert(v: unknown): UsgsPagerAlert | null {
  if (typeof v !== 'string') return null;
  const lower = v.trim().toLowerCase() as UsgsPagerAlert;
  return VALID_ALERTS.has(lower) ? lower : null;
}

function contentPriority(path: string, contentType: string): number {
  const lower = path.toLowerCase();
  if (lower.endsWith('.json') || lower.endsWith('.geojson') || contentType.includes('json')) return 0;
  if (lower.endsWith('.xml') || contentType.includes('xml')) return 1;
  if (lower.endsWith('.jpg') || lower.endsWith('.png') || contentType.startsWith('image/')) return 2;
  if (lower.endsWith('.txt') || contentType.startsWith('text/')) return 3;
  return 4;
}

export function parseUsgsGeoJsonDetail(
  raw: unknown,
  fetchedAtUtc = new Date().toISOString()
): UsgsGeoJsonDetail {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid USGS GeoJSON Detail payload: expected Feature object.');
  }

  const feature = raw as Record<string, unknown>;
  if (feature.type !== 'Feature') {
    throw new Error(`Invalid USGS GeoJSON Detail payload type: expected "Feature", got "${String(feature.type)}".`);
  }

  const geometry = feature.geometry as Record<string, unknown> | undefined;
  if (!geometry || geometry.type !== 'Point' || !Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
    throw new Error('Invalid USGS GeoJSON Detail geometry: expected Point with [longitude, latitude, depth].');
  }

  const lon = Number(geometry.coordinates[0]);
  const lat = Number(geometry.coordinates[1]);
  const depthRaw = geometry.coordinates.length >= 3 ? Number(geometry.coordinates[2]) : 10;
  if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
    throw new Error('Invalid USGS GeoJSON Detail coordinates.');
  }
  const depthKm = Number.isFinite(depthRaw) ? depthRaw : 10;

  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const time = asNullableNumber(props.time);
  if (time === null) {
    throw new Error('Invalid USGS GeoJSON Detail properties: missing origin "time" epoch ms.');
  }

  const id =
    asNullableString(feature.id) ??
    (asNullableString(props.net) && asNullableString(props.code)
      ? `${String(props.net)}${String(props.code)}`
      : null);
  if (!id) {
    throw new Error('Invalid USGS GeoJSON Detail feature: missing event "id".');
  }

  const products: Record<string, UsgsDetailProduct[]> = {};
  const rawProducts = props.products;
  if (rawProducts && typeof rawProducts === 'object' && !Array.isArray(rawProducts)) {
    for (const [productType, items] of Object.entries(rawProducts as Record<string, unknown>)) {
      if (!Array.isArray(items)) continue;
      const parsedItems: UsgsDetailProduct[] = [];

      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const p = item as Record<string, unknown>;

        const productProps: Record<string, string> = {};
        if (p.properties && typeof p.properties === 'object' && !Array.isArray(p.properties)) {
          for (const [k, val] of Object.entries(p.properties as Record<string, unknown>)) {
            if (val !== undefined && val !== null) {
              productProps[k] = String(val);
            }
          }
        }

        const contents: UsgsProductContent[] = [];
        if (p.contents && typeof p.contents === 'object' && !Array.isArray(p.contents)) {
          for (const [contentPath, metaRaw] of Object.entries(p.contents as Record<string, unknown>)) {
            if (!metaRaw || typeof metaRaw !== 'object') continue;
            const meta = metaRaw as Record<string, unknown>;
            const safeUrl = validateUsgsDetailUrl(meta.url);
            if (!safeUrl) continue;
            const contentType = asNullableString(meta.contentType) ?? 'application/octet-stream';
            contents.push({
              path: contentPath,
              contentType,
              lastModified: asNullableNumber(meta.lastModified),
              length: asNullableNumber(meta.length),
              url: safeUrl,
            });
          }
          contents.sort((a, b) => {
            const pDiff = contentPriority(a.path, a.contentType) - contentPriority(b.path, b.contentType);
            return pDiff !== 0 ? pDiff : a.path.localeCompare(b.path);
          });
        }

        parsedItems.push({
          id: asNullableString(p.id) ?? `${productType}-${parsedItems.length + 1}`,
          type: asNullableString(p.type) ?? productType,
          code: asNullableString(p.code) ?? id,
          source: asNullableString(p.source) ?? 'us',
          updateTime: asNullableNumber(p.updateTime),
          status: asNullableString(p.status) ?? 'UPDATE',
          preferredWeight: asNullableNumber(p.preferredWeight) ?? 0,
          properties: productProps,
          contents,
        });
      }

      parsedItems.sort((a, b) => {
        if (b.preferredWeight !== a.preferredWeight) {
          return b.preferredWeight - a.preferredWeight;
        }
        return (b.updateTime ?? 0) - (a.updateTime ?? 0);
      });

      if (parsedItems.length > 0) {
        products[productType] = parsedItems;
      }
    }
  }

  const productTypes = Object.keys(products).sort();
  const idsStr = asNullableString(props.ids);
  const sourcesStr = asNullableString(props.sources);
  const typesStr = asNullableString(props.types);

  return {
    id,
    geometry: {
      longitude: lon,
      latitude: lat,
      depthKm,
    },
    properties: {
      mag: asNullableNumber(props.mag),
      place: asNullableString(props.place),
      time,
      updated: asNullableNumber(props.updated),
      tz: asNullableNumber(props.tz),
      url: validateUsgsDetailUrl(props.url),
      detail: validateUsgsDetailUrl(props.detail),
      felt: asNullableNumber(props.felt),
      cdi: asNullableNumber(props.cdi),
      mmi: asNullableNumber(props.mmi),
      alert: parseAlert(props.alert),
      status: asNullableString(props.status),
      tsunami: Number(props.tsunami) === 1 ? 1 : 0,
      sig: asNullableNumber(props.sig),
      net: asNullableString(props.net),
      code: asNullableString(props.code),
      ids: idsStr,
      idsList: splitUsgsCommaList(idsStr),
      sources: sourcesStr,
      sourcesList: splitUsgsCommaList(sourcesStr),
      types: typesStr,
      typesList: splitUsgsCommaList(typesStr),
      nst: asNullableNumber(props.nst),
      dmin: asNullableNumber(props.dmin),
      rms: asNullableNumber(props.rms),
      gap: asNullableNumber(props.gap),
      magType: asNullableString(props.magType),
      type: asNullableString(props.type),
      title: asNullableString(props.title),
    },
    products,
    productTypes,
    fetchedAtUtc,
  };
}

export function extractUsgsDetailTelemetry(detail: UsgsGeoJsonDetail): UsgsDetailTelemetry {
  const origin = detail.products.origin?.[0];
  const shakeMap = detail.products.shakemap?.[0];
  const lossPager = detail.products.losspager?.[0];
  const dyfi = detail.products.dyfi?.[0];

  return {
    horizontalErrorKm: asNullableNumber(origin?.properties['horizontal-error']),
    verticalErrorKm: asNullableNumber(origin?.properties['vertical-error']),
    numPhasesUsed: asNullableNumber(origin?.properties['num-phases-used']),
    reviewStatus: origin?.properties['review-status'] ?? detail.properties.status,
    shakeMapMaxMmi: asNullableNumber(shakeMap?.properties.maxmmi) ?? detail.properties.mmi,
    shakeMapMaxPgaPctG: asNullableNumber(shakeMap?.properties.maxpga),
    shakeMapMaxPgvCms: asNullableNumber(shakeMap?.properties.maxpgv),
    pagerAlertLevel: lossPager?.properties.alertlevel ?? detail.properties.alert,
    pagerMaxMmi: asNullableNumber(lossPager?.properties.maxmmi),
    dyfiMaxMmi: asNullableNumber(dyfi?.properties.maxmmi) ?? detail.properties.cdi,
    dyfiResponses: asNullableNumber(dyfi?.properties['num-responses']) ?? detail.properties.felt,
  };
}
