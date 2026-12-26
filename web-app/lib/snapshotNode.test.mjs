import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, stat, writeFile, utimes } from "node:fs/promises";
import fsPromises from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import { resetSnapshotCache } from "./snapshot.mjs";
import { loadSnapshotNode, resetLocalSnapshotCache } from "./snapshotNode.mjs";

const SAMPLE_SNAPSHOT = {
  teams: [{ code: "LAL" }],
  matches: [{ id: 11, date: "2026-12-25", start_time: "2026-12-25T12:00:00Z" }],
  picks: [{ match_id: 11, spread_outcome: "WIN" }],
};

const UPDATED_SNAPSHOT = {
  teams: [{ code: "BOS" }],
  matches: [{ id: 22, date: "2026-12-26", start_time: "2026-12-26T12:00:00Z" }],
  picks: [{ match_id: 22, spread_outcome: "WIN" }],
};

describe("loadSnapshotNode", () => {
  const originalFetch = globalThis.fetch;
  const originalEnv = {
    SNAPSHOT_URL: process.env.SNAPSHOT_URL,
    SNAPSHOT_LOCAL_PATH: process.env.SNAPSHOT_LOCAL_PATH,
  };
  let tempDir;
  let localPath;
  let fetchCalls;

  beforeEach(async () => {
    resetLocalSnapshotCache();
    resetSnapshotCache();
    tempDir = await mkdtemp(path.join(tmpdir(), "snapshot-node-"));
    localPath = path.join(tempDir, "public-snapshot.json");
    await writeFile(localPath, JSON.stringify(SAMPLE_SNAPSHOT), "utf8");
    delete process.env.SNAPSHOT_URL;
    process.env.SNAPSHOT_LOCAL_PATH = localPath;
    fetchCalls = [];
    globalThis.fetch = async (url, init) => {
      fetchCalls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify(UPDATED_SNAPSHOT), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
  });

  afterEach(async () => {
    resetLocalSnapshotCache();
    resetSnapshotCache();
    globalThis.fetch = originalFetch;
    if (originalEnv.SNAPSHOT_URL == null) delete process.env.SNAPSHOT_URL;
    else process.env.SNAPSHOT_URL = originalEnv.SNAPSHOT_URL;
    if (originalEnv.SNAPSHOT_LOCAL_PATH == null) delete process.env.SNAPSHOT_LOCAL_PATH;
    else process.env.SNAPSHOT_LOCAL_PATH = originalEnv.SNAPSHOT_LOCAL_PATH;
    await rm(tempDir, { recursive: true, force: true });
  });

  it("reads a valid local snapshot without contacting the upstream URL", async () => {
    const snapshot = await loadSnapshotNode();
    assert.equal(snapshot.matches[0].id, 11);
    assert.equal(fetchCalls.length, 0);
  });

  it("returns the in-memory snapshot when the local file mtime and size are unchanged", async () => {
    const first = await loadSnapshotNode();
    const second = await loadSnapshotNode();
    assert.equal(first, second);
    assert.equal(fetchCalls.length, 0);
  });

  it("reloads the local file after mtime or size changes", async () => {
    const first = await loadSnapshotNode();
    await writeFile(localPath, JSON.stringify(UPDATED_SNAPSHOT), "utf8");
    const future = new Date(Date.now() + 5_000);
    await utimes(localPath, future, future);
    const second = await loadSnapshotNode();
    assert.equal(first.matches[0].id, 11);
    assert.equal(second.matches[0].id, 22);
    assert.equal(fetchCalls.length, 0);
  });

  it("reloads the local file when size changes even if mtimeMs is unchanged", async () => {
    const pinned = new Date("2026-12-25T00:00:00.000Z");
    await utimes(localPath, pinned, pinned);
    const first = await loadSnapshotNode();
    const before = await stat(localPath);
    const sizeChangedSnapshot = {
      ...UPDATED_SNAPSHOT,
      teams: [...UPDATED_SNAPSHOT.teams, { code: "NYK" }],
    };
    await writeFile(localPath, JSON.stringify(sizeChangedSnapshot), "utf8");
    await utimes(localPath, pinned, pinned);
    const after = await stat(localPath);
    assert.equal(after.mtimeMs, before.mtimeMs);
    assert.notEqual(after.size, before.size);
    const second = await loadSnapshotNode();
    assert.equal(first.matches[0].id, 11);
    assert.equal(second.matches[0].id, 22);
    assert.equal(fetchCalls.length, 0);
  });

  it("deduplicates concurrent cold local reads", async () => {
    const [a, b, c] = await Promise.all([
      loadSnapshotNode(),
      loadSnapshotNode(),
      loadSnapshotNode(),
    ]);
    assert.equal(a, b);
    assert.equal(b, c);
    assert.equal(a.matches[0].id, 11);
    assert.equal(fetchCalls.length, 0);
  });

  it("still reads a valid local snapshot when SNAPSHOT_URL is set", async () => {
    process.env.SNAPSHOT_URL = "https://example.test/public-snapshot.json";
    const snapshot = await loadSnapshotNode();
    assert.equal(snapshot.matches[0].id, 11);
    assert.equal(fetchCalls.length, 0);
  });

  it("falls back to loadSnapshot when no local candidate file exists", async () => {
    process.env.SNAPSHOT_URL = "https://example.test/public-snapshot.json";
    const snapshot = await loadSnapshotNode({
      candidatePaths: ["/tmp/nonexistent-sports-snapshot-12345.json"],
    });
    assert.equal(fetchCalls.length, 1);
    assert.equal(snapshot.matches[0].id, 22);
  });

  it("falls back to loadSnapshot when the configured local file is invalid JSON", async () => {
    await writeFile(localPath, "{not-json", "utf8");
    process.env.SNAPSHOT_URL = "https://example.test/public-snapshot.json";
    const snapshot = await loadSnapshotNode({ candidatePaths: [localPath] });
    assert.equal(fetchCalls.length, 1);
    assert.equal(snapshot.matches[0].id, 22);
  });

  it("switches back to a restored higher-priority snapshot even on cache hit", async () => {
    const highPath = path.join(tempDir, "high-priority.json");
    const lowPath = path.join(tempDir, "low-priority.json");
    await writeFile(lowPath, JSON.stringify(SAMPLE_SNAPSHOT), "utf8");

    const first = await loadSnapshotNode({ candidatePaths: [highPath, lowPath] });
    assert.equal(first.matches[0].id, 11);

    await writeFile(highPath, JSON.stringify(UPDATED_SNAPSHOT), "utf8");
    const second = await loadSnapshotNode({ candidatePaths: [highPath, lowPath] });
    assert.equal(second.matches[0].id, 22);
    assert.equal(fetchCalls.length, 0);
  });

  it("does not read cwd/data/public-snapshot.json from the default candidate list", async () => {
    const originalCwd = process.cwd();
    const isolatedCwd = await mkdtemp(path.join(tmpdir(), "snapshot-cwd-"));
    const cwdSnapshotDir = path.join(isolatedCwd, "data");
    const cwdSnapshotPath = path.join(cwdSnapshotDir, "public-snapshot.json");
    const piSnapshotPath = "/home/tedliu/sports-predictor/web-app/data/public-snapshot.json";
    const CWD_SNAPSHOT = {
      teams: [{ code: "NYK" }],
      matches: [{ id: 99, date: "2026-12-27", start_time: "2026-12-27T12:00:00Z" }],
      picks: [{ match_id: 99, spread_outcome: "WIN" }],
    };
    await mkdir(cwdSnapshotDir, { recursive: true });
    await writeFile(cwdSnapshotPath, JSON.stringify(CWD_SNAPSHOT), "utf8");

    delete process.env.SNAPSHOT_LOCAL_PATH;
    process.env.SNAPSHOT_URL = "https://example.test/public-snapshot.json";

    const accessed = [];
    const originalStat = fsPromises.stat;
    const originalReadFile = fsPromises.readFile;
    const missingPi = (filePath) => path.resolve(String(filePath)) === piSnapshotPath;
    fsPromises.stat = async (filePath, ...args) => {
      accessed.push(path.resolve(String(filePath)));
      if (missingPi(filePath)) {
        const error = new Error(`ENOENT: ${filePath}`);
        error.code = "ENOENT";
        throw error;
      }
      return originalStat(filePath, ...args);
    };
    fsPromises.readFile = async (filePath, ...args) => {
      accessed.push(path.resolve(String(filePath)));
      if (missingPi(filePath)) {
        const error = new Error(`ENOENT: ${filePath}`);
        error.code = "ENOENT";
        throw error;
      }
      return originalReadFile(filePath, ...args);
    };
    syncBuiltinESMExports();

    process.chdir(isolatedCwd);
    try {
      const snapshot = await loadSnapshotNode();
      assert.equal(
        accessed.includes(path.resolve(cwdSnapshotPath)),
        false,
        "default candidates must not stat or read cwd/data/public-snapshot.json"
      );
      assert.notEqual(snapshot.matches[0]?.id, 99);
      assert.equal(snapshot.matches[0]?.id, 22);
      assert.equal(fetchCalls.length, 1);
    } finally {
      process.chdir(originalCwd);
      fsPromises.stat = originalStat;
      fsPromises.readFile = originalReadFile;
      syncBuiltinESMExports();
      await rm(isolatedCwd, { recursive: true, force: true });
    }
  });

  it("does not share inflight loads across different candidatePaths", async () => {
    const pathA = path.join(tempDir, "snapshot-a.json");
    const pathB = path.join(tempDir, "snapshot-b.json");
    await writeFile(pathA, JSON.stringify(SAMPLE_SNAPSHOT), "utf8");
    await writeFile(pathB, JSON.stringify(UPDATED_SNAPSHOT), "utf8");

    const [a, b] = await Promise.all([
      loadSnapshotNode({ candidatePaths: [pathA] }),
      loadSnapshotNode({ candidatePaths: [pathB] }),
    ]);
    assert.equal(a.matches[0].id, 11);
    assert.equal(b.matches[0].id, 22);
    assert.equal(fetchCalls.length, 0);
  });
});
