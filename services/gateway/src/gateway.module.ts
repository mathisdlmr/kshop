import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { grpcOptions } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { ErrorFilter } from './error.filter.js';
import { ProductsController } from './products.controller.js';

@Module({
  controllers: [ProductsController],
  providers: [
    { provide: APP_FILTER, useClass: ErrorFilter },
    grpcClient('catalog', CATALOG_SERVICE_NAME),
  ],
})
export class GatewayModule {}

// The address comes from <SERVICE>_GRPC_URL, for example CATALOG_GRPC_URL.
function grpcClient(service: string, serviceName: string) {
  return {
    provide: serviceName,
    useFactory: () => {
      const variable = `${service.toUpperCase()}_GRPC_URL`;
      const url = process.env[variable];
      if (!url) throw new Error(`${variable} is not set`);
      return new ClientGrpcProxy(grpcOptions(service, url).options).getService(serviceName);
    },
  };
}
