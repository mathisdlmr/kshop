import { status } from '@grpc/grpc-js';
import type { CartItem } from '@kshop/contracts/cart';
import { checkIds, env, invalid, refuse } from '@kshop/nest-kit';
import { Injectable, Logger, OnApplicationShutdown } from '@nestjs/common';
import { createClient } from 'redis';

// The limits of CreateOrder. Several calls at the same time can go slightly over 100 products:
// CreateOrder then refuses the cart, until some are removed.
const MAX_ITEMS = 100;
const MAX_QUANTITY = 99;
const LIFETIME_SECONDS = 7 * 24 * 60 * 60;

// One Redis hash per user, cart:<user id>. Its fields are product ids, its values quantities.
@Injectable()
export class CartService implements OnApplicationShutdown {
  private readonly logger = new Logger('redis');
  private readonly redis = createClient({
    url: env('REDIS_URL'),
    socket: { connectTimeout: 5_000 },
    // A command fails after 1.5 seconds, also when it was sent: the caller stops waiting after 2.
    commandOptions: { timeout: 1_500, rejectInFlight: true },
  });

  constructor() {
    // Without this listener, losing the connection would stop the service.
    this.redis.on('error', (error) => this.logger.warn(`connection to Redis failed: ${error}`));
    // Not awaited: it tries again until Redis answers. Meanwhile, /healthz says that we are not ready.
    void this.redis.connect();
  }

  // Runs after the gRPC server has closed: the last calls still need Redis.
  async onApplicationShutdown() {
    if (this.redis.isReady) await this.redis.close();
    else this.redis.destroy();
  }

  async checkRedis() {
    await this.redis.ping();
  }

  async getItems(userId: string) {
    return toItems(await this.redis.hGetAll(key(userId)));
  }

  async setItem(userId: string, productId: string, quantity: number) {
    checkIds([productId]);
    if (quantity < 0 || quantity > MAX_QUANTITY) {
      throw invalid(`product ${productId}: quantity is 0 to ${MAX_QUANTITY}`);
    }
    const cart = key(userId);
    if (quantity > 0) await this.checkRoom(cart, productId);

    // MULTI: Redis runs the three commands together, so a cart never stays without its lifetime.
    const change = this.redis.multi();
    if (quantity > 0) change.hSet(cart, productId, quantity);
    else change.hDel(cart, productId);
    const [, , items] = await change.expire(cart, LIFETIME_SECONDS).hGetAll(cart).exec();
    return toItems(items as unknown as Record<string, string>);
  }

  async clear(userId: string) {
    await this.redis.del(key(userId));
  }

  private async checkRoom(cart: string, productId: string) {
    const items = await this.redis.hGetAll(cart);
    if (!(productId in items) && Object.keys(items).length >= MAX_ITEMS) {
      throw refuse(status.FAILED_PRECONDITION, `the cart already has ${MAX_ITEMS} products`);
    }
  }
}

function key(userId: string) {
  return `cart:${userId}`;
}

// Redis does not keep the order of the fields, and stores the quantities as text.
function toItems(fields: Record<string, string>): CartItem[] {
  return Object.entries(fields)
    .map(([productId, quantity]) => ({ productId, quantity: Number(quantity) }))
    .sort((a, b) => (a.productId < b.productId ? -1 : 1));
}
