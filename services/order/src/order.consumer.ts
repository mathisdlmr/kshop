import { Consumer, isUuid, Message, UnreadableError } from '@kshop/nest-kit';
import { BeforeApplicationShutdown, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { OrderService, type WonAuction } from './order.service.js';

const MESSAGE_TYPES = [
  'order.create',
  'inventory.reserved',
  'inventory.rejected',
  'payment.succeeded',
  'payment.failed',
];

// Receives the answers of inventory and payment, and the auctions won.
@Injectable()
export class OrderConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly consumer = new Consumer('order', MESSAGE_TYPES, (message) =>
    this.handle(message),
  );

  constructor(private readonly orders: OrderService) {}

  onApplicationBootstrap() {
    this.consumer.start();
  }

  // Runs before the database connections are closed: the last message still needs them.
  beforeApplicationShutdown() {
    return this.consumer.stop();
  }

  async handle({ id, type, data }: Message) {
    if (type === 'order.create') {
      return this.orders.createAuctionOrder(id, readWonAuction(data));
    }
    if (!isUuid(data.order_id)) throw new UnreadableError('order_id is missing or malformed');
    await this.orders.handleAnswer(id, type, data.order_id);
  }
}

// Checks every field here: an error of Prisma would write them all to the logs, the email too.
function readWonAuction(data: Message['data']) {
  const texts = ['user_id', 'user_email', 'name', 'image_url', 'category'];
  const wrong = [
    ...['auction_id', 'product_id'].filter((field) => !isUuid(data[field])),
    ...texts.filter((field) => typeof data[field] !== 'string'),
    ...['price_cents'].filter((field) => !Number.isInteger(data[field])),
  ];
  if (wrong.length) throw new UnreadableError(`missing or malformed: ${wrong.join(', ')}`);
  return data as unknown as WonAuction;
}
