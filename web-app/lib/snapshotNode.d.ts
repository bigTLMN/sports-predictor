declare module "@/lib/snapshotNode.mjs" {
  export function loadSnapshotNode(options?: {
    candidatePaths?: string[];
  }): Promise<import("@/lib/snapshot.mjs").Snapshot>;
  export function resetLocalSnapshotCache(): void;
}
