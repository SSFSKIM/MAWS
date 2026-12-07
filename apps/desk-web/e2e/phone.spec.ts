// In a phone's viewport against the DX3 double: the service worker's v2 notices and the landings a tap opens, and the
// installed app's offer of notifications, in Chromium alone (a push is delivered through its DevTools protocol).
// Installing to an iPhone's home screen, Access, the passkey, and a real push service are the owner's walk (the DC5
// plan's M4); the cards a v2 tap lands on against a real endpoint are e2e-hub/cards-landing.spec.ts's.
import type { OwnerNotice } from 'desk-hub/protocol';
import type { BrowserContext, Page } from '@playwright/test';
import type { HubDouble } from '../test/double/hub-double';
import { expect, seedKey, test } from './fixtures';
import { PROJECT, S, stageProject } from './scene';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

const center = (page: Page) => page.getByRole('region', { name: 'Channel' });
const QUESTIONS = [{ question: 'Which column do we keep?', header: 'Column', options: [{ label: 'user_id', description: 'what the API reads' }, { label: 'owner_id', description: 'the new name' }], multiSelect: false }];
const raiseQuestion = (hub: HubDouble, request = 'toolu_q1') => hub.raise(PROJECT, 'mini', { request, session: S.asks, tool: 'AskUserQuestion', input: { questions: QUESTIONS } });

type Shown ={ title: string; options: { body?: string; tag?: string; data?: { url?: string }; actions?: unknown[] } };

/**
 * The running service worker, with each notification it asks the platform for recorded as it asks (headless Chromium
 * may display none, and what the worker asked for is what is proved), and a push delivered to it through Chromium's
 * DevTools protocol, as a push service's would arrive.
 */
async function serviceWorker(context: BrowserContext, page: Page) {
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
    const scope = self as unknown as {
      registration: { showNotification(title: string, options?: object): Promise<void> };
      navigator: { setAppBadge?(count: number): Promise<void> };
      __shown: unknown[];
      __badges: number[];
    };
    const show = scope.registration.showNotification.bind(scope.registration);
    scope.__shown = [];
    scope.__badges = [];
    // The badge the worker asks for, whether or not this platform draws one.
    Object.defineProperty(scope.navigator, 'setAppBadge', { configurable: true, value: async (count: number) => void scope.__badges.push(count) });
    scope.registration.showNotification = (title, options) => {
      scope.__shown.push({ title, options });
      return show(title, options).catch(() => {});
    };
  });
  return {
    deliver: async (data: string) => void (await cdp.send('ServiceWorker.deliverPushMessage', { origin: new URL(scope).origin, registrationId, data })),
    shown: () => worker.evaluate(() => (self as unknown as { __shown: Shown[] }).__shown),
    badges: () => worker.evaluate(() => (self as unknown as { __badges: number[] }).__badges),
  };
}

// The hub's v2 notice for a cut-over machine's session (P5 O13 M6, `Registry.notify`'s `OwnerNotice`): its project, the
// machine's ref and the session, and nothing else. The double holds no org state, so the cards a tap opens say this
// browser is not a device yet; M6's e2e-hub/cards-landing.spec.ts lands on them against a real endpoint.
const MOVED_REF = 'b0Rj6m2xQ4uVv1n8T3kZfA';
const v2 = (kind: OwnerNotice['kind']): OwnerNotice => ({ project: PROJECT, machine: MOVED_REF, session: S.asks, kind });

test('a v2 wrote push says a session sent a message, under a tag of its own, and its tap opens the cards list in the window already open', async ({ browserName, context, page, hub }) => {
  test.skip(browserName !== 'chromium', "a push is delivered through Chromium's DevTools protocol");
  await stageProject(hub);
  await context.grantPermissions(['notifications'], { origin: hub.url });
  await page.goto(`${hub.url}/p/${PROJECT}`);
  const worker = await serviceWorker(context, page);

  await worker.deliver(JSON.stringify(v2('wrote')));
  await expect.poll(worker.shown).toHaveLength(1);
  const [notification] = await worker.shown();
  expect(notification.title).toBe('A session sent you a message');
  expect(notification.options.body).toBe('Open MAWS to read it');
  expect(notification.options.tag).toBe(`wrote/${MOVED_REF}/${S.asks}`);
  expect(await worker.badges()).toEqual([]);
  const url = notification.options.data!.url!;
  expect(url).toBe('/cards');

  await page.evaluate(() => ((window as unknown as { kept: boolean }).kept = true));
  await page.evaluate((to) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'desk-open', url: to } })), url);
  await expect(page.getByTestId('cards-list')).toBeVisible();
  await expect(page).toHaveURL(`${hub.url}/cards`);
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
});

test('a tap reaches a window still waiting on its sign-in, and lands on the card once the desk is drawn', async ({ page, hub }) => {
  await stageProject(hub);
  await seedKey(page, hub);
  let signIn!: () => void;
  const signedIn = new Promise<void>((resolve) => (signIn = resolve));
  await page.route('**/api/me', async (route) => (await signedIn, route.continue()));
  await page.goto(hub.url); // the document is loaded: a message no listener takes is dropped from here on
  await raiseQuestion(hub, 'toolu_q3');
  await page.evaluate((url) => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'desk-open', url } })), `/p/${PROJECT}/s/${S.asks}?request=toolu_q3`);
  signIn();
  await expect(center(page).locator('[data-landed]')).toContainText('Which column do we keep?');
  await expect(page).toHaveURL(new RegExp(`/p/${PROJECT}/s/${S.asks}$`));
});

test('the installed app offers notifications once on the grid, and Not now keeps it gone', async ({ browserName, page, hub }) => {
  // Playwright's WebKit has no Push API, where the banner rightly never shows. The Linux lane's headless Chromium reads
  // Notification.permission as denied whatever the context grants (run 38791001300), so the case sets the phone's
  // first state, undecided, as the unit suites do.
  test.skip(browserName !== 'chromium', 'the Push API');
  await stageProject(hub);
  await seedKey(page, hub);
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'standalone', { configurable: true, value: true }); // iOS's home-screen app
    Object.defineProperty(Notification, 'permission', { configurable: true, get: () => 'default' });
  });
  await page.goto(hub.url);
  const banner = page.getByTestId('push-banner');
  const browserPush = () =>
    page.evaluate(async () => ({
      pushManager: typeof PushManager,
      permission: typeof Notification === 'undefined' ? 'none' : Notification.permission,
      worker: 'serviceWorker' in navigator ? Boolean(await navigator.serviceWorker.getRegistration()) : 'none',
    }));
  await expect(banner, JSON.stringify(await browserPush().catch(String))).toContainText(
    'Get a notification when a session asks you something',
  );
  await banner.getByRole('button', { name: 'Not now' }).click();
  await expect(banner).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId('grid')).toBeVisible();
  await expect(page.getByTestId('push-banner')).toHaveCount(0);
});
