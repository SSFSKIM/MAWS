// The transcript index's first window and its pin (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, §5,
// B-13, IX-30; M4): a follow that sends events sends its first window at its first `following`, from what it pinned, with
// no read, and before that `following`, every time; a first read refused a pin reads the window's rows when it is placed,
// still before `following`. And §6's Order for an answer: cut at the call. Each follow against test support's oracle
// (B-14) over the same bytes. Synthetic content only.
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { WindowBudget } from '@shared/graph/history-window';
import type { AppSessionId, EventId, SessionId } from '@shared/graph/ids';
import { collectCounts } from '@shared/perf/counters';
import { joinLines, LONG_WINDOW, sessionOf, stamp, TestReader, until } from '../../../test/support/index-differential';
import { shadowFollow } from '../../../test/support/index-shadow';
import { longTranscript } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { oracleFollow } from '../../../test/support/oracle-follow';
import type { FileReader } from './chain-follower';
import { Follow, type AnswerInfo, type FollowOptions } from './follow';
import { PinBudget, jsonFloor } from './follow-index';
import { PageCache } from './page-cache';

interface Sent {
  name: string;
  text: string;
}
const recorder = () => {
  const sent: Sent[] = [];
  return { sent, emit: ((name: string, payload: unknown) => (sent.push({ name, text: JSON.stringify(payload) }), true)) as FollowOptions['emit'] };
};
const shown = (sent: readonly Sent[]) => sent.map((s) => `${s.name} ${s.text}`);
const followingAt = (sent: readonly Sent[]) => sent.findIndex((s) => s.name === 'fs.followState' && s.text.includes('"following"'));
const batchesBefore = (sent: readonly Sent[], end: number) => sent.slice(0, end).filter((s) => s.name === 'session.eventBatch').length;

// A file read once: a read of any byte already read is refused, as a file the system no longer lets be read is
class OnceReader implements FileReader {
  readonly inner: MemoryFileReader;
  private readTo = 0;
  refused = 0;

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
    if (offset < this.readTo) {
      this.refused += 1;
      throw Object.assign(new Error('EIO: read once'), { code: 'EIO' });
    }
    this.readTo = offset + length;
    return this.inner.read(offset, length);
  }
}

const SESSION = '22222222-2222-4222-8222-222222222222' as SessionId;
const WITH_CRON = Buffer.from(`${longTranscript(60, { cronAt: 3, rewindTo: 40 }).join('\n')}\n`); // a cron entry long before the window
// Every reply's row carrying a field no event takes, forty times the reply's own bytes: rows far larger than their events
const OVERSIZED = joinLines(
  longTranscript(60).map((line) => {
    const record = JSON.parse(line) as Record<string, unknown>;
    return record.type === 'assistant' ? JSON.stringify({ ...record, toolUseResult: { stdout: 'z'.repeat(40_000) } }) : line;
  }),
);
const LARGE = Buffer.from(`${longTranscript(900).join('\n')}\n`); // past the follower's 1 MiB page: a first read in several reads
const BIG_WINDOW: WindowBudget = { soft: 64 * 1024, hard: 256 * 1024 };

function twins(subjectReader: FileReader, bytes: Buffer, budget: WindowBudget, extra: Partial<FollowOptions> = {}) {
  const [a, b] = [recorder(), recorder()];
  const sessionId = sessionOf(bytes);
  const subject = new Follow({ appSessionId: 'app-first' as AppSessionId, agent: null, emit: a.emit, index: true, reader: subjectReader, sessionId, window: budget, ...extra });
  const oracle = oracleFollow({ appSessionId: 'app-first' as AppSessionId, agent: null, emit: b.emit, reader: new MemoryFileReader(bytes), sessionId, window: budget });
  return { subject, oracle, ours: a.sent, theirs: b.sent };
}

const pinOf = (follow: Follow) => (follow as unknown as { indexed: { pinnedBytes: number } | null }).indexed;

describe('the first window is sent from the pin, with no read, before its `following` (B-13, §5)', () => {
  it.each([
    ['a cron entry long before the window', WITH_CRON, LONG_WINDOW],
    ['rows far larger than their events (a field no event takes)', OVERSIZED, LONG_WINDOW],
    ['a first read of several reads', LARGE, BIG_WINDOW],
  ] as const)('%s: from a file that refuses any second read, the oracle\'s window, before `following`', async (_name, bytes, budget) => {
    for (const cache of [undefined, new PageCache(64 * 1024 * 1024)]) {
      const reader = new OnceReader(bytes);
      const { subject, oracle, ours, theirs } = twins(reader, bytes, budget, cache && { cache });
      await Promise.all([subject.started, oracle.started]);
      // sent at the call, as the oracle sends it: no wait
      expect(shown(ours)).toEqual(shown(theirs));
      const at = followingAt(ours);
      expect(batchesBefore(ours, at)).toBeGreaterThan(0);
      expect(pinOf(subject)!.pinnedBytes).toBe(0); // given back at the first `following` (IX-30)
      await new Promise((resolve) => setTimeout(resolve, 20)); // the cache's priming, which reads the cron history's rows
      expect(shown(ours)).toEqual(shown(theirs));
      subject.stop();
      oracle.stop();
    }
  });

  it('a stop at once after the first read sends what the oracle sends: the window, `following`, `stopped`', async () => {
    const { subject, oracle, ours, theirs } = twins(new MemoryFileReader(WITH_CRON), WITH_CRON, LONG_WINDOW, { cache: new PageCache(64 * 1024 * 1024) });
    await Promise.all([subject.started, oracle.started]);
    subject.stop();
    oracle.stop();
    expect(shown(ours)).toEqual(shown(theirs));
    expect(batchesBefore(ours, followingAt(ours))).toBeGreaterThan(0);
  });

  it('keeps what the window needs, and lets the rest go as it rolls (each slot at once)', async () => {
    const reader = new TestReader(LARGE);
    reader.holdFrom(1024 * 1024); // the first read held at its second page
    const subject = new Follow({ appSessionId: 'app-roll' as AppSessionId, agent: null, emit: () => true, index: true, reader, sessionId: sessionOf(LARGE), window: BIG_WINDOW });
    await until(() => reader.waiting > 0);
    const pin = (subject as unknown as { indexed: { pin: { events: Array<SessionEvent | undefined>; head: number; floors: number[]; floor: number } } }).indexed.pin;
    expect(pin.head).toBeGreaterThan(0);
    expect(pin.events.slice(0, pin.head).every((event) => event === undefined)).toBe(true);
    const kept = pin.events.slice(pin.head) as SessionEvent[];
    const json = kept.reduce((sum, event) => sum + JSON.stringify(event).length, 0);
    expect(json).toBeGreaterThan(BIG_WINDOW.hard); // past the hard budget: every window fits
    expect(pin.floor - pin.floors[pin.head]!).toBeLessThanOrEqual(BIG_WINDOW.hard); // and no more than one event past it
    reader.release();
    await subject.started;
    subject.stop();
  });

  it('jsonFloor is never more than the JSON text', () => {
    const values: unknown[] = [{}, [], { a: 1, b: [true, null, 'x\ny'], c: { d: -1.5e-7 } }, ['é', '😀', '"', { e: undefined }], 12_345_678_901, { f: Number.NaN }];
    for (const value of values) expect(jsonFloor(value)).toBeLessThanOrEqual(JSON.stringify(value).length);
    for (const line of longTranscript(3)) expect(jsonFloor(JSON.parse(line))).toBe(JSON.stringify(JSON.parse(line)).length); // no escapes: exact
  });
});

describe('a first read refused a pin, or ended without `following`, reads its window when placed (IX-30)', () => {
  it('many first reads at once: the pins together stay within the budget, and every window goes out before its `following`', async () => {
    class Watched extends PinBudget {
      most = 0;
      override take(bytes: number): boolean {
        const taken = super.take(bytes);
        this.most = Math.max(this.most, this.bytes);
        return taken;
      }
    }
    const budget = new Watched(600 * 1024);
    const counts = collectCounts();
    const pairs = Array.from({ length: 6 }, () => twins(new MemoryFileReader(LARGE), LARGE, BIG_WINDOW, { pins: budget }));
    await Promise.all(pairs.flatMap(({ subject, oracle }) => [subject.started, oracle.started]));
    for (const { ours, theirs } of pairs) {
      await expect.poll(() => ours.length, { timeout: 5_000, interval: 2 }).toBe(theirs.length);
      expect(shown(ours)).toEqual(shown(theirs));
      expect(batchesBefore(ours, followingAt(ours))).toBeGreaterThan(0);
    }
    const counted = counts();
    expect(budget.most).toBeLessThanOrEqual(budget.capBytes);
    expect(counted['fs.index.pin.refused']?.n ?? 0).toBeGreaterThan(0);
    expect(counted['fs.index.pin.peak']?.n).toBe(budget.peak);
    expect(budget.bytes).toBe(0); // every pin given back
    for (const { subject, oracle } of pairs) {
      subject.stop();
      oracle.stop();
    }
  });

  it('a first read interrupted on every attempt gives its pin back at once; the next read through sends the window before `following`', async () => {
    const budget = new PinBudget(Infinity);
    const reader = new TestReader(LARGE);
    reader.cut(2, 40); // the first page read, then every read after it answered by another file
    const { subject, oracle, ours, theirs } = twins(reader, LARGE, BIG_WINDOW, { pins: budget });
    await subject.started;
    expect(subject.backfillDone).toBe(false);
    expect(subject.transcriptIndex!.occurrences).toBeGreaterThan(0); // it delivered before the interruptions
    expect(budget.bytes).toBe(0);
    expect(pinOf(subject)!.pinnedBytes).toBe(0);
    await new Promise((resolve) => setTimeout(resolve, 30)); // a pause before the next poke: nothing held meanwhile
    expect(budget.bytes).toBe(0);
    for (let i = 0; i < 40 && !subject.backfillDone; i++) await subject.poke();
    await oracle.started;
    await expect.poll(() => followingAt(ours), { timeout: 5_000, interval: 2 }).toBeGreaterThan(0);
    const at = followingAt(ours);
    expect(batchesBefore(ours, at)).toBeGreaterThan(0);
    // the same window the oracle sent with its `following`
    const windowOf = (sent: readonly Sent[]) => sent.slice(0, followingAt(sent)).filter((s) => s.name === 'session.eventBatch').flatMap((s) => (JSON.parse(s.text) as { events: SessionEvent[] }).events.map((event) => event.id));
    expect(windowOf(ours)).toEqual(windowOf(theirs));
    subject.stop();
    oracle.stop();
  });

  it.each([
    ['refused by the system (EIO) twice', { fails: [2, 3] }],
    ['answered by another file (a failed check, B-8, and the reload it asks for)', { cuts: [2] }],
  ] as const)('a window whose read is %s is read again, and nothing is sent before it', async (_name, plan) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const reader = new PlannedReader(WITH_CRON, plan);
    const { subject, oracle, ours, theirs } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0) }); // every first read refused a pin
    await Promise.all([subject.started, oracle.started]);
    expect(batchesBefore(ours, ours.length)).toBe(0); // the window not read yet: nothing sent, `following` held
    await expect.poll(() => followingAt(ours), { timeout: 5_000, interval: 5 }).toBeGreaterThan(0);
    const windowOf = (sent: readonly Sent[]) => sent.filter((s) => s.name === 'session.eventBatch').map((s) => s.text);
    expect(windowOf(ours)).toEqual(windowOf(theirs));
    expect(batchesBefore(ours, followingAt(ours))).toBe(windowOf(theirs).length); // every batch before the `following`
    // the states the oracle sent, and those of the reload the failed check asked for, held behind the window
    const states = (sent: readonly Sent[]) => sent.filter((s) => s.name === 'fs.followState').map((s) => (JSON.parse(s.text) as { state: string }).state);
    expect(states(ours)).toEqual('cuts' in plan ? ['backfilling', 'following', 'reloading', 'following'] : states(theirs));
    expect(errors.mock.calls).toEqual([['[fs] transcript index: a first window could not be read; its sends wait until it is']]); // said once
    errors.mockRestore();
    subject.stop();
    oracle.stop();
  });
});

// A file whose reads, by their number, are refused (`fails`) or answered by another file (`cuts`)
class PlannedReader implements FileReader {
  readonly inner: MemoryFileReader;
  private reads = 0;

  constructor(
    bytes: Buffer,
    private readonly plan: { fails?: readonly number[]; cuts?: readonly number[] },
  ) {
    this.inner = new MemoryFileReader(bytes);
  }

  get path(): string {
    return this.inner.path;
  }

  stat(): Promise<{ ino: number; size: number } | null> {
    return this.inner.stat();
  }

  async read(offset: number, length: number): Promise<Buffer> {
    const n = (this.reads += 1);
    if (this.plan.fails?.includes(n)) throw Object.assign(new Error('EIO: refused'), { code: 'EIO' });
    if (this.plan.cuts?.includes(n)) return Buffer.alloc(0);
    return this.inner.read(offset, length);
  }
}

describe("§6's Order: an answer is cut at the call", () => {
  const progress = (sessionId: SessionId, n: number): SessionEvent =>
    ({ id: 'workflow:task-1:progress' as EventId, sessionId, at: stamp(n), seq: null, agentId: null, parentToolUseId: null, kind: 'workflow.progress', taskId: 'task-1', workflowName: null, progress: { step: n } }) as unknown as SessionEvent;

  it('a delivery in the same turn as the read is not in its answer, as it is not in the oracle\'s', async () => {
    const { subject, oracle, ours, theirs } = twins(new MemoryFileReader(WITH_CRON), WITH_CRON, LONG_WINDOW);
    await Promise.all([subject.started, oracle.started]);
    await expect.poll(() => ours.length).toBe(theirs.length);
    const pages = [subject.snapshot(), oracle.snapshot()];
    subject.deliver([progress(SESSION, 1)]);
    oracle.deliver([progress(SESSION, 1)]);
    const [got, want] = await Promise.all(pages);
    expect(JSON.stringify(got)).toBe(JSON.stringify(want));
    expect(want!.events.some((event) => event.kind === 'workflow.progress')).toBe(false);
    subject.stop();
    oracle.stop();
  });

  it('under the shadow check: the two cut at the call, compared alike', async () => {
    const follow = shadowFollow(new MemoryFileReader(WITH_CRON), { sessionId: SESSION, window: LONG_WINDOW });
    await follow.started;
    const page = follow.snapshot();
    follow.deliver([progress(SESSION, 1)]);
    expect((await page).events.some((event) => event.kind === 'workflow.progress')).toBe(false);
    follow.stop();
  });
});

// Acceptance 13's first hosted run: a follow stopped at launch while a newest-window read was in flight counted a
// difference. A stopped follow has let its log and index go: its reads are not compared (`skip`); `lost` stays for an index
// let go by IX-18
describe('the shadow check across a stop', () => {
  it('a read in flight across the stop, and reads asked after it, are skipped: no difference', async () => {
    const counts = collectCounts();
    const reader = new TestReader(WITH_CRON);
    const follow = shadowFollow(reader, { sessionId: SESSION, window: LONG_WINDOW, quiet: false });
    await follow.started;
    const newest = await follow.snapshot();
    reader.holdFrom(0); // the index's reads of rows from now wait
    const inFlight: AnswerInfo = { bytesRead: 0, from: 'log', waited: false };
    const older = follow.snapshot({ before: newest.earlier! }, inFlight);
    await until(() => reader.waiting > 0);
    follow.stop();
    reader.release();
    await older;
    const after: AnswerInfo = { bytesRead: 0, from: 'log', waited: false };
    await follow.snapshot({}, after);
    const seam: AnswerInfo = { bytesRead: 0, from: 'log', waited: false };
    await follow.seamCursor(['u3' as never], seam);
    expect([inFlight.shadow, after.shadow, seam.shadow]).toEqual(['skip', 'skip', 'skip']);
    expect(counts()['fs.index.shadowDiff']).toBeUndefined();
  });
});
