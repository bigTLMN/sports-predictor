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

const { polishAnalysisCopy } = await import("./analysisCopy.ts");

describe("polishAnalysisCopy", () => {
  it("repairs the broken Converted-with sentence without changing numbers", () => {
    const raw =
      "Converted with measured from 439 games this season, a 0.1-point edge is a 50% chance of covering; break-even at standard -110 pricing is 52.4%.";
    const polished = polishAnalysisCopy(raw, "en");
    assert.equal(
      polished,
      "Using the typical spread of results measured from 439 games this season, a 0.1-point edge is a 50% chance of covering; break-even at standard -110 pricing is 52.4%."
    );
    assert.doesNotMatch(polished, /Converted with measured from/);
    assert.match(polished, /439/);
    assert.match(polished, /0\.1/);
    assert.match(polished, /50%/);
    assert.match(polished, /52\.4%/);
  });

  it("smooths the Chinese sigma sentence without changing numbers", () => {
    const raw = "以本季 439 場實際結果量得換算，0.1 分的優勢等於 50% 的過盤機率；一般 -110 賠率的損益兩平點是 52.4%。";
    const polished = polishAnalysisCopy(raw, "zh-TW");
    assert.equal(
      polished,
      "依本季 439 場實際結果量得的典型分差換算，0.1 分的優勢等於 50% 的過盤機率；一般 -110 賠率的損益兩平點是 52.4%。"
    );
  });

  it("translates English section headings when showing Traditional Chinese", () => {
    const raw = "## The Call\nNY at home is the side.\n## Total: UNDER 214.5\n## What Could Go Wrong";
    const polished = polishAnalysisCopy(raw, "zh-TW");
    assert.match(polished, /^## 結論$/m);
    assert.match(polished, /^## 大小分：小分 214.5$/m);
    assert.match(polished, /^## 風險$/m);
    assert.doesNotMatch(polished, /The Call|What Could Go Wrong/);
  });
});
