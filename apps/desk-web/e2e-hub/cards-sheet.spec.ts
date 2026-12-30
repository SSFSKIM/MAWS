// The question sheet on the phone's cards screen (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M5; B1, B2, B7, B8, B15), in Chromium with the virtual authenticator against M4's harness
// (test/local/endpoint.ts), which runs the machine's real sheet service over a scratch sminos home with the stand-in door
// (test/support/fake-sminos-cli.mjs: it appends each line to the record's inbox and applies none, so an answer stays
// queued). The browser pairs as cards.spec.ts pairs it and reaches the machine only through the hub's relay, which this
// suite holds: its frames to the page can be dropped, as a lost acknowledgement is.
//
// For a terminal session and a MAWS-run session, each running and stopped: the sheet is drawn under the request cards by
// the app's own components; answers, a dismissal and a take back each leave under one passkey gesture (the virtual
// authenticator's signature counter, read before and after) and reach the door stamped `desk`; a reference's body is
// asked of the machine only once its viewer is opened. A Send whose acknowledgement was lost is settled by its query
// after a reload, its hold retired. The session's address opens its cards, or says it is not on this person's cards.
// A Forget in one tab ends the cards another tab follows, their channel with them. What else the sheet's client does (a
// Send held and sent again, a rewritten question, an endpoint without `rl2.sheet-cards`, a write under a forgotten
// pairing, another member in the same browser) is src/cards/'s unit suites'.
//
// The harness is MAWS's own TypeScript, loaded through Vite's module runner as cards.spec.ts loads it.
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test, type Browser, type BrowserContext, type CDPSession, type Page } from '@playwright/test';
import { runnerImport } from 'vite';
import { fixtureSession, SHEET_FIXTURES } from '../../../test/support/sheet-records';
import type { World } from '../test/local/endpoint';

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
const LOST = '5eed0000-0000-4000-8000-0000000000d7';
const OF_B = '5eed0000-0000-4000-8000-0000000000d9';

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

/** The Machine socket the page opened, through a relay this suite holds; while `dropping`, its frames to the page are dropped. */
type Relay = { dropping: boolean };

type Phone = { context: BrowserContext; page: Page; cdp: CDPSession; authenticator: string; relay: Relay };

async function phoneOf(browser: Browser, world: World): Promise<Phone> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const relay: Relay = { dropping: false };
  await page.routeWebSocket(/\/api\/machines\/[^/]+\/socket$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((message) => server.send(message));
    server.onMessage((message) => !relay.dropping && ws.send(message));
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

/** Pairs the browser as M3 pairs it: the code pasted in the Device panel, approved on the Mac. */
async function pair(page: Page, world: World): Promise<void> {
  const pairing = await world.pairing();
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

// ---- The cases ---------------------------------------------------------------------------------------------------------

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
    questionRecord(home, LOST, [question(1)]);
    terminal(world, LOST, 'Lost acknowledgement');
    questionRecord(home, OF_B, [question(1, { question: 'Which way should B’s part go?' })]);
    terminal(world, OF_B, 'B’s terminal', 'idle', [world.B]);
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
    await expect(card(page, 'q1').getByText('Queued. The session may start automatically to pick up your answer.')).toBeVisible({ timeout: 20_000 });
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
    await expect(card(page, 'q2').getByText('Queued. The session may start automatically to pick up your answer.')).toBeVisible({ timeout: 20_000 });
    expect(inboxOf(world.sheet.home, RUN_STOPPED)).toEqual([expect.objectContaining({ kind: 'answer', id: 'q2', picks: ['Way 2b'], by: 'desk' })]);
    expect(await gestures(phone)).toBe(before + 1);
  });

  test('a Send whose acknowledgement was lost is settled by its query after a reload, with no resend and no gesture', async () => {
    await openCards(page, world, LOST);
    await expect(card(page, 'q1')).toBeVisible({ timeout: 20_000 });
    const before = await gestures(phone);
    await card(page, 'q1').getByRole('radio', { name: 'Way 1a' }).click();
    phone.relay.dropping = true;
    await foot(page).getByRole('button', { name: 'Send 1 answer' }).click();
    await until(() => inboxOf(world.sheet.home, LOST).length === 1, 'the answer at the door');
    expect(await gestures(phone)).toBe(before + 1);
    phone.relay.dropping = false;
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

  // Last: it forgets the pairing the cases before it use.
  test('Forget in one tab stops the same session’s cards in another: its subscription ends with its channel, and the tab says why', async () => {
    test.setTimeout(90_000);
    const other = await phone.context.newPage();
    // The channel closes this tab sends, counted in RL1's binary frames (`[u8 open 1 | data 2 | close 3]…`)
    let closes = 0;
    await other.routeWebSocket(/\/api\/machines\/[^/]+\/socket$/, (ws) => {
      const server = ws.connectToServer();
      ws.onMessage((message) => {
        if (typeof message !== 'string' && message[0] === 3) closes += 1;
        server.send(message);
      });
      server.onMessage((message) => ws.send(message));
      ws.onClose(() => server.close());
      server.onClose(() => ws.close());
    });
    await openCards(other, world, TERM);
    await expect(card(other, 'q1')).toBeVisible({ timeout: 20_000 });
    closes = 0;

    await page.goto(world.url);
    await page.getByRole('button', { name: 'Device', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Device' });
    await panel.getByRole('button', { name: 'Forget…' }).click();
    await panel.getByRole('button', { name: 'Forget this device' }).click();
    await expect(panel.getByLabel('Pairing code')).toBeVisible({ timeout: 10_000 });

    await expect(other.getByTestId('channel-cards-forgotten')).toBeVisible({ timeout: 10_000 });
    await expect(sheetOf(other)).toHaveCount(0);
    await until(() => closes > 0, 'the other tab’s channel closed by the page', 10_000);
  });
});
