import { runImport } from '@kshop/importer-kit';
import { getAllSetIds, getCards } from './scryfall.js';

// Usage: main.js [--all | set codes]
await runImport({
  defaultSets: ['blb', 'woe'],
  defaultImage: new URL('../../../themes/magic/default.webp', import.meta.url),
  getAllSetIds,
  getCards,
});
