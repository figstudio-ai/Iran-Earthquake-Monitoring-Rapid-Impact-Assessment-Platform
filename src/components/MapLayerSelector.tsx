import React, { useRef } from 'react';
import { Activity, Gauge, Layers, Users } from 'lucide-react';
import { formatNum, getMmiRoman, type Lang } from '../i18n';

export type MonitorOverlayLayer = 'mmi' | 'pga' | 'exposure';

export interface MapLayerSelectorProps {
  lang: Lang;
  activeLayer: MonitorOverlayLayer;
  onChange: (layer: MonitorOverlayLayer) => void;
  maxMmi?: number | null;
  maxPgaG?: number | null;
  exposedPopViPlus?: number | null;
  disabled?: boolean;
  className?: string;
}

interface LayerOptionMeta {
  id: MonitorOverlayLayer;
  code: string;
  titleEn: string;
  titleFa: string;
  subtitleEn: string;
  subtitleFa: string;
  scaleMinEn: string;
  scaleMaxEn: string;
  scaleMinFa: string;
  scaleMaxFa: string;
  rampClasses: string[];
  Icon: React.ComponentType<{ className?: string }>;
}

const LAYER_OPTIONS: LayerOptionMeta[] = [
  {
    id: 'mmi',
    code: 'MMI',
    titleEn: 'Seismic Intensity',
    titleFa: 'شدت لرزه‌ای',
    subtitleEn: 'Modified Mercalli scale (I–XII)',
    subtitleFa: 'مقیاس مرکالی اصلاح‌شده (I–XII)',
    scaleMinEn: 'I Weak',
    scaleMaxEn: 'XII Extreme',
    scaleMinFa: 'I خفیف',
    scaleMaxFa: 'XII ویرانگر',
    rampClasses: [
      'bg-[#93c5fd]',
      'bg-[#6ee7b7]',
      'bg-[#fde68a]',
      'bg-[#fdba74]',
      'bg-[#f87171]',
      'bg-[#dc2626]',
      'bg-[#991b1b]',
      'bg-[#701a75]',
    ],
    Icon: Activity,
  },
  {
    id: 'pga',
    code: 'PGA',
    titleEn: 'PGA (Peak Ground Acceleration)',
    titleFa: 'بیشینه شتاب زمین (PGA)',
    subtitleEn: 'Horizontal surface acceleration (g)',
    subtitleFa: 'بیشینه شتاب افقی سطح زمین (g)',
    scaleMinEn: '0.02 g',
    scaleMaxEn: '0.55+ g',
    scaleMinFa: '۰.۰۲ g',
    scaleMaxFa: '۰.۵۵+ g',
    rampClasses: [
      'bg-[#fef3c7]',
      'bg-[#fde68a]',
      'bg-[#fdba74]',
      'bg-[#fb923c]',
      'bg-[#ef4444]',
      'bg-[#b91c1c]',
      'bg-[#7f1d1d]',
    ],
    Icon: Gauge,
  },
  {
    id: 'exposure',
    code: 'POP',
    titleEn: 'Population Exposure',
    titleFa: 'جمعیت در معرض',
    subtitleEn: 'Residents per 1 km² grid (MMI VI+)',
    subtitleFa: 'جمعیت ساکن در شبکه ۱ کیلومتری (VI+)',
    scaleMinEn: '25 /km²',
    scaleMaxEn: '8,000+ /km²',
    scaleMinFa: '۲۵ نفر',
    scaleMaxFa: '۸,۰۰۰+ نفر',
    rampClasses: [
      'bg-[#e0f2fe]',
      'bg-[#bae6fd]',
      'bg-[#7dd3fc]',
      'bg-[#38bdf8]',
      'bg-[#0284c7]',
      'bg-[#0369a1]',
      'bg-[#0c4a6e]',
    ],
    Icon: Users,
  },
];

export const MapLayerSelector: React.FC<MapLayerSelectorProps> = ({
  lang,
  activeLayer,
  onChange,
  maxMmi,
  maxPgaG,
  exposedPopViPlus,
  disabled = false,
  className = '',
}) => {
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const activeMeta = LAYER_OPTIONS.find((opt) => opt.id === activeLayer) ?? LAYER_OPTIONS[0];

  const getReadout = (id: MonitorOverlayLayer): { label: string; value: string } => {
    if (id === 'mmi') {
      if (maxMmi == null || !Number.isFinite(maxMmi) || maxMmi <= 0) {
        return { label: lang === 'fa' ? 'اوج' : 'Peak', value: '—' };
      }
      return {
        label: lang === 'fa' ? 'اوج' : 'Peak',
        value: `${getMmiRoman(maxMmi)} (${formatNum(maxMmi, lang, 1)})`,
      };
    }
    if (id === 'pga') {
      if (maxPgaG == null || !Number.isFinite(maxPgaG) || maxPgaG <= 0) {
        return { label: lang === 'fa' ? 'اوج' : 'Peak', value: '—' };
      }
      return {
        label: lang === 'fa' ? 'اوج' : 'Peak',
        value: `${formatNum(maxPgaG, lang, 3)} g`,
      };
    }
    if (exposedPopViPlus == null || !Number.isFinite(exposedPopViPlus)) {
      return { label: 'VI+', value: '—' };
    }
    return {
      label: 'VI+',
      value: formatNum(exposedPopViPlus, lang),
    };
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    if (disabled) return;
    const isRtl = lang === 'fa';
    let nextIndex: number | null = null;

    if (e.key === 'ArrowRight') {
      nextIndex = isRtl
        ? (index - 1 + LAYER_OPTIONS.length) % LAYER_OPTIONS.length
        : (index + 1) % LAYER_OPTIONS.length;
    } else if (e.key === 'ArrowLeft') {
      nextIndex = isRtl
        ? (index + 1) % LAYER_OPTIONS.length
        : (index - 1 + LAYER_OPTIONS.length) % LAYER_OPTIONS.length;
    } else if (e.key === 'ArrowDown') {
      nextIndex = (index + 1) % LAYER_OPTIONS.length;
    } else if (e.key === 'ArrowUp') {
      nextIndex = (index - 1 + LAYER_OPTIONS.length) % LAYER_OPTIONS.length;
    } else if (e.key === 'Home') {
      nextIndex = 0;
    } else if (e.key === 'End') {
      nextIndex = LAYER_OPTIONS.length - 1;
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const target = LAYER_OPTIONS[nextIndex];
      onChange(target.id);
      buttonRefs.current[nextIndex]?.focus();
    }
  };

  return (
    <div
      className={`border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden ${className}`}
    >
      {/* Instrument Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2 border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)]/70">
        <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-primary)]">
          <Layers className="w-3.5 h-3.5 text-[var(--accent-seismic)] shrink-0" aria-hidden="true" />
          <span>{lang === 'fa' ? 'لایه تحلیل پهنه‌بندی نقشه' : 'WebGIS Overlay Layer'}</span>
        </div>

        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums text-[var(--ink-secondary)]">
          <span>{lang === 'fa' ? activeMeta.scaleMinFa : activeMeta.scaleMinEn}</span>
          <span className="inline-flex h-1.5 w-14 rounded-xs overflow-hidden border border-[var(--border-hairline)]" aria-hidden="true">
            {activeMeta.rampClasses.map((bgClass) => (
              <span key={bgClass} className={`flex-1 h-full ${bgClass}`} />
            ))}
          </span>
          <span>{lang === 'fa' ? activeMeta.scaleMaxFa : activeMeta.scaleMaxEn}</span>
        </div>
      </div>

      {/* 3-Channel Segmented Radio Instrument */}
      <div
        role="radiogroup"
        aria-label={lang === 'fa' ? 'انتخاب لایه روی نقشه پایش' : 'Select map overlay layer'}
        className="grid grid-cols-1 sm:grid-cols-3"
      >
        {LAYER_OPTIONS.map((option, idx) => {
          const isSelected = activeLayer === option.id;
          const readout = getReadout(option.id);
          const Icon = option.Icon;

          return (
            <button
              key={option.id}
              ref={(el) => {
                buttonRefs.current[idx] = el;
              }}
              type="button"
              role="radio"
              aria-checked={isSelected}
              tabIndex={isSelected ? 0 : -1}
              disabled={disabled}
              onClick={() => onChange(option.id)}
              onKeyDown={(e) => handleKeyDown(e, idx)}
              className={`group relative flex flex-col justify-between text-start px-3.5 py-2.5 min-h-[72px] transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[var(--accent-seismic)] ${
                idx > 0 ? 'border-t sm:border-t-0 sm:border-s border-[var(--border-hairline)]' : ''
              } ${
                disabled
                  ? 'opacity-50 cursor-not-allowed bg-[var(--bg-surface)]'
                  : isSelected
                    ? 'bg-[var(--bg-canvas)] dark:bg-teal-950/20'
                    : 'bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]/60 cursor-pointer'
              }`}
            >
              {/* Top Row: Channel Code + Live Telemetry Peak */}
              <div className="flex items-center justify-between gap-2 w-full">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`inline-flex items-center justify-center w-5 h-5 rounded border transition-colors ${
                      isSelected
                        ? 'border-[var(--accent-seismic)]/50 bg-teal-50/80 dark:bg-teal-950/60 text-[var(--accent-seismic)]'
                        : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)] group-hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <Icon className="w-3 h-3" aria-hidden="true" />
                  </span>
                  <span
                    className={`font-mono text-[10px] font-semibold tracking-wider uppercase ${
                      isSelected ? 'text-[var(--accent-seismic)]' : 'text-[var(--ink-secondary)]'
                    }`}
                  >
                    {option.code}
                  </span>
                </span>

                <span className="font-mono text-[11px] tabular-nums whitespace-nowrap">
                  <span className="text-[var(--ink-secondary)] me-1">{readout.label}</span>
                  <span
                    className={`font-semibold ${
                      isSelected ? 'text-[var(--ink-primary)]' : 'text-[var(--ink-secondary)] group-hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    {readout.value}
                  </span>
                </span>
              </div>

              {/* Middle Row: Full Overlay Title & Physical Unit Context */}
              <div className="mt-2 mb-2.5 min-w-0">
                <div
                  className={`text-[13px] leading-snug truncate ${
                    isSelected
                      ? 'font-semibold text-[var(--ink-primary)]'
                      : 'font-medium text-[var(--ink-primary)]/85 group-hover:text-[var(--ink-primary)]'
                  }`}
                  title={lang === 'fa' ? option.titleFa : option.titleEn}
                >
                  {lang === 'fa' ? option.titleFa : option.titleEn}
                </div>
                <div className="mt-0.5 text-[11px] text-[var(--ink-secondary)] truncate">
                  {lang === 'fa' ? option.subtitleFa : option.subtitleEn}
                </div>
              </div>

              {/* Bottom Calibrated Color-Ramp Track */}
              <div
                className={`flex h-1 w-full rounded-xs overflow-hidden transition-opacity ${
                  isSelected ? 'opacity-100' : 'opacity-35 group-hover:opacity-75'
                }`}
                aria-hidden="true"
              >
                {option.rampClasses.map((bgClass) => (
                  <span key={bgClass} className={`flex-1 h-full ${bgClass}`} />
                ))}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
