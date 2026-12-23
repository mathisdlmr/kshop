import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { env, grpcOptions } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { ClientGrpcProxy } from '@nestjs/microservices';
import { ErrorFilter } from './error.filter.js';
import { ImagesController } from './images.controller.js';
import { ProductsController } from './products.controller.js';

@Module({
  controllers: [ProductsController, ImagesController],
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
      const url = env(`${service.toUpperCase()}_GRPC_URL`);
      return new ClientGrpcProxy(grpcOptions(service, url).options).getService(serviceName);
    },
  };
}
