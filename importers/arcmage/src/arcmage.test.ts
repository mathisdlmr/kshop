import { afterEach, expect, test, vi } from 'vitest';
import { type ArcmageCard, getAllCards, getSeries, toCard, toCards } from './arcmage.js';

// A made-up card with the shape of Arcmage: the repository contains no imported data.
const CARD: ArcmageCard = {
  id: 7,
  name: 'Test',
  serie: { name: 'Series' },
  faction: { name: 'Blue' },
  type: { name: 'Creature' },
  status: { name: 'Release Candidate' },
  language: { languageCode: 'en' },
  webp: '/7/card.webp',
  subType: 'Bird',
  ruleText: 'Flying\n',
  flavorText: 'It flies.',
  cost: '3',
  attack: '1',
  defense: '2',
  artist: 'Someone',
  artworkLicensor: 'Somewhere',
};

test('turns a card into a product', () => {
  const { product, image } = toCard(CARD);
  const { attributesJson, ...fields } = product;
  expect(image).toBe('https://aminduna.arcmage.org/7/card.webp');
  expect(fields).toEqual({
    sku: 'arc-7',
    name: 'Test',
    description: 'Flying\n\nIt flies.',
    priceCents: 300,
    category: 'Series',
  });
  expect(JSON.parse(attributesJson)).toEqual({
    faction: 'Blue',
    card_type: 'Créature',
    subtype: 'Bird',
    cost: '3',
    strength: '1/2',
    illustrator: 'Someone',
    source: 'Somewhere',
  });
});

test.each([undefined, '', 'X'])('a card of cost %j has a price too', (cost) => {
  expect(toCard({ ...CARD, cost }).product.priceCents).toBe(200);
});

test.each([undefined, ''])('a city has a defense but no attack (%j)', (attack) => {
  const { product } = toCard({ ...CARD, attack });
  expect(JSON.parse(product.attributesJson).strength).toBe('-/2');
});

test('a card without texts nor strength', () => {
  const { product } = toCard({
    ...CARD,
    ruleText: undefined,
    flavorText: ' ',
    attack: undefined,
    defense: undefined,
  });
  expect(product.description).toBe('');
  expect(JSON.parse(product.attributesJson)).not.toHaveProperty('strength');
});

test('groups the cards by series', () => {
  const cards = [CARD, { ...CARD, id: 8 }, { ...CARD, id: 9, serie: { name: 'Other' } }];
  expect(getSeries(cards)).toEqual(['Series', 'Other']);
  expect(toCards(cards, 'Series').map(({ id }) => id)).toEqual(['arc-7', 'arc-8']);
  expect(() => toCards(cards, 'Typo')).toThrow('no card in the series Typo');
});

afterEach(() => vi.unstubAllGlobals());

test('reads every page and keeps the finished cards in English', async () => {
  const draft = { ...CARD, id: 1, status: { name: 'Draft' } };
  const french = { ...CARD, id: 2, language: { languageCode: 'fr' } };
  const pages = [[draft, french], [CARD]];
  vi.stubGlobal(
    'fetch',
    async (_url: string, { method, body }: { method: string; body: string }) => {
      expect(method).toBe('POST');
      return Response.json({ items: pages[JSON.parse(body).pageNumber - 1], totalItems: 51 });
    },
  );
  expect(await getAllCards()).toEqual([CARD]);
});
