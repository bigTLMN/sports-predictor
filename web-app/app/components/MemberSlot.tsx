'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';

declare global {
  interface Window {
    TMFMember?: {
      open?: (mode?: string) => void;
      refresh?: () => Promise<unknown>;
    };
  }
}

export default function MemberSlot() {
  const pathname = usePathname();

  useEffect(() => {
    if (window.TMFMember?.refresh) {
      void window.TMFMember.refresh();
    }
  }, [pathname]);

  return <span data-tmf-member-slot="" className="shrink-0 whitespace-nowrap" />;
}
