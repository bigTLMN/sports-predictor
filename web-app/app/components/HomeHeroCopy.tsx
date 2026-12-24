'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';

export default function HomeHeroCopy() {
  const { t } = useI18n();
  return (
    <>
      <Link href="/" className="group mt-3 flex flex-1 flex-col justify-end">
        <h1 className="text-4xl sm:text-5xl md:text-7xl font-black tracking-tight leading-none uppercase text-white group-hover:text-orange-100 transition-colors">
          EDGE <span className="text-orange-400 group-hover:text-orange-300">ANALYTICS</span>
        </h1>
        <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
          <p className="bg-orange-500 text-black font-black px-3 py-1 text-sm uppercase tracking-tighter group-hover:bg-orange-400 transition-colors">
            {t('home.badge')}
          </p>
          <p className="text-slate-300 font-bold text-sm tracking-widest uppercase sm:border-l sm:border-slate-700 sm:pl-3 group-hover:text-slate-200 transition-colors">
            {t('home.badgeSub')}
          </p>
        </div>
      </Link>
      <div className="mt-3 flex flex-nowrap items-center gap-3 text-sm font-black text-slate-200">
        <Link href="/performance" className="whitespace-nowrap hover:text-orange-300">
          {t('home.quickPerformance')}
        </Link>
        <Link href="/methodology" className="whitespace-nowrap hover:text-orange-300">
          {t('home.quickMethodology')}
        </Link>
      </div>
    </>
  );
}
