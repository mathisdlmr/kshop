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

// The address of the shop for a category and a page, without the default values.
export function shopUrl(category: string, page = 1) {
  const query = new URLSearchParams();
  if (category) query.set('category', category);
  if (page > 1) query.set('page', String(page));
  return query.size ? `/?${query}` : '/';
}

// Where to log in, then come back to this page.
export function loginUrl(page: string) {
  return `/api/auth/login?to=${encodeURIComponent(page)}`;
}
