import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { type Auction, getHomeCategories, getSuggestions, type Order, type Product } from './api';
import { duration, getMinimum, getPrice, getSecondsLeft, getStanding } from './auction';
import { getProblem, maxQuantity, oneLess } from './cart';
import { cards, collectionUrl, date, euros, loginUrl, missingUrl, shopUrl } from './format';
import { getProgress, isOpen } from './order';
import { getBadge, getBannerFilters, getDetails, type Theme } from './theme';

const THEME: Theme = {
  name: '',
  title: '',
  tagline: '',
  colors: {},
  badge: { key: 'grade', values: { Gold: { shape: 'star', tone: 'accent' } } },
  details: [
    { key: 'kinds', label: 'Type' },
    { key: 'size', label: 'Taille' },
    { key: 'maker', label: 'Auteur' },
  ],
  filters: [],
};

test('the theme chooses the badge', () => {
  expect(getBadge(THEME, { grade: 'Gold' })).toEqual({
    label: 'Gold',
    shape: 'star',
    tone: 'accent',
  });
  expect(getBadge(THEME, { grade: 'New' })).toEqual({
    label: 'New',
    shape: 'circle',
    tone: 'neutral',
  });
  expect(getBadge(THEME, {})).toBeUndefined();
});

test('the theme chooses the details, missing ones are left out', () => {
  expect(getDetails(THEME, { size: 60, kinds: ['A', 'B'], other: 'x' })).toEqual([
    { label: 'Type', value: 'A, B' },
    { label: 'Taille', value: '60' },
  ]);
});

// TypeScript does not check the JSON files.
test.each(readdirSync('../../themes'))('the theme %s is complete', (name) => {
  const theme: Theme = JSON.parse(readFileSync(`../../themes/${name}/theme.json`, 'utf8'));
  expect(theme.name && theme.title && theme.tagline).toBeTruthy();
  for (const color of ['primary', 'accent', 'ink', 'muted', 'soft', 'line']) {
    expect(theme.colors[color]).toMatch(/^#[0-9A-F]{6}$/i);
  }
  for (const { shape, tone } of Object.values(theme.badge.values)) {
    expect(['circle', 'diamond', 'star']).toContain(shape);
    expect(['neutral', 'primary', 'accent']).toContain(tone);
  }
  for (const { text, url } of theme.credits ?? []) expect(text && new URL(url)).toBeTruthy();
  for (const { key, label } of [...theme.details, ...theme.filters])
    expect(key && label).toBeTruthy();
});

test('formats prices, counts and addresses', () => {
  expect(euros(43083)).toMatch(/^430,83\s€$/);
  expect([cards(0), cards(1), cards(2)]).toEqual(['0 carte', '1 carte', '2 cartes']);
  expect(date('2026-12-24T12:05:00.000Z')).toMatch(/^24 décembre 2026 à 13:05$/);
  expect(shopUrl({})).toBe('/cards');
  expect(shopUrl({ category: 'A & B', page: 2 })).toBe('/cards?category=A+%26+B&page=2');
  expect(shopUrl({ q: 'x', filters: ['a:1', 'a:2'], sort: 'name', page: 1 })).toBe(
    '/cards?q=x&filter=a%3A1&filter=a%3A2&sort=name',
  );
  expect(shopUrl({ page: Number('abc') })).toBe('/cards?page=NaN');
  expect(collectionUrl('')).toBe('/collection');
  expect(missingUrl('A & B')).toBe('/collection/missing?category=A+%26+B');
  expect(collectionUrl('A', 2)).toBe('/collection?category=A&page=2');
  expect(loginUrl('/?page=2')).toBe('/api/auth/login?to=%2F%3Fpage%3D2');
});

test.each([
  ['PENDING', '', true, 'En cours', ['done', 'wait', 'todo'], 'Paiement'],
  ['RESERVED', '', true, 'En cours', ['done', 'done', 'wait'], 'Paiement'],
  ['CONFIRMED', '', false, 'Confirmée', ['done', 'done', 'done'], 'Paiement'],
  ['CANCELLED', 'payment_declined', false, 'Annulée', ['done', 'done', 'fail'], 'Paiement refusé'],
  ['CANCELLED', 'out_of_stock', false, 'Annulée', ['done', 'fail', 'todo'], 'Paiement'],
])('shows the progress of an order %s %s', (status, cancelReason, open, label, tones, payment) => {
  const order = { status, cancelReason } as Order;
  const progress = getProgress(order);
  expect(isOpen(order)).toBe(open);
  expect(progress.label).toBe(label);
  expect(progress.steps.map((step) => step.tone)).toEqual(tones);
  expect(progress.steps[2].label).toBe(payment);
});

test.each([
  ['direct', 5, 5, ''],
  ['direct', 120, 99, ''],
  ['direct', 1, 1, 'Plus que 1 en stock'],
  ['direct', 0, 0, 'Épuisée'],
  ['direct', null, 0, 'Stock inconnu pour le moment'],
  ['hidden', 5, 0, 'N’est plus en vente'],
  ['auction', 5, 0, 'N’est plus en vente'],
])('2 cards in the cart, sold as %s with %s left', (saleMode, available, max, problem) => {
  const product = { saleMode, available } as Product;
  expect(maxQuantity(product)).toBe(max);
  expect(getProblem({ productId: '1', quantity: 2, product })).toBe(problem);
});

test('"−" never empties a line because the stock is unknown', () => {
  expect(oneLess(5, 9)).toBe(4);
  expect(oneLess(5, 2)).toBe(2);
  expect(oneLess(5, 0)).toBe(4);
  expect(oneLess(1, 9)).toBe(0);
});

test('a card that left the catalog blocks the cart', () => {
  expect(maxQuantity(undefined)).toBe(0);
  expect(getProblem({ productId: '1', quantity: 1 })).toBe('N’est plus en vente');
});

test('an auction shows its price, the lowest offer and the time left', () => {
  const open = { status: 'OPEN', startCents: 100, bestCents: 0 } as Auction;
  expect(getPrice(open)).toEqual({ label: 'Mise à prix', cents: 100 });
  expect(getMinimum(open)).toBe(100);
  expect(getPrice({ ...open, bestCents: 250 })).toEqual({ label: 'Meilleure offre', cents: 250 });
  expect(getMinimum({ ...open, bestCents: 250 })).toBe(251);
  const closed: Auction = { ...open, status: 'CLOSED' };
  expect(getPrice({ ...closed, bestCents: 250 }).label).toBe('Vendue');
  expect(getPrice(closed).label).toBe('Mise à prix');

  const end = { ...open, endsAt: '2026-12-24T10:00:00.000Z' };
  expect(getSecondsLeft(end, Date.parse('2026-12-24T09:59:17.500Z'))).toBe(42);
  expect(getSecondsLeft(end, Date.parse('2026-12-24T10:00:01.000Z'))).toBe(0);
});

test.each([
  [6 * 86_400 + 59, '6 jours'],
  [86_400 + 3 * 3_600, '1 jour 3 h'],
  [2 * 3_600 + 14 * 60 + 5, '2 h 14 min'],
  [65, '1 min 5 s'],
  [42, '42 s'],
  [0, '0 s'],
])('%i seconds is "%s"', (seconds, text) => expect(duration(seconds)).toBe(text));

test.each([
  ['OPEN', true, true, 'Vous êtes en tête'],
  ['OPEN', false, true, 'Votre offre a été dépassée'],
  ['OPEN', false, false, undefined],
  ['CLOSED', true, true, 'La carte est à vous'],
  ['CLOSED', false, true, 'Quelqu’un a offert davantage'],
  ['CLOSED', false, false, undefined],
] as const)('%s auction, best offer %s, some offer %s: "%s"', (status, isMine, hasBid, label) => {
  expect(getStanding({ status, isMine } as Auction, hasBid)?.label).toBe(label);
});

test('suggests the products bought together, then similar ones, never the product itself', () => {
  const products = (ids: string) => [...ids].map((id) => ({ id }) as Product);
  const suggest = (bought: string, similar: string) =>
    getSuggestions('x', products(bought), products(similar)).map(({ id }) => id);
  expect(suggest('ab', 'xbcdefg')).toEqual(['a', 'b', 'c', 'd']);
  expect(suggest('abcd', 'efg')).toEqual(['a', 'b', 'c', 'd']);
  expect(suggest('', 'x')).toEqual([]);
});

test('the banner only takes the badges chosen by the theme', () => {
  const values = {
    Gold: { shape: 'star', tone: 'accent', banner: true },
    Iron: { shape: 'circle', tone: 'neutral' },
  } as const;
  expect(getBannerFilters({ ...THEME, badge: { key: 'grade', values } })).toEqual(['grade:Gold']);
});

test('the home page shows the categories with a logo, or all if there is no logo', () => {
  const category = (name: string, logoUrl: string) => ({
    name,
    logoUrl,
    productCount: 1,
    imageUrl: '/a.webp',
  });
  const [a, b] = [category('A', '/logo.webp'), category('B', '')];
  expect(getHomeCategories([a, b])).toEqual([a]);
  expect(getHomeCategories([b])).toEqual([b]);
});
