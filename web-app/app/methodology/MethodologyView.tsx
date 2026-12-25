'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import AppearanceSwitch from '@/app/components/AppearanceSwitch';
import MemberSlot from '@/app/components/MemberSlot';
import Footer from '@/app/components/Footer';
import RetentionCta from '@/app/components/RetentionCta';
import { useI18n } from '@/lib/i18n';
import { trackEvent } from '@/lib/analytics';

export default function MethodologyView() {
  const { t } = useI18n();
  useEffect(() => {
    trackEvent({ event: 'methodology_view' });
  }, []);

  return (
    <div className="min-h-screen overflow-x-hidden bg-slate-100 text-slate-900 dark:bg-gradient-to-b dark:from-[#1F2937] dark:to-[#030712] dark:text-white font-sans flex flex-col tracking-tight font-medium">
      <div className="h-[3px] w-full bg-gradient-to-r from-[#855e23] via-[#dfbd69] to-[#855e23] shadow-[0_0_12px_#dfbd69] brightness-110" />

      <main className="flex-1 p-4 md:p-8">
        <div className="w-full max-w-3xl mx-auto space-y-8">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <p className="flex flex-wrap items-center gap-2 text-sm font-bold text-slate-500 dark:text-slate-400">
                <Link href="/" className="whitespace-nowrap hover:text-orange-500 transition-colors">
                  {t('method.home')}
                </Link>
                <span>/</span>
                <Link href="/performance" className="whitespace-nowrap hover:text-orange-500 transition-colors">
                  {t('method.performance')}
                </Link>
                <span>/</span>
                <span className="whitespace-nowrap">{t('method.title')}</span>
              </p>
              <h1 className="mt-3 text-3xl sm:text-4xl font-black tracking-tight">
                {t('method.title')}
              </h1>
            </div>
            <div className="flex shrink-0 flex-nowrap items-center justify-end gap-2">
              <AppearanceSwitch compact />
              <MemberSlot />
            </div>
          </div>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22]">
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {t('method.lead')}
            </p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">{t('method.sourcesTitle')}</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {t('method.sourcesBody')}
            </p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">{t('method.scheduleTitle')}</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {t('method.scheduleBody')}
            </p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">{t('method.modelTitle')}</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {t('method.modelBody')}
            </p>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-[#161b22] space-y-3">
            <h2 className="text-lg font-black">{t('method.confidenceTitle')}</h2>
            <p className="text-sm sm:text-base leading-relaxed text-slate-700 dark:text-slate-200">
              {t('method.confidenceBody')}
            </p>
          </section>

          <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 dark:border-amber-900/60 dark:bg-amber-950/30">
            <h2 className="text-lg font-black">{t('method.disclaimerTitle')}</h2>
            <p className="mt-2 text-sm sm:text-base leading-relaxed">{t('method.disclaimer')}</p>
          </section>

          <RetentionCta />
        </div>
      </main>
      <Footer />
    </div>
  );
}
