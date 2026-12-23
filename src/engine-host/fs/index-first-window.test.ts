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
import { LONG_WINDOW, sessionOf, stamp, TestReader, until } from '../../../test/support/index-differential';
import { longTranscript } from '../../../test/support/long-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { oracleFollow } from '../../../test/support/oracle-follow';
import type { FileReader, FileStat } from './chain-follower';
import { Follow, QuietFollow, SEAM_READING, type FollowOptions } from './follow';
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

  stat(): Promise<FileStat | null> {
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
});

describe('a first read refused a pin, or ended without `following`, reads its window when placed (IX-30)', () => {
  it('many first reads at once: the pins together stay within the budget, and every window goes out before its `following`', async () => {
    let pairs: Array<ReturnType<typeof twins>> = [];
    let mostOne = 0; // the most one follow's pin held at any take
    class Watched extends PinBudget {
      most = 0;
      override take(bytes: number): boolean {
        const taken = super.take(bytes);
        this.most = Math.max(this.most, this.bytes);
        for (const { subject } of pairs) mostOne = Math.max(mostOne, pinOf(subject)?.pinnedBytes ?? 0);
        return taken;
      }
    }
    const budget = new Watched(600 * 1024);
    const counts = collectCounts();
    pairs = Array.from({ length: 6 }, () => twins(new MemoryFileReader(LARGE), LARGE, BIG_WINDOW, { pins: budget }));
    await Promise.all(pairs.flatMap(({ subject, oracle }) => [subject.started, oracle.started]));
    for (const { ours, theirs } of pairs) {
      await expect.poll(() => ours.length, { timeout: 5_000, interval: 2 }).toBe(theirs.length);
      expect(shown(ours)).toEqual(shown(theirs));
      expect(batchesBefore(ours, followingAt(ours))).toBeGreaterThan(0);
    }
    const counted = counts();
    expect(budget.most).toBeLessThanOrEqual(budget.capBytes);
    // one pin: at most the hard budget and the event that crosses it (each event of this transcript under 2 KB of JSON)
    expect(mostOne).toBeGreaterThan(BIG_WINDOW.hard);
    expect(mostOne).toBeLessThanOrEqual(BIG_WINDOW.hard + 2048);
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
    expect(errors.mock.calls).toHaveLength(1); // said once
    errors.mockRestore();
    subject.stop();
    oracle.stop();
  });
});

describe("a failed first-window read's two exits (§5 as amended)", () => {
  it('the same window failing on two readings of the file is an index fault: IX-18, counted once', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const counts = collectCounts();
    const lost = vi.fn();
    const reader = new PlannedReader(WITH_CRON, { cutWhen: (offset) => offset > 0 }); // every read of a row after the first read's
    const { subject, oracle, ours } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0), onIndexLost: lost });
    try {
      await Promise.all([subject.started, oracle.started]);
      await expect.poll(() => lost.mock.calls.length, { timeout: 5_000, interval: 5 }).toBe(1);
      expect(subject.transcriptIndex).toBeNull(); // let go, for its owner to read it again
      const counted = counts();
      expect(counted['fs.index.window.fault']?.n).toBe(1);
      expect(counted['fs.index.dropped']?.n).toBe(1);
      expect(followingAt(ours)).toBe(-1); // nothing sent ahead of the window: the owner's stop drops it
    } finally {
      subject.stop();
      oracle.stop();
      errors.mockRestore();
    }
  });
});

// IX-35 (the author's, 2026-12-16): the first window is committed as one step on the follower's queue, nothing answered
// ahead of it, its deadline armed while it is read; and a window that cannot be sent as the oracle sends it restarts the
// follow rather than being repaired in place
describe('IX-35: the first window, one step or a fresh follow', () => {
  const SIZE = WITH_CRON.length;
  // every read of a row back from the file after the first read (`n > 1`, an offset inside it), until `until` says so
  const readBacks = (on: (n: number) => Promise<void> | undefined) => (n: number, offset: number) => (n > 1 && offset < SIZE ? on(n) : undefined);

  it('(a) a snapshot while the first window waits is not ready: no cut is served ahead of its send (scalpel-2#1)', async () => {
    let open = () => {};
    const held = new Promise<void>((resolve) => (open = resolve));
    let first = true;
    const reader = new PlannedReader(WITH_CRON, { hold: readBacks(() => (first ? ((first = false), held) : undefined)) });
    const { subject, oracle } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0) });
    try {
      await Promise.all([subject.started, oracle.started]);
      await until(() => !first); // the window's read is under way, held
      expect(await subject.snapshot()).toMatchObject({ events: [], complete: false });
      open();
      await expect.poll(async () => (await subject.snapshot()).complete, { timeout: 5_000, interval: 5 }).toBe(true);
      expect(JSON.stringify(await subject.snapshot())).toBe(JSON.stringify(await oracle.snapshot()));
    } finally {
      open();
      subject.stop();
      oracle.stop();
    }
  });

  it('(a) the deadline holds while the window\'s read is pending: IX-18\'s path at 60 s, a late result sends nothing (scalpel-2#2)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const counts = collectCounts();
    const lost = vi.fn();
    let open = () => {};
    const held = new Promise<void>((resolve) => (open = resolve));
    const reader = new PlannedReader(WITH_CRON, { hold: readBacks(() => held) }); // the window's read never returns
    const { subject, ours } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0), onIndexLost: lost });
    try {
      await subject.started;
      for (let s = 0; s < 90 && lost.mock.calls.length === 0; s++) await vi.advanceTimersByTimeAsync(1_000);
      expect(lost).toHaveBeenCalledTimes(1);
      expect(counts()['fs.index.window.expired']?.n).toBe(1);
      open(); // the late result
      await vi.advanceTimersByTimeAsync(1_000);
      expect(followingAt(ours)).toBe(-1);
      expect(batchesBefore(ours, ours.length)).toBe(0);
    } finally {
      open();
      subject.stop();
      errors.mockRestore();
      vi.useRealTimers();
    }
  });

  // the high-rung review: the history's seam asked of the session's own event follow (historyFollow reuses it) waits for
  // its first window as an answer does
  it('(a) a seam asked while the first window is held is still reading', async () => {
    let back = () => {};
    const readBack = new Promise<void>((resolve) => (back = resolve));
    let held = false;
    const reader = new PlannedReader(WITH_CRON, { hold: readBacks(() => ((held = true), readBack)) });
    const { subject, ours } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0) });
    try {
      await subject.started;
      await until(() => held);
      expect(held).toBe(true);
      expect(followingAt(ours)).toBe(-1);
      expect(await subject.seamCursor([])).toBe(SEAM_READING);
      back();
      await expect.poll(() => followingAt(ours), { timeout: 3_000, interval: 5 }).toBeGreaterThan(0);
      expect(await subject.seamCursor([])).not.toBe(SEAM_READING);
    } finally {
      back();
      subject.stop();
    }
  });

  // the high-rung review: a recent row rewritten under its uuid while the window is read back fails its check; the reload
  // that reconciles marks the first delivery lost and delivers nothing for it (its uuid was emitted), so a window read
  // after it would leave out what the oracle sends. Each attempt asks again, and the follow starts afresh
  it('(b) an occurrence lost while the window is read back: nothing sent, followed afresh, never a partial window', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const counts = collectCounts();
    const restart = vi.fn();
    let rewritten = false;
    const changed = Buffer.from(WITH_CRON.toString('utf8').replace('reply 61 ', 'REPLY 61 '));
    expect(changed.equals(WITH_CRON)).toBe(false);
    const reader: PlannedReader = new PlannedReader(WITH_CRON, { hold: readBacks(() => (rewritten ? undefined : ((rewritten = true), reader.inner.rewrite(changed), undefined))) });
    const { subject, ours } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0), onRestart: restart });
    try {
      await subject.started;
      await expect.poll(() => restart.mock.calls.length + followingAt(ours) + 1, { timeout: 3_000, interval: 5 }).toBeGreaterThan(0); // either end
      expect(rewritten).toBe(true);
      expect(restart).toHaveBeenCalledTimes(1);
      expect(followingAt(ours)).toBe(-1);
      expect(batchesBefore(ours, ours.length)).toBe(0);
      expect(counts()['fs.index.window.lost']?.n).toBe(1);
    } finally {
      subject.stop();
      errors.mockRestore();
    }
  });

  it('(b) a file gone while its window is read, the old bytes read through: nothing sent, followed afresh (scalpel-2#3)', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const counts = collectCounts();
    const restart = vi.fn();
    let gone = false;
    const reader: PlannedReader = new PlannedReader(WITH_CRON, { hold: readBacks(() => (gone ? undefined : ((gone = true), reader.inner.remove(), undefined))) });
    const { subject, ours } = twins(reader, WITH_CRON, LONG_WINDOW, { pins: new PinBudget(0), onRestart: restart });
    try {
      await subject.started;
      await expect.poll(() => restart.mock.calls.length, { timeout: 5_000, interval: 5 }).toBe(1);
      expect(followingAt(ours)).toBe(-1);
      expect(batchesBefore(ours, ours.length)).toBe(0);
      expect(counts()['fs.index.window.absent']?.n).toBe(1);
    } finally {
      subject.stop();
      errors.mockRestore();
    }
  });

  // A file replaced during the first read, after its first page was delivered and before its first `following`, a message
  // of that page rewritten under the same uuid: reconciled, its occurrence is lost and nothing replaces it (its uuid was
  // emitted), while the oracle's log still holds and sends it (the panel's gap-sweep#1)
  const OVER_PAGE = (() => {
    const lines = longTranscript(900);
    let size = 0;
    let n = 0;
    while (size < 1024 * 1024 + 2_000) size += lines[n++]!.length + 1;
    return lines.slice(0, n);
  })();
  const rewritten = (() => {
    let size = 0;
    let at = -1;
    OVER_PAGE.forEach((line, i) => {
      size += line.length + 1;
      if (size < 1024 * 1024 && line.includes('"type":"assistant"')) at = i;
    });
    const lines = [...OVER_PAGE];
    lines[at] = lines[at]!.replace(/"text":"[^"]*"/, '"text":"rewritten in the replacement"');
    return Buffer.from(`${lines.join('\n')}\n`);
  })();
  const replacedAtSecondRead = () => {
    const reader: PlannedReader = new PlannedReader(Buffer.from(`${OVER_PAGE.join('\n')}\n`), { hold: (n) => (n === 2 ? (reader.inner.replace(rewritten), undefined) : undefined), cuts: [2] });
    return reader;
  };

  it('(gap-sweep#1) an occurrence lost to a replacement before the first `following` is sent from the pin, as the oracle sends it', async () => {
    const ours = recorder();
    const theirs = recorder();
    const sessionId = sessionOf(Buffer.from(OVER_PAGE[0]!));
    const subject = new Follow({ appSessionId: 'app-first' as AppSessionId, agent: null, emit: ours.emit, index: true, reader: replacedAtSecondRead(), sessionId, window: BIG_WINDOW });
    const oracle = oracleFollow({ appSessionId: 'app-first' as AppSessionId, agent: null, emit: theirs.emit, reader: replacedAtSecondRead(), sessionId, window: BIG_WINDOW });
    try {
      await Promise.all([subject.started, oracle.started]);
      expect(subject.transcriptIndex!.lost).toBeGreaterThan(0); // the case: an occurrence lost before the first `following`
      const windowOf = (sent: readonly Sent[]) => sent.slice(0, followingAt(sent)).filter((s) => s.name === 'session.eventBatch').map((s) => s.text);
      expect(windowOf(ours.sent)).toEqual(windowOf(theirs.sent));
      expect(windowOf(ours.sent).join('')).toContain('"text":'); // not an empty comparison
    } finally {
      subject.stop();
      oracle.stop();
    }
  });
});

// §5's retry bounded (2026-12-15): a first window whose rows the file keeps refusing (IX-26: not ready, no failed check)
// meets neither exit above; what waits behind it is capped at the hard window budget and the wait at WINDOW_WAIT_MAX_MS,
// and past either the follow takes IX-18's read again, nothing it held sent
describe("a first window that stays unreadable is bounded (§5's retry, 2026-12-15)", () => {
  const BASE = longTranscript(60);
  const ALL = longTranscript(400); // the same turns and more after them: appends that keep arriving
  const unreadable = (lost: () => void) => {
    const reader = new OnceReader(Buffer.from(`${BASE.join('\n')}\n`)); // every row read once: the window's rows refused
    const pins = new PinBudget(0); // the window is read from its rows
    const { sent, emit } = recorder();
    const subject = new Follow({ appSessionId: 'app-first' as AppSessionId, agent: null, emit, index: true, reader, sessionId: sessionOf(Buffer.from(BASE[0]!)), window: LONG_WINDOW, pins, onIndexLost: lost });
    return { reader, pins, sent, subject };
  };
  const heldOf = (follow: Follow) => (follow as unknown as { held: unknown[] | null }).held;

  it('what waits behind it past the hard window budget: read again, counted once, nothing it held sent', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const counts = collectCounts();
    const lost = vi.fn();
    const { reader, pins, sent, subject } = unreadable(lost);
    try {
      await subject.started;
      for (let i = BASE.length; i < ALL.length && lost.mock.calls.length === 0; i += 10) {
        reader.inner.append(`${ALL.slice(i, i + 10).join('\n')}\n`);
        await subject.poke();
        const heldBytes = (heldOf(subject) ?? []).reduce<number>((sum, h) => sum + jsonFloor((h as { payload: unknown }).payload), 0);
        expect(heldBytes).toBeLessThanOrEqual(LONG_WINDOW.hard);
      }
      await Promise.resolve();
      expect(lost).toHaveBeenCalledTimes(1);
      expect(subject.transcriptIndex).toBeNull(); // let go, for its owner to read it again
      expect(pins.bytes).toBe(0);
      const counted = counts();
      expect(counted['fs.index.window.overflow']?.n).toBe(1);
      expect(counted['fs.index.dropped']?.n).toBe(1);
      expect(sent.filter((s) => s.name === 'session.eventBatch')).toEqual([]); // nothing held went out
      expect(followingAt(sent)).toBe(-1);
      // what arrives until its owner stops it is not held
      reader.inner.append(`${ALL.slice(-10).join('\n')}\n`);
      await subject.poke();
      expect(heldOf(subject)).toEqual([]);
    } finally {
      subject.stop();
      errors.mockRestore();
    }
  });
});

// A file whose reads, by their number, are refused (`fails`), answered by another file (`cuts`, `cutWhen`) or held (`hold`)
class PlannedReader implements FileReader {
  readonly inner: MemoryFileReader;
  private reads = 0;

  constructor(
    bytes: Buffer,
    private readonly plan: { fails?: readonly number[]; cuts?: readonly number[]; cutWhen?: (offset: number) => boolean; hold?: (n: number, offset: number) => Promise<void> | undefined },
  ) {
    this.inner = new MemoryFileReader(bytes);
  }

  get path(): string {
    return this.inner.path;
  }

  stat(): Promise<FileStat | null> {
    return this.inner.stat();
  }

  async read(offset: number, length: number): Promise<Buffer> {
    const n = (this.reads += 1);
    if (this.plan.fails?.includes(n)) throw Object.assign(new Error('EIO: refused'), { code: 'EIO' });
    const held = this.plan.hold?.(n, offset);
    if (held !== undefined) await held;
    if (this.plan.cuts?.includes(n) || (n > 1 && this.plan.cutWhen?.(offset))) return Buffer.alloc(0);
    return this.inner.read(offset, length);
  }
}

// Tail-first's window from the pin (2026-12-15, the spec's author): a tail-first read's follow pins its suffix under the
// shared budget during its one read, as an event follow's first read does, and places the tail window from it with no
// read of its rows; the pin is given back when the window is answered and at a stop
describe("a tail-first read's window from its pin", () => {
  const TAIL = Buffer.from(`${longTranscript(900).join('\n')}\n`); // past the follower's 1 MiB page: a read in several
  const tailSession = sessionOf(TAIL);
  const tailFollow = (reader: FileReader, startAt: number, pins: PinBudget) => new QuietFollow({ appSessionId: 'app-tail' as AppSessionId, sessionId: tailSession, agent: null, reader, emit: () => true, index: true, window: LONG_WINDOW, startAt, pins });
  const lineStarts = (every: number) => {
    const starts: number[] = [];
    let offset = 0;
    TAIL.toString('utf8').split('\n').slice(0, -1).forEach((line, i) => {
      if (i > 0 && i % every === 0) starts.push(offset);
      offset += Buffer.byteLength(line) + 1;
    });
    return starts;
  };
  const oracleTail = async (startAt: number) => {
    const oracle = oracleFollow({ appSessionId: 'app-tail' as AppSessionId, sessionId: tailSession, agent: null, reader: new MemoryFileReader(TAIL), emit: () => true, window: LONG_WINDOW, startAt, quiet: true });
    await oracle.started;
    const page = await oracle.tailWindow();
    oracle.stop();
    return page;
  };
  // the last start a rung could take whose tail holds a window (the oracle's)
  const withWindow = async () => {
    for (const startAt of lineStarts(97).reverse()) {
      const page = await oracleTail(startAt);
      if (page !== null) return { startAt, page };
    }
    throw new Error('no start whose tail holds a window');
  };

  it("is placed from the pin with no read of its rows, the oracle's window, and the pin given back once answered", async () => {
    const { startAt, page } = await withWindow();
    const pins = new PinBudget(32 * 1024 * 1024);
    const reader = new OnceReader(TAIL); // a row read a second time is refused
    const follow = tailFollow(reader, startAt, pins);
    try {
      await follow.started;
      expect(pins.bytes).toBeGreaterThan(0); // held through the read, until the window is answered
      const ours = await follow.tailWindow();
      expect(JSON.stringify(ours)).toBe(JSON.stringify(page));
      expect(reader.refused).toBe(0);
      expect(pins.bytes).toBe(0);
    } finally {
      follow.stop();
    }
  });

  // the panel's scalpel-4#2: the tail's window read back from its rows reads the window's and nothing older, so a cron
  // entry inside the rung, before the window, that cannot be read back keeps no tail from being answered
  it('a refused pin reads back the window\'s rows only: an older cron row that cannot be read keeps nothing from it', async () => {
    const lines = longTranscript(900, { cronAt: 880 });
    const bytes = Buffer.from(`${lines.join('\n')}\n`);
    const cronLine = lines.findIndex((line) => line.includes('nightly check'));
    const offsetOf = (n: number) => lines.slice(0, n).reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);
    const [cronStart, cronEnd] = [offsetOf(cronLine), offsetOf(cronLine + 1)];
    const startAt = offsetOf(cronLine - 40); // the rung reaches back past the cron entry
    const session = sessionOf(bytes);
    const options = { appSessionId: 'app-tail' as AppSessionId, sessionId: session, agent: null, emit: () => true, window: LONG_WINDOW, startAt, quiet: true } as const;
    const oracle = oracleFollow({ ...options, reader: new MemoryFileReader(bytes) });
    await oracle.started;
    const theirs = await oracle.tailWindow();
    oracle.stop();
    expect(theirs).not.toBeNull();
    expect(theirs!.events.some((event) => JSON.stringify(event).includes('nightly check'))).toBe(false); // the cron entry is before the window
    const inner = new MemoryFileReader(bytes);
    let refuse = false;
    const reader: FileReader = {
      get path() {
        return inner.path;
      },
      stat: () => inner.stat(),
      read: async (offset, length) => {
        if (refuse && offset < cronEnd && offset + length > cronStart) throw new Error('the cron row cannot be read');
        return inner.read(offset, length);
      },
    };
    const follow = new QuietFollow({ ...options, reader, index: true, pins: new PinBudget(0) });
    try {
      await follow.started;
      refuse = true;
      expect(JSON.stringify(await follow.tailWindow())).toBe(JSON.stringify(theirs));
    } finally {
      follow.stop();
    }
  });

  it('a stop mid-read gives the pin back', async () => {
    let opened = () => {};
    const gate = { wait: new Promise<void>((resolve) => (opened = resolve)), open: () => opened() };
    let reads = 0;
    const reader = new PlannedReader(TAIL, { hold: (n) => ((reads = n), n === 3 ? gate.wait : undefined) });
    const pins = new PinBudget(32 * 1024 * 1024);
    const follow = tailFollow(reader, lineStarts(97)[0]!, pins);
    try {
      await until(() => reads >= 3);
      expect(pins.bytes).toBeGreaterThan(0); // the first pages read are pinned
      follow.stop();
      expect(pins.bytes).toBe(0);
      gate.open();
      await follow.started;
      expect(pins.bytes).toBe(0);
    } finally {
      gate.open();
      follow.stop();
    }
  });
});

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
});
