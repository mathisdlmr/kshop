import { setTimeout as sleep } from 'node:timers/promises';
import { type Card, type CardToLoad, getJson } from '@kshop/importer-kit';

// The two sides of a card, when it has two. Its own texts are then missing.
interface Face {
  printed_name?: string;
  printed_text?: string;
  printed_type_line?: string;
  colors?: string[];
  power?: string;
  toughness?: string;
  image_uris?: { display: string };
}

// The fields we read. The printed_ ones are in the language of the card.
export interface ScryfallCard extends Face {
  set: string;
  set_name: string;
  collector_number: string;
  name: string;
  type_line: string;
  rarity: string;
  artist?: string;
  image_status: string;
  card_faces?: Face[];
  prices: { eur?: string | null; eur_foil?: string | null };
}

interface Page {
  data: ScryfallCard[];
  next_page?: string;
}

const SCRYFALL = 'https://api.scryfall.com';
const PAUSE_MS = 500; // it allows two searches per second

export async function getCards(setCode: string): Promise<CardToLoad[]> {
  const french = await search(`set:${setCode} lang:fr`);
  // Scryfall has no price for a French card: take the one of the same card in English.
  const english = await search(`set:${setCode} lang:en`);
  // An old set without French cards is empty, not wrong. A mistyped one has no card at all.
  if (!french.length && !english.length) throw new Error(`no card in the set ${setCode}`);
  const prices = new Map(english.map((card) => [sku(card), euros(card)]));
  return french.map((card) => ({
    id: sku(card),
    load: async () => toCard(card, prices.get(sku(card))),
  }));
}

// The main sets. The others are reprints, promos and tokens.
export async function getAllSetIds() {
  const { data } = await getJson<{ data: { code: string; set_type: string }[] }>(
    `${SCRYFALL}/sets`,
  );
  return data.filter((set) => ['core', 'expansion'].includes(set.set_type)).map((set) => set.code);
}

// Reads every page.
async function search(query: string) {
  const cards: ScryfallCard[] = [];
  const first = `${SCRYFALL}/cards/search?unique=prints&q=${encodeURIComponent(query)}`;
  for (let url: string | undefined = first; url;) {
    await sleep(PAUSE_MS);
    const page: Page = await getJson<Page>(url).catch((error) => {
      // Not a failure: there is no such card. The oldest sets do not exist in French.
      if (String(error).endsWith('HTTP 404')) return { data: [] };
      throw error;
    });
    cards.push(...page.data);
    url = page.next_page;
  }
  return cards;
}

function sku(card: ScryfallCard) {
  return `${card.set}-${card.collector_number}`;
}

// 0 if there is no price.
function euros(card: ScryfallCard) {
  return Number(card.prices.eur ?? card.prices.eur_foil ?? 0);
}

const MIN_PRICE_CENTS = 50;
const RARITIES: Record<string, { name: string; priceCents: number }> = {
  common: { name: 'Commune', priceCents: 50 },
  uncommon: { name: 'Peu commune', priceCents: 50 },
  rare: { name: 'Rare', priceCents: 100 },
  mythic: { name: 'Rare mythique', priceCents: 500 },
};
const OTHER_RARITY = { name: 'Spéciale', priceCents: 500 };

const COLORS: Record<string, string> = {
  W: 'Blanc',
  U: 'Bleu',
  B: 'Noir',
  R: 'Rouge',
  G: 'Vert',
};

// The price by rarity is for the cards without any other price.
export function toCard(card: ScryfallCard, price = 0): Card {
  const faces = card.card_faces ?? [card];
  const text = (key: 'printed_name' | 'printed_text' | 'printed_type_line', separator: string) =>
    faces.flatMap((face) => face[key] ?? []).join(separator);
  const rarity = RARITIES[card.rarity] ?? OTHER_RARITY;
  const creature = [card, ...faces].find((face) => face.power);
  const colors = card.colors ?? faces[0]?.colors ?? [];
  const product = {
    sku: sku(card),
    name: card.printed_name ?? (text('printed_name', ' // ') || card.name),
    description: card.printed_text ?? text('printed_text', '\n\n'),
    priceCents: price ? Math.max(MIN_PRICE_CENTS, Math.round(price * 100)) : rarity.priceCents,
    category: card.set_name,
    // JSON.stringify drops the keys that are undefined.
    attributesJson: JSON.stringify({
      rarity: rarity.name,
      card_type: card.printed_type_line ?? (text('printed_type_line', ' // ') || card.type_line),
      colors: colors.length ? colors.map((color) => COLORS[color]) : ['Incolore'],
      strength: creature && `${creature.power}/${creature.toughness}`,
      illustrator: card.artist,
      number: card.collector_number,
    }),
  };
  // "missing" and "placeholder": the image exists but says that there is none.
  const hasImage = !['missing', 'placeholder'].includes(card.image_status);
  const image = (card.image_uris ?? faces[0]?.image_uris)?.display;
  return { product, image: hasImage ? image : undefined };
}
