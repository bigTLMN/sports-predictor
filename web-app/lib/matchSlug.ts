import {
  isFinishedMatch,
  pickSpreadHomeLine,
  pickTotalLine,
  recommendedIsHome,
  settledSpreadOutcome,
  settledTotalOutcome,
} from "./pickModelLabels";
import { resolveMatchForPick, type MatchLike } from "./seo";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_MATCH_DATE_YEAR = 2020;
const MAX_MATCH_DATE_YEAR = 2035;
const VALID_SETTLED = new Set(["WIN", "LOSS", "PUSH"]);
const VALID_UNSETTLED = new Set(["", "PENDING"]);

type TeamLike = {
  code?: string | null;
  full_name?: string | null;
  short_name?: string | null;
  logo_url?: string | null;
  id?: unknown;
  nba_team_id?: unknown;
} | null;

export type MatchSlugInput = {
  id?: number;
  date?: string | null;
  start_time?: string | null;
  status?: string | null;
  home_score?: unknown;
  away_score?: unknown;
  home_team?: TeamLike;
  away_team?: TeamLike;
  home_team_id?: unknown;
  away_team_id?: unknown;
  vegas_spread?: unknown;
  vegas_total?: unknown;
} | null | undefined;

type SnapshotMatchLike = {
  id?: unknown;
  date?: unknown;
  home_team_id?: unknown;
  away_team_id?: unknown;
  status?: unknown;
  home_score?: unknown;
  away_score?: unknown;
} & NonNullable<MatchLike>;

type SnapshotLike = {
  teams?: Array<{
    id?: unknown;
    nba_team_id?: unknown;
    code?: unknown;
    full_name?: unknown;
    short_name?: unknown;
    logo_url?: unknown;
  } | null> | null;
  matches?: SnapshotMatchLike[];
} | null | undefined;

type PickLike = {
  match_id?: unknown;
  matches?: MatchLike;
  recommended_team?: { code?: string } | null;
  recommended_team_id?: unknown;
  line_info?: unknown;
  ou_pick?: unknown;
  ou_line?: unknown;
  analysis_facts?: unknown;
  spread_outcome?: unknown;
  total_outcome?: unknown;
} | null | undefined;

function sanitizeTeamCode(raw: unknown): string | null {
  if (raw == null) return null;
  const cleaned = String(raw).trim().toLowerCase();
  return /^[a-z]{2,4}$/.test(cleaned) ? cleaned : null;
}

function isYyyyMmDd(value: unknown): value is string {
  return typeof value === "string" && DATE_RE.test(value);
}

function isRealCalendarDate(value: unknown): boolean {
  if (!isYyyyMmDd(value)) return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < MIN_MATCH_DATE_YEAR || year > MAX_MATCH_DATE_YEAR) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function numeric(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean") return null;
  if (typeof raw === "string" && raw.trim() === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

function sameId(left: unknown, right: unknown): boolean {
  if (left == null || right == null || left === "" || right === "") return false;
  return String(left) === String(right);
}

function snapshotTeamToLike(
  found: NonNullable<NonNullable<NonNullable<SnapshotLike>["teams"]>[number]>
): NonNullable<TeamLike> {
  const team: NonNullable<TeamLike> = {
    code: typeof found.code === "string" ? found.code : found.code != null ? String(found.code) : null,
    full_name: typeof found.full_name === "string" ? found.full_name : null,
    id: found.id,
    nba_team_id: found.nba_team_id,
  };
  if (typeof found.logo_url === "string") team.logo_url = found.logo_url;
  else if (found.logo_url == null) team.logo_url = null;
  if (typeof found.short_name === "string") team.short_name = found.short_name;
  return team;
}

function lookupTeam(snapshot: SnapshotLike, teamId: unknown): TeamLike {
  if (teamId == null || !Array.isArray(snapshot?.teams)) return null;
  const found = snapshot.teams.find(
    (team) => team && (sameId(team.id, teamId) || sameId(team.nba_team_id, teamId))
  );
  if (!found) return null;
  return snapshotTeamToLike(found);
}

function lookupTeamByCode(snapshot: SnapshotLike, rawCode: unknown): TeamLike {
  const wanted = sanitizeTeamCode(rawCode);
  if (!wanted || !Array.isArray(snapshot?.teams)) return null;
  const found = snapshot.teams.find((team) => team && sanitizeTeamCode(team.code) === wanted);
  if (!found) return null;
  return snapshotTeamToLike(found);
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

function teamIdCodeDisagrees(
  team: TeamLike | undefined,
  teamId: unknown,
  snapshot?: SnapshotLike
): boolean {
  const sourceCode = trimmedLowerTeamCode(team?.code);
  if (!sourceCode) return false;
  const snapshotTeam = lookupTeam(snapshot, teamId);
  if (!snapshotTeam) return false;
  return trimmedLowerTeamCode(snapshotTeam.code) !== sourceCode;
}

function mergeMissingTeamFields(source: TeamLike, snapshotTeam: TeamLike): TeamLike {
  if (!snapshotTeam) return source ?? null;
  if (!source || typeof source !== "object") return snapshotTeam;
  const merged: NonNullable<TeamLike> = { ...source };
  if (isMissingTeamField(merged.code) && !isMissingTeamField(snapshotTeam.code)) {
    merged.code = snapshotTeam.code;
  }
  if (isMissingTeamField(merged.full_name) && !isMissingTeamField(snapshotTeam.full_name)) {
    merged.full_name = snapshotTeam.full_name;
  }
  if (isMissingTeamField(merged.logo_url) && !isMissingTeamField(snapshotTeam.logo_url)) {
    merged.logo_url = snapshotTeam.logo_url;
  }
  if (isMissingTeamField(merged.short_name) && !isMissingTeamField(snapshotTeam.short_name)) {
    merged.short_name = snapshotTeam.short_name;
  }
  return merged;
}

function resolveHydratedTeam(
  sourceTeam: TeamLike | undefined,
  teamId: unknown,
  snapshot?: SnapshotLike
): TeamLike {
  const sourceCode = trimmedLowerTeamCode(sourceTeam?.code);
  const teamById = lookupTeam(snapshot, teamId);
  if (sourceCode && teamById) {
    if (trimmedLowerTeamCode(teamById.code) !== sourceCode) {
      return sourceTeam ?? null;
    }
    return mergeMissingTeamFields(sourceTeam ?? null, teamById);
  }

  const snapshotTeam =
    teamById ??
    lookupTeam(snapshot, sourceTeam?.id) ??
    lookupTeam(snapshot, sourceTeam?.nba_team_id) ??
    lookupTeamByCode(snapshot, sourceTeam?.code);
  if (!snapshotTeam) return sourceTeam ?? null;
  return mergeMissingTeamFields(sourceTeam ?? null, snapshotTeam);
}

/** Copy match and fill missing home/away team fields from snapshot.teams. */
export function hydrateMatchTeams(
  match: MatchSlugInput | MatchLike | Record<string, unknown> | null | undefined,
  snapshot?: SnapshotLike
): NonNullable<MatchSlugInput> {
  const source = match && typeof match === "object" ? (match as NonNullable<MatchSlugInput>) : {};
  return {
    ...source,
    home_team: resolveHydratedTeam(source.home_team, source.home_team_id, snapshot),
    away_team: resolveHydratedTeam(source.away_team, source.away_team_id, snapshot),
  };
}

export function buildMatchSlug(match: MatchSlugInput, id: string | number): string {
  const date = match?.date;
  const awayCode = sanitizeTeamCode(match?.away_team?.code);
  const homeCode = sanitizeTeamCode(match?.home_team?.code);
  if (!isRealCalendarDate(date) || !awayCode || !homeCode) {
    return String(id);
  }
  return `${date}-${awayCode}-at-${homeCode}-${id}`;
}

export function decodeMatchPathParam(rawParam: unknown): string | null {
  if (typeof rawParam !== "string") return null;
  try {
    return decodeURIComponent(rawParam);
  } catch {
    return null;
  }
}

export function parseMatchIdFromParam(param: unknown): number | null {
  if (param == null) return null;
  const raw = String(param).trim();
  if (!raw) return null;

  let digits: string | null = null;
  if (/^\d+$/.test(raw)) {
    digits = raw;
  } else if (/^-?\d+(\.\d+)?$/.test(raw)) {
    return null;
  } else {
    const matched = raw.match(/-(\d+)$/);
    if (matched) digits = matched[1];
  }
  if (!digits) return null;

  const id = Number(digits);
  if (!Number.isInteger(id) || id <= 0 || id > Number.MAX_SAFE_INTEGER) return null;
  return id;
}

export function isCanonicalMatchParam(
  param: unknown,
  match: MatchSlugInput,
  id: string | number
): boolean {
  return String(param) === buildMatchSlug(match, id);
}

function normalizedOutcome(raw: unknown): string | null {
  if (raw == null) return null;
  return String(raw).trim().toUpperCase();
}

function isKnownOutcome(raw: unknown): boolean {
  const value = normalizedOutcome(raw);
  if (value == null) return true;
  return VALID_SETTLED.has(value) || VALID_UNSETTLED.has(value);
}

function settledOutcome(raw: unknown): string | null {
  const value = normalizedOutcome(raw);
  if (value == null || value === "") return null;
  return VALID_SETTLED.has(value) ? value : null;
}

function hasFieldValue(raw: unknown): boolean {
  return raw !== null && raw !== undefined && raw !== "";
}

function fieldsConflict(left: unknown, right: unknown): boolean {
  if (!hasFieldValue(left) || !hasFieldValue(right)) return false;
  return String(left) !== String(right);
}

function scoresConflict(left: unknown, right: unknown): boolean {
  if (!hasFieldValue(left) || !hasFieldValue(right)) return false;
  const leftNumber = numeric(left);
  const rightNumber = numeric(right);
  if (leftNumber != null && rightNumber != null) return leftNumber !== rightNumber;
  return String(left) !== String(right);
}

function teamCodeValue(team: unknown): string | null {
  if (!team || typeof team !== "object") return null;
  const code = (team as { code?: unknown }).code;
  if (code == null) return null;
  const trimmed = String(code).trim();
  return trimmed === "" ? null : trimmed;
}

function teamCodesConflict(leftTeam: unknown, rightTeam: unknown): boolean {
  const left = teamCodeValue(leftTeam);
  const right = teamCodeValue(rightTeam);
  if (!left || !right) return false;
  return left.toLowerCase() !== right.toLowerCase();
}

function nestedMatchConflictsWithSnapshot(
  pick: NonNullable<PickLike>,
  snapshot?: SnapshotLike
): boolean {
  const nested = pick.matches;
  if (!nested || typeof nested !== "object") return false;
  if (hasFieldValue(nested.id) && !sameId(nested.id, pick.match_id)) {
    return true;
  }
  if (!Array.isArray(snapshot?.matches)) return false;
  const snapshotMatch = snapshot.matches.find((match) => match && sameId(match.id, pick.match_id));
  if (!snapshotMatch) return false;
  const nestedRecord = nested as Record<string, unknown>;
  const snapshotRecord = snapshotMatch as Record<string, unknown>;
  return (
    fieldsConflict(nestedRecord.date, snapshotRecord.date) ||
    fieldsConflict(nestedRecord.start_time, snapshotRecord.start_time) ||
    fieldsConflict(nestedRecord.home_team_id, snapshotRecord.home_team_id) ||
    fieldsConflict(nestedRecord.away_team_id, snapshotRecord.away_team_id) ||
    fieldsConflict(nestedRecord.status, snapshotRecord.status) ||
    scoresConflict(nestedRecord.home_score, snapshotRecord.home_score) ||
    scoresConflict(nestedRecord.away_score, snapshotRecord.away_score) ||
    teamCodesConflict(nested.home_team, snapshotMatch.home_team) ||
    teamCodesConflict(nested.away_team, snapshotMatch.away_team)
  );
}

function finishedScores(
  match: NonNullable<MatchSlugInput>
): { home: number; away: number } | null {
  const home = numeric(match.home_score);
  const away = numeric(match.away_score);
  if (
    home == null ||
    away == null ||
    !Number.isInteger(home) ||
    !Number.isInteger(away) ||
    home <= 0 ||
    away <= 0 ||
    home === away
  ) {
    return null;
  }
  return { home, away };
}

export function isConsistentMatchForSitemap(pick: PickLike, snapshot?: SnapshotLike): boolean {
  if (!pick) return false;
  if (!isKnownOutcome(pick.spread_outcome) || !isKnownOutcome(pick.total_outcome)) {
    return false;
  }
  if (nestedMatchConflictsWithSnapshot(pick, snapshot)) return false;

  const resolved = resolveMatchForPick(pick, snapshot ?? undefined);
  const match = hydrateMatchTeams(resolved, snapshot);

  if (!isRealCalendarDate(match.date)) return false;

  if (
    teamIdCodeDisagrees(match.home_team, match.home_team_id, snapshot) ||
    teamIdCodeDisagrees(match.away_team, match.away_team_id, snapshot)
  ) {
    return false;
  }

  const homeCode = sanitizeTeamCode(match.home_team?.code);
  const awayCode = sanitizeTeamCode(match.away_team?.code);
  if (!homeCode || !awayCode || homeCode === awayCode) return false;

  const homeName =
    typeof match.home_team?.full_name === "string" ? match.home_team.full_name.trim() : "";
  const awayName =
    typeof match.away_team?.full_name === "string" ? match.away_team.full_name.trim() : "";
  if (!homeName || !awayName) return false;

  const finished = isFinishedMatch(
    typeof match.status === "string" ? match.status : undefined
  );
  const scores = finished ? finishedScores(match) : null;
  if (finished && !scores) return false;

  const spreadOutcome = settledOutcome(pick.spread_outcome);
  const totalOutcome = settledOutcome(pick.total_outcome);

  if (!finished) {
    if (spreadOutcome || totalOutcome) return false;
    return true;
  }

  const homeScore = numeric(match.home_score);
  const awayScore = numeric(match.away_score);
  const hasFiniteScores = homeScore != null && awayScore != null;

  if (spreadOutcome) {
    if (!hasFiniteScores || !scores) return false;
    const recIsHome = recommendedIsHome(pick, match);
    if (recIsHome !== true && recIsHome !== false) return false;
    const lockedLine = pickSpreadHomeLine(match, pick);
    if (lockedLine == null || !Number.isFinite(lockedLine)) return false;
    const expected = settledSpreadOutcome(scores.home, scores.away, lockedLine, recIsHome);
    if (expected !== spreadOutcome) return false;
  }

  if (totalOutcome) {
    if (!hasFiniteScores || !scores) return false;
    const lockedLine = pickTotalLine(match, pick);
    if (lockedLine == null || !Number.isFinite(lockedLine)) return false;
    const ouPick = typeof pick.ou_pick === "string" ? pick.ou_pick : undefined;
    const expected = settledTotalOutcome(scores.home, scores.away, lockedLine, ouPick);
    if (expected == null || expected !== totalOutcome) return false;
  }

  return true;
}
