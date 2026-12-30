// Actions to their executing side (O10 M7; RL4, RL §4.7; acceptance 3's action cases). Every action reaches a started,
// enrolled endpoint through a real RL2 channel (the direct listener, at loopback), and goes to the side that runs it:
//   - lane B to the engine host's ledger: the fake services answer `host.op` and `host.opQuery` with the engine host's
//     own commands (src/engine-host/ops.ts) over a real ledger file and a stand-in handler table;
//   - lane A to sminos over the real RL10 socket, where a fake sminos plays the ledger's side;
//   - the endpoint's own (`endpoint.grant`, `endpoint.state`) to its own ledger.
// The org: A, an admin who owns the machine (device a1); B, a member (b1).
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { actionFingerprint, base64urlEncode, generateSigningKey, keyId, memoryOrgView, NO_CERTIFICATES, OP_HORIZON_S, signRecord, SIGNING_DOMAINS, type Action, type Channel, type ChannelMessage, type Grant, type SignedOrgState, type SigningKey } from 'org-protocol';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SoftwareAuthenticator } from '../../apps/org-protocol/test-support/authenticator.ts';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import type { SessionEvent } from '@shared/graph/events';
import type { HandlerContext } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { OpLedger } from '@shared/host/op-ledger';
import { requestDigestOf } from '@shared/host/request-digest';
import type { CommandInput } from '@shared/ipc/schema';
import { validateCommandInput } from '@shared/ipc/validate';
import { opCommands } from '../../src/engine-host/ops';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import { EndpointState } from '../../src/endpoint/state/store';
import { dialDirect } from './carriers';
import { fakeServices, type FakeServices } from './fake-services';
import { endorsed, genesis, iso, memberId, newDevice, revokedDevice, successor, type TestDevice } from './org-fixtures';
import { FakeSminos, type Frame } from './rl10/fake-sminos';

const ORG = 'org-m7';
const TAILNET = '100.101.102.105';
const HUB = 'http://127.0.0.1:9';
const CHECKOUT = '/work/m7';
const PROJECT = 'proj-m7';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const A = memberId();
const B = memberId();
let a1: TestDevice;
let b1: TestDevice;
let recovery: SigningKey;
let hostDir: string;

beforeAll(async () => {
  a1 = await newDevice('a1');
  b1 = await newDevice('b1');
  recovery = await generateSigningKey();
});

// ---- The engine host, as `mawsd` dispatches to it -------------------------------------------------------------------

const PENDING = { kind: 'question.requested', requestId: 'rq-1', toolUseId: 't1', questions: [{ question: 'which?' }] } as unknown as SessionEvent;
const CTX = { client: {} } as HandlerContext;

/** The engine host: its sessions (appSessionId → launch and engine id), its handlers, and its ledger file. */
function engineHost() {
  const sessions: Record<string, { launchId: string; engineSessionId: string }> = {
    'app-own': { launchId: 'launch-1', engineSessionId: 'eng-own' },
    'app-shared': { launchId: 'launch-1', engineSessionId: 'eng-shared' },
  };
  const runs: string[] = [];
  let held: Promise<void> | null = null;
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>([
    ['session.send', async (input) => (runs.push(`send ${(input as { content: string }).content}`), { messageUuid: null, disposition: 'queued', queueId: `q${runs.length}` })],
    ['session.answer', async () => (runs.push('answer'), { outcome: 'delivered' })],
    ['session.interrupt', async () => (await held, runs.push('interrupt'), { stillQueued: [], cancelled: [] })],
  ]);
  let ops = opCommands({
    ledger: OpLedger.open(hostDir, 'ops.jsonl'),
    handler: (name) => handlers.get(name),
    status: (id) => sessions[id] ?? null,
    pending: (id, requestId) => (requestId === 'rq-1' && sessions[id] !== undefined ? PENDING : null),
  });
  const ok = (value: unknown): HostResponse => ({ t: 'res', id: '0', ok: true, value });
  const no = (code: 'unknown_command' | 'internal' | 'invalid_input'): HostResponse => ({ t: 'res', id: '0', ok: false, error: { code, message: code } });
  const dispatch = async (owner: string, name: string, input: unknown): Promise<HostResponse> => {
    // The machine's index holds no record of these sessions (P5 O7 M2): the engine host places each.
    if (owner === 'machine' && name === 'session.get') return ok(null);
    if (owner !== 'engine-host') return no('unknown_command');
    const { appSessionId, requestId } = (input ?? {}) as { appSessionId?: string; requestId?: string };
    if (name === 'session.status') return appSessionId !== undefined && sessions[appSessionId] !== undefined ? ok({ appSessionId, ...sessions[appSessionId] }) : no('internal');
    if (name === 'session.pendingRequest') return ok({ event: requestId === 'rq-1' ? PENDING : null });
    if (name === 'host.op' || name === 'host.opQuery') {
      // The runtime checks every input against the registry before a handler sees it.
      const checked = validateCommandInput(name, input);
      if (!checked.ok) return no('invalid_input');
      return ok(name === 'host.op' ? await ops.op(checked.value as CommandInput<'host.op'>, CTX) : ops.opQuery(checked.value as CommandInput<'host.opQuery'>));
    }
    return no('unknown_command');
  };
  return {
    sessions,
    runs,
    dispatch,
    /** The interrupts from now on held until the returned release. */
    holdInterrupt: (): (() => void) => {
      let release!: () => void;
      held = new Promise<void>((resolve) => (release = resolve));
      return release;
    },
    /** The engine host killed and started again: its ledger read from the file. */
    restart: () => {
      ops = opCommands({ ledger: OpLedger.open(hostDir, 'ops.jsonl'), handler: (name) => handlers.get(name), status: (id) => sessions[id] ?? null, pending: () => PENDING });
    },
  };
}

// ---- A started, enrolled endpoint -----------------------------------------------------------------------------------

type Fixture = {
  endpoint: Endpoint;
  services: FakeServices;
  host: ReturnType<typeof engineHost>;
  records: Map<string, SessionRecord>;
  ref: string;
  key: SigningKey;
  chain: SignedOrgState[];
  port: () => number;
  sminos?: FakeSminos;
};
const started: Fixture[] = [];

afterEach(async () => {
  for (const f of started.splice(0)) {
    f.sminos?.close();
    await f.endpoint.stop();
    f.services.cleanup();
  }
  if (hostDir !== undefined) fs.rmSync(hostDir, { recursive: true, force: true });
});

type Options = { services?: FakeServices; host?: ReturnType<typeof engineHost>; records?: Map<string, SessionRecord>; chain?: SignedOrgState[]; key?: SigningKey };

async function start(options: Options = {}): Promise<Fixture> {
  if (options.host === undefined) {
    hostDir = fs.mkdtempSync(join(tmpdir(), 'm7-host-'));
    fs.chmodSync(hostDir, 0o700);
  }
  const host = options.host ?? engineHost();
  const services = options.services ?? fakeServices();
  services.dispatch = (owner, name, input) => host.dispatch(owner, name, input);
  const ref = services.machine.ref;
  const key = options.key ?? (await generateSigningKey(true));
  let chain = options.chain;
  if (chain === undefined) {
    const kid = await keyId(key.pub);
    const s1 = await genesis(ORG, A, a1, recovery);
    const s2 = await successor(s1, [a1], (s) => {
      s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device] });
      s.machines.push({ name: 'mini', ref, pub: key.pub, owners: [A] });
      s.machineNames.push({ name: 'mini', ref });
    });
    chain = [s1, s2];
    const state = EndpointState.open(services.machine.stateDir);
    state.setMachineKey({ version: 1, keyId: kid, jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: iso(Date.now()) });
    state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
    state.setEnrollment({ version: 1, state: 'org-listed', name: 'mini', ref, org: ORG, hub: HUB, enrollment: 'e'.repeat(32), credentials: { clientId: 'id', clientSecret: 'secret' }, at: iso(Date.now()) });
    state.setOrg({ version: 1, org: ORG, pinned: { roots: s1.state.root.keys, recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
    await new EndpointOrg(state, { log: () => {} }).adopt(chain, []);
  }
  let port = 0;
  const listen = (server: Server) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve((port = (server.address() as AddressInfo).port)));
    });
  const records =
    options.records ??
    new Map<string, SessionRecord>([
      ['eng-own', { lane: 'B', session: 'eng-own', owners: ['@machine'] }],
      ['eng-shared', { lane: 'B', session: 'eng-shared', owners: [A], shares: [{ member: B, grade: 'view' }] }],
    ]);
  let endpoint: Endpoint | null = null;
  endpoint = createEndpoint({
    sleep: (ms) => sleep(Math.min(ms, 50)),
    env: { MAWS_ENDPOINT_DIRECT: '1' },
    direct: { interfaces: () => ({ utun4: [{ address: TAILNET, family: 'IPv4', internal: false, netmask: '255.255.255.255', mac: '00:00:00:00:00:00', cidr: null }] }), listen },
    authorization: {
      // Lane B's records are the suite's; lane A's are RL10's members, as sminos reports them.
      records: { record: (t: SessionTarget) => (t.lane === 'B' ? (records.get(t.session) ?? null) : (endpoint?.rl10.members.record(t) ?? null)), onChange: () => () => {} },
      checkouts: { known: (path) => endpoint?.rl10.members.known(path) ?? false },
      settingsMode: () => 'default',
    },
  });
  await endpoint.start(services);
  const f: Fixture = { endpoint, services, host, records, ref, key, chain, port: () => port };
  started.push(f);
  for (let i = 0; port === 0; i++) {
    if (i > 200) throw new Error('the direct listener never bound');
    await sleep(10);
  }
  return f;
}

/** The fake sminos on the endpoint's RL10 socket, welcomed, reporting one lane A session `la-1` with a bridge `L1`. */
async function sminos(f: Fixture, launch: string | undefined = 'L1', capabilities: string[] = [], restate = true): Promise<FakeSminos> {
  const path = join(f.services.machine.stateDir, 'rl10.json');
  for (let i = 0; !fs.existsSync(path); i++) {
    if (i > 300) throw new Error('rl10.json never appeared');
    await sleep(10);
  }
  const info = JSON.parse(fs.readFileSync(path, 'utf8')) as { socket: string; token: string };
  const s = await FakeSminos.open(info.socket);
  s.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities, token: info.token, sminos: { version: 'test' }, policy: { read_only: false, ceiling: 'settings' } });
  await s.next((x) => x.t === 'welcome', 'welcome');
  s.send({ t: 'session', message: { project: PROJECT, machine: 'mini', session: null, kind: 'machine', sub: null, n: null, body: { online: true, policy: { read_only: false, ceiling: 'settings' }, checkouts: [{ path: CHECKOUT, branch: 'main' }], desk: {} } } });
  if (restate) {
    member(s, launch);
    s.send({ t: 'restated' });
    await until(() => f.endpoint.rl10.members.knows('la-1') && f.endpoint.rl10.members.known(CHECKOUT), 'the lane A member and presence');
  }
  f.sminos = s;
  return s;
}

function member(s: FakeSminos, launch: string | undefined): void {
  s.send({ t: 'member', session: 'la-1', alias: 'main', project: PROJECT, lane: 'A', state: 'idle', title: 'main', cwd: CHECKOUT, ...(launch === undefined ? {} : { launch }), owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });
}

async function until<T>(check: () => T | null | false | undefined, what: string, ms = 3000): Promise<T> {
  const deadline = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value !== null && value !== false && value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(5);
  }
}

// ---- A device on a channel ------------------------------------------------------------------------------------------

type Remote = { device: Device; channel: Channel; inbox: ChannelMessage[] };

async function open(f: Fixture, who: TestDevice, member: string, capabilities: string[] = []): Promise<Remote> {
  const device = new Device({
    identity: { org: ORG, member, device: who.device.id, clientClass: who.device.class, channelKey: who.channel, build: 'actions', capabilities },
    org: memoryOrgView({ chain: [...f.chain] }),
    stepUpKey: who.stepUp,
  });
  const channel = await device.open(() => dialDirect(`ws://127.0.0.1:${f.port()}`), f.ref);
  const inbox: ChannelMessage[] = [];
  channel.onMessage((m) => void inbox.push(m));
  return { device, channel, inbox };
}

const find = <T extends ChannelMessage>(remote: Remote, match: (m: ChannelMessage) => boolean, what: string, from = 0) => until(() => remote.inbox.slice(from).find(match) as T | undefined, what);

/** The ack: `ok` when accepted, else the refusal's reason. */
async function act(remote: Remote, action: Action): Promise<string> {
  const from = remote.inbox.length;
  await remote.channel.send({ t: 'act', action });
  const m = await find<{ t: 'ack'; state: string; reason?: string } & ChannelMessage>(remote, (x) => x.t === 'ack' && x.opId === action.opId, `the ack of ${action.action}`, from);
  return m.state === 'accepted' ? 'ok' : m.reason!;
}

/** The `done` of an accepted action. */
async function done(remote: Remote, action: Action, from = 0): Promise<unknown> {
  const m = await find<{ t: 'done'; outcome: unknown } & ChannelMessage>(remote, (x) => x.t === 'done' && x.opId === action.opId, `the done of ${action.action}`, from);
  return m.outcome;
}

/** An accepted action's outcome. */
async function run(remote: Remote, action: Action): Promise<unknown> {
  const from = remote.inbox.length;
  expect(await act(remote, action)).toBe('ok');
  return done(remote, action, from);
}

async function query(remote: Remote, opId: string, opCreated: string, executor: 'sminos' | 'engine-host' | 'endpoint'): Promise<Record<string, unknown>> {
  const from = remote.inbox.length;
  await remote.channel.send({ t: 'query', opId, opCreated, executor });
  const m = await find(remote, (x) => x.t === 'queried' && x.opId === opId, `the answer to a query of ${opId}`, from);
  const rest: Record<string, unknown> = { ...(m as unknown as Record<string, unknown>) };
  delete rest.t;
  delete rest.opId;
  return rest;
}

const laneB = (f: Fixture, r: Remote, name: string, appSessionId: string, args: Record<string, unknown> = {}, context = f.host.sessions[appSessionId] ?? { launchId: 'launch-1', engineSessionId: 'none' }): Action =>
  r.device.action({ machine: f.ref, action: name, session: appSessionId, context: { lane: 'B', ...context }, args: { appSessionId, ...args } });
const send = (f: Fixture, r: Remote, content = 'hello', appSessionId = 'app-own') => laneB(f, r, 'session.send', appSessionId, { content });
const laneA = (f: Fixture, r: Remote, rpc: string, args: Record<string, unknown> = {}, launch = 'L1'): Action =>
  r.device.action({ machine: f.ref, action: `sminos.${rpc}`, session: 'la-1', context: { lane: 'A', session: 'la-1', launch }, args: { session: 'la-1', ...args } });
/** Bob's own lane A session `la-b` (owners [B], bridge `LB`), and a steer of it by Bob. */
async function bobsSession(f: Fixture, s: FakeSminos): Promise<void> {
  s.send({ t: 'member', session: 'la-b', alias: 'bob', project: PROJECT, lane: 'A', state: 'idle', title: 'bob', cwd: CHECKOUT, launch: 'LB', owners: [B], ownersProof: [], origin: { kind: 'terminal' } });
  await until(() => f.endpoint.rl10.members.get('la-b') !== null, 'Bob’s lane A member');
}
const bobsSteer = (f: Fixture, b: Remote): Action => b.device.action({ machine: f.ref, action: 'sminos.steer', session: 'la-b', context: { lane: 'A', session: 'la-b', launch: 'LB' }, args: { session: 'la-b', text: 'bob' } });
/** The endpoint stopped and started again on the same machine state, engine host and org; its sminos gone with it. */
async function restartEndpoint(f: Fixture): Promise<Fixture> {
  f.sminos?.close();
  await f.endpoint.stop();
  started.splice(started.indexOf(f), 1);
  return start({ services: f.services, host: f.host, records: f.records, chain: f.chain, key: f.key });
}

/**
 * A lane A copy's act when the endpoint asks sminos whose the op is first: its admission query answered `answer`
 * (sminos holding nothing, by default), then the ack.
 */
async function actA(remote: Remote, s: FakeSminos, action: Action, answer: Record<string, unknown> = { state: 'not-received' }): Promise<string> {
  const acked = act(remote, action);
  await s.next((x) => x.t === 'query' && x.opId === action.opId, `the admission query of ${action.opId}`);
  s.send({ t: 'queried', opId: action.opId, ...answer });
  return acked;
}
/** sminos's answer for an op it holds, bound to `member` and the forwarded rpc's fingerprint. */
const boundTo = (member: string, rpc: Record<string, unknown>) => ({ state: 'in-progress', member, device: rpc.device, fingerprint: rpc.fingerprint, target: { kind: 'session', session: 'la-1' } });
const aged = (a: Action, createdAgo: number, opCreatedAgo = createdAgo): Action => ({ ...a, created: iso(Date.now() - createdAgo), opCreated: iso(Date.now() - opCreatedAgo) });

async function grantFor(f: Fixture, member: string, version = 1): Promise<unknown> {
  const body: Grant = { org: ORG, machine: f.ref, machineKey: await keyId(f.key.pub), member, rights: ['spawn'], version, issued: iso(Date.now()) };
  return signRecord(SIGNING_DOMAINS.grant, body, a1.stepUp.privateKey, a1.stepUp.pub);
}

// ---- The endpoint's checks ------------------------------------------------------------------------------------------

describe('the endpoint’s checks, before anything is handed on', () => {
  it('refuses an action whose `created` is more than 60 s from the machine’s clock either way (`stale`)', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    expect(await act(a, aged(send(f, a), 61_000))).toBe('stale');
    expect(await act(a, aged(send(f, a), -61_000, 0))).toBe('stale');
    expect(f.host.runs).toEqual([]);
  });

  it('refuses an action whose operation is older than OP_HORIZON (`expired`), and its query `expired` whether or not a ledger holds it', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const old = aged(send(f, a), 0, OP_HORIZON_S * 1000 + 1000);
    expect(await act(a, old)).toBe('expired');
    const kept = send(f, a);
    await run(a, kept);
    expect(await query(a, kept.opId, iso(Date.now() - OP_HORIZON_S * 1000 - 1000), 'engine-host')).toEqual({ state: 'expired' });
    expect(await query(a, old.opId, old.opCreated, 'engine-host')).toEqual({ state: 'expired' });
  });

  it('refuses a nonce this device used in the last 120 s (`replayed`): the action runs once', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const action = send(f, a);
    await run(a, action);
    expect(await act(a, action)).toBe('replayed');
    expect(f.host.runs).toEqual(['send hello']);
  });

  it('refuses an action whose own fields disagree with its args, or that carries another lane’s context (`malformed`)', async () => {
    const f = await start();
    await sminos(f);
    const a = await open(f, a1, A);
    const steer = laneA(f, a, 'steer', { text: 'go' });
    expect(await act(a, { ...steer, context: { lane: 'A', session: 'la-other', launch: 'L1' } })).toBe('malformed');
    const lane = send(f, a);
    expect(await act(a, { ...lane, context: { lane: 'A', session: 'app-own', launch: 'L1' } })).toBe('malformed');
    expect(f.host.runs).toEqual([]);
  });
});

// ---- Lane B: the engine host's ledger -------------------------------------------------------------------------------

describe('lane B, through the engine host’s ledger', () => {
  it('runs an action once: a reseal is answered from the ledger, the session showing one effect', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const action = send(f, a);
    const first = await run(a, action);
    expect(first).toEqual({ state: 'done', result: { messageUuid: null, disposition: 'queued', queueId: 'q1' } });
    expect(await run(a, a.device.reseal(action))).toEqual(first);
    expect(f.host.runs).toEqual(['send hello']);
  });

  it('refuses an answer whose request digest is not the pending request’s (`digest-mismatch`)', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const answer = { requestId: 'rq-1', answer: { kind: 'question', answers: { 'which?': 'that' } } };
    const digest = requestDigestOf('app-own', PENDING)!;
    const wrong = a.device.action({ ...laneB(f, a, 'session.answer', 'app-own', answer), requestDigest: { ...digest, input_sha256: 'f'.repeat(64) } });
    expect(await run(a, wrong)).toEqual({ state: 'refused', reason: 'digest-mismatch' });
    const right = a.device.action({ ...laneB(f, a, 'session.answer', 'app-own', answer), requestDigest: digest });
    expect(await run(a, right)).toEqual({ state: 'done', result: { outcome: 'delivered' } });
  });

  it('holds mawsd while an action is in flight, and a stop waits for its result, telling the device before its channel closes', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const finish = f.host.holdInterrupt();
    const interrupt = laneB(f, a, 'session.interrupt', 'app-own', { cancelEngineQueued: false });
    const held = () => [...f.services.holds].some((h) => h.startsWith('op#'));
    expect(await act(a, interrupt)).toBe('ok');
    await until(held, 'the op hold');
    let stopped = false;
    const stopping = f.endpoint.stop().then(() => void (stopped = true));
    await sleep(50);
    expect([stopped, held()]).toEqual([false, true]);
    finish();
    await stopping;
    expect(await done(a, interrupt)).toEqual({ state: 'done', result: { stillQueued: [], cancelled: [] } });
    expect(held()).toBe(false);
  });
});

// ---- Lane A: sminos's ledger over RL10 ------------------------------------------------------------------------------

describe('lane A, through sminos’s ledger over RL10', () => {
  it('keeps a media prefix when the channel closes while the final operation awaits admission', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const split = 2 * 1024 ** 2;
    const bytes = Buffer.concat([Buffer.from('%PDF-'), Buffer.alloc(split)]);
    const common = { id: 'staged_attachment_1', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
    const files = [{ name: 'plan.pdf', mediaType: 'application/pdf', bytes: bytes.length }];
    const args = (offset: number) => ({ session: 'la-1', files, part: { ...common, offset, data: bytes.subarray(offset, offset + split).toString('base64') } });
    const first = a.device.action({ machine: f.ref, action: 'endpoint.mediaPart', session: 'la-1', context: { lane: 'A', session: 'la-1', launch: 'L1' }, args: args(0) });
    expect(await run(a, first)).toMatchObject({ state: 'done', result: { status: 'more', offset: split } });
    const last = laneA(f, a, 'mediaCommit', args(split));
    await a.channel.send({ t: 'act', action: last });
    await s.next(x => x.t === 'query' && x.opId === last.opId, 'admission of the media commit');
    a.channel.close('done');
    await until(() => f.endpoint.status().channels.direct === 0, 'the endpoint seeing the cut');
    s.send({ t: 'queried', opId: last.opId, state: 'not-received' });
    const back = await open(f, a1, A);
    const retry = laneA(f, back, 'mediaCommit', args(split));
    const ack = act(back, retry);
    const admitted = await until(() => s.received.some(x => x.t === 'query' && x.opId === retry.opId) || back.inbox.find(x => x.t === 'ack' && x.opId === retry.opId), 'the retry to reach admission');
    expect(admitted).toBe(true);
    s.send({ t: 'queried', opId: retry.opId, state: 'not-received' });
    expect(await ack).toBe('ok');
    const rpc = (await s.next(x => x.t === 'rpc', 'the single media RPC')).rpc;
    expect(rpc).toMatchObject({ rpc: 'media', opId: retry.opId, args: { attachments: [{ name: 'plan.pdf' }] } });
  });

  it('keeps an op its sender’s after the sender’s channel closed: another’s copy under its opId or nonce is refused, and its late result reaches no one', async () => {
    const f = await start();
    const s = await sminos(f);
    await bobsSession(f, s);
    const a = await open(f, a1, A);
    const alice = laneA(f, a, 'steer', { text: 'alice' });
    expect(await actA(a, s, alice)).toBe('ok');
    const aliceRpc = (await s.next((x) => x.t === 'rpc', 'Alice’s rpc')).rpc as Record<string, unknown>;
    a.channel.close('done');
    await until(() => f.endpoint.status().channels.direct === 0, 'Alice’s channel closed at the endpoint');
    const b = await open(f, b1, B);
    expect(await act(b, { ...bobsSteer(f, b), opId: alice.opId, opCreated: alice.opCreated, nonce: alice.nonce })).toBe('replayed');
    expect(await actA(b, s, { ...bobsSteer(f, b), opId: alice.opId, opCreated: alice.opCreated }, boundTo(A, aliceRpc))).toBe('op-conflict');
    s.send({ t: 'rpc-result', project: PROJECT, opId: alice.opId, nonce: alice.nonce, outcome: { state: 'done', result: { secret: 'alice' } } });
    await s.next((x) => x.t === 'rpc-ack' && x.opId === alice.opId, 'the rpc-ack');
    await sleep(50);
    expect(s.received.filter((x) => x.t === 'rpc')).toHaveLength(1);
    expect(b.inbox.filter((x) => x.t === 'done')).toEqual([]);
  });

  it('delivers a result sent under an earlier copy’s nonce after its sender resealed it', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const first = laneA(f, a, 'steer', { text: 'again' });
    expect(await actA(a, s, first)).toBe('ok');
    await s.next((x) => x.t === 'rpc' && (x.rpc as Record<string, unknown>).nonce === first.nonce, 'the first copy');
    const again = await open(f, a1, A);
    const copy: Action = { ...first, nonce: Buffer.from('resealed-copy-02').toString('base64url'), created: iso(Date.now()) };
    expect(await act(again, copy)).toBe('ok');
    await s.next((x) => x.t === 'rpc' && (x.rpc as Record<string, unknown>).nonce === copy.nonce, 'the resealed copy');
    // sminos answered the first copy before it read the reseal: the result comes under the earlier nonce.
    s.send({ t: 'rpc-result', project: PROJECT, opId: first.opId, nonce: first.nonce, outcome: { state: 'done', result: { first: true } } });
    expect(await done(again, copy)).toEqual({ state: 'done', result: { first: true } });
    expect(await done(a, first)).toEqual({ state: 'done', result: { first: true } });
  });

  it('asks sminos whose an op is before a first copy goes down: one bound to another, or to no RL10 sender, is `op-conflict` and goes nowhere', async () => {
    const f = await start();
    const s = await sminos(f);
    await bobsSession(f, s);
    const b = await open(f, b1, B);
    const held = bobsSteer(f, b);
    expect(await actA(b, s, held, { state: 'in-progress', member: A, device: 'a1', fingerprint: 'fp-alice', target: { kind: 'session', session: 'la-1' } })).toBe('op-conflict');
    const dx2 = bobsSteer(f, b);
    expect(await actA(b, s, dx2, { state: 'done', outcome: { state: 'done' } })).toBe('op-conflict');
    expect(await actA(b, s, bobsSteer(f, b), { state: 'unavailable' })).toBe('unavailable');
    await sleep(50);
    expect(s.received.filter((x) => x.t === 'rpc')).toEqual([]);
  });

  it('tells a copy a failure by its code only, bound or not: a refusal before sminos’s ledger may be another sender’s, under a nonce reused after a restart', async () => {
    const f = await start();
    const s = await sminos(f);
    await bobsSession(f, s);
    const a = await open(f, a1, A);
    const alice = laneA(f, a, 'steer', { text: 'alice' });
    expect(await actA(a, s, alice)).toBe('ok');
    await s.next((x) => x.t === 'rpc', 'Alice’s rpc');
    // sminos refused Alice's copy before its ledger (kept by no binding), and the endpoint restarted before the refusal.
    const g = await restartEndpoint(f);
    const s2 = await sminos(g);
    await bobsSession(g, s2);
    const b = await open(g, b1, B);
    const bob = { ...bobsSteer(g, b), opId: alice.opId, opCreated: alice.opCreated, nonce: alice.nonce };
    expect(await actA(b, s2, bob)).toBe('ok');
    s2.send({ t: 'rpc-result', project: PROJECT, opId: alice.opId, nonce: alice.nonce, outcome: { state: 'failed', error: { code: 'no-session', message: 'session la-1 of project main-app is not here', winner: 'x' } } });
    expect(await done(b, bob)).toEqual({ state: 'failed', error: { code: 'no-session' } });
    // A copy admitted on sminos's binding of its own sender hears the code alone too: the binding is the ledger entry's,
    // not a loose refusal's under the same op and nonce. The whole outcome is the sender's by `query`.
    const own = bobsSteer(g, b);
    expect(await actA(b, s2, own, { state: 'in-progress', member: B, device: 'b1', fingerprint: await actionFingerprint(own), target: { kind: 'session', session: 'la-b' } })).toBe('ok');
    s2.send({ t: 'rpc-result', project: PROJECT, opId: own.opId, nonce: own.nonce, outcome: { state: 'failed', error: { code: 'read-only', message: 'the machine is read-only' } } });
    expect(await done(b, own)).toEqual({ state: 'failed', error: { code: 'read-only' } });
    // A `done` is whole.
    const ran = bobsSteer(g, b);
    expect(await actA(b, s2, ran)).toBe('ok');
    s2.send({ t: 'rpc-result', project: PROJECT, opId: ran.opId, nonce: ran.nonce, outcome: { state: 'done', result: { steered: true } } });
    expect(await done(b, ran)).toEqual({ state: 'done', result: { steered: true } });
  });

  it('never makes a copy sminos refused the op’s owner: the op’s own sender is asked about afresh and goes down', async () => {
    const f = await start();
    const s = await sminos(f);
    await bobsSession(f, s);
    const a = await open(f, a1, A);
    const b = await open(f, b1, B);
    const alice = laneA(f, a, 'steer', { text: 'alice' });
    // sminos held nothing yet when Bob's copy was asked about; by its arrival Alice's had bound the op.
    const bob = { ...bobsSteer(f, b), opId: alice.opId, opCreated: alice.opCreated };
    expect(await actA(b, s, bob)).toBe('ok');
    await s.next((x) => x.t === 'rpc' && (x.rpc as Record<string, unknown>).nonce === bob.nonce, 'Bob’s rpc');
    s.send({ t: 'rpc-result', project: PROJECT, opId: alice.opId, nonce: bob.nonce, outcome: { state: 'refused', reason: 'op-conflict' } });
    expect(await done(b, bob)).toEqual({ state: 'refused', reason: 'op-conflict' });
    expect(await actA(a, s, alice, { state: 'in-progress', member: A, device: 'a1', fingerprint: await actionFingerprint(alice), target: { kind: 'session', session: 'la-1' } })).toBe('ok');
    await s.next((x) => x.t === 'rpc' && (x.rpc as Record<string, unknown>).nonce === alice.nonce, 'Alice’s rpc');
    s.send({ t: 'rpc-result', project: PROJECT, opId: alice.opId, nonce: alice.nonce, outcome: { state: 'done', result: {} } });
    expect(await done(a, alice)).toEqual({ state: 'done', result: {} });
  });

  it('a waking Send cannot start on the owner left behind by a disconnected daemon', async () => {
    const f = await start();
    const old = await sminos(f, 'L1', ['send.waking']);
    const a = await open(f, a1, A);
    old.close();
    await until(() => !f.endpoint.rl10.connected, 'disconnected');
    const s = await sminos(f, 'L1', ['send.waking'], false);
    const press = () => a.device.action({ machine: f.ref, action: 'sminos.send.waking', args: { session: 'la-1', text: 'hello' } });
    expect(f.endpoint.rl10.members.get('la-1')).not.toBeNull();
    expect(f.endpoint.rl10.members.knows('la-1')).toBe(false);
    const first = press();
    await a.channel.send({ t: 'act', action: first });
    await until(() => s.received.some(x => x.t === 'query') || a.inbox.some(x => x.opId === first.opId), 'a decision');
    expect(a.inbox.find(x => x.opId === first.opId)).toMatchObject({ t: 'ack', reason: 'unavailable' });
    const prior = press();
    const asked = query(a, prior.opId, prior.opCreated, 'sminos');
    await s.next(x => x.t === 'query' && x.opId === prior.opId, 'an earlier press');
    s.send({ t: 'queried', opId: prior.opId, state: 'done', member: A, target: { kind: 'session', session: 'la-1' },
      outcome: { state: 'done', result: { step: 'undelivered', why: 'cwd' } } });
    expect(await asked).toEqual({ state: 'unavailable' });
    s.send({ t: 'member', session: 'la-1', alias: 'main', project: PROJECT, lane: 'A', state: 'idle', cwd: CHECKOUT, owners: [B], ownersProof: [], origin: { kind: 'terminal' }, access: 'private' });
    s.send({ t: 'restated' });
    await until(() => f.endpoint.rl10.members.knows('la-1'), 'current membership');
    expect(await act(a, press())).toBe('grade');
    expect(s.received.some(x => x.t === 'rpc')).toBe(false);
  });

  it.each([{ step: 'undelivered', why: 'cwd' }, { entered: true, uuid: 'row-3' }])('a waking Send checks the new launch and withholds the result on loss of access (%#)', async result => {
    const f = await start();
    const s = await sminos(f, 'L1', ['send.waking']);
    member(s, undefined);
    await until(() => f.endpoint.rl10.members.get('la-1')?.launch === undefined, 'stopped');
    const a = await open(f, a1, A);
    const b = await open(f, b1, B);
    const press = (r: Remote, session = 'la-1', text = 'ordinary words') =>
      r.device.action({ machine: f.ref, action: 'sminos.send.waking', args: { session, text } });
    expect(await act(b, press(b))).toBe('grade');
    expect(await act(b, press(b, 'missing'))).toBe('grade');
    expect(await act(a, press(a, 'la-1', ' /clear'))).toBe('malformed');
    const message = press(a);
    expect(await actA(a, s, message)).toBe('ok');
    const rpc = (await s.next((x) => x.t === 'rpc', 'one wake')).rpc as Record<string, unknown>;
    expect(rpc).toMatchObject({ rpc: 'send.waking', opId: message.opId, args: message.args });
    expect(rpc.context).toBeUndefined();
    const ask = async (id: string, launch: string) => {
      s.send({ t: 'wake?', id, session: 'la-1', launch, nonce: message.nonce, opId: message.opId });
      return (await s.next((x) => x.t === 'wake' && x.id === id, 'the right after launch')).allow;
    };
    member(s, 'L2');
    expect(await ask('stale', 'L1')).toBe(false);
    expect(await ask('right', 'L2')).toBe(true);
    s.send({ t: 'member', session: 'la-1', alias: 'main', project: PROJECT, lane: 'A', state: 'idle', cwd: CHECKOUT, launch: 'L2', owners: [B], ownersProof: [], origin: { kind: 'terminal' }, access: 'private' });
    expect(await ask('changed', 'L2')).toBe(false);
    s.send({ t: 'rpc-result', project: PROJECT, opId: message.opId, nonce: message.nonce, outcome: { state: 'done', result } });
    expect(await done(a, message)).toEqual({ state: 'unknown', reason: 'grade' });
  });

  it('an older sminos is never asked to wake', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const press = a.device.action({ machine: f.ref, action: 'sminos.send.waking', args: { session: 'la-1', text: 'hi' } });
    expect(await act(a, press)).toBe('not-offered');
    expect(s.received.filter((x) => x.t === 'rpc')).toEqual([]);
  });

  it('hands a send down as an `rpc` named `send` with its args, context and fingerprint, and answers sminos’s result, its refusal of an RPC it lacks too', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const message = laneA(f, a, 'send', { text: 'please look at the tests' });
    expect(await actA(a, s, message)).toBe('ok');
    const rpc = (await s.next((x) => x.t === 'rpc', 'the send rpc')).rpc as Record<string, unknown>;
    expect(rpc).toMatchObject({ rpc: 'send', project: PROJECT, member: A, device: 'a1', created: message.created, nonce: message.nonce, opId: message.opId, opCreated: message.opCreated });
    expect(rpc.args).toEqual({ session: 'la-1', text: 'please look at the tests' });
    expect(rpc.context).toEqual({ lane: 'A', session: 'la-1', launch: 'L1' });
    expect(rpc.fingerprint).toBe(await actionFingerprint(message));
    s.send({ t: 'rpc-result', project: PROJECT, opId: message.opId, nonce: message.nonce, outcome: { state: 'done', result: { entered: true, uuid: 'row-1' } } });
    expect(await done(a, message)).toEqual({ state: 'done', result: { entered: true, uuid: 'row-1' } });
    // A sminos that predates `send` refuses it as an RPC it doesn't have; the device reads that refusal's code.
    const early = laneA(f, a, 'send', { text: 'are you there?' });
    expect(await actA(a, s, early)).toBe('ok');
    await s.next((x) => x.t === 'rpc' && (x.rpc as Record<string, unknown>).nonce === early.nonce, 'the second send rpc');
    s.send({ t: 'rpc-result', project: PROJECT, opId: early.opId, nonce: early.nonce, outcome: { state: 'failed', error: { code: 'unsupported', message: "no RPC 'send' on this machine" } } });
    expect(await done(a, early)).toEqual({ state: 'failed', error: { code: 'unsupported' } });
  });

  it('refuses a send whose args name another session than its context (`malformed`), sealed for another launch (`context`), or on a session with no bridge (`unavailable`), sending nothing down', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const elsewhere = a.device.action({ machine: f.ref, action: 'sminos.send', session: 'la-1', context: { lane: 'A', session: 'la-1', launch: 'L1' }, args: { session: 'la-other', text: 'x' } });
    expect(await act(a, elsewhere)).toBe('malformed');
    expect(await act(a, laneA(f, a, 'send', { text: 'x' }, 'L0'))).toBe('context');
    member(s, undefined);
    await until(() => f.endpoint.rl10.members.get('la-1')?.launch === undefined, 'the bridge gone');
    expect(await act(a, laneA(f, a, 'send', { text: 'x' }))).toBe('unavailable');
    await sleep(200);
    expect(s.received.filter((x) => x.t === 'rpc')).toEqual([]);
  });

  it('refuses a send whose text is no message (`malformed`: no string, blank, or past 65,536 UTF-16 code units), sending nothing down, and hands one of exactly 65,536 down', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const texts: Array<[string, Record<string, unknown>]> = [
      ['no text', {}],
      ['a number', { text: 7 }],
      ['empty', { text: '' }],
      ['blank', { text: ' \n\t ' }],
      ['65,537 characters', { text: 'x'.repeat(65_537) }],
      // 32,769 code points, which a code-point count would take: the bound is MAWS's prompt limit, in UTF-16 units.
      ['65,538 UTF-16 code units', { text: '😀'.repeat(32_769) }],
    ];
    for (const [what, args] of texts) expect(await act(a, laneA(f, a, 'send', args)), what).toBe('malformed');
    await sleep(200);
    expect(s.received.filter((x) => x.t === 'rpc')).toEqual([]);
    const longest = laneA(f, a, 'send', { text: 'x'.repeat(65_536) });
    expect(await actA(a, s, longest)).toBe('ok');
    const rpc = (await s.next((x) => x.t === 'rpc', 'the longest send')).rpc as Record<string, unknown>;
    expect((rpc.args as { text: string }).text).toHaveLength(65_536);
  });

  it('decides an action again when its sender’s standing goes while sminos is asked whose the op is, and sends no rpc', async () => {
    const f = await start();
    const s = await sminos(f);
    await bobsSession(f, s);
    const b = await open(f, b1, B);
    const steer = bobsSteer(f, b);
    const from = b.inbox.length;
    const acked = act(b, steer);
    await s.next((x) => x.t === 'query' && x.opId === steer.opId, 'the admission query');
    // While the query is out, Bob's session is handed to the machine; then sminos answers that it holds nothing.
    s.send({ t: 'member', session: 'la-b', alias: 'bob', project: PROJECT, lane: 'A', state: 'idle', title: 'bob', cwd: CHECKOUT, launch: 'LB', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' } });
    await until(() => f.endpoint.rl10.members.get('la-b')?.owners.includes('@machine'), 'Bob’s session the machine’s');
    s.send({ t: 'queried', opId: steer.opId, state: 'not-received' });
    expect(await acked).toBe('grade');
    await sleep(100);
    expect(s.received.filter((x) => x.t === 'rpc')).toEqual([]);
    expect(b.inbox.slice(from).filter((m) => m.t === 'ack' && (m as { state?: string }).state === 'accepted')).toEqual([]);
  });

  it('refuses a web-cards asker a lane A session op `grade`: the binding names no operation, and its device id may once have been another class’s', async () => {
    const f = await start();
    const s = await sminos(f);
    s.send({ t: 'member', session: 'la-b', alias: 'bob', project: PROJECT, lane: 'A', state: 'idle', title: 'bob', cwd: CHECKOUT, launch: 'LB', owners: [B], ownersProof: [], origin: { kind: 'terminal' } });
    await until(() => f.endpoint.rl10.members.get('la-b') !== null, 'Bob’s lane A member');
    const b = await open(f, b1, B);
    const steer = b.device.action({ machine: f.ref, action: 'sminos.steer', session: 'la-b', context: { lane: 'A', session: 'la-b', launch: 'LB' }, args: { session: 'la-b', text: 'private' } });
    expect(await actA(b, s, steer)).toBe('ok');
    const rpc = (await s.next((x) => x.t === 'rpc', 'the steer rpc')).rpc as Record<string, unknown>;
    // B's Mac is replaced by newly endorsed web-cards keys under the same device id: a successor the org accepts.
    const phone = await newDevice('b1', 'web-cards');
    const passkey = new SoftwareAuthenticator(await generateSigningKey(), base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), 'hub.example');
    const card = { ...phone.device, passkey: passkey.passkey };
    delete card.stepUpPub;
    const bw = await endorsed(ORG, B, { ...phone, device: card }, b1);
    const gone = await revokedDevice(B, b1.device);
    const next = await successor(f.chain[f.chain.length - 1], [a1], (st) => {
      st.members.find((m) => m.id === B)!.devices = [bw.device];
      st.revoked.push(...gone);
    });
    const out = await f.endpoint.cli('revoke', ['-'], JSON.stringify(next));
    expect(out.code, out.out).toBe(0);
    f.chain.push(next);
    const w = await open(f, bw, B);
    const asked = query(w, steer.opId, steer.opCreated, 'sminos');
    await s.next((x) => x.t === 'query' && x.opId === steer.opId, 'the query');
    s.send({ t: 'queried', opId: steer.opId, state: 'done', outcome: { state: 'done', result: { secret: 'steered' } }, member: B, device: 'b1', fingerprint: rpc.fingerprint, target: { kind: 'session', session: 'la-b' } });
    expect(await asked).toEqual({ state: 'refused', reason: 'grade' });
  });

  it('tells a device that reads them the ledgers’ names, sminos’s as it says them, and which one never got an operation', async () => {
    const f = await start();
    const s = await sminos(f);
    const [first, second] = ['f'.repeat(22), 's'.repeat(22)];
    const a = await open(f, a1, A, ['rl2.ledger-names']);
    const named = (name: string) => find(a, (x) => x.t === 'ledgers' && (x as unknown as { names: Record<string, unknown> }).names.sminos === name, `sminos's ledger ${name}`);
    s.send({ t: 'ledger', name: first });
    await named(first);
    const lost = laneA(f, a, 'steer', { text: 'lost' });
    const asked = query(a, lost.opId, lost.opCreated, 'sminos');
    await s.next((x) => x.t === 'query' && x.opId === lost.opId, 'the query');
    s.send({ t: 'queried', opId: lost.opId, state: 'not-received', ledger: first });
    await s.next((x) => x.t === 'tombstone' && x.opId === lost.opId, 'the tombstone');
    s.send({ t: 'ledger', name: second }); // the file was replaced between the two
    s.send({ t: 'tombstoned', opId: lost.opId, ok: true, ledger: second });
    expect(await asked).toEqual({ state: 'not-received', ledger: second });
    await named(second);
  });

  it('answers `not-received` only after sminos’s tombstone took; one that fails returns the claim’s state; no binding reveals nothing', async () => {
    const f = await start();
    const s = await sminos(f);
    const a = await open(f, a1, A);
    const b = await open(f, b1, B);
    const answer = (frame: Frame) => s.send(frame);
    // Absent: queried not-received, then the tombstone took.
    const lost = laneA(f, a, 'steer', { text: 'lost' });
    let asked = query(a, lost.opId, lost.opCreated, 'sminos');
    await s.next((x) => x.t === 'query' && x.opId === lost.opId, 'the query');
    answer({ t: 'queried', opId: lost.opId, state: 'not-received' });
    await s.next((x) => x.t === 'tombstone' && x.opId === lost.opId, 'the tombstone');
    answer({ t: 'tombstoned', opId: lost.opId, ok: true });
    expect(await asked).toEqual({ state: 'not-received' });
    // The original claimed the id between the query and the tombstone: its state, after the binding check.
    const raced = laneA(f, a, 'steer', { text: 'raced' });
    asked = query(a, raced.opId, raced.opCreated, 'sminos');
    await s.next((x) => x.t === 'query' && x.opId === raced.opId, 'the query');
    answer({ t: 'queried', opId: raced.opId, state: 'not-received' });
    await s.next((x) => x.t === 'tombstone' && x.opId === raced.opId, 'the tombstone');
    answer({ t: 'tombstoned', opId: raced.opId, ok: false, state: 'in-progress', member: A, device: 'a1', fingerprint: 'fp', target: { kind: 'session', session: 'la-1' } });
    expect(await asked).toEqual({ state: 'in-progress' });
    // Claimed and finished between them: asked again, since the failed tombstone carries no outcome.
    const finished = laneA(f, a, 'steer', { text: 'finished' });
    const claim = { state: 'done', member: A, device: 'a1', fingerprint: 'fp', target: { kind: 'session', session: 'la-1' } };
    const queries = () => s.received.filter((x) => x.t === 'query' && x.opId === finished.opId).length;
    asked = query(a, finished.opId, finished.opCreated, 'sminos');
    await until(() => queries() === 1, 'the query');
    answer({ t: 'queried', opId: finished.opId, state: 'not-received' });
    await s.next((x) => x.t === 'tombstone' && x.opId === finished.opId, 'the tombstone');
    answer({ t: 'tombstoned', opId: finished.opId, ok: false, ...claim });
    await until(() => queries() === 2, 'the second query');
    answer({ t: 'queried', opId: finished.opId, ...claim, outcome: { state: 'done', result: { steered: true } } });
    expect(await asked).toEqual({ state: 'done', outcome: { state: 'done', result: { steered: true } } });
    // Another member asking about A's operation: nothing said.
    asked = query(b, raced.opId, raced.opCreated, 'sminos');
    await s.next((x) => x.t === 'query' && x.opId === raced.opId, 'B’s query');
    answer({ t: 'queried', opId: raced.opId, state: 'in-progress', member: A, device: 'a1', fingerprint: 'fp', target: { kind: 'session', session: 'la-1' } });
    expect(await asked).toEqual({ state: 'refused', reason: 'grade' });
    // An entry from before RL10 holds no binding: it can't be checked against the asker, so nothing is said.
    asked = query(a, 'ZHgyLWVyYS1vcC0wMDAwMDAwMQ', iso(Date.now()), 'sminos');
    await s.next((x) => x.t === 'query' && x.opId === 'ZHgyLWVyYS1vcC0wMDAwMDAwMQ', 'the DX2-era query');
    answer({ t: 'queried', opId: 'ZHgyLWVyYS1vcC0wMDAwMDAwMQ', state: 'done', outcome: { state: 'done' } });
    expect(await asked).toEqual({ state: 'refused', reason: 'grade' });
  });
});

// ---- The endpoint's own actions -------------------------------------------------------------------------------------

describe('the endpoint’s own actions, under its own ledger', () => {
  it('keeps a delivered grant once: a reseal is answered from the ledger; a reused opId with another grant is `op-conflict`', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const grant = a.device.action({ machine: f.ref, action: 'endpoint.grant', args: { grant: await grantFor(f, B) } });
    const first = await run(a, grant);
    expect(first).toEqual({ state: 'done', result: { member: B, version: 1, rights: ['spawn'] } });
    expect(f.endpoint.parts!.state.ledger!.grants[B]?.body.version).toBe(1);
    expect(await run(a, a.device.reseal(grant))).toEqual(first);
    const other = a.device.action({ machine: f.ref, action: 'endpoint.grant', args: { grant: await grantFor(f, B, 2) }, opId: grant.opId, opCreated: grant.opCreated });
    expect(await run(a, other)).toEqual({ state: 'refused', reason: 'op-conflict' });
    expect(f.endpoint.parts!.state.ledger!.grants[B]?.body.version).toBe(1);
    expect(await query(a, grant.opId, grant.opCreated, 'endpoint')).toEqual({ state: 'done', outcome: first });
  });

  it('answers a delivered state `done` only once the new head is on disk', async () => {
    const f = await start();
    const a = await open(f, a1, A);
    const next = await successor(f.chain[f.chain.length - 1], [a1], (s) => void (s.members[1].email = 'b2@example.com'));
    const outcome = await run(a, a.device.action({ machine: f.ref, action: 'endpoint.state', args: { states: [next], transitions: [] } }));
    expect(outcome).toEqual({ state: 'done', result: { version: next.state.version } });
    const onDisk = JSON.parse(fs.readFileSync(join(f.services.machine.stateDir, 'org.json'), 'utf8')) as { head: SignedOrgState };
    expect(onDisk.head.state.version).toBe(next.state.version);
  });

  // P5 O12 M11 (with the architect): the endpoint's ledger opens with `orphanAtOpen`. Its actions are idempotent, so a claim
  // the last process left unfinished is the RL4 `expired` (its outcome nobody can say), read back from nothing, and a
  // new act under its id stays `in-progress`, running nothing
  it('answers a claim the last process left unfinished `expired`, and a new act under its id `in-progress`, running nothing', async () => {
    const f = await start();
    const grant = (await open(f, a1, A)).device.action({ machine: f.ref, action: 'endpoint.grant', args: { grant: await grantFor(f, B) } });
    await f.endpoint.stop();
    started.splice(started.indexOf(f), 1);
    const claim = { member: A, device: a1.device.id, fingerprint: await actionFingerprint(grant), target: null, name: 'endpoint.grant' };
    expect(OpLedger.open(f.services.machine.stateDir, 'ops.jsonl').begin(grant.opId, grant.opCreated, claim, () => null)).toEqual({ kind: 'claimed' });
    const g = await start({ services: f.services, host: f.host, records: f.records, chain: f.chain, key: f.key });
    const a = await open(g, a1, A);
    expect(await query(a, grant.opId, grant.opCreated, 'endpoint')).toEqual({ state: 'expired' });
    expect(await run(a, a.device.reseal(grant))).toEqual({ state: 'in-progress' });
    expect(g.endpoint.parts!.state.ledger!.grants[B]).toBeUndefined();
  });
});

// ---- A closed ledger, shown -----------------------------------------------------------------------------------------

describe('a closed ledger, in the endpoint’s status', () => {
  it('shows its own ledger closed, and why, until mawsd restarts', async () => {
    const services = fakeServices();
    fs.writeFileSync(join(services.machine.stateDir, 'ops.jsonl'), 'garbage\n{}\n', { mode: 0o600 });
    const f = await start({ services });
    expect(f.endpoint.status().opLedgers).toEqual({ endpoint: { closed: 'unreadable', clears: 'restart' } });
    const a = await open(f, a1, A);
    expect(await run(a, a.device.action({ machine: f.ref, action: 'endpoint.grant', args: { grant: await grantFor(f, B) } }))).toEqual({ state: 'refused', reason: 'unavailable' });
  });

  it('shows the engine host’s ledger closed once it answers so, and clears it once the restarted host answers again', async () => {
    const f = await start();
    expect(f.endpoint.status().opLedgers).toBeUndefined();
    const a = await open(f, a1, A);
    fs.writeFileSync(join(hostDir, 'ops.jsonl'), 'garbage\n{}\n', { mode: 0o600 });
    f.host.restart();
    expect(await run(a, send(f, a, 'closed'))).toEqual({ state: 'refused', reason: 'unavailable' });
    expect(f.endpoint.status().opLedgers).toEqual({ engineHost: { closed: 'unreadable', clears: 'restart' } });
    fs.rmSync(join(hostDir, 'ops.jsonl'));
    f.host.restart();
    expect(await run(a, send(f, a, 'open again'))).toMatchObject({ state: 'done' });
    expect(f.endpoint.status().opLedgers).toBeUndefined();
  });
});
