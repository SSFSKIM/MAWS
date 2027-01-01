// The link's acts (P5 O7 M1, "Acts"): the opId lifecycle against a channel the test plays, with fake timers.
import { generateSigningKey, isAction, MESSAGE_MAX_BYTES, OP_HORIZON_S, type Action, type DeviceMessage, type EndpointMessage, type SendAs } from 'org-protocol';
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
  const flows: (SendAs | undefined)[] = [];
  // The current channel, and the capabilities its peer listed in `h2`.
  const channel = { current: true, peer: ['rl2.executor.machine'] as string[], waiting: '' };
  const key = await generateSigningKey();
  const signs: unknown[] = [];
  const sign: Signer =
    options.sign ??
    (async (request) => {
      const at = new Date().toISOString();
      const action = { v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: at, opId: request.opId!, opCreated: request.opCreated!, ...request, stepUp: 'B'.repeat(86) } as Action;
      return { ok: true, action, confirmedAt: Date.now() };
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
      return { ok: true, actions, confirmedAt: Date.now() };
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
    send: (message, as) => (channel.current ? (sent.push(message), flows.push(as), true) : false),
    waits: (flow) => channel.waiting === flow,
    current: () => channel.current,
    peerCapabilities: () => (channel.current ? channel.peer : null),
    timing: timingOf(),
    now: () => Date.now(),
    log: () => {},
  });
  const acts = () => sent.filter((m): m is Extract<DeviceMessage, { t: 'act' }> => m.t === 'act');
  const queries = () => sent.filter((m) => m.t === 'query');
  const answer = (message: EndpointMessage) => (message.t === 'ledgers' ? table.told(message.names) : table.receive(message));
  const drop = () => {
    channel.current = false;
    table.onLost();
  };
  const reconnect = () => {
    channel.current = true;
    table.onCurrent();
  };
  const signOut = () => void (signedInNow = null);
  return { table, sent, flows, acts, queries, answer, drop, reconnect, signs, batches, channel, signOut };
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
  it('orders long and short appends and their queries on one bulk flow per conversation, away from live sends', async () => {
    const h = await harness();
    const append = (conversation: string, display: string) => h.table.act({ action: 'session.history.append', args: { appSessionId: 'app-1', conversation, display, pastedContents: {} }, executor: 'machine', atOnce: true }, null);
    const first = append('eng-1', 'x'.repeat(256 * 1024));
    h.table.act({ action: 'session.send.waking', args: { appSessionId: 'app-1', conversation: 'eng-1', content: 'next' } }, null);
    const second = append('eng-1', 'next');
    append('eng-2', 'another');
    h.drop();
    h.reconnect();
    const history = h.flows[0]!;
    expect(history.as).toBe('bulk');
    expect(h.flows[1]).toMatchObject({ as: 'live' });
    expect(h.flows[1]!.flow).not.toBe(history.flow);
    expect(h.flows[2]).toEqual(history);
    expect(h.flows[3]!.flow).not.toBe(history.flow);
    for (const { opId } of [first, second]) expect(h.flows[h.sent.findIndex((m) => m.t === 'query' && m.opId === opId)]).toEqual(history);
  });

  it.each([['files.writePart', 'rl2.save-parts'], ['session.fork', 'rl2.worktree-fork']])('queries %s after rollback without sending it again', async (action, requires) => {
    const h = await harness();
    h.channel.peer.push(requires);
    const handle = h.table.act({ action, args: { appSessionId: 'app-1' }, requires, executor: 'machine', atOnce: true }, null);
    expect(h.acts()).toHaveLength(1);
    h.drop();
    h.channel.peer = ['rl2.executor.machine'];
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'machine' }]);
    const outcome = { state: 'done', result: { status: 'ok', hash: 'a'.repeat(64) } };
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome });
    expect(await settled(handle.outcome)).toEqual(outcome);
  });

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
    expect(h.acts().map((m) => m.action.action)).toEqual(['sminos.steer', 'endpoint.grant', 'session.send']);
    h.drop();
    h.reconnect(); // each was sent, then lost, and is asked about, each of its executor
    expect(h.queries().map((m) => (m as { executor: string }).executor)).toEqual(['sminos', 'endpoint', 'engine-host']);
  });
});

describe('after a lost channel', () => {
  it.each(['session.answer', 'session.ui.answer', 'maws.ask.answer', 'maws.pane.answer', 'projects.act.answer', 'sheet.put', 'sminos.answer', 'sminos.decide', 'sminos.dismiss'])('%s cannot wait for a first channel', async (action) => {
    const h = await harness();
    h.drop();
    const answer = h.table.act({ action, args: {} }, null);
    h.reconnect();
    expect(h.acts()).toEqual([]);
    expect(await settled(answer.outcome)).toEqual({ state: 'refused', reason: 'offline' });
  });

  it.each(['session.delete', 'session.worktree.remove'])('%s goes only on its own channel; if the machine never received it, there is no retry', async (action) => {
    const h = await harness();
    h.answer({ t: 'ledgers', names: { machine: 'L1' } });
    const request = { action, executor: 'machine' as const, atOnce: true as const, args: { appSessionId: 'app-1' } };
    const sent = h.table.act(request, null);
    h.drop();
    const late = h.table.act(request, null);
    h.reconnect();
    expect(await settled(late.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    expect(h.queries()).toMatchObject([{ opId: sent.opId }]);
    h.answer({ t: 'queried', opId: sent.opId, state: 'not-received', ledger: 'L1' });
    expect(h.acts()).toHaveLength(1);
    expect(await settled(sent.outcome)).toEqual({ state: 'not-sent' });
  });

  it('only asks about an act dropped before its ack: no second copy goes', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.drop();
    expect(handle.progress()).toBe('unknown');
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([{ t: 'query', opId: handle.opId, opCreated: handle.opCreated, executor: 'engine-host' }]);
    h.answer({ t: 'queried', opId: handle.opId, state: 'done', outcome: { state: 'done', result: 1 } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: 1 });
  });

  /** `request` sent under ledger L1 (null: a machine that names none), lost before its ack; `afterMs` later, asked about, its ledger `said` answers that it never came. */
  const lost = async (request: ActRequest, { noted = 'L1' as string | null, said = 'L1' as string | null, afterMs = 1000 } = {}) => {
    const h = await harness();
    if (noted !== null) h.answer({ t: 'ledgers', names: { 'engine-host': noted } });
    const handle = h.table.act(request, null);
    const first = handle.opId;
    h.drop();
    vi.advanceTimersByTime(afterMs);
    h.reconnect();
    h.answer({ t: 'queried', opId: first, state: 'not-received', ...(said === null ? {} : { ledger: said }) });
    return { h, handle, first };
  };

  it.each(['files.upload', 'files.writePart', 'files.writeOutsidePart', 'folder.writePart', 'sheet.uploadPart', 'machine.customizePart', 'endpoint.mediaPart', 'sminos.mediaCommit'])(
    '%s: a slow part survives two short losses of its own, but not a long one', async (action) => {
      const h = await harness();
      h.channel.peer.push('rl2.ledger-names');
      h.answer({ t: 'ledgers', names: { machine: 'L1' } });
      const handle = h.table.act({ action, args: { part: { index: 2 } }, executor: 'machine', atOnce: true }, null);
      for (const [i, away] of [1000, 3000, 5001].entries()) {
        const opId = handle.opId;
        h.channel.waiting = 'act:' + opId;
        vi.advanceTimersByTime(61_000); // the line is slow, not lost
        h.drop();
        vi.advanceTimersByTime(away);
        h.reconnect();
        expect(h.queries().at(-1)).toMatchObject({ opId });
        expect(h.acts()).toHaveLength(i + 1);
        h.answer({ t: 'queried', opId, state: 'not-received', ledger: 'L1' });
        if (away < 5000) {
          expect(handle.opId).not.toBe(opId);
          expect(h.acts().at(-1)?.action).toMatchObject({ opId: handle.opId, args: { part: { index: 2 } } });
        }
      }
      expect(await settled(handle.outcome)).toEqual({ state: 'not-sent' });
      expect(h.acts()).toHaveLength(3);
    });

  it('a part cannot outlive an explicit deadline or follow a different ledger; history and messages still age from the press', async () => {
    const part = { action: 'files.upload', args: { part: { index: 1 } } };
    for (const request of [{ ...part, sendBy: Date.now() + 500 }, { ...SEND, pressedAt: Date.now() - 6000 },
      { action: 'session.history.append', args: { conversation: 'c' }, pressedAt: Date.now() - 6000 }]) {
      const { h, handle } = await lost(request);
      expect(h.acts()).toHaveLength(1);
      expect(await settled(handle.outcome)).toEqual({ state: 'not-sent' });
    }
    const { h, handle } = await lost(part, { said: 'L2' });
    expect(await settled(handle.outcome)).toEqual({ state: 'unknown', reason: 'other-ledger' });
    expect(h.acts()).toHaveLength(1);
  });

  it('does not send a second shell command or note even if the original never came', async () => {
    for (const action of ['session.bash', 'session.memoryAppend']) {
      const { h, handle } = await lost({ ...SEND, action, atOnce: true });
      expect(h.acts()).toHaveLength(1);
      expect(await settled(handle.outcome)).toEqual({ state: 'not-sent' });
    }
  });

  it('sends a message again as a new operation once the ledger that would have claimed it says it never came, seconds after the press', async () => {
    const { h, handle, first } = await lost(SEND);
    expect(h.acts()).toHaveLength(2);
    const second = h.acts()[1].action;
    expect(second.opId).not.toBe(first);
    expect(second).toMatchObject({ opId: handle.opId, opCreated: handle.opCreated, args: SEND.args, context: CONTEXT });
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'done', result: 1 } });
    expect(await settled(handle.outcome)).toEqual({ state: 'done', result: 1 });
  });

  it('settles `not-sent`, sending nothing more, past those seconds, from a machine that names no ledger, and for a Stop, an answer or a restart', async () => {
    const waited: ActRequest = { ...SEND, pressedAt: Date.now() - 4_500 }; // it waited its turn before it was made
    const answer: ActRequest = { action: 'maws.ask.answer', session: 'app-1', context: CONTEXT, args: { appSessionId: 'app-1', askId: 'a' } };
    const stop: ActRequest = { action: 'session.interrupt', session: 'app-1', context: CONTEXT, args: { appSessionId: 'app-1', cancelEngineQueued: false } };
    for (const { h, handle } of [await lost(SEND, { afterMs: 5_001 }), await lost(waited), await lost(SEND, { noted: null, said: null }), await lost(stop), await lost(answer), await lost({ action: 'machine.restart', args: { part: 'chats', start: 'w' }, executor: 'engine-host' })]) {
      expect(await settled(handle.outcome)).toEqual({ state: 'not-sent' });
      expect(h.acts()).toHaveLength(1);
    }
  });

  it('settles `unknown`, never `not-sent`, when another ledger than the one it was sent under says it never came', async () => {
    for (const { h, handle } of [await lost(SEND, { said: 'L2' }), await lost(SEND, { said: null })]) {
      expect(await settled(handle.outcome)).toEqual({ state: 'unknown', reason: 'other-ledger' });
      expect(h.acts()).toHaveLength(1);
    }
  });

  it('settles `unknown` an outcome the machine could not write down, asking no more', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    h.answer({ t: 'ack', opId: handle.opId, state: 'accepted' });
    h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'unknown', reason: 'unwritten' } });
    expect(await settled(handle.outcome)).toEqual({ state: 'unknown', reason: 'unwritten' });
    expect(h.queries()).toEqual([]);
  });

  it('settles `unknown` a terminal act whose failure may have run: `unconfirmed`, `interrupted`, and `failed` or a refused delivery from an sminos that names no ledger', async () => {
    const outcomeOf = async (code: string, named: boolean) => {
      const h = await harness();
      if (named) h.answer({ t: 'ledgers', names: { sminos: 'L1' } });
      const handle = h.table.act({ action: 'sminos.send', args: { text: 'hi' } }, null);
      h.answer({ t: 'done', opId: handle.opId, outcome: { state: 'failed', error: { code } } });
      return settled(handle.outcome);
    };
    const unconfirmed = { state: 'unknown', reason: 'unconfirmed' };
    expect(await outcomeOf('unconfirmed', true)).toEqual(unconfirmed);
    expect(await outcomeOf('interrupted', true)).toEqual(unconfirmed);
    expect(await outcomeOf('failed', false)).toEqual(unconfirmed);
    expect(await outcomeOf('refused-delivery', false)).toEqual(unconfirmed);
    expect(await outcomeOf('failed', true)).toEqual({ state: 'failed', error: { code: 'failed' } });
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

  it('counts no ack within 10 s on a live channel as lost: ambiguous, and queried', async () => {
    const h = await harness();
    const handle = h.table.act(SEND, null);
    vi.advanceTimersByTime(10_000);
    expect(h.queries()).toHaveLength(1);
    h.answer({ t: 'ack', opId: handle.opId, state: 'refused', reason: 'stale' }); // a late refusal settles nothing now
    expect(await settled(handle.outcome)).toBeNull();
  });

  it('asks nothing of an act that still waits its turn on the channel: the 10 s are its answer’s (RW7)', async () => {
    const h = await harness();
    h.channel.waiting = 'act:app-1';
    h.table.act(SEND, null);
    vi.advanceTimersByTime(25_000);
    expect(h.queries()).toHaveLength(0);
    h.channel.waiting = '';
    vi.advanceTimersByTime(9_000);
    expect(h.queries()).toHaveLength(0);
    vi.advanceTimersByTime(1_500);
    expect(h.queries()).toHaveLength(1);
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

  it('refuses `offline`, never sent, an act whose machine isn’t back 5 s after the press', async () => {
    const h = await harness();
    h.drop();
    const handle = h.table.act(SEND, null);
    expect(handle.progress()).toBe('waiting');
    vi.advanceTimersByTime(4999);
    h.reconnect();
    h.drop();
    // it went on the channel at 4.9 s, so it was sent; a fresh one held the whole window is not
    const held = h.table.act(SEND, null);
    vi.advanceTimersByTime(4999);
    expect(await settled(held.outcome)).toBeNull();
    vi.advanceTimersByTime(1);
    expect(await settled(held.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    h.reconnect();
    expect(h.acts().map((m) => m.action.opId)).toEqual([handle.opId]);
    expect(handle.progress()).not.toBe('waiting');
  });

  it('judges the 5 s by the clock: a channel that comes before a timer that slept sends nothing', async () => {
    const h = await harness();
    h.drop();
    const handle = h.table.act(SEND, null);
    vi.setSystemTime(Date.now() + 10 * 60_000); // the Mac slept: no timer ran
    h.reconnect();
    expect(h.acts()).toEqual([]);
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'offline' });
  });

  it('sends an act made long after its press only where its machine wasn’t away past those 5 s', async () => {
    const h = await harness();
    const pressedAt = Date.now();
    vi.advanceTimersByTime(20_000); // what it waited for came over a channel that stood
    h.table.act({ ...SEND, pressedAt }, null);
    expect(h.acts()).toHaveLength(1);
    h.drop();
    vi.advanceTimersByTime(10_000);
    h.reconnect();
    const late = h.table.act({ ...SEND, pressedAt }, null);
    expect(await settled(late.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    h.table.act(SEND, null); // pressed since
    expect(h.acts()).toHaveLength(2);
  });

  it('is not refused for the 5 s where the machine came back in time and the act is still being written down', async () => {
    const h = await harness();
    h.drop();
    let written!: () => void;
    const handle = h.table.act({ ...SEND, leaving: () => new Promise<void>((resolve) => (written = resolve)) }, null);
    vi.advanceTimersByTime(4990);
    h.reconnect();
    vi.advanceTimersByTime(100);
    written();
    expect(await settled(handle.outcome)).toBeNull();
    expect(h.acts()).toHaveLength(1);
  });

  it('doesn’t take a change of route for an absence', async () => {
    const h = await harness();
    const pressedAt = Date.now();
    vi.advanceTimersByTime(20_000);
    h.drop();
    h.reconnect();
    h.table.act({ ...SEND, pressedAt }, null);
    expect(h.acts()).toHaveLength(1);
  });

  it('takes a sleep on a channel that lives on for an absence', async () => {
    const h = await harness();
    const pressedAt = Date.now();
    vi.setSystemTime(Date.now() + 10 * 60_000);
    h.table.slept();
    const late = h.table.act({ ...SEND, pressedAt }, null);
    expect(await settled(late.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    expect(h.acts()).toEqual([]);
  });

  it('holds one that may go late for the 60 s its machine would take it in, and no longer', async () => {
    const h = await harness();
    h.drop();
    const first = h.table.act({ ...SEND, late: true }, null);
    vi.advanceTimersByTime(59_999);
    h.reconnect();
    expect(h.acts().map((m) => m.action.opId)).toEqual([first.opId]);
    h.drop();
    const second = h.table.act({ ...SEND, late: true }, null);
    vi.advanceTimersByTime(60_000);
    expect(await settled(second.outcome)).toEqual({ state: 'refused', reason: 'offline' });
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
});

describe('step-up', () => {
  it('takes a signature nobody was asked for as no press', async () => {
    let sign!: () => void;
    const h = await harness({
      sign: (request) => new Promise((resolve) => (sign = () => resolve({ ok: true, action: { v: 1, org: 'org-1', device: 'd1', nonce: 'A'.repeat(22), created: new Date().toISOString(), ...request, stepUp: 'B'.repeat(86) } as unknown as Action }))),
    });
    const handle = h.table.act({ ...SEND, stepUp: 'required' }, null);
    vi.setSystemTime(Date.now() + 60_000); // asleep as it was signed, on a channel that lived on
    h.table.slept();
    sign();
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    expect(h.acts()).toEqual([]);
  });

  it('counts the 5 s from the confirmation, which is the press', async () => {
    const h = await harness();
    const handle = h.table.act({ ...SEND, stepUp: 'required', pressedAt: Date.now() - 30_000 }, null);
    h.drop();
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(4999);
    expect(await settled(handle.outcome)).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(await settled(handle.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    h.reconnect();
    expect(h.acts()).toEqual([]);
  });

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
// a sheet's put as lane B's adapter builds it (`putActOf`), on this table, goes never to a peer that lists no `rl2.sheet`.
// Like other answers it never waits for a connection; a copy that may have gone is only asked about.
describe('a sheet’s put', () => {
  const SHEET_PEER = ['rl2.executor.machine', 'rl2.sheet'];
  const line = { v: 1 as const, key: 'maws-00000001', kind: 'answer' as const, id: 'q1', revision: 1, picks: ['Yes'], by: 'maws' as const };
  const put = () => putActOf({ session: '5eed0000-0000-4000-8000-000000000001', lines: [line] }, Date.now() + 60_000);

  it('is not sent again on a next channel whose endpoint lists no `rl2.sheet`', async () => {
    const h = await harness();
    h.channel.peer = SHEET_PEER;
    const went = h.table.act(put(), null);
    h.drop();
    h.channel.peer = ['rl2.executor.machine']; // the machine came back as an older build
    h.reconnect();
    expect(await settled(went.outcome)).toEqual({ state: 'unknown', reason: 'not-offered' });
    expect(h.acts()).toHaveLength(1);
    expect(h.queries()).toEqual([]);
  });

  it('an answer pressed as the channel drops goes nowhere on the next one, even with no picture', async () => {
    const h = await harness();
    h.drop();
    const answer = h.table.act(put(), null);
    h.channel.peer = SHEET_PEER;
    h.reconnect();
    expect(h.sent).toEqual([]);
    expect(await settled(answer.outcome)).toEqual({ state: 'refused', reason: 'offline' });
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
  const ROLLED_BACK = ['rl2.executor.machine'];

  it.each([BOUND, 'rl2.composer-acts', 'rl2.run-acts' /* RW10 G10 */, 'rl2.side-threads'])('is never resealed on a rolled-back peer when sent and unacknowledged: asked about there, and settled by its ledger (%s)', async (requires) => {
    const h = await harness();
    h.channel.peer = [...ROLLED_BACK, requires];
    const handle = h.table.act({ ...ANSWER, requires }, null);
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
});

describe('an act written down before it goes (RW6)', () => {
  /** A caller's `leaving`, its writes answered by the test, and what it was told. */
  const recorded = () => {
    const ops: { opId: string; ledger: string | null }[] = [];
    const noted: { opId: string; ledger: string | null }[] = [];
    const writes: { done(): void; fail(): void }[] = [];
    const request: ActRequest = {
      ...SEND,
      leaving: ({ opId, ledger }) => new Promise((done, fail) => void (ops.push({ opId, ledger }), writes.push({ done, fail: () => fail(new Error('disk full')) }))),
      noted: ({ opId, ledger }) => void noted.push({ opId, ledger }),
    };
    return { ops, noted, writes, request };
  };
  const tick = () => vi.advanceTimersByTimeAsync(0);

  it('sends no copy before its write is done, and none when it fails', async () => {
    const h = await harness();
    const r = recorded();
    const first = h.table.act(r.request, null);
    await tick();
    expect(h.acts()).toEqual([]);
    r.writes[0].done();
    await tick();
    expect(h.acts().map((m) => m.action.opId)).toEqual([first.opId]);
    const second = h.table.act(r.request, null);
    r.writes[1].fail();
    expect(await settled(second.outcome)).toEqual({ state: 'refused', reason: 'unrecorded' });
    expect(h.acts()).toHaveLength(1);
  });

  it('is written again, under its new operation, before the following copy goes', async () => {
    const h = await harness();
    const r = recorded();
    h.table.told({ 'engine-host': 'L1' });
    const handle = h.table.act(r.request, null);
    const before = handle.opId;
    r.writes[0].done();
    await tick();
    h.drop();
    h.reconnect();
    h.answer({ t: 'ledgers', names: { 'engine-host': 'L1' } });
    h.answer({ t: 'queried', opId: before, state: 'not-received', ledger: 'L1' });
    expect(r.ops).toEqual([{ opId: before, ledger: 'L1' }, { opId: handle.opId, ledger: 'L1' }]);
    expect(h.acts()).toHaveLength(1);
    r.writes[1].done();
    await tick();
    expect(h.acts().map((m) => m.action.opId)).toEqual([before, handle.opId]);
    expect(handle.opId).not.toBe(before);
  });

  it('of a Stop goes on its own channel or not at all, and is asked about on the next one once a copy went', async () => {
    const h = await harness();
    const r = recorded();
    const lost = h.table.act({ ...r.request, atOnce: true }, null);
    h.drop();
    expect(await settled(lost.outcome)).toEqual({ state: 'refused', reason: 'offline' });
    h.reconnect();
    r.writes[0].done();
    await tick();
    expect(h.acts()).toEqual([]);
    const went = h.table.act({ ...SEND, atOnce: true }, null);
    h.drop();
    h.reconnect();
    expect(await settled(went.outcome)).toBeNull();
    expect(h.queries()).toMatchObject([{ opId: went.opId }]);
  });

  it('waits for the next channel, written once, when its channel went during the write', async () => {
    const h = await harness();
    const r = recorded();
    h.table.act(r.request, null);
    h.drop();
    r.writes[0].done();
    await tick();
    expect(h.acts()).toEqual([]);
    h.reconnect();
    expect(h.acts()).toHaveLength(1);
    expect(r.ops).toHaveLength(1);
  });

  it('says the ledger it went under when that was not known at the write', async () => {
    const h = await harness();
    const r = recorded();
    const handle = h.table.act(r.request, null);
    r.writes[0].done();
    await tick();
    h.answer({ t: 'ledgers', names: { 'engine-host': 'L1' } });
    expect(r.noted).toEqual([{ opId: handle.opId, ledger: 'L1' }]);
  });

  it('is taken back while no copy went, the write under way included, and never after', async () => {
    const h = await harness();
    const r = recorded();
    const taken = h.table.act(r.request, null);
    expect(taken.withdraw!()).toBe(true);
    r.writes[0].done();
    expect(await settled(taken.outcome)).toEqual({ state: 'refused', reason: 'withdrawn' });
    expect(h.acts()).toEqual([]);
    const gone = h.table.act(SEND, null);
    expect(gone.withdraw!()).toBe(false);
    h.drop(); // it may have arrived: still not to be taken back
    expect(gone.withdraw!()).toBe(false);
  });

  it('asks after an op of an earlier run by the ledger its caller kept', async () => {
    const h = await harness();
    const op = { opId: 'A'.repeat(22), opCreated: new Date().toISOString(), executor: 'engine-host' as const };
    const same = h.table.requery({ ...op, ledger: 'L1' }, null);
    h.answer({ t: 'queried', opId: op.opId, state: 'not-received', ledger: 'L1' });
    expect(await settled(same.outcome)).toEqual({ state: 'not-sent' });
    const other = h.table.requery({ ...op, ledger: 'L1' }, null);
    h.answer({ t: 'queried', opId: op.opId, state: 'not-received', ledger: 'L2' });
    expect(await settled(other.outcome)).toEqual({ state: 'unknown', reason: 'other-ledger' });
  });
});
