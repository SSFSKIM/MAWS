// The page's one IndexedDB database (lifted from apps/desk-web/src/store/idb.ts, cut to Fleet Web's stores): this
// browser's paired device (`device`, keyed by org id, its channel key a non-extractable CryptoKey, which IndexedDB keeps
// without exposing its bytes). Nothing of a record of the store is ever kept here (docs/doperpowers/plans/2026-12-04-
// fleet-view-fv1-fleet-web.md, M4). The browser specs read it through these same names.
export const FLEET_DB = { name: 'fleet', version: 1, device: 'device' } as const;

let opening: Promise<IDBDatabase> | null = null;

export function openFleet(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(FLEET_DB.name, FLEET_DB.version);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(FLEET_DB.device)) db.createObjectStore(FLEET_DB.device);
    };
    request.onsuccess = () => {
      // A newer version opened in another tab (a deploy's) waits on this connection: it is let go, and the next open here
      // meets the new version.
      request.result.onversionchange = () => {
        request.result.close();
        opening = null;
      };
      resolve(request.result);
    };
    request.onerror = () => {
      opening = null;
      reject(request.error);
    };
  });
  return opening;
}

export function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function committed(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}
