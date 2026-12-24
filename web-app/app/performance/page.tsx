import type { Metadata } from "next";
import { loadSnapshot, historyPicks } from "@/lib/snapshot.mjs";
import { calculatePerformance } from "@/lib/performance";
import {
  jsonLdString,
  OG_IMAGE,
  OG_IMAGE_PATH,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo";
import PerformanceView from "./PerformanceView";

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

export default async function PerformancePage() {
  const snapshot = await loadSnapshot();
  const picks = historyPicks({
    ...snapshot,
    picks: Array.isArray(snapshot?.picks) ? snapshot.picks : [],
  });
  const performance = calculatePerformance(picks);
  const hasSettled = performance.spread.settled > 0 || performance.total.settled > 0;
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
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(breadcrumbJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(faqJsonLd) }}
      />
      <PerformanceView performance={performance} />
    </>
  );
}
