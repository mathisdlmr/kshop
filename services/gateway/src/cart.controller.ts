import type { Metadata } from '@grpc/grpc-js';
import { CART_SERVICE_NAME, type CartServiceClient } from '@kshop/contracts/cart';
import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Put,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { isInt32 } from './int32.js';
import { UserGuard, UserMetadata } from './session.js';

// Only ids and quantities: the page asks /api/products for the names and the prices.
@Controller('api/cart')
@UseGuards(UserGuard)
export class CartController {
  constructor(@Inject(CART_SERVICE_NAME) private readonly cart: CartServiceClient) {}

  @Get()
  get(@UserMetadata() user: Metadata) {
    return firstValueFrom(this.cart.getCart({}, user));
  }

  // The quantity replaces the previous one. 0 removes the product.
  @Put('items/:productId')
  async setItem(
    @UserMetadata() user: Metadata,
    @Param('productId') productId: string,
    @Body() body?: { quantity?: unknown },
  ) {
    const quantity = body?.quantity;
    if (!isInt32(quantity)) throw new BadRequestException('quantity is not an integer');
    return firstValueFrom(this.cart.setItem({ productId, quantity }, user));
  }

  @Delete()
  async clear(@UserMetadata() user: Metadata) {
    await firstValueFrom(this.cart.clearCart({}, user));
    return { items: [] };
  }
}
