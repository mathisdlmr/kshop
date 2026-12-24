'use client'; // Runs in the browser: it reacts to clicks and calls the gateway.

import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { euros } from '../lib/format';
import { Icon } from './icon';

const MAX_QUANTITY = 99; // the limit of CreateOrder
const PAYMENT_METHODS = [
  { value: 'test_success', label: 'Carte acceptée' },
  { value: 'test_declined', label: 'Carte refusée' },
  { value: 'test_slow', label: 'Paiement lent (10 s)' },
];

interface Props {
  productId: string;
  priceCents: number;
  available: number;
}

export function BuyForm({ productId, priceCents, available }: Props) {
  const router = useRouter();
  // One key per visit of the page: a double click, or a new try after an error, cannot buy twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [wanted, setWanted] = useState(1);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const max = Math.min(available, MAX_QUANTITY);
  const quantity = Math.min(wanted, max); // the stock may have gone down since

  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const paymentMethod = new FormData(event.currentTarget).get('payment');
    setSending(true);
    setError('');
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({ lines: [{ productId, quantity }], paymentMethod }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
    if (response?.ok) {
      router.push('/orders');
      router.refresh(); // the counter of the header
      return;
    }
    setSending(false);
    setError(
      response && response.status < 500
        ? 'Cette carte n’est plus en vente.'
        : 'La boutique ne répond pas. Réessayez : vous ne paierez pas deux fois.',
    );
  }

  return (
    <form onSubmit={buy}>
      <div className="qty" role="group" aria-label="Quantité">
        <button
          type="button"
          aria-label="Retirer un exemplaire"
          disabled={quantity <= 1}
          onClick={() => setWanted(quantity - 1)}
        >
          <Icon name="minus" />
        </button>
        <output>{quantity}</output>
        <button
          type="button"
          aria-label="Ajouter un exemplaire"
          disabled={quantity >= max}
          onClick={() => setWanted(quantity + 1)}
        >
          <Icon name="plus" />
        </button>
      </div>
      <fieldset className="pay">
        <legend>Moyen de paiement de test</legend>
        {PAYMENT_METHODS.map(({ value, label }, index) => (
          <label key={value}>
            <input type="radio" name="payment" value={value} defaultChecked={index === 0} />
            {label}
          </label>
        ))}
      </fieldset>
      <button className="btn" disabled={sending}>
        {sending ? 'Envoi…' : `Commander : ${euros(quantity * priceCents)}`}
      </button>
      <p role="alert">{error}</p>
    </form>
  );
}
