import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it, beforeEach, afterEach } from "node:test";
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

const { trackEvent } = await import("./analytics.ts");

function memoryStorage() {
  const data = new Map();
  return {
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(String(key), String(value));
    },
    removeItem(key) {
      data.delete(String(key));
    },
  };
}

describe("trackEvent delivery", () => {
  const original = {
    window: globalThis.window,
    navigator: globalThis.navigator,
    fetch: globalThis.fetch,
    sessionStorage: globalThis.sessionStorage,
    localStorage: globalThis.localStorage,
  };

  let fetchCalls;

  function setGlobal(name, value) {
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  }

  beforeEach(() => {
    fetchCalls = [];
    setGlobal("window", {
      location: {
        pathname: "/performance",
        search: "?utm_source=secret",
        hostname: "sports.tmfdesk.com",
      },
    });
    setGlobal("sessionStorage", memoryStorage());
    setGlobal("localStorage", memoryStorage());
    setGlobal("navigator", { webdriver: false });
    setGlobal("fetch", async (url, options) => {
      fetchCalls.push({ url, options });
      return { ok: true };
    });
  });

  afterEach(() => {
    setGlobal("window", original.window);
    setGlobal("navigator", original.navigator);
    setGlobal("fetch", original.fetch);
    setGlobal("sessionStorage", original.sessionStorage);
    setGlobal("localStorage", original.localStorage);
  });

  it("posts with keepalive fetch and never uses sendBeacon, cookies, or Referer", async () => {
    trackEvent({ event: "performance_view", path: "/performance?internal=1#top" });
    await Promise.resolve();

    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].url, "/api/events/track");
    assert.equal(fetchCalls[0].options.method, "POST");
    assert.deepEqual(fetchCalls[0].options.headers, { "Content-Type": "application/json" });
    assert.equal(fetchCalls[0].options.keepalive, true);
    assert.equal(fetchCalls[0].options.credentials, "omit");
    assert.equal(fetchCalls[0].options.referrerPolicy, "no-referrer");
    assert.equal(
      fetchCalls[0].options.body,
      JSON.stringify({
        event: "performance_view",
        path: "/performance",
        traffic_type: "external",
      })
    );
  });

  it("swallows fetch failures so analytics never blocks the UI", async () => {
    setGlobal("fetch", async () => {
      throw new Error("network down");
    });
    assert.doesNotThrow(() => {
      trackEvent({ event: "cta_click", target: "performance" });
    });
    await Promise.resolve();
  });
});
