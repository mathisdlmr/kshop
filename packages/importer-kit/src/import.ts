import 'reflect-metadata';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
  type UpsertProductRequest,
} from '@kshop/contracts/catalog';
import { INVENTORY_SERVICE_NAME, type InventoryServiceClient } from '@kshop/contracts/inventory';
import { env, grpcOptions } from '@kshop/nest-kit';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { DEFAULT_IMAGE, Images } from './images.js';
import { setFirstStock } from './stock.js';

// What an importer knows about its game. The rest of the import is the same for every game.
export interface Source {
  defaultSets: string[]; // imported without argument
  defaultImage: URL; // the file for the cards without image
  getAllSetIds(): Promise<string[]>;
  getCards(setId: string): Promise<CardToLoad[]>;
  // Only for a source with logos. The home page shows the sets that have one.
  getLogo?(setId: string): Promise<{ category: string; url?: string }>;
}

// A card is loaded at the last moment: with some sources, it is one more request.
export interface CardToLoad {
  id: string; // for the logs
  load(): Promise<Card>;
}

export interface Card {
  product: Omit<UpsertProductRequest, 'saleMode' | 'imageUrl'>;
  image?: string; // where to download it, in webp
}

// --all skips the smaller sets: promos and other small products. A set given by its id is always imported.
const MIN_CARDS = 50;
const PARALLEL_CARDS = 8;

// Imports the sets named on the command line, or every set with --all.
export async function runImport(source: Source) {
  const catalogClient = new ClientGrpcProxy(
    grpcOptions('catalog', env('CATALOG_GRPC_URL')).options,
  );
  const catalog = catalogClient.getService<CatalogServiceClient>(CATALOG_SERVICE_NAME);
  const inventoryClient = new ClientGrpcProxy(
    grpcOptions('inventory', env('INVENTORY_GRPC_URL')).options,
  );
  const inventory = inventoryClient.getService<InventoryServiceClient>(INVENTORY_SERVICE_NAME);
  const images = new Images();

  // These three also stop the import at once if a service or the bucket cannot be reached.
  const before = await countProducts();
  await firstValueFrom(inventory.getStock({ productIds: [] }));
  await images.copyDefault(source.defaultImage);

  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const setIds = all ? await source.getAllSetIds() : args.length ? args : source.defaultSets;
  const failedSets: string[] = [];

  for (const [index, setId] of setIds.entries()) {
    const { imported, failed } = await importSet(setId);
    if (failed) failedSets.push(setId);
    console.log(`[${index + 1}/${setIds.length}] ${setId}: ${imported} imported, ${failed} failed`);
  }

  if (failedSets.length) {
    console.error(`some cards or logos failed, import these sets again: ${failedSets.join(' ')}`);
    process.exitCode = 1;
  }
  console.log(`visible products: ${before} before, ${await countProducts()} now`);
  catalogClient.close();
  inventoryClient.close();

  async function importSet(setId: string) {
    let imported = 0;
    let failed = 0;
    let cards: CardToLoad[] = [];
    try {
      cards = await source.getCards(setId);
    } catch (error) {
      console.error(`${setId}: ${reason(error)}`);
      failed++;
    }
    if (all && !failed && cards.length < MIN_CARDS) {
      console.log(`${setId}: skipped, it has ${cards.length} cards`);
      return { imported, failed };
    }
    // Each worker takes the next card until none is left.
    async function worker() {
      for (let card = cards.shift(); card; card = cards.shift()) {
        try {
          await importCard(await card.load());
          imported++;
        } catch (error) {
          console.error(`${card.id}: ${reason(error)}`);
          failed++;
        }
      }
    }
    await Promise.all(Array.from({ length: PARALLEL_CARDS }, worker));
    try {
      await importLogo(setId);
    } catch (error) {
      console.error(`${setId}, logo: ${reason(error)}`);
      failed++;
    }
    return { imported, failed };
  }

  async function importCard({ product, image }: Card) {
    const imageUrl = (await images.copy(product.sku, image)) ?? DEFAULT_IMAGE;
    // No sale mode: a hidden product stays hidden (ADR 0011).
    const response = await firstValueFrom(
      catalog.upsertProduct({ ...product, imageUrl, saleMode: SaleMode.SALE_MODE_UNSPECIFIED }),
    );
    await setFirstStock(inventory, response.product!.id);
  }

  async function importLogo(setId: string) {
    const logo = await source.getLogo?.(setId);
    if (!logo) return;
    const logoUrl = await images.copy(`logo-${setId}`, logo.url);
    if (logoUrl) {
      await firstValueFrom(catalog.setCategoryLogo({ category: logo.category, logoUrl }));
    }
  }

  async function countProducts() {
    const request = { category: '', page: 1, pageSize: 1 };
    return (await firstValueFrom(catalog.listProducts(request))).total;
  }
}

// fetch hides the useful part of a network error in its cause.
function reason(error: unknown) {
  return error instanceof Error && error.cause ? `${error} (${error.cause})` : String(error);
}
