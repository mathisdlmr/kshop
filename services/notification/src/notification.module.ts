import { env, tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
import { NotificationConsumer } from './notification.consumer.js';
import { NotificationService } from './notification.service.js';

@Module({
  imports: [tracing('notification')],
  providers: [
    NotificationService,
    NotificationConsumer,
    {
      provide: PrismaClient,
      useFactory: () => {
        const connectionString = env('NOTIFICATION_DATABASE_URL');
        const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 10_000 };
        return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...timeouts }) });
      },
    },
  ],
})
export class NotificationModule {}
