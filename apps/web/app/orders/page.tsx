import type { Metadata } from 'next';
import Link from 'next/link';
import { AgainButton } from '../../components/again-button';
import { Icon, type IconName } from '../../components/icon';
import { Pagination } from '../../components/pagination';
import { getOrders, type Order, PAGE_SIZE } from '../../lib/api';
import { date, euros, shopUrl } from '../../lib/format';
import { getProgress, type Tone } from '../../lib/order';

export const metadata: Metadata = { title: 'Commandes' };

interface Props {
  searchParams: Promise<{ page?: string | string[] }>;
}

export default async function OrdersPage({ searchParams }: Props) {
  // A parameter given twice arrives as a list: keep the first.
  const page = Number([(await searchParams).page ?? 1].flat()[0]);
  const { orders, total } = await getOrders(page);
  return (
    <div className="wrap page">
      <h1>Commandes</h1>
      {orders.map((order) => (
        <OrderBlock key={order.id} order={order} />
      ))}
      {orders.length > 0 ? (
        <Pagination
          page={page}
          pageCount={Math.ceil(total / PAGE_SIZE)}
          url={(n) => `/orders?page=${n}`}
        />
      ) : (
        <p className="nothing">
          Aucune commande ici. <Link href={shopUrl({})}>Voir les cartes</Link>
        </p>
      )}
    </div>
  );
}

const ICONS: Record<Tone, IconName> = {
  done: 'check',
  wait: 'clock',
  fail: 'cross',
  todo: 'minus',
};

function OrderBlock({ order }: { order: Order }) {
  const { label, tone, message, steps } = getProgress(order);
  return (
    <article className="order">
      <div>
        <div className="head">
          <div>
            {/* The first characters come from the time: they look alike. */}
            <h2>Commande {order.id.slice(-8)}</h2>
            <small>{date(order.createdAt)}</small>
          </div>
          <span className={`status ${tone}`}>
            <Icon name={ICONS[tone]} />
            {label}
          </span>
        </div>
        <ul className="bought">
          {order.lines.map((line) => (
            <li key={line.productId}>
              <img src={line.imageUrl} width="600" height="825" alt="" loading="lazy" />
              <Link href={`/products/${line.productId}`} prefetch={false}>
                {line.name}
                {line.quantity > 1 && ` × ${line.quantity}`}
              </Link>
              <b>{euros(line.unitPriceCents * line.quantity)}</b>
            </li>
          ))}
        </ul>
      </div>
      <div>
        <ol className="steps">
          {steps.map((step) => (
            <li key={step.label} className={step.tone}>
              <span>
                <Icon name={ICONS[step.tone]} />
              </span>
              {step.label}
            </li>
          ))}
        </ol>
        <div className="say">
          {/* Read aloud when it changes. */}
          <p role="status">{message}</p>
          {order.status === 'CANCELLED' ? (
            <AgainButton lines={order.lines} />
          ) : (
            <b>{euros(order.totalCents)}</b>
          )}
        </div>
      </div>
    </article>
  );
}
