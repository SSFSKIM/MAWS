// Fleet Web's service worker (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5): it draws each of the
// store's pushes from its payload, opens Fleet at the address a tap names, and tells a page which kinds it draws. Built
// apart from the page as one classic script at `/sw.js` (vite.config.ts), the one path the site's policy lets a service
// worker run from; its bundle is this file, `handlers.ts`, `notice.ts`, `grant.ts` and `../addresses.ts`, pinned at
// build by sw-bundle.config.ts. It sets the app's badge from a push that says what waits (H5).
// It holds no key and caches nothing: the page is served behind Access, and a cached page would outlive the sign-in it
// needs.
import { authorizedNow, DRAW_LOCK, idbGrants } from './grant';
import { onMessage, onNotificationClick, onPush, type PushData, type WorkerScope } from './handlers';

type ExtendableEvent = Event & { waitUntil(promise: Promise<unknown>): void };
type Worker = Omit<WorkerScope, 'authorized'> & {
  registration: WorkerScope['registration'] & { pushManager: { getSubscription(): Promise<{ endpoint: string } | null> } };
  indexedDB: IDBFactory;
  navigator: NonNullable<WorkerScope['navigator']> & { locks?: LockManager };
  skipWaiting(): Promise<void>;
  clients: WorkerScope['clients'] & { claim(): Promise<void> };
  addEventListener(type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
  addEventListener(type: 'push', listener: (event: ExtendableEvent & { data: PushData }) => void): void;
  addEventListener(type: 'notificationclick', listener: (event: ExtendableEvent & { notification: { data: unknown; close(): void } }) => void): void;
  addEventListener(type: 'message', listener: (event: { data: unknown; ports: readonly MessagePort[] }) => void): void;
};

const worker = self as unknown as Worker;
const grants = idbGrants(worker.indexedDB);
const scope: WorkerScope = {
  registration: worker.registration,
  // The navigator itself, so the Badging API is called on it.
  navigator: worker.navigator,
  clients: worker.clients,
  // Asked afresh each time, never kept: the page writes the grant, and a restarted worker reads what it wrote.
  authorized: () => authorizedNow(() => worker.registration.pushManager.getSubscription(), grants),
  drawing: (work) => (worker.navigator.locks ? (worker.navigator.locks.request(DRAW_LOCK, work) as ReturnType<typeof work>) : Promise.reject(new Error('no Web Locks'))),
};

// A new worker takes over at once: it holds no state an open page depends on, and the kinds it draws are asked of it.
worker.addEventListener('install', (event) => event.waitUntil(worker.skipWaiting()));
worker.addEventListener('activate', (event) => event.waitUntil(worker.clients.claim()));
worker.addEventListener('push', (event) => event.waitUntil(onPush(scope, event.data)));
worker.addEventListener('notificationclick', (event) => event.waitUntil(onNotificationClick(scope, event.notification)));
worker.addEventListener('message', (event) => onMessage(event.data, event.ports));
