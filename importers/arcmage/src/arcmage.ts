import { type Card, type CardToLoad, getJson } from '@kshop/importer-kit';

// The fields we read. The answer also has the email of the person who made the card: never log it.
export interface ArcmageCard {
  id: number;
  name: string;
  serie: { name: string };
  faction: { name: string };
  type: { name: string };
  status: { name: string };
  language: { languageCode: string };
  webp: string; // a path
  subType?: string;
  ruleText?: string;
  flavorText?: string;
  cost?: string; // often a number, but also "X" or "S"
  attack?: string;
  defense?: string;
  artist?: string;
  artworkLicensor?: string;
}

const ARCMAGE = 'https://aminduna.arcmage.org';
const PAGE_SIZE = 50; // it never gives more

// The finished cards in English. Only one series exists in French.
export async function getAllCards() {
  const cards: ArcmageCard[] = [];
  for (let page = 1, total = 1; (page - 1) * PAGE_SIZE < total; page++) {
    const result = await getJson<{ items: ArcmageCard[]; totalItems: number }>(
      `${ARCMAGE}/api/CardSearch`,
      { pageNumber: page, pageSize: PAGE_SIZE },
    );
    total = result.totalItems;
    cards.push(...result.items);
  }
  return cards.filter(
    ({ status, language }) => status.name === 'Release Candidate' && language.languageCode === 'en',
  );
}

export function getSeries(cards: ArcmageCard[]) {
  return [...new Set(cards.map(({ serie }) => serie.name))];
}

export function toCards(cards: ArcmageCard[], series: string): CardToLoad[] {
  const found = cards.filter(({ serie }) => serie.name === series);
  if (!found.length) throw new Error(`no card in the series ${series}`);
  return found.map((card) => ({ id: sku(card), load: async () => toCard(card) }));
}

function sku(card: ArcmageCard) {
  return `arc-${card.id}`;
}

// Nobody sells these cards one by one, so the price is made up: 1 euro per point of cost.
const PRICE_CENTS_PER_COST = 100;
const DEFAULT_COST = 2;

const TYPES: Record<string, string> = {
  Creature: 'Créature',
  City: 'Cité',
  Event: 'Événement',
  Magic: 'Magie',
  Enchantment: 'Enchantement',
};

export function toCard(card: ArcmageCard): Card {
  const product = {
    sku: sku(card),
    name: card.name,
    description: [card.ruleText, card.flavorText]
      .map((text) => text?.trim())
      .filter(Boolean)
      .join('\n\n'),
    priceCents: (Number(card.cost) || DEFAULT_COST) * PRICE_CENTS_PER_COST,
    category: card.serie.name,
    // JSON.stringify drops the keys that are undefined.
    attributesJson: JSON.stringify({
      faction: card.faction.name,
      card_type: TYPES[card.type.name] ?? card.type.name,
      subtype: card.subType,
      cost: card.cost,
      // A city only has a defense.
      strength: card.defense && `${card.attack ?? '-'}/${card.defense}`,
      // The licence asks to name the author of the picture.
      illustrator: card.artist,
      source: card.artworkLicensor,
    }),
  };
  return { product, image: ARCMAGE + card.webp };
}
