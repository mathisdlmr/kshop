import { INVENTORY_SERVICE_NAME, type InventoryServiceClient } from '@kshop/contracts/inventory';
import {
  BadRequestException,
  Body,
  Controller,
  Inject,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { isInt32 } from './int32.js';
import { AdminGuard } from './session.js';

@Controller('api/admin/stock')
@UseGuards(AdminGuard)
export class StockController {
  constructor(@Inject(INVENTORY_SERVICE_NAME) private readonly inventory: InventoryServiceClient) {}

  @Put(':productId')
  async set(@Param('productId') productId: string, @Body() body?: { available?: unknown }) {
    const available = body?.available;
    if (!isInt32(available)) throw new BadRequestException('available is not an integer');
    const request = { productId, available };
    return (await firstValueFrom(this.inventory.setStock(request))).stock;
  }
}
