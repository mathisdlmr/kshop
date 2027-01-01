import { ANALYTICS_SERVICE_NAME } from '@kshop/contracts/analytics';
import { AUCTION_SERVICE_NAME } from '@kshop/contracts/auction';
import { CART_SERVICE_NAME } from '@kshop/contracts/cart';
import { CATALOG_SERVICE_NAME } from '@kshop/contracts/catalog';
import { COLLECTION_SERVICE_NAME } from '@kshop/contracts/collection';
import { INVENTORY_SERVICE_NAME } from '@kshop/contracts/inventory';
import { ORDER_SERVICE_NAME } from '@kshop/contracts/order';
import { PAYMENT_SERVICE_NAME } from '@kshop/contracts/payment';
import { SEARCH_SERVICE_NAME } from '@kshop/contracts/search';
import { grpcClient, tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { AuctionsController } from './auctions.controller.js';
import { AuthController } from './auth.controller.js';
import { CartController } from './cart.controller.js';
import { CollectionController } from './collection.controller.js';
import { ErrorFilter } from './error.filter.js';
import { ImagesController } from './images.controller.js';
import { Keycloak } from './keycloak.js';
import { OrdersController } from './orders.controller.js';
import { ProductsController } from './products.controller.js';
import { SalesController } from './sales.controller.js';
import { StatsController } from './stats.controller.js';
import { StockController } from './stock.controller.js';

@Module({
  imports: [tracing('gateway')],
  controllers: [
    AuctionsController,
    AuthController,
    ProductsController,
    ImagesController,
    CartController,
    CollectionController,
    OrdersController,
    SalesController,
    StatsController,
    StockController,
  ],
  providers: [
    Keycloak,
    { provide: APP_FILTER, useClass: ErrorFilter },
    grpcClient('analytics', ANALYTICS_SERVICE_NAME),
    grpcClient('auction', AUCTION_SERVICE_NAME),
    grpcClient('cart', CART_SERVICE_NAME),
    grpcClient('catalog', CATALOG_SERVICE_NAME),
    grpcClient('collection', COLLECTION_SERVICE_NAME),
    grpcClient('inventory', INVENTORY_SERVICE_NAME),
    grpcClient('order', ORDER_SERVICE_NAME),
    grpcClient('payment', PAYMENT_SERVICE_NAME),
    grpcClient('search', SEARCH_SERVICE_NAME),
  ],
})
export class GatewayModule {}
