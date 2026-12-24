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
  seasonStartDate,
  isProfileCurrentSeason,
  isProjectionEdgeConsistent,
  stripStatisticalProfile,
  guardAnalysisText,
} = await import("./analysisGuard.ts");

describe("analysisGuard", () => {
  it("uses 1 Oct of the season that contains the match date", () => {
    assert.equal(seasonStartDate("2026-12-25"), "2026-10-01");
    assert.equal(seasonStartDate("2026-06-13"), "2025-10-01");
    assert.equal(seasonStartDate("2027-01-05"), "2026-10-01");
  });

  it("rejects last-season profile_through and a league net far from zero", () => {
    const stale = {
      profile_through: "2026-06-13",
      rows: [{ key: "net", avg: -4.7, rec: 11.9, opp: 1.6 }],
    };
    assert.equal(isProfileCurrentSeason(stale, "2026-12-25"), false);
    const current = {
      profile_through: "2026-12-20",
      rows: [{ key: "net", avg: 0.1, rec: 2.0, opp: -1.0 }],
    };
    assert.equal(isProfileCurrentSeason(current, "2026-12-25"), true);
  });

  it("rejects profile_through on or after the match date", () => {
    const sameDay = {
      profile_through: "2026-12-25",
      rows: [{ key: "net", avg: 0.1, rec: 2.0, opp: -1.0 }],
    };
    assert.equal(isProfileCurrentSeason(sameDay, "2026-12-25"), false);
    const future = {
      profile_through: "2026-12-26",
      rows: [{ key: "net", avg: 0.1, rec: 2.0, opp: -1.0 }],
    };
    assert.equal(isProfileCurrentSeason(future, "2026-12-25"), false);
  });

  it("strips statistical profile sections when the window is stale", () => {
    const text = [
      "## 結論",
      "同口徑淨勝差 +0.1 分。",
      "## 數據體質",
      "有紀錄的比賽資料到 2026-06-13。",
      "## 賽程與休息",
      "NY 休一天。",
    ].join("\n");
    const stripped = stripStatisticalProfile(text);
    assert.equal(stripped.includes("## 數據體質"), false);
    assert.equal(stripped.includes("2026-06-13"), false);
    assert.equal(stripped.includes("## 賽程與休息"), true);
    const guarded = guardAnalysisText(text, {
      profile_through: "2026-06-13",
      rows: [{ key: "net", avg: -4.7 }],
    }, "2026-12-25");
    assert.equal(guarded.includes("## 數據體質"), false);
  });

  it("accepts a same-convention edge and rejects a mismatched one", () => {
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: -4.4, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.4,
      },
    }), true);
    assert.equal(isProjectionEdgeConsistent({
      projection: { model_margin: -4.4, market_margin: 4.5, edge: 0.1 },
    }), false);
  });

  it("rejects a 0.0 margin gap labeled as a 0.1 edge", () => {
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: -4.5, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.5,
      },
    }), false);
  });

  it("strips legacy mixed-sign conclusion copy even when the profile window is current", () => {
    const text = [
      "## 結論",
      "市場開 NY +4.5，等於預期輸 4.5 分、勝率 37%；模型估 NY -4.4（勝率 37%），與盤口差 0.1 分，有利於過盤。",
      "## 本季至今",
      "NY 戰績 16-15。",
    ].join("\n");
    const guarded = guardAnalysisText(text, {
      profile_through: "2026-12-20",
      rows: [{ key: "net", avg: 0.1 }],
      projection: {
        model_margin: -4.4, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.4,
      },
    }, "2026-12-25");
    assert.equal(guarded.includes("與盤口差"), false);
    assert.equal(guarded.includes("模型估"), false);
    assert.equal(guarded.includes("同口徑淨勝差"), true);
    assert.equal(guarded.includes("## 本季至今"), true);
  });

  it("strips English legacy mixed-sign conclusion copy", () => {
    const text = [
      "## The Call",
      "The market has NY at +4.5, which implies a 4.5-point loss and a 37% win probability. Our projection is -4.4 for NY (37% to win), a gap of 0.1 points in favour of the cover.",
      "## Season So Far",
      "NY is 16-15.",
    ].join("\n");
    const guarded = guardAnalysisText(text, {
      profile_through: "2026-12-20",
      rows: [{ key: "net", avg: 0.1 }],
      projection: {
        model_margin: -4.4, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.4,
      },
    }, "2026-12-25");
    assert.equal(guarded.includes("Our projection is"), false);
    assert.equal(guarded.includes("a gap of"), false);
    assert.equal(guarded.includes("same-convention margin edge"), true);
  });

  it("blocks contradictory conclusion numbers when projection edge does not match", () => {
    const text = [
      "## 結論",
      "市場開 NY +4.5（市場隱含淨勝 -4.5 分、勝率 37%）；模型預測 NY 淨勝 -4.4 分（換算盤口 +4.4、勝率 37%），同口徑淨勝差 +0.1 分（-4.4 − (-4.5)），有利於過盤。",
      "## 本季至今",
      "NY 戰績 16-15。",
    ].join("\n");
    const guarded = guardAnalysisText(text, {
      profile_through: "2026-12-20",
      rows: [{ key: "net", avg: 0.1 }],
      projection: {
        model_margin: -4.5, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.5,
      },
    }, "2026-12-25");
    assert.equal(guarded.includes("同口徑淨勝差 +0.1"), false);
    assert.equal(guarded.includes("模型預測 NY 淨勝 -4.4"), false);
    assert.equal(guarded.includes("## 本季至今"), true);
  });

  it("strips leftover cover-probability conversion after contradictory spread numbers", () => {
    const text = [
      "## 結論",
      "本場站 主場的 NY。",
      "市場開 NY +4.5（市場隱含淨勝 -4.5 分、勝率 37%）；模型預測 NY 淨勝 -4.4 分（換算盤口 +4.4、勝率 37%），同口徑淨勝差 +0.1 分（-4.4 − (-4.5)），有利於過盤。",
      "依本季 80 場實際結果量得的典型分差換算，0.1 分的優勢等於 51% 的過盤機率；一般 -110 賠率的損益兩平點是 52.4%。",
      "## 本季至今",
      "NY 戰績 16-15。",
    ].join("\n");
    const guarded = guardAnalysisText(text, {
      profile_through: "2026-12-20",
      rows: [{ key: "net", avg: 0.1 }],
      projection: {
        model_margin: -4.5, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.5,
      },
    }, "2026-12-25");
    assert.equal(guarded.includes("過盤機率"), false);
    assert.equal(guarded.includes("0.1 分的優勢等於"), false);
    assert.equal(guarded.includes("市場開 NY +4.5"), false);
    assert.equal(guarded.includes("盤口與模型淨勝差無法對齊"), true);
    assert.equal(guarded.includes("## 本季至今"), true);
  });

  it("strips leftover English cover-probability conversion after contradictory spread numbers", () => {
    const text = [
      "## The Call",
      "NY at home is the side.",
      "The market has NY at +4.5 (implied margin -4.5, 37% win probability). Our model projects a -4.4 margin for NY (equivalent line +4.4, 37% to win), a same-convention margin edge of +0.1 points (-4.4 - (-4.5)), in favour of the cover.",
      "Using the typical spread of results measured from 80 games this season, a 0.1-point edge is a 51% chance of covering; break-even at standard -110 pricing is 52.4%.",
      "## Season So Far",
      "NY is 16-15.",
    ].join("\n");
    const guarded = guardAnalysisText(text, {
      profile_through: "2026-12-20",
      rows: [{ key: "net", avg: 0.1 }],
      projection: {
        model_margin: -4.5, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.5,
      },
    }, "2026-12-25");
    assert.equal(guarded.includes("chance of covering"), false);
    assert.equal(guarded.includes("0.1-point edge"), false);
    assert.equal(guarded.includes("The market has NY at +4.5"), false);
    assert.equal(guarded.includes("spread numbers are withheld"), true);
    assert.equal(guarded.includes("## Season So Far"), true);
  });

  it("checks market_line and model_line signs independently", () => {
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: -4.4, market_margin: -4.5, edge: 0.1,
        market_line: -4.5, model_line: null,
      },
    }), false);
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: -4.4, market_margin: -4.5, edge: 0.1,
        market_line: null, model_line: -4.4,
      },
    }), false);
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: -4.4, market_margin: null, edge: 0.1,
        market_line: 4.5, model_line: 4.4,
      },
    }), false);
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: null, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: 4.4,
      },
    }), false);
    assert.equal(isProjectionEdgeConsistent({
      projection: {
        model_margin: -4.4, market_margin: -4.5, edge: 0.1,
        market_line: 4.5, model_line: null,
      },
    }), true);
  });
});
