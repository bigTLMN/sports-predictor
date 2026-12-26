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

const { trackEvent, detectClientTrafficType, syncQaSessionFlag } = await import("./analytics.ts");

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
    setGlobal("navigator", { webdriver: false, userAgent: "Mozilla/5.0" });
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
    trackEvent({ event: "performance_view", path: "/performance/?internal=1#top" });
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
        is_internal: false,
      })
    );
  });

  it("marks QA traffic and sends X-QA-Traffic without writing localStorage", async () => {
    window.location.search = "?qa=1";
    trackEvent({ event: "performance_view" });
    await Promise.resolve();

    assert.equal(sessionStorage.getItem("tmf_qa_traffic"), "1");
    assert.equal(sessionStorage.getItem("tmf_internal_test"), "1");
    assert.equal(localStorage.getItem("tmf_qa_traffic"), null);
    assert.equal(localStorage.getItem("tmf_internal_test"), null);
    assert.equal(fetchCalls[0].options.headers["X-QA-Traffic"], "1");
    assert.equal(
      fetchCalls[0].options.body,
      JSON.stringify({
        event: "performance_view",
        path: "/performance",
        traffic_type: "qa",
        is_internal: true,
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

describe("detectClientTrafficType", () => {
  const original = {
    window: globalThis.window,
    navigator: globalThis.navigator,
    sessionStorage: globalThis.sessionStorage,
    localStorage: globalThis.localStorage,
  };

  function setGlobal(name, value) {
    Object.defineProperty(globalThis, name, {
      value,
      configurable: true,
      writable: true,
    });
  }

  beforeEach(() => {
    setGlobal("window", {
      location: {
        pathname: "/",
        search: "",
        hostname: "sports.tmfdesk.com",
      },
    });
    setGlobal("sessionStorage", memoryStorage());
    setGlobal("localStorage", memoryStorage());
    setGlobal("navigator", { webdriver: false, userAgent: "Mozilla/5.0" });
  });

  afterEach(() => {
    setGlobal("window", original.window);
    setGlobal("navigator", original.navigator);
    setGlobal("sessionStorage", original.sessionStorage);
    setGlobal("localStorage", original.localStorage);
  });

  it("returns qa for ?qa=1 and ?internal=1 and persists only in sessionStorage", () => {
    window.location.search = "?internal=1";
    assert.equal(detectClientTrafficType(), "qa");
    assert.equal(sessionStorage.getItem("tmf_qa_traffic"), "1");
    assert.equal(sessionStorage.getItem("tmf_internal_test"), "1");
    assert.equal(localStorage.getItem("tmf_internal_test"), null);

    sessionStorage.removeItem("tmf_qa_traffic");
    sessionStorage.removeItem("tmf_internal_test");
    window.location.search = "?qa=1";
    assert.equal(detectClientTrafficType(), "qa");
  });

  it("keeps QA flags after /?qa=1 then /performance without a new query", async () => {
    window.location.pathname = "/";
    window.location.search = "?qa=1";
    assert.equal(syncQaSessionFlag(), true);
    assert.equal(sessionStorage.getItem("tmf_qa_traffic"), "1");
    assert.equal(sessionStorage.getItem("tmf_internal_test"), "1");
    assert.equal(localStorage.getItem("tmf_qa_traffic"), null);
    assert.equal(localStorage.getItem("tmf_internal_test"), null);

    const fetchCalls = [];
    const originalFetch = globalThis.fetch;
    Object.defineProperty(globalThis, "fetch", {
      value: async (url, options) => {
        fetchCalls.push({ url, options });
        return { ok: true };
      },
      configurable: true,
      writable: true,
    });

    try {
      window.location.pathname = "/performance";
      window.location.search = "";
      assert.equal(syncQaSessionFlag(), false);
      trackEvent({ event: "performance_view" });
      await Promise.resolve();

      assert.equal(fetchCalls.length, 1);
      assert.equal(fetchCalls[0].options.headers["X-QA-Traffic"], "1");
      assert.equal(
        fetchCalls[0].options.body,
        JSON.stringify({
          event: "performance_view",
          path: "/performance",
          traffic_type: "qa",
          is_internal: true,
        })
      );
    } finally {
      Object.defineProperty(globalThis, "fetch", {
        value: originalFetch,
        configurable: true,
        writable: true,
      });
    }
  });

  it("returns qa when sessionStorage already has a QA flag", () => {
    sessionStorage.setItem("tmf_qa_traffic", "1");
    assert.equal(detectClientTrafficType(), "qa");
    sessionStorage.removeItem("tmf_qa_traffic");
    sessionStorage.setItem("tmf_internal_test", "1");
    assert.equal(detectClientTrafficType(), "qa");
  });

  it("does not treat localStorage flags as QA traffic", () => {
    localStorage.setItem("tmf_internal_test", "1");
    localStorage.setItem("tmf_qa_traffic", "1");
    assert.equal(detectClientTrafficType(), "external");
  });

  it("returns qa for webdriver, QA user agents, and local hostnames", () => {
    navigator.webdriver = true;
    assert.equal(detectClientTrafficType(), "qa");
    navigator.webdriver = false;

    navigator.userAgent = "Mozilla/5.0 HeadlessChrome/120.0";
    assert.equal(detectClientTrafficType(), "qa");
    navigator.userAgent = "curl/8.5.0";
    assert.equal(detectClientTrafficType(), "qa");
    navigator.userAgent = "libcurl/8.5.0";
    assert.equal(detectClientTrafficType(), "qa");
    navigator.userAgent = "curlClient/1.0";
    assert.equal(detectClientTrafficType(), "qa");
    navigator.userAgent = "CURL";
    assert.equal(detectClientTrafficType(), "qa");
    navigator.userAgent = "Mozilla/5.0";

    for (const hostname of ["localhost", "127.0.0.1", "::1", "[::1]", "0.0.0.0"]) {
      window.location.hostname = hostname;
      assert.equal(detectClientTrafficType(), "qa", hostname);
    }
  });
});
