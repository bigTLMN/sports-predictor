const DEFAULT_SNAPSHOT_URL =
  "https://raw.githubusercontent.com/bigTLMN/sports-predictor/main/web-app/data/public-snapshot.json";

const EMPTY_SNAPSHOT = { teams: [], matches: [], picks: [] };
const FRESH_TTL_MS = 60_000;
const STALE_TTL_MS = 86_400_000;

let cachedSnapshot = null;
let cachedEtag = null;
let freshUntil = 0;
let staleUntil = 0;
let inflightPromise = null;
let cacheEpoch = 0;

const pickByMatchIdCache = new WeakMap();
const matchByIdCache = new WeakMap();
const historyPicksCache = new WeakMap();
const taipeiDatesMapCache = new WeakMap();

export function resetSnapshotCache() {
  clearSnapshotCache();
  inflightPromise = null;
  cacheEpoch += 1;
}

export function normalizeSnapshot(data) {
  return {
    teams: data?.teams ?? [],
    matches: data?.matches ?? [],
    picks: data?.picks ?? [],
  };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function isValidSnapshotPayload(data) {
  return (
    isPlainObject(data) &&
    Array.isArray(data.teams) &&
    Array.isArray(data.matches) &&
    Array.isArray(data.picks) &&
    data.teams.every(isPlainObject) &&
    data.matches.every(isPlainObject) &&
    data.picks.every(isPlainObject)
  );
}

function rememberSnapshot(snapshot, etag, now) {
  cachedSnapshot = snapshot;
  cachedEtag = etag || null;
  freshUntil = now + FRESH_TTL_MS;
  staleUntil = freshUntil + STALE_TTL_MS;
}

function clearSnapshotCache() {
  cachedSnapshot = null;
  cachedEtag = null;
  freshUntil = 0;
  staleUntil = 0;
}

function fallbackSnapshot() {
  if (cachedSnapshot && Date.now() < staleUntil) {
    return cachedSnapshot;
  }
  clearSnapshotCache();
  return { ...EMPTY_SNAPSHOT };
}

function headerValue(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === "function") {
    return headers.get(name) || headers.get(name.toLowerCase());
  }
  const key = Object.keys(headers).find((item) => item.toLowerCase() === name.toLowerCase());
  return key ? headers[key] : null;
}

async function fetchFromUpstream(epoch) {
  const url = process.env.SNAPSHOT_URL || DEFAULT_SNAPSHOT_URL;
  const headers = {};
  if (cachedEtag) headers["If-None-Match"] = cachedEtag;

  const fetchInit = { cache: "no-store", headers };
  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    fetchInit.signal = AbortSignal.timeout(8000);
  }
  const res = await fetch(url, fetchInit);
  const now = Date.now();

  if (res.status === 304 && cachedSnapshot) {
    if (epoch === cacheEpoch) {
      rememberSnapshot(cachedSnapshot, cachedEtag, now);
    }
    return cachedSnapshot;
  }

  if (!res.ok) {
    return epoch === cacheEpoch ? fallbackSnapshot() : { ...EMPTY_SNAPSHOT };
  }

  const data = await res.json();
  if (!isValidSnapshotPayload(data)) {
    return epoch === cacheEpoch ? fallbackSnapshot() : { ...EMPTY_SNAPSHOT };
  }
  const snapshot = normalizeSnapshot(data);
  const etag =
    typeof res.headers?.get === "function"
      ? res.headers.get("etag")
      : headerValue(res.headers, "etag");
  if (epoch === cacheEpoch) {
    rememberSnapshot(snapshot, etag || null, now);
  }
  return snapshot;
}

function ensureInflight() {
  if (!inflightPromise) {
    const epoch = cacheEpoch;
    inflightPromise = fetchFromUpstream(epoch)
      .catch(() => (epoch === cacheEpoch ? fallbackSnapshot() : { ...EMPTY_SNAPSHOT }))
      .finally(() => {
        if (epoch === cacheEpoch) {
          inflightPromise = null;
        }
      });
  }
  return inflightPromise;
}

export async function loadSnapshot() {
  const now = Date.now();
  if (cachedSnapshot && now < freshUntil) {
    return cachedSnapshot;
  }
  if (cachedSnapshot && now < staleUntil) {
    ensureInflight().catch(() => {});
    return cachedSnapshot;
  }
  return ensureInflight();
}

export function matchesOnDate(snapshot, yyyyMmDd) {
  const start = new Date(`${yyyyMmDd}T11:00:00.000Z`);
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return snapshot.matches
    .filter((m) => {
      const t = new Date(m.start_time).getTime();
      return t >= start.getTime() && t < end.getTime();
    })
    .sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
}

function taipeiDateKey(startTime, fallbackDate) {
  if (startTime) {
    const instant = new Date(startTime);
    if (!Number.isNaN(instant.getTime())) {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Taipei",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      }).format(instant);
    }
  }
  if (typeof fallbackDate === "string" && fallbackDate.trim()) {
    return fallbackDate.slice(0, 10);
  }
  return null;
}

function getPickByMatchIdMap(snapshot) {
  let map = pickByMatchIdCache.get(snapshot);
  if (!map) {
    map = new Map();
    for (const pick of snapshot.picks ?? []) {
      const key = Number(pick.match_id);
      if (!map.has(key)) map.set(key, pick);
    }
    pickByMatchIdCache.set(snapshot, map);
  }
  return map;
}

function getMatchByIdMap(snapshot) {
  let map = matchByIdCache.get(snapshot);
  if (!map) {
    map = new Map();
    for (const match of snapshot.matches ?? []) {
      const key = Number(match.id);
      if (!map.has(key)) map.set(key, match);
    }
    matchByIdCache.set(snapshot, map);
  }
  return map;
}

function getTaipeiDatesMap(snapshot) {
  let map = taipeiDatesMapCache.get(snapshot);
  if (!map) {
    map = new Map();
    for (const match of snapshot.matches ?? []) {
      const key = taipeiDateKey(match.start_time, match.date);
      if (!key) continue;
      const bucket = map.get(key);
      if (bucket) bucket.push(match);
      else map.set(key, [match]);
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
    }
    taipeiDatesMapCache.set(snapshot, map);
  }
  return map;
}

export function matchesOnTaipeiDate(snapshot, yyyyMmDd) {
  const matches = getTaipeiDatesMap(snapshot).get(yyyyMmDd);
  return matches ? matches.slice() : [];
}

export function latestDate(snapshot, today) {
  const dates = [...new Set(snapshot.matches.map((m) => m.date))].sort();
  const onOrAfter = dates.filter((d) => d >= today);
  if (onOrAfter.length) return onOrAfter[0];
  const before = dates.filter((d) => d < today);
  if (before.length) return before[before.length - 1];
  return null;
}

export function latestTaipeiDate(snapshot, today) {
  const dates = [...getTaipeiDatesMap(snapshot).keys()].sort();
  const onOrAfter = dates.filter((d) => d >= today);
  if (onOrAfter.length) return onOrAfter[0];
  const before = dates.filter((d) => d < today);
  if (before.length) return before[before.length - 1];
  return null;
}

export function pickForMatch(snapshot, matchId) {
  const id = Number(matchId);
  return getPickByMatchIdMap(snapshot).get(id) ?? null;
}

export function matchById(snapshot, id) {
  return getMatchByIdMap(snapshot).get(Number(id)) ?? null;
}

export function historyPicks(snapshot) {
  let cached = historyPicksCache.get(snapshot);
  if (!cached) {
    cached = (snapshot.picks ?? [])
      .filter((p) => p.spread_outcome != null || p.total_outcome != null)
      .sort((a, b) => {
        const da = a.matches?.date ?? "";
        const db = b.matches?.date ?? "";
        return da.localeCompare(db);
      });
    historyPicksCache.set(snapshot, cached);
  }
  return cached;
}
