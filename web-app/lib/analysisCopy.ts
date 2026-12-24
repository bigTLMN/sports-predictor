import type { Locale } from './locale-catalog';

const HEADING_ZH: Record<string, string> = {
  'The Call': '結論',
  'Season So Far': '本季至今',
  'Statistical Profile': '數據體質',
  'Schedule & Rest': '賽程與休息',
  'Model Track Record': '模型本季戰績',
  'What Could Go Wrong': '風險',
  Total: '大小分',
};

/** Rewrite stored analysis copy for display. Never changes numbers. */
export function polishAnalysisCopy(text: string, locale: Locale): string {
  if (!text) return text;
  let out = text.replace(
    /Converted with measured from (\d+) games this season/g,
    'Using the typical spread of results measured from $1 games this season'
  );
  out = out.replace(
    /Converted with the long-run /g,
    'Using the long-run '
  );
  out = out.replace(
    /Using the typical spread of results the long-run /g,
    'Using the long-run '
  );
  out = out.replace(
    /以本季 (\d+) 場實際結果量得換算/g,
    '依本季 $1 場實際結果量得的典型分差換算'
  );
  out = out.replace(
    /採 NBA 長期結果相對盤口的 ([\d.]+) 分標準差換算/g,
    '依 NBA 長期結果相對盤口的 $1 分標準差換算'
  );

  if (locale === 'zh-TW') {
    out = out.replace(/^## (.+)$/gm, (_, heading: string) => {
      const trimmed = heading.trim();
      if (HEADING_ZH[trimmed]) return `## ${HEADING_ZH[trimmed]}`;
      const total = /^Total:\s*(OVER|UNDER)\s+([\d.]+)$/i.exec(trimmed);
      if (total) {
        const side = total[1].toUpperCase() === 'OVER' ? '大分' : '小分';
        return `## 大小分：${side} ${total[2]}`;
      }
      return `## ${trimmed}`;
    });
  }
  return out;
}
