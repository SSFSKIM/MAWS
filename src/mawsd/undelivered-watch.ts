// sminos's listing of the person's messages it gave up on (doperpowers#1050; services/messages/undelivered.ts), watched
// from outside the spine as the held listing is (./held-watch.ts): one given up on while the spine is released loads it,
// as an event that wakes no engine host, so the hosted page and the app's badge tell of it and do not wait for the next
// load. What was listed before the daemon started waits for that load, which reads the listing itself.
import { followUndelivered } from '../services/messages/undelivered';

export function watchUndeliveredForSpine({ home, loaded, load, log }: { home: Promise<string | null>; loaded(): boolean; load(): Promise<unknown>; log(line: string): void }): { stop(): void } {
  let newest: string | null | undefined;
  return followUndelivered({
    home,
    tell(listing) {
      const last = listing.at(-1)?.at ?? null;
      const news = newest !== undefined && last !== null && last !== newest;
      newest = last;
      if (news && !loaded()) load().catch((error: unknown) => log(`[undelivered] the spine was not loaded for it: ${error instanceof Error ? error.message : String(error)}`));
    },
    log,
  });
}
