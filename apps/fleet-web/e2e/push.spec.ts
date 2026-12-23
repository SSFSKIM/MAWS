// Push in a browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; acceptance 9): the signed-in
// page's service worker is the built one, says which kinds it draws over a message channel, and draws a push delivered
// to it through Chromium's DevTools protocol, as a push service's would arrive, as one notification with its tag and its
// address; a payload it cannot read as a plain prompt to open Fleet. Each notification it asks for is recorded as it
// asks (headless Chromium may show none, and the Linux lane's reads the permission as denied whatever the context
// grants), as desk-web's push specs record them. The tap's two ends: the worker itself tells the open window where to go,
// which moves there in place; and a window opened at the address lands there. The worker's choice between them is
// src/sw/handlers.test.ts's. The worker draws content only on the page's grant for the subscription it holds
// (src/sw/grant.ts), read from IndexedDB at each push, also by a worker started afresh. Headless Chromium has no push
// service to subscribe through, so the worker's own `getSubscription` answers one stand-in endpoint, and the grant is
// written here as the page writes it after the hub took a registration.
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { SITE } from './rig';
import { signedIn } from './signed';

test.describe.configure({ mode: 'serial' });

const REF = 'b0Rj6m2xQ4uVv1n8T3kZfA';
/** The endpoint the worker's subscription answers (see the header). */
const SUBSCRIBED = 'https://push.test/e2e-phone';
type Shown = { title: string; options: { body?: string; tag?: string; renotify?: boolean; data?: { url?: string } } };

let context: BrowserContext;
let page: Page;

/** The running service worker, each notification it asks for recorded, and a push delivered through the DevTools protocol;
 * `restart` stops every worker first and wakes the site's again, so what it does is what a fresh worker does. */
async function serviceWorker(options: { restart?: boolean } = {}) {
  const cdp = await context.newCDPSession(page);
  const registrations = new Map<string, string>();
  cdp.on('ServiceWorker.workerRegistrationUpdated', ({ registrations: updated }) => {
    for (const r of updated as Array<{ registrationId: string; scopeURL: string; isDeleted: boolean }>) if (!r.isDeleted) registrations.set(r.scopeURL, r.registrationId);
  });
  await cdp.send('ServiceWorker.enable');
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await expect.poll(() => registrations.size).toBeGreaterThan(0);
  const [scope, registrationId] = [...registrations][0];
  const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  if (options.restart) {
    const statuses: string[] = [];
    cdp.on('ServiceWorker.workerVersionUpdated', ({ versions }) => {
      for (const v of versions as Array<{ runningStatus: string }>) statuses.push(v.runningStatus);
    });
    await cdp.send('ServiceWorker.stopAllWorkers');
    await expect.poll(() => statuses.at(-1)).toBe('stopped');
    // Woken by a page's message, as a push would wake it; nothing of the page's is handed it.
    await page.evaluate(async () => {
      const active = (await navigator.serviceWorker.ready).active!;
      await new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = resolve;
        active.postMessage({ type: 'fleet-kinds' }, [channel.port2]);
      });
    });
    await expect.poll(() => statuses.at(-1)).toBe('running');
  }
  await worker.evaluate((endpoint) => {
    const scope = self as unknown as {
      registration: { showNotification(title: string, options?: object): Promise<void>; pushManager: { getSubscription(): Promise<{ endpoint: string } | null> } };
      __shown: unknown[];
      __show?: (title: string, options?: object) => Promise<void>;
    };
    // The worker's own, wrapped once however often a spec asks: a worker started afresh has it again.
    const show = (scope.__show ??= scope.registration.showNotification.bind(scope.registration));
    scope.__shown = [];
    scope.registration.showNotification = (title, options) => {
      scope.__shown.push({ title, options });
      return show(title, options).catch(() => {});
    };
    scope.registration.pushManager.getSubscription = async () => ({ endpoint });
  }, SUBSCRIBED);
  return {
    worker,
    deliver: async (data: string) => void (await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(scope).origin, registrationId, data })),
    shown: () => worker.evaluate(() => (self as unknown as { __shown: Shown[] }).__shown),
  };
}

/** The grant as src/sw/grant.ts's `idbGrants` keeps it, written (or, for null, deleted) as the page writes it. */
const grant = (value: { endpoint: string; owner: string } | null) =>
  page.evaluate(
    (value) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('fleet-push', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('marks');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('marks', 'readwrite');
          if (value === null) tx.objectStore('marks').delete('grant');
          else tx.objectStore('marks').put(value, 'grant');
          tx.oncomplete = () => (open.result.close(), resolve());
          tx.onerror = () => reject(tx.error);
        };
      }),
    value,
  );
const OURS = { endpoint: SUBSCRIBED, owner: 'org/owner' };

test.beforeAll(async ({ browser, admin }) => {
  test.setTimeout(120_000);
  ({ context, page } = await signedIn(browser, admin));
  await context.grantPermissions(['notifications'], { origin: SITE });
  await grant(OURS);
});

test.afterAll(async () => {
  await context?.close();
});

test('the active worker is the built one, and says over a message channel which kinds it draws', async () => {
  const answer = await page.evaluate(async () => {
    const active = (await navigator.serviceWorker.ready).active!;
    return {
      script: active.scriptURL,
      kinds: await new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = (event) => resolve(event.data);
        active.postMessage({ type: 'fleet-kinds' }, [channel.port2]);
      }),
    };
  });
  expect(answer).toEqual({ script: `${SITE}/sw.js`, kinds: { type: 'fleet-kinds', kinds: ['task', 'question', 'message'] } });
});

test('a pushed notice is one notification with its tag and its address, and a push it cannot read a plain prompt', async () => {
  const sw = await serviceWorker();
  const notice = { v: 1, store: 'notice', machine: REF, name: 'studio', kind: 'question', record: 'sess/1', notice: 'notice-0001', line: 'Which way?', session: 'sess/1' };
  await sw.deliver(JSON.stringify(notice));
  await expect.poll(sw.shown).toHaveLength(1);
  expect((await sw.shown())[0]).toEqual({ title: 'Which way?', options: { body: 'studio', tag: `question/${REF}/sess/1`, renotify: true, data: { url: `/machines/${REF}/s/sess%2F1` } } });
  await sw.deliver(JSON.stringify({ ...notice, extra: true }));
  await sw.deliver('not json');
  await expect.poll(sw.shown).toHaveLength(3);
  expect((await sw.shown()).slice(1).map((n) => [n.title, n.options.tag ?? null, n.options.data?.url])).toEqual([
    ['Fleet', null, '/'],
    ['Fleet', null, '/'],
  ]);
});

test('a worker started afresh draws content on the grant it reads, and the plain prompt alone once it is gone or another’s', async () => {
  const notice = { v: 1, store: 'notice', machine: REF, name: 'studio', kind: 'task', record: 't-9', notice: 'notice-0009', line: 'Review the migration', session: null };
  const PLAIN = { title: 'Fleet', options: { body: 'Something is waiting for you. Open Fleet.', data: { url: '/' } } };
  const drawn = async (restart: boolean) => {
    const sw = await serviceWorker({ restart });
    await sw.deliver(JSON.stringify(notice));
    await expect.poll(sw.shown).toHaveLength(1);
    return (await sw.shown())[0];
  };
  try {
    expect(await drawn(true)).toMatchObject({ title: 'Review the migration', options: { tag: `task/${REF}/t-9` } });
    await grant(null);
    expect(await drawn(true)).toEqual(PLAIN);
    await grant({ endpoint: 'https://push.test/another-phone', owner: OURS.owner });
    expect(await drawn(false)).toEqual(PLAIN);
    // The whole database deleted, the subscription staying: nothing authorises the next push.
    await grant(OURS);
    await page.evaluate(() => new Promise((resolve, reject) => Object.assign(indexedDB.deleteDatabase('fleet-push'), { onsuccess: resolve, onerror: reject, onblocked: resolve })));
    expect(await drawn(true)).toEqual(PLAIN);
  } finally {
    await grant(OURS);
  }
});

test('a tap moves the open page to the address in place, as the worker tells it, and opens a window there', async () => {
  const sw = await serviceWorker();
  const url = `/machines/${REF}/tasks/t-1`;
  await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
  // The worker's own message to the window it brings forward.
  await sw.worker.evaluate(async (to) => {
    const clients = (self as unknown as { clients: { matchAll(o: object): Promise<Array<{ postMessage(m: unknown): void }>> } }).clients;
    for (const client of await clients.matchAll({ type: 'window', includeUncontrolled: true })) client.postMessage({ type: 'fleet-open', url: to });
  }, url);
  await expect(page).toHaveURL(`${SITE}${url}`);
  await expect(page.getByRole('navigation', { name: 'Where you are' })).toHaveText(`Tasks/${REF}`);
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
  // A message's notification opens its conversation, in place (FV4's G4, acceptance 7)
  await sw.worker.evaluate(async (to) => {
    const clients = (self as unknown as { clients: { matchAll(o: object): Promise<Array<{ postMessage(m: unknown): void }>> } }).clients;
    for (const client of await clients.matchAll({ type: 'window', includeUncontrolled: true })) client.postMessage({ type: 'fleet-open', url: to });
  }, `/machines/${REF}/messages/sess-m`);
  await expect(page).toHaveURL(`${SITE}/machines/${REF}/messages/sess-m`);
  await expect(page.getByRole('navigation', { name: 'Where you are' })).toHaveText('Messages/Conversation');
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);

  // No window open: the tap opens one at the address, which lands there once signed in.
  const cold = await context.newPage();
  await cold.goto(`${SITE}/machines/${REF}/s/sess%2F1`);
  await expect(cold.getByRole('navigation', { name: 'Where you are' })).toHaveText(`Questions/${REF}`, { timeout: 15_000 });
  await cold.close();
});
