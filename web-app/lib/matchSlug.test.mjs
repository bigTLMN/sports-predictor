import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { register } from "node:module";
import { describe, it } from "node:test";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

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

const {
  buildMatchSlug,
  parseMatchIdFromParam,
  isCanonicalMatchParam,
  isConsistentMatchForSitemap,
  decodeMatchPathParam,
  hydrateMatchTeams,
} = await import("./matchSlug.ts");
const { resolveMatchForPick } = await import("./seo.ts");

const sampleMatch = {
  date: "2026-12-26",
  home_team: { code: "NY" },
  away_team: { code: "SA" },
};

function finishedPick(overrides = {}) {
  const { matches: matchOverrides, ...pickOverrides } = overrides;
  return {
    match_id: 475,
    recommended_team_id: 28,
    line_info: "-5.5",
    ou_pick: "OVER",
    ou_line: 220.5,
    spread_outcome: "WIN",
    total_outcome: "WIN",
    matches: {
      id: 475,
      date: "2026-12-26",
      status: "STATUS_FINISHED",
      home_score: 120,
      away_score: 110,
      home_team_id: 28,
      away_team_id: 29,
      vegas_spread: -5.5,
      vegas_total: 220.5,
      home_team: { code: "NY", full_name: "New York Knicks" },
      away_team: { code: "SA", full_name: "San Antonio Spurs" },
      ...(matchOverrides || {}),
    },
    ...pickOverrides,
  };
}

function scheduledPick(overrides = {}) {
  return finishedPick({
    spread_outcome: null,
    total_outcome: null,
    matches: {
      status: "STATUS_SCHEDULED",
      home_score: 0,
      away_score: 0,
    },
    ...overrides,
  });
}

describe("buildMatchSlug", () => {
  it("builds a lowercase kebab-case semantic slug", () => {
    assert.equal(buildMatchSlug(sampleMatch, 475), "2026-12-26-sa-at-ny-475");
  });

  it("sanitizes team codes to lowercase [a-z]{2,4}", () => {
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "NY" }, away_team: { code: "SA" } },
        475
      ),
      "2026-12-26-sa-at-ny-475"
    );
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "GSW" }, away_team: { code: "OKC" } },
        12
      ),
      "2026-12-26-okc-at-gsw-12"
    );
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "GS" }, away_team: { code: "UTAH" } },
        88
      ),
      "2026-12-26-utah-at-gs-88"
    );
  });

  it("falls back to String(id) when date or a team code is missing or not 2-4 letters", () => {
    assert.equal(buildMatchSlug({ home_team: { code: "NY" }, away_team: { code: "SA" } }, 475), "475");
    assert.equal(buildMatchSlug({ date: "2026-12-26", away_team: { code: "SA" } }, 475), "475");
    assert.equal(
      buildMatchSlug({ date: "Dec 26", home_team: { code: "NY" }, away_team: { code: "SA" } }, 475),
      "475"
    );
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "NY" }, away_team: { code: "SA_Spurs" } },
        475
      ),
      "475"
    );
    assert.equal(
      buildMatchSlug({ date: "2026-12-26", home_team: { code: "N" }, away_team: { code: "SA" } }, 475),
      "475"
    );
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "NY!" }, away_team: { code: "SA-S" } },
        475
      ),
      "475"
    );
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "NY" }, away_team: { code: "NOLA1" } },
        475
      ),
      "475"
    );
    assert.equal(
      buildMatchSlug(
        { date: "2026-12-26", home_team: { code: "NY" }, away_team: { code: "SASXX" } },
        475
      ),
      "475"
    );
  });
});

describe("parseMatchIdFromParam", () => {
  it("accepts a plain numeric id", () => {
    assert.equal(parseMatchIdFromParam("475"), 475);
  });

  it("accepts a semantic slug ending in -<digits>", () => {
    assert.equal(parseMatchIdFromParam("2026-12-26-sa-at-ny-475"), 475);
  });

  it("returns null for invalid, non-numeric, or non-positive ids", () => {
    assert.equal(parseMatchIdFromParam("abc"), null);
    assert.equal(parseMatchIdFromParam("0"), null);
    assert.equal(parseMatchIdFromParam("-1"), null);
    assert.equal(parseMatchIdFromParam("2026-12-26-sa-at-ny"), null);
    assert.equal(parseMatchIdFromParam(""), null);
    assert.equal(parseMatchIdFromParam("12.5"), null);
  });
});

describe("hydrateMatchTeams", () => {
  it("preserves logo_url and short_name when resolving teams from snapshot.teams", () => {
    const hydrated = hydrateMatchTeams(
      { home_team_id: 28, away_team_id: 29 },
      {
        teams: [
          {
            id: 28,
            nba_team_id: 18,
            code: "NY",
            full_name: "New York Knicks",
            short_name: "Knicks",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/ny.png",
          },
          {
            id: 29,
            nba_team_id: 24,
            code: "SA",
            full_name: "San Antonio Spurs",
            short_name: "Spurs",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/sa.png",
          },
        ],
      }
    );
    assert.equal(hydrated.home_team.logo_url, "https://a.espncdn.com/i/teamlogos/nba/500/ny.png");
    assert.equal(hydrated.away_team.logo_url, "https://a.espncdn.com/i/teamlogos/nba/500/sa.png");
    assert.equal(hydrated.home_team.short_name, "Knicks");
    assert.equal(hydrated.away_team.short_name, "Spurs");
    assert.equal(hydrated.home_team.full_name, "New York Knicks");
    assert.equal(hydrated.away_team.full_name, "San Antonio Spurs");
    assert.equal(hydrated.home_team.code, "NY");
    assert.equal(hydrated.away_team.code, "SA");
  });

  it("merges full_name and logo_url from snapshot.teams when the match team only has a code", () => {
    const hydrated = hydrateMatchTeams(
      {
        home_team_id: 28,
        away_team_id: 29,
        home_team: { code: "NY" },
        away_team: { code: "SA" },
      },
      {
        teams: [
          {
            id: 28,
            nba_team_id: 18,
            code: "NY",
            full_name: "New York Knicks",
            short_name: "Knicks",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/ny.png",
          },
          {
            id: 29,
            nba_team_id: 24,
            code: "SA",
            full_name: "San Antonio Spurs",
            short_name: "Spurs",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/sa.png",
          },
        ],
      }
    );
    assert.equal(hydrated.home_team.code, "NY");
    assert.equal(hydrated.away_team.code, "SA");
    assert.equal(hydrated.home_team.full_name, "New York Knicks");
    assert.equal(hydrated.away_team.full_name, "San Antonio Spurs");
    assert.equal(hydrated.home_team.logo_url, "https://a.espncdn.com/i/teamlogos/nba/500/ny.png");
    assert.equal(hydrated.away_team.logo_url, "https://a.espncdn.com/i/teamlogos/nba/500/sa.png");
    assert.equal(hydrated.home_team.short_name, "Knicks");
    assert.equal(hydrated.away_team.short_name, "Spurs");
  });

  it("does not merge name or logo when the source code disagrees with the team found by team_id", () => {
    const hydrated = hydrateMatchTeams(
      {
        home_team_id: 28,
        away_team_id: 29,
        home_team: { code: "NY" },
        away_team: { code: "SA" },
      },
      {
        teams: [
          {
            id: 28,
            nba_team_id: 18,
            code: "BOS",
            full_name: "Boston Celtics",
            short_name: "Celtics",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/bos.png",
          },
          {
            id: 29,
            nba_team_id: 24,
            code: "SA",
            full_name: "San Antonio Spurs",
            short_name: "Spurs",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/sa.png",
          },
        ],
      }
    );
    assert.equal(hydrated.home_team.code, "NY");
    assert.equal(hydrated.home_team.full_name, undefined);
    assert.equal(hydrated.home_team.logo_url, undefined);
    assert.equal(hydrated.away_team.code, "SA");
    assert.equal(hydrated.away_team.full_name, "San Antonio Spurs");
  });
});

describe("isCanonicalMatchParam", () => {
  it("returns true only when the param equals the canonical slug", () => {
    assert.equal(isCanonicalMatchParam("2026-12-26-sa-at-ny-475", sampleMatch, 475), true);
    assert.equal(isCanonicalMatchParam("475", sampleMatch, 475), false);
    assert.equal(isCanonicalMatchParam("2026-12-26-SA-at-NY-475", sampleMatch, 475), false);
  });
});

describe("isConsistentMatchForSitemap", () => {
  it("accepts a valid finished match whose outcomes match locked lines", () => {
    // home 120, away 110, home line -5.5 => home covers; total 230 > 220.5
    assert.equal(isConsistentMatchForSitemap(finishedPick(), { matches: [], teams: [], picks: [] }), true);
  });

  it("accepts a valid scheduled match with unsettled outcomes", () => {
    assert.equal(isConsistentMatchForSitemap(scheduledPick(), { matches: [], teams: [], picks: [] }), true);
  });

  it("does not treat UNFINISHED status as finished", () => {
    const pick = scheduledPick({
      matches: {
        status: "UNFINISHED",
        home_score: 0,
        away_score: 0,
      },
    });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), true);
  });

  it("uses locked line_info over a moved vegas_spread", () => {
    const pick = finishedPick({
      line_info: "-5.5",
      spread_outcome: "WIN",
      matches: { vegas_spread: -12.5 },
    });
    // margin 10 + locked -5.5 = WIN; moved -12.5 would be LOSS
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), true);

    const mismatchedIfLockedIgnored = finishedPick({
      line_info: "-5.5",
      spread_outcome: "LOSS",
      matches: { vegas_spread: -12.5 },
    });
    assert.equal(
      isConsistentMatchForSitemap(mismatchedIfLockedIgnored, { matches: [], teams: [], picks: [] }),
      false
    );
  });

  it("rejects a bad date", () => {
    const pick = finishedPick({ matches: { date: "2026-02-30" } });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects 2019-12-31 because match date years must be 2020-2035", () => {
    const pick = finishedPick({ matches: { date: "2019-12-31" } });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects identical home and away team codes", () => {
    const pick = finishedPick({
      matches: { away_team: { code: "NY", full_name: "New York Knicks" } },
    });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects invalid team codes and same-team different-case codes", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_team: { code: "N", full_name: "New York Knicks" } } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { away_team: { code: "NY!", full_name: "San Antonio Spurs" } } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({
          matches: {
            home_team: { code: "BOS", full_name: "Boston Celtics" },
            away_team: { code: "bos", full_name: "Boston Celtics" },
          },
        }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects a match missing a non-empty trimmed team full_name", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_team: { code: "NY" } } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { away_team: { code: "SA", full_name: "   " } } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        scheduledPick({ matches: { home_team: { code: "NY", full_name: "" } } }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects a finished tie", () => {
    const pick = finishedPick({ matches: { home_score: 110, away_score: 110 } });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects finished matches with boolean or fractional scores", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_score: true, away_score: 110 } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_score: 120, away_score: false } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_score: 120.5, away_score: 110 } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_score: 120, away_score: 110.5 } }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects an unsettled match that already has a WIN/LOSS/PUSH outcome", () => {
    const pick = scheduledPick({ spread_outcome: "WIN" });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects a spread outcome that disagrees with the locked line", () => {
    const pick = finishedPick({ spread_outcome: "LOSS" });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects a total outcome that disagrees with the locked line", () => {
    const pick = finishedPick({ total_outcome: "LOSS" });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects lowercase ou_pick even when an uppercased value would match the total outcome", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    // home 120 + away 110 = 230 > 220.5, so OVER would be WIN if "over" were accepted
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ ou_pick: "over", total_outcome: "WIN" }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_pick: "under", total_outcome: "LOSS" }),
        emptySnapshot
      ),
      false
    );
  });

  it("treats total 220 vs line 220.01 as PUSH using the same 1-decimal rounding as pickModelLabels", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    // 111 + 109 = 220; Math.round((220 - 220.01) * 10) / 10 === 0, so PUSH
    // Unrounded comparison would grade OVER as LOSS and UNDER as WIN
    const scores = { home_score: 111, away_score: 109, vegas_total: 220.01 };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({
          ou_pick: "OVER",
          ou_line: 220.01,
          total_outcome: "PUSH",
          spread_outcome: "LOSS",
          matches: scores,
        }),
        emptySnapshot
      ),
      true
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({
          ou_pick: "OVER",
          ou_line: 220.01,
          total_outcome: "LOSS",
          spread_outcome: "LOSS",
          matches: scores,
        }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({
          ou_pick: "UNDER",
          ou_line: 220.01,
          total_outcome: "PUSH",
          spread_outcome: "LOSS",
          matches: scores,
        }),
        emptySnapshot
      ),
      true
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({
          ou_pick: "UNDER",
          ou_line: 220.01,
          total_outcome: "WIN",
          spread_outcome: "LOSS",
          matches: scores,
        }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects a match whose team code disagrees with snapshot.teams for the same team_id", () => {
    const pick = finishedPick();
    const snapshot = {
      teams: [
        { id: 28, code: "BOS", full_name: "Boston Celtics" },
        { id: 29, code: "SA", full_name: "San Antonio Spurs" },
      ],
      matches: [],
      picks: [pick],
    };
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), false);

    const awayMismatch = {
      ...snapshot,
      teams: [
        { id: 28, code: "NY", full_name: "New York Knicks" },
        { id: 29, code: "MIA", full_name: "Miami Heat" },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, awayMismatch), false);

    const agreeing = {
      ...snapshot,
      teams: [
        { id: 28, code: " ny ", full_name: "New York Knicks" },
        { id: 29, code: "sa", full_name: "San Antonio Spurs" },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, agreeing), true);
  });

  it("resolves team codes from snapshot.teams when only ids are present", () => {
    const pick = finishedPick({
      matches: {
        home_team: undefined,
        away_team: undefined,
        home_team_id: 28,
        away_team_id: 29,
      },
    });
    const snapshot = {
      teams: [
        { id: 28, code: "NY", full_name: "New York Knicks" },
        { id: 29, code: "SA", full_name: "San Antonio Spurs" },
      ],
      matches: [],
      picks: [],
    };
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), true);
  });

  it("does not mutate the pick or snapshot", () => {
    const pick = finishedPick({ spread_outcome: "LOSS" });
    const snapshot = { teams: [], matches: [], picks: [pick] };
    const beforePick = structuredClone(pick);
    const beforeSnapshot = structuredClone(snapshot);
    isConsistentMatchForSitemap(pick, snapshot);
    assert.deepEqual(pick, beforePick);
    assert.deepEqual(snapshot, beforeSnapshot);
  });

  it("grades spread using recommendedIsHome team-code priority over team ids", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    // home 120, away 110, home line -5.5 => home covers (WIN for home, LOSS for away)
    const codeBasedAwayPick = finishedPick({
      recommended_team: { code: "SA" },
      recommended_team_id: 28,
      spread_outcome: "LOSS",
    });
    assert.equal(isConsistentMatchForSitemap(codeBasedAwayPick, emptySnapshot), true);

    const idOnlyWouldExpectHomeWin = finishedPick({
      recommended_team: { code: "SA" },
      recommended_team_id: 28,
      spread_outcome: "WIN",
    });
    assert.equal(isConsistentMatchForSitemap(idOnlyWouldExpectHomeWin, emptySnapshot), false);
  });

  it("rejects a settled spread outcome when scores, team id, or locked line are missing", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_score: null, away_score: 110 } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ recommended_team_id: null }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ recommended_team_id: 99 }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: null, matches: { vegas_spread: null } }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects a settled total outcome when scores, ou_pick, or locked line are missing", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ matches: { home_score: 120, away_score: null } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ ou_pick: null }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ ou_pick: "PUSH" }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_line: null, matches: { vegas_total: null } }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects unknown spread or total outcomes immediately", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ spread_outcome: "VOID" }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ total_outcome: "CANCELLED" }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(scheduledPick({ spread_outcome: "WEIRD" }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(scheduledPick({ total_outcome: "TIE" }), emptySnapshot),
      false
    );
  });

  it("accepts unsettled PENDING or blank outcomes on unfinished matches", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        scheduledPick({ spread_outcome: "PENDING", total_outcome: "PENDING" }),
        emptySnapshot
      ),
      true
    );
    assert.equal(
      isConsistentMatchForSitemap(
        scheduledPick({ spread_outcome: "  ", total_outcome: "" }),
        emptySnapshot
      ),
      true
    );
  });

  it("rejects an invalid locked spread line instead of falling back to vegas_spread", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: "not-a-number", matches: { vegas_spread: -5.5 } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: "NaN", matches: { vegas_spread: -5.5 } }),
        emptySnapshot
      ),
      false
    );
  });

  it("falls back to vegas_spread only when line_info is null or undefined", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: null, matches: { vegas_spread: -5.5 } }),
        emptySnapshot
      ),
      true
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: undefined, matches: { vegas_spread: -5.5 } }),
        emptySnapshot
      ),
      true
    );
  });

  it("does not fall back from a blank line_info to vegas_spread", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: "", matches: { vegas_spread: -5.5 } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ line_info: "  ", matches: { vegas_spread: -5.5 } }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects an invalid locked total line instead of falling back to vegas_total", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_line: "not-a-number", matches: { vegas_total: 220.5 } }),
        emptySnapshot
      ),
      false
    );
  });

  it("falls back to vegas_total only when ou_line is null or undefined", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_line: null, matches: { vegas_total: 220.5 } }),
        emptySnapshot
      ),
      true
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_line: undefined, matches: { vegas_total: 220.5 } }),
        emptySnapshot
      ),
      true
    );
  });

  it("does not fall back from a blank ou_line to vegas_total", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_line: "", matches: { vegas_total: 220.5 } }),
        emptySnapshot
      ),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(
        finishedPick({ ou_line: "  ", matches: { vegas_total: 220.5 } }),
        emptySnapshot
      ),
      false
    );
  });

  it("rejects a settled spread when the pick is a historical missing spread", () => {
    const pick = finishedPick({
      line_info: "0.0",
      analysis_facts: { probability: { win_market: null } },
      matches: { vegas_spread: -5.5 },
    });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects a settled total when the total is the default 225 placeholder", () => {
    const flagged = finishedPick({
      ou_line: 225,
      analysis_facts: { projection: { total_is_default: true } },
      matches: { vegas_total: 220.5, home_score: 120, away_score: 110 },
    });
    assert.equal(isConsistentMatchForSitemap(flagged, { matches: [], teams: [], picks: [] }), false);

    const inferred = finishedPick({
      ou_line: 225,
      matches: { vegas_total: 225, home_score: 120, away_score: 110 },
    });
    assert.equal(isConsistentMatchForSitemap(inferred, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects a pick whose nested match id disagrees with match_id", () => {
    const pick = finishedPick({ matches: { id: 999 } });
    assert.equal(isConsistentMatchForSitemap(pick, { matches: [], teams: [], picks: [] }), false);
  });

  it("rejects snapshot and nested match fields that contradict each other", () => {
    const pick = finishedPick();
    const snapshot = {
      teams: [],
      picks: [pick],
      matches: [
        {
          id: 475,
          date: "2026-12-25",
          home_team_id: 28,
          away_team_id: 29,
          status: "STATUS_FINISHED",
          home_score: 120,
          away_score: 110,
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), false);

    const scoreMismatch = {
      ...snapshot,
      matches: [{ ...snapshot.matches[0], date: "2026-12-26", home_score: 99 }],
    };
    assert.equal(isConsistentMatchForSitemap(pick, scoreMismatch), false);

    const agreeing = {
      ...snapshot,
      matches: [
        {
          id: 475,
          date: "2026-12-26",
          home_team_id: 28,
          away_team_id: 29,
          status: "STATUS_FINISHED",
          home_score: 120,
          away_score: 110,
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, agreeing), true);
  });

  it("rejects snapshot and nested match start_time that contradict each other", () => {
    const pick = finishedPick({
      matches: { start_time: "2026-12-26T00:30:00Z" },
    });
    const snapshot = {
      teams: [],
      picks: [pick],
      matches: [
        {
          id: 475,
          date: "2026-12-26",
          start_time: "2026-12-26T01:30:00Z",
          home_team_id: 28,
          away_team_id: 29,
          status: "STATUS_FINISHED",
          home_score: 120,
          away_score: 110,
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), false);

    const agreeing = {
      ...snapshot,
      matches: [{ ...snapshot.matches[0], start_time: "2026-12-26T00:30:00Z" }],
    };
    assert.equal(isConsistentMatchForSitemap(pick, agreeing), true);
  });

  it("rejects nested vs snapshot team codes that disagree after trim and case-folding", () => {
    const pick = finishedPick();
    const snapshot = {
      teams: [],
      picks: [pick],
      matches: [
        {
          id: 475,
          date: "2026-12-26",
          home_team_id: 28,
          away_team_id: 29,
          status: "STATUS_FINISHED",
          home_score: 120,
          away_score: 110,
          home_team: { code: "BOS", full_name: "Boston Celtics" },
          away_team: { code: "SA", full_name: "San Antonio Spurs" },
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), false);

    const awayMismatch = {
      ...snapshot,
      matches: [
        {
          ...snapshot.matches[0],
          home_team: { code: "NY", full_name: "New York Knicks" },
          away_team: { code: "MIA", full_name: "Miami Heat" },
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, awayMismatch), false);

    const agreeingCase = {
      ...snapshot,
      matches: [
        {
          ...snapshot.matches[0],
          home_team: { code: " ny ", full_name: "New York Knicks" },
          away_team: { code: "sa", full_name: "San Antonio Spurs" },
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, agreeingCase), true);
  });

  it("merges full_name and logo_url from snapshot.matches teams when pick.matches only has a partial nested team", () => {
    const pick = finishedPick({
      matches: {
        home_team: { code: "NY" },
        away_team: { code: "SA" },
      },
    });
    const snapshot = {
      teams: [],
      picks: [pick],
      matches: [
        {
          id: 475,
          date: "2026-12-26",
          home_team_id: 28,
          away_team_id: 29,
          status: "STATUS_FINISHED",
          home_score: 120,
          away_score: 110,
          vegas_spread: -5.5,
          vegas_total: 220.5,
          home_team: {
            code: "NY",
            full_name: "New York Knicks",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/ny.png",
          },
          away_team: {
            code: "SA",
            full_name: "San Antonio Spurs",
            logo_url: "https://a.espncdn.com/i/teamlogos/nba/500/sa.png",
          },
        },
      ],
    };
    const resolved = resolveMatchForPick(pick, snapshot);
    assert.equal(resolved.home_team.code, "NY");
    assert.equal(resolved.away_team.code, "SA");
    assert.equal(resolved.home_team.full_name, "New York Knicks");
    assert.equal(resolved.away_team.full_name, "San Antonio Spurs");
    assert.equal(resolved.home_team.logo_url, "https://a.espncdn.com/i/teamlogos/nba/500/ny.png");
    assert.equal(resolved.away_team.logo_url, "https://a.espncdn.com/i/teamlogos/nba/500/sa.png");
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), true);
  });

  it("rejects non-finite locked spread and total lines including Infinity and -Infinity", () => {
    const emptySnapshot = { matches: [], teams: [], picks: [] };
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ line_info: Infinity }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ line_info: -Infinity }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ ou_line: Infinity }), emptySnapshot),
      false
    );
    assert.equal(
      isConsistentMatchForSitemap(finishedPick({ ou_line: -Infinity }), emptySnapshot),
      false
    );
  });

  it("treats a partial pick.matches as consistent when snapshot.matches supplies the missing fields", () => {
    const pick = finishedPick({
      matches: {
        date: "2026-12-26",
        start_time: "2026-12-26T00:30:00Z",
        home_team: undefined,
        away_team: undefined,
        home_team_id: undefined,
        away_team_id: undefined,
        status: undefined,
        home_score: undefined,
        away_score: undefined,
        vegas_spread: undefined,
        vegas_total: undefined,
      },
    });
    const snapshot = {
      teams: [
        { id: 28, code: "NY", full_name: "New York Knicks" },
        { id: 29, code: "SA", full_name: "San Antonio Spurs" },
      ],
      picks: [pick],
      matches: [
        {
          id: 475,
          date: "2026-12-26",
          start_time: "2026-12-26T00:30:00Z",
          home_team_id: 28,
          away_team_id: 29,
          status: "STATUS_FINISHED",
          home_score: 120,
          away_score: 110,
          vegas_spread: -5.5,
          vegas_total: 220.5,
          home_team: { code: "NY", full_name: "New York Knicks" },
          away_team: { code: "SA", full_name: "San Antonio Spurs" },
        },
      ],
    };
    assert.equal(isConsistentMatchForSitemap(pick, snapshot), true);
  });

  it("keeps public snapshot historical picks that have real locked lines", () => {
    const snapshotPath = join(dirname(fileURLToPath(import.meta.url)), "../data/public-snapshot.json");
    const snapshot = JSON.parse(readFileSync(snapshotPath, "utf8"));
    const picks = Array.isArray(snapshot.picks) ? snapshot.picks : [];
    const passed = picks.filter((pick) => isConsistentMatchForSitemap(pick, snapshot));
    const failed = picks.filter((pick) => !isConsistentMatchForSitemap(pick, snapshot));
    assert.ok(picks.length > 0);
    assert.equal(
      failed.length,
      0,
      `unexpected sitemap rejects: ${failed.map((pick) => pick.match_id).join(",")}`
    );
    assert.equal(passed.length, picks.length);
  });
});

describe("resolveMatchForPick", () => {
  it("merges snapshot.matches defaults underneath a partial pick.matches", () => {
    const pick = {
      match_id: 475,
      matches: {
        date: "2026-12-26",
        start_time: "2026-12-26T00:30:00Z",
        home_score: null,
        vegas_spread: "",
      },
    };
    const snapshotMatch = {
      id: 475,
      date: "2026-12-25",
      start_time: "2026-12-25T00:30:00Z",
      status: "STATUS_FINISHED",
      home_team: { code: "NY", full_name: "New York Knicks" },
      away_team: { code: "SA", full_name: "San Antonio Spurs" },
      home_team_id: 28,
      away_team_id: 29,
      home_score: 120,
      away_score: 110,
      vegas_spread: -5.5,
      vegas_total: 220.5,
    };
    const beforePick = structuredClone(pick);
    const beforeSnapshot = structuredClone(snapshotMatch);

    const resolved = resolveMatchForPick(pick, { matches: [snapshotMatch] });

    assert.equal(resolved.date, "2026-12-26");
    assert.equal(resolved.start_time, "2026-12-26T00:30:00Z");
    assert.equal(resolved.status, "STATUS_FINISHED");
    assert.equal(resolved.home_team.code, "NY");
    assert.equal(resolved.away_team.code, "SA");
    assert.equal(resolved.home_team_id, 28);
    assert.equal(resolved.away_team_id, 29);
    assert.equal(resolved.home_score, 120);
    assert.equal(resolved.away_score, 110);
    assert.equal(resolved.vegas_spread, -5.5);
    assert.equal(resolved.vegas_total, 220.5);
    assert.deepEqual(pick, beforePick);
    assert.deepEqual(snapshotMatch, beforeSnapshot);
  });

  it("keeps non-empty pick.matches values over snapshot.matches defaults", () => {
    const pick = {
      match_id: 475,
      matches: {
        date: "2026-12-26",
        home_score: 121,
        home_team: { code: "NY", full_name: "New York Knicks" },
      },
    };
    const resolved = resolveMatchForPick(pick, {
      matches: [
        {
          id: 475,
          date: "2026-12-25",
          home_score: 120,
          away_score: 110,
          home_team: { code: "BOS", full_name: "Boston Celtics" },
          away_team: { code: "SA", full_name: "San Antonio Spurs" },
        },
      ],
    });
    assert.equal(resolved.date, "2026-12-26");
    assert.equal(resolved.home_score, 121);
    assert.equal(resolved.away_score, 110);
    assert.equal(resolved.home_team.code, "NY");
    assert.equal(resolved.away_team.code, "SA");
  });

  it("does not fill missing nested team fields from a snapshot team with a different code", () => {
    const pick = {
      match_id: 475,
      matches: {
        home_team: { code: "NY" },
        away_team: { code: " SA " },
      },
    };
    const resolved = resolveMatchForPick(pick, {
      matches: [
        {
          id: 475,
          home_team: { code: "BOS", full_name: "Boston Celtics", logo_url: "https://example.test/bos.png" },
          away_team: { code: "sa", full_name: "San Antonio Spurs", logo_url: "https://example.test/sa.png" },
        },
      ],
    });
    assert.equal(resolved.home_team.code, "NY");
    assert.equal(resolved.home_team.full_name, undefined);
    assert.equal(resolved.home_team.logo_url, undefined);
    assert.equal(resolved.away_team.code, " SA ");
    assert.equal(resolved.away_team.full_name, "San Antonio Spurs");
    assert.equal(resolved.away_team.logo_url, "https://example.test/sa.png");
  });
});

describe("decodeMatchPathParam", () => {
  const canonicalSlug = "2026-12-26-sa-at-ny-475";

  it("decodes percent-encoded numeric ids so they can be parsed", () => {
    const rawParam = "%34%37%35";
    const decodedParam = decodeMatchPathParam(rawParam);
    assert.equal(decodedParam, "475");
    assert.equal(parseMatchIdFromParam(decodedParam), 475);
    assert.equal(parseMatchIdFromParam(rawParam), null);
    assert.notEqual(rawParam, canonicalSlug);
  });

  it("returns null when percent-decoding throws", () => {
    assert.equal(decodeMatchPathParam("%"), null);
    assert.equal(decodeMatchPathParam("%E0%A4%A"), null);
  });

  it("treats encoded canonical slugs as non-canonical raw params", () => {
    const rawParam = "%32%30%32%36-12-26-sa-at-ny-475";
    assert.equal(decodeMatchPathParam(rawParam), canonicalSlug);
    assert.notEqual(rawParam, canonicalSlug);
    assert.equal(isCanonicalMatchParam(rawParam, sampleMatch, 475), false);
  });
});
