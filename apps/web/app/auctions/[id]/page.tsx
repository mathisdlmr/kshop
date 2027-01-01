import type { Metadata } from 'next';
import Link from 'next/link';
import { cache } from 'react';
import { AutoRefresh } from '../../../components/auto-refresh';
import { BidForm } from '../../../components/bid-form';
import { Icon } from '../../../components/icon';
import { TimeLeft } from '../../../components/time-left';
import { type Auction, type Bid, getAuction, getUser } from '../../../lib/api';
import { getMinimum, getPrice, getSecondsLeft, getStanding } from '../../../lib/auction';
import { date, euros, loginUrl } from '../../../lib/format';

interface Props {
  params: Promise<{ id: string }>;
}

// The title and the page need the same auction: ask for it once.
const loadAuction = cache(getAuction);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Enchère : ${(await loadAuction((await params).id)).name}` };
}

export default async function AuctionPage({ params }: Props) {
  const { bids, ...auction } = await loadAuction((await params).id);
  const { label, cents } = getPrice(auction);
  const standing = getStanding(
    auction,
    bids.some(({ isMine }) => isMine),
  );
  return (
    <div className="wrap">
      <nav className="crumbs" aria-label="Fil d’Ariane">
        <Link href="/auctions">Toutes les enchères</Link>
        <Link href={`/products/${auction.productId}`}>Fiche de la carte</Link>
      </nav>
      <div className="sheet">
        <div className="pic">
          <img src={auction.imageUrl} width="600" height="825" alt={`Carte ${auction.name}`} />
        </div>
        <div>
          <h1>{auction.name}</h1>
          <p>{auction.category}</p>
          {bids.length > 0 && <Offers bids={bids} />}
        </div>
        <div className="buy">
          <TimeLeft auction={auction} withDate />
          <div>
            <small>{label}</small>
            <div className="price">{euros(cents)}</div>
          </div>
          {/* Read aloud when it changes. */}
          <div role="status">
            {standing && (
              <span className={`status ${standing.tone}`}>
                <Icon name={standing.icon} />
                {standing.label}
              </span>
            )}
          </div>
          {auction.status === 'CLOSED' && bids.length === 0 && <p>Personne n’a fait d’offre.</p>}
          {auction.status === 'CLOSED' && auction.isMine && (
            <Link className="btn" href="/orders">
              Voir ma commande
            </Link>
          )}
          <Offer auction={auction} />
        </div>
      </div>
      {auction.status === 'OPEN' && <AutoRefresh />}
    </div>
  );
}

async function Offer({ auction }: { auction: Auction }) {
  const isOver = auction.status === 'CLOSED' || getSecondsLeft(auction) === 0;
  if (await getUser()) {
    return <BidForm auctionId={auction.id} minimumCents={getMinimum(auction)} isOver={isOver} />;
  }
  if (isOver) return null;
  return (
    <a className="btn" href={loginUrl(`/auctions/${auction.id}`)}>
      Se connecter pour offrir
    </a>
  );
}

function Offers({ bids }: { bids: Bid[] }) {
  return (
    <table className="offers">
      <caption>Les meilleures offres</caption>
      <thead>
        <tr>
          <th scope="col">Offre</th>
          <th scope="col">Date</th>
        </tr>
      </thead>
      <tbody>
        {bids.map(({ amountCents, isMine, createdAt }) => (
          <tr key={amountCents}>
            <td>
              <b>{euros(amountCents)}</b>
              {isMine && ' (vous)'}
            </td>
            <td>{date(createdAt)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
