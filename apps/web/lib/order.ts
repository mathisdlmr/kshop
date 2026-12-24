import type { Order } from './api';

export type Tone = 'done' | 'wait' | 'fail' | 'todo';

interface Progress {
  label: string;
  tone: Tone;
  message: string;
  steps: { label: string; tone: Tone }[];
}

export function isOpen({ status }: Order) {
  return status === 'PENDING' || status === 'RESERVED';
}

// What to show for an order: the table of docs/specs/09-interface.md.
export function getProgress({ status, cancelReason }: Order): Progress {
  const steps = (stock: Tone, payment: Tone) => [
    { label: 'Commande reçue', tone: 'done' as const },
    { label: stock === 'fail' ? 'Stock insuffisant' : 'Cartes réservées', tone: stock },
    { label: payment === 'fail' ? 'Paiement refusé' : 'Paiement', tone: payment },
  ];
  if (status === 'PENDING') {
    const message = 'Nous mettons vos cartes de côté.';
    return { label: 'En cours', tone: 'wait', message, steps: steps('wait', 'todo') };
  }
  if (status === 'RESERVED') {
    const message = 'Vos cartes sont réservées, le paiement est en cours.';
    return { label: 'En cours', tone: 'wait', message, steps: steps('done', 'wait') };
  }
  if (status === 'CONFIRMED') {
    const message = 'Vos cartes sont payées.';
    return { label: 'Confirmée', tone: 'done', message, steps: steps('done', 'done') };
  }
  if (cancelReason === 'out_of_stock') {
    const message = 'Il ne reste plus assez de cartes, rien n’a été débité.';
    return { label: 'Annulée', tone: 'fail', message, steps: steps('fail', 'todo') };
  }
  const message = 'Le paiement a été refusé, rien n’a été débité.';
  return { label: 'Annulée', tone: 'fail', message, steps: steps('done', 'fail') };
}
