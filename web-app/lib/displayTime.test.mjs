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

const { formatMatchTipoff, formatMatchTipoffDate, formatNavDate, formatNavWeekday, taipeiDateKey } = await import("./displayTime.ts");

describe("formatMatchTipoff", () => {
  it("shows Taipei time as the primary labeled clock", () => {
    assert.equal(formatMatchTipoff("2026-12-25T17:00Z", "en"), "1:00 AM Taipei time");
    assert.equal(formatMatchTipoff("2026-12-25T17:00Z", "zh-TW"), "01:00 台北時間");
  });

  it("returns an em dash when the start time is missing or invalid", () => {
    assert.equal(formatMatchTipoff(null, "en"), "—");
    assert.equal(formatMatchTipoff("not-a-date", "en"), "—");
  });
});

describe("formatMatchTipoffDate", () => {
  it("uses the Taipei calendar date so homepage and match page agree", () => {
    assert.equal(formatMatchTipoffDate("2026-12-25T17:00Z", "zh-TW"), "12月26日 • 01:00 台北時間");
    assert.equal(taipeiDateKey("2026-12-25T17:00Z"), "2026-12-26");
  });
});

describe("formatNavDate", () => {
  it("keeps English month names for the English locale", () => {
    assert.equal(formatNavWeekday("2026-12-25", "en"), "Friday");
    assert.equal(formatNavDate("2026-12-25", "en"), "Dec 25, 2026");
  });

  it("uses Traditional Chinese weekday and date for zh-TW", () => {
    assert.equal(formatNavWeekday("2026-12-25", "zh-TW"), "星期五");
    assert.equal(formatNavDate("2026-12-25", "zh-TW"), "2026年12月25日");
  });
});
