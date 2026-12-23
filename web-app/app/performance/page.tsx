import type { Metadata } from "next";
import Link from "next/link";
import { loadSnapshot, historyPicks } from "@/lib/snapshot.mjs";
import {
  calculatePerformance,
  type PerformanceLeg,
} from "@/lib/performance";
import {
  jsonLdString,
  OG_IMAGE,
  OG_IMAGE_PATH,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo";
import Footer from "@/app/components/Footer";
import AppearanceSwitch from "@/app/components/AppearanceSwitch";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const PAGE_PATH = "/performance";
const PAGE_URL = `${SITE_URL}${PAGE_PATH}`;
const PAGE_TITLE = "模型歷史績效｜讓分與大小分勝率統計";
const PAGE_DESCRIPTION =
  "EdgeAnalytics 模型歷史績效：依網站公開預測紀錄快照，統計 NBA 讓分 ATS 與大小分 O/U 的勝、敗、平手與勝率。數據僅供研究參考，不構成投注建議。";

export const metadata: Metadata = {
  title: PAGE_TITLE,
  description: PAGE_DESCRIPTION,
  alternates: {
    canonical: PAGE_URL,
  },
  openGraph: {
    type: "website",
    locale: "zh_TW",
    url: PAGE_URL,
    siteName: SITE_NAME,
    title: PAGE_TITLE,
    description: PAGE_DESCRIPTION,
    images: [OG_IMAGE],
  },
  twitter: {
    card: "summary_large_image",
    title: PAGE_TITLE,
    description: PAGE_DESCRIPTION,
    images: [OG_IMAGE_PATH],
  },
};

function formatWinRate(rate: number | null): string {
  if (rate == null || !Number.isFinite(rate)) return "—";
  return `${(Math.round(rate * 1000) / 10).toFixed(1)}%`;
}

function dateRangeLabel(start: string | null, end: string | null): string {
  if (start && end) return `${start} 至 ${end}`;
  return "已結算紀錄缺少比賽日期，無法列出日期區間";
}

function MarketTable({
  caption,
  spread,
  total,
}: {
  caption: string;
  spread: PerformanceLeg;
  total: PerformanceLeg;
}) {
  const rows = [
    { label: "讓分 ATS", leg: spread },
    { label: "大小分 O/U", leg: total },
  ];
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#161b22]">
      <table className="min-w-[36rem] w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-slate-50 text-slate-600 dark:bg-slate-900/60 dark:text-slate-300">
          <tr>
            <th className="px-3 py-3 font-bold whitespace-nowrap">項目</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">勝</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">敗</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">平手</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">有效場次</th>
            <th className="px-3 py-3 font-bold whitespace-nowrap">勝率</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr
              key={row.label}
              className="border-t border-slate-200 dark:border-slate-800"
            >
              <th className="px-3 py-3 font-black whitespace-nowrap text-slate-800 dark:text-slate-100">
                {row.label}
              </th>
              <td className="px-3 py-3 tabular-nums">{row.leg.wins}</td>
              <td className="px-3 py-3 tabular-nums">{row.leg.losses}</td>
              <td className="px-3 py-3 tabular-nums">{row.leg.pushes}</td>
              <td className="px-3 py-3 tabular-nums">{row.leg.decided}</td>
              <td className="px-3 py-3 tabular-nums">{formatWinRate(row.leg.winRate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default async function PerformancePage() {
  const snapshot = await loadSnapshot();
  const picks = historyPicks({
    ...snapshot,
    picks: Array.isArray(snapshot?.picks) ? snapshot.picks : [],
  });
  const performance = calculatePerformance(picks);
  const hasSettled = performance.spread.settled > 0 || performance.total.settled > 0;
  const rangeText = dateRangeLabel(performance.dateRange.start, performance.dateRange.end);
  const monthList = performance.byMonth.map((row) => row.month).join("、");
  const hasModelVersionStats =
    Array.isArray(performance.byModelVersion) && performance.byModelVersion.length > 0;
  const coverageNote = hasSettled
    ? performance.dateRange.start && performance.dateRange.end
      ? `本頁統計的實際資料區間為 ${performance.dateRange.start} 至 ${performance.dateRange.end}${
          monthList ? `，涵蓋月份：${monthList}` : ""
        }；本頁只列出公開預測紀錄中實際存在的資料。`
      : "本頁只列出公開預測紀錄中實際存在的資料。"
    : "目前沒有可統計的已結算預測紀錄";
  const versionNote = hasModelVersionStats
    ? "本頁依公開紀錄中的模型版本欄位分組呈現，並列出分版本的讓分 ATS 與大小分 O/U 統計。"
    : "本頁使用的公開預測紀錄沒有模型版本欄位，因此不分版本呈現。";

  const faqItems = [
    {
      question: "勝率如何計算？",
      answer:
        "勝率等於勝場除以勝場加敗場，也就是勝÷(勝+敗)。平手（PUSH）不計入勝率分母。有效場次同樣只計入已分出勝負的場次。",
    },
    {
      question: "統計涵蓋哪些期間？",
      answer: hasSettled
        ? coverageNote
        : "目前沒有可統計的已結算預測紀錄，因此沒有可列出的資料區間。",
    },
    {
      question: hasModelVersionStats ? "統計是否分模型版本？" : "為何沒有分模型版本？",
      answer: versionNote,
    },
    {
      question: "歷史勝率是否代表未來結果？",
      answer: "否。歷史績效只反映已結算的過往預測紀錄，不代表未來賽事結果。",
    },
    {
      question: "本頁數據是否構成投注建議？",
      answer:
        "否。本頁數據僅供數據研究與賽事分析參考，不構成任何投注建議。",
    },
  ];

  const breadcrumbJsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      {
        "@type": "ListItem",
        position: 1,
        name: "首頁",
        item: `${SITE_URL}/`,
      },
      {
        "@type": "ListItem",
        position: 2,
        name: "模型歷史績效",
        item: PAGE_URL,
      },
    ],
  };

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqItems.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: item.answer,
      },
    })),
  };

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-100 text-slate-900 dark:bg-gradient-to-b dark:from-[#1F2937] dark:to-[#030712] dark:text-white font-sans flex flex-col tracking-tight font-medium">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(breadcrumbJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(faqJsonLd) }}
      />
      <div className="h-[3px] w-full bg-gradient-to-r from-[#855e23] via-[#dfbd69] to-[#855e23] shadow-[0_0_12px_#dfbd69] brightness-110" />

      <main className="flex-1 p-4 md:p-8">
        <div className="w-full max-w-3xl mx-auto space-y-8">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-sm font-bold text-slate-500 dark:text-slate-400">
                <Link href="/" className="hover:text-orange-500 transition-colors">
                  首頁
                </Link>
                <span className="mx-2">/</span>
                <span>模型歷史績效</span>
              </p>
              <h1 className="mt-3 text-3xl sm:text-4xl font-black tracking-tight">
                模型歷史績效
              </h1>
            </div>
            <AppearanceSwitch compact />
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">實際資料日期區間</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {hasSettled ? rangeText : "目前沒有可統計的已結算預測紀錄"}
            </p>
          </section>

          {hasSettled ? (
            <>
              <section className="space-y-3">
                <h2 className="text-lg font-black">總體統計</h2>
                <MarketTable
                  caption="讓分與大小分總體統計"
                  spread={performance.spread}
                  total={performance.total}
                />
              </section>

              <section className="space-y-3">
                <h2 className="text-lg font-black">分月統計</h2>
                {performance.byMonth.length === 0 ? (
                  <p className="text-sm text-slate-600 dark:text-slate-300">
                    已結算紀錄缺少比賽日期，無法依月份分組
                  </p>
                ) : (
                  <div className="space-y-4">
                    {performance.byMonth.map((row) => (
                      <div key={row.month} className="space-y-2">
                        <h3 className="text-base font-black tabular-nums">{row.month}</h3>
                        <MarketTable
                          caption={`${row.month} 讓分與大小分統計`}
                          spread={row.spread}
                          total={row.total}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {hasModelVersionStats && performance.byModelVersion ? (
                <section className="space-y-3">
                  <h2 className="text-lg font-black">分模型版本統計</h2>
                  <div className="space-y-4">
                    {performance.byModelVersion.map((row) => (
                      <div key={row.version} className="space-y-2">
                        <h3 className="text-base font-black">{row.version}</h3>
                        <MarketTable
                          caption={`${row.version} 讓分與大小分統計`}
                          spread={row.spread}
                          total={row.total}
                        />
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </>
          ) : (
            <section className="rounded-2xl border border-dashed border-slate-300 bg-white/80 p-8 text-center dark:border-slate-700 dark:bg-slate-900/40">
              <p className="text-base font-bold text-slate-700 dark:text-slate-200">
                目前沒有可統計的已結算預測紀錄
              </p>
            </section>
          )}

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">資料說明</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              本頁統計來源為網站公開的預測紀錄快照。{versionNote}{" "}
              {hasSettled ? coverageNote : `${coverageNote}。`}
            </p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-4">
            <h2 className="text-lg font-black">常見問題</h2>
            <dl className="space-y-4">
              {faqItems.map((item) => (
                <div key={item.question}>
                  <dt className="font-black text-slate-800 dark:text-slate-100">{item.question}</dt>
                  <dd className="mt-1 text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
                    {item.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900/60 dark:bg-amber-950/30">
            <h2 className="text-lg font-black">免責聲明</h2>
            <p className="mt-2 text-sm sm:text-base leading-relaxed">
              本頁數據僅供數據研究與賽事分析參考，不構成任何投注建議。歷史績效不代表未來結果。
            </p>
          </section>
        </div>
      </main>
      <Footer />
    </div>
  );
}
