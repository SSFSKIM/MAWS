// The Task Board's wire refused to every remote caller (docs/doperpowers/plans/2026-11-29-task-board-b3-maws-app.md M1's
// Proves; §16, Q3, HR1): each of the five `taskBoard.*` commands, asked as a call and as an act through a real RL2
// channel to a started, enrolled endpoint (its direct listener on a fake tailnet table, listened on at loopback) by the
// machine's owner, is answered `not-offered` by the endpoint's own offer table, and nothing reaches the machine. Were one
// offered by mistake, its `no-rule` row (src/endpoint/by-effect.ts) refuses it still, before anything runs; B4 replaces
// those rows. The fixture is test/endpoint/grades.test.ts's, cut to the one owner and device these cases need.
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateSigningKey, keyId, memoryOrgView, NO_CERTIFICATES, type Channel, type ChannelMessage, type SignedOrgState } from 'org-protocol';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import { OFFERS, type Offers } from '../../src/endpoint/offers';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import { EndpointState } from '../../src/endpoint/state/store';
import { dialDirect } from './carriers';
import { fakeServices, type FakeServices } from './fake-services';
import { genesis, iso, memberId, newDevice, successor, type TestDevice } from './org-fixtures';

const ORG = 'org-task-board';
const TAILNET = '100.101.102.105';
const HUB = 'http://127.0.0.1:9';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Each command with an input its schema takes. */
const COMMANDS: Record<string, unknown> = {
  'taskBoard.state': {},
  'taskBoard.board': {},
  'taskBoard.closed': {},
  'taskBoard.task': { task: 't1' },
  'taskBoard.act': { lines: ['{"v":1,"key":"5eed0000-0000-4000-8000-00000000c001","act":"comment","task":"t1","text":"x","wake":null}'] },
};

const A = memberId(); // owns the machine
let a1: TestDevice;
beforeAll(async () => {
  a1 = await newDevice('a1');
});

type Fixture = { endpoint: Endpoint; services: FakeServices; ref: string; chain: SignedOrgState[]; asked: string[]; port: () => number };
const started: Fixture[] = [];
afterEach(async () => {
  for (const f of started.splice(0)) {
    await f.endpoint.stop();
    f.services.cleanup();
  }
});

async function start(offers?: Offers): Promise<Fixture> {
  const services = fakeServices();
  const asked: string[] = [];
  // The machine answers nothing these cases should reach: every dispatch is counted and refused
  services.dispatch = async (owner, name): Promise<HostResponse> => {
    asked.push(`${owner} ${name}`);
    return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
  };
  const ref = services.machine.ref;
  const key = await generateSigningKey(true);
  const kid = await keyId(key.pub);
  const recovery = await generateSigningKey();
  const s1 = await genesis(ORG, A, a1, recovery);
  const s2 = await successor(s1, [a1], (s) => {
    s.machines.push({ name: 'mini', ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name: 'mini', ref });
  });
  const state = EndpointState.open(services.machine.stateDir);
  state.setMachineKey({ version: 1, keyId: kid, jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: iso(Date.now()) });
  state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
  state.setEnrollment({ version: 1, state: 'org-listed', name: 'mini', ref, org: ORG, hub: HUB, enrollment: 'e'.repeat(32), credentials: { clientId: 'id', clientSecret: 'secret' }, at: iso(Date.now()) });
  state.setOrg({ version: 1, org: ORG, pinned: { roots: s1.state.root.keys, recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  await new EndpointOrg(state, { log: () => {} }).adopt([s1, s2], []);
  let port = 0;
  const listen = (server: Server) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve((port = (server.address() as AddressInfo).port)));
    });
  const endpoint = createEndpoint({
    sleep: (ms) => sleep(Math.min(ms, 50)),
    env: { MAWS_ENDPOINT_DIRECT: '1' },
    direct: { interfaces: () => ({ utun4: [{ address: TAILNET, family: 'IPv4', internal: false, netmask: '255.255.255.255', mac: '00:00:00:00:00:00', cidr: null }] }), listen },
    authorization: { records: { record: () => null, onChange: () => () => {} }, checkouts: { known: () => false }, settingsMode: () => 'default', offers },
  });
  await endpoint.start(services);
  // An authorized request would be echoed back: none is, here
  endpoint.gate.setExecutors({
    call: (channel, m) => void channel.send({ t: 'result', id: m.id, ok: true, output: null }),
    act: (channel, m) => void channel.send({ t: 'ack', opId: m.action.opId, state: 'accepted' }),
    sub: (channel, m) => void channel.send({ t: 'subbed', sub: m.sub, mode: 'snapshot', epoch: 'e1', seq: 0 }),
  });
  const f: Fixture = { endpoint, services, ref, chain: [s1, s2], asked, port: () => port };
  started.push(f);
  for (let i = 0; port === 0; i++) {
    if (i > 200) throw new Error('the direct listener never bound');
    await sleep(10);
  }
  return f;
}

type Remote = { device: Device; channel: Channel; inbox: ChannelMessage[] };

async function open(f: Fixture): Promise<Remote> {
  const device = new Device({
    identity: { org: ORG, member: A, device: a1.device.id, clientClass: a1.device.class, channelKey: a1.channel, build: 'task-board-remote', capabilities: [] },
    org: memoryOrgView({ chain: [...f.chain] }),
    stepUpKey: a1.stepUp,
  });
  const channel = await device.open(() => dialDirect(`ws://127.0.0.1:${f.port()}`), f.ref);
  const inbox: ChannelMessage[] = [];
  channel.onMessage((m) => void inbox.push(m));
  return { device, channel, inbox };
}

async function answer(remote: Remote, from: number, match: (m: ChannelMessage) => boolean): Promise<ChannelMessage> {
  for (let i = 0; i < 600; i++) {
    const found = remote.inbox.slice(from).find(match);
    if (found !== undefined) return found;
    await sleep(5);
  }
  throw new Error('no answer within 3 s');
}

/** `ok` when the call was authorized, else the refusal's code. */
async function call(remote: Remote, name: string, input: unknown): Promise<string> {
  const id = crypto.randomUUID();
  const from = remote.inbox.length;
  await remote.channel.send({ t: 'call', id, name, input });
  const m = (await answer(remote, from, (x) => x.t === 'result' && x.id === id)) as unknown as { ok: boolean; error?: { code: string } };
  return m.ok ? 'ok' : m.error!.code;
}

/** `ok` when the act was accepted, else the refusal's reason. */
async function act(f: Fixture, remote: Remote, name: string, input: unknown): Promise<string> {
  const action = remote.device.action({ machine: f.ref, action: name, args: input as Record<string, unknown> });
  const from = remote.inbox.length;
  await remote.channel.send({ t: 'act', action });
  const m = (await answer(remote, from, (x) => x.t === 'ack' && x.opId === action.opId)) as unknown as { state: string; reason?: string };
  return m.state === 'accepted' ? 'ok' : m.reason!;
}

describe('the taskBoard commands, asked through the endpoint', { timeout: 30_000 }, () => {
  it('are each answered `not-offered` to the machine’s owner, as a call and as an act, and nothing reaches the machine', async () => {
    const f = await start();
    const owner = await open(f);
    for (const [name, input] of Object.entries(COMMANDS)) {
      expect(await call(owner, name, input), `${name} as a call`).toBe('not-offered');
      expect(await act(f, owner, name, input), `${name} as an act`).toBe('not-offered');
    }
    expect(f.asked.filter((asked) => asked.includes('taskBoard'))).toEqual([]);
  });

  it('are each refused `no-rule` still where an offer table offers them, and nothing reaches the machine', async () => {
    const offered: Offers = { ...OFFERS, commands: { ...OFFERS.commands, ...Object.fromEntries(Object.keys(COMMANDS).map((name) => [name, { kind: 'call', executor: 'machine', target: 'machine' }])) } };
    const f = await start(offered);
    const owner = await open(f);
    for (const [name, input] of Object.entries(COMMANDS)) expect(await call(owner, name, input), name).toBe('no-rule');
    expect(f.asked.filter((asked) => asked.includes('taskBoard'))).toEqual([]);
  });
});
