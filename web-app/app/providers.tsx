'use client';

import { Suspense, useEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { I18nProvider } from '@/lib/i18n';
import { ThemeProvider } from '@/lib/theme';
import { syncQaSessionFlag } from '@/lib/analytics';

function QaSessionSync() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const search = searchParams?.toString() ?? '';

  useEffect(() => {
    syncQaSessionFlag();
  }, [pathname, search]);

  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <I18nProvider>
        <Suspense fallback={null}>
          <QaSessionSync />
        </Suspense>
        {children}
      </I18nProvider>
    </ThemeProvider>
  );
}
