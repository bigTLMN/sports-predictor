export type HomeTeamDto = {
  code?: string;
  full_name?: string;
  logo_url?: string;
};

export type HomeMatchDto = {
  date?: string;
  status?: string;
  start_time?: string | null;
  home_score?: unknown;
  away_score?: unknown;
  home_team_id?: unknown;
  away_team_id?: unknown;
  vegas_spread?: unknown;
  vegas_total?: unknown;
  home_team: HomeTeamDto;
  away_team: HomeTeamDto;
};

export type HomeMatchPickDto = {
  match_id?: unknown;
  recommended_team?: HomeTeamDto | null;
  recommended_team_id?: unknown;
  line_info?: unknown;
  ou_pick?: string | null;
  ou_line?: unknown;
  ou_confidence?: number | null;
  confidence_score?: number | null;
  spread_outcome?: string | null;
  total_outcome?: string | null;
  spread_logic?: string | null;
  spread_logic_zh?: string | null;
  analysis_facts?: {
    projection?: { total_is_default?: boolean };
    probability?: { win_market?: unknown };
  } | null;
  matches: HomeMatchDto;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === "object") return value as Record<string, unknown>;
  return null;
}

function slimTeam(raw: unknown): HomeTeamDto {
  const team = asRecord(raw);
  if (!team) return {};
  const next: HomeTeamDto = {};
  if (typeof team.code === "string") next.code = team.code;
  if (typeof team.full_name === "string") next.full_name = team.full_name;
  if (typeof team.logo_url === "string") next.logo_url = team.logo_url;
  return next;
}

function parseFacts(raw: unknown): Record<string, unknown> | null {
  const direct = asRecord(raw);
  if (direct) return direct;
  if (typeof raw === "string" && raw.trim()) {
    try {
      return asRecord(JSON.parse(raw));
    } catch {
      return null;
    }
  }
  return null;
}

/** Keep only the flags MatchCard / pickModelLabels need to decide published lines. */
function slimAnalysisFacts(
  raw: unknown
): HomeMatchPickDto["analysis_facts"] {
  const facts = parseFacts(raw);
  if (!facts) return null;
  const projection = asRecord(facts.projection);
  const probability = asRecord(facts.probability);
  const next: NonNullable<HomeMatchPickDto["analysis_facts"]> = {};
  if (projection && typeof projection.total_is_default === "boolean") {
    next.projection = { total_is_default: projection.total_is_default };
  }
  if (probability && "win_market" in probability) {
    next.probability = { win_market: probability.win_market };
  }
  return next.projection || next.probability ? next : null;
}

function slimMatch(raw: unknown): HomeMatchDto {
  const match = asRecord(raw) ?? {};
  return {
    date: typeof match.date === "string" ? match.date : undefined,
    status: typeof match.status === "string" ? match.status : undefined,
    start_time:
      typeof match.start_time === "string" || match.start_time === null
        ? (match.start_time as string | null)
        : undefined,
    home_score: match.home_score,
    away_score: match.away_score,
    home_team_id: match.home_team_id,
    away_team_id: match.away_team_id,
    vegas_spread: match.vegas_spread,
    vegas_total: match.vegas_total,
    home_team: slimTeam(match.home_team),
    away_team: slimTeam(match.away_team),
  };
}

/** Homepage card payload: MatchCard fields only, with long analysis text removed. */
export function toHomeMatchPickDto(pick: unknown): HomeMatchPickDto {
  const source = asRecord(pick) ?? {};
  const recommended = source.recommended_team;
  return {
    match_id: source.match_id,
    recommended_team: recommended == null ? null : slimTeam(recommended),
    recommended_team_id: source.recommended_team_id,
    line_info: source.line_info,
    ou_pick: typeof source.ou_pick === "string" ? source.ou_pick : (source.ou_pick as string | null | undefined) ?? null,
    ou_line: source.ou_line,
    ou_confidence:
      source.ou_confidence == null ? null : Number(source.ou_confidence),
    confidence_score:
      source.confidence_score == null ? null : Number(source.confidence_score),
    spread_outcome:
      typeof source.spread_outcome === "string" ? source.spread_outcome : (source.spread_outcome as string | null | undefined) ?? null,
    total_outcome:
      typeof source.total_outcome === "string" ? source.total_outcome : (source.total_outcome as string | null | undefined) ?? null,
    spread_logic:
      typeof source.spread_logic === "string" ? source.spread_logic : (source.spread_logic as string | null | undefined) ?? null,
    spread_logic_zh:
      typeof source.spread_logic_zh === "string"
        ? source.spread_logic_zh
        : (source.spread_logic_zh as string | null | undefined) ?? null,
    analysis_facts: slimAnalysisFacts(source.analysis_facts),
    matches: slimMatch(source.matches),
  };
}
