// The transcript index's differential suite (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, Design §9):
// what its files share. A case drives a follow under the shadow check (`shadowFollow`, which throws on a difference)
// over some bytes on some schedule and asks it every answer (`walkAnswers`); `compared` counts what it compared, and a
// case that reads nothing while a reload runs finds no answer not ready. Synthetic content only.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect } from 'vitest';
import type { SessionEvent } from '../../src/shared/graph/events';
import type { WindowBudget } from '../../src/shared/graph/history-window';
import type { SessionId } from '../../src/shared/graph/ids';
import { collectCounts } from '../../src/shared/perf/counters';
import { parseLine, type FileReader } from '../../src/engine-host/fs/chain-follower';
import type { Follow } from '../../src/engine-host/fs/follow';
import { PAGE_CACHE_BYTES } from '../../src/engine-host/fs/service';
import { setShadowCache, SHADOW_BUDGETS, shadowFollow, walkAnswers, type ShadowFollowOptions } from './index-shadow';
import { longTranscript } from './long-transcript';
import { MemoryFileReader } from './memory-reader';
import { startLineCoverage, type FileCoverage } from './v8-line-coverage';

export const SWEEP = process.env.MAWS_INDEX_SWEEP === '1';

// U-3: MAWS_INDEX_COVERAGE=<file> writes what of the mapping, the resolver and the index's own code the differential
// files never reached. Each file run adds its reading beside the report (<file>.<name>.json) and writes the report from
// every reading there, so run the files one after another (vitest --no-file-parallelism) for a whole one.
const COVERAGE = process.env.MAWS_INDEX_COVERAGE;
const COVERED = ['fs/backfill.ts', 'fs/chain-follower.ts', 'fs/transcript-index.ts', 'fs/index-pages.ts', 'fs/history-answer.ts', 'fs/index-form.ts'];
export function coverIndexSources(name: string): void {
  if (!COVERAGE) return;
  let coverage: Awaited<ReturnType<typeof startLineCoverage>> | null = null;
  beforeAll(async () => {
    coverage = await startLineCoverage();
  });
  afterAll(async () => {
    writeFileSync(`${COVERAGE}.${name}.json`, JSON.stringify(await coverage!.stop(COVERED)));
    const dir = COVERAGE.slice(0, COVERAGE.lastIndexOf('/') + 1) || './';
    const prefix = COVERAGE.slice(dir.length);
    const runs = readdirSync(dir).filter((file) => file.startsWith(`${prefix}.`) && file.endsWith('.json')).map((file) => JSON.parse(readFileSync(join(dir, file), 'utf8')) as FileCoverage[]);
    const report = COVERED.map((file) => {
      const readings = runs.map((run) => run.find((entry) => entry.file === file)!);
      const reached = new Set(readings.flatMap((entry) => entry.reached));
      const lines = new Set(readings.flatMap((entry) => [...entry.reached, ...entry.unreached]));
      const unreached = [...lines].filter((line) => !reached.has(line)).sort((a, b) => a - b);
      // a block unreached in every reading, on a line some reading ran
      const key = (block: { line: number; column: number }) => `${block.line}:${block.column}`;
      const partial = readings[0]!.partial.filter((block) => reached.has(block.line) && readings.every((entry) => entry.partial.some((other) => key(other) === key(block))));
      const source = readFileSync(join(__dirname, '../../src/engine-host', file), 'utf8').split('\n');
      return [
        `${file}: ${unreached.length} of ${lines.size} lines unreached`, ...unreached.map((line) => `${line}\t${source[line - 1]!.trim()}`),
        `${file}: ${partial.length} blocks unreached on lines that ran`, ...partial.map(({ line, column }) => `${line}:${column}\t${source[line - 1]!.slice(column, column + 100)}`),
      ].join('\n');
    });
    writeFileSync(COVERAGE, `${report.join('\n\n')}\n`);
  });
}

// The differential suite's cases, run with the page cache at zero (M1b's share) and again at its cap (M2's: §9, "every M1b
// case again with the cache at its cap"): the cache is never the truth, so every answer is the same either way
export function withAndWithoutCache(name: string, body: () => void): void {
  for (const bytes of [0, PAGE_CACHE_BYTES]) {
    describe(`${name} (the page cache at ${bytes === 0 ? 'zero' : 'its cap'})`, () => {
      beforeAll(() => setShadowCache(bytes));
      afterAll(() => setShadowCache(0));
      body();
    });
  }
}

export const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;

export function sessionOf(bytes: Buffer): SessionId {
  const match = /"sessionId":"([^"]+)"/.exec(bytes.toString('utf8', 0, Math.min(bytes.length, 65536)));
  return (match?.[1] as SessionId | undefined) ?? SESSION;
}

// A run that asks every answer under a counter, and says how many it compared. Unless `reloading` says the run reads
// while a reload runs, no answer may be not ready: outside a reload one would be a check that failed (B-8) on rows that
// did not change, and it would go uncompared.
export async function compared(run: () => Promise<void>, options: { reloading?: boolean } = {}): Promise<{ checks: number; diffs: number; notReady: number }> {
  const counts = collectCounts();
  try {
    await run();
  } catch (error) {
    counts();
    throw error;
  }
  const got = counts();
  const result = { checks: got['fs.index.shadowChecks']?.n ?? 0, diffs: got['fs.index.shadowDiff']?.n ?? 0, notReady: got['fs.index.shadowNotReady']?.n ?? 0 };
  if (!options.reloading) expect(result.notReady).toBe(0);
  return result;
}

// A reader whose reads can be held (a read across a reload, one asked while a reload runs) or cut short
export class TestReader implements FileReader {
  readonly inner: MemoryFileReader;
  private gated = false;
  private gatedFrom = Infinity;
  private readonly held: Array<(fail?: boolean) => void> = [];
  private reads = 0;
  private cuts = new Set<number>();
  private failing = 0;
  private readFailures = 0;

  constructor(bytes: Buffer) {
    this.inner = new MemoryFileReader(bytes);
  }

  get path(): string {
    return this.inner.path;
  }

  async stat(): Promise<{ ino: number; size: number } | null> {
    if (this.failing > 0) {
      this.failing -= 1;
      throw new Error('a test reader that cannot stat');
    }
    return this.inner.stat();
  }

  async read(offset: number, length: number): Promise<Buffer> {
    const n = (this.reads += 1);
    if (this.readFailures > 0) {
      this.readFailures -= 1;
      throw Object.assign(new Error('EIO: a test reader that cannot read'), { code: 'EIO' });
    }
    if (this.gated || offset >= this.gatedFrom) {
      const failed = await new Promise<boolean>((resolve) => this.held.push((fail) => resolve(fail === true)));
      if (failed) throw Object.assign(new Error('EIO: a test reader that cannot read'), { code: 'EIO' });
    }
    if (this.cuts.delete(n)) return Buffer.alloc(0); // answered by another file, as FsFileReader answers one
    return this.inner.read(offset, length);
  }

  hold(): void {
    this.gated = true;
  }

  // reads at or past `offset` wait (a catch-up held mid-read while the rows below it are read)
  holdFrom(offset: number): void {
    this.gatedFrom = offset;
  }

  // reads begun from now pass; those held still wait
  open(): void {
    this.gated = false;
    this.gatedFrom = Infinity;
  }

  // and those held go on, reading the file as it is now
  release(): void {
    this.open();
    for (const resolve of this.held.splice(0)) resolve();
  }

  // and those held fail, as a file that refused them (EIO)
  releaseFailing(): void {
    this.open();
    for (const resolve of this.held.splice(0)) resolve(true);
  }

  // the oldest read held goes on; the rest stay held, and reads begun from now are held still
  releaseOne(): void {
    this.held.shift()?.();
  }

  get waiting(): number {
    return this.held.length;
  }

  // the `from`-th read from now, and the `count` - 1 after it, read nothing
  cut(from = 1, count = 1): void {
    for (let i = 0; i < count; i++) this.cuts.add(this.reads + from + i);
  }

  // the next `count` reads reject, as a read the system refuses (EIO, EMFILE) does
  failReads(count: number): void {
    this.readFailures = count;
  }

  failStats(count: number): void {
    this.failing = count;
  }
}

export const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(done()).toBe(true);
};

export const linesIn = (bytes: Buffer): Buffer[] => {
  const out: Buffer[] = [];
  for (let start = 0, end = bytes.indexOf(0x0a); end !== -1; start = end + 1, end = bytes.indexOf(0x0a, start)) out.push(bytes.subarray(start, end));
  return out;
};
export const joinLines = (lines: Array<Buffer | string>): Buffer => Buffer.concat(lines.flatMap((line) => [Buffer.from(line), Buffer.from('\n')]));

// Each row's line by its uuid, as the follower keeps it (a uuid is written once)
export function rowsByUuid(bytes: Buffer): Map<string, Buffer> {
  const rows = new Map<string, Buffer>();
  for (const line of linesIn(bytes)) {
    const record = parseLine(line);
    if (typeof record?.uuid === 'string' && !rows.has(record.uuid)) rows.set(record.uuid, line);
  }
  return rows;
}

// B-9: the occurrences delivered before a reload whose rows the fresh file lacks or holds with other bytes
export function expectedLost(follow: Follow, before: number, oldBytes: Buffer, newBytes: Buffer): number[] {
  const index = follow.transcriptIndex!;
  const was = rowsByUuid(oldBytes);
  const now = rowsByUuid(newBytes);
  const lost: number[] = [];
  for (let p = 0; p < before; p++) {
    const uuid = index.sourceOf(p);
    if (uuid === null) continue;
    const line = now.get(uuid);
    if (line === undefined || !line.equals(was.get(uuid)!)) lost.push(p);
  }
  return lost;
}
export const lostOf = (follow: Follow): number[] => {
  const index = follow.transcriptIndex!;
  return Array.from({ length: index.occurrences }, (_, p) => p).filter((p) => index.lostAt(p));
};
// How many reloads have swapped the follow's rows (the epoch B-8's check reads)
export const reloadsOf = (follow: Follow): number => (follow as unknown as { follower: { epoch: number } }).follower.epoch;

// Every page the index alone answers, newest to first: what a reader of the index would see
export async function indexPages(follow: Follow): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  let page = await follow.indexSnapshot();
  for (let n = 0; page !== null; n++) {
    events.unshift(...page.events);
    if (page.earlier === undefined || n > 500) break;
    page = await follow.indexSnapshot({ before: page.earlier });
  }
  return events;
}

export const LONG = Buffer.from(`${longTranscript(14, { cronAt: 3, rewindTo: 9, compactAt: 11 }).join('\n')}\n`);
export const LONG_WINDOW = { soft: 4 * 1024, hard: 32 * 1024 };
export const withoutUuid = (bytes: Buffer, uuids: readonly string[]): Buffer => joinLines(linesIn(bytes).filter((line) => !uuids.includes(parseLine(line)?.uuid as string)));
export const changedRow = (bytes: Buffer, uuid: string, from: string, to: string): Buffer => joinLines(linesIn(bytes).map((line) => (parseLine(line)?.uuid === uuid ? Buffer.from(line.toString('utf8').replace(from, to)) : line)));

// Synthetic rows for the cases below and the generator
export const GEN_SESSION = '33333333-3333-4333-8333-333333333333' as SessionId;
export const stamp = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, 0) + n * 1000).toISOString();
export const base = (uuid: string, parentUuid: string | null, n: number, extra: Record<string, unknown> = {}) => ({ parentUuid, isSidechain: false, uuid, timestamp: stamp(n), userType: 'external', entrypoint: 'sdk-ts', cwd: '/work/gen', sessionId: GEN_SESSION, version: '2.1.337', ...extra });
export const userRow = (uuid: string, parent: string | null, n: number, content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ ...base(uuid, parent, n, extra), type: 'user', message: { role: 'user', content } });
export const assistantRow = (uuid: string, parent: string | null, n: number, content: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ ...base(uuid, parent, n, extra), type: 'assistant', message: { id: `msg_${uuid}`, type: 'message', role: 'assistant', model: 'claude-test', content, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } });
export const durationRow = (uuid: string, parent: string, n: number) => JSON.stringify({ ...base(uuid, parent, n), type: 'system', subtype: 'turn_duration', durationMs: 1000 });

export async function shadowRun(bytes: Buffer, options: { window?: WindowBudget; walk?: Parameters<typeof walkAnswers>[1] } & Partial<ShadowFollowOptions> = {}): Promise<{ checks: number; diffs: number; notReady: number }> {
  return compared(async () => {
    for (const window of options.window ? [options.window] : SHADOW_BUDGETS) {
      const follow = shadowFollow(new MemoryFileReader(bytes), { sessionId: GEN_SESSION, ...options, window });
      await follow.started;
      await walkAnswers(follow, options.walk);
      follow.stop();
    }
  });
}
