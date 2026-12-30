// RW10 G13: how far what a session did is known (./client.ts), over the product's own bridge.
import { afterEach, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import type { AppSessionId } from '@shared/graph/ids';
import { event } from '../../../../../test/support/agents-events';
import { fakeClient } from '../../../../../test/support/fake-client';
import { at } from '../../../../../test/support/machine';
import { preloadOf } from '../../test-support/preload-of';
import { agentWorkClient } from './client';

const A = at('app-a' as AppSessionId);
afterEach(() => void delete (window as { maws?: unknown }).maws);

it('fills a gap only from an answer that says it has all of it, from the place on, where no opening is to be had', async () => {
  const events = [5, 6, 7].map((seq) => event('turn.started', {}, { seq })) as SessionEvent[];
  const whole = { events, lastSeq: 7, complete: true };
  const from = async (answer: object) => {
    const fake = fakeClient({ 'session.open': { opened: false }, 'session.events': answer });
    window.maws = preloadOf(fake);
    return agentWorkClient().backTo(A, { seq: 5, idx: 0 });
  };
  expect(await from(whole)).toMatchObject({ events: [{ seq: 5 }, { seq: 6 }, { seq: 7 }] });
  expect(await from({ ...whole, historyUnavailable: true }), 'the journal is gone, and this is what was left').toBe(false);
  expect(await from({ ...whole, complete: false })).toBe(false);
  expect(await from({ ...whole, omitted: { events: 1, bytes: 9, seq: 6 } })).toBe(false);
  expect(await from({ ...whole, events: events.slice(1) }), 'the place itself isn’t in it').toBe(false);
});
