import type { Auction } from './api';

// The price to show, with its label.
export function getPrice({ status, startCents, bestCents }: Auction) {
  if (!bestCents) return { label: 'Mise à prix', cents: startCents };
  return { label: status === 'OPEN' ? 'Meilleure offre' : 'Vendue', cents: bestCents };
}

// The lowest offer that can be accepted.
export function getMinimum({ startCents, bestCents }: Auction) {
  return bestCents ? bestCents + 1 : startCents;
}

// Where the visitor stands. Nothing for someone who made no offer.
export function getStanding({ status, isMine }: Auction, hasBid: boolean) {
  const isOpen = status === 'OPEN';
  if (isMine) {
    const label = isOpen ? 'Vous êtes en tête' : 'La carte est à vous';
    return { label, tone: 'done', icon: 'check' } as const;
  }
  if (hasBid && isOpen) {
    return { label: 'Votre offre a été dépassée', tone: 'wait', icon: 'low' } as const;
  }
  if (hasBid)
    return { label: 'Quelqu’un a offert davantage', tone: 'fail', icon: 'cross' } as const;
  return undefined;
}

export function getSecondsLeft({ endsAt }: Auction, now = Date.now()) {
  return Math.max(0, Math.floor((Date.parse(endsAt) - now) / 1000));
}

// The two biggest units: "1 jour 3 h", "2 h 14 min", "42 s".
export function duration(seconds: number) {
  const days = Math.floor(seconds / 86_400);
  const parts = [
    [days, days > 1 ? 'jours' : 'jour'],
    [Math.floor(seconds / 3_600) % 24, 'h'],
    [Math.floor(seconds / 60) % 60, 'min'],
    [seconds % 60, 's'],
  ] as const;
  const first = parts.findIndex(([count]) => count > 0);
  if (first === -1) return '0 s';
  return parts
    .slice(first, first + 2)
    .filter(([count]) => count > 0)
    .map(([count, unit]) => `${count} ${unit}`)
    .join(' ');
}
