// The load probe (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M0, Interfaces §A): off it counts and writes
// nothing; switched on by the environment or by the profile's switch file it appends one line per period carrying every
// field of §A; a request file makes it write a heap snapshot or a memory reading; a running process starts on SIGUSR2 and
// stops when the switch file goes; the per-second rows hold a known sequence.
import { execFileSync } from 'node:child_process';
import { PassThrough, type Readable } from 'node:stream';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { machineProcesses, machineReading, parseStarts } from './footprint';
import { aclListed, appProcesses, extensionPids, collectCounts, count, gauge, lineEntry, lineField, observe, observePerSecond, probing, readProbe, sessionTag, startLoadProbe, stopLoadProbe, timed, SWITCH_FILE, SWITCH_MAX_AHEAD_MS } from './load-probe';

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
  heap.next = null;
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

  it('follows no symlink at its line file', () => {
    mkdirSync(out, { mode: 0o700 });
    chmodSync(out, 0o700);
    const target = join(root, 'target');
    writeFileSync(target, 'kept');
    symlinkSync(target, join(out, `mawsd-${process.pid}.jsonl`));
    startLoadProbe('mawsd', { env: env({ MAWS_LOAD_PROBE_DIR: out }) });
    expect(probing()).toBe(false); // its line file is a symlink: refused
    expect(readFileSync(target, 'utf8')).toBe('kept');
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
});

// MAWS #1048: what V8's own statistics count beside the process's footprint, and what its last-resort collection gives back
describe('a memory reading', () => {
  type Reading = { at: number; memoryUsage: Record<string, number>; heap: Record<string, number>; spaces: { space_name: string }[]; code: Record<string, number> };
  type Memory = { role: string; pid: number; proc: number; run: string; request: string | null; versions: Record<string, unknown>; before: Reading; collect: { ms: number } | { failed: string }; after: Reading; late: Reading };
  const memoryFiles = () => readdirSync(out).filter((name) => name.endsWith('.memory.json')).sort();
  const memoryOf = (name: string) => JSON.parse(readFileSync(join(out, name), 'utf8')) as Memory;

  // review of MAWS #1048's diagnostic: an asker tells its reply from an older request's by the id its request carries,
  // and a probe armed again, its count back at one, still publishes beside its earlier readings
  it('carries the id its request held, in its name and its body; a probe armed again still publishes', async () => {
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 50, memoryCollect: () => undefined });
    writeFileSync(join(out, 'memory-request-pty-host'), 'r-a_1\n');
    const first = `pty-host-${process.pid}-1.r-a_1.memory.json`;
    await vi.waitFor(() => expect(memoryFiles()).toEqual([first]), { timeout: 5_000, interval: 20 });
    expect(memoryOf(first)).toMatchObject({ request: 'r-a_1', pid: process.pid });
    stopLoadProbe();
    startLoadProbe('pty-host', { env: env({ MAWS_LOAD_PROBE_DIR: out }), memoryLateMs: 50, memoryCollect: () => undefined });
    writeFileSync(join(out, 'memory-request-pty-host'), 'r-b');
    await vi.waitFor(() => expect(memoryFiles()).toEqual([first, `pty-host-${process.pid}-1.r-b.memory.json`]), { timeout: 5_000, interval: 20 });
    expect(memoryOf(`pty-host-${process.pid}-1.r-b.memory.json`).request).toBe('r-b');
  });
});

describe("main's app field", () => {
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
});

describe('the switch file', () => {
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
});
