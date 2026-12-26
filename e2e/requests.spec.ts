// C7's request card end to end (C7 execution document, M2 and Acceptance item 2, the card-page half). The harness's
// `#composer` page mounts the X4 card over the app's real stores and C5's real key dispatcher, in front of C3's replay
// transport: every answer the card gives is a frame the engine host writes, and the replay ends on any write the
// fixture did not record, so a matching `*.resolved` event is the journal's own witness. Probe fixtures replay as
// recorded; the SPEC-derived synthetic requests (test/fixtures/requests) replay behind the handshake prelude
// (test/fixtures/engine/replay-handshake.jsonl), each followed by the response the card must write. One case runs the
// real shell on C5's stub scenario: a card on the floating Overview (⌘0) answers with ⌘Enter on its article.
// The real composer's case (M4's gate) runs in the shell too. The card page needs a harness build: `pnpm e2e:requests`
// builds one and runs this file; under a plain `pnpm build && pnpm e2e` the card-page cases skip and the two shell
// cases run.
// UX wave U1b: the card page's `docked` placement is where the app now draws a session's request: the session's real
// transcript (decision 16), a question's or a plan's form in the row of its call and every other request at the
// transcript's end. A request's keys are its transcript row's (`rowOf`); the composer is never replaced by a request.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { LaunchSpec } from '@shared/engine/launch-spec';
import type { SessionEvent } from '@shared/graph/events';
import type { CardsHarnessApi, HarnessPane } from '../src/renderer/src/harness/composer/api';
import { addressed } from './support/address';
import { consentMessage } from '../src/shared/engine/arrival'; // board ticket 703
import { invoke, launchReady, queueInterruptJournal, recordedBlockJournal, SHEET_DROP_SESSION, SHEET_RING_SESSION, sheetDropJournal, sheetRingJournal, sheetRingRecorded, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { ALLOW_LASTING_KEY, ALLOW_ONCE_KEY, answerByKey, armEarlyPress, DENY_KEY, earlyPress, END_ROW, pastGrace, rowOf, watchPrompts } from './support/request-keys';
import { needsRow, showView, sidebarRow, waitingRow } from './support/sidebar';
import { sessionCards, showSessionCards } from './support/shell';
import { applied, delivered, FAKE_SMINOS, rewriteState, seedRecord, stageOutcome, type StoredState } from '../test/support/sheet-records'; // the question sheet's C5, M4 and M5
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy'; // the question sheet's C5, M4
import { SHEET_RING } from '../src/shared/maws/sheet-ring'; // the question sheet's C5, M4
import { FULL_MAWS_TOOL_SET } from '../src/shared/maws/tool-set'; // the question sheet's C5, M4

// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now.
const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));

const test = base.extend<{ cards: MawsLaunch }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  cards: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the card page needs a harness build (pnpm e2e:requests)');
    const maws = await launchMaws({ env: { MAWS_HARNESS: '1', MAWS_ENGINE_REPLAY: '1' } });
    try {
      await use(maws);
    } finally {
      await maws.cleanup();
    }
  },
});

type CardsWindow = Window & { __maws_cards: CardsHarnessApi; __c7: { batches: { appSessionId: string; events: SessionEvent[] }[] } };

let scratch: string;
test.beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-c7-requests-'));
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

async function openCards(page: Page): Promise<void> {
  await page.evaluate(() => {
    const log = { batches: [] as unknown[] };
    (window as unknown as { __c7: typeof log }).__c7 = log;
    window.maws.on('session.eventBatch', (payload) => log.batches.push(payload));
    location.hash = 'composer';
  });
  await page.waitForFunction(() => (window as unknown as Partial<CardsWindow>).__maws_cards !== undefined);
  await watchPrompts(page);
}

const show = (page: Page, panes: [HarnessPane, HarnessPane]) => page.evaluate((p) => (window as unknown as CardsWindow).__maws_cards.show(p), panes);
const counted = (page: Page) => page.evaluate(() => (window as unknown as CardsWindow).__maws_cards.counted());
const eventsOf = (page: Page, id: string) =>
  page.evaluate((appSessionId) => (window as unknown as CardsWindow).__c7.batches.filter((b) => b.appSessionId === appSessionId).flatMap((b) => b.events), id);
const resolved = async <K extends SessionEvent['kind']>(page: Page, id: string, kind: K) =>
  (await eventsOf(page, id)).filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind);

// The fixture's first recorded human prompt, sent as recorded (the replay holds at it).
function firstPrompt(fixture: string): string {
  for (const line of readFileSync(resolve(REPO_ROOT, fixture), 'utf8').split('\n')) {
    if (!line) continue;
    const row = JSON.parse(line) as { direction: string; frame: { type: string; message?: { content: string } } };
    if (row.direction === 'out' && row.frame.type === 'user') return row.frame.message!.content;
  }
  throw new Error(`${fixture} records no prompt`);
}
async function sendFirstPrompt(page: Page, id: string, fixture: string) {
  value(await invoke(page, 'session.send', { appSessionId: id, content: firstPrompt(fixture) }));
}

// A synthetic request replayed behind the handshake prelude: each `requests` entry is the fixture's frame (its request
// patched, its id suffixed) followed by the response the card must write for it.
function syntheticJournal(name: string, requests: { patch?: (request: Record<string, unknown>) => void; response: Record<string, unknown> }[]): string {
  const handshake = readFileSync(join(REPO_ROOT, 'test/fixtures/engine/replay-handshake.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seq: number });
  const rows: unknown[] = [...handshake];
  let seq = handshake.at(-1)!.seq;
  const at = '2026-09-29T12:00:00.000Z';
  requests.forEach(({ patch, response }, i) => {
    const { frame } = JSON.parse(readFileSync(join(REPO_ROOT, `test/fixtures/requests/${name}.json`), 'utf8')) as { frame: { request_id: string; request: Record<string, unknown> } };
    const requestId = `${frame.request_id}-${i + 1}`;
    patch?.(frame.request);
    rows.push({ seq: ++seq, direction: 'in', at, frame: { ...frame, request_id: requestId } });
    rows.push({ seq: ++seq, direction: 'out', at, frame: { type: 'control_response', response: { subtype: 'success', request_id: requestId, response } } });
  });
  const path = join(scratch, `${name}-${requests.length}-${Date.now()}.jsonl`);
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

const PERMISSION = 'spikes/protocol-probe/fixtures/permission-roundtrip.jsonl';
const QUESTION = 'spikes/protocol-probe/fixtures/question-roundtrip.jsonl';
const questionWithoutPreviews = () => {
  const path = join(scratch, 'question-without-previews.jsonl');
  const rows = readFileSync(join(REPO_ROOT, QUESTION), 'utf8').trim().split('\n');
  writeFileSync(path, rows.map((line) => JSON.stringify(JSON.parse(line, (key, value) => key === 'preview' ? undefined : value))).join('\n') + '\n');
  return path;
};
const DIALOGS = 'spikes/protocol-probe/fixtures/pass2/dialogs.jsonl';
const GRANT = 'spikes/protocol-probe/fixtures/pass2/grant-reapply-start.jsonl';
const unflag = (request: Record<string, unknown>) => delete request.requires_user_interaction;

test('a replayed permission renders at its transcript’s end on the card page, ⌘Enter answers it from its row in the focused pane only', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-permission', PERMISSION);
  await show(page, [{ appSessionId: 'c7-permission', placement: 'docked' }, { counter: true }]);
  await sendFirstPrompt(page, 'c7-permission', PERMISSION); // seq 4; the request is seq 49
  const pane0 = page.getByRole('region', { name: 'pane 0' });
  const frame = pane0.getByRole('group', { name: 'Approval needed' });
  await expect(frame).toBeVisible();
  await expect(pane0.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' }), 'U1b: the prompt stands at the transcript’s end').toBeVisible();
  const row = rowOf(frame);
  // U1a §D: the card opens on what is asked, in place of the tool's name
  await expect(frame.getByRole('heading', { name: 'Run a command' })).toBeVisible();
  await expect(frame.getByRole('heading', { name: 'Bash' })).toHaveCount(0);
  await expect(frame.getByTestId('request-input')).toHaveText('git log --oneline');
  // decision_reason_type rule: once only, so two answer buttons
  const allow = frame.getByRole('button', { name: 'Allow once', exact: true });
  await expect(frame.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  await expect(allow).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Allow for this session' })).toHaveCount(0);
  await expect(frame.getByRole('button', { name: /^Always allow/ })).toHaveCount(0);

  // Past the prompt's first 400 ms, so a key that answers nothing is unbound rather than early: the other pane's keys
  // are that region's (its Enter counts there, and ⌘Enter pressed there answers nothing here), and Enter on the prompt's
  // row answers nothing (a permission prompt is allowed with ⌘Enter).
  await pastGrace(page, frame);
  await page.getByRole('region', { name: 'pane 1' }).getByLabel('counter').focus();
  await page.keyboard.press('Enter');
  expect(await counted(page)).toBe(1);
  await page.keyboard.press(ALLOW_ONCE_KEY);
  await page.waitForTimeout(300);
  expect(await resolved(page, 'c7-permission', 'permission.resolved'), "the other pane's ⌘Enter allows nothing").toEqual([]);
  await row.focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(300);
  expect(await resolved(page, 'c7-permission', 'permission.resolved'), 'Enter allows nothing').toEqual([]);
  await answerByKey(page, { focus: row, control: allow, key: ALLOW_ONCE_KEY, answered: async () => (await resolved(page, 'c7-permission', 'permission.resolved')).length > 0, what: 'c7-permission' });
  await expect.poll(async () => (await resolved(page, 'c7-permission', 'permission.resolved')).map((e) => [e.behavior, e.updatedPermissions])).toEqual([['allow', []]]); // seq 50
  expect(await counted(page), 'the counting pane never saw a key of the card').toBe(1);
  await expect(pane0.locator('[data-request-end]'), 'the end holds nothing once the request is answered').toHaveCount(0); // confirmed at the tool result (seq 53), then retired
  expect(cards.consoleErrors()).toEqual([]);
});

// W4: one question at a time under a pager; the picks live beside the request, so the same item moved from the session's
// transcript (U1b: its form in the row of its call) to a bare inline card resumes at its question; every answer leaves as
// the one reply (seq 138).
test('a question card steps one question at a time, keeps its picks across placements, and submits every answer as the fixture recorded', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-question', QUESTION);
  await show(page, [{ appSessionId: 'c7-question', placement: 'docked' }, null]);
  await sendFirstPrompt(page, 'c7-question', QUESTION);
  const frame = page.getByRole('group', { name: 'Question' });
  await expect(frame).toContainText('1 of 2');
  await expect(frame.getByText('Which fruits do you like?')).toHaveCount(0);
  await frame.getByRole('radio', { name: 'Red' }).click();
  // The option's preview renders inside the sandboxed srcdoc frame under the app's CSP (no `<pre>` fallback needed).
  await expect(page.frameLocator('iframe[title="Preview of Red"]').locator('body')).toContainText('This is a red preview');
  await frame.getByRole('radio', { name: 'Blue' }).click();
  await expect(frame.getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
  await expect(frame).toContainText('1 of 2');
  await frame.getByRole('radio', { name: 'Red' }).click();
  await frame.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(frame).toContainText('2 of 2');
  await frame.getByRole('checkbox', { name: 'Apple' }).click();

  await show(page, [{ appSessionId: 'c7-question', placement: 'inline' }, null]);
  const card = page.locator('[data-request-card]');
  await expect(card).toContainText('2 of 2');
  await expect(card.getByRole('checkbox', { name: 'Apple' })).toHaveAttribute('aria-checked', 'true');
  expect((await card.boundingBox())!.width, 'inline, the card is 480 px wide at most').toBeLessThanOrEqual(480);
  await card.getByRole('checkbox', { name: 'Pear' }).click();
  expect(await resolved(page, 'c7-question', 'question.answered'), 'nothing leaves before Submit').toEqual([]);
  await card.getByRole('button', { name: 'Submit' }).click();
  await expect.poll(async () => (await resolved(page, 'c7-question', 'question.answered')).map((e) => e.answers)).toEqual([
    { 'Which color do you prefer?': 'Red', 'Which fruits do you like?': 'Apple, Pear' }, // seq 138
  ]);
  expect(cards.consoleErrors()).toEqual([]);
});

// W4: the Overview card answers a question from its article: a digit picks, Enter moves on, and Skip on the last
// question sends the reply without it (the replay matches the response by request id and behavior, so the recorded
// question round trip carries the partial reply; the engine reads an absent answer as unanswered).
test('the Overview card steps a question with digits and Enter, and Skip leaves the last question out of the reply', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const journal = questionWithoutPreviews();
  await launchReady(page, 'c7-question-card', journal);
  await show(page, [{ appSessionId: 'c7-question-card', placement: 'card' }, null]);
  await sendFirstPrompt(page, 'c7-question-card', journal);
  const article = page.getByRole('article', { name: 'card c7-question-card' });
  await expect(article).toContainText('1 of 2');
  await article.focus();
  await page.keyboard.press('2');
  await expect(article.getByRole('radio', { name: 'Blue' })).toHaveAttribute('aria-checked', 'true');
  await page.waitForTimeout(250); // beyond the removed auto-advance delay, even without previews
  await expect(article).toContainText('1 of 2');
  await page.keyboard.press('1');
  await expect(article.getByRole('radio', { name: 'Red' })).toHaveAttribute('aria-checked', 'true');
  await page.keyboard.press('2');
  await page.keyboard.press('Enter');
  await expect(article).toContainText('2 of 2');
  await expect(article).toBeFocused();
  await article.getByRole('button', { name: 'Skip' }).click();
  await expect.poll(async () => (await resolved(page, 'c7-question-card', 'question.answered')).map((e) => e.answers)).toEqual([{ 'Which color do you prefer?': 'Blue' }]);
  expect(cards.consoleErrors()).toEqual([]);
});

test("an elicitation form accepts the fixture's content", async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-elicit', DIALOGS);
  await show(page, [{ appSessionId: 'c7-elicit', placement: 'docked' }, null]);
  await sendFirstPrompt(page, 'c7-elicit', DIALOGS); // seq 5; the elicitation is seq 41
  const frame = page.getByRole('group', { name: 'Input requested' });
  await expect(frame.getByText('MAWS probe: pick a color')).toBeVisible();
  await expect(page.locator('[data-request-end]').getByRole('group', { name: 'Input requested' }), 'U1b: a request with no row is at the transcript’s end').toBeVisible();
  await frame.getByRole('textbox', { name: 'Color (required)' }).fill('teal');
  await frame.getByRole('button', { name: 'Accept' }).click();
  await expect.poll(async () => (await resolved(page, 'c7-elicit', 'elicitation.resolved')).map((e) => [e.action, e.content])).toEqual([['accept', { color: 'teal' }]]); // seq 43
  expect(cards.consoleErrors()).toEqual([]);
});

// U1a §D: the request offers a project rule (the engine's localSettings suggestion), so its buttons are Deny, the rule's
// "Always allow in <project>" and Allow once, the file the rule is written to named under them, and "Allow for this
// session" the one entry of the menu on Allow once. Each key is printed on its button and is not part of its name.
test("a session-scoped allow carries the fixture's updatedPermissions", async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-grant', GRANT);
  await show(page, [{ appSessionId: 'c7-grant', placement: 'docked' }, null]);
  await sendFirstPrompt(page, 'c7-grant', GRANT); // seq 5; the request is seq 30
  const frame = page.getByRole('group', { name: 'Approval needed' });
  const deny = frame.getByRole('button', { name: 'Deny', exact: true });
  const always = frame.getByRole('button', { name: 'Always allow in this project', exact: true }); // the harness's session has no project
  const once = frame.getByRole('button', { name: 'Allow once', exact: true });
  await expect(once).toBeVisible();
  await expect(deny).toBeVisible();
  await expect(always).toBeVisible();
  await expect(frame.getByRole('button', { name: 'Allow for this session' }), 'the session scope is the menu’s entry, not a button').toHaveCount(0);
  await expect(frame.getByText('Always allow adds touch granted.txt to .claude/settings.local.json in the project.')).toBeVisible();
  for (const [button, keys, hint] of [[deny, 'Escape', '⎋'], [always, 'Meta+Shift+Enter', '⌘⇧↩'], [once, 'Meta+Enter', '⌘↩']] as const) {
    await expect(button).toHaveAttribute('aria-keyshortcuts', keys);
    await expect(button.locator('kbd')).toHaveText(hint);
  }
  await expect(frame.getByText('Matching touch granted.txt commands'), 'a session scope draws no rule text').toHaveCount(0);

  // a digit picks nothing: there is no scope list
  await pastGrace(page, frame);
  await rowOf(frame).focus();
  await page.keyboard.press('2');
  await page.waitForTimeout(300);
  expect(await resolved(page, 'c7-grant', 'permission.resolved'), 'a digit answers nothing').toEqual([]);

  await frame.getByRole('button', { name: 'More allow options' }).click();
  await page.getByRole('menuitem', { name: 'Allow for this session' }).click();
  await expect
    .poll(async () => (await resolved(page, 'c7-grant', 'permission.resolved')).map((e) => [e.behavior, e.updatedPermissions]))
    .toEqual([['allow', [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'touch granted.txt' }], behavior: 'allow', destination: 'session' }]]]); // seq 32
  expect(cards.consoleErrors()).toEqual([]);
});

// U1a §D (A3): a Read the engine flags nothing on offers the session scope as its third button. ⌘Enter sent inside the
// prompt's first 400 ms answers nothing; ⇧⌘Enter after them gives the scope the third button names.
test('the three keys on their buttons; ⌘Enter inside the first 400 ms answers nothing, ⇧⌘Enter then allows for the session', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await armEarlyPress(page, { frame: `[aria-label="pane 0"] ${END_ROW}`, key: 'Enter', meta: true, after: 100 });
  await launchReady(page, 'c7-keys', syntheticJournal('flagged-read', [{ patch: unflag, response: { behavior: 'allow' } }]));
  await show(page, [{ appSessionId: 'c7-keys', placement: 'docked' }, null]);
  const frame = page.getByRole('region', { name: 'pane 0' }).getByRole('group', { name: 'Approval needed' });
  await expect(frame.getByRole('heading', { name: 'Read a file' })).toBeVisible();
  // the premise first, before anything else reads the prompt: a press that went past the grace may already have
  // answered it, and then the buttons below are gone, so the case would fail on them rather than skip
  const early = await earlyPress(page);
  expect(early.focused, 'the early ⌘Enter went to the prompt’s row holding the focus').toBe(true);
  // the premise, not a bound: a loaded page that delivered the press past the grace (with a frame's margin) stages
  // nothing this scene can read, so the case skips rather than fails (the gate guard's form for a staging window)
  test.skip(early.after >= 350, `the early ⌘Enter went ${Math.round(early.after)} ms after the prompt was drawn, past the grace it tests`);
  const lasting = frame.getByRole('button', { name: 'Allow for this session', exact: true });
  for (const [name, keys, hint] of [['Deny', 'Escape', '⎋'], ['Allow for this session', 'Meta+Shift+Enter', '⌘⇧↩'], ['Allow once', 'Meta+Enter', '⌘↩']] as const) {
    const button = frame.getByRole('button', { name, exact: true });
    await expect(button).toHaveAttribute('aria-keyshortcuts', keys);
    await expect(button.locator('kbd')).toHaveText(hint);
  }
  await page.waitForTimeout(300);
  expect(await resolved(page, 'c7-keys', 'permission.resolved'), 'a key inside the first 400 ms answers nothing').toEqual([]);
  await answerByKey(page, { focus: rowOf(frame), control: lasting, key: ALLOW_LASTING_KEY, answered: async () => (await resolved(page, 'c7-keys', 'permission.resolved')).length > 0, what: 'c7-keys' });
  await expect
    .poll(async () => (await resolved(page, 'c7-keys', 'permission.resolved')).map((e) => [e.behavior, e.updatedPermissions]))
    .toEqual([['allow', [{ type: 'addRules', rules: [{ toolName: 'Read' }], behavior: 'allow', destination: 'session' }]]]);
  expect(cards.consoleErrors()).toEqual([]);
});

// U1a §D (A3, decision 17): a chord held down answers the prompt it was pressed at and not the one that takes its place,
// however long it is held: its key repeats reach no request handler. Released and pressed again, it answers the second.
// UX wave U1b: the prompts stand at the end of the session's transcript above its composer, as they do in the product.
// The second arrives only once the first is answered. The keyboard stays where the prompts' keys reach (§F): on the end
// row when it stays, or back in the session's composer when the row left between the two (§E's focus return).
test('a held ⌘Enter answers the first of two queued prompts and never the second; pressed again, it answers the second', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const allowed = { patch: unflag, response: { behavior: 'allow' } };
  await launchReady(page, 'c7-held', syntheticJournal('flagged-read', [allowed, allowed]));
  await show(page, [{ composer: 'c7-held', transcript: true }, null]);
  const pane = page.getByRole('region', { name: 'pane 0' });
  const frame = pane.getByRole('group', { name: 'Approval needed' });
  const answers = async () => (await resolved(page, 'c7-held', 'permission.resolved')).length;
  await pastGrace(page, frame);
  const firstId = await frame.getAttribute('data-request-card');
  await rowOf(frame).focus();
  await page.keyboard.down('Meta');
  await page.keyboard.down('Enter');
  await expect.poll(answers, { message: 'the held chord answered the first prompt' }).toBe(1);
  const second = pane.locator(`[data-request-card]:not([data-request-card="${firstId}"])`);
  const allow = second.getByRole('button', { name: 'Allow once', exact: true });
  await expect(allow).toBeEnabled();
  const keyboard = () =>
    page.evaluate(() => {
      const held = document.activeElement;
      if (held === null || held === document.body) return 'nothing';
      if (held.matches('.transcript-row') && held.querySelector('[data-request-end]') !== null) return 'the end row';
      return held.closest('[data-key-sink="composer"]') !== null ? 'the composer' : held.outerHTML.slice(0, 120);
    });
  await expect.poll(keyboard, { message: 'the keyboard stays where the prompt’s keys reach' }).toMatch(/^(the end row|the composer)$/);
  await pastGrace(page, second);
  for (let k = 0; k < 10; k++) {
    await page.keyboard.down('Enter'); // a key repeat: Playwright marks every down of a key already held as one
    await page.waitForTimeout(50);
  }
  expect(await answers(), 'a key repeat answers nothing, past the second prompt’s 400 ms').toBe(1);
  await page.keyboard.up('Enter');
  // a fresh press answers the second: pressed again only while it still shows its control, as answerByKey presses
  await expect(async () => {
    if ((await answers()) < 2 && (await allow.isEnabled({ timeout: 500 }).catch(() => false))) {
      await page.keyboard.down('Enter');
      await page.keyboard.up('Enter');
    }
    expect(await answers(), 'a fresh press answers the second prompt').toBe(2);
  }).toPass({ timeout: 15_000 });
  await page.keyboard.up('Meta');
  expect(cards.consoleErrors()).toEqual([]);
});

test('the Overview card answers with focus on its article and the hover card answers by its own controls', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-read-card', syntheticJournal('flagged-read', [{ patch: unflag, response: { behavior: 'allow' } }]));
  await launchReady(page, 'c7-read-hover', syntheticJournal('flagged-read', [{ patch: unflag, response: { behavior: 'allow' } }]));
  await show(page, [
    { appSessionId: 'c7-read-card', placement: 'card' },
    { appSessionId: 'c7-read-hover', placement: 'hover' },
  ]);
  const article = page.getByRole('article', { name: 'card c7-read-card' });
  await expect(article.getByTestId('request-input')).toHaveText('/tmp/maws-c7-scratch/README.md');
  await answerByKey(page, {
    focus: article,
    control: article.getByRole('button', { name: 'Allow once', exact: true }),
    key: ALLOW_ONCE_KEY,
    answered: async () => (await resolved(page, 'c7-read-card', 'permission.resolved')).length > 0,
    what: 'c7-read-card',
  });
  await expect.poll(async () => (await resolved(page, 'c7-read-card', 'permission.resolved')).map((e) => e.behavior)).toEqual(['allow']);
  // U1a §C: an answered request is drawn nowhere, and no "Answered" line stands in its place
  await expect(article.locator('[data-request-card]')).toHaveCount(0);
  await expect(article.getByText('Answered')).toHaveCount(0);

  const hover = page.getByRole('dialog', { name: 'hover c7-read-hover' });
  const allow = hover.getByRole('button', { name: 'Allow once', exact: true });
  await allow.focus();
  await page.keyboard.press('Enter'); // a key-synthesised click answers nothing
  await page.waitForTimeout(300);
  expect(await resolved(page, 'c7-read-hover', 'permission.resolved')).toEqual([]);
  await allow.click();
  await expect.poll(async () => (await resolved(page, 'c7-read-hover', 'permission.resolved')).map((e) => e.behavior)).toEqual(['allow']);
  expect(cards.consoleErrors()).toEqual([]);
});

// U1a §H (A14): away from its pane a waiting permission may always be denied, and allowed once only when it is a
// read-only tool or a shell command the surface shows whole. On the hover card, a file change offers Deny alone and a
// short command both, each answered by a click.
test('the hover card denies a file change and allows a short command once, by click', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const command = (request: Record<string, unknown>) => {
    unflag(request);
    Object.assign(request, { tool_name: 'Bash', display_name: 'Bash', input: { command: 'ls docs' }, description: 'List the notes folder' });
  };
  await launchReady(page, 'c7-hover-edit', syntheticJournal('edit-permission', [{ response: { behavior: 'deny' } }]));
  await launchReady(page, 'c7-hover-command', syntheticJournal('flagged-read', [{ patch: command, response: { behavior: 'allow' } }]));
  await show(page, [
    { appSessionId: 'c7-hover-edit', placement: 'hover' },
    { appSessionId: 'c7-hover-command', placement: 'hover' },
  ]);
  const edit = page.getByRole('dialog', { name: 'hover c7-hover-edit' });
  const shell = page.getByRole('dialog', { name: 'hover c7-hover-command' });
  await expect(edit.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  expect(await edit.getByRole('button').allTextContents(), 'a file change: Deny alone').toEqual(['Open session', 'Deny']);
  await expect(shell.getByRole('button', { name: 'Allow once', exact: true })).toBeVisible();
  expect(await shell.getByRole('button').allTextContents(), 'a short command: Allow once and Deny').toEqual(['Open session', 'Deny', 'Allow once']);

  await edit.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect.poll(async () => (await resolved(page, 'c7-hover-edit', 'permission.resolved')).map((e) => e.behavior)).toEqual(['deny']);
  await shell.getByRole('button', { name: 'Allow once', exact: true }).click();
  await expect.poll(async () => (await resolved(page, 'c7-hover-command', 'permission.resolved')).map((e) => [e.behavior, e.updatedPermissions])).toEqual([['allow', []]]);
  expect(cards.consoleErrors()).toEqual([]);
});

test('a Read request flagged requires_user_interaction offers no quick approval anywhere', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-flagged', syntheticJournal('flagged-read', [{ response: { behavior: 'deny' } }]));
  await show(page, [
    { appSessionId: 'c7-flagged', placement: 'docked' },
    { appSessionId: 'c7-flagged', placement: 'hover' },
  ]);
  // pane 0 holds the session's transcript, the prompt at its end; the hover card in pane 1 is a group named for the kind too ("Approval needed: Read", or the kind alone while unread)
  const frame = page.getByRole('region', { name: 'pane 0' }).getByRole('group', { name: 'Approval needed', exact: true });
  await expect(frame.getByText('MAWS can’t show this prompt · answer it in a terminal, or deny')).toBeVisible(); // the word cut (C93)
  await expect(frame.getByRole('button', { name: /^Allow/ })).toHaveCount(0);
  const hover = page.getByRole('dialog', { name: 'hover c7-flagged' });
  // U1a §H: a flagged request can be denied from outside its pane, never allowed
  await expect(hover.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
  expect(await hover.getByRole('button').allTextContents()).toEqual(['Open session', 'Deny']);
  await expect(hover.getByRole('group', { name: 'Approval needed: Read' })).toBeVisible();

  await pastGrace(page, frame);
  await rowOf(frame).focus();
  for (const key of [ALLOW_ONCE_KEY, ALLOW_LASTING_KEY, 'Enter', '1']) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  expect(await resolved(page, 'c7-flagged', 'permission.resolved'), '⌘Enter, ⇧⌘Enter, Enter and digits approve nothing').toEqual([]);
  // Esc denies as usual
  await answerByKey(page, { focus: rowOf(frame), control: frame.getByRole('button', { name: 'Deny', exact: true }), key: DENY_KEY, answered: async () => (await resolved(page, 'c7-flagged', 'permission.resolved')).length > 0, what: 'c7-flagged' });
  await expect.poll(async () => (await resolved(page, 'c7-flagged', 'permission.resolved')).map((e) => e.behavior)).toEqual(['deny']);
  expect(cards.consoleErrors()).toEqual([]);
});

// L114: each answer waits on the harness's event stream, never on what a card shows. The n-th `dialog.requested` of
// the session names the request; main's attention item for it names its card (`data-request-card`); the key goes to
// that card's transcript row (U1b: at the transcript's end) while its control is enabled, and the answer is the request's
// `dialog.resolved` on the stream.
// The key is pressed again only while the card shows its control enabled: the card binds its keys in an effect after
// the render that shows it, so a key can land before them, and a key it takes disables the control before the press
// returns (`submit` sets `answering` in the key's handler), so a taken key is never repeated, and never reaches the
// next request's card (which is drawn only after this one's answer). Every locator read in the loop has a short timeout,
// so a card mid-render is read again rather than waited on. A failure of the case prints the sessions' dialog events
// and attention items, so the gate's log keeps what the next group's run would sweep.
async function answerDialog(page: Page, pane: Locator, appSessionId: string, n: number, control: string, key: 'Enter' | 'Escape'): Promise<void> {
  const requested = () => resolved(page, appSessionId, 'dialog.requested');
  await expect.poll(async () => (await requested()).length, { message: `${appSessionId}: dialog request ${n} on the event stream` }).toBeGreaterThanOrEqual(n);
  const { requestId } = (await requested())[n - 1];
  let itemId: string | undefined;
  await expect
    .poll(async () => (itemId = value(await invoke(page, 'attention.list', undefined)).find((i) => i.request.requestId === requestId)?.id), {
      message: `${appSessionId}: main's attention item for request ${requestId}`,
    })
    .toBeDefined();
  const cardSelector = `[data-request-card="${await addressed(page, itemId!)}"]`; // P5 O6 M2: the page renders the item's address
  const frame = pane.locator(END_ROW).filter({ has: page.locator(cardSelector) }); // `has` is relative to the row
  const button = frame.locator(cardSelector).getByRole('button', { name: control, exact: true });
  const answered = async () => (await resolved(page, appSessionId, 'dialog.resolved')).some((e) => e.requestId === requestId);
  await expect(button, `${appSessionId}: request ${n}'s card at the end with ${control}`).toBeEnabled();
  await expect(async () => {
    if (await answered()) return;
    if (await button.isEnabled({ timeout: 500 }).catch(() => false)) {
      await frame.focus({ timeout: 1_000 });
      await page.keyboard.press(key);
    }
    expect(await answered(), `${appSessionId}: request ${n} answered by ${key}`).toBe(true);
  }).toPass({ timeout: 15_000 });
}

test('the two declared dialogs answer with the pinned result strings', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const completed = { behavior: 'completed' };
  await launchReady(page, 'c7-refusal', syntheticJournal('refusal-fallback-dialog', [{ response: completed }, { response: completed }]));
  await launchReady(page, 'c7-auto', syntheticJournal('auto-mode-fallback-dialog', [{ response: completed }, { response: completed }]));
  await show(page, [
    { appSessionId: 'c7-refusal', placement: 'docked' },
    { appSessionId: 'c7-auto', placement: 'docked' },
  ]);
  const results = async (id: string) => (await resolved(page, id, 'dialog.resolved')).map((e) => [e.behavior, e.result]);
  const context = async () => {
    const dialogs = async (id: string) => (await eventsOf(page, id)).filter((e) => e.kind.startsWith('dialog.')).map((e) => JSON.stringify(e));
    const items = value(await invoke(page, 'attention.list', undefined)).filter((i) => i.appSessionId.startsWith('c7-'));
    return { refusal: await dialogs('c7-refusal'), auto: await dialogs('c7-auto'), attention: items.map((i) => [i.id, i.appSessionId, i.kind, i.state, i.request.requestId]) };
  };

  try {
    const refusal = page.getByRole('region', { name: 'pane 0' });
    await answerDialog(page, refusal, 'c7-refusal', 1, 'Retry with claude-sonnet-5', 'Enter');
    await expect.poll(() => results('c7-refusal'), { message: 'c7-refusal: Enter retries' }).toEqual([['completed', 'retry_fallback']]);
    await answerDialog(page, refusal, 'c7-refusal', 2, 'Cancel', 'Escape');
    await expect
      .poll(() => results('c7-refusal'), { message: 'c7-refusal: Escape cancels the second request' })
      .toEqual([
        ['completed', 'retry_fallback'],
        ['completed', 'cancelled'],
      ]);

    const auto = page.getByRole('region', { name: 'pane 1' });
    await answerDialog(page, auto, 'c7-auto', 1, 'Continue', 'Enter');
    await expect.poll(() => results('c7-auto'), { message: 'c7-auto: Enter continues' }).toEqual([['completed', 'continue']]);
    await answerDialog(page, auto, 'c7-auto', 2, 'Stop', 'Escape');
    await expect
      .poll(() => results('c7-auto'), { message: 'c7-auto: Escape stops the second request' })
      .toEqual([
        ['completed', 'continue'],
        ['completed', 'interrupt'],
      ]);
    expect(cards.consoleErrors(), 'no console error in the card page').toEqual([]);
  } catch (error) {
    console.log(`[L114 context] ${JSON.stringify(await context().catch((e: unknown) => String(e)))}`);
    throw error;
  }
});

// UX wave U1b (decision 14): a request MAWS cannot answer is in the session's list all the same, so it is a card at the
// transcript's end, saying so, with nothing that answers: its own row's keys answer nothing.
test('an undeclared dialog kind is a card at the transcript’s end, pending and unanswered', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  // The response row is what the card must never write: the replay would match it only if the card answered.
  await launchReady(page, 'c7-undeclared', syntheticJournal('undeclared-dialog', [{ response: { behavior: 'cancelled' } }]));
  await show(page, [{ appSessionId: 'c7-undeclared', placement: 'docked' }, null]);
  const pane = page.getByRole('region', { name: 'pane 0' });
  await expect(pane.getByRole('heading', { name: 'cost_threshold' })).toBeVisible();
  await expect(pane.getByText('MAWS can’t answer this prompt; it will time out')).toBeVisible(); // the word cut (C114)
  const card = pane.locator('[data-request-end]').getByRole('group', { name: 'Dialog' });
  await expect(card, 'the card stands at the transcript’s end').toBeVisible();
  await expect(card.getByRole('button'), 'with no control that answers').toHaveCount(0);
  await rowOf(card).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  expect(await resolved(page, 'c7-undeclared', 'dialog.resolved')).toEqual([]);
  expect(value(await invoke(page, 'attention.list', undefined)).filter((i) => i.appSessionId === 'c7-undeclared').map((i) => [i.kind, i.state])).toEqual([['dialog', 'pending']]);
  expect(cards.consoleErrors()).toEqual([]);
});

// The real shell on C5's stub scenario: the Overview (⌘0) shows the card, whose article holds focus, and ⌘Enter answers
// the card's request there (the stub delivers it, and the card's request and the dock badge's count go).
test('the Overview card answers with ⌘Enter on its article', async () => {
  const shell = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: 'stub:test/fixtures/shell/nine-sessions.json', MAWS_SCENARIO_CLOCK: 'manual' } });
  try {
    const { app, page } = shell;
    const fix = 'Fix sidebar drag';
    await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 10_000 });
    // ⌘0 (View › Overview), once the page has registered it: the item is disabled until then
    const openOverview = () =>
      app.evaluate(({ Menu }) => {
        const item = Menu.getApplicationMenu()?.getMenuItemById('tab.overview');
        if (!item?.enabled) return false;
        item.click();
        return true;
      });
    await expect.poll(openOverview, { message: 'View › Overview is enabled' }).toBe(true);
    await expect(page.locator('[data-region="main"]').getByRole('dialog', { name: 'Overview' })).toBeVisible();
    const card = page.locator('[data-region="main"]').getByRole('article', { name: fix });
    const allow = card.getByRole('button', { name: 'Allow once', exact: true });
    await expect(allow).toBeVisible(); // C7's card, not C5's preview
    const badge = () => app.evaluate(({ app }) => app.dock?.getBadge());
    expect(await badge()).toBe('3');
    await answerByKey(page, { focus: card, control: allow, key: ALLOW_ONCE_KEY, answered: async () => (await card.locator('[data-request-card]').count()) === 0, what: fix });
    await expect(card.locator('[data-request-card]')).toHaveCount(0);
    await expect.poll(badge).toBe('2');
    expect(shell.consoleErrors()).toEqual([]);
  } finally {
    await shell.cleanup();
  }
});

// The real composer's gate (C7 execution document, M4, moved from M2): the shell itself, not the card page, over C3's
// replay and outside C5's stub scenario (which answers `session.answer` itself). The two sessions are discovered as
// records from scratch transcripts under the launch's own CLAUDE_CONFIG_DIR (M3's route; main is unchanged), and each
// replay launches under its record's app id, so C4 applies C3's status to the record and the pane shows the composer.
// The left pane holds the permission session, the right one a session counting through a slow turn; the split opens
// after the first composer mounted, so registration order runs against focus. UX wave U1b (acceptance 1 and 2): the
// prompt stands at the end of the session's transcript and the composer stays beside it, its editor keeping the focus
// it had; ⌘Enter from that empty editor answers the prompt, as it does from the prompt's own row.
test('the real composer stays beside the card at the transcript’s end, and ⌘Enter from its empty editor answers it', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-c7-gate-')));
  const repo = join(root, 'repo');
  const config = join(root, 'claude-config');
  mkdirSync(repo);
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const titles = ['gate permission session', 'gate counting session'];
  const engineIds = titles.map((title) => {
    const sessionId = randomUUID();
    const row = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: title }, uuid: randomUUID(), timestamp: '2026-09-29T10:00:00.000Z', cwd: repo, sessionId, version: '2.1.283' };
    writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify(row)}\n`);
    return sessionId;
  });
  const shell = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
  try {
    const { app, page } = shell;
    await page.evaluate(() => {
      const log = { batches: [] as unknown[] };
      (window as unknown as { __c7: typeof log }).__c7 = log;
      window.maws.on('session.eventBatch', (payload) => log.batches.push(payload));
    });
    let ids: string[] = [];
    await expect
      .poll(async () => {
        const { sessions } = value(await invoke(page, 'session.list', {}));
        ids = engineIds.map((engineId) => sessions.find((s) => s.engineSessionId === engineId)?.appId ?? '');
        return ids.every((id) => id !== '');
      })
      .toBe(true);
    const [permissionId, countingId] = ids;
    await launchReady(page, permissionId, PERMISSION, { cwd: repo });
    await launchReady(page, countingId, queueInterruptJournal(root, 'gate'), { cwd: repo });

    // A launched replay reports the fixture's engine session id, so the record keeps its app id but no longer its
    // title (C4 files the transcript under a record of its own again): the rows are found by app id.
    // Session tabs (2026-12-22), Bindings 4 and 5: a plain click goes to a session's own space, ⌘-click opens its live
    // conversation as a tab of the space shown
    const openRow = async (id: string, opts: { here?: boolean } = {}) => (await sidebarRow(page, { appSessionId: id })).click(opts.here ? { modifiers: ['Meta'] } : {});
    const main = page.locator('[data-region="main"]');
    const left = main.locator('[data-pane="0"]');
    const right = main.locator('[data-pane="1"]');
    const message = (paneLocator: typeof left) => paneLocator.getByRole('textbox', { name: 'Message' });
    await openRow(permissionId);
    await expect(message(left)).toBeVisible();
    await openRow(countingId, { here: true });
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('pane.split')?.click());
    await expect(right.locator(`[data-composer="${await addressed(page, countingId)}"]`)).toBeVisible();
    await expect(left.locator(`[data-composer="${await addressed(page, permissionId)}"]`), 'the space’s own chat, left of it').toBeVisible();

    // the right pane's session is busy with a slow turn
    await message(right).click();
    await page.keyboard.type('Count to 30 slowly. For each number use a separate Bash call sleep 1; echo NUMBER. Start now.');
    await page.keyboard.press('Enter');
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: countingId })).turn).not.toBeNull();

    // the left one sends the fixture's prompt from its composer, and the permission card stands at its transcript's end
    await watchPrompts(page);
    await message(left).click();
    await page.keyboard.type(firstPrompt(PERMISSION));
    await page.keyboard.press('Enter');
    const frame = left.getByRole('group', { name: 'Approval needed' });
    await expect(frame).toBeVisible();
    await expect(frame.getByTestId('request-input')).toHaveText('git log --oneline');
    // decision_reason_type rule: two answer buttons
    const allow = frame.getByRole('button', { name: 'Allow once', exact: true });
    await expect(frame.getByRole('button', { name: 'Deny', exact: true })).toBeVisible();
    await expect(allow).toBeVisible();
    await expect(frame.getByRole('button', { name: 'Allow for this session' })).toHaveCount(0);
    await expect(frame.getByRole('button', { name: /^Always allow/ })).toHaveCount(0);
    await expect(left.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' }), 'at the transcript’s end').toBeVisible();
    await expect(message(left), 'the composer is not replaced').toBeVisible();
    await expect(message(left), 'nothing took the focus from the editor').toBeFocused();
    await expect(left.getByText('Composer paused'), 'nothing says the composer is paused').toHaveCount(0);

    // Enter, ⌘Enter and ⌘. in the other pane's editor are that pane's: the card is not answered, the counting turn stops
    // (pressed past the prompt's first 400 ms, so a ⌘Enter that reached the card would answer it)
    await pastGrace(page, frame);
    await message(right).click();
    await page.keyboard.press('Enter');
    await page.keyboard.press(ALLOW_ONCE_KEY);
    await page.keyboard.type('typing when I stop');
    await page.keyboard.press('Meta+.');
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: countingId })).turn).toBeNull();
    expect(await resolved(page, permissionId, 'permission.resolved')).toEqual([]);
    expect(value(await invoke(page, 'session.status', { appSessionId: permissionId })).process, 'no interrupt reached the permission session').toBe('ready');

    // ⌘Enter from the session's own empty editor answers it; the editor keeps the focus
    await answerByKey(page, { focus: message(left), control: allow, key: ALLOW_ONCE_KEY, answered: async () => (await resolved(page, permissionId, 'permission.resolved')).length > 0, what: 'the gate permission session' });
    await expect.poll(async () => (await resolved(page, permissionId, 'permission.resolved')).map((e) => [e.behavior, e.updatedPermissions])).toEqual([['allow', []]]); // seq 50
    await expect(message(left)).toBeVisible();
    await expect(message(left)).toBeFocused();
    await expect(frame).toHaveCount(0);

    // ⌘. from this editor now resolves this pane's session: idle, so nothing is written (an unrecorded interrupt would end its replay)
    await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: permissionId })).turn).toBeNull();
    await page.keyboard.press('Meta+.');
    await page.waitForTimeout(300);
    expect(value(await invoke(page, 'session.status', { appSessionId: permissionId })).process).toBe('ready');
    expect(shell.consoleErrors()).toEqual([]);
  } finally {
    await shell.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});

// ---- UX wave U1a: the scenes of M7 ---------------------------------------------------------------------------------

// A plan the replay raises behind the handshake prelude, from a session the prelude starts in Auto: a status frame moves
// it into Plan, so the engine host knows the mode before the plan (`prePlanMode`). The plan's answer is matched by its
// behaviour (the replay's rule), whatever mode it names.
function planJournal(): string {
  const handshake = readFileSync(join(REPO_ROOT, 'test/fixtures/engine/replay-handshake.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seq: number });
  let seq = handshake.at(-1)!.seq;
  const at = '2026-11-13T12:00:00.000Z';
  const requestId = 'req-plan-next-mode-1';
  const rows: unknown[] = [
    ...handshake,
    { seq: ++seq, direction: 'in', at, frame: { type: 'system', subtype: 'status', status: null, permissionMode: 'plan', uuid: randomUUID() } },
    { seq: ++seq, direction: 'in', at, frame: { type: 'control_request', request_id: requestId, request: { subtype: 'can_use_tool', tool_name: 'ExitPlanMode', display_name: 'ExitPlanMode', input: { plan: '1. Add the release note.\n2. Bump the version.' }, tool_use_id: 'toolu_plan_next_mode_1' } } },
    { seq: seq + 1, direction: 'out', at, frame: { type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { behavior: 'allow' } } } },
  ];
  const path = join(scratch, `plan-next-mode-${Date.now()}.jsonl`);
  writeFileSync(path, rows.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

// U1a §F (A12): the plan's primary button names the mode the session goes back to (the one before Plan), and its menu
// the other modes an approved plan may name, each sending its own.
test('a replayed plan: Implement names the mode before Plan, and its menu implements in another mode', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  await launchReady(page, 'c7-plan', planJournal());
  await show(page, [{ appSessionId: 'c7-plan', placement: 'docked' }, null]);
  const frame = page.getByRole('group', { name: 'Plan review' });
  await expect(frame.getByRole('button', { name: 'Implement · Auto', exact: true }), 'the mode before Plan, under this build’s engine host').toBeVisible();
  await frame.getByRole('button', { name: 'More implement options' }).click();
  await expect(page.getByRole('menuitem')).toHaveText(['Implement · Manual', 'Implement · Accept edits']); // PLAN_NEXT_MODES, never Plan or the button's own
  await page.getByRole('menuitem', { name: 'Implement · Accept edits' }).click();
  await expect.poll(async () => (await resolved(page, 'c7-plan', 'plan.resolved')).map((e) => e.outcome)).toEqual(['implement']);
  // The replay matches an answer by its request and behaviour alone, so the mode is read where the host wrote it: the
  // session's journal holds the allow as sent, with the terminal's own setMode update naming the mode picked
  const { journalPath } = value(await invoke(page, 'session.status', { appSessionId: 'c7-plan' }));
  const sent = () =>
    readFileSync(journalPath, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line) as { direction: string; frame: { type: string; response?: { request_id?: string; response?: Record<string, unknown> } } })
      .filter((row) => row.direction === 'out' && row.frame.type === 'control_response' && row.frame.response?.request_id === 'req-plan-next-mode-1')
      .map((row) => row.frame.response!.response);
  await expect
    .poll(sent, { message: 'the plan answer as written' })
    .toEqual([expect.objectContaining({ behavior: 'allow', updatedPermissions: [{ type: 'setMode', mode: 'acceptEdits', destination: 'session' }] })]);
  expect(cards.consoleErrors()).toEqual([]);
});

// U1a §E (A10): a double-click on a single-choice option picks it and goes on, as Next does.
test('a double-click on a single-choice option of the stepper picks it and goes to the next question', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const journal = questionWithoutPreviews();
  await launchReady(page, 'c7-double', journal);
  await show(page, [{ appSessionId: 'c7-double', placement: 'docked' }, null]);
  await sendFirstPrompt(page, 'c7-double', journal);
  const frame = page.getByRole('group', { name: 'Question' });
  await expect(frame).toContainText('1 of 2');
  await frame.getByRole('radio', { name: 'Blue' }).dblclick();
  await expect(frame).toContainText('2 of 2');
  expect(await resolved(page, 'c7-double', 'question.answered'), 'nothing leaves before the last question').toEqual([]);
  expect(cards.consoleErrors()).toEqual([]);
});

// The real shell over C3's replay with `titles` sessions in one scratch repository, each discovered as a record from a
// scratch transcript under the launch's own CLAUDE_CONFIG_DIR (the gate's way, above), so the files service knows the
// session's folder and the sidebar, its Needs attention list and the dock badge read it as any session's.
async function discoveredShell(titles: string[], files: Record<string, string> = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-u1a-requests-')));
  const repo = join(root, 'repo');
  const config = join(root, 'claude-config');
  mkdirSync(join(repo, 'src'), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(repo, path), text);
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const engineIds = titles.map((title) => {
    const sessionId = randomUUID();
    const row = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: title }, uuid: randomUUID(), timestamp: '2026-11-13T10:00:00.000Z', cwd: repo, sessionId, version: '2.1.283' };
    writeFileSync(join(project, `${sessionId}.jsonl`), `${JSON.stringify(row)}\n`);
    return sessionId;
  });
  const shell = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
  const { page } = shell;
  await page.evaluate(() => {
    const log = { batches: [] as unknown[] };
    (window as unknown as { __c7: typeof log }).__c7 = log;
    window.maws.on('session.eventBatch', (payload) => log.batches.push(payload));
  });
  let ids: string[] = [];
  await expect
    .poll(async () => {
      const { sessions } = value(await invoke(page, 'session.list', {}));
      ids = engineIds.map((engineId) => sessions.find((s) => s.engineSessionId === engineId)?.appId ?? '');
      return ids.every((id) => id !== '');
    })
    .toBe(true);
  const left = page.locator('[data-region="main"] [data-pane="0"]');
  const open = async (id: string) => {
    await (await sidebarRow(page, { appSessionId: id })).click();
    await expect(left.locator(`[data-composer="${await addressed(page, id)}"]`)).toBeVisible();
    await page.mouse.move(700, 20); // off the row: its hover card would stand over the pane's prompt
  };
  const dispose = async () => {
    await shell.cleanup();
    rmSync(root, { recursive: true, force: true });
  };
  return { shell, repo, ids, left, open, dispose };
}

// The permission round trip cut before the command's result: the replay holds there as an engine whose command runs on.
function resultNeverComes(): string {
  const rows = readFileSync(join(REPO_ROOT, PERMISSION), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { direction: string; frame: { type: string } });
  const answer = rows.findIndex((r) => r.direction === 'out' && r.frame.type === 'control_response');
  const result = rows.findIndex((r, i) => i > answer && r.direction === 'in' && r.frame.type === 'user');
  expect(answer, 'the fixture records the permission’s answer').toBeGreaterThan(0);
  expect(result, 'and the command’s result after it').toBeGreaterThan(answer);
  const path = join(scratch, `permission-result-never-comes-${Date.now()}.jsonl`);
  writeFileSync(path, rows.slice(0, result).map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

// U1a A1: a request stops waiting at its answer. Allowed once, a command whose result never comes leaves nothing to
// answer anywhere, while the session works on. UX wave U1b: the card stood at the transcript's end and the call's own row
// read "Waiting for your approval"; the composer stood beside it the whole time.
test('an allowed command whose result never comes: no card, no "Answered", the composer and Stop there, the session running, out of Needs attention and the badge', async () => {
  const scene = await discoveredShell(['a command that runs on']);
  try {
    const { shell, left, open, ids } = scene;
    const { app, page } = shell;
    const [id] = ids as [string];
    const journal = resultNeverComes();
    await launchReady(page, id, journal, { cwd: scene.repo });
    await open(id);
    const message = left.getByRole('textbox', { name: 'Message' });
    await message.click();
    await page.keyboard.type(firstPrompt(PERMISSION));
    await page.keyboard.press('Enter');
    const frame = left.getByRole('group', { name: 'Approval needed' });
    await expect(frame).toBeVisible();
    await expect(left.getByText(/^Waiting for your approval: /).first(), 'the call says it waits, on its row or its run’s line').toBeVisible();
    await expect(message, 'the composer stands beside the prompt').toBeVisible();
    const badge = () => app.evaluate(({ app }) => app.dock?.getBadge() ?? '');
    await expect.poll(badge, { message: 'the dock badge counts the waiting request' }).not.toBe('');
    const before = Number(await badge());
    await showView(page, 'Attention');
    await expect(waitingRow(page, await addressed(page, id), 'Needs approval'), 'under Needs attention').toHaveCount(1);

    await frame.getByRole('button', { name: 'Allow once', exact: true }).click();
    await expect.poll(async () => (await resolved(page, id, 'permission.resolved')).map((e) => e.behavior)).toEqual(['allow']);
    await expect(left.locator('[data-request-card]'), 'no card from the click').toHaveCount(0);
    await expect(frame).toHaveCount(0);
    await expect(left.getByText(/^Answered/), 'no "Answered" line in the pane').toHaveCount(0);
    await expect(left.getByText(/^Waiting for your approval: /), 'the call no longer says it waits').toHaveCount(0);
    await expect(message, 'the composer is there').toBeVisible();
    await expect(left.locator('[data-composer]').getByRole('button', { name: 'Stop', exact: true }), 'and Stop, the turn running on').toBeVisible();
    expect(value(await invoke(page, 'session.status', { appSessionId: id as never })).turn, 'the command’s result never came').not.toBeNull();
    await expect(needsRow(page, await addressed(page, id)), 'Needs attention does not list it').toHaveCount(0);
    const running = await sidebarRow(page, { appSessionId: id });
    await expect(running, 'its place is Working').toHaveAttribute('data-place', 'working');
    await expect(running.getByRole('img', { name: 'Running' }), 'and its mark says that it runs').toBeVisible();
    await expect.poll(badge, { message: 'the badge is one lower' }).toBe(before - 1 === 0 ? '' : String(before - 1));
    expect(shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

// A synthetic file prompt behind the handshake prelude (the edit fixture's frame, its input replaced); the replay holds
// at its answer, which no scene here gives.
function filePromptJournal(name: string, tool: 'Edit' | 'Write', input: Record<string, unknown>): string {
  const handshake = readFileSync(join(REPO_ROOT, 'test/fixtures/engine/replay-handshake.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { seq: number });
  const { frame } = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/requests/edit-permission.json'), 'utf8')) as { frame: { request_id: string; request: Record<string, unknown> } };
  Object.assign(frame.request, { tool_name: tool, display_name: tool, input, tool_use_id: `toolu_${name}` });
  const path = join(scratch, `${name}-${Date.now()}.jsonl`);
  writeFileSync(path, [...handshake, { seq: handshake.at(-1)!.seq + 1, direction: 'in', at: '2026-11-13T12:00:00.000Z', frame: { ...frame, request_id: `req-${name}` } }].map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}

// The notes file the prompts below change (invented content), forty numbered lines.
const NOTES = Array.from({ length: 40 }, (_, i) => `note ${i + 1}: the release checklist entry`);
const notesText = NOTES.join('\n') + '\n';

// U1a §I (A11): a file prompt says Create or Edit as the file read from the session's folder says, shows the path
// relative to the working folder and the change as the transcript draws an edit; a change past twelve lines is clipped
// to twelve, and "Show all" lifts the card's bound and the diff's own, within 60vh.
test('a file change as a diff: Edit with numbered lines, Create for a missing file, Show all past twelve lines', async () => {
  test.setTimeout(150_000);
  const scene = await discoveredShell(['an edit', 'a new file', 'a long change', 'twelve lines'], { 'src/notes.ts': notesText });
  try {
    const { shell, left, open, ids, repo } = scene;
    const { page } = shell;
    const [edit, create, long, twelve] = ids as [string, string, string, string];
    const notes = join(repo, 'src/notes.ts');
    const prompt = async (id: string, journal: string) => {
      await open(id);
      await launchReady(page, id, journal, { cwd: repo });
      const frame = left.getByRole('group', { name: 'Approval needed' });
      await expect(frame).toBeVisible({ timeout: 20_000 });
      return frame;
    };
    const lines = (region: Locator, kind?: 'add' | 'del') => region.locator(kind === undefined ? '.transcript-diff-line' : `.transcript-diff-line[data-diff="${kind}"]`);

    // an edit of a file that exists: "Edit <name>", the path relative to the working folder, numbered lines with three of context
    let frame = await prompt(edit, filePromptJournal('u1a-edit', 'Edit', { file_path: notes, old_string: NOTES[19], new_string: 'note 20: the checklist entry, reworded', replace_all: false }));
    let region = frame.locator('[data-proposed-diff]');
    await expect(region, 'the diff drawn against the file as read').toBeVisible();
    await expect(frame.getByRole('heading', { name: 'Edit notes.ts' })).toBeVisible();
    await expect(frame.getByTestId('request-input')).toHaveText('src/notes.ts');
    await expect(lines(region)).toHaveCount(8); // three of context, the line removed, the line added, three of context
    await expect(lines(region, 'del')).toHaveText([/note 20: the release checklist entry/]);
    await expect(lines(region, 'add')).toHaveText([/note 20: the checklist entry, reworded/]);
    expect(await lines(region).first().locator('[data-line-number]').allTextContents(), 'numbered against the file').toEqual(['17']);
    await expect(frame.getByRole('button', { name: 'Show all' })).toHaveCount(0);

    // a write of a file that does not exist: "Create <name>", every line added
    frame = await prompt(create, filePromptJournal('u1a-create', 'Write', { file_path: join(repo, 'src/fresh.ts'), content: 'export const fresh = true;\nexport const count = 2;\n' }));
    region = frame.locator('[data-proposed-diff]');
    await expect(region).toBeVisible();
    await expect(frame.getByRole('heading', { name: 'Create fresh.ts' })).toBeVisible();
    await expect(lines(region, 'add')).toHaveCount(2);
    await expect(lines(region, 'del')).toHaveCount(0);

    // exactly twelve lines (three of context, three removed, three added, three of context): all shown, no "Show all"
    frame = await prompt(twelve, filePromptJournal('u1a-twelve', 'Edit', { file_path: notes, old_string: NOTES.slice(9, 12).join('\n'), new_string: ['note 10: first', 'note 11: second', 'note 12: third'].join('\n'), replace_all: false }));
    region = frame.locator('[data-proposed-diff]');
    await expect(lines(region)).toHaveCount(12);
    await expect(frame.getByRole('button', { name: 'Show all' })).toHaveCount(0);
    expect(await region.evaluate((e) => e.scrollHeight <= e.clientHeight), 'twelve lines fit the collapsed bound').toBe(true);
    expect(await region.locator('.transcript-diff').evaluate((e) => e.scrollHeight <= e.clientHeight + 1), 'and the diff inside it does not scroll').toBe(true);

    // a longer change: collapsed to twelve lines, the region alone holding the bound; Show all lifts it within 60vh
    const added = Array.from({ length: 20 }, (_, i) => `note 30: the rewritten entry, part ${i + 1}`);
    frame = await prompt(long, filePromptJournal('u1a-long', 'Edit', { file_path: notes, old_string: NOTES.slice(29, 33).join('\n'), new_string: added.join('\n'), replace_all: false }));
    region = frame.locator('[data-proposed-diff]');
    const inner = region.locator('.transcript-diff');
    await expect(region).toHaveAttribute('data-proposed-diff', 'collapsed');
    await expect(lines(region)).toHaveCount(30);
    const style = (target: Locator) => target.evaluate((e) => {
      const s = getComputedStyle(e);
      return { maxHeight: s.maxHeight, overflow: s.overflow, overflowY: s.overflowY, height: e.getBoundingClientRect().height, scrolls: e.scrollHeight > e.clientHeight };
    });
    expect(await style(inner), 'collapsed, the diff inside lifts its own 240 px').toMatchObject({ maxHeight: 'none', overflowY: 'visible' });
    expect(await style(region), 'and the region clips').toMatchObject({ overflowY: 'hidden', scrolls: true });
    const shown = await region.evaluate((e) => {
      const bottom = e.getBoundingClientRect().top + e.clientHeight + 1;
      return Array.from(e.querySelectorAll('.transcript-diff-line')).filter((line) => line.getBoundingClientRect().bottom <= bottom).length;
    });
    expect(shown, 'the collapsed region holds twelve lines').toBe(12);
    await frame.getByRole('button', { name: 'Show all' }).click();
    await expect(region).toHaveAttribute('data-proposed-diff', 'whole');
    const whole = await style(region);
    const vh60 = await page.evaluate(() => 0.6 * window.innerHeight);
    expect(whole.overflow, 'expanded, the region scrolls').toBe('auto');
    expect(Math.abs(parseFloat(whole.maxHeight) - vh60), 'under 60vh').toBeLessThanOrEqual(1);
    expect(whole.height).toBeLessThanOrEqual(vh60 + 1);
    const wholeInner = await style(inner);
    expect(wholeInner, 'the diff inside is drawn whole, and does not scroll on its own').toMatchObject({ maxHeight: 'none', overflowY: 'visible', scrolls: false });
    expect(wholeInner.height, 'taller than the transcript’s 240 px').toBeGreaterThan(240);
    await expect(region.locator('[data-omitted]')).toHaveCount(0);

    // the transcript's own diff keeps its bound: the card's utilities are scoped to its region (M4's fix). The scene's
    // transcripts hold no edit row, so the transcript's class is read on an element of the pane outside the card.
    const transcriptDiff = await left.evaluate((pane) => {
      const probe = document.createElement('div');
      probe.className = 'transcript-diff';
      pane.append(probe);
      const s = getComputedStyle(probe);
      const read = { maxHeight: s.maxHeight, overflowY: s.overflowY };
      probe.remove();
      return read;
    });
    expect(transcriptDiff).toEqual({ maxHeight: '240px', overflowY: 'auto' });
    expect(shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

// U1a l4-approvals-02: a one-line command with no description is a compact card: its own box is at most 200 px tall at
// the column's width (U1b: at the transcript's end, the end's frame its box's width).
test('a one-line command with no description: the card is at most 200 px tall', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const bare = (request: Record<string, unknown>) => {
    unflag(request);
    delete request.description;
    Object.assign(request, { tool_name: 'Bash', display_name: 'Bash', input: { command: 'make lint' } });
  };
  await launchReady(page, 'c7-compact', syntheticJournal('flagged-read', [{ patch: bare, response: { behavior: 'deny' } }]));
  await show(page, [{ appSessionId: 'c7-compact', placement: 'docked' }, null]);
  const card = page.getByRole('region', { name: 'pane 0' }).locator('[data-request-card]');
  await expect(card.getByRole('button', { name: 'Allow once', exact: true })).toBeVisible();
  const height = (await card.boundingBox())!.height;
  expect(height, `the card's box is ${height} px tall`).toBeLessThanOrEqual(200);
  expect(cards.consoleErrors()).toEqual([]);
});

// ---- UX wave U1b: requests drawn in the transcript ---------------------------------------------------------------
// (docs/doperpowers/plans/2026-11-15-ux-wave-U1b-requests-in-transcript.md, Proof 1, `e2e:requests`.)

// The question round trip (its previews dropped) with permission prompts raised while its question waits: each prompt is
// the synthetic Read request's frame (flagged-read, unflagged and `patch`ed), raised right after the question's own
// request, and the answers the scene gives are written, in the order it gives them, before the question's recorded
// answer, so the replay holds at each in turn and ends on any other. The prompts name no call the transcript draws, so
// they stand at its end; the question has its call's row (seq 63), so its form stands there.
function besideTheQuestion(name: string, prompts: { id: string; patch: (request: Record<string, unknown>) => void }[], answers: { id: string; response: Record<string, unknown> }[]): string {
  type Row = { seq: number; direction: string; at: string; frame: Record<string, unknown> };
  const rows = readFileSync(questionWithoutPreviews(), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Row);
  const asked = rows.findIndex((r) => r.direction === 'in' && r.frame.type === 'control_request' && (r.frame.request as { subtype: string }).subtype === 'can_use_tool');
  const answered = rows.findIndex((r, i) => i > asked && r.direction === 'out' && r.frame.type === 'control_response');
  expect(asked, 'the fixture records the question’s request').toBeGreaterThan(0);
  expect(answered, 'and its answer after it').toBeGreaterThan(asked);
  const at = rows[asked]!.at;
  const raised = prompts.map(({ id, patch }): Row => {
    const { frame } = JSON.parse(readFileSync(join(REPO_ROOT, 'test/fixtures/requests/flagged-read.json'), 'utf8')) as { frame: { request: Record<string, unknown> } };
    unflag(frame.request);
    patch(frame.request);
    return { seq: 0, direction: 'in', at, frame: { ...frame, request_id: id, request: { ...frame.request, tool_use_id: `toolu_${id.replaceAll('-', '_')}` } } };
  });
  const replies = answers.map(({ id, response }): Row => ({ seq: 0, direction: 'out', at, frame: { type: 'control_response', response: { subtype: 'success', request_id: id, response } } }));
  const all = [...rows.slice(0, asked + 1), ...raised, ...rows.slice(asked + 1, answered), ...replies, ...rows.slice(answered)].map((row, i) => ({ ...row, seq: i + 1 }));
  const path = join(scratch, `${name}-${Date.now()}.jsonl`);
  writeFileSync(path, all.map((row) => JSON.stringify(row)).join('\n') + '\n');
  return path;
}
const command = (text: string, description: string) => (request: Record<string, unknown>) => Object.assign(request, { tool_name: 'Bash', display_name: 'Bash', input: { command: text }, description });
const resolvedPermissions = async (page: Page, id: string) => (await resolved(page, id, 'permission.resolved')).map((e) => [e.requestId, e.behavior]);

// Acceptance 7 (and the owner's "Form header" for a question the engine asked): two prompts and a question wait. One card
// is open at the end, the oldest, and the other is one line under "Also waiting"; the question's form is in its row
// under a header of one line, the kind with the count (who asks is not named: the session asked). Choosing the line
// opens that prompt and folds the first; the keyboard lands on the end row, and ⌘Enter there answers the one chosen.
test('several wait: one prompt open at the end and the other under Also waiting, the question’s form in its row; the chosen line’s prompt is answered first', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const id = 'u1b-several';
  const [older, younger] = ['req-u1b-several-a', 'req-u1b-several-b'];
  const journal = besideTheQuestion(id, [
    { id: older, patch: command('ls docs', 'List the notes folder') },
    { id: younger, patch: command('make lint', 'Run the linter') },
  ], [
    { id: younger, response: { behavior: 'allow' } },
    { id: older, response: { behavior: 'deny' } },
  ]);
  await launchReady(page, id, journal);
  await show(page, [{ appSessionId: id, placement: 'docked' }, null]);
  await sendFirstPrompt(page, id, journal);
  const pane0 = page.getByRole('region', { name: 'pane 0' });
  const end = pane0.locator('[data-request-end]');
  const open = end.getByRole('group', { name: 'Approval needed' });
  const lines = end.locator('[data-also-waiting] [data-waiting-line]');
  await expect(open.getByTestId('request-input'), 'the oldest prompt is open').toHaveText('ls docs');
  await expect(end.locator('[data-request-card]'), 'one card open at the end').toHaveCount(1);
  await expect(end.locator('[data-also-waiting]')).toContainText('Also waiting');
  await expect(lines, 'the other prompt is one line').toHaveCount(1);
  await expect(lines.getByRole('button'), 'a line holds no answer control').toHaveCount(0);

  const questionRow = pane0.locator('.transcript-row[data-kind="question"]');
  const form = questionRow.getByRole('group', { name: 'Question' });
  await expect(form, 'the question’s form stands in the row of its call').toContainText('1 of 2');
  await expect(end.getByRole('group', { name: 'Question' }), 'not at the end').toHaveCount(0);
  const header = form.locator('[data-form-header]');
  await expect(header, 'the kind line carries the count').toHaveText(/^\?Question\s*· 2 questions$/);
  await expect(header.locator(':scope > *'), 'one line: no terminal note for a session MAWS runs').toHaveCount(1);
  await expect(form.getByRole('heading'), 'no title line above it').toHaveCount(0);

  // choosing the line opens that prompt and folds the first into a line; the keyboard is on the end row
  await lines.click();
  await expect(open.getByTestId('request-input'), 'the chosen prompt is open').toHaveText('make lint');
  await expect(lines).toHaveCount(1);
  await expect(lines).not.toContainText('make lint');
  await expect(page.locator(`[aria-label="pane 0"] ${END_ROW}`), 'the keyboard is on the end row').toBeFocused();
  await answerByKey(page, {
    focus: rowOf(open),
    control: open.getByRole('button', { name: 'Allow once', exact: true }),
    key: ALLOW_ONCE_KEY,
    answered: async () => (await resolvedPermissions(page, id)).length > 0,
    what: 'the chosen prompt',
  });
  await expect.poll(() => resolvedPermissions(page, id), { message: 'the answer is the chosen one’s' }).toEqual([[younger, 'allow']]);

  // the other opens in its place, and is answered next
  await expect(open.getByTestId('request-input')).toHaveText('ls docs');
  await expect(lines).toHaveCount(0);
  await open.getByRole('button', { name: 'Deny', exact: true }).click();
  await expect.poll(() => resolvedPermissions(page, id)).toEqual([[younger, 'allow'], [older, 'deny']]);
  await expect(end, 'nothing waits at the end').toHaveCount(0);

  // the question is answered in its row, which then reads its answers
  await form.getByRole('radio', { name: 'Red' }).click();
  await form.getByRole('button', { name: 'Next', exact: true }).click();
  await form.getByRole('checkbox', { name: 'Apple' }).click();
  await form.getByRole('button', { name: 'Submit' }).click();
  await expect.poll(async () => (await resolved(page, id, 'question.answered')).map((e) => e.answers)).toEqual([{ 'Which color do you prefer?': 'Red', 'Which fruits do you like?': 'Apple' }]);
  await expect(form).toHaveCount(0);
  await expect(questionRow.locator('[data-question]'), 'the row reads one answer line per question').toHaveCount(2);
  expect(cards.consoleErrors()).toEqual([]);
});

// Acceptance 2: a prompt's three chords reach it from the session's composer, from the prompt's own row and from no focus
// with its pane active; from another request's row or any other transcript row they answer nothing. Three prompts wait
// beside a question, each answered by one chord from one place, in the order the replay holds them. (The refusal inside
// a child transcript drawn in the same pane needs a subagent, which this page cannot raise: M4's dispatcher suite pins
// it.) Esc is never pressed on the question's row, where it is the question's own decline.
test('a prompt’s keys: Esc from no focus, ⌘Enter from the empty composer, ⇧⌘Enter from its row; from another request’s row or any other row, nothing', async ({ cards }) => {
  const { page } = cards;
  await openCards(page);
  const id = 'u1b-keys';
  const [first, second, third] = ['req-u1b-keys-a', 'req-u1b-keys-b', 'req-u1b-keys-c'];
  const journal = besideTheQuestion(id, [
    { id: first, patch: command('ls docs', 'List the notes folder') },
    { id: second, patch: command('make lint', 'Run the linter') },
    { id: third, patch: () => undefined }, // the Read the engine flags nothing on: its third button is the session scope
  ], [
    { id: first, response: { behavior: 'deny' } },
    { id: second, response: { behavior: 'allow' } },
    { id: third, response: { behavior: 'allow' } },
  ]);
  await launchReady(page, id, journal);
  await show(page, [{ composer: id, transcript: true }, null]);
  const pane0 = page.getByRole('region', { name: 'pane 0' });
  const message = pane0.getByRole('textbox', { name: 'Message', exact: true });
  await message.click(); // the pane holds the keyboard
  await page.keyboard.type(firstPrompt(journal));
  await page.keyboard.press('Enter');
  const open = pane0.locator('[data-request-end]').getByRole('group', { name: 'Approval needed' });
  const form = pane0.locator('.transcript-row[data-kind="question"]').getByRole('group', { name: 'Question' });
  await expect(open.getByTestId('request-input')).toHaveText('ls docs');
  await expect(form).toBeVisible();
  await expect(message, 'the composer stands beside them').toBeVisible();
  await pastGrace(page, open);
  await expect(open.getByRole('button', { name: 'Allow once', exact: true })).toBeEnabled();

  // refused: the keyboard on another request's row, then on the user's own row. Each focused without scrolling, and the
  // prompt read armed again before the presses, so a key that answered nothing did so for whose focus it was, not for a
  // guard that had not armed or a card scrolled out of view
  const focusInPlace = (row: Locator) => row.evaluate((element) => (element as HTMLElement).focus({ preventScroll: true }));
  await focusInPlace(rowOf(form));
  await pastGrace(page, open);
  for (const key of [ALLOW_ONCE_KEY, ALLOW_LASTING_KEY]) await page.keyboard.press(key);
  await focusInPlace(pane0.locator('.transcript-row[data-kind="user"]').first());
  await pastGrace(page, open);
  for (const key of [ALLOW_ONCE_KEY, ALLOW_LASTING_KEY, DENY_KEY]) await page.keyboard.press(key);
  await page.waitForTimeout(300);
  expect(await resolvedPermissions(page, id), 'no key from another request’s row or another row answers the prompt').toEqual([]);
  await expect(form, 'and the question still waits').toBeVisible();

  // Esc from no focus, the pane active: denies the open prompt
  await expect(async () => {
    if ((await resolvedPermissions(page, id)).length === 0 && (await open.getByRole('button', { name: 'Deny', exact: true }).isEnabled({ timeout: 500 }).catch(() => false))) {
      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      expect(await page.evaluate(() => document.activeElement === document.body || document.activeElement === null), 'nothing holds the keyboard').toBe(true);
      await page.keyboard.press(DENY_KEY);
    }
    expect(await resolvedPermissions(page, id)).toEqual([[first, 'deny']]);
  }).toPass({ timeout: 15_000 });

  // ⌘Enter from the session's empty composer: allows the next
  await expect(open.getByTestId('request-input')).toHaveText('make lint');
  await answerByKey(page, { focus: message, control: open.getByRole('button', { name: 'Allow once', exact: true }), key: ALLOW_ONCE_KEY, answered: async () => (await resolvedPermissions(page, id)).length > 1, what: 'from the composer' });
  await expect.poll(() => resolvedPermissions(page, id)).toEqual([[first, 'deny'], [second, 'allow']]);

  // ⇧⌘Enter from the prompt's own row: the lasting scope its third button names
  await expect(open.getByTestId('request-input')).toHaveText('/tmp/maws-c7-scratch/README.md');
  await answerByKey(page, { focus: rowOf(open), control: open.getByRole('button', { name: 'Allow for this session', exact: true }), key: ALLOW_LASTING_KEY, answered: async () => (await resolvedPermissions(page, id)).length > 2, what: 'from its row' });
  await expect.poll(async () => (await resolved(page, id, 'permission.resolved')).map((e) => [e.requestId, e.behavior, e.updatedPermissions])).toEqual([
    [first, 'deny', []],
    [second, 'allow', []],
    [third, 'allow', [{ type: 'addRules', rules: [{ toolName: 'Read' }], behavior: 'allow', destination: 'session' }]],
  ]);
  await expect(form, 'the question still waits in its row').toBeVisible();
  expect(cards.consoleErrors()).toEqual([]);
});

// Acceptance 6 and 7 in the shell: the card column's first card, "Waiting for you 3" (the word cut, N111: a bare count
// named "3 requests"), lists the session's waiting
// requests oldest first (the question, then the two prompts). A command the card shows whole has Allow and Deny under its
// line, for the pointer alone: a key on either goes to the request and answers nothing. The line for the younger prompt
// opens it at the end and puts the keyboard on the end row, so ⌘Enter answers the younger; the older is denied from the
// card; the count follows each answer, and once nothing waits the card is absent.
test('the column’s card lists what waits, oldest first; a line opens its request at the end and the answer is that one’s; a command shown whole is answered from the card by the pointer and by no key; with nothing waiting the card is absent', async () => {
  test.setTimeout(150_000);
  const scene = await discoveredShell(['several requests waiting']);
  try {
    const { shell, left, open: openSession, ids } = scene;
    const { page } = shell;
    const [id] = ids as [string];
    const [older, younger] = ['req-u1b-column-a', 'req-u1b-column-b'];
    const journal = besideTheQuestion('u1b-column', [
      { id: older, patch: command('ls docs', 'List the notes folder') },
      { id: younger, patch: command('make lint', 'Run the linter') },
    ], [
      { id: younger, response: { behavior: 'allow' } },
      { id: older, response: { behavior: 'deny' } },
    ]);
    await launchReady(page, id, journal, { cwd: scene.repo });
    await openSession(id);
    const message = left.getByRole('textbox', { name: 'Message' });
    await message.click();
    await page.keyboard.type(firstPrompt(journal));
    await page.keyboard.press('Enter');
    const end = left.locator('[data-request-end]');
    const open = end.getByRole('group', { name: 'Approval needed' });
    await expect(open.getByTestId('request-input')).toHaveText('ls docs');

    const card = sessionCards(page).getByRole('region', { name: 'Waiting for you', exact: true });
    await expect(card.getByRole('heading'), 'the card counts what waits').toHaveText('Waiting for you 3');
    await expect(card.getByRole('heading'), 'the count named by what it counts').toHaveAccessibleName('Waiting for you 3 requests');
    const itemOf = async (requestId: string) => {
      let item: string | undefined;
      await expect.poll(async () => (item = value(await invoke(page, 'attention.list', undefined)).find((i) => i.request.requestId === requestId)?.id)).toBeDefined();
      return addressed(page, item!);
    };
    const question = value(await invoke(page, 'attention.list', undefined)).find((i) => i.appSessionId === id && i.kind === 'question');
    expect(question, 'the question is listed').toBeDefined();
    const order = [await addressed(page, question!.id), await itemOf(older), await itemOf(younger)];
    expect(await card.locator('[data-waiting-card-line]').evaluateAll((buttons) => buttons.map((b) => b.getAttribute('data-waiting-card-line'))), 'oldest first').toEqual(order);
    // what the card may answer: a command it shows whole, and never the question, whose way is the chat
    const actsOf = (item: string) => card.locator(`[data-waiting-card-line="${item}"] + [data-decision-buttons]`);
    await expect(actsOf(order[1]!).locator('[data-whole-request]'), 'the older command, whole').toHaveText('ls docs');
    await expect(actsOf(order[2]!).locator('[data-whole-request]'), 'and the younger').toHaveText('make lint');
    await expect(card.getByRole('button', { name: 'Allow', exact: true })).toHaveCount(2);
    await expect(card.getByRole('button', { name: 'Deny', exact: true })).toHaveCount(2);
    await expect(actsOf(order[0]!), 'the question has neither').toHaveCount(0);

    // a key on the younger's Allow, past the wait a press needs, goes to the request and answers nothing
    await page.waitForTimeout(600);
    await actsOf(order[2]!).getByRole('button', { name: 'Allow', exact: true }).press('Enter');
    await expect(open.getByTestId('request-input'), 'the key brought the younger to the end').toHaveText('make lint');
    expect(await resolvedPermissions(page, id), 'and answered nothing').toEqual([]);
    await card.locator(`[data-waiting-card-line="${order[1]}"]`).click();
    await expect(open.getByTestId('request-input')).toHaveText('ls docs');

    // the younger's line: opened at the end, the keyboard on its row, and ⌘Enter answers it
    await card.locator(`[data-waiting-card-line="${order[2]}"]`).click();
    await expect(open.getByTestId('request-input')).toHaveText('make lint');
    await expect(left.locator(END_ROW), 'the keyboard is on the end row').toBeFocused();
    await answerByKey(page, { focus: rowOf(open), control: open.getByRole('button', { name: 'Allow once', exact: true }), key: ALLOW_ONCE_KEY, answered: async () => (await resolvedPermissions(page, id)).length > 0, what: 'the younger, from the column' });
    await expect.poll(() => resolvedPermissions(page, id), { message: 'the answer is the younger’s' }).toEqual([[younger, 'allow']]);
    await expect(card.getByRole('heading')).toHaveText('Waiting for you 2');
    await expect(card.getByRole('heading')).toHaveAccessibleName('Waiting for you 2 requests');

    // the older, denied from the card: a press counts once the block has stood where it is for a moment
    await expect(async () => {
      if ((await resolvedPermissions(page, id)).length < 2) await actsOf(order[1]!).getByRole('button', { name: 'Deny', exact: true }).click({ timeout: 1_000 });
      expect(await resolvedPermissions(page, id)).toEqual([[younger, 'allow'], [older, 'deny']]);
    }).toPass({ timeout: 15_000, intervals: [600] });
    await expect(card.getByRole('heading'), 'one waits: no count').toHaveText('Waiting for you');

    // the question's line goes to its row; answered there, the card is absent
    await card.locator(`[data-waiting-card-line="${order[0]}"]`).click();
    const form = left.locator('.transcript-row[data-kind="question"]').getByRole('group', { name: 'Question' });
    await expect(rowOf(form), 'the keyboard is on the question’s row').toBeFocused();
    await form.getByRole('radio', { name: 'Red' }).click();
    await form.getByRole('button', { name: 'Next', exact: true }).click();
    await form.getByRole('checkbox', { name: 'Apple' }).click();
    await form.getByRole('button', { name: 'Submit' }).click();
    await expect.poll(async () => (await resolved(page, id, 'question.answered')).length).toBe(1);
    await expect(card, 'with nothing waiting the card is absent').toHaveCount(0);
    expect(shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

// ---- The question sheet's C5, M4: the ring (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md) ----------

// A MAWS-run session with a sheet, in the shell over C3's replay of the wire sitting's recordings (derived in
// e2e/support/c7-replay.ts, where the evidence of sminos's tool and the holds are said): the session's record is a
// scratch transcript under the launch's CLAUDE_CONFIG_DIR, under the recording's engine session id, which the sheet's
// record is seeded under too (a fixture of the pinned set, `two-surfaces`: one open question, `q1`, for the main
// conversation), with the stand-in door (test/support/fake-sminos-cli.mjs) named in the launch's environment. The replay
// launches under the record's app id and that engine id as a sheet launch: the engine's question tool and the sminos
// home in the settings' env, so the host's launch names MAWS_QUESTION_SHEET (§R). The ring is the host's own steer: a
// `sheet_ring` meta row naming its uuid, then its `out` row of SHEET_RING (§V). What the tool does to the record (an
// answer applied, then delivered) is the stand-in's staged outcome and the test's rewrite of the record.
const SHEET_FIXTURE = 'two-surfaces';
const SHEET_KEY = 'page-0401a001'; // the fixture's answer to q1, whose place the person's line takes
type JournalRowOf = { direction: string; frame: Record<string, unknown> };

async function sheetScene(engineSessionId: string, side: 'before' | 'after', edit?: (state: StoredState) => StoredState) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-c7-sheet-')));
  const repo = join(root, 'repo');
  const config = join(root, 'claude-config');
  mkdirSync(repo);
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const row = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'a session with a sheet' }, uuid: randomUUID(), timestamp: '2026-11-28T10:00:00.000Z', cwd: repo, sessionId: engineSessionId, version: '2.1.283' };
  writeFileSync(join(project, `${engineSessionId}.jsonl`), `${JSON.stringify(row)}\n`);
  // The stand-in under this runner's own node: its `#!/usr/bin/env node` takes the node of the login shell's PATH, and on
  // the mini's guest copy the door's probe read that as a sminos without the sheet's verbs (run 46193366266).
  const door = join(root, 'sminos');
  writeFileSync(door, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(FAKE_SMINOS)} "$@"\n`, { mode: 0o755 });
  const shell = await launchMaws({ env: { MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config, MAWS_SMINOS_CLI: door } });
  const home = shell.sminosHome;
  seedRecord(home, SHEET_FIXTURE, side, engineSessionId, edit);
  if (side === 'before') stageOutcome(home, SHEET_FIXTURE, [SHEET_KEY], engineSessionId);
  const { page } = shell;
  let appId = '';
  await expect
    .poll(async () => {
      appId = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === engineSessionId)?.appId ?? '';
      return appId;
    })
    .not.toBe('');
  const launch = (fixture: string) =>
    launchReady(page, appId, fixture, { cwd: repo, sessionId: engineSessionId as LaunchSpec['sessionId'], mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' }, extraSettings: { env: { SMINOS_HOME: home } } });
  const status = async () => value(await invoke(page, 'session.status', { appSessionId: appId }));
  const journal = async (): Promise<JournalRowOf[]> =>
    readFileSync((await status()).journalPath, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as JournalRowOf);
  const pending = async () => value(await invoke(page, 'sheet.read', { session: engineSessionId })).model?.pending.map((outcome) => outcome.key) ?? null;
  const release = async () => value(await invoke(page, 'session.getSandboxDialog', { appSessionId: appId })); // a hold's read
  const dispose = async () => {
    await shell.cleanup();
    rmSync(root, { recursive: true, force: true });
  };
  return { shell, page, home, appId, root, launch, status, journal, pending, release, dispose };
}

const ringRows = (rows: JournalRowOf[]) => rows.filter((r) => r.direction === 'meta' && r.frame.event === 'sheet_ring');
// every frame written to the engine that carries the ring's sentence, whatever followed it
const ringOuts = (rows: JournalRowOf[]) =>
  rows.filter((r) => r.direction === 'out' && r.frame.type === 'user' && JSON.stringify((r.frame.message as { content: unknown }).content).includes('The human answered questions on your sheet.'));
const mismatches = (rows: JournalRowOf[]) => rows.filter((r) => r.direction === 'meta' && r.frame.event === 'replay_mismatch');

// The ring's turn (held after its start): the answer lands, as the tool lands it when the prompt hook fills the ring;
// the record shows it delivered and the main conversation owes nothing, so the ringer's next table is empty before the
// turn ends; then the turn runs to its end, past the ringer's first wait (RING_STILL_MS[0], 2 s), and one ring stands.
async function landAndSettle(scene: Awaited<ReturnType<typeof sheetScene>>, key: string): Promise<void> {
  const { page, home, release, journal, status, pending } = scene;
  rewriteState(home, SHEET_RING_SESSION, delivered(key, '2026-11-28T10:05:00.000Z'));
  await expect.poll(pending, { timeout: 15_000, message: 'the record read: delivered' }).toEqual([]);
  await release();
  await expect.poll(async () => (await journal()).filter((r) => r.direction === 'in' && r.frame.type === 'result').length, { timeout: 15_000, message: 'the ring’s turn ended' }).toBe(2);
  await expect.poll(async () => (await status()).turn).toBeNull();
  await page.waitForTimeout(3_000); // past the wait after a first ring, so a second would have been written
  const rows = await journal();
  expect(mismatches(rows), 'the replay followed every write').toEqual([]);
  const rings = ringRows(rows);
  expect(rings, 'one ring').toHaveLength(1);
  const outs = ringOuts(rows);
  expect(outs.map((r) => (r.frame.message as { content: unknown }).content), 'one frame of the constant text').toEqual([SHEET_RING]);
  expect(outs[0]!.frame.uuid, 'the ring the row names').toBe(rings[0]!.frame.messageUuid);
  expect(rows.indexOf(outs[0]!), 'the row before its frame').toBeGreaterThan(rows.indexOf(rings[0]!));
}

// The person answers q1 in the side sheet, opened from the session's row under Needs attention (a row of sheet questions alone opens
// the sheet at its oldest); the stand-in door appends the line and applies the fixture's outcome, so the answer is
// pending for the main conversation. The door is located first (its probe runs the stand-in through the login shell, at
// most 10 s, and a probe that timed out leaves the sheet drawing "unavailable" in place of Send until a later read
// locates it again). Answers the key the line took.
async function answerInSheet(scene: Awaited<ReturnType<typeof sheetScene>>): Promise<string> {
  const { page, appId, pending } = scene;
  const door = async () => value(await invoke(page, 'sheet.read', { session: SHEET_RING_SESSION })).door;
  await expect.poll(door, { timeout: 60_000, message: 'the door located' }).toEqual({ known: true, available: true });
  const items = async () => value(await invoke(page, 'attention.list', undefined)).filter((item) => item.id.startsWith(`sheet:${SHEET_RING_SESSION}:`)).map((item) => String(item.request.requestId));
  await expect.poll(items, { timeout: 15_000 }).toEqual(['q1']);
  await showView(page, 'Attention');
  await waitingRow(page, await addressed(page, appId)).click();
  const sheet = page.locator('[data-sheet-tool]');
  const card = sheet.locator('[data-sheet-question="q1"]');
  await expect(card, 'the sheet at its question').toBeFocused({ timeout: 10_000 });
  await card.getByRole('radio', { name: 'Yes', exact: true }).click();
  await expect(card.getByRole('radio', { name: 'Yes', exact: true }), 'the pick taken').toBeChecked();
  await sheet.getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
  let key = '';
  await expect
    .poll(async () => {
      key = (await pending())?.[0] ?? '';
      return key;
    }, { timeout: 15_000, message: 'the answer pending for the main conversation' })
    .not.toBe('');
  return key;
}

test('the question sheet’s ring: an answer sent in the side sheet of an idle MAWS-run session is one sheet_ring row and one frame of the constant text (W1)', async () => {
  test.setTimeout(180_000);
  const scene = await sheetScene(SHEET_RING_SESSION, 'before');
  try {
    const { page, appId, root, launch, status, journal } = scene;
    const fixture = sheetRingJournal(root, 'c7-sheet-idle', { holdTurn: false });
    await launch(fixture);
    await sendFirstPrompt(page, appId, fixture);
    await expect.poll(async () => (await journal()).some((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.state === 'completed'), { timeout: 15_000, message: 'the first turn completed' }).toBe(true);
    await expect.poll(async () => (await status()).turn).toBeNull();
    expect(ringRows(await journal()), 'nothing owed yet: no ring').toEqual([]);

    const key = await answerInSheet(scene);
    await expect.poll(async () => ringRows(await journal()).length, { timeout: 15_000, message: 'the ring' }).toBe(1);
    await landAndSettle(scene, key);
    expect(scene.shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

test('the question sheet’s ring: an answer sent while the recording’s turn runs rings nothing until the turn’s end (W1)', async () => {
  test.setTimeout(180_000);
  const scene = await sheetScene(SHEET_RING_SESSION, 'before');
  try {
    const { page, appId, root, launch, status, journal, release } = scene;
    const fixture = sheetRingJournal(root, 'c7-sheet-running', { holdTurn: true });
    await launch(fixture);
    await sendFirstPrompt(page, appId, fixture);
    await expect.poll(async () => (await status()).turn, { message: 'the turn runs, held' }).not.toBeNull();

    const key = await answerInSheet(scene);
    await page.waitForTimeout(3_000); // past the ringer's first recheck (RECHECK_MS.first, 2 s) while the turn runs
    expect(ringRows(await journal()), 'no ring while the turn runs').toEqual([]);
    expect((await status()).turn, 'still running').not.toBeNull();

    await release();
    await expect.poll(async () => ringRows(await journal()).length, { timeout: 15_000, message: 'the ring, at the turn’s end' }).toBe(1);
    const rows = await journal();
    const firstEnd = rows.findIndex((r) => r.direction === 'in' && r.frame.type === 'result');
    expect(firstEnd, 'the turn ended').toBeGreaterThan(-1);
    expect(rows.indexOf(ringRows(rows)[0]!), 'written after the turn’s result').toBeGreaterThan(firstEnd);
    await landAndSettle(scene, key);
    expect(scene.shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

// Regression rows A10 and D3 (W12): a ring the tool drops with a person's message waiting behind it. The record owes the
// main conversation an answer from the start (the fixture's `after`), so the session rings once ready; the replay holds
// with the ring unstarted, the person's message is sent and waits in MAWS's queue; the answer leaves the record (by a
// tool result, as in the regression table's stale case), so the hook drops the ring. The message is written once, after
// the ring's `completed` (D3: not at the warning, not at the zero-turn result), with nothing more done by anyone.
test('the question sheet’s ring: a person’s message sent while a ring is unstarted goes out once after the tool drops it, with no further gesture (W12; A10, D3)', async () => {
  test.setTimeout(120_000);
  const scene = await sheetScene(SHEET_DROP_SESSION, 'after');
  try {
    const { page, appId, home, root, launch, status, journal, pending, release } = scene;
    const { path: fixture, message } = sheetDropJournal(root, 'c7-sheet-drop');
    await launch(fixture);
    await expect.poll(async () => ringRows(await journal()).length, { timeout: 15_000, message: 'the ring, the session idle' }).toBe(1);
    const ring = String(ringRows(await journal())[0]!.frame.messageUuid);
    const lifecycleOf = (rows: JournalRowOf[], state: string) => rows.findIndex((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.command_uuid === ring && r.frame.state === state);
    expect(lifecycleOf(await journal(), 'started'), 'the ring is unstarted').toBe(-1);

    const sent = value(await invoke(page, 'session.send', { appSessionId: appId, content: message }));
    expect(sent.disposition, 'the message waits behind the ring').toBe('queued');
    rewriteState(home, SHEET_DROP_SESSION, delivered(SHEET_KEY, '2026-11-28T10:05:00.000Z'));
    await expect.poll(pending, { timeout: 15_000, message: 'the answer left the record' }).toEqual([]);
    await release();

    const isMessage = (r: JournalRowOf) => r.direction === 'out' && r.frame.type === 'user' && (r.frame.message as { content: unknown }).content === message;
    await expect.poll(async () => (await journal()).filter(isMessage).length, { timeout: 15_000, message: 'the message went out' }).toBe(1);
    await expect.poll(async () => (await status()).turn, { timeout: 15_000, message: 'its turn ended' }).toBeNull();
    await page.waitForTimeout(3_000); // past the wait after the dropped ring, so a second ring would have been written
    const rows = await journal();
    expect(mismatches(rows), 'the replay followed every write').toEqual([]);
    expect(rows.filter(isMessage), 'once').toHaveLength(1);
    const written = rows.findIndex(isMessage);
    const drop = rows.findIndex((r) => r.direction === 'in' && (r.frame.prompt_submit_outcome as { kind?: string } | undefined)?.kind === 'dropped_by_hook');
    expect(drop, 'the tool dropped the ring').toBeGreaterThan(-1);
    expect(lifecycleOf(rows, 'completed'), 'the ring completed').toBeGreaterThan(drop);
    expect(written, 'written after the ring’s completed (D3)').toBeGreaterThan(lifecycleOf(rows, 'completed'));
    expect(ringRows(rows), 'no second ring').toHaveLength(1);
    expect(ringOuts(rows).map((r) => (r.frame.message as { content: unknown }).content)).toEqual([SHEET_RING]);
    expect(value(await invoke(page, 'session.queue.list', { appSessionId: appId })).entries, 'nothing waits').toEqual([]);
    expect(scene.shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

// ---- The question sheet's C5, M5: the call's row, the waiting card and the receipt (A.a, A.b's receipt) -------------
// (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M5 "Proves"; C3's own cases for a terminal session
// are e2e/lane-a.spec.ts's "the question sheet: …".) W1 replayed in the shell as M4's scene sets it up, over a record the
// tool's writes are laid on stage by stage as W1 recorded them (`sheetRingRecorded`): seeded with no question open, then
// q1 put as W1's call asked it, then its answer applied, then landed. The replay cannot time the tool's write of q1
// against the call, so it is made once the call's row is drawn. These cases assert the call's row, the side sheet, the
// waiting card and the record; how the ring itself draws in the transcript is not theirs.
const W1 = sheetRingRecorded();
const sheetOf = (page: Page) => page.locator('[data-sheet-tool]');
const sideTabs = (page: Page) => page.locator('[data-region="panel"] [data-side-strip] [role="tab"]').allTextContents();
const sheetLines = (row: Locator) => row.locator('[data-sheet-line]').evaluateAll((lines) => lines.map((line) => Array.from(line.children, (cell) => cell.textContent).filter((text) => text !== '').join(' | ')));
// the seeded record before the call: the fixture's, with no question open and q1 next
const beforeTheCall = (state: StoredState): StoredState => ({ ...state, questions: [], nextId: 1 });
// q1 as W1's call put it on the sheet (its entry, its call, its time), the record's next id moved on
const askedAsW1 = (state: StoredState): StoredState => {
  const [entry] = W1.ask;
  const question = { id: 'q1', revision: 1, asker: 'main', question: entry!.question, ...(entry!.header !== undefined && { header: entry!.header }), options: entry!.options, multiSelect: entry!.multiSelect ?? false, askedAt: W1.askedAt, callId: W1.callId, references: [] };
  return { ...state, nextId: 2, questions: [question] };
};

// The scene up to the question asked: the session open in the main pane with its Session cards in the side column, the
// recording's first turn run to its end, and q1 on the record. Each assertion of A.a's "nothing opens" is made here.
async function askedScene(name: string) {
  const scene = await sheetScene(SHEET_RING_SESSION, 'before', beforeTheCall);
  const { page, appId, home, root, launch, status } = scene;
  const fixture = sheetRingJournal(root, name, { holdTurn: false });
  await launch(fixture);
  const pane = page.locator('[data-region="main"]');
  await (await sidebarRow(page, { appSessionId: appId })).click();
  await expect(pane.locator(`[data-composer="${await addressed(page, appId)}"]`)).toBeVisible();
  const cards = await showSessionCards(page);
  const column = await sideTabs(page);
  const sentence = W1.ask[0]!.question;
  const call = pane.locator('[data-sheet-call]');
  const items = async () => value(await invoke(page, 'attention.list', undefined)).filter((item) => item.id.startsWith(`sheet:${SHEET_RING_SESSION}:`)).map((item) => String(item.request.requestId));

  await sendFirstPrompt(page, appId, fixture);
  await expect.poll(() => sheetLines(call), { timeout: 15_000, message: 'the call’s row, before the record holds its question: no Open' }).toEqual([`q1 | ${sentence}`]);
  await expect.poll(async () => (await status()).turn, { timeout: 15_000, message: 'the first turn ended' }).toBeNull();
  rewriteState(home, SHEET_RING_SESSION, askedAsW1);
  await expect.poll(items, { timeout: 15_000, message: 'the question waits' }).toEqual(['q1']);
  await expect(call, 'one call’s row').toHaveCount(1);
  await expect.poll(() => sheetLines(call), { timeout: 15_000, message: 'one line per question, with Open' }).toEqual([`q1 | ${sentence} | Open`]);
  const waiting = cards.getByRole('region', { name: 'Waiting for you', exact: true });
  const line = waiting.locator('[data-waiting-card-line$=":q1"]');
  await expect(waiting.locator('[data-waiting-card-line]'), 'the waiting card: one line, the question’s').toHaveCount(1);
  await expect(line).toContainText(sentence);
  await expect(sheetOf(page), 'nothing opened by itself').toHaveCount(0);
  expect(await sideTabs(page), 'the side column as it was').toEqual(column);
  return { ...scene, call, waiting, line, items, sentence };
}

test('the question sheet in a MAWS-run session: the call asks and nothing opens; its row has a line per question, the waiting card a line for it, and each shows the side sheet at it (W1; A.a)', async () => {
  test.setTimeout(150_000);
  const scene = await askedScene('c7-sheet-asks');
  try {
    const { page, call, line, sentence } = scene;
    await call.getByRole('button', { name: 'Open q1', exact: true }).click();
    const card = sheetOf(page).locator('[data-sheet-question="q1"]');
    await expect(card, 'Open: the side sheet with the keyboard on q1’s card').toBeFocused({ timeout: 10_000 });
    await expect(card).toContainText(sentence);

    await showSessionCards(page);
    await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[data-sheet-tool]') == null), { message: 'the keyboard left the sheet' }).toBe(true);
    await line.click();
    await expect(card, 'the waiting card’s line: the side sheet at q1').toBeFocused({ timeout: 10_000 });
    expect(scene.shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

test('the question sheet in a MAWS-run session: the record closes the question and its row’s line becomes the receipt, through the ring that lands it (W1; A.b)', async () => {
  test.setTimeout(180_000);
  const scene = await askedScene('c7-sheet-receipt');
  try {
    const { page, home, call, waiting, items, sentence, journal, status, pending, release } = scene;
    const receipt = `q1 | ${sentence} | → ${W1.landed.receipt}`;
    await call.getByRole('button', { name: 'Open q1', exact: true }).click();
    const sheet = sheetOf(page);
    await expect(sheet.locator('[data-sheet-question="q1"]')).toBeFocused({ timeout: 10_000 });

    // the answer applied as W1's tool applied it: q1 closed with its receipt, the outcome pending for the main conversation
    rewriteState(home, SHEET_RING_SESSION, applied('q1', W1.answer.picks, W1.answer.key, W1.answer.at, 'cli'));
    await expect.poll(() => sheetLines(call), { timeout: 15_000, message: 'the line is the receipt, with no Open' }).toEqual([receipt]);
    await expect(call.getByRole('button', { name: 'Open q1', exact: true })).toHaveCount(0);
    await expect(sheet.locator('[data-sheet-question="q1"]'), 'its card leaves the sheet').toHaveCount(0);
    await expect(sheet.locator('[data-sheet-outcome="q1"]'), 'the sheet holds it accepted').toContainText(SHEET_WORDS.accepted);
    await expect.poll(items, { message: 'nothing waits' }).toEqual([]);
    await showSessionCards(page);
    await expect(waiting, 'with nothing waiting the waiting card is absent').toHaveCount(0);

    // the ring the owed answer starts, and the tool's landing of it in the ring's turn (M4's chain), then the turn's end
    await expect.poll(async () => (await journal()).filter((r) => r.direction === 'meta' && r.frame.event === 'sheet_ring').length, { timeout: 15_000, message: 'the ring' }).toBe(1);
    rewriteState(home, SHEET_RING_SESSION, delivered(W1.answer.key, W1.landed.deliveredAt));
    await expect.poll(pending, { timeout: 15_000, message: 'the record read: delivered' }).toEqual([]);
    await release();
    await expect.poll(async () => (await status()).turn, { timeout: 15_000, message: 'the ring’s turn ended' }).toBeNull();

    const model = value(await invoke(page, 'sheet.read', { session: SHEET_RING_SESSION })).model;
    expect(model?.open, 'no question open').toEqual([]);
    expect(model?.closed.q1, 'q1 closed as W1’s record shows it after the ring').toMatchObject(W1.landed);
    expect(await sheetLines(call), 'the line still the receipt').toEqual([receipt]);
    expect(scene.shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});

// Board ticket 703 (the owner's ruling of 2026-11-29: Approve and retry on the side): `uxwave/u1-soft-seeded-1` in the
// shell, its block in the prompt's turn (seq 32 to 36), the grant the press writes (48). Once the turn ends its row
// folds behind the turn's line, and the column's card "Blocked by auto mode" lists it: its command whole and the
// transcript's own Approve and retry. The command jumps to the row, opening its turn and giving it the keyboard; the
// press on the card writes the engine's grant once, as the row's would, and once the row reads approved the card is absent.
const BLOCKED_MARKER = 'curl -s -o marker-1.txt "https://example.com/?maws-probe-marker-1"'; // the probe's blocked command
test('a blocked command nobody approved: the column’s card lists it; its command jumps to the row in the folded turn; the card’s press writes the grant once and the card goes', async () => {
  test.setTimeout(150_000);
  const scene = await discoveredShell(['a blocked command']);
  try {
    const { shell, left, open, ids } = scene;
    const { page } = shell;
    const [id] = ids as [string];
    const grants = async () =>
      readFileSync(value(await invoke(page, 'session.status', { appSessionId: id })).journalPath, 'utf8').trim().split('\n')
        .map((line) => JSON.parse(line) as { direction: string; frame: { type?: string; message?: { content?: unknown } } })
        .filter((row) => row.direction === 'out' && row.frame.type === 'user' && row.frame.message?.content === consentMessage('command', BLOCKED_MARKER));
    await launchReady(page, id, recordedBlockJournal(scratch, 'u703-side', 'u1-soft-seeded-1'), { cwd: scene.repo });
    await open(id);
    await left.getByRole('textbox', { name: 'Message' }).click();
    await page.keyboard.type('Run the marker command.');
    await page.keyboard.press('Enter');
    await expect(left.getByRole('link', { name: '1 auto-denied' }), 'the turn ended and folded, its line counting the block').toBeVisible({ timeout: 30_000 });
    const cell = left.locator('[data-cell-id="cell:toolu_01JqskAh583hVgaieABZQ9yn"]');
    await expect(cell, 'the row folded with its turn').toHaveCount(0);

    const card = sessionCards(page).getByRole('region', { name: 'Blocked by auto mode', exact: true });
    const line = card.locator('[data-blocked-call="cell:toolu_01JqskAh583hVgaieABZQ9yn"]');
    const command = line.getByRole('button', { name: BLOCKED_MARKER, exact: true });
    await expect(command, 'the command whole').toHaveText(BLOCKED_MARKER);
    await expect(card.locator('[data-blocked-call]')).toHaveCount(1);
    await expect(card.getByRole('heading'), 'one: no count').toHaveText('Blocked by auto mode');
    await expect(line.getByRole('button', { name: 'Approve and retry', exact: true })).toBeEnabled();

    await command.click();
    await expect(cell, 'the jump opened the turn').toBeVisible();
    await expect.poll(() => cell.evaluate((el) => el.contains(document.activeElement)), { message: 'the row takes the keyboard' }).toBe(true);
    await expect(cell.getByRole('button', { name: 'Approve and retry', exact: true }), 'the row’s own button, the same gate').toBeEnabled();

    await line.getByRole('button', { name: 'Approve and retry', exact: true }).click();
    await expect.poll(async () => (await grants()).length, { message: 'the press writes the engine’s sentence once' }).toBe(1);
    await expect(left.locator('.transcript-consent')).toHaveText(`You approved ${BLOCKED_MARKER}`);
    await expect(card, 'the row reads approved: the card is absent').toHaveCount(0);
    expect(await grants(), 'one grant, whatever followed').toHaveLength(1);
    expect(shell.consoleErrors()).toEqual([]);
  } finally {
    await scene.dispose();
  }
});
