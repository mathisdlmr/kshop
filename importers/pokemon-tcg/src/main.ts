import { runImport } from '@kshop/importer-kit';
import { getAllSetIds, getCards, getGenerations, getLogo } from './tcgdex.js';

// Usage: main.js [--all | set ids]
const generations = await getGenerations();

await runImport({
  defaultSets: ['me01', 'me02', 'sv01'],
  defaultImage: new URL('../../../themes/pokemon/default.webp', import.meta.url),
  getAllSetIds,
  getCards: (setId) => getCards(setId, generations),
  getLogo,
});
