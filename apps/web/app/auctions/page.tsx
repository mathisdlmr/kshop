import type { Metadata } from 'next';
import Link from 'next/link';
import { AutoRefresh } from '../../components/auto-refresh';
import { Icon } from '../../components/icon';
import { Pagination } from '../../components/pagination';
import { TimeLeft } from '../../components/time-left';
import { type Auction, getAuctions, PAGE_SIZE } from '../../lib/api';
import { getPrice, getStanding } from '../../lib/auction';
import { euros, shopUrl } from '../../lib/format';

export const metadata: Metadata = { title: 'Enchères' };

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function AuctionsPage({ searchParams }: Props) {
  // A parameter given twice arrives as a list: keep the first.
  const page = Number([(await searchParams).page ?? 1].flat()[0]);
  const { auctions, total } = await getAuctions(page);
  const open = auctions.filter(({ status }) => status === 'OPEN');
  const closed = auctions.filter(({ status }) => status === 'CLOSED');
  return (
    <div className="wrap page auctions">
      <h1>Enchères</h1>
      {open.length > 0 ? (
        <>
          <Tiles auctions={open} />
          <AutoRefresh />
        </>
      ) : (
        page === 1 && (
          <p className="nothing">
            Aucune enchère en cours. <Link href={shopUrl({})}>Voir les cartes</Link>
          </p>
        )
      )}
      {closed.length > 0 && (
        <>
          <h2>Terminées</h2>
          <Tiles auctions={closed} />
        </>
      )}
      <Pagination
        page={page}
        pageCount={Math.ceil(total / PAGE_SIZE)}
        url={(n) => `/auctions?page=${n}`}
      />
    </div>
  );
}

function Tiles({ auctions }: { auctions: Auction[] }) {
  return (
    <div className="grid">
      {auctions.map((auction) => (
        <AuctionTile key={auction.id} auction={auction} />
      ))}
    </div>
  );
}

function AuctionTile({ auction }: { auction: Auction }) {
  const link = { href: `/auctions/${auction.id}`, prefetch: false };
  const { label, cents } = getPrice(auction);
  const standing = getStanding(auction, false); // the list only knows the best offer
  return (
    <article className="card">
      <div className="tile">
        {/* The title below is the same link: keyboards and screen readers need it only once. */}
        <Link className="pic" {...link} tabIndex={-1} aria-hidden="true">
          <img src={auction.imageUrl} width="600" height="825" alt="" loading="lazy" />
        </Link>
      </div>
      <h3>
        <Link {...link}>{auction.name}</Link>
      </h3>
      <small>{auction.category}</small>
      {standing && (
        <span className={`status ${standing.tone}`}>
          <Icon name={standing.icon} />
          {standing.label}
        </span>
      )}
      <div className="foot">
        <div>
          <small>{label}</small>
          <div className="price">{euros(cents)}</div>
        </div>
        {auction.status === 'CLOSED' && !auction.bestCents ? (
          <span className="left">Sans offre</span>
        ) : (
          <TimeLeft auction={auction} />
        )}
      </div>
    </article>
  );
}
