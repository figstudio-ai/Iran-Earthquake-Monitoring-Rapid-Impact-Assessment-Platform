import React, { useMemo } from 'react';
import { Printer } from 'lucide-react';
import type {
  EarthquakeEvent,
  ImpactAssessmentProduct,
  ProvinceImpactRow,
  PublicationRelease,
  ReportTemplateType,
  ShakeMapProduct,
} from '../core/types';
import {
  formatDateTime,
  formatNum,
  getAlertTierColors,
  getMmiRoman,
  STRINGS,
  type Lang,
} from '../i18n';
import { DataTable, type DataTableColumn } from './DataTable';

interface ReportSheetProps {
  lang: Lang;
  event: EarthquakeEvent;
  release: PublicationRelease;
  shakeMap: ShakeMapProduct | undefined;
  impact: ImpactAssessmentProduct | undefined;
  template: ReportTemplateType;
  onTemplateChange: (t: ReportTemplateType) => void;
}

export const ReportSheet: React.FC<ReportSheetProps> = ({
  lang,
  event,
  release,
  shakeMap,
  impact,
  template,
  onTemplateChange,
}) => {
  const t = STRINGS[lang];
  const rev = event.revisions.find((r) => r.revisionNumber === release.revisionNumber);
  const sol = rev?.solution ?? event.preferred;
  const tierColors = getAlertTierColors(release.alertTier);

  const provinceColumns = useMemo<DataTableColumn<ProvinceImpactRow>[]>(
    () => [
      {
        key: 'province',
        header: lang === 'fa' ? 'استان' : 'Province',
        sortValue: (r) => (lang === 'fa' ? r.provinceFa : r.provinceEn),
        searchValue: (r) => `${r.provinceEn} ${r.provinceFa}`,
        cellClassName: 'font-medium',
        render: (r) => (lang === 'fa' ? r.provinceFa : r.provinceEn),
      },
      {
        key: 'maxMmi',
        header: 'Max MMI',
        align: 'end',
        sortValue: (r) => r.maxMmi,
        searchValue: (r) => `${getMmiRoman(r.maxMmi)} ${r.maxMmi.toFixed(1)}`,
        numericSearchValue: (r) => r.maxMmi,
        cellClassName: 'font-mono tabular-nums',
        render: (r) => getMmiRoman(r.maxMmi),
      },
      {
        key: 'exposedPop',
        header: lang === 'fa' ? 'جمعیت VI+' : 'Exposed VI+',
        align: 'end',
        sortValue: (r) => r.exposedPopViPlus,
        searchValue: (r) => String(r.exposedPopViPlus),
        numericSearchValue: (r) => r.exposedPopViPlus,
        cellClassName: 'font-mono tabular-nums',
        render: (r) => formatNum(r.exposedPopViPlus, lang),
      },
      {
        key: 'ds34',
        header: lang === 'fa' ? 'ساختمان DS3-4' : 'DS3–4 Bldgs',
        align: 'end',
        sortValue: (r) => r.ds34Buildings,
        searchValue: (r) => String(r.ds34Buildings),
        numericSearchValue: (r) => r.ds34Buildings,
        cellClassName: 'font-mono tabular-nums',
        render: (r) => formatNum(r.ds34Buildings, lang),
      },
      {
        key: 'loss',
        header: lang === 'fa' ? 'خسارت ($M)' : 'Loss ($M)',
        align: 'end',
        sortValue: (r) => r.directLossMillionUsd,
        searchValue: (r) => r.directLossMillionUsd.toFixed(2),
        numericSearchValue: (r) => r.directLossMillionUsd,
        cellClassName: 'font-mono tabular-nums',
        render: (r) => `$${formatNum(r.directLossMillionUsd, lang, 2)}`,
      },
    ],
    [lang]
  );

  const templateTitle =
    template === 'event_bulletin'
      ? lang === 'fa'
        ? 'بولتن مشخصات اولیه رخداد زلزله'
        : 'Earthquake Event Bulletin'
      : template === 'shakemap_report'
        ? lang === 'fa'
          ? 'گزارش فنی نقشه جنبش زمین (ShakeMap)'
          : 'ShakeMap Ground Motion Report'
        : lang === 'fa'
          ? 'گزارش ارزیابی سریع پیامدهای زلزله'
          : 'Rapid Earthquake Impact Report';

  return (
    <div className="space-y-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 border border-[var(--border-hairline)] bg-[var(--bg-subtle)] rounded-lg p-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['rapid_impact_report', lang === 'fa' ? 'گزارش پیامد سریع' : 'Rapid Impact Report'],
              ['shakemap_report', lang === 'fa' ? 'گزارش ShakeMap' : 'ShakeMap Report'],
              ['event_bulletin', lang === 'fa' ? 'بولتن رخداد' : 'Event Bulletin'],
            ] as [ReportTemplateType, string][]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onTemplateChange(id)}
              className={`px-3 py-1.5 text-xs font-medium rounded border transition-colors whitespace-nowrap ${
                template === id
                  ? 'bg-[var(--accent-seismic)] text-white border-[var(--accent-seismic)]'
                  : 'bg-[var(--bg-surface)] text-[var(--ink-primary)] border-[var(--border-hairline)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => window.print()}
          className="inline-flex items-center gap-2 px-4 py-1.5 text-xs font-semibold rounded bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
        >
          <Printer className="w-3.5 h-3.5" />
          {lang === 'fa' ? 'چاپ / ذخیره PDF' : 'Print / Save PDF'}
        </button>
      </div>

      {/* Release-Frozen Printable Sheet */}
      <article className="print-only-clean max-w-4xl mx-auto border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-6 md:p-8 space-y-6">
        <header className="border-b border-[var(--border-hairline)] pb-4 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="text-xs font-mono text-[var(--accent-seismic)] font-semibold">
              {event.eventId} · {release.releaseId}
            </div>
            <h2 className="mt-1 text-xl font-bold text-[var(--ink-primary)]">{templateTitle}</h2>
            <p className="mt-1 text-xs text-[var(--ink-secondary)]">{t.modelBasedDisclaimer}</p>
          </div>
          <div className="text-end space-y-1">
            <div
              className={`inline-block px-2.5 py-1 text-xs font-semibold rounded border ${tierColors.bg} ${tierColors.text} ${tierColors.border}`}
            >
              {t.tiers[release.alertTier]}
            </div>
            <div className="text-[11px] font-mono text-[var(--ink-secondary)]">
              Checksum: {release.manifestChecksum}
            </div>
          </div>
        </header>

        {/* Source & Event Parameters */}
        <section className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'بزرگی برگزیده' : 'Preferred Magnitude'}
            </div>
            <div className="font-mono font-bold text-lg tabular-nums">
              {sol.magnitudeType} {formatNum(sol.magnitude, lang, 1)}
            </div>
          </div>
          <div>
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'موقعیت و عمق' : 'Coordinates & Depth'}
            </div>
            <div className="font-mono text-xs tabular-nums mt-1">
              {sol.latitude.toFixed(3)}°N, {sol.longitude.toFixed(3)}°E · {sol.depthKm.toFixed(1)} km
            </div>
          </div>
          <div>
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'استان / منطقه' : 'Province & Region'}
            </div>
            <div className="font-medium text-xs mt-1">
              {lang === 'fa' ? `${sol.provinceFa} — ${sol.regionFa}` : `${sol.provinceEn} — ${sol.regionEn}`}
            </div>
          </div>
          <div>
            <div className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa' ? 'زمان وقوع' : 'Origin Time'}
            </div>
            <div className="font-mono text-xs tabular-nums mt-1">
              {formatDateTime(sol.originTimeUtc, lang)}
            </div>
          </div>
        </section>

        {/* ShakeMap Summary Section */}
        {shakeMap && (template === 'shakemap_report' || template === 'rapid_impact_report') && (
          <section className="border-t border-[var(--border-hairline)] pt-4 space-y-3">
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
              {lang === 'fa'
                ? 'خلاصه مدل جنبش زمین (مدل‌محور)'
                : 'Ground Motion Summary (Model-Based ShakeMap)'}
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">Max MMI</div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {getMmiRoman(shakeMap.maxMmi)} ({shakeMap.maxMmi.toFixed(1)})
                </div>
              </div>
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">Max PGA</div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {shakeMap.maxPgaG.toFixed(3)} g
                </div>
              </div>
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">Max PGV</div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {shakeMap.maxPgvCms.toFixed(1)} cm/s
                </div>
              </div>
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'طول گسلش / عدم قطعیت' : 'Rupture / Mean σ'}
                </div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {shakeMap.ruptureLengthKm} km · σ={shakeMap.meanSigma}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* Rapid Impact Summary Section */}
        {impact && template === 'rapid_impact_report' && (
          <section className="border-t border-[var(--border-hairline)] pt-4 space-y-4">
            <h3 className="text-sm font-semibold text-[var(--ink-primary)]">
              {lang === 'fa'
                ? 'ارزیابی سریع پیامدها (قفل‌شده روی نسخه انتشار)'
                : 'Rapid Impact Estimates (Locked to Release Manifest)'}
            </h3>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'جمعیت در معرض VI+' : 'Exposed Pop (VI+)'}
                </div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {formatNum(impact.exposedPopViPlus, lang)}
                </div>
              </div>
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'خرابی گسترده/کامل' : 'DS3–DS4 Buildings'}
                </div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {formatNum(Math.round(impact.damage.ds3Extensive + impact.damage.ds4Complete), lang)}
                </div>
              </div>
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'خسارت اقتصادی مستقیم' : 'Direct Economic Loss'}
                </div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  ${formatNum(impact.directLossMillionUsd, lang, 1)}M
                </div>
              </div>
              <div className="p-3 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]">
                <div className="text-[var(--ink-secondary)]">
                  {lang === 'fa' ? 'فوت‌شدگان برآوردی' : 'Estimated Fatalities'}
                </div>
                <div className="mt-1 text-base font-mono font-bold tabular-nums">
                  {formatNum(Math.round(impact.expectedFatalitiesExact), lang)}
                  <span className="ms-1.5 text-[11px] font-normal text-[var(--ink-secondary)]">
                    ({impact.uncertaintyRange.fatalitiesLow}–{impact.uncertaintyRange.fatalitiesHigh})
                  </span>
                </div>
              </div>
            </div>

            {impact.provinceImpacts.length > 0 && (
              <div className="border border-[var(--border-hairline)] rounded-md overflow-hidden">
                <DataTable
                  lang={lang}
                  rows={impact.provinceImpacts}
                  columns={provinceColumns}
                  getRowKey={(row) => row.provinceEn}
                  stickyHeader={false}
                  compact
                />
              </div>
            )}
          </section>
        )}

        <footer className="border-t border-[var(--border-hairline)] pt-3 flex flex-wrap justify-between gap-2 text-[11px] text-[var(--ink-secondary)] font-mono">
          <span>
            Release: {release.releaseId} · Generated strictly from persisted product snapshots
          </span>
          <span>
            ShakeMap: {release.shakeMapProductId} · Impact: {release.impactProductId}
          </span>
        </footer>
      </article>
    </div>
  );
};
