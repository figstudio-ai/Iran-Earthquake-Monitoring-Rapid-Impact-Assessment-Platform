import React, { useMemo, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { IRAN_EXPOSURE_DISTRICTS } from '../core/iranData';
import type {
  AlertDeliveryRecord,
  AlertSubscription,
  AlertTier,
  EarthquakeEvent,
  ReportTemplateType,
} from '../core/types';
import { formatDateTime, formatNum, getAlertTierColors, STRINGS, type Lang } from '../i18n';
import { DataTable, type DataTableColumn } from './DataTable';
import type { EventSummaryItem } from './MonitorView';
import { ReportSheet } from './ReportSheet';

interface AlertsAndReportsViewProps {
  lang: Lang;
  subscriptions: AlertSubscription[];
  deliveryLogs: AlertDeliveryRecord[];
  events: EventSummaryItem[];
  selectedFullEvent: EarthquakeEvent | null;
  onSelectEventForReport: (eventId: string) => void;
  onCreateSubscription: (payload: {
    nameEn: string;
    nameFa: string;
    provinceEn: string;
    minMagnitude: number;
    minAlertTier: AlertTier;
    channel: AlertSubscription['channel'];
    targetAddress: string;
  }) => Promise<void>;
  onToggleSubscription: (id: string) => Promise<void>;
  onDeleteSubscription: (id: string) => Promise<void>;
}

const PROVINCE_LIST = Array.from(new Set(IRAN_EXPOSURE_DISTRICTS.map((d) => d.provinceEn))).sort();

export const AlertsAndReportsView: React.FC<AlertsAndReportsViewProps> = ({
  lang,
  subscriptions,
  deliveryLogs,
  events,
  selectedFullEvent,
  onSelectEventForReport,
  onCreateSubscription,
  onToggleSubscription,
  onDeleteSubscription,
}) => {
  const t = STRINGS[lang];
  const [name, setName] = useState('');
  const [provinceEn, setProvinceEn] = useState('ALL');
  const [minMag, setMinMag] = useState('5.0');
  const [minTier, setMinTier] = useState<AlertTier>('yellow');
  const [channel, setChannel] = useState<AlertSubscription['channel']>('webhook');
  const [targetAddress, setTargetAddress] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [reportTemplate, setReportTemplate] = useState<ReportTemplateType>('rapid_impact_report');
  const [selectedReleaseId, setSelectedReleaseId] = useState<string>('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !targetAddress.trim()) {
      setFormError(
        lang === 'fa'
          ? 'عنوان قانون و آدرس مقصد الزامی است.'
          : 'Rule name and target endpoint/contact are required.'
      );
      return;
    }
    const magNum = Number(minMag);
    if (!Number.isFinite(magNum) || magNum < 1 || magNum > 9) {
      setFormError(lang === 'fa' ? 'بزرگی باید بین ۱ تا ۹ باشد.' : 'Magnitude must be between 1.0 and 9.0.');
      return;
    }

    setSaving(true);
    try {
      await onCreateSubscription({
        nameEn: name.trim(),
        nameFa: name.trim(),
        provinceEn,
        minMagnitude: magNum,
        minAlertTier: minTier,
        channel,
        targetAddress: targetAddress.trim(),
      });
      setName('');
      setTargetAddress('');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to create alert rule');
    } finally {
      setSaving(false);
    }
  };

  const activeRelease = selectedFullEvent
    ? selectedFullEvent.releases.find((r) => r.releaseId === selectedReleaseId) ??
      selectedFullEvent.releases.find((r) => r.releaseId === selectedFullEvent.latestReleaseId) ??
      selectedFullEvent.releases[selectedFullEvent.releases.length - 1]
    : undefined;

  const activeSm = selectedFullEvent?.shakeMaps.find(
    (s) => s.productId === activeRelease?.shakeMapProductId
  );
  const activeIm = selectedFullEvent?.impacts.find(
    (i) => i.productId === activeRelease?.impactProductId
  );

  const subscriptionColumns = useMemo<DataTableColumn<AlertSubscription>[]>(
    () => [
      {
        key: 'name',
        header: lang === 'fa' ? 'نام قانون' : 'Rule Name',
        sortValue: (s) => (lang === 'fa' ? s.nameFa : s.nameEn),
        searchValue: (s) => `${s.nameEn} ${s.nameFa}`,
        cellClassName: 'font-semibold text-[var(--ink-primary)]',
        render: (s) => (lang === 'fa' ? s.nameFa : s.nameEn),
      },
      {
        key: 'province',
        header: lang === 'fa' ? 'استان' : 'Province',
        sortValue: (s) => s.provinceEn,
        searchValue: (s) => s.provinceEn,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (s) => s.provinceEn,
      },
      {
        key: 'threshold',
        header: lang === 'fa' ? 'آستانه' : 'Threshold',
        sortValue: (s) => s.minMagnitude,
        searchValue: (s) => `M ${s.minMagnitude.toFixed(1)} ${s.minAlertTier} ${t.tiers[s.minAlertTier]}`,
        numericSearchValue: (s) => s.minMagnitude,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (s) => `M ≥ ${s.minMagnitude.toFixed(1)} · ${t.tiers[s.minAlertTier]}`,
      },
      {
        key: 'channel',
        header: lang === 'fa' ? 'کانال و مقصد' : 'Channel & Target',
        sortValue: (s) => `${s.channel} ${s.targetAddress}`,
        searchValue: (s) => `${s.channel} ${s.targetAddress}`,
        cellClassName: 'font-mono text-[11px] text-[var(--ink-secondary)]',
        render: (s) => `${s.channel.toUpperCase()} → ${s.targetAddress}`,
      },
      {
        key: 'status',
        header: lang === 'fa' ? 'وضعیت' : 'Status',
        align: 'end',
        sortValue: (s) => (s.active ? 'active' : 'paused'),
        searchValue: (s) => (s.active ? 'active فعال' : 'paused متوقف'),
        cellClassName: 'whitespace-nowrap',
        render: (s) => (
          <div className="inline-flex items-center gap-2">
            <button
              type="button"
              onClick={() => onToggleSubscription(s.id)}
              className={`px-2.5 py-1 rounded border font-medium ${
                s.active
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:bg-emerald-950/30 dark:border-emerald-800 dark:text-emerald-300'
                  : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--ink-secondary)]'
              }`}
            >
              {s.active ? (lang === 'fa' ? 'فعال' : 'Active') : lang === 'fa' ? 'متوقف' : 'Paused'}
            </button>
            <button
              type="button"
              onClick={() => onDeleteSubscription(s.id)}
              aria-label={`Delete ${s.nameEn}`}
              className="p-1.5 rounded border border-[var(--border-hairline)] text-[var(--ink-secondary)] hover:text-rose-600"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ),
      },
    ],
    [lang, t.tiers, onToggleSubscription, onDeleteSubscription]
  );

  const deliveryColumns = useMemo<DataTableColumn<AlertDeliveryRecord>[]>(
    () => [
      {
        key: 'event',
        header: lang === 'fa' ? 'رخداد / نسخه' : 'Event / Release',
        sortValue: (d) => `${d.eventId} ${d.releaseId}`,
        searchValue: (d) => `${d.eventId} ${d.releaseId} ${d.idempotencyKey}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (d) => (
          <div>
            <div className="font-semibold text-[var(--ink-primary)]">{d.eventId}</div>
            <div className="text-[10px] text-[var(--ink-secondary)]">{d.releaseId}</div>
          </div>
        ),
      },
      {
        key: 'rule',
        header: lang === 'fa' ? 'قانون / کانال' : 'Rule & Channel',
        sortValue: (d) => d.subscriptionName,
        searchValue: (d) => `${d.subscriptionName} ${d.channel}`,
        render: (d) => `${d.subscriptionName} (${d.channel})`,
      },
      {
        key: 'tier',
        header: lang === 'fa' ? 'سطح' : 'Tier',
        sortValue: (d) => d.alertTier,
        searchValue: (d) => d.alertTier,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (d) => {
          const tc = getAlertTierColors(d.alertTier);
          return <span className={`font-semibold ${tc.text}`}>{d.alertTier.toUpperCase()}</span>;
        },
      },
      {
        key: 'status',
        header: lang === 'fa' ? 'وضعیت ارسال' : 'Status',
        sortValue: (d) => d.status,
        searchValue: (d) => `${d.status} ${d.lastError ?? ''}`,
        cellClassName: 'font-mono whitespace-nowrap',
        render: (d) =>
          d.status === 'pending_retry' ? (
            <span className="text-amber-600 dark:text-amber-400 font-semibold">
              {lang === 'fa' ? 'صف ارسال مجدد' : 'PENDING RETRY'} (#{d.attemptCount ?? 1})
            </span>
          ) : d.status === 'retracted' ? (
            <span className="text-rose-600 dark:text-rose-400 font-semibold">
              {lang === 'fa' ? 'ابطال‌شده' : 'RETRACTED'}
            </span>
          ) : (
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
              {lang === 'fa' ? 'تحویل‌شد' : 'DELIVERED'}
            </span>
          ),
      },
      {
        key: 'deliveredAt',
        header: lang === 'fa' ? 'زمان ارسال' : 'Delivered At',
        align: 'end',
        sortValue: (d) => d.deliveredAtUtc,
        searchValue: (d) => d.deliveredAtUtc,
        cellClassName: 'font-mono text-[11px] text-[var(--ink-secondary)] whitespace-nowrap',
        render: (d) => formatDateTime(d.deliveredAtUtc, lang),
      },
    ],
    [lang]
  );

  return (
    <div className="space-y-8">
      {/* Alert Engine Section (S09) */}
      <section className="no-print grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-5 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-5 space-y-4"
        >
          <div>
            <h2 className="text-base font-semibold">
              {lang === 'fa'
                ? 'تعریف قانون اطلاع‌رسانی اختصاصی (S09 Alert Engine)'
                : 'Configure Alert Subscription Rule (S09)'}
            </h2>
            <p className="mt-1 text-xs text-[var(--ink-secondary)]">
              {lang === 'fa'
                ? 'اعلان‌های رخداد و پیامد با کلید یکتای Idempotency برای هر نسخه انتشار ارسال می‌شوند.'
                : 'Evaluates province, minimum magnitude, and PAGER impact tier with idempotent delivery keys per release.'}
            </p>
          </div>

          {formError && (
            <div className="p-2.5 text-xs rounded border border-rose-300 bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300">
              {formError}
            </div>
          )}

          <div className="text-xs space-y-3">
            <div>
              <label htmlFor="alert-rule-name" className="block text-[var(--ink-secondary)] mb-1">
                {lang === 'fa' ? 'عنوان مشترک / سازمان' : 'Subscription Name'}
              </label>
              <input
                id="alert-rule-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={lang === 'fa' ? 'مثلاً سازمان هلال احمر استان فارس' : 'e.g., Fars Red Crescent Ops'}
                className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="alert-province" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'استان هدف' : 'Target Province'}
                </label>
                <select
                  id="alert-province"
                  value={provinceEn}
                  onChange={(e) => setProvinceEn(e.target.value)}
                  className="w-full px-2.5 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value="ALL">{lang === 'fa' ? 'سراسر ایران' : 'All Iran'}</option>
                  {PROVINCE_LIST.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="alert-min-mag" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'حداقل بزرگی' : 'Min Magnitude'}
                </label>
                <input
                  id="alert-min-mag"
                  type="number"
                  step="0.1"
                  min="1.0"
                  max="9.0"
                  value={minMag}
                  onChange={(e) => setMinMag(e.target.value)}
                  className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="alert-tier" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'حداقل سطح پیامد' : 'Min Alert Tier'}
                </label>
                <select
                  id="alert-tier"
                  value={minTier}
                  onChange={(e) => setMinTier(e.target.value as AlertTier)}
                  className="w-full px-2.5 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value="green">{t.tiers.green}</option>
                  <option value="yellow">{t.tiers.yellow}</option>
                  <option value="orange">{t.tiers.orange}</option>
                  <option value="red">{t.tiers.red}</option>
                </select>
              </div>

              <div>
                <label htmlFor="alert-channel" className="block text-[var(--ink-secondary)] mb-1">
                  {lang === 'fa' ? 'کانال ارسال' : 'Channel'}
                </label>
                <select
                  id="alert-channel"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value as AlertSubscription['channel'])}
                  className="w-full px-2.5 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)]"
                >
                  <option value="webhook">Webhook</option>
                  <option value="email">Email</option>
                  <option value="sms">SMS</option>
                  <option value="api">API Stream</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="alert-target" className="block text-[var(--ink-secondary)] mb-1">
                {lang === 'fa' ? 'نشانی مقصد / شماره' : 'Target Endpoint / Address'}
              </label>
              <input
                id="alert-target"
                type="text"
                value={targetAddress}
                onChange={(e) => setTargetAddress(e.target.value)}
                placeholder="https://ops.example.ir/webhook or +98..."
                className="w-full px-3 py-2 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="w-full py-2 font-semibold rounded bg-[var(--accent-seismic)] hover:bg-[var(--accent-seismic-hover)] text-white disabled:opacity-60"
            >
              {saving
                ? lang === 'fa'
                  ? 'در حال ذخیره...'
                  : 'Saving...'
                : lang === 'fa'
                  ? 'افزودن قانون اطلاع‌رسانی'
                  : 'Add Alert Subscription'}
            </button>
          </div>
        </form>

        <div className="lg:col-span-7 space-y-4">
          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[var(--border-hairline)] flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {lang === 'fa' ? 'اشتراک‌های فعال اطلاع‌رسانی' : 'Active Alert Subscriptions'}
              </h3>
              <span className="text-xs font-mono text-[var(--ink-secondary)]">
                {formatNum(subscriptions.length, lang)} {lang === 'fa' ? 'قانون' : 'rules'}
              </span>
            </div>
            <DataTable
              lang={lang}
              rows={subscriptions}
              columns={subscriptionColumns}
              getRowKey={(sub) => sub.id}
              compact
            />
          </div>

          <div className="border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg overflow-hidden">
            <div className="p-4 border-b border-[var(--border-hairline)]">
              <h3 className="text-sm font-semibold">
                {lang === 'fa' ? 'سابقه ارسال اعلان‌ها (Idempotency Ledger)' : 'Idempotent Alert Delivery Log'}
              </h3>
            </div>
            {deliveryLogs.length === 0 ? (
              <div className="p-5 text-xs text-[var(--ink-secondary)]">
                {lang === 'fa'
                  ? 'هنوز هیچ اعلانی مطابق با آستانه‌های فعال ارسال نشده است. یک بازپخش تاریخی با بزرگی بالا اجرا کنید.'
                  : 'No alert deliveries triggered yet. Launch a high-magnitude replay (e.g., Bam or Sarpol-e Zahab) to verify matching deliveries.'}
              </div>
            ) : (
              <DataTable
                lang={lang}
                rows={deliveryLogs}
                columns={deliveryColumns}
                getRowKey={(log) => log.deliveryId}
                maxHeightClassName="max-h-72"
                compact
              />
            )}
          </div>
        </div>
      </section>

      {/* Automated Report Studio (S10) */}
      <section className="space-y-4">
        <div className="no-print flex flex-wrap items-center justify-between gap-3 border border-[var(--border-hairline)] bg-[var(--bg-surface)] rounded-lg p-4">
          <div>
            <h2 className="text-base font-semibold">
              {lang === 'fa' ? 'استودیو تولید گزارش خودکار (S10 Report Engine)' : 'Automated Release-Frozen Report Studio (S10)'}
            </h2>
            <p className="text-xs text-[var(--ink-secondary)]">
              {lang === 'fa'
                ? 'تمامی گزارش‌ها مستقیماً از بسته انتشار قفل‌شده تولید می‌شوند تا مغایرت با داشبورد صفر باشد.'
                : 'Reports read exclusively from a frozen release manifest—guaranteeing exact parity with dashboard figures.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label="Select Event for Report"
              value={selectedFullEvent?.eventId ?? ''}
              onChange={(e) => {
                setSelectedReleaseId('');
                onSelectEventForReport(e.target.value);
              }}
              className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
            >
              {events.map((ev) => (
                <option key={ev.eventId} value={ev.eventId}>
                  {ev.eventId} · M{ev.preferred.magnitude.toFixed(1)} · {ev.preferred.provinceEn}
                </option>
              ))}
            </select>

            {selectedFullEvent && (
              <select
                aria-label="Select Release Version"
                value={activeRelease?.releaseId ?? ''}
                onChange={(e) => setSelectedReleaseId(e.target.value)}
                className="px-2.5 py-1.5 rounded border border-[var(--border-hairline)] bg-[var(--bg-canvas)] font-mono"
              >
                {[...selectedFullEvent.releases].reverse().map((r) => (
                  <option key={r.releaseId} value={r.releaseId}>
                    {r.releaseId}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {selectedFullEvent && activeRelease && (
          <ReportSheet
            lang={lang}
            event={selectedFullEvent}
            release={activeRelease}
            shakeMap={activeSm}
            impact={activeIm}
            template={reportTemplate}
            onTemplateChange={setReportTemplate}
          />
        )}
      </section>
    </div>
  );
};
