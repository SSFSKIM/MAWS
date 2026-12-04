// A machine whose question sheets a remote device reads and answers (the question sheet's C6.1,
// docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md, M2's Decisions): a started, enrolled endpoint dialled
// by test devices over the sealed channel, with the real executors, over fake services whose `machine` dispatch is the
// spine's own handlers on a bus: the real sheet service over a scratch sminos home with the stand-in door, its remote side,
// and `machine.op` over a real ledger, so a put crosses every layer the child writes. sminos's record of each session is a
// fake the suite edits (`records`); the index is one table the suite owns (`index`), which answers `sheet.session` and is
// the bindings the endpoint is made with, so the two never differ. A request to the machine can be held (`hold`), the
// stand-in door can be held at its barrier (`door`), and every request is logged (`asked`).
//
// The org: A, an admin who owns the machine (a1); B, a member (b1, a Mac; bw, the phone's web-cards device, with a passkey
// in the org state and the authenticator that signs for it); C, a member (c1). Every session, record and text is invented.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M2): a device may list
// capabilities (`open`'s third argument); the sheet service's events reach the endpoint as the machine's (`sheet.changed`),
// and a suite says a hint of its own (`emit`); the machine answers `session.get` from the index table (a lane B
// subscription's placement); and an engine host stands in for MAWS-run sessions (`engine`): one it runs answers
// `session.status` and `session.pendingItems`, any other `unknown session`, as the real one does for a session it holds
// no row for. A suite may connect sminos on RL10 (`sminos`), for a terminal session's bridge, and read every request and
// every read of the records in one order (`trace`).
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4): the record a
// session has a role on is the sheet service's (`resolve`), read by the spine's `sheet.session` and by the endpoint's
// step alike, and a suite may hold that inventory back at what it held for some sessions (`index.holdRecords`) while
// the files move under it, so a read of the record is newer than what the endpoint judges.
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64urlEncode, type ByteDuplex, generateSigningKey, keyId, memoryOrgView, NO_CERTIFICATES, type SignedOrgState, type SigningKey } from 'org-protocol';
import { SoftwareAuthenticator } from '../../apps/org-protocol/test-support/authenticator.ts';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import { OpLedger } from '@shared/host/op-ledger';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { CommandName } from '@shared/ipc/schema';
import { createEndpoint, type Endpoint, type SheetWaitingSource } from '../../src/endpoint';
import { EndpointOrg } from '../../src/endpoint/org-sync';
import type { SessionRecord, SessionTarget } from '../../src/endpoint/sources';
import { EndpointState } from '../../src/endpoint/state/store';
import type { SheetBindingSource, SheetIndexed, SheetRecordOf } from '../../src/endpoint/targets';
import { registerMachineOps } from '../../src/services/machine-ops';
import { registerSheetRemote, type SheetBindings } from '../../src/services/sheet/remote';
import { createSheetService, registerSheet, type SheetService } from '../../src/services/sheet/service';
import { fakeBus, type FakeBus } from '../support/fake-bus';
import { FAKE_SMINOS } from '../support/sheet-records';
import { SheetDevice } from '../support/sheet-device';
import { dialDirect } from './carriers';
import { fakeServices, type FakeServices } from './fake-services';
import type { FakeSminos } from './rl10/fake-sminos';
import { PROJECT, sminos as connectSminos, type Fixture } from './sub-harness';
import { endorsed, genesis, iso, memberId, newDevice, successor, type TestDevice } from './org-fixtures';

const ORG = 'org-sheet';
const TAILNET = '100.101.102.105';
const HUB = 'http://127.0.0.1:9';
const RP_ID = 'hub.example';
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export type Org = { A: string; B: string; C: string; a1: TestDevice; b1: TestDevice; bw: TestDevice; c1: TestDevice; passkey: SoftwareAuthenticator; recovery: SigningKey };
let members: Promise<Org> | null = null;
export function sheetOrg(): Promise<Org> {
  members ??= (async () => {
    const [A, B, C] = [memberId(), memberId(), memberId()];
    const [a1, b1, c1] = await Promise.all([newDevice('a1'), newDevice('b1'), newDevice('c1')]);
    const phone = await newDevice('bw', 'web-cards');
    const passkey = new SoftwareAuthenticator(await generateSigningKey(), base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), RP_ID);
    const card = { ...phone.device, passkey: passkey.passkey };
    delete card.stepUpPub;
    const bw = await endorsed(ORG, B, { ...phone, device: card }, b1);
    return { A, B, C, a1, b1, bw, c1, passkey, recovery: await generateSigningKey() };
  })();
  return members;
}

/** The index's bindings, one table: engine session id → the app session whose record names it now, and its spawner. */
export class IndexTable {
  readonly rows = new Map<string, { appSessionId: string; launchedBy?: string }>();
  ready = true;
  /** How many times the endpoint's own synchronous read (`of`) was made: the standing check's reads. */
  endpointReads = 0;
  /** The endpoint's read fails (a SQLite error) while still `ready`, as the index's synchronous read can. */
  endpointFails = false;
  /** C6.3: the spine's named read (`sheet.session` for a session) fails while still `ready`, as it can there too. */
  spineFails = false;
  bind(session: string, appSessionId: string, launchedBy?: string): void {
    this.rows.set(session, { appSessionId, ...(launchedBy === undefined ? {} : { launchedBy }) });
  }
  /** C8: the record a session has a role on, as the sheet service holds it (the world sets it). */
  recordOf: (session: string) => SheetRecordOf | null = () => null;
  /** C8 (M4's fix round 2): whether the service's read of the record is behind the disk (the world sets it). */
  staleOf: (session: string) => boolean = () => false;
  /** C8: the inventory as held back for some sessions, what it held for them when held. */
  held: Map<string, SheetRecordOf | null> | null = null;
  holdRecords(sessions: readonly string[]): void {
    this.held = new Map(sessions.map((session) => [session, this.recordOf(session)]));
  }
  releaseRecords(): void {
    this.held = null;
  }
  /** C8: the record as both the spine and the endpoint read it: the held one where it is held. */
  record(session: string): SheetRecordOf | null {
    return this.held?.has(session) === true ? this.held.get(session)! : this.recordOf(session);
  }
  /** What the spine's `sheet.session` answers from (spine-root.ts' shape). */
  readonly spine: SheetBindings = {
    ready: () => this.ready,
    of: (session) => {
      if (this.spineFails) throw new Error('SQLITE_IOERR: disk I/O error');
      const row = this.rows.get(session);
      return row === undefined ? null : { appSessionId: row.appSessionId, launchedBy: row.launchedBy ?? null };
    },
  };
  /** What the endpoint reads in a hand-over's step (sheet-seam.ts' shape). */
  readonly endpoint: SheetBindingSource = {
    ready: () => this.ready,
    of: (session): SheetIndexed => {
      this.endpointReads += 1;
      if (this.endpointFails) throw new Error('SQLITE_IOERR: disk I/O error');
      const row = this.rows.get(session);
      return row === undefined ? null : { appSessionId: row.appSessionId, ...(row.launchedBy === undefined ? {} : { launchedBy: { member: row.launchedBy } }) };
    },
    record: (session) => this.record(session),
    stale: (session) => this.staleOf(session),
  };
}

/** sminos's records as the endpoint reads them, and which app sessions were handed off (a record seen for them). */
export class Records {
  readonly held = new Map<string, SessionRecord>();
  /** Where each read of a record is said, `record <lane>` (the world's `trace`). */
  trace: string[] | null = null;
  readonly handed = new Set<string>();
  readonly #listeners = new Set<(target: SessionTarget) => void>();
  set(record: SessionRecord, target: SessionTarget = record.lane === 'A' ? { lane: 'A', session: record.session } : { lane: 'B', session: record.session, appSessionId: '' }): void {
    this.held.set(`${record.lane}:${record.session}`, record);
    this.#tell(target);
  }
  drop(lane: 'A' | 'B', session: string): void {
    this.held.delete(`${lane}:${session}`);
    this.#tell(lane === 'A' ? { lane, session } : { lane, session, appSessionId: '' });
  }
  #tell(target: SessionTarget): void {
    for (const listener of [...this.#listeners]) listener(target);
  }
  readonly source = {
    record: (target: SessionTarget) => {
      this.trace?.push(`record ${target.lane}`);
      return this.held.get(`${target.lane}:${target.session}`) ?? null;
    },
    onChange: (listener: (target: SessionTarget) => void) => (this.#listeners.add(listener), () => void this.#listeners.delete(listener)),
    handedOff: (target: SessionTarget) => target.lane === 'B' && this.handed.has(target.appSessionId),
  };
}

/** A request to the machine held after its answer was made, until let go. */
export type Held = { reached: Promise<void>; release(): void };

export type SheetWorld = {
  endpoint: Endpoint;
  /** The spine's bus: a suite registers a stand-in read on it (the question sheet's C6.2: `attention.snapshot`) or emits. */
  bus: FakeBus;
  services: FakeServices;
  ref: string;
  org: Org;
  home: string;
  service: SheetService;
  index: IndexTable;
  records: Records;
  /** Every request the endpoint made of the machine's services and hosts, `<owner> <name>`, in order. */
  asked: string[];
  /** `asked` and each read of sminos's records (`record <lane>`), in one order; a suite may add its own reads. */
  trace: string[];
  /** C6.3: sminos on RL10, reporting `members` (sub-harness' `laneAMember`), its pending set restated empty. */
  sminos(members: Array<Record<string, unknown>>): Promise<FakeSminos>;
  /** Names whose next request of the machine rejects (its dispatch failed, as a front that went away), after any hold. */
  rejects: Set<string>;
  /** The `nth` request of `name` from now on is held once its answer is made (1: the next). */
  hold(name: string, nth?: number): Held;
  /** The stand-in door, held at its barrier until let go. */
  door: { hold(): void; release(): void };
  /** The inbox of a session's record, as the stand-in door appended it. */
  inbox(session: string): { key: string; by: string; kind: string; batch?: string }[];
  /** A device of the org on a sealed channel, listing `capabilities` in its `h1` (none by default). */
  open(who: TestDevice, member: string, capabilities?: readonly string[]): Promise<SheetDevice>;
  /** C6.3: the engine host's running sessions, by app session id (any other: `unknown session`). */
  engine: Map<string, { launchId: string; engineSessionId: string }>;
  /** C6.3: an event of the machine (or of `owner`), as the services' `onEvent` hands it the endpoint. */
  emit(name: string, payload: unknown, owner?: 'engine-host' | 'pty-host' | 'machine'): void;
  /** C6.3: the origin a web-cards assertion is made for (the hub's). */
  origin: string;
  /** A new head, so every member's ranks read before it are no longer current. */
  newHead(): Promise<void>;
  /** The services' ledger's answer for an operation, as `machine.opQuery` gives it. */
  ledger(opId: string, opCreated: string): Promise<unknown>;
};

const worlds: Array<{ endpoint: Endpoint; services: FakeServices; service: SheetService; dirs: string[]; links: FakeSminos[] }> = [];

/** Stops every world started since the last call (a suite's afterEach). */
export async function stopSheetWorlds(): Promise<void> {
  for (const w of worlds.splice(0)) {
    for (const link of w.links) link.close();
    await w.endpoint.stop();
    w.service.stop();
    w.services.cleanup();
    for (const dir of w.dirs) rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * `env`: the endpoint's environment beside the direct listener's switch (C6.3: a capability withheld). `sheets` (C6.3's
 * walk): the count's seam over the spine's sheet service, so the endpoint counts sheets and joins MAWS-run members.
 * Every event the sheet service emits reaches the endpoint, as `mawsd`'s services front hands its events on (C6.3);
 * `feeds` (the question sheet's C6.2) adds the bus's `attention.changed`, so a device's `attention` feed hears an event a
 * suite emits on `bus`.
 */
export async function sheetWorld(
  options: {
    putMs?: number;
    feeds?: boolean;
    env?: Record<string, string>;
    recheckRetryMs?: number[];
    sheets?: SheetWaitingSource;
    /** C6.3 (the branch review): authorization reads sminos's records from the endpoint's own `Members` (RL10's, `w.sminos`), and its hand-off mark from the endpoint's state, in place of `records`; the spine lists its records (`session.list`) from the index's rows. */
    members?: true;
    /** C6.3 (the branch review): the hand-off mark on disk before the endpoint starts (a restarted machine's). */
    handedOff?: { appSessionIds: string[]; engineSessionIds: string[] };
    /** C8 (the branch review): a file the stand-in door prints for a put, as it is, in place of its `queued` results. */
    doorResults?: string;
  } = {},
): Promise<SheetWorld> {
  const org = await sheetOrg();
  const { A, B, C, a1, b1, bw, c1, recovery } = org;
  const services = fakeServices();
  const ref = services.machine.ref;
  const dirs = [mkdtempSync(join(tmpdir(), 'sheet-world-home-')), mkdtempSync(join(tmpdir(), 'sheet-world-ops-'))];
  const [home, opsDir] = dirs as [string, string];
  const barrier = join(opsDir, 'door-open');
  writeFileSync(barrier, '');

  // The spine's handlers: the sheet service, its remote side over the index table, and machine.op over a real ledger
  const index = new IndexTable();
  const records = new Records();
  const bus = fakeBus();
  type Owner = 'engine-host' | 'pty-host' | 'machine';
  const listeners = new Set<(owner: Owner, message: { name: string; payload: unknown }) => void>();
  const tell = (name: string, payload: unknown, owner: Owner = 'machine') => {
    for (const listener of [...listeners]) listener(owner, { name, payload });
  };
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '', FAKE_SMINOS_BARRIER: barrier, ...(options.doorResults === undefined ? {} : { FAKE_SMINOS_RESULTS: options.doorResults }) }),
    env: { MAWS_SMINOS_CLI: FAKE_SMINOS },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: (name, payload) => {
      if (bus.emit(name, payload)) tell(name, payload);
    },
    timing: { pollMs: 40, debounceMs: 10, ...(options.putMs === undefined ? {} : { putMs: options.putMs }) },
  });
  registerSheet(service, bus.register);
  // C8: the record as the service resolves it, held back where the suite holds it, for `sheet.session` as for the step
  index.staleOf = (session) => service.stale(session);
  index.recordOf = (session) => {
    const resolved = service.resolve(session);
    return resolved === null ? null : { storage: resolved.storage, keeper: resolved.keeper, keeperGen: resolved.keeperGen, ...(resolved.fellBack === true ? { fellBack: true as const } : {}), ...(resolved.unreadable === true ? { unreadable: true as const } : {}) };
  };
  const resolving = (session: string): ReturnType<SheetService['resolve']> => {
    if (index.held?.has(session) !== true) return service.resolve(session);
    const held = index.held.get(session)!;
    return held === null ? null : { ...held, role: held.keeper === session ? 'keeper' : 'predecessor' };
  };
  // a view that delegates to the service, so a suite that swaps one of its methods later (the class walk's faults) is seen
  const remote: SheetService = Object.assign(Object.create(service) as SheetService, { resolve: resolving });
  registerSheetRemote(remote, bus.register, { bindings: index.spine });
  registerMachineOps(bus, OpLedger.open(opsDir, 'spine-ops.jsonl'));
  // the service's `sheet.changed` already reaches the endpoint through its `emit`; `feeds` adds what a suite emits itself
  if (options.feeds === true) bus.onEmitted('attention.changed', (payload) => tell('attention.changed', payload));

  const asked: string[] = [];
  const trace: string[] = [];
  records.trace = trace;
  const rejects = new Set<string>();
  const holds: Array<{ name: string; left: number; reached: () => void; gate: Promise<void> }> = [];
  const endpointRef = endableClientRef('endpoint');
  const engine = new Map<string, { launchId: string; engineSessionId: string }>();
  services.onEvent = (listener) => (listeners.add(listener), () => void listeners.delete(listener));
  // C6.3: the engine host as a lane B subscription reads it, and the index's record of an app session
  const engineHost = (name: string, input: unknown): HostResponse => {
    const app = (input as { appSessionId?: string } | null)?.appSessionId ?? '';
    const running = engine.get(app);
    if (name === 'session.status' || name === 'session.pendingItems') {
      if (running === undefined) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: `unknown session ${app}` } };
      return { t: 'res', id: '0', ok: true, value: name === 'session.status' ? { appSessionId: app, launchId: running.launchId, engineSessionId: running.engineSessionId, state: 'idle' } : { items: [] } };
    }
    return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: `no engine-host here (${name})` } };
  };
  const recordOf = (input: unknown): HostResponse => {
    const app = (input as { appSessionId?: string } | null)?.appSessionId;
    const row = [...index.rows].find(([, bound]) => bound.appSessionId === app);
    if (row === undefined) return { t: 'res', id: '0', ok: false, error: { code: 'internal', message: `unknown session ${app}` } };
    const [engineSessionId, bound] = row;
    return { t: 'res', id: '0', ok: true, value: { appId: app, engineSessionId, ...(bound.launchedBy === undefined ? {} : { launchedBy: { member: bound.launchedBy } }) } };
  };
  services.dispatch = async (owner, name, input, client): Promise<HostResponse> => {
    asked.push(`${owner} ${name}`);
    trace.push(`${owner} ${name}`);
    let answer: HostResponse;
    if (owner === 'engine-host') answer = engineHost(name, input);
    else if (owner !== 'machine') answer = { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: `no ${owner} here (${name})` } };
    else if (name === 'session.get') answer = recordOf(input);
    else if (name === 'session.list' && options.members === true) answer = { t: 'res', id: '0', ok: true, value: { sessions: [...index.rows].map(([engineSessionId, bound]) => ({ appId: bound.appSessionId, engineSessionId })), revision: 1 } };
    else answer = { t: 'res', id: '0', ...(await bus.main(name as CommandName, input, { client: client ?? endpointRef, remote: true })) } as HostResponse;
    for (const h of holds) if (h.name === name) h.left -= 1;
    const held = holds.find((h) => h.name === name && h.left === 0);
    if (held !== undefined) {
      holds.splice(holds.indexOf(held), 1);
      held.reached();
      await held.gate;
    }
    if (rejects.delete(name)) throw new Error(`the services' front went away (${name})`);
    return answer;
  };

  // The org and an enrolled endpoint (as test/endpoint/grades.test.ts starts one)
  const key = await generateSigningKey(true);
  const kid = await keyId(key.pub);
  const s1 = await genesis(ORG, A, a1, recovery);
  const s2 = await successor(s1, [a1], (s) => {
    s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device, bw.device] });
    s.members.push({ id: C, email: 'c@example.com', role: 'member', devices: [c1.device] });
    s.machines.push({ name: 'mini', ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name: 'mini', ref });
  });
  const chain: SignedOrgState[] = [s1, s2];
  const state = EndpointState.open(services.machine.stateDir);
  state.setMachineKey({ version: 1, keyId: kid, jwk: (await crypto.subtle.exportKey('jwk', key.privateKey)) as JsonWebKey, created: iso(Date.now()) });
  state.setLedger({ version: 1, heldKeys: [kid], grants: {}, highWater: {} });
  state.setEnrollment({ version: 1, state: 'org-listed', name: 'mini', ref, org: ORG, hub: HUB, enrollment: 'e'.repeat(32), credentials: { clientId: 'id', clientSecret: 'secret' }, at: iso(Date.now()) });
  state.setOrg({ version: 1, org: ORG, pinned: { roots: s1.state.root.keys, recoveryPub: recovery.pub }, head: null, chain: [], hashes: [], certificates: NO_CERTIFICATES, acceptedTransitions: [], highWater: 0 });
  await new EndpointOrg(state, { log: () => {} }).adopt(chain, []);
  if (options.handedOff !== undefined) state.setHandedOff(options.handedOff);
  let port = 0;
  const listen = (server: Server) =>
    new Promise<number>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => resolve((port = (server.address() as AddressInfo).port)));
    });
  const endpoint = createEndpoint({
    sleep: (ms) => sleep(Math.min(ms, 50)),
    env: { MAWS_ENDPOINT_DIRECT: '1', ...options.env },
    direct: { interfaces: () => ({ utun4: [{ address: TAILNET, family: 'IPv4', internal: false, netmask: '255.255.255.255', mac: '00:00:00:00:00:00', cidr: null }] }), listen },
    authorization: { ...(options.members === true ? {} : { records: records.source }), checkouts: { known: () => false }, settingsMode: () => 'default' },
    sheetBindings: index.endpoint,
    ...(options.sheets === undefined ? {} : { sheets: options.sheets }),
    ...(options.recheckRetryMs === undefined ? {} : { subscriptions: { recheckRetryMs: options.recheckRetryMs } }),
  });
  await endpoint.start(services);
  const links: FakeSminos[] = [];
  worlds.push({ endpoint, services, service, dirs, links });
  for (let i = 0; port === 0; i++) {
    if (i > 200) throw new Error('the direct listener never bound');
    await sleep(10);
  }

  return {
    endpoint,
    bus,
    services,
    ref,
    org,
    home,
    service,
    index,
    records,
    asked,
    trace,
    async sminos(members) {
      const link = await connectSminos({ services, endpoint } as unknown as Fixture, members);
      links.push(link);
      link.send({ t: 'pending', project: PROJECT, raised: [] });
      return link;
    },
    rejects,
    hold(name, nth = 1) {
      let reached!: () => void;
      let release!: () => void;
      const at = new Promise<void>((resolve) => (reached = resolve));
      const gate = new Promise<void>((resolve) => (release = resolve));
      holds.push({ name, left: nth, reached, gate });
      return { reached: at, release };
    },
    door: { hold: () => rmSync(barrier, { force: true }), release: () => writeFileSync(barrier, '') },
    inbox(session) {
      const file = join(home, 'sheet', session, 'inbox.jsonl');
      return existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as { key: string; by: string; kind: string; batch?: string }) : [];
    },
    engine,
    emit: tell,
    origin: new URL(HUB).origin,
    async open(who, member, capabilities = []) {
      const clientClass = who.device.class;
      const device = new Device({
        identity: { org: ORG, member, device: who.device.id, clientClass, channelKey: who.channel, build: 'sheet-world', capabilities: [...capabilities] },
        org: memoryOrgView({ chain: [...chain] }),
        ...(clientClass === 'web-cards' ? { authenticator: org.passkey } : { stepUpKey: who.stepUp }),
      });
      // the endpoint's `h2` kept as it arrived, before anything is sealed
      const handshake: Array<Record<string, unknown>> = [];
      const dial = async (): Promise<ByteDuplex> => {
        const io = await dialDirect(`ws://127.0.0.1:${port}`);
        return {
          send: (bytes) => io.send(bytes),
          close: (reason) => io.close(reason),
          ...(io.onClose === undefined ? {} : { onClose: (listener: (reason: string) => void) => io.onClose!(listener) }),
          onBytes: (listener) =>
            io.onBytes((bytes) => {
              const message = handshakeOf(bytes);
              if (message !== null) handshake.push(message);
              listener(bytes);
            }),
        };
      };
      const channel = await device.open(dial, ref);
      const opened = new SheetDevice(device, channel, ref, clientClass === 'web-cards' ? new URL(HUB).origin : undefined);
      opened.handshake = handshake;
      return opened;
    },
    async newHead() {
      const next = await successor(chain[chain.length - 1]!, [a1], () => {});
      const out = await endpoint.cli('revoke', ['-'], JSON.stringify(next));
      if (out.code !== 0) throw new Error(out.out);
      chain.push(next);
    },
    async ledger(opId, opCreated) {
      const answer = await bus.main('machine.opQuery', { opId, opCreated, tombstoneIfAbsent: false });
      return answer.ok ? answer.value : answer;
    },
  };
}

/** A handshake message (`h2`) in the carrier's bytes, or null for anything else (a sealed frame is no JSON). */
function handshakeOf(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const value = JSON.parse(new TextDecoder().decode(bytes)) as unknown;
    return typeof value === 'object' && value !== null && (value as { t?: unknown }).t === 'h2' ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
