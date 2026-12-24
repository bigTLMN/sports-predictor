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

const { formatMatchTipoff, formatNavDate, formatNavWeekday } = await import("./displayTime.ts");

describe("formatMatchTipoff", () => {
  it("shows Eastern Time for a Christmas afternoon tip, not the visitor clock", () => {
    assert.equal(formatMatchTipoff("2026-12-25T17:00Z", "en"), "12:00 PM ET");
    assert.equal(formatMatchTipoff("2026-12-25T17:00Z", "zh-TW"), "12:00 美東");
  });

  it("returns an em dash when the start time is missing or invalid", () => {
    assert.equal(formatMatchTipoff(null, "en"), "—");
    assert.equal(formatMatchTipoff("not-a-date", "en"), "—");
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
