// What the prompt chords and the message arrows stop on, and the step between them (UX wave U3b, landing 2, M7;
// docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 23 and 25, Interfaces §I; acceptance
// 23's and 24's unit halves). Read from hand-made drawn lists.
import { describe, expect, it } from 'vitest';
import { END_ROW } from './keys';
import { isMessageStop, isPromptStop, stepFrom } from './navigation';
import type { Row, RowId, TurnId } from './rows';
import { uuid } from './test-events';

const AT = '2026-12-02T10:00:00.000Z';
const base = (id: string, of: string | null) => ({ id: id as RowId, turnId: of === null ? null : (`turn:${of}` as TurnId), at: AT });
const prompt = (of: string, extra: Partial<Extract<Row, { kind: 'user' }>> = {}): Row => ({
  ...base(`user:${of}`, of), kind: 'user', messageUuid: uuid(`m:${of}`), text: `Look at part ${of}.`, attachments: [], placeholders: [], lines: 1, editable: true, steer: false, dropped: false, ...extra,
});
const answer = (id: string, of: string, extra: Partial<Extract<Row, { kind: 'assistant_text' }>> = {}): Row => ({
  ...base(id, of), kind: 'assistant_text', messageUuid: uuid(`a:${id}`), blockIndex: 0, markdown: `The answer ${id}.`, live: false, phase: 'answer', model: null, ...extra,
});
const peer = (id: string): Row => ({ ...base(id, null), kind: 'agent_message', text: 'From another session.' }) as unknown as Row;
const shell = (id: string, of: string): Row => ({ ...base(id, of), kind: 'bash', command: 'ls', output: '', exitCode: 0 }) as unknown as Row;
const end: Row = { ...base(END_ROW, null), kind: 'request_slot' } as unknown as Row;

describe('the prompt stops', () => {
  it('are the owner’s bubbles, a steer included', () => {
    expect(isPromptStop(prompt('1'))).toBe(true);
    expect(isPromptStop(prompt('1', { steer: true }))).toBe(true); // the owner's words where they were read
  });

  it('are not MAWS’s “You approved” line, a waiting message, an approval beside its message or an answer envelope', () => {
    expect(isPromptStop(prompt('1', { consent: { kind: 'call', subject: 'rm -rf build' } }))).toBe(false);
    expect(isPromptStop(prompt('1', { pending: 'next' }))).toBe(false);
    expect(isPromptStop(prompt('1', { pending: 'held' }))).toBe(false);
    expect(isPromptStop(prompt('1', { unread: true }))).toBe(false);
    expect(isPromptStop(prompt('1', { messageUuid: null, beside: uuid('m:1') }))).toBe(false);
    expect(isPromptStop(prompt('1', { answer: true }))).toBe(false);
  });

  it('are not a peer’s message, the shell row, an answer or the end row', () => {
    for (const row of [peer('p1'), shell('b1', '1'), answer('a1', '1'), end]) expect(isPromptStop(row), row.kind).toBe(false);
  });
});

describe('the message stops', () => {
  it('are the prompt stops and the answers and messages to the person that are not streaming', () => {
    expect(isMessageStop(prompt('1'))).toBe(true);
    expect(isMessageStop(answer('a1', '1'))).toBe(true);
    expect(isMessageStop(answer('c1', '1', { phase: 'commentary', forHuman: true }))).toBe(true);
  });

  it('are not commentary, a streaming answer, a waiting message or the end row', () => {
    expect(isMessageStop(answer('c1', '1', { phase: 'commentary' }))).toBe(false);
    expect(isMessageStop(answer('a1', '1', { live: true }))).toBe(false);
    expect(isMessageStop(prompt('1', { pending: 'next' }))).toBe(false);
    expect(isMessageStop(end)).toBe(false);
  });
});

describe('a step', () => {
  const rows = [prompt('1'), answer('a1', '1'), prompt('2', { consent: { kind: 'call', subject: 'x' } }), prompt('3', { steer: true }), answer('a3', '3'), end];

  it('goes to the next or previous stop past `from`, never `from` itself', () => {
    expect(stepFrom(rows, isPromptStop, 0, 1)).toBe(3); // over the answer and the consent line
    expect(stepFrom(rows, isPromptStop, 3, -1)).toBe(0);
    expect(stepFrom(rows, isPromptStop, 1, -1)).toBe(0);
    expect(stepFrom(rows, isMessageStop, 1, 1)).toBe(3);
  });

  it('answers -1 past either end', () => {
    expect(stepFrom(rows, isPromptStop, 3, 1)).toBe(-1); // the end row is no stop
    expect(stepFrom(rows, isPromptStop, 0, -1)).toBe(-1);
    expect(stepFrom([], isPromptStop, 0, 1)).toBe(-1);
  });

  it('from -1 (nothing in view) goes to the first stop downward and to none upward', () => {
    expect(stepFrom(rows, isPromptStop, -1, 1)).toBe(0);
    expect(stepFrom(rows, isPromptStop, -1, -1)).toBe(-1);
  });
});
