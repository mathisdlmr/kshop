import type { Metadata } from 'next';
import { Rethink_Sans } from 'next/font/google';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { AutoRefresh } from '../components/auto-refresh';
import { Icon } from '../components/icon';
import { getOrders, getUser, loginUrl } from '../lib/api';
import { isOpen } from '../lib/order';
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

// How many of the last orders are in progress. Undefined if order
// does not answer: the shop stays open, and AutoRefresh asks again.
async function countOpenOrders() {
  try {
    return (await getOrders(1)).orders.filter(isOpen).length;
  } catch (error) {
    console.warn('page shown without the number of orders:', error);
    return undefined;
  }
}

export default async function Layout({ children }: { children: ReactNode }) {
  const { name, colors } = await getTheme();
  const user = await getUser();
  const openOrders = user ? await countOpenOrders() : 0;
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
            {user ? (
              <nav aria-label="Compte">
                <Link className="nav" href="/orders">
                  <Icon name="orders" />
                  Commandes
                  {!!openOrders && (
                    <b>
                      {openOrders} <span className="sr">en cours</span>
                    </b>
                  )}
                </Link>
                <span className="email">{user.email}</span>
                <form action="/api/auth/logout" method="post">
                  <button className="nav">Se déconnecter</button>
                </form>
              </nav>
            ) : (
              // Not a <Link>: Next.js would load it in advance, and start a login.
              <a className="nav" href={loginUrl('/')}>
                Se connecter
              </a>
            )}
            {openOrders !== 0 && <AutoRefresh />}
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
