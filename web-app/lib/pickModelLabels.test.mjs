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

const {
  historicalMissingSpread,
  marketSpreadHomeLine,
  marketTotalLine,
  pickSpreadHomeLine,
  pickTotalLine,
  recommendedIsHome,
  resolveDisplayedOutcomes,
  resolveDisplayConfidence,
} = await import("./pickModelLabels.ts");

function finishedPick(overrides = {}) {
  const { matches: matchOverrides, ...pickOverrides } = overrides;
  return {
    recommended_team: { code: "LAL" },
    recommended_team_id: 10,
    line_info: "-5.5",
    ou_pick: "OVER",
    ou_line: 220.5,
    matches: {
      status: "STATUS_FINAL",
      home_score: 110,
      away_score: 100,
      home_team_id: 10,
      away_team_id: 20,
      home_team: { code: "LAL" },
      away_team: { code: "BOS" },
      vegas_spread: -5.5,
      vegas_total: 220.5,
      ...(matchOverrides || {}),
    },
    ...pickOverrides,
  };
}

describe("posted line parsing", () => {
  it("treats whitespace-only vegas_spread as a missing market line", () => {
    assert.equal(marketSpreadHomeLine({ vegas_spread: "   " }), null);
    assert.equal(marketSpreadHomeLine({ vegas_spread: "\t" }), null);
  });

  it("treats whitespace-only vegas_total as a missing market line", () => {
    assert.equal(marketTotalLine({ vegas_total: "   " }), null);
    assert.equal(marketTotalLine({ vegas_total: "\n" }), null);
  });

  it("treats whitespace-only line_info as a missing saved spread", () => {
    assert.equal(
      pickSpreadHomeLine({ vegas_spread: -3.5 }, { line_info: "   " }),
      null
    );
  });

  it("treats whitespace-only ou_line as a missing saved total", () => {
    assert.equal(
      pickTotalLine({ vegas_total: 221.5 }, { ou_line: "   " }),
      null
    );
  });

  it("falls back from a missing saved line to a real market line, but not whitespace", () => {
    assert.equal(
      pickSpreadHomeLine({ vegas_spread: "   " }, { line_info: null }),
      null
    );
    assert.equal(
      pickTotalLine({ vegas_total: "   " }, { ou_line: null }),
      null
    );
    assert.equal(
      pickSpreadHomeLine({ vegas_spread: "  -3.5  " }, { line_info: null }),
      -3.5
    );
  });

  it("keeps real numeric 0 / \"0\" / \"0.0\" as valid lines", () => {
    assert.equal(marketSpreadHomeLine({ vegas_spread: 0 }), 0);
    assert.equal(marketSpreadHomeLine({ vegas_spread: "0" }), 0);
    assert.equal(marketSpreadHomeLine({ vegas_spread: "0.0" }), 0);
    assert.equal(marketTotalLine({ vegas_total: "0" }), 0);
    assert.equal(pickSpreadHomeLine({ vegas_spread: -3.5 }, { line_info: "0" }), 0);
    assert.equal(pickTotalLine({ vegas_total: 221.5 }, { ou_line: "0.0" }), 0);
  });

  it("does not treat whitespace line_info as the historical missing-spread 0.0 placeholder", () => {
    assert.equal(
      historicalMissingSpread({
        line_info: "   ",
        analysis_facts: { probability: { win_market: null } },
      }),
      false
    );
    assert.equal(
      historicalMissingSpread({
        line_info: "0.0",
        analysis_facts: { probability: { win_market: null } },
      }),
      true
    );
  });
});

describe("resolveDisplayedOutcomes", () => {
  it("grades a normal home pick as a win when the home team covers", () => {
    const result = resolveDisplayedOutcomes(finishedPick());
    assert.equal(result.spreadOutcome, "WIN");
    assert.equal(result.totalOutcome, "LOSS");
  });

  it("grades a normal away pick as a loss when the home team covers", () => {
    const result = resolveDisplayedOutcomes(
      finishedPick({
        recommended_team: { code: "BOS" },
        recommended_team_id: 20,
      })
    );
    assert.equal(result.spreadOutcome, "LOSS");
  });

  it("uses recommended_team_id when the recommended_team object is missing", () => {
    const result = resolveDisplayedOutcomes(
      finishedPick({
        recommended_team: null,
        recommended_team_id: 10,
      })
    );
    assert.equal(result.spreadOutcome, "WIN");
  });

  it("returns a null spread outcome when the recommended side cannot be determined", () => {
    const result = resolveDisplayedOutcomes(
      finishedPick({
        recommended_team: null,
        recommended_team_id: 10,
        matches: {
          home_team_id: null,
          home_team: {},
        },
      })
    );
    assert.equal(result.spreadOutcome, null);
  });

  it("returns a null spread outcome when the recommended team code is neither home nor away", () => {
    const result = resolveDisplayedOutcomes(
      finishedPick({
        recommended_team: { code: "NYK" },
        recommended_team_id: 99,
      })
    );
    assert.equal(result.spreadOutcome, null);
  });

  it("returns a null spread outcome when the recommended team id is neither home nor away", () => {
    const result = resolveDisplayedOutcomes(
      finishedPick({
        recommended_team: null,
        recommended_team_id: 99,
      })
    );
    assert.equal(result.spreadOutcome, null);
  });
});

describe("recommendedIsHome", () => {
  const match = {
    home_team: { code: "LAL" },
    away_team: { code: "BOS" },
    home_team_id: 10,
    away_team_id: 20,
  };

  it("returns true for a normal home pick by code and by id", () => {
    assert.equal(
      recommendedIsHome({ recommended_team: { code: "LAL" }, recommended_team_id: 10 }, match),
      true
    );
    assert.equal(
      recommendedIsHome({ recommended_team: null, recommended_team_id: 10 }, match),
      true
    );
  });

  it("returns false for a normal away pick by code and by id", () => {
    assert.equal(
      recommendedIsHome({ recommended_team: { code: "BOS" }, recommended_team_id: 20 }, match),
      false
    );
    assert.equal(
      recommendedIsHome({ recommended_team: null, recommended_team_id: 20 }, match),
      false
    );
  });

  it("returns null when the recommended team code is neither home nor away", () => {
    assert.equal(
      recommendedIsHome({ recommended_team: { code: "NYK" }, recommended_team_id: 99 }, match),
      null
    );
  });

  it("returns null when the recommended team id is neither home nor away", () => {
    assert.equal(
      recommendedIsHome({ recommended_team: null, recommended_team_id: 99 }, match),
      null
    );
  });

  it("returns null when the away code is missing and the pick is not home", () => {
    assert.equal(
      recommendedIsHome(
        { recommended_team: { code: "BOS" }, recommended_team_id: 20 },
        { home_team: { code: "LAL" }, home_team_id: 10, away_team_id: 20 }
      ),
      null
    );
  });

  it("returns null when the away id is missing and the pick is not home", () => {
    assert.equal(
      recommendedIsHome(
        { recommended_team: null, recommended_team_id: 20 },
        { home_team_id: 10 }
      ),
      null
    );
  });

  it("returns false when the away side is confirmed", () => {
    assert.equal(
      recommendedIsHome(
        { recommended_team: { code: "BOS" }, recommended_team_id: 20 },
        match
      ),
      false
    );
    assert.equal(
      recommendedIsHome({ recommended_team: null, recommended_team_id: 20 }, match),
      false
    );
  });
});

describe("resolveDisplayConfidence", () => {
  it("returns confidence_score when a spread line is published", () => {
    assert.equal(
      resolveDisplayConfidence({ confidence_score: 72, ou_confidence: 61 }, true),
      72
    );
  });

  it("returns ou_confidence when there is no spread line", () => {
    assert.equal(
      resolveDisplayConfidence({ confidence_score: 72, ou_confidence: 61 }, false),
      61
    );
  });

  it("falls back to confidence_score when ou_confidence is null or undefined", () => {
    assert.equal(
      resolveDisplayConfidence({ confidence_score: 68, ou_confidence: null }, false),
      68
    );
    assert.equal(
      resolveDisplayConfidence({ confidence_score: 68 }, false),
      68
    );
  });

  it("preserves ou_confidence of 0 via nullish coalescing", () => {
    assert.equal(
      resolveDisplayConfidence({ confidence_score: 68, ou_confidence: 0 }, false),
      0
    );
  });

  it("returns null when both confidence values are missing", () => {
    assert.equal(
      resolveDisplayConfidence({ confidence_score: null, ou_confidence: null }, false),
      null
    );
    assert.equal(resolveDisplayConfidence({}, true), null);
  });
});
