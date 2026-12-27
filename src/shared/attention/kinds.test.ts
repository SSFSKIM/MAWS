// UC-1 (the UX wave's U1a, Interfaces §A): what waits, by its call. An item waits while `pending` alone; an
// answer written (`delivered`) waits nowhere, though the engine has not yet shown that it acted.
import { describe, expect, it } from 'vitest';
import type { AttentionItem } from '../graph/attention';
import type { AppSessionId, AttentionId, RequestId, ToolUseId } from '../graph/ids';
import { waitingByCall } from './kinds';

const at = (minute: number) => `2026-11-12T10:${String(minute).padStart(2, '0')}:00.000Z`;
function entry(id: string, over: Partial<AttentionItem> & { call?: string | null; request?: AttentionItem['request'] } = {}): AttentionItem {
  const { call = null, ...rest } = over;
  return {
    id: id as AttentionId,
    appSessionId: 'app-1' as AppSessionId,
    sessionId: null,
    kind: 'permission',
    request: { requestId: `req-${id}` as RequestId, toolUseId: call as ToolUseId | null, taskId: null, agentId: null },
    summary: 'Bash: echo made-up',
    createdAt: at(0),
    state: 'pending',
    stateChangedAt: at(0),
    expiresAt: null,
    ...rest,
  };
}

describe('waitingByCall', () => {
  it('maps each waiting request to its call, oldest first when two name one call; answered and confirmed items are not in it', () => {
    const map = waitingByCall([
      entry('pending', { call: 'toolu_1', createdAt: at(2) }),
      entry('delivered', { call: 'toolu_2', state: 'delivered' }),
      entry('confirmed', { call: 'toolu_3', state: 'confirmed' }),
      entry('older', { call: 'toolu_1', kind: 'question', createdAt: at(1) }),
      entry('no-call'),
      entry('notice', { call: 'toolu_4', kind: 'error', request: { requestId: null, toolUseId: 'toolu_4' as ToolUseId, taskId: null, agentId: null } }),
    ]);
    expect([...map.keys()]).toEqual(['toolu_1']);
    expect(map.get('toolu_1' as ToolUseId)?.id).toBe('older');
  });

  // The question sheet's C3 M4 (§H, S10): a sheet question waits on the person but marks no call, bare or lifted.
  it('skips a sheet question’s item, by its bare id and by the address a window holds', () => {
    const sheet = 'sheet:5eed0000-0000-4000-8000-000000000042:q1';
    const map = waitingByCall([
      entry(sheet, { call: 'toolu_sheet', kind: 'async_input' }),
      entry(`machine-ref-0000000001/${sheet}`, { call: 'toolu_sheet_lifted', kind: 'async_input' }),
      entry('asked', { call: 'toolu_async', kind: 'async_input' }),
    ]);
    expect([...map.keys()]).toEqual(['toolu_async']);
  });
});
