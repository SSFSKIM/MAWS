// The question sheet's MAWS-run live check (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, M6 and
// Concrete Steps' M6 table): every clause of "The gates, by clause" seen in the running system, the app built from this
// checkout, the pinned engine and the real sminos of a doperpowers checkout, one test per scene. A driver, not a test of
// any group: this file is not a *.spec.ts, so no e2e group collects it; its own config (e2e/sheet-maws-live.config.ts)
// is the whole selection. It runs on demand on a Mac whose console session is logged in (it opens app windows), under
// the load rule, with tmux and python3 (3.10 or later):
//
//   pnpm install && scripts/e2e-build.sh plain
//   SHEET_LIVE_DOPERPOWERS=<doperpowers at the commit of main that holds M1> \
//   SHEET_LIVE_DOPERPOWERS_OLD=<doperpowers before M1 (scene 16's plugin)> \
//   SHEET_LIVE_ENGINE=<the pinned engine's binary> SHEET_LIVE_OUT=<a new directory outside the repository> \
//   [SHEET_LIVE_FEATURES=<a feature-gate cache for the scratch config>] [SHEET_LIVE_GATEWAY=<the real model's Messages API,
//   else the relay's loopback address>] [SHEET_LIVE_CAP_USD=<at most 0.5>] [SHEET_LIVE_KEEP=1] \
//     pnpm exec playwright test --config e2e/sheet-maws-live.config.ts
//
// Every scene but 12 and 13 is answered by the scripted model (e2e/support/model-stub.ts's script, below), so it spends
// nothing and every request the model was sent is on record; 12 and 13 go on to the gateway's real model under the
// smallest model and the run's cap, each request priced from its own usage numbers. Every directory the run makes is
// under one scratch root in /tmp (F41), refused otherwise; the engine reaches the checkout's sminos through a wrapper
// written at run time (MAWS_E2E_ENGINE_BIN). The driver asserts from files and records only: the sheet's state.json and
// inbox.jsonl, MAWS's journal, the engine's transcript, the stand-in's requests, the mod's debug lines, the channel's
// entries, and what a window shows by role and name. Each assertion leaves a line of SHEET_LIVE_OUT/steps.jsonl; each
// session's journal and transcript and the stand-in's requests are kept there at the end. None of it is committed.
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { loadavg } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test as base, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import type { AppSessionId } from '@shared/graph/ids';
import { SHEET_MARK, SHEET_RING, SHEET_RING_DROP, SHEET_SENTENCE } from '../src/shared/maws/sheet-ring';
import { FULL_MAWS_TOOL_SET } from '../src/shared/maws/tool-set';
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy';
import { SHEET_ROW } from '../src/renderer/src/transcript/model/copy';
import { reachMachine } from '../src/mawsd/machine-client';
import { invoke, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { costOf, startModelStub, textTurn, toolTurn, type ModelRequest, type ModelStub, type StubAnswer, type StubTurn } from './support/model-stub';
import { composer, newChatTab } from './support/prestart';
import { processesNaming } from './support/processes';
import { cardOf, rowLines, sheetRows, sheetTool } from './support/sheet-look';
import { sidebarRow } from './support/sidebar';
import {
  deliveriesIn, inboxLines, lastUserText, mawsJournal, mawsLiveConfig, messagesOf, metaRows, outUsers, recordState, ringLines, ringRows, settingsOfSpawn, spawnRows, textsOf, transcriptRows,
  until, writeMawsScratch, SHEET_TOOL, Terminals, type JournalRow, type LiveConfig, type MawsLiveConfig, type MawsScratch, type Scratch,
} from './support/sheet-live';

const TURN_MS = 180_000; // a scripted turn and what follows it on a loaded Mac
const IDLE_MS = 6_000; // the engine host's idle time (MAWS_E2E_SUPERVISOR_IDLE_MS): a released session and a parked host in seconds
const WAITING = 'Question waiting'; // the attention heading of a sheet question
// The real model: the smallest, priced per million tokens (input, output, cache write, cache read) for its usage numbers
const REAL_MODEL = 'claude-haiku-5-5';
const REAL_PRICE = { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 };
const REAL_MARGIN_USD = 0.05; // no request goes on once the run's spend is within this of its cap
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

type Entry = { question: string; header?: string; options: { label: string }[] };
const q = (question: string, labels: string[], header?: string): Entry => ({ question, ...(header !== undefined && { header }), options: labels.map((label) => ({ label })) });

// ---- the questions the scripted model puts, by scene -----------------------------------------------------------------
const Q = {
  route: q('Which route should the importer read first?', ['North Quay', 'Isle Pier', 'South Dock'], 'Route'),
  winter: q('Should the winter sailings stay in the timetable?', ['Keep them', 'Drop them'], 'Winter'),
  b: q('Should the importer write a log file?', ['Write one', 'Skip it']),
  empty: q('May the importer skip empty routes?', ['Skip them', 'List them']),
  day: q('Which day should the import run?', ['Monday', 'Friday']),
  c: q('Which ferry operator comes first?', ['Blue Line', 'Red Line']),
  sub: q('Which pier should the subagent check?', ['Pier One', 'Pier Two']),
  f6: q('Should the importer retry a failed download?', ['Retry', 'Give up']),
  f7: q('Which timezone should times print in?', ['Local', 'UTC']),
  f8: q('Should the week start on Sunday?', ['Sunday', 'Monday']),
  g: q('Should the importer cache the timetable?', ['Cache it', 'Fetch each time']),
  h: q('Should the importer sort by departure?', ['Departure', 'Arrival']),
  i: q('Which file format should the export use?', ['CSV', 'JSON']),
  term: q('Should the terminal run add a header row?', ['Header', 'No header']),
  sub1: q('Which quay does the first subagent survey?', ['Quay A', 'Quay B']),
  sub2: q('Which berth does the second subagent survey?', ['Berth A', 'Berth B']),
  m: q('Should the timetable show platform numbers?', ['Show them', 'Hide them']),
  n: q('Should the importer ignore holidays?', ['Ignore', 'Include']),
  o: q('Should cancelled sailings stay listed?', ['Listed', 'Removed']),
  old: q('Which harbour comes first?', ['East', 'West']),
  qq: q('Which colour should late sailings use?', ['Amber', 'Grey']),
} as const;
const builtInAsk = { questions: [{ question: 'Which harbour comes first?', header: 'Harbour', options: [{ label: 'East', description: 'The east harbour' }, { label: 'West', description: 'The west harbour' }], multiSelect: false }] };
const mawsAsk = { blocking: true, questions: [{ id: 'q1', question: 'Proceed with the import?', modality: 'choice', options: [{ label: 'Yes' }, { label: 'No' }] }] };
const ask = (...entries: Entry[]) => ({ ask: entries });
// A Bash call that waits for a gate file the driver writes (python's, since the engine refuses a bare `sleep`)
const waitFor = (gate: string) => ({ command: `python3 -c "import os,time,sys; p=sys.argv[1]\nwhile not os.path.exists(p): time.sleep(0.2)\nprint('GATE OPEN')" ${gate}`, description: 'wait' });

// ---- the world: the scratch, the stand-in, the app; one per worker ----------------------------------------------------
interface Session {
  scene: string;
  dir: string; // its work folder
  appId: AppSessionId;
  sid: string; // the engine's session id, once known
}
interface World {
  cfg: MawsLiveConfig;
  s: MawsScratch;
  stub: ModelStub;
  maws: MawsLaunch;
  page: Page;
  sessions: Map<string, Session>;
  holds: Map<string, { release(): void; asked: boolean }>;
  real: Set<string>; // the work folders whose requests go on to the real model
  gates: string;
  relaunch(opts?: { killDaemon?: boolean }): Promise<void>;
}

// The script: each rule a needle and the turn answered when the request's last message holds it (stub-api.mjs's rules,
// first match wins), so each scene's needles are its own. A rule may hold its turn until the scene lets it go.
type Rule = [needle: string, answer: (r: ModelRequest) => StubAnswer];
let world: World | null = null;
const holdOf = (name: string): Promise<StubTurn> =>
  new Promise((resolve) => {
    const hold = world!.holds.get(name);
    if (!hold) return resolve(textTurn('(no hold)'));
    hold.asked = true;
    hold.release = () => resolve(textTurn('Held reply.'));
  });
const gateOf = (name: string) => join(world!.gates, name);

const RULES: Rule[] = [
  // 1, 2, 4, 5: session A
  ['QSM-S1 ', () => toolTurn('toolu_s1_ask', SHEET_TOOL, ask(Q.route, Q.winter))],
  ['toolu_s1_ask', () => textTurn('Asked two.')],
  ['QSM-S4 ', () => toolTurn('toolu_s4_ask', SHEET_TOOL, ask(Q.empty))],
  ['toolu_s4_ask', () => textTurn('Asked.')],
  ['QSM-S5 ', () => toolTurn('toolu_s5_ask', SHEET_TOOL, ask(Q.day))],
  ['toolu_s5_ask', () => textTurn('Asked.')],
  // 3: session B
  ['QSM-S3B ', () => toolTurn('toolu_s3b_ask', SHEET_TOOL, ask(Q.b))],
  ['toolu_s3b_ask', () => textTurn('Asked.')],
  // 7a: session C
  ['QSM-S7A ', () => toolTurn('toolu_s7a_ask', SHEET_TOOL, ask(Q.c))],
  ['toolu_s7a_ask', () => textTurn('Asked.')],
  // 7b: session E, a background subagent that asks and waits
  ['QSM-S7B ', () => toolTurn('toolu_s7b_agent', 'Agent', { description: 'asker', subagent_type: 'general-purpose', prompt: 'QSM-SUB7B ask your question, then wait.', run_in_background: true })],
  ['toolu_s7b_agent', () => textTurn('Started the asker.')],
  ['QSM-SUB7B ', () => toolTurn('toolu_sub7b_ask', SHEET_TOOL, ask(Q.sub))],
  ['toolu_sub7b_ask', () => toolTurn('toolu_sub7b_wait', 'Bash', waitFor(gateOf('s7b')))],
  ['toolu_sub7b_wait', () => textTurn('SUB 7B DONE')],
  // 8a: session F
  ['QSM-S8A ', () => toolTurn('toolu_s8a_ask6', SHEET_TOOL, ask(Q.f6))],
  ['toolu_s8a_ask6', () => toolTurn('toolu_s8a_wait', 'Bash', waitFor(gateOf('s8a')))],
  ['toolu_s8a_wait', () => toolTurn('toolu_s8a_ask78', SHEET_TOOL, ask(Q.f7, Q.f8))],
  ['toolu_s8a_ask78', () => textTurn('Asked two more.')],
  // 8b: session G, the reply after its ask held so a turn is open with no tool call coming
  ['QSM-S8B ', () => toolTurn('toolu_s8b_ask', SHEET_TOOL, ask(Q.g))],
  ['toolu_s8b_ask', () => holdOf('s8b')],
  // 9: sessions H and I
  ['QSM-S9H ', () => textTurn('Ready.')],
  ['QSM-S9I ', () => toolTurn('toolu_s9i_ask', SHEET_TOOL, ask(Q.i))],
  ['toolu_s9i_ask', () => holdOf('s9i')],
  // 10: the terminal session
  ['QSM-S10 ', () => toolTurn('toolu_s10_ask', SHEET_TOOL, ask(Q.term))],
  ['toolu_s10_ask', () => textTurn('Asked.')],
  // 11: session J, two background subagents
  ['QSM-S11A ', () => toolTurn('toolu_s11_agenta', 'Agent', { description: 'asker A', subagent_type: 'general-purpose', prompt: 'QSM-SUB11A ask your question, then wait.', run_in_background: true })],
  ['QSM-S11B ', () => toolTurn('toolu_s11_agentb', 'Agent', { description: 'asker B', subagent_type: 'general-purpose', prompt: 'QSM-SUB11B ask your question, then finish.', run_in_background: true })],
  ['toolu_s11_agent', () => textTurn('Started the asker.')],
  ['QSM-SUB11A ', () => toolTurn('toolu_sub11a_ask', SHEET_TOOL, ask(Q.sub1))],
  ['toolu_sub11a_ask', () => toolTurn('toolu_sub11a_wait', 'Bash', waitFor(gateOf('s11')))],
  ['toolu_sub11a_wait', () => textTurn('SUB 11A DONE')],
  ['QSM-SUB11B ', () => toolTurn('toolu_sub11b_ask', SHEET_TOOL, ask(Q.sub2))],
  ['toolu_sub11b_ask', () => textTurn('SUB 11B DONE')],
  // 14: session M, the ring's reply held across the handover
  ['QSM-S14 ', () => toolTurn('toolu_s14_ask', SHEET_TOOL, ask(Q.m))],
  ['toolu_s14_ask', () => textTurn('Asked.')],
  // 15: sessions N and O
  ['QSM-S15N ', () => toolTurn('toolu_s15n_ask', SHEET_TOOL, ask(Q.n))],
  ['toolu_s15n_ask', () => textTurn('Asked.')],
  ['QSM-S15O ', () => toolTurn('toolu_s15o_ask', SHEET_TOOL, ask(Q.o))],
  ['toolu_s15o_ask', () => textTurn('Asked.')],
  // 16: sessions P (the old plugin's built-in) and Q
  ['QSM-S16P ', () => toolTurn('toolu_s16p_ask', 'AskUserQuestion', builtInAsk)],
  ['toolu_s16p_ask', () => textTurn('Asked with the built-in.')],
  ['QSM-S16Q ', () => toolTurn('toolu_s16q_ask', SHEET_TOOL, ask(Q.qq))],
  ['toolu_s16q_ask', () => holdOf('s16q')],
  // 17: session R, MAWS's ask
  ['QSM-S17 ', () => toolTurn('toolu_s17_ask', 'mcp__maws__ask', mawsAsk)],
  ['toolu_s17_ask', () => textTurn('Ask answered.')],
];

// The work folder a request belongs to: the one of the run's folders its body names (its cwd), or none (a side request)
function folderOf(r: ModelRequest): string | null {
  if (world === null) return null;
  const root = basename(world.s.root);
  const m = new RegExp(`${root.replace('.', '\\.')}/(p\\d\\d)(?![0-9A-Za-z])`).exec(r.raw);
  return m ? join(world.s.root, m[1]!) : null;
}

function script(r: ModelRequest): StubAnswer {
  const w = world;
  if (w === null) return undefined;
  const folder = folderOf(r);
  if (folder !== null && w.real.has(folder)) return r.main || messagesOf(r.body).length > 1 ? { forward: true } : undefined;
  if (!r.main) return undefined;
  const messages = messagesOf(r.body);
  const last = JSON.stringify(messages.at(-1)?.content ?? '');
  // the ring's turn: a scene may hold its reply (8a, 14); otherwise one short reply
  if (last.includes(SHEET_SENTENCE)) {
    const scene = [...w.sessions.values()].find((sess) => sess.dir === folder)?.scene;
    const held = scene !== undefined && w.holds.has(`ring:${scene}`) ? holdOf(`ring:${scene}`) : null;
    return held ?? textTurn('Read the sheet’s answers.');
  }
  for (const [needle, answer] of RULES) if (last.includes(needle)) return answer(r);
  return undefined; // the fixed text: a task's notification, "go on", anything unscripted
}

const test = base.extend<{ w: World }, { worldW: World }>({
  worldW: [
    async ({}, use) => {
      const cfg = mawsLiveConfig();
      mkdirSync(cfg.out, { recursive: true });
      const s = writeMawsScratch(cfg);
      const stub = await startModelStub('ok', { script, forward: { url: cfg.gateway, model: REAL_MODEL, price: REAL_PRICE, capUsd: cfg.capUsd, marginUsd: REAL_MARGIN_USD } });
      const launch = () =>
        launchMaws({
          userData: s.userData,
          keepConfigHome: true,
          defaultRoute: 'gateway',
          env: {
            CLAUDE_CONFIG_DIR: s.config,
            SMINOS_HOME: s.sminosHome,
            MAWS_SMINOS_CLI: join(cfg.doperpowers, 'sminos/bin/sminos'),
            MAWS_E2E_ENGINE_BIN: s.engine,
            MAWS_RELAY_URL: stub.url,
            MAWS_E2E_PRESTART: '1',
            MAWS_SHEET_PAGE: '0',
            MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS),
            MAWS_SPINE_QUIET_MS: String(3 * 60 * 60_000), // the spine stays loaded through the run, as an owner's does while a session runs
          },
          prepare: ({ userData }) => {
            // "Default" is every new chat's question tool unless a scene says otherwise (scene 17)
            if (!existsSync(join(userData, 'machine-session-defaults.json'))) writeFileSync(join(userData, 'machine-session-defaults.json'), JSON.stringify({ version: 1, mawsTools: { ...FULL_MAWS_TOOL_SET, question: 'engine' } }));
          },
        });
      const maws = await launch();
      const w: World = {
        cfg, s, stub, maws, page: maws.page, sessions: new Map(), holds: new Map(), real: new Set(), gates: s.gates,
        async relaunch(opts = {}) {
          await w.maws.app.close().catch(() => undefined);
          if (opts.killDaemon) await killDaemon(w);
          w.maws = await launch();
          w.page = w.maws.page;
        },
      };
      world = w;
      log('setup', { ok: true, admissionLoad: loadavg().map((n) => n.toFixed(2)), engine: versionOf(cfg.engine), sminos: pluginVersion(s.plugins.main), sminosOld: pluginVersion(s.plugins.old), root: '<scratch>' });
      try {
        await use(w);
      } finally {
        keepEvidence(w);
        for (const hold of w.holds.values()) hold.release();
        await w.maws.cleanup().catch((error: unknown) => console.error('[sheet-maws-live] the app’s cleanup', error));
        await stub.close();
        log('teardown', { ok: true, spentUsd: stub.spentUsd(), forwarded: stub.requests.filter((r) => r.answered === 'forwarded').length });
        world = null;
        if (!cfg.keep) execFileSync('/bin/rm', ['-rf', s.root]);
      }
    },
    { scope: 'worker', timeout: 5 * 60_000 },
  ],
  w: async ({ worldW }, use) => use(worldW),
});
test.use({ trace: 'off', screenshot: 'off', video: 'off' });
test.describe.configure({ mode: 'default', timeout: 20 * 60_000 });

// ---- evidence -----------------------------------------------------------------------------------------------------------
function log(step: string, evidence: Record<string, unknown>): void {
  const out = world?.cfg.out ?? process.env.SHEET_LIVE_OUT;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  appendFileSync(join(out, 'steps.jsonl'), `${JSON.stringify({ at: new Date().toISOString(), step, ...evidence })}\n`);
}

/** One scene: its steps logged with what they read; a failure logged, with a picture of each window, and thrown. */
async function scene(w: World, name: string, body: (note: (step: string, evidence?: Record<string, unknown>) => void) => Promise<void>): Promise<void> {
  const note = (step: string, evidence: Record<string, unknown> = {}) => log(`${name}/${step}`, { ok: true, ...evidence });
  try {
    await body(note);
    log(name, { ok: true, spentUsd: w.stub.spentUsd() });
  } catch (error) {
    log(name, { ok: false, error: String(error).slice(0, 6_000) });
    for (const [n, page] of w.maws.app.windows().entries()) await page.screenshot({ path: join(w.cfg.out, `${name}-FAILED-${n}.png`) }).catch(() => undefined);
    throw error;
  }
}

function keepEvidence(w: World): void {
  try {
    const dir = join(w.cfg.out, 'sessions');
    mkdirSync(dir, { recursive: true });
    for (const sess of w.sessions.values()) {
      const journal = join(w.s.userData, 'engine-host', 'journal', sess.appId);
      if (existsSync(journal)) for (const file of readdirSync(journal)) copyFileSync(join(journal, file), join(dir, `${sess.scene}-${file}`));
      const rows = sess.sid === '' ? [] : transcriptRows(scratchOf(w), sess.sid);
      writeFileSync(join(dir, `${sess.scene}-transcript.jsonl`), rows.map((row) => JSON.stringify(row)).join('\n'));
    }
    writeFileSync(join(w.cfg.out, 'requests.jsonl'), w.stub.requests.map((r) => JSON.stringify({ n: r.n, at: r.at, main: r.main, answered: r.answered, folder: folderOf(r) === null ? null : basename(folderOf(r)!), forwarded: r.forwarded, error: r.error, last: lastUserText(r.body).slice(-2_000) })).join('\n'));
    if (existsSync(w.s.debug)) for (const file of readdirSync(w.s.debug)) copyFileSync(join(w.s.debug, file), join(dir, `debug-${file}`));
  } catch (error) {
    console.error('[sheet-maws-live] keeping the evidence', error);
  }
}

const versionOf = (bin: string) => spawnSync(bin, ['--version'], { encoding: 'utf8' }).stdout.trim();
const pluginVersion = (dir: string) => (JSON.parse(readFileSync(join(dir, '.claude-plugin/plugin.json'), 'utf8')) as { version: string }).version;
const scratchOf = (w: World): Scratch => ({ root: w.s.root, home: w.s.home, config: w.s.config, sminosHome: w.s.sminosHome, work: w.s.projects[8]!, envFile: join(w.s.root, 'env'), sminos: join(w.cfg.doperpowers, 'sminos/bin/sminos'), plugin: w.s.plugins.main });

// ---- reading -----------------------------------------------------------------------------------------------------------
const journal = (w: World, sess: Session): JournalRow[] => mawsJournal(w.s.userData, sess.appId);
const state = (w: World, sess: Session) => recordState(scratchOf(w), sess.sid);
const hasRecord = (w: World, sess: Session) => existsSync(join(w.s.sminosHome, 'sheet', sess.sid, 'state.json'));
const inbox = (w: World, sess: Session) => inboxLines(scratchOf(w), sess.sid);
const transcript = (w: World, sess: Session) => transcriptRows(scratchOf(w), sess.sid);
/** The requests the model was sent for a session's folder (its subagents' among them), in order. */
const requestsOf = (w: World, sess: Session) => w.stub.requests.filter((r) => folderOf(r) === sess.dir);
const subagent = (r: ModelRequest) => textsOf(messagesOf(r.body)[0]?.content).join('\n').includes('QSM-SUB');
const mainRequestsOf = (w: World, sess: Session) => requestsOf(w, sess).filter((r) => r.main && !subagent(r));
/** How many delivery blocks naming `key` the latest main request of the session holds in its history. */
function heldOnce(w: World, sess: Session, key: string): { count: number; message: number | null; request: number | null } {
  const last = mainRequestsOf(w, sess).at(-1);
  if (!last) return { count: 0, message: null, request: null };
  const blocks = deliveriesIn(last.body).filter((b) => b.keys.includes(key));
  return { count: blocks.length, message: blocks[0]?.message ?? null, request: last.n };
}
/** The message (by index) of a request's history that carries the ring's text. */
const ringMessage = (r: ModelRequest) => messagesOf(r.body).findIndex((m) => m.role === 'user' && textsOf(m.content).some((t) => t.includes(SHEET_RING)));
const status = async (w: World, sess: Session) => value(await invoke(w.page, 'session.status', { appSessionId: sess.appId }));
const record = async (w: World, sess: Session) => value(await invoke(w.page, 'session.get', { appSessionId: sess.appId }));

async function idle(w: World, sess: Session, ms = TURN_MS): Promise<void> {
  let calm: number | null = null;
  await until(`${sess.scene} idle`, ms, async () => {
    const st = await invoke(w.page, 'session.status', { appSessionId: sess.appId });
    if (!st.ok || st.value.process !== 'ready' || st.value.turn !== null) {
      calm = null;
      return false;
    }
    calm ??= Date.now();
    return Date.now() - calm >= 1_500;
  });
}
const noProcess = async (w: World, sess: Session) => {
  const rec = await invoke(w.page, 'session.get', { appSessionId: sess.appId });
  return rec.ok && rec.value !== null && rec.value.holder.kind === 'none';
};

// ---- acting --------------------------------------------------------------------------------------------------------------
/** A New chat in the scene's folder, its model the smallest, its first message typed and sent; the session once named. */
async function startSession(w: World, name: string, folder: number, prompt: string, opts: { mawsTools?: typeof FULL_MAWS_TOOL_SET; prestart?: boolean } = {}): Promise<Session> {
  const dir = w.s.projects[folder - 1]!;
  const { id } = await newChatTab(w.page, dir);
  value(await invoke(w.page, 'session.intent.patch', { appSessionId: id as AppSessionId, patch: { model: 'haiku', ...(opts.mawsTools && { mawsTools: opts.mawsTools }) } }));
  await composer(w.page).click();
  await w.page.keyboard.type(prompt);
  if (opts.prestart) await until(`${name}'s prestart`, 60_000, () => spawnRows(mawsJournal(w.s.userData, id)).length > 0);
  await w.page.keyboard.press('Enter');
  const sess: Session = { scene: name, dir, appId: id as AppSessionId, sid: '' };
  w.sessions.set(name, sess);
  await until(`${name}'s engine session`, 90_000, async () => {
    const rec = await invoke(w.page, 'session.get', { appSessionId: sess.appId });
    sess.sid = (rec.ok && rec.value?.engineSessionId) || '';
    return sess.sid !== '';
  });
  return sess;
}

/** The session in the main pane. */
async function show(w: World, sess: Session): Promise<void> {
  await (await sidebarRow(w.page, { appSessionId: sess.appId })).click();
  await expect(composer(w.page)).toBeVisible({ timeout: 15_000 });
}

/** A message the person types in the session's composer and sends. */
async function say(w: World, sess: Session, text: string): Promise<void> {
  await show(w, sess);
  await composer(w.page).click();
  await w.page.keyboard.type(text);
  await w.page.keyboard.press('Enter');
}

/** The session kept from the idle release (every session is, but the one a scene releases). */
const keep = async (w: World, sess: Session, kept: boolean) => value(await invoke(w.page, 'session.setKeep', { appSessionId: sess.appId, keep: kept }));

/** A release: the session's keep mark cleared and its tab closed, so the idle release takes it; answers once it exited. */
async function release(w: World, sess: Session): Promise<void> {
  await keep(w, sess, false);
  const tab = w.page.locator(`[data-chrome-tabs] [role="tab"][data-tab-id*="${sess.appId}"]`);
  for (const t of await tab.all()) await t.click({ button: 'middle' }).catch(() => undefined);
  await until(`${sess.scene} released`, 120_000, () => noProcess(w, sess));
}

/** The question's card in the side sheet, opened from its call's row in the session's transcript. */
async function openCard(w: World, sess: Session, id: string): Promise<void> {
  await show(w, sess);
  await w.page.locator('[data-region="main"]').getByRole('button', { name: SHEET_ROW.openName(id), exact: true }).last().click();
  await expect(cardOf(w.page, id), `the side sheet at ${id}`).toBeFocused({ timeout: 15_000 });
}

/** An answer sent in the side sheet: the option picked by label, a note typed if given, Send; answers its inbox line. */
async function answerInSheet(w: World, sess: Session, id: string, pick: string, note?: string): Promise<Record<string, unknown>> {
  await openCard(w, sess, id);
  await cardOf(w.page, id).getByRole('radio', { name: pick, exact: true }).click();
  if (note !== undefined) await sheetTool(w.page).getByRole('textbox', { name: SHEET_WORDS.answerName(id), exact: true }).fill(note);
  const before = inbox(w, sess).length;
  await sheetTool(w.page).getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
  return until(`${id}'s answer line`, 30_000, () => inbox(w, sess).slice(before).find((l) => l.kind === 'answer' && l.id === id) ?? null);
}

/** `sminos` from a shell, the run's homes in its environment, answering its output. */
function sminos(w: World, args: string[], input?: string): { status: number | null; stdout: string; stderr: string } {
  const env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: w.s.home, CLAUDE_CONFIG_DIR: w.s.config, SMINOS_HOME: w.s.sminosHome, LANG: process.env.LANG ?? 'en_US.UTF-8' };
  const r = spawnSync(join(w.cfg.doperpowers, 'sminos/bin/sminos'), args, { cwd: w.s.root, env, input, encoding: 'utf8', timeout: 60_000 });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

/** `engine.sheetOwed`, told as the spine's teller tells it, from a client of machine.sock; answers `held`. */
async function tellOwed(w: World, sessions: { appSessionId: AppSessionId; main: string[]; rest: string[] }[]): Promise<string[]> {
  const reached = await reachMachine(daemonPaths(w.s.userData), { build: 'sheet-maws-live' });
  if (!reached.ok) throw new Error(`machine.sock: ${reached.state}: ${reached.why}`);
  try {
    const answer = await reached.link.request('engine.sheetOwed', { sessions });
    if (!answer.ok) throw new Error(`engine.sheetOwed: ${answer.error.code}: ${answer.error.message}`);
    return (answer.value as { held: string[] }).held;
  } finally {
    reached.link.close();
  }
}

/** The profile's engine host process (its pid), or null while none runs. */
function enginePid(w: World): number | null {
  const p = processesNaming(w.s.userData).find((proc) => /engine-host/.test(proc.command.split(' ')[0] ?? '') || proc.command.includes('engine-host.js'));
  return p?.pid ?? null;
}
async function killDaemon(w: World): Promise<void> {
  for (const p of processesNaming(join(w.s.userData, 'mawsd'))) {
    try {
      process.kill(p.pid, 'SIGTERM');
    } catch {
      // gone
    }
  }
  await until('mawsd ended', 30_000, () => processesNaming(join(w.s.userData, 'mawsd')).length === 0);
}

/** Every main transcript row of the session in front whose kind is `kind` and whose text holds `text`. */
const rowsWith = (w: World, kind: string, text: string) => w.page.locator(`[data-region="main"] .transcript-row[data-kind="${kind}"]`).filter({ hasText: text });

/** The row line of question `id`, whichever call's row holds it, or ''. */
async function lineFor(page: Page, id: string): Promise<string> {
  for (const row of await sheetRows(page).all()) {
    const line = (await rowLines(row)).find((text) => text.startsWith(`${id} | `));
    if (line !== undefined) return line;
  }
  return '';
}

/** The side column's strip: its tabs' words and which is active. */
async function sideStrip(page: Page): Promise<{ tabs: string[]; active: string[] }> {
  const strip = page.locator('[data-region="panel"] [data-side-strip]');
  return { tabs: await strip.locator('[role="tab"]').allTextContents(), active: await strip.locator('[role="tab"][aria-selected="true"]').allTextContents() };
}

const counts = (w: World, sess: Session) => ({ rings: ringRows(journal(w, sess)).length, requests: requestsOf(w, sess).length, spawns: spawnRows(journal(w, sess)).length });
const keyOf = (line: Record<string, unknown>) => String(line.key);
const newKey = () => `cli-${Math.random().toString(16).slice(2, 10)}${Date.now().toString(16).slice(-8)}`;

function need(w: World, name: string): Session {
  const sess = w.sessions.get(name);
  if (!sess) throw new Error(`this scene needs scene ${name}'s session, which this worker has not run`);
  return sess;
}

// ===========================================================================================================================
// The scenes, in Concrete Steps' order. A: 1 to 6 (and 17's channel); each later scene a session of its own.
// ===========================================================================================================================

test('scene 1: a new Default chat, prestarted, asks two questions on its sheet; nothing opens (A.a, A.o, A.p)', async ({ w }) => {
  await scene(w, 's1', async (note) => {
    const before = await sideStrip(w.page);
    const a = await startSession(w, 'A', 1, 'QSM-S1 Put two questions on your sheet.', { prestart: true });
    await until('the call of two', TURN_MS, () => state(w, a).questions.length === 2 || null);
    await idle(w, a);
    await keep(w, a, true);
    const rows = journal(w, a);
    const spawn = spawnRows(rows).at(-1)!;
    expect(spawn.envKeys, 'the spawn row names MAWS_QUESTION_SHEET').toContain('MAWS_QUESTION_SHEET');
    const settings = settingsOfSpawn(spawn) as { env?: Record<string, string> } | null;
    expect(settings?.env?.SMINOS_HOME, 'the settings name the scratch sminos home').toBe(w.s.sminosHome);
    expect(metaRows(rows, 'prestart').some((r) => r.frame.phase === 'revealed'), 'Send took the prestarted engine').toBe(true);
    expect(state(w, a).questions.map((x) => x.id), 'state.json under the scratch sminos home holds q1 and q2').toEqual(['q1', 'q2']);
    expect(await sideStrip(w.page), 'the side column as it was').toEqual(before);
    await expect(sheetTool(w.page), 'nothing opened by itself').toHaveCount(0);
    const row = sheetRows(w.page).last();
    await expect.poll(() => rowLines(row), { timeout: 15_000, message: 'one line per question, each with Open' }).toEqual([`q1 | Route | ${Q.route.question} | Open`, `q2 | Winter | ${Q.winter.question} | Open`]);
    await expect((await sidebarRow(w.page, { appSessionId: a.appId })).getByRole('img', { name: WAITING }), 'the session’s row reads Question waiting').toBeVisible({ timeout: 15_000 });
    note('asserted', { envKeys: spawn.envKeys?.filter((k) => /SHEET|SMINOS/.test(k)), settingsHome: settings?.env?.SMINOS_HOME === w.s.sminosHome ? '<scratch>/s' : settings?.env?.SMINOS_HOME, adopted: true, questions: ['q1', 'q2'], lines: await rowLines(row) });
  });
});

test('scene 2: q1 answered in the side sheet of the idle session: one ring carries it once; the plain sentence is the person’s (A.b, A.t)', async ({ w }) => {
  await scene(w, 's2', async (note) => {
    const a = need(w, 'A');
    const NOTE = 'Start with the pier, please.';
    const line = await answerInSheet(w, a, 'q1', 'Isle Pier', NOTE);
    await until('q1 delivered', TURN_MS, () => state(w, a).closed.q1?.deliveredAt !== undefined);
    await idle(w, a);
    const rows = journal(w, a);
    expect(ringRows(rows), 'one sheet_ring row').toHaveLength(1);
    const held = heldOnce(w, a, keyOf(line));
    expect(held.count, 'the history holds q1’s envelope once').toBe(1);
    const last = mainRequestsOf(w, a).at(-1)!;
    expect(held.message, 'in the same message as the ring’s sentence').toBe(ringMessage(last));
    const carrier = textsOf(messagesOf(last.body)[held.message!]!.content).join('\n');
    for (const words of [Q.route.question, 'Isle Pier', NOTE]) expect(carrier, `the envelope holds ${words}`).toContain(words);
    expect(state(w, a).pending.some((p) => p.id === 'q1'), 'q1 left pending').toBe(false);
    expect(inbox(w, a).some((l) => l.kind === 'delivered'), 'the inbox holds no delivered line').toBe(false);
    await show(w, a);
    await expect(rowsWith(w, 'user', SHEET_SENTENCE), 'no message of the person’s for the ring').toHaveCount(0);
    await expect(rowsWith(w, 'notice', 'q1').or(rowsWith(w, 'notice', SHEET_ROW.ring)).first(), 'the sheet’s line').toBeVisible({ timeout: 15_000 });
    await expect.poll(() => lineFor(w.page, 'q1'), { timeout: 15_000, message: 'the line is the receipt' }).toBe(`q1 | Route | ${SHEET_ROW.arrow} Isle Pier`);
    note('the ring', { ring: ringRows(rows)[0], key: keyOf(line), request: held.request, message: held.message, receipt: await lineFor(w.page, 'q1') });

    // the sentence itself, as the person's message, alone and then beside an image, nothing being ready
    const drops = ringLines(w.s, a.sid).filter((l) => l.includes('dropped')).length;
    const n = mainRequestsOf(w, a).length;
    await say(w, a, SHEET_SENTENCE);
    await until('the sentence’s request', TURN_MS, () => mainRequestsOf(w, a).length > n || null);
    await idle(w, a);
    const sent = value(await invoke(w.page, 'session.send', { appSessionId: a.appId, content: [{ type: 'text', text: SHEET_SENTENCE }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG_1PX } }] as never }));
    await until('the image’s request', TURN_MS, () => mainRequestsOf(w, a).length > n + 1 || null);
    await idle(w, a);
    expect(ringLines(w.s, a.sid).filter((l) => l.includes('dropped')), 'the mod dropped neither').toHaveLength(drops);
    const [plain, imaged] = mainRequestsOf(w, a).slice(n, n + 2);
    expect(lastUserText(plain!.body).trim().endsWith(SHEET_SENTENCE), 'the request holds the sentence as the person’s message').toBe(true);
    const lastContent = messagesOf(imaged!.body).filter((m) => m.role === 'user').at(-1)!.content as { type: string }[];
    expect(lastContent.some((b) => b.type === 'image'), 'the image with the second').toBe(true);
    await show(w, a);
    await expect(rowsWith(w, 'user', SHEET_SENTENCE), 'drawn as theirs').toHaveCount(2, { timeout: 15_000 });
    note('the person’s sentence', { requests: [plain!.n, imaged!.n], sent: sent.disposition, drops: 0 });
  });
});

test('scene 3: q2 through the real command: applied, closed, applied again, too-late; a cancelled queued answer starts nothing (A.d)', async ({ w }) => {
  await scene(w, 's3', async (note) => {
    const a = need(w, 'A');
    const [k1, k2, k3] = [newKey(), newKey(), newKey()];
    const lines = [
      { v: 1, key: k1, kind: 'answer', id: 'q2', revision: 1, picks: ['Keep them'], by: 'cli' },
      { v: 1, key: k2, kind: 'answer', id: 'q2', revision: 1, picks: ['Drop them'], by: 'cli' },
      { v: 1, key: k1, kind: 'answer', id: 'q2', revision: 1, picks: ['Keep them'], by: 'cli' },
      { v: 1, key: k3, kind: 'retract', target: k2, by: 'cli' },
    ];
    const put = sminos(w, ['sheet', 'put', '--session', a.sid], lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
    expect(put.status, `sheet put: ${put.stderr}`).toBe(0);
    const results = (JSON.parse(put.stdout) as { results: { key: string; state: string }[] }).results;
    expect(results.map((r) => r.state), 'the door’s verdicts').toEqual(['applied', 'closed', 'applied', 'too-late']);
    await until('q2 delivered', TURN_MS, () => state(w, a).closed.q2?.deliveredAt !== undefined);
    await idle(w, a);
    expect(heldOnce(w, a, k1).count, 'q2 once, with the first answer').toBe(1);
    expect(heldOnce(w, a, k2).count, 'the refused one never').toBe(0);
    const block = deliveriesIn(mainRequestsOf(w, a).at(-1)!.body).find((b) => b.keys.includes(k1))!;
    expect(block.answered.find((x) => x.id === 'q2')?.picks, 'the first answer’s pick').toEqual([1]);
    note('q2', { verdicts: results.map((r) => r.state), delivered: state(w, a).closed.q2?.deliveredAt !== undefined });

    // a session with no process, one question open: an answer and its retract, both queued
    const b = await startSession(w, 'B', 2, 'QSM-S3B Put one question on your sheet.');
    await until('B asked', TURN_MS, () => (hasRecord(w, b) && state(w, b).questions.length === 1) || null);
    await idle(w, b);
    value(await invoke(w.page, 'session.stop', { appSessionId: b.appId, reason: 'stop' }));
    await until('B has no process', 60_000, () => noProcess(w, b));
    const spawns = counts(w, b).spawns;
    const k4 = newKey();
    const queued = sminos(w, ['sheet', 'put', '--session', b.sid], `${JSON.stringify({ v: 1, key: k4, kind: 'answer', id: 'q1', revision: 1, picks: ['Write one'], by: 'cli' })}\n${JSON.stringify({ v: 1, key: newKey(), kind: 'retract', target: k4, by: 'cli' })}\n`);
    expect(queued.status, `sheet put: ${queued.stderr}`).toBe(0);
    expect((JSON.parse(queued.stdout) as { results: { state: string }[] }).results.map((r) => r.state), 'both queued').toEqual(['queued', 'queued']);
    // the spine has read the record (its model shows both lines), and the teller has had its pass
    await until('the spine read the queued lines', 30_000, async () => {
      const read = await invoke(w.page, 'sheet.read', { session: b.sid });
      return read.ok && (read.value.model?.sent ?? []).length >= 2;
    });
    await w.page.waitForTimeout(8_000); // past the teller's pass and its first retry (5 s): a start would have been made
    expect(counts(w, b).spawns, 'not started').toBe(spawns);
    expect(await noProcess(w, b), 'still no process').toBe(true);
    // its next start: nothing delivered for that question
    const n = requestsOf(w, b).length;
    await say(w, b, 'QSM-S3B-NEXT go on.');
    await until('B’s start answered', TURN_MS, () => mainRequestsOf(w, b).length > 0 && requestsOf(w, b).length > n || null);
    await idle(w, b);
    expect(requestsOf(w, b).slice(n).flatMap((r) => deliveriesIn(r.body)).filter((d) => d.keys.includes(k4) || d.answered.some((x) => x.id === 'q1')), 'nothing delivered for that question').toEqual([]);
    note('B', { spawnsBeforeStart: spawns, deliveredForQ1: 0 });
  });
});

test('scene 4: q3 dismissed in the side sheet rings nothing; it rides "go on" once (A.j)', async ({ w }) => {
  await scene(w, 's4', async (note) => {
    const a = need(w, 'A');
    const n = mainRequestsOf(w, a).length;
    await say(w, a, 'QSM-S4 Put one more question on your sheet.');
    await until('q3 asked', TURN_MS, () => state(w, a).questions.some((x) => x.id === 'q3') || null);
    await idle(w, a);
    expect(mainRequestsOf(w, a).length).toBeGreaterThan(n);
    await openCard(w, a, 'q3');
    const inboxBefore = inbox(w, a).length;
    await cardOf(w.page, 'q3').getByRole('button', { name: SHEET_WORDS.dismiss, exact: true }).click();
    if (!inbox(w, a).slice(inboxBefore).some((l) => l.kind === 'dismiss')) await sheetTool(w.page).getByRole('button', { name: /^Send/ }).click().catch(() => undefined);
    await until('the dismissal pending', 30_000, () => (state(w, a).pending as { id: string; kind?: string }[]).some((p) => p.id === 'q3') || null);
    const at = counts(w, a);
    await say(w, a, 'QSM-S4-GO go on.');
    await until('go on’s request', TURN_MS, () => requestsOf(w, a).length > at.requests || null);
    expect(counts(w, a).rings, 'no ring between the dismissal and go on').toBe(at.rings);
    await idle(w, a);
    const goOn = mainRequestsOf(w, a).filter((r) => lastUserText(r.body).includes('QSM-S4-GO')).at(-1)!;
    const dismissals = deliveriesIn(goOn.body).filter((d) => d.dismissed.includes('q3'));
    expect(dismissals, 'the dismissal once').toHaveLength(1);
    expect(dismissals[0]!.message, 'as context on that message').toBe(messagesOf(goOn.body).length - 1);
    note('q3', { ringsBetween: 0, requestsBetween: 0, request: goOn.n });
  });
});

test('scene 5: q4 asked, then a release: the session has no process while q4 is open (A.q)', async ({ w }) => {
  await scene(w, 's5', async (note) => {
    const a = need(w, 'A');
    await say(w, a, 'QSM-S5 Put a question on your sheet.');
    await until('q4 asked', TURN_MS, () => state(w, a).questions.some((x) => x.id === 'q4') || null);
    await idle(w, a);
    await release(w, a);
    expect(await noProcess(w, a), 'no process').toBe(true);
    const st = state(w, a);
    expect(st.closed.q4, 'q4 open').toBeUndefined();
    note('released', { holder: (await record(w, a))?.holder.kind, q4Open: true });
  });
});

test('scene 6: q4 answered in the app starts the released session with nothing sent; one ring carries it, marked (A.c)', async ({ w }) => {
  await scene(w, 's6', async (note) => {
    const a = need(w, 'A');
    const before = counts(w, a);
    const outsBefore = outUsers(journal(w, a)).length;
    const line = await answerInSheet(w, a, 'q4', 'Friday');
    await until('A started', 120_000, async () => counts(w, a).spawns > before.spawns && !(await noProcess(w, a)));
    await until('q4 delivered', TURN_MS, () => state(w, a).closed.q4?.deliveredAt !== undefined);
    await idle(w, a);
    await keep(w, a, true);
    const rows = journal(w, a);
    const outs = outUsers(rows).slice(outsBefore);
    expect(outs.map((o) => o.text), 'nothing sent but one ring').toEqual([SHEET_RING]);
    expect(ringRows(rows).length - before.rings, 'one ring after it is ready').toBe(1);
    const held = heldOnce(w, a, keyOf(line));
    expect(held.count, 'q4 once').toBe(1);
    const carrier = textsOf(messagesOf(mainRequestsOf(w, a).at(-1)!.body)[held.message!]!.content).join('\n');
    expect(carrier, 'marked as answered while the session was stopped').toContain('while this session was stopped');
    note('q4', { spawns: counts(w, a).spawns - before.spawns, outs: outs.length, request: held.request });
  });
});

test('scene 7a: a parked host woken by one answer from the command line: started, one ring, once; mawsd again delivers nothing more (A.c)', async ({ w }) => {
  await scene(w, 's7a', async (note) => {
    const c = await startSession(w, 'C', 3, 'QSM-S7A Put a question on your sheet.');
    await until('C asked', TURN_MS, () => (hasRecord(w, c) && state(w, c).questions.length === 1) || null);
    await idle(w, c);
    // the keeper: a client of machine.sock holds mawsd as an owner's unit daemon is held, so it stays while no app is there
    const keeper = await reachMachine(daemonPaths(w.s.userData), { build: 'sheet-maws-live-keeper' });
    if (!keeper.ok) throw new Error(`machine.sock: ${keeper.state}: ${keeper.why}`);
    try {
      const engine = (await status(w, c)).pid!;
      const host = enginePid(w);
      expect(host, 'the engine host runs').not.toBeNull();
      const before = counts(w, c);
      for (const sess of w.sessions.values()) if (sess !== c) await invoke(w.page, 'session.stop', { appSessionId: sess.appId, reason: 'stop' }).catch(() => undefined);
      process.kill(engine, 'SIGKILL');
      process.kill(host!, 'SIGKILL');
      await w.maws.app.close();
      await until('the host parked', 120_000, () => enginePid(w) === null && processesNaming(w.s.projects[2]!).length === 0);
      await new Promise((resolve) => setTimeout(resolve, IDLE_MS + 2_000));
      expect(enginePid(w), 'the host stays parked with nothing owed').toBeNull();
      const answered = sminos(w, ['sheet', 'answer', '--session', c.sid, 'q1', '--pick', 'Red Line']);
      expect(answered.status, `sheet answer: ${answered.stderr}`).toBe(0);
      const key = (JSON.parse(answered.stdout) as { results: { key: string }[] }).results[0]!.key;
      await until('the host started', 120_000, () => enginePid(w) !== null);
      await until('C delivered', TURN_MS, () => state(w, c).closed.q1?.deliveredAt !== undefined);
      await until('C’s ring turn done', TURN_MS, () => outUsers(journal(w, c)).length > 0 && metaRows(journal(w, c), 'spawn').length > before.spawns || null);
      const rows = journal(w, c);
      expect(ringRows(rows).length - before.rings, 'one ring').toBe(1);
      expect(outUsers(rows).slice(-1).map((o) => o.text), 'nothing sent but the ring').toEqual([SHEET_RING]);
      await until('the ring’s request', TURN_MS, () => heldOnce(w, c, key).count > 0 || null);
      expect(heldOnce(w, c, key).count, 'once').toBe(1);
      note('woken', { hostBefore: host, hostAfter: enginePid(w), key, spawns: spawnRows(rows).length - before.spawns });
      // mawsd again, nothing new: the session started once more at most, nothing more delivered
      const after = counts(w, c);
      await w.relaunch({ killDaemon: true });
      await w.page.waitForTimeout(15_000); // the new spine's first passes
      expect(counts(w, c).spawns - after.spawns, 'started once more at most').toBeLessThanOrEqual(1);
      expect(heldOnce(w, c, key).count, 'nothing more delivered: the history still holds it once').toBe(1);
      expect(ringRows(journal(w, c)).length, 'no second ring').toBe(after.rings);
      note('mawsd again', { spawns: counts(w, c).spawns - after.spawns, rings: ringRows(journal(w, c)).length - after.rings });
    } finally {
      keeper.link.close();
    }
  });
});

test('scene 7b: a dead subagent’s question answered starts its session under the running host with nothing sent; one ring names the asker (A.c)', async ({ w }) => {
  await scene(w, 's7b', async (note) => {
    const alive = await startSession(w, 'D', 4, 'QSM-S9H Say ready.');
    await idle(w, alive);
    await keep(w, alive, true);
    const e = await startSession(w, 'E', 5, 'QSM-S7B Start a subagent that asks.');
    await until('the subagent asked', TURN_MS, () => (hasRecord(w, e) && state(w, e).questions.length === 1) || null);
    await until('the subagent waits', TURN_MS, () => requestsOf(w, e).some((r) => JSON.stringify(messagesOf(r.body).at(-1)?.content ?? '').includes('toolu_sub7b_ask')) || null);
    await keep(w, e, true);
    const host = enginePid(w);
    const queueBefore = value(await invoke(w.page, 'session.queue.list', { appSessionId: e.appId }));
    const before = counts(w, e);
    process.kill((await status(w, e)).pid!, 'SIGKILL');
    await until('E has no process', 60_000, () => noProcess(w, e));
    const id = state(w, e).questions[0]!.id;
    const line = await answerInSheet(w, e, id, 'Pier Two');
    await until('E delivered', TURN_MS, () => state(w, e).closed[id]?.deliveredAt !== undefined);
    await idle(w, e);
    const rows = journal(w, e);
    expect(enginePid(w), 'under the host that was already running').toBe(host);
    expect(ringRows(rows).length - before.rings, 'one ring').toBe(1);
    expect(outUsers(rows).slice(-1).map((o) => o.text), 'nothing sent but the ring').toEqual([SHEET_RING]);
    const held = heldOnce(w, e, keyOf(line));
    expect(held.count, 'once').toBe(1);
    const carrier = textsOf(messagesOf(mainRequestsOf(w, e).at(-1)!.body)[held.message!]!.content).join('\n');
    expect(carrier, 'named as the subagent’s, which has ended').toMatch(/from the subagent asker .*which has ended/);
    expect(value(await invoke(w.page, 'session.queue.list', { appSessionId: e.appId })).entries, 'its retained messages as they were').toEqual(queueBefore.entries);
    note('E', { host, key: keyOf(line), request: held.request });
  });
});

test('scene 8a: an answer on a tool result rings nothing; a Stop at the ring’s start, a dismissal, then "go on" (A.e, A.f)', async ({ w }) => {
  await scene(w, 's8a', async (note) => {
    const f = await startSession(w, 'F', 6, 'QSM-S8A Ask, then wait.');
    await until('q6 asked and the wait running', TURN_MS, () => requestsOf(w, f).some((r) => JSON.stringify(messagesOf(r.body).at(-1)?.content ?? '').includes('toolu_s8a_ask6')) || null);
    await keep(w, f, true);
    const ringsAt = counts(w, f).rings;
    const l6 = await answerInSheet(w, f, 'q6', 'Retry');
    await until('q6 applied', 30_000, () => state(w, f).pending.some((p) => p.key === keyOf(l6)) || null);
    writeFileSync(gateOf('s8a'), '');
    await until('q7 and q8 asked', TURN_MS, () => state(w, f).questions.length === 3 || null);
    await idle(w, f);
    expect(counts(w, f).rings, 'no ring for q6').toBe(ringsAt);
    const onResult = requestsOf(w, f).find((r) => JSON.stringify(messagesOf(r.body).at(-1)?.content ?? '').includes('toolu_s8a_wait'))!;
    expect(deliveriesIn(onResult.body).filter((d) => d.keys.includes(keyOf(l6))), 'q6 once, on the wait’s result').toHaveLength(1);
    // q7 answered; the ring's turn held at the model; Stop as soon as it starts
    w.holds.set('ring:F', { release: () => undefined, asked: false });
    const l7 = await answerInSheet(w, f, 'q7', 'UTC');
    await until('the ring’s turn started', 60_000, () => w.holds.get('ring:F')!.asked || null);
    value(await invoke(w.page, 'session.interrupt', { appSessionId: f.appId, cancelEngineQueued: false, holdEngineQueued: true }));
    await idle(w, f);
    w.holds.get('ring:F')!.release();
    w.holds.delete('ring:F');
    const atStop = counts(w, f);
    // q8 dismissed; then go on
    await openCard(w, f, 'q8');
    await cardOf(w.page, 'q8').getByRole('button', { name: SHEET_WORDS.dismiss, exact: true }).click();
    await until('the dismissal pending', 30_000, () => state(w, f).pending.some((p) => p.id === 'q8') || null);
    expect(counts(w, f), 'no ring and no request between the Stop and go on').toEqual(atStop);
    await say(w, f, 'QSM-S8A-GO go on.');
    await until('go on’s turn', TURN_MS, () => requestsOf(w, f).length > atStop.requests || null);
    await idle(w, f);
    const goOn = mainRequestsOf(w, f).filter((r) => lastUserText(r.body).includes('QSM-S8A-GO')).at(-1)!;
    const q7 = deliveriesIn(goOn.body).filter((d) => d.keys.includes(keyOf(l7)));
    expect(q7, 'q7 once: in the stopped turn or with go on, never both').toHaveLength(1);
    expect(deliveriesIn(goOn.body).filter((d) => d.dismissed.includes('q8')), 'go on carries the dismissal').toHaveLength(1);
    note('F', { q6Request: onResult.n, q7Message: q7[0]!.message, goOn: goOn.n, ringsAfterStop: 0 });
  });
});

test('scene 8b: an answer in an open turn, the table told, a Stop and a release: nothing until "go on", which carries it once (A.f)', async ({ w }) => {
  await scene(w, 's8b', async (note) => {
    w.holds.set('s8b', { release: () => undefined, asked: false });
    const g = await startSession(w, 'G', 7, 'QSM-S8B Ask, then think.');
    await until('the turn held after the ask', TURN_MS, () => w.holds.get('s8b')!.asked || null);
    await keep(w, g, true);
    const line = await answerInSheet(w, g, 'q1', 'Cache it');
    await until('q1 applied', 30_000, () => state(w, g).pending.some((p) => p.key === keyOf(line)) || null);
    expect(ringRows(journal(w, g)), 'no ring: a turn is open').toHaveLength(0);
    await tellOwed(w, [{ appSessionId: g.appId, main: [keyOf(line)], rest: [] }]);
    value(await invoke(w.page, 'session.interrupt', { appSessionId: g.appId, cancelEngineQueued: false, holdEngineQueued: true }));
    w.holds.get('s8b')!.release();
    await idle(w, g);
    const atStop = counts(w, g);
    await release(w, g);
    await w.page.waitForTimeout(8_000); // past the teller's pass on the released session
    expect(counts(w, g), 'no ring, no request and no launch between the Stop and go on, the release included').toEqual(atStop);
    await say(w, g, 'QSM-S8B-GO go on.');
    await until('go on’s turn', TURN_MS, () => requestsOf(w, g).length > atStop.requests || null);
    await idle(w, g);
    await keep(w, g, true);
    expect(heldOnce(w, g, keyOf(line)).count, 'the answer once').toBe(1);
    note('G', { key: keyOf(line), spawns: counts(w, g).spawns - atStop.spawns });
  });
});

test('scene 9: rings that find nothing are dropped, leave nothing, and wait; after a /clear, landed and pending (A.e, A.g)', async ({ w }) => {
  await scene(w, 's9', async (note) => {
    const twoDropped = async (sess: Session, label: string) => {
      const rings0 = ringRows(journal(w, sess)).length;
      const drops0 = ringLines(w.s, sess.sid).filter((l) => l.includes('dropped')).length;
      const requests0 = requestsOf(w, sess).length;
      const table = [{ appSessionId: sess.appId, main: ['cli-nokey00000000'], rest: [] }];
      await until(`${label}: two rings`, 120_000, async () => {
        await tellOwed(w, table);
        return ringRows(journal(w, sess)).length - rings0 >= 2;
      });
      await tellOwed(w, []);
      const rows = journal(w, sess);
      const rings = ringRows(rows).slice(rings0, rings0 + 2);
      await until(`${label}: both dropped`, 30_000, () => ringLines(w.s, sess.sid).filter((l) => l.includes('dropped')).length - drops0 >= 2 || null);
      expect(requestsOf(w, sess).length, `${label}: no request`).toBe(requestsOf(w, sess).slice(0, requests0).length);
      const completed = (uuid: string) => rows.find((r) => r.direction === 'in' && r.frame.type === 'command_lifecycle' && r.frame.command_uuid === uuid && r.frame.state === 'completed');
      const written = (uuid: string) => rows.find((r) => r.direction === 'out' && r.frame.uuid === uuid);
      const gap = Date.parse(written(rings[1]!)!.at!) - Date.parse(completed(rings[0]!)!.at!);
      expect(gap, `${label}: the second no sooner than two seconds after the first’s end`).toBeGreaterThanOrEqual(2_000);
      await show(w, sess);
      await expect(rowsWith(w, 'user', SHEET_SENTENCE), `${label}: no row live`).toHaveCount(0);
      await expect(rowsWith(w, 'notice', SHEET_RING_DROP), `${label}: no notice live`).toHaveCount(0);
      await w.page.reload();
      await show(w, sess);
      await expect(rowsWith(w, 'user', SHEET_SENTENCE), `${label}: no row after a reload`).toHaveCount(0);
      await expect(rowsWith(w, 'notice', 'Prompt dropped'), `${label}: no notice after a reload`).toHaveCount(0);
      expect((await record(w, sess))?.unread, `${label}: no unread mark`).toBe(false);
      return { rings, gapMs: gap };
    };
    const h = await startSession(w, 'H', 8, 'QSM-S9H Say ready.');
    await idle(w, h);
    await keep(w, h, true);
    note('nothing pending', await twoDropped(h, 'nothing pending'));

    // landed, then /clear: F's q6 landed in scene 8a
    const f = need(w, 'F');
    const oldSid = f.sid;
    const landedKey = (state(w, f).closed.q6 as { key?: string }).key!;
    await say(w, f, '/clear');
    await until('F’s new conversation', 60_000, async () => {
      const rec = await record(w, f);
      return rec?.engineSessionId !== oldSid && rec?.engineSessionId != null;
    });
    await until('the old record gone', 30_000, () => !existsSync(join(w.s.sminosHome, 'sheet', oldSid, 'state.json')));
    f.sid = (await record(w, f))!.engineSessionId!;
    await idle(w, f);
    note('landed, cleared', await twoDropped(f, 'landed'));
    const oldRows = transcriptRows(scratchOf(w), oldSid);
    expect(oldRows.filter((r) => JSON.stringify(r).includes(landedKey) && r.type === 'attachment').length, 'once in the conversation that asked').toBe(1);
    expect(JSON.stringify(transcript(w, f)).includes(landedKey), 'not in the new one').toBe(false);

    // pending, then /clear: I's answer held by a Stop
    w.holds.set('s9i', { release: () => undefined, asked: false });
    const i = await startSession(w, 'I', 9, 'QSM-S9I Ask, then think.');
    await until('I held after the ask', TURN_MS, () => w.holds.get('s9i')!.asked || null);
    const line = await answerInSheet(w, i, 'q1', 'JSON');
    await until('I’s answer applied', 30_000, () => state(w, i).pending.some((p) => p.key === keyOf(line)) || null);
    value(await invoke(w.page, 'session.interrupt', { appSessionId: i.appId, cancelEngineQueued: false, holdEngineQueued: true }));
    w.holds.get('s9i')!.release();
    await idle(w, i);
    await keep(w, i, true);
    const iOld = i.sid;
    await say(w, i, '/clear');
    await until('I’s new conversation', 60_000, async () => (await record(w, i))?.engineSessionId !== iOld);
    await until('I’s old record gone', 30_000, () => !existsSync(join(w.s.sminosHome, 'sheet', iOld, 'state.json')));
    i.sid = (await record(w, i))!.engineSessionId!;
    await idle(w, i);
    note('pending, cleared', await twoDropped(i, 'pending'));
    expect(requestsOf(w, i).flatMap((r) => deliveriesIn(r.body)).filter((d) => d.keys.includes(keyOf(line))), 'the pending one in neither').toEqual([]);
  });
});

test('scene 10: a terminal session answered while closed, resumed in MAWS with its stored tool maws: launched with the sheet, the answer once (A.h)', async ({ w }) => {
  await scene(w, 's10', async (note) => {
    const dir = w.s.projects[9]!;
    // the terminal: C3's driver's setup, its model the stand-in, its homes the run's
    const env: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: 'en_US.UTF-8', TERM: 'xterm-256color', HOME: w.s.home, CLAUDE_CONFIG_DIR: w.s.config, SMINOS_HOME: w.s.sminosHome, CLAUDE_CODE_ENABLE_FUNCTION_HOOKS: '1', SMINOS_QUESTION_SHEET: '1', DISABLE_AUTOUPDATER: '1', ANTHROPIC_BASE_URL: w.stub.url, ANTHROPIC_AUTH_TOKEN: 'stand-in' };
    const envFile = join(w.s.root, 'env');
    writeFileSync(envFile, Object.entries(env).map(([k, v]) => `export ${k}='${v.replaceAll("'", `'\\''`)}'\n`).join(''), { mode: 0o600 });
    const cfg: LiveConfig = { doperpowers: w.cfg.doperpowers, out: w.cfg.out, claude: w.cfg.engine, model: 'haiku', gateway: {}, keep: false };
    const terminals = new Terminals(cfg, { ...scratchOf(w), work: dir, envFile, plugin: w.s.plugins.main });
    let sid = '';
    try {
      ({ sid } = await terminals.open('t10'));
      await terminals.say('t10', 'QSM-S10 Put a question on your sheet.');
      const t: Session = { scene: 'T', dir, appId: '' as AppSessionId, sid };
      await until('the terminal asked', TURN_MS, () => (hasRecord(w, t) && state(w, t).questions.length === 1) || null, () => terminals.pane('t10'));
      terminals.close('t10');
      await until('the terminal’s process gone', 30_000, () => !processesNaming(dir).some((p) => p.command.includes('claude') || p.command.includes(basename(w.cfg.engine))));
    } finally {
      await terminals.closeAll();
    }
    const answered = sminos(w, ['sheet', 'answer', '--session', sid, 'q1', '--pick', 'No header']);
    expect(answered.status, `sheet answer: ${answered.stderr}`).toBe(0);
    const key = (JSON.parse(answered.stdout) as { results: { key: string; state: string }[] }).results[0]!;
    expect(key.state, 'queued').toBe('queued');
    let appId = '';
    await until('the terminal’s session listed', 60_000, async () => {
      appId = value(await invoke(w.page, 'session.list', {})).sessions.find((r) => r.engineSessionId === sid)?.appId ?? '';
      return appId !== '';
    });
    const t: Session = { scene: 'T', dir, appId: appId as AppSessionId, sid };
    w.sessions.set('T', t);
    await w.page.waitForTimeout(8_000); // the teller's pass after the answer: a terminal ran it last, so no start
    expect(spawnRows(journal(w, t)), 'no launch before the person resumes it').toHaveLength(0);
    const storedBefore = (await record(w, t))?.mawsTools;
    await say(w, t, 'QSM-S10-GO go on.');
    await until('the answer delivered', TURN_MS, () => state(w, t).closed.q1?.deliveredAt !== undefined);
    await idle(w, t);
    const spawn = spawnRows(journal(w, t))[0]!;
    expect((spawn.mawsTools as { question?: string } | undefined)?.question, 'the launch’s set has question engine').toBe('engine');
    expect(spawn.envKeys, 'a sheet launch').toContain('MAWS_QUESTION_SHEET');
    expect((await record(w, t))?.mawsTools, 'the record’s stored set unchanged').toEqual(storedBefore);
    const tools = ((mainRequestsOf(w, t).at(-1)!.body.tools as { name: string }[] | undefined) ?? []).map((x) => x.name);
    expect(tools, 'no ask').not.toContain('mcp__maws__ask');
    expect(heldOnce(w, t, key.key).count, 'the answer once').toBe(1);
    note('T', { spawnMawsTools: spawn.mawsTools, stored: storedBefore ?? null, key: key.key });
  });
});

test('scene 11: a running subagent gets its answer directly; an ended one’s answer arrives by a ring naming it (A.i, A.r)', async ({ w }) => {
  await scene(w, 's11', async (note) => {
    const j = await startSession(w, 'J', 11, 'QSM-S11A Start the first asker.');
    const subA = () => requestsOf(w, j).filter((r) => textsOf(messagesOf(r.body)[0]?.content).join('').includes('QSM-SUB11A'));
    await until('A asked and waits', TURN_MS, () => subA().some((r) => JSON.stringify(messagesOf(r.body).at(-1)?.content ?? '').includes('toolu_sub11a_ask')) || null);
    await keep(w, j, true);
    const ringsAt = counts(w, j).rings;
    const qa = state(w, j).questions[0]!.id;
    const la = await answerInSheet(w, j, qa, 'Quay B');
    await until('A’s answer sent to it', 60_000, () => state(w, j).closed[qa]?.deliveredAt !== undefined || null);
    writeFileSync(gateOf('s11'), '');
    await until('A done and its turn ended', TURN_MS, () => requestsOf(w, j).some((r) => !subagent(r) && JSON.stringify(r.body).includes('SUB 11A DONE')) || null);
    await idle(w, j);
    expect(subA().at(-1)!.raw.includes(keyOf(la)), 'the first answer in the subagent’s history').toBe(true);
    expect(mainRequestsOf(w, j).some((r) => r.raw.includes(keyOf(la))), 'and in none of the main conversation’s').toBe(false);
    expect(counts(w, j).rings, 'no ring for it').toBe(ringsAt);
    await say(w, j, 'QSM-S11B Start the second asker.');
    await until('B asked', TURN_MS, () => state(w, j).questions.length === 2 || null);
    await until('B done and its turn ended', TURN_MS, () => requestsOf(w, j).some((r) => !subagent(r) && JSON.stringify(r.body).includes('SUB 11B DONE')) || null);
    await idle(w, j);
    const notices = (mainRequestsOf(w, j).at(-1)!.raw.match(/ended with questions? still open/g) ?? []).length;
    expect(notices, 'the ended subagent’s notice once').toBe(1);
    const qb = state(w, j).questions[1]!.id;
    const lb = await answerInSheet(w, j, qb, 'Berth B');
    await until('B’s answer delivered', TURN_MS, () => state(w, j).closed[qb]?.deliveredAt !== undefined);
    await idle(w, j);
    expect(counts(w, j).rings - ringsAt, 'the second arrives by a ring').toBe(1);
    const held = heldOnce(w, j, keyOf(lb));
    expect(held.count).toBe(1);
    const carrier = textsOf(messagesOf(mainRequestsOf(w, j).at(-1)!.body)[held.message!]!.content).join('\n');
    expect(carrier, 'its envelope names the asker and holds the question').toMatch(/from the subagent asker B/);
    expect(carrier).toContain(Q.sub2.question);
    note('J', { first: keyOf(la), second: keyOf(lb), notices });
  });
});

/** A real-model scene: the session's requests go on to the gateway; the reply after the ring names the second label only. */
async function replyAfterRing(w: World, sess: Session, ringsBefore: number): Promise<string> {
  await until('the ring’s reply', TURN_MS, () => ringRows(journal(w, sess)).length > ringsBefore || null);
  await idle(w, sess);
  const rows = journal(w, sess);
  const ring = ringRows(rows).at(-1)!;
  const at = rows.findIndex((r) => r.direction === 'out' && r.frame.uuid === ring);
  return rows.slice(at).filter((r) => r.direction === 'in' && r.frame.type === 'assistant' && (r.frame.parent_tool_use_id ?? null) === null).map((r) => textsOf((r.frame.message as { content?: unknown }).content).join('\n')).join('\n');
}

test('scene 12: real model: after a compaction it names the option the person picked (A.k)', async ({ w }) => {
  await scene(w, 's12', async (note) => {
    const LABELS = ['Harbour', 'Lighthouse', 'Quarry'];
    w.real.add(w.s.projects[11]!);
    const k = await startSession(w, 'K', 12, `Put exactly one question on your question sheet with ${SHEET_TOOL}: "Which landmark should the timetable cover first?", with three options labelled ${LABELS.join(', ')}. Then stop. When the human's answer reaches you, reply with only the label they picked.`);
    await until('K asked', TURN_MS, () => (hasRecord(w, k) && state(w, k).questions.length >= 1) || null);
    await idle(w, k);
    await keep(w, k, true);
    note('asked', { spentUsd: w.stub.spentUsd(), options: state(w, k).questions[0]!.options?.map((o) => o.label) });
    await say(w, k, '/compact');
    await until('the compaction', TURN_MS, () => transcript(w, k).some((r) => (r as { subtype?: string; type?: string }).subtype === 'compact_boundary' || JSON.stringify(r).includes('compact_boundary')) || null);
    await idle(w, k);
    const id = state(w, k).questions[0]!.id;
    const second = state(w, k).questions[0]!.options![1]!.label;
    const ringsBefore = ringRows(journal(w, k)).length;
    await answerInSheet(w, k, id, second);
    const reply = await replyAfterRing(w, k, ringsBefore);
    const others = state(w, k).questions[0]!.options!.map((o) => o.label).filter((l) => l !== second);
    expect(reply, 'the reply holds the second option’s label').toContain(second);
    for (const other of others) expect(reply, `and not ${other}`).not.toContain(other);
    note('answered', { reply: reply.slice(0, 400), second, spentUsd: w.stub.spentUsd() });
  });
});

test('scene 13: real model: an ended subagent’s question, answered, one ring; the main agent names the option picked (A.k)', async ({ w }) => {
  await scene(w, 's13', async (note) => {
    const LABELS = ['Copper', 'Marble', 'Willow'];
    w.real.add(w.s.projects[12]!);
    const l = await startSession(w, 'L', 13, `Use the Agent tool to start one subagent whose task is: put exactly one question on the question sheet with ${SHEET_TOOL}: "Which stone should the station sign use?", with three options labelled ${LABELS.join(', ')}, and then finish at once. Do not ask it yourself. When the human's answer reaches you, reply with only the label they picked.`);
    await until('the subagent asked', TURN_MS, () => (hasRecord(w, l) && state(w, l).questions.length >= 1) || null);
    await until('the subagent’s completion turn ended', TURN_MS, () => metaRows(journal(w, l), 'spawn').length > 0 && journal(w, l).some((r) => r.direction === 'in' && r.frame.type === 'system' && r.frame.subtype === 'task_notification') || null);
    await idle(w, l);
    await keep(w, l, true);
    const question = state(w, l).questions[0]!;
    const second = question.options![1]!.label;
    const ringsBefore = ringRows(journal(w, l)).length;
    await answerInSheet(w, l, question.id, second);
    const reply = await replyAfterRing(w, l, ringsBefore);
    expect(ringRows(journal(w, l)).length - ringsBefore, 'one ring').toBe(1);
    expect(reply).toContain(second);
    for (const other of question.options!.map((o) => o.label).filter((x) => x !== second)) expect(reply, `not ${other}`).not.toContain(other);
    note('answered', { reply: reply.slice(0, 400), second, spentUsd: w.stub.spentUsd() });
  });
});

test('scene 14: a host handover between a ring and its landing: the answer once (A.e)', async ({ w }) => {
  await scene(w, 's14', async (note) => {
    const m = await startSession(w, 'M', 14, 'QSM-S14 Put a question on your sheet.');
    await until('M asked', TURN_MS, () => (hasRecord(w, m) && state(w, m).questions.length === 1) || null);
    await idle(w, m);
    await keep(w, m, true);
    w.holds.set('ring:M', { release: () => undefined, asked: false });
    const line = await answerInSheet(w, m, 'q1', 'Hide them');
    await until('the ring’s turn at the model', 60_000, () => w.holds.get('ring:M')!.asked || null);
    const restarted = mawsdCli(w, ['restart', '--engine-host']);
    expect(restarted.status, `mawsd restart --engine-host: ${restarted.stdout}${restarted.stderr}`).toBe(0);
    w.holds.get('ring:M')!.release();
    w.holds.delete('ring:M');
    await until('q1 delivered', TURN_MS, () => state(w, m).closed.q1?.deliveredAt !== undefined);
    await idle(w, m);
    const rows = journal(w, m);
    expect(metaRows(rows, 'host_detach').length, 'host_detach').toBeGreaterThan(0);
    expect(metaRows(rows, 'host_attach').length, 'host_attach').toBeGreaterThan(0);
    expect(heldOnce(w, m, keyOf(line)).count, 'the answer once').toBe(1);
    expect(state(w, m).pending.some((p) => p.key === keyOf(line)), 'q1 left pending').toBe(false);
    note('M', { handover: restarted.stdout.trim(), key: keyOf(line) });
  });
});

function mawsdCli(w: World, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const electron = join(REPO_ROOT, 'node_modules', 'electron', 'dist', readFileSync(join(REPO_ROOT, 'node_modules', 'electron', 'path.txt'), 'utf8').trim());
  const r = spawnSync(electron, ['--disable-sigusr1', join(REPO_ROOT, 'out', 'main', 'mawsd.js'), ...args, '--profile', w.s.userData], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', MAWS_E2E: '1' }, encoding: 'utf8', timeout: 150_000, argv0: 'mawsd' });
  return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

test('scene 15: a session the person stopped is started by its answer; an archived one is not (A.c)', async ({ w }) => {
  await scene(w, 's15', async (note) => {
    const n = await startSession(w, 'N', 15, 'QSM-S15N Put a question on your sheet.');
    await until('N asked', TURN_MS, () => (hasRecord(w, n) && state(w, n).questions.length === 1) || null);
    await idle(w, n);
    value(await invoke(w.page, 'session.stop', { appSessionId: n.appId, reason: 'stop' }));
    await until('N has no process', 60_000, () => noProcess(w, n));
    const before = counts(w, n);
    const line = await answerInSheet(w, n, 'q1', 'Include');
    await until('N delivered', TURN_MS, () => state(w, n).closed.q1?.deliveredAt !== undefined);
    await idle(w, n);
    await keep(w, n, true);
    expect(counts(w, n).spawns - before.spawns, 'started once').toBe(1);
    expect(heldOnce(w, n, keyOf(line)).count, 'once').toBe(1);
    const o = await startSession(w, 'O', 16, 'QSM-S15O Put a question on your sheet.');
    await until('O asked', TURN_MS, () => (hasRecord(w, o) && state(w, o).questions.length === 1) || null);
    await idle(w, o);
    const archived = value(await invoke(w.page, 'session.archive', { appSessionId: o.appId }));
    await until('O has no process', 60_000, () => noProcess(w, o));
    const oBefore = counts(w, o);
    const answered = sminos(w, ['sheet', 'answer', '--session', o.sid, 'q1', '--pick', 'Removed']);
    expect(answered.status, `sheet answer: ${answered.stderr}`).toBe(0);
    await w.page.waitForTimeout(8_000); // the teller's pass after the answer
    expect(counts(w, o).spawns, 'the archived one is not started').toBe(oBefore.spawns);
    expect(inbox(w, o).some((l) => l.kind === 'answer'), 'its answer queued').toBe(true);
    expect(state(w, o).closed.q1, 'and not applied').toBeUndefined();
    note('N and O', { nSpawns: 1, archived, oSpawns: 0 });
  });
});

test('scene 16: under a sminos that does not know the form: the built-in asks, no record; a resumed session with an answer pending is not rung (A.l)', async ({ w }) => {
  await scene(w, 's16', async (note) => {
    // the resumed one first made under M1's plugin: an answer applied in an open turn, then the process killed
    w.holds.set('s16q', { release: () => undefined, asked: false });
    const qs = await startSession(w, 'Q', 18, 'QSM-S16Q Ask, then think.');
    await until('Q held after the ask', TURN_MS, () => w.holds.get('s16q')!.asked || null);
    const line = await answerInSheet(w, qs, 'q1', 'Grey');
    await until('Q’s answer applied', 30_000, () => state(w, qs).pending.some((p) => p.key === keyOf(line)) || null);
    writeFileSync(w.s.pluginFile, w.s.plugins.old);
    try {
      const before = counts(w, qs);
      process.kill((await status(w, qs)).pid!, 'SIGKILL');
      w.holds.get('s16q')!.release();
      await until('Q resumed by the teller', 120_000, async () => counts(w, qs).spawns > before.spawns && !(await noProcess(w, qs)));
      await until('its mcp_status noted', 60_000, () => journal(w, qs).some((r) => r.direction === 'in' && JSON.stringify(r.frame).includes('mcpServers')) || null);
      await w.page.waitForTimeout(8_000); // past the ringer's first recheck
      expect(ringRows(journal(w, qs)).length, 'no ring').toBe(before.rings);
      expect(state(w, qs).pending.some((p) => p.key === keyOf(line)), 'the answer still pending').toBe(true);
      note('Q', { spawns: counts(w, qs).spawns - before.spawns, rings: 0 });
      // a new Default session under the old plugin: the built-in, no record
      const p = await startSession(w, 'P', 17, 'QSM-S16P Ask with your own tool.');
      await show(w, p);
      const form = w.page.locator('[data-region="main"] .transcript-row[data-kind="question"]').getByRole('group', { name: 'Question' });
      await expect(form, 'the question asked in its call’s row as today').toBeVisible({ timeout: TURN_MS });
      const tools = ((mainRequestsOf(w, p).at(-1)!.body.tools as { name: string; input_schema?: { properties?: Record<string, unknown> } }[] | undefined) ?? []);
      expect(tools.map((t) => t.name), 'the engine’s built-in').toContain('AskUserQuestion');
      expect(tools.map((t) => t.name), 'no sheet schema').not.toContain(SHEET_TOOL);
      await form.getByRole('radio', { name: 'West' }).click();
      await form.getByRole('button', { name: /^Submit/ }).click();
      await idle(w, p);
      expect(existsSync(join(w.s.sminosHome, 'sheet', p.sid, 'state.json')), 'no record').toBe(false);
      note('P', { tools: tools.map((t) => t.name).filter((n) => n.includes('AskUserQuestion')) });
    } finally {
      writeFileSync(w.s.pluginFile, w.s.plugins.main);
    }
  });
});

test('scene 17: the channel shows q1 and its outcome once; a session set to MAWS still asks with ask (A.m, A.n)', async ({ w }) => {
  await scene(w, 's17', async (note) => {
    const a = need(w, 'A');
    const project = (await record(w, a))!.projectId!;
    const history = value(await invoke(w.page, 'channel.history', { project }));
    const forQ1 = history.entries.filter((e) => JSON.stringify(e).includes(`/sheet/${a.sid}/q1`));
    expect(forQ1.map((e) => (e as { kind?: string }).kind).sort(), 'one question entry and one answered entry for q1').toEqual(['answered', 'question']);
    const r = await startSession(w, 'R', 19, 'QSM-S17 Ask with MAWS’s ask.', { mawsTools: FULL_MAWS_TOOL_SET });
    await show(w, r);
    const form = w.page.locator('[data-region="main"] section.transcript-ask').last().locator('.transcript-ask-form [data-hover-ask]');
    await expect(form, 'the ask in its form').toBeVisible({ timeout: TURN_MS });
    const tools = ((mainRequestsOf(w, r).at(-1)!.body.tools as { name: string }[] | undefined) ?? []).map((t) => t.name);
    expect(tools, 'the maws session’s tools hold ask').toContain('mcp__maws__ask');
    const spawn = spawnRows(journal(w, r)).at(-1)!;
    expect(spawn.envKeys, 'neither variable').not.toContain('MAWS_QUESTION_SHEET');
    expect((settingsOfSpawn(spawn) as { env?: Record<string, string> } | null)?.env?.SMINOS_HOME, 'no sminos home in its settings').toBeUndefined();
    await form.getByRole('radio', { name: 'Yes' }).click();
    await form.getByRole('button', { name: 'Submit', exact: true }).click();
    await until('the ask answered', TURN_MS, () => metaRows(journal(w, r), 'maws_ask_answered').length > 0 || requestsOf(w, r).some((x) => JSON.stringify(messagesOf(x.body).at(-1)?.content ?? '').includes('toolu_s17_ask')) || null);
    await idle(w, r);
    note('channel and ask', { q1Entries: forQ1.map((e) => (e as { kind?: string }).kind), askAnswered: true });
  });
});

// spend accounting (the plan's cap), for the report: what the forwarded requests cost by their own usage numbers
export const spendOf = (stub: ModelStub) => stub.requests.filter((r) => r.forwarded).map((r) => ({ n: r.n, model: r.forwarded!.servedBy, usage: r.forwarded!.usage, usd: r.forwarded!.usage ? costOf(r.forwarded!.usage, REAL_PRICE) : 0 }));
void SHEET_MARK;
