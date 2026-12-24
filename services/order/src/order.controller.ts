import { Metadata, status } from '@grpc/grpc-js';
import {
  CreateOrderRequest,
  GetOrderRequest,
  ListOrdersRequest,
  Order as OrderMessage,
  OrderServiceController,
  OrderServiceControllerMethods,
  OrderStatus,
  PaymentMethod as PaymentMethodMessage,
} from '@kshop/contracts/order';
import { invalid, refuse } from '@kshop/nest-kit';
import { Controller } from '@nestjs/common';
import { OrderService, OrderWithLines, PaymentMethod } from './order.service.js';

@Controller()
@OrderServiceControllerMethods()
export class OrderController implements OrderServiceController {
  constructor(private readonly orders: OrderService) {}

  async createOrder(request: CreateOrderRequest, metadata?: Metadata) {
    const paymentMethod = PAYMENT_METHODS[request.paymentMethod];
    if (!paymentMethod) throw invalid(`unknown payment_method ${request.paymentMethod}`);
    const { idempotencyKey, lines } = request;
    const input = { idempotencyKey, lines, paymentMethod };
    return { order: toMessage(await this.orders.createOrder(readUser(metadata), input)) };
  }

  async getOrder({ id }: GetOrderRequest, metadata?: Metadata) {
    return { order: toMessage(await this.orders.getOrder(readUser(metadata).id, id)) };
  }

  async listOrders({ page, pageSize }: ListOrdersRequest, metadata?: Metadata) {
    const { orders, total } = await this.orders.listOrders(readUser(metadata).id, page, pageSize);
    return { orders: orders.map(toMessage), total };
  }
}

// The gateway sends the user with every call (docs/specs/01-architecture.md).
function readUser(metadata?: Metadata) {
  const id = metadata?.get('x-user-id')[0]?.toString();
  const email = metadata?.get('x-user-email')[0]?.toString();
  if (!id || !email) throw refuse(status.UNAUTHENTICATED, 'x-user-id or x-user-email is missing');
  return { id, email };
}

// PAYMENT_METHOD_UNSPECIFIED has no entry: it is refused.
const PAYMENT_METHODS: Partial<Record<PaymentMethodMessage, PaymentMethod>> = {
  [PaymentMethodMessage.PAYMENT_METHOD_TEST_SUCCESS]: 'test_success',
  [PaymentMethodMessage.PAYMENT_METHOD_TEST_DECLINED]: 'test_declined',
  [PaymentMethodMessage.PAYMENT_METHOD_TEST_SLOW]: 'test_slow',
};

const PAYMENT_METHOD_MESSAGES: Record<string, PaymentMethodMessage> = {
  test_success: PaymentMethodMessage.PAYMENT_METHOD_TEST_SUCCESS,
  test_declined: PaymentMethodMessage.PAYMENT_METHOD_TEST_DECLINED,
  test_slow: PaymentMethodMessage.PAYMENT_METHOD_TEST_SLOW,
};

const STATUS_MESSAGES: Record<string, OrderStatus> = {
  PENDING: OrderStatus.ORDER_STATUS_PENDING,
  RESERVED: OrderStatus.ORDER_STATUS_RESERVED,
  CONFIRMED: OrderStatus.ORDER_STATUS_CONFIRMED,
  CANCELLED: OrderStatus.ORDER_STATUS_CANCELLED,
};

function toMessage(order: OrderWithLines): OrderMessage {
  const milliseconds = order.createdAt.getTime();
  return {
    id: order.id,
    status: STATUS_MESSAGES[order.status],
    cancelReason: order.cancelReason ?? '',
    paymentMethod: PAYMENT_METHOD_MESSAGES[order.paymentMethod],
    totalCents: Number(order.totalCents),
    createdAt: {
      seconds: Math.floor(milliseconds / 1000),
      nanos: (milliseconds % 1000) * 1_000_000,
    },
    lines: order.lines.map((line) => ({
      productId: line.productId,
      name: line.name,
      imageUrl: line.imageUrl,
      unitPriceCents: Number(line.unitPriceCents),
      quantity: line.quantity,
    })),
  };
}
