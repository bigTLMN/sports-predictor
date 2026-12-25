'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { format, addDays, subDays, isValid, parseISO } from 'date-fns';
import { useTransition, useRef } from 'react';
import { useI18n } from '@/lib/i18n';
import { formatNavDate, formatNavWeekday } from '@/lib/displayTime';
import { trackEvent } from '@/lib/analytics';

export default function DateNavigator({ currentDate: currentDateProp }: { currentDate?: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { t, locale } = useI18n();
  const [isPending, startTransition] = useTransition();
  const dateInputRef = useRef<HTMLInputElement>(null);

  const dateParam = searchParams.get('date');
  const sourceDate = dateParam || currentDateProp;
  const parsed = sourceDate ? parseISO(`${sourceDate}T12:00:00`) : new Date();
  const currentDate = isValid(parsed) ? parsed : new Date();
  const currentDateStr = format(currentDate, 'yyyy-MM-dd');

  const handleNavigation = (direction: 'prev' | 'next') => {
    const newDate = direction === 'prev' ? subDays(currentDate, 1) : addDays(currentDate, 1);
    const dateStr = format(newDate, 'yyyy-MM-dd');

    trackEvent({ event: 'date_navigate', target: direction });
    startTransition(() => {
      router.push(`/?date=${dateStr}`);
    });
  };

  const handleDateSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const dateStr = e.target.value;
    if (dateStr) {
      trackEvent({ event: 'date_navigate', target: dateStr });
      startTransition(() => {
        router.push(`/?date=${dateStr}`);
      });
    }
  };

  const openDatePicker = () => {
    const input = dateInputRef.current;
    if (!input) return;

    try {
      if (typeof (input as HTMLInputElement & { showPicker?: () => void }).showPicker === 'function') {
        (input as HTMLInputElement & { showPicker: () => void }).showPicker();
      } else {
        input.focus();
      }
    } catch (error) {
      console.error("Browser doesn't support showPicker", error);
    }
  };

  return (
    <div className="flex items-center justify-between px-3 py-2 bg-white rounded-xl border border-slate-200 dark:bg-[#0D1117] dark:border-slate-800 relative">
      <button
        type="button"
        onClick={() => handleNavigation('prev')}
        disabled={isPending}
        aria-label={t('nav.prevDay')}
        className={`relative z-20 p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 rounded-lg transition-all ${isPending ? 'opacity-30' : ''}`}
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M15 19l-7-7 7-7"></path></svg>
      </button>

      <div
        onClick={openDatePicker}
        className={`relative group cursor-pointer text-center select-none transition-opacity duration-200 flex-1 ${isPending ? 'opacity-50' : 'opacity-100'}`}
      >
        <div className="text-base font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest group-hover:text-orange-500 transition-colors">
          {formatNavWeekday(currentDateStr, locale)}
        </div>

        <div className="text-lg sm:text-2xl font-black text-slate-900 dark:text-white tracking-tight flex items-center justify-center gap-2 whitespace-nowrap">
          {formatNavDate(currentDateStr, locale)}
          <svg className="w-4 h-4 text-slate-500 group-hover:text-orange-500 transition-colors" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M19 9l-7 7-7-7"></path></svg>
        </div>
        <div className="mt-1 text-xs font-bold text-slate-500 dark:text-slate-400">
          {t('nav.taipeiDate')}
        </div>

        <input
          ref={dateInputRef}
          type="date"
          value={currentDateStr}
          onChange={handleDateSelect}
          aria-label={t('nav.pickDate')}
          className="absolute inset-0 w-[200px] mx-auto opacity-0 z-10 cursor-pointer"
        />
      </div>

      <button
        type="button"
        onClick={() => handleNavigation('next')}
        disabled={isPending}
        aria-label={t('nav.nextDay')}
        className={`relative z-20 p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 rounded-lg transition-all ${isPending ? 'opacity-30' : ''}`}
      >
        <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M9 5l7 7-7 7"></path></svg>
      </button>
    </div>
  );
}
