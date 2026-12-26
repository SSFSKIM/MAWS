// The composer end to end, over the harness build (`pnpm e2e:composer` builds one and runs this file; under a plain build
// the cases skip) and C3's replay transport, in as few launches as the scenes allow: each launch walks several sessions.
// The `#editor` page mounts one session's editor over the app's real stores and key dispatcher; the `#composer` page the
// whole composer, with the session's transcript above it, or C5's own session pane (`shell`). The replay matches a write by
// its frame type only, so what was sent is read from the `user.message` event C3 emits at the write, and from the engine
// host's own journal of the launch. A scratch git repository under /tmp stands in for the session's directory, and a
// scratch config home holds one transcript for it (an indexed session, which drafts and a take-back need) and the
// terminal's history and paste cache; never the owner's `~/.claude`. The control's words and states, the slash list, the
// stack's rows, the rewind states and Approve and retry are the unit suites' beside the code (`src/renderer/src/composer`,
// `src/renderer/src/blocked-call`, `src/engine-host/queue.test.ts`).
import { isolatedGitEnv } from '../test/support/git-env';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test as base, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '@shared/graph/events';
import type { CardsHarnessApi, HarnessPane } from '../src/renderer/src/harness/composer/api';
import type { EditorHarnessApi, EditorPane } from '../src/renderer/src/harness/composer/editor-api';
import { invoke, launchReady, rewindJournal, sendNowAfterJournal, steerStopJournal, turnsJournal, value } from './support/c7-replay';
import { clickRevealed } from './support/hover';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';

// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now.
const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));

const test = base.extend<{ editor: MawsLaunch }>({
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  editor: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the editor page needs a harness build (pnpm e2e:composer)');
    const maws = await launchMaws({ env: { MAWS_HARNESS: '1', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config } });
    try {
      await use(maws);
    } finally {
      await maws.cleanup();
    }
  },
});

let scratch: string; // realpath'd: /private/tmp/…
let repo: string;
let config: string;
const transcriptSession = randomUUID();
const bodyA = Array.from({ length: 40 }, (_, i) => `first paste line ${i + 1}`).join('\n');
const bodyB = Array.from({ length: 40 }, (_, i) => `second paste line ${i + 1}`).join('\n');

test.beforeAll(() => {
  scratch = realpathSync(mkdtempSync('/tmp/maws-c7-composer-'));
  repo = join(scratch, 'repo');
  mkdirSync(join(repo, 'src'), { recursive: true });
  writeFileSync(join(repo, 'src/a.ts'), 'export const a = 1;\n');
  const git = (...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'user.name=MAWS e2e', '-c', 'user.email=e2e@example.test', ...args], { env: isolatedGitEnv(), cwd: repo, stdio: 'ignore' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'init');

  // The scratch config home: one transcript for the repository (C4 discovers it: an indexed record, so drafts persist),
  // and the terminal's history with two pastes of one display and two bodies, the second in the paste cache.
  config = join(scratch, 'claude-config');
  const project = join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'));
  mkdirSync(project, { recursive: true });
  const record = { parentUuid: null, isSidechain: false, type: 'user', message: { role: 'user', content: 'an earlier prompt' }, uuid: randomUUID(), timestamp: '2026-09-28T10:00:00.000Z', cwd: repo, sessionId: transcriptSession, version: '2.1.283' };
  writeFileSync(join(project, `${transcriptSession}.jsonl`), `${JSON.stringify(record)}\n`);
  const hashB = createHash('sha256').update(bodyB).digest('hex').slice(0, 16);
  mkdirSync(join(config, 'paste-cache'));
  writeFileSync(join(config, 'paste-cache', `${hashB}.txt`), bodyB);
  const history = [
    { display: '[Pasted text #1 +40 lines]', pastedContents: { '1': { id: 1, type: 'text', content: bodyA } }, timestamp: Date.parse('2026-09-28T10:01:00.000Z'), project: repo, sessionId: transcriptSession },
    { display: '[Pasted text #1 +40 lines]', pastedContents: { '1': { id: 1, type: 'text', contentHash: hashB } }, timestamp: Date.parse('2026-09-28T10:02:00.000Z'), project: repo, sessionId: transcriptSession },
  ];
  writeFileSync(join(config, 'history.jsonl'), history.map((row) => JSON.stringify(row)).join('\n') + '\n');
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type EditorWindow = Window & { __maws_editor: EditorHarnessApi; __c7: { batches: { appSessionId: string; events: SessionEvent[] }[] } };

async function openEditor(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __c7?: { batches: unknown[] } };
    if (!w.__c7) {
      const log = { batches: [] as unknown[] };
      w.__c7 = log;
      window.maws.on('session.eventBatch', (payload) => log.batches.push(payload));
    }
    location.hash = 'editor';
  });
  await page.waitForFunction(() => (window as unknown as Partial<EditorWindow>).__maws_editor !== undefined);
}

const show = (page: Page, pane: EditorPane) => page.evaluate((p) => (window as unknown as EditorWindow).__maws_editor.show(p), pane);
const serialized = (page: Page) => page.evaluate(() => (window as unknown as EditorWindow).__maws_editor.serialize());
const sent = (page: Page, id: string) =>
  page.evaluate(
    (appSessionId) =>
      (window as unknown as EditorWindow).__c7.batches
        .filter((b) => b.appSessionId === appSessionId)
        .flatMap((b) => b.events)
        .filter((e) => e.kind === 'user.message' && !e.isReplay)
        .map((e) => (e as Extract<SessionEvent, { kind: 'user.message' }>).content),
    id,
  );
const message = (page: Page) => page.getByRole('textbox', { name: 'Message', exact: true });

async function launchEditor(page: Page, id: string, journal: string): Promise<string | null> {
  await openEditor(page);
  await launchReady(page, id, journal);
  const status = value(await invoke(page, 'session.status', { appSessionId: id }));
  await show(page, { appSessionId: id, cwd: repo, sessionId: status.engineSessionId });
  await expect(message(page)).toBeVisible();
  await message(page).click();
  return status.engineSessionId;
}

async function clearEditor(page: Page) {
  await message(page).click();
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Backspace');
  await expect.poll(async () => (await serialized(page))?.display).toBe('');
}

// A paste as the system delivers it: a ClipboardEvent carrying text or files.
async function paste(page: Page, item: { text: string } | { file: { name: string; type: string; base64: string } }) {
  // P5 O3-B (a flaky pass of e2e:c7, run 40847569515): the editor is not editable while a send is pending, which outlasts
  // the session's event a case waits for, so the paste waits for it to be editable again
  await page.locator('[contenteditable="true"]').waitFor();
  await page.evaluate((it) => {
    const target = document.querySelector('[contenteditable="true"]') as HTMLElement;
    const data = new DataTransfer();
    if ('text' in it) data.setData('text/plain', it.text);
    else data.items.add(new File([Uint8Array.from(atob(it.file.base64), (c) => c.charCodeAt(0))], it.file.name, { type: it.file.type }));
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, item);
}

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

// UX wave U4a (l3-input-08 and -09; charter §5.4 and §5.8 as amended): Enter sends the draft whatever its line count,
// Shift+Enter and Option+Enter break the line, an input method's Enter never sends, and only a paste past 20,000
// characters becomes a chip, framed in the terminal's tags at the send.
test('the editor: ↑ recalls the terminal’s prompt with its pasted body; Enter sends, ⇧Enter and ⌥Enter break the line, a composing Enter never sends; @ and / insert; a long paste, an image and a dropped file attach', async ({ editor }) => {
  test.setTimeout(120_000);
  const { page } = editor;
  const id = 'c7-editor';
  await openEditor(page);
  value(await invoke(page, 'session.projects.add', { directory: repo })); // the scratch repository is a directory main lists, for `@`
  const sessionId = await launchEditor(page, id, turnsJournal(scratch, id, 5));
  const display = async () => (await serialized(page))?.display;
  const idle = () => expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id })).turn).toBeNull();

  await test.step('the terminal’s history, two pastes of one display told apart', async () => {
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await serialized(page))?.pastedContents['1']?.content).toBe(bodyB); // the newer, from the paste cache
    await page.keyboard.press('ArrowUp');
    await expect.poll(async () => (await serialized(page))?.pastedContents['1']?.content).toBe(bodyA); // the older, inline
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('ArrowDown');
    await expect.poll(display).toBe('');
  });

  await test.step('keys', async () => {
    await page.keyboard.type('hello');
    await page.keyboard.press('Enter');
    await expect.poll(() => sent(page, id)).toEqual(['hello']);
    await expect.poll(display).toBe('');
    await page.keyboard.type('two');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('lines');
    await page.keyboard.press('Alt+Enter');
    await page.keyboard.type('three');
    await expect.poll(display).toBe('two\nlines\nthree');
    await page.keyboard.press('Enter');
    await expect.poll(() => sent(page, id)).toEqual(['hello', 'two\nlines\nthree']);
    await expect.poll(display).toBe('');
    // an Enter that belongs to an input method's composition is the IME's, never a send: the marker typed after it goes
    // out in the same message
    await page.keyboard.type('ime');
    await page.evaluate(() => document.querySelector('[contenteditable="true"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true })));
    await page.keyboard.type('marker');
    await page.keyboard.press('Enter');
    await expect.poll(() => sent(page, id)).toEqual(['hello', 'two\nlines\nthree', 'ime\nmarker']);
    await expect.poll(display).toBe('');
    await idle(); // the last prompt's turn has run, so the transcript the recall reads holds it
    await page.keyboard.press('ArrowUp'); // what was sent here is recalled first, and ↓ goes back to the draft
    await expect.poll(display).toBe('ime\nmarker');
    await page.keyboard.press('ArrowDown');
    await expect.poll(display).toBe('');
  });

  await test.step('@ and /', async () => {
    await idle(); // the first turn's system/init completed the catalogue
    await page.keyboard.type('@a.ts');
    const mentions = page.getByRole('listbox', { name: 'Mention' });
    await expect(mentions.getByRole('option', { name: 'src/a.ts' })).toBeVisible();
    await page.keyboard.press('Enter');
    await expect(mentions).toBeHidden();
    await expect.poll(async () => (await serialized(page))?.content).toBe('@src/a.ts');
    await clearEditor(page);
    await page.keyboard.type('/compact');
    await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/compact');
    await page.keyboard.press('Enter');
    await expect.poll(display).toBe('/compact');
    await page.keyboard.type('notes');
    await expect.poll(async () => (await serialized(page))?.content).toBe('/compact notes');
    await clearEditor(page);
  });

  await test.step('paste and drop', async () => {
    // a paste of up to 20,000 characters stays text, whatever its lines
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1} of the paste`).join('\n');
    await paste(page, { text: lines });
    await expect.poll(display).toBe(lines);
    await expect(page.locator('[data-pasted]')).toHaveCount(0);
    await clearEditor(page);
    const body = Array.from({ length: 400 }, (_, i) => `line ${i + 1} of a long paste, which together pass the chip's bound`).join('\n');
    expect(body.length).toBeGreaterThan(20_000);
    await paste(page, { text: body });
    await expect(page.getByText('Pasted text #1 +400 lines')).toBeVisible();
    await page.keyboard.type(' then </pasted_content> done');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await sent(page, id)).length).toBe(4);
    const content = (await sent(page, id))[3] as string;
    const tag = sessionId === null ? '[0-9a-f]{4}' : createHash('sha256').update(sessionId).digest('hex').slice(0, 4);
    const framed = new RegExp(`^\\n\\n<pasted_content id="(${tag})">\\n([\\s\\S]*)\\n</pasted_content id="\\1">\\n then <\\\\/pasted_content> done$`);
    const match = framed.exec(content);
    expect(match, content).not.toBeNull();
    expect(match![2]).toBe(body);

    // a screenshot attaches beside the text and goes as an image block before it
    await paste(page, { file: { name: 'shot.png', type: 'image/png', base64: PNG } });
    await expect(page.getByRole('list', { name: 'attachments' }).getByText('shot.png')).toBeVisible();
    await page.keyboard.type('what is this');
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await sent(page, id)).length).toBe(5);
    const blocks = (await sent(page, id))[4] as { type: string; source?: { media_type: string } }[];
    expect(blocks.map((b) => [b.type, b.source?.media_type ?? null])).toEqual([['image', 'image/png'], ['text', null]]);

    // a file dropped without a path (from a browser) is read as text into an atom named after it, where it was dropped:
    // at the start of the line, ahead of the text the caret sits after
    await expect.poll(async () => (await serialized(page))?.display).toBe('');
    await page.keyboard.type('end of line');
    await page.evaluate(() => {
      const target = document.querySelector('[contenteditable="true"]') as HTMLElement;
      const data = new DataTransfer();
      data.items.add(new File(['alpha\nbeta\ngamma'], 'notes.txt', { type: 'text/plain' }));
      const box = target.getBoundingClientRect();
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true }));
    });
    await expect(page.getByText('notes.txt +3 lines')).toBeVisible();
    expect((await serialized(page))?.pastedContents['1']?.content).toBe('alpha\nbeta\ngamma');
    expect((await serialized(page))?.display).toBe('[Pasted text #1 +3 lines]end of line');
  });
  expect(editor.consoleErrors()).toEqual([]);
});

// ---- the composer surface ------------------------------------------------------------------------------------

type CardsWindow = Window & { __maws_cards: CardsHarnessApi; __c7: { batches: { appSessionId: string; events: SessionEvent[] }[] } };

async function openComposerPage(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __c7?: { batches: unknown[] } };
    if (!w.__c7) {
      const log = { batches: [] as unknown[] };
      w.__c7 = log;
      window.maws.on('session.eventBatch', (payload) => log.batches.push(payload));
    }
    location.hash = 'composer';
  });
  await page.waitForFunction(() => (window as unknown as Partial<CardsWindow>).__maws_cards !== undefined);
}
const showPanes = (page: Page, panes: [HarnessPane, HarnessPane]) => page.evaluate((p) => (window as unknown as CardsWindow).__maws_cards.show(p), panes);
const pane = (page: Page, index: 0 | 1) => page.getByRole('region', { name: `pane ${index}` });
const messageIn = (page: Page, index: 0 | 1) => pane(page, index).getByRole('textbox', { name: 'Message', exact: true }); // exact: an open inline edit is "Edited message"
const control = (page: Page, index: 0 | 1) => pane(page, index).locator('[data-submit-state]');
const statusOf = async (page: Page, id: string) => value(await invoke(page, 'session.status', { appSessionId: id }));
// The frames the engine host wrote to the engine, from its own journal of the launch (W10: a steer's priority).
type OutFrame = { type?: string; uuid?: string; priority?: string; message?: { content?: unknown }; request?: { subtype?: string; send_now?: unknown; message_uuid?: unknown } }; // U4a: a send-now request's two keys
async function outFrames(page: Page, id: string): Promise<OutFrame[]> {
  return readFileSync((await statusOf(page, id)).journalPath, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line) as { direction: string; frame: OutFrame })
    .filter((row) => row.direction === 'out')
    .map((row) => row.frame);
}
const COUNT = 'Count to 30 slowly. For each number use a separate Bash call sleep 1; echo NUMBER. Start now.';
const stackOf = (page: Page, index: 0 | 1) => pane(page, index).getByRole('region', { name: 'Queued messages' });
const transcriptOf = (page: Page, index: 0 | 1) => pane(page, index).locator('[data-transcript-scroller]');
const queueOf = async (page: Page, id: string) => value(await invoke(page, 'session.queue.list', { appSessionId: id }));
// The scratch config home's session, by its app id once main has indexed it.
async function indexedSession(page: Page): Promise<string> {
  let id = '';
  await expect.poll(async () => (id = value(await invoke(page, 'session.list', {})).sessions.find((s) => s.engineSessionId === transcriptSession)?.appId ?? '')).not.toBe('');
  return id;
}

// A session's composer with its transcript above it, alone on the page: whatever the page showed has left it first.
async function showSession(page: Page, id: string): Promise<void> {
  await showPanes(page, [null, null]);
  await expect(messageIn(page, 0)).toHaveCount(0);
  await showPanes(page, [{ composer: id, transcript: true, stacked: true }, null]);
  await messageIn(page, 0).click();
}
// Words typed into the box and sent by `key`; the box is cleared by the send before the next words are typed.
async function write(page: Page, words: string, key: 'Enter' | 'Meta+Enter'): Promise<void> {
  await page.keyboard.type(words);
  await page.keyboard.press(key);
  await expect(messageIn(page, 0), 'the box is cleared by the send').toHaveText('');
}
// A turn running behind the count (`steerStopJournal`, held at its next `user` write), its prompt drawn.
async function countRunning(page: Page, id: string, journal: string): Promise<void> {
  await launchReady(page, id, journal);
  await showSession(page, id);
  await write(page, COUNT, 'Enter');
  await expect.poll(async () => (await statusOf(page, id)).turn).not.toBeNull();
  await expect(transcriptOf(page, 0)).toContainText('Count to 30 slowly');
}

// What waits behind a running turn (UX wave U4a and U4b; W10): three sessions of one launch, each over the engine's own
// recorded answers. Not the `shell` pane, the real SessionPane: a replayed launch writes no index record, and that pane
// shows a session with none as unstarted.
test('what waits behind a turn: ⌘. holds it all and Resume sends it in order; Send now takes a message kept for after the turn past a running command; three fold to one line; ↑ takes the waiting messages back, the newest first', async ({ editor }) => {
  test.setTimeout(150_000);
  const { page } = editor;
  const list = stackOf(page, 0);
  const typesOf = async (id: string) => (await outFrames(page, id)).filter((f) => f.type === 'control_request').map((f) => f.request?.subtype);
  const writes = async (id: string, content: string) => (await outFrames(page, id)).filter((f) => f.type === 'user' && f.message?.content === content);
  await openComposerPage(page);

  await test.step('Stop and Resume', async () => {
    const id = 'u4a-stop';
    await countRunning(page, id, steerStopJournal(scratch, id, 2));
    const [first, second] = ['First, list the numbers so far.', 'Second, reply exactly RESUMED.'];
    await write(page, first, 'Meta+Enter'); // for after the turn: MAWS's queue holds it
    await write(page, second, 'Enter'); // the `next` steer, written into the running turn (seq 146)
    await expect(list.locator('li')).toHaveCount(2);
    await expect(list.locator('li[data-queue-state="after"]')).toContainText(first);
    await expect(list.locator('li[data-queue-state="next"]')).toContainText(second);
    await expect.poll(async () => (await writes(id, second)).map((f) => f.priority)).toEqual(['next']);
    expect(await writes(id, first), 'a message kept for after the turn is not written while it runs').toEqual([]);
    await expect(control(page, 0)).toHaveAttribute('data-submit-state', 'stop');
    await page.keyboard.press('Meta+.'); // the one app-level Stop, from the editor: what waits is held first, then the turn stops

    await expect.poll(async () => (await statusOf(page, id)).turn).toBeNull();
    await expect(list.locator('li[data-queue-state="held"] [data-row-text]')).toHaveText([first, second]);
    await expect(list.locator('header')).toContainText('Queue paused because you interrupted');
    const controls = await typesOf(id);
    expect(controls.indexOf('cancel_async_message'), 'the steer is withdrawn before the interrupt').toBeGreaterThan(-1);
    expect(controls.indexOf('interrupt')).toBeGreaterThan(controls.indexOf('cancel_async_message'));

    await list.locator('header').getByRole('button', { name: 'Resume' }).click();
    const released = async () => (await outFrames(page, id)).filter((f) => f.type === 'user' && f.priority === undefined && (f.message?.content === first || f.message?.content === second)).map((f) => f.message?.content);
    await expect.poll(released).toEqual([first, second]); // the oldest at once (seq 199), the next when its turn ends
    await expect(list).toHaveCount(0);
  });

  // The queue's promote at `next`, then the engine's send-now request for the uuid it answered (`sendNowAfterJournal`,
  // `uxwave/u4b-two-1`): the replay holds at each recorded write until the host writes it.
  await test.step('Send now', async () => {
    const id = 'u4b-send-now-after';
    await launchReady(page, id, sendNowAfterJournal(scratch, id));
    await showSession(page, id);
    await write(page, 'Run the long command in the foreground.', 'Enter'); // seq 12; its Bash call then runs (32)
    await expect.poll(async () => (await statusOf(page, id)).turn).not.toBeNull();
    const steered = 'Reply with one word at the next step.';
    const later = 'Reply with another word now.';
    await write(page, steered, 'Enter'); // at the next step (37)
    await write(page, later, 'Meta+Enter');
    const after = list.locator('li[data-queue-state="after"]');
    await expect(after).toContainText(later);
    await expect.poll(async () => (await writes(id, steered)).map((f) => f.priority)).toEqual(['next']);
    const sendNow = after.getByRole('button', { name: 'Send now' });
    await expect(sendNow).toBeEnabled();
    await clickRevealed(after, sendNow);

    // the promote at `next` (40), then the request naming the promoted message (41); nothing held or paused
    await expect.poll(async () => (await typesOf(id)).filter((t) => t === 'interrupt').length).toBe(1);
    const frames = await outFrames(page, id);
    const promoted = frames.findIndex((f) => f.type === 'user' && f.message?.content === later);
    const request = frames.findIndex((f) => f.type === 'control_request' && f.request?.subtype === 'interrupt');
    expect(request, 'the request after the promote’s frame').toBeGreaterThan(promoted);
    expect(frames[request]!.request).toEqual({ subtype: 'interrupt', send_now: true, message_uuid: frames[promoted]?.uuid });
    expect((await writes(id, later)).map((f) => f.priority), 'written once, at the next step').toEqual(['next']);
    expect(await typesOf(id), 'Send now holds nothing').not.toContain('cancel_async_message');

    // the command moved (46) and the turn was cut (`aborted_tools`, 50); both messages started (53, 54) and their rows leave
    await expect(transcriptOf(page, 0)).toContainText('Ended for your message after');
    await expect(list.locator('li')).toHaveCount(0);
    expect((await queueOf(page, id)).paused).toBe(false);
  });

  // Under the indexed session: a take-back stages in the session's draft store, which refuses a session it does not hold.
  await test.step('take back', async () => {
    const id = await indexedSession(page);
    await countRunning(page, id, steerStopJournal(scratch, 'u4a-take-back'));
    const [steered, later] = ['Count only to ten.', 'Then say the total.'];
    await write(page, steered, 'Enter'); // at the next step (seq 146)
    await write(page, later, 'Meta+Enter'); // after the turn, the newer
    // a third folds the stack to one line, which opens on a click; its row deleted, the two are drawn as rows again
    const last = 'And name the largest.';
    await write(page, last, 'Meta+Enter');
    const fold = list.getByRole('button', { name: `3 queued · Next: ${steered}` });
    await expect(fold).toHaveAttribute('aria-expanded', 'false');
    await expect(list.locator('li')).toHaveCount(0);
    await fold.click();
    await expect(list.locator('li [data-row-text]')).toHaveText([steered, later, last]);
    const newest = list.locator('li').filter({ hasText: last });
    await clickRevealed(newest, newest.getByRole('button', { name: 'Delete' }));
    await expect(list.locator('li')).toHaveCount(2);
    await messageIn(page, 0).click();

    // the newest is the one kept for after the turn: removed from MAWS's queue, and nothing is written to the engine
    await page.keyboard.press('ArrowUp');
    await expect(messageIn(page, 0)).toHaveText(later);
    await expect(messageIn(page, 0), 'the box is the editor’s again once the take-back has settled').toHaveAttribute('contenteditable', 'true');
    await expect(list.locator('li')).toHaveCount(1);
    await expect(list.locator('li[data-queue-state="next"]')).toContainText(steered);
    expect((await queueOf(page, id)).entries.filter((e) => e.state === 'queued')).toEqual([]);
    expect(await typesOf(id)).not.toContain('cancel_async_message');

    // with the box emptied, ↑ takes the one at the next step: withdrawn from the engine (the recorded `cancel_async_message`)
    await messageIn(page, 0).click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await expect(messageIn(page, 0)).toHaveText('');
    // the emptied box reaches the draft store (750 ms after the change) before ↑: a take-back stages only where no draft
    // with a document is kept, and the first message, loaded and settled, was one (decision 13, the claim)
    await expect.poll(async () => value(await invoke(page, 'session.drafts.get', { appSessionId: id as never })), { timeout: 10_000 }).toBeNull();
    await page.keyboard.press('ArrowUp');
    await expect(messageIn(page, 0)).toHaveText(steered);
    await expect(list).toHaveCount(0);
    expect(await typesOf(id)).toContain('cancel_async_message');
    expect((await queueOf(page, id)).steers ?? []).toEqual([]);
    expect((await statusOf(page, id)).turn, 'taking a message back stops nothing').not.toBeNull();
  });
  expect(editor.consoleErrors()).toEqual([]);
});

// W3 (B6): Edit turns the bubble itself into an editor; its Send rewinds this session to that message and resends.
test('edit in place: Esc puts the bubble back; Send rewinds to the message and resends, the bubble replaced by the edited one', async ({ editor }) => {
  const { page } = editor;
  const id = 'c7-edit-in-place';
  await openComposerPage(page);
  await launchReady(page, id, rewindJournal(scratch, id, 'answered'));
  await showPanes(page, [{ composer: id, transcript: true }, null]);
  for (const text of ['turn one', 'turn two']) {
    await messageIn(page, 0).click();
    await page.keyboard.type(text);
    await page.keyboard.press('Enter');
    await expect.poll(() => sent(page, id)).toContain(text);
    await expect.poll(async () => (await statusOf(page, id)).turn).toBeNull();
  }
  const bubble = pane(page, 0).locator('.transcript-user').filter({ hasText: 'turn two' });
  await clickRevealed(bubble, bubble.getByRole('button', { name: 'Edit' }));
  const inlineEditor = pane(page, 0).getByRole('region', { name: 'Edit your message' });
  const field = inlineEditor.getByRole('textbox', { name: 'Edited message' });
  // Esc in it leaves the message as it was, and nothing is written
  await expect(field).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(inlineEditor).toHaveCount(0);
  expect((await outFrames(page, id)).some((f) => f.request?.subtype === 'rewind_conversation'), 'Esc rewinds nothing').toBe(false);

  await clickRevealed(bubble, bubble.getByRole('button', { name: 'Edit' }));
  await expect(field).toHaveValue('turn two');
  await expect(field).toBeFocused();
  await expect(messageIn(page, 0)).toHaveText(''); // nothing is pulled into the composer
  await page.keyboard.press('End');
  await page.keyboard.type(' edited');
  await inlineEditor.getByRole('button', { name: 'Send' }).click();

  await expect.poll(() => sent(page, id)).toEqual(['turn one', 'turn two', 'turn two edited']);
  await expect(inlineEditor).toHaveCount(0);
  await expect(pane(page, 0).locator('[data-edit-mode]')).toHaveCount(0);
  await expect(pane(page, 0).locator('.transcript-user').filter({ hasText: /^turn two$/ })).toHaveCount(0); // the rewound bubble left with its turn
  const frames = await outFrames(page, id);
  expect(frames.filter((f) => f.type === 'control_request' && f.request?.subtype === 'rewind_conversation')).toHaveLength(1);
  expect(frames.filter((f) => f.type === 'user')).toHaveLength(3);
  expect(editor.consoleErrors()).toEqual([]);
});

// The rendered box of an element, read in the page.
const spanOf = (locator: Locator) =>
  locator.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return { left: box.left, right: box.right };
  });

// The draft, and board 505 (UX wave U11a M3; the execution document's Interfaces §E): C5's own session pane reserves its
// transcript's scrollbar gutter, and the same under its composer, so under classic scrollbars the composer's column is a
// transcript row's. Both over the indexed session of the scratch config home, in a launch of its own for the setting.
// eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
test('an indexed session keeps its draft across a tab switch and a reload; under classic scrollbars its pane’s composer column and a transcript row share both edges (board 505)', async ({}, testInfo) => {
  testInfo.skip(!HARNESS_BUILT, 'the composer page needs a harness build (pnpm e2e:composer)');
  const maws = await launchMaws({ env: { MAWS_HARNESS: '1', MAWS_ENGINE_REPLAY: '1', CLAUDE_CONFIG_DIR: config }, appKitDefaults: { AppleShowScrollBars: 'Always' } });
  try {
    const { page } = maws;
    await openComposerPage(page);
    const appId = await indexedSession(page);
    await showPanes(page, [{ composer: appId }, null]);
    await messageIn(page, 0).click();
    await page.keyboard.type('a composer draft');
    await expect.poll(async () => value(await invoke(page, 'session.drafts.get', { appSessionId: appId as never }))).not.toBeNull(); // written 750 ms after the last key
    await showPanes(page, [null, null]);
    await expect(messageIn(page, 0)).toHaveCount(0);
    await showPanes(page, [{ composer: appId }, null]);
    await expect(messageIn(page, 0)).toHaveText('a composer draft');
    await page.reload();
    await openComposerPage(page);
    await showPanes(page, [{ composer: appId }, null]);
    await expect(messageIn(page, 0)).toHaveText('a composer draft');
    expect(maws.consoleErrors()).toEqual([]);

    await showPanes(page, [{ composer: appId, shell: true }, null]);
    const p = pane(page, 0);
    const row = p.locator('.transcript-row[data-kind="user"]').first();
    await expect(row).toBeVisible();
    const gutter = await p.locator('[data-transcript-scroller]').evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth);
    expect(gutter, "the transcript reserves its scrollbar's gutter (classic scrollbars)").toBeGreaterThan(0);
    const [column, line] = [await spanOf(p.locator('[data-composer]').locator('xpath=..')), await spanOf(row)];
    expect(Math.abs(column.left - line.left), `the composer's column starts where a transcript row does (${column.left} against ${line.left})`).toBeLessThan(0.5);
    expect(Math.abs(column.right - line.right), `and ends where it does (${column.right} against ${line.right})`).toBeLessThan(0.5);
  } finally {
    await maws.cleanup();
  }
});

// The two-pane harness leaves a composer narrower than the native window, as a split or a side surface does. A plugin's
// mode drawing (a remote SessionMode) is a non-shrinking toolbar item: even its own cap must fit a narrow split column.
test('in a narrow composer the tools and a plugin’s mode drawing wrap inside the footer, with no overlap and no cut label', async ({ editor }) => {
  const { page, app } = editor;
  const resize = async (width: number) => {
    await app.evaluate(({ BrowserWindow }, w) => {
      const window = BrowserWindow.getAllWindows()[0]!;
      window.setMinimumSize(0, 0);
      window.setContentSize(w, 820);
    }, width);
    await expect.poll(() => page.evaluate(() => innerWidth)).toBe(width);
  };
  const plain = 'acceptance-footer';
  await openComposerPage(page);
  await launchReady(page, plain, turnsJournal(scratch, plain, 1), { cwd: repo });
  await showPanes(page, [{ composer: plain }, null]);
  const tools = pane(page, 0).getByRole('toolbar', { name: 'Composer tools' });
  await expect(tools.getByRole('button', { name: /^Model / })).toBeVisible();
  for (const width of [1280, 620]) {
    await resize(width);
    const controls = await tools.getByRole('button').evaluateAll((buttons) => buttons.map((button) => {
      const r = button.getBoundingClientRect();
      const parent = button.closest('[role="toolbar"]')!.getBoundingClientRect();
      return { label: button.getAttribute('aria-label'), x: r.x, y: r.y, right: r.right, bottom: r.bottom, width: r.width,
        contained: r.x >= parent.x - 1 && r.right <= parent.right + 1 && r.y >= parent.y - 1 && r.bottom <= parent.bottom + 1,
        clipped: button.scrollWidth > button.clientWidth + 1 };
    }));
    for (const [i, control] of controls.entries()) {
      expect(control.contained, `${width}: ${control.label} stays inside the footer`).toBe(true);
      expect(control.width, `${width}: ${control.label} keeps a hit target`).toBeGreaterThan(16);
      expect(control.clipped, `${width}: ${control.label} is not cut off`).toBe(false);
      for (const other of controls.slice(i + 1)) {
        const overlap = Math.min(control.right, other.right) - Math.max(control.x, other.x) > 1 && Math.min(control.bottom, other.bottom) - Math.max(control.y, other.y) > 1;
        expect(overlap, `${width}: ${control.label} and ${other.label} do not overlap`).toBe(false);
      }
    }
  }

  const recording = readFileSync(join(REPO_ROOT, 'spikes/protocol-probe/fixtures/pass3/mods-surface-render-sites.jsonl'), 'utf8');
  const labels = ['Repository investigation with the full workspace dependency graph enabled', 'Focus'];
  const ids = ['acceptance-plugin-mode-long', 'acceptance-plugin-mode-short'];
  for (const [index, id] of ids.entries()) {
    const journal = join(scratch, `${id}.jsonl`);
    // Keep the recorded hooked tree and handshake; change only the label's length.
    writeFileSync(journal, recording.replaceAll('MODS_PROBE_MODE modes=0', labels[index]));
    await launchReady(page, id, journal, { cwd: repo });
  }
  await showPanes(page, [{ composer: ids[0], transcript: true }, { composer: ids[1], transcript: true }]);
  for (const width of [1280, 620]) {
    await resize(width);
    for (const index of [0, 1] as const) {
      const toolbar = pane(page, index).getByRole('toolbar', { name: 'Composer tools' });
      const mode = toolbar.getByLabel('Plugin modes');
      await expect(mode).toHaveText(labels[index]);
      const geometry = await mode.evaluate((element) => {
        const bounds = element.getBoundingClientRect();
        const parent = element.closest('[role="toolbar"]')!.getBoundingClientRect();
        return { width: bounds.width, parentWidth: parent.width,
          contained: bounds.left >= parent.left - 1 && bounds.right <= parent.right + 1 && bounds.top >= parent.top - 1 && bounds.bottom <= parent.bottom + 1,
          clipped: element.scrollWidth > element.clientWidth + 1 || element.scrollHeight > element.clientHeight + 1 };
      });
      if (width === 620) expect(geometry.parentWidth, 'exercise a split footer narrower than the 256px mode cap').toBeLessThan(256);
      expect(geometry.contained, `${width}: pane ${index} plugin drawing stays inside its footer`).toBe(true);
      expect(geometry.width).toBeGreaterThan(16);
      if (index === 1) expect(geometry.clipped, `${width}: the ordinary short mode label is not cut off`).toBe(false);
    }
  }
  expect(editor.consoleErrors()).toEqual([]);
});
