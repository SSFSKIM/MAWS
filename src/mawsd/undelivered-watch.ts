// sminos's listing of the person's messages it gave up on (doperpowers#1050; services/messages/undelivered.ts), watched
// from outside the spine as the held listing is (./held-watch.ts): one given up on while the spine is released loads it,
// as an event that wakes no engine host, so the hosted page and the app's badge tell of it and do not wait for the next
// load. A loaded spine follows the listing itself, but may be let go before it has read what this read, so news that came
// then is asked for once more after the release. What was listed before the daemon started waits for the next load.
import { followUndelivered } from '../services/messages/undelivered';

export interface UndeliveredWatch { spineReleased(): void; stop(): void }

export function watchUndeliveredForSpine({ home, loaded, load, log }: { home: Promise<string | null>; loaded(): boolean; load(): Promise<unknown>; log(line: string): void }): UndeliveredWatch {
  let newest: string | undefined;
  let unsure = false; // news came while a spine was loaded
  const ask = () => void load().catch((error: unknown) => log(`[undelivered] the spine was not loaded for it: ${error instanceof Error ? error.message : String(error)}`));
  const following = followUndelivered({
    home,
    tell(listing) {
      const last = JSON.stringify(listing.at(-1) ?? null);
      const news = newest !== undefined && listing.length > 0 && last !== newest;
      newest = last;
      if (!news) return;
      if (loaded()) unsure = true;
      else ask();
    },
    log,
  });
  return {
    spineReleased() {
      if (!unsure) return;
      unsure = false;
      ask();
    },
    stop: () => following.stop(),
  };
}
