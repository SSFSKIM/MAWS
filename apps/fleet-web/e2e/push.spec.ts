// Push in a browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M5; acceptance 9): the signed-in
// page's service worker is the built one, says which kinds it draws over a message channel, and draws a push delivered
// to it through Chromium's DevTools protocol, as a push service's would arrive, as one notification with its tag and its
// address; a payload it cannot read as a plain prompt to open Fleet. Each notification it asks for is recorded as it
// asks (headless Chromium may show none, and the Linux lane's reads the permission as denied whatever the context
// grants), as desk-web's push specs record them. The tap's two ends: the worker itself tells the open window where to go,
// which moves there in place; and a window opened at the address lands there. The worker's choice between them is
// src/sw/handlers.test.ts's.
import type { BrowserContext, Page } from '@playwright/test';
import { expect, test } from './fixtures';
import { SITE } from './rig';
import { signedIn } from './signed';

test.describe.configure({ mode: 'serial' });

const REF = 'b0Rj6m2xQ4uVv1n8T3kZfA';
type Shown = { title: string; options: { body?: string; tag?: string; renotify?: boolean; data?: { url?: string } } };

let context: BrowserContext;
let page: Page;

/** The running service worker, each notification it asks for recorded, and a push delivered through the DevTools protocol. */
async function serviceWorker() {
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
  await worker.evaluate(() => {
    const scope = self as unknown as { registration: { showNotification(title: string, options?: object): Promise<void> }; __shown: unknown[] };
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.__shown = [];
    scope.registration.showNotification = (title, options) => {
      scope.__shown.push({ title, options });
      return show(title, options).catch(() => {});
    };
  });
  return {
    worker,
    deliver: async (data: string) => void (await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(scope).origin, registrationId, data })),
    shown: () => worker.evaluate(() => (self as unknown as { __shown: Shown[] }).__shown),
  };
}

test.beforeAll(async ({ browser, admin }) => {
  test.setTimeout(120_000);
  ({ context, page } = await signedIn(browser, admin));
  await context.grantPermissions(['notifications'], { origin: SITE });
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

  // No window open: the tap opens one at the address, which lands there once signed in.
  const cold = await context.newPage();
  await cold.goto(`${SITE}/machines/${REF}/s/sess%2F1`);
  await expect(cold.getByRole('navigation', { name: 'Where you are' })).toHaveText(`Questions/${REF}`, { timeout: 15_000 });
  await cold.close();
});
