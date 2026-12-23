'use client'; // Runs in the browser: it reacts to a click.

import type { ReactNode } from 'react';

// A <details> that closes when one of its links is followed. Next.js changes page without
// reloading, so on a phone the open list would stay above the cards.
export function ClosingDetails({ children }: { children: ReactNode }) {
  return (
    <details
      className="filters"
      onClick={(event) => {
        if ((event.target as Element).closest('a')) event.currentTarget.open = false;
      }}
    >
      {children}
    </details>
  );
}
