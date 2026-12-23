import { describe, expect, it } from 'vitest';
import type { LogEvent } from 'desk-hub/protocol';
import type { RequestRecord } from '../project/conversation';
import { eventLanding, landedItem } from './landing';
import type { StreamItem } from './stream';

const event = (writer: string, seq: number, kind = 'message') => ({ ts: '2026-10-15T10:00:00.000Z', writer, seq, kind }) as unknown as LogEvent;
const items: StreamItem[] = [
  { kind: 'message', key: 'm1', offset: 1, event: event('mini/s1', 4), session: 's1', from: 'maws-45', text: 'hi' },
  { kind: 'question', key: 'q1', offset: 2, event: event('mini/s1', 5, 'question'), session: 's1', from: 'maws-45', text: 'which?', questions: ['which?'], choices: [], request: 'toolu_async', ref: 'ref-async', answered: null },
  { kind: 'work', key: 'w1', offset: 2, session: 's1' },
  { kind: 'request', key: 'r1', request: 'toolu_native', ref: 'ref-native', session: 's1', ts: null },
];

describe('landedItem', () => {
  it('finds the card a request landing names, whether a request row or a question in the log', () => {
    expect(landedItem({ kind: 'request', request: 'toolu_native' }, items)).toBe('r1');
    expect(landedItem({ kind: 'request', request: 'toolu_async' }, items)).toBe('q1');
  });

  it('finds a message by its writer and seq', () => {
    expect(landedItem({ kind: 'event', writer: 'mini/s1', seq: 4 }, items)).toBe('m1');
    expect(landedItem({ kind: 'event', writer: 'mini/s1', seq: 5 }, items)).toBe('q1');
  });
});

describe('eventLanding', () => {
  const logged = (kind: string, src: unknown) => ({ ...event('mini/s1', 7, kind), src }) as LogEvent;
  const pending = (request: string, toolUseId?: string) =>
    ({ key: request, request, machine: 'mini', raised: { request, session: 's1', tool: 'mcp__doperpowers__AskUserQuestion', input: {}, async: true, ...(toolUseId && { toolUseId }) }, at: 1, pending: true, terminalOnly: false, settled: null }) as unknown as RequestRecord;
  const nowhere = { request: null, message: null, question: null };

  it('lands a <message> on its transcript row, whatever the requests', () => {
    expect(eventLanding(logged('message', 'row-uuid#0'), [pending('row-uuid#0')], false)).toEqual({ ...nowhere, message: 'row-uuid#0' });
  });

  it("lands a question on the card of the request a bridge raised for the same ask, by its id or its call's id", () => {
    expect(eventLanding(logged('question', 'toolu_ask'), [pending('toolu_other'), pending('toolu_ask')], false)).toEqual({ ...nowhere, request: 'toolu_ask' });
    expect(eventLanding(logged('question', 'toolu_ask'), [pending('request-7', 'toolu_ask')], true)).toEqual({ ...nowhere, request: 'request-7' });
  });

  it("lands a question no request waits for on its call's row, once the pending set is checked", () => {
    expect(eventLanding(logged('question', 'toolu_ask'), [pending('toolu_other')], true)).toEqual({ ...nowhere, question: 'toolu_ask' });
    expect(eventLanding(logged('question', 'toolu_ask'), [], false)).toEqual(nowhere); // its request may not be checked yet
  });
});
