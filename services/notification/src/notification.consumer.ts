import { Consumer, type Message, UnreadableError } from '@kshop/nest-kit';
import { BeforeApplicationShutdown, Injectable, OnApplicationBootstrap } from '@nestjs/common';
import { NotificationService } from './notification.service.js';

// Receives the requests to send an email. Any service can make one.
@Injectable()
export class NotificationConsumer implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly consumer = new Consumer('notification', ['notification.send'], (message) =>
    this.handle(message),
  );

  constructor(private readonly notifications: NotificationService) {}

  onApplicationBootstrap() {
    this.consumer.start();
  }

  // Runs before the database connections are closed: the last message still needs them.
  beforeApplicationShutdown() {
    return this.consumer.stop();
  }

  async handle({ id, type, data: { to, template, params } }: Message) {
    if (type !== 'notification.send') throw new UnreadableError(`unknown type ${type}`);
    if (typeof to !== 'string' || typeof template !== 'string') {
      throw new UnreadableError('to or template is missing');
    }
    await this.notifications.send(id, to, template, params);
  }
}
