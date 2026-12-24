export type GuardFacts = {
  profile_through?: string | null;
  rows?: Array<{ key?: string; avg?: number | null }>;
  projection?: {
    model_margin?: number;
    market_margin?: number;
    edge?: number;
    market_line?: number | null;
    model_line?: number | null;
  };
};

const PROFILE_HEADERS = new Set(['## 數據體質', '## Statistical Profile']);
const CONCLUSION_HEADERS = new Set(['## 結論', '## The Call']);
const EDGE_TOLERANCE = 1e-6;
const LEAGUE_NET_TOLERANCE = 0.5;
const BLOCKED_CONCLUSION_ZH = '盤口與模型淨勝差無法對齊，本段不顯示讓分數字。';
const BLOCKED_CONCLUSION_EN = 'The posted line and model margin do not reconcile, so spread numbers are withheld.';

export function seasonStartDate(matchDate: string): string {
  const iso = String(matchDate || '').slice(0, 10);
  const year = Number(iso.slice(0, 4));
  const month = Number(iso.slice(5, 7));
  const startYear = month >= 10 ? year : year - 1;
  return `${startYear}-10-01`;
}

export function isProfileCurrentSeason(
  facts: GuardFacts | null | undefined,
  matchDate: string | null | undefined
): boolean {
  if (!facts || !matchDate) return false;
  const through = facts.profile_through;
  const day = String(matchDate).slice(0, 10);
  if (!through || through < seasonStartDate(day) || through >= day) return false;
  const net = (facts.rows ?? []).find((row) => row.key === 'net');
  if (net && net.avg != null && Math.abs(Number(net.avg)) > LEAGUE_NET_TOLERANCE) return false;
  return true;
}

function almostEqual(left: number, right: number): boolean {
  return Math.abs(left - right) <= EDGE_TOLERANCE;
}

export function isProjectionEdgeConsistent(facts: GuardFacts | null | undefined): boolean {
  const proj = facts?.projection;
  if (!proj) return true;
  if (
    proj.model_margin != null &&
    proj.market_margin != null &&
    proj.edge != null &&
    !almostEqual(proj.model_margin - proj.market_margin, proj.edge)
  ) {
    return false;
  }
  if (proj.market_line != null) {
    if (proj.market_margin == null || !almostEqual(proj.market_line + proj.market_margin, 0)) {
      return false;
    }
  }
  if (proj.model_line != null) {
    if (proj.model_margin == null || !almostEqual(proj.model_line + proj.model_margin, 0)) {
      return false;
    }
  }
  if (proj.market_line != null && proj.model_line != null) {
    if (proj.edge == null || !almostEqual(proj.market_line - proj.model_line, proj.edge)) {
      return false;
    }
  }
  return true;
}

export function stripStatisticalProfile(text: string): string {
  if (!text) return text;
  const kept: string[] = [];
  let skipping = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      skipping = PROFILE_HEADERS.has(line.trim());
      if (skipping) continue;
    }
    if (!skipping) kept.push(line);
  }
  return kept.join('\n');
}

function signed(value: number): string {
  const rounded = Number(value).toFixed(1);
  return Number(value) > 0 ? `+${rounded}` : rounded;
}

function isLegacyMixedSignLine(line: string): boolean {
  const zh =
    line.includes('市場開') &&
    line.includes('模型估') &&
    line.includes('與盤口差') &&
    !line.includes('同口徑淨勝差');
  const en =
    line.includes('The market has') &&
    line.includes('Our projection is') &&
    line.includes('a gap of') &&
    !line.includes('same-convention margin edge');
  return zh || en;
}

function isCoverConversionLine(line: string): boolean {
  return (
    line.includes('過盤機率') ||
    line.includes('分的優勢等於') ||
    line.includes('分的差距等於') ||
    line.includes('chance of covering') ||
    line.includes('-point edge') ||
    line.includes('-point gap')
  );
}

function isConclusionNumberLine(line: string): boolean {
  return (
    isLegacyMixedSignLine(line) ||
    isCoverConversionLine(line) ||
    line.includes('市場開') ||
    line.includes('模型預測') ||
    line.includes('模型估') ||
    line.includes('同口徑淨勝差') ||
    line.includes('The market has') ||
    line.includes('Our model projects') ||
    line.includes('Our projection is') ||
    line.includes('same-convention margin edge')
  );
}

function sameConventionReplacement(facts: GuardFacts | null | undefined, zh: boolean): string | null {
  const proj = facts?.projection;
  if (!proj || proj.model_margin == null || proj.market_margin == null || proj.edge == null) return null;
  if (!isProjectionEdgeConsistent(facts)) return null;
  if (zh) {
    return `同口徑淨勝差 ${signed(proj.edge)} 分（${signed(proj.model_margin)} − (${signed(proj.market_margin)})）。`;
  }
  return `same-convention margin edge of ${signed(proj.edge)} points (${signed(proj.model_margin)} - (${signed(proj.market_margin)})).`;
}

export function stripUnsafeConclusion(text: string, facts: GuardFacts | null | undefined): string {
  if (!text) return text;
  const projectionOk = isProjectionEdgeConsistent(facts);
  const kept: string[] = [];
  let inConclusion = false;
  let zh = false;
  let replaced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('## ')) {
      inConclusion = CONCLUSION_HEADERS.has(line.trim());
      zh = line.trim() === '## 結論';
      kept.push(line);
      continue;
    }
    const unsafe =
      inConclusion && (isLegacyMixedSignLine(line) || (!projectionOk && isConclusionNumberLine(line)));
    if (unsafe) {
      if (!replaced) {
        const replacement = projectionOk
          ? sameConventionReplacement(facts, zh)
          : zh
            ? BLOCKED_CONCLUSION_ZH
            : BLOCKED_CONCLUSION_EN;
        if (replacement) kept.push(replacement);
        replaced = true;
      }
      continue;
    }
    kept.push(line);
  }
  return kept.join('\n');
}

export function guardAnalysisText(
  text: string,
  facts: GuardFacts | null | undefined,
  matchDate: string | null | undefined
): string {
  const withoutStaleProfile = isProfileCurrentSeason(facts, matchDate)
    ? text
    : stripStatisticalProfile(text);
  return stripUnsafeConclusion(withoutStaleProfile, facts);
}
