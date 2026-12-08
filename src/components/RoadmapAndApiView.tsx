import React, { useState } from 'react';
import { CheckCircle2, Clock, Play } from 'lucide-react';
import type { Lang } from '../i18n';

interface RoadmapPhase {
  phaseNum: number;
  titleEn: string;
  titleFa: string;
  scopeStatus: 'active_core' | 'roadmap_planned';
  subsystems: string;
  modelFamily: string;
  todos: { id: string; en: string; fa: string; done: boolean }[];
}

const ROADMAP_PHASES: RoadmapPhase[] = [
  {
    phaseNum: 1,
    titleEn: 'Phase 1 — Earthquake Monitoring Platform',
    titleFa: 'فاز ۱ — زیرساخت پایش و مدیریت رخدادها',
    scopeStatus: 'active_core',
    subsystems: 'S01 Acquisition · S02 Event Manager · S03 Outbox · S12 WebGIS · S13 API',
    modelFamily: 'ComCat Multi-Source Core',
    todos: [
      { id: '1.1', en: 'USGS, EMSC, GFZ FDSN adapters + raw payload checksums', fa: 'آداپتورهای USGS، EMSC و GFZ همراه با چک‌سام خام', done: true },
      { id: '1.2', en: 'Spatio-temporal event association & EQ-YYYY-NNNNNN permanent IDs', fa: 'تطبیق مکانی-زمانی و تخصیص شناسه دائمی EQ-YYYY-NNNNNN', done: true },
      { id: '1.3', en: 'Preferred solution scoring, immutable revisions & Processing Policy', fa: 'رتبه‌بندی راه‌حل برتر، نسخه‌های تغییرناپذیر و سیاست پردازش', done: true },
      { id: '1.4', en: 'Public /api/v1/* & Internal /internal/v1/* gateway + catalog UI', fa: 'درگاه API عمومی/داخلی و رابط کاتالوگ و نقشه زنده ایران', done: true },
    ],
  },
  {
    phaseNum: 2,
    titleEn: 'Phase 2 — Iran ShakeMap Ground Motion Platform',
    titleFa: 'فاز ۲ — موتور مدل‌سازی جنبش زمین (ShakeMap)',
    scopeStatus: 'active_core',
    subsystems: 'S05 Hazard/Site Registry · S06 Ground Motion · S08 Release Manifest',
    modelFamily: 'Risk-EQ Core',
    todos: [
      { id: '2.1', en: '6 Iran seismotectonic zones, fault traces & interpolated Vs30 proxy grid', fa: '۶ پهنه لرزه‌زمین‌ساختی ایران، گسل‌های فعال و شبکه Vs30', done: true },
      { id: '2.2', en: 'Wells & Coppersmith fault scaling + regional GMPE logic trees', fa: 'مقیاس گسلش ولز-کوپراسمیت و درخت منطقی GMPE منطقه‌ای', done: true },
      { id: '2.3', en: 'PGA, PGV, SA(0.3s/1.0s), MMI(I–XII) spatial grids & GeoJSON download', fa: 'شبکه‌های مکانی PGA، PGV، شتاب طیفی، MMI و خروجی GeoJSON', done: true },
      { id: '2.4', en: 'Automated QC gates, atomic PublicationRelease & Revision Guard', fa: 'گیت‌های کنترل کیفیت، انتشار اتمیک و نگهبان نسخه', done: true },
    ],
  },
  {
    phaseNum: 3,
    titleEn: 'Phase 3 — Rapid Impact Assessment & Reporting',
    titleFa: 'فاز ۳ — ارزیابی سریع پیامدها و گزارش‌دهی',
    scopeStatus: 'active_core',
    subsystems: 'S05 Exposure DB · S07 Impact Engine · S09 Alerts · S10 Reports',
    modelFamily: 'SysCat + Risk-EQ',
    todos: [
      { id: '3.1', en: 'National residential exposure stock across 4 building typologies & day/night occupancy', fa: 'بانک مواجهه ملی در ۴ رده سازه‌ای با ضریب اشغال روز/شب', done: true },
      { id: '3.2', en: 'Unrounded DS0–DS4 fragility damage, economic loss, fatalities & displaced counts', fa: 'محاسبه اعشاری خرابی DS0–DS4، خسارت مالی، تلفات و آوارگان', done: true },
      { id: '3.3', en: 'PAGER Green/Yellow/Orange/Red scale + idempotent alert subscriptions', fa: 'طبقه‌بندی PAGER و اشتراک هشدار با کلید یکتای Idempotency', done: true },
      { id: '3.4', en: 'Release-frozen bilingual PDF/Print reports & dedicated Historical Earthquakes archive tab', fa: 'گزارش‌های چاپی قفل‌شده روی نسخه و تب مستقل زلزله‌های تاریخی', done: true },
    ],
  },
  {
    phaseNum: 4,
    titleEn: 'Phase 4 — Observation-Based Updating & Uncertainty',
    titleFa: 'فاز ۴ — به‌روزرسانی مبتنی بر مشاهدات و عدم قطعیت',
    scopeStatus: 'roadmap_planned',
    subsystems: 'S04 Observation Mgmt · S06 MVN Conditioning · S07 Correlated Fields',
    modelFamily: 'Risk-EQ + Field Conditioning',
    todos: [
      { id: '4.1', en: 'BHRC/IIEES strong-motion waveform metadata & automated baseline/spike QC', fa: 'اتصال شتاب‌نگارهای BHRC/IIEES و کنترل کیفیت خودکار رکوردها', done: false },
      { id: '4.2', en: 'Multivariate Normal (MVN) spatial conditioning with station residuals', fa: 'درون‌یابی شرطی با باقی‌مانده ایستگاهی و کاهش عدم قطعیت محلی', done: false },
      { id: '4.3', en: 'Monte Carlo spatially correlated fields for P05 / P50 / P95 impact bands', fa: 'تولید میدان‌های همبسته احتمالاتی برای بازه‌های P05 / P50 / P95', done: false },
      { id: '4.4', en: 'Satellite building-damage proxies & DYFI macroseismic survey fusion', fa: 'تلفیق نقشه‌های ماهواره‌ای و گزارش‌های مردمی شدت زلزله', done: false },
    ],
  },
  {
    phaseNum: 5,
    titleEn: 'Phase 5 — Sectoral & Financial Impact Assessment',
    titleFa: 'فاز ۵ — تحلیل تخصصی زیرساخت‌ها، صنایع و بیمه',
    scopeStatus: 'roadmap_planned',
    subsystems: 'S06 Secondary Hazards · S07 Lifelines · Multi-Tenant RBAC',
    modelFamily: 'IndusCat + FiCat-EQ',
    todos: [
      { id: '5.1', en: 'Critical facilities (hospitals, schools) & power/gas/water/road lifeline fragility', fa: 'آسیب‌پذیری مراکز حیاتی و شبکه‌های برق، گاز، آب و جاده', done: false },
      { id: '5.2', en: 'Co-seismic landslide & liquefaction secondary hazard susceptibility layers', fa: 'مدل‌سازی خطرات ثانویه زمین‌لغزش و روان‌گرایی لرزه‌ای', done: false },
      { id: '5.3', en: 'FiCat-EQ insured portfolio deductibles/treaties & IndusCat industrial downtime', fa: 'تحلیل پرتفوی بیمه‌ای FiCat-EQ و وقفه تولید صنعتی IndusCat', done: false },
    ],
  },
  {
    phaseNum: 6,
    titleEn: 'Phase 6 — Earthquake Decision Support & Recovery',
    titleFa: 'فاز ۶ — پشتیبانی تصمیم، تخصیص منابع و بازیابی',
    scopeStatus: 'roadmap_planned',
    subsystems: 'Decision Support Layer · Resource Routing · Recovery Curves',
    modelFamily: 'GovernCat + ResiCat + SocioCat',
    todos: [
      { id: '6.1', en: 'Emergency needs vs provincial stockpile capacity gap analysis (SAR, tents, medical)', fa: 'تحلیل شکاف نیازهای امدادی (چادر، SAR، تخت تروما) نسبت به ظرفیت استانی', done: false },
      { id: '6.2', en: 'Road-damage-aware optimal dispatch & intervention priority ranking', fa: 'اولویت‌بندی مناطق و مسیریابی بهینه اعزام با لحاظ آسیب جاده‌ای', done: false },
      { id: '6.3', en: 'ResiCat housing recovery trajectories & SocioCat macro-socioeconomic impacts', fa: 'تحلیل بازیابی تاب‌آوری مسکن (ResiCat) و پیامدهای اجتماعی-اقتصادی (SocioCat)', done: false },
    ],
  },
];

interface RoadmapAndApiViewProps {
  lang: Lang;
  sampleEventId: string;
}

export const RoadmapAndApiView: React.FC<RoadmapAndApiViewProps> = ({ lang, sampleEventId }) => {
  const [endpoint, setEndpoint] = useState(`/api/v1/events/${sampleEventId}/summary`);
  const [apiResponse, setApiResponse] = useState<string>('');
  const [fetching, setFetching] = useState(false);

  const presetEndpoints = [
    '/api/v1/events',
    `/api/v1/events/${sampleEventId}`,
    `/api/v1/events/${sampleEventId}/summary`,
    `/api/v1/events/${sampleEventId}/revisions`,
    `/api/v1/events/${sampleEventId}/products`,
    '/api/v1/meta/overview',
    '/api/v1/alerts/subscriptions',
    '/api/v1/logs',
    '/api/v1/historical/fdsn?startYear=1970&endYear=2026&minMag=5.5&limit=50',
  ];

  const runApiQuery = async (targetPath: string) => {
    setEndpoint(targetPath);
    setFetching(true);
    try {
      const res = await fetch(targetPath);
      const data = await res.json();
      setApiResponse(JSON.stringify(data, null, 2));
    } catch (err) {
      setApiResponse(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setFetching(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* 6-Phase Roadmap & TODO Matrix */}
      <section className="space-y-4">
        <div>
          <h2 className="text-lg font-bold text-[var(--ink-primary)]">
            {lang === 'fa'
              ? 'نقشه راه ۶ مرحله‌ای و فهرست وظایف پیاده‌سازی (Roadmap & Phase TODOs)'
              : '6-Phase Platform Roadmap & Implementation TODO Lists'}
          </h2>
          <p className="text-xs text-[var(--ink-secondary)] mt-1">
            {lang === 'fa'
              ? 'فازهای ۱ تا ۳ هسته عملیاتی فعلی هستند که در همین سامانه اجرا شده‌اند؛ فازهای ۴ تا ۶ به‌عنوان مراحل آتی نقشه راه تعریف شده‌اند.'
              : 'Phases 1–3 form the active operational core running in this platform; Phases 4–6 represent the planned roadmap extensions across S04–S12 and Risk-EQ/SysCat/GovernCat models.'}
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {ROADMAP_PHASES.map((phase) => {
            const isActiveCore = phase.scopeStatus === 'active_core';
            return (
              <div
                key={phase.phaseNum}
                className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="text-xs font-mono text-[var(--ink-secondary)]">
                      {phase.subsystems}
                    </div>
                    <h3 className="text-sm font-bold text-[var(--ink-primary)] mt-0.5">
                      {lang === 'fa' ? phase.titleFa : phase.titleEn}
                    </h3>
                  </div>
                  <span
                    className={`text-[11px] font-semibold px-2.5 py-0.5 rounded border whitespace-nowrap ${
                      isActiveCore
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/30 dark:text-emerald-300 dark:border-emerald-800'
                        : 'bg-[var(--bg-subtle)] text-[var(--ink-secondary)] border-[var(--border-hairline)]'
                    }`}
                  >
                    {isActiveCore
                      ? lang === 'fa'
                        ? 'هسته عملیاتی فعال'
                        : 'Active Build (Implemented)'
                      : lang === 'fa'
                        ? 'در نقشه راه آتی'
                        : 'Planned Roadmap'}
                  </span>
                </div>

                <div className="text-[11px] font-mono text-[var(--accent-seismic)]">
                  Model Family: {phase.modelFamily}
                </div>

                <ul className="space-y-2 pt-1 border-t border-[var(--border-hairline)] text-xs">
                  {phase.todos.map((item) => (
                    <li key={item.id} className="flex items-start gap-2">
                      {item.done ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Clock className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" />
                      )}
                      <span className={item.done ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)]'}>
                        <strong className="font-mono me-1.5">{item.id}</strong>
                        {lang === 'fa' ? item.fa : item.en}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </div>
      </section>

      {/* Live API Explorer (S13) */}
      <section className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold">
              {lang === 'fa' ? 'کاوشگر زنده API سامانه (S13 Gateway)' : 'Live Platform REST API Explorer (S13)'}
            </h2>
            <p className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa'
                ? 'تمامی داده‌های رابط کاربری از طریق همین قراردادهای API دریافت می‌شوند.'
                : 'Inspect live JSON payloads directly from the running Express /api/v1 endpoints.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => runApiQuery(endpoint)}
            disabled={fetching}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold rounded bg-[var(--accent-seismic)] text-white"
          >
            <Play className="w-3.5 h-3.5" />
            {fetching ? (lang === 'fa' ? 'در حال اجرا...' : 'Running...') : lang === 'fa' ? 'اجرای درخواست' : 'Execute GET'}
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {presetEndpoints.map((ep) => (
            <button
              key={ep}
              type="button"
              onClick={() => runApiQuery(ep)}
              className={`px-2.5 py-1 text-xs font-mono rounded border transition-colors ${
                endpoint === ep
                  ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border-transparent'
                  : 'bg-[var(--bg-canvas)] text-[var(--ink-primary)] border-[var(--border-hairline)]'
              }`}
            >
              GET {ep}
            </button>
          ))}
        </div>

        <pre
          dir="ltr"
          className="p-4 rounded-md bg-slate-950 text-slate-100 text-xs font-mono overflow-auto max-h-96"
        >
          {apiResponse || '// Select any endpoint above or click Execute GET to inspect live server JSON'}
        </pre>
      </section>
    </div>
  );
};
