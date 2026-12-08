import type { ProvinceBoundaryRecord } from './iranGeoData.ts';

export const EARTH_KM = 6371.0088;
export const RAD = Math.PI / 180;
export const LAT0_DEG = 32;
export const LAT0_RAD = LAT0_DEG * RAD;
export const LON0_DEG = 53;
export const SIN0 = Math.sin(LAT0_RAD);
export const COS0 = Math.cos(LAT0_RAD);
export const WORLD_MERC_KM = 2 * Math.PI * EARTH_KM;

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Forward Lambert Azimuthal Equal Area projection centered at 32°N, 53°E (1 unit = 1 km).
 */
export function gridXY(lon: number, lat: number): [number, number] {
  const lambda = (lon - LON0_DEG) * RAD;
  const phi = lat * RAD;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const k = EARTH_KM * Math.sqrt(2 / (1 + SIN0 * sinPhi + COS0 * cosPhi * Math.cos(lambda)));
  return [
    k * cosPhi * Math.sin(lambda),
    k * (COS0 * sinPhi - SIN0 * cosPhi * Math.cos(lambda)),
  ];
}

/**
 * Inverse Lambert Azimuthal Equal Area projection -> [lon, lat].
 */
export function geoLL(x: number, y: number): [number, number] {
  const rho2 = x * x + y * y;
  const weight = Math.sqrt(Math.max(0, 1 - rho2 / (4 * EARTH_KM * EARTH_KM)));
  const c = 1 - rho2 / (2 * EARTH_KM * EARTH_KM);
  const sinPhi = c * SIN0 + (y * weight) / EARTH_KM * COS0;
  const lambda = Math.atan2(x * weight, EARTH_KM * COS0 * c - y * weight * SIN0);
  return [LON0_DEG + lambda / RAD, Math.asin(clamp(sinPhi, -1, 1)) / RAD];
}

/**
 * Web Mercator projection in Earth-radius km units matching Esri XYZ tiles.
 */
export function merc(lon: number, lat: number): [number, number] {
  const phi = clamp(lat, -85.05, 85.05) * RAD;
  return [EARTH_KM * lon * RAD, -EARTH_KM * Math.log(Math.tan(Math.PI / 4 + phi / 2))];
}

/**
 * Inverse Web Mercator -> [lon, lat].
 */
export function inverseMerc(x: number, y: number): [number, number] {
  return [x / (EARTH_KM * RAD), Math.atan(Math.sinh(-y / EARTH_KM)) / RAD];
}

/**
 * Converts 1 km Lambert Equal Area (x, y) directly to Web Mercator (mx, my).
 */
export function gridMerc(x: number, y: number): [number, number] {
  const [lon, lat] = geoLL(x, y);
  return merc(lon, lat);
}

export type Bounds4 = [number, number, number, number];

export interface ProjectedPolygons {
  rings: [number, number][][][];
  bounds: Bounds4;
}

export function boundsOf(polygons: [number, number][][][]): Bounds4 {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const poly of polygons) {
    for (const ring of poly) {
      for (const [x, y] of ring) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return [x0, y0, x1, y1];
}

export function projectPolygons(
  polygons: [number, number][][][],
  project: (x: number, y: number) => [number, number]
): ProjectedPolygons {
  const rings = polygons.map((poly) => poly.map((ring) => ring.map(([x, y]) => project(x, y))));
  return { rings, bounds: boundsOf(rings) };
}

export function containsPolygons(polygons: [number, number][][][], x: number, y: number): boolean {
  return polygons.some((poly) => {
    let inside = false;
    for (const ring of poly) {
      for (let i = 1; i < ring.length; i += 1) {
        const a = ring[i - 1];
        const b = ring[i];
        if ((a[1] > y) !== (b[1] > y) && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) {
          inside = !inside;
        }
      }
    }
    return inside;
  });
}

export function districtIndex(province: ProvinceBoundaryRecord, x: number, y: number): number {
  const [splitY, northX, southX] = province.cut;
  return y >= splitY ? (x < northX ? 0 : 1) : x < southX ? 2 : 3;
}

export interface ProvinceZoneMatch {
  provinceKey: string;
  provinceNameFa: string;
  zoneIndex: number; // 0..3
  zoneNumber: number; // 1..4
  zoneId: string;
  zoneAreaKm2: number;
}

export function findProvinceAndZone(
  lon: number,
  lat: number,
  provinces: ProvinceBoundaryRecord[]
): ProvinceZoneMatch | null {
  const [gx, gy] = gridXY(lon, lat);
  for (const p of provinces) {
    const [xmin, ymin, xmax, ymax] = p.bounds;
    if (gx < xmin || gx > xmax || gy < ymin || gy > ymax) continue;
    if (containsPolygons(p.rings, gx, gy)) {
      const zoneIndex = districtIndex(p, gx, gy);
      const zoneNumber = zoneIndex + 1;
      return {
        provinceKey: p.key,
        provinceNameFa: p.name,
        zoneIndex,
        zoneNumber,
        zoneId: `${p.key}-${zoneNumber}`,
        zoneAreaKm2: p.services[zoneIndex]?.area ?? 0,
      };
    }
  }
  return null;
}

export interface DecodedLandPolygon {
  rings: [number, number][][];
  bounds: Bounds4;
}

function decodeBase64Bytes(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes;
  }
  return Uint8Array.from(Buffer.from(base64, 'base64'));
}

/**
 * Decodes Natural Earth 1:10m delta-encoded base64 shapes into Web Mercator polygons.
 */
export function decodeWorldLandMerc(base64Data: string): DecodedLandPolygon[] {
  const bytes = decodeBase64Bytes(base64Data);
  let offset = 0;

  function readUint(): number {
    let value = 0;
    let shift = 0;
    let byte = 0;
    do {
      byte = bytes[offset++];
      value |= (byte & 127) << shift;
      shift += 7;
    } while (byte & 128);
    return value;
  }

  function readDelta(): number {
    const value = readUint();
    return (value >>> 1) ^ -(value & 1);
  }

  const shapes: DecodedLandPolygon[] = [];
  const polygonCount = readUint();
  for (let p = 0; p < polygonCount; p += 1) {
    const rings: [number, number][][] = [];
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;

    const ringCount = readUint();
    for (let r = 0; r < ringCount; r += 1) {
      let lonScaled = 0;
      let latScaled = 0;
      const vertexCount = readUint();
      const ring: [number, number][] = [];
      for (let i = 0; i < vertexCount; i += 1) {
        lonScaled += readDelta();
        latScaled += readDelta();
        const [mx, my] = merc(lonScaled / 10000, latScaled / 10000);
        ring.push([mx, my]);
        if (mx < left) left = mx;
        if (mx > right) right = mx;
        if (my < top) top = my;
        if (my > bottom) bottom = my;
      }
      rings.push(ring);
    }
    shapes.push({ rings, bounds: [left, top, right, bottom] });
  }
  return shapes;
}

export function circleAtMerc(lon: number, lat: number, radiusKm: number): [number, number][] {
  const lambda = lon * RAD;
  const phi = lat * RAD;
  const angle = radiusKm / EARTH_KM;
  const sinP = Math.sin(phi);
  const cosP = Math.cos(phi);
  const sa = Math.sin(angle);
  const ca = Math.cos(angle);
  const pts: [number, number][] = [];
  for (let i = 0; i <= 96; i += 1) {
    const bearing = (2 * Math.PI * i) / 96;
    const p = Math.asin(sinP * ca + cosP * sa * Math.cos(bearing));
    const l = lambda + Math.atan2(Math.sin(bearing) * sa * cosP, ca - sinP * Math.sin(p));
    pts.push(merc(l / RAD, p / RAD));
  }
  return pts;
}

export type BaseMapStyle = 'vector' | 'topo' | 'imagery';

export const ESRI_BASEMAPS: Record<
  Exclude<BaseMapStyle, 'vector'>,
  { url: string; credit: string }
> = {
  topo: {
    url: 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile',
    credit: 'Esri, HERE, Garmin, FAO, NOAA, USGS, OSM',
  },
  imagery: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile',
    credit: 'Esri, Vantor, Earthstar Geographics',
  },
};

export const IRAN_GEO_LABELS: {
  waters: Array<{ nameEn: string; nameFa: string; lon: number; lat: number }>;
  neighbors: Array<{ nameEn: string; nameFa: string; lon: number; lat: number }>;
} = {
  waters: [
    { nameEn: 'Caspian Sea', nameFa: 'دریای خزر', lon: 51.1, lat: 40.55 },
    { nameEn: 'Persian Gulf', nameFa: 'خلیج فارس', lon: 51.65, lat: 26.85 },
    { nameEn: 'Gulf of Oman', nameFa: 'دریای عمان', lon: 59.6, lat: 23.8 },
    { nameEn: 'Lake Urmia', nameFa: 'دریاچه ارومیه', lon: 45.39, lat: 37.74 },
  ],
  neighbors: [
    { nameEn: 'Turkey', nameFa: 'ترکیه', lon: 42.2, lat: 39.68 },
    { nameEn: 'Iraq', nameFa: 'عراق', lon: 43.35, lat: 34.31 },
    { nameEn: 'Azerbaijan', nameFa: 'آذربایجان', lon: 47.7, lat: 40.95 },
    { nameEn: 'Turkmenistan', nameFa: 'ترکمنستان', lon: 57.0, lat: 39.45 },
    { nameEn: 'Afghanistan', nameFa: 'افغانستان', lon: 63.65, lat: 33.47 },
    { nameEn: 'Pakistan', nameFa: 'پاکستان', lon: 64.45, lat: 28.45 },
    { nameEn: 'Saudi Arabia', nameFa: 'عربستان سعودی', lon: 46.7, lat: 25.8 },
    { nameEn: 'Armenia', nameFa: 'ارمنستان', lon: 44.66, lat: 40.25 },
  ],
};
