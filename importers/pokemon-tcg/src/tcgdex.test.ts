import { afterEach, expect, test, vi } from 'vitest';
import {
  getAllSetIds,
  getGenerations,
  getLogo,
  priceCents,
  type TcgdexCard,
  toCard,
} from './tcgdex.js';

// A made-up card with the shape of TCGdex: the repository contains no imported data.
const CARD: TcgdexCard = {
  id: 'xx01-007',
  localId: '007',
  name: 'Test',
  set: { name: 'Extension' },
  category: 'Pokémon',
  rarity: 'Rare',
  types: ['Feu'],
  hp: 60,
  dexId: [25],
  pricing: { cardmarket: { trend: 12.345 } },
};
const GENERATIONS = new Map([[25, 1]]);

test('turns a card into a product', () => {
  const { product, image } = toCard({ ...CARD, image: 'https://x.test/7' }, GENERATIONS);
  const { attributesJson, ...fields } = product;
  expect(image).toBe('https://x.test/7/high.webp');
  expect(fields).toEqual({
    sku: 'xx01-007',
    name: 'Test',
    description: '',
    priceCents: 1235,
    category: 'Extension',
  });
  expect(JSON.parse(attributesJson)).toEqual({
    rarity: 'Rare',
    card_type: 'Pokémon',
    types: ['Feu'],
    hp: 60,
    number: '007',
    generation: 1,
  });
});

test('a card without species has no generation', () => {
  const { product } = toCard({ ...CARD, dexId: undefined }, GENERATIONS);
  expect(JSON.parse(product.attributesJson)).not.toHaveProperty('generation');
});

test.each([
  ['a cheap card costs the minimum', 0.07, 'Rare', 50],
  ['a card without price uses its rarity', null, 'Rare', 100],
  ['a price of 0 is a missing price', 0, 'Commune', 50],
  ['an unknown rarity has a price too', null, 'Autre', 500],
])('%s', (_name, trend, rarity, expected) => {
  expect(priceCents({ ...CARD, rarity, pricing: { cardmarket: { trend } } })).toBe(expected);
});

test('a card without pricing uses its rarity', () => {
  expect(priceCents({ ...CARD, pricing: undefined })).toBe(100);
});

// Answers by the end of the url.
function fakeFetch(answers: Record<string, unknown>) {
  vi.stubGlobal('fetch', async (url: string) => {
    const path = Object.keys(answers).find((end) => url.endsWith(end));
    return path ? Response.json(answers[path]) : new Response('', { status: 404 });
  });
}
afterEach(() => vi.unstubAllGlobals());

test('all sets, without those of the mobile game', async () => {
  fakeFetch({
    '/sets': [{ id: 'base1' }, { id: 'A1' }, { id: 'me01' }],
    '/series/tcgp': { sets: [{ id: 'A1' }] },
  });
  expect(await getAllSetIds()).toEqual(['base1', 'me01']);
});

test('reads the generation of each species', async () => {
  const species = (id: number) => ({ url: `https://example.test/pokemon-species/${id}/` });
  fakeFetch({
    '/generation': { count: 2 },
    '/generation/1': { pokemon_species: [species(1), species(25)] },
    '/generation/2': { pokemon_species: [species(152)] },
  });
  expect([...(await getGenerations())]).toEqual([
    [1, 1],
    [25, 1],
    [152, 2],
  ]);
});

test('a set has a logo, or not', async () => {
  fakeFetch({
    '/sets/a': { name: 'A', logo: 'https://x.test/a/logo' },
    '/sets/b': { name: 'B' },
  });
  expect(await getLogo('a')).toEqual({ category: 'A', url: 'https://x.test/a/logo.webp' });
  expect(await getLogo('b')).toEqual({ category: 'B', url: undefined });
});
