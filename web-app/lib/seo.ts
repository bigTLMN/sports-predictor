export const SITE_URL = "https://sports.tmfdesk.com";
export const SITE_NAME = "EdgeAnalytics";
export const SITE_TITLE = "EdgeAnalytics｜NBA 數據分析與 AI 賽事預測";
export const SITE_DESCRIPTION =
  "EdgeAnalytics 提供 NBA 每日賽程、讓分與大小分盤口，以及 AI 數據分析與賽事預測，協助快速掌握對戰資訊與市場變化。";
export const OG_IMAGE_PATH = "/og-image.png";
export const OG_IMAGE = {
  url: OG_IMAGE_PATH,
  width: 1200,
  height: 630,
  alt: "EdgeAnalytics NBA Data Analytics",
} as const;

export function jsonLdString(obj: unknown): string {
  return JSON.stringify(obj).replace(/</g, "\\u003c");
}

export function matchPageUrl(id: string | number): string {
  return `${SITE_URL}/match/${id}`;
}

type TeamLike = {
  code?: string | null;
  full_name?: string | null;
} | null;

export type MatchLike = {
  id?: number;
  date?: string | null;
  start_time?: string | null;
  status?: string | null;
  vegas_spread?: unknown;
  vegas_total?: unknown;
  home_team?: TeamLike;
  away_team?: TeamLike;
} | null;

export function resolveMatchForPick(
  pick: { match_id?: unknown; matches?: MatchLike } | null | undefined,
  snapshot?: { matches?: Array<{ id?: unknown } & NonNullable<MatchLike>> } | null
): NonNullable<MatchLike> {
  const nested = pick?.matches;
  if (nested && (nested.home_team || nested.away_team || nested.date || nested.start_time)) {
    return nested;
  }
  const matchId = pick?.match_id;
  const found = snapshot?.matches?.find(
    (m) => m.id === matchId || String(m.id) === String(matchId)
  );
  return found ?? nested ?? {};
}

export function teamFullName(team: TeamLike | undefined, fallback: string): string {
  const name = team?.full_name?.trim();
  if (name) return name;
  const code = team?.code?.trim();
  if (code) return code;
  return fallback;
}

export function matchEventStatus(status: string | null | undefined): string {
  const value = String(status ?? "").toUpperCase();
  if (value.includes("POSTPON")) return "https://schema.org/EventPostponed";
  if (value.includes("CANCEL")) return "https://schema.org/EventCancelled";
  if (value.includes("RESCHEDUL")) return "https://schema.org/EventRescheduled";
  return "https://schema.org/EventScheduled";
}

export function matchSeoTitle(awayName: string, homeName: string, date?: string | null): string {
  const datePart = date?.trim() ? `${date.trim()} ` : "";
  return `${awayName} at ${homeName}｜${datePart}NBA 賽事分析`;
}

function asFiniteNumber(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function formatSigned(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  if (Math.abs(rounded) < 0.05) return "PK";
  const body = Math.abs(rounded).toFixed(1);
  return rounded > 0 ? `+${body}` : `-${body}`;
}

export function matchSeoDescription(
  awayName: string,
  homeName: string,
  date: string | null | undefined,
  match: MatchLike,
  pick: Record<string, unknown> | null | undefined
): string {
  const dateLabel = date?.trim() ? `（${date.trim()}）` : "";
  const parts = [`${awayName} at ${homeName}${dateLabel}的 NBA 賽事分析`];

  const spread = asFiniteNumber(match?.vegas_spread);
  if (spread !== null) {
    const homeCode = match?.home_team?.code?.trim() || "主隊";
    parts.push(`讓分盤口 ${homeCode} ${formatSigned(spread)}`);
  }

  const total = asFiniteNumber(match?.vegas_total);
  if (total !== null) {
    parts.push(`大小分 ${total.toFixed(1)}`);
  }

  const ouPick = typeof pick?.ou_pick === "string" ? pick.ou_pick : "";
  if (ouPick === "OVER") parts.push("AI 大小分傾向大分");
  else if (ouPick === "UNDER") parts.push("AI 大小分傾向小分");

  const logicRaw = pick?.spread_logic_zh || pick?.spread_logic;
  if (typeof logicRaw === "string" && logicRaw.trim()) {
    parts.push(logicRaw.trim().replace(/\s+/g, " ").slice(0, 36));
  }

  let text = `${parts.join("，")}。`;
  if (text.length > 160) text = `${text.slice(0, 157)}…`;
  return text;
}
