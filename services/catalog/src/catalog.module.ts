import { env, tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { PrismaClient } from './generated/prisma/client.js';

@Module({
  imports: [tracing('catalog')],
  controllers: [CatalogController],
  providers: [
    CatalogService,
    {
      provide: PrismaClient,
      useFactory: () => {
        const connectionString = env('CATALOG_DATABASE_URL');
        const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 10_000 };
        return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...timeouts }) });
      },
    },
  ],
})
export class CatalogModule {}
