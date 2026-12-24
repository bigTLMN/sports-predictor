'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';

export type HomePerformanceSummary = {
  spreadWins: number;
  spreadLosses: number;
  spreadWinRate: number | null;
  totalWins: number;
  totalLosses: number;
  totalWinRate: number | null;
  dateRangeStart: string | null;
  dateRangeEnd: string | null;
};

function formatWinRate(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

export default function HomePerformanceStrip({
  summary,
}: {
  summary: HomePerformanceSummary;
}) {
  const { t } = useI18n();
  const hasSettled =
    summary.spreadWins + summary.spreadLosses + summary.totalWins + summary.totalLosses > 0 ||
    Boolean(summary.dateRangeStart && summary.dateRangeEnd) ||
    summary.spreadWinRate != null ||
    summary.totalWinRate != null;
  const rangeText =
    summary.dateRangeStart && summary.dateRangeEnd
      ? t('home.stripRange', {
          start: summary.dateRangeStart,
          end: summary.dateRangeEnd,
        })
      : null;

  return (
    <div className="mb-4 flex flex-nowrap items-center gap-x-3 overflow-x-auto whitespace-nowrap rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-slate-800 dark:bg-[#161b22]">
      <Link
        href="/performance"
        className="flex min-w-0 flex-1 flex-nowrap items-center gap-x-3 overflow-x-auto whitespace-nowrap font-bold text-slate-800 hover:text-orange-600 dark:text-slate-100 dark:hover:text-orange-300"
      >
        <span className="shrink-0 font-black tracking-wide">{t('home.stripTitle')}</span>
        {hasSettled ? (
          <>
            <span className="tabular-nums">
              {t('home.stripSpread', {
                wins: summary.spreadWins,
                losses: summary.spreadLosses,
                rate: formatWinRate(summary.spreadWinRate),
              })}
            </span>
            <span className="tabular-nums">
              {t('home.stripTotal', {
                wins: summary.totalWins,
                losses: summary.totalLosses,
                rate: formatWinRate(summary.totalWinRate),
              })}
            </span>
            {rangeText ? (
              <span className="text-slate-500 dark:text-slate-400">{rangeText}</span>
            ) : null}
          </>
        ) : (
          <span className="text-slate-500 dark:text-slate-400">{t('home.stripEmpty')}</span>
        )}
        <span className="sr-only">{t('home.stripOpen')}</span>
      </Link>
      <Link
        href="/methodology"
        className="shrink-0 font-black text-orange-600 hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300"
      >
        {t('home.methodologyLink')}
      </Link>
    </div>
  );
}
