// The transcript index's differential suite, M1b's share (docs/doperpowers/specs/2026-12-12-transcript-index-design.md,
// Design §9, acceptance 3 and 4): a follow under the shadow check answers every read from its log and from its index and
// throws on a difference, here over every recorded transcript (whole, and appended in seeded pieces), the framing, chain,
// mapping and outside-the-file cases, files that break the append-only assumption, two readers and a read across a
// reload, and a seeded generator of line sequences and poke schedules; each at three window budgets, the cache at zero
// (there is none before M2). MAWS_INDEX_SWEEP=1 widens it: every probe transcript, and more generated runs.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { WindowBudget } from '@shared/graph/history-window';
import type { SessionId } from '@shared/graph/ids';
import { collectCounts } from '@shared/perf/counters';
import { FIXTURE_DIR, TEST_FIXTURE_DIR, TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { seeded, SHADOW_BUDGETS, shadowFollow, walkAnswers, type ShadowFollowOptions } from '../../../test/support/index-shadow';
import { longTranscript, LONG_SESSION } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { parseLine, type FileReader } from './chain-follower';
import { IndexShadowError, type Follow } from './follow';

const SWEEP = process.env.MAWS_INDEX_SWEEP === '1';
const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;

const jsonl = (dir: string): string[] => readdirSync(dir).filter((name) => name.endsWith('.jsonl')).sort().map((name) => join(dir, name));
const transcriptsIn = (dir: string): string[] => jsonl(dir).filter((file) => /"uuid":/.test(readFileSync(file, 'utf8').slice(0, 4096)));
const RECORDED = jsonl(TRANSCRIPT_FIXTURE_DIR);
const SYNTHETIC = [...transcriptsIn(TEST_FIXTURE_DIR), ...transcriptsIn(join(TEST_FIXTURE_DIR, 'sheet', 'transcripts'))];
const PROBES = readdirSync(join(FIXTURE_DIR, 'uxwave')).filter((name) => name.endsWith('.transcript.jsonl')).sort().map((name) => join(FIXTURE_DIR, 'uxwave', name));
// every probe transcript under the sweep; otherwise every twentieth, so the unit lane's run stays short
const PROBE_SAMPLE = SWEEP ? PROBES : PROBES.filter((_, i) => i % 20 === 0);
const short = (file: string) => file.slice(file.lastIndexOf('/') + 1);

function sessionOf(bytes: Buffer): SessionId {
  const match = /"sessionId":"([^"]+)"/.exec(bytes.toString('utf8', 0, Math.min(bytes.length, 65536)));
  return (match?.[1] as SessionId | undefined) ?? SESSION;
}

// A run that asks every answer under a counter, and says how many it compared
async function compared(run: () => Promise<void>): Promise<{ checks: number; diffs: number; notReady: number }> {
  const counts = collectCounts();
  try {
    await run();
  } catch (error) {
    counts();
    throw error;
  }
  const got = counts();
  return { checks: got['fs.index.shadowChecks']?.n ?? 0, diffs: got['fs.index.shadowDiff']?.n ?? 0, notReady: got['fs.index.shadowNotReady']?.n ?? 0 };
}

describe('the index answers as the log does (the differential suite, M1b)', () => {
  it.each([...RECORDED, ...SYNTHETIC, ...PROBE_SAMPLE].map((file) => [short(file), file]))('%s, whole, at three window budgets', async (_name, file) => {
    const bytes = readFileSync(file);
    for (const window of SHADOW_BUDGETS) {
      const result = await compared(async () => {
        const follow = shadowFollow(new MemoryFileReader(bytes), { sessionId: sessionOf(bytes), window });
        await follow.started;
        expect(follow.state).toBe('following');
        await walkAnswers(follow);
        follow.stop();
      });
      expect(result.diffs).toBe(0);
      expect(result.checks).toBeGreaterThan(0);
    }
  });

  it.each(RECORDED.map((file) => [short(file), file]))('%s, appended in seeded pieces, compared as it grows', async (_name, file) => {
    const bytes = readFileSync(file);
    const random = seeded(bytes.length);
    const window = SHADOW_BUDGETS[0]!;
    const result = await compared(async () => {
      const reader = new MemoryFileReader(bytes.subarray(0, Math.floor(bytes.length * random() * 0.5)));
      const follow = shadowFollow(reader, { sessionId: sessionOf(bytes), window });
      await follow.started;
      let at = reader.size;
      let walks = 0;
      while (at < bytes.length) {
        const piece = 1 + Math.floor(random() * Math.min(bytes.length / 4, 40_000));
        reader.append(bytes.subarray(at, Math.min(bytes.length, at + piece)));
        at += piece;
        await follow.poke();
        if (random() < 0.3 || at >= bytes.length) {
          walks += 1;
          await walkAnswers(follow, { cursors: 30, pages: 20 });
        }
      }
      expect(walks).toBeGreaterThan(0);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

// A reader whose reads can be held (a read across a reload, one asked while a reload runs) or cut short
class TestReader implements FileReader {
  readonly inner: MemoryFileReader;
  private gated = false;
  private readonly held: Array<() => void> = [];
  private short = 0;

  constructor(bytes: Buffer) {
    this.inner = new MemoryFileReader(bytes);
  }

  get path(): string {
    return this.inner.path;
  }

  stat(): Promise<{ ino: number; size: number } | null> {
    return this.inner.stat();
  }

  async read(offset: number, length: number): Promise<Buffer> {
    if (this.gated) await new Promise<void>((resolve) => this.held.push(resolve));
    const bytes = await this.inner.read(offset, length);
    if (this.short === 0) return bytes;
    this.short -= 1;
    return bytes.subarray(0, Math.floor(bytes.length / 2));
  }

  hold(): void {
    this.gated = true;
  }

  // reads begun from now pass; those held still wait
  open(): void {
    this.gated = false;
  }

  // and those held go on, reading the file as it is now
  release(): void {
    this.open();
    for (const resolve of this.held.splice(0)) resolve();
  }

  get waiting(): number {
    return this.held.length;
  }

  cutNext(): void {
    this.short = 1;
  }
}

const until = async (done: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !done(); i++) await new Promise((resolve) => setTimeout(resolve, 1));
  expect(done()).toBe(true);
};

const linesIn = (bytes: Buffer): Buffer[] => {
  const out: Buffer[] = [];
  for (let start = 0, end = bytes.indexOf(0x0a); end !== -1; start = end + 1, end = bytes.indexOf(0x0a, start)) out.push(bytes.subarray(start, end));
  return out;
};
const joinLines = (lines: Array<Buffer | string>): Buffer => Buffer.concat(lines.flatMap((line) => [Buffer.from(line), Buffer.from('\n')]));

// Each row's line by its uuid, as the follower keeps it (a uuid is written once)
function rowsByUuid(bytes: Buffer): Map<string, Buffer> {
  const rows = new Map<string, Buffer>();
  for (const line of linesIn(bytes)) {
    const record = parseLine(line);
    if (typeof record?.uuid === 'string' && !rows.has(record.uuid)) rows.set(record.uuid, line);
  }
  return rows;
}

// B-9: the occurrences delivered before a reload whose rows the fresh file lacks or holds with other bytes
function expectedLost(follow: Follow, before: number, oldBytes: Buffer, newBytes: Buffer): number[] {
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
const lostOf = (follow: Follow): number[] => {
  const index = follow.transcriptIndex!;
  return Array.from({ length: index.occurrences }, (_, p) => p).filter((p) => index.lostAt(p));
};

// Every page the index alone answers, newest to first: what a reader of the index would see
async function indexPages(follow: Follow): Promise<SessionEvent[]> {
  const events: SessionEvent[] = [];
  let page = await follow.indexSnapshot();
  for (let n = 0; page !== null; n++) {
    events.unshift(...page.events);
    if (page.earlier === undefined || n > 500) break;
    page = await follow.indexSnapshot({ before: page.earlier });
  }
  return events;
}

const LONG = Buffer.from(`${longTranscript(14, { cronAt: 3, rewindTo: 9, compactAt: 11 }).join('\n')}\n`);
const LONG_WINDOW = { soft: 4 * 1024, hard: 32 * 1024 };
const withoutUuid = (bytes: Buffer, uuids: readonly string[]): Buffer => joinLines(linesIn(bytes).filter((line) => !uuids.includes(parseLine(line)?.uuid as string)));
const changedRow = (bytes: Buffer, uuid: string, from: string, to: string): Buffer => joinLines(linesIn(bytes).map((line) => (parseLine(line)?.uuid === uuid ? Buffer.from(line.toString('utf8').replace(from, to)) : line)));

describe('a file that broke the append-only assumption is reloaded, never mixed (acceptance 4)', () => {
  const startOn = async (bytes: Buffer, reader: TestReader | MemoryFileReader = new MemoryFileReader(bytes)) => {
    const follow = shadowFollow(reader, { sessionId: LONG_SESSION, window: LONG_WINDOW });
    await follow.started;
    await walkAnswers(follow);
    return follow;
  };

  it('a replaced file with a row removed and a row changed: the lost set exactly, and every answer after compared under its rule', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader);
      const before = follow.log.length;
      const rewritten = changedRow(withoutUuid(LONG, ['a4']), 'a6', 'reply 6', 'REPLY 6');
      reader.replace(rewritten);
      await follow.poke();
      expect(follow.state).toBe('following');
      const lost = expectedLost(follow, before, LONG, rewritten);
      expect(lost.length).toBeGreaterThan(0);
      expect(lostOf(follow)).toEqual(lost);
      expect(follow.indexReport()!.lost).toBe(lost.length);
      await walkAnswers(follow);
      const shown = await indexPages(follow);
      const lostIds = new Set(lost.map((p) => follow.transcriptIndex!.idAt(p)));
      expect(shown.filter((event) => lostIds.has(event.id))).toEqual([]);
      expect(JSON.stringify(shown)).not.toContain('REPLY 6');
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
    expect(result.checks).toBeGreaterThan(0);
  });

  it('a shrunk file: a reload, the rows past the cut lost', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader);
      const before = follow.log.length;
      const lines = linesIn(LONG);
      const cut = joinLines(lines.slice(0, Math.floor(lines.length * 0.6)));
      reader.truncate(cut.length);
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(lostOf(follow)).toEqual(expectedLost(follow, before, LONG, cut));
      expect(follow.transcriptIndex!.lost).toBeGreaterThan(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a row rewritten under the same inode, the file no smaller: no stat sees it; the page that reads it fails B-8 and reloads', async () => {
    const result = await compared(async () => {
      const reader = new MemoryFileReader(LONG);
      const follow = await startOn(LONG, reader);
      const before = follow.log.length;
      const rewritten = changedRow(LONG, 'u13', 'prompt 13', 'PROMPT 13');
      expect(rewritten.length).toBe(LONG.length);
      reader.rewrite(rewritten);
      await follow.poke(); // the same inode and size: nothing is read
      expect(follow.transcriptIndex!.lost).toBe(0);
      expect(await follow.indexSnapshot()).toBeNull(); // the newest window names u13: not ready, and the follower syncs
      await follow.poke(); // after the reload the failure queued
      expect(follow.state).toBe('following');
      expect(lostOf(follow)).toEqual(expectedLost(follow, before, LONG, rewritten));
      expect(follow.transcriptIndex!.lost).toBeGreaterThan(0);
      const shown = await indexPages(follow);
      expect(JSON.stringify(shown)).not.toContain('PROMPT 13');
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a read cut short: no value taken from it, a reload, and nothing lost (the rows are as they were)', async () => {
    const result = await compared(async () => {
      const reader = new TestReader(LONG);
      const follow = await startOn(LONG, reader);
      reader.cutNext();
      expect(await follow.indexSnapshot()).toBeNull();
      await follow.poke();
      expect(follow.state).toBe('following');
      expect(follow.transcriptIndex!.lost).toBe(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a page read across a reload is read once more against the new rows, and compared', async () => {
    const result = await compared(async () => {
      const reader = new TestReader(LONG);
      const follow = await startOn(LONG, reader);
      // the same rows at other offsets: a silent record removed near the start shifts every row after it
      const lines = linesIn(LONG);
      const silent = lines.findIndex((line) => line.toString('utf8').startsWith('{"type":"file-history-snapshot"'));
      const shifted = joinLines(lines.filter((_, i) => i !== silent));
      reader.hold();
      const asked = follow.snapshot({ before: follow.log[Math.floor(follow.log.length / 2)]!.id });
      await until(() => reader.waiting > 0);
      reader.inner.replace(shifted);
      reader.open();
      await follow.poke(); // the reload swaps the rows while the page's read waits
      reader.release(); // which then reads the new file at the old rows' offsets: they fail, the epoch has moved
      await asked;
      expect(follow.state).toBe('following');
      expect(follow.transcriptIndex!.lost).toBe(0);
      await walkAnswers(follow);
      follow.stop();
    });
    expect(result).toMatchObject({ diffs: 0, notReady: 0 });
  });

  it('a read asked while a reload runs is not ready, counted apart, and compared when asked again', async () => {
    const reader = new TestReader(LONG);
    const follow = await startOn(LONG, reader);
    const result = await compared(async () => {
      reader.hold();
      reader.inner.replace(withoutUuid(LONG, ['a2']));
      const reloading = follow.poke();
      await until(() => follow.state === 'reloading' && reader.waiting > 0);
      await follow.snapshot();
      await follow.seamCursor([]);
      reader.release();
      await reloading;
      await follow.snapshot();
      await follow.seamCursor([]);
    });
    expect(result).toEqual({ checks: 2, diffs: 0, notReady: 2 });
    follow.stop();
  });
});

describe('readers', () => {
  it('two clients paging one follow at once', async () => {
    const result = await compared(async () => {
      const follow = shadowFollow(new MemoryFileReader(LONG), { sessionId: LONG_SESSION, window: LONG_WINDOW });
      await follow.started;
      await Promise.all([walkAnswers(follow), walkAnswers(follow, { cursors: 40 })]);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(100);
  });
});

// Synthetic rows for the cases below and the generator
const GEN_SESSION = '33333333-3333-4333-8333-333333333333' as SessionId;
const stamp = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, 0) + n * 1000).toISOString();
const base = (uuid: string, parentUuid: string | null, n: number, extra: Record<string, unknown> = {}) => ({ parentUuid, isSidechain: false, uuid, timestamp: stamp(n), userType: 'external', entrypoint: 'sdk-ts', cwd: '/work/gen', sessionId: GEN_SESSION, version: '2.1.337', ...extra });
const userRow = (uuid: string, parent: string | null, n: number, content: unknown, extra: Record<string, unknown> = {}) => JSON.stringify({ ...base(uuid, parent, n, extra), type: 'user', message: { role: 'user', content } });
const assistantRow = (uuid: string, parent: string | null, n: number, content: unknown[], extra: Record<string, unknown> = {}) => JSON.stringify({ ...base(uuid, parent, n, extra), type: 'assistant', message: { id: `msg_${uuid}`, type: 'message', role: 'assistant', model: 'claude-test', content, stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } } });
const durationRow = (uuid: string, parent: string, n: number) => JSON.stringify({ ...base(uuid, parent, n), type: 'system', subtype: 'turn_duration', durationMs: 1000 });

async function shadowRun(bytes: Buffer, options: { window?: WindowBudget; walk?: Parameters<typeof walkAnswers>[1] } & Partial<ShadowFollowOptions> = {}): Promise<{ checks: number; diffs: number; notReady: number }> {
  return compared(async () => {
    for (const window of options.window ? [options.window] : SHADOW_BUDGETS) {
      const follow = shadowFollow(new MemoryFileReader(bytes), { sessionId: GEN_SESSION, ...options, window });
      await follow.started;
      await walkAnswers(follow, options.walk);
      follow.stop();
    }
  });
}

describe('framing', () => {
  const unicode = (n: number) => `prompt ${n}: é 漢字 🙂 ${'ü'.repeat(40)}`;
  const turns = (count: number, from = 1, parent: string | null = null): string[] => {
    const lines: string[] = [];
    for (let n = from; n < from + count; n++) {
      lines.push(userRow(`u${n}`, parent, n * 3, unicode(n)), assistantRow(`a${n}`, `u${n}`, n * 3 + 1, [{ type: 'text', text: `reply ${n} ✓` }]), durationRow(`d${n}`, `a${n}`, n * 3 + 2));
      parent = `d${n}`;
    }
    return lines;
  };

  it('a UTF-8 character split across two reads, at every byte of one, and a torn last line completed later', async () => {
    const bytes = joinLines(turns(6));
    const split = bytes.indexOf(Buffer.from('🙂'), bytes.length / 2);
    const result = await compared(async () => {
      for (let cut = split; cut <= split + 4; cut++) {
        const reader = new MemoryFileReader(bytes.subarray(0, cut));
        const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[0] });
        await follow.started;
        await walkAnswers(follow, { cursors: 10 }); // the torn line not read yet
        reader.append(bytes.subarray(cut));
        await follow.poke();
        await walkAnswers(follow, { cursors: 20 });
        follow.stop();
      }
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });

  it('leading NULs before lines: the row and its fingerprint include them', async () => {
    const lines = turns(5).map((line, i) => (i % 2 === 0 ? `\0\0\0${line}` : line));
    expect((await shadowRun(joinLines(lines))).diffs).toBe(0);
  });

  it('an event alone past the hard cap, and a line past the 8 MiB deferral read sealed later', async () => {
    const big = 'x'.repeat(9 * 1024 * 1024);
    const lines = [...turns(2), userRow('u-big', 'd2', 100, `big ${big}`), assistantRow('a-big', 'u-big', 101, [{ type: 'text', text: 'ok' }]), ...turns(2, 3, 'a-big')];
    const bytes = joinLines(lines);
    const bigAt = bytes.indexOf(Buffer.from('big x'));
    const result = await compared(async () => {
      const reader = new MemoryFileReader(bytes.subarray(0, bigAt + 8.5 * 1024 * 1024)); // the line torn past the deferral
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[1] });
      await follow.started;
      reader.append(bytes.subarray(reader.size));
      await follow.poke();
      await walkAnswers(follow, { cursors: 6, pages: 6 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

describe('the chain', () => {
  it('a long session with crons, a terminal rewind and a compaction, at three budgets', async () => {
    expect((await shadowRun(LONG, { sessionId: LONG_SESSION })).diffs).toBe(0);
  });

  it('gaps, sidechains, progress rows and lines of no known type', async () => {
    const lines = [
      userRow('u1', null, 1, 'first'),
      assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'one' }]),
      JSON.stringify({ ...base('p1', 'a1', 3), type: 'progress', data: { type: 'hook_progress' } }),
      userRow('u2', 'p1', 4, 'second, parented through a progress row'),
      assistantRow('s1', 'u2', 5, [{ type: 'text', text: 'a sidechain' }], { isSidechain: true, agentId: 'agent-1' }),
      JSON.stringify({ type: 'mystery-record', note: 'no uuid' }),
      assistantRow('a2', 'u2', 6, [{ type: 'text', text: 'two' }]),
      userRow('u3', 'missing-parent', 7, 'a gap before me'),
      assistantRow('a3', 'u3', 8, [{ type: 'text', text: 'three' }]),
    ];
    expect((await shadowRun(joinLines(lines))).diffs).toBe(0);
  });

  it('branch flips that deliver records a second and a third time, an anchored rewind, and a held branch with its re-fold', async () => {
    let pinned = true;
    const own = (record: Record<string, unknown>) => record.entrypoint === 'sdk-ts';
    const head = [userRow('u1', null, 1, 'one'), assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'r1' }]), userRow('u2', 'a1', 3, 'two'), assistantRow('a2', 'u2', 4, [{ type: 'text', text: 'r2' }])];
    const steps = [
      [userRow('x2', 'a1', 5, 'a foreign sibling', { entrypoint: 'cli' })], // held while the session is contested
      'refold',
      [userRow('u3', 'a2', 6, 'back on u2'), assistantRow('a3', 'u3', 7, [{ type: 'text', text: 'r3' }])], // u2, a2 again (@2)
      [assistantRow('y2', 'x2', 8, [{ type: 'text', text: 'on x2' }], { entrypoint: 'cli' })], // x2 again
      [userRow('u4', 'a3', 9, 'back again')], // u2, a2, u3, a3 a third time
      [JSON.stringify({ type: 'last-prompt', leafUuid: 'a1', rewound: true, lastPrompt: '' }), userRow('u5', 'a1', 10, 'after the rewind')],
    ] as const;
    const result = await compared(async () => {
      const reader = new MemoryFileReader(joinLines(head));
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[0], isOwnRecord: own, pinned: () => pinned, holders: () => 1 });
      await follow.started;
      for (const step of steps) {
        if (step === 'refold') {
          pinned = false;
          await follow.refold();
        } else {
          reader.append(joinLines([...step]));
          await follow.poke();
        }
        await walkAnswers(follow, { cursors: 40 });
      }
      expect(follow.log.some((event) => event.id.endsWith('@3'))).toBe(true);
      expect(follow.log.some((event) => event.kind === 'notice.posted')).toBe(true);
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});

describe('outside the file', () => {
  it('the supplied exit, and its re-arming by a holder that came and went, in both orders', async () => {
    for (const order of ['came-then-wrote', 'wrote-then-came'] as const) {
      let holders = 0;
      const lines = [userRow('u1', null, 1, 'one'), assistantRow('a1', 'u1', 2, [{ type: 'text', text: 'r1' }]), durationRow('d1', 'a1', 3)];
      const result = await compared(async () => {
        const reader = new MemoryFileReader(joinLines(lines));
        const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window: SHADOW_BUDGETS[0], holders: () => holders });
        await follow.started; // no holder: the exit is supplied
        await walkAnswers(follow);
        const more = joinLines([userRow('u2', 'd1', 4, 'two'), assistantRow('a2', 'u2', 5, [{ type: 'text', text: 'r2' }])]);
        holders = 1;
        if (order === 'came-then-wrote') {
          await follow.poke(); // a live holder arms the next exit
          reader.append(more);
          await follow.poke();
        } else {
          reader.append(more);
          await follow.poke();
          await follow.poke();
        }
        await walkAnswers(follow);
        holders = 0;
        await follow.refold(); // it went: the exit is supplied again
        await walkAnswers(follow);
        expect(follow.log.filter((event) => event.kind === 'process.exited').length).toBe(2);
        follow.stop();
      });
      expect(result.diffs).toBe(0);
    }
  });
});

describe('the shadow check itself', () => {
  const MARKED = 'PRIVATE-MARKER-7f3a';
  const marked = joinLines([userRow('u1', null, 1, `a prompt with ${MARKED} in it`), assistantRow('a1', 'u1', 2, [{ type: 'text', text: `${MARKED} again` }]), durationRow('d1', 'a1', 3), userRow('u2', 'd1', 4, 'two'), assistantRow('a2', 'u2', 5, [{ type: 'text', text: 'r2' }])]);
  // the index made to rebuild one occurrence other than it was delivered
  const corrupt = (follow: Follow, id: string) => {
    const index = follow.transcriptIndex!;
    const decode = index.decode.bind(index);
    const at = index.position(id)!;
    index.decode = (p, record) => {
      const event = decode(p, record);
      return p === at ? ({ ...event, at: '2000-01-01T00:00:00.000Z' } as SessionEvent) : event;
    };
  };

  it('throws on a difference in a unit test, naming the read and the event by kind and id, never the text', async () => {
    const follow = shadowFollow(new MemoryFileReader(marked), { sessionId: GEN_SESSION });
    await follow.started;
    corrupt(follow, 'u1#1');
    const failure = await follow.snapshot().then(() => null, (error: unknown) => error);
    expect(failure).toBeInstanceOf(IndexShadowError);
    expect((failure as Error).message).toContain('newest window');
    expect((failure as Error).message).toContain('user.message u1#1');
    expect((failure as Error).message).not.toContain(MARKED);
    follow.stop();
  });

  it('in a test launch counts the difference, logs kinds and ids only, and serves the log', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
    try {
      const counts = collectCounts();
      const follow = shadowFollow(new MemoryFileReader(marked), { sessionId: GEN_SESSION, shadow: 'count' });
      await follow.started;
      const served = await follow.snapshot();
      corrupt(follow, 'a1');
      expect(await follow.snapshot()).toEqual(served);
      expect(await follow.seamCursor([])).not.toBeNull();
      const got = counts();
      expect(got['fs.index.shadowChecks']?.n).toBe(3);
      expect(got['fs.index.shadowDiff']?.n).toBe(1);
      expect(lines).toHaveLength(1);
      expect(lines[0]).toContain('assistant.block.complete a1');
      expect(lines.join('\n')).not.toContain(MARKED);
      follow.stop();
    } finally {
      spy.mockRestore();
    }
  });

  it('in a test launch counts a follow whose index was let go: each read after it checked and differing', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((line: string) => void lines.push(line));
    try {
      const counts = collectCounts();
      const reader = new MemoryFileReader(marked);
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, shadow: 'count' });
      await follow.started;
      const index = follow.transcriptIndex!;
      index.add = () => {
        throw new Error('transcript index: a test failure for user.message u3');
      };
      reader.append(joinLines([userRow('u3', 'a2', 6, `three ${MARKED}`)]));
      await follow.poke();
      expect(follow.transcriptIndex).toBeNull();
      await follow.snapshot();
      await follow.seamCursor([]);
      const got = counts();
      expect(got['fs.index.dropped']?.n).toBe(1);
      expect(got['fs.index.shadowChecks']?.n).toBe(2);
      expect(got['fs.index.shadowDiff']?.n).toBe(3); // the drop, then each read
      expect(lines.join('\n')).not.toContain(MARKED);
      follow.stop();
    } finally {
      spy.mockRestore();
    }
  });
});

// The generator: a seeded sequence of rows and records (turns with tool calls and crons, silent and unknown records,
// progress rows, sidechains, forks, anchored rewinds, compactions, leading NULs) appended in seeded pieces with pokes,
// holder changes and the odd replacement, every answer compared at checkpoints
function generated(seed: number, steps: number): { lines: string[]; random: () => number } {
  const random = seeded(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const lines: string[] = [];
  const turnEnds: string[] = [];
  const assistants: string[] = [];
  let leaf: string | null = null;
  let n = 0;
  const next = (prefix: string) => `${prefix}${seed.toString(36)}-${(n += 1)}`;
  const push = (line: string) => lines.push(random() < 0.05 ? `\0\0${line}` : line);
  for (let step = 0; step < steps; step++) {
    const roll = random();
    if (roll < 0.45 || leaf === null) {
      const u = next('u');
      push(userRow(u, leaf, n, random() < 0.2 ? `prompt ${n} é漢🙂` : `prompt ${n} ${'p'.repeat(Math.floor(random() * 400))}`));
      let parent = u;
      if (random() < 0.4) {
        const a = next('t');
        const tool = random() < 0.3 ? 'CronCreate' : pick(['Read', 'Bash', 'Grep']);
        const id = `toolu_${seed}_${n}`;
        push(assistantRow(a, parent, n, [{ type: 'tool_use', id, name: tool, input: tool === 'CronCreate' ? { cron: '0 3 * * *', prompt: 'nightly', recurring: true } : { path: `/work/f${n}` } }]));
        const r = next('r');
        push(userRow(r, a, n, [{ type: 'tool_result', tool_use_id: id, content: tool === 'CronCreate' ? `Scheduled recurring job c${n} (Every day at 3:00 AM).` : `result ${n}` }], { sourceToolAssistantUUID: a }));
        assistants.push(a);
        parent = r;
      }
      const a = next('a');
      push(assistantRow(a, parent, n, [{ type: 'text', text: `reply ${n} ${'r'.repeat(Math.floor(random() * 600))}` }]));
      assistants.push(a);
      const d = next('d');
      push(durationRow(d, a, n));
      turnEnds.push(d);
      leaf = d;
    } else if (roll < 0.55) push(JSON.stringify(pick([{ type: 'file-history-snapshot', messageId: leaf, snapshot: {} }, { type: 'api-request', id: `r${n}`, params: { body: 'x'.repeat(300) } }, { type: 'mystery-type', at: n }])));
    else if (roll < 0.62) {
      const p = next('p');
      push(JSON.stringify({ ...base(p, leaf, n), type: 'progress', data: { type: 'hook_progress' } }));
      leaf = p;
    } else if (roll < 0.68) push(assistantRow(next('s'), leaf, n, [{ type: 'text', text: 'side' }], { isSidechain: true, agentId: 'agent-gen' }));
    else if (roll < 0.78 && turnEnds.length > 1) leaf = pick(turnEnds.slice(0, -1)); // the next prompt forks from an earlier turn's end
    else if (roll < 0.84 && assistants.length > 1) {
      const target = pick(assistants.slice(0, -1));
      push(JSON.stringify({ type: 'last-prompt', leafUuid: target, rewound: true, lastPrompt: '' }));
      leaf = target;
    } else if (roll < 0.88) {
      const c = next('c');
      push(JSON.stringify({ ...base(c, null, n), type: 'system', subtype: 'compact_boundary', logicalParentUuid: leaf, compactMetadata: { trigger: 'auto', preTokens: 1000 } }));
      leaf = c;
    } else push(JSON.stringify({ ...base(next('x'), leaf, n), type: 'attachment', attachment: { type: 'environment' } }));
  }
  return { lines, random };
}

describe('a seeded generator of line sequences and poke schedules (the property test)', () => {
  const RUNS = SWEEP ? 60 : 6;
  it.each(Array.from({ length: RUNS }, (_, i) => i + 1))('run %i', async (seed) => {
    const { lines, random } = generated(seed, SWEEP ? 160 : 60);
    const bytes = joinLines(lines);
    let holders = Math.floor(random() * 2);
    const window = SHADOW_BUDGETS[seed % SHADOW_BUDGETS.length]!;
    const result = await compared(async () => {
      const reader = new MemoryFileReader(bytes.subarray(0, Math.floor(bytes.length * random() * 0.3)));
      const follow = shadowFollow(reader, { sessionId: GEN_SESSION, window, holders: () => holders });
      await follow.started;
      let at = reader.size;
      while (at < bytes.length) {
        const piece = 1 + Math.floor(random() * 6000);
        reader.append(bytes.subarray(at, at + piece));
        at += piece;
        const roll = random();
        if (roll < 0.08) {
          holders = 1 - holders;
          await (holders === 0 ? follow.refold() : follow.poke());
        } else if (roll < 0.12) {
          // a replacement with the silent records gone: the same rows at other offsets
          const kept = linesIn(Buffer.from(reader.size === 0 ? '' : await reader.read(0, reader.size))).filter((line) => typeof parseLine(line)?.uuid === 'string' || parseLine(line) === null);
          const whole = reader.size === at ? joinLines(kept) : null;
          if (whole !== null) reader.replace(whole);
          await follow.poke();
          if (whole !== null) break; // the rest of the generated bytes no longer line up with the file
        } else await follow.poke();
        if (random() < 0.25) await walkAnswers(follow, { cursors: 25, pages: 15 });
      }
      await follow.poke();
      await walkAnswers(follow, { cursors: 60 });
      follow.stop();
    });
    expect(result.diffs).toBe(0);
    expect(result.checks).toBeGreaterThan(0);
  });
});
