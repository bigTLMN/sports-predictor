import type { MetadataRoute } from "next";
import { loadSnapshot } from "@/lib/snapshot.mjs";
import { SITE_URL } from "@/lib/seo";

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
    const matchIds = [
      ...new Set(
        picks
          .map((pick) => pick?.match_id)
          .filter((id): id is number => typeof id === "number" && Number.isFinite(id))
      ),
    ];

    if (matchIds.length === 0) return BASE_ENTRIES;

    return [
      ...BASE_ENTRIES,
      ...matchIds.map((id) => ({ url: `${SITE_URL}/match/${id}` })),
    ];
  } catch {
    return BASE_ENTRIES;
  }
}
