import type { Metadata } from "next";
import { loadSnapshot, pickForMatch } from '@/lib/snapshot.mjs';
import { notFound } from 'next/navigation';
import MatchDetailView from './MatchDetailView';
import {
  jsonLdString,
  matchEventStatus,
  matchPageUrl,
  matchSeoDescription,
  matchSeoTitle,
  OG_IMAGE,
  OG_IMAGE_PATH,
  resolveMatchForPick,
  SITE_NAME,
  teamFullName,
} from '@/lib/seo';
import { polishPickAnalysisFields } from '@/lib/pickLocalized';
import {
  buildMatchSlug,
  hydrateMatchTeams,
  isConsistentMatchForSitemap,
  parseMatchIdFromParam,
} from '@/lib/matchSlug';

export const revalidate = 0;

interface PageProps {
  params: Promise<{ id: string }>;
}

const NOT_FOUND_METADATA: Metadata = {
  title: "找不到賽事",
  robots: { index: false },
};

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  try {
    const { id } = await params;
    const matchId = parseMatchIdFromParam(id);
    if (matchId == null) {
      return NOT_FOUND_METADATA;
    }

    const snapshot = await loadSnapshot();
    const pick = pickForMatch(snapshot, matchId);

    if (!pick) {
      return NOT_FOUND_METADATA;
    }

    const match = hydrateMatchTeams(resolveMatchForPick(pick, snapshot), snapshot);
    const awayName = teamFullName(match.away_team, "客隊");
    const homeName = teamFullName(match.home_team, "主隊");
    const date = typeof match.date === "string" ? match.date : "";
    const title = matchSeoTitle(awayName, homeName, date);
    const description = matchSeoDescription(awayName, homeName, date, match, pick as Record<string, unknown>);
    const canonicalSlug = buildMatchSlug(match, matchId);
    const url = matchPageUrl(canonicalSlug);
    const consistent = isConsistentMatchForSitemap(pick, snapshot);

    return {
      title,
      description,
      alternates: {
        canonical: `/match/${canonicalSlug}`,
      },
      openGraph: {
        type: "website",
        locale: "zh_TW",
        url,
        siteName: SITE_NAME,
        title,
        description,
        images: [OG_IMAGE],
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
        images: [OG_IMAGE_PATH],
      },
      ...(consistent ? {} : { robots: { index: false, follow: true } }),
    };
  } catch {
    return NOT_FOUND_METADATA;
  }
}

export default async function MatchDetail({ params }: PageProps) {
  const { id } = await params;
  const matchId = parseMatchIdFromParam(id);
  if (matchId == null) {
    return notFound();
  }

  const snapshot = await loadSnapshot();
  const pick = pickForMatch(snapshot, matchId);

  if (!pick) {
    return notFound();
  }

  const match = hydrateMatchTeams(resolveMatchForPick(pick, snapshot), snapshot);
  if (
    !match.home_team ||
    !match.away_team ||
    !match.home_team.code ||
    !match.away_team.code ||
    !match.home_team.full_name ||
    !match.away_team.full_name
  ) {
    return notFound();
  }
  const awayName = teamFullName(match.away_team, "客隊");
  const homeName = teamFullName(match.home_team, "主隊");
  const canonicalSlug = buildMatchSlug(match, matchId);
  const eventJsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "SportsEvent",
    name: `${awayName} at ${homeName}`,
    sport: "Basketball",
    homeTeam: {
      "@type": "SportsTeam",
      name: homeName,
    },
    awayTeam: {
      "@type": "SportsTeam",
      name: awayName,
    },
    eventStatus: matchEventStatus(match.status),
    url: matchPageUrl(canonicalSlug),
  };

  if (typeof match.start_time === "string" && match.start_time.trim()) {
    eventJsonLd.startDate = match.start_time;
  }

  const viewPick = polishPickAnalysisFields({
    ...pick,
    matches: {
      ...(typeof pick.matches === "object" && pick.matches ? pick.matches : {}),
      ...match,
    },
  });

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(eventJsonLd) }}
      />
      <MatchDetailView pick={viewPick} />
    </>
  );
}
