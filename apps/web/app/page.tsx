import type { Metadata } from 'next';
import Link from 'next/link';
import { ProductTile } from '../components/product-tile';
import { getProducts, PAGE_SIZE, type ProductPage } from '../lib/api';
import { cards, shopUrl } from '../lib/format';
import { getTheme } from '../lib/theme';

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// A parameter given twice arrives as a list: keep the first.
async function readParams({ searchParams }: Props) {
  const { category, page } = await searchParams;
  return { category: [category ?? ''].flat()[0], page: [page ?? '1'].flat()[0] };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { category } = await readParams(props);
  return category ? { title: category } : {};
}

export default async function ShopPage(props: Props) {
  const { category, page } = await readParams(props);
  const result = await getProducts(category, page);
  const pageCount = Math.ceil(result.total / PAGE_SIZE);
  return (
    <>
      {!category && page === '1' && <Hero products={result.products.slice(0, 4)} />}
      <div className="wrap catalogue">
        <Filters categories={result.categories} selected={category} />
        <div>
          <h2>
            {category && `${category} : `}
            {cards(result.total)}
          </h2>
          {result.products.length > 0 ? (
            <div className="grid">
              {result.products.map((product) => (
                <ProductTile key={product.id} product={product} />
              ))}
            </div>
          ) : (
            <p className="nothing">
              Aucune carte ici. <Link href="/">Voir toutes les cartes</Link>
            </p>
          )}
          <Pagination category={category} page={Number(page)} pageCount={pageCount} />
        </div>
      </div>
    </>
  );
}

async function Hero({ products }: Pick<ProductPage, 'products'>) {
  const { title, tagline } = await getTheme();
  return (
    <div className="hero">
      <div className="wrap">
        <div>
          <h1>{title}</h1>
          <p>{tagline}</p>
        </div>
        <div className="fan">
          {products.map((product) => (
            <img key={product.id} src={product.imageUrl} width="600" height="825" alt="" />
          ))}
        </div>
      </div>
    </div>
  );
}

function Filters({ categories, selected }: Pick<ProductPage, 'categories'> & { selected: string }) {
  return (
    // Closed on a phone. On a wide screen, globals.css always shows the content.
    <details className="filters">
      <summary>Choisir une extension</summary>
      <nav aria-label="Extensions">
        <Link href="/" aria-current={selected ? undefined : 'true'}>
          Toutes les extensions
        </Link>
        <ul>
          {categories.map(({ name, productCount }) => (
            <li key={name}>
              <Link
                href={shopUrl(name)}
                prefetch={false}
                aria-current={name === selected ? 'true' : undefined}
              >
                {name} <small>{productCount}</small>
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </details>
  );
}

function Pagination(props: { category: string; page: number; pageCount: number }) {
  const { category, page, pageCount } = props;
  if (pageCount < 2) return null;
  return (
    <nav className="pages" aria-label="Pages">
      {page > 1 && (
        <Link className="btn" href={shopUrl(category, page - 1)}>
          Précédente
        </Link>
      )}
      <span>
        Page {page} sur {pageCount}
      </span>
      {page < pageCount && (
        <Link className="btn" href={shopUrl(category, page + 1)}>
          Suivante
        </Link>
      )}
    </nav>
  );
}
