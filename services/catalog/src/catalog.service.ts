import { randomUUID } from 'node:crypto';
import { status } from '@grpc/grpc-js';
import type { Category } from '@kshop/contracts/catalog';
import { checkIds, invalid, refuse, traceparent } from '@kshop/nest-kit';
import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Prisma, PrismaClient, type Product } from './generated/prisma/client.js';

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

const MAX_ITEMS = 100;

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
    if (ids.length > MAX_ITEMS) throw invalid(`${MAX_ITEMS} ids at most`);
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
      // Prisma has no way to take the image of the first product of each group.
      this.prisma.$queryRaw<Category[]>`
        SELECT category AS name, count(*)::integer AS "productCount",
               (array_agg(image_url ORDER BY sku))[1] AS "imageUrl",
               coalesce(logo_url, '') AS "logoUrl"
        FROM products LEFT JOIN categories ON categories.name = category
        WHERE sale_mode <> 'hidden' GROUP BY category, logo_url ORDER BY category`,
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
    // The product and its event are saved together, or not at all. The product comes first: it locks
    // its row, so the events of a product keep their order.
    return this.prisma.$transaction(async (tx) => {
      const product = await tx.product.upsert({
        where: { sku },
        create: { ...data, sku, saleMode: saleMode ?? 'direct' },
        // Prisma ignores undefined: without a sale mode, a hidden product stays hidden (ADR 0011).
        update: { ...data, saleMode },
      });
      await announce(tx, product);
      return product;
    });
  }

  setSaleMode(id: string, saleMode: SaleMode) {
    checkIds([id]);
    return this.prisma.$transaction(async (tx) => {
      const [product] = await tx.product.updateManyAndReturn({ where: { id }, data: { saleMode } });
      if (!product) throw refuse(status.NOT_FOUND, `no product ${id}`);
      await announce(tx, product);
      return product;
    });
  }

  async setCategoryLogo(name: string, logoUrl: string) {
    if (!name || !logoUrl) throw invalid(`category "${name}": name and logo_url are required`);
    const data = { logoUrl };
    await this.prisma.category.upsert({ where: { name }, create: { name, ...data }, update: data });
  }

  async checkDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  // Runs after the gRPC server has closed: the last calls still need the database.
  onApplicationShutdown() {
    return this.prisma.$disconnect();
  }
}

// Writes the whole product to the outbox, even if nothing changed: a new import then sends the whole
// catalogue again. outbox-relay publishes it to Kafka (docs/specs/02-messages.md).
function announce(tx: Prisma.TransactionClient, product: Product) {
  const id = randomUUID();
  const type = 'product.upserted';
  const data = {
    product_id: product.id,
    sku: product.sku,
    name: product.name,
    description: product.description,
    price_cents: Number(product.priceCents),
    image_url: product.imageUrl,
    category: product.category,
    sale_mode: product.saleMode,
    attributes: product.attributes,
  };
  return tx.outbox.create({
    data: {
      id,
      routingKey: type,
      payload: { id, type, version: 1, occurred_at: new Date().toISOString(), data },
      traceparent: traceparent(),
      topic: 'catalog.events',
      key: product.id, // Kafka keeps the last message of each product
    },
  });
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
