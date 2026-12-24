import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

register(
  "data:text/javascript," +
    encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
  if ((specifier.startsWith("./") || specifier.startsWith("../")) && !/\\.[a-zA-Z0-9]+$/.test(specifier)) {
    try {
      return await nextResolve(specifier + ".ts", context);
    } catch {}
  }
  return nextResolve(specifier, context);
}
`),
  pathToFileURL("./")
);

const { toHomeMatchPickDto } = await import("./homePickDto.ts");

const HEAVY_FIELDS = [
  "analysis",
  "analysis_zh",
  "analysis_en",
  "spread_analysis",
  "total_analysis",
  "insights",
  "match_facts",
  "numbers_card",
  "analysis_content",
  "analysis_content_zh",
  "predicted_margin",
  "predicted_total",
  "created_at",
];

function fullPick(overrides = {}) {
  const { matches: matchOverrides, analysis_facts: factsOverride, ...pickOverrides } = overrides;
  return {
    id: 9,
    match_id: 101,
    recommended_team: { code: "LAL", full_name: "Los Angeles Lakers", logo_url: "/lal.png" },
    recommended_team_id: 10,
    line_info: "-5.5",
    ou_pick: "OVER",
    ou_line: 220.5,
    ou_confidence: 61,
    confidence_score: 73,
    spread_outcome: "WIN",
    total_outcome: "LOSS",
    spread_logic: "AI projects LAL to win by 6.2 pts",
    spread_logic_zh: "AI 預測 LAL 贏 6.2 分",
    predicted_margin: 6.2,
    predicted_total: 224.1,
    created_at: "2026-10-20T12:00:00Z",
    analysis: "long analysis",
    analysis_zh: "長篇分析",
    analysis_en: "long analysis en",
    spread_analysis: "spread writeup",
    total_analysis: "total writeup",
    insights: "insight blob",
    match_facts: { season: "detail" },
    numbers_card: { cover: 0.58 },
    analysis_content: "A".repeat(400),
    analysis_content_zh: "詳".repeat(200),
    analysis_facts: factsOverride ?? {
      projection: { total_is_default: false, model_margin: 6.2, market_margin: 5.5, edge: 0.7 },
      probability: { win_market: 0.54, cover: 0.61 },
      facts: { rows: Array.from({ length: 12 }, (_, i) => ({ metric: `m${i}`, value: i })) },
    },
    matches: {
      id: 101,
      date: "2026-10-20",
      start_time: "2026-10-20T19:00:00Z",
      status: "STATUS_SCHEDULED",
      home_score: null,
      away_score: null,
      home_team_id: 10,
      away_team_id: 20,
      home_team_nba_id: 1610612747,
      away_team_nba_id: 1610612738,
      period_scores: { home: [20, 22, 24, 26], away: [18, 21, 19, 25] },
      vegas_spread: -5.5,
      vegas_total: 220.5,
      home_team: { code: "LAL", full_name: "Los Angeles Lakers", logo_url: "/lal.png" },
      away_team: { code: "BOS", full_name: "Boston Celtics", logo_url: "/bos.png" },
      ...(matchOverrides || {}),
    },
    ...pickOverrides,
  };
}

describe("toHomeMatchPickDto", () => {
  it("keeps the fields MatchCard needs to render a published game", () => {
    const dto = toHomeMatchPickDto(fullPick());
    assert.equal(dto.match_id, 101);
    assert.equal(dto.confidence_score, 73);
    assert.equal(dto.ou_confidence, 61);
    assert.equal(dto.ou_pick, "OVER");
    assert.equal(dto.ou_line, 220.5);
    assert.equal(dto.line_info, "-5.5");
    assert.equal(dto.recommended_team_id, 10);
    assert.deepEqual(dto.recommended_team, {
      code: "LAL",
      full_name: "Los Angeles Lakers",
      logo_url: "/lal.png",
    });
    assert.equal(dto.spread_outcome, "WIN");
    assert.equal(dto.total_outcome, "LOSS");
    assert.equal(dto.spread_logic, "AI projects LAL to win by 6.2 pts");
    assert.equal(dto.spread_logic_zh, "AI 預測 LAL 贏 6.2 分");
    assert.equal(dto.matches.status, "STATUS_SCHEDULED");
    assert.equal(dto.matches.start_time, "2026-10-20T19:00:00Z");
    assert.equal(dto.matches.vegas_spread, -5.5);
    assert.equal(dto.matches.vegas_total, 220.5);
    assert.equal(dto.matches.home_team.code, "LAL");
    assert.equal(dto.matches.away_team.code, "BOS");
    assert.equal(dto.matches.home_team_id, 10);
    assert.equal(dto.matches.away_team_id, 20);
  });

  it("strips long analysis and detail fields from the homepage payload", () => {
    const dto = toHomeMatchPickDto(fullPick());
    for (const key of HEAVY_FIELDS) {
      assert.equal(Object.hasOwn(dto, key), false, `expected ${key} to be stripped`);
    }
    assert.equal(Object.hasOwn(dto.matches, "period_scores"), false);
    assert.equal(Object.hasOwn(dto.matches, "home_team_nba_id"), false);
    assert.equal(Object.hasOwn(dto.matches, "away_team_nba_id"), false);
  });

  it("keeps only the analysis_facts flags MatchCard uses for published-line checks", () => {
    const dto = toHomeMatchPickDto(fullPick());
    assert.deepEqual(dto.analysis_facts, {
      projection: { total_is_default: false },
      probability: { win_market: 0.54 },
    });
    assert.equal(Object.hasOwn(dto.analysis_facts, "facts"), false);
    assert.equal(Object.hasOwn(dto.analysis_facts.projection, "model_margin"), false);
  });

  it("does not mutate the source pick", () => {
    const pick = fullPick();
    const before = structuredClone(pick);
    toHomeMatchPickDto(pick);
    assert.deepEqual(pick, before);
  });

  it("returns a usable card object when the pick or match is missing", () => {
    const empty = toHomeMatchPickDto(null);
    assert.equal(empty.match_id, undefined);
    assert.equal(empty.matches.home_team.code, undefined);
    const noMatch = toHomeMatchPickDto({ match_id: 7, confidence_score: 55 });
    assert.equal(noMatch.match_id, 7);
    assert.equal(noMatch.confidence_score, 55);
    assert.equal(typeof noMatch.matches, "object");
  });
});
