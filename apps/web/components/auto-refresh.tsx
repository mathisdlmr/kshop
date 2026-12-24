'use client'; // Runs in the browser: it needs a timer.

import { useRouter } from 'next/navigation';
import { useEffect, useTransition } from 'react';

// Asks the server for the current page again, 2 seconds after the last answer, unless the tab is
// hidden. What the visitor typed or chose stays.
export function AutoRefresh() {
  const router = useRouter();
  // True until the answer is there. Asking again meanwhile would cancel a slow answer, forever.
  const [waiting, startTransition] = useTransition();
  useEffect(() => {
    if (waiting) return;
    const timer = setInterval(() => {
      if (!document.hidden) startTransition(() => router.refresh());
    }, 2_000);
    return () => clearInterval(timer);
  }, [router, waiting]);
  return null;
}
