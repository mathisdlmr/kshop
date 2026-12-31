import { runImport } from '@kshop/importer-kit';
import { getAllSetIds, getCard, getCardIds, getGenerations, toCard } from './tcgdex.js';

// Usage: main.js [--all | set ids]
const generations = await getGenerations();

await runImport({
  defaultSets: ['me01', 'me02', 'sv01'],
  defaultImage: new URL('../../../themes/pokemon/default.webp', import.meta.url),
  getAllSetIds,
  getCardIds,
  getCard: async (id) => toCard(await getCard(id), generations),
});
