import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { Metadata, status } from '@grpc/grpc-js';
import { type AuctionServiceClient, AuctionStatus } from '@kshop/contracts/auction';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
} from '@kshop/contracts/catalog';
import { grpcOptions } from '@kshop/nest-kit';
import { INestMicroservice } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { firstValueFrom, of, throwError } from 'rxjs';
import { afterAll, beforeAll, beforeEach, expect, test, vi } from 'vitest';
import { AuctionCloser } from './auction.closer.js';
import { AuctionModule } from './auction.module.js';
import { AuctionService } from './auction.service.js';
import { PrismaClient } from './generated/prisma/client.js';

// The whole service, called over gRPC, with a real PostgreSQL. The catalog is replaced.
const URL = '127.0.0.1:50959';
const CARD = 'aaaaaaaa-0000-7000-8000-000000000001';
const OTHER_CARD = 'aaaaaaaa-0000-7000-8000-000000000002';
const UNKNOWN = 'aaaaaaaa-0000-7000-8000-000000000009';
const HOUR = 3600;
let postgres: StartedPostgreSqlContainer;
let app: INestMicroservice;
let client: ClientGrpcProxy;
let prisma: PrismaClient;

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
  process.env.AUCTION_DATABASE_URL = postgres.getConnectionUri();
  process.env.CATALOG_GRPC_URL = '127.0.0.1:1'; // nobody answers there
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy']);
  app = await NestFactory.createMicroservice(AuctionModule, {
    ...grpcOptions('auction', URL),
    logger: false,
  });
  // The tests close the auctions themselves, except one.
  vi.spyOn(app.get(AuctionCloser), 'onApplicationBootstrap').mockImplementation(() => {});
  await app.listen();
  client = new ClientGrpcProxy(grpcOptions('auction', URL).options);
  prisma = app.get(PrismaClient);
});

afterAll(async () => {
  client?.close();
  await app?.close();
  await postgres?.stop();
});

const catalog = () => app.get<CatalogServiceClient>(CATALOG_SERVICE_NAME);

beforeEach(async () => {
  await prisma.$executeRaw`TRUNCATE auctions, bids, outbox`;
  vi.restoreAllMocks();
  vi.spyOn(catalog(), 'setSaleMode').mockImplementation(({ id, saleMode }) =>
    of({
      product: {
        id,
        saleMode,
        sku: 'a-1',
        name: 'Card',
        description: '',
        priceCents: 250,
        imageUrl: '/api/images/a.webp',
        category: 'First set',
        attributesJson: '{}',
      },
    }),
  );
});

const auctions = () => client.getService<AuctionServiceClient>('AuctionService');

function as(user?: string) {
  const metadata = new Metadata();
  if (user) {
    metadata.set('x-user-id', user);
    metadata.set('x-user-email', `${user}@example.com`);
  }
  return metadata;
}

const inSeconds = (seconds: number) => ({
  seconds: Math.floor(Date.now() / 1000) + seconds,
  nanos: 0,
});

async function create(productId = CARD, seconds = HOUR, startCents = 100) {
  const request = { productId, startCents, endsAt: inSeconds(seconds) };
  return (await firstValueFrom(auctions().createAuction(request, as('admin')))).auction!;
}

const get = (id: string, user?: string) => firstValueFrom(auctions().getAuction({ id }, as(user)));
const list = (productId = '', page = 1, pageSize = 10) =>
  firstValueFrom(auctions().listAuctions({ productId, page, pageSize }, as()));
const bid = async (auctionId: string, amountCents: number, user?: string) =>
  (await firstValueFrom(auctions().placeBid({ auctionId, amountCents }, as(user)))).auction!;

const end = (id: string, state = 'OPEN') =>
  prisma.$executeRaw`
    UPDATE auctions SET status = ${state}, ends_at = now() - interval '1 minute'
    WHERE id = ${id}::uuid`;

test('creates an auction with a copy of the product, which leaves the direct sale', async () => {
  const auction = await create();
  expect(auction).toMatchObject({
    productId: CARD,
    name: 'Card',
    imageUrl: '/api/images/a.webp',
    category: 'First set',
    status: AuctionStatus.AUCTION_STATUS_OPEN,
    startCents: 100,
    bestCents: 0,
    isMine: false,
  });
  expect(Math.abs(auction.endsAt!.seconds - Date.now() / 1000 - HOUR)).toBeLessThan(60);
  expect(catalog().setSaleMode).toHaveBeenCalledWith({
    id: CARD,
    saleMode: SaleMode.SALE_MODE_AUCTION,
  });
  expect(await get(auction.id)).toEqual({ auction, bids: [] });
});

test('a product has only one open auction, but can have another one later', async () => {
  const first = await create();
  await expect(create()).rejects.toMatchObject({ code: status.FAILED_PRECONDITION });
  await end(first.id, 'CLOSED');
  expect((await create()).id).not.toBe(first.id);
});

test.each([
  [status.NOT_FOUND, status.NOT_FOUND],
  [status.DEADLINE_EXCEEDED, status.UNAVAILABLE],
])('saves nothing if catalog answers with the error %s', async (received, code) => {
  vi.mocked(catalog().setSaleMode).mockReturnValue(
    throwError(() => Object.assign(new Error('no'), { code: received })),
  );
  await expect(create()).rejects.toMatchObject({ code });
  expect((await list()).total).toBe(0);
});

test('a higher offer replaces the best one, and each user only recognises their own', async () => {
  const { id } = await create();
  expect(await bid(id, 100, 'ash')).toMatchObject({ bestCents: 100, isMine: true });
  expect(await bid(id, 150, 'misty')).toMatchObject({ bestCents: 150, isMine: true });

  const seen = await get(id, 'ash');
  expect(seen.auction).toMatchObject({ bestCents: 150, isMine: false });
  expect(seen.bids).toMatchObject([
    { amountCents: 150, isMine: false },
    { amountCents: 100, isMine: true },
  ]);
  expect((await get(id)).bids.map(({ isMine }) => isMine)).toEqual([false, false]);
  expect(JSON.stringify(await get(id))).not.toContain('misty');
});

test('of many equal offers at the same time, only one is accepted', async () => {
  const { id } = await create();
  const users = Array.from({ length: 20 }, (_, i) => `user-${i}`);
  const results = await Promise.allSettled(users.map((user) => bid(id, 500, user)));
  const refused = results.filter((result) => result.status === 'rejected');
  expect(refused).toHaveLength(19);
  for (const { reason } of refused) expect(reason.code).toBe(status.FAILED_PRECONDITION);

  // The row of the auction and the list of offers name the same winner.
  const winner = users[results.findIndex((result) => result.status === 'fulfilled')];
  const [saved, ...others] = await prisma.bid.findMany();
  expect(others).toEqual([]);
  expect(saved).toMatchObject({ userId: winner, amountCents: 500n });
  expect(await prisma.auction.findUnique({ where: { id } })).toMatchObject({
    bestCents: 500n,
    bestUserId: winner,
    bestUserEmail: `${winner}@example.com`,
  });
});

test.each<[string, number, (id: string) => Promise<unknown>]>([
  ['below the start', 99, async () => {}],
  ['equal to the best one', 200, (id) => bid(id, 200, 'misty')],
  ['too late, before the auction is closed', 500, (id) => end(id)],
  ['on a closed auction', 500, (id) => end(id, 'CLOSED')],
])('refuses an offer %s', async (_name, amount, prepare) => {
  const { id } = await create();
  await prepare(id);
  const before = await get(id);
  await expect(bid(id, amount, 'ash')).rejects.toMatchObject({ code: status.FAILED_PRECONDITION });
  expect(await get(id)).toEqual(before);
});

test('refuses an offer that waited behind another one until the end', async () => {
  const { id } = await create();
  let late: Promise<unknown> | undefined;
  await prisma.$transaction(async (other) => {
    // The row stays locked until the end of this transaction, as during another offer.
    await other.$executeRaw`UPDATE auctions SET best_cents = 100,
      ends_at = clock_timestamp() + interval '1 second' WHERE id = ${id}::uuid`;
    late = bid(id, 500, 'ash');
    late.catch(() => {}); // it can fail before the "expect" below
    await sleep(1_500);
  });
  await expect(late).rejects.toMatchObject({ code: status.FAILED_PRECONDITION });
});

const closeEnded = () => app.get(AuctionService).closeEnded();

test('closes an auction that is over, and asks for the order of the winner once', async () => {
  const example = JSON.parse(readFileSync('../../contracts/events/order.create.json', 'utf8'));
  const { product_id, name, image_url, category, user_id, user_email } = example.data;
  const { id } = await create(product_id);
  await prisma.auction.update({ where: { id }, data: { name, imageUrl: image_url, category } });
  const winner = as(user_id);
  winner.set('x-user-email', user_email);
  await bid(id, 150, 'misty');
  await firstValueFrom(auctions().placeBid({ auctionId: id, amountCents: 1200 }, winner));
  const other = await create(OTHER_CARD);

  await end(id);
  await Promise.all([closeEnded(), closeEnded()]);
  await closeEnded();

  expect((await get(id)).auction!.status).toBe(AuctionStatus.AUCTION_STATUS_CLOSED);
  expect((await get(other.id)).auction!.status).toBe(AuctionStatus.AUCTION_STATUS_OPEN);
  const [message, ...others] = await prisma.outbox.findMany();
  expect(others).toEqual([]);
  expect(message).toMatchObject({ routingKey: 'order.create', topic: null, sentAt: null });
  expect(message.payload).toEqual({
    ...example,
    id: message.id,
    occurred_at: expect.any(String),
    data: { ...example.data, auction_id: id },
  });
});

test('an auction without any offer closes without an order', async () => {
  const { id } = await create();
  await end(id);
  await closeEnded();
  expect((await get(id)).auction!.status).toBe(AuctionStatus.AUCTION_STATUS_CLOSED);
  expect(await prisma.outbox.count()).toBe(0);
});

test('an auction stays open if the message for the order cannot be written', async () => {
  const { id } = await create();
  await bid(id, 100, 'ash');
  await end(id);
  await prisma.$executeRaw`ALTER TABLE outbox ADD CONSTRAINT broken CHECK (false) NOT VALID`;
  try {
    await expect(closeEnded()).rejects.toThrow();
  } finally {
    await prisma.$executeRaw`ALTER TABLE outbox DROP CONSTRAINT broken`;
  }
  expect((await get(id)).auction!.status).toBe(AuctionStatus.AUCTION_STATUS_OPEN);
});

test('closing waits for an offer in progress, and gives the card to it', async () => {
  const { id } = await create();
  await bid(id, 100, 'ash');
  await end(id);
  let closing: Promise<void> | undefined;
  await prisma.$transaction(async (tx) => {
    // An offer accepted just before the end, not committed yet.
    await tx.auction.update({
      where: { id },
      data: { bestCents: 200, bestUserId: 'misty', bestUserEmail: 'misty@example.com' },
    });
    closing = closeEnded();
    await vi.waitFor(async () => {
      const waiting = await prisma.$queryRaw<unknown[]>`
        SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`;
      expect(waiting).toHaveLength(1);
    });
  });
  await closing;
  const [{ payload }] = await prisma.outbox.findMany();
  expect(payload).toMatchObject({ data: { user_id: 'misty', price_cents: 200 } });
});

test('the closer works by itself', async () => {
  const { id } = await create();
  await end(id);
  const closer = new AuctionCloser(app.get(AuctionService));
  closer.onApplicationBootstrap();
  const isClosed = async () =>
    expect((await get(id)).auction!.status).toBe(AuctionStatus.AUCTION_STATUS_CLOSED);
  await vi.waitFor(isClosed, { timeout: 5_000 });
  await closer.beforeApplicationShutdown();
});

test('lists the open auctions by end, then the closed ones, the last one first', async () => {
  const cards = [1, 2, 3, 4].map((n) => `aaaaaaaa-0000-7000-8000-00000000001${n}`);
  const late = await create(cards[0], 3 * HOUR);
  const soon = await create(cards[1], HOUR);
  const old = await create(cards[2]);
  const recent = await create(cards[3]);
  await prisma.$executeRaw`
    UPDATE auctions SET status = 'CLOSED', ends_at = now() - interval '2 days'
    WHERE id = ${old.id}::uuid`;
  await end(recent.id, 'CLOSED');

  const order = [soon.id, late.id, recent.id, old.id];
  const ids = async (...args: Parameters<typeof list>) =>
    (await list(...args)).auctions.map(({ id }) => id);
  expect(await ids()).toEqual(order);
  expect(await ids('', 2, 3)).toEqual([old.id]);
  expect(await list(cards[0])).toMatchObject({ total: 1, auctions: [{ id: late.id }] });
  expect(await list(OTHER_CARD)).toEqual({ total: 0, auctions: [] });
});

test('an offer without a user is UNAUTHENTICATED', async () => {
  const { id } = await create();
  await expect(bid(id, 100)).rejects.toMatchObject({ code: status.UNAUTHENTICATED });
});

test('an unknown auction is NOT_FOUND', async () => {
  await expect(get(UNKNOWN)).rejects.toMatchObject({ code: status.NOT_FOUND });
  await expect(bid(UNKNOWN, 100, 'ash')).rejects.toMatchObject({ code: status.NOT_FOUND });
});

test.each<[string, () => Promise<unknown>]>([
  ['a malformed product id', () => create('x')],
  ['a free start', () => create(CARD, HOUR, 0)],
  ['a start above the limit', () => create(CARD, HOUR, 1_000_001)],
  ['an end in the past', () => create(CARD, -60)],
  ['an end in 31 days', () => create(CARD, 31 * 24 * HOUR)],
  [
    'no end',
    () =>
      firstValueFrom(
        auctions().createAuction({ productId: CARD, startCents: 1, endsAt: undefined }),
      ),
  ],
  ['a malformed auction id', () => get('x')],
  ['an offer above the limit', () => bid(UNKNOWN, 1_000_001, 'ash')],
  ['a malformed product filter', () => list('x')],
  ['page 0', () => list('', 0)],
  ['a page of 101 auctions', () => list('', 1, 101)],
])('%s is INVALID_ARGUMENT', async (_name, call) => {
  await expect(call()).rejects.toMatchObject({ code: status.INVALID_ARGUMENT });
  expect(catalog().setSaleMode).not.toHaveBeenCalled();
});
