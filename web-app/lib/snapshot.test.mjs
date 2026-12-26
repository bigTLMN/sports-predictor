import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
  latestDate,
  latestTaipeiDate,
  matchesOnDate,
  matchesOnTaipeiDate,
  pickForMatch,
  historyPicks,
  isValidSnapshotPayload,
  loadSnapshot,
  matchById,
  normalizeSnapshot,
  resetSnapshotCache,
} from "./snapshot.mjs";

const STALE_EXPIRE_MS = 60_000 + 86_400_000 + 1;

const helperSnapshot = {
  teams: [],
  matches: [
    { id: 1, date: "2026-10-17", start_time: "2026-10-17T23:00:00Z", home_team: { code: "LAL" }, away_team: { code: "BOS" } },
    { id: 2, date: "2026-10-18", start_time: "2026-10-18T23:00:00Z", home_team: { code: "NYK" }, away_team: { code: "MIA" } },
  ],
  picks: [
    { match_id: 1, spread_outcome: "WIN", total_outcome: null, matches: { date: "2026-10-17" } },
    { match_id: 2, spread_outcome: null, total_outcome: null, matches: { date: "2026-10-18" } },
  ],
};

describe("snapshot helpers", () => {
  it("keeps existing date, pick, and history behavior", () => {
    assert.equal(latestDate(helperSnapshot, "2026-10-18"), "2026-10-18");
    assert.equal(latestDate(helperSnapshot, "2026-10-19"), "2026-10-18");
    assert.deepEqual(matchesOnDate(helperSnapshot, "2026-10-17").map((m) => m.id), [1]);
    assert.equal(latestTaipeiDate(helperSnapshot, "2026-10-18"), "2026-10-18");
    assert.deepEqual(matchesOnTaipeiDate(helperSnapshot, "2026-10-18").map((m) => m.id), [1]);
    assert.deepEqual(matchesOnTaipeiDate({
      ...helperSnapshot,
      matches: [{ id: 475, date: "2026-12-25", start_time: "2026-12-25T17:00Z" }],
    }, "2026-12-26").map((m) => m.id), [475]);
    assert.equal(pickForMatch(helperSnapshot, "1").match_id, 1);
    assert.equal(pickForMatch(helperSnapshot, "9"), null);
    assert.deepEqual(historyPicks(helperSnapshot).map((p) => p.match_id), [1]);
    assert.equal(typeof loadSnapshot, "function");
    assert.equal(isValidSnapshotPayload(helperSnapshot), true);
    assert.deepEqual(normalizeSnapshot({ teams: null }), {
      teams: [],
      matches: [],
      picks: [],
    });
  });

  it("memoizes pick, match, history, and Taipei date lookups per snapshot object", () => {
    assert.equal(matchById(helperSnapshot, "1").id, 1);
    assert.equal(matchById(helperSnapshot, 9), null);
    assert.equal(pickForMatch(helperSnapshot, 1), pickForMatch(helperSnapshot, 1));
    assert.equal(historyPicks(helperSnapshot), historyPicks(helperSnapshot));
    assert.equal(matchById(helperSnapshot, 2), matchById(helperSnapshot, "2"));
  });
});

const SAMPLE_SNAPSHOT = {
  teams: [{ code: "LAL" }],
  matches: [{ id: 11, date: "2026-12-25", start_time: "2026-12-25T12:00:00Z" }],
  picks: [{ match_id: 11, spread_outcome: "WIN" }],
};

function jsonResponse(body, init = {}) {
  return new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: {
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

describe("loadSnapshot cache", () => {
  const originalFetch = globalThis.fetch;
  const originalNow = Date.now;
  let now;
  let fetchCalls;

  beforeEach(() => {
    resetSnapshotCache();
    now = 1_700_000_000_000;
    Date.now = () => now;
    fetchCalls = [];
    process.env.SNAPSHOT_URL = "https://example.test/public-snapshot.json";
  });

  afterEach(() => {
    resetSnapshotCache();
    globalThis.fetch = originalFetch;
    Date.now = originalNow;
    delete process.env.SNAPSHOT_URL;
  });

  function mockFetch(handler) {
    globalThis.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), init: init ?? {} });
      return handler(String(url), init ?? {}, fetchCalls.length);
    };
  }

  it("reuses a fresh in-memory snapshot without extra fetches", async () => {
    mockFetch(() => jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } }));
    const first = await loadSnapshot();
    const second = await loadSnapshot();
    assert.equal(fetchCalls.length, 1);
    assert.equal(first, second);
    assert.equal(first.matches[0].id, 11);
    assert.equal(fetchCalls[0].url.includes("?t="), false);
    assert.equal(fetchCalls[0].url.includes("&t="), false);
  });

  it("deduplicates concurrent cold requests into a single upstream fetch", async () => {
    let release;
    const gate = new Promise((resolve) => {
      release = resolve;
    });
    mockFetch(async () => {
      await gate;
      return jsonResponse(SAMPLE_SNAPSHOT);
    });

    const pending = Promise.all([loadSnapshot(), loadSnapshot(), loadSnapshot()]);
    await Promise.resolve();
    assert.equal(fetchCalls.length, 1);
    release();
    const [a, b, c] = await pending;
    assert.equal(a, b);
    assert.equal(b, c);
    assert.equal(fetchCalls.length, 1);
  });

  it("sends If-None-Match and reuses the cached snapshot on HTTP 304", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) {
        return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"abc123"' } });
      }
      return new Response(null, { status: 304, headers: { etag: '"abc123"' } });
    });

    const first = await loadSnapshot();
    now += STALE_EXPIRE_MS;
    const second = await loadSnapshot();
    assert.equal(fetchCalls.length, 2);
    const secondHeaders = new Headers(fetchCalls[1].init.headers);
    assert.equal(secondHeaders.get("If-None-Match"), '"abc123"');
    assert.equal(second, first);

    now += 1_000;
    const third = await loadSnapshot();
    assert.equal(fetchCalls.length, 2);
    assert.equal(third, first);
  });

  it("returns stale cache immediately and refreshes once in the background", async () => {
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    const refreshed = {
      ...SAMPLE_SNAPSHOT,
      matches: [{ id: 22, date: "2026-12-26", start_time: "2026-12-26T12:00:00Z" }],
    };

    mockFetch(async (_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      await refreshGate;
      return jsonResponse(refreshed, { headers: { etag: '"v2"' } });
    });

    const first = await loadSnapshot();
    now += 60_001;

    const stale = await Promise.race([
      loadSnapshot(),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("stale return blocked on refresh")), 50);
      }),
    ]);
    assert.equal(stale, first);
    assert.equal(stale.matches[0].id, 11);

    const concurrentStale = await loadSnapshot();
    assert.equal(concurrentStale, first);
    assert.equal(fetchCalls.length, 2);

    releaseRefresh();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterRefresh = await loadSnapshot();
    assert.equal(afterRefresh.matches[0].id, 22);
  });

  it("serves stale cache when the upstream request fails within staleUntil", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      return new Response("nope", { status: 503 });
    });

    const first = await loadSnapshot();
    now += 60_001;
    const fallback = await loadSnapshot();
    assert.equal(fallback, first);
    assert.equal(fallback.matches[0].id, 11);

    await new Promise((resolve) => setTimeout(resolve, 20));
    const stillWithinStale = await loadSnapshot();
    assert.equal(stillWithinStale, first);
    assert.equal(stillWithinStale.matches[0].id, 11);
  });

  it("returns an empty snapshot when upstream fails after staleUntil expires", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      return new Response("nope", { status: 503 });
    });

    const first = await loadSnapshot();
    now += 60_001;
    const withinStale = await loadSnapshot();
    assert.equal(withinStale, first);
    await new Promise((resolve) => setTimeout(resolve, 20));

    now += 86_400_000;
    const expired = await loadSnapshot();
    assert.deepEqual(expired, { teams: [], matches: [], picks: [] });

    const afterClear = await loadSnapshot();
    assert.deepEqual(afterClear, { teams: [], matches: [], picks: [] });
  });

  it("returns an empty snapshot when upstream throws after staleUntil expires", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      throw new Error("network down");
    });

    await loadSnapshot();
    now += STALE_EXPIRE_MS;
    const expired = await loadSnapshot();
    assert.deepEqual(expired, { teams: [], matches: [], picks: [] });
  });

  it("falls back to an empty snapshot when upstream fails and nothing is cached", async () => {
    mockFetch(() => {
      throw new Error("network down");
    });
    const empty = await loadSnapshot();
    assert.deepEqual(empty, { teams: [], matches: [], picks: [] });
  });

  it("clears cache state via resetSnapshotCache", async () => {
    mockFetch(() => jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } }));
    await loadSnapshot();
    assert.equal(fetchCalls.length, 1);
    resetSnapshotCache();
    await loadSnapshot();
    assert.equal(fetchCalls.length, 2);
    const headers = new Headers(fetchCalls[1].init.headers);
    assert.equal(headers.get("If-None-Match"), null);
  });

  it("clears a stale ETag when a fresh HTTP 200 response omits ETag", async () => {
    const withoutEtag = {
      ...SAMPLE_SNAPSHOT,
      matches: [{ id: 22, date: "2026-12-26", start_time: "2026-12-26T12:00:00Z" }],
    };
    mockFetch((_url, _init, call) => {
      if (call === 1) {
        return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      }
      if (call === 2) {
        return jsonResponse(withoutEtag);
      }
      return jsonResponse(withoutEtag);
    });

    await loadSnapshot();
    now += STALE_EXPIRE_MS;
    await loadSnapshot();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fetchCalls.length, 2);

    now += STALE_EXPIRE_MS;
    await loadSnapshot();
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fetchCalls.length, 3);
    const thirdHeaders = new Headers(fetchCalls[2].init.headers);
    assert.equal(thirdHeaders.get("If-None-Match"), null);
  });

  it("keeps serving stale cache for a full 24 hours after the 60s fresh TTL", async () => {
    let releaseRefresh;
    const refreshGate = new Promise((resolve) => {
      releaseRefresh = resolve;
    });
    const refreshed = {
      ...SAMPLE_SNAPSHOT,
      matches: [{ id: 33, date: "2026-12-27", start_time: "2026-12-27T12:00:00Z" }],
    };

    mockFetch(async (_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      await refreshGate;
      return jsonResponse(refreshed, { headers: { etag: '"v2"' } });
    });

    const first = await loadSnapshot();
    now += 600_001;

    const tenMinuteStale = await Promise.race([
      loadSnapshot(),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("stale return blocked on refresh")), 50);
      }),
    ]);
    assert.equal(tenMinuteStale, first);
    assert.equal(tenMinuteStale.matches[0].id, 11);

    now += 86_400_000 - 600_000;

    const stale = await Promise.race([
      loadSnapshot(),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error("stale return blocked on refresh")), 50);
      }),
    ]);
    assert.equal(stale, first);
    assert.equal(stale.matches[0].id, 11);
    assert.equal(fetchCalls.length, 2);

    releaseRefresh();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterRefresh = await loadSnapshot();
    assert.equal(afterRefresh.matches[0].id, 33);
  });

  it("does not overwrite a healthy cache when HTTP 200 JSON is malformed", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      return jsonResponse({ hello: "world" }, { headers: { etag: '"bad"' } });
    });

    const first = await loadSnapshot();
    now += 60_001;
    const stale = await loadSnapshot();
    assert.equal(stale, first);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterMalformed = await loadSnapshot();
    assert.equal(afterMalformed, first);
    assert.equal(afterMalformed.matches[0].id, 11);
    assert.equal(afterMalformed.picks[0].match_id, 11);

    now += 86_400_000;
    const expired = await loadSnapshot();
    assert.deepEqual(expired, { teams: [], matches: [], picks: [] });
  });

  it("falls back to an empty snapshot when a cold HTTP 200 payload is malformed", async () => {
    mockFetch(() => jsonResponse({ teams: [], matches: [] }));
    const empty = await loadSnapshot();
    assert.deepEqual(empty, { teams: [], matches: [], picks: [] });
  });

  it("falls back to an empty snapshot when snapshot arrays contain null or primitives", async () => {
    mockFetch(() =>
      jsonResponse({
        teams: [null],
        matches: [{ id: 11, date: "2026-12-25", start_time: "2026-12-25T12:00:00Z" }],
        picks: [{ match_id: 11, spread_outcome: "WIN" }],
      })
    );
    const emptyTeams = await loadSnapshot();
    assert.deepEqual(emptyTeams, { teams: [], matches: [], picks: [] });

    resetSnapshotCache();
    mockFetch(() =>
      jsonResponse({
        teams: [{ code: "LAL" }],
        matches: ["not-an-object"],
        picks: [{ match_id: 11, spread_outcome: "WIN" }],
      })
    );
    const emptyMatches = await loadSnapshot();
    assert.deepEqual(emptyMatches, { teams: [], matches: [], picks: [] });

    resetSnapshotCache();
    mockFetch(() =>
      jsonResponse({
        teams: [{ code: "LAL" }],
        matches: [{ id: 11, date: "2026-12-25", start_time: "2026-12-25T12:00:00Z" }],
        picks: [[]],
      })
    );
    const emptyPicks = await loadSnapshot();
    assert.deepEqual(emptyPicks, { teams: [], matches: [], picks: [] });
  });

  it("does not overwrite a healthy cache when snapshot arrays contain non-objects", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      return jsonResponse(
        {
          teams: [{ code: "LAL" }],
          matches: [null],
          picks: [{ match_id: 11, spread_outcome: "WIN" }],
        },
        { headers: { etag: '"bad"' } }
      );
    });

    const first = await loadSnapshot();
    now += 60_001;
    const stale = await loadSnapshot();
    assert.equal(stale, first);
    await new Promise((resolve) => setTimeout(resolve, 20));
    const afterInvalid = await loadSnapshot();
    assert.equal(afterInvalid, first);
    assert.equal(afterInvalid.matches[0].id, 11);
  });

  it("does not let an in-flight fetch overwrite cache after resetSnapshotCache", async () => {
    let releaseFirst;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const secondPayload = {
      ...SAMPLE_SNAPSHOT,
      matches: [{ id: 77, date: "2026-12-31", start_time: "2026-12-31T12:00:00Z" }],
      picks: [{ match_id: 77, spread_outcome: "WIN" }],
    };

    mockFetch(async (_url, _init, call) => {
      if (call === 1) {
        await firstGate;
        return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"old"' } });
      }
      return jsonResponse(secondPayload, { headers: { etag: '"new"' } });
    });

    const firstPending = loadSnapshot();
    await Promise.resolve();
    assert.equal(fetchCalls.length, 1);

    resetSnapshotCache();
    const second = await loadSnapshot();
    assert.equal(second.matches[0].id, 77);
    assert.equal(fetchCalls.length, 2);

    releaseFirst();
    await firstPending;
    const afterOldFetch = await loadSnapshot();
    assert.equal(afterOldFetch.matches[0].id, 77);
    assert.equal(pickForMatch(afterOldFetch, 77).match_id, 77);
    assert.equal(fetchCalls.length, 2);
  });

  it("does not clear a newer in-flight request when a reset-stale fetch finishes", async () => {
    let releaseFirst;
    let releaseSecond;
    const firstGate = new Promise((resolve) => {
      releaseFirst = resolve;
    });
    const secondGate = new Promise((resolve) => {
      releaseSecond = resolve;
    });
    const secondPayload = {
      ...SAMPLE_SNAPSHOT,
      matches: [{ id: 88, date: "2027-01-01", start_time: "2027-01-01T12:00:00Z" }],
      picks: [{ match_id: 88, spread_outcome: "WIN" }],
    };

    mockFetch(async (_url, _init, call) => {
      if (call === 1) {
        await firstGate;
        return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"old"' } });
      }
      await secondGate;
      return jsonResponse(secondPayload, { headers: { etag: '"new"' } });
    });

    const firstPending = loadSnapshot();
    await Promise.resolve();
    assert.equal(fetchCalls.length, 1);

    resetSnapshotCache();
    const secondPending = loadSnapshot();
    await Promise.resolve();
    assert.equal(fetchCalls.length, 2);

    releaseFirst();
    await firstPending;

    const thirdPending = loadSnapshot();
    await Promise.resolve();
    assert.equal(fetchCalls.length, 2);

    releaseSecond();
    const [second, third] = await Promise.all([secondPending, thirdPending]);
    assert.equal(second.matches[0].id, 88);
    assert.equal(third, second);
  });

  it("blocks on a refetch after the 60s fresh TTL plus the 24 hour stale TTL", async () => {
    mockFetch((_url, _init, call) => {
      if (call === 1) return jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } });
      return jsonResponse(
        {
          ...SAMPLE_SNAPSHOT,
          matches: [{ id: 44, date: "2026-12-28", start_time: "2026-12-28T12:00:00Z" }],
        },
        { headers: { etag: '"v2"' } }
      );
    });

    await loadSnapshot();
    now += STALE_EXPIRE_MS;
    const expired = await loadSnapshot();
    assert.equal(fetchCalls.length, 2);
    assert.equal(expired.matches[0].id, 44);
  });

  it("attaches AbortSignal.timeout when the runtime supports it", async () => {
    const originalTimeout = AbortSignal.timeout.bind(AbortSignal);
    const timeoutArgs = [];
    AbortSignal.timeout = (ms) => {
      timeoutArgs.push(ms);
      return originalTimeout(ms);
    };
    try {
      mockFetch(() => jsonResponse(SAMPLE_SNAPSHOT, { headers: { etag: '"v1"' } }));
      await loadSnapshot();
      assert.equal(fetchCalls.length, 1);
      assert.deepEqual(timeoutArgs, [8000]);
      assert.equal(fetchCalls[0].init.signal instanceof AbortSignal, true);
    } finally {
      AbortSignal.timeout = originalTimeout;
    }
  });
});
