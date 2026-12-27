import type { Metadata } from 'next';
import Link from 'next/link';
import { ClosingDetails } from '../components/closing-details';
import { Pagination } from '../components/pagination';
import { ProductTile } from '../components/product-tile';
import { findCart, getProducts, PAGE_SIZE, type ProductPage } from '../lib/api';
import { cards, shopUrl } from '../lib/format';
import { getTheme } from '../lib/theme';

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// A parameter given twice arrives as a list: keep the first.
async function readParams({ searchParams }: Props) {
  const { category, page } = await searchParams;
  return { category: [category ?? ''].flat()[0], page: Number([page ?? 1].flat()[0]) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { category } = await readParams(props);
  return category ? { title: category } : {};
}

export default async function ShopPage(props: Props) {
  const { category, page } = await readParams(props);
  const result = await getProducts(category, page);
  const cart = await findCart();
  const pageCount = Math.ceil(result.total / PAGE_SIZE);
  const showHero = !category && page === 1;
  // The banner has the main title of the page. Without it, the number of cards is the title.
  const Title = showHero ? 'h2' : 'h1';
  return (
    <>
      {showHero && <Hero products={result.products.slice(0, 4)} />}
      <div className="wrap catalogue">
        <a className="skip" href="#cartes">
          Aller aux cartes
        </a>
        <Filters categories={result.categories} selected={category} />
        <div id="cartes">
          <Title>
            {category && `${category} : `}
            {cards(result.total)}
          </Title>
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
              Aucune carte ici. <Link href="/">Voir toutes les cartes</Link>
            </p>
          )}
          {result.products.length > 0 && (
            <Pagination page={page} pageCount={pageCount} url={(n) => shopUrl(category, n)} />
          )}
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
    <ClosingDetails>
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
    </ClosingDetails>
  );
}
