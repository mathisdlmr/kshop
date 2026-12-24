import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { env, grpcClient, tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from './generated/prisma/client.js';
import { OrderConsumer } from './order.consumer.js';
import { OrderController } from './order.controller.js';
import { OrderService } from './order.service.js';

@Module({
  imports: [tracing('order')],
  controllers: [OrderController],
  providers: [
    OrderService,
    OrderConsumer,
    grpcClient('catalog', CATALOG_SERVICE_NAME),
    {
      provide: PrismaClient,
      useFactory: () => {
        const connectionString = env('ORDER_DATABASE_URL');
        const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 10_000 };
        return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...timeouts }) });
      },
    },
  ],
})
export class OrderModule {}
