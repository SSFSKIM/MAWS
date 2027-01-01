// Main's remote lane B adapter over a fake link (P5 O7 M2, "Acts", "Outcomes as results", "Reads", "Subscriptions follow
// the tabs"; Interfaces §J): the router's names it takes, the two act shapes, the resume behind an act on a session with
// no status, sends one at a time under the pending bound, the substitutes for two reads the pane makes, and the tabs.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { SessionEvent } from '@shared/graph/events';
import { requestDigestOf } from '@shared/host/request-digest';
import type { CommandName, CommandResult, EventName, Shown } from '@shared/ipc/schema';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { REMOTE_UPLOAD_REFUSED_WORDS } from '@shared/ipc/schema/remote';
import { addressOf } from '@shared/machine/address';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { validateEventPayload } from '@shared/ipc/validate';
import { BUILTIN_MODELS } from '@shared/sessions/models';
import { digest, record, status } from '../../../test/support/builders';
import { deliver, FakeLink, MINI, type FakeAct } from '../../../test/lane-b/fake-link';
import type { MainContext } from '../ipc/router';
import { dispatchOverLink } from '../machines/remote/dispatch';
import type { CallResult } from '../machines/remote/link';
import { AGENT_TOO_LARGE, createRemoteLaneB, routeLaneB, type RemoteLaneB } from './remote';
import { PICTURES_TOO_LARGE } from './remote-side'; // RW10 G10
import { tempDir } from '../../../test/support/index-fixture';
import { createKeptSessions } from '../sessions/kept';
import { startNotifier } from '../attention/notifier';
import { fakeSpineView } from '../../../test/support/fake-spine-view';
import { SETTINGS_DEFAULTS_V21 } from '@shared/settings/defaults';
import { READ_REFUSED } from '@shared/org/reader'; // board #525

const WAKES = 'rl2.pressed-wakes'; // RW10 G2

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const LOCAL = 'LocalMachineRef0000000' as MachineRef;
const OTHER = 'OtherMachineRef0000000' as MachineRef;
const APP = 'app-1';
const statusOf = (app: string, launch: string, cwd = `/work/${app}`) => ({ ...status(app), launchId: launch, engineSessionId: `eng-${app}`, cwd });
const tabsOf = (...apps: string[]) => {
  const tabs = apps.map((app) => ({ id: `session:${addressOf(MINI, app as AppSessionId)}`, kind: 'session', appSessionId: addressOf(MINI, app as AppSessionId), pinned: false }));
  return { version: 3, current: NO_PROJECT, sets: { [NO_PROJECT]: { panes: [{ tabs, activeTabId: tabs[0]?.id ?? '' }], focusedPane: 0, splitRatio: 0.5 } }, closedTabs: [] };
};
const permission: SessionEvent = { id: `${APP}:L1:3:0`, sessionId: `eng-${APP}`, at: '2026-10-31T00:00:00.000Z', seq: 3, agentId: null, parentToolUseId: null, kind: 'permission.requested', requestId: 'req-1', toolUseId: 'tu-1', toolName: 'Bash', displayName: null, input: { command: 'ls' }, description: null, decisionReasonType: null, suggestions: [], blockedPath: null } as unknown as SessionEvent;

function lab(options: { kept?: true; pictures?: string; tabs?: string[]; timing?: Parameters<typeof createRemoteLaneB>[0]['timing']; others?: string[]; record?: (input: Record<string, unknown>) => CallResult; owns?: boolean | null; standing?: (machine: MachineRef, session: string) => Promise<'live' | 'stopped' | 'ended' | 'unknown'> } = {}) {
  const link = new FakeLink();
  let links: Map<MachineRef, FakeLink> = new Map([[MINI, link]]);
  const remoteListeners = new Set<(machines: readonly MachineRef[]) => void>();
  const layoutListeners = new Set<(key: string) => void>();
  let tabs: unknown = tabsOf(...(options.tabs ?? [APP]));
  const emitted: Array<{ machine: MachineRef; name: EventName; payload: Record<string, unknown> }> = [];
  const logs: string[] = [];
  link.answers.set('session.get', options.record ?? ((input) => ({ ok: true, output: record(String(input.appSessionId)) })));
  const adapter: RemoteLaneB = createRemoteLaneB({
    local: LOCAL,
    layout: { get: (key) => (key === 'main.tabs' ? tabs : null), onChange: (listener) => (layoutListeners.add(listener), () => void layoutListeners.delete(listener)) },
    remote: (machine) => links.get(machine) ?? null,
    onRemote: (listener) => (remoteListeners.add(listener), () => void remoteListeners.delete(listener)),
    emit: (machine, name, payload) => {
      const checked = validateEventPayload(name, payload);
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ machine, name, payload: payload as Record<string, unknown> });
    },
    othersOf: (machine, session) => machine === MINI && options.others?.includes(session) === true, // board #525
    ...(options.owns !== undefined && { owns: () => options.owns! }), // the UX wave (U6f): whether the person owns the machine
    ...(options.pictures !== undefined && { pictures: options.pictures }), // RW10 G10
    ...(options.kept && { kept: createKeptSessions({ remote: (m) => links.get(m) ?? null }) }), // RW5
    ...(options.standing !== undefined && { standing: options.standing }), // Peers: a thread's standing, read for the resume
    stated: { streamed: () => {}, fed: () => {}, atLast: (_machine: unknown, _session: unknown, given: (row: string | null) => boolean) => (given('last') ? { name: 'last', mark: 'm' } : null) } as never, // RW10 G2: the conversation stands at row `last`
    timing: { sendPendingMs: 60_000, ...options.timing },
    log: (line) => void logs.push(line),
  });
  const base: string[] = [];
  const route = routeLaneB(async (_m, name) => (base.push(name), { ok: true, value: 'base' }) as unknown as CommandResult<CommandName>, (m) => links.get(m) ?? null, adapter);
  const ctx: MainContext = { client: endableClientRef('page-1'), target: MINI };
  const said = (input: unknown): Shown | null => {
    const app = (input as { appSessionId?: string } | null)?.appSessionId;
    if (app === undefined) return null;
    const status = emitted.filter((e) => e.name === 'session.status' && e.payload.appSessionId === app).at(-1)?.payload.status as { process: string; launchId: string } | undefined;
    return { launch: status !== undefined && status.process !== 'exited' ? status.launchId : null, conversation: adapter.records().find((r) => r.appSessionId === app)?.engineSessionId ?? null };
  };
  return {
    link,
    adapter,
    emitted,
    logs,
    base,
    route,
    /** As the window sends it: with what it showed of the session (RW10 G2), by default what main said last. */
    cmd: (name: string, input: unknown, machine: MachineRef = MINI, on: Shown | null = name === 'session.send' || name === 'session.steer' ? null : said(input)) => route(machine, name as CommandName, input, { ...ctx, ...(on !== null && { shown: on }) }),
    // M4c fix wave 2: a command made from a tab (the envelope's session: a spawn's New chat tab)
    cmdFrom: (name: string, input: unknown, from: string, client: MainContext['client'] = ctx.client) => route(MINI, name as CommandName, input, { ...ctx, client, session: from as AppSessionId }),
    setTabs(...apps: string[]) {
      tabs = tabsOf(...apps);
      for (const listener of layoutListeners) listener('main.tabs');
    },
    setLinks(next: Map<MachineRef, FakeLink>) {
      links = next;
      for (const listener of remoteListeners) listener([...next.keys()]);
    },
    of: (name: EventName) => emitted.filter((e) => e.name === name).map((e) => e.payload),
  };
}

/** The session's stream live on `launch`: its record read, its subscription's snapshot delivered. */
async function live(l: ReturnType<typeof lab>, app = APP, launch = 'L1') {
  await vi.advanceTimersByTimeAsync(0);
  const sub = l.link.open().find((s) => s.request.session?.id === app)!;
  sub.sink.subbed('snapshot', { epoch: launch, seq: 0 });
  sub.sink.snapshot({ epoch: launch, seq: 0 }, { status: statusOf(app, launch) });
  return sub;
}

const settleWith = (outcome: Parameters<FakeAct['settle']>[0]) => (act: FakeAct) => act.settle(outcome);

describe('routeLaneB', () => {
  it('drops a send’s Peers resume rule for a machine no RL2 link reaches, whose host decides no resume and may not know the field', async () => {
    const asked: unknown[] = [];
    const l = lab();
    const route = routeLaneB(async (_m, _name, input) => (asked.push(input), { ok: true, value: 'base' }) as unknown as CommandResult<CommandName>, (m) => (m === MINI ? l.link : null), l.adapter);
    const ctx: MainContext = { client: endableClientRef('page-1'), target: OTHER };
    await route(OTHER, 'session.send', { appSessionId: APP, content: 'hi', resume: 'standing' }, ctx);
    await route(OTHER, 'session.steer', { appSessionId: APP, content: 'hi', resume: 'never' }, ctx);
    expect(asked).toEqual([{ appSessionId: APP, content: 'hi' }, { appSessionId: APP, content: 'hi' }]);
  });

  // RW1's delayed controls: a Stop bound to what its window showed is checked by the adapter alone, never sent unbound
  it('refuses a bound Stop for a machine no RL2 link reaches, with nothing sent', async () => {
    const l = lab();
    const bound = { appSessionId: APP, cancelEngineQueued: false, presented: { launchId: 'L1', turnId: null } };
    expect(await l.cmd('session.interrupt', bound, OTHER)).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not stopped: its machine isn’t connected', issues: { refusal: 'unreachable' } } });
    expect(l.base).toEqual([]);
  });

  it('hands a Stop and an answer to a profile linked by its socket, their bindings with them', async () => {
    const asked: unknown[] = [];
    const l = lab();
    const route = routeLaneB(async (_m, _name, input) => (asked.push(input), { ok: true, value: 'base' }) as unknown as CommandResult<CommandName>, () => null, l.adapter, (m) => m === OTHER);
    const ctx: MainContext = { client: endableClientRef('page-1'), target: OTHER };
    const bound = [{ appSessionId: APP, cancelEngineQueued: false, presented: { launchId: 'L1', turnId: null } }, { appSessionId: APP, requestId: 'req-1', answer: { kind: 'permission', decision: 'deny' }, presentedEventId: `${APP}:L1:4:0` }];
    await route(OTHER, 'session.interrupt', bound[0], ctx);
    await route(OTHER, 'session.answer', bound[1], ctx);
    expect(asked).toEqual(bound);
  });
});

describe('acts', () => {
  it('seals an answer with the request digest drawn from the pending request it reads; a request no longer pending answers `not_pending` with no act', async () => {
    const l = lab();
    await live(l);
    l.link.peers.push('rl2.request-bound-answer');
    l.link.answers.set('session.pendingRequest', (input) => ({ ok: true, output: { event: input.requestId === 'req-1' ? permission : null } }));
    l.link.onAct = settleWith({ state: 'done', result: { outcome: 'delivered' } });
    const answer = { kind: 'permission', decision: 'allow', scope: 'once' };
    expect(await l.cmd('session.answer', { appSessionId: APP, presentedEventId: permission.id, requestId: 'req-1', answer })).toEqual({ ok: true, value: { outcome: 'delivered' } });
    expect(l.link.acts[0].request).toMatchObject({ action: 'session.answer', requestDigest: requestDigestOf(APP, permission), args: { appSessionId: APP, requestId: 'req-1', answer } });
    expect(await l.cmd('session.answer', { appSessionId: APP, presentedEventId: permission.id, requestId: 'req-gone', answer })).toEqual({ ok: true, value: { outcome: 'not_pending' } });
    expect(l.link.acts).toHaveLength(1);
  });

  // The owner's rule: nothing pressed goes by itself once its machine was away for 5 s. The link's table keeps it for every
  // act that isn't said to be `late`, so what a person presses never says it
  it('says of a draft and a cancel alone that they may go late, and of what it waited for, when that was pressed', async () => {
    const l = lab();
    await live(l);
    l.link.peers.push('rl2.project-acts', 'rl2.session-acts');
    l.link.onAct = (act) => act.settle({ state: 'refused', reason: 'offline' });
    const late = async (name: string, input: unknown) => [name, (await l.cmd(name, input), l.link.acts.at(-1)!.request.action), l.link.acts.at(-1)!.request.late ?? false];
    for (const [name, input, is] of [
      ['session.setModel', { appSessionId: APP, model: 'opus' }, false],
      ['session.queue.edit', { appSessionId: APP, queueId: 'q1', content: 'go' }, false],
      ['session.queue.setPaused', { appSessionId: APP, paused: false }, false],
      ['scm.commit', { appSessionId: APP, message: 'm', noVerify: false }, false],
      ['scm.push', { appSessionId: APP, token: '11111111-1111-4111-8111-111111111111' }, false],
      ['scm.remote.cancel', { appSessionId: APP, token: '11111111-1111-4111-8111-111111111111' }, true],
      ['session.drafts.set', { appSessionId: APP, draft: null, replaces: null }, true],
    ] as const) expect(await late(name, input)).toEqual([name, name, is]);
    expect(await l.cmd('session.setModel', { appSessionId: APP, model: 'opus' })).toMatchObject({ ok: false, error: { message: 'Not changed: mini doesn’t answer' } });
  });

  it('refuses a later step of a press whose machine was away meanwhile, and tells the link when that press was', async () => {
    const l = lab();
    await live(l);
    l.link.peers.push('rl2.send-now', 'rl2.executor.machine');
    l.link.onAct = settleWith({ state: 'done', result: { outcome: 'delivering' } });
    let stood = true;
    (l.link as { stoodSince?: unknown }).stoodSince = () => stood;
    const pressedAt = Date.now() - 10_000;
    const step = () => l.route(MINI, 'session.steer.sendNow', { appSessionId: APP, messageUuid: 'm2' }, { client: endableClientRef('page-1'), target: MINI, shown: { launch: 'L1', conversation: `eng-${APP}` }, pressedAt });
    expect(await step()).toMatchObject({ ok: true });
    expect(l.link.acts.at(-1)!.request).toMatchObject({ action: 'session.steer.sendNow', pressedAt });
    stood = false;
    expect(await step()).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not sent now: mini was away meanwhile', issues: { refusal: 'offline' } } });
    expect(l.link.acts).toHaveLength(1);
  });

  it('goes on with nothing after a start whose machine was away for too long meanwhile, and counts a change from its press', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.ended('unavailable');
    l.link.peers.push(WAKES);
    const start = l.cmd('session.acquire', { appSessionId: APP, reason: 'chip' }, MINI, { launch: null, conversation: `eng-${APP}` });
    await vi.advanceTimersByTimeAsync(20_000);
    (l.link as { stoodSince?: unknown }).stoodSince = () => false;
    l.link.acts.at(-1)!.settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
    expect(await start).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'mini was away meanwhile. Try again', issues: { refusal: 'offline' } } });

    const pressedAt = Date.now();
    l.link.onAct = (act) => void (act.request.action === 'session.acquire' ? setTimeout(() => act.settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } }), 20_000) : act.settle({ state: 'refused', reason: 'offline' }));
    const changing = l.cmd('session.setModel', { appSessionId: APP, model: 'opus' }, MINI, { launch: null, conversation: `eng-${APP}` });
    await vi.advanceTimersByTimeAsync(20_000);
    await live(l, APP, 'L2');
    expect(await changing).toMatchObject({ ok: false });
    expect(l.link.acts.at(-1)!.request).toMatchObject({ action: 'session.setModel', pressedAt });
  });

  // board 951 (perf-under-load M14's confirming review): the keystroke's speculative acquisition goes only to a machine
  // whose handshake lists `rl2.speculative-acquire`; an older endpoint would refuse the field as malformed, so it is
  // refused here, unsent, and Send's own acquisition goes as before
  it('sends a speculative `session.acquire` only to a machine that lists `rl2.speculative-acquire`; to any other nothing goes', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.ended('unavailable');
    l.link.onAct = settleWith({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
    const speculative = { appSessionId: APP, reason: 'send', options: { requireEmptyMessage: true, speculative: true } };
    expect(await l.cmd('session.acquire', speculative)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.link.acts).toEqual([]);
    l.link.relink(['rl2.executor.machine', 'rl2.speculative-acquire', WAKES]);
    expect(await l.cmd('session.acquire', speculative, MINI, { launch: null, conversation: `eng-${APP}` })).toMatchObject({ ok: true, value: { status: 'ready' } });
    expect(l.link.acts.at(-1)!.request).toMatchObject({ action: 'session.acquire', args: { ...speculative, pressed: { conversation: `eng-${APP}` } }, requires: WAKES });
  });

  it('resumes a session with no status before its act: `session.acquire`, then the act sealed with the resumed launch’s first status', async () => {
    const l = lab();
    await vi.advanceTimersByTimeAsync(0);
    const sub = l.link.open()[0];
    sub.sink.ended('unavailable'); // released: placed by its record, not live
    l.link.onAct = (act) => {
      if (act.request.action === 'session.acquire') return act.settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
      act.settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    };
    const sending = l.cmd('session.send', { appSessionId: APP, content: 'wake up' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.acquire']);
    const resumed = l.link.open()[0];
    resumed.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    resumed.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf(APP, 'L2') });
    expect(await sending).toEqual({ ok: true, value: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    expect(l.link.acts.map((a) => a.request)).toEqual([
      { action: 'session.acquire', args: { appSessionId: APP, reason: 'send' }, executor: 'machine', sendBy: expect.any(Number) },
      { action: 'session.send', session: APP, context: { lane: 'B', launchId: 'L2', engineSessionId: `eng-${APP}` }, args: { appSessionId: APP, content: 'wake up' }, executor: 'engine-host', sendBy: expect.any(Number), pressedAt: expect.any(Number) },
    ]);
  });

  it('resumes a session whose launch exited with its row kept (a crash, a stop, a release) instead of sealing the act to it, and waits for the new launch’s `ready`', async () => {
    const l = lab();
    const sub = await live(l);
    const exited = { ...statusOf(APP, 'L1'), process: 'exited', exit: { code: 0, signal: null, reason: 'stop', at: '2026-10-31T00:00:00.000Z', release: null } };
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: exited });
    l.link.onAct = (act) => {
      if (act.request.action === 'session.acquire') return act.settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
      act.settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    };
    const sending = l.cmd('session.send', { appSessionId: APP, content: 'after the exit' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.acquire']);
    // The relaunch is starting: still not sealed.
    sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: { ...statusOf(APP, 'L2'), process: 'starting' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.acquire']);
    sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf(APP, 'L2') });
    expect(await sending).toEqual({ ok: true, value: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    expect(l.link.acts[1].request).toMatchObject({ action: 'session.send', context: { lane: 'B', launchId: 'L2', engineSessionId: `eng-${APP}` } });
  });

  it('waits for a launch already `starting` to be `ready`, with no resume of its own', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), process: 'initializing' } });
    l.link.onAct = settleWith({ state: 'done', result: { stillQueued: [], cancelled: [] } });
    const interrupting = l.cmd('session.interrupt', { appSessionId: APP, cancelEngineQueued: false });
    await vi.advanceTimersByTimeAsync(1000);
    expect(l.link.acts).toEqual([]);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: statusOf(APP, 'L1') });
    expect(await interrupting).toEqual({ ok: true, value: { stillQueued: [], cancelled: [] } });
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.interrupt']);
  });

  it('answers a resume the machine refused, or one whose status never comes within the bound, with nothing sent', async () => {
    const l = lab({ timing: { sendPendingMs: 5000 } });
    await vi.advanceTimersByTimeAsync(0);
    l.link.open()[0].sink.ended('unavailable');
    l.link.onAct = settleWith({ state: 'done', result: { status: 'archived', appSessionId: APP } });
    expect(await l.cmd('session.send', { appSessionId: APP, content: 'hi' })).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'archived' } } });
    l.link.onAct = settleWith({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: false, joined: true } });
    const sending = l.cmd('session.send', { appSessionId: APP, content: 'hi' });
    await vi.advanceTimersByTimeAsync(5000);
    expect(await sending).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not sent: mini didn’t resume the session in time' } });
    expect(l.link.acts.filter((a) => a.request.action === 'session.send')).toEqual([]);
  });

  // Peers (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §8, §9): a session sminos owns is never started here
  // as a second owner. The rule rides the act (`resume`) and is judged where the resume is decided, after the act's turn
  // in the queue, never from what the window saw when it sent; it never crosses to the machine.
  describe('a send’s resume rule', () => {
    const acquires = (l: ReturnType<typeof lab>) => l.link.acts.filter((a) => a.request.action === 'session.acquire');
    const ready = (act: FakeAct) => (act.request.action === 'session.acquire' ? act.settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } }) : act.settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } }));

    it('`never`: a send or a steer to a session with no launch is refused not running, and nothing is acquired', async () => {
      const standing = vi.fn(async () => 'stopped' as const);
      const l = lab({ standing });
      await vi.advanceTimersByTimeAsync(0);
      l.link.open()[0].sink.ended('unavailable'); // released
      l.link.onAct = ready;
      for (const [name, input] of [['session.send', { content: 'hi' }], ['session.steer', { content: 'hi', priority: 'next' }]] as const) {
        expect(await l.cmd(name, { appSessionId: APP, ...input, resume: 'never' })).toEqual({ ok: false, error: { code: 'internal', message: 'The session is not running', issues: { refusal: 'not-running' } } });
      }
      expect(l.link.acts).toEqual([]);
      expect(standing).not.toHaveBeenCalled();
    });

    it('`never`: a send queued behind another while the launch was live is refused at its turn once the launch ended', async () => {
      const l = lab();
      const sub = await live(l);
      const held: FakeAct[] = [];
      l.link.onAct = (act) => void held.push(act);
      const first = l.cmd('session.send', { appSessionId: APP, content: 'one', resume: 'never' });
      const second = l.cmd('session.steer', { appSessionId: APP, content: 'two', resume: 'never' });
      await vi.advanceTimersByTimeAsync(0);
      expect(held.map((a) => a.request.action)).toEqual(['session.send']);
      expect(held[0].request.args).toEqual({ appSessionId: APP, content: 'one' }); // the rule is main's: never carried
      sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), process: 'exited', exit: { code: 0, signal: null, reason: 'stop', at: '2026-10-31T00:00:00.000Z', release: null } } });
      held[0].settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
      expect(await first).toMatchObject({ ok: true });
      expect(await second).toMatchObject({ ok: false, error: { issues: { refusal: 'not-running' } } });
      expect(acquires(l)).toEqual([]);
    });

    it('`never`: a launch already on its way is waited for, with no resume of its own', async () => {
      const l = lab();
      const sub = await live(l);
      sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), process: 'initializing' } });
      l.link.onAct = ready;
      const sending = l.cmd('session.send', { appSessionId: APP, content: 'hi', resume: 'never' });
      await vi.advanceTimersByTimeAsync(0);
      sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: statusOf(APP, 'L1') });
      expect(await sending).toMatchObject({ ok: true });
      expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.send']);
    });

    it('`standing`: an ended or unread thread is refused in its words and not acquired; a stopped one is resumed, its standing read at the resume', async () => {
      let said: 'live' | 'stopped' | 'ended' | 'unknown' = 'ended';
      const standing = vi.fn(async () => said);
      const l = lab({ standing });
      await vi.advanceTimersByTimeAsync(0);
      l.link.open()[0].sink.ended('unavailable');
      l.link.onAct = ready;
      expect(await l.cmd('session.steer', { appSessionId: APP, content: 'hi', resume: 'standing' })).toEqual({ ok: false, error: { code: 'internal', message: 'Ended', issues: { standing: 'ended' } } });
      said = 'unknown';
      expect(await l.cmd('session.send', { appSessionId: APP, content: 'hi', resume: 'standing' })).toEqual({ ok: false, error: { code: 'internal', message: 'Could not check it with sminos', issues: { standing: 'unknown' } } });
      expect(l.link.acts).toEqual([]);
      expect(standing).toHaveBeenCalledWith(MINI, APP);
      said = 'stopped';
      const sending = l.cmd('session.send', { appSessionId: APP, content: 'hi', resume: 'standing' });
      await vi.advanceTimersByTimeAsync(0);
      expect(acquires(l)).toHaveLength(1);
      const resumed = l.link.open()[0];
      resumed.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
      resumed.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf(APP, 'L2') });
      expect(await sending).toMatchObject({ ok: true });
      expect(l.link.acts[1].request.args).toEqual({ appSessionId: APP, content: 'hi' });
    });

    it('`standing`: a read past its share of the send’s bound is taken as unread and refused, leaving the resume its time, and the next send begins', async () => {
      const standing = vi.fn(() => new Promise<'stopped'>(() => {})); // a read queued behind another listing on a loaded Mac
      const l = lab({ standing, timing: { sendPendingMs: 60_000, resumeReserveMs: 25_000 } });
      await vi.advanceTimersByTimeAsync(0);
      l.link.open()[0].sink.ended('unavailable');
      l.link.onAct = ready;
      let first: CommandResult<CommandName> | undefined;
      void l.cmd('session.send', { appSessionId: APP, content: 'one', resume: 'standing' }).then((r) => (first = r));
      const second = l.cmd('session.send', { appSessionId: APP, content: 'two', resume: 'never' });
      await vi.advanceTimersByTimeAsync(34_999);
      expect(first).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(first).toEqual({ ok: false, error: { code: 'internal', message: 'Could not check it with sminos', issues: { standing: 'unknown' } } });
      expect(await second).toMatchObject({ ok: false, error: { issues: { refusal: 'not-running' } } }); // its turn came at once
      expect(acquires(l)).toEqual([]);
    });
  });

  it('refuses an act on a session no tab holds: open the session to drive it', async () => {
    const l = lab({ tabs: [] });
    expect(await l.cmd('session.interrupt', { appSessionId: APP, cancelEngineQueued: false })).toEqual({ ok: false, error: { code: 'internal', message: 'session.interrupt: open the session to drive it', issues: { refusal: 'not-open' } } });
    expect(l.link.acts).toEqual([]);
  });
});

// RW1's delayed controls (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md, "Delayed controls"): a Stop is
// bound to the launch and turn the window showed when it was pressed (`presented`), and is checked here before anything
// is acquired or sent. A Stop never wakes a process to stop it.
describe('a Stop bound to what the window showed', () => {
  const turnOf = (launch: string, seq: number) => ({ id: `${APP}:${launch}:${seq}:0`, origin: 'human' as const, startedAt: '2026-10-31T00:00:00.000Z', acceptedAt: '2026-10-31T00:00:00.000Z', userMessageUuids: [] });
  const running = (launch: string, seq: number) => ({ ...statusOf(APP, launch), engineState: 'running', turn: turnOf(launch, seq) });
  const stop = (launch: string, seq: number | null) => ({ appSessionId: APP, cancelEngineQueued: false, holdEngineQueued: true, presented: { launchId: launch, turnId: seq === null ? null : `${APP}:${launch}:${seq}:0` } });
  const STOPPED = { state: 'done' as const, result: { stillQueued: [], cancelled: [] } };
  const BOUND = 'rl2.turn-bound-stop'; // the turn-bound Stop's endpoint capability
  /** A lab whose machine's endpoint lists the turn-bound Stop (`peers`: what its current channel's `h2` listed). */
  const boundLab = (peers = ['rl2.executor.machine', BOUND]) => {
    const l = lab();
    l.link.peers = peers;
    return l;
  };

  it('never resumes a session to stop it: the launch it was pressed on has exited, so nothing is acquired or sent', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), process: 'exited' } });
    l.link.onAct = settleWith({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toMatchObject({ ok: false, error: { issues: { refusal: 'stale-stop' } } });
    // an unbound interrupt (a caller that showed nothing) starts nothing either
    expect(await l.cmd('session.interrupt', { appSessionId: APP, cancelEngineQueued: false })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-live' } } });
    sub.sink.ended('unavailable'); // released
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toMatchObject({ ok: false, error: { issues: { refusal: 'stale-stop' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('refuses a Stop pressed on a launch a successor has replaced, with nothing sent to the successor', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: running('L2', 3) });
    l.link.onAct = settleWith(STOPPED);
    const refused = await l.cmd('session.interrupt', stop('L1', 5));
    expect(refused).toEqual({ ok: false, error: { code: 'internal', message: 'Not stopped: the turn you stopped had already ended on mini', issues: { refusal: 'stale-stop' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('refuses a Stop whose turn this device has seen end or give way to another in the same launch', async () => {
    const l = lab();
    const sub = await live(l);
    l.link.onAct = settleWith(STOPPED);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 9) }); // another client ended turn 5 and started this one
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toMatchObject({ ok: false, error: { issues: { refusal: 'stale-stop' } } });
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: statusOf(APP, 'L1') }); // and that one ended too
    expect(await l.cmd('session.interrupt', stop('L1', 9))).toMatchObject({ ok: false, error: { issues: { refusal: 'stale-stop' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('words one the machine refused after the pending bound as one refused before it', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    const stopping = l.cmd('session.interrupt', stop('L1', 5));
    await vi.advanceTimersByTimeAsync(60_000);
    const answered = await stopping;
    expect(answered).toMatchObject({ ok: false, error: { code: 'timeout', message: 'Checking whether mini got your Stop…' } });
    const end = l.adapter.outcome((answered as unknown as { error: { issues: { pending: string } } }).error.issues.pending);
    l.link.acts[0].settle({ state: 'refused', reason: 'context' });
    expect(await end).toMatchObject({ ok: false, error: { message: 'Not stopped: mini couldn’t confirm the turn you stopped was still running', issues: { refusal: 'stale-stop' } } });
  });

  it('sends a Stop on the live turn it was pressed on with its binding, required of the endpoint at each transmission', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    l.link.onAct = settleWith(STOPPED);
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toEqual({ ok: true, value: { stillQueued: [], cancelled: [] } });
    expect(l.link.acts.map((a) => a.request)).toEqual([{ action: 'session.interrupt', session: APP, context: { lane: 'B', launchId: 'L1', engineSessionId: `eng-${APP}` }, args: stop('L1', 5), executor: 'engine-host', sendBy: expect.any(Number), atOnce: true, requires: BOUND }]);
  });

  it('refuses, nothing sent, a Stop pressed while no turn was open: no turn to bind it to, and never "whatever runs now"', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), engineState: 'running' } });
    l.link.onAct = settleWith(STOPPED);
    expect(await l.cmd('session.interrupt', stop('L1', null))).toEqual({ ok: false, error: { code: 'internal', message: 'Not stopped: no turn had started on mini when you pressed Stop', issues: { refusal: 'no-turn' } } });
    expect(l.link.acts).toEqual([]);
  });

  // RW8: Stop pressed on a message on its way, whose turn has not opened yet
  describe('pressed on a message whose turn has not opened', () => {
    const M = '11111111-1111-4111-8111-111111111111';
    const onMessage = { ...stop('L1', null), presented: { launchId: 'L1', turnId: null, message: M } };
    const opened = (seq: number, ...messages: string[]) => ({ status: { ...running('L1', seq), turn: { ...turnOf('L1', seq), userMessageUuids: messages } } });
    const NO_TURN = { ok: false, error: { code: 'internal', message: 'Not stopped: no turn had started on mini when you pressed Stop', issues: { refusal: 'no-turn' } } };
    const pressed = async () => {
      const l = boundLab();
      const sub = await live(l);
      l.link.onAct = settleWith(STOPPED);
      const stopping = l.cmd('session.interrupt', onMessage);
      await vi.advanceTimersByTimeAsync(500);
      expect(l.link.acts).toEqual([]);
      return { ...l, sub, stopping };
    };

    it('waits for the turn that opens for that message, and stops it by its name', async () => {
      const l = await pressed();
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, M));
      expect(await l.stopping).toEqual({ ok: true, value: { stillQueued: [], cancelled: [] } });
      expect(l.link.acts.map((a) => a.request)).toEqual([expect.objectContaining({ action: 'session.interrupt', args: stop('L1', 5), atOnce: true, requires: BOUND })]);
    });

    it('stops no other turn, and says after two seconds that none had started', async () => {
      const l = await pressed();
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, '22222222-2222-4222-8222-222222222222'));
      await vi.advanceTimersByTimeAsync(1_499);
      const early = vi.fn();
      void l.stopping.then(early);
      await vi.advanceTimersByTimeAsync(0);
      expect(early).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await l.stopping).toEqual(NO_TURN);
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(6, M)); // too late: the person has been told
      await vi.advanceTimersByTimeAsync(5_000);
      expect(l.link.acts).toEqual([]);
    });

    it('stops no turn that opened for another and that the message joined, nor one the engine opened itself', async () => {
      const l = await pressed();
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, '22222222-2222-4222-8222-222222222222'));
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, '22222222-2222-4222-8222-222222222222', M));
      const own = opened(6, M);
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...own.status, turn: { ...own.status.turn, origin: 'engine' } } });
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await l.stopping).toEqual(NO_TURN);
      expect(l.link.acts).toEqual([]);
    });

    it('waits on while the machine attaches to that launch again, and never past its two seconds', async () => {
      const attaching = { status: { ...statusOf(APP, 'L1'), process: 'initializing' as const } };
      const l = await pressed();
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, attaching);
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, M));
      expect(await l.stopping).toMatchObject({ ok: true });
      const late = await pressed();
      late.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, attaching);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(await late.stopping).toEqual(NO_TURN);
    });

    it('lets in no turn first seen past its two seconds, though its own timer is late', async () => {
      const l = await pressed();
      vi.setSystemTime(Date.now() + 5_000); // the process was held up: the clock is on, no timer has run
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, M));
      expect(await l.stopping).toEqual(NO_TURN);
      expect(l.link.acts).toEqual([]);
    });

    it('ends with the link it was pressed on, and stops nothing on the next one', async () => {
      const l = await pressed();
      l.link.lose();
      expect(await l.stopping).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not stopped: mini doesn’t answer', issues: { refusal: 'offline' } } });
      l.link.relink();
      l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, opened(5, M));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(l.link.acts).toEqual([]);
    });

    it('ends at once where another launch took the place of the one it was pressed on', async () => {
      const l = await pressed();
      l.sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
      l.sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: { ...running('L2', 1), turn: { ...turnOf('L2', 1), userMessageUuids: [M] } } });
      expect(await l.stopping).toMatchObject({ ok: false, error: { issues: { refusal: 'stale-stop' } } });
      expect(l.link.acts).toEqual([]);
    });
  });

  it('refuses a bound Stop with an update’s words where the endpoint does not take the binding, and never sends it unbound', async () => {
    const l = boundLab(['rl2.executor.machine']); // an endpoint older than the binding
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    l.link.onAct = settleWith(STOPPED);
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toEqual({ ok: false, error: { code: 'internal', message: 'Not stopped: update MAWS on mini and try again', issues: { refusal: 'not-offered' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('refuses a Stop and an answer at once while no channel is there, so the button is there to press again', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    l.link.lose();
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not stopped: mini doesn’t answer', issues: { refusal: 'offline' } } });
    expect(await l.cmd('session.answer', { appSessionId: APP, requestId: 'rq-1', response: { kind: 'permission', decision: 'allow' } })).toMatchObject({ ok: false, error: { message: 'Not answered: mini doesn’t answer', issues: { refusal: 'offline' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('says the same of one that waited for a channel whose endpoint, once reconnected, does not take it: one act, no unbound retry', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    l.link.onAct = (act) => {
      l.link.lose(); // its channel drops as it is pressed: the act waits under the link's hold, its `requires` judged where it goes
      l.link.relink(['rl2.executor.machine']); // the next channel's endpoint is older (a rollback)
      act.settle(act.request.requires !== undefined && !l.link.peers.includes(act.request.requires) ? { state: 'refused', reason: 'not-offered' } : STOPPED); // as the act table judges it
    };
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toMatchObject({ ok: false, error: { message: 'Not stopped: update MAWS on mini and try again', issues: { refusal: 'not-offered' } } });
    expect(l.link.acts).toHaveLength(1);
  });

  it('says an engine host the endpoint would not hand it to (accepted, then refused unavailable or malformed) is finishing an update', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    for (const reason of ['unavailable', 'malformed'] as const) {
      l.link.onAct = (act) => {
        act.move('accepted');
        act.settle({ state: 'refused', reason });
      };
      expect(await l.cmd('session.interrupt', stop('L1', 5)), reason).toMatchObject({ ok: false, error: { message: 'Not stopped: the engine host on mini is finishing an update; this works once it has handed the session over', issues: { refusal: 'host-older' } } });
    }
    expect(l.link.acts).toHaveLength(2); // one each, none sent again unbound
  });

  // the delayed click: this device's check passed and the act went; the machine then refused it. Its refusal is not proof
  // the turn ended (it also refuses on output not yet read, a gap, a reconnecting transport, a status that names no turn),
  // so it is never worded as one, and the machine's own words are never shown
  it('says a Stop the machine refused at its claim could not be confirmed as still running, never that its turn ended', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    l.link.onAct = settleWith({ state: 'refused', reason: 'context' }); // the engine host's claim: nothing it holds was touched
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toEqual({ ok: false, error: { code: 'internal', message: 'Not stopped: mini couldn’t confirm the turn you stopped was still running', issues: { refusal: 'stale-stop' } } });
  });

  it('says a Stop the machine refused at its write could not be confirmed, and that the queue may hold what it held back', async () => {
    const l = boundLab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: running('L1', 5) });
    const REFUSED = { ok: false, error: { code: 'internal', message: 'Not stopped: mini couldn’t confirm the turn you stopped was still running; check the session’s queue for messages held back', issues: { refusal: 'stale-stop' } } };
    // a refusal of the engine host's between its pause and its write, after which some waiting steers may be held
    l.link.onAct = settleWith({ state: 'failed', error: { code: 'internal', message: 'the turn you stopped had already ended', issues: { refusal: 'stale-stop' } } });
    expect(await l.cmd('session.interrupt', stop('L1', 5))).toEqual(REFUSED);
  });

  it('waits for a launch it was pressed on that is reattaching, and refuses it once another launch is the one ready', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...running('L1', 5), process: 'initializing' } });
    l.link.onAct = settleWith(STOPPED);
    const stopping = l.cmd('session.interrupt', stop('L1', 5));
    await vi.advanceTimersByTimeAsync(1000);
    expect(l.link.acts).toEqual([]);
    sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: running('L2', 5) });
    expect(await stopping).toMatchObject({ ok: false, error: { issues: { refusal: 'stale-stop' } } });
    expect(l.link.acts).toEqual([]);
  });
});

describe('sends', () => {
  it('sends one at a time: the next act is made only at the one before’s outcome; an interrupt and an answer never wait; past eight waiting, refused', async () => {
    const l = lab();
    await live(l);
    l.link.peers.push('rl2.request-bound-answer');
    l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: permission } }));
    const first = l.cmd('session.send', { appSessionId: APP, content: 'one' });
    const second = l.cmd('session.steer', { appSessionId: APP, content: 'two', priority: 'next' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.send']);
    const interrupting = l.cmd('session.interrupt', { appSessionId: APP, cancelEngineQueued: false });
    const answering = l.cmd('session.answer', { appSessionId: APP, presentedEventId: permission.id, requestId: 'req-1', answer: { kind: 'permission', decision: 'deny' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.send', 'session.interrupt', 'session.answer']);
    l.link.acts[1].settle({ state: 'done', result: { stillQueued: [], cancelled: [] } });
    l.link.acts[2].settle({ state: 'done', result: { outcome: 'delivered' } });
    expect(await interrupting).toMatchObject({ ok: true });
    expect(await answering).toMatchObject({ ok: true });
    const waiting = Array.from({ length: 7 }, (_, i) => l.cmd('session.send', { appSessionId: APP, content: `w${i}` }));
    expect(await l.cmd('session.send', { appSessionId: APP, content: 'too many' })).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'busy' } } });
    l.link.acts[0].settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    expect(await first).toMatchObject({ ok: true, value: { queueId: 'q1' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.send', 'session.interrupt', 'session.answer', 'session.steer']);
    l.link.onAct = settleWith({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q' } });
    l.link.acts[3].settle({ state: 'done', result: { messageUuid: 'm-2' } });
    expect(await second).toEqual({ ok: true, value: { messageUuid: 'm-2' } });
    expect((await Promise.all(waiting)).every((r) => r.ok)).toBe(true);
  });

  // RW6: an endpoint's `accepted` says nothing of the session, and the bound can pass with no word at all
  it('answers a send still out at the pending bound as being checked on, lets the next go, and gives its end to whoever asks by its name', async () => {
    const l = lab();
    await live(l);
    const first = l.cmd('session.send', { appSessionId: APP, content: 'lost' });
    const second = l.cmd('session.send', { appSessionId: APP, content: 'next' });
    await vi.advanceTimersByTimeAsync(0);
    l.link.acts[0].move('accepted');
    await vi.advanceTimersByTimeAsync(60_000);
    const answered = await first;
    expect(answered).toMatchObject({ ok: false, error: { code: 'timeout', message: 'Checking whether mini got this…' } });
    const end = l.adapter.outcome((answered as unknown as { error: { issues: { pending: string } } }).error.issues.pending);
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.args)).toEqual([{ appSessionId: APP, content: 'lost' }, { appSessionId: APP, content: 'next' }]);
    l.link.acts[1].settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q2' } });
    expect(await second).toMatchObject({ ok: true });
    l.link.acts[0].settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    expect(await end).toMatchObject({ ok: true, value: { queueId: 'q1' } });
    expect(await l.adapter.outcome('never-named')).toMatchObject({ ok: false, error: { issues: { unknown: 'lost' } } });
  });

  it.each([5000, 5001].flatMap(away => ['before', 'after'].map(cut => ({ away, cut }))))('after $away ms away, cut $cut the answer, only a cut of at most five seconds lets the save go on', async ({ away, cut }) => {
    const l = lab();
    l.link.peers = [...l.link.peers, 'rl2.paced', 'rl2.save-parts'];
    const saving = l.cmd('files.write', { appSessionId: APP, path: '/site/a', content: 'x'.repeat(5 * 1024 ** 2), expectedHash: 'a'.repeat(64) });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts[0].request.action).toBe('files.writePart');
    const answer = () => l.link.acts[0].settle({ state: 'done', result: { status: 'more', offset: 2 * 1024 ** 2 } });
    if (cut === 'after') answer(); // a close in the same turn, before the reader resumes
    l.link.lose();
    await vi.advanceTimersByTimeAsync(away);
    expect(l.link.acts).toHaveLength(1);
    l.link.relink();
    if (cut === 'before') answer();
    await vi.advanceTimersByTimeAsync(0);
    if (away > 5000) {
      expect(l.link.acts).toHaveLength(1);
      expect(await saving).toMatchObject({ ok: false, error: { message: expect.stringMatching(/not saved/i) } });
    } else {
      expect(l.link.acts).toHaveLength(2);
      expect(l.link.acts[1].request.args).toMatchObject({ part: { offset: 2 * 1024 ** 2 } });
      l.link.acts[1].settle({ state: 'refused', reason: 'grade' });
      expect(await saving).toMatchObject({ ok: false });
    }
  });

  // RW9 F3: a second save would find the first one's text on the disk and call it someone else's
  it('answers a save still out at the pending bound as asked about, makes no second one, and gives its end by its name', async () => {
    const l = lab();
    const input = { appSessionId: APP, path: '/srv/site/a.txt', content: 'mine', expectedHash: 'a'.repeat(64), checkout: 'word' };
    const saving = l.cmd('files.write', input);
    await vi.advanceTimersByTimeAsync(60_000);
    const answered = await saving;
    expect(answered).toMatchObject({ ok: false, error: { code: 'timeout', message: 'mini hasn’t confirmed this yet' } });
    const end = l.adapter.outcome((answered as unknown as { error: { issues: { pending: string } } }).error.issues.pending);
    l.link.acts[0].settle({ state: 'done', result: { status: 'ok', hash: 'b'.repeat(64) } });
    expect(await end).toEqual({ ok: true, value: { status: 'ok', hash: 'b'.repeat(64) } });
    expect(l.link.acts.map((a) => a.request)).toMatchObject([{ action: 'files.write', args: input, executor: 'machine', atOnce: true }]); // never held for the next channel
    // the machine's own word for why it failed, for the editor to introduce
    l.link.onAct = settleWith({ state: 'failed', error: { code: 'internal', message: 'the path no longer leads to the file that was opened' } });
    expect(await l.cmd('files.write', input)).toMatchObject({ ok: false, error: { message: 'the path no longer leads to the file that was opened' } });
  });

  it('keeps a resumed send inside the original bound: the resume’s time is not given back, and a send made at the bound is not made', async () => {
    const l = lab({ timing: { sendPendingMs: 1000 } });
    await vi.advanceTimersByTimeAsync(0);
    l.link.open()[0].sink.ended('unavailable');
    const made = Date.now();
    const sending = l.cmd('session.send', { appSessionId: APP, content: 'hello' });
    await vi.advanceTimersByTimeAsync(900);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.acquire']);
    l.link.acts[0].settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
    l.link.onAct = (act) => act.move('waiting'); // the channel drops as the send is made
    await vi.advanceTimersByTimeAsync(0);
    const resumed = l.link.open()[0];
    resumed.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    resumed.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf(APP, 'L2') });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts[1].request).toMatchObject({ action: 'session.send', sendBy: made + 1000 });
    await vi.advanceTimersByTimeAsync(100);
    expect(await sending).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not sent: mini doesn’t answer', issues: { refusal: 'offline' } } });
    expect(l.link.acts[1].settled).toEqual({ state: 'refused', reason: 'offline' });

    // A resume whose first status comes only at the bound: the send is not made at all.
    l.link.onAct = () => {};
    resumed.sink.ended('unavailable');
    const late = l.cmd('session.send', { appSessionId: APP, content: 'too late' });
    await vi.advanceTimersByTimeAsync(0);
    const acquire = l.link.acts.at(-1)!;
    expect(acquire.request.action).toBe('session.acquire');
    await vi.advanceTimersByTimeAsync(999);
    acquire.settle({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: false, joined: true } });
    await vi.advanceTimersByTimeAsync(1);
    expect(await late).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not sent: mini didn’t resume the session in time' } });
    expect(l.link.acts.filter((a) => a.request.action === 'session.send')).toHaveLength(1);
  });
});

describe('the substitutes', () => {
  it('answers `attention.request` from `session.pendingRequest` over the link', async () => {
    const l = lab();
    l.link.peers.push('rl2.request-bound-answer');
    l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: permission } }));
    expect(await l.cmd('attention.request', { appSessionId: APP, requestId: 'req-1' })).toEqual({ ok: true, value: { event: permission } });
    expect(l.link.calls.at(-1)).toEqual({ name: 'session.pendingRequest', input: { appSessionId: APP, requestId: 'req-1' } });
  });

  it('answers a route’s `engine.models` from `session.listModels` of a live session there, the one in the asked directory first; else the built-in list', async () => {
    const l = lab({ tabs: [APP, 'app-2'] });
    expect(await l.cmd('engine.models', { refresh: false, gateway: 'gateway' })).toEqual({ ok: true, value: { models: [...BUILTIN_MODELS], source: 'builtin', at: null } });
    await live(l, APP);
    await live(l, 'app-2');
    const models = [{ value: 'opus', resolvedModel: 'claude-opus', displayName: 'Opus', description: 'the big one' }];
    l.link.answers.set('session.listModels', () => ({ ok: true, output: { models } }));
    expect(await l.cmd('engine.models', { refresh: false, gateway: 'gateway', cwd: '/work/app-2' })).toEqual({ ok: true, value: { models, source: 'live', at: expect.any(String) } });
    expect(l.link.calls.at(-1)).toEqual({ name: 'session.listModels', input: { appSessionId: 'app-2' } });
  });

  // The UX wave (obs 4): a New chat aimed at the machine asks no route, since its spawn names none and starts on the
  // machine's default: the machine answers it from its own cache when its endpoint lists `rl2.engine-models`; an older
  // one's is unavailable, never a live session's list of whatever route that session runs
  it('asks the machine for the list a spawn there starts on, and answers it unavailable from a machine that predates the read', async () => {
    const l = lab();
    await live(l);
    const models = [{ value: 'opus', displayName: 'Opus 5.5' }];
    l.link.answers.set('session.listModels', () => ({ ok: true, output: { models: [{ value: 'claude/astra', displayName: 'Astra' }] } }));
    l.link.answers.set('engine.models', () => ({ ok: true, output: { models, source: 'cached', at: null } }));
    const older = await l.cmd('engine.models', { refresh: false, cwd: '/srv/repo' });
    expect(older).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'not-offered' } } });
    expect(l.link.calls.map((c) => c.name), 'no other route’s list stands in').not.toContain('session.listModels');
    l.link.relink(['rl2.executor.machine', 'rl2.engine-models']);
    expect(await l.cmd('engine.models', { refresh: false, cwd: '/srv/repo' })).toEqual({ ok: true, value: { models, source: 'cached', at: null } });
    expect(l.link.calls.at(-1)).toEqual({ name: 'engine.models', input: { refresh: false, cwd: '/srv/repo' } });
  });
});

describe('session.events', () => {
  it('reads a launch too large for one answer in pages over the link, a row that can’t cross told as a gap at its place in the held launch', async () => {
    const l = lab();
    await live(l);
    const row = (seq: number) => [{ ...permission, id: `${APP}:L1:${seq}:0`, seq, requestId: `req-${seq}` }];
    l.link.answers.set('session.events', (input) => {
      if (input.limit === null) return { ok: false, error: { code: 'too-large' } };
      const after = (input.afterSeq as number | null) ?? 0;
      if (after === 1) return { ok: false, error: { code: 'too-large' } }; // row 2, alone
      return { ok: true, output: { events: row(after + 1), lastSeq: after + 1, complete: after + 1 === 3 } };
    });
    expect(await l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null })).toEqual({ ok: true, value: { events: [...row(1), ...row(3)], lastSeq: 3, complete: false } });
    expect(l.of('remote.gap')).toEqual([{ appSessionId: APP, launchId: 'L1', at: { seq: 2 } }]);
    expect(l.base).toEqual([]); // not the manager's one call
  });

  it('says an older page too large for the channel is why its answer is history unavailable, before answering', async () => {
    const l = lab();
    await live(l);
    l.link.answers.set('session.events', () => ({ ok: false, error: { code: 'too-large' } }));
    expect(await l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null, before: `${APP}:L1:9:0` })).toMatchObject({ ok: true, value: { events: [], historyUnavailable: true } });
    expect(l.of('remote.historyTooLarge')).toEqual([{ appSessionId: APP, window: 'older' }]);
  });

  it.each(['session.earlier', 'session.content'] as const)('%s: a late negative answer belongs only to the telling that asked', async (name) => {
    const l = lab();
    l.link.peers.push('rl2.light-opening', 'rl2.first-answer');
    await vi.advanceTimersByTimeAsync(0);
    const [sub] = l.link.open();
    const at = { epoch: 'L1', seq: 3, idx: 0 };
    const tell = (build: string) => {
      sub!.sink.subbed('snapshot', at);
      sub!.sink.snapshot(at, { status: statusOf(APP, 'L1'), rows: [], opening: { launchId: 'L1', build, kind: 'whole', events: [permission], light: [], lastSeq: 3, lastIdx: 0, lightThrough: null } });
    };
    const read = (build: string) => l.cmd(name, { appSessionId: APP, launchId: 'L1', build, before: { seq: 0, idx: -1 }, after: 0, through: 3, maxBytes: 4096 });
    l.link.answers.set('session.appEvents', () => ({ ok: true, output: { events: [] } }));
    tell('a');
    for (const build of ['a', 'b']) {
      let release!: () => void;
      l.link.answers.set(name, () => new Promise((done) => (release = () => done({ ok: true, output: { page: null } }))));
      const late = read('a');
      await vi.advanceTimersByTimeAsync(0);
      tell(build); // another telling, even under the same build
      release();
      expect(await late).toMatchObject({ ok: true, value: { page: null } });
      expect(sub!.closed).toBe(false);
    }
    l.link.answers.set(name, () => ({ ok: true, output: { page: null } }));
    await read('a'); // a poll from the displaced window
    expect(sub!.closed).toBe(false);
    await read('b');
    expect(sub!.closed).toBe(true);
  });

  // RW5, "Coming back to a session"
  it('ends the subscription of a session its last tab let go, and gives a tab that comes back what it had before the machine is heard: a launch, continued from its cursor; a transcript, once', async () => {
    const l = lab({ kept: true });
    l.link.peers = [...l.link.peers, 'rl2.ready-mark', 'rl2.light-opening'];
    const away = async () => { l.setTabs(); await vi.advanceTimersByTimeAsync(15_000); };
    await vi.advanceTimersByTimeAsync(0);
    const [sub] = l.link.open();
    const asked = l.cmd('session.open', { appSessionId: APP });
    sub!.sink.subbed('snapshot', { epoch: 'L1', seq: 3, idx: 0 });
    sub!.sink.snapshot({ epoch: 'L1', seq: 3, idx: 0 }, { status: statusOf(APP, 'L1'), rows: [], opening: { launchId: 'L1', events: [permission], light: [], lastSeq: 3, lastIdx: 0, lightThrough: null } });
    expect(await asked).toEqual({ ok: true, value: { opened: true } });
    deliver(sub!, { epoch: 'L1', seq: 4, idx: 0 }, { ...permission, id: `${APP}:L1:4:0`, seq: 4 });
    await away();
    expect(l.link.open(), 'its machine is asked for nothing of it, so its host parks').toEqual([]);
    l.setTabs(APP);
    expect(await l.cmd('session.open', { appSessionId: APP })).toEqual({ ok: true, value: { opened: true } });
    expect(l.of('session.opened').at(-1)).toMatchObject({ lastKnown: true, opening: { launchId: 'L1' } });
    const [again] = l.link.open();
    expect(again!.request.cursor).toEqual({ epoch: 'L1', seq: 4, idx: 0 });

    again!.sink.ended('unavailable', 'not-running'); // its run is over: the transcript is what there is of it
    const transcript = { events: [permission], lastSeq: 0, complete: true };
    l.link.answers.set('session.events', () => ({ ok: true, output: transcript }));
    const read = () => l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null });
    const reads = () => l.link.calls.filter((c) => c.name === 'session.events').length;
    await read();
    await away();
    const before = reads();
    l.setTabs(APP);
    expect(await read()).toMatchObject({ ok: true, value: transcript });
    expect(reads()).toBe(before);
    l.link.open()[0]!.sink.ended('unavailable', 'not-running');
    await read();
    expect(reads(), 'what the machine has now').toBe(before + 1);
  });

  it('gives a session that a send still out kept the lane of as any it comes back to: last known, its old status forgotten', async () => {
    const l = lab({ kept: true });
    l.link.peers = [...l.link.peers, 'rl2.ready-mark', 'rl2.light-opening'];
    await vi.advanceTimersByTimeAsync(0);
    const [sub] = l.link.open();
    sub!.sink.subbed('snapshot', { epoch: 'L1', seq: 3, idx: 0 });
    sub!.sink.snapshot({ epoch: 'L1', seq: 3, idx: 0 }, { status: statusOf(APP, 'L1'), rows: [], opening: { launchId: 'L1', events: [permission], light: [], lastSeq: 3, lastIdx: 0, lightThrough: null } });
    sub!.sink.ready?.({ epoch: 'L1', seq: 3, idx: 0 }, []);
    void l.cmd('session.send', { appSessionId: APP, content: 'hi' });
    await vi.advanceTimersByTimeAsync(0);
    l.setTabs();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(l.link.open()).toEqual([]);
    l.setTabs(APP);
    expect(await l.cmd('session.open', { appSessionId: APP })).toEqual({ ok: true, value: { opened: true } });
    expect(l.of('session.opened').at(-1)).toMatchObject({ lastKnown: true, opening: { launchId: 'L1' } });
    expect(l.of('remote.view').at(-1)).toMatchObject({ view: { state: 'last-known', kept: true } });
    expect(l.of('remote.session').at(-1)).toMatchObject({ controls: { interrupt: { available: false } } });
  });

  // The machine's endpoint closes a session just started there for a moment (an engine that hasn't reported its id, or
  // sminos's first record held early): a pane's first read refused `grade` then is read again on the record read's steps.
  it('reads again a history read refused `grade` while a tab holds the session, on the record read’s steps', async () => {
    const l = lab();
    await live(l);
    let refusals = 1;
    l.link.answers.set('session.events', () => (refusals-- > 0 ? { ok: false, error: { code: 'grade' } } : { ok: true, output: { events: [permission], lastSeq: 3, complete: true } }));
    let answer: CommandResult<CommandName> | null = null;
    void l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null }).then((result) => (answer = result));
    await vi.advanceTimersByTimeAsync(499);
    expect(answer).toBeNull(); // the pane's Loading…, not its failure
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toEqual({ ok: true, value: { events: [permission], lastSeq: 3, complete: true } });
    expect(l.logs.filter((line) => line.includes('refused grade while the session opens'))).toHaveLength(1);

    // refused on every step: the refusal stands once the steps are spent, as the record read's ladder ends
    l.link.answers.set('session.events', () => ({ ok: false, error: { code: 'grade' } }));
    const reads = () => l.link.calls.filter((c) => c.name === 'session.events').length;
    const before = reads();
    answer = null;
    void l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null }).then((result) => (answer = result));
    await vi.advanceTimersByTimeAsync(7_499);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'grade' } } });
    expect(reads() - before).toBe(5);
  });

  it('lets a `grade` refusal of history stand at once for a session no tab holds, one whose record was refused as the person’s grade', async () => {
    const l = lab({ tabs: [], others: ['app-theirs'] });
    l.link.answers.set('session.get', () => ({ ok: false, error: { code: 'grade' } }));
    l.link.answers.set('session.events', () => ({ ok: false, error: { code: 'grade' } }));
    expect(await l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null })).toMatchObject({ ok: false, error: { issues: { refusal: 'grade' } } });
    l.setTabs('app-theirs');
    await vi.advanceTimersByTimeAsync(0); // its record read refused: board #525's reader's grade, said at once
    expect(await l.cmd('session.events', { appSessionId: 'app-theirs', afterSeq: null, limit: null })).toMatchObject({ ok: false, error: { issues: { refusal: 'grade' } } });
    expect(l.link.calls.filter((c) => c.name === 'session.events')).toHaveLength(2);
  });

  it('drops only the session whose access went during a digest snapshot, even if already granted again', async () => {
    const l = lab();
    const sub = await live(l);
    const other = digest('app-2');
    const route = routeLaneB((_machine, name, input) => dispatchOverLink(l.link, name, input), () => l.link, l.adapter);
    let answer!: (result: CallResult) => void;
    l.link.answers.set('session.digests', () => new Promise((resolve) => (answer = resolve)));
    const reading = route(MINI, 'session.digests', undefined, { client: endableClientRef('page-1'), target: MINI });
    sub.sink.ended('grade');
    l.link.set('down');
    l.link.set('up');
    await live(l);
    answer({ ok: true, output: { digests: [digest(APP, { lastAssistantLine: 'private' }), other] } });
    expect(await reading).toEqual({ ok: true, value: { digests: [other] } });
  });

  // RW4: access taken away while the link stays up
  it('gives out nothing read of a session once access to it was taken away, an answer on its way included, until it is granted again', async () => {
    const l = lab();
    const sub = await live(l);
    let answer!: (result: CallResult) => void;
    const late = { ok: true, output: { events: [permission], lastSeq: 3, complete: true } } as const;
    l.link.answers.set('session.events', () => new Promise((resolve) => (answer = resolve)));
    const events = () => l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null });
    const reading = events();
    await vi.advanceTimersByTimeAsync(0);
    sub.sink.ended('grade');
    answer(late);
    const refused = { ok: false, error: { issues: { refusal: 'removed' } } };
    expect(await reading).toMatchObject(refused);
    const asked = l.link.calls.length;
    expect(await events()).toMatchObject(refused);
    expect(await l.cmd('session.get', { appSessionId: APP })).toMatchObject(refused);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    l.setTabs(APP, 'app-2'); // a move of other tabs
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.calls.filter((c) => JSON.stringify(c.input).includes(`"${APP}"`)), 'nothing asks again by itself').toHaveLength(asked);
    l.link.set('down');
    l.link.set('up'); // the machine is asked once more when it returns
    const again = await live(l);
    l.link.answers.set('session.events', () => new Promise((resolve) => (answer = resolve)));
    const older = events();
    await vi.advanceTimersByTimeAsync(0);
    again.sink.ended('grade');
    l.setTabs('app-2', APP);
    l.setTabs(APP, 'app-2'); // it comes on screen: asked once more too
    await live(l);
    answer(late);
    expect(await older, 'asked for before access went, though it is back').toMatchObject(refused);
    l.link.answers.set('session.events', () => late);
    expect(await events()).toMatchObject({ ok: true });
    await l.cmd('files.watch', { appSessionId: APP, path: '/work' });
    l.link.open().find((s) => s.request.session?.id === APP && s.request.feed === undefined)!.sink.ended('grade');
    const search = routeLaneB(async () => ({ ok: true, value: { hits: [{ appSessionId: APP, snippet: 'words of it' }, { appSessionId: 'app-2', snippet: 'others' }], indexing: false, incomplete: false } }) as unknown as CommandResult<CommandName>, () => l.link, l.adapter);
    expect(await search(MINI, 'session.search', { query: 'w' }, { client: endableClientRef('page-1'), target: MINI })).toMatchObject({ value: { hits: [{ appSessionId: 'app-2' }] } });
    const calls = l.link.calls.length;
    await l.cmd('files.unwatch', { appSessionId: APP, path: '/work' });
    expect(l.link.calls.length - calls, 'what a page lets go of is still said').toBe(1);
    l.setTabs('app-2');
    l.setTabs(APP, 'app-2'); // its tab closed and opened again at once
    expect(l.link.calls.at(-1)).toMatchObject({ name: 'session.get', input: { appSessionId: APP } });
  });

  // RW4: a session its machine doesn't run has no stream to say its access went
  it('lets go of an idle session once its feed, given before, and then its record are refused, and of every one when the machine refuses this Mac', async () => {
    const l = lab({ tabs: [APP, 'app-2', 'app-3'] });
    l.link.peers.push('rl2.feeds');
    await vi.advanceTimersByTimeAsync(0);
    const subOf = (app: string, feed?: string) => l.link.open().find((s) => s.request.session?.id === app && s.request.feed === feed);
    for (const app of [APP, 'app-2', 'app-3']) {
      subOf(app, 'checkout')!.sink.subbed('snapshot', { epoch: 'c', seq: 0 });
      subOf(app)!.sink.ended('unavailable', 'not-running');
      await vi.advanceTimersByTimeAsync(0);
      subOf(app)?.sink.ended('unavailable', 'not-running'); // the one more try the feed's opening made
    }
    const view = (app: string) => (l.of('remote.view').filter((said) => said.appSessionId === app).at(-1)!.view as { reason: string }).reason;
    expect([view(APP), view('app-2')]).toEqual(['not-running', 'not-running']);
    l.link.answers.set('session.get', (input) => (input.appSessionId === APP ? { ok: false, error: { code: 'grade' } } : { ok: true, output: record(String(input.appSessionId)) }));
    subOf(APP, 'checkout')!.sink.ended('grade');
    await vi.advanceTimersByTimeAsync(0);
    expect(view(APP), 'one refusal may be the machine’s restart').toBe('not-running');
    await vi.advanceTimersByTimeAsync(8_000);
    expect([view(APP), view('app-2')]).toEqual(['removed', 'not-running']);
    subOf('app-3', 'checkout')!.sink.ended('removed');
    expect([view('app-2'), view('app-3')], 'the machine’s plain word needs no second').toEqual(['not-running', 'removed']);
    l.link.end('removed');
    expect(view('app-2')).toBe('removed');
  });

  // RW8: a machine that just started refuses all it serves of a session for a moment, the stream and the checkout feed alike
  it('opens a session’s stream and feed again when the machine, just restarted, refused both and the record too', async () => {
    const l = lab();
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    const stream = await live(l);
    const open = (feed?: string) => l.link.open().find((s) => s.request.session?.id === APP && s.request.feed === feed);
    const feed = open('checkout')!;
    feed.sink.subbed('snapshot', { epoch: 'c', seq: 0 });
    let refusals = 1;
    const given = l.link.answers.get('session.get')!;
    l.link.answers.set('session.get', (input) => (refusals-- > 0 ? { ok: false, error: { code: 'grade' } } : given(input)));
    l.link.lose();
    l.link.relink();
    stream.sink.ended('grade');
    feed.sink.ended('grade');
    expect(l.logs.filter((line) => line.includes('its subscription refused grade'))).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_500);
    expect([open(), open('checkout')].map((s) => s !== undefined)).toEqual([true, true]);
    await live(l);
    expect(l.of('remote.session').at(-1)).toMatchObject({ address: APP, stream: 'live', reason: null });
  });

  it.each(['refused too', 'yet to ask again'])('takes away what was seen of a session once its stream stays refused, where only its feed had been given, and that is %s', async (feed) => {
    const l = lab();
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    await vi.advanceTimersByTimeAsync(0);
    const open = (feed?: string) => l.link.open().find((s) => s.request.session?.id === APP && s.request.feed === feed);
    open('checkout')!.sink.subbed('snapshot', { epoch: 'c', seq: 0 });
    open()!.sink.ended('grade');
    open('checkout')!.sink.ended(feed === 'refused too' ? 'grade' : 'unavailable');
    for (let i = 0; i < 4; i += 1) {
      await vi.advanceTimersByTimeAsync(4_000);
      open()!.sink.ended('grade');
    }
    expect(l.of('remote.view').at(-1)).toMatchObject({ view: { reason: 'removed' } });
  });
});

describe('the tabs and the links', () => {
  it('ends a machine’s sessions when its link closes, saying so', async () => {
    const l = lab();
    const sub = await live(l);
    l.setLinks(new Map());
    expect(sub.closed).toBe(true);
    expect(l.of('remote.session').at(-1)).toMatchObject({ address: APP, stream: 'ended', reason: 'the link to mini closed' });
  });

  it('says a held session’s state again after a page’s `session.get` of it, for a page that just subscribed (a reload, a second window)', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { queue: { entries: [], paused: false, pauseReason: null }, pendingItems: [], catalog: { commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 1 } });
    const said = l.emitted.length;
    expect(await l.cmd('session.get', { appSessionId: APP })).toEqual({ ok: true, value: 'base' }); // the read itself is the manager's
    expect(l.emitted.slice(said).map((e) => e.name)).toEqual(['session.changed', 'session.status', 'session.queue', 'session.catalogChanged', 'attention.changed', 'remote.view', 'remote.session']);
    expect(l.emitted.at(-1)!.payload).toMatchObject({ address: APP, stream: 'live', reason: null });
    // Nothing for a session this app doesn't hold, or another machine's.
    const before = l.emitted.length;
    await l.cmd('session.get', { appSessionId: 'app-elsewhere' });
    await l.cmd('session.get', { appSessionId: APP }, OTHER);
    expect(l.emitted).toHaveLength(before);
  });
});

// P5 O7 M4: the checkout's writes, uploads in parts, the spawn, and the byte budget, each from the adapter's side.
describe('the checkout and the spawn (M4)', () => {
  const MiB = 1024 * 1024;
  const UPLOADS = '/work/app-1/.claude/desk-uploads/app-1';

  it('uploads a 5 MiB file in three parts, each its own act in order, telling the chip how far it has come, and answers the machine’s path', async () => {
    const l = lab();
    l.link.onAct = (act) => {
      const { part } = act.request.args as { part: { index: number; last: boolean } };
      act.settle({ state: 'done', result: { status: 'ok', paths: part.last ? [`${UPLOADS}/u.0.pdf`] : [] } });
    };
    const bytes = Buffer.alloc(5 * MiB, 3);
    expect(await l.cmd('files.upload', { appSessionId: APP, files: [{ name: 'spec.pdf', bytes: bytes.toString('base64') }] })).toEqual({ ok: true, value: { status: 'ok', paths: [`${UPLOADS}/u.0.pdf`] } });
    const parts = l.link.acts.map((a) => a.request);
    expect(parts.map((p) => [p.action, p.executor, p.session, p.context])).toEqual(Array(3).fill(['files.upload', 'machine', undefined, undefined]));
    const args = parts.map((p) => p.args as { part: { upload: string; index: number; last: boolean }; files: Array<{ name: string; bytes: string }> });
    expect(args.map((a) => [a.part.index, a.part.last])).toEqual([[0, false], [1, false], [2, true]]);
    expect(new Set(args.map((a) => a.part.upload)).size).toBe(1);
    expect(Buffer.concat(args.map((a) => Buffer.from(a.files[0].bytes, 'base64'))).equals(bytes)).toBe(true);
    expect(args.map((a) => Buffer.from(a.files[0].bytes, 'base64').length)).toEqual([2 * MiB, 2 * MiB, MiB]);
    expect(l.of('remote.upload')).toEqual([0, 1, 2, 3].map((sent) => ({ appSessionId: APP, file: 0, name: 'spec.pdf', sent, parts: 3 })));
  });

  it.each([[1000, 1100], [3000, 4000], [3000, 6000]])('an upload pressed %i ms into a loss inherits its remaining grace (return at %i ms)', async (press, at) => {
    const l = lab();
    l.link.lose();
    await vi.advanceTimersByTimeAsync(press);
    if (press > 2000) l.link.set('down');
    l.link.onAct = act => act.settle({ state: 'done', result: { status: 'ok', paths: ['a.txt'] } });
    const upload = l.cmd('files.upload', { appSessionId: APP, files: [{ name: 'a.txt', bytes: 'YQ==' }] });
    const said = vi.fn();
    void upload.then(said);
    await vi.advanceTimersByTimeAsync(at - press);
    expect(l.link.acts).toHaveLength(0);
    if (at < 5000) expect(said).not.toHaveBeenCalled();
    else expect(said.mock.calls[0]?.[0]).toMatchObject({ ok: false, error: { message: expect.stringContaining('Send again') } });
    l.link.set('up');
    l.link.relink();
    await vi.advanceTimersByTimeAsync(0);
    expect((await upload).ok).toBe(at < 5000);
    expect(l.link.acts).toHaveLength(at < 5000 ? 1 : 0);
  });

  it('refuses immediately if the machine is long gone, has no known loss, or is removed', async () => {
    for (const reason of ['long', 'unknown', 'removed']) {
      const l = lab();
      if (reason !== 'unknown') l.link.lose();
      if (reason === 'long') await vi.advanceTimersByTimeAsync(60_000);
      if (reason === 'removed') l.link.end('removed');
      else l.link.set('down');
      const said = vi.fn();
      void l.cmd('files.upload', { appSessionId: APP, files: [{ name: 'a.txt', bytes: 'YQ==' }] }).then(said);
      await vi.advanceTimersByTimeAsync(0);
      expect(said).toHaveBeenCalledWith(expect.objectContaining({ ok: false }));
      expect(l.link.acts).toHaveLength(0);
    }
  });

  it('a part still moving at the pending bound finishes the upload, but five seconds away cancels even a queued file', async () => {
    const l = lab({ timing: { sendPendingMs: 1000 } });
    const file = (name: string) => ({ appSessionId: APP, files: [{ name, bytes: 'YQ==' }] });
    const slow = l.cmd('files.upload', file('slow.txt'));
    await vi.advanceTimersByTimeAsync(6000);
    l.link.acts[0].settle({ state: 'done', result: { status: 'ok', paths: ['slow.txt'] } });
    expect(await slow).toMatchObject({ ok: true, value: { paths: ['slow.txt'] } });

    const lost = l.cmd('files.upload', file('lost.txt'));
    const queued = l.cmd('files.upload', file('queued.txt'));
    await vi.advanceTimersByTimeAsync(0);
    l.link.lose();
    await vi.advanceTimersByTimeAsync(5001);
    l.link.relink();
    l.link.acts[1].settle({ state: 'done', result: { status: 'ok', paths: ['lost.txt'] } });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts).toHaveLength(2);
    expect(await lost).toMatchObject({ ok: false });
    expect(await queued).toMatchObject({ ok: false });
  });

  it('ends an upload at a part the machine refused, sending no part after it, and runs one upload at a time per session', async () => {
    const l = lab();
    const held: FakeAct[] = [];
    l.link.onAct = (act) => void held.push(act);
    const file = (name: string) => ({ appSessionId: APP, files: [{ name, bytes: Buffer.alloc(3 * MiB, 1).toString('base64') }] });
    const first = l.cmd('files.upload', file('a.bin'));
    const second = l.cmd('files.upload', file('b.bin'));
    await vi.advanceTimersByTimeAsync(0);
    expect(held.map((a) => (a.request.args as { files: Array<{ name: string }> }).files[0].name)).toEqual(['a.bin']);
    held[0].settle({ state: 'done', result: { status: 'refused', reason: 'part out of order' } });
    expect(await first).toEqual({ ok: true, value: { status: 'refused', reason: 'part out of order' } });
    await vi.advanceTimersByTimeAsync(0);
    expect(held.map((a) => (a.request.args as { files: Array<{ name: string }> }).files[0].name)).toEqual(['a.bin', 'b.bin']);
    held[1].settle({ state: 'refused', reason: 'not-offered' });
    expect(await second).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(held).toHaveLength(2);
  });

  it('builds the spawn as a stepped-up `machine` act on the machine, its bound running only from the moment it went out', async () => {
    const l = lab({ tabs: [] });
    let act!: FakeAct;
    l.link.onAct = (a) => {
      act = a;
      a.move('waiting'); // at the sheet and Touch ID
    };
    const spawn = { checkout: '/work/repo', permission_mode: 'default', brief: 'go' };
    let answer: unknown = null;
    void l.cmd('session.spawn', spawn).then((r) => (answer = r));
    await vi.advanceTimersByTimeAsync(0);
    expect(act.request).toEqual({ action: 'session.spawn', args: spawn, executor: 'machine', stepUp: 'required' });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(answer).toBeNull(); // the person's time at the sheet is not the machine's
    act.move('sent');
    await vi.advanceTimersByTimeAsync(209_999);
    expect(answer).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toMatchObject({ ok: false, error: { code: 'timeout', message: 'mini hasn’t confirmed this yet' } });
  });

  // Board #525: a session the org rows list as another member's says its refused read as the reader's grade, at once.
  it('says a `grade` refusal of another member’s session’s record as READ_REFUSED, and of the member’s own as not placed yet', async () => {
    const l = lab({ tabs: [], others: ['app-theirs'] });
    l.link.answers.set('session.get', () => ({ ok: false, error: { code: 'grade' } }));
    const reasonOf = (app: string) => l.of('remote.session').filter((p) => p.address === app).at(-1)?.reason;
    l.setTabs('app-theirs', 'app-mine');
    await vi.advanceTimersByTimeAsync(0);
    expect(reasonOf('app-theirs')).toBe(READ_REFUSED);
    expect(reasonOf('app-mine')).toBe('Opening on mini…');
  });

  // M4c fix wave 2 (the architect's rulings): a New chat tab's spawn is one attempt, kept by the tab it is made from (the
  // envelope's session), whatever input its next ask carries; a terminal unknown is said, never a pending start; an
  // outcome nobody waited for is kept as its answer alone.
  describe('a spawn’s attempt, by the tab it is made from', () => {
    const TAB = 'new-1';
    const spawn = { checkout: '/work/repo', permission_mode: 'default', brief: 'go' };
    const timedOut = async (l: ReturnType<typeof lab>) => {
      const asked = l.cmdFrom('session.spawn', spawn, TAB);
      await vi.advanceTimersByTimeAsync(210_000);
      expect(await asked).toMatchObject({ ok: false, error: { code: 'timeout' } });
    };

    it('answers the tab’s next ask from the same act, whatever its input, and starts one session', async () => {
      const l = lab({ tabs: [] });
      l.link.onAct = (a) => a.move('sent');
      await timedOut(l);
      let answer: unknown = null;
      void l.cmdFrom('session.spawn', { ...spawn, brief: 'go, and test it' }, TAB).then((r) => (answer = r)); // edited since
      await vi.advanceTimersByTimeAsync(0);
      expect(l.link.acts).toHaveLength(1); // no new act: no second sheet, no second session
      l.link.acts[0].settle({ state: 'done', result: { status: 'ok', appSessionId: 'app-new' } });
      await vi.advanceTimersByTimeAsync(0);
      expect(answer).toEqual({ ok: true, value: { status: 'ok', appSessionId: 'app-new' } });
      expect(l.adapter.spawnsKept()).toEqual([]);
    });

    const unknown = { ok: false, error: { code: 'internal', message: 'Couldn’t confirm whether it started on mini; check again, or check mini’s sessions', issues: { refusal: 'unknown' } } };

    it('never says a terminal unknown as a pending start, and asks the same op again at each ask: a later ok opens that session, one act', async () => {
      const l = lab({ tabs: [] });
      l.link.onAct = (a) => a.move('sent');
      await timedOut(l);
      l.link.acts[0].settle({ state: 'unknown', reason: 'expired' }); // nobody waiting
      await vi.advanceTimersByTimeAsync(0);
      const check = l.cmdFrom('session.spawn', spawn, TAB); // Check again
      await vi.advanceTimersByTimeAsync(0);
      expect(l.link.requeries.map((q) => q.request.action)).toEqual([`requery ${l.link.acts[0].opId}`]); // the same op, by query
      l.link.requeries[0].settle({ state: 'unknown', reason: 'expired' }); // still can't be known
      expect(await check).toMatchObject(unknown);
      // the ledger records it later (an engine host adopted across a restart): the next ask, a Send, hears it
      l.link.onRequery = (q) => q.settle({ state: 'done', result: { status: 'ok', appSessionId: 'app-new' } });
      expect(await l.cmdFrom('session.spawn', { ...spawn, brief: 'edited' }, TAB)).toEqual({ ok: true, value: { status: 'ok', appSessionId: 'app-new' } });
      expect(l.link.acts).toHaveLength(1); // never a second act
      expect(l.adapter.spawnsKept()).toEqual([]);
    });

    // the milestone re-review: an unknown never becomes a new act under its key, however long ago it was
    it('keeps an unknown past its tombstone as unresolved: the key’s Send and Check again answer unknown and make no act', async () => {
      const l = lab({ tabs: [] });
      l.link.onAct = settleWith({ state: 'unknown', reason: 'closed' });
      expect(await l.cmdFrom('session.spawn', spawn, TAB)).toMatchObject(unknown);
      await vi.advanceTimersByTimeAsync(24 * 60 * 60_000 + 1);
      expect(await l.cmdFrom('session.spawn', spawn, 'new-9')).toMatchObject(unknown); // another key's own act; the sweep runs
      expect(l.adapter.spawnsKept()).toContainEqual({ key: `${MINI}\n${TAB}`, state: 'unresolved' }); // no op, no input
      const acts = l.link.acts.length;
      expect(await l.cmdFrom('session.spawn', spawn, TAB)).toMatchObject(unknown); // a Send
      expect(await l.cmdFrom('session.spawn', spawn, TAB)).toMatchObject(unknown); // Check again
      expect(l.link.acts).toHaveLength(acts);
      expect(l.link.requeries).toHaveLength(0); // past the horizon nothing is asked
      l.link.onAct = settleWith({ state: 'done', result: { status: 'ok', appSessionId: 'app-new' } });
      expect(await l.cmdFrom('session.spawn', spawn, `${TAB}~1`)).toMatchObject({ ok: true }); // only the explicit new key
      expect(l.link.acts).toHaveLength(acts + 1);
    });

    it('keeps an outcome for the tab when the page waiting on it went: a reload during Check again starts one session', async () => {
      const l = lab({ tabs: [] });
      l.link.onAct = (a) => a.move('sent');
      await timedOut(l);
      const before = endableClientRef('page-before');
      let late: unknown = null;
      void l.cmdFrom('session.spawn', spawn, TAB, before).then((r) => (late = r)); // Check again
      await vi.advanceTimersByTimeAsync(0);
      before.end(); // the page reloads while the check waits
      l.link.acts[0].settle({ state: 'done', result: { status: 'ok', appSessionId: 'app-new' } });
      await vi.advanceTimersByTimeAsync(0);
      expect(late).toMatchObject({ ok: true }); // said to a page that is gone: not taken
      expect(l.adapter.spawnsKept()).toEqual([{ key: `${MINI}\n${TAB}`, state: 'said' }]);
      const after = endableClientRef('page-after');
      expect(await l.cmdFrom('session.spawn', spawn, TAB, after)).toEqual({ ok: true, value: { status: 'ok', appSessionId: 'app-new' } }); // the reloaded tab's Send
      expect(l.link.acts).toHaveLength(1);
      expect(l.adapter.spawnsKept()).toEqual([]);
    });
  });

  it('reads `session.events` within the byte budget only from a machine whose endpoint listed `rl2.events-budget`', async () => {
    const l = lab();
    await live(l);
    l.link.answers.set('session.events', (input) => ({ ok: true, output: { events: [], lastSeq: (input.afterSeq as number | null) ?? 0, complete: true } }));
    await l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null });
    l.link.peers = ['rl2.executor.machine', 'rl2.events-budget'];
    await l.cmd('session.events', { appSessionId: APP, afterSeq: null, limit: null });
    expect(l.link.calls.filter((c) => c.name === 'session.events').map((c) => (c.input as { maxBytes?: number }).maxBytes)).toEqual([undefined, expect.any(Number)]);
  });

  // Fix wave 1 (findings 3 and 4): an idle stream that waits on its record keeps a way back whatever the feed does.
  async function idleFollowed() {
    const l = lab();
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    await vi.advanceTimersByTimeAsync(0);
    const streams = () => l.link.subs.filter((s) => s.request.feed === undefined);
    const stream = () => l.link.open().find((s) => s.request.feed === undefined);
    const feed = l.link.open().find((s) => s.request.feed === 'checkout')!;
    stream()!.sink.ended('unavailable'); // not live: the first try
    feed.sink.subbed('snapshot', { epoch: 'checkout:boot', seq: 0 }); // the feed's opening: one more try, out now
    expect(streams()).toHaveLength(2);
    return { l, streams, stream, feed };
  }
  const running = { ...record(APP), holder: { kind: 'self' as const } };

  it('retires an open session at the local revision when its checkout feed says it was removed', async () => {
    const { l, feed } = await idleFollowed();
    const removed = () => l.emitted.filter((e) => e.name === 'session.removed');
    const earlier = l.emitted.filter((e) => e.name === 'session.changed').at(-1)!.payload as { revision: number };
    feed.sink.event({ epoch: 'checkout:boot', seq: 1 }, { name: 'session.removed', payload: { appSessionId: 'other', revision: 4 } });
    expect(removed()).toEqual([]);
    feed.sink.event({ epoch: 'checkout:boot', seq: 2 }, { name: 'session.removed', payload: { appSessionId: APP, revision: 5 } });
    expect(removed()).toMatchObject([{ payload: { appSessionId: APP } }]);
    expect((removed()[0].payload as { revision: number }).revision).toBeGreaterThan(earlier.revision);
  });

  it('takes a start record that comes while a try is out once that try ends, and only once', async () => {
    const { streams, stream, feed } = await idleFollowed();
    feed.sink.event({ epoch: 'checkout:boot', seq: 1 }, { name: 'session.changed', payload: { record: running, cause: 'live', revision: 2 } });
    stream()!.sink.ended('unavailable'); // the try out answers after the record
    expect(streams()).toHaveLength(3);
    stream()!.sink.ended('unavailable'); // it went again: the record is spent, no storm
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(streams()).toHaveLength(3);
  });

  // Fix wave 2 (finding 3): the first try is a try out too.
  it('takes a start record that comes while the opening’s first try is out once it ends, and only once', async () => {
    const l = lab();
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    await vi.advanceTimersByTimeAsync(0);
    const streams = () => l.link.subs.filter((s) => s.request.feed === undefined);
    const stream = () => l.link.open().find((s) => s.request.feed === undefined)!;
    const feed = l.link.open().find((s) => s.request.feed === 'checkout')!;
    feed.sink.subbed('snapshot', { epoch: 'checkout:boot', seq: 0 }); // the feed opens first: the stream is still opening
    feed.sink.event({ epoch: 'checkout:boot', seq: 1 }, { name: 'session.changed', payload: { record: running, cause: 'live', revision: 2 } });
    expect(streams()).toHaveLength(1);
    stream().sink.ended('unavailable');
    expect(streams()).toHaveLength(2);
    stream().sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(streams()).toHaveLength(2);
  });

  it('falls back to the idle backoff when the next channel’s peer offers no feed or this one is refused, and stays put on `removed`', async () => {
    const { l, streams, stream, feed } = await idleFollowed();
    stream()!.sink.ended('unavailable');
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(streams()).toHaveLength(2); // waiting on the record
    l.link.peers = ['rl2.executor.machine'];
    feed.sink.ended('not-offered');
    await vi.advanceTimersByTimeAsync(1000);
    expect(streams()).toHaveLength(3);
    const m = await idleFollowed();
    m.stream()!.sink.ended('unavailable');
    m.feed.sink.ended('removed');
    await vi.advanceTimersByTimeAsync(2 * 60 * 60_000);
    expect(m.streams()).toHaveLength(2);
    // RW4: `grade` of a feed given before is not believed alone: the machine still gives the record
    const n = await idleFollowed();
    n.stream()!.sink.ended('unavailable');
    n.feed.sink.ended('grade');
    await vi.advanceTimersByTimeAsync(1000);
    expect(n.streams()).toHaveLength(3);
  });

  it('opens the session’s checkout feed beside its stream for a machine whose endpoint lists `rl2.feeds`, and closes it with the stream', async () => {
    const l = lab({ timing: { unsubscribeLingerMs: 100 } });
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    await live(l);
    expect(l.link.open().map((s) => s.request.feed ?? 'stream')).toEqual(['stream', 'checkout']);
    l.setTabs();
    await vi.advanceTimersByTimeAsync(100);
    expect(l.link.open()).toEqual([]);
  });
});

// P5 O7 M6 fix wave 1: the machine's attention feed against a session's stream. The feed's items are the machine's whole
// list (derived errors among them), the stream's the broker's alone, and both are `attention.changed`, which replaces: while
// the feed follows, it alone speaks for the machine's sessions.
describe('the attention feed beside a session’s stream', () => {
  const T = '2026-10-31T00:00:00.000Z';
  const itemOf = (app: string, kind: 'error' | 'permission', id: string) => ({
    id, appSessionId: app, sessionId: null, kind, request: { requestId: kind === 'permission' ? 'req-1' : null, toolUseId: null, taskId: null, agentId: null },
    summary: kind, createdAt: T, state: 'pending', stateChangedAt: T, expiresAt: null,
  });
  const error = itemOf(APP, 'error', 'att-err');
  const asked = itemOf(APP, 'permission', 'att-req-1');
  const parts = (pendingItems: unknown[]) => ({ queue: { entries: [], paused: false, pauseReason: null }, pendingItems, catalog: { commands: [], agents: [], skills: [], terminalSlashCommands: [], revision: 1 } });
  /** The machine's feed open and its first snapshot delivered. */
  function fed(l: ReturnType<typeof lab>, items: unknown[]) {
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    l.setLinks(new Map([[MINI, l.link]]));
    const feed = l.link.open().find((s) => s.request.feed === 'attention')!;
    feed.sink.subbed('snapshot', { epoch: 'attention:boot', seq: 0 });
    feed.sink.snapshot({ epoch: 'attention:boot', seq: 0 }, items);
    return feed;
  }
  // RW4: the requests a window draws are the feed's once it was heard, so the session's own mark is not the whole of it
  it('keeps a session’s view from current, its answers closed, until the feed that gives its requests has caught up on the channel, and says when it can’t', async () => {
    const l = lab();
    const sub = await live(l);
    const feed = fed(l, [asked]);
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds', 'rl2.ready-mark'];
    const view = () => (l.of('remote.view').at(-1) as { view: { state: string; missing: string[] } }).view;
    const answers = () => (l.of('remote.session').at(-1) as { controls: Record<string, { available: boolean }> }).controls.answer.available;
    const back = () => {
      l.link.lose();
      l.link.relink();
      sub.sink.subbed('replay', { epoch: 'L1', seq: 0 });
      sub.sink.ready!({ epoch: 'L1', seq: 0 }, []);
    };
    back();
    expect([view().state, answers()]).toEqual(['catching-up', false]);
    feed.sink.subbed('snapshot', { epoch: 'attention:boot', seq: 1 });
    feed.sink.snapshot({ epoch: 'attention:boot', seq: 1 }, []);
    expect([view().state, answers()]).toEqual(['current', true]);
    back();
    feed.sink.ended('unavailable');
    expect([view(), answers()]).toEqual([expect.objectContaining({ state: 'current', missing: ['pendingItems'] }), false]);
    // refused for good, on a session that says nothing more: its own stream speaks for its requests again
    back();
    expect(answers()).toBe(false);
    l.link.open().find((s) => s.request.feed === 'attention')!.sink.ended('not-offered');
    expect([view(), answers()]).toEqual([expect.objectContaining({ state: 'current', missing: [] }), true]);
  });

  const attentionOf = (l: ReturnType<typeof lab>) => l.of('attention.changed').filter((p) => p.appSessionId === APP).map((p) => (p.items as Array<{ id: string }>).map((i) => i.id));

  // The question sheet's C6.2 (Z9): a sheet item no listing places goes under a session this app holds open, and only
  // while a tab holds it: a lane a send alone keeps is not one the person can open from Needs you
  it('places a sheet item under a session while a tab holds its lane, holds it back while a send alone keeps the lane, and places it again at the tab’s return', async () => {
    const l = lab();
    const engine = '5eed0000-0000-4000-8000-0000000000a9';
    const question = { ...itemOf(APP, 'permission', `sheet:${engine}:q1`), sessionId: engine, kind: 'async_input', request: { requestId: 'q1', toolUseId: 'toolu_s1', taskId: null, agentId: null } };
    await live(l);
    l.link.peers = ['rl2.executor.machine', 'rl2.feeds', 'rl2.sheet'];
    l.setLinks(new Map([[MINI, l.link]]));
    const feed = l.link.open().find((s) => s.request.feed === 'attention')!;
    feed.sink.subbed('snapshot', { epoch: 'attention:boot', seq: 0 });
    feed.sink.snapshot({ epoch: 'attention:boot', seq: 0 }, { items: [question], silent: [] });
    const placed = () => l.adapter.attention.machine(MINI)!.sessions.get(APP)?.map((i) => i.id) ?? [];
    expect(placed()).toEqual([question.id]);

    const sending = l.cmd('session.send', { appSessionId: APP, content: 'one' });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.send']);
    l.setTabs(); // the tab closes; ten seconds on its lane is closed, kept only by the send out
    await vi.advanceTimersByTimeAsync(10_000);
    expect(placed()).toEqual([]);
    expect(l.adapter.attention.machine(MINI)!.unplaced.map((i) => i.id)).toEqual([question.id]);
    expect(attentionOf(l).at(-1)).toEqual([]);

    l.setTabs(APP); // the tab is back: the lane the send kept is opened again
    await vi.advanceTimersByTimeAsync(0);
    expect(placed()).toEqual([question.id]);
    expect(attentionOf(l).at(-1)).toEqual([question.id]);
    l.link.acts[0].settle({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    expect(await sending).toMatchObject({ ok: true });
  });

  it('keeps a feed item the broker doesn’t hold through the stream’s opening and a page’s replay, which tells the feed’s items', async () => {
    const l = lab();
    fed(l, [error]);
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([]));
    expect(attentionOf(l)).toEqual([]);
    await l.cmd('session.get', { appSessionId: APP });
    expect(attentionOf(l)).toEqual([['att-err']]);
    expect(l.adapter.attention.machine(MINI)!.sessions.get(APP)).toEqual([error]);
  });

  it('leaves the stream the session’s attention against an endpoint without the feed, and gives it back when the feed ends `not-offered`', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([asked]));
    expect(attentionOf(l)).toEqual([['att-req-1']]); // no rl2.feeds: no feed, the stream speaks

    l.link.peers = ['rl2.executor.machine', 'rl2.feeds'];
    l.setLinks(new Map([[MINI, l.link]]));
    const feed = l.link.open().find((s) => s.request.feed === 'attention')!;
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([asked]));
    expect(attentionOf(l)).toHaveLength(2); // fix wave 5: the feed is opening, not fed: the stream still speaks
    feed.sink.ended('not-offered'); // an endpoint older than M6
    expect(attentionOf(l)).toEqual([['att-req-1'], ['att-req-1'], ['att-req-1']]);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([]));
    expect(attentionOf(l).at(-1)).toEqual([]);
  });

  // fix wave 2: a page's announcement re-says a machine's attention only while its feed follows
  it('keeps the stream’s items after the feed ended `not-offered` through a page’s announcement and its `session.get`', async () => {
    const l = lab();
    const sub = await live(l);
    const feed = fed(l, [asked]);
    feed.sink.ended('not-offered');
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([asked]));
    expect(attentionOf(l).at(-1)).toEqual(['att-req-1']);
    const said = l.emitted.length;
    l.adapter.attention.sayAgain(); // attention.pendingNavigate
    await l.cmd('session.get', { appSessionId: APP });
    // fix wave 3: the machine's state is the streams' items, never the ended feed's emptied cache
    expect(l.emitted.slice(said).filter((e) => e.name === 'remote.attention').map((e) => e.payload)).toEqual([{ machine: MINI, items: [asked], greyed: false }]);
    expect(attentionOf(l).at(-1)).toEqual(['att-req-1']);
  });

  // fix wave 4 (the milestone re-check): the dock counts what Needs you shows, and the handover raises nothing again
  it('counts a live fallback item in the dock badge and raises it once across the handover from the feed to the stream', async () => {
    const l = lab();
    const badges: number[] = [];
    const raised: string[] = [];
    let clock = 0;
    const stop = startNotifier(fakeSpineView(), {
      port: { notify: (_c, request) => (raised.push(request.body), { close: () => {} }), badge: (_c, count) => void badges.push(count), focus: () => ({}) as never },
      isFocused: () => false, isViewing: () => false, navigate: () => {}, failure: () => {}, settings: () => SETTINGS_DEFAULTS_V21, emit: () => true, emitFrom: () => true,
      remote: l.adapter.attention, now: () => clock,
    });
    clock = 60_000; // the machine first reached past the startup window: its first snapshot is raised
    try {
      const sub = await live(l);
      const feed = fed(l, [asked]);
      sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([asked]));
      expect(badges.at(-1)).toBe(1);
      feed.sink.ended('not-offered'); // the link stays up
      expect(badges.at(-1)).toBe(1);
      expect(raised).toHaveLength(1);
      sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([])); // the stream says it answered
      expect(badges.at(-1)).toBe(0);
      sub.sink.snapshot({ epoch: 'L1', seq: 0 }, parts([asked, error]));
      expect(badges.at(-1)).toBe(1);
      expect(raised).toHaveLength(2); // the error, new; the permission seen before
    } finally {
      stop();
    }
  });

  it('answers `session.search` of a machine whose endpoint offers none (older than M6) `host_unavailable`, as an offline one', async () => {
    const l = lab();
    const refused = routeLaneB(async () => ({ ok: false, error: { code: 'internal', message: 'session.search: refused not-offered by machine mini', issues: { refusal: 'not-offered' } } }) as CommandResult<CommandName>, (m) => (m === MINI ? l.link : null), l.adapter);
    const ctx: MainContext = { client: endableClientRef('page-1'), target: MINI };
    expect(await refused(MINI, 'session.search', { query: 'bisect' }, ctx)).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    // any other refusal, and any other name, keeps the machine's word
    const other = routeLaneB(async () => ({ ok: false, error: { code: 'internal', message: 'x', issues: { refusal: 'not-offered' } } }) as CommandResult<CommandName>, (m) => (m === MINI ? l.link : null), l.adapter);
    expect(await other(MINI, 'session.list', {}, ctx)).toMatchObject({ ok: false, error: { code: 'internal' } });
  });
});

// P5 O7 M8 ("The sitting's failures"): the adapter's half of M8's rows (§U), the operations' receipts, the task list's and
// the unfollow's targets, and the send's uploads behind `rl2.upload-blocks`.
describe('the sitting’s failures (M8)', () => {
  it('builds the side question’s clear and Reload plugins as engine-host acts; an operation’s receipt is waited for across a reopening', async () => {
    const l = lab();
    const sub = await live(l);
    l.link.onAct = (act) => act.settle({ state: 'done', result: act.request.action === 'session.reloadPlugins' ? { opId: 'op-reload' } : {} });
    expect(await l.cmd('side.question.clear', { appSessionId: APP })).toEqual({ ok: true, value: {} });
    expect(await l.cmd('session.reloadPlugins', { appSessionId: APP })).toEqual({ ok: true, value: { opId: 'op-reload' } });
    expect(l.link.acts.map((a) => [a.request.action, a.request.executor, a.request.session])).toEqual([
      ['side.question.clear', 'engine-host', APP],
      ['session.reloadPlugins', 'engine-host', APP],
    ]);
    l.link.answers.set('session.operations', (input) => ({ ok: true, output: { outcomes: (input.opIds as string[]).map((opId) => ({ opId, pending: true })) } }));
    sub.sink.ended('behind');
    l.link.open()[0].sink.subbed('replay', { epoch: 'L1', seq: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.calls.filter((c) => c.name === 'session.operations').map((c) => c.input)).toEqual([{ appSessionId: APP, opIds: ['op-reload'] }]);
  });

  it('names the session a task list belongs to: the input’s, the page’s, else the open session whose list it is; none, refused here', async () => {
    const l = lab();
    const sub = await live(l);
    sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), taskListId: 'team/list' } });
    l.link.answers.set('fs.tasks', () => ({ ok: true, output: { tasks: [] } }));
    expect(await l.cmd('fs.tasks', { listId: 'team-list' })).toEqual({ ok: true, value: { tasks: [] } });
    expect(await l.cmdFrom('fs.tasks', { listId: 'other' }, 'app-2')).toEqual({ ok: true, value: { tasks: [] } });
    expect(await l.cmd('fs.tasks', { listId: 'other', appSessionId: 'app-3' })).toEqual({ ok: true, value: { tasks: [] } });
    expect(l.link.calls.filter((c) => c.name === 'fs.tasks').map((c) => c.input)).toEqual([
      { listId: 'team-list', appSessionId: APP },
      { listId: 'other', appSessionId: 'app-2' },
      { listId: 'other', appSessionId: 'app-3' },
    ]);
    expect(await l.cmd('fs.tasks', { listId: 'nobody-s' })).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'no-target' } } });
    expect(l.link.calls.filter((c) => c.name === 'fs.tasks')).toHaveLength(3);
  });

  it('sends an unfollow of a named agent, and turns the session-wide one into one per agent this device follows there, leaving other clients’ follows alone', async () => {
    const l = lab();
    l.link.answers.set('fs.agentEvents', () => ({ ok: true, output: { events: [], complete: true } }));
    l.link.answers.set('fs.unfollow', () => ({ ok: true, output: null }));
    for (const agentId of ['agent-1', 'agent-2']) expect(await l.cmd('fs.agentEvents', { appSessionId: APP, agentId })).toEqual({ ok: true, value: { events: [], complete: true } });
    await l.cmd('fs.agentEvents', { appSessionId: 'app-2', agentId: 'agent-9' }); // another session's
    expect(await l.cmd('fs.unfollow', { appSessionId: APP, agentId: 'agent-1' })).toEqual({ ok: true, value: undefined });
    expect(await l.cmd('fs.unfollow', { appSessionId: APP, agentId: null })).toEqual({ ok: true, value: undefined });
    expect(l.link.calls.filter((c) => c.name === 'fs.unfollow').map((c) => c.input)).toEqual([
      { appSessionId: APP, agentId: 'agent-1' },
      { appSessionId: APP, agentId: 'agent-2' },
    ]);
    // nothing followed there any more: the session-wide one has nothing to end, and sends nothing
    expect(await l.cmd('fs.unfollow', { appSessionId: APP, agentId: null })).toEqual({ ok: true, value: undefined });
    expect(l.link.calls.filter((c) => c.name === 'fs.unfollow')).toHaveLength(2);
    // an unfollow the machine refused is the answer, and its follow is kept for the next
    l.link.answers.set('fs.unfollow', () => ({ ok: false, error: { code: 'unavailable' } }));
    expect(await l.cmd('fs.unfollow', { appSessionId: 'app-2', agentId: null })).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    l.link.answers.set('fs.unfollow', () => ({ ok: true, output: null }));
    expect(await l.cmd('fs.unfollow', { appSessionId: 'app-2', agentId: null })).toEqual({ ok: true, value: undefined });
    expect(l.link.calls.filter((c) => c.name === 'fs.unfollow').map((c) => c.input).slice(2)).toEqual([
      { appSessionId: 'app-2', agentId: 'agent-9' },
      { appSessionId: 'app-2', agentId: 'agent-9' },
    ]);
  });

  // The remote drill-in (2026-11-06): `fs.agentEvents` takes no byte budget, so an agent's disk window past the channel's
  // bound is refused `too-large` after the machine took the follow's hold: the drill-in is told why in words, and the
  // follow is this device's to let go of as any other.
  it('answers an agent’s transcript too large for the channel with its words, and lets go of the follow the machine took', async () => {
    const l = lab();
    l.link.answers.set('fs.agentEvents', () => ({ ok: false, error: { code: 'too-large' } }));
    l.link.answers.set('fs.unfollow', () => ({ ok: true, output: null }));
    expect(await l.cmd('fs.agentEvents', { appSessionId: APP, agentId: 'agent-1' })).toMatchObject({ ok: false, error: { code: 'internal', message: AGENT_TOO_LARGE(l.link.name), issues: { refusal: 'too-large' } } });
    expect(await l.cmd('fs.unfollow', { appSessionId: APP, agentId: null })).toEqual({ ok: true, value: undefined });
    expect(l.link.calls.filter((c) => c.name === 'fs.unfollow').map((c) => c.input)).toEqual([{ appSessionId: APP, agentId: 'agent-1' }]);
  });

  it('lets a session-wide unfollow cover an agent read still out when it was made (the machine took its hold before answering)', async () => {
    const l = lab();
    let answer!: (value: unknown) => void;
    l.link.answers.set('fs.agentEvents', () => new Promise((resolve) => (answer = resolve)) as never);
    l.link.answers.set('fs.unfollow', () => ({ ok: true, output: null }));
    const reading = l.cmd('fs.agentEvents', { appSessionId: APP, agentId: 'agent-1' });
    await vi.advanceTimersByTimeAsync(0);
    const unfollowing = l.cmd('fs.unfollow', { appSessionId: APP, agentId: null });
    answer({ ok: true, output: { events: [], complete: true } });
    await Promise.all([reading, unfollowing]);
    expect(l.link.calls.filter((c) => c.name === 'fs.unfollow').map((c) => c.input)).toEqual([{ appSessionId: APP, agentId: 'agent-1' }]);
    // a read out that then failed is covered too: its hold may have been taken before it failed
    l.link.answers.set('fs.agentEvents', () => new Promise((resolve) => (answer = resolve)) as never);
    const failing = l.cmd('fs.agentEvents', { appSessionId: APP, agentId: 'agent-2' });
    await vi.advanceTimersByTimeAsync(0);
    const again = l.cmd('fs.unfollow', { appSessionId: APP, agentId: null });
    answer({ ok: false, error: { code: 'timeout' } });
    await Promise.all([failing, again]);
    expect(l.link.calls.filter((c) => c.name === 'fs.unfollow').map((c) => c.input).slice(1)).toEqual([{ appSessionId: APP, agentId: 'agent-2' }]);
  });

  it('sends a send’s uploads only to an endpoint that lists `rl2.upload-blocks`, and the mention alone to one that doesn’t', async () => {
    const l = lab();
    await live(l);
    l.link.onAct = settleWith({ state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q1' } });
    const send = { appSessionId: APP, content: 'read @.claude/desk-uploads/app-1/u.0.pdf', uploads: [{ uploadId: 'u.0.pdf', as: 'document' }] };
    await l.cmd('session.send', send);
    l.link.peers = ['rl2.executor.machine', 'rl2.upload-blocks'];
    await l.cmd('session.send', send);
    const sent = l.link.acts.map((a) => a.request);
    expect(sent[0]).toMatchObject({ args: { appSessionId: APP, content: send.content } });
    expect(sent[0].args).not.toHaveProperty('uploads');
    expect(sent[0].requires).toBeUndefined();
    expect(sent[1]).toMatchObject({ args: send, requires: 'rl2.upload-blocks' });
  });

  it('carries a send’s uploads made while no channel is current, for the channel it goes on to judge; one an older peer refuses as not offered goes again with the mention alone', async () => {
    const l = lab();
    await live(l);
    l.link.lose(); // within the grace: still `up`, no channel; the send waits under the link's hold
    const settles: Array<Parameters<FakeAct['settle']>[0]> = [{ state: 'refused', reason: 'not-offered' }, { state: 'done', result: { messageUuid: null, disposition: 'sent', queueId: 'q2' } }];
    l.link.onAct = (act) => {
      if (l.link.peerCapabilities() === null) l.link.relink(['rl2.executor.machine']); // the channel it goes on: an older peer
      act.settle(settles.shift()!);
    };
    const send = { appSessionId: APP, content: 'read @.claude/desk-uploads/app-1/u.0.pdf', uploads: [{ uploadId: 'u.0.pdf', as: 'document' }] };
    expect(await l.cmd('session.send', send)).toEqual({ ok: true, value: { messageUuid: null, disposition: 'sent', queueId: 'q2' } });
    const sent = l.link.acts.map((a) => a.request);
    expect(sent[0]).toMatchObject({ args: send, requires: 'rl2.upload-blocks' });
    expect(sent[1].args).toEqual({ appSessionId: APP, content: send.content });
    expect(sent[1].requires).toBeUndefined();
    expect(l.logs.some((line) => line.includes('rl2.upload-blocks'))).toBe(true);
  });

  it('words a send whose uploads the machine refused (`malformed`, no reason) as the attachment’s, for the composer to show', async () => {
    const l = lab();
    await live(l);
    l.link.peers = ['rl2.executor.machine', 'rl2.upload-blocks'];
    l.link.onAct = settleWith({ state: 'refused', reason: 'malformed' });
    const send = { appSessionId: APP, content: 'read it', uploads: [{ uploadId: 'u.0.pdf', as: 'document' }] };
    expect(await l.cmd('session.send', send)).toEqual({ ok: false, error: { code: 'invalid_input', message: REMOTE_UPLOAD_REFUSED_WORDS, issues: { refusal: 'malformed', uploads: 'refused' } } });
    // a send without uploads keeps the machine's word
    expect(await l.cmd('session.send', { appSessionId: APP, content: 'plain' })).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'malformed' } } });
  });
});

// P5 O7 M9 ("Remote setup"): the adapter's half of the setup rows (§U). The folder list and the trust read are the
// endpoint's `list` calls for the machine's owners, graded `spawn` in the registry, which `dispatchOverLink` refuses
// act-required before sending: they go by name (`callOverLink`).
describe('the remote setup (M9)', () => {
  it('sends the folder list and the trust read as calls by name, with no session, and answers what the machine said', async () => {
    const l = lab();
    const entries = [{ name: 'GitHub', path: '/Users/o/Developer/GitHub', protected: false }];
    l.link.answers.set('machine.folders.list', () => ({ ok: true, output: { entries, cursor: null } }));
    const trust = (directory: string) => ({ directory, trustKey: directory, keyKind: 'directory', configPath: '/Users/o/.claude.json', trusted: true, source: 'trustKey', isHome: false, found: [] });
    l.link.answers.set('session.trust.check', (input) => ({ ok: true, output: trust(String(input.directory)) }));
    expect(await l.cmd('machine.folders.list', { path: '~/Developer' })).toEqual({ ok: true, value: { entries, cursor: null } });
    expect(await l.cmd('session.trust.check', { directory: '/Users/o/Developer/GitHub/maws' })).toEqual({ ok: true, value: trust('/Users/o/Developer/GitHub/maws') });
    expect(l.link.calls.filter((c) => c.name !== 'session.get')).toEqual([
      { name: 'machine.folders.list', input: { path: '~/Developer' } },
      { name: 'session.trust.check', input: { directory: '/Users/o/Developer/GitHub/maws' } },
    ]);
    // the endpoint's refusal is the machine's word
    l.link.answers.set('machine.folders.list', () => ({ ok: false, error: { code: 'owners-only' } }));
    expect(await l.cmd('machine.folders.list', {})).toMatchObject({ ok: false, error: { code: 'internal', issues: { refusal: 'owners-only' } } });
    expect(l.base).toEqual([]);
  });
});

// The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §G, "Older peers"): a machine
// whose endpoint does not list `rl2.project-acts` in its RL2 handshake is sent none of `into`, `own`, `link`,
// `relocate`, `resolve` or `expect`: an older endpoint could drop a field it does not know and do a plain add unsaid.
// Each is refused here, before anything goes, `not-offered`, the refusal the page already reads for an older peer.
describe('the project acts (the project registry)', () => {
  const guarded: Array<[string, Record<string, unknown>]> = [
    ['session.projects.addFolder', { directory: '/srv/a', into: 'p-1' }],
    ['session.projects.addFolder', { directory: '/srv/a', own: true }],
    ['session.projects.link', { id: 'p-1', into: null }],
    ['session.projects.relocate', { id: 'p-1', directory: '/srv/b' }],
    ['session.projects.remove', { id: 'p-1', expect: { path: '/srv/a', project: 'q-1' } }],
    ['session.projects.resolve', { directory: '/srv/a' }],
  ];

  // Review 1, finding 7: the check at the command's start is not the last word. An act waiting on Touch ID or resent after
  // a reconnection carries the capability as `requires`, which the act table judges at each transmission; `resolve` goes
  // only on the channel it was checked against, and fails `offline` at that channel's end rather than going to the next.
  it('carry the capability to every send: the acts as `requires`, `resolve` bound to the channel it was checked on', async () => {
    const l = lab();
    l.link.relink(['rl2.executor.machine', 'rl2.project-acts']);
    l.link.onAct = settleWith({ state: 'done', result: null });
    for (const [name, input] of guarded.slice(0, 5)) await l.cmd(name, input);
    await l.cmd('session.projects.addFolder', { directory: '/srv/a' });
    expect(l.link.acts.map((a) => a.request.requires)).toEqual([...guarded.slice(0, 5).map(() => 'rl2.project-acts'), undefined]);
    l.link.answers.set('session.projects.resolve', () => new Promise<never>(() => {}));
    const resolving = l.cmd('session.projects.resolve', { directory: '/srv/a' });
    await vi.waitFor(() => expect(l.link.calls.filter((c) => c.name === 'session.projects.resolve')).toHaveLength(1));
    l.link.lose();
    expect(await resolving).toMatchObject({ ok: false });
    l.link.relink(['rl2.executor.machine']);
    expect(l.link.calls.filter((c) => c.name === 'session.projects.resolve')).toHaveLength(1);
  });

  it('are refused `not-offered`, unsent, to a peer that does not; a plain add, a remove with no expectation and a rename still go', async () => {
    const l = lab();
    l.link.onAct = settleWith({ state: 'done', result: null });
    for (const [name, input] of guarded) expect([name, await l.cmd(name, input)]).toMatchObject([name, { ok: false, error: { code: 'internal', issues: { refusal: 'not-offered' } } }]);
    expect(l.link.acts).toEqual([]);
    expect(l.link.calls.filter((c) => c.name === 'session.projects.resolve')).toEqual([]);
    await l.cmd('session.projects.addFolder', { directory: '/srv/a' });
    await l.cmd('session.projects.remove', { id: 'p-1' });
    await l.cmd('session.projects.update', { id: 'p-1', patch: { name: 'A' } });
    expect(l.link.acts.map((a) => a.request.action)).toEqual(['session.projects.addFolder', 'session.projects.remove', 'session.projects.update']);
  });
});

// The UX wave (U9, M1; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §1 and §3): the session
// acts go only to a machine whose endpoint lists `rl2.session-acts`. With a current channel that lacks it an act answers
// at once and nothing is sent; with no channel current it waits under the link's hold, carrying the capability as
// `requires` for the channel it goes on to judge. The machine acts work with no tab open and resume nothing; the two
// engine-host acts need the session's tab, and a pane's answer never resumes a session. A refused act says UC-7.5's
// sentence, its code in `issues.refusal`.
describe('the session acts (`rl2.session-acts`)', () => {
  const SESSION_ACTS = ['rl2.executor.machine', 'rl2.session-acts'];
  it('saves prompt history only over a current link to a machine that takes it, without a wake', async () => {
    const l = lab({ tabs: [] });
    const input = { appSessionId: APP, conversation: 'before-clear', display: 'sent', pastedContents: {} };
    const name = 'session.history.append';
    expect(l.adapter.handles(name)).toBe(true);
    l.link.relink(['rl2.executor.machine']);
    expect(await l.cmd(name, input)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    l.link.lose();
    expect(await l.cmd(name, input)).toMatchObject({ ok: false });
    expect(l.link.acts).toEqual([]);
    l.link.relink(['rl2.executor.machine', 'rl2.prompt-history']);
    l.link.onAct = settleWith({ state: 'done', result: null });
    await l.cmd(name, input);
    expect(l.link.acts.map((a) => a.request)).toMatchObject([{ action: name, args: input, executor: 'machine', atOnce: true, requires: 'rl2.prompt-history' }]);
  });

  const machineActs: Array<[string, Record<string, unknown>]> = [
    ['session.archive', { appSessionId: APP }],
    ['session.update', { appSessionId: APP, patch: { archived: false } }],
    ['session.rename', { appSessionId: APP, title: 'Loft notes' }],
    ['attention.acknowledge', { appSessionId: APP, attentionId: `${APP}:error:e1`, how: 'dismissed' }],
  ];

  it('build the machine acts with no session and no context, carrying the capability, on a session no tab holds, resuming nothing', async () => {
    const l = lab({ tabs: [] });
    l.link.relink(SESSION_ACTS);
    l.link.onAct = settleWith({ state: 'done', result: null });
    l.link.answers.set('session.list', () => ({ ok: true, output: { sessions: [], revision: 1 } }));
    for (const [name, input] of machineActs) await l.cmd(name, input);
    expect(l.link.acts.map((a) => a.request)).toEqual(machineActs.map(([action, args]) => ({ action, args, executor: 'machine', sendBy: expect.any(Number), requires: 'rl2.session-acts' })));
    expect(await l.cmd('session.list', { includeArchived: true })).toEqual({ ok: true, value: { sessions: [], revision: 1 } });
    expect(l.link.calls.filter((c) => c.name === 'session.list')).toEqual([{ name: 'session.list', input: { includeArchived: true } }]);
    expect(l.base).toEqual([]);
  });

  it('are sent nothing of to a peer whose handshake lacks the capability, answered at once in UC-7.5’s words', async () => {
    const l = lab();
    await live(l); // the peer lists rl2.executor.machine alone, as build F's
    l.link.answers.set('session.list', () => ({ ok: true, output: { sessions: [], revision: 1 } }));
    expect(await l.cmd('session.archive', { appSessionId: APP })).toEqual({ ok: false, error: { code: 'internal', message: 'Not archived: update MAWS on mini and try again', issues: { refusal: 'not-offered' } } });
    expect(await l.cmd('session.rename', { appSessionId: APP, title: 'Loft notes' })).toMatchObject({ ok: false, error: { message: 'Not renamed: update MAWS on mini and try again', issues: { refusal: 'not-offered' } } });
    expect(await l.cmd('attention.acknowledge', machineActs[3][1])).toMatchObject({ ok: false, error: { message: 'Not dismissed: update MAWS on mini and try again' } });
    for (const [name, input] of [['session.update', machineActs[1][1]], ['session.steer.cancel', { appSessionId: APP, messageUuid: 'm2' }], ['maws.pane.answer', { appSessionId: APP, requestId: 'req-1', result: { ok: false, error: 'closed' } }], ['session.list', { includeArchived: true }]] as const) {
      expect([name, await l.cmd(name, input)]).toMatchObject([name, { ok: false, error: { issues: { refusal: 'not-offered' } } }]);
    }
    expect(l.link.acts).toEqual([]);
    expect(l.link.calls.filter((c) => c.name === 'session.list')).toEqual([]);
  });

  it('wait under the link’s hold with no channel current, never answered `host_unavailable`, and end in the offline sentence', async () => {
    const l = lab({ tabs: [] });
    l.link.lose(); // still `up` for the grace: no channel current, no peer known
    l.link.onAct = (act) => act.move('waiting');
    const made = Date.now();
    const archiving = l.cmd('session.archive', { appSessionId: APP });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => a.request)).toEqual([{ action: 'session.archive', args: { appSessionId: APP }, executor: 'machine', sendBy: made + 60_000, requires: 'rl2.session-acts' }]);
    let answered = false;
    void archiving.then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(59_999);
    expect(answered).toBe(false);
    l.link.acts[0].settle({ state: 'refused', reason: 'offline' });
    expect(await archiving).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not archived: mini doesn’t answer', issues: { refusal: 'offline' } } });
  });
});

// The UX wave (U4b, M3; docs/doperpowers/plans/2026-11-15-ux-wave-U4b-composer-integrations.md, Interfaces C, D and G):
// Send now on a waiting message is an engine-host act on the open session behind `rl2.send-now`, never behind a send. It
// and taking a message back act on a live launch alone: with none, nothing is acquired and nothing is sent. An earlier
// engine host that lacks the handler refuses `unavailable` after the endpoint accepted the act, told apart from the
// endpoint's own `unavailable`, which comes in place of the acceptance.
describe('Send now (`rl2.send-now`), and the acts on a live launch alone', () => {
  const THIS_BUILD = ['rl2.executor.machine', 'rl2.session-acts', 'rl2.send-now'];
  const SEND_NOW = { appSessionId: APP, messageUuid: 'm2' };
  const DELIVERING = { state: 'done' as const, result: { outcome: 'delivering' } };
  /** The session placed by its record with no live launch (released). */
  async function released(l: ReturnType<typeof lab>) {
    await vi.advanceTimersByTimeAsync(0);
    l.link.open()[0].sink.ended('unavailable');
  }

  it('is taken by the adapter and built as an engine-host act on the open session, sealed for its live launch, carrying its capability', async () => {
    const l = lab();
    l.link.relink(THIS_BUILD);
    await live(l);
    expect(l.adapter.handles('session.steer.sendNow')).toBe(true);
    l.link.onAct = settleWith(DELIVERING);
    expect(await l.cmd('session.steer.sendNow', SEND_NOW)).toEqual({ ok: true, value: { outcome: 'delivering' } });
    expect(l.link.acts.map((a) => a.request)).toEqual([
      { action: 'session.steer.sendNow', session: APP, context: { lane: 'B', launchId: 'L1', engineSessionId: `eng-${APP}` }, args: SEND_NOW, executor: 'engine-host', sendBy: expect.any(Number), requires: 'rl2.send-now' },
    ]);
    expect(l.base).toEqual([]);
  });

  it('acquires nothing and sends nothing for a session with no live launch, Send now and a take-back alike', async () => {
    const l = lab();
    l.link.relink(THIS_BUILD);
    await released(l);
    l.link.onAct = settleWith({ state: 'done', result: { status: 'ready', appSessionId: APP, launched: true, joined: false } });
    expect(await l.cmd('session.steer.sendNow', SEND_NOW)).toEqual({ ok: false, error: { code: 'internal', message: 'Not sent now: the session isn’t running on mini', issues: { refusal: 'not-live' } } });
    expect(await l.cmd('session.steer.cancel', SEND_NOW)).toEqual({ ok: false, error: { code: 'internal', message: 'Not taken back: the session isn’t running on mini', issues: { refusal: 'not-live' } } });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts).toEqual([]); // no `session.acquire`
  });

  it('tells an earlier engine host’s `unavailable` after the acceptance from the endpoint’s own in its place', async () => {
    const l = lab();
    l.link.relink(THIS_BUILD);
    await live(l);
    l.link.onAct = (act) => {
      act.move('accepted'); // the endpoint's `ack`
      act.settle({ state: 'refused', reason: 'unavailable' }); // then the host's outcome
    };
    expect(await l.cmd('session.steer.sendNow', SEND_NOW)).toEqual({
      ok: false,
      error: { code: 'internal', message: 'Not sent now: the engine host on mini is finishing an update; this works once it has handed the session over', issues: { refusal: 'host-older' } },
    });
    l.link.onAct = settleWith({ state: 'refused', reason: 'unavailable' }); // the endpoint's own refusal, never accepted
    expect(await l.cmd('session.steer.sendNow', SEND_NOW)).toEqual({ ok: false, error: { code: 'host_unavailable', message: 'Not sent now: mini is busy; try again in a moment', issues: { refusal: 'unavailable' } } });
    l.link.onAct = (act) => {
      act.move('accepted');
      act.settle({ state: 'refused', reason: 'unavailable' });
    };
    expect(await l.cmd('session.steer.cancel', SEND_NOW), 'another act keeps the busy words').toMatchObject({ ok: false, error: { message: 'Not taken back: mini is busy; try again in a moment' } });
  });
});

it('names the host finishing its update when the endpoint accepted a note but would not hand it on', async () => {
  const l = lab();
  l.link.relink(['rl2.composer-acts']);
  await live(l);
  l.link.onAct = (act) => {
    act.move('accepted');
    act.settle({ state: 'refused', reason: 'unavailable' });
  };
  expect(await l.cmd('session.memoryAppend', { appSessionId: APP, text: 'abc', target: { kind: 'project', path: null } })).toMatchObject({
    ok: false, error: { message: expect.stringContaining('engine host on mini is finishing an update'), issues: { refusal: 'host-older' } },
  });
});

it('a shell command leaves on its own channel, once, and a lost answer stays unknown', async () => {
  const l = lab();
  l.link.relink(['rl2.composer-acts']);
  await live(l);
  l.link.onAct = settleWith({ state: 'unknown', reason: 'closed' });
  const result = await l.cmd('session.bash', { appSessionId: APP, command: 'pwd' });
  expect(l.link.acts.map((a) => a.request)).toMatchObject([{ action: 'session.bash', atOnce: true, requires: 'rl2.composer-acts', context: { launchId: 'L1' } }]);
  expect(result).toMatchObject({ ok: false, error: { message: expect.stringMatching(/whether.*ran/) } });
});

it('a Space still being confirmed is followed to its end without another write', async () => {
  const l = lab();
  l.link.relink(['rl2.spaces']);
  const creating = l.cmd('spaces.create', { name: 'Atlas' });
  await vi.advanceTimersByTimeAsync(60_000);
  const answer = await creating as unknown as { error: { issues: { pending: string } } };
  expect(answer.error.issues.pending).toEqual(expect.any(String));
  const space = { id: '10000000-0000-4000-8000-000000000000', name: 'Atlas', createdAt: 0 };
  l.link.acts[0].settle({ state: 'done', result: { space } });
  expect(await l.adapter.outcome(answer.error.issues.pending)).toEqual({ ok: true, value: { space } });
  expect(l.link.acts).toHaveLength(1);
});

it('sends changes to a Space and a chat’s mod only now, each under its own offer and ledger', async () => {
  const l = lab();
  l.link.relink([]);
  await live(l);
  const args = { appSessionId: APP, id: 'maws.to-human', value: 'off' };
  expect(await l.cmd('spaces.create', { name: 'Notes' })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
  expect(await l.cmd('mods.setSessionOverride', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
  expect(l.link.acts).toHaveLength(0);
  l.link.relink(['rl2.spaces', 'rl2.chat-mod']);
  l.link.onAct = settleWith({ state: 'done', result: null });
  await l.cmd('spaces.create', { name: 'Notes' });
  await l.cmd('mods.setSessionOverride', args);
  expect(l.link.acts.map(a => a.request)).toMatchObject([
    { action: 'spaces.create', atOnce: true, stepUp: 'required', executor: 'engine-host', requires: 'rl2.spaces' },
    { action: 'mods.setSessionOverride', session: APP, context: { lane: 'B', launchId: 'L1', engineSessionId: `eng-${APP}` }, args, executor: 'machine', atOnce: true, requires: 'rl2.chat-mod' },
  ]);
});

// RW10 G10: what `rl2.run-acts` opens
describe('a word to an agent, Fast, Reload skills and a plan’s next mode (`rl2.run-acts`)', () => {
  const ACTS: Array<[string, Record<string, unknown>]> = [['session.tellAgent', { agentId: 'a1', text: 'also the tests' }], ['session.applyFlagSettings', { settings: { fastMode: true } }], ['session.reloadSkills', {}]];

  it.each(ACTS)('%s goes to the session’s live launch, carrying its capability, and says so of a machine too old for it', async (name, args) => {
    const l = lab();
    l.link.relink(['rl2.run-acts']);
    await live(l);
    l.link.onAct = settleWith({ state: 'done', result: null });
    await l.cmd(name, { appSessionId: APP, ...args });
    expect(l.link.acts.map((a) => a.request)).toEqual([{ action: name, session: APP, context: { lane: 'B', launchId: 'L1', engineSessionId: `eng-${APP}` }, args: { appSessionId: APP, ...args }, executor: 'engine-host', sendBy: expect.any(Number), requires: 'rl2.run-acts' }]);
    l.link.onAct = settleWith({ state: 'refused', reason: 'not-offered' });
    expect(await l.cmd(name, { appSessionId: APP, ...args })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/^Not (sent|changed|reloaded): update MAWS on mini and try again$/) } });
  });

  it('delivers a late warning when the folder reached the engine but not the record', async () => {
    const l = lab();
    l.link.relink(['rl2.add-directory']);
    await live(l);
    const adding = l.cmd('session.addDirectory', { appSessionId: APP, directory: '/extra' });
    await vi.advanceTimersByTimeAsync(60_000);
    const answered = (await adding) as unknown as { error: { issues: { pending: string } } };
    expect(answered.error.issues.pending).toEqual(expect.any(String));
    l.link.acts[0].settle({ state: 'done', result: { saved: false } });
    expect(await l.adapter.outcome(answered.error.issues.pending)).toEqual({ ok: true, value: { saved: false } });
    expect(l.link.acts).toHaveLength(1);
  });

  it('a word to an agent still out at the pending bound is being checked on, and its end is had by its name', async () => {
    const l = lab();
    l.link.relink(['rl2.run-acts']);
    await live(l);
    const telling = l.cmd('session.tellAgent', { appSessionId: APP, agentId: 'a1', text: 'also the tests' });
    await vi.advanceTimersByTimeAsync(60_000);
    const answered = (await telling) as unknown as { error: { issues: { pending: string } } };
    expect(answered.error.issues.pending).toEqual(expect.any(String));
    l.link.acts[0].settle({ state: 'done', result: { delivered: true } });
    expect(await l.adapter.outcome(answered.error.issues.pending)).toEqual({ ok: true, value: { delivered: true } });
    expect(l.link.acts).toHaveLength(1);
  });

  it('Fast refused for its grade names who may write there, not its owners', async () => {
    const l = lab();
    l.link.relink(['rl2.run-acts']);
    await live(l);
    l.link.onAct = settleWith({ state: 'refused', reason: 'grade' });
    const refused = await l.cmd('session.applyFlagSettings', { appSessionId: APP, settings: { fastMode: true } });
    expect(refused.ok ? '' : refused.error.message).toMatch(/^Not changed: /);
    expect(refused.ok ? '' : refused.error.message).not.toContain('owners');
  });

  describe('a plan’s answer', () => {
    const args = (more: Record<string, unknown>) => ({ appSessionId: APP, requestId: 'req-1', presentedEventId: permission.id, answer: { kind: 'plan', outcome: 'implement', feedback: null, ...more } });
    const open = async (...lists: string[]) => {
      const l = lab();
      l.link.relink(['rl2.request-bound-answer', 'rl2.pressed-wakes', ...lists]);
      await live(l);
      l.link.onAct = settleWith({ state: 'done', result: { outcome: 'delivered' } });
      return l;
    };

    it('naming the mode after it goes only to a machine that applies one', async () => {
      const older = await open();
      expect(await older.cmd('session.answer', args({ mode: 'acceptEdits' }))).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
      expect(older.link.acts).toEqual([]);
      expect(await older.cmd('session.answer', args({}))).toMatchObject({ ok: true });
      const l = await open('rl2.run-acts');
      expect(await l.cmd('session.answer', args({ mode: 'acceptEdits' }))).toMatchObject({ ok: true });
      expect(l.link.acts[0].request).toMatchObject({ args: { answer: { mode: 'acceptEdits' } }, requires: 'rl2.run-acts' });
    });

    it('refused for its grade says whose it is, where it names a mode or clears the conversation', async () => {
      const l = await open('rl2.run-acts');
      l.link.onAct = settleWith({ state: 'refused', reason: 'grade' });
      for (const more of [{ mode: 'acceptEdits' }, { outcome: 'clear_and_implement' }]) {
        expect(await l.cmd('session.answer', args(more))).toEqual({ ok: false, error: { code: 'internal', message: 'Not answered: only the session’s owners can do that', issues: { refusal: 'grade' } } });
      }
      const plain = await l.cmd('session.answer', args({}));
      expect(plain).toMatchObject({ ok: false, error: { issues: { refusal: 'grade' } } });
      expect(plain.ok ? '' : plain.error.message).not.toContain('owners');
    });
  });
});

// The UX wave U5b-2 (M8; docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md §D, decision 14): the
// branch read, the commit read and the working-tree read go only on a channel whose capabilities were read and list
// `rl2.git-reads`, each naming the session it is made for, which the endpoint's checkout rule bounds it by. While no
// channel's capabilities are known a read is refused at once, never held for the next channel; a channel that ends under
// a read fails it, never resent to the next channel's peer. The router here is the composition root's: what the adapter
// doesn't take goes by the manager's path, `dispatchOverLink` on the same link, where nothing reads REMOTE_NEEDS.
describe('the git reads (`rl2.git-reads`)', () => {
  const SERVES = ['rl2.executor.machine', 'rl2.call-session', 'rl2.git-reads'];
  const OLDER = ['rl2.executor.machine', 'rl2.call-session']; // an endpoint of a build before the reads
  const HASH = 'a'.repeat(40);
  const commit = { sha: HASH, shortSha: 'aaaaaaa', author: 'Ada', authoredAt: '2026-11-15T00:00:00.000Z', subject: 'Add the parser', parents: [] };
  const READS: Array<[CommandName, Record<string, unknown>, unknown]> = [
    ['git.branchCommits', { directory: `/work/${APP}`, limit: 50 }, { base: null, upstream: null, commits: [], counts: null, behind: null }],
    ['git.commitDiff', { directory: `/work/${APP}`, commit: HASH }, { commit, onHead: true, patch: '', files: [] }],
    ['git.changesSince', { directory: `/work/${APP}`, against: HASH }, { patch: '', files: [], untracked: [] }],
  ];
  const readCalls = (l: ReturnType<typeof lab>) => l.link.calls.filter((c) => c.name.startsWith('git.'));
  /** The router over the manager's path, each read made from the session's tab (the envelope's session). */
  function routed(l: ReturnType<typeof lab>) {
    const route = routeLaneB((_machine, name, input, ctx) => dispatchOverLink(l.link, name, input, ctx.session), (m) => (m === MINI ? l.link : null), l.adapter);
    return (name: CommandName, input: unknown) => route(MINI, name, input, { client: endableClientRef('page-1'), target: MINI, session: APP as AppSessionId });
  }

  it('go as calls to a peer that lists the capability, each naming the session it is made for', async () => {
    const l = lab({ tabs: [] });
    l.link.relink(SERVES);
    for (const [name, input, output] of READS) {
      l.link.answers.set(name, () => ({ ok: true, output }));
      expect([name, await l.cmdFrom(name, input, APP)]).toEqual([name, { ok: true, value: output }]);
    }
    expect(readCalls(l)).toEqual(READS.map(([name, input]) => ({ name, input, session: { lane: 'B', id: APP } })));
    expect(l.base).toEqual([]);
  });

  it('are refused `host_unavailable` while the link’s capabilities are unknown, and an older peer connecting next is sent nothing', async () => {
    const l = lab({ tabs: [] });
    const read = routed(l);
    for (const [name, , output] of READS) l.link.answers.set(name, () => ({ ok: true, output }));
    l.link.lose(); // still `up` for the grace: no channel current, no peer known
    for (const [name, input] of READS) expect([name, await read(name, input)]).toEqual([name, { ok: false, error: { code: 'host_unavailable', message: `${name}: machine mini is not reachable` } }]);
    l.link.relink(OLDER);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(readCalls(l)).toEqual([]);
  });
});

// The UX wave (U9, M2; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md, Interfaces §1, M2's Decisions): a
// fork in place is a `machine` act, signed before its first copy goes, carrying the capability, made from a tab or with
// none, and not through the spawn table: two forks from one tab are two forks. Its answer is waited for within the fork's
// command budget on the machine, past the pending bound; a machine's `ceiling` refusal of it names the mode it refused.
describe('a remote deletion', () => {
  it('allows a full worktree scan, then asks for the same removal’s late answer instead of sending it twice', async () => {
    const l = lab({ tabs: [] });
    const shown = { conversation: 'c', path: '/checkout', branch: 'topic', head: 'abc', dirty: 1, ignored: 0, unpushed: 1, other: 0, running: 0, terminals: 0, locked: false, stamp: 'a'.repeat(64) };
    const request = { appSessionId: APP, shown, discard: true };
    const call = vi.spyOn(l.link, 'call');
    l.link.relink(['rl2.executor.machine']);
    expect(await l.cmd('session.worktree.preview', { appSessionId: APP })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(await l.cmd('session.worktree.remove', request)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/update MAWS on mini/i) } });
    expect(call).not.toHaveBeenCalled();
    expect(l.link.acts).toHaveLength(0);
    l.link.relink(['rl2.executor.machine', 'rl2.remove-worktree']);
    Object.assign(l.link, { budgets: { 'session.worktree.preview': 140_000, 'session.worktree.remove': 200_000 } });
    l.link.answers.set('session.worktree.preview', () => ({ ok: true, output: shown }));
    expect(await l.cmd('session.worktree.preview', { appSessionId: APP })).toEqual({ ok: true, value: shown });
    expect(call).toHaveBeenCalledWith('session.worktree.preview', { appSessionId: APP }, { timeoutMs: 141_000, oneChannel: true });
    l.link.onAct = (act) => act.move('accepted');
    const removing = l.cmd('session.worktree.remove', request);
    let answered = false;
    void removing.then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(200_000);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(61_000);
    const late = await removing;
    expect(late).toMatchObject({ ok: false, error: { issues: { pending: expect.any(String) } } });
    const end = l.adapter.outcome((late as unknown as { error: { issues: { pending: string } } }).error.issues.pending);
    l.link.acts[0].settle({ state: 'done', result: { removed: true } });
    expect(await end).toEqual({ ok: true, value: { removed: true } });
    expect(l.link.acts.map((a) => a.request)).toMatchObject([{ action: 'session.worktree.remove', args: request, requires: 'rl2.remove-worktree', atOnce: true, executor: 'machine' }]);
  });

  it('goes at once, with the preview intact, or not at all on an older machine', async () => {
    const l = lab({ tabs: [] });
    const request = { appSessionId: APP, stopIfLive: true, shown: { conversation: 'c', launch: 'l' } };
    l.link.relink(['rl2.executor.machine']);
    expect(await l.cmd('session.delete', request)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/update MAWS on mini/i) } });
    expect(l.link.acts).toHaveLength(0);
    l.link.relink(['rl2.executor.machine', 'rl2.delete-conversation']);
    l.link.onAct = settleWith({ state: 'done', result: { status: 'deleted', trashed: [] } });
    expect(await l.cmd('session.delete', request)).toMatchObject({ ok: true });
    expect(l.link.acts.map((a) => a.request)).toMatchObject([{ action: 'session.delete', args: request, requires: 'rl2.delete-conversation', atOnce: true, executor: 'machine' }]);
  });
});

describe('the fork (`rl2.session-acts`)', () => {
  const SESSION_ACTS = ['rl2.executor.machine', 'rl2.session-acts'];
  const FORK = { appSessionId: APP, target: { kind: 'inPlace' }, message: { content: 'go on', display: 'go on' }, rewindTo: 'u-1' };
  const STARTING = { status: 'starting', appSessionId: 'fork-1' };

  it('is a `machine` act on the machine, stepped up before it goes, carrying the capability, on a session no tab holds', async () => {
    const l = lab({ tabs: [] });
    l.link.relink(SESSION_ACTS);
    l.link.onAct = settleWith({ state: 'done', result: STARTING });
    expect(l.adapter.handles('session.fork')).toBe(true);
    expect(await l.cmd('session.fork', FORK)).toEqual({ ok: true, value: STARTING });
    expect(l.link.acts.map((a) => a.request)).toEqual([{ action: 'session.fork', args: FORK, executor: 'machine', sendBy: expect.any(Number), stepUp: 'required', requires: 'rl2.session-acts' }]);
    expect(l.base).toEqual([]);
  });

  it('sends a worktree target only to an endpoint that takes it, as one signed fork', async () => {
    const l = lab({ tabs: [] });
    const request = { ...FORK, message: null, rewindTo: null, target: { kind: 'newWorktree', name: 'copy', branch: { kind: 'existing', name: 'topic' } } };
    l.link.onAct = settleWith({ state: 'done', result: STARTING });
    l.link.relink(SESSION_ACTS);
    expect(await l.cmd('session.fork', request)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/update MAWS on mini/i) } });
    expect(l.link.acts).toHaveLength(0);
    l.link.relink([...SESSION_ACTS, 'rl2.worktree-fork']);
    expect(await l.cmd('session.fork', request)).toEqual({ ok: true, value: STARTING });
    expect(l.link.acts.map((a) => a.request)).toMatchObject([{ action: 'session.fork', args: request, executor: 'machine', stepUp: 'required', requires: 'rl2.worktree-fork' }]);
  });

  it('waits for its answer within the fork’s budget past the pending bound, where another act reads pending', async () => {
    const l = lab({ tabs: [] });
    l.link.relink(SESSION_ACTS);
    Object.assign(l.link, { budgets: { 'session.fork': 30_000 } });
    l.link.onAct = (act) => act.move('accepted');
    const forking = l.cmd('session.fork', FORK);
    let answered = false;
    void forking.then(() => (answered = true));
    await vi.advanceTimersByTimeAsync(60_000 + 30_000); // the pending bound and the budget, short of the round trip's margin
    expect(answered).toBe(false);
    l.link.acts[0].settle({ state: 'done', result: STARTING });
    expect(await forking).toEqual({ ok: true, value: STARTING });

    const late = l.cmd('session.fork', FORK);
    await vi.advanceTimersByTimeAsync(60_000 + 31_000);
    expect(await late).toEqual({ ok: false, error: { code: 'timeout', message: 'mini hasn’t confirmed this yet' } });
  });

  it('words a `ceiling` failure by the mode the machine refused', async () => {
    const l = lab({ tabs: [] });
    l.link.relink(SESSION_ACTS);
    l.link.onAct = settleWith({ state: 'failed', error: { code: 'internal', message: 'the source’s permission mode bypassPermissions is above this machine’s ceiling', issues: { refusal: 'ceiling', mode: 'bypassPermissions' } } });
    expect(await l.cmd('session.fork', FORK)).toEqual({ ok: false, error: { code: 'internal', message: 'Not forked: mini doesn’t start sessions in bypassPermissions from another machine', issues: { refusal: 'ceiling' } } });
  });
});

// RW10 G10, P4: a side thread is one operation, on the channel it was pressed on or not at all, and its comments' pictures
// go in it as their bytes: nothing this Mac's disk names crosses.
describe('the side thread (`rl2.side-threads`)', () => {
  const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const THREADS = ['rl2.executor.machine', 'rl2.side-threads'];
  const STARTING = { status: 'starting', appSessionId: 'thread-1' };
  const BTW = { appSessionId: APP, from: { kind: 'btw', exchanges: [{ id: 'q1', question: 'Why?', answer: 'Because.' }], text: null } };
  const anchor = (path?: string) => ({ kind: 'browser-element', locator: '#save', label: 'button “Save”', ...(path !== undefined && { screenshot: { path, width: 1, height: 1 } }) });
  let userData: ReturnType<typeof tempDir>;
  beforeEach(() => void (userData = tempDir('maws-user-data-')));
  afterEach(() => userData.dispose());
  const crop = (name: string, bytes: Buffer = PNG) => {
    writeFileSync(join(userData.path, name), bytes);
    return join(userData.path, name);
  };
  const comment = (path: string | null, text = 'Primary, please.') => ({ anchor: anchor(path ?? undefined), text, screenshot: path === null ? null : { path, width: 1, height: 1 } });
  const open = (...comments: ReturnType<typeof comment>[]) => ({ appSessionId: APP, from: { kind: 'comment', ...comments[0]!, ...(comments.length > 1 && { more: comments.slice(1) }) } });
  const threads = () => {
    const l = lab({ tabs: [APP], pictures: userData.path });
    l.link.relink(THREADS);
    return l;
  };

  it('goes at once, stepped up, each screenshot as its bytes and no path of this Mac’s', async () => {
    const l = threads();
    l.link.onAct = settleWith({ state: 'done', result: STARTING });
    expect(await l.cmd('side.thread.open', open(comment(crop('a.png')), comment(null, 'Grey.'), comment(crop('c.png'), 'Wider.')))).toEqual({ ok: true, value: STARTING });
    const picture = { mediaType: 'image/png', data: PNG.toString('base64') };
    const there = (text: string, seen: boolean) => ({ anchor: anchor(), text, screenshot: null, ...(seen && { picture }) });
    const args = { appSessionId: APP, from: { kind: 'comment', ...there('Primary, please.', true), more: [there('Grey.', false), there('Wider.', true)] } };
    expect(l.link.acts.map((a) => a.request)).toEqual([{ action: 'side.thread.open', args, executor: 'machine', sendBy: expect.any(Number), atOnce: true, stepUp: 'required', requires: 'rl2.side-threads' }]);
    expect(JSON.stringify(l.link.acts[0]!.request)).not.toContain(userData.path);
    expect(l.base).toEqual([]);
  });

  it('sends nothing for a picture that can’t be read here, or for pictures too large to go together', async () => {
    const l = threads();
    expect(await l.cmd('side.thread.open', open(comment(null), comment('/etc/hosts')))).toMatchObject({ ok: false, error: { code: 'invalid_input', message: 'screenshot: not under an allowed root', issues: [{ path: ['from', 'more', 0, 'screenshot'] }] } });
    const large = crop('large.png', Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]));
    expect(await l.cmd('side.thread.open', open(comment(large), comment(large)))).toMatchObject({ ok: false, error: { code: 'invalid_input', message: PICTURES_TOO_LARGE } });
    expect(l.link.acts).toEqual([]);
  });

  it('goes on the connection it was pressed on, or not at all: one lost while the pictures are read starts nothing on the next', async () => {
    const l = threads();
    const opening = l.cmd('side.thread.open', open(comment(crop('a.png'))));
    l.link.lose();
    l.link.relink(THREADS);
    expect(await opening).toMatchObject({ ok: false, error: { issues: { refusal: 'offline' } } });
    l.link.lose();
    expect(await l.cmd('side.thread.open', BTW)).toMatchObject({ ok: false, error: { issues: { refusal: 'offline' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('is answered at the bound with the name its end is asked by, and the end is that one operation’s', async () => {
    const l = threads();
    l.link.onAct = (act) => act.move('accepted');
    const opening = l.cmd('side.thread.open', BTW);
    await vi.advanceTimersByTimeAsync(60_000);
    const pending = (await opening) as { error: { issues: { pending: string } } };
    expect(pending).toMatchObject({ ok: false, error: { code: 'timeout' } });
    const end = l.adapter.outcome(pending.error.issues.pending);
    l.link.acts[0]!.settle({ state: 'done', result: STARTING });
    expect(await end).toEqual({ ok: true, value: STARTING });
    expect(l.link.acts).toHaveLength(1);
  });

  it('is refused by an older machine before anything goes', async () => {
    const l = threads();
    l.link.relink(['rl2.executor.machine', 'rl2.session-acts']);
    expect(await l.cmd('side.thread.open', BTW)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('draws the comment’s picture from this Mac, whether or not the machine is there', async () => {
    const l = threads();
    l.link.lose();
    const preview = (path: string) => l.cmd('side.screenshot.preview', { appSessionId: APP, screenshot: { path, width: 1, height: 1 } });
    expect(await preview(crop('a.png'))).toEqual({ ok: true, value: { dataUrl: `data:image/png;base64,${PNG.toString('base64')}` } });
    expect(await preview('/etc/hosts')).toMatchObject({ ok: false, error: { code: 'invalid_input' } });
    expect(l.base).toEqual([]);
  });
});

// P5 O15 M2b (the panel's finding 2): the adapter keeps each session's count of its stream's answers, so a record made
// again for a new link object goes on from it, and a page's armed `answer.n` is passed by the new record's first answer
describe('the stream’s answer across records', () => {
  it('a record made again for a new link object continues the session’s count', async () => {
    const l = lab();
    await live(l);
    const said = () => l.of('remote.session').filter((s) => s.address === APP).at(-1)?.answer;
    expect(said()).toEqual({ n: 1, mode: 'snapshot' });
    const next = new FakeLink();
    next.answers.set('session.get', (input) => ({ ok: true, output: record(String(input.appSessionId)) }));
    l.setLinks(new Map([[MINI, next]]));
    await vi.advanceTimersByTimeAsync(0);
    const sub = next.open().find((s) => s.request.session?.id === APP)!;
    sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    expect(said()).toEqual({ n: 2, mode: 'snapshot' });
    l.adapter.stop();
  });
});

// RW4: a session's newest history the link failed to carry while it still reads up is the machine's owner's to ask again,
// so the window asks once; the machine's own refusal is its answer.
describe('a history read the link failed to carry', () => {
  const read = { appSessionId: APP, afterSeq: null, limit: null };
  const unreachable: CallResult = { ok: false, error: { code: 'offline' } };
  const reads = (l: ReturnType<typeof lab>) => l.link.calls.filter((c) => c.name === 'session.events').length;

  it.each([
    ['at a probe the link answers', (l: ReturnType<typeof lab>) => l.link.probed()],
    ['on the next channel', (l: ReturnType<typeof lab>) => (l.link.lose(), l.link.relink())],
    ['on its backoff', () => vi.advanceTimersByTimeAsync(1_000)],
  ])('is read again %s', async (_, sign) => {
    const l = lab();
    await live(l);
    const answers: CallResult[] = [unreachable, { ok: true, output: { events: [], lastSeq: 0, complete: true } }];
    l.link.answers.set('session.events', () => answers.shift()!);
    const answer = l.cmd('session.events', read);
    await vi.advanceTimersByTimeAsync(0);
    expect(reads(l)).toBe(1);
    await sign(l);
    expect(await answer).toMatchObject({ ok: true });
    expect(reads(l)).toBe(2);
  });

  it('is not made again once its tab let the session go, and one the loss cut short in an opening’s refusal is answered as the loss', async () => {
    const l = lab();
    await live(l);
    l.link.answers.set('session.events', () => unreachable);
    const closed = l.cmd('session.events', read);
    l.setTabs();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await closed).toMatchObject({ ok: false });
    expect(reads(l)).toBeLessThan(6);
    const before = reads(l);
    l.setTabs(APP);
    await vi.advanceTimersByTimeAsync(0);
    l.link.answers.set('session.events', () => ({ ok: false, error: { code: 'grade' } }));
    const opening = l.cmd('session.events', read);
    await vi.advanceTimersByTimeAsync(0);
    l.link.set('down');
    expect(await opening).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    expect(reads(l)).toBe(before + 1);
  });

  it('answers at once when the link goes down or the machine refuses, and asks nothing more', async () => {
    const l = lab();
    await live(l);
    l.link.answers.set('session.events', () => unreachable);
    const lost = l.cmd('session.events', read);
    await vi.advanceTimersByTimeAsync(0);
    l.link.set('down');
    expect(await lost).toMatchObject({ ok: false, error: { code: 'host_unavailable' } });
    l.link.set('up');
    l.link.answers.set('session.events', () => ({ ok: false, error: { code: 'internal' } }));
    expect(await l.cmd('session.events', read)).toMatchObject({ ok: false, error: { code: 'internal' } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(reads(l)).toBe(2);
  });
});

// The UX wave (U6f, M2 and M3; docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §C, "The
// capability"; §D): the four acts on a file outside a session's folders are `machine` acts the adapter carries, each only
// to a peer whose handshake lists `rl2.outside-files` and carrying it as `requires`, and only for a person the roster says
// owns the machine; a peer that does not list it is sent nothing. Their order, pages and words are
// ./remote-outside-files.test.ts's.
describe('the outside acts (`rl2.outside-files`)', () => {
  const SERVES = ['rl2.executor.machine', 'rl2.session-acts', 'rl2.git-reads', 'rl2.outside-files'];
  const ACTS: Array<[string, Record<string, unknown>, unknown]> = [
    ['files.readOutside', { appSessionId: APP, path: '/srv/elsewhere/notes.txt' }, { encoding: 'utf8', content: 'an invented line\n', bytes: 17, offset: 0, length: 17, truncated: false, mime: 'text/plain', hash: null, utf8: null, named: true, outside: { real: '/srv/elsewhere/notes.txt', writable: true } }],
    ['files.listOutside', { appSessionId: APP, path: '/srv/elsewhere' }, { status: 'listed', path: '/srv/elsewhere', parent: '/srv', home: '/home/someone', entries: [], cursor: null }],
    ['files.chooseOutside', { appSessionId: APP, path: '/srv/elsewhere/notes.txt' }, { status: 'granted', path: '/srv/elsewhere/notes.txt' }],
    ['files.writeOutside', { appSessionId: APP, path: '/srv/elsewhere/notes.txt', content: 'an invented line\n', expectedHash: 'a'.repeat(64), real: '/srv/elsewhere/notes.txt' }, { status: 'ok', hash: 'b'.repeat(64) }],
  ];

  it('go as `machine` acts carrying the capability to a peer that lists it, for an owner, on a session no tab holds', async () => {
    const l = lab({ tabs: [], owns: true });
    l.link.relink(SERVES);
    l.link.onAct = (act) => act.settle({ state: 'done', result: ACTS.find(([name]) => name === act.request.action)![2] });
    for (const [name, input, output] of ACTS) expect([name, await l.cmd(name, input)]).toEqual([name, { ok: true, value: output }]);
    // M3: the read in pages on one channel (decision 4), the listing and the choice on one channel; the save goes at once or not at all (RW9 F3), and one that went is asked about on any
    const shapes: Record<string, Record<string, unknown>> = { 'files.readOutside': { oneChannel: true }, 'files.listOutside': { oneChannel: true }, 'files.chooseOutside': { oneChannel: true }, 'files.writeOutside': { atOnce: true } };
    const pageOf = (action: string, args: Record<string, unknown>) => (action === 'files.readOutside' ? { ...args, offset: 0, length: 256 * 1024 } : args);
    expect(l.link.acts.map((a) => a.request)).toEqual(ACTS.map(([action, args]) => ({ action, args: pageOf(action, args), executor: 'machine', sendBy: expect.any(Number), requires: 'rl2.outside-files', ...shapes[action] })));
    expect(l.base).toEqual([]);
  });

  it('are refused `owners-only`, unsent, where the roster does not say the person owns the machine (R10)', async () => {
    for (const owns of [false, null, undefined]) {
      const l = lab({ tabs: [], ...(owns !== undefined && { owns }) });
      l.link.relink(SERVES);
      for (const [name, input] of ACTS) expect([owns, name, await l.cmd(name, input)]).toMatchObject([owns, name, { ok: false, error: { code: 'internal', issues: { refusal: 'owners-only' } } }]);
      expect(l.link.acts).toEqual([]);
    }
  });
});

// RW1 delayed approval: the event in the original card is the subject. A replacement can reuse both
// the request id and all the input that the request digest covers.
describe('a remote answer to the presented request', () => {
  const bound = 'rl2.request-bound-answer';
  const args = { appSessionId: APP, requestId: 'req-1', answer: { kind: 'permission', decision: 'allow', scope: 'once' }, presentedEventId: permission.id };
  const delivered = { state: 'done' as const, result: { outcome: 'delivered' } };
  const open = async () => {
    const l = lab();
    l.link.peers.push(bound);
    const sub = await live(l);
    l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: permission } }));
    l.link.onAct = settleWith(delivered);
    return { ...l, sub };
  };

  it('never acquires a replacement for a defunct request, even through a legacy caller', async () => {
    const l = await open();
    l.sub.sink.snapshot({ epoch: 'L1', seq: 0 }, { status: { ...statusOf(APP, 'L1'), process: 'exited' } });
    l.link.onAct = settleWith({ state: 'refused', reason: 'unavailable' });
    for (const input of [args, { appSessionId: APP, requestId: args.requestId, answer: args.answer }]) {
      expect(await l.cmd('session.answer', input)).toMatchObject({ ok: false });
      expect(l.link.acts).toEqual([]);
    }
  });

  it('never approves the same input on a replacement request in the same launch', async () => {
    const l = await open();
    const replacement = { ...permission, id: `${APP}:L1:42:0` as SessionEvent['id'], seq: 42 };
    expect(requestDigestOf(APP, replacement)).toEqual(requestDigestOf(APP, permission));
    l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: replacement } }));
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('rejects a previous launch even when the pending read would still return its old event', async () => {
    const l = await open();
    l.sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
    l.sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf(APP, 'L2') });
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
    expect(l.link.calls.some(c => c.name === 'session.pendingRequest')).toBe(false);
    expect(l.link.acts).toEqual([]);
  });

  it('does not turn a delayed read of the original event into authority after a launch change', async () => {
    const l = await open();
    l.link.answers.set('session.pendingRequest', () => {
      l.sub.sink.subbed('snapshot', { epoch: 'L2', seq: 0 });
      l.sub.sink.snapshot({ epoch: 'L2', seq: 0 }, { status: statusOf(APP, 'L2') });
      return { ok: true, output: { event: permission } };
    });
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false });
    expect(l.link.acts).toEqual([]);
  });

  it('refuses the answer at once when its channel goes while the request is read, and makes no act on the next one', async () => {
    const l = await open();
    l.link.answers.set('session.pendingRequest', () => {
      l.link.lose();
      l.link.relink();
      return { ok: true, output: { event: permission } }; // asked again on the next channel, as the link does
    });
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'offline' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('keeps the exact event, digest and launch checks on the act across reconnection', async () => {
    const l = await open();
    expect(await l.cmd('session.answer', args)).toEqual({ ok: true, value: delivered.result });
    expect(l.link.acts.map(a => a.request)).toMatchObject([{ action: 'session.answer', args, context: { launchId: 'L1', engineSessionId: `eng-${APP}` }, requestDigest: requestDigestOf(APP, permission), requires: bound }]);
  });

  it('does not use an older endpoint or a different adapter for the answer', async () => {
    const l = await open();
    l.link.peers = ['rl2.executor.machine'];
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-offered' } } });
    expect(l.link.acts).toEqual([]);
    expect(await l.cmd('session.answer', args, OTHER)).toMatchObject({ ok: false });
    expect(l.base).toEqual([]);
  });

  it('refuses an unbound native answer rather than inferring presentation from a fresh read', async () => {
    const l = await open();
    expect(await l.cmd('session.answer', { appSessionId: APP, requestId: args.requestId, answer: args.answer })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-presented' } } });
    expect(l.link.acts).toEqual([]);
  });

  // The host sent the same request again under a new event id: the card holds the old one, so what it needs is the word
  // that the request changed (it reads the request again), wherever the difference is found
  it.each([
    ['its claim', { state: 'refused' as const, reason: 'digest-mismatch' }],
    ['its write', { state: 'done' as const, result: { outcome: 'not_pending' } }],
  ])('says the request changed when the host finds the event superseded at %s', async (_at, outcome) => {
    const l = await open();
    l.link.onAct = (act) => {
      l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: { ...permission, id: `${APP}:L1:42:0` } } }));
      act.settle(outcome);
    };
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
    expect(l.link.acts).toHaveLength(1);
  });

  it.each([permission, null])('keeps `not_pending` for a request answered elsewhere, its event still said or gone', async (event) => {
    const l = await open();
    l.link.onAct = (act) => {
      l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event } }));
      act.settle({ state: 'done', result: { outcome: 'not_pending' } });
    };
    expect(await l.cmd('session.answer', args)).toEqual({ ok: true, value: { outcome: 'not_pending' } });
  });

  // The window bounds its own wait and shows the answer unconfirmed; this one stays out to the outcome, so a ledger that
  // settles it late still reaches the card
  it('answers at the outcome, however long past the pending bound it comes', async () => {
    const l = await open();
    l.link.onAct = (act) => act.move('unknown');
    let answered: unknown = null;
    const answering = l.cmd('session.answer', args).then((r) => (answered = r));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(answered).toBeNull();
    l.link.acts[0].settle(delivered);
    await answering;
    expect(answered).toEqual({ ok: true, value: delivered.result });
    expect(l.link.acts).toHaveLength(1);
  });

  it('does not report an older host on an unaccepted endpoint refusal', async () => {
    const l = await open();
    l.link.onAct = settleWith({ state: 'refused', reason: 'unavailable' });
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { code: 'host_unavailable', issues: { refusal: 'unavailable' } } });
  });

  it('does not retry an accepted act unbound if the engine host lacks the check', async () => {
    const l = await open();
    l.link.onAct = (act) => { act.move('accepted'); act.settle({ state: 'refused', reason: 'unavailable' }); };
    expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'host-older' } } });
    expect(l.link.acts).toHaveLength(1);
  });
});

it('routes a plain answer for a socket profile to the connection manager, but never a lost RL2 binding', async () => {
  const l = lab();
  const plain = { appSessionId: APP, requestId: 'req-1', answer: { kind: 'permission', decision: 'deny' } };
  expect(await l.cmd('session.answer', plain, OTHER)).toEqual({ ok: true, value: 'base' });
  expect(await l.cmd('session.answer', { ...plain, presentedEventId: permission.id }, OTHER)).toMatchObject({ ok: false });
  expect(l.base).toEqual(['session.answer']);
});

// RW10 G2 (docs/doperpowers/specs/2026-12-30-rw10-pressed-acts-report.md): a press acts on what was shown. What it was made
// on ended before the press, or a successor took its place: nothing is started and the successor isn't touched.
describe('an act pressed on what has ended', () => {
  const uuid = '11111111-1111-4111-8111-111111111111';
  const LAUNCH: Array<[string, Record<string, unknown>]> = [
    ['maws.ask.answer', { askId: 'ask-1', answers: [] }],
    ['session.stopTask', { taskId: 't1' }],
    ['side.question.clear', {}],
    ['session.queue.edit', { queueId: 'q1', content: 'x' }], ['session.queue.promote', { queueId: 'q1' }], ['session.queue.setPaused', { paused: false }],
    ['session.queue.hold', { queueId: 'q1', held: true }], ['session.queue.remove', { queueId: 'q1' }],
    ['session.steer.cancel', { messageUuid: uuid }], ['session.steer.sendNow', { messageUuid: uuid }], ['maws.pane.answer', { requestId: 'r', result: { ok: true } }],
    ['session.forget', {}], ['session.setKeep', { keep: true }], ['session.generateTitle', { description: 'x', persist: true }],
    ['mods.setSessionOverride', { id: 'maws.to-human', value: 'off' }],
    ['session.tellAgent', { agentId: 'a1', text: 'also the tests' }], // RW10 G10: an agent is its launch's
  ];
  const SETTING: Array<[string, Record<string, unknown>]> = [
    ['session.setModel', { model: 'opus' }], ['session.setEffort', { effort: 'low' }], ['session.setThinking', { maxThinkingTokens: 1 }], ['session.setPermissionMode', { mode: 'default' }],
    ['session.sideQuestion', { question: 'why?' }], ['session.mcpToggle', { serverName: 's', enabled: true }], ['session.mcpReconnect', { serverName: 's' }],
    ['session.addDirectory', { directory: '/work/extra' }],
    ['session.bash', { command: 'pwd' }], ['session.memoryAppend', { text: 'hello', target: { kind: 'project', path: null } }],
    ['session.reloadPlugins', {}], ['session.reloadSkills', {}], ['session.applyFlagSettings', { settings: { fastMode: true } }],
  ];
  const EVERY = ['rl2.chat-mod', 'rl2.add-directory', 'rl2.composer-acts', 'rl2.run-acts', 'rl2.session-acts', 'rl2.send-now', 'rl2.request-bound-answer', 'rl2.turn-bound-stop'];
  const rest = { launch: null, conversation: `eng-${APP}` };
  const opened = async (...lists: string[]) => {
    const l = lab();
    const sub = await live(l);
    l.link.relink([...EVERY, ...lists]);
    l.link.onAct = (act) => act.settle({ state: 'done', result: act.request.action === 'session.acquire' ? { status: 'ready', appSessionId: APP, launched: true, joined: false } : null });
    const now = l.link.open().find((s) => s.request.session?.id === APP) ?? sub;
    return { ...l, sub: now };
  };
  const ends = (l: Awaited<ReturnType<typeof opened>>, launch = 'L1') => l.sub.sink.snapshot({ epoch: launch, seq: 0 }, { status: { ...statusOf(APP, launch), process: 'exited' } });
  const becomes = (l: Awaited<ReturnType<typeof opened>>, launch: string) => {
    l.sub.sink.subbed('snapshot', { epoch: launch, seq: 0 });
    l.sub.sink.snapshot({ epoch: launch, seq: 0 }, { status: statusOf(APP, launch) });
  };

  it.each(LAUNCH.filter(([name]) => name.endsWith('.answer')))('%s cannot wait through a cut even with its original launch still running', async (name, args) => {
    const l = await opened(WAKES);
    l.link.lose();
    const result = await l.cmd(name, { appSessionId: APP, ...args }, MINI, { launch: 'L1', conversation: `eng-${APP}` });
    expect(l.link.acts).toEqual([]);
    expect(result).toMatchObject({ ok: false, error: { code: 'host_unavailable', message: expect.stringContaining('Not sent') } });
  });

  it.each(LAUNCH)('%s starts nothing once the session ended, whether the window had heard so or not', async (name, args) => {
    const l = await opened(WAKES);
    ends(l);
    for (const on of [{ launch: 'L1', conversation: `eng-${APP}` }, rest]) {
      expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, on)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/: the session isn’t running on /), issues: { refusal: 'not-live' } } });
    }
    expect(l.link.acts).toEqual([]);
  });

  it.each([...LAUNCH, ...SETTING])('%s pressed on a launch touches no successor of it', async (name, args) => {
    const l = await opened(WAKES);
    ends(l);
    becomes(l, 'L2');
    expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, { launch: 'L1', conversation: `eng-${APP}` })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/has started again since$/), issues: { refusal: 'context' } } });
    expect(l.link.acts).toEqual([]);
  });

  it.each(SETTING)('%s pressed on a session shown at rest names the conversation it wakes; one shown running wakes nothing', async (name, args) => {
    const l = await opened(WAKES);
    ends(l);
    expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, { launch: 'L1', conversation: `eng-${APP}` })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-live' } } });
    expect(l.link.acts).toEqual([]);
    const pressing = l.cmd(name, { appSessionId: APP, ...args }, MINI, rest);
    await vi.advanceTimersByTimeAsync(0);
    const composer = name === 'session.bash' || name === 'session.memoryAppend';
    const folder = name === 'session.addDirectory';
    const pressed = { conversation: `eng-${APP}`, ...(composer && { host: 'engine.composerActs' }), ...(folder && { host: 'engine.addDirectory' }) };
    expect(l.link.acts.map((a) => a.request)).toEqual([{ action: 'session.acquire', args: { appSessionId: APP, reason: 'send', pressed }, executor: 'machine', sendBy: Date.now() + 5_000, requires: composer ? 'rl2.composer-acts' : folder ? 'rl2.add-directory' : WAKES, ...((composer || folder) && { atOnce: true }) }]);
    becomes(l, 'L2');
    await pressing;
    expect(l.link.acts[1].request).toMatchObject({ action: name, context: { launchId: 'L2', engineSessionId: `eng-${APP}` } });
  });

  it('a setting starts nothing on a machine that can’t check what it was pressed on, nor where that says why not', async () => {
    const l = await opened();
    ends(l);
    expect(await l.cmd('session.setModel', { appSessionId: APP, model: 'opus' }, MINI, rest)).toMatchObject({ ok: false, error: { message: `Not changed: update MAWS on ${l.link.name} and try again` } });
    expect(await l.cmd('session.acquire', { appSessionId: APP, reason: 'read' }, MINI, rest)).toMatchObject({ ok: false, error: { message: `Not started: update MAWS on ${l.link.name} and try again` } });
    expect(l.link.acts).toEqual([]);
    l.link.relink([...EVERY, WAKES]);
    l.link.onAct = settleWith({ state: 'failed', error: { code: 'internal', message: 'The session was not started (stopped).', issues: { refusal: 'stopped' } } });
    expect(await l.cmd('session.setModel', { appSessionId: APP, model: 'opus' }, MINI, rest)).toMatchObject({ ok: false, error: { message: `Not changed: the session was stopped on ${l.link.name}`, issues: { refusal: 'stopped' } } });
    expect(l.link.acts).toHaveLength(1);
  });

  it('a rewind, and the start an edit of a message asks for, wake the session only where the window showed the conversation’s end', async () => {
    const l = await opened(WAKES);
    ends(l);
    const rewind = { appSessionId: APP, targetMessageUuid: uuid, lastSeenMessageUuid: uuid, files: false };
    for (const [name, args] of [['session.rewind', rewind], ['session.acquire', { appSessionId: APP, reason: 'resubmit' }]] as const) {
      for (const rows of [['before'], undefined]) expect(await l.cmd(name, args, MINI, { ...rest, rows })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/went on since$/), issues: { refusal: 'moved' } } });
    }
    expect(l.link.acts).toEqual([]);
    const point = { name: 'last', mark: 'm' };
    expect(await l.cmd('session.acquire', { appSessionId: APP, reason: 'resubmit' }, MINI, { ...rest, rows: ['last'] })).toMatchObject({ ok: true });
    const pressing = l.cmd('session.rewind', rewind, MINI, { ...rest, rows: ['last'] });
    await vi.advanceTimersByTimeAsync(0);
    expect(l.link.acts.map((a) => (a.request.args as { pressed?: unknown }).pressed)).toEqual([{ conversation: `eng-${APP}`, point }, { conversation: `eng-${APP}`, point }]);
    becomes(l, 'L2');
    await pressing;
    expect(l.link.acts[2].request).toMatchObject({ action: 'session.rewind', context: { launchId: 'L2' } });
  });

  it('a dry run of the files’ rewind starts nothing', async () => {
    const l = await opened(WAKES);
    ends(l);
    expect(await l.cmd('session.rewindFiles', { appSessionId: APP, userMessageUuid: uuid, dryRun: true }, MINI, rest)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-live' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('says that the launch is gone where the machine finds it so', async () => {
    const l = await opened(WAKES);
    l.link.onAct = settleWith({ state: 'refused', reason: 'context' });
    expect(await l.cmd('session.stopTask', { appSessionId: APP, taskId: 't1' })).toMatchObject({ ok: false, error: { message: `Not stopped: the session on ${l.link.name} has ended since, or started again` } });
  });

  // `/clear` gives the process another conversation
  it.each([...LAUNCH, ...SETTING])('%s pressed on a conversation does nothing to the next one in the same process', async (name, args) => {
    const l = await opened(WAKES);
    expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, { launch: 'L1', conversation: 'eng-before' })).toMatchObject({ ok: false, error: { message: expect.stringMatching(/: the conversation on .+ has moved on$/), issues: { refusal: 'moved' } } });
    expect(l.link.acts).toEqual([]);
  });

  // Compact and a relay to an agent go by the send's wire, from their window and with no record of a message
  it.each([['session.send', { content: '/compact' }], ['session.steer', { content: 'to the agent' }]] as const)('a control sent as %s belongs to the launch it was pressed on', async (name, args) => {
    const l = await opened(WAKES);
    ends(l);
    const pressed = { launch: 'L1', conversation: `eng-${APP}` };
    for (const on of [pressed, rest]) expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, on)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-live' } } });
    becomes(l, 'L2');
    expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, pressed)).toMatchObject({ ok: false, error: { issues: { refusal: 'context' } } });
    expect(l.link.acts).toEqual([]);
    l.link.onAct = settleWith({ state: 'refused', reason: 'context' });
    expect(await l.cmd(name, { appSessionId: APP, ...args }, MINI, { launch: 'L2', conversation: `eng-${APP}` })).toMatchObject({ ok: false, error: { issues: { refusal: 'context' } } });
    expect(l.link.acts.map((a) => a.request.action), 'refused at the claim: nothing is woken for it').toEqual([name]);
  });

  it('a start asked for a session shown running joins that launch and starts none', async () => {
    const l = await opened(WAKES);
    const on = { launch: 'L1', conversation: `eng-${APP}` };
    expect(await l.cmd('session.acquire', { appSessionId: APP, reason: 'chip' }, MINI, on)).toMatchObject({ ok: true, value: { status: 'ready', launched: false, joined: true } });
    expect(await l.cmd('session.acquire', { appSessionId: APP, reason: 'chip' }, MINI, { launch: 'L1', conversation: 'eng-before' })).toMatchObject({ ok: false, error: { issues: { refusal: 'moved' } } });
    ends(l);
    expect(await l.cmd('session.acquire', { appSessionId: APP, reason: 'chip' }, MINI, on)).toMatchObject({ ok: false, error: { issues: { refusal: 'not-live' } } });
    becomes(l, 'L2');
    expect(await l.cmd('session.acquire', { appSessionId: APP, reason: 'chip' }, MINI, on)).toMatchObject({ ok: false, error: { issues: { refusal: 'context' } } });
    expect(l.link.acts).toEqual([]);
  });

  it('files go back only where the machine checks the point: an older one is asked for an update, the session running or not', async () => {
    const l = await opened();
    const files = { appSessionId: APP, userMessageUuid: uuid };
    expect(await l.cmd('session.rewindFiles', files)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/update MAWS on /) } });
    ends(l);
    expect(await l.cmd('session.rewindFiles', files, MINI, rest)).toMatchObject({ ok: false, error: { message: expect.stringMatching(/update MAWS on /) } });
    expect(l.link.acts).toEqual([]);
  });

  describe('a Send', () => {
    const waking = (l: Awaited<ReturnType<typeof opened>>) => l.link.acts.map((a) => a.request);
    const sent = { state: 'done' as const, result: { messageUuid: uuid, disposition: 'sent', queueId: 'q1' } };

    it('wakes the session and hands the words over as one operation', async () => {
      const l = await opened(WAKES);
      ends(l);
      l.link.onAct = settleWith(sent);
      expect(await l.cmd('session.send', { appSessionId: APP, content: 'go on' })).toEqual({ ok: true, value: sent.result });
      expect(waking(l)).toEqual([{ action: 'session.send.waking', args: { appSessionId: APP, conversation: `eng-${APP}`, content: 'go on' }, executor: 'engine-host', sendBy: Date.now() + 5_000, pressedAt: Date.now(), requires: WAKES }]);
      l.link.onAct = settleWith({ state: 'done', result: { messageUuid: uuid } });
      expect(await l.cmd('session.steer', { appSessionId: APP, content: 'and this' })).toEqual({ ok: true, value: { messageUuid: uuid } });
      expect(waking(l)[1]).toMatchObject({ action: 'session.send.waking', args: { steer: 'now' } });
      await l.cmd('session.steer', { appSessionId: APP, content: 'when it can', priority: 'next' });
      expect(waking(l)[2]).toMatchObject({ args: { steer: 'next' } });
    });

    it('held to a Peers rule wakes nothing of its own while a setting’s start is out', async () => {
      const l = await opened(WAKES);
      ends(l);
      let answer!: (outcome: unknown) => void;
      l.link.onAct = (act) => void (answer = (outcome) => act.settle(outcome as never));
      const setting = l.cmd('session.setModel', { appSessionId: APP, model: 'opus' }, MINI, rest);
      await vi.advanceTimersByTimeAsync(0);
      const sending = l.cmd('session.steer', { appSessionId: APP, content: 'x', resume: 'never' });
      await vi.advanceTimersByTimeAsync(0);
      answer({ state: 'failed', error: { code: 'internal', message: 'no', issues: { refusal: 'stopped' } } });
      expect(await setting).toMatchObject({ ok: false });
      expect(await sending).toMatchObject({ ok: false });
      expect(waking(l).map((r) => r.action)).toEqual(['session.acquire']);
    });

    it('that waited more than five seconds behind another starts nothing', async () => {
      const l = await opened(WAKES);
      ends(l);
      let answer!: (outcome: typeof sent) => void;
      l.link.onAct = (act) => void (answer = (outcome) => act.settle(outcome));
      const first = l.cmd('session.send', { appSessionId: APP, content: 'one' });
      const second = l.cmd('session.send', { appSessionId: APP, content: 'two' });
      await vi.advanceTimersByTimeAsync(5_000);
      answer(sent);
      expect(await first).toMatchObject({ ok: true });
      expect(await second).toMatchObject({ ok: false, error: { message: `Not sent: the session isn’t running on ${l.link.name}. Send it again to start it`, issues: { refusal: 'late' } } });
      expect(waking(l)).toHaveLength(1);
    });

    it('to one a person stopped is refused with why, and goes when they say so', async () => {
      const l = await opened(WAKES);
      ends(l);
      l.link.onAct = (act) => act.settle((act.request.args as { resume?: true }).resume ? sent : { state: 'done', result: { step: 'undelivered', why: 'stopped' } });
      expect(await l.cmd('session.send', { appSessionId: APP, content: 'go on' })).toMatchObject({ ok: false, error: { message: `Not sent: the session was stopped on ${l.link.name}`, issues: { refusal: 'stopped' } } });
      const attempt = { pressedAt: Date.now(), conversation: `eng-${APP}`, resume: true as const, open: () => true, hooks: () => ({ leaving: async () => {}, noted: () => {}, open: () => true }), made: () => {}, out: async () => true };
      expect(await l.route(MINI, 'session.send', { appSessionId: APP, content: 'go on' } as never, { client: endableClientRef('page-1'), target: MINI, attempt })).toEqual({ ok: true, value: sent.result });
      expect(waking(l)[1]!.args).toMatchObject({ resume: true });
      expect(waking(l)).toHaveLength(2);
    });

    it('sealed for a launch that ended on the way goes to the conversation, once', async () => {
      const l = await opened(WAKES);
      l.link.onAct = (act) => act.settle(act.request.action === 'session.send' ? { state: 'refused', reason: 'context' } : sent);
      expect(await l.cmd('session.send', { appSessionId: APP, content: 'go on' })).toEqual({ ok: true, value: sent.result });
      expect(waking(l).map((r) => r.action)).toEqual(['session.send', 'session.send.waking']);
    });

    it('to an older machine starts it and then sends, as before; a Peers rule still holds', async () => {
      const l = await opened();
      ends(l);
      expect(await l.cmd('session.steer', { appSessionId: APP, content: 'x', resume: 'never' })).toMatchObject({ ok: false, error: { issues: { refusal: 'not-running' } } });
      const sending = l.cmd('session.send', { appSessionId: APP, content: 'go on' });
      await vi.advanceTimersByTimeAsync(0);
      expect(waking(l)).toEqual([{ action: 'session.acquire', args: { appSessionId: APP, reason: 'send' }, executor: 'machine', sendBy: Date.now() + 5_000 }]);
      l.link.onAct = settleWith(sent);
      becomes(l, 'L2');
      expect(await sending).toEqual({ ok: true, value: sent.result });
    });
  });

  describe('an answer', () => {
    const args = { appSessionId: APP, requestId: 'req-1', answer: { kind: 'permission', decision: 'allow', scope: 'once' }, presentedEventId: permission.id };
    const delivered = { state: 'done' as const, result: { outcome: 'delivered' } };

    it.each(['original', 'replacement', 'cut'])('a card answered without a tab: %s', async (condition) => {
      const l = lab({ tabs: [], timing: { unsubscribeLingerMs: 100 } });
      l.link.peers.push(...EVERY, WAKES);
      l.link.answers.set('session.status', () => ({ ok: true, output: statusOf(APP, condition === 'replacement' ? 'L2' : 'L1') }));
      l.link.onAct = settleWith(delivered);
      const result = l.cmd('session.answer', args);
      expect(l.link.acts).toEqual([]);
      if (condition === 'cut') {
        l.link.lose();
        l.link.relink([...EVERY, WAKES]);
        expect(await result).toMatchObject({ ok: false, error: { issues: { refusal: 'offline' } } });
      } else {
        // No stream slot: only the status call is answered.
        await vi.advanceTimersByTimeAsync(2_001);
        expect(l.link.open().filter(s => s.request.session?.id === APP)).toEqual([]);
        if (condition === 'original') {
          expect(await result).toEqual({ ok: true, value: delivered.result });
          expect(l.link.acts.map(({ request }) => request)).toMatchObject([{ action: 'session.answer', args: { presentedEventId: permission.id }, context: { launchId: 'L1' } }]);
        } else expect(await result).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
      }
      await vi.advanceTimersByTimeAsync(5_000);
      if (condition !== 'original') expect(l.link.acts).toEqual([]);
      expect(l.link.open().filter(s => s.request.session?.id === APP)).toEqual([]);
    });

    it('goes in one exchange, held to the event its card showed', async () => {
      const l = await opened(WAKES);
      l.link.onAct = settleWith(delivered);
      const calls = l.link.calls.length;
      expect(await l.cmd('session.answer', args)).toEqual({ ok: true, value: delivered.result });
      expect(l.link.calls).toHaveLength(calls);
      expect(l.link.acts[0].request).not.toHaveProperty('requestDigest');
      expect(l.link.acts[0].request).toMatchObject({ args: { presentedEventId: permission.id }, context: { launchId: 'L1' } });
    });

    it('is made again with the digest for a host older than its endpoint, the request unchanged', async () => {
      const l = await opened(WAKES);
      l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: permission } }));
      l.link.onAct = (act) => act.settle('requestDigest' in act.request ? delivered : { state: 'refused', reason: 'digest-mismatch' });
      expect(await l.cmd('session.answer', args)).toEqual({ ok: true, value: delivered.result });
      expect(l.link.acts).toHaveLength(2);
      l.link.answers.set('session.pendingRequest', () => ({ ok: true, output: { event: { ...permission, id: `${APP}:L1:9:0` } } }));
      expect(await l.cmd('session.answer', args)).toMatchObject({ ok: false, error: { issues: { refusal: 'request-changed' } } });
      expect(l.link.acts).toHaveLength(3);
    });
  });
});
