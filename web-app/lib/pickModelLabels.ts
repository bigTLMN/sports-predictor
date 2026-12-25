import { translateMessage, type Locale } from './locale-catalog';

/** @deprecated Prefer modelSpreadCaption(..., locale) with user locale */
export function modelSpreadCaption(pm: unknown, code: string): string | null {
  return modelSpreadCaptionForLocale(pm, code, 'en');
}

/** @deprecated Prefer modelTotalShortForLocale */
export function modelTotalShort(pt: unknown): string | null {
  return modelTotalShortForLocale(pt, 'en');
}

export function modelSpreadCaptionForLocale(
  pm: unknown,
  code: string,
  locale: Locale
): string | null {
  if (pm === null || pm === undefined) return null;
  const v = Number(pm);
  if (Number.isNaN(v)) return null;
  if (v > 0) {
    return translateMessage(locale, 'card.modelWinBy', { code, pts: v.toFixed(1) });
  }
  if (v < 0) {
    return translateMessage(locale, 'card.modelLoseBy', {
      code,
      pts: Math.abs(v).toFixed(1),
    });
  }
  return translateMessage(locale, 'card.modelPickem');
}

export function modelTotalShortForLocale(pt: unknown, locale: Locale): string | null {
  if (pt === null || pt === undefined || pt === '') return null;
  const n = Number(pt);
  if (Number.isNaN(n)) return null;
  return translateMessage(locale, 'card.modelTotalPts', { pts: n.toFixed(1) });
}

export function formatSignedLine(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (Math.abs(rounded) < 0.05) return 'PK';
  const body = Math.abs(rounded).toFixed(1);
  return rounded > 0 ? `+${body}` : `-${body}`;
}

export function formatTotalLine(value: number): string {
  return (Math.round(value * 10) / 10).toFixed(1);
}

/** Confidence shown on the match detail badge for the published market. */
export function resolveDisplayConfidence(
  pick: { confidence_score?: number | null; ou_confidence?: number | null },
  hasSpreadLine: boolean
): number | null {
  if (hasSpreadLine) return pick.confidence_score ?? null;
  return pick.ou_confidence ?? pick.confidence_score ?? null;
}

function lineNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === 'string' && raw.trim() === '') return null;
  const n = Number(raw);
  return Number.isNaN(n) ? null : n;
}

function sameTeamId(left: unknown, right: unknown): boolean {
  if (left == null || right == null || left === '' || right === '') return false;
  return String(left) === String(right);
}

/** True if the pick is the home side, false if away, null if the side is unknown. */
export function recommendedIsHome(
  pick: {
    recommended_team?: { code?: string | null } | null;
    recommended_team_id?: unknown;
  },
  match: {
    home_team?: { code?: string | null } | null;
    away_team?: { code?: string | null } | null;
    home_team_id?: unknown;
    away_team_id?: unknown;
  } | null | undefined
): boolean | null {
  if (!match) return null;
  const recCode = pick.recommended_team?.code;
  const homeCode = match.home_team?.code;
  const awayCode = match.away_team?.code;
  if (recCode && homeCode) {
    if (recCode === homeCode) return true;
    if (awayCode) return recCode === awayCode ? false : null;
    return null;
  }
  if (pick.recommended_team_id != null && match.home_team_id != null) {
    if (sameTeamId(pick.recommended_team_id, match.home_team_id)) return true;
    if (match.away_team_id != null) {
      return sameTeamId(pick.recommended_team_id, match.away_team_id) ? false : null;
    }
    return null;
  }
  return null;
}

export function recommendedTeamCode(
  pick: {
    recommended_team?: { code?: string } | null;
    recommended_team_id?: unknown;
  },
  match: {
    home_team?: { code?: string } | null;
    away_team?: { code?: string } | null;
    home_team_id?: unknown;
    away_team_id?: unknown;
  } | null | undefined
): string | undefined {
  if (pick.recommended_team?.code) return pick.recommended_team.code;
  const side = recommendedIsHome(pick, match);
  if (side === true) return match?.home_team?.code;
  if (side === false) return match?.away_team?.code;
  return undefined;
}

function isBlankLineInfo(raw: unknown): boolean {
  return typeof raw === 'string' && raw.trim() === '';
}

function analysisFacts(pick: { analysis_facts?: unknown }): Record<string, unknown> | null {
  const facts = pick.analysis_facts;
  if (facts && typeof facts === 'object') return facts as Record<string, unknown>;
  if (typeof facts === 'string' && facts) {
    try {
      const parsed = JSON.parse(facts);
      return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }
  return null;
}

export function totalIsDefault(pick: { ou_line?: unknown; analysis_facts?: unknown }): boolean {
  const facts = analysisFacts(pick);
  const projection = facts?.projection;
  if (projection && typeof projection === 'object' && 'total_is_default' in projection) {
    const flag = (projection as { total_is_default?: unknown }).total_is_default;
    if (typeof flag === 'boolean') {
      return flag;
    }
  }
  return lineNumber(pick.ou_line) === 225;
}

export function historicalMissingSpread(pick: {
  line_info?: unknown;
  analysis_facts?: unknown;
}): boolean {
  const saved = lineNumber(pick.line_info);
  if (saved === null || saved !== 0) return false;
  const facts = analysisFacts(pick);
  if (!facts) return false;
  const probability = facts.probability;
  if (!probability || typeof probability !== 'object') return false;
  if (!('win_market' in (probability as Record<string, unknown>))) return false;
  return (probability as { win_market?: unknown }).win_market == null;
}

export function hasPublishedSpreadPick(pick: {
  recommended_team?: { code?: string } | null;
  recommended_team_id?: unknown;
  line_info?: unknown;
  analysis_facts?: unknown;
}): boolean {
  if (!pick.recommended_team && pick.recommended_team_id == null) return false;
  if (isBlankLineInfo(pick.line_info)) return false;
  if (historicalMissingSpread(pick)) return false;
  return true;
}

export function hasPublishedTotalPick(pick: {
  ou_pick?: string | null;
  ou_line?: unknown;
  analysis_facts?: unknown;
}): boolean {
  if (!pick.ou_pick) return false;
  if (totalIsDefault(pick)) return false;
  return true;
}

/** Saved pick-time home spread for grading; empty line_info means unpublished. */
export function pickSpreadHomeLine(
  match: { vegas_spread?: unknown },
  pick: { line_info?: unknown; analysis_facts?: unknown }
): number | null {
  if (isBlankLineInfo(pick.line_info)) return null;
  if (historicalMissingSpread(pick)) return null;
  const saved = lineNumber(pick.line_info);
  if (saved !== null) return saved;
  if (pick.line_info === null || pick.line_info === undefined) {
    return lineNumber(match.vegas_spread);
  }
  return null;
}

/** Saved pick-time total for grading; default placeholder totals are treated as missing. */
export function pickTotalLine(
  match: { vegas_total?: unknown },
  pick: { ou_line?: unknown; analysis_facts?: unknown }
): number | null {
  if (totalIsDefault(pick)) return null;
  if (isBlankLineInfo(pick.ou_line)) return null;
  const saved = lineNumber(pick.ou_line);
  if (saved !== null) return saved;
  if (pick.ou_line === null || pick.ou_line === undefined) {
    return lineNumber(match.vegas_total);
  }
  return null;
}

/** Current market home spread for Vegas display only. */
export function marketSpreadHomeLine(match: { vegas_spread?: unknown }): number | null {
  return lineNumber(match.vegas_spread);
}

/** Current market total for Vegas display only. */
export function marketTotalLine(match: { vegas_total?: unknown }): number | null {
  return lineNumber(match.vegas_total);
}

/** Positive = recommended side covered vs the home-perspective spread line. */
export function actualSpreadCoverEdge(
  homeScore: number,
  awayScore: number,
  homeLine: number,
  recommendedIsHome: boolean
): number {
  const homeCover = homeScore - awayScore + homeLine;
  return recommendedIsHome ? homeCover : -homeCover;
}

/** Positive = picked side (over/under) cleared the total line. */
export function actualTotalEdge(
  homeScore: number,
  awayScore: number,
  totalLine: number,
  ouPick: string | undefined
): number | null {
  const pts = homeScore + awayScore;
  if (ouPick === 'OVER') return Math.round((pts - totalLine) * 10) / 10;
  if (ouPick === 'UNDER') return Math.round((totalLine - pts) * 10) / 10;
  return null;
}

export type PickOutcome = 'WIN' | 'LOSS' | 'PUSH';

/** Same rules as grade_picks.settle — keeps UI outcomes aligned with line display. */
export function settledSpreadOutcome(
  homeScore: number,
  awayScore: number,
  spreadHomeLine: number,
  recommendedIsHome: boolean
): PickOutcome {
  const edge = actualSpreadCoverEdge(homeScore, awayScore, spreadHomeLine, recommendedIsHome);
  if (edge > 0) return 'WIN';
  if (edge < 0) return 'LOSS';
  return 'PUSH';
}

export function settledTotalOutcome(
  homeScore: number,
  awayScore: number,
  totalLine: number,
  ouPick: string | undefined
): PickOutcome | null {
  const edge = actualTotalEdge(homeScore, awayScore, totalLine, ouPick);
  if (edge === null) return null;
  if (edge > 0) return 'WIN';
  if (edge < 0) return 'LOSS';
  return 'PUSH';
}

export function isFinishedMatch(status: string | undefined): boolean {
  return status === 'STATUS_FINISHED' || status === 'STATUS_FINAL' || status === 'Final';
}

/** Prefer live score + saved pick-time line over stored outcomes when a game is final. */
export function resolveDisplayedOutcomes(pick: {
  spread_outcome?: string | null;
  total_outcome?: string | null;
  ou_pick?: string;
  recommended_team?: { code?: string } | null;
  recommended_team_id?: unknown;
  matches?: {
    status?: string;
    home_score?: unknown;
    away_score?: unknown;
    home_team?: { code?: string };
    away_team?: { code?: string };
    home_team_id?: unknown;
    away_team_id?: unknown;
    vegas_spread?: unknown;
    vegas_total?: unknown;
  };
  line_info?: unknown;
  ou_line?: unknown;
  analysis_facts?: unknown;
}): { spreadOutcome: string | null | undefined; totalOutcome: string | null | undefined } {
  const publishedSpread = hasPublishedSpreadPick(pick);
  const publishedTotal = hasPublishedTotalPick(pick);
  const m = pick.matches;
  if (
    !m ||
    !isFinishedMatch(m.status) ||
    m.home_score == null ||
    m.away_score == null
  ) {
    return {
      spreadOutcome: publishedSpread ? pick.spread_outcome : null,
      totalOutcome: publishedTotal ? pick.total_outcome : null,
    };
  }
  const home = Number(m.home_score);
  const away = Number(m.away_score);
  const spreadHomeLine = pickSpreadHomeLine(m, pick);
  const recIsHome = recommendedIsHome(pick, m);
  const totalLine = pickTotalLine(m, pick);
  return {
    spreadOutcome:
      publishedSpread && spreadHomeLine !== null && recIsHome !== null
        ? settledSpreadOutcome(home, away, spreadHomeLine, recIsHome)
        : null,
    totalOutcome:
      publishedTotal && totalLine !== null
        ? settledTotalOutcome(home, away, totalLine, pick.ou_pick)
        : null,
  };
}

/** Home-perspective line, flipped when the pick is the away team. */
export function recommendedCoverNumber(
  homeLine: unknown,
  recommendedCode: string | undefined,
  homeCode: string | undefined
): number | null {
  if (homeLine === null || homeLine === undefined || homeLine === '') return null;
  const line = Number(homeLine);
  if (!recommendedCode || !homeCode || Number.isNaN(line)) return null;
  return recommendedCode === homeCode ? line : -line;
}

/** Positive means the projected margin clears the recommended team's line. */
export function spreadCoverEdge(predictedMargin: unknown, coverNumber: number | null): number | null {
  if (coverNumber === null || predictedMargin === null || predictedMargin === undefined || predictedMargin === '') {
    return null;
  }
  const margin = Number(predictedMargin);
  if (Number.isNaN(margin)) return null;
  return Math.round((margin + coverNumber) * 10) / 10;
}

/** Positive means the projected total clears the picked side of the total. */
export function totalCoverEdge(
  predictedTotal: unknown,
  totalLine: unknown,
  ouPick: string | undefined
): number | null {
  if (predictedTotal === null || predictedTotal === undefined || predictedTotal === '') return null;
  if (totalLine === null || totalLine === undefined || totalLine === '') return null;
  const predicted = Number(predictedTotal);
  const line = Number(totalLine);
  if (Number.isNaN(predicted) || Number.isNaN(line)) return null;
  if (ouPick === 'OVER') return Math.round((predicted - line) * 10) / 10;
  if (ouPick === 'UNDER') return Math.round((line - predicted) * 10) / 10;
  return null;
}
