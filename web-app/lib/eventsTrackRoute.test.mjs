import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { register } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const webAppRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

register(
  "data:text/javascript," +
    encodeURIComponent(`
const root = ${JSON.stringify(pathToFileURL(webAppRoot).href.replace(/\/?$/, "/"))};
export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith("@/")) {
    const mapped = specifier.slice(2);
    const candidates = /\\.[a-zA-Z0-9]+$/.test(mapped)
      ? [mapped]
      : [mapped + ".ts", mapped + ".tsx", mapped + ".mjs", mapped + ".js"];
    let lastError;
    for (const candidate of candidates) {
      try {
        return await nextResolve(new URL(candidate, root).href, context);
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError;
  }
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

const { OPTIONS, POST } = await import("../app/api/events/track/route.ts");

function jsonRequest(body, headers = {}, url = "http://sports.test/api/events/track") {
  return new Request(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "user-agent": "Mozilla/5.0",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("/api/events/track", () => {
  const originalLogPath = process.env.SPORTS_EVENTS_LOG_PATH;
  const originalVercel = process.env.VERCEL;
  let tempDir;
  let logPath;

  beforeEach(async () => {
    tempDir = await mkdtemp(path.join(tmpdir(), "events-track-"));
    logPath = path.join(tempDir, "conversion_events.jsonl");
    process.env.SPORTS_EVENTS_LOG_PATH = logPath;
    delete process.env.VERCEL;
  });

  afterEach(async () => {
    if (originalLogPath == null) delete process.env.SPORTS_EVENTS_LOG_PATH;
    else process.env.SPORTS_EVENTS_LOG_PATH = originalLogPath;
    if (originalVercel == null) delete process.env.VERCEL;
    else process.env.VERCEL = originalVercel;
    await rm(tempDir, { recursive: true, force: true });
  });

  it("returns 204 for OPTIONS with Allow and no-store", async () => {
    const response = await OPTIONS();
    assert.equal(response.status, 204);
    assert.equal(response.headers.get("Allow"), "POST, OPTIONS");
    assert.equal(response.headers.get("Cache-Control"), "no-store");
  });

  it("accepts application/json and text/plain including charset parameters", async () => {
    const payload = { event: "performance_view", path: "/performance/" };
    const jsonResponse = await POST(
      jsonRequest(payload, { "content-type": "application/json; charset=utf-8" })
    );
    assert.equal(jsonResponse.status, 200);
    assert.equal(jsonResponse.headers.get("Cache-Control"), "no-store");
    const jsonBody = await jsonResponse.json();
    assert.deepEqual(jsonBody, {
      ok: true,
      persisted: true,
      traffic_type: "external",
      is_internal: false,
    });

    const plainResponse = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(plainResponse.status, 200);
    const plainBody = await plainResponse.json();
    assert.equal(plainBody.ok, true);
    assert.equal(plainBody.persisted, true);
    assert.equal(plainBody.is_internal, false);
  });

  it("returns 415 for unsupported media types", async () => {
    const response = await POST(
      jsonRequest(
        { event: "performance_view", path: "/performance" },
        { "content-type": "text/html" }
      )
    );
    assert.equal(response.status, 415);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "unsupported_media_type",
    });
  });

  it("returns 400 invalid_json for text/plain bodies that are not JSON", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain",
          "user-agent": "Mozilla/5.0",
        },
        body: "not-json",
      })
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { ok: false, error: "invalid_json" });
  });

  it("returns 413 when a text/plain payload exceeds 4KB", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain",
          "content-length": "4097",
          "user-agent": "Mozilla/5.0",
        },
        body: "x".repeat(4097),
      })
    );
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "payload_too_large",
    });
  });

  it("classifies QA headers and curl user agents as internal qa traffic", async () => {
    const qaResponse = await POST(
      jsonRequest(
        { event: "cta_click", path: "/performance", target: "methodology" },
        { "X-QA-Traffic": "1" }
      )
    );
    assert.equal(qaResponse.status, 200);
    assert.deepEqual(await qaResponse.json(), {
      ok: true,
      persisted: true,
      traffic_type: "qa",
      is_internal: true,
    });

    const curlResponse = await POST(
      jsonRequest(
        { event: "performance_view", path: "/performance" },
        { "user-agent": "curl/8.5.0" }
      )
    );
    assert.equal((await curlResponse.json()).traffic_type, "qa");
  });

  it("does not treat a loopback request URL hostname as internal traffic", async () => {
    const response = await POST(
      jsonRequest(
        { event: "performance_view", path: "/performance", traffic_type: "external" },
        {},
        "http://127.0.0.1:8797/api/events/track"
      )
    );
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      persisted: true,
      traffic_type: "external",
      is_internal: false,
    });

    const logged = JSON.parse((await readFile(logPath, "utf8")).trim().split("\n").at(-1));
    assert.equal(logged.traffic_type, "external");
    assert.equal(logged.is_internal, false);
    assert.equal(logged.path, "/performance");
  });

  it("treats ?qa=1 and ?internal=1 query flags as QA without using request hostname", async () => {
    const qaResponse = await POST(
      jsonRequest(
        { event: "performance_view", path: "/performance", traffic_type: "external" },
        {},
        "http://sports.test/api/events/track?qa=1"
      )
    );
    assert.equal(qaResponse.status, 200);
    assert.deepEqual(await qaResponse.json(), {
      ok: true,
      persisted: true,
      traffic_type: "qa",
      is_internal: true,
    });

    const internalResponse = await POST(
      jsonRequest(
        { event: "cta_click", path: "/performance", target: "methodology", traffic_type: "external" },
        {},
        "http://127.0.0.1:8797/api/events/track?internal=1"
      )
    );
    assert.equal(internalResponse.status, 200);
    assert.deepEqual(await internalResponse.json(), {
      ok: true,
      persisted: true,
      traffic_type: "qa",
      is_internal: true,
    });

    const logged = JSON.parse((await readFile(logPath, "utf8")).trim().split("\n").at(-1));
    assert.equal(logged.traffic_type, "qa");
    assert.equal(logged.is_internal, true);
  });

  it("accepts a same-origin text/plain POST with Origin https://sports.tmfdesk.com", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          host: "sports.tmfdesk.com",
          origin: "https://sports.tmfdesk.com",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.ok(response.status === 200 || response.status === 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
  });

  it("returns 403 forbidden_origin when Host is other.example but Origin is the production origin", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          host: "other.example",
          origin: "https://sports.tmfdesk.com",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("returns 403 forbidden_origin for a third-party Origin", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          origin: "https://evil.example",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("accepts a valid POST that omits the Origin header", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.ok(response.status === 200 || response.status === 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
  });

  it("accepts Origin null with Sec-Fetch-Site same-origin", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          origin: "null",
          "sec-fetch-site": "same-origin",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.ok(response.status === 200 || response.status === 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
  });

  it("returns 403 forbidden_origin for Origin null with Sec-Fetch-Site cross-site", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          origin: "null",
          "sec-fetch-site": "cross-site",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("returns 403 forbidden_origin for Origin null without Sec-Fetch-Site and text/plain", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain",
          "user-agent": "Mozilla/5.0",
          origin: "null",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("accepts Origin null without Sec-Fetch-Site when Content-Type is application/json", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "user-agent": "Mozilla/5.0",
          origin: "null",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.ok(response.status === 200 || response.status === 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
  });

  it("returns 403 forbidden_origin when production Host receives a localhost Origin", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          host: "sports.tmfdesk.com",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("returns 403 forbidden_origin for http Origin on production host sports.tmfdesk.com", async () => {
    const response = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          host: "sports.tmfdesk.com",
          origin: "http://sports.tmfdesk.com",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("returns 403 forbidden_origin for blob Origin without Host and with Host", async () => {
    const blobOrigin = "blob:https://sports.tmfdesk.com/id";

    const withoutHost = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          origin: blobOrigin,
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(withoutHost.status, 403);
    assert.equal(withoutHost.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await withoutHost.json(), {
      ok: false,
      error: "forbidden_origin",
    });

    const withHost = await POST(
      new Request("http://sports.test/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          host: "sports.tmfdesk.com",
          origin: blobOrigin,
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.equal(withHost.status, 403);
    assert.equal(withHost.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await withHost.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });

  it("accepts a same-host localhost Origin over http for local development", async () => {
    const response = await POST(
      new Request("http://localhost:3000/api/events/track", {
        method: "POST",
        headers: {
          "content-type": "text/plain;charset=UTF-8",
          "user-agent": "Mozilla/5.0",
          host: "localhost:3000",
          origin: "http://localhost:3000",
        },
        body: JSON.stringify({ event: "performance_view", path: "/performance" }),
      })
    );
    assert.ok(response.status === 200 || response.status === 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
  });

  it("accepts Origin https://sports.tmfdesk.com when Host header is omitted", async () => {
    const request = new Request("http://sports.test/api/events/track", {
      method: "POST",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        "user-agent": "Mozilla/5.0",
        origin: "https://sports.tmfdesk.com",
      },
      body: JSON.stringify({ event: "performance_view", path: "/performance" }),
    });
    assert.equal(request.headers.get("host"), null);
    const response = await POST(request);
    assert.ok(response.status === 200 || response.status === 202);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    const body = await response.json();
    assert.equal(body.ok, true);
  });

  it("returns 403 forbidden_origin for http Origin http://sports.tmfdesk.com without Host", async () => {
    const request = new Request("http://sports.test/api/events/track", {
      method: "POST",
      headers: {
        "content-type": "text/plain;charset=UTF-8",
        "user-agent": "Mozilla/5.0",
        origin: "http://sports.tmfdesk.com",
      },
      body: JSON.stringify({ event: "performance_view", path: "/performance" }),
    });
    assert.equal(request.headers.get("host"), null);
    const response = await POST(request);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Cache-Control"), "no-store");
    assert.deepEqual(await response.json(), {
      ok: false,
      error: "forbidden_origin",
    });
  });
});
