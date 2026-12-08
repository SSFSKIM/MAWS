// test/support/load-memory.ts (MAWS #1048, the load diagnostics' memory section): footprint's table parsed by its own
// column line into footprint's fixed categories, a table cut short refused; the role's process taken only as the one
// that wrote its line, its start kept and read again after each reading; a tool that failed refused whatever it printed;
// the probe's reply matched to its request by id; the idle collector's lines as numbers; a point's record holding no
// text, footprint's own text going to the raw sink alone. No test here runs the real footprint: a stand-in script prints
// its documented format. `ps` is the real one where the process read is this one, a stand-in where a test sets starts.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startLoadProbe, stopLoadProbe } from '../../src/shared/perf/load-probe';
import { fixedCategory, idleCollections, liveProcess, memoryPoint, parseRegions, regionReading, requestMemory, type Regions } from './load-memory';

const MIB = 1_048_576;
// `footprint -f bytes --swapped -p <pid>`'s section, as `man footprint` documents its columns and auxiliary data
const section = (pid: number | string, { total = true, ledger = true } = {}) =>
  [
    '======================================================================',
    `node [${pid}]: 64-bit    Footprint: ${300 * MIB} B (16384 bytes per page)`,
    '======================================================================',
    '',
    '  Dirty    Swapped      Clean  Reclaimable    Regions    Category',
    '    ---        ---        ---          ---        ---    ---',
    ` ${250 * MIB} B ${210 * MIB} B        0 B          0 B        412    Memory Tag 255`,
    ` ${25 * MIB} B ${5 * MIB} B        0 B          0 B         38    Memory Tag 253`,
    ` ${20 * MIB} B        0 B   ${MIB} B      16384 B         21    MALLOC_SMALL`,
    ` ${4 * MIB} B        0 B ${40 * MIB} B          0 B          9    __DATA /var/folders/zz/scene/Electron Framework.framework/Versions/A/Electron Framework`,
    ` ${MIB} B        0 B ${MIB} B          0 B          2    __DATA libnode.dylib`,
    `        0 B        0 B   ${MIB} B          0 B          1    mapped file /var/folders/zz/scene/ud/store.sqlite`,
    ...(total ? ['    ---        ---        ---          ---        ---    ---', ` ${300 * MIB} B ${215 * MIB} B ${43 * MIB} B      16384 B        483    TOTAL`] : []),
    '',
    ...(ledger ? ['Auxiliary data:', `    phys_footprint: ${301 * MIB} B`, `    phys_footprint_peak: ${420 * MIB} B`] : []),
    '',
  ].join('\n');

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-load-memory-'));
});

afterEach(() => {
  stopLoadProbe();
  rmSync(root, { recursive: true, force: true });
});

let scripts = 0;
/** A script under the scratch root: `body` after its shebang. */
function script(body: string): string {
  const path = join(root, `tool-${(scripts += 1)}`);
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}

/** A stand-in for footprint: prints `text` with PID replaced by the pid after `-p` (its fifth argument), then `after`. */
function standIn(text: string, after = 'exit 0'): string {
  const file = join(root, `text-${(scripts += 1)}.txt`);
  writeFileSync(file, text);
  return script(`sed "s/PID/$5/g" "${file}"\n${after}`);
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** `ps -o pid=,lstart=`'s line for a pid that started at `ms`, as LC_ALL=C TZ=UTC print it. */
function psLine(pid: number, ms: number): string {
  const d = new Date(ms);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${String(pid).padStart(5)} ${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${String(d.getUTCDate()).padStart(2)} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} ${d.getUTCFullYear()}`;
}
/** A stand-in for ps printing these starts, whatever it is asked. */
const psOf = (starts: Record<number, number>) => script(`cat <<'EOF'\n${Object.entries(starts).map(([pid, ms]) => psLine(Number(pid), ms)).join('\n')}\nEOF`);
const second = (ms: number) => Math.floor(ms / 1_000) * 1_000; // what ps can say of a start

describe("footprint's table", () => {
  it("is parsed by its own column line into footprint's fixed categories: a row's path or binary name dropped, rows of one category summed", () => {
    const parsed = parseRegions(section(41), 41) as Regions;
    expect(parsed).toMatchObject({ footprint: 300 * MIB, columns: ['dirty', 'swapped', 'clean', 'reclaimable', 'regions'], unparsed: 0, rowsAgree: true });
    expect(parsed.categories).toEqual([
      { category: 'Memory Tag 255', rows: 1, dirty: 250 * MIB, swapped: 210 * MIB, clean: 0, reclaimable: 0, regions: 412 },
      { category: 'Memory Tag 253', rows: 1, dirty: 25 * MIB, swapped: 5 * MIB, clean: 0, reclaimable: 0, regions: 38 },
      { category: 'MALLOC_SMALL', rows: 1, dirty: 20 * MIB, swapped: 0, clean: MIB, reclaimable: 16_384, regions: 21 },
      { category: '__DATA', rows: 2, dirty: 5 * MIB, swapped: 0, clean: 41 * MIB, reclaimable: 0, regions: 11 },
      { category: 'mapped file', rows: 1, dirty: 0, swapped: 0, clean: MIB, reclaimable: 0, regions: 1 },
    ]);
    expect(parsed.total).toEqual({ dirty: 300 * MIB, swapped: 215 * MIB, clean: 43 * MIB, reclaimable: 16_384, regions: 483 });
    expect(parsed.auxiliary).toEqual({ phys_footprint: 301 * MIB, phys_footprint_peak: 420 * MIB });
  });

  // review: a table cut short (a timeout, a kill, a full buffer) parsed one row and passed as a reading
  it('cut short, without its TOTAL row or the phys_footprint ledger, is refused; so is one with nothing to parse', () => {
    expect(parseRegions(section(41, { total: false }), 41)).toEqual({ failed: 'no-total' });
    expect(parseRegions(section(41, { ledger: false }), 41)).toEqual({ failed: 'no-phys-footprint' });
    expect(parseRegions(section(41).split('\n').slice(0, 8).join('\n'), 41)).toEqual({ failed: 'no-total' }); // one row in
    expect(parseRegions(section(7), 41)).toEqual({ failed: 'no-section' });
    expect(parseRegions(section(41).replace(/^ +Dirty.*$/m, ''), 41)).toEqual({ failed: 'no-columns' });
  });

  it('counts a line that fits no row, and says when its rows miss the total', () => {
    const parsed = parseRegions(section(7) + section(41).replace(` ${25 * MIB} B ${5 * MIB} B`, ` ${25 * MIB} B  n/a`), 41) as Regions;
    expect(parsed.unparsed).toBe(1);
    expect(parsed.rowsAgree).toBe(false);
  });

  it("names a row by footprint's fixed category alone", () => {
    expect(fixedCategory('mapped file /var/folders/zz/a b/store.sqlite')).toBe('mapped file');
    expect(fixedCategory('mapped file store.sqlite')).toBe('mapped file');
    expect(fixedCategory('__TEXT /usr/lib/dyld')).toBe('__TEXT');
    expect(fixedCategory('__LINKEDIT Electron Framework')).toBe('__LINKEDIT');
    expect(fixedCategory('untagged ("VM_ALLOCATE")')).toBe('untagged ("VM_ALLOCATE")');
    expect(fixedCategory('Owned physical footprint (unmapped) (graphics)')).toBe('Owned physical footprint (unmapped) (graphics)');
    expect(fixedCategory('/opt/x/y')).toBe('other');
    expect(fixedCategory('nameé <weird>')).toBe('other');
  });
});

// review: a recent line file and a live pid did not prove the process under the pid wrote it
describe("the role's process", () => {
  const lineAt = (name: string, at: number) => writeFileSync(join(root, name), `${JSON.stringify({ at })}\n`);

  it('is the newest of its recent line files whose process started no later than its line, with that start', async () => {
    const now = Date.now();
    lineAt('mawsd-10.jsonl', now - 5_000);
    lineAt('mawsd-20.jsonl', now - 1_000); // the newest, but its pid now another process's, started after the line
    lineAt('mawsd-30.jsonl', now - 3_000);
    lineAt('mawsd-50.jsonl', now - 60_000); // its probe long silent
    lineAt('engine-host-40.jsonl', now); // another role's
    const starts = { 10: now - 90_000, 20: now + 2_000, 30: now - 60_000, 40: now - 60_000, 50: now - 90_000 };
    expect(await liveProcess(root, 'mawsd', { ps: psOf(starts), now })).toEqual({ pid: 30, start: second(now - 60_000) });
    expect(await liveProcess(root, 'mawsd', { ps: psOf({ 10: now - 90_000, 20: now + 2_000 }), now })).toEqual({ pid: 10, start: second(now - 90_000) });
    expect(await liveProcess(root, 'mawsd', { ps: psOf({ 20: now + 2_000, 50: now - 90_000 }), now })).toEqual({ failed: 'unverified' });
    expect(await liveProcess(root, 'pty-host', { ps: psOf(starts), now })).toEqual({ failed: 'no-probe-line' });
  });

  it('is read again after each reading: a reading whose process ended or changed under it is refused, its start kept', async () => {
    const start = second(Date.now() - 60_000);
    const tool = standIn(section('PID'));
    expect(await regionReading({ pid: 41, start }, { footprint: tool, ps: psOf({ 41: start }) })).toMatchObject({ pid: 41, start, regions: { footprint: 300 * MIB } });
    expect(await regionReading({ pid: 41, start }, { footprint: tool, ps: psOf({ 41: start + 5_000 }) })).toEqual(expect.objectContaining({ pid: 41, start, failed: 'process-changed' }));
    expect(await regionReading({ pid: 41, start }, { footprint: tool, ps: psOf({}) })).toEqual(expect.objectContaining({ failed: 'process-changed' }));
    expect(await regionReading({ failed: 'unverified' }, { footprint: tool })).toEqual({ at: expect.any(Number), pid: null, start: null, failed: 'unverified' });
  });
});

describe('a region reading', () => {
  const start = second(Date.now() - 60_000);
  const ps = () => psOf({ 41: start });

  it("keeps no text: footprint's own text, its paths and stderr in it, goes to the raw sink alone", async () => {
    const raw: [string, string][] = [];
    const step = await regionReading({ pid: 41, start }, { footprint: standIn(section('PID'), "echo 'a note on /var/folders/zz' >&2"), ps: ps() }, (header, body) => raw.push([header, body]));
    expect(step).toMatchObject({ pid: 41, start, exit: 0, signal: null, ms: expect.any(Number), regions: { total: { dirty: 300 * MIB } } });
    expect(JSON.stringify(step)).not.toMatch(/var\/folders|store\.sqlite|Electron Framework|libnode|a note/);
    expect(raw).toHaveLength(1);
    expect(raw[0]![0]).toMatch(/^pid 41, start \S+Z, at \S+Z, \d+ ms, exit 0, signal none$/);
    expect(raw[0]![1]).toContain('mapped file /var/folders/zz/scene/ud/store.sqlite'); // the raw text whole
    expect(raw[0]![1]).toContain('a note on /var/folders/zz');
  });

  // review: a timeout, a kill or a full buffer dropped the error and parsed what had been printed
  it('of a tool that failed is refused with its code whatever it printed, its text kept for the raw sink', async () => {
    const raw: string[] = [];
    const sink = (_header: string, body: string) => raw.push(body);
    const tools = (footprint: string, more = {}) => ({ footprint, ps: ps(), ...more });
    expect(await regionReading({ pid: 41, start }, tools(standIn(section('PID'), 'exit 1')), sink)).toEqual(expect.objectContaining({ exit: 1, failed: 'tool-exit' }));
    const cut = section('PID').split('\n').slice(0, 8).join('\n');
    expect(await regionReading({ pid: 41, start }, tools(standIn(cut, 'exec sleep 5'), { timeoutMs: 300 }), sink)).toEqual(expect.objectContaining({ signal: 'SIGTERM', failed: 'tool-timeout' }));
    expect(raw[1]).toContain('Memory Tag 255'); // the partial table, kept where it can be read
    expect(await regionReading({ pid: 41, start }, tools(standIn(cut, 'kill -9 $$')), sink)).toEqual(expect.objectContaining({ signal: 'SIGKILL', failed: 'tool-signal' }));
    expect(await regionReading({ pid: 41, start }, tools(standIn(section('PID')), { maxBytes: 100 }), sink)).toEqual(expect.objectContaining({ failed: 'output-too-large' }));
    expect(await regionReading({ pid: 41, start }, tools(standIn(cut)), sink)).toEqual(expect.objectContaining({ exit: 0, failed: 'no-total' }));
    expect(await regionReading({ pid: 41, start }, tools(standIn('')), sink)).toEqual(expect.objectContaining({ failed: 'no-output' }));
    expect(await regionReading({ pid: 41, start }, tools(join(root, 'no-footprint')), sink)).toEqual(expect.objectContaining({ failed: 'no-reader' }));
  });
});

describe("the probe's memory reading, asked for", () => {
  it("is the artifact the role's probe publishes for this request's id, whole, with the pid that wrote it", async () => {
    const out = join(root, 'probe');
    startLoadProbe('pty-host', { env: { MAWS_LOAD_PROBE_DIR: out, MAWS_LOAD_PROBE_MS: '40' }, memoryLateMs: 100 });
    const step = await requestMemory(out, 'pty-host', { timeoutMs: 10_000, pollMs: 20 });
    expect(step).toMatchObject({ id: expect.stringMatching(/^[A-Za-z0-9_-]+$/), pid: process.pid, artifact: { role: 'pty-host', pid: process.pid, request: step.id, before: { at: expect.any(Number) }, collect: { ms: expect.any(Number) }, after: { at: expect.any(Number) }, late: { at: expect.any(Number) } } });
    expect(step.at! - step.requestedAt).toBeGreaterThanOrEqual(100);
    const again = await requestMemory(out, 'pty-host', { timeoutMs: 10_000, pollMs: 20 });
    expect(again.id).not.toBe(step.id);
    expect((again.artifact as { request: string }).request).toBe(again.id);
  }, 30_000);

  // review: a request that timed out can be answered while the next one waits, and was taken as that one's reply
  it("never takes the reply to a request that timed out as the next one's", async () => {
    const dir = join(root, 'probe');
    mkdirSync(dir);
    let n = 0;
    const slow = setInterval(() => {
      const request = join(dir, 'memory-request-mawsd');
      if (!existsSync(request)) return;
      const id = readFileSync(request, 'utf8');
      unlinkSync(request);
      const name = `mawsd-77-${(n += 1)}.${id}.memory.json`;
      setTimeout(() => {
        writeFileSync(join(dir, `${name}.partial`), JSON.stringify({ request: id, pid: 77 }));
        renameSync(join(dir, `${name}.partial`), join(dir, name));
      }, 400);
    }, 10);
    try {
      const first = await requestMemory(dir, 'mawsd', { timeoutMs: 150, pollMs: 10 });
      expect(first).toMatchObject({ failed: 'claimed-no-reply' });
      const next = await requestMemory(dir, 'mawsd', { timeoutMs: 5_000, pollMs: 10 });
      expect(readdirSync(dir).filter((name) => name.includes(first.id))).toHaveLength(1); // the first's reply came meanwhile
      expect(next).toMatchObject({ pid: 77, artifact: { request: next.id } });
      expect(next.id).not.toBe(first.id);
    } finally {
      clearInterval(slow);
    }
  }, 30_000);

  it('that no probe claims is taken back, and says so', async () => {
    mkdirSync(join(root, 'probe'));
    const step = await requestMemory(join(root, 'probe'), 'mawsd', { timeoutMs: 200, pollMs: 20 });
    expect(step).toEqual({ requestedAt: expect.any(Number), id: expect.any(String), failed: 'not-claimed' });
    expect(readdirSync(join(root, 'probe'))).toEqual([]);
  });
});

describe("the idle collector's lines", () => {
  it("are read as numbers from both logs' formats, with their times, only within the window", () => {
    const log = [
      '2026-12-07T10:00:00.000Z idle: collected in 14 ms, heap 40.0 to 21.0 MiB (used 30.0 to 18.0)',
      '2026-12-07T10:01:00.000Z [supervisor] idle: collected in 50 ms, heap 90.0 to 60.0 MiB (used 70.0 to 55.0), after 30 s with no activity',
      '2026-12-07T10:02:00.000Z [supervisor] idle: the collection failed: no gc',
      '2026-12-07T10:02:10.000Z idle: held off: some source',
      '2026-12-07T10:02:30.000Z [spine] discovery: something else',
      '2026-12-07T10:09:00.000Z idle: collected in 12 ms, heap 22.0 to 21.0 MiB (used 18.0 to 18.0)',
    ].join('\n');
    const t = (iso: string) => Date.parse(`2026-12-07T${iso}Z`);
    expect(idleCollections(log, t('10:00:30'), t('10:05:00'))).toEqual([
      { at: t('10:01:00'), kind: 'collected', entry: 'quiet', ms: 50, heapMiB: [90, 60], usedMiB: [70, 55] },
      { at: t('10:02:00'), kind: 'failed' },
      { at: t('10:02:10'), kind: 'other' },
    ]);
    expect(idleCollections(log, t('09:59:00'), t('10:00:10'))).toEqual([{ at: t('10:00:00'), kind: 'collected', entry: 'idle', ms: 14, heapMiB: [40, 21], usedMiB: [30, 18] }]);
  });
});

describe('a point of the memory section', () => {
  it('reads each role at once, in order, and its record holds numbers and codes alone, the text going to the raw sink', async () => {
    const out = join(root, 'probe');
    startLoadProbe('pty-host', { env: { MAWS_LOAD_PROBE_DIR: out, MAWS_LOAD_PROBE_MS: '40' }, memoryLateMs: 100 });
    const log = join(root, 'host.log');
    writeFileSync(log, `${new Date().toISOString()} [supervisor] idle: collected in 9 ms, heap 3.0 to 2.0 MiB (used 2.0 to 1.0)\n`);
    const raw: string[] = [];
    const point = await memoryPoint({ point: 'fresh', launch: 'diag', probeDir: out, logs: { 'pty-host': [`${log}.1`, log] }, roles: ['pty-host', 'mawsd'], tools: { footprint: standIn(section('PID')) }, lateMs: 300, requestTimeoutMs: 1_000, pollMs: 20, raw: (entry) => raw.push(entry) });
    expect(point).toMatchObject({ point: 'fresh', launch: 'diag', startedAt: expect.any(Number), endedAt: expect.any(Number) });
    const host = point.roles['pty-host']!;
    const start = host.before.start;
    expect(start).toBeLessThanOrEqual(Date.now());
    for (const step of [host.before, host.after, host.late]) expect(step).toMatchObject({ pid: process.pid, start, exit: 0, regions: { rowsAgree: true } });
    expect(host.request).toMatchObject({ pid: process.pid, artifact: { pid: process.pid, request: host.request.id } });
    expect(host.before.at).toBeLessThanOrEqual(host.request.requestedAt);
    expect(host.after.at).toBeGreaterThanOrEqual(host.request.at!);
    expect(host.late.at - host.after.at).toBeGreaterThanOrEqual(300);
    expect(host.idleCollections).toEqual([{ at: expect.any(Number), kind: 'collected', entry: 'idle', ms: 9, heapMiB: [3, 2], usedMiB: [2, 1] }]);
    // a role with no probe in the directory: every step kept as failed, with its code
    const missing = point.roles.mawsd!;
    expect(missing.before).toMatchObject({ pid: null, start: null, failed: 'no-probe-line' });
    expect(missing.request).toMatchObject({ failed: 'not-claimed' });
    expect(missing.late).toMatchObject({ pid: null, failed: 'no-probe-line' });
    // DL-12: the record holds no path, file or binary name, and no line of anyone's text; the raw sink has it all
    expect(JSON.stringify(point)).not.toMatch(/var\/folders|store\.sqlite|Electron Framework|libnode|node \[|supervisor/);
    expect(raw.filter((entry) => entry.startsWith('=== diag fresh pty-host '))).toHaveLength(4); // three readings and the idle lines
    expect(raw.join('')).toContain('mapped file /var/folders/zz/scene/ud/store.sqlite');
    expect(raw.join('')).toContain('[supervisor] idle: collected in 9 ms');
  }, 30_000);
});
