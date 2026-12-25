'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import AppearanceSwitch from '@/app/components/AppearanceSwitch';
import MemberSlot from '@/app/components/MemberSlot';
import Footer from '@/app/components/Footer';
import RetentionCta from '@/app/components/RetentionCta';
import { useI18n } from '@/lib/i18n';
import type { PerformanceLeg, PerformanceResult } from '@/lib/performance';
import {
  buildPerformanceFaq,
  performanceFaqInputFromResult,
} from '@/lib/performanceFaq';
import { trackEvent } from '@/lib/analytics';

function formatWinRate(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

function MarketTable({
  caption,
  spread,
  total,
}: {
  caption: string;
  spread: PerformanceLeg;
  total: PerformanceLeg;
}) {
  const { t } = useI18n();
  const rows = [
    { label: t('perf.spreadAts'), leg: spread },
    { label: t('perf.totalOu'), leg: total },
  ];
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161b22]">
      <table className="min-w-[36rem] w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900/60 dark:text-slate-300">
          <tr>
            <th className="px-3 py-3 font-bold whitespace-nowrap">{t('perf.item')}</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">{t('perf.wins')}</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">{t('perf.losses')}</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">{t('perf.pushes')}</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">{t('perf.decided')}</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">{t('perf.winRate')}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.label}
              className="border-t border-slate-200 dark:border-slate-800"
            >
              <th className="px-3 py-3 font-black whitespace-nowrap text-slate-800 dark:text-slate-100">
                {row.label}
              </th>
              <td className="px-3 py-3 tabular-nums text-emerald-700 dark:text-emerald-300">{row.leg.wins}</td>
              <td className="px-3 py-3 tabular-nums text-red-600 dark:text-red-300">{row.leg.losses}</td>
              <td className="px-3 py-3 tabular-nums">{row.leg.pushes}</td>
              <td className="px-3 py-3 tabular-nums">{row.leg.decided}</td>
              <td className="px-3 py-3 tabular-nums">{formatWinRate(row.leg.winRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function PerformanceView({
  performance,
}: {
  performance: PerformanceResult;
}) {
  const { t, locale } = useI18n();
  useEffect(() => {
    trackEvent({ event: 'performance_view' });
  }, []);
  const hasSettled = performance.spread.settled > 0 || performance.total.settled > 0;
  const monthJoiner = locale === 'zh-TW' ? '、' : ', ';
  const monthList = performance.byMonth.map((row) => row.month).join(monthJoiner);
  const hasModelVersionStats =
    Array.isArray(performance.byModelVersion) && performance.byModelVersion.length > 0;
  const rangeText =
    performance.dateRange.start && performance.dateRange.end
      ? t('perf.rangeValue', {
          start: performance.dateRange.start,
          end: performance.dateRange.end,
        })
      : t('perf.rangeMissingDates');
  const coverageNote = hasSettled
    ? performance.dateRange.start && performance.dateRange.end
      ? t('perf.coverage', {
          start: performance.dateRange.start,
          end: performance.dateRange.end,
          months: monthList
            ? t('perf.coverageMonths', { months: monthList })
            : '',
        })
      : t('perf.coverageNoRange')
    : t('perf.rangeEmpty');
  const versionNote = hasModelVersionStats ? t('perf.versioned') : t('perf.unversioned');

  const faqItems = buildPerformanceFaq(performanceFaqInputFromResult(performance), locale);

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-100 text-slate-900 dark:bg-gradient-to-b dark:from-[#1F2937] dark:to-[#030712] dark:text-white font-sans flex flex-col tracking-tight font-medium">
      <div className="h-[3px] w-full bg-gradient-to-r from-[#855e23] via-[#dfbd69] to-[#855e23] shadow-[0_0_12px_#dfbd69] brightness-110" />

      <main className="flex-1 p-4 md:p-8">
        <div className="w-full max-w-3xl mx-auto space-y-8">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-500 dark:text-slate-400">
                <Link href="/" className="whitespace-nowrap hover:text-orange-500 transition-colors">
                  {t('perf.home')}
                </Link>
                <span>/</span>
                <span className="whitespace-nowrap">{t('perf.title')}</span>
                <span>/</span>
                <Link href="/methodology" className="whitespace-nowrap hover:text-orange-500 transition-colors">
                  {t('perf.methodology')}
                </Link>
              </p>
              <h1 className="mt-3 text-3xl sm:text-4xl font-black tracking-tight">
                {t('perf.title')}
              </h1>
            </div>
            <div className="flex shrink-0 flex-nowrap items-center justify-end gap-2">
              <AppearanceSwitch compact />
              <MemberSlot />
            </div>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">{t('perf.rangeTitle')}</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {hasSettled ? rangeText : t('perf.rangeEmpty')}
            </p>
          </section>

          {hasSettled ? (
            <>
              <section className="space-y-3">
                <h2 className="text-lg font-black">{t('perf.overall')}</h2>
                <MarketTable
                  caption={t('perf.captionOverall')}
                  spread={performance.spread}
                  total={performance.total}
                />
              </section>

              <section className="space-y-3">
                <h2 className="text-lg font-black">{t('perf.monthly')}</h2>
                {performance.byMonth.length === 0 ? (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    {t('perf.noMonthDates')}
                  </p>
                ) : (
                  <div className="space-y-4">
                    {performance.byMonth.map((row) => (
                      <div key={row.month} className="space-y-2">
                        <h3 className="text-base font-black tabular-nums">{row.month}</h3>
                        <MarketTable
                          caption={t('perf.captionMonth', { month: row.month })}
                          spread={row.spread}
                          total={row.total}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {hasModelVersionStats && performance.byModelVersion ? (
                <section className="space-y-3">
                  <h2 className="text-lg font-black">{t('perf.byVersion')}</h2>
                  <div className="space-y-4">
                    {performance.byModelVersion.map((row) => (
                      <div key={row.version} className="space-y-2">
                        <h3 className="text-base font-black">{row.version}</h3>
                        <MarketTable
                          caption={t('perf.captionVersion', { version: row.version })}
                          spread={row.spread}
                          total={row.total}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          ) : (
            <section className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-8 text-center dark:border-slate-700 dark:bg-slate-900/40">
              <p className="text-base font-bold text-slate-700 dark:text-slate-200">
                {t('perf.empty')}
              </p>
            </section>
          )}

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">{t('perf.notesTitle')}</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {t('perf.source')} {versionNote}{' '}
              {hasSettled ? coverageNote : `${coverageNote}`}
            </p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-4">
            <h2 className="text-lg font-black">{t('perf.faqTitle')}</h2>
            <dl className="space-y-4">
              {faqItems.map((item) => (
                <div key={item.question}>
                  <dt className="font-black text-slate-800 dark:text-slate-100">{item.question}</dt>
                  <dd className="mt-1 text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
                    {item.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900/60 dark:bg-amber-950/30">
            <h2 className="text-lg font-black">{t('perf.disclaimerTitle')}</h2>
            <p className="mt-2 text-sm sm:text-base leading-relaxed">
              {t('perf.disclaimer')}
            </p>
          </section>

          <RetentionCta />
        </div>
      </main>
      <Footer />
    </div>
  );
}
