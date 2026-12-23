// E11's app-level live sittings (docs/doperpowers/plans/2026-10-06-e11-finish.md, Tasks 6.1 and 6.4; Design §5 S3 and
// S2(b)): what no P1 child ran live end to end, run through the product app (MAWS_HARNESS=0 per
// launch over a harness build, as E1's and E4d's live specs do) with the installed Claude Code (unmodified, D-1), through
// ClaudeUsage's relay (GET /api/hello, one retry two minutes later, else the case is `blocked: relay`), on Haiku in
// default permission mode, every permission allowed once through the request card where the person would see it.
//
//   S3 (items 5, 6, 10)  1 artifact_create, artifact_screenshot (main's real capture: the PNG's dominant colour is the
//                          page's) and artifact_publish (P3-A M6: E2's artifact_update retired into it); the row, the Artifacts tool (P3-L M6b), v2 with its version switch, the
//                          record. 2 a comment picked through the pick overlay goes to a Side thread, which answers in the
//                          Side pane and sums itself up in the parent. 3 Send to main steers the parent mid-turn.
//                          4 `/btw` answers in the session’s side chat card. One app and one parent across the four (serial).
//   S2(b)                the listing's Message between two sessions (Task 6.4; its own block at the end of this file).
//
// The caps: each sitting its own (e2e/support/p1-live.ts, SITTING_CAP_USD; Design §5: S3 US$0.50) and the run
// MAWS_P1_LIVE_MAX_USD. A sitting's spend is its cases' journal receipts (every
// journal under their scratch directories, read before each case and each launch) plus the charges no receipt shows
// (`charges.jsonl` under the run's root, below); the next paid call may spend the smaller of the sitting's and the run's
// remainders, a case does not start once either is spent (`not run (budget)`), and every session the spec launches
// carries that amount, less what the case holds back, as its `--max-budget-usd`. That budget is reserved in `charges.jsonl` before the launch, against the session's own receipts (the
// session counts as spent at the larger of the two), and settled at the case's end once its process is gone: to its
// receipts, or kept whole when a paid call went unreceipted (a timeout or a crash before its result; a side question
// without a reservation of its own). So the next case,
// or a fresh Playwright worker reading the run root, never sees a remainder a running session may still spend.
// Case 2's side thread is a fork of the parent and takes the parent's own `--max-budget-usd` (Q12 as the owner ruled at
// P2-F's sitting, D7; src/engine-host/launcher.ts): that number bounds each session, not their sum, so the test still
// bounds the thread within the run's cap: the parent launches with FORK_ALLOCATION_USD and
// BTW_RESERVATION_USD held back from its budget, case 2 starts only when what is left covers the allocation, charges it
// before the comment is sent, stops the thread through the app once its journal's receipts reach it, and after the
// thread stops settles the charge to its receipts (or keeps the whole allocation when a prompt went unreceipted); the
// parent's own launch budget stays reserved through the four cases, so case 3 needs no allowance of its own. US$0.08
// is about two and a half times a recorded fork turn (spikes/protocol-probe/fixtures/resume-fork-*.jsonl: US$0.027 to
// 0.032). The residual: the test sees the thread's spend only at a receipt, so its first turn is bounded by its prompt
// (one word, no tools asked), the timeout and the parent's inherited number, not by the allocation; receipts past the
// allocation once it settled are logged as the finding `fork overspend: <cost> > 0.08 (uncapped fork, Q12)` (the
// helper's wording, from before D7) and fail case 2's spend assertion.
// A paid call no receipt shows is charged, never left free: case 4's `/btw` side question is answered by a control
// response with no result frame, so it is charged BTW_RESERVATION_USD before it is sent, as the parent's (which lets the
// parent's launch reservation settle to its receipts rather than wait on that answer). US$0.05: the side question of
// the recorded fixture (spikes/protocol-probe/fixtures/pass3/p1-side-question-session.jsonl) carried a context of about
// 22,700 tokens (the cache reads of the main calls beside it); S3's parent at case 4 holds more (case 1's artifact turn
// with its screenshot, case 3's Bash turn, the maws tools), about 30,000 to 35,000 tokens, which at Haiku 4.5's
// cache-write rate (US$1.25 per million) costs US$0.038 to 0.044 even with no cache hit, plus a short answer.
// Scratch: one root per run, /private/tmp/maws-e11-p1live-<stamp> (the runner's pid, or MAWS_P1_LIVE_STAMP), one
// directory per case under it holding `claude-config/` (`settings.json` `{}`, a `.claude.json` trusting the case's
// repository), `repo/` (a git repository) and `user-data/` (the app's profile; journals under engine-host/journal/),
// kept for the review and removed by the sitting. The owner's ~/.claude.json is only read: the A-15 reading before a
// case, after each session and after the app closed; a key under the run's root appearing or vanishing is a breach,
// a key another owner session added or removed meanwhile is recorded (test/support/owner-file.ts). Every engine's `system/init` plugin list is recorded and must hold none of the
// owner's (Decision Log 22 and 30). After the app closed, no process it or its engines ran survives (pids recorded).
// Logs: `live-s3.txt` and `live-s2b.txt` under MAWS_P1_LIVE_OUT (default
// /tmp/maws-e11-p1-live), appended line by line. Shots `prerun-<item>-<surface>-<theme>.png` into
// docs/doperpowers/evidence/p1-e11/ only under MAWS_E11_SHOTS=1.
// It spends money; run on purpose only (the script builds, the flag runs):
//   MAWS_P1_LIVE=1 pnpm e2e:p1-live
// (`pnpm e2e:p1-live` alone builds and reports every case skipped.) The script, the gate's live group
// (`ci-gate.sh --live`), names the run's cap (every sitting's own summed, so none starves another), the installed
// engine and the logs' directory under test-results/.
import { addressed } from './support/address';
import { openSurface, surface } from './support/shell';
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { JournalRow } from '@shared/wire/journal';
import { launchDefaults } from '../src/shared/composer/launch-defaults';
import { JournalReader } from '../src/engine-host/journal';
import { RELAY_URL } from '../src/engine-host/launch';
import { assertConfigHomeSafe } from '../test/live/support/live';
import { guardToolTime } from '../test/live/support/tool-time'; // P4-A2 (X34)
import { relayText } from '../src/renderer/src/tools/agents/model/relay';
import { ownerPlugins } from '../test/support/claude-env';
import { compareA15 } from '../test/support/owner-file';
import { isolatedGitEnv } from '../test/support/git-env';
import { relaySkipReason } from '../test/support/relay-health';
import { journal } from './support/c7-live';
import { invoke, value } from './support/c7-replay';
import { journalSpend } from './support/c12-prerun';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { sessionSpent } from './support/live-budget';
import { clearToasts, eventsOf, frameAt, listOf, mcpCalls, mcpResultOf, ofKind, openArtifacts, pageUrlOf, pointInFrame, recordEvents, rowOf, seedTranscripts, show, unfoldWork, viewerOf, type Scene } from './support/maws-tools';
import { a15Line, a15Reading, budgetOf, budgetRefusal, capUsd, CASE_SITTING, chargeOf, colourDistance, DEFAULT_CAP_USD, dominantColour, forkOverspend, foregroundJob, initPluginsOf, installedEngine, launchReservation, liveOutDir, runRoot, settleAll, settledReservation, sittingLog, SITTING_CAP_USD, spentBySitting, type A15Reading, type Budget, type CaseName, type Charge, type Sitting } from './support/p1-live';
import { isAlive, processesNaming, ps } from './support/processes';

test.skip(process.env.MAWS_P1_LIVE !== '1', 'the P1 live sittings run only under MAWS_P1_LIVE=1');
test.describe.configure({ timeout: 1_200_000 });

const LIVE = process.env.MAWS_P1_LIVE === '1';
const CAP = LIVE ? capUsd() : DEFAULT_CAP_USD; // read only when live: a bad value stops the run, never a listing
const OUT = liveOutDir();
const ROOT = runRoot();
const SHOTS = process.env.MAWS_E11_SHOTS === '1' ? join(REPO_ROOT, 'docs/doperpowers/evidence/p1-e11') : null;
const TURN_MS = 300_000;
const BTW_RESERVATION_USD = 0.05; // case 4's side question, charged since no receipt shows it (the header)
const FORK_ALLOCATION_USD = 0.08; // case 2's side thread, whose inherited --max-budget-usd bounds it alone (the header)

// The pages of case 1, in two colours the prompt never names (E2's recording proved its capture the same way).
const V1 = { rgb: [211, 47, 47], word: /red|crimson|scarlet/i } as const;
const V2 = { rgb: [21, 101, 192] } as const;
const artifactPage = (rgb: readonly number[], version: number) =>
  `<!doctype html><html><head><meta charset="utf-8"><title>P1 page</title></head><body style="margin:0;min-height:100vh;background:rgb(${rgb.join(',')});color:#ffffff;font:24px system-ui"><h1 id="title" style="margin:0;padding:24px">P1 live page, version ${version}</h1></body></html>`;

// Prompts on E2's rules (the tools by their full names, the work done by the model itself, no investigation).
const PROMPTS = {
  artifact:
    'Do these steps yourself, one after another, never through an agent, and do not read, list or inspect any file unless a step says so. ' +
    'First call mcp__maws__artifact_create with id "p1-page", title "P1 page" and html_path "page-v1.html". ' +
    'Then call mcp__maws__artifact_screenshot with id "p1-page" and look at the image it returns. ' +
    'Then read page-v2.html and call mcp__maws__artifact_publish with artifact "p1-page", baseRevision the revision artifact_create returned, and files {"index.html": the whole text of page-v2.html}. ' +
    'Then reply with one line: COLOUR: followed by the one-word name of the background colour you saw in the screenshot.',
  // P2-E1 (M5): the thread edits the page it comments on and updates the parent's artifact, then answers (P3-A M6: a read
  // of the artifact, then a publish from the revision it returned)
  thread:
    'Do these steps yourself, one after another, never through an agent, and do not read, list or inspect any file unless a step says so. ' +
    'First run the Bash command `sed -i \'\' \'s/version 2/commented/\' page-v2.html` in the foreground. ' +
    'Then call mcp__maws__artifact_read with artifact "p1-page". ' +
    'Then read page-v2.html and call mcp__maws__artifact_publish with artifact "p1-page", baseRevision the revision artifact_read returned, and files {"index.html": the whole text of page-v2.html}. ' +
    'Then reply with exactly one word: ANCHORED.',
  // a turn held open by a running command (`foregroundJob`: 2.1.310 refuses a leading `sleep 25` in the foreground)
  slow: `Run the Bash command \`${foregroundJob(25, 'SLEPT')}\` yourself, a 25-second job that prints SLEPT when it ends, in the foreground (never in the background, never through an agent), then reply with its output.`,
  steer: 'When you reply, add the word STEER_SEEN at the end.',
  btw: 'In one word: what was the background colour of the artifact’s first version?',
} as const;

// ---- the run: spend, relay, engine ------------------------------------------------------------------------------------

// The charges no receipt shows, appended as they are made (support/p1-live.ts, Charge).
const CHARGES = join(ROOT, 'charges.jsonl');
const charges = (): Charge[] => (existsSync(CHARGES) ? readFileSync(CHARGES, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Charge) : []);
function charge(note: (line: string) => void, c: Charge): void {
  mkdirSync(ROOT, { recursive: true });
  appendFileSync(CHARGES, `${JSON.stringify(c)}\n`);
  note(`  charged US$${c.usd.toFixed(4)} to ${CASE_SITTING[c.case].toUpperCase()} for ${c.label}${c.against ? ` (counted beyond ${c.against}'s receipts)` : ''} [${c.key}]; ${spendLine(CASE_SITTING[c.case])}`);
}

// One session's receipts, its launches read as journalSpend reads them (live-budget.ts, sessionSpent).
const sessionReceipts = (name: CaseName, id: string): number => sessionSpent(join(ROOT, name, 'user-data', 'engine-host', 'journal', id));

// What each sitting and the run have spent: every session of every case's profile under the run's root (its launches
// one cumulative stream where a resume restored the figure, each counted whole where that is unknown; a fork may still
// restore its source's cost, which can only over-count, the safe side of a cap), plus the charges, a launch reservation
// counted beyond its session's receipts.
function spent() {
  const receipts: Partial<Record<CaseName, number>> = {};
  for (const name of Object.keys(CASE_SITTING) as CaseName[]) {
    const dir = join(ROOT, name, 'user-data');
    if (existsSync(dir)) receipts[name] = journalSpend(dir).usd;
  }
  const all = charges();
  const reservedFor = Object.fromEntries(all.filter((c) => c.against !== undefined).map((c) => [c.against!, sessionReceipts(c.case, c.against!)]));
  return spentBySitting(receipts, all, reservedFor);
}
const budgetFor = (sitting: Sitting): Budget => budgetOf(sitting, spent(), CAP);
const spendLine = (sitting: Sitting): string => {
  const now = spent();
  return `${sitting.toUpperCase()} US$${now.sittings[sitting].toFixed(4)} of US$${SITTING_CAP_USD[sitting].toFixed(2)}, the run US$${now.run.toFixed(4)} of US$${CAP.toFixed(2)}`;
};

// The case refused (skipped, the reason in its log) once its sitting or the run has spent its cap, or when what is left
// does not cover `need`.
function refuseOverCap(note: (line: string) => void, what: string, sitting: Sitting, need?: { usd: number; for: string }): void {
  const refusal = budgetRefusal(budgetFor(sitting), CAP, need);
  if (refusal === null) return;
  note(`${what}: ${refusal}`);
  test.skip(true, refusal);
}

let relay: string | null | undefined; // the worker's relay verdict (null: up), checked once with one retry
async function relayGate(note: (line: string) => void, what: string): Promise<void> {
  if (relay === undefined) {
    relay = relaySkipReason(RELAY_URL);
    if (relay !== null) {
      note(`${what}: relay not ready (${relay}); waiting two minutes and retrying once`);
      await new Promise((resolve) => setTimeout(resolve, 120_000));
      relay = relaySkipReason(RELAY_URL);
    }
  }
  if (relay === null) return;
  note(`${what}: blocked: relay (${relay}) at ${new Date().toISOString()}`);
  test.skip(true, `blocked: relay: ${relay}`);
}

let engine: { bin: string; version: string } | null = null;
const theEngine = () => (engine ??= installedEngine());

// ---- a case's scratch and its app ---------------------------------------------------------------------------------------

interface CaseScratch {
  name: CaseName; // its directory under the run's root
  sitting: Sitting; // the sitting whose cap the case spends
  root: string;
  config: string;
  repo: string;
  userData: string;
  engineIds: string[]; // the seeded transcripts' engine session ids, one per title
}

// `ROOT/<name>`: the config home, a trusted git repository (`seed` writes into it before the commit), the profile, and
// one seeded transcript per title, so the sidebar lists a session to launch under for each (E1's and E4d's recipe).
function caseScratch(name: CaseName, titles: string[], seed: (repo: string) => void = () => {}): CaseScratch {
  mkdirSync(ROOT, { recursive: true });
  const root = join(realpathSync(ROOT), name);
  const config = join(root, 'claude-config');
  const repo = join(root, 'repo');
  const userData = join(root, 'user-data');
  for (const dir of [config, repo, userData]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(config, 'settings.json'), '{}\n');
  writeFileSync(join(config, '.claude.json'), `${JSON.stringify({ hasCompletedOnboarding: true, theme: 'light', projects: { [repo]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }, null, 2)}\n`);
  assertConfigHomeSafe({ configHome: config, controls: [] });
  writeFileSync(join(repo, 'README.md'), `E11 ${name}\n`);
  seed(repo);
  const git = (...args: string[]) => execFileSync('/usr/bin/git', ['-c', 'user.name=E11', '-c', 'user.email=e11@localhost', '-c', 'commit.gpgsign=false', ...args], { env: isolatedGitEnv(), cwd: repo, stdio: 'ignore' });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'seed');
  return { name, sitting: CASE_SITTING[name], root, config, repo, userData, engineIds: seedTranscripts(config, repo, titles) };
}

interface Live {
  note: (line: string) => void;
  sc: CaseScratch;
  maws: MawsLaunch;
  page: Page;
  pane: Locator; // the main region's first pane
  panel: Locator;
  ids: AppSessionId[]; // the seeded sessions' app ids, in the order of their titles
  a15First: A15Reading; // the owner file before the case
  pids: Set<number>; // the app's and every engine's, for the survivor check
  started: { label: string; id: AppSessionId }[];
  reservations: Map<string, Charge>; // each launched session's `--max-budget-usd`, reserved until closeLive settles it
  ownerPluginsSeen: string[];
  a15Breaches: string[]; // every A-15 reading's breach (a key of the run's own appearing or vanishing), asserted at the end
}
const sceneOf = (live: Live) => ({ maws: live.maws, page: live.page, pane: live.pane, panel: live.panel }) as unknown as Scene;

// The product app over the case's profile with the installed engine, its window's event log recording, once the seeded
// sessions are listed. `a15First` is the case's first reading (taken before the first launch when not given).
async function openLive(sc: CaseScratch, note: (line: string) => void, a15First: A15Reading = a15Reading()): Promise<Live> {
  const maws = await launchMaws({ defaultRoute: 'gateway', userData: sc.userData, env: { MAWS_E2E_ENGINE_BIN: theEngine().bin, MAWS_HARNESS: '0', CLAUDE_CONFIG_DIR: sc.config, MAWS_E2E_OPEN_LOG: join(sc.root, 'open.txt') } });
  const live: Live = {
    note, sc, maws, page: maws.page, a15First,
    pane: maws.page.locator('[data-region="main"] [data-pane="0"]'),
    panel: maws.page.locator('[data-region="panel"]'),
    ids: [], pids: new Set([maws.app.process().pid!]), started: [], reservations: new Map(), ownerPluginsSeen: [], a15Breaches: [],
  };
  try {
    await recordEvents(maws.page);
    await expect
      .poll(async () => {
        const { sessions } = value(await invoke(maws.page, 'session.list', { includeArchived: true }));
        live.ids = sc.engineIds.map((engineId) => (sessions.find((r) => r.engineSessionId === engineId)?.appId ?? '') as AppSessionId);
        return live.ids.every((id) => id !== '');
      }, { timeout: 30_000 })
      .toBe(true);
    return live;
  } catch (error) {
    await maws.cleanup();
    throw error;
  }
}

const statusOf = async (live: Live, id: string) => value(await invoke(live.page, 'session.status', { appSessionId: id as AppSessionId }));
const idleNow = async (live: Live, id: string) => {
  const status = await statusOf(live, id);
  return status.turn === null && status.pendingRequests === 0;
};
const events = (live: Live, id: string) => eventsOf(live.page, id);
const mainTurnsEnded = (all: SessionEvent[]) => ofKind(all, 'turn.ended').filter((e) => e.parentToolUseId === null && !e.isEchoReceipt);

// Every row of every launch of the session, in launch order (JournalReader: by each launch's first row, its rotations
// after it), not by the launch ids' names.
const sessionRows = (live: Live, id: string): JournalRow[] => JournalReader.forSession(join(live.sc.userData, 'engine-host', 'journal', id)).flatMap(journal);
const outUsers = (rows: JournalRow[]) => rows.filter((r) => r.direction === 'out' && (r.frame as { type?: string }).type === 'user');

// A session launched under the record `id` as the app launches (C7's X6 fields; Haiku, default mode, the gateway),
// fresh or resuming `resume` in place, with what its sitting and the run leave (the smaller) as its budget, less
// `reserve`, what the case holds back for paid calls the session's own budget does not bound; the budget reserved
// before the launch (closeLive settles it); waits for `ready`.
async function launchSession(live: Live, label: string, id: AppSessionId, opts: { resume?: string; reserve?: { usd: number; for: string } } = {}): Promise<void> {
  const budget = budgetFor(live.sc.sitting);
  const reserved = opts.reserve?.usd ?? 0;
  const remaining = Number((budget.usd - reserved).toFixed(4));
  const refusal = budgetRefusal(budget, CAP, opts.reserve ? { usd: reserved + 0.01, for: `${opts.reserve.for} and at least US$0.01 for ${label}` } : undefined);
  if (refusal !== null) {
    live.note(`${label}: ${refusal}`);
    test.skip(true, refusal);
  }
  const reservation = launchReservation(live.sc.name, id, label, remaining);
  charge(live.note, reservation);
  live.reservations.set(id, reservation);
  const spec = { ...launchDefaults(id, live.sc.repo), model: 'haiku', permissionMode: 'default' as const, subagentModel: 'haiku', maxBudgetUsd: remaining, ...(opts.resume ? { resume: { sessionId: opts.resume as SessionId, fork: false } } : {}) };
  expect(value(await invoke(live.page, 'session.launch', { spec }))).toMatchObject({ status: 'launching' });
  live.started.push({ label, id });
  await expect.poll(async () => (await statusOf(live, id)).process, { timeout: 120_000 }).toBe('ready');
  const status = await statusOf(live, id);
  if (status.pid !== null) live.pids.add(status.pid);
  live.note(`${label} ${id}: launched on Haiku, default mode, maxBudgetUsd ${remaining.toFixed(4)} (the smaller of what ${live.sc.sitting.toUpperCase()} and the run leave${opts.reserve ? `, less US$${reserved.toFixed(4)} held back for ${opts.reserve.for}` : ''})${opts.resume ? `, resuming ${opts.resume} in place` : ''}; pid ${status.pid}`);
}

// The prompt put into the shown session's composer and sent; `typed` keys it in as a person would (a slash command
// opens the composer's palette on the way, as E3's `/btw` case types it).
async function sendFromComposer(live: Live, id: AppSessionId, prompt: string, opts: { typed?: boolean } = {}): Promise<void> {
  await show(sceneOf(live), id);
  await live.pane.getByRole('textbox', { name: 'Message', exact: true }).click();
  if (opts.typed) await live.page.keyboard.type(prompt);
  else await live.page.keyboard.insertText(prompt);
  await live.page.keyboard.press('Enter');
}

// Waits for `until`, allowing every permission the session asks meanwhile through its card in `scope` (since UX wave U1b
// at the end of the main pane's transcript, or the Side pane's for a thread), or C7's inline request card when `scope` is a comment card's thread (P2-E1: it
// has no `group` role), once. A request already resolved is left alone.
async function drive(live: Live, scope: Locator, id: string, what: string, until: () => Promise<boolean>, allowed: string[] = [], timeout = TURN_MS): Promise<void> {
  const deadline = Date.now() + timeout;
  for (;;) {
    if (await until()) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    const all = await events(live, id);
    const resolved = new Set(ofKind(all, 'permission.resolved').map((e) => e.requestId));
    const open = ofKind(all, 'permission.requested').filter((e) => !resolved.has(e.requestId));
    if (open.length > 0) {
      const frame = scope.getByRole('group', { name: 'Approval needed' }).or(scope.locator('[data-request-card]').filter({ has: live.page.getByRole('button', { name: 'Allow once', exact: true }) })).first(); // P2-E1
      const allow = frame.getByRole('button', { name: 'Allow once', exact: true });
      if ((await allow.isVisible().catch(() => false)) && (await allow.isEnabled().catch(() => false))) {
        await allow.click();
        allowed.push(open[0]!.toolName);
        await expect.poll(async () => ofKind(await events(live, id), 'permission.resolved').some((e) => e.requestId === open[0]!.requestId), { timeout: 30_000 }).toBe(true);
        continue;
      }
    }
    await live.page.waitForTimeout(400);
  }
}

// The session's engine plugin lists, launch by launch (each journal once), recorded; any of the owner's is kept for the
// case's assertion.
const pluginsChecked = new Set<string>();
function checkPlugins(live: Live, label: string, id: string): void {
  const dir = join(live.sc.userData, 'engine-host', 'journal', id);
  const files = existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.jsonl') && !pluginsChecked.has(join(dir, name))).sort() : [];
  for (const file of files) {
    pluginsChecked.add(join(dir, file));
    const plugins = initPluginsOf(journal(join(dir, file)));
    const owners = ownerPlugins(plugins ?? [], [ROOT]);
    live.ownerPluginsSeen.push(...owners);
    live.note(`  ${label} init plugins (${file}): ${plugins === null ? 'no system/init (no turn in this launch)' : `${JSON.stringify(plugins)}${owners.length > 0 ? ` OWNER'S: ${JSON.stringify(owners)}` : ' (none of the owner’s)'}`}`);
  }
}

// An A-15 reading against the case's first: its line logged and any breach kept for closeLive's assertion, so a
// breach seen after a session fails the case even when a later reading no longer shows it.
function readA15(live: Live, label: string): void {
  const now = a15Reading();
  live.note(`  ${a15Line(label, live.a15First, now, [ROOT])}`);
  const { breach } = compareA15(live.a15First.keys, now.keys, [ROOT]);
  if (breach.length > 0) live.a15Breaches.push(`${label}: ${JSON.stringify(breach)}`);
}

// The session stopped (its process exits), its spend, init plugins and the A-15 reading after it recorded.
async function stopSession(live: Live, label: string, id: AppSessionId): Promise<void> {
  const status = await statusOf(live, id);
  if (status.pid !== null) live.pids.add(status.pid);
  if (status.process !== 'exited') {
    value(await invoke(live.page, 'session.stop', { appSessionId: id, reason: 'stop' }));
    await expect.poll(async () => (await statusOf(live, id)).process, { timeout: 30_000 }).toBe('exited');
  }
  live.started = live.started.filter((s) => s.id !== id);
  const dir = join(live.sc.userData, 'engine-host', 'journal', id);
  live.note(`  ${label} ${id} stopped; spend ${journalSpend(live.sc.userData).usd.toFixed(4)} for the case's profile so far; journals ${dir}`);
  checkPlugins(live, label, id);
  readA15(live, `after ${label}`);
}

// Every process under `pid`, its children's children included.
function descendants(pid: number): number[] {
  const table = execFileSync('/bin/ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim().split(/\s+/).map(Number))
    .filter((pair) => pair.length === 2 && pair.every(Number.isFinite)) as [number, number][];
  const found: number[] = [];
  for (let frontier = [pid]; frontier.length > 0; ) {
    const next = table.filter(([, parent]) => frontier.includes(parent)).map(([child]) => child);
    found.push(...next);
    frontier = next;
  }
  return found;
}

// The case's end: every session still running stopped, the app closed, the A-15 reading after it, every launch budget
// settled to its session's receipts once no process of the case is left (kept whole for a paid call gone unreceipted), no
// breach in any of the case's readings (no key of the run's own), the owner plugins none, and no process of the app or
// its engines left.
// Every step runs whatever an earlier one threw (a session that would not stop, the app's cleanup rejecting): the
// survivor scan, its SIGKILL fallback and the checks still run, and the errors are rethrown after them (settleAll).
async function closeLive(live: Live): Promise<void> {
  let survivors: number[] = [];
  let naming: ReturnType<typeof processesNaming> = [];
  const failed = (what: string) => (error: unknown) => {
    live.note(`  ${what}: ${String(error)}`);
    throw error;
  };
  await settleAll([
    ...[...live.started].reverse().map(({ label, id }) => () => stopSession(live, label, id).catch(failed(`${label} ${id} could not be stopped`))),
    () => {
      for (const pid of descendants(live.maws.app.process().pid!)) live.pids.add(pid); // the app's helpers and hosts
    },
    () => live.maws.cleanup().catch(failed('the app’s cleanup failed')),
    () => readA15(live, 'after the app closed'),
    () => {
      survivors = [...live.pids].filter((pid) => isAlive(pid) && /claude|Electron|MAWS/.test(ps(pid, 'command')));
      naming = processesNaming(live.sc.root);
      live.note(`survivor check: ${survivors.length === 0 && naming.length === 0 ? `none of ${live.pids.size} recorded pids (${[...live.pids].join(', ')}) and no process naming ${live.sc.root}` : `SURVIVORS ${JSON.stringify(survivors.map((pid) => `${pid} ${ps(pid, 'command')}`))} ${JSON.stringify(naming)}`}; maws-supervisor processes: ${execFileSync('/bin/sh', ['-c', 'pgrep -fl maws-supervisor || true'], { encoding: 'utf8' }).trim() || 'none'}`);
    },
    () => {
      for (const pid of survivors) {
        try {
          process.kill(pid, 'SIGKILL');
        } catch {
          // gone since the scan
        }
      }
    },
    ...[...live.reservations].map(([id, reserved]) => () => {
      charge(live.note, settledReservation(reserved, sessionRows(live, id), charges()));
      live.reservations.delete(id);
    }),
    () => live.note(`spend: the case's profile ${journalSpend(live.sc.userData).usd.toFixed(4)}; ${spendLine(live.sc.sitting)}`),
    () => expect(live.a15Breaches, 'no project of the run’s scratch appeared in or vanished from the owner file at any reading (A-15)').toEqual([]),
    () => expect(live.ownerPluginsSeen, 'the engines loaded none of the owner’s plugins (Decision Log 22, 30)').toEqual([]),
    () => expect(survivors, 'no process of the app or its engines outlives the case').toEqual([]),
    () => expect(naming, 'no process names the case’s scratch').toEqual([]),
  ]);
}

// `prerun-<item>-<surface>-<theme>.png` in both themes under MAWS_E11_SHOTS=1, toasts cleared first; back to light
// after.
async function shoot(live: Live, item: string, surface: string): Promise<void> {
  if (SHOTS === null) return;
  mkdirSync(SHOTS, { recursive: true });
  await clearToasts(live.page);
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(live.page, 'settings.set', { theme }));
    await expect(live.page.locator('html')).toHaveAttribute('data-theme', theme);
    await live.page.waitForTimeout(250);
    await live.page.screenshot({ path: join(SHOTS, `prerun-${item}-${surface}-${theme}.png`) });
  }
  value(await invoke(live.page, 'settings.set', { theme: 'light' }));
}

// The case's opening lines: what runs, how, and the owner file before.
function opening(note: (line: string) => void, what: string, sc: CaseScratch, a15: A15Reading): void {
  const { bin, version } = theEngine();
  note(`==== ${what}, ${new Date().toISOString()}; run root ${ROOT}`);
  note(`engine: ${bin.replace(homedir(), '~')} (${version}), unmodified, through ClaudeUsage's relay ${RELAY_URL}, Haiku, default permission mode; spent so far ${spendLine(sc.sitting)}`);
  note(`scratch: ${sc.root} (claude-config/ settings.json {} and .claude.json trusting repo/; user-data/ the app's profile); the app: the harness build as the product (MAWS_HARNESS=0), every CLAUDE* variable of the runner dropped (launchEnvironment)`);
  note(a15Line('before the case', a15, a15, [ROOT]));
}

// ---- S3: deliverables, side threads and /btw ------------------------------------------------------------------------------

test.describe.serial('S3: deliverables, a side thread, Send to main and /btw through the app (items 5, 6, 10)', () => {
  const note = sittingLog(OUT, 's3');
  let live: Live | null = null;
  let parent = '' as AppSessionId;
  let artifact: { deliverableId: string } | null = null;

  test.beforeAll(async () => {
    await relayGate(note, 'S3');
    refuseOverCap(note, 'S3', 's3');
    const sc = caseScratch('s3', ['E11 S3: the parent'], (repo) => {
      writeFileSync(join(repo, 'page-v1.html'), artifactPage(V1.rgb, 1));
      writeFileSync(join(repo, 'page-v2.html'), artifactPage(V2.rgb, 2));
    });
    const a15 = a15Reading();
    opening(note, 'S3', sc, a15);
    live = await openLive(sc, note, a15);
    parent = live.ids[0]!;
    await show(sceneOf(live), parent);
    // resuming its seeded conversation in place (E4d's recipe), so the record stays bound to what the thread forks
    await launchSession(live, 'parent', parent, { resume: sc.engineIds[0], reserve: { usd: FORK_ALLOCATION_USD + BTW_RESERVATION_USD, for: 'the side thread’s allocation and the side question’s reservation' } });
  });

  test.afterAll(async () => {
    if (live !== null) await closeLive(live);
  });

  test('1 artifacts: create, main’s real capture whose PNG shows the page’s colour, update; the row, the Deliverables tool, v2 and its switch, the record', async () => {
    const l = live!;
    refuseOverCap(note, 'S3 case 1', 's3');
    const allowed: string[] = [];
    const turnsBefore = mainTurnsEnded(await events(l, parent)).length;
    await sendFromComposer(l, parent, PROMPTS.artifact);
    await drive(l, l.pane, parent, 'the artifact turn', async () => mainTurnsEnded(await events(l, parent)).length > turnsBefore && (await idleNow(l, parent)), allowed);
    const rows = sessionRows(l, parent);
    const calls = mcpCalls(rows).filter((c) => c.name.startsWith('artifact_'));
    note(`case 1: maws artifact calls ${JSON.stringify(calls.map((c) => [c.name, c.args]))}; permissions allowed once through the card ${JSON.stringify(allowed)}`);
    const created = calls.find((c) => c.name === 'artifact_create');
    const shot = calls.find((c) => c.name === 'artifact_screenshot');
    const updated = calls.find((c) => c.name === 'artifact_publish');
    expect([created?.args.id, shot?.args.id, updated?.args.artifact], 'create, screenshot and publish of "p1-page"').toEqual(['p1-page', 'p1-page', 'p1-page']);
    expect(calls.indexOf(created!) < calls.indexOf(shot!) && calls.indexOf(shot!) < calls.indexOf(updated!), 'in that order').toBe(true);

    // main's capture answered the engine: the image block decodes to a PNG of the page's colour
    const answer = mcpResultOf(rows, shot!.requestId);
    expect(answer?.isError).toBeUndefined();
    const image = answer!.content.find((b) => b.type === 'image') as { type: 'image'; data: string; mimeType: string } | undefined;
    expect(image?.mimeType).toBe('image/png');
    const png = Buffer.from(image!.data, 'base64');
    const seen = dominantColour(png);
    const text = JSON.parse((answer!.content.find((b) => b.type === 'text') as { text: string }).text) as Record<string, unknown>;
    const reply = mainTurnsEnded(await events(l, parent)).at(-1)?.resultText ?? '';
    note(`case 1: the screenshot's PNG ${png.readUInt32BE(16)} × ${png.readUInt32BE(20)}, ${png.length} bytes, dominant rgb(${seen.rgb.join(', ')}) over ${(seen.share * 100).toFixed(1)}% (the page's v1 background rgb(${V1.rgb.join(', ')}), distance ${colourDistance(seen.rgb, V1.rgb)}); the result ${JSON.stringify(text)}; reply ${JSON.stringify(reply)}`);
    expect(colourDistance(seen.rgb, V1.rgb), 'the capture shows the page’s own colour').toBeLessThanOrEqual(24);
    expect(seen.share).toBeGreaterThan(0.5);
    expect.soft(reply, 'the model names the colour it saw').toMatch(V1.word);

    // the artifact: two versions in the store, the sources left where the test wrote them (P3-L M6b: X12's record gone)
    const deliverableId = (JSON.parse((mcpResultOf(rows, created!.requestId)!.content.find((b) => b.type === 'text') as { text: string }).text) as { deliverableId: string }).deliverableId;
    const { artifact: stored } = value(await invoke(l.page, 'artifacts.get', { artifactId: deliverableId }));
    expect(stored).toMatchObject({ kind: 'html', handle: 'p1-page', title: 'P1 page' });
    const record = { versions: await pagesOf(l, deliverableId) };
    expect(record.versions).toEqual([artifactPage(V1.rgb, 1), artifactPage(V2.rgb, 2)]);

    // the rows, the Deliverables tool listing it, the viewer on v2 with the switch, v2 drawn in its own colour
    await expect(l.pane.locator('section.transcript-artifact [data-artifact-heading]')).toHaveText(['Artifact P1 page · v1', 'Updated artifact P1 page · v2']);
    await shoot(l, '5', 'artifact-row');
    await openArtifacts(sceneOf(l));
    await rowOf(listOf(sceneOf(l)), { id: deliverableId }).click();
    const viewer = viewerOf(l.panel);
    await expect(viewer).toHaveAttribute('data-version', '2');
    await expect(viewer.getByRole('combobox', { name: 'Version' }).locator('option')).toHaveText(['v1', 'v2 · latest']);
    const frame = await frameAt(l.page, await pageUrlOf(l.page, deliverableId, 2));
    await expect(frame.locator('#title')).toHaveText('P1 live page, version 2');
    expect(await frame.evaluate(() => getComputedStyle(document.body).backgroundColor)).toBe(`rgb(${V2.rgb.join(', ')})`);
    await shoot(l, '5', 'viewer');
    artifact = { deliverableId };
    note(`case 1: tool time (P4-A2, X34): ${guardToolTime(rows).line}`); // the parent's launches after the turn; throws over the bound
    note(`case 1: PASS: artifact ${deliverableId} (${record.versions.length} versions); rows "Artifact P1 page · v1", "Updated artifact P1 page · v2"; the Artifacts tool lists it; the viewer opens v2 with the switch [v1, v2 · latest] and draws v2's colour`);
  });

  // Each version's page of an html artifact, in the order of their revisions, as the store holds them (P3-L M6b).
  async function pagesOf(l: Live, artifactId: string): Promise<string[]> {
    const { versions } = value(await invoke(l.page, 'artifacts.versions', { artifactId }));
    const ordered = [...versions].sort((a, b) => a.seq - b.seq);
    return Promise.all(ordered.map(async (v) => readFileSync(value(await invoke(l.page, 'library.content', { artifactId, revision: v.seq })).path, 'utf8')));
  }

  // A pick in the viewer through the pick overlay: the comment card beside the element, on its `artifact-element` anchor
  // (P2-E1: the card keeps the sheet's accessible names, so the form's locators are the sheet's).
  async function pickTitle(l: Live): Promise<Locator> {
    const viewer = viewerOf(l.panel);
    await openSurface(l.page, 'Artifacts');
    await expect(viewer).toHaveAttribute('data-artifact-viewer', artifact!.deliverableId);
    const frame = await frameAt(l.page, await pageUrlOf(l.page, artifact!.deliverableId, Number(await viewer.getAttribute('data-version'))));
    await l.panel.locator('[data-editor-header]').getByRole('button', { name: 'Comment', exact: true }).click();
    const box = (await viewer.locator('[data-artifact-frame="html"]').boundingBox())!;
    await pointInFrame(l.page, frame, box.x + 60, box.y + 30);
    await l.page.mouse.click(box.x + 60, box.y + 30);
    const card = viewer.locator('[data-comment-card]');
    await expect(card).toHaveAttribute('data-card-phase', 'composing');
    await expect(card).toHaveAttribute('data-anchor-kind', 'artifact-element');
    await expect(card).toHaveAttribute('data-anchor-locator', '#title');
    await expect(l.page.locator('[data-comment-composer]'), 'no sheet').toHaveCount(0);
    return card;
  }

  // The side thread of this sitting's parent, once the app lists it.
  const sideThreadOf = async (l: Live) => (value(await invoke(l.page, 'session.list', {})).sessions.find((r) => r.lineage?.kind === 'side-thread' && r.lineage.parentAppSessionId === parent)?.appId ?? '') as AppSessionId;
  const forkReceipted = (l: Live, child: string) => chargeOf(sessionRows(l, child), FORK_ALLOCATION_USD).receipted;

  test('2 a comment picked on the artifact goes to a Side thread that lives in the card: it edits the page and updates the parent’s artifact (its permissions answered in the card), answers there and sums itself up in the parent; the parent’s turns unchanged', async () => {
    const l = live!;
    refuseOverCap(note, 'S3 case 2', 's3', { usd: FORK_ALLOCATION_USD, for: 'the side thread’s allocation (its inherited --max-budget-usd bounds it alone: Q12)' });
    test.skip(artifact === null, 'case 1 recorded no artifact');
    const turnsBefore = mainTurnsEnded(await events(l, parent)).length;
    const usersBefore = outUsers(sessionRows(l, parent)).length;
    const card = await pickTitle(l);
    await expect(card.getByRole('checkbox', { name: 'Send to main' }), 'UX wave U5a: unchecked, a side thread').not.toBeChecked();
    await card.getByRole('textbox', { name: 'Comment' }).fill(PROMPTS.thread);
    const versionsOf = () => pagesOf(l, artifact!.deliverableId); // P3-L M6b: the store's versions, X12's record gone
    const versionsBefore = (await versionsOf()).length;
    // the thread's allocation charged before it can spend, settled once it has stopped
    charge(note, { key: 's3-fork', case: 's3', label: 'the side thread’s allocation (reserved until its journal settles it)', usd: FORK_ALLOCATION_USD });
    await card.getByRole('button', { name: 'Send' }).click();

    let child = '' as AppSessionId;
    let passed = false; // its checks held; PASS is logged only once its spend has settled within the allocation
    let overspend: string | null = null;
    try {
      // The card stays and becomes the thread (P2-E1): no Side pane; the Artifacts surface stays open.
      await expect(card).toHaveAttribute('data-card-phase', 'thread', { timeout: 60_000 });
      await expect.poll(async () => (child = await sideThreadOf(l)), { timeout: 60_000 }).not.toBe('');
      l.started.push({ label: 'side thread', id: child });
      const record = value(await invoke(l.page, 'session.get', { appSessionId: child }));
      const anchor = record?.lineage?.anchor;
      expect(record?.lineage).toMatchObject({ kind: 'side-thread', parentAppSessionId: parent, openedBy: 'comment', anchor: { kind: 'artifact-element', locator: '#title' } });
      await expect(card.locator(`[data-card-thread="${await addressed(l.page, child)}"]`), 'the card draws the thread').toBeVisible();
      await expect(card.locator('[data-chip="anchor"]').first(), 'the comment under its anchor chip').toHaveAttribute('data-anchor-kind', 'artifact-element');
      await expect(l.panel.locator(`[data-side-thread-view="${await addressed(l.page, child)}"]`), 'no Side pane on the thread').toHaveCount(0);
      await expect(surface(l.page, 'artifacts'), 'the Artifacts surface stays open').toBeVisible();

      const row = l.page.locator(`[data-region="main"] [data-side-thread="${await addressed(l.page, child)}"]`);
      const allowed: string[] = [];
      // the thread's turn, or its receipts reaching its allocation, whichever comes first
      const done = async () => mainTurnsEnded(await events(l, child)).length > 0 && (await idleNow(l, child));
      await drive(l, card, child, 'the thread’s turn', async () => forkReceipted(l, child) >= FORK_ALLOCATION_USD || (await done()), allowed);
      if (!(await done())) throw new Error(`the side thread reached its US$${FORK_ALLOCATION_USD.toFixed(2)} allocation (receipted US$${forkReceipted(l, child).toFixed(4)}) before its turn ended; stopped`);
      const status = await statusOf(l, child);
      if (status.pid !== null) l.pids.add(status.pid);
      const reply = mainTurnsEnded(await events(l, child)).at(-1)?.resultText ?? '';
      await expect(row).toHaveAttribute('data-state', 'finished', { timeout: 30_000 });
      const summary = (await row.textContent())?.trim() ?? '';
      const turnsAfter = mainTurnsEnded(await events(l, parent)).length;
      const usersAfter = outUsers(sessionRows(l, parent)).length;
      // the thread's artifact_publish wrote the parent's record's next version (P2-E1 G4), none under the thread
      const threadRows = sessionRows(l, child);
      const update = mcpCalls(threadRows).find((c) => c.name === 'artifact_publish');
      const answer = update ? mcpResultOf(threadRows, update.requestId) : null;
      const updated = answer ? (JSON.parse((answer.content.find((b) => b.type === 'text') as { text: string }).text) as Record<string, unknown>) : null;
      const versions = await versionsOf();
      const latest = versions.at(-1) ?? '';
      const viewer = viewerOf(l.panel);
      note(`case 2: thread ${child} (lineage ${JSON.stringify({ kind: record?.lineage?.kind, openedBy: record?.lineage?.openedBy, anchor: { kind: anchor?.kind, locator: anchor?.locator, label: anchor?.label } })}); its maws calls ${JSON.stringify(mcpCalls(threadRows).map((c) => [c.name, c.args]))}; artifact_publish answered ${JSON.stringify(updated)}; the parent's record ${versionsBefore} → ${versions.length} versions, the latest's title ${JSON.stringify(/<h1[^>]*>([^<]*)</.exec(latest)?.[1] ?? null)}; deliverables under the thread: ${existsSync(join(l.sc.userData, 'deliverables', child)) ? 'SOME' : 'none'}; the viewer at v${await viewer.getAttribute('data-version')}; its reply ${JSON.stringify(reply)}; permissions allowed in the card ${JSON.stringify(allowed)}; the parent's row ${JSON.stringify(summary)}; the parent's turns ${turnsBefore} → ${turnsAfter}, its written prompts ${usersBefore} → ${usersAfter}; the fork inherits the parent's --max-budget-usd (Q12), within the run's cap by the test's US$${FORK_ALLOCATION_USD.toFixed(2)} allocation`);
      expect(reply).toContain('ANCHORED');
      await expect(card.locator('[data-kind="assistant_text"]').filter({ hasText: 'ANCHORED' }), 'the thread’s reply in the card').not.toHaveCount(0);
      expect(summary).toContain('ANCHORED');
      expect(updated, 'artifact_publish wrote the parent’s artifact').toMatchObject({ status: 'published', id: 'p1-page', deliverableId: artifact!.deliverableId, version: versionsBefore + 1, ownerAppSessionId: parent });
      expect(versions, 'the parent’s record one version longer').toHaveLength(versionsBefore + 1);
      expect(latest).toContain('P1 live page, commented');
      expect(existsSync(join(l.sc.userData, 'deliverables', child)), 'no deliverable under the thread').toBe(false);
      await expect(viewer, 'the viewer on the latest moved to the new version').toHaveAttribute('data-version', String(versionsBefore + 1));
      await expect(card, 'the card still open on its thread').toHaveAttribute('data-card-phase', 'thread');
      expect(turnsAfter, 'the parent ran no turn').toBe(turnsBefore);
      expect(usersAfter, 'the main conversation received nothing').toBe(usersBefore);
      await shoot(l, '6', 'side-thread-card');
      note(`case 2: tool time (P4-A2, X34): ${guardToolTime(threadRows).line}`); // the thread's launches after its turn; throws over the bound
      passed = true;
    } finally {
      // the thread stopped through the app, then charged what it spent: its receipts, or its whole allocation when a
      // prompt went unreceipted; a thread never listed keeps the whole allocation
      if (child === '') child = await sideThreadOf(l).catch(() => '' as AppSessionId);
      if (child === '') note('  the side thread was never listed: its whole allocation stays charged');
      else {
        try {
          await stopSession(l, 'side thread', child);
        } finally {
          const cost = chargeOf(sessionRows(l, child), FORK_ALLOCATION_USD);
          charge(note, {
            key: 's3-fork',
            case: 's3',
            label: cost.settled
              ? `the side thread beyond its receipts (its journal shows US$${cost.receipted.toFixed(4)}, counted there)`
              : `the side thread: a prompt went unreceipted, so its whole allocation (its journal shows US$${cost.receipted.toFixed(4)}, counted there; charged up to US$${cost.usd.toFixed(4)} in all)`,
            usd: Number((cost.usd - cost.receipted).toFixed(4)),
          });
          // the fork's turn may pass its allocation (its own cap is the parent's number) before a receipt shows it: named, and the case failed
          overspend = forkOverspend(cost.receipted, FORK_ALLOCATION_USD);
          if (overspend !== null) note(`case 2: finding: ${overspend}`);
          expect.soft(overspend, `the side thread's receipts within its US$${FORK_ALLOCATION_USD.toFixed(2)} allocation (spend)`).toBeNull();
        }
      }
      if (passed && overspend === null) note('case 2: PASS');
    }
  });

  test('3 Send to main: a comment sent mid-turn steers the parent at its next tool boundary, drawn as the anchored prompt row', async () => {
    const l = live!;
    test.skip(artifact === null, 'case 1 recorded no artifact');
    // the parent's process keeps the budget it launched with, reserved since its launch (counted beyond its receipts),
    // so what it may still spend is already in the sitting's spend: refused only once S3 or the run is spent (case 2's
    // thread overspending its allocation, say)
    refuseOverCap(note, 'S3 case 3', 's3');
    const launched = l.reservations.get(parent)?.usd ?? 0;
    note(`case 3: the parent may spend up to US$${Math.max(0, launched - chargeOf(sessionRows(l, parent), 0).receipted).toFixed(4)} more under its launch budget US$${launched.toFixed(4)} (reserved); ${spendLine('s3')}`);
    const turnsBefore = mainTurnsEnded(await events(l, parent)).length;
    const allowed: string[] = [];
    await sendFromComposer(l, parent, PROMPTS.slow);
    // the Bash call running: its tool use seen and its permission answered
    await drive(l, l.pane, parent, 'the Bash call to run', async () => {
      const all = await events(l, parent);
      const bash = ofKind(all, 'tool.use').find((e) => e.toolName === 'Bash' && JSON.stringify(e.input).includes('SLEPT'));
      const resolved = new Set(ofKind(all, 'permission.resolved').map((e) => e.requestId));
      return bash !== undefined && ofKind(all, 'permission.requested').every((e) => resolved.has(e.requestId));
    }, allowed);
    const sheet = await pickTitle(l); // the card's composer half (P2-E1), with the sheet's names
    // UX wave U5a: the "Send to main" checkbox ticked; its caption is its tip, and its description (the composer's words
    // for a steer; board ticket 815)
    await sheet.getByRole('checkbox', { name: 'Send to main' }).check();
    await expect(sheet.getByRole('checkbox', { name: 'Send to main' })).toBeChecked();
    const caption = (await sheet.locator('[data-send-to-main]').evaluate((box) => (box.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' '))).trim();
    await sheet.getByRole('textbox', { name: 'Comment' }).fill(PROMPTS.steer);
    const sentAt = Date.now();
    await sheet.getByRole('button', { name: 'Send' }).click();
    await expect(sheet).toHaveCount(0);
    // UX wave U5a (A2): the card's place says where it went, for about four seconds
    // the word cut (P438): a steer's place reads as a send's, "Sent to <title>", without when it is read
    await expect.soft(l.page.locator('[data-sent-note]'), 'the place’s line after a steer').toHaveText(/^Sent to /);
    await drive(l, l.pane, parent, 'the steered turn’s end', async () => mainTurnsEnded(await events(l, parent)).length > turnsBefore && (await idleNow(l, parent)), allowed);

    const written = outUsers(sessionRows(l, parent)).map((r) => r.frame as { priority?: string; message?: { content?: unknown } });
    const steer = written.find((f) => JSON.stringify(f.message?.content ?? '').includes(PROMPTS.steer));
    const reply = mainTurnsEnded(await events(l, parent)).at(-1)?.resultText ?? '';
    note(`case 3: the card's Send to main caption ${JSON.stringify(caption)}; sent ${Math.round((Date.now() - sentAt) / 1000)} s before the turn ended; the written prompt ${steer ? `priority ${JSON.stringify(steer.priority ?? null)}` : 'MISSING'}; permissions allowed ${JSON.stringify(allowed)}; reply ${JSON.stringify(reply)}`);
    expect(steer, 'the comment went to the main conversation').toBeDefined();
    expect.soft(steer?.priority, 'a `next` steer, the parent mid-turn').toBe('next');
    const bubble = l.pane.locator('[data-bubble]').filter({ hasText: PROMPTS.steer });
    await expect(bubble.locator('[data-chip="anchor"]'), 'the anchored prompt row in the parent’s transcript').toBeVisible();
    expect.soft(reply).toContain('STEER_SEEN');
    await shoot(l, '6', 'send-to-main');
    note('case 3: PASS');
  });

  test('4 /btw in the parent’s composer answers in the side chat card; the parent’s transcript unchanged', async () => {
    const l = live!;
    refuseOverCap(note, 'S3 case 4', 's3', { usd: BTW_RESERVATION_USD, for: 'the side question’s reservation' });
    const turnsBefore = mainTurnsEnded(await events(l, parent)).length;
    const usersBefore = outUsers(sessionRows(l, parent)).length;
    // charged before it is asked: its answer comes as a control response, with no result frame to receipt it
    charge(note, { key: 's3-btw', case: 's3', label: 'the /btw side question (reserved: answered with no result frame)', usd: BTW_RESERVATION_USD, sideQuestionOf: parent });
    await sendFromComposer(l, parent, `/btw ${PROMPTS.btw}`, { typed: true });
    const view = l.pane.locator('[data-btw-card]'); // UX wave U4a (O-20): the session's card at the pane's corner, not the Side pane
    await expect(view).toBeVisible({ timeout: 30_000 });
    const answered = view.locator('[data-side-exchange="answered"]').first();
    await expect(answered).toBeVisible({ timeout: 120_000 });
    const answer = (await answered.textContent())?.trim() ?? '';
    const asked = sessionRows(l, parent).filter((r) => r.direction === 'out' && (r.frame as { request?: { subtype?: string } }).request?.subtype === 'side_question');
    const turnsAfter = mainTurnsEnded(await events(l, parent)).length;
    const usersAfter = outUsers(sessionRows(l, parent)).length;
    note(`case 4: side_question controls written ${asked.length}; the side chat card's exchange ${JSON.stringify(answer)}; the parent's turns ${turnsBefore} → ${turnsAfter}, written prompts ${usersBefore} → ${usersAfter}`);
    expect(asked.map((r) => (r.frame as { request: { question: string } }).request.question)).toEqual([PROMPTS.btw]);
    expect(turnsAfter, 'no turn in the main conversation').toBe(turnsBefore);
    expect(usersAfter, 'nothing written to the main conversation').toBe(usersBefore);
    expect.soft(answer).toMatch(V1.word);
    await shoot(l, '10', 'btw');
    note('case 4: PASS');
  });
});

// ---- S2(b): agents between sessions (E7's residue, A-32) ----------------------------------------------------------------------
//
// The listing's Message (relay.ts's 'message' wording) from session A to session B, both MAWS sessions under one scratch
// home, sent from the composer under B's row of A's ListAgents listing.

const S2_TEXT = { b: 'E11 S2b: hello from A through the listing. No reply needed.' } as const;
const S2_PROMPTS = {
  ready: 'Reply with exactly READY.',
  list: 'Call the ListAgents tool (load it with ToolSearch first if needed) and reply with its listing verbatim, nothing else.',
} as const;
const S2B_B_USD = 0.06; // B's launch budget in S2(b), held back from A's (A lists and sends; B answers READY and the message)
const contentText = (content: unknown): string => (typeof content === 'string' ? content : Array.isArray(content) ? (content as { type?: string; text?: string }[]).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('\n') : '');

test.describe('S2: agents between sessions (E7’s residue)', () => {
  test('S2(b) the listing’s Message: A’s composer under B’s row sends relay.ts’s wording; B shows the message from another session, A’s line reads sent', async () => {
    const note = sittingLog(OUT, 's2b');
    await relayGate(note, 'S2(b)');
    refuseOverCap(note, 'S2(b)', 's2b');
    const sc = caseScratch('s2b', ['E11 S2b: A', 'E11 S2b: B']);
    const a15 = a15Reading();
    opening(note, 'S2(b)', sc, a15);
    const live = await openLive(sc, note, a15);
    try {
      const [a, b] = live.ids as [AppSessionId, AppSessionId];
      // B first, so it is registered and idle when A lists; B launches with S2B_B_USD, A with the rest
      await show(sceneOf(live), b);
      await launchSession(live, 'B', b, { reserve: { usd: SITTING_CAP_USD.s2b - S2B_B_USD, for: 'session A' } });
      await sendFromComposer(live, b, S2_PROMPTS.ready);
      await drive(live, live.pane, b, 'B’s first turn', async () => mainTurnsEnded(await events(live, b)).length > 0 && (await idleNow(live, b)));
      await show(sceneOf(live), a);
      await launchSession(live, 'A', a);
      await sendFromComposer(live, a, S2_PROMPTS.list);
      await drive(live, live.pane, a, 'A’s listing', async () => mainTurnsEnded(await events(live, a)).length > 0 && (await idleNow(live, a)));
      await unfoldWork(live.pane); // the listing folds with its turn's work, as the owner opens it

      // the word cut (T81): a read listing is one counted line, "Listed N agents", opening in place onto its sections
      const listing = live.pane.locator('.transcript-listing').last();
      await expect(listing).toBeVisible();
      const listed = listing.getByRole('button', { name: /^Listed \d+ agents?$/ });
      if ((await listed.getAttribute('aria-expanded')) === 'false') await listed.click();
      await expect(listed).toHaveAttribute('aria-expanded', 'true');
      const peers = listing.locator('.transcript-listing-section[data-section="Peer sessions"] li.transcript-listing-entry');
      const names = await peers.evaluateAll((lis) => lis.map((li) => li.getAttribute('data-name') ?? ''));
      note(`case S2(b): A's listing ${JSON.stringify((await listing.textContent())?.trim())}; peer rows ${JSON.stringify(names)}`);
      expect(names, 'one peer session listed: B').toHaveLength(1);
      const name = names[0]!;
      const row = peers.first();
      await row.getByRole('button', { name: `Message ${name}`, exact: true }).click();
      const composer = row.locator('[data-part="peer-composer"]');
      await composer.locator('textarea').fill(S2_TEXT.b);
      const promptsBefore = outUsers(sessionRows(live, a)).length;
      await composer.getByRole('button', { name: 'Send', exact: true }).click();
      const line = composer.locator('[data-part="peer-line"]');
      const lineNow = async () => {
        await row.scrollIntoViewIfNeeded({ timeout: 1_000 }).catch(() => {}); // the steer's turn below may scroll the column
        return ((await line.textContent({ timeout: 1_000 }).catch(() => null)) ?? '').trim();
      };
      // the word cut (T79): the line is the state, Sent; how it went is its tooltip and its description
      await drive(live, live.pane, a, 'A’s line reading sent', async () => (await lineNow()) === 'Sent');
      const lineText = await lineNow();
      const steer = outUsers(sessionRows(live, a)).slice(promptsBefore)[0]?.frame as { message?: { content?: unknown }; priority?: string } | undefined;
      const sends = ofKind(await events(live, a), 'tool.use').filter((e) => e.toolName === 'SendMessage' && e.agentId === null);
      note(`case S2(b): the steer A was sent ${JSON.stringify(steer)}; A's SendMessage inputs ${JSON.stringify(sends.map((e) => e.input))}; A's line ${JSON.stringify(lineText)}`);
      expect(contentText(steer?.message?.content), 'relay.ts’s message wording').toBe(relayText({ kind: 'peer', address: name, name, mode: 'message' }, S2_TEXT.b));
      expect(steer?.priority).toBe('next');
      expect(lineText).toBe('Sent');
      await expect(line).toHaveAccessibleDescription(/ sent it with SendMessage$/);

      // B: the message from another session arrives (its own peer turn) and draws as an inbound row
      let inbound: Extract<SessionEvent, { kind: 'peer.message' }> | undefined;
      await expect.poll(async () => (inbound = ofKind(await events(live, b), 'peer.message').find((e) => e.text.includes(S2_TEXT.b))) !== undefined, { timeout: 120_000, message: 'B’s peer.message' }).toBe(true);
      await show(sceneOf(live), b);
      await drive(live, live.pane, b, 'B’s peer turn', async () => idleNow(live, b));
      await unfoldWork(live.pane); // UX wave U3 (O-12): the message's line folds with the peer's turn, as the owner opens it
      const shown = live.pane.locator('.transcript-peer[data-peer="inbound"]').filter({ hasText: 'E11 S2b' });
      await expect(shown, 'B’s transcript shows the message from another session').toBeVisible({ timeout: 15_000 });
      note(`case S2(b): B's peer.message ${JSON.stringify(inbound)}; B's row ${JSON.stringify((await shown.textContent())?.trim())}`);
      expect(inbound!.midTurn).toBe(false);
      note('case S2(b): PASS');
    } finally {
      await closeLive(live);
    }
  });
});
