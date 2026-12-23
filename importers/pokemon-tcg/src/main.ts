import 'reflect-metadata';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
} from '@kshop/contracts/catalog';
import { grpcOptions } from '@kshop/nest-kit';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { Images } from './images.js';
import { getAllSetIds, getCard, getCardIds, getGenerations, toProduct } from './tcgdex.js';

// Usage: main.js [--all | set ids]
const DEFAULT_SETS = ['me01', 'me02', 'sv01'];
const PARALLEL_CARDS = 8;

const catalogUrl = process.env.CATALOG_GRPC_URL;
if (!catalogUrl) throw new Error('CATALOG_GRPC_URL is not set');
const client = new ClientGrpcProxy(grpcOptions('catalog', catalogUrl).options);
const catalog = client.getService<CatalogServiceClient>(CATALOG_SERVICE_NAME);
const images = new Images();

// These two also stop the import at once if the catalog or the bucket cannot be reached.
const before = await countProducts();
await images.copyDefault();
const generations = await getGenerations();

const args = process.argv.slice(2);
const setIds = args.includes('--all') ? await getAllSetIds() : args.length ? args : DEFAULT_SETS;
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
client.close();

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
  await firstValueFrom(
    catalog.upsertProduct({ ...product, saleMode: SaleMode.SALE_MODE_UNSPECIFIED }),
  );
}

// fetch hides the useful part of a network error in its cause.
function reason(error: unknown) {
  return error instanceof Error && error.cause ? `${error} (${error.cause})` : String(error);
}

async function countProducts() {
  const request = { category: '', page: 1, pageSize: 1 };
  return (await firstValueFrom(catalog.listProducts(request))).total;
}
