'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { formatInTimeZone } from 'date-fns-tz';
import { useI18n } from '@/lib/i18n';
import {
  formatSignedLine,
  formatTotalLine,
  hasPublishedSpreadPick,
  hasPublishedTotalPick,
  isFinishedMatch,
  marketSpreadHomeLine,
  marketTotalLine,
  pickSpreadHomeLine,
  pickTotalLine,
  recommendedCoverNumber,
  recommendedIsHome,
  recommendedTeamCode,
  resolveDisplayConfidence,
  resolveDisplayedOutcomes,
} from '@/lib/pickModelLabels';
import { pickAnalysisContent } from '@/lib/pickLocalized';
import AppearanceSwitch from '@/app/components/AppearanceSwitch';
import MemberSlot from '@/app/components/MemberSlot';
import HistoryLink from '@/app/components/HistoryLink';
import { AnalysisText, FactsTable, NumbersCard } from '@/app/components/AnalysisReport';
import { formatMatchTipoffDate, formatMatchTipoffEt } from '@/lib/displayTime';
import { pickStance } from '@/lib/pickStance';
import Glossary from '@/app/components/Glossary';
import TermHint from '@/app/components/TermHint';
import RetentionCta from '@/app/components/RetentionCta';
import Footer from '@/app/components/Footer';
import { trackEvent } from '@/lib/analytics';

export default function MatchDetailView({ pick }: { pick: any }) {
  const { t, locale } = useI18n();
  const m = pick.matches;
  const matchId = pick.match_id;

  useEffect(() => {
    trackEvent({ event: 'match_analysis_view', match_id: String(matchId) });
  }, [matchId]);

  const spreadHomeLine = pickSpreadHomeLine(m, pick);
  const marketSpread = marketSpreadHomeLine(m);
  const recIsHome = recommendedIsHome(pick, m);
  const recCode = recommendedTeamCode(pick, m) ?? '';
  const hasSpreadLine =
    hasPublishedSpreadPick(pick) &&
    spreadHomeLine !== null &&
    !!recCode &&
    recIsHome !== null;

  const ouLabel =
    pick.ou_pick === 'OVER' ? t('card.ou.over') : pick.ou_pick === 'UNDER' ? t('card.ou.under') : pick.ou_pick;

  const coverNumber = hasSpreadLine
    ? recommendedCoverNumber(spreadHomeLine, recCode, m.home_team?.code)
    : null;
  const coverLineText = coverNumber === null ? null : formatSignedLine(coverNumber);
  const spreadPickText = [recCode, coverLineText, t('card.toCover')]
    .filter((part) => part)
    .join(' ');
  const totalLineNumber = pickTotalLine(m, pick);
  const marketTotal = marketTotalLine(m);
  const hasOuPick = hasPublishedTotalPick(pick) && totalLineNumber !== null;
  const hasPublishedMarket = hasSpreadLine || hasOuPick;
  const displayConfidence = resolveDisplayConfidence(pick, hasSpreadLine);
  const showConfidence = hasPublishedMarket && displayConfidence != null;
  const marketTotalText = marketTotal === null ? null : formatTotalLine(marketTotal);
  const pickTotalText = hasOuPick && totalLineNumber !== null ? formatTotalLine(totalLineNumber) : null;
  const totalCoverText =
    ouLabel && pickTotalText
      ? t('card.totalCoverLine', { side: ouLabel, line: pickTotalText })
      : ouLabel && hasOuPick
        ? `${ouLabel} ${t('card.toCover')}`
        : null;

  const analysisDisplay = pickAnalysisContent(pick, locale);
  const facts = pick.analysis_facts && typeof pick.analysis_facts === 'object' ? pick.analysis_facts : null;
  const oppCode =
    recIsHome === true ? m.away_team?.code ?? '' : recIsHome === false ? m.home_team?.code ?? '' : '';
  const isFinished = isFinishedMatch(m.status);
  const finishedScores =
    isFinished && m.home_score != null && m.away_score != null
      ? { home: Number(m.home_score), away: Number(m.away_score) }
      : null;
  const { spreadOutcome, totalOutcome } = resolveDisplayedOutcomes(pick);
  const stance = pickStance(displayConfidence);
  const pickBadge =
    !hasSpreadLine
      ? t('detail.totalAnalysis')
      : stance === 'watch'
        ? t('detail.watchPick')
        : t('detail.officialPick');
  const etClock = formatMatchTipoffEt(m.start_time, locale);
  const createdAtDate =
    pick.created_at == null || pick.created_at === ""
      ? null
      : new Date(pick.created_at);
  const updatedUtcTime =
    createdAtDate &&
    Number.isFinite(createdAtDate.getTime()) &&
    !Number.isNaN(createdAtDate.getTime())
      ? formatInTimeZone(createdAtDate, "UTC", "HH:mm")
      : "—";
  const outcomeText = (value: string | null | undefined) => {
    if (value === 'WIN') return t('common.win');
    if (value === 'LOSS') return t('common.loss');
    if (value === 'PUSH') return t('common.push');
    return '—';
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-100 text-slate-900 dark:bg-[#030712] dark:text-white font-sans selection:bg-orange-500/30 flex flex-col">
      <div className="p-4 md:p-6 border-b border-slate-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-[#0D1117]">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/" className="flex items-center gap-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white transition-colors group">
            <span className="group-hover:-translate-x-1 transition-transform">←</span>
            <span className="font-bold text-sm tracking-wide uppercase">{t('detail.back')}</span>
          </Link>
          <HistoryLink />
          <Glossary compact />
        </div>
        <div className="flex max-w-full flex-nowrap items-center justify-end gap-2">
          <AppearanceSwitch compact />
          <div className="shrink-0 text-orange-500 font-black tracking-tighter uppercase whitespace-nowrap">{t('detail.edgePro')}</div>
          <MemberSlot />
        </div>
      </div>

      <main className="max-w-4xl mx-auto p-4 sm:p-6 md:p-12 flex-1 w-full">
        {hasPublishedMarket ? (
          <div className="mb-6 rounded-2xl border border-blue-500/30 bg-gradient-to-br from-blue-900/40 to-slate-900 p-4 text-white md:hidden">
            <div className="text-xs font-black tracking-widest text-blue-300">{pickBadge}</div>
            <div className="mt-1 text-2xl font-black leading-tight">
              {hasSpreadLine ? spreadPickText : totalCoverText ?? t('detail.noSpreadPick')}
            </div>
            {showConfidence ? (
              <div className="mt-2 text-sm font-bold text-blue-200">
                {t('detail.confidence')} {displayConfidence}%
              </div>
            ) : null}
            {stance === 'watch' ? (
              <p className="mt-2 text-sm leading-relaxed text-amber-200">{t('card.watchNote')}</p>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col md:flex-row justify-between items-center mb-8 md:mb-16 gap-8 relative">
          <div className="flex flex-col items-center gap-4 flex-1">
            <img
              src={m.away_team.logo_url}
              className="w-24 h-24 object-contain drop-shadow-[0_0_15px_rgba(255,255,255,0.1)]"
              alt=""
            />
            <div className="text-center">
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight break-words">{m.away_team.full_name}</h2>
              <p className="text-slate-500 dark:text-slate-400 text-sm">{t('detail.away')}</p>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center shrink-0 z-10">
            <div className="pointer-events-none absolute hidden text-5xl font-black italic text-slate-700/30 select-none sm:block">VS</div>
            <div className="bg-slate-800 text-slate-300 px-4 py-1 rounded-full text-sm mb-2 border border-slate-700 text-center">
              {isFinished ? t('card.final') : formatMatchTipoffDate(m.start_time, locale)}
              {!isFinished && etClock ? (
                <div className="text-[11px] font-bold text-slate-400">{etClock}</div>
              ) : null}
            </div>
            {finishedScores && (
              <div className="text-3xl font-black text-slate-900 dark:text-white tabular-nums mb-2">
                {finishedScores.away} – {finishedScores.home}
              </div>
            )}
            <div className="text-center space-y-1">
              <div className="flex items-center justify-center text-slate-600 dark:text-slate-300 text-sm font-bold tracking-widest uppercase">
                {t('card.vegas')}
                <TermHint text={t('glossary.spreadDef')} />
              </div>
              <div className="text-xl font-black text-slate-900 dark:text-white">
                {m.home_team.code}{' '}
                {marketSpread !== null ? formatSignedLine(marketSpread) : '—'}
              </div>
              {marketTotalText && (
                <div className="text-lg font-black text-yellow-600 dark:text-yellow-400 tabular-nums">
                  {t('card.vegasTotal')} {marketTotalText}
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-col items-center gap-4 flex-1">
            <img
              src={m.home_team.logo_url}
              className="w-24 h-24 object-contain drop-shadow-[0_0_15px_rgba(255,255,255,0.1)]"
              alt=""
            />
            <div className="text-center">
              <h2 className="text-2xl sm:text-3xl font-black tracking-tight break-words">{m.home_team.full_name}</h2>
              <p className="text-slate-500 dark:text-slate-400 text-sm">{t('detail.home')}</p>
            </div>
          </div>
        </div>

        <div className="mb-12">
          <div className="bg-gradient-to-br from-blue-900/40 to-slate-900 border border-blue-500/30 rounded-3xl p-8 relative overflow-hidden">
            <div className="absolute top-0 right-0 bg-blue-500 text-white text-sm font-black px-4 py-2 rounded-bl-2xl uppercase tracking-widest">
              {pickBadge}
            </div>

            <div className="relative z-10 flex flex-col md:flex-row gap-8 items-center">
              <div className="flex-1">
                <div className="text-blue-400 font-bold tracking-widest uppercase text-sm mb-2">
                  {hasSpreadLine ? t('detail.algoProj') : t('detail.spreadWithheldLabel')}
                </div>
                <h3 className="text-4xl md:text-5xl font-black text-white mb-2 leading-none">
                  {hasSpreadLine ? spreadPickText : t('detail.noSpreadPick')}
                </h3>
              </div>

              {showConfidence ? (
                <div className="flex flex-col items-center bg-black/20 p-6 rounded-2xl border border-white/5 backdrop-blur-sm">
                  <span className="text-blue-400 text-sm font-black uppercase tracking-widest mb-1">
                    {hasSpreadLine ? t('detail.confidence') : t('card.confTotal')}
                  </span>
                  <span className="text-5xl font-black text-white">{displayConfidence}%</span>
                </div>
              ) : null}
            </div>
            {stance === 'watch' ? (
              <p className="relative z-10 mt-4 text-sm leading-relaxed text-amber-200">{t('card.watchNote')}</p>
            ) : (
              <p className="relative z-10 mt-4 text-sm leading-relaxed text-blue-100">{t('detail.breakEvenPlain')}</p>
            )}
          </div>
        </div>

        <div className="grid md:grid-cols-3 gap-8">
          <div className="md:col-span-2 space-y-6">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-1 h-6 bg-orange-500 rounded-full" />
              <h3 className="text-2xl font-black uppercase tracking-tight">{t('detail.systemAnalysis')}</h3>
            </div>

            <div className="bg-white border border-slate-200 dark:bg-[#161b22] dark:border-slate-800 rounded-2xl p-5 sm:p-8 shadow-xl">
              {analysisDisplay ? (
                <AnalysisText text={analysisDisplay} facts={facts} matchDate={m.date} />
              ) : (
                <p className="text-slate-500 italic">{t('detail.generating')}</p>
              )}
            </div>
            {facts ? <FactsTable facts={facts} recCode={recCode} oppCode={oppCode} matchDate={m.date} /> : null}
          </div>

          <div className="space-y-6">
            <div className="flex items-center gap-3 mb-2">
              <div className="w-1 h-6 bg-slate-700 rounded-full" />
              <h3 className="text-xl font-black uppercase tracking-tight text-slate-700 dark:text-slate-200">{t('detail.marketIntel')}</h3>
            </div>
            <div className="bg-white border border-slate-200 dark:bg-[#161b22] dark:border-slate-800 rounded-2xl p-6">
              <div className="flex justify-between items-center mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-300 text-sm font-bold uppercase">{t('detail.totalLine')}</span>
                <div className="text-right">
                  <span className="text-slate-900 dark:text-white font-bold tabular-nums">{marketTotalText ?? m.vegas_total}</span>
                </div>
              </div>
              <div className="flex justify-between items-center mb-4 pb-4 border-b border-slate-200 dark:border-slate-800">
                <span className="text-slate-600 dark:text-slate-300 text-sm font-bold uppercase">{t('detail.aiTotal')}</span>
                <span
                  className={`font-bold tabular-nums ${
                    pick.ou_pick === 'OVER'
                      ? 'text-red-600 dark:text-red-400'
                      : 'text-blue-700 dark:text-blue-300'
                  }`}
                >
                  {totalCoverText ?? '—'}
                </span>
              </div>
              <div className="text-sm text-slate-600 dark:text-slate-400 text-center mt-4">
                {t('detail.updatedUtc', { time: updatedUtcTime })}
              </div>
            </div>
            {facts ? <NumbersCard facts={facts} recCode={recCode} ouPick={pick.ou_pick} withheld={!hasSpreadLine} /> : null}
            {isFinished && (spreadOutcome || totalOutcome) && (
              <div className="bg-white border border-slate-200 dark:bg-[#161b22] dark:border-slate-800 rounded-2xl p-6 divide-y divide-slate-200 dark:divide-slate-800">
                <div className="flex justify-between items-center pb-4">
                  <span className="text-slate-600 dark:text-slate-300 text-sm font-bold uppercase">{t('card.spreadFooter')}</span>
                  <span className="font-black text-lg">{hasSpreadLine ? outcomeText(spreadOutcome) : '—'}</span>
                </div>
                <div className="flex justify-between items-center pt-4">
                  <span className="text-slate-600 dark:text-slate-300 text-sm font-bold uppercase">{t('card.totalFooter')}</span>
                  <span className="font-black text-lg">{outcomeText(totalOutcome)}</span>
                </div>
              </div>
            )}
          </div>
        </div>

        <RetentionCta />
      </main>
      <Footer />
    </div>
  );
}
