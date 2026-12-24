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
    const snapshot = await loadSnapshot();
    const pick = pickForMatch(snapshot, id);

    if (!pick) {
      return NOT_FOUND_METADATA;
    }

    const match = resolveMatchForPick(pick, snapshot);
    const awayName = teamFullName(match.away_team, "客隊");
    const homeName = teamFullName(match.home_team, "主隊");
    const date = typeof match.date === "string" ? match.date : "";
    const title = matchSeoTitle(awayName, homeName, date);
    const description = matchSeoDescription(awayName, homeName, date, match, pick);
    const url = matchPageUrl(id);

    return {
      title,
      description,
      alternates: {
        canonical: `/match/${id}`,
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
    };
  } catch {
    return NOT_FOUND_METADATA;
  }
}

export default async function MatchDetail({ params }: PageProps) {
  const { id } = await params;

  const snapshot = await loadSnapshot();
  const pick = pickForMatch(snapshot, id);

  if (!pick) {
    return notFound();
  }

  const match = resolveMatchForPick(pick, snapshot);
  const awayName = teamFullName(match.away_team, "客隊");
  const homeName = teamFullName(match.home_team, "主隊");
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
    url: matchPageUrl(id),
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
