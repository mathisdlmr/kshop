import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { BuyForm } from '../../../components/buy-form';
import { Badge } from '../../../components/badge';
import { Stock } from '../../../components/stock';
import { getProduct, getUser, loginUrl, type Product } from '../../../lib/api';
import { euros, shopUrl } from '../../../lib/format';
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
    <div className="wrap">
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link href="/">Toutes les cartes</Link>
        <Link href={shopUrl(product.category)}>{product.category}</Link>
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
  );
}

async function Purchase({ product: { id, priceCents, available } }: { product: Product }) {
  const user = await getUser();
  const login = loginUrl(`/products/${id}`);
  return (
    <>
      {available === null ? (
        <p>Cette carte ne peut pas être achetée pour le moment.</p>
      ) : (
        <Stock available={available} />
      )}
      {user ? (
        <BuyForm
          productId={id}
          priceCents={priceCents}
          available={available ?? 0}
          loginUrl={login}
        />
      ) : (
        !!available && (
          <a className="btn" href={login}>
            Se connecter pour acheter
          </a>
        )
      )}
    </>
  );
}
