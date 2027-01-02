import type { Metadata } from 'next';
import { Rethink_Sans } from 'next/font/google';
import Link from 'next/link';
import type { CSSProperties, ReactNode } from 'react';
import { AutoRefresh } from '../components/auto-refresh';
import { Icon } from '../components/icon';
import { NavLink } from '../components/nav-link';
import { SearchBox } from '../components/search-box';
import { findCart, getOrders, getUser } from '../lib/api';
import { loginUrl } from '../lib/format';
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
  const { name, colors, credits = [] } = await getTheme();
  const user = await getUser();
  const cart = await findCart();
  const inCart = [...(cart?.values() ?? [])].reduce((sum, quantity) => sum + quantity, 0);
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
            <NavLink href="/auctions" icon="gavel" text="Enchères" />
            <SearchBox />
            {user ? (
              <nav aria-label="Compte">
                {user.isAdmin && <NavLink href="/admin" icon="sales" text="Ventes" />}
                <NavLink href="/collection" icon="collection" text="Collection" />
                <NavLink href="/orders" icon="orders" text="Commandes">
                  {!!openOrders && (
                    <b>
                      {openOrders} <span className="sr">en cours</span>
                    </b>
                  )}
                </NavLink>
                <NavLink href="/cart" icon="basket" text="Panier">
                  {/* Read aloud when it changes. */}
                  <span role="status">
                    {inCart > 0 ? (
                      <b>
                        {inCart} <span className="sr">dans le panier</span>
                      </b>
                    ) : (
                      cart && <span className="sr">vide</span>
                    )}
                  </span>
                </NavLink>
                {/* The browser opens and closes a "popover" on its own. */}
                <button className="nav" popoverTarget="account">
                  <Icon name="account" />
                  <span className="text">Compte</span>
                </button>
                <div id="account" popover="auto">
                  <p>{user.email}</p>
                  <form action="/api/auth/logout" method="post">
                    <button className="btn">Se déconnecter</button>
                  </form>
                </div>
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
          <div className="wrap">
            <p>Boutique de démonstration : rien n’est vraiment en vente.</p>
            {credits.map(({ text, url }) => (
              <p key={url}>
                <a href={url}>{text}</a>
              </p>
            ))}
          </div>
        </footer>
      </body>
    </html>
  );
}
