import type { Metadata } from 'next';
import Link from 'next/link';
import { ClosingDetails } from '../components/closing-details';
import { Pagination } from '../components/pagination';
import { ProductTile } from '../components/product-tile';
import { findCart, getShop, getValues, isSearch, PAGE_SIZE, type Shop } from '../lib/api';
import { cards, type ShopParams, shopUrl } from '../lib/format';
import { getTheme, type Theme } from '../lib/theme';

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// Only the filters can be there several times. For the others, keep the first.
async function readParams({ searchParams }: Props): Promise<ShopParams> {
  const { q, category, filter, sort, page } = await searchParams;
  const first = (value: string | string[] = '') => [value].flat()[0];
  return {
    q: first(q),
    category: first(category),
    filters: [filter ?? []].flat(),
    sort: first(sort),
    page: Number(first(page) || 1),
  };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { q, category } = await readParams(props);
  return q || category ? { title: q || category } : {};
}

export default async function ShopPage(props: Props) {
  const params = await readParams(props);
  const { q, category, page } = params;
  const theme = await getTheme();
  const result = await getShop(
    params,
    theme.filters.map(({ key }) => key),
  );
  const cart = await findCart();
  const pageCount = Math.ceil(result.total / PAGE_SIZE);
  const showHero = !category && page === 1 && !isSearch(params);
  // The banner has the main title of the page. Without it, the number of cards is the title.
  const Title = showHero ? 'h2' : 'h1';
  return (
    <>
      {showHero && <Hero products={result.products.slice(0, 4)} />}
      <div className="wrap catalogue">
        <a className="skip" href="#cartes">
          Aller aux cartes
        </a>
        <Filters shop={result} params={params} labels={theme.filters} />
        <div id="cartes">
          <Title>
            {category && `${category} : `}
            {cards(result.total)}
            {q && ` pour « ${q} »`}
          </Title>
          <SortLinks params={params} />
          {result.products.length > 0 ? (
            <div className="grid">
              {result.products.map((product) => (
                <ProductTile
                  key={product.id}
                  product={product}
                  quantity={cart && (cart.get(product.id) ?? 0)}
                />
              ))}
            </div>
          ) : (
            <p className="nothing">
              Aucune carte ne correspond. <Link href="/">Voir toutes les cartes</Link>
            </p>
          )}
          {result.products.length > 0 && (
            <Pagination
              page={page}
              pageCount={pageCount}
              url={(n) => shopUrl({ ...params, page: n })}
            />
          )}
        </div>
      </div>
    </>
  );
}

async function Hero({ products }: Pick<Shop, 'products'>) {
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

function SortLinks({ params }: { params: ShopParams }) {
  const sorts = [
    ['', params.q ? 'Pertinence' : 'Extension'],
    ['price_asc', 'Prix croissant'],
    ['price_desc', 'Prix décroissant'],
    ['name', 'Nom'],
  ];
  return (
    <nav className="sorts" aria-label="Trier par">
      {sorts.map(([sort, label]) => (
        <Link
          key={sort}
          href={shopUrl({ ...params, sort, page: 1 })}
          prefetch={false}
          aria-current={sort === params.sort ? 'true' : undefined}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

interface FiltersProps {
  shop: Shop;
  params: ShopParams;
  labels: Theme['filters'];
}

// Every choice is a link to the same page with one more filter, or one less.
function Filters({ shop, params, labels }: FiltersProps) {
  const { q, category, filters } = params;
  const url = (change: Partial<ShopParams>) => shopUrl({ ...params, page: 1, ...change });
  const toggle = (filter: string) =>
    filters.includes(filter) ? filters.filter((other) => other !== filter) : [...filters, filter];
  return (
    // Closed on a phone. On a wide screen, globals.css always shows the content.
    <ClosingDetails>
      <summary>Filtrer les cartes</summary>
      {(q || filters.length > 0) && (
        <Link className="link" href={url({ q: '', filters: [] })}>
          Effacer la recherche et les filtres
        </Link>
      )}
      {labels.map(({ key, label }) => {
        const values = getValues(shop.facets, key, filters);
        if (values.length === 0) return null;
        return (
          <nav key={key} aria-label={label}>
            <h3>{label}</h3>
            <ul>
              {values.map(({ value, productCount }) => (
                <li key={value}>
                  <Link
                    href={url({ filters: toggle(`${key}:${value}`) })}
                    prefetch={false}
                    aria-current={filters.includes(`${key}:${value}`) ? 'true' : undefined}
                  >
                    {value} <small>{productCount}</small>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        );
      })}
      <nav aria-label="Extensions">
        <h3>Extension</h3>
        <Link href={url({ category: '' })} aria-current={category ? undefined : 'true'}>
          Toutes les extensions
        </Link>
        <ul>
          {shop.categories.map(({ name, productCount }) => (
            <li key={name}>
              <Link
                href={url({ category: name })}
                prefetch={false}
                aria-current={name === category ? 'true' : undefined}
              >
                {/* The numbers are those of the whole catalogue: wrong during a search. */}
                {name} {!isSearch(params) && <small>{productCount}</small>}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </ClosingDetails>
  );
}
