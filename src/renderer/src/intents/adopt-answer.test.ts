// RW6: an answer whose end only main still knew, told to its request's card.
import { beforeEach, expect, it } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { item } from '../../../../test/support/builders';
import { fakeClient } from '../../../../test/support/fake-client';
import { useAttention } from '../stores/attention';
import { adoptAnswer } from './adopt-answer';

const TO = 'm/s-1' as AppSessionId;
beforeEach(() => void useAttention.setState({ bySession: new Map(), deliveries: new Map() }));

// the defect: its own write is heard by the listener that waited for the request, which writes again, without end
it.each([
  ['B', 'unconfirmed'],
  ['A', 'failed'],
] as const)('nobody can say about, is said once the request is listed (lane %s)', (lane, phase) => {
  const request = item(TO, 'permission', '2026-12-28T00:00:00Z');
  adoptAnswer(fakeClient().client, { to: TO, request: request.request.requestId, appearance: null, lane, stands: 'unknown' }, 'nobody can say');
  useAttention.setState({ bySession: new Map([[TO, [request]]]) });
  expect(useAttention.getState().deliveries.get(request.id)).toMatchObject({ phase, detail: 'nobody can say' });
});
