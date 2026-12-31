import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ProductTile } from '../../../components/product-tile';
import { Quantity } from '../../../components/quantity';
import { findCart, getMissing } from '../../../lib/api';
import { MAX_ADDED } from '../../../lib/cart';
import { cards, collectionUrl } from '../../../lib/format';

export const metadata: Metadata = { title: 'Cartes manquantes' };

interface Props {
  searchParams: Promise<{ category?: string | string[] }>;
}

export default async function MissingPage({ searchParams }: Props) {
  const category = [(await searchParams).category ?? ''].flat()[0];
  if (!category) notFound();
  const [missing, cart] = await Promise.all([getMissing(category), findCart()]);
  return (
    <div className="wrap missing-cards">
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link href={collectionUrl('')}>Ma collection</Link>
        <Link href={collectionUrl(category)}>{category}</Link>
      </nav>
      <h1>
        {/* Read aloud when it changes. */}
        {category} : <span role="status">{cards(missing.length)} à trouver</span>
      </h1>
      {missing.length === 0 && <p className="nothing">Vous avez toutes les cartes en vente.</p>}
      <div className="grid">
        {missing.map((product) => (
          <ProductTile
            key={product.id}
            product={product}
            quantity={cart && (cart.get(product.id) ?? 0)}
          >
            <Quantity
              place="collection"
              productId={product.id}
              name={product.name}
              quantity={0}
              max={MAX_ADDED}
              label="Je l’ai"
            />
          </ProductTile>
        ))}
      </div>
    </div>
  );
}
