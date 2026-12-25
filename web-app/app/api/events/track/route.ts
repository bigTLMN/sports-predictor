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

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return Response.json(body, {
    status,
    headers: NO_STORE_HEADERS,
  });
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

export async function POST(request: Request): Promise<Response> {
  if (requestMediaType(request) !== "application/json") {
    return jsonResponse(415, { ok: false, error: "unsupported_media_type" });
  }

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

  const sanitized = sanitizeEventPayload(body, request.headers);
  if (!sanitized.ok) {
    return jsonResponse(400, { ok: false, error: sanitized.error });
  }

  const persisted = await persistRecord(sanitized.record);
  if (persisted) {
    return jsonResponse(200, {
      ok: true,
      persisted: true,
      traffic_type: sanitized.record.traffic_type,
    });
  }

  if (process.env.VERCEL) {
    console.info("[conversion_event]", JSON.stringify(sanitized.record));
    return jsonResponse(202, {
      ok: true,
      persisted: false,
      traffic_type: sanitized.record.traffic_type,
    });
  }

  return jsonResponse(503, {
    ok: false,
    persisted: false,
    error: "storage_unavailable",
  });
}
