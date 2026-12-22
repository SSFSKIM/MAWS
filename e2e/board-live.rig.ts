// The Task Board's MAWS-app live run (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md, M5, its Decisions and
// its Concrete Steps' M5 list): the composite's A10 seen with sessions the MAWS app runs, a real model and the installed
// plugins, the app built from this checkout and driven by Playwright's Electron. It is the live gate group
// `board-app-live` (gate.yml's LIVE_E2E), run once, paid, with no retry, on the Mac a live gate takes:
//
//   scripts/ci-gate.sh <head> --live --gates e2e:board-app-live --runner macos --evidence
//
// and skipped unless MAWS_LIVE is 1. Its dry run, under BOARD_APP_DRY=1, spends nothing, so a run that is not live takes
// it (gate.yml's DRY_E2E), on the same Mac, the variable given its job by gate.yml for a run that is not live (the plain
// route, `scripts/ci-gate.sh <sha> --gates e2e:board-live,e2e:board-app-live --runner macos --evidence`) or by the
// launcher (CI-opt's manual gate: `--gates e2e:board-app-live --e2e-script e2e:board-app-live --e2e-env
// 'BOARD_APP_DRY=1'`, without --live); a run with neither variable, or with both, is refused by board-live.config.ts,
// since it would pass having run nothing.
//
// The dry run is the paid run with its model's replies scripted: every step, every session started in the app, every
// check of the started processes, the hooks, the door, the waker's starts and tells, and the teardown run as they run
// paid. Only the model stand-in differs: it is given no forward target at all (no route, no token), and its script
// (dryReply) answers each session's request, the one Bash call a step's prompt gives or the text "OK"; the teardown
// fails the run if it forwarded anything, or if a session's transcript holds a call whose id the stand-in did not
// issue (its scripted turns are priced at the usage it reports, and are its own). A step that branches on the kind of run says so in its evidence. The dry
// run's evidence says DRY in each step's line, in a file of its own and in its acceptance line, which never accepts.
//
// This file is no *.spec.ts, so no suite collects it; its own config, board-live.config.ts, is its whole selection. Every
// variable has a default (test/support/board-app-live.ts, BoardAppConfig): BOARD_APP_DOPERPOWERS (the git source cloned,
// the public repository), BOARD_APP_DOPERPOWERS_REF (main), BOARD_APP_OUT (test-results/board-app-live, a new
// directory), BOARD_APP_CLAUDE (`claude` on PATH, else ~/.local/bin/claude), BOARD_APP_BUDGET (US$1.00), BOARD_APP_UNTIL
// (48, the last step; a run that stops before it says it is partial and fails). The model is Haiku, pinned. MAWS reaches
// it on its gateway route through a model stand-in of the run's (e2e/support/model-stub.ts, the sheet's C5 run's), the
// only base URL the engine's wrapper lets a launch carry; in a paid run it forwards every request to ClaudeUsage's relay
// under Haiku and refuses any whose bound would pass the cap, the relay looked at first, from this process. No file
// names a credential.
//
// Everything is scratch: a new root under /tmp holds HOME (whose .claude is the engine's configuration, with the sminos
// and `task` plugins installed at user scope from a clone of doperpowers' own marketplace, and no session given
// --plugin-dir of theirs), the sminos home, the project, MAWS's profile, the clone, the door and the engine's wrapper,
// which refuses a launch outside the scratch or off the stand-in; the run refuses before it writes a configuration if any of them is or holds a
// real home. Each step asserts what the store, the door, the transcript, MAWS's journal and the app show, and leaves
// under BOARD_APP_OUT its pictures and a line of steps.jsonl with its evidence and the spend so far: never a note's
// text, a credential, a path under a home or a version of the runner's software (publicText). The run stops at the
// first step that fails; at step 0, or at step 6 if the started session cannot be shown to have run inside the scratch,
// that is a fault of the setup and says so. The Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-
// reopen-sort.md, M6) adds steps 9 to 14, which need no model and are the dry run's alone, their whole proof: the times,
// the toolbar, the view kept across a launch and Reopen in the built app against the installed plugin's door, their
// asker a session the plugin's own start hooks made a member. The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-
// board-b7-files-html.md, M8) adds steps 15 to 22, the dry run's alone too: files the installed sminos copied, drawn and
// attached in the built app, a block run in a sealed frame, and the sminos released before B7 over the store, after a
// refusal to run on any installed board but the pinned set's or a later set's that keeps its acts (LATER_SETS). The Task
// Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3) adds steps 23 to 30, the dry run's alone
// too: Defer and Move to Open in the built app against the installed plugin's door, a deferral the door tells `now` to
// a session MAWS runs (the composite's A15), the day's turn by the zone the app runs its daemon under (L22), and `sminos
// task defer` and `undefer` from the rig's shell. Its M6 adds steps 31 to 38, the dry run's alone too: another session's
// done, any session's reopen and the person's Dismiss in the built app against the installed plugin's door, another
// session's done and reopen made from the rig's shell under that session's id and sent to an asker MAWS runs (the
// composite's A16), and `sminos task dismiss` from the shell. The Task Board's B10 (docs/doperpowers/plans/2026-12-06-
// task-board-b10-delivered.md, M2) adds step 39, the dry run's alone too: a comment pressed in the built app pushed by
// the installed sminos to an app session MAWS runs, settled at the model request its bridge admits, and its delivery as
// the reader, `sminos task show` and the card's line say it. The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-
// board-b9-linked-files.md, M3) adds steps 40 to 48, the dry run's alone too: files a task's words link, copied by the
// installed sminos as an app session writes them, opened in the built app (the file itself in the viewer's tab, K61's
// control beside its link opening the copy, a placed picture, a recording, a save through main), a writer not here whose
// link opens the copy, a copy kept when its file has gone, the hourly sweep of a copy nothing names, and the sminos of the
// commit before B9's M1 over the store, the card kept open. The teardown (Concrete Steps' 9) closes the app, which ends its daemon and
// hosts, sweeps every process that carries the scratch's marks, and removes the scratch only when a scan shows none left.
// The engine daemon's directory outside the scratch (/tmp/cc-daemon-<uid>) is listed before and after: nothing of this
// run should start one, so a new entry of the scratch's name is a fault, removed only once the run's last step settled,
// nothing of the scratch runs and every containment check held; an entry not the run's, and one that went, is reported
// and left as it is.
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync, type ChildProcess } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, hostname, loadavg } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AppSessionId } from '@shared/graph/ids';
import { TASK_MARK } from '../src/shared/task-board/counts';
import { dateTimeFormat } from '../src/shared/app/date-format';
import { RELAY_URL } from '../src/engine-host/relay-url';
import { BOARD_WORDS } from '../src/renderer/src/task-board/copy';
import { TASKS } from '../src/renderer/src/task-board-app/copy';
import { actEvidence, APP_DRY, APP_LAST_STEP, appProcessProblems, deliveredBy, childSnapshot, doorActs, dryReply, machineNames, notesHidden, oneCall, pluginSkills, scratchDaemonProblems, processWords, publicText, requestShape, startContextProblems, startedProcessProblems, startLineProblems, tellOutcomeProblems, tellProblems, tellsOf, unscriptedCalls, verdictOf, type BoardAppConfig, type DoorAct } from '../test/support/board-app-live';
import { bashCallsFrom, cardTimesOf, doneFromCard, commandProblems, daemonEntryChanges, engineDaemonEntry, firstMessageFrom, hookContextFrom, isNoticeTo, latencyVerdict, logControlProblems, modelCalls, newEvents, OLDER_SMINOS, PROBE_NAME, reopenMadeProblems, rowsDiagnostic, sendingsOf, shownFilePath, spendBreach, tasksNotices, textsOf, reopenEvidence, softFailure, withdrawnThenReopenedProblem, writerAliases, type Row } from '../test/support/board-live';
import { dayInZone, deferOutcomeProblems, msToZoneMidnight, SET_B8, untilRowOf, runShellDeferrals, startNamesProblems, verdictLine, ZONES, zoneTurn, type DeferOutcome } from '../test/support/board-live';
import { deliveredLine, deliveredProblems, SET_B10, showTime } from '../test/support/board-live';
import { dismissedProblems, doneNoticeProblems, nothingMadeProblems, oneMadeKey, OTHERS_DONE, reopenedHistoryProblems, runShellSteps, sessionActMadeProblems, SET_B8_CLOSERS, sessionDoneProblems, sessionOutcomeProblems, shellDismissals, showClosedProblems, showWho, startSentenceProblems, wordsInLogProblems, type Closer } from '../test/support/board-live';
import { B9_NOT_COPIED, b9Body, b9Comment, linkedSaid, notCopiedOf, PRE_LINKS_SMINOS, SET_B9 } from '../test/support/board-live';
import { media, pinStaged } from '../test/support/task-board-files';
import { linkPoint, REPORT, reportingBlock } from '../test/support/task-board-html';
import { machineLoad } from '../test/support/latency-budget';
import { holdsNotice, isNotice, type NoticeWant } from '../test/support/task-notice';
import { marked, processOps, removal, sweep, type Held } from '../test/support/board-live-lifecycle';
import { boardSminos, chatSince, doorEnvVerdict, ENGINE_DAEMON_DIR, engineDaemonEntries, filesHeld, gitEnv, hookMember, logControl, logFileEvents, nothingStarted, membersOf, olderSminos, openTasks, readerSetOk, releasedSetOk, rowsOf, sessionsOf, SetupFault, sminosJson, SpendGuard, spendNow, stoppedMemberProblem, storeDigest, taskOf, type StoreTask } from '../test/support/board-live-run';
import { agedSweep, linkedPath, writeB9Files, type B9Files, type LinkRecord } from '../test/support/board-live-run';
import { relayDown } from '../test/support/board-live-relay';
import { haltWaitsWhen, refuseOnceHalted, until } from '../test/support/live-waits';
import { appConfig, bridgeOf, doorBefore, doorSwitch, engineProcessOf, engineWant, holderDeliveries, launchApp, removeDoorRecords, scratchDaemonLock, scratchDaemonWords, setSminosPlugin, startScratchDaemon, writeAppScratch, doorCalls, PERMISSION_MODE, type AppScratch } from './support/board-app-live';
import { httpServer, httpsServer, type RigServer } from '../apps/sheet-page/e2e/sealed-frame';
import { trustedNameHook } from './support/sealed-frame-app';
import { invoke, value } from './support/c7-replay';
import { processesNaming } from './support/processes';
import type { MawsLaunch } from './support/launch';
import { holdOne, startModelStub, textTurn, toolTurn, type ModelRequest, type ModelStub, type StubAnswer } from './support/model-stub';
import { composer, newChatTab } from './support/prestart';
import { mawsJournal, metaRows, outUsers, spawnRows } from './support/sheet-live-maws';
import { menu } from './support/menu';
import { activeMainTab, backToTabs, mainTabs, pageTitle, showSessionCards } from './support/shell';
import { addressed } from './support/address';
import { newChatIn, showView, sidebarOf, sidebarRow, waitingRow } from './support/sidebar';
import { expectNewChatInFront } from './support/screen-reader-only';

const TURN_MS = 300_000; // one model turn under a loaded machine
const STEPS_MS = 55 * 60_000; // the steps' own end, from the test's start: the teardown's bounded waits fit in the minutes left of TEST_MS
const TEST_MS = 65 * 60_000; // inside the gate's 80 for the group, after the app's build (gate.yml's E2E_MINUTES)
const QUIET_MS = 180_000; // Concrete Steps' "three minutes" in which nothing may start
// The model every request goes on to, whatever the engine asks for, and its list price per million tokens (the stand-in's
// cap prices each request's bound before it goes on; the transcripts' count prices the same calls again)
const MODEL_ID = 'claude-haiku-5-5';
const MODEL_PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };
const TITLES = { console: 'Log in to the console', rotate: 'Rotate the key', billing: 'Confirm the billing address', domain: 'Renew the domain', lease: 'Sign the lease' };
const TYPED = { billing: 'Confirmed the billing address on the portal.', done: 'logged in with account B', domain: 'Renewed it for a year.', lease: 'Signed and scanned.' };
const TASK_FOR_YOU = 'Task for you'; // the board item's heading (§19's BOARD_HEADING)
// B6's steps (9 to 14): their asker, a session id of the rig's own that the plugin's start hooks make a member, the tasks
// it assigns, its tag, and what the person and the shell type
const B6_ASKER = '5eed0000-0000-4000-8000-0000000000b6';
const B6_TITLES = { blocking: 'Sign the harbour lease', tagged: 'Renew the ferry pass', optional: 'Order a proof', second: 'Book the hull survey', elsewhere: 'Moor the second ferry' };
// the asker of the one task in a project of its own, which only the project filter tells apart from the tagged one
const B6_ELSEWHERE = '5eed0000-0000-4000-8000-0000000000b7';
const B6_WORD = 'lithograph'; // in no task: a search for it hides every row
const B6_REVISED = 'Renew the ferry pass for the winter';
const B6_TAG = 'ferry';
const B6_TYPED = { done: 'Signed and scanned.', decline: 'The pass is not mine to renew.', withdraw: 'No longer needed.', reopen: 'The scan is unreadable.' };
// B7's steps (15 to 22): their asker, a session id of the rig's own that the plugin's start hooks make a member, and the
// tasks it assigns
const B7_ASKER = '5eed0000-0000-4000-8000-0000000000c7';
const B7_TITLES = { shown: 'Rotate the signing key', plain: 'Check the old key' };
// B8's steps (23 to 30): S2, a second member beside S (an app session the steps start), the tasks they assign, and what
// the person and the shell type
const B8_SECOND = '5eed0000-0000-4000-8000-0000000000d9';
const B8_TITLES = { first: 'Sign the berth contract', needed: 'Check the tide tables', second: 'Pay the harbour dues' };
const B8_TYPED = { deferred: 'After the hull inspection.', done: 'Checked, all clear.', revised: 'Sign the berth contract for the winter' };
// A Done's notice as the run looks for it: the second form (the set's version 6, B6), its note the human's words
// a Done's notice as the run expects it: to the session that assigned the task itself (S1's, S2's), the asker's clause
// B8's M6 steps (31 to 38): S2 and S3, two members beside S (an app session the steps start), each with an id of its own
// first eight; the tasks S assigns, and what the sessions and the person write. The words the product draws that
// BOARD_WORDS names under its own keys are written here as the plan's K53 and K55 give them
const M6_SECOND = '5eed0002-0000-4000-8000-0000000000e2';
const M6_THIRD = '5eed0003-0000-4000-8000-0000000000e3';
const M6_TITLES = { blocking: 'Clear the customs form', own: 'Book the harbour pilot', dismissed: 'File the crew list', later: 'Order the fenders' };
const M6_TYPED = { done: 'Cleared it at the port office.', own: 'Booked for Tuesday.', reopen: 'The form came back unsigned.', dismissed: 'Already filed by the agent.', later: 'Ordered with the last batch.', reopenLater: 'The fenders are the wrong size.', ownReopen: 'The pilot cancelled.' };
// B9's steps (40 to 48): S2, a member that is no session of the app's (its id's first eight its own), the tasks' titles,
// S2's body, and the line the rig appends to the report once it is copied
const B9_SECOND = '5eed000a-0000-4000-8000-0000000000fa';
const B9_TITLES = { first: 'Read the migration report', away: 'Read the run’s log' };
const B9_AWAY_BODY = 'The [log](run.log) as the run left it.';
const B9_APPENDED = 'A line added after the copy.';
const B9_KEPT_NOTE = 'Seen again once the board came back.'; // the comment made while the card was away (step 47's, the page's 53)
const DISMISS_TITLE = 'Close it as done. Nobody is told.'; // K53
// B10's step (39): the task its asker, an app session the rig starts, assigns, and the person's comment
const B10_TITLE = 'Confirm the pilot boarding time';
const B10_TYPED = 'Boarding at six, at the outer buoy.';
const NOBODY_TOLD = 'Nobody was told.'; // K55
const doneOf = (task: string, note: string): NoticeWant => ({ kind: 'done', task, words: note, clause: 'asker', agent: null });

const boardPage = (page: Page) => page.locator('[data-region="page"][data-destination="taskBoard"]');
const tasksRow = (page: Page) => sidebarOf(page).locator('[data-tasks-row]');
// The session's row in the sidebar's Attention view, which this shows, while a task of its waits for the person
async function underNeedsAttention(page: Page, sess: Session): Promise<Locator> {
  await showView(page, 'Attention');
  return waitingRow(page, await addressed(page, sess.appId), TASK_FOR_YOU);
}
const taskRow = (page: Page, id: string) => boardPage(page).locator(`[data-task-row="${id}"]`);
const taskCard = (page: Page, id: string) => boardPage(page).locator(`[data-task-card="${id}"]`);
const noteField = (page: Page, id: string) => boardPage(page).getByLabel(BOARD_WORDS.fieldName(id), { exact: true });
const cardButton = (page: Page, id: string, name: string) => taskCard(page, id).getByRole('button', { name, exact: true });
const whoOf = (t: StoreTask) => t.askers[0]?.alias ?? BOARD_WORDS.session(t.askers[0]!.session);
const blocking = (n: number) => `${TASK_MARK}${n} ${TASKS.blocking(n)}`; // the count, its words for a reader that does not see the mark
const tabIds = (page: Page) => page.locator('[role="tab"][data-tab-id]').evaluateAll((all) => all.map((tab) => tab.getAttribute('data-tab-id')));
const sleep = (ms: number) => new Promise<void>((wake) => setTimeout(wake, ms));

/** `work`, or a failure once `ms` have passed without it. */
async function bounded<T>(what: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms / 1_000} s`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** A wait in which nothing may happen: `ms` of the run, stopped when the run stops; `broken` names what happened, or null. */
async function quiet(ms: number, broken: () => string | null): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1_000)) {
    refuseOnceHalted('a quiet wait');
    const why = broken();
    if (why !== null) throw new Error(why);
  }
}

/** The dry run's model: a session's main request answered by dryReply's script, a side request (a title) by the stand-in's fixed text. */
function dryScript(request: ModelRequest): StubAnswer {
  if (!request.main) return undefined;
  const reply = dryReply(request.body);
  return 'bash' in reply ? toolTurn(`toolu_dry_${request.n}`, 'Bash', { command: reply.bash, description: 'Run the command the person gave' }) : textTurn(reply.text);
}

test.skip(process.env.MAWS_LIVE !== '1' && process.env[APP_DRY] !== '1', 'the Task Board’s MAWS-app live run spends model calls: it runs only under MAWS_LIVE=1, a live gate’s, or as a dry run under BOARD_APP_DRY=1');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

interface Session {
  name: string;
  appId: AppSessionId;
  sid: string;
}

interface Made {
  s: AppScratch | null;
  stub: ModelStub | null;
  guard: SpendGuard | null;
  maws: MawsLaunch | null;
  sessions: Map<string, Session>;
  daemonBefore: string[] | null;
  sminosDaemonChild: ChildProcess | null; // the scratch's own sminos daemon as the run spawned it: what its end signals
  sminosDaemon: Held | null; // and its identity, kept only once the one look at it passed every check
  contained: boolean; // the proof the shared engine-daemon entry may be removed on: true only once every step ran and passed, and cleared by any step's failure, a late one included
  probes: { close(): Promise<void> }[]; // B7's steps' servers of the rig's own, closed at the teardown
}

test('the board in the MAWS app, and the sessions MAWS runs told of what the owner did (B3, M5: C.a to C.j)', async () => {
  test.setTimeout(TEST_MS);
  const startedAt = Date.now();
  let failure: unknown = null;
  let cfg: BoardAppConfig | null = null;
  const made: Made = { s: null, stub: null, guard: null, maws: null, sessions: new Map(), daemonBefore: null, sminosDaemonChild: null, sminosDaemon: null, contained: false, probes: [] };
  // the run's stop: the steps' deadline, the spend's cap passed, or the run's end. Every step races it, and from then
  // on every start refuses (the app, a prompt, an act) and every wait stops (live-waits.ts): the step it left running
  // settles, and the teardown waits for that before its final scan
  let stopping: string | null = null;
  let rejectStopped: (error: Error) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => (rejectStopped = reject));
  stopped.catch(() => undefined);
  // one main request held at the model stand-in, armed by a step that pictures a turn while it runs (step 2's pulse),
  // then let go as it would have gone, scripted or forwarded alike; from the stop on nothing is held or sent on
  const hold = holdOne(() => stopping);
  const stopRun = (why: string) => {
    stopping ??= why;
    hold.stop();
    rejectStopped(new Error(why));
  };
  haltWaitsWhen(() => stopping);
  let active: Promise<void> | null = null; // the step running now, settled or not
  const deadline = setTimeout(() => stopRun(`the steps ran past their ${STEPS_MS / 60_000} minutes; the teardown has the rest`), STEPS_MS);
  // what any evidence line may carry: no home of the account's, no version of the runner's software, no credential
  const hide = { secrets: machineNames(hostname()), homes: [homedir()] };
  // the log's writer ids, which name the machine, aliased (writerAliases) before the machine's name and the real home are
  // hidden (publicText), in every step line and file of text
  const writers = writerAliases();
  const publicOf = (text: string) => publicText(writers.text(text), hide);
  const record = (line: Record<string, unknown>) => cfg && appendFileSync(join(cfg.out, 'steps.jsonl'), `${publicOf(JSON.stringify({ at: new Date().toISOString(), ...line }))}\n`);
  try {
    cfg = appConfig();
    made.daemonBefore = engineDaemonEntries();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    const dry = config.dry;
    if (dry) {
      writeFileSync(join(config.out, 'DRY.txt'), 'A dry run (BOARD_APP_DRY=1): every step runs as the paid run does, its sessions started in the app, against the model stand-in’s scripted replies; the stand-in has no forward target, so no request goes upstream. It is not the paid acceptance of M5, whatever it shows.\n');
      console.log('[board-app-live] DRY run: every step, against scripted replies; no request goes upstream; not the paid acceptance');
    }
    const spend = () => made.stub?.spentUsd() ?? 0;
    const daemonNew = () => {
      if (made.s === null || made.daemonBefore === null) return {};
      const now = engineDaemonEntries();
      if (now === null) return { cc_daemon_delta: `${ENGINE_DAEMON_DIR} could not be listed` };
      const changes = daemonEntryChanges(made.daemonBefore, now, engineDaemonEntry(made.s.config));
      return changes.ours || changes.foreign.length + changes.gone.length > 0 ? { cc_daemon_delta: changes } : {};
    };
    const log = (step: string, evidence: Record<string, unknown>) => record({ step, ...(dry && { dry: 'DRY' }), ...daemonNew(), load: loadavg().map((n) => n.toFixed(2)), spend: spend(), ...evidence });
    const page = () => made.maws!.page;
    const picture = async (name: string) => void (await page().screenshot({ path: join(config.out, `${name}.png`), animations: 'disabled', caret: 'hide' }));
    const shot = async (part: Locator, name: string) => void (await part.screenshot({ path: join(config.out, `${name}.png`), animations: 'disabled', caret: 'hide' }));
    // `model`: the step asks a session for a turn, so the spend's cap is looked at before it
    let stepAt = new Date().toISOString(); // the running step's start, less a second
    let stepTimeline: (() => unknown) | null = null; // step 6's timeline of the launch, the tells and sminos's reading of the target
    // `b6Step`: one of the Task Board's B6 steps (9 to 14), the dry run's alone (M6's Decisions): the paid run's acceptance is B3's
    // `b7Step`: one of the Task Board's B7 steps (15 to 22), the dry run's alone as B6's are (B7's M8)
    // `b8Step`: one of the Task Board's B8 steps (23 to 38), the dry run's alone as B6's are (B8's M3 and M6)
    // `b10Step`: the Task Board's B10 step (39), the dry run's alone as B6's are (B10's M2): its one model turn is scripted
    // `b9Step`: one of the Task Board's B9 steps (40 to 48), the dry run's alone as B6's are (B9's M3)
    const step = async (n: number, name: string, body: () => Promise<Record<string, unknown>>, { model = false, b6Step = false, b7Step = false, b8Step = false, b10Step = false, b9Step = false }: { model?: boolean; b6Step?: boolean; b7Step?: boolean; b8Step?: boolean; b10Step?: boolean; b9Step?: boolean } = {}) => {
      if (n > config.until) return false;
      const label = `${n}-${name}`;
      if (!dry && (b6Step || b7Step || b8Step || b10Step || b9Step)) {
        log(label, { skipped: `${b6Step ? 'B6' : b7Step ? 'B7' : b8Step ? 'B8' : b10Step ? 'B10' : 'B9'}’s steps are the dry run’s: they need no model, and the paid run’s acceptance is B3’s` });
        return false;
      }
      try {
        if (model && made.guard) {
          const why = made.guard.check();
          if (why !== null) throw new Error(`stopped before step ${n}: ${why}`);
          if (spend() > config.budget * 0.85) throw new Error(`stopped before step ${n}: the spend, US$${spend().toFixed(4)}, is past 85% of the cap (US$${config.budget})`);
        }
        refuseOnceHalted(`step ${n}`);
        stepAt = new Date(Date.now() - 1_000).toISOString();
        const running = test.step(label, body);
        // settled or not, a failure of the step (one the run's stop outran included) clears the containment proof
        active = running.then(() => undefined, () => void (made.contained = false));
        const evidence = await Promise.race([running, stopped]);
        log(label, { ok: true, ...evidence });
      } catch (error) {
        const setup = error instanceof SetupFault;
        made.contained = false;
        log(label, { ok: false, setup, error: String(error).slice(0, 4_000) });
        if (made.maws !== null) for (const [i, window] of made.maws.app.windows().entries()) await bounded('the failure’s picture', 15_000, window.screenshot({ path: join(config.out, `${label}-FAILED-${i}.png`) })).catch(() => undefined);
        // the tab strip: every tab's id and title, and which is selected (a new chat that never became one, or one reused)
        if (made.maws !== null) {
          await bounded('the failure’s tabs', 15_000, made.maws.page.locator('[role="tab"][data-tab-id]').evaluateAll((all) => all.map((tab) => ({ id: tab.getAttribute('data-tab-id'), title: (tab.textContent ?? '').trim().slice(0, 120), selected: tab.getAttribute('aria-selected') === 'true' }))))
            .then((tabs) => writeFileSync(join(config.out, `${label}-FAILED-tabs.json`), publicOf(JSON.stringify(tabs, null, 1))))
            .catch(() => undefined);
        }
        // the sidebar as the page drew it, for a locator that found nothing (a picture carries no tree)
        if (made.maws !== null) {
          await bounded('the failure’s sidebar', 15_000, sidebarOf(made.maws.page).evaluate((element) => element.outerHTML))
            .then((html) => writeFileSync(join(config.out, `${label}-FAILED-sidebar.html`), publicOf(html)))
            .catch(() => undefined);
        }
        // the board as the door and sminos saw it, for a telling or a delivery the failure left unexplained
        await bounded('the failure’s board', 90_000, boardDump(label)).catch(() => undefined);
        // each session's last transcript rows (after its start or wake), for what the failure left unexplained
        for (const sess of made.sessions.values()) {
          try {
            const all = made.s === null || sess.sid === '' ? [] : rowsOf(made.s, sess.sid);
            writeFileSync(join(config.out, `${label}-FAILED-rows-${sess.name}.jsonl`), `${publicOf(rowsDiagnostic(all, Math.max(0, all.length - 60), []))}\n`);
          } catch {
            // the evidence of a failure is best effort; the failure itself is thrown below
          }
        }
        throw setup ? new Error(`the run stopped at step ${n}, a fault of its setup, which proves nothing of the board: ${(error as Error).message}`) : error;
      }
      return true;
    };
    log('admission', { model: dry ? 'scripted (the stand-in has no forward target)' : config.model, budget: config.budget, doperpowers: config.doperpowers, ref: config.ref, until: config.until, partial: config.partial, dry });

    // ---- the app's world: launched, relaunched, read --------------------------------------------------------------
    const wide = async () => made.maws!.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(1440, 900)));
    // `extra` (B7's steps): variables over the app's own and a main hook (launchApp)
    const launch = async (scratch: AppScratch, wake: '1' | '0', extra: { env?: Record<string, string>; requireFirst?: string } = {}) => {
      made.maws = await launchApp(scratch, wake, extra);
      await wide();
    };
    const relaunch = async (scratch: AppScratch, wake: '1' | '0', extra: { env?: Record<string, string>; requireFirst?: string } = {}) => {
      const old = made.maws;
      made.maws = null;
      await old?.cleanup();
      await launch(scratch, wake, extra);
    };
    const boardState = async () => value(await invoke(page(), 'taskBoard.state', {}));
    /** The app's own processes (the profile's: main, mawsd, its hosts, the helpers), each held to the scratch and the switches. */
    const appProcesses = (scratch: AppScratch, wake: '1' | '0') => {
      const all = processOps.scan();
      if (all === null) throw new SetupFault('the account’s processes could not be scanned');
      const ours = all.filter((p) => marked(p.line, [`MAWS_USER_DATA=${scratch.profile}`]));
      if (ours.length === 0) throw new SetupFault('no process of the app carries the scratch profile');
      const problems = ours.flatMap((p) => appProcessProblems(p.line, { home: scratch.home, config: scratch.config, sminosHome: scratch.sminosHome, profile: scratch.profile, shell: scratch.shell, wake }).map((why) => `${p.line.split(' ')[0]!.split('/').pop()} (${p.pid}): ${why}`));
      if (problems.length > 0) throw new SetupFault(`the app’s processes are not the run’s: ${problems.join('; ')}`);
      return ours.length;
    };
    /** The door's environment at its latest call, which every act of the board runs with: the scratch's, failing closed. */
    const doorEnvOk = (scratch: AppScratch, when: string) => {
      const { problems } = doorEnvVerdict(scratch, {});
      if (problems.length > 0) throw new SetupFault(`the door’s environment ${when} is not the run’s: ${problems.join('; ')}`);
      return { ok: true };
    };
    /** The board's state as the app answers it, once it is on and has read the store, its `wakesMaws` as `wakes` says. */
    const boardReady = async (wakes: boolean) =>
      until(`the board on and read, wakesMaws ${wakes}`, 60_000, async () => {
        const state = await boardState();
        return state.on && state.counts !== null && state.wakesMaws === wakes ? state : null;
      });
    const openBoard = async () => {
      if (await boardPage(page()).isVisible()) return;
      await tasksRow(page()).click();
      await expect(boardPage(page()).locator('[data-task-list], [data-task-list-note]').first()).toBeVisible({ timeout: 30_000 });
    };

    // ---- the sessions ------------------------------------------------------------------------------------------------
    const status = async (sess: Session) => invoke(page(), 'session.status', { appSessionId: sess.appId });
    const recordOf = async (sess: Session) => value(await invoke(page(), 'session.get', { appSessionId: sess.appId }));
    const noProcess = async (sess: Session) => (await recordOf(sess))?.holder.kind === 'none';
    const idle = async (sess: Session, ms = TURN_MS) => {
      let calm: number | null = null;
      await until('the session idle', ms, async () => {
        const st = await status(sess);
        if (!st.ok || st.value.process !== 'ready' || st.value.turn !== null) {
          calm = null;
          return false;
        }
        calm ??= Date.now();
        return Date.now() - calm >= 2_000;
      });
    };
    const journal = (sess: Session) => mawsJournal(made.s!.profile, sess.appId);
    const launches = (sess: Session) => spawnRows(journal(sess)).length;
    const mawsWrote = (sess: Session) => outUsers(journal(sess)).length; // the user frames MAWS wrote to the engine
    const rows = (sess: Session): Row[] => rowsOf(made.s!, sess.sid);
    const acts = () => doorActs(doorCalls(made.s!).map((c) => c.lines));
    const tells = () => tellsOf(acts());
    /** The door's verdict on an act it was handed, by the act's key, from the answer of the call that carried it; null while none is on record. */
    const answerOf = (act: DoorAct) => (act.key === null ? null : (doorCalls(made.s!).map((c) => verdictOf(c.answer, act.key!)).find((v) => v !== null) ?? null));
    const verdict = (act: DoorAct) => until(`the door’s answer to ${act.act} on ${act.task}`, 30_000, () => answerOf(act));
    /** Whether an engine process of the session runs; a scan that cannot be read is no answer, so it fails the wait that asked. */
    const runs = (sess: Session) => {
      const found = engineProcessOf(made.s!, sess.sid);
      if (found === undefined) throw new Error('the account’s processes could not be scanned: a wait for nothing to start cannot read that as nothing');
      return found !== null;
    };
    /** What a quiet wait watches for a session from `before`: a start of it, a process of it, or a tell to the door. */
    const nothingOf = (sess: Session, before: { launches: number; tells: number }) => () =>
      launches(sess) !== before.launches ? `${sess.name} was started` : runs(sess) ? `a process runs ${sess.name}` : tells().length !== before.tells ? 'the door was handed a tell' : null;
    /** A New chat in the project, its model the run's, its first message typed and sent; the session once it has an engine id. */
    const startSession = async (name: string, prompt: string): Promise<Session> => {
      refuseOnceHalted('a session');
      const p = page();
      const project = value(await invoke(p, 'session.projects.add', { directory: made.s!.work }));
      const unstarted = value(await invoke(p, 'session.intent.list', undefined)).intents.map((i) => i.appSessionId as string);
      // the project's "+" brings an empty chat of the project forward rather than making one (actions-runtime.ts,
      // pressNewChat): one left open would be taken for this session's
      const open = new Set(await tabIds(p));
      const stray: string[] = [];
      for (const intent of unstarted) if (open.has(`session:${await addressed(p, intent)}`)) stray.push(intent);
      if (stray.length > 0) throw new Error(`a New chat with nothing in it is open (${stray.join(', ')}): the project’s "+" would bring it forward rather than make ${name}’s`);
      // the shared helper's own wait is five seconds; past it, the run's own, sized as its other waits
      await newChatIn(p, project.name).catch((error: unknown) => {
        if (!String(error).includes('is the selected tab')) throw error;
      });
      const known = new Set(unstarted);
      const id = await until(`${name}’s new chat, the selected tab`, 60_000, async () => {
        const fresh = value(await invoke(p, 'session.intent.list', undefined)).intents.find((i) => !known.has(i.appSessionId as string));
        if (fresh === undefined) return null;
        const selected = await activeMainTab(p).evaluateAll((tabs) => tabs[0]?.getAttribute('data-tab-id') ?? null);
        return selected === `session:${await addressed(p, fresh.appSessionId as string)}` ? (fresh.appSessionId as string) : null;
      }, () => 'no new chat of the project became the selected tab');
      await expectNewChatInFront(p, project.name, { timeout: 30_000 });
      value(await invoke(page(), 'session.intent.patch', { appSessionId: id as AppSessionId, patch: { model: config.model } }));
      await composer(page()).click();
      await page().keyboard.type(prompt);
      await page().keyboard.press('Enter');
      const sess: Session = { name, appId: id as AppSessionId, sid: '' };
      made.sessions.set(name, sess);
      sess.sid = await until(`${name}'s engine session`, 120_000, async () => (await recordOf(sess))?.engineSessionId ?? null);
      value(await invoke(page(), 'session.setKeep', { appSessionId: sess.appId, keep: true })); // no idle release
      return sess;
    };
    /** A message the person types in the session's composer and sends, the session shown first. */
    const say = async (sess: Session, text: string) => {
      refuseOnceHalted('a prompt');
      await (await sidebarRow(page(), { appSessionId: sess.appId })).click();
      await expect(composer(page())).toBeVisible({ timeout: 30_000 });
      await composer(page()).click();
      await page().keyboard.type(text);
      await page().keyboard.press('Enter');
      await expect(composer(page()), 'the box emptied: sent').toHaveText('', { timeout: 15_000 });
    };
    /** The session's process stopped from the app, and seen gone: no holder, no engine process of its id. */
    const stopSession = async (sess: Session) => {
      value(await invoke(page(), 'session.stop', { appSessionId: sess.appId, reason: 'stop' }));
      await until('the session with no process', 60_000, async () => (await noProcess(sess)) && engineProcessOf(made.s!, sess.sid) === null);
    };
    /** The started process of a session read from itself (M5's Decisions): the run's engine, in the scratch, on the run's stand-in. */
    const proven = (sess: Session) => {
      const found = engineProcessOf(made.s!, sess.sid);
      if (found === undefined) throw new SetupFault('the account’s processes could not be scanned for the session’s engine');
      if (found === null) throw new SetupFault('no engine process of the session runs');
      const problems = startedProcessProblems(found.line, engineWant(made.s!, config.model));
      if (problems.length > 0) throw new SetupFault(`the session’s process did not run inside the scratch: ${problems.join('; ')}`);
      return found.pid;
    };
    /**
     * A failure's board, as the door and sminos saw it, through publicText with every note's words left out: the door's
     * calls (each line's act, task, keys and session, and its verdict, never its text), `chat --since` the step's start,
     * `task waiting`, `task list`, each task's `show`, each session's engine process (its command line to its
     * environment), and MAWS's own log lines of the board and its waker under the scratch's profile.
     */
    const boardDump = async (label: string) => {
      const s = made.s;
      if (s === null) return;
      const read = async (args: string[]) => {
        const r = await boardSminos(s, args);
        if (r.status !== 0) return { status: r.status, stderr: r.stderr.slice(-2_000) };
        try {
          return notesHidden(JSON.parse(r.stdout));
        } catch {
          return notesHidden(r.stdout.split('\n').filter(Boolean).map((line) => { try { return JSON.parse(line) as unknown; } catch { return line; } }));
        }
      };
      const listing = await read(['task', 'list', '--json']);
      const taskIds = JSON.stringify(listing).match(/"id":"(t[0-9]+)"/g)?.map((m) => m.slice(6, -1)) ?? [];
      const door = doorActs(doorCalls(s).map((c) => c.lines)).map((act) => ({ call: act.call, act: act.act, task: act.task, key: act.key, keys: act.keys, session: act.session, wake: act.wake, answer: answerOf(act) }));
      const processes = Object.fromEntries([...made.sessions.values()].map((sess) => {
        const found = sess.sid === '' ? null : engineProcessOf(s, sess.sid);
        return [sess.name, found === undefined ? 'unscanned' : found === null ? null : { pid: found.pid, command: processWords(found.line, Infinity) }];
      }));
      const logs: string[] = [];
      const walk = (dir: string, depth: number) => {
        for (const entry of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
          const path = join(dir, entry.name);
          if (entry.isDirectory() && depth < 4) walk(path, depth + 1);
          else if (entry.isFile() && entry.name.endsWith('.log')) logs.push(...readFileSync(path, 'utf8').split('\n').filter((line) => /board|waker|task/i.test(line)).map((line) => `${entry.name}: ${line.slice(0, 600)}`));
        }
      };
      walk(s.profile, 0);
      // every sminos bridge of the scratch: its session, and its parent, alive or not, to tell a stopped session's
      // bridge left behind from a started one's own
      const scanned = processOps.scan() ?? [];
      const bridges = scanned.filter((p) => marked(p.line, s.marks) && / bridge --session /.test(` ${processWords(p.line, 8)} `)).map((p) => {
        const session = /--session\s+(\S+)/.exec(p.line)?.[1] ?? null;
        const parent = Number(spawnSync('ps', ['-o', 'ppid=', '-p', String(p.pid)], { encoding: 'utf8' }).stdout.trim()) || null;
        const parentLine = parent === null ? null : (scanned.find((q) => q.pid === parent)?.line ?? null);
        return { pid: p.pid, session, parent, parentCommand: parentLine === null ? null : processWords(parentLine, 2) };
      });
      const dump = { since: stepAt, timeline: stepTimeline?.() ?? null, bridges, door, chat: await read(['chat', '--since', stepAt, '--json']), waiting: await read(['task', 'waiting', '--json']), list: listing, show: Object.fromEntries(await Promise.all([...new Set(taskIds)].map(async (id) => [id, await read(['task', 'show', id, '--json'])]))), processes, appLog: logs.slice(-300) };
      writeFileSync(join(config.out, `${label}-FAILED-board.json`), publicOf(JSON.stringify(dump, null, 1)));
    };
    /** The model requests the stand-in took since `since` whose body holds `text`. */
    // A Done's notice (B6: the second form, its note the words), read on a request's decoded texts, never its raw body,
    // where the words' quotation is escaped again
    const requestsHolding = (notice: NoticeWant, since: number) => made.stub!.requests.filter((r) => Date.parse(r.at) >= since && holdsNotice(textsOf(r.body), notice));
    const rowsHold = (from: Row[], notice: NoticeWant) => from.some((r) => holdsNotice(textsOf(r), notice));
    const listed = async () => Object.fromEntries((await openTasks(made.s!)).map((task) => [task.id, task])) as Record<string, StoreTask>;
    const outcomeOf = async (task: string, key: string) => ((await taskOf(made.s!, task)).outcomes ?? []).find((o) => o.key === key);
    const waitingKeys = async () => (await sminosJson<{ waiting: { key: string; task: string }[] }>(made.s!, ['task', 'waiting', '--json'])).waiting;
    /** A press of an act on a card, refused once the run is stopping; the door's new act lines it handed, by the run's count. */
    const press = async (id: string, name: string) => {
      refuseOnceHalted('an act');
      const before = acts().length;
      await cardButton(page(), id, name).click();
      return until(`the door handed ${name} on ${id}`, 30_000, () => {
        const fresh = acts().slice(before).filter((a) => a.act !== 'seen');
        return fresh.length > 0 ? fresh : null;
      });
    };
    /** The card of a task chosen, any `seen` it sends first applied (B2's P13), so an act after it is the only one. */
    const choose = async (id: string) => {
      await openBoard();
      await taskRow(page(), id).getByRole('button').first().click();
      await expect(taskCard(page(), id)).toBeVisible({ timeout: 15_000 });
      await until(`${id} read as seen`, 15_000, async () => !(await taskOf(made.s!, id)).updated);
    };

    // ---- 0. the setup, checked before anything is read off it ---------------------------------------------------
    await step(0, 'setup', async () => {
      if (made.daemonBefore === null) throw new SetupFault(`${ENGINE_DAEMON_DIR} cannot be listed: what the run leaves there could not be told from what was there`);
      // the model: a paid run's stand-in forwards to the relay, looked at first; a dry run's has nothing to forward to
      // (no route and no token: its script answers every request, and the teardown holds it to none forwarded)
      if (!dry) {
        const down = await relayDown(RELAY_URL);
        if (down !== null) throw new SetupFault(`no model: ${down}`);
      }
      // each request's shape and how it was answered, kept as it comes: a reply the script did not give names its cause
      const answer = (request: ModelRequest): StubAnswer => {
        const reply = dry ? dryScript(request) : { forward: true as const };
        const how = reply === undefined ? 'fixed text' : 'then' in reply ? 'held' : 'forward' in reply ? 'forward' : reply.stop === 'tool_use' ? 'the prompt’s Bash call' : 'text';
        appendFileSync(join(config.out, 'stand-in-requests.jsonl'), `${publicOf(JSON.stringify({ n: request.n, at: request.at, main: request.main, ...requestShape(request.body), answer: how }))}\n`);
        return reply;
      };
      const script = hold.around(answer);
      made.stub = await startModelStub('OK', dry ? { script } : { script, forward: { url: RELAY_URL, model: MODEL_ID, price: MODEL_PRICE, capUsd: config.budget } });
      const scratch = (made.s = writeAppScratch(config, made.stub.url));
      // the installed command at the set's version 6 or later (B6's M6): an older one stops the run here
      const { set } = await readerSetOk(scratch);
      if (made.daemonBefore.includes(engineDaemonEntry(scratch.config))) throw new SetupFault(`${ENGINE_DAEMON_DIR}/${engineDaemonEntry(scratch.config)} was there before the run: what is in it could not be told the run’s`);
      const guard = (made.guard = new SpendGuard(scratch, config.budget, (why, killed) => {
        record({ step: 'spend-cap', why, killed: killed ?? 'the scan failed' });
        stopRun(`the run's spend cap stopped it: ${why}`);
      }));
      guard.start();
      // the scratch's own sminos daemon, as every machine the board serves runs one: what a call leaves owed is its to
      // deliver. Its line and start from one look at the child the run spawned (childSnapshot), proven the scratch's,
      // and its identity kept only then; the teardown ends it through the child itself
      const daemonChild = (made.sminosDaemonChild = startScratchDaemon(scratch));
      const daemonPid = daemonChild.pid!;
      const daemonRuns = () => daemonChild.exitCode === null && daemonChild.signalCode === null;
      const daemon = await until('the scratch’s sminos daemon, holding its run lock', 30_000, () => {
        const seen = childSnapshot(daemonPid, daemonRuns, () => processOps.scan());
        const lock = scratchDaemonLock(scratch);
        return seen !== null && lock?.startsWith(`pid ${daemonPid} `) ? { ...seen, lock } : null;
      }, () => `its process ${daemonRuns() ? 'runs' : 'exited'}, the lock reads ${JSON.stringify(scratchDaemonLock(scratch))}`).catch((error: unknown) => {
        throw new SetupFault(`the scratch’s sminos daemon did not come up: ${String(error)}`);
      });
      const daemonWrong = scratchDaemonProblems(daemon.line, daemon.lock, { pid: daemonPid, sminosHome: scratch.sminosHome, home: scratch.home });
      if (daemonWrong.length > 0) throw new SetupFault(`the run’s sminos daemon is not the scratch’s own: ${daemonWrong.join('; ')}`);
      made.sminosDaemon = { pid: daemonPid, identity: daemon.start, command: processWords(daemon.line, 4) };
      await launch(scratch, '1');
      const processes = appProcesses(scratch, '1');
      // the board on, read through the door, and the waker running: the probe read the installed plugin's manifest
      const state = await boardReady(true);
      await until('a door call’s environment', 30_000, () => existsSync(scratch.doorEnv));
      const doorEnv = doorEnvOk(scratch, 'at the first door call');
      await openBoard();
      await expect(boardPage(page()).locator('[data-task-list-note="empty"]')).toContainText(BOARD_WORDS.empty, { timeout: 30_000 });
      await picture('0-board-empty');
      await backToTabs(page());
      // S1, started in the app: a member of the scratch project with its bridge up, and the commands its shell finds the
      // installed plugins' own (sminos's start guide needs an enrolled machine identity, which a scratch home has none of,
      // B2's M5; what its start hooks put in its context is kept as seen)
      const s1 = await startSession('S1', oneCall('command -v sminos task', 'its output'));
      // the installed plugins reached the engine MAWS launched, first: their skills in S1's listing, and sminos's start
      // hook made S1 a member with its bridge up (its start guide says nothing to an unenrolled machine, so no hook row
      // proves it). Without them nothing after is the product's, so the run stops here and says so
      const listed = await until('S1’s skill listing', 60_000, () => {
        const seen = pluginSkills(rows(s1), ['sminos', 'task']);
        return seen.listed ? seen : null;
      });
      if (listed.missing.length > 0) throw new SetupFault(`the scratch configuration’s plugins did not reach the engine MAWS launched: S1 lists no skill of ${listed.missing.join(', ')}`);
      const member = await until('S1 a member of the scratch project', 60_000, async () => (await membersOf(scratch)).find((m) => m.session === s1.sid) ?? null).catch(() => {
        throw new SetupFault('S1, started with no --plugin-dir of the plugins, is no member of the scratch project: sminos’s start hook did not run in the engine MAWS launched');
      });
      if ((await bridgeOf(scratch, s1.sid)) === null) throw new SetupFault('S1’s bridge under the scratch sminos home does not answer');
      const call = await until('S1’s `command -v`', TURN_MS, () => bashCallsFrom(rows(s1), 0).find((c) => c.command.includes('command -v') && c.result !== null));
      await idle(s1);
      const pid = proven(s1);
      const found = call.result!.split('\n').map((l) => l.trim()).filter(Boolean);
      const wrong = commandProblems(found, [{ command: 'sminos', dirs: scratch.commandDirs.sminos }, { command: 'task', dirs: scratch.commandDirs.task }], (p) => (existsSync(p) ? realpathSync(p) : p), scratch.root);
      if (wrong.length > 0) throw new SetupFault(`S1’s shell does not run the installed plugins’ commands: ${wrong.join('; ')}`);
      const starts = await until('S1’s start context', 30_000, () => {
        const contexts = hookContextFrom(rows(s1), 0);
        return contexts.length > 0 ? contexts : null;
      }).catch(() => []);
      return {
        model: dry ? 'scripted by the stand-in, with no forward target (DRY)' : config.model,
        commit: scratch.commit, set, commandDirs: scratch.commandDirs.sminos.length, processes, state, doorEnv, permissionMode: PERMISSION_MODE, engineDaemon: engineDaemonEntry(scratch.config),
        sminosDaemon: { pid: made.sminosDaemon!.pid, words: made.sminosDaemon!.command }, session: s1.sid, pid, plugins: listed.skills, member: { alias: member.alias, state: member.state, engine: member.engine?.kind ?? null }, bridge: true, found: found.length,
        starts: starts.map((c) => ({ hook: c.hook, text: c.text.slice(0, 300) })),
        ...(dry && { branch: 'DRY: the relay not looked at, and the stand-in given no forward target' }),
      };
    }, { model: true });
    if (made.s === null || made.maws === null) throw new Error('step 0 passed with no scratch or no app');
    const scratch: AppScratch = made.s;

    // ---- 1. three tasks assigned in one Bash call; the command lists them, each target MAWS's and running (C.j) ----
    const ids = { console: '', rotate: '', billing: '' };
    const s1 = () => made.sessions.get('S1')!;
    await step(1, 'assigned', async () => {
      const sess = s1();
      const before = bashCallsFrom(rows(sess), 0).length;
      const assign = [`task assign-human --class blocking --title "${TITLES.console}" --body-file console.md`, `task assign-human --class needed --title "${TITLES.rotate}"`, `task assign-human --class blocking --title "${TITLES.billing}"`].join(' && ');
      await say(sess, oneCall(assign, 'the three ids it printed'));
      const call = await until('the three assignments', TURN_MS, () => bashCallsFrom(rows(sess), 0).slice(before).find((c) => c.command.includes('assign-human') && c.result !== null));
      const tasks = await until('three open tasks', 30_000, async () => {
        const open = await openTasks(scratch);
        return open.length === 3 ? open : null;
      });
      for (const [k, title] of [['console', TITLES.console], ['rotate', TITLES.rotate], ['billing', TITLES.billing]] as const) ids[k] = tasks.find((task) => task.title === title)!.id;
      for (const id of Object.values(ids)) expect(call.result, `${id} printed`).toContain(id);
      await idle(sess);
      const list = await boardSminos(scratch, ['task', 'list']);
      expect(list.status, list.stderr).toBe(0);
      const at = (id: string) => list.stdout.search(new RegExp(`\\b${id}\\b`));
      expect(Object.values(ids).every((id) => at(id) >= 0), 'the three listed').toBe(true);
      expect(at(ids.console), 'the first blocking task first').toBeLessThan(Math.min(at(ids.billing), at(ids.rotate)));
      for (const task of tasks) expect(task.target, `${task.id}’s target`).toMatchObject({ session: sess.sid, runner: 'maws', state: 'running' });
      writeFileSync(join(config.out, '1-list.txt'), publicOf(list.stdout));
      return { ids, targets: tasks.map((t) => ({ id: t.id, class: t.class, runner: t.target.runner, state: t.target.state })), notification: 'not observable by the rig: whether the machine raised one for the blocking tasks is for the person who watches the run (the last section, entry 8)' };
    }, { model: true });

    // ---- 2. the Tasks row, S1's mark on each surface, the page, and ⇧⌘J (C.a, C.i; "The built look") ----------------
    await step(2, 'marked', async () => {
      const sess = s1();
      const p = page();
      await expect(tasksRow(p).locator('[data-tasks-count="warning"]')).toHaveText(blocking(2), { timeout: 30_000 });
      // S1 in front: the mark on its tree row and on its tab, and its row under Needs attention (N4 to N8)
      const row = await sidebarRow(p, { appSessionId: sess.appId });
      await row.click();
      const at = await addressed(p, sess.appId);
      await expect(row.getByRole('img', { name: TASK_FOR_YOU }), 'S1’s tree row').toHaveText(TASK_MARK, { timeout: 15_000 });
      await expect(p.locator(`[role="tab"][data-tab-id="session:${at}"]`).getByRole('img', { name: TASK_FOR_YOU }), 'S1’s tab').toHaveText(TASK_MARK, { timeout: 15_000 });
      await expect(await underNeedsAttention(p, sess), 'under Needs attention').toHaveCount(1, { timeout: 15_000 });
      await showView(p, 'Projects');
      await picture('2a-sidebar');
      // the mark pulses while S1 works: a turn whose reply the stand-in holds, pictured, then let go (N5)
      const mark = row.getByRole('img', { name: TASK_FOR_YOU });
      hold.arm();
      await say(sess, 'Reply with only OK.');
      await until('S1’s reply held at the stand-in', TURN_MS, () => hold.holding);
      await expect(mark, 'the mark pulses while S1 works').toHaveClass(/animate-pulse/, { timeout: 15_000 });
      await picture('2a-working-pulse');
      hold.release();
      await idle(sess);
      await expect(mark, 'and rests once the turn ends').not.toHaveClass(/animate-pulse/, { timeout: 15_000 });
      await shot(mainTabs(p), '2b-tab-strip');
      // its session cards' "Waiting for you": the task's line with the mark (N10)
      const cards = await showSessionCards(p);
      await expect(cards.getByRole('region', { name: 'Waiting for you', exact: true }).locator(`[data-waiting-card-line="${await addressed(p, `board:${ids.console}`)}"]`)).toContainText(`${TASK_MARK}${TITLES.console}`, { timeout: 15_000 });
      await picture('2c-waiting-for-you');
      await row.hover();
      await sleep(1_500);
      await picture('2d-hover-card');
      // the Overview card: the mark, the task's line, and its Open, which shows the board at the task (N9)
      await made.maws!.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('tab.overview')?.click());
      const card = p.locator('[data-region="main"]').getByRole('dialog', { name: 'Overview' }).locator(`[data-card="${at}"]`);
      await expect(card.getByRole('img', { name: TASK_FOR_YOU }), 'the Overview card’s mark').toBeVisible({ timeout: 15_000 });
      await expect(card.locator('[data-board-line]').filter({ hasText: ids.console })).toBeVisible({ timeout: 15_000 });
      await picture('2e-overview-card');
      await card.getByRole('button', { name: TASKS.openLineName(ids.console), exact: true }).click();
      await expect(taskCard(p, ids.console), 'Open shows the board at the task').toBeVisible({ timeout: 15_000 });
      // the page: its heading, the three tasks under their classes as the command lists them (C.a), at 1440 and 1200 px
      await expect(pageTitle(p).getByRole('heading', { level: 1, name: TASKS.row, exact: true })).toBeVisible();
      await expect(boardPage(p).locator('[data-task-group="blocking"] [data-task-row]')).toHaveCount(2, { timeout: 15_000 });
      await expect(boardPage(p).locator('[data-task-group="needed"] [data-task-row]')).toHaveCount(1);
      const tasks = await listed();
      for (const id of Object.values(ids)) await expect(taskRow(p, id), `${id} as the command lists it`).toContainText(tasks[id]!.title);
      await choose(ids.console);
      await picture('2f-page-1440');
      await made.maws!.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(1200, 900)));
      await sleep(1_000);
      await picture('2g-page-1200');
      await wide();
      // ⇧⌘J from another session, the board closed: the board opens at t1 and no tab moves (N10, Q12)
      await backToTabs(p);
      const other = await newChatTab(p, made.s!.work);
      await expect(boardPage(p), 'the board closed').toHaveCount(0);
      const tabs = await tabIds(p);
      await made.maws!.app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('attention.next')?.click());
      await expect(taskCard(p, ids.console), '⇧⌘J shows the board at the task').toBeVisible({ timeout: 15_000 });
      expect(await tabIds(p), 'and moves no tab').toEqual(tabs);
      await picture('2h-jump-to-t1');
      // the empty chat this check opened, closed: the project's "+" would bring it forward for a later session's start
      await backToTabs(p);
      const otherTab = mainTabs(p).locator(`[role="tab"][data-tab-id="session:${await addressed(p, other.id)}"]`);
      await expect(otherTab).toHaveAttribute('aria-selected', 'true');
      await menu(made.maws!.app, 'tab.close');
      await expect(otherTab, 'the empty chat closed').toHaveCount(0, { timeout: 15_000 });
      return {
        rows: Object.keys(tasks).length,
        surfaces: 'project row, tab, Needs attention, Waiting for you, hover card, Overview card, page at 1440 and 1200 px; one marked session (S1), the run has no other',
        pulse: 'seen: the mark pulsing while a turn of S1 ran, its reply held at the stand-in, and at rest after',
      };
    }, { model: true });
    // ---- 3. a task completed while its asker runs: the notice by sminos, a turn, nothing of MAWS (C.b, C.c) ---------
    await step(3, 'done-running', async () => {
      const sess = s1();
      await idle(sess);
      await choose(ids.billing);
      doorEnvOk(scratch, 'before the Done');
      const before = { rows: rows(sess).length, launches: launches(sess), wrote: mawsWrote(sess), tells: tells().length, at: Date.now() };
      await noteField(page(), ids.billing).fill(TYPED.billing);
      const sent = await press(ids.billing, BOARD_WORDS.done);
      expect(sent.map(actEvidence), 'one line, the Done').toMatchObject([{ act: 'done', task: ids.billing }]);
      expect(await verdict(sent[0]!), 'applied, told now').toMatchObject({ verdict: 'applied', told: 'now' });
      const done = await until('t3 closed', 30_000, async () => {
        const t = await taskOf(scratch, ids.billing);
        return t.state === 'done' ? t : null;
      });
      const outcome = (done.outcomes ?? []).find((o) => o.kind === 'done')!;
      expect(outcome.send, 'told now: a sending owed, written with the act').not.toBeNull();
      await expect(tasksRow(page()).locator('[data-tasks-count="warning"]')).toHaveText(blocking(1), { timeout: 15_000 });
      const closed = await boardSminos(scratch, ['task', 'list', '--closed']);
      expect(closed.stdout, 'the closed list holds it').toMatch(new RegExp(`\\b${ids.billing}\\b`));
      // the notice reaches the running session as a peer's arrival and starts its turn: in the model's request, then the transcript
      const notice = doneOf(ids.billing, TYPED.billing);
      await until('a model request holding the notice', TURN_MS, () => requestsHolding(notice, before.at).length > 0);
      await until('the notice in S1’s transcript', 60_000, () => rowsHold(rows(sess).slice(before.rows), notice));
      await idle(sess);
      const sentOutcome = await until('the notice sent', 60_000, async () => {
        const o = await outcomeOf(ids.billing, outcome.key);
        return o?.send?.state === 'sent' ? o : null;
      });
      expect(sentOutcome.send).toMatchObject({ state: 'sent', how: 'notice' });
      expect(mawsWrote(sess), 'MAWS wrote no message into the session').toBe(before.wrote);
      expect(launches(sess), 'no process was started').toBe(before.launches);
      expect(tells().length, 'the door was handed no tell').toBe(before.tells);
      return { key: outcome.key, send: { state: sentOutcome.send?.state, how: sentOutcome.send?.how } };
    }, { model: true });

    // ---- 4. S1 ended from the app: gone, the box drawn, the mark standing, and nothing starts it (N7, N12, Q14) -----
    let who = '';
    await step(4, 'ended', async () => {
      const sess = s1();
      const before = { launches: launches(sess), tells: tells().length };
      await stopSession(sess);
      const gone = await until('t1’s target gone', 60_000, async () => {
        const t = (await listed())[ids.console];
        return t?.target.state === 'gone' ? t : null;
      });
      expect(gone.target.runner, 'still MAWS’s').toBe('maws');
      who = whoOf(gone);
      await choose(ids.console);
      await expect(taskCard(page(), ids.console).getByRole('checkbox', { name: BOARD_WORDS.wake(who) }), 'a blocking task’s box, ticked').toBeChecked({ timeout: 15_000 });
      await expect(taskCard(page(), ids.console).locator('[data-task-sentence]')).toHaveText(BOARD_WORDS.mawsWoken(who));
      await picture('4a-card-with-box');
      await choose(ids.rotate);
      await expect(taskCard(page(), ids.rotate).getByRole('checkbox', { name: BOARD_WORDS.wake(who) }), 'a needed task’s box, clear').not.toBeChecked({ timeout: 15_000 });
      await expect(taskCard(page(), ids.rotate).locator('[data-task-sentence]')).toHaveText(BOARD_WORDS.maws(who));
      const row = await sidebarRow(page(), { appSessionId: sess.appId });
      await expect(row.getByRole('img', { name: TASK_FOR_YOU }), 'the mark stands on a stopped session').toHaveText(TASK_MARK);
      await expect(await underNeedsAttention(page(), sess), 'and under Needs attention').toHaveCount(1);
      await showView(page(), 'Projects');
      await picture('4b-stopped-marked');
      await quiet(QUIET_MS, nothingOf(sess, before));
      expect(launches(sess), 'no start of S1').toBe(before.launches);
      return { who, quietS: QUIET_MS / 1_000 };
    });

    // ---- 5. what waits, waits: a Done with the box untouched on a needed task (C.e) -------------------------------
    await step(5, 'next-start', async () => {
      const sess = s1();
      await choose(ids.rotate);
      doorEnvOk(scratch, 'before the Done');
      const before = { launches: launches(sess), tells: tells().length };
      await noteField(page(), ids.rotate).fill('Rotated.');
      const sent = await press(ids.rotate, BOARD_WORDS.done);
      expect(sent.map(actEvidence), 'the box untouched: no wake').toMatchObject([{ act: 'done', task: ids.rotate, wake: false }]);
      expect(await verdict(sent[0]!), 'applied, told at the next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      const done = await until('t2 closed', 30_000, async () => {
        const t = await taskOf(scratch, ids.rotate);
        return t.state === 'done' ? t : null;
      });
      const outcome = (done.outcomes ?? []).find((o) => o.kind === 'done')!;
      expect(outcome, 'told at the next start: nothing sent').toMatchObject({ wake: false, send: null });
      await quiet(60_000, nothingOf(sess, before));
      expect(launches(sess), 'no start of S1, from the press on').toBe(before.launches);
      expect((await waitingKeys()).map((w) => w.key), 'still waiting').toContain(outcome.key);
      return { key: outcome.key };
    });

    // ---- 6. a start: the Done that asked for a wake, the session brought up and told by the door (C.d, C.f, C.g, C.h) ---
    await step(6, 'started', async () => {
      const sess = s1();
      await choose(ids.console);
      doorEnvOk(scratch, 'before the Done');
      const since = new Date(Date.now() - 1_000).toISOString(); // the cursor in the project's log, by B2's method
      const baseline = await chatSince(scratch, since);
      const before = { rows: rows(sess).length, launches: launches(sess), wrote: mawsWrote(sess), tabs: await tabIds(page()), at: Date.now() };
      await expect(taskCard(page(), ids.console).getByRole('checkbox', { name: BOARD_WORDS.wake(who) })).toBeChecked();
      await noteField(page(), ids.console).fill(TYPED.done);
      const pressedAt = Date.now();
      const sent = await press(ids.console, BOARD_WORDS.done);
      // from the press on, how sminos reads t1's target, each change with its time: with the launch's time and each
      // tell's time and verdict, the lag between a start and the door's reading it running (round 6's measure)
      const seen: { at: string; state: string | null; runner: string | null }[] = [];
      const receipts: Record<string, unknown>[] = []; // each receipt state of S1's, as first seen (one is removed once settled)
      const modes: Record<string, unknown>[] = [];
      const keep = (into: Record<string, unknown>[], items: Record<string, unknown>[]) => {
        for (const item of items) if (!into.some((had) => JSON.stringify(had) === JSON.stringify(item))) into.push({ seenAt: new Date().toISOString(), ...item });
      };
      let watching = true;
      const watcher = (async () => {
        while (watching && stopping === null) {
          const r = await boardSminos(scratch, ['task', 'waiting', '--json']).catch(() => null);
          if (r?.status === 0) {
            try {
              const rowsOf1 = (JSON.parse(r.stdout) as { waiting: { task: string; target?: { state?: string; runner?: string } }[] }).waiting.filter((w) => w.task === ids.console);
              const state = rowsOf1.length === 0 ? 'not waiting' : (rowsOf1[0]!.target?.state ?? null);
              const runner = rowsOf1[0]?.target?.runner ?? null;
              if (seen.at(-1)?.state !== state || seen.at(-1)?.runner !== runner) seen.push({ at: new Date().toISOString(), state, runner });
            } catch {
              // an unreadable answer is no change
            }
          }
          const held = holderDeliveries(scratch, sess.sid);
          keep(receipts, held.receipts);
          keep(modes, held.modes);
          await sleep(500);
        }
      })();
      const iso = (ms: number | null | undefined) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
      const timeline = () => {
        const calls = doorCalls(scratch);
        const launched = metaRows(journal(sess), 'spawn').slice(before.launches).map((r) => r.at);
        const running = seen.find((x) => x.state === 'running' && x.runner === 'maws')?.at ?? null;
        const tellsToS1 = tells().filter((t) => t.task === ids.console && t.session === sess.sid).map((t) => ({ key: t.key, sentAt: iso(calls[t.call]?.at), answeredAt: iso(calls[t.call]?.answeredAt), verdict: answerOf(t)?.verdict ?? null, reason: answerOf(t)?.reason ?? null }));
        const first = launched[0] === undefined ? null : Date.parse(String(launched[0]));
        const held = holderDeliveries(scratch, sess.sid);
        keep(receipts, held.receipts);
        keep(modes, held.modes);
        const pushed = receipts.map((r) => (r.attempt as { at?: unknown; state?: unknown } | null) ?? null).find((a) => a?.state === 'pushed' && typeof a.at === 'string')?.at as string | undefined;
        const applied = tellsToS1.find((t) => t.verdict === 'applied') ?? null;
        const words = scratchDaemonWords(scratch);
        const delivery = {
          by: deliveredBy(pushed ?? null, { sentAt: applied?.sentAt ?? null, answeredAt: applied?.answeredAt ?? null }),
          record: 'sminos records no deliverer: read from the receipt’s push against the door call that applied the tell',
          pushedAt: pushed ?? null, receipts, modes,
          daemonLog: words.log.filter((line) => line.slice(0, 24) >= (iso(pressedAt) ?? '')),
          daemonOut: words.out.slice(-40),
        };
        return { pressedAt: iso(pressedAt), launchedAt: launched, firstRunningMaws: running, launchToRunningMs: first === null || running === null ? null : Date.parse(running) - first, tells: tellsToS1, target: seen, delivery };
      };
      stepTimeline = timeline;
      expect(sent.map(actEvidence), 'the box untouched: a wake').toMatchObject([{ act: 'done', task: ids.console, wake: true }]);
      expect(await verdict(sent[0]!), 'applied, told by MAWS').toMatchObject({ verdict: 'applied', told: 'maws' });
      const done = await until('t1 closed', 30_000, async () => {
        const t = await taskOf(scratch, ids.console);
        return t.state === 'done' ? t : null;
      });
      const doneKey = (done.outcomes ?? []).find((o) => o.kind === 'done')!.key;
      // the setup's check on the started process first, and only if it holds, what it was told
      await until('S1 started in the background', 120_000, () => launches(sess) > before.launches).catch(() => {
        throw new SetupFault('the Done’s wake started no process of S1 within two minutes');
      });
      try {
        const pid = await until('S1’s engine process', 60_000, () => engineProcessOf(scratch, sess.sid) ?? null).then(() => proven(sess));
        const notice = doneOf(ids.console, TYPED.done);
        // what reaches a started session, in order, each with its own wait: the waker's tell handed to the door, the
        // door's applied verdict, the notice in the project's log for S1, and only then the engine's rows (a resumed
        // engine writes nothing until a message opens a turn)
        const toS1 = () => tells().filter((t) => t.task === ids.console && t.session === sess.sid);
        const answered = () => JSON.stringify(toS1().map((t) => ({ key: t.key, keys: t.keys, answer: answerOf(t) })));
        await until('the waker’s tell of t1 to S1, handed to the door', 60_000, () => toS1().length > 0, () => `the waker handed the door no tell of t1 for S1 within 60 s of its start (${tells().length} tells in all)`);
        await until('the door’s applied verdict on a tell of t1', 60_000, () => toS1().some((t) => answerOf(t)?.verdict === 'applied'), () => `the door applied no tell of t1 within 60 s; its answers: ${answered()}`);
        await until('the notice to S1 in the project’s log', 60_000, async () => newEvents(baseline, await chatSince(scratch, since)).some((e) => isNoticeTo(e, sess.sid)), () => 'the door applied the tell, and no notice to S1 was appended to the project’s log within 60 s');
        await until('S1’s transcript under the scratch configuration', TURN_MS, () => rows(sess).length > before.rows, () => 'the notice to S1 is in the project’s log, and S1’s started engine wrote nothing: no turn opened');
        const first = await until('the started session’s first message', TURN_MS, () => firstMessageFrom(rows(sess), before.rows));
        expect(holdsNotice([first.text], notice), `its first message is the notice: ${first.text.slice(0, 300)}`).toBe(true);
        // the start context: a SessionStart hook's output, recorded as the session resumes, on some paths after the
        // notice's row, so waited for; it names the three acts, with no title and no note
        const context = await until('the start line naming the act', TURN_MS, () => {
          const text = hookContextFrom(rows(sess), before.rows).map((c) => c.text).join('\n');
          return text.includes(`marked ${ids.console} done`) ? text : null;
        });
        expect(startLineProblems(context, [`marked ${ids.console} done`, `marked ${ids.billing} done`, `marked ${ids.rotate} done`], [...Object.values(TITLES), TYPED.done, TYPED.billing]), 'the start line').toEqual([]);
        // the started session's first request to the model carries the notice and the start context together
        const opening = await until('the started session’s first model request', TURN_MS, () => made.stub!.requests.find((r) => Date.parse(r.at) >= before.at && r.main) ?? null);
        expect(opening.answered, dry ? 'answered by the script' : 'forwarded to the model, not refused').toBe(dry ? 'script' : 'forwarded');
        const asked = textsOf(opening.body);
        expect(holdsNotice(asked, notice), 'its first request carries the notice').toBe(true);
        expect(startContextProblems(asked, context, [`marked ${ids.billing} done`, `marked ${ids.rotate} done`, `marked ${ids.console} done`]), 'and the start context, apart from the notice').toEqual([]);
        await idle(sess);
        expect(mawsWrote(sess), 'MAWS sent no message of its own').toBe(before.wrote);
        expect(await tabIds(page()), 'started in the background: no tab moved').toEqual(before.tabs);
        // the door was asked to tell it: every line for t1, naming S1 and the Done's key alone
        const told = tells();
        expect(tellProblems(told, { task: ids.console, session: sess.sid, keys: [doneKey] }), 'the telling').toEqual([]);
        const outcome = await until('the Done retold, sent and shown', 60_000, async () => {
          const o = await outcomeOf(ids.console, doneKey);
          return o?.retold && o.send?.state === 'sent' && o.shown ? o : null;
        });
        expect(outcome.send).toMatchObject({ state: 'sent', how: 'notice' });
        expect(outcome.shown?.session, 'shown to S1 by its start line').toBe(sess.sid);
        for (const id of [ids.billing, ids.rotate]) {
          const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.kind === 'done');
          expect(o?.shown?.session, `${id}’s outcome shown by the same start`).toBe(sess.sid);
        }
        expect((await waitingKeys()).filter((w) => Object.values(ids).includes(w.task)), 'nothing of the three waits').toEqual([]);
        // the project's log: exactly one new notice, the Done's, to S1; the note, the notice's words (B6), in no other event
        const after = await chatSince(scratch, since);
        const fresh = newEvents(baseline, after).filter((e) => e.kind === 'human' && e.notice === 'tasks');
        expect(writers.events(fresh), 'one notice past the cursor').toHaveLength(1);
        const theNotice = (e: (typeof fresh)[number]) => e.kind === 'human' && e.notice === 'tasks' && typeof e.text === 'string' && isNotice(e.text, notice); // the event's whole text, never a line of it
        expect(isNoticeTo(fresh[0]!, sess.sid) && theNotice(fresh[0]!), 'the Done’s notice, to S1').toBe(true);
        expect(writers.events(logFileEvents(scratch).filter((e) => !theNotice(e) && textsOf(e).some((text) => text.includes(TYPED.done)))), 'the note in no event of the log but the notice').toEqual([]);
        // and nothing more: no second process, notice or tell
        const counts = { launches: launches(sess), tells: told.length, notices: fresh.length };
        await quiet(QUIET_MS, () => (launches(sess) !== counts.launches ? 'a second process of S1' : tells().length !== counts.tells ? 'a second tell' : null));
        expect(launches(sess), 'exactly one start of S1').toBe(before.launches + 1);
        expect(writers.events(newEvents(baseline, await chatSince(scratch, since)).filter((e) => e.kind === 'human' && e.notice === 'tasks')), 'no second notice').toHaveLength(1);
        await expect((await sidebarRow(page(), { appSessionId: sess.appId })).getByRole('img', { name: TASK_FOR_YOU }), 'S1’s mark gone').toHaveCount(0, { timeout: 15_000 });
        await (await sidebarRow(page(), { appSessionId: sess.appId })).click();
        await sleep(1_500);
        await picture('6-started-transcript');
        writeFileSync(join(config.out, '6-transcript-tail.txt'), publicOf(rows(sess).slice(before.rows).map((r) => JSON.stringify({ type: r.type, attachment: r.attachment?.type ?? null, content: textsOf(r.message?.content ?? r.attachment?.content ?? '').join(' ').slice(0, 600) })).join('\n')));
        return { pid, doneKey, timeline: timeline(), tells: told.map(actEvidence), verdicts: told.map((t) => answerOf(t)?.verdict ?? null), retold: Boolean(outcome.retold), notice: first.text.slice(0, 300), openingRequest: opening.n, proven: 'the started process is the run’s engine by its real path, with the scratch’s HOME, configuration and sminos home, function hooks on, MAWS’s lane B, the run’s model and the run’s own model stand-in as its base URL; its transcript lies under the scratch configuration' };
      } catch (error) {
        await bounded('the started session’s rows', 15_000, Promise.resolve().then(() => writeFileSync(join(config.out, '6-started-rows.jsonl'), `${publicOf(rowsDiagnostic(rows(sess), before.rows, []))}\n`))).catch(() => undefined);
        throw error;
      } finally {
        watching = false;
        await bounded('the target’s watch', 15_000, watcher).catch(() => undefined);
      }
    }, { model: true });

    // ---- 7. a launch with no hook: the sminos plugin disabled, MAWS's door kept (C.g as ruled) ------------------------
    await step(7, 'no-hook', async () => {
      const s2 = await startSession('S2', oneCall(`task assign-human --class blocking --title "${TITLES.domain}"`, 'the id it printed'));
      const t4 = await until('t4 assigned', TURN_MS, async () => (await openTasks(scratch)).find((t) => t.title === TITLES.domain)?.id ?? null);
      await idle(s2);
      proven(s2);
      await stopSession(s2);
      setSminosPlugin(scratch, false);
      await relaunch(scratch, '1');
      appProcesses(scratch, '1');
      await boardReady(true);
      await until('t4’s target gone', 60_000, async () => (await listed())[t4]?.target.state === 'gone');
      await choose(t4);
      doorEnvOk(scratch, 'before the Done');
      await expect(taskCard(page(), t4).getByRole('checkbox')).toBeChecked({ timeout: 15_000 });
      const before = { launches: launches(s2), wrote: mawsWrote(s2), tells: tells().length, rows: rows(s2).length };
      await noteField(page(), t4).fill(TYPED.domain);
      const sent = await press(t4, BOARD_WORDS.done);
      expect(sent.map(actEvidence), 'the box ticked: a wake').toMatchObject([{ act: 'done', task: t4, wake: true }]);
      expect(await verdict(sent[0]!), 'applied, told by MAWS').toMatchObject({ verdict: 'applied', told: 'maws' });
      await until('S2 started', 120_000, () => launches(s2) > before.launches);
      await until('S2’s engine process', 60_000, () => engineProcessOf(scratch, s2.sid) ?? null);
      proven(s2);
      const doneKey = await until('t4’s outcome', 30_000, async () => ((await taskOf(scratch, t4)).outcomes ?? []).find((o) => o.kind === 'done')?.key ?? null);
      // the waker's ladder: a tell, or several under new keys after a kept refusal, until no new line comes for 30 s
      await until('a tell for t4', 120_000, () => tells().length > before.tells);
      let seen = tells().length;
      let calm = Date.now();
      await until('the telling settled', 240_000, () => {
        if (tells().length !== seen) {
          seen = tells().length;
          calm = Date.now();
        }
        return Date.now() - calm >= 30_000;
      });
      const told = tells().slice(before.tells);
      expect(tellProblems(told, { task: t4, session: s2.sid, keys: [doneKey] }), 'the telling').toEqual([]);
      // each tell's verdict as the door answered it, by its key, held against the outcome the store kept
      const verdicts = await until('the door’s answer to every tell', 30_000, () => (told.every((t) => answerOf(t) !== null) ? told.map(answerOf) : null)).catch(() => told.map(answerOf));
      const outcome = (await outcomeOf(t4, doneKey))!;
      expect(tellOutcomeProblems(verdicts, outcome), 'the telling, as the door answered it and the store kept it').toEqual([]);
      expect(launches(s2), 'S2 started once').toBe(before.launches + 1);
      expect(mawsWrote(s2), 'MAWS wrote no message').toBe(before.wrote);
      const reached = rowsHold(rows(s2).slice(before.rows), doneOf(t4, TYPED.domain));
      // the totals just checked, kept through the stop: a start or a tell the stop itself set off is counted
      const checked = { launches: before.launches + 1, tells: before.tells + told.length };
      await stopSession(s2);
      await quiet(QUIET_MS, nothingOf(s2, checked));
      // the plugin enabled again: S2 opened in the app, its start line names the act
      setSminosPlugin(scratch, true);
      await relaunch(scratch, '1');
      await boardReady(true);
      const rowsBefore = rows(s2).length;
      await say(s2, 'Reply with only OK.');
      const context = await until('S2’s start line naming the act', TURN_MS, () => {
        const text = hookContextFrom(rows(s2), rowsBefore).map((c) => c.text).join('\n');
        return text.includes(`marked ${t4} done`) ? text : null;
      });
      expect(startLineProblems(context, [`marked ${t4} done`], [TITLES.domain, TYPED.domain]), 'the start line').toEqual([]);
      await idle(s2);
      return { t4, tells: told.map(actEvidence), verdicts: verdicts.map((v) => v && { verdict: v.verdict, reason: v.reason, told: v.told }), retold: Boolean(outcome.retold), shown: outcome.shown ?? null, noticeReachedAHooklessLaunch: reached, quietS: QUIET_MS / 1_000 };
    }, { model: true });

    // ---- 8. the switch: off, no box and no start; on again, still none for an act that asked for none (Q18) ------------
    await step(8, 'switch', async () => {
      // S1 assigns one more blocking task, and its process is ended
      const sess = s1();
      await say(sess, oneCall(`task assign-human --class blocking --title "${TITLES.lease}"`, 'the id it printed'));
      const t5 = await until('t5 assigned', TURN_MS, async () => (await openTasks(scratch)).find((t) => t.title === TITLES.lease)?.id ?? null);
      await idle(sess);
      await stopSession(sess);
      await relaunch(scratch, '0');
      const processes = appProcesses(scratch, '0');
      const off = await boardReady(false);
      await until('t5’s target gone', 60_000, async () => (await listed())[t5]?.target.state === 'gone');
      await choose(t5);
      await expect(taskCard(page(), t5).getByRole('checkbox'), 'no box while the switch is off').toHaveCount(0);
      await picture('8-switch-off-card');
      doorEnvOk(scratch, 'before the Done');
      const before = { launches: launches(sess), tells: tells().length };
      await noteField(page(), t5).fill(TYPED.lease);
      const sent = await press(t5, BOARD_WORDS.done);
      expect(sent.map(actEvidence), 'no wake asked').toMatchObject([{ act: 'done', task: t5, wake: false }]);
      expect(await verdict(sent[0]!), 'applied, told at the next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      await quiet(60_000, nothingOf(sess, before));
      await relaunch(scratch, '1');
      appProcesses(scratch, '1');
      const on = await boardReady(true);
      await quiet(60_000, nothingOf(sess, before));
      expect(launches(sess), 'no start of S1, from the press on').toBe(before.launches);
      return { off, processes, on, t5 };
    }, { model: true });

    // ---- 9 to 14: the Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6's
    // Concrete Steps, the app's 1 to 6), the dry run's alone: the times, the toolbar, the view kept across a launch and
    // Reopen in the built app against the installed plugin's door, with no model. S is a session the rig made a member of
    // the scratch project by the plugin's own start hooks, its engine stood in for and gone (hookMember), so a human's act
    // on its tasks waits for its next start; its agent's acts are run from the rig's shell as S. What a reopen did not
    // make is read by outcome key, what was sent for each outcome (`task show --json`, which writes nothing) and the
    // `tasks` notices of the project's log by writer and seq. B3's tasks are all closed by now; the Open tab is B6's.
    const as6 = { CLAUDE_CODE_SESSION_ID: B6_ASKER };
    const b6 = { blocking: '', tagged: '', optional: '' }; // the three closed and reopened
    // two that stay open, so each filter and Newest are seen to hide or order a row: `second`, needed and untagged, made
    // after the tagged one; `elsewhere`, needed and tagged, asked from a project of its own
    const b6Open = { second: '', elsewhere: '' };
    let b6Since = '';
    let b6Done = '';
    let b6Project = '';
    // what a step could not prove because S is no member, or the second asker no member of a project of its own (step 9):
    // named in each such step's evidence, never passed over
    let b6NoMember: string | null = null;
    let b6NoProject: string | null = null;
    // the two seconds of B6's steps, each timed from a press or a command's return and judged through the load-aware
    // budget (latencyVerdict) on the machine as it was when B6's steps began; each wait runs long enough that the bound,
    // not the wait, is what fails
    const b6Load = machineLoad();
    const b6Started = Date.now();
    const MEASURED = 15_000;
    const twoSeconds = (label: string, from: number) => {
      const judged = latencyVerdict(label, Date.now() - from, 2_000, b6Load, b6Started);
      expect(judged.problem, label).toBeNull();
      return judged;
    };
    const shell = async (args: string[], extra: Record<string, string> = {}, input?: string) => {
      refuseOnceHalted('a command of the rig’s shell');
      return boardSminos(scratch, args, extra, input);
    };
    const toolbar = () => boardPage(page()).locator('[data-task-toolbar]');
    const view = (name: 'project' | 'class' | 'tag' | 'sort') => toolbar().locator(`[data-task-view="${name}"]`);
    const chooseView = async (name: 'project' | 'class' | 'tag' | 'sort', item: string) => {
      await view(name).click();
      await page().getByRole('menuitemradio', { name: item, exact: true }).click();
      await expect(page().getByRole('menu')).toHaveCount(0);
    };
    const searchField = () => toolbar().getByRole('searchbox', { name: BOARD_WORDS.searchName });
    const rowIds = () => boardPage(page()).locator('[data-task-row]').evaluateAll((all) => all.map((e) => e.getAttribute('data-task-row')).sort());
    /** The rows as drawn, in their order on the board: what a sort is read by. */
    const rowOrder = () => boardPage(page()).locator('[data-task-row]').evaluateAll((all) => all.map((e) => e.getAttribute('data-task-row')));
    const openIds = async () => (await openTasks(scratch)).map((t) => t.id).sort();
    const openTab = () => boardPage(page()).getByRole('tab', { name: new RegExp(`^${BOARD_WORDS.open}`) });
    const closedTab = () => boardPage(page()).getByRole('tab', { name: BOARD_WORDS.closed });
    /** A row of the tab shown pressed, and its card drawn. */
    const pick = async (id: string) => {
      await taskRow(page(), id).getByRole('button').first().click();
      await expect(taskCard(page(), id)).toBeVisible({ timeout: 15_000 });
    };
    /** Every task the store holds, each read whole by `task show --json`: what a reopen must leave as it was. */
    const allShown = async () => Promise.all((await sminosJson<{ tasks: { id: string }[] }>(scratch, ['task', 'list', '--all', '--json'])).tasks.map((t) => taskOf(scratch, t.id)));

    // ---- 9 (B6's 1): the installed reader at 6 or more; S a member; three tasks assigned from the rig's shell as S ---
    await step(9, 'b6-assigned', async () => {
      b6Since = new Date(Date.now() - 1_000).toISOString();
      const { set } = await readerSetOk(scratch);
      const member = await hookMember(scratch, scratch.sminosPlugin, B6_ASKER);
      // the second asker, a member of a project of its own: a directory beside the scratch's project, inside the scratch
      const elsewhere = join(dirname(scratch.work), 'elsewhere');
      mkdirSync(elsewhere);
      execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', elsewhere], { env: gitEnv(scratch.home) });
      const second = await hookMember(scratch, scratch.sminosPlugin, B6_ELSEWHERE, elsewhere);
      const hooked = (m: typeof member) => ({ hooks: m.hooks.map((h) => ({ command: h.command, status: h.status })), member: m.member, after: m.after });
      writeFileSync(join(config.out, '9-member.json'), publicOf(JSON.stringify({ S: hooked(member), elsewhere: hooked(second) }, null, 2)));
      // S a stopped member before its first task is assigned, as the hooks and the stand-in's end left it; read again once
      // its tasks stand assigned, below
      expect.soft(await stoppedMemberProblem(scratch, B6_ASKER), 'S a stopped member before its first task').toBeNull();
      const assign = async (args: string[], input?: string, where = scratch.work, asker = as6) => {
        refuseOnceHalted('a command of the rig’s shell');
        const r = await boardSminos({ ...scratch, work: where }, ['task', 'assign', ...args], asker, input);
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      b6.blocking = await assign(['--class', 'blocking', '--title', B6_TITLES.blocking]);
      b6.tagged = await assign(['--class', 'needed', '--title', B6_TITLES.tagged, '--tag', B6_TAG]);
      b6.optional = await assign(['--class', 'optional', '--title', B6_TITLES.optional]);
      b6Open.second = await assign(['--class', 'needed', '--title', B6_TITLES.second]);
      b6Open.elsewhere = await assign(['--class', 'needed', '--title', B6_TITLES.elsewhere, '--tag', B6_TAG], undefined, elsewhere, { CLAUDE_CODE_SESSION_ID: B6_ELSEWHERE });
      const tasks = await openTasks(scratch);
      for (const id of [...Object.values(b6), b6Open.second]) expect(tasks.find((t) => t.id === id)?.target.session, `${id} asked by S`).toBe(B6_ASKER);
      // S a stopped member as its tasks stand assigned, so a human's act on them waits for its next start. Where it is
      // none, the run says so (a file of its own, the evidence, a soft failure: the run ends red) and goes on, so the
      // outcome keys and sending records are still proved; what needs a member is named unproved where it is read
      b6NoMember = await stoppedMemberProblem(scratch, B6_ASKER);
      if (b6NoMember !== null) writeFileSync(join(config.out, '9-NO-MEMBER.txt'), publicOf(`${b6NoMember}: the project filter and the log’s half of step 13 are unproved\n`));
      expect.soft(b6NoMember, 'S a stopped member of the scratch project').toBeNull();
      // a task's project is its asker's membership's: the project filter is witnessed only where both askers have one, apart
      b6Project = tasks.find((t) => t.id === b6.blocking)?.project_name ?? '';
      const elsewhereProject = tasks.find((t) => t.id === b6Open.elsewhere)?.project_name ?? '';
      b6NoProject = b6Project === '' || elsewhereProject === '' || elsewhereProject === b6Project ? `the askers’ projects, “${b6Project}” and “${elsewhereProject}”, are not two names a filter tells apart` : null;
      expect.soft(b6NoProject, 'two projects a filter tells apart').toBeNull();
      return { set, member: member.member, after: member.after, hooks: member.hooks.map((h) => h.status), ...(b6NoMember !== null && { noMember: b6NoMember }), ...(b6NoProject !== null && { noProject: b6NoProject }), ids: { ...b6, ...b6Open }, targets: tasks.map((t) => ({ id: t.id, state: t.target.state, runner: t.target.runner })) };
    }, { b6Step: true });

    // ---- 10 (B6's 2): each row's creation; a revise from the shell drawn within two seconds; the card's head in full --
    await step(10, 'b6-times', async () => {
      await openBoard();
      await openTab().click();
      for (const [id, cls] of [[b6.blocking, 'blocking'], [b6.tagged, 'needed'], [b6.optional, 'optional'], [b6Open.second, 'needed'], [b6Open.elsewhere, 'needed']] as const) {
        await expect(boardPage(page()).locator(`[data-task-group="${cls}"] [data-task-row="${id}"]`), `${id} under its heading`).toHaveCount(1, { timeout: 15_000 });
        await expect(taskRow(page(), id).locator('[data-task-age]')).toHaveText(/^created (now|\d+m)$/);
        await expect(taskRow(page(), id).locator('[data-task-changed]'), `${id} unchanged since it was created`).toHaveCount(0);
      }
      const revised = await shell(['task', 'revise', b6.tagged, '--title', B6_REVISED], as6);
      const returnedAt = Date.now();
      expect(revised.status, revised.stderr).toBe(0);
      await expect(taskRow(page(), b6.tagged).locator('[data-task-changed], .transcript-badge')).toHaveText(/^(updated|Updated) (now|\d+m)$/, { timeout: MEASURED });
      const drawn = twoSeconds('the revise drawn from the command’s return', returnedAt);
      // each card's head: both times, the command's own; opening the revised card writes its `seen`, which moves no time
      const revisedBefore = await taskOf(scratch, b6.tagged);
      expect(revisedBefore.updated, 'the revised task reads Updated').toBe(true);
      const heads: Record<string, string> = {};
      for (const id of [b6.tagged, b6.blocking]) {
        await choose(id);
        const times = taskCard(page(), id).locator('[data-task-times]');
        const shown = await taskOf(scratch, id);
        await expect(times).toHaveText(cardTimesOf({ createdAt: shown.createdAt!, updatedAt: shown.updatedAt! }, BOARD_WORDS), { timeout: 15_000 });
        heads[id] = (await times.textContent())!;
      }
      const unchanged = await taskOf(scratch, b6.blocking);
      expect(unchanged.updatedAt, 'the unchanged task: updated when it was created').toBe(unchanged.createdAt);
      await expect.poll(async () => (await taskOf(scratch, b6.tagged)).updated, { message: 'the revised card’s `seen` landed', timeout: 15_000 }).toBe(false);
      expect((await taskOf(scratch, b6.tagged)).updatedAt, 'opening the revised card left its updatedAt as it was').toBe(revisedBefore.updatedAt);
      await picture('10-times');
      return { drawn, heads, updatedAt: revisedBefore.updatedAt };
    }, { b6Step: true });

    // ---- 11 (B6's 3): a project, a class, a tag and a sort chosen; the app quit and launched: all four kept, no search --
    await step(11, 'b6-kept', async () => {
      await openTab().click();
      await expect.poll(rowIds, { timeout: 15_000 }).toEqual(await openIds());
      // each choice seen to hide a row or order them: the project hides `elsewhere`, Needed the blocking and the optional
      // ones, Newest puts `second` before the tagged one, the tag hides `second`, the search the last row. Where the two
      // askers' projects are not apart (step 9), the project is not chosen and is named unproved
      const project = b6NoProject === null;
      if (project) {
        await chooseView('project', b6Project);
        await expect.poll(rowIds, { message: 'the project hides the other project’s task' }).toEqual((await openIds()).filter((id) => id !== b6Open.elsewhere));
      }
      const beside = project ? [] : [b6Open.elsewhere]; // the newest, made last
      await chooseView('class', BOARD_WORDS.classes.needed);
      await expect.poll(rowIds, { message: 'Needed hides the blocking and the optional tasks' }).toEqual([b6.tagged, b6Open.second, ...beside].sort());
      // K24's line while the blocking task is open and hidden: how many the view shows of the tab's, and the blocking one
      const hidden = boardPage(page()).locator('[data-task-hidden]');
      await expect(hidden, 'what the view shows of the Open tab').toContainText(BOARD_WORDS.shownOf([b6.tagged, b6Open.second, ...beside].length, (await openIds()).length));
      await expect(hidden.locator('[data-task-hidden-blocking]'), 'the hidden blocking task, warned of').toContainText(BOARD_WORDS.blockingHidden(1));
      await chooseView('sort', BOARD_WORDS.sorts.newest);
      await expect.poll(rowOrder, { message: 'Newest: the later created first, as drawn' }).toEqual([...beside, b6Open.second, b6.tagged]);
      await chooseView('tag', B6_TAG);
      await expect.poll(rowOrder, { message: 'the tag hides the untagged task' }).toEqual([...beside, b6.tagged]);
      // a search typed before the relaunch, so the relaunch is seen to drop it
      await searchField().fill(B6_WORD);
      await expect.poll(rowIds, { message: 'the search hides every row left' }).toEqual([]);
      const kept = await until('the view kept under taskBoard.view', 15_000, async () => {
        const stored = value(await invoke(page(), 'layout.get', { key: 'taskBoard.view' })).value as { open?: { sort?: string; filters?: { tag?: string | null } } } | null;
        return stored?.open?.sort === 'newest' && stored.open.filters?.tag === B6_TAG ? stored : null;
      });
      await picture('11a-chosen');
      await relaunch(scratch, '1');
      appProcesses(scratch, '1');
      await boardReady(true);
      await openBoard();
      await expect(view('sort')).toHaveText(BOARD_WORDS.sort(BOARD_WORDS.sorts.newest), { timeout: 30_000 });
      await expect(view('project')).toHaveText(project ? b6Project : BOARD_WORDS.project);
      await expect(view('class')).toHaveText(BOARD_WORDS.classes.needed);
      await expect(view('tag')).toHaveText(B6_TAG);
      await expect(searchField(), 'the search is the window’s alone').toHaveValue('');
      await expect.poll(rowOrder, { timeout: 15_000, message: 'the four kept, the search not' }).toEqual([...beside, b6.tagged]);
      await picture('11b-relaunched');
      await boardPage(page()).locator('[data-task-hidden]').getByRole('button', { name: BOARD_WORDS.showAll }).click();
      await chooseView('sort', BOARD_WORDS.sorts.board);
      await expect.poll(rowIds).toEqual(await openIds());
      return { kept, ...(!project && { projectFilter: `unproved: ${b6NoProject}` }) };
    }, { b6Step: true });

    // ---- 12 (B6's 4): Done and Decline from their cards; the optional task withdrawn from the shell as S -------------
    await step(12, 'b6-closed', async () => {
      // the blocking card is already shown (step 10's last, kept as the page's address across step 11's relaunch): its
      // row pressed under Open keeps Open when the task closes, so the tagged row below is on the list shown (P17)
      await expect(taskCard(page(), b6.blocking), 'the blocking card shown before its row is pressed').toBeVisible({ timeout: 15_000 });
      await choose(b6.blocking);
      await noteField(page(), b6.blocking).fill(B6_TYPED.done);
      // the asker is stopped. A wake box drawn is cleared, so the act asks for none and is told at the next start; none is
      // drawn where its wake is held (no transcript to resume: the stand-in's case), and the line leaves the wake to the
      // task's class, a blocking one's `wake`, which stays held (doneFromCard): then nothing may start
      const box = taskCard(page(), b6.blocking).getByRole('checkbox');
      const boxDrawn = (await box.count()) > 0;
      if (boxDrawn && (await box.isChecked())) await box.click();
      const want = doneFromCard(boxDrawn);
      const done = await press(b6.blocking, BOARD_WORDS.done);
      expect(done.map(actEvidence), 'one line, the Done').toMatchObject([{ act: 'done', task: b6.blocking }]);
      expect(done[0]!.wake ?? null, 'its wake as the card drew it').toBe(want.wake);
      const doneVerdict = await verdict(done[0]!);
      expect(doneVerdict, `applied, told ${want.told}`).toMatchObject({ verdict: 'applied', told: want.told });
      b6Done = doneVerdict.outcome!;
      await expect(taskCard(page(), b6.blocking).locator('[data-task-closing="done"]'), 'the card read closed').toBeVisible({ timeout: MEASURED });
      await expect(openTab(), 'the row pressed under Open keeps Open as its task closes').toHaveAttribute('aria-selected', 'true', { timeout: 15_000 });
      const held = boxDrawn ? null : await nothingStarted(scratch, B6_ASKER, 5_000);
      expect(held, 'the wake held: nothing started, S stopped').toBeNull();
      await choose(b6.tagged);
      await noteField(page(), b6.tagged).fill(B6_TYPED.decline);
      const declined = await press(b6.tagged, BOARD_WORDS.decline);
      expect(declined.map(actEvidence), 'one line, the Decline').toMatchObject([{ act: 'decline', task: b6.tagged }]);
      expect(await verdict(declined[0]!), 'applied').toMatchObject({ verdict: 'applied' });
      const withdrawn = await shell(['task', 'withdraw', b6.optional, '--reason', B6_TYPED.withdraw], as6);
      expect(withdrawn.status, withdrawn.stderr).toBe(0);
      await closedTab().click();
      for (const id of Object.values(b6)) {
        await pick(id);
        await expect(cardButton(page(), id, BOARD_WORDS.reopen), `${id}’s closed card offers Reopen`).toBeVisible({ timeout: 15_000 });
      }
      expect((await waitingKeys()).map((w) => w.key), 'the Done waits for S').toContain(b6Done);
      expect((await outcomeOf(b6.blocking, b6Done))?.shown ?? null, 'and is shown to no one').toBeNull();
      await picture('12-closed');
      return { boxDrawn, done: done.map(actEvidence), doneVerdict, declined: declined.map(actEvidence) };
    }, { b6Step: true });

    // ---- 13 (B6's 5): Reopen on the three closed cards, the first with a reason; what the reopens did not make -------
    await step(13, 'b6-reopen', async () => {
      const before = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b6Since) };
      // the log reader's positive control: the rig's own message, said between the two reads, must be read after
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 13, ${b6.blocking} to ${b6.optional}`);
      const reopened: Record<string, unknown>[] = [];
      for (const [id, reason] of [[b6.blocking, B6_TYPED.reopen], [b6.tagged, ''], [b6.optional, '']] as const) {
        const revision = (await taskOf(scratch, id)).revision;
        const open = (await openTasks(scratch)).length;
        await closedTab().click();
        await pick(id);
        if (reason !== '') await taskCard(page(), id).getByLabel(BOARD_WORDS.reopenFieldName(id), { exact: true }).fill(reason);
        const pressedAt = Date.now();
        const sent = await press(id, BOARD_WORDS.reopen);
        expect(sent.map(actEvidence), 'one line, the Reopen at the card’s revision').toMatchObject([{ act: 'reopen', task: id, revision }]);
        // the task itself under Open: the tab's count, then its own row there, from the press
        await expect(openTab(), `${id} under Open`).toHaveText(`${BOARD_WORDS.open}${open + 1}`, { timeout: MEASURED });
        await openTab().click();
        await expect(taskRow(page(), id), `${id}’s row under Open`).toBeVisible({ timeout: MEASURED });
        const underOpen = twoSeconds(`${id} under Open from the press`, pressedAt);
        expect(await verdict(sent[0]!), 'applied').toMatchObject({ verdict: 'applied' });
        await expect(cardButton(page(), id, BOARD_WORDS.done), 'the open card, once read').toBeVisible({ timeout: 15_000 });
        const events = taskCard(page(), id).locator('[data-task-event]');
        await expect(events.last()).toContainText(BOARD_WORDS.acted.reopen);
        if (reason !== '') await expect(events.last()).toContainText(reason);
        if (id === b6.optional) {
          const history = await events.evaluateAll((all) => all.map((e) => ({ kind: e.getAttribute('data-task-event'), text: e.textContent ?? '' })));
          expect(withdrawnThenReopenedProblem(history, { reason: B6_TYPED.withdraw, reopened: BOARD_WORDS.acted.reopen }), 'the withdrawal, its reason kept, then the reopen').toBeNull();
        }
        const shown = await taskOf(scratch, id);
        expect({ state: shown.state, revision: shown.revision }).toEqual({ state: 'open', revision: revision + 1 });
        reopened.push({ id, underOpen, revision: shown.revision });
      }
      const after = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b6Since) };
      // compared raw, in memory; written and diagnosed with every writer id aliased
      writeFileSync(join(config.out, '13-sendings.json'), publicOf(reopenEvidence(writers, before, after, ownLine)));
      expect(logControlProblems(before.log, after.log, ownLine).map(writers.text), 'the log reader sees what is written between its reads').toEqual([]);
      expect(reopenMadeProblems(before, after).map(writers.text), 'no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      expect((await waitingKeys()).map((w) => w.key), 'the Done still waits for S under its key').toContain(b6Done);
      await picture('13-reopened');
      // the log's half proves no notice only where one could have reached S: unproved where S is no member (step 9)
      const logHalf = b6NoMember === null ? 'calibrated: the rig’s own line read between the reads, no new tasks notice' : `unproved: ${b6NoMember}`;
      return { reopened, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) }, logHalf, notices: tasksNotices(after.log).length, outcomes: Object.values(after.sendings).reduce((n, o) => n + Object.keys(o).length, 0) };
    }, { b6Step: true });

    // ---- 14 (B6's 6): the app's pictures of the board the steps left, wide and narrow --------------------------------
    await step(14, 'b6-pictures', async () => {
      await wide();
      await openBoard();
      await openTab().click();
      await choose(b6.optional);
      await expect(taskCard(page(), b6.optional).locator('[data-task-event="withdrawn"]')).toBeVisible({ timeout: 15_000 });
      await picture('14a-1440-list-and-reopened-card');
      await chooseView('class', BOARD_WORDS.classes.needed);
      await view('sort').click();
      await expect(page().getByRole('menu')).toBeVisible();
      await picture('14b-1440-toolbar-sort-menu');
      await page().keyboard.press('Escape');
      await boardPage(page()).locator('[data-task-hidden]').getByRole('button', { name: BOARD_WORDS.showAll }).click();
      // narrow: the board's own width under 900 px beside the sidebar, the list standing alone, then a card in its place
      await made.maws!.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(1000, 900)));
      // the board left and opened again from its row: the list, no task chosen
      await backToTabs(page());
      await openBoard();
      await expect.poll(rowIds, { timeout: 15_000 }).toEqual(await openIds());
      await expect(boardPage(page()).locator('[data-task-card]')).toHaveCount(0);
      await picture('14c-1000-list');
      await pick(b6.blocking);
      await picture('14d-1000-reopened-card');
      await wide();
      return { pictures: 4 };
    }, { b6Step: true });

    // ---- 15 to 22: the Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8's Concrete
    // Steps, the app's 2 to 8 and 10, after the refusal of the page's 1), the dry run's alone: files the installed sminos
    // copied, drawn in the built app; a block run in a sealed frame that reaches the rig's server by a name and not by its
    // loopback address; the person attaching; and the sminos released before B7 over the store the installed one wrote,
    // all with no model. S is a session the rig made a member of the scratch project by the plugin's own start hooks
    // (hookMember), as B6's is; every agent's act is run from the rig's shell as S, and no act asks for a wake (a box drawn
    // is cleared), so nothing starts. The app runs from step 15 with a main hook (trustedNameHook) that maps PROBE_NAME to
    // 127.0.0.1 and trusts the certificate the rig's https server made for it alone, and with the e2e's seam log, where an
    // opening in the default browser is written; the rig's plain http server stands beside it.
    const as7 = { CLAUDE_CODE_SESSION_ID: B7_ASKER };
    const b7 = { shown: '', plain: '' };
    const b7Dir = join(scratch.root, 'b7');
    const b7File = (name: string) => join(b7Dir, name);
    const b7Media = { console: media('console.png'), mp4: media('run.mp4'), second: pinStaged('second.png') };
    const openLog = join(scratch.root, 'open.log');
    const openings = () => (existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal ')) : []);
    let b7Extra: { env: Record<string, string>; requireFirst: string } = { env: {}, requireFirst: '' };
    let probe = { https: '', http: '', local: '' };
    const b7Servers: { https?: RigServer; http?: RigServer } = {};
    const b7Reports: Record<string, unknown>[] = [];
    /** The block's reports on the app's page, from its frame's console: listened for again on each launch's page. */
    const watchReports = () => page().on('console', (message) => void (message.text().startsWith(REPORT) && b7Reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
    const nextReport = async (what: string) => {
      const from = b7Reports.length;
      await expect.poll(() => b7Reports.length, { message: what, timeout: 30_000 }).toBeGreaterThan(from);
      return b7Reports[from] as Record<string, string | string[]>;
    };
    const b7Body = () => taskCard(page(), b7.shown).locator('[data-task-markdown]');
    const b7Attached = (id: string) => taskCard(page(), id).getByRole('group', { name: BOARD_WORDS.attached });
    const tile = (id: string, name: string) => taskCard(page(), id).locator(`[data-attaching-file="${name}"]`);
    const noWake = async (id: string) => {
      const box = taskCard(page(), id).getByRole('checkbox');
      if ((await box.count()) > 0 && (await box.isChecked())) await box.click();
    };
    /** Files chosen as the app's chooser would hand them, on the card's own file input. */
    const pickFiles = (id: string, files: { name: string; mimeType: string; buffer: Buffer }[]) => taskCard(page(), id).locator('input[type="file"]').setInputFiles(files);
    const pasteInto = (id: string, bytes: Buffer) =>
      noteField(page(), id).evaluate((element, data) => {
        const pasted = new DataTransfer();
        pasted.items.add(new File([new Uint8Array(data)], 'image.png', { type: 'image/png' }));
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true }));
      }, [...bytes]);
    type FileRecord = { id: string; name: string; kind: string; bytes: number };
    const fileRecordOf = (file: FileRecord): FileRecord => ({ id: file.id, name: file.name, kind: file.kind, bytes: file.bytes });
    type Outcome = { key: string; kind: string; text: string; form?: number; files?: FileRecord[] };
    const outcomesOf = async (id: string) => ((await taskOf(scratch, id)).outcomes ?? []) as Outcome[];
    /** An act pressed on a card: the door's line for it, as the barrier recorded what it was handed. */
    const actWith = async (id: string, name: string) => {
      refuseOnceHalted('an act');
      const before = acts().length;
      await cardButton(page(), id, name).click();
      return until(`the door handed ${name} on ${id}`, 30_000, () => acts().slice(before).find((a) => a.act !== 'seen' && a.task === id) ?? null);
    };
    const atShownPath = async (id: string, file: string, bytes: Buffer) => {
      const shown = await shell(['task', 'show', id]);
      expect(shown.status, shown.stderr).toBe(0);
      const path = shownFilePath(shown.stdout, scratch.sminosHome, file);
      expect(path, `task show prints the path of ${file}`).not.toBeNull();
      expect(readFileSync(path!).equals(bytes), `the file at ${path} is the bytes`).toBe(true);
      return path!;
    };
    /** The app launched again with `extra` over B7's own launch, the board on and read, the reports listened for. */
    const b7Relaunch = async (extra: { env?: Record<string, string> } = {}) => {
      await relaunch(scratch, '1', { env: { ...b7Extra.env, ...extra.env }, requireFirst: b7Extra.requireFirst });
      appProcesses(scratch, '1');
      await until('the board on and read', 60_000, async () => {
        const state = await boardState();
        return state.on && state.counts !== null ? state : null;
      });
      watchReports();
    };

    // ---- 15 (B7's 1 and 2): the installed board at the pinned set or a later one, S a member; the app launched with the
    // rig's name and its seam log; as S, a needed task with the PNG and the MP4 and a body that places one, runs a block
    // and colours a word, and a second with the same PNG and no body -------------------------------------------------
    await step(15, 'b7-assigned', async () => {
      const released = await releasedSetOk(scratch); // a SetupFault: the run stops here
      writeFileSync(join(config.out, '15-versions.json'), publicOf(JSON.stringify(released, null, 2)));
      const member = await hookMember(scratch, scratch.sminosPlugin, B7_ASKER);
      expect.soft(await stoppedMemberProblem(scratch, B7_ASKER), 'S a stopped member of the scratch project').toBeNull();
      mkdirSync(b7Dir, { recursive: true });
      writeFileSync(b7File('console.png'), b7Media.console.data);
      writeFileSync(b7File('run.mp4'), b7Media.mp4.data);
      const https = await httpsServer(PROBE_NAME);
      made.probes.push(https);
      const http = await httpServer();
      made.probes.push(http);
      b7Servers.https = https;
      b7Servers.http = http;
      probe = { https: `https://${PROBE_NAME}:${https.port}`, http: `http://${PROBE_NAME}:${http.port}`, local: `https://127.0.0.1:${https.port}` };
      const hook = join(scratch.root, 'b7-trusted-name.cjs');
      writeFileSync(hook, trustedNameHook(PROBE_NAME, https.cert));
      writeFileSync(openLog, '');
      b7Extra = { env: { MAWS_E2E_OPEN_LOG: openLog }, requireFirst: hook };
      await b7Relaunch();
      const text = [
        '1. Open the console and sign in.',
        '',
        '   ![the console](console.png)',
        '',
        '2. Press Rotate.',
        '',
        reportingBlock({ links: [`${probe.https}/opened`], tries: { https: probe.https, http: probe.http, local: probe.local } }),
        '',
        'The old key stays <span style="color: #c00">active</span> for a week.',
      ].join('\n');
      const assign = async (args: string[], input?: string) => {
        const r = await shell(['task', 'assign', ...args], as7, input);
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      b7.shown = await assign(['--class', 'needed', '--title', B7_TITLES.shown, '--body-file', '-', '--attach', b7File('console.png'), '--attach', b7File('run.mp4')], `${text}\n`);
      b7.plain = await assign(['--class', 'needed', '--title', B7_TITLES.plain, '--attach', b7File('console.png')]);
      const shown = (await taskOf(scratch, b7.shown)) as StoreTask & { files?: FileRecord[] };
      expect(shown.files).toEqual([fileRecordOf(b7Media.console), fileRecordOf(b7Media.mp4)]);
      for (const file of [b7Media.console, b7Media.mp4]) expect(readFileSync(join(scratch.sminosHome, 'tasks', 'files', `${file.id}.${file.extension}`)).equals(file.data), `${file.name}’s copy is its bytes`).toBe(true);
      return { ...released, member: member.member, ids: b7, files: shown.files };
    }, { b7Step: true });

    // ---- 16 (B7's 3): the picture between the two steps, the video under Attached; full size; the video plays -------
    await step(16, 'b7-drawn', async () => {
      await wide();
      await openBoard();
      await openTab().click();
      await pick(b7.shown);
      const placed = b7Body().locator('li').first().locator('[data-attached-as="placed"] img');
      await expect(placed).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await expect(placed).toHaveAttribute('alt', 'the console');
      await expect(b7Attached(b7.shown).locator('[data-attached-file]')).toHaveCount(1);
      await expect(b7Attached(b7.shown).locator(`[data-attached-file="${b7Media.mp4.id}"]`)).toContainText('run.mp4');
      const opener = b7Body().locator('li').first().getByRole('button', { name: 'the console' });
      await opener.click();
      const dialog = page().getByRole('dialog');
      await expect(dialog).toContainText('console.png');
      await picture('16a-full-size');
      await page().keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await b7Attached(b7.shown).getByRole('button', { name: BOARD_WORDS.files.play('run.mp4') }).click();
      const video = b7Attached(b7.shown).locator('video');
      await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { message: 'the video’s time moves', timeout: 15_000 }).toBeGreaterThan(0);
      await picture('16b-video-playing');
      return { placed: 'the console', attached: ['run.mp4'] };
    }, { b7Step: true });

    // ---- 17 (B7's 4): the frame under the list, in the board's colours, as tall as its content; what it reached, by name
    // and not by loopback address, and no preload global; its link opened once in the default browser, no window made ---
    await step(17, 'b7-frame', async () => {
      const reported = nextReport('the block’s report');
      await pick(b7.plain);
      await pick(b7.shown);
      const frame = b7Body().locator('iframe');
      await expect(frame).toHaveCount(1, { timeout: 30_000 });
      await expect(frame).toHaveAttribute('src', /^maws-artifact:\/\/[0-9a-f]{32}\/frame\.html$/);
      const report = await reported;
      expect(report.origin, 'an opaque origin').toBe('null');
      expect(report.appBridge, 'no preload global of the app’s').toBe('gave undefined');
      for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
      expect(report.windowOpen).toBe('gave null');
      expect(report.https, 'the rig’s server over https, by the name the rig maps').toBe('answered 200 ok');
      expect(report.http, 'plain http, refused by the frame’s policy').toMatch(/^failed: /);
      expect(report.local, 'the same server by its loopback address, refused by main').toMatch(/^failed: /);
      expect(b7Servers.http!.paths, 'nothing reached the plain server').toEqual([]);
      expect([...new Set(b7Servers.https!.paths)].filter((path) => path !== '/favicon.ico'), 'only the named fetch reached the https server').toEqual(['/ok']);
      const listBottom = await b7Body().locator('ol').first().evaluate((element) => element.getBoundingClientRect().bottom);
      expect(await frame.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(listBottom);
      await expect.poll(async () => (await frame.evaluate((element) => Math.round(element.getBoundingClientRect().height))) === (await frame.contentFrame().locator('body').evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height))), { timeout: 10_000 }).toBe(true);
      const fg = await page().evaluate(() => {
        const probeSpan = document.createElement('span');
        document.body.append(probeSpan);
        probeSpan.style.color = 'var(--fg)';
        const color = getComputedStyle(probeSpan).color;
        probeSpan.remove();
        return color;
      });
      expect(await frame.contentFrame().locator('body').evaluate((element) => getComputedStyle(element).color), 'the frame’s text in the board’s --fg').toBe(fg);
      expect(await boardPage(page()).locator('#block, #report, #link-0').count()).toBe(0);
      const word = b7Body().locator('p span[style]');
      await expect(word).toHaveText('active');
      expect(await word.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(204, 0, 0)');
      await picture('17a-frame');
      // the block's link pressed: one opening of its address in the default browser, by the board's own; no window made
      const windows = () => made.maws!.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
      const before = await windows();
      expect(openings(), 'nothing opened before the press').toEqual([]);
      await frame.scrollIntoViewIfNeeded();
      const box = (await frame.boundingBox())!;
      await page().mouse.click(box.x + linkPoint(0).x, box.y + linkPoint(0).y);
      await expect.poll(openings, { timeout: 15_000 }).toEqual([`openExternal ${probe.https}/opened`]);
      await sleep(1_000); // a second opening the press would have made
      expect(openings()).toHaveLength(1);
      expect(await windows(), 'no window of the app’s').toBe(before);
      await expect(frame).toHaveAttribute('src', /^maws-artifact:/);
      writeFileSync(join(config.out, '17-report.json'), publicOf(JSON.stringify(report, null, 2)));
      return { report, openings: openings() };
    }, { b7Step: true });

    // ---- 18 (B7's 5): as S, a comment with the picture attached: on the card within two seconds -----------------------
    await step(18, 'b7-comment', async () => {
      const r = await shell(['task', 'comment', b7.shown, 'after step 2', '--attach', b7File('console.png')], as7);
      const returnedAt = Date.now();
      expect(r.status, r.stderr).toBe(0);
      const comment = taskCard(page(), b7.shown).locator('[data-task-event="agent"]', { hasText: 'after step 2' });
      await expect(comment.locator(`[data-attached-file="${b7Media.console.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: MEASURED });
      const drawn = twoSeconds('the comment and its picture drawn from the command’s return', returnedAt);
      await comment.scrollIntoViewIfNeeded();
      await picture('18-comment');
      return { drawn };
    }, { b7Step: true });

    // ---- 19 (B7's 6): a screenshot pasted, Comment with no words: applied; its outcome holds it, form 3; its bytes ------
    await step(19, 'b7-pasted', async () => {
      const screenshot = await page().screenshot();
      const id = createHash('sha256').update(screenshot).digest('hex');
      // the card touched after S's comment: its seen sent and landed before the act (P13)
      await noteField(page(), b7.shown).click();
      await until('the card’s seen landed', 15_000, async () => !(await taskOf(scratch, b7.shown)).updated);
      await pasteInto(b7.shown, screenshot);
      await expect(tile(b7.shown, 'pasted-1.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 30_000 });
      await noWake(b7.shown);
      const before = (await outcomesOf(b7.shown)).length;
      const handed = await actWith(b7.shown, BOARD_WORDS.comment);
      expect(handed, 'a comment with no words').toMatchObject({ act: 'comment', task: b7.shown });
      const outcome = await until('the comment’s outcome', 30_000, async () => (await outcomesOf(b7.shown)).slice(before).find((o) => o.kind === 'comment') ?? null);
      expect(outcome, 'its outcome: the screenshot, the third form, no words').toMatchObject({ form: 3, text: '', files: [{ id, name: 'pasted-1.png', kind: 'image/png', bytes: screenshot.length }] });
      const path = await atShownPath(b7.shown, id, screenshot);
      expect(await nothingStarted(scratch, B7_ASKER, 5_000), 'no wake: nothing started').toBeNull();
      await picture('19-pasted');
      return { outcome: outcome.key, file: { id, bytes: screenshot.length }, path: basename(path) };
    }, { b7Step: true });

    // ---- 20 (B7's 7): a text file picked: its tile says why; nothing staged, tasks/files/ as it was ----------------------
    await step(20, 'b7-refused', async () => {
      const before = filesHeld(scratch);
      await pickFiles(b7.shown, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('the steps, as notes\n') }]);
      await expect(tile(b7.shown, 'notes.txt')).toHaveAttribute('data-attaching-state', 'refused', { timeout: 15_000 });
      await expect(tile(b7.shown, 'notes.txt')).toContainText(BOARD_WORDS.attaching.kind);
      await picture('20-refused');
      await sleep(1_000); // a staging the app would have begun at the choice
      expect(filesHeld(scratch), 'nothing staged: tasks/files/ as it was').toEqual(before);
      await taskCard(page(), b7.shown).getByRole('button', { name: BOARD_WORDS.attaching.removeName('notes.txt') }).click();
      await expect(tile(b7.shown, 'notes.txt')).toHaveCount(0);
      return { files: before.length };
    }, { b7Step: true });

    // ---- 21 (B7's 8): the MP4 picked and Done with no note: applied; the outcome holds the video, form 3; its bytes ------
    await step(21, 'b7-done', async () => {
      await pickFiles(b7.shown, [{ name: 'run.mp4', mimeType: 'video/mp4', buffer: b7Media.mp4.data }]);
      await expect(tile(b7.shown, 'run.mp4')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 30_000 });
      await expect(noteField(page(), b7.shown)).toHaveValue('');
      await noWake(b7.shown);
      const handed = await actWith(b7.shown, BOARD_WORDS.done);
      expect(handed).toMatchObject({ act: 'done', task: b7.shown });
      const outcome = await until('the done’s outcome', 30_000, async () => (await outcomesOf(b7.shown)).find((o) => o.kind === 'done') ?? null);
      expect(outcome, 'the done’s outcome: the video, the third form').toMatchObject({ form: 3, text: '', files: [fileRecordOf(b7Media.mp4)] });
      expect((await taskOf(scratch, b7.shown)).state).toBe('done');
      await atShownPath(b7.shown, b7Media.mp4.id, b7Media.mp4.data);
      expect(await nothingStarted(scratch, B7_ASKER, 5_000), 'no wake: nothing started').toBeNull();
      await picture('21-done');
      return { outcome: outcome.key };
    }, { b7Step: true });

    /** Step 22's failure as the app over the older sminos left it: its window, its board page, what it answers now. */
    const olderEvidence = async (heard: readonly string[]) => {
      const name = '22-b7-older-FAILED-older-app';
      await bounded('the older app’s picture', 15_000, page().screenshot({ path: join(config.out, `${name}.png`) })).catch(() => undefined);
      const notHad = (error: unknown) => `not had: ${String(error).slice(0, 600)}`;
      const evidence = {
        page: await bounded('the older app’s board page', 15_000, boardPage(page()).evaluate((element) => element.outerHTML.slice(0, 30_000))).catch(notHad),
        state: await bounded('the older app’s state', 15_000, invoke(page(), 'taskBoard.state', {})).catch(notHad),
        board: await bounded('the older app’s board', 30_000, (async (at) => ({ answer: await invoke(page(), 'taskBoard.board', {}), ms: Date.now() - at }))(Date.now())).catch(notHad), // a read that hangs, or how long one takes
        machines: await bounded('the older app’s machines', 15_000, invoke(page(), 'machines.list', undefined)).catch(notHad), // the local one's capabilities: the store's link
        heard: heard.slice(-200),
      };
      writeFileSync(join(config.out, `${name}.json`), publicOf(JSON.stringify(evidence, null, 1)));
    };

    // ---- 22 (B7's 10): the sminos released before B7 over this store: set 6; both tasks listed; the open one draws no
    // file and offers no Attach, a paste attaching nothing; the closed one's image as before and its frame as in 17 ---
    await step(22, 'b7-older', async () => {
      const older = olderSminos({ clone: scratch.clone, into: join(scratch.root, 'older'), home: scratch.home });
      const read = await boardSminos({ ...scratch, sminos: older }, ['task', 'list', '--json']);
      expect(read.status, read.stderr).toBe(0);
      expect((JSON.parse(read.stdout) as { set?: unknown }).set, 'the older reader’s set').toBe(OLDER_SMINOS.set);
      await b7Relaunch({ env: { MAWS_SMINOS_CLI: doorBefore(scratch, older), SMINOS_REAL: older } });
      const heard: string[] = [];
      page().on('console', (message) => void heard.push(`${message.type()}: ${message.text().slice(0, 600)}`));
      try {
        await openBoard();
        // the relaunched board restores step 21's choice, the closed b7.shown, once its card is read, and a card chosen
        // closed shows the Closed tab unless Open was pressed with that card chosen (TaskBoard's `tab`): a press before
        // the restore lands is undone by it, so the press is made again until the Open tab stays and holds the row
        await expect(async () => {
          await openTab().click();
          await expect(openTab()).toHaveAttribute('aria-selected', 'true', { timeout: 2_000 });
          await expect(taskRow(page(), b7.plain)).toBeVisible({ timeout: 2_000 });
        }).toPass({ timeout: 30_000 });
        await pick(b7.plain);
        await expect(noteField(page(), b7.plain)).toBeVisible({ timeout: 15_000 });
        await sleep(1_000); // a file the card would draw
        await expect(taskCard(page(), b7.plain).locator('[data-attached-file]'), 'no file drawn').toHaveCount(0);
        await expect(cardButton(page(), b7.plain, BOARD_WORDS.attaching.attach), 'no Attach').toHaveCount(0);
        await pasteInto(b7.plain, b7Media.second.data);
        await sleep(1_000);
        await expect(taskCard(page(), b7.plain).locator('[data-attaching-file]'), 'a paste attaches nothing').toHaveCount(0);
        await picture('22a-older-open');
        const reported = nextReport('the block’s report over the older sminos');
        await closedTab().click();
        await pick(b7.shown);
        // the image as before B7: a chip where the window holds S's record, else refused as its session's (B7c: a relative
        // path resolves against its writer's folder alone); either way drawn, not a file
        await expect(b7Body().locator('li').first().locator('[data-chip="image"], [data-link-refused]'), 'the image as before B7').toContainText('the console', { timeout: 15_000 });
        await expect(taskCard(page(), b7.shown).locator('[data-attached-file]')).toHaveCount(0);
        await expect(b7Body().locator('iframe')).toHaveCount(1, { timeout: 15_000 });
        const report = await reported;
        expect(report.https, 'the frame as in step 17').toBe('answered 200 ok');
        expect(report.local).toMatch(/^failed: /);
        await picture('22b-older-closed');
        return { set: OLDER_SMINOS.set, version: OLDER_SMINOS.version, commit: OLDER_SMINOS.commit, report: { https: report.https, local: report.local } };
      } catch (error) {
        // the app over the older sminos as the failure left it: the step's own evidence is taken once the relaunch below
        // has replaced this app with a new one, whose board is not yet read
        await olderEvidence(heard).catch(() => undefined);
        throw error;
      } finally {
        // the installed command again, whatever the step found
        await b7Relaunch();
      }
    }, { b7Step: true });

    // ---- 23 to 30: the Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3's Concrete Steps,
    // the app's 1 to 8), the dry run's alone: Defer and Move to Open in the built app against the installed plugin's door,
    // with no model but the stand-in's scripted turns. S is an app session the rig starts and holds (kept), so the door
    // reads it as running while MAWS runs it and tells it `now` (the composite's A15), and its start line is read from its
    // own transcript when the app starts it again; S2 is a session the rig made a member by the plugin's own start hooks,
    // its stand-in gone (hookMember). Every agent's act is run from the rig's shell. The board holds the open tasks the
    // steps before left, so each count is read as theirs (B8's base) and B8's own on top; what an act did not make is read
    // as B6's steps read it. The app runs under the second zone from step 28 on.
    const b8 = { first: '', needed: '', second: '' };
    let b8Since = '';
    let b8Base = { open: 0, blocking: 0 };
    const s8 = () => made.sessions.get('S8')!;
    const laterTab = () => boardPage(page()).getByRole('tab', { name: new RegExp(`^${BOARD_WORDS.later}`) });
    const boardTabs = () => boardPage(page()).locator('[data-task-list] [role="tab"]');
    const markOf = async (sess: Session) => (await sidebarRow(page(), { appSessionId: sess.appId })).getByRole('img', { name: TASK_FOR_YOU });
    /** The board's counts as drawn: the Open tab's and the Tasks row's over B8's base, and the Later tab's. */
    const b8Counts = async (want: { open: number; blocking: number; later: number }, timeout = MEASURED) => {
      await expect(openTab(), 'the Open tab’s count').toHaveText(`${BOARD_WORDS.open}${b8Base.open + want.open}`, { timeout });
      await expect(laterTab(), 'the Later tab’s count').toHaveText(`${BOARD_WORDS.later}${want.later}`, { timeout });
      await expect(tasksRow(page()).locator('[data-tasks-count="warning"]'), 'the Tasks row’s count of open blocking tasks').toHaveText(blocking(b8Base.blocking + want.blocking), { timeout });
    };
    /** A choice of a card's Defer menu pressed, its own wake box left as it opens: the line the door was handed (its day too), and its verdict. */
    const deferFrom = async (id: string, item: 'tomorrow' | 'next-week' | 'no-date') => {
      await cardButton(page(), id, BOARD_WORDS.defer).click(); // opens the menu: no act
      const menu = page().locator(`[data-task-defer-menu="${id}"]`);
      await expect(menu).toBeVisible({ timeout: 15_000 });
      const wakeRow = menu.locator('[data-task-defer-wake]');
      const wakeDrawn = (await wakeRow.count()) > 0;
      if (wakeDrawn) await expect(wakeRow, 'the menu’s own wake box, clear at its opening').toHaveAttribute('data-state', 'unchecked');
      refuseOnceHalted('an act');
      const before = acts().length;
      const pressedAt = Date.now();
      await menu.locator(`[data-task-defer="${item}"]`).click();
      const sent = await until(`the door handed a defer of ${id}`, 30_000, () => {
        const fresh = acts().slice(before).filter((a) => a.act !== 'seen');
        return fresh.length > 0 ? fresh : null;
      });
      const line = JSON.parse(sent[0]!.text) as { act: string; task: string; revision: number; text: string; until: string | null; wake: boolean | null };
      return { sent, line, verdict: await verdict(sent[0]!), pressedAt, wakeDrawn };
    };
    /** A deferral's outcome, once what was sent for it has settled (`sent` true: a sending made; false: none, at once). */
    const deferOutcomeOf = async (id: string, key: string, sent: boolean) =>
      until(`${key}’s sending settled`, 30_000, async () => {
        const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key) as DeferOutcome | undefined;
        return o !== undefined && (!sent || o.send?.state === 'sent') ? o : null;
      }).catch(async () => ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key) as DeferOutcome | undefined);
    /** S started again in the app by a message, as the person starts it: its start context once it names `act`, from its own transcript. */
    const startLineOf = async (sess: Session, act: string) => {
      if (await boardPage(page()).isVisible()) await backToTabs(page());
      const from = rows(sess).length;
      await say(sess, 'Reply with only OK.');
      const text = await until(`${sess.name}’s start line naming ${act}`, TURN_MS, () => {
        const context = hookContextFrom(rows(sess), from).map((c) => c.text).join('\n');
        return startNamesProblems(context, [act], []).length === 0 ? context : null;
      });
      await idle(sess);
      return text;
    };
    const b8Forbidden = [...Object.values(B8_TITLES), B8_TYPED.deferred, B8_TYPED.done];
    // B8's two seconds, judged as B6's are on the machine as it was when B8's steps began
    const b8Load = machineLoad();
    const b8Started = Date.now();
    const twoSeconds8 = (label: string, from: number) => {
      const judged = latencyVerdict(label, Date.now() - from, 2_000, b8Load, b8Started);
      expect(judged.problem, label).toBeNull();
      return judged;
    };
    /** The app launched again under `zone`, the board on and read and shown. */
    const zoneRelaunch = async (zone: string) => {
      await relaunch(scratch, '1', { env: { TZ: zone } });
      appProcesses(scratch, '1');
      await boardReady(true);
      await openBoard();
    };

    // ---- 23 (B8's 1): the installed reader at 8 or more; S an app session the rig holds, S2 a member; three tasks -------
    await step(23, 'b8-assigned', async () => {
      b8Since = new Date(Date.now() - 1_000).toISOString();
      const { set } = await readerSetOk(scratch, SET_B8); // a SetupFault: the run stops here
      const standing = await openTasks(scratch);
      expect(standing.filter((t) => t.deferred).map((t) => t.id), 'no deferral before B8’s steps').toEqual([]);
      b8Base = { open: standing.length, blocking: standing.filter((t) => t.class === 'blocking').length };
      if (await boardPage(page()).isVisible()) await backToTabs(page()); // a New chat is made from the tabs, as step 0's S1 is
      const sess = await startSession('S8', 'Reply with only OK.');
      await idle(sess);
      proven(sess);
      const second = await hookMember(scratch, scratch.sminosPlugin, B8_SECOND);
      writeFileSync(join(config.out, '23-member.json'), publicOf(JSON.stringify({ S: { session: sess.sid }, S2: { hooks: second.hooks.map((h) => ({ command: h.command, status: h.status })), member: second.member, after: second.after } }, null, 2)));
      expect.soft(await stoppedMemberProblem(scratch, B8_SECOND), 'S2 a stopped member').toBeNull();
      const assign = async (args: string[], asker: string) => {
        const r = await shell(['task', 'assign', ...args], { CLAUDE_CODE_SESSION_ID: asker });
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      b8.first = await assign(['--class', 'blocking', '--title', B8_TITLES.first], sess.sid);
      b8.needed = await assign(['--class', 'needed', '--title', B8_TITLES.needed], sess.sid);
      b8.second = await assign(['--class', 'blocking', '--title', B8_TITLES.second], B8_SECOND);
      const tasks = await openTasks(scratch);
      const target = (id: string) => tasks.find((t) => t.id === id)?.target;
      // A15's first half: the door reads S, which MAWS runs, as running, so an act on its tasks tells it now
      for (const id of [b8.first, b8.needed]) expect(target(id), `${id} asked by S, MAWS’s and running`).toMatchObject({ session: sess.sid, runner: 'maws', state: 'running' });
      expect(target(b8.second), `${b8.second} asked by S2`).toMatchObject({ session: B8_SECOND });
      writeFileSync(join(config.out, '23-list.txt'), publicOf((await shell(['task', 'list'])).stdout));
      return { set, base: b8Base, ids: b8, session: sess.sid, second: { member: second.member, after: second.after }, targets: tasks.filter((t) => Object.values(b8).includes(t.id)).map((t) => ({ id: t.id, class: t.class, state: t.target.state, runner: t.target.runner })) };
    }, { b8Step: true });

    // ---- 24 (B8's 2): the three under Open, the tabs Open, Later, Closed; the Tasks row two more; S marked, under Needs attention --
    await step(24, 'b8-open', async () => {
      await wide();
      await openBoard();
      await expect(boardTabs(), 'three tabs').toHaveText([new RegExp(`^${BOARD_WORDS.open}\\d+$`), new RegExp(`^${BOARD_WORDS.later}\\d+$`), BOARD_WORDS.closed], { timeout: 30_000 });
      await openTab().click();
      for (const id of Object.values(b8)) await expect(taskRow(page(), id), `${id} under Open`).toBeVisible({ timeout: 15_000 });
      await b8Counts({ open: 3, blocking: 2, later: 0 });
      await expect(await markOf(s8()), 'S’s row shows the task’s mark').toHaveText(TASK_MARK, { timeout: 15_000 });
      await expect(await underNeedsAttention(page(), s8()), 'S under Needs attention').toHaveCount(1, { timeout: 15_000 });
      await picture('24-open');
      return { tabs: await boardTabs().allInnerTexts() };
    }, { b8Step: true });

    // ---- 25 (B8's 3): Defer's Tomorrow on the first blocking task, a note typed: under Later; told now; S unmarked ------
    let b8Tomorrow = '';
    await step(25, 'b8-tomorrow', async () => {
      await idle(s8());
      const before = await chatSince(scratch, b8Since);
      await openBoard();
      await openTab().click();
      await choose(b8.first);
      await noteField(page(), b8.first).fill(B8_TYPED.deferred);
      const { sent, line, verdict: answered, pressedAt, wakeDrawn } = await deferFrom(b8.first, 'tomorrow');
      expect(sent.map(actEvidence), 'one line, the Defer').toMatchObject([{ act: 'defer', task: b8.first, revision: 1 }]);
      expect({ text: line.text, until: line.until }, 'the note and a day').toEqual({ text: B8_TYPED.deferred, until: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
      b8Tomorrow = line.until!;
      // A15: applied and told now, the door reading S, which MAWS runs, as running
      expect(answered, 'applied, told now').toMatchObject({ verdict: 'applied', told: 'now' });
      // within the two seconds: gone from Open, S unmarked and out of Needs attention, and under Later its row with its day
      await b8Counts({ open: 2, blocking: 1, later: 1 });
      await expect(taskRow(page(), b8.first), 'gone from Open').toHaveCount(0);
      await expect(await markOf(s8()), 'S’s row shows no task’s mark').toHaveCount(0, { timeout: MEASURED });
      await expect(await underNeedsAttention(page(), s8()), 'S has left Needs attention').toHaveCount(0, { timeout: MEASURED });
      await laterTab().click();
      await expect(taskRow(page(), b8.first).locator('[data-task-until]'), 'its day on the row').toHaveText(untilRowOf(b8Tomorrow, Date.now(), BOARD_WORDS.untilRow), { timeout: MEASURED });
      const underLater = twoSeconds8('the task under Later with its day, S unmarked, from the press', pressedAt);
      await pick(b8.first);
      await expect(taskCard(page(), b8.first).locator('[data-task-deferred]'), 'the card says so, its day').toHaveAttribute('data-task-deferred', b8Tomorrow, { timeout: 15_000 });
      const shown = await taskOf(scratch, b8.first);
      expect({ state: shown.state, revision: shown.revision, until: shown.deferred?.until }, 'open at revision 1, deferred to that day').toEqual({ state: 'open', revision: 1, until: b8Tomorrow });
      const outcome = await deferOutcomeOf(b8.first, answered.outcome!, true);
      expect(deferOutcomeProblems(outcome, { key: answered.outcome!, until: b8Tomorrow, text: B8_TYPED.deferred, session: s8().sid, sent: 'live' }), 'form 4, sent for the live alone').toEqual([]);
      const fresh = await until('the deferral’s notice in the project’s log', 30_000, async () => {
        const got = tasksNotices(newEvents(before, await chatSince(scratch, b8Since)));
        return got.length > 0 ? got : null;
      }).catch(async () => tasksNotices(newEvents(before, await chatSince(scratch, b8Since))));
      expect(writers.events(fresh), 'one new tasks notice').toHaveLength(1);
      expect(isNoticeTo(fresh[0]!, s8().sid) && typeof fresh[0]!.text === 'string' && isNotice(fresh[0]!.text, { kind: 'deferred', task: b8.first, words: B8_TYPED.deferred, clause: 'asker', agent: null, until: b8Tomorrow }), 'the deferral, its day and its note, to S').toBe(true);
      await picture('25-later');
      return { line: { ...actEvidence(sent[0]!), until: line.until }, wakeDrawn, verdict: answered, underLater, notices: fresh.length };
    }, { b8Step: true });

    // ---- 26 (B8's 4): S stopped; "No date" on the needed task: nothing sent, nothing due, no notice; S started again
    // in the app, its start line naming both deferrals ------------------------------------------------------------------
    await step(26, 'b8-no-date', async () => {
      await stopSession(s8());
      const before = await chatSince(scratch, b8Since);
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 26, ${b8.needed}`);
      const quietFrom = { launches: launches(s8()), tells: tells().length };
      await openBoard();
      await openTab().click();
      await choose(b8.needed);
      const { sent, line, verdict: answered, pressedAt, wakeDrawn } = await deferFrom(b8.needed, 'no-date');
      expect(sent.map(actEvidence), 'one line, the Defer, its wake not asked').toMatchObject([{ act: 'defer', task: b8.needed, revision: 1 }]);
      expect(sent[0]!.wake ?? null, 'no wake asked').not.toBe(true);
      expect({ text: line.text, until: line.until }, 'no day and no note').toEqual({ text: '', until: null });
      expect(answered, 'applied, told at the next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      // within the two seconds: under Later, its row saying no date
      await b8Counts({ open: 1, blocking: 1, later: 2 });
      await laterTab().click();
      await expect(taskRow(page(), b8.needed).locator('[data-task-until]'), 'no date on its row').toHaveText(BOARD_WORDS.noDateRow, { timeout: MEASURED });
      const underLater = twoSeconds8('the needed task under Later with no date, from the press', pressedAt);
      expect(deferOutcomeProblems(await deferOutcomeOf(b8.needed, answered.outcome!, false), { key: answered.outcome!, until: null, text: '', session: s8().sid, sent: 'none' }), 'nothing sent, nothing due').toEqual([]);
      await quiet(15_000, nothingOf(s8(), quietFrom));
      const after = await chatSince(scratch, b8Since);
      expect(logControlProblems(before, after, ownLine).map(writers.text), 'the log reader sees what is written between its reads').toEqual([]);
      expect(writers.events(tasksNotices(newEvents(before, after))), 'no notice added').toEqual([]);
      await openBoard();
      await laterTab().click();
      await picture('26-later-two');
      const startLine = await startLineOf(s8(), `deferred ${b8.needed}`);
      writeFileSync(join(config.out, '26-start-line.txt'), publicOf(startLine));
      expect(startNamesProblems(startLine, [`deferred ${b8.first}`, `deferred ${b8.needed}`], b8Forbidden), 'S’s start line names both deferrals').toEqual([]);
      return { line: { ...actEvidence(sent[0]!), until: line.until }, wakeDrawn, verdict: answered, underLater, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 27 (B8's 5): Move to Open on the first task: under Open and counted, S marked again; nothing made but the
    // deferral's end ---------------------------------------------------------------------------------------------------
    await step(27, 'b8-move-to-open', async () => {
      const before = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b8Since) };
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 27, ${b8.first}`);
      await openBoard();
      await laterTab().click();
      await pick(b8.first);
      const pressedAt = Date.now();
      const sent = await press(b8.first, BOARD_WORDS.moveToOpen);
      expect(sent.map(actEvidence), 'one undefer, nothing else').toMatchObject([{ act: 'undefer', task: b8.first }]);
      expect(JSON.parse(sent[0]!.text), 'its members, exactly').toEqual({ v: 1, key: expect.any(String), act: 'undefer', task: b8.first });
      // within the two seconds: under Open, its row there, and S marked again
      await b8Counts({ open: 2, blocking: 2, later: 1 });
      await openTab().click();
      await expect(taskRow(page(), b8.first), 'its row under Open').toBeVisible({ timeout: MEASURED });
      await expect(await markOf(s8()), 'S’s row shows the task’s mark again').toHaveText(TASK_MARK, { timeout: MEASURED });
      const underOpen = twoSeconds8('the task under Open, its row there, S marked again, from the press', pressedAt);
      expect(await verdict(sent[0]!), 'applied').toMatchObject({ verdict: 'applied' });
      expect((await taskOf(scratch, b8.first)).deferred ?? null, 'no deferral stands').toBeNull();
      const after = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b8Since) };
      writeFileSync(join(config.out, '27-sendings.json'), publicOf(reopenEvidence(writers, before, after, ownLine)));
      expect(logControlProblems(before.log, after.log, ownLine).map(writers.text), 'the log reader sees what is written between its reads').toEqual([]);
      expect(reopenMadeProblems(before, after).map(writers.text), 'no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await picture('27-moved-to-open');
      return { underOpen, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 28 (B8's 6): S2's task deferred from the shell by the zone (L22): under Later while the app's daemon reads under
    // the first zone; under Open once the app is launched again under the second; the store byte for byte the same -------
    await step(28, 'b8-zones', async () => {
      // the first zone's date must not turn while the step runs: a turn close ahead is waited out
      const close = msToZoneMidnight(Date.now(), ZONES.behind.hours);
      if (close < 5 * 60_000) await sleep(close + 5_000);
      const turn = zoneTurn(Date.now());
      await zoneRelaunch(ZONES.behind.name);
      const revision = (await taskOf(scratch, b8.second)).revision;
      const deferred = await shell(['task', 'defer', `${b8.second}@${revision}`, '--until', turn.until], { TZ: ZONES.behind.name });
      expect(deferred.status, deferred.stderr).toBe(0);
      expect(verdictLine(deferred.stdout), 'applied under the first zone').toMatchObject({ act: 'defer', verdict: 'applied', task: b8.second });
      await b8Counts({ open: 1, blocking: 1, later: 2 }, 30_000);
      await laterTab().click();
      await expect(taskRow(page(), b8.second), 'S2’s task under Later').toBeVisible({ timeout: 15_000 });
      await picture('28a-behind');
      const digest = storeDigest(scratch);
      await zoneRelaunch(ZONES.ahead.name);
      await b8Counts({ open: 2, blocking: 2, later: 1 }, 30_000);
      await openTab().click();
      await expect(taskRow(page(), b8.second), 'S2’s task under Open, its day come').toBeVisible({ timeout: 15_000 });
      expect(storeDigest(scratch), 'the store’s file as it was').toBe(digest);
      await picture('28b-ahead');
      writeFileSync(join(config.out, '28-zones.json'), publicOf(JSON.stringify({ zones: ZONES, turn, digest, verdict: verdictLine(deferred.stdout) }, null, 2)));
      return { turn, digest };
    }, { b8Step: true });

    // ---- 29 (B8's 7): the needed task, under Later, marked done from its card with a note: closed as from Open; S started
    // again, its start line naming the done ------------------------------------------------------------------------------
    await step(29, 'b8-done', async () => {
      await openBoard();
      await laterTab().click();
      await choose(b8.needed);
      await noteField(page(), b8.needed).fill(B8_TYPED.done);
      const box = taskCard(page(), b8.needed).getByRole('checkbox');
      const boxDrawn = (await box.count()) > 0;
      if (boxDrawn && (await box.isChecked())) await box.click();
      const sent = await press(b8.needed, BOARD_WORDS.done);
      expect(sent.map(actEvidence), 'one line, the Done, no wake').toMatchObject([{ act: 'done', task: b8.needed }]);
      expect(sent[0]!.wake ?? null, 'no wake asked').not.toBe(true);
      const answered = await verdict(sent[0]!);
      expect(answered, 'applied, told at the next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      await b8Counts({ open: 2, blocking: 2, later: 0 });
      await closedTab().click();
      await expect(taskRow(page(), b8.needed), 'under Closed').toBeVisible({ timeout: 15_000 });
      const shown = await taskOf(scratch, b8.needed);
      expect({ state: shown.state, deferred: shown.deferred ?? null }, 'done, no deferral').toEqual({ state: 'done', deferred: null });
      const done = (shown.outcomes ?? []).find((o) => o.key === answered.outcome);
      expect({ kind: done?.kind, text: done?.text, send: done?.send ?? null, deferred: done?.deferred ?? null }, 'a done’s outcome, as any done’s').toEqual({ kind: 'done', text: B8_TYPED.done, send: null, deferred: null });
      expect(done?.form, 'not a deferral’s form').not.toBe(4);
      await picture('29-closed');
      const startLine = await startLineOf(s8(), `marked ${b8.needed} done`);
      writeFileSync(join(config.out, '29-start-line.txt'), publicOf(startLine));
      expect(startNamesProblems(startLine, [`marked ${b8.needed} done`], b8Forbidden), 'S’s start line names the done').toEqual([]);
      return { boxDrawn, line: actEvidence(sent[0]!), verdict: answered };
    }, { b8Step: true });

    // ---- 30 (B8's 8): `sminos task defer` and `undefer` from the rig's shell; stale after a revise, and a past day ------
    await step(30, 'b8-terminal', async () => {
      await openBoard();
      const later = dayInZone(Date.now() + 30 * 86_400_000, 0); // after today in every zone
      // the six commands in order, each held to its exit and its verdict, the revise to the line it prints
      // (test/support/board-live.ts, shellDeferrals): the same sequence as the other rig's
      const { ran, afterDefer: underLater } = await runShellDeferrals(shell, {
        task: b8.first,
        until: later,
        title: B8_TYPED.revised,
        asker: { CLAUDE_CODE_SESSION_ID: s8().sid },
        // within the two seconds of the defer: under Later, its row with the day the command gave
        afterDefer: async (returnedAt) => {
          await b8Counts({ open: 1, blocking: 1, later: 1 });
          await laterTab().click();
          await expect(taskRow(page(), b8.first).locator('[data-task-until]'), 'its day on the row').toHaveText(untilRowOf(later, Date.now(), BOARD_WORDS.untilRow), { timeout: MEASURED });
          return twoSeconds8('the task under Later with its day, from the command’s return', returnedAt);
        },
      });
      await b8Counts({ open: 2, blocking: 2, later: 0 });
      await openTab().click();
      await expect(taskRow(page(), b8.first), 'still under Open').toBeVisible({ timeout: 15_000 });
      writeFileSync(join(config.out, '30-terminal.json'), publicOf(JSON.stringify({ later, ran }, null, 2)));
      await picture('30-terminal');
      return { later, underLater, ran };
    }, { b8Step: true });
    // ---- 31 to 38: the Task Board's B8, its M6 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M6's Concrete
    // Steps, the app's 1 to 8), the dry run's alone, with no model but the stand-in's scripted turns: a session's done, any
    // session's reopen and the person's Dismiss on the built app against the installed plugin's door. S is an app session
    // the rig starts and holds (kept) for these steps, with one blocking task and no other so its mark is the task's, so
    // the door reads it running while MAWS runs it and what is made for it is sent now (the composite's A16); it is stopped
    // once, at step 35, and started again by a message for its start line. S2 and S3 are members the plugin's own start
    // hooks make, their stand-ins gone. Every session's act is run from the rig's shell under that session's id. Counts
    // are read over what the steps before left (M6's base); what an act did not make is read as B6's steps read it.
    const m6 = { blocking: '', own: '', dismissed: '', later: '' };
    let m6Since = '';
    let m6Base = { open: 0, blocking: 0 };
    const s9 = () => made.sessions.get('S9')!;
    const asS = () => ({ CLAUDE_CODE_SESSION_ID: s9().sid });
    const asS2 = { CLAUDE_CODE_SESSION_ID: M6_SECOND };
    const asS3 = { CLAUDE_CODE_SESSION_ID: M6_THIRD };
    /** The board's counts as drawn: the Open tab's and the Tasks row's over M6's base, and the Later tab's. */
    const m6Counts = async (want: { open: number; blocking: number; later: number }, timeout = MEASURED) => {
      await expect(openTab(), 'the Open tab’s count').toHaveText(`${BOARD_WORDS.open}${m6Base.open + want.open}`, { timeout });
      await expect(laterTab(), 'the Later tab’s count').toHaveText(`${BOARD_WORDS.later}${want.later}`, { timeout });
      const count = tasksRow(page()).locator('[data-tasks-count="warning"]');
      const blockingNow = m6Base.blocking + want.blocking;
      if (blockingNow > 0) await expect(count, 'the Tasks row’s count of open blocking tasks').toHaveText(blocking(blockingNow), { timeout });
      else await expect(count, 'no count of open blocking tasks on the Tasks row').toHaveCount(0, { timeout });
    };
    // M6's two seconds, judged as B6's are on the machine as it was when M6's steps began
    const m6Load = machineLoad();
    const m6Started = Date.now();
    const twoSeconds6 = (label: string, from: number) => {
      const judged = latencyVerdict(label, Date.now() - from, 2_000, m6Load, m6Started);
      expect(judged.problem, label).toBeNull();
      return judged;
    };
    /** The name the board draws for a session that closed a task (K54): its alias, or "session" and the first eight of its id. */
    const boardName = (by: Closer) => by.alias ?? BOARD_WORDS.session(by.session);
    const startsWith = (words: string) => new RegExp(`^${words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);
    /** An element's text as read once, its white space run together as Playwright's text checks read it. */
    const drawnText = (text: string | null) => (text ?? '').replace(/\s+/g, ' ').trim();
    const put = (name: string, text: string) => writeFileSync(join(config.out, name), publicOf(text));
    /** Every task's sendings and the log, read together: what an act made is read between two of these. */
    const readMade = async () => ({ sendings: sendingsOf(await allShown()), log: await chatSince(scratch, m6Since) });
    /** An outcome once a sending of it is recorded sent, or as it stands after 30 s (the check that reads it then says what is wrong). */
    const sentOutcome = async (id: string, key: string) =>
      until(`${key}’s sending`, 30_000, async () => {
        const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key);
        return o?.send?.state === 'sent' ? o : null;
      }).catch(async () => ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key));
    const keysOf = async (id: string) => ((await taskOf(scratch, id)).outcomes ?? []).map((o) => o.key);
    const printed = (r: { stdout: string }) => r.stdout.trim().split('\n').at(-1) ?? '';
    /** A Dismiss pressed on the card shown, a note typed: drawn directly before Done with its title; the line the door was handed, and its verdict. */
    const dismissFrom = async (id: string, note: string) => {
      await noteField(page(), id).fill(note);
      const button = cardButton(page(), id, 'Dismiss');
      await expect(button, 'Dismiss on the card').toBeEnabled({ timeout: 15_000 });
      await expect(button, 'Dismiss’s title').toHaveAttribute('title', DISMISS_TITLE);
      const names = await taskCard(page(), id).locator('[data-task-acts] button').allInnerTexts();
      expect(names.indexOf(BOARD_WORDS.done) - names.indexOf('Dismiss'), `Dismiss directly before Done: ${names.join(', ')}`).toBe(1);
      const pressedAt = Date.now();
      const sent = await press(id, 'Dismiss');
      return { sent, line: JSON.parse(sent[0]!.text) as Record<string, unknown>, answered: await verdict(sent[0]!), pressedAt };
    };
    /** A closed row, under the Closed tab: who closed it (K54), its second line beginning with `words`. */
    const closedRowSays = async (id: string, closer: 'person' | 'session' | 'dismissed', words: string) => {
      await openBoard();
      await closedTab().click();
      const who = taskRow(page(), id).locator('[data-task-who]');
      await expect(who, `${id}’s Closed row says who closed it`).toHaveAttribute('data-task-closer', closer, { timeout: MEASURED });
      await expect(who).toHaveText(startsWith(words));
    };
    /** A card's history read whole: each entry's kind, its closer where it has one, its text and whether a line on a sending stands under it. */
    const historyRead = (id: string) =>
      taskCard(page(), id)
        .locator('[data-task-event]')
        .evaluateAll((all) => all.map((e) => ({ kind: e.getAttribute('data-task-event'), closer: e.getAttribute('data-task-closer'), text: e.textContent ?? '', sent: e.querySelector('[data-task-sent]') !== null })));
    const m6Forbidden = [...Object.values(M6_TITLES), ...Object.values(M6_TYPED)];

    // ---- 31 (M6's 1): the installed reader at 9 or more; S an app session the rig holds, S2 and S3 members; four tasks
    // as S, its one blocking task marking it -----------------------------------------------------------------------------
    await step(31, 'b8-closers-assigned', async () => {
      m6Since = new Date(Date.now() - 1_000).toISOString();
      const { set } = await readerSetOk(scratch, SET_B8_CLOSERS); // a SetupFault: the run stops here
      const standing = await openTasks(scratch);
      expect(standing.filter((t) => t.deferred).map((t) => t.id), 'no deferral before M6’s steps').toEqual([]);
      m6Base = { open: standing.length, blocking: standing.filter((t) => t.class === 'blocking').length };
      if (await boardPage(page()).isVisible()) await backToTabs(page()); // a New chat is made from the tabs, as step 0's S1 is
      const sess = await startSession('S9', 'Reply with only OK.');
      await idle(sess);
      proven(sess);
      const second = await hookMember(scratch, scratch.sminosPlugin, M6_SECOND);
      const third = await hookMember(scratch, scratch.sminosPlugin, M6_THIRD);
      const hooked = (m: typeof second) => ({ hooks: m.hooks.map((h) => ({ command: h.command, status: h.status })), member: m.member, after: m.after });
      put('31-members.json', JSON.stringify({ S: { session: sess.sid }, S2: hooked(second), S3: hooked(third) }, null, 2));
      expect.soft(await stoppedMemberProblem(scratch, M6_SECOND), 'S2 a stopped member').toBeNull();
      expect.soft(await stoppedMemberProblem(scratch, M6_THIRD), 'S3 a stopped member').toBeNull();
      const assign = async (args: string[]) => {
        const r = await shell(['task', 'assign', ...args], asS());
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      m6.blocking = await assign(['--class', 'blocking', '--title', M6_TITLES.blocking]);
      m6.own = await assign(['--class', 'needed', '--title', M6_TITLES.own]);
      m6.dismissed = await assign(['--class', 'needed', '--title', M6_TITLES.dismissed]);
      m6.later = await assign(['--class', 'needed', '--title', M6_TITLES.later]);
      const tasks = await openTasks(scratch);
      // A16's first half: the door reads S, which MAWS runs, as running, so what is made for it is sent now
      for (const id of Object.values(m6)) expect(tasks.find((t) => t.id === id)?.target, `${id} asked by S, MAWS’s and running`).toMatchObject({ session: sess.sid, runner: 'maws', state: 'running' });
      await wide();
      await openBoard();
      await openTab().click();
      for (const id of Object.values(m6)) await expect(taskRow(page(), id), `${id} under Open`).toBeVisible({ timeout: 15_000 });
      await m6Counts({ open: 4, blocking: 1, later: 0 });
      await expect(await markOf(s9()), 'S’s row shows the task’s mark').toHaveText(TASK_MARK, { timeout: 15_000 });
      put('31-list.txt', (await shell(['task', 'list'])).stdout);
      return { set, base: m6Base, ids: m6, session: sess.sid, second: second.member, third: third.member };
    }, { b8Step: true });

    // ---- 32 (M6's 2): S2's done of S's blocking task: refused with no note; with one, closed, "Done by" S2, S unmarked, the
    // fifth form sent to S, the note in no event of the log, and `sminos task show` saying who ------------------------------
    await step(32, 'b8-session-done', async () => {
      const id = m6.blocking;
      const digest = storeDigest(scratch);
      const bare = await shell(['task', 'done', id], asS2);
      expect(bare.status, `a session’s done with no note exits 2: ${bare.stderr.trim()}`).toBe(2);
      expect(storeDigest(scratch), 'the store’s file as it was').toBe(digest);
      const before = await chatSince(scratch, m6Since);
      const keys = await keysOf(id);
      await openBoard();
      const done = await shell(['task', 'done', id, '--note', M6_TYPED.done], asS2);
      const returnedAt = Date.now();
      expect(done.status, done.stderr).toBe(0);
      expect(printed(done), 'what the command prints').toBe(`${id} done`);
      // within the two seconds: gone from Open, S unmarked, its Closed row and its card's closing saying a session marked it done
      await m6Counts({ open: 3, blocking: 0, later: 0 });
      await expect(await markOf(s9()), 'S’s row shows no task’s mark').toHaveCount(0, { timeout: MEASURED });
      await closedRowSays(id, 'session', 'Done by ');
      await pick(id);
      const closing = taskCard(page(), id).locator('[data-task-closing]');
      await expect(closing, 'the card’s closing says who').toHaveAttribute('data-task-closer', 'session', { timeout: MEASURED });
      await expect(closing, 'with the note').toContainText(M6_TYPED.done, { timeout: MEASURED });
      // what the row and the closing drew within the two seconds, kept to be held to S2's name once the store says it
      const drawn = { row: drawnText(await taskRow(page(), id).locator('[data-task-who]').textContent()), closing: drawnText(await closing.textContent()) };
      const closedIn = twoSeconds6('the task under Closed, S unmarked, its row and its card saying who, from the command’s return', returnedAt);
      const read = sessionDoneProblems(await taskOf(scratch, id), { session: M6_SECOND, text: M6_TYPED.done, own: false, before: keys });
      expect(read.problems, 'done, its closing S2’s with the note, one outcome made').toEqual([]);
      const outcome = await sentOutcome(id, read.made!.key);
      expect(sessionOutcomeProblems(outcome, { kind: 'session-done', by: M6_SECOND, asker: s9().sid, text: M6_TYPED.done, blocking: true }), 'form 5 by S2, sent to S as a notice that can wake').toEqual([]);
      const after = await chatSince(scratch, m6Since);
      expect(doneNoticeProblems(tasksNotices(newEvents(before, after)), { notice: { kind: 'session-done', task: id, words: '', clause: 'asker', agent: null }, session: s9().sid }).map(writers.text), 'one new tasks notice, another session’s done, to S').toEqual([]);
      expect(wordsInLogProblems(after, [M6_TYPED.done]).map(writers.text), 'the note in no event of the log').toEqual([]);
      // the name the row and the card drew within the two seconds, held to S2's as the store records it
      const by = (await taskOf(scratch, id)).closed!.by!;
      expect(drawn.row, 'the Closed row named S2').toMatch(startsWith(`Done by ${boardName(by)}`));
      expect(drawn.closing, 'the card’s closing named S2').toContain(`Done by ${boardName(by)}`);
      await expect(closing.locator('[data-task-sent]'), 'the line on what was sent to S').toHaveCount(1, { timeout: 15_000 });
      await picture('32-session-done');
      const text = (await shell(['task', 'show', id])).stdout;
      put('32-show.txt', text);
      expect(showClosedProblems(text, { who: showWho(by), note: M6_TYPED.done }), '`sminos task show` says S2 marked it done, with the note').toEqual([]);
      return { closedIn, by: { alias: by.alias }, outcome: { key: outcome?.key, form: outcome?.form, send: outcome?.send ?? null } };
    }, { b8Step: true });

    // ---- 33 (M6's 3): S3 reopens it with a comment: under Open, Updated, at revision 2, S marked again; the history keeps
    // S2's done; one outcome of form 6 by S3 sent to S for the live alone, nothing else moved; S3's withdraw and revise
    // refused ---------------------------------------------------------------------------------------------------------
    await step(33, 'b8-session-reopen', async () => {
      const id = m6.blocking;
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 33, ${id}`);
      await openBoard();
      const reopened = await shell(['task', 'reopen', id, '--comment', M6_TYPED.reopen], asS3);
      const returnedAt = Date.now();
      expect(reopened.status, reopened.stderr).toBe(0);
      expect(printed(reopened), 'what the command prints').toBe(`${id} reopened: revision 2`);
      // within the two seconds: under Open, its row marked Updated
      await m6Counts({ open: 4, blocking: 1, later: 0 });
      await openTab().click();
      await expect(taskRow(page(), id).locator('.transcript-badge'), 'marked Updated').toHaveText(startsWith(BOARD_WORDS.updated), { timeout: MEASURED });
      const openIn = twoSeconds6('the task under Open and marked Updated from the command’s return', returnedAt);
      await expect(await markOf(s9()), 'S’s row shows the task’s mark again').toHaveText(TASK_MARK, { timeout: MEASURED });
      const shown = await taskOf(scratch, id);
      expect({ state: shown.state, revision: shown.revision }, 'open at revision 2').toEqual({ state: 'open', revision: 2 });
      const made = oneMadeKey(before.sendings, shown);
      expect(made.problems, 'one outcome made').toEqual([]);
      const outcome = await sentOutcome(id, made.key!);
      expect(sessionOutcomeProblems(outcome, { kind: 'session-reopen', by: M6_THIRD, asker: s9().sid, revision: 2 }), 'form 6 by S3, no words, no wake, sent to S for the live alone').toEqual([]);
      const after = await readMade();
      put('33-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(sessionActMadeProblems(before, after, ownLine, { task: id, key: made.key!, kind: 'session-reopen', asker: s9().sid }).map(writers.text), 'that outcome and no other, nothing moved, the reader calibrated, one new tasks notice: another session’s reopen, to S').toEqual([]);
      expect(wordsInLogProblems(after.log, [M6_TYPED.reopen]).map(writers.text), 'the comment in no event of the log').toEqual([]);
      await pick(id);
      await expect(taskCard(page(), id).locator('[data-task-event="closed"]'), 'K56: the done the reopen undid').toHaveCount(1, { timeout: 15_000 });
      const history = await historyRead(id);
      put('33-history.json', JSON.stringify(history, null, 2));
      const name = boardName((await taskOf(scratch, id)).outcomes!.find((o) => o.form === 5)!.by!);
      expect(reopenedHistoryProblems(history, { closer: 'session', closing: [name, BOARD_WORDS.acted.done, M6_TYPED.done], comment: M6_TYPED.reopen, sent: true }), 'K56: S2 had marked it done, with the note; then S3’s comment, K59’s line under it').toEqual([]);
      await picture('33-session-reopen');
      const withdraw = await shell(['task', 'withdraw', id], asS3);
      const revise = await shell(['task', 'revise', id, '--title', 'x'], asS3);
      expect({ withdraw: withdraw.status, revise: revise.status }, 'S3, which did not ask it, withdraws and revises nothing').toEqual({ withdraw: 3, revise: 3 });
      return { openIn, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) }, outcome: { key: outcome?.key, form: outcome?.form } };
    }, { b8Step: true });

    // ---- 34 (M6's 4): S's own done of its task: "Done by" S, no outcome, no notice --------------------------------------
    await step(34, 'b8-own-done', async () => {
      const id = m6.own;
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 34, ${id}`);
      const done = await shell(['task', 'done', id, '--note', M6_TYPED.own], asS());
      expect(done.status, done.stderr).toBe(0);
      expect(printed(done), 'what the command prints').toBe(`${id} done`);
      await openBoard();
      await m6Counts({ open: 3, blocking: 1, later: 0 });
      const shown = await taskOf(scratch, id);
      expect(sessionDoneProblems(shown, { session: s9().sid, text: M6_TYPED.own, own: true, before: [] }).problems, 'S’s own done: its closing, kept in closings, no outcome').toEqual([]);
      const after = await readMade();
      put('34-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(nothingMadeProblems(before, after, ownLine).map(writers.text), 'the reader calibrated; no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await closedRowSays(id, 'session', `Done by ${boardName(shown.closed!.by!)}`);
      await pick(id);
      const closing = taskCard(page(), id).locator('[data-task-closing]');
      await expect(closing).toHaveAttribute('data-task-closer', 'session', { timeout: 15_000 });
      await expect(closing.locator('[data-task-sent]'), 'no line on a sending: nobody was told').toHaveCount(0);
      await picture('34-own-done');
      return { ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 35 (M6's 5): Dismiss on a card, a note typed, S running: under Closed, "Dismissed"; nothing made; S started again,
    // its start line naming S2's done among other sessions' and nothing of this; `sminos task show` says the human dismissed it
    await step(35, 'b8-dismiss', async () => {
      const id = m6.dismissed;
      await openBoard();
      await openTab().click();
      await choose(id);
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 35, ${id}`);
      const { sent, line, answered, pressedAt } = await dismissFrom(id, M6_TYPED.dismissed);
      expect(sent.map(actEvidence), 'one line, the Dismiss').toMatchObject([{ act: 'dismiss', task: id, revision: 1 }]);
      expect(line, 'the card’s task at its revision, the note, no wake, no files').toEqual({ v: 1, key: expect.any(String), act: 'dismiss', task: id, revision: 1, text: M6_TYPED.dismissed });
      expect(answered, 'applied').toMatchObject({ act: 'dismiss', verdict: 'applied', task: id });
      // within the two seconds: gone from Open, the list kept on Open, the card's closing saying Dismissed with the note,
      // and under Closed its row reading Dismissed
      await m6Counts({ open: 2, blocking: 1, later: 0 });
      await expect(openTab(), 'the list stays on Open').toHaveAttribute('aria-selected', 'true');
      const closing = taskCard(page(), id).locator('[data-task-closing]');
      await expect(closing, 'the card’s closing says Dismissed').toHaveAttribute('data-task-closer', 'dismissed', { timeout: MEASURED });
      await expect(closing).toContainText(startsWith('Dismissed'));
      await expect(closing).toContainText(M6_TYPED.dismissed);
      await expect(closing.locator('[data-task-nobody-told]'), 'K55').toHaveText(NOBODY_TOLD);
      await closedRowSays(id, 'dismissed', 'Dismissed');
      const closedIn = twoSeconds6('the task under Closed, its card and its row reading Dismissed, from the press', pressedAt);
      expect(dismissedProblems(await taskOf(scratch, id), { text: M6_TYPED.dismissed }), 'done, dismissed, the note, kept in closings').toEqual([]);
      const after = await readMade();
      put('35-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(nothingMadeProblems(before, after, ownLine).map(writers.text), 'the reader calibrated; no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await picture('35-dismissed');
      // S's next start: stopped from the app, then started again by a message as the person starts it, its start context read
      await stopSession(s9());
      const startLine = await startLineOf(s9(), m6.blocking);
      put('35-start-line.txt', startLine);
      expect(startSentenceProblems(startLine, OTHERS_DONE, [m6.blocking], [id]), 'S’s start line names S2’s done among other sessions’, and nothing of the dismissed task').toEqual([]);
      expect(startNamesProblems(startLine, [], m6Forbidden), 'and none of the titles or the words').toEqual([]);
      expect((await taskOf(scratch, m6.later)).target, 'S running again').toMatchObject({ session: s9().sid, state: 'running' });
      const text = (await shell(['task', 'show', id])).stdout;
      put('35-show.txt', text);
      expect(showClosedProblems(text, { dismissed: true, note: M6_TYPED.dismissed }), '`sminos task show` says the human dismissed it').toEqual([]);
      return { closedIn, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 36 (M6's 6): a task deferred with No date, which tells S; then dismissed from its card under Later: under
    // Closed, "Dismissed", no deferral, and nothing made against the reading after the deferral ------------------------------
    await step(36, 'b8-dismiss-later', async () => {
      const id = m6.later;
      await openBoard();
      await openTab().click();
      await choose(id);
      const { verdict: deferral } = await deferFrom(id, 'no-date');
      expect(deferral, 'deferred, S told now').toMatchObject({ verdict: 'applied', told: 'now' });
      const toldKey = deferral.outcome ?? '';
      const told = await deferOutcomeOf(id, toldKey, true);
      expect(deferOutcomeProblems(told, { key: toldKey, until: null, text: '', session: s9().sid, sent: 'live' }), 'its notice sent to S').toEqual([]);
      await m6Counts({ open: 1, blocking: 1, later: 1 });
      await laterTab().click();
      await expect(taskRow(page(), id), 'under Later').toBeVisible({ timeout: 15_000 });
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 36, ${id}`);
      await pick(id);
      await expect(taskCard(page(), id).locator('[data-task-deferred]'), 'its card, deferred').toBeVisible({ timeout: 15_000 });
      const { sent, line, answered, pressedAt } = await dismissFrom(id, M6_TYPED.later);
      expect(sent.map(actEvidence), 'one line, the Dismiss').toMatchObject([{ act: 'dismiss', task: id, revision: 1 }]);
      expect(line, 'one dismiss of the deferred task').toEqual({ v: 1, key: expect.any(String), act: 'dismiss', task: id, revision: 1, text: M6_TYPED.later });
      expect(answered, 'applied').toMatchObject({ act: 'dismiss', verdict: 'applied', task: id });
      // within the two seconds: gone from Later, the list kept on Later, and under Closed its row reading Dismissed
      await m6Counts({ open: 1, blocking: 1, later: 0 });
      await expect(laterTab(), 'the list stays on Later').toHaveAttribute('aria-selected', 'true');
      await closedRowSays(id, 'dismissed', 'Dismissed');
      const closedIn = twoSeconds6('the task under Closed, its row reading Dismissed, from the press', pressedAt);
      expect(dismissedProblems(await taskOf(scratch, id), { text: M6_TYPED.later }), 'done, dismissed, no deferral').toEqual([]);
      const after = await readMade();
      put('36-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(nothingMadeProblems(before, after, ownLine).map(writers.text), 'the reader calibrated; no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await picture('36-dismissed-from-later');
      return { closedIn, deferral, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 37 (M6's 7): the dismissed task reopened from its card, its history keeping the dismissal; the one dismissed
    // from Later reopened by S3, S told in the sixth form; S's own done reopened by S, nothing made -------------------------
    await step(37, 'b8-reopen-dismissed', async () => {
      const id = m6.dismissed;
      await openBoard();
      await closedTab().click();
      await pick(id);
      const sent = await press(id, BOARD_WORDS.reopen);
      expect(sent.map(actEvidence), 'one line, the Reopen at the card’s revision').toMatchObject([{ act: 'reopen', task: id, revision: 1 }]);
      expect(await verdict(sent[0]!), 'applied').toMatchObject({ verdict: 'applied' });
      await m6Counts({ open: 2, blocking: 1, later: 0 });
      await expect(cardButton(page(), id, BOARD_WORDS.done), 'the open card, once read').toBeVisible({ timeout: 15_000 });
      const dismissal = taskCard(page(), id).locator('[data-task-event="closed"][data-task-closer="dismissed"]');
      await expect(dismissal, 'K56: You dismissed it, with the note').toContainText('dismissed it', { timeout: 15_000 });
      await expect(dismissal).toContainText(M6_TYPED.dismissed);
      expect((await taskOf(scratch, id)).revision, 'at revision 2').toBe(2);
      await picture('37a-dismissal-reopened');

      const later = m6.later;
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 37, ${later}`);
      const reopened = await shell(['task', 'reopen', later, '--comment', M6_TYPED.reopenLater], asS3);
      expect(reopened.status, reopened.stderr).toBe(0);
      expect(printed(reopened), 'what the command prints').toBe(`${later} reopened: revision 2`);
      await m6Counts({ open: 3, blocking: 1, later: 0 });
      await openTab().click();
      await expect(taskRow(page(), later).locator('.transcript-badge'), 'marked Updated').toHaveText(startsWith(BOARD_WORDS.updated), { timeout: MEASURED });
      const made = oneMadeKey(before.sendings, await taskOf(scratch, later));
      expect(made.problems, 'one outcome made').toEqual([]);
      expect(sessionOutcomeProblems(await sentOutcome(later, made.key!), { kind: 'session-reopen', by: M6_THIRD, asker: s9().sid, revision: 2 }), 'form 6 by S3, sent to S for the live alone').toEqual([]);
      const after = await readMade();
      expect(sessionActMadeProblems(before, after, ownLine, { task: later, key: made.key!, kind: 'session-reopen', asker: s9().sid }).map(writers.text), 'that outcome and no other, nothing moved, the reader calibrated, one new tasks notice: the sixth form, to S').toEqual([]);
      await pick(later);
      await expect(taskCard(page(), later).locator('[data-task-event="closed"]'), 'K56').toHaveCount(1, { timeout: 15_000 });
      const history = await historyRead(later);
      put('37-history.json', JSON.stringify(history, null, 2));
      expect(reopenedHistoryProblems(history, { closer: 'dismissed', closing: [M6_TYPED.later], comment: M6_TYPED.reopenLater }), 'You dismissed it, then S3’s comment').toEqual([]);
      await picture('37b-reopened-by-a-session');

      const own = m6.own;
      const quiet = await readMade();
      const quietLine = await logControl(scratch, `The run’s own line between the reads of step 37, ${own}`);
      const mine = await shell(['task', 'reopen', own, '--comment', M6_TYPED.ownReopen], asS());
      expect(mine.status, mine.stderr).toBe(0);
      expect(printed(mine), 'what the command prints').toBe(`${own} reopened: revision 2`);
      await m6Counts({ open: 4, blocking: 1, later: 0 });
      const afterOwn = await readMade();
      put('37-sendings.json', reopenEvidence(writers, quiet, afterOwn, quietLine));
      expect(nothingMadeProblems(quiet, afterOwn, quietLine).map(writers.text), 'S’s reopen of its own done: the reader calibrated; no outcome, no notice').toEqual([]);
      return { ownLine: { ...ownLine, writer: writers.of(ownLine.writer) }, quietLine: { ...quietLine, writer: writers.of(quietLine.writer) } };
    }, { b8Step: true });

    // ---- 38 (M6's 8): `sminos task dismiss` from the rig's shell: applied, then `closed`; refused inside S2's session;
    // `stale` after S's revise ---------------------------------------------------------------------------------------------
    await step(38, 'b8-dismiss-terminal', async () => {
      await openBoard();
      // the five commands in order, each held to its exit and its verdict, the revise to the line it prints
      // (test/support/board-live.ts, shellDismissals): the same sequence as the other rig's
      const { ran, after: closedIn } = await runShellSteps(shell, shellDismissals({ dismissed: m6.dismissed, refused: m6.later, stale: m6.blocking }), {
        asker: asS(),
        second: asS2,
        afterName: 'dismiss',
        // within the two seconds of the first dismiss: gone from Open, and under Closed its row reading Dismissed
        after: async (returnedAt) => {
          await m6Counts({ open: 3, blocking: 1, later: 0 });
          await closedRowSays(m6.dismissed, 'dismissed', 'Dismissed');
          return twoSeconds6('the task under Closed, its row reading Dismissed, from the command’s return', returnedAt);
        },
      });
      await m6Counts({ open: 3, blocking: 1, later: 0 });
      const stale = await taskOf(scratch, m6.blocking);
      expect({ state: stale.state, revision: stale.revision }, 'the stale task open at revision 3').toEqual({ state: 'open', revision: 3 });
      put('38-terminal.json', JSON.stringify({ ran }, null, 2));
      await picture('38-terminal');
      return { closedIn, ran };
    }, { b8Step: true });

    // ---- 39: the Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2's Gate), the dry
    // run's alone: a comment pressed in the built app on a task an app session MAWS runs assigned, so the installed sminos
    // pushes the notice to it, and the holder settles it at the model request the session's bridge admits with it (a
    // `gate` process's receipt, O12 M4b), answered by the script. The reader then gives the outcome its delivery,
    // `delivered` at the admission; `sminos task show` prints it; the card's line under the comment says it (K68) with no
    // press, as the board's poll reads it; and the store holds nothing of it (T8), its seq as when the sending was recorded.
    await step(39, 'b10-delivered', async () => {
      const { set } = await readerSetOk(scratch, SET_B10); // a SetupFault: the run stops here
      if (await boardPage(page()).isVisible()) await backToTabs(page()); // a New chat is made from the tabs, as step 0's S1 is
      const sess = await startSession('S10', 'Reply with only OK.');
      await idle(sess);
      proven(sess);
      const assigned = await shell(['task', 'assign', '--class', 'needed', '--title', B10_TITLE], { CLAUDE_CODE_SESSION_ID: sess.sid });
      expect(assigned.status, assigned.stderr).toBe(0);
      const id = /^(t[0-9]+) /.exec(assigned.stdout)![1]!;
      expect((await taskOf(scratch, id)).target, `${id} asked by S10, MAWS’s and running`).toMatchObject({ session: sess.sid, runner: 'maws', state: 'running' });
      await wide();
      await openBoard();
      await openTab().click();
      await pick(id);
      await noteField(page(), id).click();
      await until('the card’s seen landed', 15_000, async () => !(await taskOf(scratch, id)).updated);
      await noteField(page(), id).fill(B10_TYPED);
      await noWake(id);
      const pressedAt = Date.now();
      const handed = await actWith(id, BOARD_WORDS.comment);
      expect(handed, 'one comment of the card’s task').toMatchObject({ act: 'comment', task: id });
      const answered = await verdict(handed);
      expect(answered, 'applied by the door').toMatchObject({ verdict: 'applied' });
      const key = answered!.outcome!;
      const sent = await sentOutcome(id, key);
      const seq = (await sminosJson<{ seq: number }>(scratch, ['task', 'list', '--json'])).seq;
      // delivered at the admission of the session's model request that carries it: read until the reader says so, bounded
      const outcome = await until(`${key}’s delivery`, 120_000, async () => {
        const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key);
        return o?.delivery?.state === 'delivered' ? o : null;
      }).catch(async () => ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key));
      const carried = made.stub!.requests.filter((r) => Date.parse(r.at) >= pressedAt && textsOf(r.body).some((text) => text.includes(`sminos task show ${id}`))).length;
      put('39-outcome.json', JSON.stringify({ sent: sent?.send, outcome: outcome && { send: outcome.send, delivery: outcome.delivery }, carried }, null, 2));
      expect(deliveredProblems(outcome, { asker: sess.sid }), 'a notice sent to S10, delivered at a time no earlier than the act').toEqual([]);
      expect(carried, 'a model request of the session’s carried the notice').toBeGreaterThan(0);
      const at = outcome!.delivery!.at!;
      // the delivery alone has happened since the sending's step (the `--json` reads write nothing): the store holds none of it
      expect((await sminosJson<{ seq: number }>(scratch, ['task', 'list', '--json'])).seq, 'the store holds nothing of the delivery: its seq as when the sending was recorded').toBe(seq);
      const task = await taskOf(scratch, id);
      const who = task.askers[0]?.alias ?? BOARD_WORDS.session(task.askers[0]!.session);
      const sentLines = taskCard(page(), id).locator('[data-task-event="person"] [data-task-sent]');
      // the card's time in the renderer's zone (the app runs under step 28's second zone); `task show`'s below is the CLI's own
      const zone = await page().evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
      await expect(sentLines.last(), 'the line under the comment (K68), as the board’s poll reads it').toHaveText(deliveredLine(BOARD_WORDS.delivered, who, at, Date.now(), zone), { timeout: 15_000 });
      // the text `show` last: from a terminal that is no session it writes a `seen` of what it printed (sminos's cmd_show,
      // before B10), which moves the store's seq by one by design
      const shown = await shell(['task', 'show', id]);
      expect(shown.status, shown.stderr).toBe(0);
      put('39-show.txt', shown.stdout);
      expect(shown.stdout, '`sminos task show` says it was delivered, at the admission’s time').toContain(`delivered ${showTime(at)}`);
      await picture('39-delivered');
      return { set, task: id, key, delivery: outcome!.delivery, line: await sentLines.last().innerText(), carried, session: sess.sid, seq: { sent: seq, afterShow: (await sminosJson<{ seq: number }>(scratch, ['task', 'list', '--json'])).seq } };
    }, { b10Step: true });

    // ---- 40 to 48: the Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Concrete
    // Steps in the app, 1 to 9), the dry run's alone: files a task's words link, copied by the installed sminos as S writes
    // them and opened in the built app, with no model but the stand-in's scripted turns. A link that names a file opens the
    // file itself, as it is now, in the viewer's tab, and K61's control beside it opens the copy, as it was. S is the app
    // session M6's steps started and hold (S9), whose working folder is the scratch project, where the rig wrote the files
    // the words link (writeB9Files); S2 is a member the plugin's own start hooks make, no session of the app's, so its
    // link's own press opens the copy. Every command is run from the rig's shell under the session's id. The app runs
    // under B8's second zone.
    const b9 = { first: '', away: '' };
    let b9Files: B9Files | null = null;
    const files9 = () => {
      if (b9Files === null) throw new SetupFault('B9’s later steps need the files step 40 wrote');
      return b9Files;
    };
    const body9 = (id = b9.first) => taskCard(page(), id).locator('[data-task-markdown]');
    const comment9 = () => taskCard(page(), b9.first).locator('[data-task-event="agent"]', { hasText: 'of the run' });
    const chip9 = (holder: Locator, path: string) => holder.locator(`[data-chip="path"][data-path="${path}"]`);
    const control9 = (holder: Locator, id: string) => holder.locator(`[data-linked-copy="${id}"][data-linked-copy-control]`);
    const viewer9 = (tail: string) => page().locator(`[data-file-viewer][data-path$="/${tail}"]`);
    const reader9 = () => page().getByRole('dialog');
    const close9 = async () => {
      await page().keyboard.press('Escape');
      await expect(reader9()).toHaveCount(0);
    };
    const links9 = async (id: string): Promise<LinkRecord[]> => (await taskOf(scratch, id)).links ?? [];
    const recordOf9 = async (id: string, path: string) => (await links9(id)).find((r) => r.path === path);
    const shape9 = (records: readonly { path: string; id: string; kind: string; bytes: number }[]) => records.map(({ path, id, kind, bytes }) => ({ path, id, kind, bytes }));
    /**
     * K62 and K64's "Copied ‹time›" for a record, in the board's words: the record's time as formatDayTime writes it, in
     * the zone the app was launched under (B8's second, its TZ) or, where its windows keep the system's, in that one.
     */
    const copiedAt9 = (record: LinkRecord) =>
      new RegExp(
        [undefined, ZONES.ahead.name]
          .map((timeZone) => BOARD_WORDS.copies.copied(dateTimeFormat({ month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', ...(timeZone !== undefined && { timeZone }) }).format(Date.parse(record.at))))
          .map((words) => words.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('|'),
      );
    /** A task's card shown, under Open where its row is not drawn, and chosen where it is not shown. */
    const show9 = async (id: string) => {
      await openBoard();
      if (await taskCard(page(), id).isVisible()) return;
      if (!(await taskRow(page(), id).isVisible())) await openTab().click();
      await pick(id);
    };
    /** main's downloads, seen and cancelled (lane-a's B9 case): a save reaches main and asks no dialog of the run's. */
    const watchDownloads9 = () =>
      made.maws!.app.evaluate(({ session }) => {
        const seen: string[] = [];
        (globalThis as unknown as { b9Downloads: string[] }).b9Downloads = seen;
        session.defaultSession.on('will-download', (_event, item) => {
          seen.push(item.getFilename());
          item.cancel();
        });
      });
    const downloads9 = () => made.maws!.app.evaluate(() => (globalThis as unknown as { b9Downloads?: string[] }).b9Downloads ?? []);

    // ---- 40 (B9's 1): the installed reader at the links version or later; as S, one assign copies the report and the
    // picture and says why each other link was not copied; `task show` prints both copies' paths -----------------------
    await step(40, 'b9-assigned', async () => {
      const { set } = await readerSetOk(scratch, SET_B9); // a SetupFault: the run stops here
      const files = (b9Files = writeB9Files(scratch, 'clip.mp4'));
      const from = Date.now();
      const r = await shell(['task', 'assign', '--class', 'needed', '--title', B9_TITLES.first, '--body-file', '-'], asS(), b9Body());
      const to = Date.now();
      put('40-assign.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout.trim().split('\n'), 'standard output: the id’s line alone').toEqual([expect.stringMatching(/^t[0-9]+ /)]);
      b9.first = /^(t[0-9]+) /.exec(r.stdout)![1]!;
      const said = linkedSaid(r.stderr);
      expect(said.copied, 'the copied line: the report and the picture').toEqual([files.report.path, files.picture.path]);
      expect(notCopiedOf(said), 'a line each for the missing file and the folder, and two for the places never copied from').toEqual(B9_NOT_COPIED);
      expect({ kept: said.kept, other: said.other }).toEqual({ kept: [], other: [] });
      const task = await taskOf(scratch, b9.first);
      expect(task.target, 'asked by S, which MAWS runs').toMatchObject({ session: s9().sid, runner: 'maws' });
      const links = task.links ?? [];
      expect(shape9(links), 'the task’s two records').toEqual(shape9([files.report, files.picture]));
      for (const record of links) expect(Date.parse(record.at), `${record.path} copied at the assign`).toBeGreaterThanOrEqual(from - 1_000);
      for (const record of links) expect(Date.parse(record.at), `${record.path} copied at the assign`).toBeLessThanOrEqual(to + 1_000);
      const shown = await shell(['task', 'show', b9.first]);
      expect(shown.status, shown.stderr).toBe(0);
      put('40-show.txt', shown.stdout);
      for (const copy of [files.report, files.picture]) {
        const path = shownFilePath(shown.stdout, scratch.sminosHome, copy.id);
        expect(path, `task show prints the path of ${copy.path}’s copy`).not.toBeNull();
        expect(basename(path!), 'a linked copy’s name').toBe(`${copy.id}.linked`);
        expect(readFileSync(path!).equals(copy.data), `${copy.path}’s copy is its bytes`).toBe(true);
      }
      return { set, id: b9.first, session: s9().sid, said, links };
    }, { b9Step: true });

    // ---- 41 (B9's 2): a line appended to the report; its copy as it was ----------------------------------------------
    await step(41, 'b9-changed', async () => {
      const { report } = files9();
      appendFileSync(join(scratch.work, report.path), `${B9_APPENDED}\n`);
      expect(readFileSync(linkedPath(scratch, report.id)).equals(report.data), 'the copy as it was').toBe(true);
      return { appended: B9_APPENDED };
    }, { b9Step: true });

    // ---- 42 (B9's 3): the picture drawn where its image stands; the report's link opens the file itself in the viewer's
    // tab, the appended line in it; K61's control opens the reader, the report as it was assigned --------------------
    await step(42, 'b9-card', async () => {
      const files = files9();
      await wide();
      await show9(b9.first);
      const placed = body9().locator(`[data-attached-as="placed"][data-attached-file="${files.picture.id}"] img`);
      await expect(placed, 'the picture drawn where its image stands').toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await picture('42a-placed-picture');
      await chip9(body9(), files.report.path).click({ timeout: 15_000 });
      const viewer = viewer9(files.report.path);
      await expect(viewer, 'the viewer’s tab shows docs/report.md').toBeVisible({ timeout: 20_000 });
      // at the link's line, 3: a Markdown file opened at a line shows its source, the line flashed (CodeMirror's), for a
      // moment only, so it is seen first
      const flash = viewer.locator('.cm-flash-line');
      await expect(flash, 'the report at its third line, its heading').toHaveText('# The report', { timeout: 20_000 });
      const line = await flash.textContent();
      await expect(viewer, 'the file as it is now').toContainText(B9_APPENDED, { timeout: 20_000 });
      await picture('42b-viewer');
      await show9(b9.first);
      const report = await recordOf9(b9.first, files.report.path);
      const control = control9(body9(), files.report.id);
      await expect(control, 'K61’s control beside the report’s link').toHaveAttribute('aria-label', /^Open the copy made /, { timeout: 15_000 });
      await control.click();
      await expect(reader9().locator('[data-copy-markdown] h1'), 'the report as Markdown, its heading a heading').toHaveText('The report', { timeout: 15_000 });
      await expect(reader9(), 'the copy as it was assigned').not.toContainText(B9_APPENDED);
      await expect(reader9()).toContainText(copiedAt9(report!));
      await picture('42c-reader-from-the-control');
      await close9();
      return { placed: files.picture.id, viewer: { path: files.report.path, flashLine: line } };
    }, { b9Step: true });

    // ---- 43 (B9's 4): as S, a comment linking the recording by its absolute path and the PDF: both copied; each link
    // opens the file itself; the control beside the recording's plays the copy, and the one beside the PDF's saves it --
    await step(43, 'b9-comment', async () => {
      const files = files9();
      const r = await shell(['task', 'comment', b9.first, b9Comment(files.recording.path)], asS());
      put('43-comment.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      const said = linkedSaid(r.stderr);
      expect(said.copied, 'the copied line names both copies').toEqual([files.recording.path, files.paper.path]);
      expect({ notCopied: said.notCopied, kept: said.kept, other: said.other }).toEqual({ notCopied: [], kept: [], other: [] });
      const comment = ((await taskOf(scratch, b9.first)).comments ?? []).find((c) => c.text?.includes('of the run'));
      expect(shape9(comment?.links ?? []), 'the comment’s two records').toEqual(shape9([files.recording, files.paper]));
      for (const copy of [files.recording, files.paper]) expect(readFileSync(linkedPath(scratch, copy.id)).equals(copy.data), `${copy.path}’s copy is its bytes`).toBe(true);
      await watchDownloads9();
      for (const copy of [files.recording, files.paper]) {
        await show9(b9.first);
        await expect(comment9(), 'the comment on the card').toBeVisible({ timeout: MEASURED });
        await chip9(comment9(), copy.path).click({ timeout: 15_000 });
        await expect(viewer9(basename(copy.path)), `${copy.path}: the file itself, in the viewer’s tab`).toBeVisible({ timeout: 20_000 });
      }
      await picture('43a-viewer-paper');
      await show9(b9.first);
      await comment9().scrollIntoViewIfNeeded();
      await control9(comment9(), files.recording.id).click({ timeout: 15_000 });
      const video = reader9().locator('video');
      await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { message: 'the recording’s copy plays', timeout: 15_000 }).toBeGreaterThan(0);
      await expect(reader9()).toContainText(copiedAt9(comment!.links!.find((x) => x.path === files.recording.path)!));
      await picture('43b-recording-copy-playing');
      await close9();
      await control9(comment9(), files.paper.id).click({ timeout: 15_000 });
      await expect.poll(downloads9, { message: 'main’s one download, of paper.pdf', timeout: 15_000 }).toEqual(['paper.pdf']);
      await expect(reader9(), 'no reader').toHaveCount(0);
      return { said, downloads: await downloads9() };
    }, { b9Step: true });

    // ---- 44 (B9's 5): the report deleted; as S, a revise with the same body says the report's copy was kept; K61's
    // control still opens the copy -----------------------------------------------------------------------------------------
    await step(44, 'b9-kept', async () => {
      const files = files9();
      const before = await recordOf9(b9.first, files.report.path);
      rmSync(join(scratch.work, files.report.path));
      const r = await shell(['task', 'revise', b9.first, '--body-file', '-'], asS(), b9Body());
      put('44-revise.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      const said = linkedSaid(r.stderr);
      expect(said.kept, 'the report’s copy kept').toEqual([files.report.path]);
      expect(said.copied, 'the picture copied again').toEqual([files.picture.path]);
      expect(notCopiedOf(said)).toEqual(B9_NOT_COPIED);
      expect(said.other).toEqual([]);
      expect(await recordOf9(b9.first, files.report.path), 'the report’s record as it was').toEqual(before);
      await show9(b9.first);
      await control9(body9(), files.report.id).click({ timeout: 15_000 });
      await expect(reader9().locator('[data-copy-markdown] h1'), 'the kept copy').toHaveText('The report', { timeout: 15_000 });
      await expect(reader9()).toContainText(copiedAt9(before!));
      await picture('44-kept-copy');
      await close9();
      return { said };
    }, { b9Step: true });

    // ---- 45 (B9's 6): as S2, a member that is no session of the app's, a task linking run.log by a relative path: the
    // link's own press opens the copy in the reader, and no control stands beside it -----------------------------------
    await step(45, 'b9-writer-away', async () => {
      const files = files9();
      const second = await hookMember(scratch, scratch.sminosPlugin, B9_SECOND);
      expect.soft(await stoppedMemberProblem(scratch, B9_SECOND), 'S2 a stopped member of the scratch project').toBeNull();
      const r = await shell(['task', 'assign', '--class', 'needed', '--title', B9_TITLES.away, '--body-file', '-'], { CLAUDE_CODE_SESSION_ID: B9_SECOND }, `${B9_AWAY_BODY}\n`);
      put('45-assign.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      b9.away = /^(t[0-9]+) /.exec(r.stdout)![1]!;
      expect(linkedSaid(r.stderr).copied, 'the log copied').toEqual([files.log.path]);
      const links = await links9(b9.away);
      expect(shape9(links), 'the task’s one record').toEqual(shape9([files.log]));
      await show9(b9.away);
      const link = body9(b9.away).getByRole('button', { name: 'log', exact: true });
      await expect(link, 'the link’s own press opens the copy').toHaveAttribute('title', /^Opens a copy made /, { timeout: 15_000 });
      await expect(body9(b9.away).locator('[data-linked-copy-control]'), 'no control beside it').toHaveCount(0);
      await link.click();
      await expect(reader9().locator('pre[data-copy-text]'), 'the log’s copy as its text').toHaveText(files.log.data.toString('utf8'), { timeout: 15_000 });
      await expect(reader9()).toContainText(copiedAt9(links[0]!));
      await picture('45-writer-away');
      await close9();
      return { id: b9.away, member: second.member, after: second.after };
    }, { b9Step: true });

    // ---- 46 (B9's 7): as S, the first body revised to one that no longer links the picture; every linked copy two days
    // old; the hourly duty once, as the daemon runs it: the picture's copy gone, the report's, the recording's, the PDF's
    // and the log's kept -------------------------------------------------------------------------------------------------
    await step(46, 'b9-sweep', async () => {
      const files = files9();
      const r = await shell(['task', 'revise', b9.first, '--body-file', '-'], asS(), b9Body(false));
      put('46-revise.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      expect(linkedSaid(r.stderr).kept, 'the report’s copy still kept').toEqual([files.report.path]);
      expect((await links9(b9.first)).map((x) => x.path), 'the picture named by nothing').toEqual([files.report.path]);
      const sweep = agedSweep(scratch, files.picture, [files.report, files.recording, files.paper, files.log]);
      put('46-files.txt', `${filesHeld(scratch).join('\n')}\n`);
      expect(sweep.problems, 'the picture’s copy, named by nothing, removed; every other kept').toEqual([]);
      return { problems: sweep.said, aged: sweep.aged, held: sweep.held };
    }, { b9Step: true });

    // The app's daemon for the scratch profile (`mawsd run --private --dir <profile>/mawsd`, main's link to the machine, the
    // one the board's commands ride), ended as a daemon restarts and started again by main's transports, as lane A's
    // `daemonRestarted`: its new pid once it runs
    const profileDaemon = () => {
      const found = processesNaming(join(scratch.profile, 'mawsd')).filter((entry) => entry.command.includes(' run --private --dir '));
      return found.length === 1 ? found[0]!.pid : null;
    };
    const daemonRestarted = async () => {
      const pid = profileDaemon();
      if (pid === null) throw new Error('the profile’s one mawsd was not found');
      process.kill(pid, 'SIGTERM');
      return until('the app’s daemon started again', 60_000, async () => {
        const now = profileDaemon();
        return now !== null && now !== pid ? now : null;
      });
    };

    // ---- 47 (B9's 8): the app launched over a door whose sminos the rig switches as it runs; the first card open, its
    // links offering copies, its reader open; the door switched to the sminos of the commit before B9's M1 and the app's
    // daemon restarted, the card kept: its reader closed, and once the board has read again over the older sminos, the
    // tasks listed, every link drawn as before B9, and no copy read from before the drop -----------------------------
    await step(47, 'b9-older', async () => {
      const files = files9();
      const older = olderSminos({ clone: scratch.clone, into: join(scratch.root, 'older-b9'), home: scratch.home }, PRE_LINKS_SMINOS);
      const read = await boardSminos({ ...scratch, sminos: older }, ['task', 'list', '--json']);
      expect(read.status, read.stderr).toBe(0);
      expect((JSON.parse(read.stdout) as { set?: unknown }).set, 'the older reader’s set').toBe(PRE_LINKS_SMINOS.set);
      const doorway = doorSwitch(scratch, scratch.sminos, 'door-switch-links');
      await relaunch(scratch, '1', { env: { TZ: ZONES.ahead.name, MAWS_SMINOS_CLI: doorway.door, SMINOS_REAL: doorway.real } });
      try {
        appProcesses(scratch, '1');
        await boardReady(true);
        await openBoard();
        await show9(b9.first);
        await expect(control9(body9(), files.report.id), 'the card open, its links offering copies').toBeVisible({ timeout: 30_000 });
        await control9(body9(), files.report.id).click();
        await expect(reader9().locator('[data-copy-markdown] h1'), 'its reader open').toHaveText('The report', { timeout: 15_000 });
        // the door's calls: every read of a copy's bytes, a linked one's and the files' road's alike, is one `task file`
        const calls = () => readFileSync(doorway.calls, 'utf8').split('\n').filter(Boolean);
        const fileReads = () => calls().filter((line) => line.startsWith('task file '));
        const before = fileReads().length;
        // the new daemon's commands held at the door until the task has changed under the card, so the change can reach
        // the card only by a read made on the new connection, over the older sminos
        doorway.hold(true);
        doorway.point(older);
        try {
          await daemonRestarted();
          await expect(reader9(), 'the open reader closed').toHaveCount(0, { timeout: 30_000 });
          await expect(body9(), 'the card kept through the drop').toBeVisible();
          const r = await shell(['task', 'comment', b9.first, B9_KEPT_NOTE], asS());
          put('47-comment.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
          expect(r.status, r.stderr).toBe(0);
          await expect(taskCard(page(), b9.first), 'the comment not on the card before the new connection reads').not.toContainText(B9_KEPT_NOTE);
        } finally {
          doorway.hold(false);
        }
        await expect(taskCard(page(), b9.first), 'the comment made while the card was away, on the same card, read on the new connection').toContainText(B9_KEPT_NOTE, { timeout: 60_000 });
        // the report's link as before B9: a chip where the window holds S's record, else refused as its session's
        await expect(body9().locator('[data-chip="path"], [data-link-refused]').filter({ hasText: 'the report' }), 'the report’s link as before B9').toHaveCount(1, { timeout: 30_000 });
        await expect(taskRow(page(), b9.first), 'the task listed').toBeVisible();
        await expect(boardPage(page()).locator('[data-linked-copy]'), 'no link offers a copy').toHaveCount(0);
        await expect(body9().locator('[data-attached-as="placed"]'), 'nothing placed from a copy').toHaveCount(0);
        await expect(comment9().locator('[data-linked-copy]'), 'the comment’s links as before B9').toHaveCount(0);
        await sleep(1_500); // a copy the card would ask for
        expect(fileReads().slice(before), 'no copy read from before the drop through the new connection’s reads').toEqual([]);
        await picture('47a-older-first');
        await show9(b9.away);
        await expect(body9(b9.away), 'the other task listed and drawn').toContainText('log', { timeout: 15_000 });
        await expect(body9(b9.away).locator('[data-linked-copy]'), 'its link as before B9').toHaveCount(0);
        await picture('47b-older-away');
        return { set: PRE_LINKS_SMINOS.set, version: PRE_LINKS_SMINOS.version, commit: PRE_LINKS_SMINOS.commit, fileReads: fileReads().length };
      } finally {
        // the installed command again, under the zone the app ran in before, whatever the step found
        await zoneRelaunch(ZONES.ahead.name);
      }
    }, { b9Step: true });

    // ---- 48 (B9's 9): the pictures in a narrow window: K61's control beside a link; the reader from it; the comment's
    // controls; a writer not here, its link opening the copy (the wide pictures are 42's to 47's) -----------------------
    await step(48, 'b9-pictures', async () => {
      const files = files9();
      await made.maws!.app.evaluate(({ BrowserWindow }) => void BrowserWindow.getAllWindows().forEach((window) => window.setSize(960, 900)));
      try {
        await show9(b9.first);
        await expect(control9(body9(), files.report.id)).toBeVisible({ timeout: 30_000 });
        await picture('48a-narrow-control');
        await control9(body9(), files.report.id).click();
        await expect(reader9().locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
        await picture('48b-narrow-reader');
        await close9();
        await comment9().scrollIntoViewIfNeeded();
        await expect(control9(comment9(), files.recording.id)).toBeVisible();
        await picture('48c-narrow-comment');
        await show9(b9.away);
        await expect(body9(b9.away).getByRole('button', { name: 'log', exact: true })).toBeVisible({ timeout: 15_000 });
        await picture('48d-narrow-writer-away');
      } finally {
        await wide();
      }
      return { pictures: ['42a-placed-picture', '42b-viewer', '42c-reader-from-the-control', '43a-viewer-paper', '43b-recording-copy-playing', '44-kept-copy', '45-writer-away', '47a-older-first', '47b-older-away', '48a-narrow-control', '48b-narrow-reader', '48c-narrow-comment', '48d-narrow-writer-away'] };
    }, { b9Step: true });
    // every step ran and passed, each containment check among them held; a partial run's later steps never ran, so it
    // proves nothing and leaves the shared entry
    made.contained = !config.partial;
  } catch (error) {
    failure = error;
  } finally {
    clearTimeout(deadline);
    stopRun('the run is ending'); // from here nothing starts, and a step left running stops at its next look
    const faults = await teardown(made, cfg, record, active);
    if (failure === null && faults.length > 0) failure = new Error(`the teardown failed: ${faults.join('; ')}`);
    // a soft check that failed (S's membership, the askers' projects) let the later steps run; the verdict is still red
    if (failure === null) failure = softFailure(test.info().errors);
  }
  // M5's proof is the whole run: a partial one says so and is no acceptance. A dry run passes its own job when its
  // checks hold, and is never an acceptance whatever it shows
  const partial = cfg?.partial ?? false;
  const dry = cfg?.dry ?? false;
  if (failure === null && partial) failure = new Error(`a partial run (BOARD_APP_UNTIL=${cfg!.until}, the last step ${APP_LAST_STEP}) is no acceptance of M5`);
  record({ step: 'acceptance', accepted: failure === null && !dry, partial, minutes: Math.round((Date.now() - startedAt) / 60_000), ...(dry && { dry: 'DRY', dryPassed: failure === null }), ...(failure !== null && { why: String(failure).slice(0, 2_000) }) });
  if (failure !== null) throw failure;
});

/**
 * Concrete Steps' 9, however the run ends: the step its stop left running settled, the app closed (its cleanup ends the
 * profile's mawsd and hosts, and the sessions they run), the door's records removed, every process of the scratch swept,
 * the model stand-in closed and the spend counted, the engine daemon's directory accounted for, and the scratch removed
 * only when a scan shows nothing of it left. Each wait is bounded. Answers what it could not do, which fails the run.
 */
async function teardown(made: Made, cfg: BoardAppConfig | null, record: (line: Record<string, unknown>) => unknown, active: Promise<void> | null): Promise<string[]> {
  const faults: string[] = [];
  const attempt = async (what: string, ms: number, work: () => unknown) => {
    try {
      await bounded(what, ms, Promise.resolve().then(work));
    } catch (error) {
      faults.push(`${what}: ${String(error)}`);
    }
  };
  let settled = true;
  if (active !== null) {
    settled = await bounded('the step left running', 90_000, active).then(() => true, () => false);
    if (!settled) faults.push('the step the run’s stop left running did not settle within 90 s');
  }
  if (made.maws) await attempt('the app', 90_000, () => made.maws!.cleanup());
  for (const server of made.probes) await attempt('the rig’s probe server', 10_000, () => server.close());
  const s = made.s;
  if (s === null) {
    if (made.stub) await attempt('the model stand-in', 10_000, () => made.stub!.close());
    return faults;
  }
  await attempt('removing the door’s records', 5_000, () => removeDoorRecords(s));
  // the scratch's sminos daemon, ended by the identity it was proven under (SIGTERM ends it after the tick in hand)
  // the scratch's sminos daemon, ended through the child the run spawned: an unreaped child's pid is no other process's,
  // and a reaped one is signalled no more (SIGTERM ends it after the tick in hand, then SIGKILL)
  if (made.sminosDaemonChild !== null) {
    const child = made.sminosDaemonChild;
    const exited = () => child.exitCode !== null || child.signalCode !== null;
    const exit = (ms: number) => new Promise<void>((done) => {
      if (exited()) return done();
      const timer = setTimeout(done, ms);
      child.once('exit', () => {
        clearTimeout(timer);
        done();
      });
    });
    if (!exited()) child.kill('SIGTERM');
    await exit(15_000);
    if (!exited()) child.kill('SIGKILL');
    await exit(5_000);
    record({ step: 'sminos-daemon', pid: child.pid ?? null, words: made.sminosDaemon?.command ?? null, proven: made.sminosDaemon !== null, ended: exited() ? 'exited' : 'running' });
    if (cfg !== null) {
      const words = scratchDaemonWords(s);
      await attempt('keeping the sminos daemon’s words', 5_000, () => writeFileSync(join(cfg.out, 'sminos-daemon.log'), publicText(`${[...words.log.map((line) => `log ${line}`), ...words.out.map((line) => `out ${line}`)].join('\n')}\n`, { secrets: machineNames(hostname()), homes: [homedir()] })));
    }
  }
  // what of the scratch still runs, by its program and first words, before the sweep ends it
  const found = processOps.scan()?.filter((p) => marked(p.line, s.marks)).map((p) => `${p.pid} ${processWords(p.line)}`) ?? null;
  const swept = await sweep(processOps, s.marks);
  await attempt('removing the door’s records', 5_000, () => removeDoorRecords(s)); // nothing writes them now
  made.guard?.stop();
  record({ step: 'sweep', found, ...swept, settled });
  // the engine daemon's directory, shared with every engine of the account: nothing of this run starts one, so the
  // run's entry there (its name is the scratch configuration's hash) is a fault, removed only once the run's last step
  // settled, every containment check held and no process of the scratch runs; any other new entry, and any that went,
  // is reported with the lists before and after and left as it is
  if (made.daemonBefore !== null) {
    const now = engineDaemonEntries();
    const ours = engineDaemonEntry(s.config);
    if (now === null) faults.push(`${ENGINE_DAEMON_DIR} could not be listed: the run's entries there are unaccounted for`);
    else {
      const changes = daemonEntryChanges(made.daemonBefore, now, ours);
      if (changes.ours) {
        faults.push('the scratch configuration started an engine daemon, which no step of this run asks for');
        const why = !settled ? 'the run’s last step did not settle' : !made.contained ? 'the run did not pass every step, so its containment is not proven' : !swept.scanned || swept.left.length > 0 ? 'a process of the scratch may still run' : null;
        if (why === null) await attempt(`removing the run’s entry ${ours}`, 10_000, () => rmSync(join(ENGINE_DAEMON_DIR, ours), { recursive: true, force: true }));
        else faults.push(`the run’s entry ${ours} is left in ${ENGINE_DAEMON_DIR}: ${why}`);
      }
      // the account's own engine daemons come and go as they idle out and come back (an entry gone, or one new that is
      // not the run's): recorded, left alone, and no fault of the run's
      record({ step: 'engine-daemon', before: made.daemonBefore, after: now, ...changes, ours: changes.ours ? ours : null, left: existsSync(join(ENGINE_DAEMON_DIR, ours)), contained: made.contained });
    }
  }
  // the spend: what the stand-in forwarded and booked, and every session's transcript whole now that none runs
  try {
    const final = spendNow(s, false);
    const sessions = Object.fromEntries(sessionsOf(s).map((id) => [id, modelCalls(rowsOf(s, id))]));
    // a dry run's transcripts hold the stand-in's own turns (priced at the usage it reports), and nothing else
    const unscripted = cfg?.dry ? sessionsOf(s).flatMap((id) => unscriptedCalls(rowsOf(s, id))) : [];
    const stub = made.stub === null ? null : { spentUsd: made.stub.spentUsd(), requests: made.stub.requests.length, forwarded: made.stub.requests.filter((r) => r.answered === 'forwarded').length, refused: made.stub.requests.filter((r) => r.answered === 'refused').map((r) => r.error?.slice(0, 300) ?? '') };
    record({ step: 'spend', transcripts: final, stub, budget: cfg?.budget, sessions, ...(cfg?.dry && { unscripted, transcriptsAre: 'the stand-in’s scripted turns, at the usage it reports' }) });
    console.log(`[board-app-live] spend: US$${(stub?.spentUsd ?? final.usd).toFixed(4)} over ${stub?.forwarded ?? final.calls} model requests (transcripts: US$${final.usd.toFixed(4)}, ${final.calls} calls)`);
    const breach = cfg ? spendBreach(final, cfg.budget) : null;
    if (breach !== null) faults.push(breach);
    if (stub !== null && cfg !== null && stub.spentUsd > cfg.budget) faults.push(`the stand-in booked US$${stub.spentUsd.toFixed(4)}, past the cap of US$${cfg.budget}`);
    // a dry run's stand-in has nothing to forward to: any request forwarded, or any spend booked, is a fault of the run
    if (cfg?.dry && (stub === null || stub.forwarded > 0 || stub.spentUsd > 0)) faults.push(`a dry run reached a real model: ${stub?.forwarded ?? 'unknown'} requests forwarded, US$${stub?.spentUsd ?? 'unknown'} booked`);
    // and a session's call the stand-in did not answer came from a model the run never routed it to
    if (unscripted.length > 0) faults.push(`a dry run's session was answered by a model other than the stand-in: ${unscripted.length} calls (${unscripted.slice(0, 5).join(', ')})`);
  } catch (error) {
    faults.push(`the spend could not be counted: ${String(error)}`);
  }
  if (made.stub) await attempt('the model stand-in', 10_000, () => made.stub!.close());
  const verdict = removal(swept, 'none', settled);
  if (verdict.remove) await attempt('removing the scratch', 60_000, () => rmSync(s.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  else faults.push(`the scratch is kept at ${s.root}: ${verdict.why}`);
  record({ step: 'teardown', ok: faults.length === 0, faults });
  return faults;
}
