// RW10 P4: where the present may take the far window's place, and where it may not.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { EventId } from '@shared/graph/ids';
import { applyEvents, createState } from '../model/reduce';
import { rowsOf } from '../model/derive';
import type { RowId } from '../model/rows';
import { BASH_RESULT, builder, uuid, type Builder } from '../model/test-events';
import { nameOfRow } from '../model/keys';
import { meetingAt } from './join';

const state = (events: SessionEvent[]) => applyEvents(createState(null, null), events);
const from = (build: (b: Builder) => void) => {
  const b = builder();
  build(b);
  return state(b.events);
};
const bash = (b: Builder, id: string, done = true) => {
  b.toolUse(id, 'Bash', { command: `echo ${id}` });
  if (done) b.result(id, 'ok', { structured: BASH_RESULT('ok') as never });
};
const talk = (more?: (b: Builder) => void) => (b: Builder) => {
  b.turn('u1');
  bash(b, 't1');
  b.text('m1', 0, 'first');
  b.end(['u1']);
  b.turn('u2');
  bash(b, 't2');
  more?.(b);
};
const at = (id: string) => id as RowId;
const meet = (row: string, far: ReturnType<typeof state>, now: ReturnType<typeof state>) => meetingAt(at(row), { state: far }, now).is;

describe('whether the present can take the window’s place', () => {
  it('can where both list the same from the row on, whatever the present has after it', () => {
    const now = from(talk((b) => { b.text('m2', 0, 'second'); b.end(['u2']); b.turn('u3'); b.text('m3', 0, 'third'); }));
    expect(meet('text:m1:0', from(talk()), now)).toBe('joined');
    expect(meet('user:u2', from(talk((b) => b.text('m2', 0, 'second'))), now)).toBe('joined');
  });
  it('cannot at a row the present only has as a witness of what it holds from a place on', () => {
    const b = builder();
    talk((more) => more.text('m2', 0, 'second'))(b);
    const events = b.events.map((event) => ({ ...event, id: `app:l:${event.seq}:0` as EventId }));
    const place = events.find((event) => event.kind === 'user.message' && event.messageUuid === uuid('u2'))!;
    const now = applyEvents(createState(null, null, { seq: place.seq!, idx: 0 }), events);
    expect(meet('text:m1:0', state(events), now)).toBe('apart');
    expect(meet('user:u2', state(events), now)).toBe('joined');
  });
  it('names a row by its message, its block or its first call, whichever way it is drawn', () => {
    const rows = rowsOf(from(talk((b) => { b.text('m2', 0, 'second'); })));
    for (const row of rows.filter(({ kind }) => ['user', 'assistant_text', 'group', 'cell'].includes(kind))) expect(nameOfRow(row.id), row.id).not.toBeNull();
    expect(nameOfRow(at('group:cell:think:m1:0'))).toBe('think:m1:0');
    expect(nameOfRow(at('cell:reads:t9'))).toBe('call:t9');
    expect(nameOfRow(at('boundary:e4'))).toBeNull();
    expect(nameOfRow(at('divider:turn:u1'))).toBeNull();
  });
  it('cannot where one side holds a call the other took back, wherever it stands', () => {
    const [with_, without] = [from(talk((b) => { bash(b, 'x'); b.text('m2', 0, 'second'); })), from(talk((b) => b.text('m2', 0, 'second')))];
    expect(meet('user:u2', with_, without)).toBe('apart');
    expect(meet('user:u2', without, with_)).toBe('apart');
    const taken = from(talk((b) => { bash(b, 'x'); b.emit('boundary.retraction', { reason: 'refusal', retractedMessageUuids: [uuid('msg-x-u0')], fallbackModel: null } as never); b.text('m2', 0, 'second'); }));
    expect(meet('user:u2', with_, taken)).toBe('apart');
    expect(meet('user:u2', without, taken)).toBe('joined');
  });
  it('cannot where a group of the same name holds another call', () => {
    const [far, now] = [from(talk((b) => bash(b, 'x'))), from(talk((b) => bash(b, 'y')))];
    expect(rowsOf(far).some((row) => rowsOf(now).some((other) => other.id === row.id))).toBe(true);
    expect(meet('cell:t2', far, now)).toBe('apart');
  });
  it('cannot at something one side has not finished', () => {
    const running = (b: Builder) => { b.turn('u1'); bash(b, 't1', false); };
    expect(meet('cell:t1', from(running), from(running))).toBe('apart');
    expect(meet('user:u1', from(running), from(running))).toBe('joined');
  });
  it('cannot where the window holds what the present doesn’t', () => {
    expect(meet('user:u2', from(talk((b) => b.text('m2', 0, 'second'))), from(talk()))).toBe('apart');
  });
  it('cannot at a prompt the window holds a part of', () => {
    const held = from(talk());
    const prompt = held.turns.get(held.order[1]!)!.events.find((event) => event.kind === 'user.message')!.id;
    expect(meetingAt(at('user:u2'), { state: held, part: new Map([[prompt, {}]]) }, from(talk())).is).toBe('apart');
  });
  it('waits for what the present holds in its light form, and says which', () => {
    const now = from(talk((b) => b.text('m2', 0, 'second')));
    const event = now.turns.get(now.order[1]!)!.events.findLast((one) => one.kind === 'assistant.block.complete')!.id;
    const light = { ...now, cut: { unread: new Set<EventId>([event]), heads: new Set<EventId>(), witnesses: new Set<EventId>() } };
    expect(meetingAt(at('user:u2'), { state: from(talk()) }, light)).toEqual({ is: 'light', events: [event] });
    expect(meet('user:u2', from(talk()), now)).toBe('joined');
  });
  it('doesn’t wait for a witness, which is read by nobody but who needs all of it', () => {
    const now = from(talk());
    const prompt = now.turns.get(now.order[1]!)!.events.find((event) => event.kind === 'user.message')!.id;
    expect(meetingAt(at('user:u2'), { state: from(talk()) }, { ...now, cut: { unread: new Set<EventId>(), heads: new Set<EventId>(), witnesses: new Set<EventId>([prompt]) } })).toEqual({ is: 'joined' });
  });
  it('does not count the turns the present shows as taken back', () => {
    const now = from((b) => { talk((c) => c.end(['u2']))(b); });
    const hidden = { ...now, hidden: { turns: new Set([now.order[1]!]), fromTurn: now.order[1]!, branches: new Map() } as never };
    expect(meet('text:m1:0', from(talk()), hidden)).toBe('apart');
  });
});
