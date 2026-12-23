import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId, EventId, SessionId } from '@shared/graph/ids';
import type { ReplayProgress } from '@shared/ipc/schema/session';
import type { JournalRow } from '@shared/wire/journal';
import { loadJournal } from '../../../../test/support/fixtures';
import { ReplayClock } from './clock';
import { ReplayRunner, type RowNormalizer } from './runner';

const APP = 'app-replay-1' as AppSessionId;
const RUN = 'rp_00000000-0000-4000-8000-000000000001' as SessionId;

const unknownEvent = (row: JournalRow): SessionEvent => ({
  id: `row:${row.seq}` as EventId,
  sessionId: RUN,
  at: row.at,
  seq: row.seq,
  agentId: null,
  parentToolUseId: null,
  kind: 'frame.unknown',
  frameType: String((row.frame as { type?: unknown }).type ?? 'unknown'),
  subtype: null,
});

// A normaliser that records every row it is handed and answers one event per row.
function collecting(): RowNormalizer & { rows: JournalRow[] } {
  const rows: JournalRow[] = [];
  return {
    rows,
    normalize(row) {
      rows.push(row);
      return [unknownEvent(row)];
    },
  };
}

function harness(speed: ConstructorParameters<typeof ReplayClock>[0]['speed'] = 'instant') {
  const batches: SessionEvent[][] = [];
  const progress: ReplayProgress[] = [];
  const clock = new ReplayClock({ speed });
  const runner = new ReplayRunner({ appSessionId: APP, sessionId: RUN, clock, emit: (events) => void batches.push(events), progress: (p) => void progress.push(p) });
  return { runner, progress, events: () => batches.flat(), states: () => progress.map((p) => p.state) };
}

const row = (seq: number, atMs: number, direction: JournalRow['direction'] = 'in', frame: unknown = { type: 'assistant', session_id: 'orig' }): JournalRow => ({
  seq,
  direction,
  at: new Date(Date.UTC(2026, 8, 28, 10) + atMs).toISOString(),
  frame,
});

describe('replay runner plays a journal through the normaliser', () => {
  afterEach(() => void vi.useRealTimers());

  it('hands the normaliser exactly the in and out rows of pass2/rewind.jsonl, in order, with the run\'s session id', async () => {
    const rows = loadJournal('pass2', 'rewind');
    const normalizer = collecting();
    const { runner, progress } = harness();
    await runner.runJournal(rows, normalizer);
    const played = rows.filter((r) => r.direction === 'in' || r.direction === 'out');
    expect(normalizer.rows.filter((r) => r.direction === 'in')).toHaveLength(rows.filter((r) => r.direction === 'in').length);
    expect(normalizer.rows.filter((r) => r.direction === 'out')).toHaveLength(rows.filter((r) => r.direction === 'out').length);
    expect(normalizer.rows.map((r) => r.seq)).toEqual(played.map((r) => r.seq));
    const original = new Set(rows.map((r) => (r.frame as { session_id?: unknown }).session_id).filter((id) => typeof id === 'string'));
    expect(original.size).toBeGreaterThan(0);
    for (const handed of normalizer.rows) {
      const frame = handed.frame as { session_id?: unknown };
      if ('session_id' in frame) expect(frame.session_id).toBe(RUN);
    }
    // The fixture itself is untouched.
    expect(rows.some((r) => original.has((r.frame as { session_id?: string }).session_id ?? ''))).toBe(true);
    expect(progress.at(-1)).toMatchObject({ appSessionId: APP, state: 'done', index: played.length, total: played.length, speed: 'instant', message: null });
  });

  it("'instant' yields after every batch: a record whose events cross the 500 boundary leaves its remainder for the next turn", async () => {
    const rows = [...Array.from({ length: 499 }, (_, i) => row(i + 1, i)), row(500, 499, 'in', { type: 'assistant', twoEvents: true }), ...Array.from({ length: 3 }, (_, i) => row(501 + i, 500 + i))];
    const normalizer: RowNormalizer = {
      normalize: (r) => ((r.frame as { twoEvents?: boolean }).twoEvents ? [unknownEvent(r), { ...unknownEvent(r), id: `row:${r.seq}#1` as EventId }] : [unknownEvent(r)]),
    };
    // Two batches emitted in one turn of the event loop would share a turn number.
    let turn = 0;
    let turning = false;
    const turns: number[] = [];
    const sizes: number[] = [];
    const clock = new ReplayClock({ speed: 'instant' });
    const runner = new ReplayRunner({
      appSessionId: APP,
      sessionId: RUN,
      clock,
      emit: (events) => {
        if (!turning) {
          turning = true;
          turn += 1;
          setImmediate(() => (turning = false));
        }
        turns.push(turn);
        sizes.push(events.length);
      },
      progress: () => {},
    });
    await runner.runJournal(rows, normalizer);
    expect(sizes).toEqual([500, 4]);
    expect(new Set(turns).size).toBe(turns.length);
    expect(runner.materialized().map((e) => e.id).slice(498, 501)).toEqual(['row:499', 'row:500', 'row:500#1']);
  });

  it('pause, resume, a speed change and stop reach the clock and are reported', async () => {
    vi.useFakeTimers();
    const { runner, events, progress, states } = harness(1);
    const rows = Array.from({ length: 10 }, (_, i) => row(i + 1, i * 1000));
    const done = runner.runJournal(rows, collecting());
    await vi.advanceTimersByTimeAsync(1000);
    expect(events()).toHaveLength(2);
    runner.control('pause');
    await vi.advanceTimersByTimeAsync(5000);
    expect(events()).toHaveLength(2);
    runner.control('resume');
    runner.control(undefined, 4);
    expect(progress.at(-1)).toMatchObject({ state: 'running', speed: 4 });
    await vi.advanceTimersByTimeAsync(250);
    expect(events()).toHaveLength(3);
    runner.control('stop');
    await done;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(events()).toHaveLength(3);
    expect(states()).toEqual(['running', 'paused', 'running', 'running', 'stopped']);
    expect(runner.state).toBe('stopped');
    runner.control('resume'); // a stopped run stays stopped
    expect(states().at(-1)).toBe('stopped');
  });

  it('a done run can still be stopped; a normaliser that throws ends the run in error', async () => {
    const ok = harness();
    await ok.runner.runJournal([row(1, 0)], collecting());
    ok.runner.control('pause');
    ok.runner.control('stop');
    expect(ok.states()).toEqual(['running', 'done', 'stopped']);

    const bad = harness();
    await bad.runner.runJournal([row(1, 0), row(2, 10)], {
      normalize: (r) => {
        if (r.seq === 2) throw new Error('unexpected frame');
        return [unknownEvent(r)];
      },
    });
    expect(bad.progress.at(-1)).toMatchObject({ state: 'error', index: 1, message: 'unexpected frame' });
    expect(bad.events()).toHaveLength(1);
  });
});
