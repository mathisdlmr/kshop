import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Product } from '../lib/api';
import { euros } from '../lib/format';
import { maxQuantity } from '../lib/cart';
import { Badge } from './badge';
import { Icon } from './icon';
import { Quantity } from './quantity';
import { Stock } from './stock';

interface Props {
  product: Product;
  quantity?: number; // in the cart; undefined without a cart
  children?: ReactNode; // below the price
}

export function ProductTile({ product, quantity, children }: Props) {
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
      {product.saleMode !== 'auction' && product.available !== null && product.available < 2 && (
        <Stock available={product.available} />
      )}
      <div className="foot">
        {product.saleMode === 'auction' ? (
          <span className="left">
            <Icon name="gavel" />
            Aux enchères
          </span>
        ) : (
          <span className="price">{euros(product.priceCents)}</span>
        )}
        {product.saleMode !== 'auction' && quantity !== undefined && (
          <Quantity
            productId={product.id}
            name={product.name}
            quantity={quantity}
            max={maxQuantity(product)}
          />
        )}
      </div>
      {children}
    </article>
  );
}
