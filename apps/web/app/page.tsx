import Link from 'next/link';
import { Fan } from '../components/fan';
import { findBanner, getCategories, getHomeCategories } from '../lib/api';
import { cards, shopUrl } from '../lib/format';
import { getBannerFilters, getTheme } from '../lib/theme';

export default async function HomePage() {
  const theme = await getTheme();
  const [categories, banner] = await Promise.all([
    getCategories(),
    findBanner(getBannerFilters(theme)),
  ]);
  return (
    <>
      <div className="hero">
        <div className="wrap">
          <div>
            <h1>{theme.title}</h1>
            <p>{theme.tagline}</p>
          </div>
          <Fan images={banner.map(({ imageUrl }) => imageUrl)} />
        </div>
      </div>
      <div className="wrap sets">
        <h2>Choisir une extension</h2>
        <Link href={shopUrl({})}>Voir toutes les cartes</Link>
        <ul>
          {getHomeCategories(categories).map(({ name, productCount, imageUrl, logoUrl }) => (
            <li key={name}>
              <Link href={shopUrl({ category: name })} prefetch={false}>
                {logoUrl ? (
                  <img className="set-logo" src={logoUrl} alt="" loading="lazy" />
                ) : (
                  <img src={imageUrl} width="600" height="825" alt="" loading="lazy" />
                )}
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
