// The spine composed under plain Node (P5 O3-C, docs/doperpowers/plans/2026-10-28-p5-o3-c-spine-library.md, acceptance
// 1 and the bundle-free half of 3; D25): `openSpineData` over a scratch profile, `startSpine` against a fake engine host
// and the fake bus, a replay played through `session.replay.start` and folded into the index, the read model and
// attention, the checkouts over the spine's view (P5 O3-E M2: composed by the root itself, its last parts), and the
// root's stop releasing what it held. The commands and intercepts it installs are pinned by src/mawsd/daemon-spine.test.ts.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FULL_MAWS_TOOL_SET } from '@shared/maws/tool-set'; // board ticket 421
import { NO_CLIENT, type ClientPort } from '@shared/client/port';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { REGISTRY } from '@shared/ipc/registry';
import type { MachineRef } from '@shared/machine/ref';
import { captureConsole } from '../../test/support/console-capture';
import { fakeBus, type FakeBus } from '../../test/support/fake-bus';
import { startFakeBridge, type FakeBridge } from '../../test/support/fake-bridge';
import { FakeSpineHost } from '../../test/support/fake-spine-host';
import { fixtureSession, seedRecord } from '../../test/support/sheet-records';
import { installedStandIn } from '../../test/support/task-board-records';
import { FIXTURE_DIR } from '../../test/support/fixtures';
import { item, status as engineStatus } from '../../test/support/builders';
import { summary, tempDir } from '../../test/support/index-fixture';
import { Index } from './index/index';
import { IndexSessionSource } from './index/source';
import { ScmService } from './scm/service';
import { transcriptPathOf } from './sessions/context';
import { openSpineData, startSpine, transcriptOfRecord, type SpineData, type SpineRoot } from './spine-root';
import { takeSpineLock } from './settings/spine-lock';
import { knownShell } from '../../test/support/known-shell';

const JOURNAL = join(FIXTURE_DIR, 'permission-roundtrip.jsonl');
const MACHINE = 'TestMachineRef00000000' as MachineRef;
const BUILD = '0.0.0+spine-root-test';

// A client port with no client behind it: the spine composes without a screen (OX4's noClient answers)
const noClientPort = {
  pick: async () => NO_CLIENT,
  save: async () => NO_CLIENT,
  confirm: async () => NO_CLIENT,
  reveal: async () => NO_CLIENT,
  openExternal: async () => NO_CLIENT,
  notify: () => NO_CLIENT,
  badge: () => NO_CLIENT,
  focus: () => NO_CLIENT,
} as unknown as ClientPort;

// Every event the spine's parts emit through the bus, read from the library's source: each `emit('<event>'` under
// src/services/ (P5 O3-E: the checkouts' root's `git.changed`, `files.changed` and `scm.remote.output` included). A part
// emits through a function it was handed, always with the event's name written.
function spineEmits(): string[] {
  const root = __dirname;
  const names = new Set<string>();
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name);
    if (!entry.isFile() || !entry.name.endsWith('.ts') || entry.name.endsWith('.test.ts')) continue;
    for (const [, name] of readFileSync(path, 'utf8').matchAll(/\bemit\(\s*'([a-zA-Z]+(?:\.[a-zA-Z]+)+)'/g)) names.add(name!);
  }
  return [...names].sort();
}

describe('the spine and the checkouts composed under plain Node', () => {
  let dir: ReturnType<typeof tempDir>;
  let profile: string;
  let sminos: string; // lane A's sminos home: short, since a bridge's socket path must stay under 104 bytes
  let held: { data: SpineData; spine: SpineRoot; stopped?: boolean }[];
  let bridges: FakeBridge[];

  beforeEach(() => {
    dir = tempDir('maws-spine-root-');
    profile = join(dir.path, 'ud');
    mkdirSync(profile);
    mkdirSync(join(dir.path, 'home'));
    sminos = mkdtempSync('/tmp/o3c-s-');
    held = [];
    bridges = [];
  });
  afterEach(async () => {
    for (const composed of held.reverse()) {
      stopOnce(composed);
      composed.data.lock.release();
    }
    for (const bridge of bridges) await bridge.close();
    vi.restoreAllMocks();
    vi.unstubAllEnvs(); // P5 O15 M1: the engine environment's case stubs the process's
    rmSync(sminos, { recursive: true, force: true });
    dir.dispose();
  });

  // The root's stop, once
  const stopOnce = (composed: (typeof held)[number]) => {
    if (composed.stopped) return;
    composed.stopped = true;
    composed.spine.stop();
  };

  // The root as either process composes it, on its bus
  const compose = (data: SpineData, host: FakeSpineHost, bus: FakeBus, { engineEnv = Promise.resolve<Record<string, string>>({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: join(dir.path, 'claude') }), env = {} as Record<string, string> } = {}) => {
    const spine = startSpine({
      profile,
      machine: MACHINE,
      data,
      hosts: host,
      bus,
      clientPort: noClientPort,
      interest: () => new Set(),
      browserSocket: () => null,
      trash: async () => {},
      shell: knownShell(engineEnv),
      env: { SMINOS_HOME: sminos, ...env },
      packaged: false,
      appPath: dir.path, // no checkout's fixtures beside it
      devRoot: dir.path,
      home: join(dir.path, 'home'),
    });
    const composed = { data, spine };
    held.push(composed);
    return composed;
  };

  it.each(['automatic', 'commanded'])('honours a pending snooze before the %s inactivity sweep', async (kind) => {
    const db = new Index(join(profile, 'index.sqlite'));
    const old = new Date(Date.now() - 10 * 86_400_000).toISOString();
    const kept = db.sessions.upsertFromSummary(summary({ lastRecordAt: old })).record;
    const other = db.sessions.upsertFromSummary(summary({ lastRecordAt: old })).record;
    db.close();
    const folder = join(dir.path, 'claude', 'maws', 'triage');
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, '11111111-1111-4111-8111-111111111111.json'), JSON.stringify({ v: 1, sessionId: kept.engineSessionId, act: 'snooze', at: new Date().toISOString(), until: null }));
    const bus = fakeBus();
    const host = new FakeSpineHost();
    const data = await openSpineData(profile, { build: BUILD });
    if (kind === 'automatic') data.machineSettings.update({ sessions: { archiveInactiveDays: 7 } });
    const { spine } = compose(data, host, bus);
    const asked = new Promise<void>((resolve) => { spine.discovery!.onApplied(resolve); });
    await host.ready();
    await asked;
    if (kind === 'commanded') expect(await bus.main('session.archiveOlder', { days: 7, projectId: null })).toMatchObject({ ok: true, value: { archived: 1, skipped: 1 } });
    await vi.waitFor(() => expect(spine.view.record(other.appId)?.archived).toBe(true), { timeout: 5000 });
    expect(spine.view.record(kept.appId)?.archived).toBe(false);
    expect(spine.view.triage(kept.appId)?.state).toBe('snoozed');
  });

  it('plays a replay into the index, the read model and attention, and answers session.list, session.digests and attention.list', async () => {
    const data = await openSpineData(profile, { build: BUILD });
    expect(data.refused).toBeNull();
    const host = new FakeSpineHost();
    const bus = fakeBus();
    const { spine } = compose(data, host, bus);
    expect(spine.view.unavailable()).toBeNull();
    await host.ready();

    const progress: string[] = [];
    host.onEvent('session.replay.progress', ({ state }) => void progress.push(state));
    const started = await bus.invoke('session.replay.start', { source: { kind: 'journal', path: JOURNAL }, speed: 'instant' });
    if (!started.ok) throw new Error(started.error.message);
    const appSessionId = started.value.appSessionId as AppSessionId;
    await vi.waitFor(() => expect(progress).toContain('done'), { timeout: 20_000 });

    const listed = await bus.invoke('session.list', { includeArchived: false });
    expect(listed).toMatchObject({ ok: true });
    expect((listed as { value: { sessions: { appId: string; title: { text: string } }[] } }).value.sessions).toContainEqual(
      expect.objectContaining({ appId: appSessionId, title: expect.objectContaining({ text: 'replay · permission-roundtrip' }) }),
    );
    const digests = await bus.invoke('session.digests', undefined);
    if (!digests.ok) throw new Error(digests.error.message);
    const digest = digests.value.digests.find((candidate) => candidate.appSessionId === appSessionId);
    expect(digest?.lastAssistantLine).toBe('DONE'); // the journal's last assistant text (seq 275), its last turn's reply
    const attention = await bus.invoke('attention.list', undefined);
    if (!attention.ok) throw new Error(attention.error.message);
    expect(attention.value).toContainEqual(expect.objectContaining({ appSessionId, kind: 'permission', state: 'pending' }));
    // the view reads what the renderer was told
    expect(spine.view.record(appSessionId)?.title.text).toBe('replay · permission-roundtrip');
    expect(spine.view.attention(appSessionId).map((item) => item.kind)).toContain('permission');
    // P5 O3-D M1: everything the spine emitted is the machine host's to emit (the front's gate at M2)
    for (const { name } of bus.emitted) expect(REGISTRY.machineEvents, name).toContain(name);
  });

  // P5 O3-D M2 (Interfaces §A, D27): the root reports a command its parts registered while it runs, and settles at its
  // end, so a release never closes the index under it
  it('is busy while a command it registered runs and settles once it answered', async () => {
    const data = await openSpineData(profile, { build: BUILD });
    const host = new FakeSpineHost();
    const bus = fakeBus();
    const { spine } = compose(data, host, bus);
    await spine.settled();
    expect(spine.busy()).toBe(false);
    // the session service answers nothing before the engine host streams, so a start waits on it
    const start = bus.invoke('session.start', { appSessionId: '11111111-1111-4111-8111-111111111111', message: null, options: {} });
    await vi.waitFor(() => expect(spine.busy()).toBe(true));
    let settled = false;
    const settling = spine.settled().then(() => void (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    await host.ready();
    expect(await start).toMatchObject({ ok: true, value: { status: 'refused', reason: 'unknown_session' } });
    await settling;
    expect(spine.busy()).toBe(false);
  });

  // P5 O3-D M2 review (Interfaces §A, D27): a yield settles the root and gives spine.lock up while the session service's
  // startup still waits at an async boundary (here the login-shell capture); the startup must not resume into the
  // recovery, a subscription or a write once the root stopped and another process may hold the lock
  it('a root stopped while the session service’s startup waits resumes into no recovery and no subscription after the handover', async () => {
    const data = await openSpineData(profile, { build: BUILD });
    const host = new FakeSpineHost();
    await host.ready(); // the host streams: nothing but the environment holds the startup
    let capture!: (env: Record<string, string>) => void;
    const engineEnv = new Promise<Record<string, string>>((resolve) => (capture = resolve));
    const composed = compose(data, host, fakeBus(), { engineEnv });
    await composed.spine.settled();
    expect(composed.spine.busy()).toBe(false);
    stopOnce(composed);
    data.lock.release(); // the yield's handover
    const candidate = await takeSpineLock(profile, { build: 'the next writer', waitMs: 10, log: () => {} });
    expect(candidate.refused).toBeNull();
    const asked = host.calls.length;
    capture({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: join(dir.path, 'claude') });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.calls.slice(asked).map((call) => call.name)).toEqual([]); // no recovery's engine.sessions, nothing at all
    expect(host.held()).toBe(0); // no late subscription
    candidate.release();
  });

  // P5 O3-D fix wave (D27): the owner channel's transcript-chain read for a rewind this run cannot place continues into
  // the index (the marks it retires), so the root is busy until it settled and a release never closes the index under it
  it('is busy while the owner channel’s read for a rewind is in flight, and settles once it folded', async () => {
    const engineSessionId = '0e5b1c0d-0000-4000-8000-0000000000b2';
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summary({ sessionId: engineSessionId as SessionId })).record.appId;
    seeded.close();
    const data = await openSpineData(profile, { build: BUILD });
    const host = new FakeSpineHost();
    await host.ready();
    let capture!: (env: Record<string, string>) => void;
    const engineEnv = new Promise<Record<string, string>>((resolve) => (capture = resolve)); // holds the transcript's path
    const { spine } = compose(data, host, fakeBus(), { engineEnv });
    await spine.settled();
    expect(spine.busy()).toBe(false);
    const rewind = {
      id: 'ev-rewind-1', sessionId: engineSessionId, at: '2026-10-30T10:00:00.000Z', seq: 1, agentId: null, parentToolUseId: null,
      kind: 'boundary.rewind', targetMessageUuid: '6f1d2c3b-0000-4000-8000-0000000000c3', precedingAssistantUuid: null, prefillText: null,
    } as const;
    host.emit('session.eventBatch', { appSessionId, events: [rewind] } as never);
    expect(spine.busy()).toBe(true);
    let settled = false;
    const settling = spine.settled().then(() => void (settled = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    capture({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: join(dir.path, 'claude') });
    await settling;
    expect(spine.busy()).toBe(false);
  });

  // The question sheet's C6.1 (§P3): the index's bindings, read synchronously, are the root's and what `sheet.session`
  // answers: a discovered session's app session with no spawner, a remote spawn's with its member, none for an id no
  // record names
  it('exposes the index’s bindings of engine sessions, and answers sheet.session from the same object', async () => {
    const [discovered, spawned, unknown] = ['5eed0000-0000-4000-8000-0000000000d1', '5eed0000-0000-4000-8000-0000000000d2', '5eed0000-0000-4000-8000-0000000000d3'];
    const seeded = new Index(join(profile, 'index.sqlite'));
    const found = seeded.sessions.upsertFromSummary(summary({ sessionId: discovered as SessionId })).record.appId;
    const launched = seeded.sessions.createForLaunch({
      directory: dir.path, additionalDirectories: [], worktree: null, model: { requested: null, resolved: null }, effort: null, permissionMode: { requested: 'default', effective: 'default', refusal: null },
      launchedBy: { member: 'member-spawner', device: 'device-1', opId: 'op-spawn-00000001', action: null },
    });
    if (!launched.ok) throw new Error('not created');
    seeded.sessions.bindEngineId(launched.record.appId, spawned as SessionId);
    seeded.close();
    const bus = fakeBus();
    const { spine } = compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus);
    expect(spine.sheetBindings?.ready()).toBe(true);
    // MAWS #974 (the L4 panel's scalpel-4#2): with the engine session the record names now, which the endpoint's members
    // join a released member by
    expect(spine.sheetBindings?.of(discovered)).toEqual({ appSessionId: found, launchedBy: null, engineSessionId: discovered, archived: false });
    expect(spine.sheetBindings?.of(spawned)).toEqual({ appSessionId: launched.record.appId, launchedBy: 'member-spawner', engineSessionId: spawned, archived: false });
    expect(spine.sheetBindings?.of(unknown)).toBeNull();
    expect(await bus.main('sheet.session', { session: discovered })).toEqual({ ok: true, value: { placement: { appSessionId: found } } });
    expect(await bus.main('sheet.session', { session: spawned })).toEqual({ ok: true, value: { placement: { appSessionId: launched.record.appId, launchedBy: { member: 'member-spawner' } } } });
    expect(await bus.main('sheet.session', { session: unknown })).toEqual({ ok: true, value: { placement: null } });
    expect(await bus.main('sheet.session', {})).toEqual({ ok: true, value: { placement: null } });
  });

  // The question sheet's C3 M4 (§H): each open question is an item of the session's list, a terminal's; and no item of
  // the sheet changes the session's digest (the owner's ruling: calm state only). Its review: the digest is a running
  // terminal's, through its bridge, before the question and after it.
  it('lists a running terminal session’s open sheet questions in attention, and leaves its digest working with nothing pending', async () => {
    const session = fixtureSession('two-surfaces');
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summary({ sessionId: session as SessionId })).record.appId;
    seeded.sessions.setHolder(session as SessionId, { kind: 'terminal', pid: 4242 });
    seeded.close();
    const bridge = await startFakeBridge({ home: sminos, session });
    bridges.push(bridge);
    bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-1', agentId: null }); // mid-turn
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus);
    const digestOf = async () => {
      const digests = await bus.invoke('session.digests', undefined);
      if (!digests.ok) throw new Error(digests.error.message);
      return digests.value.digests.find((d) => d.appSessionId === appSessionId);
    };
    await expect.poll(digestOf, { timeout: 5000 }).toMatchObject({ phase: 'working', pendingRequests: 0 });

    seedRecord(sminos, 'two-surfaces'); // the agent asks through the sheet
    await expect.poll(async () => bus.invoke('attention.list', undefined), { timeout: 5000 }).toMatchObject({
      ok: true, value: [expect.objectContaining({ id: `sheet:${session}:q1`, appSessionId, kind: 'async_input', state: 'pending' })],
    });
    expect(await bus.invoke('attention.request', { appSessionId, requestId: 'q1' })).toEqual({ ok: true, value: { event: null } });
    expect(await digestOf()).toMatchObject({ phase: 'working', pendingRequests: 0 });
  });

  // The Task Board's B3 M4 (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md §20; Q7, Q18): the waker is
  // started only where the board's switch and the wake switch are both on, under a sminos whose set knows `tell`
  it('with both switches on and a sminos of set version 5, starts the waker: a read carries wakesMaws true, and the windows are told it', async () => {
    const engineEnv = Promise.resolve<Record<string, string>>({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: join(dir.path, 'claude'), PATH: process.env.PATH ?? '' });
    const bus = fakeBus();
    const { spine } = compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus, { engineEnv, env: { MAWS_SMINOS_CLI: installedStandIn(join(dir.path, 'plugin'), 5), MAWS_TASK_BOARD: '1', MAWS_TASK_BOARD_WAKE: '1' } });
    await vi.waitFor(() => expect(bus.emittedOf('taskBoard.changed').at(-1)).toMatchObject({ on: true, wakesMaws: true }), { timeout: 10_000 });
    expect(await spine.taskBoard!.board()).toMatchObject({ ok: true, wakesMaws: true });
    spine.releasing!(); // the release's notice: the waker stops admitting work, and says so on the next read
    expect(await spine.taskBoard!.board()).toMatchObject({ ok: true, wakesMaws: false });
  });

  // UX wave U8d M2 (Interfaces §A): the driver reads a watched session's agents from the engine host's listing,
  // `fs.subagents`, then each `fs.subagentsChanged` (the owed listing and the host's streaming signal: driver.test.ts)
  it('hands the lane A driver the engine host’s listing of a watched session’s agents, and each change of it', async () => {
    const engineSessionId = '0e5b1c0d-0000-4000-8000-0000000000a9';
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summary({ sessionId: engineSessionId as SessionId })).record.appId;
    seeded.sessions.setHolder(engineSessionId as SessionId, { kind: 'terminal', pid: 4242 });
    seeded.close();
    const bridge = await startFakeBridge({ home: sminos, session: engineSessionId });
    bridges.push(bridge);
    const listed = (agentId: string) => ({ agentId, meta: { agentType: 'general-purpose' }, transcriptPath: join(dir.path, `agent-${agentId}.jsonl`), size: 0, mtimeMs: 0, runId: null });
    const host = new FakeSpineHost();
    host.answer('fs.subagents', ({ appSessionId: asked }) => ({ agents: asked === appSessionId ? [listed('a0b1c2d3e4f500001')] as never : [] }));
    // the host's holder registry still says the terminal holds it, so the connect's fold keeps the session driven
    host.answer('fs.state', () => ({ configHome: '/nonexistent/.claude', watching: true, projects: 0, sessions: 0, bound: 0, followed: [], holders: [{ sessionId: engineSessionId as SessionId, appSessionId, holder: { kind: 'terminal', pid: 4242 } }], lastScanAt: null, lastScan: null }));
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), host, bus);
    await host.ready();
    await expect.poll(async () => bus.invoke('laneA.state', { appSessionId }), { timeout: 5000 }).toMatchObject({ ok: true, value: { bridge: 'live' } });
    expect(await bus.invoke('laneA.watch', { appSessionId })).toMatchObject({ ok: true });
    const agentIds = () => {
      const bodies = bus.emittedOf('laneA.plane').filter((p) => p.appSessionId === appSessionId).flatMap((p) => ('messages' in p ? p.messages : [])).filter((m) => m.kind === 'snapshot' || m.kind === 'subagents');
      return ((bodies.at(-1)?.body as { subagents?: { agentId: string; status: string }[] } | undefined)?.subagents ?? []).map((a) => `${a.agentId} ${a.status}`);
    };
    await expect.poll(agentIds, { timeout: 5000 }).toEqual(['a0b1c2d3e4f500001 unknown']);
    host.emit('fs.subagentsChanged', { appSessionId, agents: [listed('a0b1c2d3e4f500001'), listed('a0b1c2d3e4f500002')] as never });
    await expect.poll(agentIds, { timeout: 5000 }).toEqual(['a0b1c2d3e4f500001 unknown', 'a0b1c2d3e4f500002 unknown']);
  });

  // UX wave U1a (UC-1, Interfaces §B, "One holder"; the review of M1): an answer the bridge took leaves the machine's list,
  // its attention.changed and the session's digest through the root's own wiring, while the bridge still lists it (it
  // settles nothing here). The badge is main's count over these same items (`src/main/attention/notifier.ts`, whose test
  // holds that count to `waits`); at the spine, attention.list and attention.changed stand in for it.
  it('holds back a request whose answer the bridge took (its 200): gone from attention and the digest while the bridge still lists it', async () => {
    const engineSessionId = '0e5b1c0d-0000-4000-8000-0000000000a2';
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summary({ sessionId: engineSessionId as SessionId })).record.appId;
    seeded.sessions.setHolder(engineSessionId as SessionId, { kind: 'terminal', pid: 4242 });
    seeded.close();
    const bridge = await startFakeBridge({ home: sminos, session: engineSessionId });
    bridges.push(bridge);
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus);
    await expect.poll(async () => bus.invoke('laneA.state', { appSessionId }), { timeout: 5000 }).toMatchObject({ ok: true, value: { bridge: 'live' } });
    bridge.raise({ request: 'req-1', tool: 'Bash', input: { command: 'echo made-up' } });
    await expect.poll(async () => bus.invoke('attention.list', undefined), { timeout: 5000 }).toMatchObject({ ok: true, value: [expect.objectContaining({ id: `lane-a:${engineSessionId}:req-1` })] });
    const digestOf = async () => {
      const digests = await bus.invoke('session.digests', undefined);
      if (!digests.ok) throw new Error(digests.error.message);
      return digests.value.digests.find((d) => d.appSessionId === appSessionId);
    };
    expect(await digestOf()).toMatchObject({ phase: 'waiting', pendingRequests: 1 });
    const changesBefore = bus.emittedOf('attention.changed').length;

    expect(await bus.invoke('laneA.answer', { appSessionId, request: 'req-1', answer: { kind: 'permission', decision: 'allow', scope: 'once' } })).toMatchObject({ ok: true });
    await expect.poll(async () => bus.invoke('attention.list', undefined)).toEqual({ ok: true, value: [] });
    const changes = bus.emittedOf('attention.changed').slice(changesBefore).filter((c) => c.appSessionId === appSessionId);
    expect(changes.at(-1)?.items).toEqual([]);
    const digest = await digestOf();
    expect(digest?.pendingRequests).toBe(0);
    expect(digest?.phase).not.toBe('waiting');
    expect(await bus.invoke('laneA.state', { appSessionId })).toMatchObject({ ok: true, value: { bridge: 'live', pending: [expect.objectContaining({ request: 'req-1' })] } });
  });

  // UX wave U7 (the architect's ruling of 2026-11-13 on the M3 review's finding 3): a bridge's phase reaches the digest only
  // from a current snapshot. A live bridge's view before its first snapshot is an empty fold, which would read idle.
  describe('a bridged digest from current snapshots only', () => {
    const terminalSession = async (engineSessionId: string) => {
      const seeded = new Index(join(profile, 'index.sqlite'));
      const appSessionId = seeded.sessions.upsertFromSummary(summary({ sessionId: engineSessionId as SessionId })).record.appId;
      seeded.sessions.setHolder(engineSessionId as SessionId, { kind: 'terminal', pid: 4242 });
      seeded.close();
      return appSessionId;
    };
    const digestOf = async (bus: FakeBus, appSessionId: AppSessionId) => {
      const digests = await bus.invoke('session.digests', undefined);
      if (!digests.ok) throw new Error(digests.error.message);
      return digests.value.digests.find((d) => d.appSessionId === appSessionId);
    };

    it('inside a reconnect an accepted answer lowers the count while the phase and the tool stay the last snapshot’s; a bridge that goes clears them', async () => {
      const engineSessionId = '0e5b1c0d-0000-4000-8000-0000000000a6';
      const appSessionId = await terminalSession(engineSessionId);
      const bridge = await startFakeBridge({ home: sminos, session: engineSessionId });
      bridges.push(bridge);
      const bus = fakeBus();
      compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus);
      await expect.poll(() => bridge.subscribers(), { timeout: 5000 }).toBe(1);
      bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-1', agentId: null });
      bridge.emit({ type: 'tool', phase: 'call', tool: 'Bash', input: { command: 'ls' }, toolUseId: 'tool-1', agentId: null });
      bridge.raise({ request: 'req-1', tool: 'Bash', input: { command: 'ls' } });
      await expect.poll(async () => digestOf(bus, appSessionId), { timeout: 5000 }).toMatchObject({ phase: 'waiting', pendingRequests: 1, activity: expect.any(String) });
      const activity = (await digestOf(bus, appSessionId))!.activity;
      bridge.holdStreams(true); // the reconnect finds the bridge live and gets no snapshot while held
      bridge.reset();
      await expect.poll(() => bridge.subscribers(), { timeout: 5000 }).toBe(0);
      expect(await digestOf(bus, appSessionId)).toMatchObject({ phase: 'waiting', pendingRequests: 1, activity });
      expect(await bus.main('laneA.accepted', { session: engineSessionId, request: 'req-1' })).toMatchObject({ ok: true });
      await expect.poll(async () => digestOf(bus, appSessionId), { timeout: 2000 }).toMatchObject({ phase: 'working', pendingRequests: 0, activity }); // before the grace's end

      await bridge.close(); // the socket goes: the next probe finds no bridge
      bridges.splice(bridges.indexOf(bridge), 1);
      await expect.poll(async () => (await digestOf(bus, appSessionId))?.phase, { timeout: 5000 }).toBe('foreign');
      expect(await digestOf(bus, appSessionId)).toMatchObject({ pendingRequests: 0 });
    });

    it('a bridge held from its first snapshot sets nothing: the digest keeps its seed', async () => {
      const engineSessionId = '0e5b1c0d-0000-4000-8000-0000000000a8';
      const appSessionId = await terminalSession(engineSessionId);
      const bridge = await startFakeBridge({ home: sminos, session: engineSessionId });
      bridges.push(bridge);
      bridge.holdStreams(true);
      bridge.emit({ type: 'turn', phase: 'start', turnId: 'turn-1', agentId: null });
      const bridged = vi.spyOn(IndexSessionSource.prototype, 'setBridged');
      const bus = fakeBus();
      compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus);
      await expect.poll(async () => bus.invoke('laneA.state', { appSessionId }), { timeout: 5000 }).toMatchObject({ ok: true, value: { bridge: 'live' } });
      expect(bridged.mock.calls.filter(([id]) => id === appSessionId)).toEqual([]);
      expect(await digestOf(bus, appSessionId)).toMatchObject({ phase: 'foreign' });
      bridge.holdStreams(false);
      await expect.poll(async () => (await digestOf(bus, appSessionId))?.phase, { timeout: 5000 }).toBe('working');
    });
  });

  // P5 O3-E M2 (docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, acceptance 1 and 7): the checkouts answer from
  // startSpine alone, over a session the index holds in a scratch repository, and files' admission of a File artifact
  // outside the session's directories reads the in-process view, with no library.fileLinkedPaths through the bus
  it('composes the checkouts over the spine’s view: git.status, git.lsFiles, files.list and scm.status for a session’s repository', async () => {
    const repository = realpathSync(mkdtempSync(join(dir.path, 'repository-')));
    execFileSync('git', ['init', '-q', '-b', 'main', repository]);
    writeFileSync(join(repository, 'notes.md'), '# notes\n');
    const outside = join(dir.path, 'delivered.csv');
    writeFileSync(outside, 'a,b\n');
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summary({ directory: repository })).record.appId;
    seeded.close();
    const bus = fakeBus();
    const register = bus.register;
    let linkedReads = 0; // the interim admission command's runs through the bus
    bus.register = (name, handler) => register(name, (name === 'library.fileLinkedPaths' ? (input: never, context: never) => ((linkedReads += 1), handler(input, context)) : handler) as typeof handler);
    const { spine } = compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus);

    expect(await bus.invoke('git.status', { directory: repository })).toMatchObject({ ok: true, value: { repoRoot: repository, branch: 'main', dirty: true } });
    expect(await bus.invoke('git.lsFiles', { directory: repository, query: 'not', limit: 10 })).toMatchObject({ ok: true, value: { paths: ['notes.md'], source: 'git' } });
    expect(await bus.invoke('files.list', { appSessionId, path: repository })).toMatchObject({ ok: true, value: { root: repository, entries: expect.arrayContaining([expect.objectContaining({ name: 'notes.md', kind: 'file' })]) } });
    expect(await bus.invoke('scm.status', { appSessionId })).toMatchObject({ ok: true, value: { directory: repository, repository: true, trusted: false } });
    // M3 (acceptance 5): an upload lands in the session's attachments directory, excluded from git, its root recorded
    const uploaded = await bus.invoke('files.upload', { appSessionId, files: [{ name: 'a.txt', bytes: 'YQ==' }] });
    expect(uploaded).toMatchObject({ ok: true, value: { status: 'ok', paths: [expect.stringMatching(new RegExp(`^${repository}/\\.claude/desk-uploads/${appSessionId}/[A-Za-z0-9_-]{22}\\.0\\.txt$`))] } });
    const [stored] = uploaded.ok && uploaded.value.status === 'ok' ? uploaded.value.paths : [];
    expect(readFileSync(stored!, 'utf8')).toBe('a');
    expect(execFileSync('git', ['-C', repository, 'status', '--porcelain', '--untracked-files=all'], { encoding: 'utf8' })).toBe('?? notes.md\n');
    expect(JSON.parse(readFileSync(join(profile, 'sessions', 'uploads.json'), 'utf8')).roots).toEqual([expect.objectContaining({ path: join(repository, '.claude', 'desk-uploads', appSessionId), session: appSessionId })]);

    const linked = vi.spyOn(spine.view, 'fileLinkedPaths');
    expect(await bus.invoke('files.read', { appSessionId, path: outside })).toMatchObject({ ok: false }); // linked to nothing: refused
    linked.mockResolvedValue([outside]); // a File artifact delivered outside the session's directories
    expect(await bus.invoke('files.read', { appSessionId, path: outside })).toMatchObject({ ok: true, value: { content: 'a,b\n' } });
    expect(linked).toHaveBeenCalledWith(appSessionId);
    expect(linkedReads).toBe(0);
    // library.read's reach: main-only, a resolved path read with files.read's rules
    expect(await bus.invoke('files.readResolved', { path: outside })).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(await bus.main('files.readResolved', { path: outside })).toMatchObject({ ok: true, value: { content: 'a,b\n' } });
    expect(await bus.main('files.readResolved', { path: join(dir.path, 'gone.csv') })).toMatchObject({ ok: false, error: { message: `not found: ${join(dir.path, 'gone.csv')}` } });
  });

  // UX wave U6c (docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, M2; decision 13): files' admission by name
  // reads the session's transcript where the spine's other readers find it, the index's path when it is the record's
  // engine session's file, else where the engine writes it; none for a record with no engine session id. Invented rows.
  const linking = (outside: string, name: string) => `${JSON.stringify({ type: 'assistant', uuid: `a-${name}`, message: { role: 'assistant', content: [{ type: 'text', text: `See [it](${join(outside, name)}).` }] } })}\n`;
  const writeAt = (path: string, content: string) => {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
    return path;
  };
  const REFUSED = { ok: false, error: { code: 'internal', message: "path outside the session's directories" } };

  it('admits a file outside the session’s folder that its transcript links, from the transcript the index keeps or the engine writes', async () => {
    const repository = realpathSync(mkdtempSync(join(dir.path, 'repository-')));
    const outside = realpathSync(mkdtempSync(join(dir.path, 'outside-')));
    for (const name of ['kept.txt', 'written.txt', 'stale.txt']) writeFileSync(join(outside, name), `${name}\n`);
    const engineEnv = { HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: join(dir.path, 'claude') };
    const kept = '0e5b1c0d-0000-4000-8000-0000000000d1' as SessionId;
    const cleared = '0e5b1c0d-0000-4000-8000-0000000000d2' as SessionId;
    const earlier = '0e5b1c0d-0000-4000-8000-0000000000d3' as SessionId; // the engine session `cleared` had before a /clear
    const unbound = '0e5b1c0d-0000-4000-8000-0000000000d4' as SessionId;
    const seeded = new Index(join(profile, 'index.sqlite'));
    const upsert = (sessionId: SessionId, transcriptPath: string) => seeded.sessions.upsertFromSummary(summary({ sessionId, directory: repository, transcriptPath })).record.appId;
    // the index's path, outside the engine's tree, named for the record's engine session
    const K = upsert(kept, writeAt(join(dir.path, 'moved', `${kept}.jsonl`), linking(outside, 'kept.txt')));
    // the index's path names another engine session's file; the engine writes this one's where it always does
    const C = upsert(cleared, writeAt(join(dir.path, 'moved', `${earlier}.jsonl`), linking(outside, 'stale.txt')));
    writeAt(await transcriptPathOf(engineEnv, repository, cleared), linking(outside, 'written.txt'));
    const U = upsert(unbound, writeAt(join(dir.path, 'moved', `${unbound}.jsonl`), linking(outside, 'kept.txt')));
    seeded.sessions.unbindEngineId(U);
    seeded.close();
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), bus, { engineEnv: Promise.resolve(engineEnv) });
    const read = (appSessionId: AppSessionId, name: string, named = true) => bus.invoke('files.read', { appSessionId, path: join(outside, name), ...(named && { named: true }) });

    expect(await read(K, 'kept.txt')).toMatchObject({ ok: true, value: { content: 'kept.txt\n', named: true } });
    expect(await read(K, 'kept.txt', false)).toEqual(REFUSED);
    expect(await read(C, 'written.txt')).toMatchObject({ ok: true, value: { content: 'written.txt\n', named: true } });
    expect(await read(C, 'stale.txt'), 'the old file is not read').toEqual(REFUSED);
    expect(await read(U, 'kept.txt'), 'no engine session id, no transcript').toEqual(REFUSED);
  });

  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §B Wiring; decision 21, S11): the
  // grants of chosen files are a file of the profile, read at the open and reconciled with the view, so a session the view
  // no longer knows loses its grants; a file the session's agent sent is admitted for a save by its record's maker; and
  // the profile itself is MAWS's own, never written, also through a chat whose folder holds it
  it('keeps the grants in the profile, drops those of a session the view no longer knows, admits a sent file, and writes nothing of the profile', async () => {
    const repository = realpathSync(mkdtempSync(join(dir.path, 'repository-')));
    const outside = realpathSync(mkdtempSync(join(dir.path, 'outside-')));
    for (const name of ['kept.txt', 'chosen.txt', 'sent.txt']) writeFileSync(join(outside, name), `${name}\n`);
    const seeded = new Index(join(profile, 'index.sqlite'));
    const K = seeded.sessions.upsertFromSummary(summary({ directory: repository })).record.appId;
    const W = seeded.sessions.upsertFromSummary(summary({ directory: dir.path })).record.appId; // a chat whose folder holds the profile
    seeded.close();
    const grantsFile = writeAt(join(profile, 'sessions', 'file-grants.json'), JSON.stringify({ version: 1, sessions: { [K]: [{ real: join(outside, 'kept.txt'), at: 1 }], 'a-deleted-session': [{ real: join(outside, 'kept.txt'), at: 1 }] } }));
    const sent = join(outside, 'sent.txt');
    const ART = '00000000-0000-4000-8000-0000000000e6';
    const host = new FakeSpineHost();
    host.answer('library.snapshot', () => ({
      artifacts: [{ id: ART, kind: 'file', title: 'sent.txt', createdBy: { kind: 'session', appSessionId: K }, createdAt: 1, updatedAt: 2, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 1, lastEditor: { kind: 'session', appSessionId: K }, lastEditedAt: 2, linkedPath: sent }],
      links: [{ artifactId: ART, appSessionId: K, role: 'created', lastAt: 1 }],
      spaces: [],
    }));
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // the library's text of the stand-in artifact, which the fake host does not answer
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), host, bus);
    expect(JSON.parse(readFileSync(grantsFile, 'utf8')).sessions, 'reconciled at the open').toEqual({ [K]: [{ real: join(outside, 'kept.txt'), at: 1 }] });
    expect(await bus.invoke('files.read', { appSessionId: K, path: join(outside, 'kept.txt'), named: true })).toMatchObject({ ok: true, value: { content: 'kept.txt\n', named: true, outside: { real: join(outside, 'kept.txt'), writable: true } } });
    expect(await bus.invoke('files.grant', { appSessionId: K, path: join(outside, 'chosen.txt') })).toMatchObject({ ok: false, error: { code: 'forbidden_sender' } });
    expect(await bus.main('files.grant', { appSessionId: K, path: join(outside, 'chosen.txt') })).toEqual({ ok: true, value: { status: 'granted', path: join(outside, 'chosen.txt') } });
    expect(JSON.parse(readFileSync(grantsFile, 'utf8')).sessions[K]).toHaveLength(2);
    await host.ready();
    await vi.waitFor(async () => expect(await bus.invoke('files.read', { appSessionId: K, path: sent, named: true })).toMatchObject({ ok: true, value: { named: true, outside: { real: sent, writable: true } } }));
    const read = await bus.invoke('files.read', { appSessionId: W, path: grantsFile, hash: true });
    expect(read).toMatchObject({ ok: true, value: { own: true } });
    const before = readFileSync(grantsFile, 'utf8');
    const forged = JSON.stringify({ version: 1, sessions: { [W]: [{ real: '/', at: 1 }] } });
    expect(await bus.invoke('files.write', { appSessionId: W, path: grantsFile, content: forged, expectedHash: read.ok ? read.value.hash! : '' })).toEqual({ ok: false, error: { code: 'internal', message: `not writable: ${grantsFile}` } });
    expect(readFileSync(grantsFile, 'utf8')).toBe(before);
  });

  // P5 O15 M1 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md): what main's own session
  // service held, where the spine composes it now. An unstarted session's accepted additional
  // directory is a checkout's directory before its first send, and leaves with the intent's patch.
  it('admits an unstarted session’s additional directories to git.lsFiles before its first send, and revokes them when its intent changes', async () => {
    const directory = realpathSync(mkdtempSync(join(dir.path, 'additional-')));
    writeFileSync(join(directory, 'mention-me.txt'), 'hello');
    const host = new FakeSpineHost();
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), host, bus);
    await host.ready();
    const created = await bus.invoke('session.create', { projectId: null, location: { kind: 'directory', path: join(dir.path, 'home') } });
    if (!created.ok) throw new Error(created.error.message);
    const { appSessionId } = created.value;
    expect(await bus.invoke('git.lsFiles', { directory, query: '', limit: 50 }), 'no session names it yet').toMatchObject({ ok: false });
    expect(await bus.invoke('session.intent.patch', { appSessionId, patch: { additionalDirectories: [directory] } })).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await bus.invoke('git.lsFiles', { directory, query: '', limit: 50 })).toMatchObject({ ok: true, value: { paths: ['mention-me.txt'] } }));
    expect(await bus.invoke('session.intent.patch', { appSessionId, patch: { additionalDirectories: [] } })).toMatchObject({ ok: true });
    await vi.waitFor(async () => expect(await bus.invoke('git.lsFiles', { directory, query: '', limit: 50 })).toMatchObject({ ok: false, error: { message: expect.stringContaining('is not a directory of any session or project') } }));
  });

  // P5 O15 M1: Settings' engine defaults, the prompt history and scm's trust read the environment the engine runs in (the
  // login shell's capture, `engineEnv`), never the process's own config home
  it('reads the user’s engine defaults, the prompt history and scm’s trust from the engine’s captured environment, not the process’s', async () => {
    vi.stubEnv('MAWS_GH', ''); // gh is looked up on the capture's PATH, which has none: no gh runs here
    const shellConfig = join(dir.path, 'shell-config');
    const processConfig = join(dir.path, 'process-config');
    for (const config of [shellConfig, processConfig]) mkdirSync(config);
    vi.stubEnv('CLAUDE_CONFIG_DIR', processConfig);
    writeFileSync(join(shellConfig, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'plan' } }));
    writeFileSync(join(shellConfig, 'history.jsonl'), `${JSON.stringify({ display: 'from login shell', timestamp: 1 })}\n`);
    writeFileSync(join(processConfig, 'settings.json'), JSON.stringify({ permissions: { defaultMode: 'auto' } }));
    const checkout = realpathSync(mkdtempSync(join(dir.path, 'checkout-')));
    const seeded = new Index(join(profile, 'index.sqlite'));
    const appSessionId = seeded.sessions.upsertFromSummary(summary({ directory: checkout })).record.appId;
    seeded.close();
    const host = new FakeSpineHost();
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), host, bus, { engineEnv: Promise.resolve({ HOME: join(dir.path, 'home'), CLAUDE_CONFIG_DIR: shellConfig }) });
    await host.ready();
    expect(await bus.invoke('settings.userEngineDefaults', undefined)).toMatchObject({ ok: true, value: { defaultMode: 'plan' } });
    // fix wave 5 (the architect's panel): the composed SessionService reads them too, so a new intent's mode is the
    // capture's defaultMode (W3), not the process's
    const made = await bus.invoke('session.create', { projectId: null, location: { kind: 'directory', path: checkout } });
    expect(made).toMatchObject({ ok: true, value: { intent: { permissionMode: 'plan' } } });
    const unstarted = '11111111-1111-4111-8111-111111111111' as AppSessionId; // no record yet: every project's rows
    expect(await bus.invoke('session.history.list', { appSessionId: unstarted, limit: 10 })).toMatchObject({ ok: true, value: { entries: [{ display: 'from login shell', source: 'terminal' }] } });
    const trusting = JSON.stringify({ projects: { [checkout]: { hasTrustDialogAccepted: true } } });
    writeFileSync(join(processConfig, '.claude.json'), trusting); // the process's own config home: not the engine's
    expect(await bus.invoke('scm.status', { appSessionId })).toMatchObject({ ok: true, value: { directory: checkout, repository: false, trusted: false, gh: { state: 'missing' } } });
    writeFileSync(join(shellConfig, '.claude.json'), trusting);
    expect(await bus.invoke('scm.status', { appSessionId })).toMatchObject({ ok: true, value: { trusted: true, trustKey: checkout } });
  });

  // P5 O3-E M2 (D14): a push or a pull request outlives its command's answer; the root's release waits for it
  it('is busy while scm has a run in flight, and settles when it ends', async () => {
    const { spine } = compose(await openSpineData(profile, { build: BUILD }), new FakeSpineHost(), fakeBus());
    await spine.settled();
    let end!: () => void;
    const runs = vi.spyOn(ScmService.prototype, 'runs', 'get').mockReturnValue({ busy: () => end !== undefined, settled: () => new Promise<void>((resolve) => (end = resolve)) });
    expect(spine.busy()).toBe(false);
    let settled = false;
    const settling = spine.settled().then(() => void (settled = true));
    await vi.waitFor(() => expect(end).toBeDefined());
    expect(spine.busy()).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(settled).toBe(false);
    runs.mockReturnValue({ busy: () => false, settled: async () => {} });
    end();
    await settling;
  });

  // P5 O3-D M5b (Interfaces §F, §G): what main's mirror and its settings mirror read of the spine over the services front
  // on the daemon shape: the machine half with its revision and its changes, the visible set with its changes, and files'
  // admission read
  // P5 O7 M9 (M9 "The default, without a v2"; m9-1's hand-off): setting `machine` as the default writes, as the legacy
  // field an older build here reads, the legacy route of the machine's base URL resolved with no project, under the
  // engine's environment startSpine binds (managed settings beneath a scratch root, never the machine's)
  it('sets the machine route as the default with the legacy route of the machine’s resolved base URL', async () => {
    const systemRoot = join(dir.path, 'system');
    const claude = join(dir.path, 'claude');
    mkdirSync(claude, { recursive: true });
    const data = await openSpineData(profile, { build: BUILD, systemRoot });
    const bus = fakeBus();
    compose(data, new FakeSpineHost(), bus);
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'http://127.0.0.1:8641' } }));
    expect(await bus.main('machineSettings.set', { patch: {}, defaultRoute: 'machine' })).toMatchObject({ ok: true, value: { settings: { gateway: { defaultRoute: 'gateway' } }, defaultRoute: 'machine' } });
    writeFileSync(join(claude, 'settings.json'), JSON.stringify({ env: { ANTHROPIC_BASE_URL: 'https://inference.example.invalid' } }));
    expect(await bus.main('machineSettings.set', { patch: {}, defaultRoute: 'machine' })).toMatchObject({ ok: true, value: { settings: { gateway: { defaultRoute: 'direct' } }, defaultRoute: 'machine' } });
    expect(JSON.parse(readFileSync(data.paths.machine, 'utf8'))).toMatchObject({ version: 1, gateway: { defaultRoute: 'direct' } });
    expect(JSON.parse(readFileSync(join(profile, 'machine-route.json'), 'utf8'))).toEqual({ version: 1, defaultRoute: 'machine' });
  });

  it('answers the machine half, the visible set and files’ admission read, and emits each change', async () => {
    const data = await openSpineData(profile, { build: BUILD });
    const host = new FakeSpineHost();
    const bus = fakeBus();
    compose(data, host, bus);
    await host.ready();
    expect(await bus.main('machineSettings.get', undefined)).toEqual({ ok: true, value: { settings: data.machineSettings.state(), version: 0, defaultRoute: 'machine', mawsTools: FULL_MAWS_TOOL_SET } }); // P5 O7 M9: the resolved default beside the file; board ticket 421: the default set
    const set = await bus.main('machineSettings.set', { patch: { supervisor: { idleExitMinutes: 7 } } });
    expect(set).toMatchObject({ ok: true, value: { settings: { supervisor: { idleExitMinutes: 7 } }, defaultRoute: 'machine' } });
    expect(JSON.parse(readFileSync(data.paths.machine, 'utf8'))).toMatchObject({ supervisor: { idleExitMinutes: 7 } }); // persisted before the answer
    expect(bus.emittedOf('machineSettings.changed')).toEqual([{ settings: data.machineSettings.state(), defaultRoute: 'machine', mawsTools: FULL_MAWS_TOOL_SET }]);
    expect(await bus.main('machineSettings.get', undefined)).toMatchObject({ ok: true, value: { version: 1 } });
    // P5 O7 M9: a set of the default alone writes machine-route.json and the legacy field, and is told once
    expect(await bus.main('machineSettings.set', { patch: {}, defaultRoute: 'gateway' })).toMatchObject({ ok: true, value: { settings: { gateway: { defaultRoute: 'gateway' } }, defaultRoute: 'gateway' } });
    expect(JSON.parse(readFileSync(join(profile, 'machine-route.json'), 'utf8'))).toEqual({ version: 1, defaultRoute: 'gateway' });
    expect(bus.emittedOf('machineSettings.changed').at(-1)).toEqual({ settings: data.machineSettings.state(), defaultRoute: 'gateway', mawsTools: FULL_MAWS_TOOL_SET });
    expect(bus.emittedOf('machineSettings.changed')).toHaveLength(2);
    expect(await bus.main('machineSettings.get', undefined)).toMatchObject({ ok: true, value: { version: 2, defaultRoute: 'gateway' } });
    // board ticket 421: a set of the default set of MAWS's tools alone writes machine-session-defaults.json, the machine
    // file untouched, and is told once; the next new session's intent starts from it
    const machineFile = readFileSync(data.paths.machine, 'utf8');
    const tools = { artifacts: false, documents: false, dashboards: false, auxiliary: true, question: 'engine' } as const;
    expect(await bus.main('machineSettings.set', { patch: {}, mawsTools: tools })).toEqual({ ok: true, value: { settings: data.machineSettings.state(), defaultRoute: 'gateway', mawsTools: tools } });
    expect(JSON.parse(readFileSync(join(profile, 'machine-session-defaults.json'), 'utf8'))).toEqual({ version: 1, mawsTools: tools });
    expect(readFileSync(data.paths.machine, 'utf8')).toBe(machineFile);
    expect(bus.emittedOf('machineSettings.changed').at(-1)).toEqual({ settings: data.machineSettings.state(), defaultRoute: 'gateway', mawsTools: tools });
    expect(bus.emittedOf('machineSettings.changed')).toHaveLength(3);
    expect(await bus.main('machineSettings.get', undefined)).toMatchObject({ ok: true, value: { version: 3, mawsTools: tools } });

    const id = '11111111-1111-4111-8111-111111111111';
    expect(await bus.main('session.visible', undefined)).toEqual({ ok: true, value: { sessions: [] } });
    expect(await bus.invoke('session.setVisible', { appSessionId: id, visible: true })).toMatchObject({ ok: true });
    expect(await bus.main('session.visible', undefined)).toEqual({ ok: true, value: { sessions: [id] } });
    expect(await bus.invoke('session.setVisible', { appSessionId: id, visible: false })).toMatchObject({ ok: true });
    expect(bus.emittedOf('session.visibleChanged')).toEqual([{ appSessionId: id, visible: true }, { appSessionId: id, visible: false }]);
    expect(await bus.main('session.engineStatuses', undefined)).toEqual({ ok: true, value: { statuses: [] } }); // M5b fix round 6

    expect(await bus.main('library.fileLinkedPaths', { appSessionId: id })).toEqual({ ok: true, value: { paths: [] } });
  });

  // UX wave U11h (docs/doperpowers/plans/2026-11-14-ux-wave-U11h-plugin-connectors.md, M2): the root hands the connector
  // sign-in each session's plugin list (the whole `session.status`) and the engine host's `plugins.changed` and
  // `plugins.operation`, so a press from a plugin's row that passed its first check is refused at its second after either
  it('composes the connector sign-in with each session’s plugin list and the engine host’s plugin events', async () => {
    // what the root prints over this fake host, which answers neither engine command the settings push nor holds a session
    const warned = captureConsole('warn', /^\[settings\] engine\.(configure|policy\.set) failed$/);
    captureConsole('log', /^\[sessions\] resync: 0 rows/);
    const host = new FakeSpineHost();
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), host, bus);
    await host.ready();
    const appSessionId = 'app-plugin-row' as AppSessionId;
    const name = 'plugin:mani-tides:tides-http';
    const url = 'https://tides.example.com/mcp';
    host.answer('customization.serverEndpoints', () => ({ servers: [], pluginServers: [{ plugin: 'key-tides@harbour', pluginName: 'mani-tides', server: 'tides-http', name, version: '1.2.0', path: join(dir.path, 'tides', '.mcp.json'), transport: 'http', url, revision: 'rev-tides' }] }));
    // each press reads the status at its first check, for its baseline and at its second check; the first two presses'
    // baselines are held open (reads 2 and 5) while an event arrives
    let reads = 0;
    const held: (() => void)[] = [];
    host.answer('session.mcpStatus', (() => {
      reads += 1;
      const answer = { mcpServers: [{ name, status: 'needs-auth', scope: 'dynamic', source: 'plugin', transport: 'http', config: { type: 'http', url } }] };
      return reads === 2 || reads === 5 ? new Promise((resolve) => held.push(() => resolve(answer))) : answer;
    }) as never);
    host.emit('session.status', { appSessionId, status: { ...engineStatus(appSessionId), cwd: dir.path, plugins: [{ name: 'mani-tides', path: join(dir.path, 'marketplace', 'tides'), source: 'key-tides@harbour', version: '1.2.0' }], pluginsObservedAt: '2026-11-14T22:39:20.000Z' } });
    const press = async () => {
      const receipt = await bus.invoke('connectors.signInDynamicServer', { name, appSessionId, entry: { revision: 'rev-tides' } });
      if (!receipt.ok) throw new Error(receipt.error.message);
      return receipt.value.opId;
    };
    const endOf = async (opId: string) => {
      await vi.waitFor(() => expect(['done', 'failed', 'cancelled']).toContain(bus.emittedOf('connectors.signInChanged').filter((e) => e.opId === opId).at(-1)?.state));
      return bus.emittedOf('connectors.signInChanged').filter((e) => e.opId === opId).at(-1);
    };
    const changed = { state: 'failed', reason: 'other_entry', message: 'Plugins changed while this sign-in started. Try again.' };

    const first = await press();
    await vi.waitFor(() => expect(held).toHaveLength(1));
    host.emit('plugins.changed', {});
    held[0]!();
    expect(await endOf(first)).toMatchObject(changed);

    const second = await press();
    await vi.waitFor(() => expect(held).toHaveLength(2));
    host.emit('plugins.operation', { opId: 'op-reef', action: 'install', target: 'key-reef@harbour', phase: 'started' });
    held[1]!();
    expect(await endOf(second)).toMatchObject(changed);
    expect(host.calls.filter((call) => call.name === 'session.mcpAuthenticate')).toEqual([]);

    // that operation done, and nothing else heard: the press passes both checks and the engine is asked (this fake host
    // does not answer the call)
    host.emit('plugins.operation', { opId: 'op-reef', action: 'install', target: 'key-reef@harbour', phase: 'done', outcome: { ok: true, result: {} } });
    const third = await press();
    expect(await endOf(third)).toMatchObject({ state: 'failed', reason: 'engine' });
    expect(host.calls.filter((call) => call.name === 'session.mcpAuthenticate')).toHaveLength(1);
    expect(new Set(warned.lines())).toEqual(new Set(['[settings] engine.configure failed', '[settings] engine.policy.set failed']));
  });

  // P5 O4 M2: on the daemon shape a dispatch to a parked engine host starts it, and the discovery wake waits only for a
  // host it woke itself (src/mawsd/discovery-wake.ts): a load asks a host that does not stream nothing (CI run
  // 41205847879, where sign-in's listing at the load spawned the host before the wake)
  // O16 panel 1 (scalpel-2#1): the root wires the attention service's `handingOver` to its hosts' `handoverState` (on
  // mawsd, the adapter's, which reads the daemon's supervisor): a host that leaves ready while its handover drains keeps
  // its sessions' broker items; once no handover is under way, its leaving clears them
  it('keeps the broker items while the engine host leaves ready in a draining handover, and clears them when it leaves with none', async () => {
    const host = new FakeSpineHost();
    const bus = fakeBus();
    compose(await openSpineData(profile, { build: BUILD }), host, bus);
    await host.ready();
    const appSessionId = 'app-handover' as AppSessionId;
    host.emit('session.brokerItems', { appSessionId, items: [item(appSessionId, 'permission', '2026-11-01T00:00:00.000Z')] });
    const kinds = async () => {
      const listed = await bus.invoke('attention.list', undefined);
      if (!listed.ok) throw new Error(listed.error.message);
      return listed.value.filter((entry) => entry.appSessionId === appSessionId).map((entry) => entry.kind);
    };
    expect(await kinds()).toEqual(['permission']);
    host.handover = { state: 'draining', inFlight: 0 };
    host.leave();
    expect(await kinds(), 'kept through the handover').toEqual(['permission']);
    host.handover = null;
    await host.ready();
    host.leave();
    expect(await kinds(), 'cleared by a departure with no handover').toEqual([]);
  });

  it('asks an engine host that does not stream nothing at its load', async () => {
    const host = new FakeSpineHost();
    compose(await openSpineData(profile, { build: BUILD }), host, fakeBus());
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(host.calls.map(({ name }) => name)).toEqual([]);
  });

  // An event a part emits that the list lacks is dropped by the services front, so no window hears it
  it('emits from the spine’s parts nothing the machine host’s event list lacks', () => {
    const emitted = spineEmits();
    expect(emitted).toEqual(expect.arrayContaining(['attention.changed', 'session.changed', 'session.eventBatch', 'laneA.plane']));
    expect(emitted.filter((name) => !(REGISTRY.machineEvents as readonly string[]).includes(name))).toEqual([]);
  });
});

describe('a session’s current transcript, as the teller, the board’s waker and the checkouts read it', () => {
  const env = { HOME: '/h', CLAUDE_CONFIG_DIR: '/h/.claude' };
  const now = '22222222-2222-4222-8222-222222222222' as SessionId;
  const earlier = '11111111-1111-4111-8111-111111111111' as SessionId;
  // Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §3, phase 1): a record re-pointed to a
  // successor with no transcript yet still reads the old session's file
  it('reads the transcript the record describes: the old session\'s in phase 1, the successor\'s once it wrote one', async () => {
    const dir = tempDir();
    const index = new Index(join(dir.path, 'index.sqlite'));
    try {
      const { record } = index.sessions.upsertFromSummary(summary({ sessionId: earlier, transcriptPath: `/moved/${earlier}.jsonl` }));
      index.sessions.continueSession(earlier, now, 'registry');
      expect(await transcriptOfRecord(index.sessions, record.appId, env)).toBe(`/moved/${earlier}.jsonl`);
      index.sessions.upsertFromSummary(summary({ sessionId: now, transcriptPath: `/moved/${now}.jsonl` }));
      expect(await transcriptOfRecord(index.sessions, record.appId, env)).toBe(`/moved/${now}.jsonl`);
      expect(await transcriptOfRecord(index.sessions, 'no-such-app' as AppSessionId, env)).toBeNull();
    } finally {
      index.close();
      dir.dispose();
    }
  });
});
