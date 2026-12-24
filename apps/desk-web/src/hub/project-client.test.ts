// The project socket's client against the DX3 double: resume after the offset held, parts joined, reconnection with
// backoff and a fresh resume after every discontinuity, nothing assumed delivered that the hub did not acknowledge, and
// the session plane's subscriptions (DX8) kept whole across gaps and dropped sockets.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BROWSER_SET_LIMIT, newNonce, seal, importOrgKey, type HumanDraft, type LogEvent, type SessionBodies, type SessionMessage } from 'desk-hub/protocol';
import { DOUBLE_MEMBER, HubDouble } from '../../test/double/hub-double';
import { VECTOR_KEY, VECTOR_PROJECT as PROJECT } from '../../test/vectors';
import { ProjectClient, type ConnectionStatus, type RpcStateFrame } from './project-client';
import type { SubscriptionListener } from '../../../../src/renderer/src/lane-a/session-plane';
import { catalogs, catalogKey } from '../state/catalog';
import type { Catalog } from 'desk-hub/protocol';
import { latency } from '../latency/latency';

const until = async (check: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const say = (text: string) => ({ writer: 'mini/9b2e4c6d-1a3f-4e5b-8c7d-0f1e2d3c4b5a', kind: 'say', from: 'maws-45', to: '*', text });

let double: HubDouble;
let clients: ProjectClient[] = [];

beforeEach(async () => {
  double = await HubDouble.start({ orgKey: VECTOR_KEY });
});
afterEach(async () => {
  for (const c of clients) c.stop();
  clients = [];
  await double.close();
});

function client(options: { held?: () => number; frameLimit?: number; resubscribeDelay?: (attempt: number) => number; readTimeoutMs?: number; movedToMaws?: (machine: string) => boolean } = {}) {
  const got: Array<{ offset: number; event: LogEvent }> = [];
  const statuses: ConnectionStatus[] = [];
  const caughtUp: number[] = [];
  const refusals: string[] = [];
  const held = options.held ?? (() => got.at(-1)?.offset ?? 0);
  const c = new ProjectClient({
    base: double.url.replace(/^http/, 'ws'),
    project: PROJECT,
    delay: () => 20,
    frameLimit: options.frameLimit,
    resubscribeDelay: options.resubscribeDelay,
    readTimeoutMs: options.readTimeoutMs,
    movedToMaws: options.movedToMaws,
    handlers: {
      held,
      log: (entries) => got.push(...entries),
      caughtUp: (offset) => caughtUp.push(offset),
      status: (s) => statuses.push(s),
      refused: (r) => refusals.push(r.message ?? r.reason),
    },
  });
  clients.push(c);
  c.start();
  return { c, got, statuses, caughtUp, refusals };
}

describe('the log', () => {
  it('resumes after the offset it holds, then tails live', async () => {
    await double.append(PROJECT, say('one'));
    await double.append(PROJECT, say('two'));
    await double.append(PROJECT, say('three'));
    const { got, caughtUp } = client({ held: () => 1 });
    await until(() => caughtUp.length === 1);
    expect(double.resumes(PROJECT)).toEqual([1]);
    expect(got.map((e) => e.offset)).toEqual([2, 3]);
    await double.append(PROJECT, say('four'));
    await until(() => got.length === 3);
    expect(got.map((e) => e.event.text)).toEqual(['two', 'three', 'four']);
  });

  it('joins a frame the hub sent in parts', async () => {
    await double.close();
    double = await HubDouble.start({ orgKey: VECTOR_KEY, frameLimit: 300 });
    const long = 'x'.repeat(2000);
    await double.append(PROJECT, say(long));
    const { got } = client();
    await until(() => got.length === 1);
    expect(got[0].event.text).toBe(long);
  });

  it('reconnects after the hub drops it and resumes after the last offset it now holds', async () => {
    await double.append(PROJECT, say('one'));
    const { got, statuses, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    double.dropConnections();
    await until(() => statuses.at(-1) === 'connecting');
    await double.append(PROJECT, say('two')); // stored while no socket is open
    await until(() => caughtUp.length === 2);
    expect(double.resumes(PROJECT)).toEqual([0, 1]);
    expect(got.map((e) => e.event.text)).toEqual(['one', 'two']);
    expect(statuses.filter((s) => s === 'open')).toHaveLength(2);
  });

  it('pages a backlog: each `more` resumed from its offset, every event once and in order, caught up only at the end', async () => {
    double.pageBytes = 2000; // a few events a page
    for (let i = 1; i <= 40; i++) await double.append(PROJECT, say(`event ${i}`));
    // Stored between the second and third pages: a later page carries it, once.
    let pages = 0;
    double.beforePage = async () => {
      if (++pages === 3) await double.append(PROJECT, say('stored mid-backlog'));
    };
    const { got, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    expect(got.length).toBe(41); // caught up only once every page was in
    await double.append(PROJECT, say('live'));
    await until(() => got.length === 42);
    expect(got.map((e) => e.offset)).toEqual(Array.from({ length: 42 }, (_, i) => i + 1));
    expect(got[40].event.text).toBe('stored mid-backlog');
    expect(caughtUp).toEqual([41]);
    const resumes = double.resumes(PROJECT);
    expect(resumes.length).toBeGreaterThan(3);
    expect(resumes[0]).toBe(0);
    for (let i = 1; i < resumes.length; i++) expect(resumes[i]).toBeGreaterThan(resumes[i - 1]); // each from the page's last offset
  });
});

describe('what goes up', () => {
  const draft = (text: string): HumanDraft => ({ kind: 'human', from: 'human', member: DOUBLE_MEMBER.id, to: '*', text, created: new Date().toISOString() });

  it('sends a human again after a reconnect until the hub acknowledges it', async () => {
    const key = await importOrgKey(VECTOR_KEY);
    double.ackHumans = false;
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const event = await seal(key, 'log', PROJECT, draft('again'));
    let acked = false;
    void c.sendHuman(event).then(() => (acked = true));
    await until(() => double.up.some((u) => u.frame.t === 'human'));
    double.ackHumans = true;
    double.dropConnections();
    await until(() => acked);
    const sent = double.up.filter((u) => u.frame.t === 'human');
    expect(sent).toHaveLength(2);
    expect(double.head(PROJECT)).toBe(1); // the double stores a nonce once, as the hub must
  });

  it('ends a human send the hub refused, and never sends it again', async () => {
    const key = await importOrgKey(VECTOR_KEY);
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const event = await seal(key, 'log', PROJECT, { ...draft('as someone else'), member: '0'.repeat(32) });
    await expect(c.sendHuman(event)).rejects.toMatchObject({ refusal: { reason: 'writer-not-yours', nonce: event.mac.nonce } });
    double.dropConnections();
    await until(() => caughtUp.length === 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(double.up.filter((u) => u.frame.t === 'human')).toHaveLength(1);
  });

  const rpcTo = (nonce = newNonce()) => ({ rpc: 'interrupt' as const, project: PROJECT, machine: 'mini', member: DOUBLE_MEMBER.id, created: new Date().toISOString(), nonce, args: { session: 's' }, mac: 'x' });

  it('refuses an RPC the socket would not take though the welcome still stands (a connection already closing)', async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    // The connection is closing; its close callback, which ends the welcome, has not run yet.
    (c as unknown as { socket: { ws: WebSocket } }).socket.ws.close();
    expect(c.sendRpc(rpcTo())).toBe(false);
    await until(() => caughtUp.length === 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(double.up.filter((u) => u.frame.t === 'rpc')).toHaveLength(0);
  });

  it('ends a human or an RPC the hub would refuse unread, its frame joining past the bound, as the hub ends one too large, sending nothing', async () => {
    const key = await importOrgKey(VECTOR_KEY);
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const text = 'y'.repeat(BROWSER_SET_LIMIT);
    await expect(c.sendHuman(await seal(key, 'log', PROJECT, draft(text)))).rejects.toMatchObject({ refusal: { reason: 'too-large' } });
    expect(c.holdsHumans()).toBe(false);
    const states: RpcStateFrame[] = [];
    c.onRpcState((frame) => states.push(frame));
    const rpc = { ...rpcTo(), rpc: 'steer' as const, args: { session: 's', text } };
    expect(c.sendRpc(rpc)).toBe(true);
    expect(states).toMatchObject([{ nonce: rpc.nonce, state: 'failed', outcome: { state: 'failed', error: { code: 'bad-shape' } } }]);
    double.dropConnections(); // neither is kept to be sent again
    await until(() => caughtUp.length === 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(double.up.filter((u) => u.frame.t === 'human' || u.frame.t === 'rpc')).toHaveLength(0);
  });

  it('keeps an RPC through `forwarded` and `uncertain`, sending it again after each reconnect, until done or failed', async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const states: string[] = [];
    c.onRpcState((frame) => states.push(frame.state));
    const nonce = newNonce();
    const sent = () => double.up.filter((u) => u.frame.t === 'rpc').length;
    c.sendRpc({ rpc: 'interrupt', project: PROJECT, machine: 'mini', member: DOUBLE_MEMBER.id, created: new Date().toISOString(), nonce, args: { session: 's' }, mac: 'x' });
    await until(() => states.includes('forwarded'));
    double.dropConnections(); // forwarded is interim: it goes again
    await until(() => caughtUp.length === 2 && sent() === 2);
    double.answerRpc(PROJECT, nonce, 'uncertain');
    await until(() => states.includes('uncertain'));
    double.dropConnections(); // uncertain is not final either
    await until(() => caughtUp.length === 3 && sent() === 3);
    double.answerRpc(PROJECT, nonce, { state: 'done', result: { turnId: null, stopped: [], running: [] } });
    await until(() => states.includes('done'));
    double.dropConnections(); // done is final: never sent again
    await until(() => caughtUp.length === 4);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent()).toBe(3);
  });

  // The freeze's seam at the send boundary (P5 O13 M6b): a machine moved to MAWS refuses every DX6 request, and this
  // client sends it none — a new one, an uncertain one's Retry, or one kept to be sent again at the next welcome.
  it('sends nothing to a machine moved to MAWS: not a new RPC, not a retry, not one kept from before it moved', async () => {
    const moved = new Set<string>();
    const { c, caughtUp } = client({ movedToMaws: (machine) => moved.has(machine) });
    await until(() => caughtUp.length === 1);
    const sent = () => double.up.filter((u) => u.frame.t === 'rpc').length;
    const rpc = rpcTo();
    expect(c.sendRpc(rpc)).toBe(true);
    await until(() => sent() === 1);
    double.answerRpc(PROJECT, rpc.nonce, 'uncertain');
    moved.add('mini'); // the machine cuts over while the RPC's result is unknown
    expect(c.sendRpc(rpcTo())).toBe(false);
    expect(c.resendRpc(rpc)).toBe(false);
    double.dropConnections();
    await until(() => caughtUp.length === 2);
    await new Promise((r) => setTimeout(r, 50));
    expect(sent()).toBe(1);
    expect(c.sendRpc({ ...rpcTo(), machine: 'SK.local' })).toBe(true); // another machine's are sent as ever
    await until(() => sent() === 2);
  });

  it('cuts a large frame into parts on the way up', async () => {
    const key = await importOrgKey(VECTOR_KEY);
    const { c } = client({ frameLimit: 300 });
    const text = 'y'.repeat(3000);
    const ack = await c.sendHuman(await seal(key, 'log', PROJECT, draft(text)));
    expect(ack.offset).toBe(1);
    expect(double.up.find((u) => u.frame.t === 'human')?.frame).toMatchObject({ event: { text } });
  });
});

describe('the session plane', () => {
  const MACHINE = 'mini';
  const SESSION = '67646a1b-2f5e-4c1d-8a3b-9c0d1e2f3a4b';
  const snapshot = (sub: string): SessionMessage => ({
    project: PROJECT,
    machine: MACHINE,
    session: SESSION,
    kind: 'snapshot',
    sub,
    n: 0,
    body: { rows: [], more: false, subagents: [], presence: { record: null, bridge: true }, streaming: [] },
  });
  const diff = (sub: string, n: number): SessionMessage => ({ project: PROJECT, machine: MACHINE, session: SESSION, kind: 'diff', sub, n, body: { base: 'main', text: `#${n}` } });

  function recorder() {
    const log: string[] = [];
    const listener: SubscriptionListener = {
      message: (m) => log.push(m.kind === 'snapshot' ? 'snapshot' : `${m.kind}:${m.n}`),
      interrupted: () => log.push('interrupted'),
      end: (body) => log.push(`end:${body.reason}`),
    };
    return { log, listener };
  }

  it('uses only this session’s cache until its snapshot confirms it, then consumes catalog pushes without a read', async () => {
    const cached: Catalog = { fingerprint: 'cached', commands: [], models: { options: ['default'], aliases: {} }, measured: '2.1.307' };
    const key = catalogKey(PROJECT, SESSION);
    catalogs.accept(key, cached, 10);
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, recorder().listener);
    expect(catalogs.get(key)).toMatchObject({ stale: true, asOf: 10 });
    await until(() => double.subscriptions(PROJECT).length === 1);
    const { sub } = double.subscriptions(PROJECT)[0];
    double.sendSub(PROJECT, sub, 'snapshot', { rows: [], more: false, subagents: [], presence: { record: null, bridge: true }, streaming: [], catalog: cached });
    await until(() => !catalogs.get(key).stale);
    double.sendSub(PROJECT, sub, 'catalog', { ...cached, fingerprint: 'changed' });
    await until(() => catalogs.get(key).catalog?.fingerprint === 'changed');
    expect(catalogs.get(catalogKey(PROJECT, 'another-session')).catalog).toBeNull();
    expect(double.up.some(({ frame }) => frame.t === 'read')).toBe(false);
  });

  // The desk control surface's reads (its spec, §5): one frame each way on the sub, correlated by id.
  describe('read', () => {
    const answered = (sub: string) => double.up.filter((u) => u.frame.t === 'read' && u.frame.sub === sub).map((u) => u.frame as { id: string; what: string; args?: object });

    it('sends a read on its sub and resolves with the answer carrying its id, the rest of the sub flowing on', async () => {
      const { c, caughtUp, refusals } = client();
      await until(() => caughtUp.length === 1);
      const { log, listener } = recorder();
      const main = c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, listener);
      await until(() => double.subscriptions(PROJECT).length === 1);
      const { sub } = double.subscriptions(PROJECT)[0];
      double.sendSub(PROJECT, sub, 'snapshot', snapshot(sub).body as SessionBodies['snapshot']);
      await until(() => log.length === 1);
      const before = latency.report().paths['read.status']?.n ?? 0;
      const first = main.read('status');
      const second = main.read('usage', { breakdown: 'full' });
      await until(() => answered(sub).length === 2);
      const [a, b] = answered(sub);
      expect(a).toEqual({ t: 'read', sub, id: a.id, what: 'status' });
      expect(b).toEqual({ t: 'read', sub, id: b.id, what: 'usage', args: { breakdown: 'full' } });
      expect(a.id).not.toBe(b.id);
      // Answered out of order, each to its own read; a diff between is the listener's as ever.
      double.sendSub(PROJECT, sub, 'read', { id: b.id, what: 'usage', error: { code: 'unsupported', message: 'no read usage' } });
      double.sendSub(PROJECT, sub, 'diff', { base: 'main', text: '' });
      double.sendSub(PROJECT, sub, 'read', { id: a.id, what: 'status', result: { surfaces: ['cli'] } });
      await expect(first).resolves.toEqual({ surfaces: ['cli'] });
      await expect(second).rejects.toMatchObject({ name: 'ReadError', code: 'unsupported', message: 'no read usage' });
      expect(log).toEqual(['snapshot', 'diff:2']);
      expect(latency.report().paths['read.status']?.n).toBe(before + 1);
      expect(refusals).toEqual([]);
    });

    it('rejects a read nobody answers within its time, one the socket dropped, one on a closed sub, and one on an agent sub before sending', async () => {
      const { c, caughtUp } = client({ readTimeoutMs: 100 });
      await until(() => caughtUp.length === 1);
      const main = c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, recorder().listener);
      const agent = c.subscribe({ machine: MACHINE, session: SESSION, agentId: 'a1' }, recorder().listener);
      await until(() => double.subscriptions(PROJECT).length === 2);
      const { sub } = double.subscriptions(PROJECT).find((s) => s.agentId === null)!;
      await expect(main.read('status')).rejects.toMatchObject({ code: 'timeout' });
      // A late answer to a read that timed out is dropped quietly.
      double.sendSub(PROJECT, sub, 'read', { id: answered(sub)[0].id, what: 'status', result: {} });
      await expect(agent.read('status')).rejects.toMatchObject({ code: 'unsupported', message: "status is the main transcript's" });
      expect(double.up.filter((u) => u.frame.t === 'read')).toHaveLength(1);

      const lost = main.read('status');
      await until(() => answered(sub).length === 2);
      double.dropConnections();
      await expect(lost).rejects.toMatchObject({ code: 'interrupted' });

      await until(() => double.subscriptions(PROJECT).length === 2);
      const closing = main.read('status');
      main.close();
      await expect(closing).rejects.toMatchObject({ code: 'interrupted' });
      await expect(main.read('status')).rejects.toMatchObject({ code: 'interrupted' });
    });
  });

  it('subscribes again after a gap in n, under a fresh sub', async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const { log, listener } = recorder();
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, listener);
    await until(() => double.subscriptions(PROJECT).length === 1);
    const first = double.subscriptions(PROJECT)[0].sub;
    double.sendSession(PROJECT, snapshot(first));
    double.sendSession(PROJECT, diff(first, 2)); // n 1 never came
    await until(() => double.subscriptions(PROJECT).some((s) => s.sub !== first));
    const second = double.subscriptions(PROJECT).find((s) => s.sub !== first)!.sub;
    expect(double.subscriptions(PROJECT).map((s) => s.sub)).toEqual([second]); // the broken one was given up
    double.sendSession(PROJECT, diff(first, 3)); // a late message of the old sub is not delivered
    double.sendSession(PROJECT, snapshot(second));
    await until(() => log.length === 3);
    expect(log).toEqual(['snapshot', 'interrupted', 'snapshot']);
  });

  it('subscribes again after the socket drops', async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const { log, listener } = recorder();
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, listener);
    await until(() => double.subscriptions(PROJECT).length === 1);
    const first = double.subscriptions(PROJECT)[0].sub;
    double.sendSession(PROJECT, snapshot(first));
    await until(() => log.length === 1);
    double.dropConnections();
    await until(() => double.up.filter((u) => u.frame.t === 'subscribe').length === 2);
    const second = (double.up.filter((u) => u.frame.t === 'subscribe').at(-1)!.frame as { sub: string }).sub;
    double.sendSession(PROJECT, snapshot(second));
    await until(() => log.length === 3);
    expect(log).toEqual(['snapshot', 'interrupted', 'snapshot']);
  });

  it('ends a subscription the hub ended, and closes one the consumer closed', async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const { log, listener } = recorder();
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, listener);
    await until(() => double.subscriptions(PROJECT).length === 1);
    const sub = double.subscriptions(PROJECT)[0].sub;
    double.sendSession(PROJECT, snapshot(sub));
    double.sendSession(PROJECT, { project: PROJECT, machine: MACHINE, session: SESSION, kind: 'end', sub, n: 1, body: { reason: 'machine-offline' } });
    await until(() => log.length === 2);
    expect(log).toEqual(['snapshot', 'end:machine-offline']);

    const other = recorder();
    const handle = c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, other.listener);
    await until(() => double.up.filter((u) => u.frame.t === 'subscribe').length === 2);
    handle.close();
    await until(() => double.up.some((u) => u.frame.t === 'unsubscribe'));
    double.dropConnections();
    await until(() => caughtUp.length === 2);
    expect(double.up.filter((u) => u.frame.t === 'subscribe')).toHaveLength(2); // neither is subscribed again
    expect(other.log).toEqual([]);
  });

  it("ends a subscription the hub cannot take on (a socket's 33rd, a machine offline) at n 0, and never asks it again", async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const held = Array.from({ length: 32 }, (_, i) => c.subscribe({ machine: MACHINE, session: SESSION, agentId: `a${i}` }, recorder().listener));
    const over = recorder();
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: 'a32' }, over.listener);
    await until(() => over.log.length === 1);
    expect(over.log).toEqual(['end:error']);
    held[0].close();
    double.dropMachine(PROJECT, 'elsewhere');
    const offline = recorder();
    c.subscribe({ machine: 'elsewhere', session: SESSION, agentId: null }, offline.listener);
    await until(() => offline.log.length === 1);
    expect(offline.log).toEqual(['end:machine-offline']);
    await new Promise((r) => setTimeout(r, 100));
    expect(double.up.filter((u) => u.frame.t === 'subscribe')).toHaveLength(34);
  });

  it('subscribes again after a discontinuity at n 0 only after a backoff, so a bridge still starting cannot loop it', async () => {
    const delays: number[] = [];
    const { c, caughtUp } = client({ resubscribeDelay: (attempt) => (delays.push(attempt), 150) });
    await until(() => caughtUp.length === 1);
    const { log, listener } = recorder();
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, listener);
    await until(() => double.subscriptions(PROJECT).length === 1);
    const subscribes = () => double.up.filter((u) => u.frame.t === 'subscribe').length;
    const endFirst = (sub: string) => double.sendSession(PROJECT, { project: PROJECT, machine: MACHINE, session: SESSION, kind: 'end', sub, n: 0, body: { reason: 'discontinuity' } } as SessionMessage);
    endFirst(double.subscriptions(PROJECT)[0].sub);
    await new Promise((r) => setTimeout(r, 60));
    expect(subscribes()).toBe(1); // not at once
    await until(() => subscribes() === 2);
    endFirst((double.up.filter((u) => u.frame.t === 'subscribe').at(-1)!.frame as { sub: string }).sub);
    await until(() => subscribes() === 3);
    expect(delays).toEqual([0, 1]); // each consecutive one backs off further
    const third = (double.up.filter((u) => u.frame.t === 'subscribe').at(-1)!.frame as { sub: string }).sub;
    double.sendSession(PROJECT, snapshot(third));
    await until(() => log.includes('snapshot'));
    expect(log).toEqual(['interrupted', 'interrupted', 'snapshot']);
  });

  it('recovers from the hub ending a subscription for a discontinuity, under a fresh sub', async () => {
    const { c, caughtUp } = client();
    await until(() => caughtUp.length === 1);
    const { log, listener } = recorder();
    c.subscribe({ machine: MACHINE, session: SESSION, agentId: null }, listener);
    await until(() => double.subscriptions(PROJECT).length === 1);
    const first = double.subscriptions(PROJECT)[0].sub;
    double.sendSession(PROJECT, snapshot(first));
    double.sendSession(PROJECT, { project: PROJECT, machine: MACHINE, session: SESSION, kind: 'end', sub: first, n: 1, body: { reason: 'discontinuity' } });
    await until(() => double.up.filter((u) => u.frame.t === 'subscribe').length === 2);
    const second = (double.up.filter((u) => u.frame.t === 'subscribe').at(-1)!.frame as { sub: string }).sub;
    expect(second).not.toBe(first);
    double.sendSession(PROJECT, snapshot(second));
    await until(() => log.length === 3);
    expect(log).toEqual(['snapshot', 'interrupted', 'snapshot']);
  });
});

describe('visibility', () => {
  it('repeats `visible` every 30 s while the project shows, since the hub counts it only 90 s after the last, and stops when hidden', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const { c, caughtUp } = client();
      await until(() => caughtUp.length === 1);
      const frames = () => double.up.filter((u) => u.frame.t === 'visibility').map((u) => (u.frame as { visible: boolean }).visible);
      c.setVisible(true);
      await until(() => frames().length === 1);
      vi.advanceTimersByTime(29_000);
      await new Promise((r) => setTimeout(r, 50));
      expect(frames()).toEqual([true]);
      vi.advanceTimersByTime(1_000);
      await until(() => frames().length === 2);
      vi.advanceTimersByTime(30_000);
      await until(() => frames().length === 3);
      c.setVisible(false);
      await until(() => frames().length === 4);
      vi.advanceTimersByTime(120_000);
      await new Promise((r) => setTimeout(r, 50));
      expect(frames()).toEqual([true, true, true, false]);
    } finally {
      vi.useRealTimers();
    }
  });
});
