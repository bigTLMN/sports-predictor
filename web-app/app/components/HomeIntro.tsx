'use client';

import { useI18n } from '@/lib/i18n';
import Glossary from './Glossary';

export default function HomeIntro() {
  const { t } = useI18n();
  return (
    <section className="mb-6 rounded-2xl border border-slate-200 bg-white p-4 text-slate-800 dark:border-slate-800 dark:bg-[#161b22] dark:text-slate-100 sm:p-5">
      <p className="text-sm leading-relaxed sm:text-base">{t('home.intro')}</p>
      <h2 className="mt-3 text-sm font-black">{t('home.howTitle')}</h2>
      <ol className="mt-2 space-y-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
        <li>{t('home.how1')}</li>
        <li>{t('home.how2')}</li>
        <li>{t('home.how3')}</li>
      </ol>
      <Glossary />
    </section>
  );
}
