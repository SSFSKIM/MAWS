// The app's badge while the page is open (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G4; the hosted store's H5, MS14 and "Asked of others" 7; R36): the member's own count (`GET /api/store/waiting`), read
// when the page opens, at each feed frame and at each whole re-read, since a change of a kind's `waits` alone sends no
// frame. A null answer leaves the badge as it is.
//
// The badge is the installation's, not an account's, and a retirement clears it (push.ts, `retireSubscription`). So a
// read begun under one member publishes nothing once a retirement has begun, here or in another tab: the count is
// written under the draw lock the retirement clears under, and only while the retirement epoch the read began in stands
// and the copy it was read for still runs. A read that comes back after a sign-out in this tab finds its copy stopped;
// one that comes back after a sign-out in another finds the epoch raised.
import type { StoreClient } from '@shared/store-client/client';
import type { GrantStore } from '../sw/grant';
import type { PushEnv } from './push';

export type BadgeDeps = {
  client: Pick<StoreClient, 'waiting'>;
  env: Pick<PushEnv, 'drawing' | 'setBadge'>;
  grants: Pick<GrantStore, 'epoch'>;
  /** Whether the session the count is read for still runs (its copy's `live`). */
  live(): boolean;
  /** What must settle before the epoch is read: a retirement the start began. */
  before?: Promise<unknown>;
  log?: (line: string, error?: unknown) => void;
  /** How long the draw lock is waited for before the count is let go. */
  lockMs?: number;
};

export type BadgeKeeper = { read(): void; settled(): Promise<void> };

const LOCK_MS = 5000;

export function keepBadge(deps: BadgeDeps): BadgeKeeper {
  const log = deps.log ?? ((line: string, error?: unknown) => console.warn(`fleet: ${line}`, error ?? ''));
  let running: Promise<void> | null = null;
  let again = false;
  // The epoch this copy's session runs under, read once, after the retirement its start began: a later read never adopts
  // an epoch another tab's sign-out raised, which would let it paint a count back onto the icon that sign-out cleared.
  let bound: Promise<number> | null = null;

  const once = async (): Promise<void> => {
    await deps.before?.catch(() => undefined);
    if (!deps.live()) return;
    let epoch: number;
    try {
      epoch = await (bound ??= deps.grants.epoch());
    } catch (error) {
      bound = null;
      return log('reading the retirement epoch for the badge', error);
    }
    let waiting: number | null;
    try {
      waiting = (await deps.client.waiting()).waiting;
    } catch (error) {
      return log('reading the count', error);
    }
    if (waiting === null || !deps.live()) return;
    const count = waiting;
    await deps.env
      .drawing(async () => {
        if (!deps.live() || (await deps.grants.epoch()) !== epoch) return;
        await deps.env.setBadge(count);
      }, deps.lockMs ?? LOCK_MS)
      .catch((error: unknown) => log('setting the app’s badge', error));
  };

  const read = (): void => {
    if (!deps.live()) return;
    if (running !== null) {
      again = true;
      return;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await once();
        } while (again && deps.live());
      } finally {
        running = null;
      }
    })();
  };
  return { read, settled: () => running ?? Promise.resolve() };
}
