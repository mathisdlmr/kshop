import 'reflect-metadata';
import { createServer } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { status } from '@grpc/grpc-js';
import { CatalogServiceControllerMethods, SaleMode } from '@kshop/contracts/catalog';
import { grpcOptions } from '@kshop/nest-kit';
import { Controller, INestApplication, INestMicroservice, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { RpcException } from '@nestjs/microservices';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { GatewayModule } from './gateway.module.js';

const CATALOG_URL = '127.0.0.1:50940';
const PRODUCT = {
  id: 'known',
  sku: 'a-1',
  name: 'Card',
  description: '',
  priceCents: 250,
  imageUrl: '/api/images/a-1.webp',
  category: 'first',
};

// A real gRPC server with fixed answers. The id chooses the answer.
@Controller()
@CatalogServiceControllerMethods()
class FakeCatalog {
  async getProduct({ id }: { id: string }) {
    if (id === 'slow') await sleep(4_000);
    if (id === 'crash') throw new Error('secret detail');
    // An id such as NOT_FOUND asks for that error.
    const code = status[id as keyof typeof status];
    if (code) throw new RpcException({ code, message: `the reason of ${id}` });
    return {
      product: { ...PRODUCT, saleMode: SaleMode.SALE_MODE_AUCTION, attributesJson: '{"hp":60}' },
    };
  }
  getProducts() {}
  upsertProduct() {}
  // Sends the request back, to check what the gateway asked for.
  listProducts(request: object) {
    const attributesJson = JSON.stringify(request);
    return {
      products: [{ ...PRODUCT, saleMode: SaleMode.SALE_MODE_DIRECT, attributesJson }],
      total: 1,
      categories: [{ name: 'first', productCount: 1 }],
    };
  }
}

@Module({ controllers: [FakeCatalog] })
class FakeCatalogModule {}

// Just enough S3 to read one image. The other keys are missing, broken or too slow.
const bucket = createServer((request, response) => {
  // Also answers to the keys that the gateway must refuse by itself.
  if (/a-1\.(webp|png)/.test(request.url ?? '')) return response.end('image');
  if (request.url?.startsWith('/images/broken.webp')) return response.writeHead(403).end();
  if (request.url?.startsWith('/images/frozen.webp')) {
    // The headers arrive, the content never does.
    return response.writeHead(200, { 'content-length': 5 }).write('i');
  }
  response.writeHead(404).end('<Error><Code>NoSuchKey</Code></Error>');
});

let catalog: INestMicroservice;
let app: INestApplication;
let url: string;

beforeAll(async () => {
  await new Promise<void>((resolve) => bucket.listen(50941, '127.0.0.1', resolve));
  Object.assign(process.env, {
    CATALOG_GRPC_URL: CATALOG_URL,
    S3_ENDPOINT: 'http://127.0.0.1:50941',
    S3_REGION: 'garage',
    S3_BUCKET: 'images',
    S3_ACCESS_KEY_ID: 'id',
    S3_SECRET_ACCESS_KEY: 'secret',
  });
  const options = { ...grpcOptions('catalog', CATALOG_URL), logger: false as const };
  catalog = await NestFactory.createMicroservice(FakeCatalogModule, options);
  await catalog.listen();
  app = await NestFactory.create(GatewayModule, { logger: false });
  await app.listen(0, '127.0.0.1');
  url = await app.getUrl();
});

afterAll(async () => {
  await app?.close();
  await catalog?.close();
  bucket.closeAllConnections();
  bucket.close();
});

async function get(path: string) {
  const response = await fetch(url + path);
  return { status: response.status, body: await response.json() };
}

test('returns a product', async () => {
  expect(await get('/api/products/known')).toEqual({
    status: 200,
    body: { ...PRODUCT, saleMode: 'auction', attributes: { hp: 60 } },
  });
});

test.each([
  ['', { category: '', page: 1, pageSize: 24 }],
  ['?category=first&page=2&pageSize=10', { category: 'first', page: 2, pageSize: 10 }],
])('lists products with "%s"', async (query, request) => {
  expect(await get(`/api/products${query}`)).toEqual({
    status: 200,
    body: {
      products: [{ ...PRODUCT, saleMode: 'direct', attributes: request }],
      total: 1,
      categories: [{ name: 'first', productCount: 1 }],
    },
  });
});

test.each([
  ['INVALID_ARGUMENT', 400],
  ['UNAUTHENTICATED', 401],
  ['PERMISSION_DENIED', 403],
  ['NOT_FOUND', 404],
  ['ALREADY_EXISTS', 409],
  ['FAILED_PRECONDITION', 409],
])('the gRPC error %s is a %i', async (code, http) => {
  expect(await get(`/api/products/${code}`)).toEqual({
    status: http,
    body: { error: { code, message: `the reason of ${code}` } },
  });
});

test.each(['?page=abc', '?page=1.7', '?pageSize='])('"%s" is a 400', async (query) => {
  expect(await get(`/api/products${query}`)).toMatchObject({
    status: 400,
    body: { error: { code: 'INVALID_ARGUMENT' } },
  });
});

test('an unknown route is a 404', async () => {
  expect(await get('/api/nothing')).toMatchObject({
    status: 404,
    body: { error: { code: 'NOT_FOUND' } },
  });
});

test('an internal error is a 500 that reveals nothing', async () => {
  const { status, body } = await get('/api/products/crash');
  expect(status).toBe(500);
  expect(body.error.code).toBe('INTERNAL');
  expect(JSON.stringify(body)).not.toContain('secret');
});

test('a service that does not answer in 2 seconds is a 503', async () => {
  const start = Date.now();
  expect(await get('/api/products/slow')).toMatchObject({
    status: 503,
    body: { error: { code: 'DEADLINE_EXCEEDED' } },
  });
  expect(Date.now() - start).toBeLessThan(2_800);
});

test('serves an image that the browser can keep', async () => {
  const response = await fetch(`${url}/api/images/a-1.webp`);
  expect(response.status).toBe(200);
  expect(response.headers.get('content-type')).toBe('image/webp');
  expect(response.headers.get('cache-control')).toContain('max-age=2592000');
  expect(await response.text()).toBe('image');
});

test.each([
  ['missing.webp', 404],
  // The bucket has these two, but the gateway does not ask for them.
  ['a-1.png', 404],
  ['..%2Fother%2Fa-1.webp', 404],
  ['broken.webp', 500],
  ['frozen.webp', 500],
])('the image %s is a %i that the browser does not keep', { timeout: 8_000 }, async (key, http) => {
  const response = await fetch(`${url}/api/images/${key}`);
  expect(response.status).toBe(http);
  expect(response.headers.get('cache-control')).toBeNull();
  expect(await response.json()).toHaveProperty('error.code');
});

// Last: it stops the fake catalog.
test('a service that is down is a 503 that does not reveal its address', async () => {
  await catalog.close();
  const { status, body } = await get('/api/products/known');
  expect(status).toBe(503);
  expect(body.error.code).toBe('UNAVAILABLE');
  expect(JSON.stringify(body)).not.toContain('50940');
});
