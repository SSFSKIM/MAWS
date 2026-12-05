// The silence mark (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): what the service worker reads
// at each push to decide whether it may draw the notice's content. The page writes it the moment it learns an account
// left this browser, before it asks anything of the browser or the hub, so no notice of that account is drawn while its
// subscription is let go and dropped, nor ever after if either fails. It lives in IndexedDB, which the worker can read
// and which outlives the worker's restarts, and holds no key and nothing of the store: whether every push is silenced
// (`all`, from a retirement until a fresh subscription is made for the account now here) and the endpoints retired
// (a push to one of them, still held by a browser that would not let it go, is never drawn). Imported by the worker, so
// it imports nothing.

export type Silence = { all: boolean; retired: string[] };

export const NO_SILENCE: Silence = { all: false, retired: [] };

/** The endpoints kept: more than a browser makes in any likely life of one install. */
export const RETIRED_KEPT = 32;

/**
 * Whether a push to the subscription at `endpoint` (null: the worker holds none, or could not read it) may show only
 * the plain prompt: while every push is silenced, for a retired endpoint, and for an unknown one once any was retired.
 */
export function isSilenced(silence: Silence, endpoint: string | null): boolean {
  if (silence.all) return true;
  return endpoint === null ? silence.retired.length > 0 : silence.retired.includes(endpoint);
}

/** A silence with `endpoint` among the retired, the oldest let go past `RETIRED_KEPT`. */
export function withRetired(silence: Silence, endpoint: string): Silence {
  const retired = [...silence.retired.filter((e) => e !== endpoint), endpoint].slice(-RETIRED_KEPT);
  return { all: silence.all, retired };
}

/** A stored value read back: nothing stored is no silence; anything that is not a silence silences every push. */
export function parseSilence(value: unknown): Silence {
  if (value === undefined) return NO_SILENCE;
  const v = value as Partial<Silence> | null;
  if (v === null || typeof v !== 'object' || typeof v.all !== 'boolean' || !Array.isArray(v.retired) || !v.retired.every((e) => typeof e === 'string')) return { all: true, retired: [] };
  return { all: v.all, retired: [...v.retired] };
}

export type SilenceStore = { read(): Promise<Silence>; write(silence: Silence): Promise<void> };

const DB = 'fleet-push';
const STORE = 'marks';
const KEY = 'silence';

/** The mark in this origin's IndexedDB, opened afresh for each read and write: a worker keeps nothing between pushes. */
export function idbSilence(factory: IDBFactory): SilenceStore {
  const open = () =>
    new Promise<IDBDatabase>((resolve, reject) => {
      const request = factory.open(DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  const within = async <T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await open();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const request = work(tx.objectStore(STORE));
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  };
  return {
    read: async () => parseSilence(await within('readonly', (store) => store.get(KEY))),
    write: async (silence) => void (await within('readwrite', (store) => store.put({ all: silence.all, retired: [...silence.retired] }, KEY))),
  };
}
