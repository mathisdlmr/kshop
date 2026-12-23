import { expect, test } from 'vitest';
import { type Card, priceCents, toProduct } from './tcgdex.js';

// A made-up card with the shape of TCGdex: the repository contains no imported data.
const CARD: Card = {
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
  const { attributesJson, ...product } = toProduct(CARD, '/api/images/x.webp', GENERATIONS);
  expect(product).toEqual({
    sku: 'xx01-007',
    name: 'Test',
    description: '',
    priceCents: 1235,
    imageUrl: '/api/images/x.webp',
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
  const { attributesJson } = toProduct({ ...CARD, dexId: undefined }, '', GENERATIONS);
  expect(JSON.parse(attributesJson)).not.toHaveProperty('generation');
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
