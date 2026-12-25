'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';
import { trackEvent } from '@/lib/analytics';

export default function RetentionCta() {
  const { t } = useI18n();

  return (
    <section className="mt-10 rounded-2xl border border-slate-200 bg-white p-5 text-slate-800 shadow-sm dark:border-slate-800 dark:bg-[#161b22] dark:text-slate-100 sm:p-6">
      <h2 className="text-lg font-black tracking-tight sm:text-xl">{t('cta.title')}</h2>
      <p className="mt-2 text-sm leading-relaxed text-slate-600 dark:text-slate-300 sm:text-base">
        {t('cta.body')}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Link
          href="/member/register"
          className="inline-flex items-center rounded-full bg-orange-500 px-4 py-2 text-sm font-black text-black hover:bg-orange-400"
          onClick={() => {
            trackEvent({ event: 'member_cta_click', target: 'register' });
          }}
        >
          {t('cta.register')}
        </Link>
        <Link
          href="/member/login"
          className="inline-flex items-center rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-black text-slate-800 hover:border-orange-400 hover:text-orange-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100 dark:hover:border-orange-400 dark:hover:text-orange-300"
          onClick={() => {
            trackEvent({ event: 'member_cta_click', target: 'login' });
          }}
        >
          {t('cta.login')}
        </Link>
      </div>
      <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2 text-sm font-bold">
        <Link
          href="/performance"
          className="text-orange-600 hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300"
          onClick={() => {
            trackEvent({ event: 'cta_click', target: 'performance' });
          }}
        >
          {t('cta.performance')}
        </Link>
        <Link
          href="/methodology"
          className="text-orange-600 hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300"
          onClick={() => {
            trackEvent({ event: 'cta_click', target: 'methodology' });
          }}
        >
          {t('cta.methodology')}
        </Link>
      </div>
    </section>
  );
}
