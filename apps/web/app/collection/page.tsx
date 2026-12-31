import type { Metadata } from 'next';
import Link from 'next/link';
import { ClosingDetails } from '../../components/closing-details';
import { Pagination } from '../../components/pagination';
import { getCategories, getCollection, type OwnedProduct, PAGE_SIZE } from '../../lib/api';
import { cards, collectionUrl, missingUrl, shopUrl } from '../../lib/format';

export const metadata: Metadata = { title: 'Collection' };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function CollectionPage({ searchParams }: Props) {
  const params = await searchParams;
  // A parameter given twice arrives as a list: keep the first.
  const category = [params.category ?? ''].flat()[0];
  const page = Number([params.page ?? 1].flat()[0]);
  const collection = await getCollection(category, page);
  const sizes = new Map((await getCategories()).map((all) => [all.name, all.productCount]));
  const progress = collection.categories.map(({ name, ownedCount }) => ({
    name,
    ownedCount,
    // Never less than what the user owns: a card can be withdrawn from the shop.
    size: Math.max(sizes.get(name) ?? 0, ownedCount),
  }));
  const selected = progress.find(({ name }) => name === category);
  return (
    <div className="wrap catalogue">
      <a className="skip" href="#cartes">
        Aller aux cartes
      </a>
      <ClosingDetails>
        <summary>Choisir une extension</summary>
        <nav aria-label="Extensions">
          <Link href="/collection" aria-current={category ? undefined : 'true'}>
            Toutes les extensions
          </Link>
          <ul>
            {progress.map(({ name, ownedCount, size }) => (
              <li key={name}>
                <Link
                  href={collectionUrl(name)}
                  prefetch={false}
                  aria-current={name === category ? 'true' : undefined}
                >
                  {name}{' '}
                  <small>
                    {ownedCount} sur {size}
                  </small>
                </Link>
                {/* The numbers above already say it. */}
                <progress value={ownedCount} max={size} aria-hidden="true" />
              </li>
            ))}
          </ul>
        </nav>
      </ClosingDetails>
      <div id="cartes">
        <h1>
          {category ? `${category} : ` : 'Ma collection : '}
          {cards(collection.total)}
        </h1>
        {selected && <Missing {...selected} />}
        {collection.products.length > 0 ? (
          <>
            <div className="grid">
              {collection.products.map((product) => (
                <OwnedTile key={product.productId} product={product} />
              ))}
            </div>
            <Pagination
              page={page}
              pageCount={Math.ceil(collection.total / PAGE_SIZE)}
              url={(n) => collectionUrl(category, n)}
            />
          </>
        ) : (
          <p className="nothing">
            Aucune carte ici. Elles arrivent quand une commande est confirmée, ou depuis leur fiche
            avec « Je l’ai ». <Link href={shopUrl({})}>Voir les cartes</Link>
          </p>
        )}
      </div>
    </div>
  );
}

function Missing({ name, ownedCount, size }: { name: string; ownedCount: number; size: number }) {
  if (ownedCount === size) return <p className="missing">Extension complète.</p>;
  return (
    <p className="missing">
      Il vous manque {cards(size - ownedCount)}.{' '}
      <Link href={missingUrl(name)}>Voir les cartes manquantes</Link>
    </p>
  );
}

function OwnedTile({ product }: { product: OwnedProduct }) {
  const link = { href: `/products/${product.productId}`, prefetch: false };
  return (
    <article className="card">
      <div className="tile">
        {/* The title below is the same link: keyboards and screen readers need it only once. */}
        <Link className="pic" {...link} tabIndex={-1} aria-hidden="true">
          <img src={product.imageUrl} width="600" height="825" alt="" loading="lazy" />
        </Link>
        {product.quantity > 1 && <span className="badge primary">× {product.quantity}</span>}
      </div>
      <h3>
        <Link {...link}>{product.name}</Link>
      </h3>
      <small>{product.category}</small>
    </article>
  );
}
