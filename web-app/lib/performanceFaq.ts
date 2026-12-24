export type PerformanceFaqItem = {
  question: string;
  answer: string;
};

export type PerformanceFaqInput = {
  hasSettled: boolean;
  dateRange: { start: string | null; end: string | null };
  months: string[];
  hasModelVersionStats: boolean;
};

export type PerformanceFaqLocale = "zh-TW" | "en";

function coverageAnswer(input: PerformanceFaqInput, locale: PerformanceFaqLocale): string {
  const isEn = locale === "en";
  if (!input.hasSettled) {
    return isEn
      ? "There are no settled prediction records, so no date range can be listed."
      : "目前沒有可統計的已結算預測紀錄，因此沒有可列出的資料區間。";
  }
  const start = input.dateRange.start;
  const end = input.dateRange.end;
  if (start && end) {
    const months = input.months.filter(Boolean);
    if (isEn) {
      const monthPart = months.length > 0 ? `, covering months: ${months.join(", ")}` : "";
      return `The actual date range on this page is ${start} to ${end}${monthPart}. Only records that exist in the public snapshot are listed.`;
    }
    const monthPart = months.length > 0 ? `，涵蓋月份：${months.join("、")}` : "";
    return `本頁統計的實際資料區間為 ${start} 至 ${end}${monthPart}。本頁只列出公開預測紀錄中實際存在的資料。`;
  }
  return isEn
    ? "Only records that exist in the public snapshot are listed."
    : "本頁只列出公開預測紀錄中實際存在的資料。";
}

function faqCopy(locale: PerformanceFaqLocale) {
  if (locale === "en") {
    return {
      rateQ: "How is win rate calculated?",
      rateA:
        "Win rate is wins divided by wins plus losses. Tied results are left out of the denominator. Decided games count only settled wins and losses. Spread and total are counted separately.",
      rangeQ: "Which dates are included?",
      versionQ: "Are results split by model version?",
      noVersionQ: "Why are results not split by model version?",
      versionA:
        "Records are grouped by the model version field on each public pick, with spread and total results listed for each version.",
      noVersionA:
        "The public prediction records do not include a model version field, so results are not split by version.",
      futureQ: "Does a past win rate predict future results?",
      futureA: "No. History only describes settled past picks. It does not predict future games.",
      betQ: "Is this betting advice?",
      betA: "No. These figures are for research and game analysis only. They are not betting advice.",
    };
  }
  return {
    rateQ: "勝率如何計算？",
    rateA:
      "勝率是勝場除以勝場加敗場。平手不計入分母。有效場次同樣只計入已經分出勝負的場次。讓分與大小分各自獨立計算。",
    rangeQ: "統計涵蓋哪些期間？",
    versionQ: "統計是否分模型版本？",
    noVersionQ: "為何沒有分模型版本？",
    versionA: "本頁依公開紀錄中的模型版本欄位分組呈現，並列出各版本的讓分與大小分統計。",
    noVersionA: "本頁使用的公開預測紀錄沒有模型版本欄位，因此不分版本呈現。",
    futureQ: "歷史勝率是否代表未來結果？",
    futureA: "否。歷史績效只反映已結算的過往預測紀錄，不代表未來賽事結果。",
    betQ: "本頁數據是否構成投注建議？",
    betA: "否。本頁數據僅供數據研究與賽事分析參考，不構成任何投注建議。",
  };
}

/** Shared FAQ for /performance visible list and FAQPage JSON-LD. */
export function buildPerformanceFaq(
  input: PerformanceFaqInput,
  locale: PerformanceFaqLocale = "zh-TW"
): PerformanceFaqItem[] {
  const resolved: PerformanceFaqLocale = locale === "en" ? "en" : "zh-TW";
  const copy = faqCopy(resolved);
  const versioned = Boolean(input.hasModelVersionStats);
  return [
    {
      question: copy.rateQ,
      answer: copy.rateA,
    },
    {
      question: copy.rangeQ,
      answer: coverageAnswer(input, resolved),
    },
    {
      question: versioned ? copy.versionQ : copy.noVersionQ,
      answer: versioned ? copy.versionA : copy.noVersionA,
    },
    {
      question: copy.futureQ,
      answer: copy.futureA,
    },
    {
      question: copy.betQ,
      answer: copy.betA,
    },
  ];
}

export function performanceFaqInputFromResult(performance: {
  spread: { settled: number };
  total: { settled: number };
  dateRange: { start: string | null; end: string | null };
  byMonth: Array<{ month: string }>;
  byModelVersion: Array<unknown> | null;
}): PerformanceFaqInput {
  return {
    hasSettled: performance.spread.settled > 0 || performance.total.settled > 0,
    dateRange: performance.dateRange,
    months: performance.byMonth.map((row) => row.month),
    hasModelVersionStats:
      Array.isArray(performance.byModelVersion) && performance.byModelVersion.length > 0,
  };
}
