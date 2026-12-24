import { Counter, Gauge } from '@kshop/nest-kit';
import type { PrismaClient } from './generated/prisma/client.js';

// The measures of docs/specs/07-deploiement.md, read by Prometheus on /metrics.

export type CancelReason = 'out_of_stock' | 'payment_declined';

export const ordersCancelled = new Counter({
  name: 'kshop_orders_cancelled_total',
  help: 'Orders cancelled since the service started, by reason',
  labelNames: ['reason'],
});
// Starts at 0: Prometheus only sees the first cancellation if there was a value before it.
const REASONS: CancelReason[] = ['out_of_stock', 'payment_declined'];
for (const reason of REASONS) ordersCancelled.inc({ reason }, 0);

const PENDING = { status: { in: ['PENDING', 'RESERVED'] } };

// Each value is read from the database when Prometheus asks for it.
export function measurePendingOrders(prisma: PrismaClient) {
  new Gauge({
    name: 'kshop_orders_pending',
    help: 'Orders waiting for inventory or payment',
    async collect() {
      this.set(await prisma.order.count({ where: PENDING }));
    },
  });
  new Gauge({
    name: 'kshop_orders_oldest_pending_seconds',
    help: 'Age of the oldest order still waiting, 0 if there is none',
    async collect() {
      const oldest = await prisma.order.findFirst({
        where: PENDING,
        orderBy: { createdAt: 'asc' },
      });
      this.set(oldest ? (Date.now() - oldest.createdAt.getTime()) / 1000 : 0);
    },
  });
}
