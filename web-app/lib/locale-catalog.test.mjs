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

const { catalogs, DEFAULT_LOCALE, resolveSavedLocale } = await import("./locale-catalog.ts");

const REQUIRED_KEYS = [
  "stats.intro",
  "stats.noDailySettled",
  "home.historyLink",
  "home.timesEt",
  "home.timesTaipei",
  "home.intro",
  "home.glossary",
  "card.tipoffTaipei",
  "card.watch",
  "detail.watchPick",
  "card.away",
  "card.home",
  "card.confidence",
  "card.tipoffEt",
  "nav.prevDay",
  "nav.nextDay",
  "nav.pickDate",
  "perf.title",
  "perf.home",
];

describe("locale catalogs", () => {
  it("keeps English and Traditional Chinese on the same keys", () => {
    const enKeys = Object.keys(catalogs.en).sort();
    const zhKeys = Object.keys(catalogs["zh-TW"]).sort();
    assert.deepEqual(zhKeys, enKeys);
  });

  it("includes the sports-clarity labels in both languages", () => {
    for (const key of REQUIRED_KEYS) {
      assert.equal(typeof catalogs.en[key], "string", `missing en ${key}`);
      assert.equal(typeof catalogs["zh-TW"][key], "string", `missing zh ${key}`);
      assert.notEqual(catalogs.en[key].trim(), "", `empty en ${key}`);
      assert.notEqual(catalogs["zh-TW"][key].trim(), "", `empty zh ${key}`);
    }
  });

  it("does not put Chinese cover wording in the English catalog", () => {
    assert.equal(catalogs.en["card.toCover"], "cover");
    assert.equal(catalogs.en["card.ou.over"], "OVER");
    assert.equal(catalogs.en["card.ou.under"], "UNDER");
    assert.doesNotMatch(catalogs.en["card.totalCoverLine"], /過盤|大分|小分/);
  });

  it("defaults new visitors to Traditional Chinese and respects a saved preference", () => {
    assert.equal(DEFAULT_LOCALE, "zh-TW");
    assert.equal(resolveSavedLocale(null), "zh-TW");
    assert.equal(resolveSavedLocale("en"), "en");
    assert.equal(resolveSavedLocale("zh-TW"), "zh-TW");
  });

  it("does not put English betting jargon in the Chinese catalog", () => {
    assert.equal(catalogs["zh-TW"]["card.toCover"], "過盤");
    assert.equal(catalogs["zh-TW"]["card.ou.over"], "大分");
    assert.equal(catalogs["zh-TW"]["card.ou.under"], "小分");
    assert.doesNotMatch(catalogs["zh-TW"]["card.totalCoverLine"], /UNDER|OVER|cover/i);
  });
});
