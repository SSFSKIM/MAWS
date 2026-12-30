// The offer rows of lane B's conversation (P5 O7 M2, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §L's M2
// rows; Constraints: "the offer table is the only door, and each row is tested"). Each name a remote pane reads or acts
// with is admitted for a caller who holds its grade on the session (A, an owner of the machine, so of its sessions) and
// reaches its row's executor by its own name; a caller who holds nothing on it (B) is refused `grade` and reaches
// nothing past the session's placement. Reads cross as calls,
// effects as acts: each act row refuses a call (`act-required`).
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { requestDigestOf } from '@shared/host/request-digest';
import { ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY } from '@shared/host/socket-protocol';
import { OFFERS } from '../../src/endpoint/offers';
import { act, done, makeOrg, openRemote, startEndpoint, stopAll, until, waitFor, type Fixture, type HostSession, type Msg, type Org, type Remote } from './sub-harness';
import { fakeServices } from './fake-services';

let org: Org;
const started: Fixture[] = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(() => stopAll(started));
afterAll(() => stopAll(started));

const APP = 'app-1';
const at = (fields: Record<string, unknown> = {}) => ({ appSessionId: APP, ...fields });

/** M2's reads: O10's kept, the pane's, and the spine's three. */
const CALLS: Record<string, Record<string, unknown>> = {
  'session.events': at({ afterSeq: null, limit: null }),
  'session.status': at(),
  'session.pendingRequest': at({ requestId: 'r1' }),
  'session.pendingItems': at(),
  'session.queue.list': at(),
  'session.catalog': at(),
  'session.getContextUsage': at({ detail: 'summary' }),
  'session.getUsage': at(),
  'session.getWorkspaceDiff': at(),
  'session.getSettings': at(),
  'session.listModels': at(),
  'session.listPermissionRules': at(),
  'session.getStatus': at(),
  'session.mcpStatus': at(),
  'session.getSessionCost': at(),
  'session.get': at(),
  'session.appEvents': at(),
  'session.history.list': at({ limit: 20 }),
};

/** M2's acts: the conversation, the queue and the chips through the engine host's ledger, and the resume through the services'. */
const ACTS: Record<string, Record<string, unknown>> = {
  'session.send': at({ content: 'hi' }),
  'session.steer': at({ content: 'and then' }),
  'session.interrupt': at({ cancelEngineQueued: false }),
  'session.answer': at({ requestId: 'r1', answer: { kind: 'question', answers: { 'Which way?': 'left' } } }),
  'session.queue.edit': at({ queueId: 'q1', content: 'edited' }),
  'session.queue.promote': at({ queueId: 'q1' }),
  'session.queue.setPaused': at({ paused: true }),
  'session.queue.hold': at({ messageUuid: 'm1' }),
  'session.queue.remove': at({ queueId: 'q1' }),
  'session.setModel': at({ model: 'opus' }),
  'session.setEffort': at({ effort: null }),
  'session.setThinking': at({ maxThinkingTokens: null, display: null }),
  'session.setPermissionMode': at({ mode: 'default' }),
  'session.stopTask': at({ taskId: 't1' }),
  'session.tellAgent': at({ agentId: 'a1', text: 'also the tests' }),
  'session.applyFlagSettings': at({ settings: { fastMode: true } }),
  'session.reloadSkills': at(),
  'session.bash': at({ command: 'pwd', cwd: '/work' }),
  'session.memoryAppend': at({ text: 'a note', target: { kind: 'project', path: null } }),
  'session.sideQuestion': at({ question: 'why?' }),
  'session.mcpToggle': at({ serverName: 'files', enabled: false }),
  'session.mcpReconnect': at({ serverName: 'files' }),
  'session.rewind': at({ targetMessageUuid: 'm1', lastSeenMessageUuid: 'm2', files: false }),
  'session.rewindFiles': at({ userMessageUuid: 'm1', dryRun: true }),
  'session.forget': at(),
  'session.setKeep': at({ keep: true }),
  'session.generateTitle': at({ description: 'a title', persist: false }),
  'session.acquire': at({ reason: 'send' }),
};

async function call(r: Remote, name: string, input: unknown): Promise<Msg> {
  const id = `c${r.inbox.length}-${Math.random().toString(36).slice(2, 8)}`;
  await r.channel.send({ t: 'call', id, name, input });
  return waitFor(r, (m) => m.t === 'result' && m.id === id, `the result of ${name}`);
}

/** A live lane B session the machine's owners own, with its record in the spine and its member record. */
async function setup(): Promise<{ f: Fixture; s: HostSession; a: Remote; b: Remote }> {
  const f = await startEndpoint(org, started);
  const s = f.host.add(APP);
  f.spine.set(APP, s.engineSessionId);
  f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'] }, APP);
  return { f, s, a: await openRemote(f, org.a1, org.A), b: await openRemote(f, org.b1, org.B) };
}

/** What the machine was asked about the session from `from` on, as `[owner, name]`. */
const asked = (f: Fixture, from: number) => f.host.calls.slice(from).filter((c) => (c.input as { appSessionId?: string } | undefined)?.appSessionId === APP).map((c) => [c.owner, c.name]);
/** A lane B request's placement: the spine's record, then the engine host's live row it is checked against. */
const PLACEMENT = [
  ['machine', 'session.get'],
  ['engine-host', 'session.status'],
];

/** Whether an act named `name` was handed to its executor's ledger (`host.op`, `machine.op`). */
const ran = (f: Fixture, name: string) => f.host.calls.some((c) => (c.name === 'host.op' || c.name === 'machine.op') && (c.input as { name?: string }).name === name);
/** Refusals that say a request never reached its executor. */
const AUTHORIZATION = ['grade', 'not-offered', 'act-required', 'ungraded', 'no-target', 'no-rule', 'malformed', 'class'];

describe('lane B’s offer rows (M2)', () => {
  it('refuses shell and memory on an older host at dispatch, even on a channel already open', async () => {
    const { f, a, s } = await setup();
    expect(a.channel.peer.capabilities).toContain('rl2.composer-acts');
    f.services.engineHostLists = () => false;
    for (const name of ['session.bash', 'session.memoryAppend']) {
      const context = { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! };
      const press = a.device.action({ machine: f.ref, action: name, args: ACTS[name], session: APP, context });
      expect(await act(a, press)).toBe('ok');
      expect(await waitFor(a, (m) => m.t === 'done' && m.opId === press.opId, 'the refusal')).toMatchObject({ outcome: { state: 'refused', reason: 'unavailable' } });
      expect(ran(f, name)).toBe(false);
    }
  });

  it('the worktree preview and removal are the machine and session owners’ alone, not even a shared reader’s', async () => {
    const { f, s, a, b } = await setup();
    const name = 'session.worktree.preview';
    const shown = { conversation: s.engineSessionId!, path: '/repo/.claude/worktrees/notes', head: 'a'.repeat(40), branch: 'notes', dirty: 1, ignored: 0, unpushed: 1, other: 0, running: 0, terminals: 0, locked: false, stamp: 'b'.repeat(64) };
    f.spine.handle(name, () => shown);
    f.spine.handle('session.worktree.remove', () => ({ removed: true }));
    const press = (r: Remote) => r.device.action({ machine: f.ref, action: 'session.worktree.remove', args: at({ shown, discard: true }) });
    expect(await call(a, name, at())).toMatchObject({ ok: true, output: shown });
    expect(await act(a, press(a))).toBe('ok');
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: [org.B], shares: [{ member: org.A, grade: 'approve' }] }, APP);
    expect((await call(a, name, at())).error).toMatchObject({ code: 'grade' });
    expect(await act(a, press(a))).toBe('grade');
    expect((await call(b, name, at())).error).toMatchObject({ code: 'owners-only' });
    expect(await act(b, press(b))).toBe('owners-only');
  });
  it('admit each read for a caller who views the session, and refuse it for one who doesn’t', async () => {
    const { f, a, b } = await setup();
    for (const [name, input] of Object.entries(CALLS)) {
      let from = f.host.calls.length;
      const refused = await call(b, name, input);
      expect([name, refused.ok, (refused.error as { code?: string } | undefined)?.code]).toEqual([name, false, 'grade']);
      expect([name, asked(f, from)]).toEqual([name, PLACEMENT]);
      // Admitted: placed, then run by its row's executor under its own name, once (the fakes answer some reads
      // `unknown_command`, which passes through).
      from = f.host.calls.length;
      const answered = await call(a, name, input);
      expect([name, answered.ok === true || !AUTHORIZATION.includes((answered.error as { code: string }).code)]).toEqual([name, true]);
      expect([name, asked(f, from)]).toEqual([name, [...PLACEMENT, [OFFERS.commands[name].executor, name]]]);
    }
  });

  it('admit each act for a caller who holds its grade, handed to its executor, and refuse it, unrun, for one who doesn’t', async () => {
    const { f, s, a, b } = await setup();
    const context = { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! };
    for (const [name, args] of Object.entries(ACTS)) {
      const machine = name === 'session.acquire';
      const fields = { machine: f.ref, action: name, args, ...(machine ? {} : { session: APP, context }) };
      expect([name, await act(b, b.device.action(fields))]).toEqual([name, 'grade']);
      expect([name, ran(f, name)]).toEqual([name, false]);
      const admitted = a.device.action(fields);
      const from = a.inbox.length;
      expect([name, await act(a, admitted)]).toEqual([name, 'ok']);
      await waitFor(a, (m) => m.t === 'done' && m.opId === admitted.opId, `the done of ${name}`, from);
      expect([name, ran(f, name)]).toEqual([name, true]);
      expect([name, (await call(a, name, args)).error]).toEqual([name, { code: 'act-required' }]);
    }
  });
});

// UX wave U1a §F, RW10 G10: a plan's answer from another machine may name the mode after it, one the engine host applies
// there, and only of a request it names (`presentedEventId`): a host that compares that is new enough to apply the mode.
// It takes `manage`, as the mode's own chip does (grades.test.ts).
describe('what an answer or a flag may carry from another machine', () => {
  const plan = (answer: Record<string, unknown>, presentedEventId?: string) => at({ requestId: 'r1', answer: { kind: 'plan', outcome: 'implement', feedback: null, ...answer }, ...(presentedEventId !== undefined && { presentedEventId }) });

  it('a plan’s answer naming a mode is malformed and unrun without the event it answers, or for a mode no plan may name; with both it reaches the engine host as it was sent', async () => {
    const { f, s, a, b } = await setup();
    const context = { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! };
    const fields = (args: Record<string, unknown>) => ({ machine: f.ref, action: 'session.answer', args, session: APP, context });
    const EVENT = `${APP}:${s.launchId}:1:0`;
    for (const caller of [a, b]) {
      for (const args of [plan({ mode: 'acceptEdits' }), ...['plan', 'bypassPermissions', 'auto', 'dontAsk'].map((mode) => plan({ mode }, EVENT))]) expect(await act(caller, caller.device.action(fields(args)))).toBe('malformed');
    }
    expect(await act(b, b.device.action(fields(plan({ mode: 'acceptEdits' }, EVENT))))).toBe('grade');
    expect(ran(f, 'session.answer')).toBe(false);
    const admitted = a.device.action(fields(plan({ mode: 'acceptEdits' }, EVENT)));
    const from = a.inbox.length;
    expect(await act(a, admitted)).toBe('ok');
    await waitFor(a, (m) => m.t === 'done' && m.opId === admitted.opId, 'the done of the answer', from);
    expect(f.host.calls.find((c) => c.name === 'host.op')?.input).toMatchObject({ name: 'session.answer', input: plan({ mode: 'acceptEdits' }, EVENT) });
  });

  it('`session.applyFlagSettings` takes Fast alone', async () => {
    const { f, s, a } = await setup();
    const context = { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! };
    for (const settings of [{ permissions: { additionalDirectories: ['/'] } }, { fastMode: true, permissions: { allow: ['Bash'] } }, {}]) {
      expect(await act(a, a.device.action({ machine: f.ref, action: 'session.applyFlagSettings', args: at({ settings }), session: APP, context }))).toBe('malformed');
    }
    expect(ran(f, 'session.applyFlagSettings')).toBe(false);
  });
});

// RW1's delayed controls, the turn-bound Stop (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md,
// "Delayed controls"; Process ownership, Compatibility): a Stop that names the launch and the live turn its window showed
// (`presented`) runs only while both stand at the engine host, which checks them at its claim and again at its write. The
// endpoint takes it only for an identified turn and hands it only to an engine host whose welcome lists
// `engine.turnBoundStop`; an older one is never asked to run it, bound or unbound.
describe('a bound `session.interrupt` from another machine', () => {
  const bound = (turnId: string | null, launchId = 'L1') => at({ cancelEngineQueued: false, presented: { launchId, turnId } });

  /** A live session whose open turn is `turnId`, an interrupt handler that records what it ran, and A's channel. */
  async function stopping(options: { hostLists?: (capability: string) => boolean } = {}) {
    const services = fakeServices();
    if (options.hostLists) services.engineHostLists = options.hostLists;
    const f = await startEndpoint(org, started, { services });
    const s = f.host.add(APP);
    s.turnId = `${APP}:${s.launchId}:4:0`;
    f.spine.set(APP, s.engineSessionId);
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'] }, APP);
    const stopped: unknown[] = [];
    f.host.handlers.set('session.interrupt', (input) => (stopped.push(input), { stillQueued: [], cancelled: [] }));
    const a = await openRemote(f, org.a1, org.A);
    const send = (args: Record<string, unknown>) => a.device.action({ machine: f.ref, action: 'session.interrupt', args, session: APP, context: { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! } });
    return { f, s, a, stopped, send };
  }

  it('stops the turn it was pressed on, the binding reaching the engine host', async () => {
    const { s, a, stopped, send } = await stopping();
    const action = send(bound(s.turnId!, s.launchId));
    const from = a.inbox.length;
    expect(await act(a, action)).toBe('ok');
    expect(await done(a, action, from)).toEqual({ state: 'done', result: { stillQueued: [], cancelled: [] } });
    expect(stopped).toEqual([{ appSessionId: APP, cancelEngineQueued: false, presented: { launchId: s.launchId, turnId: s.turnId } }]);
  });

  it('is never handed to an engine host that does not list the binding, which would run it unbound', async () => {
    const { s, a, stopped, send, f } = await stopping({ hostLists: (capability) => capability !== 'engine.turnBoundStop' });
    const action = send(bound(s.turnId!, s.launchId));
    const from = a.inbox.length;
    expect(await act(a, action)).toBe('ok');
    expect(await done(a, action, from)).toEqual({ state: 'refused', reason: 'unavailable' });
    expect(ran(f, 'session.interrupt')).toBe(false);
    expect(stopped).toEqual([]);
  });

  it('refuses one with no turn shown, malformed and unrun, while the same Stop unbound runs as before', async () => {
    const { s, a, stopped, send, f } = await stopping();
    expect(await act(a, send(bound(null, s.launchId)))).toBe('malformed');
    expect(ran(f, 'session.interrupt')).toBe(false);
    const admitted = send(ACTS['session.interrupt']);
    const from = a.inbox.length;
    expect(await act(a, admitted)).toBe('ok');
    expect(await done(a, admitted, from)).toMatchObject({ state: 'done' });
    expect(stopped).toEqual([ACTS['session.interrupt']]);
  });
});

// RL2's request-bound answer: an answer that names the `*.requested` event its window showed
// (`presentedEventId`) is delivered only while that event is the pending request's own at the engine host's claim. The
// request digest alone binds the request id and its input, which an engine reusing the id (a relaunch raising the same call
// again, a later request under the same id) repeats; the event id is the session's own and is never repeated. The endpoint
// hands a bound answer only to an engine host whose welcome lists `engine.requestBoundAnswer`, and never unbound in its place.
describe('a request-bound `session.answer` from another machine', () => {
  const permission = { kind: 'permission', decision: 'allow', scope: 'once' };

  /** A live session with a permission request pending, A's channel, and an answer to it sealed for the session now. */
  async function asking(options: { hostLists?: (capability: string) => boolean } = {}) {
    const services = fakeServices();
    if (options.hostLists) services.engineHostLists = options.hostLists;
    const f = await startEndpoint(org, started, { services });
    const s = f.host.add(APP);
    f.spine.set(APP, s.engineSessionId);
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'] }, APP);
    const shown = f.host.request(APP, 'permission', 'r1');
    const a = await openRemote(f, org.a1, org.A);
    /** The answer as the device sends it now: the session's context and the digest of the pending request now. */
    const answer = (presentedEventId?: string) =>
      a.device.action({
        machine: f.ref,
        action: 'session.answer',
        args: at({ requestId: 'r1', answer: permission, ...(presentedEventId === undefined ? {} : { presentedEventId }) }),
        session: APP,
        context: { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! },
        requestDigest: requestDigestOf(APP, f.host.session(APP).requests.get('r1')!)!,
      });
    return { f, s, a, shown, answer };
  }

  it('answers the request it was pressed on, the binding reaching the engine host', async () => {
    const { f, a, shown, answer } = await asking();
    const action = answer(shown.id);
    const from = a.inbox.length;
    expect(await act(a, action)).toBe('ok');
    expect(await done(a, action, from)).toEqual({ state: 'done', result: { outcome: 'delivered' } });
    expect(f.host.answered).toEqual([`${APP} r1`]);
    expect(f.host.calls.find((c) => c.name === 'host.op')?.input).toMatchObject({ name: 'session.answer', input: { presentedEventId: shown.id } });
  });

  it('is never handed to an engine host that does not list the binding, which would deliver it unbound', async () => {
    const { f, a, shown, answer } = await asking({ hostLists: (capability) => capability !== ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY });
    const action = answer(shown.id);
    const from = a.inbox.length;
    expect(await act(a, action)).toBe('ok');
    expect(await done(a, action, from)).toEqual({ state: 'refused', reason: 'unavailable' });
    expect(ran(f, 'session.answer')).toBe(false);
    expect(f.host.answered).toEqual([]);
    // the unbound answer of an older device goes to that host as before
    const legacy = answer();
    const later = a.inbox.length;
    expect(await act(a, legacy)).toBe('ok');
    expect(await done(a, legacy, later)).toEqual({ state: 'done', result: { outcome: 'delivered' } });
    expect(f.host.answered).toEqual([`${APP} r1`]);
  });
});

describe('a lane B act between its decision and its ledger', () => {
  it('is decided again when a right it stood on is withdrawn while its session’s status is read, and runs nothing', async () => {
    const f = await startEndpoint(org, started);
    const s = f.host.add(APP);
    f.spine.set(APP, s.engineSessionId);
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: [org.B] }, APP);
    const b = await openRemote(f, org.b1, org.B);
    const execute = f.endpoint.actions.execute.bind(f.endpoint.actions);
    f.endpoint.actions.execute = (channel, message, decision) => {
      f.host.hold('session.status'); // the executor's own read of the session, after its decision
      execute(channel, message, decision);
    };
    const context = { lane: 'B' as const, launchId: s.launchId, engineSessionId: s.engineSessionId! };
    const sent = act(b, b.device.action({ machine: f.ref, action: 'session.send', session: APP, context, args: at({ content: 'hi' }) }));
    // The placement's status read, then the executor's, held.
    await until(() => f.host.calls.filter((c) => c.name === 'session.status').length === 2, 'the executor’s status read');
    f.endpoint.actions.execute = execute;
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'] }, APP); // B's ownership withdrawn
    f.host.release('session.status');
    expect(await sent).toBe('grade');
    expect(ran(f, 'session.send')).toBe(false);
  });
});

describe('a machine act between its decision and its ledger', () => {
  it('is decided again when a right it stood on goes between its decision and the gate’s handing it on, and dispatches nothing', async () => {
    const f = await startEndpoint(org, started);
    const s = f.host.add(APP);
    f.spine.set(APP, s.engineSessionId);
    f.records.set({ lane: 'B', session: s.engineSessionId!, owners: [org.B] }, APP);
    const b = await openRemote(f, org.b1, org.B);
    const authorize = f.endpoint.authorizer.authorize.bind(f.endpoint.authorizer);
    let revoked = false;
    f.endpoint.authorizer.authorize = (request, who, now) => {
      const decided = authorize(request, who, now);
      // Queued on the decision before the gate's own continuation: B's ownership goes once it is taken.
      if (!revoked && request.kind === 'act') {
        revoked = true;
        void decided.then(() => f.records.set({ lane: 'B', session: s.engineSessionId!, owners: ['@machine'] }, APP));
      }
      return decided;
    };
    expect(await act(b, b.device.action({ machine: f.ref, action: 'session.acquire', args: at({ reason: 'send' }) }))).toBe('grade');
    expect(revoked).toBe(true);
    expect(f.host.calls.some((c) => c.name === 'machine.op')).toBe(false);
  });
});

// RW10 G10: an earlier engine host serving under this endpoint would drop a plan's mode
it('says nothing of `rl2.run-acts` while its engine host is older than a request-bound answer', async () => {
  const services = fakeServices();
  const f = await startEndpoint(org, started, { services });
  expect((await openRemote(f, org.a1, org.A)).channel.peer.capabilities).toContain('rl2.run-acts');
  services.engineHostOffers = (capability) => capability !== ENGINE_REQUEST_BOUND_ANSWER_CAPABILITY;
  expect((await openRemote(f, org.a1, org.A)).channel.peer.capabilities).not.toContain('rl2.run-acts');
});
