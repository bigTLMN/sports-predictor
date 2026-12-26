export const MAX_EVENT_BODY_BYTES = 4096;

export const EVENT_WHITELIST = [
  "match_card_click",
  "date_navigate",
  "cta_click",
  "match_analysis_view",
  "performance_view",
  "methodology_view",
  "member_cta_click",
] as const;

export type EventName = (typeof EVENT_WHITELIST)[number];
export type TrafficType = "external" | "qa" | "internal" | "bot";

export type TrafficClassification = {
  is_internal: boolean;
  traffic_type: TrafficType;
};

export type EventRecord = {
  ts: string;
  event: EventName;
  path: string;
  target?: string;
  match_id?: string;
  traffic_type: TrafficType;
  is_internal: boolean;
};

export type SanitizeSuccess = { ok: true; record: EventRecord };
export type SanitizeFailure = { ok: false; status: 400; error: string };
export type SanitizeResult = SanitizeSuccess | SanitizeFailure;

export type EventSummary = {
  by_event: Record<string, number>;
  by_traffic_type: Record<TrafficType, number>;
  external_by_event: Record<string, number>;
};

const EVENT_SET = new Set<string>(EVENT_WHITELIST);
const MATCH_ID_RE = /^[1-9]\d{0,15}$/;
const EXACT_PATHS = new Set(["/", "/performance", "/methodology", "/member"]);
const MATCH_ID_PATH_RE = /^\/match\/[1-9]\d{0,15}$/;
const MATCH_SLUG_PATH_RE =
  /^\/match\/(\d{4}-\d{2}-\d{2})-[a-z]{2,4}-at-[a-z]{2,4}-([1-9]\d{0,15})$/;
const ALLOWED_TARGETS = new Set([
  "match_card",
  "prev",
  "next",
  "today",
  "date_select",
  "performance",
  "methodology",
  "member",
  "threads",
  "retention_cta",
  "register",
  "login",
]);
const DATE_TARGET_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_DATE_TARGET_YEAR = 2020;
const MAX_DATE_TARGET_YEAR = 2035;
const MAX_PATH_CHARS = 120;
const QA_UA_RE = /HeadlessChrome|Playwright|Puppeteer|curl/i;
const BOT_UA_RE =
  /Googlebot|bingbot|Baiduspider|YandexBot|DuckDuckBot|Slurp|facebookexternalhit|Twitterbot|Selenium|python-requests|Wget|Go-http-client|node-fetch|undici|bot\b|spider\b|crawler\b/i;

type HeaderSource =
  | Headers
  | { get?: (name: string) => string | null }
  | Record<string, string | string[] | undefined>
  | null
  | undefined;

function readHeader(headers: HeaderSource, name: string): string | null {
  if (!headers) return null;
  if (typeof (headers as Headers).get === "function") {
    const value = (headers as Headers).get(name);
    return value == null ? null : String(value);
  }
  const record = headers as Record<string, string | string[] | undefined>;
  const key = Object.keys(record).find((item) => item.toLowerCase() === name.toLowerCase());
  if (!key) return null;
  const value = record[key];
  if (Array.isArray(value)) return value[0] ?? null;
  return value == null ? null : String(value);
}

function isTruthyFlagHeader(headers: HeaderSource, name: string): boolean {
  const value = readHeader(headers, name);
  if (value == null) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === "1" || normalized === "true";
}

function readClientTraffic(client: unknown): {
  isInternal: boolean;
  trafficType: string | null;
} {
  if (client && typeof client === "object" && !Array.isArray(client)) {
    const payload = client as Record<string, unknown>;
    return {
      isInternal: payload.is_internal === true,
      trafficType: typeof payload.traffic_type === "string" ? payload.traffic_type : null,
    };
  }
  return {
    isInternal: false,
    trafficType: typeof client === "string" ? client : null,
  };
}

export function classifyServerTrafficDetails(
  client: unknown,
  headers: HeaderSource
): TrafficClassification {
  if (isTruthyFlagHeader(headers, "x-qa-traffic") || isTruthyFlagHeader(headers, "x-tmf-internal")) {
    return { is_internal: true, traffic_type: "qa" };
  }

  const userAgent = readHeader(headers, "user-agent") ?? "";
  if (QA_UA_RE.test(userAgent)) {
    return { is_internal: true, traffic_type: "qa" };
  }

  const { isInternal, trafficType } = readClientTraffic(client);
  if (isInternal || trafficType === "qa" || trafficType === "internal") {
    return { is_internal: true, traffic_type: "qa" };
  }

  if (trafficType === "bot" || BOT_UA_RE.test(userAgent)) {
    return { is_internal: false, traffic_type: "bot" };
  }

  return { is_internal: false, traffic_type: "external" };
}

export function classifyServerTraffic(
  clientTrafficType: unknown,
  headers: HeaderSource
): TrafficType {
  return classifyServerTrafficDetails(clientTrafficType, headers).traffic_type;
}

function isSafeMatchId(id: string): boolean {
  return MATCH_ID_RE.test(id) && Number.isSafeInteger(Number(id));
}

function isAllowedPath(path: string): boolean {
  if (EXACT_PATHS.has(path)) return true;
  if (MATCH_ID_PATH_RE.test(path)) {
    return isSafeMatchId(path.slice("/match/".length));
  }
  const slugMatch = MATCH_SLUG_PATH_RE.exec(path);
  if (slugMatch) {
    return isRealUtcCalendarDate(slugMatch[1]) && isSafeMatchId(slugMatch[2]);
  }
  return false;
}

function normalizeTrailingSlash(path: string): string {
  if (path.length > 1) {
    return path.replace(/\/+$/, "") || "/";
  }
  return path;
}

function stripPath(rawPath: unknown): string | null {
  if (typeof rawPath !== "string") return null;
  const withoutHash = rawPath.split("#")[0] ?? "";
  const withoutQuery = withoutHash.split("?")[0] ?? "";
  const path = normalizeTrailingSlash(withoutQuery.trim());
  if (!path.startsWith("/")) return null;
  if (path.length > MAX_PATH_CHARS) return null;
  if (!isAllowedPath(path)) return null;
  return path;
}

function isRealUtcCalendarDate(value: string): boolean {
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  if (year < MIN_DATE_TARGET_YEAR || year > MAX_DATE_TARGET_YEAR) return false;
  const utc = new Date(Date.UTC(year, month - 1, day));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month - 1 &&
    utc.getUTCDate() === day
  );
}

function isSafeTarget(target: string): boolean {
  return ALLOWED_TARGETS.has(target) || (DATE_TARGET_RE.test(target) && isRealUtcCalendarDate(target));
}

type TargetParse =
  | { ok: true; target?: string }
  | { ok: false };

function parseOptionalTarget(raw: unknown): TargetParse {
  if (raw == null) return { ok: true };
  if (typeof raw !== "string") return { ok: false };
  const target = raw.trim();
  if (!target) return { ok: true };
  if (!isSafeTarget(target)) return { ok: false };
  return { ok: true, target };
}

export type CappedBodySuccess = { ok: true; text: string };
export type CappedBodyFailure = { ok: false; status: 400 | 413; error: string };
export type CappedBodyResult = CappedBodySuccess | CappedBodyFailure;

export async function readCappedEventBody(request: Request): Promise<CappedBodyResult> {
  const contentLengthHeader = request.headers.get("content-length");
  if (contentLengthHeader != null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > MAX_EVENT_BODY_BYTES) {
      return { ok: false, status: 413, error: "payload_too_large" };
    }
  }

  if (!request.body) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_EVENT_BODY_BYTES) {
        try {
          await reader.cancel();
        } catch {
          // ignore cancel failures after rejecting an oversized body
        }
        return { ok: false, status: 413, error: "payload_too_large" };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400, error: "invalid_payload" };
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

type MatchIdParse = { ok: true; matchId?: string } | { ok: false };

function parseOptionalMatchId(raw: unknown): MatchIdParse {
  if (raw == null) return { ok: true };
  if (typeof raw !== "string") return { ok: false };
  const matchId = raw.trim();
  if (!isSafeMatchId(matchId)) return { ok: false };
  return { ok: true, matchId };
}

export function sanitizeEventPayload(raw: unknown, headers: HeaderSource): SanitizeResult {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, status: 400, error: "invalid_payload" };
  }

  const body = raw as Record<string, unknown>;
  if (typeof body.event !== "string" || !EVENT_SET.has(body.event)) {
    return { ok: false, status: 400, error: "unknown_event" };
  }

  const path = stripPath(body.path);
  if (!path) {
    return { ok: false, status: 400, error: "invalid_path" };
  }

  const classified = classifyServerTrafficDetails(body, headers);
  const record: EventRecord = {
    ts: new Date().toISOString(),
    event: body.event as EventName,
    path,
    traffic_type: classified.traffic_type,
    is_internal: classified.is_internal,
  };

  const parsedTarget = parseOptionalTarget(body.target);
  if (!parsedTarget.ok) {
    return { ok: false, status: 400, error: "invalid_target" };
  }
  if (parsedTarget.target) record.target = parsedTarget.target;

  const parsedMatchId = parseOptionalMatchId(body.match_id);
  if (!parsedMatchId.ok) {
    return { ok: false, status: 400, error: "invalid_match_id" };
  }
  if (parsedMatchId.matchId) record.match_id = parsedMatchId.matchId;

  return { ok: true, record };
}

function isTrafficType(value: unknown): value is TrafficType {
  return value === "external" || value === "qa" || value === "internal" || value === "bot";
}

export function summarizeEventLines(lines: unknown): EventSummary {
  const summary: EventSummary = {
    by_event: {},
    by_traffic_type: { external: 0, qa: 0, internal: 0, bot: 0 },
    external_by_event: {},
  };
  if (!Array.isArray(lines)) return summary;

  for (const line of lines) {
    if (typeof line !== "string" || !line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
    const record = parsed as Record<string, unknown>;
    const event = typeof record.event === "string" ? record.event : null;
    const trafficType = record.traffic_type;
    if (event) {
      summary.by_event[event] = (summary.by_event[event] ?? 0) + 1;
      if (record.is_internal !== true && trafficType === "external") {
        summary.external_by_event[event] = (summary.external_by_event[event] ?? 0) + 1;
      }
    }
    if (isTrafficType(trafficType)) {
      summary.by_traffic_type[trafficType] += 1;
    }
  }

  return summary;
}
