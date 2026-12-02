// The load probe (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0, Interfaces §A): off it counts and writes
// nothing; switched on by the environment or by the profile's switch file it appends one line per period carrying every
// field of §A; request files make it write a heap snapshot or a CPU profile; the switch file's expiry stops it; a running
// process starts on SIGUSR2; the histograms and the per-second rows hold known sequences.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bucketOf, collectCounts, count, gauge, lineEntry, lineField, observe, observePerSecond, probing, readProbe, sessionTag, startLoadProbe, stopLoadProbe, timed, SWITCH_FILE, SWITCH_MAX_AHEAD_MS } from './load-probe';

let root: string;
let profile: string;
let out: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-load-probe-'));
  profile = join(root, 'profile');
  out = join(root, 'out');
  mkdirSync(profile);
});

afterEach(() => {
  stopLoadProbe();
  vi.useRealTimers();
  rmSync(root, { recursive: true, force: true });
});

const lines = (dir = out): Record<string, unknown>[] =>
  existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.jsonl'))
        .flatMap((name) => readFileSync(join(dir, name), 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>))
    : [];

const env = (extra: Record<string, string> = {}) => ({ MAWS_USER_DATA: profile, MAWS_LOAD_PROBE_MS: '40', ...extra });
const writeSwitch = (body: unknown) => writeFileSync(join(profile, SWITCH_FILE), JSON.stringify(body));

describe('switched off', () => {
  it('counts, times, gauges and observes nothing, and a start with no switch writes nothing', async () => {
    expect(probing()).toBe(false);
    count('a', 1, 10);
    expect(timed('t', () => 7)).toBe(7);
    observe('h', 3);
    observePerSecond('rows', 's1');
    lineEntry('resumes', { ms: 1 });
    expect(readProbe()).toBeNull();
    startLoadProbe('engine-host', { env: { MAWS_USER_DATA: profile, MAWS_LOAD_PROBE_MS: '20' } });
    expect(probing()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readdirSync(root).sort()).toEqual(['profile']);
    expect(readdirSync(profile)).toEqual([]);
  });

  it('a gauge or a line field registered while off is read once something counts', () => {
    gauge('g', () => 4);
    lineField('f', () => ({ x: 1 }));
    const stop = collectCounts();
    expect(readProbe()).toMatchObject({ gauges: { g: 4 }, fields: { f: { x: 1 } } });
    stop();
  });
});

describe('collectCounts', () => {
  it('answers what was counted from its call, with bytes null where none were given', () => {
    const stop = collectCounts();
    count('socket.out.x', 1, 100);
    count('socket.out.x', 2, 50);
    count('ipc.listener.y');
    count('time.z', 1.5);
    expect(stop()).toEqual({ 'socket.out.x': { n: 3, bytes: 150 }, 'ipc.listener.y': { n: 1, bytes: null }, 'time.z': { n: 1.5, bytes: null } });
    expect(probing()).toBe(false);
  });

  it('a nested collect answers only its own span, and the outer keeps counting', () => {
    const outer = collectCounts();
    count('a');
    const inner = collectCounts();
    count('a');
    count('b');
    expect(inner()).toEqual({ a: { n: 1, bytes: null }, b: { n: 1, bytes: null } });
    count('a');
    expect(outer()).toEqual({ a: { n: 3, bytes: null }, b: { n: 1, bytes: null } });
  });

  it('times synchronous work once even when its timer nests in itself', () => {
    const stop = collectCounts();
    const spin = (ms: number) => {
      const until = performance.now() + ms;
      while (performance.now() < until);
    };
    timed('work', () => timed('work', () => spin(5)));
    const counted = stop()['time.work']!;
    expect(counted.n).toBeGreaterThanOrEqual(5);
    expect(counted.n).toBeLessThan(500);
  });
});

describe('histograms', () => {
  it('buckets double: 1, 2, 3-4, 5-8, 9-16, 17-32, 33-64, 65-128, 129 and over', () => {
    expect([1, 2, 3, 4, 5, 8, 9, 16, 17, 32, 33, 64, 65, 128, 129, 5000].map(bucketOf)).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8]);
  });

  it('holds a known sequence of seconds: rows per active second across sessions, with no session in it', () => {
    const stop = collectCounts();
    const at = (second: number) => second * 1_000 + 500;
    // session a: 1 row in second 10, 3 in second 11, none in 12, 20 in second 13; session b: 2 rows in second 11
    observePerSecond('rows.active', 'a', at(10));
    for (let i = 0; i < 3; i += 1) observePerSecond('rows.active', 'a', at(11));
    observePerSecond('rows.active', 'b', at(11));
    observePerSecond('rows.active', 'b', at(11));
    for (let i = 0; i < 20; i += 1) observePerSecond('rows.active', 'a', at(13));
    // second 13 is still open at 13.9 s, and over at 14 s
    expect(readProbe(at(13))!.hist['rows.active']).toEqual([1, 1, 1, 0, 0, 0, 0, 0, 0]);
    expect(readProbe(at(14))!.hist['rows.active']).toEqual([1, 1, 1, 0, 0, 1, 0, 0, 0]);
    expect(JSON.stringify(readProbe(at(15)))).not.toMatch(/"a"|"b"/);
    stop();
  });
});

describe('session tags', () => {
  it('are the id in a test launch and the number in order of appearance under the switch file', async () => {
    const stop = collectCounts();
    expect(sessionTag('s-x')).toBe('s-x');
    stop();
    writeSwitch({ dir: out, until: Date.now() + 60_000 });
    startLoadProbe('engine-host', { env: env() });
    expect([sessionTag('s-x'), sessionTag('s-y'), sessionTag('s-x')]).toEqual(['1', '2', '1']);
  });
});

describe('a started probe', () => {
  it('appends to <dir>/<role>-<pid>.jsonl a line carrying every field of Interfaces §A', async () => {
    gauge('sessions.live', () => 2);
    lineField('engines', () => [{ rssKiB: 1, childrenKiB: 2 }]);
    startLoadProbe('engine-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    count('frames.in.stream_event#s1', 1, 120);
    observe('rows.active', 3);
    lineEntry('resumes', { ms: 900, sizeMiB: 4 });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(2), { timeout: 3_000 });
    expect(readdirSync(out)).toContain(`engine-host-${process.pid}.jsonl`);
    const [first, second] = lines();
    expect(first).toMatchObject({
      role: 'engine-host',
      pid: process.pid,
      mem: { rss: expect.any(Number), heapTotal: expect.any(Number), heapUsed: expect.any(Number), external: expect.any(Number), arrayBuffers: expect.any(Number) },
      loop: { p50: expect.any(Number), p99: expect.any(Number), max: expect.any(Number) },
      cpu: { user: expect.any(Number), system: expect.any(Number) },
      counters: { 'frames.in.stream_event#s1': { n: 1, bytes: 120 } },
      gauges: { 'sessions.live': 2, timers: expect.any(Number) },
      hist: { 'rows.active': [0, 0, 1, 0, 0, 0, 0, 0, 0] },
      engines: [{ rssKiB: 1, childrenKiB: 2 }],
      resumes: [{ ms: 900, sizeMiB: 4 }],
    });
    expect(typeof first!.at).toBe('number');
    expect(second!.resumes).toBeUndefined(); // the period's entries are taken by the line that carries them; none, no field
    expect((second!.counters as Record<string, { n: number }>)['frames.in.stream_event#s1']!.n).toBe(1); // counters are cumulative
  });

  it('a snapshot request produces a .heapsnapshot and is removed; a profile request a .cpuprofile', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), profileMs: 100 });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
    writeFileSync(join(out, 'snapshot-request-pty-host'), '');
    writeFileSync(join(out, 'profile-request-pty-host'), '');
    writeFileSync(join(out, 'snapshot-request-mawsd'), ''); // another role's: left for it
    await vi.waitFor(() => {
      const names = readdirSync(out);
      expect(names).toContain(`pty-host-${process.pid}-1.heapsnapshot`);
      expect(names.some((name) => name.startsWith(`pty-host-${process.pid}-`) && name.endsWith('.cpuprofile'))).toBe(true);
    }, { timeout: 20_000, interval: 50 });
    const names = readdirSync(out);
    expect(names).not.toContain('snapshot-request-pty-host');
    expect(names).not.toContain('profile-request-pty-host');
    expect(names).toContain('snapshot-request-mawsd');
    const profileFile = names.find((name) => name.endsWith('.cpuprofile'))!;
    expect(JSON.parse(readFileSync(join(out, profileFile), 'utf8'))).toMatchObject({ nodes: expect.any(Array), startTime: expect.any(Number) });
  });
});

describe('mawsd\'s machine reading', () => {
  it.runIf(process.platform === 'darwin')('adds the memory pressure and the footprint of each process with a line file, by role', async () => {
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }), machineMs: 0 });
    await vi.waitFor(() => expect(lines().some((line) => line.machine !== undefined)).toBe(true), { timeout: 10_000 });
    const { machine } = lines().find((line) => line.machine !== undefined)!;
    expect(machine).toEqual({ pressure: expect.any(Number), processes: [{ role: 'mawsd', pid: process.pid, footprintKiB: expect.any(Number) }] });
  });
});

describe('the switch file', () => {
  it('starts the probe from the profile\'s load-probe.json', async () => {
    writeSwitch({ dir: out, until: Date.now() + 60_000 });
    startLoadProbe('mawsd', { env: env() });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
    expect(lines()[0]).toMatchObject({ role: 'mawsd' });
  });

  it('past its expiry, or further ahead than 26 hours, or without an absolute dir, starts nothing', async () => {
    for (const body of [{ dir: out, until: Date.now() - 1 }, { dir: out, until: Date.now() + SWITCH_MAX_AHEAD_MS + 60_000 }, { dir: 'relative', until: Date.now() + 60_000 }, { until: Date.now() + 60_000 }, 'nonsense']) {
      writeSwitch(body);
      startLoadProbe('engine-host', { env: env() });
      expect(probing()).toBe(false);
      stopLoadProbe();
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(existsSync(out)).toBe(false);
  });

  it('one that expires mid-run stops the probe, which writes nothing more', async () => {
    writeSwitch({ dir: out, until: Date.now() + 300 });
    startLoadProbe('engine-host', { env: env() });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
    await vi.waitFor(() => expect(probing()).toBe(false), { timeout: 3_000 });
    const written = lines().length;
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(lines().length).toBe(written);
    expect(lines().every((line) => (line.at as number) <= JSON.parse(readFileSync(join(profile, SWITCH_FILE), 'utf8')).until)).toBe(true);
  });

  it('a running process starts its probe on SIGUSR2, and stops when the file is gone at the next', async () => {
    startLoadProbe('engine-host', { env: env() });
    expect(probing()).toBe(false);
    writeSwitch({ dir: out, until: Date.now() + 60_000 });
    process.emit('SIGUSR2', 'SIGUSR2');
    expect(probing()).toBe(true);
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
    process.emit('SIGUSR2', 'SIGUSR2'); // idempotent: the same file read again changes nothing
    expect(probing()).toBe(true);
    rmSync(join(profile, SWITCH_FILE));
    process.emit('SIGUSR2', 'SIGUSR2');
    expect(probing()).toBe(false);
  });

  it('the signal leaves a probe the environment switched on as it is, and adds a listener beside any other', () => {
    const other = vi.fn();
    process.on('SIGUSR2', other);
    try {
      startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
      process.emit('SIGUSR2', 'SIGUSR2');
      expect(probing()).toBe(true);
      expect(other).toHaveBeenCalledTimes(1);
    } finally {
      process.off('SIGUSR2', other);
    }
  });
});
