import { INVENTORY_SERVICE_NAME, type InventoryServiceClient } from '@kshop/contracts/inventory';
import { BadRequestException, Body, Controller, Inject, Param, Put } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

// Open to everyone until Keycloak (M3).
@Controller('api/admin/stock')
export class StockController {
  constructor(@Inject(INVENTORY_SERVICE_NAME) private readonly inventory: InventoryServiceClient) {}

  @Put(':productId')
  async set(@Param('productId') productId: string, @Body() body?: { available?: unknown }) {
    const available = body?.available;
    if (!Number.isInteger(available)) throw new BadRequestException('available is not an integer');
    const request = { productId, available: available as number };
    return (await firstValueFrom(this.inventory.setStock(request))).stock;
  }
}
