import type { Metadata } from "next";
import { loadSnapshotNode } from "@/lib/snapshotNode.mjs";
import { historyPicks } from "@/lib/snapshot.mjs";
import { calculatePerformance } from "@/lib/performance";
import {
  jsonLdString,
  OG_IMAGE,
  OG_IMAGE_PATH,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo";
import {
  buildPerformanceFaq,
  performanceFaqInputFromResult,
} from "@/lib/performanceFaq";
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
  const snapshot = await loadSnapshotNode();
  const picks = historyPicks({
    ...snapshot,
    picks: Array.isArray(snapshot?.picks) ? snapshot.picks : [],
  });
  const performance = calculatePerformance(picks);
  const faqInput = performanceFaqInputFromResult(performance);
  const faqItems = buildPerformanceFaq(faqInput, "zh-TW");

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
