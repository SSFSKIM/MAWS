// e2e:lane-a: what a person meets in the app over the sminos stand-ins, each scene a whole path across the page, main, the
// daemon and the stand-in, whose logic the unit suites hold (src/services/lane-a, src/renderer/src/lane-a, src/services/
// sheet, src/services/task-board, src/renderer/src/task-board). A terminal session on this Mac driven through its bridge
// (docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md), the bridge being the fake (test/support/fake-bridge.ts) on the
// launch's scratch sminos home, and no `claude` running; the question sheet over the stand-in door
// (test/support/fake-sminos-cli.mjs); the Task Board over its own (test/support/fake-sminos-board.mjs).
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { answerLines } from './support/answer-lines'; // board ticket 815
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { FULL_CAPABILITIES, startFakeBridge, type FakeBridge, type FakeBridgeOptions } from '../test/support/fake-bridge';
import { ScratchRepo } from '../test/support/scratch-repo';
import { StoreFixture } from '../test/support/store-fixture';
import { launchMaws, test, type MawsLaunch } from './support/launch';
import { assistantRecord, backgroundAgentRecords, backgroundAgentSidecars, backgroundBashRecords, backgroundWorker, CATALOG, editTurnRecords, terminalSession, turnEndRecords, userRecord, type BackgroundAgent, type TerminalSession } from './support/lane-a';
import { park, seam, stagedMove, successorRows, writeSuccessor } from '../test/support/staged-move'; // board 940
import { addressed } from './support/address';
import { activeMainTab, backToTabs, openSurface, pageRegion, pageTitle, sessionCard, showSessionCards, surface } from './support/shell';
import { listHeading, showView, sidebarOf, sidebarRow, waitingRow } from './support/sidebar';
import { asked, FAKE_SMINOS, fixtureSession, rewriteState, seedRecord, withdrawn } from '../test/support/sheet-records'; // the question sheet
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy';
import { sheetCallRecords, sheetWaitingRow } from './support/sheet-look';
import { FAKE_SMINOS_BOARD, heardCalls, seedStore, stageStep, storeOf } from '../test/support/task-board-records'; // the Task Board
import { holdLinked, LINKED_LOG, LINKED_PDF, LINKED_REPORT, linkedCopy, linkedMedia, linkRecordOf, media, storeWithFiles } from '../test/support/task-board-files';
import { linkPoint, REPORT } from '../test/support/task-board-html';
import { AGAIN_PATH, AGAIN_SENT, reportingPreview, reportingQuestion } from '../test/support/sheet-html';
import { TASK_MARK } from '../src/shared/task-board/counts';
import { httpServer, httpsServer } from '../apps/sheet-page/e2e/sealed-frame';
import { framePlacement, trustedNameHook } from './support/sealed-frame-app';

function invoke<N extends CommandName>(page: Page, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  return page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name as string, input as unknown] as const) as Promise<CommandResult<N>>;
}

function value<N extends CommandName>(result: CommandResult<N>) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

interface Case {
  maws: MawsLaunch;
  page: Page;
  store: StoreFixture;
  repo: ScratchRepo;
  sid: string;
  appId: string;
  transcript: string;
  terminal: TerminalSession | null;
  cleanups: (() => Promise<void>)[]; // board 940: what else the case started (a background worker), ended after it
}

const T0 = '2026-10-28T10:00:00.000Z';
const main = (page: Page) => page.locator('[data-region="main"]');
const editor = (page: Page) => main(page).getByRole('textbox', { name: 'Message' });
const notice = (page: Page) => main(page).getByRole('note');
const lines = (page: Page) => main(page).getByRole('region', { name: 'Messages being sent' }); // RW6

// The fake's commands of one op, their bodies in order.
const bodies = (bridge: FakeBridge, op: string) => bridge.commands.filter((c) => c.op === op).map((c) => c.body);

// The pane's request card, and the decisions the fake took, each with its request. UX wave U1b: the card is drawn in
// the session's transcript (in its call's row, or at the end), never in the composer's place.
const card = (page: Page) => main(page).locator('[data-request-card]');
// UX wave U1b: the transcript's end (§E `EndRegion`), and the row the transcript draws for a question's call.
const end = (page: Page) => main(page).locator('[data-request-end]');
const questionRow = (page: Page, call: string) => main(page).locator(`[data-row-id="question:${call}"] .transcript-row`);
// A question receipt's lines as the row reads them: "header→answer" each (the arrow is the row's own glyph).
const receiptLines = (row: Locator) => answerLines(row.locator('[data-question]'));
const decided = (bridge: FakeBridge) => bridge.decisions.map((d) => ({ request: d.request, ...d.body }));
const AS_MAWS = { by: 'maws', launch: 'launch-1' }; // every decision MAWS posts names itself and the launch it was read under
// The bridge's sentence as MAWS shows one: its first letter capitalised (session/controls/lane-a.ts).
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const badge = (maws: MawsLaunch) => maws.app.evaluate(({ app }) => app.dock?.getBadge() ?? '');

// UX wave U1b: rows of a terminal session's file, chained after `after`, as the engine writes them (the recorded shapes of
// spikes/protocol-probe/fixtures/uxwave/u3-sminos-r1-terminal.transcript.jsonl and of the arrivals reader's tests,
// src/shared/engine/arrival.test.ts; the content invented). The stand-in bridge writes nothing into the transcript
// (test/support/fake-bridge.ts), so a scene writes the call a question names, and later the answer's delivery, itself.
function fileRows(sessionId: string, cwd: string, after: string, at: string) {
  let last = after;
  let tick = Date.parse(at);
  const next = (row: Record<string, unknown>): Record<string, unknown> => {
    const uuid = randomUUID();
    const record = { cwd, sessionId, timestamp: new Date((tick += 1_000)).toISOString(), isSidechain: false, userType: 'external', version: '2.1.300', ...row, uuid, parentUuid: last };
    last = uuid;
    return record;
  };
  const message = (content: unknown[], stop: string) => ({ id: `msg_${randomUUID().slice(0, 8)}`, type: 'message', role: 'assistant', model: 'claude-opus-4-5', content, stop_reason: stop, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 20 } });
  return {
    prompt: (text: string) => next({ type: 'user', message: { role: 'user', content: text } }),
    call: (id: string, name: string, input: Record<string, unknown>) => next({ type: 'assistant', message: message([{ type: 'tool_use', id, name, input }], 'tool_use') }),
    result: (id: string, text: string, toolUseResult: unknown = text) => next({ type: 'user', toolUseResult, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text }] } }),
    text: (text: string) => next({ type: 'assistant', message: message([{ type: 'text', text }], 'end_turn') }),
    turnEnd: () => [
      next({ type: 'system', subtype: 'stop_hook_summary', hookCount: 0, hookInfos: [], hookErrors: [], preventedContinuation: false, stopReason: '', hasOutput: false, level: 'suggestion' }),
      next({ type: 'system', subtype: 'turn_duration', durationMs: 1200, isMeta: false }),
    ],
    // The two ways the ask mod's delivery is held in the file: the session idle, a prompt the plugin submits, which opens
    // a turn (the engine's framing around the plugin's text); a turn running, a hook's context on the next call's result.
    pluginPrompt: (text: string) =>
      next({ type: 'user', origin: { kind: 'plugin', name: 'sminos' }, message: { role: 'user', content: `The sminos plugin sent a message:\n${text}\n\nThis is how Claude Code surfaces a prompt a plugin submits between turns — it starts this turn in the user's place. Address the message above.` } }),
    hookContext: (text: string, call: string) => next({ type: 'attachment', attachment: { type: 'hook_additional_context', content: [text], hookName: 'tool.call', toolUseID: `${call}-context`, hookEvent: 'PostToolUse' } }),
  };
}

// The ask mod's asynchronous call (sminos 1.47.0): its tool, what it returns at once, and its delivery's sentences.
const ASK_TOOL = 'mcp__sminos__AskUserQuestion';
const ASYNC_RESULT = 'Your questions are waiting for the human; this call does not wait for them. Their answer will reach you in a later message that quotes each question. Go on with work that does not depend on it.';
const DISMISSED = 'The human dismissed these questions without answering them; no answer will come. Do not wait for one.';
const delivery = (call: string, summary: string) => `The human responded to your async AskUserQuestion (call ${call}): ${summary}`;
const answered = (answers: Record<string, string>) =>
  `Your questions have been answered: ${Object.entries(answers).map(([question, answer]) => `"${question}"="${answer}"`).join(', ')}. You can now continue with these answers in mind.`;
const single = (question: string, header: string, labels: string[]) => ({ question, header, options: labels.map((label) => ({ label })), multiSelect: false });

test.describe('lane A: the app over the sminos stand-ins', () => {
  let current: Case | null = null;
  test.afterEach(async () => {
    const c = current;
    current = null;
    if (!c) return;
    try {
      await c.terminal?.close();
      for (const end of c.cleanups.splice(0)) await end();
      await c.maws.cleanup();
    } finally {
      c.repo.dispose();
      await c.store.dispose();
    }
  });

  // A launch over an engine store holding the session's transcript (one exchange, then the rows `more` gives after its
  // answer; or the rows `seed` gives in their place), the session in the sidebar. `opts` names the session's id (a sheet
  // fixture's, the board's asker's), adds to the launch's environment, given the store, and hooks main.
  async function begin(
    more: (sid: string, cwd: string, after: string) => Record<string, unknown>[] = () => [],
    seed?: (sid: string, cwd: string) => Record<string, unknown>[],
    opts: { sid?: string; env?: (store: StoreFixture) => Record<string, string>; requireFirst?: string } = {},
  ): Promise<Case> {
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const sid = opts.sid ?? randomUUID();
    const prompt = randomUUID();
    const answer = randomUUID();
    const rows = seed?.(sid, repo.root) ?? [
      userRecord(sid, repo.root, prompt, null, 'Tell me a story.', T0),
      assistantRecord(sid, repo.root, answer, prompt, 'A short one, then.', '2026-10-28T10:00:02.000Z'),
      ...more(sid, repo.root, answer),
    ];
    const transcript = await store.addTranscript(repo.root, sid, rows.map((row) => JSON.stringify(row)));
    const env = { CLAUDE_CONFIG_DIR: store.configHome, ...opts.env?.(store) };
    const maws = await launchMaws({ env, ...(opts.requireFirst && { requireFirst: opts.requireFirst }) }); // the Task Board's B7 M6: a main hook of the case's
    const { page } = maws;
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.some((r) => r.engineSessionId === sid), { timeout: 20_000 }).toBe(true);
    const appId = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sid)!.appId;
    current = { maws, page, store, repo, sid, appId, transcript, terminal: null, cleanups: [] };
    return current;
  }

  // The terminal holds the session with its bridge, and its pane is open.
  async function drive(c: Case, opts: { open?: boolean; bridge?: Partial<FakeBridgeOptions> } = {}): Promise<TerminalSession> {
    c.terminal = await terminalSession({ store: c.store, sminosHome: c.maws.sminosHome, sessionId: c.sid, cwd: c.repo.root, ...(opts.bridge && { bridge: opts.bridge }) });
    await expect.poll(async () => value(await invoke(c.page, 'session.get', { appSessionId: c.appId }))?.holder.kind, { timeout: 10_000 }).toBe('terminal');
    if (opts.open !== false) await open(c);
    return c.terminal;
  }

  async function open(c: Case): Promise<void> {
    await (await sidebarRow(c.page, { appSessionId: c.appId })).click();
    await expect(editor(c.page), 'the composer, in place of the holder notice').toBeVisible({ timeout: 15_000 });
    await c.page.mouse.move(700, 20); // off the row: its hover card would stand over the pane's forms
  }

  async function typeAndSend(page: Page, text: string): Promise<void> {
    const box = editor(page);
    await box.click();
    await box.pressSequentially(text);
    await box.press('Enter');
  }

  async function clear(box: Locator): Promise<void> {
    await box.click();
    await box.press('ControlOrMeta+a');
    await box.press('Backspace');
  }

  // The session whole, as a person drives it: held read-only until its bridge answers, then its composer over the bridge,
  // and listed as before once the terminal ends (the O9 sitting, item 6: after `/exit` the session left the sidebar).
  test('a terminal session driven from its pane: the holder’s notice with no bridge, the composer once one answers, restoring files greyed with why; sends in order and files before their words; interrupt and /mcp; a send refused at once keeps its draft, one held goes to the strip; the terminal ended, the session stays listed', async () => {
    test.setTimeout(180_000);
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      return [userRecord(sid, cwd, ask, after, 'Change once to twice.', '2026-10-28T10:00:03.000Z'), ...editTurnRecords(sid, cwd, ask, { file: `${cwd}/notes.md`, at: '2026-10-28T10:00:04.000Z' })];
    });
    const { page } = c;
    const registryOnly = await terminalSession({ store: c.store, sminosHome: c.maws.sminosHome, sessionId: c.sid, cwd: c.repo.root, bridged: false });
    c.terminal = registryOnly;
    const holder = async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.holder.kind;
    await expect.poll(holder, { timeout: 10_000 }).toBe('terminal');
    await (await sidebarRow(page, { appSessionId: c.appId })).click();
    await expect(notice(page).getByText('Live in Terminal · read-only', { exact: true })).toBeVisible();
    await expect(notice(page).getByRole('button', { name: 'Take over here' })).toBeVisible();
    await expect(editor(page)).toHaveCount(0);

    // its bridge comes up: the composer replaces the notice, the tab marks the session, and rolling files back, which
    // lane A can't do, stands in place greyed with why
    const bridge = await startFakeBridge({ home: c.maws.sminosHome, session: c.sid, pid: registryOnly.pid, sessionInfo: { session: c.sid, cwd: c.repo.root, model: 'claude-opus-4-5', version: '2.1.300' } });
    c.terminal = { bridge, pid: registryOnly.pid, record: registryOnly.record, close: async () => (await registryOnly.close(), await bridge.close()) };
    bridge.emit({ type: 'catalog', ...CATALOG });
    await expect(editor(page)).toBeVisible({ timeout: 15_000 });
    await expect(notice(page)).toHaveCount(0);
    const marker = activeMainTab(page).locator('[data-holder-marker]');
    await expect(marker).toHaveAccessibleName('Terminal');
    await main(page).getByRole('button', { name: 'Turn summary' }).last().click();
    const restore = page.getByRole('button', { name: 'Restore files to before this turn' });
    await expect(restore, 'file rollback, in place').toBeDisabled();
    await expect(restore).toHaveAccessibleDescription(sentence(FULL_CAPABILITIES.controls!['rewind-files']!.reason!)); // board ticket 815: greyed, it keeps the keyboard
    await page.keyboard.press('Escape');

    // two sends, in order under rising keys
    await typeAndSend(page, 'first words');
    await expect(editor(page)).toHaveText('');
    await typeAndSend(page, 'second words');
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text), { timeout: 10_000 }).toEqual(['first words', 'second words']);
    expect(bodies(bridge, 'deliver').map((b) => (b.key as { seq: number }).seq), 'keys in order').toEqual([1, 2]);
    await expect(editor(page)).toHaveText('');

    // files dropped on the composer go through its serialization, `laneA.media` and main's save: the bridge is given files
    // under the upload's root that hold the bytes, then the words
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n');
    const dropped = [{ name: 'shot.png', type: 'image/png', base64: PNG }, { name: 'notes.pdf', type: 'application/pdf', base64: PDF.toString('base64') }];
    await editor(page).evaluate((target, given) => {
      const data = new DataTransfer();
      for (const f of given) data.items.add(new File([Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0))], f.name, { type: f.type }));
      const box = target.getBoundingClientRect();
      target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true }));
    }, dropped);
    const attached = main(page).getByRole('list', { name: 'attachments' });
    await expect(attached.getByText('shot.png')).toBeVisible();
    await expect(attached.getByText('notes.pdf')).toBeVisible();
    await typeAndSend(page, 'what are these?');
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text).slice(2), { timeout: 10_000 }).toEqual(['what are these?']);
    expect(bridge.commands.map((cmd) => cmd.op).filter((op) => op === 'media' || op === 'deliver'), 'the files first, then the words').toEqual(['deliver', 'deliver', 'media', 'deliver']);
    await expect(attached).toHaveCount(0);
    const [sent] = bodies(bridge, 'media') as { upload: string; root: string; files: { n: number; path: string; name: string; mediaType: string }[] }[];
    const { upload, root, files } = sent!;
    expect(root).toBe(join(realpathSync(c.repo.root), '.claude', 'desk-uploads', c.sid));
    expect(files).toEqual([
      { n: 0, path: join(root, `${upload}.0.png`), name: 'shot.png', mediaType: 'image/png' },
      { n: 1, path: join(root, `${upload}.1.pdf`), name: 'notes.pdf', mediaType: 'application/pdf' },
    ]);
    expect(readFileSync(files[0]!.path).subarray(0, 8), 'the composer’s image, a PNG').toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(readFileSync(files[1]!.path), 'the PDF as dropped').toEqual(PDF);
    const uploads = main(page).getByRole('list', { name: 'Images and PDFs sent to the terminal session' });
    await expect(uploads.locator('[data-upload-state]')).toHaveCount(2);
    bridge.emit({ type: 'media', id: upload, upload, index: 1, state: 'forwarded', phase: 'end', attachments: [{ index: 0, state: 'forwarded' }, { index: 1, state: 'forwarded' }] });
    await expect(uploads, 'both went on to the model: the upload leaves by itself').toHaveCount(0, { timeout: 10_000 });

    // The bridge reports these three as entered but writes no transcript. Give each its reported row so its line
    // clears on arrival, not on the ten-second fallback for a command with no row.
    await c.store.appendLines(c.transcript, bodies(bridge, 'deliver').map(({ key, text }) =>
      JSON.stringify(userRecord(c.sid, c.repo.root, `row-${(key as { seq: number }).seq}`, null, text as string, '2026-10-28T10:01:00.000Z'))));
    await expect(main(page).locator('[data-transcript-scroller]').getByText('what are these?', { exact: true })).toBeVisible();

    // interrupt, while a turn runs
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-i' });
    const stop = main(page).getByRole('button', { name: 'Stop', exact: true });
    await expect(stop).toBeVisible({ timeout: 10_000 });
    await stop.click();
    await expect.poll(() => bodies(bridge, 'interrupt')).toEqual([{ op: 'interrupt' }]);
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-i' });

    // MCP: a read of the bridge's lists its servers
    bridge.answer('read', (body) =>
      body.what === 'mcp'
        ? { status: 200, body: { ok: true, result: { exact: false, servers: [{ name: 'probe', status: 'connected', tools: 1 }] } } }
        : { status: 200, body: { ok: true, result: { version: { version: '2.1.300' }, model: 'claude-opus-4-5', cwd: c.repo.root, root: c.repo.root, repo: null, surfaces: [], override: null } } },
    );
    await clear(editor(page));
    await editor(page).pressSequentially('/mcp');
    await editor(page).press('Enter');
    await expect(page.locator('[data-mcp-server="probe"]')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    expect(c.maws.consoleErrors()).toEqual([]);

    // refused at once: the message's line has the words and the reason, and Edit gives the words back (RW6)
    bridge.answer('deliver', () => ({ status: 200, body: { ok: false, code: 'busy', error: 'the terminal is busy' } }));
    await clear(editor(page));
    await typeAndSend(page, 'refuse me');
    const busy = lines(page).locator('[data-intent]', { hasText: 'refuse me' });
    await expect(busy.getByRole('status')).toHaveText('Not sent: the terminal is busy', { timeout: 10_000 });
    await expect(editor(page)).toHaveText('');
    await busy.getByRole('button', { name: 'Edit' }).click();
    await expect(editor(page), 'the words are the draft again').toHaveText('refuse me');
    await expect(lines(page)).toHaveCount(0);
    await clear(editor(page));

    // held: the bridge takes the key and names no fate; the line keeps the words from 300 ms on, and a later refusal
    // leaves the draft typed since as it is
    bridge.answer('deliver', () => ({ status: 200, body: { ok: true, result: { submitted: true } } }));
    await typeAndSend(page, 'held words');
    const held = lines(page).locator('[data-intent]', { hasText: 'held words' });
    await expect(held).toBeVisible({ timeout: 10_000 });
    await expect(editor(page)).toHaveText('');
    await expect(held).toHaveAttribute('data-stands', 'taken', { timeout: 15_000 });
    await editor(page).pressSequentially('a new draft');
    bridge.emit({ type: 'delivered', key: bodies(bridge, 'deliver').at(-1)!.key, outcome: 'refused', reason: 'the prompt was cleared in the terminal' });
    await expect(held).toHaveAttribute('data-stands', 'not-sent', { timeout: 10_000 });
    await expect(held.getByRole('button', { name: 'Send again' })).toBeVisible();
    await expect(editor(page), 'the draft typed since is untouched').toHaveText('a new draft');
    // another held one, then entered: its line goes with its row's coming, the refused one stays
    await editor(page).press('Enter');
    const second = lines(page).locator('[data-intent]', { hasText: 'a new draft' });
    await expect(second).toHaveAttribute('data-stands', 'taken', { timeout: 15_000 });
    const entered = randomUUID();
    bridge.emit({ type: 'delivered', key: bodies(bridge, 'deliver').at(-1)!.key, outcome: 'entered', uuid: entered });
    await expect(second, 'its row is not there yet').toHaveAttribute('data-stands', 'landed', { timeout: 10_000 });
    await c.store.appendLines(c.transcript, [JSON.stringify(userRecord(c.sid, c.repo.root, entered, null, 'a new draft', '2026-10-28T10:02:00.000Z'))]);
    await expect(second).toHaveCount(0, { timeout: 8_000 });
    await expect(main(page).locator('[data-transcript-scroller]').getByText('a new draft', { exact: true })).toBeVisible();
    await held.getByRole('button', { name: 'Edit' }).click();
    await expect(lines(page)).toHaveCount(0);
    await expect(editor(page)).toHaveText('held words');

    // the terminal ends: held by nothing, no longer marked, and still listed
    await c.terminal.close();
    c.terminal = null;
    await expect.poll(holder, { timeout: 10_000 }).toBe('none');
    await expect.poll(async () => value(await invoke(page, 'laneA.state', { appSessionId: c.appId })), { timeout: 10_000 }).toBeNull();
    await expect(marker).toHaveCount(0);
    await expect(await sidebarRow(page, { appSessionId: c.appId }), 'still listed once nothing holds it').toBeVisible();
  });

  // The M8 and M10 sittings: an interrupt's partial reply stays, settled, and marked cut off, since the session kept none
  // of it; never drawn as the turn's reply.
  test('the reply streams: a pane opened mid-reply shows what already streamed, then its row replaces it; a turn aborted with no step end leaves its text settled, marked cut off', async () => {
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c, { open: false });
    const step = { turnId: 'turn-s', agentId: null, step: 0 };
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-s' });
    bridge.emit({ type: 'step', phase: 'start', ...step });
    bridge.emit({ type: 'chunk', ...step, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'Once upon' } });
    await open(c);
    await expect(main(page).getByText('Once upon', { exact: true })).toBeVisible({ timeout: 10_000 });
    bridge.emit({ type: 'chunk', ...step, chunkIndex: 1, chunk: { kind: 'text', index: 0, text: ' a time' } });
    await expect(main(page).getByText('Once upon a time', { exact: true })).toBeVisible({ timeout: 10_000 });
    const row = randomUUID();
    bridge.emit({ type: 'block-row', ...step, uuid: row, index: 0 });
    await c.store.appendLines(c.transcript, [JSON.stringify(assistantRecord(c.sid, c.repo.root, row, randomUUID(), 'Once upon a time, the end.', '2026-10-28T10:01:00.000Z'))]);
    await expect(main(page).locator('[data-transcript-scroller]').getByText('Once upon a time, the end.')).toBeVisible({ timeout: 10_000 });
    await expect(main(page).getByText('Once upon a time', { exact: true }), 'the streamed text left with its row').toHaveCount(0);
    bridge.emit({ type: 'step', phase: 'end', ...step });
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-s' });

    const cutStep = { turnId: 'turn-m', agentId: null, step: 0 };
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-m' });
    bridge.emit({ type: 'step', phase: 'start', ...cutStep });
    bridge.emit({ type: 'chunk', ...cutStep, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'Half a story' } });
    await expect(main(page).getByText('Half a story', { exact: true })).toBeVisible({ timeout: 10_000 });
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-m', reason: 'aborted' }); // no step end, no block-row
    await expect(main(page).locator('.transcript-prose-live')).toHaveCount(0, { timeout: 10_000 });
    const cut = main(page).locator('[data-cut]');
    await expect(cut.getByText('Half a story', { exact: true })).toBeVisible();
    await expect(cut.getByText('Cut off · not kept by the session')).toBeVisible(); // the word cut (T65)
    await expect(main(page).locator('.transcript-answer').getByText('Half a story', { exact: true }), 'never drawn as the reply').toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
    // the Task Board's B7: main's filter cancelled none of the page's own requests as coming from a frame it could not
    // read (main.log holds every line main logged)
    expect(readFileSync(join(c.maws.userData, 'logs', 'main.log'), 'utf8')).not.toContain('[frame-policies] cancelled');
  });

  // Ticket 701: the terminal's bridge goes (its socket gone, its child restarting) while the terminal's process runs.
  // Main reads that as the bridge alone going: the agent and the shell it drove are no longer known to run, so neither
  // card holds them and nothing reads "session ended" (the panel lists the agent under Earlier, with no status line; the
  // word cut, T158, T164, T167) until the bridge answers again and its watch says they run. The process then ending ends them.
  test('an agent and a shell a terminal session left running, on their cards and under the composer; a bridge that goes while its terminal runs: the cards leave and nothing reads session ended, the agent under Earlier with no status line; the bridge back, both run again; the terminal going then ends them with the session', async () => {
    test.setTimeout(120_000);
    const agent: BackgroundAgent = { agentId: 'a1e2e000000000007', description: 'Count the notes', prompt: 'Count notes.md.', at: '2026-10-28T10:00:04.000Z' };
    const job = { taskId: 'bwatch07', command: 'sleep 600', description: 'Watch the tests', at: '2026-10-28T10:00:03.000Z' };
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      const shell = backgroundBashRecords(sid, cwd, ask, job);
      const turn = backgroundAgentRecords(sid, cwd, shell.at(-1)!.uuid as string, agent);
      return [userRecord(sid, cwd, ask, after, 'Watch the tests and count the notes.', '2026-10-28T10:00:03.000Z'), ...shell, ...turn, ...turnEndRecords(sid, cwd, turn.at(-1)!.uuid as string, '2026-10-28T10:00:05.000Z')];
    });
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, agent);
    const { page } = c;
    const holder = async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.holder.kind;
    const states = async () => value(await invoke(page, 'laneA.list', undefined)).states.length;
    const subagents = sessionCard(page, 'Agents');
    const background = sessionCard(page, 'Background');
    const running = async () => {
      await showSessionCards(page);
      await expect(subagents.locator(`[data-agent-row="${agent.agentId}"]`), 'the agent on the Agents card').toContainText(agent.description, { timeout: 15_000 });
      await expect(background.locator(`[data-background-row="${job.taskId}"]`), 'the shell on the Background card').toContainText(job.description, { timeout: 15_000 });
    };
    // the panel's section `name`, unfolded, once its heading reads `heading`
    const section = async (name: string, heading: string): Promise<Locator> => {
      await openSurface(page, 'Agents');
      const found = surface(page, 'subagents').locator(`section[data-section="${name}"]`);
      await expect(found).toHaveAttribute('aria-label', heading, { timeout: 15_000 });
      const unfold = found.getByRole('heading').getByRole('button');
      if ((await unfold.getAttribute('aria-expanded')) !== 'true') await unfold.click();
      return found;
    };
    const terminal = await drive(c);
    await running();
    // The same counts at the right end of the row under the composer. In a row with no room for a marker the markers go
    // and the folder keeps its width; the row is one line tall throughout.
    const place = main(page).getByRole('group', { name: 'Session location' });
    await expect(place.getByRole('button', { name: '1 agent running', exact: true })).toBeVisible();
    await expect(place.getByRole('button', { name: '1 shell running', exact: true })).toBeVisible();
    const placeHeight = (await place.boundingBox())!.height;
    const squeezed = await place.evaluate((row: HTMLElement) => {
      const chip = row.querySelector('[aria-label^="Location "]')!;
      const marks = row.querySelector('[data-running-markers]')!;
      const read = () => ({
        chip: Math.round(chip.getBoundingClientRect().width),
        height: row.getBoundingClientRect().height,
        seen: Array.from(marks.querySelectorAll('button')).filter((b) => b.getBoundingClientRect().top < marks.getBoundingClientRect().bottom).length,
      });
      const roomy = read();
      row.style.width = `${marks.previousElementSibling!.getBoundingClientRect().right - row.getBoundingClientRect().left + 14}px`;
      const narrow = read();
      row.style.width = '';
      return { roomy, narrow };
    });
    expect(squeezed).toEqual({ roomy: { chip: squeezed.roomy.chip, height: placeHeight, seen: 2 }, narrow: { chip: squeezed.roomy.chip, height: placeHeight, seen: 0 } });

    await terminal.bridge.close();
    await expect.poll(states, { timeout: 10_000, message: 'its bridge gone: no lane A state' }).toBe(0);
    expect(await holder(), 'the terminal still holds the session').toBe('terminal');
    await expect(subagents, 'the agent is no longer known to run: the Agents card leaves').toHaveCount(0, { timeout: 15_000 });
    await expect(background, 'nor the shell: the Background card leaves').toHaveCount(0, { timeout: 15_000 });
    const disk = await section('disk', 'Earlier 1');
    await expect(disk.locator(`[data-agent-row="${agent.agentId}"]`)).toContainText(agent.description);
    await expect(disk.locator(`[data-agent-row="${agent.agentId}"] [data-part="line"]`), 'its status unknown, not ended: no second line').toHaveCount(0);
    await expect(surface(page, 'subagents').locator('section[data-section="done"]'), 'nothing reads ended').toHaveCount(0);
    await expect(surface(page, 'subagents')).not.toContainText('session ended');

    // the bridge answers again under the same terminal: its watch says both run
    const back = await startFakeBridge({ home: c.maws.sminosHome, session: c.sid, pid: terminal.pid, sessionInfo: { session: c.sid, cwd: c.repo.root, model: 'claude-opus-4-5', version: '2.1.300' } });
    back.emit({ type: 'catalog', ...CATALOG });
    c.terminal = { bridge: back, pid: terminal.pid, record: terminal.record, close: async () => (await terminal.close(), await back.close()) };
    await expect.poll(states, { timeout: 15_000, message: 'its bridge back' }).toBe(1);
    await running();

    // the terminal's process ends: what ran ended with the session
    await c.terminal.close();
    c.terminal = null;
    await expect.poll(holder, { timeout: 10_000 }).toBe('none');
    await expect(subagents.getByRole('button', { name: 'Agents 1 done', exact: true }), 'nothing of the session runs').toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
    await expect((await section('done', 'Done 1')).locator(`[data-agent-row="${agent.agentId}"]`)).toContainText('session ended');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // P5 O9 M6 and UX wave U1b: what the bridge raises is drawn in the session's transcript, a question's form in the row of
  // its call and every other request at the transcript's end, and settles by the first answer, here or in the terminal.
  // The deliveries are written in both shapes the file holds (the plugin's prompt; a hook's context on a tool result), and
  // after a reload the rows read them from the file alone (this window's own receipts are gone with it).
  test('requests of a terminal session: a permission under Needs attention and on the badge, allowed here, answered in the terminal, and late to an answer another gave; asynchronous questions whose forms stand in their calls’ rows, answered here, in the terminal, or dismissed, each row saying so after the delivery and a reload', async () => {
    test.setTimeout(180_000);
    const week = 'Which day should the printed week start on?';
    const cover = 'Which colour for the cover?';
    const door = 'Which finish for the shed door?';
    const ASKS = {
      notes: { call: 'toolu_u1b_notes', questions: [single(week, 'Week start', ['Monday', 'Sunday']), single(cover, 'Cover', ['Blue', 'Green'])] },
      door: { call: 'toolu_u1b_door', questions: [single(door, 'Door finish', ['Oil paint', 'Wood stain'])] },
      window: { call: 'toolu_u1b_window', questions: [single('Should the reopening dates go in the newsletter?', 'Release window', ['Yes', 'No'])] },
    };
    let rows!: ReturnType<typeof fileRows>;
    const c = await begin((sid, cwd, after) => {
      rows = fileRows(sid, cwd, after, '2026-10-28T10:00:03.000Z');
      return [
        rows.prompt('Lay out the garden notes; ask me what you cannot decide.'),
        ...Object.values(ASKS).flatMap((ask) => [rows.call(ask.call, ASK_TOOL, { questions: ask.questions, async: true }), rows.result(ask.call, ASYNC_RESULT)]),
        rows.text('I will go on with the layout while you decide.'),
        ...rows.turnEnd(),
      ];
    });
    const { page, maws } = c;
    const controls = { ...FULL_CAPABILITIES.controls, 'decide.dismiss': { available: true } }; // sminos 1.47.0: Dismiss is sent
    const { bridge } = await drive(c, { bridge: { capabilities: { ...FULL_CAPABILITIES, controls } } });

    // a permission: at the transcript's end beside the composer, under Needs attention, and on the dock badge
    await showView(page, 'Attention');
    await page.mouse.move(700, 20); // off the list, which holds still under the pointer
    const heading = listHeading(page, 'Needs attention');
    await expect(heading, 'nothing waits yet').toHaveAccessibleName('Needs attention, 0');
    bridge.raise({ request: 'toolu_allow', tool: 'Bash', input: { command: 'ls -la' } });
    const allow = end(page).locator('[data-request-card]').getByRole('button', { name: 'Allow once', exact: true });
    await expect(allow, 'at the transcript’s end').toBeVisible();
    await expect(editor(page), 'U1b: the composer stays beside it').toBeEditable();
    await expect(heading).toHaveAccessibleName('Needs attention, 1');
    await expect(waitingRow(page, await addressed(page, c.appId), 'Needs approval'), 'its open item wins over the holder glyph (Q1)').toHaveCount(1);
    await expect.poll(() => badge(maws), 'the dock badge counts it (Q5)').toBe('1');

    // allowed here: U1a §B, the request stops waiting when the bridge takes the answer (its 200), before its `settled`
    await allow.click();
    await expect.poll(() => decided(bridge)).toEqual([{ request: 'toolu_allow', behavior: 'allow', ...AS_MAWS }]);
    await expect(card(page), 'gone at the 200, before the settle').toHaveCount(0);
    await expect(heading).toHaveAccessibleName('Needs attention, 0');
    await expect.poll(() => badge(maws)).toBe('');
    bridge.settle('toolu_allow', 'web', 'allow');

    // answered in the terminal: its receipt stands where the card stood, with no control, counted by nothing, and goes
    // (named as sminos names every raise: a card that has read its own view takes no settlement of an unnamed one)
    bridge.raise({ request: 'toolu_term', tool: 'Bash', input: { command: 'git status' }, appearance: 'raise-1' });
    await expect(allow).toBeVisible();
    bridge.settle('toolu_term', 'terminal', 'allow');
    await expect(end(page).locator('[data-settling]')).toHaveText('Bash: git status · Answered in the terminal: Allowed');
    await expect(end(page).getByRole('button'), 'the receipt has no control').toHaveCount(0);
    await expect(heading, 'nothing counts it as waiting').toHaveAccessibleName('Needs attention, 0');
    await expect(end(page), 'the receipt goes, and the end row with it').toHaveCount(0, { timeout: 8_000 });

    // an answer the bridge refuses because another won reads as that settlement, never an error
    bridge.raise({ request: 'toolu_late', tool: 'Bash', input: { command: 'rm notes.md' } });
    bridge.answer('decision:toolu_late', () => ({ status: 409, body: { error: 'already settled', settled: { request: 'toolu_late', winner: 'terminal', outcome: 'deny', by: 'terminal' } } }));
    await allow.click();
    await expect(card(page).getByRole('status')).toHaveText('Answered in the terminal: Denied');
    await expect(card(page).getByRole('alert')).toHaveCount(0);
    bridge.settle('toolu_late', 'terminal', 'deny');
    await expect(card(page)).toHaveCount(0);

    const raise = (ask: (typeof ASKS)[keyof typeof ASKS]) => bridge.raise({ request: ask.call, tool: ASK_TOOL, async: true, input: { questions: ask.questions, async: true } });
    const formIn = (call: string) => questionRow(page, call).locator('[data-request-card]');
    const pickIn = (form: Locator, question: string, label: string) => form.getByRole('radiogroup', { name: question }).getByRole('radio', { name: label }).click();
    for (const ask of Object.values(ASKS)) {
      await expect.poll(() => receiptLines(questionRow(page, ask.call)), { timeout: 15_000, message: `${ask.call}: its row before any request` }).toEqual(ask.questions.map((q) => `${q.header}→Not answered`));
    }

    // a question answered here: the form in its row, nothing at the end, the session in the calm tone, the composer free
    raise(ASKS.notes);
    const notes = formIn(ASKS.notes.call);
    await expect(notes, 'the form in its call’s row').toBeVisible();
    await expect(end(page), 'nothing at the end, once the last receipt went').toHaveCount(0, { timeout: 8_000 });
    await expect((await sidebarRow(page, { appSessionId: c.appId })).getByRole('img', { name: 'Question waiting' })).toBeVisible();
    await page.mouse.move(700, 20); // off the row: its hover card would stand over the pane's forms
    await editor(page).click();
    await editor(page).pressSequentially('A note while it waits');
    await expect(editor(page), 'the composer takes text beside the form').toHaveText('A note while it waits');
    await clear(editor(page));
    await pickIn(notes, week, 'Monday');
    await notes.getByRole('button', { name: 'Next', exact: true }).click();
    await pickIn(notes, cover, 'Blue');
    await notes.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect.poll(() => decided(bridge).slice(1)).toEqual([{ request: ASKS.notes.call, behavior: 'allow', updatedInput: { answers: { [week]: 'Monday', [cover]: 'Blue' } }, ...AS_MAWS }]);
    await expect(notes, 'the form goes at the bridge’s 200').toHaveCount(0);
    await expect.poll(() => receiptLines(questionRow(page, ASKS.notes.call)), { message: 'the answer this window gave' }).toEqual(['Week start→Monday', 'Cover→Blue']);
    bridge.settle(ASKS.notes.call, 'web', 'answered');

    // answered in the terminal: the row reads the settlement's words, and the end draws none
    raise(ASKS.door);
    await expect(formIn(ASKS.door.call)).toBeVisible();
    bridge.settle(ASKS.door.call, 'terminal', 'answered');
    await expect(formIn(ASKS.door.call)).toHaveCount(0);
    await expect.poll(() => receiptLines(questionRow(page, ASKS.door.call))).toEqual(['Door finish→Answered in the terminal']);
    await expect(end(page), 'its receipt is the row’s, not the end’s').toHaveCount(0);

    // dismissed here
    raise(ASKS.window);
    await formIn(ASKS.window.call).getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect.poll(() => decided(bridge).slice(2)).toEqual([{ request: ASKS.window.call, behavior: 'dismiss', ...AS_MAWS }]);
    await expect.poll(() => receiptLines(questionRow(page, ASKS.window.call))).toEqual(['Release window→Dismissed']);
    bridge.settle(ASKS.window.call, 'web', 'withdrawn', 'maws');

    // the deliveries: the plugin's prompt (the session idle) carrying this window's answer and dismissal, then, in the
    // turn it opens, a hook's context on a result, the terminal's answer
    await c.store.appendLines(
      c.transcript,
      [
        rows.pluginPrompt(`${delivery(ASKS.notes.call, answered({ [week]: 'Monday', [cover]: 'Blue' }))}\n\n${delivery(ASKS.window.call, DISMISSED)}`),
        rows.call('toolu_u1b_ls1', 'Bash', { command: 'ls notes', description: 'List the notes' }),
        rows.result('toolu_u1b_ls1', 'garden.md', { stdout: 'garden.md', stderr: '', interrupted: false, isImage: false }),
        rows.hookContext(delivery(ASKS.door.call, answered({ [door]: 'Oil paint' })), 'toolu_u1b_ls1'),
        rows.text('Noted: Monday, a blue cover, oil paint on the door.'),
        ...rows.turnEnd(),
      ].map((row) => JSON.stringify(row)),
    );
    const delivered = [
      [ASKS.notes.call, ['Week start→Monday', 'Cover→Blue']],
      [ASKS.door.call, ['Door finish→Oil paint']],
      [ASKS.window.call, ['Release window→Dismissed']],
    ] as const;
    for (const [call, lines] of delivered) await expect.poll(() => receiptLines(questionRow(page, call)), { timeout: 15_000, message: `${call}: its row after the delivery` }).toEqual(lines);
    await expect(main(page).getByText('The sminos plugin sent a message'), 'no bubble holds the engine’s framing').toHaveCount(0);
    await page.reload();
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    await open(c);
    for (const [call, lines] of delivered) await expect.poll(() => receiptLines(questionRow(page, call)), { timeout: 15_000, message: `${call}: its row after the reload` }).toEqual(lines);
    expect(maws.consoleErrors()).toEqual([]);
  });

  // The question sheet (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, M4 and M5) against the stand-in
  // door: a record of the pinned set seeded in the launch's sminos home, the session given the fixture's id, its
  // transcript holding the main agent's two calls of that record (q1 and q3; q2 is a subagent's). A change the tool makes
  // on its own (a question asked, one withdrawn) is the scene's rewrite of the seeded record.
  const sheetOf = (page: Page) => page.locator('[data-sheet-tool]');
  const sheetItems = async (page: Page, sid: string) =>
    value(await invoke(page, 'attention.list', undefined)).filter((item) => item.id.startsWith(`sheet:${sid}:`)).map((item) => String(item.request.requestId)).sort();
  const inboxLines = (c: Case): Record<string, unknown>[] => {
    try {
      return readFileSync(join(c.maws.sminosHome, 'sheet', c.sid, 'inbox.jsonl'), 'utf8').split('\n').filter((line) => line !== '').map((line) => JSON.parse(line) as Record<string, unknown>);
    } catch {
      return [];
    }
  };
  const sheetLines = (row: Locator) => row.locator('[data-sheet-line]').evaluateAll((lines) => lines.map((line) => Array.from(line.children, (cell) => cell.textContent).filter((text) => text !== '').join(' | ')));

  test('the question sheet: a record appearing and a question added open nothing; a waiting line, and Open on a call’s row, show the sheet at their question; a withdrawn question’s card goes; three answers of one Send reach the door as one batch, and the row reads its answer queued', async () => {
    test.setTimeout(120_000);
    const c = await begin(undefined, sheetCallRecords, { sid: fixtureSession('batch'), env: () => ({ MAWS_SMINOS_CLI: FAKE_SMINOS }) });
    await drive(c); // before a question waits: a row opened while one does goes to it, and that shows the sheet
    const { page } = c;
    const cards = await showSessionCards(page);
    const sideTabs = () => page.locator('[data-region="panel"] [data-side-strip] [role="tab"]').allTextContents();
    const column = await sideTabs();

    // G2.a: the record appears, then a later call asks a fourth question; each is listed as waiting, and nothing opens
    seedRecord(c.maws.sminosHome, 'batch');
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1', 'q2', 'q3']);
    rewriteState(c.maws.sminosHome, c.sid, asked('Which colour should the badge be?', '2026-11-23T09:05:00.000Z', 'toolu_01Badge0004'));
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1', 'q2', 'q3', 'q4']);
    const waiting = cards.getByRole('region', { name: 'Waiting for you', exact: true });
    await expect(waiting.locator('[data-waiting-card-line]')).toHaveCount(4);
    const rows = main(page).locator('.transcript-row[data-kind="sheet"]');
    await expect.poll(async () => [await sheetLines(rows.nth(0)), await sheetLines(rows.nth(1))], { timeout: 15_000, message: 'the record read, each line with Open' }).toEqual([
      ['q1 | Auth method | Which auth method should the login use? | Open'],
      ['q3 | Empty state | What should the empty state say? | Open'],
    ]);
    expect(await sideTabs(), 'the side column as it was').toEqual(column);
    await expect(sheetOf(page), 'no sheet opened').toHaveCount(0);

    // a line of the waiting card names a subagent's question, and shows the sheet with the keyboard on its card; so does
    // Open on a call's row (G2.b)
    const line = waiting.locator('[data-waiting-card-line$=":q2"]');
    await expect(line).toContainText('Ship the migration today?');
    await line.click();
    const sheet = sheetOf(page);
    await expect(sheet.locator('[data-sheet-question="q2"]'), 'the keyboard on q2’s card').toBeFocused({ timeout: 10_000 });
    await rows.nth(1).getByRole('button', { name: 'Open q3', exact: true }).click();
    await expect(sheet.locator('[data-sheet-question="q3"]'), 'the keyboard on q3’s card').toBeFocused({ timeout: 10_000 });

    // G2.f: the fourth question withdrawn, its card goes, and it waits no more
    await expect(sheet.locator('[data-sheet-question="q4"]')).toBeVisible();
    rewriteState(c.maws.sminosHome, c.sid, withdrawn('q4', '2026-11-23T09:06:00.000Z'));
    await expect(sheet.locator('[data-sheet-question="q4"]'), 'the withdrawn question’s card').toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => sheetItems(page, c.sid)).toEqual(['q1', 'q2', 'q3']);

    // G2.d: three drafts and one Send are one call of the door, its three inbox lines by MAWS sharing one batch
    await sheet.locator('[data-sheet-question="q1"]').getByRole('radio', { name: 'Passkeys', exact: true }).click();
    await sheet.locator('[data-sheet-question="q2"]').getByRole('radio', { name: 'Yes', exact: true }).click();
    await sheet.getByRole('textbox', { name: SHEET_WORDS.answerName('q3'), exact: true }).fill('Nothing here yet.');
    await sheet.getByRole('button', { name: SHEET_WORDS.send(3), exact: true }).click();
    await expect.poll(() => inboxLines(c).length, { timeout: 15_000 }).toBe(3);
    const lines = inboxLines(c);
    expect(lines.map((l) => [l.kind, l.id, l.by, l.picks ?? [], l.text ?? ''])).toEqual([ // a line carries only what was given
      ['answer', 'q1', 'maws', ['Passkeys'], ''],
      ['answer', 'q2', 'maws', ['Yes'], ''],
      ['answer', 'q3', 'maws', [], 'Nothing here yet.'],
    ]);
    expect(lines[0]!.batch, 'one batch').toEqual(expect.any(String));
    expect(new Set(lines.map((l) => l.batch)).size, 'shared by the three').toBe(1);
    await expect(sheet.getByText(SHEET_WORDS.queued, { exact: true }), 'each card reads its answer queued').toHaveCount(3, { timeout: 15_000 });
    await expect.poll(() => sheetLines(rows.nth(0)), { timeout: 15_000 }).toEqual(['q1 | Auth method | → Passkeys queued | Open']);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board in the app over its stand-in (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md), named in the
  // launch's environment with the board's switch on, its store seeded from a side of a pinned step under a sminos home of
  // the case's own. The stand-in replays the pin's door steps and decides nothing, so an act is judged by what it was
  // handed and by the store it left. A card touched while its task reads Updated sends a `seen` first (B2's P13), with
  // nothing staged, which the stand-in applies itself.
  const BOARD_ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's asker of t1 and t2
  const BOARD_RUNNING = { state: 'running', project_name: 'quayside' };
  const boardDir = (store: StoreFixture) => join(store.configHome, 'task-board');
  const boardHome = (store: StoreFixture) => join(boardDir(store), 'sminos');
  // `set`: the set's version the stand-in plays; `targets`: those of sessions beside the pin's asker, which runs
  const boardEnv = (opts: { store: string; side?: 'before' | 'after'; targets?: Record<string, unknown>; set?: 6 | 11 }) => (store: StoreFixture): Record<string, string> => {
    const dir = boardDir(store);
    mkdirSync(boardHome(store), { recursive: true });
    writeFileSync(join(dir, 'targets.json'), JSON.stringify({ [BOARD_ASKER]: BOARD_RUNNING, ...opts.targets }));
    writeFileSync(join(dir, 'set'), `${opts.set ?? 6}\n`);
    seedStore(boardHome(store), opts.store, opts.side ?? 'before');
    return {
      MAWS_TASK_BOARD: '1',
      MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD,
      SMINOS_HOME: boardHome(store),
      FAKE_SMINOS_BOARD_HEARD: join(dir, 'heard.jsonl'),
      FAKE_SMINOS_TARGETS: join(dir, 'targets.json'),
      FAKE_SMINOS_BOARD_SET: join(dir, 'set'),
    };
  };
  const boardOf = (c: Case) => {
    const home = boardHome(c.store);
    const state = join(home, 'tasks', 'state.json');
    type Store = { seq: number; tasks: Record<string, Record<string, unknown>>; applied?: Record<string, unknown> };
    return {
      acts: () => heardCalls(join(boardDir(c.store), 'heard.jsonl')).filter((call) => call.argv.join(' ') === 'task act'),
      // a pin's side changed by `change` and put in place whole, as the door replaces the store, with its `seq` moved on as
      // every write moves it
      changed: (fixture: string, side: 'before' | 'after', seq: number, change: (tasks: Record<string, Record<string, unknown>>) => void) => {
        const store = JSON.parse(storeOf(fixture, side)!) as Store;
        change(store.tasks);
        store.seq = seq;
        mkdirSync(join(home, 'tasks'), { recursive: true });
        writeFileSync(`${state}.next`, JSON.stringify(store, null, 1));
        renameSync(`${state}.next`, state);
      },
      // a step staged over the store as it will stand at the act: the acted task as the step leaves it, every other as it
      // is, and the `seq` one past the store's
      stageOn: (fixture: string, task: string) => {
        stageStep(home, fixture);
        const next = join(home, 'tasks.next');
        const file = join(next, String(Math.max(...readdirSync(next).filter((entry) => /^[0-9]+$/.test(entry)).map(Number))), 'after', 'tasks', 'state.json');
        const step = JSON.parse(readFileSync(file, 'utf8')) as Store;
        const now = JSON.parse(readFileSync(state, 'utf8')) as Store;
        writeFileSync(file, JSON.stringify({ ...step, seq: now.seq + 1, tasks: { ...now.tasks, [task]: step.tasks[task] }, applied: { ...now.applied, ...step.applied } }, null, 1));
      },
      task: (id: string) => (JSON.parse(readFileSync(state, 'utf8')) as { tasks: Record<string, { state: string }> }).tasks[id]!,
    };
  };
  const fleetRow = (page: Page) => sidebarOf(page).locator('[data-fleet-row]');
  const kindButton = (on: Locator, name: string) => on.getByRole('group', { name: 'Show', exact: true }).getByRole('button', { name: new RegExp(`^${name}`) });
  const boardPage = (page: Page) => page.locator('[data-region="page"][data-destination="taskBoard"]');
  const taskRow = (page: Page, id: string) => boardPage(page).locator(`[data-task-row="${id}"]`);
  // A task's card stands over the window, in a popup of its own, whichever place its list is in
  const taskPopup = (page: Page) => page.locator('[data-task-popup]');
  const taskCard = (page: Page, id: string) => taskPopup(page).locator(`[data-task-card="${id}"]`);
  const putAway = async (page: Page) => {
    await page.locator('[data-task-popup-close]').click();
    await expect(taskPopup(page)).toHaveCount(0);
  };
  const boardRowIds = (page: Page) => boardPage(page).locator('[data-task-row]').evaluateAll((all) => all.map((entry) => entry.getAttribute('data-task-row')));
  const lineOf = (call: { stdin: string }) => JSON.parse(call.stdin.split('\n').filter((line) => line !== '')[0]!) as Record<string, unknown>;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  // Every window at a size: with room for several of the page's columns, or for few
  const windowsAt = (c: Case, width: number) => c.maws.app.evaluate(({ BrowserWindow }, to) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(to, 900)), width);
  const wideWindows = (c: Case) => windowsAt(c, 1440);
  const narrowWindows = (c: Case) => windowsAt(c, 1000);

  async function openBoard(page: Page): Promise<void> {
    await fleetRow(page).click();
    await expect(boardPage(page)).toBeVisible({ timeout: 10_000 });
    await kindButton(pageTitle(page), 'Tasks').click();
    await expect(boardPage(page).locator('[data-task-list]')).toBeVisible({ timeout: 15_000 });
  }

  // C.a, C.b, C.i: the case's session is the task's asker, so the stand-in's target is this session. What the spine holds is
  // read with `attention.list`; what the window draws, on the sidebar, the tab and the session's cards.
  test('the Task Board: a blocking task on this session marks its row and tab, stands it under Needs attention and on the badge by the store alone; its waiting line shows the board at the task; the page under the Fleet row, its rows in order and every way out; a Done with a note is one line to the door, and the mark and the count go', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', side: 'after' }) });
    const { page, maws } = c;
    const board = boardOf(c);
    const waits = fleetRow(page).locator('[data-fleet-waiting]');
    const boardItems = async () => value(await invoke(page, 'attention.list', undefined)).filter((entry) => entry.appSessionId === c.appId && entry.id.startsWith('board:')).map((entry) => entry.id);
    // the asker's row in the Attention view, or none: read there, and the Projects view back on screen
    const underNeedsAttention = async (count: 0 | 1) => {
      await showView(page, 'Attention');
      await expect(waitingRow(page, await addressed(page, c.appId), 'Task for you'), 'the asker under Needs attention').toHaveCount(count);
      await expect(listHeading(page, 'Needs attention')).toHaveAccessibleName(`Needs attention, ${count}`);
      await showView(page, 'Projects');
    };
    await wideWindows(c);
    const row = await sidebarRow(page, { appSessionId: c.appId });
    const mark = row.getByRole('img', { name: 'Task for you' });
    // t1 done, t2 needed and open: the board is read (the row counts it) and nothing marks the session (N8)
    await expect(waits).toHaveText('1', { timeout: 30_000 });
    expect(await boardItems(), 'a needed task marks nothing').toEqual([]);
    await expect(mark).toHaveCount(0);

    // t1 open and blocking again, by a replace of the store: marked by the poll alone (N4, N7)
    await row.click(); // its tab, in the focused pane
    const tab = page.locator(`[role="tab"][data-tab-id="session:${await addressed(page, c.appId)}"]`);
    await expect(tab).toBeVisible({ timeout: 15_000 });
    board.changed('done-current', 'before', 5, () => {}); // one past the `after` side's 4
    await expect(mark, 'the tree row').toHaveText(TASK_MARK);
    await expect(tab.getByRole('img', { name: 'Task for you' }), 'the tab').toHaveText(TASK_MARK);
    await expect(waits).toHaveText('2');
    expect(await boardItems()).toEqual(['board:t1']);
    await page.mouse.move(700, 450);
    await underNeedsAttention(1);
    await expect.poll(() => badge(maws), 'the dock badge counts it').toBe('1');

    // N10: its Waiting for you card lists the task; choosing the line shows the board at that task
    const cards = await showSessionCards(page);
    await cards.getByRole('region', { name: 'Waiting for you', exact: true }).locator(`[data-waiting-card-line="${await addressed(page, 'board:t1')}"]`).click();
    await expect(taskCard(page, 't1'), 'the board at t1').toBeVisible({ timeout: 15_000 });

    // Esc puts the card away; Back and Esc then each close the page, as they close Projects
    await page.keyboard.press('Escape');
    await expect(taskPopup(page)).toHaveCount(0);
    await expect(taskRow(page, 't1')).toBeVisible();
    await backToTabs(page);
    await expect(fleetRow(page)).not.toHaveAttribute('aria-current', 'page');
    await openBoard(page);
    await expect(pageTitle(page).getByRole('heading', { level: 1, name: 'Fleet', exact: true })).toBeVisible();
    await expect(fleetRow(page)).toHaveAttribute('aria-current', 'page');
    await expect.poll(() => boardRowIds(page)).toEqual(['t1', 't2']);
    await page.keyboard.press('Escape');
    await expect(pageRegion(page)).toHaveCount(0);
    expect(board.acts(), 'an address writes nothing (Q6)').toEqual([]);

    // done through the board: a press of the Updated row sends its `seen`, then the Done one line of its own
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect.poll(() => board.acts().map((call) => lineOf(call).act), { timeout: 10_000 }).toEqual(['seen']);
    await expect(taskRow(page, 't1')).not.toContainText('Updated', { timeout: 10_000 });
    board.stageOn('done-current', 't1');
    await taskCard(page, 't1').getByLabel('Your note on t1', { exact: true }).fill('logged in with account B');
    await taskCard(page, 't1').getByRole('button', { name: 'Done', exact: true }).click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(2);
    expect(board.acts()[1]!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(lineOf(board.acts()[1]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't1', revision: 2, text: 'logged in with account B', wake: null });
    // taken by the door, the card is put away; the task is under Closed, its card saying who closed it
    await expect(taskPopup(page)).toHaveCount(0, { timeout: 10_000 });
    expect(board.task('t1').state).toBe('done');
    await expect(taskRow(page, 't1')).toHaveCount(0, { timeout: 10_000 });
    await boardPage(page).getByRole('tab', { name: 'Closed', exact: true }).click();
    await taskRow(page, 't1').getByRole('button').first().click({ timeout: 10_000 });
    await expect(taskCard(page, 't1').locator('[data-task-closing="done"]')).toContainText('Done by you', { timeout: 10_000 });
    await putAway(page);
    await backToTabs(page);
    // the mark, the place under Needs attention and the counts go; t2, needed, marks nothing
    await expect(mark).toHaveCount(0, { timeout: 10_000 });
    await expect(waits).toHaveText('1', { timeout: 10_000 });
    await underNeedsAttention(0);
    await expect.poll(() => badge(maws)).toBe('');
    expect(await boardItems()).toEqual([]);
    expect(maws.consoleErrors()).toEqual([]);
  });

  // Layout, which only a drawn window shows: the Fleet page's tasks with long names, and the sidebar's pages as tabs
  // of a session (src/renderer/src/pages) at the right column's 420 px.
  test('the pages where there is little room: the tasks with long names of a project and a tag chosen, on both tabs, wide and narrow; the board as a tab beside the chat at 420 px and in the main space, its card over either; Projects, Pull requests, Artifacts and Customize each fit there too', async () => {
    test.setTimeout(240_000);
    const LONG = { asker: '5eed0000-0000-4000-8000-0000000000a3', project: 'harbour-office-north-quayside', tag: 'quarterly-compliance-review' };
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', targets: { [LONG.asker]: { state: 'running', project_name: LONG.project } } }) });
    const { page } = c;
    mkdirSync(join(c.repo.root, '.claude/skills/outline-notes'), { recursive: true });
    writeFileSync(join(c.repo.root, '.claude/skills/outline-notes/SKILL.md'), '---\nname: outline-notes\ndescription: Outlines a page of notes as headings.\n---\nReply with an outline.\n');
    await wideWindows(c);
    // t3, of a project and a tag of long names, and a closed task beside the pin's two
    boardOf(c).changed('done-current', 'before', 4, (tasks) => {
      const t2 = tasks.t2!;
      tasks.t3 = { ...t2, id: 't3', born: 3, title: 'Renew the harbour key', tags: [LONG.tag], askers: [{ ...(t2.askers as Record<string, unknown>[])[0], session: LONG.asker }] };
      tasks.t5 = { ...t2, id: 't5', born: 5, state: 'done', title: 'Closed task t5', tags: [], closed: { how: 'done', seq: 1, at: '2026-11-27T16:10:00.000Z', text: '' } };
    });
    await expect(fleetRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect(taskRow(page, 't3')).toBeVisible({ timeout: 10_000 });
    const toolbar = boardPage(page).locator('[data-task-toolbar]');
    const choose = async (name: 'project' | 'tag' | 'sort', item: string) => {
      await toolbar.locator('[data-task-views]').click();
      await page.locator(`[role="menu"] [data-task-view="${name}"]`).click();
      await page.getByRole('menuitemradio', { name: item, exact: true }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
    };
    const inTheWindow = (which: string) => expect.poll(() => boardPage(page).locator('[data-task-list], [data-task-columns]').evaluateAll((all) => all.map((element) => Math.max(0, element.scrollWidth - element.clientWidth))), { message: `nothing off to the side, ${which}` }).toEqual([0, 0]);
    const listTab = (name: 'Open' | 'Closed') => boardPage(page).getByRole('tab', { name: new RegExp(`^${name}`) });
    await choose('project', LONG.project);
    await choose('tag', LONG.tag);
    await choose('sort', 'Recently updated');
    await expect.poll(() => boardRowIds(page)).toEqual(['t3']);
    await inTheWindow('Open, wide');
    await listTab('Closed').click();
    await expect(taskRow(page, 't5')).toBeVisible({ timeout: 10_000 });
    await inTheWindow('Closed, wide');
    await narrowWindows(c);
    await inTheWindow('Closed, narrow');
    await listTab('Open').click();
    await expect.poll(() => boardRowIds(page)).toEqual(['t3']);
    await inTheWindow('Open, narrow');
    await wideWindows(c);
    await boardPage(page).locator('[data-task-hidden]').getByRole('button', { name: 'Show all' }).click();
    await expect(taskRow(page, 't2')).toBeVisible();
    await backToTabs(page);

    // the board as a tab of the session, the right column drawn to about 420 px
    const pageTab = (kind: string) => page.locator(`[data-page-tab="${kind}"]`);
    const width = async (kind: string) => Math.round((await pageTab(kind).boundingBox())!.width);
    const fits = (kind: string, name: string) =>
      expect.poll(() => pageTab(kind).evaluate((element) => ({ drawn: (element as HTMLElement).innerText.trim() !== '', over: Math.max(0, element.scrollWidth - element.clientWidth) })), { timeout: 10_000, message: `${name} fits 420 px` }).toEqual({ drawn: true, over: 0 });
    await (await sidebarRow(page, { appSessionId: c.appId })).click();
    await fleetRow(page).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open as a tab', exact: true }).click();
    const board = pageTab('taskBoard');
    await expect(board).toBeVisible({ timeout: 15_000 });
    await kindButton(board, 'Tasks').click();
    await expect(board.locator('[data-task-row="t2"]')).toBeVisible({ timeout: 15_000 });
    await expect(boardPage(page), 'the page was not opened').toHaveCount(0);
    const handle = (await page.getByRole('separator', { name: 'Resize right panel' }).boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + (await width('taskBoard')) - 420, handle.y + 200, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Math.abs((await width('taskBoard')) - 420), { message: 'about 420 px wide' }).toBeLessThan(12);

    // one column; the task's card stands over the window, and the keyboard is back on its row
    await fits('taskBoard', 'the board');
    await board.locator('[data-task-row="t2"]').getByRole('button').first().click();
    await expect(taskCard(page, 't2')).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press('Escape');
    await expect(taskPopup(page)).toHaveCount(0);
    await expect(board.locator('[data-task-row="t2"]').getByRole('button').first()).toBeFocused();
    // in the main space, at the tasks as it was left, its card there too; and back
    const strip = page.getByRole('tab', { name: 'Fleet', exact: true });
    await strip.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to main space', exact: true }).click();
    await board.locator('[data-task-row="t2"]').getByRole('button').first().click({ timeout: 10_000 });
    await expect(taskCard(page, 't2')).toBeVisible({ timeout: 10_000 });
    await putAway(page);
    await strip.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to right sidebar', exact: true }).click();

    for (const [name, kind] of [['Projects', 'projects'], ['Pull requests', 'pulls'], ['Artifacts', 'library'], ['Customize', 'customize']] as const) await test.step(name, async () => {
      await page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name, exact: true }).click({ modifiers: ['Meta'] });
      await expect(pageTab(kind)).toBeVisible({ timeout: 15_000 });
      expect(Math.abs((await width(kind)) - 420), 'at the same width').toBeLessThan(12);
      await page.mouse.move(700, 12);
      await fits(kind, name);
    });

    // Customize's rows in one column there: every name whole, what ends a row at its right, a path on one line
    const rows = pageTab('customize').locator('[data-customize-all] li');
    await expect(rows).toHaveCount(3); // MAWS's mod, the skill and the repository's connector: no engine runs here to list plugins
    await expect(rows.locator('[data-narrow-row]')).toHaveCount(3);
    const drawn = await rows.evaluateAll((items) => items.map((item) => {
      const end = item.querySelector('[role="switch"], button[aria-label^="Remove "]');
      const path = item.querySelector('[data-path-line]');
      return {
        cut: Array.from(item.querySelectorAll('.font-medium.truncate')).filter((name) => name.scrollWidth > name.clientWidth).map((name) => name.textContent),
        fromTheRight: end === null ? null : Math.round(item.getBoundingClientRect().right - end.getBoundingClientRect().right),
        pathHeight: path === null ? null : Math.round(path.getBoundingClientRect().height),
      };
    }));
    expect(drawn.flatMap(({ cut }) => cut), 'no name is cut').toEqual([]);
    for (const { fromTheRight } of drawn) if (fromTheRight !== null) expect(fromTheRight, 'at the right end').toBeLessThanOrEqual(12);
    const [pathHeight] = drawn.flatMap(({ pathHeight: height }) => height ?? []);
    expect(pathHeight, 'the path on one line').toBeLessThan(26);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B9, M3 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Proves; Q.k, K61,
  // N22): a link's copy in the app, over the stand-in at the set's version 11. The case's session is the body's asker,
  // so a relative path link opens the file itself in the transcript's viewer, as it is now, and K61's control beside it
  // opens the copy, as it was; a task another session asked, which this window holds no record of, opens its relative
  // link's copy on the link's own press.
  const B9_OTHER = '5eed0000-0000-4000-8000-0000000000b9'; // an asker this window holds no session of
  const b9Seed = (c: Case) => {
    const REPORT = linkedCopy('docs/report.md', LINKED_REPORT);
    const LOG = linkedCopy('run.log', LINKED_LOG);
    const PAPER = linkedCopy('paper.pdf', LINKED_PDF);
    const TODAY = linkedCopy('shots/today.png', Buffer.concat([media('console.png').data, Buffer.from('today')]), 'image/png');
    const CLIP = linkedMedia('run.mp4', 'clip.mp4');
    // the files themselves as they are now: the report changed since its copy was made
    mkdirSync(c.repo.path('docs'), { recursive: true });
    writeFileSync(c.repo.path('docs/report.md'), `${LINKED_REPORT}A line added after the copy.\n`);
    holdLinked(boardHome(c.store), [REPORT, LOG, PAPER, TODAY, CLIP]);
    storeWithFiles(boardHome(c.store), [], (tasks) => {
      Object.assign(tasks.t1!, {
        body: 'Read [the report](docs/report.md#L3), and the [paper](paper.pdf). [Gone](notes/gone.md).\n\n![the console today](shots/today.png)',
        files: [],
        links: [REPORT, PAPER, TODAY].map((copy) => linkRecordOf(copy)),
        comments: [{ at: '2026-12-06T14:05:00.000Z', by: { agent: null, alias: 'importer', session: BOARD_ASKER }, files: [], links: [linkRecordOf(CLIP)], n: 1, outcome: null, seq: 2, text: 'The [recording](clip.mp4) of the run.' }],
      });
      Object.assign(tasks.t2!, { askers: [{ agent: null, alias: 'elsewhere', session: B9_OTHER, thread: null }], body: 'The [log](run.log) of the run.', links: [linkRecordOf(LOG)] });
    });
    return { PAPER, TODAY, CLIP };
  };

  test('the Task Board’s linked copies: a relative link opens the file as it is now and its control the copy as it was; a picture’s copy placed and a recording’s playing through the files’ road; another kind saved; a writer not here opens the copy on the link’s own press (B9: Q.k)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', set: 11 }) });
    const { page } = c;
    await wideWindows(c);
    const { PAPER, TODAY, CLIP } = b9Seed(c);
    // main's downloads of the window's own session, seen and cancelled: the save reaches main and asks no dialog here
    await c.maws.app.evaluate(({ session }) => {
      const seen: string[] = [];
      (globalThis as unknown as { b9Downloads: string[] }).b9Downloads = seen;
      session.defaultSession.on('will-download', (_event, item) => {
        seen.push(item.getFilename());
        item.cancel();
      });
    });
    await expect(fleetRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    const body = card.locator('[data-task-markdown]');
    // the picture placed from its copy, read through the files' road
    const placed = body.locator(`[data-attached-as="placed"][data-attached-file="${TODAY.id}"] img`);
    await expect(placed).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await placed.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([160, 90]);
    // K61's control: the copy, as it was
    const control = taskCard(page, 't1').locator('[data-task-markdown] [data-linked-copy-control]').first();
    await expect(control).toHaveAttribute('aria-label', /^Open the copy made /, { timeout: 15_000 });
    await control.click();
    const dialog = page.getByRole('dialog').filter({ hasNot: page.locator('[data-task-card]') }); // over the card's own popup
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    await expect(dialog).not.toContainText('A line added after the copy.');
    await expect(dialog).toContainText(/Copied Dec [67], /);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    // another kind, through its control: saved, main's download of its name started
    await taskCard(page, 't1').locator(`[data-task-markdown] [data-linked-copy="${PAPER.id}"]`).click();
    await expect.poll(() => c.maws.app.evaluate(() => (globalThis as unknown as { b9Downloads: string[] }).b9Downloads), { timeout: 15_000 }).toEqual(['paper.pdf']);
    await expect(dialog).toHaveCount(0);
    // a comment's recording, through its control: plays, read through the files' road
    const words = taskCard(page, 't1').locator('[data-task-event="agent"]');
    await words.locator(`[data-linked-copy="${CLIP.id}"]`).click();
    const video = dialog.locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await putAway(page);
    // a task another session asked: its relative link opens the copy on its own press, and no control stands beside it
    await taskRow(page, 't2').getByRole('button').first().click();
    const other = taskCard(page, 't2').locator('[data-task-markdown]');
    await expect(other.locator('[data-linked-copy-control]')).toHaveCount(0, { timeout: 15_000 });
    const own = other.getByRole('button', { name: 'log', exact: true });
    await expect(own).toHaveAttribute('title', /^Opens a copy made /);
    await own.click();
    await expect(dialog.locator('pre[data-copy-text]')).toHaveText(LINKED_LOG, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await putAway(page);
    // last, t1's link's own press: the file itself, as it is now, in the transcript's viewer
    await taskRow(page, 't1').getByRole('button').first().click();
    await taskCard(page, 't1').locator('[data-task-markdown] [data-chip="path"][data-path="docs/report.md"]').click();
    const viewer = page.locator('[data-file-viewer][data-path$="/docs/report.md"]');
    await expect(viewer).toBeVisible({ timeout: 20_000 });
    // at the link's line, 3: a Markdown file opened at a line shows its source, the line flashed (CodeMirror's)
    await expect(viewer.locator('.cm-flash-line'), 'the report at its third line').toHaveText('# The report', { timeout: 20_000 });
    await expect(viewer).toContainText('A line added after the copy.', { timeout: 20_000 });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C9, M2 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M2's Proves; L3, L5): an
  // option's HTML preview in the side sheet, over a record the case seeds as the pin's `two-surfaces` session's.
  // It runs in B7's sealed frame part at a token of main's (`layout.sealedFrame`); what it could reach is judged where its
  // requests would arrive (the rig's https server under a public name, the control; its plain http server; the https
  // server by its loopback address); what it opened is the e2e's seam log of openings and the windows main holds.
  test('the question sheet’s HTML preview, the seal from a card: its frame runs in a process of its own, reaches the public web over https and nothing of the app; its loopback fetch is refused by main and its plain http by its policy; one press on a web link opens it once in the browser, and the other links, an unasked post and a second post after the press open nothing (C9: L3, L5; B7: J6)', async () => {
    test.skip(Boolean(process.env.MAWS_E2E_EXECUTABLE), 'its main hook is a requireFirst, which a packaged app.asar cannot load; the unpackaged sets run it');
    test.setTimeout(150_000);
    const PUBLIC = 'public.example';
    const https = await httpsServer(PUBLIC);
    const http = await httpServer();
    const hookDir = mkdtempSync(join(tmpdir(), 'maws-e2e-sealed-'));
    const openLog = join(tmpdir(), `maws-e2e-open-${randomUUID()}.log`);
    writeFileSync(openLog, '');
    try {
      const hook = join(hookDir, 'trusted-name.cjs');
      writeFileSync(hook, trustedNameHook(PUBLIC, https.cert));
      const httpsOrigin = `https://${PUBLIC}:${https.port}`;
      const WEB = `${httpsOrigin}/sheet-frame-press`;
      const links = ['mailto:someone@example.com', 'http://localhost:9/local-link', 'https://box.tail1234.ts.net/x', WEB];
      const preview = reportingPreview({ links, tries: { https: httpsOrigin, http: `http://${PUBLIC}:${http.port}`, local: `https://127.0.0.1:${https.port}` }, unasked: `${httpsOrigin}/unasked`, again: httpsOrigin });
      const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: () => ({ MAWS_SMINOS_CLI: FAKE_SMINOS, MAWS_E2E_OPEN_LOG: openLog }), requireFirst: hook });
      const { page } = c;
      const reports: Record<string, unknown>[] = [];
      page.on('console', (message) => void (message.text().startsWith(REPORT) && reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
      const openings = () => readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal '));
      const windows = () => c.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      let again = 0;
      page.on('console', (message) => void (message.text() === AGAIN_SENT && (again += 1)));
      await wideWindows(c);
      seedRecord(c.maws.sminosHome, 'two-surfaces', 'before', undefined, (state) => ({ ...state, questions: [reportingQuestion(preview)], nextId: 2 }));
      await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1']);
      await (await sheetWaitingRow(page, c.appId)).click();
      const sheet = sheetOf(page);
      await expect(sheet.locator('[data-sheet-question="q1"]')).toBeVisible({ timeout: 10_000 });
      const before = await windows();
      const frame = sheet.locator('[data-sheet-question="q1"] [data-sheet-preview] iframe');
      await expect(frame).toHaveCount(1, { timeout: 15_000 });
      const src = (await frame.getAttribute('src'))!;
      expect(src).toMatch(/^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/);
      await expect.poll(() => reports.length, { timeout: 30_000 }).toBe(1);
      const report = reports[0] as Record<string, string | string[]>;
      // B7's J6: the frame's document runs in a process that is not the app page's, so a busy loop in it leaves the app
      // answering, and each press below crosses the process boundary
      const placed = await framePlacement(c.maws.app, src);
      expect(placed, 'the sealed frame is in the window’s frame tree').not.toBeNull();
      expect(placed!.frame.pid, 'the sealed frame shares the app page’s renderer process').not.toBe(placed!.page.pid);
      test.info().annotations.push({ type: 'what a preview reached from the app’s card', description: JSON.stringify({ report, https: https.paths, http: http.paths }) });
      expect(report.origin).toBe('null');
      expect(report.appBridge).toBe('gave undefined');
      expect(report.windowOpen).toBe('gave null');
      for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
      expect(report.https, 'the public web over https').toBe('answered 200 ok');
      expect(report.http, 'plain http, refused by the frame’s policy').toMatch(/^failed: /);
      expect(report.local, 'the rig’s server by its loopback address, refused by main’s filter').toMatch(/^failed: /);
      expect(https.paths.filter((path) => path !== '/favicon.ico'), 'the control reached, and nothing at the loopback address').toEqual(['/ok']);
      expect(http.paths, 'nothing at the plain http receiver').toEqual([]);
      expect(await sheet.locator('#block, #report, #link-0').count()).toBe(0);

      // the unasked post (300 ms after the frame's load) opened nothing; the mailto, the local and the tailnet link pressed
      // open nothing; the web link pressed opens once, in the browser, and makes no window; the post 1.5 s after it, with
      // no press of its own, opens nothing
      await page.waitForTimeout(1_000);
      expect(openings()).toEqual([]);
      const box = (await frame.boundingBox())!;
      const press = (i: number) => page.mouse.click(box.x + linkPoint(i).x, box.y + linkPoint(i).y);
      for (const i of [0, 1, 2]) await press(i);
      await page.waitForTimeout(1_000);
      expect(openings()).toEqual([]);
      await press(3);
      await expect.poll(openings, { timeout: 10_000 }).toEqual([`openExternal ${WEB}`]);
      await expect.poll(() => again, { timeout: 10_000, message: 'the second post was made' }).toBe(1);
      await page.waitForTimeout(1_000);
      expect(openings(), `no opening of ${AGAIN_PATH}`).toEqual([`openExternal ${WEB}`]);
      expect(await windows()).toBe(before);
      await expect(frame, 'the frame itself went nowhere').toHaveAttribute('src', src);
    } finally {
      await https.close();
      await http.close();
      rmSync(hookDir, { recursive: true, force: true });
      rmSync(openLog, { force: true });
    }
  });

  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md; acceptance A1 to A3, A6): ← in a terminal
  // moves the conversation to the engine's background host, and a new process carries it on under a new session id. No
  // engine runs here: the move is staged on the scratch store as M0 recorded it (test/support/staged-move.ts: the job's
  // state and the parked registry record, the old transcript's `continued-in` row, the worker's record and its bridge, then
  // the successor's transcript at its first turn), and the old bridge says `moved` as sminos 1.71.1's does. The move's
  // sends and its orders of events are the driver's and the index's (src/services/lane-a/driver.test.ts, src/services/
  // index/source-continued.test.ts).
  test('board 940, across the move: one row and its composer throughout; the open turn and the running agent carry on with no end at the seam; the successor’s turn follows the history, no row twice, nothing reloaded; a message then goes to the successor alone (A1, A2, A3, A6)', async () => {
    test.setTimeout(240_000);
    // a story, a turn that started an agent in the background and ended while it works, and a turn still open
    const agent: BackgroundAgent = { agentId: 'a1e2e000000000940', description: 'Chart the harbour', prompt: 'Chart the harbour from the pier.', at: '2026-10-28T10:00:03.000Z' };
    let old: Record<string, unknown>[] = [];
    const c = await begin(undefined, (sid, cwd) => {
      const [story, answer, ask, open] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
      const turn = backgroundAgentRecords(sid, cwd, ask, agent);
      const end = turnEndRecords(sid, cwd, turn.at(-1)!.uuid as string, '2026-10-28T10:00:04.000Z');
      old = [
        userRecord(sid, cwd, story, null, 'Tell me a story.', T0),
        assistantRecord(sid, cwd, answer, story, 'A short one, then.', '2026-10-28T10:00:02.000Z'),
        userRecord(sid, cwd, ask, answer, 'Chart the harbour in the background.', '2026-10-28T10:00:03.000Z'),
        ...turn,
        ...end,
        userRecord(sid, cwd, open, end.at(-1)!.uuid as string, 'Keep going while it charts.', '2026-10-28T10:00:05.000Z'), // open at the move
      ];
      return old;
    });
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, agent);
    const { page } = c;
    const { bridge } = await drive(c);
    const record = async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }));
    const laneA = async () => value(await invoke(page, 'laneA.state', { appSessionId: c.appId }));

    // the main loop's turn runs at the move, as each bridge says: the old one's now, the successor's in its snapshot
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-open-at-move', agentId: null });
    const agentRow = main(page).locator('.transcript-subagent', { hasText: agent.description });
    await expect(agentRow.getByRole('img', { name: 'Working', exact: true }), 'the agent works before the move').toBeVisible({ timeout: 15_000 });
    const rows = main(page).locator('.transcript-row');
    await expect(rows.filter({ hasText: 'Keep going while it charts.' })).toHaveCount(1, { timeout: 10_000 });
    // the turn open at the move: its prompt's turn, whose line reads Working while it runs
    const openTurn = await rows.filter({ hasText: 'Keep going while it charts.' }).getAttribute('data-turn-id');
    expect(openTurn, 'the open prompt’s row names its turn').not.toBeNull();
    const openLine = main(page).locator(`.transcript-row[data-kind="divider"][data-turn-id="${openTurn}"]`);
    await expect(openLine, 'the open turn works before the move').toContainText('Working', { timeout: 15_000 });
    const first = await rows.first().elementHandle();

    // ←, staged. The park writes the job naming the successor first, so the registry's custody is the successor's (§2),
    // applied as soon as the index reads it, seam or not; then the worker with its bridge, its streams held so the move
    // stays in progress; the old bridge says it moved once the record re-points, as it notices at its next heartbeat
    const move = stagedMove(c.sid, randomUUID(), c.repo.root);
    await park(c.store, move, { pid: c.terminal!.pid, record: c.terminal!.record });
    await seam(c.store, move, '2026-10-28T10:00:06.000Z');
    await expect
      .poll(async () => {
        const r = await record();
        return r === null ? 'no record' : { engineSessionId: r.engineSessionId, holder: r.holder };
      }, { message: 'the successor in custody (the job, no process) before the worker registers', timeout: 30_000 })
      .toEqual({ engineSessionId: move.y, holder: { kind: 'background_job', pid: null, jobId: move.job } });
    const worker = await backgroundWorker({ store: c.store, sminosHome: c.maws.sminosHome, move, held: true, turn: 'turn-open-at-move' });
    c.cleanups.push(() => worker.close());
    await expect
      .poll(async () => {
        const r = await record();
        return r === null ? 'no record' : { engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null, pid: r.holder.kind === 'background_job' ? r.holder.pid : r.holder.kind };
      }, { message: 'the session’s record names the successor, its old id before it, held by the worker', timeout: 30_000 })
      .toEqual({ engineSessionId: move.y, continuedFrom: [move.x], pid: worker.pid });
    bridge.move({ successor: move.y });
    await expect.poll(async () => (await laneA())?.moving ?? false, { message: 'the move, the successor’s snapshot held back', timeout: 10_000 }).toBe(true);
    await page.waitForTimeout(2_000); // the old holder has gone and the re-point is drawn: what the seam would end, it has
    await expect(openLine, 'the open turn still works during the move: not at rest, no end at the seam').toContainText('Working');
    await expect(editor(page), 'the composer, not the holder’s notice').toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    worker.bridge.holdStreams(false);
    await expect.poll(async () => (await laneA())?.bridge ?? null, { message: 'the successor’s bridge is live', timeout: 15_000 }).toBe('live');
    await page.waitForTimeout(1_000);
    await expect(openLine, 'and once the successor’s snapshot says its turn runs').toContainText('Working');

    // the successor's first turn: its transcript is X's chain copied, then a prompt and its reply
    const prompt = randomUUID();
    await writeSuccessor(c.store, move, successorRows(move, old, [
      userRecord(move.y, c.repo.root, prompt, old.at(-1)!.uuid as string, 'Where is the harbourmaster?', '2026-10-28T10:01:00.000Z'),
      assistantRecord(move.y, c.repo.root, randomUUID(), prompt, 'The harbourmaster is on the breakwater.', '2026-10-28T10:01:02.000Z'),
    ]));
    await expect(main(page).locator('[data-transcript-scroller]').getByText('The harbourmaster is on the breakwater.'), 'the successor’s reply').toBeVisible({ timeout: 20_000 });
    for (const text of ['Tell me a story.', 'Keep going while it charts.', 'Where is the harbourmaster?']) await expect(rows.filter({ hasText: text }), 'no row drawn twice').toHaveCount(1);
    expect(await first!.evaluate((el) => el.isConnected && el === document.querySelector('[data-region="main"] .transcript-row')), 'not reloaded: the first row is the same node').toBe(true);
    const order = await main(page).evaluate((root) => {
      const all = Array.from(root.querySelectorAll('.transcript-row'));
      return ['Keep going while it charts.', 'Where is the harbourmaster?', 'The harbourmaster is on the breakwater.'].map((text) => all.findIndex((el) => el.textContent?.includes(text)));
    });
    expect(order[0]! < order[1]! && order[1]! < order[2]!, `after the last row from before the move: ${order.join(', ')}`).toBe(true);
    await expect(agentRow.getByRole('img', { name: 'Working', exact: true }), 'and the agent still works').toBeVisible();

    // A1: one record and one row for the conversation, found by a word of its continuation (A6)
    await expect
      .poll(async () => value(await invoke(page, 'session.search', { query: 'breakwater' })).hits.map((hit) => hit.appSessionId), { message: 'a word of the continuation finds the session', timeout: 30_000 })
      .toContain(c.appId);
    const records = value(await invoke(page, 'session.list', {})).sessions.filter((r) => r.engineSessionId === move.y || r.engineSessionId === move.x);
    expect(records.map((r) => ({ appId: r.appId, engineSessionId: r.engineSessionId })), 'one record, naming the successor').toEqual([{ appId: c.appId, engineSessionId: move.y }]);

    // A3: a message sent after the move, the successor's turn over, goes to the successor as one deliver
    worker.bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-open-at-move', agentId: null });
    await typeAndSend(page, 'Words after the move.');
    await expect.poll(() => bodies(worker.bridge, 'deliver').map((body) => body.text), { timeout: 15_000 }).toEqual(['Words after the move.']);
    expect(bodies(bridge, 'deliver'), 'the old bridge was handed nothing').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });
});
