'use client';

import Link from 'next/link';
import { useI18n } from '@/lib/i18n';

export default function HistoryLink({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  return (
    <Link
      href="/performance"
      className={`inline-flex items-center text-sm font-black tracking-wide text-orange-600 hover:text-orange-500 dark:text-orange-400 dark:hover:text-orange-300 ${className}`}
    >
      {t('home.historyLink')}
    </Link>
  );
}
