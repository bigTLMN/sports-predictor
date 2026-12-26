import assert from "node:assert/strict";
import { describe, it } from "node:test";

const {
  MAX_EVENT_BODY_BYTES,
  classifyServerTraffic,
  classifyServerTrafficDetails,
  readCappedEventBody,
  sanitizeEventPayload,
  summarizeEventLines,
} = await import("./eventsTrack.ts");

describe("eventsTrack constants and whitelist", () => {
  it("exposes a 4KB payload limit", () => {
    assert.equal(MAX_EVENT_BODY_BYTES, 4096);
  });

  it("rejects non-objects and unknown event names", () => {
    const headers = new Headers();
    for (const raw of [null, undefined, "match_card_click", 12, []]) {
      const result = sanitizeEventPayload(raw, headers);
      assert.equal(result.ok, false);
      assert.equal(result.status, 400);
    }
    const unknown = sanitizeEventPayload(
      { event: "page_view", path: "/" },
      headers
    );
    assert.equal(unknown.ok, false);
    assert.equal(unknown.status, 400);
  });

  it("accepts each whitelisted event", () => {
    const headers = new Headers();
    const events = [
      "match_card_click",
      "date_navigate",
      "cta_click",
      "match_analysis_view",
      "performance_view",
      "methodology_view",
      "member_cta_click",
    ];
    for (const event of events) {
      const result = sanitizeEventPayload({ event, path: "/performance" }, headers);
      assert.equal(result.ok, true);
      assert.equal(result.record.event, event);
    }
  });
});

describe("sanitizeEventPayload", () => {
  it("strips query strings and hashes from path", () => {
    const result = sanitizeEventPayload(
      { event: "date_navigate", path: "/?date=2026-12-25#board" },
      new Headers()
    );
    assert.equal(result.ok, true);
    assert.equal(result.record.path, "/");
  });

  it("normalizes trailing slashes except for the site root", () => {
    const headers = new Headers();
    const performance = sanitizeEventPayload(
      { event: "performance_view", path: "/performance/?utm=1#top" },
      headers
    );
    assert.equal(performance.ok, true);
    assert.equal(performance.record.path, "/performance");

    const match = sanitizeEventPayload(
      { event: "match_analysis_view", path: "/match/475/" },
      headers
    );
    assert.equal(match.ok, true);
    assert.equal(match.record.path, "/match/475");

    const root = sanitizeEventPayload({ event: "date_navigate", path: "/" }, headers);
    assert.equal(root.ok, true);
    assert.equal(root.record.path, "/");
  });

  it("records QA traffic as is_internal with traffic_type qa", () => {
    const result = sanitizeEventPayload(
      { event: "performance_view", path: "/performance", traffic_type: "qa", is_internal: true },
      new Headers({ "user-agent": "Mozilla/5.0" })
    );
    assert.equal(result.ok, true);
    assert.equal(result.record.traffic_type, "qa");
    assert.equal(result.record.is_internal, true);
  });

  it("drops unknown fields and never stores PII", () => {
    const result = sanitizeEventPayload(
      {
        event: "match_card_click",
        path: "/match/475?utm_source=ad",
        target: "  match_card  ",
        match_id: "475",
        traffic_type: "external",
        ip: "203.0.113.9",
        email: "fan@example.com",
        cookie: "sid=abc",
        user_agent: "Mozilla/5.0",
        account: "member-1",
        query: "date=2026-12-25",
        fingerprint: "fp-123",
        extra: "nope",
      },
      new Headers({ "user-agent": "Mozilla/5.0" })
    );
    assert.equal(result.ok, true);
    assert.equal(result.record.event, "match_card_click");
    assert.equal(result.record.path, "/match/475");
    assert.equal(result.record.target, "match_card");
    assert.equal(result.record.match_id, "475");
    assert.equal(result.record.traffic_type, "external");
    assert.equal(result.record.is_internal, false);
    assert.equal(typeof result.record.ts, "string");
    for (const banned of [
      "ip",
      "email",
      "cookie",
      "user_agent",
      "userAgent",
      "account",
      "query",
      "fingerprint",
      "extra",
    ]) {
      assert.equal(Object.hasOwn(result.record, banned), false);
    }
  });

  it("accepts only known safe route paths after stripping query and hash", () => {
    const headers = new Headers();
    const allowed = [
      "/",
      "/performance",
      "/methodology",
      "/member",
      "/match/475",
      "/match/12345678",
      "/match/9007199254740991",
      "/match/2026-12-26-sa-at-ny-475",
      "/match/2026-12-26-okc-at-gsw-12",
      "/match/2026-12-26-utah-at-gs-475",
      "/match/2026-12-26-sa-at-ny-12345678",
      "/performance?utm=1#top",
      "/match/475#analysis",
      "/performance/",
      "/match/475/",
      "/methodology/",
      "/member/",
    ];
    for (const path of allowed) {
      const result = sanitizeEventPayload({ event: "performance_view", path }, headers);
      assert.equal(result.ok, true, path);
    }
    assert.equal(
      sanitizeEventPayload({ event: "performance_view", path: "/performance/" }, headers).record.path,
      "/performance"
    );
    assert.equal(
      sanitizeEventPayload({ event: "performance_view", path: "/match/475/" }, headers).record.path,
      "/match/475"
    );

    const rejected = [
      "/secret",
      "/member/login",
      "/member/register",
      "/match/fan@example.com",
      "/match/foo/bar",
      "/about",
      "https://evil.example/",
      "/PERFORMANCE?utm=1#top",
      "/match/0",
      "/match/0475",
      "/match/9007199254740992",
      "/match/2026-12-26-sa-at-ny-9007199254740992",
      "/match/2026-12-26-SA-at-NY-475",
      "/match/2026-12-26-s-at-ny-475",
      "/match/2026-12-26-sasxx-at-ny-475",
      "/match/2026-12-26-nola1-at-utah-475",
      "/match/2026-12-26-sa-s-at-ny-475",
      "/match/" + "a".repeat(120),
      "/" + "x".repeat(120),
    ];
    for (const path of rejected) {
      const result = sanitizeEventPayload({ event: "performance_view", path }, headers);
      assert.equal(result.ok, false, path);
      assert.equal(result.status, 400);
      assert.equal(result.error, "invalid_path");
    }
  });

  it("rejects paths that exceed 120 characters", () => {
    const result = sanitizeEventPayload(
      { event: "match_analysis_view", path: `/match/${"a".repeat(115)}` },
      new Headers()
    );
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.error, "invalid_path");
  });

  it("accepts known identifier targets used by the UI", () => {
    const headers = new Headers();
    for (const target of [
      "prev",
      "next",
      "today",
      "date_select",
      "2026-12-26",
      "match_card",
      "register",
      "login",
      "performance",
      "methodology",
      "member",
      "threads",
      "retention_cta",
    ]) {
      const result = sanitizeEventPayload(
        { event: "cta_click", path: "/", target },
        headers
      );
      assert.equal(result.ok, true, target);
      assert.equal(result.record.target, target);
    }
  });

  it("returns 400 for targets that look like emails, phones, or free text", () => {
    const headers = new Headers();
    const rejected = [
      "fan@example.com",
      "user@host",
      "0912345678",
      "12345678",
      "phone-0912345678",
      "hello world",
      "match card",
      "-leading-dash",
      "a".repeat(65),
      "target/with/slash",
      "match_card_click",
      "foo",
      "MATCH_CARD",
      "2026-12-26-extra",
      "0912-34-56",
    ];
    for (const target of rejected) {
      const result = sanitizeEventPayload(
        { event: "cta_click", path: "/", target },
        headers
      );
      assert.equal(result.ok, false, target);
      assert.equal(result.status, 400);
      assert.equal(result.error, "invalid_target");
    }
  });

  it("rejects date-shaped phone strings such as 0912-34-56", () => {
    const result = sanitizeEventPayload(
      { event: "date_navigate", path: "/", target: "0912-34-56" },
      new Headers()
    );
    assert.equal(result.ok, false);
    assert.equal(result.status, 400);
    assert.equal(result.error, "invalid_target");
  });

  it("rejects phone-like match slugs and accepts a valid date slug path", () => {
    const headers = new Headers();
    const rejected = sanitizeEventPayload(
      { event: "match_analysis_view", path: "/match/0912-34-56-sa-at-ny-1" },
      headers
    );
    assert.equal(rejected.ok, false);
    assert.equal(rejected.status, 400);
    assert.equal(rejected.error, "invalid_path");

    const accepted = sanitizeEventPayload(
      { event: "match_analysis_view", path: "/match/2026-12-25-lal-at-gsw-475" },
      headers
    );
    assert.equal(accepted.ok, true);
    assert.equal(accepted.record.path, "/match/2026-12-25-lal-at-gsw-475");
  });

  it("accepts positive safe-integer match_id strings up to 16 digits and rejects anything else with 400", () => {
    const headers = new Headers();
    const accepted = sanitizeEventPayload(
      { event: "match_analysis_view", path: "/match/475", match_id: "475" },
      headers
    );
    assert.equal(accepted.ok, true);
    assert.equal(accepted.record.match_id, "475");

    const sevenDigits = sanitizeEventPayload(
      { event: "match_analysis_view", path: "/match/1234567", match_id: "1234567" },
      headers
    );
    assert.equal(sevenDigits.ok, true);
    assert.equal(sevenDigits.record.match_id, "1234567");

    const eightDigits = sanitizeEventPayload(
      { event: "match_analysis_view", path: "/match/12345678", match_id: "12345678" },
      headers
    );
    assert.equal(eightDigits.ok, true);
    assert.equal(eightDigits.record.match_id, "12345678");

    const maxSafe = sanitizeEventPayload(
      {
        event: "match_analysis_view",
        path: "/match/9007199254740991",
        match_id: "9007199254740991",
      },
      headers
    );
    assert.equal(maxSafe.ok, true);
    assert.equal(maxSafe.record.match_id, "9007199254740991");

    const omitted = sanitizeEventPayload(
      { event: "performance_view", path: "/performance" },
      headers
    );
    assert.equal(omitted.ok, true);
    assert.equal(Object.hasOwn(omitted.record, "match_id"), false);

    for (const match_id of [
      "0",
      "0475",
      "9007199254740992",
      "475abc",
      "abc",
      "fan@example.com",
      "475-1",
      475,
      "",
      "  ",
    ]) {
      const result = sanitizeEventPayload(
        { event: "match_card_click", path: "/", match_id },
        headers
      );
      assert.equal(result.ok, false, String(match_id));
      assert.equal(result.status, 400);
      assert.equal(result.error, "invalid_match_id");
    }
  });
});

describe("classifyServerTraffic", () => {
  it("returns external for a normal browser", () => {
    assert.equal(
      classifyServerTraffic("external", new Headers({ "user-agent": "Mozilla/5.0" })),
      "external"
    );
    assert.deepEqual(
      classifyServerTrafficDetails("external", new Headers({ "user-agent": "Mozilla/5.0" })),
      { is_internal: false, traffic_type: "external" }
    );
  });

  it("returns qa for X-QA-Traffic and X-TMF-Internal headers", () => {
    assert.equal(
      classifyServerTraffic("external", new Headers({ "X-TMF-Internal": "1" })),
      "qa"
    );
    assert.equal(
      classifyServerTraffic("external", new Headers({ "x-tmf-internal": "true" })),
      "qa"
    );
    assert.equal(
      classifyServerTraffic("external", new Headers({ "X-QA-Traffic": " 1 " })),
      "qa"
    );
    assert.deepEqual(
      classifyServerTrafficDetails(
        { traffic_type: "external" },
        new Headers({ "x-qa-traffic": "TRUE" })
      ),
      { is_internal: true, traffic_type: "qa" }
    );
  });

  it("returns qa when the client marks traffic as qa or internal", () => {
    assert.equal(
      classifyServerTraffic("internal", new Headers({ "user-agent": "Mozilla/5.0" })),
      "qa"
    );
    assert.equal(
      classifyServerTraffic("qa", new Headers({ "user-agent": "Mozilla/5.0" })),
      "qa"
    );
    assert.deepEqual(
      classifyServerTrafficDetails(
        { traffic_type: "external", is_internal: true },
        new Headers({ "user-agent": "Mozilla/5.0" })
      ),
      { is_internal: true, traffic_type: "qa" }
    );
  });

  it("returns qa for HeadlessChrome, Playwright, Puppeteer, and curl user agents", () => {
    for (const userAgent of [
      "Mozilla/5.0 HeadlessChrome/120.0",
      "Mozilla/5.0 Playwright/1.40",
      "Mozilla/5.0 Puppeteer",
      "curl/8.5.0",
      "curl",
      "libcurl/8.5.0",
      "curlClient/1.0",
    ]) {
      assert.deepEqual(
        classifyServerTrafficDetails("external", new Headers({ "user-agent": userAgent })),
        { is_internal: true, traffic_type: "qa" },
        userAgent
      );
    }
  });

  it("returns bot for Googlebot and other search crawlers", () => {
    assert.equal(
      classifyServerTraffic(
        "external",
        new Headers({ "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })
      ),
      "bot"
    );
    assert.deepEqual(
      classifyServerTrafficDetails(
        "external",
        new Headers({ "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })
      ),
      { is_internal: false, traffic_type: "bot" }
    );
  });

  it("returns bot when the client marks traffic as bot", () => {
    assert.equal(
      classifyServerTraffic("bot", new Headers({ "user-agent": "Mozilla/5.0" })),
      "bot"
    );
  });
});

function streamRequest(chunks, headers = {}) {
  const stream = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request("http://sports.test/api/events/track", {
    method: "POST",
    headers,
    body: stream,
    duplex: "half",
  });
}

describe("readCappedEventBody", () => {
  it("returns 413 when Content-Length exceeds 4096 without reading the body", async () => {
    const request = new Request("http://sports.test/api/events/track", {
      method: "POST",
      headers: { "content-length": "4097" },
      body: JSON.stringify({ event: "performance_view", path: "/performance" }),
    });
    const result = await readCappedEventBody(request);
    assert.equal(result.ok, false);
    assert.equal(result.status, 413);
    assert.equal(result.error, "payload_too_large");
  });

  it("reads a streamed body without Content-Length and accepts payloads at the 4KB cap", async () => {
    const payload = JSON.stringify({ event: "performance_view", path: "/performance" });
    const encoded = new TextEncoder().encode(payload);
    const padded = new Uint8Array(MAX_EVENT_BODY_BYTES);
    padded.set(encoded);
    padded.fill(0x20, encoded.byteLength);

    const request = streamRequest([padded.slice(0, 2048), padded.slice(2048)]);
    assert.equal(request.headers.get("content-length"), null);

    const result = await readCappedEventBody(request);
    assert.equal(result.ok, true);
    assert.equal(new TextEncoder().encode(result.text).byteLength, MAX_EVENT_BODY_BYTES);
  });

  it("returns 413 when a streamed body exceeds 4096 bytes with no Content-Length", async () => {
    const first = new Uint8Array(3000);
    first.fill(0x61);
    const second = new Uint8Array(2000);
    second.fill(0x62);
    const request = streamRequest([first, second]);
    assert.equal(request.headers.get("content-length"), null);

    const result = await readCappedEventBody(request);
    assert.equal(result.ok, false);
    assert.equal(result.status, 413);
    assert.equal(result.error, "payload_too_large");
  });
});

describe("summarizeEventLines", () => {
  it("aggregates counts by event and traffic type, excluding qa/internal/bot from external_by_event", () => {
    const summary = summarizeEventLines([
      JSON.stringify({ event: "match_card_click", traffic_type: "external" }),
      JSON.stringify({ event: "match_card_click", traffic_type: "internal" }),
      JSON.stringify({
        event: "match_card_click",
        traffic_type: "qa",
        is_internal: true,
      }),
      JSON.stringify({
        event: "cta_click",
        traffic_type: "external",
        is_internal: false,
      }),
      JSON.stringify({
        event: "cta_click",
        traffic_type: "external",
        is_internal: true,
      }),
      JSON.stringify({ event: "performance_view", traffic_type: "bot" }),
      "not-json",
      "",
    ]);
    assert.equal(summary.by_event.match_card_click, 3);
    assert.equal(summary.by_event.cta_click, 2);
    assert.equal(summary.by_event.performance_view, 1);
    assert.equal(summary.by_traffic_type.external, 3);
    assert.equal(summary.by_traffic_type.qa, 1);
    assert.equal(summary.by_traffic_type.internal, 1);
    assert.equal(summary.by_traffic_type.bot, 1);
    assert.equal(summary.external_by_event.match_card_click, 1);
    assert.equal(summary.external_by_event.cta_click, 1);
    assert.equal(summary.external_by_event.performance_view, undefined);
  });

  it("initializes every traffic type counter to zero", () => {
    const summary = summarizeEventLines([]);
    assert.deepEqual(summary.by_traffic_type, {
      external: 0,
      qa: 0,
      internal: 0,
      bot: 0,
    });
  });
});
