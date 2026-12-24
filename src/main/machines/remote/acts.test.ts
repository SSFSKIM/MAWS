// The link's acts (P5 O7 M1, "Acts"): the opId lifecycle against a channel the test plays, with fake timers.
import { generateSigningKey, isAction, MESSAGE_MAX_BYTES, OP_HORIZON_S, type Action, type DeviceMessage, type EndpointMessage } from 'org-protocol';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MachineRef } from '@shared/machine/ref';
import type { SignedIn } from '../../org/session';
import { putActOf } from '../../lane-b/remote-sheet';
import { ActTable, type ActOutcome, type ActRequest } from './acts';
import { timingOf } from './timing';

const REF = 'mini_0000000000000000000000' as MachineRef;
const CONTEXT = { lane: 'B' as const, launchId: 'launch-1', engineSessionId: 'eng-1' };
const SEND: ActRequest = { action: 'session.send', session: 'app-1', context: CONTEXT, args: { appSessionId: 'app-1', content: 'hi' } };

type Signer = SignedIn['stepUp']['sign'];
type ManySigner = SignedIn['stepUp']['signActions'];

async function harness(options: { sign?: Signer; signActions?: ManySigner } = {}) {
  const sent: DeviceMessage[] = [];
  // The current channel, and the capabilities its peer listed in `h2`.
  const channel = { current: true, peer: ['rl2.executor.machine'] as string[] };
  const key = await generateSigningKey();
  const signs: unknown[] = [];
  const sign: Signer =
    options.sign ??
    (async (request) => {
      const at = new Date().toISOString();
      const action = { v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: at, opId: request.opId!, opCreated: request.opCreated!, ...request, stepUp: 'B'.repeat(86) } as Action;
      return { ok: true, action };
    });
  // M6b: several acts signed at once, each as the one-act fake signs it
  const batches: unknown[][] = [];
  const signActions: ManySigner =
    options.signActions ??
    (async (requests) => {
      const actions: Action[] = [];
      for (const request of requests) {
        const one = await sign(request);
        if (!one.ok) return one;
        actions.push(one.action);
      }
      return { ok: true, actions };
    });
  const signedIn = {
    identity: { org: 'org-1', member: 'm1', device: 'd1', clientClass: 'native-mac', channelKey: key, build: 't', capabilities: [] },
    stepUp: { sign: (r: Parameters<Signer>[0]) => (signs.push(r), sign(r)), signActions: (rs: Parameters<ManySigner>[0]) => (batches.push([...rs]), signActions(rs)) },
    view: null,
    hub: null,
  } as unknown as SignedIn;
  let signedInNow: SignedIn | null = signedIn;
  const table = new ActTable({
    machine: REF,
    signedIn: () => signedInNow,
    send: (message) => (channel.current ? (sent.push(message), true) : false),
    current: () => channel.current,
    peerCapabilities: () => (channel.current ? channel.peer : null),
    timing: timingOf(),
    now: () => Date.now(),
    log: () => {},
  });
  const acts = () => sent.filter((m): m is Extract<DeviceMessage, { t: 'act' }> => m.t === 'act');
  const queries = () => sent.filter((m) => m.t === 'query');
  const answer = (message: EndpointMessage) => table.receive(message);
  const drop = () => {
    channel.current = false;
    table.onLost();
  };
  const reconnect = () => {
    channel.current = true;
    table.onCurrent();
  };
  const signOut = () => void (signedInNow = null);
  return { table, sent, acts, queries, answer, drop, reconnect, signs, batches, channel, signOut };
}

const settled = async (outcome: Promise<ActOutcome>) => {
  let value: ActOutcome | null = null;
  void outcome.then((v) => (value = v));
  await vi.advanceTimersByTimeAsync(0);
  return value as ActOutcome | null;
};

beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-10-28T12:00:00.000Z') }));
afterEach(() => void vi.useRealTimers());

describe('an act', () => {
  it('is built from the session, sent, accepted and done', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    expect(handle.progress()).toBe('sent');
    const [m] = h.acts();
    expect(isAction(m.action)).toBe(true);
    expect(m.action).toMatchObject({ org: 'org-1', device: 'd1', machine: REF, action: 'session.send', session: 'app-1', context: CONTEXT, opId: handle.opId, opCreated: handle.opCreated });
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    expect(handle.progress()).toBe('accepted');
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'done', result: { queueId: 'q1' } } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: { queueId: 'q1' } });
  });

  it('is refused by an ack that refuses a copy no other copy preceded', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason: 'grade' });
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'grade' });
  });

  it('is refused locally, malformed, for a session without its context or args that are not an object', async () => {
    const h = await harness();
    expect(await settled(h.table.act({ action: 'session.send', session: 'app-1', args: {} }, null).outcome)).toEqual({ state: 'refused', reason: 'malformed' });
    expect(await settled(h.table.act({ action: 'session.send', args: 'text' }, null).outcome)).toEqual({ state: 'refused', reason: 'malformed' });
    expect(h.sent).toEqual([]);
  });

  it('defaults its executor by name', async () => {
    const h = await harness();
    h.drop();
    for (const action of ['sminos.steer', 'endpoint.grant', 'session.send']) h.table.act({ action, args: {} }, null);
    h.reconnect();
    h.drop();
    h.reconnect(); // each was sent, then lost, and is resealed: never acked, within its window
    expect(h.acts().map((m) => m.action.action)).toEqual(['sminos.steer', 'endpoint.grant', 'session.send', 'sminos.steer', 'endpoint.grant', 'session.send']);
    vi.advanceTimersByTime(10_000); // no ack: queried, each to its executor
    expect(h.queries().map((m) => (m as { executor: string }).executor)).toEqual(['sminos', 'endpoint', 'engine-host']);
  });
});

describe('after a lost channel', () => {
  it('reseals an act dropped before its ack within 60 s: same opId and opCreated, a new nonce and created', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    const first = h.acts()[0].action;
    h.drop();
    expect(handle.progress()).toBe('unknown');
    vi.advanceTimersByTime(5000);
    h.reconnect();
    const second = h.acts()[1].action;
    expect(second).toMatchObject({ opId: first.opId, opCreated: first.opCreated, args: first.args, context: first.context });
    expect(second.nonce).not.toBe(first.nonce);
    expect(second.created).not.toBe(first.created);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'done', result: 1 } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: 1 });
  });

  it('queries an act dropped after its ack', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'engine-host' }]);
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: 'ran' } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: 'ran' });
  });

  it('queries again on the backoff while the answer is in-progress', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    h.answer({ t: 'queried', opId: handle.opId, state: 'in-progress' });
    vi.advanceTimersByTime(999);
    expect(h.queries()).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(h.queries()).toHaveLength(2);
    h.answer({ t: 'queried', opId: handle.opId, state: 'unavailable' });
    vi.advanceTimersByTime(2000);
    expect(h.queries()).toHaveLength(3);
    h.answer({ t: 'queried', opId: handle.opId, state: 'not-received' });
    expect(await settled(handle.outcome)).toEqual({ state: 'not-sent' });
  });

  it('resolves `expired`, and a refusal with no outcome (`grade`) `unknown`', async () => {
    const h = await harness();
    const a = h.table.act(SEND, null);
    const b = h.table.act(SEND, null);
    for (const x of [a, b]) h.answer({ t: 'ack', opId: x.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    h.answer({ t: 'queried', opId: a.opId, state: 'expired' });
    h.answer({ t: 'queried', opId: b.opId, state: 'refused', reason: 'grade' });
    expect(await settled(a.outcome)).toEqual({ state: 'unknown', reason: 'expired' });
    expect(await settled(b.outcome)).toEqual({ state: 'unknown', reason: 'grade' });
  });

  it('asks again when the endpoint could not authorize the query now (`refused unavailable`)', async () => {
    const h = await harness();
    const a = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: a.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    h.answer({ t: 'queried', opId: a.opId, state: 'refused', reason: 'unavailable' });
    expect(await settled(a.outcome)).toBeNull();
    vi.advanceTimersByTime(1000);
    expect(h.queries()).toHaveLength(2);
    h.answer({ t: 'queried', opId: a.opId, state: 'done', outcome: { state: 'done', result: 'ran' } });
    expect(await settled(a.outcome)).toEqual({ state: 'done', result: 'ran' });
  });

  it('takes a queried refusal with an outcome as the op’s own, terminal', async () => {
    const h = await harness();
    const a = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: a.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    h.answer({ t: 'queried', opId: a.opId, state: 'refused', outcome: { state: 'refused', reason: 'digest-mismatch' } });
    expect(await settled(a.outcome)).toEqual({ state: 'refused', reason: 'digest-mismatch' });
  });

  it('queries an ambiguous act whose reseal is refused (`context`, `grade`), and resolves with the first copy’s result', async () => {
    for (const reason of ['context', 'grade']) {
      const h = await harness();
      const handle = h.table.act(SEND, null);
      h.drop();
      h.reconnect();
      expect(h.acts()).toHaveLength(2);
      h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason });
      expect(await settled(handle.outcome)).toBeNull();
      expect(h.queries()).toHaveLength(1);
      h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: 'first' } });
      expect(await settled(handle.outcome)).toEqual({ state: 'done', result: 'first' });
    }
  });

  it('queries an ambiguous act whose reseal is accepted and then refused `unavailable`, staying ambiguous while the query answers `unavailable`', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.drop();
    h.reconnect();
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'refused', reason: 'unavailable' } });
    expect(await settled(handle.outcome)).toBeNull();
    expect(h.queries()).toHaveLength(1);
    h.answer({ t: 'queried', opId: handle.opId, state: 'unavailable' });
    vi.advanceTimersByTime(1000);
    expect(h.queries()).toHaveLength(2);
    expect(await settled(handle.outcome)).toBeNull();
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: 'first' } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: 'first' });
  });

  it('counts no ack within 10 s on a live channel as lost: ambiguous, and queried', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    vi.advanceTimersByTime(10_000);
    expect(h.queries()).toHaveLength(1);
    h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason: 'stale' }); // a late refusal settles nothing now
    expect(await settled(handle.outcome)).toBeNull();
  });

  it('queries an accepted act with no done within 60 s', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    vi.advanceTimersByTime(59_999);
    expect(h.queries()).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(h.queries()).toHaveLength(1);
  });

  it('resolves `unknown expired` an act lost with its channel when no channel comes back within the operation horizon', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    vi.advanceTimersByTime(OP_HORIZON_S * 1000);
    expect(await settled(handle.outcome)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(await settled(handle.outcome)).toEqual({ state: 'unknown', reason: 'expired' });
  });

  it('refuses `offline`, never sent, an act held past 60 s', async () => {
    const h = await harness();
    h.drop();
    const handle = h.table.act(SEND, null);
    expect(handle.progress()).toBe('waiting');
    vi.advanceTimersByTime(59_000);
    h.reconnect();
    h.drop();
    // it went on the channel at 59 s, so it was sent; a fresh one held the whole window is not
    const held = h.table.act(SEND, null);
    vi.advanceTimersByTime(60_000);
    expect(await settled(held.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    h.reconnect();
    expect(h.acts().filter((m) => m.action.opId === held.opId)).toEqual([]);
    expect(handle.progress()).not.toBe('waiting');
  });

  it('ends the held window at the caller’s `sendBy` (P5 O7 M2: a send’s pending budget): refused `offline` then, never sent after', async () => {
    const h = await harness();
    h.drop();
    const handle = h.table.act({ ...SEND, sendBy: Date.now() + 1000 }, null);
    expect(handle.progress()).toBe('waiting');
    vi.advanceTimersByTime(999);
    expect(await settled(handle.outcome)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    h.reconnect();
    expect(h.acts()).toEqual([]);
    // One whose `sendBy` has already passed is never sent, even on a current channel.
    const late = h.table.act({ ...SEND, sendBy: Date.now() }, null);
    expect(await settled(late.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    expect(h.acts()).toEqual([]);
  });

  it('reseals an act lost before its ack only before its `sendBy`; after it, the act is queried', async () => {
    const h = await harness();
    const handle = h.table.act({ ...SEND, sendBy: Date.now() + 1000 }, null);
    h.drop();
    vi.advanceTimersByTime(1000);
    h.reconnect();
    expect(h.acts().filter((m) => m.action.opId === handle.opId)).toHaveLength(1); // the first copy only
    expect(h.queries()).toHaveLength(1);
  });
});

// P5 O15 M2b §F, the sixth condition: what a new channel is written ahead of its `sub`s is counted, acts and queries alike
describe('what a new channel is written first', () => {
  const bytesOf = (messages: DeviceMessage[]) => messages.reduce((sum, m) => sum + Buffer.byteLength(JSON.stringify(m), 'utf8'), 0);

  it('answers the count and the bytes of every act and query it wrote, and nothing for nothing to write', async () => {
    const h = await harness();
    h.drop();
    expect(h.table.onCurrent()).toEqual({ messages: 0, bytes: 0 });
    h.channel.current = true;
    const fresh = h.table.act(SEND, null); // sent now
    const older = h.table.act({ ...SEND, args: { appSessionId: 'app-1', content: 'older' } }, null);
    h.answer({ t: 'ack', opId: older.opId, state: 'accepted' }); // acked: queried after a loss
    h.drop();
    vi.advanceTimersByTime(5_000);
    h.channel.current = true;
    const before = h.sent.length;
    const wrote = h.table.onCurrent();
    const written = h.sent.slice(before);
    expect(written.map((m) => m.t).sort()).toEqual(['act', 'query']);
    expect(wrote).toEqual({ messages: 2, bytes: bytesOf(written) });
    void fresh;
  });
});

describe('step-up', () => {
  it('signs a `required` act before its first send, and queries it after a drop: never resealed', async () => {
    const h = await harness();
    const handle = h.table.act({ ...SEND, stepUp: 'required' }, null);
    await vi.advanceTimersByTimeAsync(0);
    expect(h.signs).toHaveLength(1);
    expect(h.signs[0]).toMatchObject({ machine: REF, action: 'session.send', opId: handle.opId, opCreated: handle.opCreated, context: CONTEXT });
    expect(h.acts()[0].action.stepUp).toBeDefined();
    h.drop();
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toHaveLength(1);
  });

  it('signs an `if-asked` act after a `step-up` refusal and sends it again under the same opId', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    expect(h.acts()[0].action.stepUp).toBeUndefined();
    h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason: 'step-up' });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.signs).toHaveLength(1);
    const again = h.acts()[1].action;
    expect(again).toMatchObject({ opId: handle.opId, opCreated: handle.opCreated });
    expect(again.stepUp).toBeDefined();
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'done', result: null } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: null });
  });

  it('takes a `step-up` refusal under `never` as final', async () => {
    const h = await harness();
    const handle = h.table.act({ ...SEND, stepUp: 'never' }, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason: 'step-up' });
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'step-up' });
    expect(h.signs).toHaveLength(0);
  });

  it('queries a `step-up` refusal of an ambiguous act, never signing it', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.drop();
    h.reconnect();
    h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason: 'step-up' });
    await vi.advanceTimersByTimeAsync(0);
    expect(h.signs).toHaveLength(0);
    expect(h.queries()).toHaveLength(1);
  });

  it('resolves a cancelled confirmation `refused step-up-cancelled`', async () => {
    const h = await harness({ sign: async () => ({ ok: false, reason: 'cancelled' }) });
    const handle = h.table.act({ ...SEND, stepUp: 'required' }, null);
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'step-up-cancelled' });
    expect(h.acts()).toEqual([]);
  });
});

// P5 O8 M6b (Interfaces §Q): a Share sheet's save, several step-up acts signed under one confirmation, each then sent
// when its caller says, in its caller's order.
describe('several step-up acts under one confirmation', () => {
  const RECORD = (args: Record<string, unknown>): ActRequest => ({ action: 'record.access', args: { appSessionId: 'app-1', ...args }, executor: 'sminos', stepUp: 'required' });
  const ended = (end: 'removed' | 'closed' | null = null) => () => end;

  it('signs every act at once, sends none until asked, and sends each signed act as an act of its own', async () => {
    const h = await harness();
    h.channel.peer = ['rl2.executor.machine', 'rl2.executor.sminos'];
    const signed = await h.table.actMany([RECORD({ access: 'private' }), RECORD({ access: 'listed' })], ended());
    if (!signed.ok) throw new Error(`refused: ${signed.reason}`);
    expect(h.batches).toHaveLength(1);
    expect(h.batches[0]).toEqual([
      expect.objectContaining({ machine: REF, action: 'record.access', args: { appSessionId: 'app-1', access: 'private' }, opId: signed.acts[0].opId }),
      expect.objectContaining({ machine: REF, action: 'record.access', args: { appSessionId: 'app-1', access: 'listed' }, opId: signed.acts[1].opId }),
    ]);
    expect(h.signs).toEqual([]); // no act signed alone
    expect(h.sent).toEqual([]);
    const first = signed.acts[0].send();
    expect(h.acts().map((m) => m.action.opId)).toEqual([signed.acts[0].opId]);
    expect(h.acts()[0].action.stepUp).toBeDefined();
    expect(signed.acts[0].send()).toBe(first); // once
    h.answer({ t: 'ack', opId: first.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: first.opId, outcome: { state: 'done', result: { changed: true, policyRev: 4 } } });
    expect(await settled(first.outcome)).toEqual({ state: 'done', result: { changed: true, policyRev: 4 } });
    const second = signed.acts[1].send();
    expect(h.acts().map((m) => m.action.opId)).toEqual([signed.acts[0].opId, signed.acts[1].opId]);
    h.drop();
    h.reconnect();
    expect(h.acts()).toHaveLength(2); // a signed act is never resealed: it is queried
    expect(h.queries()).toEqual([{ t: 'query', opId: second.opId, opCreated: second.opCreated, executor: 'sminos' }]);
  });

  it('signs none when the person cancels, and refuses before asking an act that would not go', async () => {
    const h = await harness({ signActions: async () => ({ ok: false, reason: 'cancelled' }) });
    expect(await h.table.actMany([RECORD({ access: 'private' })], ended())).toEqual({ ok: false, reason: 'step-up-cancelled' });
    expect(await h.table.actMany([RECORD({ access: 'private' }), { ...SEND, session: 'app-1', context: undefined }], ended())).toEqual({ ok: false, reason: 'malformed' });
    expect(await h.table.actMany([RECORD({ access: 'x'.repeat(MESSAGE_MAX_BYTES) })], ended())).toEqual({ ok: false, reason: 'too-large' });
    expect(await h.table.actMany([], ended())).toEqual({ ok: false, reason: 'malformed' });
    expect(await h.table.actMany([RECORD({ access: 'private' })], ended('closed'))).toEqual({ ok: false, reason: 'closed' });
    h.signOut();
    expect(await h.table.actMany([RECORD({ access: 'private' })], ended())).toEqual({ ok: false, reason: 'offline' });
    expect(h.batches).toHaveLength(1);
    expect(h.sent).toEqual([]);
  });

  it('takes nothing signed for another operation, or past the message limit', async () => {
    const swapped = await harness({ signActions: async (requests) => ({ ok: true, actions: requests.map((r) => ({ ...r, opId: 'op-other-0123456789', opCreated: r.opCreated!, v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: r.opCreated!, stepUp: 'B'.repeat(86) }) as Action) }) });
    expect(await swapped.table.actMany([RECORD({ access: 'private' })], ended())).toEqual({ ok: false, reason: 'malformed' });
    const grown = await harness({ signActions: async (requests) => ({ ok: true, actions: requests.map((r) => ({ ...r, v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: r.opCreated!, args: { pad: 'x'.repeat(MESSAGE_MAX_BYTES) }, stepUp: 'B'.repeat(86) }) as Action) }) });
    expect(await grown.table.actMany([RECORD({ access: 'private' })], ended())).toEqual({ ok: false, reason: 'too-large' });
  });

  it('refuses a signed act sent after its link ended, or once its window from the signature has passed, never sending it', async () => {
    const h = await harness();
    let end: 'removed' | 'closed' | null = null;
    const signed = await h.table.actMany([RECORD({ access: 'private' }), RECORD({ access: 'listed' }), RECORD({ access: 'org-view' })], () => end);
    if (!signed.ok) throw new Error(`refused: ${signed.reason}`);
    vi.advanceTimersByTime(timingOf().ACT_FRESH_MS);
    expect(await settled(signed.acts[0].send().outcome)).toEqual({ state: 'refused', reason: 'stale' });
    end = 'closed';
    expect(await settled(signed.acts[1].send().outcome)).toEqual({ state: 'refused', reason: 'closed' });
    expect(h.sent).toEqual([]);
  });

  it('holds a signed act for a channel within its window, as any act', async () => {
    const h = await harness();
    const signed = await h.table.actMany([RECORD({ access: 'private' })], ended());
    if (!signed.ok) throw new Error(`refused: ${signed.reason}`);
    h.drop();
    const handle = signed.acts[0].send();
    expect(handle.progress()).toBe('waiting');
    h.reconnect();
    expect(h.acts().map((m) => m.action.opId)).toEqual([handle.opId]);
  });
});

describe('the link’s end', () => {
  it('refuses acts never sent and leaves acts sent unknown', async () => {
    const h = await harness();
    const sent = h.table.act(SEND, null);
    h.drop();
    const waiting = h.table.act(SEND, null);
    h.table.close('removed');
    expect(await settled(sent.outcome)).toEqual({ state: 'unknown', reason: 'removed' });
    expect(await settled(waiting.outcome)).toEqual({ state: 'refused', reason: 'removed' });
    expect(await settled(h.table.act(SEND, 'closed').outcome)).toEqual({ state: 'refused', reason: 'closed' });
  });
});

// P5 O7 M2: what the peer could not read is never sent, since the endpoint would close the channel on it (RL2's
// capabilities), and neither is what the channel would refuse to carry (its message limit).
describe('what the peer reads', () => {
  const ACQUIRE: ActRequest = { action: 'session.acquire', args: { appSessionId: 'app-1', reason: 'send' }, executor: 'machine' };

  it('sends a `machine` act to a peer that listed `rl2.executor.machine`, and queries it there', async () => {
    const h = await harness();
    const handle = h.table.act(ACQUIRE, null);
    expect(h.acts().map((m) => m.action.action)).toEqual(['session.acquire']);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'machine' }]);
  });

  it('refuses `not-offered`, never sent, a `machine` act for a peer that did not list it', async () => {
    const h = await harness();
    h.channel.peer = [];
    expect(await settled(h.table.act(ACQUIRE, null).outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(h.sent).toEqual([]);
  });

  // UX wave U10b (M4, §C.3): an act's `requires` is judged as its executor is: the undelete of an agent's delete goes only to
  // a machine whose endpoint lists `rl2.artifact-undelete`, and an older one's is never sent it
  it('refuses `not-offered`, never sent, an act whose `requires` the peer did not list', async () => {
    const h = await harness();
    const undelete: ActRequest = { action: 'artifacts.undelete', args: { artifactId: '11111111-1111-4111-8111-111111111111' }, executor: 'engine-host', requires: 'rl2.artifact-undelete' };
    h.channel.peer = ['rl2.executor.machine', 'rl2.artifacts'];
    expect(await settled(h.table.act(undelete, null).outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(h.sent).toEqual([]);
    h.channel.peer = ['rl2.executor.machine', 'rl2.artifacts', 'rl2.artifact-undelete'];
    h.table.act(undelete, null);
    expect(h.acts().map((m) => m.action.action)).toEqual(['artifacts.undelete']);
  });

  it('refuses `not-offered` a `machine` act held for a channel whose peer turns out not to list it', async () => {
    const h = await harness();
    h.drop();
    const handle = h.table.act(ACQUIRE, null);
    h.channel.peer = [];
    h.reconnect();
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(h.sent).toEqual([]);
  });

  it('leaves `unknown not-offered`, never queried, a `machine` act that went out when the next channel’s peer does not list it', async () => {
    const h = await harness();
    const handle = h.table.act(ACQUIRE, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    h.channel.peer = [];
    h.reconnect();
    expect(await settled(handle.outcome)).toEqual({ state: 'unknown', reason: 'not-offered' });
    expect(h.queries()).toEqual([]);
  });

  it('sends RL2’s first three executors to a peer that listed nothing', async () => {
    const h = await harness();
    h.channel.peer = [];
    for (const action of ['sminos.steer', 'endpoint.grant', 'session.send']) h.table.act({ action, args: {} }, null);
    expect(h.acts().map((m) => m.action.action)).toEqual(['sminos.steer', 'endpoint.grant', 'session.send']);
  });

  /** A `session.send` whose `act` message is `size` bytes of UTF-8 JSON, its padding in one text block. */
  const sized = (size: number): ActRequest => {
    const probe = { ...SEND, args: { appSessionId: 'app-1', content: '' } };
    const base = new TextEncoder().encode(JSON.stringify({ t: 'act', action: { ...SEND, ...shape(probe) } })).length;
    return { ...SEND, args: { appSessionId: 'app-1', content: 'x'.repeat(size - base) } };
  };
  // The fields a built act adds beside the request's, at their final lengths (an opId of 16 bytes, a nonce, two times).
  const shape = (request: ActRequest) => ({ v: 1, org: 'org-1', machine: REF, device: 'd1', opId: 'o'.repeat(22), opCreated: '2026-10-28T12:00:00.000Z', action: request.action, args: request.args, nonce: 'n'.repeat(22), created: '2026-10-28T12:00:00.000Z' });

  it('refuses `too-large`, never sent, an act whose sealed form is over the channel’s message limit, and sends one at it', async () => {
    const h = await harness();
    expect(await settled(h.table.act(sized(MESSAGE_MAX_BYTES + 1), null).outcome)).toEqual({ state: 'refused', reason: 'too-large' });
    expect(h.sent).toEqual([]);
    h.table.act(sized(MESSAGE_MAX_BYTES), null);
    expect(h.acts()).toHaveLength(1);
    expect(new TextEncoder().encode(JSON.stringify(h.acts()[0])).length).toBe(MESSAGE_MAX_BYTES);
  });

  it('refuses `too-large` a `required` act before the person is asked, and one that the signature takes over the limit after', async () => {
    const h = await harness();
    expect(await settled(h.table.act({ ...sized(MESSAGE_MAX_BYTES + 1), stepUp: 'required' }, null).outcome)).toEqual({ state: 'refused', reason: 'too-large' });
    expect(h.signs).toEqual([]);
    const handle = h.table.act({ ...sized(MESSAGE_MAX_BYTES), stepUp: 'required' }, null);
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'too-large' });
    expect(h.signs).toHaveLength(1);
    expect(h.sent).toEqual([]);
  });
});

// P5 O7 M4 (the architect's ruling on a spawn that answered `unknown`): an op settled unknown is asked about again, by
// query alone, so a ledger that has since recorded its outcome is heard; past the horizon no ledger answers.
describe('an op asked about again', () => {
  it('sends only a query, never the act, and takes the ledger’s answer as its outcome', async () => {
    const h = await harness();
    const first = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: first.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    h.answer({ t: 'queried', opId: first.opId, state: 'refused', reason: 'grade' });
    expect(await settled(first.outcome)).toEqual({ state: 'unknown', reason: 'grade' });
    const sentBefore = h.acts().length;
    const again = h.table.requery({ opId: first.opId, opCreated: first.opCreated, executor: 'engine-host' }, null);
    expect(again.opId).toBe(first.opId);
    expect(h.queries().at(-1)).toMatchObject({ t: 'query', opId: first.opId, opCreated: first.opCreated, executor: 'engine-host' });
    h.answer({ t: 'queried', opId: first.opId, state: 'in-progress' });
    await vi.advanceTimersByTimeAsync(60_000); // asked again on the backoff
    h.answer({ t: 'queried', opId: first.opId, state: 'done', outcome: { state: 'done', result: { queueId: 'q1' } } });
    expect(await settled(again.outcome)).toEqual({ state: 'done', result: { queueId: 'q1' } });
    expect(h.acts()).toHaveLength(sentBefore); // the act itself never again
  });

  it('asks on the next channel when none is current, and settles `unknown` past the horizon or on a link that ended', async () => {
    const h = await harness();
    h.channel.current = false;
    const op = { opId: 'op-x', opCreated: new Date().toISOString(), executor: 'engine-host' as const };
    const later = h.table.requery(op, null);
    expect(h.queries()).toEqual([]);
    h.reconnect();
    expect(h.queries()).toHaveLength(1);
    vi.advanceTimersByTime(OP_HORIZON_S * 1000 + 1);
    expect(await settled(later.outcome)).toEqual({ state: 'unknown', reason: 'expired' });
    const stale = h.table.requery({ ...op, opId: 'op-y', opCreated: new Date(Date.now() - OP_HORIZON_S * 1000 - 1).toISOString() }, null);
    expect(await settled(stale.outcome)).toEqual({ state: 'unknown', reason: 'expired' });
    const closed = h.table.requery({ ...op, opId: 'op-z' }, 'closed');
    expect(await settled(closed.outcome)).toEqual({ state: 'unknown', reason: 'closed' });
  });
});

// The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, B3, Z19's first fact):
// a sheet's put as lane B's adapter builds it (`putActOf`), on this table. One sent and never acknowledged when its channel
// is lost is sealed again under its operation id, so the machine's ledger answers a replay rather than running the door
// again; never to a peer that lists no `rl2.sheet`; and one acknowledged before the loss is asked about, not sent again.
describe('a sheet’s put', () => {
  const SHEET_PEER = ['rl2.executor.machine', 'rl2.sheet'];
  const line = { v: 1 as const, key: 'maws-00000001', kind: 'answer' as const, id: 'q1', revision: 1, picks: ['Yes'], by: 'maws' as const };
  const put = () => putActOf({ session: '5eed0000-0000-4000-8000-000000000001', lines: [line] }, Date.now() + 60_000);

  it('is sealed again on the next channel under the same operation id when it was sent and never acknowledged', async () => {
    const h = await harness();
    h.channel.peer = SHEET_PEER;
    const handle = h.table.act(put(), null);
    const first = h.acts()[0]!.action;
    expect(first).toMatchObject({ action: 'sheet.put', args: { session: '5eed0000-0000-4000-8000-000000000001', lines: [line] } });
    expect(first.session).toBeUndefined();
    expect(first.context).toBeUndefined();
    h.drop();
    vi.advanceTimersByTime(5000);
    h.reconnect();
    const second = h.acts()[1]!.action;
    expect(second).toMatchObject({ opId: first.opId, opCreated: first.opCreated, args: first.args });
    expect(second.nonce).not.toBe(first.nonce);
    expect(h.queries()).toEqual([]);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'done', result: { ok: true, results: [{ key: 'maws-00000001', state: 'queued' }] } } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: { ok: true, results: [{ key: 'maws-00000001', state: 'queued' }] } });
  });

  it('is not sent on a next channel whose endpoint lists no `rl2.sheet`, whether a copy went out before or none did', async () => {
    const h = await harness();
    h.channel.peer = SHEET_PEER;
    const went = h.table.act(put(), null);
    h.drop();
    h.channel.peer = ['rl2.executor.machine']; // the machine came back as an older build
    h.reconnect();
    expect(await settled(went.outcome)).toEqual({ state: 'unknown', reason: 'not-offered' });
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([]);

    const held = await harness();
    held.drop();
    const waited = held.table.act(put(), null); // made with no channel: held for the channel that judges it
    held.channel.peer = ['rl2.executor.machine'];
    held.reconnect();
    expect(await settled(waited.outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(held.sent).toEqual([]);
  });

  it('is held while no channel is current and transmitted on its first channel whose endpoint lists `rl2.sheet`', async () => {
    const h = await harness();
    h.drop();
    const handle = h.table.act(put(), null); // made with no channel: held, nothing on the wire
    expect(h.sent).toEqual([]);
    expect(handle.progress()).toBe('waiting');
    h.channel.peer = SHEET_PEER;
    h.reconnect();
    expect(h.acts().map((m) => [m.action.opId, m.action.action, m.action.args])).toEqual([[handle.opId, 'sheet.put', { session: '5eed0000-0000-4000-8000-000000000001', lines: [line] }]]);
    expect(handle.progress()).toBe('sent');
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'done', result: { ok: true, results: [{ key: 'maws-00000001', state: 'queued' }] } } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: { ok: true, results: [{ key: 'maws-00000001', state: 'queued' }] } });
  });

  it('is asked about on the next channel, and not sent again, when it was acknowledged before the loss', async () => {
    const h = await harness();
    h.channel.peer = SHEET_PEER;
    const handle = h.table.act(put(), null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'machine' }]);
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: { ok: true, results: [] } } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: { ok: true, results: [] } });
  });
});

// RW1 delayed approval: a request-bound answer as lane B's adapter makes it (`requires:
// 'rl2.request-bound-answer'`, engine-host, a request digest). No copy of it, first or resealed, goes to a peer that does
// not list the binding; but a copy that already went out is asked about on a peer that rolled back, since a query
// carries only the opId to the same executor's ledger and nothing the binding names.
describe('a request-bound answer', () => {
  const BOUND = 'rl2.request-bound-answer';
  const ANSWER: ActRequest = {
    action: 'session.answer',
    session: 'app-1',
    context: CONTEXT,
    args: { appSessionId: 'app-1', requestId: 'req-1', presentedEventId: 'ev-1', decision: 'allow' },
    requestDigest: { session: 'app-1', request: 'req-1', tool: 'Bash', input_sha256: 'a'.repeat(64) },
    executor: 'engine-host',
    requires: BOUND,
  };
  const CAPABLE = ['rl2.executor.machine', BOUND];
  const ROLLED_BACK = ['rl2.executor.machine'];

  it('is refused `not-offered`, never sent, by a current peer without the binding, or held for one that turns out not to list it', async () => {
    const h = await harness();
    h.channel.peer = ROLLED_BACK;
    expect(await settled(h.table.act(ANSWER, null).outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    h.drop();
    const held = h.table.act(ANSWER, null);
    h.reconnect();
    expect(await settled(held.outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(h.sent).toEqual([]);
  });

  it('is never resealed on a rolled-back peer when sent and unacknowledged: asked about there, and settled by its ledger', async () => {
    const h = await harness();
    h.channel.peer = CAPABLE;
    const handle = h.table.act(ANSWER, null);
    expect(h.acts()).toHaveLength(1);
    h.drop();
    h.channel.peer = ROLLED_BACK;
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'engine-host' }]);
    expect(handle.progress()).toBe('unknown');
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: { outcome: 'answered' } } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: { outcome: 'answered' } });
  });

  it('is asked about on a rolled-back peer when acknowledged before the loss, kept unknown while in progress, never sent again', async () => {
    const h = await harness();
    h.channel.peer = CAPABLE;
    const handle = h.table.act(ANSWER, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.drop();
    h.channel.peer = ROLLED_BACK;
    h.reconnect();
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'engine-host' }]);
    h.answer({ t: 'queried', opId: handle.opId, state: 'in-progress' });
    await vi.advanceTimersByTimeAsync(timingOf().QUERY_BACKOFF_MS[0]!);
    expect(h.queries()).toHaveLength(2);
    expect(await settled(handle.outcome)).toBeNull();
    expect(h.acts()).toHaveLength(1);
  });

  it('takes no refusal of a rolled-back peer as its outcome once a copy went out: the ledger’s `not-received` alone says it never ran', async () => {
    const h = await harness();
    h.channel.peer = CAPABLE;
    const handle = h.table.act(ANSWER, null);
    h.drop();
    h.channel.peer = ROLLED_BACK;
    h.reconnect();
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'refused', reason: 'context' } });
    expect(await settled(handle.outcome)).toBeNull();
    h.answer({ t: 'queried', opId: handle.opId, state: 'not-received' });
    expect(await settled(handle.outcome)).toEqual({ state: 'not-sent' });
    expect(h.acts()).toHaveLength(1);
  });

  it('is resealed only on a peer that lists the binding again, within its window', async () => {
    const h = await harness();
    h.channel.peer = CAPABLE;
    const handle = h.table.act(ANSWER, null);
    const first = h.acts()[0]!.action;
    h.drop();
    h.channel.peer = ROLLED_BACK;
    h.reconnect(); // asked about, not resealed
    h.drop();
    h.channel.peer = CAPABLE;
    h.reconnect();
    expect(h.acts()).toHaveLength(2);
    expect(h.acts()[1]!.action).toMatchObject({ opId: first.opId, opCreated: first.opCreated, args: first.args, requestDigest: first.requestDigest });
    expect(handle.progress()).toBe('unknown');
  });

  it('settles `unknown expired`, never `refused`, when the rolled-back peer is still asked past the operation horizon', async () => {
    const h = await harness();
    h.channel.peer = CAPABLE;
    const handle = h.table.act(ANSWER, null);
    h.drop();
    h.channel.peer = ROLLED_BACK;
    h.reconnect();
    await vi.advanceTimersByTimeAsync(OP_HORIZON_S * 1000 + 1);
    expect(await settled(handle.outcome)).toEqual({ state: 'unknown', reason: 'expired' });
  });
});

// RW1's delayed controls: a turn-bound Stop as lane B's adapter makes it. As with a request-bound answer, its capability
// names a field of the act's args: a copy goes only to a peer that lists it, a query to any peer with the executor.
describe('a turn-bound Stop', () => {
  const BOUND = 'rl2.turn-bound-stop';
  const STOP: ActRequest = {
    action: 'session.interrupt',
    session: 'app-1',
    context: CONTEXT,
    args: { appSessionId: 'app-1', cancelEngineQueued: false, presented: { launchId: 'L1', turnId: 'ev-1' } },
    executor: 'engine-host',
    requires: BOUND,
  };
  const ROLLED_BACK = ['rl2.executor.machine'];

  it('is asked about, never sent again, on a peer rolled back past the binding, and settled by its ledger', async () => {
    const h = await harness();
    h.channel.peer = [...ROLLED_BACK, BOUND];
    const handle = h.table.act(STOP, null);
    expect(h.acts()).toHaveLength(1);
    h.drop();
    h.channel.peer = ROLLED_BACK;
    h.reconnect();
    expect(await settled(handle.outcome)).toBeNull();
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'engine-host' }]);
    expect(h.acts()).toHaveLength(1);
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: { stillQueued: [], cancelled: [] } } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: { stillQueued: [], cancelled: [] } });
  });

  it('is still refused `not-offered`, unsent, by a peer without the binding', async () => {
    const h = await harness();
    h.channel.peer = ROLLED_BACK;
    expect(await settled(h.table.act(STOP, null).outcome)).toEqual({ state: 'refused', reason: 'not-offered' });
    expect(h.sent).toEqual([]);
  });
});
