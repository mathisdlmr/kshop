import 'reflect-metadata';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
} from '@kshop/contracts/catalog';
import { INVENTORY_SERVICE_NAME, type InventoryServiceClient } from '@kshop/contracts/inventory';
import { env, grpcOptions } from '@kshop/nest-kit';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { Images } from './images.js';
import { setFirstStock } from './stock.js';
import { getAllSetIds, getCard, getCardIds, getGenerations, toProduct } from './tcgdex.js';

// Usage: main.js [--all | set ids]
const DEFAULT_SETS = ['me01', 'me02', 'sv01'];
// --all skips the smaller sets: promos, trainer kits. A set given by its id is always imported.
const MIN_CARDS = 50;
const PARALLEL_CARDS = 8;

const catalogClient = new ClientGrpcProxy(grpcOptions('catalog', env('CATALOG_GRPC_URL')).options);
const catalog = catalogClient.getService<CatalogServiceClient>(CATALOG_SERVICE_NAME);
const inventoryClient = new ClientGrpcProxy(
  grpcOptions('inventory', env('INVENTORY_GRPC_URL')).options,
);
const inventory = inventoryClient.getService<InventoryServiceClient>(INVENTORY_SERVICE_NAME);
const images = new Images();

// These three also stop the import at once if a service or the bucket cannot be reached.
const before = await countProducts();
await firstValueFrom(inventory.getStock({ productIds: [] }));
await images.copyDefault();
const generations = await getGenerations();

const args = process.argv.slice(2);
const all = args.includes('--all');
const setIds = all ? await getAllSetIds() : args.length ? args : DEFAULT_SETS;
const failedSets: string[] = [];

for (const [index, setId] of setIds.entries()) {
  const { imported, failed } = await importSet(setId);
  if (failed) failedSets.push(setId);
  console.log(`[${index + 1}/${setIds.length}] ${setId}: ${imported} imported, ${failed} failed`);
}

if (failedSets.length) {
  console.error(`some cards failed, import these sets again: ${failedSets.join(' ')}`);
  process.exitCode = 1;
}
console.log(`visible products: ${before} before, ${await countProducts()} now`);
catalogClient.close();
inventoryClient.close();

async function importSet(setId: string) {
  let imported = 0;
  let failed = 0;
  let cardIds: string[] = [];
  try {
    cardIds = await getCardIds(setId);
  } catch (error) {
    console.error(`${setId}: ${reason(error)}`);
    failed++;
  }
  if (all && !failed && cardIds.length < MIN_CARDS) {
    console.log(`${setId}: skipped, it has ${cardIds.length} cards`);
    return { imported, failed };
  }
  // Each worker takes the next card until none is left.
  async function worker() {
    for (let id = cardIds.shift(); id; id = cardIds.shift()) {
      try {
        await importCard(id);
        imported++;
      } catch (error) {
        console.error(`${id}: ${reason(error)}`);
        failed++;
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL_CARDS }, worker));
  return { imported, failed };
}

async function importCard(id: string) {
  const card = await getCard(id);
  const product = toProduct(card, await images.copy(card), generations);
  // No sale mode: a hidden product stays hidden (ADR 0011).
  const response = await firstValueFrom(
    catalog.upsertProduct({ ...product, saleMode: SaleMode.SALE_MODE_UNSPECIFIED }),
  );
  await setFirstStock(inventory, response.product!.id);
}

// fetch hides the useful part of a network error in its cause.
function reason(error: unknown) {
  return error instanceof Error && error.cause ? `${error} (${error.cause})` : String(error);
}

async function countProducts() {
  const request = { category: '', page: 1, pageSize: 1 };
  return (await firstValueFrom(catalog.listProducts(request))).total;
}
