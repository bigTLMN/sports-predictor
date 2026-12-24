export const AUTH_ORIGIN = "https://auth.tmfdesk.com";
export const MAX_PROXY_BODY_BYTES = 262_144;

const ALLOWED_REQUEST_HEADERS = new Set([
  "accept",
  "accept-language",
  "authorization",
  "content-type",
  "cookie",
  "if-modified-since",
  "if-none-match",
  "origin",
  "referer",
  "user-agent",
  "x-csrf-token",
  "x-requested-with",
]);

const RESPONSE_HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "trailers",
  "transfer-encoding",
  "upgrade",
  "content-length",
  "content-encoding",
]);

const BODYLESS_METHODS = new Set(["GET", "HEAD"]);

export type ProxyToAuthOptions = {
  upstreamPath?: string;
  fetchImpl?: typeof fetch;
  authOrigin?: string;
};

export function payloadTooLargeResponse(): Response {
  return new Response(
    JSON.stringify({
      error: {
        code: "PAYLOAD_TOO_LARGE",
        message: "請求內容超過 256 KB 上限。",
      },
    }),
    {
      status: 413,
      headers: {
        "content-type": "application/json",
        "cache-control": "no-store",
      },
    }
  );
}

export function parseContentLength(headers: Headers): number | null {
  const raw = headers.get("content-length");
  if (raw == null) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value)) return null;
  return value;
}

export function connectionListedHeaders(headers: Headers): Set<string> {
  const listed = new Set<string>();
  const connection = headers.get("connection");
  if (!connection) return listed;
  for (const part of connection.split(",")) {
    const name = part.trim().toLowerCase();
    if (name) listed.add(name);
  }
  return listed;
}

export function isBlockedRequestHeader(
  name: string,
  connectionListed: Set<string>
): boolean {
  const lower = name.toLowerCase();
  if (connectionListed.has(lower)) return true;
  if (!ALLOWED_REQUEST_HEADERS.has(lower)) return true;
  return false;
}

export function isBlockedResponseHeader(
  name: string,
  connectionListed: Set<string>
): boolean {
  const lower = name.toLowerCase();
  if (lower === "set-cookie") return true;
  if (RESPONSE_HOP_BY_HOP.has(lower)) return true;
  if (connectionListed.has(lower)) return true;
  return false;
}

function lastNonEmptyHop(value: string | null): string | null {
  if (!value) return null;
  const parts = value
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  return parts[parts.length - 1];
}

export function resolveClientIp(
  headers: Headers,
  options?: { isVercel?: boolean }
): string | null {
  const connectionListed = connectionListedHeaders(headers);
  const isVercel = options?.isVercel ?? process.env.VERCEL === "1";

  if (isVercel) {
    if (connectionListed.has("x-vercel-forwarded-for")) return null;
    return lastNonEmptyHop(headers.get("x-vercel-forwarded-for"));
  }

  if (connectionListed.has("cf-connecting-ip")) return null;
  const cfConnectingIp = headers.get("cf-connecting-ip")?.trim();
  if (cfConnectingIp) return cfConnectingIp;
  return null;
}

export function buildUpstreamUrl(
  requestUrl: string,
  options?: { upstreamPath?: string; authOrigin?: string }
): string {
  const incoming = new URL(requestUrl);
  const origin = (options?.authOrigin ?? AUTH_ORIGIN).replace(/\/+$/, "");
  const pathAndQuery = options?.upstreamPath
    ? `${options.upstreamPath}${incoming.search}`
    : `${incoming.pathname}${incoming.search}`;
  const normalizedPath = pathAndQuery.startsWith("/")
    ? pathAndQuery
    : `/${pathAndQuery}`;
  return `${origin}${normalizedPath}`;
}

export function buildProxyRequestHeaders(
  requestHeaders: Headers,
  options?: { isVercel?: boolean }
): Headers {
  const connectionListed = connectionListedHeaders(requestHeaders);
  const outHeaders = new Headers();

  requestHeaders.forEach((value, name) => {
    if (isBlockedRequestHeader(name, connectionListed)) return;
    outHeaders.append(name, value);
  });

  const clientIp = resolveClientIp(requestHeaders, options);
  if (clientIp) {
    outHeaders.set("x-tmf-client-ip", clientIp);
    outHeaders.set("x-forwarded-for", clientIp);
  }

  outHeaders.set("x-tmf-site", "sports");
  outHeaders.set("x-forwarded-host", "sports.tmfdesk.com");
  outHeaders.set("x-forwarded-proto", "https");
  return outHeaders;
}

export async function readBodyWithLimit(
  body: ReadableStream<Uint8Array> | null,
  maxBytes: number
): Promise<Uint8Array | null | "too-large"> {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
    total += chunk.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return "too-large";
    }
    chunks.push(chunk);
  }

  if (total === 0) return null;

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

function copySetCookieHeaders(upstreamHeaders: Headers, outHeaders: Headers): void {
  const getSetCookie = (
    upstreamHeaders as Headers & { getSetCookie?: () => string[] }
  ).getSetCookie;
  if (typeof getSetCookie === "function") {
    for (const cookie of getSetCookie.call(upstreamHeaders)) {
      outHeaders.append("set-cookie", cookie);
    }
    return;
  }
  const fallback = upstreamHeaders.get("set-cookie");
  if (fallback) outHeaders.append("set-cookie", fallback);
}

export function buildProxyResponseHeaders(upstreamHeaders: Headers): Headers {
  const connectionListed = connectionListedHeaders(upstreamHeaders);
  const outHeaders = new Headers();

  upstreamHeaders.forEach((value, name) => {
    if (isBlockedResponseHeader(name, connectionListed)) return;
    outHeaders.append(name, value);
  });

  const location = upstreamHeaders.get("location");
  if (location && !connectionListed.has("location")) {
    outHeaders.set("location", location);
  }

  if (!connectionListed.has("set-cookie")) {
    copySetCookieHeaders(upstreamHeaders, outHeaders);
  }
  outHeaders.set("cache-control", "no-store");
  return outHeaders;
}

export async function proxyToAuth(
  request: Request,
  options?: ProxyToAuthOptions
): Promise<Response> {
  const method = request.method.toUpperCase();
  const hasBody = !BODYLESS_METHODS.has(method);

  if (hasBody) {
    const contentLength = parseContentLength(request.headers);
    if (contentLength != null && contentLength > MAX_PROXY_BODY_BYTES) {
      return payloadTooLargeResponse();
    }
  }

  let body: Uint8Array<ArrayBuffer> | undefined;
  if (hasBody) {
    const read = await readBodyWithLimit(request.body, MAX_PROXY_BODY_BYTES);
    if (read === "too-large") return payloadTooLargeResponse();
    if (read) body = new Uint8Array(read);
  }

  const fetchImpl = options?.fetchImpl ?? fetch;
  const upstreamUrl = buildUpstreamUrl(request.url, {
    upstreamPath: options?.upstreamPath,
    authOrigin: options?.authOrigin,
  });
  const outHeaders = buildProxyRequestHeaders(request.headers);

  const upstreamRes = await fetchImpl(upstreamUrl, {
    method,
    headers: outHeaders,
    body,
    redirect: "manual",
  });

  const resHeaders = buildProxyResponseHeaders(upstreamRes.headers);
  const omitBody =
    method === "HEAD" ||
    upstreamRes.status === 204 ||
    upstreamRes.status === 304;

  return new Response(omitBody ? null : upstreamRes.body, {
    status: upstreamRes.status,
    statusText: upstreamRes.statusText,
    headers: resHeaders,
  });
}
