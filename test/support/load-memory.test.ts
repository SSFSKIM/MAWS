// test/support/load-memory.ts (MAWS #1048, the load diagnostics' memory section): footprint's text kept with its paths cut
// and parsed by its own column line; the role's live process; the probe's memory reading asked for and waited on, against
// the real probe; the idle collector's log lines; a point's steps in order, each with its pid and time, a failed step
// kept while the rest run. No test here runs the real footprint: a stand-in script prints its documented format.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { startLoadProbe, stopLoadProbe } from '../../src/shared/perf/load-probe';
import { idleCollections, livePid, memoryPoint, parseRegions, regionReading, requestMemory, withoutPaths, type Regions } from './load-memory';

const MIB = 1_048_576;
// `footprint -f bytes --swapped -p <pid>`'s section, as `man footprint` documents its columns and auxiliary data
const section = (pid: number | string) =>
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
    ` ${5 * MIB} B        0 B ${40 * MIB} B          0 B          9    __DATA /var/folders/zz/scene/Electron Framework.framework/Versions/A/Electron Framework`,
    `        0 B        0 B   ${MIB} B          0 B          1    mapped file /var/folders/zz/scene/ud/store.sqlite`,
    '    ---        ---        ---          ---        ---    ---',
    ` ${300 * MIB} B ${215 * MIB} B ${42 * MIB} B      16384 B        481    TOTAL`,
    '',
    'Auxiliary data:',
    `    phys_footprint: ${301 * MIB} B`,
    `    phys_footprint_peak: ${420 * MIB} B`,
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

/** A stand-in for footprint: prints `body` with PID replaced by the pid after `-p` (its fifth argument), and exits `code`. */
function standIn(body: string, code = 0, stderr = ''): string {
  const tool = join(root, `footprint-${Math.random().toString(36).slice(2)}`);
  writeFileSync(join(`${tool}.txt`), body);
  writeFileSync(tool, `#!/bin/sh\nsed "s/PID/$5/g" "${tool}.txt"\n${stderr ? `echo '${stderr}' >&2\n` : ''}exit ${code}\n`);
  chmodSync(tool, 0o755);
  return tool;
}

describe("footprint's text", () => {
  it('is parsed by its own column line: each category with its bytes and regions, the TOTAL apart, the auxiliary data, the rows checked against the total', () => {
    const parsed = parseRegions(withoutPaths(section(41)), 41) as Regions;
    expect(parsed).toMatchObject({ pid: 41, footprint: 300 * MIB, columns: ['dirty', 'swapped', 'clean', 'reclaimable', 'regions'], unparsed: [], rowsAgree: true });
    expect(parsed.rows[0]).toEqual({ category: 'Memory Tag 255', dirty: 250 * MIB, swapped: 210 * MIB, clean: 0, reclaimable: 0, regions: 412 });
    expect(parsed.rows.map((row) => row.category)).toEqual(['Memory Tag 255', 'Memory Tag 253', 'MALLOC_SMALL', '__DATA …/Electron Framework', 'mapped file …/store.sqlite']);
    expect(parsed.total).toEqual({ category: 'TOTAL', dirty: 300 * MIB, swapped: 215 * MIB, clean: 42 * MIB, reclaimable: 16_384, regions: 481 });
    expect(parsed.auxiliary).toEqual({ phys_footprint: 301 * MIB, phys_footprint_peak: 420 * MIB });
  });

  it('takes only its pid\'s section, keeps a line that fits no row, says when its rows miss the total, and says why when there is nothing to parse', () => {
    const odd = section(41).replace(` ${25 * MIB} B ${5 * MIB} B`, ` ${25 * MIB} B  n/a`);
    const parsed = parseRegions(section(7) + odd, 41) as Regions;
    expect(parsed.pid).toBe(41);
    expect(parsed.unparsed).toEqual([expect.stringContaining('Memory Tag 253')]);
    expect(parsed.rowsAgree).toBe(false); // a row left out: the rest no longer add up to the total
    expect(parseRegions(section(7), 41)).toEqual({ failed: 'no section for pid 41' });
    expect(parseRegions(section(41).replace(/^ +Dirty.*$/m, ''), 41)).toEqual({ failed: 'no column line (Dirty … Category)' });
    expect(parseRegions('', 41)).toEqual({ failed: 'no section for pid 41' });
  });

  it('keeps no path: each is cut to its base name, the rest of its line kept', () => {
    expect(withoutPaths('  12 B   9    mapped file /var/folders/zz/a b/store.sqlite\nfootprint: cannot read /x/y: denied\nMALLOC_SMALL\n')).toBe('  12 B   9    mapped file …/store.sqlite\nfootprint: cannot read …/y: denied\nMALLOC_SMALL\n');
  });
});

describe('a region reading', () => {
  it('runs the tool on the pid, keeping its text with its paths cut and its parse beside it', async () => {
    const step = await regionReading(41, standIn(section('PID')));
    expect(step).toMatchObject({ pid: 41, exit: 0, at: expect.any(Number), ms: expect.any(Number), stderr: '' });
    expect(step.text).toContain('node [41]: 64-bit');
    expect(step.text).not.toContain('/var/folders');
    expect((step.parsed as Regions).total).toMatchObject({ dirty: 300 * MIB });
  });

  it('keeps what a failing tool said, and says why there is no reading: nothing printed, no pid, no tool', async () => {
    const none = await regionReading(41, standIn('', 1, 'footprint: no process 41 in /var/folders/zz'));
    expect(none).toMatchObject({ pid: 41, exit: 1, stderr: 'footprint: no process 41 in …/zz\n', failed: expect.stringContaining('Command failed') });
    expect(none.failed).not.toContain('/var/folders');
    expect(await regionReading(null, standIn(section('PID')))).toMatchObject({ pid: null, failed: 'no live process of the role in the probe directory' });
    expect(await regionReading(41, join(root, 'no-footprint'))).toMatchObject({ pid: 41, failed: 'no footprint reader on this machine' });
    const garbled = await regionReading(41, standIn('something else entirely\n'));
    expect(garbled).toMatchObject({ text: 'something else entirely\n', parsed: { failed: 'no section for pid 41' } }); // the text stands
  });
});

describe("the role's live process", () => {
  it('is the pid of its most recently written line file whose process is alive, of those written in the last 10 s', () => {
    const now = Date.now();
    const at = (name: string, agoMs: number) => {
      writeFileSync(join(root, name), '');
      utimesSync(join(root, name), (now - agoMs) / 1_000, (now - agoMs) / 1_000);
    };
    at('mawsd-10.jsonl', 5_000);
    at('mawsd-20.jsonl', 1_000); // the newest, but gone
    at('mawsd-30.jsonl', 3_000);
    at('mawsd-50.jsonl', 60_000); // its pid alive, but its probe long silent: another program's now
    at('engine-host-40.jsonl', 0); // another role's
    expect(livePid(root, 'mawsd', (pid) => pid !== 20, now)).toBe(30);
    expect(livePid(root, 'mawsd', (pid) => pid === 10 || pid === 50, now)).toBe(10);
    expect(livePid(root, 'mawsd', (pid) => pid === 50, now)).toBeNull();
    expect(livePid(root, 'pty-host', () => true, now)).toBeNull();
  });
});

describe("the probe's memory reading, asked for", () => {
  it("is the artifact the role's probe publishes, whole, with the pid that wrote it", async () => {
    const out = join(root, 'probe');
    startLoadProbe('pty-host', { env: { MAWS_LOAD_PROBE_DIR: out, MAWS_LOAD_PROBE_MS: '40' }, memoryLateMs: 100 });
    const step = await requestMemory(out, 'pty-host', { timeoutMs: 10_000, pollMs: 20 });
    expect(step).toMatchObject({ pid: process.pid, file: expect.stringMatching(new RegExp(`^pty-host-${process.pid}-\\d+\\.memory\\.json$`)), artifact: { role: 'pty-host', pid: process.pid, before: { at: expect.any(Number) }, collect: { ms: expect.any(Number) }, after: { at: expect.any(Number) }, late: { at: expect.any(Number) } } });
    expect(step.at! - step.requestedAt).toBeGreaterThanOrEqual(100);
    const again = await requestMemory(out, 'pty-host', { timeoutMs: 10_000, pollMs: 20 });
    expect(again.file).not.toBe(step.file); // a new one, never the artifact already there
  }, 30_000);

  it('that no probe claims is taken back, and says so', async () => {
    mkdirSync(join(root, 'probe'));
    const step = await requestMemory(join(root, 'probe'), 'mawsd', { timeoutMs: 200, pollMs: 20 });
    expect(step).toEqual({ requestedAt: expect.any(Number), failed: 'not claimed within 0.2 s' });
    expect(existsSync(join(root, 'probe', 'memory-request-mawsd'))).toBe(false);
  });
});

describe("the idle collector's lines", () => {
  it("are read from both logs' formats with their times, only within the window", () => {
    const log = [
      '2026-12-07T10:00:00.000Z idle: collected in 14 ms, heap 40.0 to 21.0 MiB (used 30.0 to 18.0)',
      '2026-12-07T10:01:00.000Z [supervisor] idle: collected in 50 ms, heap 90.0 to 60.0 MiB (used 70.0 to 55.0), after 30 s with no activity',
      '2026-12-07T10:02:00.000Z [supervisor] idle: the collection failed: no gc',
      '2026-12-07T10:02:30.000Z [spine] discovery: something else',
      '2026-12-07T10:09:00.000Z idle: collected in 12 ms, heap 22.0 to 21.0 MiB (used 18.0 to 18.0)',
    ].join('\n');
    const t = (iso: string) => Date.parse(`2026-12-07T${iso}Z`);
    expect(idleCollections(log, t('10:00:30'), t('10:05:00'))).toEqual([
      { at: t('10:01:00'), line: 'idle: collected in 50 ms, heap 90.0 to 60.0 MiB (used 70.0 to 55.0), after 30 s with no activity' },
      { at: t('10:02:00'), line: 'idle: the collection failed: no gc' },
    ]);
  });
});

describe('a point of the memory section', () => {
  it('reads each role at once, in order: regions, the probe\'s reading, regions as it appears and again later; a failed step is kept and the rest run', async () => {
    const out = join(root, 'probe');
    startLoadProbe('pty-host', { env: { MAWS_LOAD_PROBE_DIR: out, MAWS_LOAD_PROBE_MS: '40' }, memoryLateMs: 100 });
    const log = join(root, 'host.log');
    writeFileSync(log, `${new Date().toISOString()} [supervisor] idle: collected in 9 ms, heap 3.0 to 2.0 MiB (used 2.0 to 1.0)\n`);
    const point = await memoryPoint({ point: 'fresh', launch: 'diag', probeDir: out, logs: { 'pty-host': [`${log}.1`, log] }, roles: ['pty-host', 'mawsd'], tool: standIn(section('PID')), lateMs: 300, requestTimeoutMs: 1_000, pollMs: 20 });
    expect(point).toMatchObject({ point: 'fresh', launch: 'diag', startedAt: expect.any(Number), endedAt: expect.any(Number) });
    const host = point.roles['pty-host']!;
    for (const step of [host.before, host.after, host.late]) expect(step).toMatchObject({ pid: process.pid, exit: 0, parsed: { pid: process.pid, rowsAgree: true } });
    expect(host.request).toMatchObject({ pid: process.pid, artifact: { pid: process.pid } });
    expect(host.before.at).toBeLessThanOrEqual(host.request.requestedAt);
    expect(host.after.at).toBeGreaterThanOrEqual(host.request.at!);
    expect(host.late.at - host.after.at).toBeGreaterThanOrEqual(300);
    expect(host.idleCollections).toEqual([{ at: expect.any(Number), line: 'idle: collected in 9 ms, heap 3.0 to 2.0 MiB (used 2.0 to 1.0)' }]);
    // a role with no probe in the directory: every step kept as failed, with its reason
    const missing = point.roles.mawsd!;
    expect(missing.before).toMatchObject({ pid: null, failed: 'no live process of the role in the probe directory' });
    expect(missing.request).toMatchObject({ failed: 'not claimed within 1 s' });
    expect(missing.late).toMatchObject({ pid: null, failed: expect.any(String) });
    expect(missing.idleCollections).toEqual([]);
  }, 30_000);
});
