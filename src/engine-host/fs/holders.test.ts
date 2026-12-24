import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { chmod, cp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionId } from '@shared/graph/ids';
import type { Holder, JobState, LiveSessionRecord } from '@shared/wire/store';
import { FIXTURE_DIR } from '../../../test/support/fixtures';
import { StoreFixture } from '../../../test/support/store-fixture';
import { HolderRegistry, PARK_RESOLVE_MS } from './holders';

// A read of `fault.path` fails as unreadable without touching the file, so nothing in the idle listing changes when it
// stops failing; every other read is the real one, after which `fault.read` runs, before the refresh has its answer.
const fault = vi.hoisted(() => ({ path: null as string | null, read: null as (() => Promise<void>) | null }));
vi.mock('./sidecars', async (original) => {
  const actual = await original<typeof import('./sidecars')>();
  const readJsonWithRetry: typeof actual.readJsonWithRetry = async (path, parse, accept) => {
    if (path === fault.path) return { status: 'unreadable', code: 'EIO' } as const;
    const answer = await actual.readJsonWithRetry(path, parse, accept);
    await fault.read?.();
    return answer;
  };
  return { ...actual, readJsonWithRetry };
});

const S1 = '11111111-1111-4111-8111-111111111111' as SessionId;
const S2 = '22222222-2222-4222-8222-222222222222' as SessionId;
const NO_SUCH_PID = 2 ** 22 - 1;

interface Emitted {
  sessionId: SessionId;
  holder: Holder;
  registry: LiveSessionRecord | null;
  job: JobState | null;
}

// `ps -o lstart=` for `pid` rendered in the given zone and the C locale, trimmed: the form the engine stores is UTC.
const lstart = (pid: number, tz: string) =>
  execFileSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { env: { LC_ALL: 'C', TZ: tz }, encoding: 'utf8' }).trim();

describe('holders come from live sessions/<pid>.json records', () => {
  let fixture: StoreFixture;
  let emitted: Emitted[];
  let registry: HolderRegistry | null;
  const savedEnv = { TZ: process.env.TZ, LANG: process.env.LANG };

  beforeEach(async () => {
    fixture = await StoreFixture.create();
    emitted = [];
    registry = null;
  });
  afterEach(async () => {
    registry?.stop();
    for (const [key, value] of Object.entries(savedEnv)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await fixture.dispose();
  });

  const create = (deps: ConstructorParameters<typeof HolderRegistry>[2] = {}) => {
    registry = new HolderRegistry(fixture.paths, (sessionId, holder, record, job) => emitted.push({ sessionId, holder, registry: record, job }), deps);
    return registry;
  };

  it('an interactive record for a live pid is a terminal holder', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', cwd: '/w', status: 'idle' });
    const holders = create();
    await holders.start();
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({ sessionId: S1, holder: { kind: 'terminal', pid: process.pid }, job: null });
    expect(emitted[0].registry).toMatchObject({ pid: process.pid, sessionId: S1, kind: 'interactive', status: 'idle' });
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });
  });

  it('tells how the session stands at its holder’s start, and at each change its process writes', async () => {
    const told: [string, string, string | null][] = [];
    const at = Date.parse('2026-12-22T10:00:00.000Z');
    const record = { sessionId: S1, kind: 'interactive', cwd: '/w' };
    await fixture.addRegistryRecord(process.pid, { ...record, status: 'busy', statusUpdatedAt: at });
    const holders = create({ held: (sessionId, held) => told.push([sessionId, held.state, held.since]) });
    await holders.start();
    await fixture.addRegistryRecord(process.pid, { ...record, status: 'busy', statusUpdatedAt: at, updatedAt: at + 5_000 });
    await holders.refresh();
    await fixture.addRegistryRecord(process.pid, { ...record, status: 'waiting', waitingFor: 'dialog open', statusUpdatedAt: at + 9_000 });
    await holders.refresh();
    expect(told).toEqual([[S1, 'busy', '2026-12-22T10:00:00.000Z'], [S1, 'waiting', '2026-12-22T10:00:09.000Z']]);
    expect(emitted).toHaveLength(1); // the holder itself did not change
    expect(holders.holders()).toEqual([{ sessionId: S1, holder: { kind: 'terminal', pid: process.pid }, held: { state: 'waiting', since: '2026-12-22T10:00:09.000Z', what: 'dialog open' } }]);
  });

  it('a record for a pid that does not exist holds nothing and emits nothing', async () => {
    await fixture.addRegistryRecord(NO_SUCH_PID, { sessionId: S1, kind: 'interactive' });
    const holders = create();
    await holders.start();
    expect(emitted).toEqual([]);
    expect(holders.holderOf(S1)).toEqual({ kind: 'none' });
  });

  it('compares procStart in UTC and the C locale whatever zone the host runs in (timezone regression gate)', async () => {
    process.env.TZ = 'Asia/Seoul';
    process.env.LANG = 'ko_KR.UTF-8';
    const utc = lstart(process.pid, 'UTC');
    const seoul = lstart(process.pid, 'Asia/Seoul');
    expect(seoul).not.toBe(utc); // nine hours apart: the gate can tell the two conventions apart

    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', procStart: utc });
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });

    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', procStart: seoul });
    await holders.refresh();
    expect(holders.holderOf(S1)).toEqual({ kind: 'none' });
    expect(emitted.map((e) => e.holder)).toEqual([{ kind: 'terminal', pid: process.pid }, { kind: 'none' }]);
  });

  it('a procStart that is some other token is a reused pid, not a holder', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', procStart: 'Thu Jan  1 00:00:00 1970' });
    const holders = create();
    await holders.start();
    expect(emitted).toEqual([]);
    expect(holders.holderOf(S1)).toEqual({ kind: 'none' });
  });

  it('degrades to liveness alone when ps cannot be spawned', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', procStart: 'not checkable' });
    const holders = create({ ps: '/nonexistent/ps' });
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('/nonexistent/ps failed'), expect.any(String));
    errors.mockRestore();
  });

  it('keeps a record whose rewrite stays unparseable: a torn registry file does not end a holder', async () => {
    const path = await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive' });
    const holders = create();
    await holders.start();
    await writeFile(path, '{"pid":'); // torn, and never repaired within the retry schedule
    await holders.refresh();
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });
    expect(emitted).toHaveLength(1);
  });

  it('holds for a status value the engine adds later', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', status: 'some-new-status' });
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });
    expect(emitted[0].registry?.status).toBe('some-new-status');
  });

  it('a record without kind is interactive, and an unknown kind with a live pid still holds as a background job, logged once', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1 });
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });

    const warnings = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'future', jobId: 'cafe0123' });
    await holders.refresh();
    await holders.refresh();
    expect(holders.holderOf(S1)).toEqual({ kind: 'background_job', pid: process.pid, jobId: 'cafe0123' });
    expect(warnings).toHaveBeenCalledTimes(1);
    expect(warnings.mock.calls[0].join(' ')).toContain('future');
    warnings.mockRestore();
  });

  it('removing the record emits none', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive' });
    const holders = create();
    await holders.start();
    await fixture.removeRegistryRecord(process.pid);
    await holders.refresh();
    expect(emitted.map((e) => [e.sessionId, e.holder, e.registry])).toEqual([
      [S1, { kind: 'terminal', pid: process.pid }, expect.objectContaining({ pid: process.pid })],
      [S1, { kind: 'none' }, null],
    ]);
  });

  it('a live bg record is a background job carrying its jobId, with the job state beside it', async () => {
    await fixture.addJob('11111111', { sessionId: S1, state: 'working', name: 'nightly', template: 'bg' });
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'bg', jobId: '11111111' });
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'background_job', pid: process.pid, jobId: '11111111' });
    expect(emitted[0].job).toMatchObject({ sessionId: S1, state: 'working', name: 'nightly' });
  });

  it('a stray regular file under jobs/ is not a job and does not stop the others being read', async () => {
    await writeFile(join(fixture.paths.jobs, 'README'), 'not a job');
    await fixture.addJob('11111111', { sessionId: S1, state: 'working', name: 'nightly' });
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'bg' });
    const errors = vi.spyOn(console, 'error');
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'background_job', pid: process.pid, jobId: '11111111' });
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('a job state alone is not a holder: liveness is decided by pids', async () => {
    await fixture.addJob('22222222', { sessionId: S2, state: 'working' });
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S2)).toEqual({ kind: 'none' });
    expect(emitted).toEqual([]);
  });

  it('daemon records hold as background jobs without a jobId; spares hold nothing, and a parked record never as itself', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'daemon' });
    const holders = create();
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'background_job', pid: process.pid, jobId: null });

    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', spare: true });
    await holders.refresh();
    expect(holders.holderOf(S1)).toEqual({ kind: 'none' });
    // board 940 (§2): parked on a job that names no successor yet, it gives its session custody, never its own pid
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'bg', parkedJobId: 'abcdabcd' });
    await holders.refresh();
    expect(holders.holderOf(S1)).toEqual({ kind: 'background_job', pid: null, jobId: 'abcdabcd' });
  });

  it('a background refresh that cannot read the registry logs and keeps the last known holders, without rejecting', async () => {
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive' });
    const holders = create();
    await holders.start();
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await chmod(fixture.paths.sessions, 0o000); // the fixture's own temp directory
    try {
      await expect(holders.refresh()).resolves.toBeUndefined();
      expect(errors).toHaveBeenCalledWith(expect.stringContaining('holder refresh failed'), expect.stringContaining('EACCES'));
      expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });
    } finally {
      await chmod(fixture.paths.sessions, 0o755);
      errors.mockRestore();
    }
  });

  it('a fresh read (fs.holders) asked while a refresh runs reads the registry again: a terminal that took the session meanwhile is answered', async () => {
    const record = { kind: 'interactive', cwd: '/scratch/work', entrypoint: 'cli' };
    await fixture.addRegistryRecord(process.pid, { ...record, sessionId: S1 });
    const holders = create();
    await holders.start();
    let asked!: ReturnType<HolderRegistry['liveNow']>;
    fault.read = async () => {
      fault.read = null;
      await fixture.addRegistryRecord(process.pid, { ...record, sessionId: S2 }); // after the running refresh read it
      asked = holders.liveNow({ sessionIds: [S2], directories: null });
    };
    await holders.refresh();
    expect(await asked).toEqual([{ sessionId: S2, holder: { kind: 'terminal', pid: process.pid }, cwd: '/scratch/work', entrypoint: 'cli' }]);
  });

  it('polls liveness while a holder is known, so a killed process whose record stays behind stops holding', async () => {
    const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    const pid = child.pid!;
    await fixture.addRegistryRecord(pid, { sessionId: S1, kind: 'interactive' });
    const holders = create({ pollMs: 50 });
    await holders.start();
    expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid });
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
    await expect.poll(() => holders.holderOf(S1), { timeout: 1_000, interval: 20 }).toEqual({ kind: 'none' });
    expect(emitted.at(-1)).toMatchObject({ sessionId: S1, holder: { kind: 'none' } });
  });

  it('with no holder known, polls the listing of sessions/: a record added or rewritten in place with no refresh asked for is read', async () => {
    const holders = create({ pollMs: 50 });
    await holders.start();
    await fixture.addRegistryRecord(process.pid, { kind: 'interactive', spare: true }); // a spare holds nothing
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(emitted).toEqual([]);
    await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive' }); // the same file, now holding S1
    await expect.poll(() => holders.holderOf(S1), { timeout: 1_000, interval: 10 }).toEqual({ kind: 'terminal', pid: process.pid });
    expect(emitted).toHaveLength(1);
  });

  it('with no holder known, a record that could not be read is read again once it can be', async () => {
    const holders = create({ pollMs: 50 });
    await holders.start();
    const path = join(fixture.paths.sessions, `${process.pid}.json`);
    fault.path = path;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await writeFile(path, JSON.stringify({ sessionId: S1, kind: 'interactive' }));
      await expect.poll(() => errors.mock.calls.some((call) => String(call[0]).includes(`${path} is unreadable`)), { timeout: 2_000, interval: 10 }).toBe(true);
      expect(holders.holderOf(S1)).toEqual({ kind: 'none' });
      fault.path = null; // the file and its metadata as they were: only a retry of the failed read can find the holder
      await expect.poll(() => holders.holderOf(S1), { timeout: 1_000, interval: 10 }).toEqual({ kind: 'terminal', pid: process.pid });
    } finally {
      fault.path = null;
      errors.mockRestore();
    }
  });

  // W7 (charter §4.3 as amended 2026-10-01; pass3/w7-collision: MAWS's own `-p` process registers as `interactive`,
  // `entrypoint: 'sdk-ts'`, the terminal's as `cli`).
  describe('MAWS\'s own records', () => {
    const contests: { sessionId: SessionId; by: Holder | null }[] = [];
    const own = (pids: number[]) => ({ ownPids: () => new Set(pids), contests: (sessionId: SessionId, by: Holder | null) => void contests.push({ sessionId, by }) });
    beforeEach(() => void (contests.length = 0));

    it('an sdk-ts record of a process-table pid is never a holder, but counts as a live process', async () => {
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', entrypoint: 'sdk-ts' });
      const holders = create(own([process.pid]));
      await holders.start();
      expect(emitted).toEqual([]);
      expect(holders.holderOf(S1)).toEqual({ kind: 'none' });
      expect(holders.liveCount(S1)).toBe(1);
      expect(await holders.liveNow({ sessionIds: [S1], directories: null })).toEqual([]);
      expect(contests).toEqual([]);
    });

    it('an sdk-ts record of a pid the table does not hold is another app\'s, and holds', async () => {
      await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', entrypoint: 'sdk-ts' });
      const holders = create(own([]));
      await holders.start();
      expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid: process.pid });
    });

    it('a terminal that resumes a session MAWS holds is its holder and a contest, which ends with it', async () => {
      const child = spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
      const pid = child.pid!;
      try {
        await fixture.addRegistryRecord(process.pid, { sessionId: S1, kind: 'interactive', entrypoint: 'sdk-ts', startedAt: 1 });
        const holders = create(own([process.pid]));
        await holders.start();
        await fixture.addRegistryRecord(pid, { sessionId: S1, kind: 'interactive', entrypoint: 'cli', startedAt: 2 });
        await holders.refresh();
        expect(emitted.map((e) => e.holder)).toEqual([{ kind: 'terminal', pid }]);
        expect(holders.contestedBy(S1)).toEqual({ kind: 'terminal', pid });
        expect(contests).toEqual([{ sessionId: S1, by: { kind: 'terminal', pid } }]);
        expect(await holders.liveNow({ sessionIds: [S1], directories: null })).toEqual([{ sessionId: S1, holder: { kind: 'terminal', pid }, cwd: null, entrypoint: 'cli' }]);
        expect(holders.liveCount(S1)).toBe(2);

        // MAWS's process exits (its record goes): the terminal still holds, the contest is over, nothing else is told
        await fixture.removeRegistryRecord(process.pid);
        await holders.refresh();
        expect(holders.holderOf(S1)).toEqual({ kind: 'terminal', pid });
        expect(emitted).toHaveLength(1);
        expect(contests.at(-1)).toEqual({ sessionId: S1, by: null });
        expect(holders.contestedBy(S1)).toBeNull();
      } finally {
        child.kill('SIGKILL');
      }
    });
  });
});

// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §2 and M1): who holds a session while the
// engine moves it to its background host, and the registry's word that it continued. Records are written for live
// children (`/bin/sleep`), so liveness is the real rule; the bound is read from a clock the test moves.
describe('a session moving to the background host', () => {
  const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd' as SessionId;
  const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2' as SessionId;
  const J = '37b56526';
  const MOVE = join(FIXTURE_DIR, 'uxwave/bg-move');

  let fixture: StoreFixture;
  let log: unknown[];
  let registry: HolderRegistry | null;
  let clock: number;
  const children: ReturnType<typeof spawn>[] = [];

  beforeEach(async () => {
    fixture = await StoreFixture.create();
    log = [];
    registry = null;
    clock = 1_000_000;
  });
  afterEach(async () => {
    registry?.stop();
    for (const child of children.splice(0)) child.kill('SIGKILL');
    await fixture.dispose();
  });

  const live = (): number => {
    const child = spawn('/bin/sleep', ['60'], { stdio: 'ignore' });
    children.push(child);
    return child.pid!;
  };
  const end = async (pid: number) => {
    const child = children.find((c) => c.pid === pid)!;
    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
  };
  const create = (deps: ConstructorParameters<typeof HolderRegistry>[2] = {}) => {
    registry = new HolderRegistry(fixture.paths, (sessionId, holder) => log.push(['holder', sessionId, holder]), {
      now: () => clock,
      continued: (sessionId, successor, jobId) => log.push(['continued', sessionId, successor, jobId]),
      ...deps,
    });
    return registry;
  };
  const custody = { kind: 'background_job', pid: null, jobId: J };
  const terminal = { sessionId: X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' };
  const parked = { sessionId: X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work', parkedJobId: J };
  const worker = { sessionId: Y, kind: 'bg', entrypoint: 'cli', cwd: '/scratch/work', jobId: J };
  const job = { sessionId: Y, state: 'working', template: 'bg' };
  const after = (from: number) => log.slice(from);

  // X held by its terminal, then the terminal parks on J
  async function parkedAt(): Promise<{ holders: HolderRegistry; terminalPid: number }> {
    const terminalPid = live();
    await fixture.addRegistryRecord(terminalPid, terminal);
    const holders = create();
    await holders.start();
    expect(log).toEqual([['holder', X, { kind: 'terminal', pid: terminalPid }]]);
    return { holders, terminalPid };
  }

  describe('§2’s table', () => {
    it('the worker’s record live: Y’s holder is the worker’s, then the continuation, then X none', async () => {
      const { holders, terminalPid } = await parkedAt();
      const workerPid = live();
      await fixture.addJob(J, job);
      await fixture.addRegistryRecord(terminalPid, parked);
      await fixture.addRegistryRecord(workerPid, worker);
      await holders.refresh();
      expect(after(1)).toEqual([
        ['holder', Y, { kind: 'background_job', pid: workerPid, jobId: J }],
        ['continued', X, Y, J],
        ['holder', X, { kind: 'none' }],
      ]);
      expect(holders.holderOf(X)).toEqual({ kind: 'none' }); // a parked record never holds its own session as a terminal
    });

    it('the job naming Y with no worker: Y in custody, the continuation, X none; then the worker’s pid when it registers', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      expect(after(1)).toEqual([['holder', Y, custody], ['continued', X, Y, J], ['holder', X, { kind: 'none' }]]);
      clock += 1_900;
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, worker);
      await holders.refresh();
      expect(after(4)).toEqual([['holder', Y, { kind: 'background_job', pid: workerPid, jobId: J }]]);
    });

    it('the job naming Y with no worker, and the bound passing first: Y none', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      clock += PARK_RESOLVE_MS;
      await holders.refresh();
      expect(after(4)).toEqual([]); // the bound itself still holds
      clock += 1;
      await holders.refresh();
      expect(after(4)).toEqual([['holder', Y, { kind: 'none' }]]);
    });

    // board 940, M3 (§4): what a follower asks before it supplies an exit. A session's own running (`runs`) is apart
    // from the successor its held pair lends it (`successorsOf`), which a resume of the old session ends (the review of M3)
    it('runs and successorsOf: X runs on its own record alone; its pair names Y while held; Y runs in custody or by its worker', async () => {
      const { holders, terminalPid } = await parkedAt();
      expect([holders.runs(X), holders.runs(Y), holders.successorsOf(X)]).toEqual([true, false, []]); // the terminal's own record
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      expect(holders.holderOf(X)).toEqual({ kind: 'none' });
      expect([holders.runs(X), holders.runs(Y), holders.successorsOf(X)]).toEqual([false, true, [Y]]); // the pair held, Y in custody
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, worker);
      await holders.refresh();
      expect([holders.runs(X), holders.runs(Y), holders.successorsOf(X)]).toEqual([false, true, [Y]]);
      await fixture.removeRegistryRecord(workerPid);
      await holders.refresh();
      expect([holders.runs(X), holders.runs(Y), holders.successorsOf(X)]).toEqual([false, false, []]);
    });

    it('runs: X while nothing names Y yet (custody on X)', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      expect(holders.runs(X)).toBe(true);
      clock += PARK_RESOLVE_MS + 1;
      await holders.refresh();
      expect(holders.runs(X)).toBe(false);
    });

    it('nothing naming Y yet: X in custody and no continuation; the job appearing within the bound gives the three events', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      expect(after(1)).toEqual([['holder', X, custody]]);
      clock += 3_000;
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      expect(after(2)).toEqual([['holder', Y, custody], ['continued', X, Y, J], ['holder', X, { kind: 'none' }]]);
    });

    it('nothing naming Y within the bound: X none alone; a job state appearing after it, no event; a worker then, Y held and the continuation', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      clock += PARK_RESOLVE_MS + 1;
      await holders.refresh();
      expect(after(1)).toEqual([['holder', X, custody], ['holder', X, { kind: 'none' }]]);
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      await holders.refresh();
      expect(after(3)).toEqual([]);
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, worker);
      await holders.refresh();
      expect(after(3)).toEqual([['holder', Y, { kind: 'background_job', pid: workerPid, jobId: J }], ['continued', X, Y, J]]);
    });

    it('the worker’s record going while the terminal stays parked: Y none, and the parked pointer does not hold Y again', async () => {
      const { holders, terminalPid } = await parkedAt();
      const workerPid = live();
      await fixture.addJob(J, job);
      await fixture.addRegistryRecord(terminalPid, parked);
      await fixture.addRegistryRecord(workerPid, worker);
      await holders.refresh();
      await fixture.removeRegistryRecord(workerPid);
      await holders.refresh();
      expect(after(4)).toEqual([['holder', Y, { kind: 'none' }]]);
      clock += 1_000; // still within the bound, the job still naming Y
      await holders.refresh();
      expect(after(5)).toEqual([]);
      expect(holders.holderOf(Y)).toEqual({ kind: 'none' });
    });

    it('a job written since the registry last read jobs/ is read by the parked record itself', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addJob(J, job); // no jobChanged: the watcher's event has not come
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      expect(after(1)).toEqual([['holder', Y, custody], ['continued', X, Y, J], ['holder', X, { kind: 'none' }]]);
    });

    it('a held pair is told again at the first read after a start', async () => {
      const terminalPid = live();
      const workerPid = live();
      await fixture.addJob(J, job);
      await fixture.addRegistryRecord(terminalPid, parked);
      await fixture.addRegistryRecord(workerPid, worker);
      const holders = create();
      await holders.start();
      expect(log).toEqual([['holder', Y, { kind: 'background_job', pid: workerPid, jobId: J }], ['continued', X, Y, J]]);
      await holders.refresh();
      expect(log).toHaveLength(2); // once per pair, not per read
    });
  });

  it('reads a job state as engine 2.1.333 writes it, its updatedAt an ISO string', async () => {
    const state = JSON.parse(readFileSync(join(MOVE, 'plain/config/jobs', J, 'state.json'), 'utf8')) as Partial<JobState>;
    expect(typeof state.updatedAt).toBe('string');
    await fixture.addJob(J, state);
    const workerPid = live();
    await fixture.addRegistryRecord(workerPid, { sessionId: Y, kind: 'bg', entrypoint: 'cli' }); // no jobId: the job's state names it
    const holders = create();
    await holders.start();
    expect(holders.holderOf(Y)).toEqual({ kind: 'background_job', pid: workerPid, jobId: J });
  });

  describe('the fresh read (fs.holders)', () => {
    it('answers a custody row, with the parked record’s folder and entrypoint, and none once the bound has passed', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addRegistryRecord(terminalPid, parked);
      expect(await holders.liveNow({ sessionIds: [X], directories: null })).toEqual([{ sessionId: X, holder: custody, cwd: '/scratch/work', entrypoint: 'cli' }]);
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      expect(await holders.liveNow({ sessionIds: [X, Y], directories: null })).toEqual([{ sessionId: Y, holder: custody, cwd: '/scratch/work', entrypoint: 'cli' }]);
      expect(await holders.liveNow({ sessionIds: null, directories: null })).toEqual([{ sessionId: Y, holder: custody, cwd: '/scratch/work', entrypoint: 'cli' }]);
      // board 940 (M2's review): the successor's custody answers a read about the parked session too, before X's file
      // names Y, so no guard about X reads it released while the session moves
      expect(await holders.liveNow({ sessionIds: [X], directories: null })).toEqual([{ sessionId: Y, holder: custody, cwd: '/scratch/work', entrypoint: 'cli' }]);
      clock += PARK_RESOLVE_MS + 1;
      expect(await holders.liveNow({ sessionIds: [X, Y], directories: null })).toEqual([]);
      expect(holders.liveCount(X)).toBe(0); // a parked record is not a live process of its session
    });
  });

  // the panel's scalpel-2#1: the index may still be deciding the move when the worker registers, and a guard about X that
  // read it released would resume X in a second process; the row it reads names no process, so it never stops Y
  describe('the fresh read once the worker holds Y', () => {
    it('answers a read about X with a row that names no process until the bound, and the worker\'s own row only to a read about Y', async () => {
      const { holders, terminalPid } = await parkedAt();
      await fixture.addJob(J, job);
      await holders.jobChanged(J);
      await fixture.addRegistryRecord(terminalPid, parked);
      await holders.refresh();
      clock += 1_900;
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, worker);
      const held = { sessionId: Y, holder: { kind: 'background_job', pid: workerPid, jobId: J }, cwd: '/scratch/work', entrypoint: 'cli' };
      expect(await holders.liveNow({ sessionIds: [X], directories: null })).toEqual([{ sessionId: Y, holder: custody, cwd: '/scratch/work', entrypoint: 'cli' }]);
      expect(await holders.liveNow({ sessionIds: [Y], directories: null })).toEqual([held]);
      expect(await holders.liveNow({ sessionIds: null, directories: null })).toEqual([held]);
      clock += PARK_RESOLVE_MS - 1_900 + 1;
      expect(await holders.liveNow({ sessionIds: [X], directories: null })).toEqual([]);
      expect(await holders.liveNow({ sessionIds: [Y], directories: null })).toEqual([held]);
    });
  });

  describe('/background, which hands off by exiting', () => {
    const SLASH_X = '3edde267-d76b-464e-b492-5133d9608ed3' as SessionId;
    const SLASH_Y = 'b11688d1-cae1-4c11-b869-f15f26b5a760' as SessionId;
    const SLASH_J = 'b11688d1';
    const slashCustody = { kind: 'background_job', pid: null, jobId: SLASH_J };
    const line = (record: object) => JSON.stringify(record);
    const user = (uuid: string) => line({ parentUuid: null, type: 'user', uuid, sessionId: SLASH_X, cwd: '/scratch/work', message: { role: 'user', content: 'hi' } });
    const moved = line({ type: 'continued-in', timestamp: '2026-12-01T18:00:00.000Z', sessionId: SLASH_X, continuedInSessionId: SLASH_Y });
    const cost = line({ type: 'cost-state', sessionId: SLASH_X, costUSD: 0 });

    async function exiting(lines: string[], { job: withJob = true, workerFirst = false } = {}) {
      await fixture.addTranscript('/scratch/work', SLASH_X, lines);
      const terminalPid = live();
      await fixture.addRegistryRecord(terminalPid, { sessionId: SLASH_X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' });
      const holders = create();
      await holders.start();
      if (withJob) {
        await fixture.addJob(SLASH_J, { sessionId: SLASH_Y, state: 'working', template: 'bg' });
        await holders.jobChanged(SLASH_J);
      }
      let workerPid: number | null = null;
      if (workerFirst) {
        workerPid = live();
        await fixture.addRegistryRecord(workerPid, { sessionId: SLASH_Y, kind: 'bg', entrypoint: 'cli', cwd: '/scratch/work', jobId: SLASH_J });
      }
      await fixture.removeRegistryRecord(terminalPid);
      await end(terminalPid);
      await holders.refresh();
      return { holders, workerPid };
    }

    it('the transcript ending with the row and the job naming Y: Y in custody, the continuation, X none; then the worker’s pid', async () => {
      const { holders } = await exiting([user('u1'), moved, cost]);
      expect(after(1)).toEqual([['holder', SLASH_Y, slashCustody], ['continued', SLASH_X, SLASH_Y, SLASH_J], ['holder', SLASH_X, { kind: 'none' }]]);
      expect(await holders.liveNow({ sessionIds: [SLASH_Y], directories: null })).toEqual([{ sessionId: SLASH_Y, holder: slashCustody, cwd: '/scratch/work', entrypoint: 'cli' }]);
      const workerPid = live();
      await fixture.addRegistryRecord(workerPid, { sessionId: SLASH_Y, kind: 'bg', entrypoint: 'cli', cwd: '/scratch/work', jobId: SLASH_J });
      await holders.refresh();
      expect(after(4)).toEqual([['holder', SLASH_Y, { kind: 'background_job', pid: workerPid, jobId: SLASH_J }]]);
    });

    it('the bound passing before the worker registers: Y none', async () => {
      const { holders } = await exiting([user('u1'), moved, cost]);
      clock += PARK_RESOLVE_MS + 1;
      await holders.refresh();
      expect(after(4)).toEqual([['holder', SLASH_Y, { kind: 'none' }]]);
    });

    it('the worker already live: the three events with its pid', async () => {
      const { workerPid } = await exiting([user('u1'), moved, cost], { workerFirst: true });
      expect(after(1)).toEqual([['holder', SLASH_Y, { kind: 'background_job', pid: workerPid, jobId: SLASH_J }], ['continued', SLASH_X, SLASH_Y, SLASH_J], ['holder', SLASH_X, { kind: 'none' }]]);
    });

    it('an ordinary exit: a conversation row after the row, no row at all, or no job naming Y: X none alone', async () => {
      for (const [lines, options] of [
        [[user('u1'), moved, line({ parentUuid: 'u1', type: 'user', uuid: 'u2', sessionId: SLASH_X, message: { role: 'user', content: 'again' } })], {}],
        [[user('u1'), cost], {}],
        [[user('u1'), moved, cost], { job: false }],
      ] as const) {
        log.length = 0;
        const { holders } = await exiting([...lines], options);
        expect(after(1)).toEqual([['holder', SLASH_X, { kind: 'none' }]]);
        holders.stop();
        await fixture.dispose();
        fixture = await StoreFixture.create();
      }
    });
    // The review of M1: the transcript ends with the row, but the job's state cannot be read as it is now. The exit is
    // held as custody on X (§2's "nothing names Y yet"), which every guard's fresh read answers, and decided at a later read.
    async function exitWithJob(breakJob: () => Promise<void>, repairJob: () => Promise<void>) {
      await fixture.addTranscript('/scratch/work', SLASH_X, [user('u1'), moved, cost]);
      const terminalPid = live();
      await fixture.addRegistryRecord(terminalPid, { sessionId: SLASH_X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' });
      await fixture.addJob(SLASH_J, { sessionId: SLASH_Y, state: 'working', template: 'bg' });
      const holders = create();
      await holders.start(); // the job's state is in the table, read whole
      await breakJob();
      await fixture.removeRegistryRecord(terminalPid);
      await end(terminalPid);
      return { holders, terminalPid, repair: repairJob };
    }
    const jobDir = () => join(fixture.paths.jobs, SLASH_J);
    const jobFile = () => join(jobDir(), 'state.json');
    const breaks = {
      'its folder cannot be listed (stat fails)': [() => chmod(jobDir(), 0o000), () => chmod(jobDir(), 0o755)],
      'it stats but cannot be read': [() => chmod(jobFile(), 0o000), () => chmod(jobFile(), 0o644)],
      'it stats but does not parse': [() => writeFile(jobFile(), '{"state":'), () => writeFile(jobFile(), JSON.stringify({ sessionId: SLASH_Y, state: 'working', template: 'bg' }))],
    } as const;

    for (const [how, [breakJob, repairJob]] of Object.entries(breaks)) {
      it(`a job state that ${how} at the exit: X in custody, answered by the fresh read, and the handoff once it reads`, async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
          const { holders, repair } = await exitWithJob(breakJob, repairJob);
          try {
            const otherPid = live();
            await fixture.addRegistryRecord(otherPid, { sessionId: S1, kind: 'interactive', entrypoint: 'cli' });
            await holders.refresh();
            expect(after(1)).toHaveLength(2); // two sessions' changes, in no order between them
            expect(after(1)).toEqual(expect.arrayContaining([['holder', S1, { kind: 'terminal', pid: otherPid }], ['holder', SLASH_X, slashCustody]]));
            // what Take over, delete and archive ask: a custody row for X, no departed pid anywhere
            expect(await holders.liveNow({ sessionIds: [SLASH_X], directories: null })).toEqual([{ sessionId: SLASH_X, holder: slashCustody, cwd: '/scratch/work', entrypoint: 'cli' }]);
            clock += 2_000;
            await holders.refresh();
            expect(after(3)).toEqual([]);
          } finally {
            await repair();
          }
          await holders.refresh();
          expect(after(3)).toEqual([['holder', SLASH_Y, slashCustody], ['continued', SLASH_X, SLASH_Y, SLASH_J], ['holder', SLASH_X, { kind: 'none' }]]);
        } finally {
          errors.mockRestore();
        }
      });
    }

    it('a job state that cannot be read past the bound: X none', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const { holders, repair } = await exitWithJob(...breaks['it stats but cannot be read']);
        try {
          await holders.refresh();
          expect(after(1)).toEqual([['holder', SLASH_X, slashCustody]]);
          clock += PARK_RESOLVE_MS + 1;
          await holders.refresh();
          expect(after(2)).toEqual([['holder', SLASH_X, { kind: 'none' }]]);
          expect(await holders.liveNow({ sessionIds: [SLASH_X], directories: null })).toEqual([]);
        } finally {
          await repair();
        }
      } finally {
        errors.mockRestore();
      }
    });

    it('a job state that reads, while X is in custody, and names another session: X none', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        const { holders } = await exitWithJob(...breaks['it stats but cannot be read']);
        await holders.refresh();
        await chmod(jobFile(), 0o644);
        await writeFile(jobFile(), JSON.stringify({ sessionId: S2, state: 'working', template: 'bg' }));
        await holders.refresh();
        expect(after(1)).toEqual([['holder', SLASH_X, slashCustody], ['holder', SLASH_X, { kind: 'none' }]]);
      } finally {
        errors.mockRestore();
      }
    });

    it('a transcript that cannot be read at the exit: an ordinary exit at once', async () => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        await fixture.addTranscript('/scratch/work', SLASH_X, [user('u1'), moved, cost]);
        const terminalPid = live();
        await fixture.addRegistryRecord(terminalPid, { sessionId: SLASH_X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' });
        await fixture.addJob(SLASH_J, { sessionId: SLASH_Y, state: 'working', template: 'bg' });
        const holders = create();
        await holders.start();
        await chmod(fixture.transcriptPath(SLASH_X), 0o000);
        try {
          await fixture.removeRegistryRecord(terminalPid);
          await end(terminalPid);
          await holders.refresh();
          expect(after(1)).toEqual([['holder', SLASH_X, { kind: 'none' }]]);
        } finally {
          await chmod(fixture.transcriptPath(SLASH_X), 0o644);
        }
      } finally {
        errors.mockRestore();
      }
    });

    it('a job state the registry read once and that is gone at the exit does not make it a handoff', async () => {
      await fixture.addTranscript('/scratch/work', SLASH_X, [user('u1'), moved, cost]);
      const terminalPid = live();
      await fixture.addRegistryRecord(terminalPid, { sessionId: SLASH_X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' });
      await fixture.addJob(SLASH_J, { sessionId: SLASH_Y, state: 'working', template: 'bg' });
      const holders = create();
      await holders.start();
      await rm(join(fixture.paths.jobs, SLASH_J), { recursive: true }); // no jobChanged: the table still holds it
      await fixture.removeRegistryRecord(terminalPid);
      await end(terminalPid);
      await holders.refresh();
      expect(after(1)).toEqual([['holder', SLASH_X, { kind: 'none' }]]);
    });

    it('a transcript that is a link out of the store, or not a regular file, is not read: the exit is an ordinary one', async () => {
      for (const make of ['link', 'fifo'] as const) {
        log.length = 0;
        const project = join(fixture.paths.projects, '-scratch-work');
        await mkdir(project, { recursive: true });
        const transcript = join(project, `${SLASH_X}.jsonl`);
        if (make === 'link') {
          const outside = join(fixture.configHome, 'outside.jsonl');
          await writeFile(outside, [user('u1'), moved, cost].join('\n') + '\n');
          await symlink(outside, transcript);
        } else {
          execFileSync('/usr/bin/mkfifo', [transcript]);
        }
        const terminalPid = live();
        await fixture.addRegistryRecord(terminalPid, { sessionId: SLASH_X, kind: 'interactive', entrypoint: 'cli', cwd: '/scratch/work' });
        await fixture.addJob(SLASH_J, { sessionId: SLASH_Y, state: 'working', template: 'bg' });
        const holders = create();
        await holders.start();
        await fixture.removeRegistryRecord(terminalPid);
        await end(terminalPid);
        await holders.refresh();
        expect(after(1), make).toEqual([['holder', SLASH_X, { kind: 'none' }]]);
        holders.stop();
        await fixture.dispose();
        fixture = await StoreFixture.create();
      }
    });
  });

  // M0's recorded moves, as the registry would read them: each sample's records (for live children standing in for the
  // recorded pids) and job states, read at the sample's moment.
  describe('M0’s recordings', () => {
    interface Sample { t: number; registry: Record<string, LiveSessionRecord>; jobs: Record<string, JobState> }
    async function play(set: string): Promise<Map<number, number>> {
      const run = JSON.parse(readFileSync(join(MOVE, set, 'run.json'), 'utf8')) as { samples: Sample[] };
      await cp(join(MOVE, set, 'config/projects'), fixture.paths.projects, { recursive: true });
      const pids = new Map<number, number>(); // recorded → live
      const holders = create();
      let started = false;
      for (const sample of run.samples) {
        clock = 1_000_000 + sample.t;
        const records = Object.values(sample.registry);
        for (const record of records) if (!pids.has(record.pid)) pids.set(record.pid, live());
        for (const [recorded, pid] of pids) {
          const record = records.find((r) => r.pid === recorded);
          if (record === undefined) await fixture.removeRegistryRecord(pid);
          else {
            await fixture.addRegistryRecord(pid, { ...record, procStart: undefined }); // the recorded start is not the child's
          }
        }
        for (const [short, state] of Object.entries(sample.jobs)) await fixture.addJob(short, state);
        if (!started) {
          await holders.start();
          started = true;
        } else {
          await holders.jobChanged(null);
          await holders.refresh();
        }
      }
      return pids;
    }

    it('the plain ← (M0’s baseline): Y’s holder, the continuation, X none, in that order; then the worker’s pid', async () => {
      const pids = await play('plain');
      const terminalPid = pids.get(49739)!;
      const workerPid = pids.get(51269)!;
      expect(log).toEqual([
        ['holder', X, { kind: 'terminal', pid: terminalPid }],
        ['holder', Y, custody],
        ['continued', X, Y, J],
        ['holder', X, { kind: 'none' }],
        ['holder', Y, { kind: 'background_job', pid: workerPid, jobId: J }],
      ]);
    });

    it('/background (M0’s slash): the record going reads as the park', async () => {
      const SLASH_X = '3edde267-d76b-464e-b492-5133d9608ed3' as SessionId;
      const SLASH_Y = 'b11688d1-cae1-4c11-b869-f15f26b5a760' as SessionId;
      const pids = await play('slash');
      expect(log).toEqual([
        ['holder', SLASH_X, { kind: 'terminal', pid: pids.get(33737)! }],
        ['holder', SLASH_Y, { kind: 'background_job', pid: null, jobId: 'b11688d1' }],
        ['continued', SLASH_X, SLASH_Y, 'b11688d1'],
        ['holder', SLASH_X, { kind: 'none' }],
        ['holder', SLASH_Y, { kind: 'background_job', pid: pids.get(35136)!, jobId: 'b11688d1' }],
      ]);
    });
  });
});
