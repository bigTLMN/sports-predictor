import { resolveDisplayedOutcomes } from "./pickModelLabels";

export type PerformanceLeg = {
  wins: number;
  losses: number;
  pushes: number;
  decided: number;
  settled: number;
  winRate: number | null;
};

export type PerformanceDateRange = {
  start: string | null;
  end: string | null;
};

export type MonthlyPerformance = {
  month: string;
  spread: PerformanceLeg;
  total: PerformanceLeg;
};

export type ModelVersionPerformance = {
  version: string;
  spread: PerformanceLeg;
  total: PerformanceLeg;
};

export type PerformanceResult = {
  dateRange: PerformanceDateRange;
  spread: PerformanceLeg;
  total: PerformanceLeg;
  byMonth: MonthlyPerformance[];
  byModelVersion: ModelVersionPerformance[] | null;
};

type SnapshotLike = {
  matches?: Array<{ id?: unknown; date?: unknown } & Record<string, unknown>> | null;
} | null;

type PickLike = Record<string, unknown> & {
  match_id?: unknown;
  spread_outcome?: unknown;
  total_outcome?: unknown;
  pick_model_version?: unknown;
  model_version?: unknown;
  matches?: Record<string, unknown> | null;
};

type MutableLeg = {
  wins: number;
  losses: number;
  pushes: number;
};

function emptyMutableLeg(): MutableLeg {
  return { wins: 0, losses: 0, pushes: 0 };
}

function toLeg(counts: MutableLeg): PerformanceLeg {
  const wins = Number.isFinite(counts.wins) ? counts.wins : 0;
  const losses = Number.isFinite(counts.losses) ? counts.losses : 0;
  const pushes = Number.isFinite(counts.pushes) ? counts.pushes : 0;
  const decided = wins + losses;
  const settled = decided + pushes;
  const winRate = decided === 0 ? null : wins / decided;
  return {
    wins,
    losses,
    pushes,
    decided: Number.isFinite(decided) ? decided : 0,
    settled: Number.isFinite(settled) ? settled : 0,
    winRate: winRate !== null && Number.isFinite(winRate) ? winRate : null,
  };
}

function emptyResult(): PerformanceResult {
  return {
    dateRange: { start: null, end: null },
    spread: toLeg(emptyMutableLeg()),
    total: toLeg(emptyMutableLeg()),
    byMonth: [],
    byModelVersion: null,
  };
}

function tally(leg: MutableLeg, outcome: unknown): boolean {
  if (outcome === "WIN") {
    leg.wins += 1;
    return true;
  }
  if (outcome === "LOSS") {
    leg.losses += 1;
    return true;
  }
  if (outcome === "PUSH") {
    leg.pushes += 1;
    return true;
  }
  return false;
}

function isHistoryPick(pick: PickLike): boolean {
  return pick.spread_outcome != null || pick.total_outcome != null;
}

function matchDateString(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 10);
}

function monthKey(date: string | null): string | null {
  if (!date || date.length < 7) return null;
  const month = date.slice(0, 7);
  return /^\d{4}-\d{2}$/.test(month) ? month : null;
}

function trimmedText(raw: unknown): string | null {
  if (raw == null) return null;
  const text = String(raw).trim();
  return text ? text : null;
}

function versionValue(pick: PickLike): string | null {
  return trimmedText(pick.pick_model_version) ?? trimmedText(pick.model_version);
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Aggregate spread/total results for homepage historyPicks
 * (stored spread_outcome or total_outcome present), using the same
 * displayed-outcome rules as StatsDashboard.
 *
 * The optional snapshot argument is kept for call-site compatibility
 * and is not used to fill in missing nested match data.
 */
export function calculatePerformance(
  picks: unknown,
  _snapshot?: SnapshotLike
): PerformanceResult {
  if (!Array.isArray(picks)) return emptyResult();

  const overallSpread = emptyMutableLeg();
  const overallTotal = emptyMutableLeg();
  const monthMap = new Map<string, { spread: MutableLeg; total: MutableLeg }>();
  const versionMap = new Map<string, { spread: MutableLeg; total: MutableLeg }>();
  let hasVersion = false;
  let start: string | null = null;
  let end: string | null = null;

  for (const raw of picks) {
    if (!raw || typeof raw !== "object") continue;
    const pick = raw as PickLike;
    if (!isHistoryPick(pick)) continue;

    let spreadOutcome: unknown;
    let totalOutcome: unknown;
    try {
      const resolved = resolveDisplayedOutcomes(
        pick as Parameters<typeof resolveDisplayedOutcomes>[0]
      );
      spreadOutcome = resolved.spreadOutcome;
      totalOutcome = resolved.totalOutcome;
    } catch {
      continue;
    }

    const spreadSettled = tally(overallSpread, spreadOutcome);
    const totalSettled = tally(overallTotal, totalOutcome);
    if (!spreadSettled && !totalSettled) continue;

    const date = matchDateString(pick.matches?.date);
    if (date) {
      if (start === null || date < start) start = date;
      if (end === null || date > end) end = date;
      const month = monthKey(date);
      if (month) {
        const bucket = monthMap.get(month) ?? {
          spread: emptyMutableLeg(),
          total: emptyMutableLeg(),
        };
        tally(bucket.spread, spreadOutcome);
        tally(bucket.total, totalOutcome);
        monthMap.set(month, bucket);
      }
    }

    const version = versionValue(pick);
    if (version) {
      hasVersion = true;
      const bucket = versionMap.get(version) ?? {
        spread: emptyMutableLeg(),
        total: emptyMutableLeg(),
      };
      tally(bucket.spread, spreadOutcome);
      tally(bucket.total, totalOutcome);
      versionMap.set(version, bucket);
    }
  }

  const byMonth = [...monthMap.entries()]
    .sort(([a], [b]) => compareText(a, b))
    .map(([month, counts]) => ({
      month,
      spread: toLeg(counts.spread),
      total: toLeg(counts.total),
    }));

  const byModelVersion = hasVersion
    ? [...versionMap.entries()]
        .sort(([a], [b]) => compareText(a, b))
        .map(([version, counts]) => ({
          version,
          spread: toLeg(counts.spread),
          total: toLeg(counts.total),
        }))
    : null;

  return {
    dateRange: { start, end },
    spread: toLeg(overallSpread),
    total: toLeg(overallTotal),
    byMonth,
    byModelVersion,
  };
}
