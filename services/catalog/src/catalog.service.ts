import { status } from '@grpc/grpc-js';
import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { RpcException } from '@nestjs/microservices';
import { Prisma, PrismaClient } from './generated/prisma/client.js';

export type SaleMode = 'direct' | 'auction' | 'hidden';

export interface ProductInput {
  sku: string;
  name: string;
  description: string;
  priceCents: number;
  imageUrl: string;
  category: string;
  saleMode?: SaleMode;
  attributesJson: string;
}

const logger = new Logger('catalog');
const MAX_ITEMS = 100;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

@Injectable()
export class CatalogService implements OnApplicationShutdown {
  constructor(private readonly prisma: PrismaClient) {}

  async getProduct(id: string) {
    checkIds([id]);
    const product = await this.prisma.product.findUnique({ where: { id } });
    if (!product) throw refuse(status.NOT_FOUND, `no product ${id}`);
    return product;
  }

  getProducts(ids: string[]) {
    checkIds(ids);
    return this.prisma.product.findMany({ where: { id: { in: ids } } });
  }

  async listProducts(category: string, page: number, pageSize: number) {
    // PostgreSQL would reject it with an internal error.
    if (category.includes('\0')) throw invalid('category contains a null byte');
    if (page < 1) throw invalid('page starts at 1');
    if (pageSize < 1 || pageSize > MAX_ITEMS) throw invalid(`page_size is 1 to ${MAX_ITEMS}`);

    const visible = { saleMode: { not: 'hidden' } };
    const where = category ? { ...visible, category } : visible;
    const [products, total, categories] = await Promise.all([
      this.prisma.product.findMany({
        where,
        orderBy: [{ category: 'asc' }, { sku: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.product.count({ where }),
      this.prisma.product.groupBy({
        by: 'category',
        where: visible,
        _count: true,
        orderBy: { category: 'asc' },
      }),
    ]);
    return { products, total, categories };
  }

  upsertProduct(input: ProductInput) {
    const { sku, saleMode, attributesJson, ...fields } = input;
    for (const key of ['sku', 'name', 'imageUrl', 'category'] as const) {
      if (!input[key]) throw invalid(`product "${sku}": ${key} is required`);
    }
    if (!Number.isSafeInteger(input.priceCents) || input.priceCents <= 0)
      throw invalid(`product "${sku}": price_cents must be positive and below 2^53`);

    const data = { ...fields, attributes: parseAttributes(sku, attributesJson) };
    return this.prisma.product.upsert({
      where: { sku },
      create: { ...data, sku, saleMode: saleMode ?? 'direct' },
      // Prisma ignores undefined: without a sale mode, a hidden product stays hidden (ADR 0011).
      update: { ...data, saleMode },
    });
  }

  async checkDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  // Runs after the gRPC server has closed: the last calls still need the database.
  onApplicationShutdown() {
    return this.prisma.$disconnect();
  }
}

// NestJS logs unexpected errors by itself, but not the calls we refuse.
function refuse(code: status, message: string) {
  logger.warn(`call refused, ${status[code]}: ${message}`);
  return new RpcException({ code, message });
}

export function invalid(message: string) {
  return refuse(status.INVALID_ARGUMENT, message);
}

// PostgreSQL would reject a malformed uuid with an internal error.
function checkIds(ids: string[]) {
  if (ids.length > MAX_ITEMS) throw invalid(`${MAX_ITEMS} ids at most`);
  const bad = ids.find((id) => !UUID.test(id));
  if (bad !== undefined) throw invalid(`"${bad}" is not a product id`);
}

function parseAttributes(sku: string, json: string): Prisma.InputJsonObject {
  if (!json) return {};
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw invalid(`product "${sku}": attributes_json is not valid JSON`);
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw invalid(`product "${sku}": attributes_json must be a JSON object`);
  }
  return value as Prisma.InputJsonObject;
}
