// Whether the service worker may draw a notice's content (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md,
// M5): only on a positive grant, kept in this origin's IndexedDB, for the subscription the worker holds now. The page
// writes the grant (that endpoint, and the account it was registered for) after the hub accepted the registration,
// and a retirement deletes it before anything else. Anything else (no grant, an unreadable one, one for another
// endpoint, a read that fails) draws the plain prompt, so a lost or deleted record never authorises anything.
//
// Beside the grant, a retirement epoch, raised with each retirement in the same transaction that deletes the grant. A
// registration reads it when its session begins and writes its grant only if it is unchanged, in one transaction: a
// registration a retirement overtook, in this tab or another, authorises nothing even if it finishes after.
//
// And the account of a registration under way (`pending`), written before its PUT and cleared once it settles: a start
// under another account, in any tab, retires the browser's subscription even before any grant names that account.
//
// The worker's read of the grant and its drawing, and a retirement's revoking and closing of what is shown, hold one
// short Web Lock of their own (`DRAW_LOCK`), apart from the registration's, so a draw is never between a revocation and
// its closing: either the draw comes first and is closed, or it reads no grant.
//
// Holds no key and nothing of the store. Imported by the worker, so it imports nothing.

/** The Web Lock a draw and a revocation hold. */
export const DRAW_LOCK = 'fleet-push-draw';

/** The subscription whose notices the worker may draw, and the account (`<org>/<member>`) it was registered for. */
export type Grant = { endpoint: string; owner: string };

/** Whether a push to the subscription at `endpoint` (null: none held) may be drawn with its content. */
export const isGranted = (grant: Grant | null, endpoint: string | null): boolean => grant !== null && endpoint !== null && grant.endpoint === endpoint;

/** A stored grant read back: anything that is not one is none. */
export function parseGrant(value: unknown): Grant | null {
  const v = value as Partial<Grant> | null | undefined;
  return v !== null && typeof v === 'object' && typeof v.endpoint === 'string' && v.endpoint !== '' && typeof v.owner === 'string' && v.owner !== '' ? { endpoint: v.endpoint, owner: v.owner } : null;
}

export type GrantStore = {
  /** The grant held; throws where it cannot be read. */
  read(): Promise<Grant | null>;
  /** The retirement epoch; throws where it cannot be read. */
  epoch(): Promise<number>;
  /** Deletes the grant and raises the epoch, in one step. */
  revoke(): Promise<void>;
  /** Writes `grant` if the epoch is still `epoch`, in one step; false where a retirement came between. */
  write(grant: Grant, epoch: number): Promise<boolean>;
  /** The account of a registration under way, if any; throws where it cannot be read. */
  pending(): Promise<string | null>;
  /** Records (or, with null, clears) the account of a registration under way. */
  setPending(owner: string | null): Promise<void>;
};

/**
 * Whether the worker may draw a push with its content now: the subscription is read first, and the grant only once it
 * has answered, so a retirement that commits while the subscription is being read is seen by the grant's read.
 */
export async function authorizedNow(subscription: () => Promise<{ endpoint: string } | null>, grants: Pick<GrantStore, 'read'>): Promise<boolean> {
  try {
    const held = await subscription();
    if (held === null) return false;
    return isGranted(await grants.read(), held.endpoint);
  } catch {
    return false;
  }
}

const DB = 'fleet-push';
const STORE = 'marks';
const GRANT = 'grant';
const EPOCH = 'epoch';
const PENDING = 'pending';

/** The grant in this origin's IndexedDB, opened afresh for each step: a worker keeps nothing between pushes. */
export function idbGrants(factory: IDBFactory): GrantStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  /** One transaction: `work` issues its requests on the store, and what it returns is answered once the transaction commits. */
  const step = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore, done: (value: T) => void) => void): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        let value: T;
        work(tx.objectStore(STORE), (v) => (value = v));
        tx.oncomplete = () => resolve(value);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };
  const epochOf = (value: unknown) => (typeof value === 'number' && Number.isSafeInteger(value) ? value : 0);
  return {
    read: () =>
      step<Grant | null>('readonly', (store, done) => {
        const got = store.get(GRANT);
        got.onsuccess = () => done(parseGrant(got.result));
      }),
    epoch: () =>
      step<number>('readonly', (store, done) => {
        const got = store.get(EPOCH);
        got.onsuccess = () => done(epochOf(got.result));
      }),
    revoke: () =>
      step<void>('readwrite', (store, done) => {
        store.delete(GRANT);
        const got = store.get(EPOCH);
        got.onsuccess = () => {
          store.put(epochOf(got.result) + 1, EPOCH);
          done(undefined);
        };
      }),
    write: (grant, epoch) =>
      step<boolean>('readwrite', (store, done) => {
        const got = store.get(EPOCH);
        got.onsuccess = () => {
          const current = epochOf(got.result) === epoch;
          if (current) store.put({ endpoint: grant.endpoint, owner: grant.owner }, GRANT);
          done(current);
        };
      }),
    pending: () =>
      step<string | null>('readonly', (store, done) => {
        const got = store.get(PENDING);
        got.onsuccess = () => done(typeof got.result === 'string' && got.result !== '' ? got.result : null);
      }),
    setPending: (owner) =>
      step<void>('readwrite', (store, done) => {
        if (owner === null) store.delete(PENDING);
        else store.put(owner, PENDING);
        done(undefined);
      }),
  };
}

/** The grant kept in memory: the suites', and a browser with no IndexedDB (whose worker then draws only plain prompts). */
export function memoryGrants(): GrantStore & { clear(): void } {
  let grant: Grant | null = null;
  let epoch = 0;
  let pending: string | null = null;
  return {
    pending: async () => pending,
    setPending: async (owner) => void (pending = owner),
    read: async () => grant,
    epoch: async () => epoch,
    revoke: async () => {
      grant = null;
      epoch++;
    },
    write: async (next, at) => {
      if (at !== epoch) return false;
      grant = { ...next };
      return true;
    },
    clear: () => {
      grant = null;
      epoch = 0;
      pending = null;
    },
  };
}
