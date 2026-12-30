// The two-build check: this checkout's built app and another build's, meeting on one profile or as two machines. The other
// build is the peer the gate checked out and built beside this checkout (MAWS_E2E_PEER_ROOT: its root, with its own out/
// and node_modules; gate.yml's PEER_E2E and the `Peer:` trailer scripts/ci-gate.sh writes, the merge base with master
// unless `--peer` names another). Without a peer the group runs nothing. Of the two builds the older is the one of the
// lower WIRE_MINOR (on a tie, the peer). One scene stands for each way two builds meet:
//   (update)     the older app keeps a session across its quit; the newer app has the keeper's `mawsd` restart onto its
//                own build, whose engine host adopts the session at the kept host's handover;
//   (downgrade)  the same crossing the other way round;
//   (a video, the peer's app for this build's machine)  an app of the peer's build reaches a `mawsd` of this one over RL2;
//   (a video, the peer's phone page)  desk-web as the peer built it, over this build's hub and machine.
// What one feature stores or sends is not crossed here: its schema and its readers' unit tests hold that. A scene that
// needs a peer from before some landing goes once no build that old is met: the gate's own peer, a merge base, is never
// older than this file.
// Both builds list `host.holder`, as every build since wire 3.21 does, so a kept engine host always hands over; what an
// app meets on a host that cannot is e2e/supervisor.spec.ts's.
// Across the gap, OX1's negotiation (src/shared/ipc/wire.ts): a peer drops an event or an object key it lacks (the
// tolerant reader, logged once) and refuses nothing else a peer of its major sends, so neither end logs a refusal.
// Run by `pnpm e2e:cross-build` (MAWS_CROSS_BUILD_E2E=1), which the gate adds to a run whose tree and peer differ in
// WIRE_MINOR (.github/scripts/gate-plan.mjs).
// An equal wire: a change to a stored form alone takes no WIRE_MINOR bump, yet a go-back to the build the machines run
// reads it, so scripts/ci-gate-peer.mjs admits a peer of this build's own wire when it is named with --peer-exact beside
// this group in --gates. No minor is crossed then: the assertions that hold a crossing of one (OX1's additive rule, the
// hello at its own minor) are skipped, each said in the report as a skipped check naming the wire (skipWireSkew).
import { spawn as spawnChild } from 'node:child_process'; // the peer's desk-web build
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { daemonPaths } from '@shared/daemon/files';
import { reachMachine } from '../src/mawsd/machine-client';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import type { CommandInput } from '@shared/ipc/schema';
import { classifyWireChange, type WireManifest } from '@shared/ipc/wire';
import { HOLDER_CAPABILITY } from '@shared/host/socket-protocol';
import { addressOf } from '../src/shared/machine/address';
import { machineProjectId } from '../src/shared/machine/project-ids'; // a plain folder's project on B
import { SHEET_WORDS } from '../src/renderer/src/sheet/copy';
import { FAKE_SMINOS, seedRecord } from '../test/support/sheet-records'; // a question record seeded with its files; the stand-in door
import { PLACED, placedFiles, placedQuestion, SHEET_MEDIA } from '../test/support/sheet-files';
import { addressed } from './support/address';
import { invoke, replaySpec, turnsJournal, value } from './support/c7-replay';
import { fitTo } from './support/cross-build-samples';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { seedTranscripts } from './support/maws-tools';
import { isAlive } from './support/processes';
import { B_NAME, startRemoteScene, type RemoteScene } from './support/remote-scene';
import { activeMainTab } from './support/shell';
import { SideJournal } from './support/side-replay';
import { sidebarRow, waitingRowInEither } from './support/sidebar';
import { stubSpec } from './support/stub-engine';
import { adoptedOf, attentionOf, eventsOf, isRequestRow, pendingPermissions, PROMPT, statusOf, suffix, TAIL_ITEM, tailFixture, withScratch, type Scratch } from './support/supervisor-scratch';

const PEER = process.env.MAWS_E2E_PEER_ROOT || null;
test.skip(process.env.MAWS_CROSS_BUILD_E2E !== '1', 'the two-build check runs under pnpm e2e:cross-build (MAWS_CROSS_BUILD_E2E=1)');
test.skip(PEER === null, 'no peer build beside this checkout (MAWS_E2E_PEER_ROOT): the gate builds one for a run whose Peer: trailer names it');

const ROW_MS = '250'; // the kept turn: about 11 s from the prompt to the request, 10 s from the answer to the result

// ---- the two builds ---------------------------------------------------------------------------------------------------

interface Build {
  label: string;
  root: string | undefined; // launch.ts's `root`: undefined for this checkout
  manifest: WireManifest; // its src/shared/ipc/wire-manifest.json, which its wire.test.ts holds its code to
}
const wireOf = (build: Build) => `${build.manifest.major}.${build.manifest.minor}`;
// Whether two builds speak one wire (builds() holds their majors equal), and the report's word for a wire-skew assertion
// skipped for such a pair: skipped, not passed, since it would hold nothing
const sameWire = (a: Build, b: Build) => a.manifest.minor === b.manifest.minor;
const skipWireSkew = (build: Build, check: string) =>
  test.info().annotations.push({ type: 'skipped check', description: `${check}: both builds speak wire ${wireOf(build)} (equal wire: stored forms only), so no minor is crossed` });
const commandInput = (build: Build, name: string) => (build.manifest.entries[`commands.${name}`] as { input: unknown }).input;
const sourceOf = (build: Build, path: string) => {
  const file = join(build.root ?? REPO_ROOT, path);
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
};

function buildAt(root: string, label: string): Build {
  const path = join(root, 'src/shared/ipc/wire-manifest.json');
  if (!existsSync(path)) throw new Error(`${label} at ${root} has no ${path}: a build before protocol 3 has no minor to cross`);
  return { label, root: root === REPO_ROOT ? undefined : root, manifest: JSON.parse(readFileSync(path, 'utf8')) as WireManifest };
}

function builds(): { older: Build; newer: Build; here: Build; peer: Build } {
  const here = buildAt(REPO_ROOT, 'this build');
  const peer = buildAt(PEER!, 'the peer');
  expect(peer.manifest.major, `the peer speaks wire ${wireOf(peer)} and this build ${wireOf(here)}: the group checks two builds of one major`).toBe(here.manifest.major);
  const [older, newer] = here.manifest.minor < peer.manifest.minor ? [here, peer] : [peer, here];
  // OX1's rule between the two, as between two minors: within a major nothing may change but additively (a JSON Schema
  // rendering rebased after a zod upgrade reads as breaking here too; such a pair is not one this check can vouch for)
  if (sameWire(older, newer)) skipWireSkew(here, "OX1's additive rule from the older minor to the newer (classifyWireChange)");
  else expect(classifyWireChange(older.manifest, newer.manifest).breaking, `${older.label} (wire ${wireOf(older)}) to ${newer.label} (wire ${wireOf(newer)})`).toEqual([]);
  return { older, newer, here, peer };
}
// Whether a build's engine host hands its sessions over and its clients ask it to (`host.holder`)
const holds = (build: Build) => build.manifest.capabilities.includes(HOLDER_CAPABILITY);
// Whether a build's window keeps a space of tabs per session, reached from the sidebar of two views (both of 2026-12-24)
const keepsSpaces = (build: Build) => ["'spaces'", "'sidebar.view'"].every((key) => sourceOf(build, 'src/shared/ipc/schema/layout.ts').includes(key));

// ---- one crossing -----------------------------------------------------------------------------------------------------

// A launch from this checkout's defaults, fitted to the build whose app receives it.
async function launchOn(build: Build, page: Page, id: string, replay: string, s: Scratch): Promise<void> {
  const input = fitTo(commandInput(build, 'session.launch'), { spec: replaySpec(id, replay, { cwd: s.repo }) });
  expect(value(await invoke(page, 'session.launch', input as CommandInput<'session.launch'>))).toMatchObject({ status: 'launching' });
  await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as AppSessionId })).process).toBe('ready');
}
const turnEnded = (page: Page, id: AppSessionId, timeout = 60_000) =>
  expect.poll(async () => (await statusOf(page, id)).turn === null && (await eventsOf(page, id)).some((e) => e.kind === 'turn.ended'), { timeout, message: 'the turn has ended' }).toBe(true);

// What a receiver logs when it refuses what the other build sent (src/main/hosts/supervisor.ts; src/shared/host/runtime.ts
// and socket-server.ts). A key or an event a build lacks is dropped and logged as such (DROPPED), which is no refusal.
// A handler's own output its registry refuses is logged too (`produced an invalid output`): a wire fault either way.
const MAIN_REFUSES = /\[hosts\] (?:dropped a malformed message from engine-host|dropped engine-host's invalid |engine-host answered \S+ with an invalid output|dropped engine-host's response to unknown request)|\[ipc\] \S+ produced an invalid output/;
const HOST_REFUSES = /dropped a malformed message from main|closed the client: |closed a connection: |refused to emit |\[host\] \S+ produced an invalid output/;
const DROPPED = /dropped \S+ from .*, a field this build does not know|dropped engine-host's event \S+: not in this build's event registry/;
const INVALID_LAYOUT = /\[layout\] .+ is not a valid value/; // what a window says of a stored layout value it refuses (stores/layout-read.ts, stores/spaces-stored.ts), a warning
// What an app's build check logs as it asks a private `mawsd` of another build to restart (src/main/hosts/daemon.ts, watchDaemon)
const restartAsked = (daemonPid: number) => new RegExp(`\\[hosts\\] mawsd pid ${daemonPid} runs build \\S+, this app's is \\S+; asking it to restart`);

// The keeper's app starts a session on the stub engine under a session host (a replay launch survives no handover), its
// chat in front, and quits mid-turn, the auto-mode denial and the request still ahead; its `mawsd` and engine host run on.
// The other build's app has that `mawsd` restart onto its own build, whose engine host adopts the session once the kept
// host has handed over: the same engine process, its tail read by the new owner, its request answered and its turn played
// to the end. The window that opened in the middle of that restart draws the session's chat as it was left, and refuses no
// stored layout value.
async function crossing(s: Scratch, keeper: Build, attacher: Build): Promise<string[]> {
  const said: string[] = [`${keeper.label} (wire ${wireOf(keeper)}) keeps a session; ${attacher.label} (wire ${wireOf(attacher)}) attaches`];
  const stub = s.useStub({ rowMs: Number(ROW_MS) });
  // Reading a live launch's first page also asks for its transcript. A made-up app id has none.
  const other = seedTranscripts(join(s.userData, 'claude-config'), s.repo, ['Launch after handover'])[0]!;

  const first = await s.launch({ MAWS_E2E_QUIT_ANSWER: 'keep', MAWS_E2E_REPLAY_ROW_MS: ROW_MS }, keeper.root);
  const own = await s.ready(first.page, (st) => st.daemon !== null);
  expect(own, `${keeper.label} on its own supervisor`).toMatchObject({ matches: 'same', supervisor: { buildId: own.appBuildId } });
  const kept = own.supervisor!;
  const keeperDaemon = own.daemon!.pid;
  const id = await s.record(first.page);
  const input = fitTo(commandInput(keeper, 'session.launch'), { spec: stubSpec(stub, id, tailFixture(s.root), { cwd: s.repo }) });
  expect(value(await invoke(first.page, 'session.launch', input as CommandInput<'session.launch'>))).toMatchObject({ status: 'launching' });
  await expect.poll(async () => (await statusOf(first.page, id)).process).toBe('ready');
  // the session's chat in front, before its turn, whose pace the quit below counts on
  const chat = keepsSpaces(keeper) && keepsSpaces(attacher) ? `session:${await addressed(first.page, id)}` : null;
  if (chat !== null) {
    await (await sidebarRow(first.page, { appSessionId: id })).click();
    await expect(activeMainTab(first.page), 'the session’s chat in front').toHaveAttribute('data-tab-id', chat, { timeout: 20_000 });
    await expect.poll(() => existsSync(join(s.userData, 'layout.json')) && readFileSync(join(s.userData, 'layout.json'), 'utf8').includes(id), { message: `${keeper.label} stored it` }).toBe(true);
  } else test.info().annotations.push({ type: 'skipped check', description: 'the stored layout: one of the two builds is from before the spaces of tabs' });
  // RW12: the shell and unsent draft live in different places from the engine. Check both after its handover.
  const cut = process.env.RW_TRANSITION === 'cut';
  const resume = cut || process.env.RW_TRANSITION === '1' ? await leaveWork(first.page, id, s) : null;
  value(await invoke(first.page, 'session.send', { appSessionId: id, content: PROMPT }));
  await expect.poll(async () => (await eventsOf(first.page, id)).length, { message: 'a few rows have streamed' }).toBeGreaterThan(5);
  const engine = (await statusOf(first.page, id)).pid;
  expect(engine, 'the kept session runs a process (the stub, under a session host)').not.toBeNull();
  expect(first.maws.consoleErrors()).toEqual([]);
  await s.quit(first);
  if (resume) expect(first.quitLines()).toContainEqual(expect.stringMatching(/^quit-guard: 1 mid-turn, (?:1 busy terminal, )?not asked: they outlive the app$/));
  else expect(first.quitLines()).toContain('quit-guard: 1 mid-turn, not asked: they outlive the app');
  expect(isAlive(kept.pid), 'the kept supervisor outlives its app').toBe(true);
  const seqAtQuit = Math.max(...s.journal(id).map((r) => r.seq));
  // The install stopped between services: the old daemon has left, nothing started the new one.
  // Wait for the pending question in that gap, not just for a live process.
  if (cut) {
    const reached = await reachMachine(daemonPaths(s.userData), { build: 'rw12' });
    if (!reached.ok) throw new Error(reached.why);
    try {
      expect(await reached.link.request('daemon.restart', undefined)).toMatchObject({ ok: true });
    } finally {
      reached.link.close();
    }
    await expect.poll(() => isAlive(keeperDaemon), { timeout: 30_000 }).toBe(false);
    expect(isAlive(kept.pid)).toBe(true);
    expect(isAlive(engine!)).toBe(true);
    said.push('  interrupted: mawsd gone, supervisor and engine still running');
  }
  await expect.poll(() => s.journal(id).some(isRequestRow), { timeout: 30_000, message: 'the request reaches the journal while no app runs' }).toBe(true);

  // the other build's app: the keeper's mawsd restarts onto its build, the kept host hands over, and a host of its build adopts
  const second = await s.launch({}, attacher.root);
  // Two builds of one wire may bundle the same engine host (a change of the renderer's alone): then nothing hands over
  const { appBuildId: build } = value(await invoke(second.page, 'host.status', undefined));
  test.skip(build === kept.buildId, `${keeper.label} (wire ${wireOf(keeper)}) and ${attacher.label} (wire ${wireOf(attacher)}) bundle one engine host, build ${kept.buildId}: there is no other build's engine host to attach to`);
  const served = await s.ready(second.page, (st) => st.supervisor!.pid !== kept.pid && st.daemon !== null && st.daemon.pid !== keeperDaemon, 90_000);
  expect(served, `${attacher.label} on a supervisor of its own build at once`).toMatchObject({ matches: 'same', supervisor: { buildId: build, exitWhenIdle: false } });
  await expect.poll(() => isAlive(kept.pid), { timeout: 15_000, message: 'the kept supervisor is gone' }).toBe(false);
  await expect.poll(() => isAlive(keeperDaemon), { timeout: 15_000, message: 'the keeper’s mawsd is gone' }).toBe(false);
  if (!cut) expect(second.output(), `${attacher.label}'s main asks the keeper's mawsd, of another build, to restart`).toMatch(restartAsked(keeperDaemon));
  const hello = `client connected: appPid ${served.daemon!.pid} build ${build} wire ${wireOf(attacher)} capabilities [`;
  if (sameWire(keeper, attacher)) skipWireSkew(keeper, "the hello to the kept host across the minor, at the attacher's wire (host.log)");
  else expect(s.log(), 'host.log: the attaching app’s mawsd’s hello to the kept host, at its own minor').toContain(hello);
  expect(s.log(), 'host.log: the kept host handed over').toContain('exiting (handover)');
  await expect(second.page.locator('[data-banner-host]').getByRole('status').filter({ hasText: /Updated\. Finishes when / }), 'no update banner: the kept host hands over, never waits for idle').toHaveCount(0);
  await expect.poll(() => adoptedOf(second.page, id), { timeout: 60_000, message: 'the kept session adopted' }).toBe(true);
  expect((await statusOf(second.page, id)).pid, 'the same engine process').toBe(engine);
  said.push(`  handed over: supervisor pid ${kept.pid} (build ${kept.buildId}) exited by the handover; pid ${served.supervisor!.pid} (build ${build}) adopted the session (engine pid ${engine})`);

  // the window, whose first reads can fall in the restart: a read it refused is asked again, never taken for "no session"
  // or "no launches" (2026-10-31: New chat stayed disabled and restored tabs were lost until the app was reopened)
  if (chat !== null) {
    await expect(activeMainTab(second.page), 'the session’s chat in front, as it was left').toHaveAttribute('data-tab-id', chat, { timeout: 20_000 });
    expect((await second.page.consoleMessages({ filter: 'all' })).map((message) => message.text()).filter((text) => INVALID_LAYOUT.test(text)), `${attacher.label} takes every stored layout value`).toEqual([]);
  }
  if (attacher.root === undefined) await expect(second.page.locator('[data-region="sidebar"]').getByRole('button', { name: 'New chat', exact: true }), 'New chat, once this build’s mawsd serves').toBeEnabled({ timeout: 30_000 });

  if (resume) said.push(await resume(second.page));
  // the tail: what was journaled while no app ran reaches this build, its live derivation included
  const atAttach = await eventsOf(second.page, id);
  const seqOf = (e: SessionEvent) => Number(suffix(e.id).split(':')[0]);
  expect(atAttach.filter((e) => seqOf(e) > seqAtQuit).length, 'events from rows journaled after the keeper had exited').toBeGreaterThan(0);
  await expect.poll(async () => (await attentionOf(second.page, id, 'auto_mode_unavailable')).map((i) => i.summary), { message: 'the denial’s Needs-you item, derived from the tail' }).toEqual([TAIL_ITEM]);
  await expect.poll(async () => (await pendingPermissions(second.page, id)).length, { message: 'the request raised while away, once' }).toBe(1);

  // a launch on the successor plays a turn; the kept request answered there, the adopted session plays on
  const launched = await s.record(second.page, other);
  await launchOn(attacher, second.page, launched, turnsJournal(s.root, 'launch', 1), s);
  value(await invoke(second.page, 'session.send', { appSessionId: launched, content: 'turn 1' }));
  await turnEnded(second.page, launched, 30_000);
  const requested = (await eventsOf(second.page, id)).find((e) => e.kind === 'permission.requested') as Extract<SessionEvent, { kind: 'permission.requested' }>;
  value(await invoke(second.page, 'session.answer', { appSessionId: id, requestId: requested.requestId, answer: { kind: 'permission', decision: 'allow', scope: 'once' } }));
  await turnEnded(second.page, id);
  expect(s.journal(id).filter((r) => r.direction === 'out' && r.frame.type === 'user'), 'the prompt was written once').toHaveLength(1);
  said.push('  served: the adopted session played its turn to the end on the successor; a launch played its turn there too');

  // neither end refused what the other build sent; what either dropped as unknown is named
  const appLines = second.output().split('\n');
  expect(appLines.filter((l) => MAIN_REFUSES.test(l)), `${attacher.label}'s main refuses nothing ${keeper.label}'s supervisor sent`).toEqual([]);
  expect(s.log().split('\n').filter((l) => HOST_REFUSES.test(l)), 'neither supervisor refuses what the other build sent').toEqual([]);
  const dropped = [...appLines, ...s.log().split('\n'), ...s.daemonLog().split('\n')].filter((l) => DROPPED.test(l));
  said.push(dropped.length === 0 ? '  dropped: nothing, at either end' : `  dropped (the tolerant reader): ${dropped.map((l) => l.trim()).join(' | ')}`);
  expect(second.maws.consoleErrors()).toEqual([]);
  return said;
}

async function leaveWork(page: Page, appSessionId: AppSessionId, s: Scratch) {
  const { ptyId, pid } = value(await invoke(page, 'pty.spawn', { appSessionId, label: 'terminal', cwd: s.repo, cols: 80, rows: 24, shell: '/bin/sh', args: [] }));
  const host = value(await invoke(page, 'pty.hostState', undefined)).pid;
  expect(host).not.toBeNull();
  const draft = { doc: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Still writing' }] }] }, attachments: [], updatedAt: new Date().toISOString() };
  value(await invoke(page, 'session.drafts.set', { appSessionId, draft, replaces: null }));
  const check = async (where: Page, name: string) => {
    const file = join(s.root, name);
    value(await invoke(where, 'pty.write', { ptyId, data: `echo $$ > ${shellQuoted(file)}\n` }));
    await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8').trim(), { timeout: 15_000 }).toBe(String(pid));
  };
  await check(page, 'before');
  return async (next: Page) => {
    expect(value(await invoke(next, 'session.drafts.get', { appSessionId }))).toEqual(draft);
    expect(value(await invoke(next, 'pty.list', undefined)).ptys).toContainEqual(expect.objectContaining({ ptyId, pid, alive: true }));
    expect(value(await invoke(next, 'pty.hostState', undefined)).pid).toBe(host);
    await check(next, 'after');
    return `  the draft survived; the same shell (pid ${pid}) under pty host ${host} took input`;
  };
}

const record = (lines: string[]) => {
  test.info().annotations.push({ type: 'cross-build', description: lines.join('\n') });
  for (const line of lines) console.log(`[cross-build] ${line}`);
};

test.beforeEach(() => test.setTimeout(240_000));

const noHandover = (peer: Build) => `the peer (wire ${wireOf(peer)}) lists no ${HOLDER_CAPABILITY}: a build from before the handover, which no machine runs`;

test('(update) the older build’s app keeps a session across its quit; the newer build’s app has its mawsd restart, adopts the session at the handover, draws its chat as it was left and offers New chat, and plays its turn to the end', async () => {
  const { older, newer, peer } = builds();
  test.skip(!holds(peer), noHandover(peer));
  await withScratch('xb-update', async (s) => record(await crossing(s, older, newer)));
});

test('(downgrade) the newer build’s app keeps a session across its quit; the older build’s app has its mawsd restart, adopts the session at the handover, draws its chat as it was left, and plays its turn to the end', async () => {
  const { older, newer, peer } = builds();
  test.skip(!holds(peer), noHandover(peer));
  await withScratch('xb-downgrade', async (s) => record(await crossing(s, newer, older)));
});

// ---- the peer as another machine's app, and as the phone's page ----------------------------------------------------------
// Two surfaces another build reaches this build's machine from. The record is a question with a picture and a recording
// placed in its context and a second recording in its list (test/support/sheet-files.ts), their bytes under the record:
// neither surface reads a file of another machine, so each draws a recording as its name and the sentence. Every word and
// path is invented.
//   (a video, the peer's app for this build's machine)  machine B is a private `mawsd` of this build holding a session
//                                          MAWS runs on a replay, with the record; the peer's app as A reaches it over
//                                          RL2, takes B's view whole, draws the question, the picture from B's body, and
//                                          a Send from it reaches B's door.
//   (a video, the peer's phone page)       desk-web built at the peer (its own `build` script, in the peer's checkout) is
//                                          the page the hub serves, which with the machine is this build's
//                                          (apps/desk-web/test/local/endpoint.ts). The page draws the question from the
//                                          session's cards, asks the machine for no body, and a Send under the passkey
//                                          reaches the door.
const C9_SESSION_TITLE = 'Recordings on B';
// What either end would log had it refused the other's sheet: the validation's own words (src/shared/ipc/validate.ts)
const SHEET_REFUSED = /invalid (?:input for|output of) sheet\./;
// Whether the peer's sheet components draw a placed file and a recording
const drawsRecordings = (peer: Build) => sourceOf(peer, 'src/shared/sheet/placed.ts') !== '';
const drawsRecordingsWhy = (peer: Build) => `the peer (wire ${wireOf(peer)}) has no src/shared/sheet/placed.ts: a build from before a question's recordings`;

const C9_PEER_SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c9';
const C9_PEER_ASK = 'Show me the recordings on B.';
// A word for a shell's single quotes
const shellQuoted = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;

/** The two machines, once A's link to B is up and B's session's question waits. */
interface RecordingsOnB {
  b: RemoteScene['b'];
  app: string; // B's app session, whose engine session is C9_PEER_SESSION
  a: MawsLaunch;
  /** B's door's lines in the session's record (its inbox), as the stand-in appended them. */
  inbox(): { kind: string; id?: string; by: string; picks?: string[] }[];
  /** A's main log, as it stands. */
  aLog(): string;
}

// Machine B, a private `mawsd` of this build holding a session MAWS runs on a replay, its door the stand-in and its record
// the placed question's, seeded once the session is B's; A, `aBuild`'s app,
// reaches it over RL2. B's log is attached for a failure; both machines' processes end on every way out.
async function recordingsOnB(aBuild: Build, body: (scene: RecordingsOnB) => Promise<void>, machineRoot?: string): Promise<void> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-xb-c9-')));
  const aUserData = mkdtempSync(join(tmpdir(), 'maws-xb-c9-a-'));
  const [checkout, journals, bHome] = ['b-checkout', 'journals', 'b-home'].map((name) => join(root, name)) as [string, string, string];
  for (const dir of [checkout, journals, bHome]) mkdirSync(dir);
  const door = join(root, 'sminos');
  writeFileSync(door, `#!/bin/sh\nexec ${shellQuoted(process.execPath)} ${shellQuoted(FAKE_SMINOS)} "$@"\n`, { mode: 0o755 });
  const journal = new SideJournal(C9_PEER_SESSION, checkout);
  const prompt = journal.prompt();
  journal.reply(prompt, 'The recordings are on your sheet.');
  journal.completed(prompt);
  const fixture = journal.write(journals, 'b-recordings');
  let scene: RemoteScene | null = null;
  let passed = false;
  let a: MawsLaunch | null = null;
  try {
    const sc = (scene = await startRemoteScene({
      scratch: join(root, 'scene'),
      aUserData,
      b: {
        ...(machineRoot !== undefined && { buildRoot: machineRoot }),
        root: '/tmp', // the replay writes the session's transcript only into a config home that is its own real path
        env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, DISABLE_AUTOUPDATER: '1', HOME: bHome, MAWS_SMINOS_CLI: door },
        prepare: ({ claudeConfigDir }) => {
          writeFileSync(join(claudeConfigDir, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [checkout]: { hasTrustDialogAccepted: true } } }));
          writeFileSync(join(claudeConfigDir, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'default' } }));
        },
      },
    }));
    const { b } = sc;
    // B's session, started over its machine.sock as its own app's composer starts one; its first turn ends at once
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: checkout });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const started = await b.request<{ status: string }>('session.start', { appSessionId: app, message: { content: C9_PEER_ASK, display: C9_PEER_ASK }, options: {} });
    expect(started.status, `B's session starts: ${JSON.stringify(started)}`).not.toBe('needs_trust');
    // B's own word: the session's first turn ended under the replay's engine session, and B's index binds it
    type Status = { process: string; turn: unknown; engineSessionId: string | null };
    await expect
      .poll(async () => {
        const status = await b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
        return status !== null && status.process === 'ready' && status.turn === null ? status.engineSessionId : null;
      }, { timeout: 60_000, message: 'B’s session ends its first turn' })
      .toBe(C9_PEER_SESSION);
    await expect.poll(async () => (await b.request<{ sessions: { engineSessionId: string | null }[] }>('session.list', {})).sessions.some((x) => x.engineSessionId === C9_PEER_SESSION), { timeout: 60_000, message: 'B’s index binds the session' }).toBe(true);
    // the record, once the session it is of is B's, its files' bytes in it
    seedRecord(b.sminosHome, 'two-surfaces', 'before', C9_PEER_SESSION, (state) => ({ ...state, questions: [placedQuestion(1, 'run.mp4')], nextId: 2 }), placedFiles());
    await expect.poll(async () => (await b.request<{ id: string }[]>('attention.list')).map((item) => item.id), { timeout: 60_000, message: 'B’s attention holds the question' }).toContain(`sheet:${C9_PEER_SESSION}:q1`);

    // listed before A starts, so A's first snapshot of B finds the row
    await sc.sminos.list({ engine: C9_PEER_SESSION, app, owners: [sc.member], project: machineProjectId((await sc.org.chain()).org, B_NAME), title: C9_SESSION_TITLE, cwd: checkout });
    const launched = (a = await launchMaws({ userData: aUserData, ...(aBuild.root !== undefined && { root: aBuild.root }), env: { MAWS_DEV_ORG: sc.devOrgDir(false), MAWS_MACHINE_NAME: 'A' } }));
    const { page } = launched;
    type Machine = { ref: string; state: string; capabilities?: string[] };
    const machineB = async () => (value(await invoke(page, 'machines.list', undefined)).machines as Machine[]).find((m) => m.ref === b.ref);
    await expect.poll(async () => (await machineB())?.state ?? null, { timeout: 60_000, message: 'A’s link to B comes up over the relay' }).toBe('up');
    expect((await machineB())?.capabilities ?? [], 'B’s endpoint lists rl2.sheet').toContain('rl2.sheet');
    const inboxFile = join(b.sminosHome, 'sheet', C9_PEER_SESSION, 'inbox.jsonl');
    await body({
      b,
      app,
      a: launched,
      inbox: () => (existsSync(inboxFile) ? readFileSync(inboxFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as ReturnType<RecordingsOnB['inbox']>[number]) : []),
      aLog: () => ['main.log.1', 'main.log'].map((name) => join(aUserData, 'logs', name)).filter((file) => existsSync(file)).map((file) => readFileSync(file, 'utf8')).join(''),
    });
    passed = true;
  } finally {
    // each step on its own, so a failed one stops none after it: both machines' processes end whatever came before
    await settle([
      () => (scene !== null && !passed ? test.info().attach('b.log', { body: scene.b.log(), contentType: 'text/plain' }) : undefined), // B's own words, for a failure
      () => a?.cleanup(),
      () => scene?.stop(),
      () => rmSync(aUserData, { recursive: true, force: true }),
      () => rmSync(root, { recursive: true, force: true }),
    ], passed);
  }
}

/**
 * A scene's teardown: every step runs, whatever an earlier one threw. The first step's error is thrown where the scene
 * itself passed (`passed`), and otherwise logged, so the scene's own failure is the one reported.
 */
async function settle(steps: (() => unknown)[], passed: boolean): Promise<void> {
  const errors: unknown[] = [];
  for (const step of steps) {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length === 0) return;
  if (passed) throw errors[0];
  for (const error of errors) console.error('[cross-build] a teardown step failed after the scene did:', error);
}

/** The recordings an open question holds, by hash, over the open questions of a sheet.view page as the reader that took it passed them. */
const videosViewed = (viewed: unknown) =>
  (viewed as { value: { items: { part: string; question?: { videos?: { sha256: string }[] } }[] } }).value.items.flatMap((item) => (item.part === 'open' ? (item.question?.videos ?? []) : [])).map((video) => video.sha256);

test('(a video, the peer’s app for this build’s machine) the peer’s app reaches a mawsd of this build as B: it takes B’s view with the recordings, draws the question with each recording as its own build draws one and the picture from B, and a Send of it reaches B’s door; nothing refused', async () => {
  const pair = builds();
  const peer = process.env.RW_CLIENT === 'current' ? pair.here : pair.peer;
  const here = process.env.RW_MACHINE === 'prior' ? pair.peer : pair.here;
  test.skip(!drawsRecordings(peer), drawsRecordingsWhy(peer));
  test.setTimeout(480_000);
  const said = [`${peer.label} (wire ${wireOf(peer)}) as A; ${here.label} (wire ${wireOf(here)}) as machine B`];
  await recordingsOnB(peer, async ({ b, app, a, inbox, aLog }) => {
    const { page } = a;
    // B's view, as the peer's app reads it: taken whole, the recordings in it (the open question is a loose object there)
    const viewed = await page.evaluate(([session, machine]) => window.maws.invoke('sheet.view' as never, { session, page: 0 } as never, machine as never), [C9_PEER_SESSION, b.ref] as const);
    expect((viewed as { ok: boolean }).ok, `B's sheet.view, read by ${peer.label}'s app: ${JSON.stringify(viewed)}`).toBe(true);
    expect(videosViewed(viewed), 'the view the peer’s app took holds both recordings').toEqual([SHEET_MEDIA.mp4.id, SHEET_MEDIA.webm.id]);

    // the peer's card, from B's session's waiting row
    const row = await waitingRowInEither(page, addressOf(b.ref, app));
    await expect(row, `B's question among what waits in the peer's sidebar\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 90_000 });
    await row.click();
    const card = page.locator('[data-sheet-tool] [data-sheet-question="q1"]');
    await expect(card).toBeVisible({ timeout: 60_000 });
    const context = card.locator('[data-sheet-markdown]');
    const inline = sourceOf(peer, 'src/renderer/src/tools/sheet/host.ts').includes('readRemotePicture');
    const pictureLink = context.locator('[data-chip="path"]', { hasText: PLACED.picture });
    if (!inline) {
      await expect(pictureLink, 'the placed picture: its path link').toBeVisible();
      await expect(card.locator('img'), 'not drawn until its row opens').toHaveCount(0);
    }
    await expect(card.locator('video, button[aria-label^="Play"]'), 'recordings play on B').toHaveCount(0);
    await expect(context.locator(`[data-attached-file="${SHEET_MEDIA.mp4.id}"] [data-attached-cannot]`), 'the placed recording: its name and the sentence').toContainText('run.mp4');
    const listed = card.locator(`[data-sheet-reference="${SHEET_MEDIA.webm.id}"]`);
    await listed.getByRole('button').first().click();
    await expect(listed.locator('[data-attached-cannot]'), 'the listed recording, opened').toContainText('run.webm');
    said.push('  the peer: each recording its name and the sentence');
    // RW10 draws a picture in place, including on an older machine via sheet.body.
    if (!inline) await pictureLink.click();
    const picture = inline
      ? context.locator(`[data-attached-file="${SHEET_MEDIA.picture.id}"] img`)
      : card.locator(`[data-sheet-reference="${SHEET_MEDIA.picture.id}"] img[data-reference-body="image"]`);
    await expect(picture, `the picture from B\n${b.log().slice(-3000)}`).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => picture.evaluate((image: HTMLImageElement) => [image.complete, image.naturalWidth]), { timeout: 10_000 }).toEqual([true, 160]);
    await expect(card.locator('video')).toHaveCount(0);

    // answered as any question: a Send of it reaches B's door
    const before = inbox().length;
    await card.getByRole('radio', { name: /^Something is off/ }).click();
    await page.locator('[data-sheet-tool]').getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect.poll(() => inbox().length, { timeout: 60_000, message: `B's inbox holds the answer\n${b.log().slice(-3000)}` }).toBe(before + 1);
    expect(inbox().slice(before).map((line) => [line.kind, line.id, line.by, line.picks])).toEqual([['answer', 'q1', 'maws', ['Something is off']]]);
    await expect(card.getByText(SHEET_WORDS.queued).or(card.getByText(SHEET_WORDS.queuedStopped)), 'the card reads its answer queued').toBeVisible({ timeout: 60_000 });

    expect(aLog().split('\n').filter((line) => MAIN_REFUSES.test(line) || SHEET_REFUSED.test(line)), `${peer.label}'s main refuses nothing B answered`).toEqual([]);
    expect(b.log().split('\n').filter((line) => SHEET_REFUSED.test(line)), `B refuses nothing ${peer.label}'s app sent`).toEqual([]);
    expect(a.consoleErrors()).toEqual([]);
    said.push(`  the picture from B drew ${inline ? 'inline' : 'in its row'}; a Send reached B’s door; nothing refused`);
  }, here.root);
  record(said);
});

// The peer's phone page: desk-web as the peer built it, its own `build` script run in the peer's checkout once a run
// (gate-peer.sh builds out/ alone there), served as the hub's static assets as the deployed hub serves the page (the
// local runner's DESK_HUB_ASSETS), and paired as cards-sheet.spec.ts pairs it. The hub and the machine are this build's: desk-web's harness (apps/desk-web/test/local/endpoint.ts, loaded through Vite's module runner
// as the desk's suites load it). The browser is the desk's: Chrome on a Mac (ci-kit.yml). Served by the hub, not answered
// from disk by the browser's own routing: a page so answered never opened its socket to the hub (run 48034375505).
let peerPageBuilt: { root: string; ms: Promise<number> } | null = null;
/** The peer's desk-web built in its checkout, once a worker: how long it took. Its process group ends on a timeout and with the worker. */
function peerPage(peer: Build): Promise<number> {
  const root = peer.root!;
  if (peerPageBuilt?.root !== root) {
    const started = Date.now();
    const ms = new Promise<number>((done, fail) => {
      const child = spawnChild('pnpm', ['--filter', 'desk-web', 'build'], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
      // the whole group, whatever its leader did: a descendant can outlive pnpm
      const stop = () => {
        try {
          process.kill(-child.pid!, 'SIGKILL');
        } catch {
          // the group is gone
        }
      };
      let output = '';
      for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk: Buffer) => (output = (output + String(chunk)).slice(-6000)));
      const timer = setTimeout(stop, 300_000);
      process.once('exit', stop);
      child.once('error', (error) => {
        clearTimeout(timer);
        fail(error);
      });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        stop(); // anything of the build still running once pnpm has ended
        process.off('exit', stop);
        if (code === 0) done(Date.now() - started);
        else fail(new Error(`the peer's desk-web build ended ${signal ?? `with ${code}`}:\n${output}`));
      });
    });
    peerPageBuilt = { root, ms };
  }
  return peerPageBuilt.ms;
}
// What the scene asks of the harness's world (apps/desk-web/test/local/endpoint.ts's World), which the e2e project does not compile
interface DeskWorld {
  url: string;
  ref: string;
  sheet: { home: string; asked: string[] };
  sminos: { s: { send(frame: Record<string, unknown>): void } };
  pairing(): Promise<{ code: string; approve(): Promise<void> }>;
  stop(): Promise<void>;
}
/** desk-web's harness, its hub serving `assets` (a built desk-web) as the page; loaded through Vite's module runner as the desk's suites load it. */
async function startDeskWorld(assets: string): Promise<DeskWorld> {
  const { runnerImport } = await import('vite');
  const { module } = await runnerImport<{ startWorld(options: { localhost: boolean }): Promise<DeskWorld> }>(join(REPO_ROOT, 'apps/desk-web/test/local/endpoint.ts'), { configFile: false, logLevel: 'error', resolve: { alias: { '@shared': join(REPO_ROOT, 'src/shared'), '@artifacts': join(REPO_ROOT, 'src/artifacts') } } });
  const was = process.env.DESK_HUB_ASSETS;
  process.env.DESK_HUB_ASSETS = assets; // read by the local runner the world spawns, at its start
  try {
    return await module.startWorld({ localhost: true }); // a passkey's relying party is `localhost`, never an address
  } finally {
    if (was === undefined) delete process.env.DESK_HUB_ASSETS;
    else process.env.DESK_HUB_ASSETS = was;
  }
}
/** A browser on the hub's origin, its page the one the hub serves, paired as the owner's phone. */
async function pairedPage(browser: Browser, world: DeskWorld): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  const said: string[] = []; // the page's own words and its sockets, for a link that does not come up
  page.on('console', (message) => said.push(`${message.type()}: ${message.text()}`));
  page.on('websocket', (socket) => {
    said.push(`socket ${socket.url()}`);
    socket.on('close', () => said.push(`closed ${socket.url()}`));
  });
  page.on('requestfailed', (request) => said.push(`failed ${request.url()}: ${request.failure()?.errorText ?? ''}`));
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  await page.goto(world.url);
  await expect(page.getByTestId('grid-status'))
    .toContainText('Live', { timeout: 30_000 })
    .catch((error: Error) => {
      throw new Error(`${error.message}\nthe page's last words:\n${said.slice(-30).join('\n')}`);
    });
  const pairing = await world.pairing();
  await page.getByRole('button', { name: 'Device', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Device' });
  await panel.getByLabel('Pairing code').fill(pairing.code);
  await panel.getByRole('button', { name: 'Pair this device' }).click();
  await expect(panel.getByTestId('device-state')).toContainText(/waiting for approval/i, { timeout: 10_000 });
  await pairing.approve();
  await expect(panel.getByTestId('device-state')).toHaveText(/Listed, version \d+/, { timeout: 10_000 });
  await page.keyboard.press('Escape');
  return page;
}
const C9_PAGE_SESSION = '5eed0000-0000-4000-8000-0000000000c9';
const C9_PAGE_PROJECT = 'proj-m8'; // the harness's sminos project (test/endpoint/sub-harness.ts)

test('(a video, the peer’s phone page) the peer’s desk-web, paired to a machine of this build whose cards carry both recordings, draws the question with each recording as its own build draws one and the picture, asks the machine for no body, and a Send under the passkey reaches the door', async () => {
  const { here, peer } = builds();
  test.skip(!drawsRecordings(peer), drawsRecordingsWhy(peer));
  test.setTimeout(480_000);
  const said = [`${peer.label}'s phone page (wire ${wireOf(peer)}); ${here.label}'s hub and machine (wire ${wireOf(here)})`];
  const built = await peerPage(peer);
  said.push(`  ${peer.label}'s desk-web built in its checkout in ${Math.round(built / 1000)} s`);
  let world: DeskWorld | null = null;
  let browser: Browser | null = null;
  let passed = false;
  try {
    world = await startDeskWorld(join(peer.root!, 'apps/desk-web/dist'));
    seedRecord(world.sheet.home, 'two-surfaces', 'before', C9_PAGE_SESSION, (state) => ({ ...state, questions: [placedQuestion(1, 'run.webm')], nextId: 2 }), placedFiles());
    world.sminos.s.send({ t: 'hello', project: C9_PAGE_PROJECT, name: 'cards', have: {} });
    world.sminos.s.send({ t: 'member', session: C9_PAGE_SESSION, alias: 'recordings', project: C9_PAGE_PROJECT, lane: 'A', state: 'idle', title: C9_SESSION_TITLE, cwd: '/work/m8', launch: 'L-c9', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });

    browser = await chromium.launch({ channel: process.env.DESK_E2E_CHANNEL ?? (process.platform === 'darwin' ? 'chrome' : undefined), headless: true });
    const page = await pairedPage(browser, world);
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const w = world;
    // a body asked of the machine (`sheet.cardsBody`, a picture's or a recording's hash alike; `sheet.file`, which the
    // endpoint offers no phone and so refuses before the machine, would not be seen here)
    const bodiesAsked = () => w.sheet.asked.filter((name) => name === 'machine sheet.cardsBody' || name === 'machine sheet.file');

    await page.goto(`${world.url}/cards/${encodeURIComponent(world.ref)}/${encodeURIComponent(C9_PAGE_SESSION)}`);
    await expect(page.getByTestId('channel-cards-list')).toHaveAttribute('data-connected', 'true', { timeout: 20_000 });
    const sheet = page.getByTestId('channel-sheet');
    const card = sheet.locator('[data-sheet-question="q1"]');
    await expect(card, 'the question, from this build’s cards').toBeVisible({ timeout: 20_000 });
    const context = card.locator('[data-sheet-markdown]');
    await expect(context.locator('[data-chip="path"], [data-link-refused]', { hasText: PLACED.picture }), 'the placed picture: its path link').toBeVisible();
    await expect(card.locator('img, video, iframe, button[aria-label^="Play"]'), 'nothing drawn from bytes').toHaveCount(0);
    await expect(context.locator(`[data-attached-file="${SHEET_MEDIA.webm.id}"] [data-attached-cannot]`), 'the placed recording: its name and the sentence').toContainText('run.webm');
    const listed = card.locator(`[data-sheet-reference="${SHEET_MEDIA.mp4.id}"]`);
    await listed.getByRole('button').first().click();
    await expect(listed.locator('[data-attached-cannot]'), 'the listed recording, opened').toContainText('run.mp4');
    said.push('  the page: each recording its name and the sentence');
    expect(bodiesAsked(), 'no body asked of the machine: nothing opened, and no recording read').toEqual([]);

    // answered as any question: a Send under the passkey reaches the door
    const inboxFile = join(world.sheet.home, 'sheet', C9_PAGE_SESSION, 'inbox.jsonl');
    const inbox = () => (existsSync(inboxFile) ? readFileSync(inboxFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { kind: string; id?: string; by: string; picks?: string[] }) : []);
    const before = inbox().length;
    await card.getByRole('radio', { name: /^Something is off/ }).click();
    await sheet.locator('[data-sheet-foot]').getByRole('button', { name: SHEET_WORDS.send(1), exact: true }).click();
    await expect.poll(() => inbox().length, { timeout: 30_000, message: 'the door holds the answer' }).toBe(before + 1);
    expect(inbox().slice(before).map((line) => [line.kind, line.id, line.by, line.picks])).toEqual([['answer', 'q1', 'desk', ['Something is off']]]);
    await expect(card.getByText(SHEET_WORDS.queued), 'the card reads its answer queued').toBeVisible({ timeout: 20_000 });
    expect(errors, 'the page threw nothing').toEqual([]);
    said.push('  a Send under the passkey reached the door; nothing thrown');
    record(said);
    passed = true;
  } finally {
    await settle([() => browser?.close(), () => world?.stop()], passed); // the browser, the hub's process group and the machine
  }
});
