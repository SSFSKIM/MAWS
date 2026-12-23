import { describe, expect, it } from 'vitest';
import type { RequestId } from '@shared/graph/ids';
import type { PendingAsk } from '@shared/maws/ask';
import { AskTable } from './asks';

const ask = (askId: string, blocking: boolean): PendingAsk => ({
  askId, toolUseId: null, requestId: `r-${askId}` as RequestId, blocking, title: null, context: null,
  questions: [{ id: 'q1', question: 'Proceed?', modality: 'choice', options: [{ label: 'Yes' }] }], openedAt: '2026-10-05T00:00:00.000Z',
});

describe('AskTable (residue 12: pending → answering → removed, or pending again)', () => {
  it('lists pending and answering asks; a claim takes a pending ask once', () => {
    const table = new AskTable();
    table.open(ask('a', true), { blocking: true, resolve: () => {} });
    table.open(ask('b', false), { blocking: false });
    expect(table.list().map((a) => a.askId)).toEqual(['a', 'b']);
    expect(table.get('b')?.askId).toBe('b');
    expect(table.claim('a')?.askId).toBe('a');
    expect(table.claim('a')).toBeNull(); // answering: a second submit is not_pending
    expect(table.claim('zz')).toBeNull();
    expect(table.list().map((a) => a.askId)).toEqual(['a', 'b']); // an ask being answered is still listed
  });

  it('counts the async asks it holds (the blocking ones are calls in flight, counted by the server)', () => {
    const table = new AskTable();
    table.open(ask('a', true), { blocking: true, resolve: () => {} });
    table.open(ask('b', false), { blocking: false });
    table.open(ask('c', false), { blocking: false });
    expect(table.asyncCount).toBe(2);
    table.claim('b');
    expect(table.asyncCount).toBe(2);
    table.commit('b');
    expect(table.asyncCount).toBe(1);
  });
});
