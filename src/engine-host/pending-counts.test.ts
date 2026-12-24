// `engine.pendingItems`'s answer (P5 O10; review of the lane B notify follow-up): per session, how many of its broker
// items wait on an answer, never the items themselves.
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId } from '@shared/graph/ids';
import { commands } from '@shared/ipc/schema/engine';
import { pendingCounts } from './pending-counts';

const item = (app: string, n: number, state: AttentionItem['state'], fields: Partial<AttentionItem> = {}): AttentionItem =>
  ({
    id: `att-${app}-${n}`,
    appSessionId: app,
    sessionId: null,
    kind: 'question',
    request: { requestId: `rq-${app}-${n}`, toolUseId: null, taskId: null, agentId: null },
    summary: 'Which way?',
    createdAt: '2026-10-28T00:00:00.000Z',
    state,
    stateChangedAt: '2026-10-28T00:00:00.000Z',
    expiresAt: null,
    ...fields,
  }) as AttentionItem;

const row = (app: string, items: AttentionItem[]) => ({ status: () => ({ appSessionId: app as AppSessionId }), brokerItems: () => items });

describe('engine.pendingItems’s answer', () => {
  it('counts each session’s items that wait on an answer, and leaves out a session with none', () => {
    const answer = pendingCounts([
      row('app-1', [item('app-1', 1, 'pending'), item('app-1', 2, 'delivered'), item('app-1', 3, 'confirmed'), item('app-1', 4, 'retired')]),
      row('app-2', [item('app-2', 1, 'pending', { kind: 'error', request: { requestId: null, toolUseId: null, taskId: null, agentId: null } })]),
      row('app-3', []),
    ]);
    expect(answer).toEqual({ sessions: [{ appSessionId: 'app-1', waiting: 1 }] }); // UC-1: the delivered one waits on nothing
    expect(commands['engine.pendingItems'].output.parse(answer)).toEqual(answer);
  });
});
