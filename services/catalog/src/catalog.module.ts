import { fileURLToPath } from 'node:url';
import { KSHOP_CATALOG_V1_PACKAGE_NAME } from '@kshop/contracts/catalog';
import { Module } from '@nestjs/common';
import { GrpcOptions, Transport } from '@nestjs/microservices';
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

export function grpcOptions(url: string): GrpcOptions {
  return {
    transport: Transport.GRPC,
    options: {
      url,
      package: KSHOP_CATALOG_V1_PACKAGE_NAME,
      protoPath: fileURLToPath(
        import.meta.resolve('@kshop/contracts/proto/kshop/catalog/v1/catalog.proto'),
      ),
      // Needed to match the generated types, see docs/specs/01-architecture.md.
      loader: { longs: Number, defaults: true },
      // On shutdown, let the current calls finish. The default cancels them.
      gracefulShutdown: true,
    },
  };
}
