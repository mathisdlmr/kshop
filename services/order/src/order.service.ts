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
import { Prisma, PrismaClient } from './generated/prisma/client.js';

export type PaymentMethod = 'test_success' | 'test_declined' | 'test_slow';

interface User {
  id: string;
  email: string;
}

interface LineInput {
  productId: string;
  quantity: number;
}

interface OrderInput {
  idempotencyKey: string;
  lines: LineInput[];
  paymentMethod: PaymentMethod;
}

const WITH_LINES = {
  lines: { orderBy: [{ name: 'asc' }, { productId: 'asc' }] },
} satisfies Prisma.OrderInclude;
export type OrderWithLines = Prisma.OrderGetPayload<{ include: typeof WITH_LINES }>;

const MAX_ITEMS = 100;
const MAX_QUANTITY = 99;
const logger = new Logger('order');

@Injectable()
export class OrderService implements OnApplicationShutdown {
  constructor(
    private readonly prisma: PrismaClient,
    @Inject(CATALOG_SERVICE_NAME) private readonly catalog: CatalogServiceClient,
  ) {}

  // The steps are those of docs/specs/03-commande.md.
  async createOrder(user: User, input: OrderInput) {
    checkInput(input);
    const { idempotencyKey, paymentMethod } = input;
    const sameKey = { userId_idempotencyKey: { userId: user.id, idempotencyKey } };
    const existing = await this.prisma.order.findUnique({ where: sameKey, include: WITH_LINES });
    if (existing) return existing;

    const lines = await this.addPrices(input);
    const totalCents = lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
    try {
      // The order and its first message are saved together, or not at all.
      const order = await this.prisma.$transaction(async (tx) => {
        const created = await tx.order.create({
          data: {
            userId: user.id,
            userEmail: user.email,
            status: 'PENDING',
            paymentMethod,
            totalCents,
            idempotencyKey,
            lines: { create: lines },
          },
          include: WITH_LINES,
        });
        await send(tx, 'inventory.reserve', {
          order_id: created.id,
          lines: lines.map((line) => ({ product_id: line.productId, quantity: line.quantity })),
        });
        return created;
      });
      logger.log(`order ${order.id} created`);
      return order;
    } catch (error) {
      // Two calls with the same key at the same time: the database refused the second one.
      if (!isDuplicate(error)) throw error;
      return this.prisma.order.findUniqueOrThrow({ where: sameKey, include: WITH_LINES });
    }
  }

  async getOrder(userId: string, id: string) {
    checkIds([id]);
    const order = await this.prisma.order.findFirst({ where: { id, userId }, include: WITH_LINES });
    if (!order) throw refuse(status.NOT_FOUND, `no order ${id} for this user`);
    return order;
  }

  async listOrders(userId: string, page: number, pageSize: number) {
    if (page < 1) throw invalid('page starts at 1');
    if (pageSize < 1 || pageSize > MAX_ITEMS) throw invalid(`page_size is 1 to ${MAX_ITEMS}`);
    const [orders, total] = await Promise.all([
      this.prisma.order.findMany({
        where: { userId },
        include: WITH_LINES,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.order.count({ where: { userId } }),
    ]);
    return { orders, total };
  }

  async checkDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  // Runs after the gRPC server has closed: the last calls still need the database.
  onApplicationShutdown() {
    return this.prisma.$disconnect();
  }

  // Copies the name, image and price of each product: the order keeps them if the catalog changes.
  private async addPrices({ idempotencyKey, lines }: OrderInput) {
    const ids = lines.map((line) => line.productId);
    const { products } = await firstValueFrom(this.catalog.getProducts({ ids })).catch((error) => {
      throw refuse(status.UNAVAILABLE, `key ${idempotencyKey}: call to catalog failed: ${error}`);
    });
    return lines.map(({ productId, quantity }) => {
      const product = products.find(({ id }) => id === productId);
      if (!product) throw refuse(status.NOT_FOUND, `no product ${productId}`);
      if (product.saleMode !== SaleMode.SALE_MODE_DIRECT) {
        throw refuse(status.FAILED_PRECONDITION, `product ${productId} is not for direct sale`);
      }
      const { name, imageUrl, priceCents } = product;
      return { productId, name, imageUrl, unitPriceCents: priceCents, quantity };
    });
  }
}

function checkInput({ idempotencyKey, lines }: OrderInput) {
  if (!/^[\w-]{1,100}$/.test(idempotencyKey)) {
    throw invalid('idempotency_key must be 1 to 100 letters, digits, "-" or "_"');
  }
  if (lines.length < 1 || lines.length > MAX_ITEMS) throw invalid(`1 to ${MAX_ITEMS} lines`);
  checkIds(lines.map((line) => line.productId));
  for (const { productId, quantity } of lines) {
    if (quantity < 1 || quantity > MAX_QUANTITY) {
      throw invalid(`product ${productId}: quantity is 1 to ${MAX_QUANTITY}`);
    }
  }
  if (new Set(lines.map((line) => line.productId)).size < lines.length) {
    throw invalid('the same product is on two lines');
  }
}

// Writes a message to the outbox. outbox-relay publishes it once the transaction is committed
// (docs/specs/02-messages.md).
function send(tx: Prisma.TransactionClient, type: string, data: Prisma.InputJsonObject) {
  const id = randomUUID();
  const payload = { id, type, version: 1, occurred_at: new Date().toISOString(), data };
  return tx.outbox.create({ data: { id, routingKey: type, payload } });
}

function isDuplicate(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
