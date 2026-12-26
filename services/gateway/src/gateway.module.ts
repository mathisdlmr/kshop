import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { INVENTORY_SERVICE_NAME } from '@kshop/contracts/inventory';
import { ORDER_SERVICE_NAME } from '@kshop/contracts/order';
import { PAYMENT_SERVICE_NAME } from '@kshop/contracts/payment';
import { grpcClient, tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuthController } from './auth.controller.js';
import { ErrorFilter } from './error.filter.js';
import { ImagesController } from './images.controller.js';
import { Keycloak } from './keycloak.js';
import { OrdersController } from './orders.controller.js';
import { ProductsController } from './products.controller.js';
import { StockController } from './stock.controller.js';

@Module({
  imports: [tracing('gateway')],
  controllers: [
    AuthController,
    ProductsController,
    ImagesController,
    OrdersController,
    StockController,
  ],
  providers: [
    Keycloak,
    { provide: APP_FILTER, useClass: ErrorFilter },
    grpcClient('catalog', CATALOG_SERVICE_NAME),
    grpcClient('inventory', INVENTORY_SERVICE_NAME),
    grpcClient('order', ORDER_SERVICE_NAME),
    grpcClient('payment', PAYMENT_SERVICE_NAME),
  ],
})
export class GatewayModule {}
