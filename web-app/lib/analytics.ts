export type ClientTrafficType = "qa" | "bot" | "external";

export type TrackEventInput = {
  event: string;
  path?: string;
  target?: string;
  match_id?: string | number;
};

const QA_STORAGE_KEY = "tmf_qa_traffic";
const INTERNAL_STORAGE_KEY = "tmf_internal_test";
const QA_UA_RE = /HeadlessChrome|Playwright|Puppeteer|curl/i;

function persistQaFlag(): void {
  try {
    sessionStorage.setItem(QA_STORAGE_KEY, "1");
  } catch {
    // ignore storage failures
  }
  try {
    sessionStorage.setItem(INTERNAL_STORAGE_KEY, "1");
  } catch {
    // ignore storage failures
  }
}

function hasQaFlag(): boolean {
  try {
    if (sessionStorage.getItem(QA_STORAGE_KEY) === "1") return true;
  } catch {
    // ignore storage failures
  }
  try {
    if (sessionStorage.getItem(INTERNAL_STORAGE_KEY) === "1") return true;
  } catch {
    // ignore storage failures
  }
  return false;
}

export function syncQaSessionFlag(): boolean {
  if (typeof window === "undefined") return false;

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("qa") === "1" || params.get("internal") === "1") {
      persistQaFlag();
      return true;
    }
  } catch {
    // ignore URL parsing failures
  }
  return false;
}

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    hostname === "0.0.0.0"
  );
}

export function detectClientTrafficType(): ClientTrafficType {
  if (typeof window === "undefined") return "qa";

  if (syncQaSessionFlag()) return "qa";

  if (hasQaFlag()) return "qa";

  try {
    if (navigator.webdriver === true) return "qa";
  } catch {
    // ignore navigator access failures
  }

  try {
    if (QA_UA_RE.test(navigator.userAgent ?? "")) return "qa";
  } catch {
    // ignore userAgent access failures
  }

  try {
    if (isLocalHostname(window.location.hostname)) return "qa";
  } catch {
    // ignore hostname access failures
  }

  return "external";
}

function stripPath(path: string): string {
  const withoutHash = path.split("#")[0] ?? "";
  const withoutQuery = withoutHash.split("?")[0] ?? "";
  const trimmed = (withoutQuery || "/").trim() || "/";
  if (trimmed.length > 1) {
    return trimmed.replace(/\/+$/, "") || "/";
  }
  return trimmed;
}

export function trackEvent(input: TrackEventInput): void {
  try {
    if (typeof window === "undefined") return;

    const trafficType = detectClientTrafficType();
    const payload: Record<string, string | boolean> = {
      event: input.event,
      path: stripPath(input.path ?? window.location.pathname),
      traffic_type: trafficType,
      is_internal: trafficType === "qa",
    };

    if (input.target != null) {
      const target = String(input.target).trim();
      if (target) payload.target = target;
    }
    if (input.match_id != null && String(input.match_id).trim()) {
      payload.match_id = String(input.match_id).trim();
    }

    const json = JSON.stringify(payload);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (trafficType === "qa") {
      headers["X-QA-Traffic"] = "1";
    }

    void fetch("/api/events/track", {
      method: "POST",
      headers,
      body: json,
      keepalive: true,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }).catch(() => {});
  } catch {
    // UI must never be blocked by analytics failures
  }
}
