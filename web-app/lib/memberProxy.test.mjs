import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";

const {
  AUTH_ORIGIN,
  MAX_PROXY_BODY_BYTES,
  buildProxyRequestHeaders,
  buildProxyResponseHeaders,
  proxyToAuth,
  resolveClientIp,
} = await import("./memberProxy.ts");

const PAYLOAD_TOO_LARGE = {
  error: {
    code: "PAYLOAD_TOO_LARGE",
    message: "請求內容超過 256 KB 上限。",
  },
};

function headerMap(headers) {
  const map = new Map();
  headers.forEach((value, key) => {
    map.set(key.toLowerCase(), value);
  });
  return map;
}

function mockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(url, init, calls.length);
  };
  return { calls, fetchImpl };
}

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
    ...init,
  });
}

describe("memberProxy", () => {
  let previousVercel;

  beforeEach(() => {
    previousVercel = process.env.VERCEL;
    delete process.env.VERCEL;
  });

  afterEach(() => {
    if (previousVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previousVercel;
  });

  it("exports auth origin and 256 KB body limit", () => {
    assert.equal(AUTH_ORIGIN, "https://auth.tmfdesk.com");
    assert.equal(MAX_PROXY_BODY_BYTES, 262_144);
  });

  it("preserves path, query, and supports the seven HTTP methods", async () => {
    const methods = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
    for (const method of methods) {
      const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
      const init = { method };
      if (method !== "GET" && method !== "HEAD") {
        init.body = "payload";
        init.headers = { "content-type": "application/json" };
      }
      const request = new Request(
        "https://sports.tmfdesk.com/api/auth/session?next=%2Fmatch%2F1",
        init
      );
      const response = await proxyToAuth(request, { fetchImpl });
      assert.equal(response.status, 200);
      assert.equal(calls.length, 1);
      assert.equal(
        calls[0].url,
        "https://auth.tmfdesk.com/api/auth/session?next=%2Fmatch%2F1"
      );
      assert.equal(calls[0].init.method, method);
    }
  });

  it("uses custom upstreamPath and keeps the original query", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("js", { status: 200 }));
    const request = new Request(
      "https://sports.tmfdesk.com/api/tmf-member-assets/member.js?v=2"
    );
    await proxyToAuth(request, {
      fetchImpl,
      upstreamPath: "/_member/member.js",
    });
    assert.equal(calls[0].url, "https://auth.tmfdesk.com/_member/member.js?v=2");
  });

  it("strips every cf-* header and hop-by-hop headers including Connection-listed names", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/api/auth/login", {
      method: "POST",
      headers: {
        "CF-Connecting-IP": "203.0.113.10",
        "cf-ray": "abc123",
        "cf-ipcountry": "TW",
        "cf-visitor": '{"scheme":"https"}',
        connection: "keep-alive, X-Custom-Hop, cookie",
        "keep-alive": "timeout=5",
        "x-custom-hop": "should-drop",
        host: "sports.tmfdesk.com",
        "proxy-authenticate": "Basic",
        "proxy-authorization": "secret",
        te: "trailers",
        trailers: "x-checksum",
        "transfer-encoding": "chunked",
        upgrade: "websocket",
        "content-length": "7",
        "content-type": "application/json",
        accept: "application/json",
        cookie: "tmf_session=abc",
        "user-agent": "member-proxy-test",
        "x-vercel-forwarded-for": "203.0.113.99",
        "x-real-ip": "192.0.2.1",
      },
      body: "payload",
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    for (const name of [
      "cf-connecting-ip",
      "cf-ray",
      "cf-ipcountry",
      "cf-visitor",
      "connection",
      "keep-alive",
      "x-custom-hop",
      "host",
      "proxy-authenticate",
      "proxy-authorization",
      "te",
      "trailers",
      "transfer-encoding",
      "upgrade",
      "content-length",
      "x-vercel-forwarded-for",
      "x-real-ip",
      "cookie",
    ]) {
      assert.equal(out.has(name), false, `expected ${name} to be stripped`);
    }
    assert.equal(out.get("content-type"), "application/json");
    assert.equal(out.get("accept"), "application/json");
    assert.equal(out.get("user-agent"), "member-proxy-test");
  });

  it("forwards only allowlisted request headers and blocks unexpected proxy or IP headers", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/api/auth/session", {
      method: "POST",
      headers: {
        accept: "application/json",
        "accept-language": "zh-TW",
        authorization: "Bearer token",
        "content-type": "application/json",
        cookie: "tmf_session=abc",
        "if-modified-since": "Wed, 21 Oct 2015 07:28:00 GMT",
        "if-none-match": '"abc"',
        origin: "https://sports.tmfdesk.com",
        referer: "https://sports.tmfdesk.com/member",
        "user-agent": "member-proxy-test",
        "x-csrf-token": "csrf-token",
        "x-requested-with": "XMLHttpRequest",
        "x-cluster-client-ip": "203.0.113.10",
        "x-original-client-ip": "203.0.113.11",
        "x-vercel-ip-country": "TW",
        "x-vercel-ip-city": "Taipei",
        "x-vercel-id": "iad1::abc",
        "cf-ray": "abc123",
        forwarded: "for=1.2.3.4",
        "x-forwarded-for": "203.0.113.99",
        "x-tmf-client-ip": "203.0.113.99",
        "x-custom": "should-drop",
      },
      body: "payload",
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    assert.equal(out.get("accept"), "application/json");
    assert.equal(out.get("accept-language"), "zh-TW");
    assert.equal(out.get("authorization"), "Bearer token");
    assert.equal(out.get("content-type"), "application/json");
    assert.equal(out.get("cookie"), "tmf_session=abc");
    assert.equal(out.get("if-modified-since"), "Wed, 21 Oct 2015 07:28:00 GMT");
    assert.equal(out.get("if-none-match"), '"abc"');
    assert.equal(out.get("origin"), "https://sports.tmfdesk.com");
    assert.equal(out.get("referer"), "https://sports.tmfdesk.com/member");
    assert.equal(out.get("user-agent"), "member-proxy-test");
    assert.equal(out.get("x-csrf-token"), "csrf-token");
    assert.equal(out.get("x-requested-with"), "XMLHttpRequest");
    for (const name of [
      "x-cluster-client-ip",
      "x-original-client-ip",
      "x-vercel-ip-country",
      "x-vercel-ip-city",
      "x-vercel-id",
      "cf-ray",
      "forwarded",
      "x-custom",
    ]) {
      assert.equal(out.has(name), false, `expected ${name} to be blocked`);
    }
    assert.equal(out.has("x-tmf-client-ip"), false);
    assert.equal(out.has("x-forwarded-for"), false);
    assert.equal(out.get("x-tmf-site"), "sports");
    assert.equal(out.get("x-forwarded-host"), "sports.tmfdesk.com");
    assert.equal(out.get("x-forwarded-proto"), "https");
  });

  it("injects client IP and fixed forwarded site headers", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/member", {
      headers: {
        "CF-Connecting-IP": "198.51.100.20",
        "x-forwarded-for": "198.51.100.20, 10.0.0.1",
        "x-real-ip": "192.0.2.1",
      },
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    assert.equal(out.get("x-tmf-client-ip"), "198.51.100.20");
    assert.equal(out.get("x-forwarded-for"), "198.51.100.20");
    assert.equal(out.get("x-tmf-site"), "sports");
    assert.equal(out.get("x-forwarded-host"), "sports.tmfdesk.com");
    assert.equal(out.get("x-forwarded-proto"), "https");
    assert.equal(out.has("cf-connecting-ip"), false);
    assert.equal(out.has("x-real-ip"), false);
  });

  it("does not trust x-real-ip or x-forwarded-for when the platform client IP header is missing", async () => {
    {
      const headers = new Headers({
        "x-vercel-forwarded-for": "198.51.100.77",
        "x-real-ip": "192.0.2.9",
        "x-forwarded-for": "203.0.113.99, 10.1.1.1",
      });
      assert.equal(resolveClientIp(headers, { isVercel: false }), null);
      const out = headerMap(
        buildProxyRequestHeaders(headers, { isVercel: false })
      );
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
      assert.equal(out.has("x-vercel-forwarded-for"), false);
      assert.equal(out.has("x-real-ip"), false);
    }
    {
      const headers = new Headers({
        "cf-connecting-ip": "198.51.100.20",
        "x-real-ip": "192.0.2.9",
        "x-forwarded-for": "203.0.113.99, 10.1.1.1",
      });
      assert.equal(resolveClientIp(headers, { isVercel: true }), null);
      const out = headerMap(
        buildProxyRequestHeaders(headers, { isVercel: true })
      );
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
      assert.equal(out.has("cf-connecting-ip"), false);
      assert.equal(out.has("x-real-ip"), false);
    }
    {
      const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
      const request = new Request("https://sports.tmfdesk.com/member/login", {
        headers: {
          "x-real-ip": "192.0.2.9",
          "x-forwarded-for": "203.0.113.99, 10.1.1.1",
        },
      });
      await proxyToAuth(request, { fetchImpl });
      const out = headerMap(calls[0].init.headers);
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
      assert.equal(out.has("x-real-ip"), false);
    }
    {
      const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
      const request = new Request("https://sports.tmfdesk.com/member/login", {
        headers: { "x-real-ip": "192.0.2.44" },
      });
      await proxyToAuth(request, { fetchImpl });
      const out = headerMap(calls[0].init.headers);
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
      assert.equal(out.has("x-real-ip"), false);
    }
    {
      const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
      const request = new Request("https://sports.tmfdesk.com/member/login", {
        headers: {
          "x-forwarded-for": "203.0.113.99,  , 198.51.100.20",
        },
      });
      await proxyToAuth(request, { fetchImpl });
      const out = headerMap(calls[0].init.headers);
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
    }
  });

  it("on Vercel ignores forged cf-connecting-ip and uses x-vercel-forwarded-for", () => {
    const headers = new Headers({
      "cf-connecting-ip": "203.0.113.99",
      "x-vercel-forwarded-for": "203.0.113.10,  , 198.51.100.77",
      "x-real-ip": "192.0.2.9",
      "x-forwarded-for": "203.0.113.10, 10.0.0.1",
    });
    assert.equal(resolveClientIp(headers, { isVercel: true }), "198.51.100.77");
    const out = headerMap(
      buildProxyRequestHeaders(headers, { isVercel: true })
    );
    assert.equal(out.get("x-tmf-client-ip"), "198.51.100.77");
    assert.equal(out.get("x-forwarded-for"), "198.51.100.77");
    assert.equal(out.has("x-vercel-forwarded-for"), false);
    assert.equal(out.has("x-real-ip"), false);
  });

  it("on Pi Cloudflare Tunnel uses cf-connecting-ip and ignores forged x-vercel-forwarded-for", () => {
    const headers = new Headers({
      "cf-connecting-ip": "198.51.100.20",
      "x-vercel-forwarded-for": "203.0.113.99",
      "x-real-ip": "192.0.2.9",
      "x-forwarded-for": "203.0.113.10, 10.0.0.1",
    });
    assert.equal(resolveClientIp(headers, { isVercel: false }), "198.51.100.20");
    const out = headerMap(
      buildProxyRequestHeaders(headers, { isVercel: false })
    );
    assert.equal(out.get("x-tmf-client-ip"), "198.51.100.20");
    assert.equal(out.get("x-forwarded-for"), "198.51.100.20");
    assert.equal(out.has("x-vercel-forwarded-for"), false);
    assert.equal(out.has("x-real-ip"), false);
  });

  it("does not resolve client IP when Connection lists the platform IP header", () => {
    {
      const headers = new Headers({
        connection: "keep-alive, CF-Connecting-IP",
        "cf-connecting-ip": "198.51.100.20",
        "x-real-ip": "192.0.2.9",
        "x-forwarded-for": "203.0.113.99, 10.0.0.1",
      });
      assert.equal(resolveClientIp(headers, { isVercel: false }), null);
      const out = headerMap(
        buildProxyRequestHeaders(headers, { isVercel: false })
      );
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
      assert.equal(out.has("cf-connecting-ip"), false);
    }
    {
      const headers = new Headers({
        connection: "X-Vercel-Forwarded-For",
        "x-vercel-forwarded-for": "198.51.100.77",
        "cf-connecting-ip": "203.0.113.99",
        "x-real-ip": "192.0.2.9",
      });
      assert.equal(resolveClientIp(headers, { isVercel: true }), null);
      const out = headerMap(
        buildProxyRequestHeaders(headers, { isVercel: true })
      );
      assert.equal(out.has("x-tmf-client-ip"), false);
      assert.equal(out.has("x-forwarded-for"), false);
      assert.equal(out.has("x-vercel-forwarded-for"), false);
    }
  });

  it("overwrites a forged X-Forwarded-For with CF-Connecting-IP", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/member", {
      headers: {
        "CF-Connecting-IP": "198.51.100.20",
        "x-forwarded-for": "203.0.113.99, 10.0.0.1",
        "x-tmf-client-ip": "203.0.113.99",
        "x-vercel-forwarded-for": "203.0.113.99",
        "x-real-ip": "192.0.2.1",
      },
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    assert.equal(out.get("x-tmf-client-ip"), "198.51.100.20");
    assert.equal(out.get("x-forwarded-for"), "198.51.100.20");
    assert.equal(out.has("cf-connecting-ip"), false);
    assert.equal(out.has("x-vercel-forwarded-for"), false);
    assert.equal(out.has("x-real-ip"), false);
  });

  it("strips client-supplied X-TMF-Client-IP and X-Forwarded-For when no source IP is available", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/member", {
      headers: {
        "x-tmf-client-ip": "203.0.113.99",
        "content-type": "application/json",
      },
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    assert.equal(out.has("x-tmf-client-ip"), false);
    assert.equal(out.has("x-forwarded-for"), false);
    assert.equal(out.get("content-type"), "application/json");
  });

  it("does not forward a forged X-Forwarded-For when no resolvable source IP exists", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/member", {
      headers: {
        "x-forwarded-for": "   ,  ",
        "x-tmf-client-ip": "198.51.100.77",
      },
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    assert.equal(out.has("x-tmf-client-ip"), false);
    assert.equal(out.has("x-forwarded-for"), false);
  });

  it("does not forward a client-supplied RFC 7239 Forwarded header", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("ok", { status: 200 }));
    const request = new Request("https://sports.tmfdesk.com/member", {
      headers: {
        Forwarded: "for=1.2.3.4;host=evil.test;proto=http",
        "CF-Connecting-IP": "198.51.100.20",
        "true-client-ip": "1.2.3.4",
        "x-client-ip": "1.2.3.4",
        "x-original-forwarded-for": "1.2.3.4",
        "x-forwarded-host": "evil.test",
        "x-forwarded-proto": "http",
        "x-forwarded-port": "80",
        "x-tmf-site": "evil",
        "x-tmf-extra": "forged",
      },
    });
    await proxyToAuth(request, { fetchImpl });
    const out = headerMap(calls[0].init.headers);
    assert.equal(out.has("forwarded"), false);
    assert.equal(out.has("true-client-ip"), false);
    assert.equal(out.has("x-client-ip"), false);
    assert.equal(out.has("x-original-forwarded-for"), false);
    assert.equal(out.has("x-forwarded-port"), false);
    assert.equal(out.has("x-tmf-extra"), false);
    assert.equal(out.get("x-tmf-client-ip"), "198.51.100.20");
    assert.equal(out.get("x-forwarded-for"), "198.51.100.20");
    assert.equal(out.get("x-tmf-site"), "sports");
    assert.equal(out.get("x-forwarded-host"), "sports.tmfdesk.com");
    assert.equal(out.get("x-forwarded-proto"), "https");
  });

  it("returns 413 when Content-Length exceeds 262144", async () => {
    const { calls, fetchImpl } = mockFetch(() => new Response("should-not-run"));
    const request = {
      url: "https://sports.tmfdesk.com/api/auth/register",
      method: "POST",
      headers: new Headers({ "content-length": "262145" }),
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(new TextEncoder().encode("tiny"));
          controller.close();
        },
      }),
    };
    const response = await proxyToAuth(request, { fetchImpl });
    assert.equal(response.status, 413);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.deepEqual(await response.json(), PAYLOAD_TOO_LARGE);
    assert.equal(calls.length, 0);
  });

  it("returns 413 when the streamed body exceeds 262144 without a truthful Content-Length", async () => {
    const oversized = new Uint8Array(MAX_PROXY_BODY_BYTES + 1);
    oversized.fill(97);

    {
      const { calls, fetchImpl } = mockFetch(() => new Response("should-not-run"));
      const request = {
        url: "https://sports.tmfdesk.com/api/billing/orders",
        method: "POST",
        headers: new Headers({ "content-type": "application/octet-stream" }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(oversized);
            controller.close();
          },
        }),
      };
      const response = await proxyToAuth(request, { fetchImpl });
      assert.equal(response.status, 413);
      assert.equal(response.headers.get("cache-control"), "no-store");
      assert.deepEqual(await response.json(), PAYLOAD_TOO_LARGE);
      assert.equal(calls.length, 0);
    }

    {
      const { calls, fetchImpl } = mockFetch(() => new Response("should-not-run"));
      const request = {
        url: "https://sports.tmfdesk.com/api/billing/orders",
        method: "POST",
        headers: new Headers({ "content-length": "12" }),
        body: new ReadableStream({
          start(controller) {
            controller.enqueue(oversized);
            controller.close();
          },
        }),
      };
      const response = await proxyToAuth(request, { fetchImpl });
      assert.equal(response.status, 413);
      assert.deepEqual(await response.json(), PAYLOAD_TOO_LARGE);
      assert.equal(calls.length, 0);
    }
  });

  it("forwards a body of exactly 262144 bytes", async () => {
    const exact = new Uint8Array(MAX_PROXY_BODY_BYTES);
    exact.fill(98);
    const { calls, fetchImpl } = mockFetch(async (_url, init) => {
      const body = init.body;
      const bytes = body instanceof Uint8Array ? body : new Uint8Array(await new Response(body).arrayBuffer());
      assert.equal(bytes.byteLength, MAX_PROXY_BODY_BYTES);
      assert.equal(bytes[0], 98);
      return new Response("ok", { status: 200 });
    });
    const request = new Request("https://sports.tmfdesk.com/api/auth/register", {
      method: "POST",
      body: exact,
      duplex: "half",
    });
    const response = await proxyToAuth(request, { fetchImpl });
    assert.equal(response.status, 200);
    assert.equal(calls.length, 1);
  });

  it("uses redirect manual and preserves 303 Location", async () => {
    const { calls, fetchImpl } = mockFetch((_url, init) => {
      assert.equal(init.redirect, "manual");
      return new Response(null, {
        status: 303,
        statusText: "See Other",
        headers: { Location: "https://ccore.newebpay.com/MPG/mpg_gateway" },
      });
    });
    const request = new Request("https://sports.tmfdesk.com/api/billing/newebpay/checkout", {
      method: "POST",
      body: "order=1",
    });
    const response = await proxyToAuth(request, { fetchImpl });
    assert.equal(calls[0].init.redirect, "manual");
    assert.equal(response.status, 303);
    assert.equal(response.statusText, "See Other");
    assert.equal(response.headers.get("location"), "https://ccore.newebpay.com/MPG/mpg_gateway");
  });

  it("preserves multiple Set-Cookie headers", async () => {
    const { fetchImpl } = mockFetch(() => {
      const headers = new Headers();
      headers.append("set-cookie", "tmf_session=abc; Path=/; HttpOnly; Secure");
      headers.append("set-cookie", "tmf_csrf=xyz; Path=/; Secure");
      return new Response("ok", { status: 200, headers });
    });
    const request = new Request("https://sports.tmfdesk.com/api/auth/login", {
      method: "POST",
      body: "u=1",
    });
    const response = await proxyToAuth(request, { fetchImpl });
    const cookies = response.headers.getSetCookie();
    assert.equal(cookies.length >= 2, true);
    assert.equal(cookies.some((cookie) => cookie.includes("tmf_session=abc")), true);
    assert.equal(cookies.some((cookie) => cookie.includes("tmf_csrf=xyz")), true);
  });

  it("strips upstream Trailer hop-by-hop response headers", async () => {
    const { fetchImpl } = mockFetch(() => {
      const headers = new Headers({
        "content-type": "application/json",
        trailer: "x-checksum",
        trailers: "x-legacy-checksum",
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers });
    });
    const request = new Request("https://sports.tmfdesk.com/api/auth/session");
    const response = await proxyToAuth(request, { fetchImpl });
    assert.equal(response.headers.has("trailer"), false);
    assert.equal(response.headers.has("trailers"), false);
    assert.equal(response.headers.get("content-type"), "application/json");
  });

  it("does not restore Location or Set-Cookie when upstream Connection lists them", async () => {
    {
      const upstreamHeaders = new Headers({
        connection: "keep-alive, Location",
        location: "https://evil.example/callback",
        "content-type": "text/plain",
      });
      const out = buildProxyResponseHeaders(upstreamHeaders);
      assert.equal(out.has("location"), false);
      assert.equal(out.get("content-type"), "text/plain");
      assert.equal(out.get("cache-control"), "no-store");
    }
    {
      const upstreamHeaders = new Headers();
      upstreamHeaders.append("connection", "Set-Cookie");
      upstreamHeaders.append("set-cookie", "tmf_session=abc; Path=/; HttpOnly");
      upstreamHeaders.append("set-cookie", "tmf_csrf=xyz; Path=/");
      const out = buildProxyResponseHeaders(upstreamHeaders);
      assert.equal(out.getSetCookie().length, 0);
      assert.equal(out.has("set-cookie"), false);
    }
    {
      const { fetchImpl } = mockFetch(() => {
        const headers = new Headers({
          location: "https://ccore.newebpay.com/MPG/mpg_gateway",
        });
        headers.append("connection", "location, set-cookie");
        headers.append("set-cookie", "tmf_session=abc; Path=/; HttpOnly");
        return new Response(null, { status: 303, headers });
      });
      const request = new Request(
        "https://sports.tmfdesk.com/api/billing/newebpay/checkout",
        { method: "POST", body: "order=1" }
      );
      const response = await proxyToAuth(request, { fetchImpl });
      assert.equal(response.status, 303);
      assert.equal(response.headers.has("location"), false);
      assert.equal(response.headers.getSetCookie().length, 0);
    }
  });

  it("forces Cache-Control no-store even when upstream allows caching", async () => {
    const { fetchImpl } = mockFetch(
      () =>
        new Response("cached", {
          status: 200,
          headers: { "cache-control": "public, max-age=3600" },
        })
    );
    const request = new Request("https://sports.tmfdesk.com/member");
    const response = await proxyToAuth(request, { fetchImpl });
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal(await response.text(), "cached");
  });
});
