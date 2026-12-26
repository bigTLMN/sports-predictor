import { appendFile, mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import {
  MAX_EVENT_BODY_BYTES,
  readCappedEventBody,
  sanitizeEventPayload,
} from "@/lib/eventsTrack";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE_HEADERS = { "Cache-Control": "no-store" };
const ALLOWED_MEDIA_TYPES = new Set(["application/json", "text/plain"]);
const PRODUCTION_ORIGIN = "https://sports.tmfdesk.com";

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
}

function hostnameFromHostHeader(host: string): string {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase();
  } catch {
    if (host.startsWith("[")) {
      const end = host.indexOf("]");
      if (end !== -1) return host.slice(0, end + 1).toLowerCase();
    }
    return host.split(":")[0].toLowerCase();
  }
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return (
    normalized === "localhost" ||
    normalized === "127.0.0.1" ||
    normalized === "[::1]" ||
    normalized === "::1"
  );
}

function isAllowedOrigin(origin: string, request: Request): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;

  const hostHeader = request.headers.get("host");
  if (hostHeader == null || hostHeader === "") {
    return parsed.protocol === "https:" && parsed.origin === PRODUCTION_ORIGIN;
  }
  const host = hostHeader.toLowerCase();
  if (parsed.host.toLowerCase() !== host) return false;

  const hostname = hostnameFromHostHeader(host);
  if (isLoopbackHostname(hostname)) {
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  }
  return parsed.protocol === "https:";
}

function rejectDisallowedOrigin(
  request: Request,
  mediaType: string | null
): Response | null {
  const origin = request.headers.get("origin");
  if (origin == null || origin === "") return null;
  if (origin.trim().toLowerCase() === "null") {
    const secFetchSite = request.headers.get("sec-fetch-site");
    if (secFetchSite === "same-origin") return null;
    if (secFetchSite != null) {
      return jsonResponse(403, { ok: false, error: "forbidden_origin" });
    }
    if (mediaType === "application/json") return null;
    return jsonResponse(403, { ok: false, error: "forbidden_origin" });
  }
  if (isAllowedOrigin(origin, request)) return null;
  return jsonResponse(403, { ok: false, error: "forbidden_origin" });
}

function payloadTooLarge(): Response {
  return jsonResponse(413, { ok: false, error: "payload_too_large" });
}

async function persistRecord(record: unknown): Promise<boolean> {
  const logPath =
    process.env.SPORTS_EVENTS_LOG_PATH || "/mnt/sports-db/conversion_events.jsonl";
  try {
    await mkdir(dirname(logPath), { recursive: true });
    await appendFile(logPath, `${JSON.stringify(record)}\n`, "utf8");
    return true;
  } catch {
    return false;
  }
}

function requestMediaType(request: Request): string | null {
  const header = request.headers.get("content-type");
  if (header == null) return null;
  return header.split(";")[0].trim().toLowerCase();
}

function headersForSanitize(request: Request): Headers {
  const headers = new Headers(request.headers);
  const params = new URL(request.url).searchParams;
  if (params.get("qa") === "1" || params.get("internal") === "1") {
    headers.set("x-qa-traffic", "1");
  }
  return headers;
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      Allow: "POST, OPTIONS",
      "Cache-Control": "no-store",
    },
  });
}

export async function POST(request: Request): Promise<Response> {
  const mediaType = requestMediaType(request);
  if (mediaType == null || !ALLOWED_MEDIA_TYPES.has(mediaType)) {
    return jsonResponse(415, { ok: false, error: "unsupported_media_type" });
  }

  const originRejected = rejectDisallowedOrigin(request, mediaType);
  if (originRejected) return originRejected;

  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader != null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_EVENT_BODY_BYTES) {
      return payloadTooLarge();
    }
  }

  const capped = await readCappedEventBody(request);
  if (!capped.ok) {
    if (capped.status === 413) return payloadTooLarge();
    return jsonResponse(400, { ok: false, error: capped.error });
  }

  let body: unknown;
  try {
    body = capped.text ? JSON.parse(capped.text) : null;
  } catch {
    return jsonResponse(400, { ok: false, error: "invalid_json" });
  }

  const sanitized = sanitizeEventPayload(body, headersForSanitize(request));
  if (!sanitized.ok) {
    return jsonResponse(400, { ok: false, error: sanitized.error });
  }

  const persisted = await persistRecord(sanitized.record);
  if (persisted) {
    return jsonResponse(200, {
      ok: true,
      persisted: true,
      traffic_type: sanitized.record.traffic_type,
      is_internal: sanitized.record.is_internal,
    });
  }

  if (process.env.VERCEL) {
    console.info("[conversion_event]", JSON.stringify(sanitized.record));
    return jsonResponse(202, {
      ok: true,
      persisted: false,
      traffic_type: sanitized.record.traffic_type,
      is_internal: sanitized.record.is_internal,
    });
  }

  return jsonResponse(503, {
    ok: false,
    persisted: false,
    error: "storage_unavailable",
  });
}
