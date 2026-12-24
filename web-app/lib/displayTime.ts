import { format, isValid, parseISO } from 'date-fns';
import { enUS, zhTW } from 'date-fns/locale';
import { formatInTimeZone } from 'date-fns-tz';
import { translateMessage, type Locale } from './locale-catalog';

export const DISPLAY_TZ = 'Asia/Taipei';
const NBA_TZ = 'America/New_York';

function dateFnsLocale(locale: Locale) {
  return locale === 'zh-TW' ? zhTW : enUS;
}

function calendarDate(yyyyMmDd: string): Date | null {
  const parsed = parseISO(`${yyyyMmDd}T12:00:00`);
  return isValid(parsed) ? parsed : null;
}

function parseInstant(startTime: string | null | undefined): Date | null {
  if (!startTime) return null;
  const instant = new Date(startTime);
  return Number.isNaN(instant.getTime()) ? null : instant;
}

/** Taipei calendar date for a stored tip-off instant. Does not change stored times. */
export function taipeiDateKey(
  startTime: string | null | undefined,
  fallbackDate?: string | null
): string | null {
  const instant = parseInstant(startTime);
  if (instant) return formatInTimeZone(instant, DISPLAY_TZ, 'yyyy-MM-dd');
  if (typeof fallbackDate === 'string' && fallbackDate.trim()) return fallbackDate.slice(0, 10);
  return null;
}

/** Tip-off clock in Asia/Taipei. Taipei time is primary and labeled. */
export function formatMatchTipoff(
  startTime: string | null | undefined,
  locale: Locale
): string {
  const instant = parseInstant(startTime);
  if (!instant) return '—';
  const clock =
    locale === 'zh-TW'
      ? formatInTimeZone(instant, DISPLAY_TZ, 'HH:mm')
      : formatInTimeZone(instant, DISPLAY_TZ, 'h:mm a');
  return `${clock} ${translateMessage(locale, 'card.tipoffTaipei')}`;
}

export function formatMatchTipoffEt(
  startTime: string | null | undefined,
  locale: Locale
): string {
  const instant = parseInstant(startTime);
  if (!instant) return '';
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
  const instant = parseInstant(startTime);
  if (!instant) return '—';
  const datePart =
    locale === 'zh-TW'
      ? formatInTimeZone(instant, DISPLAY_TZ, 'M月d日', { locale: zhTW })
      : formatInTimeZone(instant, DISPLAY_TZ, 'MMM dd', { locale: enUS });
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
