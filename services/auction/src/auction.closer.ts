import { setTimeout as sleep } from 'node:timers/promises';
import {
  BeforeApplicationShutdown,
  Injectable,
  Logger,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { AuctionService } from './auction.service.js';

const EVERY_MS = 1_000;
const RETRY_MS = 5_000;
const logger = new Logger('closer');

// Closes the auctions that are over, every second. Those that ended while the service was stopped
// are closed by the first turn: the end of an auction is only in the database (ADR 0016).
@Injectable()
export class AuctionCloser implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly stopping = new AbortController();
  private running = Promise.resolve();

  constructor(private readonly auctions: AuctionService) {}

  onApplicationBootstrap() {
    this.running = this.run();
  }

  // Runs before the database connections are closed: the turn in progress still needs them.
  beforeApplicationShutdown() {
    this.stopping.abort();
    return this.running;
  }

  private async run() {
    const { signal } = this.stopping;
    while (!signal.aborted) {
      let wait = EVERY_MS;
      try {
        await this.auctions.closeEnded();
      } catch (error) {
        logger.warn(`auctions not closed, trying again: ${error}`);
        wait = RETRY_MS;
      }
      await sleep(wait, undefined, { signal }).catch(() => {}); // stopped: no wait
    }
  }
}
