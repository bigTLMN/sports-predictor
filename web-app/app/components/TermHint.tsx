'use client';

import { useId, useState } from 'react';
import { useI18n } from '@/lib/i18n';

export default function TermHint({ text }: { text: string }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const id = useId();

  return (
    <span className="relative inline-flex align-middle">
      <button
        type="button"
        className="ml-1 inline-flex h-5 w-5 items-center justify-center rounded-full border border-slate-300 bg-white text-[11px] font-black text-slate-700 dark:border-slate-500 dark:bg-slate-800 dark:text-slate-100"
        aria-label={t('term.hint')}
        aria-expanded={open}
        aria-controls={id}
        title={text}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          setOpen((v) => !v);
        }}
      >
        i
      </button>
      {open ? (
        <span
          id={id}
          role="tooltip"
          className="absolute left-1/2 top-6 z-30 w-56 -translate-x-1/2 rounded-lg border border-slate-200 bg-white p-2 text-left text-xs font-medium leading-relaxed text-slate-700 shadow-sm dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100"
        >
          {text}
        </span>
      ) : null}
    </span>
  );
}
