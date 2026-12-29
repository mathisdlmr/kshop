import type { Metadata } from 'next';
import Link from 'next/link';
import { getStats } from '../../lib/api';
import { euros } from '../../lib/format';

export const metadata: Metadata = { title: 'Ventes' };

export default async function AdminPage() {
  const stats = await getStats();
  const figures = [
    { label: 'Chiffre d’affaires', value: euros(stats.revenueCents) },
    { label: 'Commandes reçues', value: stats.createdOrders },
    { label: 'Confirmées', value: stats.confirmedOrders },
    { label: 'Annulées', value: stats.cancelledOrders },
  ];
  return (
    <div className="wrap page">
      <h1>Ventes</h1>
      <dl className="figures">
        {figures.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {stats.topProducts.length > 0 ? (
        <table>
          <caption>Les cartes les plus vendues</caption>
          <thead>
            <tr>
              <th scope="col">Carte</th>
              <th scope="col">Exemplaires</th>
              <th scope="col">Ventes</th>
            </tr>
          </thead>
          <tbody>
            {stats.topProducts.map((product) => (
              <tr key={product.productId}>
                <td>
                  <Link href={`/products/${product.productId}`} prefetch={false}>
                    {product.name}
                  </Link>
                </td>
                <td>{product.quantity}</td>
                <td>{euros(product.revenueCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="nothing">Aucune vente pour le moment.</p>
      )}
    </div>
  );
}
