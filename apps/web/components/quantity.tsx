'use client'; // Runs in the browser: it reacts to clicks and calls the gateway.

import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { oneLess, type Place, saveQuantity } from '../lib/cart';
import { Icon } from './icon';

interface Props {
  productId: string;
  name: string;
  place?: Place; // the cart by default
  quantity: number;
  max: number;
  label?: string;
  withTrash?: boolean;
}

// "Ajouter", then − X +. The quantity always comes from the server, like the total of the cart and
// the counter of the header: a click saves it, then asks for the page again.
export function Quantity(props: Props) {
  const { productId, name, place = 'cart', quantity, max, label, withTrash } = props;
  // The page of a product has both: their buttons must not have the same names.
  const which = place === 'cart' ? name : `${name}, dans ma collection`;
  const router = useRouter();
  const addButton = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState('');
  // True until the new page is there. A click made meanwhile is ignored.
  const [saving, startTransition] = useTransition();

  function change(next: number) {
    if (saving) return;
    startTransition(async () => {
      const message = await saveQuantity(place, productId, next);
      // React forgets the transition after an await.
      startTransition(() => {
        setError(message);
        router.refresh();
      });
    });
    // The button that has the keyboard focus is about to disappear. In the cart, the whole line is.
    if (next === 0 && withTrash) document.querySelector('h1')?.focus();
    else if (next === 0) addButton.current?.focus();
  }

  if (max < 1 && quantity < 1) return null;
  const full = quantity >= max;
  // aria-disabled and not disabled: a disabled button loses the keyboard focus.
  return (
    <>
      <div
        className={`qty ${place}`}
        role="group"
        aria-label={`${place === 'cart' ? 'Quantité' : 'Dans ma collection'}, ${name}`}
      >
        {quantity > 0 && (
          <>
            <button
              type="button"
              aria-label={`Enlever un exemplaire, ${which}`}
              aria-disabled={saving}
              onClick={() => change(oneLess(quantity, max))}
            >
              <Icon name="minus" />
            </button>
            <output>{quantity}</output>
          </>
        )}
        {/* The same button at 0 and after: it keeps the keyboard focus. */}
        <button
          type="button"
          ref={addButton}
          aria-label={quantity > 0 ? `Ajouter un exemplaire, ${which}` : undefined}
          aria-disabled={full || saving}
          onClick={() => !full && change(quantity + 1)}
        >
          <Icon name="plus" />
          {quantity === 0 && (
            <span>
              {label ?? 'Ajouter'}
              <span className="sr"> {name}</span>
            </span>
          )}
        </button>
      </div>
      {withTrash && (
        <button
          type="button"
          className="trash"
          aria-label={`Retirer ${name} du panier`}
          aria-disabled={saving}
          onClick={() => change(0)}
        >
          <Icon name="trash" />
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </>
  );
}
