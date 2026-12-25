export type ClientTrafficType = "internal" | "bot" | "external";

export type TrackEventInput = {
  event: string;
  path?: string;
  target?: string;
  match_id?: string | number;
};

const INTERNAL_STORAGE_KEY = "tmf_internal_test";

function persistInternalFlag(): void {
  try {
    sessionStorage.setItem(INTERNAL_STORAGE_KEY, "1");
  } catch {
    // ignore storage failures
  }
  try {
    localStorage.setItem(INTERNAL_STORAGE_KEY, "1");
  } catch {
    // ignore storage failures
  }
}

function hasInternalFlag(): boolean {
  try {
    if (sessionStorage.getItem(INTERNAL_STORAGE_KEY) === "1") return true;
  } catch {
    // ignore storage failures
  }
  try {
    if (localStorage.getItem(INTERNAL_STORAGE_KEY) === "1") return true;
  } catch {
    // ignore storage failures
  }
  return false;
}

function isLocalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "0.0.0.0"
  );
}

export function detectClientTrafficType(): ClientTrafficType {
  if (typeof window === "undefined") return "internal";

  try {
    if (navigator.webdriver === true) return "bot";
  } catch {
    // ignore navigator access failures
  }

  try {
    const params = new URLSearchParams(window.location.search);
    if (params.get("internal") === "1") {
      persistInternalFlag();
      return "internal";
    }
  } catch {
    // ignore URL parsing failures
  }

  if (hasInternalFlag()) return "internal";

  try {
    if (isLocalHostname(window.location.hostname)) return "internal";
  } catch {
    // ignore hostname access failures
  }

  return "external";
}

function stripPath(path: string): string {
  const withoutHash = path.split("#")[0] ?? "";
  const withoutQuery = withoutHash.split("?")[0] ?? "";
  return withoutQuery || "/";
}

export function trackEvent(input: TrackEventInput): void {
  try {
    if (typeof window === "undefined") return;

    const payload: Record<string, string> = {
      event: input.event,
      path: stripPath(input.path ?? window.location.pathname),
      traffic_type: detectClientTrafficType(),
    };

    if (input.target != null) {
      const target = String(input.target).trim();
      if (target) payload.target = target;
    }
    if (input.match_id != null && String(input.match_id).trim()) {
      payload.match_id = String(input.match_id).trim();
    }

    const json = JSON.stringify(payload);

    void fetch("/api/events/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: json,
      keepalive: true,
      credentials: "omit",
      referrerPolicy: "no-referrer",
    }).catch(() => {});
  } catch {
    // UI must never be blocked by analytics failures
  }
}
