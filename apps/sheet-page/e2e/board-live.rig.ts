// The Task Board's live run (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md, M5, its Decisions and its
// Concrete Steps 0 to 11): the board's acceptance (B.a to B.k) seen with a real terminal session, a real model and the
// real `sminos`, the board served by a private `mawsd` built from this checkout and driven in Playwright's Chromium,
// the terminal in a tmux server of the run's own. It is the live gate group `board-live` (gate.yml's LIVE_E2E), run
// once, paid, with no retry, on the Mac a live gate takes:
//
//   scripts/ci-gate.sh <head> --live --gates e2e:board-live --runner macos --evidence
//
// and skipped unless MAWS_LIVE is 1. Its dry run, under BOARD_LIVE_DRY=1, spends nothing, so a run that is not live takes
// it (gate.yml's DRY_E2E), on the same Mac, the variable given the job by gate.yml for a run that is not live (the plain
// route, `scripts/ci-gate.sh <sha> --gates e2e:board-live,e2e:board-app-live --runner macos --evidence`) or by the
// launcher (CI-opt's manual gate: `--gates e2e:board-live --e2e-script e2e:board-live --e2e-env 'BOARD_LIVE_DRY=1'`,
// without --live); a run with neither variable is refused by board-live.config.ts, since it would pass having run
// nothing.
//
// It does everything here that calls no model, and starts no session: the setup with its checks but the session's own
// (step 0, where the terminal's launch runs an inert command in the engine's place and shows it ran in the scratch; the
// teardown closes it), the registration and sminos's reader of it (1), the pairing and the empty board (3), the
// strangers (5), the daemon's stop, start and kill (10), the pictures of the empty board (11), and the whole teardown
// and sweep; the session's steps (2, 4, 6 to 9) are logged as skipped. Its evidence says DRY in each step's line, in a
// file of its own and in its acceptance line, which never accepts: it proves the run's plumbing, not the board. The
// Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6) adds steps 12 to 19, which
// need no model and are the dry run's alone, their whole proof: the times, the toolbar, the kept view and Reopen on the
// built page against the installed plugin's door, their asker a session the plugin's own start hooks made a member.
// The Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8) adds steps 20 to 29, the dry
// run's alone too: files the installed sminos copied, drawn and attached on the built page, a block run in a sealed frame,
// the hourly sweep, and the sminos released before B7 over the store, after a refusal to run on any installed board but
// the pinned set's or a later set's that keeps its acts (LATER_SETS). The Task Board's B8 (docs/doperpowers/plans/
// 2026-12-04-task-board-b8-defer.md, M3) adds steps 30 to 37, the dry run's alone too: Defer and Move to Open on the built
// page against the installed plugin's door, a deferral read as running by the door while its asker's stand-in runs (the
// composite's A15), the day's turn by the daemon's zone (L22), and `sminos task defer` and `undefer` from the rig's shell.
// Its M6 adds steps 38 to 45, the dry run's alone too: another session's done, any session's reopen and the person's
// Dismiss against the installed plugin's door, another session's done and reopen made from the rig's shell under that
// session's id and sent to an asker whose stand-in runs (the composite's A16), and `sminos task dismiss` from the shell.
// The Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2) adds step 46, the dry run's
// alone too: a comment pressed on the built page pushed by the installed sminos to an asker whose stand-in runs with an
// inbox the rig listens on, and its delivery as the reader, `sminos task show` and the card's line say it.
// The Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3) adds steps 47 to 54, the dry
// run's alone too: files a task's words link, copied by the installed sminos as its asker writes them, opened on the
// built page from their copies (the reader, a placed picture, a recording, a download), a copy kept when its file has
// gone, the hourly sweep of a copy nothing names, and the sminos of the commit before B9's M1 over the store, the card
// kept open.
//
// This file is no *.spec.ts, so the page's suite never collects it; its own config,
// board-live.config.ts, is its whole selection. Every variable has a default (test/support/board-live.ts,
// BoardLiveConfig): BOARD_LIVE_DOPERPOWERS (the git source cloned, the public repository), BOARD_LIVE_DOPERPOWERS_REF
// (main), BOARD_LIVE_OUT (test-results/board-live, a new directory), BOARD_LIVE_CLAUDE (`claude` on PATH, else
// ~/.local/bin/claude), BOARD_LIVE_BUDGET (US$1.00), BOARD_LIVE_PORT (47592), BOARD_LIVE_UNTIL (54, the last step; a
// run that stops before it says it is partial and fails). The model is Haiku, pinned. It comes from the run's own
// variables where its environment carries a credential (MODEL_KEYS), else from ClaudeUsage's relay, looked at first
// from this process; step 0 says which. No file names a credential. The package script installs Playwright's pinned
// Chromium before the run, and step 0 checks it is there before anything is spent.
//
// Everything is scratch: a new root under /tmp holds HOME (whose .claude is the engine's configuration, with the sminos
// and `task` plugins installed at user scope from a clone of doperpowers' own marketplace, and no session given
// --plugin-dir), the sminos home, the project, MAWS's profile, the browser's profile and the clone; the run refuses
// before it writes a configuration if any of them is or holds a real home. Each step asserts what the store, the
// transcript, the terminal and the page show, and leaves under BOARD_LIVE_OUT its picture or text and a line of
// steps.jsonl with its evidence and the spend so far. The run stops at the first step that fails; at step 0, or at step 9
// if the woken session cannot be shown to have run inside the scratch, that is a fault of the setup and says so.
//
// The spend is watched every two seconds while the sessions run (SpendGuard): a transcript row that does not parse, a
// call no Haiku price covers, or the cap passed kills every process of the scratch at once and fails the run; the
// final count fails it too. The steps stop at STEPS_MS whatever they wait on. From the run's stop on (that deadline, the
// cap, or the run's end), nothing starts (the daemon, a terminal, a prompt, the browser, an act) and every wait stops,
// so a step its stop left running settles. The teardown closes the browser, releases what the barrier and the agent's
// signal hold, waits for that step to settle and for the released acts to finish, stops the daemon, closes the
// terminals, ends the woken session (any process that carries a scratch path is the run's) and sees it exit, sweeps
// every process that carries the scratch's marks, and removes the scratch only when a scan shows none left and the step
// settled; otherwise it keeps it and says where (board-live-lifecycle.ts holds each of those decisions to its tests).
// One place outside the scratch is the engine's to write: `claude --bg` runs a session through an engine daemon of its
// configuration, whose directory is /tmp/cc-daemon-<uid>/<entry> (by uid, not HOME or TMPDIR; engineDaemonEntry). It is
// listed before the run (an entry of the scratch's name already there refuses the run) and after each step; the
// teardown sends SIGTERM to the daemon proven the scratch's (a `daemon run` process of the run's marks whose environment
// names the scratch configuration; the engine's own stop verb is never used, since it also stops the account's
// installed service), which removes its entry, removes the entry if it stayed, and fails the run on any other new
// entry, which it leaves alone. That daemon's
// environment is its first launcher's, the door's, and the woken session takes its route from it: the door's and the
// daemon's environments are checked before the wake (doorEnvProblems), the daemon's again after it.
import { createHash, randomUUID } from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, hostname, loadavg } from 'node:os';
import { basename, delimiter, dirname, join } from 'node:path';
import { expect, test, type BrowserContext, type Download, type Locator, type Page, type Request, type Route } from '@playwright/test';
import { BOARD_WORDS } from '../../../src/renderer/src/task-board/copy';
import { formatDayTime } from '../../../src/shared/app/date-format';
import { RELAY_URL } from '../../../src/engine-host/relay-url';
import { machineNames, publicText } from '../../../test/support/board-app-live';
import { relayDown } from '../../../test/support/board-live-relay';
import {
  bashCallsFrom, boundFrom, commandProblems, CREDENTIAL_KEYS, rowsDiagnostic, daemonEntryChanges, daemonLogNames, doneNoticeProblems, engineDaemonEntry, pinnedModelProblems, preWakeDaemonProblems, firstMessageFrom, hookContextFrom, inertProblems, isNoticeTo, LAST_STEP, modelCalls, newEvents, outcomeProblems, reopenMadeProblems, sendingsOf, spendBreach, taskLine, tasksNotices, textsOf, type BoardLiveConfig, type LogEvent,
  cardTimesOf, doneFromCard, latencyVerdict, logControlProblems, reopenEvidence, showHistoryProblem, softFailure, withdrawnThenReopenedProblem, writerAliases,
  OLDER_SMINOS, shownFilePath,
  dayInZone, deferOutcomeProblems, msToZoneMidnight, pageTitleOf, untilRowOf, SET_B8, runShellDeferrals, startNamesProblems, verdictLine, ZONES, zoneTurn, type DeferOutcome,
  dismissedProblems, OTHERS_DONE, runShellSteps, SET_B8_CLOSERS, sessionDoneProblems, sessionOutcomeProblems, shellDismissals, showClosedProblems, showWho, startSentenceProblems, wordsInLogProblems, type Closer,
  nothingMadeProblems, oneMadeKey, reopenedHistoryProblems, sessionActMadeProblems,
  B9_NOT_COPIED, b9Body, b9Comment, linkedSaid, notCopiedOf, PRE_LINKS_SMINOS, SET_B9,
  deliveredLine, deliveredProblems, SET_B10, showTime,
} from '../../../test/support/board-live';
import { media, pinStaged } from '../../../test/support/task-board-files';
import { linkPoint, REPORT, reportingBlock } from '../../../test/support/task-board-html';
import { machineLoad } from '../../../test/support/latency-budget';
import { end, exited, quiesce, removal, sweep, takeWoken, type Held } from '../../../test/support/board-live-lifecycle';
import { holdsNotice, isNotice } from '../../../test/support/task-notice';
import { PAIRING } from '../src/copy';
import {
  BOARD_BARRIER, boardConfig, boardSminos, daemonLogOf, wokenSessionProblems, daemonVerdict, doorEnvVerdict, ENGINE_DAEMON_DIR, engineDaemonEntries, engineDaemonProcess, chatSince, chromiumMissing, launchBrowser, logFileEvents, membersOf, openTasks, PERMISSION_MODE, processOps, registrations, ROTATED, rowsOf, sessionsOf, SetupFault,
  gitEnv, hookMember, logControl, nothingStarted, readerSetOk, sminosJson, SpendGuard, spendNow, stoppedMemberProblem, storeBytes, storeStamp, taskOf, writeBoardScratch, type BoardScratch, type StoreTask,
  agedSweep, filesHeld, hourlyDuty, olderSminos, PROBE_NAME, releasedSetOk,
  startInbox, storeDigest, type StandIn,
  linkedPath, writeB9Files, type B9Files, type LinkRecord,
} from './board-live';
import { Daemon, haltWaitsWhen, idle, ping, presences, refuseOnceHalted, removeScratch, Terminals, until } from './live';
import { observe } from './observe';
import { secondOrigin } from './second-origin.mjs';
import { httpServer, httpsServer, type RigServer } from './sealed-frame';

const TURN_MS = 300_000; // one model turn under a loaded machine
const STEPS_MS = 50 * 60_000; // the steps' own end, from the test's start: the teardown's bounded waits fit in the ten minutes left of TEST_MS
const TEST_MS = 60 * 60_000; // inside the gate's 70 for the group, after the page's build (gate.yml's E2E_MINUTES)
const STAND_IN = '5ab1e000-0000-4000-8000-00000000d0e5'; // the id step 9's daemon carries as CLAUDE_CODE_SESSION_ID (B.j)
const DRY_SESSION = 'd5e55100-0000-4000-8000-00000000d5e5'; // a dry run's session id for sminos's reader: no session runs
const TITLES = { console: 'Log in to the console', rotate: 'Rotate the key', invoice: 'Approve the invoice' };
const REVISED = 'Rotate the signing key';
const TYPED = { comment: 'Which account should I use?', stale: 'Rotated on the old schedule.', decline: 'The invoice is not mine to approve.', done: 'logged in with account B', refused: 'refused' };
// B6's steps (12 to 19): their asker, a session id of the rig's own that the plugin's start hooks make a member, the
// tasks it assigns, the one word only the optional task's body holds, its tag, and what the person and the shell type
const B6_ASKER = '5eed0000-0000-4000-8000-0000000000b6';
const B6_TITLES = { blocking: 'Sign the harbour lease', tagged: 'Renew the ferry pass', optional: 'Order a proof', second: 'Book the hull survey', elsewhere: 'Moor the second ferry' };
// the asker of the one task in a project of its own, which only the project filter tells apart from the tagged one
const B6_ELSEWHERE = '5eed0000-0000-4000-8000-0000000000b7';
const B6_REVISED = 'Renew the ferry pass for the winter';
const B6_TAG = 'ferry';
const B6_WORD = 'lithograph';
const B6_TYPED = { done: 'Signed and scanned.', decline: 'The pass is not mine to renew.', withdraw: 'No longer needed.', reopen: 'The scan is unreadable.', terminal: 'from the terminal' };
// B7's steps (20 to 29): their asker, a session id of the rig's own that the plugin's start hooks make a member, and the
// tasks it assigns
const B7_ASKER = '5eed0000-0000-4000-8000-0000000000c7';
const B7_TITLES = { shown: 'Rotate the signing key', plain: 'Check the old key' };
// B8's steps (30 to 37): S, the asker whose stand-in runs while the door must read it running, and S2, a second member;
// the tasks they assign, and what the person and the shell type
const B8_ASKER = '5eed0000-0000-4000-8000-0000000000d8';
const B8_SECOND = '5eed0000-0000-4000-8000-0000000000d9';
const B8_TITLES = { first: 'Sign the berth contract', needed: 'Check the tide tables', second: 'Pay the harbour dues' };
const B8_TYPED = { deferred: 'After the hull inspection.', done: 'Checked, all clear.', revised: 'Sign the berth contract for the winter' };
// B8's M6 steps (38 to 45): S, the asker whose stand-in runs throughout, and S2 and S3, two more members, each with an id
// of its own first eight; the tasks S assigns, and what the sessions and the person write. The words the product draws
// that BOARD_WORDS names under its own keys are written here as the plan's K53 and K55 give them
const M6_ASKER = '5eed0001-0000-4000-8000-0000000000e1';
const M6_SECOND = '5eed0002-0000-4000-8000-0000000000e2';
const M6_THIRD = '5eed0003-0000-4000-8000-0000000000e3';
const M6_TITLES = { blocking: 'Clear the customs form', own: 'Book the harbour pilot', dismissed: 'File the crew list', later: 'Order the fenders' };
const M6_TYPED = { done: 'Cleared it at the port office.', own: 'Booked for Tuesday.', reopen: 'The form came back unsigned.', dismissed: 'Already filed by the agent.', later: 'Ordered with the last batch.', reopenLater: 'The fenders are the wrong size.', ownReopen: 'The pilot cancelled.' };
// B10's step (46): its asker, whose stand-in runs with an inbox the rig listens on, the task it assigns and the person's comment
const B10_ASKER = '5eed0010-0000-4000-8000-0000000000f1';
const B10_TITLE = 'Confirm the pilot boarding time';
const B10_TYPED = 'Boarding at six, at the outer buoy.';
// B9's steps (47 to 54): S, the asker whose words link the files (its id's first eight its own), the task's title, and
// the line the rig appends to the report once it is copied
const B9_ASKER = '5eed0009-0000-4000-8000-0000000000f9';
const B9_TITLE = 'Read the migration report';
const B9_APPENDED = 'A line added after the copy.';
const B9_KEPT_NOTE = 'Seen again once the board came back.'; // step 53's comment, made while the card was away
const DISMISS_TITLE = 'Close it as done. Nobody is told.'; // K53
const NOBODY_TOLD = 'Nobody was told.'; // K55
// the clause of every notice the run expects: the session the scratch launched assigned each task itself
const ASKER = { clause: 'asker', agent: null } as const;
const ONE_CALL = (command: string, reply: string) => `Run exactly this in one Bash call, changing nothing, then reply with only ${reply}: ${command}`;
const WAIT = { timeout: 30_000 }; // a page's request or response that a press sends

const row = (page: Page, id: string) => page.locator(`[data-task-row="${id}"]`);
const card = (page: Page, id: string) => page.locator(`[data-task-card="${id}"]`);
const field = (page: Page, id: string) => page.getByLabel(BOARD_WORDS.fieldName(id));
const press = (page: Page, id: string, name: string) => card(page, id).getByRole('button', { name, exact: true });
/** A press that sends an act, refused once the run is stopping: no act is started then. */
const act = async (button: Locator) => {
  refuseOnceHalted('an act');
  await button.click();
};
const isAct = (r: Request) => new URL(r.url()).pathname === '/api/tasks/act' && r.method() === 'POST';
const whoOf = (t: StoreTask) => t.askers[0]?.alias ?? BOARD_WORDS.session(t.askers[0]!.session);
const heldPids = (s: BoardScratch) => (existsSync(`${s.barrier}.held`) ? readFileSync(`${s.barrier}.held`, 'utf8').split('\n').filter(Boolean).map(Number) : []);
const dueIn = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const sleep = (ms: number) => new Promise<void>((wake) => setTimeout(wake, ms));
/** The door's environment record and any temporary copy a barrier was writing (`door-env.<pid>`): they hold the run's credentials. */
function removeDoorRecords(s: BoardScratch): void {
  const dir = dirname(s.doorEnv);
  const name = basename(s.doorEnv);
  for (const entry of existsSync(dir) ? readdirSync(dir) : []) if (entry === name || entry.startsWith(`${name}.`)) rmSync(join(dir, entry), { force: true });
}

/** `work`, or a failure once `ms` have passed without it. */
async function bounded<T>(what: string, ms: number, work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what} did not finish within ${ms / 1_000} s`)), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/** A wait polled every 50 ms, for the bounds a step times (two seconds, five); it stops when the run does, as `until` does. */
async function soon<T>(what: string, ms: number, check: () => T | null | undefined | false): Promise<T> {
  for (const end = Date.now() + ms; ; await sleep(50)) {
    refuseOnceHalted(`the wait for ${what}`);
    const got = check();
    if (got) return got;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}

/** Holds the page's board reads on the wire until `release` (board-drawn.spec.ts's): a card stays as drawn until then. */
async function holdReads(page: Page): Promise<{ held(): number; release(): Promise<void> }> {
  const held: Route[] = [];
  let holding = true;
  let count = 0;
  const reads = (url: URL) => url.pathname === '/api/tasks' || /^\/api\/tasks\/t[0-9]+$/.test(url.pathname);
  await page.route(reads, (route) => {
    if (!holding || route.request().method() !== 'GET') return route.continue();
    held.push(route);
    count += 1;
  });
  return {
    held: () => count, // every read held so far
    async release() {
      holding = false;
      for (const route of held.splice(0)) await route.continue();
      await page.unroute(reads);
    },
  };
}

test.skip(process.env.MAWS_LIVE !== '1' && process.env.BOARD_LIVE_DRY !== '1', 'the Task Board’s live run spends model calls: it runs only under MAWS_LIVE=1, a live gate’s, or as a dry run under BOARD_LIVE_DRY=1');
test.use({ trace: 'off', screenshot: 'off', video: 'off' });

test('the board live: a terminal session assigns the human tasks and is answered on the page (B2, M5: B.a to B.k)', async () => {
  test.setTimeout(TEST_MS);
  const startedAt = Date.now();
  const started = new Date(startedAt).toISOString();
  let failure: unknown = null;
  let cfg: BoardLiveConfig | null = null;
  // what the steps make, which the steps after them, a failure's evidence and the teardown read
  const made: { s: BoardScratch | null; daemon: Daemon | null; terminals: Terminals | null; browser: BrowserContext | null; guard: SpendGuard | null; stranger: { close(): Promise<void> } | null; probes: { close(): Promise<void> }[]; woken: Held | null; sid: string; asker: Held | null; daemonBefore: string[] | null; standIns: StandIn[] } = {
    s: null, daemon: null, terminals: null, browser: null, guard: null, stranger: null, probes: [], woken: null, sid: '', asker: null, daemonBefore: null, standIns: [],
  };
  // the run's stop: the steps' deadline, the spend's cap passed, or the run's end. Every step races it, and from then
  // on every start refuses (the daemon, a terminal, a prompt, the browser, an act) and every wait stops (live.ts,
  // haltWaitsWhen): the step it left running settles, and the teardown waits for that before its final scan
  let stopping: string | null = null;
  let rejectStopped: (error: Error) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => (rejectStopped = reject));
  stopped.catch(() => undefined);
  const stopRun = (why: string) => {
    stopping ??= why;
    rejectStopped(new Error(why));
  };
  haltWaitsWhen(() => stopping);
  let active: Promise<void> | null = null; // the step running now, settled or not
  const deadline = setTimeout(() => stopRun(`the steps ran past their ${STEPS_MS / 60_000} minutes; the teardown has the rest`), STEPS_MS);
  // what the run writes leaves the machine with the gate's upload: the log's writer ids aliased (writerAliases), the
  // machine's name and the real home hidden (publicText, as the app's run writes), in every step line and file of text
  const writers = writerAliases();
  const hide = { secrets: machineNames(hostname()), homes: [homedir()] };
  const publicOf = (text: string) => publicText(writers.text(text), hide);
  const record = (line: Record<string, unknown>) => cfg && appendFileSync(join(cfg.out, 'steps.jsonl'), `${publicOf(JSON.stringify({ at: new Date().toISOString(), ...line }))}\n`);
  try {
    cfg = boardConfig();
    // the engine daemon's directory outside the scratch (/tmp/cc-daemon-<uid>), listed before anything of the run starts
    made.daemonBefore = engineDaemonEntries();
    mkdirSync(cfg.out, { recursive: true });
    const config = cfg;
    const put = (name: string, text: string) => writeFileSync(join(config.out, name), publicOf(text));
    const dry = config.dry;
    if (dry) {
      put('DRY.txt', 'A dry run (BOARD_LIVE_DRY=1): no session started, no model called. Its evidence proves the run’s plumbing and is no acceptance of M5.\n');
      console.log('[board-live] DRY run: everything but the session’s steps, no model called; no acceptance whatever it shows');
    }
    const origin = `http://sheet.localhost:${config.port}`;
    const board = `${origin}/tasks`;
    const spend = () => made.guard?.spend() ?? null;
    // what changed in the engine daemon's directory since the run's start, after each step: the run's own entry (named
    // for its configuration), any other new one (never the run's to delete) and any that went
    const daemonNew = () => {
      if (made.s === null || made.daemonBefore === null) return {};
      const now = engineDaemonEntries();
      if (now === null) return { cc_daemon_delta: `${ENGINE_DAEMON_DIR} could not be listed` };
      const changes = daemonEntryChanges(made.daemonBefore, now, engineDaemonEntry(made.s.config));
      return changes.ours || changes.foreign.length + changes.gone.length > 0 ? { cc_daemon_delta: changes } : {};
    };
    const log = (step: string, evidence: Record<string, unknown>) => record({ step, ...(dry && { dry: 'DRY' }), ...daemonNew(), load: loadavg().map((n) => n.toFixed(2)), spend: spend()?.usd ?? 0, ...evidence });
    const picture = async (page: Page, name: string) => void (await page.screenshot({ path: join(config.out, `${name}.png`), animations: 'disabled', caret: 'hide' }));
    const pane = 'main';
    const keepPane = (name: string) => made.terminals && put(`${name}-pane.txt`, made.terminals.pane(pane));
    let shown: Page | null = null; // the person's tab, pictured on a failure
    // `session`: the step needs the terminal's session (each model step does), so a dry run logs it as skipped
    // `b6Step`: one of the Task Board's B6 steps (12 to 19), the dry run's alone (M6's Decisions): a live run's board holds B2's tasks
    // `b7Step`: one of the Task Board's B7 steps (20 to 29), the dry run's alone as B6's are (B7's M8)
    // `b8Step`: one of the Task Board's B8 steps (30 to 45), the dry run's alone as B6's are (B8's M3 and M6)
    // `b10Step`: the Task Board's B10 step (46), the dry run's alone as B6's are (B10's M2)
    // `b9Step`: one of the Task Board's B9 steps (47 to 54), the dry run's alone as B6's are (B9's M3)
    const step = async (n: number, name: string, body: () => Promise<Record<string, unknown>>, { model = false, session = model, b6Step = false, b7Step = false, b8Step = false, b10Step = false, b9Step = false }: { model?: boolean; session?: boolean; b6Step?: boolean; b7Step?: boolean; b8Step?: boolean; b10Step?: boolean; b9Step?: boolean } = {}) => {
      if (n > config.until) return false;
      const label = `${n}-${name}`;
      if (dry && session) {
        log(label, { skipped: 'DRY: the step needs the terminal’s session' });
        return false;
      }
      if (!dry && (b6Step || b7Step || b8Step || b10Step || b9Step)) {
        log(label, { skipped: `${b6Step ? 'B6' : b7Step ? 'B7' : b8Step ? 'B8' : b10Step ? 'B10' : 'B9'}’s steps are the dry run’s: a live run’s board holds B2’s tasks` });
        return false;
      }
      try {
        if (model && made.guard) {
          const why = made.guard.check();
          if (why !== null) throw new Error(`stopped before step ${n}: ${why}`);
          const { usd } = made.guard.spend();
          if (usd > config.budget * 0.85) throw new Error(`stopped before step ${n}: the spend, US$${usd.toFixed(4)}, is past 85% of the cap (US$${config.budget})`);
        }
        refuseOnceHalted(`step ${n}`);
        const running = test.step(label, body);
        active = running.then(() => undefined, () => undefined);
        const evidence = await Promise.race([running, stopped]);
        log(label, { ok: true, ...evidence });
      } catch (error) {
        const setup = error instanceof SetupFault;
        log(label, { ok: false, setup, error: String(error).slice(0, 4_000) });
        const page = shown;
        const kept = [() => page && picture(page, `${label}-FAILED`), () => keepPane(`${label}-FAILED`), () => made.daemon && put(`${label}-FAILED-mawsd.log`, made.daemon.log().slice(-20_000))];
        for (const keep of kept) await bounded('the failure’s evidence', 15_000, Promise.resolve().then(keep)).catch(() => undefined);
        throw setup ? new Error(`the run stopped at step ${n}, a fault of its setup, which proves nothing of the board: ${(error as Error).message}`) : error;
      }
      return true;
    };
    log('admission', { route: config.route, model: config.model, budget: config.budget, port: config.port, doperpowers: config.doperpowers, ref: config.ref, until: config.until, partial: config.partial, dry });

    // the daemon's environment over live.ts's: the board on, the barrier in front of the installed sminos, the model
    // pinned, and what a session the door wakes inherits from it: the engine first on PATH, the scratch's temporary
    // directory, function hooks on (its bridge is one)
    const daemonEnv = (scratch: BoardScratch, extra: Record<string, string> = {}) => ({
      ...config.modelEnv,
      PATH: [scratch.bin, process.env.PATH ?? '/usr/bin:/bin'].join(delimiter),
      TMPDIR: scratch.tmp,
      CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1',
      DISABLE_AUTOUPDATER: '1',
      MAWS_TASK_BOARD: '1',
      MAWS_SMINOS_CLI: BOARD_BARRIER,
      SMINOS_REAL: scratch.sminos,
      SMINOS_BARRIER: scratch.barrier,
      SMINOS_ENV_RECORD: scratch.doorEnv, // the barrier records each call's environment, the door's
      SHELL: scratch.shell, // MAWS's capture with no login profile: the door runs with this environment, not the machine's
      ...extra,
    });

    // ---- 0. the setup, checked before anything is read off it ---------------------------------------------------
    await step(0, 'setup', async () => {
      // before anything is written or spent: Playwright's Chromium, and the relay, looked at from this process
      if (made.daemonBefore === null) throw new SetupFault(`${ENGINE_DAEMON_DIR} cannot be listed: what the run leaves there could not be told from what was there`);
      const browserless = chromiumMissing();
      if (browserless !== null) throw new SetupFault(browserless);
      if (config.route === 'relay') {
        const down = await relayDown(RELAY_URL);
        if (down !== null) throw new SetupFault(`no model: the run's environment carries no credential, and ${down}`);
      }
      console.log(`[board-live] the model's route: ${config.route === 'relay' ? 'ClaudeUsage’s relay (the environment carries no credential)' : 'the run’s own variables'}`);
      const scratch = (made.s = writeBoardScratch(config));
      // the installed command at the set's version 6 or later (B6's M6): an older one stops the run here
      const { set } = await readerSetOk(scratch);
      // the scratch configuration's entry under the engine daemon's directory is the run's by its name, only if it is new
      if (made.daemonBefore!.includes(engineDaemonEntry(scratch.config))) throw new SetupFault(`${ENGINE_DAEMON_DIR}/${engineDaemonEntry(scratch.config)} was there before the run: what is in it could not be told the run’s`);
      const guard = (made.guard = new SpendGuard(scratch, config.budget, (why, killed) => {
        record({ step: 'spend-cap', why, killed: killed ?? 'the scan failed' });
        stopRun(`the run's spend cap stopped it: ${why}`);
      }));
      guard.start();
      made.daemon = new Daemon(config, scratch);
      writeFileSync(scratch.barrier, ''); // open: the barrier holds an act only while a step removes this file
      const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);
      const t = (made.terminals = new Terminals({ ...config, claude: scratch.claude }, scratch, PERMISSION_MODE));
      // a dry run starts no session: the terminal's own launch (tmux, `env -i`, the env file) runs an inert command in the
      // engine's place, which the teardown closes as it closes the session's; the session's membership, its bridge and
      // the commands its shell finds (the engine puts the plugins' bin first on its PATH) are the live run's to see
      if (dry) {
        made.sid = DRY_SESSION;
        const seen = await t.openInert(pane, join(scratch.root, 'inert.txt'));
        const off = inertProblems(seen, { home: scratch.home, config: scratch.config, sminosHome: scratch.sminosHome, tmp: scratch.tmp, work: scratch.work, bin: scratch.bin, claude: scratch.claude }, real);
        if (off.length > 0) throw new SetupFault(`the terminal’s launch did not run in the scratch: ${off.join('; ')}`);
        keepPane('0-setup');
        return { route: config.route, commit: scratch.commit, set, commandDirs: scratch.commandDirs, engine: real(scratch.claude), session: null, terminal: seen, engineDaemon: join(ENGINE_DAEMON_DIR, engineDaemonEntry(scratch.config)) };
      }
      const opened = await t.open(pane); // its presence under the scratch configuration, its bridge under the scratch sminos home
      made.sid = opened.sid;
      const identity = processOps.identity(opened.pid);
      if (identity === null) throw new SetupFault(`the terminal’s engine ${opened.pid} has no start that can be read`);
      made.asker = { pid: opened.pid, identity, command: 'claude' }; // the terminal's engine, by pid and start: step 8 times from its exit
      await t.say(pane, ONE_CALL('command -v sminos task', 'its output'));
      const call = await until('the session’s `command -v`', TURN_MS, () => bashCallsFrom(rowsOf(scratch, made.sid), 0).find((c) => c.command.includes('command -v') && c.result !== null), () => t.pane(pane));
      await idle(scratch, made.sid);
      // a member of the scratch project, its bridge up (no start guide: that needs a machine identity, which the scratch has none of)
      const member = (await membersOf(scratch)).find((m) => m.session === made.sid);
      if (member === undefined) throw new SetupFault('the session started with no --plugin-dir is no member of the scratch project: the installed plugin did not load');
      const bridge = await ping(scratch, made.sid);
      if (bridge === null) throw new SetupFault('the session’s bridge under the scratch sminos home does not answer');
      // each command the session's shell finds is the installed plugin's own, under the scratch configuration
      const found = call.result!.split('\n').map((l) => l.trim()).filter(Boolean);
      const wrong = commandProblems(found, [{ command: 'sminos', dirs: scratch.commandDirs.sminos }, { command: 'task', dirs: scratch.commandDirs.task }], real, scratch.root);
      if (wrong.length > 0) throw new SetupFault(`the session’s shell does not run the installed plugins’ commands: ${wrong.join('; ')}`);
      keepPane('0-setup');
      return { route: config.route, commit: scratch.commit, set, session: made.sid, member: { alias: member.alias, state: member.state, engine: member.engine?.kind ?? null }, bridge: true, found, engine: real(scratch.claude), permissionMode: PERMISSION_MODE, engineDaemon: join(ENGINE_DAEMON_DIR, engineDaemonEntry(scratch.config)) };
    }, { model: true, session: false });
    if (made.s === null || made.daemon === null || made.terminals === null || (!dry && made.asker === null)) return;
    const scratch: BoardScratch = made.s;
    const d: Daemon = made.daemon;
    const t: Terminals = made.terminals;
    const sid = made.sid;
    const asker = made.asker as Held; // null in a dry run, whose steps that use it are skipped
    const rows = () => rowsOf(scratch, sid);
    // the session's process once its terminal has closed: its presence record under the scratch configuration, else a
    // process whose environment names that configuration and whose arguments name the session; undefined: the scan failed
    const wokenPid = (): number | null | undefined => {
      const byPresence = presences(scratch).find((p) => p.sid === sid)?.pid;
      if (byPresence !== undefined) return byPresence;
      const all = processOps.scan();
      if (all === null) return undefined;
      return all.find((p) => p.line.includes(` CLAUDE_CONFIG_DIR=${scratch.config} `) && p.line.split(' CLAUDE_CONFIG_DIR=')[0]!.includes(sid))?.pid ?? null;
    };

    const curlEnv = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: scratch.home };
    const curl = (args: string[], full = false) => {
      if (args.includes('POST')) refuseOnceHalted('a request by curl'); // an act, or a pairing: none once the run is stopping
      return new Promise<string>((done) => execFile('curl', ['-q', '-s', ...(full ? [] : ['-i']), '--max-time', '40', ...args], { env: curlEnv, timeout: 60_000 }, (_, out) => done(full ? out : (out.split('\r\n')[0] ?? ''))));
    };
    const P = ['--resolve', `sheet.localhost:${config.port}:127.0.0.1`];
    const O = ['-H', `Origin: ${origin}`];
    // the door's environment, as the barrier recorded it at its latest call: what a session the door wakes inherits
    const doorEnvOk = (when: string) => {
      const { problems } = doorEnvVerdict(scratch, config.modelEnv);
      if (problems.length > 0) throw new SetupFault(`the door’s environment ${when} is not the run’s: ${problems.join('; ')}`);
      return { ok: true };
    };

    // ---- 1. D: the board's registration beside the sheet's (B.k) ------------------------------------------------
    await step(1, 'daemon', async () => {
      await d.start(daemonEnv(scratch));
      const status = await d.status();
      const tasks = await until('the board’s registration', 30_000, () => {
        const got = registrations(scratch, 'tasks/surfaces');
        return got.length === 1 ? got : null;
      });
      expect(tasks[0], 'the board’s address, reach local').toMatchObject({ url: board, reach: 'local' });
      expect(registrations(scratch, 'sheet/surfaces'), 'the sheet’s own registration beside it').toHaveLength(1);
      // sminos's own reader takes it for any session that asks (no session runs yet; a dry run's never does)
      const reader = await sminosJson<{ board: { url: string } | null }>(scratch, ['task', 'status', '--session', DRY_SESSION, '--json']);
      expect(reader.board, 'the command’s own reader took the registration').toEqual({ url: board });
      put('1-registrations.json', JSON.stringify({ tasks: tasks[0], sheet: registrations(scratch, 'sheet/surfaces')[0] }, null, 2));
      // a first door call, a read with a credential of its own, and the environment it ran with: the run's, before any
      // step relies on the door, in a dry run as in a live one
      const code = (await d.cli('sheet', 'pair')).out.split('\n')[0]!;
      const { credential } = JSON.parse(await curl([...P, '-X', 'POST', ...O, '-H', 'Content-Type: application/json', '-d', JSON.stringify({ code }), `${origin}/api/pair`], true)) as { credential: string };
      expect(await curl([...P, '-H', `Authorization: Bearer ${credential}`, `${origin}/api/tasks`]), 'the door read').toMatch(/^HTTP\/1\.1 200/);
      const doorEnv = doorEnvOk('at the first door call');
      return { sheetPage: status?.sheetPage, pid: d.pid, board: tasks[0], reader: reader.board, doorEnv };
    });

    // ---- 2. three tasks assigned in one Bash call; the terminal's line names the board (A1; B.k) ----------------
    const ids = { console: '', rotate: '', invoice: '' };
    const listed = async () => Object.fromEntries((await openTasks(scratch)).map((task) => [task.id, task])) as Record<string, StoreTask>;
    await step(2, 'assigned', async () => {
      const before = bashCallsFrom(rows(), 0).length;
      const assign = [`task assign-human --class blocking --title "${TITLES.console}" --body-file console.md`, `task assign-human --class needed --due ${dueIn(30)} --title "${TITLES.rotate}"`, `task assign-human --class blocking --title "${TITLES.invoice}"`].join(' && ');
      await t.say(pane, ONE_CALL(assign, 'the three ids it printed'));
      const call = await until('the three assignments', TURN_MS, () => bashCallsFrom(rows(), 0).slice(before).find((c) => c.command.includes('assign-human') && c.result !== null), () => t.pane(pane));
      const tasks = await until('three open tasks', 30_000, async () => {
        const open = await openTasks(scratch);
        return open.length === 3 ? open : null;
      });
      for (const [k, title] of Object.entries(TITLES) as [keyof typeof ids, string][]) ids[k] = tasks.find((task) => task.title === title)!.id;
      for (const id of Object.values(ids)) expect(call.result, `${id} printed`).toContain(id);
      await idle(scratch, sid);
      const line = taskLine(3, 2, board);
      await until('the terminal’s line with the board', 60_000, () => t.pane(pane).includes(line), () => t.pane(pane));
      const status = await sminosJson<{ board: { url: string } | null }>(scratch, ['task', 'status', '--session', sid, '--json']);
      expect(status.board, 'the command’s own reader took the registration').toEqual({ url: board });
      keepPane('2-assigned');
      return { ids, result: call.result, line, status };
    }, { model: true });

    // ---- 3. the board, unpaired then paired; its rows as the command prints them; a card's links (B.a, B.e) -------
    // the person's Chromium, launched only now that the scratch it lives in stands (its HOME, temporary directory and profile)
    const person = (made.browser = await launchBrowser(scratch));
    const page = (shown = await person.newPage());
    const said: string[] = [];
    // a sealed frame's own console is the block's (B7's steps), which logs what it was refused by design
    page.on('console', (message) => void (message.location().url.startsWith('http://sealed-frame.localhost:') || message.text().startsWith(REPORT) || said.push(message.text())));
    await step(3, 'board', async () => {
      await page.goto(board);
      await expect(page.getByRole('heading', { name: PAIRING.heading })).toBeVisible({ timeout: 20_000 });
      await picture(page, '3a-pairing');
      const paired = await d.cli('sheet', 'pair');
      expect(paired.code, paired.err).toBe(0);
      await page.getByLabel(PAIRING.type).fill(paired.out.split('\n')[0]!);
      await page.getByRole('button', { name: PAIRING.pair, exact: true }).click();
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      expect(new URL(page.url()).pathname, 'the board, at the same address').toBe('/tasks');
      if (dry) {
        // no session assigned anything: the board read through the door, and empty
        await expect(page.locator('[data-task-list-note="empty"]')).toContainText(BOARD_WORDS.empty(false), { timeout: 15_000 });
        await expect(page.locator('[data-task-row]')).toHaveCount(0);
        const list = await boardSminos(scratch, ['task', 'list']);
        expect(list.status, list.stderr).toBe(0);
        put('3-list.txt', list.stdout);
        await picture(page, '3b-board-empty');
        return { rows: 0, list: list.stdout };
      }
      await expect(page.locator('[data-task-group="blocking"] [data-task-row]')).toHaveCount(2, { timeout: 15_000 });
      await expect(page.locator('[data-task-group="needed"] [data-task-row]')).toHaveCount(1);
      const order = await page.locator('[data-task-row]').evaluateAll((all) => all.map((e) => e.getAttribute('data-task-row')));
      const blocking = [ids.console, ids.invoice].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
      expect(order, 'the blocking ones first, then the needed one').toEqual([...blocking, ids.rotate]);
      const tasks = await listed();
      for (const id of Object.values(ids)) {
        const task = tasks[id]!;
        await expect(row(page, id)).toContainText(task.title);
        await expect(row(page, id).locator('[data-task-who]')).toHaveText([task.project_name, whoOf(task), BOARD_WORDS.states.running].filter(Boolean).join(' · '));
      }
      await expect(row(page, ids.rotate).locator('[data-task-due]')).toHaveText(/^due /);
      const text = (await boardSminos(scratch, ['task', 'list'])).stdout;
      put('3-list.txt', text);
      for (const title of Object.values(TITLES)) expect(text, `the command lists ${title}`).toContain(title);
      await row(page, ids.console).click();
      const body = card(page, ids.console).locator('[data-task-markdown]');
      await expect(body.getByRole('link', { name: 'the console' })).toHaveAttribute('href', 'https://console.harbour-office.example/login');
      await expect(body.locator('[data-link-host]')).toHaveText('(console.harbour-office.example)');
      await expect(body.locator('[data-link-refused]', { hasText: 'the office' })).not.toHaveAttribute('href');
      await picture(page, '3b-board');
      return { order, rows: await page.locator('[data-task-who]').allInnerTexts() };
    });

    // ---- 4. revised by the agent: drawn within two seconds; Updated until a press inside its card (B.b, P13) -----
    await step(4, 'updated', async () => {
      const stamp = storeStamp(scratch);
      await t.say(pane, ONE_CALL(`task revise ${ids.rotate} --title "${REVISED}"`, 'the word done'));
      await soon('the store replaced by the revise', TURN_MS, () => storeStamp(scratch) !== stamp);
      const drawn = boundFrom(Date.now(), 2_000); // the command's return, as the store shows it, within this wait's 50 ms
      await expect(row(page, ids.rotate)).toContainText(REVISED, { timeout: drawn.left() });
      await expect(row(page, ids.rotate)).toContainText(BOARD_WORDS.updated, { timeout: drawn.left() });
      const drawnMs = drawn.elapsed();
      expect(drawnMs, 'the new title and Updated drawn within two seconds of the command’s return').toBeLessThanOrEqual(2_000);
      await picture(page, '4a-updated');
      await idle(scratch, sid);
      await page.goto(`${board}/${ids.rotate}`);
      await expect(card(page, ids.rotate)).toContainText(REVISED, { timeout: 20_000 });
      await expect(card(page, ids.rotate)).toContainText(BOARD_WORDS.updated);
      await page.waitForTimeout(10_000);
      expect((await listed())[ids.rotate]!.updated, 'an address wrote nothing: still Updated').toBe(true);
      await card(page, ids.rotate).click({ position: { x: 8, y: 8 } }); // a press inside the card, on its edge
      await until('the press inside the card seen', 15_000, async () => (await listed())[ids.rotate]!.updated === false);
      await picture(page, '4b-seen');
      return { drawnMs, list: (await boardSminos(scratch, ['task', 'list'])).stdout };
    }, { model: true });

    // ---- 5. the strangers, while the daemon is known to answer (B.d) --------------------------------------------
    let A: string[] = [];
    await step(5, 'strangers', async () => {
      const code = (await d.cli('sheet', 'pair')).out.split('\n')[0]!;
      const { credential } = JSON.parse(await curl([...P, '-X', 'POST', ...O, '-H', 'Content-Type: application/json', '-d', JSON.stringify({ code }), `${origin}/api/pair`], true)) as { credential: string };
      A = ['-H', `Authorization: Bearer ${credential}`];
      const lines: Record<string, string> = {};
      lines.answers = await curl([...P, ...A, `${origin}/api/tasks`]);
      expect(lines.answers, 'the daemon answers: what follows is refusal').toMatch(/^HTTP\/1\.1 200/);
      const bytes = storeBytes(scratch);
      lines.readNoCredential = await curl([...P, `${origin}/api/tasks`]);
      lines.hostAddress = await curl([...A, '-H', `Host: 127.0.0.1:${config.port}`, `http://127.0.0.1:${config.port}/api/tasks`]);
      lines.readForeignOrigin = await curl([...P, ...A, '-H', 'Origin: http://localhost:5173', `${origin}/api/tasks`]);
      lines.actNoOrigin = await curl([...P, ...A, '-X', 'POST', '--data-binary', '{}', `${origin}/api/tasks/act`]);
      expect(lines).toMatchObject({ readNoCredential: 'HTTP/1.1 401 Unauthorized', hostAddress: 'HTTP/1.1 421 Misdirected Request', readForeignOrigin: 'HTTP/1.1 403 Forbidden', actNoOrigin: 'HTTP/1.1 403 Forbidden' });
      // a dry run's store holds no task: the lines name t1 at revision 1, refused all the same before any command runs
      const target = dry ? 't1' : ids.console;
      const revision = dry ? 1 : (await taskOf(scratch, ids.console)).revision;
      const two = `{"v":1,"key":"${randomUUID()}","act":"done","task":"${target}","revision":${revision}.0,"text":"${TYPED.refused}","wake":null}`;
      const shownLine = `{"v":1,"key":"${randomUUID()}","act":"shown","task":"${target}","session":"${sid}","keys":[]}`;
      const answers: Record<string, unknown> = {};
      for (const [what, body] of [['revisionWritten2.0', two], ['shown', shownLine]] as const) {
        answers[what] = JSON.parse(await curl([...P, ...A, ...O, '-X', 'POST', '-H', 'Content-Type: text/plain', '--data-binary', `${body}\n`, `${origin}/api/tasks/act`], true));
        expect(answers[what], `${what}: refused, no command run`).toMatchObject({ ok: false, why: 'refused' });
      }
      if (!dry) expect((await taskOf(scratch, ids.console)).state, 'the task still open').toBe('open');
      const stranger = (made.stranger = await secondOrigin());
      const at = await person.newPage();
      const { wire, sent } = await observe(at, origin);
      await at.goto(stranger.pageFor(stranger.sameName, origin, undefined, undefined, { tries: true }));
      await expect(at.locator('body[data-done="1"]')).toBeAttached({ timeout: 30_000 });
      const of = (method: string, path: string) => () => wire.filter((e) => e.method === method && e.path === path).map((e) => e.status);
      await expect.poll(of('GET', '/api/tasks'), { timeout: 15_000 }).toEqual([401]);
      await expect.poll(of('GET', '/api/tasks/closed')).toEqual([401]);
      await expect.poll(of('GET', `/api/tasks/t1`)).toEqual([401]);
      await expect.poll(of('OPTIONS', '/api/tasks')).toEqual([405]);
      await expect.poll(of('POST', '/api/tasks/act')).toEqual([403]);
      expect(sent().filter((e) => e.path === '/api/tasks' && e.method === 'GET'), 'both reads were tried').toHaveLength(2);
      await picture(at, '5-strangers');
      await at.close();
      await stranger.close();
      made.stranger = null;
      expect(storeBytes(scratch), 'the store as it was').toBe(bytes);
      return { lines, answers, wire };
    });

    // ---- 6. a comment sent twice under one key, both held at the barrier: applied once (B.i) --------------------
    await step(6, 'once', async () => {
      rmSync(scratch.barrier);
      const held = heldPids(scratch).length;
      // the comment's notice, the second form with the comment's words (B6), read on each row's decoded text
      const notices = () => rows().filter((r) => r.type !== 'assistant' && holdsNotice(textsOf(r), { kind: 'comment', task: ids.console, words: TYPED.comment, ...ASKER })).length;
      const heard = notices();
      await row(page, ids.console).click();
      await field(page, ids.console).fill(TYPED.comment);
      const request = page.waitForRequest(isAct, WAIT);
      const response = page.waitForResponse((r) => isAct(r.request()), WAIT);
      await act(press(page, ids.console, BOARD_WORDS.comment));
      const sentBytes = (await request).postData()!;
      const again = join(scratch.root, 'again.txt');
      writeFileSync(again, sentBytes);
      const second = curl([...P, ...A, ...O, '-X', 'POST', '-H', 'Content-Type: text/plain', '--data-binary', `@${again}`, `${origin}/api/tasks/act`], true);
      await soon('both acts held at the barrier', 15_000, () => heldPids(scratch).length === held + 2);
      await picture(page, '6a-held');
      writeFileSync(scratch.barrier, '');
      const first = (await (await response).json()) as { ok: boolean; verdicts?: { verdict: string; key: string }[] };
      const repeated = JSON.parse(await second) as typeof first;
      expect(first, 'the page’s act applied').toMatchObject({ ok: true, verdicts: [{ verdict: 'applied' }] });
      expect(repeated, 'the same bytes again: the same verdict').toEqual(first);
      const comments = ((await taskOf(scratch, ids.console)).outcomes ?? []).filter((o) => o.kind === 'comment' && o.text === TYPED.comment);
      expect(comments, 'one comment').toHaveLength(1);
      // the asker runs, so it hears of the comment at once: one turn, waited out before the next step speaks
      await until('the running asker told of the comment', TURN_MS, () => notices() > heard, () => t.pane(pane));
      await idle(scratch, sid);
      await picture(page, '6b-applied');
      return { line: sentBytes, verdicts: first.verdicts, show: (await boardSminos(scratch, ['task', 'show', ids.console])).stdout };
    }, { model: true });

    // ---- 7. a stale Done, nothing raced: held while the agent's revise runs behind the run's signal (B.f) --------
    await step(7, 'stale', async () => {
      rmSync(scratch.barrier);
      for (const f of [scratch.signal, `${scratch.signal}.waiting`]) rmSync(f, { force: true });
      const held = heldPids(scratch).length;
      const revision = (await taskOf(scratch, ids.rotate)).revision;
      await t.say(pane, ONE_CALL(`./after-signal ${scratch.signal} task revise ${ids.rotate} --body-file rotate.md`, 'the word done'));
      await until('the agent’s command waiting on the signal', TURN_MS, () => existsSync(`${scratch.signal}.waiting`), () => t.pane(pane));
      await row(page, ids.rotate).click();
      await field(page, ids.rotate).fill(TYPED.stale);
      const request = page.waitForRequest(isAct, WAIT);
      const response = page.waitForResponse((r) => isAct(r.request()), WAIT);
      await act(press(page, ids.rotate, BOARD_WORDS.done));
      const line = JSON.parse((await request).postData()!.trim()) as { act: string; revision: number };
      expect(line, 'the line names the revision the card shows').toMatchObject({ act: 'done', revision });
      await soon('the Done held at the barrier', 10_000, () => heldPids(scratch).length === held + 1);
      writeFileSync(scratch.signal, '');
      await until('the next revision in the store', 20_000, async () => (await taskOf(scratch, ids.rotate)).revision === revision + 1);
      writeFileSync(scratch.barrier, '');
      const answer = (await (await response).json()) as { ok: boolean; verdicts?: { verdict: string }[] };
      expect(answer).toMatchObject({ ok: true, verdicts: [{ verdict: 'stale' }] });
      await expect(card(page, ids.rotate).locator('[data-task-stale]')).toHaveText(BOARD_WORDS.stale.done, { timeout: 15_000 });
      await expect(card(page, ids.rotate)).toContainText(ROTATED, { timeout: 15_000 });
      await expect(field(page, ids.rotate)).toHaveValue(TYPED.stale);
      expect((await taskOf(scratch, ids.rotate)).state, 'still open').toBe('open');
      await idle(scratch, sid);
      await picture(page, '7-stale');
      keepPane('7-stale');
      return { line, answer };
    }, { model: true });

    // ---- 8. the terminal closed: stopped within five seconds, the store not written; a wake declined (B.g, B.h) ---
    let who = '';
    let declined = ''; // the decline's outcome, as its verdict names it
    await step(8, 'stopped', async () => {
      await row(page, ids.console).click();
      who = whoOf((await listed())[ids.console]!); // read before the window: the five seconds hold no command's start
      const bytes = storeBytes(scratch);
      t.close(pane);
      await soon('the terminal’s engine exited', 30_000, () => exited(processOps, asker));
      const window = boundFrom(Date.now(), 5_000); // the process's exit, as the run saw it within this wait's 50 ms
      await expect(row(page, ids.console).locator('[data-task-who]')).toHaveText(new RegExp(` · ${BOARD_WORDS.states.stopped}$`), { timeout: window.left() });
      await expect(card(page, ids.console).getByRole('checkbox', { name: BOARD_WORDS.wake(who) })).toBeChecked({ timeout: window.left() });
      await expect(card(page, ids.console).locator('[data-task-sentence]')).toHaveText(BOARD_WORDS.stoppedWoken(who), { timeout: window.left() });
      const stoppedMs = window.elapsed();
      expect(stoppedMs, 'the row, the box and its sentence read stopped within five seconds of the process’s exit').toBeLessThanOrEqual(5_000);
      expect(storeBytes(scratch), 'the store as it was before the terminal closed').toBe(bytes);
      await picture(page, '8a-stopped');
      await row(page, ids.invoice).click();
      const box = card(page, ids.invoice).getByRole('checkbox', { name: BOARD_WORDS.wake(who) });
      await expect(box).toBeChecked();
      await box.click();
      await expect(box).not.toBeChecked();
      await field(page, ids.invoice).fill(TYPED.decline);
      const request = page.waitForRequest(isAct, WAIT);
      const response = page.waitForResponse((r) => isAct(r.request()), WAIT);
      await act(press(page, ids.invoice, BOARD_WORDS.decline));
      expect(JSON.parse((await request).postData()!.trim()), 'the line carries the box as it stood').toMatchObject({ act: 'decline', task: ids.invoice, wake: false });
      const answer = (await (await response).json()) as { verdicts?: { verdict: string; told?: string; outcome?: string }[] };
      expect(answer.verdicts?.[0], 'applied, told at its next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      declined = answer.verdicts![0]!.outcome!;
      const waiting = (await sminosJson<{ waiting: { task: string; wake: boolean | null; send: unknown }[] }>(scratch, ['task', 'waiting', '--json'])).waiting.filter((w) => w.task === ids.invoice);
      expect(waiting, 'stored as declined, with no wake').toMatchObject([{ wake: false, send: null }]);
      await picture(page, '8b-declined');
      await page.waitForTimeout(15_000);
      const holder = wokenPid();
      expect(holder, 'the account’s processes scanned').not.toBeUndefined();
      expect(holder, 'no process holds the session').toBeNull();
      return { stoppedMs, who, answer, waiting };
    }, { session: true });

    // ---- 9. D restarted inside a session's variable; Done wakes the asker in the background, inside the scratch (B.c, B.j)
    await step(9, 'woken', async () => {
      await row(page, ids.console).click();
      await expect(card(page, ids.console)).toBeVisible();
      const reads = await holdReads(page);
      await d.stop(); // the old connection ends here, and reads nothing more
      rmSync(scratch.doorEnv, { force: true }); // the restarted daemon's own door calls record it again
      const heldBefore = reads.held();
      await d.start(daemonEnv(scratch, { CLAUDE_CODE_SESSION_ID: STAND_IN }));
      await expect.poll(() => reads.held(), { timeout: 60_000, message: 'the first read on the new connection, held' }).toBeGreaterThan(heldBefore);
      await expect(card(page, ids.console).locator('[data-task-not-current]'), 'no act until the card is read on the new connection').toBeVisible({ timeout: 10_000 });
      for (const name of [BOARD_WORDS.decline, BOARD_WORDS.comment, BOARD_WORDS.done]) await expect(press(page, ids.console, name)).toBeDisabled();
      await reads.release();
      const box = card(page, ids.console).getByRole('checkbox', { name: BOARD_WORDS.wake(who) });
      await expect(box).toBeChecked({ timeout: 30_000 });
      // before the wake, fail closed: the environment the restarted daemon's door ran its reads with, which the session
      // the Done wakes inherits, is the run's
      await until('the restarted daemon’s door call', 30_000, () => existsSync(scratch.doorEnv));
      const doorEnv = doorEnvOk('before the wake');
      // and the scratch configuration's engine daemon, when one already runs, or its entry has a control socket: the
      // wake's session takes its route from it, so an owner not proven the scratch's daemon stops the step
      const engineBefore = daemonVerdict(scratch, config.modelEnv);
      const socket = existsSync(join(ENGINE_DAEMON_DIR, engineDaemonEntry(scratch.config), 'control.sock'));
      const unproven = preWakeDaemonProblems({ socket, verdict: engineBefore });
      if (unproven.length > 0) throw new SetupFault(`the scratch’s engine daemon before the wake: ${unproven.join('; ')}`);
      log('9-door-env', { doorEnv, engineDaemon: { running: engineBefore.running, socket, ok: true } });
      const baseline = await chatSince(scratch, started);
      expect(baseline.filter((e) => isNoticeTo(e, sid)), 'the baseline: step 6’s comment’s notice, and none for step 8’s decline').toHaveLength(1);
      const rowsBefore = rows().length;
      // from here on a failure keeps the woken session's rows, as kinds and text starts, redacted: what step 9 read
      try {
        // the session the door wakes is the run's to end: the teardown takes it (made.woken, else found by the session's id)
        await field(page, ids.console).fill(TYPED.done);
        const request = page.waitForRequest(isAct, WAIT);
        const response = page.waitForResponse((r) => isAct(r.request()), WAIT);
        await act(press(page, ids.console, BOARD_WORDS.done));
        const line = JSON.parse((await request).postData()!.trim()) as Record<string, unknown>;
        expect(line, 'the box untouched: a wake').toMatchObject({ act: 'done', task: ids.console, text: TYPED.done, wake: true });
        const answer = (await (await response).json()) as { verdicts?: { verdict: string; told?: string; outcome?: string }[] };
        expect(answer.verdicts?.[0], 'applied by the door, inside a session’s variable (B.j)').toMatchObject({ verdict: 'applied', told: 'wake' });
        const doneKey = answer.verdicts![0]!.outcome!;
        // K69 under a reader of the set's version 10 or more, the woken notice's time after K13's words (B10); K13 alone before
        const wokenLine = new RegExp(`^${BOARD_WORDS.woken(who).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( at \\S.*)?$`);
        await expect(card(page, ids.console).locator('[data-task-closing="done"] [data-task-sent]')).toHaveText(wokenLine, { timeout: 15_000 });
        await picture(page, '9a-done');
        // the setup's check on the woken process, before anything of A4 counts
        const pid = await until('the woken session’s process', 120_000, () => wokenPid() ?? null).catch(() => null);
        if (pid === null) throw new SetupFault('the Done’s wake started no process of the session inside the scratch within two minutes');
        const taken = takeWoken(processOps, pid, scratch.marks); // ended by the teardown whatever its evidence: it carries the scratch
        if (taken.state === 'held') made.woken = taken.held;
        // the session's process shows its spare worker's start-up environment (the session's own arrives over the engine
        // daemon's socket), so it is held to the scratch's homes alone; the route is the daemon's, judged on the daemon
        const problems = taken.state === 'foreign' ? [taken.why] : wokenSessionProblems(processOps.line(pid), scratch);
        if (processOps.line(pid)?.includes(` CLAUDE_CODE_SESSION_ID=${STAND_IN}`)) problems.push('it carries the daemon’s stand-in session id');
        const engine = daemonVerdict(scratch, config.modelEnv);
        if (!engine.running && engine.problems.length === 0) problems.push('no engine daemon of the scratch configuration runs');
        problems.push(...engine.problems.map((problem) => `its engine daemon: ${problem}`));
        if (problems.length > 0) throw new SetupFault(`the woken session did not run inside the scratch: ${problems.join('; ')}`);
        const job = await until('the engine daemon’s log naming the session’s job', 30_000, () => daemonLogNames(daemonLogOf(scratch, config.modelEnv) ?? '', sid)).catch(() => false);
        if (!job) throw new SetupFault(`the scratch’s daemon.log names no bg job of ${sid.slice(0, 8)}`);
        await until('the woken session’s transcript under the scratch configuration', 60_000, () => rows().length > rowsBefore);
        // its bridge, a function hook: the background session loaded the installed plugin with function hooks on
        const bridge = await until('the woken session’s bridge', 90_000, () => ping(scratch, sid)).catch(() => null);
        if (bridge === null) throw new SetupFault('the woken session’s bridge never answered: it did not load the installed plugin with function hooks on');
        // A4's effects, each seen
        const member = (await membersOf(scratch)).find((m) => m.session === sid);
        expect(member?.engine?.kind, 'sminos lists the session running in the background').toBe('bg');
        // the notice of the set's version 6 (B6): the second form, the Done's note its words
        const notice = { kind: 'done', task: ids.console, words: TYPED.done, ...ASKER } as const;
        const first = await until('the woken session’s first message', TURN_MS, () => firstMessageFrom(rows(), rowsBefore));
        expect(holdsNotice([first.text], notice), `its first message is the notice: ${first.text.slice(0, 300)}`).toBe(true);
        // the start context: a SessionStart hook's output, recorded after the transcript as the session resumes, on some
        // paths after the notice's row, so waited for; one the engine kept in a file is a failure with that reason
        const context = await until('the woken session’s start context naming the act', TURN_MS, () => {
          const got = hookContextFrom(rows(), rowsBefore);
          const saved = got.find((c) => c.saved);
          if (saved !== undefined) throw new Error(`the start context was kept in a file, not in the transcript: ${saved.text.slice(0, 300)}`);
          const text = got.map((c) => c.text).join('\n');
          return text.includes(`marked ${ids.console} done`) ? text : null;
        });
        expect(context, 'and step 8’s decline').toContain(`declined ${ids.invoice}`);
        for (const title of [...Object.values(TITLES), REVISED]) expect(context, 'with no title').not.toContain(title);
        await idle(scratch, sid);
        // the log as the Done left it, read before the prompt below adds the run's own message to it
        const after = await chatSince(scratch, started);
        const fresh = newEvents(baseline, after);
        writers.events(after); // each writer read, aliased in what is written from here
        expect(doneNoticeProblems(fresh, { notice, session: sid }).map(writers.text), 'exactly one new event: the Done’s notice, to the asker').toEqual([]);
        // the note in the task is read below with the outcome (`task show --json`, which writes nothing); no model turn is
        // asked for it, since the notice already carried the note to the session, checked above
        const pinned = pinnedModelProblems(rows().slice(rowsBefore), config.model);
        if (pinned.length > 0) throw new SetupFault(`the woken session’s calls: ${pinned.join('; ')}`);
        // both outcomes by the keys their verdicts named: the Done sent as a notice that woke the asker, both shown to it
        const outcomes = await until('the Done shown to the session', 60_000, async () => {
          const done = ((await taskOf(scratch, ids.console)).outcomes ?? []).find((o) => o.key === doneKey);
          return done?.shown ? done : null;
        });
        expect(outcomeProblems(outcomes, { key: doneKey, kind: 'done', text: TYPED.done, session: sid, woke: true }), 'the Done’s outcome').toEqual([]);
        const decline = ((await taskOf(scratch, ids.invoice)).outcomes ?? []).find((o) => o.key === declined);
        expect(outcomeProblems(decline, { key: declined, kind: 'declined', text: TYPED.decline, session: sid, woke: false }), 'step 8’s decline, shown at the start').toEqual([]);
        const everything = logFileEvents(scratch);
        expect(everything.length, 'the log’s files read').toBeGreaterThanOrEqual(after.length);
        // the note is the notice's words (B6) and in no other event of the log, of any kind: an event that is the board's
        // notice of this Done, read by the pin's pattern, is the one place it may be (in the log's file and its host copy)
        const theNotice = (e: LogEvent) => e.kind === 'human' && e.notice === 'tasks' && typeof e.text === 'string' && isNotice(e.text, notice);
        expect(writers.events(everything.filter((e) => !theNotice(e) && textsOf(e).some((text) => text.includes(TYPED.done)))), 'the note in no event of the log but the notice').toEqual([]);
        // the human's own act inside a session: refused (exit 3). From B8's M4 a session's `done` closes the task (R49), so the
        // act held refused is the decline, which stays the human's alone
        const byHand = await boardSminos(scratch, ['task', 'decline', ids.rotate, '--reason', 'by hand'], { CLAUDE_CODE_SESSION_ID: STAND_IN });
        expect(byHand.status, 'a decline inside a session refuses (exit 3)').toBe(3);
        put('9-transcript-tail.txt', rows().slice(rowsBefore).map((r) => JSON.stringify({ type: r.type, content: r.message?.content ?? r.attachment?.content }).slice(0, 2_000)).join('\n'));
        if (made.woken !== null) {
          const ended = await end(processOps, made.woken);
          if (ended === 'exited') made.woken = null;
          else throw new Error(`the woken session ${pid} did not exit when ended`);
        }
        return { line, answer, woken: { pid, engine: member?.engine, proven: 'the session carries the scratch configuration and sminos home; its engine daemon the scratch’s homes, the run’s model variables, function hooks and the engine first on PATH; the daemon’s log names its job; its calls are on the pinned model' }, notice: first.text.slice(0, 600), fresh: fresh as LogEvent[], byHand: byHand.status };
      } catch (error) {
        await bounded('the woken session’s rows', 15_000, Promise.resolve().then(() => put('9-woken-rows.jsonl', `${rowsDiagnostic(rows(), rowsBefore, CREDENTIAL_KEYS.map((key) => config.modelEnv[key] ?? ''))}\n`))).catch(() => undefined);
        throw error;
      }
    }, { model: true });

    // ---- 10. last, since it ends the daemon: stopped, started, killed (B.k) ------------------------------------
    await step(10, 'stop-and-kill', async () => {
      const status = async () => (await sminosJson<{ board: { url: string } | null }>(scratch, ['task', 'status', '--session', sid, '--json'])).board;
      await d.stop();
      await until('both registrations removed', 10_000, () => registrations(scratch, 'tasks/surfaces').length === 0 && registrations(scratch, 'sheet/surfaces').length === 0);
      expect(await status(), 'no board after a stop').toBeNull();
      await d.start(daemonEnv(scratch));
      await until('both registrations back', 30_000, () => registrations(scratch, 'tasks/surfaces').length === 1 && registrations(scratch, 'sheet/surfaces').length === 1);
      expect(await status(), 'the address again').toEqual({ url: board });
      await d.kill();
      expect(registrations(scratch, 'tasks/surfaces'), 'the file stands after a death').toHaveLength(1);
      expect(await status(), 'not alive at once: its pid is gone').toBeNull();
      put('10-after-kill.json', JSON.stringify({ registration: registrations(scratch, 'tasks/surfaces')[0], board: await status() }, null, 2));
      return { registration: registrations(scratch, 'tasks/surfaces')[0] };
    });

    // ---- 11. the board's pictures at 1280 px and 480 px, for the composite's writer, each once its rows are drawn ----
    await step(11, 'pictures', async () => {
      await d.start(daemonEnv(scratch));
      await page.setViewportSize({ width: 1280, height: 860 });
      if (dry) {
        // the empty board's, open and closed, at both widths: the pictures' plumbing, which the live run's rows fill
        await page.goto(board);
        await expect(page.locator('[data-task-list-note="empty"]')).toContainText(BOARD_WORDS.empty(false), { timeout: 30_000 });
        await picture(page, '11a-1280-empty');
        await page.getByRole('tab', { name: BOARD_WORDS.closed }).click();
        await expect(page.locator('[data-task-list-note="no-closed"]')).toContainText(BOARD_WORDS.noClosed, { timeout: 15_000 });
        await picture(page, '11b-1280-closed-empty');
        await page.setViewportSize({ width: 480, height: 900 });
        await page.goto(board);
        await expect(page.locator('[data-task-list-note="empty"]')).toContainText(BOARD_WORDS.empty(false), { timeout: 30_000 });
        await picture(page, '11c-480-empty');
        const doorEnv = doorEnvOk('at the last door call'); // the dry run's word on what a wake would inherit
        await d.stop();
        return { doorEnv };
      }
      await page.goto(`${board}/${ids.rotate}`);
      await expect(card(page, ids.rotate)).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-task-row]')).toHaveCount(1, { timeout: 15_000 });
      await expect(row(page, ids.rotate)).toContainText(REVISED);
      await picture(page, '11a-1280-list-and-card');
      await page.getByRole('tab', { name: BOARD_WORDS.closed }).click();
      await expect(page.getByText(BOARD_WORDS.keptList)).toBeVisible({ timeout: 15_000 });
      await expect(page.locator('[data-task-row]')).toHaveCount(2, { timeout: 15_000 });
      for (const id of [ids.console, ids.invoice]) await expect(row(page, id)).toBeVisible();
      await picture(page, '11b-1280-closed');
      await page.setViewportSize({ width: 480, height: 900 });
      await page.goto(board);
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('[data-task-row]')).toHaveCount(1, { timeout: 15_000 });
      await picture(page, '11c-480-list');
      await row(page, ids.rotate).click();
      await expect(card(page, ids.rotate)).toBeVisible({ timeout: 15_000 });
      await expect(card(page, ids.rotate)).toContainText(ROTATED);
      await picture(page, '11d-480-task');
      const doorEnv = doorEnvOk('at the last door call');
      await d.stop();
      return { doorEnv };
    });

    // ---- 12 to 19: the Task Board's B6 (docs/doperpowers/plans/2026-12-01-task-board-b6-times-reopen-sort.md, M6's
    // Concrete Steps, the page's 1 to 8), the dry run's alone: the times, the toolbar and the kept view, and Reopen on
    // the built page against the installed plugin's door, with no model. S is a session the rig made a member of the
    // scratch project by the plugin's own start hooks, its engine stood in for and gone (hookMember), so a human's act on
    // its tasks waits for its next start; every agent's act is run from the rig's shell as S. What a reopen did not make
    // is read by outcome key, what was sent for each outcome (`task show --json`, which writes nothing) and the `tasks`
    // notices of the project's log by writer and seq; a text `task show`, which writes a `seen`, is read only after that.
    const as6 = { CLAUDE_CODE_SESSION_ID: B6_ASKER };
    const b6 = { blocking: '', tagged: '', optional: '', second: '' };
    let b6Since = '';
    let b6Done = '';
    // what a step could not prove because S is no member (step 12): named in each such step's evidence, never passed over
    let b6NoMember: string | null = null;
    // the one task of a project of its own (needed, tagged, made last), which only the project filter hides, and the
    // projects apart; where they are not (step 12), the project filter is named unproved
    let b6Elsewhere = '';
    let b6Project = '';
    let b6NoProject: string | null = null;
    /** The Open tab's tasks once every B6 task is open: S's four and the other project's one. */
    const openB6 = () => [...Object.values(b6), b6Elsewhere].sort();
    // the two seconds of B6's steps, each timed from a press or a command's return and judged through the load-aware
    // budget (latencyVerdict) on the machine as it was when B6's steps began; each wait runs long enough that the bound,
    // not the wait, is what fails
    const b6Load = machineLoad();
    const b6Started = Date.now();
    const MEASURED = 15_000;
    const twoSeconds = (label: string, from: number) => {
      const verdict = latencyVerdict(label, Date.now() - from, 2_000, b6Load, b6Started);
      expect(verdict.problem, label).toBeNull();
      return verdict;
    };
    const groupsOf = () => page.locator('[data-task-group]').evaluateAll((all) => all.map((group) => [group.getAttribute('data-task-group'), [...group.querySelectorAll('[data-task-row]')].map((entry) => entry.getAttribute('data-task-row')).sort()]));
    const rowIds = () => page.locator('[data-task-row]').evaluateAll((all) => all.map((entry) => entry.getAttribute('data-task-row')).sort());
    /** The rows as drawn, in their order on the page: what a sort is read by. */
    const rowOrder = () => page.locator('[data-task-row]').evaluateAll((all) => all.map((entry) => entry.getAttribute('data-task-row')));
    const control = (name: 'project' | 'class' | 'tag' | 'sort') => page.locator('[data-task-toolbar]').locator(`[data-task-view="${name}"]`);
    const chooseView = async (name: 'project' | 'class' | 'tag' | 'sort', item: string) => {
      await control(name).click();
      await page.getByRole('menuitemradio', { name: item, exact: true }).click();
      await expect(page.getByRole('menu')).toHaveCount(0);
    };
    const searchField = () => page.locator('[data-task-toolbar]').getByRole('searchbox', { name: BOARD_WORDS.searchName });
    const openTab = () => page.getByRole('tab', { name: new RegExp(`^${BOARD_WORDS.open}`) });
    const closedTab = () => page.getByRole('tab', { name: BOARD_WORDS.closed });
    const shell = async (args: string[], extra: Record<string, string> = {}, input?: string) => {
      refuseOnceHalted('a command of the rig’s shell');
      return boardSminos(scratch, args, extra, input);
    };
    /** Every task the store holds, each read whole by `task show --json`: what a reopen must leave as it was. */
    const allShown = async () => Promise.all((await sminosJson<{ tasks: { id: string }[] }>(scratch, ['task', 'list', '--all', '--json'])).tasks.map((t) => taskOf(scratch, t.id)));
    const waitingKeys = async () => (await sminosJson<{ waiting: { key: string }[] }>(scratch, ['task', 'waiting', '--json'])).waiting.map((w) => w.key);

    // ---- 12 (B6's 1): the installed reader at 6 or more; S a member; four tasks assigned from the rig's shell as S --
    await step(12, 'b6-assigned', async () => {
      await d.start(daemonEnv(scratch)); // step 11 stopped it
      b6Since = new Date(Date.now() - 1_000).toISOString();
      const { set } = await readerSetOk(scratch);
      const member = await hookMember(scratch, dirname(dirname(scratch.sminos)), B6_ASKER);
      // the second asker, a member of a project of its own: a directory beside the scratch's project, inside the scratch
      const elsewhere = join(dirname(scratch.work), 'elsewhere');
      mkdirSync(elsewhere);
      execFileSync('git', ['-c', 'init.defaultBranch=main', 'init', '-q', elsewhere], { env: gitEnv(scratch.home) });
      const second = await hookMember(scratch, dirname(dirname(scratch.sminos)), B6_ELSEWHERE, elsewhere);
      const hooked = (m: typeof member) => ({ hooks: m.hooks.map((h) => ({ command: h.command, status: h.status })), member: m.member, after: m.after });
      put('12-member.json', JSON.stringify({ S: hooked(member), elsewhere: hooked(second) }, null, 2));
      // S a stopped member before its first task is assigned, as the hooks and the stand-in's end left it; read again once
      // its tasks stand assigned, below
      expect.soft(await stoppedMemberProblem(scratch, B6_ASKER), 'S a stopped member before its first task').toBeNull();
      const assign = async (args: string[], input?: string) => {
        const r = await shell(['task', 'assign', ...args], as6, input);
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      b6.blocking = await assign(['--class', 'blocking', '--title', B6_TITLES.blocking]);
      b6.tagged = await assign(['--class', 'needed', '--title', B6_TITLES.tagged, '--tag', B6_TAG]);
      b6.optional = await assign(['--class', 'optional', '--title', B6_TITLES.optional, '--body-file', '-'], `Ask the printer for the ${B6_WORD} proof.\n`);
      b6.second = await assign(['--class', 'needed', '--title', B6_TITLES.second]);
      refuseOnceHalted('a command of the rig’s shell');
      const fromElsewhere = await boardSminos({ ...scratch, work: elsewhere }, ['task', 'assign', '--class', 'needed', '--title', B6_TITLES.elsewhere, '--tag', B6_TAG], { CLAUDE_CODE_SESSION_ID: B6_ELSEWHERE });
      expect(fromElsewhere.status, fromElsewhere.stderr).toBe(0);
      b6Elsewhere = /^(t[0-9]+) /.exec(fromElsewhere.stdout)![1]!;
      const tasks = await openTasks(scratch);
      for (const id of Object.values(b6)) expect(tasks.find((t) => t.id === id)?.target.session, `${id} asked by S`).toBe(B6_ASKER);
      // a task's project is its asker's membership's: the project filter is witnessed only where both askers have one, apart
      b6Project = tasks.find((t) => t.id === b6.blocking)?.project_name ?? '';
      const elsewhereProject = tasks.find((t) => t.id === b6Elsewhere)?.project_name ?? '';
      b6NoProject = b6Project === '' || elsewhereProject === '' || elsewhereProject === b6Project ? `the askers’ projects, “${b6Project}” and “${elsewhereProject}”, are not two names a filter tells apart` : null;
      expect.soft(b6NoProject, 'two projects a filter tells apart').toBeNull();
      // S a stopped member as its tasks stand assigned, so a human's act on them waits for its next start. Where it is
      // none, the run says so (a file of its own, the evidence, a soft failure: the run ends red) and goes on, so the
      // outcome keys and sending records are still proved; what needs a member is named unproved where it is read
      b6NoMember = await stoppedMemberProblem(scratch, B6_ASKER);
      if (b6NoMember !== null) put('12-NO-MEMBER.txt', `${b6NoMember}: the project filter and the log’s half of step 17 are unproved\n`);
      expect.soft(b6NoMember, 'S a stopped member of the scratch project').toBeNull();
      put('12-list.txt', (await shell(['task', 'list'])).stdout);
      return { set, member: member.member, after: member.after, hooks: member.hooks.map((h) => h.status), ...(b6NoMember !== null && { noMember: b6NoMember }), ...(b6NoProject !== null && { noProject: b6NoProject }), ids: { ...b6, elsewhere: b6Elsewhere }, targets: tasks.map((t) => ({ id: t.id, state: t.target.state })) };
    }, { b6Step: true });

    // ---- 13 (B6's 2): each row's creation; a revise from the shell drawn within two seconds; the card's head in full --
    await step(13, 'b6-times', async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(board);
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      await expect.poll(groupsOf, { timeout: 15_000 }).toEqual([['blocking', [b6.blocking]], ['needed', [b6.tagged, b6.second, b6Elsewhere].sort()], ['optional', [b6.optional]]]);
      for (const id of Object.values(b6)) await expect(row(page, id).locator('[data-task-age]')).toHaveText(/^created (now|\d+m)$/);
      await expect(page.locator('[data-task-changed]'), 'no task changed since it was created').toHaveCount(0);
      const revised = await shell(['task', 'revise', b6.tagged, '--title', B6_REVISED], as6);
      const returnedAt = Date.now();
      expect(revised.status, revised.stderr).toBe(0);
      await expect(row(page, b6.tagged).locator('[data-task-changed], .transcript-badge')).toHaveText(/^(updated|Updated) (now|\d+m)$/, { timeout: MEASURED });
      const drawn = twoSeconds('the revise drawn from the command’s return', returnedAt);
      // each card's head: both times, the command's own; opening the revised card writes its `seen`, which moves no time
      const revisedBefore = await taskOf(scratch, b6.tagged);
      expect(revisedBefore.updated, 'the revised task reads Updated').toBe(true);
      const heads: Record<string, string> = {};
      for (const id of [b6.tagged, b6.blocking]) {
        await row(page, id).click();
        const times = card(page, id).locator('[data-task-times]');
        const shown = await taskOf(scratch, id);
        await expect(times).toHaveText(cardTimesOf({ createdAt: shown.createdAt!, updatedAt: shown.updatedAt! }, BOARD_WORDS), { timeout: 15_000 });
        heads[id] = (await times.textContent())!;
      }
      const unchanged = await taskOf(scratch, b6.blocking);
      expect(unchanged.updatedAt, 'the unchanged task: updated when it was created').toBe(unchanged.createdAt);
      await expect.poll(async () => (await taskOf(scratch, b6.tagged)).updated, { message: 'the revised card’s `seen` landed', timeout: 15_000 }).toBe(false);
      expect((await taskOf(scratch, b6.tagged)).updatedAt, 'opening the revised card left its updatedAt as it was').toBe(revisedBefore.updatedAt);
      await picture(page, '13-times');
      return { drawn, heads, updatedAt: revisedBefore.updatedAt, rows: await page.locator('[data-task-row]').allInnerTexts() };
    }, { b6Step: true });

    // ---- 14 (B6's 3): the search finds the one word only the optional task's body holds; what it hides is said ------
    await step(14, 'b6-search', async () => {
      await searchField().fill(B6_WORD);
      await expect.poll(rowIds, { timeout: 15_000 }).toEqual([b6.optional]);
      const hidden = page.locator('[data-task-hidden]');
      await expect(hidden).toContainText(BOARD_WORDS.shownOf(1, 5));
      await expect(hidden.locator('[data-task-hidden-blocking]')).toContainText(BOARD_WORDS.blockingHidden(1));
      await picture(page, '14-search');
      const line = (await hidden.textContent())!;
      await hidden.getByRole('button', { name: BOARD_WORDS.showAll }).click();
      await expect.poll(rowIds).toEqual(openB6());
      await expect(searchField()).toHaveValue('');
      return { line };
    }, { b6Step: true });

    // ---- 15 (B6's 4): a project, a class, a tag and a sort chosen, each seen to hide or order a row; reloaded: the class
    // and the sort kept, the project, the tag and the search not (W17). Where the askers' projects are not apart (step
    // 12), the project is not chosen and is named unproved
    await step(15, 'b6-kept', async () => {
      const project = b6NoProject === null;
      if (project) {
        await chooseView('project', b6Project);
        await expect.poll(rowIds, { message: 'the project hides the other project’s task' }).toEqual(Object.values(b6).sort());
      }
      const beside = project ? [] : [b6Elsewhere]; // the newest, made last
      await chooseView('class', BOARD_WORDS.classes.needed);
      await expect.poll(rowIds).toEqual([b6.tagged, b6.second, ...beside].sort());
      await chooseView('sort', BOARD_WORDS.sorts.newest);
      await expect.poll(rowOrder, { message: 'Newest: the later created first, as drawn' }).toEqual([...beside, b6.second, b6.tagged]);
      await chooseView('tag', B6_TAG);
      await expect.poll(rowOrder, { message: 'the tag hides the untagged task' }).toEqual([...beside, b6.tagged]);
      // a search typed before the reload, so the reload is seen to drop it
      await searchField().fill(B6_WORD);
      await expect.poll(rowIds, { message: 'the search hides the one row left' }).toEqual([]);
      await page.reload();
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      await expect(control('class')).toHaveText(BOARD_WORDS.classes.needed, { timeout: 15_000 });
      await expect(control('sort')).toHaveText(BOARD_WORDS.sort(BOARD_WORDS.sorts.newest));
      await expect(control('project'), 'a project lasts for the tab’s life alone (W17)').toHaveText(BOARD_WORDS.project);
      await expect(control('tag'), 'a tag lasts for the tab’s life alone').toHaveText(BOARD_WORDS.tag);
      await expect(searchField()).toHaveValue('');
      await expect.poll(rowOrder, { message: 'the class and Newest kept, the project, the tag and the search not' }).toEqual([b6Elsewhere, b6.second, b6.tagged]);
      const kept = await page.evaluate(() => localStorage.getItem('maws.sheet.board-view'));
      put('15-kept.json', `${kept}\n`);
      expect(JSON.parse(kept ?? 'null'), 'the stored value: a version, two sorts and two classes').toEqual({ version: 1, open: { class: 'needed', sort: 'newest' }, closed: { class: null, sort: 'closed' } });
      const projects = (await openTasks(scratch)).map((t) => t.project_name ?? '').filter((name) => name !== '');
      for (const sent of [B6_TAG, B6_WORD, ...projects, ...Object.values(b6), b6Elsewhere, ...Object.values(B6_TITLES)]) expect(kept, `the stored value holds no ${sent}`).not.toContain(sent);
      await picture(page, '15-kept');
      await page.locator('[data-task-hidden]').getByRole('button', { name: BOARD_WORDS.showAll }).click();
      await chooseView('sort', BOARD_WORDS.sorts.board);
      await expect.poll(rowIds).toEqual(openB6());
      return { kept, ...(!project && { projectFilter: `unproved: ${b6NoProject}` }) };
    }, { b6Step: true });

    // ---- 16 (B6's 5): a Done from the page; a decline, a withdrawal and a done from the shell; each closed card's Reopen
    await step(16, 'b6-closed', async () => {
      await row(page, b6.blocking).click();
      await field(page, b6.blocking).fill(B6_TYPED.done);
      // the asker is stopped. A wake box drawn is cleared, so the act asks for none and is told at the next start; none is
      // drawn where its wake is held (no transcript to resume: the stand-in's case), and the line leaves the wake to the
      // task's class, a blocking one's `wake`, which stays held (doneFromCard): then nothing may start
      const box = card(page, b6.blocking).getByRole('checkbox');
      const boxDrawn = (await box.count()) > 0;
      if (boxDrawn && (await box.isChecked())) await box.click();
      const want = doneFromCard(boxDrawn);
      const request = page.waitForRequest(isAct, WAIT);
      const response = page.waitForResponse((r) => isAct(r.request()), WAIT);
      await act(press(page, b6.blocking, BOARD_WORDS.done));
      const line = JSON.parse((await request).postData()!.trim()) as { act: string; task: string; wake: boolean | null };
      expect(line, 'a Done of the blocking task, its wake as the card drew it').toMatchObject({ act: 'done', task: b6.blocking, wake: want.wake });
      const answer = (await (await response).json()) as { verdicts?: { verdict: string; told?: string; outcome?: string }[] };
      expect(answer.verdicts?.[0], `applied, told ${want.told}`).toMatchObject({ verdict: 'applied', told: want.told });
      b6Done = answer.verdicts![0]!.outcome!;
      const held = boxDrawn ? null : await nothingStarted(scratch, B6_ASKER, 5_000);
      expect(held, 'the wake held: nothing started, S stopped').toBeNull();
      const at = async (id: string) => `${id}@${(await taskOf(scratch, id)).revision}`;
      const shellActs = {
        decline: await shell(['task', 'decline', await at(b6.tagged), '--reason', B6_TYPED.decline, '--no-wake']),
        withdraw: await shell(['task', 'withdraw', b6.optional, '--reason', B6_TYPED.withdraw], as6),
        done: await shell(['task', 'done', await at(b6.second), '--no-wake']),
      };
      for (const [what, r] of Object.entries(shellActs)) expect(r.status, `${what}: ${r.stderr}`).toBe(0);
      await closedTab().click();
      await expect.poll(rowIds, { timeout: 15_000 }).toEqual(Object.values(b6).sort());
      for (const id of Object.values(b6)) {
        await row(page, id).click();
        await expect(press(page, id, BOARD_WORDS.reopen), `${id}’s closed card offers Reopen`).toBeVisible({ timeout: 15_000 });
      }
      expect(await waitingKeys(), 'the Done waits for S').toContain(b6Done);
      const done = ((await taskOf(scratch, b6.blocking)).outcomes ?? []).find((o) => o.key === b6Done);
      expect(done?.shown ?? null, 'and is shown to no one').toBeNull();
      await picture(page, '16-closed');
      return { boxDrawn, line: { act: line.act, task: line.task, wake: line.wake }, verdict: answer.verdicts![0], shell: Object.fromEntries(Object.entries(shellActs).map(([what, r]) => [what, r.stdout.trim().split('\n').at(-1)])) };
    }, { b6Step: true });

    // ---- 17 (B6's 6): Reopen on three closed cards, the first with a reason; what the reopens did not make ----------
    await step(17, 'b6-reopen', async () => {
      const before = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b6Since) };
      // the log reader's positive control: the rig's own message, said between the two reads, must be read after
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 17, ${b6.blocking} to ${b6.optional}`);
      const reopened: Record<string, unknown>[] = [];
      for (const [id, reason] of [[b6.blocking, B6_TYPED.reopen], [b6.tagged, ''], [b6.optional, '']] as const) {
        const revision = (await taskOf(scratch, id)).revision;
        const open = (await openTasks(scratch)).length;
        await closedTab().click();
        await row(page, id).click();
        if (reason !== '') await card(page, id).getByLabel(BOARD_WORDS.reopenFieldName(id), { exact: true }).fill(reason);
        const request = page.waitForRequest(isAct, WAIT);
        const response = page.waitForResponse((r) => isAct(r.request()), WAIT);
        const pressedAt = Date.now();
        await act(press(page, id, BOARD_WORDS.reopen));
        // the task itself under Open: the tab's count, then its own row there, from the press
        await expect(openTab(), `${id} under Open`).toHaveText(`${BOARD_WORDS.open}${open + 1}`, { timeout: MEASURED });
        await openTab().click();
        await expect(row(page, id), `${id}’s row under Open`).toBeVisible({ timeout: MEASURED });
        const underOpen = twoSeconds(`${id} under Open from the press`, pressedAt);
        const line = JSON.parse((await request).postData()!.trim()) as Record<string, unknown>;
        expect(line, 'the card’s task, its revision and the reason, and no wake').toEqual({ v: 1, key: expect.any(String), act: 'reopen', task: id, revision, text: reason });
        const answer = (await (await response).json()) as { reopened?: { verdict: string; revision?: number }[] };
        expect(answer.reopened?.[0], 'applied at the next revision').toMatchObject({ verdict: 'applied', revision: revision + 1 });
        await expect(press(page, id, BOARD_WORDS.done), 'the open card, once read').toBeVisible({ timeout: 15_000 });
        const events = card(page, id).locator('[data-task-event]');
        await expect(events.last()).toContainText(BOARD_WORDS.acted.reopen);
        if (reason !== '') await expect(events.last()).toContainText(reason);
        if (id === b6.optional) {
          const history = await events.evaluateAll((all) => all.map((e) => ({ kind: e.getAttribute('data-task-event'), text: e.textContent ?? '' })));
          expect(withdrawnThenReopenedProblem(history, { reason: B6_TYPED.withdraw, reopened: BOARD_WORDS.acted.reopen }), 'the withdrawal, its reason kept, then the reopen').toBeNull();
        }
        const shown = await taskOf(scratch, id);
        expect({ state: shown.state, revision: shown.revision }).toEqual({ state: 'open', revision: revision + 1 });
        reopened.push({ id, underOpen, verdict: answer.reopened?.[0] });
      }
      const after = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b6Since) };
      // compared raw, in memory; written and diagnosed with every writer id aliased
      put('17-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(logControlProblems(before.log, after.log, ownLine).map(writers.text), 'the log reader sees what is written between its reads').toEqual([]);
      expect(reopenMadeProblems(before, after).map(writers.text), 'no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      expect(await waitingKeys(), 'the Done still waits for S under its key').toContain(b6Done);
      await picture(page, '17-reopened');
      // the command's own account of the three, in text, which writes a `seen`: read after everything above
      const texts: Record<string, string> = {};
      for (const id of [b6.blocking, b6.tagged, b6.optional]) {
        texts[id] = (await shell(['task', 'show', id])).stdout;
        expect(texts[id], `sminos task show ${id}`).toMatch(/\n\s*reopened\s/);
      }
      expect(texts[b6.blocking]).toContain(B6_TYPED.reopen);
      expect(showHistoryProblem(texts[b6.optional]!, B6_TYPED.withdraw), 'the withdrawal, its reason kept, then the reopen').toBeNull();
      put('17-show.txt', Object.values(texts).join('\n'));
      // the log's half proves no notice only where one could have reached S: unproved where S is no member (step 12)
      const logHalf = b6NoMember === null ? 'calibrated: the rig’s own line read between the reads, no new tasks notice' : `unproved: ${b6NoMember}`;
      return { reopened, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) }, logHalf, notices: tasksNotices(after.log).length, outcomes: Object.values(after.sendings).reduce((n, o) => n + Object.keys(o).length, 0) };
    }, { b6Step: true });

    // ---- 18 (B6's 7): `sminos task reopen` from the rig's shell, which is no session: applied, then `open` ----------
    await step(18, 'b6-terminal', async () => {
      const revision = (await taskOf(scratch, b6.second)).revision;
      const open = (await openTasks(scratch)).length;
      const first = await shell(['task', 'reopen', b6.second, '--reason', B6_TYPED.terminal]);
      const returnedAt = Date.now();
      expect(first.status, first.stderr).toBe(0);
      expect(JSON.parse(first.stdout.trim().split('\n').at(-1)!)).toMatchObject({ act: 'reopen', verdict: 'applied', task: b6.second, revision: revision + 1, state: 'open' });
      // the task itself under Open: the tab's count, then its own row there, from the command's return
      await expect(openTab(), 'under Open').toHaveText(`${BOARD_WORDS.open}${open + 1}`, { timeout: MEASURED });
      await openTab().click();
      await expect(row(page, b6.second), 'its row under Open').toBeVisible({ timeout: MEASURED });
      const underOpen = twoSeconds(`${b6.second} under Open from the command’s return`, returnedAt);
      await row(page, b6.second).click();
      const last = card(page, b6.second).locator('[data-task-event]').last();
      await expect(last).toContainText(BOARD_WORDS.acted.reopen, { timeout: 15_000 });
      await expect(last).toContainText(B6_TYPED.terminal);
      const again = await shell(['task', 'reopen', b6.second, '--reason', B6_TYPED.terminal]);
      expect(again.status, 'the same command again: exit 3').toBe(3);
      expect(JSON.parse(again.stdout.trim().split('\n').at(-1)!)).toMatchObject({ act: 'reopen', verdict: 'open', task: b6.second });
      put('18-terminal.txt', `${first.stdout}${again.stdout}`);
      await picture(page, '18-terminal');
      return { underOpen, first: first.stdout.trim(), again: again.stdout.trim() };
    }, { b6Step: true });

    // ---- 19 (B6's 8): the page's pictures of the board the steps left, wide and narrow ------------------------------
    await step(19, 'b6-pictures', async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`${board}/${b6.optional}`);
      await expect(card(page, b6.optional).locator('[data-task-event="withdrawn"]')).toBeVisible({ timeout: 30_000 });
      await picture(page, '19a-1280-list-and-reopened-card');
      await chooseView('class', BOARD_WORDS.classes.needed);
      await control('sort').click();
      await expect(page.getByRole('menu')).toBeVisible();
      await picture(page, '19b-1280-toolbar-sort-menu');
      await page.keyboard.press('Escape');
      await page.locator('[data-task-hidden]').getByRole('button', { name: BOARD_WORDS.showAll }).click();
      await page.setViewportSize({ width: 480, height: 900 });
      await page.goto(board);
      await expect.poll(rowIds, { timeout: 30_000 }).toEqual(openB6());
      await picture(page, '19c-480-list');
      await page.goto(`${board}/${b6.blocking}`);
      await expect(card(page, b6.blocking).locator('[data-task-times]')).toBeVisible({ timeout: 30_000 });
      await picture(page, '19d-480-reopened-card');
      return { doorEnv: doorEnvOk('at the last door call') };
    }, { b6Step: true });

    // ---- 20 to 29: the Task Board's B7 (docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md, M8's Concrete
    // Steps, the page's 1 to 10), the dry run's alone: files the installed sminos copied, drawn on the built page; a block
    // run in a sealed frame that reaches the rig's server; the person attaching; the hourly sweep; and the sminos released
    // before B7 over the store the installed one wrote, all with no model. S is a session the rig made a member of the
    // scratch project by the plugin's own start hooks, its engine stood in for and gone (hookMember), as B6's is; every
    // agent's act is run from the rig's shell as S, and no act asks for a wake (a box drawn is cleared), so nothing starts.
    // The rig's https server answers `ok` to any origin under PROBE_NAME, which the person's browser maps to 127.0.0.1 and
    // whose certificate it accepts (launchBrowser); its plain http server stands beside it, so a request the frame's
    // policy refused is seen to have reached nothing. What a block could reach is its own report (REPORT, on the frame's
    // console), and a press is the mouse's at a point read before it, which alone makes a frame the active element.
    const as7 = { CLAUDE_CODE_SESSION_ID: B7_ASKER };
    const b7 = { shown: '', plain: '' };
    const b7Dir = join(scratch.root, 'b7');
    const b7Media = { console: media('console.png'), webm: media('run.webm'), mp4: media('run.mp4'), second: pinStaged('second.png') };
    const b7File = (name: string) => join(b7Dir, name);
    const b7Reports: Record<string, unknown>[] = [];
    page.on('console', (message) => void (message.text().startsWith(REPORT) && b7Reports.push(JSON.parse(message.text().slice(REPORT.length)) as Record<string, unknown>)));
    /** The next report a block makes from now on: a frame mounted again reports again. */
    const nextReport = async (what: string) => {
      const from = b7Reports.length;
      await expect.poll(() => b7Reports.length, { message: what, timeout: 30_000 }).toBeGreaterThan(from);
      return b7Reports[from] as Record<string, string | string[]>;
    };
    let probe = { https: '', http: '' };
    const b7Servers: { https?: RigServer; http?: RigServer } = {};
    const b7Body = () => card(page, b7.shown).locator('[data-task-markdown]');
    const b7Attached = (id: string) => card(page, id).getByRole('group', { name: BOARD_WORDS.attached });
    const tile = (id: string, name: string) => card(page, id).locator(`[data-attaching-file="${name}"]`);
    /** The wake box cleared where one is drawn, so the act asks for none (S is stopped: a wake would start it). */
    const noWake = async (id: string) => {
      const box = card(page, id).getByRole('checkbox');
      if ((await box.count()) > 0 && (await box.isChecked())) await box.click();
    };
    /** Files chosen through the Attach button's chooser, as the person picks them. */
    const pickFiles = async (id: string, files: { name: string; mimeType: string; buffer: Buffer }[]) => {
      const chooser = page.waitForEvent('filechooser');
      await press(page, id, BOARD_WORDS.attaching.attach).click();
      await (await chooser).setFiles(files);
    };
    /** A picture pasted into a note field, as the engine hands it one from the clipboard. */
    const pasteInto = (id: string, bytes: Buffer) =>
      field(page, id).evaluate((element, data) => {
        const pasted = new DataTransfer();
        pasted.items.add(new File([new Uint8Array(data)], 'image.png', { type: 'image/png' }));
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true }));
      }, [...bytes]);
    /**
     * A press of an act on the page: its line as sent, and the door's first verdict as the page was answered. A press
     * inside a card whose task reads Updated sends its `seen` first (B2's P13), which is not the act.
     */
    const pressAct = async (id: string, name: string) => {
      const sent = page.waitForRequest((r) => isAct(r) && !/"act":"seen"/.test(r.postData() ?? ''), WAIT);
      await act(press(page, id, name));
      const request = await sent;
      const line = JSON.parse(request.postData()!.trim()) as Record<string, unknown>;
      const answer = (await (await request.response())!.json()) as { verdicts?: { verdict: string; outcome?: string; told?: string }[] };
      return { line, verdict: answer.verdicts?.[0] };
    };
    type FileRecord = { id: string; name: string; kind: string; bytes: number };
    const recordOf = (file: { id: string; name: string; kind: string; bytes: number }): FileRecord => ({ id: file.id, name: file.name, kind: file.kind, bytes: file.bytes });
    /** A task's outcome by key, with its form and files, as `task show --json` reads it. */
    const outcomeOf = async (id: string, key: string) => ((await taskOf(scratch, id)).outcomes as ({ key: string; form?: number; files?: FileRecord[] } | undefined)[] | undefined)?.find((o) => o?.key === key);
    /** The path `sminos task show` prints for a file of the task, and whether the file there is byte for byte `bytes`. */
    const atShownPath = async (id: string, file: string, bytes: Buffer) => {
      const shown = await shell(['task', 'show', id]);
      expect(shown.status, shown.stderr).toBe(0);
      const path = shownFilePath(shown.stdout, scratch.sminosHome, file);
      expect(path, `task show prints the path of ${file}`).not.toBeNull();
      expect(readFileSync(path!).equals(bytes), `the file at ${path} is the bytes`).toBe(true);
      return path!;
    };

    // the set step 20's guard found installed (the pin's or a later one's): what the later steps' answers name
    let installedSet: number | null = null;
    // ---- 20 (B7's 1): the installed board at the pinned set or a later one, S a member; three assigns refused ---------
    await step(20, 'b7-refusals', async () => {
      const released = await releasedSetOk(scratch); // a SetupFault: the run stops here, the versions not run
      installedSet = released.set;
      put('20-versions.json', JSON.stringify(released, null, 2));
      const member = await hookMember(scratch, dirname(dirname(scratch.sminos)), B7_ASKER);
      expect.soft(await stoppedMemberProblem(scratch, B7_ASKER), 'S a stopped member of the scratch project').toBeNull();
      for (const dir of ['a', 'b']) mkdirSync(join(b7Dir, dir), { recursive: true });
      writeFileSync(b7File('console.png'), b7Media.console.data);
      writeFileSync(b7File('a/console.png'), b7Media.console.data);
      writeFileSync(b7File('b/console.png'), b7Media.console.data);
      writeFileSync(b7File('run.webm'), b7Media.webm.data);
      writeFileSync(b7File('second.png'), b7Media.second.data);
      writeFileSync(b7File('notes.txt'), 'the steps, as notes\n');
      writeFileSync(b7File('huge.png'), Buffer.concat([b7Media.console.data, Buffer.alloc(16 * 1024 * 1024 + 1 - b7Media.console.data.length)]));
      const tasks = async () => (await sminosJson<{ tasks: { id: string }[] }>(scratch, ['task', 'list', '--all', '--json'])).tasks.map((t) => t.id).sort();
      const before = { tasks: await tasks(), files: filesHeld(scratch) };
      const refused: Record<string, string> = {};
      for (const [what, attach] of [['a text file', ['notes.txt']], ['a PNG a byte past 16 MiB', ['huge.png']], ['two files of one name', ['a/console.png', 'b/console.png']]] as const) {
        const r = await shell(['task', 'assign', '--class', 'needed', '--title', 'Refused', ...attach.flatMap((name) => ['--attach', b7File(name)])], as7);
        expect(r.status, `${what}: exit 2 (${r.stderr.trim()})`).toBe(2);
        refused[what] = r.stderr.trim().split('\n').at(-1)!;
      }
      expect(await tasks(), 'no task made').toEqual(before.tasks);
      expect(filesHeld(scratch), 'no file copied').toEqual(before.files);
      put('20-refused.json', JSON.stringify(refused, null, 2));
      return { ...released, member: member.member, refused };
    }, { b7Step: true });

    // ---- 21 (B7's 2): as S, a needed task with the PNG and the WebM and a body that places one, runs a block and colours a
    // word; a second needed task with the same PNG and no body, open to the run's end ---------------------------------
    await step(21, 'b7-assigned', async () => {
      const https = await httpsServer(PROBE_NAME);
      made.probes.push(https);
      const http = await httpServer();
      made.probes.push(http);
      probe = { https: `https://${PROBE_NAME}:${https.port}`, http: `http://${PROBE_NAME}:${http.port}` };
      b7Servers.https = https;
      b7Servers.http = http;
      const text = [
        '1. Open the console and sign in.',
        '',
        '   ![the console](console.png)',
        '',
        '2. Press Rotate.',
        '',
        reportingBlock({ links: [`${probe.https}/opened`], tries: { page: origin, https: probe.https, http: probe.http } }),
        '',
        'The old key stays <span style="color: #c00">active</span> for a week.',
      ].join('\n');
      const assign = async (args: string[], input?: string) => {
        const r = await shell(['task', 'assign', ...args], as7, input);
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      b7.shown = await assign(['--class', 'needed', '--title', B7_TITLES.shown, '--body-file', '-', '--attach', b7File('console.png'), '--attach', b7File('run.webm')], `${text}\n`);
      b7.plain = await assign(['--class', 'needed', '--title', B7_TITLES.plain, '--attach', b7File('console.png')]);
      const shown = (await taskOf(scratch, b7.shown)) as StoreTask & { files?: FileRecord[] };
      expect(shown.files, 'the shown task’s files').toEqual([recordOf(b7Media.console), recordOf(b7Media.webm)]);
      expect(((await taskOf(scratch, b7.plain)) as StoreTask & { files?: FileRecord[] }).files).toEqual([recordOf(b7Media.console)]);
      for (const file of [b7Media.console, b7Media.webm]) expect(readFileSync(join(scratch.sminosHome, 'tasks', 'files', `${file.id}.${file.extension}`)).equals(file.data), `${file.name}’s copy is its bytes`).toBe(true);
      put('21-show.txt', (await shell(['task', 'show', b7.shown])).stdout);
      return { ids: b7, files: shown.files };
    }, { b7Step: true });

    // ---- 22 (B7's 3): the picture between the two steps, the video under Attached; full size; the video plays -------
    await step(22, 'b7-drawn', async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`${board}/${b7.shown}`);
      const placed = b7Body().locator('li').first().locator('[data-attached-as="placed"] img');
      await expect(placed).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await expect(placed).toHaveAttribute('alt', 'the console');
      await expect(b7Body().locator('li').nth(1).locator('[data-attached-file]'), 'nothing placed in the second step').toHaveCount(0);
      await expect(b7Attached(b7.shown).locator('[data-attached-file]')).toHaveCount(1);
      await expect(b7Attached(b7.shown).locator(`[data-attached-file="${b7Media.webm.id}"]`)).toContainText('run.webm');
      const opener = b7Body().locator('li').first().getByRole('button', { name: 'the console' });
      await opener.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toContainText('console.png');
      await expect(dialog.locator('img')).toHaveAttribute('src', /^blob:/);
      await picture(page, '22a-full-size');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await b7Attached(b7.shown).getByRole('button', { name: BOARD_WORDS.files.play('run.webm') }).click();
      const video = b7Attached(b7.shown).locator('video');
      await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { message: 'the video’s time moves', timeout: 15_000 }).toBeGreaterThan(0);
      await picture(page, '22b-video-playing');
      return { placed: 'the console', attached: ['run.webm'] };
    }, { b7Step: true });

    // ---- 23 (B7's 4): the frame under the list, in the board's colours, as tall as its content; what it reached; its
    // link opened as a new tab with no opener; the coloured word ------------------------------------------------------
    await step(23, 'b7-frame', async () => {
      const reported = nextReport('the block’s report');
      await page.reload();
      const frame = b7Body().locator('iframe');
      await expect(frame).toHaveCount(1, { timeout: 30_000 });
      await expect(frame).toHaveAttribute('src', new RegExp(`^http://sealed-frame\\.localhost:${config.port}/[A-Za-z0-9_-]{43}$`));
      const report = await reported;
      expect(report.origin, 'an opaque origin').toBe('null');
      for (const name of ['parentDocument', 'topLocationRead', 'localStorage', 'cookie']) expect(report[name], name).toMatch(/^refused: SecurityError/);
      expect(report.windowOpen).toBe('gave null');
      expect(report.https, 'the rig’s server over https, by its mapped name').toBe('answered 200 ok');
      expect(report.http, 'the same over plain http, refused').toMatch(/^failed: /);
      expect(report.pageTasks, 'the page’s /api/tasks').toMatch(/^failed: /);
      expect(report.violations).toEqual(expect.arrayContaining([expect.stringMatching(new RegExp(`^connect-src http://${PROBE_NAME.replaceAll('.', '\\.')}`))]));
      expect(b7Servers.http!.paths, 'nothing reached the plain server').toEqual([]);
      // under the list, as wide as the body, as tall as its content, in the board's colours
      const listBottom = await b7Body().locator('ol').first().evaluate((element) => element.getBoundingClientRect().bottom);
      expect(await frame.evaluate((element) => element.getBoundingClientRect().top)).toBeGreaterThanOrEqual(listBottom);
      await expect.poll(async () => (await frame.evaluate((element) => Math.round(element.getBoundingClientRect().height))) === (await frame.contentFrame().locator('body').evaluate(() => Math.ceil(document.documentElement.getBoundingClientRect().height))), { timeout: 10_000 }).toBe(true);
      const fg = await page.evaluate(() => {
        const probeSpan = document.createElement('span');
        document.body.append(probeSpan);
        probeSpan.style.color = 'var(--fg)';
        const color = getComputedStyle(probeSpan).color;
        probeSpan.remove();
        return color;
      });
      expect(await frame.contentFrame().locator('body').evaluate((element) => getComputedStyle(element).color), 'the frame’s text in the board’s --fg').toBe(fg);
      // the board's own document holds no element and no script of the block's
      expect(await page.locator('#block, #report, #link-0').count()).toBe(0);
      expect(await page.evaluate(() => [...document.scripts].filter((script) => script.textContent?.includes('sealed-block-report')).length)).toBe(0);
      // the coloured word
      const word = b7Body().locator('p span[style]');
      await expect(word).toHaveText('active');
      expect(await word.evaluate((element) => getComputedStyle(element).color)).toBe('rgb(204, 0, 0)');
      await picture(page, '23a-frame');
      // the block's link pressed: a new tab at its address with no opener; the page's address and the frame's as they were
      const pageUrl = page.url();
      const frameUrl = await frame.getAttribute('src');
      await frame.scrollIntoViewIfNeeded();
      const box = (await frame.boundingBox())!;
      const opening = person.waitForEvent('page', { timeout: 15_000 });
      await page.mouse.click(box.x + linkPoint(0).x, box.y + linkPoint(0).y);
      const tab = await opening;
      await tab.waitForLoadState();
      expect(tab.url()).toBe(`${probe.https}/opened`);
      expect(await tab.evaluate(() => ({ opener: window.opener as unknown, referrer: document.referrer }))).toEqual({ opener: null, referrer: '' });
      await tab.close();
      expect(page.url()).toBe(pageUrl);
      await expect(frame).toHaveAttribute('src', frameUrl!);
      expect([...new Set(b7Servers.https!.paths)].filter((path) => path !== '/favicon.ico').sort(), 'what reached the https server: the block’s fetch at each load, and the opened tab').toEqual(['/ok', '/opened']);
      put('23-report.json', JSON.stringify(report, null, 2));
      return { report, opened: `${probe.https}/opened` };
    }, { b7Step: true });

    // ---- 24 (B7's 5): as S, a comment with the picture attached: on the card within two seconds -----------------------
    await step(24, 'b7-comment', async () => {
      const r = await shell(['task', 'comment', b7.shown, 'after step 2', '--attach', b7File('console.png')], as7);
      const returnedAt = Date.now();
      expect(r.status, r.stderr).toBe(0);
      const comment = card(page, b7.shown).locator('[data-task-event="agent"]', { hasText: 'after step 2' });
      await expect(comment.locator(`[data-attached-file="${b7Media.console.id}"] img`)).toHaveAttribute('src', /^blob:/, { timeout: MEASURED });
      const drawn = twoSeconds('the comment and its picture drawn from the command’s return', returnedAt);
      await comment.scrollIntoViewIfNeeded();
      await picture(page, '24-comment');
      return { drawn, said: r.stdout.trim() };
    }, { b7Step: true });

    // ---- 25 (B7's 6): a screenshot pasted, Comment with no words: applied; its outcome holds it, form 3; the file at the
    // path `task show` prints is byte for byte the screenshot --------------------------------------------------------
    await step(25, 'b7-pasted', async () => {
      const screenshot = await page.screenshot();
      const id = createHash('sha256').update(screenshot).digest('hex');
      // the card touched after S's comment: its seen sent and landed before the act (P13)
      await field(page, b7.shown).click();
      await expect.poll(async () => (await taskOf(scratch, b7.shown)).updated, { message: 'the card’s seen landed', timeout: 15_000 }).toBe(false);
      await pasteInto(b7.shown, screenshot);
      await expect(tile(b7.shown, 'pasted-1.png')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 30_000 });
      await noWake(b7.shown);
      const { line, verdict } = await pressAct(b7.shown, BOARD_WORDS.comment);
      expect(line, 'a comment with no words naming the screenshot').toMatchObject({ act: 'comment', task: b7.shown, text: '', files: [{ id, name: 'pasted-1.png' }] });
      expect(verdict?.verdict).toBe('applied');
      const outcome = await outcomeOf(b7.shown, verdict!.outcome!);
      expect(outcome, 'the comment’s outcome: one file, the third form').toMatchObject({ form: 3, files: [{ id, name: 'pasted-1.png', kind: 'image/png', bytes: screenshot.length }] });
      const path = await atShownPath(b7.shown, id, screenshot);
      expect(await nothingStarted(scratch, B7_ASKER, 5_000), 'no wake: nothing started').toBeNull();
      await picture(page, '25-pasted');
      return { verdict, outcome: verdict!.outcome, file: { id, bytes: screenshot.length }, path: basename(path) };
    }, { b7Step: true });

    // ---- 26 (B7's 7): a text file picked: its tile says why; nothing staged, tasks/files/ as it was ----------------------
    await step(26, 'b7-refused', async () => {
      const before = filesHeld(scratch);
      const staged: string[] = [];
      const onRequest = (request: Request) => void (new URL(request.url()).pathname === '/api/tasks/files' && request.method() === 'POST' && staged.push(request.url()));
      page.on('request', onRequest);
      try {
        await pickFiles(b7.shown, [{ name: 'notes.txt', mimeType: 'text/plain', buffer: readFileSync(b7File('notes.txt')) }]);
        await expect(tile(b7.shown, 'notes.txt')).toHaveAttribute('data-attaching-state', 'refused', { timeout: 15_000 });
        await expect(tile(b7.shown, 'notes.txt')).toContainText(BOARD_WORDS.attaching.kind);
        await picture(page, '26-refused');
        await sleep(1_000); // a staging the page would have begun at the choice
      } finally {
        page.off('request', onRequest);
      }
      expect(staged, 'no staging sent').toEqual([]);
      expect(filesHeld(scratch), 'tasks/files/ as it was').toEqual(before);
      await card(page, b7.shown).getByRole('button', { name: BOARD_WORDS.attaching.removeName('notes.txt') }).click();
      await expect(tile(b7.shown, 'notes.txt')).toHaveCount(0);
      return { files: before.length };
    }, { b7Step: true });

    // ---- 27 (B7's 8): the MP4 picked and Done with no note: applied; the outcome holds the video, form 3; its bytes ------
    await step(27, 'b7-done', async () => {
      await pickFiles(b7.shown, [{ name: 'run.mp4', mimeType: 'video/mp4', buffer: b7Media.mp4.data }]);
      await expect(tile(b7.shown, 'run.mp4')).toHaveAttribute('data-attaching-state', 'attached', { timeout: 30_000 });
      await expect(field(page, b7.shown)).toHaveValue('');
      await noWake(b7.shown);
      const { line, verdict } = await pressAct(b7.shown, BOARD_WORDS.done);
      expect(line).toMatchObject({ act: 'done', task: b7.shown, text: '', files: [{ id: b7Media.mp4.id, name: 'run.mp4' }] });
      expect(verdict?.verdict).toBe('applied');
      expect(await outcomeOf(b7.shown, verdict!.outcome!), 'the done’s outcome: the video, the third form').toMatchObject({ form: 3, files: [recordOf(b7Media.mp4)] });
      await atShownPath(b7.shown, b7Media.mp4.id, b7Media.mp4.data);
      expect(await nothingStarted(scratch, B7_ASKER, 5_000), 'no wake: nothing started').toBeNull();
      await expect(card(page, b7.shown).locator(`[data-task-closing="done"] [data-attached-file="${b7Media.mp4.id}"]`)).toBeVisible({ timeout: 15_000 });
      await picture(page, '27-done');
      return { verdict, outcome: verdict!.outcome };
    }, { b7Step: true });

    // ---- 28 (B7's 9): a PNG staged that no task names and the copy the tasks name, both two days old; the hourly duty
    // once, as the daemon runs it: the first gone, the second kept ------------------------------------------------------
    await step(28, 'b7-sweep', async () => {
      if (installedSet === null) throw new SetupFault('step 28 needs the set step 20 found installed');
      const r = await shell(['task', 'stage', b7File('second.png')]);
      expect(r.status, r.stderr).toBe(0);
      expect(JSON.parse(r.stdout.trim().split('\n').at(-1)!)).toMatchObject({ v: 1, set: installedSet, file: { id: b7Media.second.id, kind: 'image/png', bytes: b7Media.second.bytes } });
      const unnamed = join(scratch.sminosHome, 'tasks', 'files', `${b7Media.second.id}.png`);
      const named = join(scratch.sminosHome, 'tasks', 'files', `${b7Media.console.id}.png`);
      expect(existsSync(unnamed), 'the staged copy').toBe(true);
      const twoDaysAgo = new Date(Date.now() - 2 * 86_400_000);
      for (const copy of [unnamed, named]) utimesSync(copy, twoDaysAgo, twoDaysAgo);
      const problems = hourlyDuty(scratch);
      expect(existsSync(unnamed), 'the copy no task names, a day old: removed').toBe(false);
      expect(existsSync(named), 'the copy the tasks name: kept').toBe(true);
      put('28-files.txt', `${filesHeld(scratch).join('\n')}\n`);
      return { problems, held: filesHeld(scratch).length };
    }, { b7Step: true });

    // ---- 29 (B7's 10): the sminos released before B7 over this store: set 6; both tasks listed; the open one draws no
    // file and offers no Attach, a paste attaching nothing; the closed one's image as before and its frame as in 23 ---
    await step(29, 'b7-older', async () => {
      const older = olderSminos({ clone: scratch.clone, into: join(scratch.root, 'older'), home: scratch.home });
      const read = await boardSminos({ ...scratch, sminos: older }, ['task', 'list', '--json']);
      expect(read.status, read.stderr).toBe(0);
      expect((JSON.parse(read.stdout) as { set?: unknown }).set, 'the older reader’s set').toBe(OLDER_SMINOS.set);
      await d.stop();
      await d.start(daemonEnv(scratch, { SMINOS_REAL: older }));
      try {
        await page.goto(`${board}/${b7.plain}`);
        await expect(row(page, b7.plain), 'the open task listed').toBeVisible({ timeout: 30_000 });
        await expect(field(page, b7.plain)).toBeVisible({ timeout: 15_000 });
        await sleep(1_000); // a file the card would draw
        await expect(card(page, b7.plain).locator('[data-attached-file]'), 'no file drawn').toHaveCount(0);
        await expect(press(page, b7.plain, BOARD_WORDS.attaching.attach), 'no Attach').toHaveCount(0);
        await pasteInto(b7.plain, b7Media.second.data);
        await sleep(1_000);
        await expect(card(page, b7.plain).locator('[data-attaching-file]'), 'a paste attaches nothing').toHaveCount(0);
        await picture(page, '29a-older-open');
        const reported = nextReport('the block’s report over the older sminos');
        await page.getByRole('tab', { name: BOARD_WORDS.closed }).click();
        await row(page, b7.shown).click();
        await expect(row(page, b7.shown), 'the closed task listed').toBeVisible({ timeout: 15_000 });
        const first = b7Body().locator('li').first();
        await expect(first.locator('[data-link-refused]'), 'the image as before this child').toHaveText('the console', { timeout: 15_000 });
        await expect(card(page, b7.shown).locator('[data-attached-file]')).toHaveCount(0);
        await expect(b7Body().locator('iframe')).toHaveCount(1, { timeout: 15_000 });
        const report = await reported;
        expect(report.https, 'the frame as in step 23').toBe('answered 200 ok');
        expect(report.http).toMatch(/^failed: /);
        await picture(page, '29b-older-closed');
        return { set: OLDER_SMINOS.set, version: OLDER_SMINOS.version, commit: OLDER_SMINOS.commit, report: { https: report.https, http: report.http } };
      } finally {
        // the installed command again, whatever the step found
        await d.stop();
        await d.start(daemonEnv(scratch));
      }
    }, { b7Step: true });

    // ---- 30 to 37: the Task Board's B8 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M3's Concrete Steps,
    // the page's 1 to 8), the dry run's alone: Defer and Move to Open on the built page against the installed plugin's
    // door, with no model. S and S2 are sessions the rig made members of the scratch project by the plugin's own start
    // hooks (hookMember); S's stand-in is kept running until step 33, so the door reads S as running and tells it `now`
    // (the composite's A15), and is stopped by the teardown whatever the run did. Every agent's act is run from the rig's
    // shell. The board holds the open tasks the steps before left, so each count is read as theirs (B8's base) and B8's
    // own on top; what an act did not make is read as B6's steps read it. The daemon stays under the second zone from
    // step 35 on, so no deferral of a day that has come stands again.
    const as8 = { CLAUDE_CODE_SESSION_ID: B8_ASKER };
    const b8 = { first: '', needed: '', second: '' };
    let b8Since = '';
    let b8Base = { open: 0, blocking: 0 };
    let b8Live: StandIn | null = null;
    const plugin = dirname(dirname(scratch.sminos));
    const laterTab = () => page.getByRole('tab', { name: new RegExp(`^${BOARD_WORDS.later}`) });
    const boardTabs = () => page.locator('[data-task-list] [role="tab"]');
    /** The board's counts as drawn: the Open tab's and the title's over B8's base, and the Later tab's. */
    const b8Counts = async (want: { open: number; blocking: number; later: number }, timeout = MEASURED) => {
      await expect(openTab(), 'the Open tab’s count').toHaveText(`${BOARD_WORDS.open}${b8Base.open + want.open}`, { timeout });
      await expect(laterTab(), 'the Later tab’s count').toHaveText(`${BOARD_WORDS.later}${want.later}`, { timeout });
      await expect(page, 'the title’s count of open blocking tasks').toHaveTitle(pageTitleOf(b8Base.blocking + want.blocking), { timeout });
    };
    /** A choice of a card's Defer menu pressed, its own wake box left as it opens: the line sent, and the door's verdict on it. */
    const deferFrom = async (id: string, item: 'tomorrow' | 'next-week' | 'no-date') => {
      await press(page, id, BOARD_WORDS.defer).click(); // opens the menu: no act
      const menu = page.locator(`[data-task-defer-menu="${id}"]`);
      await expect(menu).toBeVisible({ timeout: 15_000 });
      const wakeRow = menu.locator('[data-task-defer-wake]');
      const wakeDrawn = (await wakeRow.count()) > 0;
      if (wakeDrawn) await expect(wakeRow, 'the menu’s own wake box, clear at its opening').toHaveAttribute('data-state', 'unchecked');
      const sent = page.waitForRequest((r) => isAct(r) && /"act":"defer"/.test(r.postData() ?? ''), WAIT);
      const pressedAt = Date.now();
      await act(menu.locator(`[data-task-defer="${item}"]`));
      const request = await sent;
      const line = JSON.parse(request.postData()!.trim()) as { act: string; task: string; revision: number; text: string; until: string | null; wake: boolean | null };
      const answer = (await (await request.response())!.json()) as { deferred?: { act: string; verdict: string; told?: string; outcome?: string; revision?: number }[] };
      return { line, verdict: answer.deferred?.[0], pressedAt, wakeDrawn };
    };
    /** A deferral's outcome, once what was sent for it has settled (`sent` true: a sending made; false: none, at once). */
    const deferOutcomeOf = async (id: string, key: string, sent: boolean) =>
      until(`${key}’s sending settled`, 30_000, async () => {
        const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key) as DeferOutcome | undefined;
        return o !== undefined && (!sent || o.send?.state === 'sent') ? o : null;
      }).catch(async () => ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key) as DeferOutcome | undefined);
    /** The plugin's start hooks run for S as at its next start (its stand-in started for them and ended after): what they printed. */
    const startLineOf = async (sid: string) => {
      const started = await hookMember(scratch, plugin, sid);
      return started.hooks.map((h) => h.stdout).join('\n');
    };
    const b8Forbidden = [...Object.values(B8_TITLES), B8_TYPED.deferred, B8_TYPED.done];
    // B8's two seconds, judged as B6's are on the machine as it was when B8's steps began
    const b8Load = machineLoad();
    const b8Started = Date.now();
    const twoSeconds8 = (label: string, from: number) => {
      const verdict = latencyVerdict(label, Date.now() - from, 2_000, b8Load, b8Started);
      expect(verdict.problem, label).toBeNull();
      return verdict;
    };

    // ---- 30 (B8's 1): the installed reader at 8 or more; S (its stand-in running) and S2 members; three tasks assigned --
    await step(30, 'b8-assigned', async () => {
      b8Since = new Date(Date.now() - 1_000).toISOString();
      const { set } = await readerSetOk(scratch, SET_B8); // a SetupFault: the run stops here
      const standing = await openTasks(scratch);
      expect(standing.filter((t) => t.deferred).map((t) => t.id), 'no deferral before B8’s steps').toEqual([]);
      b8Base = { open: standing.length, blocking: standing.filter((t) => t.class === 'blocking').length };
      const member = await hookMember(scratch, plugin, B8_ASKER, scratch.work, { keep: true });
      made.standIns.push(member.standIn!);
      b8Live = member.standIn;
      const second = await hookMember(scratch, plugin, B8_SECOND);
      const hooked = (m: typeof member) => ({ hooks: m.hooks.map((h) => ({ command: h.command, status: h.status })), member: m.member, after: m.after });
      put('30-member.json', JSON.stringify({ S: hooked(member), S2: hooked(second) }, null, 2));
      expect.soft(await stoppedMemberProblem(scratch, B8_SECOND), 'S2 a stopped member').toBeNull();
      const assign = async (args: string[], asker: string) => {
        const r = await shell(['task', 'assign', ...args], { CLAUDE_CODE_SESSION_ID: asker });
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      b8.first = await assign(['--class', 'blocking', '--title', B8_TITLES.first], B8_ASKER);
      b8.needed = await assign(['--class', 'needed', '--title', B8_TITLES.needed], B8_ASKER);
      b8.second = await assign(['--class', 'blocking', '--title', B8_TITLES.second], B8_SECOND);
      const tasks = await openTasks(scratch);
      const target = (id: string) => tasks.find((t) => t.id === id)?.target;
      // A15's first half: the door reads S, its stand-in running, as running, so an act on its tasks tells it now
      for (const id of [b8.first, b8.needed]) expect(target(id), `${id} asked by S, running`).toMatchObject({ session: B8_ASKER, state: 'running' });
      expect(target(b8.second), `${b8.second} asked by S2, stopped`).toMatchObject({ session: B8_SECOND, state: 'stopped' });
      put('30-list.txt', (await shell(['task', 'list'])).stdout);
      return { set, base: b8Base, ids: b8, member: member.member, second: { member: second.member, after: second.after }, targets: tasks.filter((t) => Object.values(b8).includes(t.id)).map((t) => ({ id: t.id, class: t.class, state: t.target.state })) };
    }, { b8Step: true });

    // ---- 31 (B8's 2): the three under Open, the tabs reading Open, Later, Closed; the title counts two more -----------
    await step(31, 'b8-open', async () => {
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(board);
      await expect(boardTabs(), 'three tabs').toHaveText([new RegExp(`^${BOARD_WORDS.open}\\d+$`), new RegExp(`^${BOARD_WORDS.later}\\d+$`), BOARD_WORDS.closed], { timeout: 30_000 });
      await openTab().click();
      for (const id of Object.values(b8)) await expect(row(page, id), `${id} under Open`).toBeVisible({ timeout: 15_000 });
      await b8Counts({ open: 3, blocking: 2, later: 0 });
      await picture(page, '31-open');
      return { tabs: await boardTabs().allInnerTexts(), title: await page.title() };
    }, { b8Step: true });

    // ---- 32 (B8's 3): Defer's Tomorrow on the first blocking task, a note typed: under Later; told now; one notice -----
    let b8Tomorrow = '';
    await step(32, 'b8-tomorrow', async () => {
      const before = await chatSince(scratch, b8Since);
      await row(page, b8.first).click();
      await field(page, b8.first).fill(B8_TYPED.deferred);
      const { line, verdict, pressedAt, wakeDrawn } = await deferFrom(b8.first, 'tomorrow');
      expect(line, 'one defer of the card’s task at its revision, the note, a day').toMatchObject({ act: 'defer', task: b8.first, revision: 1, text: B8_TYPED.deferred, until: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) });
      b8Tomorrow = line.until!;
      // A15: applied and told now, the door reading S running while its stand-in runs
      expect(verdict, 'applied, told now').toMatchObject({ act: 'defer', verdict: 'applied', told: 'now' });
      // within the two seconds: gone from Open, the list kept on Open, and under Later its row with its day
      await b8Counts({ open: 2, blocking: 1, later: 1 });
      await expect(openTab(), 'the list stays on Open').toHaveAttribute('aria-selected', 'true');
      await expect(row(page, b8.first), 'gone from Open').toHaveCount(0);
      await laterTab().click();
      await expect(row(page, b8.first).locator('[data-task-until]'), 'its day on the row').toHaveText(untilRowOf(b8Tomorrow, Date.now(), BOARD_WORDS.untilRow), { timeout: MEASURED });
      const underLater = twoSeconds8('the task under Later with its day, from the press', pressedAt);
      await row(page, b8.first).click();
      await expect(card(page, b8.first).locator('[data-task-deferred]'), 'the card says so, its day').toHaveAttribute('data-task-deferred', b8Tomorrow, { timeout: 15_000 });
      const shown = await taskOf(scratch, b8.first);
      expect({ state: shown.state, revision: shown.revision, until: shown.deferred?.until }, 'open at revision 1, deferred to that day').toEqual({ state: 'open', revision: 1, until: b8Tomorrow });
      const outcome = await deferOutcomeOf(b8.first, verdict!.outcome!, true);
      expect(deferOutcomeProblems(outcome, { key: verdict!.outcome!, until: b8Tomorrow, text: B8_TYPED.deferred, session: B8_ASKER, sent: 'live' }), 'form 4, sent for the live alone').toEqual([]);
      const fresh = await until('the deferral’s notice in the project’s log', 30_000, async () => {
        const got = tasksNotices(newEvents(before, await chatSince(scratch, b8Since)));
        return got.length > 0 ? got : null;
      }).catch(async () => tasksNotices(newEvents(before, await chatSince(scratch, b8Since))));
      expect(doneNoticeProblems(fresh, { notice: { kind: 'deferred', task: b8.first, words: B8_TYPED.deferred, clause: 'asker', agent: null, until: b8Tomorrow }, session: B8_ASKER }).map(writers.text), 'one new tasks notice: the deferral, its day and its note, to S').toEqual([]);
      await picture(page, '32-later');
      return { line: { act: line.act, task: line.task, revision: line.revision, until: line.until, wake: line.wake }, wakeDrawn, verdict, underLater, notices: fresh.length };
    }, { b8Step: true });

    // ---- 33 (B8's 4): S's stand-in stopped; "No date" on the needed task: nothing sent, nothing due, no notice; S's
    // start line names both deferrals ----------------------------------------------------------------------------------
    await step(33, 'b8-no-date', async () => {
      await b8Live?.stop();
      await until('S a stopped member', 15_000, async () => (await stoppedMemberProblem(scratch, B8_ASKER)) === null);
      const before = await chatSince(scratch, b8Since);
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 33, ${b8.needed}`);
      await openTab().click();
      await row(page, b8.needed).click();
      await expect(card(page, b8.needed)).toBeVisible({ timeout: 15_000 });
      const { line, verdict, pressedAt, wakeDrawn } = await deferFrom(b8.needed, 'no-date');
      expect(line, 'a defer with no day and no note').toMatchObject({ act: 'defer', task: b8.needed, revision: 1, text: '', until: null });
      expect(verdict, 'applied, told at the next start').toMatchObject({ act: 'defer', verdict: 'applied', told: 'next-start' });
      // within the two seconds: under Later, its row saying no date
      await b8Counts({ open: 1, blocking: 1, later: 2 });
      await laterTab().click();
      await expect(row(page, b8.needed).locator('[data-task-until]'), 'no date on its row').toHaveText(BOARD_WORDS.noDateRow, { timeout: MEASURED });
      const underLater = twoSeconds8('the needed task under Later with no date, from the press', pressedAt);
      expect(deferOutcomeProblems(await deferOutcomeOf(b8.needed, verdict!.outcome!, false), { key: verdict!.outcome!, until: null, text: '', session: B8_ASKER, sent: 'none' }), 'nothing sent, nothing due').toEqual([]);
      expect(await nothingStarted(scratch, B8_ASKER, 5_000), 'nothing started for S').toBeNull();
      const after = await chatSince(scratch, b8Since);
      expect(logControlProblems(before, after, ownLine).map(writers.text), 'the log reader sees what is written between its reads').toEqual([]);
      expect(writers.events(tasksNotices(newEvents(before, after))), 'no notice added').toEqual([]);
      await picture(page, '33-later-two');
      const startLine = await startLineOf(B8_ASKER);
      put('33-start-line.txt', startLine);
      expect(startNamesProblems(startLine, [`deferred ${b8.first}`, `deferred ${b8.needed}`], b8Forbidden), 'S’s start line names both deferrals').toEqual([]);
      return { line: { until: line.until, wake: line.wake }, wakeDrawn, verdict, underLater, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 34 (B8's 5): Move to Open on the first task: under Open and counted; nothing made but the deferral's end ------
    await step(34, 'b8-move-to-open', async () => {
      const before = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b8Since) };
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 34, ${b8.first}`);
      await laterTab().click();
      await row(page, b8.first).click();
      const sent = page.waitForRequest((r) => isAct(r) && /"act":"undefer"/.test(r.postData() ?? ''), WAIT);
      const pressedAt = Date.now();
      await act(press(page, b8.first, BOARD_WORDS.moveToOpen));
      const request = await sent;
      expect(JSON.parse(request.postData()!.trim()), 'one undefer, nothing else').toEqual({ v: 1, key: expect.any(String), act: 'undefer', task: b8.first });
      const answer = (await (await request.response())!.json()) as { deferred?: { verdict: string }[] };
      expect(answer.deferred?.[0], 'applied').toMatchObject({ act: 'undefer', verdict: 'applied' });
      // within the two seconds: under Open, its row there
      await b8Counts({ open: 2, blocking: 2, later: 1 });
      await openTab().click();
      await expect(row(page, b8.first), 'its row under Open').toBeVisible({ timeout: MEASURED });
      const underOpen = twoSeconds8('the task under Open, its row there, from the press', pressedAt);
      expect((await taskOf(scratch, b8.first)).deferred ?? null, 'no deferral stands').toBeNull();
      const after = { sendings: sendingsOf(await allShown()), log: await chatSince(scratch, b8Since) };
      put('34-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(logControlProblems(before.log, after.log, ownLine).map(writers.text), 'the log reader sees what is written between its reads').toEqual([]);
      expect(reopenMadeProblems(before, after).map(writers.text), 'no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await picture(page, '34-moved-to-open');
      return { underOpen, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 35 (B8's 6): S2's task deferred from the shell by the zone (L22): under Later while the daemon reads under the
    // first zone; under Open once it reads under the second; the store byte for byte the same -----------------------------
    await step(35, 'b8-zones', async () => {
      // the first zone's date must not turn while the step runs: a turn close ahead is waited out
      const close = msToZoneMidnight(Date.now(), ZONES.behind.hours);
      if (close < 5 * 60_000) await sleep(close + 5_000);
      const turn = zoneTurn(Date.now());
      await d.stop();
      await d.start(daemonEnv(scratch, { TZ: ZONES.behind.name }));
      const revision = (await taskOf(scratch, b8.second)).revision;
      const deferred = await shell(['task', 'defer', `${b8.second}@${revision}`, '--until', turn.until], { TZ: ZONES.behind.name });
      expect(deferred.status, deferred.stderr).toBe(0);
      expect(verdictLine(deferred.stdout), 'applied under the first zone').toMatchObject({ act: 'defer', verdict: 'applied', task: b8.second });
      await page.goto(board);
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      await b8Counts({ open: 1, blocking: 1, later: 2 }, 30_000);
      await laterTab().click();
      await expect(row(page, b8.second), 'S2’s task under Later').toBeVisible({ timeout: 15_000 });
      await picture(page, '35a-behind');
      const digest = storeDigest(scratch);
      await d.stop();
      await d.start(daemonEnv(scratch, { TZ: ZONES.ahead.name }));
      await page.goto(board);
      await expect(page.locator('[data-task-list]')).toBeVisible({ timeout: 30_000 });
      await b8Counts({ open: 2, blocking: 2, later: 1 }, 30_000);
      await openTab().click();
      await expect(row(page, b8.second), 'S2’s task under Open, its day come').toBeVisible({ timeout: 15_000 });
      expect(storeDigest(scratch), 'the store’s file as it was').toBe(digest);
      await picture(page, '35b-ahead');
      put('35-zones.json', JSON.stringify({ zones: ZONES, turn, digest, verdict: verdictLine(deferred.stdout) }, null, 2));
      return { turn, digest };
    }, { b8Step: true });

    // ---- 36 (B8's 7): the needed task, under Later, marked done from its card with a note: closed as from Open --------
    await step(36, 'b8-done', async () => {
      await laterTab().click();
      await row(page, b8.needed).click();
      await field(page, b8.needed).fill(B8_TYPED.done);
      const box = card(page, b8.needed).getByRole('checkbox');
      const boxDrawn = (await box.count()) > 0;
      if (boxDrawn && (await box.isChecked())) await box.click();
      const sent = page.waitForRequest((r) => isAct(r) && /"act":"done"/.test(r.postData() ?? ''), WAIT);
      await act(press(page, b8.needed, BOARD_WORDS.done));
      const request = await sent;
      const line = JSON.parse(request.postData()!.trim()) as Record<string, unknown>;
      expect(line, 'a done of the deferred task, with the note').toMatchObject({ act: 'done', task: b8.needed, text: B8_TYPED.done });
      const answer = (await (await request.response())!.json()) as { verdicts?: { verdict: string; told?: string; outcome?: string }[] };
      expect(answer.verdicts?.[0], 'applied, told at the next start').toMatchObject({ verdict: 'applied', told: 'next-start' });
      await b8Counts({ open: 2, blocking: 2, later: 0 });
      await closedTab().click();
      await expect(row(page, b8.needed), 'under Closed').toBeVisible({ timeout: 15_000 });
      const shown = await taskOf(scratch, b8.needed);
      expect({ state: shown.state, deferred: shown.deferred ?? null }, 'done, no deferral').toEqual({ state: 'done', deferred: null });
      const done = (shown.outcomes ?? []).find((o) => o.key === answer.verdicts![0]!.outcome);
      expect({ kind: done?.kind, text: done?.text, send: done?.send ?? null, deferred: done?.deferred ?? null }, 'a done’s outcome, as any done’s').toEqual({ kind: 'done', text: B8_TYPED.done, send: null, deferred: null });
      expect(done?.form, 'not a deferral’s form').not.toBe(4);
      expect(await nothingStarted(scratch, B8_ASKER, 5_000), 'nothing started for S').toBeNull();
      await picture(page, '36-closed');
      const startLine = await startLineOf(B8_ASKER);
      put('36-start-line.txt', startLine);
      expect(startNamesProblems(startLine, [`marked ${b8.needed} done`], b8Forbidden), 'S’s start line names the done').toEqual([]);
      return { boxDrawn, line: { act: line.act, task: line.task, wake: line.wake }, verdict: answer.verdicts![0] };
    }, { b8Step: true });

    // ---- 37 (B8's 8): `sminos task defer` and `undefer` from the rig's shell; stale after a revise, and a past day ------
    await step(37, 'b8-terminal', async () => {
      const later = dayInZone(Date.now() + 30 * 86_400_000, 0); // after today in every zone
      // the six commands in order, each held to its exit and its verdict, the revise to the line it prints
      // (test/support/board-live.ts, shellDeferrals): the same sequence as the other rig's
      const { ran, afterDefer: underLater } = await runShellDeferrals(shell, {
        task: b8.first,
        until: later,
        title: B8_TYPED.revised,
        asker: as8,
        // within the two seconds of the defer: under Later, its row with the day the command gave
        afterDefer: async (returnedAt) => {
          await b8Counts({ open: 1, blocking: 1, later: 1 });
          await laterTab().click();
          await expect(row(page, b8.first).locator('[data-task-until]'), 'its day on the row').toHaveText(untilRowOf(later, Date.now(), BOARD_WORDS.untilRow), { timeout: MEASURED });
          return twoSeconds8('the task under Later with its day, from the command’s return', returnedAt);
        },
      });
      await b8Counts({ open: 2, blocking: 2, later: 0 });
      await openTab().click();
      await expect(row(page, b8.first), 'still under Open').toBeVisible({ timeout: 15_000 });
      put('37-terminal.json', JSON.stringify({ later, ran }, null, 2));
      await picture(page, '37-terminal');
      return { later, underLater, ran };
    }, { b8Step: true });

    // ---- 38 to 45: the Task Board's B8, its M6 (docs/doperpowers/plans/2026-12-04-task-board-b8-defer.md, M6's Concrete
    // Steps, the page's 1 to 8), the dry run's alone: a session's done, any session's reopen and the person's Dismiss on
    // the built page against the installed plugin's door, with no model. S is a session the rig makes a member by the
    // plugin's own start hooks with its stand-in kept running from step 38 to the teardown (started again by the same
    // hooks at step 42, for its start line), so the door reads it running and what is made for it is sent now (the
    // composite's A16); S2 and S3 are members made the same way, their stand-ins gone. Every session's act is run from the
    // rig's shell under that session's id. Counts are read over what the steps before left (M6's base); what an act did
    // not make is read as B6's steps read it.
    const asS = { CLAUDE_CODE_SESSION_ID: M6_ASKER };
    const asS2 = { CLAUDE_CODE_SESSION_ID: M6_SECOND };
    const asS3 = { CLAUDE_CODE_SESSION_ID: M6_THIRD };
    const m6 = { blocking: '', own: '', dismissed: '', later: '' };
    let m6Since = '';
    let m6Base = { open: 0, blocking: 0 };
    let m6Live: StandIn | null = null;
    /** The board's counts as drawn: the Open tab's and the title's over M6's base, and the Later tab's. */
    const m6Counts = async (want: { open: number; blocking: number; later: number }, timeout = MEASURED) => {
      await expect(openTab(), 'the Open tab’s count').toHaveText(`${BOARD_WORDS.open}${m6Base.open + want.open}`, { timeout });
      await expect(laterTab(), 'the Later tab’s count').toHaveText(`${BOARD_WORDS.later}${want.later}`, { timeout });
      await expect(page, 'the title’s count of open blocking tasks').toHaveTitle(pageTitleOf(m6Base.blocking + want.blocking), { timeout });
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
    /** S's stand-in started again by the plugin's start hooks, the one before it ended: what the hooks printed, its start line. */
    const keepS = async () => {
      await m6Live?.stop();
      const member = await hookMember(scratch, plugin, M6_ASKER, scratch.work, { keep: true });
      made.standIns.push(member.standIn!);
      m6Live = member.standIn;
      return member;
    };
    /** Every task's sendings and the log, read together: what an act made is read between two of these. */
    const readMade = async () => ({ sendings: sendingsOf(await allShown()), log: await chatSince(scratch, m6Since) });
    /** An outcome once a sending of it is recorded sent, or as it stands after 30 s (the check that reads it then says what is wrong). */
    const sentOutcome = async (id: string, key: string) =>
      until(`${key}’s sending`, 30_000, async () => {
        const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key);
        return o?.send?.state === 'sent' ? o : null;
      }).catch(async () => ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key));
    /** The outcome keys a task holds now. */
    const keysOf = async (id: string) => ((await taskOf(scratch, id)).outcomes ?? []).map((o) => o.key);
    /** What a session's command printed last. */
    const printed = (r: { stdout: string }) => r.stdout.trim().split('\n').at(-1) ?? '';
    /** A Dismiss pressed on a card, a note typed: drawn directly before Done with its title, the line it sent and the door's answer. */
    const dismissFrom = async (id: string, note: string) => {
      await field(page, id).fill(note);
      const button = press(page, id, 'Dismiss');
      await expect(button, 'Dismiss on the card').toBeEnabled({ timeout: 15_000 });
      await expect(button, 'Dismiss’s title').toHaveAttribute('title', DISMISS_TITLE);
      const names = await card(page, id).locator('[data-task-acts] button').allInnerTexts();
      expect(names.indexOf(BOARD_WORDS.done) - names.indexOf('Dismiss'), `Dismiss directly before Done: ${names.join(', ')}`).toBe(1);
      const sent = page.waitForRequest((r) => isAct(r) && /"act":"dismiss"/.test(r.postData() ?? ''), WAIT);
      const pressedAt = Date.now();
      await act(button);
      const request = await sent;
      const line = JSON.parse(request.postData()!.trim()) as Record<string, unknown>;
      const answer = (await (await request.response())!.json()) as { dismissed?: { act: string; verdict: string; task?: string; revision?: number; state?: string }[] };
      return { line, answer: answer.dismissed?.[0], pressedAt };
    };
    /** A closed row, under the Closed tab: who closed it (K54), its second line beginning with `words`. */
    const closedRowSays = async (id: string, closer: 'person' | 'session' | 'dismissed', words: string) => {
      await closedTab().click();
      const who = row(page, id).locator('[data-task-who]');
      await expect(who, `${id}’s Closed row says who closed it`).toHaveAttribute('data-task-closer', closer, { timeout: MEASURED });
      await expect(who).toHaveText(startsWith(words));
    };
    /** A card's history read whole: each entry's kind, its closer where it has one, its text and whether a line on a sending stands under it. */
    const historyRead = (id: string) =>
      card(page, id)
        .locator('[data-task-event]')
        .evaluateAll((all) => all.map((e) => ({ kind: e.getAttribute('data-task-event'), closer: e.getAttribute('data-task-closer'), text: e.textContent ?? '', sent: e.querySelector('[data-task-sent]') !== null })));
    const m6Forbidden = [...Object.values(M6_TITLES), ...Object.values(M6_TYPED)];

    // ---- 38 (M6's 1): the installed reader at 9 or more; S (its stand-in running), S2 and S3 members; four tasks as S --
    await step(38, 'b8-closers-assigned', async () => {
      m6Since = new Date(Date.now() - 1_000).toISOString();
      const { set } = await readerSetOk(scratch, SET_B8_CLOSERS); // a SetupFault: the run stops here
      const standing = await openTasks(scratch);
      expect(standing.filter((t) => t.deferred).map((t) => t.id), 'no deferral before M6’s steps').toEqual([]);
      m6Base = { open: standing.length, blocking: standing.filter((t) => t.class === 'blocking').length };
      const member = await keepS();
      const second = await hookMember(scratch, plugin, M6_SECOND);
      const third = await hookMember(scratch, plugin, M6_THIRD);
      const hooked = (m: typeof second) => ({ hooks: m.hooks.map((h) => ({ command: h.command, status: h.status })), member: m.member, after: m.after });
      put('38-members.json', JSON.stringify({ S: hooked(member), S2: hooked(second), S3: hooked(third) }, null, 2));
      expect.soft(await stoppedMemberProblem(scratch, M6_SECOND), 'S2 a stopped member').toBeNull();
      expect.soft(await stoppedMemberProblem(scratch, M6_THIRD), 'S3 a stopped member').toBeNull();
      const assign = async (args: string[]) => {
        const r = await shell(['task', 'assign', ...args], asS);
        expect(r.status, r.stderr).toBe(0);
        return /^(t[0-9]+) /.exec(r.stdout)![1]!;
      };
      m6.blocking = await assign(['--class', 'blocking', '--title', M6_TITLES.blocking]);
      m6.own = await assign(['--class', 'needed', '--title', M6_TITLES.own]);
      m6.dismissed = await assign(['--class', 'needed', '--title', M6_TITLES.dismissed]);
      m6.later = await assign(['--class', 'needed', '--title', M6_TITLES.later]);
      const tasks = await openTasks(scratch);
      // A16's first half: the door reads S, its stand-in running, as running, so what is made for it is sent now
      for (const id of Object.values(m6)) expect(tasks.find((t) => t.id === id)?.target, `${id} asked by S, running`).toMatchObject({ session: M6_ASKER, state: 'running' });
      await page.goto(board);
      await openTab().click();
      for (const id of Object.values(m6)) await expect(row(page, id), `${id} under Open`).toBeVisible({ timeout: 15_000 });
      await m6Counts({ open: 4, blocking: 1, later: 0 });
      put('38-list.txt', (await shell(['task', 'list'])).stdout);
      return { set, base: m6Base, ids: m6, members: { S: member.member, S2: second.member, S3: third.member } };
    }, { b8Step: true });

    // ---- 39 (M6's 2): S2's done of S's blocking task: refused with no note; with one, closed, "Done by" S2, the fifth
    // form sent to S, the note in no event of the log, and `sminos task show` saying who ------------------------------
    await step(39, 'b8-session-done', async () => {
      const id = m6.blocking;
      const digest = storeDigest(scratch);
      const bare = await shell(['task', 'done', id], asS2);
      expect(bare.status, `a session’s done with no note exits 2: ${bare.stderr.trim()}`).toBe(2);
      expect(storeDigest(scratch), 'the store’s file as it was').toBe(digest);
      const before = await chatSince(scratch, m6Since);
      const keys = await keysOf(id);
      const done = await shell(['task', 'done', id, '--note', M6_TYPED.done], asS2);
      const returnedAt = Date.now();
      expect(done.status, done.stderr).toBe(0);
      expect(printed(done), 'what the command prints').toBe(`${id} done`);
      // within the two seconds: gone from Open, its Closed row and its card's closing saying a session marked it done
      await m6Counts({ open: 3, blocking: 0, later: 0 });
      await closedRowSays(id, 'session', 'Done by ');
      await row(page, id).click();
      const closing = card(page, id).locator('[data-task-closing]');
      await expect(closing, 'the card’s closing says who').toHaveAttribute('data-task-closer', 'session', { timeout: MEASURED });
      await expect(closing, 'with the note').toContainText(M6_TYPED.done, { timeout: MEASURED });
      // what the row and the closing drew within the two seconds, kept to be held to S2's name once the store says it
      const drawn = { row: drawnText(await row(page, id).locator('[data-task-who]').textContent()), closing: drawnText(await closing.textContent()) };
      const closedIn = twoSeconds6('the task under Closed, its row and its card saying who, from the command’s return', returnedAt);
      const read = sessionDoneProblems(await taskOf(scratch, id), { session: M6_SECOND, text: M6_TYPED.done, own: false, before: keys });
      expect(read.problems, 'done, its closing S2’s with the note, one outcome made').toEqual([]);
      const outcome = await sentOutcome(id, read.made!.key);
      expect(sessionOutcomeProblems(outcome, { kind: 'session-done', by: M6_SECOND, asker: M6_ASKER, text: M6_TYPED.done, blocking: true }), 'form 5 by S2, sent to S as a notice that can wake').toEqual([]);
      const after = await chatSince(scratch, m6Since);
      expect(doneNoticeProblems(tasksNotices(newEvents(before, after)), { notice: { kind: 'session-done', task: id, words: '', clause: 'asker', agent: null }, session: M6_ASKER }).map(writers.text), 'one new tasks notice, another session’s done, to S').toEqual([]);
      expect(wordsInLogProblems(after, [M6_TYPED.done]).map(writers.text), 'the note in no event of the log').toEqual([]);
      // the name the row and the card drew within the two seconds, held to S2's as the store records it
      const by = (await taskOf(scratch, id)).closed!.by!;
      expect(drawn.row, 'the Closed row named S2').toMatch(startsWith(`Done by ${boardName(by)}`));
      expect(drawn.closing, 'the card’s closing named S2').toContain(`Done by ${boardName(by)}`);
      await expect(closing.locator('[data-task-sent]'), 'the line on what was sent to S').toHaveCount(1, { timeout: 15_000 });
      await picture(page, '39-session-done');
      const text = (await shell(['task', 'show', id])).stdout;
      put('39-show.txt', text);
      expect(showClosedProblems(text, { who: showWho(by), note: M6_TYPED.done }), '`sminos task show` says S2 marked it done, with the note').toEqual([]);
      return { closedIn, by: { alias: by.alias }, outcome: { key: outcome?.key, form: outcome?.form, send: outcome?.send ?? null } };
    }, { b8Step: true });

    // ---- 40 (M6's 3): S3 reopens it with a comment: under Open, Updated, at revision 2; the history keeps S2's done; one
    // outcome of form 6 by S3 sent to S for the live alone, nothing else moved; S3's withdraw and revise refused -----------
    await step(40, 'b8-session-reopen', async () => {
      const id = m6.blocking;
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 40, ${id}`);
      const reopened = await shell(['task', 'reopen', id, '--comment', M6_TYPED.reopen], asS3);
      const returnedAt = Date.now();
      expect(reopened.status, reopened.stderr).toBe(0);
      expect(printed(reopened), 'what the command prints').toBe(`${id} reopened: revision 2`);
      // within the two seconds: under Open, its row marked Updated
      await m6Counts({ open: 4, blocking: 1, later: 0 });
      await openTab().click();
      await expect(row(page, id).locator('.transcript-badge'), 'marked Updated').toHaveText(startsWith(BOARD_WORDS.updated), { timeout: MEASURED });
      const openIn = twoSeconds6('the task under Open and marked Updated from the command’s return', returnedAt);
      const shown = await taskOf(scratch, id);
      expect({ state: shown.state, revision: shown.revision }, 'open at revision 2').toEqual({ state: 'open', revision: 2 });
      const made = oneMadeKey(before.sendings, shown);
      expect(made.problems, 'one outcome made').toEqual([]);
      const outcome = await sentOutcome(id, made.key!);
      expect(sessionOutcomeProblems(outcome, { kind: 'session-reopen', by: M6_THIRD, asker: M6_ASKER, revision: 2 }), 'form 6 by S3, no words, no wake, sent to S for the live alone').toEqual([]);
      const after = await readMade();
      put('40-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(sessionActMadeProblems(before, after, ownLine, { task: id, key: made.key!, kind: 'session-reopen', asker: M6_ASKER }).map(writers.text), 'that outcome and no other, nothing moved, the reader calibrated, one new tasks notice: another session’s reopen, to S').toEqual([]);
      expect(wordsInLogProblems(after.log, [M6_TYPED.reopen]).map(writers.text), 'the comment in no event of the log').toEqual([]);
      await row(page, id).click();
      await expect(card(page, id).locator('[data-task-event="closed"]'), 'K56: the done the reopen undid').toHaveCount(1, { timeout: 15_000 });
      const history = await historyRead(id);
      put('40-history.json', JSON.stringify(history, null, 2));
      const name = boardName((await taskOf(scratch, id)).outcomes!.find((o) => o.form === 5)!.by!);
      expect(reopenedHistoryProblems(history, { closer: 'session', closing: [name, BOARD_WORDS.acted.done, M6_TYPED.done], comment: M6_TYPED.reopen, sent: true }), 'K56: S2 had marked it done, with the note; then S3’s comment, K59’s line under it').toEqual([]);
      await picture(page, '40-session-reopen');
      const withdraw = await shell(['task', 'withdraw', id], asS3);
      const revise = await shell(['task', 'revise', id, '--title', 'x'], asS3);
      expect({ withdraw: withdraw.status, revise: revise.status }, 'S3, which did not ask it, withdraws and revises nothing').toEqual({ withdraw: 3, revise: 3 });
      return { openIn, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) }, outcome: { key: outcome?.key, form: outcome?.form } };
    }, { b8Step: true });

    // ---- 41 (M6's 4): S's own done of its task: "Done by" S, no outcome, no notice -------------------------------------
    await step(41, 'b8-own-done', async () => {
      const id = m6.own;
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 41, ${id}`);
      const done = await shell(['task', 'done', id, '--note', M6_TYPED.own], asS);
      expect(done.status, done.stderr).toBe(0);
      expect(printed(done), 'what the command prints').toBe(`${id} done`);
      await m6Counts({ open: 3, blocking: 1, later: 0 });
      const shown = await taskOf(scratch, id);
      expect(sessionDoneProblems(shown, { session: M6_ASKER, text: M6_TYPED.own, own: true, before: [] }).problems, 'S’s own done: its closing, kept in closings, no outcome').toEqual([]);
      const after = await readMade();
      put('41-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(nothingMadeProblems(before, after, ownLine).map(writers.text), 'the reader calibrated; no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await closedRowSays(id, 'session', `Done by ${boardName(shown.closed!.by!)}`);
      await row(page, id).click();
      const closing = card(page, id).locator('[data-task-closing]');
      await expect(closing).toHaveAttribute('data-task-closer', 'session', { timeout: 15_000 });
      await expect(closing.locator('[data-task-sent]'), 'no line on a sending: nobody was told').toHaveCount(0);
      await picture(page, '41-own-done');
      return { ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 42 (M6's 5): Dismiss on a card, a note typed, S running: under Closed, "Dismissed"; nothing made; S's start line
    // names S2's done among other sessions' and nothing of this; `sminos task show` says the human dismissed it ------------
    await step(42, 'b8-dismiss', async () => {
      const id = m6.dismissed;
      await openTab().click();
      await row(page, id).click();
      await expect(card(page, id)).toBeVisible({ timeout: 15_000 });
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 42, ${id}`);
      const { line, answer, pressedAt } = await dismissFrom(id, M6_TYPED.dismissed);
      expect(line, 'one dismiss of the card’s task at its revision, the note, no wake, no files').toEqual({ v: 1, key: expect.any(String), act: 'dismiss', task: id, revision: 1, text: M6_TYPED.dismissed });
      expect(answer, 'applied, done').toMatchObject({ act: 'dismiss', verdict: 'applied', task: id, state: 'done' });
      // within the two seconds: gone from Open, the list kept on Open, the card's closing saying Dismissed with the note,
      // and under Closed its row reading Dismissed
      await m6Counts({ open: 2, blocking: 1, later: 0 });
      await expect(openTab(), 'the list stays on Open').toHaveAttribute('aria-selected', 'true');
      const closing = card(page, id).locator('[data-task-closing]');
      await expect(closing, 'the card’s closing says Dismissed').toHaveAttribute('data-task-closer', 'dismissed', { timeout: MEASURED });
      await expect(closing).toContainText(startsWith('Dismissed'));
      await expect(closing).toContainText(M6_TYPED.dismissed);
      await expect(closing.locator('[data-task-nobody-told]'), 'K55').toHaveText(NOBODY_TOLD);
      await closedRowSays(id, 'dismissed', 'Dismissed');
      const closedIn = twoSeconds6('the task under Closed, its card and its row reading Dismissed, from the press', pressedAt);
      expect(dismissedProblems(await taskOf(scratch, id), { text: M6_TYPED.dismissed }), 'done, dismissed, the note, kept in closings').toEqual([]);
      const after = await readMade();
      put('42-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(nothingMadeProblems(before, after, ownLine).map(writers.text), 'the reader calibrated; no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await picture(page, '42-dismissed');
      // S's next start: its stand-in started again by the plugin's start hooks, which leave it running
      const started = await keepS();
      const startLine = started.hooks.map((h) => h.stdout).join('\n');
      put('42-start-line.txt', startLine);
      expect(startSentenceProblems(startLine, OTHERS_DONE, [m6.blocking], [id]), 'S’s start line names S2’s done among other sessions’, and nothing of the dismissed task').toEqual([]);
      expect(startNamesProblems(startLine, [], m6Forbidden), 'and none of the titles or the words').toEqual([]);
      expect((await taskOf(scratch, m6.later)).target, 'S running again').toMatchObject({ session: M6_ASKER, state: 'running' });
      const text = (await shell(['task', 'show', id])).stdout;
      put('42-show.txt', text);
      expect(showClosedProblems(text, { dismissed: true, note: M6_TYPED.dismissed }), '`sminos task show` says the human dismissed it').toEqual([]);
      return { closedIn, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 43 (M6's 6): a task deferred with No date, which tells S; then dismissed from its card under Later: under
    // Closed, "Dismissed", no deferral, and nothing made against the reading after the deferral ------------------------------
    await step(43, 'b8-dismiss-later', async () => {
      const id = m6.later;
      await openTab().click();
      await row(page, id).click();
      await expect(card(page, id)).toBeVisible({ timeout: 15_000 });
      const { verdict: deferral } = await deferFrom(id, 'no-date');
      expect(deferral, 'deferred, S told now').toMatchObject({ act: 'defer', verdict: 'applied', told: 'now' });
      const toldKey = deferral?.outcome ?? '';
      const told = await deferOutcomeOf(id, toldKey, true);
      expect(deferOutcomeProblems(told, { key: toldKey, until: null, text: '', session: M6_ASKER, sent: 'live' }), 'its notice sent to S').toEqual([]);
      await m6Counts({ open: 1, blocking: 1, later: 1 });
      await laterTab().click();
      await expect(row(page, id), 'under Later').toBeVisible({ timeout: 15_000 });
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 43, ${id}`);
      await row(page, id).click();
      await expect(card(page, id).locator('[data-task-deferred]'), 'its card, deferred').toBeVisible({ timeout: 15_000 });
      const { line, answer, pressedAt } = await dismissFrom(id, M6_TYPED.later);
      expect(line, 'one dismiss of the deferred task').toEqual({ v: 1, key: expect.any(String), act: 'dismiss', task: id, revision: 1, text: M6_TYPED.later });
      expect(answer, 'applied, done').toMatchObject({ act: 'dismiss', verdict: 'applied', task: id, state: 'done' });
      // within the two seconds: gone from Later, the list kept on Later, and under Closed its row reading Dismissed
      await m6Counts({ open: 1, blocking: 1, later: 0 });
      await expect(laterTab(), 'the list stays on Later').toHaveAttribute('aria-selected', 'true');
      await closedRowSays(id, 'dismissed', 'Dismissed');
      const closedIn = twoSeconds6('the task under Closed, its row reading Dismissed, from the press', pressedAt);
      expect(dismissedProblems(await taskOf(scratch, id), { text: M6_TYPED.later }), 'done, dismissed, no deferral').toEqual([]);
      const after = await readMade();
      put('43-sendings.json', reopenEvidence(writers, before, after, ownLine));
      expect(nothingMadeProblems(before, after, ownLine).map(writers.text), 'the reader calibrated; no new outcome key, no sending record moved, no new tasks notice').toEqual([]);
      await picture(page, '43-dismissed-from-later');
      return { closedIn, deferral, ownLine: { ...ownLine, writer: writers.of(ownLine.writer) } };
    }, { b8Step: true });

    // ---- 44 (M6's 7): the dismissed task reopened from its card, its history keeping the dismissal; the one dismissed
    // from Later reopened by S3, S told in the sixth form; S's own done reopened by S, nothing made -------------------------
    await step(44, 'b8-reopen-dismissed', async () => {
      const id = m6.dismissed;
      await closedTab().click();
      await row(page, id).click();
      const request = page.waitForRequest((r) => isAct(r) && /"act":"reopen"/.test(r.postData() ?? ''), WAIT);
      await act(press(page, id, BOARD_WORDS.reopen));
      const sent = await request;
      expect(JSON.parse(sent.postData()!.trim()), 'one reopen at the card’s revision').toEqual({ v: 1, key: expect.any(String), act: 'reopen', task: id, revision: 1, text: '' });
      const answer = (await (await sent.response())!.json()) as { reopened?: { verdict: string; revision?: number }[] };
      expect(answer.reopened?.[0], 'applied at revision 2').toMatchObject({ verdict: 'applied', revision: 2 });
      await m6Counts({ open: 2, blocking: 1, later: 0 });
      await expect(press(page, id, BOARD_WORDS.done), 'the open card, once read').toBeVisible({ timeout: 15_000 });
      const dismissal = card(page, id).locator('[data-task-event="closed"][data-task-closer="dismissed"]');
      await expect(dismissal, 'K56: You dismissed it, with the note').toContainText('dismissed it', { timeout: 15_000 });
      await expect(dismissal).toContainText(M6_TYPED.dismissed);
      expect((await taskOf(scratch, id)).revision, 'at revision 2').toBe(2);
      await picture(page, '44a-dismissal-reopened');

      const later = m6.later;
      const before = await readMade();
      const ownLine = await logControl(scratch, `The run’s own line between the reads of step 44, ${later}`);
      const reopened = await shell(['task', 'reopen', later, '--comment', M6_TYPED.reopenLater], asS3);
      expect(reopened.status, reopened.stderr).toBe(0);
      expect(printed(reopened), 'what the command prints').toBe(`${later} reopened: revision 2`);
      await m6Counts({ open: 3, blocking: 1, later: 0 });
      await openTab().click();
      await expect(row(page, later).locator('.transcript-badge'), 'marked Updated').toHaveText(startsWith(BOARD_WORDS.updated), { timeout: MEASURED });
      const made = oneMadeKey(before.sendings, await taskOf(scratch, later));
      expect(made.problems, 'one outcome made').toEqual([]);
      expect(sessionOutcomeProblems(await sentOutcome(later, made.key!), { kind: 'session-reopen', by: M6_THIRD, asker: M6_ASKER, revision: 2 }), 'form 6 by S3, sent to S for the live alone').toEqual([]);
      const after = await readMade();
      expect(sessionActMadeProblems(before, after, ownLine, { task: later, key: made.key!, kind: 'session-reopen', asker: M6_ASKER }).map(writers.text), 'that outcome and no other, nothing moved, the reader calibrated, one new tasks notice: the sixth form, to S').toEqual([]);
      await row(page, later).click();
      await expect(card(page, later).locator('[data-task-event="closed"]'), 'K56').toHaveCount(1, { timeout: 15_000 });
      const history = await historyRead(later);
      put('44-history.json', JSON.stringify(history, null, 2));
      expect(reopenedHistoryProblems(history, { closer: 'dismissed', closing: [M6_TYPED.later], comment: M6_TYPED.reopenLater }), 'You dismissed it, then S3’s comment').toEqual([]);
      await picture(page, '44b-reopened-by-a-session');

      const own = m6.own;
      const quiet = await readMade();
      const quietLine = await logControl(scratch, `The run’s own line between the reads of step 44, ${own}`);
      const mine = await shell(['task', 'reopen', own, '--comment', M6_TYPED.ownReopen], asS);
      expect(mine.status, mine.stderr).toBe(0);
      expect(printed(mine), 'what the command prints').toBe(`${own} reopened: revision 2`);
      await m6Counts({ open: 4, blocking: 1, later: 0 });
      const afterOwn = await readMade();
      put('44-sendings.json', reopenEvidence(writers, quiet, afterOwn, quietLine));
      expect(nothingMadeProblems(quiet, afterOwn, quietLine).map(writers.text), 'S’s reopen of its own done: the reader calibrated; no outcome, no notice').toEqual([]);
      return { ownLine: { ...ownLine, writer: writers.of(ownLine.writer) }, quietLine: { ...quietLine, writer: writers.of(quietLine.writer) } };
    }, { b8Step: true });

    // ---- 45 (M6's 8): `sminos task dismiss` from the rig's shell: applied, then `closed`; refused inside S2's session;
    // `stale` after S's revise ---------------------------------------------------------------------------------------------
    await step(45, 'b8-dismiss-terminal', async () => {
      // the five commands in order, each held to its exit and its verdict, the revise to the line it prints
      // (test/support/board-live.ts, shellDismissals): the same sequence as the other rig's
      const { ran, after: closedIn } = await runShellSteps(shell, shellDismissals({ dismissed: m6.dismissed, refused: m6.later, stale: m6.blocking }), {
        asker: asS,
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
      const blocking = await taskOf(scratch, m6.blocking);
      expect({ state: blocking.state, revision: blocking.revision }, 'the stale task open at revision 3').toEqual({ state: 'open', revision: 3 });
      put('45-terminal.json', JSON.stringify({ ran }, null, 2));
      await picture(page, '45-terminal');
      return { closedIn, ran };
    }, { b8Step: true });

    // ---- 46: the Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2's Gate), the dry
    // run's alone: a comment on the built page to an asker whose stand-in runs with an inbox the rig listens on (startInbox),
    // so the installed sminos pushes the notice there. The reader then gives the outcome its delivery, `delivered` at the
    // receipt's time; `sminos task show` prints it; the card's line under the comment says it (K68) with no press, as the
    // board's poll reads it; and the store holds nothing of it (T8), its seq as it was when the sending was recorded.
    await step(46, 'b10-delivered', async () => {
      const { set } = await readerSetOk(scratch, SET_B10); // a SetupFault: the run stops here
      const inbox = await startInbox(join(scratch.root, 'b10-inbox.sock'));
      made.probes.push(inbox);
      const member = await hookMember(scratch, plugin, B10_ASKER, scratch.work, { keep: true, inbox: inbox.path });
      made.standIns.push(member.standIn!);
      const assigned = await shell(['task', 'assign', '--class', 'needed', '--title', B10_TITLE], { CLAUDE_CODE_SESSION_ID: B10_ASKER });
      expect(assigned.status, assigned.stderr).toBe(0);
      const id = /^(t[0-9]+) /.exec(assigned.stdout)![1]!;
      expect((await taskOf(scratch, id)).target, `${id} asked by the stand-in, running`).toMatchObject({ session: B10_ASKER, state: 'running' });
      await page.goto(board);
      await openTab().click();
      await row(page, id).click();
      await field(page, id).click();
      await expect.poll(async () => (await taskOf(scratch, id)).updated, { message: 'the card’s seen landed', timeout: 15_000 }).toBe(false);
      await field(page, id).fill(B10_TYPED);
      await noWake(id);
      const { line, verdict } = await pressAct(id, BOARD_WORDS.comment);
      expect(line, 'one comment of the card’s task').toMatchObject({ act: 'comment', task: id, text: B10_TYPED });
      expect(verdict?.verdict).toBe('applied');
      const key = verdict!.outcome!;
      const sent = await sentOutcome(id, key);
      const seq = (await sminosJson<{ seq: number }>(scratch, ['task', 'list', '--json'])).seq;
      // delivered at the push, in the door's own call (sminos.board_notice_event): read until the reader says so, bounded
      const outcome = await until(`${key}’s delivery`, 30_000, async () => {
        const o = ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key);
        return o?.delivery?.state === 'delivered' ? o : null;
      }).catch(async () => ((await taskOf(scratch, id)).outcomes ?? []).find((x) => x.key === key));
      put('46-outcome.json', JSON.stringify({ sent: sent?.send, outcome: outcome && { send: outcome.send, delivery: outcome.delivery } }, null, 2));
      expect(deliveredProblems(outcome, { asker: B10_ASKER }), 'a notice sent to the asker, delivered at a time no earlier than its sending').toEqual([]);
      const at = outcome!.delivery!.at!;
      const frames = inbox.frames().filter((frame) => frame.includes(`sminos task show ${id}`));
      put('46-inbox.json', JSON.stringify({ frames: inbox.frames().length, naming: frames.length }, null, 2));
      expect(frames, 'one frame pushed to the stand-in’s inbox, naming the task').toHaveLength(1);
      // the delivery alone has happened since the sending's step (the `--json` reads write nothing): the store holds none of it
      expect((await sminosJson<{ seq: number }>(scratch, ['task', 'list', '--json'])).seq, 'the store holds nothing of the delivery: its seq as when the sending was recorded').toBe(seq);
      const task = await taskOf(scratch, id);
      const sentLines = card(page, id).locator('[data-task-event="person"] [data-task-sent]');
      const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone); // the card's time in the page's zone
      await expect(sentLines.last(), 'the line under the comment (K68), as the board’s poll reads it').toHaveText(deliveredLine(BOARD_WORDS.delivered, whoOf(task), at, Date.now(), zone), { timeout: 15_000 });
      // the text `show` last: from a terminal that is no session it writes a `seen` of what it printed (sminos's cmd_show,
      // before B10), which moves the store's seq by one by design
      const shown = await shell(['task', 'show', id]);
      expect(shown.status, shown.stderr).toBe(0);
      put('46-show.txt', shown.stdout);
      expect(shown.stdout, '`sminos task show` says it was delivered, at the receipt’s time').toContain(`delivered ${showTime(at)}`);
      await picture(page, '46-delivered');
      return { set, task: id, key, delivery: outcome!.delivery, line: await sentLines.last().innerText(), frames: inbox.frames().length, seq: { sent: seq, afterShow: (await sminosJson<{ seq: number }>(scratch, ['task', 'list', '--json'])).seq } };
    }, { b10Step: true });

    // ---- 47 to 54: the Task Board's B9 (docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md, M3's Concrete
    // Steps on the page: 1 to 5 and 7 to 9, its 6 being the app's alone), the dry run's alone: files a task's words link,
    // copied by the installed sminos as S writes them and opened on the built page from their copies, with no model. S is
    // a session the rig made a member of the scratch project by the plugin's own start hooks, its stand-in gone
    // (hookMember), as B7's is; every command is run from the rig's shell as S in the scratch project, where the rig wrote
    // the files the words link (writeB9Files). The page opens no file of the Mac, so a link with a copy opens the copy and
    // one with none is refused. The daemon stays under B8's second zone.
    const as9 = { CLAUDE_CODE_SESSION_ID: B9_ASKER };
    const b9 = { first: '' };
    let b9Files: B9Files | null = null;
    const files9 = () => {
      if (b9Files === null) throw new SetupFault('B9’s later steps need the files step 47 wrote');
      return b9Files;
    };
    const body9 = () => card(page, b9.first).locator('[data-task-markdown]');
    const comment9 = () => card(page, b9.first).locator('[data-task-event="agent"]', { hasText: 'of the run' });
    const button9 = (holder: Locator, name: string) => holder.getByRole('button', { name, exact: true });
    const reader9 = () => page.getByRole('dialog');
    const close9 = async () => {
      await page.keyboard.press('Escape');
      await expect(reader9()).toHaveCount(0);
    };
    const links9 = async (id: string): Promise<LinkRecord[]> => (await taskOf(scratch, id)).links ?? [];
    const recordOf9 = async (path: string) => (await links9(b9.first)).find((r) => r.path === path);
    const shape9 = (records: readonly { path: string; id: string; kind: string; bytes: number }[]) => records.map(({ path, id, kind, bytes }) => ({ path, id, kind, bytes }));
    /** K62 and K64's "Copied ‹time›" for a record, in the board's words and the zone this process and the browser share (as cardTimesOf reads them). */
    const copiedAt9 = (record: LinkRecord) => BOARD_WORDS.copies.copied(formatDayTime(Date.parse(record.at)));
    // the page's requests for a copy's bytes, each with when it was made, a linked copy's (`/links/`) and a picture's or a
    // recording's through the files' road (`/files/`): step 49 reads one, step 53 none from its drop on
    const linkReads: { id: string; at: number }[] = [];
    const copyReads: { road: 'links' | 'files'; id: string; at: number }[] = [];
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith('/api/tasks/links/')) linkReads.push({ id: path.slice('/api/tasks/links/'.length), at: Date.now() });
      const copy = /^\/api\/tasks\/(links|files)\/([^/]+)$/.exec(path);
      if (copy !== null && request.method() === 'GET') copyReads.push({ road: copy[1] as 'links' | 'files', id: copy[2]!, at: Date.now() });
    });

    // ---- 47 (B9's 1): the installed reader at the links version or later; S a member; one assign copies the report and
    // the picture and says why each other link was not copied; `task show` prints both copies' paths --------------------
    await step(47, 'b9-assigned', async () => {
      const { set } = await readerSetOk(scratch, SET_B9); // a SetupFault: the run stops here
      const member = await hookMember(scratch, plugin, B9_ASKER);
      expect.soft(await stoppedMemberProblem(scratch, B9_ASKER), 'S a stopped member of the scratch project').toBeNull();
      const files = (b9Files = writeB9Files(scratch, 'clip.webm'));
      const from = Date.now();
      const r = await shell(['task', 'assign', '--class', 'needed', '--title', B9_TITLE, '--body-file', '-'], as9, b9Body());
      const to = Date.now();
      put('47-assign.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout.trim().split('\n'), 'standard output: the id’s line alone').toEqual([expect.stringMatching(/^t[0-9]+ /)]);
      b9.first = /^(t[0-9]+) /.exec(r.stdout)![1]!;
      const said = linkedSaid(r.stderr);
      expect(said.copied, 'the copied line: the report and the picture').toEqual([files.report.path, files.picture.path]);
      expect(notCopiedOf(said), 'a line each for the missing file and the folder, and two for the places never copied from').toEqual(B9_NOT_COPIED);
      expect({ kept: said.kept, other: said.other }).toEqual({ kept: [], other: [] });
      const links = await links9(b9.first);
      expect(shape9(links), 'the task’s two records').toEqual(shape9([files.report, files.picture]));
      for (const record of links) expect(Date.parse(record.at), `${record.path} copied at the assign`).toBeGreaterThanOrEqual(from - 1_000);
      for (const record of links) expect(Date.parse(record.at), `${record.path} copied at the assign`).toBeLessThanOrEqual(to + 1_000);
      const shown = await shell(['task', 'show', b9.first]);
      expect(shown.status, shown.stderr).toBe(0);
      put('47-show.txt', shown.stdout);
      for (const copy of [files.report, files.picture]) {
        const path = shownFilePath(shown.stdout, scratch.sminosHome, copy.id);
        expect(path, `task show prints the path of ${copy.path}’s copy`).not.toBeNull();
        expect(basename(path!), 'a linked copy’s name').toBe(`${copy.id}.linked`);
        expect(readFileSync(path!).equals(copy.data), `${copy.path}’s copy is its bytes`).toBe(true);
      }
      return { set, member: member.member, id: b9.first, said, links };
    }, { b9Step: true });

    // ---- 48 (B9's 2): a line appended to the report; its copy as it was ----------------------------------------------
    await step(48, 'b9-changed', async () => {
      const { report } = files9();
      appendFileSync(join(scratch.work, report.path), `${B9_APPENDED}\n`);
      expect(readFileSync(linkedPath(scratch, report.id)).equals(report.data), 'the copy as it was').toBe(true);
      return { appended: B9_APPENDED };
    }, { b9Step: true });

    // ---- 49 (B9's 3): the picture drawn where its image stands; the report's link opens the reader, the report drawn as
    // Markdown without the appended line, "Copied" and the assign's time; the other four links refused ------------------
    await step(49, 'b9-card', async () => {
      const files = files9();
      await page.setViewportSize({ width: 1280, height: 860 });
      await page.goto(`${board}/${b9.first}`);
      const placed = body9().locator(`[data-attached-as="placed"][data-attached-file="${files.picture.id}"] img`);
      await expect(placed, 'the picture drawn where its image stands').toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await picture(page, '49a-placed-picture');
      const report = await recordOf9(files.report.path);
      const link = button9(body9(), 'the report');
      await expect(link, 'the report’s link opens its copy').toHaveAttribute('title', /^Opens a copy made /, { timeout: 15_000 });
      const before = linkReads.length;
      await link.click();
      await expect(reader9().locator('[data-copy-markdown] h1'), 'the report as Markdown, its heading a heading').toHaveText('The report', { timeout: 15_000 });
      await expect(reader9(), 'the copy as it was assigned').not.toContainText(B9_APPENDED);
      await expect(reader9()).toContainText(copiedAt9(report!));
      expect(linkReads.slice(before).map((r) => r.id), 'one read, of the report’s copy').toEqual([files.report.id]);
      await picture(page, '49b-reader');
      await close9();
      for (const name of ['the gone notes', 'the build', 'the key', 'the env']) await expect(body9().locator('[data-link-refused]', { hasText: name }), `${name}: refused`).toHaveAttribute('title', BOARD_WORDS.opensInApp);
      return { placed: files.picture.id, read: files.report.id, copied: copiedAt9(report!) };
    }, { b9Step: true });

    // ---- 50 (B9's 4): as S, a comment linking the recording by its absolute path and the PDF: both copied; the recording's
    // link plays the copy; the PDF's begins one download of paper.pdf, with no navigation ------------------------------
    await step(50, 'b9-comment', async () => {
      const files = files9();
      const r = await shell(['task', 'comment', b9.first, b9Comment(files.recording.path)], as9);
      put('50-comment.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      const said = linkedSaid(r.stderr);
      expect(said.copied, 'the copied line names both copies').toEqual([files.recording.path, files.paper.path]);
      expect({ notCopied: said.notCopied, kept: said.kept, other: said.other }).toEqual({ notCopied: [], kept: [], other: [] });
      const comment = ((await taskOf(scratch, b9.first)).comments ?? []).find((c) => c.text?.includes('of the run'));
      expect(shape9(comment?.links ?? []), 'the comment’s two records').toEqual(shape9([files.recording, files.paper]));
      for (const copy of [files.recording, files.paper]) expect(readFileSync(linkedPath(scratch, copy.id)).equals(copy.data), `${copy.path}’s copy is its bytes`).toBe(true);
      await expect(comment9(), 'the comment on the card').toBeVisible({ timeout: MEASURED });
      await comment9().scrollIntoViewIfNeeded();
      await button9(comment9(), 'recording').click({ timeout: 15_000 });
      const video = reader9().locator('video');
      await expect(video).toHaveAttribute('src', /^blob:/, { timeout: 30_000 });
      await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime), { message: 'the recording’s copy plays', timeout: 15_000 }).toBeGreaterThan(0);
      await expect(reader9()).toContainText(copiedAt9(comment!.links!.find((x) => x.path === files.recording.path)!));
      await picture(page, '50a-recording-playing');
      await close9();
      const url = page.url();
      const tabs = person.pages().length;
      const downloads: string[] = [];
      const onDownload = (download: Download) => void downloads.push(download.suggestedFilename());
      page.on('download', onDownload);
      try {
        const first = page.waitForEvent('download', { timeout: 30_000 });
        await button9(comment9(), 'the paper').click();
        await first;
        await sleep(1_500); // a second download, a navigation, a tab or a reader the press would make
      } finally {
        page.off('download', onDownload);
      }
      expect(downloads, 'one download, of paper.pdf').toEqual(['paper.pdf']);
      expect(page.url(), 'no navigation').toBe(url);
      expect(person.pages().length, 'no tab opened').toBe(tabs);
      await expect(reader9(), 'no reader').toHaveCount(0);
      return { said, downloads };
    }, { b9Step: true });

    // ---- 51 (B9's 5): the report deleted; as S, a revise with the same body says the report's copy was kept; its link
    // still opens the copy ------------------------------------------------------------------------------------------------
    await step(51, 'b9-kept', async () => {
      const files = files9();
      const before = await recordOf9(files.report.path);
      rmSync(join(scratch.work, files.report.path));
      const r = await shell(['task', 'revise', b9.first, '--body-file', '-'], as9, b9Body());
      put('51-revise.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      const said = linkedSaid(r.stderr);
      expect(said.kept, 'the report’s copy kept').toEqual([files.report.path]);
      expect(said.copied, 'the picture copied again').toEqual([files.picture.path]);
      expect(notCopiedOf(said)).toEqual(B9_NOT_COPIED);
      expect(said.other).toEqual([]);
      expect(await recordOf9(files.report.path), 'the report’s record as it was').toEqual(before);
      await page.goto(`${board}/${b9.first}`);
      await button9(body9(), 'the report').click({ timeout: 15_000 });
      await expect(reader9().locator('[data-copy-markdown] h1'), 'the kept copy').toHaveText('The report', { timeout: 15_000 });
      await expect(reader9()).toContainText(copiedAt9(before!));
      await picture(page, '51-kept-copy');
      await close9();
      return { said };
    }, { b9Step: true });

    // ---- 52 (B9's 7): as S, the body revised to one that no longer links the picture; every linked copy two days old;
    // the hourly duty once, as the daemon runs it: the picture's copy gone, the report's, the recording's and the PDF's kept
    await step(52, 'b9-sweep', async () => {
      const files = files9();
      const r = await shell(['task', 'revise', b9.first, '--body-file', '-'], as9, b9Body(false));
      put('52-revise.txt', `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`);
      expect(r.status, r.stderr).toBe(0);
      expect(linkedSaid(r.stderr).kept, 'the report’s copy still kept').toEqual([files.report.path]);
      expect((await links9(b9.first)).map((x) => x.path), 'the picture named by nothing').toEqual([files.report.path]);
      const sweep = agedSweep(scratch, files.picture, [files.report, files.recording, files.paper]);
      put('52-files.txt', `${filesHeld(scratch).join('\n')}\n`);
      expect(sweep.problems, 'the picture’s copy, named by nothing, removed; every other kept').toEqual([]);
      return { problems: sweep.said, aged: sweep.aged, held: sweep.held };
    }, { b9Step: true });

    // ---- 53 (B9's 8): the card open, its links offering copies, its reader open; the daemon restarted over the sminos of
    // the commit before B9's M1, the card kept on the page through the drop: its reader closed, and once the page's new
    // connection has read the board, the task listed, every link drawn as before B9, and no copy asked for by either road
    // from the drop on -------------------------------------------------------------------------------------------------
    await step(53, 'b9-older', async () => {
      const older = olderSminos({ clone: scratch.clone, into: join(scratch.root, 'older-b9'), home: scratch.home }, PRE_LINKS_SMINOS);
      const read = await boardSminos({ ...scratch, sminos: older }, ['task', 'list', '--json']);
      expect(read.status, read.stderr).toBe(0);
      expect((JSON.parse(read.stdout) as { set?: unknown }).set, 'the older reader’s set').toBe(PRE_LINKS_SMINOS.set);
      await page.goto(`${board}/${b9.first}`);
      await expect(button9(body9(), 'the report'), 'the card open, its link offering the copy').toHaveAttribute('title', /^Opens a copy made /, { timeout: 30_000 });
      await expect(button9(comment9(), 'recording')).toBeVisible();
      await button9(body9(), 'the report').click();
      await expect(reader9().locator('[data-copy-markdown] h1'), 'its reader open').toHaveText('The report', { timeout: 15_000 });
      const droppedAt = Date.now();
      await d.stop();
      await expect(reader9(), 'the open reader closed at the drop').toHaveCount(0, { timeout: 30_000 });
      await expect(body9(), 'the card kept through the drop').toBeVisible();
      // while the card is away, the task changes under it: a comment as S, which reaches the card only by a read on the
      // new connection
      const commented = await shell(['task', 'comment', b9.first, B9_KEPT_NOTE], as9);
      put('53-comment.txt', `stdout:\n${commented.stdout}\nstderr:\n${commented.stderr}`);
      expect(commented.status, commented.stderr).toBe(0);
      await expect(card(page, b9.first), 'the comment not on the card while it is away').not.toContainText(B9_KEPT_NOTE);
      await d.start(daemonEnv(scratch, { TZ: ZONES.ahead.name, SMINOS_REAL: older }));
      try {
        await expect(card(page, b9.first), 'the comment made while the card was away, on the same card, read on the new connection').toContainText(B9_KEPT_NOTE, { timeout: 60_000 });
        await expect(body9().locator('[data-link-refused]', { hasText: 'the report' }), 'the report’s link as before B9').toHaveAttribute('title', BOARD_WORDS.opensInApp, { timeout: 30_000 });
        await expect(row(page, b9.first), 'the task listed').toBeVisible();
        await expect(card(page, b9.first).locator('[data-linked-copy]'), 'no link of the card offers a copy').toHaveCount(0);
        for (const name of ['recording', 'the paper']) await expect(comment9().locator('[data-link-refused]', { hasText: name }), `the comment’s ${name} as before B9`).toHaveCount(1);
        await expect(body9().locator('[data-attached-as="placed"]'), 'nothing placed from a copy').toHaveCount(0);
        await sleep(1_500); // a copy the card would ask for
        expect(copyReads.filter((r) => r.at >= droppedAt).map((r) => `${r.road} ${r.id}`), 'no request for a copy by either road from the drop on').toEqual([]);
        await picture(page, '53-older-card');
        return { set: PRE_LINKS_SMINOS.set, version: PRE_LINKS_SMINOS.version, commit: PRE_LINKS_SMINOS.commit };
      } finally {
        // the installed command again, under the zone the daemon ran in before, whatever the step found
        await d.stop();
        await d.start(daemonEnv(scratch, { TZ: ZONES.ahead.name }));
      }
    }, { b9Step: true });

    // ---- 54 (B9's 9): the pictures at a phone's width: the links, one opening its kept copy and four refused; the reader;
    // the comment's links (the wide pictures are 49's to 53's) ------------------------------------------------------------
    await step(54, 'b9-pictures', async () => {
      await page.setViewportSize({ width: 390, height: 844 });
      try {
        await page.goto(`${board}/${b9.first}`);
        await expect(button9(body9(), 'the report')).toHaveAttribute('title', /^Opens a copy made /, { timeout: 30_000 });
        await expect(body9().locator('[data-link-refused]', { hasText: 'the gone notes' })).toBeVisible();
        await picture(page, '54a-phone-links');
        await button9(body9(), 'the report').click();
        await expect(reader9().locator('[data-copy-markdown] h1')).toHaveText('The report', { timeout: 15_000 });
        await picture(page, '54b-phone-reader');
        await close9();
        await comment9().scrollIntoViewIfNeeded();
        await expect(button9(comment9(), 'recording')).toBeVisible();
        await picture(page, '54c-phone-comment');
      } finally {
        await page.setViewportSize({ width: 1280, height: 860 });
      }
      return { pictures: ['49a-placed-picture', '49b-reader', '50a-recording-playing', '51-kept-copy', '53-older-card', '54a-phone-links', '54b-phone-reader', '54c-phone-comment'] };
    }, { b9Step: true });
    expect(said.filter((text) => /error/i.test(text) && !/ERR_CONNECTION_REFUSED|WebSocket connection to .* failed|Failed to load resource/.test(text)), 'no console errors on the person’s tab beyond the daemon’s absences').toEqual([]);
  } catch (error) {
    failure = error;
  } finally {
    clearTimeout(deadline);
    stopRun('the run is ending'); // from here nothing starts, and a step left running stops at its next look
    const faults = await teardown(made, cfg, record, active);
    // the fence stays latched for the rest of this worker: a continuation that never settled starts nothing after the cleanup
    if (failure === null && faults.length > 0) failure = new Error(`the teardown failed: ${faults.join('; ')}`);
    // a soft check that failed (S's membership, the askers' projects) let the later steps run; the verdict is still red
    if (failure === null) failure = softFailure(test.info().errors);
  }
  // M5's proof is the whole run: a partial one says so and is no acceptance. A dry run passes its own job when its
  // checks hold, and is never an acceptance whatever it shows
  const partial = cfg?.partial ?? false;
  const dry = cfg?.dry ?? false;
  if (failure === null && partial) failure = new Error(`a partial run (BOARD_LIVE_UNTIL=${cfg!.until}, the last step ${LAST_STEP}) is no acceptance of M5`);
  record({ step: 'acceptance', accepted: failure === null && !dry, partial, ...(dry && { dry: 'DRY', dryPassed: failure === null }), ...(failure !== null && { why: String(failure).slice(0, 2_000) }) });
  if (failure !== null) throw failure;
});

/**
 * However the run ends: ingress closed (the browser, the stranger), the held acts released and waited for, the daemon
 * stopped, the terminals closed, the woken session ended once shown to be the scratch's and seen to exit, every process
 * of the scratch swept, the spend counted, and the scratch removed only when a scan shows nothing of it left. Each wait
 * is bounded. Answers what it could not do, which fails the run.
 */
async function teardown(made: { s: BoardScratch | null; daemon: Daemon | null; terminals: Terminals | null; browser: BrowserContext | null; stranger: { close(): Promise<void> } | null; probes: { close(): Promise<void> }[]; guard: SpendGuard | null; woken: Held | null; sid: string; daemonBefore: string[] | null; standIns: StandIn[] }, cfg: BoardLiveConfig | null, record: (line: Record<string, unknown>) => unknown, active: Promise<void> | null): Promise<string[]> {
  const faults: string[] = [];
  const attempt = async (what: string, ms: number, work: () => unknown) => {
    try {
      await bounded(what, ms, Promise.resolve().then(work));
    } catch (error) {
      faults.push(`${what}: ${String(error)}`);
    }
  };
  if (made.browser) await attempt('the person’s browser', 20_000, () => made.browser!.close());
  if (made.stranger) await attempt('the second origin', 10_000, () => made.stranger!.close());
  for (const server of made.probes) await attempt('the rig’s probe server', 10_000, () => server.close());
  const s = made.s;
  if (s === null) return faults;
  // the acts the barrier holds and the agent's command, released, and the acts seen to finish
  for (const file of [s.barrier, s.signal]) await attempt(`releasing ${file}`, 5_000, () => writeFileSync(file, ''));
  // the step the stop left running, settled: with its page gone and every wait and start refusing, it ends within a
  // command's bound; until it has, nothing it might still start can be ruled out
  let settled = true;
  if (active !== null) {
    settled = await bounded('the step left running', 90_000, active).then(() => true, () => false);
    if (!settled) faults.push('the step the run’s stop left running did not settle within 90 s');
  }
  const acts = await quiesce(processOps, heldPids(s), s.marks, 30_000);
  if (acts.length > 0) faults.push(`acts released at the barrier still run: ${acts.join(', ')}`);
  if (made.daemon) await attempt('the daemon', 40_000, () => made.daemon!.stop());
  // a session's stand-in a step left running (B8's S), ended and its record removed, whatever the steps did
  for (const standIn of made.standIns) await attempt(`the stand-in ${standIn.pid}`, 20_000, () => standIn.stop());
  // the door's environment record holds the run's credentials: gone once its writer, D, has stopped, kept scratch or not
  await attempt('removing the door’s environment record', 5_000, () => removeDoorRecords(s));
  if (made.terminals) await attempt('the terminals', 45_000, () => made.terminals!.closeAll());
  // the woken session: the one step 9 took, else whatever process now holds the session, taken only when it is the scratch's
  let woken: 'exited' | 'none' | 'running' | 'foreign' = 'none';
  let held = made.woken;
  if (held === null && made.sid) {
    const pid = presences(s).find((p) => p.sid === made.sid)?.pid;
    if (pid !== undefined) {
      const taken = takeWoken(processOps, pid, s.marks);
      if (taken.state === 'held') held = taken.held;
      else if (taken.state === 'foreign') {
        woken = 'foreign';
        faults.push(`the process ${pid} holding the session was left running: ${taken.why}`);
      }
    }
  }
  if (held !== null) {
    woken = await end(processOps, held);
    if (woken === 'running') faults.push(`the woken session ${held.pid} did not exit after SIGKILL`);
  }
  // the scratch's engine daemon, proven the scratch's by its own environment and the run's marks, sent SIGTERM (which it
  // handles by removing its own directory under /tmp/cc-daemon-<uid>/) and seen to exit, bounded; nothing not so proven
  // is signalled. Its log is copied first, credentials redacted
  const entry = join(ENGINE_DAEMON_DIR, engineDaemonEntry(s.config));
  if (cfg) await attempt('copying daemon.log', 5_000, () => {
    const daemonLog = daemonLogOf(s, cfg.modelEnv);
    if (daemonLog !== null) writeFileSync(join(cfg.out, 'daemon.log'), publicText(daemonLog, { secrets: machineNames(hostname()), homes: [homedir()] }));
  });
  let engineEnd: 'exited' | 'running' | 'none' | 'unscanned' = 'none';
  const engine = engineDaemonProcess(s);
  if (engine === undefined) engineEnd = 'unscanned';
  else if (engine !== null) {
    engineEnd = await end(processOps, engine.held, { termMs: 15_000, killMs: 5_000 });
    if (engineEnd === 'running') faults.push(`the scratch’s engine daemon ${engine.held.pid} did not exit after SIGKILL`);
  }
  const swept = await sweep(processOps, s.marks);
  await attempt('removing the door’s environment record', 5_000, () => removeDoorRecords(s)); // nothing writes it now
  made.guard?.stop();
  record({ step: 'sweep', ...swept, woken, settled });
  // containment outside the scratch: the engine daemon's directory as at the run's start, but for the run's own entry,
  // removed once nothing of the scratch runs (it is the run's by its name); any other new entry is reported, left and a
  // fault; an entry that went is reported (a starting daemon removes a stale sibling)
  if (made.daemonBefore !== null) {
    const now = engineDaemonEntries();
    if (now === null) faults.push(`${ENGINE_DAEMON_DIR} could not be listed: the run's entries there are unaccounted for`);
    else {
      const changes = daemonEntryChanges(made.daemonBefore, now, engineDaemonEntry(s.config));
      if (changes.ours && swept.scanned && swept.left.length === 0) await attempt(`removing ${entry}`, 10_000, () => rmSync(entry, { recursive: true, force: true }));
      else if (changes.ours) faults.push(`the run's entry ${entry} is kept: the sweep did not show every process of the scratch ended`);
      if (changes.foreign.length > 0) faults.push(`new in ${ENGINE_DAEMON_DIR} and not the run's, left alone: ${changes.foreign.join(', ')}`);
      record({ step: 'engine-daemon', entry, end: engineEnd, ...changes, left: existsSync(entry) });
    }
  }
  // the final count, every session's transcript whole now that none runs: past the cap, or unpriced, fails the run
  try {
    const final = spendNow(s, false); // nothing runs now: a last line that does not parse is broken too
    const sessions = Object.fromEntries(sessionsOf(s).map((id) => [id, modelCalls(rowsOf(s, id))]));
    record({ step: 'spend', ...final, budget: cfg?.budget, sessions });
    console.log(`[board-live] spend: US$${final.usd.toFixed(4)} over ${final.calls} model calls (${final.models.join(', ')})`);
    const breach = cfg ? spendBreach(final, cfg.budget) : null;
    if (breach !== null) faults.push(breach);
    if (cfg?.dry && (final.calls > 0 || sessionsOf(s).length > 0)) faults.push(`a dry run called the model: ${final.calls} calls in ${sessionsOf(s).length} sessions`);
  } catch (error) {
    faults.push(`the spend could not be counted: ${String(error)}`);
  }
  const verdict = removal(swept, woken, settled, acts);
  if (verdict.remove) await attempt('removing the scratch', 60_000, () => removeScratch(s));
  else faults.push(`the scratch is kept at ${s.root}: ${verdict.why}`);
  record({ step: 'teardown', ok: faults.length === 0, faults });
  return faults;
}
