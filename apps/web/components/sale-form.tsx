'use client'; // Runs in the browser: it reacts to clicks and calls the gateway.

import { useRouter } from 'next/navigation';
import { type FormEvent, useRef, useState, useTransition } from 'react';
import { loginUrl } from '../lib/format';

interface Props {
  productId: string;
  isDirect: boolean; // on sale now, without any auction
  hasAuction: boolean; // nothing to choose until it ends: only a refusal is still shown
}

// Only for an admin: chooses how the card is sold.
export function SaleForm({ productId, isDirect, hasAuction }: Props) {
  const router = useRouter();
  const title = useRef<HTMLHeadingElement>(null);
  const [error, setError] = useState('');
  // True until the new page is there. A click made meanwhile is ignored.
  const [sending, startTransition] = useTransition();

  function openAuction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      productId,
      startCents: Math.round(Number(form.get('start')) * 100),
      durationSeconds: Number(form.get('duration')),
    };
    save('POST', 'auctions', body, (auction) => router.push(`/auctions/${auction.id}`));
  }

  function sellDirectly() {
    save('PUT', `products/${productId}/sale-mode`, { saleMode: 'direct' }, () => {
      title.current?.focus(); // the button is about to disappear
      router.refresh();
    });
  }

  function save(method: string, path: string, body: object, done: (saved: { id: string }) => void) {
    if (sending) return;
    startTransition(async () => {
      const response = await send(method, path, body);
      const saved = response?.ok ? await response.json() : undefined;
      // React forgets the transition after an await.
      startTransition(() => {
        setError(saved ? '' : getMessage(response?.status));
        if (saved) done(saved);
        else router.refresh(); // the card may have changed meanwhile
      });
    });
  }

  if (hasAuction) return error && <p role="alert">{error}</p>;
  return (
    <div className="buy staff">
      {!isDirect && (
        <>
          <p>Cette carte ne peut pas être achetée directement.</p>
          <button type="button" className="btn" aria-disabled={sending} onClick={sellDirectly}>
            Remettre en vente directe
          </button>
        </>
      )}
      <form className="offer" onSubmit={openAuction}>
        <h2 ref={title} tabIndex={-1}>
          Mettre aux enchères
        </h2>
        <label htmlFor="start">Mise à prix</label>
        <span>
          <input
            id="start"
            name="start"
            type="number"
            inputMode="decimal"
            min="0.01"
            max="10000"
            step="0.01"
            defaultValue="1.00"
            required
          />
          €
        </span>
        <label htmlFor="duration">Durée</label>
        <select id="duration" name="duration" defaultValue="86400">
          <option value="600">10 minutes</option>
          <option value="3600">1 heure</option>
          <option value="86400">1 jour</option>
          <option value="259200">3 jours</option>
          <option value="604800">7 jours</option>
        </select>
        <button className="btn" aria-disabled={sending}>
          Ouvrir l’enchère
        </button>
      </form>
      <p role="alert">{error}</p>
    </div>
  );
}

function send(method: string, path: string, body: object) {
  return fetch(`/api/admin/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

function getMessage(status?: number) {
  // The session ended while the page was open.
  if (status === 401) window.location.assign(loginUrl(window.location.pathname));
  if (status === 409) return 'Cette carte a déjà une enchère ouverte.';
  return 'Pas de réponse. Regardez l’état de la carte avant de réessayer.';
}
