/** Break-even win rate at standard -110 odds. Display-only; does not change stored confidence. */
export const BREAK_EVEN_PCT = 52.4;

export type PickStance = 'watch' | 'recommend' | 'none';

export function pickStance(confidence: number | null | undefined): PickStance {
  if (confidence == null || !Number.isFinite(Number(confidence))) return 'none';
  return Number(confidence) < BREAK_EVEN_PCT ? 'watch' : 'recommend';
}

export function isBelowBreakEven(confidence: number | null | undefined): boolean {
  return pickStance(confidence) === 'watch';
}
