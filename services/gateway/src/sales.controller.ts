import type { Metadata } from '@grpc/grpc-js';
import {
  AUCTION_SERVICE_NAME,
  type AuctionServiceClient,
  AuctionStatus,
} from '@kshop/contracts/auction';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
} from '@kshop/contracts/catalog';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Inject,
  Param,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { toJson } from './auctions.controller.js';
import { isInt32 } from './int32.js';
import { AdminGuard, UserMetadata } from './session.js';

// How a card is sold: directly or by auction.
@Controller('api/admin')
@UseGuards(AdminGuard)
export class SalesController {
  constructor(
    @Inject(AUCTION_SERVICE_NAME) private readonly auctions: AuctionServiceClient,
    @Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient,
  ) {}

  // A duration and not a date: the clock of the browser does not matter. Only the types are checked
  // here. Auction refuses the values out of range, and a second open auction.
  @Post('auctions')
  async createAuction(@UserMetadata() user: Metadata, @Body() body?: Record<string, unknown>) {
    const { productId, startCents, durationSeconds } = body ?? {};
    if (typeof productId !== 'string' || !isInt32(startCents) || !isInt32(durationSeconds)) {
      throw new BadRequestException('productId, startCents or durationSeconds is not valid');
    }
    const endsAt = { seconds: Math.floor(Date.now() / 1000) + durationSeconds, nanos: 0 };
    const request = { productId, startCents, endsAt };
    return toJson((await firstValueFrom(this.auctions.createAuction(request, user))).auction!);
  }

  // Only "direct": the route above is the way to an auction.
  @Put('products/:id/sale-mode')
  async setSaleMode(@Param('id') id: string, @Body() body?: { saleMode?: unknown }) {
    if (body?.saleMode !== 'direct') throw new BadRequestException('saleMode is not direct');
    // If an auction is being created at the same moment, the card can be sold in both ways.
    // Accepted: only admins do this, rarely.
    const latest = { productId: id, page: 1, pageSize: 1 }; // the open ones come first
    const { auctions } = await firstValueFrom(this.auctions.listAuctions(latest));
    if (auctions[0]?.status === AuctionStatus.AUCTION_STATUS_OPEN) {
      throw new ConflictException(`product ${id} has an open auction`);
    }
    await firstValueFrom(this.catalog.setSaleMode({ id, saleMode: SaleMode.SALE_MODE_DIRECT }));
    return { id, saleMode: 'direct' };
  }
}
