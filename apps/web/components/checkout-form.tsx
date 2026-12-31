'use client'; // Runs in the browser: it reacts to clicks and calls the gateway.

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type FormEvent, type ReactNode, useState } from 'react';
import { cards, euros, loginUrl } from '../lib/format';
import { Icon } from './icon';

const PAYMENT_METHODS = [
  { value: 'test_success', label: 'Carte acceptée' },
  { value: 'test_declined', label: 'Carte refusée' },
  { value: 'test_slow', label: 'Paiement lent (10 s)' },
];

interface Cart {
  lines: { productId: string; quantity: number }[];
  totalCents: number;
}

interface Props {
  cart: Cart;
  blocked: boolean; // a line cannot be ordered
  children: ReactNode; // the lines, written by the server
}

export function CheckoutForm({ cart, blocked, children }: Props) {
  const router = useRouter();
  // One key per visit of the page: a double click, or a new try after an error, cannot buy twice.
  const [idempotencyKey] = useState(() => crypto.randomUUID());
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // What was sent, until a refusal. Without an answer, the order may exist: the new try must ask for
  // the same thing. The page keeps showing it, even if a refresh finds the cart already empty.
  const [sent, setSent] = useState<{ cart: Cart; paymentMethod: string; children: ReactNode }>();
  const { lines, totalCents } = sent?.cart ?? cart;
  const count = lines.reduce((sum, { quantity }) => sum + quantity, 0);
  const cannotSend = sending || (blocked && !sent);

  async function buy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (cannotSend) return;
    const paymentMethod = String(new FormData(event.currentTarget).get('payment'));
    const purchase = sent ?? { cart, paymentMethod, children };
    setSent(purchase);
    setSending(true);
    setError('');
    const response = await fetch('/api/checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify({
        lines: purchase.cart.lines,
        paymentMethod: purchase.paymentMethod,
      }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
    if (response?.ok) {
      router.push('/orders');
      router.refresh(); // the counters of the header
      return;
    }
    if (response?.status === 401) {
      window.location.assign(loginUrl('/cart')); // the session ended while the page was open
      return;
    }
    setSending(false);
    if (response && response.status < 500) {
      setSent(undefined);
      setError('Une de ces cartes n’est plus en vente.');
      router.refresh(); // shows which one
    } else {
      setError('Pas de réponse. Réessayez sans recharger la page : vous ne paierez pas deux fois.');
    }
  }

  if (lines.length === 0) {
    return (
      <div className="empty">
        <Icon name="basket" />
        <p>Votre panier est vide.</p>
        <Link className="btn" href="/cards">
          Voir les cartes
        </Link>
      </div>
    );
  }
  return (
    <form className="checkout" onSubmit={buy}>
      {/* Also disables the buttons of the lines: what was sent must not change. */}
      <fieldset disabled={!!sent}>
        <legend className="sr">Cartes du panier</legend>
        {sent?.children ?? children}
      </fieldset>
      <div className="summary">
        <h2>Récapitulatif</h2>
        <fieldset className="pay" disabled={!!sent}>
          <legend>Moyen de paiement de test</legend>
          {PAYMENT_METHODS.map(({ value, label }, index) => (
            <label key={value}>
              <input type="radio" name="payment" value={value} defaultChecked={index === 0} />
              {label}
            </label>
          ))}
        </fieldset>
        <p className="total">
          <span>{cards(count)}</span>
          <span>{euros(totalCents)}</span>
        </p>
        <button className="btn" aria-disabled={cannotSend}>
          {sending ? 'Envoi…' : sent ? 'Réessayer' : 'Commander'}
        </button>
        {blocked && !sent && <p>Modifiez les cartes signalées pour commander.</p>}
        <p role="alert">{error}</p>
      </div>
    </form>
  );
}
