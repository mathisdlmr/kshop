import { type Metadata, status } from '@grpc/grpc-js';
import { CART_SERVICE_NAME, type CartServiceClient } from '@kshop/contracts/cart';
import {
  type Order,
  ORDER_SERVICE_NAME,
  type OrderServiceClient,
  OrderStatus,
  PaymentMethod,
} from '@kshop/contracts/order';
import {
  type Payment,
  PAYMENT_SERVICE_NAME,
  type PaymentServiceClient,
  PaymentStatus,
} from '@kshop/contracts/payment';
import {
  BadRequestException,
  Body,
  Controller,
  DefaultValuePipe,
  Get,
  Headers,
  Inject,
  Logger,
  Param,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { firstValueFrom } from 'rxjs';
import { isInt32 } from './int32.js';
import { UserGuard, UserMetadata } from './session.js';

// The bodies and answers are described in docs/specs/01-architecture.md.
@Controller('api')
@UseGuards(UserGuard)
export class OrdersController {
  private readonly logger = new Logger('orders');

  constructor(
    @Inject(CART_SERVICE_NAME) private readonly cart: CartServiceClient,
    @Inject(ORDER_SERVICE_NAME) private readonly orders: OrderServiceClient,
    @Inject(PAYMENT_SERVICE_NAME) private readonly payments: PaymentServiceClient,
  ) {}

  @Post('checkout')
  async checkout(
    @UserMetadata() user: Metadata,
    @Headers('idempotency-key') idempotencyKey = '',
    @Body() body?: CheckoutBody,
  ) {
    const request = { idempotencyKey, ...readCheckout(body) };
    const { order } = await firstValueFrom(this.orders.createOrder(request, user));
    // The order exists: a cart that stays full is not a reason to answer with an error.
    await firstValueFrom(this.cart.clearCart({}, user)).catch((error) => {
      this.logger.warn(`cart not cleared after order ${order!.id}: ${error}`);
    });
    return toJson(order!);
  }

  @Get('orders')
  async list(
    @UserMetadata() user: Metadata,
    @Query('page', new DefaultValuePipe(1), ParseIntPipe) page: number,
    @Query('pageSize', new DefaultValuePipe(24), ParseIntPipe) pageSize: number,
  ) {
    const request = { page, pageSize };
    const { orders, total } = await firstValueFrom(this.orders.listOrders(request, user));
    return { orders: orders.map(toJson), total };
  }

  @Get('orders/:id')
  async get(@UserMetadata() user: Metadata, @Param('id') id: string) {
    // First, because it checks that the order belongs to the user.
    const { order } = await firstValueFrom(this.orders.getOrder({ id }, user));
    return { ...toJson(order!), payment: await this.getPayment(id) };
  }

  private async getPayment(orderId: string) {
    try {
      const { payment } = await firstValueFrom(this.payments.getPayment({ orderId }));
      return paymentToJson(payment!);
    } catch (error) {
      // Not paid yet, or cancelled before.
      if ((error as { code?: status }).code === status.NOT_FOUND) return null;
      throw error;
    }
  }
}

interface CheckoutBody {
  lines?: unknown;
  paymentMethod?: unknown;
}

// Only the types are checked here. Order refuses the values out of range.
function readCheckout({ lines, paymentMethod }: CheckoutBody = {}) {
  if (!Array.isArray(lines)) throw new BadRequestException('lines is not a list');
  for (const line of lines) {
    if (typeof line?.productId !== 'string' || !isInt32(line.quantity)) {
      throw new BadRequestException('a line needs a productId and a whole quantity');
    }
  }
  // "test_success" is PAYMENT_METHOD_TEST_SUCCESS in the contract.
  const name = `PAYMENT_METHOD_${String(paymentMethod).toUpperCase()}`;
  const method = PaymentMethod[name as keyof typeof PaymentMethod];
  if (!method) throw new BadRequestException('unknown paymentMethod');
  return {
    lines: lines.map(({ productId, quantity }) => ({ productId, quantity })),
    paymentMethod: method,
  };
}

function toJson(order: Order) {
  return {
    ...order,
    status: OrderStatus[order.status].replace('ORDER_STATUS_', ''),
    paymentMethod: PaymentMethod[order.paymentMethod].replace('PAYMENT_METHOD_', '').toLowerCase(),
    createdAt: toDate(order.createdAt!),
  };
}

function paymentToJson({ id, status, amountCents, reason, createdAt }: Payment) {
  return {
    id,
    status: PaymentStatus[status].replace('PAYMENT_STATUS_', ''),
    amountCents,
    reason,
    createdAt: toDate(createdAt!),
  };
}

function toDate({ seconds, nanos }: { seconds: number; nanos: number }) {
  return new Date(seconds * 1000 + nanos / 1_000_000).toISOString();
}
