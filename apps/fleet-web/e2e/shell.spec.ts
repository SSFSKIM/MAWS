// What the site's origin runs, in a browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2;
// acceptance 7; the composite's V6): the built page loads and runs under the site's policy, and nothing else does: an
// inline script, a JavaScript file read back under /api/store/ as a script, a worker or a service worker (refused by
// the policy before it is fetched), or the site in another site's frame. And the signed-in page (M5): it asks its own
// origin alone, under the same policy; it is installable, its manifest and icons served with no sign-in; and its shell
// lays out by the window, one sidebar wide and a bar at the foot narrow, with the touch rules at 390 pixels under a
// coarse pointer.
import type { Page } from '@playwright/test';
import { siteHeaders } from '../worker/policy';
import { ADMIN } from './admin';
import { expect, test } from './fixtures';
import { FRAMES, OTHER, SITE } from './rig';
import { signedIn } from './signed';
import { STORED, STORED_JS, STORED_TYPE } from './stored';

type Violation = { directive: string; blocked: string };

/** Every violation of the page's policy, from before its first script. */
async function watched(page: Page): Promise<() => Promise<Violation[]>> {
  await page.addInitScript(() => {
    const seen: Array<{ directive: string; blocked: string }> = [];
    (window as unknown as { __violations: typeof seen }).__violations = seen;
    document.addEventListener('securitypolicyviolation', (event) => seen.push({ directive: event.effectiveDirective, blocked: event.blockedURI }));
  });
  return () => page.evaluate(() => (window as unknown as { __violations: Violation[] }).__violations);
}

test('the built page loads and runs under the site’s policy, asking nothing of any origin but its own', async ({ page, rig }) => {
  const violations = await watched(page);
  const from = rig.requests.length;
  const response = await page.goto(`${SITE}/`);
  expect(response?.headers()['content-security-policy']).toBe(siteHeaders('site.test', FRAMES)['Content-Security-Policy']);
  expect(response?.headers()['x-frame-options']).toBe('DENY');
  await expect(page.locator('[data-fleet-page]')).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await violations()).toEqual([]);
  expect(rig.requests.slice(from).map((request) => request.host)).toEqual(rig.requests.slice(from).map(() => 'site.test'));
});

test('an inline script in a page of the site does not run', async ({ page }) => {
  const violations = await watched(page);
  await page.goto(`${SITE}/`);
  await page.evaluate(() => {
    const script = document.createElement('script');
    script.textContent = 'window.__inlineRan = true;';
    document.body.append(script);
  });
  await expect.poll(violations).toContainEqual({ directive: 'script-src-elem', blocked: 'inline' });
  expect(await page.evaluate(() => (window as unknown as { __inlineRan?: boolean }).__inlineRan ?? false)).toBe(false);
});

test('a JavaScript file read back under /api/store/ runs neither as a script nor as a worker, and is refused as a service worker’s script, before it is fetched', async ({ page, rig }) => {
    const violations = await watched(page);
    await page.goto(`${SITE}/`);
    const from = rig.requests.length;
    const outcome = await page.evaluate(async (stored) => {
      const read = await fetch(stored);
      const readBack = { type: read.headers.get('content-type'), body: await read.text() };
      const element = (module: boolean) =>
        new Promise<string>((settle) => {
          const script = document.createElement('script');
          if (module) script.type = 'module';
          script.src = stored;
          script.onload = () => settle('loaded');
          script.onerror = () => settle('refused');
          document.body.append(script);
        });
      const ran = (start: () => { onmessage: unknown; onerror: unknown }) =>
        new Promise<string>((settle) => {
          try {
            const started = start();
            started.onmessage = () => settle('ran');
            started.onerror = () => settle('refused');
            setTimeout(() => settle('silent'), 2000);
          } catch (error) {
            settle(`threw ${(error as Error).name}`);
          }
        });
      const script = await element(false);
      const module = await element(true);
      const classic = await ran(() => new Worker(stored));
      const moduleWorker = await ran(() => new Worker(stored, { type: 'module' }));
      const shared = await ran(() => {
        const worker = new SharedWorker(stored);
        const relay = { onmessage: null as unknown, onerror: null as unknown };
        worker.port.onmessage = () => (relay.onmessage as () => void)?.();
        worker.onerror = () => (relay.onerror as () => void)?.();
        return relay;
      });
      const service = await navigator.serviceWorker.register(stored).then(
        () => 'registered',
        (error: Error) => `refused ${error.name}`,
      );
      return { readBack, script, module, classic, moduleWorker, shared, service, ranOnPage: (window as unknown as { __storedRan?: boolean }).__storedRan ?? false };
    }, STORED);
    // It reads back as JavaScript: what would run, were the policy to let it.
    expect(outcome.readBack).toEqual({ type: STORED_TYPE, body: STORED_JS });
    expect(outcome.script).toBe('refused');
    expect(outcome.module).toBe('refused');
    expect(outcome.ranOnPage).toBe(false);
    for (const kind of ['classic', 'moduleWorker', 'shared'] as const) expect(outcome[kind], kind).toMatch(/^(refused|threw )/);
    expect(outcome.service).toMatch(/^refused /);
    const refused = (await violations()).filter((violation) => violation.blocked.includes('/api/store/'));
    expect(new Set(refused.map((violation) => violation.directive))).toEqual(new Set(['script-src-elem', 'worker-src']));
    // Refused by the policy before any request: the rig was asked for the file once, by the fetch that read it back.
    expect(rig.requests.slice(from).filter((request) => request.path === STORED).map((request) => request.headers['sec-fetch-dest'])).toEqual(['empty']);
});

test('a page of another site that frames the site draws nothing of it', async ({ page }) => {
  await page.goto(`${OTHER}/`);
  await page.evaluate(
    (site) =>
      new Promise<void>((loaded) => {
        const frame = document.createElement('iframe');
        frame.src = `${site}/`;
        frame.onload = () => loaded();
        document.body.append(frame);
      }),
    SITE,
  );
  expect(await page.frameLocator('iframe').locator('[data-fleet-page]').count()).toBe(0);
  const framed = page.frames().find((frame) => frame !== page.mainFrame());
  expect(framed?.url().startsWith(SITE)).not.toBe(true);
});

test('the signed-in page asks nothing of any origin but its own, and runs under the site’s policy', async ({ browser, admin }) => {
  test.setTimeout(90_000);
  // Every request the browser makes, its pages' and its service worker's, and every socket it opens, as the browser
  // reports them (not as the rig saw them: a request to an origin the rig does not serve would never reach it).
  const asked: string[] = [];
  const { context, page } = await signedIn(browser, admin, {}, (context) => {
    context.on('request', (request) => void asked.push(request.url()));
    context.on('page', (opened) => opened.on('websocket', (socket) => void asked.push(socket.url())));
  });
  try {
    const violations = await watched(page);
    await page.reload();
    await expect(page.locator('[data-fleet-shell]')).toBeVisible({ timeout: 15_000 });
    // the fleet drawn at the landing (FV4's G2): the first channel's page wide, else Unchanneled
    await expect(page.locator('[data-fleet-channel-page], [data-fleet-unchanneled]').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(await violations()).toEqual([]);
    expect(asked.some((url) => url === 'wss://site.test/api/store/socket')).toBe(true);
    expect(asked.some((url) => url === `${SITE}/sw.js`)).toBe(true);
    const origins = new Set(asked.map((url) => new URL(url).origin.replace(/^wss:/, 'https:')));
    expect([...origins].filter((origin) => origin !== SITE && origin !== FRAMES)).toEqual([]);
    // Its service worker is the built one, at the one path the policy names.
    const worker = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.scriptURL);
    expect(worker).toBe(`${SITE}/sw.js`);
  } finally {
    await context.close();
  }
});

test('is installable: the manifest names Fleet, standalone, on the light ground, its icons served with no sign-in', async ({ page, rig }) => {
  await page.goto(`${SITE}/`);
  expect(await page.locator('link[rel="manifest"]').getAttribute('href')).toBe('/manifest.webmanifest');
  expect(await page.locator('link[rel="apple-touch-icon"]').getAttribute('href')).toBe('/icons/apple-touch-icon.png');
  // Asked from the page, the rig signing no assertion onto them: what Access lets through with no sign-in.
  rig.as(null);
  try {
    const { manifest, icons } = await page.evaluate(async () => {
      const manifest = (await (await fetch('/manifest.webmanifest')).json()) as { icons: Array<{ src: string; sizes: string; purpose: string }> } & Record<string, unknown>;
      const icons = await Promise.all(
        [...manifest.icons.map((icon) => icon.src), '/icons/apple-touch-icon.png'].map(async (src) => {
          const answer = await fetch(src);
          return [src, answer.status, answer.headers.get('content-type')];
        }),
      );
      return { manifest, icons };
    });
    expect(manifest).toMatchObject({ name: 'Fleet', short_name: 'Fleet', display: 'standalone', start_url: '/', theme_color: '#faf9f6', background_color: '#faf9f6' });
    expect(manifest.icons.filter((icon) => icon.purpose === 'maskable').map((icon) => icon.sizes)).toEqual(['512x512']);
    for (const [src, status, type] of icons) {
      expect(status, String(src)).toBe(200);
      expect(type, String(src)).toMatch(/^image\/(png|svg\+xml)/);
    }
  } finally {
    rig.as(ADMIN);
  }
});

test('lays out by the window: one sidebar wide, a bar at the foot narrow; at 390 pixels under a coarse pointer, 16-pixel inputs and 44-pixel tap targets', async ({ browser, admin }) => {
  test.setTimeout(90_000);
  const { context, page } = await signedIn(browser, admin, { viewport: { width: 1200, height: 800 } });
  try {
    await expect(page.locator('[data-fleet-sidebar]')).toBeVisible();
    await expect(page.locator('[data-fleet-foot]')).toHaveCount(0);
    await page.setViewportSize({ width: 899, height: 800 });
    await expect(page.locator('[data-fleet-foot]')).toBeVisible();
    await expect(page.locator('[data-fleet-sidebar]')).toHaveCount(0);
  } finally {
    await context.close();
  }
  const phone = await signedIn(browser, admin, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  try {
    const { page } = phone;
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true);
    const foot = page.locator('[data-fleet-foot] a');
    await expect(foot).toHaveText([/^Channels$/, /^Questions\d*$/, /^Tasks\d*$/, /^Messages\d*$/]); // R35's order, each with its number where it has one
    for (const box of await foot.evaluateAll((links) => links.map((a) => a.getBoundingClientRect().height))) expect(box).toBeGreaterThanOrEqual(44);
    expect(await page.getByRole('button', { name: 'Menu' }).evaluate((b) => b.getBoundingClientRect().height)).toBeGreaterThanOrEqual(44);
    // Inside a record the foot bar hides, and the bar's way back serves.
    await page.goto(`${SITE}/machines/aRefOfNoMachine0000/tasks/t-1`);
    await expect(page.locator('[data-fleet-shell]')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-fleet-foot]')).toHaveCount(0);
    await page.getByRole('navigation', { name: 'Where you are' }).getByRole('link', { name: 'Tasks' }).click();
    await expect(page).toHaveURL(`${SITE}/tasks`);
    await expect(page.locator('[data-fleet-foot]')).toBeVisible();
    // An input's text is 16 pixels by the shell's rule alone (the field itself says `text-ui`): the gate's, signed
    // out, after the sign-out's confirmation.
    // The sign-out leaves the document that drew the store for a new one at the page's start (fleet.ts): what this one
    // marks on its window is gone after it.
    await page.evaluate(() => void ((window as unknown as { drewTheStore: boolean }).drewTheStore = true));
    await page.getByRole('button', { name: 'Menu' }).click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
    await page.getByTestId('sign-out-confirm').getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByRole('heading', { name: 'Paired' })).toBeVisible();
    await expect(page).toHaveURL(`${SITE}/`);
    expect(await page.evaluate(() => (window as unknown as { drewTheStore?: boolean }).drewTheStore ?? false)).toBe(false);
    await page.getByRole('button', { name: 'Forget this pairing' }).click();
    const field = page.getByLabel('Pairing code');
    await expect(field).toBeVisible();
    expect(await field.evaluate((el) => [el.classList.contains('text-ui'), [...el.classList].some((c) => c.includes('16px'))])).toEqual([true, false]);
    expect(await field.evaluate((el) => getComputedStyle(el).fontSize)).toBe('16px');
    // The same field at the wide width, under the same coarse pointer: the shared MAWS size, without the phone override.
    await page.setViewportSize({ width: 1000, height: 844 });
    const ui = await field.evaluate((el) => getComputedStyle(el).getPropertyValue('--text-ui').trim());
    expect(ui).not.toBe('16px');
    await expect(field).toHaveCSS('font-size', ui);
  } finally {
    await phone.context.close();
  }
});
