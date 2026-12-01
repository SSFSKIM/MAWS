// RL10's conversation (O10 M6's Proves) replayed against the real server: an endpoint enrolled and listed in a
// throwaway org on desk-hub's Worker in Miniflare (miniflare-hub.ts), and sminos played by fake-sminos.ts from
// conversation.json, the fixture O12's phase 2 copies for its own conformance replay. What happens on the endpoint's
// side between sminos's lines (a device's words, a hub that reposts or forges, a restart, a revocation, a lane A action)
// is this suite's `scenes`; a lane A action that names a `member` is only decided by the endpoint's authorizer, as that
// member's device, and never sent. Events reach the endpoint from the hub through its log relay's entry point
// (`rl10.relay.fromHub`), where the hub link hands them, so a hostile hub's frames can be played; what the endpoint
// sends the hub is the hub link's own `send`, watched.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlDecode, importOrgKey, machineProjectId, seal, verify, encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { audienceDigest, base64urlEncode, generateSigningKey, isListingGone, keyId, signEvent, streamWriter, verifyEvent, type Action, type SignedOrgState, type SigningKey, type OrgState } from 'org-protocol';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { createEndpoint, type Endpoint } from '../../../src/endpoint';
import type { Decision } from '../../../src/endpoint/authorize';
import type { SessionRecord } from '../../../src/endpoint/sources';
import type { ListingsFile } from '../../../src/endpoint/state/store';
import { fakeServices, type FakeServices } from '../fake-services';
import { ADMIN, ORG, startMiniflareHub, type LocalHub } from '../miniflare-hub';
import { endorsed, genesis, memberId, newDevice, revokedDevice, successor, type TestDevice } from '../org-fixtures';
import { expectListed, FakeSminos as Sminos, replayCase, type Conversation, type FakeSminos, type Frame } from './fake-sminos';
import { TestOrg, type Rl1Machine } from '../../../apps/desk-hub/test/support/rl1';

const conversation = JSON.parse(fs.readFileSync(join(__dirname, 'conversation.json'), 'utf8')) as Conversation;
const sample = conversation.bindings;
const NAME = sample.name as string;
const PROJECT = sample['project:P'] as string;

let hub: LocalHub;
let stopHub: () => Promise<void>;
let a1: TestDevice;
let b1: TestDevice;
let b2: TestDevice;
/** B's third device, endorsed by b2, which the head holds only from the `add-device` scene on. */
let b3: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let A: string;
const B = memberId();
let services: FakeServices;
let endpoint: Endpoint;
let legacyKey: string;
/** Every frame the endpoint sent the hub, in order (its hub link's `send`, watched). */
const toHub: Frame[] = [];
const heard: Array<{ kind: string }> = [];
const devices: Record<string, TestDevice> = {};
/** The device words each `device-words` scene made, by seq. */
const madeWords = new Map<number, Record<string, unknown>>();
/** The other machines the `add-machine` scene enrolled in the org, by name: their signing keys. */
const machines = new Map<string, SigningKey>();
let answer: Promise<Record<string, unknown>> | null = null;
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function until<T>(check: () => T | Promise<T>, what: string, ms = 10_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(25);
  }
}

async function accept(edit: (s: OrgState) => void | Promise<void>): Promise<void> {
  const next = await successor(head, [a1], edit);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: next });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  head = next;
}

/** A started endpoint on `services`, its hub link's sends watched and engine.sessions answering for lane B. */
async function startEndpoint(options: { askMs?: number } = {}): Promise<Endpoint> {
  const started = createEndpoint({
    build: sample.build as string,
    sleep: (ms) => sleep(Math.min(ms, 50)),
    ...(options.askMs === undefined ? {} : { uplink: { bytes: 8 * 1024 * 1024, reserve: 1024 * 1024, askMs: options.askMs } }),
  });
  const send = started.hub.send.bind(started.hub);
  started.hub.send = (frame) => {
    toHub.push(structuredClone(frame) as Frame);
    return send(frame);
  };
  started.rl10.onSession((message) => void heard.push(message));
  await started.start(services);
  return started;
}

beforeAll(async () => {
  ({ hub, stop: stopHub } = await startMiniflareHub());
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  a1 = await newDevice('a1');
  b1 = await newDevice('b1');
  b2 = await endorsed(ORG, B, await newDevice('b2'), b1);
  b3 = await endorsed(ORG, B, await newDevice('b3'), b2);
  Object.assign(devices, { b1, b2, b3 });
  recovery = await generateSigningKey();
  head = await genesis(ORG, A, a1, recovery);
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: head })).status).toBe(201);
  await accept((s) => void s.members.push({ id: B, email: 'b@example.com', role: 'member', devices: [b1.device, b2.device] }));
  services = fakeServices();
  services.dispatch = async (_owner, name) =>
    name === 'engine.sessions'
      ? { t: 'res', id: '0', ok: true, value: [{ appSessionId: sample['app:S3'], engineSessionId: sample['session:S3'] }] }
      : { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: name } };
  endpoint = await startEndpoint();
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = endpoint.cli('enroll', ['--name', NAME, '--wait', '30', '--json'], code);
  const key = await until(async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'the posted key');
  await accept((s) => {
    s.machines.push({ name: NAME, ref: services.machine.ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name: NAME, ref: services.machine.ref });
  });
  expect((await enrolling).code).toBe(0);
  await until(() => endpoint.hub.connected && fs.existsSync(join(services.machine.stateDir, 'rl10.json')), 'the hub link and rl10.json');
  legacyKey = base64urlEncode(crypto.getRandomValues(new Uint8Array(32)));
}, 120_000);

const closers: Array<() => void> = [];

afterAll(async () => {
  for (const close of closers.splice(0)) close();
  for (const c of connections.values()) c.close();
  await endpoint?.stop();
  services?.cleanup();
  await stopHub?.();
});

const listings = (): ListingsFile => {
  const path = join(services.machine.stateDir, 'listings.json');
  return fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as ListingsFile) : {};
};
const rl10Info = () => JSON.parse(fs.readFileSync(join(services.machine.stateDir, 'rl10.json'), 'utf8')) as { socket: string; token: string };
const connections = new Map<string, FakeSminos>();

async function runBindings(): Promise<Record<string, unknown>> {
  const enrollment = JSON.parse(fs.readFileSync(join(services.machine.stateDir, 'enrollment.json'), 'utf8')) as { at: string };
  const machineKey = JSON.parse(fs.readFileSync(join(services.machine.stateDir, 'machine-key.json'), 'utf8')) as { keyId: string };
  const revoked = await revokedDevice(B, b1.device);
  return {
    ...sample,
    org: ORG,
    hub: hub.url,
    ref: services.machine.ref,
    enrolled: enrollment.at,
    token: rl10Info().token,
    wrongToken: 'f'.repeat(64),
    legacyKey,
    'member:A': A,
    'member:B': B,
    'kid:b1': await keyId(b1.device.channelPub),
    'kid:b2': await keyId(b2.device.channelPub),
    'kid:b3': await keyId(b3.device.channelPub),
    'kid:b1-step': revoked.find((r) => 'key' in r.holder && r.holder.key === 'step-up')?.keyId,
    'kid:machine': machineKey.keyId,
    'project:machine': machineProjectId(ORG, NAME),
    'digest:A': audienceDigest([A]),
    'digest:B': audienceDigest([B]),
    'members:AB': [A, B].sort(),
    'digest:AB': audienceDigest([A, B]),
  };
}

/** The event the endpoint sent the hub at `(writer, seq)` in `project` (P unless named), each copy in order. */
const sentUp = (writer: string, seq: number, project = PROJECT) =>
  toHub.flatMap((f) => (f.t === 'events' && f.project === project ? (f.events as Array<Record<string, unknown>>) : [])).filter((e) => e.writer === writer && e.seq === seq);

const nonEmpty = <T>(list: T[]) => (list.length > 0 ? list : null);
const fromHub = (events: unknown[]) => endpoint.rl10.relay.fromHub({ t: 'events', project: PROJECT, events });

/**
 * The endpoint authorizer's decision on `action` from `member`'s device, with `shares` read into its session's record
 * (sminos sends no shares until O8, so the share is this suite's): an `act` scene that names a member, never sent.
 */
async function decide(action: Action, member: string, shares: unknown): Promise<Decision> {
  const members = endpoint.rl10.members;
  const withShares = (held: SessionRecord | null, target: { session: string }) => (held !== null && target.session === action.session ? { ...held, shares: shares as SessionRecord['shares'] } : held);
  // a decision reads the record through `peek` (C6.3's branch review: a read that writes nothing); `record` as before
  const record = members.record.bind(members);
  const peek = members.peek.bind(members);
  const shared = [vi.spyOn(members, 'record').mockImplementation((target) => withShares(record(target), target)), vi.spyOn(members, 'peek').mockImplementation((target) => withShares(peek(target), target))];
  try {
    return await endpoint.authorizer.authorize({ kind: 'act', name: action.action, input: action.args, action }, { member, device: action.device, clientClass: 'native-mac' }, Date.now());
  } finally {
    for (const spy of shared) spy.mockRestore();
  }
}

const scenes = async (step: { scene: string } & Record<string, unknown>, bindings: Record<string, unknown>): Promise<void> => {
  switch (step.scene) {
    case 'legacy-kept': {
      const path = join(services.machine.stateDir, 'legacy.json');
      await until(() => fs.existsSync(path), 'legacy.json');
      expect(fs.statSync(path).mode & 0o777).toBe(0o600);
      expect(services.lines.join('\n')).not.toContain(legacyKey);
      expect(endpoint.status().legacyKey).toBe(true);
      return;
    }
    case 'engine-sessions':
      return;
    case 'listed':
    case 'withdrawn': {
      const entry = await until(() => {
        const held = listings()[step.session as string];
        return held !== undefined && isListingGone(held.record.body) === (step.scene === 'withdrawn') ? held : null;
      }, `${step.scene} ${String(step.session)}`, (step.within as number | undefined) ?? 10_000);
      await until(() => toHub.some((f) => f.t === 'listing' && JSON.stringify(f.record) === JSON.stringify(entry.record)), 'the listing sent the hub');
      // `held`: the member frame the endpoint still holds for the session, which a withdrawn listing alone can't tell
      // from a member the endpoint refused or dropped.
      if (step.held !== undefined) expect(endpoint.rl10.members.get(step.session as string)).toMatchObject(step.held as object);
      return;
    }
    case 'hub-holds': {
      // `project`: the log it went up in, and the scope it is signed over (P unless named).
      const project = (step.project as string | undefined) ?? PROJECT;
      const [event] = await until(() => nonEmpty(sentUp(step.writer as string, step.seq as number, project)), 'the upload');
      expect(event.created).toBe(step.created);
      const ctx = { org: ORG, project };
      expect(await verifyEvent(ctx, head.state, event as never, { certs: [], retirements: [] }, new Date())).toEqual({ ok: true });
      expect(await verify(await importOrgKey(base64urlDecode(legacyKey)), 'log', project, event)).toBe(true);
      if (step.attest !== undefined) expect((event.attest as { owners: string[] }).owners).toEqual(step.attest);
      else expect(event.attest).toBeUndefined();
      if (step.thread !== undefined) expect(event.thread).toBe(step.thread);
      // The hub took it: nothing came back refused for it.
      await sleep(200);
      expect(connections.get('main')?.received.some((f) => f.t === 'refused' && (f.refusal as { seq?: number }).seq === step.seq && (f.refusal as { writer?: string }).writer === step.writer)).toBe(false);
      return;
    }
    case 'hub-resend':
      return endpoint.rl10.relay.fromHub({ t: 'resend', project: PROJECT, writer: step.writer as string, from: step.from as number });
    case 'resent-identical': {
      const copies = await until(() => nonEmpty(sentUp(step.writer as string, step.seq as number).slice(1)), 'the resend');
      copies.unshift(sentUp(step.writer as string, step.seq as number)[0]);
      expect(JSON.stringify(copies[1])).toBe(JSON.stringify(copies[0]));
      return;
    }
    case 'hub-echo':
      return fromHub([sentUp(step.writer as string, step.seq as number)[0]]);
    case 'hub-repost': {
      const writer = step.writer as string;
      const original = writer.startsWith('hub/') ? madeWords.get(step.from as number) : sentUp(writer, step.from as number)[0];
      return fromHub([{ ...original, seq: step.to }]);
    }
    case 'hub-forged-own': {
      const [model] = sentUp(step.writer as string, 1);
      return fromHub([{ ...model, seq: step.seq, text: 'words this machine never wrote' }]);
    }
    case 'hub-rejected': {
      await until(() => toHub.some((f) => f.t === 'rejected' && (f.event as { writer: string; seq: number } | null)?.seq === step.seq && (f.event as { writer: string }).writer === step.writer && f.reason === step.reason), `a rejected ${String(step.reason)}`);
      return;
    }
    case 'device-words': {
      const device = devices[step.device as string];
      const at = new Date().toISOString();
      // `project`: the log they go into and the scope they are signed over (P unless named); `alias`, the addressee's;
      // `thread`, the addressee's thread the words are owed to (inside a channel's log, where every addressee names one).
      const project = (step.project as string | undefined) ?? PROJECT;
      const to = { session: step.session, alias: (step.alias as string | undefined) ?? 'bob', ...(step.thread === undefined ? {} : { thread: step.thread }) };
      const draft = { kind: 'human', from: 'human', member: B, to: [to], text: `from ${String(step.device)}`, created: at, nonce: base64urlEncode(crypto.getRandomValues(new Uint8Array(16))) };
      const signed = await signEvent({ org: ORG, project }, draft, device.channel.privateKey, device.channel.pub);
      const event: Record<string, unknown> = { ...signed, writer: `hub/${B}`, seq: step.seq, ts: at };
      if (step.forged === true) event.text = 'words the device never signed';
      else if (project === PROJECT) madeWords.set(step.seq as number, event);
      if (typeof step.binding === 'string') bindings[step.binding] = event;
      return endpoint.rl10.relay.fromHub({ t: 'events', project, events: [event] });
    }
    case 'legacy-words': {
      const event = { ts: '2026-10-27T18:04:00.000Z', writer: 'old-mini/human', seq: step.seq, kind: 'human', from: 'human', to: '*', text: 'from a machine not yet moved' };
      return fromHub([await seal(await importOrgKey(base64urlDecode(legacyKey)), 'log', PROJECT, event)]);
    }
    case 'notified': {
      await sleep(300);
      const told = toHub.filter((f) => f.t === 'notify' && f.session === step.session && f.kind === step.kind);
      expect(told.length).toBe(step.count);
      return;
    }
    case 'notify': {
      // The last notify the hub was told of the session is this one, and notified.json keeps a count above 0 alone.
      const session = step.session as string;
      await until(() => {
        const last = toHub.findLast((f) => f.t === 'notify' && f.session === session);
        return last !== undefined && last.kind === step.kind && last.pending === step.pending;
      }, `a notify ${String(step.kind)} ${String(step.pending)} for ${session}`);
      const path = join(services.machine.stateDir, 'notified.json');
      const notified = fs.existsSync(path) ? (JSON.parse(fs.readFileSync(path, 'utf8')) as Record<string, { pending: number }>) : {};
      expect(notified[session]?.pending).toBe((step.pending as number) > 0 ? step.pending : undefined);
      return;
    }
    case 'heard':
      await until(() => heard.some((m) => m.kind === step.kind), `a ${String(step.kind)} message`);
      return;
    case 'act': {
      const name = step.as as string;
      const action = {
        v: 1 as const,
        org: ORG,
        machine: services.machine.ref,
        device: (step.device as string | undefined) ?? 'a1',
        opId: bindings[`opId:${name}`] as string,
        opCreated: bindings[`created:${name}`] as string,
        action: step.action as string,
        ...(step.session === undefined ? {} : { session: step.session as string, context: { lane: 'A' as const, session: step.session as string, launch: step.launch as string } }),
        args: step.args as Record<string, unknown>,
        nonce: (bindings[`nonce:${name}`] as string | undefined) ?? base64urlEncode(new Uint8Array(16)),
        created: (bindings[`created:${name}`] as string | undefined) ?? new Date().toISOString(),
      };
      if (name === undefined) Object.assign(action, { opId: 'cmVmdXNlZC1vcC1pZC0wMDAx', opCreated: action.created });
      if (step.member !== undefined) {
        const decision = await decide(action as unknown as Action, step.member as string, step.shares);
        // An admitted act's decision also carries `stands` (authorize.ts), which this table doesn't read.
        expect(decision).toMatchObject(step.refused === undefined ? { ok: true, target: { lane: 'A', session: step.session } } : { ok: false, reason: step.refused });
        return;
      }
      const sent = endpoint.rl10.rpc(action as never, { member: A, device: 'a1' }, (bindings[`fingerprint:${name}`] as string | undefined) ?? 'none');
      if (step.refused !== undefined) expect(sent).toEqual({ ok: false, reason: step.refused });
      else expect(sent.ok).toBe(true);
      if (name === 'spawn') bindings['proof:spawn'] = action;
      return;
    }
    case 'query':
      answer = endpoint.rl10.query(step.opId as string, step.opCreated as string | undefined);
      return;
    case 'tombstone':
      answer = endpoint.rl10.tombstone(step.opId as string, step.opCreated as string | undefined);
      return;
    case 'answered': {
      const got = await answer!;
      if (step.ok !== undefined) expect(got.ok).toBe(step.ok);
      else expect(got.state).toBe(step.state);
      if (step.member !== undefined) expect(got.member ?? null).toBe(step.member);
      return;
    }
    case 'restart': {
      await endpoint.stop();
      endpoint = await startEndpoint();
      await until(() => endpoint.hub.connected && fs.existsSync(join(services.machine.stateDir, 'rl10.json')), 'the restarted endpoint');
      bindings.token = rl10Info().token;
      return;
    }
    case 'holds': {
      // docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md, Interfaces §I: whether the endpoint counts a member of
      // `log` among the logs this machine holds one of (this suite's endpoint signs no record, so not its `known`); with no
      // sminos connected there is no answer, which is neither
      const log = step.log as string;
      await until(() => endpoint.rl10.sminosView()?.sessionProjects().includes(log) === step.held, `${log} ${step.held === true ? 'held' : 'not held'}`, step.within as number);
      return;
    }
    case 'not-rejected':
      expect(toHub.some((f) => f.t === 'rejected' && (f.event as { writer: string; seq: number } | null)?.seq === step.seq && (f.event as { writer: string }).writer === step.writer)).toBe(false);
      return;
    case 'add-device': {
      const device = devices[step.device as string];
      await accept((s) => void s.members.find((m) => m.id === B)!.devices.push(device.device));
      await until(() => endpoint.status().stateVersion === head.state.version, 'the new head');
      return;
    }
    case 'revoke': {
      const device = devices[step.device as string];
      const revoked = await revokedDevice(B, device.device);
      await accept((s) => {
        const member = s.members.find((m) => m.id === B)!;
        member.devices = member.devices.filter((d) => d.id !== device.device.id);
        s.revoked.push(...revoked);
      });
      await until(() => endpoint.status().stateVersion === head.state.version, 'the new head');
      return;
    }
    case 'add-machine': {
      // Another machine of the org, owned by `owners`: its name, ref and key id bound for the steps after it.
      const name = step.name as string;
      const key = await generateSigningKey();
      const ref = base64urlEncode(crypto.getRandomValues(new Uint8Array(16)));
      await accept((s) => {
        s.machines.push({ name, ref, pub: key.pub, owners: step.owners as string[] });
        s.machineNames.push({ name, ref });
      });
      await until(() => endpoint.status().stateVersion === head.state.version, 'the new head');
      machines.set(name, key);
      bindings[`ref:${name}`] = ref;
      bindings[`kid:${name}`] = await keyId(key.pub);
      return;
    }
    case 'machine-event': {
      // An event of one of `machine`'s sessions in `project`'s log, signed over that project and attested to `owners`,
      // arriving from the hub there; with no `owners`, unattested (its operator's, `session: human`).
      const key = machines.get(step.machine as string)!;
      const at = new Date().toISOString();
      const body = {
        ts: at,
        created: at,
        writer: `${String(step.machine)}/${String(step.session)}`,
        seq: step.seq,
        ...(step.body as Record<string, unknown>),
        ...(step.owners === undefined ? {} : { attest: { owners: step.owners, ownersProof: [], origin: { kind: 'terminal' }, stateVersion: head.state.version } }),
      };
      const event = await signEvent({ org: ORG, project: step.project as string }, body, key.privateKey, key.pub);
      if (typeof step.binding === 'string') bindings[step.binding] = event;
      return endpoint.rl10.relay.fromHub({ t: 'events', project: step.project as string, events: [event] });
    }
    default:
      throw new Error(`no scene ${step.scene}`);
  }
};

it('replays the conversation O12 copies, line for line', async () => {
  const bindings = await runBindings();
  for (const c of conversation.cases) await replayCase(c, { socket: () => rl10Info().socket, scenes, bindings, connections, listed: ['audience'] });
  for (const c of connections.values()) expectListed(c, ['audience'], 'the end of the conversation');
  // Nothing secret reached a log line.
  const log = services.lines.join('\n');
  expect(log).not.toContain(legacyKey);
  expect(log).not.toContain(bindings.token as string);
}, 120_000);

// P5 O18 M2 (docs/doperpowers/plans/2026-11-05-p5-o18-message-reach.md): a private session's events through the real
// signer to the M1 hub, read by B's machine on RL1 (owned by B, advertising `audience`), after the replay above.
it('replays a private session against the hub: notices through the real signer, streams served by audience, a spawner redacted, a registry outage retried', async () => {
  const org = TestOrg.of(hub as never, A, a1 as never, recovery, head);
  const bm: Rl1Machine = await org.machine('b-view', { capabilities: ['audience'], owners: [B] });
  head = org.head;
  closers.push(() => bm.close());
  // An endpoint whose uplink asks a hole again after half a second, so a `state-unavailable` lands within the test.
  await endpoint.stop();
  endpoint = await startEndpoint({ askMs: 500 });
  await until(() => endpoint.hub.connected && endpoint.status().stateVersion === head.state.version && fs.existsSync(join(services.machine.stateDir, 'rl10.json')), 'the endpoint on the new head');
  const info = rl10Info();
  const sminos = await Sminos.open(info.socket);
  closers.push(() => sminos.close());
  sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: ['audience'], token: info.token, sminos: { version: 'o18' }, policy: { read_only: false, ceiling: 'settings' } });
  await sminos.next((f) => f.t === 'welcome', 'the welcome');
  // sminos's `snapshots?` responder: its log holds no remote snapshot, so each project is one empty last page.
  const answered = new Set<number>();
  const responder = setInterval(() => {
    sminos.received.forEach((f, i) => {
      if (f.t !== 'snapshots?' || answered.has(i)) return;
      answered.add(i);
      sminos.send({ t: 'snapshots', id: f.id, project: f.project, events: [], next: null, done: true });
    });
  }, 20);
  closers.push(() => clearInterval(responder));
  sminos.send({ t: 'hello', project: PROJECT, name: 'maws', have: {} });
  await bm.sync(PROJECT);

  const sid = () => crypto.randomUUID();
  const S = sid();
  const L = sid();
  const K = sid();
  const L2 = sid();
  const member = (session: string, alias: string, record: Record<string, unknown>) =>
    sminos.send({ t: 'member', session, alias, project: PROJECT, lane: 'A', state: 'idle', cwd: '/w', owners: ['@machine'], ownersProof: [], origin: { kind: 'terminal' }, ...record });
  const told = (session: string, policyRev: number) => sminos.next((f) => f.t === 'audience' && f.session === session && f.policyRev === policyRev, `the audience of ${session} at ${policyRev}`);
  const ts = () => new Date().toISOString();
  const up = (events: Array<Record<string, unknown>>) => sminos.send({ t: 'events', project: PROJECT, events });
  const refusedOf = (writer: string) => sminos.received.filter((f) => f.t === 'refused' && (f.refusal as { writer?: string }).writer === writer);
  const atB = (writer: string, seq: number) => bm.log.get(PROJECT)?.get(writer)?.get(seq) as Record<string, unknown> | undefined;
  const sorted = (m: string[]) => [...new Set(m)].sort();

  // S, private to {A, B}, then B's share removed: the notice, audience {B}, through the real signer.
  member(S, 'secret', { access: 'private', shares: [{ member: B, grade: 'list' }], policyRev: 1 });
  const first = await told(S, 1);
  expect(first.members).toEqual(sorted([A, B]));
  // Its first rev withdrew no one the endpoint knew of: no `withdrawn`.
  expect(first).not.toHaveProperty('withdrawn');
  const shared = streamWriter(`${NAME}/${S}`, sorted([A, B]));
  up([{ ts: ts(), writer: shared, seq: 1, kind: 'joined', session: S, alias: 'secret' }]);
  await until(() => atB(shared, 1), 'S’s shared snapshot at B');
  member(S, 'secret', { access: 'private', policyRev: 2 });
  const removed = await told(S, 2);
  expect(removed.members).toEqual([A]);
  // The frame names who the change withdrew, the notice's exact audience, since sminos holds no member list.
  expect(removed.withdrawn).toEqual([B]);
  const notice = streamWriter(`${NAME}/${S}`, [B]);
  const alone = streamWriter(`${NAME}/${S}`, [A]);
  up([
    { ts: ts(), writer: notice, seq: 1, kind: 'unlisted', session: S },
    { ts: ts(), writer: alone, seq: 1, kind: 'joined', session: S, alias: 'secret' },
  ]);
  const unlisted = await until(() => atB(notice, 1), 'the notice at B');
  expect(unlisted).toMatchObject({ kind: 'unlisted', session: S, policyRev: 2, audience: [B] });

  // L, listed, then private with no share: its notice's audience is every other member of the org.
  member(L, 'open', { policyRev: 0 });
  await told(L, 0);
  up([{ ts: ts(), writer: `${NAME}/${L}`, seq: 1, kind: 'joined', session: L, alias: 'open' }]);
  await until(() => atB(`${NAME}/${L}`, 1), 'L’s listed snapshot at B');
  member(L, 'open', { access: 'private', policyRev: 1 });
  const closed = await told(L, 1);
  const everyone = sorted(head.state.members.map((m) => m.id).filter((id) => id !== A));
  expect(closed.withdrawn).toEqual(everyone);
  const gone = streamWriter(`${NAME}/${L}`, everyone);
  up([{ ts: ts(), writer: gone, seq: 1, kind: 'unlisted', session: L }]);
  expect(await until(() => atB(gone, 1), 'L’s notice at B')).toMatchObject({ audience: everyone, policyRev: 1 });

  // K, a listed child of the now private S: its snapshot and attestation don't name its spawner.
  member(K, 'child', { origin: { kind: 'sminos', spawnerSession: S }, policyRev: 0 });
  await told(K, 0);
  up([{ ts: ts(), writer: `${NAME}/${K}`, seq: 1, kind: 'joined', session: K, alias: 'child', origin: { kind: 'sminos', spawnerSession: S } }]);
  const child = await until(() => atB(`${NAME}/${K}`, 1), 'K’s snapshot at B');
  expect((child.origin as { spawnerSession: unknown }).spawnerSession).toBeNull();
  expect((child.attest as { origin: Record<string, unknown> }).origin.spawnerSession).toBeUndefined();
  expect(JSON.stringify(child)).not.toContain(S);

  // The registry unreadable: a say naming K is refused `state-unavailable` and stored nowhere; the registry back, the
  // endpoint asks sminos for it again on its own, with no further write and no reconnect, and it lands.
  member(L2, 'open2', { policyRev: 0 });
  await told(L2, 0);
  await hub.registryLacks('policies');
  const say = { ts: ts(), writer: `${NAME}/${L2}`, seq: 1, kind: 'say', from: 'open2', to: [{ session: K, alias: 'child' }], text: 'after the outage' };
  up([say]);
  await until(() => refusedOf(`${NAME}/${L2}`).some((f) => (f.refusal as { reason: string }).reason === 'state-unavailable'), 'the state-unavailable refusal');
  await hub.registryLacks(null);
  await sminos.next((f) => f.t === 'resend' && f.writer === `${NAME}/${L2}` && f.from === 1, 'the endpoint’s ask for it again', 10_000);
  up([say]);
  expect(await until(() => atB(`${NAME}/${L2}`, 1), 'the say at B')).toMatchObject({ text: 'after the outage' });

  // Nothing of what B may not read reached B's machine, and the hub admitted every event (nothing withheld).
  expect(bm.log.get(PROJECT)?.has(alone)).toBe(false);
  expect(JSON.stringify(bm.frames)).not.toContain(audienceDigest([A]));
  for (const writer of [shared, notice, alone, `${NAME}/${L}`, gone, `${NAME}/${K}`]) expect(refusedOf(writer)).toEqual([]);
}, 120_000);
