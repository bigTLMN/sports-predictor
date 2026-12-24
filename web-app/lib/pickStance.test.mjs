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

const { BREAK_EVEN_PCT, pickStance, isBelowBreakEven } = await import("./pickStance.ts");

describe("pickStance", () => {
  it("uses 52.4 as the -110 break-even without changing the stored number", () => {
    assert.equal(BREAK_EVEN_PCT, 52.4);
    assert.equal(pickStance(50), "watch");
    assert.equal(pickStance(52.3), "watch");
    assert.equal(isBelowBreakEven(50), true);
  });

  it("keeps a recommendation stance at or above break-even", () => {
    assert.equal(pickStance(52.4), "recommend");
    assert.equal(pickStance(73), "recommend");
    assert.equal(isBelowBreakEven(52.4), false);
  });

  it("returns none when confidence is missing", () => {
    assert.equal(pickStance(null), "none");
    assert.equal(pickStance(undefined), "none");
  });
});
