import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Maximize2, Minus, Plus } from 'lucide-react';
import {
  boundsOf,
  circleAtMerc,
  clamp,
  containsPolygons,
  decodeWorldLandMerc,
  districtIndex,
  ESRI_BASEMAPS,
  geoLL,
  gridMerc,
  gridXY,
  inverseMerc,
  IRAN_GEO_LABELS,
  merc,
  projectPolygons,
  WORLD_MERC_KM,
  type BaseMapStyle,
  type Bounds4,
} from '../core/geoProjection';
import {
  ACTIVE_FAULT_TRACES,
  IRAN_EXPOSURE_DISTRICTS,
  SEISMOTECTONIC_ZONES,
} from '../core/iranData';
import { IRAN_PROVINCE_BOUNDARIES, WORLD_LAND_DATA } from '../core/iranGeoData';
import {
  buildKmGridModel,
  cellAtKm,
  computeMmiContours,
  type KmCellInspection,
  type KmContourLevel,
  type KmGridModel,
} from '../core/kmGridEngine';
import type {
  AlertTier,
  MapLayerType,
  ShakeMapGridCell,
  ShakeMapProduct,
} from '../core/types';
import { formatNum, getAlertTierColors, getMmiRoman, STRINGS, type Lang } from '../i18n';

export interface MapEventMarker {
  eventId: string;
  latitude: number;
  longitude: number;
  magnitude: number;
  depthKm: number;
  regionEn: string;
  regionFa: string;
  alertTier: AlertTier;
  isReplay: boolean;
}

interface IranWebGisMapProps {
  lang: Lang;
  events: MapEventMarker[];
  selectedEventId: string | null;
  onSelectEvent?: (eventId: string) => void;
  activeShakeMap?: ShakeMapProduct | null;
  activeLayer?: MapLayerType;
  zoomToShakeMap?: boolean;
  onCellSelect?: (cell: ShakeMapGridCell) => void;
  selectedCellId?: string | null;
}

interface CameraState {
  x: number;
  y: number;
  scale: number; // px per Mercator km
}

interface HitMarker {
  x: number;
  y: number;
  hit: number;
  id: string;
  kind: 'event' | 'zone';
}

interface TileRecord {
  key: string;
  z: number;
  row: number;
  col: number;
  url: string;
  image: HTMLImageElement;
  state: 'loading' | 'retrying' | 'ready' | 'failed';
  attempts: number;
  maxAttempts: number;
  timer: ReturnType<typeof setTimeout> | null;
}

interface ProjectedLandPath {
  path: Path2D;
  bounds: Bounds4;
}

const ZONE_PALETTE = ['#6366f1', '#0d9488', '#d97706', '#2563eb'];

const MMI_PALETTE_HEX = [
  '#dbeafe',
  '#bfdbfe',
  '#93c5fd',
  '#6ee7b7',
  '#a7f3d0',
  '#fde68a',
  '#fdba74',
  '#f87171',
  '#dc2626',
  '#991b1b',
  '#701a75',
  '#4a044e',
];

const IMPACT_PALETTE_HEX = [
  '#fef3c7',
  '#fde68a',
  '#fdba74',
  '#fb923c',
  '#ef4444',
  '#b91c1c',
  '#7f1d1d',
];

const EXPOSURE_PALETTE_HEX = [
  '#e0f2fe',
  '#bae6fd',
  '#7dd3fc',
  '#38bdf8',
  '#0284c7',
  '#0369a1',
  '#0c4a6e',
];

function hexToRgbTuple(hex: string): [number, number, number] {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16),
  ];
}

const MMI_PALETTE_RGB = MMI_PALETTE_HEX.map(hexToRgbTuple);
const IMPACT_PALETTE_RGB = IMPACT_PALETTE_HEX.map(hexToRgbTuple);
const EXPOSURE_PALETTE_RGB = EXPOSURE_PALETTE_HEX.map(hexToRgbTuple);

function classIndex(value: number, limits: number[]): number {
  let idx = 0;
  while (idx < limits.length && value >= limits[idx]) idx += 1;
  return idx;
}

function getLayerRasterConfig(
  model: KmGridModel,
  layer: MapLayerType
): {
  field: Float32Array;
  limits: number[];
  paletteHex: string[];
  paletteRgb: [number, number, number][];
  alpha: number;
  alwaysOutsideProvince: boolean;
} {
  if (layer === 'mmi') {
    return {
      field: model.mmi,
      limits: [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      paletteHex: MMI_PALETTE_HEX,
      paletteRgb: MMI_PALETTE_RGB,
      alpha: 175,
      alwaysOutsideProvince: true,
    };
  }
  if (layer === 'pga') {
    return {
      field: model.pgaG,
      limits: [0.02, 0.05, 0.1, 0.2, 0.35, 0.55],
      paletteHex: IMPACT_PALETTE_HEX,
      paletteRgb: IMPACT_PALETTE_RGB,
      alpha: 195,
      alwaysOutsideProvince: true,
    };
  }
  if (layer === 'pgv') {
    return {
      field: model.pgvCms,
      limits: [2, 5, 12, 24, 45, 75],
      paletteHex: IMPACT_PALETTE_HEX,
      paletteRgb: IMPACT_PALETTE_RGB,
      alpha: 195,
      alwaysOutsideProvince: true,
    };
  }
  if (layer === 'exposure') {
    return {
      field: model.population,
      limits: [25, 100, 350, 1200, 3500, 8000],
      paletteHex: EXPOSURE_PALETTE_HEX,
      paletteRgb: EXPOSURE_PALETTE_RGB,
      alpha: 205,
      alwaysOutsideProvince: false,
    };
  }
  if (layer === 'damage') {
    return {
      field: model.ds34Buildings,
      limits: [0.5, 2, 8, 25, 75, 200],
      paletteHex: IMPACT_PALETTE_HEX,
      paletteRgb: IMPACT_PALETTE_RGB,
      alpha: 210,
      alwaysOutsideProvince: false,
    };
  }
  if (layer === 'loss') {
    return {
      field: model.lossMillionUsd,
      limits: [0.02, 0.1, 0.4, 1.5, 5, 15],
      paletteHex: IMPACT_PALETTE_HEX,
      paletteRgb: IMPACT_PALETTE_RGB,
      alpha: 210,
      alwaysOutsideProvince: false,
    };
  }
  return {
    field: model.fatalities,
    limits: [0.05, 0.2, 0.6, 2, 6, 15],
    paletteHex: IMPACT_PALETTE_HEX,
    paletteRgb: IMPACT_PALETTE_RGB,
    alpha: 215,
    alwaysOutsideProvince: false,
  };
}

// Precompute Natural Earth 1:10m land shapes, Iranian provinces, and 4 response zones per province
const PROVINCE_PROJ = IRAN_PROVINCE_BOUNDARIES.map((p) => projectPolygons(p.rings, gridMerc));
const PROVINCE_CENTROID_MERC = IRAN_PROVINCE_BOUNDARIES.map((p) => gridMerc(p.label[0], p.label[1]));
const IRAN_MERC_BOUNDS = boundsOf(PROVINCE_PROJ.flatMap((p) => p.rings));

const ZONE_PROJ = IRAN_PROVINCE_BOUNDARIES.flatMap((p) =>
  p.services.map((s) => ({
    provinceKey: p.key,
    provinceNameFa: p.name,
    area: s.area,
    centerMerc: gridMerc(s.center[0], s.center[1]),
    proj: projectPolygons(s.rings, gridMerc),
  }))
);

const FAULT_PROJ = ACTIVE_FAULT_TRACES.map((f) => ({
  ...f,
  pts: f.coords.map(([lon, lat]) => merc(lon, lat)),
}));

const SEISMIC_ZONE_PROJ = SEISMOTECTONIC_ZONES.map((z) => ({
  ...z,
  pts: z.polygon.map(([lon, lat]) => merc(lon, lat)),
}));

const CITY_PROJ = IRAN_EXPOSURE_DISTRICTS.map((d) => ({
  ...d,
  xy: merc(d.lon, d.lat),
})).sort((a, b) => b.population - a.population);

let cachedLandPaths: ProjectedLandPath[] | null = null;
function getLandPaths(): ProjectedLandPath[] {
  if (cachedLandPaths) return cachedLandPaths;
  const decoded = decodeWorldLandMerc(WORLD_LAND_DATA);
  cachedLandPaths = decoded.map((shape) => {
    const path = new Path2D();
    for (const ring of shape.rings) {
      for (let i = 0; i < ring.length; i += 1) {
        const [x, y] = ring[i];
        if (i === 0) path.moveTo(x, y);
        else path.lineTo(x, y);
      }
      path.closePath();
    }
    return { path, bounds: shape.bounds };
  });
  return cachedLandPaths;
}

export const IranWebGisMap: React.FC<IranWebGisMapProps> = ({
  lang,
  events,
  selectedEventId,
  onSelectEvent,
  activeShakeMap,
  activeLayer = 'mmi',
  zoomToShakeMap = false,
  onCellSelect,
  selectedCellId,
}) => {
  const t = STRINGS[lang];

  const [baseMap, setBaseMap] = useState<BaseMapStyle>('vector');
  const [scopeProvinceKey, setScopeProvinceKey] = useState<string>('');
  const [showResponseZones, setShowResponseZones] = useState<boolean>(true);
  const [showContours, setShowContours] = useState<boolean>(true);
  const [showFaults, setShowFaults] = useState<boolean>(true);
  const [showSeismicZones, setShowSeismicZones] = useState<boolean>(false);
  const [showCities, setShowCities] = useState<boolean>(true);

  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [inspectedKmCell, setInspectedKmCell] = useState<KmCellInspection | null>(null);
  const [hoveredKmCell, setHoveredKmCell] = useState<KmCellInspection | null>(null);
  const [cursorInfo, setCursorInfo] = useState<{
    lat: number;
    lon: number;
    provinceKey?: string;
    provinceNameFa?: string;
    zoneNumber?: number;
  } | null>(null);
  const [tileStatusMsg, setTileStatusMsg] = useState<string>('');
  const [onlineTilesVisible, setOnlineTilesVisible] = useState<boolean>(false);
  const [isDarkTheme, setIsDarkTheme] = useState<boolean>(() =>
    typeof document !== 'undefined' ? document.documentElement.classList.contains('dark') : false
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const tilePaneRef = useRef<HTMLDivElement | null>(null);

  const cameraRef = useRef<CameraState | null>(null);
  const baseFrameKeyRef = useRef<string>('');
  const hitMarkersRef = useRef<HitMarker[]>([]);
  const tilesRef = useRef<Map<string, TileRecord>>(new Map());
  const tilesetRef = useRef<BaseMapStyle>('vector');
  const onlineVisibleRef = useRef<boolean>(false);
  const dragRef = useRef<{
    x: number;
    y: number;
    origin: CameraState;
    moved: boolean;
  } | null>(null);
  const rafRef = useRef<number | null>(null);
  const rasterCacheRef = useRef<
    Map<
      string,
      {
        canvas: HTMLCanvasElement;
        x: number;
        y: number;
        w: number;
        h: number;
      }
    >
  >(new Map());

  // Sync with <html class="dark"> changes
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      const dark = document.documentElement.classList.contains('dark');
      setIsDarkTheme(dark);
      baseFrameKeyRef.current = '';
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  const selectedEventMarker = useMemo(
    () => events.find((e) => e.eventId === selectedEventId) ?? events[0] ?? null,
    [events, selectedEventId]
  );

  // Build continuous 1 km x 1 km Lambert Equal Area hazard & impact grid for the active ShakeMap
  const kmModel: KmGridModel | null = useMemo(() => {
    if (!activeShakeMap || !selectedEventMarker) return null;
    rasterCacheRef.current.clear();
    return buildKmGridModel(
      {
        eventId: selectedEventMarker.eventId,
        latitude: selectedEventMarker.latitude,
        longitude: selectedEventMarker.longitude,
        magnitude: selectedEventMarker.magnitude,
        depthKm: selectedEventMarker.depthKm,
      },
      activeShakeMap,
      IRAN_PROVINCE_BOUNDARIES
    );
  }, [activeShakeMap, selectedEventMarker]);

  const contours: KmContourLevel[] = useMemo(() => {
    if (!kmModel) return [];
    return computeMmiContours(kmModel, 4);
  }, [kmModel]);

  useEffect(() => {
    setInspectedKmCell(null);
    setHoveredKmCell(null);
  }, [activeShakeMap?.productId]);

  // Compute target fit camera from bounds
  const computeCameraForBounds = useCallback((bounds: Bounds4, width: number, height: number): CameraState => {
    const [x0, y0, x1, y1] = bounds;
    const insetX = zoomToShakeMap ? 58 : 36;
    const insetY = zoomToShakeMap ? 52 : 32;
    const scale = clamp(
      Math.min(
        Math.max(120, width - insetX) / Math.max(6, x1 - x0),
        Math.max(120, height - insetY) / Math.max(6, y1 - y0)
      ),
      0.08,
      110
    );
    return {
      x: (x0 + x1) / 2,
      y: (y0 + y1) / 2,
      scale,
    };
  }, [zoomToShakeMap]);

  const getDefaultBounds = useCallback((): Bounds4 => {
    if (scopeProvinceKey) {
      const pIdx = IRAN_PROVINCE_BOUNDARIES.findIndex((p) => p.key === scopeProvinceKey);
      if (pIdx >= 0) return PROVINCE_PROJ[pIdx].bounds;
    }
    if (zoomToShakeMap && kmModel) {
      const circle = circleAtMerc(kmModel.epicLon, kmModel.epicLat, kmModel.radiusKm);
      return boundsOf([[circle]]);
    }
    return IRAN_MERC_BOUNDS;
  }, [scopeProvinceKey, zoomToShakeMap, kmModel]);

  const fitCamera = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || canvas.clientWidth < 1 || canvas.clientHeight < 1) return;
    cameraRef.current = computeCameraForBounds(
      getDefaultBounds(),
      canvas.clientWidth,
      canvas.clientHeight
    );
    baseFrameKeyRef.current = '';
  }, [computeCameraForBounds, getDefaultBounds]);

  // Re-fit when scope province or explicit zoomToShakeMap event changes
  useEffect(() => {
    fitCamera();
  }, [scopeProvinceKey, zoomToShakeMap, activeShakeMap?.productId]);

  const discardTile = useCallback((tile: TileRecord) => {
    tilesRef.current.delete(tile.key);
    if (tile.timer) clearTimeout(tile.timer);
    if (tile.state !== 'ready') {
      tile.image.removeAttribute('src');
    }
    tile.image.remove();
  }, []);

  const clearAllTiles = useCallback(() => {
    for (const tile of Array.from(tilesRef.current.values())) {
      discardTile(tile);
    }
    onlineVisibleRef.current = false;
    setOnlineTilesVisible(false);
  }, [discardTile]);

  // Offscreen reprojected raster (Mercator bitmap generated from 1 km Lambert cells)
  const getMercatorRaster = useCallback(
    (model: KmGridModel, layer: MapLayerType, provinceKey: string) => {
      const cacheKey = `${model.eventId}:${layer}:${provinceKey || 'ALL'}`;
      const existing = rasterCacheRef.current.get(cacheKey);
      if (existing) return existing;

      const spec = getLayerRasterConfig(model, layer);
      const { x0, y0, w, h, mmi, owners, centers } = model;
      const corners: [number, number][] = [];
      for (let i = 0; i <= 4; i += 1) {
        const u = i / 4;
        corners.push(
          gridMerc(x0 + w * u, y0),
          gridMerc(x0 + w * u, y0 + h),
          gridMerc(x0, y0 + h * u),
          gridMerc(x0 + w, y0 + h * u)
        );
      }
      const [ax, ay, bx, by] = boundsOf([[corners]]);
      const resolution = 0.95; // ~0.95 Mercator km per raster pixel
      const width = Math.max(1, Math.ceil((bx - ax) / resolution));
      const height = Math.max(1, Math.ceil((by - ay) / resolution));
      const offscreen = document.createElement('canvas');
      offscreen.width = width;
      offscreen.height = height;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return null;

      const imgData = ctx.createImageData(width, height);
      const pixels = imgData.data;

      const LAT0_RAD_L = (32 * Math.PI) / 180;
      const LON0_RAD_L = (53 * Math.PI) / 180;
      const S0 = Math.sin(LAT0_RAD_L);
      const C0 = Math.cos(LAT0_RAD_L);
      const R_EARTH = 6371.0088;

      const sn = new Float32Array(width);
      const cs = new Float32Array(width);
      for (let i = 0; i < width; i += 1) {
        const lambda = (ax + (i + 0.5) * resolution) / R_EARTH - LON0_RAD_L;
        sn[i] = Math.sin(lambda);
        cs[i] = Math.cos(lambda);
      }

      for (let j = 0; j < height; j += 1) {
        const phi = Math.atan(Math.sinh(-(ay + (j + 0.5) * resolution) / R_EARTH));
        const sinP = Math.sin(phi);
        const cosP = Math.cos(phi);
        const a = 1 + S0 * sinP;
        const b = C0 * cosP;
        const c = C0 * sinP;
        const d = S0 * cosP;

        for (let i = 0; i < width; i += 1) {
          const k = R_EARTH * Math.sqrt(2 / (a + b * cs[i]));
          const ix = Math.floor(k * cosP * sn[i]) - x0;
          const iy = Math.floor(k * (c - d * cs[i])) - y0;
          if (ix < 0 || iy < 0 || ix >= w || iy >= h) continue;

          const cellIdx = iy * w + ix;
          const val = spec.field[cellIdx];
          if (val <= 0 || mmi[cellIdx] <= 0) continue;

          const ownerIdx = owners[cellIdx];
          const center = ownerIdx > 0 ? centers[ownerIdx - 1] : null;
          if (provinceKey) {
            if (!center || center.provinceKey !== provinceKey) continue;
          } else if (!spec.alwaysOutsideProvince && !center) {
            continue;
          }

          const rgb = spec.paletteRgb[classIndex(val, spec.limits)];
          const offset = (j * width + i) * 4;
          pixels[offset] = rgb[0];
          pixels[offset + 1] = rgb[1];
          pixels[offset + 2] = rgb[2];
          pixels[offset + 3] =
            layer === 'mmi' ? Math.round(spec.alpha * (val < 3 ? 0.45 : 0.85)) : spec.alpha;
        }
      }

      ctx.putImageData(imgData, 0, 0);
      const entry = {
        canvas: offscreen,
        x: ax,
        y: ay,
        w: width * resolution,
        h: height * resolution,
      };
      if (rasterCacheRef.current.size >= 4) {
        const oldestKey = rasterCacheRef.current.keys().next().value;
        if (oldestKey) rasterCacheRef.current.delete(oldestKey);
      }
      rasterCacheRef.current.set(cacheKey, entry);
      return entry;
    },
    []
  );

  // Tile management for Esri Topo / World Imagery
  const syncTiles = useCallback(() => {
    const tilePane = tilePaneRef.current;
    const canvas = overlayCanvasRef.current;
    const cam = cameraRef.current;
    if (!tilePane || !canvas || !cam) return;

    if (tilesetRef.current !== baseMap) {
      clearAllTiles();
      tilesetRef.current = baseMap;
    }

    if (baseMap === 'vector') {
      tilePane.hidden = true;
      setOnlineTilesVisible(false);
      setTileStatusMsg('');
      return;
    }

    tilePane.hidden = false;
    const config = ESRI_BASEMAPS[baseMap];
    const width = canvas.clientWidth;
    const height = canvas.clientHeight;
    if (width < 1 || height < 1) return;

    const z = clamp(Math.floor(Math.log2((cam.scale * WORLD_MERC_KM) / 256)), 3, 17);
    const tileWorldSize = WORLD_MERC_KM / 2 ** z;
    const tilePx = tileWorldSize * cam.scale;
    const cx = (cam.x + WORLD_MERC_KM / 2) / tileWorldSize;
    const cy = (cam.y + WORLD_MERC_KM / 2) / tileWorldSize;

    const colStart = Math.floor(cx - width / (2 * tilePx));
    const colEnd = Math.ceil(cx + width / (2 * tilePx)) - 1;
    const rowStart = Math.max(0, Math.floor(cy - height / (2 * tilePx)));
    const rowEnd = Math.min(2 ** z - 1, Math.ceil(cy + height / (2 * tilePx)) - 1);

    const requestOrFetchTile = (tz: number, row: number, col: number, maxAttempts: number): TileRecord => {
      const key = `${tz}/${row}/${col}`;
      let tile = tilesRef.current.get(key);
      if (!tile) {
        const wraps = 2 ** tz;
        const wrapped = ((col % wraps) + wraps) % wraps;
        const url = `${config.url}/${tz}/${row}/${wrapped}?blankTile=false`;
        const img = document.createElement('img');
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.style.position = 'absolute';
        img.style.pointerEvents = 'none';
        img.style.maxWidth = 'none';
        img.hidden = true;
        tile = {
          key,
          z: tz,
          row,
          col,
          url,
          image: img,
          state: 'failed',
          attempts: 0,
          maxAttempts,
          timer: null,
        };
        tilesRef.current.set(key, tile);
      }

      tile.maxAttempts = Math.max(tile.maxAttempts, maxAttempts);
      if (tile.state === 'failed' && tile.attempts < tile.maxAttempts) {
        const currentTile = tile;
        const startLoad = () => {
          if (tilesetRef.current !== baseMap || tilesRef.current.get(currentTile.key) !== currentTile) return;
          currentTile.state = 'loading';
          currentTile.attempts += 1;
          const img = currentTile.image;
          if (!img.parentElement && tilePaneRef.current) {
            tilePaneRef.current.appendChild(img);
          }

          const onFail = () => {
            if (tilesRef.current.get(currentTile.key) !== currentTile) return;
            if (currentTile.timer) clearTimeout(currentTile.timer);
            currentTile.state = currentTile.attempts < currentTile.maxAttempts ? 'retrying' : 'failed';
            img.removeAttribute('src');
            currentTile.timer =
              currentTile.state === 'retrying'
                ? setTimeout(startLoad, 1100)
                : null;
            scheduleDraw(true);
          };

          img.onload = () => {
            if (tilesRef.current.get(currentTile.key) !== currentTile) return;
            if (currentTile.timer) clearTimeout(currentTile.timer);
            currentTile.timer = null;
            currentTile.state = 'ready';
            scheduleDraw(true);
          };
          img.onerror = onFail;
          currentTile.timer = setTimeout(onFail, 10000);
          img.src = currentTile.url;
        };
        startLoad();
      }
      return tile;
    };

    const selectedKeys = new Set<string>();
    const parentKeys = new Set<string>();
    let readyCount = 0;
    let pendingCount = 0;

    for (let row = rowStart; row <= rowEnd; row += 1) {
      for (let col = colStart; col <= colEnd; col += 1) {
        const tile = requestOrFetchTile(z, row, col, 2);
        selectedKeys.add(tile.key);
        if (tile.state === 'ready') {
          readyCount += 1;
          continue;
        }
        if (tile.state !== 'failed') pendingCount += 1;
        for (let step = 1; step <= 2 && step <= z; step += 1) {
          const div = 2 ** step;
          const parent = requestOrFetchTile(z - step, Math.floor(row / div), Math.floor(col / div), 1);
          if (!parentKeys.has(parent.key)) {
            parentKeys.add(parent.key);
            if (parent.state === 'loading' || parent.state === 'retrying') pendingCount += 1;
          }
          if (parent.state !== 'failed') break;
        }
      }
    }

    let anyVisible = false;
    const inactive: TileRecord[] = [];
    const dpr = window.devicePixelRatio || 1;
    const snap = (v: number) => Math.round(v * dpr) / dpr;

    for (const tile of tilesRef.current.values()) {
      const current = selectedKeys.has(tile.key);
      const needed = current || parentKeys.has(tile.key);
      if (!needed && tile.state !== 'ready') {
        discardTile(tile);
        continue;
      }
      if (!needed) inactive.push(tile);
      const ts = WORLD_MERC_KM / 2 ** tile.z;
      const side = ts * cam.scale;
      const left = width / 2 + (tile.col * ts - WORLD_MERC_KM / 2 - cam.x) * cam.scale;
      const top = height / 2 + (tile.row * ts - WORLD_MERC_KM / 2 - cam.y) * cam.scale;
      const overlaps = left < width && top < height && left + side > 0 && top + side > 0;
      const visible = tile.state === 'ready' && overlaps && (current || readyCount < selectedKeys.size);
      tile.image.hidden = !visible;
      if (!visible) continue;
      anyVisible = true;
      const px = snap(left);
      const py = snap(top);
      tile.image.style.left = `${px}px`;
      tile.image.style.top = `${py}px`;
      tile.image.style.width = `${snap(left + side) - px}px`;
      tile.image.style.height = `${snap(top + side) - py}px`;
      tile.image.style.zIndex = current ? '10' : String(Math.max(1, 8 - Math.abs(z - tile.z)));
    }

    for (const tile of inactive.slice(0, Math.max(0, inactive.length - 100))) {
      discardTile(tile);
    }

    onlineVisibleRef.current = anyVisible;
    setOnlineTilesVisible(anyVisible);
    if (readyCount < selectedKeys.size) {
      if (pendingCount > 0) {
        setTileStatusMsg(lang === 'fa' ? 'در حال بارگذاری لایه نقشه...' : 'Loading Esri map tiles...');
      } else {
        setTileStatusMsg(
          anyVisible
            ? lang === 'fa'
              ? 'بخشی از کاشی‌های آنلاین در دسترس نیست'
              : 'Partial online tiles unavailable'
            : lang === 'fa'
              ? 'لایه آنلاین در دسترس نیست · نمایش وکتور آفلاین'
              : 'Online tiles unavailable · Offline Natural Earth vector active'
        );
      }
    } else {
      setTileStatusMsg('');
    }
  }, [baseMap, clearAllTiles, discardTile, lang]);

  // Core Dual-Canvas render pass
  const drawNow = useCallback(() => {
    const baseCanvas = baseCanvasRef.current;
    const overlayCanvas = overlayCanvasRef.current;
    if (!baseCanvas || !overlayCanvas) return;

    const width = overlayCanvas.clientWidth;
    const height = overlayCanvas.clientHeight;
    if (width < 1 || height < 1) return;

    if (!cameraRef.current) {
      cameraRef.current = computeCameraForBounds(getDefaultBounds(), width, height);
    }
    const cam = cameraRef.current;

    syncTiles();

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (baseCanvas.width !== targetW || baseCanvas.height !== targetH) {
      baseCanvas.width = targetW;
      baseCanvas.height = targetH;
      baseFrameKeyRef.current = '';
    }
    if (overlayCanvas.width !== targetW || overlayCanvas.height !== targetH) {
      overlayCanvas.width = targetW;
      overlayCanvas.height = targetH;
    }

    const scale = cam.scale;
    const ox = width / 2 - cam.x * scale;
    const oy = height / 2 - cam.y * scale;
    const screen = (mx: number, my: number): [number, number] => [mx * scale + ox, my * scale + oy];
    const fromScreen = (sx: number, sy: number): [number, number] => [(sx - ox) / scale, (sy - oy) / scale];
    const viewport: Bounds4 = [...fromScreen(0, 0), ...fromScreen(width, height)];
    const onScreen = ([x0, y0, x1, y1]: Bounds4) =>
      x0 < viewport[2] && x1 > viewport[0] && y0 < viewport[3] && y1 > viewport[1];

    const online = onlineVisibleRef.current;
    const isSat = online && baseMap === 'imagery';
    const fontFamily = lang === 'fa' ? 'Vazirmatn, sans-serif' : 'Plus Jakarta Sans, sans-serif';

    // 1. Base Canvas (Ocean, Natural Earth 1:10m land polygons, 31 Iranian provinces, Lat/Lon grid)
    const nextBaseKey = `${cam.x.toFixed(3)}:${cam.y.toFixed(3)}:${scale.toFixed(4)}:${width}:${height}:${dpr}:${isDarkTheme}`;
    if (baseFrameKeyRef.current !== nextBaseKey) {
      baseFrameKeyRef.current = nextBaseKey;
      const bctx = baseCanvas.getContext('2d');
      if (bctx) {
        bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const grad = bctx.createLinearGradient(0, 0, width, height);
        if (isDarkTheme) {
          grad.addColorStop(0, '#0a1622');
          grad.addColorStop(1, '#0e1d2c');
        } else {
          grad.addColorStop(0, '#dbe9ec');
          grad.addColorStop(1, '#e6f0f2');
        }
        bctx.fillStyle = grad;
        bctx.fillRect(0, 0, width, height);

        // Natural Earth 1:10m world land polygons with horizontal wrapping
        const landPaths = getLandPaths();
        const firstCopy = Math.floor((viewport[0] + WORLD_MERC_KM / 2) / WORLD_MERC_KM);
        const lastCopy = Math.floor((viewport[2] + WORLD_MERC_KM / 2) / WORLD_MERC_KM);
        for (let copy = firstCopy; copy <= lastCopy; copy += 1) {
          const offset = copy * WORLD_MERC_KM;
          bctx.save();
          bctx.transform(scale, 0, 0, scale, ox + offset * scale, oy);
          bctx.fillStyle = isDarkTheme ? '#131d29' : '#f1eef0';
          bctx.strokeStyle = isDarkTheme ? '#243447' : '#ccc4cd';
          bctx.lineWidth = 0.8 / scale;
          bctx.lineJoin = 'round';
          for (let i = 0; i < landPaths.length; i += 1) {
            const { path, bounds: lb } = landPaths[i];
            if (
              lb[0] + offset >= viewport[2] ||
              lb[2] + offset <= viewport[0] ||
              lb[1] >= viewport[3] ||
              lb[3] <= viewport[1]
            ) {
              continue;
            }
            bctx.fill(path, 'evenodd');
            bctx.stroke(path);
          }
          bctx.restore();
        }

        // All 31 Iranian provinces base fill & borders
        for (let i = 0; i < PROVINCE_PROJ.length; i += 1) {
          const b = PROVINCE_PROJ[i];
          if (!onScreen(b.bounds)) continue;
          bctx.beginPath();
          for (const poly of b.rings) {
            for (const ring of poly) {
              for (let k = 0; k < ring.length; k += 1) {
                const [px, py] = screen(ring[k][0], ring[k][1]);
                if (k === 0) bctx.moveTo(px, py);
                else bctx.lineTo(px, py);
              }
              bctx.closePath();
            }
          }
          bctx.fillStyle = isDarkTheme ? '#1a2634' : '#fdf8f2';
          bctx.fill('evenodd');
          bctx.strokeStyle = isDarkTheme ? '#3b4e63' : '#bfa7b0';
          bctx.lineWidth = 0.95;
          bctx.stroke();
        }

        // Adaptive Lat/Lon graticules
        const minLL = inverseMerc(viewport[0], viewport[3]);
        const maxLL = inverseMerc(viewport[2], viewport[1]);
        const sep = scale < 0.55 ? 3 : scale < 2 ? 1 : scale < 8 ? 0.25 : 0;
        if (sep > 0) {
          bctx.strokeStyle = isDarkTheme ? 'rgba(148, 163, 184, 0.14)' : 'rgba(100, 116, 139, 0.22)';
          bctx.lineWidth = 0.65;
          bctx.setLineDash([2, 5]);
          for (let lon = Math.ceil(minLL[0] / sep) * sep; lon < maxLL[0]; lon += sep) {
            const mx = merc(lon, 0)[0] * scale + ox;
            bctx.beginPath();
            bctx.moveTo(mx, 0);
            bctx.lineTo(mx, height);
            bctx.stroke();
          }
          for (let lat = Math.ceil(minLL[1] / sep) * sep; lat < maxLL[1]; lat += sep) {
            const my = merc(0, lat)[1] * scale + oy;
            bctx.beginPath();
            bctx.moveTo(0, my);
            bctx.lineTo(width, my);
            bctx.stroke();
          }
          bctx.setLineDash([]);
        }
      }
    }

    // 2. Foreground Overlay Canvas
    const ctx = overlayCanvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const markers: HitMarker[] = [];
    hitMarkersRef.current = markers;

    const drawPolys = (
      rings: [number, number][][][],
      bounds: Bounds4,
      fill: string | null,
      stroke: string | null,
      lineWidth = 1,
      dash: number[] = []
    ) => {
      if (!onScreen(bounds)) return;
      ctx.beginPath();
      for (const poly of rings) {
        for (const ring of poly) {
          for (let i = 0; i < ring.length; i += 1) {
            const [px, py] = screen(ring[i][0], ring[i][1]);
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
          }
          ctx.closePath();
        }
      }
      if (fill) {
        ctx.fillStyle = fill;
        ctx.fill('evenodd');
      }
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = lineWidth;
        ctx.setLineDash(dash);
        ctx.stroke();
        ctx.setLineDash([]);
      }
    };

    const drawCaption = (
      label: string,
      px: number,
      py: number,
      opts: { size?: number; color?: string; weight?: number; halo?: string } = {}
    ) => {
      const {
        size = 11.5,
        color = isSat || isDarkTheme ? '#f1f5f9' : '#1e293b',
        weight = 600,
        halo = isSat ? '#0f172acc' : isDarkTheme ? '#0b1420dd' : '#fffffff2',
      } = opts;
      ctx.save();
      ctx.direction = lang === 'fa' ? 'rtl' : 'ltr';
      ctx.font = `${weight} ${size}px ${fontFamily}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      ctx.lineWidth = 3;
      if (halo) {
        ctx.strokeStyle = halo;
        ctx.strokeText(label, px, py);
      }
      ctx.fillStyle = color;
      ctx.fillText(label, px, py);
      ctx.restore();
    };

    // 2a. Seismotectonic Zones (optional overlay)
    if (showSeismicZones) {
      for (const z of SEISMIC_ZONE_PROJ) {
        ctx.beginPath();
        for (let i = 0; i < z.pts.length; i += 1) {
          const [px, py] = screen(z.pts[i][0], z.pts[i][1]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(31, 122, 130, 0.08)';
        ctx.fill();
        ctx.strokeStyle = isSat ? 'rgba(94, 234, 212, 0.65)' : 'rgba(31, 122, 130, 0.4)';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }
    }

    // 2b. ShakeMap Raster OR Individual 1 km x 1 km Lambert Cells when Zoomed In
    if (kmModel) {
      const spec = getLayerRasterConfig(kmModel, activeLayer);
      if (scale >= 7) {
        const gCorners = [
          gridXY(...inverseMerc(viewport[0], viewport[1])),
          gridXY(...inverseMerc(viewport[2], viewport[1])),
          gridXY(...inverseMerc(viewport[0], viewport[3])),
          gridXY(...inverseMerc(viewport[2], viewport[3])),
        ];
        const [lx, ly, hx, hy] = boundsOf([[gCorners]]);
        const x1 = Math.max(kmModel.x0, Math.floor(lx) - 1);
        const x2 = Math.min(kmModel.x0 + kmModel.w, Math.ceil(hx) + 1);
        const y1 = Math.max(kmModel.y0, Math.floor(ly) - 1);
        const y2 = Math.min(kmModel.y0 + kmModel.h, Math.ceil(hy) + 1);

        for (let gy = y1; gy < y2; gy += 1) {
          for (let gx = x1; gx < x2; gx += 1) {
            const idx = (gy - kmModel.y0) * kmModel.w + (gx - kmModel.x0);
            if (kmModel.mmi[idx] <= 0) continue;
            const ownerIdx = kmModel.owners[idx];
            const center = ownerIdx > 0 ? kmModel.centers[ownerIdx - 1] : null;
            if (scopeProvinceKey) {
              if (!center || center.provinceKey !== scopeProvinceKey) continue;
            } else if (!spec.alwaysOutsideProvince && !center) {
              continue;
            }

            const v = spec.field[idx];
            const colorHex = spec.paletteHex[classIndex(v, spec.limits)];
            const corners = [
              gridMerc(gx, gy),
              gridMerc(gx + 1, gy),
              gridMerc(gx + 1, gy + 1),
              gridMerc(gx, gy + 1),
            ];
            ctx.beginPath();
            for (let k = 0; k < 4; k += 1) {
              const [px, py] = screen(corners[k][0], corners[k][1]);
              if (k === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            if (v > 0) {
              ctx.fillStyle = `${colorHex}${activeLayer === 'mmi' ? 'a6' : 'cc'}`;
              ctx.fill();
            }
            ctx.strokeStyle = isSat ? 'rgba(255,255,255,0.34)' : 'rgba(51,65,85,0.28)';
            ctx.lineWidth = 0.6;
            ctx.stroke();
          }
        }
      } else {
        const raster = getMercatorRaster(kmModel, activeLayer, scopeProvinceKey);
        if (raster) {
          const [rx, ry] = screen(raster.x, raster.y);
          ctx.save();
          ctx.imageSmoothingEnabled = activeLayer !== 'mmi';
          ctx.drawImage(raster.canvas, rx, ry, raster.w * scale, raster.h * scale);
          ctx.restore();
        }
      }
    }

    // 2c. Province boundaries when online tiles are active (so borders stay sharp over satellite/topo)
    if (online) {
      for (let i = 0; i < PROVINCE_PROJ.length; i += 1) {
        const p = PROVINCE_PROJ[i];
        const isScoped = IRAN_PROVINCE_BOUNDARIES[i].key === scopeProvinceKey;
        drawPolys(
          p.rings,
          p.bounds,
          null,
          isScoped ? '#f59e0b' : isSat ? 'rgba(255,255,255,0.45)' : 'rgba(71,85,105,0.55)',
          isScoped ? 2.1 : 0.9
        );
      }
    } else if (scopeProvinceKey) {
      const pIdx = IRAN_PROVINCE_BOUNDARIES.findIndex((p) => p.key === scopeProvinceKey);
      if (pIdx >= 0) {
        drawPolys(
          PROVINCE_PROJ[pIdx].rings,
          PROVINCE_PROJ[pIdx].bounds,
          null,
          '#d97706',
          2.0
        );
      }
    }

    // 2d. 4 Partitioned Response Zones per Province
    if (showResponseZones) {
      const zLen = ZONE_PROJ.length;
      for (let idx = 0; idx < zLen; idx += 1) {
        const z = ZONE_PROJ[idx];
        const zoneNumber = (idx % 4) + 1;
        const zoneId = `${z.provinceKey}-${zoneNumber}`;
        if (scopeProvinceKey && z.provinceKey !== scopeProvinceKey) continue;
        if (!onScreen(z.proj.bounds)) continue;

        const isFocused = selectedZoneId === zoneId;
        const zoneHex = ZONE_PALETTE[zoneNumber - 1];
        const fill = isFocused
          ? `${zoneHex}42`
          : !kmModel && scale >= 0.4
            ? `${zoneHex}18`
            : null;
        const stroke = isFocused
          ? '#be123c'
          : isSat
            ? 'rgba(248, 250, 252, 0.58)'
            : `${zoneHex}a8`;

        drawPolys(
          z.proj.rings,
          z.proj.bounds,
          fill,
          stroke,
          isFocused ? 2.2 : 0.95,
          isFocused ? [] : [4, 3]
        );

        if (scale >= 0.65 || scopeProvinceKey || isFocused) {
          const [zx, zy] = screen(z.centerMerc[0], z.centerMerc[1]);
          if (zx >= -10 && zx <= width + 10 && zy >= -10 && zy <= height + 10) {
            ctx.beginPath();
            ctx.arc(zx, zy, isFocused ? 5.5 : 3.4, 0, Math.PI * 2);
            ctx.fillStyle = isFocused ? '#be123c' : zoneHex;
            ctx.fill();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.2;
            ctx.stroke();
            markers.push({ x: zx, y: zy, hit: 8, id: zoneId, kind: 'zone' });

            if (isFocused || scale >= 1.35 || scopeProvinceKey) {
              drawCaption(
                lang === 'fa' ? `منطقه ${formatNum(zoneNumber, lang)}` : `Z${zoneNumber}`,
                zx,
                zy - 10,
                { size: 10, weight: 600 }
              );
            }
          }
        }
      }
    }

    // 2e. MMI Iso-Intensity Contour Lines
    if (kmModel && showContours && scale < 9 && contours.length > 0) {
      for (const { level, segments } of contours) {
        ctx.strokeStyle =
          level >= 7
            ? isSat
              ? 'rgba(254, 202, 202, 0.85)'
              : 'rgba(153, 27, 27, 0.72)'
            : isSat
              ? 'rgba(226, 232, 240, 0.75)'
              : 'rgba(30, 58, 138, 0.52)';
        ctx.lineWidth = level >= 7 ? 1.1 : 0.78;
        ctx.beginPath();
        for (let i = 0; i < segments.length; i += 1) {
          const [[x1, y1], [x2, y2]] = segments[i];
          const [px1, py1] = screen(x1, y1);
          const [px2, py2] = screen(x2, y2);
          ctx.moveTo(px1, py1);
          ctx.lineTo(px2, py2);
        }
        ctx.stroke();

        // Annotate midpoint of prominent contours
        if (segments.length >= 6 && scale >= 0.45) {
          const sample = segments[Math.floor(segments.length * 0.25)];
          const [lx, ly] = screen(sample[0][0], sample[0][1]);
          if (lx > 30 && lx < width - 30 && ly > 24 && ly < height - 24) {
            drawCaption(getMmiRoman(level), lx, ly, {
              size: 9.5,
              weight: 700,
              color: level >= 7 ? '#991b1b' : '#1e3a8a',
            });
          }
        }
      }
    }

    // 2f. Active Fault Traces
    if (showFaults) {
      ctx.save();
      ctx.strokeStyle = isSat ? '#fbbf24' : '#b45309';
      ctx.lineWidth = 1.45;
      ctx.setLineDash([6, 3.5]);
      ctx.globalAlpha = 0.75;
      for (const f of FAULT_PROJ) {
        ctx.beginPath();
        for (let i = 0; i < f.pts.length; i += 1) {
          const [px, py] = screen(f.pts[i][0], f.pts[i][1]);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 2g. Geographic & Urban Labels (with anti-overlap culling)
    const placedLabels: Array<[number, number]> = [];
    if (!online && scale > 0.22 && scale < 3.5) {
      const geoGroup = [...IRAN_GEO_LABELS.waters, ...IRAN_GEO_LABELS.neighbors];
      for (const lbl of geoGroup) {
        const [gx, gy] = screen(...merc(lbl.lon, lbl.lat));
        if (gx > 55 && gy > 28 && gx < width - 55 && gy < height - 28) {
          drawCaption(lang === 'fa' ? lbl.nameFa : lbl.nameEn, gx, gy, {
            size: scale > 0.75 ? 11.5 : 10.5,
            weight: 500,
            color: isDarkTheme ? '#64748b' : '#64748b',
          });
        }
      }
    }

    if (showCities && scale > 0.24) {
      for (const city of CITY_PROJ) {
        if (scale < 0.65 && city.population < 1200000) continue;
        if (scale < 1.35 && city.population < 450000) continue;
        const [cx, cy] = screen(city.xy[0], city.xy[1]);
        if (cx < 32 || cy < 22 || cx > width - 32 || cy > height - 26) continue;
        if (placedLabels.some(([lx, ly]) => Math.abs(lx - cx) < 58 && Math.abs(ly - cy) < 18)) continue;
        const nearEpicenter = events.some((ev) => {
          const [ex, ey] = screen(...merc(ev.longitude, ev.latitude));
          return Math.hypot(ex - cx, ey - cy) < 28;
        });
        if (nearEpicenter) continue;

        placedLabels.push([cx, cy]);
        ctx.fillStyle = isSat ? '#f8fafc' : isDarkTheme ? '#cbd5e1' : '#334155';
        ctx.fillRect(cx - 2, cy - 2, 4, 4);
        drawCaption(
          lang === 'fa' ? city.cityFa.split(' ')[0] : city.cityEn.split(' ')[0],
          cx,
          cy - 10,
          { size: scale < 0.65 ? 10.5 : 11.5, weight: 600 }
        );
      }
    }

    // Province centroids when zoomed mid-level without cities cluttering
    if (scale >= 0.45 && scale < 1.3 && !scopeProvinceKey) {
      for (let i = 0; i < IRAN_PROVINCE_BOUNDARIES.length; i += 1) {
        const [px, py] = screen(PROVINCE_CENTROID_MERC[i][0], PROVINCE_CENTROID_MERC[i][1]);
        if (px < 40 || py < 24 || px > width - 40 || py > height - 28) continue;
        if (placedLabels.some(([lx, ly]) => Math.abs(lx - px) < 62 && Math.abs(ly - py) < 20)) continue;
        const provLabel = lang === 'fa' ? IRAN_PROVINCE_BOUNDARIES[i].name : IRAN_PROVINCE_BOUNDARIES[i].key;
        placedLabels.push([px, py]);
        drawCaption(provLabel, px, py, {
          size: 9.5,
          weight: 500,
          color: isSat ? 'rgba(241,245,249,0.85)' : isDarkTheme ? 'rgba(148,163,184,0.85)' : 'rgba(71,85,105,0.82)',
        });
      }
    }

    // 2h. Selected 1 km Cell Highlight
    const activeHighlightCell = hoveredKmCell ?? inspectedKmCell;
    if (activeHighlightCell) {
      const quad = [
        gridMerc(activeHighlightCell.gx, activeHighlightCell.gy),
        gridMerc(activeHighlightCell.gx + 1, activeHighlightCell.gy),
        gridMerc(activeHighlightCell.gx + 1, activeHighlightCell.gy + 1),
        gridMerc(activeHighlightCell.gx, activeHighlightCell.gy + 1),
      ];
      ctx.beginPath();
      for (let k = 0; k < 4; k += 1) {
        const [qx, qy] = screen(quad[k][0], quad[k][1]);
        if (k === 0) ctx.moveTo(qx, qy);
        else ctx.lineTo(qx, qy);
      }
      ctx.closePath();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.2;
      ctx.stroke();
      ctx.strokeStyle = '#0f766e';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 2i. Earthquake Epicenters
    for (const ev of events) {
      const [ex, ey] = screen(...merc(ev.longitude, ev.latitude));
      if (ex < -28 || ex > width + 28 || ey < -28 || ey > height + 28) continue;
      const isSelected = ev.eventId === selectedEventId;
      const radius = Math.max(5.5, (ev.magnitude - 2.3) * 3.1);
      const tierHex = getAlertTierColors(ev.alertTier).hex;

      if (isSelected) {
        ctx.beginPath();
        ctx.arc(ex, ey, radius + 5.5, 0, Math.PI * 2);
        ctx.fillStyle = `${tierHex}26`;
        ctx.fill();
        ctx.strokeStyle = '#0d9488';
        ctx.lineWidth = 2.0;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(ex, ey, radius, 0, Math.PI * 2);
      ctx.fillStyle = tierHex;
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      markers.push({
        x: ex,
        y: ey,
        hit: Math.max(10, radius + 4),
        id: ev.eventId,
        kind: 'event',
      });

      if (radius >= 7.5 || isSelected) {
        ctx.save();
        ctx.font = `700 ${radius >= 10 ? 9.5 : 8}px JetBrains Mono, monospace`;
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ev.magnitude.toFixed(1), ex, ey + 0.5);
        ctx.restore();
      }
    }

    // 2j. Metric Scale Bar & North Indicator (bottom-end corner)
    const centerLatRad = (inverseMerc(cam.x, cam.y)[1] * Math.PI) / 180;
    const targetKm = (90 * Math.cos(centerLatRad)) / scale;
    const magPow = 10 ** Math.floor(Math.log10(Math.max(0.01, targetKm)));
    const niceKm = ([5, 2, 1].find((m) => m * magPow <= targetKm) ?? 0.5) * magPow;
    const barPx = (niceKm * scale) / Math.cos(centerLatRad);
    const barX = width - 16;
    const barY = height - 16;
    const inkColor = isSat || isDarkTheme ? '#f8fafc' : '#1e293b';

    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(barX - barPx, barY - 4);
    ctx.lineTo(barX - barPx, barY);
    ctx.lineTo(barX, barY);
    ctx.lineTo(barX, barY - 4);
    ctx.stroke();

    drawCaption(
      `${formatNum(niceKm, lang, niceKm < 1 ? 1 : 0)} ${lang === 'fa' ? 'کیلومتر' : 'km'}`,
      barX - barPx / 2,
      barY - 11,
      { size: 10, weight: 600, color: inkColor }
    );

    const nx = width - 26;
    const ny = height - 48;
    drawCaption(lang === 'fa' ? 'ش' : 'N', nx, ny - 10, { size: 10, weight: 700, color: inkColor });
    ctx.fillStyle = inkColor;
    ctx.beginPath();
    ctx.moveTo(nx, ny - 3);
    ctx.lineTo(nx - 3.5, ny + 7);
    ctx.lineTo(nx + 3.5, ny + 7);
    ctx.closePath();
    ctx.fill();
  }, [
    activeLayer,
    baseMap,
    computeCameraForBounds,
    contours,
    events,
    getDefaultBounds,
    getMercatorRaster,
    hoveredKmCell,
    inspectedKmCell,
    isDarkTheme,
    kmModel,
    lang,
    scopeProvinceKey,
    selectedEventId,
    selectedZoneId,
    showCities,
    showContours,
    showFaults,
    showResponseZones,
    showSeismicZones,
    syncTiles,
  ]);

  const scheduleDraw = useCallback(
    (tilesOnly = false) => {
      if (tilesOnly && rafRef.current !== null) return;
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        drawNow();
      });
    },
    [drawNow]
  );

  // Trigger redraw when dependencies update
  useEffect(() => {
    scheduleDraw();
  }, [scheduleDraw]);

  // Cleanup tiles and animation frames on unmount
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      clearAllTiles();
    };
  }, [clearAllTiles]);

  // Resize observer so canvas fills card crisply on responsive layout
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      baseFrameKeyRef.current = '';
      scheduleDraw();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [scheduleDraw]);

  const zoomAtPoint = useCallback(
    (factor: number, sx: number, sy: number) => {
      const canvas = overlayCanvasRef.current;
      const cam = cameraRef.current;
      if (!canvas || !cam) return;
      const oldScale = cam.scale;
      const nextScale = clamp(oldScale * factor, 0.08, 110);
      const dx = sx - canvas.clientWidth / 2;
      const dy = sy - canvas.clientHeight / 2;
      cameraRef.current = {
        x: cam.x + dx / oldScale - dx / nextScale,
        y: cam.y + dy / oldScale - dy / nextScale,
        scale: nextScale,
      };
      scheduleDraw();
    },
    [scheduleDraw]
  );

  const handleZoom1Km = () => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;
    let targetMerc: [number, number] = cameraRef.current
      ? [cameraRef.current.x, cameraRef.current.y]
      : merc(53, 32);

    if (inspectedKmCell) {
      targetMerc = gridMerc(inspectedKmCell.gx + 0.5, inspectedKmCell.gy + 0.5);
    } else if (selectedZoneId) {
      const zoneIdx = ZONE_PROJ.findIndex(
        (_, i) => `${ZONE_PROJ[i].provinceKey}-${(i % 4) + 1}` === selectedZoneId
      );
      if (zoneIdx >= 0) targetMerc = ZONE_PROJ[zoneIdx].centerMerc;
    } else if (kmModel) {
      targetMerc = merc(kmModel.epicLon, kmModel.epicLat);
    } else if (selectedEventMarker) {
      targetMerc = merc(selectedEventMarker.longitude, selectedEventMarker.latitude);
    }

    cameraRef.current = {
      x: targetMerc[0],
      y: targetMerc[1],
      scale: clamp(canvas.clientWidth / 54, 12, 22),
    };
    scheduleDraw();
  };

  const findNearestHit = (sx: number, sy: number): HitMarker | null => {
    let best: HitMarker | null = null;
    let bestD = Infinity;
    for (const m of hitMarkersRef.current) {
      const d = Math.hypot(sx - m.x, sy - m.y);
      if (d <= m.hit && d < bestD) {
        best = m;
        bestD = d;
      }
    }
    return best;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || !cameraRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      origin: { ...cameraRef.current },
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = overlayCanvasRef.current;
    const cam = cameraRef.current;
    if (!canvas || !cam) return;

    const drag = dragRef.current;
    if (drag) {
      const dx = e.clientX - drag.x;
      const dy = e.clientY - drag.y;
      if (Math.hypot(dx, dy) > 3) drag.moved = true;
      if (!drag.moved) return;
      cameraRef.current = {
        x: drag.origin.x - dx / cam.scale,
        y: drag.origin.y - dy / cam.scale,
        scale: cam.scale,
      };
      scheduleDraw();
      return;
    }

    // Live 1 km crosshair & province/zone inspection on hover
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const mx = cam.x + (sx - canvas.clientWidth / 2) / cam.scale;
    const my = cam.y + (sy - canvas.clientHeight / 2) / cam.scale;
    const [lon, lat] = inverseMerc(mx, my);
    const [gx, gy] = gridXY(lon, lat);

    let matchedProv: (typeof IRAN_PROVINCE_BOUNDARIES)[number] | undefined;
    for (const p of IRAN_PROVINCE_BOUNDARIES) {
      if (gx >= p.bounds[0] && gx <= p.bounds[2] && gy >= p.bounds[1] && gy <= p.bounds[3]) {
        if (containsPolygons(p.rings, gx, gy)) {
          matchedProv = p;
          break;
        }
      }
    }

    const zNum = matchedProv ? districtIndex(matchedProv, gx, gy) + 1 : undefined;
    setCursorInfo({
      lat,
      lon,
      provinceKey: matchedProv?.key,
      provinceNameFa: matchedProv?.name,
      zoneNumber: zNum,
    });

    if (kmModel) {
      const cell = cellAtKm(kmModel, gx, gy);
      if (cell && (!scopeProvinceKey || cell.center?.provinceKey === scopeProvinceKey)) {
        setHoveredKmCell(cell);
      } else {
        setHoveredKmCell(null);
      }
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag || drag.moved) return;

    const canvas = overlayCanvasRef.current;
    const cam = cameraRef.current;
    if (!canvas || !cam) return;

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    const hit = findNearestHit(sx, sy);
    if (hit?.kind === 'event') {
      onSelectEvent?.(hit.id);
      return;
    }
    if (hit?.kind === 'zone') {
      setSelectedZoneId((prev) => (prev === hit.id ? null : hit.id));
    }

    const mx = cam.x + (sx - canvas.clientWidth / 2) / cam.scale;
    const my = cam.y + (sy - canvas.clientHeight / 2) / cam.scale;
    const [lon, lat] = inverseMerc(mx, my);
    const [gx, gy] = gridXY(lon, lat);

    if (kmModel) {
      const cell = cellAtKm(kmModel, gx, gy);
      if (cell && (!scopeProvinceKey || cell.center?.provinceKey === scopeProvinceKey)) {
        setInspectedKmCell(cell);
        if (cell.center) {
          setSelectedZoneId(cell.center.id);
        }
        onCellSelect?.({
          cellId: `KM-${cell.gx}-${cell.gy}`,
          row: cell.gy,
          col: cell.gx,
          lat: cell.lat,
          lon: cell.lon,
          rRupKm: 0,
          vs30: cell.vs30,
          pgaG: cell.pgaG,
          pgvCms: cell.pgvCms,
          sa03G: Number((cell.pgaG * 1.8).toFixed(4)),
          sa10G: Number((cell.pgaG * 0.55).toFixed(4)),
          mmi: cell.mmi,
          sigmaTotal: 0.48,
          populationExposed: cell.populationExposed,
          buildingsTotal: cell.buildingsTotal,
          ds34Buildings: cell.ds34Buildings,
          directLossMillionUsd: cell.directLossMillionUsd,
          expectedFatalities: cell.expectedFatalities,
        });
        return;
      }
    }

    // Otherwise select province response zone at click location
    const prov = IRAN_PROVINCE_BOUNDARIES.find((p) => containsPolygons(p.rings, gx, gy));
    if (prov) {
      const zoneNum = districtIndex(prov, gx, gy) + 1;
      setSelectedZoneId(`${prov.key}-${zoneNum}`);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    zoomAtPoint(e.deltaY < 0 ? 1.24 : 1 / 1.24, e.clientX - rect.left, e.clientY - rect.top);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLCanvasElement>) => {
    const cam = cameraRef.current;
    const canvas = overlayCanvasRef.current;
    if (!cam || !canvas) return;
    if (e.key === '+' || e.key === '=') {
      e.preventDefault();
      zoomAtPoint(1.4, canvas.clientWidth / 2, canvas.clientHeight / 2);
      return;
    }
    if (e.key === '-') {
      e.preventDefault();
      zoomAtPoint(1 / 1.4, canvas.clientWidth / 2, canvas.clientHeight / 2);
      return;
    }
    const dirMap: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const delta = dirMap[e.key];
    if (!delta) return;
    e.preventDefault();
    cameraRef.current = {
      x: cam.x + (delta[0] * 72) / cam.scale,
      y: cam.y + (delta[1] * 72) / cam.scale,
      scale: cam.scale,
    };
    scheduleDraw();
  };

  // Determine active readout for bottom inspection strip
  const activeDisplayCell = hoveredKmCell ?? inspectedKmCell;
  const fallbackCell =
    !activeDisplayCell && activeShakeMap && selectedCellId
      ? activeShakeMap.cells.find((c) => c.cellId === selectedCellId) ?? null
      : null;

  const sortedProvinces = useMemo(
    () =>
      [...IRAN_PROVINCE_BOUNDARIES].sort((a, b) =>
        lang === 'fa' ? a.name.localeCompare(b.name, 'fa') : a.key.localeCompare(b.key)
      ),
    [lang]
  );

  return (
    <div className="flex flex-col border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
      {/* Compact Top WebGIS Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowResponseZones((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
              showResponseZones
                ? 'bg-[var(--accent-seismic)] text-white border-[var(--accent-seismic)]'
                : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            {lang === 'fa' ? 'پهنه‌های ۴گانه استانی' : '4-Zone Provinces'}
          </button>

          {kmModel && (
            <button
              type="button"
              onClick={() => setShowContours((v) => !v)}
              className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                showContours
                  ? 'bg-[var(--accent-seismic)] text-white border-[var(--accent-seismic)]'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
              }`}
            >
              {lang === 'fa' ? 'خطوط هم‌لرز' : 'Contours'}
            </button>
          )}

          <button
            type="button"
            onClick={() => setShowFaults((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
              showFaults
                ? 'bg-[var(--accent-seismic)] text-white border-[var(--accent-seismic)]'
                : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            {lang === 'fa' ? 'گسل‌های فعال' : 'Active Faults'}
          </button>

          <button
            type="button"
            onClick={() => setShowSeismicZones((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
              showSeismicZones
                ? 'bg-[var(--accent-seismic)] text-white border-[var(--accent-seismic)]'
                : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            {lang === 'fa' ? 'ایالات لرزه‌زمین‌ساختی' : 'Seismic Belts'}
          </button>

          <button
            type="button"
            onClick={() => setShowCities((v) => !v)}
            className={`px-2.5 py-1 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
              showCities
                ? 'bg-[var(--accent-seismic)] text-white border-[var(--accent-seismic)]'
                : 'bg-[var(--bg-surface)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
            }`}
          >
            {lang === 'fa' ? 'شهرها' : 'Cities'}
          </button>
        </div>

        {/* Province Scope & Basemap Switcher (Natural Earth Vector / Esri Topo / Esri Satellite) */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            aria-label={lang === 'fa' ? 'فیلتر استان' : 'Province Extent'}
            value={scopeProvinceKey}
            onChange={(e) => {
              setScopeProvinceKey(e.target.value);
              setSelectedZoneId(null);
            }}
            className="px-2 py-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
          >
            <option value="">{lang === 'fa' ? 'همه استان‌ها (۳۱)' : 'All Provinces (31)'}</option>
            {sortedProvinces.map((p) => (
              <option key={p.key} value={p.key}>
                {lang === 'fa' ? p.name : p.key}
              </option>
            ))}
          </select>

          <select
            aria-label={lang === 'fa' ? 'نقشه پایه' : 'Basemap Source'}
            value={baseMap}
            onChange={(e) => setBaseMap(e.target.value as BaseMapStyle)}
            className="px-2 py-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--ink-primary)]"
          >
            <option value="vector">{lang === 'fa' ? 'وکتور Natural Earth' : 'Natural Earth Vector'}</option>
            <option value="topo">{lang === 'fa' ? 'توپوگرافی Esri' : 'Esri World Topo'}</option>
            <option value="imagery">{lang === 'fa' ? 'ماهواره‌ای Esri' : 'Esri Satellite'}</option>
          </select>
        </div>
      </div>

      {/* Dual-Canvas + Esri Tile Stage */}
      <div
        ref={containerRef}
        className="relative w-full h-[500px] sm:h-[560px] bg-slate-100 dark:bg-[#0a1622] overflow-hidden"
        data-testid="iran-webgis-map"
      >
        <canvas
          ref={baseCanvasRef}
          aria-hidden="true"
          className="absolute inset-0 w-full h-full pointer-events-none"
        />
        <div
          ref={tilePaneRef}
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none overflow-hidden"
        />
        <canvas
          ref={overlayCanvasRef}
          tabIndex={0}
          role="img"
          aria-label={lang === 'fa' ? 'نقشه تعاملی زلزله ایران' : 'Interactive Iran Earthquake WebGIS Canvas'}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragRef.current = null;
          }}
          onPointerLeave={() => {
            setHoveredKmCell(null);
            setCursorInfo(null);
          }}
          onWheel={handleWheel}
          onKeyDown={handleKeyDown}
          className="absolute inset-0 w-full h-full cursor-crosshair focus:outline-none z-20"
        />

        {/* Map Navigation HUD */}
        <div className="absolute top-3 end-3 z-30 flex flex-col gap-1 bg-[var(--bg-surface)]/95 border border-[var(--border-hairline)] rounded-md p-1 shadow-xs">
          <button
            type="button"
            onClick={() => {
              const c = overlayCanvasRef.current;
              if (c) zoomAtPoint(1.5, c.clientWidth / 2, c.clientHeight / 2);
            }}
            title={lang === 'fa' ? 'بزرگ‌نمایی' : 'Zoom In'}
            aria-label={lang === 'fa' ? 'بزرگ‌نمایی' : 'Zoom In'}
            className="p-1.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] transition-colors"
          >
            <Plus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              const c = overlayCanvasRef.current;
              if (c) zoomAtPoint(1 / 1.5, c.clientWidth / 2, c.clientHeight / 2);
            }}
            title={lang === 'fa' ? 'کوچک‌نمایی' : 'Zoom Out'}
            aria-label={lang === 'fa' ? 'کوچک‌نمایی' : 'Zoom Out'}
            className="p-1.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] transition-colors"
          >
            <Minus className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => {
              fitCamera();
              scheduleDraw();
            }}
            title={lang === 'fa' ? 'گستره اولیه' : 'Fit Extent'}
            aria-label={lang === 'fa' ? 'گستره اولیه' : 'Fit Extent'}
            className="p-1.5 rounded hover:bg-[var(--bg-subtle)] text-[var(--ink-primary)] transition-colors"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
          {kmModel && (
            <button
              type="button"
              onClick={handleZoom1Km}
              title={lang === 'fa' ? 'بزرگ‌نمایی به شبکه ۱ کیلومتر' : 'Inspect 1 km Grid'}
              aria-label={lang === 'fa' ? 'بزرگ‌نمایی به شبکه ۱ کیلومتر' : 'Inspect 1 km Grid'}
              className="px-1.5 py-1 text-[10px] font-mono font-semibold rounded bg-[var(--accent-seismic)] text-white hover:opacity-90 transition-opacity flex items-center justify-center gap-0.5"
            >
              <LocateFixed className="w-3 h-3" />
              <span>1km</span>
            </button>
          )}
        </div>

        {/* Tile Status & Projection / Attribution Strip */}
        <div className="pointer-events-none absolute bottom-2 start-2.5 z-30 flex flex-col gap-1">
          {tileStatusMsg && (
            <div className="px-2 py-0.5 text-[11px] rounded bg-[var(--bg-surface)]/90 border border-[var(--border-hairline)] text-[var(--ink-secondary)]">
              {tileStatusMsg}
            </div>
          )}
          <div className="px-2 py-0.5 text-[10px] font-mono rounded bg-[var(--bg-surface)]/85 border border-[var(--border-hairline)] text-[var(--ink-secondary)]">
            {baseMap !== 'vector' && onlineTilesVisible
              ? `© ${ESRI_BASEMAPS[baseMap].credit} · LAEA 1 km / Web Mercator`
              : 'Natural Earth 1:10m · Lambert Azimuthal Equal Area (1 km) / Web Mercator'}
          </div>
        </div>
      </div>

      {/* Bottom Legend + Live 1 km Grid & 4-Zone Telemetry Probe */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] text-xs">
        <div className="flex flex-wrap items-center gap-2.5 text-[var(--ink-secondary)]">
          <span className="font-medium text-[var(--ink-primary)]">{t.layers[activeLayer]}:</span>
          {activeLayer === 'mmi' ? (
            <div className="flex items-center gap-1.5 font-mono">
              <span className="inline-block w-3 h-3 rounded-xs bg-[#93c5fd]" /> IV
              <span className="inline-block w-3 h-3 rounded-xs bg-[#a7f3d0]" /> V
              <span className="inline-block w-3 h-3 rounded-xs bg-[#fde68a]" /> VI
              <span className="inline-block w-3 h-3 rounded-xs bg-[#fdba74]" /> VII
              <span className="inline-block w-3 h-3 rounded-xs bg-[#f87171]" /> VIII
              <span className="inline-block w-3 h-3 rounded-xs bg-[#dc2626]" /> IX+
            </div>
          ) : activeLayer === 'exposure' ? (
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-xs bg-[#e0f2fe]" />
              {lang === 'fa' ? 'کم' : 'Low'}
              <span className="inline-block w-3 h-3 rounded-xs bg-[#38bdf8]" />
              {lang === 'fa' ? 'متوسط' : 'Moderate'}
              <span className="inline-block w-3 h-3 rounded-xs bg-[#0c4a6e]" />
              {lang === 'fa' ? 'متراکم' : 'High'}
            </div>
          ) : (
            <div className="flex items-center gap-1.5">
              <span className="inline-block w-3 h-3 rounded-xs bg-[#fef3c7]" />
              {lang === 'fa' ? 'کم' : 'Low'}
              <span className="inline-block w-3 h-3 rounded-xs bg-[#fb923c]" />
              {lang === 'fa' ? 'متوسط' : 'Moderate'}
              <span className="inline-block w-3 h-3 rounded-xs bg-[#b91c1c]" />
              {lang === 'fa' ? 'زیاد' : 'High'}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2.5 font-mono tabular-nums text-[var(--ink-primary)]">
          {activeDisplayCell ? (
            <>
              <span className="text-[var(--accent-seismic)] font-semibold">
                1 km² [{activeDisplayCell.gx}, {activeDisplayCell.gy}]
              </span>
              <span>
                {activeDisplayCell.lat.toFixed(3)}°N, {activeDisplayCell.lon.toFixed(3)}°E
              </span>
              {activeDisplayCell.center && (
                <>
                  <span>·</span>
                  <span className="font-sans">
                    {lang === 'fa'
                      ? `${activeDisplayCell.center.provinceNameFa} (پهنه ${formatNum(activeDisplayCell.center.number, lang)})`
                      : `${activeDisplayCell.center.provinceKey} · Z${activeDisplayCell.center.number}`}
                  </span>
                </>
              )}
              <span>·</span>
              <span>
                MMI {getMmiRoman(activeDisplayCell.mmi)} ({activeDisplayCell.mmi.toFixed(1)})
              </span>
              <span>·</span>
              <span>PGA {activeDisplayCell.pgaG.toFixed(3)}g</span>
              <span>·</span>
              <span>Vs30 {activeDisplayCell.vs30}</span>
              <span>·</span>
              <span>
                {lang === 'fa' ? 'جمعیت:' : 'Pop:'} {formatNum(activeDisplayCell.populationExposed, lang)}
              </span>
            </>
          ) : fallbackCell ? (
            <>
              <span>
                {fallbackCell.lat.toFixed(2)}°N, {fallbackCell.lon.toFixed(2)}°E
              </span>
              <span>·</span>
              <span>
                MMI {getMmiRoman(fallbackCell.mmi)} ({fallbackCell.mmi.toFixed(1)})
              </span>
              <span>·</span>
              <span>PGA {fallbackCell.pgaG.toFixed(3)}g</span>
            </>
          ) : cursorInfo ? (
            <>
              <span>
                {cursorInfo.lat.toFixed(3)}°N, {cursorInfo.lon.toFixed(3)}°E
              </span>
              {cursorInfo.provinceKey && (
                <>
                  <span>·</span>
                  <span className="font-sans">
                    {lang === 'fa'
                      ? `${cursorInfo.provinceNameFa} · پهنه پاسخ ${formatNum(cursorInfo.zoneNumber ?? 1, lang)}`
                      : `${cursorInfo.provinceKey} · Zone ${cursorInfo.zoneNumber}`}
                  </span>
                </>
              )}
            </>
          ) : (
            <span className="font-sans text-[var(--ink-secondary)]">
              {kmModel
                ? lang === 'fa'
                  ? 'برای بازرسی سلول‌های ۱ کیلومتری و پهنه‌ها روی نقشه اشاره یا کلیک کنید'
                  : 'Hover or click anywhere to inspect 1 km cells & provincial response zones'
                : lang === 'fa'
                  ? '۳۱ استان و ۱۲۴ پهنه پاسخ فعال · روی زلزله یا استان کلیک کنید'
                  : '31 provinces & 124 response zones · Click an epicenter or pan/zoom map'}
            </span>
          )}
        </div>
      </div>
    </div>
  );
};
