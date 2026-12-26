import { readFile, stat } from "node:fs/promises";
import {
  isValidSnapshotPayload,
  loadSnapshot,
  normalizeSnapshot,
} from "./snapshot.mjs";

const PI_SNAPSHOT_PATH = "/home/tedliu/sports-predictor/web-app/data/public-snapshot.json";

let cachedSnapshot = null;
let cachedPath = null;
let cachedMtimeMs = null;
let cachedSize = null;
const inflightPromises = new Map();
let cacheEpoch = 0;

export function resetLocalSnapshotCache() {
  cachedSnapshot = null;
  cachedPath = null;
  cachedMtimeMs = null;
  cachedSize = null;
  inflightPromises.clear();
  cacheEpoch += 1;
}

function candidateLocalPaths(options) {
  if (options?.candidatePaths) {
    return options.candidatePaths;
  }
  return [process.env.SNAPSHOT_LOCAL_PATH, PI_SNAPSHOT_PATH].filter(Boolean);
}

function inflightKey(paths) {
  return paths.join("\0");
}

async function readValidatedSnapshot(filePath) {
  const raw = await readFile(filePath, "utf8");
  const data = JSON.parse(raw);
  if (!isValidSnapshotPayload(data)) return null;
  return normalizeSnapshot(data);
}

async function firstStatableCandidate(paths) {
  for (const filePath of paths) {
    try {
      const info = await stat(filePath);
      if (info.isFile()) {
        return { filePath, info };
      }
    } catch {
      continue;
    }
  }
  return null;
}

async function loadLocalSnapshot(options) {
  for (const filePath of candidateLocalPaths(options)) {
    try {
      const info = await stat(filePath);
      if (!info.isFile()) continue;
      if (
        cachedSnapshot &&
        cachedPath === filePath &&
        cachedMtimeMs === info.mtimeMs &&
        cachedSize === info.size
      ) {
        return cachedSnapshot;
      }
      const snapshot = await readValidatedSnapshot(filePath);
      if (!snapshot) continue;
      cachedSnapshot = snapshot;
      cachedPath = filePath;
      cachedMtimeMs = info.mtimeMs;
      cachedSize = info.size;
      return cachedSnapshot;
    } catch {
      continue;
    }
  }
  return null;
}

export async function loadSnapshotNode(options) {
  const paths = candidateLocalPaths(options);
  const key = inflightKey(paths);

  if (
    cachedSnapshot &&
    cachedPath &&
    cachedMtimeMs != null &&
    cachedSize != null
  ) {
    const first = await firstStatableCandidate(paths);
    if (
      first &&
      first.filePath === cachedPath &&
      first.info.mtimeMs === cachedMtimeMs &&
      first.info.size === cachedSize
    ) {
      return cachedSnapshot;
    }
  }

  if (!inflightPromises.has(key)) {
    const epoch = cacheEpoch;
    const pending = (async () => {
      const local = await loadLocalSnapshot(options);
      if (epoch !== cacheEpoch) {
        return local ?? loadSnapshot();
      }
      if (local) return local;
      return loadSnapshot();
    })().finally(() => {
      if (epoch === cacheEpoch && inflightPromises.get(key) === pending) {
        inflightPromises.delete(key);
      }
    });
    inflightPromises.set(key, pending);
  }
  return inflightPromises.get(key);
}
