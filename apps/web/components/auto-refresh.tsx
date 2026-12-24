'use client'; // Runs in the browser: it needs a timer.

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

// Asks the server for the current page again every 2 seconds. What the visitor typed or chose stays.
export function AutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 2_000);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}
