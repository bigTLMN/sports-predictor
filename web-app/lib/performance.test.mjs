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

const { calculatePerformance } = await import("./performance.ts");
const { resolveDisplayedOutcomes } = await import("./pickModelLabels.ts");

function publishedPick(overrides = {}) {
  const { matches: matchOverrides, ...pickOverrides } = overrides;
  return {
    recommended_team: { code: "LAL" },
    recommended_team_id: 10,
    line_info: "-5.5",
    ou_pick: "OVER",
    ou_line: 220.5,
    matches: {
      date: "2026-10-20",
      status: "STATUS_SCHEDULED",
      home_team_id: 10,
      away_team_id: 20,
      home_team: { code: "LAL" },
      away_team: { code: "BOS" },
      ...(matchOverrides || {}),
    },
    ...pickOverrides,
  };
}

function emptyLeg() {
  return { wins: 0, losses: 0, pushes: 0, decided: 0, settled: 0, winRate: null };
}

function assertFiniteStats(result) {
  const walk = (leg) => {
    for (const key of ["wins", "losses", "pushes", "decided", "settled"]) {
      assert.equal(Number.isFinite(leg[key]), true);
      assert.equal(Number.isNaN(leg[key]), false);
    }
    if (leg.winRate !== null) {
      assert.equal(Number.isFinite(leg.winRate), true);
      assert.equal(Number.isNaN(leg.winRate), false);
    }
  };
  walk(result.spread);
  walk(result.total);
}

describe("calculatePerformance", () => {
  it("returns empty stats for an empty array without throwing", () => {
    const result = calculatePerformance([]);
    assert.deepEqual(result.spread, emptyLeg());
    assert.deepEqual(result.total, emptyLeg());
    assert.equal(result.dateRange.start, null);
    assert.equal(result.dateRange.end, null);
    assert.deepEqual(result.byMonth, []);
    assert.equal(result.byModelVersion, null);
    assertFiniteStats(result);
  });

  it("returns empty stats when picks is not an array or is undefined", () => {
    for (const input of [undefined, null, {}, "picks", 12]) {
      const result = calculatePerformance(input);
      assert.deepEqual(result.spread, emptyLeg());
      assert.deepEqual(result.total, emptyLeg());
      assert.equal(result.byModelVersion, null);
      assertFiniteStats(result);
    }
  });

  it("ignores picks with missing result fields", () => {
    const result = calculatePerformance([
      publishedPick({ spread_outcome: null, total_outcome: null }),
      publishedPick({}),
    ]);
    assert.deepEqual(result.spread, emptyLeg());
    assert.deepEqual(result.total, emptyLeg());
    assertFiniteStats(result);
  });

  it("does not throw when matches is missing", () => {
    const result = calculatePerformance([
      {
        recommended_team: { code: "LAL" },
        recommended_team_id: 10,
        line_info: "-5.5",
        ou_pick: "OVER",
        ou_line: 220.5,
        spread_outcome: "WIN",
        total_outcome: "LOSS",
      },
    ]);
    assert.equal(result.spread.wins, 1);
    assert.equal(result.total.losses, 1);
    assert.equal(result.dateRange.start, null);
    assert.equal(result.dateRange.end, null);
    assert.deepEqual(result.byMonth, []);
    assertFiniteStats(result);
  });

  it("does not fill missing nested matches from snapshot or regroup by month", () => {
    const pick = {
      match_id: 101,
      recommended_team: { code: "LAL" },
      recommended_team_id: 10,
      line_info: "-5.5",
      ou_pick: "OVER",
      ou_line: 220.5,
      spread_outcome: "WIN",
      total_outcome: "LOSS",
    };
    const snapshot = {
      matches: [
        {
          id: 101,
          date: "2026-10-20",
          status: "STATUS_FINAL",
          home_score: 100,
          away_score: 110,
          home_team_id: 10,
          away_team_id: 20,
          home_team: { code: "LAL" },
          away_team: { code: "BOS" },
          vegas_spread: -5.5,
          vegas_total: 220.5,
        },
      ],
    };
    const displayed = resolveDisplayedOutcomes(pick);
    const result = calculatePerformance([pick], snapshot);
    assert.equal(displayed.spreadOutcome, "WIN");
    assert.equal(displayed.totalOutcome, "LOSS");
    assert.equal(result.spread.wins, displayed.spreadOutcome === "WIN" ? 1 : 0);
    assert.equal(result.spread.losses, displayed.spreadOutcome === "LOSS" ? 1 : 0);
    assert.equal(result.total.wins, displayed.totalOutcome === "WIN" ? 1 : 0);
    assert.equal(result.total.losses, displayed.totalOutcome === "LOSS" ? 1 : 0);
    assert.equal(result.dateRange.start, null);
    assert.equal(result.dateRange.end, null);
    assert.deepEqual(result.byMonth, []);
    assertFiniteStats(result);
  });

  it("ignores a pick when resolveDisplayedOutcomes throws", () => {
    const throwingPick = {
      recommended_team: { code: "LAL" },
      recommended_team_id: 10,
      line_info: "-5.5",
      ou_pick: "OVER",
      ou_line: 220.5,
      spread_outcome: "WIN",
      total_outcome: "WIN",
      get matches() {
        throw new Error("malformed nested matches");
      },
    };
    assert.throws(() => resolveDisplayedOutcomes(throwingPick));
    const thrownOnly = calculatePerformance([throwingPick]);
    assert.deepEqual(thrownOnly.spread, emptyLeg());
    assert.deepEqual(thrownOnly.total, emptyLeg());
    assert.equal(thrownOnly.dateRange.start, null);
    assert.deepEqual(thrownOnly.byMonth, []);
    assert.equal(thrownOnly.byModelVersion, null);

    const result = calculatePerformance([
      throwingPick,
      publishedPick({ spread_outcome: "WIN", total_outcome: "LOSS" }),
    ]);
    assert.equal(result.spread.wins, 1);
    assert.equal(result.spread.settled, 1);
    assert.equal(result.total.losses, 1);
    assert.equal(result.total.settled, 1);
    assertFiniteStats(result);
  });

  it("counts spread-only WIN results and leaves total empty", () => {
    const result = calculatePerformance([
      publishedPick({ spread_outcome: "WIN", total_outcome: null }),
      publishedPick({
        spread_outcome: "WIN",
        total_outcome: null,
        matches: { date: "2026-10-21" },
      }),
    ]);
    assert.equal(result.spread.wins, 2);
    assert.equal(result.spread.losses, 0);
    assert.equal(result.spread.decided, 2);
    assert.equal(result.spread.winRate, 1);
    assert.deepEqual(result.total, emptyLeg());
  });

  it("counts LOSS-only results", () => {
    const result = calculatePerformance([
      publishedPick({ spread_outcome: "LOSS", total_outcome: "LOSS" }),
    ]);
    assert.equal(result.spread.wins, 0);
    assert.equal(result.spread.losses, 1);
    assert.equal(result.spread.winRate, 0);
    assert.equal(result.total.losses, 1);
    assert.equal(result.total.winRate, 0);
  });

  it("excludes PUSH from the win-rate denominator", () => {
    const result = calculatePerformance([
      publishedPick({ spread_outcome: "WIN", total_outcome: "PUSH" }),
      publishedPick({
        spread_outcome: "PUSH",
        total_outcome: "LOSS",
        matches: { date: "2026-10-22" },
      }),
    ]);
    assert.equal(result.spread.wins, 1);
    assert.equal(result.spread.losses, 0);
    assert.equal(result.spread.pushes, 1);
    assert.equal(result.spread.decided, 1);
    assert.equal(result.spread.settled, 2);
    assert.equal(result.spread.winRate, 1);
    assert.equal(result.total.wins, 0);
    assert.equal(result.total.losses, 1);
    assert.equal(result.total.pushes, 1);
    assert.equal(result.total.decided, 1);
    assert.equal(result.total.winRate, 0);
  });

  it("counts a single-market settlement independently", () => {
    const result = calculatePerformance([
      publishedPick({ spread_outcome: "WIN", total_outcome: null }),
    ]);
    assert.equal(result.spread.wins, 1);
    assert.equal(result.spread.settled, 1);
    assert.deepEqual(result.total, emptyLeg());
    assert.equal(result.dateRange.start, "2026-10-20");
    assert.equal(result.dateRange.end, "2026-10-20");
  });

  it("groups by YYYY-MM from matches.date and sorts months ascending", () => {
    const result = calculatePerformance([
      publishedPick({
        spread_outcome: "WIN",
        total_outcome: "WIN",
        matches: { date: "2026-11-02" },
      }),
      publishedPick({
        spread_outcome: "LOSS",
        total_outcome: "LOSS",
        matches: { date: "2026-10-20" },
      }),
      publishedPick({
        spread_outcome: "WIN",
        total_outcome: "PUSH",
        matches: { date: "2026-11-15T00:00:00Z" },
      }),
    ]);
    assert.deepEqual(
      result.byMonth.map((row) => row.month),
      ["2026-10", "2026-11"]
    );
    assert.equal(result.byMonth[0].spread.losses, 1);
    assert.equal(result.byMonth[1].spread.wins, 2);
    assert.equal(result.byMonth[1].total.pushes, 1);
    assert.equal(result.dateRange.start, "2026-10-20");
    assert.equal(result.dateRange.end, "2026-11-15");
  });

  it("sets byModelVersion to null when no version field has a value", () => {
    const result = calculatePerformance([
      publishedPick({ spread_outcome: "WIN", total_outcome: "WIN" }),
      publishedPick({
        spread_outcome: "LOSS",
        total_outcome: "LOSS",
        pick_model_version: "",
        model_version: null,
        matches: { date: "2026-10-21" },
      }),
    ]);
    assert.equal(result.byModelVersion, null);
  });

  it("groups by model version when pick_model_version or model_version has a value", () => {
    const result = calculatePerformance([
      publishedPick({
        spread_outcome: "WIN",
        total_outcome: "LOSS",
        pick_model_version: "v2",
      }),
      publishedPick({
        spread_outcome: "LOSS",
        total_outcome: "WIN",
        model_version: "v1",
        matches: { date: "2026-10-21" },
      }),
      publishedPick({
        spread_outcome: "WIN",
        total_outcome: "WIN",
        pick_model_version: "v2",
        matches: { date: "2026-10-22" },
      }),
    ]);
    assert.ok(Array.isArray(result.byModelVersion));
    assert.deepEqual(
      result.byModelVersion.map((row) => row.version),
      ["v1", "v2"]
    );
    const v2 = result.byModelVersion.find((row) => row.version === "v2");
    assert.equal(v2.spread.wins, 2);
    assert.equal(v2.total.losses, 1);
    assert.equal(v2.total.wins, 1);
  });

  it("falls back to model_version when pick_model_version is blank", () => {
    const result = calculatePerformance([
      publishedPick({
        spread_outcome: "WIN",
        total_outcome: "LOSS",
        pick_model_version: "",
        model_version: "v1",
      }),
      publishedPick({
        spread_outcome: "LOSS",
        total_outcome: "WIN",
        pick_model_version: "   ",
        model_version: "v1",
        matches: { date: "2026-10-21" },
      }),
    ]);
    assert.ok(Array.isArray(result.byModelVersion));
    assert.deepEqual(
      result.byModelVersion.map((row) => row.version),
      ["v1"]
    );
    assert.equal(result.byModelVersion[0].spread.wins, 1);
    assert.equal(result.byModelVersion[0].spread.losses, 1);
    assert.equal(result.byModelVersion[0].spread.settled, 2);
    assert.equal(result.byModelVersion[0].total.wins, 1);
    assert.equal(result.byModelVersion[0].total.losses, 1);
    assert.equal(result.byModelVersion[0].total.settled, 2);
  });

  it("counts settled picks without match dates and leaves dateRange and byMonth empty", () => {
    const result = calculatePerformance([
      {
        recommended_team: { code: "LAL" },
        recommended_team_id: 10,
        line_info: "-5.5",
        ou_pick: "OVER",
        ou_line: 220.5,
        spread_outcome: "WIN",
        total_outcome: "LOSS",
        matches: { date: null },
      },
      publishedPick({
        spread_outcome: "LOSS",
        total_outcome: "WIN",
        matches: { date: "" },
      }),
    ]);
    assert.equal(result.spread.wins, 1);
    assert.equal(result.spread.losses, 1);
    assert.equal(result.spread.settled, 2);
    assert.equal(result.total.wins, 1);
    assert.equal(result.total.losses, 1);
    assert.equal(result.total.settled, 2);
    assert.equal(result.dateRange.start, null);
    assert.equal(result.dateRange.end, null);
    assert.deepEqual(result.byMonth, []);
    assertFiniteStats(result);
  });

  it("does not mutate the input picks", () => {
    const picks = [
      publishedPick({ spread_outcome: "WIN", total_outcome: "LOSS" }),
      publishedPick({
        spread_outcome: "PUSH",
        total_outcome: "WIN",
        matches: { date: "2026-11-01" },
      }),
    ];
    const before = structuredClone(picks);
    calculatePerformance(picks);
    assert.deepEqual(picks, before);
  });
});
