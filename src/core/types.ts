import type { UsgsGeoJsonDetail, UsgsPagerAlert } from './usgsDetail.ts';

export type BuiltinSourceAgency =
  | 'USGS'
  | 'EMSC'
  | 'GFZ'
  | 'ISC'
  | 'RESIF'
  | 'GA'
  | 'REPLAY'
  | 'IRSC_SEED';

export type SourceAgency = BuiltinSourceAgency | (string & {});

export type FdsnWireFormat = 'geojson' | 'emsc_json' | 'text';

export interface FdsnAdaptorConfig {
  agency: SourceAgency;
  labelEn: string;
  labelFa: string;
  endpointUrl: string;
  format: FdsnWireFormat;
  minMagnitude: number;
  bboxStyle?: 'standard' | 'short';
  enabled: boolean;
  isBuiltin?: boolean;
}

export type EventStatus = 'preliminary' | 'validated' | 'reviewed' | 'retracted';

export type AlertTier = 'green' | 'yellow' | 'orange' | 'red';

export type SeismotectonicZoneId =
  | 'zagros'
  | 'alborz'
  | 'central_iran'
  | 'azerbaijan'
  | 'kopeh_dagh'
  | 'makran';

export type BuildingTypology =
  | 'URM_ADOBE'
  | 'SEMI_ENG_MASONRY'
  | 'RC_FRAME'
  | 'STEEL_FRAME';

export type MapLayerType =
  | 'mmi'
  | 'pga'
  | 'pgv'
  | 'exposure'
  | 'damage'
  | 'loss'
  | 'casualties';

export type ReportTemplateType =
  | 'event_bulletin'
  | 'shakemap_report'
  | 'rapid_impact_report';

export interface SourceRecord {
  sourceRecordId: string;
  agency: SourceAgency;
  externalEventId: string;
  receivedAtUtc: string;
  originTimeUtc: string;
  latitude: number;
  longitude: number;
  depthKm: number;
  magnitude: number;
  magnitudeType: 'Mw' | 'mb' | 'ML' | 'Mww';
  regionEn: string;
  regionFa: string;
  stationCount?: number;
  azimuthalGap?: number;
  payloadChecksum: string;
  sourceUrl?: string;
  detailUrl?: string;
  dminDeg?: number;
  rmsSec?: number;
  feltCount?: number;
  cdiMax?: number;
  usgsMmi?: number;
  usgsAlert?: UsgsPagerAlert;
  significance?: number;
  tsunamiFlag?: 0 | 1;
  productTypes?: string[];
  usgsDetail?: UsgsGeoJsonDetail;
  quarantined?: boolean;
  quarantineReason?: string;
}

export interface PreferredSolution {
  originTimeUtc: string;
  latitude: number;
  longitude: number;
  depthKm: number;
  magnitude: number;
  magnitudeType: string;
  primaryAgency: SourceAgency;
  regionEn: string;
  regionFa: string;
  provinceEn: string;
  provinceFa: string;
  seismotectonicZone: SeismotectonicZoneId;
}

export interface EventRevision {
  revisionNumber: number;
  revisionId: string;
  createdAtUtc: string;
  triggerReason: string;
  changedFields: string[];
  policyDecision: 'recompute_all' | 'metadata_only' | 'retract';
  solution: PreferredSolution;
  status: EventStatus;
}

export interface ShakeMapGridCell {
  cellId: string;
  row: number;
  col: number;
  lat: number;
  lon: number;
  rRupKm: number;
  vs30: number;
  pgaG: number;
  pgvCms: number;
  sa03G: number;
  sa10G: number;
  mmi: number;
  sigmaTotal: number;
  populationExposed: number;
  buildingsTotal: number;
  ds34Buildings: number;
  directLossMillionUsd: number;
  expectedFatalities: number;
}

export interface GmpeWeight {
  modelId: string;
  label: string;
  weight: number;
}

export interface ShakeMapProduct {
  productId: string;
  eventId: string;
  revisionNumber: number;
  versionLabel: string;
  computedAtUtc: string;
  status: 'ready' | 'archived' | 'failed';
  conditioningMode: 'model_based' | 'observation_conditioned';
  faultStrikeDeg: number;
  ruptureLengthKm: number;
  gmpeWeights: GmpeWeight[];
  bounds: {
    minLat: number;
    maxLat: number;
    minLon: number;
    maxLon: number;
  };
  gridSize: number;
  maxMmi: number;
  maxPgaG: number;
  maxPgvCms: number;
  maxSa03G: number;
  maxSa10G: number;
  meanSigma: number;
  qcPassed: boolean;
  qcNotes: string[];
  checksum: string;
  cells: ShakeMapGridCell[];
}

export interface DamageDistribution {
  ds0None: number;
  ds1Slight: number;
  ds2Moderate: number;
  ds3Extensive: number;
  ds4Complete: number;
}

export interface TypologyBreakdown {
  typology: BuildingTypology;
  labelEn: string;
  labelFa: string;
  totalBuildings: number;
  ds34Buildings: number;
  directLossMillionUsd: number;
}

export interface ProvinceImpactRow {
  provinceEn: string;
  provinceFa: string;
  maxMmi: number;
  exposedPopViPlus: number;
  buildingsExposed: number;
  ds34Buildings: number;
  directLossMillionUsd: number;
  expectedFatalities: number;
  expectedInjuries: number;
  displacedPopulation: number;
}

export interface MmiExposureBin {
  binLabel: 'IV' | 'V' | 'VI' | 'VII' | 'VIII' | 'IX+';
  minMmi: number;
  population: number;
  buildings: number;
}

export interface ImpactAssessmentProduct {
  productId: string;
  eventId: string;
  revisionNumber: number;
  shakeMapProductId: string;
  computedAtUtc: string;
  status: 'ready' | 'pending' | 'failed';
  alertTier: AlertTier;
  daytimeOccupancyFactor: number;
  isNighttimeLocal: boolean;
  affectedProvincesCount: number;
  exposedPopTotal: number;
  exposedPopViPlus: number;
  mmiExposureBins: MmiExposureBin[];
  damage: DamageDistribution;
  typologyBreakdown: TypologyBreakdown[];
  directLossMillionUsd: number;
  structuralLossMillionUsd: number;
  contentsLossMillionUsd: number;
  expectedFatalitiesExact: number;
  expectedSevereInjuriesExact: number;
  expectedMinorInjuriesExact: number;
  displacedPopulationExact: number;
  debrisThousandTons: number;
  provinceImpacts: ProvinceImpactRow[];
  uncertaintyRange: {
    fatalitiesLow: number;
    fatalitiesHigh: number;
    lossLowMillionUsd: number;
    lossHighMillionUsd: number;
  };
  checksum: string;
}

export interface PublicationRelease {
  releaseId: string;
  eventId: string;
  revisionNumber: number;
  createdAtUtc: string;
  isLatest: boolean;
  isHistoricalArchive: boolean;
  conditioningMode: 'model_based' | 'observation_conditioned';
  shakeMapProductId: string;
  impactProductId: string;
  alertTier: AlertTier;
  manifestChecksum: string;
  releaseNoteEn: string;
  releaseNoteFa: string;
}

export interface OutboxJob {
  jobId: string;
  eventId: string;
  targetRevision: number;
  jobType: 'shakemap' | 'impact' | 'report';
  status: 'completed' | 'archived_stale' | 'skipped_policy' | 'failed';
  createdAtUtc: string;
  completedAtUtc: string;
  idempotencyKey: string;
  note: string;
}

export interface EarthquakeEvent {
  eventId: string;
  createdAtUtc: string;
  updatedAtUtc: string;
  latestRevision: number;
  latestReleaseId: string;
  status: EventStatus;
  isReplay: boolean;
  replayScenarioId?: string;
  preferred: PreferredSolution;
  sourceRecords: SourceRecord[];
  revisions: EventRevision[];
  shakeMaps: ShakeMapProduct[];
  impacts: ImpactAssessmentProduct[];
  releases: PublicationRelease[];
}

export interface AlertSubscription {
  id: string;
  nameEn: string;
  nameFa: string;
  provinceEn: string; // 'ALL' or specific province
  minMagnitude: number;
  minAlertTier: AlertTier;
  channel: 'webhook' | 'email' | 'sms' | 'api';
  targetAddress: string;
  active: boolean;
  createdAtUtc: string;
}

export interface AlertDeliveryRecord {
  deliveryId: string;
  idempotencyKey: string;
  releaseId: string;
  eventId: string;
  subscriptionId: string;
  subscriptionName: string;
  channel: AlertSubscription['channel'];
  alertTier: AlertTier;
  deliveredAtUtc: string;
  status: 'delivered' | 'pending_retry' | 'retracted';
  attemptCount?: number;
  nextRetryAtUtc?: string;
  lastError?: string;
}

export interface SourceHealthStatus {
  agency: SourceAgency;
  labelEn: string;
  labelFa: string;
  endpointUrl: string;
  format?: FdsnWireFormat;
  isBuiltin?: boolean;
  status: 'connected' | 'degraded' | 'offline';
  lastSyncUtc: string | null;
  lastSuccessfulSyncUtc?: string | null;
  lastLatencyMs: number | null;
  recordsIngested: number;
  note?: string;
}

export interface HistoricalScenario {
  scenarioId: string;
  titleEn: string;
  titleFa: string;
  yearGregorian: number;
  yearJalali: number;
  originTimeUtc: string;
  latitude: number;
  longitude: number;
  depthKm: number;
  summaryEn: string;
  summaryFa: string;
  magnitude: number;
  provinceEn: string;
  provinceFa: string;
  faultNameEn: string;
  faultNameFa: string;
  strikeDeg: number;
  historicalFatalities?: number;
  historicalInjuries?: number;
  historicalDisplaced?: number;
  sourceRecords: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>[];
  revisionUpdateRecord?: Omit<SourceRecord, 'sourceRecordId' | 'payloadChecksum'>;
}

export interface HistoricalFdsnRecord {
  externalEventId: string;
  agency: SourceAgency;
  originTimeUtc: string;
  latitude: number;
  longitude: number;
  depthKm: number;
  magnitude: number;
  magnitudeType: SourceRecord['magnitudeType'];
  regionEn: string;
  regionFa: string;
  provinceEn: string;
  provinceFa: string;
  seismotectonicZone: SeismotectonicZoneId;
  stationCount?: number;
  azimuthalGap?: number;
  usgsUrl?: string;
}

export interface PlatformStore {
  version: number;
  nextEventSeq: Record<string, number>;
  events: EarthquakeEvent[];
  outboxJobs: OutboxJob[];
  subscriptions: AlertSubscription[];
  deliveryLogs: AlertDeliveryRecord[];
  sourceHealth: SourceHealthStatus[];
  customFdsnAdaptors?: FdsnAdaptorConfig[];
  syncWatermarks?: Partial<Record<string, string>>;
}

