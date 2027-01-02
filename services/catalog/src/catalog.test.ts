import 'reflect-metadata';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { status } from '@grpc/grpc-js';
import { CatalogServiceClient, SaleMode, UpsertProductRequest } from '@kshop/contracts/catalog';
import { grpcOptions } from '@kshop/nest-kit';
import { INestMicroservice } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { PostgreSqlContainer, StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { firstValueFrom } from 'rxjs';
import { afterAll, beforeAll, beforeEach, expect, test } from 'vitest';
import { CatalogModule } from './catalog.module.js';
import { PrismaClient } from './generated/prisma/client.js';

// The whole service, called over gRPC, with a real PostgreSQL.
const URL = '127.0.0.1:50951';
const UNKNOWN_ID = '00000000-0000-7000-8000-000000000000';
let postgres: StartedPostgreSqlContainer;
let app: INestMicroservice;
let client: ClientGrpcProxy;
let catalog: CatalogServiceClient;

beforeAll(async () => {
  postgres = await new PostgreSqlContainer('postgres:18-alpine').start();
  process.env.CATALOG_DATABASE_URL = postgres.getConnectionUri();
  execFileSync('pnpm', ['exec', 'prisma', 'migrate', 'deploy']);
  app = await NestFactory.createMicroservice(CatalogModule, {
    ...grpcOptions('catalog', URL),
    logger: false,
  });
  await app.listen();
  client = new ClientGrpcProxy(grpcOptions('catalog', URL).options);
  catalog = client.getService<CatalogServiceClient>('CatalogService');
});

afterAll(async () => {
  client?.close();
  await app?.close();
  await postgres?.stop();
});

beforeEach(() => app.get(PrismaClient).$executeRaw`TRUNCATE products, categories, outbox`);

async function upsert(fields: Partial<UpsertProductRequest> = {}) {
  const request: UpsertProductRequest = {
    sku: 'a-1',
    name: 'Card',
    description: '',
    priceCents: 250,
    imageUrl: '/api/images/a-1.webp',
    category: 'first',
    saleMode: SaleMode.SALE_MODE_UNSPECIFIED,
    attributesJson: '',
    ...fields,
  };
  return (await firstValueFrom(catalog.upsertProduct(request))).product!;
}

const list = (category = '', page = 1, pageSize = 10) =>
  firstValueFrom(catalog.listProducts({ category, page, pageSize }));

test('creates a product, then reads it back', async () => {
  const created = await upsert({ attributesJson: '{"hp":60}' });
  expect(created).toMatchObject({ sku: 'a-1', priceCents: 250, attributesJson: '{"hp":60}' });
  expect(created.saleMode).toBe(SaleMode.SALE_MODE_DIRECT);
  expect(await firstValueFrom(catalog.getProduct({ id: created.id }))).toEqual({
    product: created,
  });
});

test('the same sku updates the product and keeps its id', async () => {
  const first = await upsert();
  const second = await upsert({ name: 'Renamed', priceCents: 300 });
  expect(second).toEqual({ ...first, name: 'Renamed', priceCents: 300 });
  expect((await list()).total).toBe(1);
});

const events = () => app.get(PrismaClient).outbox.findMany({ orderBy: { seq: 'asc' } });

test('announces the product like the example shared with search', async () => {
  const example = JSON.parse(readFileSync('../../contracts/events/product.upserted.json', 'utf8'));
  const { sku, name, description, price_cents, image_url, category, attributes } = example.data;
  const product = await upsert({
    sku,
    name,
    description,
    priceCents: price_cents,
    imageUrl: image_url,
    category,
    attributesJson: JSON.stringify(attributes),
  });
  const [event, ...others] = await events();
  expect(others).toEqual([]);
  expect(event).toMatchObject({ topic: 'catalog.events', key: product.id, sentAt: null });
  expect(event.payload).toEqual({
    ...example,
    id: event.id,
    occurred_at: expect.any(String),
    data: { ...example.data, product_id: product.id },
  });
});

test('announces a product again when it is imported again, even hidden', async () => {
  await upsert({ saleMode: SaleMode.SALE_MODE_HIDDEN });
  await upsert({ priceCents: 300 });
  const [, { payload }] = await events();
  expect(payload).toMatchObject({ data: { sale_mode: 'hidden', price_cents: 300 } });
});

test('keeps no product if its event cannot be written', async () => {
  const prisma = app.get(PrismaClient);
  await prisma.$executeRaw`ALTER TABLE outbox ADD CONSTRAINT broken CHECK (false) NOT VALID`;
  try {
    await expect(upsert()).rejects.toMatchObject({ code: status.UNKNOWN });
  } finally {
    await prisma.$executeRaw`ALTER TABLE outbox DROP CONSTRAINT broken`;
  }
  expect((await list()).total).toBe(0);
});

test('a new import does not put a hidden product back on sale', async () => {
  await upsert({ saleMode: SaleMode.SALE_MODE_HIDDEN });
  expect((await upsert()).saleMode).toBe(SaleMode.SALE_MODE_HIDDEN);
});

test('an existing product can change its sale mode', async () => {
  await upsert();
  for (const saleMode of [SaleMode.SALE_MODE_AUCTION, SaleMode.SALE_MODE_HIDDEN]) {
    expect((await upsert({ saleMode })).saleMode).toBe(saleMode);
  }
});

test('changes only the sale mode, and announces it', async () => {
  const product = await upsert({ attributesJson: '{"hp":60}' });
  const saleMode = SaleMode.SALE_MODE_AUCTION;
  const answer = await firstValueFrom(catalog.setSaleMode({ id: product.id, saleMode }));
  expect(answer.product).toEqual({ ...product, saleMode });
  const [, { payload }] = await events();
  expect(payload).toMatchObject({ data: { product_id: product.id, sale_mode: 'auction' } });
});

test('hidden products are absent from lists but can be read by id', async () => {
  const hidden = await upsert({ saleMode: SaleMode.SALE_MODE_HIDDEN });
  expect(await list()).toEqual({ products: [], total: 0, categories: [] });
  const found = await firstValueFrom(catalog.getProducts({ ids: [hidden.id, UNKNOWN_ID] }));
  expect(found.products).toEqual([hidden]);
});

test('lists by page and category, with every category', async () => {
  await upsert({ sku: 'b-1', category: 'second' });
  await upsert({ sku: 'a-2', imageUrl: '/api/images/a-2.webp' });
  await upsert({ sku: 'a-1' });
  const skus = async (...args: Parameters<typeof list>) =>
    (await list(...args)).products.map((product) => product.sku);

  expect(await skus()).toEqual(['a-1', 'a-2', 'b-1']);
  expect(await skus('', 2, 2)).toEqual(['b-1']);
  expect(await skus('second')).toEqual(['b-1']);
  expect(await list('second')).toMatchObject({
    total: 1,
    categories: [
      { name: 'first', productCount: 2, imageUrl: '/api/images/a-1.webp' },
      { name: 'second', productCount: 1 },
    ],
  });
});

test('an unknown product is NOT_FOUND', async () => {
  const change = { id: UNKNOWN_ID, saleMode: SaleMode.SALE_MODE_AUCTION };
  await expect(firstValueFrom(catalog.setSaleMode(change))).rejects.toMatchObject({
    code: status.NOT_FOUND,
  });
  await expect(firstValueFrom(catalog.getProduct({ id: UNKNOWN_ID }))).rejects.toMatchObject({
    code: status.NOT_FOUND,
  });
});

test.each<[string, () => Promise<unknown>]>([
  ['malformed id', () => firstValueFrom(catalog.getProduct({ id: 'x' }))],
  ['101 ids', () => firstValueFrom(catalog.getProducts({ ids: Array(101).fill(UNKNOWN_ID) }))],
  ['category with a null byte', () => list('\0')],
  ['page 0', () => list('', 0)],
  ['page of 0 products', () => list('', 1, 0)],
  ['page of 101 products', () => list('', 1, 101)],
  ['missing sku', () => upsert({ sku: '' })],
  ['missing name', () => upsert({ name: '' })],
  ['missing image', () => upsert({ imageUrl: '' })],
  ['missing category', () => upsert({ category: '' })],
  ['unknown sale mode', () => upsert({ saleMode: 7 as SaleMode })],
  [
    'no sale mode to set',
    () =>
      firstValueFrom(
        catalog.setSaleMode({ id: UNKNOWN_ID, saleMode: SaleMode.SALE_MODE_UNSPECIFIED }),
      ),
  ],
  ['price above 2^53', () => upsert({ priceCents: 2 ** 60 })],
  ['free product', () => upsert({ priceCents: 0 })],
  ['broken attributes', () => upsert({ attributesJson: '{' })],
  ['attributes that are not an object', () => upsert({ attributesJson: '[1]' })],
])('%s is INVALID_ARGUMENT', async (_name, call) => {
  await expect(call()).rejects.toMatchObject({ code: status.INVALID_ARGUMENT });
});

test('a category has the logo it was given last', async () => {
  const setLogo = (category: string, logoUrl: string) =>
    firstValueFrom(catalog.setCategoryLogo({ category, logoUrl }));
  await setLogo('first', '/old.webp');
  await setLogo('first', '/new.webp');
  await setLogo('without product', '/other.webp');
  await upsert();
  await upsert({ sku: 'b-1', category: 'second' });
  const { categories } = await list();
  expect(categories).toMatchObject([
    { name: 'first', productCount: 1, logoUrl: '/new.webp' },
    { name: 'second', productCount: 1, logoUrl: '' },
  ]);
  await expect(setLogo('first', '')).rejects.toMatchObject({ code: status.INVALID_ARGUMENT });
});
