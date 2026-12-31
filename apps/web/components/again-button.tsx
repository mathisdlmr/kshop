'use client'; // Runs in the browser: it reacts to a click and calls the gateway.

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { Order } from '../lib/api';
import { saveQuantity } from '../lib/cart';
import { Icon } from './icon';

// Puts the cards of a cancelled order back in the cart, with the quantities of the order.
export function AgainButton({ lines }: Pick<Order, 'lines'>) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function putBack() {
    if (saving) return;
    setSaving(true);
    setError('');
    for (const { productId, quantity } of lines) {
      const message = await saveQuantity('cart', productId, quantity);
      if (message) {
        setError(message);
        setSaving(false);
        router.refresh(); // the first cards may be in the cart
        return;
      }
    }
    router.push('/cart');
    router.refresh(); // the counter of the header
  }

  return (
    <>
      <button type="button" className="link" aria-disabled={saving} onClick={putBack}>
        <Icon name="basket" />
        Remettre dans le panier
      </button>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
