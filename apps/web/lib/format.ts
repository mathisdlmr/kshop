const EUROS = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

export function euros(cents: number) {
  return EUROS.format(cents / 100);
}

export function cards(count: number) {
  return `${count.toLocaleString('fr-FR')} carte${count > 1 ? 's' : ''}`;
}

const DATE = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'long',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
});

export function date(iso: string) {
  return DATE.format(new Date(iso));
}

// What the address of the shop says. Empty text: not chosen.
export interface ShopParams {
  q: string;
  category: string;
  filters: string[]; // key:value, such as "rarity:Rare"
  sort: string;
  page: number;
}

// The parameters of the address, without the default values. The gateway reads the same ones.
export function shopQuery({ q, category, filters = [], sort, page = 1 }: Partial<ShopParams>) {
  const query = new URLSearchParams();
  if (q) query.set('q', q);
  if (category) query.set('category', category);
  for (const filter of filters) query.append('filter', filter);
  if (sort) query.set('sort', sort);
  // Even a wrong page: the gateway refuses it.
  if (page !== 1) query.set('page', String(page));
  return query.size ? `?${query}` : '';
}

export function shopUrl(params: Partial<ShopParams>) {
  return `/cards${shopQuery(params)}`;
}

export function collectionUrl(category: string, page = 1) {
  return `/collection${shopQuery({ category, page })}`;
}

export function missingUrl(category: string) {
  return `/collection/missing${shopQuery({ category })}`;
}

// Where to log in, then come back to this page.
export function loginUrl(page: string) {
  return `/api/auth/login?to=${encodeURIComponent(page)}`;
}
