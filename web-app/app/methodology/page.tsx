import type { Metadata } from "next";
import {
  jsonLdString,
  OG_IMAGE,
  OG_IMAGE_PATH,
  SITE_NAME,
  SITE_URL,
} from "@/lib/seo";
import MethodologyView from "./MethodologyView";

const PAGE_PATH = "/methodology";
const PAGE_URL = `${SITE_URL}${PAGE_PATH}`;
const PAGE_TITLE = "方法與資料來源｜NBA 盤口來源與 B+ 模型說明";
const PAGE_DESCRIPTION =
  "EdgeAnalytics 方法與資料來源：說明 ESPN 盤口與賽程、NBA 官方傷兵報告、Kaggle 歷史統計、更新排程，以及 B+ 模型的賽前特徵、信心分數與同口徑淨勝差。內容僅供研究參考，不構成投注建議。";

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

export default function MethodologyPage() {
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
        name: "方法與資料來源",
        item: PAGE_URL,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLdString(breadcrumbJsonLd) }}
      />
      <MethodologyView />
    </>
  );
}
