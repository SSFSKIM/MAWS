// The question sheet on the phone's cards screen (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M5; B1, B2, B7, B8, B10, B15, B16's page half), in Chromium with the virtual authenticator against M4's harness
// (test/local/endpoint.ts), which runs the machine's real sheet service over a scratch sminos home with the stand-in door
// (test/support/fake-sminos-cli.mjs: it appends each line to the record's inbox and applies none, so an answer stays
// queued). The browser pairs as cards.spec.ts pairs it and reaches the machine only through the hub's relay, which this
// suite holds: its frames to the page can be dropped, as a lost acknowledgement is.
//
// For a terminal session and a MAWS-run session, each running and stopped: the sheet is drawn under the request cards by
// the app's own components; answers, a dismissal and a take back each leave under one passkey gesture (the virtual
// authenticator's signature counter, read before and after) and reach the door stamped `desk`; a reference's body is
// asked of the machine only once its viewer is opened; a two-page sheet draws every card, a too-large reference the
// components' sentence. A Send whose acknowledgement was lost is settled by its query after a reload, its hold retired;
// one that never reached the machine is sent again under the same keys; and one the door was busy for, sent again after
// its question was rewritten and the page reloaded, carries the bound it was first sent with and is refused by the
// machine, its draft kept. The session's address opens its cards, or says it is not on
// this person's cards. A second member signed in to the same browser meets nothing of the first's, and pairs as
// themself after Forget; and a Forget in one tab stops the same sheet open in another, whose late receipt writes
// nothing. Against an endpoint that does not list `rl2.sheet-cards`, the page asks nothing of the sheet and the cards
// are answered as cards.spec.ts answers them. The question sheet's C9 (its MAWS plan's M3, §8.4, E9; L11): a question whose
// options' previews are HTML mockups draws each as its text under the sheet's sentence, makes no frame, and is answered.
// Its Track V (M7, E8; L11, §I6 row 25): a question with a picture and a recording placed in its context and a second
// recording in its list draws each recording as its name and the sentence, styled as the file part draws it, the picture
// as the chip whose row asks for its body, asks the machine for no recording's bytes, and is answered.
//
// The harness is MAWS's own TypeScript, loaded through Vite's module runner as cards.spec.ts loads it.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type CDPSession, type Page, type WebSocketRoute } from '@playwright/test';
import { runnerImport } from 'vite';
import { fixtureSession, SHEET_FIXTURES } from '../../../test/support/sheet-records';
import { CONTEXT_BLOCK, dashboardQuestion, MARKDOWN_BLOCK, MOCKUPS, settingsQuestion } from '../../../test/support/sheet-html';
import { onDisk, PLACED, PATHS, placedFiles, placedQuestion, SHEET_MEDIA } from '../../../test/support/sheet-files';
import type { World, WorldOptions } from '../test/local/endpoint';

const ROOT = resolve(import.meta.dirname, '../../..');
const PROJECT = 'proj-m8'; // the harness's sminos project (test/endpoint/sub-harness.ts)
const SHEET = 'channel-sheet';

// The sessions: engine session ids (a record's directory is one), each a terminal session's listing id too
const TERM = '5eed0000-0000-4000-8000-0000000000d1';
const TERM_STOPPED = '5eed0000-0000-4000-8000-0000000000d2';
const RUN = '5eed0000-0000-4000-8000-0000000000d3';
const RUN_APP = 'app-sheet';
const RUN_STOPPED = '5eed0000-0000-4000-8000-0000000000d4';
const RUN_STOPPED_APP = 'app-sheet-stopped';
const TWO_PAGES = '5eed0000-0000-4000-8000-0000000000d5';
const BIG = '5eed0000-0000-4000-8000-0000000000d6';
const LOST = '5eed0000-0000-4000-8000-0000000000d7';
const NEVER = '5eed0000-0000-4000-8000-0000000000d8';
const OF_B = '5eed0000-0000-4000-8000-0000000000d9';
const STALE = '5eed0000-0000-4000-8000-0000000000da';
const HTML = '5eed0000-0000-4000-8000-0000000000db';
const VIDEO = '5eed0000-0000-4000-8000-0000000000dc';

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

type Question = { id: string; revision: number; question: string; options: Array<{ label: string; recommended?: boolean }>; multiSelect: boolean; references: unknown[]; asker: string; askedAt: string; callId: string; header?: string; context?: string };

const question = (n: number, rest: Partial<Question> = {}): Question => ({
  id: `q${n}`,
  revision: 1,
  asker: 'main',
  askedAt: `2026-11-30T09:${String(n).padStart(2, '0')}:00.000Z`,
  callId: `toolu_01Desk${String(n).padStart(4, '0')}`,
  header: `Header ${n}`,
  question: `Which way should part ${n} go?`,
  options: [{ label: `Way ${n}a`, recommended: true }, { label: `Way ${n}b` }],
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

/** The pin's README.md reference (captured with the `references` record). */
function readme(): unknown {
  const state = JSON.parse(readFileSync(join(SHEET_FIXTURES, REFERENCES, 'before', 'sheet', fixtureSession(REFERENCES), 'state.json'), 'utf8')) as { questions: Array<{ references: Array<{ path: string }> }> };
  return state.questions[0]!.references.find((r) => r.path === 'README.md');
}

const inboxOf = (home: string, session: string): Array<Record<string, unknown>> => {
  const file = join(recordOf(home, session), 'inbox.jsonl');
  return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
};

// ---- The browser -----------------------------------------------------------------------------------------------------

/** The Machine sockets the page opened, through a relay this suite holds; while `dropping`, frames are dropped. */
type Relay = { routes: WebSocketRoute[]; dropping: 'none' | 'to-page' | 'both' };

type Phone = { context: BrowserContext; page: Page; cdp: CDPSession; authenticator: string; relay: Relay };

async function phoneOf(browser: Browser, world: World): Promise<Phone> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const relay: Relay = { routes: [], dropping: 'none' };
  await page.routeWebSocket(/\/api\/machines\/[^/]+\/socket$/, (ws) => {
    relay.routes.push(ws);
    const server = ws.connectToServer();
    ws.onMessage((message) => relay.dropping !== 'both' && server.send(message));
    server.onMessage((message) => relay.dropping === 'none' && ws.send(message));
    ws.onClose(() => server.close());
    server.onClose(() => ws.close());
  });
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  await page.goto(world.url);
  await expect(page.getByTestId('grid-status')).toContainText('Live', { timeout: 30_000 });
  await pair(page, world);
  return { context, page, cdp, authenticator: authenticatorId, relay };
}

/** Pairs the browser as M3 pairs it: the code pasted in the Device panel, approved on the Mac (as `member`'s Mac, for B). */
async function pair(page: Page, world: World, member?: string): Promise<void> {
  const pairing = await world.pairing(member);
  await page.getByRole('button', { name: 'Device', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Device' });
  await panel.getByLabel('Pairing code').fill(pairing.code);
  await panel.getByRole('button', { name: 'Pair this device' }).click();
  await expect(panel.getByTestId('device-state')).toContainText(/waiting for approval/i, { timeout: 10_000 });
  await pairing.approve();
  await expect(panel.getByTestId('device-state')).toHaveText(/Listed, version \d+/, { timeout: 10_000 });
  await page.keyboard.press('Escape');
}

/** The passkey's gestures so far: the virtual authenticator's signature counters, summed. */
async function gestures(phone: Phone): Promise<number> {
  const { credentials } = await phone.cdp.send('WebAuthn.getCredentials', { authenticatorId: phone.authenticator });
  return credentials.reduce((n, c) => n + c.signCount, 0);
}

async function openCards(page: Page, world: World, session: string, address = false): Promise<void> {
  await page.goto(`${world.url}/cards/${encodeURIComponent(world.ref)}/${address ? 's/' : ''}${encodeURIComponent(session)}`);
  await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 20_000 });
}

const sheetOf = (page: Page) => page.getByTestId(SHEET);
const card = (page: Page, id: string) => sheetOf(page).locator(`[data-sheet-question="${id}"]`);
const foot = (page: Page) => sheetOf(page).locator('[data-sheet-foot]');
const asked = (world: World, name: string) => world.sheet.asked.filter((a) => a === `machine ${name}`).length;

async function until<T>(probe: () => T | null | undefined | false | Promise<T | null | undefined | false>, what: string, ms = 20_000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = await probe();
    if (value !== null && value !== undefined && value !== false) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** sminos's member frame for a terminal session of the machine's owners (or of `owners`), `state` its word. */
function terminal(world: World, session: string, title: string, state = 'idle', owners = ['@machine']): void {
  world.sminos.s.send({ t: 'member', session, alias: title.replace(/\W+/g, '-'), project: PROJECT, lane: 'A', state, title, cwd: '/work/m8', launch: `L-${session.slice(-2)}`, owners, ownersProof: [], origin: { kind: 'terminal' } });
}

/** A MAWS-run session: the engine host's row (`app` under `engine`), the index's binding, and sminos's member frame. */
function mawsRun(world: World, app: string, engine: string, title: string, state = 'idle'): void {
  world.laneB(app, ['@machine'], engine);
  world.host.spine?.set(app, engine);
  world.sheet.bind(engine, app);
  world.sminos.s.send({ t: 'member', session: engine, alias: app, project: PROJECT, lane: 'B', state, title, cwd: '/work/m8', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });
}

// ---- Against an endpoint that serves the phone's sheet ----------------------------------------------------------------

test.describe('the sheet on the cards screen', () => {
  test.describe.configure({ mode: 'serial' });
  let world: World;
  let phone: Phone;
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    world = await (await load()).startWorld({ localhost: true });
    world.sminos.s.send({ t: 'hello', project: PROJECT, name: 'cards', have: {} });
    const home = world.sheet.home;
    questionRecord(home, TERM, [question(1), question(2), question(3), question(4, { references: [readme()] })]);
    terminal(world, TERM, 'Sheet terminal');
    questionRecord(home, TERM_STOPPED, [question(1)]);
    terminal(world, TERM_STOPPED, 'Stopped terminal', 'stopped');
    questionRecord(home, RUN, [question(1)]);
    mawsRun(world, RUN_APP, RUN, 'MAWS-run work');
    world.host.request(RUN_APP, 'permission', 'rq-run');
    questionRecord(home, RUN_STOPPED, [question(1), question(2)]);
    mawsRun(world, RUN_STOPPED_APP, RUN_STOPPED, 'MAWS-run, stopped', 'stopped');
    // Three questions of about 200 kB each: more than one page of the phone's cut (512 kB)
    const long = (n: number) => `${`Line ${n} of the long context, written out to fill a page.\n`.repeat(3600)}`;
    questionRecord(home, TWO_PAGES, [question(1, { context: long(1) }), question(2, { context: long(2) }), question(3, { context: long(3) })]);
    terminal(world, TWO_PAGES, 'Two pages');
    // A captured reference past what one channel message carries (4 MiB)
    const big = `${'x'.repeat(4095)}\n`.repeat(1300);
    const sha = createHash('sha256').update(big).digest('hex');
    questionRecord(home, BIG, [question(1, { references: [{ kind: 'text', path: 'big.log', abs: '/Users/me/work/proj/big.log', sha256: sha, bytes: big.length, size: big.length, mtimeMs: 1764493200000, startLine: 1, numLines: 1300, totalLines: 1300 }] })]);
    writeFileSync(join(recordOf(home, BIG), 'refs', sha), big);
    terminal(world, BIG, 'Big reference');
    questionRecord(home, LOST, [question(1)]);
    terminal(world, LOST, 'Lost acknowledgement');
    questionRecord(home, NEVER, [question(1)]);
    terminal(world, NEVER, 'Never arrived');
    questionRecord(home, STALE, [question(1)]);
    terminal(world, STALE, 'Rewritten after a busy door');
    questionRecord(home, OF_B, [question(1, { question: 'Which way should B’s part go?' })]);
    terminal(world, OF_B, 'B’s terminal', 'idle', [world.B]);
    // C9: two questions whose options' previews are the mockups, marked HTML, as the record stores them
    questionRecord(home, HTML, [settingsQuestion(1), dashboardQuestion(2)] as unknown as Question[]);
    terminal(world, HTML, 'HTML previews');
    // C9, Track V: a picture and a recording placed in the context, a second recording in the list, their bytes in the record
    // its files where the record says they are, so no row reads as changed since asked (C9 M8's picture 14)
    questionRecord(home, VIDEO, [onDisk(placedQuestion(1, 'run.webm'), join(home, 'c9-work')) as unknown as Question]);
    for (const [path, bytes] of Object.entries(placedFiles())) {
      mkdirSync(join(recordOf(home, VIDEO), path, '..'), { recursive: true });
      writeFileSync(join(recordOf(home, VIDEO), path), bytes);
    }
    terminal(world, VIDEO, 'Recordings');
    phone = await phoneOf(browser, world);
    page = phone.page;
  });

  test.afterAll(async () => {
    await phone?.context.close();
    await world?.stop();
  });

  test('a running terminal session: three answers in one Send under one gesture, reaching the door stamped `desk`; a body asked for only once opened; Dismiss under one gesture', async () => {
    await openCards(page, world, TERM);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    await expect(sheetOf(page).locator('[data-sheet-question]')).toHaveCount(4);
    await expect(page.getByText('Nothing waits in this session.')).toHaveCount(0);
    expect(asked(world, 'sheet.cardsBody')).toBe(0);

    const before = await gestures(phone);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1a' }).click();
    await card(page, 'q2').getByRole('radio', { name: 'Way 2b' }).click();
    await card(page, 'q3').getByLabel('Your answer to q3').fill('Neither: wait for the survey.');
    await foot(page).getByRole('button', { name: 'Send 3 answers' }).click();
    await until(() => inboxOf(world.sheet.home, TERM).length === 3, 'the three lines');
    const lines = inboxOf(world.sheet.home, TERM);
    expect(lines.map((line) => [line.kind, line.id, line.by])).toEqual([
      ['answer', 'q1', 'desk'],
      ['answer', 'q2', 'desk'],
      ['answer', 'q3', 'desk'],
    ]);
    expect(new Set(lines.map((line) => line.batch)).size).toBe(1);
    expect(lines.every((line) => /^desk-[a-z2-7]{26}$/.test(String(line.key)))).toBe(true);
    await expect(card(page, 'q1').getByText('Queued. The session has not picked it up yet.')).toBeVisible({ timeout: 20_000 });
    expect(await gestures(phone)).toBe(before + 1);

    // The reference's body: asked of the machine when its viewer opens, under no gesture
    await card(page, 'q4').getByRole('button', { name: /README\.md/ }).click();
    await expect(card(page, 'q4').locator('[data-reference-body="text"]')).toBeVisible({ timeout: 20_000 });
    expect(asked(world, 'sheet.cardsBody')).toBe(1);
    expect(await gestures(phone)).toBe(before + 1);

    await card(page, 'q4').getByRole('button', { name: 'Dismiss' }).click();
    await until(() => inboxOf(world.sheet.home, TERM).length === 4, 'the dismissal');
    expect(inboxOf(world.sheet.home, TERM)[3]).toMatchObject({ kind: 'dismiss', id: 'q4', by: 'desk' });
    expect(await gestures(phone)).toBe(before + 2);
    await expect(sheetOf(page).locator('[data-sheet-hidden="q4"]')).toBeVisible({ timeout: 20_000 });
  });

  test('a stopped terminal session: an answer reads queued, and Take back takes it back under one gesture', async () => {
    await openCards(page, world, TERM_STOPPED);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    const before = await gestures(phone);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1a' }).click();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await expect(card(page, 'q1').getByText('Queued. The session is stopped and gets this when it resumes.')).toBeVisible({ timeout: 20_000 });
    const [answer] = inboxOf(world.sheet.home, TERM_STOPPED);
    expect(answer).toMatchObject({ kind: 'answer', id: 'q1', by: 'desk' });
    expect(await gestures(phone)).toBe(before + 1);
    await card(page, 'q1').getByRole('button', { name: 'Take back' }).click();
    await until(() => inboxOf(world.sheet.home, TERM_STOPPED).length === 2, 'the retract');
    expect(inboxOf(world.sheet.home, TERM_STOPPED)[1]).toMatchObject({ kind: 'retract', target: answer!.key, by: 'desk' });
    expect(await gestures(phone)).toBe(before + 2);
  });

  test('a running MAWS-run session, opened from its landing URL: its sheet under its request card, an answer reaching the door', async () => {
    await openCards(page, world, RUN_APP); // `/cards/<ref>/<appSessionId>`, as a push's tap lands
    await expect(page.locator('[data-card="rq-run"]')).toBeVisible({ timeout: 20_000 });
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    // The owner's look (2026-12-01): the sheet's cards line up with the request cards' edges, and so does its Send
    const request = (await page.locator('[data-card="rq-run"]').boundingBox())!;
    const question = (await card(page, 'q1').boundingBox())!;
    const send = (await foot(page).getByRole('button', { name: /^Send/ }).boundingBox())!;
    expect(question.x).toBeCloseTo(request.x, 1);
    expect(question.x + question.width).toBeCloseTo(request.x + request.width, 1);
    expect(send.x + send.width).toBeCloseTo(request.x + request.width, 1);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1b' }).click();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await until(() => inboxOf(world.sheet.home, RUN).length === 1, 'the answer');
    expect(inboxOf(world.sheet.home, RUN)[0]).toMatchObject({ kind: 'answer', id: 'q1', picks: ['Way 1b'], by: 'desk' });
  });

  test('a stopped MAWS-run session with no request card shows its sheet, not “Nothing waits in this session.”, and an answer reads queued under its engine session', async () => {
    world.host.sessions.delete(RUN_STOPPED_APP); // its process ended: the engine host holds no row for it
    await openCards(page, world, RUN_STOPPED_APP);
    await expect(card(page, 'q2')).toBeVisible({ timeout: 20_000 });
    await expect(page.locator('[data-card]')).toHaveCount(0);
    await expect(page.getByText('Nothing waits in this session.')).toHaveCount(0);
    const before = await gestures(phone);
    await card(page, 'q2').getByRole('radio', { name: 'Way 2b' }).click();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await expect(card(page, 'q2').getByText('Queued. The session is stopped and gets this when it resumes.')).toBeVisible({ timeout: 20_000 });
    expect(inboxOf(world.sheet.home, RUN_STOPPED)).toEqual([expect.objectContaining({ kind: 'answer', id: 'q2', picks: ['Way 2b'], by: 'desk' })]);
    expect(await gestures(phone)).toBe(before + 1);
  });

  test('a two-page sheet draws every card; a too-large reference draws the components’ sentence', async () => {
    await openCards(page, world, TWO_PAGES);
    await expect(sheetOf(page).locator('[data-sheet-question]')).toHaveCount(3, { timeout: 20_000 });
    await openCards(page, world, BIG);
    await card(page, 'q1').getByRole('button', { name: /big\.log/ }).click();
    await expect(card(page, 'q1').locator('[data-reference-body="too-large"]')).toBeVisible({ timeout: 20_000 });
    await expect(card(page, 'q1').getByText('Too large to show on this device.')).toBeVisible();
  });

  test('a Send whose acknowledgement was lost is settled by its query after a reload, with no resend and no gesture', async () => {
    await openCards(page, world, LOST);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    const before = await gestures(phone);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1a' }).click();
    phone.relay.dropping = 'to-page';
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await until(() => inboxOf(world.sheet.home, LOST).length === 1, 'the answer at the door');
    expect(await gestures(phone)).toBe(before + 1);
    phone.relay.dropping = 'none';
    await page.reload();
    await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 20_000 });
    await expect(card(page, 'q1').getByText('Queued. The session has not picked it up yet.')).toBeVisible({ timeout: 30_000 });
    await expect(sheetOf(page).getByRole('button', { name: 'Send again' })).toHaveCount(0);
    expect(asked(world, 'machine.opQuery')).toBeGreaterThan(0); // settled by the act's query
    // the stored hold is retired: nothing is left to send again, and no second gesture was asked
    await until(async () => (await page.evaluate((session) => Object.keys(localStorage).some((key) => key.includes(`.${session}.`) && key.endsWith('.send')), LOST)) === false, 'the hold retired');
    expect(inboxOf(world.sheet.home, LOST)).toHaveLength(1);
    expect(await gestures(phone)).toBe(before + 1);
  });

  test('a Send that never reached the machine is told so after a reload, and Send again leaves under the same key', async () => {
    test.setTimeout(90_000); // the wait for Send again below is up to 60 s, past the default 30 s for a whole test
    await openCards(page, world, NEVER);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    const before = await gestures(phone);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1b' }).click();
    phone.relay.dropping = 'both';
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await until(async () => (await gestures(phone)) === before + 1, 'the gesture');
    const stored = await until(
      // this session's hold only: earlier tests on the shared page may leave another session's, in an order localStorage does not fix
      () => page.evaluate((session) => Object.keys(localStorage).find((key) => key.startsWith('desk.sheet.') && key.includes(`.${session}.`) && key.endsWith('.send')), NEVER),
      'the stored Send',
    );
    const key = await page.evaluate((name) => (JSON.parse(localStorage.getItem(name)!) as { lines: Array<{ key: string }> }).lines[0]!.key, stored);
    phone.relay.dropping = 'none';
    await page.reload();
    await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 20_000 });
    const again = sheetOf(page).getByRole('button', { name: 'Send again' });
    await expect(again).toBeVisible({ timeout: 60_000 });
    expect(inboxOf(world.sheet.home, NEVER)).toEqual([]);
    await again.click();
    await until(() => inboxOf(world.sheet.home, NEVER).length === 1, 'the answer sent again');
    expect(inboxOf(world.sheet.home, NEVER)[0]).toMatchObject({ key, kind: 'answer', id: 'q1', picks: ['Way 1b'], by: 'desk' });
    expect(await gestures(phone)).toBe(before + 2);
  });

  test('a Send the door was busy for, sent again after its question was rewritten and the page reloaded, keeps its first bound and is refused by the machine, its draft kept', async () => {
    await openCards(page, world, STALE);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    const before = await gestures(phone);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1a' }).click();
    world.sheet.busyNext();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    const again = sheetOf(page).getByRole('button', { name: 'Send again' });
    await expect(again).toBeVisible({ timeout: 30_000 });
    await expect(sheetOf(page).getByText('The sheet is being written. Try again.')).toBeVisible();
    expect(inboxOf(world.sheet.home, STALE)).toEqual([]);
    const bound = await page.evaluate((session) => {
      const name = Object.keys(localStorage).find((key) => key.includes(`.${session}.`) && key.endsWith('.send'));
      return name === undefined ? null : (JSON.parse(localStorage.getItem(name)!) as { bound: unknown }).bound;
    }, STALE);
    expect(bound).toEqual([expect.objectContaining({ id: 'q1', revision: 1 })]);
    // the question is rewritten on the Mac, and the page reloads
    const file = join(recordOf(world.sheet.home, STALE), 'state.json');
    const state = JSON.parse(readFileSync(file, 'utf8')) as { seq: number; questions: Question[] };
    writeFileSync(file, JSON.stringify({ ...state, seq: state.seq + 1, questions: [{ ...state.questions[0]!, revision: 2, question: 'Which way should part 1 go, now that it moved?' }] }));
    await page.reload();
    await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 20_000 });
    await expect(card(page, 'q1')).toContainText('now that it moved', { timeout: 20_000 });
    await expect(again).toBeVisible({ timeout: 30_000 });
    await again.click();
    await expect(sheetOf(page).getByText('Not sent: The sheet changed since this was shown. Nothing was sent.')).toBeVisible({ timeout: 30_000 });
    expect(inboxOf(world.sheet.home, STALE)).toEqual([]);
    expect(await gestures(phone)).toBe(before + 2);
    // the draft is back on its card, as written against the question before
    await expect(card(page, 'q1').getByText('You wrote this before the question changed.')).toBeVisible();
    await expect(again).toHaveCount(0);
  });

  test('a question with HTML previews: each preview is its text under the sheet’s sentence, no frame is made, the context’s and a Markdown preview’s blocks are text, and a Send of it reaches the door (C9)', async () => {
    await openCards(page, world, HTML);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    const preview = (id: string) => card(page, id).locator('[data-sheet-preview]');
    const notRun = (id: string) => preview(id).locator('[data-sheet-not-run]');
    // a preview's text is the whole document as the record holds it, byte for byte: nothing of it cut, read or dropped
    const source = (id: string) => notRun(id).locator('code').evaluate((code) => code.textContent);
    // the recommended options' previews, each its text under the sentence
    await expect(preview('q1')).toHaveAttribute('data-sheet-preview', 'Sidebar');
    await expect(notRun('q1')).toContainText('Not run here.');
    expect(await source('q1')).toBe(MOCKUPS.sidebar);
    await expect(preview('q2')).toHaveAttribute('data-sheet-preview', 'Chart first');
    expect(await source('q2')).toBe(MOCKUPS.dashboard);
    // the other mockup, and the Markdown preview, each as its text; the context's block as its text
    await card(page, 'q1').getByRole('radio', { name: /^Keep/ }).click();
    await expect(preview('q1')).toContainText(MARKDOWN_BLOCK);
    await expect(notRun('q1')).toHaveCount(0);
    await expect(card(page, 'q1')).toContainText(CONTEXT_BLOCK.slice(0, CONTEXT_BLOCK.indexOf('<script>')));
    await card(page, 'q1').getByRole('radio', { name: /^Tabs/ }).click();
    await expect(preview('q1')).toHaveAttribute('data-sheet-preview', 'Tabs');
    await expect(notRun('q1').locator('code')).toBeVisible();
    expect(await source('q1')).toBe(MOCKUPS.tabs);
    // no frame anywhere, nothing of a mockup's or a block's made an element, and no script of the context ran
    expect(page.frames()).toHaveLength(1);
    await expect(page.locator('iframe')).toHaveCount(0);
    expect(await page.locator('#rows, #tiles, #markdown-block, #context-block').count()).toBe(0);
    expect(await page.evaluate(() => (window as unknown as { __contextRan?: number }).__contextRan)).toBeUndefined();

    const before = await gestures(phone);
    await card(page, 'q2').getByRole('radio', { name: /^Table first/ }).click();
    await foot(page).getByRole('button', { name: 'Send 2 answers' }).click();
    await until(() => inboxOf(world.sheet.home, HTML).length === 2, 'the two answers');
    expect(inboxOf(world.sheet.home, HTML).map((line) => [line.kind, line.id, line.picks, line.by])).toEqual([
      ['answer', 'q1', ['Tabs'], 'desk'],
      ['answer', 'q2', ['Table first'], 'desk'],
    ]);
    await expect(card(page, 'q1').getByText('Queued. The session has not picked it up yet.')).toBeVisible({ timeout: 20_000 });
    expect(await gestures(phone)).toBe(before + 1);
  });

  test('a question with recordings: each is its name and the sentence where it stands, styled as the file part draws it, the picture its chip whose row alone asks for a body, no recording’s bytes asked, and a Send of it reaches the door (C9, Track V)', async () => {
    const [bodies, files] = [asked(world, 'sheet.cardsBody'), asked(world, 'sheet.file')];
    await openCards(page, world, VIDEO);
    const q1 = card(page, 'q1');
    await expect(q1).toBeVisible({ timeout: 20_000 });
    const context = q1.locator('[data-sheet-markdown]');
    // the recording placed in the sentence: its name and the sentence, in the file part's tile as its styles draw it
    const placed = context.locator(`[data-attached-file="${SHEET_MEDIA.webm.id}"] [data-attached-cannot]`);
    await expect(placed).toHaveText('run.webmThis file can’t be shown here.');
    await expect(placed, 'the tile’s width, a class only the file part writes').toHaveCSS('max-width', '360px');
    // the picture placed above it: the chip of its file, no picture drawn
    const chip = context.locator('[data-chip="path"]', { hasText: PLACED.picture });
    await expect(chip).toBeVisible();
    await expect(q1.locator('img, video, iframe, button[aria-label^="Play"]')).toHaveCount(0);
    // the question sheet's C9, M8 (§I7, picture 14; E19): the question at a phone's size, the recording its name where it
    // was placed, written beside the run's results (the gate's evidence keeps it); the suite's own size put back
    const size = page.viewportSize();
    await page.setViewportSize({ width: 390, height: 844 });
    await q1.evaluate((element) => element.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(400); // the layout settles at the new width
    await page.screenshot({ path: test.info().outputPath('c9-14-desk-web-390.png'), animations: 'disabled', caret: 'hide' });
    if (size !== null) await page.setViewportSize(size);
    // the recording not placed: its row says video and, opened, its name and the sentence
    const row = q1.locator(`[data-sheet-reference="${SHEET_MEDIA.mp4.id}"]`);
    await expect(row.getByRole('button').first()).toHaveText(new RegExp(`^${PATHS.recording('run.mp4').replace('.', '\\.')}\\s*video`));
    await row.getByRole('button').first().click();
    await expect(row.locator('[data-attached-cannot]')).toHaveText('run.mp4This file can’t be shown here.');
    expect(asked(world, 'sheet.cardsBody'), 'no body asked before a picture’s row is opened').toBe(bodies);
    // the chip opens the picture's row, which asks the machine for its body once and draws it
    await chip.click();
    await expect(q1.locator(`[data-sheet-reference="${SHEET_MEDIA.picture.id}"] img[data-reference-body="image"]`)).toBeVisible({ timeout: 20_000 });
    expect(asked(world, 'sheet.cardsBody')).toBe(bodies + 1);
    expect(asked(world, 'sheet.file'), 'no page of a recording asked').toBe(files);
    await expect(q1.locator('video, iframe')).toHaveCount(0);

    const before = await gestures(phone);
    await q1.getByRole('radio', { name: /^Something is off/ }).click();
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await until(() => inboxOf(world.sheet.home, VIDEO).length === 1, 'the answer');
    expect(inboxOf(world.sheet.home, VIDEO).map((line) => [line.kind, line.id, line.picks, line.by])).toEqual([['answer', 'q1', ['Something is off'], 'desk']]);
    await expect(q1.getByText('Queued. The session has not picked it up yet.')).toBeVisible({ timeout: 20_000 });
    expect(await gestures(phone)).toBe(before + 1);
  });

  test('the session’s address opens its cards; an id the member’s listings do not name says it is not on their cards', async () => {
    await openCards(page, world, TERM, true);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    await page.goto(`${world.url}/cards/${encodeURIComponent(world.ref)}/s/5eed0000-0000-4000-8000-0000000000ff`);
    await expect(page.getByTestId('sheet-gone')).toContainText('This session is not on your cards.', { timeout: 20_000 });
    await expect(page.getByTestId('sheet-gone').locator('code')).toHaveText('sminos sheet');
    // B's session on the same machine is not this person's either
    await page.goto(`${world.url}/cards/${encodeURIComponent(world.ref)}/s/${OF_B}`);
    await expect(page.getByTestId('sheet-gone')).toBeVisible({ timeout: 20_000 });
  });

  test('a second member in the same browser meets nothing of the first’s, and pairs as themself after Forget (B10, V23a)', async () => {
    test.setTimeout(120_000);
    // The first member leaves a draft in this browser
    await openCards(page, world, TERM_STOPPED);
    await card(page, 'q1').getByLabel('Your answer to q1').fill('A draft of the first member');
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('desk.sheet.')).length)).toBeGreaterThan(0);
    const sockets = phone.relay.routes.length;

    await page.goto(`${world.url}/standin/login?email=b@example.com`);
    await expect(page.getByRole('banner')).toContainText('b@example.com', { timeout: 20_000 });
    await page.goto(`${world.url}/cards/${encodeURIComponent(world.ref)}/${OF_B}`);
    await expect(page.getByTestId('cards-device')).toHaveAttribute('data-state', 'foreign', { timeout: 20_000 });
    await expect(page.getByTestId('cards-device')).toContainText('This browser is paired as another person.');
    await expect(page.locator('[data-card]')).toHaveCount(0);
    await expect(page.locator('[data-sheet-question]')).toHaveCount(0);
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('desk.sheet.')))).toEqual([]);
    expect(phone.relay.routes.length).toBe(sockets); // no channel opened as the first member

    await page.getByRole('button', { name: 'Device', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Device' });
    await expect(panel.getByTestId('device-foreign')).toHaveText('This browser is paired as another person. Forget that pairing to use it as you.');
    await panel.getByRole('button', { name: 'Forget that pairing' }).click();
    await expect(panel.getByLabel('Pairing code')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await pair(page, world, world.B);

    await openCards(page, world, OF_B);
    await expect(card(page, 'q1')).toContainText('Which way should B’s part go?', { timeout: 20_000 });
    await expect(card(page, 'q1').getByLabel('Your answer to q1')).toHaveValue('');
    const keys = await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('desk.sheet.')));
    expect(keys.every((key) => key.startsWith(`desk.sheet.${world.B}.`))).toBe(true);
  });

  test('Forget in one tab stops the same sheet in another: its cards subscription ends with its channel, no later sheet frame reaches it, and a Send’s receipt held for it writes nothing', async () => {
    test.setTimeout(120_000);
    // A second tab of the same browser on B's session, its passkey the same credential, its frames from the machine held
    // when the test says
    const other = await phone.context.newPage();
    const held: Array<string | Buffer> = [];
    let holding = false;
    const sockets: WebSocketRoute[] = [];
    // The machine socket multiplexes the tab's channels in RL1's binary frames (`[u8 open 1 | data 2 | close 3][u32
    // channel][payload]`) beside the hub's text presence: counted are the channel closes the page sends, and the channel
    // data that reaches it once Forget fenced it (sealed, so counted, not read)
    let fenced = false;
    let dataFenced = 0;
    let closesSent = 0;
    const kind = (message: string | Buffer) => (typeof message === 'string' ? null : message[0]);
    await other.routeWebSocket(/\/api\/machines\/[^/]+\/socket$/, (ws) => {
      sockets.push(ws);
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        if (kind(message) === 3) closesSent += 1;
        server.send(message);
      });
      server.onMessage((message) => {
        if (fenced && kind(message) === 2) dataFenced += 1;
        if (holding) held.push(message);
        else ws.send(message);
      });
      ws.onClose(() => server.close());
      server.onClose(() => ws.close());
    });
    const cdp = await phone.context.newCDPSession(other);
    await cdp.send('WebAuthn.enable');
    const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
    });
    const { credentials } = await phone.cdp.send('WebAuthn.getCredentials', { authenticatorId: phone.authenticator });
    for (const credential of credentials) await cdp.send('WebAuthn.addCredential', { authenticatorId, credential });
    await other.goto(world.url);
    await openCards(other, world, OF_B);
    await expect(card(other, 'q1')).toBeVisible({ timeout: 20_000 });
    await openCards(page, world, OF_B);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });

    // The other tab sends an answer; the machine's acknowledgement and receipt wait in the relay
    await card(other, 'q1').getByRole('radio', { name: 'Way 1a' }).click();
    holding = true;
    await foot(other).getByRole('button', { name: 'Send 1 answer' }).click();
    await until(() => inboxOf(world.sheet.home, OF_B).length === 1, 'the answer at the door');

    // Forget in this tab: the other tab stops drawing the sheet at once, its pairing gone from the browser
    closesSent = 0;
    await page.getByRole('button', { name: 'Device', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Device' });
    await panel.getByRole('button', { name: 'Forget…' }).click();
    await panel.getByRole('button', { name: 'Forget this device' }).click();
    await expect(panel.getByLabel('Pairing code')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    expect(await page.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('desk.sheet.')))).toEqual([]);
    await expect(sheetOf(other)).toHaveCount(0, { timeout: 10_000 });
    await expect(other.getByTestId('channel-cards-forgotten')).toBeVisible({ timeout: 10_000 });

    // The other tab's subscription ends with its channel: the page closes it, and a change of the sheet at the machine
    // reads nothing for it and sends it nothing (on the old code its cards subscription, keys and all, went on)
    await until(() => closesSent > 0, 'the other tab’s channel closed by the page', 10_000);
    await other.waitForTimeout(500); // what was on the wire before the close
    fenced = true;
    const reads = asked(world, 'sheet.cards');
    const statePath = join(recordOf(world.sheet.home, OF_B), 'state.json');
    const state = JSON.parse(readFileSync(statePath, 'utf8')) as { questions: Question[]; nextId: number };
    writeFileSync(statePath, JSON.stringify({ ...state, questions: [...state.questions, question(2, { question: 'Asked after the Forget?' })], nextId: state.nextId + 1 }));
    await other.waitForTimeout(5_000); // the sheet service's poll and announcement, and the part's read had a subscription held it
    expect(asked(world, 'sheet.cards')).toBe(reads);
    expect(dataFenced).toBe(0);

    // The receipt held for the other tab is let go after Forget: nothing of the forgotten pairing is written again
    holding = false;
    for (const message of held.splice(0)) {
      try {
        sockets.at(-1)!.send(message);
      } catch {
        // the page closed its channel at Forget: the receipt has nowhere to land
      }
    }
    await other.waitForTimeout(2_000);
    expect(await other.evaluate(() => Object.keys(localStorage).filter((key) => key.startsWith('desk.sheet.')))).toEqual([]);
    expect(inboxOf(world.sheet.home, OF_B)).toHaveLength(1);
    await other.close();
  });
});

// ---- Against an endpoint that does not list `rl2.sheet-cards` -----------------------------------------------------------

test.describe('an endpoint that does not serve the phone’s sheet', () => {
  test.describe.configure({ mode: 'serial' });
  let world: World;
  let phone: Phone;

  test.beforeAll(async ({ browser }) => {
    test.setTimeout(300_000);
    const options: WorldOptions = { localhost: true, without: ['rl2.sheet-cards'] };
    world = await (await load()).startWorld(options);
    world.sminos.s.send({ t: 'hello', project: PROJECT, name: 'cards', have: {} });
    questionRecord(world.sheet.home, TERM, [question(1)]);
    terminal(world, TERM, 'Sheet terminal');
    world.sminos.restate([
      { request: 'toolu_q', session: TERM, tool: 'AskUserQuestion', input: { questions: [{ question: 'Which way?', options: [{ label: 'left' }, { label: 'right' }] }] } },
      { request: 'toolu_p', session: TERM, tool: 'Bash', input: { command: 'pnpm test' } },
    ]);
    phone = await phoneOf(browser, world);
  });

  test.afterAll(async () => {
    await phone?.context.close();
    await world?.stop();
  });

  test('the page asks nothing of the sheet, a question and a permission card are answered, and an empty set says “Nothing waits in this session.”', async () => {
    const page = phone.page;
    await openCards(page, world, TERM);
    const asked = page.locator('[data-card="toolu_q"]');
    await asked.getByRole('radio', { name: 'left' }).click();
    await asked.getByRole('button', { name: 'Submit' }).click();
    await until(() => world.sminos.effects.includes(`answer ${TERM} toolu_q`), 'the answer');
    await page.locator('[data-card="toolu_p"]').getByRole('button', { name: 'Deny' }).click();
    await until(() => world.sminos.effects.includes(`decide ${TERM} toolu_p`), 'the decision');
    // Opened again (this tab's answered cards stay drawn, closed, until then): no card and no part
    await openCards(page, world, TERM);
    await expect(page.getByText('Nothing waits in this session.')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId(SHEET)).toHaveCount(0);
    const sheetAsked = world.sheet.asked.filter((a) => /^machine (sheet\.cards|sheet\.cardsBody|machine\.op)$/.test(a));
    expect(sheetAsked).toEqual([]);
  });
});
