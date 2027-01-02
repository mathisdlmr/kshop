import { runImport } from '@kshop/importer-kit';
import { getAllCards, getSeries, toCards } from './arcmage.js';

// Usage: main.js [series names]. Every series without argument: there are only a few.
const cards = await getAllCards();

await runImport({
  defaultSets: getSeries(cards),
  defaultImage: new URL('../../../themes/arcmage/default.webp', import.meta.url),
  getAllSetIds: async () => getSeries(cards),
  getCards: async (series) => toCards(cards, series),
});
