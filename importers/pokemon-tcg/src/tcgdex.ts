import { type Card, type CardToLoad, getJson } from '@kshop/importer-kit';

// The fields we read. Everything but the first four can be missing.
export interface TcgdexCard {
  id: string;
  localId: string;
  name: string;
  set: { name: string };
  description?: string;
  category?: string;
  rarity?: string;
  types?: string[];
  hp?: number;
  illustrator?: string;
  dexId?: number[];
  image?: string;
  pricing?: { cardmarket?: { trend?: number | null } | null };
}

const TCGDEX = 'https://api.tcgdex.net/v2/fr';
const POKEAPI = 'https://pokeapi.co/api/v2';

export async function getCards(
  setId: string,
  generations: Map<number, number>,
): Promise<CardToLoad[]> {
  return (await getSet(setId)).cards.map(({ id }) => ({
    id,
    load: async () => toCard(await getCard(id), generations),
  }));
}

// A few sets have no logo.
export async function getLogo(setId: string) {
  const { name, logo } = await getSet(setId);
  return { category: name, url: logo && `${logo}.webp` };
}

function getSet(id: string) {
  return getJson<{ name: string; logo?: string; cards: { id: string }[] }>(
    `${TCGDEX}/sets/${encodeURIComponent(id)}`,
  );
}

function getCard(id: string) {
  return getJson<TcgdexCard>(`${TCGDEX}/cards/${encodeURIComponent(id)}`);
}

// Every set, except those of the mobile game: these cards do not exist on paper.
export async function getAllSetIds() {
  const [all, mobile] = await Promise.all([
    getJson<{ id: string }[]>(`${TCGDEX}/sets`),
    getJson<{ sets: { id: string }[] }>(`${TCGDEX}/series/tcgp`),
  ]);
  const excluded = new Set(mobile.sets.map((set) => set.id));
  return all.map((set) => set.id).filter((id) => !excluded.has(id));
}

// Generation of each species, by its number in the Pokédex.
export async function getGenerations() {
  const { count } = await getJson<{ count: number }>(`${POKEAPI}/generation`);
  const generations = new Map<number, number>();
  for (let generation = 1; generation <= count; generation++) {
    const { pokemon_species } = await getJson<{ pokemon_species: { url: string }[] }>(
      `${POKEAPI}/generation/${generation}`,
    );
    // The url ends with the number: .../pokemon-species/25/
    for (const { url } of pokemon_species) {
      generations.set(Number(url.split('/').at(-2)), generation);
    }
  }
  return generations;
}

const MIN_PRICE_CENTS = 50;

// Used when Cardmarket has no price for a card.
const PRICE_BY_RARITY: Record<string, number> = {
  Commune: 50,
  'Peu Commune': 50,
  Rare: 100,
};
const OTHER_PRICE_CENTS = 500;

export function priceCents(card: TcgdexCard) {
  const trend = card.pricing?.cardmarket?.trend;
  if (trend) return Math.max(MIN_PRICE_CENTS, Math.round(trend * 100));
  return PRICE_BY_RARITY[card.rarity ?? ''] ?? OTHER_PRICE_CENTS;
}

export function toCard(card: TcgdexCard, generations: Map<number, number>): Card {
  const product = {
    sku: card.id,
    name: card.name,
    description: card.description ?? '',
    priceCents: priceCents(card),
    category: card.set.name,
    // JSON.stringify drops the keys that are undefined.
    attributesJson: JSON.stringify({
      rarity: card.rarity,
      card_type: card.category,
      types: card.types,
      hp: card.hp,
      illustrator: card.illustrator,
      number: card.localId,
      generation: generations.get(card.dexId?.[0] ?? 0),
    }),
  };
  return { product, image: card.image && `${card.image}/high.webp` };
}
