import type { InventoryServiceClient } from '@kshop/contracts/inventory';
import { firstValueFrom } from 'rxjs';

const FIRST_STOCK = 5;

// Only for a product whose stock was never set: SetStock replaces the quantity, so calling it at
// every import would erase the sales.
export async function setFirstStock(inventory: InventoryServiceClient, productId: string) {
  const { stocks } = await firstValueFrom(inventory.getStock({ productIds: [productId] }));
  if (stocks.length === 0) {
    await firstValueFrom(inventory.setStock({ productId, available: FIRST_STOCK }));
  }
}
