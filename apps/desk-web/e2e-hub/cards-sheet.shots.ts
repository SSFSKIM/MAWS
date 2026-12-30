// The question sheet on the phone's cards screen, photographed for the owner's look (the question sheet's C6.3,
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M6; its look kit is
// docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-look.md). It asserts nothing: each scene drives the page to a
// state on M5's harness (test/local/endpoint.ts: the hub's local runner, the real endpoint, the machine's real sheet
// service over a scratch sminos home with the stand-in door) and writes one picture of it, as the desk's words rig
// (e2e/words-shots.rig.ts) does. Every record and every word in it is invented.
//
// On demand only. This file is not a *.spec.ts, so playwright.hub.config.ts (Playwright's default testMatch) never
// collects it and e2e:desk-web-hub runs what it ran before; its own config, playwright.sheet-shots.config.ts, is the
// whole selection: Playwright's WebKit (the phone's engine) and Chromium, each at a phone's viewport (390 x 844, touch,
// no hover), light theme. From a checkout with its dependencies installed and its apps built:
//
//   SHOTS_OUT=<a new directory> pnpm --filter desk-web exec playwright test -c playwright.sheet-shots.config.ts
//
// The pictures are <SHOTS_OUT>/<browser>-<nn>-<scene>.png; <SHOTS_OUT>/_shots-<browser>.json lists each scene's title,
// whether it was reached and why not, and the commit. A scene that cannot reach its state is recorded as not reached
// (its picture as it stood is _miss-<browser>-<nn>-<scene>.png) and the run goes on.
//
// The passkey: WebKit under Playwright has no virtual authenticator, so the page is given a software one in both
// browsers (`softwarePasskey`, below): `navigator.credentials` answers `create` with a P-256 key it keeps in the page's
// storage and `get` with an assertion over the challenge, signed as a platform authenticator signs one. The endpoint
// verifies those assertions as it verifies a phone's. The phone's own passkey sheet is not drawn by the page, and is
// among what the real-phone session looks at.
//
// The device's keys: Playwright's WebKit cannot store a CryptoKey in IndexedDB ("The object can not be cloned"; Safari
// wraps a stored key with a key of the system's keychain, which that build lacks), and the device record holds its
// channel key. So a record whose put is refused so is stored with each key replaced by a marker, the key kept in the
// document's memory, and read back whole (`cryptoKeysInMemory`); Chromium stores the record as it is. A key kept in
// memory does not outlive its document, so once paired the rig moves between screens as the app does, by its own
// routes (`go`), and never loads a page again.
//
// The harness is MAWS's own TypeScript, loaded through Vite's module runner as cards-sheet.spec.ts loads it.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { runnerImport } from 'vite';
import { dashboardQuestion, MOCKUPS, settingsQuestion } from '../../../test/support/sheet-html';
import { fixtureSession, seedRecord, SHEET_FIXTURES } from '../../../test/support/sheet-records';
import type { World } from '../test/local/endpoint';

const OUT = process.env.SHOTS_OUT ?? '';
test.skip(!OUT, 'SHOTS_OUT names the folder the pictures go to');

const ROOT = resolve(import.meta.dirname, '../../..');
const PROJECT = 'proj-m8'; // the harness's sminos project (test/endpoint/sub-harness.ts)

// The sessions, engine session ids (a record's directory is one; a terminal session's listing id too)
const S = {
  release: '5eed0000-0000-4000-8000-0000000000e1',
  docs: '5eed0000-0000-4000-8000-0000000000e2',
  settings: '5eed0000-0000-4000-8000-0000000000e3',
  auth: '5eed0000-0000-4000-8000-0000000000e4',
  onboarding: '5eed0000-0000-4000-8000-0000000000e5',
  logs: '5eed0000-0000-4000-8000-0000000000e6',
  archive: '5eed0000-0000-4000-8000-0000000000e7',
  index: '5eed0000-0000-4000-8000-0000000000e8',
  newer: '5eed0000-0000-4000-8000-0000000000e9',
  pricing: '5eed0000-0000-4000-8000-0000000000ea',
  html: '5eed0000-0000-4000-8000-0000000000eb', // the question sheet's C9: options whose previews are HTML mockups
  nowhere: '5eed0000-0000-4000-8000-0000000000ff',
} as const;

let harness: typeof import('../test/local/endpoint');

async function load(): Promise<typeof import('../test/local/endpoint')> {
  harness ??= (
    await runnerImport<typeof import('../test/local/endpoint')>(resolve(import.meta.dirname, '../test/local/endpoint.ts'), {
      configFile: false,
      logLevel: 'error',
      resolve: { alias: { '@shared': resolve(ROOT, 'src/shared'), '@artifacts': resolve(ROOT, 'src/artifacts') } },
    })
  ).module;
  return harness;
}

// ---- Records under the machine's sminos home ----------------------------------------------------------------------------

type Option = { label: string; description?: string; recommended?: boolean; preview?: string };
type Question = { id: string; revision: number; question: string; header?: string; context?: string; options: Option[]; multiSelect: boolean; references: unknown[]; asker: string; askedAt: string; callId: string };

const question = (n: number, header: string, text: string, options: Option[], rest: Partial<Question> = {}): Question => ({
  id: `q${n}`,
  revision: 1,
  asker: 'main',
  askedAt: `2026-11-30T09:${String(n).padStart(2, '0')}:00.000Z`,
  callId: `toolu_01Shot${String(n).padStart(4, '0')}`,
  header,
  question: text,
  options,
  multiSelect: false,
  references: [],
  ...rest,
});

const REFERENCES = 'references'; // the pin's fixture whose captured files a record keeps
const recordOf = (home: string, session: string) => join(home, 'sheet', session);

/** A record whose open questions are these, built on the pin's `references` (its captured files kept, its inbox empty). */
function questionRecord(home: string, session: string, questions: Question[]): void {
  const record = recordOf(home, session);
  mkdirSync(join(home, 'sheet'), { recursive: true });
  cpSync(join(SHEET_FIXTURES, REFERENCES, 'before', 'sheet', fixtureSession(REFERENCES)), record, { recursive: true });
  writeFileSync(join(record, 'inbox.jsonl'), '');
  const state = JSON.parse(readFileSync(join(record, 'state.json'), 'utf8')) as Record<string, unknown>;
  writeFileSync(join(record, 'state.json'), JSON.stringify({ ...state, session, questions, closed: {}, nextId: questions.length + 1, inbox: { offset: 0, skipped: 0 }, verdicts: {}, pending: [] }));
}

/** sminos's member frame for a terminal session of the machine's owners, `state` its word. */
function terminal(world: World, session: string, title: string, state = 'idle'): void {
  world.sminos.s.send({ t: 'member', session, alias: title.replace(/\W+/g, '-').toLowerCase(), project: PROJECT, lane: 'A', state, title, cwd: '/work/shelf', launch: `L-${session.slice(-2)}`, owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });
}

/** Every record of the rig, and its sessions' member frames. */
function stage(world: World): void {
  const home = world.sheet.home;
  questionRecord(home, S.release, [
    question(1, 'Release', 'Ship 2.4 today, or wait for the flaky upload test to be fixed?', [
      { label: 'Ship today', description: 'The flake is in the test, not the upload path.', recommended: true },
      { label: 'Wait for the fix', description: 'About a day.' },
    ]),
    question(2, 'Changelog', 'How should the release notes group the changes?', [{ label: 'By area' }, { label: 'One flat list' }, { label: 'By contributor' }]),
    question(3, 'Rollout', 'Which customers get the release first?', [], { context: 'The staged rollout can start with any group; the default is everyone at once.' }),
  ]);
  terminal(world, S.release, 'Release 2.4');
  questionRecord(home, S.docs, [question(1, 'Docs', 'Remove the pages for the retired export API?', [{ label: 'Remove them', recommended: true }, { label: 'Keep them, marked retired' }])]);
  terminal(world, S.docs, 'Docs cleanup', 'stopped');
  questionRecord(home, S.settings, [
    question(1, 'Layout', 'Which layout should the settings page use?', [
      { label: 'Two columns', recommended: true, preview: '```\n┌──────────┬───────────────┐\n│ Account  │ Name          │\n│ Billing  │ Email         │\n│ Security │ Time zone     │\n└──────────┴───────────────┘\n```\nSections on the left, the chosen section on the right.' },
      { label: 'Tabs', preview: '```\n[ Account | Billing | Security ]\n Name\n Email\n Time zone\n```\nOne section at a time, chosen from a row of tabs.' },
      { label: 'One long page', preview: 'Every section on one page, one after another, with a heading each.' },
    ]),
  ]);
  terminal(world, S.settings, 'Settings page');
  seedRecord(home, REFERENCES, 'before', S.auth); // the pin's references: lines of a source file, a whole file, an image
  terminal(world, S.auth, 'Session check');
  seedRecord(home, 'long-text', 'after', S.onboarding); // the pin's long answer, accepted and not yet delivered
  terminal(world, S.onboarding, 'Onboarding email');
  // A question whose context alone is larger than one page of the phone's cut (512 kB), beside one that is not
  const long = `${'The log line format, as each service writes it today, quoted whole for comparison.\n'.repeat(7600)}`;
  questionRecord(home, S.logs, [
    question(1, 'Retention', 'How long should the request logs be kept?', [{ label: '30 days', recommended: true }, { label: '90 days' }]),
    question(2, 'Format', 'Which of these log formats should every service adopt?', [{ label: 'The first' }, { label: 'The second' }], { context: long }),
  ]);
  terminal(world, S.logs, 'Log retention');
  // A captured reference past what one channel message carries (4 MiB)
  const big = `${'x'.repeat(4095)}\n`.repeat(1300);
  const sha = createHash('sha256').update(big).digest('hex');
  questionRecord(home, S.archive, [
    question(1, 'Archive', 'Is this export the one to archive?', [{ label: 'Yes', recommended: true }, { label: 'No' }], {
      references: [{ kind: 'text', path: 'exports/full.log', abs: '/Users/me/work/shelf/exports/full.log', sha256: sha, bytes: big.length, size: big.length, mtimeMs: 1764493200000, startLine: 1, numLines: 1300, totalLines: 1300 }],
    }),
  ]);
  writeFileSync(join(recordOf(home, S.archive), 'refs', sha), big);
  terminal(world, S.archive, 'Archive export');
  questionRecord(home, S.index, [question(1, 'Index', 'Rebuild the search index tonight?', [{ label: 'Tonight', recommended: true }, { label: 'At the weekend' }])]);
  terminal(world, S.index, 'Search index');
  // A record written by a newer sminos: version 1 still (the set's versions add fields), with a kind of closing this
  // build does not read. Its state names its keeper, so the endpoint sends that it cannot be read
  questionRecord(home, S.newer, [question(1, 'Cache', 'Clear the build cache?', [{ label: 'Yes' }, { label: 'No' }])]);
  const newer = join(recordOf(home, S.newer), 'state.json');
  const state = JSON.parse(readFileSync(newer, 'utf8')) as { closed: Record<string, unknown> };
  writeFileSync(newer, JSON.stringify({ ...state, closed: { ...state.closed, q9: { how: 'expired', at: '2026-12-01T09:00:00.000Z', revision: 1, asker: 'main' } } }));
  terminal(world, S.newer, 'Build cache');
  questionRecord(home, S.pricing, [question(1, 'Pricing', 'Which plan names should the pricing page show?', [{ label: 'Starter, Team, Business', recommended: true }, { label: 'Free, Pro, Enterprise' }])]);
  terminal(world, S.pricing, 'Pricing page');
  // The question sheet's C9 (§I7, picture 8): the settings and usage questions, their previews HTML mockups as an agent marks them
  questionRecord(home, S.html, [settingsQuestion(1), dashboardQuestion(2)] as unknown as Question[]);
  terminal(world, S.html, 'Settings mockups');
  // The release session also waits on a permission, so its cards hold a request card above the sheet
  world.sminos.restate([{ request: 'toolu_01ShotPermission', session: S.release, tool: 'Bash', input: { command: 'pnpm test --filter upload' } }]);
}

// ---- The browser -----------------------------------------------------------------------------------------------------

/**
 * A software passkey for the page, run before the page's own scripts: a platform authenticator that verifies the user
 * without a prompt. `create` makes a P-256 key and keeps it in the page's storage; `get` signs `authenticatorData ||
 * SHA-256(clientDataJSON)` with it (DER, as WebAuthn's ES256 signatures are), its counter one higher each time.
 */
function softwarePasskey(): void {
  const KEY = 'shots.passkey';
  type Held = { id: string; jwk: JsonWebKey; counter: number };
  const P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
  const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const fromB64u = (text: string) => Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const bytesOf = (source: BufferSource) => (source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, source.byteLength));
  const utf8 = (text: string) => new TextEncoder().encode(text);
  const der = (raw: Uint8Array) => {
    const integer = (half: Uint8Array) => {
      let start = 0;
      while (start < half.length - 1 && half[start] === 0) start++;
      const value = (half[start]! & 0x80) !== 0 ? [0, ...half.slice(start)] : [...half.slice(start)];
      return [0x02, value.length, ...value];
    };
    const body = [...integer(raw.slice(0, 32)), ...integer(raw.slice(32))];
    return Uint8Array.of(0x30, body.length, ...body);
  };
  const scope = window as unknown as Record<string, unknown>;
  if (typeof scope.PublicKeyCredential !== 'function') Object.defineProperty(window, 'PublicKeyCredential', { value: function PublicKeyCredential() {}, configurable: true, writable: true });
  const proto = (scope.PublicKeyCredential as { prototype: object }).prototype;
  const credential = (fields: Record<string, unknown>) => Object.create(proto, Object.fromEntries(Object.entries(fields).map(([name, value]) => [name, { value, enumerable: true }]))) as Credential;
  const create = async (options?: CredentialCreationOptions) => {
    const pair = (await crypto.subtle.generateKey(P256, true, ['sign', 'verify'])) as CryptoKeyPair;
    const spki = await crypto.subtle.exportKey('spki', pair.publicKey);
    const id = crypto.getRandomValues(new Uint8Array(16));
    const held: Held = { id: b64u(id), jwk: await crypto.subtle.exportKey('jwk', pair.privateKey), counter: 0 };
    localStorage.setItem(KEY, JSON.stringify(held));
    const challenge = options?.publicKey?.challenge;
    const client = utf8(JSON.stringify({ type: 'webauthn.create', challenge: challenge === undefined ? '' : b64u(bytesOf(challenge)), origin: location.origin, crossOrigin: false }));
    const response = { clientDataJSON: client.buffer, attestationObject: new ArrayBuffer(0), getPublicKey: () => spki, getPublicKeyAlgorithm: () => -7, getTransports: () => ['internal'], getAuthenticatorData: () => new ArrayBuffer(0) };
    return credential({ id: held.id, rawId: id.buffer, type: 'public-key', authenticatorAttachment: 'platform', response, getClientExtensionResults: () => ({}) });
  };
  const get = async (options?: CredentialRequestOptions) => {
    const stored = localStorage.getItem(KEY);
    if (stored === null || options?.publicKey === undefined) throw new DOMException('No passkey is held here.', 'NotAllowedError');
    const held = JSON.parse(stored) as Held;
    held.counter += 1;
    localStorage.setItem(KEY, JSON.stringify(held));
    const key = await crypto.subtle.importKey('jwk', held.jwk, P256, false, ['sign']);
    const authData = new Uint8Array(37);
    authData.set(new Uint8Array(await crypto.subtle.digest('SHA-256', utf8(options.publicKey.rpId ?? location.hostname))));
    authData[32] = 0x05; // the user present and verified
    new DataView(authData.buffer).setUint32(33, held.counter);
    const client = utf8(JSON.stringify({ type: 'webauthn.get', challenge: b64u(bytesOf(options.publicKey.challenge)), origin: location.origin, crossOrigin: false }));
    const signed = new Uint8Array(37 + 32);
    signed.set(authData);
    signed.set(new Uint8Array(await crypto.subtle.digest('SHA-256', client)), 37);
    const signature = der(new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, signed)));
    const response = { authenticatorData: authData.buffer, clientDataJSON: client.buffer, signature: signature.buffer, userHandle: null };
    return credential({ id: held.id, rawId: fromB64u(held.id).buffer, type: 'public-key', authenticatorAttachment: 'platform', response, getClientExtensionResults: () => ({}) });
  };
  // Defined on the container's prototype and on the container itself: an engine whose own methods win over a plain
  // assignment (WebKit kept its own `create` past one) takes these too
  const methods = { create: { value: create, configurable: true, writable: true }, get: { value: get, configurable: true, writable: true } };
  if (typeof CredentialsContainer === 'function') Object.defineProperties(CredentialsContainer.prototype, methods);
  if (navigator.credentials === undefined) Object.defineProperty(navigator, 'credentials', { value: Object.defineProperties({}, methods), configurable: true });
  else Object.defineProperties(navigator.credentials, methods);
}

/**
 * For an engine that cannot clone a CryptoKey into IndexedDB: a put the engine refuses so is made again with each key
 * replaced by a marker, the key held in this document's memory; a request's result gives the keys back in their place.
 */
function cryptoKeysInMemory(): void {
  const keys = new Map<string, CryptoKey>();
  const plain = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
  const marker = (value: unknown): string | null => (plain(value) && typeof value.__shotsKey === 'string' ? value.__shotsKey : null);
  const holds = (value: unknown): boolean => marker(value) !== null || (Array.isArray(value) ? value.some(holds) : plain(value) && Object.values(value).some(holds));
  const swap = (value: unknown, out: boolean): unknown => {
    if (out && value instanceof CryptoKey) {
      const id = crypto.randomUUID();
      keys.set(id, value);
      return { __shotsKey: id };
    }
    const id = marker(value);
    if (!out && id !== null) return keys.get(id) ?? value;
    if (Array.isArray(value)) return value.map((item) => swap(item, out));
    if (plain(value)) return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, swap(item, out)]));
    return value;
  };
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
    try {
      return put.call(this, value, key);
    } catch (error) {
      if (!(error instanceof DOMException) || error.name !== 'DataCloneError') throw error;
      return put.call(this, swap(value, true), key);
    }
  };
  const result = Object.getOwnPropertyDescriptor(IDBRequest.prototype, 'result')!;
  Object.defineProperty(IDBRequest.prototype, 'result', {
    ...result,
    get(this: IDBRequest) {
      const value: unknown = result.get!.call(this);
      return holds(value) ? swap(value, false) : value;
    },
  });
}

/** Pairs the browser as M3 pairs it: the code pasted in the Device panel (the phone's menu holds it), approved on the Mac. */
async function pair(page: Page, world: World): Promise<void> {
  const pairing = await world.pairing();
  await page.getByTestId('menu').click();
  await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'Device', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Device' });
  await panel.getByLabel('Pairing code').fill(pairing.code);
  await panel.getByRole('button', { name: 'Pair this device' }).click();
  await expect(panel.getByTestId('device-state')).toContainText(/waiting for approval/i, { timeout: 20_000 });
  await pairing.approve();
  await expect(panel.getByTestId('device-state')).toHaveText(/Listed, version \d+/, { timeout: 20_000 });
  await page.keyboard.press('Escape');
}

/** To `path` by the app's own routes, as a tap on its links goes (the app follows the history's `popstate`). */
async function go(page: Page, path: string): Promise<void> {
  await page.evaluate((to) => {
    history.pushState(null, '', to);
    dispatchEvent(new PopStateEvent('popstate'));
  }, path);
}

async function openCards(page: Page, world: World, session: string): Promise<void> {
  await go(page, `/cards/${encodeURIComponent(world.ref)}/${encodeURIComponent(session)}`);
  await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 30_000 });
}

const sheetOf = (page: Page) => page.getByTestId('channel-sheet');
const card = (page: Page, id: string) => sheetOf(page).locator(`[data-sheet-question="${id}"]`);
const foot = (page: Page) => sheetOf(page).locator('[data-sheet-foot]');

/** `subject` scrolled to `block` of the screen. */
async function show(subject: Locator, block: ScrollLogicalPosition = 'start'): Promise<void> {
  await subject.evaluate((element, at) => element.scrollIntoView({ block: at, inline: 'nearest' }), block);
}

/** The page at rest: fonts in, finite animations finished, the pointer aside. */
async function settle(page: Page): Promise<void> {
  await page.mouse.move(1, 1);
  await page.evaluate(async () => {
    await document.fonts.ready;
    for (const animation of document.getAnimations()) if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
  });
  await page.waitForTimeout(400);
}

// ---- The run's record: _shots-<browser>.json ---------------------------------------------------------------------------

type Result = { n: number; id: string; title: string; file: string; ok: boolean; error?: string };
const results: Result[] = [];
let browser = '';
const commit = (() => {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
})();

function writeRun(): void {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `_shots-${browser}.json`), JSON.stringify({ browser, commit, at: new Date().toISOString(), results }, null, 2));
}

/** Why a scene was not reached: the failure's first line and what Playwright received. */
function notReached(error: unknown): string {
  const lines = stripVTControlCharacters(error instanceof Error ? error.message : String(error)).split('\n');
  const found = lines.slice(1).map((line) => line.trim()).filter((line) => /^(Expected|Received|Error)\b/.test(line));
  return [lines[0]!.trim(), ...found].join(' · ').slice(0, 400);
}

// ---- The scenes ---------------------------------------------------------------------------------------------------------

test.describe('the sheet on the phone, for the owner’s look', () => {
  test.describe.configure({ mode: 'serial' });
  let world: World;
  let page: Page;
  let scene = 0;

  /** One scene: `reach` drives the page to its state; the picture is taken then, or the miss is recorded. */
  function shot(id: string, title: string, reach: () => Promise<void>): void {
    const n = ++scene;
    test(`${String(n).padStart(2, '0')} ${id}: ${title}`, async () => {
      test.setTimeout(150_000);
      const file = `${browser}-${String(n).padStart(2, '0')}-${id}.png`;
      for (const old of [file, `_miss-${file}`]) rmSync(join(OUT, old), { force: true });
      const errors: string[] = [];
      const onError = (error: Error) => errors.push(error.message.split('\n')[0]!);
      page.on('pageerror', onError);
      try {
        await reach();
        await settle(page);
        await page.screenshot({ path: join(OUT, file), animations: 'disabled', caret: 'hide' });
        results.push({ n, id, title, file, ok: true });
      } catch (error) {
        const why = `${notReached(error)}${errors.length > 0 ? ` (page errors: ${errors.join(' | ')})` : ''}`;
        results.push({ n, id, title, file, ok: false, error: why });
        await page.screenshot({ path: join(OUT, `_miss-${file}`) }).catch(() => {});
        console.log(`[sheet shots] ${browser} ${id} not reached: ${why}`);
      } finally {
        page.off('pageerror', onError);
        writeRun();
      }
    });
  }

  test.beforeAll(async ({ browser: launched }, info) => {
    test.setTimeout(300_000);
    browser = info.project.name;
    mkdirSync(OUT, { recursive: true });
    world = await (await load()).startWorld({ localhost: true, count: true });
    world.sminos.s.send({ t: 'hello', project: PROJECT, name: 'shelf', have: {} });
    stage(world);
    const context = await launched.newContext();
    await context.addInitScript(softwarePasskey);
    await context.addInitScript(cryptoKeysInMemory);
    page = await context.newPage();
    await page.goto(world.url);
    await expect(page.getByTestId('grid-status')).toContainText('Live', { timeout: 30_000 });
    const shim = await page.evaluate(() => String(navigator.credentials?.create).includes('generateKey'));
    if (!shim) throw new Error('the software passkey is not installed in this page');
    await pair(page, world);
  });

  test.afterAll(async () => {
    await page?.context().close();
    await world?.stop();
  });

  shot('board', 'The board: the sessions whose questions wait, each with its count', async () => {
    await go(page, '/cards');
    await expect(page.locator(`[data-cards-session="${S.release}"]`)).toHaveAttribute('data-pending', '4', { timeout: 60_000 });
    await expect(page.locator(`[data-cards-session="${S.pricing}"]`)).toHaveAttribute('data-pending', '1', { timeout: 30_000 });
  });

  shot('session-cards', 'A session’s cards: a permission’s request card above its sheet of three questions', async () => {
    await openCards(page, world, S.release);
    await expect(page.locator('[data-card="toolu_01ShotPermission"]')).toBeVisible({ timeout: 30_000 });
    await expect(sheetOf(page).locator('[data-sheet-question]')).toHaveCount(3, { timeout: 30_000 });
  });

  shot('sheet-draft', 'A sheet of three questions, the first answered in draft', async () => {
    await card(page, 'q1').getByRole('radio', { name: 'Ship today' }).click();
    await expect(foot(page).getByRole('button', { name: 'Send 1 answer' })).toBeVisible();
    await show(card(page, 'q1'));
  });

  shot('send-foot', 'The Send’s foot, with two answers in draft', async () => {
    await card(page, 'q3').getByLabel('Your answer to q3').fill('Start with the internal accounts, then everyone a day later.');
    await expect(foot(page).getByRole('button', { name: 'Send 2 answers' })).toBeVisible();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await show(foot(page), 'end');
  });

  shot('options-preview', 'A card with options and a preview (the recommended option’s, under the options at this width)', async () => {
    await openCards(page, world, S.settings);
    await expect(card(page, 'q1').locator('[data-sheet-preview]')).toBeVisible({ timeout: 30_000 });
    await show(card(page, 'q1'));
  });

  shot('reference-open', 'A reference open: lines of a source file, fetched when its viewer opened', async () => {
    await openCards(page, world, S.auth);
    await card(page, 'q1').getByRole('button', { name: /src\/auth\.ts/ }).click();
    await expect(card(page, 'q1').locator('[data-reference-body="text"]')).toBeVisible({ timeout: 30_000 });
    await show(card(page, 'q1').locator('[data-reference-body="text"]'), 'center');
  });

  shot('queued-take-back', 'A queued answer on a stopped session, with Take back', async () => {
    await openCards(page, world, S.docs);
    await card(page, 'q1').getByRole('radio', { name: 'Remove them' }).click();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await expect(card(page, 'q1').getByText('Queued. The session may start automatically to pick up your answer.')).toBeVisible({ timeout: 30_000 });
    await expect(card(page, 'q1').getByRole('button', { name: 'Take back' })).toBeVisible();
    await show(card(page, 'q1'));
  });

  shot('pending-receipt', 'A pending outcome’s receipt: a long answer, accepted and not yet delivered, cut to its receipt', async () => {
    await openCards(page, world, S.onboarding);
    await expect(sheetOf(page).locator('[data-sheet-outcome]')).toBeVisible({ timeout: 30_000 });
    await show(sheetOf(page).locator('[data-sheet-outcome]'), 'center');
  });

  shot('too-large-card', 'The too-large card, beside a question that fits', async () => {
    await openCards(page, world, S.logs);
    await expect(card(page, 'q2')).toHaveAttribute('data-sheet-too-large', '', { timeout: 30_000 });
    await expect(card(page, 'q1')).toBeVisible();
    await show(card(page, 'q2'), 'center');
  });

  shot('too-large-reference', 'The too-large reference, opened', async () => {
    await openCards(page, world, S.archive);
    await card(page, 'q1').getByRole('button', { name: /full\.log/ }).click();
    await expect(card(page, 'q1').locator('[data-reference-body="too-large"]')).toBeVisible({ timeout: 30_000 });
    await show(card(page, 'q1'));
  });

  shot('unavailable', 'The unavailable state: this Mac cannot show its sheets now', async () => {
    world.sheet.ready(false);
    try {
      await openCards(page, world, S.index);
      await expect(page.getByTestId('channel-sheet-unavailable')).toBeVisible({ timeout: 30_000 });
    } finally {
      world.sheet.ready(true);
    }
  });

  shot('unreadable', 'The unreadable sheet: a record written by a newer sminos', async () => {
    await openCards(page, world, S.newer);
    await expect(page.getByTestId('channel-sheet-unreadable')).toBeVisible({ timeout: 30_000 });
  });

  shot('not-on-your-cards', 'The not-on-your-cards page, at a session’s address', async () => {
    await go(page, `/cards/${encodeURIComponent(world.ref)}/s/${S.nowhere}`);
    await expect(page.getByTestId('sheet-gone')).toBeVisible({ timeout: 30_000 });
  });

  shot('not-sent-refused-bound', '“Not sent” with its note: a Send held while the door was busy, sent again after its question changed', async () => {
    await openCards(page, world, S.pricing);
    await card(page, 'q1').getByRole('radio', { name: 'Starter, Team, Business' }).click();
    world.sheet.busyNext();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    const again = sheetOf(page).getByRole('button', { name: 'Send again' });
    await expect(again).toBeVisible({ timeout: 30_000 });
    // the question is rewritten on the Mac; the page takes the new view, and Send again leaves with the bound first sent
    const file = join(recordOf(world.sheet.home, S.pricing), 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8')) as { seq: number; questions: Question[] };
    writeFileSync(file, JSON.stringify({ ...state, seq: state.seq + 1, questions: [{ ...state.questions[0]!, revision: 2, question: 'Which plan names should the pricing page show, now that the free plan is gone?' }] }));
    await expect(card(page, 'q1')).toContainText('now that the free plan is gone', { timeout: 30_000 });
    await expect(again).toBeVisible({ timeout: 60_000 });
    await again.click();
    await expect(sheetOf(page).getByText('Not sent: The sheet changed since this was shown. Nothing was sent.')).toBeVisible({ timeout: 30_000 });
    await expect(card(page, 'q1').getByText('You wrote this before the question changed.')).toBeVisible();
    await show(sheetOf(page));
  });

  // C9's picture 8: the settings question's two mockups, each the shown option's preview drawn as its whole source under
  // the sentence, and nothing of either run
  const htmlText = (label: 'Sidebar' | 'Tabs', mockup: string) => async () => {
    await openCards(page, world, S.html);
    if (label !== 'Sidebar') await card(page, 'q1').getByRole('radio', { name: new RegExp(`^${label}`) }).click();
    const preview = card(page, 'q1').locator('[data-sheet-preview]');
    await expect(preview).toHaveAttribute('data-sheet-preview', label, { timeout: 30_000 });
    const notRun = preview.locator('[data-sheet-not-run]');
    await expect(notRun).toContainText('Not run here.');
    expect(await notRun.locator('code').evaluate((code) => code.textContent), `${label}'s source whole`).toBe(mockup);
    await expect(page.locator('iframe')).toHaveCount(0);
    await show(card(page, 'q1').getByRole('radiogroup'));
  };
  shot('html-preview-text-sidebar', 'A question whose previews are HTML mockups: Sidebar’s preview is its text under “Not run here.” (C9)', htmlText('Sidebar', MOCKUPS.sidebar));
  shot('html-preview-text-tabs', 'The same question with Tabs picked: its preview is its text under “Not run here.” (C9)', htmlText('Tabs', MOCKUPS.tabs));
});
