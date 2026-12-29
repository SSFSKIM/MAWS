// RW8: a read the machine can't judge yet, since sminos has not said whose its sessions are, is held at the gate and
// decided once it has, on a channel stand-in with fake time: a read and a subscription, never an act; at most HELD_MAX
// of a channel's, none past HELD_MS, and none once the channel ended. What such a refusal is, is authorize.ts'
// (grades.test.ts).
import type { ActMessage, CallMessage, EndpointMessage, SubMessage } from 'org-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { AuthorizeRequest, Decision } from '../../src/endpoint/authorize';
import type { RemoteChannel } from '../../src/endpoint/channels';
import { Gate, HELD_MAX, HELD_MS } from '../../src/endpoint/gate';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function lab() {
  const settled = new Set<() => void>();
  const asked: AuthorizeRequest[] = [];
  const run: string[] = [];
  const sent: EndpointMessage[] = [];
  const closers: Array<() => void> = [];
  const over = new Set<string>();
  const state = { settling: true, decision: { ok: false, reason: 'unavailable', settling: true } as Decision, closed: false };
  const gate = new Gate({
    authorize: async (request) => (asked.push(request), state.decision),
    records: { settling: () => state.settling, onSettled: (listener) => (settled.add(listener), () => settled.delete(listener)) },
    now: () => Date.now(),
    log: () => {},
  });
  gate.setExecutors({ call: (_c, m) => void run.push(m.id), sub: (_c, m) => void run.push(m.sub), subOver: (_c, m) => over.has(m.sub), act: (_c, m) => void run.push(m.action.opId) });
  const channel = {
    key: 'direct:1', member: 'm-1', device: 'd-1', clientClass: 'native-mac', client: endableClientRef('d-1/ch-1'), capabilities: [],
    get closed() { return state.closed; },
    send: (message: EndpointMessage) => (sent.push(message), true),
    onClose: (listener: () => void) => (closers.push(listener), () => {}),
  } as unknown as RemoteChannel;
  const { call, sub, act } = gate.routes();
  return {
    asked, run, sent, state, over, waiting: () => settled.size,
    call: (id = 'c1') => call(channel, { t: 'call', id, name: 'session.get', input: { appSessionId: 'app-1' } } as CallMessage),
    sub: (id = 's1') => sub(channel, { t: 'sub', sub: id, session: { lane: 'B', id: 'app-1' } } as SubMessage),
    act: () => act(channel, { t: 'act', action: { opId: 'o1', action: 'session.send', args: {} } } as unknown as ActMessage),
    settle(decision: Decision) {
      Object.assign(state, { settling: false, decision });
      for (const listener of [...settled]) listener();
      return vi.advanceTimersByTimeAsync(0);
    },
    close() {
      state.closed = true;
      for (const closed of closers) closed();
    },
  };
}
const flush = () => vi.advanceTimersByTimeAsync(0);

describe('a read asked while the machine can’t tell whose its sessions are', () => {
  it('is answered once it can, by what it may read then: a call and a subscription alike', async () => {
    const l = lab();
    l.call();
    l.sub();
    await vi.advanceTimersByTimeAsync(1_500);
    expect([l.run, l.sent]).toEqual([[], []]);
    await l.settle({ ok: true });
    expect([l.run, l.sent, l.waiting()]).toEqual([['c1', 's1'], [], 0]);

    const other = lab();
    other.call();
    await flush();
    await other.settle({ ok: false, reason: 'grade' });
    expect(other.sent).toEqual([{ t: 'result', id: 'c1', ok: false, error: { code: 'grade' } }]);
  });

  it('is refused `unavailable` where it can’t in time, once, whatever the machine says after', async () => {
    const l = lab();
    l.call();
    await vi.advanceTimersByTimeAsync(HELD_MS - 1);
    expect(l.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    const refused = [{ t: 'result', id: 'c1', ok: false, error: { code: 'unavailable' } }];
    expect(l.sent).toEqual(refused);
    expect(l.asked.length, 'and not looked up again for it').toBe(1);
    await l.settle({ ok: true });
    expect([l.run, l.sent, l.waiting()]).toEqual([[], refused, 0]);
  });

  it('is decided again at once where the machine settled as it was refused', async () => {
    const l = lab();
    l.call();
    l.state.settling = false; // before its refusal is heard
    await Promise.resolve();
    await Promise.resolve();
    l.state.decision = { ok: true };
    await vi.advanceTimersByTimeAsync(1);
    expect([l.asked.length, l.run, l.waiting()]).toEqual([2, ['c1'], 0]);
  });

  it('holds no act, nothing refused for another reason, and at most HELD_MAX of a channel', async () => {
    const l = lab();
    l.act();
    await flush();
    expect(l.sent).toEqual([{ t: 'ack', opId: 'o1', state: 'refused', reason: 'unavailable' }]);
    l.state.decision = { ok: false, reason: 'unavailable' };
    l.call('service');
    await flush();
    expect(l.sent.at(-1)).toMatchObject({ id: 'service', error: { code: 'unavailable' } });
    l.state.decision = { ok: false, reason: 'unavailable', settling: true };
    l.sent.length = 0;
    for (let i = 0; i <= HELD_MAX; i++) l.call(`c${i}`);
    await flush();
    expect(l.sent).toEqual([{ t: 'result', id: `c${HELD_MAX}`, ok: false, error: { code: 'unavailable' } }]);
  });

  it('keeps no place for a subscription left meanwhile, and looks nothing up for it', async () => {
    const l = lab();
    for (let i = 0; i < HELD_MAX; i++) l.sub(`left${i}`);
    await flush();
    for (let i = 0; i < HELD_MAX; i++) l.over.add(`left${i}`);
    l.sub('shown');
    await flush();
    expect([l.sent, l.waiting()]).toEqual([[], 1]);
    l.sub('gone');
    await flush();
    l.over.add('gone');
    l.asked.length = 0;
    await l.settle({ ok: true });
    expect([l.asked.length, l.run, l.waiting()]).toEqual([1, ['shown'], 0]);
  });

  it('is dropped with its channel', async () => {
    const l = lab();
    l.call();
    l.sub();
    await flush();
    l.close();
    expect(l.waiting()).toBe(0);
    const asked = l.asked.length;
    await vi.advanceTimersByTimeAsync(HELD_MS * 2);
    expect([l.asked.length, l.run, l.sent]).toEqual([asked, [], []]);
  });
});
