import {
  clamp,
  geoLL,
  gridMerc,
  gridXY,
} from './geoProjection.ts';
import { IRAN_EXPOSURE_DISTRICTS } from './iranData.ts';
import type { ProvinceBoundaryRecord } from './iranGeoData.ts';
import type { ShakeMapProduct } from './types.ts';

export interface KmCenterMeta {
  index: number; // 0..123
  id: string; // e.g. 'Tehran-1'
  number: number; // 1..4
  provinceIndex: number;
  provinceKey: string;
  provinceNameFa: string;
  areaKm2: number;
  centerGx: number;
  centerGy: number;
  centerLonLat: [number, number];
}

export interface KmContourLevel {
  level: number; // MMI integer 4..9
  threshold: number;
  segments: [[number, number], [number, number]][]; // Web Mercator coords
}

export interface KmGridModel {
  eventId: string;
  epicLat: number;
  epicLon: number;
  magnitude: number;
  depthKm: number;
  ex: number;
  ey: number;
  x0: number;
  y0: number;
  w: number;
  h: number;
  radiusKm: number;
  /** 0 = outside Iran provinces, 1..N = KmCenterMeta index + 1 */
  owners: Uint16Array;
  mmi: Float32Array;
  pgaG: Float32Array;
  pgvCms: Float32Array;
  vs30: Uint16Array;
  population: Float32Array;
  ds34Buildings: Float32Array;
  lossMillionUsd: Float32Array;
  fatalities: Float32Array;
  centers: KmCenterMeta[];
}

export interface KmCellInspection {
  gx: number;
  gy: number;
  index: number;
  lat: number;
  lon: number;
  mmi: number;
  pgaG: number;
  pgvCms: number;
  vs30: number;
  populationExposed: number;
  buildingsTotal: number;
  ds34Buildings: number;
  directLossMillionUsd: number;
  expectedFatalities: number;
  center: KmCenterMeta | null;
}

export function buildCentersCatalog(provinces: ProvinceBoundaryRecord[]): KmCenterMeta[] {
  const list: KmCenterMeta[] = [];
  for (let pIdx = 0; pIdx < provinces.length; pIdx += 1) {
    const p = provinces[pIdx];
    for (let z = 0; z < p.services.length; z += 1) {
      const svc = p.services[z];
      list.push({
        index: list.length,
        id: `${p.key}-${z + 1}`,
        number: z + 1,
        provinceIndex: pIdx,
        provinceKey: p.key,
        provinceNameFa: p.name,
        areaKm2: svc.area,
        centerGx: svc.center[0],
        centerGy: svc.center[1],
        centerLonLat: geoLL(svc.center[0], svc.center[1]),
      });
    }
  }
  return list;
}

function scanProvinceZones(
  p: ProvinceBoundaryRecord,
  pCenterStartIndex: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  owners: Uint16Array
): void {
  const [xmin, ymin, xmax, ymax] = p.bounds;
  if (x0 > xmax || x0 + w < xmin || y0 > ymax || y0 + h < ymin) return;

  const lines = new Map<number, number[]>();
  for (const poly of p.rings) {
    for (const ring of poly) {
      for (let k = 1; k < ring.length; k += 1) {
        const a = ring[k - 1];
        const b = ring[k];
        if (a[1] === b[1]) continue;
        const first = Math.max(0, Math.ceil(Math.min(a[1], b[1]) - y0 - 0.5));
        const last = Math.min(h, Math.ceil(Math.max(a[1], b[1]) - y0 - 0.5));
        const dx = (b[0] - a[0]) / (b[1] - a[1]);
        for (let j = first; j < last; j += 1) {
          let row = lines.get(j);
          if (!row) {
            row = [];
            lines.set(j, row);
          }
          row.push(a[0] + (y0 + j + 0.5 - a[1]) * dx);
        }
      }
    }
  }

  const [splitY, northX, southX] = p.cut;
  for (const [y, crossings] of lines) {
    const north = y0 + y + 0.5 >= splitY;
    const baseOffset = north ? 0 : 2;
    const splitCol = Math.ceil((north ? northX : southX) - x0 - 0.5);
    crossings.sort((a, b) => a - b);
    for (let k = 1; k < crossings.length; k += 2) {
      const left = Math.max(0, Math.ceil(crossings[k - 1] - x0 - 0.5));
      const right = Math.min(w, Math.ceil(crossings[k] - x0 - 0.5));
      const mid = Math.min(right, Math.max(left, splitCol));
      if (left < mid) {
        owners.fill(pCenterStartIndex + baseOffset + 1, y * w + left, y * w + mid);
      }
      if (mid < right) {
        owners.fill(pCenterStartIndex + baseOffset + 2, y * w + mid, y * w + right);
      }
    }
  }
}

export interface KmGridInputEvent {
  eventId: string;
  latitude: number;
  longitude: number;
  magnitude: number;
  depthKm: number;
}

/**
 * Builds a continuous 1 km x 1 km Lambert Equal Area hazard, exposure, and 4-zone ownership grid
 * synchronized with the active ShakeMap rupture strike and GMPE attenuation.
 */
export function buildKmGridModel(
  event: KmGridInputEvent,
  shakeMap: ShakeMapProduct,
  provinces: ProvinceBoundaryRecord[]
): KmGridModel {
  const [ex, ey] = gridXY(event.longitude, event.latitude);
  const latHalfKm = Math.max(85, ((shakeMap.bounds.maxLat - shakeMap.bounds.minLat) * 111.1) / 2);
  const margin = clamp(Math.round(latHalfKm), 90, 200);
  const x0 = Math.floor(ex - margin);
  const y0 = Math.floor(ey - margin);
  const w = margin * 2 + 2;
  const h = w;
  const length = w * h;

  const owners = new Uint16Array(length);
  const mmi = new Float32Array(length);
  const pgaG = new Float32Array(length);
  const pgvCms = new Float32Array(length);
  const vs30 = new Uint16Array(length);
  const population = new Float32Array(length);
  const ds34Buildings = new Float32Array(length);
  const lossMillionUsd = new Float32Array(length);
  const fatalities = new Float32Array(length);

  const centers = buildCentersCatalog(provinces);
  let centerCursor = 0;
  for (const p of provinces) {
    scanProvinceZones(p, centerCursor, x0, y0, w, h, owners);
    centerCursor += p.services.length;
  }

  // Project major urban exposure hubs into Lambert coordinates for 1 km Gaussian density
  const urbanGrid = new Float32Array(length);
  const projectedDistricts: Array<{ sx: number; sy: number; vs30Base: number; radiusKm: number; popDensityKm2: number }> = [];
  for (const dist of IRAN_EXPOSURE_DISTRICTS) {
    const [sx, sy] = gridXY(dist.lon, dist.lat);
    if (sx < x0 - 90 || sx > x0 + w + 90 || sy < y0 - 90 || sy > y0 + h + 90) continue;
    const sigma = Math.max(4, dist.radiusKm * 0.35);
    const amplitude = dist.population / (2 * Math.PI * sigma * sigma);
    projectedDistricts.push({
      sx,
      sy,
      vs30Base: dist.vs30Base,
      radiusKm: dist.radiusKm,
      popDensityKm2: amplitude,
    });
    const reach = Math.min(85, Math.ceil(3.5 * sigma));
    const x1 = Math.max(0, Math.floor(sx - x0 - reach));
    const x2 = Math.min(w, Math.ceil(sx - x0 + reach));
    const y1 = Math.max(0, Math.floor(sy - y0 - reach));
    const y2 = Math.min(h, Math.ceil(sy - y0 + reach));
    const inv2Sig2 = 1 / (2 * sigma * sigma);
    for (let j = y1; j < y2; j += 1) {
      const dy = y0 + j + 0.5 - sy;
      const dy2 = dy * dy;
      for (let i = x1; i < x2; i += 1) {
        const dx = x0 + i + 0.5 - sx;
        const val = amplitude * Math.exp(-(dx * dx + dy2) * inv2Sig2);
        if (val >= 1) {
          urbanGrid[j * w + i] += val;
        }
      }
    }
  }

  // Finite fault rupture orientation in Lambert plane
  // Strike deg is clockwise from North (0 = N/Y+, 90 = E/X+)
  const strikeRad = (shakeMap.faultStrikeDeg * Math.PI) / 180;
  const ux = Math.sin(strikeRad);
  const uy = Math.cos(strikeRad);
  const halfL = shakeMap.ruptureLengthKm / 2;
  const mw = event.magnitude;
  const depthSq = event.depthKm * event.depthKm;
  const hFictSq = 36; // 6 km^2 fictitious depth

  const magTermPga = 0.42 * (mw - 5.5) - 0.028 * Math.pow(Math.max(0, mw - 6.2), 2);
  const slopePga = -1.12 - 0.035 * (7.0 - clamp(mw, 4.0, 7.5));
  const pgvBase = 1.94 + 0.56 * (mw - 5.5);
  const r2Limit = margin * margin;

  for (let j = 0; j < h; j += 1) {
    const y = y0 + j + 0.5;
    const dy = y - ey;
    const rowOff = j * w;
    for (let i = 0; i < w; i += 1) {
      const x = x0 + i + 0.5;
      const dx = x - ex;
      if (dx * dx + dy * dy > r2Limit) continue;

      const idx = rowOff + i;
      const proj = clamp(dx * ux + dy * uy, -halfL, halfL);
      const px = dx - proj * ux;
      const py = dy - proj * uy;
      const rRupSq = px * px + py * py + depthSq;
      const rEff = Math.sqrt(rRupSq + hFictSq);

      // Fast smooth Vs30 estimate in Lambert km space
      let vSum = 0;
      let wSum = 0;
      for (let d = 0; d < projectedDistricts.length; d += 1) {
        const pd = projectedDistricts[d];
        const distKm = Math.hypot(x - pd.sx, y - pd.sy);
        if (distKm < pd.radiusKm * 1.35) {
          const wt = 1 / Math.max(6, distKm * Math.sqrt(distKm));
          vSum += pd.vs30Base * wt;
          wSum += wt;
        }
      }
      // Gentle topographic texture modulation
      const siteVar = 1 + 0.07 * Math.sin(x * 0.053 + y * 0.024) + 0.05 * Math.cos(y * 0.077 - x * 0.039);
      const localVs30 = Math.round(
        clamp((wSum > 0 ? (vSum / wSum) * 0.72 + 560 * 0.28 : 560) * siteVar, 220, 760)
      );
      vs30[idx] = localVs30;

      const logVsRatio = Math.log10(localVs30 / 760);
      const log10REff = Math.log10(rEff);
      const log10Pga = clamp(
        0.24 + magTermPga + slopePga * log10REff - 0.0022 * rEff - 0.36 * logVsRatio,
        -4.0,
        0.2
      );
      const pgaVal = Math.pow(10, log10Pga);

      const log10Pgv = clamp(
        pgvBase - 1.04 * log10REff - 0.0017 * rEff - 0.48 * logVsRatio,
        -2.0,
        2.25
      );
      const pgvVal = Math.pow(10, log10Pgv);

      const pgvMmi =
        pgvVal <= 5
          ? 3.78 + 1.47 * Math.log10(Math.max(0.05, pgvVal))
          : 2.89 + 3.16 * Math.log10(pgvVal);
      const pgaCms2 = pgaVal * 980.665;
      const pgaMmi =
        pgaCms2 <= 37
          ? 1.78 + 1.55 * Math.log10(Math.max(0.1, pgaCms2))
          : -1.6 + 3.7 * Math.log10(pgaCms2);
      const mmiVal = clamp(0.62 * pgvMmi + 0.38 * pgaMmi, 1.5, 10.6);

      mmi[idx] = mmiVal;
      pgaG[idx] = pgaVal;
      pgvCms[idx] = pgvVal;

      if (owners[idx] > 0) {
        const ruralDensity = 12 + 8 * (1 + Math.sin(x * 0.12 + y * 0.16));
        const popKm2 = Math.round(urbanGrid[idx] + ruralDensity);
        population[idx] = popKm2;

        if (mmiVal >= 5.2 && popKm2 > 0) {
          const bldKm2 = popKm2 / 3.8;
          const severeRatio = Math.pow(clamp((mmiVal - 5.1) / 5.4, 0, 0.72), 2.35);
          const ds34 = bldKm2 * severeRatio;
          ds34Buildings[idx] = ds34;
          lossMillionUsd[idx] = ds34 * 0.068;
          fatalities[idx] = ds34 * Math.max(0, mmiVal - 6.3) * 0.015;
        }
      }
    }
  }

  return {
    eventId: event.eventId,
    epicLat: event.latitude,
    epicLon: event.longitude,
    magnitude: event.magnitude,
    depthKm: event.depthKm,
    ex,
    ey,
    x0,
    y0,
    w,
    h,
    radiusKm: margin,
    owners,
    mmi,
    pgaG,
    pgvCms,
    vs30,
    population,
    ds34Buildings,
    lossMillionUsd,
    fatalities,
    centers,
  };
}

export function cellAtKm(model: KmGridModel, gx: number, gy: number): KmCellInspection | null {
  const ix = Math.floor(gx) - model.x0;
  const iy = Math.floor(gy) - model.y0;
  if (ix < 0 || iy < 0 || ix >= model.w || iy >= model.h) return null;
  const index = iy * model.w + ix;
  const mmiVal = model.mmi[index];
  if (!mmiVal || mmiVal <= 0) return null;

  const cellGx = model.x0 + ix;
  const cellGy = model.y0 + iy;
  const [lon, lat] = geoLL(cellGx + 0.5, cellGy + 0.5);
  const owner = model.owners[index];
  const center = owner > 0 ? model.centers[owner - 1] ?? null : null;
  const pop = Math.round(model.population[index]);

  return {
    gx: cellGx,
    gy: cellGy,
    index,
    lat: Number(lat.toFixed(4)),
    lon: Number(lon.toFixed(4)),
    mmi: Number(mmiVal.toFixed(2)),
    pgaG: Number(model.pgaG[index].toFixed(4)),
    pgvCms: Number(model.pgvCms[index].toFixed(2)),
    vs30: model.vs30[index],
    populationExposed: pop,
    buildingsTotal: Math.round(pop / 3.8),
    ds34Buildings: Number(model.ds34Buildings[index].toFixed(2)),
    directLossMillionUsd: Number(model.lossMillionUsd[index].toFixed(4)),
    expectedFatalities: Number(model.fatalities[index].toFixed(3)),
    center,
  };
}

/**
 * Generates MMI iso-intensity contour line segments in Web Mercator coordinates via Marching Squares.
 */
export function computeMmiContours(model: KmGridModel, stepKm = 4): KmContourLevel[] {
  const { x0, y0, w, h, mmi } = model;
  const levels: KmContourLevel[] = [];

  for (const level of [4, 5, 6, 7, 8, 9]) {
    const threshold = level - 0.5;
    const segments: [[number, number], [number, number]][] = [];

    for (let j = 0; j < h - stepKm; j += stepKm) {
      for (let i = 0; i < w - stepKm; i += stepKm) {
        const sq: [number, number][] = [
          [i, j],
          [i + stepKm, j],
          [i + stepKm, j + stepKm],
          [i, j + stepKm],
        ];
        const v0 = mmi[sq[0][1] * w + sq[0][0]];
        const v1 = mmi[sq[1][1] * w + sq[1][0]];
        const v2 = mmi[sq[2][1] * w + sq[2][0]];
        const v3 = mmi[sq[3][1] * w + sq[3][0]];
        if (v0 === 0 || v1 === 0 || v2 === 0 || v3 === 0) continue;

        const minV = Math.min(v0, v1, v2, v3);
        const maxV = Math.max(v0, v1, v2, v3);
        if (minV >= threshold || maxV < threshold) continue;

        const vals = [v0, v1, v2, v3];
        const hits: [number, number][] = [];
        for (let e = 0; e < 4; e += 1) {
          const next = (e + 1) % 4;
          const a = vals[e];
          const b = vals[next];
          if ((a >= threshold) === (b >= threshold)) continue;
          const ratio = (threshold - a) / (b - a);
          const [sx, sy] = sq[e];
          const [nx, ny] = sq[next];
          hits.push(gridMerc(x0 + sx + 0.5 + ratio * (nx - sx), y0 + sy + 0.5 + ratio * (ny - sy)));
        }
        for (let k = 1; k < hits.length; k += 2) {
          segments.push([hits[k - 1], hits[k]]);
        }
      }
    }
    if (segments.length > 0) {
      levels.push({ level, threshold, segments });
    }
  }
  return levels;
}
