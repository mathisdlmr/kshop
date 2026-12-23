import { Module } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { CatalogController } from './catalog.controller.js';
import { CatalogService } from './catalog.service.js';
import { PrismaClient } from './generated/prisma/client.js';

@Module({
  controllers: [CatalogController],
  providers: [
    CatalogService,
    {
      provide: PrismaClient,
      useFactory: () => {
        const connectionString = process.env.CATALOG_DATABASE_URL;
        if (!connectionString) throw new Error('CATALOG_DATABASE_URL is not set');
        const timeouts = { connectionTimeoutMillis: 5_000, query_timeout: 10_000 };
        return new PrismaClient({ adapter: new PrismaPg({ connectionString, ...timeouts }) });
      },
    },
  ],
})
export class CatalogModule {}
