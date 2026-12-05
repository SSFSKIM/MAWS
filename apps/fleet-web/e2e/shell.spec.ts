// What the site's origin runs, in a browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M2;
// acceptance 7; the composite's V6): the built page loads and runs under the site's policy, and nothing else does: an
// inline script, a JavaScript file read back under /api/store/ as a script, a worker or a service worker (refused by
// the policy before it is fetched), or the site in another site's frame. M5 adds the signed-in page's half.
import type { Page } from '@playwright/test';
import { siteHeaders } from '../worker/policy';
import { expect, test } from './fixtures';
import { FRAMES, OTHER, SITE } from './rig';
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
  await expect(page.locator('[data-fleet-shell]')).toBeVisible();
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
  expect(await page.frameLocator('iframe').locator('[data-fleet-shell]').count()).toBe(0);
  const framed = page.frames().find((frame) => frame !== page.mainFrame());
  expect(framed?.url().startsWith(SITE)).not.toBe(true);
});
