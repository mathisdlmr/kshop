'use client'; // Runs in the browser: it reacts to a click and calls the gateway.

import { useRouter } from 'next/navigation';
import { type FormEvent, useState, useTransition } from 'react';
import { euros, loginUrl } from '../lib/format';

interface Props {
  auctionId: string;
  minimumCents: number;
  isOver: boolean; // only the answer to a late offer is still shown
}

// The page is refreshed while someone types: React keeps what is in the field.
export function BidForm({ auctionId, minimumCents, isOver }: Props) {
  const router = useRouter();
  const [error, setError] = useState('');
  // True until the new page is there. A click made meanwhile is ignored.
  const [sending, startTransition] = useTransition();

  function offer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = event.currentTarget;
    const amount = Number(new FormData(form).get('amount'));
    startTransition(async () => {
      const message = await sendOffer(auctionId, Math.round(amount * 100));
      if (!message) form.reset();
      // React forgets the transition after an await.
      startTransition(() => {
        setError(message);
        router.refresh();
      });
    });
  }

  if (isOver) return error && <p role="alert">{error}</p>;
  return (
    <form className="offer" onSubmit={offer}>
      <label htmlFor="amount">Votre offre, au moins {euros(minimumCents)}</label>
      <span>
        <input
          id="amount"
          name="amount"
          type="number"
          inputMode="decimal"
          min={minimumCents / 100}
          max="10000"
          step="0.01"
          required
        />
        €
      </span>
      <button className="btn" aria-disabled={sending}>
        Offrir
      </button>
      <p role="alert">{error}</p>
      <small>Si vous gagnez, la commande est créée et payée automatiquement.</small>
    </form>
  );
}

// Returns the message to show, or '' if the offer is accepted.
async function sendOffer(auctionId: string, amountCents: number) {
  const response = await fetch(`/api/auctions/${auctionId}/bids`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ amountCents }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
  if (response?.ok) return '';
  // The session ended while the page was open.
  if (response?.status === 401) window.location.assign(loginUrl(window.location.pathname));
  if (response?.status === 409) {
    return 'Offre refusée : quelqu’un a offert davantage, ou elle est arrivée trop tard.';
  }
  return 'Pas de réponse. Regardez les meilleures offres avant de réessayer.';
}
