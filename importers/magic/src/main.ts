import { runImport } from '@kshop/importer-kit';
import { getAllSetIds, getCard, getCardIds } from './scryfall.js';

// Usage: main.js [--all | set codes]
await runImport({
  defaultSets: ['blb', 'woe'],
  defaultImage: new URL('../../../themes/magic/default.webp', import.meta.url),
  getAllSetIds,
  getCardIds,
  getCard,
});
