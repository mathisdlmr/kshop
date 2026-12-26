import { Metadata, status } from '@grpc/grpc-js';
import {
  CartServiceController,
  CartServiceControllerMethods,
  ClearCartRequest,
  GetCartRequest,
  SetItemRequest,
} from '@kshop/contracts/cart';
import { refuse } from '@kshop/nest-kit';
import { Controller } from '@nestjs/common';
import { CartService } from './cart.service.js';

@Controller()
@CartServiceControllerMethods()
export class CartController implements CartServiceController {
  constructor(private readonly carts: CartService) {}

  async getCart(_request: GetCartRequest, metadata?: Metadata) {
    return { items: await this.carts.getItems(readUserId(metadata)) };
  }

  async setItem({ productId, quantity }: SetItemRequest, metadata?: Metadata) {
    return { items: await this.carts.setItem(readUserId(metadata), productId, quantity) };
  }

  async clearCart(_request: ClearCartRequest, metadata?: Metadata) {
    await this.carts.clear(readUserId(metadata));
    return {};
  }
}

// The gateway sends the user with every call (docs/specs/01-architecture.md).
function readUserId(metadata?: Metadata) {
  const id = metadata?.get('x-user-id')[0]?.toString();
  if (!id) throw refuse(status.UNAUTHENTICATED, 'x-user-id is missing');
  return id;
}
