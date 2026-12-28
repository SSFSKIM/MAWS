// The load scene's arm (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M1; Design §1): one build launched
// over a scratch profile at the owner's history scale, the owner's supervising load built on the stub engine, the
// windows played with their readings at every edge, and the arm's validity and numbers assembled. e2e/load.spec.ts runs
// one arm, or three for an A/B/A; e2e/support/load-diag.ts builds the same scene and replays outside the windows.
//
// What is built (Design §1): the spine fixture at 5,000 sessions and 50 projects; two long transcripts (100 MB and 300
// MB) two of the sessions resume from; as the project folder, a linked worktree of this repository; ten live sessions on
// the stub engine, five in tabs (the two resumed, one idle, the streaming one in a background tab, and the shown one,
// opened last), the rest without a tab (one of them streaming); the Files tree with three directories expanded, two file
// tabs (one the file the shown session's tool rounds rewrite), Review, a side thread opened from a comment; the offline
// board with 50 tasks, its store's stamp moved every 60 s; the static channel fixture, opened as a person opens it; and
// six browser pages, one placed and five hidden. No terminal. The windows and an arm are e2e/support/load-arm.ts's.
//
// The idle time is left at its default (15 minutes): in the measured scene the sessions that never stream are released
// about 15 minutes after setup, which is Landing 1's behaviour and what its comparison is to show; the counted scene ends
// before then. Copy and names here are the scene's own; nothing is read from a real profile.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { DAEMON_FILES, daemonPaths } from '@shared/daemon/files';
import { E2E_COLLECT_DIR_ENV } from '@shared/host/e2e-collect';
import type { AppSessionId } from '@shared/graph/ids';
import { slugOf } from '../../src/engine-host/fs/paths';
import { createGitRunner } from '../../src/services/git/runner';
import { trustKeyOf } from '../../src/services/sessions/trust';
import { writeLatencyEngine } from '../../test/support/latency-engine';
import { PROFILE_FIXTURE, toolFileOf } from '../../test/support/load-profile.mjs';
import { attemptReadThrough, eventFollowFigures, followEnded, followReleaseEnv, indexEvictEnv, INDEX_STORE_REQUEST_FILE, openTiming, reopensEvidence, storeReadingsEnv, storeSwitchedAfter, storeWriteBefore, writeRequest, type ReleaseLine, type RowClick, type StateSeen } from '../../test/support/load-release';
import { writeLoadTranscript } from '../../test/support/load-transcript';
import { unanswered, type LoadConfig, type StubCounts, type SurfaceFacts } from '../../test/support/load';
import { writeSpineFixture } from '../../test/support/spine-fixture';
import { FAKE_SMINOS_BOARD, TASK_BOARD_FIXTURES } from '../../test/support/task-board-records';
import { TEST_FIXTURE_DIR } from '../../test/support/fixtures';
import { addressed } from './address';
import { invoke, value } from './c7-replay';
import { oneStrip } from './chat';
import { clickRevealed } from './hover';
import { launchMaws, type MawsLaunch } from './launch';
import { menu } from './menu';
import type { LoadPages } from './load-pages';
import { LOAD_PAGES, PLACED_PAGE } from './load-pages';
import { pageReader, type PageReader } from './load-page';
import { startSampler } from './load-sampler';
import { probeLines, stubCounts, stubStarts } from './load-scratch';
import { killScratchProcesses } from './processes';
import { backToTabs, mainTabById, openSurface, sideColumn, surface } from './shell';
import { showProjectList, sidebarOf, sidebarRow, sidebarShows } from './sidebar';
import { tmpSocketDirOf } from './supervisor-socket';
import { wordsChannel } from './words-channel';

const LONG_TRANSCRIPTS = [
  { sessionId: '10ad0000-0000-4000-8000-000000000100', bytes: 100 * 1_048_576 },
  { sessionId: '10ad0000-0000-4000-8000-000000000300', bytes: 300 * 1_048_576 },
];
// The transcript index's shadow launch only (Stage 2, acceptance 13): a session read from disk and never started, so its
// history comes from a follow that sends events, shown in a tab beside the resumed ones
const DISK_TRANSCRIPT = { sessionId: '10ad0000-0000-4000-8000-000000000020', bytes: 20 * 1_048_576 };
const BOARD_TASKS = 50;
// perf-under-load M12: the release grace of the diagnostics' follow-release launch (a launch of its own, so the other
// diagnostics keep the product's two minutes). A quiet follow is let go at the engine host's next 30 s pass after it, so
// within 50 s of its session being unshown.
export const DIAG_FOLLOW_RELEASE_MS = 20_000;
const SEC = 1_000;

export interface SceneSession {
  id: AppSessionId;
  address: string;
  role: 'shown' | 'background' | 'untabbed' | 'resumed' | 'idle' | 'disk';
  tab: boolean;
  directives: number; // the `load:` directives it was given
  transcriptMiB?: number; // a resumed session's: the size of the long transcript it resumes from (100 or 300); a disk one's (20; IX-31's, 100)
}

export interface Scene {
  maws: MawsLaunch;
  page: Page;
  app: ElectronApplication;
  reader: PageReader;
  dir: string; // this launch's scratch (`<root>/<label>`)
  userData: string;
  configHome: string;
  checkout: string;
  probeDir: string;
  countsDir: string;
  startsFile: string;
  sessions: SceneSession[];
  disk: string | null; // the engine session id of the transcript written for a session read from disk (`diskTranscript`)
  facts: SurfaceFacts;
  label: { window: string | null };
  measured: boolean; // false in the counted scene, which takes no sampled reading (Design §1: counters only)
  sampler: Sampler | null; // the outside readings, measured scenes only
  collectDir: string | null; // perf-under-load DL-67: where the hosts state and answer their collection trigger, measured scenes only (e2e/support/load-collect.ts)
  /** A `load:` directive to a session. */
  direct(session: SceneSession, text: string): Promise<void>;
  /**
   * Every stub's counts, by engine session id, each answering this request: the driver writes a new token to
   * `<counts>/request`, which each live stub polls for and acknowledges under its launch id; one that exited answers with
   * its exit write. Throws when a launch the starts file lists has not answered in 10 s (gone without its exit counts, or
   * silent): its last counts would be no reading of it.
   */
  stubs(): Promise<Map<string, StubCounts[]>>;
  /** The scene's processes ended and its profile's daemons' sockets removed; a survivor is answered, not thrown. */
  close(): Promise<unknown>;
}

export type Sampler = ReturnType<typeof startSampler>;
const shown = (s: Scene) => s.sessions.find((x) => x.role === 'shown')!;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));

// ---- the scratch of one launch ---------------------------------------------------------------------------------------

/** 50 open tasks in the stand-in board's store, from an open task of the pinned set, its `seq` at `seq`. */
function boardStore(seq: number): string {
  for (const name of readdirSync(TASK_BOARD_FIXTURES).sort()) {
    const file = join(TASK_BOARD_FIXTURES, name, 'before', 'tasks', 'state.json');
    if (!existsSync(file)) continue;
    const store = JSON.parse(readFileSync(file, 'utf8')) as { tasks: Record<string, Record<string, unknown>> } & Record<string, unknown>;
    const open = Object.values(store.tasks).find((t) => t.closed === null && t.state === 'open');
    if (!open) continue;
    const tasks = Object.fromEntries(Array.from({ length: BOARD_TASKS }, (_, i) => [`t${i + 1}`, { ...open, id: `t${i + 1}`, title: `Load scene task ${i + 1}`, body: `A task the load scene seeded (${i + 1}).`, born: i + 1 }]));
    return JSON.stringify({ ...store, seq, nextId: BOARD_TASKS + 1, tasks, applied: {}, successors: {} });
  }
  throw new Error('the pinned task set holds no open task to seed the board from');
}

function putBoard(home: string, seq: number): void {
  const file = join(home, 'tasks', 'state.json');
  mkdirSync(join(home, 'tasks'), { recursive: true });
  writeFileSync(`${file}.next`, boardStore(seq));
  renameSync(`${file}.next`, file);
}

/** The project the checkout's `.smns` names (this repository's), which the channel fixture answers for. */
const smnsProject = (checkout: string): string => (JSON.parse(readFileSync(join(checkout, '.smns'), 'utf8')) as { project: string }).project;

export interface SceneInput {
  config: LoadConfig;
  root: string; // the run's scratch
  label: string; // this launch's directory under it
  buildRoot?: string; // the peer build's checkout, for a base arm
  checkout: string;
  pages: LoadPages;
  probeMs: number;
  probe?: boolean; // false: launched with the probe switched off, neither of its variables set: an A/B head whose base has no probe, or the diagnostic's probe-off launch (DL-54); on by default
  samples: string; // the samples file the run uploads
  arm: number;
  retention?: boolean; // the diagnostics' 40 sessions to open and close: five transcripts in each of eight more folders
  followReleaseMs?: number; // perf-under-load M12: the release grace of the follow-release step's own launch; absent, the product's
  followShadow?: boolean; // the transcript index's shadow launch (e2e/support/load-shadow.ts): every history read compared and counted
  indexEvict?: boolean; // the transcript index's eviction seam (IX-24), armed in the follow-release step's own launch only
  diskTranscript?: boolean; // the transcript index's shadow launch: one more transcript, shown and never started (DISK_TRANSCRIPT)
  // the stored index's M4 readings (docs/doperpowers/specs/2026-12-19-stored-index-design.md, Acceptance 5): the store's
  // runtime seam and the per-open CPU hook armed (load-release.ts storeReadingsEnv), in e2e:load-diag's follow-release
  // launch only; every other launch leaves both unarmed
  storeReadings?: boolean;
  longTranscripts?: boolean; // false: the two long transcripts are not written, for a launch that never builds the load (load-terminals.ts); written by default
}

// The retention replay's sessions (Design §1): five discovered transcripts in each of eight folders of their own, so each
// is among its project's first rows in the sidebar.
export const RETENTION = { folders: 8, perFolder: 5, bytes: 256 * 1_024 };
export const retentionSession = (folder: number, n: number) => `4e7e0000-0000-4000-8000-${String(folder * 100 + n).padStart(12, '0')}`;

/** Launches one build over a fresh scratch profile, the load not yet built (the `floor` window runs before it). */
export async function launchScene(o: SceneInput): Promise<Scene> {
  const dir = join(o.root, o.label);
  const userData = join(dir, 'ud');
  const configHome = join(userData, 'claude-config');
  const probeDir = join(dir, 'probe');
  const countsDir = join(dir, 'counts');
  const startsFile = join(dir, 'starts.jsonl');
  const boardHome = join(dir, 'sminos');
  mkdirSync(configHome, { recursive: true });
  mkdirSync(probeDir, { recursive: true, mode: 0o700 });
  mkdirSync(countsDir, { recursive: true });
  // perf-under-load DL-67: a measured scene's hosts arm their collection trigger and answer in this directory
  const measured = o.config.mode !== 'counted';
  const collectDir = measured ? join(dir, 'collect') : null;
  if (collectDir !== null) mkdirSync(collectDir, { recursive: true });
  const bin = writeLatencyEngine(join(dir, 'engine'), join(dir, 'stub-samples.jsonl'), { startsFile, load: { profile: join(TEST_FIXTURE_DIR, PROFILE_FIXTURE), counts: countsDir, noSamples: true } });

  // the profile at the owner's history scale, the long transcripts the resumed sessions read, the board and the channel
  await writeSpineFixture({ profile: userData, folders: join(dir, 'projects'), transcripts: configHome });
  const checkoutReal = realpathSync(o.checkout);
  // the key the product's start guard reads trust under (src/services/sessions/trust.ts): a linked worktree's is its
  // repository's root, not the worktree's own path, so trusting the checkout's path alone answers every start `needs_trust`
  const { trustKey } = await trustKeyOf(checkoutReal, createGitRunner({ env: process.env }));
  const projectDir = join(configHome, 'projects', slugOf(checkoutReal));
  mkdirSync(projectDir, { recursive: true });
  if (o.longTranscripts !== false) for (const t of LONG_TRANSCRIPTS) writeLoadTranscript(join(projectDir, `${t.sessionId}.jsonl`), { bytes: t.bytes, sessionId: t.sessionId, cwd: checkoutReal });
  if (o.diskTranscript) writeLoadTranscript(join(projectDir, `${DISK_TRANSCRIPT.sessionId}.jsonl`), { bytes: DISK_TRANSCRIPT.bytes, sessionId: DISK_TRANSCRIPT.sessionId, cwd: checkoutReal });
  if (o.retention) {
    for (let f = 0; f < RETENTION.folders; f += 1) {
      const folder = join(dir, 'retention', `r-${f}`);
      mkdirSync(folder, { recursive: true });
      const slugDir = join(configHome, 'projects', slugOf(realpathSync(folder)));
      mkdirSync(slugDir, { recursive: true });
      for (let n = 0; n < RETENTION.perFolder; n += 1) writeLoadTranscript(join(slugDir, `${retentionSession(f, n)}.jsonl`), { bytes: RETENTION.bytes, sessionId: retentionSession(f, n), cwd: realpathSync(folder) });
    }
  }
  putBoard(boardHome, 1);
  const channel = join(dir, 'channel.json');
  writeFileSync(channel, JSON.stringify({ ...wordsChannel(Date.now()), project: smnsProject(o.checkout) }));
  const usage = join(dir, 'claude-usage');
  cpSync(join(TEST_FIXTURE_DIR, 'claude-usage'), usage, { recursive: true });

  const maws = await launchMaws({
    userData,
    keepConfigHome: true,
    ...(o.buildRoot === undefined ? {} : { root: o.buildRoot }),
    syntheticEngineBin: bin,
    env: {
      MAWS_HOST_MODE: 'daemon',
      MAWS_E2E_QUIET: '1',
      // perf-under-load DL-67: the hosts' trigger for `cool`'s collection pass, armed under MAWS_E2E=1 with this alone
      ...(collectDir !== null && { [E2E_COLLECT_DIR_ENV]: collectDir }),
      MAWS_E2E_ENGINE_BIN: bin,
      // a launch with the probe off sets neither, so no process ticks or keeps its loop histogram (DL-54)
      ...(o.probe !== false && { MAWS_LOAD_PROBE_DIR: probeDir, MAWS_LOAD_PROBE_MS: String(o.probeMs) }),
      MAWS_TASK_BOARD: '1',
      MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD,
      SMINOS_HOME: boardHome,
      MAWS_E2E_CHANNEL: channel,
      MAWS_CLAUDE_USAGE_DIR: usage,
      // perf-under-load M3: a sampled run's page shares event values unfrozen, as a packaged app's and the base arm's do;
      // the counted scene's freezes them as every other e2e launch's (src/preload/event-freeze.ts)
      ...(o.config.mode !== 'counted' && { MAWS_LOAD_SAMPLED: '1' }),
      // perf-under-load M12: only the follow-release step's own launch shortens the grace; every other launch keeps the
      // product's two minutes (test/support/load-release.ts followReleaseEnv)
      ...followReleaseEnv(o.followReleaseMs),
      // the transcript index's shadow check, in its own launch only (src/engine-host/fs/service.ts followShadowOf)
      ...(o.followShadow === true && { MAWS_E2E_FOLLOW_SHADOW: '1' }),
      // the transcript index's eviction seam, in the follow-release launch only (service.ts indexEvictSeamOf): armed, it
      // drops a dormant index only when followRelease's eviction cycle asks for it
      ...indexEvictEnv(o.indexEvict),
      // the stored index's runtime seam and per-open CPU hook, in e2e:load-diag's follow-release launch only
      ...storeReadingsEnv(o.storeReadings),
    },
    // the checkout trusted under its key and the default mode `default`, so a start asks no trust question and a launch
    // runs no trust bootstrap and no auto-mode fallback
    prepare: ({ claudeConfigDir }) => {
      writeFileSync(join(claudeConfigDir, '.claude.json'), `${JSON.stringify({ projects: { [trustKey]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
      writeFileSync(join(claudeConfigDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
    },
  });
  const { page, app } = maws;
  const label = { window: null as string | null };
  const sampler = measured ? startSampler({ app: () => app, root: dir, file: o.samples, arm: o.arm, current: () => label.window }) : null;
  const board = setInterval(() => putBoard(boardHome, Math.floor(Date.now() / 60_000)), 60_000); // the store's stamp moved every 60 s
  const reader = await pageReader(page, { sampled: measured });
  let requests = 0;

  const close = async (): Promise<unknown> => {
    clearInterval(board);
    sampler?.stop();
    await reader.detach();
    const lockAt = (path: string) => {
      try {
        return JSON.parse(readFileSync(path, 'utf8')) as { pid: number; socketPath: string };
      } catch {
        return null;
      }
    };
    const lock = lockAt(join(userData, 'supervisor', 'host.lock'));
    const daemon = lockAt(join(userData, DAEMON_FILES.dir, DAEMON_FILES.lock));
    await maws.cleanup().catch((error: unknown) => console.error(error));
    let leftover: unknown = null;
    await killScratchProcesses(dir, [lock, daemon].flatMap((l) => (l ? [l.pid] : []))).catch((error: unknown) => (leftover = error));
    const sockets = lock ? tmpSocketDirOf(userData, lock.socketPath) : null;
    if (sockets !== null) rmSync(sockets, { recursive: true, force: true });
    const { socketDir } = daemonPaths(userData);
    if (!socketDir.startsWith(o.root)) rmSync(socketDir, { recursive: true, force: true });
    return leftover;
  };

  const scene: Scene = {
    maws,
    page,
    app,
    reader,
    dir,
    userData,
    configHome,
    checkout: checkoutReal,
    probeDir,
    countsDir,
    startsFile,
    sessions: [],
    disk: o.diskTranscript ? DISK_TRANSCRIPT.sessionId : null,
    facts: { expandedDirectories: 0, fileTabs: 0, reviewFiles: 0, sideThread: false, channelRows: 0, boardTasks: 0, browserTabs: 0, placedBrowserTabs: 0, placedIntended: false },
    label,
    measured,
    sampler,
    collectDir,
    direct: async (session, text) => {
      value(await invoke(page, 'session.send', { appSessionId: session.id, content: text }));
      session.directives += 1;
    },
    stubs: async () => {
      const token = `r-${(requests += 1)}`;
      writeFileSync(join(countsDir, 'request.next'), token);
      renameSync(join(countsDir, 'request.next'), join(countsDir, 'request'));
      const starts = stubStarts(startsFile); // read after the token: a stub started later answers it too
      const deadline = Date.now() + 10 * SEC;
      for (;;) {
        const now = stubCounts(countsDir);
        const waiting = unanswered(starts, [...now.values()].flat(), token);
        if (waiting.length === 0) return now;
        if (Date.now() > deadline) throw new Error(`stub launches ${waiting.join(', ')} did not answer counts request ${token}`);
        await sleep(100);
      }
    },
    close,
  };
  return scene;
}

/** The file of the scene's long transcript of `mib` MiB, which a resumed session resumes from (the stored index's M4 appends to it). */
export function longTranscriptPath(scene: Scene, mib: number): string {
  const t = LONG_TRANSCRIPTS.find((x) => x.bytes === mib * 1_048_576);
  if (t === undefined) throw new Error(`the scene writes no ${mib} MiB transcript`);
  return join(scene.configHome, 'projects', slugOf(scene.checkout), `${t.sessionId}.jsonl`);
}

// ---- building the load -----------------------------------------------------------------------------------------------

const until = (page: Page, id: AppSessionId) =>
  expect
    .poll(async () => {
      const status = await invoke(page, 'session.status', { appSessionId: id });
      if (!status.ok) return `${status.error.code}: ${status.error.message}`;
      const { process, turn, exit } = status.value;
      // an exit names its code, signal and reason (the stub's 70: a control it holds no recorded answer for)
      return `${process}/${turn === null ? 'idle' : 'turn'}${exit === null ? '' : ` ${JSON.stringify(exit)}`}`;
    }, { timeout: 120 * SEC, message: `session ${id} ready and idle` })
    .toBe('ready/idle');

/**
 * A session started on the stub engine. A start the guard refuses (`needs_trust`, `missing_directory`, …) still answers
 * ok, with no engine launched, so anything but `starting` is thrown with the whole outcome.
 */
async function start(page: Page, appSessionId: AppSessionId, message: { content: string; display: string } | null): Promise<void> {
  const outcome = value(await invoke(page, 'session.start', { appSessionId, message, options: { gateway: 'direct' } }));
  if (outcome.status !== 'starting') throw new Error(`session ${appSessionId} did not start: ${JSON.stringify(outcome)}`);
}

/** The app session discovery made of a transcript the scene wrote, once the session list holds it. */
async function discovered(page: Page, t: { sessionId: string; bytes: number }): Promise<AppSessionId> {
  const found: { id: AppSessionId | null } = { id: null };
  await expect
    .poll(async () => {
      found.id = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === t.sessionId)?.appId ?? null;
      return found.id;
    }, { timeout: 120 * SEC, message: `the ${t.bytes / 1_048_576} MB transcript indexed` })
    .not.toBeNull();
  return found.id!;
}

// The transcript index's IX-31 (as amended: the event follow's first read, head against master in one measured span):
// sessions read from disk and never started, added last to a built scene (load-diag.ts followRelease, after its cycles;
// load-shadow.ts, after its counts, to prove the path on the hosted lane). Three of 100 MiB in the measured launch, each
// opened in turn for a median of three, so a first read's fixed costs do not swamp its figure per MiB; each its own
// engine session id, apart from the shadow launch's DISK_TRANSCRIPT
export const EVENT_READ = { count: 3, bytes: 100 * 1_048_576 };
const eventReadSession = (n: number) => `10ad0000-0000-4000-8000-${String(1_100 + n).padStart(12, '0')}`;

interface EventReadRecorder {
  clicks: RowClick[];
  states: StateSeen[];
}

/**
 * IX-31's step and its reading, the same on a head and on master. `count` transcripts of `bytes`, written up front, each
 * into a folder of its own, as the retention sessions are, so its project's group holds it alone and its sidebar row is
 * drawn whatever the transcript's dates (the generator dates a long one weeks back, under the checkout's fresh sessions,
 * past the group's eight); each session discovery makes of them waited for. Then for each in turn: `quietMs` with nothing
 * asked, its row ⌘-clicked once (sidebarRow adds the discovered project; openTabOnce), which reads it through an
 * event-delivering follow, and its tab closed once it is following. Before the next open, this one's follow must have
 * ended (load-release.ts followEnded: the engine host's release after the grace, or the page told it stopped), so no
 * earlier open's follow, and the transcript it holds, is alive beside the next read on either build (the panel's
 * scalpel-5#1). Each open is timed in the page (load-release.ts openTiming): from its one click to its first
 * `backfilling` and its first `following`; beside it the probe's read-through of that same attempt (attemptReadThrough,
 * null when none was written within 15 s), a diagnostic. An open whose first attempt restarted is kept and said so, with
 * no read-through tied to it, and left out of the medians (eventFollowFigures). Throws when an open is not following
 * within 180 s of its click, or its follow has not ended within 120 s of its tab's close, so an empty or confounded run
 * never reads as one.
 */
export async function eventFollowStep(scene: Scene, o: { count: number; bytes: number; quietMs: number; reopen?: { labels: Map<string, string> } }) {
  const { page } = scene;
  // Off the sidebar before the sessions exist: its lists hold still under the pointer, so one discovered while the click
  // that showed the last session still rests there is not drawn, its project opened or not (src/renderer/src/sidebar/hold.ts)
  await page.mouse.move(700, 20);
  const writeFrom = Date.now();
  const written = Array.from({ length: o.count }, (_, i) => {
    const t = { sessionId: eventReadSession(i + 1), bytes: o.bytes };
    const folder = join(scene.dir, `event-read-${i + 1}`);
    mkdirSync(folder, { recursive: true });
    const cwd = realpathSync(folder);
    const slugDir = join(scene.configHome, 'projects', slugOf(cwd));
    mkdirSync(slugDir, { recursive: true });
    return { t, transcriptBytes: writeLoadTranscript(join(slugDir, `${t.sessionId}.jsonl`), { bytes: t.bytes, sessionId: t.sessionId, cwd }).bytes };
  });
  const writeMs = Date.now() - writeFrom;
  const sessions: { session: SceneSession; transcriptBytes: number }[] = [];
  for (const { t, transcriptBytes } of written) {
    const id = await discovered(page, t);
    sessions.push({ session: { id, address: await addressed(page, id), role: 'disk', tab: false, directives: 0, transcriptMiB: t.bytes / 1_048_576 }, transcriptBytes });
  }
  // the page's record: each ⌘-click on a session row, and each `fs.followState` as the page receives it
  await page.evaluate(() => {
    const w = window as unknown as { __eventRead?: EventReadRecorder };
    if (w.__eventRead !== undefined) return;
    const record: EventReadRecorder = { clicks: [], states: [] };
    w.__eventRead = record;
    document.addEventListener(
      'click',
      (event) => {
        const row = event.metaKey && event.target instanceof Element ? event.target.closest('[data-menu^="session:"]') : null;
        if (row !== null) record.clicks.push({ address: row.getAttribute('data-menu')!.slice('session:'.length), at: Date.now() });
      },
      true,
    );
    window.maws.on('fs.followState', (state) => void record.states.push({ appSessionId: state.appSessionId, agentId: state.agentId, state: state.state, at: Date.now() }));
  });
  const recorded = () => page.evaluate(() => (window as unknown as { __eventRead: EventReadRecorder }).__eventRead);
  const opens = [];
  let lastClosedAt = 0;
  for (const [n, { session, transcriptBytes }] of sessions.entries()) {
    await sleep(o.quietMs);
    const since = Date.now();
    await openTabOnce(page, session);
    const deadline = since + 180 * SEC;
    const following = async () => {
      for (;;) {
        const { clicks, states } = await recorded();
        const timing = openTiming(clicks, states, session.address, session.id, since - SEC);
        if (timing !== null) return timing;
        if (Date.now() > deadline) throw new Error(`IX-31: the session read from disk (${n + 1} of ${o.count}) was not following within 180 s of its tab being opened`);
        await sleep(100);
      }
    };
    const timing = await following();
    // the probe's read-through of the accepted attempt only: a restarted open's is no one attempt's
    const throughOf = () => (timing.restarted !== null ? null : attemptReadThrough(probeLines(scene.probeDir) as unknown as ReleaseLine[], session.id, timing.clickAt, timing.followingAt));
    let backfill = throughOf();
    for (const until = Date.now() + 15 * SEC; timing.restarted === null && backfill === null && Date.now() < until; ) {
      await sleep(SEC);
      backfill = throughOf();
    }
    const closedAt = Date.now();
    lastClosedAt = closedAt;
    await menu(scene.app, 'tab.close');
    await expect(mainTabById(page, `session:${session.address}`)).toHaveCount(0, { timeout: 10 * SEC });
    session.tab = false;
    // the next open waits until this one's follow has ended; the last one's is not waited for, as nothing is read after it
    let ended: { how: 'released' | 'stopped'; afterCloseMs: number } | null = null;
    if (n < sessions.length - 1) {
      for (const until = closedAt + 120 * SEC; ; ) {
        const found = followEnded(probeLines(scene.probeDir) as unknown as ReleaseLine[], (await recorded()).states, session.id, closedAt);
        if (found !== null) {
          ended = { how: found.how, afterCloseMs: found.at - closedAt };
          break;
        }
        if (Date.now() > until) throw new Error(`IX-31: the follow of the session read from disk (${n + 1} of ${o.count}) was neither released nor stopped within 120 s of its tab's close, so the next open would be read beside it`);
        await sleep(SEC);
      }
    }
    opens.push({ transcriptBytes, clickToBackfillingMs: timing.clickToBackfillingMs, clickToFollowingMs: timing.clickToFollowingMs, backfill: backfill === null ? null : { ms: backfill.ms, bytesRead: backfill.bytesRead ?? null, pid: backfill.pid }, restarted: timing.restarted, ended });
  }
  // the stored index's M4 (only under `reopen`, e2e:load-diag's): after IX-31's figures, the first session reopened with the
  // store on and again with it off (reopenStep); a failure there loses none of the figures above
  let reopen: ReturnType<typeof reopensEvidence> | { error: string } | undefined;
  if (o.reopen !== undefined) {
    sessions.forEach(({ session }, n) => o.reopen!.labels.set(session.id, `disk-${n + 1}`));
    reopen = await reopenStep(scene, sessions.map((s) => s.session), recorded, { lastClosedAt, quietMs: o.quietMs }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
  }
  return {
    ...(reopen !== undefined && { reopen }),
    figure: "IX-31 as amended: sessions read from disk and never started, each opened in turn once the one before it was let go; from the one ⌘-click to the first fs.followState following, timed in the page, the same measure on a head and on master (the bar is the spec's); an open whose first attempt restarted is kept and left out of the medians",
    count: o.count,
    transcriptMiB: o.bytes / 1_048_576,
    quietMs: o.quietMs,
    writeMs, // what writing the transcripts added to the step
    ...eventFollowFigures(opens),
  };
}

/**
 * The stored index's M4 (its spec, Acceptance 5: the fast load and the CPU per open). The last IX-31 open's follow waited
 * out, so nothing follows any of the sessions; the first session's events checkpoint reported written, and the store's
 * writes settled (the seam's `on` acknowledged after it); then that session reopened, which must load the checkpoint
 * (fast: the file is as its first open left it), closed and its follow waited out; the store switched off (acknowledged);
 * the same session reopened again, a read from nothing, and closed; the store switched back on. Each reopen after
 * `quietMs` with nothing asked, timed in the page from its one click to its `following` (openTiming). Answers the
 * reopens' evidence (load-release.ts reopensEvidence), which scripts/index-reading.mjs judges. Throws when a reopen is not
 * following within 180 s or a follow has not ended within 120 s of its tab's close.
 */
async function reopenStep(scene: Scene, sessions: readonly SceneSession[], recorded: () => Promise<EventReadRecorder>, o: { lastClosedAt: number; quietMs: number }) {
  const target = sessions[0]!;
  const last = sessions.at(-1)!;
  const lines = () => probeLines(scene.probeDir) as unknown as ReleaseLine[];
  const waitFor = async <T>(read: () => T | null | Promise<T | null>, timeoutMs: number, what: string): Promise<T> => {
    for (const deadline = Date.now() + timeoutMs; ; ) {
      const found = await read();
      if (found !== null) return found;
      if (Date.now() > deadline) throw new Error(`the stored index's reopens: ${what}`);
      await sleep(SEC);
    }
  };
  const ended = (session: SceneSession, since: number) => waitFor(async () => followEnded(lines(), (await recorded()).states, session.id, since), 120 * SEC, 'a follow was neither released nor stopped within 120 s of its tab\'s close');
  // the seam: `on` or `off` written, then its acknowledgement after the request, once the store's queued writes settled
  const switchStore = async (enabled: boolean) => {
    const askedAt = Date.now();
    writeRequest(scene.probeDir, INDEX_STORE_REQUEST_FILE, enabled ? 'on' : 'off');
    await waitFor(() => storeSwitchedAfter(lines(), enabled, askedAt), 30 * SEC, `the store was not acknowledged ${enabled ? 'on' : 'off'} within 30 s`);
    return askedAt;
  };
  const reopen = async (session: SceneSession) => {
    await sleep(o.quietMs);
    const since = Date.now();
    await openTabOnce(scene.page, session);
    const timing = await waitFor(async () => {
      const { clicks, states } = await recorded();
      return openTiming(clicks, states, session.address, session.id, since - SEC);
    }, 180 * SEC, 'a reopen was not following within 180 s of its click');
    await sleep(1_500); // a probe period past the following, so the engine host's lines hold the reopen on both sides
    const closedAt = Date.now();
    await menu(scene.app, 'tab.close');
    await expect(mainTabById(scene.page, `session:${session.address}`)).toHaveCount(0, { timeout: 10 * SEC });
    session.tab = false;
    return { open: { clickAt: timing.clickAt, followingAt: timing.followingAt, clickToFollowingMs: timing.clickToFollowingMs, restarted: timing.restarted }, closedAt };
  };
  await ended(last, o.lastClosedAt);
  // writes settled first: the reopened session's checkpoint reported, then every queued write through
  await waitFor(() => storeWriteBefore(lines(), target.id, 'events', Date.now()), 60 * SEC, "the reopened session's events checkpoint was not reported written within 60 s of its first read").catch(() => null);
  await switchStore(true);
  const on = await reopen(target);
  await ended(target, on.closedAt);
  const offAskedAt = await switchStore(false);
  const off = await reopen(target);
  await switchStore(true);
  return reopensEvidence(lines(), target.id, { on: on.open, off: off.open, offAskedAt });
}

/**
 * IX-31: the session's row ⌘-clicked once, and only then its tab waited for as the selected one, so the click openTiming
 * times is the one that opened it (openTab's retried click could follow a first that had opened it; the panel's
 * scalpel-5#3). A click that opens nothing fails the step rather than being tried again. The tab is one of the shown
 * session's space (a guest there), so its close lets the session go on every build.
 */
async function openTabOnce(page: Page, s: SceneSession): Promise<void> {
  const row = await sidebarRow(page, { appSessionId: s.id });
  await expect(row).toBeVisible({ timeout: 30 * SEC }).catch(async (error: unknown) => {
    throw new Error(`the row of ${s.address} was not drawn in 30 s; ${await sidebarShows(page)}`, { cause: error });
  });
  await row.click({ modifiers: ['Meta'], timeout: 30 * SEC });
  await expect(mainTabById(page, `session:${s.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 60 * SEC });
  await page.mouse.move(700, 20); // off the sidebar: its hover card would cover what follows
  s.tab = true;
}

/** What a person presses to show a session that is open: its tab in the one strip, else its sidebar row. */
export const wayTo = async (page: Page, s: Pick<SceneSession, 'id' | 'address'>): Promise<Locator> =>
  (await oneStrip(page)) ? mainTabById(page, `session:${s.address}`) : sidebarRow(page, { appSessionId: s.id });

/** The session opened and shown: a new tab in the one strip (its row ⌘-clicked), else its own space (its row clicked). */
async function openTab(page: Page, s: SceneSession): Promise<void> {
  await expect(async () => {
    const modifiers: 'Meta'[] = (await oneStrip(page)) ? ['Meta'] : [];
    const row = await sidebarRow(page, { appSessionId: s.id });
    await row.click({ modifiers, timeout: 2 * SEC });
    await expect(mainTabById(page, `session:${s.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2 * SEC });
  }).toPass({ timeout: 60 * SEC });
  await page.mouse.move(700, 20); // off the sidebar: its hover card would cover what follows
  s.tab = true;
}

/** The first of `candidates` its project's group draws in the sidebar, that group expanded and its "Show more" opened. */
async function drawnSession(page: Page, candidates: readonly SceneSession[]): Promise<SceneSession> {
  let drawn: SceneSession | undefined;
  await expect(async () => {
    await sidebarRow(page, { appSessionId: candidates[0].id }); // expands the group and opens its "Show more"
    const menus = new Set(await sidebarOf(page).locator('[role="treeitem"][data-menu^="session:"]').evaluateAll((rows) => rows.map((r) => r.getAttribute('data-menu'))));
    drawn = candidates.find((s) => menus.has(`session:${s.address}`));
    expect(drawn, 'a session the group draws').toBeDefined();
  }).toPass({ timeout: 60 * SEC });
  return drawn!;
}

/** The load built on a launched scene (see the header). */
export async function buildLoad(scene: Scene, o: Pick<SceneInput, 'config' | 'pages'>): Promise<void> {
  const { page, checkout } = scene;
  const { sessions: count, tabs } = o.config;
  const project = value(await invoke(page, 'session.projects.add', { directory: checkout }));

  // the channel, as a person opens it: the project row's menu, Channel; its rows read, then left behind the sessions, a tab
  // of the one strip or of the home space
  const projectRow = page.locator(`[data-menu="project:${await addressed(page, project.id)}"]`).first();
  await showProjectList(page);
  await expect(projectRow).toBeVisible({ timeout: 30 * SEC });
  await projectRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Channel', exact: true }).click();
  const channel = page.locator(`[data-channel="${smnsProject(checkout)}"]`);
  await expect(channel.locator('[data-channel-entry]').first()).toBeVisible({ timeout: 30 * SEC });
  scene.facts.channelRows = await channel.locator('[data-channel-entry]').count();

  // the board: its 50 tasks read once at setup, then left
  await page.locator('[data-region="sidebar"] [data-fleet-row]').click();
  await page.locator('[data-toolbar] [data-fleet-bar]').getByRole('button', { name: /^Tasks/ }).click();
  const boardPage = page.locator('[data-region="page"][data-destination="taskBoard"]');
  await expect(boardPage.locator('[data-task-list]')).toBeVisible({ timeout: 30 * SEC });
  await expect.poll(() => boardPage.locator('[data-task-row]').count(), { timeout: 30 * SEC }).toBe(BOARD_TASKS);
  scene.facts.boardTasks = await boardPage.locator('[data-task-row]').count();
  await backToTabs(page);

  // the two resumed sessions: discovered from their transcripts, opened in tabs first (while they are the project's newest
  // rows), then resumed
  const make = async (id: AppSessionId, role: SceneSession['role']): Promise<SceneSession> => ({ id, address: await addressed(page, id), role, tab: false, directives: 0 });
  const resumed: SceneSession[] = [];
  for (const t of LONG_TRANSCRIPTS) resumed.push({ ...(await make(await discovered(page, t), 'resumed')), transcriptMiB: t.bytes / 1_048_576 });
  // the shadow launch's session read from disk: opened in a tab with them, and never started
  const disk = scene.disk === null ? [] : [{ ...(await make(await discovered(page, DISK_TRANSCRIPT), 'disk')), transcriptMiB: DISK_TRANSCRIPT.bytes / 1_048_576 }];
  for (const s of [...disk, ...resumed]) await openTab(page, s);
  for (const s of resumed) await start(page, s.id, null);

  // the new sessions: the untabbed streaming one first, then the rest, all started alike; which of them get tabs is settled
  // below, from the rows the sidebar draws
  const roles: SceneSession['role'][] = [
    'untabbed',
    ...Array.from({ length: count - tabs - 1 }, () => 'idle' as const),
    ...Array.from({ length: tabs - 4 }, () => 'idle' as const),
    'background',
    'shown',
  ];
  const fresh: SceneSession[] = [];
  for (const role of roles) {
    const { appSessionId } = value(await invoke(page, 'session.create', { projectId: project.id, location: { kind: 'directory', path: checkout } }));
    const s = await make(appSessionId, role);
    await start(page, appSessionId, { content: 'load:realistic:2', display: 'load:realistic:2' });
    s.directives = 1;
    fresh.push(s);
  }
  scene.sessions = [...resumed, ...disk, ...fresh];
  for (const s of scene.sessions) if (s.role !== 'disk') await until(page, s.id);
  // A project's group draws at most eight sessions (src/renderer/src/sidebar/derive.ts, SESSIONS_CAP; past them is the
  // Resume… picker's), ranked by its sort, not by when they were made, and a tab opened marks its session read, which
  // moves it down. With more than eight new sessions the newest are not sure to be drawn (board 951: the 20-session
  // scene's first run, 654ad3caca79-20261205T033031Z, met its first tabbed one ninth), so each tab goes to a session the
  // group draws, as a person would open one, and the tabbed roles follow the order they were opened in.
  const tabbedRoles = fresh.slice(fresh.length - (tabs - 2)).map((s) => s.role);
  const pool = fresh.filter((s) => s.role !== 'untabbed');
  for (const s of pool) s.role = 'idle';
  for (const role of tabbedRoles) {
    const s = await drawnSession(page, pool.filter((x) => !x.tab));
    s.role = role;
    await openTab(page, s); // the shown one last: the active tab
  }

  // the panel: Files with three directories expanded and two file tabs, one the file the shown session keeps rewriting
  // (Markdown, drawn rendered) and one code file (drawn in the editor), so the scene carries both views' costs
  const toolFile = join(checkout, toolFileOf(await engineIdOf(page, shown(scene).id)));
  mkdirSync(join(toolFile, '..'), { recursive: true });
  if (!existsSync(toolFile)) writeFileSync(toolFile, '# Load scratch\n\nThe shown session rewrites this file.\n');
  await openSurface(page, 'Files');
  const files = surface(page, 'files');
  const row = (path: string) => files.locator(`[data-tool="files"] [role="treeitem"][data-kind][data-path="${path}"]`);
  const expand = async (path: string) => {
    await expect(row(path)).toBeVisible({ timeout: 30 * SEC });
    if ((await row(path).getAttribute('aria-expanded')) !== 'true') await row(path).click();
    await expect(row(path)).toHaveAttribute('aria-expanded', 'true');
  };
  for (const path of [checkout, join(checkout, 'src'), join(checkout, 'src', 'shared'), join(checkout, 'load-scratch')]) await expand(path);
  scene.facts.expandedDirectories = await files.locator('[data-tool="files"] [role="treeitem"][aria-expanded="true"]').count();
  // each file in the view it opens in, as the person has it: a Markdown file rendered (src/renderer/src/tools/code/viewer/
  // MarkdownView.tsx), so the rewritten file's cost is the preview drawn again; a code file in the editor
  const openFile = async (path: string) => {
    await row(path).click();
    const viewer = sideColumn(page).locator(`[data-file-viewer][data-path="${path}"]`);
    const drawn = path.endsWith('.md') ? viewer.locator('[data-markdown-view]') : viewer.locator('.cm-line').first();
    await expect(drawn).toBeVisible({ timeout: 30 * SEC });
    return viewer;
  };
  await openFile(toolFile);
  await expand(join(checkout, 'src', 'shared', 'graph'));
  const commented = join(checkout, 'src', 'shared', 'graph', 'ids.ts');
  const viewer = await openFile(commented);
  scene.facts.fileTabs = 2;

  // Review over the checkout's uncommitted edits
  await openSurface(page, 'Review');
  const review = surface(page, 'review').locator('[data-review]');
  await expect.poll(() => review.locator('[data-review-file]').count(), { timeout: 60 * SEC }).toBeGreaterThan(0);
  scene.facts.reviewFiles = await review.locator('[data-review-file]').count();

  // a side thread from a comment on line 3 of the second file tab
  await sideColumn(page).locator('[data-side-strip]').getByRole('tab', { name: 'ids.ts', exact: true }).click();
  const mark = viewer.locator('.cm-comment-mark[aria-label="Comment on line 3"]');
  await expect(mark).toBeAttached({ timeout: 30 * SEC });
  await clickRevealed(mark.locator('xpath=..'), mark);
  const sheet = page.getByRole('dialog', { name: 'Comment on ids.ts:3' });
  await expect(sheet).toBeVisible();
  await sheet.getByRole('textbox', { name: 'Comment' }).fill('What does this line name? (the load scene asks)');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet).toHaveCount(0, { timeout: 30 * SEC });
  const thread: { id: string | null } = { id: null };
  await expect
    .poll(async () => {
      thread.id = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.lineage?.kind === 'side-thread' && r.lineage.parentAppSessionId === shown(scene).id)?.appId ?? null;
      return thread.id;
    }, { timeout: 30 * SEC })
    .not.toBeNull();
  await expect(page.locator(`[data-region="panel"] [data-side-thread-view="${await addressed(page, thread.id!)}"]`)).toBeVisible({ timeout: 30 * SEC });
  scene.facts.sideThread = true;

  // the browser: five pages opened hidden, then the placed one
  await openSurface(page, 'Browser');
  const host = shown(scene).id;
  for (const path of LOAD_PAGES.filter((p) => p !== PLACED_PAGE)) value(await invoke(page, 'browser.tabs.open', { appSessionId: host, url: o.pages.url(path), select: false }));
  value(await invoke(page, 'browser.tabs.open', { appSessionId: host, url: o.pages.url(PLACED_PAGE), select: true }));
  await expect
    .poll(async () => {
      const tabsNow = value(await invoke(page, 'browser.tabs.list', { appSessionId: host })).tabs.filter((t) => t.url.startsWith(o.pages.origin));
      return tabsNow.length === LOAD_PAGES.length && tabsNow.every((t) => !t.loading && !t.suspended);
    }, { timeout: 60 * SEC, message: 'the six pages loaded' })
    .toBe(true);
  const listed = value(await invoke(page, 'browser.tabs.list', { appSessionId: host }));
  const ours = listed.tabs.filter((t) => t.url.startsWith(o.pages.origin));
  scene.facts.browserTabs = ours.filter((t) => !t.suspended).length;
  const intended = ours.find((t) => t.url === o.pages.url(PLACED_PAGE))?.tabId ?? null;
  // placed, as main holds it (src/main/browser/inspect.ts): the view visible, attached to its window and owned by a pane;
  // of the six, exactly the one the scene placed
  const placedNow = () =>
    scene.app.evaluate((_electron, ids) => {
      const browser = (globalThis as { __maws_browser?: { tab(id: string): { visible: boolean; attached: boolean; owner: unknown } | null } }).__maws_browser;
      return ids.filter((id: string) => {
        const t = browser?.tab(id);
        return t !== null && t !== undefined && t.visible && t.attached && t.owner !== null;
      });
    }, ours.map((t) => t.tabId));
  await expect.poll(placedNow, { timeout: 30 * SEC, message: 'one browser tab placed' }).toHaveLength(1);
  const placed = await placedNow();
  scene.facts.placedBrowserTabs = placed.length;
  scene.facts.placedIntended = placed.length === 1 && placed[0] === intended;
  await page.mouse.move(700, 20);
}

/**
 * One session on the stub engine, made in the checkout's project, idle after a two-second reply and shown in its tab: all
 * the terminals diagnostic needs of a scene (load-terminals.ts), so nothing else in it moves the readings.
 */
export async function buildOneSession(scene: Scene): Promise<SceneSession> {
  const { page, checkout } = scene;
  const project = value(await invoke(page, 'session.projects.add', { directory: checkout }));
  const { appSessionId } = value(await invoke(page, 'session.create', { projectId: project.id, location: { kind: 'directory', path: checkout } }));
  const session: SceneSession = { id: appSessionId, address: await addressed(page, appSessionId), role: 'shown', tab: false, directives: 1 };
  await start(page, appSessionId, { content: 'load:realistic:2', display: 'load:realistic:2' });
  scene.sessions = [session];
  await until(page, appSessionId);
  await openTab(page, session);
  return session;
}

export const engineIdOf = async (page: Page, id: AppSessionId): Promise<string> => {
  const engine: { id: string | null } = { id: null };
  await expect
    .poll(async () => {
      engine.id = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.appId === id)?.engineSessionId ?? null;
      return engine.id;
    }, { timeout: 60 * SEC })
    .not.toBeNull();
  return engine.id!;
};
