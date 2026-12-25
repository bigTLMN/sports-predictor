import type { Metadata } from "next";
import {
  loadSnapshot,
  latestTaipeiDate,
  matchesOnTaipeiDate,
  historyPicks,
} from '@/lib/snapshot.mjs';
import DateNavigator from './components/DateNavigator';
import HomeMarketBoard from './components/HomeMarketBoard';
import Footer from './components/Footer';
import AppearanceSwitch from './components/AppearanceSwitch';
import MemberSlot from './components/MemberSlot';
import HomeIntro from './components/HomeIntro';
import HomeHeroCopy from './components/HomeHeroCopy';
import HomePerformanceStrip from './components/HomePerformanceStrip';
import RetentionCta from './components/RetentionCta';
import { formatInTimeZone } from 'date-fns-tz';
import { jsonLdString, SITE_NAME, SITE_URL } from '@/lib/seo';
import { calculatePerformance } from '@/lib/performance';
import { toHomeMatchPickDto } from '@/lib/homePickDto';

const homePerformanceBySnapshot = new WeakMap<
  object,
  ReturnType<typeof calculatePerformance>
>();

function getHomePerformance(snapshot: object) {
  const cached = homePerformanceBySnapshot.get(snapshot);
  if (cached) return cached;
  const performance = calculatePerformance(
    historyPicks(snapshot as Parameters<typeof historyPicks>[0])
  );
  homePerformanceBySnapshot.set(snapshot, performance);
  return performance;
}

// 強制動態渲染，確保每次進來都會重新跑邏輯
export const dynamic = 'force-dynamic';
export const revalidate = 0;

export const metadata: Metadata = {
  alternates: {
    canonical: `${SITE_URL}/`,
  },
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;

  const now = new Date();
  const todayStr = formatInTimeZone(now, 'Asia/Taipei', 'yyyy-MM-dd');

  const snapshot = await loadSnapshot();

  const dateParam = Array.isArray(params.date)
    ? params.date[0]
    : typeof params.date === 'string'
      ? params.date
      : undefined;
  const targetDate = dateParam || latestTaipeiDate(snapshot, todayStr) || todayStr;

  const matches = matchesOnTaipeiDate(snapshot, targetDate);
  const matchIds = matches.map((m) => m.id);

  let picksMap = new Map();
  if (matchIds.length > 0) {
    snapshot.picks
      .filter((p) => matchIds.includes(p.match_id))
      .forEach((p) => {
        picksMap.set(p.match_id, p);
      });
  }

  const homePicks = matches.map((match: any) => {
    const prediction = picksMap.get(match.id) || {};
    return toHomeMatchPickDto({ ...prediction, matches: match, match_id: match.id });
  });

  const performance = getHomePerformance(snapshot);
  const performanceSummary = {
    spreadWins: performance.spread.wins,
    spreadLosses: performance.spread.losses,
    spreadWinRate: performance.spread.winRate,
    totalWins: performance.total.wins,
    totalLosses: performance.total.losses,
    totalWinRate: performance.total.winRate,
    dateRangeStart: performance.dateRange.start,
    dateRangeEnd: performance.dateRange.end,
  };

  const websiteJsonLd = {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: SITE_NAME,
    url: SITE_URL,
    inLanguage: "zh-Hant",
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-100 text-slate-900 dark:bg-gradient-to-b dark:from-[#1F2937] dark:to-[#030712] dark:text-white font-sans flex flex-col tracking-tight font-medium">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(websiteJsonLd) }}
      />
      <div className="h-[3px] w-full bg-gradient-to-r from-[#855e23] via-[#dfbd69] to-[#855e23] shadow-[0_0_12px_#dfbd69] brightness-110" />
      
      <main className="flex-1 p-4 md:p-8 bg-[radial-gradient(circle_at_top,rgba(255,165,0,0.05)_0%,transparent_50%)]">
        <div className="w-full max-w-3xl mx-auto">
          
          {/* Hero Banner */}
          <div className="relative mb-4 overflow-hidden rounded-2xl border-t-2 border-white/40 bg-[#0D1117] shadow-[0_0_40px_rgba(223,189,105,0.3)] [animation:aurora_4s_ease-in-out_infinite]">
            <img
              src="/cover.png"
              className="absolute inset-0 hidden h-full w-full object-cover mix-blend-color-burn opacity-50 saturate-150 sepia-[.50] sm:block"
              alt=""
            />
            <div className="relative z-10 flex min-h-48 flex-col p-4 pt-3 md:min-h-60 md:p-10">
              <div className="flex flex-nowrap items-center justify-end gap-2">
                <AppearanceSwitch compact />
                <MemberSlot />
              </div>
              <HomeHeroCopy />
            </div>
          </div>

          <HomePerformanceStrip summary={performanceSummary} />

          <div className="mb-4">
            <div className="bg-white rounded-xl p-1 border-2 border-slate-200 dark:bg-[#0D1117] dark:border-slate-200/20">
              <DateNavigator currentDate={targetDate} />
            </div>
          </div>

          <HomeMarketBoard picks={homePicks} />

          <div className="mt-8">
            <HomeIntro />
          </div>

          <RetentionCta />
        </div>
      </main>
      <Footer />
    </div>
  );
}
