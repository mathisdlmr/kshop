import { Metadata, status } from '@grpc/grpc-js';
import {
  Auction as AuctionMessage,
  AuctionServiceController,
  AuctionServiceControllerMethods,
  AuctionStatus,
  CreateAuctionRequest,
  GetAuctionRequest,
  ListAuctionsRequest,
  PlaceBidRequest,
} from '@kshop/contracts/auction';
import { invalid, refuse } from '@kshop/nest-kit';
import { Controller } from '@nestjs/common';
import { AuctionService } from './auction.service.js';
import type { Auction } from './generated/prisma/client.js';

@Controller()
@AuctionServiceControllerMethods()
export class AuctionController implements AuctionServiceController {
  constructor(private readonly auctions: AuctionService) {}

  async createAuction(request: CreateAuctionRequest, metadata?: Metadata) {
    const { productId, startCents, endsAt } = request;
    if (!endsAt) throw invalid('ends_at is missing');
    const end = new Date(endsAt.seconds * 1000 + endsAt.nanos / 1_000_000);
    const auction = await this.auctions.createAuction(productId, startCents, end);
    return { auction: toMessage(auction, read(metadata, 'x-user-id')) };
  }

  async getAuction({ id }: GetAuctionRequest, metadata?: Metadata) {
    const userId = read(metadata, 'x-user-id');
    const { bids, ...auction } = await this.auctions.getAuction(id);
    return {
      auction: toMessage(auction, userId),
      bids: bids.map((bid) => ({
        amountCents: Number(bid.amountCents),
        isMine: bid.userId === userId,
        createdAt: toTimestamp(bid.createdAt),
      })),
    };
  }

  async listAuctions(request: ListAuctionsRequest, metadata?: Metadata) {
    const { productId, page, pageSize } = request;
    const { auctions, total } = await this.auctions.listAuctions(productId, page, pageSize);
    const userId = read(metadata, 'x-user-id');
    return { auctions: auctions.map((auction) => toMessage(auction, userId)), total };
  }

  async placeBid({ auctionId, amountCents }: PlaceBidRequest, metadata?: Metadata) {
    const id = read(metadata, 'x-user-id');
    const email = read(metadata, 'x-user-email');
    if (!id || !email) throw refuse(status.UNAUTHENTICATED, 'x-user-id or x-user-email is missing');
    const auction = await this.auctions.placeBid({ id, email }, auctionId, amountCents);
    return { auction: toMessage(auction, id) };
  }
}

// The gateway sends the user, if there is one (docs/specs/01-architecture.md).
function read(metadata: Metadata | undefined, key: string) {
  return metadata?.get(key)[0]?.toString();
}

const STATUS_MESSAGES: Record<string, AuctionStatus> = {
  OPEN: AuctionStatus.AUCTION_STATUS_OPEN,
  CLOSED: AuctionStatus.AUCTION_STATUS_CLOSED,
};

// Says if the best offer is the one of the user who asks, never whose it is.
function toMessage(auction: Auction, userId?: string): AuctionMessage {
  return {
    id: auction.id,
    productId: auction.productId,
    name: auction.name,
    imageUrl: auction.imageUrl,
    category: auction.category,
    status: STATUS_MESSAGES[auction.status],
    startCents: Number(auction.startCents),
    bestCents: Number(auction.bestCents ?? 0),
    isMine: auction.bestUserId !== null && auction.bestUserId === userId,
    endsAt: toTimestamp(auction.endsAt),
  };
}

function toTimestamp(date: Date) {
  const milliseconds = date.getTime();
  return {
    seconds: Math.floor(milliseconds / 1000),
    nanos: (milliseconds % 1000) * 1_000_000,
  };
}
