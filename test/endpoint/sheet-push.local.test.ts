// The question sheet's C6.3, M3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q5, V16, V16a; B12 and
// B14 at the hub): the push shown where a push can be seen. A real endpoint, enrolled and listed in a throwaway org on
// desk-hub's Worker in Miniflare (miniflare-hub.ts), its heartbeat short so the hub's `hb-ack` confirms its frames
// within a second; its notifier fed sheets directly (the source and the spine are sheet-count.test.ts' and mawsd's), its
// pushes read as the owner's phone decrypts them, and the frames an app socket of a member who does not own the session
// receives. The baseline pushes nothing; a question the notifier has not counted pushes once, to the listing's owner,
// also where another was answered in the same observation and the number did not move; a member who does not own the
// session is sent one `presence` frame per `notify`, in today's shape, and no push; a restart whose first observation
// holds only counted ids pushes nothing, and a new id after it pushes once.
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4, H14; its fix
// round): a moved conversation's sheet, counted by a real `SheetCount` over a seam whose bindings name the record's
// keeper, moves from the storage session's listing to the keeper's at the hub, its number the same, with no second push.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { base64urlEncode, generateSigningKey, keyId, type OrgState, type SignedOrgState, type SigningKey } from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey, type Listings as HubListings } from 'desk-hub/protocol';
import WebSocket from 'ws';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { createEndpoint, type Endpoint, type EndpointOptions, type SheetBindingSource, type SheetWaiting, type SheetWaitingSource } from '../../src/endpoint';
import type { RecordSource, SessionTarget } from '../../src/endpoint/sources';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, credentials, ORG, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { genesis, memberId, newDevice, successor, type TestDevice } from './org-fixtures';

let hub: LocalHub;
let stopHub: () => Promise<void>;
let a1: TestDevice;
let recovery: SigningKey;
let head: SignedOrgState;
let A: string;
const B = memberId();
const MEMBER_B = 'b@example.com';
let phoneA: UserAgent;
let phoneB: UserAgent;
const started: Array<{ endpoint: Endpoint; services: FakeServices; stopped: boolean }> = [];
const sockets: WebSocket[] = [];
const uuid = () => crypto.randomUUID();
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** How long a case waits to see that nothing more arrives. */
const QUIET_MS = 1200;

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
  const next = await successor(head, [a1], edit);
  const response = await hub.fetchAs(ADMIN, '/api/org/state', { body: next });
  if (response.status !== 201) throw new Error(`state: ${response.status} ${await response.text()}`);
  head = next;
}

beforeAll(async () => {
  ({ hub, stop: stopHub } = await startMiniflareHub());
  A = ((await (await hub.fetchAs(ADMIN, '/api/me')).json()) as { member: { id: string } }).member.id;
  a1 = await newDevice('a1');
  recovery = await generateSigningKey();
  head = await genesis(ORG, A, a1, recovery);
  expect((await hub.fetchAs(ADMIN, '/api/org/state', { body: head })).status).toBe(201);
  const b1 = await newDevice('b1');
  await accept((s) => void s.members.push({ id: B, email: MEMBER_B, role: 'member', devices: [b1.device] }));
  [phoneA, phoneB] = await Promise.all([userAgent(`https://push.test/sheet-a-${uuid()}`), userAgent(`https://push.test/sheet-b-${uuid()}`)]);
  for (const [who, ua] of [[ADMIN, phoneA], [MEMBER_B, phoneB]] as const) {
    expect((await hub.fetchAs(who, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ua.endpoint, keys: ua.keys } })).status).toBe(200);
  }
}, 120_000);

afterAll(async () => {
  for (const socket of sockets) socket.terminate();
  for (const run of started) if (!run.stopped) await run.endpoint.stop();
  for (const run of started) run.services.cleanup();
  await stopHub?.();
});

/** An endpoint started over `services` (with `options` beside the suite's), kept for the suite's end. */
async function startEndpoint(services: FakeServices, options: EndpointOptions = {}): Promise<Endpoint> {
  const endpoint = createEndpoint({ build: 'c6-3-m3-suite', sleep: (ms) => sleep(Math.min(ms, 50)), ...options });
  await endpoint.start(services);
  started.push({ endpoint, services, stopped: false });
  return endpoint;
}

async function stopEndpoint(endpoint: Endpoint): Promise<void> {
  const run = started.find((entry) => entry.endpoint === endpoint)!;
  run.stopped = true;
  await endpoint.stop();
}

type Scene = { endpoint: Endpoint; services: FakeServices; ref: string; project: string; session: string };

/**
 * An endpoint enrolled through its command line and listed by the admin, its heartbeat 300 ms (so the hub's `hb-ack`
 * confirms within a second), relaying one project, and one terminal session of it listed at the hub, owned by the
 * machine's owner (A).
 */
async function scene(name: string, options: EndpointOptions = {}, session: string = uuid()): Promise<Scene> {
  const services = fakeServices();
  const endpoint = await startEndpoint(services, options);
  const ref = services.machine.ref;
  await hub.timing(`ref:${ref}`, { heartbeatMs: 300, leaseMs: 3000 });
  await enroll(endpoint, ref, name, false);
  const project = uuid();
  await relayAndList(endpoint, project, session);
  return { endpoint, services, ref, project, session };
}

/**
 * `endpoint` enrolled through its command line as `name`, its posted key put in the org state: a new machine, or (`again`)
 * the ref's machine already listed, its key replaced (an enrollment after an unenrollment).
 */
async function enroll(endpoint: Endpoint, ref: string, name: string, again: boolean): Promise<void> {
  // a code for a machine the org lists already names it
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: again ? { machine: name } : {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(a1.stepUp.pub)], recoveryPub: recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = endpoint.cli('enroll', ['--name', name, '--wait', '30', '--json'], code);
  const key = await until(async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'the posted key');
  // a machine listed already takes its new key, the old one retiring in the same step
  const before = head.state.machines.find((machine) => machine.ref === ref);
  const retired = again && before !== undefined ? { keyId: await keyId(before.pub), pub: before.pub, notAfter: new Date().toISOString(), holder: { machine: ref } } : null;
  await accept((s) => {
    const listed = s.machines.find((machine) => machine.ref === ref);
    if (again && listed !== undefined) {
      listed.pub = key.pub;
      if (retired !== null) s.retired.push(retired);
    } else {
      s.machines.push({ name, ref, pub: key.pub, owners: [A] });
      s.machineNames.push({ name, ref });
    }
  });
  expect((await enrolling).code).toBe(0);
}

/** Once the link is welcomed: `project` relayed and `session` listed in it, at the hub and for notify. */
async function relayAndList(endpoint: Endpoint, project: string, session: string): Promise<void> {
  await until(() => endpoint.hub.connected, 'the hub link’s welcome');
  endpoint.hub.openProject(project, { hello: () => ({ name: 'sheet-push', have: {} }), down: () => {} });
  await endpoint.listings.report({ session, project, lane: 'A', state: 'waiting', title: 'Asks on its sheet', owners: ['@machine'] });
  await until(async () => ((await (await hub.fetchAs(ADMIN, '/api/listings')).json()) as HubListings).listings.some((l) => l.body.session === session), 'the listing stored');
  await until(() => endpoint.listings.listed(session) !== null, 'the listing current for notify');
}

/** The pushes for `session` sent since `from`, as each phone decrypts them. */
async function pushedFor(session: string, from: number): Promise<Array<{ to: 'A' | 'B'; kind: string }>> {
  const out: Array<{ to: 'A' | 'B'; kind: string }> = [];
  for (const push of hub.pushes.slice(from)) {
    const ua = push.endpoint === phoneA.endpoint ? phoneA : push.endpoint === phoneB.endpoint ? phoneB : null;
    if (ua === null) continue;
    const notice = JSON.parse(new TextDecoder().decode(await decrypt(ua, push.body))) as { session: string; kind: string };
    if (notice.session === session) out.push({ to: ua === phoneA ? 'A' : 'B', kind: notice.kind });
  }
  return out;
}

type Presence = { t: 'presence'; online: boolean; pending: Record<string, { project: string; kind: string; pending: number }> };

/** An app socket to the machine as `who`, and every `presence` frame it receives, in order. */
async function appSocket(ref: string, who: string): Promise<Presence[]> {
  const socket = new WebSocket(`${hub.url.replace(/^http/, 'ws')}/api/machines/${encodeURIComponent(ref)}/socket`, { headers: credentials(who) });
  sockets.push(socket);
  const frames: Presence[] = [];
  socket.on('message', (data, isBinary) => {
    if (isBinary) return;
    const frame = JSON.parse(String(data)) as { t: string };
    if (frame.t === 'presence') frames.push(frame as Presence);
  });
  await new Promise((resolve, reject) => socket.once('open', resolve).once('error', reject));
  await until(() => frames.length > 0, 'the socket’s first presence');
  return frames;
}

type Counted = { listing: string | null; told: number; sum: number; ids: string[]; stamp: string | null };
/** `sheet-counted.json`'s entry for `session`, or null. */
function counted(services: FakeServices, session: string): Counted | null {
  const path = join(services.machine.stateDir, 'sheet-counted.json');
  if (!fs.existsSync(path)) return null;
  const file = JSON.parse(fs.readFileSync(path, 'utf8')) as { sheets: Record<string, Counted> | null };
  return file.sheets?.[session] ?? null;
}

/** The baseline: `waiting` found waiting at the first whole set, counted without a push, and confirmed by the hub. */
async function baseline(s: Scene, waiting: string[]): Promise<void> {
  s.endpoint.notifier.sheet(s.session, s.session, waiting, waiting, 'stamp-0');
  s.endpoint.notifier.sheetSet(new Set([s.session]));
  await until(() => {
    const entry = counted(s.services, s.session);
    return entry !== null && entry.listing === s.session && entry.told === waiting.length;
  }, 'the baseline confirmed');
}

describe('the sheet’s push at the hub', () => {
  it('pushes nothing at the baseline, then once to the owner for a question it had not counted, counted once the hub confirms', async () => {
    const s = await scene('sheet-push-once');
    const owner = await appSocket(s.ref, ADMIN);
    const from = hub.pushes.length;
    await baseline(s, ['q1']);
    await until(() => owner.at(-1)?.pending[s.session]?.pending === 1, 'the baseline’s number at the hub');
    expect(owner.at(-1)!.pending[s.session]).toEqual({ project: s.project, kind: 'settled', pending: 1 });
    await sleep(QUIET_MS);
    expect(await pushedFor(s.session, from)).toEqual([]);

    s.endpoint.notifier.sheet(s.session, s.session, ['q1', 'q2'], ['q1', 'q2'], 'stamp-1');
    await until(async () => (await pushedFor(s.session, from)).length > 0, 'the push');
    await until(() => counted(s.services, s.session)?.ids.includes('q2') === true, 'q2 counted at the hub’s confirmation');
    await sleep(QUIET_MS);
    expect(await pushedFor(s.session, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
    expect(owner.at(-1)!.pending[s.session]).toEqual({ project: s.project, kind: 'waiting', pending: 2 });
    expect(counted(s.services, s.session)).toMatchObject({ listing: s.session, told: 2, sum: 2, ids: ['q1', 'q2'] });
  }, 60_000);

  it('pushes once for a question asked while another is answered, the number unchanged; a member who does not own the session gets one presence frame and no push', async () => {
    const s = await scene('sheet-push-swap');
    await baseline(s, ['q1', 'q2']);
    const other = await appSocket(s.ref, MEMBER_B);
    await until(() => other.at(-1)?.pending[s.session]?.pending === 2, 'the number at the hub');
    const frames = other.length;
    const from = hub.pushes.length;

    // q1 answered (queued, still live) and q3 asked, seen in one read
    s.endpoint.notifier.sheet(s.session, s.session, ['q2', 'q3'], ['q1', 'q2', 'q3'], 'stamp-2');
    await until(async () => (await pushedFor(s.session, from)).length > 0, 'the push');
    await until(() => counted(s.services, s.session)?.ids.includes('q3') === true, 'q3 counted');
    await sleep(QUIET_MS);
    expect(await pushedFor(s.session, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
    // B14 (V16a): one frame for the one notify, today's shape, the number unchanged; nothing for B's phone
    const after = other.slice(frames);
    expect(after).toHaveLength(1);
    expect(Object.keys(after[0]!).sort()).toEqual(['online', 'pending', 't']);
    expect(after[0]!.pending[s.session]).toEqual({ project: s.project, kind: 'waiting', pending: 2 });
    expect((await pushedFor(s.session, 0)).filter((push) => push.to === 'B')).toEqual([]);
  }, 60_000);

  it('pushes nothing at a restart whose first observation holds only counted ids, and once for a new one after it', async () => {
    const s = await scene('sheet-push-restart');
    await baseline(s, ['q1']);
    s.endpoint.notifier.sheet(s.session, s.session, ['q1', 'q2'], ['q1', 'q2'], 'stamp-1');
    await until(() => counted(s.services, s.session)?.ids.includes('q2') === true, 'q2 counted before the restart');
    await stopEndpoint(s.endpoint);

    const services = fakeServices({ ref: s.services.machine.ref, profileDir: s.services.machine.profileDir }); // the same machine, started again
    const endpoint = await startEndpoint(services);
    await relayAndList(endpoint, s.project, s.session);
    const owner = await appSocket(s.ref, ADMIN);
    const frames = owner.length;
    const from = hub.pushes.length;
    endpoint.notifier.sheet(s.session, s.session, ['q1', 'q2'], ['q1', 'q2'], 'stamp-1');
    await sleep(QUIET_MS);
    expect(await pushedFor(s.session, from)).toEqual([]);
    expect(owner.slice(frames).filter((frame) => frame.pending[s.session]?.pending !== 2)).toEqual([]);

    endpoint.notifier.sheet(s.session, s.session, ['q1', 'q2', 'q3'], ['q1', 'q2', 'q3'], 'stamp-2');
    await until(async () => (await pushedFor(s.session, from)).length > 0, 'the push for the new id');
    await sleep(QUIET_MS);
    expect(await pushedFor(s.session, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
  }, 90_000);

  it('an enrolled endpoint starts its count with the hub link, no channel open: its first inventory is the baseline, and a question after it is pushed once', async () => {
    const session = uuid();
    const spine = sheetSeam(session);
    const s = await scene('sheet-push-source', spine.options, session);
    expect(s.endpoint.sheetCount).not.toBeNull();
    await until(() => spine.watches() === 1, 'the watch started with the hub link');
    const owner = await appSocket(s.ref, ADMIN);
    const from = hub.pushes.length;

    // the spine's load: its sheet service's first scan
    spine.scan({ ids: ['q1'], live: ['q1'], stamp: 'stamp-0' });
    await until(() => counted(s.services, s.session)?.told === 1, 'the baseline confirmed');
    await until(() => owner.at(-1)?.pending[session]?.pending === 1, 'the baseline’s number at the hub');
    expect(owner.at(-1)!.pending[session]).toEqual({ project: s.project, kind: 'settled', pending: 1 });

    spine.set({ ids: ['q1', 'q2'], live: ['q1', 'q2'], stamp: 'stamp-1' });
    s.endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 2 } } });
    await until(async () => (await pushedFor(session, from)).length > 0, 'the push');
    await until(() => counted(s.services, s.session)?.ids.includes('q2') === true, 'q2 counted');
    await sleep(QUIET_MS);
    expect(await pushedFor(session, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
    expect(counted(s.services, s.session)).toMatchObject({ listing: session, told: 2, ids: ['q1', 'q2'], stamp: 'stamp-1' });
  }, 60_000);

  it('ends its count with the enrollment, and counts again from a baseline of its own once enrolled again', async () => {
    const session = uuid();
    const spine = sheetSeam(session);
    const s = await scene('sheet-push-unenroll', spine.options, session);
    await until(() => spine.watches() === 1, 'the watch started with the hub link');
    spine.scan({ ids: ['q1'], live: ['q1'], stamp: 'stamp-0' });
    await until(() => counted(s.services, s.session)?.told === 1, 'the baseline confirmed');

    expect((await s.endpoint.cli('unenroll', [])).code).toBe(0);
    expect(spine.stops()).toBe(1); // the watch outside the spine stopped: nothing more is written of the count
    expect(fs.existsSync(join(s.services.machine.stateDir, 'sheet-counted.json'))).toBe(false);
    expect(s.endpoint.notifier.sheetStamps()).toBeNull(); // nothing held of the old enrollment's counts

    const from = hub.pushes.length;
    await enroll(s.endpoint, s.ref, 'sheet-push-unenroll', true);
    await until(() => spine.watches() === 2, 'the watch started again with the new enrollment’s hub link');
    await relayAndList(s.endpoint, s.project, session);
    spine.scan({ ids: ['q1'], live: ['q1'], stamp: 'stamp-0' }); // the spine's next scan: q1 waits still
    await until(() => counted(s.services, s.session)?.told === 1, 'the new baseline confirmed');
    expect(counted(s.services, s.session)).toMatchObject({ listing: session, ids: ['q1'] });
    spine.set({ ids: ['q1', 'q2'], live: ['q1', 'q2'], stamp: 'stamp-1' });
    s.endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session, summary: { open: 2 } } });
    await until(async () => (await pushedFor(session, from)).length > 0, 'the push');
    await sleep(QUIET_MS);
    expect(await pushedFor(session, from)).toEqual([{ to: 'A', kind: 'waiting' }]); // q2 alone: the new baseline waived q1
  }, 90_000);
});

/**
 * The spine's sheet service as the endpoint's seam sees it (`scan`: a load's first scan of `session`'s record; `set`: a
 * later read of it), the watch counted, sminos's lane A record of the terminal session (so the resolver places its sheet
 * under its own id), and no binding: the endpoint's options for them.
 */
function sheetSeam(session: string) {
  let records: Map<string, SheetWaiting> | null = null; // none while the spine is cold
  const inventories = new Set<() => void>();
  let watches = 0;
  let stops = 0;
  const sheets: SheetWaitingSource = {
    all: () => (records === null ? null : { complete: true, records: new Map(records) }),
    of: (id) => (records === null ? null : records.get(id)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: () => ((watches += 1), () => void (stops += 1)),
    load: () => {},
  };
  const sessionRecords: RecordSource = { record: (target) => (target.lane === 'A' && target.session === session ? { session, lane: 'A', owners: ['@machine'] } : null), onChange: () => () => {} };
  return {
    options: { sheets, sheetBindings: { ready: () => true, of: () => null }, authorization: { records: sessionRecords } } satisfies EndpointOptions,
    watches: () => watches,
    stops: () => stops,
    scan(waiting: SheetWaiting) {
      records = new Map([[session, waiting]]);
      for (const listener of [...inventories]) listener();
    },
    set: (waiting: SheetWaiting) => void records?.set(session, waiting),
  };
}

/**
 * The question sheet's C8 (M4, H14): the spine's sheet service as the seam sees it for one record stored under `X`, which
 * `Y` comes to keep (`keptBy`: the inventory's `resolve` naming Y at generation 1, as the sheet service holds it once
 * the file says so); sminos's lane A records of both terminal sessions, owned by the machine's owner.
 */
function movedSeam(X: string, Y: string) {
  let records: Map<string, SheetWaiting> | null = null;
  const inventories = new Set<() => void>();
  let kept: { keeper: string; keeperGen: number } | null = null;
  const sheets: SheetWaitingSource = {
    all: () => (records === null ? null : { complete: true, records: new Map(records) }),
    of: (id) => (records === null ? null : records.get(id)),
    onInventory: (listener) => (inventories.add(listener), () => void inventories.delete(listener)),
    watch: () => () => {},
    load: () => {},
  };
  const sheetBindings: SheetBindingSource = {
    ready: () => true,
    of: () => null,
    record: (session) => (kept !== null && (session === X || session === kept.keeper) ? { storage: X, ...kept } : null),
  };
  // Y's lane A record, held back until `placeY` where a suite asks (an adoption heard before sminos restated Y)
  let yPlaced = true;
  const recordListeners = new Set<(target: SessionTarget) => void>();
  const sessionRecords: RecordSource = {
    record: (target) => (target.lane === 'A' && (target.session === X || (target.session === Y && yPlaced)) ? { session: target.session, lane: 'A', owners: ['@machine'] } : null),
    onChange: (listener) => (recordListeners.add(listener), () => void recordListeners.delete(listener)),
  };
  return {
    options: { sheets, sheetBindings, authorization: { records: sessionRecords } } satisfies EndpointOptions,
    scan(waiting: SheetWaiting) {
      records = new Map([[X, waiting]]);
      for (const listener of [...inventories]) listener();
    },
    set: (waiting: SheetWaiting) => void records?.set(X, waiting),
    keptBy: (keeper: string) => void (kept = { keeper, keeperGen: 1 }),
    unplaceY: () => void (yPlaced = false),
    placeY: () => {
      yPlaced = true;
      for (const listener of [...recordListeners]) listener({ lane: 'A', session: Y });
    },
  };
}

describe('a moved conversation’s count at the hub (the question sheet’s C8, M4: H14)', () => {
  it('moves the number from the storage session’s listing to the keeper’s, the same number, and pushes no question a second time', async () => {
    const [X, Y] = [uuid(), uuid()];
    const spine = movedSeam(X, Y);
    const s = await scene('sheet-push-moved', spine.options, X);
    // Y, the session the conversation continued in, listed in the same project as sminos lists it
    await s.endpoint.listings.report({ session: Y, project: s.project, lane: 'A', state: 'waiting', title: 'Asks on its sheet', owners: ['@machine'] });
    await until(() => s.endpoint.listings.listed(Y) !== null, 'Y’s listing current for notify');
    const owner = await appSocket(s.ref, ADMIN);
    const from = hub.pushes.length;

    // X's record: q1 at the baseline, then q2 asked, pushed once and confirmed, under X's listing
    spine.scan({ ids: ['q1'], live: ['q1'], stamp: 'stamp-0' });
    await until(() => counted(s.services, X)?.told === 1, 'the baseline confirmed');
    spine.set({ ids: ['q1', 'q2'], live: ['q1', 'q2'], stamp: 'stamp-1' });
    s.endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session: X, summary: { open: 2 } } });
    await until(() => counted(s.services, X)?.ids.includes('q2') === true, 'q2 counted at the hub’s confirmation');
    await until(() => owner.at(-1)?.pending[X]?.pending === 2, 'the number under X');
    await sleep(QUIET_MS);
    expect(await pushedFor(X, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
    const before = owner.length;

    // Y keeps the record: the same two questions wait, read again under a new stamp, the summary naming the keeper
    spine.keptBy(Y);
    spine.set({ ids: ['q1', 'q2'], live: ['q1', 'q2'], stamp: 'stamp-2' });
    s.endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session: X, summary: { open: 2, keeper: Y } } });
    await until(() => counted(s.services, X)?.listing === Y, 'the count told under Y’s listing, confirmed');
    await until(() => owner.at(-1)?.pending[Y] !== undefined && owner.at(-1)?.pending[X] === undefined, 'the number moved to Y at the hub');
    await sleep(QUIET_MS);
    // the tally's stored entry: still the storage session's, its ids and sum as before, told under Y
    expect(counted(s.services, X)).toMatchObject({ listing: Y, told: 2, sum: 2, ids: ['q1', 'q2'], stamp: 'stamp-2' });
    expect(counted(s.services, Y)).toBeNull();
    // at the hub: the same number, under Y, settled; no frame after the move counts the record twice or as waiting
    expect(owner.at(-1)!.pending[Y]).toEqual({ project: s.project, kind: 'settled', pending: 2 });
    for (const frame of owner.slice(before)) {
      const total = Object.entries(frame.pending).filter(([session]) => session === X || session === Y).reduce((sum, [, entry]) => sum + entry.pending, 0);
      expect(total, JSON.stringify(frame.pending)).toBeLessThanOrEqual(2);
      expect(frame.pending[Y]?.kind ?? 'settled').toBe('settled');
    }
    // no push for the move, under either session
    expect(await pushedFor(X, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
    expect(await pushedFor(Y, from)).toEqual([]);
  }, 90_000);

  // the fix round's re-review, 5: an adoption heard before sminos restated Y holds X's number as it was told, and a
  // question Y asks meanwhile pushes once, under Y, when Y places; never to X's owners
  it('holds the number under the storage session’s listing while the keeper places nowhere, and pushes a question asked meanwhile once, under the keeper', async () => {
    const [X, Y] = [uuid(), uuid()];
    const spine = movedSeam(X, Y);
    spine.unplaceY();
    const s = await scene('sheet-push-moved-unplaced', spine.options, X);
    await s.endpoint.listings.report({ session: Y, project: s.project, lane: 'A', state: 'waiting', title: 'Asks on its sheet', owners: ['@machine'] });
    await until(() => s.endpoint.listings.listed(Y) !== null, 'Y’s listing current for notify');
    const owner = await appSocket(s.ref, ADMIN);
    const from = hub.pushes.length;
    spine.scan({ ids: ['q1'], live: ['q1'], stamp: 'stamp-0' });
    await until(() => counted(s.services, X)?.told === 1, 'the baseline confirmed');
    await until(() => owner.at(-1)?.pending[X]?.pending === 1, 'the number under X');

    // Y keeps the record and asks q2 before sminos holds a record of Y
    spine.keptBy(Y);
    spine.set({ ids: ['q1', 'q2'], live: ['q1', 'q2'], stamp: 'stamp-1' });
    s.endpoint.sheetCount!.event('machine', { name: 'sheet.changed', payload: { session: X, summary: { open: 2, keeper: Y } } });
    await sleep(QUIET_MS);
    expect(owner.at(-1)!.pending[X]).toEqual({ project: s.project, kind: 'settled', pending: 1 }); // X's number as it was told
    expect(owner.at(-1)!.pending[Y]).toBeUndefined();
    expect(counted(s.services, X)).toMatchObject({ listing: X, told: 1, ids: ['q1'] });
    expect(await pushedFor(X, from)).toEqual([]); // nothing to X's owners for Y's question

    // Y placed: the number moves, and q2 pushes once, under Y
    spine.placeY();
    await until(() => counted(s.services, X)?.listing === Y && counted(s.services, X)?.told === 2, 'the count told under Y’s listing, confirmed');
    await until(() => owner.at(-1)?.pending[Y]?.pending === 2 && owner.at(-1)?.pending[X] === undefined, 'the number moved to Y at the hub');
    await sleep(QUIET_MS);
    expect(await pushedFor(X, from)).toEqual([]);
    expect(await pushedFor(Y, from)).toEqual([{ to: 'A', kind: 'waiting' }]);
    expect(counted(s.services, X)).toMatchObject({ listing: Y, told: 2, sum: 2, ids: ['q1', 'q2'] });
  }, 90_000);
});
