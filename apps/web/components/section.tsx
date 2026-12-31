'use client'; // Runs in the browser: it remembers whether it started open.

import { type ReactNode, useState } from 'react';

interface Props {
  label: string;
  open: boolean;
  children: ReactNode;
}

// A foldable part of the filters. After the first time, only the visitor opens and closes it:
// removing its last filter must not hide the list that they are using.
export function Section({ label, open, children }: Props) {
  const [startsOpen] = useState(open);
  return (
    <details open={startsOpen}>
      <summary>{label}</summary>
      <nav aria-label={label}>{children}</nav>
    </details>
  );
}
