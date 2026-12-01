// Remote lane A through a real link against a real endpoint (P5 O9 M9, docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md,
// M9's "Proves"; acceptance 9's main half): the endpoint's own harness (test/endpoint/sub-harness.ts) on its direct
// listener at loopback, O7's `createRemoteLink` driven by the profile's real device keys as a second device of the
// machine's owner (test/machines/remote-link.test.ts's pattern), and sminos on RL10 played by ./fake-plane.ts. The
// adapter is reached as the router reaches it, through `routeLaneA` over the manager's dispatch. A carrier switch is the
// link's own: its relay is a second carrier to the same listener (no hub runs), and a probe moves it to direct.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inputSha256, type JsonValue } from 'desk-hub/protocol';
import { memoryOrgView, type ByteDuplex, type SignedOrgState } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { LaneAState } from '@shared/ipc/schema/lane-a';
import { validateEventPayload } from '@shared/ipc/validate';
import type { MachineRef } from '@shared/machine/ref';
import { loadDeviceKeys } from '../../src/main/device/keys';
import { createStepUp } from '../../src/main/device/step-up';
import type { MainContext } from '../../src/main/ipc/router';
import { createRemoteLaneA, MEDIA_GAP, routeLaneA, STOP_TASK_GAP, type RemoteLaneA } from '../../src/main/lane-a/remote';
import { dialDirect } from '../../src/main/machines/remote/carriers';
import { createRemoteLink, type RelaySocket, type RemoteLink } from '../../src/main/machines/remote/link';
import { heldOrgSession, watchedView, type SignedIn } from '../../src/main/org/session';
import { endorsed, iso, successor } from '../endpoint/org-fixtures';
import { laneAMember, makeOrg, openRemote, ORG, sleep, sminos, startEndpoint, stopAll, until, type Fixture, type Org } from '../endpoint/sub-harness';
import { CAPABILITIES, FakePlane, STATUS_READ } from './fake-plane';

// The endpoint's `h2` list, the build's own by default, which a case narrows to an endpoint of an earlier build (before
// `rl2.agent-scope`); each case starts from the whole list again (test/lane-b/remote.test.ts's pattern).
const endpointCaps = vi.hoisted(() => ({ list: [] as string[], full: [] as string[] }));
vi.mock('../../src/endpoint/capabilities', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/endpoint/capabilities')>();
  endpointCaps.full = [...real.ENDPOINT_CAPABILITIES];
  endpointCaps.list.splice(0, Infinity, ...endpointCaps.full);
  return { ENDPOINT_CAPABILITIES: endpointCaps.list };
});

let org: Org;
const started: Fixture[] = [];
const cleanups: Array<() => void> = [];

beforeAll(async () => {
  org = await makeOrg();
});
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  await stopAll(started);
});
afterAll(() => stopAll(started));

const OPEN = { perSource: { burst: 1000, perMinute: 60_000 }, overall: { burst: 1000, perMinute: 60_000 } };

/** A carrier the test can cut, or mute (its inbound bytes dropped: a lost answer). */
type Tap = { mute: boolean };
function tapped(inner: ByteDuplex, tap: Tap): ByteDuplex {
  return {
    send: (bytes) => inner.send(bytes),
    close: (reason) => inner.close(reason),
    onClose: (listener) => inner.onClose?.(listener),
    onBytes: (listener) => inner.onBytes((bytes) => (tap.mute ? undefined : listener(bytes))),
  };
}

type Emitted = { name: 'laneA.changed' | 'laneA.plane'; payload: Record<string, unknown> };
type Lab = {
  f: Fixture;
  plane: FakePlane;
  link: RemoteLink;
  adapter: RemoteLaneA;
  machine: MachineRef;
  emitted: Emitted[];
  base: Array<{ name: string }>;
  carriers: Array<{ carrier: ByteDuplex; tap: Tap; via: 'direct' | 'relay' }>;
  relays: RelaySocket[];
  direct: { dead: boolean };
  signs: () => number;
  client: ReturnType<typeof endableClientRef>;
  cmd<N extends CommandName>(name: N, input: unknown, client?: ReturnType<typeof endableClientRef>): Promise<unknown>;
  route(name: string, input: unknown): Promise<CommandResult<CommandName>>;
};

/** The endpoint with sminos on RL10 (la-1, the owner's; la-b, B's, shared with A at `approve`; la-v, B's, shared with A at
 * `view`), and main's link up to it. */
async function lab(options: { relay?: boolean; upGraceMs?: number } = {}): Promise<Lab> {
  const f = await startEndpoint(org, started, { limits: OPEN });
  const s = await sminos(f, [
    laneAMember(),
    laneAMember({ session: 'la-b', alias: 'bob', title: 'bob', launch: 'LB', owners: [org.B], shares: [{ member: org.A, grade: 'approve' }] }),
    laneAMember({ session: 'la-v', alias: 'shown', title: 'shown', launch: 'LV', owners: [org.B], shares: [{ member: org.A, grade: 'view' }] }),
  ]);
  const plane = new FakePlane(s);
  cleanups.push(() => plane.close());
  const profile = mkdtempSync(join(tmpdir(), 'maws-o9-remote-'));
  cleanups.push(() => rmSync(profile, { recursive: true, force: true }));
  const keys = await loadDeviceKeys(profile, { excludeFromBackup: async () => true });
  const mac = await endorsed(ORG, org.A, { device: { id: 'mac1', class: 'native-mac', keyStorage: 'software', channelPub: keys.channel.pub, stepUpPub: keys.stepUp.pub }, channel: keys.channel, stepUp: keys.stepUp }, org.a1);
  const listed = await successor(f.chain.at(-1)!, [org.a1], (st) => void st.members.find((m) => m.id === org.A)!.devices.push(mac.device));
  await deliver(f, [listed]);
  const chain = [...f.chain, listed];
  const session = heldOrgSession();
  let signs = 0;
  const signedIn: SignedIn = {
    identity: { org: ORG, member: org.A, device: 'mac1', clientClass: 'native-mac', channelKey: keys.channel, build: 'o9-m9', capabilities: [] },
    view: watchedView(memoryOrgView({ chain }), () => session.changed()),
    stepUp: createStepUp({ device: { org: ORG, device: 'mac1' }, key: keys.stepUp, confirm: async () => (signs++, { ok: true }) }),
    hub: options.relay === true ? { url: 'http://127.0.0.1:9', headers: async () => ({}) } : null,
  };
  session.set(signedIn);
  const carriers: Lab['carriers'] = [];
  const relays: RelaySocket[] = [];
  const direct = { dead: options.relay === true };
  const dial = async (via: 'direct' | 'relay', timeoutMs = 2000) => {
    const tap: Tap = { mute: false };
    const carrier = tapped(await dialDirect(`ws://127.0.0.1:${f.port()}`, timeoutMs), tap);
    carriers.push({ carrier, tap, via });
    return carrier;
  };
  const link = createRemoteLink({
    machine: { ref: f.ref as MachineRef, name: 'mini' },
    session,
    records: { resolve: async () => ({ body: { org: ORG, machine: f.ref, addresses: ['ws://100.101.102.108:47830'], issued: iso(Date.now()) }, sig: { kid: 'k', alg: 'ES256', value: 'v' } }) as never, cached: async () => null },
    // The tailnet address, at the listener's loopback port in its place, while it lives.
    dialDirect: async (_url, timeoutMs) => {
      if (direct.dead) throw new Error('refused');
      return dial('direct', timeoutMs);
    },
    // The hub's relay, played by a second carrier to the same listener: the link can't tell, and the switch is its own.
    openRelay: async () => {
      const ends = new Set<(reason: string) => void>();
      const open: ByteDuplex[] = [];
      const socket: RelaySocket = {
        dial: async () => {
          const carrier = await dial('relay');
          open.push(carrier);
          return carrier;
        },
        onClose: (listener) => void ends.add(listener),
        close: () => {
          for (const carrier of open.splice(0)) carrier.close('dropped');
          for (const listener of [...ends]) listener('closed');
        },
      };
      relays.push(socket);
      return socket;
    },
    timing: { DIRECT_BUCKET: OPEN.perSource, ...(options.upGraceMs !== undefined && { UP_GRACE_MS: options.upGraceMs }) },
    log: () => {},
  });
  cleanups.push(() => link.close());
  await until(() => link.state() === 'up', 'the link up', 10_000);
  const emitted: Emitted[] = [];
  const machine = f.ref as MachineRef;
  const adapter = createRemoteLaneA({
    local: 'local-machine-ref-0001' as MachineRef,
    emit: (to, name, payload) => {
      expect(to).toBe(machine);
      const checked = validateEventPayload(name, payload); // what emitFrom refuses, the suite refuses
      if (!checked.ok) throw new Error(`invalid ${name}: ${JSON.stringify(checked.issues)}`);
      emitted.push({ name, payload: payload as Record<string, unknown> });
    },
    timing: { backoffMs: [50, 400] },
    log: () => {},
  });
  cleanups.push(() => adapter.stop());
  const base: Array<{ name: string }> = [];
  const route = routeLaneA(
    async (_machine, name) => (base.push({ name }), { ok: true, value: 'manager' }) as unknown as CommandResult<CommandName>,
    (ref) => (ref === link.machine ? link : null),
    adapter,
  );
  const client = endableClientRef('page-1');
  const ctx = (c: ReturnType<typeof endableClientRef>): MainContext => ({ client: c, target: machine });
  return {
    f,
    plane,
    link,
    adapter,
    machine,
    emitted,
    base,
    carriers,
    relays,
    direct,
    signs: () => signs,
    client,
    route: (name, input) => route(machine, name as CommandName, input, ctx(client)),
    async cmd(name, input, c = client) {
      const result = await route(machine, name, input, ctx(c));
      if (!result.ok) throw new Error(`${name}: ${result.error.code} ${result.error.message}`);
      return result.value;
    },
  };
}

/** A new head delivered to the endpoint as an admin's device carries it. */
async function deliver(f: Fixture, states: SignedOrgState[]): Promise<void> {
  const admin = await openRemote(f, org.a1, org.A);
  await admin.channel.send({ t: 'state', states, transitions: [] });
  const version = states.at(-1)!.state.version;
  await until(() => (f.endpoint.status().stateVersion ?? 0) >= version, 'the endpoint adopting the head');
  admin.channel.close('closed');
}

const planeOf = (l: Lab, watch: string) => l.emitted.filter((e) => e.name === 'laneA.plane' && e.payload.watch === watch).map((e) => e.payload);
const messagesOf = (l: Lab, watch: string) => planeOf(l, watch).flatMap((p) => (p.messages as Array<Record<string, unknown>> | undefined) ?? []);
const stateNow = (l: Lab, session = 'la-1') => [...l.emitted].reverse().find((e) => e.name === 'laneA.changed' && e.payload.appSessionId === session)?.payload.state as LaneAState | null | undefined;

async function watched(l: Lab, session = 'la-1'): Promise<string> {
  const { watch } = (await l.cmd('laneA.watch', { appSessionId: session })) as { watch: string };
  await until(() => messagesOf(l, watch).some((m) => m.kind === 'snapshot'), `the snapshot of ${session}`);
  await until(() => stateNow(l, session)?.override !== null && stateNow(l, session)?.override !== undefined, `the status read of ${session}`);
  return watch;
}

const permission = { request: 'toolu_p1', tool: 'Bash', input: { command: 'npm test' }, suggestions: [{ type: 'addRules', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }], behavior: 'allow', destination: 'localSettings' }] };

describe('remote lane A over a real link', { timeout: 30_000 }, () => {
  it('watches a session: its snapshot, its presence’s launch and capabilities, its pending requests and the status read’s override in its state; laneA.list names it', async () => {
    const l = await lab();
    l.plane.raise(permission);
    const watch = await watched(l);
    const snapshot = messagesOf(l, watch).find((m) => m.kind === 'snapshot')!;
    expect(snapshot).toMatchObject({ session: 'la-1', sub: l.plane.upstreams()[0], n: 0, body: { rows: [{ uuid: 'r1' }], presence: { launch: 'L1', bridge: true } } });
    await until(() => (stateNow(l)?.pending.length ?? 0) === 1, 'the pending request restated after the snapshot');
    expect(stateNow(l)).toMatchObject({
      appSessionId: 'la-1',
      engineSessionId: 'la-1',
      bridge: 'live',
      reason: null,
      launch: 'L1',
      sminos: '1.27.12',
      controls: { 'decide.scope': { available: true } },
      turn: { running: false, unknown: false },
      model: STATUS_READ.model,
      effort: null,
      override: { model: null, effort: 'high' },
      catalog: { fingerprint: 'cat-1' },
      pending: [{ request: 'toolu_p1', session: 'la-1', tool: 'Bash' }],
    });
    expect(await l.cmd('laneA.list', undefined)).toEqual({ states: [stateNow(l)] });
    expect(await l.cmd('laneA.state', { appSessionId: 'la-1' })).toEqual(stateNow(l));
    expect(await l.cmd('laneA.catalog', { appSessionId: 'la-1' })).toEqual(l.plane.catalog);
    expect(await l.cmd('laneA.state', { appSessionId: 'la-other' })).toBeNull();
  });

  // UX wave U8d, the fence review's ruling (point 7): the origin a body names rides inside it, so a body another machine
  // sends with one crosses this relay as it came, and the window reads it under the origin rule, not the no-key one.
  // sminos sends no such key today (its plane's `subagents` and `snapshot` bodies), so its sessions read under the
  // no-key rule: their statuses stand while the watch lives.
  it('relays a body that names an origin with the key as the machine sent it', async () => {
    const l = await lab();
    const watch = await watched(l);
    const body = { subagents: [{ agentId: 'a0b1c2d3e4f500001', meta: { agentType: 'general-purpose' }, status: 'running', evidence: 'bridge', running: true }], jobs: [], mcp: [], origin: 'terminal:4242' };
    l.plane.emit('subagents', body);
    await until(() => messagesOf(l, watch).some((m) => m.kind === 'subagents'), 'the subagents message');
    expect(messagesOf(l, watch).find((m) => m.kind === 'subagents')?.body).toEqual(body);
  });

  it('leaves every command but laneA.* to O7’s path, and laneA.* for a machine the link doesn’t answer', async () => {
    const l = await lab();
    expect(await l.route('session.status', { appSessionId: 'app-1' })).toEqual({ ok: true, value: 'manager' });
    const route = routeLaneA(async (_m, name) => (l.base.push({ name }), { ok: true, value: 'manager' }) as unknown as CommandResult<CommandName>, () => null, l.adapter);
    expect(await route('another-machine-ref-01' as MachineRef, 'laneA.list', undefined, { client: l.client, target: l.machine })).toEqual({ ok: true, value: 'manager' });
    expect(l.base.map((b) => b.name)).toEqual(['session.status', 'laneA.list']);
  });

  it('drives each control as an act reaching sminos with its lane A context and DX6 args; a model change carries only what changed; the gaps are refused with their reasons', async () => {
    const l = await lab();
    await watched(l);
    const context = { lane: 'A', session: 'la-1', launch: 'L1' };
    const cases: Array<[CommandName, Record<string, unknown>, string, Record<string, unknown>]> = [
      ['laneA.interrupt', {}, 'interrupt', { session: 'la-1' }],
      ['laneA.command', { name: 'rename', args: 'o9' }, 'command', { session: 'la-1', name: 'rename', args: 'o9' }],
      ['laneA.command', { name: 'compact', args: '' }, 'command', { session: 'la-1', name: 'compact' }],
      ['laneA.btw', { prompt: 'what changed?' }, 'btw', { session: 'la-1', prompt: 'what changed?' }],
      ['laneA.compact', { instructions: 'keep the file list' }, 'compact', { session: 'la-1', instructions: 'keep the file list' }],
      ['laneA.stopAgent', { agentId: 'a1' }, 'stop-agent', { session: 'la-1', agentId: 'a1' }],
      ['laneA.tell', { agentId: 'a1', text: 'look at the tests' }, 'tell', { session: 'la-1', agentId: 'a1', text: 'look at the tests' }],
      ['laneA.model', { effort: 'low' }, 'model', { session: 'la-1', effort: 'low' }],
      ['laneA.model', { model: 'haiku', effort: null }, 'model', { session: 'la-1', model: 'haiku', effort: null }],
    ];
    for (const [name, input, rpc, args] of cases) {
      const before = l.plane.rpcs.length;
      expect(await l.cmd(name, { appSessionId: 'la-1', ...input })).toEqual({ state: 'done', result: {} });
      const sent = l.plane.rpcs.slice(before);
      expect(sent.map((r) => r.rpc)).toEqual([rpc]);
      expect(sent[0].args).toEqual(args);
      expect(sent[0].context).toEqual(context);
      expect(sent[0].member).toBe(org.A);
    }
    expect(await l.cmd('laneA.stopTask', { appSessionId: 'la-1', taskId: 'b1' })).toEqual({ state: 'refused', code: 'unsupported', message: STOP_TASK_GAP });
    expect(await l.cmd('laneA.media', { appSessionId: 'la-1', files: [{ name: 'a.png', mediaType: 'image/png', data: 'iVBORw0KGgo=' }] })).toEqual({ state: 'refused', code: 'unsupported', message: MEDIA_GAP });
    // A session nobody watches here has no launch to fence an act with.
    expect(await l.cmd('laneA.interrupt', { appSessionId: 'la-b' })).toMatchObject({ state: 'refused', code: 'no-bridge' });
  });

  it('answers and decides with DX6’s request digest over the raised input; a scope names the one suggestion by its hash; what lane A can’t carry goes nowhere', async () => {
    const l = await lab();
    const watch = await watched(l);
    const question = { request: 'toolu_q1', tool: 'AskUserQuestion', input: { questions: [{ question: 'Which way?' }] } };
    l.plane.raise(permission);
    l.plane.raise(question);
    await until(() => (stateNow(l)?.pending.length ?? 0) === 2, 'both requests pending');
    const digestOf = async (r: { request: string; tool: string; input: unknown }) => ({ session: 'la-1', request: r.request, tool: r.tool, input_sha256: await inputSha256(r.input as JsonValue) });

    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_p1', answer: { kind: 'permission', decision: 'allow', scope: 'session' } })).toEqual({ outcome: 'delivered' });
    expect(l.plane.of('decide').at(-1)!.args).toEqual({ session: 'la-1', decision: 'allow', scope: { suggestion: 0, sha256: await inputSha256(permission.suggestions[0] as JsonValue), destination: 'session' }, digest: await digestOf(permission) });
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_p1', answer: { kind: 'permission', decision: 'deny', message: 'not now' } })).toEqual({ outcome: 'delivered' });
    expect(l.plane.of('decide').at(-1)!.args).toEqual({ session: 'la-1', decision: 'deny', message: 'not now', digest: await digestOf(permission) });
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_q1', answer: { kind: 'question', answers: { 'Which way?': 'left' } } })).toEqual({ outcome: 'delivered' });
    expect(l.plane.of('answer').at(-1)!.args).toEqual({ session: 'la-1', answers: { 'Which way?': 'left' }, digest: await digestOf(question) });
    const sent = l.plane.rpcs.length;
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_p1', answer: { kind: 'permission', decision: 'deny_and_stop' } })).toMatchObject({ outcome: 'refused', code: 'unsupported' });
    expect(l.plane.rpcs).toHaveLength(sent);

    // Answered in the terminal first: the settlement, never an error.
    l.plane.settle('toolu_q1', 'terminal', 'answered');
    await until(() => stateNow(l)?.settled.some((x) => x.request === 'toolu_q1'), 'the terminal’s settlement');
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_q1', answer: { kind: 'question', answers: { 'Which way?': 'right' } } })).toEqual({
      outcome: 'not_pending',
      settled: { request: 'toolu_q1', session: 'la-1', winner: 'terminal', outcome: 'answered', by: 'terminal', mac: 'm' },
      message: 'already answered: answered by terminal',
    });
    expect(messagesOf(l, watch).some((m) => m.kind === 'settled')).toBe(true);
    // A background request past its window is the terminal's.
    l.plane.raise({ request: 'toolu_bg', tool: 'Bash', input: { command: 'ls' }, agentId: 'a1', deadline: new Date(Date.now() + 100).toISOString() });
    await until(() => stateNow(l)?.pending.some((x) => x.request === 'toolu_bg'), 'the background request');
    await sleep(150);
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_bg', answer: { kind: 'permission', decision: 'allow', scope: 'once' } })).toMatchObject({ outcome: 'not_pending', terminalOnly: true });
    expect(l.plane.rpcs).toHaveLength(sent);
  });

  // U1a §G (correction 5): the daemon's `decide` takes allow or deny, so a dismissal of an asynchronous question is not
  // carried to another machine, whatever that machine's bridge declares; refused before any act is built
  it.each([
    ['declares the dismissal', { ...CAPABILITIES, controls: { ...CAPABILITIES.controls, 'decide.dismiss': { available: true } } }],
    ['declares none', CAPABILITIES],
  ])('refuses an asynchronous question’s dismissal before any act when the bridge %s', async (_says, capabilities) => {
    const l = await lab();
    l.plane.presence.set('la-1', { ...l.plane.presenceOf('la-1'), capabilities });
    await watched(l);
    l.plane.raise({ request: 'toolu_aq', tool: 'mcp__plugin_sminos_ask__ask', input: { questions: [{ question: 'Ship it?' }] }, async: true });
    await until(() => stateNow(l)?.pending.some((x) => x.request === 'toolu_aq'), 'the asynchronous question');
    const sent = l.plane.rpcs.length;
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_aq', answer: { kind: 'permission', decision: 'deny' } })).toEqual({ outcome: 'refused', code: 'unsupported', message: 'dismiss it in the terminal on mini' });
    expect(l.plane.rpcs).toHaveLength(sent);
    expect(stateNow(l)?.acts ?? []).toEqual([]);
  });

  // UC-1 (U1a's Interfaces §B, "A window on another machine", the ruling on Reported 8): the session's machine said `done`
  // to this device's own answer, so main names the request in the state every window of this device reads, until a word
  // of the machine's (the bridge's settlement, a reset, a bridge no longer live) says otherwise; no timer
  describe('an answer the session’s machine said it took', () => {
    const acceptedNow = (l: Lab) => stateNow(l)?.accepted ?? [];
    const answer = (l: Lab, decision: 'allow' | 'deny' = 'allow') => l.cmd('laneA.answer', { appSessionId: 'la-1', request: 'toolu_p1', answer: decision === 'allow' ? { kind: 'permission', decision, scope: 'once' } : { kind: 'permission', decision } });

    it('is named in the state at the machine’s done, through a second window opened meanwhile, until the bridge settles it', async () => {
      const l = await lab();
      await watched(l);
      l.plane.raise(permission);
      await until(() => stateNow(l)?.pending.length === 1, 'the request');
      expect(acceptedNow(l)).toEqual([]);
      const told = l.emitted.length;
      expect(await answer(l)).toEqual({ outcome: 'delivered' });
      expect(acceptedNow(l)).toEqual(['toolu_p1']);
      expect(stateNow(l)?.pending.map((r) => r.request)).toEqual(['toolu_p1']); // the bridge still lists it
      const naming = l.emitted.slice(told).filter((e) => e.name === 'laneA.changed' && ((e.payload.state as LaneAState | null)?.accepted ?? []).includes('toolu_p1'));
      expect(naming.length).toBeGreaterThan(0);
      const other = endableClientRef('page-2');
      const { watch: second } = (await l.cmd('laneA.watch', { appSessionId: 'la-1' }, other)) as { watch: string };
      await until(() => messagesOf(l, second).some((m) => m.kind === 'snapshot'), 'the second window’s snapshot');
      expect(acceptedNow(l)).toEqual(['toolu_p1']);
      l.plane.settle('toolu_p1', 'web', 'allow');
      await until(() => stateNow(l)?.pending.length === 0, 'the settlement');
      expect(acceptedNow(l)).toEqual([]);
    });

    it('is cleared by a reset whose snapshot restates the request, which then waits again', async () => {
      const l = await lab();
      const watch = await watched(l);
      l.plane.raise(permission);
      await until(() => stateNow(l)?.pending.length === 1, 'the request');
      await answer(l);
      expect(acceptedNow(l)).toEqual(['toolu_p1']);
      const [epoch] = l.plane.upstreams();
      l.plane.end(epoch, 'discontinuity');
      await until(() => planeOf(l, watch).some((p) => p.resumed === true), 'the view resumed on a fresh subscription', 10_000);
      await until(() => stateNow(l)?.pending.length === 1, 'the request restated');
      expect(acceptedNow(l)).toEqual([]);
    });

    it('is cleared when the bridge stops being live', async () => {
      const l = await lab();
      await watched(l);
      l.plane.raise(permission);
      await until(() => stateNow(l)?.pending.length === 1, 'the request');
      await answer(l);
      expect(acceptedNow(l)).toEqual(['toolu_p1']);
      l.plane.wide('presence', { ...l.plane.presenceOf('la-1'), bridge: false });
      await until(() => stateNow(l)?.bridge === 'none', 'the bridge gone');
      expect(acceptedNow(l)).toEqual([]);
    });

    const naming = (l: Lab, from: number) => l.emitted.slice(from).filter((e) => e.name === 'laneA.changed' && ((e.payload.state as LaneAState | null)?.accepted ?? []).includes('toolu_p1'));

    it('names nothing for an answer the machine refused', async () => {
      const l = await lab();
      await watched(l);
      l.plane.raise(permission);
      await until(() => stateNow(l)?.pending.length === 1, 'the request');
      const told = l.emitted.length;
      l.plane.handle('decide', () => ({ state: 'failed', error: { code: 'not-pending', message: 'it is no longer pending' } }));
      expect(await answer(l, 'deny')).toMatchObject({ outcome: 'not_pending' });
      expect(naming(l, told)).toEqual([]);
      expect(acceptedNow(l)).toEqual([]);
    });

    it('names nothing for an answer whose outcome is unknown: the link ended with the decision outstanding', async () => {
      const l = await lab();
      await watched(l);
      l.plane.raise(permission);
      await until(() => stateNow(l)?.pending.length === 1, 'the request');
      const told = l.emitted.length;
      l.carriers.at(-1)!.tap.mute = true; // the endpoint's ack and done never reach the link
      const answering = answer(l);
      await until(() => l.plane.runs.some((r) => r.rpc === 'decide'), 'the decision run at sminos');
      l.link.close();
      expect(await answering).toMatchObject({ outcome: 'unknown' });
      expect(naming(l, told)).toEqual([]);
      expect(acceptedNow(l)).toEqual([]);
    });
  });

  it('signs a decision on a session its member doesn’t own once the endpoint asks for step-up, under the same opId', async () => {
    const l = await lab();
    await watched(l, 'la-b');
    l.plane.raise({ ...permission, request: 'toolu_b1' }, 'la-b');
    await until(() => stateNow(l, 'la-b')?.pending.length === 1, 'Bob’s request');
    expect(await l.cmd('laneA.answer', { appSessionId: 'la-b', request: 'toolu_b1', answer: { kind: 'permission', decision: 'allow', scope: 'once' } })).toEqual({ outcome: 'delivered' });
    expect(l.signs()).toBe(1);
    const [decide] = l.plane.of('decide');
    expect(decide).toMatchObject({ args: { session: 'la-b', decision: 'allow' }, context: { lane: 'A', session: 'la-b', launch: 'LB' } });
    expect(l.plane.runs.filter((r) => r.opId === decide.opId)).toHaveLength(1);
  });

  it('sends in order, the second act made only once the first has its outcome, and tracks each send’s fate', async () => {
    const l = await lab();
    await watched(l);
    l.plane.hold('send');
    const first = l.cmd('laneA.send', { appSessionId: 'la-1', text: 'list the files' });
    await until(() => l.plane.of('send').length === 1, 'the first send at sminos');
    const second = l.cmd('laneA.send', { appSessionId: 'la-1', text: 'and count them' });
    await until(() => stateNow(l)?.deliveries.length === 2, 'both sends in the state');
    expect(stateNow(l)!.deliveries.map((d) => d.state), 'both on their way: no outcome yet says the bridge took either').toEqual(['queued', 'queued']);
    await sleep(300);
    // Not created: no copy of it reached the endpoint, so sminos was asked about none.
    expect(l.plane.of('send')).toHaveLength(1);
    expect(l.plane.frames.filter((x) => x.t === 'query')).toHaveLength(1);
    l.plane.release('send');
    expect(await first).toMatchObject({ key: { writer: 'remote/local-machine-ref-0001', seq: expect.any(Number) }, state: 'entered', uuid: 'row-1' });
    expect(await second).toMatchObject({ state: 'entered', uuid: 'row-2' });
    expect(l.plane.of('send').map((r) => r.args.text)).toEqual(['list the files', 'and count them']);
    await until(() => stateNow(l)?.deliveries.every((d) => d.state === 'entered'), 'both entered');

    // A `/` text goes as a command; past sminos's bound a send is unconfirmed; a sminos without `send` predates it.
    expect(await l.cmd('laneA.send', { appSessionId: 'la-1', text: '/clear' })).toMatchObject({ key: null, state: 'refused', code: 'bad-args' });
    l.plane.handle('send', () => ({ state: 'done', result: { submitted: true } }));
    expect(await l.cmd('laneA.send', { appSessionId: 'la-1', text: 'slow' })).toMatchObject({ state: 'unconfirmed' });
    l.plane.handle('send', () => ({ state: 'failed', error: { code: 'unsupported', message: "no RPC 'send' on this machine" } }));
    expect(await l.cmd('laneA.send', { appSessionId: 'la-1', text: 'are you there?' })).toMatchObject({ state: 'refused', code: 'unsupported', reason: 'mini’s sminos predates sends from MAWS: update sminos there' });
    l.plane.handle('send', () => ({ state: 'failed', error: { code: 'refused-delivery', message: 'the turn ended' } }));
    expect(await l.cmd('laneA.send', { appSessionId: 'la-1', text: 'too late' })).toMatchObject({ state: 'refused', code: 'refused-delivery' });
  });

  it('keeps a session’s send lane past its last watch: a send after a reopen is made only once the one before has its outcome', async () => {
    const l = await lab();
    const first = await watched(l);
    l.plane.hold('send');
    const before = l.cmd('laneA.send', { appSessionId: 'la-1', text: 'list the files' });
    await until(() => l.plane.of('send').length === 1, 'the first send at sminos');
    await l.cmd('laneA.unwatch', { appSessionId: 'la-1', watch: first });
    await until(() => stateNow(l) === null, 'the state cleared with the last watch');
    await watched(l);
    const after = l.cmd('laneA.send', { appSessionId: 'la-1', text: 'and count them' });
    await until(() => stateNow(l)?.deliveries.some((d) => d.state === 'queued'), 'the second send queued behind the first');
    await sleep(300);
    expect(l.plane.of('send')).toHaveLength(1);
    expect(l.plane.frames.filter((x) => x.t === 'query')).toHaveLength(1);
    l.plane.release('send');
    expect(await before).toMatchObject({ state: 'entered' });
    expect(await after).toMatchObject({ state: 'entered' });
    expect(l.plane.of('send').map((r) => r.args.text)).toEqual(['list the files', 'and count them']);
  });

  it('shows a control’s act in flight with its progress, and clears it at its outcome before the command answers', async () => {
    const l = await lab();
    await watched(l);
    expect(stateNow(l)!.acts).toEqual([]);
    l.plane.hold('stop-agent');
    const stopping = l.cmd('laneA.stopAgent', { appSessionId: 'la-1', agentId: 'a1' });
    await until(() => stateNow(l)?.acts?.[0]?.progress === 'accepted', 'the act accepted by the endpoint');
    await until(() => l.plane.of('stop-agent').length === 1, 'the act at sminos, held');
    const [inFlight] = stateNow(l)!.acts!;
    expect(inFlight).toEqual({ id: expect.any(String), control: 'stop-agent', target: 'a1', progress: 'accepted', at: expect.any(String) });
    expect(inFlight.id).toBe(l.plane.of('stop-agent')[0].opId);
    l.plane.release('stop-agent');
    expect(await stopping).toEqual({ state: 'done', result: {} });
    expect(stateNow(l)!.acts).toEqual([]);
  });

  // The architect's ask (M9's renderer half, "Grade refusal"): a member who only views a session is refused `grade` by the
  // endpoint, and nothing of it stays pending.
  it('refuses a control and a send on a session its member only views, worded from `grade`; neither stays pending', async () => {
    const l = await lab();
    await watched(l, 'la-v');
    expect(stateNow(l, 'la-v')).toMatchObject({ bridge: 'live', launch: 'LV' });
    const words = { state: 'refused', code: 'grade', message: 'you can’t do that on this session' };
    // Stop's refusal is UC-7.5's (UX wave U9, M1); the rest keep the grade's words
    expect(await l.cmd('laneA.interrupt', { appSessionId: 'la-v' })).toEqual({ ...words, message: 'Not stopped: you can read this session but not act on it' });
    expect(await l.cmd('laneA.command', { appSessionId: 'la-v', name: 'rename', args: 'x' })).toEqual(words);
    expect(stateNow(l, 'la-v')!.acts).toEqual([]);
    const sent = (await l.cmd('laneA.send', { appSessionId: 'la-v', text: 'hello' })) as { key: { writer: string; seq: number }; state: string; code?: string; reason?: string };
    expect(sent).toMatchObject({ state: 'refused', code: 'grade', reason: 'you can’t do that on this session' });
    expect(stateNow(l, 'la-v')!.deliveries).toEqual([expect.objectContaining({ key: sent.key, state: 'refused', reason: 'you can’t do that on this session' })]);
    expect(l.plane.rpcs.filter((r) => r.args.session === 'la-v')).toEqual([]); // the endpoint refused each before sminos
  });

  it('carries the link in the state: up with this device’s member and class; down, every control refused with its reason and no act made', async () => {
    const l = await lab({ upGraceMs: 200 });
    await watched(l);
    expect(stateNow(l)!.link).toEqual({ state: 'up', refusal: null, carrier: 'direct', member: org.A, clientClass: 'native-mac', rights: l.link.caps()!.machine.grades, reason: null });
    l.direct.dead = true;
    l.carriers.at(-1)!.carrier.close('dropped');
    await until(() => stateNow(l)?.link?.state === 'down', 'the link down past its grace', 10_000);
    expect(stateNow(l)!.link).toMatchObject({ carrier: null, reason: 'mini isn’t reachable' });
    const sent = l.plane.rpcs.length;
    expect(await l.cmd('laneA.interrupt', { appSessionId: 'la-1' })).toEqual({ state: 'refused', code: 'offline', message: 'mini isn’t reachable' });
    expect(await l.cmd('laneA.send', { appSessionId: 'la-1', text: 'hello?' })).toMatchObject({ key: null, state: 'refused', code: 'offline' });
    expect(l.plane.rpcs).toHaveLength(sent);
    l.direct.dead = false;
    l.link.probe('network');
    await until(() => stateNow(l)?.link?.state === 'up', 'the link up again', 15_000);
    expect(stateNow(l)!.link!.reason).toBeNull();
  });

  it('resolves an act whose answers were lost to its outcome, with one effect', async () => {
    const l = await lab();
    await watched(l);
    l.carriers.at(-1)!.tap.mute = true; // nothing the endpoint says reaches the link: no ack, no done
    const interrupting = l.cmd('laneA.interrupt', { appSessionId: 'la-1' });
    await until(() => l.plane.runs.some((r) => r.rpc === 'interrupt'), 'the interrupt run at sminos');
    l.carriers.at(-1)!.carrier.close('dropped');
    expect(await interrupting).toEqual({ state: 'done', result: {} });
    expect(l.plane.runs.filter((r) => r.rpc === 'interrupt')).toHaveLength(1);
  });

  it('refuses an act sealed for the session’s earlier launch `context`', async () => {
    const l = await lab();
    await watched(l);
    // sminos's record moves to the next launch before the plane's presence says so.
    l.plane.s.send({ t: 'member', ...laneAMember({ launch: 'L2' }) });
    await until(() => l.f.endpoint.rl10.members.get('la-1')?.launch === 'L2', 'the new launch');
    expect(await l.cmd('laneA.interrupt', { appSessionId: 'la-1' })).toMatchObject({ state: 'refused', code: 'context' });
    expect(l.plane.of('interrupt')).toHaveLength(0);
  });

  it('keeps the view across a dropped channel and a carrier switch, every message once and no reset; then pages older rows and answers a read through the watch’s subscription', async () => {
    const l = await lab({ relay: true });
    expect(l.link.carrier()).toBe('relay');
    const watch = await watched(l);
    const chunk = (i: number) => ({ turnId: 't1', agentId: null, step: 1, chunkIndex: i, chunk: { kind: 'text', index: 0, text: `${i} ` } });
    const sent: number[] = [];
    for (let i = 0; i < 3; i++) sent.push(...l.plane.emit('chunk', chunk(i)));
    const numbered = () => messagesOf(l, watch).filter((m) => m.kind === 'chunk').map((m) => m.n as number);
    await until(() => numbered().length === 3, 'the first chunks');
    // The relay socket cut: every channel on it ends; the link reconnects (the direct carrier still dead).
    l.relays.at(-1)!.close();
    for (let i = 3; i < 6; i++) sent.push(...l.plane.emit('chunk', chunk(i)));
    await until(() => numbered().length === 6, 'the chunks sent while the channel was down', 15_000);
    // The direct address answers again: a probe switches the link to it.
    l.direct.dead = false;
    l.link.probe('network');
    await until(() => l.link.carrier() === 'direct', 'the switch to direct', 15_000);
    for (let i = 6; i < 9; i++) sent.push(...l.plane.emit('chunk', chunk(i)));
    await until(() => numbered().length === 9, 'the chunks after the switch', 15_000);
    expect(numbered()).toEqual(sent);
    expect(new Set(numbered()).size).toBe(9);
    expect(planeOf(l, watch).some((p) => p.reset === true)).toBe(false);
    expect(l.plane.upstreams()).toHaveLength(1); // one upstream throughout: each resume a replay
    expect(stateNow(l)?.turn.running).toBe(true);

    expect(await l.cmd('laneA.read', { appSessionId: 'la-1', watch, kind: 'rows', args: { before: 'r1', limit: 50 } })).toEqual({ ok: true, result: { requested: true } });
    const [epoch] = l.plane.upstreams();
    await until(() => l.plane.frames.some((x) => x.t === 'rows' && x.sub === epoch && x.before === 'r1'), 'rows asked on the watch’s upstream');
    await until(() => messagesOf(l, watch).some((m) => m.kind === 'rows'), 'the older rows on the plane');
    expect(messagesOf(l, watch).find((m) => m.kind === 'rows')!.body).toEqual({ rows: [{ uuid: 'older-r1' }], before: 'r1', more: false });
    expect(await l.cmd('laneA.read', { appSessionId: 'la-1', watch, kind: 'mcp' })).toEqual({ ok: true, result: { servers: [{ name: 'github', status: 'connected' }] } });
  });

  // Landing fix wave: a drop the link recovers by replay (the endpoint's `subbed replay`, then only what came after the
  // cursor) is told to the page as a resume, never a reset, so an ask the drop lost is asked again on an idle session.
  it('tells a quiet replay resume after a dropped channel as resumed, with no reset and none on the first subscription', async () => {
    const l = await lab();
    const watch = await watched(l);
    await until(() => messagesOf(l, watch).some((m) => m.kind === 'snapshot'), 'the first snapshot');
    expect(planeOf(l, watch).some((p) => p.resumed === true)).toBe(false); // the first subscription's `subbed` is no resume
    const before = planeOf(l, watch).length;
    l.carriers.at(-1)!.carrier.close('dropped'); // the channel drops; the session stays idle: nothing to replay
    await until(() => planeOf(l, watch).slice(before).some((p) => p.resumed === true), 'the resume after the replay', 15_000);
    const after = planeOf(l, watch).slice(before);
    expect(after.some((p) => p.reset === true)).toBe(false);
    expect(after.flatMap((p) => (p.messages as Array<{ kind: string }> | undefined) ?? []).some((m) => m.kind === 'snapshot')).toBe(false);
    expect(l.plane.upstreams()).toHaveLength(1); // one upstream throughout: the resume a replay
  });

  it('resets the view cleanly when the endpoint ends its subscription: paused, then reset, the fresh snapshot and the pending set again, then resumed', async () => {
    const l = await lab();
    const watch = await watched(l);
    l.plane.raise(permission);
    await until(() => stateNow(l)?.pending.length === 1, 'the request');
    const [epoch] = l.plane.upstreams();
    l.plane.end(epoch, 'discontinuity'); // sminos ends it: the endpoint ends the device's `unavailable`
    await until(() => planeOf(l, watch).some((p) => p.resumed === true), 'the view resumed on a fresh subscription', 10_000);
    const tail = planeOf(l, watch).slice(planeOf(l, watch).findIndex((p) => typeof p.paused === 'string'));
    expect(tail[0]).toMatchObject({ paused: 'unavailable' });
    expect(tail[1]).toMatchObject({ reset: true });
    expect((tail[2].messages as Array<{ kind: string }>)[0].kind).toBe('snapshot');
    expect(tail.findIndex((p) => p.resumed === true)).toBe(3);
    await until(() => tail.length > 4 || planeOf(l, watch).length > tail.length, 'the pending set after it');
    await until(() => stateNow(l)?.pending.length === 1, 'the request restated');
    expect(l.plane.upstreams()).toHaveLength(1);
    expect(l.plane.upstreams()[0]).not.toBe(epoch);
  });

  it('opens the view afresh when a message was too large to carry: a reset, then the new subscription’s snapshot', async () => {
    const l = await lab();
    const watch = await watched(l);
    const [epoch] = l.plane.upstreams();
    l.plane.emit('chunk', { turnId: 't1', agentId: null, step: 1, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'x'.repeat(5 * 1024 * 1024) } });
    await until(() => planeOf(l, watch).some((p) => p.reset === true), 'the reset', 10_000);
    const from = planeOf(l, watch).findIndex((p) => p.reset === true);
    await until(() => planeOf(l, watch).length > from + 1, 'the fresh snapshot');
    expect((planeOf(l, watch)[from + 1].messages as Array<{ kind: string }>)[0].kind).toBe('snapshot');
    expect(messagesOf(l, watch).some((m) => m.kind === 'chunk')).toBe(false); // the message never went out half-read
    await until(() => l.plane.upstreams().length === 1 && l.plane.upstreams()[0] !== epoch, 'one fresh upstream');
  });

  // The O9 M10 sitting: the engine record is not idle while only background work runs (2.1.312's `shell` beside a
  // background shell, `busy` while background agents work), and Stop interrupted nothing there.
  it('runs no turn while only background work does: `shell`, and `busy` after the main turn’s end row, until a turn runs again', async () => {
    const l = await lab();
    await watched(l);
    let n = 0;
    const row = (fields: Record<string, unknown>) => ({ row: { uuid: `r-${++n}`, parentUuid: null, timestamp: '2026-10-29T18:57:00.000Z', ...fields } });
    const record = (status: string) => l.plane.wide('presence', { ...l.plane.presenceOf('la-1'), record: { status } });
    record('busy'); // no row of the snapshot marks a turn: the record says alone
    await until(() => stateNow(l)?.turn.running === true, 'the record running');
    record('shell');
    await until(() => stateNow(l)?.turn.running === false, 'a background shell beside an idle loop');
    l.plane.emit('row', row({ type: 'user', origin: { kind: 'human' }, message: { role: 'user', content: 'Spawn two agents.' } }));
    record('busy');
    await until(() => stateNow(l)?.turn.running === true, 'the turn the prompt opened');
    l.plane.emit('row', row({ type: 'system', subtype: 'turn_duration', durationMs: 11_000 }));
    await until(() => stateNow(l)?.turn.running === false, 'the turn ended, its agents working on');
    expect(stateNow(l)?.turn).toEqual({ running: false, unknown: false });
  });

  it('reads a main-loop step-end’s model and effort when it carries them, and the status read’s model without; the message goes on as sent', async () => {
    const l = await lab();
    const watch = await watched(l);
    l.plane.emit('chunk', { turnId: 't1', agentId: null, step: 1, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'hi' } });
    await until(() => stateNow(l)?.turn.running === true, 'the turn running from its open step');
    l.plane.emit('step-end', { turnId: 't1', agentId: null, step: 1 });
    await until(() => stateNow(l)?.turn.running === false, 'the step closed');
    expect(stateNow(l)).toMatchObject({ model: STATUS_READ.model, effort: null });
    expect(messagesOf(l, watch).filter((m) => m.kind === 'step-end').at(-1)!.body).toEqual({ turnId: 't1', agentId: null, step: 1 });
    // From here the fake machine's own producer (sminos 1.27.12's fields): a step-end names what its start carried.
    l.plane.step({ k: 'step-start', turnId: 't2', agentId: null, step: 1, model: 'claude-haiku-4-5', effort: 'low' });
    l.plane.step({ k: 'chunk', turnId: 't2', agentId: null, step: 1, chunkIndex: 0, chunk: { kind: 'text', index: 0, text: 'hi' } });
    l.plane.step({ k: 'step-end', body: { turnId: 't2', agentId: null, step: 1, t: 1730000000000 } });
    await until(() => stateNow(l)?.model === 'claude-haiku-4-5', 'the model the step ran on');
    expect(stateNow(l)).toMatchObject({ effort: 'low', override: { model: null, effort: 'high' } });
    expect(messagesOf(l, watch).filter((m) => m.kind === 'step-end').at(-1)!.body).toEqual({ turnId: 't2', agentId: null, step: 1, t: 1730000000000, model: 'claude-haiku-4-5', effort: 'low' });
    // A watch that joins mid-step learns the snapshot's model and no effort: the first watch's effort stands.
    l.plane.step({ k: 'step-start', turnId: 't3', agentId: null, step: 1, model: 'claude-opus-4-5', effort: 'max' });
    const late = endableClientRef('page-late');
    const { watch: joined } = (await l.cmd('laneA.watch', { appSessionId: 'la-1' }, late)) as { watch: string };
    await until(() => messagesOf(l, joined).some((m) => m.kind === 'snapshot'), 'the late watch’s snapshot');
    l.plane.step({ k: 'step-end', body: { turnId: 't3', agentId: null, step: 1, t: 1730000000001 } });
    await until(() => messagesOf(l, joined).some((m) => m.kind === 'step-end'), 'the late watch’s step-end');
    expect(messagesOf(l, joined).find((m) => m.kind === 'step-end')!.body).toEqual({ turnId: 't3', agentId: null, step: 1, t: 1730000000001, model: 'claude-opus-4-5' });
    await until(() => stateNow(l)?.effort === 'max', 'the first watch’s step-end, which saw the start');
    // A request that named no effort ran at the default: `effort: null` is observed, and replaces the last one.
    l.plane.step({ k: 'step-start', turnId: 't4', agentId: null, step: 1, model: 'claude-opus-4-5', effort: null });
    l.plane.step({ k: 'step-end', body: { turnId: 't4', agentId: null, step: 1, t: 1730000000002 } });
    await until(() => stateNow(l)?.effort === null, 'the default effort observed');
    expect(messagesOf(l, watch).filter((m) => m.kind === 'step-end').at(-1)!.body).toEqual({ turnId: 't4', agentId: null, step: 1, t: 1730000000002, model: 'claude-opus-4-5', effort: null });
    late.end();
  });

  // sminos 1.27.14: the plane carries no mode; the bridge's `read status` carries the one the session last reported
  it('takes the mode the session reported from its status read, from a bridge of sminos 1.27.14 on', async () => {
    const l = await lab();
    const report = { permissionMode: 'plan', permissionModeAt: 1_761_700_000_000, permissionModeFrom: 'permission_mode_changed' };
    l.plane.presence.set('la-1', { ...l.plane.presenceOf('la-1'), capabilities: { ...CAPABILITIES, sminos: '1.27.14' } });
    l.plane.statuses.set('la-1', { ...STATUS_READ, ...report });
    l.plane.statuses.set('la-b', { ...STATUS_READ, ...report }); // la-b's bridge is sminos 1.27.12
    await watched(l);
    expect(stateNow(l)?.mode).toEqual({ mode: 'plan', at: 1_761_700_000_000, from: 'permission_mode_changed' });
    await watched(l, 'la-b');
    expect(stateNow(l, 'la-b')?.mode).toBeNull();
    // the session resumed in a new process (another launch), which has reported nothing: the earlier read says nothing of it
    l.plane.wide('presence', { ...l.plane.presenceOf('la-1'), launch: 'L9' });
    await until(() => stateNow(l)?.launch === 'L9', 'the new launch');
    expect(stateNow(l)?.mode).toBeNull();
  });

  // sminos 1.27.16: the presence carries the bridge's mode, so an idle session's switch shows with no status read; an
  // older presence never overrides a newer read
  it('takes an idle session’s switch from its presence, the later of it and the status read', async () => {
    const l = await lab();
    const caps = { ...CAPABILITIES, sminos: '1.27.16' };
    l.plane.presence.set('la-1', { ...l.plane.presenceOf('la-1'), capabilities: caps });
    l.plane.statuses.set('la-1', { ...STATUS_READ, permissionMode: 'plan', permissionModeAt: 1_761_700_000_000, permissionModeFrom: 'permission_mode_changed' });
    await watched(l);
    expect(stateNow(l)?.mode).toEqual({ mode: 'plan', at: 1_761_700_000_000, from: 'permission_mode_changed' });
    l.plane.wide('presence', { ...l.plane.presenceOf('la-1'), capabilities: caps, mode: { mode: 'plan', at: 1_761_600_000_000 } }); // older
    l.plane.wide('presence', { ...l.plane.presenceOf('la-1'), capabilities: caps, mode: { mode: 'acceptEdits', at: 1_761_700_005_000 } }); // Shift+Tab
    await until(() => stateNow(l)?.mode?.mode === 'acceptEdits', 'the switch from the presence');
    expect(stateNow(l)?.mode).toEqual({ mode: 'acceptEdits', at: 1_761_700_005_000, from: 'presence' });
  });

  it('ends a watch at laneA.unwatch and at its page’s end; the last one’s end clears the session’s state', async () => {
    const l = await lab();
    const first = await watched(l);
    const other = endableClientRef('page-2');
    const { watch: second } = (await l.cmd('laneA.watch', { appSessionId: 'la-1' }, other)) as { watch: string };
    await until(() => messagesOf(l, second).some((m) => m.kind === 'snapshot'), 'the second watch’s own snapshot');
    expect(l.plane.upstreams()).toHaveLength(2);
    await l.cmd('laneA.unwatch', { appSessionId: 'la-1', watch: first });
    await until(() => l.plane.upstreams().length === 1, 'the first upstream ended');
    expect(stateNow(l)).not.toBeNull();
    other.end();
    await until(() => stateNow(l) === null, 'the state cleared');
    await until(() => l.plane.upstreams().length === 0, 'every upstream ended');
    expect(await l.cmd('laneA.list', undefined)).toEqual({ states: [] });
  });
});


// 2026-11-06 (the remote lane A drill-in): `laneA.watch` with an agent target is a watch of that subagent's own
// transcript, over an RL2 stream naming the agent (`rl2.agent-scope`) and its own upstream in sminos; it reads, pages,
// resumes and resets as the session's watch does (M9's view rules), and the session's state stays its main watch's.
describe('a subagent’s own transcript over a real link', { timeout: 30_000 }, () => {
  const AGENT = 'ab5e2e00000000001';
  async function agentWatched(l: Lab, watchMain = true): Promise<{ main: string | null; agent: string }> {
    const main = watchMain ? await watched(l) : null;
    const { watch: agent } = (await l.cmd('laneA.watch', { appSessionId: 'la-1', agentId: AGENT })) as { watch: string };
    await until(() => messagesOf(l, agent).some((m) => m.kind === 'snapshot'), 'the agent’s snapshot');
    return { main, agent };
  }

  it('holds an upstream of the agent’s own beside the session’s: its snapshot and rows under its watch alone, the state the main watch’s', async () => {
    const l = await lab();
    const { main, agent } = await agentWatched(l);
    expect(l.plane.agentUpstreams(AGENT)).toHaveLength(1);
    expect(l.plane.upstreams()).toHaveLength(1);
    expect(l.plane.frames.find((x) => x.t === 'subscribe' && x.sub === l.plane.agentUpstreams(AGENT)[0])).toMatchObject({ session: 'la-1', agentId: AGENT });
    expect(messagesOf(l, agent).find((m) => m.kind === 'snapshot')!.body).toMatchObject({ rows: [{ uuid: `${AGENT}-r1` }], more: true });
    const state = JSON.stringify(stateNow(l));
    l.plane.emitAgent(AGENT, 'row', { row: { uuid: `${AGENT}-r2` }, agentId: AGENT });
    l.plane.emit('row', { row: { uuid: 'm2' }, agentId: null });
    await until(() => messagesOf(l, agent).some((m) => m.kind === 'row') && messagesOf(l, main!).some((m) => m.kind === 'row'), 'each transcript’s row');
    expect(messagesOf(l, agent).filter((m) => m.kind === 'row').map((m) => (m.body as { row: { uuid: string } }).row.uuid)).toEqual([`${AGENT}-r2`]);
    expect(messagesOf(l, main!).filter((m) => m.kind === 'row').map((m) => (m.body as { row: { uuid: string } }).row.uuid)).toEqual(['m2']);
    l.plane.raise(permission);
    await until(() => stateNow(l)?.pending.length === 1, 'the request in the session’s state');
    expect(messagesOf(l, agent).some((m) => m.kind === 'raised')).toBe(false);
    expect(JSON.parse(state).appSessionId).toBe('la-1');
    expect(((await l.cmd('laneA.list', undefined)) as { states: unknown[] }).states).toHaveLength(1);
  });

  it('pages the agent’s older rows through its watch, and refuses the session’s reads on it', async () => {
    const l = await lab();
    const { agent } = await agentWatched(l);
    const [epoch] = l.plane.agentUpstreams(AGENT);
    expect(await l.cmd('laneA.read', { appSessionId: 'la-1', watch: agent, kind: 'rows', args: { before: `${AGENT}-r1`, limit: 100 } })).toEqual({ ok: true, result: { requested: true } });
    await until(() => l.plane.frames.some((x) => x.t === 'rows' && x.sub === epoch && x.agentId === AGENT), 'rows asked of the agent’s upstream');
    await until(() => messagesOf(l, agent).some((m) => m.kind === 'rows'), 'the older rows on the agent’s watch');
    expect(messagesOf(l, agent).find((m) => m.kind === 'rows')!.body).toEqual({ rows: [{ uuid: `older-${AGENT}-r1` }], before: `${AGENT}-r1`, more: false });
    for (const kind of ['mcp', 'status', 'diff'] as const) expect(await l.cmd('laneA.read', { appSessionId: 'la-1', watch: agent, kind }), kind).toMatchObject({ ok: false, code: 'unsupported' });
    expect(l.plane.frames.some((x) => (x.t === 'read' || x.t === 'diff') && x.sub === epoch)).toBe(false);
  });

  it('keeps the agent’s view across a dropped channel with no reset, and resets it cleanly when sminos ends its upstream', async () => {
    const l = await lab();
    const { agent } = await agentWatched(l, false);
    const [epoch] = l.plane.agentUpstreams(AGENT);
    l.plane.emitAgent(AGENT, 'row', { row: { uuid: `${AGENT}-r2` }, agentId: AGENT });
    await until(() => messagesOf(l, agent).some((m) => m.kind === 'row'), 'the agent’s row');
    let before = planeOf(l, agent).length;
    l.carriers.at(-1)!.carrier.close('dropped');
    await until(() => planeOf(l, agent).slice(before).some((p) => p.resumed === true), 'the resume after the drop', 15_000);
    expect(planeOf(l, agent).slice(before).some((p) => p.reset === true)).toBe(false);
    expect(l.plane.agentUpstreams(AGENT)).toEqual([epoch]); // the resume a replay of the same upstream
    before = planeOf(l, agent).length;
    l.plane.end(epoch, 'discontinuity');
    await until(() => planeOf(l, agent).slice(before).some((p) => p.resumed === true), 'the view resumed on a fresh upstream', 10_000);
    const tail = planeOf(l, agent).slice(before);
    expect(tail[0]).toMatchObject({ paused: 'unavailable' });
    expect(tail[1]).toMatchObject({ reset: true });
    expect((tail[2].messages as Array<{ kind: string; body: unknown }>)[0]).toMatchObject({ kind: 'snapshot', body: { rows: [{ uuid: `${AGENT}-r1` }] } });
    expect(l.plane.agentUpstreams(AGENT)).toHaveLength(1);
    expect(l.plane.agentUpstreams(AGENT)[0]).not.toBe(epoch);
    expect(l.plane.frames.filter((x) => x.t === 'subscribe').every((x) => x.agentId === AGENT)).toBe(true);
  });

  it('refuses a watch of the agent on an endpoint that lists no `rl2.agent-scope`, and ends one a channel to such an endpoint meets `not-offered`', async () => {
    endpointCaps.list.splice(0, Infinity, ...endpointCaps.full.filter((c) => c !== 'rl2.agent-scope'));
    cleanups.push(() => void endpointCaps.list.splice(0, Infinity, ...endpointCaps.full));
    const l = await lab();
    const refused = await l.route('laneA.watch', { appSessionId: 'la-1', agentId: AGENT });
    expect(refused).toMatchObject({ ok: false, error: { message: expect.stringMatching(/update MAWS on mini/) } });
    expect(l.plane.frames.some((x) => x.t === 'subscribe')).toBe(false);
    // a watch taken while no channel says what the endpoint lists ends at the first that does
    l.direct.dead = true;
    l.carriers.at(-1)!.carrier.close('dropped');
    await until(() => l.link.state() !== 'up' || l.link.peerCapabilities() === null, 'the channel down');
    const { watch } = (await l.cmd('laneA.watch', { appSessionId: 'la-1', agentId: AGENT })) as { watch: string };
    l.direct.dead = false;
    await until(() => planeOf(l, watch).some((p) => p.ended === 'not-offered'), 'the watch ended not-offered', 15_000);
    expect(l.plane.frames.some((x) => x.t === 'subscribe')).toBe(false);
  });
});
