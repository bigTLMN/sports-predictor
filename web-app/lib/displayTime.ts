import { format, isValid, parseISO } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';
import { translateMessage, type Locale } from './locale-catalog';

const NBA_TZ = 'America/New_York';

function dateFnsLocale(locale: Locale) {
  return locale === 'zh-TW' ? zhTW : enUS;
}

function calendarDate(yyyyMmDd: string): Date | null {
  const parsed = parseISO(`${yyyyMmDd}T12:00:00`);
  return isValid(parsed) ? parsed : null;
}

/** NBA tip-off in Eastern Time so the clock matches the slate date. */
export function formatMatchTipoff(
  startTime: string | null | undefined,
  locale: Locale
): string {
  if (!startTime) return '—';
  const instant = new Date(startTime);
  if (Number.isNaN(instant.getTime())) return '—';
  const clock =
    locale === 'zh-TW'
      ? formatInTimeZone(instant, NBA_TZ, 'HH:mm')
      : formatInTimeZone(instant, NBA_TZ, 'h:mm a');
  return `${clock} ${translateMessage(locale, 'card.tipoffEt')}`;
}

export function formatMatchTipoffDate(
  startTime: string | null | undefined,
  locale: Locale
): string {
  if (!startTime) return '—';
  const instant = new Date(startTime);
  if (Number.isNaN(instant.getTime())) return '—';
  const datePart =
    locale === 'zh-TW'
      ? formatInTimeZone(instant, NBA_TZ, 'M月d日', { locale: zhTW })
      : formatInTimeZone(instant, NBA_TZ, 'MMM dd', { locale: enUS });
  return `${datePart} • ${formatMatchTipoff(startTime, locale)}`;
}

export function formatNavWeekday(yyyyMmDd: string, locale: Locale): string {
  const date = calendarDate(yyyyMmDd);
  if (!date) return '';
  return format(date, 'EEEE', {
    locale: dateFnsLocale(locale),
  });
}

export function formatNavDate(yyyyMmDd: string, locale: Locale): string {
  const date = calendarDate(yyyyMmDd);
  if (!date) return yyyyMmDd;
  return locale === 'zh-TW'
    ? format(date, 'yyyy年M月d日', { locale: zhTW })
    : format(date, 'MMM dd, yyyy', { locale: enUS });
}
