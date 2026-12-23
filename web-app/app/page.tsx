import type { Metadata } from "next";
import Link from "next/link";
import {
  loadSnapshot,
  latestDate,
  matchesOnDate,
  historyPicks,
} from '@/lib/snapshot.mjs';
import DateNavigator from './components/DateNavigator';
import StatsDashboard from './components/StatsDashboard';
import HomeMarketBoard from './components/HomeMarketBoard';
import Footer from './components/Footer';
import AppearanceSwitch from './components/AppearanceSwitch';
import { format } from 'date-fns';
import { toZonedTime } from 'date-fns-tz';
import { jsonLdString, SITE_NAME, SITE_URL } from '@/lib/seo';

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

  const timeZone = 'America/New_York';
  const now = new Date();
  const zonedDate = toZonedTime(now, timeZone);
  const todayStr = format(zonedDate, 'yyyy-MM-dd');

  const snapshot = await loadSnapshot();

  const dateParam = Array.isArray(params.date)
    ? params.date[0]
    : typeof params.date === 'string'
      ? params.date
      : undefined;
  const targetDate = dateParam || latestDate(snapshot, todayStr) || todayStr;

  const matches = matchesOnDate(snapshot, targetDate);
  const matchIds = matches.map((m) => m.id);

  let picksMap = new Map();
  if (matchIds.length > 0) {
    snapshot.picks
      .filter((p) => matchIds.includes(p.match_id))
      .forEach((p) => {
        picksMap.set(p.match_id, p);
      });
  }

  const picks = matches.map((match: any) => {
    const prediction = picksMap.get(match.id) || {};
    return { ...prediction, matches: match, match_id: match.id };
  });

  const allHistoryData = historyPicks(snapshot);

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
          <div className="relative mb-8 overflow-hidden rounded-2xl border-t-2 border-white/40 shadow-[0_0_40px_rgba(223,189,105,0.3)] [animation:aurora_4s_ease-in-out_infinite]">
            <img
              src="/cover.png"
              className="absolute inset-0 w-full h-full object-cover mix-blend-color-burn opacity-50 saturate-150 sepia-[.50]"
              alt=""
            />
            <div className="relative z-10 flex min-h-48 flex-col p-4 pt-3 md:min-h-60 md:p-10">
              <div className="flex justify-end">
                <AppearanceSwitch compact />
              </div>
              <a href="/" className="group mt-3 flex flex-1 flex-col justify-end">
                <h1 className="text-4xl sm:text-5xl md:text-7xl font-black tracking-tight leading-none uppercase text-white group-hover:text-orange-100 transition-colors">
                  EDGE <span className="text-orange-400 group-hover:text-orange-300">ANALYTICS</span>
                </h1>
                <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
                  <p className="bg-orange-500 text-black font-black px-3 py-1 text-sm uppercase tracking-tighter group-hover:bg-orange-400 transition-colors">
                    Data Driven
                  </p>
                  <p className="text-slate-300 font-bold text-sm tracking-widest uppercase sm:border-l sm:border-slate-700 sm:pl-3 group-hover:text-slate-200 transition-colors">
                    Systematic Value
                  </p>
                </div>
              </a>
            </div>
          </div>

          <div className="mb-8 ">
            <div className="bg-white rounded-xl p-1 border-2 border-slate-200 dark:bg-[#0D1117] dark:border-slate-200/20">
              <DateNavigator currentDate={targetDate} />
            </div>
          </div>

          <div className="mb-8 relative">
            <div className="absolute -inset-1 bg-orange-500 rounded-2xl blur-2xl opacity-5" />
            <div className="relative">
              <StatsDashboard dailyPicks={picks} historyPicks={allHistoryData || []} />
            </div>
            <p className="mt-3 text-center">
              <Link
                href="/performance"
                className="inline-flex items-center text-sm font-black tracking-wide text-orange-600 hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300"
              >
                模型歷史績效
              </Link>
            </p>
          </div>

          <HomeMarketBoard picks={picks} />
        </div>
      </main>
      <Footer />
    </div>
  );
}
