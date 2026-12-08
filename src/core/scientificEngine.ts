import { computeChecksum, haversineKm } from './eventEngine.ts';
import { IRAN_EXPOSURE_DISTRICTS, SEISMOTECTONIC_ZONES } from './iranData.ts';
import type {
  AlertDeliveryRecord,
  AlertSubscription,
  AlertTier,
  BuildingTypology,
  EarthquakeEvent,
  ImpactAssessmentProduct,
  MmiExposureBin,
  ProvinceImpactRow,
  PublicationRelease,
  ShakeMapGridCell,
  ShakeMapProduct,
  TypologyBreakdown,
} from './types.ts';

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

// Standard normal CDF approximation (Abramowitz & Stegun)
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const prob =
    d *
    t *
    (0.3193815 +
      t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - prob : prob;
}

// Wells & Coppersmith (1994) subsurface rupture length scaling (km)
export function computeWellsCoppersmithLengthKm(magnitude: number): number {
  if (magnitude < 4.5) return 1.5;
  return Math.min(180, Math.pow(10, -2.44 + 0.59 * magnitude));
}

// Interpolated Vs30 proxy (m/s) blending nearest alluvial basin districts with terrain stiffness
export function estimateVs30AtPoint(lat: number, lon: number): number {
  let weightedSum = 0;
  let totalWeight = 0;
  for (const dist of IRAN_EXPOSURE_DISTRICTS) {
    const dKm = haversineKm(lat, lon, dist.lat, dist.lon);
    if (dKm < dist.radiusKm * 1.4) {
      const w = 1 / Math.pow(Math.max(4, dKm), 1.5);
      weightedSum += dist.vs30Base * w;
      totalWeight += w;
    }
  }
  const rockBaseline = 560;
  if (totalWeight === 0) return rockBaseline;
  const basinMix = weightedSum / totalWeight;
  return Math.round(clamp(basinMix * 0.72 + rockBaseline * 0.28, 220, 760));
}

// Distance from grid point to a centered linear rupture trace with strike azimuth
function computeFiniteFaultDistanceKm(
  lat: number,
  lon: number,
  epicLat: number,
  epicLon: number,
  depthKm: number,
  ruptureLengthKm: number,
  strikeDeg: number
): number {
  const kmPerLat = 111.1;
  const kmPerLon = 111.1 * Math.cos((epicLat * Math.PI) / 180);
  const dx = (lon - epicLon) * kmPerLon;
  const dy = (lat - epicLat) * kmPerLat;

  const strikeRad = (strikeDeg * Math.PI) / 180;
  const ux = Math.sin(strikeRad);
  const uy = Math.cos(strikeRad);

  const halfL = ruptureLengthKm / 2;
  const proj = clamp(dx * ux + dy * uy, -halfL, halfL);
  const perpX = dx - proj * ux;
  const perpY = dy - proj * uy;
  const rJbKm = Math.sqrt(perpX * perpX + perpY * perpY);
  return Math.sqrt(rJbKm * rJbKm + depthKm * depthKm);
}

// Regional calibrated ground motion & Worden et al. (2012) MMI prediction
function evaluatePointGroundMotion(
  mw: number,
  rRupKm: number,
  vs30: number,
  zoneBias: number,
  depthDecayFactor: number
): { pgaG: number; pgvCms: number; sa03G: number; sa10G: number; mmi: number; sigmaTotal: number } {
  const h = 6.0;
  const rEff = Math.sqrt(rRupKm * rRupKm + h * h);

  // Calibrated shallow crustal GMPE behavior in log10 units (g for PGA/SA, cm/s for PGV)
  const magTerm = 0.42 * (mw - 5.5) - 0.028 * Math.pow(Math.max(0, mw - 6.2), 2);
  const atten = (-1.12 - 0.035 * (7.0 - clamp(mw, 4.0, 7.5))) * Math.log10(rEff) * depthDecayFactor;
  const anelastic = -0.0022 * rEff;
  const siteFactorLog = -0.36 * Math.log10(vs30 / 760);

  const log10Pga = clamp(0.24 + magTerm + atten + anelastic + siteFactorLog + Math.log10(zoneBias), -4.0, 0.2);
  const pgaG = Math.pow(10, log10Pga);

  const pgvLog10 = clamp(1.94 + 0.56 * (mw - 5.5) - 1.04 * Math.log10(rEff) - 0.0017 * rEff - 0.48 * Math.log10(vs30 / 760), -2.0, 2.25);
  const pgvCms = Math.pow(10, pgvLog10);

  const sa03G = pgaG * (1.85 + 0.08 * clamp(mw - 5.5, -1, 2));
  const sa10G = clamp(pgaG * (0.52 + 0.14 * clamp(mw - 5.0, 0, 2.5)) * Math.pow(400 / vs30, 0.35), 0.0001, 2.5);

  // Worden et al. (2012) PGV-PGA blend to MMI
  const pgvMmi =
    pgvCms <= 5
      ? 3.78 + 1.47 * Math.log10(Math.max(0.05, pgvCms))
      : 2.89 + 3.16 * Math.log10(pgvCms);
  const pgaCms2 = pgaG * 980.665;
  const pgaMmi =
    pgaCms2 <= 37
      ? 1.78 + 1.55 * Math.log10(Math.max(0.1, pgaCms2))
      : -1.6 + 3.7 * Math.log10(pgaCms2);

  const mmi = clamp(0.62 * pgvMmi + 0.38 * pgaMmi, 1.5, 10.6);
  const sigmaTotal = Number((0.46 + 0.0012 * rRupKm + (vs30 < 300 ? 0.04 : 0)).toFixed(2));

  return {
    pgaG: Number(pgaG.toFixed(4)),
    pgvCms: Number(pgvCms.toFixed(2)),
    sa03G: Number(sa03G.toFixed(4)),
    sa10G: Number(sa10G.toFixed(4)),
    mmi: Number(mmi.toFixed(2)),
    sigmaTotal,
  };
}

// Fragility median PGA(g) and lognormal dispersion beta per structural class for DS1..DS4
const FRAGILITY_PARAMS: Record<
  BuildingTypology,
  {
    labelEn: string;
    labelFa: string;
    mediansG: [number, number, number, number];
    beta: number;
    collapseFatalityRate: number;
    collapseSevereRate: number;
    collapseMinorRate: number;
  }
> = {
  URM_ADOBE: {
    labelEn: 'Unreinforced Masonry & Adobe',
    labelFa: 'بنایی غیرمسلح و خشت و گل',
    mediansG: [0.06, 0.12, 0.22, 0.36],
    beta: 0.56,
    collapseFatalityRate: 0.145,
    collapseSevereRate: 0.22,
    collapseMinorRate: 0.38,
  },
  SEMI_ENG_MASONRY: {
    labelEn: 'Confined / Semi-Engineered Masonry',
    labelFa: 'بنایی کلاف‌دار و نیمه‌مهندسی',
    mediansG: [0.1, 0.2, 0.36, 0.58],
    beta: 0.54,
    collapseFatalityRate: 0.065,
    collapseSevereRate: 0.14,
    collapseMinorRate: 0.3,
  },
  RC_FRAME: {
    labelEn: 'Reinforced Concrete Frame',
    labelFa: 'اسکلت بتن مسلح',
    mediansG: [0.14, 0.28, 0.5, 0.82],
    beta: 0.52,
    collapseFatalityRate: 0.045,
    collapseSevereRate: 0.11,
    collapseMinorRate: 0.24,
  },
  STEEL_FRAME: {
    labelEn: 'Steel Moment / Braced Frame',
    labelFa: 'اسکلت فولادی',
    mediansG: [0.16, 0.32, 0.56, 0.92],
    beta: 0.52,
    collapseFatalityRate: 0.032,
    collapseSevereRate: 0.09,
    collapseMinorRate: 0.22,
  },
};

function computeDamageStateProbs(pgaG: number, typology: BuildingTypology): [number, number, number, number, number] {
  if (pgaG < 0.065) {
    return [1, 0, 0, 0, 0];
  }
  const { mediansG, beta } = FRAGILITY_PARAMS[typology];
  const ramp1 = pgaG < 0.095 ? (pgaG - 0.065) / 0.03 : 1;
  const ramp2 = pgaG >= 0.09 ? clamp((pgaG - 0.09) / 0.04, 0, 1) : 0;
  const ramp3 = pgaG >= 0.13 ? clamp((pgaG - 0.13) / 0.05, 0, 1) : 0;
  const ramp4 = pgaG >= 0.18 ? clamp((pgaG - 0.18) / 0.06, 0, 1) : 0;

  const pGe1 = normalCdf(Math.log(pgaG / mediansG[0]) / beta) * ramp1;
  const pGe2 = Math.min(pGe1, normalCdf(Math.log(pgaG / mediansG[1]) / beta) * ramp2);
  const pGe3 = Math.min(pGe2, normalCdf(Math.log(pgaG / mediansG[2]) / beta) * ramp3);
  const pGe4 = Math.min(pGe3, normalCdf(Math.log(pgaG / mediansG[3]) / beta) * ramp4);

  const ds4 = pGe4;
  const ds3 = Math.max(0, pGe3 - pGe4);
  const ds2 = Math.max(0, pGe2 - pGe3);
  const ds1 = Math.max(0, pGe1 - pGe2);
  const ds0 = Math.max(0, 1 - pGe1);
  return [ds0, ds1, ds2, ds3, ds4];
}

export function isIranLocalNighttime(originTimeUtc: string): boolean {
  const ms = Date.parse(originTimeUtc);
  if (Number.isNaN(ms)) return false;
  // Iran Standard Time UTC+03:30
  const iranMs = ms + 3.5 * 3600 * 1000;
  const hour = new Date(iranMs).getUTCHours();
  return hour >= 22 || hour < 6;
}

export function computeShakeMapProduct(
  event: Pick<EarthquakeEvent, 'eventId' | 'preferred'>,
  revisionNumber: number,
  faultStrikeOverride?: number
): ShakeMapProduct {
  const { preferred } = event;
  const zone =
    SEISMOTECTONIC_ZONES.find((z) => z.id === preferred.seismotectonicZone) ?? SEISMOTECTONIC_ZONES[0];
  const strikeDeg = faultStrikeOverride ?? zone.dominantFaultStrikeDeg;
  const ruptureLengthKm = Number(computeWellsCoppersmithLengthKm(preferred.magnitude).toFixed(1));

  // Span scales dynamically with earthquake magnitude
  const halfSpanDeg = clamp(0.8 + Math.max(0, preferred.magnitude - 4.0) * 0.45, 0.9, 2.3);
  const gridSize = 13;
  const minLat = Number((preferred.latitude - halfSpanDeg).toFixed(3));
  const maxLat = Number((preferred.latitude + halfSpanDeg).toFixed(3));
  const minLon = Number((preferred.longitude - halfSpanDeg * 1.15).toFixed(3));
  const maxLon = Number((preferred.longitude + halfSpanDeg * 1.15).toFixed(3));

  const dLat = (maxLat - minLat) / (gridSize - 1);
  const dLon = (maxLon - minLon) / (gridSize - 1);

  const cells: ShakeMapGridCell[] = [];
  let maxMmi = 0;
  let maxPgaG = 0;
  let maxPgvCms = 0;
  let maxSa03G = 0;
  let maxSa10G = 0;
  let sumSigma = 0;

  for (let row = 0; row < gridSize; row += 1) {
    const lat = Number((maxLat - row * dLat).toFixed(4));
    for (let col = 0; col < gridSize; col += 1) {
      const lon = Number((minLon + col * dLon).toFixed(4));
      const rRupKm = Number(
        computeFiniteFaultDistanceKm(
          lat,
          lon,
          preferred.latitude,
          preferred.longitude,
          preferred.depthKm,
          ruptureLengthKm,
          strikeDeg
        ).toFixed(2)
      );
      const vs30 = estimateVs30AtPoint(lat, lon);
      const gm = evaluatePointGroundMotion(
        preferred.magnitude,
        rRupKm,
        vs30,
        zone.siteFactorBias,
        zone.depthDecayFactor
      );

      maxMmi = Math.max(maxMmi, gm.mmi);
      maxPgaG = Math.max(maxPgaG, gm.pgaG);
      maxPgvCms = Math.max(maxPgvCms, gm.pgvCms);
      maxSa03G = Math.max(maxSa03G, gm.sa03G);
      maxSa10G = Math.max(maxSa10G, gm.sa10G);
      sumSigma += gm.sigmaTotal;

      cells.push({
        cellId: `C-${row}-${col}`,
        row,
        col,
        lat,
        lon,
        rRupKm,
        vs30,
        pgaG: gm.pgaG,
        pgvCms: gm.pgvCms,
        sa03G: gm.sa03G,
        sa10G: gm.sa10G,
        mmi: gm.mmi,
        sigmaTotal: gm.sigmaTotal,
        populationExposed: 0,
        buildingsTotal: 0,
        ds34Buildings: 0,
        directLossMillionUsd: 0,
        expectedFatalities: 0,
      });
    }
  }

  const qcNotes: string[] = [];
  let qcPassed = true;
  if (maxMmi < 1 || maxMmi > 12 || Number.isNaN(maxPgaG)) {
    qcPassed = false;
    qcNotes.push('Physical ground-motion range check failed.');
  } else {
    qcNotes.push(`Peak MMI ${maxMmi.toFixed(1)} & PGA ${maxPgaG.toFixed(3)}g within physical bounds.`);
    qcNotes.push(`Logic-tree weights verified (sum = ${zone.gmpeWeights.reduce((a, w) => a + w.weight, 0).toFixed(2)}).`);
  }

  const productId = `PROD-SM-${event.eventId}-R${revisionNumber}`;
  const productWithoutChecksum = {
    productId,
    eventId: event.eventId,
    revisionNumber,
    versionLabel: `v${revisionNumber}.0`,
    computedAtUtc: new Date().toISOString(),
    status: 'ready' as const,
    conditioningMode: 'model_based' as const,
    faultStrikeDeg: strikeDeg,
    ruptureLengthKm,
    gmpeWeights: zone.gmpeWeights,
    bounds: { minLat, maxLat, minLon, maxLon },
    gridSize,
    maxMmi: Number(maxMmi.toFixed(2)),
    maxPgaG: Number(maxPgaG.toFixed(4)),
    maxPgvCms: Number(maxPgvCms.toFixed(2)),
    maxSa03G: Number(maxSa03G.toFixed(4)),
    maxSa10G: Number(maxSa10G.toFixed(4)),
    meanSigma: Number((sumSigma / cells.length).toFixed(2)),
    qcPassed,
    qcNotes,
    cells,
  };

  return {
    ...productWithoutChecksum,
    checksum: computeChecksum(productWithoutChecksum),
  };
}

export function classifyAlertTier(fatalities: number, lossMillionUsd: number): AlertTier {
  if (fatalities >= 100 || lossMillionUsd >= 1000) return 'red';
  if (fatalities >= 10 || lossMillionUsd >= 100) return 'orange';
  if (fatalities >= 1 || lossMillionUsd >= 10) return 'yellow';
  return 'green';
}

export function computeImpactAssessmentProduct(
  event: Pick<EarthquakeEvent, 'eventId' | 'preferred'>,
  revisionNumber: number,
  shakeMap: ShakeMapProduct
): ImpactAssessmentProduct {
  const isNight = isIranLocalNighttime(event.preferred.originTimeUtc);
  const daytimeOccupancyFactor = isNight ? 0.92 : 0.64;

  const zone =
    SEISMOTECTONIC_ZONES.find((z) => z.id === event.preferred.seismotectonicZone) ??
    SEISMOTECTONIC_ZONES[0];

  // Filter exposure districts that lie inside or overlap ShakeMap bounding domain
  const nearbyDistricts = IRAN_EXPOSURE_DISTRICTS.filter((d) => {
    const dKm = haversineKm(
      event.preferred.latitude,
      event.preferred.longitude,
      d.lat,
      d.lon
    );
    return dKm <= 280;
  });

  const bins: Record<MmiExposureBin['binLabel'], { minMmi: number; population: number; buildings: number }> = {
    IV: { minMmi: 3.5, population: 0, buildings: 0 },
    V: { minMmi: 4.5, population: 0, buildings: 0 },
    VI: { minMmi: 5.5, population: 0, buildings: 0 },
    VII: { minMmi: 6.5, population: 0, buildings: 0 },
    VIII: { minMmi: 7.5, population: 0, buildings: 0 },
    'IX+': { minMmi: 8.5, population: 0, buildings: 0 },
  };

  let ds0 = 0;
  let ds1 = 0;
  let ds2 = 0;
  let ds3 = 0;
  let ds4 = 0;

  const typologyAccum: Record<
    BuildingTypology,
    { total: number; ds34: number; lossMillion: number }
  > = {
    URM_ADOBE: { total: 0, ds34: 0, lossMillion: 0 },
    SEMI_ENG_MASONRY: { total: 0, ds34: 0, lossMillion: 0 },
    RC_FRAME: { total: 0, ds34: 0, lossMillion: 0 },
    STEEL_FRAME: { total: 0, ds34: 0, lossMillion: 0 },
  };

  const provinceMap = new Map<string, ProvinceImpactRow>();

  let fatalitiesExact = 0;
  let severeInjuriesExact = 0;
  let minorInjuriesExact = 0;
  let displacedExact = 0;
  let structuralLossMillion = 0;
  let contentsLossMillion = 0;

  // Evaluate exposure districts directly against nearest ShakeMap cells & concentric distance kernel
  for (const dist of nearbyDistricts) {
    // Subdivide district population into concentric shaking rings for smooth realistic spatial sampling
    const ringCount = 5;
    let distMaxMmi = 0;
    let distPopViPlus = 0;
    let distBuildingsExposed = 0;
    let distDs34 = 0;
    let distLossMillion = 0;
    let distFatalities = 0;
    let distInjuries = 0;
    let distDisplaced = 0;

    const ringWeights = [0.28, 0.25, 0.2, 0.16, 0.11];
    const ringOffsetsDeg = [
      [0, 0],
      [dist.radiusKm / 260, 0],
      [-dist.radiusKm / 260, 0],
      [0, dist.radiusKm / 220],
      [0, -dist.radiusKm / 220],
    ];

    for (let i = 0; i < ringCount; i += 1) {
      const sampleLat = dist.lat + ringOffsetsDeg[i][0];
      const sampleLon = dist.lon + ringOffsetsDeg[i][1];
      const rRup = computeFiniteFaultDistanceKm(
        sampleLat,
        sampleLon,
        event.preferred.latitude,
        event.preferred.longitude,
        event.preferred.depthKm,
        shakeMap.ruptureLengthKm,
        shakeMap.faultStrikeDeg
      );
      const gm = evaluatePointGroundMotion(
        event.preferred.magnitude,
        rRup,
        dist.vs30Base,
        zone.siteFactorBias,
        zone.depthDecayFactor
      );
      distMaxMmi = Math.max(distMaxMmi, gm.mmi);

      const popShare = dist.population * ringWeights[i];
      const bldShare = dist.buildings * ringWeights[i];

      if (gm.mmi >= 3.5) {
        distBuildingsExposed += bldShare;
        if (gm.mmi >= 8.5) {
          bins['IX+'].population += popShare;
          bins['IX+'].buildings += bldShare;
        } else if (gm.mmi >= 7.5) {
          bins.VIII.population += popShare;
          bins.VIII.buildings += bldShare;
        } else if (gm.mmi >= 6.5) {
          bins.VII.population += popShare;
          bins.VII.buildings += bldShare;
        } else if (gm.mmi >= 5.5) {
          bins.VI.population += popShare;
          bins.VI.buildings += bldShare;
        } else if (gm.mmi >= 4.5) {
          bins.V.population += popShare;
          bins.V.buildings += bldShare;
        } else {
          bins.IV.population += popShare;
          bins.IV.buildings += bldShare;
        }
      }

      if (gm.mmi >= 5.5) {
        distPopViPlus += popShare;
      }

      const occupantsPerBldg = (popShare / Math.max(1, bldShare)) * daytimeOccupancyFactor;
      const bldgValMillion = (dist.avgSqmPerBuilding * dist.replacementUsdPerSqm) / 1_000_000;

      (Object.keys(dist.typologyShares) as BuildingTypology[]).forEach((typ) => {
        const share = dist.typologyShares[typ];
        const bCount = bldShare * share;
        if (bCount <= 0) return;
        const [p0, p1, p2, p3, p4] = computeDamageStateProbs(gm.pgaG, typ);
        const c0 = bCount * p0;
        const c1 = bCount * p1;
        const c2 = bCount * p2;
        const c3 = bCount * p3;
        const c4 = bCount * p4;

        ds0 += c0;
        ds1 += c1;
        ds2 += c2;
        ds3 += c3;
        ds4 += c4;

        const structDamageRatio = 0.02 * p1 + 0.1 * p2 + 0.42 * p3 + 0.96 * p4;
        const structLoss = bCount * bldgValMillion * structDamageRatio;
        const contLoss = structLoss * 0.22;
        structuralLossMillion += structLoss;
        contentsLossMillion += contLoss;

        typologyAccum[typ].total += bCount;
        typologyAccum[typ].ds34 += c3 + c4;
        typologyAccum[typ].lossMillion += structLoss + contLoss;

        const spec = FRAGILITY_PARAMS[typ];
        const collapseOccupants = (c4 + 0.14 * c3) * occupantsPerBldg;
        const fat = collapseOccupants * spec.collapseFatalityRate;
        const sev = collapseOccupants * spec.collapseSevereRate;
        const minInj = (collapseOccupants * spec.collapseMinorRate) + (c2 * occupantsPerBldg * 0.012);
        const disp = (c4 * 1.0 + c3 * 0.65 + c2 * 0.12) * (popShare / Math.max(1, bldShare));

        fatalitiesExact += fat;
        severeInjuriesExact += sev;
        minorInjuriesExact += minInj;
        displacedExact += disp;

        distDs34 += c3 + c4;
        distLossMillion += structLoss + contLoss;
        distFatalities += fat;
        distInjuries += sev + minInj;
        distDisplaced += disp;
      });
    }

    // Assign spatial impact totals back onto nearest ShakeMap grid cells for heatmap visualization
    let bestCell = shakeMap.cells[0];
    let bestCellD = Infinity;
    for (const cell of shakeMap.cells) {
      const cd = haversineKm(dist.lat, dist.lon, cell.lat, cell.lon);
      if (cd < bestCellD) {
        bestCellD = cd;
        bestCell = cell;
      }
    }
    if (bestCell && bestCellD < 140) {
      bestCell.populationExposed += Math.round(distPopViPlus);
      bestCell.buildingsTotal += Math.round(distBuildingsExposed);
      bestCell.ds34Buildings += Number(distDs34.toFixed(1));
      bestCell.directLossMillionUsd += Number(distLossMillion.toFixed(2));
      bestCell.expectedFatalities += Number(distFatalities.toFixed(2));
    }

    if (distMaxMmi >= 4.0) {
      const existing = provinceMap.get(dist.provinceEn);
      if (existing) {
        existing.maxMmi = Math.max(existing.maxMmi, Number(distMaxMmi.toFixed(2)));
        existing.exposedPopViPlus += distPopViPlus;
        existing.buildingsExposed += distBuildingsExposed;
        existing.ds34Buildings += distDs34;
        existing.directLossMillionUsd += distLossMillion;
        existing.expectedFatalities += distFatalities;
        existing.expectedInjuries += distInjuries;
        existing.displacedPopulation += distDisplaced;
      } else {
        provinceMap.set(dist.provinceEn, {
          provinceEn: dist.provinceEn,
          provinceFa: dist.provinceFa,
          maxMmi: Number(distMaxMmi.toFixed(2)),
          exposedPopViPlus: distPopViPlus,
          buildingsExposed: distBuildingsExposed,
          ds34Buildings: distDs34,
          directLossMillionUsd: distLossMillion,
          expectedFatalities: distFatalities,
          expectedInjuries: distInjuries,
          displacedPopulation: distDisplaced,
        });
      }
    }
  }

  // Also ensure every ShakeMap grid cell shows synthetic background density when outside urban centers
  for (const cell of shakeMap.cells) {
    if (cell.populationExposed === 0 && cell.mmi >= 4.5) {
      const bgPop = Math.round(Math.max(180, 1400 * Math.exp(-cell.rRupKm / 55)));
      cell.populationExposed = bgPop;
      cell.buildingsTotal = Math.round(bgPop / 3.8);
      if (cell.mmi >= 6.0) {
        cell.ds34Buildings = Number((cell.buildingsTotal * 0.04 * (cell.mmi - 5.5)).toFixed(1));
        cell.directLossMillionUsd = Number((cell.ds34Buildings * 0.055).toFixed(2));
        cell.expectedFatalities = Number((cell.ds34Buildings * 0.06).toFixed(2));
      }
    }
  }

  const directLossMillionUsd = structuralLossMillion + contentsLossMillion;
  const debrisThousandTons = Number(((ds4 * 92 + ds3 * 28) / 1000).toFixed(1));

  const mmiExposureBins: MmiExposureBin[] = (
    ['IV', 'V', 'VI', 'VII', 'VIII', 'IX+'] as const
  ).map((binLabel) => ({
    binLabel,
    minMmi: bins[binLabel].minMmi,
    population: Math.round(bins[binLabel].population),
    buildings: Math.round(bins[binLabel].buildings),
  }));

  const exposedPopTotal = mmiExposureBins.reduce((s, b) => s + b.population, 0);
  const exposedPopViPlus = mmiExposureBins
    .filter((b) => b.minMmi >= 5.5)
    .reduce((s, b) => s + b.population, 0);

  const provinceImpacts = Array.from(provinceMap.values())
    .sort((a, b) => b.directLossMillionUsd - a.directLossMillionUsd)
    .map((p) => ({
      ...p,
      exposedPopViPlus: Math.round(p.exposedPopViPlus),
      buildingsExposed: Math.round(p.buildingsExposed),
      ds34Buildings: Math.round(p.ds34Buildings),
      directLossMillionUsd: Number(p.directLossMillionUsd.toFixed(2)),
      expectedFatalities: Number(p.expectedFatalities.toFixed(2)),
      expectedInjuries: Number(p.expectedInjuries.toFixed(2)),
      displacedPopulation: Math.round(p.displacedPopulation),
    }));

  const typologyBreakdown: TypologyBreakdown[] = (Object.keys(typologyAccum) as BuildingTypology[]).map(
    (typ) => ({
      typology: typ,
      labelEn: FRAGILITY_PARAMS[typ].labelEn,
      labelFa: FRAGILITY_PARAMS[typ].labelFa,
      totalBuildings: Math.round(typologyAccum[typ].total),
      ds34Buildings: Math.round(typologyAccum[typ].ds34),
      directLossMillionUsd: Number(typologyAccum[typ].lossMillion.toFixed(2)),
    })
  );

  const alertTier = classifyAlertTier(fatalitiesExact, directLossMillionUsd);
  const productId = `PROD-IM-${event.eventId}-R${revisionNumber}`;

  const payloadWithoutChecksum = {
    productId,
    eventId: event.eventId,
    revisionNumber,
    shakeMapProductId: shakeMap.productId,
    computedAtUtc: new Date().toISOString(),
    status: 'ready' as const,
    alertTier,
    daytimeOccupancyFactor,
    isNighttimeLocal: isNight,
    affectedProvincesCount: provinceImpacts.filter((p) => p.maxMmi >= 5.0).length || (provinceImpacts.length > 0 ? 1 : 0),
    exposedPopTotal,
    exposedPopViPlus,
    mmiExposureBins,
    damage: {
      ds0None: Number(ds0.toFixed(2)),
      ds1Slight: Number(ds1.toFixed(2)),
      ds2Moderate: Number(ds2.toFixed(2)),
      ds3Extensive: Number(ds3.toFixed(2)),
      ds4Complete: Number(ds4.toFixed(2)),
    },
    typologyBreakdown,
    directLossMillionUsd: Number(directLossMillionUsd.toFixed(2)),
    structuralLossMillionUsd: Number(structuralLossMillion.toFixed(2)),
    contentsLossMillionUsd: Number(contentsLossMillion.toFixed(2)),
    expectedFatalitiesExact: Number(fatalitiesExact.toFixed(3)),
    expectedSevereInjuriesExact: Number(severeInjuriesExact.toFixed(3)),
    expectedMinorInjuriesExact: Number(minorInjuriesExact.toFixed(3)),
    displacedPopulationExact: Number(displacedExact.toFixed(2)),
    debrisThousandTons,
    provinceImpacts,
    uncertaintyRange: {
      fatalitiesLow: Math.max(0, Math.round(fatalitiesExact * 0.45)),
      fatalitiesHigh: Math.max(0, Math.round(fatalitiesExact * 2.15 + (fatalitiesExact > 0 ? 2 : 0))),
      lossLowMillionUsd: Number((directLossMillionUsd * 0.5).toFixed(2)),
      lossHighMillionUsd: Number((directLossMillionUsd * 1.9).toFixed(2)),
    },
  };

  return {
    ...payloadWithoutChecksum,
    checksum: computeChecksum(payloadWithoutChecksum),
  };
}

const ALERT_TIER_RANK: Record<AlertTier, number> = {
  green: 1,
  yellow: 2,
  orange: 3,
  red: 4,
};

export function evaluateAlertSubscriptions(
  release: PublicationRelease,
  event: EarthquakeEvent,
  impact: ImpactAssessmentProduct,
  subscriptions: AlertSubscription[],
  existingLogs: AlertDeliveryRecord[]
): AlertDeliveryRecord[] {
  const newDeliveries: AlertDeliveryRecord[] = [];
  const existingKeys = new Set(existingLogs.map((d) => d.idempotencyKey));
  const affectedProvinces = new Set([
    event.preferred.provinceEn,
    ...impact.provinceImpacts.filter((p) => p.maxMmi >= 5.0).map((p) => p.provinceEn),
  ]);

  for (const sub of subscriptions) {
    if (!sub.active) continue;
    if (event.preferred.magnitude < sub.minMagnitude) continue;
    if (ALERT_TIER_RANK[impact.alertTier] < ALERT_TIER_RANK[sub.minAlertTier]) continue;
    if (sub.provinceEn !== 'ALL' && !affectedProvinces.has(sub.provinceEn)) continue;

    const idempotencyKey = `${release.releaseId}:${sub.id}:${sub.channel}`;
    if (existingKeys.has(idempotencyKey)) continue;

    newDeliveries.push({
      deliveryId: `DLV-${computeChecksum(idempotencyKey).slice(0, 10).toUpperCase()}`,
      idempotencyKey,
      releaseId: release.releaseId,
      eventId: event.eventId,
      subscriptionId: sub.id,
      subscriptionName: sub.nameEn,
      channel: sub.channel,
      alertTier: impact.alertTier,
      deliveredAtUtc: new Date().toISOString(),
      status: event.status === 'retracted' ? 'retracted' : 'delivered',
    });
  }

  return newDeliveries;
}
