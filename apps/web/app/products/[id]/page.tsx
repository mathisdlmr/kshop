import type { Metadata } from 'next';
import Link from 'next/link';
import { cache, Suspense } from 'react';
import { Badge } from '../../../components/badge';
import { ProductTile } from '../../../components/product-tile';
import { Quantity } from '../../../components/quantity';
import { SaleForm } from '../../../components/sale-form';
import { Stock } from '../../../components/stock';
import { TimeLeft } from '../../../components/time-left';
import {
  type Auction,
  findCart,
  findCopies,
  findOpenAuction,
  findRecommendations,
  findSimilar,
  getProduct,
  getSuggestions,
  getUser,
  type Product,
} from '../../../lib/api';
import { getPrice } from '../../../lib/auction';
import { MAX_ADDED, maxQuantity } from '../../../lib/cart';
import { euros, loginUrl, shopUrl } from '../../../lib/format';
import { getDetails, getTheme } from '../../../lib/theme';

interface Props {
  params: Promise<{ id: string }>;
}

// The title and the page need the same product: ask for it once.
const loadProduct = cache(getProduct);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await loadProduct((await params).id)).name };
}

export default async function ProductPage({ params }: Props) {
  const product = await loadProduct((await params).id);
  const auction = product.saleMode === 'auction' ? await findOpenAuction(product.id) : undefined;
  const details = getDetails(await getTheme(), product.attributes);
  return (
    <>
      <div className="wrap">
        <nav className="crumbs" aria-label="Fil d’Ariane">
          <Link href={shopUrl({})}>Toutes les cartes</Link>
          <Link href={shopUrl({ category: product.category })}>{product.category}</Link>
        </nav>
        <div className="sheet">
          <div className="pic">
            <img src={product.imageUrl} width="600" height="825" alt={`Carte ${product.name}`} />
          </div>
          <div>
            <Badge product={product} />
            <h1>{product.name}</h1>
            {product.description && <p>{product.description}</p>}
            <dl>
              {[{ label: 'Extension', value: product.category }, ...details].map((detail) => (
                <div key={detail.label}>
                  <dt>{detail.label}</dt>
                  <dd>{detail.value}</dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="side">
            <div className="buy">
              {product.saleMode === 'auction' ? (
                <AuctionLink auction={auction} />
              ) : (
                <span className="price">{euros(product.priceCents)}</span>
              )}
              {product.saleMode === 'hidden' && <p>Cette carte n’est plus en vente.</p>}
              {product.saleMode === 'direct' && <Purchase product={product} />}
            </div>
            {/* The rest of the page does not wait for collection. */}
            <Suspense>
              <Copies product={product} />
            </Suspense>
            {(await getUser())?.isAdmin && (
              <SaleForm
                productId={product.id}
                isDirect={product.saleMode === 'direct'}
                hasAuction={!!auction}
              />
            )}
          </div>
        </div>
      </div>
      {/* Sent after the rest of the page, which does not wait for analytics and search. */}
      <Suspense>
        <Suggestions product={product} />
      </Suspense>
    </>
  );
}

// What the visitor already has, bought here or elsewhere.
async function Copies({ product: { id, name } }: { product: Product }) {
  const copies = await findCopies(id);
  if (!copies) return null;
  return (
    <div className="buy staff">
      <h2>Ma collection</h2>
      {copies.bought > 0 && <p>Achetée ici : {copies.bought}</p>}
      {copies.added > 0 && <p>Ajoutée à la main :</p>}
      <Quantity
        place="collection"
        productId={id}
        name={name}
        quantity={copies.added}
        max={MAX_ADDED}
        label={copies.bought > 0 ? 'J’en ai d’autres' : 'Je l’ai'}
      />
    </div>
  );
}

async function Suggestions({ product }: { product: Product }) {
  const { badge } = await getTheme();
  const [bought, similar, cart] = await Promise.all([
    findRecommendations(product.id),
    findSimilar(product, badge.key),
    findCart(),
  ]);
  const products = getSuggestions(product.id, bought, similar);
  if (products.length === 0) return null;
  // Never say that a card was bought with this one if it was not.
  const onlyBought = products.length === bought.length;
  return (
    <section className="more">
      <div className="wrap">
        <h2>{onlyBought ? 'Souvent achetées avec cette carte' : 'Pour continuer la série'}</h2>
        <div className="grid">
          {products.map((product) => (
            <ProductTile
              key={product.id}
              product={product}
              quantity={cart && (cart.get(product.id) ?? 0)}
            />
          ))}
        </div>
      </div>
    </section>
  );
}

// After its auction, a card is not for sale until an admin decides.
function AuctionLink({ auction }: { auction?: Auction }) {
  // Also when auction does not answer: this must stay true.
  if (!auction) {
    return (
      <>
        <p>Cette carte n’est pas en vente directe pour le moment.</p>
        <Link href="/auctions">Voir les enchères</Link>
      </>
    );
  }
  const { label, cents } = getPrice(auction);
  return (
    <>
      <TimeLeft auction={auction} />
      <div>
        <small>{label}</small>
        <div className="price">{euros(cents)}</div>
      </div>
      <Link className="btn" href={`/auctions/${auction.id}`}>
        Voir l’enchère
      </Link>
    </>
  );
}

async function Purchase({ product }: { product: Product }) {
  const { id, name, available } = product;
  const user = await getUser();
  const cart = await findCart();
  return (
    <>
      {available === null || (user && !cart) ? (
        <p>Cette carte ne peut pas être achetée pour le moment.</p>
      ) : (
        <Stock available={available} />
      )}
      {cart && (
        <>
          <Quantity
            productId={id}
            name={name}
            quantity={cart.get(id) ?? 0}
            max={maxQuantity(product)}
            label="Ajouter au panier"
          />
          <Link href="/cart">Voir le panier</Link>
        </>
      )}
      {!user && !!available && (
        <a className="btn" href={loginUrl(`/products/${id}`)}>
          Se connecter pour acheter
        </a>
      )}
    </>
  );
}
