import Link from 'next/link';
import type { Product } from '../lib/api';
import { euros } from '../lib/format';
import { Badge } from './badge';
import { Stock } from './stock';

export function ProductTile({ product }: { product: Product }) {
  // By default Next.js loads every linked page in advance: 24 useless requests per page.
  const link = { href: `/products/${product.id}`, prefetch: false };
  return (
    <article className="card">
      <div className="tile">
        {/* The title below is the same link: keyboards and screen readers need it only once. */}
        <Link className="pic" {...link} tabIndex={-1} aria-hidden="true">
          <img src={product.imageUrl} width="600" height="825" alt="" loading="lazy" />
        </Link>
        <Badge product={product} />
      </div>
      <h3>
        <Link {...link}>{product.name}</Link>
      </h3>
      <small>{product.category}</small>
      {product.available !== null && product.available < 2 && (
        <Stock available={product.available} />
      )}
      <span className="price">{euros(product.priceCents)}</span>
    </article>
  );
}
