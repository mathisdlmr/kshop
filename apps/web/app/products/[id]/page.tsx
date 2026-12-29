import type { Metadata } from 'next';
import Link from 'next/link';
import { cache, Suspense } from 'react';
import { Badge } from '../../../components/badge';
import { ProductTile } from '../../../components/product-tile';
import { Quantity } from '../../../components/quantity';
import { Stock } from '../../../components/stock';
import { findCart, findRecommendations, getProduct, getUser, type Product } from '../../../lib/api';
import { maxQuantity } from '../../../lib/cart';
import { euros, loginUrl, shopUrl } from '../../../lib/format';
import { getDetails, getTheme } from '../../../lib/theme';

interface Props {
  params: Promise<{ id: string }>;
}

// The title and the page need the same product: ask for it once.
const loadProduct = cache(getProduct);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await loadProduct((await params).id)).name };
}

export default async function ProductPage({ params }: Props) {
  const product = await loadProduct((await params).id);
  const details = getDetails(await getTheme(), product.attributes);
  return (
    <>
      <div className="wrap">
        <nav className="crumbs" aria-label="Fil d’Ariane">
          <Link href="/">Toutes les cartes</Link>
          <Link href={shopUrl({ category: product.category })}>{product.category}</Link>
        </nav>
        <div className="sheet">
          <div className="pic">
            <img src={product.imageUrl} width="600" height="825" alt={`Carte ${product.name}`} />
          </div>
          <div>
            <Badge product={product} />
            <h1>{product.name}</h1>
            {product.description && <p>{product.description}</p>}
            <dl>
              {[{ label: 'Extension', value: product.category }, ...details].map((detail) => (
                <div key={detail.label}>
                  <dt>{detail.label}</dt>
                  <dd>{detail.value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="buy">
            <span className="price">{euros(product.priceCents)}</span>
            {product.saleMode === 'hidden' && <p>Cette carte n’est plus en vente.</p>}
            {product.saleMode === 'direct' && <Purchase product={product} />}
          </div>
        </div>
      </div>
      {/* Sent after the rest of the page, which does not wait for analytics. */}
      <Suspense>
        <BoughtTogether id={product.id} />
      </Suspense>
    </>
  );
}

async function BoughtTogether({ id }: { id: string }) {
  const [products, cart] = await Promise.all([findRecommendations(id), findCart()]);
  if (products.length === 0) return null;
  return (
    <section className="more">
      <div className="wrap">
        <h2>Souvent achetées avec cette carte</h2>
        <div className="grid">
          {products.map((product) => (
            <ProductTile
              key={product.id}
              product={product}
              quantity={cart && (cart.get(product.id) ?? 0)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

async function Purchase({ product }: { product: Product }) {
  const { id, name, available } = product;
  const user = await getUser();
  const cart = await findCart();
  return (
    <>
      {available === null || (user && !cart) ? (
        <p>Cette carte ne peut pas être achetée pour le moment.</p>
      ) : (
        <Stock available={available} />
      )}
      {cart && (
        <>
          <Quantity
            productId={id}
            name={name}
            quantity={cart.get(id) ?? 0}
            max={maxQuantity(product)}
            label="Ajouter au panier"
          />
          <Link href="/cart">Voir le panier</Link>
        </>
      )}
      {!user && !!available && (
        <a className="btn" href={loginUrl(`/products/${id}`)}>
          Se connecter pour acheter
        </a>
      )}
    </>
  );
}
