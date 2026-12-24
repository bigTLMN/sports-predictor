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

const { dailyRateDisplay } = await import("./dailyStats.ts");

describe("dailyRateDisplay", () => {
  it("does not present 0% when the slate has no settled picks", () => {
    assert.deepEqual(dailyRateDisplay(0, 0), { kind: "empty" });
  });

  it("rounds a settled daily rate the same way the dashboard already does", () => {
    assert.deepEqual(dailyRateDisplay(2, 3), { kind: "rate", rate: 67, wins: 2, losses: 1 });
  });
});
