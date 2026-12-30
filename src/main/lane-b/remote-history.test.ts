// A remote session's `session.events` read in pages the channel carries (P5 O7 M2, the milestone review's P2; M4's byte
// budget): a subagent's slice, the items and cursors only one path carries, and the ends that must not loop. The launch
// and the parked window read whole over a real link are test/lane-b/remote.test.ts's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { FakeLink } from '../../../test/lane-b/fake-link';
import { readEventsInPages } from './remote-history';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const APP = 'app-1';
const event = (seq: number, idx = 0, text = `${seq}.${idx}`, withSeq = true): SessionEvent =>
  ({ id: `${APP}:L1:${seq}:${idx}`, sessionId: 'eng-1', at: '2026-10-31T00:00:00.000Z', seq: withSeq ? seq : null, agentId: null, parentToolUseId: null, kind: 'notice.posted', level: 'info', text, key: null }) as unknown as SessionEvent;

/** A machine whose journal holds `rows`, answering `session.events` as the engine host does, and `too-large` past `max` bytes. */
function machine(rows: SessionEvent[][], max = 4000) {
  const link = new FakeLink();
  const asked: Array<{ afterSeq: number | null; limit: number | null; agentId?: unknown }> = [];
  link.answers.set('session.events', (input) => {
    const afterSeq = input.afterSeq as number | null;
    const limit = input.limit as number | null;
    asked.push({ afterSeq, limit, ...(input.agentId !== undefined && { agentId: input.agentId }) });
    const after = rows.filter((row) => afterSeq === null || row[0].seq! > afterSeq);
    let taken = after;
    if (limit !== null) {
      let count = 0;
      let end = 0;
      while (end < after.length && (end === 0 || count + after[end].length <= limit)) count += after[end++].length;
      taken = after.slice(0, end);
    }
    // an agent's slice of the page, as C3 answers one: the page's rows, its own events among them
    const events = taken.flat().filter((e) => input.agentId === undefined || e.agentId === input.agentId);
    const output = { events, lastSeq: taken.at(-1)?.[0].seq ?? afterSeq ?? 0, complete: taken.length === after.length };
    if (JSON.stringify(output).length > max) return { ok: false, error: { code: 'too-large' } };
    return { ok: true, output };
  });
  return { link, asked };
}

const read = (link: FakeLink, gaps: Array<{ launchId: string; at: { seq: number } }>, input: Record<string, unknown>) =>
  readEventsInPages(link, input, { launch: () => 'L1', gap: (launchId, at) => void gaps.push({ launchId, at }), tooLarge: () => {}, log: () => {}, pageEvents: 8 });

describe('readEventsInPages', () => {
  // The remote drill-in (2026-11-06): a subagent's slice of a live launch, too large for one answer, is read in pages of
  // the launch as the session's is, each naming the agent, a page whose slice holds none of its events read past, and
  // assembled into one answer. A row of it alone too large for the channel ends the read as history unavailable (a
  // session's gap would mark the session's own transcript), and so does a slice with no launch to page.
  describe('a subagent’s slice', () => {
    const AGENT = 'agent-7';
    const mine = (seq: number, text = 'x'.repeat(700)) => ({ ...event(seq, 0, text), agentId: AGENT }) as unknown as SessionEvent;
    const slice = { appSessionId: APP, afterSeq: null, limit: null, agentId: AGENT };

    it('reads a live launch’s slice too large for one answer in pages naming the agent, past pages with none of its events', async () => {
      const rows = Array.from({ length: 16 }, (_, i) => [i < 8 ? event(i + 1, 0, 'x'.repeat(700)) : mine(i + 1)]);
      const { link, asked } = machine(rows);
      expect(await read(link, [], slice)).toEqual({ ok: true, value: { events: rows.slice(8).flat(), lastSeq: 16, complete: true } });
      expect(asked.length).toBeGreaterThan(2);
      expect(asked.every((a) => a.agentId === AGENT)).toBe(true);
    });

    it('ends as history unavailable at a row of it alone too large, telling no gap of the session’s', async () => {
      const { link } = machine([[mine(1, 'y'.repeat(5000))], [event(2)]]);
      const gaps: Array<{ launchId: string; at: { seq: number } }> = [];
      expect(await read(link, gaps, slice)).toEqual({ ok: true, value: { events: [], lastSeq: 0, complete: true, historyUnavailable: true } });
      expect(gaps).toEqual([]);
    });
  });
});

// P5 O7 M4 (acceptance 12; `rl2.events-budget`): with the machine's endpoint listing the byte budget, every window is read
// within it: a transcript window as one budgeted page with its cursor to what precedes it, a live launch in budgeted pages,
// and an item alone past the budget left out with its place said. Without the capability nothing carries the field.
describe('readEventsInPages within a byte budget', () => {
  const disk = (n: number, text = 'd'.repeat(300)) => Array.from({ length: n }, (_, i) => ({ ...event(i + 1, 0, text, false), id: `${APP}:disk:${i + 1}` }) as unknown as SessionEvent);
  const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

  /** The engine host's two readers under a budget: the transcript's windows (newest, or before a cursor) and the live stream's pages. */
  function budgeted(source: { transcript?: SessionEvent[]; rows?: SessionEvent[][]; earlier?: string }) {
    const link = new FakeLink();
    link.peers = ['rl2.executor.machine', 'rl2.events-budget'];
    const asked: Array<Record<string, unknown>> = [];
    link.answers.set('session.events', (input) => {
      asked.push(input);
      const maxBytes = input.maxBytes as number | undefined;
      if (maxBytes === undefined) return { ok: false, error: { code: 'too-large' } };
      const bound = maxBytes - 256;
      if (source.transcript !== undefined) {
        const all = source.transcript;
        const end = input.before === undefined ? all.length : all.findIndex((e) => e.id === input.before);
        let start = end;
        while (start > 0 && size(all.slice(start - 1, end)) <= bound) start--;
        if (start === end && end > 0) return { ok: true, output: { events: [], lastSeq: 0, complete: true, earlier: all[end - 1].id, omitted: { events: 1, bytes: size(all[end - 1]), seq: null, ...(input.results === true && { items: [{ conversation: 'c1', event: all[end - 1].id, kind: 'user.message', at: all[end - 1].at }] }) } } };
        return { ok: true, output: { events: all.slice(start, end), lastSeq: 0, complete: true, ...(start > 0 && { earlier: all[start].id }) } };
      }
      const rows = source.rows!.filter((row) => input.afterSeq === null || row[0].seq! > (input.afterSeq as number));
      const taken: SessionEvent[][] = [];
      for (const row of rows) {
        if (size([...taken.flat(), ...row]) > bound) {
          if (taken.length === 0) return { ok: true, output: { events: [], lastSeq: row[0].seq, complete: false, omitted: { events: row.length, bytes: size(row), seq: row[0].seq } } };
          break;
        }
        taken.push(row);
      }
      return { ok: true, output: { events: taken.flat(), lastSeq: taken.at(-1)?.[0].seq ?? (input.afterSeq as number | null) ?? 0, complete: taken.length === rows.length, ...(input.afterSeq === null && source.earlier !== undefined && { earlier: source.earlier, olderMessage: true }) } };
    });
    return { link, asked };
  }

  const within = (link: FakeLink, input: Record<string, unknown>) =>
    readEventsInPages(link, input, { launch: () => 'L1', gap: () => {}, tooLarge: () => {}, log: () => {}, budget: true, pageBytes: 4096 });

  it('keeps consecutive omitted disk references in transcript order only on a peer offering them', async () => {
    const transcript = [...disk(4), ...[1, 2].map(i => ({ ...event(i, 0, 'z'.repeat(6000), false), id: 'large' + i } as unknown as SessionEvent))];
    const { link } = budgeted({ transcript });
    link.peers.push('rl2.results');
    const answer = await within(link, { appSessionId: APP, afterSeq: null, limit: null });
    expect(answer).toMatchObject({ ok: true, value: { omitted: { items: [{ event: 'large1' }, { event: 'large2' }] } } });
  });

  it('reads on past a transcript item alone over the budget, answering the rows before it and saying what was left out', async () => {
    const transcript = [...disk(4), { ...event(9, 0, 'z'.repeat(6000), false), id: `${APP}:disk:big` } as unknown as SessionEvent];
    const { link } = budgeted({ transcript });
    const answer = (await within(link, { appSessionId: APP, afterSeq: null, limit: null })) as { ok: true; value: Record<string, unknown> };
    expect(answer.value).toMatchObject({ events: transcript.slice(0, 4), lastSeq: 0, omitted: { events: 1, seq: null } });
    expect(answer.value.earlier).toBeUndefined();
  });

  it('a gap notice cannot make a missing send into a complete range for a relay', async () => {
    const omitted = [event(1, 0, 'z'.repeat(6000))];
    const ask = { appSessionId: APP, afterSeq: 0, limit: null };
    expect(await within(budgeted({ rows: [omitted, [event(2)]] }).link, ask)).toMatchObject({ ok: true, value: { complete: false } });
    expect(await within(budgeted({ rows: [omitted] }).link, ask)).toMatchObject({ ok: true, value: { historyUnavailable: true } });
  });

  // ticket 777: the launch's first page carries the cursor into the transcript before it; the assembled answer keeps it
  it('keeps a live launch’s cursor into the transcript before it, whether its answer took one page or several', async () => {
    const one = budgeted({ rows: [[event(1)], [event(2)]], earlier: 'history-seam:before' });
    expect(await within(one.link, { appSessionId: APP, afterSeq: null, limit: null })).toEqual({ ok: true, value: { events: [event(1), event(2)], lastSeq: 2, complete: true, earlier: 'history-seam:before', olderMessage: true } });
    const rows = Array.from({ length: 10 }, (_, i) => [event(i + 1, 0, 'r'.repeat(900))]);
    const several = budgeted({ rows, earlier: 'history-seam:before' });
    const answer = (await within(several.link, { appSessionId: APP, afterSeq: null, limit: null })) as { ok: true; value: { events: SessionEvent[]; earlier?: string; olderMessage?: true } };
    expect(several.asked.length).toBeGreaterThan(1);
    expect(answer.value.events).toEqual(rows.flat());
    expect(answer.value.earlier).toBe('history-seam:before');
    expect(answer.value.olderMessage).toBe(true); // and what it says of that history
  });

  it('reads again without the budget when the engine host behind the endpoint refuses it (`invalid_input`)', async () => {
    const link = new FakeLink();
    link.peers = ['rl2.events-budget'];
    const asked: Array<Record<string, unknown>> = [];
    link.answers.set('session.events', (input) => {
      asked.push(input);
      if (input.maxBytes !== undefined) return { ok: false, error: { code: 'invalid_input', message: 'Unrecognized key: "maxBytes"' } };
      return { ok: true, output: { events: [event(1)], lastSeq: 1, complete: true } };
    });
    expect(await within(link, { appSessionId: APP, afterSeq: null, limit: null })).toEqual({ ok: true, value: { events: [event(1)], lastSeq: 1, complete: true } });
    expect(asked.map((a) => a.maxBytes)).toEqual([4096, undefined]);
  });

  // Fix wave 2 (finding 4): M2's pager steps over a live row by its seq; a transcript read from disk has none, and
  // answers its first items whatever the cursor, so an item alone past the channel ends the read with M2's bar.
  it('ends M2’s read of a transcript whose first item alone is too large for the channel with the bar, no gap and a bounded number of reads', async () => {
    const link = new FakeLink();
    const asked: unknown[] = [];
    link.answers.set('session.events', (input) => (asked.push(input), { ok: false, error: { code: 'too-large' } }));
    const said = { gaps: [] as unknown[], tooLarge: [] as string[] };
    const answer = await readEventsInPages(link, { appSessionId: APP, afterSeq: null, limit: null }, { launch: () => 'L1', gap: (launchId, at) => void said.gaps.push({ launchId, at }), tooLarge: (window) => void said.tooLarge.push(window), log: () => {}, pageEvents: 8 });
    expect(answer).toEqual({ ok: true, value: { events: [], lastSeq: 0, complete: true, historyUnavailable: true } });
    expect(said).toEqual({ gaps: [], tooLarge: ['newest'] });
    expect(asked.length).toBeLessThan(20);
  });
});
