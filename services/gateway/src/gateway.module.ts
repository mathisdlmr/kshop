import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { grpcClient } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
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
