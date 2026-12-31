'use client'; // Runs in the browser: Next.js keeps the header when the page changes.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon';

interface Props {
  href: string;
  icon: IconName;
  text: string;
  children?: ReactNode; // a number
}

// A link of the header, in another colour when it leads to the current page.
export function NavLink({ href, icon, text, children }: Props) {
  const current = usePathname().startsWith(href);
  return (
    <Link className="nav" href={href} aria-current={current ? 'page' : undefined}>
      <Icon name={icon} />
      <span className="text">{text}</span>
      {children}
    </Link>
  );
}
