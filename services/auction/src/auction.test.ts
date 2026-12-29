import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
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
import { AuctionModule } from './auction.module.js';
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
  await prisma.$executeRaw`TRUNCATE auctions, bids`;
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
