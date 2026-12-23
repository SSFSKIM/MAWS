// What a release costs (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16; Design §3, "What a release
// costs, measured before M14 is built"), on the pinned engine e2e/prestart-engine.spec.ts runs (e2e/support/real-engine.ts)
// with the start a person's engine has there: a scratch user configuration with the same three SessionStart hooks of
// 200 ms, and two stdio MCP servers of its own (e2e/support/connector-mcp-server.mjs, `alpha` and `beta`), since the order
// of a tool list is the likeliest thing to break a request's prefix. It spends nothing: the Messages API is the loopback
// stand-in (e2e/support/model-stub.ts), which keeps every request's body.
//
// For a transcript of 1 MB and one of 100 MB (test/support/load-transcript.ts: a long session compacted again and again,
// the same context after its last compaction at both sizes), one launch each:
//   - the session is opened from its sidebar row and a turn played (its engine resumes the transcript), then a second
//     turn with no release, the control: what a live turn repeats of the prefix;
//   - five times: the session is left, so nobody attends it, and the product's own idle release stops its engine
//     (src/engine-host/idle-release.ts, its idle time set short by MAWS_E2E_SUPERVISOR_IDLE_MS, and M14's attention
//     grace by MAWS_E2E_ATTENTION_GRACE_MS, since the session was shown in the focused window until it was left;
//     the journal's exit row reads `idle`); the row is opened again, a prompt typed and sent from the composer, and
//     Send to the first painted row of the reply timed in the page (e2e/support/prestart-measure.ts's stamps), the resumed launch's spawn to its
//     initialize row read from its journal by the real-profile reading's own rule (scripts/resume-times.mjs), a lower
//     bound on launch to ready, which no journal row marks;
//   - each resume's first request against the last request before the release, block by block in the cache's order up
//     to the new user message, with each block's size and its own marker's lifetime, and how each server's tools reach
//     the model before and after (test/support/release-cost.ts: listed, deferred, named or absent); each size's live
//     control turn is read the same way beside its runs, and each resumed request's own cache markers against the live
//     control's follow-up's, place by place relative to the request.
// Recorded with no bound: the medians, the per-request block readings (sizes and lifetimes, no content, so a verdict can
// be recomputed), the controls and the verdict Design §3 asks for, in the log, as an annotation and in
// test-results/release-cost.json. Asserted: both servers answered `initialize` and `tools/list` before any release and
// again on every resume, and every run released, resumed with its three hooks run, and painted its reply. How the tools
// reach the model is recorded, never asserted: the pinned engine may defer them behind tool search, and then the tool
// list's order, the likeliest break, is not exercised, which the record says.
//
// In the measured group e2e:prestart-engine (its script sets MAWS_PRESTART_ENGINE_PERF=1 and the foreground), whose gate
// job provisions the pinned engine.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchOf } from '../scripts/resume-times.mjs';
import { machineLoad } from '../test/support/latency-budget';
import { markerOf } from '../test/support/latency-engine';
import { writeLoadTranscript, type LoadTranscript } from '../test/support/load-transcript';
import { markerHookCommand, publicText } from '../test/support/prestart-latency';
import { cacheMarkers, comparePrefix, prefixAt, releaseCostVerdict, summarizeSize, toolVisibility, turnRequest, type CacheMarker, type PrefixReading, type ReleaseRun, type Visibility } from '../test/support/release-cost';
import { invoke, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { startModelStub, textTurn, type ModelStub } from './support/model-stub';
import { composer } from './support/prestart';
import { inFront, installStamps, stampsOf } from './support/prestart-measure';
import { killScratchProcesses } from './support/processes';
import { realEngine } from './support/real-engine';
import { sidebarRow } from './support/sidebar';

test.skip(process.env.MAWS_PRESTART_ENGINE_PERF !== '1', 'what a release costs runs under pnpm e2e:prestart-engine (MAWS_PRESTART_ENGINE_PERF=1)');
test.describe.configure({ timeout: 40 * 60_000 });

const SIZES = [{ label: '1 MB', bytes: 1 << 20 }, { label: '100 MB', bytes: 100 << 20 }] as const;
const RESUMES = 5;
const TAIL_BYTES = 400_000; // the context after the last compaction, at both sizes: about 100k tokens, a working session's
const IDLE_MS = 3_000; // the release's idle time here; the product's default, which the verdict weighs, is DEFAULT_IDLE_MS
const ATTENTION_GRACE_MS = 1_000; // M14 (DL-16): a session attended until it is left is due no sooner than this after; 2 min in the product
const DEFAULT_IDLE_MS = 15 * 60_000; // Design §3: `supervisor.idleExitMinutes`' default once M14 lands
const PAINT_MS = 180_000;
const TURN_MS = 120_000;
const RELEASE_MS = IDLE_MS + 90_000;
const PROMPT = 'Run the next part of the build and report what changed';
const SERVER = join(REPO_ROOT, 'e2e/support/connector-mcp-server.mjs');
const SERVERS = { alpha: ['lookup', 'summarize'], beta: ['annotate', 'search'] };
const TOOL_NAMES = Object.entries(SERVERS).flatMap(([server, tools]) => tools.map((tool) => `mcp__${server}__${tool}`)); // the engine's naming of an MCP tool

// The same three SessionStart hooks of 200 ms as e2e/prestart-engine.spec.ts, each writing its marker once its sleep ended
const HOOK_NUMBERS = [1, 2, 3];
const hookMarker = (dir: string, n: number) => join(dir, `session-start-hook-${n}.done`);
const hooksIn = (dir: string) => HOOK_NUMBERS.map((n) => ({ type: 'command', command: markerHookCommand(hookMarker(dir, n)) }));

// A turn's prompt carries its number, which the stand-in's reply marks (⟦t<k>:1⟧) and the requests are found by
const tagOf = (k: number) => `⟨${k}⟩`;
let turn = 0; // the turn being played, numbered across both sizes, so every reply's marker and every prompt's tag is its own

type Seen = Record<string, Visibility>;
// Two requests compared: the prefix reading, each request's markers and how each MCP tool reaches the model in each
interface Comparison {
  prefix: PrefixReading;
  markers: { before: CacheMarker[]; after: CacheMarker[] };
  tools: { before: Seen; after: Seen };
  toolOrderExercised: boolean; // an MCP tool sat in the earlier request's tool list itself, so its order could break the prefix
}
interface Run {
  k: number;
  sendToPaintMs: number | null;
  firstKeyToPaintMs: number | null;
  firstKeyToSendMs: number | null;
  launchToInitializeMs: number | null; // spawn to initialize: a lower bound on launch to ready, which the journal does not record
  compared: Comparison | null;
  serversUp: ServerCalls | null; // each server's `initialize` and `tools/list` over this resume
  error: string | null;
}
interface SizeRecord {
  label: string;
  transcript: LoadTranscript | null;
  control: Comparison | null;
  runs: Run[];
  error: string | null; // what stopped the series before its five runs
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
type Row = { direction?: string; frame?: { event?: string; reason?: unknown } };
const rowsOf = (file: string): Row[] => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line) as Row]; } catch { return []; } }) : []);
const status = async (page: Page, id: string) => value(await invoke(page, 'session.status', { appSessionId: id as never }));
const record = async (page: Page, engineSessionId: string) => value(await invoke(page, 'session.list', { includeArchived: true })).sessions.find((r) => r.engineSessionId === engineSessionId) ?? null;
// Each server's `initialize` and `tools/list` requests in the servers' shared log: the server up and its tools asked for
type ServerCalls = Record<string, { initialize: number; toolsList: number }>;
function serverCalls(log: string): ServerCalls {
  const rows = (existsSync(log) ? readFileSync(log, 'utf8').split('\n') : []).flatMap((line) => { try { return [JSON.parse(line) as { server?: string; method?: string | null }]; } catch { return []; } });
  return Object.fromEntries(Object.keys(SERVERS).map((name) => [name, { initialize: rows.filter((r) => r.server === name && r.method === 'initialize').length, toolsList: rows.filter((r) => r.server === name && r.method === 'tools/list').length }]));
}
const since = (now: ServerCalls, then: ServerCalls): ServerCalls => Object.fromEntries(Object.entries(now).map(([name, c]) => [name, { initialize: c.initialize - (then[name]?.initialize ?? 0), toolsList: c.toolsList - (then[name]?.toolsList ?? 0) }]));
const down = (calls: ServerCalls) => Object.entries(calls).flatMap(([name, c]) => [...(c.initialize < 1 ? [`${name} answered no initialize`] : []), ...(c.toolsList < 1 ? [`${name} was asked no tools/list`] : [])]);

// The session's row opened in a tab, its composer in front
async function openTab(page: Page, id: string): Promise<void> {
  const row = await sidebarRow(page, { appSessionId: id });
  await row.click();
  await expect(composer(page)).toBeVisible({ timeout: 60_000 });
}

// A prompt typed into the composer and sent, and the turn waited out: the stand-in has its request and the session is
// ready with no turn. With `timed`, the page's stamps are installed first and Send to the reply's first painted row read.
// The untimed first turn lets a trust question through, as a person would.
type Timed = { sendToPaintMs: number; firstKeyToPaintMs: number; firstKeyToSendMs: number };
async function playTurn(maws: MawsLaunch, stub: ModelStub, id: string, k: number, opts: { timed: boolean; label: string }): Promise<Timed | null> {
  const { page } = maws;
  turn = k;
  await page.mouse.move(700, 20); // no hover card over the transcript
  if (opts.timed) {
    await inFront(maws, opts.label);
    await installStamps(page, markerOf(k, 1).trim());
  }
  await composer(page).click();
  await page.keyboard.type(`${PROMPT} ${tagOf(k)}`);
  await page.keyboard.press('Enter');
  let timed: Timed | null = null;
  if (opts.timed) {
    const left = new Error(`${opts.label}: the premise failed: the window left the front during the run, so its frames are not the reply's`);
    try {
      await expect.poll(async () => (await stampsOf(page)).paintAt, { timeout: PAINT_MS, message: `${opts.label}: the reply's first row painted` }).not.toBeNull();
    } catch (error) {
      throw (await stampsOf(page)).leftFront ? left : error;
    }
    const stamps = await stampsOf(page);
    if (stamps.leftFront) throw left;
    timed = { sendToPaintMs: stamps.paintAt! - stamps.sendAt!, firstKeyToPaintMs: stamps.paintAt! - stamps.firstKeyAt!, firstKeyToSendMs: stamps.sendAt! - stamps.firstKeyAt! };
  }
  const trust = page.getByRole('group', { name: 'Trust this folder?' });
  await expect.poll(async () => {
    if (!opts.timed && (await trust.isVisible().catch(() => false))) await trust.getByRole('button', { name: 'Trust and start' }).click();
    if (turnRequest(stub.requests, tagOf(k), { after: 0 }) === null) return 'not yet asked';
    const s = await status(page, id).catch(() => null);
    return s === null ? 'no status' : `${s.process}/${s.turn === null ? 'idle' : 'turn'}`;
  }, { timeout: TURN_MS, message: `${opts.label}: the turn ended` }).toBe('ready/idle');
  return timed;
}

// The session left (Close on its own chat goes back to the session shown before, here to none), so nobody attends it, and
// the product's idle release stops its engine: the launch's journal ends with an exit row whose reason is `idle`
async function release({ app, page }: MawsLaunch, id: string, label: string): Promise<void> {
  const { journalPath } = await status(page, id);
  const chat = page.locator(`[data-region="main"] [data-composer$="/${id}"]:visible`);
  await expect(chat, `${label}: the session's chat`).toHaveCount(1);
  await menu(app, 'tab.close');
  await expect(chat).toHaveCount(0);
  await expect.poll(() => rowsOf(journalPath).find((r) => r.direction === 'meta' && r.frame?.event === 'exit')?.frame?.reason ?? null, { timeout: RELEASE_MS, message: `${label}: the engine was released as idle` }).toBe('idle');
}

function compare(stub: ModelStub, previous: number, k: number, split: number, label: string): Comparison {
  const before = turnRequest(stub.requests, tagOf(previous), { before: split });
  const after = turnRequest(stub.requests, tagOf(k), { after: split });
  if (before === null || after === null) throw new Error(`${label}: the stand-in kept no ${before === null ? `turn ${previous} request before the stop` : `turn ${k} request after the resume`}`);
  return {
    prefix: comparePrefix(before.body, after.body),
    markers: { before: cacheMarkers(before.body), after: cacheMarkers(after.body) },
    tools: { before: toolVisibility(before.body, TOOL_NAMES), after: toolVisibility(after.body, TOOL_NAMES) },
    toolOrderExercised: TOOL_NAMES.some((name) => toolListOf(before.body).includes(name)),
  };
}
const toolListOf = (body: Record<string, unknown>) => (Array.isArray(body.tools) ? body.tools : []).map((t: { name?: unknown }) => t?.name);
const unseen = (tools: Seen) => Object.entries(tools).filter(([, how]) => how === 'absent').map(([name]) => name);
const seenWords = (tools: Seen) => [...new Set(Object.values(tools))].map((how) => `${Object.values(tools).filter((h) => h === how).length} ${how}`).join(', ');

async function measureSize(size: (typeof SIZES)[number], stub: ModelStub, roots: string[], open: (text: string) => string): Promise<SizeRecord> {
  const out: SizeRecord = { label: size.label, transcript: null, control: null, runs: [], error: null };
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-rel-')));
  roots.push(root);
  const userData = join(root, 'ud');
  const hooks = join(root, 'hooks');
  const serverLog = join(root, 'mcp-calls.jsonl');
  mkdirSync(userData);
  mkdirSync(hooks);
  const engineSessionId = randomUUID();
  let maws: MawsLaunch | null = null;
  try {
    maws = await launchMaws({
      userData,
      realEngine: { projects: 1 },
      defaultRoute: 'gateway',
      env: { MAWS_RELAY_URL: stub.url, MAWS_E2E_SUPERVISOR_IDLE_MS: String(IDLE_MS), MAWS_E2E_ATTENTION_GRACE_MS: String(ATTENTION_GRACE_MS) },
      prepare: ({ claudeConfigDir }) => {
        writeFileSync(join(claudeConfigDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' }, hooks: { SessionStart: [{ hooks: hooksIn(hooks) }] } }, null, 2)}\n`);
        // the two servers at user scope, beside the trust the Discover scratch already wrote
        const global = join(claudeConfigDir, '.claude.json');
        const servers = Object.fromEntries(Object.entries(SERVERS).map(([name, tools]) => [name, { type: 'stdio', command: process.execPath, args: [SERVER, '--id', name, '--log', serverLog, '--tools', JSON.stringify(tools)] }]));
        writeFileSync(global, `${JSON.stringify({ ...(JSON.parse(readFileSync(global, 'utf8')) as object), mcpServers: servers }, null, 2)}\n`);
        const project = realpathSync(join(userData, 'project-a'));
        const dir = join(claudeConfigDir, 'projects', project.replace(/[^a-zA-Z0-9]/g, '-'));
        mkdirSync(dir, { recursive: true });
        out.transcript = writeLoadTranscript(join(dir, `${engineSessionId}.jsonl`), { sessionId: engineSessionId, cwd: project, title: `Release cost: a ${size.label} session`, bytes: size.bytes, tailBytes: TAIL_BYTES });
      },
    });
    const { page } = maws;
    let id = '';
    await expect.poll(async () => (id = (await record(page, engineSessionId))?.appId ?? ''), { timeout: 120_000, message: `${size.label}: the transcript is listed` }).not.toBe('');
    await openTab(page, id);
    // the first turn resumes the transcript; the second, with no release, is the control
    const first = turn + 1;
    await playTurn(maws, stub, id, first, { timed: false, label: `${size.label} first turn` });
    const split = stub.requests.length;
    await playTurn(maws, stub, id, first + 1, { timed: false, label: `${size.label} control turn` });
    // the premise: both servers up, their tools asked for, before any release
    const notUp = down(serverCalls(serverLog));
    if (notUp.length > 0) throw new Error(`${size.label}: the premise failed before any release: ${notUp.join('; ')}`);
    out.control = compare(stub, first, first + 1, split, `${size.label} control`);
    for (let i = 1; i <= RESUMES; i++) {
      const k = turn + 1;
      const label = `${size.label} resume ${i}`;
      const run: Run = { k: i, sendToPaintMs: null, firstKeyToPaintMs: null, firstKeyToSendMs: null, launchToInitializeMs: null, compared: null, serversUp: null, error: null };
      out.runs.push(run);
      try {
        await release(maws, id, label);
        const stopAt = stub.requests.length;
        const callsBefore = serverCalls(serverLog);
        for (const n of HOOK_NUMBERS) rmSync(hookMarker(hooks, n), { force: true });
        await openTab(page, id);
        const timed = (await playTurn(maws, stub, id, k, { timed: true, label }))!;
        run.sendToPaintMs = timed.sendToPaintMs;
        run.firstKeyToPaintMs = timed.firstKeyToPaintMs;
        run.firstKeyToSendMs = timed.firstKeyToSendMs;
        const launch = launchOf(rowsOf((await status(page, id)).journalPath));
        if (launch === null || !launch.resume) throw new Error(`${label}: the launch after the release did not resume the transcript`);
        run.launchToInitializeMs = launch.initializeMs;
        run.serversUp = since(serverCalls(serverLog), callsBefore);
        const notUp = down(run.serversUp);
        if (notUp.length > 0) throw new Error(`${label}: on the resume ${notUp.join('; ')}`);
        const missingHooks = HOOK_NUMBERS.filter((n) => !existsSync(hookMarker(hooks, n)));
        if (missingHooks.length > 0) throw new Error(`${label}: SessionStart hook ${missingHooks.join(', ')} of 3 did not run on the resume`);
        run.compared = compare(stub, k - 1, k, stopAt, label);
      } catch (error) {
        run.error = open(message(error));
      }
      console.log(`[release-cost] ${label}: ${runLine(run)}`);
      if (run.error !== null) break; // a run that did not release or resume leaves the session where the next one cannot start
    }
  } catch (error) {
    out.error = open(message(error));
    console.log(`[release-cost] ${size.label}: the series stopped: ${out.error.split('\n')[0]}`);
  } finally {
    try {
      await maws?.cleanup();
    } catch (error) {
      out.error ??= open(`its teardown failed: ${message(error)}`);
    }
    await killScratchProcesses(root, []).catch((error: unknown) => void (out.error ??= open(`its scratch processes could not be cleared: ${message(error)}`)));
    rmSync(root, { recursive: true, force: true });
  }
  return out;
}

const ms = (n: number | null) => (n === null ? 'none' : `${Math.round(n)} ms`);
// A comparison in a few words: where it first differs, the earlier request's markers live and lapsed `idleMs` later (a
// resume's: the default idle time; a live turn's: none) and the bytes of that still-live prefix the later one no longer
// shares, and how the MCP tools reach the model
function comparisonLine(c: Comparison | null, idleMs: number): string {
  if (c === null) return 'not compared';
  const live = prefixAt(c.prefix, idleMs);
  const gone = unseen(c.tools.after).filter((name) => !unseen(c.tools.before).includes(name));
  const prefix = c.prefix.identical ? 'identical' : `differs at ${c.prefix.firstDifference} (${c.prefix.differences.length} blocks)`;
  const markers = `${live.liveMarkers} live and ${live.lapsedMarkers} lapsed markers (${[...new Set(c.markers.before.map((m) => m.ttl))].join(', ') || 'none'})`;
  const tools = `MCP tools ${seenWords(c.tools.before)}${c.toolOrderExercised ? '' : ', tool order not exercised'}`;
  return `prefix ${prefix}, ${markers}, ${live.notSharedBytes} bytes of still-live prefix no longer shared, ${tools}${gone.length === 0 ? '' : `, ${gone.join(', ')} no longer reach the model`}`;
}
// Whether any comparison of the size had an MCP tool in the tool list itself, where its order could break the prefix
function orderWords(size: SizeRecord): string {
  const comparisons = [size.control, ...size.runs.map((r) => r.compared)].filter((c): c is Comparison => c !== null);
  const exercised = comparisons.filter((c) => c.toolOrderExercised).length;
  return exercised === 0 ? 'the tool list\'s order not exercised (no tool of either fixture server was listed)' : `the tool list's order exercised in ${exercised} of ${comparisons.length} comparisons`;
}
const runLine = (run: Run) => `Send to first row ${ms(run.sendToPaintMs)} (first key to first row ${ms(run.firstKeyToPaintMs)}), spawn to initialize ${ms(run.launchToInitializeMs)}, ${comparisonLine(run.compared, DEFAULT_IDLE_MS)}${run.error === null ? '' : `; failed: ${run.error.split('\n')[0]}`}`;

test('what a release costs: Send to first row after an idle release, and what the resume re-sends, on the pinned engine at 1 MB and 100 MB (M16)', async () => {
  const engine = realEngine();
  const roots: string[] = [];
  const open = (text: string) => publicText(text, { scratch: roots, checkout: REPO_ROOT, home: homedir() });
  const load = machineLoad();
  let stub: ModelStub | null = null;
  const sizes: SizeRecord[] = [];
  try {
    stub = await startModelStub('', { sideText: 'Release cost', script: (request) => (request.main ? textTurn(`${markerOf(turn, 1)}The release-cost reply.`) : undefined) });
    for (const size of SIZES) sizes.push(await measureSize(size, stub, roots, open));
  } finally {
    await stub?.close();
  }

  // each size against its own control, the verdict weighing the product's default idle time
  const summaries = sizes.map((s) => summarizeSize(s.label, SIZES.find((z) => z.label === s.label)!.bytes, s.runs.map((run): ReleaseRun => ({
    k: run.k, sendToPaintMs: run.sendToPaintMs, firstKeyToPaintMs: run.firstKeyToPaintMs, launchToInitializeMs: run.launchToInitializeMs,
    prefix: run.compared?.prefix ?? null, error: run.error,
  })), { control: s.control?.prefix ?? null, idleMs: DEFAULT_IDLE_MS }));
  const verdict = releaseCostVerdict(summaries, { idleMs: DEFAULT_IDLE_MS });
  const line = `release-cost: ${summaries.map((s, i) => `${s.label} Send to first row median ${ms(s.medianSendToPaintMs)} (first key to first row ${ms(s.medianFirstKeyToPaintMs)}; spawn to initialize ${ms(s.medianLaunchToInitializeMs)}; ${s.counted} of ${RESUMES} runs), prefix identical on ${s.identical} of ${s.compared}, its live control ${comparisonLine(sizes[i]!.control, 0)}, cache lifetimes ${s.lifetimes.join(', ') || 'none named'}, ${orderWords(sizes[i]!)}`).join('; ')}. ${verdict.join(' ')}`;
  const info = test.info();
  mkdirSync(info.project.outputDir, { recursive: true });
  writeFileSync(join(info.project.outputDir, 'release-cost.json'), `${JSON.stringify({
    line, verdict, sha: process.env.GITHUB_SHA ?? null, runId: process.env.GITHUB_RUN_ID ?? null, load,
    engine: { kind: 'pinned engine', version: engine.version, sessionStartHooks: 3, sessionStartHookMs: 200, mcpServers: SERVERS, api: 'the loopback Messages stand-in on the gateway route' },
    release: { path: 'the idle release of a session left, with nobody attending it', idleMs: IDLE_MS, verdictIdleMs: DEFAULT_IDLE_MS },
    transcripts: { tailBytes: TAIL_BYTES },
    summaries, sizes,
  }, null, 2)}\n`);
  console.log(line);
  info.annotations.push({ type: 'release-cost', description: line });

  const failures = sizes.flatMap((s) => [...(s.error === null ? [] : [`${s.label}: ${s.error}`]), ...s.runs.flatMap((r) => (r.error === null ? [] : [`${s.label} resume ${r.k}: ${r.error}`]))]);
  expect(failures, 'both servers were up before any release and on every resume, and every run released, resumed with its hooks, painted its reply, and was compared').toEqual([]);
  expect(sizes.map((s) => s.runs.length), 'five resumes at each size').toEqual(SIZES.map(() => RESUMES));
});

