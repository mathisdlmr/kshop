import { Consumer, isUuid, Message, UnreadableError } from '@kshop/nest-kit';
import { BeforeApplicationShutdown, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { OrderService } from './order.service.js';

const MESSAGE_TYPES = [
  'inventory.reserved',
  'inventory.rejected',
  'payment.succeeded',
  'payment.failed',
];

// Receives the answers of inventory and payment.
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
    if (!isUuid(data.order_id)) throw new UnreadableError('order_id is missing or malformed');
    await this.orders.handleAnswer(id, type, data.order_id);
  }
}
