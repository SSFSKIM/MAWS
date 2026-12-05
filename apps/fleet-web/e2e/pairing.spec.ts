// Pairing, in a browser (docs/doperpowers/plans/2026-12-04-fleet-view-fv1-fleet-web.md, M3; acceptance 1): the built page
// at the site's own `https` origin, with the hub on another host behind the site's Worker, takes the code the unmodified
// `deployment admin pair` makes for that hub; makes a discoverable passkey for the site's exact host (a virtual
// authenticator) and a channel key it cannot export; posts both through the site's `/api`; shows the fingerprint the Mac
// prints; and once the Mac approves reads listed and offers the sign-in. A code for another hub, org or member is refused
// before anything is made, and a browser that holds a passkey the head lists is told to sign in with it, not paired twice.
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { base64urlEncode, encodePairingCode, type SignedOrgState } from 'org-protocol';
import { ADMIN } from './admin';
import { expect, test } from './fixtures';
import { SITE, type Rig } from './rig';

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let cdp: CDPSession;
let authenticatorId: string;

type Me = { org: { id: string }; member: { id: string } };
const read = async <T>(rig: Rig, path: string): Promise<T> => (await rig.hub.fetchAs(ADMIN, path)).json() as Promise<T>;
const head = async (rig: Rig) => (await read<{ head: SignedOrgState }>(rig, '/api/org/state')).head;
const pending = async (rig: Rig) => (await read<{ pending: unknown[] }>(rig, '/api/devices/pending')).pending;
const credentials = async () => ((await cdp.send('WebAuthn.getCredentials', { authenticatorId })) as { credentials: Array<{ credentialId: string; isResidentCredential: boolean; rpId: string; privateKey: string }> }).credentials;

/** A code as a Mac would make one, for `patch`'s hub, org or member; its secret is never used, since each is refused first. */
async function codeFor(rig: Rig, patch: { hub?: string; org?: string; member?: string } = {}): Promise<string> {
  const me = await read<Me>(rig, '/api/me');
  const { root } = (await head(rig)).state;
  return encodePairingCode({ hub: patch.hub ?? rig.hub.url, org: patch.org ?? me.org.id, member: patch.member ?? me.member.id, roots: root.keys, recoveryPub: root.recoveryPub, k: base64urlEncode(new Uint8Array(16)) });
}

/** The browser's record as IndexedDB holds it: the channel key's kind, never its bytes (it cannot export them). */
const stored = (rig: Rig) =>
  read<Me>(rig, '/api/me').then((me) =>
    page.evaluate(async (org) => {
      // Opened only where the page made it: an open of a database that is not there would make an empty one.
      if (!(await indexedDB.databases()).some((d) => d.name === 'fleet')) return null;
      const open = indexedDB.open('fleet');
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      if (!db.objectStoreNames.contains('device')) return null;
      const record = await new Promise<{ deviceId: string; channelPub: string; channelKey: CryptoKey; passkey: { credentialId: string; publicKey: string; rpId: string }; state: unknown } | undefined>((resolve, reject) => {
        const request = db.transaction('device').objectStore('device').get(org);
        request.onsuccess = () => resolve(request.result as never);
        request.onerror = () => reject(request.error);
      });
      db.close();
      if (record === undefined) return null;
      const exported = await crypto.subtle.exportKey('pkcs8', record.channelKey).then(
        () => 'exported',
        (e: unknown) => (e as Error).name,
      );
      return { deviceId: record.deviceId, channelPub: record.channelPub, passkey: record.passkey, state: record.state, extractable: record.channelKey.extractable, exported };
    }, me.org.id),
  );

async function fillCode(code: string) {
  await page.getByLabel('Pairing code').fill(code);
  await page.getByRole('button', { name: 'Pair', exact: true }).click();
}

test.beforeAll(async ({ browser, admin }) => {
  void admin; // the org rooted
  context = await browser.newContext();
  page = await context.newPage();
  cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  ({ authenticatorId } = (await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  })) as { authenticatorId: string });
});

test.afterAll(async () => {
  await context?.close();
});

test('a code for another hub, another org or another member is refused before anything is made', async ({ rig }) => {
  await page.goto(`${SITE}/`);
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
  const me = await read<Me>(rig, '/api/me');
  for (const [patch, words] of [
    [{ hub: 'https://elsewhere.test' }, `That code is for the hub at https://elsewhere.test, not the one this site is backed by (${rig.hub.url}).`],
    [{ org: 'org-elsewhere' }, 'That code pairs a device of another org'],
    [{ member: me.member.id.replace(/^./, (c) => (c === '0' ? '1' : '0')) }, 'That code pairs a device of another member'],
  ] as const) {
    await fillCode(await codeFor(rig, patch));
    await expect(page.getByRole('alert')).toContainText(words);
  }
  expect(await credentials()).toEqual([]);
  expect(await pending(rig)).toEqual([]);
  expect(await stored(rig)).toBeNull();
});

test('pairs with the code the unmodified `deployment admin pair` makes, both screens showing one fingerprint, and reads listed once the Mac approves', async ({ rig, admin }) => {
  test.setTimeout(120_000);
  const from = rig.requests.length;
  const pair = admin.run(['pair', '--class', 'web-cards']);
  try {
    const [, code] = await pair.line(/pairing code: (\S+)/);
    await page.goto(`${SITE}/`);
    await fillCode(code);
    await expect(page.getByRole('heading', { name: 'Compare at your Mac' })).toBeVisible();
    const shown = (await page.getByTestId('fingerprint').textContent())!;
    expect(shown).toMatch(/^[a-z2-7]{5}-[a-z2-7]{5}$/);
    const [, macPrint] = await pair.line(/pending: \S+ web-cards webcrypto rpId site\.test fingerprint (\S+)/);
    await pair.line(/approve\? \[y\/N\]/);
    expect(macPrint).toBe(shown);
    // Still waiting: nothing is listed until the owner says yes at the Mac.
    await expect(page.getByRole('status')).toContainText('Waiting for the Mac’s approval');
    pair.child.stdin.end('y\n');
    await pair.line(/listed: version \d+/);
    expect(await pair.exit, pair.out()).toBe(0);
  } finally {
    pair.child.kill();
  }
  await expect(page.getByRole('heading', { name: 'Paired' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('button', { name: 'Sign in with your passkey' })).toBeVisible();

  const record = (await stored(rig))!;
  expect(record).toMatchObject({ state: { kind: 'listed' }, extractable: false, exported: 'InvalidAccessError' });
  // The head lists the entry as this browser posted it: its own channel key and its own passkey, for the site's host.
  const me = await read<Me>(rig, '/api/me');
  const entry = (await head(rig)).state.members.find((m) => m.id === me.member.id)!.devices.find((d) => d.id === record.deviceId)!;
  expect(entry).toMatchObject({ class: 'web-cards', keyStorage: 'webcrypto', channelPub: record.channelPub, passkey: record.passkey });
  expect(entry.passkey!.rpId).toBe('site.test');
  // A resident credential of the virtual authenticator, for the site's exact host, whose point is the listed one.
  const credential = (await credentials()).find((c) => base64urlEncode(Buffer.from(c.credentialId, 'base64')) === entry.passkey!.credentialId)!;
  expect(credential).toMatchObject({ isResidentCredential: true, rpId: 'site.test' });
  const privateKey = await crypto.subtle.importKey('pkcs8', Buffer.from(credential.privateKey, 'base64'), { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const { x, y } = await crypto.subtle.exportKey('jwk', privateKey);
  expect(base64urlEncode(Uint8Array.from([4, ...Buffer.from(x!, 'base64url'), ...Buffer.from(y!, 'base64url')]))).toBe(entry.passkey!.publicKey);
  // Every request the page made went to the site's own origin: the hub on its other host was reached through the site.
  expect(new Set(rig.requests.slice(from).map((r) => r.host))).toEqual(new Set(['site.test']));
  expect(rig.requests.slice(from).some((r) => r.method === 'POST' && r.path === '/api/devices/pending')).toBe(true);
  // Read again at the next start: still listed, and no second pairing is offered.
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Paired' })).toBeVisible();
  await expect(page.getByLabel('Pairing code')).toHaveCount(0);
});

test('after Forget, the passkey this browser holds is one the head lists: it is told to sign in with it, and nothing is posted', async ({ rig }) => {
  await page.goto(`${SITE}/`);
  await page.getByRole('button', { name: 'Forget this pairing' }).click();
  await expect(page.getByRole('heading', { name: 'Pair this browser' })).toBeVisible();
  const before = (await credentials()).length;
  const entries = (await pending(rig)).length;
  await fillCode(await codeFor(rig));
  await expect(page.getByRole('alert')).toHaveText('This browser already holds a passkey listed for you here. Sign in with it instead.');
  expect((await credentials()).length).toBe(before);
  expect((await pending(rig)).length).toBe(entries);
  expect(await stored(rig)).toBeNull();
});
