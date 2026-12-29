import type { Auction } from '../lib/api';
import { duration, getSecondsLeft } from '../lib/auction';
import { date } from '../lib/format';
import { Icon } from './icon';

// Written by the server: the time changes when the page is refreshed.
export function TimeLeft({ auction, withDate }: { auction: Auction; withDate?: boolean }) {
  if (auction.status === 'CLOSED') {
    return <span className="left">Terminée le {date(auction.endsAt)}</span>;
  }
  const seconds = getSecondsLeft(auction);
  return (
    <span className={seconds < 60 ? 'left low' : 'left'}>
      <Icon name="clock" />
      {/* The service closes it at most a few seconds after the end. */}
      {seconds > 0 ? duration(seconds) : 'Clôture en cours'}
      {withDate && <small>le {date(auction.endsAt)}</small>}
    </span>
  );
}
