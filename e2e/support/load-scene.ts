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
// six browser pages, one placed and five hidden. No terminal.
//
// The idle time is left at its default (15 minutes): in the measured scene the sessions that never stream are released
// about 15 minutes after setup, which is Landing 1's behaviour and what its comparison is to show; the counted scene ends
// before then. Copy and names here are the scene's own; nothing is read from a real profile.
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, type ElectronApplication, type Page } from '@playwright/test';
import { DAEMON_FILES, daemonPaths } from '@shared/daemon/files';
import type { AppSessionId } from '@shared/graph/ids';
import { slugOf } from '../../src/engine-host/fs/paths';
import { writeLatencyEngine } from '../../test/support/latency-engine';
import { BURST_FENCE_LAST_LINE, PROFILE_FIXTURE, expectedFrames, readProfiles, toolFileOf } from '../../test/support/load-profile.mjs';
import { writeLoadTranscript } from '../../test/support/load-transcript';
import {
  armWindows,
  burstCheck,
  countReadings,
  h0Unmatched,
  loadVoid,
  probeCheck,
  probeDelta,
  probeGaps,
  promptAskCheck,
  shownCheck,
  stubRequestPlan,
  surfacesCheck,
  transcriptCheck,
  windowMetrics,
  windowStreamCheck,
  type Arm,
  type Metric,
  type PlannedWindow,
  type SceneSessions,
  type SentDirective,
  type StubCounts,
  type SurfaceFacts,
  type Validity,
} from '../../test/support/load';
import { writeSpineFixture } from '../../test/support/spine-fixture';
import { FAKE_SMINOS_BOARD, TASK_BOARD_FIXTURES } from '../../test/support/task-board-records';
import { TEST_FIXTURE_DIR } from '../../test/support/fixtures';
import { addressed } from './address';
import { invoke, value } from './c7-replay';
import { clickRevealed } from './hover';
import { launchMaws, type MawsLaunch } from './launch';
import type { LoadPages } from './load-pages';
import { LOAD_PAGES, PLACED_PAGE } from './load-pages';
import { median, p95, pageReader, type PageReader } from './load-page';
import { startSampler } from './load-sampler';
import { probeLines, psOf, stubCounts, stubCountsByPid, stubStarts, type LoadConfig } from './load-scratch';
import { killScratchProcesses } from './processes';
import { backToTabs, mainTabById, openSurface, sideColumn, surface } from './shell';
import { sidebarRow } from './sidebar';
import { tmpSocketDirOf } from './supervisor-socket';
import { wordsChannel } from './words-channel';

const LONG_TRANSCRIPTS = [
  { sessionId: '10ad0000-0000-4000-8000-000000000100', bytes: 100 * 1_048_576 },
  { sessionId: '10ad0000-0000-4000-8000-000000000300', bytes: 300 * 1_048_576 },
];
const BOARD_TASKS = 50;
const SEC = 1_000;

export interface SceneSession {
  id: AppSessionId;
  address: string;
  role: 'shown' | 'background' | 'untabbed' | 'resumed' | 'idle';
  tab: boolean;
  directives: number; // the `load:` directives it was given
}

export interface Scene {
  maws: MawsLaunch;
  page: Page;
  app: ElectronApplication;
  reader: PageReader;
  userData: string;
  configHome: string;
  checkout: string;
  probeDir: string;
  countsDir: string;
  startsFile: string;
  sessions: SceneSession[];
  facts: SurfaceFacts;
  label: { window: string | null };
  measured: boolean; // false in the counted scene, which takes no sampled reading (Design §1: counters only)
  sampler: Sampler | null; // the outside readings, measured scenes only
  /** A `load:` directive to a session. */
  direct(session: SceneSession, text: string): Promise<void>;
  /**
   * Every stub's counts, by engine session id, each answering this request: a live stub (ps shows it, started when it
   * said) is signalled and its acknowledgment awaited; one that exited is read as written at its exit. Throws when a stub
   * is gone without its exit counts or does not answer: its last counts would be no reading of it.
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
  samples: string; // the samples file the run uploads
  arm: number;
  retention?: boolean; // the diagnostics' 40 sessions to open and close: five transcripts in each of eight more folders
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
  const bin = writeLatencyEngine(join(dir, 'engine'), join(dir, 'stub-samples.jsonl'), { startsFile, load: { profile: join(TEST_FIXTURE_DIR, PROFILE_FIXTURE), counts: countsDir, noSamples: true } });

  // the profile at the owner's history scale, the long transcripts the resumed sessions read, the board and the channel
  await writeSpineFixture({ profile: userData, folders: join(dir, 'projects'), transcripts: configHome });
  const checkoutReal = realpathSync(o.checkout);
  const projectDir = join(configHome, 'projects', slugOf(checkoutReal));
  mkdirSync(projectDir, { recursive: true });
  for (const t of LONG_TRANSCRIPTS) writeLoadTranscript(join(projectDir, `${t.sessionId}.jsonl`), { bytes: t.bytes, sessionId: t.sessionId, cwd: checkoutReal });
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
      MAWS_E2E_ENGINE_BIN: bin,
      MAWS_LOAD_PROBE_DIR: probeDir,
      MAWS_LOAD_PROBE_MS: String(o.probeMs),
      MAWS_TASK_BOARD: '1',
      MAWS_SMINOS_CLI: FAKE_SMINOS_BOARD,
      SMINOS_HOME: boardHome,
      MAWS_E2E_CHANNEL: channel,
      MAWS_CLAUDE_USAGE_DIR: usage,
    },
    // the checkout trusted and the default mode `default`, so a launch runs no trust bootstrap and no auto-mode fallback
    prepare: ({ claudeConfigDir }) => {
      writeFileSync(join(claudeConfigDir, '.claude.json'), `${JSON.stringify({ projects: { [checkoutReal]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
      writeFileSync(join(claudeConfigDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
    },
  });
  const { page, app } = maws;
  const label = { window: null as string | null };
  const measured = o.config.mode !== 'counted';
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
    userData,
    configHome,
    checkout: checkoutReal,
    probeDir,
    countsDir,
    startsFile,
    sessions: [],
    facts: { expandedDirectories: 0, fileTabs: 0, reviewFiles: 0, sideThread: false, channelRows: 0, boardTasks: 0, browserTabs: 0, placedBrowserTabs: 0, placedIntended: false },
    label,
    measured,
    sampler,
    direct: async (session, text) => {
      value(await invoke(page, 'session.send', { appSessionId: session.id, content: text }));
      session.directives += 1;
    },
    stubs: async () => {
      const token = `r-${(requests += 1)}`;
      writeFileSync(join(countsDir, 'request.next'), token);
      renameSync(join(countsDir, 'request.next'), join(countsDir, 'request'));
      const starts = stubStarts(startsFile);
      const written = stubCountsByPid(countsDir);
      const ps = psOf(starts.map((x) => x.pid));
      const plan = stubRequestPlan(starts, (pid) => ps.get(pid) ?? null, (pid) => written.get(pid)?.exited === true, Date.now());
      if (plan.missing.length > 0) throw new Error(`stub processes ${plan.missing.join(', ')} are gone without their exit counts, or their pids are another process's`);
      for (const pid of plan.ask) {
        try {
          process.kill(pid, 'SIGUSR2');
        } catch {
          // exited since ps read it: its exit writes its counts, which the wait below accepts
        }
      }
      const deadline = Date.now() + 10 * SEC;
      for (;;) {
        const now = stubCountsByPid(countsDir);
        const waiting = plan.ask.filter((pid) => !(now.get(pid)?.ack === token || now.get(pid)?.exited === true));
        if (waiting.length === 0) return stubCounts(countsDir);
        if (Date.now() > deadline) throw new Error(`stub processes ${waiting.join(', ')} did not answer counts request ${token}`);
        await sleep(100);
      }
    },
    close,
  };
  return scene;
}

// ---- building the load -----------------------------------------------------------------------------------------------

const until = (page: Page, id: AppSessionId) =>
  expect
    .poll(async () => {
      const status = await invoke(page, 'session.status', { appSessionId: id });
      return status.ok ? `${status.value.process}/${status.value.turn === null ? 'idle' : 'turn'}` : status.error.code;
    }, { timeout: 120 * SEC, message: `session ${id} ready and idle` })
    .toBe('ready/idle');

/** The session's row ⌘-clicked: a new tab, made the active one. */
async function openTab(page: Page, s: SceneSession): Promise<void> {
  await expect(async () => {
    const row = await sidebarRow(page, { appSessionId: s.id });
    await row.click({ modifiers: ['Meta'], timeout: 2 * SEC });
    await expect(mainTabById(page, `session:${s.address}`)).toHaveAttribute('aria-selected', 'true', { timeout: 2 * SEC });
  }).toPass({ timeout: 60 * SEC });
  await page.mouse.move(700, 20); // off the sidebar: its hover card would cover what follows
  s.tab = true;
}

/** The load built on a launched scene (see the header). */
export async function buildLoad(scene: Scene, o: Pick<SceneInput, 'config' | 'pages'>): Promise<void> {
  const { page, checkout } = scene;
  const { sessions: count, tabs } = o.config;
  const project = value(await invoke(page, 'session.projects.add', { directory: checkout }));

  // the channel, as a person opens it: the project row's menu, Channel; its rows read, then left as a tab behind the sessions
  const projectRow = page.locator(`[data-menu="project:${await addressed(page, project.id)}"]`).first();
  await expect(projectRow).toBeVisible({ timeout: 30 * SEC });
  await projectRow.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Channel', exact: true }).click();
  const channel = page.locator(`[data-channel="${smnsProject(checkout)}"]`);
  await expect(channel.locator('[data-channel-entry]').first()).toBeVisible({ timeout: 30 * SEC });
  scene.facts.channelRows = await channel.locator('[data-channel-entry]').count();

  // the board: its 50 tasks read once at setup, then left
  await page.locator('[data-region="sidebar"] [data-tasks-row]').click();
  const boardPage = page.locator('[data-region="page"][data-destination="taskBoard"]');
  await expect(boardPage.locator('[data-task-list]')).toBeVisible({ timeout: 30 * SEC });
  await expect.poll(() => boardPage.locator('[data-task-row]').count(), { timeout: 30 * SEC }).toBe(BOARD_TASKS);
  scene.facts.boardTasks = await boardPage.locator('[data-task-row]').count();
  await backToTabs(page);

  // the two resumed sessions: discovered from their transcripts, opened in tabs first (while they are the project's newest
  // rows), then resumed
  const make = async (id: AppSessionId, role: SceneSession['role']): Promise<SceneSession> => ({ id, address: await addressed(page, id), role, tab: false, directives: 0 });
  const resumed: SceneSession[] = [];
  for (const t of LONG_TRANSCRIPTS) {
    const found: { id: AppSessionId | null } = { id: null };
    await expect
      .poll(async () => {
        found.id = value(await invoke(page, 'session.list', {})).sessions.find((r) => r.engineSessionId === t.sessionId)?.appId ?? null;
        return found.id;
      }, { timeout: 120 * SEC, message: `the ${t.bytes / 1_048_576} MB transcript indexed` })
      .not.toBeNull();
    resumed.push(await make(found.id!, 'resumed'));
  }
  for (const s of resumed) await openTab(page, s);
  for (const s of resumed) value(await invoke(page, 'session.start', { appSessionId: s.id, message: null, options: { gateway: 'direct' } }));

  // the new sessions: the untabbed ones first, then the tabbed ones (so they are the newest rows), the shown one last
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
    value(await invoke(page, 'session.start', { appSessionId, message: { content: 'load:realistic:2', display: 'load:realistic:2' }, options: { gateway: 'direct' } }));
    s.directives = 1;
    fresh.push(s);
  }
  scene.sessions = [...resumed, ...fresh];
  for (const s of scene.sessions) await until(page, s.id);
  const tabbed = fresh.slice(fresh.length - (tabs - 2));
  for (const s of tabbed) await openTab(page, s); // the shown one last: the active tab

  // the panel: Files with three directories expanded and two file tabs, one the file the shown session keeps rewriting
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
  const openFile = async (path: string) => {
    await row(path).click();
    const viewer = sideColumn(page).locator(`[data-file-viewer][data-path="${path}"]`);
    await expect(viewer.locator('.cm-line').first()).toBeVisible({ timeout: 30 * SEC });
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

// ---- the windows -----------------------------------------------------------------------------------------------------

interface WindowRun {
  name: string;
  record: boolean; // false: played only to age the scene for a repeat's later windows
  from: number; // the clock's start: the window's own state set and, in a stream window, every directive observed started
  to: number; // the clock's end
  heapMiB: number | null; // sampled readings: the measured scene's only
  longTasks: { count: number; ms: number } | null;
  frames: number[];
  switches: number[];
  renderer: Record<string, number> | null; // the page probe's counts over the window
  idle: string[]; // the sessions idle throughout it
  streams: { id: string; sent: SentDirective[]; before: StubCounts[]; after: StubCounts[] }[]; // each streamer's counts at the edges
}

interface WindowHooks {
  shownReadings: { at: number; shown: string[] }[];
  switchSpans: { from: number; to: number }[];
  streamFrom: { at: number | null };
  transcriptBefore: Map<string, number>;
  burst: { painted: boolean; written: boolean } | null;
}

const STREAM_WINDOWS = new Set(['stream', 'stream.burst', 'stream.board', 'stream.window-hidden']);

const directivesOf = (counts: Map<string, StubCounts[]>, s: SceneSession) => (counts.get(engineIds.get(s.id)!) ?? []).flatMap((c) => c.directives);

/**
 * Plays `windows` on a built scene. Each window's own state is set before its clock starts; in a stream window each of
 * the three streamers is sent a directive the window's length (the shown session the window's profile, the two unshown
 * `realistic`), and the clock starts once the stubs say all three have started, so no window inherits a turn queued
 * behind another. At the clock's end the edge is read, then each directive's close is awaited (a round under way
 * finishes, then the result) and the stubs' counts read again, so the window's frames are checked against what was sent.
 */
export async function playWindows(scene: Scene, windows: readonly PlannedWindow[], hooks: WindowHooks): Promise<WindowRun[]> {
  const { page, app } = scene;
  const runs: WindowRun[] = [];
  const s = (role: SceneSession['role']) => scene.sessions.find((x) => x.role === role)!;
  const win = await app.browserWindow(page);
  let counters = await scene.reader.counters();
  if (scene.measured) await scene.reader.longTasks();

  // which session is drawn now: the active tab's while the document is visible
  const sessionOfTab = new Map(scene.sessions.map((x) => [`session:${x.address}`, x.id as string]));
  const watchShown = (until: number) =>
    (async () => {
      while (Date.now() < until) {
        const at = Date.now();
        const read = await page.evaluate(() => ({ tab: document.querySelector('[data-chrome-tabs] [role="tab"][aria-selected="true"]')?.getAttribute('data-tab-id') ?? null, visible: document.visibilityState === 'visible' })).catch(() => null);
        const id = read?.tab ? sessionOfTab.get(read.tab) : undefined;
        hooks.shownReadings.push({ at, shown: read?.visible && id ? [id] : [] });
        await sleep(SEC - (Date.now() - at));
      }
    })();
  // a tab switch: timed click to paint in the measured scene, a plain click in the counted one
  const switchTo = async (target: SceneSession): Promise<number | null> => {
    const tab = mainTabById(page, `session:${target.address}`);
    const done = `[data-region="main"] [data-composer="${target.address}"]`;
    if (scene.measured) return scene.reader.clickToPaint(tab, done);
    await tab.click();
    await expect(page.locator(done)).toBeVisible({ timeout: 10 * SEC });
    return null;
  };

  for (const w of windows) {
    scene.label.window = w.record ? w.name : null;
    // the window's own state, before its clock
    if (w.name === 'floor') await hidePanels(page);
    if (w.name === 'idle.panel-hidden') await sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true }).click();
    if (w.name === 'stream.board') {
      await page.locator('[data-region="sidebar"] [data-tasks-row]').click();
      await expect(page.locator('[data-region="page"][data-destination="taskBoard"] [data-task-list]')).toBeVisible({ timeout: 30 * SEC });
    }
    if (w.name === 'stream.window-hidden') {
      await win.evaluate((bw) => bw.hide());
      await expect.poll(() => win.evaluate((bw) => bw.isVisible())).toBe(false);
    }

    const streamers = STREAM_WINDOWS.has(w.name) ? [{ x: s('shown'), profile: w.name === 'stream.burst' ? 'burst' : 'realistic' }, { x: s('background'), profile: 'realistic' }, { x: s('untabbed'), profile: 'realistic' }] : [];
    const before = await scene.stubs();
    let from = Date.now();
    if (streamers.length > 0) {
      if (hooks.transcriptBefore.size === 0) for (const { x } of streamers) hooks.transcriptBefore.set(x.id, transcriptBytes(scene, x));
      for (const { x, profile } of streamers) await scene.direct(x, `load:${profile}:${w.seconds}`);
      const startedBy = Date.now() + 30 * SEC;
      const started = (now: Map<string, StubCounts[]>) => streamers.map(({ x }) => directivesOf(now, x).filter((d) => !directivesOf(before, x).some((b) => b.startedAt === d.startedAt)).at(0)?.startedAt ?? null);
      for (;;) {
        const at = started(await scene.stubs());
        if (at.every((t) => t !== null)) {
          from = Math.max(...(at as number[]));
          break;
        }
        if (Date.now() > startedBy) throw new Error(`the ${w.name} window's directives did not start: ${streamers.filter((_, i) => at[i] === null).map(({ x }) => x.role).join(', ')}`);
        await sleep(250);
      }
      hooks.streamFrom.at ??= from;
    }
    await scene.sampler?.now();
    const end = from + w.seconds * SEC;
    const frames: number[] = [];
    const switches: number[] = [];
    const watching = streamers.length > 0 ? watchShown(end) : Promise.resolve();
    if (w.name === 'stream') {
      // 10 s of frames (measured), then a switch to the idle tab and back every 60 s
      if (scene.measured) {
        await sleep(15 * SEC);
        frames.push(...(await scene.reader.frames(10 * SEC)));
      }
      const idleTab = scene.sessions.find((x) => x.tab && x.role === 'idle') ?? scene.sessions.find((x) => x.tab && x.role === 'resumed')!;
      for (let at = from + 30 * SEC; at + 10 * SEC < end; at += 60 * SEC) {
        await sleep(at - Date.now());
        const started = Date.now();
        for (const target of [idleTab, s('shown')]) {
          const ms = await switchTo(target);
          if (ms !== null) switches.push(ms);
        }
        hooks.switchSpans.push({ from: started - 200, to: Date.now() + 200 });
        await page.mouse.move(700, 20);
      }
    }
    if (w.name === 'stream.burst' && scene.measured) frames.push(...(await scene.reader.frames(Math.max(1, w.seconds - 3) * SEC)));
    await sleep(end - Date.now());
    await watching;
    const to = Date.now();
    // the edge: the window's last sample and the page's counts; measured, its long tasks and the heap after a forced GC
    await scene.sampler?.now();
    const now = await scene.reader.counters();
    const renderer = now === null ? null : Object.fromEntries(Object.entries(now).map(([k, n]) => [k, n - (counters?.[k] ?? 0)]));
    counters = now;
    const longTasks = scene.measured ? await scene.reader.longTasks() : null;
    const heapMiB = scene.measured ? await scene.reader.heapAfterGc() : null;

    // each directive's close, then the stubs' counts at this edge
    let after = await scene.stubs();
    if (streamers.length > 0) {
      const closedBy = Date.now() + 60 * SEC;
      const open = (counts: Map<string, StubCounts[]>) => streamers.some(({ x }) => directivesOf(counts, x).some((d) => d.endedAt === null));
      while (open(after) && Date.now() < closedBy) {
        await sleep(500);
        after = await scene.stubs();
      }
    }
    if (w.name === 'stream.burst') hooks.burst = await burstSeen(scene, s('shown'));
    const streaming = new Set(streamers.map(({ x }) => x.id as string));
    runs.push({
      name: w.name,
      record: w.record,
      from,
      to,
      heapMiB,
      longTasks,
      frames,
      switches,
      renderer,
      idle: scene.sessions.map((x) => x.id as string).filter((id) => !streaming.has(id)),
      streams: streamers.map(({ x, profile }) => {
        const engine = engineIds.get(x.id)!;
        return { id: x.id, sent: [{ profile, seconds: w.seconds }], before: before.get(engine) ?? [], after: after.get(engine) ?? [] };
      }),
    });
    // undo what the window did
    if (w.name === 'idle.panel-hidden') await openSurface(page, 'Browser');
    if (w.name === 'stream.board') await backToTabs(page);
    if (w.name === 'stream.window-hidden') {
      await win.evaluate((bw) => bw.show());
      await expect.poll(() => win.evaluate((bw) => bw.isVisible())).toBe(true);
    }
  }
  scene.label.window = null;
  return runs;
}

/**
 * The burst's last line where the person would see it and where the engine wrote it: in the shown session's own
 * transcript view (the scroller beside its composer, within 5 s of the burst's close, which follows its last delta) and
 * in its transcript file's tail.
 */
async function burstSeen(scene: Scene, s: SceneSession): Promise<{ painted: boolean; written: boolean }> {
  const inView = () =>
    scene.page.evaluate(
      ([address, line]) => {
        const composer = document.querySelector(`[data-region="main"] [data-composer="${address}"]`);
        for (let el = composer?.parentElement ?? null; el; el = el.parentElement) {
          const scroller = el.querySelector('[data-transcript-scroller]');
          if (scroller) return (scroller.textContent ?? '').includes(line);
        }
        return false;
      },
      [s.address, BURST_FENCE_LAST_LINE] as const,
    );
  const by = Date.now() + 5 * SEC;
  let painted = await inView();
  while (!painted && Date.now() < by) {
    await sleep(250);
    painted = await inView();
  }
  const path = transcriptPathOf(scene, s);
  let written = false;
  if (path !== null && existsSync(path)) {
    const size = statSync(path).size;
    const fd = openSync(path, 'r');
    try {
      const tail = Buffer.alloc(Math.min(size, 4 * 1_048_576));
      readSync(fd, tail, 0, tail.length, size - tail.length);
      written = tail.toString('utf8').includes(BURST_FENCE_LAST_LINE);
    } finally {
      closeSync(fd);
    }
  }
  return { painted, written };
}

async function hidePanels(page: Page): Promise<void> {
  const hide = sideColumn(page).getByRole('button', { name: 'Hide side column', exact: true });
  if (await hide.count()) await hide.click();
}

/** A session's transcript's size on disk, or 0 before it has one. */
function transcriptBytes(scene: Scene, s: SceneSession): number {
  const path = transcriptPathOf(scene, s);
  return path !== null && existsSync(path) ? statSync(path).size : 0;
}

const engineIds = new Map<string, string>();
function transcriptPathOf(scene: Scene, s: SceneSession): string | null {
  const engine = engineIds.get(s.id);
  return engine === undefined ? null : join(scene.configHome, 'projects', slugOf(scene.checkout), `${engine}.jsonl`);
}

/** The index's recorded size of a session's transcript (its own table, read only). */
function indexedBytes(scene: Scene, s: SceneSession): number | null {
  const db = new DatabaseSync(join(scene.userData, 'index.sqlite'), { readOnly: true });
  try {
    const row = db.prepare('SELECT transcript_size AS size FROM sessions WHERE app_id = ?').get(s.id) as { size: number | null } | undefined;
    return row?.size ?? null;
  } finally {
    db.close();
  }
}

// ---- one arm ---------------------------------------------------------------------------------------------------------

export interface ArmInput {
  config: LoadConfig;
  order: number;
  build: Arm['build'];
  product: string;
  driver: string;
  buildRoot?: string;
  root: string;
  checkout: string;
  pages: LoadPages;
  out: string;
}

export interface ArmResult {
  arm: Arm;
  host: { at: number; load1: number }[];
  readings: Record<string, Record<string, number | null>>;
}

/** One arm: the scene launched and built, its windows played, its validity and numbers assembled, its processes ended. */
export async function runArm(o: ArmInput): Promise<ArmResult> {
  const probeMs = o.config.mode === 'counted' ? 1_000 : 5_000;
  const scene = await launchScene({ config: o.config, root: o.root, label: `arm-${o.order}`, ...(o.buildRoot === undefined ? {} : { buildRoot: o.buildRoot }), checkout: o.checkout, pages: o.pages, probeMs, samples: join(o.out, 'samples.jsonl'), arm: o.order });
  let leftover: unknown;
  let result: ArmResult;
  try {
    const hooks: WindowHooks = { shownReadings: [], switchSpans: [], streamFrom: { at: null }, transcriptBefore: new Map(), burst: null };
    const started = Date.now();
    const runs = await playWindows(scene, o.config.windows.filter((w) => w.name === 'floor'), hooks);
    await buildLoad(scene, o);
    for (const s of scene.sessions) engineIds.set(s.id, await engineIdOf(scene.page, s.id));
    runs.push(...(await playWindows(scene, o.config.windows.filter((w) => w.name !== 'floor'), hooks)));

    // the prompt asks drained (each answered), a probe period past the streams' last frame, then the stubs' last counts
    // and the host's last line
    const countsOf = (all: Map<string, StubCounts[]>, x: SceneSession) => all.get(engineIds.get(x.id)!) ?? [];
    const drained = (all: Map<string, StubCounts[]>) => scene.sessions.every((x) => countsOf(all, x).reduce((n, c) => n + c.prompts.asked - c.prompts.answered, 0) === 0);
    const drainBy = Date.now() + 15 * SEC;
    while (!drained(await scene.stubs()) && Date.now() < drainBy) await sleep(500);
    await sleep(probeMs * 2 + 2 * SEC);
    const counts = await scene.stubs();
    const lines = probeLines(scene.probeDir);
    const probe = o.build === 'head' || lines.length > 0; // the tested build has the probe; a base before it has none
    const streaming = ['shown', 'background', 'untabbed'].map((role) => scene.sessions.find((x) => x.role === role)!);
    const sessions: SceneSessions = { shown: streaming[0]!.id, unshown: [streaming[1]!.id, streaming[2]!.id], streaming: streaming.map((x) => x.id), live: scene.sessions.map((x) => x.id) };

    // validity: what the outside can see on any build, and on a build with the probe, the probe's own sources
    const profiles = readProfiles(join(TEST_FIXTURE_DIR, PROFILE_FIXTURE));
    const expected = (d: StubCounts['directives'][number]) => expectedFrames(profiles, d.profile, d.endedAt === null ? d.playedSeconds : d.seconds, { complete: d.endedAt !== null });
    const starts = new Map(stubStarts(scene.startsFile).map((x) => [x.pid, x.at]));
    const liveSeconds = (list: readonly StubCounts[]): number | null => (list.some((c) => !starts.has(c.pid)) ? null : Math.round(list.reduce((sum, c) => sum + Math.max(0, c.at - starts.get(c.pid)!) / SEC, 0)));
    const validity: Validity[] = [surfacesCheck(scene.facts)];
    for (const run of runs.filter((r) => r.streams.length > 0)) validity.push({ ...windowStreamCheck(run.name, run.streams, expected), check: `streams in ${run.name}` });
    if (hooks.streamFrom.at !== null) {
      const indexedAt = Date.now() + 15 * SEC;
      const facts = () => streaming.map((x) => ({ id: x.id, before: hooks.transcriptBefore.get(x.id) ?? 0, after: transcriptBytes(scene, x), indexed: indexedBytes(scene, x) }));
      while (Date.now() < indexedAt && facts().some((f) => f.indexed === null || f.indexed < f.after)) await sleep(500);
      validity.push(transcriptCheck(facts()));
      const stream = runs.find((r) => r.name === 'stream');
      if (stream) validity.push(shownCheck(hooks.shownReadings, { shown: sessions.shown, unshown: sessions.unshown, from: stream.from, to: stream.to, switches: hooks.switchSpans }));
      if (runs.some((r) => r.name === 'stream.burst')) validity.push(burstCheck(hooks.burst ?? { painted: false, written: false }));
    }
    validity.push(promptAskCheck(scene.sessions.map((x) => ({ id: x.id, counts: countsOf(counts, x), liveSeconds: liveSeconds(countsOf(counts, x)) }))));
    const recorded = runs.filter((r) => r.record);
    if (probe) validity.push(probeCheck(recorded.map((r) => ({ name: r.name, gaps: probeGaps(lines, r.from, r.to) })), recorded.every((r) => r.renderer !== null)));

    // the numbers, window by window
    const readings: Record<string, Record<string, number | null>> = {};
    const windows: Record<string, { metrics: Record<string, Metric>; load: string | null }> = {};
    for (const run of recorded) {
      const metrics: Record<string, Metric> = scene.sampler ? { ...windowMetrics(scene.sampler.samples.filter((x) => x.window === run.name || (x.at >= run.from && x.at <= run.to))) } : {};
      if (run.heapMiB !== null) metrics['heap.renderer'] = { value: Math.round(run.heapMiB * 100) / 100, unit: 'MiB' };
      if (run.longTasks !== null) {
        metrics['longtasks.count'] = { value: run.longTasks.count, unit: 'count' };
        metrics['longtasks.ms'] = { value: Math.round(run.longTasks.ms), unit: 'ms' };
      }
      if (run.frames.length > 0) metrics['frame.p95'] = { value: p95(run.frames), unit: 'ms' };
      if (run.switches.length > 0) metrics['switch.median'] = { value: median(run.switches), unit: 'ms' };
      if (probe) {
        const delta = probeDelta(lines, run.from, run.to);
        const counted = countReadings({ counters: delta.counters, bytes: delta.bytes, renderer: run.renderer, seconds: delta.seconds || (run.to - run.from) / SEC, sessions, idle: run.idle, gaps: probeGaps(lines, run.from, run.to), roots: 1 });
        Object.assign(metrics, counted.metrics);
        readings[run.name] = counted.readings;
        for (const role of new Set(lines.map((l) => l.role))) {
          const own = lines.filter((l) => l.role === role && l.at >= run.from && l.at <= run.to);
          if (own.length === 0) continue;
          metrics[`heap.${role}`] = { value: Math.round((own.at(-1)!.mem.heapUsed / 1_048_576) * 100) / 100, unit: 'MiB' };
          metrics[`loop.p99.${role}`] = { value: Math.max(...own.map((l) => l.loop.p99)), unit: 'ms' };
        }
      }
      windows[run.name] = { metrics, load: scene.sampler ? loadVoid(scene.sampler.host, run.from, run.to) : null };
    }
    if (probe && hooks.streamFrom.at !== null && readings.stream) {
      // H0 over the run, the host drained: its stream rows by session at its last line, against what each stub wrote
      const received: Record<string, number> = {};
      const end = probeDelta(lines, started - 1, Date.now());
      for (const x of streaming) received[x.id] = end.counters[`engine-host:frames.in.stream_event#${x.id}`] ?? 0;
      const written: Record<string, number> = {};
      for (const x of streaming) written[x.id] = countsOf(counts, x).reduce((sum, c) => sum + Object.entries(c.frames).filter(([kind]) => kind.startsWith('stream_event:')).reduce((t, [, n]) => t + n, 0), 0);
      readings.stream = { ...readings.stream, 'h0.unmatched': probeGaps(lines, started - 1, Date.now(), ['engine-host']).length > 0 ? null : h0Unmatched(received, written, sessions.streaming) };
    }
    const arm: Arm = { build: o.build, product: o.product, driver: o.driver, order: o.order, probe, validity, windows: armWindows(windows, validity) };
    result = { arm, host: scene.sampler?.host ?? [], readings };
  } finally {
    leftover = await scene.close();
  }
  if (leftover !== null) throw leftover; // the arm ran: a process of its scratch outliving it is the run's failure
  return result;
}
