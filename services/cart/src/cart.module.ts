import { tracing } from '@kshop/nest-kit';
import { Module } from '@nestjs/common';
import { CartController } from './cart.controller.js';
import { CartService } from './cart.service.js';

@Module({
  imports: [tracing('cart')],
  controllers: [CartController],
  providers: [CartService],
})
export class CartModule {}
