// The question sheet's C5, M5 (docs/doperpowers/plans/2026-11-27-question-sheet-c5-maws-run.md, §Y, F23, F39; the
// regression rows A11 and A9(d)): what the live normaliser makes of MAWS's ring, over the wire sitting's recordings of the
// real engine and sminos as MAWS's journal holds them (`ringJournal`: a `sheet_ring` row before each ring). A ring is a
// ring by the uuid MAWS journaled, never by its words. A filled ring is no message of the person's: its turn opens at the
// engine's echo, headed by one line of the sheet's delivery. A dropped ring publishes nothing, row by row: no message, no
// notice, no turn, no state change, so the session's phase never moves (§Y's last point, held, not logged as a limit).
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { SHEET_RING, SHEET_RING_DROP } from '@shared/maws/sheet-ring';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import { ringJournal } from '../../test/support/sheet-ring-journal';
import { Normalizer } from './normalizer';

const APP = 'app-sheet-ring' as AppSessionId;
const fresh = () => new Normalizer({ appSessionId: APP, launchId: 'ring', sessionId: null });
/** Each row's events, in order. */
const perRow = (rows: JournalRow[]): { row: JournalRow; events: SessionEvent[] }[] => {
  const normalizer = fresh();
  return rows.map((row) => ({ row, events: normalizer.push(row) }));
};
const main = (event: SessionEvent) => event.parentToolUseId === null;
const of = <K extends SessionEvent['kind']>(events: SessionEvent[], kind: K) => events.filter((e): e is Extract<SessionEvent, { kind: K }> => e.kind === kind && main(e));
const seqOf = (rows: JournalRow[], test: (row: JournalRow) => boolean) => rows.find(test)!.seq;
const lifecycle = (uuid: string, state: string) => (row: JournalRow) => row.direction === 'in' && (row.frame as { type?: unknown }).type === 'command_lifecycle' && (row.frame as { command_uuid?: unknown }).command_uuid === uuid && (row.frame as { state?: unknown }).state === state;
const echo = (uuid: string) => (row: JournalRow) => row.direction === 'in' && (row.frame as { type?: unknown }).type === 'user' && (row.frame as { uuid?: unknown }).uuid === uuid;
const ringRow = (uuid: string) => (row: JournalRow) => row.direction === 'meta' && (row.frame as { event?: unknown }).event === 'sheet_ring' && (row.frame as { messageUuid?: unknown }).messageUuid === uuid;
/** Nothing a person could see: a lifecycle, the engine's init, a sample. */
const QUIET = new Set<SessionEvent['kind']>(['command.lifecycle', 'session.init', 'usage.sample', 'plugin.load_issue']);
const personsRing = (events: SessionEvent[]) => of(events, 'user.message').filter((e) => !e.isSynthetic && JSON.stringify(e.content).includes('The human answered questions on your sheet.'));

describe('a filled ring, live (W1)', () => {
  const { rows, rings } = ringJournal('w1');
  const [ring] = rings as [string];
  const played = perRow(rows);
  const all = played.flatMap((p) => p.events);
  const at = (seq: number) => played.find((p) => p.row.seq === seq)!.events;

  it('at its echo the held state, then its turn, headed by the sheet’s line naming no question', () => {
    const events = at(seqOf(rows, echo(ring))).filter(main);
    expect(events.map((e) => e.kind)).toEqual(['session.state', 'turn.started', 'user.message']);
    expect(events[1]).toMatchObject({ kind: 'turn.started', userMessageUuid: ring, origin: 'task-notification' });
    expect(events[2]).toMatchObject({ kind: 'user.message', messageUuid: ring, isSynthetic: true, origin: 'task-notification', arrival: [{ class: 'sheet', deliveries: [], ring: true }] });
    const ended = of(all, 'turn.ended').filter((e) => e.userMessageUuids.includes(ring as never));
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ result: 'success', origin: 'human' }); // the queue's release as after any prompt's turn
  });
});

describe('a dropped ring, live (W2; regression row A11)', () => {
  const { rows, rings } = ringJournal('w2');
  const played = perRow(rows);

  it('two rings: each, from its write to its `completed`, publishes nothing a person could see, row by row', () => {
    expect(rings).toHaveLength(2);
    for (const ring of rings) {
      const from = seqOf(rows, ringRow(ring));
      const to = seqOf(rows, lifecycle(ring, 'completed'));
      for (const { row, events } of played.filter((p) => p.row.seq >= from && p.row.seq <= to)) {
        expect(events.filter((e) => main(e) && !QUIET.has(e.kind)).map((e) => e.kind), `row ${row.seq}`).toEqual([]);
      }
    }
  });
});

describe('a ring dropped with a person’s message behind it (W12)', () => {
  const { rows, rings } = ringJournal('w12');
  const [ring] = rings as [string];
  const played = perRow(rows);
  const all = played.flatMap((p) => p.events);

  it('publishes nothing; the person’s message’s turn opens at its own start, after the ring’s `completed`', () => {
    const from = seqOf(rows, ringRow(ring));
    const to = seqOf(rows, lifecycle(ring, 'completed'));
    expect(played.filter((p) => p.row.seq >= from && p.row.seq <= to).flatMap((p) => p.events).filter((e) => main(e) && !QUIET.has(e.kind) && !(e.kind === 'user.message' && e.origin === 'human')).map((e) => e.kind)).toEqual([]);
    const started = of(all, 'turn.started');
    expect(started).toHaveLength(1);
    expect(started[0]!.seq).toBeGreaterThan(to);
    expect(of(all, 'turn.ended').map((e) => e.userMessageUuids)).toEqual([[started[0]!.userMessageUuid]]);
  });
});

describe('a ring folded into a running turn (W5)', () => {
  const { rows, rings } = ringJournal('w5');
  const [ring] = rings as [string];
  const all = perRow(rows).flatMap((p) => p.events);

  it('joins the turn and leaves nothing: no line, no notice, and the turn’s end is its own prompt’s', () => {
    expect(of(all, 'user.message').filter((e) => e.messageUuid === ring)).toEqual([]);
    expect(of(all, 'notice.posted')).toEqual([]);
    const ends = of(all, 'turn.ended');
    expect(ends.some((e) => e.userMessageUuids.includes(ring as never))).toBe(false);
    expect(of(all, 'turn.started')).toHaveLength(ends.length);
  });
});

describe('a ring stopped at its start (W7)', () => {
  it('never echoed (`-w7-zero`): no turn is published for it, and the person’s message after is theirs', () => {
    const { rows, rings } = ringJournal('w7-zero');
    const [ring] = rings as [string];
    const all = perRow(rows).flatMap((p) => p.events);
    expect(of(all, 'turn.started').map((e) => e.userMessageUuid)).not.toContain(ring);
    expect(of(all, 'turn.ended').filter((e) => e.userMessageUuids.includes(ring as never))).toEqual([]);
    expect(of(all, 'turn.started')).toHaveLength(of(all, 'turn.ended').length);
    expect(personsRing(all)).toEqual([]);
  });
});

describe('what is a ring, live (regression row A9(d))', () => {
  const row = (seq: number, direction: string, frame: Record<string, unknown>) => parseJournalRow({ seq, direction, at: '2026-11-28T10:00:00.000Z', frame });
  const write = (seq: number, uuid: string, content: string) => row(seq, 'out', { type: 'user', uuid, message: { role: 'user', content }, parent_tool_use_id: null, origin: { kind: 'human' }, priority: 'next' });

  it('the ring’s own text written with no `sheet_ring` row is the person’s message', () => {
    const events = fresh().push(write(1, 'u-typed', SHEET_RING));
    expect(events.map((e) => [e.kind, (e as { origin?: unknown }).origin])).toEqual([['user.message', 'human']]);
  });

  it('a hook’s drop of a person’s prompt for another reason is still a notice; the ring’s reason is none', () => {
    const informational = (seq: number, reason: string) => row(seq, 'in', { type: 'system', subtype: 'informational', content: `Prompt dropped by a hook: ${reason}`, level: 'warning', prevent_continuation: true, prompt_submit_outcome: { kind: 'dropped_by_hook', prompt_kept: false, reason }, uuid: `w-${seq}`, session_id: 's' });
    const normalizer = fresh();
    expect(normalizer.push(informational(1, SHEET_RING_DROP))).toEqual([]);
    expect(normalizer.push(informational(2, 'the review gate held it')).map((e) => [e.kind, (e as { text?: unknown }).text])).toEqual([['notice.posted', 'Prompt dropped by a hook: the review gate held it']]);
  });
});
