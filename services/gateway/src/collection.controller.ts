import type { Metadata } from '@grpc/grpc-js';
import { COLLECTION_SERVICE_NAME, type CollectionServiceClient } from '@kshop/contracts/collection';
import { CATALOG_SERVICE_NAME, type CatalogServiceClient } from '@kshop/contracts/catalog';
import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Put,
  Query,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { isInt32 } from './int32.js';
import { UserGuard, UserMetadata } from './session.js';

@Controller('api/collection')
@UseGuards(UserGuard)
export class CollectionController {
  constructor(
    @Inject(COLLECTION_SERVICE_NAME) private readonly collection: CollectionServiceClient,
    @Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient,
  ) {}

  @Get()
  get(
    @UserMetadata() user: Metadata,
    @Query('category') category = '',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    return firstValueFrom(this.collection.getCollection({ category, page, pageSize }, user));
  }

  @Get(':productId')
  getQuantity(@UserMetadata() user: Metadata, @Param('productId') productId: string) {
    return firstValueFrom(this.collection.getOwnedQuantity({ productId }, user));
  }

  // The quantity replaces the one added before. 0 removes it. The bought copies stay.
  @Put(':productId')
  async setAdded(
    @UserMetadata() user: Metadata,
    @Param('productId') productId: string,
    @Body() body?: { quantity?: unknown },
  ) {
    const quantity = body?.quantity;
    if (!isInt32(quantity)) throw new BadRequestException('quantity is not an integer');
    // The browser does not choose the name nor the image of a product.
    const { product } = await firstValueFrom(this.catalog.getProduct({ id: productId }));
    const { name, imageUrl, category } = product!;
    const added = { productId, name, imageUrl, category, quantity };
    await firstValueFrom(this.collection.setAddedQuantity(added, user));
    return this.getQuantity(user, productId);
  }
}
