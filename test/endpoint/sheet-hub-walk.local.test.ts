// The walk at the hub (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M4; B14,
// B15's hub half): what the endpoint tells desk-hub's Worker (in Miniflare, miniflare-hub.ts), and what the hub then
// holds, sends and pushes, in two worlds that differ only in the sheets of a machine's sessions. Each world is a real
// endpoint, enrolled and listed in the suite's org, relaying one project, with three sessions: one listed, one private,
// and one listed in a project it does not relay. Its count is fed by the spine's seam (sheet-push.local.test.ts' kind):
// in one world no session has a sheet; in the other each has one, whose questions are asked, answered and whose records
// go. Every text frame the endpoint sends the hub is read off its socket; the two worlds' frames are equal but for the
// listed session's `notify` frames, which carry no field beyond today's; the hub pushes only to that session's owner,
// keeps no count of the other two, and a member who does not own it is sent nothing but the one `presence` frame each
// of those `notify` frames makes.
//
// B15: a phone (`web-cards`) on a channel the hub's relay carries reads a reference whose body holds a random marker,
// and a question whose text holds it, from a real sheet service; the marker reaches the phone, and is in no line the
// hub's runtime logged, in no push it sent (decrypted), and in no byte of the directory its storage is persisted in.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { base64urlEncode, generateSigningKey, keyId, memoryOrgView, type ChannelMessage, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey, type Listings as HubListings } from 'desk-hub/protocol';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest';
import { endableClientRef } from '@shared/ipc/client';
import type { HostResponse } from '@shared/ipc/host-protocol';
import type { CommandName } from '@shared/ipc/schema';
import { SoftwareAuthenticator } from '../../apps/org-protocol/test-support/authenticator.ts';
import { TestDevice as Device } from '../../apps/org-protocol/test-support/test-device.ts';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { createEndpoint, type Endpoint, type EndpointOptions, type SheetWaiting, type SheetWaitingSource } from '../../src/endpoint';
import type { RecordSource } from '../../src/endpoint/sources';
import { registerSheetRemote } from '../../src/services/sheet/remote';
import { createSheetService, registerSheet, type SheetService } from '../../src/services/sheet/service';
import { fakeBus } from '../support/fake-bus';
import { FAKE_SMINOS, rewriteState, seedRecord } from '../support/sheet-records';
import { SheetDevice } from '../support/sheet-device';
import { RelayDialer } from './carriers';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, credentials, ORG, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { endorsed, genesis, memberId, newDevice, successor, type TestDevice } from './org-fixtures';

let hub: LocalHub;
let stopHub: () => Promise<void>;
let a1: TestDevice;
let aw: TestDevice;
let passkey: SoftwareAuthenticator;
let recovery: SigningKey;
const chain: SignedOrgState[] = [];
let A: string;
const B = memberId();
const MEMBER_B = 'b@example.com';
let phoneA: UserAgent;
let phoneB: UserAgent;
const started: Array<{ endpoint: Endpoint; services: FakeServices; cleanup: () => void }> = [];
const sockets: WebSocket[] = [];
const uuid = () => crypto.randomUUID();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** How long a step waits to see that nothing more arrives. */
const QUIET_MS = 1200;
const AT = '2026-11-30T10:00:00.000Z';
const CARDS = ['rl2.sheet-cards'];

async function until<T>(check: () => T | Promise<T>, what: string, ms = 15_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(25);
  }
}

async function accept(edit: (s: OrgState) => void): Promise<void> {
  const next = await successor(chain.at(-1)!, [a1], edit);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: next });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  chain.push(next);
}

// Every text frame an endpoint sends the hub, read where its socket sends it: the machine's socket is known by its path,
// and its machine by the `hello` that opens it.
type Up = { ref: string; frame: { t: string } & Record<string, unknown> };
const up: Up[] = [];
const machineOf = new WeakMap<WebSocket, string>();
const send = WebSocket.prototype.send;

beforeAll(async () => {
  ({ hub, stop: stopHub } = await startMiniflareHub());
  hub.expectRuntimeLog(/[\s\S]*/); // every line the hub's runtime writes is kept, for B15 to read
  WebSocket.prototype.send = function (this: WebSocket, data: unknown, ...rest: unknown[]) {
    const options = rest[0] as { binary?: boolean } | undefined;
    if (this.url.endsWith('/machine/socket') && (typeof data === 'string' || options?.binary === false)) {
      const frame = JSON.parse(typeof data === 'string' ? data : Buffer.from(data as Uint8Array).toString('utf8')) as Up['frame'];
      if (frame.t === 'hello' && typeof frame.machine === 'string') machineOf.set(this, frame.machine);
      const ref = machineOf.get(this);
      if (ref !== undefined) up.push({ ref, frame });
    }
    return (send as (...args: unknown[]) => void).call(this, data, ...rest);
  } as typeof send;
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  chain.push(await genesis(ORG, A, a1, recovery));
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: chain[0] })).status).toBe(201);
  // A's phone: a web-cards device with a passkey, endorsed by A's Mac
  const phone = await newDevice('aw', 'web-cards');
  passkey = new SoftwareAuthenticator(await generateSigningKey(), base64urlEncode(crypto.getRandomValues(new Uint8Array(16))), new URL(hub.url).hostname);
  const card = { ...phone.device, passkey: passkey.passkey };
  delete card.stepUpPub;
  aw = await endorsed(ORG, A, { ...phone, device: card }, a1);
  const b1 = await newDevice('b1');
  await accept((s) => {
    s.members.find((m) => m.id === A)!.devices.push(aw.device);
    s.members.push({ id: B, email: MEMBER_B, role: 'member', devices: [b1.device] });
  });
  [phoneA, phoneB] = await Promise.all([userAgent(`https://push.test/hub-walk-a-${uuid()}`), userAgent(`https://push.test/hub-walk-b-${uuid()}`)]);
  for (const [who, ua] of [[ADMIN, phoneA], [MEMBER_B, phoneB]] as const) {
    expect((await hub.fetchAs(who, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ua.endpoint, keys: ua.keys } })).status).toBe(200);
  }
}, 120_000);

afterAll(async () => {
  WebSocket.prototype.send = send;
  for (const socket of sockets) socket.terminate();
  for (const run of started) await run.endpoint.stop();
  for (const run of started) run.cleanup();
  await stopHub?.();
});

/** An endpoint over `services`, enrolled through its command line as `name` and listed in the org state, its heartbeat
 * 300 ms so the hub's `hb-ack` confirms within a second. */
async function enrolled(services: FakeServices, name: string, options: EndpointOptions, cleanup: () => void = () => {}): Promise<Endpoint> {
  const endpoint = createEndpoint({ build: 'c6-3-m4-walk', sleep: (ms) => sleep(Math.min(ms, 50)), ...options });
  await endpoint.start(services);
  started.push({ endpoint, services, cleanup: () => (services.cleanup(), cleanup()) });
  const ref = services.machine.ref;
  await hub.timing(`ref:${ref}`, { heartbeatMs: 300, leaseMs: 3000 });
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = endpoint.cli('enroll', ['--name', name, '--wait', '30', '--json'], code);
  const key = await until(async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'the posted key');
  await accept((s) => {
    s.machines.push({ name, ref, pub: key.pub, owners: [A] });
    s.machineNames.push({ name, ref });
  });
  expect((await enrolling).code).toBe(0);
  await until(() => endpoint.hub.connected, 'the hub link’s welcome');
  return endpoint;
}

/** `project` relayed by `endpoint`. */
const relay = (endpoint: Endpoint, project: string) => endpoint.hub.openProject(project, { hello: () => ({ name: 'hub-walk', have: {} }), down: () => {} });

/** The listings the hub holds of `ref`'s sessions. */
async function listingsOf(ref: string): Promise<HubListings['listings']> {
  return ((await (await hub.fetchAs(ADMIN, '/api/listings')).json()) as HubListings).listings.filter((l) => l.body.machine === ref);
}

/** Every pushed notice since `from`, as the phone it went to decrypts it. */
async function pushedSince(from: number): Promise<Array<{ to: 'A' | 'B'; session: string; kind: string; text: string }>> {
  const out: Array<{ to: 'A' | 'B'; session: string; kind: string; text: string }> = [];
  for (const push of hub.pushes.slice(from)) {
    const ua = push.endpoint === phoneA.endpoint ? phoneA : push.endpoint === phoneB.endpoint ? phoneB : null;
    if (ua === null) continue;
    const text = new TextDecoder().decode(await decrypt(ua, push.body));
    const notice = JSON.parse(text) as { session: string; kind: string };
    out.push({ to: ua === phoneA ? 'A' : 'B', session: notice.session, kind: notice.kind, text });
  }
  return out;
}

type Frame = { t: string } & Record<string, unknown>;
type Presence = { t: 'presence'; online: boolean; pending: Record<string, Record<string, unknown>> };
/** An app socket to the machine as `who`, and every text frame it receives, in order (its first presence awaited). */
async function appSocket(ref: string, who: string): Promise<Frame[]> {
  const socket = new WebSocket(`${hub.url.replace(/^http/, 'ws')}/api/machines/${encodeURIComponent(ref)}/socket`, { headers: credentials(who) });
  sockets.push(socket);
  const frames: Frame[] = [];
  socket.on('message', (data, isBinary) => {
    if (!isBinary) frames.push(JSON.parse(String(data)) as Frame);
  });
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  await until(() => frames.some((frame) => frame.t === 'presence'), 'the socket’s first presence');
  return frames;
}

type Counted = { listing: string | null; told: number; ids: string[] };
function counted(services: FakeServices, session: string): Counted | null {
  const path = join(services.machine.stateDir, 'sheet-counted.json');
  if (!fs.existsSync(path)) return null;
  return (JSON.parse(fs.readFileSync(path, 'utf8')) as { sheets: Record<string, Counted> | null }).sheets?.[session] ?? null;
}

/**
 * The spine's sheet service as the endpoint's seam sees it, over several sessions (sheet-push.local.test.ts' `sheetSeam`,
 * widened): `scan` is a load's scan (its inventory told when it is the first or its set of records changed, as the seam's
 * contract says), `set` a later read of one record. sminos's lane A record of each session, owned by `owners`.
 */
function sheetsSeam(sessions: readonly string[], owners: readonly string[]) {
  let records: Map<string, SheetWaiting> | null = null;
  const inventories = new Set<() => void>();
  const sheets: SheetWaitingSource = {
    all: () => (records === null ? null : { complete: true, records: new Map(records) }),
    of: (id) => (records === null ? null : records.get(id)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: () => () => {},
    load: () => {},
  };
  const sessionRecords: RecordSource = {
    record: (target) => (target.lane === 'A' && sessions.includes(target.session) ? { session: target.session, lane: 'A', owners: [...owners] } : null),
    onChange: () => () => {},
  };
  return {
    options: { sheets, sheetBindings: { ready: () => true, of: () => null }, authorization: { records: sessionRecords } } satisfies EndpointOptions,
    scan(next: Map<string, SheetWaiting>) {
      const changed = records === null || [...records.keys()].sort().join() !== [...next.keys()].sort().join();
      records = new Map(next);
      if (changed) for (const listener of [...inventories]) listener();
    },
    set: (session: string, waiting: SheetWaiting) => void records?.set(session, waiting),
  };
}

const waiting = (ids: string[], stamp: string): SheetWaiting => ({ ids, live: ids, stamp });

/** A frame with each world's names put as their roles, and what a signature, a clock or a lease makes of it as one word. */
const VOLATILE = new Set(['sig', 'issued', 'revision', 'generation', 'leaseGeneration', 'at']);
function normalized(value: unknown, names: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') {
    let out = value;
    for (const [name, role] of names) out = out.split(name).join(role);
    return out;
  }
  if (Array.isArray(value)) return value.map((item) => normalized(item, names));
  if (typeof value === 'object' && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, VOLATILE.has(key) ? '<volatile>' : normalized(item, names)]));
  }
  return value;
}

type Seen = {
  hidden: boolean;
  names: Map<string, string>;
  sessions: { L: string; V: string; U: string };
  /** Every text frame but `hb` the endpoint sent the hub, from its enrollment. */
  frames: Frame[];
  pushes: Awaited<ReturnType<typeof pushedSince>>;
  /** What the owner's and B's app sockets received once the sheets began. */
  owner: Frame[];
  other: Frame[];
  listings: unknown;
};

/** One world walked: `hidden`, each session has a sheet whose questions are asked, answered and whose record goes; else none has one. */
async function walkHub(hidden: boolean): Promise<Seen> {
  const sessions = { L: uuid(), V: uuid(), U: uuid() };
  const projects = { P1: uuid(), P2: uuid() };
  const spine = sheetsSeam(Object.values(sessions), ['@machine']);
  const services = fakeServices();
  const ref = services.machine.ref;
  const name = `hub-walk-${hidden ? 'sheet' : 'none'}`;
  const from = { up: up.length, pushes: hub.pushes.length };
  const endpoint = await enrolled(services, name, spine.options);
  relay(endpoint, projects.P1);
  const report = { lane: 'A' as const, state: 'waiting', title: 'Asks on its sheet', owners: ['@machine'] };
  await endpoint.listings.report({ ...report, session: sessions.L, project: projects.P1 });
  await endpoint.listings.report({ ...report, session: sessions.V, project: projects.P1, access: 'private' });
  await endpoint.listings.report({ ...report, session: sessions.U, project: projects.P2 });
  await until(async () => (await listingsOf(ref)).some((l) => l.body.session === sessions.L), 'the listing stored');
  await until(() => endpoint.listings.listed(sessions.L) !== null, 'the listing current for notify');
  const owner = await appSocket(ref, ADMIN);
  const other = await appSocket(ref, MEMBER_B);
  await sleep(QUIET_MS);
  const mark = { owner: owner.length, other: other.length };

  const all = Object.values(sessions);
  const each = (ids: string[], stamp: string) => new Map(all.map((session) => [session, waiting(ids, stamp)]));
  const hint = () => {
    for (const session of all) endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 1 } } });
  };
  // the spine's first scan: a question waits on each session's sheet, or there is no sheet
  spine.scan(hidden ? each(['q1'], 'stamp-0') : new Map());
  if (hidden) await until(() => counted(services, sessions.L)?.told === 1, 'the baseline confirmed');
  await sleep(QUIET_MS);
  // a question asked on each: the hint comes in both worlds, a sheet to read behind it in one
  if (hidden) for (const session of all) spine.set(session, waiting(['q1', 'q2'], 'stamp-1'));
  hint();
  if (hidden) await until(() => counted(services, sessions.L)?.ids.includes('q2') === true, 'q2 counted');
  await sleep(QUIET_MS);
  // the first answered
  if (hidden) for (const session of all) spine.set(session, waiting(['q2'], 'stamp-2'));
  hint();
  if (hidden) await until(() => counted(services, sessions.L)?.told === 1, 'the answered question settled');
  await sleep(QUIET_MS);
  // the records go
  spine.scan(new Map());
  await sleep(2 * QUIET_MS);

  const frames = up.slice(from.up).filter((u) => u.ref === ref && u.frame.t !== 'hb').map((u) => u.frame);
  // each presence B is sent is made by one of the listed session's notify frames: wait for as many as there are
  const notified = frames.filter((frame) => frame.t === 'notify' && frame.session === sessions.L).length;
  await until(() => other.slice(mark.other).length >= notified, 'a presence per notify', 10_000);
  await sleep(QUIET_MS);
  const names = new Map<string, string>([
    [ref, '<ref>'],
    [name, '<name>'],
    [sessions.L, '<listed>'],
    [sessions.V, '<private>'],
    [sessions.U, '<unrelayed>'],
    [projects.P1, '<relayed project>'],
    [projects.P2, '<unrelayed project>'],
  ]);
  return {
    hidden,
    names,
    sessions,
    frames,
    pushes: await pushedSince(from.pushes),
    owner: owner.slice(mark.owner),
    other: other.slice(mark.other),
    listings: normalized(await listingsOf(ref), names),
  };
}

const NOTIFY_FIELDS = ['kind', 'pending', 'project', 'session', 't'];

describe('the walk at the hub (B14)', () => {
  it('tells the hub the same with a sheet as without, but for the listed session’s notify frames; pushes only to its owner; counts nothing of a private or unrelayed session; a non-owner sees one presence per notify', { timeout: 180_000 }, async () => {
    const worlds: Seen[] = [];
    onTestFailed(() => {
      for (const w of worlds) console.log(`world ${w.hidden ? 'with sheets' : 'without'}:\n${w.frames.map((frame) => JSON.stringify(normalized(frame, w.names))).join('\n')}\nB saw:\n${w.other.map((f) => JSON.stringify(normalized(f, w.names))).join('\n')}`);
    });
    worlds.push(await walkHub(false));
    worlds.push(await walkHub(true));
    const [none, sheet] = worlds as [Seen, Seen];

    // the endpoint's frames: equal in every field but the listed session's notify frames, which carry today's fields alone
    const isNotify = (s: Seen) => (frame: Frame) => frame.t === 'notify' && frame.session === s.sessions.L;
    expect(none.frames.filter((frame) => frame.t === 'notify')).toEqual([]);
    const notifies = sheet.frames.filter(isNotify(sheet));
    expect(notifies.length).toBeGreaterThan(0);
    for (const frame of notifies) expect(Object.keys(frame).sort()).toEqual(NOTIFY_FIELDS);
    expect(sheet.frames.filter((frame) => frame.t === 'notify' && !isNotify(sheet)(frame))).toEqual([]); // nothing of the private or unrelayed session
    const rest = (s: Seen) => s.frames.filter((frame) => !isNotify(s)(frame)).map((frame) => JSON.stringify(normalized(frame, s.names))).sort();
    expect(rest(sheet)).toEqual(rest(none));
    // what the hub holds of the machine's sessions: the same listings
    expect(sheet.listings).toEqual(none.listings);

    // pushes: none without a sheet; with one, to the listed session's owner alone, for the question asked after the baseline
    expect(none.pushes).toEqual([]);
    expect(sheet.pushes.map(({ to, session, kind }) => ({ to, session, kind }))).toEqual([{ to: 'A', session: sheet.sessions.L, kind: 'waiting' }]);

    // the owner's count at the hub: of the listed session alone
    for (const s of worlds) {
      for (const frame of s.owner.filter((f) => f.t === 'presence') as unknown as Presence[]) {
        expect(Object.keys(frame.pending)).not.toContain(s.sessions.V);
        expect(Object.keys(frame.pending)).not.toContain(s.sessions.U);
        if (!s.hidden) expect(Object.keys(frame.pending)).not.toContain(s.sessions.L);
      }
    }
    // B, who does not own the session: nothing without a sheet; with one, one presence frame per notify, in today's shape
    expect(none.other).toEqual([]);
    expect(sheet.other).toHaveLength(notifies.length);
    for (const frame of sheet.other as unknown as Presence[]) {
      expect(frame.t).toBe('presence');
      expect(Object.keys(frame).sort()).toEqual(['online', 'pending', 't']);
      for (const entry of Object.values(frame.pending)) expect(Object.keys(entry).sort()).toEqual(['kind', 'pending', 'project']);
      expect(Object.keys(frame.pending)).not.toContain(sheet.sessions.V);
      expect(Object.keys(frame.pending)).not.toContain(sheet.sessions.U);
    }
  });
});

/** Every file under `dir`, as bytes, read now (one gone between the listing and its read is left out). */
function persisted(dir: string): Array<{ path: string; bytes: Buffer }> {
  const out: Array<{ path: string; bytes: Buffer }> = [];
  for (const path of fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })) {
    try {
      const full = join(dir, path);
      if (fs.statSync(full).isFile()) out.push({ path, bytes: fs.readFileSync(full) });
    } catch {
      // removed by the runtime since it was listed
    }
  }
  return out;
}

/**
 * A machine with the spine's real sheet service over a scratch sminos home (sheet-world.ts' composition, its door
 * stand-in and ledger left out: nothing here is put), the endpoint's reads of the bindings finding no binding.
 */
function sheetMachine(): { services: FakeServices; service: SheetService; home: string; cleanup(): void } {
  const services = fakeServices();
  const home = fs.mkdtempSync(join(tmpdir(), 'hub-walk-home-'));
  const bus = fakeBus();
  const service = createSheetService({
    home: Promise.resolve(home),
    shell: Promise.resolve({ PATH: process.env.PATH ?? '' }),
    env: { MAWS_SMINOS_CLI: FAKE_SMINOS },
    configHome: Promise.resolve(join(home, 'no-config')),
    sessionOf: () => null,
    onSessionsChanged: () => () => {},
    emit: (name, payload) => void bus.emit(name, payload),
    timing: { pollMs: 40, debounceMs: 10 },
  });
  registerSheet(service, bus.register);
  registerSheetRemote(service, bus.register, { bindings: { ready: () => true, of: () => null } });
  const client = endableClientRef('endpoint');
  services.dispatch = async (owner, name, input, from): Promise<HostResponse> => {
    if (owner !== 'machine') return { t: 'res', id: '0', ok: false, error: { code: 'unknown_command', message: `no ${owner} here (${name})` } };
    return { t: 'res', id: '0', ...(await bus.main(name as CommandName, input, { client: from ?? client, remote: true })) } as HostResponse;
  };
  return {
    services,
    service,
    home,
    cleanup() {
      service.stop();
      fs.rmSync(home, { recursive: true, force: true });
    },
  };
}

describe('B15: a sheet’s text over the hub’s relay', () => {
  it('reaches the phone in a reference’s body and a question’s text, and is in nothing the hub logged, pushed or stored', { timeout: 120_000 }, async () => {
    const marker = `walk-marker-${uuid()}`;
    const session = uuid();
    const project = uuid();
    const machine = sheetMachine();
    const spine = sheetsSeam([session], [A]);
    const endpoint = await enrolled(machine.services, 'hub-walk-b15', spine.options, () => machine.cleanup());
    const ref = machine.services.machine.ref;
    relay(endpoint, project);
    await endpoint.listings.report({ session, project, lane: 'A', state: 'waiting', title: 'Asks on its sheet', owners: [A] });
    await until(async () => (await listingsOf(ref)).some((l) => l.body.session === session), 'the listing stored');
    await until(() => endpoint.listings.listed(session) !== null, 'the listing current for notify');
    const from = hub.pushes.length;

    // the record: the references fixture's, and a question asked whose text and whose reference's body hold the marker
    seedRecord(machine.home, 'references', 'before', session);
    const body = `# Notes\nThe expiry check: ${marker}\n`;
    const sha = createHash('sha256').update(body).digest('hex');
    fs.writeFileSync(join(machine.home, 'sheet', session, 'refs', sha), body);
    spine.scan(new Map([[session, waiting(['q1', 'q2'], 'stamp-0')]]));
    await until(() => counted(machine.services, session)?.told === 2, 'the baseline confirmed');
    rewriteState(machine.home, session, (state) => ({
      ...state,
      nextId: state.nextId + 1,
      questions: [
        ...state.questions,
        {
          ...state.questions.at(-1),
          id: `q${state.nextId}`,
          revision: 1,
          question: `Does the note keep ${marker}?`,
          askedAt: AT,
          callId: 'toolu_01Marker001',
          references: [{ abs: '/work/proj/notes.md', bytes: body.length, kind: 'text', mtimeMs: 1764496800000, numLines: 2, path: 'notes.md', sha256: sha, size: body.length, startLine: 1, totalLines: 2 }],
        },
      ],
    }));
    spine.set(session, waiting(['q1', 'q2', 'q3'], 'stamp-1'));
    endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 3 } } });
    await until(async () => (await pushedSince(from)).length > 0, 'the push');

    // A's phone, on a channel the hub's relay carries
    const relayed = await RelayDialer.open(hub.url, ref, credentials(ADMIN));
    try {
      const device = new Device({
        identity: { org: ORG, member: A, device: aw.device.id, clientClass: 'web-cards', channelKey: aw.channel, build: 'hub-walk', capabilities: CARDS },
        org: memoryOrgView({ chain: [...chain] }),
        authenticator: passkey,
      });
      const phone = new SheetDevice(device, await device.open(() => relayed.dial(), ref), ref, new URL(hub.url).origin);
      const read = await until(async () => {
        const answer = await phone.body(session, { ref: sha });
        return answer.ok ? answer : null;
      }, 'the body served');
      expect(read).toMatchObject({ ok: true, output: { kind: 'text', text: body } });
      await phone.channel.send({ t: 'sub', sub: 'cards', session: { lane: 'A', id: session }, view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
      await until(() => JSON.stringify(phone.part('cards').whole ?? null).includes(`Does the note keep ${marker}?`), 'the question’s text on the phone');
      await sleep(QUIET_MS);
    } finally {
      relayed.close();
    }

    // the hub: no log line, no push and no stored byte holds the marker; the store read is the hub's (it holds the listing)
    const pushes = await pushedSince(from);
    expect(pushes.map(({ to, session: s, kind }) => ({ to, session: s, kind }))).toEqual([{ to: 'A', session, kind: 'waiting' }]);
    for (const push of pushes) expect(push.text).not.toContain(marker);
    for (const line of hub.runtimeLogs) expect(line.message).not.toContain(marker);
    const stored = persisted(hub.persist);
    expect(stored.some((file) => file.bytes.includes(session))).toBe(true);
    for (const file of stored) expect(file.bytes.includes(marker), file.path).toBe(false);
  });
});
