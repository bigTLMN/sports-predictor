'use client';

import { motion } from 'framer-motion';
import { twMerge } from 'tailwind-merge';
import Link from 'next/link';
import {
  formatSignedLine,
  formatTotalLine,
  hasPublishedSpreadPick,
  hasPublishedTotalPick,
  marketSpreadHomeLine,
  marketTotalLine,
  pickSpreadHomeLine,
  pickTotalLine,
  recommendedCoverNumber,
  recommendedIsHome,
  recommendedTeamCode,
  resolveDisplayedOutcomes,
} from '@/lib/pickModelLabels';
import { useI18n } from '@/lib/i18n';
import { pickSpreadLogic } from '@/lib/pickLocalized';
import { formatMatchTipoff, formatMatchTipoffEt } from '@/lib/displayTime';
import { pickStance } from '@/lib/pickStance';
import { trackEvent } from '@/lib/analytics';
import { buildMatchSlug } from '@/lib/matchSlug';

interface MatchCardProps {
  pick: any;
  index: number;
}

export default function MatchCard({ pick, index }: MatchCardProps) {
  const { t, locale } = useI18n();
  const m = pick.matches;

  const spreadHomeLine = pickSpreadHomeLine(m, pick);
  const marketSpread = marketSpreadHomeLine(m);
  const recCode = recommendedTeamCode(pick, m);
  const recIsHome = recommendedIsHome(pick, m);
  const hasSpreadLine =
    hasPublishedSpreadPick(pick) &&
    spreadHomeLine !== null &&
    !!recCode &&
    recIsHome !== null;
  const totalLineNumber = pickTotalLine(m, pick);
  const marketTotal = marketTotalLine(m);
  const hasOuPick = hasPublishedTotalPick(pick) && totalLineNumber !== null;
  const hasPrediction = hasSpreadLine || hasOuPick;

  const isFinished = m.status === 'STATUS_FINISHED' || m.status === 'STATUS_FINAL' || m.status === 'Final';

  const spreadText =
    marketSpread !== null ? formatSignedLine(marketSpread) : '—';

  // 政策 B 不發佈讓分時，aggregate 會把 confidence_score 設成「大小分信心」；若仍用同一門檻會誤標 High Value
  const isHighConfidence =
    hasPrediction && hasSpreadLine && pick.confidence_score >= 80;

  const ouLabel =
    pick.ou_pick === 'OVER' ? t('card.ou.over') : pick.ou_pick === 'UNDER' ? t('card.ou.under') : pick.ou_pick;

  const coverNumber = hasSpreadLine
    ? recommendedCoverNumber(spreadHomeLine, recCode, m.home_team?.code)
    : null;
  const coverLineText = coverNumber === null ? null : formatSignedLine(coverNumber);
  const spreadPickText = [recCode, coverLineText, t('card.toCover')]
    .filter((part) => part)
    .join(' ');
  const recTeam =
    pick.recommended_team ??
    (recIsHome === true ? m.home_team : recIsHome === false ? m.away_team : null);
  const recLogo = recTeam?.logo_url;

  const marketTotalText = marketTotal === null ? null : formatTotalLine(marketTotal);
  const pickTotalText = hasOuPick && totalLineNumber !== null ? formatTotalLine(totalLineNumber) : null;
  const totalCoverText =
    hasOuPick && ouLabel && pickTotalText
      ? t('card.totalCoverLine', { side: ouLabel, line: pickTotalText })
      : null;

  const spreadLogicDisplay = pickSpreadLogic(pick, locale);
  const stance = pickStance(hasSpreadLine ? pick.confidence_score : pick.ou_confidence ?? pick.confidence_score);
  const stanceLabel =
    stance === 'watch' ? t('card.watch') : stance === 'recommend' ? t('card.recommend') : null;
  const etClock = formatMatchTipoffEt(m.start_time, locale);

  const { spreadOutcome: displaySpreadOutcome, totalOutcome: displayTotalOutcome } =
    resolveDisplayedOutcomes(pick);
  const outcomeText = (value: string | null | undefined) => {
    if (value === 'WIN') return t('common.win');
    if (value === 'LOSS') return t('common.loss');
    if (value === 'PUSH') return t('common.push');
    return '-';
  };

  const cardInner = (
        <div
          className={twMerge(
            'bg-white dark:bg-[#161b22] rounded-2xl shadow-sm border overflow-hidden transition-all relative h-full text-slate-800 dark:text-slate-100',
            hasPrediction ? 'hover:shadow-lg transform group-hover:-translate-y-1' : 'bg-slate-50 dark:bg-slate-900',
            isHighConfidence ? 'border-blue-200 ring-2 ring-blue-100/50 dark:border-blue-900 dark:ring-blue-900/40' : 'border-slate-200 dark:border-slate-800'
          )}
        >
          {isHighConfidence && (
            <div className="absolute top-0 right-0 z-20">
              <div className="bg-gradient-to-l from-blue-600 to-blue-500 text-white text-sm font-black px-2 py-1 rounded-bl-xl shadow-sm uppercase tracking-wider flex items-center gap-1">
                🔥 {t('card.highValue')}
              </div>
            </div>
          )}

          <div className="absolute top-0 left-0 bg-slate-900 text-white px-3 py-1.5 rounded-br-xl z-10 shadow-sm">
            <div
              className="text-sm font-bold tracking-widest text-slate-400 uppercase mb-0.5"
              title={t('glossary.spreadDef')}
            >
              {t('card.vegas')}
            </div>
            <div className="text-base font-black leading-none flex items-center gap-1">
              <span>{m.home_team.code}</span>
              <span className="text-yellow-400">{spreadText}</span>
            </div>
            {marketTotalText && (
              <div className="text-base font-black leading-none mt-1 text-yellow-400 tabular-nums">
                {t('card.vegasTotal')} {marketTotalText}
              </div>
            )}
          </div>

          <div className={`${marketTotalText ? 'pt-20' : 'pt-14'} pb-4 px-4 flex justify-between items-start bg-gradient-to-b from-slate-50 to-white dark:from-[#161b22] dark:to-[#161b22]`}>
            <div className="flex flex-col items-center w-1/3 relative">
              <span className="mb-1 text-sm font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{t('card.away')}</span>
              <div className="w-14 h-14 p-2 bg-white dark:bg-slate-900 rounded-full shadow-sm border border-slate-100 dark:border-slate-700 mb-2 flex items-center justify-center transition-transform duration-300">
                <img
                  src={m.away_team.logo_url || '/placeholder.png'}
                  className="w-full h-full object-contain"
                  alt={m.away_team.full_name || m.away_team.code}
                />
              </div>
              <span className="text-lg font-bold text-slate-700 dark:text-slate-100">{m.away_team.code}</span>
              {m.away_team.full_name ? (
                <span className="mt-0.5 px-1 text-center text-sm font-bold leading-tight text-slate-600 dark:text-slate-300">
                  {m.away_team.full_name}
                </span>
              ) : null}
              {isFinished && <span className="text-xl font-black text-slate-900 dark:text-white mt-1">{m.away_score}</span>}
            </div>

            <div className="flex flex-col items-center w-1/3 pt-6">
              <span className="text-sm font-black text-slate-500 dark:text-slate-300 tracking-widest">{t('card.at')}</span>
              {isFinished ? (
                <span className="text-sm font-bold bg-white text-slate-800 px-2 py-0.5 rounded border border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600 mt-1">
                  {t('card.final')}
                </span>
              ) : (
                <span className="text-sm font-bold text-slate-800 mt-1 bg-white px-2 py-0.5 rounded border border-slate-300 dark:bg-slate-800 dark:text-slate-100 dark:border-slate-600 text-center">
                  {formatMatchTipoff(m.start_time, locale)}
                  {etClock ? (
                    <span className="mt-0.5 block text-[11px] font-bold text-slate-500 dark:text-slate-400">
                      {etClock}
                    </span>
                  ) : null}
                </span>
              )}
            </div>

            <div className="flex flex-col items-center w-1/3 relative">
              <span className="mb-1 text-sm font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">{t('card.home')}</span>
              <div className="w-14 h-14 p-2 bg-white dark:bg-slate-900 rounded-full shadow-sm border border-slate-100 dark:border-slate-700 mb-2 flex items-center justify-center transition-transform duration-300">
                <img
                  src={m.home_team.logo_url || '/placeholder.png'}
                  className="w-full h-full object-contain"
                  alt={m.home_team.full_name || m.home_team.code}
                />
              </div>
              <span className="text-lg font-bold text-slate-700 dark:text-slate-100">{m.home_team.code}</span>
              {m.home_team.full_name ? (
                <span className="mt-0.5 px-1 text-center text-sm font-bold leading-tight text-slate-600 dark:text-slate-300">
                  {m.home_team.full_name}
                </span>
              ) : null}
              {isFinished && <span className="text-xl font-black text-slate-900 dark:text-white mt-1">{m.home_score}</span>}
            </div>
          </div>

          <div className="px-4 pb-4">
            <div
              className={twMerge(
                'rounded-xl p-3 border relative overflow-hidden transition-colors',
                hasPrediction
                  ? isHighConfidence
                    ? 'bg-blue-50/50 border-blue-100 dark:bg-blue-950/40 dark:border-blue-900'
                    : 'bg-slate-50 border-slate-100 dark:bg-slate-900/50 dark:border-slate-800'
                  : 'bg-slate-50/50 border-slate-100/50 border-dashed'
              )}
            >
              {hasPrediction ? (
                <>
                  <div className="flex flex-wrap justify-between items-center gap-2 mb-3 relative z-10">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={twMerge(
                          'w-2 h-2 rounded-full animate-pulse',
                          isHighConfidence ? 'bg-blue-600' : 'bg-slate-400'
                        )}
                      />
                      <span
                        className={twMerge(
                          'text-sm font-black uppercase tracking-wide sm:tracking-widest',
                          isHighConfidence ? 'text-blue-700 dark:text-blue-300' : 'text-slate-600 dark:text-slate-300'
                        )}
                      >
                        {t('card.aiAnalysis')}
                      </span>
                      {stanceLabel ? (
                        <span
                          className={
                            stance === 'watch'
                              ? 'rounded-full bg-amber-100 px-2 py-0.5 text-xs font-black text-amber-800 dark:bg-amber-950/60 dark:text-amber-200'
                              : 'rounded-full bg-blue-100 px-2 py-0.5 text-xs font-black text-blue-800 dark:bg-blue-950/60 dark:text-blue-200'
                          }
                        >
                          {stanceLabel}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex shrink-0 items-center gap-1 text-sm font-black uppercase text-slate-900 bg-white border border-slate-300 px-2 py-1 rounded shadow-sm dark:text-white dark:bg-slate-700 dark:border-slate-500 group-hover:bg-orange-500 group-hover:text-white group-hover:border-orange-500 transition-all">
                      {t('card.viewAnalysis')}
                      <svg className="w-2.5 h-2.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth="3" d="M9 5l7 7-7 7" />
                      </svg>
                    </div>
                  </div>

                  {hasSpreadLine ? (
                    <div className="flex justify-between items-start gap-3 mb-3 relative z-10">
                      <div className="flex items-center gap-3 min-w-0">
                        {recLogo ? (
                          <img src={recLogo} alt="" className="w-8 h-8 shrink-0 object-contain drop-shadow-sm" />
                        ) : null}
                        <div className="min-w-0">
                          <div className="text-lg font-black text-slate-800 dark:text-white leading-snug flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
                            <span>{spreadPickText}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex shrink-0 flex-col items-end w-24">
                        <div className={twMerge('text-xl font-black', isHighConfidence ? 'text-blue-600 dark:text-blue-300' : 'text-slate-700 dark:text-slate-100')}>
                          {pick.confidence_score}%
                        </div>
                        <div
                          className="text-sm font-bold text-slate-500 dark:text-slate-400"
                          title={t('glossary.confidenceDef')}
                        >
                          {t('card.confidence')}
                        </div>
                        <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-1 overflow-hidden">
                          <div
                            className={twMerge(
                              'h-full rounded-full',
                              isHighConfidence ? 'bg-gradient-to-r from-blue-400 to-blue-600' : 'bg-slate-400'
                            )}
                            style={{ width: `${pick.confidence_score}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mb-3 relative z-10 space-y-2">
                      <p className="text-sm font-bold text-amber-800 dark:text-amber-300 leading-snug">
                        {spreadLogicDisplay || t('card.spreadWithheld')}
                      </p>
                      <div className="flex justify-end w-full">
                        <div className="flex shrink-0 flex-col items-end w-24">
                          <span className="text-sm font-bold text-slate-400 uppercase tracking-wider">
                            {t('card.confTotal')}
                          </span>
                          <div
                            className={twMerge(
                              'text-xl font-black',
                              isHighConfidence ? 'text-blue-600 dark:text-blue-300' : 'text-slate-700 dark:text-slate-100'
                            )}
                          >
                            {pick.confidence_score}%
                          </div>
                          <div className="text-sm font-bold text-slate-500 dark:text-slate-400">{t('card.confidence')}</div>
                          <div className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full mt-1 overflow-hidden">
                            <div
                              className={twMerge(
                                'h-full rounded-full',
                                isHighConfidence ? 'bg-gradient-to-r from-blue-400 to-blue-600' : 'bg-slate-400'
                              )}
                              style={{ width: `${pick.confidence_score}%` }}
                            />
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {stance === 'watch' ? (
                    <p className="relative z-10 mb-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200">
                      {t('card.watchNote')}
                    </p>
                  ) : null}

                  {totalCoverText && (
                    <>
                      <div className="w-full h-px bg-slate-200/60 my-2" />
                      <div className="flex justify-between items-center relative z-10">
                        <span
                          className={`text-base font-black ${
                            pick.ou_pick === 'OVER' ? 'text-red-600 dark:text-red-400' : 'text-blue-700 dark:text-blue-300'
                          }`}
                        >
                          {totalCoverText}
                        </span>
                        <span className="text-sm font-bold text-slate-600 dark:text-slate-300">({pick.ou_confidence}%)</span>
                      </div>
                    </>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center py-5 text-center space-y-2 opacity-60">
                  <span className="w-2 h-2 bg-slate-300 rounded-full animate-pulse" />
                  <span className="text-sm font-black uppercase tracking-widest text-slate-600 dark:text-slate-300">
                    {t('card.aiPending')}
                  </span>
                  <span className="text-sm text-slate-600 dark:text-slate-300">{t('card.waitingData')}</span>
                </div>
              )}
            </div>
          </div>

          {hasPrediction && (displaySpreadOutcome || displayTotalOutcome) && (
            <div className="flex border-t border-slate-100 dark:border-slate-800 divide-x divide-slate-100 dark:divide-slate-800 bg-white dark:bg-[#161b22]">
              <div
                className={`flex-1 py-2 flex flex-col items-center justify-center ${
                  hasSpreadLine && displaySpreadOutcome === 'WIN'
                    ? 'bg-emerald-100 dark:bg-emerald-500/25'
                    : hasSpreadLine && displaySpreadOutcome === 'LOSS'
                      ? 'bg-red-100 dark:bg-red-500/25'
                      : ''
                }`}
              >
                <span className="text-sm font-bold text-slate-500 dark:text-slate-300 uppercase tracking-wider">{t('card.spreadFooter')}</span>
                <span
                  className={`text-base font-black ${
                    !hasSpreadLine
                      ? 'text-slate-400'
                      : displaySpreadOutcome === 'WIN'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : displaySpreadOutcome === 'LOSS'
                          ? 'text-red-600 dark:text-red-300'
                          : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {hasSpreadLine ? outcomeText(displaySpreadOutcome) : '—'}
                </span>
              </div>

              <div
                className={`flex-1 py-2 flex flex-col items-center justify-center ${
                  displayTotalOutcome === 'WIN'
                    ? 'bg-emerald-100 dark:bg-emerald-500/25'
                    : displayTotalOutcome === 'LOSS'
                      ? 'bg-red-100 dark:bg-red-500/25'
                      : ''
                }`}
              >
                <span className="text-sm font-bold text-slate-500 dark:text-slate-300 uppercase tracking-wider">{t('card.totalFooter')}</span>
                <span
                  className={`text-base font-black ${
                    displayTotalOutcome === 'WIN'
                      ? 'text-emerald-700 dark:text-emerald-300'
                      : displayTotalOutcome === 'LOSS'
                        ? 'text-red-600 dark:text-red-300'
                        : 'text-slate-500 dark:text-slate-300'
                  }`}
                >
                  {outcomeText(displayTotalOutcome)}
                </span>
              </div>
            </div>
          )}
        </div>
  );

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: index * 0.1 }}
      className="group relative h-full"
    >
      {hasPrediction ? (
        <Link
          href={`/match/${buildMatchSlug(m, pick.match_id)}`}
          className="block h-full"
          onClick={() => {
            trackEvent({
              event: 'match_card_click',
              target: 'match_card',
              match_id: String(pick.match_id),
            });
          }}
        >
          {cardInner}
        </Link>
      ) : (
        <div className="block h-full">{cardInner}</div>
      )}
    </motion.div>
  );
}
