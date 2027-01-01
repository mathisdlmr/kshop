import type { Metadata } from '@grpc/grpc-js';
import {
  type Auction,
  AUCTION_SERVICE_NAME,
  type AuctionServiceClient,
  AuctionStatus,
} from '@kshop/contracts/auction';
import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Inject,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { OptionalUserGuard, UserGuard, UserMetadata } from './session.js';
import { toDate } from './timestamp.js';

@Controller('api/auctions')
export class AuctionsController {
  constructor(@Inject(AUCTION_SERVICE_NAME) private readonly auctions: AuctionServiceClient) {}

  @Get()
  @UseGuards(OptionalUserGuard)
  async list(
    @UserMetadata() user: Metadata,
    @Query('productId') productId = '',
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    const request = { productId, page, pageSize };
    const { auctions, total } = await firstValueFrom(this.auctions.listAuctions(request, user));
    return { auctions: auctions.map(toJson), total };
  }

  @Get(':id')
  @UseGuards(OptionalUserGuard)
  async get(@UserMetadata() user: Metadata, @Param('id') id: string) {
    const { auction, bids } = await firstValueFrom(this.auctions.getAuction({ id }, user));
    return {
      ...toJson(auction!),
      bids: bids.map((bid) => ({ ...bid, createdAt: toDate(bid.createdAt!) })),
    };
  }

  // Only the type is checked here. Auction refuses the offers that are too low or too late.
  @Post(':id/bids')
  @UseGuards(UserGuard)
  async bid(
    @UserMetadata() user: Metadata,
    @Param('id') auctionId: string,
    @Body() body?: { amountCents?: unknown },
  ) {
    const amountCents = body?.amountCents;
    if (!isWhole(amountCents)) throw new BadRequestException('amountCents is not an integer');
    const request = { auctionId, amountCents };
    const { auction } = await firstValueFrom(this.auctions.placeBid(request, user));
    return toJson(auction!);
  }
}

// Amounts are int64 in the contracts.
function isWhole(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

export function toJson(auction: Auction) {
  return {
    ...auction,
    status: AuctionStatus[auction.status].replace('AUCTION_STATUS_', ''),
    endsAt: toDate(auction.endsAt!),
  };
}
