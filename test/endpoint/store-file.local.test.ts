// The hosted store's two halves together, with a file and a door (docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md,
// M1; its Acceptance, clause 1). H1's hub and H2's engine were each proved against a double of the other, and Fleet View's
// run of the two (fleet-store.local.test.ts) carries no file. Here an endpoint, run in this process since the kind made for
// H2's tests (store-kind.ts) cannot be handed to a built daemon, is enrolled and listed on desk-hub's Worker in Miniflare
// with the store on (miniflare-hub.ts), and the store's scripted member (apps/desk-hub/test/support/store-member.ts) reads
// and presses through the member routes. The press check is the endpoint's own, over the org the member's devices are
// listed in, so a press signed by the member's Mac and one signed by their browser's certified key each cross both halves
// with a file.
//
// The endpoint's `fetch` is the suite's wire: it records each store call the machine makes and, where a case says so,
// holds a file's upload, loses the answers' confirmation, or changes a byte of a file the machine fetches. "Stopped" is the endpoint stopped, and "started again" a new
// endpoint, and a new kind, over the same profile and the same kind's directory, as a daemon's restart is.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  base64urlEncode,
  encodeStoreRequest,
  keyId,
  STORE_PATHS,
  storeBytesPath,
  storeFilePath,
  storeIndexPath,
  storeRecordsPath,
  type Hex64,
  type PressFate,
  type PressLine,
  type StoreAnswersCall,
  type StoreIndex,
  type StorePressesAnswer,
  type StoreRead,
  type StoreRecord,
} from 'org-protocol';
import { encodeEnrollmentCodeV2, type EnrollmentIssued, type EnrollmentKey } from 'desk-hub/protocol';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember, type Way } from '../../apps/desk-hub/test/support/store-member';
import { createEndpoint, type Endpoint } from '../../src/endpoint';
import type { StoreTiming } from '../../src/endpoint/store/timing';
import { fakeServices, type FakeServices } from './fake-services';
import { ADMIN, startMiniflareHub, type LocalHub } from './miniflare-hub';
import { FakeSminos } from './rl10/fake-sminos';
import { TestKind } from './store-kind';

let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns the machine: their Mac is the org's root device, their browser paired to the site. */
let owner: StoreMember;
const cleanups: Array<() => void | Promise<void>> = [];

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const sha = (bytes: Uint8Array): Hex64 => createHash('sha256').update(bytes).digest('hex');
const bytesOf = (seed: number, length: number) => Uint8Array.from({ length }, (_, i) => (i * 31 + seed) % 251);

/** Polls `check` every 25 ms until it answers truthy, or fails after `ms` naming `what`. */
async function until<T>(check: () => T | Promise<T>, what: string, ms = 20_000): Promise<NonNullable<T>> {
  const deadline = Date.now() + ms;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (Date.now() > deadline) throw new Error(`no ${what} within ${ms} ms`);
    await sleep(25);
  }
}

/** The engine's clocks, each wait short enough for a suite; the slow pass left at its minute. */
const TIMING: Partial<StoreTiming> = {
  retry: { firstMs: 100, capMs: 1_000 },
  orgRetry: { firstMs: 50, capMs: 500 },
  pressRetry: { firstMs: 100, capMs: 1_000 },
  answerRetry: { firstMs: 100, capMs: 1_000 },
};

/** The machine's side of the wire: every store call it made, as `METHOD /path`, and the case's seams on them. */
class Wire {
  readonly calls: string[] = [];
  /** A file's upload waits on this before it leaves, where set. */
  hold: Promise<void> | null = null;
  /** The answers' call fails as a network would, where set: the hub never hears the answer. */
  loseAnswers = false;
  /** A press's file fetched from the hub arrives with its first byte changed, where set. */
  corrupt = false;
  /** The press keys of each answers call, as it went out and was answered (`sent`) or was lost (`lost`). */
  readonly sent: string[] = [];
  readonly lost: string[] = [];
  /** The press keys the hub handed the machine, each presses call's in order. */
  readonly handed: string[] = [];

  readonly fetch: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    if (url.pathname.startsWith('/machine/store/')) this.calls.push(`${method} ${url.pathname}`);
    if (method === 'PUT' && url.pathname.startsWith(STORE_PATHS.bytes) && this.hold !== null) await this.hold;
    if (method === 'POST' && url.pathname === STORE_PATHS.answers) {
      const keys = (JSON.parse(String(init?.body)) as StoreAnswersCall).answers.map((answer) => answer.key);
      (this.loseAnswers ? this.lost : this.sent).push(...keys);
      if (this.loseAnswers) throw new TypeError('fetch failed');
    }
    const response = await fetch(input, init);
    if (method === 'POST' && url.pathname === STORE_PATHS.presses && response.status === 200) {
      this.handed.push(...((await response.clone().json()) as StorePressesAnswer).presses.map((handed) => handed.press.key));
    }
    if (method !== 'GET' || !url.pathname.startsWith(STORE_PATHS.bytes) || !this.corrupt || response.status !== 200) return response;
    const body = await response.arrayBuffer();
    new Uint8Array(body)[0] ^= 0xff;
    return new Response(body, { status: response.status, headers: response.headers });
  };

  count(call: string): number {
    return this.calls.filter((made) => made === call).length;
  }
}

/** The machine: its profile, its endpoint, its kind over `kindDir`, and its wire; the last two new at each start. */
type Machine = { services: FakeServices; ref: string; kindDir: string; endpoint: Endpoint; kind: TestKind; wire: Wire };

/** An endpoint over `services`, given a new kind over `kindDir` (its watch the real one) and a new wire. */
async function startOver(services: FakeServices, kindDir: string): Promise<{ endpoint: Endpoint; kind: TestKind; wire: Wire }> {
  const kind = new TestKind(kindDir, { watch: 'real', debounceMs: 50 });
  const wire = new Wire();
  const endpoint = createEndpoint({ build: 'h3-m1-suite', sleep: (ms) => sleep(Math.min(ms, 50)), fetch: wire.fetch, store: { kinds: [kind], timing: TIMING } });
  await endpoint.start(services);
  cleanups.push(() => endpoint.stop());
  await linkSminos(services.machine.stateDir);
  return { endpoint, kind, wire };
}

/** sminos's link, whole: with none the endpoint asks the hub for no press (H8). */
async function linkSminos(stateDir: string): Promise<void> {
  const info = await until(async () => (fs.existsSync(join(stateDir, 'rl10.json')) ? (JSON.parse(fs.readFileSync(join(stateDir, 'rl10.json'), 'utf8')) as { socket: string; token: string }) : null), 'rl10.json');
  const sminos = await FakeSminos.open(info.socket);
  cleanups.push(() => sminos.close());
  sminos.send({ t: 'hello', protocol: { major: 1, minor: 0 }, capabilities: [], token: info.token, sminos: { version: 'store-file' }, policy: { read_only: false, ceiling: 'settings' } });
  await sminos.next((f) => f.t === 'welcome', 'the welcome');
  sminos.send({ t: 'restated' });
}

/** `endpoint` enrolled through its command line as `name`, listed by the admin with the admin as its one owner, linked. */
async function enroll(endpoint: Endpoint, ref: string, name: string): Promise<void> {
  const issued = (await (await hub.fetchAs(ADMIN, '/api/enrollments', { body: {} })).json()) as EnrollmentIssued;
  const code = encodeEnrollmentCodeV2({ hub: hub.url, token: issued.token, roots: [await keyId(org.device.stepUp!.pub)], recoveryPub: org.recovery.pub, k: base64urlEncode(crypto.getRandomValues(new Uint8Array(32))) });
  const enrolling = endpoint.cli('enroll', ['--name', name, '--wait', '30', '--json'], code);
  const key = await until(async () => {
    const response = await hub.fetchAs(ADMIN, `/api/enrollments/${issued.enrollment.id}/key`);
    return response.status === 200 ? ((await response.json()) as EnrollmentKey) : (await response.body?.cancel(), null);
  }, 'the posted key');
  await org.accept((s) => {
    s.machines.push({ name, ref, pub: key.pub, owners: [org.admin] });
    s.machineNames.push({ name, ref });
  });
  expect((await enrolling).code).toBe(0);
  await until(() => endpoint.hub.connected, 'the hub link’s welcome');
}

/** The machine stopped (`between` done while it is), and started again over the same profile and kind's directory; linked again. */
async function restart(m: Machine, between: () => void = () => {}): Promise<void> {
  await m.endpoint.stop();
  between();
  const services = fakeServices({ ref: m.services.machine.ref, profileDir: m.services.machine.profileDir });
  Object.assign(m, { services }, await startOver(services, m.kindDir));
  await until(() => m.endpoint.hub.connected, 'the hub link’s welcome after the restart');
}

// --- what the member reads, through the member routes -------------------------------------------------------------------

async function indexOf(ref: string, way: Way = 'app'): Promise<StoreIndex> {
  const answer = await owner.fetch(way, storeIndexPath(ref));
  if (answer.status !== 200) throw new Error(`the index: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body as StoreIndex;
}

/** The ids the index names for the test kind; none where it names no such kind. */
const named = (index: StoreIndex): string[] => ((entry) => (entry?.form === 'whole' ? entry.records.map((r) => r.id) : []))(index.kinds.find((k) => k.kind === 'test'));

async function recordsOf(ref: string, ids: string[], way: Way = 'app'): Promise<{ records: StoreRead[]; rest: string[] }> {
  const answer = await owner.fetch(way, storeRecordsPath(ref), { body: { v: 1, kind: 'test', ids } });
  if (answer.status !== 200) throw new Error(`the records: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body as { records: StoreRead[]; rest: string[] };
}

/** A file's bytes as the app reads them (the member's answer parses JSON or text, which a file is not). */
async function fileOf(ref: string, hash: Hex64, record: string): Promise<{ status: number; type: string | null; bytes: Uint8Array }> {
  const path = storeFilePath(ref, hash, { kind: 'test', record });
  const proof = await owner.proof({ method: 'GET', path, body: null });
  const response = await hub.fetchAs(owner.email, path, { headers: { 'X-Store-Request': encodeStoreRequest(proof) } });
  return { status: response.status, type: response.headers.get('content-type'), bytes: new Uint8Array(await response.arrayBuffer()) };
}

async function fateOf(ref: string, key: string, way: Way = 'app'): Promise<PressFate> {
  const answer = await owner.fate(way, ref, key);
  if (answer.status !== 200) throw new Error(`the fate: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body.fate as PressFate;
}

const answeredFate = (ref: string, key: string, way: Way = 'app') =>
  until(async () => ((fate) => ('receipt' in fate || 'refusal' in fate || 'end' in fate ? fate : null))(await fateOf(ref, key, way)), `press ${key} answered`);

/** A fate the door's receipt answered, with no verdict to follow (the test kind's door gives its verdict at once). */
const receiptFate = (key: string, receipt: Record<string, unknown>) => ({ key, state: 'answered', at: expect.any(String) as string, receipt, verdicts: {} });

/** The test kind's record `r1` as the member reads it, once the hub serves it at `revision`. */
const r1At = (ref: string, revision: number) =>
  until(async () => ((read) => (read !== undefined && read.body.revision === revision ? read : null))((await recordsOf(ref, ['r1'])).records[0]), `r1 at revision ${revision}`);

/** A `done` line at `revision` under a fresh key: the test kind's door applies it once where the record is at that revision. */
const done = (revision: number): PressLine => ({ key: crypto.randomUUID(), act: 'done', revision });

/** The kind's record `r1` as the machine holds it now (the test kind is whole: its read is a list of records). */
function heldR1(m: Machine): StoreRecord {
  const read = m.kind.peek();
  if (read.form !== 'whole') throw new Error('the test kind reads whole');
  return read.records.find((record) => record.envelope.id === 'r1')!;
}

/** What the kind had done from now, and held staged under `hash`, each time its door was reached: its calls but `admit`. */
function atDoor(kind: TestKind, hash: Hex64): Array<{ calls: string[]; staged: Buffer | null }> {
  const seen: Array<{ calls: string[]; staged: Buffer | null }> = [];
  const path = join(kind.dir, 'staged', hash);
  const from = kind.calls.length;
  kind.onDoor = async () => void seen.push({ calls: kind.calls.slice(from).filter((call) => call !== 'admit'), staged: fs.existsSync(path) ? fs.readFileSync(path) : null });
  return seen;
}

/** Every file left under the endpoint's scratch directory for presses (none where it was never made). */
function scratchFiles(m: Machine): string[] {
  const dir = join(m.services.machine.stateDir, 'store-presses');
  return fs.existsSync(dir) ? (fs.readdirSync(dir, { recursive: true }) as string[]) : [];
}

// --- the scene ----------------------------------------------------------------------------------------------------------

let m: Machine;
/** The record's file, and the upload's release while the first case holds it. */
const shot = bytesOf(7, 300_000);
let releaseUpload: () => void = () => {};

beforeAll(async () => {
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  await owner.signIn();
  const services = fakeServices();
  const kindDir = fs.mkdtempSync(join(tmpdir(), 'maws-store-file-kind-'));
  cleanups.push(() => fs.rmSync(kindDir, { recursive: true, force: true }), () => services.cleanup());
  // The kind's one record, open at revision 1, naming one file; its upload held until the first case lets it go.
  const kind = new TestKind(kindDir);
  kind.file('shot.png', Buffer.from(shot));
  kind.write('r1', { title: 'A record with a picture', state: 'open', revision: 1, files: ['shot.png'] });
  const started = await startOver(services, kindDir);
  started.wire.hold = new Promise<void>((resolve) => (releaseUpload = resolve));
  m = { services, ref: services.machine.ref, kindDir, ...started };
  await enroll(m.endpoint, m.ref, 'store-file');
}, 180_000);

afterAll(async () => {
  releaseUpload();
  for (const cleanup of cleanups.reverse()) await cleanup();
  await stopHub?.();
});

describe('the hosted store’s two halves, with a file and a door', () => {
  it('serves the kind’s record whole, its file’s bytes with it, and not before the file arrived', async () => {
    const put = `PUT ${storeBytesPath(sha(shot))}`;
    await until(() => m.wire.count(put) > 0, 'the record’s file being uploaded');
    // The list and the record were taken, the file is still on its way: the member is served neither.
    expect(m.wire.count(`POST ${STORE_PATHS.list}`)).toBeGreaterThan(0);
    expect(m.wire.count(`POST ${STORE_PATHS.records}`)).toBeGreaterThan(0);
    for (const way of ['app', 'browser'] as const) {
      expect(named(await indexOf(m.ref, way)), way).toEqual([]);
      expect(await recordsOf(m.ref, ['r1'], way), way).toEqual({ v: 1, records: [], rest: [] });
    }
    expect((await fileOf(m.ref, sha(shot), 'r1')).status).toBe(404);

    releaseUpload();
    m.wire.hold = null;
    await until(async () => named(await indexOf(m.ref)).includes('r1'), 'r1 in the index');
    const held = heldR1(m);
    for (const way of ['app', 'browser'] as const) {
      const { records } = await recordsOf(m.ref, ['r1'], way);
      expect(records.map((read) => ({ envelope: read.envelope, body: read.body })), way).toEqual([held]);
    }
    expect(held.envelope.bytes).toEqual([{ sha256: sha(shot), size: shot.length, type: 'image/png' }]);
    const file = await fileOf(m.ref, sha(shot), 'r1');
    expect({ status: file.status, type: file.type }).toEqual({ status: 200, type: 'image/png' });
    expect(Buffer.from(file.bytes).equals(Buffer.from(shot))).toBe(true);
    expect(m.wire.count(put)).toBe(1);
  }, 120_000);

  it('applies a press that brings a file once: the file fetched and checked, staged, gone from the scratch directory; the receipt and the next revision read', async () => {
    const picture = bytesOf(11, 120_000);
    expect((await owner.upload('app', m.ref, picture)).status).toBe(200);
    const line = done(1);
    const press = await owner.press('mac', m.ref, { kind: 'test', record: 'r1', bound: null, bytes: [sha(picture)], lines: [line] });
    const doors = atDoor(m.kind, sha(picture));
    expect((await owner.send('app', press)).status).toBe(201);

    const fate = await answeredFate(m.ref, press.key);
    expect(fate).toEqual(receiptFate(press.key, { verdict: 'applied', revision: 2 }));
    // The door was reached once, after the file was staged whole as the member uploaded it, and applied the line once.
    expect(doors).toEqual([{ calls: ['known', 'stage', 'door'], staged: Buffer.from(picture) }]);
    expect(Object.keys(m.kind.applied)).toEqual([line.key]);
    // The machine fetched the file once, and keeps nothing of it.
    expect(m.wire.count(`GET ${storeBytesPath(sha(picture))}`)).toBe(1);
    expect(scratchFiles(m)).toEqual([]);

    const read = await r1At(m.ref, 2);
    expect({ envelope: read.envelope, body: read.body }).toEqual(heldR1(m));
  }, 120_000);

  it('answers a press its browser’s certified key signed, stopped between the door and the hub’s confirmation, as it first did once started again, fetching nothing', async () => {
    const picture = bytesOf(23, 80_000);
    expect((await owner.upload('browser', m.ref, picture)).status).toBe(200);
    const line = done(2);
    const press = await owner.press('browser', m.ref, { kind: 'test', record: 'r1', bound: null, bytes: [sha(picture)], lines: [line] });
    const doors = atDoor(m.kind, sha(picture));
    m.wire.loseAnswers = true;
    expect((await owner.send('browser', press)).status).toBe(201);
    // The door applied the line, and the press's answer, written before it is sent, was sent and lost: the hub holds the
    // press handed. Its file was fetched once and staged whole before the door was reached.
    await until(() => m.kind.applied[line.key] !== undefined && m.wire.lost.includes(press.key), 'the door applied and the answer lost');
    const first = m.kind.applied[line.key];
    expect(first).toEqual({ verdict: 'applied', revision: 3 });
    expect(m.wire.count(`GET ${storeBytesPath(sha(picture))}`)).toBe(1);
    expect(doors).toEqual([{ calls: ['known', 'stage', 'door'], staged: Buffer.from(picture) }]);
    expect(m.wire.sent).not.toContain(press.key);
    expect((await fateOf(m.ref, press.key, 'browser')).state).toBe('handed');

    await restart(m);
    const fate = await answeredFate(m.ref, press.key, 'browser');
    expect(fate).toEqual(receiptFate(press.key, first));
    // The hub handed the same press again, and the restarted machine's answer to it went out.
    expect(m.wire.handed).toContain(press.key);
    expect(m.wire.sent).toContain(press.key);
    // Answered from the machine's record of answers: no door, no staging, no file fetched; the record as the door left it.
    expect([m.kind.count('known'), m.kind.count('stage'), m.kind.count('door')]).toEqual([0, 0, 0]);
    expect(m.wire.calls.filter((call) => call.startsWith(`GET ${STORE_PATHS.bytes}`))).toEqual([]);
    expect(Object.keys(m.kind.applied)).toHaveLength(2);
    expect(m.kind.held('r1')?.revision).toBe(3);
    expect(scratchFiles(m)).toEqual([]);
    await r1At(m.ref, 3);
  }, 120_000);

  it('answers it so too where the machine lost its record of answers: the door’s own memory, read by `known`, with nothing fetched or staged', async () => {
    const picture = bytesOf(37, 40_000);
    expect((await owner.upload('app', m.ref, picture)).status).toBe(200);
    const line = done(3);
    const press = await owner.press('mac', m.ref, { kind: 'test', record: 'r1', bound: null, bytes: [sha(picture)], lines: [line] });
    m.wire.loseAnswers = true;
    expect((await owner.send('app', press)).status).toBe(201);
    await until(() => m.kind.applied[line.key] !== undefined && m.wire.lost.includes(press.key), 'the door applied and the answer lost');
    const first = m.kind.applied[line.key];
    expect(first).toEqual({ verdict: 'applied', revision: 4 });

    await restart(m, () => fs.rmSync(join(m.services.machine.stateDir, 'store-answered.json')));
    const fate = await answeredFate(m.ref, press.key);
    expect(fate).toEqual(receiptFate(press.key, first));
    expect(m.wire.handed).toContain(press.key);
    expect(m.wire.sent).toContain(press.key);
    expect(m.kind.count('known')).toBeGreaterThan(0);
    expect([m.kind.count('stage'), m.kind.count('door')]).toEqual([0, 0]);
    expect(m.wire.calls.filter((call) => call.startsWith(`GET ${STORE_PATHS.bytes}`))).toEqual([]);
    expect(Object.keys(m.kind.applied)).toHaveLength(3);
    expect(m.kind.held('r1')?.revision).toBe(4);
    await r1At(m.ref, 4);
  }, 120_000);

  it('refuses a press whose file arrived with other bytes than its name’s, `file-missing`, the door handed nothing and nothing kept', async () => {
    const picture = bytesOf(41, 20_000);
    expect((await owner.upload('app', m.ref, picture)).status).toBe(200);
    const press = await owner.press('mac', m.ref, { kind: 'test', record: 'r1', bound: null, bytes: [sha(picture)], lines: [done(4)] });
    m.wire.corrupt = true;
    expect((await owner.send('app', press)).status).toBe(201);
    const fate = await answeredFate(m.ref, press.key);
    expect(fate).toMatchObject({ key: press.key, state: 'answered', refusal: 'file-missing' });
    expect(m.wire.count(`GET ${storeBytesPath(sha(picture))}`)).toBe(1);
    expect([m.kind.count('stage'), m.kind.count('door')]).toEqual([0, 0]);
    expect(fs.existsSync(join(m.kindDir, 'staged', sha(picture)))).toBe(false);
    expect(scratchFiles(m)).toEqual([]);
    expect(m.kind.held('r1')?.revision).toBe(4);
  }, 120_000);
});
