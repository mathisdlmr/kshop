import { randomUUID } from 'node:crypto';
import { status } from '@grpc/grpc-js';
import {
  CATALOG_SERVICE_NAME,
  type CatalogServiceClient,
  SaleMode,
} from '@kshop/contracts/catalog';
import {
  checkIds,
  invalid,
  refuse,
  setTraceAttribute,
  traceparent,
  UnreadableError,
} from '@kshop/nest-kit';
import { Inject, Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { Prisma, PrismaClient } from './generated/prisma/client.js';
import { type CancelReason, ordersCancelled } from './metrics.js';

type Status = 'PENDING' | 'RESERVED' | 'CONFIRMED' | 'CANCELLED';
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

interface PricedOrder extends OrderInput {
  lines: (LineInput & {
    name: string;
    imageUrl: string;
    category: string;
    unitPriceCents: number;
  })[];
}

// The data of order.create, sent by auction (docs/specs/02-messages.md).
export interface WonAuction {
  auction_id: string;
  user_id: string;
  user_email: string;
  product_id: string;
  name: string;
  image_url: string;
  category: string;
  price_cents: number;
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
    try {
      return await this.prisma.$transaction((tx) =>
        saveOrder(tx, user, { idempotencyKey, paymentMethod, lines }),
      );
    } catch (error) {
      // Two calls with the same key at the same time: the database refused the second one.
      if (!isDuplicate(error)) throw error;
      return this.prisma.order.findUniqueOrThrow({ where: sameKey, include: WITH_LINES });
    }
  }

  // The order of the winner of an auction, at the price of the auction. The saga does the rest.
  async createAuctionOrder(messageId: string, won: WonAuction) {
    await this.prisma.$transaction(async (tx) => {
      if (await alreadyHandled(tx, messageId)) return;
      const line = {
        productId: won.product_id,
        name: won.name,
        imageUrl: won.image_url,
        category: won.category,
        unitPriceCents: won.price_cents,
        quantity: 1,
      };
      await saveOrder(
        tx,
        { id: won.user_id, email: won.user_email },
        {
          // A call to CreateOrder cannot use this key: it refuses the ":".
          idempotencyKey: `auction:${won.auction_id}`,
          paymentMethod: 'test_success',
          lines: [line],
        },
      );
    });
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

  // The saga: moves an order forward when inventory or payment answers. It follows the table of
  // docs/specs/03-commande.md. Everything is saved together, or nothing is and the message is retried.
  async handleAnswer(messageId: string, type: string, orderId: string) {
    setTraceAttribute('order.id', orderId);
    let cancelled: CancelReason | undefined;
    await this.prisma.$transaction(async (tx) => {
      if (await alreadyHandled(tx, messageId)) return;
      switch (type) {
        case 'inventory.reserved':
          if (await changeStatus(tx, orderId, 'PENDING', 'RESERVED')) {
            const order = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
            await send(tx, 'payment.charge', {
              order_id: orderId,
              amount_cents: Number(order.totalCents),
              payment_method: order.paymentMethod,
            });
          }
          break;
        case 'inventory.rejected':
          if (await changeStatus(tx, orderId, 'PENDING', 'CANCELLED', 'out_of_stock')) {
            await announceCancelled(tx, orderId, 'out_of_stock');
            cancelled = 'out_of_stock';
          }
          break;
        case 'payment.succeeded':
          if (await changeStatus(tx, orderId, 'RESERVED', 'CONFIRMED')) {
            await send(tx, 'inventory.confirm', { order_id: orderId });
            const order = await tx.order.findUniqueOrThrow({
              where: { id: orderId },
              include: WITH_LINES,
            });
            await sendEmail(tx, order);
            await announce(tx, 'order.confirmed', orderId, describe(order));
          }
          break;
        case 'payment.failed':
          if (await changeStatus(tx, orderId, 'RESERVED', 'CANCELLED', 'payment_declined')) {
            await send(tx, 'inventory.release', { order_id: orderId });
            await announceCancelled(tx, orderId, 'payment_declined');
            cancelled = 'payment_declined';
          }
          break;
        default:
          throw new UnreadableError(`unknown type ${type}`);
      }
    });
    // After the commit: a message that fails and is tried again counts once.
    if (cancelled) ordersCancelled.inc({ reason: cancelled });
  }

  async checkDatabase() {
    await this.prisma.$queryRaw`SELECT 1`;
  }

  // Runs after the gRPC server has closed: the last calls still need the database.
  onApplicationShutdown() {
    return this.prisma.$disconnect();
  }

  // Copies the name, image, category and price of each product: the order keeps them if the catalog changes.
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
      const { name, imageUrl, category, priceCents } = product;
      return { productId, name, imageUrl, category, unitPriceCents: priceCents, quantity };
    });
  }
}

// RabbitMQ can deliver a message twice: the second time, no row is added.
async function alreadyHandled(tx: Prisma.TransactionClient, messageId: string) {
  const { count } = await tx.processedMessage.createMany({
    data: { id: messageId },
    skipDuplicates: true,
  });
  if (count === 0) logger.log('message already handled', { message_id: messageId });
  return count === 0;
}

// The order and its first messages are saved together, or not at all. The log comes before the commit,
// like in changeStatus.
async function saveOrder(tx: Prisma.TransactionClient, user: User, input: PricedOrder) {
  const { idempotencyKey, paymentMethod, lines } = input;
  const order = await tx.order.create({
    data: {
      userId: user.id,
      userEmail: user.email,
      status: 'PENDING',
      paymentMethod,
      totalCents: lines.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0),
      idempotencyKey,
      lines: { create: lines },
    },
    include: WITH_LINES,
  });
  await send(tx, 'inventory.reserve', {
    order_id: order.id,
    lines: lines.map((line) => ({ product_id: line.productId, quantity: line.quantity })),
  });
  await announce(tx, 'order.created', order.id, describe(order));
  setTraceAttribute('order.id', order.id);
  logger.log('order created', { order_id: order.id, idempotency_key: idempotencyKey });
  return order;
}

// Asks notification to tell the user. The email contains only what is in the message.
async function sendEmail(tx: Prisma.TransactionClient, order: OrderWithLines) {
  await send(tx, 'notification.send', {
    to: order.userEmail,
    template: 'order_confirmed',
    params: {
      order_id: order.id,
      total_cents: Number(order.totalCents),
      lines: order.lines.map(({ name, quantity, unitPriceCents }) => {
        return { name, quantity, unit_price_cents: Number(unitPriceCents) };
      }),
    },
  });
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

// Returns false if the order is not in the expected status: the message came too late, or the order
// does not exist. The log comes before the commit: if that fails, the message is tried and logged
// again.
async function changeStatus(
  tx: Prisma.TransactionClient,
  id: string,
  from: Status,
  to: Status,
  cancelReason?: CancelReason,
) {
  const { count } = await tx.order.updateMany({
    where: { id, status: from },
    data: { status: to, cancelReason },
  });
  if (count === 0) logger.warn(`order not ${from}, it does not become ${to}`, { order_id: id });
  else logger.log(`order ${to}`, { order_id: id, reason: cancelReason });
  return count === 1;
}

// What the readers of Kafka need to know: they never call this service. No email address, because
// Kafka keeps its messages forever.
function describe(order: OrderWithLines) {
  return {
    order_id: order.id,
    user_id: order.userId,
    total_cents: Number(order.totalCents),
    lines: order.lines.map((line) => ({
      product_id: line.productId,
      name: line.name,
      image_url: line.imageUrl,
      category: line.category,
      unit_price_cents: Number(line.unitPriceCents),
      quantity: line.quantity,
    })),
  };
}

async function announceCancelled(
  tx: Prisma.TransactionClient,
  orderId: string,
  reason: CancelReason,
) {
  const { userId } = await tx.order.findUniqueOrThrow({ where: { id: orderId } });
  await announce(tx, 'order.cancelled', orderId, { order_id: orderId, user_id: userId, reason });
}

// Asks one service to do something. Writes the message to the outbox: outbox-relay publishes it once
// the transaction is committed, to RabbitMQ if it has no topic (docs/specs/02-messages.md).
function send(
  tx: Prisma.TransactionClient,
  type: string,
  data: Prisma.InputJsonObject,
  kafka: { topic?: string; key?: string } = {},
) {
  const id = randomUUID();
  const payload = { id, type, version: 1, occurred_at: new Date().toISOString(), data };
  return tx.outbox.create({
    data: { id, routingKey: type, payload, traceparent: traceparent(), ...kafka },
  });
}

// Tells what happened to an order, through Kafka, to whoever wants to know. The key keeps the
// messages of an order in their order.
function announce(
  tx: Prisma.TransactionClient,
  type: string,
  orderId: string,
  data: Prisma.InputJsonObject,
) {
  return send(tx, type, data, { topic: 'orders.events', key: orderId });
}

function isDuplicate(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
