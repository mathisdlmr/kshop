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

interface Purchase {
  quantity: number;
  paymentMethod: string;
}

interface Props {
  productId: string;
  priceCents: number;
  available: number;
  loginUrl: string;
}

export function BuyForm({ productId, priceCents, available, loginUrl }: Props) {
  const router = useRouter();
  // One key per visit of the page: a double click, or a new try after an error, cannot buy twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [wanted, setWanted] = useState(1);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Sent without an answer: the order may exist, so the new try must ask for the same thing.
  const [unanswered, setUnanswered] = useState<Purchase>();
  const max = Math.min(available, MAX_QUANTITY);
  const quantity = unanswered?.quantity ?? Math.min(wanted, max); // the stock may have gone down

  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const paymentMethod = String(new FormData(event.currentTarget).get('payment'));
    const purchase = unanswered ?? { quantity, paymentMethod };
    setSending(true);
    setError('');
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        lines: [{ productId, quantity: purchase.quantity }],
        paymentMethod: purchase.paymentMethod,
      }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
    if (response?.ok) {
      router.push('/orders');
      router.refresh(); // the counter of the header
      return;
    }
    if (response?.status === 401) {
      window.location.assign(loginUrl); // the session ended while the page was open
      return;
    }
    setSending(false);
    if (response && response.status < 500) {
      setUnanswered(undefined);
      setError('Cette carte n’est plus en vente.');
    } else {
      setUnanswered(purchase);
      setError('Pas de réponse. Réessayez sans recharger la page : vous ne paierez pas deux fois.');
    }
  }

  // Hidden and not removed when nothing is left: the key and the choices must survive.
  // aria-disabled and not disabled: a disabled button loses the keyboard focus.
  return (
    <form onSubmit={buy} hidden={max < 1 && !unanswered}>
      <div className="qty" role="group" aria-label="Quantité">
        <button
          type="button"
          aria-label="Retirer un exemplaire"
          aria-disabled={quantity <= 1 || !!unanswered}
          onClick={() => setWanted(Math.max(quantity - 1, 1))}
        >
          <Icon name="minus" />
        </button>
        <output>{quantity}</output>
        <button
          type="button"
          aria-label="Ajouter un exemplaire"
          aria-disabled={quantity >= max || !!unanswered}
          onClick={() => setWanted(Math.min(quantity + 1, max))}
        >
          <Icon name="plus" />
        </button>
      </div>
      <fieldset className="pay" disabled={!!unanswered}>
        <legend>Moyen de paiement de test</legend>
        {PAYMENT_METHODS.map(({ value, label }, index) => (
          <label key={value}>
            <input type="radio" name="payment" value={value} defaultChecked={index === 0} />
            {label}
          </label>
        ))}
      </fieldset>
      <button className="btn" aria-disabled={sending}>
        {sending ? 'Envoi…' : `Commander : ${euros(quantity * priceCents)}`}
      </button>
      <p role="alert">{error}</p>
    </form>
  );
}
