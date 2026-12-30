// The remote lane A adapter over a scripted link: what a terminal session's state says while its machine is reachable and
// its subscription is not (MAWS #1080, RW4). A restart of the machine's sminos ends every subscription there `unavailable`
// with the link up, so nothing the link says of itself shows it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LaneARaised, LaneAState } from '@shared/ipc/schema/lane-a';
import { askedOf, presentedOf } from '@shared/lane-a/asked';
import { laneAEntryOf } from '@shared/lane-a/attention-entry';
import { presentedAnswerOf } from '@shared/lane-a/presented';
import { FakeLink } from '../../../test/lane-b/fake-link';
import type { RemoteLink, SubscriptionSink } from '../machines/remote/link';
import { createKeptSessions } from '../sessions/kept';
import { createRemoteLaneA } from './remote';

const S = 'la-1';
const snapshot = {
  project: 'p', machine: 'mini', session: S, kind: 'snapshot', sub: 'up-1', n: 0,
  body: {
    rows: [], more: false, subagents: [], streaming: [],
    presence: { record: { status: 'idle' }, bridge: true, launch: 'L1', capabilities: { sminos: '1.27.16', protocol: 1, engine: '2.1.312', ops: ['deliver', 'interrupt', 'model', 'command', 'compact', 'btw', 'stop-agent', 'tell'], reads: [], routes: {}, controls: {} } },
  },
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('says a session’s updates stopped when its machine ended the subscription and is still reachable, until a snapshot comes', async () => {
  const sinks: SubscriptionSink[] = [];
  let down = false; // the machine's sminos: every subscription is ended as it opens
  const act = vi.fn(() => new Promise(() => {}));
  const link = {
    name: 'mini', machine: 'm-mini', state: () => 'up', refusal: () => null, carrier: () => 'direct',
    caps: () => ({ member: 'me', clientClass: 'app', machine: { grades: [] } }), onState: () => () => {}, onCaps: () => () => {}, onChannel: () => () => {}, onProbed: () => () => {},
    peerCapabilities: () => null, call: () => new Promise(() => {}), act,
    subscribe: (_input: unknown, sink: SubscriptionSink) => (sinks.push(sink), down && queueMicrotask(() => sink.ended('unavailable')), { close: () => {} }),
  } as unknown as RemoteLink;
  let state: LaneAState | null = null;
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'laneA.changed' && (state = (payload as { state: LaneAState | null }).state)) });
  const reason = () => state?.link?.reason ?? null;
  const ctx = { client: { onGone: () => () => {} } } as never;
  const snap = () => (sinks.at(-1)!.subbed('snapshot', null as never), sinks.at(-1)!.snapshot(null as never, snapshot as never));

  await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
  snap();
  expect(state).toMatchObject({ bridge: 'live' });
  expect(reason()).toBeNull();

  // at once, and through each retry that is ended too
  down = true;
  sinks.at(-1)!.ended('unavailable');
  expect(reason()).toBe('mini stopped sending this session’s updates');
  await vi.advanceTimersByTimeAsync(2_500);
  expect(reason()).toBe('mini stopped sending this session’s updates');
  expect(await lane.dispatch(link, 'laneA.interrupt', { appSessionId: S }, ctx)).toMatchObject({ ok: true, value: { state: 'refused', message: 'mini stopped sending this session’s updates' } });
  expect(act).not.toHaveBeenCalled();

  // back after a long outage: asked again within 5 s, so the controls are not held closed long after
  await vi.advanceTimersByTimeAsync(40_000);
  down = false;
  const asked = sinks.length;
  await vi.advanceTimersByTimeAsync(5_000);
  expect(sinks.length).toBe(asked + 1);
  snap();
  expect(reason()).toBeNull();
  lane.stop();
});

// RW4: on a machine that says when a view is current, a request seen before a loss may have been answered elsewhere
it('refuses an answer while the session’s view is not known to be current, with nothing sent', async () => {
  const link = new FakeLink();
  link.peers = ['rl2.ready-mark'];
  const views: unknown[] = [];
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'remote.view' && views.push((payload as { view: { state: string } | null }).view?.state ?? null)) });
  const ctx = { client: { onGone: () => () => {} } } as never;
  await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
  const [sub] = link.open();
  sub.sink.subbed('snapshot', { epoch: 'e', seq: 1 });
  sub.sink.snapshot({ epoch: 'e', seq: 1 }, snapshot);
  const answer = () => lane.dispatch(link, 'laneA.answer', { appSessionId: S, request: 'rq-1', answer: { kind: 'permission', decision: 'allow' } }, ctx);
  expect(await answer()).toMatchObject({ ok: true, value: { outcome: 'refused', message: 'Catching up with mini…' } });
  sub.sink.ready!({ epoch: 'e', seq: 1 }, []);
  expect(await answer(), 'current: the request itself is judged').toMatchObject({ ok: true, value: { outcome: 'not_pending' } });
  link.lose();
  expect(await answer()).toMatchObject({ ok: true, value: { outcome: 'refused', message: 'Reconnecting to mini…' } });
  expect(views).toEqual(['unknown', 'catching-up', 'current', 'last-known']);
  expect(link.acts).toEqual([]);
  lane.stop();
});

it.each(['snapshot', 'replay', 'second window'] as const)('reads the idle terminal’s choice again on a %s', async (mode) => {
  const link = new FakeLink();
  const told: LaneAState[] = [];
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'laneA.changed' && told.push((payload as { state: LaneAState }).state)) });
  await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, { client: { onGone: () => () => {} } } as never);
  const [{ sink }] = link.open();
  const at = { epoch: 'e', seq: 1 };
  let model = 'haiku';
  link.answers.set('sminos.read', ({ id }) => {
    sink.event(at, { ...snapshot, kind: 'read', body: { id, result: { override: { model } } } });
    return { ok: true, output: {} };
  });
  sink.subbed('snapshot', at);
  sink.snapshot(at, snapshot);
  await vi.advanceTimersByTimeAsync(0);
  expect(told.at(-1)?.override?.model).toBe('haiku');
  model = 'sonnet';
  if (mode === 'second window') {
    await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, { client: { id: 'other', onGone: () => () => {} } } as never);
    link.open()[1].sink.subbed('snapshot', at);
    link.open()[1].sink.snapshot(at, snapshot);
  } else {
    link.lose();
    link.relink();
    sink.subbed(mode, at);
    if (mode === 'snapshot') sink.snapshot(at, snapshot);
  }
  await vi.advanceTimersByTimeAsync(0);
  expect(told.at(-1)?.override?.model).toBe('sonnet');
  lane.stop();
});

it('keeps the idle status refresh when the window it was sent through closes', async () => {
  const link = new FakeLink();
  const told: LaneAState[] = [];
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'laneA.changed' && told.push((payload as { state: LaneAState }).state)) });
  const at = { epoch: 'e', seq: 1 };
  let release = () => {};
  let model = 'haiku';
  link.answers.set('sminos.read', ({ id, sub }) => {
    if (model === 'haiku' || sub === link.open().at(-1)!.id) link.open().at(-1)!.sink.event(at, { ...snapshot, kind: 'read', body: { id, result: { override: { model } } } });
    return { ok: true, output: {} };
  });
  for (const id of ['first', 'second']) {
    const ctx = { client: { id, onGone: (gone: () => void) => { if (id === 'first') release = gone; return () => {}; } } } as never;
    await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
    const { sink } = link.open().at(-1)!;
    sink.subbed('snapshot', at);
    sink.snapshot(at, snapshot);
    await vi.advanceTimersByTimeAsync(0);
    model = 'sonnet';
  }
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(told.at(-1)?.override?.model).toBe('sonnet');
  lane.stop();
});

// RW4: two windows show one session, each from its own watch
it('tells each window its own watch’s view, and judges an answer by the window that gives it', async () => {
  const link = new FakeLink();
  link.peers = ['rl2.ready-mark'];
  const views = new Map<string, string | null>();
  let pending: string[] = [];
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => {
    const said = payload as { watch: string; view: { state: string } | null };
    if (name === 'remote.view') views.set(said.watch, said.view?.state ?? null);
    if (name === 'laneA.changed') pending = ((payload as { state: LaneAState | null }).state?.pending ?? []).map((raised) => raised.request);
  } });
  const window = (id: string) => ({ client: { id, onGone: () => () => {} } }) as never;
  const watch = async (id: string) => ((await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, window(id))) as { value: { watch: string } }).value.watch;
  const answer = (id: string) => lane.dispatch(link, 'laneA.answer', { appSessionId: S, request: 'rq-1', answer: { kind: 'permission', decision: 'allow' } }, window(id));
  const opened = (sub: { sink: SubscriptionSink }) => {
    sub.sink.subbed('snapshot', { epoch: 'e', seq: 1 });
    sub.sink.snapshot({ epoch: 'e', seq: 1 }, snapshot);
    sub.sink.ready!({ epoch: 'e', seq: 1 }, []);
  };
  const one = await watch('w1');
  opened(link.open()[0]);
  const two = await watch('w2');
  expect([views.get(one), views.get(two)]).toEqual(['current', 'unknown']);
  expect(await answer('w2')).toMatchObject({ value: { outcome: 'refused' } });
  expect(await answer('w1')).toMatchObject({ value: { outcome: 'not_pending' } });
  opened(link.open()[1]);
  link.open()[0].sink.ended('unavailable', 'service');
  expect([views.get(one), views.get(two)]).toEqual(['last-known', 'current']);
  expect(await answer('w1')).toMatchObject({ value: { outcome: 'refused' } });
  expect(await answer('w2'), 'the other window’s stands').toMatchObject({ value: { outcome: 'not_pending' } });
  // what the machine says from here reaches the surviving window alone, which the session's state and its answers follow
  link.open()[0].sink.event({ epoch: 'e', seq: 2 }, { project: 'p', machine: 'mini', session: S, kind: 'raised', sub: null, n: null, body: { session: S, mac: 'm', request: 'rq-1', tool: 'Bash', input: { command: 'ls' } } });
  expect(pending).toEqual(['rq-1']);
  expect(await answer('w1')).toMatchObject({ value: { outcome: 'refused', code: 'offline' } });
  link.onAct = (act) => act.settle({ state: 'refused', reason: 'offline' });
  await answer('w2');
  expect(link.acts.map((act) => act.request.action), 'the request it shows is the one it answers').toEqual(['sminos.decide']);
  const pressed = answer('w2');
  link.lose(); // as its digest is worked out: it goes on no later channel
  link.relink();
  expect(await pressed).toMatchObject({ value: { outcome: 'refused', code: 'offline', message: expect.stringContaining('mini') } });
  expect(link.acts).toHaveLength(1);
  lane.stop();
});

// RW4: access taken away: the windows are told before their watches end, so none opens another
it('ends every watch of a session whose access was taken away, and answers no more of it until the machine opens it again, asked when it comes on screen', async () => {
  const link = new FakeLink();
  link.peers = ['rl2.ready-mark'];
  const said: string[] = [];
  let shown = true;
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, shown: () => shown, emit: (_machine, name, payload) => {
    const { watch, view, ended } = payload as { watch?: string; view?: { reason: string | null } | null; ended?: string };
    if (name === 'remote.view' && watch === undefined) said.push(`view ${view?.reason ?? 'none'}`);
    else if (ended !== undefined) said.push(`ended ${ended}`);
  } });
  const window = (id: string) => ({ client: { id, onGone: () => () => {} } }) as never;
  for (const id of ['w1', 'w2']) await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, window(id));
  for (const sub of link.open()) sub.sink.subbed('snapshot', { epoch: 'e', seq: 1 });
  link.open()[0].sink.ended('grade');
  expect(said).toEqual(['view removed', 'ended removed', 'ended removed']);
  expect(link.open()).toEqual([]);
  const refused = async () => !((await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, window('w1'))) as { ok: boolean }).ok;
  const comesOn = () => {
    for (const on of [false, true]) {
      shown = on;
      lane.refresh();
    }
  };
  lane.refresh();
  expect([await refused(), link.open()], 'still on screen').toEqual([true, []]);
  comesOn();
  link.open()[0].sink.ended('grade');
  expect([await refused(), said.includes('view none')]).toEqual([true, false]);
  comesOn();
  link.open()[0].sink.subbed('snapshot', { epoch: 'e', seq: 1 });
  expect([said.at(-1), link.open()]).toEqual(['view none', []]);
  expect(await refused()).toBe(false);
  link.open()[0].sink.subbed('snapshot', { epoch: 'e', seq: 2 });
  link.open()[0].sink.ended('grade');
  link.end('closed'); // the machine left the roster: a link made again says anew
  lane.refresh();
  expect(said.slice(-2)).toEqual(['ended removed', 'view none']);
  lane.stop();
});

// RW5: another member's session that they no longer let this person read: its window lets it go at the refusal
it('gives what was kept of a session to one more window, and to none after its machine refused that one', async () => {
  const link = new FakeLink();
  link.peers = ['rl2.ready-mark'];
  const messages: unknown[] = [];
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, kept: createKeptSessions({ remote: () => link }), emit: (_machine, name, payload) => void (name === 'laneA.plane' && messages.push(...((payload as { messages?: unknown[] }).messages ?? []))) });
  const ctx = { client: { id: 'w1', onGone: () => () => {} } } as never;
  const watch = async () => ((await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx)) as unknown as { value: { watch: string } }).value.watch;
  const first = await watch();
  link.open()[0].sink.subbed('snapshot', { epoch: 'e', seq: 1 });
  link.open()[0].sink.snapshot({ epoch: 'e', seq: 1 }, snapshot);
  await lane.dispatch(link, 'laneA.watch', { appSessionId: S, agentId: 'a1' }, ctx); // a subagent's view stays open throughout
  await lane.dispatch(link, 'laneA.unwatch', { appSessionId: S, watch: first }, ctx);
  messages.length = 0;
  const second = await watch();
  expect(messages).toMatchObject([{ body: { kept: true } }]);
  link.open().at(-1)!.sink.ended('grade');
  await lane.dispatch(link, 'laneA.unwatch', { appSessionId: S, watch: second }, ctx);
  messages.length = 0;
  await watch();
  expect(messages).toEqual([]);
  lane.stop();
});

// RW6: a tab closed and opened again finds what became of the message it sent, however long after it settled
it('says a message is being asked about while it is, and keeps its end until a window has seen it', async () => {
  const link = new FakeLink();
  let state: LaneAState | null = null;
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'laneA.changed' && (state = (payload as { state: LaneAState | null }).state)) });
  const ctx = { client: { id: 'w1', onGone: () => () => {} } } as never;
  const open = async () => {
    const { value } = (await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx)) as unknown as { value: { watch: string } };
    const sub = link.open().at(-1)!;
    sub.sink.subbed('snapshot', { epoch: 'e', seq: 1 });
    sub.sink.snapshot({ epoch: 'e', seq: 1 }, snapshot);
    return value.watch;
  };
  const deliveries = () => state?.deliveries.map((d) => [d.state, d.code]);
  const watch = await open();
  void lane.dispatch(link, 'laneA.send', { appSessionId: S, text: 'hello' }, ctx);
  await vi.advanceTimersByTimeAsync(0);
  expect(deliveries()).toEqual([['queued', undefined]]);
  link.acts[0].move('unknown');
  expect(deliveries()).toEqual([['queued', 'checking']]);
  await lane.dispatch(link, 'laneA.unwatch', { appSessionId: S, watch }, ctx);
  link.acts[0].settle({ state: 'done', result: { submitted: true } });
  await vi.advanceTimersByTimeAsync(600_000);
  await open();
  expect(deliveries()).toEqual([['unconfirmed', 'handed-over']]);
  lane.stop();
});

// RW6: a message waits for its machine as long as its record lets it, and two go in the order they were pressed
it('sends what was pressed while the channel was away once it is back, in order, and passes over one taken back', async () => {
  const link = new FakeLink();
  link.onAct = (act) => act.settle({ state: 'done', result: { submitted: true, entered: true } });
  const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: () => {} });
  const ctx = { client: { id: 'w1', onGone: () => () => {} } };
  await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx as never);
  const open = () => {
    const sub = link.open().at(-1)!;
    sub.sink.subbed('snapshot', { epoch: 'e', seq: 1 });
    sub.sink.snapshot({ epoch: 'e', seq: 1 }, snapshot);
  };
  open();
  const back = new Set<string>();
  const press = (text: string) => {
    const attempt = { pressedAt: Date.now(), open: () => !back.has(text), hooks: () => ({ leaving: async () => {}, noted: () => {} }), made: () => {} };
    return lane.dispatch(link, 'laneA.send', { appSessionId: S, text }, { ...ctx, attempt } as never);
  };
  link.set('down');
  const first = press('one');
  await vi.advanceTimersByTimeAsync(30);
  const gone = press('two');
  await vi.advanceTimersByTimeAsync(30);
  void press('three');
  back.add('two');
  await vi.advanceTimersByTimeAsync(70); // the first has looked again, and its next look is the last to come
  expect(link.acts).toEqual([]);
  link.set('up');
  open();
  await vi.advanceTimersByTimeAsync(400);
  expect(link.acts.map((act) => (act.request.args as { text: string }).text)).toEqual(['one', 'three']);
  expect(await gone).toMatchObject({ value: { state: 'refused', code: 'withdrawn' } });
  await first;
  link.set('down');
  const late = press('four');
  await vi.advanceTimersByTimeAsync(5_200);
  expect(await late).toMatchObject({ value: { state: 'refused', code: 'offline' } });
  expect(link.acts).toHaveLength(2);
  lane.stop();
});

// RW6: what is sealed for the machine acts on what the window showed. Unbound, a Stop reached whichever turn ran there as
// it landed, and an answer the request pending under the id by then.
describe('a Stop and an answer on what was on screen', () => {
  const at = (seq: number) => ({ epoch: 'e', seq });
  const say = (kind: string, body: unknown) => ({ project: 'p', machine: 'mini', session: S, kind, sub: null, n: null, body });
  async function watched(controls: Record<string, unknown> = {}) {
    const link = new FakeLink();
    link.peers = ['rl2.ready-mark'];
    link.onAct = (act) => act.settle({ state: 'done', result: {} });
    const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: () => {} });
    const ctx = { client: { id: 'w', onGone: () => () => {} } } as never;
    await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
    const [{ sink }] = link.open();
    const presence = { ...snapshot.body.presence, turn: 't2', capabilities: { ...snapshot.body.presence.capabilities, controls } };
    sink.subbed('snapshot', at(1));
    sink.snapshot(at(1), { ...snapshot, body: { ...snapshot.body, presence } });
    sink.ready!(at(1), []);
    const raise = (seq: number, body: Record<string, unknown>) => sink.event(at(seq), say('raised', { session: S, mac: 'm', request: 'rq-1', tool: 'Bash', ...body }) as never);
    const stop = async (presented: unknown) => ((await lane.dispatch(link, 'laneA.interrupt', { appSessionId: S, presented }, ctx)) as { value: unknown }).value;
    const allow = async (presented: unknown) => ((await lane.dispatch(link, 'laneA.answer', { appSessionId: S, request: 'rq-1', answer: { kind: 'permission', decision: 'allow', scope: 'once' }, presented }, ctx)) as { value: unknown }).value;
    return { link, lane, sink, raise, stop, allow };
  }
  const ENDED = { state: 'refused', message: 'Not stopped: the turn you stopped had already ended on mini' };
  const CHANGED = { outcome: 'refused', code: 'request-changed', message: 'Not answered: the request changed on mini. Review the current request.' };

  it('seals no Stop for a turn or a launch that is gone, nor for a sminos that would stop whichever runs', async () => {
    const older = await watched();
    expect(await older.stop({ launch: 'L1', turn: 't1' })).toMatchObject(ENDED);
    expect(await older.stop({ launch: 'L0', turn: 't2' })).toMatchObject(ENDED);
    expect(older.link.acts).toEqual([]);
    for (const pressed of [{ launch: 'L1', turn: 't2' }, { launch: 'L1' }]) expect(await older.stop(pressed)).toEqual({ state: 'refused', code: 'not-offered', message: 'Not stopped: update sminos on mini to stop a turn from here' }); // RW10 G2
    expect(await older.stop(undefined)).toMatchObject({ state: 'refused', code: 'not-presented' });
    expect(older.link.acts).toEqual([]);
    older.lane.stop();
    const { link, lane, stop } = await watched({ 'interrupt.turn': { available: true } });
    link.onAct = (act) => act.settle({ state: 'failed', error: { code: 'turn-ended' } });
    expect(await stop({ launch: 'L1', turn: 't2' })).toMatchObject(ENDED);
    expect(link.acts.map((act) => act.request.args)).toEqual([{ session: S, turn: 't2' }]);
    lane.stop();
  });

  // RW10 G2: what a control was pressed on goes with it
  it.each([['laneA.model', { model: 'haiku' }], ['laneA.command', { name: 'compact', args: '' }], ['laneA.compact', {}], ['laneA.btw', { prompt: 'why?' }], ['laneA.stopAgent', { agentId: 'a1' }], ['laneA.tell', { agentId: 'a1', text: 'x' }]] as const)('%s pressed on another launch touches none', async (name, input) => {
    const { link, lane } = await watched({ model: { available: true } });
    const press = async (shown?: unknown) => ((await lane.dispatch(link, name, { appSessionId: S, ...input }, { client: { id: 'w', onGone: () => () => {} }, ...(shown !== undefined && { shown }) } as never)) as { value: unknown }).value;
    for (const shown of [{ launch: 'L0', conversation: S }, { launch: null, conversation: S }, undefined]) expect(await press(shown)).toMatchObject({ state: 'refused', code: 'context' });
    expect(link.acts).toEqual([]);
    lane.stop();
  });

  it('seals no answer to a request raised again since it was shown, and names the raise it answers', async () => {
    const { link, lane, sink, raise, allow } = await watched();
    raise(2, { input: { command: 'ls' }, appearance: 'raise-1' });
    const shown = await presentedAnswerOf({ input: { command: 'ls' }, appearance: 'raise-1' }, 'L1');
    link.onAct = (act) => act.settle({ state: 'failed', error: { code: 'digest-mismatch' } });
    expect(await allow(shown)).toEqual(CHANGED);
    expect(link.acts.map((act) => act.request.args)).toMatchObject([{ session: S, decision: 'allow', appearance: 'raise-1' }]);
    sink.event(at(3), say('settled', { request: 'rq-1', session: S, winner: 'terminal', outcome: 'allow', by: 'terminal' }) as never);
    raise(4, { input: { command: 'ls' }, appearance: 'raise-2' }); // in the same words
    expect(await allow(shown)).toEqual(CHANGED);
    expect(link.acts).toHaveLength(1);
    lane.stop();
  });
});

// RW10 G1: a card of a session no window here watches is drawn from the request's own view (`attention.request`), and its
// answer is held against what the machine last said of that request.
describe('an answer to a session no window watches', () => {
  const raised = { session: S, mac: 'm', request: 'rq-1', tool: 'Bash', input: { command: 'ls' }, appearance: 'raise-1', suggestions: [{ type: 'addRules', destination: 'localSettings', rules: [] }] };
  async function lab(asks: Partial<LaneARaised> = {}) {
    const link = new FakeLink();
    link.onAct = (act) => act.settle({ state: 'done', result: {} });
    const now = { ...raised, ...asks } as LaneARaised;
    const { request: event } = laneAEntryOf(S as never, now, '2026-12-30T10:00:00.000Z');
    const view = { event, asked: await askedOf(now, 'L1') };
    const said = { value: view as unknown };
    const request = vi.fn(() => (said.value === null ? null : Promise.resolve({ ok: true, value: said.value })));
    const told: LaneAState[] = [];
    const lane = createRemoteLaneA({ local: 'm-here' as never, log: () => {}, emit: (_machine, name, payload) => void (name === 'laneA.changed' && told.push((payload as { state: LaneAState }).state)), request: request as never });
    const ctx = { client: { id: 'w', onGone: () => () => {} } } as never;
    const answer = async (given: unknown, presented: unknown) => ((await lane.dispatch(link, 'laneA.answer', { appSessionId: S, request: 'rq-1', answer: given, presented }, ctx)) as { value: unknown }).value;
    return { link, lane, ctx, view, said, request, answer, raised: now, told, shown: await presentedOf(event, view.asked) };
  }
  const ALLOW = { kind: 'permission', decision: 'allow', scope: 'once' };
  const CHANGED = { outcome: 'refused', code: 'request-changed', message: 'Not answered: the request changed on mini. Review the current request.' };

  it('goes in one exchange, sealed for the launch and the raise its card showed, with no subscription', async () => {
    const { link, lane, answer, shown, request } = await lab();
    expect(await answer(ALLOW, shown)).toEqual({ outcome: 'delivered' });
    expect(await answer({ kind: 'permission', decision: 'allow', scope: 'local_settings' }, shown)).toEqual({ outcome: 'delivered' });
    expect(await answer({ kind: 'permission', decision: 'deny', message: 'no' }, shown)).toEqual({ outcome: 'delivered' });
    expect(link.acts.map(({ request: { action, context, args, requestDigest } }) => ({ action, context, args, requestDigest }))).toMatchObject([
      { action: 'sminos.decide', context: { lane: 'A', session: S, launch: 'L1' }, args: { session: S, decision: 'allow', appearance: 'raise-1' }, requestDigest: { request: 'rq-1', tool: 'Bash', input_sha256: shown.inputSha256 } },
      { args: { decision: 'allow', scope: { suggestion: 0, destination: 'localSettings', sha256: shown.suggestionSha256 } } },
      { args: { decision: 'deny', message: 'no' } },
    ]);
    expect(request).toHaveBeenCalledWith(link.machine, S, 'rq-1', 'kept');
    expect(link.subs).toEqual([]);
    lane.stop();
  });

  it('seals nothing for a request that is gone, asks something else, was raised again or by another launch, or has had its window', async () => {
    const { link, lane, answer, shown, said, view } = await lab();
    for (const other of [{ launch: 'L0' }, { appearance: 'raise-0' }, { inputSha256: 'b'.repeat(64) }]) expect(await answer(ALLOW, { ...shown, ...other })).toEqual(CHANGED);
    said.value = { ...view, asked: { ...view.asked, launch: null } };
    expect(await answer(ALLOW, { ...shown, launch: null }), 'nobody can say which launch asked').toEqual(CHANGED);
    said.value = { event: null };
    expect(await answer(ALLOW, shown)).toMatchObject({ outcome: 'not_pending' });
    said.value = null;
    expect(await answer(ALLOW, shown)).toMatchObject({ outcome: 'not_pending' });
    expect(link.acts).toEqual([]);
    lane.stop();
    const late = await lab({ deadline: new Date(Date.now() - 1000).toISOString() });
    expect(await late.answer(ALLOW, late.shown)).toMatchObject({ outcome: 'not_pending', terminalOnly: true });
    expect(late.link.acts).toEqual([]);
    late.lane.stop();
  });

  it('a question is dismissed where that machine carries it, and only the raise that was shown', async () => {
    const DISMISS = { kind: 'permission', decision: 'deny' };
    const question = { tool: 'AskUserQuestion', async: true, input: { questions: [{ question: 'Which?', header: 'H', options: [], multiSelect: false }] }, suggestions: undefined };
    const old = await lab(question as never);
    expect(await old.answer(DISMISS, old.shown)).toMatchObject({ outcome: 'refused', code: 'unsupported' });
    expect(old.link.acts).toEqual([]);
    old.lane.stop();
    const { link, lane, answer, shown } = await lab(question as never);
    link.peerCapabilities = () => ['rl2.terminal-tools'];
    expect(await answer(DISMISS, { ...shown, appearance: undefined })).toEqual(CHANGED);
    expect(await answer(DISMISS, shown)).toEqual({ outcome: 'delivered' });
    expect(link.acts.map(({ request: { action, args } }) => ({ action, args }))).toMatchObject([{ action: 'sminos.dismiss', args: { session: S, appearance: 'raise-1' } }]);
    lane.stop();
  });

  it('is said as taken where the session was opened meanwhile, of the raise it was for alone', async () => {
    const at = (seq: number) => ({ epoch: 'e', seq });
    for (const [appearance, accepted] of [['raise-1', ['rq-1']], ['raise-2', []]] as const) {
      const { link, lane, ctx, answer, shown, told, raised: asks } = await lab();
      let settle = () => {};
      link.onAct = (act) => void (settle = () => act.settle({ state: 'done', result: {} }));
      const answering = answer(ALLOW, shown);
      await vi.waitFor(() => expect(link.acts).toHaveLength(1));
      await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
      const [{ sink }] = link.open();
      sink.subbed('snapshot', at(1));
      sink.snapshot(at(1), snapshot);
      sink.event(at(2), { project: 'p', machine: 'mini', session: S, kind: 'raised', sub: null, n: null, body: { ...asks, appearance } });
      settle();
      expect(await answering).toEqual({ outcome: 'delivered' });
      const state = told.at(-1)!;
      expect([state.pending.map(({ request }) => request), state.accepted]).toEqual([['rq-1'], accepted]);
      lane.stop();
    }
  });

  it('can still be answered by its card when the watch opened ahead of the pending set', async () => {
    const { link, lane, ctx, answer, shown, request } = await lab();
    await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
    expect(await answer(ALLOW, shown)).toEqual({ outcome: 'delivered' });
    const [{ sink }] = link.open();
    sink.subbed('snapshot', { epoch: 'e', seq: 1 });
    sink.snapshot({ epoch: 'e', seq: 1 }, snapshot);
    expect(await answer(ALLOW, shown)).toEqual({ outcome: 'delivered' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(link.acts.at(-1)?.request).toMatchObject({ context: { launch: 'L1' }, args: { appearance: 'raise-1' } });
    lane.stop();
  });

  it('answers the card despite an older settlement under the same request id', async () => {
    const { link, lane, ctx, answer, shown, raised } = await lab();
    await lane.dispatch(link, 'laneA.watch', { appSessionId: S }, ctx);
    const [{ sink }] = link.open();
    const at = (seq: number) => ({ epoch: 'e', seq });
    sink.subbed('snapshot', at(1));
    sink.snapshot(at(1), snapshot);
    sink.event(at(2), { ...snapshot, kind: 'raised', body: { ...raised, appearance: 'earlier' } });
    sink.event(at(3), { ...snapshot, kind: 'settled', body: { request: 'rq-1', winner: 'terminal', outcome: 'deny', by: 'terminal' } });
    expect(await answer(ALLOW, shown)).toEqual({ outcome: 'delivered' });
    expect(link.acts.at(-1)?.request.args).toMatchObject({ appearance: 'raise-1' });
    lane.stop();
  });

  // a press belongs to the channel it was made on: what it reads first can outlast one
  it('makes no act once the link it was pressed on is lost, nor while there is none', async () => {
    const { link, lane, answer, shown, request } = await lab();
    let read!: (value: unknown) => void;
    request.mockImplementationOnce(() => new Promise((resolve) => (read = resolve)) as never);
    const pressed = answer(ALLOW, shown);
    await vi.waitFor(() => expect(request).toHaveBeenCalled());
    link.lose();
    expect(await pressed).toMatchObject({ outcome: 'refused', code: 'offline' });
    expect(await answer(ALLOW, shown), 'no link').toMatchObject({ outcome: 'refused', code: 'offline' });
    link.relink();
    read(await (request as unknown as () => Promise<unknown>)());
    expect(await answer(ALLOW, shown), 'pressed again').toEqual({ outcome: 'delivered' });
    expect(link.acts, 'the first one, read by then, made none').toHaveLength(1);
    lane.stop();
  });

  it('says what the machine makes of it: another’s answer first, this member’s right, a link that is gone', async () => {
    const { link, lane, answer, shown } = await lab();
    link.onAct = (act) => act.settle({ state: 'failed', error: { code: 'not-pending' } });
    expect(await answer(ALLOW, shown)).toMatchObject({ outcome: 'not_pending' });
    link.onAct = (act) => act.settle({ state: 'failed', error: { code: 'digest-mismatch' } });
    expect(await answer(ALLOW, shown)).toEqual(CHANGED);
    link.onAct = (act) => act.settle({ state: 'refused', reason: 'grade' });
    expect(await answer(ALLOW, shown)).toMatchObject({ outcome: 'refused', code: 'grade' });
    lane.stop();
  });
});
