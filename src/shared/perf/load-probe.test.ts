// The load probe (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0, Interfaces §A): off it counts and writes
// nothing; switched on by the environment or by the profile's switch file it appends one line per period carrying every
// field of §A; request files make it write a heap snapshot, a CPU profile or a memory reading; the switch file's expiry
// stops it; a running process starts on SIGUSR2; the histograms and the per-second rows hold known sequences.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { PassThrough, type Readable } from 'node:stream';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getHeapCodeStatistics, getHeapSpaceStatistics, getHeapStatistics } from 'node:v8';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { machineProcesses, machineReading, parseStarts } from './footprint';
import { aclListed, appProcesses, bucketOf, extensionPids, collectCounts, count, gauge, lineEntry, lineField, observe, observePerSecond, onProbeRequest, probing, readProbe, sessionTag, startLoadProbe, stopLoadProbe, timed, PROBE_REQUEST_MAX_BYTES, SWITCH_FILE, SWITCH_MAX_AHEAD_MS } from './load-probe';

// every subprocess the probe starts, seen through a pass-through spy (the machine reading's reader, and nothing else)
const children = vi.hoisted(() => ({ execFile: [] as string[] }));
vi.mock('node:child_process', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:child_process')>();
  return { ...real, execFile: ((file: string, ...rest: unknown[]) => (children.execFile.push(file), (real.execFile as (...a: unknown[]) => unknown)(file, ...rest))) as typeof real.execFile };
});

// the heap snapshot's stream: the real one, unless a test hands the probe one it feeds itself
const heap = vi.hoisted(() => ({ next: null as (() => Readable) | null }));
vi.mock('node:v8', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:v8')>();
  return {
    ...real,
    getHeapSnapshot: () => {
      const make = heap.next;
      heap.next = null;
      return make === null ? real.getHeapSnapshot() : make();
    },
  };
});

// a hook run as the probe opens a file, before the open (a test's way into the moment between reading the switch file
// and arming the probe)
const opening = vi.hoisted(() => ({ hook: null as ((path: string) => void) | null }));
vi.mock('node:fs', async (importOriginal) => {
  const real = await importOriginal<typeof import('node:fs')>();
  const openSync = ((path: string, ...rest: unknown[]) => (opening.hook?.(String(path)), (real.openSync as (...a: unknown[]) => number)(path, ...rest))) as typeof real.openSync;
  return { ...real, default: { ...real, openSync }, openSync };
});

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
  children.execFile.length = 0;
  heap.next = null;
  opening.hook = null;
});

const mode = (path: string) => statSync(path).mode & 0o777;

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

  // Acceptance 14: an idle process whose probe is off loads none of these builtins; arming asks for node:perf_hooks, only
  // a requested CPU profile for node:inspector, and only a requested memory reading for node:vm (its collection's gc;
  // the first memory reading in this file, so the gc is made here)
  it('asks for node:perf_hooks only once it arms, node:inspector only for a CPU profile, node:vm only for a memory reading', async () => {
    const asked = vi.spyOn(process, 'getBuiltinModule');
    const builtins = () => asked.mock.calls.map(([id]) => id).filter((id) => id === 'node:perf_hooks' || id === 'node:inspector' || id === 'node:vm');
    try {
      startLoadProbe('pty-host', { env: env(), profileMs: 100, memoryLateMs: 50 });
      process.emit('SIGUSR2', 'SIGUSR2'); // a signal with no switch file changes nothing
      expect(builtins()).toEqual([]);
      startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), profileMs: 100, memoryLateMs: 50 });
      expect(probing()).toBe(true);
      expect(builtins()).toEqual(['node:perf_hooks']);
      writeFileSync(join(out, 'profile-request-pty-host'), '');
      await vi.waitFor(() => expect(readdirSync(out).some((name) => name.endsWith('.cpuprofile'))).toBe(true), { timeout: 10_000, interval: 50 });
      expect(builtins()).toEqual(['node:perf_hooks', 'node:inspector']);
      writeFileSync(join(out, 'memory-request-pty-host'), '');
      await vi.waitFor(() => expect(readdirSync(out).some((name) => name.endsWith('.memory.json'))).toBe(true), { timeout: 10_000, interval: 20 });
      // a process started with --expose-gc has a gc of its own to use, and asks for nothing
      expect(builtins()).toEqual(['node:perf_hooks', 'node:inspector', ...(typeof (globalThis as { gc?: unknown }).gc === 'function' ? [] : ['node:vm'])]);
    } finally {
      asked.mockRestore();
    }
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
    // each clock reading 5 ms after the last: timed once, the span is the outer run's 5 ms; timed twice, it would be 20
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => (clock += 5));
    try {
      const stop = collectCounts();
      expect(timed('work', () => timed('work', () => 'done'))).toBe('done');
      expect(stop()).toEqual({ 'time.work': { n: 5, bytes: null } });
    } finally {
      vi.restoreAllMocks();
    }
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

  it('names each arming of the probe on its lines, so a reader splits cumulative counts at a restart in the same process (board 951 panel)', async () => {
    startLoadProbe('engine-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
    stopLoadProbe();
    const first = lines().length;
    startLoadProbe('engine-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThan(first), { timeout: 3_000 });
    const runs = lines().map((line) => line.run);
    const procs = lines().map((line) => line.proc);
    // the process's start beside the arming: unique across process lifetimes, so a replacement that reuses the pid splits too
    expect(new Set(procs)).toEqual(new Set([Math.round(performance.timeOrigin)]));
    expect(runs.every((run) => typeof run === 'string' && run.startsWith(`${procs[0]}:`))).toBe(true);
    expect(new Set(runs.slice(0, first)).size).toBe(1);
    expect(runs.at(-1)).not.toBe(runs[0]);
  });

  it("a request a process's code registered is served at a period with its text, claimed, and only its role's", async () => {
    const served: string[] = [];
    const undo = onProbeRequest('test-seam', (text) => served.push(text));
    try {
      startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
      await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
      writeFileSync(join(out, 'test-seam-request-pty-host'), '  app-one \n');
      writeFileSync(join(out, 'test-seam-request-mawsd'), 'app-two'); // another role's: left for it
      writeFileSync(join(out, 'other-seam-request-pty-host'), 'app-three'); // a name nobody registered: left alone
      await vi.waitFor(() => expect(served).toEqual(['app-one']), { timeout: 3_000, interval: 20 });
      writeFileSync(join(out, 'test-seam-request-pty-host'), 'x'.repeat(PROBE_REQUEST_MAX_BYTES + 1)); // too long: served empty
      await vi.waitFor(() => expect(served).toEqual(['app-one', '']), { timeout: 3_000, interval: 20 });
      const names = readdirSync(out);
      expect(names).not.toContain('test-seam-request-pty-host');
      expect(names).toContain('test-seam-request-mawsd');
      expect(names).toContain('other-seam-request-pty-host');
      undo();
      writeFileSync(join(out, 'test-seam-request-pty-host'), 'app-four');
      const before = lines().length;
      await vi.waitFor(() => expect(lines().length).toBeGreaterThan(before + 1), { timeout: 3_000 });
      expect(served).toEqual(['app-one', '']); // undone: served no more
      expect(readdirSync(out)).toContain('test-seam-request-pty-host');
    } finally {
      undo();
    }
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
    expect(names.filter((name) => name.endsWith('.partial'))).toEqual([]); // staged, then published whole
    expect(JSON.parse(readFileSync(join(out, `pty-host-${process.pid}-1.heapsnapshot`), 'utf8'))).toHaveProperty('snapshot');
    const profileFile = names.find((name) => name.endsWith('.cpuprofile'))!;
    expect(JSON.parse(readFileSync(join(out, profileFile), 'utf8'))).toMatchObject({ nodes: expect.any(Array), startTime: expect.any(Number) });
    // the owner's alone: the directory 0700, every file the probe wrote 0600
    expect(mode(out)).toBe(0o700);
    for (const name of [`pty-host-${process.pid}.jsonl`, `pty-host-${process.pid}-1.heapsnapshot`, profileFile]) expect(mode(join(out, name)), name).toBe(0o600);
  });

  it('takes an existing directory only if it is already this user\'s 0700 directory, and refuses anything else untouched', () => {
    mkdirSync(out, { mode: 0o700 });
    chmodSync(out, 0o700);
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    expect(probing()).toBe(true);
    stopLoadProbe();
    const open = join(root, 'open');
    mkdirSync(open, { mode: 0o755 });
    chmodSync(open, 0o755);
    const link = join(root, 'link');
    symlinkSync(out, link); // to a private directory, but a symlink
    const file = join(root, 'not-a-directory');
    writeFileSync(file, '');
    for (const dir of [open, link, file]) {
      startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: dir }) });
      expect(probing(), dir).toBe(false);
      stopLoadProbe();
    }
    expect(mode(open)).toBe(0o755); // refused, not changed
    expect(readdirSync(open)).toEqual([]);
  });

  // board 951 panel: a macOS ACL can let another account read what a 0700 directory holds
  it('reads an ACL from `ls -lde`: a + after the mode, or an entry line', () => {
    expect(aclListed('drwx------  2 me  staff  64 Dec  2 06:00 /x\n')).toBe(false);
    expect(aclListed('drwx------+ 2 me  staff  64 Dec  2 06:00 /x\n 0: user:other allow list,search,file_inherit\n')).toBe(true);
    expect(aclListed('drwx------  2 me  staff  64 Dec  2 06:00 /x\n 0: group:everyone deny delete\n')).toBe(true);
  });

  it.runIf(process.platform === 'darwin')('refuses a directory, made or taken, that carries an ACL entry (macOS)', () => {
    mkdirSync(out, { mode: 0o700 });
    chmodSync(out, 0o700);
    execFileSync('/bin/chmod', ['+a', 'everyone allow list,search,read,file_inherit,directory_inherit', out]);
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    expect(probing()).toBe(false); // taken: refused as it is
    expect(readdirSync(out)).toEqual([]);
    const made = join(out, 'made'); // made under it: the entry inherited
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: made }) });
    expect(probing()).toBe(false);
  });

  it('follows no symlink where it writes: not at its line file, nor at an artifact\'s path', async () => {
    mkdirSync(out, { mode: 0o700 });
    chmodSync(out, 0o700);
    const target = join(root, 'target');
    writeFileSync(target, 'kept');
    symlinkSync(target, join(out, `mawsd-${process.pid}.jsonl`));
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    expect(probing()).toBe(false); // its line file is a symlink: refused
    stopLoadProbe();
    rmSync(join(out, `mawsd-${process.pid}.jsonl`));
    symlinkSync(target, join(out, `pty-host-${process.pid}-1.heapsnapshot`));
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    writeFileSync(join(out, 'snapshot-request-pty-host'), '');
    await vi.waitFor(() => expect(existsSync(join(out, 'snapshot-request-pty-host'))).toBe(false), { timeout: 3_000, interval: 10 }); // served
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(readFileSync(target, 'utf8')).toBe('kept');
    expect(readdirSync(out).filter((name) => name.endsWith('.partial'))).toEqual([]);
  });

  it('publishes a snapshot only once it is whole, and never over a file already at its name', async () => {
    mkdirSync(out, { mode: 0o700 });
    chmodSync(out, 0o700);
    const final = join(out, `pty-host-${process.pid}-1.heapsnapshot`);
    let feed!: PassThrough;
    heap.next = () => (feed = new PassThrough());
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    writeFileSync(join(out, 'snapshot-request-pty-host'), '');
    await vi.waitFor(() => expect(feed).toBeDefined(), { timeout: 3_000, interval: 10 });
    feed.write('{"snapshot":');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(existsSync(final)).toBe(false); // under way: only the staging file
    expect(readdirSync(out)).toContain(`pty-host-${process.pid}-1.heapsnapshot.partial`);
    writeFileSync(final, 'kept'); // something takes the name meanwhile
    feed.end('{}}');
    await vi.waitFor(() => expect(readdirSync(out).filter((name) => name.endsWith('.partial'))).toEqual([]), { timeout: 3_000, interval: 10 });
    expect(readFileSync(final, 'utf8')).toBe('kept');
  });

  it('a snapshot the probe stops under, mid-write, leaves no snapshot and no staging file', async () => {
    let feed!: PassThrough;
    heap.next = () => (feed = new PassThrough());
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    writeFileSync(join(out, 'snapshot-request-pty-host'), '');
    await vi.waitFor(() => expect(feed).toBeDefined(), { timeout: 3_000, interval: 10 });
    feed.write('{"snapshot":');
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(readdirSync(out)).toContain(`pty-host-${process.pid}-1.heapsnapshot.partial`);
    stopLoadProbe();
    if (!feed.destroyed) feed.end('{}}');
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(readdirSync(out).filter((name) => name.includes('.heapsnapshot'))).toEqual([]);
  });

  it('a CPU profile under way when the probe stops is ended, and never written', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), profileMs: 400 });
    writeFileSync(join(out, 'profile-request-pty-host'), '');
    await vi.waitFor(() => expect(existsSync(join(out, 'profile-request-pty-host'))).toBe(false), { timeout: 3_000, interval: 10 }); // claimed: the capture started
    stopLoadProbe();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(readdirSync(out).filter((name) => name.includes('.cpuprofile'))).toEqual([]);
  });

  it('a CPU profile that would end past the switch file\'s expiry is never written', async () => {
    writeSwitch({ dir: out, until: Date.now() + 400 });
    startLoadProbe('pty-host', { env: env(), profileMs: 600 });
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000, interval: 10 });
    writeFileSync(join(out, 'profile-request-pty-host'), '');
    await vi.waitFor(() => expect(probing()).toBe(false), { timeout: 3_000 });
    await new Promise((resolve) => setTimeout(resolve, 800));
    expect(readdirSync(out).filter((name) => name.includes('.cpuprofile'))).toEqual([]);
  });
});

// MAWS #1048: what V8's own statistics count beside the process's footprint, and what its last-resort collection gives back
describe('a memory reading', () => {
  type Reading = { at: number; memoryUsage: Record<string, number>; heap: Record<string, number>; spaces: { space_name: string }[]; code: Record<string, number> };
  type Memory = { role: string; pid: number; proc: number; run: string; request: string | null; versions: Record<string, unknown>; before: Reading; collect: { ms: number } | { failed: string }; after: Reading; late: Reading };
  const memoryFiles = () => readdirSync(out).filter((name) => name.endsWith('.memory.json')).sort();
  const memoryOf = (name: string) => JSON.parse(readFileSync(join(out, name), 'utf8')) as Memory;

  it('is published as <role>-<pid>-<n>.memory.json: a reading, the last-resort collection timed, a reading right after it and one later, V8\'s statistics whole', async () => {
    // garbage the collection has to take: held until the probe's period builds its line, then dropped, so it is in the
    // heap at the first reading and gone at the second
    let garbage: unknown[] | null = Array.from({ length: 64 }, () => Array.from({ length: 4_096 }, (_, i) => ({ i, s: `x${i}` })));
    lineField('test.garbage', () => void (garbage = null));
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 300 });
    writeFileSync(join(out, 'memory-request-pty-host'), '');
    writeFileSync(join(out, 'memory-request-mawsd'), ''); // another role's: left for it
    const name = `pty-host-${process.pid}-1.memory.json`;
    await vi.waitFor(() => expect(readdirSync(out)).toContain(name), { timeout: 5_000, interval: 20 });
    const body = memoryOf(name);
    const reading = { at: expect.any(Number), memoryUsage: { rss: expect.any(Number), heapTotal: expect.any(Number), heapUsed: expect.any(Number), external: expect.any(Number), arrayBuffers: expect.any(Number) } };
    expect(body).toMatchObject({ role: 'pty-host', pid: process.pid, proc: Math.round(performance.timeOrigin), run: expect.stringMatching(/^\d+:\d+$/), versions: { node: process.versions.node, v8: process.versions.v8 }, before: reading, collect: { ms: expect.any(Number) }, after: reading, late: reading });
    for (const r of [body.before, body.after, body.late]) {
      expect(Object.keys(r.heap).sort()).toEqual(Object.keys(getHeapStatistics()).sort());
      expect(Object.keys(r.code).sort()).toEqual(Object.keys(getHeapCodeStatistics()).sort());
      expect(r.spaces.map((s) => s.space_name)).toEqual(getHeapSpaceStatistics().map((s) => s.space_name));
    }
    expect(garbage).toBeNull();
    expect(body.before.heap.used_heap_size! - body.after.heap.used_heap_size!).toBeGreaterThan(8 * 1_048_576); // collected between the two
    expect(body.before.at).toBeLessThanOrEqual(body.after.at);
    expect(body.late.at - body.after.at).toBeGreaterThanOrEqual(300);
    const names = readdirSync(out);
    expect(names).not.toContain('memory-request-pty-host');
    expect(names).toContain('memory-request-mawsd');
    expect(names.filter((n) => n.endsWith('.partial'))).toEqual([]); // staged, then published whole
    expect(mode(join(out, name))).toBe(0o600);
  });

  it('says why its collection failed, and keeps its readings', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 50, memoryCollect: () => { throw new Error('no gc here'); } });
    writeFileSync(join(out, 'memory-request-pty-host'), '');
    await vi.waitFor(() => expect(memoryFiles()).toHaveLength(1), { timeout: 5_000, interval: 20 });
    const body = memoryOf(memoryFiles()[0]!);
    expect(body.collect).toEqual({ failed: 'no gc here' });
    for (const r of [body.before, body.after, body.late]) expect(r.heap.total_physical_size).toEqual(expect.any(Number));
  });

  it('holds a snapshot request, and another memory request, while one is under way: no other forced collection lands inside it', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 600 });
    writeFileSync(join(out, 'memory-request-pty-host'), '');
    await vi.waitFor(() => expect(existsSync(join(out, 'memory-request-pty-host'))).toBe(false), { timeout: 3_000, interval: 10 }); // claimed
    writeFileSync(join(out, 'snapshot-request-pty-host'), '');
    writeFileSync(join(out, 'memory-request-pty-host'), '');
    await new Promise((resolve) => setTimeout(resolve, 200)); // periods of 40 ms pass with the first under way
    expect(readdirSync(out)).toEqual(expect.arrayContaining(['snapshot-request-pty-host', 'memory-request-pty-host']));
    expect(memoryFiles()).toEqual([]);
    await vi.waitFor(() => {
      expect(memoryFiles()).toEqual([`pty-host-${process.pid}-1.memory.json`, `pty-host-${process.pid}-2.memory.json`]);
      expect(readdirSync(out)).toContain(`pty-host-${process.pid}-3.heapsnapshot`); // served once the second was written
    }, { timeout: 20_000, interval: 50 });
  });

  it('one the probe stops under, before its last reading, is never written', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 400 });
    writeFileSync(join(out, 'memory-request-pty-host'), '');
    await vi.waitFor(() => expect(existsSync(join(out, 'memory-request-pty-host'))).toBe(false), { timeout: 3_000, interval: 10 }); // claimed: under way
    stopLoadProbe();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(readdirSync(out).filter((name) => name.includes('.memory.json'))).toEqual([]);
  });

  // review of MAWS #1048's diagnostic: an asker tells its reply from an older request's by the id its request carries,
  // and a probe armed again, its count back at one, still publishes beside its earlier readings
  it('carries the id its request held, in its name and its body; a probe armed again still publishes', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 50 });
    writeFileSync(join(out, 'memory-request-pty-host'), 'r-a_1\n');
    const first = `pty-host-${process.pid}-1.r-a_1.memory.json`;
    await vi.waitFor(() => expect(memoryFiles()).toEqual([first]), { timeout: 5_000, interval: 20 });
    expect(memoryOf(first)).toMatchObject({ request: 'r-a_1', pid: process.pid });
    stopLoadProbe();
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 50 });
    writeFileSync(join(out, 'memory-request-pty-host'), 'r-b');
    await vi.waitFor(() => expect(memoryFiles()).toEqual([first, `pty-host-${process.pid}-1.r-b.memory.json`]), { timeout: 5_000, interval: 20 });
    expect(memoryOf(`pty-host-${process.pid}-1.r-b.memory.json`).request).toBe('r-b');
  });

  it('serves a request with no usable id unnamed: none, a path, or one too long', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 20 });
    for (const [n, body] of ['', '../x', 'a'.repeat(65)].entries()) {
      writeFileSync(join(out, 'memory-request-pty-host'), body);
      const name = `pty-host-${process.pid}-${n + 1}.memory.json`;
      await vi.waitFor(() => expect(memoryFiles()).toContain(name), { timeout: 5_000, interval: 20 });
      expect(memoryOf(name).request).toBeNull();
    }
  });
});

describe("main's app field", () => {
  it('carries each app process\'s type and pid beside its working set and CPU', () => {
    expect(appProcesses([{ type: 'Browser', pid: 10, memory: { workingSetSize: 2048 }, cpu: { percentCPUUsage: 1.5, cumulativeCPUUsage: 3 } }, { type: 'Tab', pid: 11, memory: { workingSetSize: 4096 }, cpu: { percentCPUUsage: 0 } }])).toEqual([
      { type: 'Browser', pid: 10, workingSetKiB: 2048, cpu: { percent: 1.5, seconds: 3 } },
      { type: 'Tab', pid: 11, workingSetKiB: 4096, cpu: { percent: 0, seconds: null } },
    ]);
  });

  it('marks a process that hosts an extension, and keeps nothing of its URL', () => {
    const contents = (type: string, url: string, pid: number | (() => number)) => ({ getType: () => type, getURL: () => url, getOSProcessId: typeof pid === 'number' ? () => pid : pid });
    const pids = extensionPids([
      contents('backgroundPage', 'chrome-extension://abcdefghijklmnop/background.html', 21),
      contents('webview', 'chrome-extension://abcdefghijklmnop/popup.html', 22),
      contents('window', 'app://maws/index.html', 10),
      contents('webview', 'https://example.test/', 11),
      contents('backgroundPage', 'chrome-extension://gone/', () => {
        throw new Error('destroyed');
      }),
    ]);
    expect([...pids].sort()).toEqual([21, 22]);
    const lines = appProcesses([{ type: 'Tab', pid: 11, memory: { workingSetSize: 1 }, cpu: { percentCPUUsage: 0 } }, { type: 'Tab', pid: 21, memory: { workingSetSize: 2 }, cpu: { percentCPUUsage: 0 } }], pids);
    expect(lines).toEqual([
      { type: 'Tab', pid: 11, workingSetKiB: 1, cpu: { percent: 0, seconds: null } },
      { type: 'Tab', pid: 21, workingSetKiB: 2, cpu: { percent: 0, seconds: null }, ext: true },
    ]);
    expect(JSON.stringify(lines)).not.toMatch(/chrome-extension|abcdefghijklmnop/);
  });
});

describe('mawsd\'s machine reading', () => {
  const line = (body: Record<string, unknown>, at = 1) => `${JSON.stringify({ at, ...body })}\n`;

  it('lists every MAWS process by role: the line files\' live pids, main\'s and the render host\'s Electron processes and the engine host\'s session hosts', () => {
    mkdirSync(out);
    writeFileSync(join(out, 'main-10.jsonl'), line({ app: [] }) + line({ app: [{ type: 'Browser', pid: 10 }, { type: 'Tab', pid: 11 }, { type: 'GPU', pid: 12 }, { type: 'Tab', pid: 99 }] }));
    writeFileSync(join(out, 'render-host-50.jsonl'), line({ app: [{ type: 'Browser', pid: 50 }, { type: 'Tab', pid: 51 }, { type: 'Utility', pid: 52 }] }));
    writeFileSync(join(out, 'engine-host-20.jsonl'), line({ engines: [{ rssKiB: 1, childrenKiB: 2, hostPid: 21 }, { rssKiB: 1, childrenKiB: null, hostPid: null }] }));
    writeFileSync(join(out, 'mawsd-30.jsonl'), '');
    writeFileSync(join(out, 'pty-host-40.jsonl'), ''); // exited: not listed
    writeFileSync(join(out, 'snapshot-request-mawsd'), '');
    const live = new Map([10, 11, 12, 20, 21, 30, 50, 51, 52].map((pid) => [pid, 0])); // each started before any line
    expect(machineProcesses(out, live).sort((a, b) => a.pid - b.pid)).toEqual([
      { role: 'main', pid: 10 },
      { role: 'app.Tab', pid: 11 },
      { role: 'app.GPU', pid: 12 },
      { role: 'engine-host', pid: 20 },
      { role: 'session-host', pid: 21 },
      { role: 'mawsd', pid: 30 },
      { role: 'render-host', pid: 50 },
      { role: 'render-host.Tab', pid: 51 },
      { role: 'render-host.Utility', pid: 52 },
    ]);
  });

  it('lists a pid only while the process under it started before the line that names it: a recycled one is left out, and so is whatever its old file names (board 951 panel)', () => {
    mkdirSync(out);
    const T = Date.UTC(2026, 11, 2, 9, 0, 0);
    writeFileSync(join(out, 'main-10.jsonl'), line({ app: [{ type: 'Tab', pid: 11 }, { type: 'Tab', pid: 12 }] }, T));
    writeFileSync(join(out, 'engine-host-20.jsonl'), line({ engines: [{ rssKiB: 1, childrenKiB: 1, hostPid: 21 }] }, T));
    writeFileSync(join(out, 'mawsd-30.jsonl'), line({}, T));
    const starts = new Map([[10, T - 60_000], [11, T - 30_000], [12, T + 5_000], [20, T + 120_000], [21, T - 60_000], [30, T - 60_000]]);
    expect(machineProcesses(out, starts).sort((a, b) => a.pid - b.pid)).toEqual([
      { role: 'main', pid: 10 },
      { role: 'app.Tab', pid: 11 }, // 12 started after main named it: another process under that pid now
      { role: 'mawsd', pid: 30 }, // the engine host's pid is another process's now, so neither it nor its session host is listed
    ]);
    expect(parseStarts('   10 Wed Dec  2 08:59:00 2026\n  311 Wed Dec  2 09:00:05 2026\nnonsense\n')).toEqual(new Map([[10, T - 60_000], [311, T + 5_000]]));
  });

  it('keeps every process in the reading, null where its pid was not read, and only the footprints unavailable when none was', () => {
    const processes = [{ role: 'mawsd', pid: 30 }, { role: 'session-host', pid: 21 }];
    const section = (pid: number, bytes: number) => `x [${pid}]: 64-bit    Footprint: ${bytes} B (16384 bytes per page)\n\nAuxiliary data:\n    phys_footprint: ${bytes} B\n    phys_footprint_peak: ${bytes} B\n`;
    expect(machineReading(processes, section(30, 2_048_000), '1\n')).toEqual({ pressure: 1, processes: [{ role: 'mawsd', pid: 30, footprintKiB: 2_000 }, { role: 'session-host', pid: 21, footprintKiB: null }] });
    expect(machineReading(processes, '', '1\n')).toEqual({ pressure: 1, processes: { unavailable: 'footprint read none of the processes' } }); // the pressure kept
    expect(machineReading(processes, '', '')).toEqual({ pressure: null, processes: { unavailable: 'footprint read none of the processes' } });
    expect(machineReading(processes, section(30, 1_024) + section(21, 4_096), '')).toEqual({ pressure: null, processes: [{ role: 'mawsd', pid: 30, footprintKiB: 1 }, { role: 'session-host', pid: 21, footprintKiB: 4 }] });
  });

  it('spawns nothing and says the field is unavailable where the footprint reader is not', async () => {
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }), machineMs: 0, platform: 'darwin', footprintTool: join(root, 'no-footprint') });
    await vi.waitFor(() => expect(lines().filter((l) => l.machine !== undefined).length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
    expect(lines().find((l) => l.machine !== undefined)!.machine).toEqual({ unavailable: `${join(root, 'no-footprint')} is missing` });
    stopLoadProbe();
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }), machineMs: 0, platform: 'linux' });
    await vi.waitFor(() => expect(lines().some((l) => (l.machine as { unavailable?: string } | undefined)?.unavailable === 'no footprint reader on linux')).toBe(true), { timeout: 3_000 });
    expect(children.execFile).toEqual([]);
  });

  it('a start-time read that fails still publishes the reading: the footprints unavailable for that attempt, the pressure kept', async () => {
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }), machineMs: 0, platform: 'darwin', footprintTool: process.execPath, psTool: join(root, 'no-ps') });
    await vi.waitFor(() => expect(lines().some((l) => l.machine !== undefined)).toBe(true), { timeout: 3_000 });
    const { machine } = lines().find((l) => l.machine !== undefined)! as { machine: { pressure: unknown; processes: unknown } };
    expect(machine.processes).toEqual({ unavailable: 'the processes\' start times could not be read' });
    expect(machine).toHaveProperty('pressure');
    expect(children.execFile).not.toContain(process.execPath); // no footprint read without verified processes
  });

  it.runIf(process.platform === 'darwin')('reads the memory pressure and the physical footprint of each, by role, with macOS\'s own tools', async () => {
    const sleeper = (): ChildProcess => spawn('/bin/sleep', ['30'], { stdio: 'ignore' });
    const [main, tab, engineHost, sessionHost, renderHost, view] = [sleeper(), sleeper(), sleeper(), sleeper(), sleeper(), sleeper()];
    try {
      mkdirSync(out, { mode: 0o700 });
      const now = Date.now() + 1_000; // the lines come after the processes started, as a role's own lines do
      writeFileSync(join(out, `main-${main.pid}.jsonl`), line({ app: [{ type: 'Browser', pid: main.pid }, { type: 'Tab', pid: tab.pid }] }, now));
      writeFileSync(join(out, `engine-host-${engineHost.pid}.jsonl`), line({ engines: [{ rssKiB: 1, childrenKiB: 0, hostPid: sessionHost.pid }] }, now));
      writeFileSync(join(out, `render-host-${renderHost.pid}.jsonl`), line({ app: [{ type: 'Browser', pid: renderHost.pid }, { type: 'Tab', pid: view.pid }] }, now));
      startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }), machineMs: 0 });
      await vi.waitFor(() => expect(lines().some((l) => l.role === 'mawsd' && l.machine !== undefined)).toBe(true), { timeout: 15_000 });
      const { machine } = lines().find((l) => l.role === 'mawsd' && l.machine !== undefined)! as { machine: { pressure: number; processes: { role: string; pid: number; footprintKiB: number }[] } };
      expect(machine.pressure).toEqual(expect.any(Number));
      expect(machine.processes.map(({ role, pid }) => ({ role, pid })).sort((a, b) => a.pid - b.pid)).toEqual(
        [{ role: 'mawsd', pid: process.pid }, { role: 'main', pid: main.pid }, { role: 'app.Tab', pid: tab.pid }, { role: 'engine-host', pid: engineHost.pid }, { role: 'session-host', pid: sessionHost.pid }, { role: 'render-host', pid: renderHost.pid }, { role: 'render-host.Tab', pid: view.pid }].sort((a, b) => a.pid! - b.pid!),
      );
      for (const p of machine.processes) expect(p.footprintKiB, p.role).toBeGreaterThan(0); // every one read
      expect([...new Set(children.execFile)].sort()).toEqual(['/bin/ps', '/usr/bin/footprint', '/usr/sbin/sysctl']); // a reading every tick here: machineMs 0
    } finally {
      for (const child of [main, tab, engineHost, sessionHost, renderHost, view]) child.kill();
    }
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

  it('removed, or changed, while the probe runs: the probe stops at its next period with no signal, and writes nothing more', async () => {
    for (const end of [() => rmSync(join(profile, SWITCH_FILE)), () => writeSwitch({ dir: out, until: Date.now() + 120_000 })]) {
      writeSwitch({ dir: out, until: Date.now() + 60_000 });
      startLoadProbe('engine-host', { env: env() });
      await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(1), { timeout: 3_000 });
      end();
      await vi.waitFor(() => expect(probing()).toBe(false), { timeout: 3_000 });
      const written = lines().length;
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(lines().length).toBe(written);
      stopLoadProbe();
      rmSync(out, { recursive: true, force: true });
    }
  });

  it('removed between its read and the probe\'s arming: nothing is armed and nothing is left, not even the directory', async () => {
    writeSwitch({ dir: out, until: Date.now() + 60_000 });
    opening.hook = (path) => {
      if (path.endsWith('.jsonl')) rmSync(join(profile, SWITCH_FILE), { force: true }); // summarize removes it just then
    };
    startLoadProbe('engine-host', { env: env() });
    expect(probing()).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(existsSync(out)).toBe(false);
  });

  it('is read only as this user\'s own regular file of a few KiB: never through a symlink, never a named pipe (which would hold the start), never an oversized one (board 951 panel)', () => {
    const body = JSON.stringify({ dir: out, until: Date.now() + 60_000 });
    const elsewhere = join(root, 'elsewhere.json');
    writeFileSync(elsewhere, body);
    const at = join(profile, SWITCH_FILE);
    const cases: [string, () => void][] = [
      ['a symlink', () => symlinkSync(elsewhere, at)],
      ['oversized', () => writeFileSync(at, body + ' '.repeat(64 * 1024))],
      ['a named pipe', () => execFileSync('mkfifo', [at])],
    ];
    for (const [what, make] of cases) {
      make();
      const started = Date.now();
      startLoadProbe('mawsd', { env: env() });
      expect(probing(), what).toBe(false);
      expect(Date.now() - started, what).toBeLessThan(2_000);
      stopLoadProbe();
      rmSync(at);
    }
    writeFileSync(at, body);
    startLoadProbe('mawsd', { env: env() });
    expect(probing()).toBe(true); // the plain file starts it
  });

  it('a probe the environment switched on reads no switch file at its periods', async () => {
    writeSwitch({ dir: out, until: Date.now() + 60_000 });
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    rmSync(join(profile, SWITCH_FILE));
    await vi.waitFor(() => expect(lines().length).toBeGreaterThanOrEqual(3), { timeout: 3_000 });
    expect(probing()).toBe(true);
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
