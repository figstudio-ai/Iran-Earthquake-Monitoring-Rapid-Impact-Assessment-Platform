import type { AlertTier, EventStatus, MapLayerType } from './core/types';

export type Lang = 'en' | 'fa';

export const STRINGS = {
  en: {
    brandTitle: 'Iran Seismic Monitor',
    navMonitor: 'Monitor',
    navArchive: 'Historical Earthquakes',
    navEvent: 'Event Detail',
    navAlerts: 'Alerts & Reports',
    navRoadmap: 'Roadmap & API',
    autoSyncLabel: 'Auto-sync · 1m',
    autoSyncing: 'Auto-syncing FDSN...',
    offlinePausedLabel: 'Offline · Auto-sync paused',
    queuedSuffix: 'queued',
    runReplayLabel: 'Historical Replay',
    runReplayBtn: 'Run Replay',
    runningReplayBtn: 'Replaying...',
    addSourceBtn: 'Inject Report',
    lightMode: 'Light',
    darkMode: 'Dark',
    kpiEvents: 'Tracked Events',
    kpiMaxMag: 'Peak Magnitude',
    kpiExposed: 'Exposed (MMI VI+)',
    kpiActiveFeeds: 'Connected Feeds',
    catalogTitle: 'Seismic Event Catalog',
    searchPlaceholder: 'Search ID, region, province...',
    minMagLabel: 'Min Mag',
    streamLabel: 'Stream',
    streamAll: 'All Streams',
    streamLive: 'Live & Recent',
    streamReplay: 'Historical Replays',
    tierLabel: 'Impact Tier',
    tierAll: 'All Tiers',
    resetFilters: 'Reset',
    emptyCatalogTitle: 'No matching seismic events found',
    emptyCatalogDesc: 'Adjust magnitude or stream filters, or launch a historical Iran earthquake replay.',
    colEventId: 'Event ID',
    colMag: 'Mag',
    colRegion: 'Region & Province',
    colDepth: 'Depth',
    colSources: 'Sources',
    colMaxMmi: 'Max MMI',
    colImpact: 'Impact Tier',
    colTime: 'Origin Time',
    modelBasedDisclaimer: 'Model-Based Rapid Estimate · Not an earthquake prediction or early warning',
    selectEventPrompt: 'Select an earthquake from the catalog or run a historical replay to inspect details.',
    backToMonitor: 'Back to Monitor',
    releaseLabel: 'Active Release',
    latestBadge: 'Latest',
    historicalBadge: 'Archived',
    tabs: {
      overview: 'Overview',
      details: 'Event Details',
      shakemap: 'ShakeMap',
      observations: 'Observations',
      exposure: 'Exposure',
      damage: 'Damage',
      loss: 'Economic Loss',
      casualties: 'Casualties',
      infrastructure: 'Infrastructure',
      emergency: 'Emergency Needs',
      reports: 'Reports',
      versions: 'Versions',
      downloads: 'Downloads',
      methodology: 'Methodology',
    },
    layers: {
      mmi: 'MMI Intensity',
      pga: 'PGA (g)',
      pgv: 'PGV (cm/s)',
      exposure: 'Population VI+',
      damage: 'DS3–DS4 Damage',
      loss: 'Direct Loss ($M)',
      casualties: 'Fatalities',
    } as Record<MapLayerType, string>,
    tiers: {
      green: 'Green · Limited',
      yellow: 'Yellow · Significant',
      orange: 'Orange · Severe',
      red: 'Red · Critical',
    } as Record<AlertTier, string>,
    statuses: {
      preliminary: 'Preliminary',
      validated: 'Validated',
      reviewed: 'Reviewed',
      retracted: 'Retracted',
    } as Record<EventStatus, string>,
  },
  fa: {
    brandTitle: 'پایش زلزله ایران',
    navMonitor: 'پایش زنده',
    navArchive: 'زلزله‌های تاریخی',
    navEvent: 'صفحه رخداد',
    navAlerts: 'اعلان و گزارش',
    navRoadmap: 'نقشه راه و API',
    autoSyncLabel: 'همگام‌سازی خودکار · ۱ دقیقه',
    autoSyncing: 'در حال همگام‌سازی خودکار...',
    offlinePausedLabel: 'آفلاین · توقف همگام‌سازی خودکار',
    queuedSuffix: 'در صف ارسال',
    runReplayLabel: 'بازپخش تاریخی',
    runReplayBtn: 'اجرای بازپخش',
    runningReplayBtn: 'در حال بازپخش...',
    addSourceBtn: 'ثبت گزارش دستی',
    lightMode: 'روشن',
    darkMode: 'تیره',
    kpiEvents: 'رخدادهای ثبت‌شده',
    kpiMaxMag: 'بیشترین بزرگی',
    kpiExposed: 'جمعیت در معرض VI+',
    kpiActiveFeeds: 'منابع متصل',
    catalogTitle: 'فهرست رخدادهای لرزه‌ای',
    searchPlaceholder: 'جست‌وجوی شناسه، منطقه یا استان...',
    minMagLabel: 'حداقل بزرگی',
    streamLabel: 'جریان داده',
    streamAll: 'همه جریان‌ها',
    streamLive: 'زنده و اخیر',
    streamReplay: 'بازپخش‌های تاریخی',
    tierLabel: 'سطح پیامد',
    tierAll: 'همه سطوح',
    resetFilters: 'بازنشانی',
    emptyCatalogTitle: 'رخدادی با این فیلترها یافت نشد',
    emptyCatalogDesc: 'فیلتر بزرگی یا جریان را تغییر دهید یا یکی از سناریوهای تاریخی ایران را بازپخش کنید.',
    colEventId: 'شناسه رخداد',
    colMag: 'بزرگی',
    colRegion: 'منطقه و استان',
    colDepth: 'عمق',
    colSources: 'منابع',
    colMaxMmi: 'حداکثر MMI',
    colImpact: 'سطح پیامد',
    colTime: 'زمان وقوع',
    modelBasedDisclaimer: 'برآورد سریع مدل‌محور · این سامانه پیش‌بینی زلزله یا هشدار پیش‌هنگام نیست',
    selectEventPrompt: 'برای بررسی جزئیات، یک رخداد را از فهرست انتخاب کنید یا بازپخش تاریخی را اجرا نمایید.',
    backToMonitor: 'بازگشت به پایش',
    releaseLabel: 'نسخه انتشار',
    latestBadge: 'آخرین نسخه',
    historicalBadge: 'بایگانی تاریخی',
    tabs: {
      overview: 'نمای کلی',
      details: 'جزئیات رخداد',
      shakemap: 'نقشه جنبش زمین',
      observations: 'مشاهدات ایستگاهی',
      exposure: 'جمعیت در معرض',
      damage: 'خرابی ساختمان‌ها',
      loss: 'خسارت اقتصادی',
      casualties: 'تلفات و مصدومان',
      infrastructure: 'زیرساخت‌ها',
      emergency: 'نیازهای امدادی',
      reports: 'گزارش‌ها',
      versions: 'تاریخچه نسخه‌ها',
      downloads: 'دریافت فایل‌ها',
      methodology: 'روش‌شناسی علمی',
    },
    layers: {
      mmi: 'شدت مرکالی (MMI)',
      pga: 'بیشینه شتاب (g)',
      pgv: 'بیشینه سرعت (cm/s)',
      exposure: 'جمعیت در معرض VI+',
      damage: 'خرابی گسترده/کامل',
      loss: 'خسارت مستقیم (میلیون دلار)',
      casualties: 'فوت‌شدگان برآوردی',
    } as Record<MapLayerType, string>,
    tiers: {
      green: 'سبز · محدود',
      yellow: 'زرد · قابل توجه',
      orange: 'نارنجی · شدید',
      red: 'قرمز · بسیار شدید',
    } as Record<AlertTier, string>,
    statuses: {
      preliminary: 'اولیه',
      validated: 'اعتبارسنجی‌شده',
      reviewed: 'بازبینی‌شده',
      retracted: 'ابطال‌شده',
    } as Record<EventStatus, string>,
  },
} as const;

export function formatNum(value: number, lang: Lang, decimals = 0): string {
  if (!Number.isFinite(value)) return '—';
  return new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatDateTime(isoUtc: string, lang: Lang): string {
  const d = new Date(isoUtc);
  if (Number.isNaN(d.getTime())) return isoUtc;
  if (lang === 'fa') {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', {
      timeZone: 'Asia/Tehran',
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  }
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d) + ' UTC';
}

export function getAlertTierColors(tier: AlertTier): {
  bg: string;
  text: string;
  border: string;
  hex: string;
} {
  switch (tier) {
    case 'red':
      return {
        bg: 'bg-rose-50 dark:bg-rose-950/40',
        text: 'text-rose-700 dark:text-rose-300',
        border: 'border-rose-200 dark:border-rose-800/70',
        hex: '#dc2626',
      };
    case 'orange':
      return {
        bg: 'bg-orange-50 dark:bg-orange-950/40',
        text: 'text-orange-700 dark:text-orange-300',
        border: 'border-orange-200 dark:border-orange-800/70',
        hex: '#ea580c',
      };
    case 'yellow':
      return {
        bg: 'bg-amber-50 dark:bg-amber-950/40',
        text: 'text-amber-700 dark:text-amber-300',
        border: 'border-amber-200 dark:border-amber-800/70',
        hex: '#d97706',
      };
    default:
      return {
        bg: 'bg-emerald-50 dark:bg-emerald-950/40',
        text: 'text-emerald-700 dark:text-emerald-300',
        border: 'border-emerald-200 dark:border-emerald-800/70',
        hex: '#16a34a',
      };
  }
}

export function getMmiRoman(mmi: number): string {
  const rounded = Math.round(mmi);
  const romans = ['I', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  return romans[Math.min(12, Math.max(1, rounded))];
}
