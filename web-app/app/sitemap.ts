import type { MetadataRoute } from "next";
import { loadSnapshot } from "@/lib/snapshot.mjs";
import { matchPageUrl, resolveMatchForPick, SITE_URL } from "@/lib/seo";
import {
  buildMatchSlug,
  hydrateMatchTeams,
  isConsistentMatchForSitemap,
} from "@/lib/matchSlug";

export const dynamic = "force-dynamic";

const BASE_ENTRIES: MetadataRoute.Sitemap = [
  { url: `${SITE_URL}/` },
  { url: `${SITE_URL}/performance` },
  { url: `${SITE_URL}/methodology` },
];

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  try {
    const snapshot = await loadSnapshot();
    const picks = Array.isArray(snapshot?.picks) ? snapshot.picks : [];
    const seen = new Set<number>();
    const matchEntries: MetadataRoute.Sitemap = [];

    for (const pick of picks) {
      const matchId = pick?.match_id;
      if (typeof matchId !== "number" || !Number.isSafeInteger(matchId) || matchId <= 0) continue;
      if (seen.has(matchId)) continue;
      seen.add(matchId);
      if (!isConsistentMatchForSitemap(pick, snapshot)) continue;
      const match = hydrateMatchTeams(resolveMatchForPick(pick, snapshot), snapshot);
      matchEntries.push({ url: matchPageUrl(buildMatchSlug(match, matchId)) });
    }

    if (matchEntries.length === 0) return BASE_ENTRIES;

    return [...BASE_ENTRIES, ...matchEntries];
  } catch {
    return BASE_ENTRIES;
  }
}
