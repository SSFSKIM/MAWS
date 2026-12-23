import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { fakeClient } from '../../../../../test/support/fake-client';
import { loadJournal } from '../../../../../test/support/fixtures';
import { Normalizer } from '../../../../engine-host/normalizer';
import { builder, uuid } from '../../transcript/model/test-events';
import { waitForHumanPromptDelivery } from './human-prompt-delivery';

const APP = 'app-delivery' as AppSessionId;
const UUID = uuid('human-prompt');
const message = () => {
  const b = builder();
  return b.emit('user.message', { messageUuid: UUID, content: 'answer', isReplay: true, isSynthetic: false, origin: 'human', bash: null });
};

const optimisticMessage = () => ({ ...message(), isReplay: false });
const lifecycle = () => builder().emit('command.lifecycle', { commandUuid: UUID, state: 'started' });
const fixtureBatches = (name: string) => {
  const normalizer = new Normalizer({ appSessionId: APP, launchId: 'delivery-fixture', sessionId: null });
  return loadJournal('pass3', name).map((row) => ({ seq: row.seq, events: normalizer.push(row) }));
};

describe('delivered human prompt observation', () => {
  it('never delivers the optimistic row of a real queued then cancelled steer', async () => {
    const target = uuid('d7fade79-6f39-40b6-91f3-9998597857b4');
    const batches = fixtureBatches('steer-next-cancelled');
    const matching = batches.flatMap(({ events }) => events).filter((event) =>
      (event.kind === 'user.message' && event.messageUuid === target) || (event.kind === 'command.lifecycle' && event.commandUuid === target));
    expect(matching).toMatchObject([
      { seq: 30, kind: 'user.message', isReplay: false },
      { seq: 31, kind: 'command.lifecycle', state: 'queued' },
      { seq: 35, kind: 'command.lifecycle', state: 'cancelled' },
    ]);
    const fake = fakeClient({ 'session.events': { events: [], lastSeq: 0, complete: true } });
    const abort = new AbortController();
    const delivered = vi.fn();
    const observed = waitForHumanPromptDelivery(APP, target, { signal: abort.signal }, fake.client);
    void observed.then(delivered, () => {});
    try {
      for (const { events } of batches) fake.event('session.eventBatch', { appSessionId: APP, events });
      await Promise.resolve();
      expect(delivered).not.toHaveBeenCalled();
    } finally {
      abort.abort(new Error('cancelled'));
    }
  });

  it.each([
    { name: 'steer-next', target: '42a15931-3c9a-4267-a6b2-09fa5697735d', outSeq: 46, replaySeq: 70, startedSeq: 71 },
    { name: 'steer-now', target: 'e80149ac-ba3a-486a-8d42-b07a6f987698', outSeq: 46, replaySeq: 56, startedSeq: 51 },
  ])('delivers a real $name at started despite its suppressed replay, not at the outgoing row', async ({ name, target, outSeq, replaySeq, startedSeq }) => {
    const batches = fixtureBatches(name);
    const outgoing = batches.find(({ seq }) => seq === outSeq)!.events[0];
    expect(outgoing).toMatchObject({ kind: 'user.message', messageUuid: target, isReplay: false });
    expect(batches.find(({ seq }) => seq === replaySeq)!.events).toEqual([]);
    const fake = fakeClient({ 'session.events': { events: [], lastSeq: 0, complete: true } });
    const abort = new AbortController();
    const delivered = vi.fn();
    const observed = waitForHumanPromptDelivery(APP, uuid(target), { signal: abort.signal }, fake.client);
    void observed.then(delivered, () => {});
    try {
      for (const { seq, events } of batches) {
        if (seq >= startedSeq) break;
        fake.event('session.eventBatch', { appSessionId: APP, events });
      }
      await Promise.resolve();
      expect(delivered).not.toHaveBeenCalled();
      fake.event('session.eventBatch', { appSessionId: APP, events: batches.find(({ seq }) => seq === startedSeq)!.events });
      expect(await observed).toEqual(outgoing);
    } finally {
      abort.abort();
    }
  });

  it.each([
    { source: 'engine replay', row: message() },
    { source: 'disk user row', row: { ...message(), isReplay: false, seq: null } },
  ])('accepts a genuine $source without a lifecycle and returns it rather than the optimistic row', async ({ row }) => {
    const fake = fakeClient({ 'session.events': { events: [optimisticMessage()], lastSeq: 1, complete: true } });
    const observed = waitForHumanPromptDelivery(APP, UUID, {}, fake.client);
    await Promise.resolve();
    fake.event('session.eventBatch', { appSessionId: APP, events: [row] });
    expect(await observed).toEqual(row);
  });

  it.each([
    { first: 'row', firstInSnapshot: true },
    { first: 'started', firstInSnapshot: false },
  ])('correlates $first first across the snapshot/live race (snapshot first: $firstInSnapshot)', async ({ first, firstInSnapshot }) => {
    const fake = fakeClient();
    const observed = waitForHumanPromptDelivery(APP, UUID, {}, fake.client);
    const delivered = vi.fn();
    void observed.then(delivered);
    const row = optimisticMessage();
    const firstEvents = first === 'row' ? [row] : [lifecycle()];
    const secondEvents = first === 'row' ? [lifecycle()] : [row];
    if (firstInSnapshot) await fake.reply('session.events', { events: firstEvents, lastSeq: 1, complete: true });
    else fake.event('session.eventBatch', { appSessionId: APP, events: firstEvents });
    await Promise.resolve();
    expect(delivered).not.toHaveBeenCalled();
    if (firstInSnapshot) fake.event('session.eventBatch', { appSessionId: APP, events: secondEvents });
    else await fake.reply('session.events', { events: secondEvents, lastSeq: 1, complete: true });
    expect(await observed).toEqual(row);
  });

  it('waits for the matching user row, not a different uuid, assistant row or another session’s batch, then unsubscribes', async () => {
    const fake = fakeClient({ 'session.events': { events: [], lastSeq: 0, complete: true } });
    const off = vi.fn();
    const subscribe = fake.client.onSessionEvents.bind(fake.client);
    vi.spyOn(fake.client, 'onSessionEvents').mockImplementation((interest, listener) => {
      const unsubscribe = subscribe(interest, listener);
      return () => { off(); unsubscribe(); };
    });
    const observed = waitForHumanPromptDelivery(APP, UUID, {}, fake.client);
    let delivered = false;
    void observed.then(() => { delivered = true; });
    fake.event('session.eventBatch', { appSessionId: 'other-session', events: [message()] });
    fake.event('session.eventBatch', { appSessionId: APP, events: [{ ...message(), messageUuid: uuid('other') }] });
    fake.event('session.eventBatch', { appSessionId: APP, events: [{ ...message(), parentToolUseId: 'child-tool' }, { ...message(), agentId: 'child', seq: null }] });
    const b = builder();
    b.text('answer', 0, 'not a delivery');
    fake.event('session.eventBatch', { appSessionId: APP, events: b.events });
    await Promise.resolve();
    expect(delivered).toBe(false);
    expect(off).not.toHaveBeenCalled();
    fake.event('session.eventBatch', { appSessionId: APP, events: [message()] });
    expect(await observed).toEqual(message());
    expect(off).toHaveBeenCalledOnce();
  });

  it('allows the caller to cancel an undelivered observation and unsubscribes', async () => {
    const fake = fakeClient({ 'session.events': { events: [], lastSeq: 0, complete: true } });
    const abort = new AbortController();
    const observed = waitForHumanPromptDelivery(APP, UUID, { signal: abort.signal }, fake.client);
    const rejection = expect(observed).rejects.toThrow('cancelled');
    abort.abort(new Error('cancelled'));
    await rejection;
  });

  it('reports a failed events read instead of waiting forever', async () => {
    const fake = fakeClient();
    const observed = waitForHumanPromptDelivery(APP, UUID, {}, fake.client);
    const rejection = expect(observed).rejects.toThrow('cannot read events');
    await Promise.all([rejection, fake.fail('session.events', 'cannot read events')]);
  });
});
