import { randomUUID } from 'node:crypto';
import { status } from '@grpc/grpc-js';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
} from '@kshop/contracts/catalog';
import { checkIds, invalid, refuse } from '@kshop/nest-kit';
import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { type Auction, Prisma, PrismaClient } from './generated/prisma/client.js';

interface User {
  id: string;
  email: string;
}

const MAX_CENTS = 1_000_000;
const MAX_ITEMS = 100;
const MAX_DAYS = 30;
const SHOWN_BIDS = 10;
const logger = new Logger('auction');

// PostgreSQL decides who wins, and tells with its own clock when it is over (ADR 0016).
@Injectable()
export class AuctionService implements OnApplicationShutdown {
  constructor(
    private readonly prisma: PrismaClient,
    @Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient,
  ) {}

  async createAuction(productId: string, startCents: number, endsAt: Date) {
    checkIds([productId]);
    checkAmount(startCents);
    await this.checkEnd(endsAt);

    // Catalog first: if the next step fails, the card cannot be bought, and the admin tries again.
    // The other way round, it would be sold in two ways.
    const { name, imageUrl, category } = await this.stopDirectSale(productId);
    try {
      const auction = await this.prisma.auction.create({
        data: { productId, name, imageUrl, category, status: 'OPEN', startCents, endsAt },
      });
      logger.log('auction created', { auction_id: auction.id, product_id: productId });
      return auction;
    } catch (error) {
      if (!isDuplicate(error)) throw error;
      throw refuse(status.FAILED_PRECONDITION, `product ${productId} already has an open auction`);
    }
  }

  async getAuction(id: string) {
    checkIds([id]);
    const auction = await this.prisma.auction.findUnique({
      where: { id },
      include: { bids: { orderBy: { amountCents: 'desc' }, take: SHOWN_BIDS } },
    });
    if (!auction) throw refuse(status.NOT_FOUND, `no auction ${id}`);
    return auction;
  }

  async listAuctions(productId: string, page: number, pageSize: number) {
    if (productId) checkIds([productId]);
    if (page < 1) throw invalid('page starts at 1');
    if (pageSize < 1 || pageSize > MAX_ITEMS) throw invalid(`page_size is 1 to ${MAX_ITEMS}`);

    const where = productId ? { productId } : {};
    // OPEN before CLOSED, then the end closest to now. Prisma cannot sort like this, so this query
    // only gives the ids, in order.
    const filter = productId ? Prisma.sql`WHERE product_id = ${productId}::uuid` : Prisma.empty;
    const ids = await this.prisma.$queryRaw<{ id: string }[]>`
      SELECT id FROM auctions ${filter}
      ORDER BY status DESC, abs(extract(epoch FROM ends_at - now())), id
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}`;
    const [found, total] = await Promise.all([
      this.prisma.auction.findMany({ where: { id: { in: ids.map(({ id }) => id) } } }),
      this.prisma.auction.count({ where }),
    ]);
    return { auctions: ids.map(({ id }) => found.find((auction) => auction.id === id)!), total };
  }

  async placeBid(user: User, auctionId: string, amountCents: number) {
    checkIds([auctionId]);
    checkAmount(amountCents);
    const accepted = await this.prisma.$transaction(async (tx) => {
      // Checks and changes in one query. It locks the row: of two offers at the same time, the
      // second one waits, then is compared with the first one. clock_timestamp() is the time after
      // that wait. now() would be the start of the transaction.
      const count = await tx.$executeRaw`
        UPDATE auctions
        SET best_cents = ${amountCents}, best_user_id = ${user.id}, best_user_email = ${user.email}
        WHERE id = ${auctionId}::uuid AND status = 'OPEN' AND ends_at > clock_timestamp()
          AND ${amountCents} >= start_cents
          AND (best_cents IS NULL OR ${amountCents} > best_cents)`;
      if (count === 0) return undefined;
      await tx.bid.create({ data: { auctionId, userId: user.id, amountCents } });
      return tx.auction.findUniqueOrThrow({ where: { id: auctionId } });
    });
    if (accepted) {
      logger.log('offer accepted', { auction_id: auctionId, amount_cents: amountCents });
      return accepted;
    }

    await this.getAuction(auctionId); // NOT_FOUND if there is none
    const reason = `it is over, or ${amountCents} cents is too low`;
    throw refuse(status.FAILED_PRECONDITION, `auction ${auctionId}: ${reason}`);
  }

  // Closes the auctions that are over, and asks order to create the order of each winner. Everything
  // is saved together, or nothing is and the next turn does it again.
  async closeEnded() {
    const closed = await this.prisma.$transaction(async (tx) => {
      // The status changes first: it waits for the offers in progress, and refuses the next ones.
      const ended = await tx.$queryRaw<{ id: string }[]>`
        UPDATE auctions SET status = 'CLOSED'
        WHERE status = 'OPEN' AND ends_at <= now()
        RETURNING id`;
      if (ended.length === 0) return [];
      const auctions = await tx.auction.findMany({
        where: { id: { in: ended.map(({ id }) => id) } },
      });
      for (const auction of auctions) if (auction.bestUserId) await askForOrder(tx, auction);
      return auctions;
    });
    for (const { id, bestCents } of closed) {
      logger.log('auction closed', { auction_id: id, amount_cents: Number(bestCents ?? 0) });
    }
  }

  async checkDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  // Runs after the gRPC server has closed: the last calls still need the database.
  onApplicationShutdown() {
    return this.prisma.$disconnect();
  }

  private async checkEnd(endsAt: Date) {
    const [{ now }] = await this.prisma.$queryRaw<{ now: Date }[]>`SELECT now()`;
    const days = (endsAt.getTime() - now.getTime()) / 86_400_000;
    // Written this way, an invalid date is refused too.
    if (!(days > 0 && days <= MAX_DAYS)) {
      throw invalid(`ends_at must be in the future, ${MAX_DAYS} days at most`);
    }
  }

  private async stopDirectSale(id: string) {
    const change = { id, saleMode: SaleMode.SALE_MODE_AUCTION };
    const { product } = await firstValueFrom(this.catalog.setSaleMode(change)).catch((error) => {
      if (error.code === status.NOT_FOUND) throw refuse(status.NOT_FOUND, `no product ${id}`);
      throw refuse(status.UNAVAILABLE, `product ${id}: call to catalog failed: ${error}`);
    });
    return product!;
  }
}

// Writes the message to the outbox: outbox-relay publishes it once the transaction is committed.
// It contains the whole line of the order, so that order calls nobody.
function askForOrder(tx: Prisma.TransactionClient, auction: Auction) {
  const id = randomUUID();
  const type = 'order.create';
  const data = {
    auction_id: auction.id,
    user_id: auction.bestUserId,
    user_email: auction.bestUserEmail,
    product_id: auction.productId,
    name: auction.name,
    image_url: auction.imageUrl,
    category: auction.category,
    price_cents: Number(auction.bestCents),
  };
  const payload = { id, type, version: 1, occurred_at: new Date().toISOString(), data };
  return tx.outbox.create({ data: { id, routingKey: type, payload } });
}

function checkAmount(cents: number) {
  if (cents < 1 || cents > MAX_CENTS) throw invalid(`an amount is 1 to ${MAX_CENTS} cents`);
}

function isDuplicate(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
