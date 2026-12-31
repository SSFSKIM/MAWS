// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-57): a lane B session MAWS released to save
// memory stays a sminos member, `stopped`, with no engine row. Across a restart of the endpoint and of the engine host it
// has no live row and, unless spawned, no spawn act to be placed by, so it is joined by the join the endpoint made before
// the restart (kept in its state directory) and stays listed. With it, the two notes the sminos side's reading found:
// a member held early at `restated` (the engine host not answering at start) has its listing judged once it is processed,
// not withdrawn while it is held; and a member placed by the kept join leaves the spawners' bridges open while the spine
// is not loaded.
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionReport } from '../../../src/endpoint/listings';
import { DEFERRED_RETRY_MS, EARLY_HOLD_MS, Members } from '../../../src/endpoint/rl10/members';

const P = '7d2b9c40-1f3e-4a6b-8c5d-9e0f1a2b3c4d';
const ENG = 'e0ad139c-18bc-45bd-9489-be8653145f80';
const APP = 'b4d1e2f3-0a1b-4c2d-9e3f-4a5b6c7d8e9f';
const OTHER = 'c5e2f3a4-1b2c-4d3e-8f4a-5b6c7d8e9fa0';

const memberFrame = (session: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  t: 'member', session, alias: 'main', project: P, lane: 'B', state: 'stopped', title: 'a released session', cwd: '/work/checkout', owners: ['m-owner'], ownersProof: [], origin: { kind: 'maws' }, ...fields,
});

/**
 * One start of the endpoint's members on a machine: the engine host's live rows (`live`, engine session to app session;
 * `away`, it does not answer; `withdrawing`, what every withdrawal waits for), the listings at the hub (`listed`), and the joins kept on disk (`joins`, shared across
 * starts as the state directory is).
 */
function start(disk: { appDir?: string; joins: Record<string, string> | null; listed: Map<string, SessionReport> }, machine: { delay?: () => Promise<void>; live?: Record<string, string>; away?: boolean; withdrawing?: Promise<void>; forget?: () => void; inTurn?: (take: () => Promise<void>) => Promise<void>; bindingsReady?: boolean; bound?: Record<string, { appSessionId: string; engineSessionId: string }>; get?: () => Promise<{ t: 'res'; id: string; ok: false; error: { code: 'internal'; message: string } }> } = {}) {
  const asked: string[] = [];
  const withdrawn: string[] = [];
  const members = new Members({
    appDir: () => disk.appDir ?? null,
    dispatch: async (owner, name) => {
      asked.push(`${owner} ${name}`);
      if (owner === 'engine-host' && machine.away === true) throw new Error('the engine host is away');
      if (name === 'engine.sessions') await machine.delay?.();
      if (name === 'engine.sessions') return { t: 'res', id: '0', ok: true, value: Object.entries(machine.live ?? {}).map(([engineSessionId, appSessionId]) => ({ engineSessionId, appSessionId })) };
      if (name === 'session.get' && machine.get !== undefined) return machine.get(); // the record's read, which a test may hold open
      return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    },
    listings: {
      report: async (report) => void disk.listed.set(report.session, report),
      gone: async (session) => {
        await machine.withdrawing;
        if (disk.listed.delete(session)) withdrawn.push(session);
      },
    },
    listed: () => [...disk.listed.keys()],
    forget: () => machine.forget?.(),
    ...(machine.inTurn === undefined ? {} : { inTurn: machine.inTurn }),
    bindings: { ready: () => machine.bindingsReady ?? false, of: (engine) => machine.bound?.[engine] ?? null }, // the index's binding: the app session whose record names it, and the engine session that record names now
    joins: {
      read: () => disk.joins,
      write: (joins) => void (disk.joins = { ...joins }),
    },
    log: () => {},
    now: Date.now,
  });
  return { members, asked, withdrawn };
}

const freshDisk = () => ({ joins: {} as Record<string, string> | null, listed: new Map<string, SessionReport>() });

describe('the app sessions the machine still holds for sminos', () => {
  let dir: string;
  const stage = () => ({ ...freshDisk(), appDir: dir = mkdtempSync(join(tmpdir(), 'app-rows-')) });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const file = () => join(dir, 'app-sessions.json');
  const rows = () => JSON.parse(readFileSync(file(), 'utf8')).sessions;

  it.each([['stop', 'stop'], ['crash', 'fault'], ['quit', 'ended'], ['unknown', 'ended']])('carries a %s across restart without a policy snapshot', async (reason, word) => {
    const disk = stage();
    const { members } = start(disk, { live: { [ENG]: APP } });
    await members.member(memberFrame(ENG, { state: 'idle', access: 'private' }));
    await members.recordChanged({ appId: APP, engineSessionId: ENG, archived: false });
    expect(rows()).toEqual({ [ENG]: { app: APP, project: P, reason: 'ended' } }); // even a power cut with no exit
    expect(statSync(file()).mode & 0o777).toBe(0o600);
    members.engineStatus({ appSessionId: APP, engineSessionId: ENG, process: 'exited', exit: { reason } });
    const after = start(disk);
    await after.members.member(memberFrame(ENG));
    expect(rows()).toEqual({ [ENG]: { app: APP, project: P, reason: word } });
    expect(disk.listed.get(APP)?.state).toBe('stopped');
    await after.members.recordChanged({ appId: APP, engineSessionId: ENG, archived: true });
    expect(rows()).toEqual({});
    expect(disk.listed.has(APP)).toBe(false);
  });

  it('remembers Stop before the index and the first lane B frame agree', async () => {
    const disk = stage();
    const { members } = start(disk, { live: { [ENG]: APP } });
    members.engineStatus({ appSessionId: APP, engineSessionId: ENG, process: 'exited', exit: { reason: 'stop' } });
    await members.member(memberFrame(ENG));
    await members.recordChanged({ appId: APP, engineSessionId: ENG, archived: false });
    expect(rows()[ENG].reason).toBe('stop');
  });

  it('a late engine answer cannot rejoin a deleted app', async () => {
    const disk = stage();
    const machine: { live: Record<string, string>; delay?: () => Promise<void> } = { live: {} };
    const { members } = start(disk, machine);
    await members.member(memberFrame(ENG));
    machine.live[ENG] = APP;
    let finish!: () => void;
    const waiting = new Promise<void>(resolve => { machine.delay = () => new Promise(done => { finish = done; resolve(); }); });
    const pending = members.recordChanged({ appId: APP, engineSessionId: ENG, archived: false });
    await waiting;
    await members.recordRemoved(APP);
    finish();
    await pending;
    expect(members.appSessionId(ENG)).toBeNull();
    expect(disk.listed.has(APP)).toBe(false);
    expect(disk.joins).toEqual({});
  });

  it('withdraws an old pairing on clear, handover to a terminal, or removal while sminos is away', async () => {
    const disk = stage();
    const live: Record<string, string> = { [ENG]: APP };
    const { members } = start(disk, { live });
    await members.member(memberFrame(ENG));
    await members.recordChanged({ appId: APP, engineSessionId: ENG, archived: false });
    expect(rows()[ENG]).toBeTruthy();
    delete live[ENG];
    live[OTHER] = APP;
    await members.recordChanged({ appId: APP, engineSessionId: OTHER, archived: false });
    expect(rows()).toEqual({});
    await members.member(memberFrame(OTHER));
    expect(Object.keys(rows())).toEqual([OTHER]);
    await members.member(memberFrame(OTHER, { lane: 'A' }));
    expect(rows()).toEqual({});
    await members.member(memberFrame(OTHER));
    await members.recordChanged({ appId: APP, engineSessionId: OTHER, archived: false });
    expect(Object.keys(rows())).toEqual([OTHER]);
    await start(disk).members.recordRemoved(APP);
    expect(rows()).toEqual({});
  });
});

describe('a released member across a restart (MAWS #974)', () => {
  it('stays joined and listed after an engine-host restart, by the join kept from before it', async () => {
    const disk = freshDisk();
    const before = start(disk, { live: { [ENG]: APP } });
    await before.members.member(memberFrame(ENG, { state: 'idle' }));
    expect(before.members.appSessionId(ENG)).toBe(APP);
    expect(disk.joins).toEqual({ [ENG]: APP });
    // MAWS released it; then the endpoint and the engine host start again: no live row names it
    const after = start(disk, { live: {} });
    after.members.welcome();
    await after.members.member(memberFrame(ENG));
    await after.members.restated();
    expect(after.members.appSessionId(ENG)).toBe(APP);
    expect(after.withdrawn).toEqual([]);
    expect(disk.listed.get(APP)).toMatchObject({ session: APP, lane: 'B', state: 'stopped' });
  });

  it.each([true, false])('a stale member cannot relist a deleted conversation after restart (member present at deletion: %s)', async (present) => {
    const disk = freshDisk();
    const before = start(disk, { live: { [ENG]: APP } });
    await before.members.member(memberFrame(ENG, { state: 'idle' }));
    expect(disk.listed.has(APP)).toBe(true);
    await (present ? before : start(disk)).members.recordRemoved(APP);
    const after = start(disk);
    after.members.welcome();
    await after.members.member(memberFrame(ENG));
    await after.members.restated();
    expect(disk.listed.has(APP)).toBe(false);
  });

  it('keeps one engine session per app session: after a `/clear`, the older one is not joined by the kept join', async () => {
    const disk = freshDisk();
    const NEW = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
    const before = start(disk, { live: { [ENG]: APP } });
    await before.members.member(memberFrame(ENG, { state: 'idle' }));
    const cleared = start(disk, { live: { [NEW]: APP } });
    await cleared.members.member(memberFrame(NEW, { state: 'idle' }));
    expect(disk.joins).toEqual({ [NEW]: APP });
    const after = start(disk, { live: {} });
    await after.members.member(memberFrame(ENG));
    expect(after.members.appSessionId(ENG)).toBeNull();
  });

  it('forgets a kept join at an explicit `gone`, for a session this start never joined as a member', async () => {
    const disk = { ...freshDisk(), joins: { [ENG]: APP, [OTHER]: 'app-other' } };
    const after = start(disk, { live: {} });
    await after.members.member({ t: 'member', session: OTHER, gone: true });
    expect(disk.joins).toEqual({ [ENG]: APP });
  });

  it('forgets the kept joins a completed restatement left out (sminos no longer reports them: ended, or past its 30 days)', async () => {
    const LEFT = 'd6f3a4b5-2c3d-4e4f-9a5b-6c7d8e9fa0b1';
    const disk = { ...freshDisk(), joins: { [ENG]: APP, [LEFT]: 'app-left' } };
    const after = start(disk, { live: {} });
    after.members.welcome();
    await after.members.member(memberFrame(ENG));
    expect(disk.joins, 'nothing forgotten before the restatement completes').toEqual({ [ENG]: APP, [LEFT]: 'app-left' });
    await after.members.restated();
    expect(disk.joins).toEqual({ [ENG]: APP });
  });
});

// the L4 panel's scalpel-4#2: a released member with no kept join (released before the joins were kept, or the file lost)
// and no spawn act is placed by the index's binding of its engine session, while that binding is the record's current one
describe('a released member with no kept join and no spawn, after an engine-host restart (MAWS #974)', () => {
  it('is joined by its current index binding and listed', async () => {
    const disk = freshDisk();
    const after = start(disk, { live: {}, bindingsReady: true, bound: { [ENG]: { appSessionId: APP, engineSessionId: ENG } } });
    after.members.welcome();
    await after.members.member(memberFrame(ENG));
    await after.members.restated();
    expect(after.members.appSessionId(ENG)).toBe(APP);
    expect(after.members.listingId(ENG)).toBe(APP);
    expect(disk.listed.get(APP)).toMatchObject({ session: APP, lane: 'B', state: 'stopped' });
    expect(disk.joins, 'kept, so the next restart joins it with no binding').toEqual({ [ENG]: APP });
  });

  it('is not joined by a binding whose record went on to another engine session (a /clear since): that one is the listing’s', async () => {
    const disk = freshDisk();
    const NEW = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
    const after = start(disk, { live: {}, bindingsReady: true, bound: { [ENG]: { appSessionId: APP, engineSessionId: NEW } } });
    await after.members.member(memberFrame(ENG));
    expect(after.members.appSessionId(ENG)).toBeNull();
    expect(disk.listed.size).toBe(0);
  });

  it('leaves the spawners’ bridges open while its binding cannot be read, and is joined and listed once it can', async () => {
    const disk = freshDisk();
    const machine = { live: {}, bindingsReady: false, bound: { [ENG]: { appSessionId: APP, engineSessionId: ENG } } };
    const after = start(disk, machine);
    after.members.startMarks();
    await vi.waitFor(() => expect(after.members.peekHandedOff({ lane: 'B', session: 'eng-spawned', appSessionId: OTHER })).toBe(false));
    await after.members.member(memberFrame(ENG));
    expect(after.members.appSessionId(ENG)).toBeNull();
    expect(after.members.peekHandedOff({ lane: 'B', session: 'eng-spawned', appSessionId: OTHER }), 'a stopped member has no successor a bridge could be').toBe(false);
    machine.bindingsReady = true;
    await after.members.recordChanged({ appId: APP, engineSessionId: ENG, archived: false }); // the index's word
    await vi.waitFor(() => expect(disk.listed.get(APP)).toMatchObject({ session: APP, state: 'stopped' }));
    expect(after.members.appSessionId(ENG)).toBe(APP);
    after.members.stopMarks();
  });

  // the confirming review's A: after a /clear the host can name the new engine session while the index still names the old
  const NEWER = 'f1be24ad-29cd-46ce-a59a-cf9764256091';
  it('a lagging binding does not displace the live engine session joined to the app session first', async () => {
    const disk = freshDisk();
    const after = start(disk, { live: { [NEWER]: APP }, bindingsReady: true, bound: { [ENG]: { appSessionId: APP, engineSessionId: ENG } } });
    await after.members.member(memberFrame(NEWER, { state: 'idle' }));
    expect(after.members.appSessionId(NEWER)).toBe(APP);
    await after.members.member(memberFrame(ENG)); // the old engine session's late frame
    expect(after.members.appSessionId(ENG)).toBeNull();
    expect(disk.joins).toEqual({ [NEWER]: APP });
    expect(disk.listed.get(APP)).toMatchObject({ session: APP, state: 'idle' });
  });

  it('a lagging binding does not displace a kept join naming another engine session', async () => {
    const disk = { ...freshDisk(), joins: { [NEWER]: APP } };
    const after = start(disk, { live: {}, bindingsReady: true, bound: { [ENG]: { appSessionId: APP, engineSessionId: ENG } } });
    await after.members.member(memberFrame(ENG));
    expect(after.members.appSessionId(ENG)).toBeNull();
    expect(disk.joins).toEqual({ [NEWER]: APP });
    expect(disk.listed.size).toBe(0);
  });

  // the confirming review's B: a join made after the member's frame publishes in order with the frames that follow it
  const unanswered = () => ({ t: 'res' as const, id: '0', ok: false as const, error: { code: 'internal' as const, message: 'no such session' } });
  async function joinedLateWithTheReadHeld() {
    const disk = freshDisk();
    let answer!: () => void;
    const machine: Parameters<typeof start>[1] & object = { live: {}, bindingsReady: false, bound: { [ENG]: { appSessionId: APP, engineSessionId: ENG } } };
    machine.get = () => new Promise((resolve) => (answer = () => resolve(unanswered())));
    const after = start(disk, machine);
    await after.members.member(memberFrame(ENG));
    machine.bindingsReady = true;
    void after.members.recordChanged({ appId: OTHER }); // another record's word: the index moved, the binding reads now
    await vi.waitFor(() => expect(answer).toBeDefined());
    expect(after.members.appSessionId(ENG)).toBe(APP);
    machine.get = async () => unanswered();
    return { disk, after, answer: () => answer() };
  }

  it('a late join whose record read is overtaken by the member’s `gone` lists nothing', async () => {
    const { disk, after, answer } = await joinedLateWithTheReadHeld();
    await after.members.member({ t: 'member', session: ENG, gone: true });
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(disk.listed.size).toBe(0);
  });

  it('a late join whose record read is overtaken by a newer frame does not put the older one back', async () => {
    const { disk, after, answer } = await joinedLateWithTheReadHeld();
    await after.members.member(memberFrame(ENG, { title: 'the newer frame' }));
    expect(disk.listed.get(APP)).toMatchObject({ title: 'the newer frame' });
    answer();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(disk.listed.get(APP)).toMatchObject({ title: 'the newer frame' });
  });

  // the confirming review's C: a ready index that answers null before it holds the record
  it('is joined when its binding first appears with the record’s change, after a ready index answered none', async () => {
    const disk = freshDisk();
    const machine: Parameters<typeof start>[1] & object = { live: {}, bindingsReady: true, bound: {} };
    const after = start(disk, machine);
    await after.members.member(memberFrame(ENG));
    expect(after.members.appSessionId(ENG)).toBeNull();
    machine.bound = { [ENG]: { appSessionId: APP, engineSessionId: ENG } };
    await after.members.recordChanged({ appId: APP, engineSessionId: ENG, archived: false });
    expect(after.members.appSessionId(ENG)).toBe(APP);
    expect(disk.listed.get(APP)).toMatchObject({ session: APP, state: 'stopped' });
  });

  it('a running member whose binding cannot be read still closes the bridges: a /clear may have moved it', async () => {
    const disk = freshDisk();
    const after = start(disk, { live: {}, bindingsReady: false });
    after.members.startMarks();
    await vi.waitFor(() => expect(after.members.peekHandedOff({ lane: 'B', session: 'eng-spawned', appSessionId: OTHER })).toBe(false));
    await after.members.member(memberFrame(ENG, { state: 'idle' }));
    expect(after.members.peekHandedOff({ lane: 'B', session: 'eng-spawned', appSessionId: OTHER })).toBe(true);
    after.members.stopMarks();
  });
});

describe('a member held early at `restated` (the engine host not answering at start)', () => {
  it('leaves `linked()` false, `done` untold, until the last listing it deferred is withdrawn (MAWS #1098)', async () => {
    vi.useFakeTimers();
    try {
      const disk = freshDisk();
      const before = start(disk, { live: { [ENG]: APP } });
      await before.members.member(memberFrame(ENG, { state: 'idle' }));
      disk.listed.set(OTHER, { session: OTHER, project: P, lane: 'B', state: 'idle', title: 'left while away', owners: ['m-owner'] });
      let release!: () => void;
      const withdrawing = new Promise<void>((resolve) => (release = resolve));
      const after = start(disk, { away: true, withdrawing });
      const told: string[] = [];
      after.members.onSeen((what) => void (what === 'opened' || what === 'done' || what === 'ended' ? told.push(what) : null));
      after.members.welcome();
      await after.members.member(memberFrame(ENG)); // held early
      await after.members.restated();
      expect(after.members.linked()).toBe(false);
      await vi.advanceTimersByTimeAsync(EARLY_HOLD_MS);
      expect(after.members.appSessionId(ENG)).toBe(APP);
      expect(after.members.linked(), 'the hold is over, the withdrawal is not').toBe(false);
      expect(told).toEqual(['opened']);
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(after.withdrawn).toEqual([OTHER]);
      expect(after.members.linked()).toBe(true);
      expect(told).toEqual(['opened', 'done']);
    } finally {
      vi.useRealTimers();
    }
  });

  it('settles only as the member is placed, though no listing waits for it and `done` was told (RW8)', async () => {
    vi.useFakeTimers();
    try {
      const disk = freshDisk();
      await start(disk, { live: { [ENG]: APP } }).members.member(memberFrame(ENG, { state: 'idle' }));
      disk.listed.clear(); // a private session: the hub lists it to nobody
      const { members } = start(disk, { away: true });
      const settled: Array<string | null> = [];
      members.onSettled(() => settled.push(members.appSessionId(ENG)));
      members.welcome();
      await members.member(memberFrame(ENG)); // held early
      await members.restated();
      expect([members.linked(), members.settling(), settled]).toEqual([true, true, []]);
      await vi.advanceTimersByTimeAsync(EARLY_HOLD_MS);
      expect(members.settling()).toBe(false);
      expect(settled[0]).toBe(APP);
      expect(new Set(settled)).toEqual(new Set([APP]));
    } finally {
      vi.useRealTimers();
    }
  });

  it('a link that ends while a deferred listing is withdrawn is not linked by that withdrawal (MAWS #1098)', async () => {
    vi.useFakeTimers();
    try {
      const disk = freshDisk();
      disk.listed.set(OTHER, { session: OTHER, project: P, lane: 'B', state: 'idle', title: 'left while away', owners: ['m-owner'] });
      let release!: () => void;
      const withdrawing = new Promise<void>((resolve) => (release = resolve));
      const { members } = start(disk, { away: true, withdrawing });
      members.welcome();
      await members.member(memberFrame(ENG)); // held early
      await members.restated();
      await vi.advanceTimersByTimeAsync(EARLY_HOLD_MS); // the withdrawal begun
      members.stop();
      members.welcome(); // the next link's, its restatement open
      release();
      await vi.advanceTimersByTimeAsync(0);
      expect(members.linked()).toBe(false);
      await members.restated();
      expect(members.linked()).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each(['a deferred listing', 'one withdrawn by `restated` itself'])('a withdrawal that throws is tried again until it holds, and linked then: %s (MAWS #1098)', async (which) => {
    vi.useFakeTimers();
    try {
      const deferred = which === 'a deferred listing';
      const disk = freshDisk();
      disk.listed.set(OTHER, { session: OTHER, project: P, lane: 'B', state: 'idle', title: 'left while away', owners: ['m-owner'] });
      let failing = true;
      const { members, withdrawn } = start(disk, {
        away: true,
        forget: () => {
          if (failing) throw new Error('ENOSPC');
        },
      });
      const done: string[] = [];
      members.onSeen((what) => void (what === 'done' && done.push(what)));
      members.welcome();
      if (deferred) await members.member(memberFrame(ENG)); // held early
      await members.restated();
      if (deferred) await vi.advanceTimersByTimeAsync(EARLY_HOLD_MS);
      expect(withdrawn).toEqual([OTHER]);
      await vi.advanceTimersByTimeAsync(DEFERRED_RETRY_MS);
      expect(members.linked(), 'the notifier still cannot write').toBe(false);
      failing = false;
      await vi.advanceTimersByTimeAsync(DEFERRED_RETRY_MS);
      expect(members.linked()).toBe(true);
      expect(done).toEqual(['done']);
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])('a committed member whose replay waits its turn is not judged gone, nor the machine settled, before it is processed: listed %s (MAWS #1098, RW8)', async (listed) => {
    const disk = freshDisk();
    const before = start(disk, { live: { [ENG]: APP } });
    await before.members.member(memberFrame(ENG, { state: 'idle' }));
    if (!listed) disk.listed.clear();
    const turns: Array<() => Promise<void>> = [];
    const machine = { live: {} as Record<string, string>, away: true, inTurn: (take: () => Promise<void>) => new Promise<void>((resolve, reject) => void turns.push(() => take().then(resolve, reject))) };
    const { members, withdrawn } = start(disk, machine);
    const at: Array<string | null> = [];
    members.onSettled(() => at.push(members.appSessionId(ENG)));
    members.welcome();
    await members.member(memberFrame(ENG)); // held early
    await members.restated();
    machine.away = false;
    machine.live[ENG] = APP;
    const committed = members.prestart({ engineSessionId: ENG, state: 'committed' }); // its replay queued behind the turn in flight
    await members.member(memberFrame(OTHER, { lane: 'A' })); // that turn's frame, which judges at its end
    expect(withdrawn).toEqual([]);
    expect([members.linked(), members.settling(), at], 'linked where nothing listed waits').toEqual([!listed, true, []]);
    for (const turn of turns.splice(0)) await turn();
    await committed;
    expect(withdrawn).toEqual([]);
    expect(at).toEqual([APP]);
    expect(members.linked()).toBe(true);
  });
});
