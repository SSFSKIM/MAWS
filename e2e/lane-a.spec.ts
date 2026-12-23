// e2e:lane-a (P5 O9 M5, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, M5 "Proves"; acceptance 1, 2, 4 and 6): a
// terminal session on this Mac driven from MAWS through its bridge, the bridge being the fake (test/support/
// fake-bridge.ts) on the launch's scratch sminos home, and no `claude` running. Each control's body as the fake receives
// it; sends in order, a refusal keeping its draft, a held send's strip; a side question answered from its op's end; the
// gaps greyed with their reasons; no bridge as before; the reply streaming, then its row; a pane opened mid-reply, and
// that turn aborted with no `step end`, its text kept settled. M6 (acceptance 3 and 5): the requests the bridge raises, as attention items and
// docked cards answered through the port, each decision's body as the fake receives it, and the race with the terminal.
// UX wave U8d (M4; docs/doperpowers/plans/2026-11-15-ux-wave-U8d-terminal-subagents.md, acceptance 2, 3, 4 and 8): the
// session's subagents with the statuses main derives from its transcript, its sidecars and the bridge's agents, on the
// Agents card and in the panel, the rows the engine writes at an agent's end as probes P1 and P2 recorded them.
// UX wave U1b (docs/doperpowers/plans/2026-11-15-ux-wave-U1b-requests-in-transcript.md, Proof 1's `e2e:lane-a` row): those
// cards are drawn in the session's transcript now, a question's form in the row of its call (when the transcript holds
// it) and every other request at the transcript's end; an asynchronous question's answer and dismissal stand on its row,
// before and after a reload; a prompt its terminal settles leaves its receipt at the end for SETTLED_MS.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process'; // the Task Board's B3 M2: the board's stand-in read as the command prints
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { answerLines } from './support/answer-lines'; // board ticket 815
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { FULL_CAPABILITIES, startFakeBridge, type FakeBridge, type FakeBridgeOptions } from '../test/support/fake-bridge';
import { ScratchRepo } from '../test/support/scratch-repo';
import { StoreFixture } from '../test/support/store-fixture';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { consentMessage } from '../src/shared/engine/arrival';
import { agentNotificationRecord, assistantRecord, backgroundAgentRecords, backgroundAgentSidecars, backgroundBashRecords, backgroundWorker, CATALOG, editTurnRecords, nestedAgentRecords, pluginStopNoteRecord, probeTerminalRecords, queuedNotificationRecords, taskNotificationRecord, terminalSession, turnEndRecords, userRecord, type BackgroundAgent, type BackgroundWorker, type TerminalSession } from './support/lane-a';
import { continuedInRow, park, seam, stagedMove, successorRows, writeSuccessor, type StagedMove } from '../test/support/staged-move'; // board 940
import { addressed } from './support/address';
import { showChat } from './support/chat';
import { menu } from './support/menu';
import { activeMainTab, backToTabs, openSurface, pageRegion, pageTitle, sessionCard, showSessionCards, sideColumn, surface } from './support/shell';
import { unfoldInfoGroup } from './support/session-info'; // the word cut (T252)
import { END_ROW, rowOf } from './support/request-keys';
import { stopRecord } from './support/stop-record';
import { endProfileProcesses, processesNaming } from './support/processes'; // board 940: a restart ends the profile's daemon too; B8: the daemon found to restart it
import { markPixels, minimalPdf } from './support/media-fixtures'; // UX wave U6b-2
import { created } from './support/nothing-created'; // UX wave U6b-2: B8
import { shootThemes } from './support/maws-tools';
import { listHeading, showView, sidebarOf, sidebarRow, waitingRow } from './support/sidebar';
import { FINISHED_TURN_LINE } from './support/turn-line'; // the word cut (T1)
import { FAKE_SMINOS, asked, fixtureSession, rewriteState, seedRecord, stageOutcome, stepToAfter, withdrawn } from '../test/support/sheet-records'; // the question sheet's C3 M4; C8: stepToAfter
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy'; // the question sheet's C3 M4
import * as look from './support/sheet-look'; // the question sheet's C3 M6: the built look
import { frameDrawn, frameReading, lowestLineInk } from './support/frame-drawn'; // the question sheet's C9: a frame drawn at its height
import { frameTimes } from './support/frame-times'; // the question sheet's C9 M4: the figure
import { FAKE_SMINOS_BOARD, boardStep, heardCalls, seedStore, stageStep, storeOf } from '../test/support/task-board-records'; // the Task Board's B3 M2
import { deliveredTo, DELIVERY_STEP, MASTER_LINES, PIN_WHO, pictureLines, pictureStore, pinDeliveries, pinLines } from '../test/support/task-board-delivery'; // the Task Board's B10 M2
import { holdLinked, LINKED_LOG, LINKED_PDF, LINKED_REPORT, linkedCopy, linkedMedia, linkRecordOf, media, PLACING_BODY, pinStaged, recordOf as fileRecordOf, storeWithFiles } from '../test/support/task-board-files'; // the Task Board's B7 M5; M7's pinStaged; B9 M3's linked copies
import { GROWING_BLOCK, linkPoint, PICTURES_BODY, REPORT, reportingBlock, smallBlock, TAGS_SENTENCE } from '../test/support/task-board-html'; // the Task Board's B7 M6; M8's PICTURES_BODY
import { AGAIN_PATH, AGAIN_SENT, dashboardQuestion, MARKDOWN_BLOCK, MOCKUP_RAN, MOCKUP_TITLES, longQuestion, reportingPreview, reportingQuestion, settingsQuestion } from '../test/support/sheet-html'; // the question sheet's C9 M2 and M4
import { onDisk, PLACED, placedFiles, placedQuestion, SHEET_MEDIA } from '../test/support/sheet-files'; // the question sheet's C9 M6
import { drawnToolbar, toolbarRowsProblems } from '../test/support/task-toolbar'; // the Task Board's B6 M6: K19's two rows
import { TASK_MARK } from '../src/shared/task-board/counts'; // the Task Board's B3 M2
import { dateTimeFormat, formatShortDate } from '../src/shared/app/date-format'; // the Task Board's B8 M3: a deferral's day in the app's words
import { boardOrder } from '../src/shared/task-board/order'; // the Task Board's B3 M2
import { TASKS } from '../src/renderer/src/task-board-app/copy'; // the Task Board's B3 M2
import { frameDocument, httpServer, httpsServer, linkAt, listenForFrame, outsideAt, PLACE, recordsOf, SECOND_PLACE, textAt, type FrameRecord, type RigServer } from '../apps/sheet-page/e2e/sealed-frame'; // the Task Board's B7 M4
import { framePlacement, publicNameDocument, sealAndFrame, spinningDocument, trustedNameHook, udpCounter } from './support/sealed-frame-app'; // the Task Board's B7 M4
import { latencyBudgets } from './support/latency'; // the Task Board's B7 M4: the load-aware bound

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
  env: Record<string, string>; // the launch's environment, which a relaunch is given again
  relaunched: MawsLaunch | null; // the Task Board's B3 M2: a launch over this one's profile after it quit
  cleanups: (() => Promise<void>)[]; // board 940: what else the case started (a background worker), ended after it
}

const T0 = '2026-10-28T10:00:00.000Z';
const main = (page: Page) => page.locator('[data-region="main"]');
const editor = (page: Page) => main(page).getByRole('textbox', { name: 'Message' });
const notice = (page: Page) => main(page).getByRole('note');
const strip = (page: Page) => main(page).getByRole('list', { name: 'Messages not confirmed yet' });

// The bridge's sentence as MAWS shows one: its first letter capitalised (session/controls/lane-a.ts).
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

// The fake's commands of one op, their bodies in order.
const bodies = (bridge: FakeBridge, op: string) => bridge.commands.filter((c) => c.op === op).map((c) => c.body);

// M6: the pane's request card, and the decisions the fake took, each with its request. UX wave U1b: the card is drawn in
// the session's transcript (in its call's row, or at the end), never in the composer's place.
const card = (page: Page) => main(page).locator('[data-request-card]');
// UX wave U1b: the transcript's end (§E `EndRegion`), and the row the transcript draws for a question's call.
const end = (page: Page) => main(page).locator('[data-request-end]');
const questionRow = (page: Page, call: string) => main(page).locator(`[data-row-id="question:${call}"] .transcript-row`);
// A question receipt's lines as the row reads them: "header→answer" each (the arrow is the row's own glyph).
const receiptLines = (row: Locator) => answerLines(row.locator('[data-question]'));
const decided = (bridge: FakeBridge) => bridge.decisions.map((d) => ({ request: d.request, ...d.body }));
const AS_MAWS = { by: 'maws', launch: 'launch-1' }; // every decision MAWS posts names itself and the launch it was read under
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
    // a recorded row's own fields (its kind, message, origin and flags), chained here (probe 9b's records)
    recorded: (row: Record<string, unknown>) => next(Object.fromEntries(Object.entries(row).filter(([key]) => RECORDED_FIELDS.has(key)))),
  };
}
const RECORDED_FIELDS = new Set(['type', 'message', 'isMeta', 'origin', 'subtype', 'content', 'level', 'toolUseResult']);

// UX wave U1b, probe 9b: what the two Stop scenes stage is read from the records by `stopRecord` (e2e/support/stop-record.ts,
// checked on both records by test/support/stop-record.test.ts).

// The ask mod's asynchronous call (sminos 1.47.0): its tool, what it returns at once, and its delivery's sentences.
const ASK_TOOL = 'mcp__sminos__AskUserQuestion';
const ASYNC_RESULT = 'Your questions are waiting for the human; this call does not wait for them. Their answer will reach you in a later message that quotes each question. Go on with work that does not depend on it.';
const DISMISSED = 'The human dismissed these questions without answering them; no answer will come. Do not wait for one.';
const delivery = (call: string, summary: string) => `The human responded to your async AskUserQuestion (call ${call}): ${summary}`;
const answered = (answers: Record<string, string>) =>
  `Your questions have been answered: ${Object.entries(answers).map(([question, answer]) => `"${question}"="${answer}"`).join(', ')}. You can now continue with these answers in mind.`;
const single = (question: string, header: string, labels: string[]) => ({ question, header, options: labels.map((label) => ({ label })), multiSelect: false });

// MAWS's answer went: the bridge settles the request as MAWS's, and the card leaves at once (only another's win lingers).
async function settledHere(page: Page, bridge: FakeBridge, request: string, outcome = 'allow'): Promise<void> {
  bridge.settle(request, 'web', outcome);
  await expect(card(page)).toHaveCount(0, { timeout: 5_000 });
}

test.describe('lane A: a terminal session driven through its bridge', () => {
  let current: Case | null = null;
  test.afterEach(async () => {
    const c = current;
    current = null;
    if (!c) return;
    try {
      await c.terminal?.close();
      for (const end of c.cleanups.splice(0)) await end();
      await c.relaunched?.cleanup();
      await c.maws.cleanup(); // removes the profile a relaunch ran over too
    } finally {
      c.repo.dispose();
      await c.store.dispose();
    }
  });

  // A launch over an engine store holding the session's transcript (one exchange, then the rows `more` gives after its
  // answer; or, UX wave U1c, the rows `seed` gives in their place), the session in the sidebar. The question sheet's C3
  // M4: `opts` names the session's id (a sheet fixture's) and adds to the launch's environment, given the store; M6:
  // `also` adds more sessions' transcripts to the store, which the case finds by their engine ids.
  async function begin(
    more: (sid: string, cwd: string, after: string) => Record<string, unknown>[] = () => [],
    seed?: (sid: string, cwd: string) => Record<string, unknown>[],
    opts: { sid?: string; env?: (store: StoreFixture) => Record<string, string>; also?: { sid: string; seed: (sid: string, cwd: string) => Record<string, unknown>[] }[]; requireFirst?: string } = {},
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
    for (const other of opts.also ?? []) await store.addTranscript(repo.root, other.sid, other.seed(other.sid, repo.root).map((row) => JSON.stringify(row))); // the question sheet's C3 M6
    const env = { CLAUDE_CONFIG_DIR: store.configHome, ...opts.env?.(store) };
    const maws = await launchMaws({ env, ...(opts.requireFirst && { requireFirst: opts.requireFirst }) }); // the Task Board's B7 M6: a main hook of the case's
    const { page } = maws;
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.some((r) => r.engineSessionId === sid), { timeout: 20_000 }).toBe(true);
    const appId = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sid)!.appId;
    current = { maws, page, store, repo, sid, appId, transcript, terminal: null, env, relaunched: null, cleanups: [] };
    return current;
  }

  // The terminal holds the session (with its bridge unless `bridged` is false), and its pane is open.
  async function drive(c: Case, opts: { bridged?: boolean; open?: boolean; bridge?: Partial<FakeBridgeOptions> } = {}): Promise<TerminalSession> {
    c.terminal = await terminalSession({ store: c.store, sminosHome: c.maws.sminosHome, sessionId: c.sid, cwd: c.repo.root, bridged: opts.bridged ?? true, ...(opts.bridge && { bridge: opts.bridge }) });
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

  test('no bridge: the holder notice and Take over here, as before; a live bridge then gives the composer, its gaps greyed with their reasons', async () => {
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      return [userRecord(sid, cwd, ask, after, 'Change once to twice.', '2026-10-28T10:00:03.000Z'), ...editTurnRecords(sid, cwd, ask, { file: `${cwd}/notes.md`, at: '2026-10-28T10:00:04.000Z' })];
    });
    const { page } = c;
    c.terminal = await terminalSession({ store: c.store, sminosHome: c.maws.sminosHome, sessionId: c.sid, cwd: c.repo.root, bridged: false });
    await expect.poll(async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.holder.kind, { timeout: 10_000 }).toBe('terminal');
    await (await sidebarRow(page, { appSessionId: c.appId })).click();
    // the word cut (C128): the line reads who holds the session and read-only; its pid waits on the line, its description
    const heldLine = notice(page).getByText('Live in Terminal · read-only', { exact: true });
    await expect(heldLine).toBeVisible();
    await expect(heldLine).toHaveAccessibleDescription(`pid ${c.terminal.pid}`);
    await expect(notice(page).getByRole('button', { name: 'Take over here' })).toBeVisible();
    await expect(editor(page)).toHaveCount(0);
    expect(value(await invoke(page, 'laneA.list', undefined)).states, 'no answering bridge, no state').toEqual([]);

    // its bridge comes up: the composer replaces the notice, and what lane A can't do is greyed with why
    const bridge = await startFakeBridge({ home: c.maws.sminosHome, session: c.sid, pid: c.terminal.pid, sessionInfo: { session: c.sid, cwd: c.repo.root, model: 'claude-opus-4-5', version: '2.1.300' } });
    bridge.emit({ type: 'catalog', ...CATALOG });
    const registryOnly = c.terminal;
    c.terminal = { bridge, pid: registryOnly.pid, record: registryOnly.record, close: async () => (await bridge.close(), await registryOnly.close()) };
    await expect(editor(page)).toBeVisible({ timeout: 15_000 });
    await expect(notice(page)).toHaveCount(0);
    // the owner's Q1: its tab marks it Terminal, with the hover card's line. The word cut (W10): the mark is the ⌁ glyph,
    // the word its accessible name; the line (C130: who holds it, not how) is the tab's tip and description, no `title`
    const marker = activeMainTab(page).locator('[data-holder-marker]');
    await expect(marker).toHaveText('⌁');
    await expect(marker).toHaveAccessibleName('Terminal');
    await expect(marker).not.toHaveAttribute('title');
    await expect(activeMainTab(page)).toHaveAccessibleDescription('Running in Terminal');
    // acceptance 2: each gap in place with its reason, the bridge's words from the capability fixture
    const reasonOf = (key: string) => sentence(FULL_CAPABILITIES.controls![key]!.reason!);
    // the O9 sitting: no mode is reported, so the chip names none, only why
    const mode = main(page).getByRole('button', { name: 'Permission mode not reported' });
    await expect(mode).toHaveAccessibleDescription('Not reported by the terminal session: its mode is changed in the terminal');
    await expect(mode).toHaveText(/^Mode/);
    await editor(page).click();
    // UX wave U4a (decision 17 f): a row that cannot run from here is listed, greyed, once the typed text matches its
    // name, and its reason is in the popover beside the highlighted row
    await editor(page).pressSequentially('/doc');
    const doctor = page.getByRole('option', { name: /doctor/ });
    await expect(doctor, 'a command only the terminal runs, greyed').toHaveAttribute('aria-disabled', 'true');
    await doctor.hover();
    await expect(doctor).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tooltip'), 'listed with why').toContainText(/runs only in the terminal/i);
    // the list and its popover close before the box is cleared: the popover stands over the box and takes its click
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox', { name: 'Commands' })).toBeHidden();
    await clear(editor(page));
    await editor(page).pressSequentially('/rewind');
    const rewind = page.getByRole('option', { name: /rewind/ }).first();
    await expect(rewind, 'rewind, a terminal panel, greyed').toHaveAttribute('aria-disabled', 'true');
    await rewind.hover();
    await expect(rewind).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByRole('tooltip'), 'rewind, a terminal panel').toContainText('Rewind is a terminal panel: use /rewind there');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('listbox', { name: 'Commands' })).toBeHidden();
    await clear(editor(page));
    await main(page).getByRole('button', { name: 'Turn summary' }).last().click();
    const restore = page.getByRole('button', { name: 'Restore files to before this turn' });
    await expect(restore, 'file rollback, in place').toBeDisabled();
    await expect(restore).toHaveAccessibleDescription(reasonOf('rewind-files')); // board ticket 815: greyed, it keeps the keyboard
    await page.keyboard.press('Escape');
    // Session info lists every control the bridge doesn't reach, with its reason. Forget and the queue have no control of
    // their own on a terminal session; the cards' gaps (deny-and-interrupt, an edited input, a plan's clear, a form) are
    // each card's (M6's scene); MCP disable is the /mcp widget's (the controls scene).
    await openSurface(page, 'Session info');
    const info = page.locator('[data-region="panel"] [data-surface][aria-label="Session info"]');
    // the word cut (T266): the group folds to its head, its count beside it; opened, its rows
    await expect(info.getByRole('button', { name: /^Not available here \d+ not available$/ })).toHaveAttribute('aria-expanded', 'false');
    await unfoldInfoGroup(info, 'Not available here');
    for (const [label, reason] of [
      ['Permission mode', "A terminal session's mode is changed in the terminal"],
      ['Rewind', 'Rewind is a terminal panel: use /rewind there'],
      ['Forget a message', reasonOf('forget')],
      ['Roll back files', reasonOf('rewind-files')],
      ['Deny and interrupt', reasonOf('decide.interrupt')],
      ['Answer a form', 'Answer this form in the terminal'],
      ['Disable an MCP server', reasonOf('mcp.disable')],
      ['Queue', 'The terminal keeps its own queue'],
    ] as const) {
      await expect(info, label).toContainText(label);
      await expect(info, label).toContainText(reason);
    }
    // the session menu offers Take over in MAWS, the pane no longer showing the notice that carried it
    await (await sidebarRow(page, { appSessionId: c.appId })).click({ button: 'right' });
    await expect(page.getByRole('menuitem', { name: 'Take over in MAWS' })).toBeVisible();
    await page.keyboard.press('Escape');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // sminos 1.27.14: the bridge's heartbeat carries the mode the session last reported (a switch in the terminal rides the
  // next one); MAWS shows it with how long ago, and still sets none.
  test('the mode the terminal reports: none until it reports one, then the chip and Session info name it with its age, and follow a switch', async () => {
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c, { bridge: { capabilities: { ...FULL_CAPABILITIES, sminos: '1.27.14' } } });
    const chip = main(page).getByRole('button', { name: /^Permission mode/ });
    const reported = (mode: string) => async () => {
      await expect(chip).toHaveAttribute('aria-label', `Permission mode ${mode}`);
      await expect(chip).toHaveText(new RegExp(`^${mode}`));
      await expect(chip).toHaveAccessibleDescription(/^Reported (now|1 minute ago) · A terminal session's mode is changed in the terminal$/);
    };
    bridge.heartbeat(); // the session's start reports none
    await expect(chip).toHaveAttribute('aria-label', 'Permission mode not reported');
    await expect(chip).toHaveAccessibleDescription('Not reported by the terminal session: its mode is changed in the terminal');

    bridge.setMode({ mode: 'plan', at: Date.now(), from: 'UserPromptSubmit' });
    bridge.heartbeat();
    await reported('Plan')();
    await openSurface(page, 'Session info');
    const info = page.locator('[data-region="panel"] [data-surface][aria-label="Session info"]');
    await expect(info).toContainText(/Plan · Reported (now|1 minute ago)/);

    // Shift+Tab in the terminal: the engine's switch record, on the next heartbeat
    bridge.setMode({ mode: 'default', at: Date.now(), from: 'permission_mode_changed' });
    bridge.heartbeat();
    await reported('Manual')();
    await expect(info).toContainText(/Manual · Reported (now|1 minute ago)/);
    // UX wave U6b-5a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-5-rest-of-keyboard.md, §I; B9 and Decision Log 10 (ix)):
    // ⇧Tab in this composer asks nothing, since the chip takes no change here, so its live region says nothing; the
    // region is mounted as on the composer's route, whose scene in e2e/composer.spec.ts ("⇧Tab says the mode") is this
    // one's control: there the same region reads the sentence after the same press.
    const said = main(page).locator('[data-mode-announcement]');
    await expect(said, 'the composer’s live region, mounted').toHaveCount(1);
    await editor(page).click();
    await page.keyboard.press('Shift+Tab');
    await reported('Manual')();
    await expect(said, 'nothing said on a terminal session').toHaveText('');
    // the menu still sets nothing: the reported mode checked, each choice closed with why
    await chip.click();
    await expect(page.getByRole('menuitemradio', { name: /^Manual/ })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('menuitemradio', { name: /^Plan/ })).toBeDisabled();
    await page.keyboard.press('Escape');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The O9 sitting (item 6): after `/exit` the session left the sidebar. The terminal ending (its registry record and its
  // bridge gone) leaves it listed, as an ended lane B session is, and no longer marked Terminal.
  test('the terminal ending: the session stays listed, held by nothing, its bridge state gone', async () => {
    const c = await begin();
    const { page } = c;
    const terminal = await drive(c);
    const row = await sidebarRow(page, { appSessionId: c.appId });
    await expect(activeMainTab(page).locator('[data-holder-marker]')).toHaveAccessibleName('Terminal'); // the word cut (W10): ⌁, named by the word
    await terminal.close();
    c.terminal = null;
    await expect.poll(async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.holder.kind, { timeout: 10_000 }).toBe('none');
    await expect.poll(async () => value(await invoke(page, 'laneA.state', { appSessionId: c.appId })), { timeout: 10_000 }).toBeNull();
    await expect(activeMainTab(page).locator('[data-holder-marker]')).toHaveCount(0);
    expect(value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.archived).toBe(false);
    await expect(row, 'still listed once nothing holds it').toBeVisible();
    await expect((await sidebarRow(page, { appSessionId: c.appId })), 'and found again from the list').toBeVisible();
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the jobs list: a background shell the transcript started runs, its Stop reaches the bridge, and the transcript ending it ends it', async () => {
    const shellJob = { taskId: 'bsleep01', command: 'sleep 600', description: 'Wait ten minutes', at: '2026-10-28T10:00:03.000Z' };
    const c = await begin((sid, cwd, after) => backgroundBashRecords(sid, cwd, after, shellJob));
    const { page } = c;
    const { bridge } = await drive(c);
    await openSurface(page, 'Background');
    const tool = surface(page, 'background');
    const shell = tool.locator('[data-shell="bsleep01"]');
    // the word cut (T216): a running shell's line is its description and its time, with no running word
    await expect(shell.locator('[data-part="line"]'), 'derived by main from the transcript, carried by the watch').toHaveText(/^Wait ten minutes(?: · \d.*)?$/, { timeout: 15_000 });
    await expect(shell.getByRole('button', { name: 'Output' }), 'a local job has no output tail').toHaveCount(0);
    await shell.getByRole('button', { name: 'Stop' }).click();
    await expect.poll(() => bodies(bridge, 'stop')).toEqual([{ op: 'stop', taskId: 'bsleep01' }]);
    await expect(shell.getByRole('button', { name: 'stopping…' })).toBeVisible();
    // the engine's notification that it ended, as the transcript records it
    await c.store.appendLines(c.transcript, [JSON.stringify(taskNotificationRecord(c.sid, c.repo.root, randomUUID(), { taskId: 'bsleep01', status: 'killed', summary: 'Background command "Wait ten minutes" was stopped', at: '2026-10-28T10:00:09.000Z' }))]);
    // UX wave U8b (M7): an ended task leaves Running for Done, which is folded at first and counts it by its kind
    await expect(tool.locator('section[data-section="running"]'), 'nothing runs').toHaveCount(0, { timeout: 10_000 });
    await expect(tool.getByText('Nothing running', { exact: true })).toBeVisible();
    const done = tool.locator('section[data-section="done"]');
    await expect(done).toHaveAttribute('aria-label', 'Done 1 · 1 shell');
    await done.getByRole('heading').getByRole('button').click();
    await expect(shell).toContainText('Wait ten minutes · stopped');
    await expect(shell.getByRole('button')).toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('sends: two in order; one refused at once keeps its draft with the reason; one held past 5 s goes to the strip, which says when a panel in the terminal holds it, shows its refusal and lets an entered one go, the new draft untouched', async () => {
    test.setTimeout(120_000);
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c);

    await typeAndSend(page, 'first words');
    await expect(editor(page)).toHaveText('');
    await typeAndSend(page, 'second words');
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text), { timeout: 10_000 }).toEqual(['first words', 'second words']);
    expect(bodies(bridge, 'deliver').map((b) => (b.key as { seq: number }).seq), 'keys in order').toEqual([1, 2]);

    bridge.answer('deliver', () => ({ status: 200, body: { ok: false, code: 'busy', error: 'the terminal is busy' } }));
    await typeAndSend(page, 'refuse me');
    await expect(page.getByText('the terminal is busy', { exact: false }).first()).toBeVisible({ timeout: 10_000 });
    await expect(editor(page), 'the refused draft stays').toHaveText('refuse me');
    await clear(editor(page));

    // held: the bridge takes the key and names no fate; at 5 s the composer clears and the strip keeps the words, queued
    // in the session (the bridge took them)
    bridge.answer('deliver', () => ({ status: 200, body: { ok: true, result: { submitted: true } } }));
    await typeAndSend(page, 'held words');
    const held = strip(page).locator('li', { hasText: 'held words' });
    await expect(held).toHaveAttribute('data-pending-send', 'queued', { timeout: 15_000 });
    await expect(held).toContainText('Queued');
    await expect(editor(page)).toHaveText('');
    await editor(page).pressSequentially('a new draft');
    const heldKey = bodies(bridge, 'deliver').at(-1)!.key;
    // sminos 1.70.2: a panel open in the terminal holds it, as the bridge says, and the row says how to let it in, until
    // the bridge says it no longer does
    const reason = held.locator('[data-pending-hold]');
    await expect(reason).toHaveCount(0);
    bridge.emit({ type: 'delivered', key: heldKey, outcome: 'held', hold: 'panel' });
    await expect(reason).toHaveText('Close the panel open in the terminal (Esc) to send it.', { timeout: 10_000 });
    // one that has waited past the time a prompt takes, with nothing the session says (a background agent running)
    bridge.emit({ type: 'delivered', key: heldKey, outcome: 'held', hold: 'stalled' });
    await expect(reason).toHaveText('Waiting for the terminal. A panel open there holds it; Esc closes it.', { timeout: 10_000 });
    bridge.emit({ type: 'delivered', key: heldKey, outcome: 'held', hold: null });
    await expect(reason).toHaveCount(0, { timeout: 10_000 });
    await expect(held).toHaveAttribute('data-pending-send', 'queued');
    bridge.emit({ type: 'delivered', key: heldKey, outcome: 'refused', reason: 'the prompt was cleared in the terminal' });
    await expect(held).toHaveAttribute('data-pending-send', 'refused', { timeout: 10_000 });
    await expect(held).toContainText('Not sent: the prompt was cleared in the terminal'); // the word cut (C79)
    await expect(held.getByRole('button', { name: 'Send again' })).toBeVisible();
    await expect(editor(page), 'the draft typed since is untouched').toHaveText('a new draft');

    // another held one, then entered: its entry leaves, the refused one stays
    await editor(page).press('Enter');
    const second = strip(page).locator('li', { hasText: 'a new draft' });
    await expect(second).toHaveAttribute('data-pending-send', 'queued', { timeout: 15_000 });
    bridge.emit({ type: 'delivered', key: bodies(bridge, 'deliver').at(-1)!.key, outcome: 'entered', uuid: randomUUID() });
    await expect(second).toHaveCount(0, { timeout: 10_000 });
    await expect(held).toHaveCount(1);
    await held.getByRole('button', { name: 'Dismiss' }).click();
    await expect(strip(page)).toHaveCount(0);
  });

  // M7 (acceptance 7): files dropped on the real composer go through its serialization, `laneA.media` and main's save,
  // and the fake receives `media {upload, root, files}` naming files under the root that hold the bytes, then the words.
  test('attachments: an image and a PDF dropped on the composer reach the bridge’s media op as saved files, then the words; each file’s state shows', async () => {
    test.setTimeout(120_000);
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c);
    const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\n%%EOF\n');
    const drop = (files: { name: string; type: string; base64: string }[]) =>
      editor(page).evaluate((target, given) => {
        const data = new DataTransfer();
        for (const f of given) data.items.add(new File([Uint8Array.from(atob(f.base64), (ch) => ch.charCodeAt(0))], f.name, { type: f.type }));
        const box = target.getBoundingClientRect();
        target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true }));
      }, files);
    const attached = main(page).getByRole('list', { name: 'attachments' });
    const uploads = main(page).getByRole('list', { name: 'Images and PDFs sent to the terminal session' });
    const fileRow = (name: string) => uploads.locator('[data-upload-state]', { hasText: name });

    await drop([{ name: 'shot.png', type: 'image/png', base64: PNG }, { name: 'notes.pdf', type: 'application/pdf', base64: PDF.toString('base64') }]);
    await expect(attached.getByText('shot.png')).toBeVisible();
    await expect(attached.getByText('notes.pdf')).toBeVisible();
    await typeAndSend(page, 'what are these?');
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text), { timeout: 10_000 }).toEqual(['what are these?']);
    expect(bridge.commands.map((cmd) => cmd.op).filter((op) => op === 'media' || op === 'deliver'), 'the files first, then the words').toEqual(['media', 'deliver']);
    await expect(attached).toHaveCount(0);

    const [media] = bodies(bridge, 'media') as { upload: string; root: string; files: { n: number; path: string; name: string; mediaType: string }[] }[];
    const root = join(realpathSync(c.repo.root), '.claude', 'desk-uploads', c.sid);
    expect(media).toEqual({
      op: 'media', upload: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/) as unknown, root,
      files: [
        { n: 0, path: join(root, `${media!.upload}.0.png`), name: 'shot.png', mediaType: 'image/png' },
        { n: 1, path: join(root, `${media!.upload}.1.pdf`), name: 'notes.pdf', mediaType: 'application/pdf' },
      ],
    });
    expect(readFileSync(media!.files[0]!.path).subarray(0, 8), 'the composer’s image, a PNG').toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    expect(readFileSync(media!.files[1]!.path), 'the PDF as dropped').toEqual(PDF);
    expect(readFileSync(join(c.repo.root, '.git', 'info', 'exclude'), 'utf8')).toContain('**/.claude/desk-uploads/');

    // each file's state as the bridge says it: read, then one sent on to the model and one that failed, which stays
    await expect(fileRow('shot.png')).toHaveAttribute('data-upload-state', 'queued');
    const { upload } = media!;
    const said = (index: number, state: string, phase: 'start' | 'end', attachments: { index: number; state: string; reason?: string }[]) =>
      bridge.emit({ type: 'media', id: upload, upload, index, state, phase, attachments, ...(attachments[index]?.reason !== undefined && { reason: attachments[index]!.reason }) });
    said(0, 'read', 'start', [{ index: 0, state: 'read' }, { index: 1, state: 'pending' }]);
    await expect(fileRow('shot.png')).toContainText('Read', { timeout: 5_000 });
    const reason = 'the Read returned no image or document';
    said(1, 'failed', 'start', [{ index: 0, state: 'read' }, { index: 1, state: 'failed', reason }]);
    said(0, 'forwarded', 'end', [{ index: 0, state: 'forwarded' }, { index: 1, state: 'failed', reason }]);
    await expect(fileRow('shot.png')).toContainText('Sent to the model', { timeout: 5_000 });
    await expect(fileRow('notes.pdf')).toContainText(`Not read: ${reason}`);

    // an image alone: no words go, and once it went on to the model its entry leaves by itself; the upload with a file
    // that did not go on stays until dismissed
    await drop([{ name: 'again.png', type: 'image/png', base64: PNG }]);
    await expect(attached.getByText('again.png')).toBeVisible();
    await editor(page).press('Enter');
    await expect.poll(() => bodies(bridge, 'media').length, { timeout: 10_000 }).toBe(2);
    expect(bodies(bridge, 'deliver')).toHaveLength(1);
    const second = (bodies(bridge, 'media')[1] as { upload: string }).upload;
    bridge.emit({ type: 'media', id: second, upload: second, index: 0, state: 'forwarded', phase: 'end', attachments: [{ index: 0, state: 'forwarded' }] });
    await expect(fileRow('again.png')).toContainText('Sent to the model', { timeout: 5_000 });
    await expect(fileRow('again.png')).toHaveCount(0, { timeout: 10_000 });
    await expect(fileRow('notes.pdf'), 'a file that did not go on stays until dismissed').toHaveCount(1);
    await uploads.getByRole('button', { name: 'Dismiss' }).click();
    await expect(uploads).toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M6; B5): a terminal session on this Mac
  // is read by the same files service as a session MAWS runs, so a PDF of its folder, opened from Files' tree, is drawn
  // beside the chat by Chromium's viewer from a token, the toolbar hidden there, Open externally in the bar.
  test('a PDF of the terminal session’s folder is drawn beside the chat, as for a session MAWS runs', async () => {
    const c = await begin();
    const { page, maws } = c;
    const path = c.repo.path('notes.pdf');
    writeFileSync(path, minimalPdf());
    await drive(c);
    const before = await created(page, maws.userData, c.appId);
    await openSurface(page, 'Files');
    // UX wave U6b-3a (Decision Log 14, ruling 1): the tree's row by its `data-kind`; the new PDF's row in the Changed group
    // above the tree has the same `data-path`, and `.first()` would take it
    const row = surface(page, 'files').locator(`[role="treeitem"][data-kind][data-path="${path}"]`).first();
    await expect(row, 'the PDF in Files’ tree of the terminal session’s folder').toBeVisible({ timeout: 20_000 });
    await row.click();
    const viewer = sideColumn(page).locator(`[data-file-viewer][data-path="${path}"]`);
    await expect(viewer, 'drawn in its frame').toHaveAttribute('data-frame', 'pdf', { timeout: 20_000 });
    const frame = viewer.locator('[data-artifact-frame="pdf"]');
    await expect(frame).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/notes\.pdf#toolbar=0&navpanes=0$/);
    const src = (await frame.getAttribute('src'))!;
    const url = src.slice(0, src.indexOf('#'));
    // Chromium's viewer beneath the frame (its extension's frame, whose parent is the token's)
    await expect
      .poll(() => maws.app.evaluate(({ BrowserWindow }, root) => BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().startsWith('file:'))!.webContents.mainFrame.framesInSubtree.filter((f) => f.url.startsWith('chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/') && (f.parent?.url ?? '').startsWith(root)).length, url), { timeout: 20_000, message: 'Chromium’s viewer in the frame' })
      .toBe(1);
    await expect.poll(() => markPixels(maws.app, page, frame), { timeout: 15_000, message: 'the page drawn: its black square' }).toBeGreaterThan(2_000);
    await expect(viewer.locator('[data-external-row]'), 'no row').toHaveCount(0);
    await expect(viewer.getByRole('button', { name: 'Open externally', exact: true }), 'Open externally in the bar').toBeVisible();
    expect(await created(page, maws.userData, c.appId), 'nothing created').toEqual(before);
    expect(maws.consoleErrors()).toEqual([]);
  });

  test('each control reaches the bridge with its body: the model chip, a slash command, interrupt, compact with instructions, MCP reconnect and enable, a side question answered from its op’s end, and the agent and shell stops', async () => {
    test.setTimeout(150_000);
    const agent = { agentId: 'a1e2e000000000001', description: 'Count the words', prompt: 'Count the words in notes.md.', at: '2026-10-28T10:00:03.000Z' };
    let last = '';
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      const turn = backgroundAgentRecords(sid, cwd, ask, agent);
      last = turn.at(-1)!.uuid as string;
      return [userRecord(sid, cwd, ask, after, 'Count the words in the background.', '2026-10-28T10:00:03.000Z'), ...turn];
    });
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, agent);
    const { page } = c;
    const { bridge } = await drive(c);

    // the model chip: the catalog's models, a pick sending only the model
    await main(page).getByRole('button', { name: /^Model / }).click();
    await page.getByRole('menuitemradio', { name: /^Sonnet/ }).first().click();
    await expect.poll(() => bodies(bridge, 'model')).toEqual([{ op: 'model', model: 'sonnet', effort: null }]); // main keeps the effort the bridge holds
    await page.keyboard.press('Escape');
    // the effort on its own: main reads the model fresh and sends it unchanged beside the new effort
    await main(page).getByRole('button', { name: /^Model / }).click();
    await page.getByRole('slider', { name: 'Effort' }).locator('[data-level="high"]').click();
    await expect.poll(() => bodies(bridge, 'model')).toEqual([
      { op: 'model', model: 'sonnet', effort: null },
      { op: 'model', model: 'sonnet', effort: 'high' },
    ]);
    await page.keyboard.press('Escape');

    // a runnable slash command, its outcome from its op's `run` end (each run's id is its argument, as the MCP runs' below)
    bridge.answer('command', (body) => ({ status: 200, body: { ok: true, result: { started: true, id: `run:${String(body.args)}` } } }));
    const ended = (args: string, text: string, name = 'mcp') => bridge.emit({ type: 'run', phase: 'end', id: `run:${args}`, name, readback: { how: 'text', text } });
    await typeAndSend(page, '/rename o9-sitting');
    await expect.poll(() => bodies(bridge, 'command')).toEqual([{ op: 'command', name: 'rename', args: 'o9-sitting' }]);
    ended('o9-sitting', 'Session renamed to o9-sitting.', 'rename');
    await expect(page.getByText('/rename: Session renamed to o9-sitting.', { exact: true })).toBeVisible({ timeout: 10_000 });

    // interrupt, while a turn runs
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-i' });
    const stop = main(page).getByRole('button', { name: 'Stop', exact: true });
    await expect(stop).toBeVisible({ timeout: 10_000 });
    await stop.click();
    await expect.poll(() => bodies(bridge, 'interrupt')).toEqual([{ op: 'interrupt' }]);
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-i' });

    // compact, with the instructions typed after it
    await editor(page).click();
    await editor(page).pressSequentially('/compact keep the file list');
    await editor(page).press('Enter');
    await page.getByRole('button', { name: 'Compact', exact: true }).click(); // the word cut (P631): "Compact", not "Compact now"
    await expect.poll(() => bodies(bridge, 'compact')).toEqual([{ op: 'compact', instructions: 'keep the file list' }]);

    // MCP: the bridge's read lists a connected server; Reconnect and Enable run `/mcp <verb> <name>`
    bridge.answer('read', (body) =>
      body.what === 'mcp'
        ? { status: 200, body: { ok: true, result: { exact: false, servers: [{ name: 'probe', status: 'connected', tools: 1 }] } } }
        : { status: 200, body: { ok: true, result: { version: { version: '2.1.300' }, model: 'claude-opus-4-5', cwd: c.repo.root, root: c.repo.root, repo: null, surfaces: [], override: null } } },
    );
    await clear(editor(page));
    await editor(page).pressSequentially('/mcp');
    await editor(page).press('Enter');
    // each run's end (the mod's `run end`) frees the widget for the next; Disable stays in place, closed with the route
    // table's reason (acceptance 2)
    const server = page.locator('[data-mcp-server="probe"]');
    await expect(server.getByRole('button', { name: 'Disable' })).toBeDisabled();
    await expect(server.getByRole('button', { name: 'Disable' })).toHaveAccessibleDescription(sentence(FULL_CAPABILITIES.controls!['mcp.disable']!.reason!)); // its reason its tip, the button keeping Tab
    await server.getByRole('button', { name: 'Reconnect' }).click();
    await expect.poll(() => bodies(bridge, 'command').length).toBe(2);
    ended('reconnect probe', 'Reconnected to probe.');
    await expect(page.getByRole('status').filter({ hasText: 'Reconnected to probe.' })).toBeVisible({ timeout: 10_000 });
    await page.getByRole('textbox', { name: 'Server to enable' }).fill('github');
    await page.getByRole('button', { name: 'Enable', exact: true }).click();
    await expect.poll(() => bodies(bridge, 'command').length).toBe(3);
    ended('enable github', 'Enabled github.');
    await expect.poll(() => bodies(bridge, 'command').slice(1)).toEqual([
      { op: 'command', name: 'mcp', args: 'reconnect probe' },
      { op: 'command', name: 'mcp', args: 'enable github' },
    ]);
    await page.keyboard.press('Escape');

    // a side question, answered from its op's end
    bridge.answer('btw', () => ({ status: 200, body: { ok: true, result: { started: true, id: 'btw-1' } } }));
    await clear(editor(page));
    await typeAndSend(page, '/btw why so short?');
    await expect.poll(() => bodies(bridge, 'btw')).toEqual([{ op: 'btw', prompt: 'why so short?' }]);
    bridge.emit({ type: 'btw', phase: 'start', id: 'btw-1' });
    bridge.emit({ type: 'btw', phase: 'end', id: 'btw-1', text: 'Because you asked for a short one.' });
    await expect(page.getByText('Because you asked for a short one.')).toBeVisible({ timeout: 10_000 });

    // the agents tool: the subagent the transcript started (its sidecars on disk), told through the drill-in's box, then
    // stopped through its Stop (the jobs list's stop has its own scene). UX wave U8d (M4 decision 1): main derives its
    // status from the transcript's launch, so the panel lists it under Running, its status known.
    await openSurface(page, 'Agents');
    const agents = surface(page, 'subagents');
    const running = agents.locator('section[data-section="running"]');
    await expect(running, 'the agent the transcript launched runs').toHaveAttribute('aria-label', 'Running 1', { timeout: 15_000 });
    await expect(agents.locator('section[data-section="disk"]'), 'nothing is left under Earlier').toHaveCount(0);
    await expect(agents.getByText('What each agent is doing is known only while this session runs'), 'its status is reported: the sentence is not drawn').toHaveCount(0);
    await running.locator(`[data-agent-row="${agent.agentId}"]`).click();
    const relay = page.locator('[data-region="panel"] [data-key-sink="composer"]'); // the drill-in's box, not the pane's composer
    await relay.getByRole('textbox', { name: /^Message / }).fill('wrap up');
    await relay.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => bodies(bridge, 'tell')).toEqual([{ op: 'tell', agentId: agent.agentId, text: 'wrap up' }]);
    await page.getByRole('button', { name: 'Stop agent' }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).last().click(); // the confirm
    await expect.poll(() => bodies(bridge, 'stop-agent')).toEqual([{ op: 'stop-agent', agentId: agent.agentId }]);
    // what the stop writes (P2, u8d-p2-bg-r1): the bridge's stop event, the plugin's note, then the engine's `killed`
    // notification; the row's last word is "stopped", whichever of the bridge's event and the row is read first (N9)
    bridge.agentStopped(agent.agentId, { status: 'killed' });
    const note = pluginStopNoteRecord(c.sid, c.repo.root, last, { agentId: agent.agentId, at: '2026-10-28T10:02:00.000Z' });
    const killed = queuedNotificationRecords(c.sid, c.repo.root, note.uuid as string, {
      taskIds: [agent.agentId], toolUseId: `toolu_${agent.agentId}`, outputFile: `/tmp/claude/tasks/${agent.agentId}.output`, status: 'killed', summary: `Agent "${agent.description}" was stopped by Claude`, at: '2026-10-28T10:02:00.200Z',
    });
    await c.store.appendLines(c.transcript, [note, ...killed].map((row) => JSON.stringify(row)));
    await expect(agents.getByRole('button', { name: /^(Stop agent|stopping…)$/ }), 'the agent ended: no stop is offered').toHaveCount(0, { timeout: 15_000 });
    await agents.getByRole('button', { name: '‹ Agents', exact: true }).click();
    const done = agents.locator('section[data-section="done"]');
    await expect(done, 'the rows say how it ended').toHaveAttribute('aria-label', 'Done 1 · 1 stopped', { timeout: 15_000 });
    await expect(running, 'nothing runs').toHaveCount(0);
    const unfold = done.getByRole('heading').getByRole('button');
    if ((await unfold.getAttribute('aria-expanded')) !== 'true') await unfold.click(); // Done is folded at first
    await expect(done.locator(`[data-agent-row="${agent.agentId}"]`)).toContainText('stopped');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the reply streams as it is written, then its row replaces it', async () => {
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c);
    const step = { turnId: 'turn-s', agentId: null, step: 0 };
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-s' });
    bridge.emit({ type: 'step', phase: 'start', ...step });
    bridge.emit({ type: 'chunk', ...step, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'Once upon' } });
    bridge.emit({ type: 'chunk', ...step, chunkIndex: 1, chunk: { kind: 'text', index: 0, text: ' a time' } });
    await expect(main(page).getByText('Once upon a time', { exact: true })).toBeVisible({ timeout: 10_000 });

    const row = randomUUID();
    bridge.emit({ type: 'block-row', ...step, uuid: row, index: 0 });
    await c.store.appendLines(c.transcript, [JSON.stringify(assistantRecord(c.sid, c.repo.root, row, randomUUID(), 'Once upon a time, the end.', '2026-10-28T10:01:00.000Z'))]);
    await expect(main(page).locator('[data-transcript-scroller]').getByText('Once upon a time, the end.')).toBeVisible({ timeout: 10_000 });
    await expect(main(page).getByText('Once upon a time', { exact: true }), 'the streamed text left with its row').toHaveCount(0);
    bridge.emit({ type: 'step', phase: 'end', ...step });
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-s' });
    expect(c.maws.consoleErrors()).toEqual([]);
    // the Task Board's B7: the app's page with a session open and its reply drawn as markdown; main's filter cancelled
    // none of its requests as coming from a frame it could not read (main.log holds every line main logged)
    expect(readFileSync(join(c.maws.userData, 'logs', 'main.log'), 'utf8')).not.toContain('[frame-policies] cancelled');
  });

  // The M8 sitting: an interrupt's partial reply stays, settled (no longer streaming). The M10 sitting: the session kept
  // none of it, so it is marked cut off, never drawn as the turn's reply.
  test('a pane opened mid-reply shows what already streamed; the turn aborting with no step end leaves its text settled, none streaming, marked cut off', async () => {
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c, { open: false });
    const step = { turnId: 'turn-m', agentId: null, step: 0 };
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-m' });
    bridge.emit({ type: 'step', phase: 'start', ...step });
    bridge.emit({ type: 'chunk', ...step, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'Half a story' } });
    await open(c);
    await expect(main(page).getByText('Half a story', { exact: true })).toBeVisible({ timeout: 10_000 });
    bridge.emit({ type: 'chunk', ...step, chunkIndex: 1, chunk: { kind: 'text', index: 0, text: ' and more' } });
    await expect(main(page).getByText('Half a story and more', { exact: true })).toBeVisible({ timeout: 10_000 });
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-m', reason: 'aborted' }); // no step end, no block-row
    await expect(main(page).locator('.transcript-prose-live')).toHaveCount(0, { timeout: 10_000 });
    const cut = main(page).locator('[data-cut]');
    await expect(cut.getByText('Half a story and more', { exact: true })).toBeVisible();
    await expect(cut.getByText('Cut off · not kept by the session')).toBeVisible(); // the word cut (T65)
    await expect(main(page).locator('.transcript-answer').getByText('Half a story and more', { exact: true }), 'never drawn as the reply').toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The M10 sitting: a terminal session's engine runs an agent in the background, so the turn that started it ends at
  // once; the row of its Agent call stays in view while the agent works, then folds with the turn's other work.
  test('an agent started in the background: its row stays in view under the ended turn while it works, then folds', async () => {
    const agent = { agentId: 'a1e2e000000000002', description: 'Sleep a while', prompt: 'Run sleep 200.', at: '2026-10-28T10:00:03.000Z' };
    let last = '';
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      const turn = backgroundAgentRecords(sid, cwd, ask, agent);
      last = (turn.at(-1)!.uuid as string);
      return [userRecord(sid, cwd, ask, after, 'Spawn an agent.', '2026-10-28T10:00:03.000Z'), ...turn, ...turnEndRecords(sid, cwd, last, '2026-10-28T10:00:04.000Z')];
    });
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, agent);
    const { page } = c;
    await drive(c);
    const row = main(page).locator('.transcript-subagent', { hasText: 'Sleep a while' });
    await expect(main(page).locator('[data-transcript-scroller]').getByText('It is working in the background.')).toBeVisible({ timeout: 15_000 });
    await expect(row, 'the turn ended while its agent works: the call stays in view').toBeVisible();
    // the word cut (T86): a working agent's line is the running ring, named Working, and the description its parent gave
    await expect(row.getByRole('img', { name: 'Working', exact: true })).toBeVisible();
    await expect(row.locator('.transcript-subagent-sentence')).toHaveText('Sleep a while');
    await c.store.appendLines(c.transcript, [JSON.stringify(taskNotificationRecord(c.sid, c.repo.root, last, { taskId: agent.agentId, toolUseId: `toolu_${agent.agentId}`, status: 'completed', summary: 'Slept.', at: '2026-10-28T10:00:09.000Z' }))]);
    await expect(row, 'the agent ended: its row folds with the turn').toHaveCount(0, { timeout: 10_000 });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // UX wave U8b (A2; M5 decision 5, M8) and U8d (M4 decision 1; acceptance 2, 3 and 4): the card column of a terminal
  // session this Mac drives. Main derives its shells and its agents from its transcript, its sidecars and its bridge, and
  // its watch carries them, so a running shell gives the Background card and a running agent the Agents card,
  // with the nested agent under its parent's "+1". What ends keeps its row and its place while the card's work goes on;
  // the last of a kind folds its card to a count, and the cards keep their order throughout.
  test('the card column of a terminal session this Mac drives: the Agents and Background cards while its agent and its shell run, a nested agent under its parent’s +1; one that ends keeps its row, each card folds to its count with the last of its kind, and none changes places', async () => {
    test.setTimeout(120_000);
    const agent = { agentId: 'a1e2e000000000003', description: 'Index the notes', prompt: 'Index notes.md.', at: '2026-10-28T10:00:04.000Z' };
    const nested = { agentId: 'a1e2e000000000006', description: 'Index the headings', prompt: 'Index the headings of notes.md.', at: '2026-10-28T10:00:06.000Z' };
    const job = { taskId: 'bwatch03', command: 'sleep 600', description: 'Watch the build', at: '2026-10-28T10:00:03.000Z' };
    let last = '';
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      const shell = backgroundBashRecords(sid, cwd, ask, job);
      const turn = backgroundAgentRecords(sid, cwd, shell.at(-1)!.uuid as string, agent);
      const end = turnEndRecords(sid, cwd, turn.at(-1)!.uuid as string, '2026-10-28T10:00:05.000Z');
      last = end.at(-1)!.uuid as string;
      return [userRecord(sid, cwd, ask, after, 'Watch the build and index the notes.', '2026-10-28T10:00:03.000Z'), ...shell, ...turn, ...end];
    });
    const parentFile = await backgroundAgentSidecars(c.store, c.sid, c.repo.root, agent);
    const { page } = c;
    const { bridge } = await drive(c);
    const row = main(page).locator('.transcript-subagent', { hasText: agent.description });
    await expect(row, 'the transcript: the agent works under the ended turn').toBeVisible({ timeout: 15_000 });

    await showSessionCards(page);
    const subagents = sessionCard(page, 'Agents');
    const background = sessionCard(page, 'Background');
    const parentRow = subagents.locator(`[data-agent-row="${agent.agentId}"]`);
    await expect(parentRow, 'the agent, as the session’s watch carries its status').toContainText(agent.description, { timeout: 15_000 });
    await expect(subagents.getByRole('button', { name: 'Agents 1 running', exact: true })).toBeVisible();
    await expect(background.locator(`[data-background-row="${job.taskId}"]`), 'the shell, as the session’s watch carries it').toContainText(job.description, { timeout: 15_000 });
    await expect(background.getByRole('button', { name: 'Background 1 running', exact: true })).toBeVisible();
    // where the cards stand, by their tops: what someone reads is where they left it
    const order = async () => {
      const tops = await Promise.all((['Now', 'Agents', 'Background', 'Environment'] as const).map(async (name) => ({ name, top: (await sessionCard(page, name).boundingBox())?.y ?? Infinity })));
      return tops.sort((a, b) => a.top - b.top).map(({ name }) => name);
    };
    expect(await order(), 'what runs, right under what it does').toEqual(['Now', 'Agents', 'Background', 'Environment']);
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

    // the agent dispatches its own in the background: its sidecars, its call in the agent's own file, the bridge's spawn
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, nested, agent.agentId);
    const nestedCall = nestedAgentRecords(c.sid, c.repo.root, agent.agentId, parentFile.last, nested);
    await c.store.appendLines(parentFile.transcript, nestedCall.map((r) => JSON.stringify(r)));
    bridge.agentSpawned({ agentId: nested.agentId, toolUseId: `toolu_${nested.agentId}`, parentAgentId: agent.agentId, description: nested.description });
    await expect(subagents.getByRole('button', { name: 'Agents 2 running', exact: true }), 'every running agent, the nested one too').toBeVisible({ timeout: 15_000 });
    await expect(subagents.locator('[data-agent-row]'), 'first-level agents only').toHaveCount(1);
    const under = parentRow.locator('[data-part="under"]');
    await expect(parentRow.locator('[data-part="under-count"]')).toHaveText('+1');
    await under.click();
    const nestedRow = subagents.locator(`[data-agent-row="${nested.agentId}"]`);
    await expect(nestedRow, 'the nested agent beneath its parent').toHaveAttribute('data-level', '1');
    await expect(nestedRow).toHaveAttribute('data-state', 'running');

    // the nested agent ends (its notification in its parent's file), then the agent (in the main transcript). The bridge
    // still holds the nested agent running, so only the parent's file, read by its follower, can end it here; the bridge's
    // stop comes after (P2 recorded either order).
    await c.store.appendLines(parentFile.transcript, [JSON.stringify(agentNotificationRecord(c.sid, c.repo.root, agent.agentId, nestedCall.at(-1)!.uuid as string, {
      taskIds: [nested.agentId], toolUseId: `toolu_${nested.agentId}`, outputFile: `/tmp/claude/tasks/${nested.agentId}.output`, status: 'completed', summary: `Agent "${nested.description}" finished`, at: '2026-10-28T10:00:08.000Z',
    }))]);
    await expect(subagents.getByRole('button', { name: 'Agents 1 running · 1 done', exact: true }), 'the nested agent ended, from its parent’s file alone').toBeVisible({ timeout: 15_000 });
    await expect(nestedRow, 'its row stays where it is, its mark changed').toHaveAttribute('data-state', 'done');
    await expect(parentRow).toHaveAttribute('data-state', 'running');
    await under.click();
    await expect(nestedRow, 'the branch closes').toHaveCount(0);
    await expect(parentRow.locator('[data-part="under-count"]'), 'and counts nothing, since nothing runs under it').toHaveCount(0);
    await page.mouse.move(700, 20); // out of the card, which keeps still under the pointer
    bridge.agentStopped(nested.agentId);
    const agentEnd = taskNotificationRecord(c.sid, c.repo.root, last, { taskId: agent.agentId, toolUseId: `toolu_${agent.agentId}`, status: 'completed', summary: 'Indexed.', at: '2026-10-28T10:00:09.000Z' });
    await c.store.appendLines(c.transcript, [JSON.stringify(agentEnd)]);
    await expect(subagents.getByRole('button', { name: 'Agents 2 done', exact: true }), 'its last running agent ended: the card folds to its count').toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
    await expect(subagents.locator('[data-agent-row]')).toHaveCount(0);
    expect(await order(), 'and no card has changed places').toEqual(['Now', 'Agents', 'Background', 'Environment']);
    await expect(background.getByRole('button', { name: 'Background 1 running', exact: true }), 'the shell still runs').toBeVisible();

    await c.store.appendLines(c.transcript, [JSON.stringify(taskNotificationRecord(c.sid, c.repo.root, agentEnd.uuid as string, { taskId: job.taskId, status: 'completed', summary: 'Background command "Watch the build" completed (exit code 0)', at: '2026-10-28T10:00:10.000Z' }))]);
    await expect(background.getByRole('button', { name: 'Background 1 finished', exact: true }), 'its last running task ended: the card folds to its count').toHaveAttribute('aria-expanded', 'false', { timeout: 10_000 });
    await expect(background.locator('[data-background-row]')).toHaveCount(0);
    expect(await order(), 'and no card has changed places').toEqual(['Now', 'Agents', 'Background', 'Environment']);
    await expect(place.locator('[data-running-markers]'), 'nothing runs: no marker').toHaveCount(0);
    expect((await place.boundingBox())!.height, 'and the row under the composer kept its height').toBe(placeHeight);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // UX wave U8b (A7, M6; X-168) and U8d (M4 decision 1; acceptance 8): a terminal session's engine runs an agent in the
  // background, so its turn ends while the agent works, and the transcript never says the agent ended when the terminal
  // closes (P3: nothing that names it reaches the main transcript). The terminal going (its registry record and its bridge
  // gone) ends the agents it left running: their row folds with the turn, the Agents card folds to its count, and the panel's Done
  // reads "session ended" (the word cut, T164). A resume in a terminal ends the orphan with the engine's `stopped` block before any
  // prompt (P1, u8d-p1-one-r1), so the agent it then starts runs alone on the card, the orphan behind the count of those
  // done before; that terminal going ends it as well.
  test('X-168: an agent started in the background whose terminal goes: its row folds with the ended turn, the Agents card folds to its count and Done reads session ended; resumed in a terminal, the orphan reads stopped and the next agent runs alone on the card, then ends the same way once that terminal goes too', async () => {
    test.setTimeout(120_000);
    const first: BackgroundAgent = { agentId: 'a1e2e000000000004', description: 'Sort the notes', prompt: 'Sort notes.md.', at: '2026-10-28T10:00:03.000Z' };
    const second: BackgroundAgent = { agentId: 'a1e2e000000000005', description: 'Tidy the notes', prompt: 'Tidy notes.md.', at: '2026-10-28T10:01:03.000Z' };
    let last = '';
    const c = await begin((sid, cwd, after) => {
      const ask = randomUUID();
      const turn = backgroundAgentRecords(sid, cwd, ask, first);
      const end = turnEndRecords(sid, cwd, turn.at(-1)!.uuid as string, '2026-10-28T10:00:04.000Z');
      last = end.at(-1)!.uuid as string;
      return [userRecord(sid, cwd, ask, after, 'Sort them in the background.', '2026-10-28T10:00:03.000Z'), ...turn, ...end];
    });
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, first);
    const { page } = c;
    const holder = async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.holder.kind;
    const rowOf = (agent: BackgroundAgent) => main(page).locator('.transcript-subagent', { hasText: agent.description });
    const card = sessionCard(page, 'Agents');
    const onCard = (agent: BackgroundAgent) => card.locator(`[data-agent-row="${agent.agentId}"]`);
    // the panel's Done, unfolded, once its heading reads `heading`
    const doneReads = async (heading: string): Promise<Locator> => {
      await openSurface(page, 'Agents');
      const tool = surface(page, 'subagents');
      const done = tool.locator('section[data-section="done"]');
      await expect(done).toHaveAttribute('aria-label', heading, { timeout: 15_000 });
      await expect(tool.locator('section[data-section="running"]'), 'nothing under Running').toHaveCount(0);
      const unfold = done.getByRole('heading').getByRole('button');
      if ((await unfold.getAttribute('aria-expanded')) !== 'true') await unfold.click(); // Done is folded at first
      return done;
    };
    const terminal = await drive(c);
    // the word cut (T86): the running ring, named Working, and the description alone
    await expect(rowOf(first).locator('.transcript-subagent-sentence'), 'the turn ended while its agent works: the call stays in view').toHaveText(first.description, { timeout: 15_000 });
    await expect(rowOf(first).getByRole('img', { name: 'Working', exact: true })).toBeVisible();
    await showSessionCards(page);
    await expect(onCard(first), 'the agent on the Agents card').toContainText(first.description, { timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Agents 1 running', exact: true })).toBeVisible();

    await terminal.close();
    c.terminal = null;
    await expect.poll(holder, { timeout: 10_000 }).toBe('none');
    await expect(rowOf(first), 'its terminal went: the agent ended with it, and its row folds with the turn').toHaveCount(0, { timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Agents 1 done', exact: true }), 'nothing of the session runs: the Agents card folds to its count').toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
    await expect(card.locator('[data-agent-row]')).toHaveCount(0);
    await expect((await doneReads('Done 1')).locator(`[data-agent-row="${first.agentId}"]`)).toContainText('session ended');

    // resumed in a terminal: the engine ends the orphan first (one block, its output file, `stopped`: a queue record, a
    // dequeue and a user row), then the session starts another agent in the background and ends its turn
    await drive(c, { open: false });
    const orphan = queuedNotificationRecords(c.sid, c.repo.root, last, {
      taskIds: [first.agentId], outputFile: `/tmp/claude/tasks/${first.agentId}.output`, status: 'stopped', summary: `Background agent "${first.description}" didn't finish before the previous session ended`, at: '2026-10-28T10:01:01.000Z',
    }, { resume: true });
    await c.store.appendLines(c.transcript, orphan.map((r) => JSON.stringify(r)));
    const ask = randomUUID();
    const turn = backgroundAgentRecords(c.sid, c.repo.root, ask, second);
    await backgroundAgentSidecars(c.store, c.sid, c.repo.root, second);
    await c.store.appendLines(c.transcript, [userRecord(c.sid, c.repo.root, ask, orphan.at(-1)!.uuid as string, 'Now tidy them in the background.', '2026-10-28T10:01:03.000Z'), ...turn, ...turnEndRecords(c.sid, c.repo.root, turn.at(-1)!.uuid as string, '2026-10-28T10:01:04.000Z')].map((r) => JSON.stringify(r)));
    await expect(rowOf(second).locator('.transcript-subagent-sentence'), 'the resumed session’s agent works: its call stays in view').toHaveText(second.description, { timeout: 15_000 });
    await expect(rowOf(second).getByRole('img', { name: 'Working', exact: true })).toBeVisible();
    await expect(rowOf(first), 'the first stays ended').toHaveCount(0);
    await showSessionCards(page);
    await expect(onCard(second), 'the second agent on the card').toContainText(second.description, { timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Agents 1 running · 1 done', exact: true }), 'the orphan ended at the resume: the second agent runs alone').toBeVisible();
    await expect(onCard(first), 'the first, of before what was asked last, is behind the count').toHaveCount(0);
    await expect(card.getByRole('button', { name: '1 more done', exact: true })).toBeVisible();

    await c.terminal!.close();
    c.terminal = null;
    await expect.poll(holder, { timeout: 10_000 }).toBe('none');
    await expect(rowOf(second), 'that terminal went too: the second agent ended with it').toHaveCount(0, { timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Agents 2 done', exact: true }), 'the Agents card folds again').toHaveAttribute('aria-expanded', 'false', { timeout: 15_000 });
    const done = await doneReads('Done 2 · 1 stopped');
    await expect(done.locator(`[data-agent-row="${second.agentId}"]`)).toContainText('session ended');
    await expect(done.locator(`[data-agent-row="${first.agentId}"]`), 'the orphan keeps the word its resume gave it').toContainText('stopped');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // Ticket 701: the terminal's bridge goes (its socket gone, its child restarting) while the terminal's process runs.
  // Main reads that as the bridge alone going: the agent and the shell it drove are no longer known to run, so neither
  // card holds them and nothing reads "session ended" (the panel lists the agent under Earlier, with no status line; the
  // word cut, T158, T164, T167) until the bridge answers again and its watch says they run. The process then ending ends them.
  test('a bridge that goes while its terminal runs: the cards leave and nothing reads session ended, the agent under Earlier with no status line; the bridge back, both run again; the terminal going then ends them with the session', async () => {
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

  test('a permission the bridge raised: Needs attention and the pane within 1 s, the hover preview, the Overview card and the badge; allowed here, then answered in the terminal, then a late answer reading who won', async () => {
    test.setTimeout(120_000);
    const c = await begin();
    const { page, maws } = c;
    const { bridge } = await drive(c);
    await showView(page, 'Attention');
    await page.mouse.move(700, 20); // off the list, which holds still under the pointer
    const heading = listHeading(page, 'Needs attention');
    await expect(heading, 'nothing waits yet').toHaveAccessibleName('Needs attention, 0');
    const asking = waitingRow(page, await addressed(page, c.appId), 'Needs approval');

    bridge.raise({ request: 'toolu_allow', tool: 'Bash', input: { command: 'ls -la' } });
    await expect(end(page).locator('[data-request-card]').getByRole('button', { name: 'Allow once', exact: true }), 'at the transcript’s end within 1 s').toBeVisible({ timeout: 1_000 });
    await expect(editor(page), 'U1b: the composer stays beside it').toBeEditable();
    await expect(heading, 'under Needs attention within 1 s').toHaveAccessibleName('Needs attention, 1', { timeout: 1_000 });
    await expect(asking, 'its open item wins over the holder glyph (Q1)').toHaveCount(1);
    await expect(card(page), 'the terminal asks it too (Q3)').toContainText('Also asked in the terminal: the first answer wins');
    await expect.poll(() => badge(maws), 'the dock badge counts it (Q5)').toBe('1');

    // the hover preview and the Overview card show it as any session's
    const hover = page.locator('[data-hover-card]');
    await expect(async () => {
      await page.mouse.move(700, 20);
      await asking.hover();
      await expect(hover).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 10_000 });
    await expect(hover.getByRole('group', { name: /^Approval needed/ })).toBeVisible();
    await page.mouse.move(700, 20);
    await maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
    const overview = main(page).getByRole('dialog', { name: 'Overview' });
    await expect(overview.locator(`[data-card="${await addressed(page, c.appId)}"]`).getByRole('button', { name: 'Allow once', exact: true }), 'the card answers it through the port').toBeVisible({ timeout: 10_000 });
    await overview.getByRole('button', { name: 'Close Overview' }).click();
    await expect(overview).toHaveCount(0);

    // allowed in MAWS: the fake takes Interfaces §D's body. U1a §B: the request stops waiting when the bridge takes the
    // answer (its 200), before its `settled`: the card, its place under Needs attention and the badge go then, and the settle changes nothing
    await card(page).getByRole('button', { name: 'Allow once', exact: true }).click();
    await expect.poll(() => decided(bridge)).toEqual([{ request: 'toolu_allow', behavior: 'allow', ...AS_MAWS }]);
    await expect(card(page), 'gone at the 200, before the settle').toHaveCount(0, { timeout: 1_000 });
    await expect(heading).toHaveAccessibleName('Needs attention, 0', { timeout: 1_000 });
    await expect.poll(() => badge(maws)).toBe('');
    bridge.settle('toolu_allow', 'web', 'allow');
    await page.waitForTimeout(300);
    await expect(card(page), 'the settle changes nothing').toHaveCount(0);
    await expect(heading).toHaveAccessibleName('Needs attention, 0');
    expect(await badge(maws)).toBe('');

    // answered in the terminal first, the only request at the end (UX wave U1b, acceptance 12; decision 20): the card goes
    // and its receipt stands where it stood, "<summary> · <the settlement's words>", a status line with no control that
    // nothing counts as waiting (nothing under Needs attention, no badge), held by the store past the card; then it goes, and the end with it
    bridge.raise({ request: 'toolu_term', tool: 'Bash', input: { command: 'git status' } });
    await expect(end(page).locator('[data-request-card]').getByRole('button', { name: 'Allow once', exact: true })).toBeVisible({ timeout: 1_000 });
    // how long the receipt stands, read by the page itself (its own clock, from its drawing to its going): a lower bound
    // only, and a staging limit as much as a measure: the store's timer starts at its write, a little before the DOM shows
    // the line, so the drawn span can fall short of SETTLED_MS by that delay; 2.5 s leaves it room
    await page.evaluate(() => {
      const seen: { shown: number | null; gone: number | null } = { shown: null, gone: null };
      (window as unknown as { __u1bSettling: typeof seen }).__u1bSettling = seen;
      const look = () => {
        const held = document.querySelector('[data-settling]') !== null;
        if (held && seen.shown === null) seen.shown = performance.now();
        if (!held && seen.shown !== null && seen.gone === null) seen.gone = performance.now();
      };
      new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
    });
    bridge.settle('toolu_term', 'terminal', 'allow');
    const receipt = end(page).locator('[data-settling]');
    await expect(receipt).toHaveText('Bash: git status · Answered in the terminal: Allowed', { timeout: 2_000 });
    await expect(receipt).toHaveRole('status');
    await expect(card(page), 'the card went with its request').toHaveCount(0);
    await expect(end(page).getByRole('button'), 'the receipt has no control').toHaveCount(0);
    await expect(heading, 'nothing counts it as waiting').toHaveAccessibleName('Needs attention, 0');
    await expect.poll(() => badge(maws)).toBe('');
    await expect(receipt, 'still held').toHaveCount(1);
    await expect(end(page), 'the receipt goes after SETTLED_MS, and the end row with it').toHaveCount(0, { timeout: 8_000 });
    await expect(main(page).locator(END_ROW)).toHaveCount(0);
    const stood = await page.evaluate(() => {
      const seen = (window as unknown as { __u1bSettling: { shown: number | null; gone: number | null } }).__u1bSettling;
      return seen.shown === null || seen.gone === null ? null : seen.gone - seen.shown;
    });
    expect(stood, 'the receipt was drawn and went').not.toBeNull();
    // SETTLED_MS is 3 s (lane-a/race.ts), its timer started when the follower wrote the receipt, a frame or so before it
    // was drawn: it stood near three seconds, never a blink
    expect(stood!, 'the receipt stood for its three seconds').toBeGreaterThanOrEqual(2_500);

    // an answer the bridge refuses because another won reads as that settlement, never an error
    bridge.raise({ request: 'toolu_late', tool: 'Bash', input: { command: 'rm notes.md' } });
    bridge.answer('decision:toolu_late', () => ({ status: 409, body: { error: 'already settled', settled: { request: 'toolu_late', winner: 'terminal', outcome: 'deny', by: 'terminal' } } }));
    await card(page).getByRole('button', { name: 'Allow once', exact: true }).click();
    await expect(card(page).getByRole('status')).toHaveText('Answered in the terminal: Denied', { timeout: 5_000 });
    await expect(card(page).getByRole('alert')).toHaveCount(0);
    expect(decided(bridge).map((d) => d.request), 'the refused one taken by no one').toEqual(['toolu_allow']);
    bridge.settle('toolu_late', 'terminal', 'deny');
    await expect(card(page)).toHaveCount(0, { timeout: 5_000 });
    expect(maws.consoleErrors()).toEqual([]);
  });

  test('a permission card’s options: a scoped allow sends the one suggestion with its destination, two suggestions offer no scope, deny-and-interrupt and an edited input are never sent, a background request past its window is the terminal’s', async () => {
    test.setTimeout(120_000);
    const c = await begin();
    const { page } = c;
    const { bridge } = await drive(c);
    const one = { type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test' }], behavior: 'allow', destination: 'localSettings' };

    // U1a §D: a localSettings suggestion puts "Always allow in <project>" third, and the session scope in the menu on Allow once.
    // U1b: each prompt here is a card at the transcript's end (the session's file holds none of these calls)
    await expect(end(page)).toHaveCount(0);
    bridge.raise({ request: 'toolu_scoped', tool: 'Bash', input: { command: 'npm test' }, suggestions: [one] });
    await expect(end(page).locator('[data-request-card]').getByRole('button', { name: /^Always allow in / })).toBeVisible({ timeout: 5_000 });
    await card(page).getByRole('button', { name: 'More allow options' }).click();
    await page.getByRole('menuitem', { name: 'Allow for this session' }).click();
    await expect.poll(() => decided(bridge)).toEqual([{ request: 'toolu_scoped', behavior: 'allow', updatedPermissions: [{ ...one, destination: 'session' }], ...AS_MAWS }]);
    await settledHere(page, bridge, 'toolu_scoped');

    // two suggestions: no scope; deny-and-interrupt closed with its reason; an edited input refused before the bridge
    bridge.raise({ request: 'toolu_two', tool: 'Bash', input: { command: 'npm test' }, suggestions: [one, { ...one, destination: 'session' }] });
    const offers2 = "A scoped allow takes the request's one suggestion; this request offers 2";
    const always = card(page).getByRole('button', { name: /^Always allow in / });
    await expect(always).toBeDisabled({ timeout: 5_000 });
    await expect(always).toHaveAccessibleDescription(offers2); // board ticket 815: greyed, its reason its tip
    await card(page).getByRole('button', { name: 'More allow options' }).click();
    const session = page.getByRole('menuitem', { name: 'Allow for this session' });
    await expect(session).toHaveAttribute('aria-disabled', 'true');
    await expect(session).toHaveAccessibleDescription(offers2); // the refused entry's row note
    await page.keyboard.press('Escape');
    await card(page).getByRole('button', { name: 'More deny options' }).click();
    const stop = page.getByRole('menuitem', { name: 'Deny and stop the turn' });
    await expect(stop).toHaveAttribute('aria-disabled', 'true');
    await expect(stop).toHaveAccessibleDescription('Deny-and-interrupt is answered in the terminal');
    await page.keyboard.press('Escape');
    const edited = value(await invoke(page, 'laneA.answer', { appSessionId: c.appId, request: 'toolu_two', answer: { kind: 'permission', decision: 'allow', scope: 'once', updatedInput: { command: 'npm test -- --watch' } } }));
    expect(edited, 'no MAWS control edits an input; the port refuses one').toEqual({ outcome: 'refused', code: 'unsupported', message: 'an edited input is answered in the terminal' });
    await card(page).getByRole('button', { name: 'Deny', exact: true }).click();
    await expect.poll(() => decided(bridge).slice(1)).toEqual([{ request: 'toolu_two', behavior: 'deny', ...AS_MAWS }]);
    await settledHere(page, bridge, 'toolu_two', 'deny');

    // a background subagent's request: answerable in its window, the terminal's once it closes
    bridge.raise({ request: 'toolu_bg', tool: 'Bash', input: { command: 'make' }, agentId: 'a1e2e000000000002', deadline: Date.now() + 4_000 });
    const allow = card(page).getByRole('button', { name: 'Allow once', exact: true });
    await expect(allow).toBeEnabled({ timeout: 1_000 });
    await expect(card(page).getByText('Answer this in the terminal').filter({ visible: true })).toBeVisible({ timeout: 8_000 }); // the buttons' descriptions say it too
    for (const name of ['Deny', 'Allow for this session', 'Allow once']) {
      const button = card(page).getByRole('button', { name, exact: true });
      await expect(button).toBeDisabled();
      await expect(button).toHaveAccessibleDescription('Answer this in the terminal');
    }
    expect(decided(bridge)).toHaveLength(2);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // UX wave U1b: the first question's call is in the session's file, so its form stands in that call's row and its
  // answer reads there after; the others name no call the file holds and are cards at the transcript's end.
  test('questions and plans: answers, a native question skipped as a decline, an async one answered and never skipped; a plan implemented, kept with feedback and without, its clear and implement closed', async () => {
    test.setTimeout(150_000);
    const asked = (question: string, labels: string[]) => ({ questions: [{ question, header: question.slice(0, 8), options: labels.map((label) => ({ label })), multiSelect: false }] });
    const c = await begin((sid, cwd, after) => {
      const rows = fileRows(sid, cwd, after, '2026-10-28T10:00:03.000Z');
      return [rows.prompt('Ask me which colour to use.'), rows.call('toolu_q1', 'AskUserQuestion', asked('Which colour?', ['Red', 'Blue']))];
    });
    const { page } = c;
    const { bridge } = await drive(c);
    const pick = async (question: string, label: string) => card(page).getByRole('radiogroup', { name: question }).getByRole('radio', { name: label }).click();
    let n = 0;
    const lastDecision = () => decided(bridge).slice(n);

    bridge.raise({ request: 'toolu_q1', tool: 'AskUserQuestion', input: asked('Which colour?', ['Red', 'Blue']) });
    const q1 = questionRow(page, 'toolu_q1');
    await expect(q1.locator('[data-request-card]'), 'the form in its call’s row').toBeVisible({ timeout: 5_000 });
    await expect(end(page), 'and nothing at the end').toHaveCount(0);
    await pick('Which colour?', 'Red');
    await card(page).getByRole('button', { name: 'Submit', exact: true }).click();
    await expect.poll(lastDecision).toEqual([{ request: 'toolu_q1', behavior: 'allow', updatedInput: { answers: { 'Which colour?': 'Red' } }, ...AS_MAWS }]);
    await settledHere(page, bridge, 'toolu_q1');
    await expect.poll(() => receiptLines(q1), { message: 'the row reads the answer this window gave' }).toEqual(['Which co→Red']);
    n = 1;

    // every question skipped on a native question: the request declined
    bridge.raise({ request: 'toolu_q2', tool: 'AskUserQuestion', input: asked('Which size?', ['Small', 'Large']) });
    await expect(end(page).locator('[data-request-card]'), 'no row holds its call: a card at the end').toBeVisible({ timeout: 5_000 });
    await card(page).getByRole('button', { name: 'Skip', exact: true }).click();
    await expect.poll(lastDecision).toEqual([{ request: 'toolu_q2', behavior: 'deny', ...AS_MAWS }]);
    await settledHere(page, bridge, 'toolu_q2', 'deny');
    n = 2;

    // an async question (the ask mod's): its Skip closed, its answer sent
    bridge.raise({ request: 'toolu_q3', tool: 'mcp__plugin_sminos_ask__ask', async: true, input: asked('Ship it?', ['Yes', 'Not yet']) });
    const skip = card(page).getByRole('button', { name: 'Skip', exact: true });
    await expect(skip).toBeDisabled({ timeout: 5_000 });
    await expect(skip).toHaveAccessibleDescription('An async question needs an answer'); // board ticket 815: greyed, its reason its tip
    await pick('Ship it?', 'Yes');
    await card(page).getByRole('button', { name: 'Submit', exact: true }).click();
    await expect.poll(lastDecision).toEqual([{ request: 'toolu_q3', behavior: 'allow', updatedInput: { answers: { 'Ship it?': 'Yes' } }, ...AS_MAWS }]);
    await settledHere(page, bridge, 'toolu_q3');
    n = 3;

    // a plan: clear and implement closed with its reason; Implement allows
    const plan = { plan: '1. Write the tests.\n2. Ship.' };
    bridge.raise({ request: 'toolu_p1', tool: 'ExitPlanMode', input: plan });
    const clear = card(page).getByRole('button', { name: 'Clear context and implement' });
    await expect(clear).toBeDisabled({ timeout: 5_000 });
    await expect(clear).toHaveAccessibleDescription('/clear runs in the terminal'); // board ticket 815: greyed, its reason its tip
    await card(page).getByRole('button', { name: 'Implement', exact: true }).click();
    await expect.poll(lastDecision).toEqual([{ request: 'toolu_p1', behavior: 'allow', ...AS_MAWS }]);
    await settledHere(page, bridge, 'toolu_p1');
    n = 4;

    // keep planning, with feedback (its message) and without (no message key)
    for (const [request, feedback] of [['toolu_p2', 'Smaller steps, please.'], ['toolu_p3', '']] as const) {
      bridge.raise({ request, tool: 'ExitPlanMode', input: plan });
      await card(page).getByRole('button', { name: 'Keep planning' }).click();
      if (feedback !== '') await card(page).getByRole('textbox', { name: 'What should change in the plan' }).fill(feedback);
      await card(page).getByRole('button', { name: 'Send feedback' }).click();
      await expect.poll(lastDecision).toEqual([{ request, behavior: 'deny', ...(feedback !== '' && { message: feedback }), ...AS_MAWS }]);
      await settledHere(page, bridge, request, 'deny');
      n += 1;
    }
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // U1a (A5, A18; §G): a terminal session's asynchronous question does not stop the agent, so its row reads "Question
  // waiting" in the calm tone, and Esc ends nothing. Its form's Dismiss sends the bridge's dismissal where the bridge
  // declares `decide.dismiss` (sminos 1.47.0), and is closed with its reason where it does not (the plugin as installed).
  for (const declared of [false, true]) {
    test(`an asynchronous question reads "Question waiting"; its Dismiss ${declared ? 'sends the bridge’s dismissal and the card leaves at the 200' : 'is closed: dismiss it in the terminal'}`, async () => {
      test.setTimeout(120_000);
      const c = await begin();
      const { page } = c;
      const controls = { ...FULL_CAPABILITIES.controls, ...(declared && { 'decide.dismiss': { available: true } }) };
      const { bridge } = await drive(c, { bridge: { capabilities: { ...FULL_CAPABILITIES, controls } } });
      bridge.raise({ request: 'toolu_async', tool: 'mcp__plugin_sminos_ask__ask', async: true, input: { questions: [{ question: 'Ship it today?', header: 'Ship it', options: [{ label: 'Yes' }, { label: 'Not yet' }], multiSelect: false }] } });
      const dismiss = card(page).getByRole('button', { name: 'Dismiss', exact: true }); // the form's own: every question card has one
      await expect(dismiss).toBeVisible({ timeout: 5_000 });
      const row = await sidebarRow(page, { appSessionId: c.appId });
      await expect(row.getByRole('img', { name: 'Question waiting' }), 'the calm tone on its row').toBeVisible();
      await showView(page, 'Attention');
      await expect(waitingRow(page, await addressed(page, c.appId), 'Question waiting'), 'under Needs attention').toHaveCount(1);

      // Esc on the form sends nothing (O-22). UX wave U1b: the keyboard on the transcript row that holds it, which owns
      // the card's keys (the session's file holds no call for it, so it is the end row)
      await expect(end(page).locator('[data-request-card]')).toBeVisible();
      await rowOf(card(page)).focus();
      await expect(rowOf(card(page))).toBeFocused();
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);
      expect(decided(bridge), 'Esc sends nothing').toEqual([]);

      if (!declared) {
        await expect(dismiss).toBeDisabled();
        await expect(dismiss).toHaveAccessibleDescription('Dismiss it in the terminal'); // board ticket 815: greyed, its reason its tip
      } else {
        await expect(dismiss).toBeEnabled();
        await dismiss.click();
        await expect.poll(() => decided(bridge)).toEqual([{ request: 'toolu_async', behavior: 'dismiss', ...AS_MAWS }]);
        await expect(card(page), 'the card leaves at the 200, before any settle').toHaveCount(0, { timeout: 2_000 });
        await expect(row.getByRole('img', { name: 'Question waiting' }), 'the row no longer counts the question').toHaveCount(0);
      }
      expect(c.maws.consoleErrors()).toEqual([]);
    });
  }

  // UX wave U1b (acceptance 4, 5 and 8; Interfaces §D "A waiting row", "A question's receipt", §G "The receipt"; decisions
  // 8 and 10; the owner's "Form header", "Two lines"; ruling A2). Four asynchronous questions the agent asked in its file,
  // each raised by the bridge in turn: its form stands in its call's row, the composer free beside it; then the row reads
  // what is known, by the first source that has it: answered here ("header→answer" at once), answered in the terminal
  // (the settlement's words until the delivery), dismissed here or in the terminal ("Dismissed"). The deliveries are
  // written in both shapes the file holds (the plugin's prompt carrying an answer and a dismissal; a hook's context on a
  // tool result, one each), and the rows read them; after a reload the rows read the same from the file alone (this
  // window's own receipts are gone with the reload: the answer given here would otherwise read "Answered in MAWS").
  test('an asynchronous question’s form stands in its call’s row under its two-line header, the composer free; answered here or in the terminal, or dismissed, its row says so at once, after the delivery and after a reload', async () => {
    test.setTimeout(180_000);
    const week = 'Which day should the printed week start on?';
    const cover = 'Which colour for the cover?';
    const door = 'Which finish for the shed door?';
    const ASKS = {
      notes: { call: 'toolu_u1b_notes', questions: [single(week, 'Week start', ['Monday', 'Sunday']), single(cover, 'Cover', ['Blue', 'Green'])] },
      door: { call: 'toolu_u1b_door', questions: [single(door, 'Door finish', ['Oil paint', 'Wood stain'])] },
      window: { call: 'toolu_u1b_window', questions: [single('Should the reopening dates go in the newsletter?', 'Release window', ['Yes', 'No'])] },
      rota: { call: 'toolu_u1b_rota', questions: [single('Who takes the first rota slot?', 'Rota', ['Ana', 'Ben'])] },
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
    const { page } = c;
    const controls = { ...FULL_CAPABILITIES.controls, 'decide.dismiss': { available: true } }; // sminos 1.47.0: Dismiss is sent
    const { bridge } = await drive(c, { bridge: { capabilities: { ...FULL_CAPABILITIES, controls } } });
    const raise = (ask: (typeof ASKS)[keyof typeof ASKS]) => bridge.raise({ request: ask.call, tool: ASK_TOOL, async: true, input: { questions: ask.questions, async: true } });
    const formIn = (call: string) => questionRow(page, call).locator('[data-request-card]');
    const pickIn = (form: Locator, question: string, label: string) => form.getByRole('radiogroup', { name: question }).getByRole('radio', { name: label }).click();
    for (const ask of Object.values(ASKS)) {
      await expect.poll(() => receiptLines(questionRow(page, ask.call)), { timeout: 15_000, message: `${ask.call}: its row before any request` }).toEqual(ask.questions.map((q) => `${q.header}→Not answered`));
    }

    // answered here: the form in its row, nothing at the end, the session reading "Question waiting", the composer free
    raise(ASKS.notes);
    const notes = formIn(ASKS.notes.call);
    await expect(notes, 'the form in its call’s row').toBeVisible({ timeout: 5_000 });
    await expect(notes).toHaveRole('group');
    await expect(notes).toHaveAccessibleName('Question waiting');
    await expect(end(page), 'nothing at the end').toHaveCount(0);
    await expect((await sidebarRow(page, { appSessionId: c.appId })).getByRole('img', { name: 'Question waiting' })).toBeVisible();
    await editor(page).click();
    await editor(page).pressSequentially('A note while it waits');
    await expect(editor(page), 'the composer takes text beside the form').toHaveText('A note while it waits');
    await clear(editor(page));

    // The owner's form header (2026-11-15, "Two lines"): above the step, two lines, each one line high: the kind line with
    // the count, and the terminal note; no heading, no "asks" line, no "from" for the session's own question; nothing in
    // the card above the form's body
    const header = await notes.evaluate((card) => {
      const step = card.querySelector('[data-question-step]');
      const head = card.querySelector('[data-form-header]');
      const lines = Array.from(head?.children ?? []).map((child) => {
        const box = child.getBoundingClientRect();
        const style = getComputedStyle(child);
        const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.5;
        return { text: child.textContent, top: Math.round(box.top), oneLine: box.height > 0 && box.height < 2 * line };
      });
      return { bodyFirst: card.firstElementChild === step, headerFirst: step !== null && step.firstElementChild === head, headings: card.querySelectorAll('h1, h2, h3, h4').length, lines };
    });
    expect(header.bodyFirst, 'nothing in the card above the form’s body').toBe(true);
    expect(header.headerFirst, 'the form opens on its header').toBe(true);
    expect(header.headings, 'no title line').toBe(0);
    expect(header.lines.map((l) => l.text), 'the kind line with the count, then the terminal note').toEqual(['?Question waiting· 2 questions', 'Also asked in the terminal: the first answer wins']);
    expect(new Set(header.lines.map((l) => l.top)).size, 'two lines').toBe(2);
    expect(header.lines.every((l) => l.oneLine), 'each one line high').toBe(true);

    await pickIn(notes, week, 'Monday');
    await notes.getByRole('button', { name: 'Next', exact: true }).click();
    await pickIn(notes, cover, 'Blue');
    await notes.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect.poll(() => decided(bridge)).toEqual([{ request: ASKS.notes.call, behavior: 'allow', updatedInput: { answers: { [week]: 'Monday', [cover]: 'Blue' } }, ...AS_MAWS }]);
    await expect(notes, 'the form goes at the bridge’s 200').toHaveCount(0, { timeout: 2_000 });
    await expect.poll(() => receiptLines(questionRow(page, ASKS.notes.call)), { message: 'the answer this window gave, at once' }).toEqual(['Week start→Monday', 'Cover→Blue']);
    bridge.settle(ASKS.notes.call, 'web', 'answered');

    // answered in the terminal: a Skip that would leave every question unanswered is closed with its reason; the row
    // reads the settlement's words, and the end draws none (the row says it)
    raise(ASKS.door);
    const doorForm = formIn(ASKS.door.call);
    const skip = doorForm.getByRole('button', { name: 'Skip', exact: true });
    await expect(skip).toBeDisabled({ timeout: 5_000 });
    await expect(skip).toHaveAccessibleDescription('An async question needs an answer'); // board ticket 815: greyed, its reason its tip
    bridge.settle(ASKS.door.call, 'terminal', 'answered');
    await expect(doorForm).toHaveCount(0, { timeout: 2_000 });
    await expect.poll(() => receiptLines(questionRow(page, ASKS.door.call))).toEqual(['Door finish→Answered in the terminal']);
    await expect(end(page), 'its receipt is the row’s, not the end’s').toHaveCount(0);

    // dismissed here: "Dismissed" at the press; the header whole beside it, on the real layout (ruling A2)
    raise(ASKS.window);
    const windowForm = formIn(ASKS.window.call);
    await windowForm.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect.poll(() => decided(bridge).slice(1)).toEqual([{ request: ASKS.window.call, behavior: 'dismiss', ...AS_MAWS }]);
    await expect(windowForm).toHaveCount(0, { timeout: 2_000 });
    const windowRow = questionRow(page, ASKS.window.call);
    await expect.poll(() => receiptLines(windowRow)).toEqual(['Release window→Dismissed']);
    const label = windowRow.locator('[data-question-label]');
    await expect(label).toHaveText('Release window');
    expect(await label.evaluate((element) => element.scrollWidth <= element.clientWidth), 'the header is not cut beside Dismissed').toBe(true);
    bridge.settle(ASKS.window.call, 'web', 'withdrawn', 'maws');

    // dismissed in the terminal
    raise(ASKS.rota);
    await expect(formIn(ASKS.rota.call)).toBeVisible({ timeout: 5_000 });
    bridge.settle(ASKS.rota.call, 'terminal', 'withdrawn', 'terminal');
    await expect(formIn(ASKS.rota.call)).toHaveCount(0, { timeout: 2_000 });
    await expect.poll(() => receiptLines(questionRow(page, ASKS.rota.call))).toEqual(['Rota→Dismissed']);
    expect(decided(bridge), 'the terminal’s answers sent nothing from here').toHaveLength(2);

    // the deliveries, in both shapes: the plugin's prompt (the session idle) carrying this window's answer and dismissal,
    // then, in the turn it opens, a hook's context on each of two results, the terminal's answer and its dismissal
    const bash = (id: string) => [rows.call(id, 'Bash', { command: 'ls notes', description: 'List the notes' }), rows.result(id, 'garden.md', { stdout: 'garden.md', stderr: '', interrupted: false, isImage: false })];
    await c.store.appendLines(
      c.transcript,
      [
        rows.pluginPrompt(`${delivery(ASKS.notes.call, answered({ [week]: 'Monday', [cover]: 'Blue' }))}\n\n${delivery(ASKS.window.call, DISMISSED)}`),
        ...bash('toolu_u1b_ls1'),
        rows.hookContext(delivery(ASKS.door.call, answered({ [door]: 'Oil paint' })), 'toolu_u1b_ls1'),
        ...bash('toolu_u1b_ls2'),
        rows.hookContext(delivery(ASKS.rota.call, DISMISSED), 'toolu_u1b_ls2'),
        rows.text('Noted: Monday, a blue cover, oil paint on the door.'),
        ...rows.turnEnd(),
      ].map((row) => JSON.stringify(row)),
    );
    const delivered = [
      [ASKS.notes.call, ['Week start→Monday', 'Cover→Blue']],
      [ASKS.door.call, ['Door finish→Oil paint']],
      [ASKS.window.call, ['Release window→Dismissed']],
      [ASKS.rota.call, ['Rota→Dismissed']],
    ] as const;
    for (const [call, lines] of delivered) await expect.poll(() => receiptLines(questionRow(page, call)), { timeout: 15_000, message: `${call}: its row after the delivery` }).toEqual(lines);
    await expect(main(page).getByText('The sminos plugin sent a message'), 'no bubble holds the engine’s framing').toHaveCount(0);
    await expect(main(page).getByText(/The human responded to your async AskUserQuestion/)).toHaveCount(0);

    // acceptance 5's fold (decision 9, with the ruling on D-7 (b)): the delivery's turn has other work (two commands and a
    // reply), so its "answered: …" lines (U3a's notice, still derived) fold with it: folded, none stands outside the fold,
    // and the questions' rows above still read their answers; opened, the lines are there
    const answerLines = main(page).locator('.transcript-row[data-kind="notice"]').filter({ hasText: /answered: / });
    const turnLine = main(page).locator('.transcript-row[data-kind="divider"] button.transcript-disclosure').filter({ hasText: FINISHED_TURN_LINE }).last();
    await expect(turnLine, 'the delivery’s turn reads its duration and its work (the word cut, T1): it has other work').toBeVisible({ timeout: 15_000 });
    if ((await turnLine.getAttribute('aria-expanded')) === 'true') await turnLine.click();
    await expect(turnLine).toHaveAttribute('aria-expanded', 'false');
    await expect(answerLines, 'folded, no answer line stands outside the fold').toHaveCount(0);
    for (const [call, lines] of delivered) expect(await receiptLines(questionRow(page, call)), `${call}: its row, the turn folded`).toEqual(lines);
    await turnLine.click();
    await expect(turnLine).toHaveAttribute('aria-expanded', 'true');
    await expect(answerLines, 'opened, the answer’s own lines are there').not.toHaveCount(0);

    // after a reload, the rows read the same from the file
    await page.reload();
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    await open(c);
    for (const [call, lines] of delivered) await expect.poll(() => receiptLines(questionRow(page, call)), { timeout: 15_000, message: `${call}: its row after the reload` }).toEqual(lines);
    expect(c.maws.consoleErrors()).toEqual([]);
  });
  // UX wave U1b, decision 8a (the architect's ruling of 2026-11-15): a question MAWS answers that was answered elsewhere
  // first. The bridge refuses the answer with 404 and names no settlement (no request pending under that id: its own
  // record of the request has gone ahead of its stream), so the driver says not pending with no winner and lane A's
  // controls inject no settlement; the card says "Answered elsewhere" (the word cut, N107) for its two seconds and closes, while the
  // bridge still lists the request. Through that gap the row draws no form and no control, and each line reads the
  // existing sentence, past the two seconds and through a remount, until the row carries its own answers. The column's
  // card still lists the item; its line goes to a request that is closed, so it says the request is gone and moves the
  // keyboard nowhere that answers (decision 19).
  test('a question answered elsewhere while its row waits: Answered elsewhere on each line, no form and no control, past two seconds and a remount; the column’s line says it is gone; then the row’s own answers', async () => {
    test.setTimeout(150_000);
    const week = 'Which day should the printed week start on?';
    const cover = 'Which colour for the cover?';
    const ask = { call: 'toolu_u1b_elsewhere', questions: [single(week, 'Week start', ['Monday', 'Sunday']), single(cover, 'Cover', ['Blue', 'Green'])] };
    let rows!: ReturnType<typeof fileRows>;
    const c = await begin((sid, cwd, after) => {
      rows = fileRows(sid, cwd, after, '2026-10-28T10:00:03.000Z');
      return [rows.prompt('Lay out the garden notes; ask me what you cannot decide.'), rows.call(ask.call, ASK_TOOL, { questions: ask.questions, async: true }), rows.result(ask.call, ASYNC_RESULT), rows.text('I will go on with the layout.'), ...rows.turnEnd()];
    });
    const { page } = c;
    const { bridge } = await drive(c);
    const row = questionRow(page, ask.call);
    const form = row.locator('[data-request-card]');
    const elsewhere = ['Week start→Answered elsewhere', 'Cover→Answered elsewhere']; // the word cut (N107)
    await expect.poll(() => receiptLines(row), { timeout: 15_000, message: 'its row before any request' }).toEqual(['Week start→Not answered', 'Cover→Not answered']);

    // the bridge takes no answer for it: 404, no settlement named
    bridge.answer(`decision:${ask.call}`, () => ({ status: 404, body: { error: `no request ${ask.call} is pending in this session` } }));
    bridge.raise({ request: ask.call, tool: ASK_TOOL, async: true, input: { questions: ask.questions, async: true } });
    await expect(form, 'the form in its call’s row').toBeVisible({ timeout: 5_000 });
    await form.getByRole('radiogroup', { name: week }).getByRole('radio', { name: 'Monday' }).click();
    await form.getByRole('button', { name: 'Next', exact: true }).click();
    await form.getByRole('radiogroup', { name: cover }).getByRole('radio', { name: 'Blue' }).click();
    await form.getByRole('button', { name: 'Submit', exact: true }).click();
    expect(decided(bridge), 'the bridge recorded no decision').toEqual([]);

    // past the card's two seconds: no form, no control, each line the sentence; the bridge still lists the request
    await expect.poll(() => receiptLines(row), { timeout: 15_000, message: 'each line says it was answered elsewhere' }).toEqual(elsewhere);
    await expect(form, 'no form').toHaveCount(0);
    await expect(row.getByRole('button'), 'no control').toHaveCount(0);
    await expect(row.getByRole('radio'), 'no option').toHaveCount(0);
    const listed = async () => value(await invoke(page, 'attention.list', undefined)).filter((i) => i.request.requestId === ask.call).map((i) => i.state);
    expect(await listed(), 'the premise: the item is still listed').not.toEqual([]);
    await expect(end(page), 'nothing at the end for it').toHaveCount(0);

    // the column's card still lists it; its line finds the request closed: gone, said once, the keyboard moved nowhere that answers
    const column = (await showSessionCards(page)).getByRole('region', { name: 'Waiting for you', exact: true });
    const line = column.locator(`[data-waiting-card-line="${await addressed(page, value(await invoke(page, 'attention.list', undefined)).find((i) => i.request.requestId === ask.call)!.id)}"]`);
    await expect(line).toBeVisible();
    await line.click();
    const toasts = page.locator('[data-toast-viewport]');
    await expect(toasts.getByText('That request is no longer waiting'), 'said once').toHaveCount(1);
    const held = await page.evaluate(() => {
      const element = document.activeElement;
      if (element === null || element === document.body) return 'nothing';
      if (element.closest('[data-request-card], .transcript-row') !== null) return 'a request or a row';
      return element.hasAttribute('data-waiting-card-line') ? 'the line' : 'elsewhere';
    });
    expect(held, 'the keyboard is on nothing that answers').not.toBe('a request or a row');
    expect(await receiptLines(row), 'and the row unchanged').toEqual(elsewhere);

    // remounted: the session's space shows another of its tabs, then the chat again; the row reads the same
    await menu(c.maws.app, 'diagnostics.open');
    await expect(row, 'the transcript left the page').toHaveCount(0);
    await showChat(page, c.appId);
    await expect.poll(() => receiptLines(row), { timeout: 15_000, message: 'after the remount' }).toEqual(elsewhere);
    await expect(form, 'still no form').toHaveCount(0);

    // the delivery of the answer that won: the row reads its own answers
    await c.store.appendLines(c.transcript, [rows.pluginPrompt(delivery(ask.call, answered({ [week]: 'Sunday', [cover]: 'Green' }))), rows.text('Noted: Sunday, a green cover.'), ...rows.turnEnd()].map((r) => JSON.stringify(r)));
    await expect.poll(() => receiptLines(row), { timeout: 15_000, message: 'the row’s own answers win' }).toEqual(['Week start→Sunday', 'Cover→Green']);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // UX wave U1b, acceptance 4's last sentence ("Stop ends the turn and leaves the question open"; probe 9b, the architect's
  // ruling of 2026-11-15): Stop posts the interrupt; the bridge ends the turn (`aborted`) and keeps the sminos
  // asynchronous question pending, and nobody writes a settlement. So the form stays in its call's row and answers. Staged
  // from the record (`stopRecord`): the file's rows to the running Bash call, the bridge's turn and its raise, its answer to
  // the interrupt, and the interrupt's rows and the turn's end as the engine and the bridge wrote them.
  async function stoppedWhileAsked(then: 'answer' | 'dismiss') {
    const record = stopRecord(then, REPO_ROOT);
    let rows!: ReturnType<typeof fileRows>;
    const c = await begin((sid, cwd, after) => {
      rows = fileRows(sid, cwd, after, '2026-10-28T10:00:03.000Z');
      return record.before.map((row) => rows.recorded(row));
    });
    const { page } = c;
    const controls = { ...FULL_CAPABILITIES.controls, 'decide.dismiss': { available: true } }; // sminos 1.47.0: Dismiss is sent
    const { bridge } = await drive(c, { bridge: { capabilities: { ...FULL_CAPABILITIES, controls } } });
    bridge.answer('interrupt', () => ({ status: 200, body: record.interrupted }));
    const row = questionRow(page, record.call);
    const form = row.locator('[data-request-card]');
    await expect.poll(() => receiptLines(row), { timeout: 15_000, message: 'its row before any request' }).toEqual([`${record.question.header}→Not answered`]);
    bridge.emit(record.turn);
    bridge.raise(record.raised);
    await expect(form, 'the form in its call’s row').toBeVisible({ timeout: 5_000 });
    const stop = main(page).getByRole('button', { name: 'Stop', exact: true });
    await expect(stop, 'the turn runs').toBeVisible({ timeout: 10_000 });

    await stop.click();
    await expect.poll(() => bodies(bridge, 'interrupt')).toEqual([{ op: 'interrupt' }]);
    await c.store.appendLines(c.transcript, record.afterStop.map((r) => JSON.stringify(rows.recorded(r))));
    bridge.emit(record.aborted);
    await expect(stop, 'the turn ended').toHaveCount(0, { timeout: 10_000 });

    // the question is still open: its form in its row, nothing at the end, the item listed, no decision posted
    await expect(form, 'the form stays in its row after Stop').toBeVisible();
    await expect(end(page), 'nothing at the end').toHaveCount(0);
    const listed = async () => value(await invoke(page, 'attention.list', undefined)).filter((i) => i.request.requestId === record.call).map((i) => i.state);
    expect(await listed(), 'the item still waits').toEqual(['pending']);
    expect(decided(bridge), 'nothing decided').toEqual([]);
    return { c, bridge, rows, record, row, form, listed };
  }

  test('Stop while a terminal session’s asynchronous question waits ends the turn and leaves the question open: its form stays in its row and answers, and the row reads the answer once delivered (probe 9b, stop then answer)', async () => {
    test.setTimeout(150_000);
    const { c, bridge, rows, record, row, form, listed } = await stoppedWhileAsked('answer');
    const { page } = c;
    const answer = record.answer!; // the record's answer, as its delivery quotes it (the staging test pins it)
    await form.getByRole('radiogroup', { name: record.question.question }).getByRole('radio', { name: answer }).click();
    await form.getByRole('button', { name: 'Submit', exact: true }).click();
    await expect.poll(() => decided(bridge)).toEqual([{ request: record.call, behavior: 'allow', updatedInput: { answers: { [record.question.question]: answer } }, ...AS_MAWS }]);
    expect(bridge.requestReads, 'read at its request URL first, still pending there').toContain(record.call);
    await expect(form).toHaveCount(0, { timeout: 2_000 });
    await expect.poll(() => receiptLines(row), { message: 'the answer this window gave, at once' }).toEqual([`${record.question.header}→${answer}`]);
    bridge.settle(record.call, record.settled.winner, record.settled.outcome, record.settled.by);
    await expect.poll(listed, { message: 'it leaves the list at its settlement' }).toEqual([]);

    // the delivery as recorded: the plugin's prompt opens a new turn on the idle session, and the reply
    await c.store.appendLines(c.transcript, record.afterAnswer.map((r) => JSON.stringify(rows.recorded(r))));
    await expect(main(page).getByText(/The answer reached me/).first(), 'the delivery’s turn is drawn').toBeVisible({ timeout: 15_000 });
    expect(await receiptLines(row), 'the row reads the answer after the delivery').toEqual([`${record.question.header}→${answer}`]);
    await expect(main(page).getByText('The sminos plugin sent a message'), 'no bubble holds the engine’s framing').toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('Stop while a terminal session’s asynchronous question waits, then Dismiss: the bridge settles it withdrawn by MAWS and nothing reaches the session; the row reads Dismissed from the settlement, after a reload too (probe 9b, stop then dismiss)', async () => {
    test.setTimeout(150_000);
    const { c, bridge, record, row, form, listed } = await stoppedWhileAsked('dismiss');
    const { page } = c;
    expect(record.settled, 'the record: withdrawn, by MAWS').toMatchObject({ winner: 'web', outcome: 'withdrawn', by: 'maws' });
    expect(record.afterAnswer, 'the record: no row reached the session').toEqual([]);
    // a premise of the staging: the stand-in bridge writes no row on a decision, so the file's length only says the scene
    // wrote none; what MAWS sends is read at the bridge (below)
    const linesBefore = readFileSync(c.transcript, 'utf8').trim().split('\n').length;
    const commandsAtDismiss = bridge.commands.length;
    await form.getByRole('button', { name: 'Dismiss', exact: true }).click();
    await expect.poll(() => decided(bridge)).toEqual([{ request: record.call, behavior: 'dismiss', ...AS_MAWS }]);
    await expect(form).toHaveCount(0, { timeout: 2_000 });
    bridge.settle(record.call, record.settled.winner, record.settled.outcome, record.settled.by);
    await expect.poll(listed, { message: 'it leaves the list at its settlement' }).toEqual([]);
    await expect.poll(() => receiptLines(row)).toEqual([`${record.question.header}→Dismissed`]);

    // this window's own dismissal goes with a reload; the bridge's snapshot still lists the settlement, and no row came
    await page.reload();
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    await open(c);
    await expect.poll(() => receiptLines(row), { timeout: 15_000, message: 'from the settlement alone' }).toEqual([`${record.question.header}→Dismissed`]);
    expect(readFileSync(c.transcript, 'utf8').trim().split('\n').length, 'the staging wrote no row').toBe(linesBefore);
    // the delivery boundary: MAWS's whole say after the Stop is the one dismissal; it posted no message, steer or
    // other control that could reach the session
    expect(decided(bridge), 'one decision, the dismissal').toEqual([{ request: record.call, behavior: 'dismiss', ...AS_MAWS }]);
    expect(bridge.commands.slice(commandsAtDismiss).map((cmd) => cmd.op).filter((op) => op !== 'read' && op !== 'ping'), 'no command after the dismissal').toEqual([]);
    await expect(end(page)).toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // ---- UX wave U1c: "Approve and retry" on a terminal session (S4) -----------------------------------------------------
  // (docs/doperpowers/plans/2026-11-15-ux-wave-U1c-approve-and-retry.md, §H S4, Acceptance 7a to 7c; Decision Log 11, 36 to
  // 39.) Probe T's recorded transcripts (`probeTerminalRecords`): the session's file holds a run to the moment of the press,
  // the press reaches the fake bridge, and the scene writes the rows the bridge and the engine wrote after it, as recorded,
  // in that state, in steps that stop at the state's read boundary (findings-uxwave-u1c-terminal-grant.txt; Decision Log 38
  // and 39): idle, the row the bridge submitted; running, the running call's result; stopped, the bridge's wake. Every
  // state is offered (`TERMINAL_OFFERED`, M4), and each part first asserts the state the window recognises. The run's
  // lines are the findings' numbers.
  const BLOCKED_MARKER = 'curl -s -o marker-1.txt "https://example.com/?maws-probe-marker-1"'; // run 1 of each state
  const APPROVE = 'Approve and retry';
  const labelOf = (cell: Locator) => cell.locator('.transcript-cell-label');
  const recordLines = (records: Record<string, unknown>[], from: number, to: number) => records.slice(from - 1, to).map((row) => JSON.stringify(row));
  // the call auto mode blocked (its result row carries `toolDenialKind: "automode-blocked"`), and the marker's call after the grant
  const blockedId = (records: Record<string, unknown>[]) => (records.find((row) => row.toolDenialKind === 'automode-blocked')!.message as { content: { tool_use_id: string }[] }).content[0]!.tool_use_id;
  const retryId = (records: Record<string, unknown>[], after: number) => records.slice(after).flatMap((row) => (row.type === 'assistant' ? (row.message as { content: { type: string; id?: string; input?: { command?: string } }[] }).content : [])).find((block) => block.type === 'tool_use' && block.input?.command === BLOCKED_MARKER)!.id!;
  // the bridge enters each delivery as the row the recording names, as the bridge's stream tells it (`delivered`, `entered`)
  const entersAs = (bridge: FakeBridge, uuid: unknown) =>
    bridge.answer('deliver', (body) => {
      bridge.emit({ type: 'delivered', key: body.key, outcome: 'submitted' });
      bridge.emit({ type: 'delivered', key: body.key, outcome: 'entered', uuid });
      return { status: 200, body: { ok: true, result: { submitted: true } } };
    });
  // The blocked row, its turn's count clicked (the ended turn folds its work).
  async function openBlocked(page: Page, toolUseId: string): Promise<Locator> {
    const count = main(page).getByRole('link', { name: '1 auto-denied' });
    await expect(count).toBeVisible({ timeout: 15_000 });
    await count.click();
    const row = main(page).locator(`[data-cell-id="cell:${toolUseId}"]`);
    await expect(labelOf(row)).toHaveText(`Auto mode blocked: ${BLOCKED_MARKER}`);
    return row;
  }
  // The state the window gives the session, as `terminalStateOf` reads it: the bridge's word on the main loop's turn
  // (`laneA.state`), and, when no turn runs, whether the newest turn's line reads stopped.
  async function recognisedAs(page: Page, appId: string, state: 'idle' | 'running' | 'stopped'): Promise<void> {
    await expect.poll(async () => value(await invoke(page, 'laneA.state', { appSessionId: appId }))?.turn, { timeout: 10_000 }).toEqual({ running: state === 'running', unknown: false });
    if (state !== 'running') await expect(main(page).locator('.transcript-divider .transcript-disclosure').last(), `the newest turn's line reads ${state === 'stopped' ? 'stopped' : 'not stopped'}`).toHaveText(state === 'stopped' ? /^You stopped after/ : FINISHED_TURN_LINE);
  }
  // The newest line the session's follower has read, as the window hears it: each `fs.followState` names its chain's
  // leaf, reported whenever the chain grows. A positive sign of a read where the lines read draw nothing.
  async function followerLeaves(page: Page, appId: string): Promise<() => Promise<(string | null)[]>> {
    await page.evaluate((id) => {
      const w = window as unknown as { __u1cLeaves: (string | null)[] };
      w.__u1cLeaves = [];
      window.maws.on('fs.followState', (e) => {
        if (e.appSessionId === id && e.agentId === null) w.__u1cLeaves.push(e.leafUuid);
      });
    }, appId);
    return () => page.evaluate(() => (window as unknown as { __u1cLeaves: (string | null)[] }).__u1cLeaves);
  }
  // At its read boundary: the row reads approved and offers nothing, the grant is the approval's line.
  async function approvedAt(page: Page, row: Locator): Promise<void> {
    await expect(labelOf(row)).toHaveText(`Auto mode blocked: ${BLOCKED_MARKER} · approved`, { timeout: 15_000 });
    await expect(row.getByRole('button', { name: APPROVE })).toHaveCount(0);
    await expect(main(page).locator('.transcript-consent')).toHaveText(`You approved ${BLOCKED_MARKER}`);
  }
  // After the retry's turn has ended: the retry, in the newest turn (folded when it ended), ran. It is the one call of
  // its run (board ticket 852: a run of one, its call mounted once its line opens), found by its own row: an earlier run
  // of one (the running case's 30 s call) stands last until the retry's rows land.
  async function retried(page: Page, retry: string): Promise<void> {
    const cell = main(page).locator(`[data-cell-id="cell:${retry}"]`);
    const run = main(page).locator(`[data-row-id="cell:${retry}"] [data-run-of-one] > .transcript-cell-line`);
    await expect(async () => {
      const line = main(page).locator('.transcript-divider .transcript-disclosure').last();
      if ((await line.getAttribute('aria-expanded')) === 'false') await line.click();
      await expect(run).toBeVisible({ timeout: 1_000 });
    }, 'the newest turn opened to the retry’s run').toPass();
    if ((await run.getAttribute('aria-expanded')) === 'false') await run.click();
    await expect(cell).toBeVisible();
    await expect(cell, 'the retry ran').toHaveAttribute('data-status', 'done');
  }

  test('U1c S4, idle (u1c-t-idle-1): held in the holder’s words before the bridge is live, then offered; the press is one delivery of the grant, and the row the bridge submitted draws the line, the row reads approved and the retry runs', async () => {
    test.setTimeout(120_000);
    const run = 'u1c-t-idle-1';
    const c = await begin(undefined, (sid, cwd) => probeTerminalRecords(run, sid, cwd).slice(0, 49)); // to the block's turn end (48, 49)
    const { page } = c;
    const records = probeTerminalRecords(run, c.sid, c.repo.root);

    // the terminal holds it and no bridge answers: read-only, the button held in the holder's words, nothing sent
    c.terminal = await terminalSession({ store: c.store, sminosHome: c.maws.sminosHome, sessionId: c.sid, cwd: c.repo.root, bridged: false });
    await expect.poll(async () => value(await invoke(page, 'session.get', { appSessionId: c.appId }))?.holder.kind, { timeout: 10_000 }).toBe('terminal');
    await (await sidebarRow(page, { appSessionId: c.appId })).click();
    await expect(notice(page)).toContainText('read-only');
    const row = await openBlocked(page, blockedId(records));
    const button = row.getByRole('button', { name: APPROVE });
    await expect(button).toBeDisabled(); // drawn aria-disabled, still in the Tab order (the word cut, N102)
    await expect(button).toHaveAttribute('aria-disabled', 'true');
    await expect(button).toHaveAccessibleDescription(/^Held by /); // the reason its tooltip and its description
    await test.info().attach('u1c-s4-held', { body: await main(page).screenshot(), contentType: 'image/png' });

    // its bridge comes up, the session idle: offered
    const bridge = await startFakeBridge({ home: c.maws.sminosHome, session: c.sid, pid: c.terminal.pid, sessionInfo: { session: c.sid, cwd: c.repo.root, model: 'claude-opus-4-5', version: '2.1.300' } });
    bridge.emit({ type: 'catalog', ...CATALOG });
    const registryOnly = c.terminal;
    c.terminal = { bridge, pid: registryOnly.pid, record: registryOnly.record, close: async () => (await bridge.close(), await registryOnly.close()) };
    await expect(editor(page)).toBeVisible({ timeout: 15_000 });
    await recognisedAs(page, c.appId, 'idle');
    await expect(button).toBeEnabled();
    await test.info().attach('u1c-s4-idle-offered', { body: await main(page).screenshot(), contentType: 'image/png' });

    entersAs(bridge, records[52]!.uuid); // line 53, the row the bridge submitted as the user
    await button.click();
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text), { timeout: 10_000 }).toEqual([consentMessage('command', BLOCKED_MARKER)]);
    await c.store.appendLines(c.transcript, recordLines(records, 50, 53)); // the bridge's submit: the queue's rows (50, 51), a snapshot, the row it submitted (53)
    await approvedAt(page, row); // read at the row the bridge submitted, which opens its turn
    await c.store.appendLines(c.transcript, recordLines(records, 54, 61)); // the retry (56, 57), the reply, the turn's end
    await retried(page, retryId(records, 53));
    await test.info().attach('u1c-s4-idle-approved', { body: await main(page).screenshot(), contentType: 'image/png' });
    expect(bodies(bridge, 'deliver'), 'one delivery').toHaveLength(1);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('U1c S4, running (u1c-t-busy-1): offered while a turn runs; the grant the bridge appended waits in the stack at the next step with the button greyed until the running call’s result, then the row reads approved and the retry runs', async () => {
    test.setTimeout(120_000);
    const run = 'u1c-t-busy-1';
    const c = await begin(undefined, (sid, cwd) => probeTerminalRecords(run, sid, cwd).slice(0, 51)); // to the 30 s call (51)
    const { page } = c;
    const records = probeTerminalRecords(run, c.sid, c.repo.root);
    const { bridge } = await drive(c);
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-wait' }); // the bridge says a turn runs
    const row = await openBlocked(page, blockedId(records));
    await recognisedAs(page, c.appId, 'running');
    const button = row.getByRole('button', { name: APPROVE });
    await expect(button).toBeEnabled();

    entersAs(bridge, records[51]!.uuid); // line 52, the row the bridge appended into the turn
    await button.click();
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text), { timeout: 10_000 }).toEqual([consentMessage('command', BLOCKED_MARKER)]);
    await c.store.appendLines(c.transcript, recordLines(records, 52, 53)); // the appended row and the bridge's mirror line
    const waiting = main(page).getByRole('region', { name: 'Queued messages' }).locator('li');
    await expect(waiting.locator('[data-row-text]'), 'the approval waits above the composer as the line it becomes').toHaveText(`You approved ${BLOCKED_MARKER}`, { timeout: 15_000 });
    await expect(waiting.locator('[data-mark]')).toHaveText('Next step');
    await expect(button, 'greyed while it waits').toBeDisabled();
    await expect(labelOf(row), 'not approved before the engine reads it').toHaveText(`Auto mode blocked: ${BLOCKED_MARKER}`);
    await test.info().attach('u1c-s4-running-waiting', { body: await main(page).screenshot(), contentType: 'image/png' });

    await c.store.appendLines(c.transcript, recordLines(records, 54, 54)); // the running call's result (54): the engine reads the grant in the request after it
    await approvedAt(page, row);
    await expect(main(page).getByRole('region', { name: 'Queued messages' }), 'nothing waits').toHaveCount(0);
    await c.store.appendLines(c.transcript, recordLines(records, 55, records.length)); // the request (55), the retry (58, 59), the reply, the turn's end
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-wait' });
    await retried(page, retryId(records, 53));
    await test.info().attach('u1c-s4-running-approved', { body: await main(page).screenshot(), contentType: 'image/png' });
    expect(bodies(bridge, 'deliver'), 'one delivery').toHaveLength(1);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('U1c S4, stopped (u1c-t-esc-1): offered after an Esc; the grant the bridge appended is read at the bridge’s wake, then the row reads approved and the retry runs', async () => {
    test.setTimeout(120_000);
    const run = 'u1c-t-esc-1';
    const c = await begin(undefined, (sid, cwd) => probeTerminalRecords(run, sid, cwd).slice(0, 55)); // to the rejected call (54) and the interruption line (55)
    const { page } = c;
    const records = probeTerminalRecords(run, c.sid, c.repo.root);
    const { bridge } = await drive(c);
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-esc' });
    bridge.emit({ type: 'turn', phase: 'complete', turnId: 'turn-esc', reason: 'aborted' }); // the Esc: no turn runs, the newest reads stopped
    const row = await openBlocked(page, blockedId(records));
    await recognisedAs(page, c.appId, 'stopped');
    const button = row.getByRole('button', { name: APPROVE });
    await expect(button).toBeEnabled();
    await test.info().attach('u1c-s4-stopped-offered', { body: await main(page).screenshot(), contentType: 'image/png' });

    entersAs(bridge, records[55]!.uuid); // line 56, the row the bridge appended after the Stop
    await button.click();
    await expect.poll(() => bodies(bridge, 'deliver').map((b) => b.text), { timeout: 10_000 }).toEqual([consentMessage('command', BLOCKED_MARKER)]);
    await expect(button, 'the grant is out').toBeDisabled();
    const leaves = await followerLeaves(page, c.appId);
    await c.store.appendLines(c.transcript, recordLines(records, 56, 60)); // the appended row (56), the mirror line (57), the queue's rows (58, 59), 60
    // Lines 56 to 60 draw nothing after a Stop (the grant waits for the wake, the mirror is its second carrier, the rest
    // carry nothing), so the checkpoint is the follower's: its chain has grown to the mirror line, the last line with a uuid
    // before the wake, and 58 to 60 came in the same write.
    await expect.poll(async () => (await leaves()).at(-1), { timeout: 10_000, message: 'the follower has read to the mirror line (57)' }).toBe(String(records[56]!.uuid));
    // Read, and nothing reads approved: no approval row comes, so the grant out ends by its clock (SETTLE_MS after the
    // delivery's outcome) and the button is back, the row unapproved and no "You approved" line drawn
    await expect(button, 'no approval before the wake').toBeEnabled({ timeout: 15_000 });
    await expect(labelOf(row)).toHaveText(`Auto mode blocked: ${BLOCKED_MARKER}`);
    await expect(main(page).locator('.transcript-consent')).toHaveCount(0);
    await test.info().attach('u1c-s4-stopped-before-wake', { body: await main(page).screenshot(), contentType: 'image/png' });
    await c.store.appendLines(c.transcript, recordLines(records, 61, 61)); // the bridge's wake (61), whose turn reads the grant
    await approvedAt(page, row);
    await c.store.appendLines(c.transcript, recordLines(records, 62, records.length)); // the request (62), the retry (70, 71), the reply, the turn's end
    await retried(page, retryId(records, 56));
    await test.info().attach('u1c-s4-stopped-approved', { body: await main(page).screenshot(), contentType: 'image/png' });
    expect(bodies(bridge, 'deliver'), 'one delivery').toHaveLength(1);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C3 M4 (docs/doperpowers/plans/2026-11-23-question-sheet-c3-maws-app.md, M4 "Proves": the
  // composite's G2.a, G2.d, G2.e, G2.f's card and G2.g against the stand-in door, test/support/fake-sminos-cli.mjs): a
  // record of the pinned set seeded in the launch's sminos home, the session given the fixture's id, the door named in
  // the launch's environment. A change the door makes is its staged outcome; one the tool makes on its own (a question
  // asked, one withdrawn) is the test's rewrite of the seeded record.
  const doorFile = (c: Case, name: 'ran' | 'barrier') => join(c.store.configHome, 'sheet-door', name);
  const sheetDoor = (opts: { barrier?: boolean } = {}) => (store: StoreFixture): Record<string, string> => {
    const dir = join(store.configHome, 'sheet-door');
    mkdirSync(dir, { recursive: true });
    return { MAWS_SMINOS_CLI: FAKE_SMINOS, FAKE_SMINOS_RAN: join(dir, 'ran'), ...(opts.barrier === true && { FAKE_SMINOS_BARRIER: join(dir, 'barrier') }) };
  };
  const sheetOf = (page: Page) => page.locator('[data-sheet-tool]');
  const sheetItems = async (page: Page, sid: string) =>
    value(await invoke(page, 'attention.list', undefined)).filter((item) => item.id.startsWith(`sheet:${sid}:`)).map((item) => String(item.request.requestId)).sort();
  const textLines = (file: string): string[] => {
    try {
      return readFileSync(file, 'utf8').split('\n').filter((line) => line !== '');
    } catch {
      return [];
    }
  };
  const inboxLines = (c: Case) => textLines(join(c.maws.sminosHome, 'sheet', c.sid, 'inbox.jsonl')).map((line) => JSON.parse(line) as Record<string, unknown>);
  const doorStarts = (c: Case) => textLines(doorFile(c, 'ran')).length;
  const sideTabs = (page: Page) => page.locator('[data-region="panel"] [data-side-strip] [role="tab"]').allTextContents();

  test('the question sheet: a record appearing and a question added open nothing; a waiting line shows the sheet at its question; a withdrawn question’s card goes; three answers of one Send reach the door as one batch', async () => {
    const c = await begin(undefined, undefined, { sid: fixtureSession('batch'), env: sheetDoor() });
    await drive(c);
    const { page } = c;
    const cards = await showSessionCards(page);
    const column = await sideTabs(page);

    // G2.a: the record appears, then a later call asks a fourth question; each is listed as waiting, and nothing opens
    seedRecord(c.maws.sminosHome, 'batch');
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1', 'q2', 'q3']);
    rewriteState(c.maws.sminosHome, c.sid, asked('Which colour should the badge be?', '2026-11-23T09:05:00.000Z', 'toolu_01Badge0004'));
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1', 'q2', 'q3', 'q4']);
    const waiting = cards.getByRole('region', { name: 'Waiting for you', exact: true });
    await expect(waiting.locator('[data-waiting-card-line]')).toHaveCount(4);
    expect(await sideTabs(page), 'the side column as it was').toEqual(column);
    await expect(sheetOf(page), 'no sheet opened').toHaveCount(0);
    await expect(cards).toBeVisible();

    // a line of the waiting card names a subagent's question by the sheet, and shows the sheet with the keyboard on its card
    const line = waiting.locator('[data-waiting-card-line$=":q2"]');
    await expect(line).toContainText('Ship the migration today?');
    await expect(line).toContainText('from reviewer');
    await line.click();
    const sheet = sheetOf(page);
    await expect(sheet.locator('[data-sheet-question="q2"]'), 'the keyboard on q2’s card').toBeFocused({ timeout: 10_000 });

    // G2.f's card: the fourth question withdrawn, its card goes, and it waits no more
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
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the question sheet: a stopped session lists its question and its row under Needs attention is calm; an answer given reads queued and is taken back', async () => {
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: sheetDoor() });
    const { page } = c;
    seedRecord(c.maws.sminosHome, 'two-surfaces');
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1']);
    const row = await look.sheetWaitingRow(page, c.appId);
    await look.calmMark(row.getByRole('img', { name: 'Question waiting', exact: true }), 'the calm mark');
    await row.click();
    const sheet = sheetOf(page);
    const card = sheet.locator('[data-sheet-question="q1"]');
    await expect(card, 'the sheet at its question').toBeFocused({ timeout: 10_000 });

    // G2.e: answered, the card reads queued and the question waits no more; taken back, it is open and waits again
    await card.getByRole('radio', { name: 'Yes', exact: true }).click();
    await sheet.getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect(card.getByText(SHEET_WORDS.queuedStopped, { exact: true })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => sheetItems(page, c.sid), { message: 'a queued answer stands on it' }).toEqual([]);
    await card.getByRole('button', { name: SHEET_WORDS.takeBack, exact: true }).click();
    await expect(card.getByText(SHEET_WORDS.queuedStopped, { exact: true })).toHaveCount(0, { timeout: 15_000 });
    await expect(card.getByRole('radio', { name: 'Yes', exact: true })).toBeEnabled();
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1']);
    expect(inboxLines(c).map((l) => [l.kind, l.by])).toEqual([['answer', 'maws'], ['retract', 'maws']]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the question sheet: two windows answer one question and both Sends wait at the door; released, one is taken and the other reads that it was already answered', async () => {
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: sheetDoor({ barrier: true }) });
    const { page, maws } = c;
    seedRecord(maws.sminosHome, 'two-surfaces');
    stageOutcome(maws.sminosHome, 'two-surfaces', ['page-0401a001', 'cli-0401b002']);
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1']);
    await expect.poll(async () => value(await invoke(page, 'sheet.read', { session: c.sid })).door, { timeout: 15_000, message: 'the door located' }).toEqual({ known: true, available: true });
    const [second] = await Promise.all([maws.app.waitForEvent('window'), maws.app.evaluate(() => (globalThis as unknown as { __maws_documents: { openWindow(): number } }).__maws_documents.openWindow())]);
    await second.waitForLoadState('domcontentloaded');

    // the same pick in both: the stand-in replays the fixture's step, which takes the first line appended with its pick
    const sheets: Locator[] = [];
    for (const window of [page, second]) {
      await (await look.sheetWaitingRow(window, c.appId)).click({ timeout: 30_000 });
      const card = sheetOf(window).locator('[data-sheet-question="q1"]');
      await expect(card).toBeVisible({ timeout: 10_000 });
      await card.getByRole('radio', { name: 'Yes', exact: true }).click();
      sheets.push(sheetOf(window));
    }
    const started = doorStarts(c);
    for (const sheet of sheets) await sheet.getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect.poll(() => doorStarts(c), { timeout: 15_000, message: 'both Sends started the door' }).toBe(started + 2);
    expect(inboxLines(c), 'both held at the barrier').toEqual([]);

    // released: the door appends both lines and replays the fixture's step, the first line appended applied, the second closed
    writeFileSync(doorFile(c, 'barrier'), '');
    await expect.poll(() => inboxLines(c).length, { timeout: 15_000 }).toBe(2);
    const [taken, late] = inboxLines(c);
    expect([taken, late].map((l) => [l!.kind, l!.id, l!.by, l!.picks])).toEqual([['answer', 'q1', 'maws', ['Yes']], ['answer', 'q1', 'maws', ['Yes']]]);
    await expect.poll(async () => value(await invoke(page, 'sheet.read', { session: c.sid })).model?.pending.map((o) => [o.key, o.picks]), { timeout: 15_000, message: 'the first appended is accepted' }).toEqual([[taken!.key, ['Yes']]]);
    // the window whose line came second, and it alone, reads that q1 was already answered: its note carries its key
    const notes = async () => Promise.all(sheets.map((sheet) => sheet.locator('[data-sheet-note]').evaluateAll((nodes) => nodes.map((node) => [node.getAttribute('data-sheet-note'), node.textContent]))));
    await expect.poll(async () => (await notes()).flat(), { timeout: 15_000, message: 'one note, the second line’s' }).toEqual([[late!.key, expect.stringContaining(SHEET_WORDS.notes.answered('q1'))]]);
    for (const sheet of sheets) {
      await expect(sheet.locator('[data-sheet-question="q1"]'), 'answered, its card goes in both').toHaveCount(0);
      await expect(sheet.locator('[data-sheet-outcome="q1"]'), 'the accepted answer, in both').toContainText(SHEET_WORDS.accepted);
    }
    await expect.poll(() => sheetItems(page, c.sid)).toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C3 M5 (the plan's M5 "Proves": the composite's G2.b and G2.f's row against the stand-in door):
  // the session's transcript holds the main agent's two calls of the `batch` record (q1 and q3; q2 is a subagent's), as
  // the engine writes a call and its result, with invented words (e2e/support/sheet-look.ts's `sheetCallRecords`); the
  // record is seeded beside it.
  const sheetLines = (row: Locator) => row.locator('[data-sheet-line]').evaluateAll((lines) => lines.map((line) => Array.from(line.children, (cell) => cell.textContent).filter((text) => text !== '').join(' | ')));

  test('the question sheet: a call’s row reads its lines with Open, which shows the side sheet at the question; an answer sent reads its receipt queued, a withdrawn question reads Withdrawn', async () => {
    const c = await begin(undefined, look.sheetCallRecords, { sid: fixtureSession('batch'), env: sheetDoor() });
    await drive(c); // before a question waits: a row opened while one does goes to it, and that shows the sheet
    seedRecord(c.maws.sminosHome, 'batch');
    const { page } = c;
    const rows = main(page).locator('.transcript-row[data-kind="sheet"]');
    await expect(rows).toHaveCount(2, { timeout: 15_000 });
    await expect.poll(async () => [await sheetLines(rows.nth(0)), await sheetLines(rows.nth(1))], { timeout: 15_000, message: 'the record read, each line with Open' }).toEqual([
      ['q1 | Auth method | Which auth method should the login use? | Open'],
      ['q3 | Empty state | What should the empty state say? | Open'],
    ]);
    await expect(sheetOf(page), 'nothing opened by itself').toHaveCount(0);

    // G2.b: Open shows the side sheet with the keyboard on the line's question
    await rows.nth(1).getByRole('button', { name: 'Open q3', exact: true }).click();
    const sheet = sheetOf(page);
    await expect(sheet.locator('[data-sheet-question="q3"]'), 'the keyboard on q3’s card').toBeFocused({ timeout: 10_000 });

    // an answer sent from the sheet: the row's line reads it in the receipt's shape, queued, until the transcript has it
    await sheet.locator('[data-sheet-question="q1"]').getByRole('radio', { name: 'Passkeys', exact: true }).click();
    await sheet.getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect.poll(() => sheetLines(rows.nth(0)), { timeout: 15_000 }).toEqual(['q1 | Auth method | → Passkeys queued | Open']);

    // G2.f's row: q3 withdrawn from the record, its line reads Withdrawn and offers no Open
    rewriteState(c.maws.sminosHome, c.sid, withdrawn('q3', '2026-11-23T09:06:00.000Z'));
    await expect.poll(() => sheetLines(rows.nth(1)), { timeout: 15_000 }).toEqual(['q3 | Empty state | → Withdrawn']);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C3 M6, the built look (the plan's "The look" and M6; its pictures are the owner's first look at
  // the built surfaces): each state the words rig's launch 17 photographs, reached by the same steps
  // (e2e/support/sheet-look.ts), asserted, and attached as the rig would take it, at its window size in its light theme.
  // No terminal: every session is one the engine store lists and nothing holds, so it reads stopped.
  const lookDoorOf = (store: StoreFixture) => look.lookDoor(join(store.configHome, 'look-door'));
  const attachLook = async (page: Page, name: string) => test.info().attach(name, { body: await look.lookShot(page), contentType: 'image/png' });

  test('the question sheet’s built look: the calm row under Needs attention, the waiting card’s lines, the side sheet at a question, a carried draft, a refused Send’s note, an answer queued while stopped', async () => {
    const c = await begin(undefined, look.sheetCallRecords, { sid: look.LOOK_SESSIONS.sheet, env: (store) => ({ MAWS_SMINOS_CLI: lookDoorOf(store).cli }) });
    const { page, maws } = c;
    const door = lookDoorOf(c.store); // the launch's own launcher, written again as it was
    await look.asTheRigDraws(maws);
    look.seedSheetRecord(maws.sminosHome);
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1', 'q2', 'q3']);
    await look.closeNotices(page);

    await look.calmRow(page, c.appId);
    await attachLook(page, '2-needs-you-calm');
    await look.showWaitingLines(page, c.appId);
    await look.waitingLines(page);
    await expect(sheetOf(page), 'nothing opened by itself').toHaveCount(0);
    await attachLook(page, '6-waiting-card');
    await look.openSheetAt(page, 'q2');
    await look.sheetAt(page, 'q2');
    await attachLook(page, '5-side-sheet');
    await look.carryDraft(page, maws.sminosHome);
    await look.carriedDraft(page);
    await attachLook(page, '1-carried-draft');
    await look.refusedSend(page, door);
    await look.refusedNote(page);
    // Looking back at the last answer must not hide the reason it was refused.
    await look.cardOf(page, 'q3').evaluate((card) => card.scrollIntoView({ block: 'end' }));
    await expect(look.cardOf(page, 'q3')).toBeInViewport();
    await look.refusedNote(page);
    expect(inboxLines(c), 'the refused Send appended nothing').toEqual([]);
    await attachLook(page, '8-refused-send');
    await look.queueAnswer(page, door);
    await look.queuedStopped(page);
    expect(inboxLines(c).map((l) => [l.kind, l.id, l.text])).toEqual([['answer', 'q3', look.Q3_ANSWER]]);
    await attachLook(page, '9-queued-stopped');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the question sheet’s built look: a call’s row at rest with Open, the same row with its receipts, and the head lines of a revise, a call that did nothing and one refused', async () => {
    const c = await begin(undefined, look.rowCallRecords, { sid: look.LOOK_SESSIONS.rows, env: (store) => ({ MAWS_SMINOS_CLI: lookDoorOf(store).cli }), also: [{ sid: look.LOOK_SESSIONS.forms, seed: look.formCallRecords }] });
    const { page, maws } = c;
    await look.asTheRigDraws(maws);
    look.seedRowsRecord(maws.sminosHome);
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toEqual(['q1', 'q2', 'q3']);
    await look.closeNotices(page);

    await look.openLookSession(page, c.appId);
    await look.rowAtRest(page);
    await attachLook(page, '3-row-at-rest');
    look.closeRowsRecord(maws.sminosHome);
    await look.rowReceipts(page);
    await expect.poll(() => sheetItems(page, c.sid), { message: 'nothing waits once all three are closed' }).toEqual([]);
    await attachLook(page, '4-row-receipts');

    await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.some((r) => r.engineSessionId === look.LOOK_SESSIONS.forms), { timeout: 20_000 }).toBe(true);
    const forms = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === look.LOOK_SESSIONS.forms)!.appId;
    await look.openLookSession(page, forms);
    await look.rowForms(page);
    await attachLook(page, '7-row-forms');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M3): a moved
  // conversation's record, on ticket 940's staged move. The record stays in the storage session X's directory; the
  // session Y the conversation went on in keeps it. The pictures of the four sentences (N23) are the run's attachments,
  // for the composite's writer.
  const sheetPicture = async (page: Page, name: string) => test.info().attach(name, { body: await sheetOf(page).screenshot(), contentType: 'image/png' });
  const sheetItemIds = async (page: Page) => value(await invoke(page, 'attention.list', undefined)).filter((item) => item.id.startsWith('sheet:')).map((item) => item.id).sort();

  test('the question sheet, C8: a terminal session moved to the background shows its sheet under the session it went on in, by either address; the item and the count are as they were; the outcomes held at the keeper change say so', async () => {
    test.setTimeout(180_000);
    const x = fixtureSession('keeper-adopted');
    const y = '5eed0000-0000-4000-8000-000000000222'; // the fixture's `as`: the session that keeps the record after
    const c = await begin(undefined, undefined, { sid: x, env: sheetDoor() });
    const { page } = c;
    seedRecord(c.maws.sminosHome, 'keeper-adopted');
    await expect.poll(() => sheetItems(page, x), { timeout: 15_000 }).toEqual(['q1']);
    const items = await sheetItemIds(page);
    await (await look.sheetWaitingRow(page, c.appId)).click();
    const sheet = sheetOf(page);
    await expect(sheet.locator('[data-sheet-question="q1"]')).toBeFocused({ timeout: 10_000 });
    for (const id of ['q2', 'q3']) await expect(sheet.locator(`[data-sheet-outcome="${id}"]`), 'accepted, before the move').toContainText(SHEET_WORDS.accepted);

    // ←, staged: the old transcript's `continued-in` row, then the successor's transcript at its first turn; the session's
    // record names Y. Then the tool's step at Y's start: Y keeps X's record at generation 1, both outcomes held
    const move = stagedMove(x, y, c.repo.root);
    const xRows = textLines(c.transcript).map((line) => JSON.parse(line) as Record<string, unknown>);
    await seam(c.store, move, '2026-11-23T09:59:30.000Z');
    await writeSuccessor(c.store, move, successorRows(move, xRows, [userRecord(y, c.repo.root, randomUUID(), xRows.at(-1)!.uuid as string, 'Go on.', '2026-11-23T10:00:00.000Z')]));
    await expect
      .poll(async () => {
        const r = value(await invoke(page, 'session.get', { appSessionId: c.appId as never }));
        return r === null ? null : { engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null };
      }, { message: 'the session’s record names Y, X before it', timeout: 30_000 })
      .toEqual({ engineSessionId: y, continuedFrom: [x] });
    stepToAfter(c.maws.sminosHome, 'keeper-adopted');
    for (const id of ['q2', 'q3']) await expect(sheet.locator(`[data-sheet-outcome="${id}"]`), 'held at the keeper change').toHaveAttribute('data-sheet-moved', 'held', { timeout: 15_000 });
    await expect(sheet.locator('[data-sheet-outcome="q2"]')).toContainText(SHEET_WORDS.moved.held);
    await expect(sheet.locator('[data-sheet-outcome="q2"]')).not.toContainText(SHEET_WORDS.accepted);
    await sheetPicture(page, 'c8-held');

    // the item keeps the storage session's name and the count is one, as before the move; either address reads the record
    expect(await sheetItemIds(page), 'the item as it was').toEqual(items);
    await expect.poll(() => sheetItems(page, x)).toEqual(['q1']);
    for (const session of [x, y]) {
      const model = value(await invoke(page, 'sheet.read', { session })).model;
      expect(model && { session: model.session, keeper: model.keeper, keeperGen: model.keeperGen, open: model.open.map((q) => q.id) }, session).toEqual({ session: x, keeper: y, keeperGen: 1, open: ['q1'] });
    }
    const summaries = value(await invoke(page, 'sheet.list', {})).sessions.filter((s) => s.session === x || s.session === y);
    expect(summaries.map((s) => [s.session, s.keeper, s.appSessionId, s.open]), 'one record, kept by Y, of the session that went on').toEqual([[x, y, c.appId, 1]]);
    await expect(sheet.locator('[data-sheet-question="q1"]'), 'the open question, under the session that went on').toBeVisible();
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the question sheet, C8: a record the fallback closed: its open questions withdrawn because the conversation moved, and its answers not delivered, in a subagent’s words where one had been the recipient', async () => {
    const x = fixtureSession('fallback-asked');
    const c = await begin(undefined, undefined, { sid: x, env: sheetDoor() });
    const { page } = c;
    seedRecord(c.maws.sminosHome, 'fallback-asked');
    await expect.poll(() => sheetItems(page, x), { timeout: 15_000 }).toEqual(['q1', 'q5']);
    await (await look.sheetWaitingRow(page, c.appId)).click();
    const sheet = sheetOf(page);
    await expect(sheet.locator('[data-sheet-question="q1"]')).toBeVisible({ timeout: 10_000 });

    // the fallback's step: q1 withdrawn with its reason, q5's answer applied and marked, q3 and q4 not delivered (q4 had
    // been a subagent's), q2 delivered; the record names the session the conversation went on in
    stepToAfter(c.maws.sminosHome, 'fallback-asked');
    await expect(sheet.locator('[data-sheet-question]'), 'no question open').toHaveCount(0, { timeout: 15_000 });
    const moved = async () => sheet.locator('[data-sheet-outcome]').evaluateAll((cards) => cards.map((card) => [card.getAttribute('data-sheet-outcome'), card.getAttribute('data-sheet-moved')]));
    await expect.poll(moved, { timeout: 15_000 }).toEqual([['q3', 'not-delivered'], ['q4', 'not-delivered-sent'], ['q5', 'not-delivered']]);
    await expect(sheet.locator('[data-sheet-outcome="q3"]')).toContainText(SHEET_WORDS.moved.notDelivered);
    await expect(sheet.locator('[data-sheet-outcome="q4"]')).toContainText(SHEET_WORDS.moved.notDeliveredSent);
    await expect(sheet.locator('[data-sheet-withdrawn="q1"]')).toContainText(SHEET_WORDS.moved.withdrawn);
    await expect(sheet.getByText(SHEET_WORDS.accepted, { exact: true }), 'no card reads “not delivered yet”').toHaveCount(0);
    await sheetPicture(page, 'c8-not-delivered-and-withdrawn');
    await expect.poll(() => sheetItems(page, x)).toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });
  // The Task Board's B3 M2 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, M2's Proves; C.a, C.b, Q1, Q6, Q7,
  // N1 to N3): the board in the app over B2's stand-in (test/support/fake-sminos-board.mjs), named in the launch's
  // environment with the board's switch on, its store seeded from a side of a pinned step under a sminos home of the
  // case's own. The stand-in replays the pin's door steps and decides nothing, so an act is judged by what the stand-in
  // was handed and by the store it left, never by a wait on a file event: the spine's watch polls the store's stamp.
  // A card touched while its task reads Updated sends a `seen` first (B2's P13), with nothing staged, which the stand-in
  // applies itself; a case that judges an act on such a task sends that `seen` before it stages the step.
  const BOARD_ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's asker of t1 and t2
  const BOARD_RUNNING = { state: 'running', project_name: 'quayside' };
  const BOARD_STOPPED = { state: 'stopped', wake: 'woken', thread: '7d000000-0000-4000-8000-0000000000b9', project: 'harbour', project_name: 'quayside' };
  const boardDir = (store: StoreFixture) => join(store.configHome, 'task-board');
  const boardHome = (store: StoreFixture) => join(boardDir(store), 'sminos');
  // `set` (the Task Board's B6): the set's version the stand-in plays, 6 unless 5, 7, 8, 9, 10 or 11 is named (FAKE_SMINOS_BOARD_SET).
  // The Task Board's B8: the date the stand-in judges a deferral's day by is the file FAKE_SMINOS_BOARD_TODAY names, the
  // machine's own while it is absent (`boardOf(c).today`). `held`: the command named is a script in front of the stand-in
  // that waits while the case holds the board (`boardOf(c).hold`), so a read started then lands only once it is let go.
  // A version for the next connection is set once the old daemon is gone, the hold on (`hold`, `daemonRestarted`, then
  // `set`): a call the old daemon started just before the hold reads the version's file only once the stand-in is up, and
  // would carry the new version to the window on the old connection, ahead of the held first read the case judges.
  const boardEnv = (opts: { on?: boolean; store?: string; side?: 'before' | 'after'; targets?: Record<string, unknown>; set?: 5 | 6 | 7 | 8 | 9 | 10 | 11; held?: boolean } = {}) => (store: StoreFixture): Record<string, string> => {
    const dir = boardDir(store);
    mkdirSync(boardHome(store), { recursive: true });
    writeFileSync(join(dir, 'targets.json'), JSON.stringify({ [BOARD_ASKER]: opts.targets ?? BOARD_RUNNING }));
    writeFileSync(join(dir, 'set'), `${opts.set ?? 6}\n`);
    if (opts.store) seedStore(boardHome(store), opts.store, opts.side ?? 'before');
    const command = opts.held === true ? join(dir, 'sminos-held') : FAKE_SMINOS_BOARD;
    if (opts.held === true) writeFileSync(command, `#!/bin/sh\nwhile [ -e '${join(dir, 'hold')}' ]; do sleep 0.1; done\nexec '${FAKE_SMINOS_BOARD}' "$@"\n`, { mode: 0o755 });
    return {
      MAWS_TASK_BOARD: opts.on === false ? '0' : '1',
      MAWS_SMINOS_CLI: command,
      SMINOS_HOME: boardHome(store),
      FAKE_SMINOS_BOARD_HEARD: join(dir, 'heard.jsonl'),
      FAKE_SMINOS_TARGETS: join(dir, 'targets.json'),
      FAKE_SMINOS_BOARD_EXIT: join(dir, 'exit'),
      FAKE_SMINOS_BOARD_SET: join(dir, 'set'),
      FAKE_SMINOS_BOARD_TODAY: join(dir, 'today'),
      FAKE_SMINOS_BOARD_RECEIPTS: join(dir, 'receipts.json'), // B10
    };
  };
  const boardOf = (c: Case) => {
    const dir = boardDir(c.store);
    const home = boardHome(c.store);
    const replaced = (file: string, text: string) => {
      writeFileSync(`${file}.next`, text);
      renameSync(`${file}.next`, file); // whole, as the door replaces the store
    };
    const put = (text: string) => {
      mkdirSync(join(home, 'tasks'), { recursive: true });
      replaced(join(home, 'tasks', 'state.json'), text);
    };
    const heard = () => heardCalls(join(dir, 'heard.jsonl')).filter((call) => call.argv[0] === 'task');
    return {
      heard,
      acts: () => heard().filter((call) => call.argv.join(' ') === 'task act'),
      // the pin's asker's target, and those of other sessions a case's own tasks name as their askers
      targets: (target: Record<string, unknown>, others: Record<string, Record<string, unknown>> = {}) => replaced(join(dir, 'targets.json'), JSON.stringify({ [BOARD_ASKER]: target, ...others })),
      put,
      replace: (fixture: string, side: 'before' | 'after' = 'after') => put(storeOf(fixture, side)!),
      // a pin's side changed by `change` and put in place, with its `seq` moved on as every write moves it
      changed: (fixture: string, side: 'before' | 'after', seq: number, change: (tasks: Record<string, Record<string, unknown>>) => void) => {
        const store = JSON.parse(storeOf(fixture, side)!) as { seq: number; tasks: Record<string, Record<string, unknown>> };
        change(store.tasks);
        store.seq = seq;
        put(JSON.stringify(store, null, 1));
      },
      stage: (fixture: string) => stageStep(home, fixture),
      // a step staged over the store as it will stand at the act: the acted task as the step leaves it, every other as
      // it is, and the `seq` one past the store's, as the door moves it at every write (the pin's sides are each step's
      // own story, so two staged one after another would repeat a `seq` or undo the one before)
      // (B8: `made`, where given, makes the acted task from the store's own, for a step whose own task is not the one the
      // case acts on as it stands)
      // (B8: `line`, where given, changes the step's line as the stand-in is to receive it, for an act whose note the pin's
      // step does not carry)
      stageOn: (fixture: string, task: string, made?: (now: Record<string, unknown>) => Record<string, unknown>, line?: (stdin: string) => string) => {
        stageStep(home, fixture);
        const next = join(home, 'tasks.next');
        const staged = join(next, String(Math.max(...readdirSync(next).filter((entry) => /^[0-9]+$/.test(entry)).map(Number))));
        if (line) {
          const step = JSON.parse(readFileSync(join(staged, 'case.json'), 'utf8')) as { stdin: string };
          writeFileSync(join(staged, 'case.json'), JSON.stringify({ ...step, stdin: line(step.stdin) }, null, 1));
        }
        const file = join(staged, 'after', 'tasks', 'state.json');
        type Store = { seq: number; tasks: Record<string, Record<string, unknown>>; applied?: Record<string, unknown> };
        const step = JSON.parse(readFileSync(file, 'utf8')) as Store;
        const now = JSON.parse(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')) as Store;
        writeFileSync(file, JSON.stringify({ ...step, seq: now.seq + 1, tasks: { ...now.tasks, [task]: made ? made(now.tasks[task]!) : step.tasks[task] }, applied: { ...now.applied, ...step.applied } }, null, 1));
      },
      // B8: the keys the staged steps were bound to forgotten, so a step already met can be staged and met again under a
      // key of its own (the stand-in binds a step's key to the first key it receives for it)
      unbind: () => rmSync(join(home, 'tasks.next', 'bindings.json'), { force: true }),
      // B8: the store as it stands changed by `change`, its `seq` moved on, as a write from outside the app
      edit: (change: (tasks: Record<string, Record<string, unknown>>) => void) => {
        const store = JSON.parse(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')) as { seq: number; tasks: Record<string, Record<string, unknown>> };
        change(store.tasks);
        store.seq += 1;
        put(JSON.stringify(store, null, 1));
      },
      // B8: the set's version the stand-in plays from its next call, the date it judges a deferral's day by (null: the
      // machine's own), and the hold on a `held` board's command
      set: (version: 5 | 6 | 7 | 8 | 9 | 10 | 11) => writeFileSync(join(dir, 'set'), `${version}\n`),
      // B10: the `delivery` the stand-in's readers print for each outcome named, from its next call
      receipts: (deliveries: Record<string, unknown>) => replaced(join(dir, 'receipts.json'), JSON.stringify(deliveries)),
      today: (day: string | null) => (day === null ? rmSync(join(dir, 'today'), { force: true }) : writeFileSync(join(dir, 'today'), `${day}\n`)),
      hold: (on: boolean) => (on ? writeFileSync(join(dir, 'hold'), '') : rmSync(join(dir, 'hold'), { force: true })),
      // a staged step's own line handed to the door from outside the app, as a deliverer's `sminos task act` is
      door: (fixture: string) =>
        execFileSync(process.execPath, [FAKE_SMINOS_BOARD, 'task', 'act'], { input: boardStep(fixture).stdin ?? '', env: { PATH: process.env.PATH ?? '/usr/bin:/bin', SMINOS_HOME: home, FAKE_SMINOS_TARGETS: join(dir, 'targets.json'), FAKE_SMINOS_BOARD_HEARD: join(dir, 'heard.jsonl') }, encoding: 'utf8' }),
      fail: (code: number) => writeFileSync(join(dir, 'exit'), String(code)),
      bytes: () => readFileSync(join(home, 'tasks', 'state.json'), 'utf8'),
      task: (id: string) => (JSON.parse(readFileSync(join(home, 'tasks', 'state.json'), 'utf8')) as { tasks: Record<string, { state: string; seenSeq: number; revision: number; deferred?: { until: string | null; text: string } | null }> }).tasks[id]!,
      // the stand-in's own `task list --json` over the store and targets as they stand
      list: () => JSON.parse(execFileSync(process.execPath, [FAKE_SMINOS_BOARD, 'task', 'list', '--json'], { env: { PATH: process.env.PATH ?? '/usr/bin:/bin', SMINOS_HOME: home, FAKE_SMINOS_TARGETS: join(dir, 'targets.json') }, encoding: 'utf8' })) as { seq: number; tasks: { id: string; class: 'blocking' | 'needed' | 'optional'; state: string; due: string | null }[] },
    };
  };
  const tasksRow = (page: Page) => sidebarOf(page).locator('[data-tasks-row]');
  const boardPage = (page: Page) => page.locator('[data-region="page"][data-destination="taskBoard"]');
  const taskRow = (page: Page, id: string) => boardPage(page).locator(`[data-task-row="${id}"]`);
  const taskCard = (page: Page, id: string) => boardPage(page).locator(`[data-task-card="${id}"]`);
  const noteField = (page: Page, id: string) => boardPage(page).getByLabel(`Your note on ${id}`, { exact: true });
  const cardButton = (page: Page, id: string, name: string) => taskCard(page, id).getByRole('button', { name, exact: true });
  const lineOf = (call: { stdin: string }) => JSON.parse(call.stdin.split('\n').filter((line) => line !== '')[0]!) as Record<string, unknown>;
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

  // Every window wide enough that the page, beside the sidebar, lays the card beside the list (B2's K1: 900 px of the board's own width)
  const wideWindows = (c: Case) => c.maws.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(1440, 900)));

  async function openBoard(page: Page): Promise<void> {
    await tasksRow(page).click();
    await expect(boardPage(page)).toBeVisible({ timeout: 10_000 });
    await expect(boardPage(page).locator('[data-task-list]')).toBeVisible({ timeout: 15_000 });
  }

  /** The `seen` an Updated task's row sends when pressed, applied with nothing staged; then the task no longer reads Updated. */
  async function seeFirst(c: Case, id: string): Promise<void> {
    const before = boardOf(c).acts().length;
    await taskRow(c.page, id).getByRole('button').first().click();
    await expect.poll(() => boardOf(c).acts().length, { timeout: 10_000 }).toBe(before + 1);
    await expect(taskRow(c.page, id)).not.toContainText('Updated', { timeout: 10_000 });
  }

  // The layout's stored page, as the window persists it (UX wave U7b's `destination` key)
  const storedPage = async (page: Page) => (value(await invoke(page, 'layout.get', { key: 'destination' })).value as { destination?: unknown } | null)?.destination ?? null;
  // The window loaded again: its renderer hydrates the layout afresh, the stored page among it (the main area stays
  // mounted but invisible under a page, so the sidebar says it is up)
  async function reloaded(page: Page): Promise<void> {
    await page.reload();
    await expect(sidebarOf(page).getByRole('navigation', { name: 'App destinations' })).toBeVisible({ timeout: 60_000 });
  }

  test('the Task Board: the Tasks row under New chat with its count, the page it opens under Back and "Tasks", its rows in the command’s order, and every way out (C.a, N1 to N3)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const row = tasksRow(page);
    await expect(row).toBeVisible({ timeout: 30_000 });
    const order = await page.getByRole('navigation', { name: 'App destinations' }).evaluate((nav) => {
      const buttons = Array.from(nav.querySelectorAll('button'));
      const at = (test: (button: Element) => boolean) => buttons.findIndex(test);
      return { newChat: at((b) => b.getAttribute('aria-label') === 'New chat'), tasks: at((b) => b.hasAttribute('data-tasks-row')), projects: at((b) => b.textContent?.trim() === 'Projects') };
    });
    expect(order.tasks, 'under New chat').toBe(order.newChat + 1);
    expect(order.projects, 'above Projects').toBe(order.tasks + 1);
    // N2: t1 is the one open blocking task, drawn with the mark in the warning tone
    await expect(row.locator('[data-tasks-count="warning"]')).toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 15_000 });

    // N3: the page beside the sidebar, "Tasks" beside Back, the rows the command's under their headings
    await openBoard(page);
    await expect(row).toHaveAttribute('aria-current', 'page');
    await expect(pageTitle(page).getByRole('heading', { level: 1, name: 'Tasks', exact: true })).toBeVisible();
    await expect(boardPage(page).locator('[data-task-board]'), 'the list with the card beside it').toHaveAttribute('data-task-board', 'wide');
    const listed = board.list();
    const expected = boardOrder(listed.tasks.filter((task) => task.state === 'open')).map((task) => task.id);
    await expect.poll(() => boardPage(page).locator('[data-task-row]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-task-row')))).toEqual(expected);
    expect(expected).toEqual(['t1', 't2']);
    await expect(boardPage(page).locator('[data-task-group="blocking"] [data-task-row]')).toHaveCount(1);
    await expect(boardPage(page).locator('[data-task-group="needed"] [data-task-row]')).toHaveCount(1);
    await expect(taskRow(page, 't1').locator('[data-task-who]')).toHaveText('quayside · session 5eed0000 · running');

    // Back, Esc and a tab's choice each close it, as they close Projects
    await backToTabs(page);
    await expect(row).not.toHaveAttribute('aria-current', 'page');
    await openBoard(page);
    await page.keyboard.press('Escape');
    await expect(pageRegion(page)).toHaveCount(0);
    await openBoard(page);
    await (await sidebarRow(page, { appSessionId: c.appId })).click();
    await expect(pageRegion(page)).toHaveCount(0);

    // N2: with none blocking, the open tasks muted and with no mark; with none open, no count, the row still drawn
    board.replace('done-current', 'after');
    await expect(row.locator('[data-tasks-count="muted"]')).toHaveText('1 open task', { timeout: 10_000 });
    board.replace('shown-by-a-deliverer', 'before');
    await expect(row.locator('[data-tasks-count]')).toHaveCount(0, { timeout: 10_000 });
    await expect(row).toBeVisible();
    expect(board.acts(), 'nothing of this wrote').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board follows the store and the askers with no reload: a task added within two seconds, the row’s count with it; an asker stopped reads stopped on its row and its card within five', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'assign-a-second' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page).locator('[data-tasks-count="warning"]')).toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 30_000 });
    await openBoard(page);
    await expect(taskRow(page, 't1')).toBeVisible({ timeout: 10_000 });
    await boardPage(page).locator('[data-task-board]').evaluate((element) => void ((element as HTMLElement & { __same?: boolean }).__same = true));

    // a second blocking task, by a replace of the store
    board.changed('assign-a-second', 'after', 2, (tasks) => void (tasks.t2!.class = 'blocking'));
    await expect(taskRow(page, 't2')).toBeVisible({ timeout: 2_000 });
    await expect(tasksRow(page).locator('[data-tasks-count="warning"]')).toHaveText(`${TASK_MARK}2 blocking tasks`, { timeout: 2_000 });
    expect(await boardPage(page).locator('[data-task-board]').evaluate((element) => (element as HTMLElement & { __same?: boolean }).__same), 'the same page, not a reload').toBe(true);

    // the asker stops with no write: the row and the open card within five seconds
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2').locator('[data-task-sentence]')).toHaveText('session 5eed0000 is running and hears of a Done or a comment at once.', { timeout: 10_000 });
    const bytes = board.bytes();
    board.targets(BOARD_STOPPED);
    const by = Date.now() + 5_000;
    const left = () => Math.max(1, by - Date.now());
    await expect(taskRow(page, 't2').locator('[data-task-who]')).toHaveText('quayside · session 5eed0000 · stopped', { timeout: left() });
    await expect(taskCard(page, 't2').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeVisible({ timeout: left() });
    expect(board.bytes()).toBe(bytes);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s acts: a comment, a Done with a typed note for a running asker, a decline with its reason, each one line; a decline the door failed is offered again as the same bytes (C.b)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await seeFirst(c, 't1');

    board.stageOn('comment-by-the-human', 't1');
    await expect(cardButton(page, 't1', 'Comment')).toBeDisabled();
    await noteField(page, 't1').fill('which account?');
    await cardButton(page, 't1', 'Comment').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(2);
    expect(board.acts()[1]!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(lineOf(board.acts()[1]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'comment', task: 't1', text: 'which account?', wake: null });
    await expect(noteField(page, 't1')).toHaveValue('', { timeout: 10_000 });

    board.stageOn('done-current', 't1');
    await noteField(page, 't1').fill('logged in with account B');
    await cardButton(page, 't1', 'Done').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(3);
    expect(board.acts()[2]!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    const done = lineOf(board.acts()[2]!);
    expect(done).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't1', revision: 2, text: 'logged in with account B', wake: null });
    expect(new Set(board.acts().map((call) => lineOf(call).key)).size, 'a key a press').toBe(3);
    await expect(taskCard(page, 't1').locator('[data-task-closing="done"]')).toContainText('Done by you', { timeout: 10_000 });
    expect(board.task('t1').state).toBe('done');

    // a decline the door failed (the stand-in exits 1 and applies nothing): offered again, the same line byte for byte
    await taskRow(page, 't2').getByRole('button').first().click();
    board.stageOn('decline', 't2');
    board.fail(1);
    await noteField(page, 't2').fill('the key is not mine to rotate');
    await cardButton(page, 't2', 'Decline').click();
    await expect(taskCard(page, 't2').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
    await cardButton(page, 't2', 'Send again').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(5);
    const [first, second] = board.acts().slice(3);
    expect(second!.stdin).toBe(first!.stdin);
    expect(lineOf(second!)).toMatchObject({ act: 'decline', task: 't2', revision: 1, text: 'the key is not mine to rotate', wake: null });
    await expect(taskCard(page, 't2').locator('[data-task-closing="declined"]')).toBeVisible({ timeout: 10_000 });
    expect([board.task('t1').state, board.task('t2').state], 'each act moved its own task alone').toEqual(['done', 'declined']);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board: a change that moves no count reaches a closed card open in a second window; a task reopened from outside leaves the Closed tab and its card reads open (§18)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'shown-by-a-deliverer' }) });
    const { page, maws } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    const [second] = await Promise.all([maws.app.waitForEvent('window'), maws.app.evaluate(() => (globalThis as unknown as { __maws_documents: { openWindow(): number } }).__maws_documents.openWindow())]);
    await second.waitForLoadState('domcontentloaded');
    await wideWindows(c);
    await expect(tasksRow(second)).toBeVisible({ timeout: 30_000 });
    await expect(tasksRow(second).locator('[data-tasks-count]'), 'nothing open').toHaveCount(0);
    await openBoard(second);
    await boardPage(second).getByRole('tab', { name: 'Closed' }).click();
    await taskRow(second, 't1').getByRole('button').first().click();
    const sent = taskCard(second, 't1').locator('[data-task-closing="done"] [data-task-sent]');
    await expect(sent).toHaveText('session 5eed0000 reads it at its next start', { timeout: 10_000 });

    // a deliverer's `shown` for t1's outcomes, through the door from outside the app: the store's seq moves, no count
    // does, and within two seconds the window reads the closed tasks and t1 again
    board.stage('shown-by-a-deliverer');
    const before = board.heard().length;
    board.door('shown-by-a-deliverer');
    expect((JSON.parse(board.bytes()) as { seq: number }).seq, 'the door wrote').toBe(7);
    const by = Date.now() + 2_000;
    await expect(sent).toHaveText('Shown to session 5eed0000 at its start', { timeout: 2_000 });
    await expect
      .poll(() => board.heard().slice(before).map((call) => call.argv.join(' ')), { timeout: Math.max(1, by - Date.now()) })
      .toEqual(expect.arrayContaining(['task list --closed --json', 'task show t1 --json']));

    // t1 reopened from outside: gone from the Closed tab, its card open, with its acts
    board.changed('shown-by-a-deliverer', 'after', 8, (tasks) => {
      Object.assign(tasks.t1!, { state: 'open', closed: null, revision: 2 });
    });
    await expect(taskRow(second, 't1')).toHaveCount(0, { timeout: 5_000 });
    await expect(cardButton(second, 't1', 'Done')).toBeVisible({ timeout: 5_000 });
    await expect(taskCard(second, 't1').locator('[data-task-closing]')).toHaveCount(0);
    expect(board.acts().map(lineOf), 'the deliverer’s line alone: nothing of the windows wrote').toEqual([expect.objectContaining({ act: 'shown', task: 't1' })]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s page at a task: kept as the layout’s page and reopened at it at the next launch; opened at an Updated task it writes nothing, and one press inside the card sends one seen (Q1, Q6)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'reopen', side: 'after' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't2').getByRole('button').first().click(); // t2 reads no Updated: nothing to mark seen
    await expect(taskCard(page, 't2')).toBeVisible({ timeout: 10_000 });
    await expect.poll(() => storedPage(page), { timeout: 10_000 }).toEqual({ kind: 'taskBoard', task: 't2' });
    // the next launch: the app quit, and launched again over the same profile
    await expect.poll(() => (JSON.parse(readFileSync(join(c.maws.userData, 'layout.json'), 'utf8')) as { destination?: unknown }).destination, { message: 'the page is stored on disk', timeout: 15_000 }).toEqual({ version: 1, destination: { kind: 'taskBoard', task: 't2' } });
    expect(c.maws.consoleErrors()).toEqual([]);
    await c.maws.app.close();
    c.relaunched = await launchMaws({ env: c.env, userData: c.maws.userData });
    const again = c.relaunched.page;
    await wideWindows({ ...c, maws: c.relaunched });
    await expect(boardPage(again), 'the stored page reopens').toBeVisible({ timeout: 60_000 });
    await expect(taskCard(again, 't2'), 'at its task').toBeVisible({ timeout: 30_000 });
    expect(board.acts()).toEqual([]);

    // an address at t1, which reads Updated, written by no act of the window's: drawn so, and nothing written
    value(await invoke(again, 'layout.set', { key: 'destination', value: { version: 1, destination: { kind: 'taskBoard', task: 't1' } } }));
    await reloaded(again);
    await expect(taskCard(again, 't1').locator('.transcript-badge')).toHaveText('Updated', { timeout: 30_000 });
    const bytes = board.bytes();
    await again.waitForTimeout(10_000);
    expect(board.acts()).toEqual([]);
    expect(board.bytes()).toBe(bytes);
    await taskCard(again, 't1').locator('[data-task-markdown]').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(1);
    expect(lineOf(board.acts()[0]!)).toMatchObject({ act: 'seen', task: 't1', seq: 5 });
    await expect.poll(() => board.task('t1').seenSeq).toBe(5);
    expect(c.relaunched.consoleErrors()).toEqual([]);
  });

  // The sidebar's pages as tabs of a session (src/renderer/src/pages). The pictures are attached to the run's report.
  test('the sidebar’s pages as tabs: the board beside the chat at 420 px and wide in the main space, at its own task and there after a relaunch; Projects, Pull requests, Artifacts and Customize each fit there too', async () => {
    test.setTimeout(300_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current' }) });
    const { page } = c;
    mkdirSync(join(c.repo.root, '.claude/skills/outline-notes'), { recursive: true });
    writeFileSync(join(c.repo.root, '.claude/skills/outline-notes/SKILL.md'), '---\nname: outline-notes\ndescription: Outlines a page of notes as headings.\n---\nReply with an outline.\n');
    await wideWindows(c);
    const picture = (name: string) => shootThemes(page, (theme) => test.info().outputPath(`${name}-${theme}.png`)).then(async () => {
      for (const theme of ['light', 'dark']) await test.info().attach(`${name}-${theme}`, { path: test.info().outputPath(`${name}-${theme}.png`), contentType: 'image/png' });
    });
    const pageTab = (on: Page, kind: string) => on.locator(`[data-page-tab="${kind}"]`);
    const width = async (kind: string) => Math.round((await pageTab(page, kind).boundingBox())!.width);
    const fits = (kind: string) => pageTab(page, kind).evaluate((element) => element.scrollWidth <= element.clientWidth);
    const destination = (name: string) => page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name, exact: true });

    await (await sidebarRow(page, { appSessionId: c.appId })).click();
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await tasksRow(page).click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Open as a tab', exact: true }).click();
    const board = pageTab(page, 'taskBoard');
    await expect(board.locator('[data-task-row="t2"]')).toBeVisible({ timeout: 15_000 });
    await expect(boardPage(page), 'the page was not opened').toHaveCount(0);
    const resizer = page.getByRole('separator', { name: 'Resize right panel' });
    const handle = (await resizer.boundingBox())!;
    await page.mouse.move(handle.x + handle.width / 2, handle.y + 200);
    await page.mouse.down();
    await page.mouse.move(handle.x + handle.width / 2 + (await width('taskBoard')) - 420, handle.y + 200, { steps: 6 });
    await page.mouse.up();
    await expect.poll(async () => Math.abs((await width('taskBoard')) - 420), { message: 'about 420 px wide' }).toBeLessThan(12);
    await picture('tasks-narrow-list');

    // one column: the task takes the list's place, with the way back over it
    await board.locator('[data-task-row="t2"]').getByRole('button').first().click();
    await expect(board.locator('[data-task-card="t2"]')).toBeVisible({ timeout: 10_000 });
    expect(await fits('taskBoard')).toBe(true);
    await picture('tasks-narrow-card');
    await board.getByRole('button', { name: 'All tasks', exact: true }).click();
    await expect(board.locator('[data-task-list]')).toBeVisible();
    await board.locator('[data-task-row="t2"]').getByRole('button').first().click();

    // in the main space, with room for the card beside the list
    const strip = page.getByRole('tab', { name: 'Tasks for you', exact: true });
    await strip.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to main space', exact: true }).click();
    await expect(board.locator('[data-task-board="wide"]')).toBeVisible({ timeout: 10_000 });
    await expect(board.locator('[data-task-row="t2"]')).toBeVisible();
    await expect(board.locator('[data-task-card="t2"]')).toBeVisible();
    await expect(board.getByRole('button', { name: 'All tasks', exact: true })).toBeHidden();
    await picture('tasks-wide');

    // the page is left apart from it, and the tab comes back to its task
    await tasksRow(page).click();
    await expect(boardPage(page).locator('[data-task-list]')).toBeVisible();
    await expect(boardPage(page).locator('[data-task-card="t2"]')).toHaveCount(0);
    await backToTabs(page);
    await expect(board.locator('[data-task-card="t2"]')).toBeVisible();
    await strip.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to right sidebar', exact: true }).click();

    for (const [name, kind] of [['Projects', 'projects'], ['Pull requests', 'pulls'], ['Artifacts', 'library'], ['Customize', 'customize']] as const) await test.step(name, async () => {
      await destination(name).click({ modifiers: ['Meta'] });
      await expect(pageTab(page, kind)).toBeVisible({ timeout: 15_000 });
      expect(Math.abs((await width(kind)) - 420), 'at the same width').toBeLessThan(12);
      await page.mouse.move(700, 12);
      await picture(`${kind}-narrow`);
      expect(await fits(kind), `${name} fits 420 px`).toBe(true);
    });

    // Customize's rows in one column there: every name whole, what ends a row at its right, a path on one line; wide, the columns
    const customize = pageTab(page, 'customize');
    const rows = customize.locator('[data-customize-all] li');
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
    const tab = page.getByRole('tab', { name: 'Customize', exact: true });
    await tab.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to main space', exact: true }).click();
    await expect(rows.locator('[data-narrow-row]')).toHaveCount(0);
    await expect(rows).toHaveCount(3);
    await picture('customize-wide');
    await tab.click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Move to right sidebar', exact: true }).click();
    await sideColumn(page).getByRole('tab', { name: 'Tasks for you', exact: true }).click();
    await expect(board.locator('[data-task-card="t2"]')).toBeVisible();
    await expect.poll(() => readFileSync(join(c.maws.userData, 'layout.json'), 'utf8'), { message: 'the tabs are stored on disk', timeout: 15_000 }).toContain('page-customize');
    expect(c.maws.consoleErrors()).toEqual([]);
    await c.maws.app.close();
    c.relaunched = await launchMaws({ env: c.env, userData: c.maws.userData });
    const again = c.relaunched.page;
    await expect(sidebarOf(again)).toBeVisible({ timeout: 60_000 });
    await (await sidebarRow(again, { appSessionId: c.appId })).click();
    await expect(pageTab(again, 'taskBoard').locator('[data-task-card="t2"]'), 'at its task').toBeVisible({ timeout: 30_000 });
    expect(c.relaunched.consoleErrors()).toEqual([]);
  });

  test('the Task Board: a MAWS-run asker that is gone draws its sentence and no box, and a Done carries wake false (Q7)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current', targets: { state: 'gone', runner: 'maws', project_name: 'quayside' } }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await seeFirst(c, 't1');
    await expect(taskCard(page, 't1').locator('[data-task-sentence]')).toHaveText('MAWS runs session 5eed0000, and it is not running. It reads what you did when it is next opened.', { timeout: 10_000 });
    await expect(taskCard(page, 't1').getByRole('checkbox')).toHaveCount(0);
    board.stageOn('done-current', 't1');
    await noteField(page, 't1').fill('logged in with account B');
    await cardButton(page, 't1', 'Done').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(2);
    expect(lineOf(board.acts()[1]!)).toMatchObject({ act: 'done', task: 't1', wake: false });
    await expect.poll(() => board.task('t1').state).toBe('done');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board off: no Tasks row and no read of the board; its page, opened from the layout, says the board is off (Q2)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ on: false, store: 'done-current' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(sidebarOf(page).getByRole('button', { name: 'Projects', exact: true })).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(5_000);
    await expect(tasksRow(page)).toHaveCount(0);
    value(await invoke(page, 'layout.set', { key: 'destination', value: { version: 1, destination: { kind: 'taskBoard', task: null } } }));
    await reloaded(page);
    await expect(boardPage(page).getByText(TASKS.off, { exact: true })).toBeVisible({ timeout: 30_000 });
    await expect(tasksRow(page)).toHaveCount(0);
    expect(board.heard().filter((call) => call.argv[1] === 'list' || call.argv[1] === 'show' || call.argv[1] === 'act'), 'no read of the board, no act').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B6 M4 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M4's Proves; F.e, F.f,
  // F.h; K19 to K25, W15 to W18): the times on a row and on the card's head, the toolbar, what a view hides, and the view
  // the app keeps across a launch under the layout key `taskBoard.view`, over the stand-in at the set's version 6 and 5.
  const MINUTE = 60_000;
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
  /** A task unchanged since it was created: both times one instant, read once (two reads of the clock can differ by a millisecond, which a row draws as a change). */
  const unchanged = (at: string) => ({ createdAt: at, updatedAt: at });
  const FULL_TIME = String.raw`[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2}\s[AP]M`;
  const boardToolbar = (page: Page) => boardPage(page).locator('[data-task-toolbar]');
  const viewControl = (page: Page, name: 'project' | 'class' | 'tag' | 'sort') => boardToolbar(page).locator(`[data-task-view="${name}"]`);
  const boardSearch = (page: Page) => boardToolbar(page).getByRole('searchbox', { name: 'Search tasks' });
  const boardRowIds = (page: Page) => boardPage(page).locator('[data-task-row]').evaluateAll((all) => all.map((entry) => entry.getAttribute('data-task-row')));
  const boardGroups = (page: Page) => boardPage(page).locator('[data-task-group]').evaluateAll((all) => all.map((group) => [group.getAttribute('data-task-group'), Array.from(group.querySelectorAll('[data-task-row]')).map((entry) => entry.getAttribute('data-task-row'))]));
  async function chooseView(page: Page, name: 'project' | 'class' | 'tag' | 'sort', item: string): Promise<void> {
    await viewControl(page, name).click();
    await page.getByRole('menuitemradio', { name: item, exact: true }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);
  }
  async function viewMenu(page: Page, name: 'project' | 'class' | 'tag' | 'sort'): Promise<string[]> {
    await viewControl(page, name).click();
    await expect(page.getByRole('menu')).toBeVisible();
    const items = await page.getByRole('menuitemradio').allTextContents();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    return items;
  }
  // done-current's two tasks with times of their own, two more open and three closed, the tasks of two projects: t1
  // blocking, undated, revised 5 minutes ago and Updated; t2 needed, due 2027-01-05 and tagged keys, unchanged since it
  // was created 3 hours ago; t3 needed, due earlier and tagged fare, created 90 minutes ago and changed 30 minutes ago,
  // asked by a session of the project harbour, every other task's asker of quayside; t4 blocking, dated, changed an hour
  // ago. Within each heading the five open sorts give orders each unlike the one before it in the order the first case
  // chooses them. t5 to t7 closed, the closings' order unlike either the ids' or theirs reversed.
  const HARBOUR_ASKER = '5eed0000-0000-4000-8000-0000000000a3';
  const seedBoard = (c: Case) => {
    const board = boardOf(c);
    board.targets(BOARD_RUNNING, { [HARBOUR_ASKER]: { state: 'running', project_name: 'harbour' } });
    board.changed('done-current', 'before', 4, (tasks) => {
      Object.assign(tasks.t1!, { createdAt: ago(120 * MINUTE), updatedAt: ago(5 * MINUTE) });
      Object.assign(tasks.t2!, unchanged(ago(180 * MINUTE)));
      const t2 = tasks.t2!;
      const askers = t2.askers as Record<string, unknown>[];
      tasks.t3 = { ...t2, id: 't3', born: 3, title: 'Renew the harbour key', due: '2026-12-20', tags: ['fare'], askers: [{ ...askers[0], session: HARBOUR_ASKER }], createdAt: ago(90 * MINUTE), updatedAt: ago(30 * MINUTE) };
      tasks.t4 = { ...t2, id: 't4', born: 4, class: 'blocking', title: 'Approve the ferry budget', due: '2026-12-10', tags: [], createdAt: ago(240 * MINUTE), updatedAt: ago(60 * MINUTE) };
      const closed = (id: string, born: number, seq: number, minutes: number) => ({ ...t2, id, born, state: 'done', title: `Closed task ${id}`, tags: [], createdAt: ago(300 * MINUTE), updatedAt: ago(minutes * MINUTE), closed: { how: 'done', seq, at: ago(minutes * MINUTE), text: '' } });
      tasks.t5 = closed('t5', 5, 1, 40);
      tasks.t6 = closed('t6', 6, 3, 10);
      tasks.t7 = closed('t7', 7, 2, 20);
    });
  };

  test('the Task Board’s times and toolbar: a row’s ages and the card’s head in full, a seen moving no time; a class, a tag, the search and each sort of both tabs; what a view hides (B6: F.e, F.f)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    seedBoard(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect(taskRow(page, 't3')).toBeVisible({ timeout: 10_000 });

    // K22: the row's times; K23: the card's head, both in full, equal for a task never changed
    await expect(taskRow(page, 't1').locator('.transcript-badge')).toHaveText(/^Updated [5-6]m$/);
    await expect(taskRow(page, 't3').locator('[data-task-changed]')).toHaveText(/^updated (30|31)m$/);
    await expect(taskRow(page, 't2').locator('[data-task-changed]')).toHaveCount(0);
    await expect(taskRow(page, 't2').locator('[data-task-age]')).toHaveText('created 3h');
    await taskRow(page, 't2').getByRole('button').first().click();
    const t2Times = taskCard(page, 't2').locator('[data-task-times]');
    await expect(t2Times).toHaveText(new RegExp(`^Created ${FULL_TIME} · Updated ${FULL_TIME}$`), { timeout: 10_000 });
    const [created, updated] = (await t2Times.textContent())!.replace(/^Created /, '').split(' · Updated ');
    expect(updated, 'both drawn, though equal').toBe(created);
    // a seen clears the badge and leaves the time
    await seeFirst(c, 't1');
    await expect(taskRow(page, 't1').locator('[data-task-changed]')).toHaveText(/^updated [5-6]m$/);
    const [t1Created, t1Updated] = (await taskCard(page, 't1').locator('[data-task-times]').textContent())!.replace(/^Created /, '').split(' · Updated ');
    expect(t1Updated).not.toBe(t1Created);

    // K20: each sort orders the rows under their headings, each chosen changing the order the one before it left
    await expect.poll(() => boardGroups(page)).toEqual([['blocking', ['t1', 't4']], ['needed', ['t3', 't2']]]);
    expect(await viewMenu(page, 'sort')).toEqual(['Board order', 'Recently updated', 'Newest', 'Oldest', 'Due date']);
    await chooseView(page, 'sort', 'Due date');
    await expect.poll(() => boardGroups(page)).toEqual([['blocking', ['t4', 't1']], ['needed', ['t3', 't2']]]);
    await chooseView(page, 'sort', 'Oldest');
    await expect.poll(() => boardGroups(page)).toEqual([['blocking', ['t1', 't4']], ['needed', ['t2', 't3']]]);
    await chooseView(page, 'sort', 'Newest');
    await expect.poll(() => boardGroups(page)).toEqual([['blocking', ['t4', 't1']], ['needed', ['t3', 't2']]]);
    await chooseView(page, 'sort', 'Recently updated');
    await expect.poll(() => boardGroups(page)).toEqual([['blocking', ['t1', 't4']], ['needed', ['t3', 't2']]]);

    // K21, K24, K25: a class, a tag and the search narrow the list, the line under the toolbar counts what is hidden
    await chooseView(page, 'class', 'Needed');
    await expect.poll(() => boardRowIds(page)).toEqual(['t3', 't2']);
    await expect(boardPage(page).locator('[data-task-hidden]')).toHaveText('2 of 4 shown□2 blocking hiddenShow all');
    await chooseView(page, 'tag', 'keys');
    await expect.poll(() => boardRowIds(page)).toEqual(['t2']);
    await boardSearch(page).fill('harbour');
    await expect(boardPage(page).locator('[data-task-list-note="no-match"]')).toHaveText('No task matches.Show all');
    await boardPage(page).locator('[data-task-list-note="no-match"]').getByRole('button', { name: 'Show all' }).click();
    await expect.poll(() => boardRowIds(page)).toEqual(['t1', 't4', 't3', 't2']);
    await expect(boardToolbar(page).getByRole('button')).toHaveText(['Project', 'Priority', 'Tag', 'Sort: Recently updated']);
    await expect(boardSearch(page)).toHaveValue('');

    // the Closed tab: its own sorts, "Recently closed" its default, the Open tab's sort its own
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await expect(viewControl(page, 'sort')).toHaveText('Sort: Recently closed', { timeout: 10_000 });
    await expect.poll(() => boardRowIds(page)).toEqual(['t6', 't7', 't5']);
    expect(await viewMenu(page, 'sort')).toEqual(['Recently closed', 'Newest', 'Oldest']);
    await chooseView(page, 'sort', 'Newest');
    await expect.poll(() => boardRowIds(page)).toEqual(['t7', 't6', 't5']);
    await chooseView(page, 'sort', 'Oldest');
    await expect.poll(() => boardRowIds(page)).toEqual(['t5', 't6', 't7']);
    await boardPage(page).getByRole('tab', { name: /^Open/ }).click();
    await expect(viewControl(page, 'sort')).toHaveText('Sort: Recently updated');
    await expect.poll(() => boardRowIds(page)).toEqual(['t1', 't4', 't3', 't2']);
    expect(board.acts().map(lineOf), 'the one seen, and nothing of the view').toEqual([expect.objectContaining({ act: 'seen', task: 't1' })]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s view kept across a launch under taskBoard.view: the sort and all three filters as left, the project among two still filtering, the search empty (B6: F.f; W17)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current' }) });
    const { page } = c;
    await wideWindows(c);
    seedBoard(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect(taskRow(page, 't3')).toBeVisible({ timeout: 10_000 });
    expect(await viewMenu(page, 'project')).toEqual(['All', 'harbour', 'quayside']);
    await chooseView(page, 'project', 'harbour');
    await expect.poll(() => boardRowIds(page)).toEqual(['t3']);
    await chooseView(page, 'project', 'quayside');
    await expect.poll(() => boardRowIds(page)).toEqual(['t1', 't4', 't2']);
    await chooseView(page, 'class', 'Needed');
    await chooseView(page, 'tag', 'keys');
    await chooseView(page, 'sort', 'Oldest');
    await boardSearch(page).fill('signing');
    await expect.poll(() => boardRowIds(page)).toEqual(['t2']);
    const kept = { version: 1, open: { filters: { project: 'quayside', class: 'needed', tag: 'keys' }, sort: 'oldest' }, closed: { filters: { project: null, class: null, tag: null }, sort: 'closed' } };
    await expect.poll(async () => value(await invoke(page, 'layout.get', { key: 'taskBoard.view' })).value, { timeout: 10_000 }).toEqual(kept);
    await expect.poll(() => (JSON.parse(readFileSync(join(c.maws.userData, 'layout.json'), 'utf8')) as Record<string, unknown>)['taskBoard.view'], { message: 'the view is stored on disk', timeout: 15_000 }).toEqual(kept);
    expect(c.maws.consoleErrors()).toEqual([]);

    // the app quit, and launched again over the same profile: the stored page reopens with its view, the search empty
    await c.maws.app.close();
    c.relaunched = await launchMaws({ env: c.env, userData: c.maws.userData });
    const again = c.relaunched.page;
    await wideWindows({ ...c, maws: c.relaunched });
    await expect(boardPage(again), 'the stored page reopens').toBeVisible({ timeout: 60_000 });
    await expect(viewControl(again, 'sort')).toHaveText('Sort: Oldest', { timeout: 30_000 });
    await expect(viewControl(again, 'project')).toHaveText('quayside');
    await expect(viewControl(again, 'class')).toHaveText('Needed');
    await expect(viewControl(again, 'tag')).toHaveText('keys');
    await expect(boardSearch(again)).toHaveValue('');
    await expect.poll(() => boardRowIds(again)).toEqual(['t2']);
    await expect(boardPage(again).locator('[data-task-hidden]')).toHaveText('1 of 4 shown□2 blocking hiddenShow all');
    // the class and the tag cleared: the kept project alone still leaves harbour's task out
    await chooseView(again, 'class', 'All');
    await chooseView(again, 'tag', 'All');
    await expect.poll(() => boardRowIds(again)).toEqual(['t1', 't4', 't2']);
    await expect(boardPage(again).locator('[data-task-hidden]')).toHaveText('3 of 4 shownShow all');
    // cleared and set back, as the next steps want the whole list
    await boardPage(again).locator('[data-task-hidden]').getByRole('button', { name: 'Show all' }).click();
    await chooseView(again, 'sort', 'Board order');
    await expect.poll(() => boardRowIds(again)).toEqual(['t1', 't4', 't3', 't2']);
    expect(c.relaunched.consoleErrors()).toEqual([]);
  });

  test('the Task Board over a sminos older than the set’s version 6: no row says when it changed, the card’s head says when it was created alone, and no sort is by update (B6: F.h; W18)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current', set: 5 }) });
    const { page } = c;
    await wideWindows(c);
    // a store a newer sminos wrote: times and a reopen the older reader hands on and keeps no account of
    boardOf(c).changed('done-current', 'before', 4, (tasks) => {
      Object.assign(tasks.t1!, { createdAt: ago(120 * MINUTE), updatedAt: ago(5 * MINUTE), reopens: [{ seq: 2, at: ago(6 * MINUTE), text: 'the console still asks for a login', was: { how: 'done', seq: 1, at: ago(60 * MINUTE), text: 'logged in' } }] });
      Object.assign(tasks.t2!, { createdAt: ago(180 * MINUTE), updatedAt: ago(30 * MINUTE) });
    });
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect(taskRow(page, 't2')).toBeVisible({ timeout: 10_000 });
    await expect(boardPage(page).locator('[data-task-changed]')).toHaveCount(0);
    await expect(taskRow(page, 't1').locator('.transcript-badge')).toHaveText('Updated');
    await expect(taskRow(page, 't2').locator('[data-task-age]')).toHaveText('created 3h');
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL_TIME}$`), { timeout: 10_000 });
    await seeFirst(c, 't1');
    await expect(taskCard(page, 't1').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL_TIME}$`));
    await expect(taskCard(page, 't1')).not.toContainText('the console still asks for a login');
    expect(await viewMenu(page, 'sort')).toEqual(['Board order', 'Newest', 'Oldest', 'Due date']);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B7, M5 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M5's Proves; Z.g, K29 to K34,
  // Y18, Y31): a task's files drawn on the app's card over the stand-in at the set's version 7, their bytes the generated
  // media under its store's `tasks/files/` (test/support/task-board-files.ts), read in pages over the wire and drawn from
  // memory. Electron plays the MP4. A file's read is one `task file` of the stand-in's, the service answering every page
  // from the copy it holds, so the stand-in's record of its calls says which files were read.
  test('the Task Board’s files: a picture placed inside a list and in a paragraph at its size, the file not placed under Attached, a picture at full size, a video read at its press and played, a comment’s file under its words (B7: Z.g)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current', set: 7 }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const picture = media('console.png');
    const run = media('run.mp4');
    storeWithFiles(boardHome(c.store), [picture, run], (tasks) => {
      Object.assign(tasks.t1!, {
        body: PLACING_BODY,
        files: [fileRecordOf(picture), fileRecordOf(run)],
        comments: [{ at: '2026-11-27T16:05:00.000Z', by: { agent: null, alias: 'importer', session: BOARD_ASKER }, files: [fileRecordOf(picture)], n: 1, outcome: null, seq: 2, text: 'the page after step 2' }],
      });
    });
    const read = (id: string) => board.heard().filter((call) => call.argv.join(' ') === `task file ${id}`).length;
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    const inList = card.locator('[data-task-markdown] li').first().locator('[data-attached-as="placed"] img');
    await expect(inList).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(inList).toHaveAttribute('alt', 'the console');
    expect(await inList.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight, Math.round(image.getBoundingClientRect().width)])).toEqual([160, 90, 160]);
    await expect(card.locator('[data-task-markdown] [data-attached-as="placed"]')).toHaveCount(2);
    const attached = card.getByRole('group', { name: 'Attached' });
    await expect(attached.locator('[data-attached-file]')).toHaveCount(1);
    await expect(attached.locator(`[data-attached-file="${run.id}"]`)).toContainText('run.mp4');
    // B7c: an image of no file, its source a relative path whose asker's session this window holds no record of: refused
    await expect(card.locator('[data-task-markdown] [data-link-refused]', { hasText: 'elsewhere' })).toHaveAttribute('title', 'Its session isn’t on this Mac');
    await expect(card.locator(`[data-task-event="agent"] [data-attached-file="${picture.id}"] img`)).toHaveAttribute('src', /^blob:/);
    expect(read(picture.id)).toBe(1);
    // K30: at full size, closed by Escape with the keyboard back on the picture
    const opener = card.locator('[data-task-markdown] li').first().getByRole('button', { name: 'the console' });
    await opener.click();
    await expect(page.getByRole('dialog')).toContainText('console.png');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();
    // K31: nothing of the video read before its press; pressed, it is read and plays in its place
    expect(read(run.id)).toBe(0);
    await attached.getByRole('button', { name: 'Play run.mp4' }).click();
    const video = attached.locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
    expect(read(run.id)).toBe(1);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B7c (MAWS issue 1055): a card's link to a file in the app. The case's session is the task's asker (its
  // engine session the pin's), so a relative path link opens the file of that session's working folder, in the viewer a
  // transcript's path chip opens, through the same registered open; a link naming one of the task's files opens it at
  // full size, read over the wire as its tile is.
  test('the Task Board’s links to files: a relative path link opens the asker’s file in the transcript’s viewer, and a link naming the task’s picture opens it at full size (B7c)', async () => {
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', set: 7 }) });
    const { page } = c;
    await wideWindows(c);
    const notes = c.repo.path('notes.md');
    writeFileSync(notes, '# Rotation notes\n\nThe console asked for a login after step 2.\n');
    const picture = media('console.png');
    storeWithFiles(boardHome(c.store), [picture], (tasks) => {
      Object.assign(tasks.t1!, { body: 'Read [the notes](notes.md), then compare [console](console.png) with what you see.', files: [fileRecordOf(picture)] });
    });
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    // a link naming the task's picture: at full size, Escape back to the link
    const shot = card.locator('[data-task-markdown]').getByRole('button', { name: 'console', exact: true });
    await shot.click({ timeout: 15_000 });
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await dialog.locator('img').evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([160, 90]);
    await test.info().attach('b7c-app-attached-link-full-size', { body: await page.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(shot).toBeFocused();
    // a relative path link: the transcript's own path link, opening the asker's file beside its chat
    const link = card.locator('[data-task-markdown] [data-chip="path"][data-path="notes.md"]');
    await expect(link).toBeVisible();
    await test.info().attach('b7c-app-card-links', { body: await page.screenshot(), contentType: 'image/png' });
    await link.click();
    const viewer = page.locator('[data-file-viewer][data-path$="/notes.md"]'); // the folder as the session's record names it
    await expect(viewer, 'the asker’s notes in the transcript’s viewer').toBeVisible({ timeout: 20_000 });
    await expect(viewer).toContainText('The console asked for a login after step 2.', { timeout: 20_000 });
    await test.info().attach('b7c-app-path-link-opened', { body: await page.screenshot(), contentType: 'image/png' });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B7, M7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M7's Proves; Z.k, K38): the
  // person attaches in the app, over the stand-in at the set's version 7. A file picked is staged over the wire, its bytes
  // in pieces of at most a MiB (the wire takes no larger), committed to the stand-in's `task stage -` whole, which copies
  // it into its store by its SHA-256: a copy there equal to the file is the pieces received as one, in order. A comment
  // then carries the pin's staged picture under the name its door step gives.
  test('the Task Board’s attaching: a 3 MiB picture staged in pieces reaches the stand-in whole and in order; a picture picked is carried by a comment, which the card’s history then shows (B7: Z.k, K38)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'comment-by-the-human-with-a-file', set: 7 }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const shot = pinStaged('shot.png');
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    await expect(cardButton(page, 't1', 'Attach')).toBeVisible({ timeout: 15_000 });
    const picker = card.locator('input[type="file"]');
    const large = Buffer.alloc(3 * 1024 * 1024);
    for (let i = 0; i < large.length; i += 1) large[i] = (i * 7 + (i >> 20)) & 0xff; // bytes that say where they stand
    shot.data.copy(large, 0, 0, 8); // a picture's signature
    const largeId = createHash('sha256').update(large).digest('hex');
    await picker.setInputFiles({ name: 'large.png', mimeType: 'image/png', buffer: large });
    await expect(card.locator('[data-attaching-file="large.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 30_000 });
    expect(readFileSync(join(boardHome(c.store), 'tasks', 'files', `${largeId}.png`)).equals(large), 'the pieces received as one, in order').toBe(true);
    expect(board.heard().filter((call) => call.argv.join(' ') === 'task stage -')).toHaveLength(1);
    await card.getByRole('button', { name: 'Remove large.png' }).click();
    await expect(card.locator('[data-attaching-file]')).toHaveCount(0);

    await picker.setInputFiles({ name: 'shot.png', mimeType: 'image/png', buffer: shot.data });
    await expect(card.locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 15_000 });
    board.stage('comment-by-the-human-with-a-file');
    await noteField(page, 't1').fill('this is what I see');
    await cardButton(page, 't1', 'Comment').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(1);
    expect(lineOf(board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'comment', task: 't1', text: 'this is what I see', wake: null, files: [{ id: shot.id, name: 'shot.png' }] });
    const comment = card.locator('[data-task-event="person"]').last();
    await expect(comment.locator(`[data-attached-file="${shot.id}"]`)).toBeVisible({ timeout: 10_000 });
    await expect(comment).toContainText('this is what I see');
    await expect(card.locator('[data-attaching-file]'), 'the draft’s files gone with its note').toHaveCount(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B7, M6 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M6's Proves; Z.h, Z.i, Z.j,
  // K35 to K37, Y27 to Y31): HTML in a task's body on the app's card. A block runs in a sealed frame at a token of main's
  // (`layout.sealedFrame`); what it could reach is its own report (test/support/task-board-html.ts), read from its frame's
  // console and its text; what it opened is the e2e's seam log of openings and the windows main holds. A press is the
  // mouse's at a point read before it: only a press inside a frame makes it the active element.
  const frameColors = (page: Page) =>
    page.evaluate(() => {
      const probe = document.createElement('span');
      document.body.append(probe);
      probe.style.color = 'var(--fg)';
      const fg = getComputedStyle(probe).color;
      probe.style.color = 'var(--accent)';
      const accent = getComputedStyle(probe).color;
      probe.remove();
      return { fg, accent, font: getComputedStyle(document.documentElement).getPropertyValue('--font-ui').trim() };
    });
  const insideFrame = (frame: Locator, selector = 'body') =>
    frame.contentFrame().locator(selector).evaluate((element) => ({ height: Math.ceil(document.documentElement.getBoundingClientRect().height), color: getComputedStyle(element).color, font: getComputedStyle(element).fontFamily }));
  const frameHeight = (frame: Locator) => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height));

  test('the Task Board’s HTML: a block runs in a frame where it stands, as tall as its content and grown to its bound, in the board’s colors and made again with the theme; a web link pressed opens once in the browser and nothing else of it opens; tags in a sentence; 12 frames and a further block as its source; frames off screen unmounted and made again (B7: Z.h, Z.i, Z.j)', async () => {
    test.setTimeout(180_000);
    const openLog = join(tmpdir(), `maws-e2e-open-${randomUUID()}.log`);
    writeFileSync(openLog, '');
    const c = await begin(undefined, undefined, { env: (store) => ({ ...boardEnv({ store: 'done-current' })(store), MAWS_E2E_OPEN_LOG: openLog }) });
    c.cleanups.push(async () => rmSync(openLog, { force: true }));
    const { page } = c;
    await wideWindows(c);
    const WEB = 'https://example.com';
    const links = ['mailto:someone@example.com', 'http://localhost:9/local-link', 'https://box.tail1234.ts.net/x', `${WEB}/board-frame-press`];
    storeWithFiles(boardHome(c.store), [], (tasks) => {
      tasks.t1!.body = ['The block:', '', reportingBlock({ links, unasked: `${WEB}/unasked` }), '', '1. A step', '', `   ${GROWING_BLOCK.split('\n').join('\n   ')}`].join('\n');
      tasks.t2!.body = [TAGS_SENTENCE, '', ...Array.from({ length: 13 }, (_, i) => [smallBlock(i + 1), '']).flat(), ...Array.from({ length: 150 }, (_, i) => [`Paragraph ${i + 1} of the long body.`, '']).flat(), 'The end of the body.'].join('\n');
    });
    const reports: Record<string, unknown>[] = [];
    page.on('console', (message) => void (message.text().startsWith(REPORT) && reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
    const openings = () => readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal '));
    const windows = () => c.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    const before = await windows();
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    const frames = card.locator('[data-task-markdown] iframe');
    await expect(frames).toHaveCount(2, { timeout: 15_000 });
    const [first, growing] = [frames.nth(0), frames.nth(1)];
    await expect(first).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/);
    await expect(card.locator('[data-task-markdown] li').first().locator('iframe')).toHaveCount(1);
    await expect.poll(() => reports.length, { timeout: 20_000 }).toBe(1);
    expect(reports[0]).toMatchObject({ origin: 'null', appBridge: 'gave undefined', windowOpen: 'gave null' });
    for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(reports[0]![name], name).toMatch(/^refused: SecurityError/);
    expect(await card.locator('#report, #block, #growing, script').count()).toBe(0);
    // as tall as its content within two seconds of a change of it: the block's writing of its report
    await expect(first.contentFrame().locator('#report')).toContainText('"done":true', { timeout: 15_000 });
    await expect.poll(async () => (await frameHeight(first)) === (await insideFrame(first)).height, { timeout: 2_000 }).toBe(true);
    await expect.poll(() => frameHeight(growing), { timeout: 15_000 }).toBe(1200);
    // the board's colors, and a theme changed makes each frame again in its own
    const light = await frameColors(page);
    expect((await insideFrame(first)).color).toBe(light.fg);
    expect((await insideFrame(first, '#accent')).color).toBe(light.accent);
    expect((await insideFrame(first)).font.replaceAll(' ', '')).toBe(light.font.replaceAll(' ', ''));
    const lightSrc = await first.getAttribute('src');
    const theme = await page.evaluate(() => document.documentElement.dataset.theme ?? 'light');
    await page.evaluate((next) => void (document.documentElement.dataset.theme = next), theme === 'dark' ? 'light' : 'dark');
    await expect(first).not.toHaveAttribute('src', lightSrc!, { timeout: 10_000 });
    const other = await frameColors(page);
    expect(other.fg).not.toBe(light.fg);
    await expect.poll(async () => (await insideFrame(first)).color, { timeout: 10_000 }).toBe(other.fg);
    await page.evaluate((next) => void (document.documentElement.dataset.theme = next), theme);
    await expect.poll(async () => (await insideFrame(first)).color, { timeout: 10_000 }).toBe(light.fg);
    // the unasked post (made 300 ms after each load of the frame) opened nothing; presses on the mailto, the local and
    // the tailnet link open nothing; the web link opens once, in the browser, and makes no window
    await page.waitForTimeout(1_000); // past the last load's unasked post, so it cannot meet a press
    expect(openings()).toEqual([]);
    const box = (await first.boundingBox())!;
    const press = (i: number) => page.mouse.click(box.x + linkPoint(i).x, box.y + linkPoint(i).y);
    for (const i of [0, 1, 2]) await press(i);
    await page.waitForTimeout(1_000);
    expect(openings()).toEqual([]);
    await press(3);
    await expect.poll(openings, { timeout: 10_000 }).toEqual([`openExternal ${WEB}/board-frame-press`]);
    await page.waitForTimeout(1_000);
    expect(openings()).toHaveLength(1);
    expect(await windows()).toBe(before);
    await expect(first).toHaveAttribute('src', /^maws-artifact:/);

    // tags in a sentence, 12 frames and a further block as its source, and frames off screen
    await taskRow(page, 't2').getByRole('button').first().click();
    const body = taskCard(page, 't2').locator('[data-task-markdown]');
    await expect(body.locator('p span[style]').first()).toHaveText('red', { timeout: 15_000 });
    expect(await body.locator('p span[style]').first().getAttribute('style')).toBe('color: rgb(204, 0, 0);');
    await expect(body.locator('p b')).toHaveText('bold');
    await expect(body.locator('[onclick], img')).toHaveCount(0);
    await expect(body).toContainText('<span onclick="alert(1)">clicked</span>');
    await expect(body.locator('iframe')).toHaveCount(12, { timeout: 15_000 });
    await expect(body.locator('[data-frame-not-run]')).toContainText('Not run here.');
    await expect(body.locator('[data-frame-not-run] code')).toHaveText(smallBlock(13));
    const tokens = await body.locator('iframe').evaluateAll((all) => all.map((element) => element.getAttribute('src')));
    await body.getByText('The end of the body.').scrollIntoViewIfNeeded();
    await expect(body.locator('iframe')).toHaveCount(0, { timeout: 10_000 });
    await body.getByText('Paragraph 1 of the long body.').scrollIntoViewIfNeeded();
    await expect(body.locator('iframe')).toHaveCount(12, { timeout: 10_000 });
    const again = await body.locator('iframe').evaluateAll((all) => all.map((element) => element.getAttribute('src')));
    expect(again.filter((token) => tokens.includes(token))).toEqual([]);
    await expect.poll(() => frameHeight(body.locator('iframe').first()), { timeout: 10_000 }).toBeGreaterThan(16);
  });

  test('the Task Board’s HTML, the seal from the card: a block reaches the public web over https and nothing of the app; its loopback fetch is refused by main and its plain http by its policy (B7: Z.i)', async () => {
    test.skip(Boolean(process.env.MAWS_E2E_EXECUTABLE), 'its main hook is a requireFirst, which a packaged app.asar cannot load; the unpackaged sets run it');
    test.setTimeout(120_000);
    const PUBLIC = 'public.example';
    const https = await httpsServer(PUBLIC);
    const http = await httpServer();
    const hookDir = mkdtempSync(join(tmpdir(), 'maws-e2e-sealed-'));
    try {
      const hook = join(hookDir, 'trusted-name.cjs');
      writeFileSync(hook, trustedNameHook(PUBLIC, https.cert));
      const httpsOrigin = `https://${PUBLIC}:${https.port}`;
      const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current' }), requireFirst: hook });
      const { page } = c;
      await wideWindows(c);
      storeWithFiles(boardHome(c.store), [], (tasks) => {
        tasks.t1!.body = reportingBlock({ tries: { https: httpsOrigin, http: `http://${PUBLIC}:${http.port}`, local: `https://127.0.0.1:${https.port}` } });
      });
      const reports: Record<string, unknown>[] = [];
      page.on('console', (message) => void (message.text().startsWith(REPORT) && reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
      await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
      await openBoard(page);
      await taskRow(page, 't1').getByRole('button').first().click();
      await expect(taskCard(page, 't1').locator('[data-task-markdown] iframe')).toHaveCount(1, { timeout: 15_000 });
      await expect.poll(() => reports.length, { timeout: 30_000 }).toBe(1);
      const report = reports[0] as Record<string, string | string[]>;
      test.info().annotations.push({ type: 'what a block reached from the app’s card', description: JSON.stringify(report) });
      expect(report.origin).toBe('null');
      expect(report.appBridge).toBe('gave undefined');
      for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
      expect(report.https, 'the public web over https').toBe('answered 200 ok');
      expect(report.http, 'plain http, refused by the frame’s policy').toMatch(/^failed: /);
      expect(report.local, 'the rig’s server by its loopback address, refused by main’s filter').toMatch(/^failed: /);
      expect(http.paths).toEqual([]);
      expect(https.paths.filter((path) => path !== '/favicon.ico')).toEqual(['/ok']);
    } finally {
      await https.close();
      await http.close();
      rmSync(hookDir, { recursive: true, force: true });
    }
  });

  // The question sheet's C9, M2 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M2's Proves; L2, L3, L5, L6, L7;
  // Q1): an option's HTML preview in the side sheet, over a record the case seeds as the pin's `two-surfaces` session's.
  // It runs in B7's sealed frame part at a token of main's (`layout.sealedFrame`); what it could reach is judged where its
  // requests would arrive (the rig's https server under a public name, the control; its plain http server; the https
  // server by its loopback address); what it opened is the e2e's seam log of openings and the windows main holds.
  const htmlSheet = async (c: Case, questions: Record<string, unknown>[]) => {
    await wideWindows(c);
    seedRecord(c.maws.sminosHome, 'two-surfaces', 'before', undefined, (state) => ({ ...state, questions, nextId: questions.length + 1 }));
    await expect.poll(() => sheetItems(c.page, c.sid), { timeout: 15_000 }).toContain('q1');
    await (await look.sheetWaitingRow(c.page, c.appId)).click();
    const sheet = sheetOf(c.page);
    await expect(sheet.locator('[data-sheet-question="q1"]')).toBeVisible({ timeout: 10_000 });
    return sheet;
  };
  const previewIn = (sheet: Locator, id = 'q1') => sheet.locator(`[data-sheet-question="${id}"] [data-sheet-preview]`);
  const contentHeight = (frame: Locator) => frame.contentFrame().locator('html').evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height));
  const TOKEN_URL = /^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/;

  // L2 and Q1 for one mockup's frame: its own script drew what only it draws; the frame is as tall as its content; its own
  // style is applied after the part's (its font, its title) and its text is in the app's `--fg`
  const mockupRuns = async (page: Page, frame: Locator, mockup: keyof typeof MOCKUP_RAN) => {
    await expect(frame.contentFrame().locator(MOCKUP_RAN[mockup]).first()).toBeAttached({ timeout: 15_000 });
    await expect.poll(async () => (await frameHeight(frame)) === (await contentHeight(frame)), { timeout: 5_000, message: `${mockup}: as tall as its content` }).toBe(true);
    expect(await frameHeight(frame)).toBeGreaterThan(100);
    const colors = await frameColors(page);
    const inside = await frame.contentFrame().locator('body').evaluate((body) => ({ font: getComputedStyle(body).fontFamily, color: getComputedStyle(body).color, title: document.title }));
    expect(inside.font, `${mockup}: its own font`).toContain('Segoe UI');
    expect(inside.font.replaceAll(' ', '')).not.toBe(colors.font.replaceAll(' ', ''));
    expect(inside.color, `${mockup}: in the app’s --fg`).toBe(colors.fg);
    expect(MOCKUP_TITLES).toContain(inside.title);
    await frameDrawn(frame, mockup);
  };

  test('the question sheet’s HTML previews: each of the three mockups runs in a frame under the options, in the app’s colors with its own style over the part’s, as tall as its content and its script run; picking another makes its frame anew; a Markdown preview and the context draw their blocks as text; a card scrolled away and back holds a frame newly minted (C9: L2, L6, L7, Q1)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: sheetDoor() });
    const { page } = c;
    const sheet = await htmlSheet(c, [settingsQuestion(1), dashboardQuestion(2), ...Array.from({ length: 8 }, (_, i) => longQuestion(i + 3))]);
    const frame = previewIn(sheet).locator('iframe');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect(previewIn(sheet)).toHaveAttribute('data-sheet-preview', 'Sidebar');
    await expect(frame).toHaveAttribute('src', TOKEN_URL);
    await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    const [optionsBox, previewBox] = [(await sheet.locator('[data-sheet-question="q1"]').getByRole('radiogroup').boundingBox())!, (await previewIn(sheet).boundingBox())!];
    expect(previewBox.y, 'the preview under the options').toBeGreaterThanOrEqual(optionsBox.y + optionsBox.height);
    await mockupRuns(page, frame, 'sidebar');
    // the second question's mockup
    await sheet.locator('[data-sheet-question="q2"]').scrollIntoViewIfNeeded();
    await expect(previewIn(sheet, 'q2')).toHaveAttribute('data-sheet-preview', 'Chart first');
    await expect(previewIn(sheet, 'q2').locator('iframe')).toHaveCount(1, { timeout: 15_000 });
    await mockupRuns(page, previewIn(sheet, 'q2').locator('iframe'), 'dashboard');
    // pointing at the other option changes nothing; picking it makes its frame anew, under a new token
    const q1 = sheet.locator('[data-sheet-question="q1"]');
    await q1.scrollIntoViewIfNeeded();
    const first = await frame.getAttribute('src');
    await q1.getByRole('radio', { name: /^Tabs/ }).hover();
    await page.waitForTimeout(500);
    await expect(frame).toHaveAttribute('src', first!);
    await q1.getByRole('radio', { name: /^Tabs/ }).click();
    await expect(previewIn(sheet)).toHaveAttribute('data-sheet-preview', 'Tabs');
    await expect(frame).not.toHaveAttribute('src', first!, { timeout: 10_000 });
    await mockupRuns(page, frame, 'tabs');
    // L7: a Markdown preview and the context hold their blocks as text
    await q1.getByRole('radio', { name: /^Keep/ }).click();
    await expect(previewIn(sheet)).toContainText(MARKDOWN_BLOCK);
    await expect(q1).toContainText('<div id="context-block">');
    expect(await page.locator('#markdown-block, #context-block').count()).toBe(0);
    await expect(previewIn(sheet).locator('iframe')).toHaveCount(0);
    // back on a mockup by a press, as the live scenes take their picture: read the moment its script has run, then drawn
    // whole, its window at its place's height and its lowest line painted (the live scene's picture, a strip of 16 px)
    await q1.getByRole('radio', { name: /^Sidebar/ }).click();
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect(frame.contentFrame().locator(MOCKUP_RAN.sidebar).first()).toBeAttached({ timeout: 15_000 });
    const atOnce = { reading: await frameReading(frame), ink: (await lowestLineInk(frame)).ink };
    await test.info().attach('c9-repick-at-once', { body: await previewIn(sheet).screenshot({ animations: 'disabled', caret: 'hide' }), contentType: 'image/png' });
    const drawn = await frameDrawn(frame, 'Sidebar picked again', { whole: true });
    await test.info().attach('c9-repick-drawn', { body: await previewIn(sheet).screenshot({ animations: 'disabled', caret: 'hide' }), contentType: 'image/png' });
    test.info().annotations.push({ type: 'C9: a re-picked frame, at once and drawn', description: JSON.stringify({ atOnce, drawn }) });
    // L6: scrolled well away the frame is unmounted, and back it is made again under a new token
    const before = await frame.getAttribute('src');
    await sheet.locator('[data-sheet-question="q10"]').scrollIntoViewIfNeeded();
    await expect(frame).toHaveCount(0, { timeout: 10_000 });
    await q1.scrollIntoViewIfNeeded();
    await expect(frame).toHaveCount(1, { timeout: 10_000 });
    await expect(frame).toHaveAttribute('src', TOKEN_URL);
    await expect(frame).not.toHaveAttribute('src', before!);
    await mockupRuns(page, frame, 'sidebar');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // MAWS issue 1123 (C9's E11): the sheet in place, on the Overview's card, tells its card whether it is on screen, as the
  // side sheet does. Under the switches Playwright's Electron loader adds, a hidden or minimized window's document may
  // still read visible (e2e/support/connector-scene.ts), so the case gives the document the hiding Chromium gives it: its
  // `hidden` and its `visibilitychange`.
  test('the question sheet’s in-place card: its HTML preview on the Overview stops while the window is hidden, and is made again under a new token when it shows (#1123)', async () => {
    test.setTimeout(120_000);
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: sheetDoor() });
    const { page } = c;
    await wideWindows(c);
    seedRecord(c.maws.sminosHome, 'two-surfaces', 'before', undefined, (state) => ({ ...state, questions: [settingsQuestion(1)], nextId: 2 }));
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toContain('q1');
    await c.maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
    const overview = main(page).getByRole('dialog', { name: 'Overview' });
    const card = overview.locator(`[data-card="${await addressed(page, c.appId)}"] [data-sheet-in-place] [data-sheet-question="q1"]`);
    await expect(card).toBeVisible({ timeout: 15_000 });
    await card.getByRole('button', { expanded: false }).first().click(); // the compact card, folded to its line, opened
    const frame = card.locator('[data-sheet-preview] iframe');
    await expect(frame).toHaveCount(1, { timeout: 15_000 });
    await expect(frame).toHaveAttribute('src', TOKEN_URL);
    await expect(frame.contentFrame().locator(MOCKUP_RAN.sidebar).first()).toBeAttached({ timeout: 15_000 });
    const first = await frame.getAttribute('src');
    const hide = (hidden: boolean) =>
      page.evaluate((hidden) => {
        if (hidden) Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        else delete (document as { hidden?: unknown }).hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      }, hidden);
    await hide(true);
    await expect(frame, 'no frame while the window is hidden').toHaveCount(0, { timeout: 10_000 });
    await expect(card.locator('[data-sheet-preview]'), 'the preview’s place kept').toHaveAttribute('data-sheet-preview', 'Sidebar');
    await hide(false);
    await expect(frame).toHaveCount(1, { timeout: 10_000 });
    await expect(frame).toHaveAttribute('src', TOKEN_URL);
    await expect(frame).not.toHaveAttribute('src', first!);
    await expect(frame.contentFrame().locator(MOCKUP_RAN.sidebar).first()).toBeAttached({ timeout: 15_000 });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the question sheet’s HTML preview, the seal from a card: the frame reaches the public web over https and nothing of the app; its loopback fetch is refused by main and its plain http by its policy; one press on a web link opens it once in the browser, and the other links, an unasked post and a second post after the press open nothing (C9: L3, L5)', async () => {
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
      const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: (store) => ({ ...sheetDoor()(store), MAWS_E2E_OPEN_LOG: openLog }), requireFirst: hook });
      const { page } = c;
      const reports: Record<string, unknown>[] = [];
      page.on('console', (message) => void (message.text().startsWith(REPORT) && reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
      const openings = () => readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal '));
      const windows = () => c.maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      let again = 0;
      page.on('console', (message) => void (message.text() === AGAIN_SENT && (again += 1)));
      const sheet = await htmlSheet(c, [reportingQuestion(preview)]);
      const before = await windows();
      const frame = previewIn(sheet).locator('iframe');
      await expect(frame).toHaveCount(1, { timeout: 15_000 });
      await expect(frame).toHaveAttribute('src', TOKEN_URL);
      await expect.poll(() => reports.length, { timeout: 30_000 }).toBe(1);
      const report = reports[0] as Record<string, string | string[]>;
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
      await expect(frame).toHaveAttribute('src', TOKEN_URL);
    } finally {
      await https.close();
      await http.close();
      rmSync(hookDir, { recursive: true, force: true });
      rmSync(openLog, { force: true });
    }
  });

  // The question sheet's C9, M6 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md, M6's Proves; L1, L9; E7, E12):
  // a question's files on the side sheet's card, over a record the case seeds as the pin's `two-surfaces` session's with
  // the files' bytes in it (test/support/sheet-files.ts): a picture and a recording placed in the context, read by the
  // app's host over `sheet.body` and `sheet.file` and drawn from object URLs, and a second recording in the list. Electron
  // plays the MP4.
  test('the question sheet’s placed files: a picture placed in the context is drawn in the text from a blob: address, the recording placed beside it is a tile that plays at its press, and the recording not placed has its row, which plays too (C9: L1, L9)', async () => {
    test.setTimeout(120_000);
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: sheetDoor() });
    const { page } = c;
    await wideWindows(c);
    seedRecord(c.maws.sminosHome, 'two-surfaces', 'before', undefined, (state) => ({ ...state, questions: [placedQuestion(1, 'run.mp4')], nextId: 2 }), placedFiles());
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toContain('q1');
    await (await look.sheetWaitingRow(page, c.appId)).click();
    const card = sheetOf(page).locator('[data-sheet-question="q1"]');
    await expect(card).toBeVisible({ timeout: 10_000 });
    const context = card.locator('[data-sheet-markdown]');
    // the picture, where it stands in the text (a paragraph of its own, which Streamdown draws as the picture alone), at its own size, from an address the app made
    const picture = context.locator('[data-attached-as="placed"] img');
    await expect(picture).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(picture).toHaveAttribute('alt', PLACED.picture);
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth, image.naturalHeight]), { timeout: 10_000 }).toEqual([true, 160, 90]);
    // the placed files have no row; the recording not placed has its row, saying video
    const rows = card.locator('[data-sheet-reference]');
    await expect(rows).toHaveCount(1);
    await expect(rows).toHaveAttribute('data-sheet-reference', SHEET_MEDIA.webm.id);
    await expect(rows.getByRole('button').first()).toHaveText(/recordings\/run\.webm\s*video/);
    // the placed recording: a tile in the sentence, read at its press and played in its place from an address the app made
    const tile = context.getByRole('button', { name: `Play ${PLACED.recording}` });
    await expect(tile).toContainText('run.mp4');
    await expect(context.locator('video')).toHaveCount(0);
    // compact before its press (the owner's ruling, "Compact, own size"): at most 320 px wide, 16:9
    const box = (await tile.boundingBox())!;
    expect(box.width).toBeLessThanOrEqual(320);
    expect(box.width / box.height).toBeCloseTo(16 / 9, 1);
    await tile.click();
    const video = context.locator('video');
    await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await video.evaluate((element: HTMLVideoElement) => element.querySelectorAll('source').length)).toBe(0);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 10_000, message: 'the recording decoded' }).toBeGreaterThanOrEqual(2);
    await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000, message: 'the recording plays' }).toBeGreaterThan(0);
    // playing at its own size: the recording's natural width (160 px, narrower than the card), its aspect kept
    const drawn = await video.evaluate((element: HTMLVideoElement) => ({ width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height, natural: element.videoWidth, naturalHeight: element.videoHeight }));
    expect(drawn.natural).toBe(160);
    expect(Math.abs(drawn.width - drawn.natural)).toBeLessThanOrEqual(1);
    expect(drawn.width / drawn.height).toBeCloseTo(drawn.natural / drawn.naturalHeight, 1);
    // the row's recording, opened and pressed, plays in the row
    await rows.getByRole('button').first().click();
    await rows.getByRole('button', { name: 'Play run.webm' }).click();
    const inRow = rows.locator('video');
    await expect(inRow).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect.poll(() => inRow.evaluate((element: HTMLVideoElement) => element.readyState), { timeout: 10_000, message: 'the row’s recording decoded' }).toBeGreaterThanOrEqual(2);
    await test.info().attach('c9-placed-files', { body: await card.screenshot({ animations: 'disabled', caret: 'hide' }), contentType: 'image/png' });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C9, M4 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md §I7, pictures 1 to 6, and the
  // figure): the built card with two HTML previews, as the owner is shown it, each state reached by the steps of
  // e2e/support/sheet-look.ts, asserted, and attached as the look's rig takes a picture (the window at its size); and the
  // time from a pick to its frame's first height, five times a mockup, its medians attached. Every word is invented.
  test('the question sheet’s HTML previews, the built look: a wide card and a narrow one with each of two mockups picked, the same beside its options as the standing rule would draw it, in the dark theme; and the time from a pick to its frame’s first height (C9: §I7 1 to 6, E15)', async () => {
    test.setTimeout(300_000);
    // the pictures go to the owner: the machine's name an invented one, not the runner's
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: (store) => ({ ...sheetDoor()(store), MAWS_MACHINE_NAME: 'studio' }) });
    const { page, maws } = c;
    await htmlSheet(c, look.htmlLookQuestions());
    await look.asTheRigDraws(maws);
    await look.closeNotices(page);
    const picture = async (name: string) => test.info().attach(name, { body: await look.lookShot(page), contentType: 'image/png' });

    // 1 and 2: a wide card, the first option picked, then the second
    await look.cardWidth(page, 'q1', 'wide');
    await look.pickOption(page, 'q1', 'Sidebar');
    await look.mockupShown(page, 'q1', 'Sidebar');
    await picture('c9-1-wide-sidebar');
    await look.pickOption(page, 'q1', 'Tabs');
    await look.mockupShown(page, 'q1', 'Tabs');
    await picture('c9-2-wide-tabs');
    // 3 and 4: the same on a narrow card
    await look.cardWidth(page, 'q1', 'narrow');
    await look.pickOption(page, 'q1', 'Sidebar');
    await look.mockupShown(page, 'q1', 'Sidebar');
    await picture('c9-3-narrow-sidebar');
    await look.pickOption(page, 'q1', 'Tabs');
    await look.mockupShown(page, 'q1', 'Tabs');
    await picture('c9-4-narrow-tabs');
    // 5: picture 1 with the preview beside the options, as the standing rule would draw it (set in the page alone)
    await look.cardWidth(page, 'q1', 'wide');
    await look.pickOption(page, 'q1', 'Sidebar');
    await look.previewBeside(page, 'q1', true);
    await look.mockupShown(page, 'q1', 'Sidebar', { beside: true });
    await picture('c9-5-wide-sidebar-beside');
    await look.previewBeside(page, 'q1', false);
    await look.mockupShown(page, 'q1', 'Sidebar');
    // 6: picture 1 in the dark theme, its frame made again for the theme's colors
    const light = await previewIn(sheetOf(page)).locator('iframe').getAttribute('src');
    await look.themeOf(maws, 'dark');
    await expect(previewIn(sheetOf(page)).locator('iframe')).not.toHaveAttribute('src', light!, { timeout: 15_000 });
    await look.mockupShown(page, 'q1', 'Sidebar');
    const colors = await frameColors(page);
    expect(await previewIn(sheetOf(page)).locator('iframe').contentFrame().locator('body').evaluate((body) => getComputedStyle(body).color), 'the mockup’s text in the dark theme’s --fg').toBe(colors.fg);
    await picture('c9-6-wide-sidebar-dark');
    await look.themeOf(maws, 'light');

    // the figure: from a pick to its frame's first height, each mockup five times, on the timing question's card
    await look.cardWidth(page, 'q3', 'wide');
    await look.mockupShown(page, 'q3', 'Sidebar');
    const figure = await frameTimes(sheetOf(page).locator('[data-sheet-question="q3"]'));
    test.info().annotations.push({ type: 'C9: from a pick to its frame’s first height in the app, ms (median of five)', description: JSON.stringify(figure) });
    await test.info().attach('c9-frame-times-app', { body: JSON.stringify(figure, null, 1), contentType: 'application/json' });
    for (const values of Object.values(figure.times)) expect(values).toHaveLength(5);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The question sheet's C9, M8 (docs/doperpowers/plans/2026-12-06-question-sheet-c9.md §I7, pictures 10 to 12, and E19):
  // the built card with a picture and a recording placed in its context and a second recording in its list (M6's seeded
  // question, test/support/sheet-files.ts), as the owner is shown it: each state reached by the steps of
  // e2e/support/sheet-look.ts, asserted, and attached as the look's rig takes a picture (the window at its size). Every
  // word and path is invented.
  test('the question sheet’s placed files, the built look: a wide card with a picture and a recording placed in its context, the recording before its press and playing, and the recording not placed with its row opened (C9: §I7 10 to 12, E19)', async () => {
    test.setTimeout(180_000);
    // the pictures go to the owner: the machine's name an invented one, not the runner's
    const c = await begin(undefined, undefined, { sid: fixtureSession('two-surfaces'), env: (store) => ({ ...sheetDoor()(store), MAWS_MACHINE_NAME: 'studio' }) });
    const { page, maws } = c;
    await wideWindows(c);
    // its files where the record says they are, so no row reads as changed since asked
    const question = onDisk(placedQuestion(1, 'run.mp4'), join(c.maws.sminosHome, 'c9-look-work'));
    seedRecord(c.maws.sminosHome, 'two-surfaces', 'before', undefined, (state) => ({ ...state, questions: [question], nextId: 2 }), placedFiles());
    await expect.poll(() => sheetItems(page, c.sid), { timeout: 15_000 }).toContain('q1');
    await (await look.sheetWaitingRow(page, c.appId)).click();
    await expect(look.cardOf(page, 'q1')).toBeVisible({ timeout: 10_000 });
    await look.asTheRigDraws(maws);
    await look.closeNotices(page);
    const picture = async (name: string) => test.info().attach(name, { body: await look.lookShot(page), contentType: 'image/png' });

    // 10: a wide card, the picture in the text and the recording a tile where each was placed
    await look.cardWidth(page, 'q1', 'wide');
    await look.placedAtRest(page, 'q1');
    await picture('c9-10-wide-placed');
    // 11: the recording pressed, playing in its place
    await look.placedPlaying(page, 'q1');
    await picture('c9-11-wide-playing');
    // 12: the recording not placed, its row opened
    await look.listedOpened(page, 'q1');
    await picture('c9-12-wide-row-opened');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B6, M5 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md §28; F.g, F.h; K26 to
  // K28; W19): Reopen on a closed card over the stand-in staged with the pin's reopen steps. A line must be the step's
  // own, so each case seeds the step's `before` and reopens the task its line names.
  const reasonOf = (page: Page, id: string) => taskCard(page, id).getByLabel(`Your reason to reopen ${id}`, { exact: true });

  test('the Task Board’s Reopen: a done task reopened with a reason hands the door one line, and within two seconds it is under Open, its card the open card with the reopen in its history; an answer the door gave `open` leaves the list’s note (B6: F.g; K26 to K28)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'reopen-a-done' }) });
    const { page } = c;
    const board = boardOf(c);
    // t1 seen: a closed card drawn from the closed list is never current (Q5), so a seen for it would go only once its
    // own read landed, and would meet the staged step first
    board.changed('reopen-a-done', 'before', 4, (tasks) => void Object.assign(tasks.t1!, { seenSeq: tasks.t1!.agentSeq }));
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await expect(taskRow(page, 't1')).toBeVisible({ timeout: 10_000 });
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(taskCard(page, 't1').locator('[data-task-closing="done"] + p')).toHaveText('It is kept for 30 days.');
    await expect(reasonOf(page, 't1')).toHaveAttribute('placeholder', 'Why you reopen it (optional)');

    board.stageOn('reopen-a-done', 't1');
    await reasonOf(page, 't1').fill('the console still asks for a login');
    await cardButton(page, 't1', 'Reopen').click();
    const by = Date.now() + 2_000;
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(1);
    expect(board.acts()[0]!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(lineOf(board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'reopen', task: 't1', revision: 2, text: 'the console still asks for a login' });
    await expect(boardPage(page).getByRole('tab', { name: /Open/ })).toHaveText('Open2', { timeout: Math.max(1, by - Date.now()) }); // under Open, with t2
    await expect(cardButton(page, 't1', 'Done')).toBeVisible({ timeout: 10_000 });
    expect(board.task('t1').state).toBe('open');
    const reopened = taskCard(page, 't1').locator('[data-task-event]').last();
    await expect(reopened).toContainText('reopened it');
    await expect(reopened).toContainText('the console still asks for a login');
    await expect(taskRow(page, 't1'), 'gone from the closed tasks').toHaveCount(0, { timeout: 5_000 });
    await boardPage(page).getByRole('tab', { name: /Open/ }).click();
    await expect(taskRow(page, 't1')).toBeVisible();

    // the same task closed again as the card reads it at revision 3, which the door finds open: the list's note (K28)
    board.changed('reopen-open', 'before', 9, (tasks) => void Object.assign(tasks.t1!, { state: 'done', closed: (tasks.t1!.reopens as { was: unknown }[])[0]!.was, seenSeq: tasks.t1!.agentSeq }));
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await expect(cardButton(page, 't1', 'Reopen')).toBeVisible({ timeout: 10_000 });
    board.stageOn('reopen-open', 't1');
    await cardButton(page, 't1', 'Reopen').click();
    await expect(boardPage(page).locator('[data-task-second="t1"]')).toHaveText('t1 was already reopened', { timeout: 10_000 });
    expect(lineOf(board.acts().at(-1)!)).toMatchObject({ act: 'reopen', task: 't1', revision: 3, text: '' });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s Reopen of a withdrawn task: the withdrawal with its reason before the reopen in its history (B6: K27)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'reopen-a-withdrawn' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2').locator('[data-task-closing="withdrawn"]')).toContainText('Withdrawn by its session', { timeout: 10_000 });
    board.stageOn('reopen-a-withdrawn', 't2');
    await reasonOf(page, 't2').fill('it is needed after all'); // the pin's step carries this reason
    await cardButton(page, 't2', 'Reopen').click();
    await expect(cardButton(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
    expect(lineOf(board.acts().at(-1)!)).toMatchObject({ act: 'reopen', task: 't2', revision: 1, text: 'it is needed after all' });
    const events = taskCard(page, 't2').locator('[data-task-event]');
    await expect(events).toHaveCount(2);
    await expect(events.nth(0)).toHaveAttribute('data-task-event', 'withdrawn');
    await expect(events.nth(0)).toContainText('not needed after all');
    await expect(events.nth(1)).toContainText('reopened it');
    await expect(events.nth(1)).toContainText('it is needed after all');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board over a sminos older than the set’s version 6: a closed card offers no Reopen and the door is handed none (B6: F.h; W18)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'reopen-a-declined', set: 5 }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2').locator('[data-task-closing="declined"]')).toBeVisible({ timeout: 10_000 });
    await expect(taskCard(page, 't2').locator('[data-task-closing="declined"] + p')).toHaveText('It is kept for 30 days.');
    await expect.poll(() => board.heard().filter((call) => call.argv.join(' ') === 'task list --json').length, { timeout: 15_000 }).toBeGreaterThan(1); // a read since the card was drawn
    await expect(cardButton(page, 't2', 'Reopen')).toHaveCount(0);
    await expect(taskCard(page, 't2').locator('input, textarea')).toHaveCount(0);
    expect(board.acts().filter((call) => call.stdin.includes('reopen'))).toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B6, M6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6's Decisions; F.j):
  // the app's pictures of the built board for the owner's eye, each wide (a 1440 px window: the list at its 340 px beside
  // the card) and narrow (a 1000 px window: the board under its 900 px beside the sidebar, the list alone and a card in its
  // place). The toolbar with a filter chosen and the sort's menu open, and with long chosen values; the rows with their
  // times and what a view hides; a card's head with both times; a closed card with a reason typed and the reopened card's
  // history; a board over an older sminos. Each is written under the run's output directory, in `b6-pictures/`, which the
  // gate keeps with the run's reports (gate.yml's e2e upload, under --evidence or a failure); none is committed. What a
  // picture shows is asserted before it is taken.
  const b6Picture = async (page: Page, name: string) => void (await page.screenshot({ path: join(test.info().project.outputDir, 'b6-pictures', `app-${name}.png`), animations: 'disabled', caret: 'hide' }));
  const narrowWindows = (c: Case) => c.maws.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(1000, 900)));
  /** The toolbar's two rows as drawn (K19, the owner's ruling of 2026-12-02; test/support/task-toolbar.ts). */
  async function toolbarTwoRows(page: Page): Promise<void> {
    expect(toolbarRowsProblems(await boardToolbar(page).evaluate(drawnToolbar)), 'the toolbar’s two rows (K19)').toEqual([]);
  }
  /** The board left and opened again from its row: the list, no task chosen. */
  async function listAlone(page: Page): Promise<void> {
    await backToTabs(page);
    await openBoard(page);
    await expect(boardPage(page).locator('[data-task-card]')).toHaveCount(0);
  }

  test('the Task Board’s pictures for the owner: the toolbar with a filter and the sort’s menu, the rows with their times and what the view hides, a card’s head, and long chosen values and the Closed tab’s sort at the list’s 340 px in two rows, wide and narrow (B6: F.j)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current' }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    seedBoard(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect(taskRow(page, 't3')).toBeVisible({ timeout: 10_000 });
    await chooseView(page, 'class', 'Needed');
    await expect.poll(() => boardRowIds(page)).toEqual(['t3', 't2']);
    await expect(boardPage(page).locator('[data-task-hidden]')).toHaveText('2 of 4 shown□2 blocking hiddenShow all');
    await taskRow(page, 't3').getByRole('button').first().click();
    await expect(taskRow(page, 't3').locator('[data-task-changed]')).toHaveText(/^updated \d+m$/);
    await expect(taskCard(page, 't3').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL_TIME} · Updated ${FULL_TIME}$`), { timeout: 10_000 });
    await viewControl(page, 'sort').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await b6Picture(page, '1-wide-toolbar-filter-and-sort-menu');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await b6Picture(page, '2-wide-rows-times-hidden-and-card-head');

    // narrow: the chosen card in the list's place, then the list alone with the view as left
    await narrowWindows(c);
    await expect(boardPage(page).locator('[data-task-board]')).not.toHaveAttribute('data-task-board', 'wide', { timeout: 10_000 });
    await expect(taskCard(page, 't3').locator('[data-task-times]')).toBeVisible();
    await b6Picture(page, '3-narrow-card-head');
    await listAlone(page);
    await expect.poll(() => boardRowIds(page)).toEqual(['t3', 't2']);
    await toolbarTwoRows(page);
    await viewControl(page, 'sort').click();
    await expect(page.getByRole('menu')).toBeVisible();
    await b6Picture(page, '1-narrow-toolbar-filter-and-sort-menu');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await b6Picture(page, '2-narrow-rows-times-and-hidden');

    // long chosen values: the harbour asker's project and t3's tag given long names, chosen with the longest sort
    const LONG = { project: 'harbour-office-north-quayside', tag: 'quarterly-compliance-review' };
    board.targets(BOARD_RUNNING, { [HARBOUR_ASKER]: { state: 'running', project_name: LONG.project } });
    const store = JSON.parse(board.bytes()) as { seq: number; tasks: Record<string, Record<string, unknown>> };
    Object.assign(store.tasks.t3!, { tags: [LONG.tag] });
    store.seq += 1;
    board.put(JSON.stringify(store, null, 1));
    await wideWindows(c);
    await expect(taskRow(page, 't3')).toContainText(LONG.project, { timeout: 10_000 });
    await chooseView(page, 'project', LONG.project);
    await chooseView(page, 'tag', LONG.tag);
    await chooseView(page, 'sort', 'Recently updated');
    await expect.poll(() => boardRowIds(page)).toEqual(['t3']);
    await expect(viewControl(page, 'project')).toHaveAccessibleName(`Project: ${LONG.project}`);
    await expect(viewControl(page, 'tag')).toHaveAccessibleName(`Tag: ${LONG.tag}`);
    await toolbarTwoRows(page);
    await expect(viewControl(page, 'project')).toHaveAttribute('title', LONG.project);
    await expect(viewControl(page, 'tag')).toHaveAttribute('title', LONG.tag);
    await expect(viewControl(page, 'sort')).toHaveAttribute('title', 'Sort: Recently updated');
    await taskRow(page, 't3').getByRole('button').first().click();
    await expect(taskCard(page, 't3')).toBeVisible({ timeout: 10_000 });
    await b6Picture(page, '4-wide-340px-long-chosen-values');
    // the Closed tab's own toolbar: its filters as they stand, its sort "Recently closed"
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await expect(viewControl(page, 'sort')).toHaveText('Sort: Recently closed');
    await toolbarTwoRows(page);
    await b6Picture(page, '4-wide-340px-closed-tab-sort');
    await narrowWindows(c);
    await listAlone(page);
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await expect(viewControl(page, 'sort')).toHaveText('Sort: Recently closed');
    await toolbarTwoRows(page);
    await b6Picture(page, '4-narrow-closed-tab-sort');
    await boardPage(page).getByRole('tab', { name: /^Open/ }).click();
    await expect.poll(() => boardRowIds(page)).toEqual(['t3']);
    await toolbarTwoRows(page);
    await b6Picture(page, '4-narrow-long-chosen-values');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s pictures for the owner: a closed card with a reason typed, and the card once reopened, a done task’s and a withdrawn one’s, wide and narrow (B6: F.j)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'reopen-a-done' }) });
    const { page } = c;
    const board = boardOf(c);
    // t1 seen, as the Reopen cases above
    board.changed('reopen-a-done', 'before', 4, (tasks) => void Object.assign(tasks.t1!, { seenSeq: tasks.t1!.agentSeq }));
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(taskCard(page, 't1').locator('[data-task-closing="done"]')).toBeVisible({ timeout: 10_000 });
    await reasonOf(page, 't1').fill('the console still asks for a login');
    await b6Picture(page, '5-wide-closed-card-reason-typed');
    await narrowWindows(c);
    await expect(reasonOf(page, 't1')).toHaveValue('the console still asks for a login');
    await b6Picture(page, '5-narrow-closed-card-reason-typed');
    await wideWindows(c);
    board.stageOn('reopen-a-done', 't1');
    await cardButton(page, 't1', 'Reopen').click();
    await expect(cardButton(page, 't1', 'Done')).toBeVisible({ timeout: 10_000 });
    await expect(taskCard(page, 't1').locator('[data-task-event]').last()).toContainText('the console still asks for a login');
    await expect(taskRow(page, 't1'), 'the list drawn from the read the card was: t1 gone from Closed').toHaveCount(0, { timeout: 10_000 });
    await b6Picture(page, '6-wide-reopened-card-history');
    await narrowWindows(c);
    await expect(cardButton(page, 't1', 'Done')).toBeVisible();
    await b6Picture(page, '6-narrow-reopened-card-history');

    // a withdrawn task: the pin's `reopen-a-withdrawn`, its history the withdrawal with its reason, then the reopen; its
    // `seq` moved on past the store's, as every write moves it, so no read of the board takes it for an older one
    board.changed('reopen-a-withdrawn', 'before', (JSON.parse(board.bytes()) as { seq: number }).seq + 1, () => undefined);
    await wideWindows(c);
    await listAlone(page);
    await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2').locator('[data-task-closing="withdrawn"]')).toBeVisible({ timeout: 10_000 });
    board.stageOn('reopen-a-withdrawn', 't2');
    await reasonOf(page, 't2').fill('it is needed after all'); // the pin's step carries this reason
    await cardButton(page, 't2', 'Reopen').click();
    await expect(cardButton(page, 't2', 'Done')).toBeVisible({ timeout: 10_000 });
    await expect(taskCard(page, 't2').locator('[data-task-event]')).toHaveCount(2);
    await b6Picture(page, '7-wide-reopened-withdrawn-history');
    await narrowWindows(c);
    await expect(taskCard(page, 't2').locator('[data-task-event="withdrawn"]')).toBeVisible();
    await b6Picture(page, '7-narrow-reopened-withdrawn-history');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s pictures for the owner: a board over a sminos older than the set’s version 6, wide and narrow (B6: F.j)', async () => {
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current', set: 5 }) });
    const { page } = c;
    await wideWindows(c);
    boardOf(c).changed('done-current', 'before', 4, (tasks) => {
      Object.assign(tasks.t1!, { createdAt: ago(120 * MINUTE), updatedAt: ago(5 * MINUTE), reopens: [{ seq: 2, at: ago(6 * MINUTE), text: 'the console still asks for a login', was: { how: 'done', seq: 1, at: ago(60 * MINUTE), text: 'logged in' } }] });
      Object.assign(tasks.t2!, { createdAt: ago(180 * MINUTE), updatedAt: ago(30 * MINUTE) });
    });
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2').locator('[data-task-times]')).toHaveText(new RegExp(`^Created ${FULL_TIME}$`), { timeout: 10_000 });
    await expect(boardPage(page).locator('[data-task-changed]')).toHaveCount(0);
    await b6Picture(page, '8-wide-older-sminos');
    await narrowWindows(c);
    await expect(taskCard(page, 't2').locator('[data-task-times]')).toBeVisible();
    await b6Picture(page, '8-narrow-older-sminos-card');
    await listAlone(page);
    await expect(taskRow(page, 't1')).toBeVisible();
    await b6Picture(page, '8-narrow-older-sminos-list');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B7, M8 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8's Decisions; Z.o): the
  // app's pictures of the built files, frames and attaching for the owner's eye, each wide (a 1440 px window: the list
  // beside the card) and narrow (a 1000 px window: the card in the list's place), in the light theme, and the frame in the
  // dark one too. Each is written under the run's output directory, in `b7-pictures/`, named by surface, width, theme and
  // subject, which the gate keeps with the run's reports (gate.yml's e2e upload, under --evidence or a failure); none is
  // committed. What a picture shows is asserted before it is taken.
  const b7Picture = (page: Page, width: 'wide' | 'narrow', look: 'light' | 'dark', subject: string) =>
    page.screenshot({ path: join(test.info().project.outputDir, 'b7-pictures', `app-${width}-${look}-${subject}.png`), animations: 'disabled', caret: 'hide' });
  // the root's theme set (C1's signal, which every frame follows)
  const rootTheme = (page: Page, name: 'light' | 'dark') => page.evaluate((next) => void (document.documentElement.dataset.theme = next), name);
  const sizedTo = (c: Case, width: 'wide' | 'narrow') => (width === 'wide' ? wideWindows(c) : narrowWindows(c));

  test('the Task Board’s pictures for the owner: a body with a picture between two steps, a frame and a coloured word in both themes; the row of unplaced files; a picture at full size; a video’s tile and the video playing; a comment’s and a done’s files; a file that can’t be shown and a block not run, wide and narrow (B7: Z.o)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'done-current', set: 7 }) });
    const { page } = c;
    await wideWindows(c);
    const picture = media('console.png');
    const after = media('console.png', 'after.png'); // the same bytes under a second name: a second thumbnail in the row
    const run = media('run.mp4');
    const gone = { id: 'f'.repeat(64), name: 'gone.png', kind: 'image/png', bytes: 512 };
    storeWithFiles(boardHome(c.store), [picture, run], (tasks) => {
      Object.assign(tasks.t1!, {
        body: PICTURES_BODY,
        files: [fileRecordOf(picture), fileRecordOf(after), fileRecordOf(run)],
        comments: [{ at: '2026-11-27T16:05:00.000Z', by: { agent: null, alias: 'importer', session: BOARD_ASKER }, files: [fileRecordOf(picture)], n: 1, outcome: null, seq: 2, text: 'the page after step 2' }],
      });
      Object.assign(tasks.t2!, { body: ['Thirteen blocks: the last is not run.', '', ...Array.from({ length: 13 }, (_, i) => [smallBlock(i + 1), '']).flat()].join('\n'), files: [gone] });
      tasks.t3 = { ...tasks.t2!, id: 't3', title: 'Proof of the rotation', state: 'done', body: '', files: [], closed: { at: '2026-11-27T16:10:00.000Z', how: 'done', seq: 3, text: 'rotated' }, outcomes: [{ at: '2026-11-27T16:10:00.000Z', endedLine: null, files: [fileRecordOf(picture)], form: 3, key: 't3.1', kind: 'done', revision: 1, send: null, seq: 3, shown: null, text: 'rotated', wake: false }] };
    });
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    const body = (id: string) => taskCard(page, id).locator('[data-task-markdown]');
    const attached = (id: string) => taskCard(page, id).getByRole('group', { name: 'Attached' });
    const scheme = (frame: Locator) => frame.contentFrame().locator('body').evaluate((element) => getComputedStyle(element).colorScheme);
    for (const width of ['wide', 'narrow'] as const) {
      // the card chosen wide, so a narrow window draws it in the list's place
      await wideWindows(c);
      await boardPage(page).getByRole('tab', { name: /^Open/ }).click();
      await taskRow(page, 't1').getByRole('button').first().click();
      await sizedTo(c, width);
      await rootTheme(page, 'light'); // whatever the desktop's own appearance
      const frame = body('t1').locator('iframe');
      await expect(body('t1').locator('li').first().locator('[data-attached-as="placed"] img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
      await expect(frame).toHaveCount(1, { timeout: 15_000 });
      await expect.poll(() => frame.evaluate((element) => Math.round(element.getBoundingClientRect().height)), { timeout: 10_000 }).toBeGreaterThan(40);
      await expect(frame.contentFrame().locator('table')).toContainText('rotated');
      await expect(body('t1').locator('p span[style]')).toHaveText('active');
      await expect.poll(() => scheme(frame), { timeout: 10_000 }).toBe('light');
      await body('t1').locator('li').first().scrollIntoViewIfNeeded();
      await b7Picture(page, width, 'light', '1-body-picture-frame-word');
      // the frame made again in the dark theme, in its colours
      const lightSrc = await frame.getAttribute('src');
      await rootTheme(page, 'dark');
      await expect(frame).not.toHaveAttribute('src', lightSrc!, { timeout: 10_000 });
      await expect(frame.contentFrame().locator('table')).toContainText('rotated', { timeout: 10_000 });
      await expect.poll(() => scheme(frame), { timeout: 10_000 }).toBe('dark');
      await b7Picture(page, width, 'dark', '1-body-picture-frame-word');
      await rootTheme(page, 'light');
      await expect.poll(() => scheme(frame), { timeout: 10_000 }).toBe('light');

      // the row of unplaced files under Attached, a second picture and the video's tile; the video pressed, playing
      await expect(attached('t1').locator('[data-attached-file]')).toHaveCount(2);
      await expect(attached('t1').locator(`[data-attached-file="${after.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
      const tile = attached('t1').getByRole('button', { name: 'Play run.mp4' });
      await tile.scrollIntoViewIfNeeded();
      await b7Picture(page, width, 'light', '2-unplaced-row-and-video-tile');
      await tile.click();
      const video = attached('t1').locator('video');
      await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { timeout: 10_000 }).toBeGreaterThan(0);
      await b7Picture(page, width, 'light', '3-video-playing');

      // a comment's files under its words
      const comment = taskCard(page, 't1').locator('[data-task-event="agent"]');
      await expect(comment.locator(`[data-attached-file="${picture.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
      await comment.scrollIntoViewIfNeeded();
      await b7Picture(page, width, 'light', '4-comment-with-a-file');

      // the picture at full size
      const opener = body('t1').locator('li').first().getByRole('button', { name: 'the console' });
      await opener.scrollIntoViewIfNeeded();
      await opener.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('console.png');
      await expect.poll(() => dialog.locator('img').evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
      await b7Picture(page, width, 'light', '5-picture-at-full-size');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // K37 and K34 on t2: a block not run, and a file that can't be shown
      await wideWindows(c);
      await taskRow(page, 't2').getByRole('button').first().click();
      await sizedTo(c, width);
      const notRun = body('t2').locator('[data-frame-not-run]');
      await expect(notRun).toContainText('Not run here.', { timeout: 15_000 });
      await expect(body('t2').locator('iframe')).toHaveCount(12, { timeout: 15_000 });
      await expect(attached('t2').locator('[data-attached-cannot]')).toHaveText('gone.pngThis file can’t be shown here.', { timeout: 20_000 });
      await notRun.scrollIntoViewIfNeeded();
      await b7Picture(page, width, 'light', '6-block-not-run-and-file-not-shown');

      // a done's files under its closing
      await wideWindows(c);
      await boardPage(page).getByRole('tab', { name: 'Closed' }).click();
      await taskRow(page, 't3').getByRole('button').first().click();
      await sizedTo(c, width);
      const closing = taskCard(page, 't3').locator('[data-task-closing="done"]');
      await expect(closing).toContainText('rotated', { timeout: 20_000 });
      // the board laid out at its new width first, then the block scrolled to as it stands: its picture may still be
      // settling its size, which moves the block without making it again
      await expect(boardPage(page).locator('[data-task-board]')).toHaveAttribute('data-task-board', width === 'wide' ? 'wide' : 'narrow');
      await expect(closing.locator(`[data-attached-file="${picture.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
      await expect.poll(() => closing.locator(`[data-attached-file="${picture.id}"] img`).evaluate((image: HTMLImageElement) => image.complete && image.naturalWidth > 0), { timeout: 10_000 }).toBe(true);
      await closing.evaluate((element) => element.scrollIntoView({ block: 'nearest' }));
      await b7Picture(page, width, 'light', '7-done-with-a-file');
    }
  });

  test('the Task Board’s pictures for the owner: the note field with a staged picture and a refused file, wide and narrow (B7: Z.o)', async () => {
    test.setTimeout(120_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'comment-by-the-human-with-a-file', set: 7 }) });
    const { page } = c;
    await wideWindows(c);
    const shot = pinStaged('shot.png');
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    await expect(cardButton(page, 't1', 'Attach')).toBeVisible({ timeout: 15_000 });
    await card.locator('input[type="file"]').setInputFiles([
      { name: 'shot.png', mimeType: 'image/png', buffer: shot.data },
      { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the steps, as notes') },
    ]);
    await expect(card.locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 15_000 });
    await expect(card.locator('[data-attaching-file="notes.txt"]')).toHaveAttribute('data-attaching-state', 'refused', { timeout: 15_000 });
    await expect(card.locator('[data-attaching-file="notes.txt"]')).toContainText('Not a picture or a video the board takes.');
    await noteField(page, 't1').fill('this is what I see');
    await rootTheme(page, 'light');
    for (const width of ['wide', 'narrow'] as const) {
      await sizedTo(c, width);
      // the narrow window draws the card again in the list's place, its draft kept
      await expect(card.locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 10_000 });
      await expect(card.locator('[data-attaching-file="notes.txt"]')).toHaveAttribute('data-attaching-state', 'refused');
      await expect(noteField(page, 't1')).toHaveValue('this is what I see');
      await expect(async () => noteField(page, 't1').scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
      await b7Picture(page, width, 'light', '8-note-field-staged-and-refused');
    }
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B3 M3 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, M3's Proves; C.i, Q8 to Q13,
  // N4 to N11): the task's mark on the session the task's target names, the case's session given the pin's asker's id as
  // its engine id, so the stand-in's targets move its state. What the spine holds is read with `attention.list` (bare ids,
  // as main holds them); what the window draws, on the sidebar, the tab, the Overview and the session's cards.
  const boardItems = async (c: Case) => value(await invoke(c.page, 'attention.list', undefined)).filter((entry) => entry.appSessionId === c.appId && entry.id.startsWith('board:')).map((entry) => entry.id).sort();
  const seqOf = (fixture: string, side: 'before' | 'after') => (JSON.parse(storeOf(fixture, side)!) as { seq: number }).seq;
  const sessionTab = async (c: Case) => c.page.locator(`[role="tab"][data-tab-id="session:${await addressed(c.page, c.appId)}"]`);
  const mainTabs = (page: Page) => page.locator('[role="tab"][data-tab-id]').evaluateAll((tabs) => tabs.map((tab) => `${tab.getAttribute('data-tab-id')}:${tab.getAttribute('aria-selected')}`));
  const TASK_FOR_YOU = 'Task for you';
  // The asker's row in the Attention view, or none: read there, and the Projects view back on screen, whose row these cases follow
  const underNeedsAttention = async (c: Case, count: 0 | 1) => {
    await showView(c.page, 'Attention');
    await expect(waitingRow(c.page, await addressed(c.page, c.appId), TASK_FOR_YOU), 'the asker under Needs attention').toHaveCount(count);
    await expect(listHeading(c.page, 'Needs attention')).toHaveAccessibleName(`Needs attention, ${count}`);
    await showView(c.page, 'Projects');
  };

  test('the Task Board’s mark: a blocking task on this session marks its row and tab with □ by the poll alone, stands it under Needs attention and in the counts; its Waiting for you line, its hover card’s Open and its Overview card’s Open each show the board at the task with no tab moved; done through the board, the mark goes, and a needed task marks nothing (C.i)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', side: 'after' }) });
    const { page, maws } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const row = await sidebarRow(page, { appSessionId: c.appId });
    // t1 done, t2 needed and open: the board is read (the row counts it) and nothing marks the session (N8)
    await expect(tasksRow(page).locator('[data-tasks-count="muted"]')).toHaveText('1 open task', { timeout: 30_000 });
    expect(await boardItems(c), 'a needed task marks nothing').toEqual([]);
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveCount(0);

    // t1 open and blocking again, by a replace of the store: within two seconds, by the poll alone (N4, N7)
    await row.click(); // its tab, in the focused pane
    const tab = await sessionTab(c);
    await expect(tab).toBeVisible({ timeout: 15_000 });
    board.changed('done-current', 'before', seqOf('done-current', 'after') + 1, () => {});
    await expect(row.getByRole('img', { name: TASK_FOR_YOU }), 'the tree row').toHaveText(TASK_MARK, { timeout: 2_000 });
    await expect(tab.getByRole('img', { name: TASK_FOR_YOU }), 'the tab').toHaveText(TASK_MARK);
    expect(await boardItems(c)).toEqual(['board:t1']);
    await page.mouse.move(700, 450);
    await underNeedsAttention(c, 1);
    const mark = row.getByRole('img', { name: TASK_FOR_YOU });
    await expect(mark, 'the task mark in the warning tone').toHaveClass(/\btext-warning\b/);
    await expect(mark.locator('svg')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Overview, 1 waiting', exact: true }), 'the Overview button’s count').toBeVisible();
    await expect.poll(() => badge(maws), 'the dock badge counts it').toBe('1');

    // N10: its Waiting for you card lists the task with the mark; choosing the line shows the board at that task
    const cards = await showSessionCards(page);
    const line = cards.getByRole('region', { name: 'Waiting for you', exact: true }).locator(`[data-waiting-card-line="${await addressed(page, 'board:t1')}"]`);
    await expect(line).toContainText(`${TASK_MARK}Log in to the cloud console`);
    const tabs = await mainTabs(page);
    await line.click();
    await expect(taskCard(page, 't1'), 'the board at t1').toBeVisible({ timeout: 15_000 });
    await backToTabs(page);

    // The session's other open task, needed, stands on its Tasks for you card, which does not repeat t1, with Open and Done
    // under it; a press shows the board
    // at it beside the chat, as a tab of the session at the right
    const own = cards.getByRole('region', { name: 'Tasks for you', exact: true }).getByRole('button');
    await expect(own, 'one task: its line, then Open and Done').toHaveCount(3);
    await expect(own.nth(0)).toHaveAccessibleName(/^t2 .* Needed$/);
    await expect(own.nth(1)).toHaveAccessibleName('Open');
    await expect(own.nth(2)).toHaveAccessibleName('Done');
    await own.nth(0).click();
    await expect(sideColumn(page).locator('[data-page-tab="taskBoard"] [data-task-card="t2"]'), 'the board at t2').toBeVisible({ timeout: 15_000 });
    await expect(boardPage(page)).toHaveCount(0);

    // Q12: the row's hover card names the task, and its Open shows the board at it and moves no tab
    const hoverTask = page.locator(`[data-hover-card] [data-hover-task="${await addressed(page, 'board:t1')}"]`);
    await expect(async () => {
      await page.mouse.move(700, 450);
      await row.hover();
      await expect(hoverTask).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 10_000 });
    await expect(hoverTask).toHaveAccessibleName(/^Task for you: Log in to the cloud console/);
    await hoverTask.getByRole('button', { name: 'Open', exact: true }).click();
    await expect(taskCard(page, 't1')).toBeVisible({ timeout: 15_000 });
    await backToTabs(page);
    expect(await mainTabs(page), 'no tab opened or moved').toEqual(tabs);

    // N9: the Overview card reads the mark with the task's line, whose Open shows the board at it
    await maws.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
    const overview = main(page).getByRole('dialog', { name: 'Overview' });
    const overviewCard = overview.locator(`[data-card="${await addressed(page, c.appId)}"]`);
    await expect(overviewCard.getByRole('img', { name: TASK_FOR_YOU })).toBeVisible({ timeout: 10_000 });
    await expect(overviewCard.locator('[data-board-line]')).toHaveText('t1Log in to the cloud consoleOpen');
    await overviewCard.getByRole('button', { name: 'Open t1 on the task board', exact: true }).click();
    await expect(taskCard(page, 't1')).toBeVisible({ timeout: 15_000 });
    expect(board.acts(), 'an address writes nothing (Q6)').toEqual([]);

    // done through the board: the mark, the place under Needs attention and the counts go; t2, needed, marks nothing
    await seeFirst(c, 't1');
    board.stageOn('done-current', 't1');
    await noteField(page, 't1').fill('logged in with account B');
    await cardButton(page, 't1', 'Done').click();
    await expect.poll(() => board.task('t1').state, { timeout: 10_000 }).toBe('done');
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveCount(0, { timeout: 5_000 });
    await underNeedsAttention(c, 0);
    await expect.poll(() => badge(maws)).toBe('');
    expect(await boardItems(c)).toEqual([]);
    expect(maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s mark follows the target: ended, nothing is marked and the Tasks row still counts the task; stopped, the mark and the row under Needs attention stand (C.i, N7, N8)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', targets: { state: 'ended', project_name: 'quayside' } }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const row = await sidebarRow(page, { appSessionId: c.appId });
    await expect(tasksRow(page).locator('[data-tasks-count="warning"]'), 'the Tasks row counts it').toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 30_000 });
    expect(await boardItems(c), 'an ended target marks nobody').toEqual([]);
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveCount(0);
    await underNeedsAttention(c, 0);

    // the asker stopped with no write: the page on screen reads the board every few seconds, and the mark follows
    await openBoard(page);
    board.targets(BOARD_STOPPED);
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveText(TASK_MARK, { timeout: 15_000 });
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveClass(/\btext-warning\b/);
    await underNeedsAttention(c, 1);
    expect(await boardItems(c)).toEqual(['board:t1']);
    expect(board.acts()).toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B8, M3 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3's Proves; E.i to E.k; K43 to
  // K52; L16, L19, L20, L23): Later, Defer and Move to Open in the app over the stand-in playing the set's version 8,
  // staged with the pin's defer and undefer steps. A step is met only by its own line, its key and a null wake aside, so a
  // case acts on the task and revision the step's line names; a choice no step describes (Tomorrow, Next week) is judged
  // by the line the stand-in heard, which it answers as not sent. The stand-in's date is the case's (`boardOf(c).today`).
  const boardTab = (page: Page, name: 'Open' | 'Later' | 'Closed') => boardPage(page).getByRole('tab', { name: new RegExp(`^${name}`) });
  const boardTabs = (page: Page) => boardPage(page).getByRole('tab').evaluateAll((tabs) => tabs.map((tab) => tab.textContent ?? ''));
  const deferMenu = (page: Page, id: string) => page.locator(`[data-task-defer-menu="${id}"]`);
  const deferredLine = (page: Page, id: string) => taskCard(page, id).locator('[data-task-deferred]');
  const moveToOpen = (page: Page, id: string) => deferredLine(page, id).getByRole('button', { name: 'Move to Open', exact: true });
  const deferWake = (page: Page, id: string) => deferMenu(page, id).getByRole('menuitemcheckbox', { name: 'Wake session 5eed0000 to tell it', exact: true });
  const DEFER_STALE = 'The task or its deferral changed before your Defer arrived, so nothing was applied. Look at it again, then choose Defer.';
  const UNTIL_PAST = 'That day has already come. Pick a later one.';
  const PIN_DAY = '2099-12-10'; // the day the pin's defer steps name
  // A day as the menu's and the card's words name it (B8's K45, K48), and as a row's and the history's (K47, K49)
  const dayAt = (day: string) => {
    const [year, month, date] = day.split('-').map(Number);
    return new Date(year!, month! - 1, date!).getTime();
  };
  const weekdayWords = (day: string) => dateTimeFormat(new Date(dayAt(day)).getFullYear() === new Date().getFullYear() ? { weekday: 'short', month: 'short', day: 'numeric' } : { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(dayAt(day));
  const shortDayWords = (day: string) => formatShortDate(dayAt(day), Date.now());
  // K49's line as the history's entry reads, "You" and the rest in elements of their own
  const youDeferred = (words: string) => new RegExp(`^You\\s*${words}`); // the words hold no pattern's character
  // The menu's days as the surface reads them from its clock (K45): the day after today, and the first Monday after it
  const menuDays = () => {
    const today = new Date();
    const on = (days: number) => {
      const at = new Date(today.getFullYear(), today.getMonth(), today.getDate() + days);
      return `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
    };
    return { tomorrow: on(1), nextWeek: on((8 - today.getDay()) % 7 || 7) };
  };
  async function openDeferMenu(page: Page, id: string): Promise<void> {
    await expect(cardButton(page, id, 'Defer')).toBeEnabled({ timeout: 15_000 });
    await cardButton(page, id, 'Defer').click();
    await expect(deferMenu(page, id)).toBeVisible();
  }
  /** "Pick a date…" chosen in an open menu and `day` typed in its field; nothing is pressed. */
  async function pickDay(page: Page, id: string, day: string): Promise<void> {
    await deferMenu(page, id).locator('[data-task-defer="pick"]').click();
    const field = deferMenu(page, id).getByLabel('The day it comes back', { exact: true });
    await expect(field).toBeVisible();
    await field.fill(day);
    await expect(field).toHaveValue(day);
  }
  const pickedDefer = (page: Page, id: string) => deferMenu(page, id).locator('[data-task-defer-pick]').getByRole('button', { name: 'Defer', exact: true });
  /** Defer's "Pick a date…" with `day`, then the field's "Defer". */
  async function deferTo(page: Page, id: string, day: string): Promise<void> {
    await openDeferMenu(page, id);
    await pickDay(page, id, day);
    await pickedDefer(page, id).click();
    await expect(deferMenu(page, id)).toHaveCount(0);
  }
  /** The row's acts in their order (K44), the attaching's own buttons aside. */
  const actsOrder = (page: Page, id: string) =>
    taskCard(page, id)
      .locator('[data-task-acts] button')
      .evaluateAll((buttons) => buttons.map((button) => button.textContent?.trim() ?? '').filter((name) => ['Decline', 'Defer', 'Comment', 'Done'].includes(name)));
  // B8's lines on what was handed the door: a deferral's and a Move to Open's
  const deferLines = (c: Case) => boardOf(c).acts().filter((call) => /"act":"(un)?defer"/.test(call.stdin));
  // the steps staged and not yet met (each met step's staging is removed)
  const stagedLeft = (c: Case) => readdirSync(join(boardHome(c.store), 'tasks.next')).filter((entry) => /^[0-9]+$/.test(entry)).length;

  test('the Task Board’s Later: three tabs with their counts; a deferral by a picked day sends nothing before its Defer, then the pin’s one line, and within two seconds the task is under Later with its day, its card and history saying so, the list left on Open, the note gone and the file kept; Move to Open the pin’s one line, the draft kept and the list left on Later (B8: E.i, E.j; K43 to K49, K52; L23)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'defer-to-a-day', set: 8 }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page).locator('[data-tasks-count="warning"]')).toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 30_000 });
    await openBoard(page);
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open2', 'Later0', 'Closed']);
    await boardTab(page, 'Later').click();
    await expect(boardPage(page).locator('[data-task-list-note="none-deferred"]')).toHaveText('Nothing is deferred.');
    await boardTab(page, 'Open').click();
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(cardButton(page, 't2', 'Defer')).toBeEnabled({ timeout: 15_000 });
    expect(await actsOrder(page, 't2'), 'Defer directly after Decline (K44)').toEqual(['Decline', 'Defer', 'Comment', 'Done']);
    await expect(cardButton(page, 't2', 'Decline'), 'Decline still asks for a reason').toBeDisabled();

    // the draft: a note and a picture attached (L23)
    const shot = pinStaged('shot.png');
    await taskCard(page, 't2').locator('input[type="file"]').setInputFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: shot.data }]);
    const attached = taskCard(page, 't2').locator('[data-attaching-file="shot.png"]');
    await expect(attached).toHaveAttribute('data-attaching-state', 'attached', { timeout: 15_000 });
    await noteField(page, 't2').fill('after the release');

    // the menu (K45): the file's line first, the four choices, no wake box for a running asker (K46)
    const days = menuDays();
    await openDeferMenu(page, 't2');
    await expect(deferMenu(page, 't2').locator('[data-task-files-stay]')).toHaveText('Attached files stay on the card.');
    await expect(deferMenu(page, 't2').locator('[data-task-defer]')).toHaveText([`Tomorrow${weekdayWords(days.tomorrow)}`, `Next week${weekdayWords(days.nextWeek)}`, 'Pick a date…', 'No date']);
    await expect(deferMenu(page, 't2').locator('[data-task-defer-wake]')).toHaveCount(0);
    await pickDay(page, 't2', PIN_DAY);
    await expect(deferMenu(page, 't2').getByLabel('The day it comes back', { exact: true })).toHaveAttribute('min', days.tomorrow);
    await page.waitForTimeout(1_000);
    expect(board.acts(), 'nothing sent before Defer is pressed').toEqual([]);
    board.stageOn('defer-to-a-day', 't2');
    await pickedDefer(page, 't2').click();
    const by = Date.now() + 2_000;
    const left = () => Math.max(1, by - Date.now());
    await expect.poll(() => board.acts().length, { timeout: left() }).toBe(1);
    expect(board.acts()[0]!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(lineOf(board.acts()[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't2', revision: 1, text: 'after the release', until: PIN_DAY, wake: null });
    await expect.poll(() => boardTabs(page), { timeout: left() }).toEqual(['Open1', 'Later1', 'Closed']);
    await expect(deferredLine(page, 't2'), 'its card says so (K48)').toHaveAttribute('data-task-deferred', PIN_DAY, { timeout: left() });
    expect(board.task('t2').deferred).toMatchObject({ until: PIN_DAY, text: 'after the release' });
    await expect(deferredLine(page, 't2')).toContainText(`Deferred until ${weekdayWords(PIN_DAY)}`);
    await expect(deferredLine(page, 't2')).toContainText('after the release');
    await expect(moveToOpen(page, 't2')).toBeVisible();
    const event = taskCard(page, 't2').locator('[data-task-event="deferred"]');
    await expect(event, 'K49’s line').toContainText(youDeferred(`deferred it until ${shortDayWords(PIN_DAY)}`));
    await expect(event).toContainText('after the release');
    // K52: the card stays, the list on Open with the row gone from it; L23: the note taken, the file kept
    await expect(boardTab(page, 'Open')).toHaveAttribute('aria-selected', 'true');
    await expect(taskRow(page, 't2')).toHaveCount(0);
    await expect(noteField(page, 't2')).toHaveValue('');
    await expect(attached).toHaveAttribute('data-attaching-state', 'attached');
    await expect(tasksRow(page).locator('[data-tasks-count="warning"]')).toHaveText(`${TASK_MARK}1 blocking task`);

    // Later (K47): the row with its day
    await boardTab(page, 'Later').click();
    await expect(taskRow(page, 't2').locator('[data-task-until]')).toHaveText(`until ${shortDayWords(PIN_DAY)}`);

    // Move to Open with a note typed and the file still attached: the pin's one undefer line, the draft as it was
    await noteField(page, 't2').fill('kept across the move');
    board.stageOn('undefer', 't2');
    await moveToOpen(page, 't2').click();
    const back = Date.now() + 2_000;
    await expect.poll(() => board.acts().length, { timeout: Math.max(1, back - Date.now()) }).toBe(2);
    expect(board.acts()[1]!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(lineOf(board.acts()[1]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'undefer', task: 't2' });
    expect(lineOf(board.acts()[1]!).key).not.toBe(lineOf(board.acts()[0]!).key);
    await expect.poll(() => boardTabs(page), { timeout: Math.max(1, back - Date.now()) }).toEqual(['Open2', 'Later0', 'Closed']);
    await expect(deferredLine(page, 't2')).toHaveCount(0);
    expect(board.task('t2').deferred ?? null).toBeNull();
    await expect(boardTab(page, 'Later'), 'the list stays on Later (K52)').toHaveAttribute('aria-selected', 'true');
    await expect(boardPage(page).locator('[data-task-list-note="none-deferred"]')).toBeVisible();
    await expect(noteField(page, 't2')).toHaveValue('kept across the move');
    await expect(attached).toHaveAttribute('data-attaching-state', 'attached');
    await boardTab(page, 'Open').click();
    await expect(taskRow(page, 't2')).toBeVisible();
    expect(board.acts()).toHaveLength(2);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s deferred blocking task: under Later and out of the Tasks row’s count and the asker’s mark; the wake is Defer’s own, false with the menu’s box untouched and true ticked, a Done after still the card’s; the day’s turn brings it back under Open, the count and the mark within the watch’s interval; Move to Open does at once (B8: E.i, E.j; K46, K51; L19, L22)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'defer-blocking-wake-null', set: 8, targets: BOARD_STOPPED }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const row = await sidebarRow(page, { appSessionId: c.appId });
    const blocking = tasksRow(page).locator('[data-tasks-count="warning"]');
    await expect(blocking).toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 30_000 });
    await expect(row.getByRole('img', { name: TASK_FOR_YOU }), 'the asker marked').toHaveText(TASK_MARK, { timeout: 15_000 });
    await underNeedsAttention(c, 1);
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const cardBox = taskCard(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' });
    await expect(cardBox, 'a blocking card’s box ticked by default').toBeChecked({ timeout: 15_000 });

    // the menu's own box, clear at the opening; untouched, the deferral carries false (L19)
    board.stageOn('defer-blocking-wake-null', 't1');
    await openDeferMenu(page, 't1');
    await expect(deferWake(page, 't1')).toHaveAttribute('aria-checked', 'false');
    await pickDay(page, 't1', PIN_DAY);
    await pickedDefer(page, 't1').click();
    await expect.poll(() => deferLines(c).length, { timeout: 10_000 }).toBe(1);
    expect(lineOf(deferLines(c)[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't1', revision: 1, text: '', until: PIN_DAY, wake: false });
    await expect.poll(() => boardTabs(page), { timeout: 2_000 }).toEqual(['Open1', 'Later1', 'Closed']);
    // K51: out of the Tasks row's count and the mark; the asker's row shows its own glyph again
    await expect(tasksRow(page).locator('[data-tasks-count="muted"]')).toHaveText('1 open task', { timeout: 10_000 });
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveCount(0, { timeout: 10_000 });
    await underNeedsAttention(c, 0);
    expect(await boardItems(c)).toEqual([]);
    await expect(cardBox, 'the card’s own box unmoved').toBeChecked();

    // the day's turn (L22): the stand-in's date at the day, no line sent, the page closed so the watch alone reads; the
    // Tasks row's count and the mark within the watch's interval (BOARD_WATCH.idleMs, 30 s)
    await backToTabs(page);
    const sent = board.acts().length;
    board.today(PIN_DAY);
    const turned = Date.now();
    await expect(blocking).toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 35_000 });
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveText(TASK_MARK, { timeout: Math.max(1, turned + 35_000 - Date.now()) });
    expect(await boardItems(c)).toEqual(['board:t1']);
    await openBoard(page);
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open2', 'Later0', 'Closed']);
    await expect(taskRow(page, 't1')).toBeVisible();
    // and back: the machine's own date, before the day, under Later again within the page's reading
    board.today(null);
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open1', 'Later1', 'Closed']);
    expect(board.acts().length, 'no line sent for a day').toBe(sent);
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveCount(0, { timeout: 10_000 });

    // ticked, the deferral carries true: the pin's step met again under a key of its own
    await boardTab(page, 'Later').click();
    await taskRow(page, 't1').getByRole('button').first().click();
    board.unbind();
    board.stageOn('defer-blocking-wake-null', 't1');
    await openDeferMenu(page, 't1');
    await deferWake(page, 't1').click();
    await expect(deferWake(page, 't1')).toHaveAttribute('aria-checked', 'true');
    await page.keyboard.press('Escape');
    await expect(deferMenu(page, 't1')).toHaveCount(0);
    await openDeferMenu(page, 't1');
    await expect(deferWake(page, 't1'), 'clear at each opening').toHaveAttribute('aria-checked', 'false');
    await deferWake(page, 't1').click();
    await expect(deferWake(page, 't1')).toHaveAttribute('aria-checked', 'true');
    await pickDay(page, 't1', PIN_DAY);
    await pickedDefer(page, 't1').click();
    await expect.poll(() => deferLines(c).length, { timeout: 10_000 }).toBe(2);
    expect(lineOf(deferLines(c)[1]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't1', revision: 1, text: '', until: PIN_DAY, wake: true });
    await expect.poll(() => stagedLeft(c), { timeout: 10_000, message: 'the step met by the line' }).toBe(0);
    await expect(cardBox).toBeChecked();

    // Move to Open: the pin's undefer of t1, its task left as the door leaves it (the deferral ended); within two seconds
    // under Open, counted, and the asker marked again
    board.stageOn('undefer-day-come', 't1', (task) => ({ ...task, deferred: null }));
    await expect(moveToOpen(page, 't1')).toBeEnabled({ timeout: 10_000 });
    await moveToOpen(page, 't1').click();
    const moved = Date.now() + 2_000;
    await expect.poll(() => deferLines(c).length, { timeout: Math.max(1, moved - Date.now()) }).toBe(3);
    expect(lineOf(deferLines(c)[2]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'undefer', task: 't1' });
    await expect.poll(() => boardTabs(page), { timeout: Math.max(1, moved - Date.now()) }).toEqual(['Open2', 'Later0', 'Closed']);
    await expect(blocking).toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 5_000 });
    await expect(row.getByRole('img', { name: TASK_FOR_YOU })).toHaveText(TASK_MARK, { timeout: 5_000 });

    // a Done pressed after both deferrals carries the card's box, ticked (nothing staged: judged by the line heard)
    await expect(cardBox).toBeChecked();
    await expect(cardButton(page, 't1', 'Done')).toBeEnabled({ timeout: 10_000 });
    await cardButton(page, 't1', 'Done').click();
    await expect.poll(() => board.acts().filter((call) => lineOf(call).act === 'done').length, { timeout: 10_000 }).toBe(1);
    expect(lineOf(board.acts().filter((call) => lineOf(call).act === 'done')[0]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't1', revision: 1, text: '', wake: true });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s Defer, the rest: No date failed and offered again as the same bytes, then under Later undated; an address at it opens under Later; a Done on it closes it; Tomorrow and Next week send the days the menu showed; until-past, stale and closed each said where K50 says (B8: E.j; K45, K50, K52)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'defer-no-date', set: 8 }) });
    const { page } = c;
    const board = boardOf(c);
    // two needed tasks more, the same asker's, for the choices no step describes (each left not sent)
    board.changed('defer-no-date', 'before', 3, (tasks) => {
      tasks.t3 = { ...structuredClone(tasks.t2!), id: 't3', title: 'Rotate the staging key' };
      tasks.t4 = { ...structuredClone(tasks.t2!), id: 't4', title: 'Renew the certificate' };
    });
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open4', 'Later0', 'Closed']);

    // No date, at once, failed by the door and offered again: the second line the first, byte for byte
    await taskRow(page, 't2').getByRole('button').first().click();
    board.stageOn('defer-no-date', 't2');
    board.fail(1);
    await openDeferMenu(page, 't2');
    await deferMenu(page, 't2').locator('[data-task-defer="no-date"]').click();
    await expect(taskCard(page, 't2').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
    await cardButton(page, 't2', 'Send again').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(2);
    const [first, second] = board.acts();
    expect(second!.stdin).toBe(first!.stdin);
    expect(lineOf(second!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't2', revision: 1, text: '', until: null, wake: null });
    await expect(deferredLine(page, 't2')).toHaveAttribute('data-task-deferred', '', { timeout: 10_000 });
    await expect(deferredLine(page, 't2')).toContainText('Deferred, no date');
    await expect(taskCard(page, 't2').locator('[data-task-event="deferred"]')).toContainText(youDeferred('deferred it, no date'));
    await boardTab(page, 'Later').click();
    await expect(taskRow(page, 't2').locator('[data-task-until]')).toHaveText('no date');

    // K52: an address at a deferred task opens under Later
    await boardTab(page, 'Open').click();
    await taskRow(page, 't3').getByRole('button').first().click();
    await expect(taskCard(page, 't3')).toBeVisible({ timeout: 10_000 });
    // the window's own write of its page at t3 landed first, so the address written after it is the one kept
    await expect.poll(() => storedPage(page), { timeout: 10_000 }).toEqual({ kind: 'taskBoard', task: 't3' });
    value(await invoke(page, 'layout.set', { key: 'destination', value: { version: 1, destination: { kind: 'taskBoard', task: 't2' } } }));
    await expect.poll(() => storedPage(page), { timeout: 10_000 }).toEqual({ kind: 'taskBoard', task: 't2' });
    await reloaded(page);
    await expect(taskCard(page, 't2')).toBeVisible({ timeout: 30_000 });
    await expect(boardTab(page, 'Later')).toHaveAttribute('aria-selected', 'true', { timeout: 10_000 });
    await expect(taskRow(page, 't2')).toBeVisible();

    // a Done on a deferred card closes it as from Open
    board.stageOn('done-on-a-deferred', 't2');
    await noteField(page, 't2').fill('rotated');
    await cardButton(page, 't2', 'Done').click();
    await expect(taskCard(page, 't2').locator('[data-task-closing="done"]')).toContainText('Done by you', { timeout: 10_000 });
    expect(lineOf(board.acts().at(-1)!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't2', revision: 1, text: 'rotated', wake: null });
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open3', 'Later0', 'Closed']);

    // Tomorrow and Next week: each one line, the day the menu showed beside the choice
    await boardTab(page, 'Open').click();
    for (const [id, choice] of [['t3', 'tomorrow'], ['t4', 'next-week']] as const) {
      await taskRow(page, id).getByRole('button').first().click();
      const before = board.acts().length;
      const days = menuDays();
      const day = choice === 'tomorrow' ? days.tomorrow : days.nextWeek;
      await openDeferMenu(page, id);
      await expect(deferMenu(page, id).locator(`[data-task-defer="${choice}"]`)).toHaveText(`${choice === 'tomorrow' ? 'Tomorrow' : 'Next week'}${weekdayWords(day)}`);
      await deferMenu(page, id).locator(`[data-task-defer="${choice}"]`).click();
      await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(before + 1);
      expect(lineOf(board.acts().at(-1)!), choice).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: id, revision: 1, text: '', until: day, wake: null });
      await expect(taskCard(page, id).locator('[data-task-not-sent]'), 'no step describes it').toBeVisible({ timeout: 10_000 });
    }

    // until-past, on the card (K50): a day typed before the field's earliest is the door's to refuse
    await taskRow(page, 't1').getByRole('button').first().click();
    board.stageOn('defer-until-past', 't1');
    await deferTo(page, 't1', '2026-11-26');
    await expect(taskCard(page, 't1').locator('[data-task-stale]')).toHaveText(UNTIL_PAST, { timeout: 10_000 });
    expect(lineOf(board.acts().at(-1)!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't1', revision: 1, text: '', until: '2026-11-26', wake: null });
    await expect(taskRow(page, 't1'), 'still under Open').toBeVisible();

    // stale, on the card: t1 revised from outside to revision 2, which the card reads before its Defer; the step finds 1
    const reads = board.heard().length;
    board.edit((tasks) => void (tasks.t1!.revision = 2));
    await expect.poll(() => board.heard().length, { timeout: 10_000 }).toBeGreaterThan(reads + 1);
    await page.waitForTimeout(1_000);
    // a note typed, which the deferral carries and the stale answer leaves in the field (the pin's step carries none: its
    // line is staged with this note)
    const STALE_NOTE = 'not before the audit';
    board.stageOn('defer-stale', 't1', undefined, (stdin) => stdin.replace('"text":""', `"text":${JSON.stringify(STALE_NOTE)}`));
    await noteField(page, 't1').fill(STALE_NOTE);
    await deferTo(page, 't1', PIN_DAY);
    await expect(taskCard(page, 't1').locator('[data-task-stale]')).toHaveText(DEFER_STALE, { timeout: 10_000 });
    expect(lineOf(board.acts().at(-1)!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'defer', task: 't1', revision: 2, text: STALE_NOTE, until: PIN_DAY, wake: null });
    await expect(noteField(page, 't1'), 'the note kept in the field').toHaveValue(STALE_NOTE);
    await noteField(page, 't1').fill(''); // the closed case's line, as the pin's, carries none

    // closed, at the list's head (K15): t1 at revision 2 again, which the door finds done
    const again = board.heard().length;
    board.edit((tasks) => void (tasks.t1!.revision = 2));
    await expect.poll(() => board.heard().length, { timeout: 10_000 }).toBeGreaterThan(again + 1);
    await page.waitForTimeout(1_000);
    board.stageOn('defer-closed', 't1');
    await deferTo(page, 't1', PIN_DAY);
    await expect(boardPage(page).locator('[data-task-second="t1"]')).toHaveText('t1 was already completed', { timeout: 10_000 });
    expect(lineOf(board.acts().at(-1)!)).toMatchObject({ act: 'defer', task: 't1', revision: 2, until: PIN_DAY });
    expect(board.task('t1').state).toBe('done');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The daemon this launch's main started for its profile (`mawsd run --private --dir <profile>/mawsd`, main's link to
  // the machine, the one the board's commands ride): ended by its clean stop, as a daemon restarts, and started again by
  // main's transports; its new pid once it runs
  const profileDaemon = (c: Case) => {
    const found = processesNaming(join(c.maws.userData, 'mawsd')).filter((entry) => entry.command.includes(' run --private --dir '));
    return found.length === 1 ? found[0]!.pid : null;
  };
  async function daemonRestarted(c: Case): Promise<void> {
    const pid = profileDaemon(c);
    expect(pid, 'the profile’s one mawsd').not.toBeNull();
    process.kill(pid!, 'SIGTERM');
    await expect.poll(() => profileDaemon(c), { timeout: 30_000, message: 'the daemon started again' }).not.toBe(pid);
    await expect.poll(() => profileDaemon(c), { timeout: 30_000 }).not.toBeNull();
  }

  test('the Task Board’s B8 on the present connection: Later picked and the connection dropped, its first read held, the tabs are three and the task under Later with no Defer and no Move to Open; released at 8 both are back; the daemon restarted at 7, the tabs are two, Open picked, the task under it and counted, its card drawing no deferral, and no line carries one (B8: E.i, E.k; L16, L20)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'defer-blocking-wake-null', side: 'after', set: 8, held: true }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page).locator('[data-tasks-count="muted"]'), 'the deferred blocking task not counted').toHaveText('1 open task', { timeout: 30_000 });
    await openBoard(page);
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open1', 'Later1', 'Closed']);
    await boardTab(page, 'Later').click();
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(moveToOpen(page, 't1')).toBeEnabled({ timeout: 15_000 });
    await expect(cardButton(page, 't1', 'Defer'), 'at 8 a card offers Defer').toBeEnabled();

    // dropped, and the new connection's first read held: nothing hidden, nothing offered (L16, L20)
    board.hold(true);
    await daemonRestarted(c);
    await expect(cardButton(page, 't1', 'Defer')).toHaveCount(0, { timeout: 10_000 });
    await expect(moveToOpen(page, 't1')).toHaveCount(0);
    // the new daemon tells the window the board is on once its switch answers, a moment after the link (its spine's load)
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open1', 'Later1', 'Closed']);
    await expect(boardTab(page, 'Later')).toHaveAttribute('aria-selected', 'true');
    await expect(taskRow(page, 't1')).toBeVisible();
    await expect(deferredLine(page, 't1')).toContainText(`Deferred until ${weekdayWords(PIN_DAY)}`);
    // released from a door at 8: the acts are offered again
    board.hold(false);
    await expect(moveToOpen(page, 't1')).toBeEnabled({ timeout: 20_000 });
    await expect(cardButton(page, 't1', 'Defer')).toBeEnabled();

    // the daemon restarted with the stand-in at 7, its first read held, then released
    board.hold(true);
    await daemonRestarted(c);
    board.set(7);
    await expect(cardButton(page, 't1', 'Defer')).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => boardTabs(page), { timeout: 10_000, message: 'the read drawn still carries deferrals' }).toEqual(['Open1', 'Later1', 'Closed']);
    board.hold(false);
    await expect.poll(() => boardTabs(page), { timeout: 20_000 }).toEqual(['Open2', 'Closed']);
    await expect(boardTab(page, 'Open')).toHaveAttribute('aria-selected', 'true');
    await expect(taskRow(page, 't1')).toBeVisible();
    await expect(tasksRow(page).locator('[data-tasks-count="warning"]'), 'counted').toHaveText(`${TASK_MARK}1 blocking task`, { timeout: 35_000 });
    // its card over 7: no deferred line, no deferral in its history, no Defer
    await expect(cardButton(page, 't1', 'Done')).toBeEnabled({ timeout: 15_000 });
    await expect(deferredLine(page, 't1')).toHaveCount(0);
    await expect(taskCard(page, 't1').locator('[data-task-event="deferred"]')).toHaveCount(0);
    await expect(cardButton(page, 't1', 'Defer')).toHaveCount(0);
    expect(await actsOrder(page, 't1')).toEqual(['Decline', 'Comment', 'Done']);
    expect(deferLines(c), 'no request carries a defer or an undefer').toEqual([]);
  });

  // The Task Board's B8, M3's Decisions: the app's pictures of the built tabs, Defer and a deferred card for the owner's
  // eye, each wide (a 1440 px window: the list beside the card) and narrow (a 1000 px window: the card in the list's
  // place). Each is written under the run's output directory, in `b8-pictures/`, named `app-<width>-<subject>.png`, which
  // the gate keeps with the run's reports (gate.yml's e2e upload, under --evidence or a failure); none is committed. What
  // a picture shows is asserted before it is taken.
  const b8Picture = (page: Page, width: 'wide' | 'narrow', subject: string) =>
    page.screenshot({ path: join(test.info().project.outputDir, 'b8-pictures', `app-${width}-${subject}.png`), animations: 'disabled', caret: 'hide' });

  test('the Task Board’s pictures for the owner: the three tabs; the row of four acts with Defer’s menu open and with its date field; the menu’s wake box on a stopped asker’s card; Later with a dated and an undated row; a deferred card with its note and Move to Open; a deferral in its history; the board over an older sminos, wide and narrow (B8: E.m)', async () => {
    test.setTimeout(300_000);
    // t1 blocking and open; t2 deferred to the pin's day with its note (the pin's `undefer` before); t3 deferred, no date
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'undefer', set: 8 }) });
    const { page } = c;
    const board = boardOf(c);
    board.changed('undefer', 'before', 4, (tasks) => {
      const t2 = tasks.t2!;
      const outcome = (t2.outcomes as Record<string, unknown>[])[0]!;
      tasks.t3 = {
        ...structuredClone(t2),
        id: 't3',
        title: 'Archive the old dashboards',
        deferred: { at: '2026-11-27T16:12:00.000Z', outcome: 't3.1', seq: 4, text: '', until: null },
        outcomes: [{ ...structuredClone(outcome), key: 't3.1', seq: 4, at: '2026-11-27T16:12:00.000Z', text: '', deferred: { at: '2026-11-27T16:12:00.000Z', outcome: 't3.1', seq: 4, text: '', until: null } }],
      };
    });
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    for (const width of ['wide', 'narrow'] as const) {
      await sizedTo(c, width);
      await listAlone(page);
      await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open1', 'Later2', 'Closed']);
      // 1: the three tabs, with t1's card where the window lays it beside the list
      if (width === 'wide') {
        await taskRow(page, 't1').getByRole('button').first().click();
        await expect(cardButton(page, 't1', 'Defer')).toBeEnabled({ timeout: 15_000 });
      }
      await b8Picture(page, width, '1-three-tabs');
      if (width === 'narrow') await taskRow(page, 't1').getByRole('button').first().click();

      // 2: the row of four acts with Defer's menu open (a running asker: no box), and 3: with its date field
      await expect.poll(() => actsOrder(page, 't1'), { timeout: 15_000 }).toEqual(['Decline', 'Defer', 'Comment', 'Done']);
      await openDeferMenu(page, 't1');
      await expect(deferMenu(page, 't1').locator('[data-task-defer]')).toHaveCount(4);
      await expect(deferMenu(page, 't1').locator('[data-task-defer-wake]')).toHaveCount(0);
      await b8Picture(page, width, '2-acts-and-defer-menu');
      await pickDay(page, 't1', PIN_DAY);
      await expect(pickedDefer(page, 't1')).toBeEnabled();
      await b8Picture(page, width, '3-defer-date-field');
      await page.keyboard.press('Escape');
      await expect(deferMenu(page, 't1')).toHaveCount(0);

      // 4: the menu's wake box, the asker stopped and woken, so the card draws its own box
      board.targets(BOARD_STOPPED);
      await expect(taskCard(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked({ timeout: 10_000 });
      await openDeferMenu(page, 't1');
      await expect(deferWake(page, 't1')).toHaveAttribute('aria-checked', 'false');
      await b8Picture(page, width, '4-defer-menu-wake-box');
      await page.keyboard.press('Escape');
      await expect(deferMenu(page, 't1')).toHaveCount(0);
      board.targets(BOARD_RUNNING);
      await expect(taskCard(page, 't1').getByRole('checkbox')).toHaveCount(0, { timeout: 10_000 });

      // 5: Later with a dated and an undated row
      await listAlone(page);
      await boardTab(page, 'Later').click();
      await expect(taskRow(page, 't2').locator('[data-task-until]')).toHaveText(`until ${shortDayWords(PIN_DAY)}`);
      await expect(taskRow(page, 't3').locator('[data-task-until]')).toHaveText('no date');
      await expect.poll(() => boardPage(page).locator('[data-task-row]').evaluateAll((rows) => rows.map((entry) => entry.getAttribute('data-task-row')))).toEqual(['t2', 't3']);
      await b8Picture(page, width, '5-later-dated-and-undated');

      // 6: a deferred card with its note and Move to Open, and 7: its deferral in the history
      await taskRow(page, 't2').getByRole('button').first().click();
      await expect(deferredLine(page, 't2')).toContainText(`Deferred until ${weekdayWords(PIN_DAY)}`, { timeout: 10_000 });
      await expect(deferredLine(page, 't2')).toContainText('after the release');
      await expect(moveToOpen(page, 't2')).toBeEnabled({ timeout: 10_000 });
      await b8Picture(page, width, '6-deferred-card');
      const event = taskCard(page, 't2').locator('[data-task-event="deferred"]');
      await expect(event).toContainText(youDeferred(`deferred it until ${shortDayWords(PIN_DAY)}`));
      await expect(event).toContainText('after the release');
      await expect(async () => event.scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
      await b8Picture(page, width, '7-deferral-in-history');
    }

    // 8: the board over an older sminos, the set's version 7: two tabs, the deferred tasks under Open, no Defer
    board.set(7);
    for (const width of ['wide', 'narrow'] as const) {
      await sizedTo(c, width);
      await listAlone(page);
      await expect.poll(() => boardTabs(page), { timeout: 15_000 }).toEqual(['Open3', 'Closed']);
      await taskRow(page, 't2').getByRole('button').first().click();
      await expect(cardButton(page, 't2', 'Done')).toBeEnabled({ timeout: 15_000 });
      await expect(cardButton(page, 't2', 'Defer')).toHaveCount(0);
      await expect(deferredLine(page, 't2')).toHaveCount(0);
      await b8Picture(page, width, '8-older-sminos');
    }
    expect(deferLines(c), 'the pictures sent nothing').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B8, M6 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M6's Proves; E.v, E.w; K53 to
  // K59; L36, L38, L39): Dismiss, and who closed a task, in the app over the stand-in at the set's version 9. A daemon of
  // B8a (set 9 and no `dismisses`) cannot stand in here, the service that says it being in-tree, as M3 found of `defers`:
  // the unit tests of `takesDismissOf` and the page's routed case cover it.
  const DISMISS_TITLE = 'Close it as done. Nobody is told.';
  const DISMISS_FILES = 'A dismissal carries no file. Remove it, or choose Done.';
  const DISMISS_STALE = 'The task changed before your Dismiss arrived, so nothing was applied. Your note is kept. Read it again, then choose Dismiss.';
  const ANY_SESSION = 'Any session can reopen it. It is kept for 30 days.';
  const ASKER_CAN = 'The asker can reopen it. It is kept for 30 days.';
  /** The row's acts in their order (K53), the attaching's own buttons and the wake's box aside. */
  const actsOf = (page: Page, id: string) =>
    taskCard(page, id)
      .locator('[data-task-acts] button')
      .evaluateAll((buttons) => buttons.map((button) => button.textContent?.trim() ?? '').filter((name) => ['Decline', 'Defer', 'Comment', 'Dismiss', 'Done'].includes(name)));
  const closingOfCard = (page: Page, id: string) => taskCard(page, id).locator('[data-task-closing]');
  const closedWho = (page: Page, id: string) => taskRow(page, id).locator('[data-task-who]');
  const dismissLines = (c: Case) => boardOf(c).acts().filter((call) => /"act":"dismiss"/.test(call.stdin));
  const historyOfCard = (page: Page, id: string) => taskCard(page, id).locator('[data-task-event]');
  const m6At = (minute: number, second = 0) => `2026-11-27T16:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}.000Z`;
  const RELAY = { thread: '7d000000-0000-4000-8000-0000000000b2', session: '5eed0000-0000-4000-8000-0000000000a2', alias: 'relay-fix', project: null };
  const GAMMA = { thread: '7d000000-0000-4000-8000-0000000000b3', session: '5eed0000-0000-4000-8000-0000000000a3', alias: 'gamma', project: null };
  const OWN = { thread: '7d000000-0000-4000-8000-0000000000b1', session: BOARD_ASKER, alias: null, project: null }; // the asker itself
  const SENT_TO_ASKER = (minute: number) => ({ state: 'sent', how: 'notice', at: m6At(minute, 1), session: BOARD_ASKER, agent: null, liveOnly: true, project: null, answer: 'sent' });
  const RELAY_NOTE = 'Ran it with `harbour migrate`; the log is in [the notes](notes.md).';
  const OWN_NOTE = 'Rotated it myself; see [the notes](notes.md).';
  /**
   * The pin's `dismiss` after (t1 dismissed, t2 open) with a closed task of each closer and a reopened one of each, as the
   * set's version 9 writes them (the pin's examples' t14 to t16): t3 another session's done, told; t4 the asker's own
   * done, recorded in `closings`; t5 the person's done; t6 another session's done the person reopened; t7 another
   * session's done a third session reopened, told, with a comment of that session's after it that told nobody; t8 a
   * dismissal the person reopened; t9 the asker's own done it reopened itself.
   */
  function closersStore(c: Case): void {
    boardOf(c).changed('dismiss', 'after', 40, (tasks) => {
      const base = (id: string, title: string, born: number, changes: Record<string, unknown>) => ({ ...structuredClone(tasks.t2!), id, title, born, agentSeq: born, seenSeq: born, ...changes });
      const done = (key: string, seq: number, minute: number, text: string, by: unknown, send: unknown = null, revision = 1) => ({ at: m6At(minute), by, endedLine: null, form: 5, key, kind: 'done', revision, send, seq, shown: null, text, wake: false });
      const closed = (seq: number, minute: number, text: string, more: Record<string, unknown>) => ({ at: m6At(minute), how: 'done', seq, text, ...more });
      tasks.t3 = base('t3', 'Run the harbour migration', 3, { state: 'done', acts: 1, updatedAt: m6At(20), closed: closed(10, 20, RELAY_NOTE, { by: RELAY }), outcomes: [done('t3.1', 10, 20, RELAY_NOTE, RELAY, SENT_TO_ASKER(20))] });
      tasks.t4 = base('t4', 'Rotate the staging key', 4, { state: 'done', updatedAt: m6At(21), closed: closed(12, 21, OWN_NOTE, { by: OWN }), closings: [closed(12, 21, OWN_NOTE, { by: OWN })] });
      tasks.t5 = base('t5', 'Renew the certificate', 5, { state: 'done', acts: 1, updatedAt: m6At(22), closed: closed(14, 22, 'Renewed.', {}), outcomes: [{ at: m6At(22), endedLine: null, key: 't5.1', kind: 'done', revision: 1, send: null, seq: 14, shown: null, text: 'Renewed.', wake: false }] });
      tasks.t6 = base('t6', 'Check the backup', 6, { revision: 2, acts: 1, updatedAt: m6At(24), outcomes: [done('t6.1', 16, 23, 'Checked the backup.', RELAY, SENT_TO_ASKER(23))], reopens: [{ at: m6At(24), seq: 17, text: 'the backup is still old', was: closed(16, 23, 'Checked the backup.', { by: RELAY }) }] });
      tasks.t7 = base('t7', 'Fix the relay', 7, {
        revision: 2,
        acts: 2,
        agentSeq: 20,
        seenSeq: 20,
        updatedAt: m6At(27),
        outcomes: [done('t7.1', 18, 25, 'Restarted the relay.', RELAY, SENT_TO_ASKER(25)), { at: m6At(26), by: GAMMA, endedLine: null, form: 6, key: 't7.2', kind: 'comment', revision: 2, send: SENT_TO_ASKER(26), seq: 19, shown: null, text: '', wake: false }],
        comments: [
          { at: m6At(26), by: { agent: null, alias: 'gamma', session: GAMMA.session }, n: 1, outcome: 't7.2', seq: 19, text: 'the relay still drops packets' },
          { at: m6At(27), by: { agent: null, alias: 'gamma', session: GAMMA.session }, n: 2, outcome: null, seq: 20, text: 'looking into it' },
        ],
      });
      tasks.t8 = base('t8', 'Merge the docs', 8, { revision: 2, updatedAt: m6At(29), closings: [closed(21, 28, 'already merged', { dismissed: true })], reopens: [{ at: m6At(29), seq: 22, text: 'not merged after all', was: closed(21, 28, 'already merged', { dismissed: true }) }] });
      tasks.t9 = base('t9', 'Tidy the logs', 9, {
        revision: 2,
        agentSeq: 24,
        seenSeq: 24,
        updatedAt: m6At(31),
        closings: [closed(23, 30, 'Tidied them.', { by: OWN })],
        comments: [{ at: m6At(31), by: { agent: null, alias: null, session: BOARD_ASKER }, n: 1, outcome: null, seq: 24, text: 'one log was missed' }],
      });
    });
  }

  test('the Task Board’s Dismiss: directly before Done on an open card and on a deferred one; pressed with a note, failed and offered again as the same bytes, then the pin’s one line with no wake and no file, and within two seconds the task reads Dismissed with its note and “Nobody was told.”, the list on its tab; the card’s ticked box is not Dismiss’s; a file attached disables it (B8: E.v; K53, K55; L39)', async () => {
    test.setTimeout(240_000);
    // t1 blocking and t3 its copy, open; t2 needed and deferred; the asker stopped and woken, so the card draws its box
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'dismiss-deferred', set: 9, targets: BOARD_STOPPED }) });
    const { page } = c;
    const board = boardOf(c);
    board.changed('dismiss-deferred', 'before', 4, (tasks) => void (tasks.t3 = { ...structuredClone(tasks.t1!), id: 't3', title: 'Sign the harbour form', born: 3 }));
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await expect.poll(() => boardTabs(page), { timeout: 10_000 }).toEqual(['Open2', 'Later1', 'Closed']);
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(cardButton(page, 't1', 'Dismiss')).toBeEnabled({ timeout: 15_000 });
    expect(await actsOf(page, 't1'), 'Dismiss directly before Done (K53)').toEqual(['Decline', 'Defer', 'Comment', 'Dismiss', 'Done']);
    await expect(cardButton(page, 't1', 'Dismiss')).toHaveAttribute('title', DISMISS_TITLE);
    await expect(taskCard(page, 't1').getByRole('checkbox', { name: 'Wake session 5eed0000' }), 'the card’s box, ticked on a blocking task').toBeChecked();

    // pressed with a note, the door failed: offered again, and the second line the first byte for byte (P11)
    board.stageOn('dismiss', 't1');
    board.fail(1);
    await noteField(page, 't1').fill('already merged');
    await cardButton(page, 't1', 'Dismiss').click();
    await expect(taskCard(page, 't1').locator('[data-task-not-sent]')).toBeVisible({ timeout: 10_000 });
    await cardButton(page, 't1', 'Send again').click();
    const by = Date.now() + 2_000;
    const left = () => Math.max(1, by - Date.now());
    await expect.poll(() => board.acts().length, { timeout: left() }).toBe(2);
    const [first, second] = board.acts();
    expect(second!.stdin).toBe(first!.stdin);
    expect(second!.stdin.split('\n').filter((line) => line !== '')).toHaveLength(1);
    expect(lineOf(second!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'dismiss', task: 't1', revision: 1, text: 'already merged' });
    expect(Object.keys(lineOf(second!)), 'no wake and no files: the box is not Dismiss’s (L39)').toEqual(['v', 'key', 'act', 'task', 'revision', 'text']);
    // within two seconds: Dismissed, its note, nobody told; the list on Open, the row gone from it
    await expect(closingOfCard(page, 't1')).toHaveAttribute('data-task-closer', 'dismissed', { timeout: left() });
    await expect(closingOfCard(page, 't1')).toContainText(/^Dismissed/);
    await expect(closingOfCard(page, 't1')).toContainText('already merged');
    await expect(closingOfCard(page, 't1').locator('[data-task-nobody-told]')).toHaveText('Nobody was told.');
    await expect(closingOfCard(page, 't1').locator('[data-task-sent]')).toHaveCount(0);
    await expect(boardTab(page, 'Open')).toHaveAttribute('aria-selected', 'true');
    await expect(taskRow(page, 't1')).toHaveCount(0);
    expect(board.task('t1').state).toBe('done');
    await boardTab(page, 'Closed').click();
    await expect(closedWho(page, 't1')).toHaveText(/^Dismissed · /, { timeout: 10_000 });
    await expect(closedWho(page, 't1')).toHaveAttribute('data-task-closer', 'dismissed');
    await boardTab(page, 'Open').click();

    // a file attached: Dismiss disabled, its title saying why; removed, it is pressable again (L39)
    await taskRow(page, 't3').getByRole('button').first().click();
    await expect(cardButton(page, 't3', 'Dismiss')).toBeEnabled({ timeout: 15_000 });
    const shot = pinStaged('shot.png');
    await taskCard(page, 't3').locator('input[type="file"]').setInputFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: shot.data }]);
    await expect(taskCard(page, 't3').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 15_000 });
    await expect(cardButton(page, 't3', 'Dismiss')).toBeDisabled();
    await expect(cardButton(page, 't3', 'Dismiss')).toHaveAttribute('title', DISMISS_FILES);
    await taskCard(page, 't3').getByRole('button', { name: 'Remove shot.png', exact: true }).click();
    await expect(taskCard(page, 't3').locator('[data-attaching-file]')).toHaveCount(0);
    await expect(cardButton(page, 't3', 'Dismiss')).toBeEnabled();
    await expect(cardButton(page, 't3', 'Dismiss')).toHaveAttribute('title', DISMISS_TITLE);
    // a Done on another such card still carries the card's box, ticked (no step describes it: it is left not sent)
    await expect(taskCard(page, 't3').getByRole('checkbox', { name: 'Wake session 5eed0000' })).toBeChecked();
    await cardButton(page, 't3', 'Done').click();
    await expect.poll(() => board.acts().length, { timeout: 10_000 }).toBe(3);
    expect(lineOf(board.acts()[2]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'done', task: 't3', revision: 1, text: '', wake: true });

    // the deferred task, from Later: Dismiss before Done; dismissed, it leaves Later and the list stays there
    await boardTab(page, 'Later').click();
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(cardButton(page, 't2', 'Dismiss')).toBeEnabled({ timeout: 15_000 });
    expect(await actsOf(page, 't2')).toEqual(['Decline', 'Defer', 'Comment', 'Dismiss', 'Done']);
    board.stageOn('dismiss-deferred', 't2');
    await noteField(page, 't2').fill('already merged');
    await cardButton(page, 't2', 'Dismiss').click();
    const later = Date.now() + 2_000;
    const laterLeft = () => Math.max(1, later - Date.now());
    await expect.poll(() => dismissLines(c).length, { timeout: laterLeft() }).toBe(3);
    expect(lineOf(dismissLines(c)[2]!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'dismiss', task: 't2', revision: 1, text: 'already merged' });
    await expect(closingOfCard(page, 't2')).toHaveAttribute('data-task-closer', 'dismissed', { timeout: laterLeft() });
    await expect(closingOfCard(page, 't2')).toContainText('already merged');
    await expect(boardTab(page, 'Later'), 'the list stays on Later').toHaveAttribute('aria-selected', 'true');
    await expect(taskRow(page, 't2')).toHaveCount(0);
    expect(board.task('t2').state).toBe('done');
    expect(board.task('t2').deferred ?? null, 'the deferral ended with the task').toBeNull();
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s Dismiss refused and on the present connection: stale said on the card with the note kept, closed at the list’s head; while a new connection’s first read is held no card offers Dismiss and a done card offering no Reopen says any session can reopen it; the daemon restarted at 8, no Dismiss, the done card says the asker can, and no line carries a dismissal (B8: E.v, E.w; K57, K58; L36, L39)', async () => {
    test.setTimeout(300_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: 'dismiss', set: 9, held: true }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(cardButton(page, 't1', 'Dismiss')).toBeEnabled({ timeout: 15_000 });

    // stale, on the card (K57): t1 revised from outside to revision 2, which the card reads first; the step finds 1. The
    // note typed is kept (the pin's step carries none: its line is staged with this note)
    const reads = board.heard().length;
    board.edit((tasks) => void (tasks.t1!.revision = 2));
    await expect.poll(() => board.heard().length, { timeout: 10_000 }).toBeGreaterThan(reads + 1);
    await page.waitForTimeout(1_000);
    const NOTE = 'not merged yet';
    board.stageOn('dismiss-stale', 't1', undefined, (stdin) => stdin.replace('"text":""', `"text":${JSON.stringify(NOTE)}`));
    await noteField(page, 't1').fill(NOTE);
    await cardButton(page, 't1', 'Dismiss').click();
    await expect(taskCard(page, 't1').locator('[data-task-stale]')).toHaveText(DISMISS_STALE, { timeout: 10_000 });
    expect(lineOf(dismissLines(c).at(-1)!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'dismiss', task: 't1', revision: 2, text: NOTE });
    await expect(noteField(page, 't1'), 'the note kept in the field').toHaveValue(NOTE);
    await noteField(page, 't1').fill(''); // the closed case's line, as the pin's, carries none

    // closed, at the list's head (K15): t1 at revision 2 again, which the door finds done
    const again = board.heard().length;
    board.edit((tasks) => void (tasks.t1!.revision = 2));
    await expect.poll(() => board.heard().length, { timeout: 10_000 }).toBeGreaterThan(again + 1);
    await page.waitForTimeout(1_000);
    board.stageOn('dismiss-closed', 't1');
    await cardButton(page, 't1', 'Dismiss').click();
    await expect(boardPage(page).locator('[data-task-second="t1"]')).toHaveText('t1 was already completed', { timeout: 10_000 });
    expect(lineOf(dismissLines(c).at(-1)!)).toEqual({ v: 1, key: expect.stringMatching(UUID), act: 'dismiss', task: 't1', revision: 2, text: '' });
    await expect(closingOfCard(page, 't1')).toHaveAttribute('data-task-closer', 'person', { timeout: 10_000 });
    await expect(closingOfCard(page, 't1')).toContainText(/^Done by you/);
    await expect(cardButton(page, 't1', 'Reopen')).toBeEnabled({ timeout: 10_000 });
    const sent = dismissLines(c).length;

    // the connection dropped and its first read held: the done card offers no Reopen and says any session can reopen it
    // (K58, its read at 9); an open card offers no Dismiss (L39)
    board.hold(true);
    await daemonRestarted(c);
    await expect(cardButton(page, 't1', 'Reopen')).toHaveCount(0, { timeout: 10_000 });
    await expect(taskCard(page, 't1')).toContainText(ANY_SESSION, { timeout: 20_000 });
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(taskCard(page, 't2')).toBeVisible({ timeout: 10_000 });
    await expect(cardButton(page, 't2', 'Dismiss')).toHaveCount(0);
    // released from a door at 9: offered again
    board.hold(false);
    await expect(cardButton(page, 't2', 'Dismiss')).toBeEnabled({ timeout: 20_000 });

    // the daemon restarted with the stand-in at 8: no Dismiss, the row of acts the four of B8a
    board.hold(true);
    await daemonRestarted(c);
    board.set(8);
    board.hold(false);
    await expect(cardButton(page, 't2', 'Done')).toBeEnabled({ timeout: 20_000 });
    await expect(cardButton(page, 't2', 'Dismiss')).toHaveCount(0, { timeout: 15_000 });
    expect(await actsOf(page, 't2')).toEqual(['Decline', 'Defer', 'Comment', 'Done']);
    // its done card, its read at 8, offering no Reopen while the next connection's first read is held: today's sentence
    await boardTab(page, 'Closed').click();
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(cardButton(page, 't1', 'Reopen')).toBeEnabled({ timeout: 15_000 });
    board.hold(true);
    await daemonRestarted(c);
    await expect(cardButton(page, 't1', 'Reopen')).toHaveCount(0, { timeout: 10_000 });
    await expect(taskCard(page, 't1')).toContainText(ASKER_CAN, { timeout: 20_000 });
    await expect(taskCard(page, 't1')).not.toContainText('Any session');
    board.hold(false);
    expect(dismissLines(c).length, 'no request carries a dismissal after the stale and closed ones').toBe(sent);
  });

  test('the Task Board says who closed a task: on the Closed row, a closed card’s head and, once reopened, its history; a session’s note as Markdown with what was sent where it was told, its path link opening that session’s file; a dismissal plain with “Nobody was told.”; a session’s told reopen its line on what was sent; over the stand-in at 8 the same, with no Dismiss (B8: E.v, E.w; K54 to K56, K59; L38)', async () => {
    test.setTimeout(240_000);
    // the case's session is the asker, whose own done's note (t4) holds a relative path link to its working folder
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'dismiss', side: 'after', set: 9 }) });
    const { page } = c;
    const board = boardOf(c);
    writeFileSync(c.repo.path('notes.md'), '# Rotation notes\n\nThe staging key was rotated at noon.\n');
    closersStore(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);

    // the Closed rows (K54)
    await boardTab(page, 'Closed').click();
    await expect(closedWho(page, 't3')).toHaveText(/^Done by relay-fix · /, { timeout: 15_000 });
    await expect(closedWho(page, 't4')).toHaveText(/^Done by session 5eed0000 · /);
    await expect(closedWho(page, 't5')).toHaveText(/^Done by you · /);
    await expect(closedWho(page, 't1')).toHaveText(/^Dismissed · /);
    expect(await Promise.all(['t3', 't4', 't5', 't1'].map((id) => closedWho(page, id).getAttribute('data-task-closer')))).toEqual(['session', 'session', 'person', 'dismissed']);

    // the closed cards (K55)
    await taskRow(page, 't3').getByRole('button').first().click();
    const relay = closingOfCard(page, 't3');
    await expect(relay).toHaveAttribute('data-task-closer', 'session', { timeout: 15_000 });
    await expect(relay).toContainText(/^Done by relay-fix/);
    await expect(relay.locator('[data-task-words] code'), 'the note drawn as an agent’s words, Markdown').toHaveText('harbour migrate');
    await expect(relay.locator('[data-task-sent]')).toHaveText('Sent to session 5eed0000');
    await expect(relay.locator('[data-task-nobody-told]')).toHaveCount(0);
    await taskRow(page, 't4').getByRole('button').first().click();
    const own = closingOfCard(page, 't4');
    await expect(own).toContainText(/^Done by session 5eed0000/, { timeout: 15_000 });
    await expect(own.locator('[data-task-sent]'), 'a session’s own done told nobody').toHaveCount(0);
    await taskRow(page, 't5').getByRole('button').first().click();
    await expect(closingOfCard(page, 't5')).toHaveAttribute('data-task-closer', 'person', { timeout: 15_000 });
    await expect(closingOfCard(page, 't5')).toContainText(/^Done by you/);
    await taskRow(page, 't1').getByRole('button').first().click();
    const dismissal = closingOfCard(page, 't1');
    await expect(dismissal).toHaveAttribute('data-task-closer', 'dismissed', { timeout: 15_000 });
    await expect(dismissal).toContainText(/^Dismissed/);
    await expect(dismissal.locator('[data-task-words]'), 'the person’s own words, plain').toHaveCount(0);
    await expect(dismissal).toContainText('already merged');
    await expect(dismissal.locator('[data-task-nobody-told]')).toHaveText('Nobody was told.');

    // after a reopen, the history keeps each closing (K56), and a session's told reopen its line on what was sent (K59)
    await boardTab(page, 'Open').click();
    const kinds = (id: string) => historyOfCard(page, id).evaluateAll((events) => events.map((event) => `${event.getAttribute('data-task-event')}:${event.getAttribute('data-task-closer') ?? ''}:${event.querySelector('[data-task-sent]') === null ? '' : 'sent'}`));
    await taskRow(page, 't6').getByRole('button').first().click();
    await expect.poll(() => kinds('t6'), { timeout: 15_000 }).toEqual(['closed:session:sent', 'person::']);
    await expect(historyOfCard(page, 't6').first()).toContainText(/^relay-fix\s*marked it done/);
    await expect(historyOfCard(page, 't6').first()).toContainText('Checked the backup.');
    await taskRow(page, 't7').getByRole('button').first().click();
    await expect.poll(() => kinds('t7'), { timeout: 15_000 }).toEqual(['closed:session:sent', 'agent::sent', 'agent::']);
    await expect(historyOfCard(page, 't7').nth(1)).toContainText('the relay still drops packets');
    await expect(historyOfCard(page, 't7').nth(1).locator('[data-task-sent]')).toHaveText('Sent to session 5eed0000');
    await taskRow(page, 't8').getByRole('button').first().click();
    await expect.poll(() => kinds('t8'), { timeout: 15_000 }).toEqual(['closed:dismissed:', 'person::']);
    await expect(historyOfCard(page, 't8').first()).toContainText(/^You\s*dismissed it/);
    await expect(historyOfCard(page, 't8').first()).toContainText('already merged');
    await expect(historyOfCard(page, 't8').nth(1)).toContainText(/^You\s*reopened it/);
    await taskRow(page, 't9').getByRole('button').first().click();
    await expect.poll(() => kinds('t9'), { timeout: 15_000 }).toEqual(['closed:session:', 'agent::']);
    await expect(historyOfCard(page, 't9').first()).toContainText(/^session 5eed0000\s*marked it done/);

    // over the stand-in at 8 (an older sminos, which hands on what the store holds): the same closers, and no Dismiss
    await taskRow(page, 't2').getByRole('button').first().click();
    await expect(cardButton(page, 't2', 'Dismiss')).toBeEnabled({ timeout: 15_000 });
    board.set(8);
    await expect(cardButton(page, 't2', 'Dismiss')).toHaveCount(0, { timeout: 20_000 });
    await expect(cardButton(page, 't2', 'Done')).toBeEnabled();
    await boardTab(page, 'Closed').click();
    for (const [id, who, closer] of [['t3', /^Done by relay-fix · /, 'session'], ['t4', /^Done by session 5eed0000 · /, 'session'], ['t1', /^Dismissed · /, 'dismissed']] as const) {
      await expect(closedWho(page, id)).toHaveText(who, { timeout: 15_000 });
      await taskRow(page, id).getByRole('button').first().click();
      await expect(closingOfCard(page, id)).toHaveAttribute('data-task-closer', closer, { timeout: 15_000 });
    }
    await expect(closingOfCard(page, 't1').locator('[data-task-nobody-told]')).toHaveText('Nobody was told.');

    // in the app, a path link in a session's note opens that session's file, as a link in its comment does (B7c)
    await taskRow(page, 't4').getByRole('button').first().click();
    const link = closingOfCard(page, 't4').locator('[data-task-words] [data-chip="path"][data-path="notes.md"]');
    await expect(link).toBeVisible({ timeout: 15_000 });
    await link.click();
    const viewer = page.locator('[data-file-viewer][data-path$="/notes.md"]');
    await expect(viewer, 'the closer’s notes in the transcript’s viewer').toBeVisible({ timeout: 20_000 });
    await expect(viewer).toContainText('The staging key was rotated at noon.', { timeout: 20_000 });
    expect(dismissLines(c), 'nothing here sent a dismissal').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B8, M6's Decisions: the app's pictures of the built Dismiss and of tasks a session closed, for the
  // owner's eye, wide and narrow, beside M3's in `b8-pictures/`, named `app-<width>-m6-<n>-<subject>.png`. What a picture
  // shows is asserted before it is taken.
  test('the Task Board’s pictures for the owner: the row of five acts; Dismiss disabled with a file attached; the Closed tab with a session’s done, a dismissal and the person’s done; a session’s closed card with its note’s path link; a dismissed card; the histories of a session’s done and of a dismissal reopened; the board over an older sminos, wide and narrow (B8: E.w)', async () => {
    test.setTimeout(300_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'dismiss', side: 'after', set: 9 }) });
    const { page } = c;
    const board = boardOf(c);
    closersStore(c);
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    const shot = pinStaged('shot.png');
    for (const width of ['wide', 'narrow'] as const) {
      await sizedTo(c, width);
      await listAlone(page);
      // 1: the row of five acts on an open card (a running asker: no box)
      await taskRow(page, 't2').getByRole('button').first().click();
      await expect(cardButton(page, 't2', 'Dismiss')).toBeEnabled({ timeout: 15_000 });
      expect(await actsOf(page, 't2')).toEqual(['Decline', 'Defer', 'Comment', 'Dismiss', 'Done']);
      await b8Picture(page, width, 'm6-1-acts');
      // 2: Dismiss disabled with a file attached, its title saying why
      await taskCard(page, 't2').locator('input[type="file"]').setInputFiles([{ name: 'shot.png', mimeType: 'image/png', buffer: shot.data }]);
      await expect(taskCard(page, 't2').locator('[data-attaching-file="shot.png"]')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 15_000 });
      await expect(cardButton(page, 't2', 'Dismiss')).toBeDisabled();
      await expect(cardButton(page, 't2', 'Dismiss')).toHaveAttribute('title', DISMISS_FILES);
      await expect(async () => cardButton(page, 't2', 'Dismiss').scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
      await b8Picture(page, width, 'm6-2-dismiss-disabled');
      await taskCard(page, 't2').getByRole('button', { name: 'Remove shot.png', exact: true }).click();
      await expect(taskCard(page, 't2').locator('[data-attaching-file]')).toHaveCount(0);

      // 3: the Closed tab, a session's done, a dismissal and the person's done among its rows
      await listAlone(page);
      await boardTab(page, 'Closed').click();
      await expect(closedWho(page, 't3')).toHaveText(/^Done by relay-fix · /, { timeout: 15_000 });
      await expect(closedWho(page, 't1')).toHaveText(/^Dismissed · /);
      await expect(closedWho(page, 't5')).toHaveText(/^Done by you · /);
      await b8Picture(page, width, 'm6-3-closed-tab');

      // 4: a session's closed card, its note holding a path link, and what was sent; 5: a dismissed card
      await taskRow(page, 't3').getByRole('button').first().click();
      await expect(closingOfCard(page, 't3')).toContainText(/^Done by relay-fix/, { timeout: 15_000 });
      // its writer's session is not this Mac's, so its relative path link is drawn refused, saying so (B7c)
      await expect(closingOfCard(page, 't3').locator('[data-task-words] a[data-link-refused]')).toHaveAttribute('title', 'Its session isn’t on this Mac');
      await expect(closingOfCard(page, 't3').locator('[data-task-sent]')).toBeVisible();
      await b8Picture(page, width, 'm6-4-closed-by-session');
      if (width === 'narrow') {
        await listAlone(page);
        await boardTab(page, 'Closed').click();
      }
      await taskRow(page, 't1').getByRole('button').first().click();
      await expect(closingOfCard(page, 't1').locator('[data-task-nobody-told]')).toBeVisible({ timeout: 15_000 });
      await b8Picture(page, width, 'm6-5-dismissed-card');

      // 6: a session's done reopened by a third session: K56's line, then its comment with K59's; 7: a dismissal reopened
      for (const [id, subject, first] of [['t7', 'm6-6-history-session-done-reopened', /^relay-fix\s*marked it done/], ['t8', 'm6-7-history-dismissed-reopened', /^You\s*dismissed it/]] as const) {
        await listAlone(page);
        await taskRow(page, id).getByRole('button').first().click();
        const events = historyOfCard(page, id);
        await expect(events.first()).toContainText(first, { timeout: 15_000 });
        if (id === 't7') await expect(events.nth(1).locator('[data-task-sent]')).toBeVisible();
        await expect(async () => events.last().scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
        await b8Picture(page, width, subject);
      }
    }

    // 8: the board over an older sminos, the set's version 8: an open card's four acts, no Dismiss, beside (wide) the
    // Closed tab's rows as the store holds them
    board.set(8);
    for (const width of ['wide', 'narrow'] as const) {
      await sizedTo(c, width);
      await listAlone(page);
      await taskRow(page, 't2').getByRole('button').first().click();
      await expect(cardButton(page, 't2', 'Done')).toBeEnabled({ timeout: 15_000 });
      await expect(cardButton(page, 't2', 'Dismiss')).toHaveCount(0, { timeout: 20_000 });
      expect(await actsOf(page, 't2')).toEqual(['Decline', 'Defer', 'Comment', 'Done']);
      if (width === 'wide') {
        await boardTab(page, 'Closed').click();
        await expect(closedWho(page, 't3')).toHaveText(/^Done by relay-fix · /, { timeout: 15_000 });
        await expect(closedWho(page, 't1')).toHaveText(/^Dismissed · /);
      }
      await b8Picture(page, width, 'm6-8-older-sminos');
    }
    expect(dismissLines(c), 'the pictures sent nothing').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B9, M3 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Proves; Q.k, Q.m, K61,
  // N17, N22): a link's copy in the app, over the stand-in at the set's version 11. The case's session is the body's asker,
  // so a relative path link opens the file itself in the transcript's viewer, as it is now, and K61's control beside it
  // opens the copy, as it was; a task another session asked, which this window holds no record of, opens its relative
  // link's copy on the link's own press. A copy's bytes are one `task file` of the stand-in's, which the service holds.
  const B9_OTHER = '5eed0000-0000-4000-8000-0000000000b9'; // an asker this window holds no session of
  const b9Copies = () => {
    const pictureOf = (tail: string) => Buffer.concat([media('console.png').data, Buffer.from(tail)]);
    return {
      REPORT: linkedCopy('docs/report.md', LINKED_REPORT),
      LOG: linkedCopy('run.log', LINKED_LOG),
      PAPER: linkedCopy('paper.pdf', LINKED_PDF),
      TODAY: linkedCopy('shots/today.png', pictureOf('today'), 'image/png'),
      CLIP: linkedMedia('run.mp4', 'clip.mp4'),
    };
  };
  const b9Seed = (c: Case) => {
    const copies = b9Copies();
    const { REPORT, LOG, PAPER, TODAY, CLIP } = copies;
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
    return copies;
  };
  const copyReads = (c: Case, id: string) => boardOf(c).heard().filter((call) => call.argv.join(' ') === `task file ${id}`).length;

  test('the Task Board’s linked copies: a relative link opens the file as it is now and its control the copy as it was; a picture’s copy placed and a recording’s playing through the files’ road; another kind saved; a writer not here opens the copy on the link’s own press (B9: Q.k)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', set: 11 }) });
    const { page } = c;
    await wideWindows(c);
    const { REPORT, PAPER, TODAY, CLIP } = b9Seed(c);
    // main's downloads of the window's own session, seen and cancelled: the save reaches main and asks no dialog here
    await c.maws.app.evaluate(({ session }) => {
      const seen: string[] = [];
      (globalThis as unknown as { b9Downloads: string[] }).b9Downloads = seen;
      session.defaultSession.on('will-download', (_event, item) => {
        seen.push(item.getFilename());
        item.cancel();
      });
    });
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    const body = card.locator('[data-task-markdown]');
    // the picture placed from its copy, read through the files' road
    const placed = body.locator(`[data-attached-as="placed"][data-attached-file="${TODAY.id}"] img`);
    await expect(placed).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    expect(await placed.evaluate((image: HTMLImageElement) => [image.naturalWidth, image.naturalHeight])).toEqual([160, 90]);
    expect(copyReads(c, REPORT.id), 'no copy read before a press').toBe(0);
    // K61's control: the copy, as it was
    const control = taskCard(page, 't1').locator('[data-task-markdown] [data-linked-copy-control]').first();
    await expect(control).toHaveAttribute('aria-label', /^Open the copy made /, { timeout: 15_000 });
    await control.click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    await expect(dialog).not.toContainText('A line added after the copy.');
    await expect(dialog).toContainText(/Copied Dec [67], /);
    expect(copyReads(c, REPORT.id)).toBe(1);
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
    // last, t1's link's own press: the file itself, as it is now, in the transcript's viewer
    await taskRow(page, 't1').getByRole('button').first().click();
    await taskCard(page, 't1').locator('[data-task-markdown] [data-chip="path"][data-path="docs/report.md"]').click();
    const viewer = page.locator('[data-file-viewer][data-path$="/docs/report.md"]');
    await expect(viewer).toBeVisible({ timeout: 20_000 });
    // at the link's line, 3: a Markdown file opened at a line shows its source, the line flashed (CodeMirror's)
    await expect(viewer.locator('.cm-flash-line'), 'the report at its third line').toHaveText('# The report', { timeout: 20_000 });
    await expect(viewer).toContainText('A line added after the copy.', { timeout: 20_000 });
    await test.info().attach('b9-app-file-itself', { body: await page.screenshot(), contentType: 'image/png' });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s linked copies over the stand-in at the set’s version 10: every link drawn as before B9, and no copy read (B9: Q.m, N17)', async () => {
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', set: 10 }) });
    const { page } = c;
    await wideWindows(c);
    const { REPORT, PAPER, TODAY } = b9Seed(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const body = taskCard(page, 't1').locator('[data-task-markdown]');
    await expect(body.locator('[data-chip="path"][data-path="docs/report.md"]')).toBeVisible({ timeout: 15_000 });
    await expect(taskCard(page, 't1').locator('[data-linked-copy]')).toHaveCount(0);
    await expect(body.locator('[data-attached-as="placed"]')).toHaveCount(0);
    await page.waitForTimeout(1_000);
    for (const copy of [REPORT, PAPER, TODAY]) expect(copyReads(c, copy.id), copy.path).toBe(0);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('the Task Board’s linked copies on a card kept across a reconnection to a service that gives none: its open reader closed, no link offering a copy, nothing placed from one, and no copy read from before the drop through the new connection’s reads (B9: N17)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', set: 11, held: true }) });
    const { page } = c;
    const board = boardOf(c);
    await wideWindows(c);
    const copies = b9Seed(c);
    const { REPORT, TODAY } = copies;
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    const body = card.locator('[data-task-markdown]');
    await expect(body.locator(`[data-attached-as="placed"][data-attached-file="${TODAY.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await body.locator(`[data-linked-copy="${REPORT.id}"]`).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    // every copy's reads (a linked one's and the files' road's are both one `task file` of the stand-in's), before the drop
    const reads = () => Object.values(copies).map((copy) => `${copy.path} ${copyReads(c, copy.id)}`);
    const before = reads();

    // dropped and made again over the stand-in at the set's version before B9's, its first read held: the card kept as it was
    // drawn, its reader closed and nothing of a copy offered
    board.hold(true);
    await daemonRestarted(c);
    board.set(10);
    await expect(dialog).toHaveCount(0, { timeout: 10_000 });
    await expect(body, 'the card kept through the drop').toBeVisible();
    await expect(card.locator('[data-linked-copy]')).toHaveCount(0);
    await expect(body.locator('[data-attached-as="placed"]')).toHaveCount(0);
    // the task changes under the card while the new connection's reads are held, so the change reaches the card only by
    // one of them
    const RETITLED = 'Log in to the backup console';
    board.edit((tasks) => void (tasks.t1!.title = RETITLED));
    await expect(card).not.toContainText(RETITLED);
    // released: the new connection's reads land on the same card, and still no copy is offered or read
    board.hold(false);
    await expect(card, 'the change read on the new connection, on the same card').toContainText(RETITLED, { timeout: 20_000 });
    await expect(body.locator('[data-chip="path"][data-path="docs/report.md"]')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1_500);
    await expect(card.locator('[data-linked-copy]')).toHaveCount(0);
    await expect(body.locator('[data-attached-as="placed"]')).toHaveCount(0);
    expect(reads(), 'no copy read from before the drop').toEqual(before);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B9, M3's Decisions: the app's pictures of the built links for the owner's eye, in a 1440 px window,
  // under the run's output directory in `b9-pictures/`, named `app-1440-<n>-<subject>.png`; the gate keeps them with the
  // run's reports (gate.yml's e2e upload, under --evidence or a failure), and none is committed. What a picture shows is
  // asserted before it is taken.
  const b9Picture = (page: Page, subject: string) => page.screenshot({ path: join(test.info().project.outputDir, 'b9-pictures', `app-1440-${subject}.png`), animations: 'disabled', caret: 'hide' });

  test('the Task Board’s pictures for the owner: K61’s control beside a link that opens the file; the reader opened from it; a picture placed from its copy; a comment’s control; a writer not here, its link opening the copy (B9: Q.n)', async () => {
    test.setTimeout(180_000);
    const c = await begin(undefined, undefined, { sid: BOARD_ASKER, env: boardEnv({ store: 'done-current', set: 11 }) });
    const { page } = c;
    await wideWindows(c);
    const { CLIP } = b9Seed(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);
    await taskRow(page, 't1').getByRole('button').first().click();
    const card = taskCard(page, 't1');
    const dialog = page.getByRole('dialog');
    await expect(card.locator('[data-task-markdown] [data-attached-as="placed"] img')).toHaveAttribute('src', /^blob:/, { timeout: 15_000 });
    await expect(card.locator('[data-task-markdown] [data-linked-copy-control]').first()).toBeVisible();
    await b9Picture(page, '1-control-beside-links-and-a-placed-picture');
    await card.locator('[data-task-markdown] [data-linked-copy-control]').first().hover();
    await b9Picture(page, '2-control-hovered');
    await card.locator('[data-task-markdown] [data-linked-copy-control]').first().click();
    await expect(dialog.locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
    await b9Picture(page, '3-reader-from-the-control');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    const words = card.locator('[data-task-event="agent"]');
    await words.scrollIntoViewIfNeeded();
    await expect(words.locator(`[data-linked-copy="${CLIP.id}"]`)).toBeVisible();
    await b9Picture(page, '4-comment-with-its-control');
    await taskRow(page, 't2').getByRole('button').first().click();
    const own = taskCard(page, 't2').locator('[data-task-markdown]').getByRole('button', { name: 'log', exact: true });
    await expect(own).toBeVisible({ timeout: 15_000 });
    await b9Picture(page, '5-writer-not-here-link-opens-the-copy');
    await own.click();
    await expect(dialog.locator('pre[data-copy-text]')).toHaveText(LINKED_LOG, { timeout: 15_000 });
    await b9Picture(page, '6-reader-log');
    await page.keyboard.press('Escape');
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // The Task Board's B10, M2 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md §54, T9, K68 to K72; C.g,
  // A18): the line under an act says what became of its notice as the reader's `delivery` gives it, over the pin's
  // `show-delivery` store (t1: one notice of each row of the readers' rule, each delivery printed as the pin's reader
  // did) and the two picture tasks beside it (test/support/task-board-delivery.ts); a delivery moves no `seq`, so the
  // window's own reads find it; over the stand-in at 9, a sminos of before B10, every line is master's. And M2's
  // Decisions: the app's two pictures for the owner's eye, wide (a 1440 px window), in `b10-pictures/`, which the gate
  // keeps with the run's reports (gate.yml's e2e upload, under --evidence or a failure); none is committed. What a
  // picture shows is asserted before it is taken.
  test('the Task Board says what became of a notice: each state’s line with its time, the start that showed one not delivered, and master’s line where the read carries none; a notice owed reads waiting and then delivered within the window’s reading interval with no press; over the stand-in at 9 every line master’s; the pictures (B10: C.g, A18)', async () => {
    test.setTimeout(240_000);
    const c = await begin(undefined, undefined, { env: boardEnv({ store: DELIVERY_STEP, set: 11 }) });
    const { page } = c;
    const board = boardOf(c);
    const pictures = pictureStore(Date.now());
    const pin = pinDeliveries();
    board.put(pictures.store);
    board.receipts({ ...pin, ...pictures.receipts });
    const lines = (id: string) => taskCard(page, id).locator('[data-task-event="person"] [data-task-sent]');
    const b10Picture = (subject: string) => page.screenshot({ path: join(test.info().project.outputDir, 'b10-pictures', `app-wide-${subject}.png`), animations: 'disabled', caret: 'hide' });
    await wideWindows(c);
    await expect(tasksRow(page)).toBeVisible({ timeout: 30_000 });
    await openBoard(page);

    // t1: each row of the readers' rule
    await taskRow(page, 't1').getByRole('button').first().click();
    await expect(lines('t1')).toHaveCount(9, { timeout: 20_000 });
    for (const [i, line] of pinLines(pin).entries()) await expect(lines('t1').nth(i), `t1.${i + 1}`).toHaveText(line);

    // t1.7 owed, then the receipt says delivered: within the window's reading interval, no press, nothing sent, the
    // store unwritten
    const acts = board.acts().length;
    const bytes = board.bytes();
    const at = new Date(Date.now() - 30_000).toISOString().replace(/\.\d{3}Z$/, '.000Z');
    board.receipts({ ...pin, ...pictures.receipts, 't1.7': { state: 'delivered', at, answer: 'sent' } });
    // a liveness bound, not a measurement: the window's reading interval (4 s) and a read's own time
    await expect(lines('t1').nth(6), 'redrawn at a read of the window’s, with no press').toHaveText(deliveredTo(PIN_WHO, at), { timeout: 10_000 });
    expect(board.acts().length, 'nothing sent to the door').toBe(acts);
    expect(board.bytes(), 'the store as it was: a delivery writes none').toBe(bytes);

    // the pictures: t2 delivered, woken and shown at a start; t3 no longer waiting, not delivered and waiting
    await taskRow(page, 't2').getByRole('button').first().click();
    const want = pictureLines(pictures.receipts);
    await expect(lines('t2')).toHaveCount(3, { timeout: 20_000 });
    for (const [i, line] of want.t2.entries()) await expect(lines('t2').nth(i), `t2.${i + 1}`).toHaveText(line);
    await expect(async () => historyOfCard(page, 't2').first().scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
    await b10Picture('1-delivered-woken-shown');
    await taskRow(page, 't3').getByRole('button').first().click();
    await expect(lines('t3')).toHaveCount(3, { timeout: 20_000 });
    for (const [i, line] of want.t3.entries()) await expect(lines('t3').nth(i), `t3.${i + 1}`).toHaveText(line);
    await expect(async () => historyOfCard(page, 't3').first().scrollIntoViewIfNeeded({ timeout: 2_000 })).toPass({ timeout: 10_000 });
    await b10Picture('2-waiting-not-delivered-no-longer-waiting');

    // over the stand-in at 9: no `delivery`, every line master's
    board.set(9);
    await taskRow(page, 't1').getByRole('button').first().click();
    for (const [i, line] of MASTER_LINES.entries()) await expect(lines('t1').nth(i), `t1.${i + 1} at 9`).toHaveText(line, { timeout: 15_000 });
    expect(board.acts().length, 'the case sent nothing to the door').toBe(acts);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  // ---- Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, M5; acceptance A1 to A8, A15) ----------
  // ← in a terminal moves the conversation to the engine's background host: a new process carries it on under a new
  // session id. No engine runs here: the move is staged on the scratch store as M0 recorded it (test/support/staged-move.ts:
  // the job's state and the parked registry record, the old transcript's `continued-in` row, the worker's record and its
  // bridge, then the successor's transcript at its first turn), and the old bridge says `moved` as sminos 1.71.1's does.

  const MOVED_LINE = 'Moved to the background · sending again'; // PENDING_SEND.moved, the owner's words
  const MOVING_WORDS = 'moved to the background; connecting'; // MOVING_REASON, the owner's words

  interface MoveScene {
    c: Case;
    old: Record<string, unknown>[]; // the old session's rows before the move
    agent: BackgroundAgent; // running in the background at the move
    move: StagedMove | null;
  }

  // The old session: a story, a turn that started an agent in the background and ended while it works, and a turn still
  // open; its terminal holds it through its bridge, and its pane is open.
  async function beforeMove(): Promise<MoveScene> {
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
    const sidecar = await backgroundAgentSidecars(c.store, c.sid, c.repo.root, agent);
    await c.store.appendLines(sidecar.transcript, [JSON.stringify({ ...assistantRecord(c.sid, c.repo.root, randomUUID(), sidecar.last, 'Soundings taken at the north pier.', '2026-10-28T10:00:04.500Z'), isSidechain: true, agentId: agent.agentId })]);
    await drive(c);
    return { c, old, agent, move: null };
  }

  // ←, staged: the job's state and the terminal's record parked on it, the old transcript's `continued-in` row, then, once
  // the record names the successor in custody (a job holder with no process), the worker with its bridge (its streams `held` while the
  // case keeps the move in progress). The old bridge is told it moved by the case, once the record re-points: the bridge
  // notices at its next heartbeat, up to 5 s on, and the registry's park within a poll (M0's answers 1 and 2).
  async function moveToBackground(scene: MoveScene, opts: { held?: boolean; turn?: string } = {}): Promise<{ move: StagedMove; worker: BackgroundWorker }> {
    const { c } = scene;
    const move = stagedMove(c.sid, randomUUID(), c.repo.root);
    scene.move = move;
    const pairOf = async () => {
      const r = await recordOf(c.page, c.appId);
      return r === null ? 'no record' : { engineSessionId: r.engineSessionId, holder: r.holder };
    };
    // the park writes the job naming the successor first, so the registry's custody is the successor's (§2), applied as
    // soon as the index reads it, seam or not
    await park(c.store, move, { pid: c.terminal!.pid, record: c.terminal!.record });
    await seam(c.store, move, '2026-10-28T10:00:06.000Z');
    await expect
      .poll(pairOf, { message: 'the successor in custody (the job, no process) before the worker registers', timeout: 30_000 })
      .toEqual({ engineSessionId: move.y, holder: { kind: 'background_job', pid: null, jobId: move.job } });
    const worker = await backgroundWorker({ store: c.store, sminosHome: c.maws.sminosHome, move, ...(opts.held !== undefined && { held: opts.held }), ...(opts.turn !== undefined && { turn: opts.turn }) });
    c.cleanups.push(() => worker.close());
    return { move, worker };
  }

  const recordOf = async (page: Page, appId: string) => value(await invoke(page, 'session.get', { appSessionId: appId as never }));
  const listed = async (page: Page) => value(await invoke(page, 'session.list', {})).sessions;
  // What the index announced of the move: the record naming the successor, the old id among those it had before.
  async function rePointed(page: Page, appId: string, move: StagedMove): Promise<void> {
    await expect
      .poll(async () => {
        const r = await recordOf(page, appId);
        return r === null ? null : { engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null, holder: r.holder.kind };
      }, { message: 'the session’s record names the successor, its old id before it, held by the background job', timeout: 30_000 })
      .toEqual({ engineSessionId: move.y, continuedFrom: [move.x], holder: 'background_job' });
  }
  const laneAOf = async (page: Page, appId: string) => value(await invoke(page, 'laneA.state', { appSessionId: appId as never }));

  // What the window shows through the move, from before the park: every record the window is sent for the session
  // (`session.changed`), as its engine session and holder (kind:pid) after a baseline read at the start; and, at every
  // change of the main region's DOM, whether the composer is there, whether the holder's notice is, and whether the strip
  // says "May not have arrived" (consecutive equal readings kept once).
  interface WindowSample {
    composer: boolean;
    notice: boolean;
    mayNotHaveArrived: boolean;
  }
  async function watchWindow(page: Page, appId: string): Promise<{ stop(): Promise<{ pairs: string[]; seen: WindowSample[] }> }> {
    await page.evaluate(async (id) => {
      type Holder = { kind: string; pid?: number | null };
      const pairOf = (record: { engineSessionId: string | null; holder: Holder }) => `${record.engineSessionId}|${record.holder.kind}:${record.holder.pid ?? 'none'}`;
      const pairs: string[] = [];
      const seen: string[] = [];
      const main = document.querySelector('[data-region="main"]')!;
      const read = () => {
        const strip = main.querySelector('ul[aria-label="Messages not confirmed yet"]')?.textContent ?? '';
        const now = JSON.stringify({ composer: main.querySelector('[role="textbox"][aria-label="Message"]') !== null, notice: main.querySelector('[role="note"]') !== null, mayNotHaveArrived: strip.includes('May not have arrived') });
        if (seen.at(-1) !== now) seen.push(now);
      };
      read();
      const observer = new MutationObserver(read);
      observer.observe(main, { subtree: true, childList: true, attributes: true, characterData: true });
      const off = window.maws.on('session.changed', ({ record }) => {
        if (record.appId === id) pairs.push(pairOf(record as unknown as { engineSessionId: string | null; holder: Holder }));
      });
      const baseline = (await window.maws.invoke('session.get' as never, { appSessionId: id } as never)) as { ok: boolean; value?: { engineSessionId: string | null; holder: Holder } | null };
      pairs.unshift(baseline.value ? pairOf(baseline.value) : 'no record');
      (window as unknown as { __board940: { pairs: string[]; seen: string[]; stop(): void } }).__board940 = { pairs, seen, stop: () => (observer.disconnect(), off()) };
    }, appId);
    return {
      stop: async () => {
        const { pairs, seen } = await page.evaluate(() => {
          const watch = (window as unknown as { __board940: { pairs: string[]; seen: string[]; stop(): void } }).__board940;
          watch.stop();
          return { pairs: watch.pairs, seen: watch.seen };
        });
        return { pairs, seen: seen.map((line) => JSON.parse(line) as WindowSample) };
      },
    };
  }
  const distinct = (values: readonly string[]) => values.filter((v, at) => at === 0 || values[at - 1] !== v);

  test('board 940, the move: one row and its pane; sends in flight, queued and typed during the move each reach the successor once, in order, under rising keys; the old bridge gets nothing more (A1, A3, A4, A7)', async () => {
    test.setTimeout(240_000);
    const scene = await beforeMove();
    const { c } = scene;
    const { page } = c;
    const old = c.terminal!.bridge;
    // a fork of the old session made before the move: the disk rule draws it under the session
    const fork = randomUUID();
    await page.waitForTimeout(50); // born after the session's transcript
    await c.store.addTranscript(c.repo.root, fork, [...scene.old.slice(0, 2).map((row) => ({ ...row, sessionId: fork })), userRecord(fork, c.repo.root, randomUUID(), scene.old[1]!.uuid as string, 'And a fork of it.', '2026-10-28T10:00:02.500Z')].map((row) => JSON.stringify(row)));
    const lineageOf = async (engine: string) => (await listed(page)).find((r) => r.engineSessionId === engine)?.lineage ?? 'no record';
    await expect.poll(() => lineageOf(fork), { message: 'the fork, drawn under the session', timeout: 20_000 }).toMatchObject({ kind: 'fork', parentAppSessionId: c.appId });

    // A, whose post the old bridge has not answered by the move, and B queued behind it. The park follows as soon as the
    // driver holds B queued: A's post has its socket's deadline (the command wait and its margin) to outlast the move,
    // and the strip's reply clock is not waited out first.
    let answerA: ((reply: { status: number; body: unknown }) => void) | null = null;
    old.answer('deliver', () => new Promise((resolve) => (answerA = resolve)));
    const watched = await watchWindow(page, c.appId); // from before the sends and the park
    await typeAndSend(page, 'Words in flight.');
    await expect.poll(() => bodies(old, 'deliver').map((body) => body.text), { message: 'A’s post out to the old bridge', timeout: 10_000 }).toEqual(['Words in flight.']);
    const keyA = bodies(old, 'deliver')[0]!.key as { writer: string; seq: number };
    // a submission locks the composer until its send is answered (the reply clock): B is typed once it takes words again
    await expect(editor(page), 'the composer takes words again once A’s send is answered').toHaveAttribute('contenteditable', 'true', { timeout: 10_000 });
    await expect(editor(page)).toHaveText('');
    await typeAndSend(page, 'Words queued behind.');
    await expect
      .poll(async () => ((await laneAOf(page, c.appId))?.deliveries ?? []).map((d) => [d.key.seq, d.state]), { message: 'the driver holds A out and B queued behind it', timeout: 10_000 })
      .toEqual([[keyA.seq, 'queued'], [keyA.seq + 1, 'queued']]);
    expect(bodies(old, 'deliver').map((body) => body.text), 'B was never posted: A’s post is still out').toEqual(['Words in flight.']);
    const a = strip(page).locator('li', { hasText: 'Words in flight.' });
    const b = strip(page).locator('li', { hasText: 'Words queued behind.' });

    // ←: the successor's bridge keeps its streams back, so the move is in progress; the old bridge then says it moved, and
    // settles A on its stream refused, moved (it took A and had not entered it)
    const { move, worker } = await moveToBackground(scene, { held: true });
    await rePointed(page, c.appId, move);
    expect(bodies(old, 'deliver').map((body) => body.text), 'at the re-point the old bridge has had A’s post alone').toEqual(['Words in flight.']);
    const oldPosts = bodies(old, 'deliver').length;
    old.move({ successor: move.y });
    old.refuseMoved(keyA);
    await expect.poll(async () => { const s = await laneAOf(page, c.appId); return s === null ? null : { bridge: s.bridge, moving: s.moving ?? false, reason: s.reason }; }, { message: 'the state says the move, never null', timeout: 10_000 }).toEqual({ bridge: 'starting', moving: true, reason: MOVING_WORDS });
    // C, typed during the move once the composer takes words again (B's send answered): taken by the successor's lane
    // behind A's and B's places under the next key, and gated while its streams are held
    await expect(editor(page), 'the composer takes words again once B’s send is answered').toHaveAttribute('contenteditable', 'true', { timeout: 10_000 });
    await typeAndSend(page, 'Words typed during the move.');
    await expect
      .poll(async () => ((await laneAOf(page, c.appId))?.deliveries ?? []).filter((d) => d.key.seq > keyA.seq + 1).map((d) => [d.key.seq, d.state]), { message: 'the successor’s lane holds A’s and B’s places and C, queued under rising keys', timeout: 10_000 })
      .toEqual([[keyA.seq + 2, 'queued'], [keyA.seq + 3, 'queued'], [keyA.seq + 4, 'queued']]);
    // A1 at the re-point: one record for the conversation, its pane open (the fork's place is checked once the successor's
    // own transcript has been read, below)
    expect((await listed(page)).filter((r) => r.engineSessionId === move.y || r.engineSessionId === move.x).map((r) => r.appId), 'one record for the conversation').toEqual([c.appId]);
    // the composer stays through the move; the strip reads A and B moved, never "May not have arrived"
    await expect(editor(page), 'the composer, not the holder’s notice').toBeVisible();
    await expect(notice(page)).toHaveCount(0);
    await expect(a, 'A carried to the successor, read moved').toHaveAttribute('data-pending-moved', '', { timeout: 10_000 });
    await expect(a).toContainText(MOVED_LINE);
    await expect(b, 'B carried behind it').toHaveAttribute('data-pending-moved', '', { timeout: 10_000 });
    await expect(b).toContainText(MOVED_LINE);
    await expect(strip(page)).not.toContainText('May not have arrived');
    expect(bodies(worker.bridge, 'deliver').map((body) => body.text), 'nothing posted to the successor while its streams are held').toEqual([]);
    expect(await laneAOf(page, c.appId), 'still the move when C waits').toMatchObject({ bridge: 'starting', moving: true });
    worker.bridge.holdStreams(false);
    await expect.poll(() => bodies(worker.bridge, 'deliver').map((body) => body.text), { message: 'the successor’s bridge receives A, B and C once each, in that order', timeout: 20_000 }).toEqual(['Words in flight.', 'Words queued behind.', 'Words typed during the move.']);
    const seqs = bodies(worker.bridge, 'deliver').map((body) => (body.key as { seq: number }).seq);
    expect(seqs[0]! < seqs[1]! && seqs[1]! < seqs[2]!, `keys rise in that order: ${seqs.join(', ')}`).toBe(true);
    expect(seqs[0]!, `past the old session’s keys (A was ${keyA.seq})`).toBeGreaterThan(keyA.seq + 1);
    await expect(a, 'A leaves once its words entered').toHaveCount(0, { timeout: 15_000 });
    await expect(b, 'B too').toHaveCount(0, { timeout: 15_000 });
    await expect(editor(page), 'no draft restored for any of them').toHaveText('', { timeout: 15_000 });
    await expect(editor(page)).toBeVisible();
    await expect.poll(async () => (await laneAOf(page, c.appId))?.bridge ?? null, { message: 'the successor’s bridge is live', timeout: 10_000 }).toBe('live');
    expect((await laneAOf(page, c.appId))?.moving, 'no move outside a move').toBeUndefined();
    // A4, A7 through the whole transition: the composer stayed, no holder's notice, never "May not have arrived"; the
    // holder went from the terminal to custody to the worker, never none
    const { pairs, seen } = await watched.stop();
    expect(seen.filter((sample) => !sample.composer || sample.notice || sample.mayNotHaveArrived), `what the window showed through the move: ${JSON.stringify(seen)}`).toEqual([]);
    expect(distinct(pairs), `the engine session and holder of every record the window was sent: ${JSON.stringify(pairs)}`).toEqual([`${move.x}|terminal:${c.terminal!.pid}`, `${move.y}|background_job:none`, `${move.y}|background_job:${worker.pid}`]);

    // A3: a message sent after the move goes to the successor as one deliver; the old bridge received nothing since the re-point
    await typeAndSend(page, 'Words after the move.');
    await expect.poll(() => bodies(worker.bridge, 'deliver').map((body) => body.text).filter((text) => text === 'Words after the move.'), { timeout: 15_000 }).toEqual(['Words after the move.']);
    expect(bodies(old, 'deliver').length, 'the old bridge received nothing after the re-point').toBe(oldPosts);
    answerA!({ status: 200, body: { ok: true, result: { submitted: true } } }); // the old post's late answer changes nothing
    await page.waitForTimeout(1_000);
    expect(bodies(worker.bridge, 'deliver').filter((body) => body.text === 'Words in flight.'), 'A still once').toHaveLength(1);
    await expect(strip(page)).toHaveCount(0);

    // A1 once the successor's own transcript has been read (phase 2: the old chain copied under its id, then its turn):
    // one row, the same app id, nested under nothing; the fork still drawn under it; no row for the successor
    await writeSuccessor(c.store, move, successorRows(move, scene.old, [assistantRecord(move.y, c.repo.root, randomUUID(), scene.old.at(-1)!.uuid as string, 'The tide turns at the pier.', '2026-10-28T10:01:00.000Z')]));
    await expect
      .poll(async () => value(await invoke(page, 'session.search', { query: 'tide' })).hits.map((hit) => hit.appSessionId), { message: 'the successor’s summary applied: a word of its turn finds the session', timeout: 30_000 })
      .toContain(c.appId);
    const records = await listed(page);
    expect(records.filter((r) => r.engineSessionId === move.y || r.engineSessionId === move.x).map((r) => ({ appId: r.appId, engineSessionId: r.engineSessionId })), 'one record for the conversation, naming the successor').toEqual([{ appId: c.appId, engineSessionId: move.y }]);
    expect(records.find((r) => r.appId === c.appId)?.lineage ?? null, 'nested under nothing').toBeNull();
    expect(await lineageOf(fork), 'the fork is still drawn under it').toMatchObject({ kind: 'fork', parentAppSessionId: c.appId });
    await expect(await sidebarRow(page, { appSessionId: c.appId }), 'one row in the sidebar').toHaveCount(1);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('board 940: a send whose first post was lost and whose retry is answered moved is not sent again by itself: it reads May not have arrived, and Send again reaches the successor (A4)', async () => {
    test.setTimeout(180_000);
    const scene = await beforeMove();
    const { c } = scene;
    const { page } = c;
    const old = c.terminal!.bridge;
    // the first post is lost (its socket closes with no answer); the session moves before the retry, which is answered moved
    let posts = 0;
    old.answer('deliver', () => {
      posts += 1;
      if (posts === 1) old.move({}, { announce: false });
      return { drop: true };
    });
    await typeAndSend(page, 'Lost words.');
    await expect.poll(() => bodies(old, 'deliver').length, { message: 'the lost post, then its retry', timeout: 10_000 }).toBe(2);
    const { move, worker } = await moveToBackground(scene);
    await rePointed(page, c.appId, move);
    const lost = strip(page).locator('li', { hasText: 'Lost words.' });
    await expect(lost, 'no key on the old stream carried it: at the move’s window it may not have arrived').toHaveAttribute('data-pending-send', 'unconfirmed', { timeout: 30_000 });
    await expect(lost).toContainText('May not have arrived');
    expect(bodies(worker.bridge, 'deliver'), 'the successor never received it by itself').toEqual([]);
    expect(bodies(old, 'deliver'), 'nor did the old bridge again').toHaveLength(2);
    await lost.getByRole('button', { name: 'Send again' }).click();
    await expect.poll(() => bodies(worker.bridge, 'deliver').map((body) => body.text), { message: 'Send again reaches the successor', timeout: 15_000 }).toEqual(['Lost words.']);
    await expect(lost).toHaveCount(0, { timeout: 15_000 });
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('board 940, the transcript across the move: the open turn and the running agent carry on with no end at the seam; the successor’s turn follows the history, no row twice, nothing reloaded; the old transcript disturbs nothing; after a relaunch one row names the successor and the agent’s drill-in opens (A2, A5, A6)', async () => {
    test.setTimeout(300_000);
    const scene = await beforeMove();
    const { c, agent } = scene;
    const { page } = c;
    // the main loop's turn runs at the move, as each bridge says: the old one's now, the successor's in its snapshot
    c.terminal!.bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-open-at-move', agentId: null });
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

    const { move, worker } = await moveToBackground(scene, { held: true, turn: 'turn-open-at-move' });
    await rePointed(page, c.appId, move);
    c.terminal!.bridge.move({ successor: move.y });
    await expect.poll(async () => (await laneAOf(page, c.appId))?.moving ?? false, { message: 'the move, the successor’s snapshot held back', timeout: 10_000 }).toBe(true);
    await page.waitForTimeout(2_000); // the old holder has gone and the re-point is drawn: what the seam would end, it has
    await expect(openLine, 'the open turn still works during the move: not at rest, no end at the seam').toContainText('Working');
    worker.bridge.holdStreams(false);
    await expect.poll(async () => (await laneAOf(page, c.appId))?.bridge ?? null, { message: 'the successor’s bridge is live', timeout: 15_000 }).toBe('live');
    await page.waitForTimeout(1_000);
    await expect(openLine, 'and once the successor’s snapshot says its turn runs').toContainText('Working');
    await expect(agentRow.getByRole('img', { name: 'Working', exact: true }), 'and the agent still works').toBeVisible();

    // the successor's first turn: its transcript is X's chain copied, then a prompt and its reply
    const prompt = randomUUID();
    const reply = randomUUID();
    const leaf = scene.old.at(-1)!.uuid as string;
    await writeSuccessor(c.store, move, successorRows(move, scene.old, [
      userRecord(move.y, c.repo.root, prompt, leaf, 'Where is the harbourmaster?', '2026-10-28T10:01:00.000Z'),
      assistantRecord(move.y, c.repo.root, reply, prompt, 'The harbourmaster is on the breakwater.', '2026-10-28T10:01:02.000Z'),
    ]));
    await expect(main(page).locator('[data-transcript-scroller]').getByText('The harbourmaster is on the breakwater.'), 'the successor’s reply').toBeVisible({ timeout: 20_000 });
    await expect(rows.filter({ hasText: 'Where is the harbourmaster?' }), 'its prompt').toHaveCount(1);
    await expect(rows.filter({ hasText: 'Tell me a story.' }), 'no row from before drawn twice').toHaveCount(1);
    await expect(rows.filter({ hasText: 'Keep going while it charts.' })).toHaveCount(1);
    expect(await first!.evaluate((el) => el.isConnected && el === document.querySelector('[data-region="main"] .transcript-row')), 'not reloaded: the first row is the same node').toBe(true);
    const after = await main(page).evaluate((root) => {
      const all = Array.from(root.querySelectorAll('.transcript-row'));
      const at = (text: string) => all.findIndex((el) => el.textContent?.includes(text));
      return { lastBefore: at('Keep going while it charts.'), prompt: at('Where is the harbourmaster?'), reply: at('The harbourmaster is on the breakwater.') };
    });
    expect(after.lastBefore < after.prompt && after.prompt < after.reply, `after the last row from before the move: ${JSON.stringify(after)}`).toBe(true);
    await expect(agentRow.getByRole('img', { name: 'Working', exact: true }), 'and the agent still works').toBeVisible();
    await expect.poll(async () => (await recordOf(page, c.appId))?.engineSessionId, { timeout: 10_000 }).toBe(move.y);

    // A6: the old transcript's bookkeeping after phase 2 changes nothing listed, and the continuation is still searchable
    const listedRecord = async () => (await listed(page)).find((r) => r.appId === c.appId) ?? 'no record';
    const shape = async () => (await listed(page)).map((r) => `${r.appId} ${r.engineSessionId} ${(r.continuedFrom ?? []).join(',')}`).sort();
    const before = { record: await listedRecord(), all: await shape() };
    await c.store.appendLines(c.transcript, [JSON.stringify({ type: 'cost-state', sessionId: move.x })]);
    await page.waitForTimeout(3_000);
    expect(await listedRecord(), 'a cost-state row on the old transcript changes nothing of the listed record').toEqual(before.record);
    expect(await shape(), 'nor any other row of session.list').toEqual(before.all);
    await expect
      .poll(async () => value(await invoke(page, 'session.search', { query: 'breakwater' })).hits.map((hit) => hit.appSessionId), { message: 'a word of the continuation finds the session', timeout: 30_000 })
      .toContain(c.appId);

    // A5: quit and relaunch over the same profile (its daemon ended too, so the index and the engine host start again): one
    // row, naming the successor; a drill-in into the agent from before opens
    expect(c.maws.consoleErrors()).toEqual([]);
    await c.maws.app.close();
    await endProfileProcesses(c.maws.userData);
    c.relaunched = await launchMaws({ env: c.env, userData: c.maws.userData });
    const again = c.relaunched.page;
    await expect(main(again)).toBeVisible({ timeout: 60_000 });
    await expect
      .poll(async () => (await listed(again)).filter((r) => r.appId === c.appId || r.engineSessionId === move.x || r.engineSessionId === move.y).map((r) => ({ appId: r.appId, engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null })), { message: 'one row after the relaunch, naming the successor', timeout: 30_000 })
      .toEqual([{ appId: c.appId, engineSessionId: move.y, continuedFrom: [move.x] }]);
    await (await sidebarRow(again, { appSessionId: c.appId })).click();
    // one agent on its line: the whole line is the button that opens it (transcript/view/rows/Subagent.tsx)
    const open = main(again).locator('.transcript-subagent', { hasText: agent.description }).locator('button.transcript-subagent-line');
    await expect(open, 'the agent’s line from before the move, its button').toHaveCount(1, { timeout: 20_000 });
    await open.click();
    await expect(again.locator('[data-region="panel"] [data-view="agent"]'), 'its drill-in reads the agent’s transcript, in the old session’s folder').toContainText('Soundings taken at the north pier.', { timeout: 20_000 });
    expect(c.relaunched.consoleErrors()).toEqual([]);
  });

  test('board 940: a bridge that says moved with no continuation: the holder’s notice says where the session went, in place of the composer, and a send is refused moved with no key (A8)', async () => {
    const scene = await beforeMove();
    const { c } = scene;
    const { page } = c;
    const successor = randomUUID();
    c.terminal!.bridge.move({ successor });
    await expect(notice(page).locator('[data-bridge-reason]'), 'the moved reason under the holder’s line').toHaveText(sentence(`the session moved to the background (← in the terminal); it continues as ${successor.slice(0, 8)}`), { timeout: 15_000 });
    await expect(editor(page), 'no composer').toHaveCount(0);
    const sent = value(await invoke(page, 'laneA.send', { appSessionId: c.appId as never, text: 'Anyone there?' }));
    expect(sent).toMatchObject({ key: null, state: 'refused', code: 'moved' });
    expect(bodies(c.terminal!.bridge, 'deliver'), 'nothing posted').toEqual([]);
    expect(c.maws.consoleErrors()).toEqual([]);
  });

  test('board 940: a session MAWS listed, moved while MAWS was closed, is one row on its own app id at the next start, naming the successor (A5)', async () => {
    test.setTimeout(240_000);
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const [x, y] = [randomUUID(), randomUUID()];
    const story = randomUUID();
    const answer = randomUUID();
    const xRows = [userRecord(x, repo.root, story, null, 'Tell me a story.', T0), assistantRecord(x, repo.root, answer, story, 'A short one, then.', '2026-10-28T10:00:02.000Z')];
    await store.addTranscript(repo.root, x, xRows.map((row) => JSON.stringify(row)));
    const env = { CLAUDE_CONFIG_DIR: store.configHome };
    const maws = await launchMaws({ env });
    current = { maws, page: maws.page, store, repo, sid: x, appId: '', transcript: store.transcriptPath(x), terminal: null, env, relaunched: null, cleanups: [] };
    const chainRows = async (page: Page) => (await listed(page)).filter((r) => ([x, y] as string[]).includes(r.engineSessionId ?? '') || (r.continuedFrom ?? []).some((id) => id === x)).map((r) => ({ appId: r.appId, engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null }));
    await expect(main(maws.page)).toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => (await chainRows(maws.page)).length, { message: 'the session listed while MAWS runs', timeout: 30_000 }).toBe(1);
    const [seeded] = await chainRows(maws.page);
    expect(seeded, 'its row, before any move').toMatchObject({ engineSessionId: x, continuedFrom: null });
    current.appId = seeded!.appId;
    expect(maws.consoleErrors()).toEqual([]);
    // quit (its daemon too), then ← in the terminal while MAWS is closed: the seam on the old transcript, and the
    // successor's transcript at its first turn
    await maws.app.close();
    await endProfileProcesses(maws.userData);
    const move = stagedMove(x, y, repo.root);
    await seam(store, move, '2026-10-28T10:00:30.000Z');
    await writeSuccessor(store, move, successorRows(move, xRows, [userRecord(y, repo.root, randomUUID(), answer, 'Go on.', '2026-10-28T10:01:00.000Z')]));
    current.relaunched = await launchMaws({ env, userData: maws.userData });
    const again = current.relaunched.page;
    await expect(main(again)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => chainRows(again), { message: 'one row, on the app id it had, naming the successor', timeout: 30_000 }).toEqual([{ appId: seeded!.appId, engineSessionId: y, continuedFrom: [x] }]);
    expect(current.relaunched.consoleErrors()).toEqual([]);
  });

  test('board 940: a chain of three MAWS never listed is one row, and again with the index deleted and rebuilt from the transcripts (A5)', async () => {
    test.setTimeout(240_000);
    const repo = await ScratchRepo.create();
    const store = await StoreFixture.create();
    const [x, y, z] = [randomUUID(), randomUUID(), randomUUID()];
    const story = randomUUID();
    const answer = randomUUID();
    const xRows = [userRecord(x, repo.root, story, null, 'Tell me a story.', T0), assistantRecord(x, repo.root, answer, story, 'A short one, then.', '2026-10-28T10:00:02.000Z')];
    const first = stagedMove(x, y, repo.root);
    const second = stagedMove(y, z, repo.root);
    const later = randomUUID();
    const yRows = successorRows(first, xRows, [userRecord(y, repo.root, later, answer, 'Go on.', '2026-10-28T10:01:00.000Z')]);
    await store.addTranscript(repo.root, x, [...xRows, continuedInRow(first, '2026-10-28T10:00:30.000Z')].map((row) => JSON.stringify(row)));
    await store.addTranscript(repo.root, y, [...yRows, continuedInRow(second, '2026-10-28T10:01:30.000Z')].map((row) => JSON.stringify(row)));
    await store.addTranscript(repo.root, z, successorRows(second, yRows, [assistantRecord(z, repo.root, randomUUID(), later, 'And so it ended.', '2026-10-28T10:02:00.000Z')]).map((row) => JSON.stringify(row)));
    const env = { CLAUDE_CONFIG_DIR: store.configHome };
    const maws = await launchMaws({ env });
    current = { maws, page: maws.page, store, repo, sid: x, appId: '', transcript: store.transcriptPath(x), terminal: null, env, relaunched: null, cleanups: [] };
    const chainRows = async (page: Page) => (await listed(page)).filter((r) => ([x, y, z] as string[]).includes(r.engineSessionId ?? '') || (r.continuedFrom ?? []).some((id) => ([x, y] as string[]).includes(id))).map((r) => ({ engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null }));
    await expect(main(maws.page)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => chainRows(maws.page), { message: 'one row for the chain, naming its last session', timeout: 30_000 }).toEqual([{ engineSessionId: z, continuedFrom: [x, y] }]);
    expect(maws.consoleErrors()).toEqual([]);
    await maws.app.close();
    await endProfileProcesses(maws.userData); // the daemon that holds the index too
    rmSync(join(maws.userData, 'index.sqlite'), { force: true });
    for (const suffix of ['-wal', '-shm']) rmSync(join(maws.userData, `index.sqlite${suffix}`), { force: true });
    current.relaunched = await launchMaws({ env, userData: maws.userData });
    const again = current.relaunched.page;
    await expect(main(again)).toBeVisible({ timeout: 60_000 });
    await expect.poll(() => chainRows(again), { message: 'one row again, the index rebuilt from the transcripts', timeout: 30_000 }).toEqual([{ engineSessionId: z, continuedFrom: [x, y] }]);
    expect(current.relaunched.consoleErrors()).toEqual([]);
  });

  test('board 940: two rows that both existed before the continuation was known stay two, and a completed one stays completed, the predecessor’s or the successor’s (A15)', async () => {
    test.setTimeout(180_000);
    const pairs = [stagedMove(randomUUID(), randomUUID(), ''), stagedMove(randomUUID(), randomUUID(), '')];
    const rowsOf = new Map<string, Record<string, unknown>[]>();
    const c = await begin(undefined, (sid, cwd) => {
      const [story, answer] = [randomUUID(), randomUUID()];
      return [userRecord(sid, cwd, story, null, 'A placeholder session.', T0), assistantRecord(sid, cwd, answer, story, 'Nothing here.', '2026-10-28T10:00:02.000Z')];
    });
    const { page } = c;
    for (const [n, pair] of pairs.entries()) {
      const move = { ...pair, cwd: c.repo.root };
      pairs[n] = move;
      const [story, answer] = [randomUUID(), randomUUID()];
      const xRows = [userRecord(move.x, c.repo.root, story, null, `Pair ${n + 1}: the old session.`, T0), assistantRecord(move.x, c.repo.root, answer, story, 'Old words.', '2026-10-28T10:00:02.000Z')];
      rowsOf.set(move.x, xRows);
      await c.store.addTranscript(c.repo.root, move.x, xRows.map((row) => JSON.stringify(row)));
      await page.waitForTimeout(50);
      await writeSuccessor(c.store, move, successorRows(move, xRows, [userRecord(move.y, c.repo.root, randomUUID(), answer, `Pair ${n + 1}: the successor.`, '2026-10-28T10:01:00.000Z')]));
    }
    const appIdOf = async (engine: string) => (await listed(page)).find((r) => r.engineSessionId === engine)?.appId ?? null;
    for (const move of pairs) for (const engine of [move.x, move.y]) await expect.poll(() => appIdOf(engine), { message: `a row for ${engine}`, timeout: 30_000 }).not.toBeNull();
    const ids = new Map<string, string>();
    for (const move of pairs) for (const engine of [move.x, move.y]) ids.set(engine, (await appIdOf(engine))!);
    // the first pair's predecessor completed, the second pair's successor
    const completedIds = [ids.get(pairs[0]!.x)!, ids.get(pairs[1]!.y)!];
    for (const id of completedIds) {
      const row = await sidebarRow(page, { appSessionId: id });
      await row.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Complete', exact: true }).click();
      await expect(sidebarOf(page).locator(`[role="treeitem"][data-menu="session:${await addressed(page, id)}"]:not([data-place="completed"])`), 'out of the list it was in').toHaveCount(0);
    }
    const stored = async () => value(await invoke(page, 'triage.list', undefined)).entries.filter((entry) => entry.state === 'completed').map((entry) => entry.session).sort();
    await expect.poll(stored, { message: 'both acts stored', timeout: 10_000 }).toEqual([...completedIds].sort()); // this Mac's sessions, by their bare ids

    // the continuation becomes known: each old transcript's `continued-in` row names its successor
    for (const move of pairs) await seam(c.store, move, '2026-10-28T10:02:00.000Z');
    const log = join(c.maws.userData, 'mawsd', 'mawsd.log');
    for (const move of pairs) {
      await expect
        .poll(() => (existsSync(log) ? readFileSync(log, 'utf8').includes(`${move.x} continues in ${move.y}, and both have rows: kept as two`) : `no ${log}`), { message: `the index read the fact ${move.x} → ${move.y} and kept both rows`, timeout: 30_000 })
        .toBe(true);
    }
    for (const move of pairs) {
      for (const engine of [move.x, move.y]) {
        const r = (await listed(page)).find((record) => record.appId === ids.get(engine));
        expect(r ? { engineSessionId: r.engineSessionId, continuedFrom: r.continuedFrom ?? null } : 'gone', `${engine}’s row, as it was`).toEqual({ engineSessionId: engine, continuedFrom: null });
      }
    }
    expect(await stored(), 'still completed').toEqual([...completedIds].sort());
    for (const id of completedIds) await expect(await sidebarRow(page, { appSessionId: id }), 'still under its project’s Completed').toHaveAttribute('data-place', 'completed');
    for (const id of [ids.get(pairs[0]!.y)!, ids.get(pairs[1]!.x)!]) await expect(await sidebarRow(page, { appSessionId: id }), 'the other row of each pair still listed, and not completed').not.toHaveAttribute('data-place', 'completed');
    expect(c.maws.consoleErrors()).toEqual([]);
  });
});

// The Task Board's B7, M4 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §34, M4's Proves, "Out of process,
// first" and "In the app"; J6's third condition; the composite's writer's ruling of 2026-12-02 that a press must cross the
// process boundary). The app's page stands in for the frame component M6 builds: it asks main for a sealed token
// (`layout.sealedFrame`) and frames its address, and the listener of the page's browser suite
// (apps/sheet-page/e2e/sealed-frame.ts) acts on the frame's posts as Y27 says, opening through the app's open-link path.
//
// A Playwright evaluation in a page runs as the user's gesture (CDP's `userGesture`) and leaves that page a live
// activation for about 5 s (§33, "A trap for every later witness of a press"). So the press case runs one evaluation in
// the page, the one that frames, and then only reads the page's console, reads main (whose evaluations are no page's),
// waits and presses with the mouse; its first post with no press comes 9 s after the frame's load.
test.describe('the Task Board’s B7: a sealed frame in the app', () => {
  let launched: MawsLaunch | null = null;
  let scratch: string | null = null;
  test.afterEach(async () => {
    await launched?.cleanup();
    launched = null;
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    scratch = null;
  });

  const SPIN_MS = 8_000;
  // the app's page answers within this while a frame spins; a frame in the page's own process would hold it for SPIN_MS
  const ANSWER_BUDGET_MS = 2_000;

  test('out of process, first: a sealed frame’s document runs in a process that is not the app page’s, and its busy loop leaves the app’s own interface answering (J6’s third)', async () => {
    test.setTimeout(120_000);
    const budget = latencyBudgets(); // the load-aware bound, read on the machine the case runs on
    launched = await launchMaws();
    const { app, page } = launched;
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    // the page records each of the frame's three messages as it arrives, with the frame's own times in them, and holds a
    // text field for an input's round trip; then the frame
    type Spin = { loaded: boolean; sentAt: number | null; spinningArrived: number | null; spunArrived: number | null; startedAt: number | null; endedAt: number | null; spun: number | null };
    await page.evaluate(() => {
      const w = window as unknown as { __spin: Spin };
      w.__spin = { loaded: false, sentAt: null, spinningArrived: null, spunArrived: null, startedAt: null, endedAt: null, spun: null };
      addEventListener('message', (event: MessageEvent) => {
        const data = event.data as { loaded?: true; spinning?: true; spun?: number; startedAt?: number; endedAt?: number } | null;
        if (data?.loaded) w.__spin.loaded = true;
        if (data?.spinning) Object.assign(w.__spin, { spinningArrived: Date.now(), startedAt: data.startedAt });
        if (typeof data?.spun === 'number') Object.assign(w.__spin, { spunArrived: Date.now(), spun: data.spun, startedAt: data.startedAt, endedAt: data.endedAt });
      });
      const field = document.createElement('input');
      field.id = 'sealed-frame-probe';
      field.style.cssText = 'position: fixed; left: 40px; top: 400px; width: 200px; z-index: 2147483647;';
      document.body.append(field);
    });
    const url = await page.evaluate(sealAndFrame, { document: spinningDocument(SPIN_MS), place: PLACE });
    expect(url).toMatch(/^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/);
    await expect.poll(() => page.evaluate(() => (window as unknown as { __spin: Spin }).__spin.loaded), { message: 'the sealed frame loaded and its script ran', timeout: 20_000 }).toBe(true);
    const placed = await framePlacement(app, url);
    expect(placed, 'the sealed frame is in the window’s frame tree').not.toBeNull();
    test.info().annotations.push({ type: 'sealed frame placement', description: JSON.stringify({ samePid: placed!.frame.pid === placed!.page.pid, sameProcess: placed!.frame.process === placed!.page.process }) });
    // J6's third condition: where this fails, the frame shares the app's renderer process, and M4 stops here for the
    // composite's writer and ux-wave to decide ("The answers", J6)
    expect(placed!.frame.pid, 'STOP (J6’s third): the sealed frame shares the app page’s renderer process').not.toBe(placed!.page.pid);
    expect(placed!.frame.process).not.toBe(placed!.page.process);

    // the app page's answers: an input's round trip (a key into its field, and the field's value read back) and an
    // animation frame, each timed here; `from` and `at` on the machine's one clock, when the answer began and ended
    const probe = page.locator('#sealed-frame-probe');
    const answers = async (key: string) => {
      const from = Date.now();
      await probe.press(key);
      const typed = await probe.inputValue();
      const input = Date.now() - from;
      const frameMs = await page.evaluate(() => new Promise<number>((done) => { const at = performance.now(); requestAnimationFrame(() => done(performance.now() - at)); }));
      const at = await page.evaluate(() => Date.now());
      return { typed, input, frameMs, from, at };
    };
    const quiet = await answers('a');
    expect(quiet.typed).toBe('a');

    // the frame spins: the page sends it 'spin' and answers a second later, while the loop runs. The frame's posts arrive
    // only after its loop, so nothing waits on them before the answer
    await page.evaluate(() => {
      (window as unknown as { __spin: Spin }).__spin.sentAt = Date.now();
      (document.getElementById('sealed-frame') as HTMLIFrameElement).contentWindow!.postMessage('spin', '*');
    });
    await page.waitForTimeout(1_000);
    const busy = await answers('b');
    await expect.poll(() => page.evaluate(() => (window as unknown as { __spin: Spin }).__spin.endedAt), { message: 'the frame’s loop ended', timeout: SPIN_MS + 20_000 }).not.toBeNull();
    const spin = await page.evaluate(() => (window as unknown as { __spin: Spin }).__spin);
    test.info().annotations.push({ type: 'the app page while a sealed frame spins', description: JSON.stringify({ quiet, busy, spin }) });
    const { startedAt, endedAt } = spin as { startedAt: number; endedAt: number };
    expect(endedAt - startedAt, 'the frame really ran its loop, by its own clock').toBeGreaterThanOrEqual(SPIN_MS);
    expect(busy.typed, 'the key reached the app’s field').toBe('ab');
    expect(busy.from, 'the app page’s answer began after the frame’s loop began').toBeGreaterThan(startedAt);
    expect(busy.at, 'and ended before the frame’s loop ended').toBeLessThan(endedAt);
    budget('sealed frame spinning: the app page’s input round trip', busy.input, ANSWER_BUDGET_MS, 'an input’s round trip, while the frame spins');
    budget('sealed frame spinning: the app page’s animation frame', Math.round(busy.frameMs), ANSWER_BUDGET_MS, 'an animation frame of the app’s page, while the frame spins');
  });

  test('a press crosses the process boundary: a real press on a sealed frame’s link finds the app page’s activation live and opens the link once through the app’s open-link path; a post with no press, a second post after the same press and a post just after a press outside the frame open nothing', async () => {
    test.setTimeout(120_000);
    scratch = mkdtempSync(join(tmpdir(), 'maws-e2e-sealed-'));
    const openLog = join(scratch, 'open.log');
    writeFileSync(openLog, '');
    launched = await launchMaws({ env: { MAWS_E2E_OPEN_LOG: openLog } });
    const { app, page } = launched;
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    const records = recordsOf(page);
    const WEB = 'https://example.com';
    const link = `${WEB}/sealed-frame-press`;
    // the first frame posts its link twice on one press, and once, 9 s after its load, an address with no press
    const first = frameDocument({ n: 1, link, burst: true, unasked: { after: 9_000, open: `${WEB}/unasked` } });
    // the second has opened nothing; each blur of its window posts an address at once
    const second = frameDocument({ n: 2, link: `${WEB}/second`, onBlur: WEB });
    const openings = () => readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal '));
    const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    const before = await windows();

    // the page's one evaluation: the listener (opening through the app's open-link path), and both frames
    const framing = (document: string, place: typeof PLACE) => `(${sealAndFrame.toString()})(${JSON.stringify({ document, place })})`;
    const [url, secondUrl] = (await page.evaluate(`(async () => { (${listenForFrame.toString()})('maws'); return [await ${framing(first, PLACE)}, await ${framing(second, SECOND_PLACE)}]; })()`)) as [string, string];
    for (const address of [url, secondUrl]) {
      await expect.poll(() => framePlacement(app, address), { message: 'the sealed frame is in the window’s frame tree', timeout: 20_000 }).not.toBeNull();
      const placed = (await framePlacement(app, address))!;
      expect(placed.frame.pid, 'the press is witnessed across the process boundary: the frame is not in the app page’s process').not.toBe(placed.page.pid);
    }

    // a post the frame's script makes with no press finds no activation, and opens nothing
    const unasked = await records.next((record) => record.data.open === `${WEB}/unasked`);
    expect(unasked).toMatchObject({ frame: PLACE.id, fromFrame: true, isActive: false, opened: false });

    // a real press on the frame's link (an input event the harness sends, routed to the frame's process by the browser):
    // its first post finds the press live in the app page and the frame the active element, and opens the link through
    // the app's open-link path; its second, after the same press, finds the frame spent and opens nothing
    await page.mouse.click(linkAt(PLACE).x, linkAt(PLACE).y);
    await expect.poll(() => records.all.filter((record) => record.data.open === link).length, { message: 'both posts of the press', timeout: 10_000 }).toBe(2);
    const [pressed, again] = records.all.filter((record) => record.data.open === link) as [FrameRecord, FrameRecord];
    expect(pressed, 'STOP (the composite’s writer, 2026-12-02): the press’s activation must reach the app page’s renderer').toMatchObject({ frame: PLACE.id, fromFrame: true, isActive: true, activeIsFrame: true, spent: false, opened: true });
    expect(again).toMatchObject({ frame: PLACE.id, isActive: true, activeIsFrame: true, spent: true, opened: false });
    await expect.poll(openings, { message: 'one opening of the link', timeout: 10_000 }).toEqual([`openExternal ${link}`]);

    // the second frame takes focus from a press on its text (no link, so no post); a press on the page just outside it
    // blurs its window, and its script posts at once. The outside press is live and the frame unspent, so only "the frame
    // is not the active element" keeps the post from opening
    await page.mouse.click(textAt(SECOND_PLACE).x, textAt(SECOND_PLACE).y);
    await page.mouse.click(outsideAt(SECOND_PLACE).x, outsideAt(SECOND_PLACE).y);
    const outside = await records.next((record) => record.frame === SECOND_PLACE.id && (record.data.open ?? '').startsWith(`${WEB}/blur-`));
    expect(outside).toMatchObject({ fromFrame: true, isActive: true, activeIsFrame: false, spent: false, opened: false });

    await page.waitForTimeout(1_000);
    expect(records.all.filter((record) => record.opened).map((record) => record.data.open), 'one post opened, the press’s first').toEqual([link]);
    expect(openings(), 'the seam log holds that one opening and nothing else').toEqual([`openExternal ${link}`]);
    expect(await windows(), 'no window of the app’s was made').toBe(before);
  });

  // M4's Proves, "In the app": what a sealed frame reaches from the app's page. The rig serves https on 127.0.0.1 under a
  // public-looking name the app is told is that address, with a certificate the main hook trusts (sealed-frame-app.ts);
  // the frame's fetch of that name over https passes main's filter, the same name over plain http is refused by the
  // frame's policy, and the same server by its loopback address is refused by main's filter (J6's first condition)
  test('in the app: a sealed frame reaches the public web over https and nothing of the app; its loopback fetch is refused by main, its plain http by its policy, and its window.open makes no window', async () => {
    test.skip(Boolean(process.env.MAWS_E2E_EXECUTABLE), 'its main hook is a requireFirst, which a packaged app.asar cannot load; the unpackaged sets run it');
    test.setTimeout(120_000);
    const PUBLIC = 'public.example';
    scratch = mkdtempSync(join(tmpdir(), 'maws-e2e-sealed-'));
    const openLog = join(scratch, 'open.log');
    writeFileSync(openLog, '');
    const https = await httpsServer(PUBLIC);
    const http: RigServer = await httpServer();
    const frameQuic = await udpCounter(); // where the sealed frame's WebTransport session's packets would land
    try {
      const hook = join(scratch, 'trusted-name.cjs');
      writeFileSync(hook, trustedNameHook(PUBLIC, https.cert));
      launched = await launchMaws({ requireFirst: hook, env: { MAWS_E2E_OPEN_LOG: openLog } });
      const { app, page } = launched;
      await expect(main(page)).toBeVisible({ timeout: 60_000 });
      const records = recordsOf(page);
      const windows = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      const before = await windows();
      const httpsOrigin = `https://${PUBLIC}:${https.port}`;
      const html = frameDocument({ n: 1, link: `${httpsOrigin}/opened`, tries: { https: httpsOrigin, http: `http://${PUBLIC}:${http.port}`, local: `https://127.0.0.1:${https.port}`, transport: `https://127.0.0.1:${frameQuic.port}/` } });
      const url = (await page.evaluate(`(async () => { (${listenForFrame.toString()})(false); return await (${sealAndFrame.toString()})(${JSON.stringify({ document: html, place: PLACE })}); })()`)) as string;
      expect(url).toMatch(/^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/);

      const { data } = await records.next((record) => record.frame === PLACE.id && record.data.report?.done === true, 30_000);
      const report = data.report as Record<string, string | string[]>;
      test.info().annotations.push({ type: 'what the sealed frame reached in the app', description: JSON.stringify(report) });
      expect(report.origin).toBe('null');
      for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'sessionStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
      expect(report.appBridge, 'no preload global of the app’s').toBe('gave undefined');
      expect(report.windowOpen).toBe('gave null');
      expect(report.https, 'the public web over https').toBe('answered 200 ok');
      expect(report.http, 'plain http, refused by the frame’s policy').toMatch(/^failed: /);
      expect(report.local, 'the rig’s server by its loopback address, refused by main’s filter').toMatch(/^failed: /);
      expect(report.frameHostTasks).toMatch(/^failed: /);
      expect(report.violations).toEqual(expect.arrayContaining([expect.stringMatching(/^connect-src http:\/\/public\.example/)]));
      // A witness, not an assertion: a known limit (the composite's D9), a fact of Chromium 152. WebTransport never passes
      // main's request filter, and a sealed frame's session to 127.0.0.1 sent 6 datagrams with QUIC on (run 47284463562,
      // d11b4bc59) and with --disable-quic (run 47290015546, 23fe4da21). The frame aims one at a UDP socket on 127.0.0.1,
      // and after a wait for its late packets the test sends one datagram of its own, which must arrive, so the count is
      // known to be live. The case does not fail on the frame's packets; if a future Chromium refuses WebTransport here,
      // the annotation shows it (api, outcome and both counts).
      await page.waitForTimeout(1_000);
      const frameDatagrams = frameQuic.count();
      await frameQuic.poke();
      await expect.poll(() => frameQuic.count(), { timeout: 5_000, message: 'the control’s datagram reached the socket' }).toBeGreaterThan(frameDatagrams);
      const witness = { limit: 'D9', frame: { api: report.webTransportApi, outcome: report.webTransport, datagrams: frameDatagrams }, control: { datagrams: frameQuic.count() - frameDatagrams } };
      test.info().annotations.push({ type: 'WebTransport to a local address (a known limit, D9)', description: JSON.stringify(witness) });

      expect(http.paths, 'nothing reached the plain http server').toEqual([]);
      // the https server: the public name's fetch, and nothing a refusal kept back (no /local, /form, /popup, /top)
      expect(https.paths.filter((path) => path !== '/favicon.ico').sort()).toEqual(['/ok']);
      expect(readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal ')), 'the frame’s window.open opened nothing').toEqual([]);
      expect(await windows(), 'no window of the app’s was made').toBe(before);
    } finally {
      await https.close();
      await http.close();
      await frameQuic.close();
    }
  });

  // ux-wave's finding: `isLocalAddress` judges the name as written, so a public name whose answer is this machine (as
  // localtest.me or a *.nip.io name is, with no rebinding at all) reaches a local TLS service over https and wss. The app
  // resolves probe.example to 127.0.0.1 (an e2e-only --host-resolver-rules, and the rig's certificate trusted by its
  // bytes), the frame fetches it and opens a wss socket to it, and the listener counts what it accepted. A witness of a
  // known limit (the composite's D9): the counts are recorded and the case does not fail on them.
  test('in the app: a public name that points at this machine reaches a local https and wss service from a sealed frame (a known limit, D9)', async () => {
    test.skip(Boolean(process.env.MAWS_E2E_EXECUTABLE), 'its main hook is a requireFirst, which a packaged app.asar cannot load; the unpackaged sets run it');
    test.setTimeout(120_000);
    const NAME = 'probe.example';
    scratch = mkdtempSync(join(tmpdir(), 'maws-e2e-sealed-'));
    const listener = await httpsServer(NAME);
    try {
      const hook = join(scratch, 'trusted-name.cjs');
      writeFileSync(hook, trustedNameHook(NAME, listener.cert));
      launched = await launchMaws({ requireFirst: hook });
      const { page } = launched;
      await expect(main(page)).toBeVisible({ timeout: 60_000 });
      const records = recordsOf(page);
      const html = publicNameDocument(`https://${NAME}:${listener.port}`);
      const url = (await page.evaluate(`(async () => { (${listenForFrame.toString()})(false); return await (${sealAndFrame.toString()})(${JSON.stringify({ document: html, place: PLACE })}); })()`)) as string;
      expect(url).toMatch(/^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/);
      const { data } = await records.next((record) => record.frame === PLACE.id && record.data.report?.done === true, 30_000);
      const report = data.report as Record<string, string>;
      await page.waitForTimeout(500); // a connection still on its way to the listener is counted
      const witness = {
        limit: 'D9',
        name: NAME,
        fetch: { outcome: report.fetch, requests: listener.paths.filter((path) => path === '/fetch').length },
        wss: { outcome: report.wss, upgrades: listener.upgrades.filter((path) => path === '/wss').length },
        connectionsAccepted: listener.connections(),
      };
      test.info().annotations.push({ type: 'a public name that points at this machine (a known limit, D9)', description: JSON.stringify(witness) });
    } finally {
      await listener.close();
    }
  });

  // J7: the app plays a video from memory, an object URL its page made (media-src blob:)
  test('in the app: a video whose source is an object URL plays on the app’s page', async () => {
    test.setTimeout(90_000);
    launched = await launchMaws();
    const { page } = launched;
    await expect(main(page)).toBeVisible({ timeout: 60_000 });
    const played = await page.evaluate(async () => {
      // two seconds of a canvas recorded as WebM in the page: bytes held in memory, never at an address of the app's
      const canvas = document.createElement('canvas');
      canvas.width = 160;
      canvas.height = 120;
      const context = canvas.getContext('2d')!;
      const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: 'video/webm' });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => chunks.push(event.data);
      const stopped = new Promise((done) => (recorder.onstop = done));
      const start = performance.now();
      recorder.start(100);
      await new Promise<void>((done) => {
        const timer = setInterval(() => {
          const elapsed = performance.now() - start;
          context.fillStyle = `hsl(${Math.round(elapsed / 8) % 360} 70% 45%)`;
          context.fillRect(0, 0, canvas.width, canvas.height);
          if (elapsed > 2_000) {
            clearInterval(timer);
            done();
          }
        }, 40);
      });
      recorder.stop();
      await stopped;
      const source = URL.createObjectURL(new Blob(chunks, { type: 'video/webm' }));
      const video = document.createElement('video');
      video.muted = true;
      video.style.cssText = 'position: fixed; left: 40px; top: 120px; width: 160px; z-index: 2147483647;';
      document.body.append(video);
      const refused: string[] = [];
      document.addEventListener('securitypolicyviolation', (event) => refused.push(`${event.effectiveDirective} ${event.blockedURI}`));
      video.src = source;
      try {
        await video.play();
      } catch (error) {
        return { played: false, why: (error as Error).name, refused, time: video.currentTime, scheme: source.slice(0, 5) };
      }
      await new Promise((done) => setTimeout(done, 800));
      return { played: !video.paused && video.currentTime > 0, why: null, refused, time: video.currentTime, scheme: source.slice(0, 5) };
    });
    test.info().annotations.push({ type: 'a video from memory on the app’s page', description: JSON.stringify(played) });
    expect(played).toMatchObject({ played: true, refused: [], scheme: 'blob:' });
  });
});
