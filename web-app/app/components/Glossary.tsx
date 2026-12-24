'use client';

import { useState } from 'react';
import { useI18n } from '@/lib/i18n';

const TERMS = [
  ['glossary.spreadTerm', 'glossary.spreadDef'],
  ['glossary.atsTerm', 'glossary.atsDef'],
  ['glossary.totalTerm', 'glossary.totalDef'],
  ['glossary.minus110Term', 'glossary.minus110Def'],
  ['glossary.coverTerm', 'glossary.coverDef'],
  ['glossary.breakEvenTerm', 'glossary.breakEvenDef'],
  ['glossary.confidenceTerm', 'glossary.confidenceDef'],
] as const;

export default function Glossary({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);

  return (
    <div className={compact ? '' : 'mt-3'}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="text-sm font-black text-orange-600 hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300"
      >
        {t('home.glossary')}
      </button>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="glossary-title"
          onClick={() => setOpen(false)}
        >
          <div
            className="max-h-[80vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-5 text-slate-900 dark:border-slate-700 dark:bg-[#161b22] dark:text-white"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 id="glossary-title" className="text-lg font-black">
                {t('glossary.title')}
              </h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded-lg border border-slate-300 px-3 py-1 text-sm font-bold text-slate-700 dark:border-slate-500 dark:text-slate-100"
              >
                {t('glossary.close')}
              </button>
            </div>
            <dl className="space-y-3">
              {TERMS.map(([term, def]) => (
                <div key={term}>
                  <dt className="font-black">{t(term)}</dt>
                  <dd className="mt-1 text-sm leading-relaxed text-slate-600 dark:text-slate-300">{t(def)}</dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      ) : null}
    </div>
  );
}
