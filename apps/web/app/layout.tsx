import type { Metadata } from 'next';
import { Rethink_Sans } from 'next/font/google';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { getTheme } from '../lib/theme';
import './globals.css';

// The theme is chosen when the server starts, not when the image is built.
export const dynamic = 'force-dynamic';

// Downloaded during the build and served by the shop: the browser never calls Google.
const font = Rethink_Sans({ subsets: ['latin', 'latin-ext'] });

export async function generateMetadata(): Promise<Metadata> {
  const { name, tagline } = await getTheme();
  return { title: { default: name, template: `%s | ${name}` }, description: tagline };
}

export default async function Layout({ children }: { children: ReactNode }) {
  const { name, colors } = await getTheme();
  // "primary" becomes the CSS variable --primary.
  const variables = Object.fromEntries(Object.entries(colors).map(([k, v]) => [`--${k}`, v]));
  return (
    <html lang="fr" className={font.className} style={variables as CSSProperties}>
      <body>
        <header>
          <div className="wrap">
            <Link className="logo" href="/">
              {name}
            </Link>
          </div>
        </header>
        <main>{children}</main>
        <footer>
          <div className="wrap">Boutique de démonstration : rien n’est vraiment en vente.</div>
        </footer>
      </body>
    </html>
  );
}
