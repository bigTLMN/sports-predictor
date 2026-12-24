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

const { buildPerformanceFaq } = await import("./performanceFaq.ts");

function settledInput(overrides = {}) {
  return {
    hasSettled: true,
    dateRange: { start: "2026-10-20", end: "2026-12-01" },
    months: ["2026-10", "2026-11", "2026-12"],
    hasModelVersionStats: true,
    ...overrides,
  };
}

describe("buildPerformanceFaq", () => {
  it("returns five Traditional Chinese questions with answers", () => {
    const items = buildPerformanceFaq(settledInput());
    assert.equal(items.length, 5);
    for (const item of items) {
      assert.equal(typeof item.question, "string");
      assert.equal(typeof item.answer, "string");
      assert.notEqual(item.question.trim(), "");
      assert.notEqual(item.answer.trim(), "");
    }
  });

  it("uses natural Chinese without mixed English betting labels or repeated phrasing", () => {
    const blob = buildPerformanceFaq(settledInput())
      .map((item) => `${item.question}\n${item.answer}`)
      .join("\n");
    assert.doesNotMatch(blob, /PUSH/);
    assert.doesNotMatch(blob, /ATS/);
    assert.doesNotMatch(blob, /O\/U/);
    assert.doesNotMatch(blob, /勝÷\(勝\+敗\)/);
    assert.match(blob, /平手/);
    assert.match(blob, /讓分/);
    assert.match(blob, /大小分/);
  });

  it("describes the actual settled date range when records exist", () => {
    const items = buildPerformanceFaq(settledInput());
    const range = items.find((item) => item.question === "統計涵蓋哪些期間？");
    assert.ok(range);
    assert.match(range.answer, /2026-10-20/);
    assert.match(range.answer, /2026-12-01/);
    assert.match(range.answer, /2026-10/);
  });

  it("explains missing settled records without inventing a date range", () => {
    const items = buildPerformanceFaq(
      settledInput({
        hasSettled: false,
        dateRange: { start: null, end: null },
        months: [],
        hasModelVersionStats: false,
      })
    );
    const range = items.find((item) => item.question === "統計涵蓋哪些期間？");
    assert.ok(range);
    assert.match(range.answer, /沒有可統計/);
    assert.doesNotMatch(range.answer, /2026-/);
    const version = items.find((item) => item.question === "為何沒有分模型版本？");
    assert.ok(version);
  });

  it("asks whether results are split by model version when version stats exist", () => {
    const items = buildPerformanceFaq(settledInput({ hasModelVersionStats: true }));
    const version = items.find((item) => item.question === "統計是否分模型版本？");
    assert.ok(version);
    assert.match(version.answer, /模型版本/);
  });

  it("keeps Traditional Chinese when locale is omitted or set to zh-TW", () => {
    const omitted = buildPerformanceFaq(settledInput());
    const explicit = buildPerformanceFaq(settledInput(), "zh-TW");
    assert.deepEqual(omitted, explicit);
    assert.equal(omitted[0].question, "勝率如何計算？");
  });

  it("returns five English questions with answers when locale is en", () => {
    const items = buildPerformanceFaq(settledInput(), "en");
    assert.equal(items.length, 5);
    for (const item of items) {
      assert.equal(typeof item.question, "string");
      assert.equal(typeof item.answer, "string");
      assert.notEqual(item.question.trim(), "");
      assert.notEqual(item.answer.trim(), "");
    }
    const blob = items.map((item) => `${item.question}\n${item.answer}`).join("\n");
    assert.match(blob, /How is win rate calculated\?/);
    assert.match(blob, /Which dates are included\?/);
    assert.match(blob, /Does a past win rate predict future results\?/);
    assert.match(blob, /Is this betting advice\?/);
    assert.doesNotMatch(blob, /勝率/);
    assert.doesNotMatch(blob, /讓分/);
  });

  it("describes the actual settled date range in English", () => {
    const items = buildPerformanceFaq(settledInput(), "en");
    const range = items.find((item) => item.question === "Which dates are included?");
    assert.ok(range);
    assert.match(range.answer, /2026-10-20/);
    assert.match(range.answer, /2026-12-01/);
    assert.match(range.answer, /2026-10/);
    assert.doesNotMatch(range.answer, /統計/);
  });

  it("explains missing settled records in English without inventing a date range", () => {
    const items = buildPerformanceFaq(
      settledInput({
        hasSettled: false,
        dateRange: { start: null, end: null },
        months: [],
        hasModelVersionStats: false,
      }),
      "en"
    );
    const range = items.find((item) => item.question === "Which dates are included?");
    assert.ok(range);
    assert.match(range.answer, /no settled/i);
    assert.doesNotMatch(range.answer, /2026-/);
    const version = items.find(
      (item) => item.question === "Why are results not split by model version?"
    );
    assert.ok(version);
    assert.match(version.answer, /model version/i);
  });

  it("asks whether results are split by model version in English when version stats exist", () => {
    const items = buildPerformanceFaq(settledInput({ hasModelVersionStats: true }), "en");
    const version = items.find(
      (item) => item.question === "Are results split by model version?"
    );
    assert.ok(version);
    assert.match(version.answer, /model version/i);
  });
});
