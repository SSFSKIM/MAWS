// Signing in, in a browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M4; acceptance 3, 10's page
// half and 11): the built page at the site's own `https` origin, paired at the admin's Mac, signs in by one gesture of a
// virtual authenticator through the site's Worker and holds the hub's `__Host-` cookie for the site's host; signs in
// again with its passkey, with no Mac, once its storage was emptied whole; ends at its next start a session whose record
// it lost; says a session it could not end is still alive at the hub; shows another Access identity's session as what
// it is and reads the store again once the first is back; and, removed at a Mac, is told so by its feed's `4403`, which
// crosses the site's Worker and the rig's bridge, and is refused a sign-in with that passkey.
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { ADMIN, type Admin } from './admin';
import { expect, test } from './fixtures';
import { SITE, type Rig } from './rig';

test.describe.configure({ mode: 'serial' });

/** A second member of the org, whom Access signs in as in the other-identity test. */
const OTHER = 'second@example.com';

let context: BrowserContext;
let page: Page;
let cdp: CDPSession;
/** Every close code a socket of the page's was told, in order, across its documents. */
const closes: number[] = [];

type Me = { org: { id: string } };
const orgOf = async (rig: Rig) => ((await (await rig.hub.fetchAs(ADMIN, '/api/me')).json()) as Me).org.id;

/** The browser's sign-in record as IndexedDB holds it (`session`, by org), or null. */
const sessionRecord = (org: string) =>
  page.evaluate(async (org) => {
    if (!(await indexedDB.databases()).some((d) => d.name === 'fleet')) return null;
    const open = indexedDB.open('fleet');
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      if (!db.objectStoreNames.contains('session')) return null;
      const request = db.transaction('session').objectStore('session').get(org);
      const record = await new Promise<{ confirmed: boolean; device?: string; key: { privateKey: CryptoKey } } | undefined>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result as never);
        request.onerror = () => reject(request.error);
      });
      return record === undefined ? null : { confirmed: record.confirmed, device: record.device ?? null, extractable: record.key.privateKey.extractable };
    } finally {
      db.close();
    }
  }, org);

/** Deletes the page's database, as a browser's storage of the site is deleted; its open connection lets go of it. */
const deleteDatabase = () =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const request = indexedDB.deleteDatabase('fleet');
        request.onsuccess = () => resolve();
        request.onerror = () => reject(request.error);
      }),
  );

/** What a request of the page's origin, with the cookie `cookie` in place of its own, is answered. */
async function readWith(cookie: string): Promise<number> {
  const held = await context.cookies(SITE);
  await context.addCookies([{ name: '__Host-store-session', value: cookie, url: `${SITE}/`, secure: true, httpOnly: true, sameSite: 'Strict' }]);
  const status = await page.evaluate(async () => (await fetch('/api/store/machines')).status);
  await context.clearCookies();
  if (held.length > 0) await context.addCookies(held);
  return status;
}

const storeCalls = (rig: Rig, from: number) => rig.requests.slice(from).filter((r) => r.path.startsWith('/api/store/')).map((r) => `${r.method} ${r.path}`);

async function pairAtTheMac(admin: Admin) {
  const pair = admin.run(['pair', '--class', 'web-cards']);
  try {
    const [, code] = await pair.line(/pairing code: (\S+)/);
    await page.goto(`${SITE}/`);
    await page.getByLabel('Pairing code').fill(code);
    await page.getByRole('button', { name: 'Pair', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Compare at your Mac' })).toBeVisible();
    await pair.line(/approve\? \[y\/N\]/);
    pair.child.stdin.end('y\n');
    await pair.line(/listed: version \d+/);
    expect(await pair.exit, pair.out()).toBe(0);
  } finally {
    pair.child.kill();
  }
  await expect(page.getByRole('heading', { name: 'Paired' })).toBeVisible({ timeout: 15_000 });
}

/** The signed-in page: the shell, its place Tasks. */
const signedIn = () => expect(page.locator('[data-fleet-shell]')).toBeVisible({ timeout: 15_000 });

test.beforeAll(async ({ browser, admin }) => {
  // Access's other identity is a member of the org; the command has no verb that adds one.
  await admin.accept((s) => void s.members.push({ id: 'f'.repeat(32), email: OTHER, role: 'member', devices: [] }));
  context = await browser.newContext();
  // Every close code a socket of the page's is told, kept here across the page's documents (a page that drew the store
  // leaves its signed-in state by a new one): the feed's `4403` is read from here.
  await context.exposeBinding('__closed', (_source, code: number) => void closes.push(code));
  await context.addInitScript(() => {
    const Native = WebSocket;
    const told = (window as unknown as { __closed: (code: number) => void }).__closed;
    window.WebSocket = class extends Native {
      constructor(...args: ConstructorParameters<typeof WebSocket>) {
        super(...args);
        this.addEventListener('close', (event) => void told(event.code));
      }
    };
  });
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
});

test.afterAll(async ({ rig }) => {
  rig.as(ADMIN);
  rig.answer(null);
  await context?.close();
});

test('signs in by one gesture through the site’s Worker, holds the hub’s cookie for the site’s host, and then reads the machines', async ({ rig, admin }) => {
  test.setTimeout(120_000);
  await pairAtTheMac(admin);
  const from = rig.requests.length;
  await page.getByRole('button', { name: 'Sign in with your passkey' }).click();
  await signedIn();
  // the fleet draws at the landing (FV4's G2): the first channel's page, or Unchanneled where the copy holds none; the
  // machines are read meanwhile
  await expect(page.locator('[data-fleet-channel-page], [data-fleet-unchanneled]').first()).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => storeCalls(rig, from)).toEqual(expect.arrayContaining(['POST /api/store/session/challenge', 'POST /api/store/session', 'GET /api/store/machines']));
  expect(new Set(rig.requests.slice(from).map((r) => r.host))).toEqual(new Set(['site.test']));
  const cookies = await context.cookies(SITE);
  expect(cookies).toEqual([expect.objectContaining({ name: '__Host-store-session', domain: 'site.test', path: '/', secure: true, httpOnly: true, sameSite: 'Strict' })]);
  expect(await sessionRecord(await orgOf(rig))).toMatchObject({ confirmed: true, extractable: false });
  // Read again at the next start: still signed in, with no gesture.
  await page.reload();
  await signedIn();
});

test('signs a browser whose storage was emptied whole in again with its passkey, with no Mac, as the same device', async ({ rig }) => {
  const org = await orgOf(rig);
  const device = (await sessionRecord(org))!.device;
  expect(device).toEqual(expect.any(String));
  await context.clearCookies();
  await deleteDatabase();
  // the page may meet the lost cookie first (a read of the copy or of the icon's count) and leave for its start itself,
  // which aborts this reload: either way the next document is the page's start
  await page.reload().catch(() => page.waitForLoadState('load'));
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Paired already? Sign in with your passkey' }).click();
  await signedIn();
  expect(await sessionRecord(org)).toMatchObject({ confirmed: true, device });
});

test('ends at its next start a session whose record it lost, before the sign-in shows, and says one it could not end is still alive', async ({ rig }) => {
  const [{ value: cookie }] = await context.cookies(SITE);
  await deleteDatabase();
  // The hub out of reach for the ending: the page says the browser is still signed in, never the plain sign-in.
  rig.answer((r) => (r.method === 'DELETE' && r.path === '/api/store/session' ? { status: 502, body: 'unreachable' } : null));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'This browser may still be signed in' })).toBeVisible();
  await expect(page.getByLabel('Pairing code')).toHaveCount(0);
  expect(await readWith(cookie)).toBe(200);
  rig.answer(null);
  const from = rig.requests.length;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
  expect(storeCalls(rig, from)).toEqual(['DELETE /api/store/session']);
  expect(await readWith(cookie)).toBe(401);
});

test('shows a session of another Access identity as what it is, ends nothing, and reads the store again once the first is back', async ({ rig }) => {
  await page.getByRole('button', { name: 'Paired already? Sign in with your passkey' }).click();
  await signedIn();
  const from = rig.requests.length;
  rig.as(OTHER);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Signed in as another account' })).toBeVisible();
  await expect(page.getByText(`You are signed in to Access as ${OTHER}. This browser is still signed in to Fleet as a different account. Only that account can sign it out.`)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sign out of Access' })).toHaveAttribute('href', '/cdn-cgi/access/logout');
  await expect(page.getByLabel('Pairing code')).toHaveCount(0);
  await expect(page.locator('[data-fleet-shell]')).toHaveCount(0);
  expect(storeCalls(rig, from).filter((call) => call.startsWith('DELETE'))).toEqual([]);
  rig.as(ADMIN);
  await page.getByRole('button', { name: 'Try again' }).click();
  await signedIn();
});

test('removed at a Mac, is signed out by its feed’s 4403 through the site’s Worker, and refused a sign-in with that passkey', async ({ rig, admin }) => {
  test.setTimeout(90_000);
  const device = (await sessionRecord(await orgOf(rig)))!.device!;
  await expect.poll(() => rig.requests.some((r) => r.path === '/api/store/socket')).toBe(true);
  const closesBefore = closes.length;
  // After `--`: a device id is random base64url, and one starting with '-' would otherwise read as an option.
  const removed = admin.run(['remove-device', '--yes', '--', device]);
  await removed.line(/revoked: version \d+/);
  expect(await removed.exit, removed.out()).toBe(0);
  const from = rig.requests.length;
  // Told by the feed alone: the page asks the store nothing of its own for two minutes. It leaves the document that drew
  // the store, and the next one's start reads the session once, which has ended.
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible({ timeout: 30_000 });
  expect(closes.slice(closesBefore)).toContain(4403);
  expect(storeCalls(rig, from)).toEqual(['GET /api/store/session']);
  await page.getByRole('button', { name: 'Paired already? Sign in with your passkey' }).click();
  await expect(page.getByTestId('sign-in-refusal')).toHaveText('This browser’s passkey is not listed in the org. Pair this browser at a Mac.');
});
