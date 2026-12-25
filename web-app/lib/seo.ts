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
  logo_url?: string | null;
  short_name?: string | null;
} | null;

export type MatchLike = {
  id?: number;
  date?: string | null;
  start_time?: string | null;
  status?: string | null;
  home_score?: unknown;
  away_score?: unknown;
  home_team_id?: unknown;
  away_team_id?: unknown;
  vegas_spread?: unknown;
  vegas_total?: unknown;
  home_team?: TeamLike;
  away_team?: TeamLike;
} | null;

function isMissingMatchField(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "string" && value.trim() === "") return true;
  return false;
}

function isMissingTeamField(value: unknown): boolean {
  if (value == null) return true;
  if (typeof value === "string" && value.trim() === "") return true;
  return false;
}

function trimmedLowerTeamCode(raw: unknown): string | null {
  if (raw == null) return null;
  const trimmed = String(raw).trim().toLowerCase();
  return trimmed === "" ? null : trimmed;
}

function mergeTeamDefaults(
  nestedTeam: TeamLike | undefined,
  snapshotTeam: TeamLike | undefined
): TeamLike {
  if (!nestedTeam || typeof nestedTeam !== "object") {
    return snapshotTeam && typeof snapshotTeam === "object" ? snapshotTeam : nestedTeam ?? null;
  }
  if (!snapshotTeam || typeof snapshotTeam !== "object") {
    return nestedTeam;
  }
  const nestedCode = trimmedLowerTeamCode(nestedTeam.code);
  const snapshotCode = trimmedLowerTeamCode(snapshotTeam.code);
  if (nestedCode && snapshotCode && nestedCode !== snapshotCode) {
    return nestedTeam;
  }
  const merged: Record<string, unknown> = { ...(snapshotTeam as Record<string, unknown>) };
  for (const [key, value] of Object.entries(nestedTeam as Record<string, unknown>)) {
    if (!isMissingTeamField(value)) {
      merged[key] = value;
    }
  }
  return merged as NonNullable<TeamLike>;
}

function mergeSnapshotMatchDefaults(
  nested: NonNullable<MatchLike>,
  snapshotMatch: NonNullable<MatchLike>
): NonNullable<MatchLike> {
  const merged: Record<string, unknown> = { ...(snapshotMatch as Record<string, unknown>) };
  for (const [key, value] of Object.entries(nested as Record<string, unknown>)) {
    if (!isMissingMatchField(value)) {
      merged[key] = value;
    }
  }
  merged.home_team = mergeTeamDefaults(nested.home_team, snapshotMatch.home_team);
  merged.away_team = mergeTeamDefaults(nested.away_team, snapshotMatch.away_team);
  return merged as NonNullable<MatchLike>;
}

export function resolveMatchForPick(
  pick: { match_id?: unknown; matches?: MatchLike } | null | undefined,
  snapshot?: { matches?: Array<{ id?: unknown } & NonNullable<MatchLike>> } | null
): NonNullable<MatchLike> {
  const nested = pick?.matches;
  const matchId = pick?.match_id;
  const found = snapshot?.matches?.find(
    (m) => m.id === matchId || String(m.id) === String(matchId)
  );
  if (nested && found) {
    return mergeSnapshotMatchDefaults(nested, found);
  }
  if (nested && (nested.home_team || nested.away_team || nested.date || nested.start_time)) {
    return nested;
  }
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
