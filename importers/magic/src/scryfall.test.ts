import { afterEach, expect, test, vi } from 'vitest';
import { getAllSetIds, getCards, type ScryfallCard, toCard } from './scryfall.js';

// A made-up card with the shape of Scryfall: the repository contains no imported data.
const CARD: ScryfallCard = {
  set: 'xxx',
  set_name: 'Extension',
  collector_number: '7',
  name: 'Test',
  printed_name: 'Essai',
  printed_text: 'Vol',
  type_line: 'Creature — Bird',
  printed_type_line: 'Créature : oiseau',
  rarity: 'uncommon',
  colors: ['U', 'W'],
  power: '1',
  toughness: '*',
  artist: 'Quelqu’un',
  image_status: 'lowres',
  image_uris: { display: 'https://x.test/7.webp' },
  prices: { eur: null },
};
const attributes = (card: ScryfallCard) => JSON.parse(toCard(card).product.attributesJson);

test('turns a card into a product', () => {
  const { product, image } = toCard(CARD, 12.345);
  const { attributesJson, ...fields } = product;
  expect(image).toBe('https://x.test/7.webp');
  expect(fields).toEqual({
    sku: 'xxx-7',
    name: 'Essai',
    description: 'Vol',
    priceCents: 1235,
    category: 'Extension',
  });
  expect(JSON.parse(attributesJson)).toEqual({
    rarity: 'Peu commune',
    card_type: 'Créature : oiseau',
    colors: ['Bleu', 'Blanc'],
    strength: '1/*',
    illustrator: 'Quelqu’un',
    number: '7',
  });
});

test('a card with two sides joins their texts and shows the first one', () => {
  const side = (n: number) => ({
    printed_name: `Face ${n}`,
    printed_text: `Texte ${n}`,
    printed_type_line: `Type ${n}`,
    colors: ['R'],
    image_uris: { display: `https://x.test/${n}.webp` },
  });
  const card = {
    ...CARD,
    printed_name: undefined,
    printed_text: undefined,
    printed_type_line: undefined,
    colors: undefined,
    power: undefined,
    toughness: undefined,
    image_uris: undefined,
    card_faces: [side(1), { ...side(2), power: '2', toughness: '4' }],
  };
  const { product, image } = toCard(card);
  expect(product.name).toBe('Face 1 // Face 2');
  expect(product.description).toBe('Texte 1\n\nTexte 2');
  expect(attributes(card)).toMatchObject({
    card_type: 'Type 1 // Type 2',
    colors: ['Rouge'],
    strength: '2/4',
  });
  expect(image).toBe('https://x.test/1.webp');
});

test('a card without colour is colourless, one without strength does not show it', () => {
  const card = { ...CARD, colors: [], power: undefined, toughness: undefined };
  expect(attributes(card).colors).toEqual(['Incolore']);
  expect(attributes(card)).not.toHaveProperty('strength');
});

test('an image that says there is no image is not used', () => {
  expect(toCard({ ...CARD, image_status: 'missing' }).image).toBeUndefined();
});

test.each([
  ['a cheap card costs the minimum', 0.07, 'rare', 50],
  ['a card without price uses its rarity', undefined, 'rare', 100],
  ['an unknown rarity has a price too', undefined, 'bonus', 500],
])('%s', (_name, price, rarity, expected) => {
  expect(toCard({ ...CARD, rarity }, price).product.priceCents).toBe(expected);
});

afterEach(() => vi.unstubAllGlobals());

test('reads every page, and takes the price of the English card', async () => {
  const calls: string[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    calls.push(url);
    if (url.includes('lang%3Aen')) {
      return Response.json({ data: [{ ...CARD, prices: { eur: null, eur_foil: '3.20' } }] });
    }
    if (url === 'page2') return Response.json({ data: [{ ...CARD, collector_number: '8' }] });
    return Response.json({ data: [CARD], next_page: 'page2' });
  });
  const cards = await getCards('xxx');
  expect(cards.map((card) => card.id)).toEqual(['xxx-7', 'xxx-8']);
  expect(calls).toHaveLength(3);
  const products = await Promise.all(cards.map(async (card) => (await card.load()).product));
  expect(products.map((product) => product.priceCents)).toEqual([320, 50]);
});

test('a set without French cards is empty, an unknown one is an error', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    url.includes('lang%3Aen') ? Response.json({ data: [CARD] }) : new Response('', { status: 404 }),
  );
  expect(await getCards('old')).toEqual([]);
  vi.stubGlobal('fetch', async () => new Response('', { status: 404 }));
  await expect(getCards('typo')).rejects.toThrow('no card in the set typo');
  vi.stubGlobal('fetch', async () => new Response('', { status: 500 }));
  await expect(getCards('xxx')).rejects.toThrow(/HTTP 500/);
});

test('--all takes the main sets only', async () => {
  const data = [
    { code: 'aaa', set_type: 'expansion' },
    { code: 'bbb', set_type: 'promo' },
    { code: 'ccc', set_type: 'core' },
  ];
  vi.stubGlobal('fetch', async () => Response.json({ data }));
  expect(await getAllSetIds()).toEqual(['aaa', 'ccc']);
});
