// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-57): a lane B session MAWS released to save
// memory stays a sminos member, `stopped`, with no engine row. Across a restart of the endpoint and of the engine host it
// has no live row and, unless spawned, no spawn act to be placed by, so it is joined by the join the endpoint made before
// the restart (kept in its state directory) and stays listed. With it, the two notes the sminos side's reading found:
// a member held early at `restated` (the engine host not answering at start) has its listing judged once it is processed,
// not withdrawn while it is held; and a member placed by the kept join leaves the spawners' bridges open while the spine
// is not loaded.
import { describe, expect, it, vi } from 'vitest';
import type { SessionReport } from '../../../src/endpoint/listings';
import { EARLY_HOLD_MS, Members } from '../../../src/endpoint/rl10/members';

const P = '7d2b9c40-1f3e-4a6b-8c5d-9e0f1a2b3c4d';
const ENG = 'e0ad139c-18bc-45bd-9489-be8653145f80';
const APP = 'b4d1e2f3-0a1b-4c2d-9e3f-4a5b6c7d8e9f';
const OTHER = 'c5e2f3a4-1b2c-4d3e-8f4a-5b6c7d8e9fa0';

const memberFrame = (session: string, fields: Record<string, unknown> = {}): Record<string, unknown> => ({
  t: 'member', session, alias: 'main', project: P, lane: 'B', state: 'stopped', title: 'a released session', cwd: '/work/checkout', owners: ['m-owner'], ownersProof: [], origin: { kind: 'maws' }, ...fields,
});

/**
 * One start of the endpoint's members on a machine: the engine host's live rows (`live`, engine session to app session;
 * `away`, it does not answer), the listings at the hub (`listed`), and the joins kept on disk (`joins`, shared across
 * starts as the state directory is).
 */
function start(disk: { joins: Record<string, string> | null; listed: Map<string, SessionReport> }, machine: { live?: Record<string, string>; away?: boolean; bindingsReady?: boolean } = {}) {
  const asked: string[] = [];
  const withdrawn: string[] = [];
  const members = new Members({
    dispatch: async (owner, name) => {
      asked.push(`${owner} ${name}`);
      if (owner === 'engine-host' && machine.away === true) throw new Error('the engine host is away');
      if (name === 'engine.sessions') return { t: 'res', id: '0', ok: true, value: Object.entries(machine.live ?? {}).map(([engineSessionId, appSessionId]) => ({ engineSessionId, appSessionId })) };
      return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
    },
    listings: {
      report: async (report) => void disk.listed.set(report.session, report),
      gone: async (session) => {
        if (disk.listed.delete(session)) withdrawn.push(session);
      },
    },
    listed: () => [...disk.listed.keys()],
    forget: () => {},
    bindings: { ready: () => machine.bindingsReady ?? false, of: () => null },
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

  it('forgets the join of a member gone, so it is not joined by it again', async () => {
    const disk = freshDisk();
    const before = start(disk, { live: { [ENG]: APP } });
    await before.members.member(memberFrame(ENG, { state: 'idle' }));
    await before.members.member({ t: 'member', session: ENG, gone: true });
    expect(disk.joins).toEqual({});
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

  it('leaves the spawners’ bridges open while the spine is not loaded: the kept join places it, nothing waits on the index', async () => {
    const disk = freshDisk();
    const before = start(disk, { live: { [ENG]: APP } });
    await before.members.member(memberFrame(ENG, { state: 'idle' }));
    const after = start(disk, { live: {}, bindingsReady: false });
    after.members.startMarks();
    await vi.waitFor(() => expect(after.members.peekHandedOff({ lane: 'B', session: 'eng-spawned', appSessionId: OTHER })).toBe(false));
    await after.members.member(memberFrame(ENG));
    expect(after.members.peekHandedOff({ lane: 'B', session: 'eng-spawned', appSessionId: OTHER })).toBe(false);
  });
});

describe('a member held early at `restated` (the engine host not answering at start)', () => {
  it('has its listing judged once its hold ends, not withdrawn while it is held; a listing no member reports is withdrawn then', async () => {
    vi.useFakeTimers();
    try {
      const disk = freshDisk();
      const before = start(disk, { live: { [ENG]: APP } });
      await before.members.member(memberFrame(ENG, { state: 'idle' }));
      disk.listed.set(OTHER, { session: OTHER, project: P, lane: 'B', state: 'idle', title: 'left while away', owners: ['m-owner'] });
      const after = start(disk, { away: true });
      after.members.welcome();
      await after.members.member(memberFrame(ENG)); // held early: the host cannot say whether it is a prestart's
      await after.members.restated();
      expect(after.withdrawn).toEqual([]);
      await vi.advanceTimersByTimeAsync(EARLY_HOLD_MS);
      expect(after.members.appSessionId(ENG)).toBe(APP);
      expect(after.withdrawn).toEqual([OTHER]);
      expect([...disk.listed.keys()]).toEqual([APP]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('forgets the kept join of a member a `gone` ends while it is held early, leaving no other trace', async () => {
    vi.useFakeTimers();
    try {
      const disk = freshDisk();
      const before = start(disk, { live: { [ENG]: APP } });
      await before.members.member(memberFrame(ENG, { state: 'idle' }));
      const after = start(disk, { away: true });
      after.members.welcome();
      await after.members.member(memberFrame(ENG)); // held early
      await after.members.member({ t: 'member', session: ENG, gone: true });
      expect(disk.joins).toEqual({});
      await after.members.restated();
      await vi.advanceTimersByTimeAsync(EARLY_HOLD_MS);
      expect(after.members.appSessionId(ENG)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
