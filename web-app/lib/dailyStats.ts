export type DailyRateDisplay =
  | { kind: 'empty' }
  | { kind: 'rate'; rate: number; wins: number; losses: number };

/** Daily boards with no settled legs should not look like a 0% day. */
export function dailyRateDisplay(wins: number, total: number): DailyRateDisplay {
  if (total <= 0) return { kind: 'empty' };
  return {
    kind: 'rate',
    rate: Math.round((wins / total) * 100),
    wins,
    losses: total - wins,
  };
}
