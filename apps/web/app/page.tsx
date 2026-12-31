import Link from 'next/link';
import { Fan } from '../components/fan';
import { getHome } from '../lib/api';
import { cards, shopUrl } from '../lib/format';
import { getTheme } from '../lib/theme';

export default async function HomePage() {
  const { title, tagline } = await getTheme();
  const { products, categories } = await getHome();
  return (
    <>
      <div className="hero">
        <div className="wrap">
          <div>
            <h1>{title}</h1>
            <p>{tagline}</p>
          </div>
          <Fan images={products.map(({ imageUrl }) => imageUrl)} />
        </div>
      </div>
      <div className="wrap sets">
        <h2>Choisir une extension</h2>
        <Link href={shopUrl({})}>Voir toutes les cartes</Link>
        <ul>
          {categories.map(({ name, productCount, imageUrl }) => (
            <li key={name}>
              <Link href={shopUrl({ category: name })} prefetch={false}>
                <img src={imageUrl} width="600" height="825" alt="" loading="lazy" />
                <h3>{name}</h3>
                <small>{cards(productCount)}</small>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
