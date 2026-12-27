// A browser paired at the admin's Mac and signed in, for the specs that start from the signed-in page (shell, push):
// e2e/sign-in.spec.ts proves the steps one by one; this takes them in one go. A context of its own, with a virtual
// authenticator, pairs with a code from the unmodified `deployment admin pair` and signs in with its passkey.
import type { Browser, BrowserContext, BrowserContextOptions, Page } from '@playwright/test';
import type { Admin } from './admin';
import { expect } from './fixtures';
import { SITE } from './rig';

export type Signed = { context: BrowserContext; page: Page };

/** `watch` is handed the context before its first page opens, to observe it from the start. */
export async function signedIn(browser: Browser, admin: Admin, options: BrowserContextOptions = {}, watch?: (context: BrowserContext) => void | Promise<void>): Promise<Signed> {
  const context = await browser.newContext(options);
  await watch?.(context);
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const pair = admin.run(['pair', '--class', 'web-cards']);
  try {
    const [, code] = await pair.line(/pairing code: (\S+)/);
    await page.goto(`${SITE}/`);
    await page.getByLabel('Pairing code').fill(code);
    await page.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Compare at your machine' })).toBeVisible();
    await pair.line(/approve\? \[y\/N\]/);
    pair.child.stdin.end('y\n');
    await pair.line(/listed: version \d+/);
    expect(await pair.exit, pair.out()).toBe(0);
  } finally {
    pair.child.kill();
  }
  await page.getByRole('button', { name: 'Sign in with your passkey' }).click({ timeout: 15_000 });
  await expect(page.locator('[data-fleet-shell]')).toBeVisible({ timeout: 15_000 });
  return { context, page };
}
