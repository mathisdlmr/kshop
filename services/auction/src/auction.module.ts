import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { env, grpcClient, tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { AuctionCloser } from './auction.closer.js';
import { AuctionController } from './auction.controller.js';
import { AuctionService } from './auction.service.js';
import { PrismaClient } from './generated/prisma/client.js';

@Module({
  imports: [tracing('auction')],
  controllers: [AuctionController],
  providers: [
    AuctionService,
    AuctionCloser,
    grpcClient('catalog', CATALOG_SERVICE_NAME),
    {
      provide: PrismaClient,
      useFactory: () => {
        const connectionString = env('AUCTION_DATABASE_URL');
        const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 10_000 };
        return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...timeouts }) });
      },
    },
  ],
})
export class AuctionModule {}
