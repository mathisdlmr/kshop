import type { Metadata } from 'next';
import Link from 'next/link';
import { Badge } from '../../components/badge';
import { CheckoutForm } from '../../components/checkout-form';
import { Quantity } from '../../components/quantity';
import { getCart, getProductsById } from '../../lib/api';
import { type CartLine, getProblem, maxQuantity } from '../../lib/cart';
import { euros } from '../../lib/format';

export const metadata: Metadata = { title: 'Panier' };

export default async function CartPage() {
  const cart = await getCart();
  const products = await getProductsById([...cart.keys()]);
  const lines = [...cart].map(([productId, quantity]) => {
    return { productId, quantity, product: products.find(({ id }) => id === productId) };
  });
  const totalCents = lines.reduce((sum, line) => sum + priceOf(line), 0);
  return (
    <div className="wrap page">
      {/* Gets the focus when a line is removed. */}
      <h1 tabIndex={-1}>Panier</h1>
      <CheckoutForm
        cart={{
          lines: lines.map(({ productId, quantity }) => ({ productId, quantity })),
          totalCents,
        }}
        blocked={lines.some((line) => getProblem(line))}
      >
        <ul>
          {lines.map((line) => (
            <Line key={line.productId} line={line} />
          ))}
        </ul>
      </CheckoutForm>
    </div>
  );
}

function priceOf({ product, quantity }: CartLine) {
  return (product?.priceCents ?? 0) * quantity;
}

function Line({ line }: { line: CartLine }) {
  const { productId, quantity, product } = line;
  const name = product?.name ?? 'Carte retirée du catalogue';
  const problem = getProblem(line);
  return (
    <li className="line">
      {product && <img src={product.imageUrl} width="600" height="825" alt="" />}
      <div>
        <h2>
          <Link href={`/products/${productId}`} prefetch={false}>
            {name}
          </Link>
        </h2>
        {product && <Badge product={product} />}
        {problem && <span className="stock out">{problem}</span>}
      </div>
      <Quantity
        productId={productId}
        name={name}
        quantity={quantity}
        max={maxQuantity(product)}
        withTrash
      />
      <span className="price">{euros(priceOf(line))}</span>
    </li>
  );
}
