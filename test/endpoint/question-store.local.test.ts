// The hosted store's H4 acceptance on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// M5; its Acceptance, clauses 3 to 16): built `mawsd` daemons with `MAWS_QUESTION_STORE=1`, enrolled and listed on
// desk-hub's Worker in Miniflare with the hosted store on (miniflare-hub.ts), each with a sminos home seeded from the
// pinned set and the scripted sminos behind it (question-machine.ts, over FV2's machine: its sheet verbs the stand-in
// door, its side of RL10 the members the suite holds), and the store's scripted member in front
// (apps/desk-hub/test/support/store-member.ts), which reads through the store's member routes and presses as the hosted
// page does. "The bytes uploaded" are every body a daemon sent under `/machine/store/`, captured at its proxy. "Off" is the
// daemon stopped; "killed" is its process ended between the door's append and its print, at the door's barrier. "The
// step" is the suite's. A push is read as its subscription decrypts it, by road: the store's subscription of the owner's
// browser, and the older road's of the owner's phone. A search for what must be absent is shown to find it in a control.
// Skipped without a build, as the endpoint's process scene is; class 1a builds first.
//
// H5's M6 (its acceptance 14): the hub reads a status's `waits`, so each push to the owner carries `waiting`, the sum of
// what the `question` lists of the owner's machines say; each case's machines leave the org at its end, as an admin
// retires a machine, so the count a later case reads is its own machines' alone. One case keeps a hub whose welcome
// lists no `store-waits`, and its push is the payload of before, byte for byte.
//
// A clause, or a part of one, that needs a seam only H2's double has is seen there alone, as the Acceptance says (the
// cause before a list's answer and after a link's end, a file the hub no longer holds); so is a press whose standing
// rests on a spawner's bridge, which needs a session MAWS runs (test/endpoint/question-press.test.ts).
import { createHash, createHmac } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyId, storeFilePath, storeIndexPath, storeRecordsPath, type Hex64, type PressFate, type StoreIndex, type StoreIndexKind, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetQuestion } from '@shared/sheet/model';
import { pressUploadName, type QuestionBody } from '@shared/sheet/store';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { readLock } from '../../src/engine-host/supervisor-files';
import { closedAnswered, delivered, fixtureSession, revised, SHEET_FIXTURES, type StoredState } from '../support/sheet-records';
import { MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { ADMIN, startMiniflareHub } from './miniflare-hub';
import { acceptedLine, askedAll, QuestionMachine, storedQuestion, type QuestionMachineOptions } from './question-machine';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

const KIND = 'question';
const AT = '2026-12-05T11:00:00.000Z';
/** A project's id, which the hub's log plane takes where the older road needs the session listed. */
const PROJECT_ID = '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a pasted picture')]);

let scratch: string;
let preload: string;
let hub: LocalHub;
let stopHub: () => Promise<void>;
let org: TestOrg;
/** The org's admin, who owns each machine, with a browser signed in to the site. */
let owner: StoreMember;
/** A member who owns no machine. */
let other: StoreMember;
/** The owner's browser's store subscription (questions), and the older road's subscription of the owner's phone. */
let ownerStore: UserAgent;
let ownerPhone: UserAgent;
const machines: QuestionMachine[] = [];
let made = 0;

beforeAll(async () => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-question-store-'));
  preload = join(scratch, 'fake-tailnet.cjs');
  writeFakeTailnet(preload);
  if (!existsSync(MAWSD)) return;
  ({ hub, stop: stopHub } = await startMiniflareHub({ store: { sites: ['site.test'] } }));
  org = await TestOrg.root(hub);
  owner = await StoreMember.owner(org);
  other = await StoreMember.join(org, 'other@example.test');
  for (const member of [owner, other]) expect((await member.signIn()).status).toBe(200);
  ownerStore = await userAgent('https://push.test/question-owner-store');
  ownerPhone = await userAgent('https://push.test/question-owner-phone');
  const kept = await owner.browserFetch('/api/store/push', { method: 'PUT', body: { v: 1, endpoint: ownerStore.endpoint, keys: ownerStore.keys, kinds: [KIND] } });
  expect(kept.status).toBe(200);
  expect((await hub.fetchAs(owner.email, '/api/push/subscriptions', { method: 'PUT', body: { endpoint: ownerPhone.endpoint, keys: ownerPhone.keys } })).status).toBe(200);
});

afterEach(async () => {
  const done = machines.splice(0);
  for (const m of done) await m.fleet.dispose();
  // H5's M6: retired as an admin retires a machine, so the hub asks it no more for a push's count
  const refs = new Set(done.map((m) => m.ref).filter((ref) => ref !== ''));
  const listed = org?.head.state.machines.filter((m) => refs.has(m.ref)) ?? [];
  if (listed.length === 0) return;
  const retired = await Promise.all(listed.map(async ({ ref, pub }) => ({ keyId: await keyId(pub), pub, notAfter: new Date().toISOString(), holder: { machine: ref } })));
  await org.accept((s) => {
    s.retired.push(...retired);
    s.machines = s.machines.filter((m) => !refs.has(m.ref));
  });
});

afterAll(async () => {
  await stopHub?.();
  rmSync(scratch, { recursive: true, force: true });
});

// --- the scene ----------------------------------------------------------------------------------------------------

/** A machine whose sminos holds `members` and whose home `seed` filled, started and enrolled with the owner as its owner. */
async function machine(base: string, members: HeldMember[], seed: (q: QuestionMachine) => void, options: QuestionMachineOptions = {}): Promise<QuestionMachine> {
  const name = `${base}-${++made}`; // a name, and a profile, of its own
  const q = await QuestionMachine.create(scratch, preload, hub, name, options);
  machines.push(q);
  onTestFailed(() => void process.stdout.write(`--- ${name}'s mawsd log\n${q.log()}\n`));
  for (const m of members) q.put(m);
  seed(q);
  await q.fleet.start();
  await q.fleet.enroll(org, [owner.id]);
  return q;
}

/** A terminal session sminos reports, owned by the machine's owners unless `fields` say otherwise. */
const held = (session: string, fields: Partial<HeldMember> = {}): HeldMember => ({ session, alias: `seat-${session.slice(-4)}`, owners: ['@machine'], ...fields });
/** A session id in the pinned set's form, invented. */
const session = (n: number) => `5eed0000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** A fixture's `before` state as the pinned set holds it. */
const fixtureState = (name: string): StoredState => JSON.parse(readFileSync(join(SHEET_FIXTURES, name, 'before', 'sheet', fixtureSession(name), 'state.json'), 'utf8')) as StoredState;
/** A record with nothing in it: no question, no outcome, nothing closed. */
const calm = (state: StoredState): StoredState => ({ ...state, questions: [], closed: {}, pending: [], nextId: 1 });

type Copy = { index: StoreIndex; kind: StoreIndexKind | undefined; records: Map<string, StoreRead> };

/**
 * What `member` reads of machine `q` through the store's member routes: the index, and every `question` record it names;
 * null where a list arrived between the two reads (a record the index named that the read no longer serves), which the
 * caller's bounded poll reads again.
 */
async function readCopy(member: StoreMember, q: QuestionMachine): Promise<Copy | null> {
  const answer = await member.appFetch(storeIndexPath(q.ref));
  if (answer.status !== 200) throw new Error(`the index: ${answer.status} ${JSON.stringify(answer.body)}`);
  const index = answer.body as StoreIndex;
  const kind = index.kinds.find((k) => k.kind === KIND);
  const ids = kind?.form === 'whole' ? kind.records.map((r) => r.id) : [];
  if (ids.length === 0) return { index, kind, records: new Map() };
  const read = await member.appFetch(storeRecordsPath(q.ref), { body: { v: 1, kind: KIND, ids } });
  if (read.status !== 200) throw new Error(`the records: ${read.status} ${JSON.stringify(read.body)}`);
  const records = new Map((read.body.records as StoreRead[]).map((r) => [r.envelope.id, r]));
  return records.size === ids.length ? { index, kind, records } : null;
}

/** The copy once `check` takes it. */
const copyWhen = (q: QuestionMachine, check: (c: Copy) => boolean, what: string, member = owner) =>
  until(async () => ((c) => (c !== null && check(c) ? c : null))(await readCopy(member, q)), what);
/** The copy as it reads now (a consistent read). */
const copyOf = (member: StoreMember, q: QuestionMachine) => copyWhen(q, () => true, 'a consistent copy', member);

type Items = Extract<QuestionBody, { items: unknown }>['items'];
const bodyOf = (r: StoreRead | undefined) => r?.body as Extract<QuestionBody, { items: unknown }> | undefined;
const itemsOf = (r: StoreRead | undefined): Items => bodyOf(r)?.items ?? [];
const openOf = (r: StoreRead | undefined) => itemsOf(r).flatMap((i) => (i.part === 'open' ? [i.question] : []));

/** Waits until nothing more is uploaded for `quietMs`: the sync's passes have settled. */
async function settled(q: QuestionMachine, quietMs = 3_000): Promise<void> {
  let count = -1;
  let since = Date.now();
  await until(() => {
    if (q.proxy.bodies.length !== count) {
      count = q.proxy.bodies.length;
      since = Date.now();
    }
    return Date.now() - since >= quietMs;
  }, `${q.fleet.name}'s uploads settled`);
}

type Pushed = { to: 'store' | 'phone'; payload: Record<string, unknown> };
/** The pushes the hub sent of machine `q` from the `from`th on, by road, as each subscription decrypts them. */
async function pushesOf(q: QuestionMachine, from: number): Promise<Pushed[]> {
  const out: Pushed[] = [];
  for (const push of hub.pushes.slice(from)) {
    const ua = push.endpoint === ownerStore.endpoint ? ownerStore : push.endpoint === ownerPhone.endpoint ? ownerPhone : null;
    if (ua === null) continue;
    const payload = JSON.parse(new TextDecoder().decode(await decrypt(ua, push.body))) as Record<string, unknown>;
    if (payload.machine === q.ref) out.push({ to: ua === ownerStore ? 'store' : 'phone', payload });
  }
  return out;
}
/** Every push delivered to each of the owner's subscriptions from the `from`th on, counted before any is read. */
const deliveries = (from: number) => ({ store: hub.pushes.slice(from).filter((p) => p.endpoint === ownerStore.endpoint).length, phone: hub.pushes.slice(from).filter((p) => p.endpoint === ownerPhone.endpoint).length });
/** The pushes from `from` on, once the uploads settled and a beat more passed for a push still on its way. */
async function settledPushes(q: QuestionMachine, from: number): Promise<Pushed[]> {
  await settled(q);
  await sleep(1_000);
  return pushesOf(q, from);
}
/** A notice's push to the owner's store subscription; `waiting` the owner's count it carries (H5's M6), null for none. */
const notice = (q: QuestionMachine, record: string, id: string, line: string, waiting: number | null, keeper = record): Pushed => ({
  to: 'store',
  payload: { v: 1, store: 'notice', machine: q.ref, name: q.fleet.name, kind: KIND, record, notice: id, line, session: keeper, ...(waiting === null ? {} : { waiting }) },
});
/** The store road's pushes of machine `q` from the `from`th on, once settled, as the text each decrypts to. */
async function storeTexts(q: QuestionMachine, from: number): Promise<string[]> {
  await settled(q);
  await sleep(1_000);
  const out: string[] = [];
  for (const push of hub.pushes.slice(from)) {
    if (push.endpoint !== ownerStore.endpoint) continue;
    const text = new TextDecoder().decode(await decrypt(ownerStore, push.body));
    if ((JSON.parse(text) as { machine?: string }).machine === q.ref) out.push(text);
  }
  return out;
}
/** The `question` lists machine `q` sent, in order. */
const questionLists = (q: QuestionMachine) =>
  q.proxy.bodies
    .filter((b) => b.path === '/machine/store/list')
    .map((b) => JSON.parse(b.body) as { kind: string; status: Record<string, unknown> })
    .filter((l) => l.kind === KIND);

/** The last thing the daemon's log says of the spine is that it was released. */
const spineCold = (q: QuestionMachine) => q.log().split('\n').filter((line) => /\[spine\] (loading|released)/.test(line)).at(-1)?.includes('[spine] released') === true;

/** The hub lists `sessionId` of machine `q` (the older road names its owners from it). */
const listed = (q: QuestionMachine, sessionId: string) =>
  until(async () => ((await (await hub.fetchAs(ADMIN, '/api/listings')).json()) as { listings: Array<{ body: { machine?: string; session: string } }> }).listings.some((l) => l.body.session === sessionId), `${sessionId} listed at the hub`);

/** `sheet-counted.json`'s entry for a sheet: what the older road was told and the hub confirmed. */
function counted(q: QuestionMachine, sheet: string): { told: number; ids: string[] } | null {
  const path = join(q.fleet.profile, 'mawsd', 'endpoint', 'sheet-counted.json');
  if (!existsSync(path)) return null;
  return (JSON.parse(readFileSync(path, 'utf8')) as { sheets: Record<string, { told: number; ids: string[] }> | null }).sheets?.[sheet] ?? null;
}

/**
 * The older road's baseline is taken (sheet-tally.ts, V19): the first whole set of sheets was observed and written, so a
 * question asked from now on is fresh to it. One asked before that is counted without a push.
 */
const baselined = (q: QuestionMachine) =>
  until(() => {
    const path = join(q.fleet.profile, 'mawsd', 'endpoint', 'sheet-counted.json');
    return existsSync(path) && (JSON.parse(readFileSync(path, 'utf8')) as { sheets: unknown }).sheets !== null;
  }, 'the older road’s baseline');

// --- presses ------------------------------------------------------------------------------------------------------

/** An answer to question `n` of `sheet` as the page drew it: bound to its revision and digest now. */
async function answer(q: QuestionMachine, sheet: string, n: number, fields: Record<string, unknown> = {}): Promise<Record<string, unknown> & { key: string; id: string }> {
  const question = (await q.model(sheet)).open.find((x) => x.id === `q${n}`)!;
  return { v: 1, key: `desk-${crypto.randomUUID()}`, kind: 'answer', id: question.id, revision: question.revision, text: `answer ${n}`, bound: { id: question.id, revision: question.revision, digest: await questionDigest(question) }, ...fields };
}
async function dismissal(q: QuestionMachine, sheet: string, n: number) {
  const { key, id, bound } = await answer(q, sheet, n);
  return { v: 1, key, kind: 'dismiss', id, bound };
}

/** A press of kind `question` on `record`, signed by `member`'s browser and sent as the hosted page sends it; its key. */
async function press(member: StoreMember, q: QuestionMachine, record: string, lines: Array<Record<string, unknown>>, fields: { bound?: { keeper: string; keeperGen: number } | null; bytes?: Hex64[] } = {}): Promise<string> {
  const signed = await member.press('browser', q.ref, { kind: KIND, record, bound: fields.bound ?? null, bytes: fields.bytes ?? [], lines: lines as never });
  const sent = await member.send('browser', signed);
  if (sent.status !== 201) throw new Error(`the press: ${sent.status} ${JSON.stringify(sent.body)}`);
  return signed.key;
}

/** A picture uploaded by `member`'s browser for machine `q`: its hash. */
async function upload(member: StoreMember, q: QuestionMachine, bytes: Buffer): Promise<Hex64> {
  const sha = createHash('sha256').update(bytes).digest('hex') as Hex64;
  const sent = await member.upload('browser', q.ref, bytes);
  if (sent.status !== 200 && sent.status !== 201) throw new Error(`the upload: ${sent.status} ${JSON.stringify(sent.body)}`);
  return sha;
}

async function view(member: StoreMember, q: QuestionMachine, key: string): Promise<{ fate: PressFate; recorded: string }> {
  const answered = await member.fate('browser', q.ref, key);
  if (answered.status !== 200) throw new Error(`the fate: ${answered.status} ${JSON.stringify(answered.body)}`);
  return answered.body as { fate: PressFate; recorded: string };
}
const fate = async (member: StoreMember, q: QuestionMachine, key: string) => (await view(member, q, key)).fate;
const isAnswered = (f: PressFate) => 'receipt' in f || 'refusal' in f || 'end' in f;
/** A press's answer; a press that waited is tried again from the road's backoff (15 s, then 30 s), so the bound is wide. */
const answered = (member: StoreMember, q: QuestionMachine, key: string) => until(async () => ((f) => (isAnswered(f) ? f : null))(await fate(member, q, key)), `press ${key} answered`, 120_000);
const receipt = (f: PressFate) => ('receipt' in f ? f.receipt : f);
const verdicts = (f: PressFate) => ('verdicts' in f ? f.verdicts : {});
const refusal = (f: PressFate) => ('refusal' in f ? { refusal: f.refusal, ...(f.detail === undefined ? {} : { detail: f.detail }) } : f);
/** The press waits, unanswered, from now for `ms`. */
async function stillWaits(member: StoreMember, q: QuestionMachine, key: string, ms = 3_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    expect(isAnswered(await fate(member, q, key))).toBe(false);
    await sleep(250);
  }
}

// --- the clauses --------------------------------------------------------------------------------------------------

describe.skipIf(!existsSync(MAWSD))('the hosted store’s H4 on the hub’s local runtime', () => {
  it('3 and 8: a question on a quiet machine reaches the hub with its reference’s body and one push, and stays while the daemon is off', async () => {
    const S = fixtureSession('references'); // the record's storage session
    const K = session(0x301); // the session that keeps it, owned by more than the machine's owners
    const q = await machine('question-quiet', [held(K, { owners: [owner.id, other.id] })], (m) => m.seed('references', undefined, (state) => ({ ...calm(state), keeper: K, keeperGen: 1 })), {
      env: { MAWS_SPINE_QUIET_MS: '2000' },
    });
    const firstList = await copyWhen(q, (c) => c.kind !== undefined, 'the kind’s first list');
    const firstHeard = firstList.index.heard;
    expect(firstHeard).not.toBeNull();
    await until(() => spineCold(q), () => `the spine released:\n${q.log()}`);
    expect(readLock(join(q.fleet.profile, 'supervisor'))).toBeNull(); // no engine host runs
    const from = { pushes: hub.pushes.length, log: q.log().length };
    const syncFrom = Date.now(); // the online sync clause 8 witnesses starts after this
    // the session's step asks the fixture's first question, which has two text references and a picture
    const asked = fixtureState('references').questions[0]! as { question: string; header: string; context: string; options: unknown[]; references: Array<Record<string, unknown>> };
    q.rewrite(S, (state) => ({ ...state, questions: [asked], nextId: 2 }));
    const copy = await copyWhen(q, (c) => c.records.has(S), 'the sheet on the copy');
    expect([...copy.records.keys()]).toEqual([S]);
    const record = copy.records.get(S)!;
    const whose = record.envelope.whose as { of: string; session: string; project: string | null; owners: string[] };
    expect({ ...whose, owners: [...whose.owners].sort() }).toEqual({ of: 'session', session: K, project: 'work', owners: [owner.id, other.id].sort() });
    // the question received is the fixture's, as the view projects it: its words, its options, each reference's metadata
    // with no changed mark; its digest is the received question's own
    const model = await q.model(S);
    expect(openOf(record).map((x) => x.id)).toEqual(['q1']);
    const received = openOf(record)[0]!;
    expect(received).toMatchObject({ id: 'q1', revision: 1, question: asked.question, header: asked.header, context: asked.context, options: asked.options });
    expect(received.references).toHaveLength(asked.references.length);
    asked.references.forEach((reference, i) => {
      const meta = Object.fromEntries(Object.entries(reference).filter(([field]) => field !== 'abs' && field !== 'mtimeMs')); // the Mac's own fields stay home
      expect(received.references[i]).toMatchObject(meta);
      expect(received.references[i]!.changed).toBeNull();
    });
    expect(bodyOf(record)!.digests).toEqual({ q1: await questionDigest(received as SheetQuestion) });
    expect(bodyOf(record)!.digests.q1).toBe(await questionDigest(model.open[0]!));
    // the reference's body: what the member is served is what the record holds and what was uploaded
    const text = model.open[0]!.references.find((r) => r.kind === 'text')!;
    const onDisk = readFileSync(join(q.record(S), 'refs', text.sha256), 'utf8');
    const served = await until(async () => ((a) => (a.status === 200 ? a : null))(await owner.appFetch(storeFilePath(q.ref, text.sha256 as Hex64, { kind: KIND, record: S }))), 'the reference’s body served');
    expect(typeof served.body === 'string' ? served.body : JSON.stringify(served.body)).toBe(onDisk);
    expect(q.proxy.bodies.find((b) => b.path === `/machine/store/bytes/${text.sha256}`)?.body).toBe(onDisk);
    // one push, for the question
    expect(await settledPushes(q, from.pushes)).toEqual([notice(q, S, 'q1', 'Session check', 1, K)]);
    // H5's M6: the list says what waits on the keeper's owners, and the push carries the owner's part of it
    expect(questionLists(q).at(-1)!.status.waits).toEqual([{ owners: [owner.id, other.id].sort(), count: 1 }]);
    // the spine loaded for it as an event, and no engine host ran
    expect(q.log().slice(from.log)).toContain('[spine] loading (event)');
    expect(readLock(join(q.fleet.profile, 'supervisor'))).toBeNull();

    // 8: the hub's time of a sync witnessed while the daemon was up, and the record then; the daemon off, the member reads
    // both unchanged
    await settled(q);
    const up = await copyOf(owner, q);
    const syncTo = Date.now();
    const heard = up.index.heard;
    const digest = up.records.get(S)?.digest;
    expect(heard).not.toBeNull();
    // moved past the first list's, and within the sync witnessed: no constant, no clock ahead
    expect(Date.parse(heard!)).toBeGreaterThan(Date.parse(firstHeard!));
    expect(Date.parse(heard!)).toBeGreaterThanOrEqual(syncFrom);
    expect(Date.parse(heard!)).toBeLessThanOrEqual(syncTo);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    await q.fleet.stop();
    for (const wait of [0, 2_000]) {
      await sleep(wait);
      const off = await copyOf(owner, q);
      expect(off.index.heard).toBe(heard);
      expect([...off.records.keys()]).toEqual([S]);
      expect(off.records.get(S)!.digest).toBe(digest);
    }
  });

  it('4 and 7: one push for one ask; an answered question leaves, and a calm sheet leaves', async () => {
    const W = session(0x401); // waiting when the kind first synced
    const S = session(0x402); // asks, one by one
    const A = session(0x403); // asks two and answers the newer before the kind reads
    const start = hub.pushes.length; // before the machine exists: its first sync is in what is counted
    const q = await machine('question-asks', [held(W), held(S), held(A)], (m) => {
      m.seed('answer-applied', W);
      m.seed('answer-applied', S, calm);
      m.seed('answer-applied', A, calm);
    });
    await copyWhen(q, (c) => c.records.has(W), 'the waiting sheet on the copy');
    await settled(q);
    const storeOf = async (from: number) => (await settledPushes(q, from)).filter((p) => p.to === 'store');
    const noticeOn = (record: string) => (c: Copy) => c.records.get(record)?.envelope.notice?.id;

    // a first question, and a second: one push each, under its id
    let from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(1, 'First', 'The first?')));
    await copyWhen(q, (c) => noticeOn(S)(c) === 'q1', 'q1 announced');
    // H5's M6: what waits on the owner, W's two among it
    expect(await storeOf(from)).toEqual([notice(q, S, 'q1', 'First', 3)]);
    from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(2, 'Second', 'The second?')));
    await copyWhen(q, (c) => noticeOn(S)(c) === 'q2', 'q2 announced');
    expect(await storeOf(from)).toEqual([notice(q, S, 'q2', 'Second', 4)]);
    // rewritten: none
    from = hub.pushes.length;
    const digest = bodyOf((await copyOf(owner, q)).records.get(S))!.digests.q2;
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    q.rewrite(S, revised('q2', 'The second, in other words?'));
    await copyWhen(
      q,
      (c) => openOf(c.records.get(S)).find((x) => x.id === 'q2')?.question === 'The second, in other words?' && /^[0-9a-f]{64}$/.test(bodyOf(c.records.get(S))!.digests.q2 ?? '') && bodyOf(c.records.get(S))!.digests.q2 !== digest,
      'the rewrite on the copy',
    );
    expect(await storeOf(from)).toEqual([]);
    // the newest answered at the Mac while the older waits: none
    from = hub.pushes.length;
    q.rewrite(S, closedAnswered('q2', ['Yes'], 'maws-00000002', AT));
    await copyWhen(q, (c) => openOf(c.records.get(S)).map((x) => x.id).join() === 'q1', 'q2 answered on the copy');
    expect((await copyOf(owner, q)).records.get(S)!.envelope.notice).toEqual({ id: 'q2', line: 'First' });
    expect(await storeOf(from)).toEqual([]);
    // two asked in one step: one push, naming the one asked last
    from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(3, 'Third', 'The third?'), storedQuestion(4, 'Fourth', 'The fourth?')));
    await copyWhen(q, (c) => noticeOn(S)(c) === 'q4', 'q4 announced');
    expect(await storeOf(from)).toEqual([notice(q, S, 'q4', 'Fourth', 5)]); // q1, q3 and q4 of S's, and W's two

    // 7: a question answered at the Mac is pending on the copy, where the item search finds it; delivered, it is in no item
    // at the next sync
    from = hub.pushes.length;
    const fourth = { key: 'maws-00000004', id: 'q4', picks: ['No'] };
    const pendingQ4 = (c: Copy) => itemsOf(c.records.get(S)).some((i) => i.part === 'pending' && i.outcome.key === fourth.key);
    q.rewrite(S, acceptedLine(fourth, AT, 'maws'));
    const answeredQ4 = await copyWhen(q, (c) => pendingQ4(c) && openOf(c.records.get(S)).map((x) => x.id).join() === 'q1,q3', 'q4 answered, pending on the copy');
    expect(JSON.stringify(itemsOf(answeredQ4.records.get(S)))).toContain('The fourth?');
    expect(JSON.stringify(itemsOf(answeredQ4.records.get(S)))).toContain('"q4"');
    q.rewrite(S, delivered(fourth.key, AT));
    const deliveredQ4 = await copyWhen(q, (c) => c.records.has(S) && !pendingQ4(c), 'q4 delivered, out of the items');
    expect(openOf(deliveredQ4.records.get(S)).map((x) => x.id)).toEqual(['q1', 'q3']);
    expect(JSON.stringify(itemsOf(deliveredQ4.records.get(S)))).not.toContain('The fourth?');
    expect(JSON.stringify(itemsOf(deliveredQ4.records.get(S)))).not.toContain('"q4"');
    expect(await storeOf(from)).toEqual([]);
    // the sheet calm: the index names it no more, and the sheet still waiting beside it stays
    q.rewrite(S, (state) => closedAnswered('q3', ['Yes'], 'maws-00000003', AT)(closedAnswered('q1', ['Yes'], 'maws-00000001', AT)(state)));
    const left = await copyWhen(q, (c) => c.kind?.form === 'whole' && !c.kind.records.some((r) => r.id === S), 'the calm sheet gone from the index');
    expect([...left.records.keys()]).toEqual([W]);
    expect(openOf(left.records.get(W)).map((x) => x.id)).toEqual(['q1', 'q2']);

    // a sheet with nothing waiting at the hub: two asked and the newer answered before the kind reads, in one step: one
    // push, the older's header under the newer's id (Limits: the address names a question no longer on the sheet)
    from = hub.pushes.length;
    q.rewrite(A, (state) => closedAnswered('q2', ['Yes'], 'maws-0000a002', AT)(askedAll(storedQuestion(1, 'Older', 'The older?'), storedQuestion(2, 'Newer', 'The newer?'))(state)));
    await copyWhen(q, (c) => noticeOn(A)(c) === 'q2', 'the sheet on the copy');
    expect(await storeOf(from)).toEqual([notice(q, A, 'q2', 'Older', 3)]); // A's q1, and W's two

    // a daemon started again, a reconnect, and the list each sends again: none
    from = hub.pushes.length;
    const lists = () => q.proxy.bodies.filter((b) => b.path === '/machine/store/list').length;
    let sent = lists();
    await q.fleet.stop();
    await q.fleet.start();
    await until(() => lists() > sent, 'a list after the restart');
    sent = lists();
    const connected = () => q.log().split('\n').filter((line) => line.includes('endpoint: connected to the hub')).length;
    const links = connected();
    q.proxy.cut();
    await sleep(1_500);
    q.proxy.mend();
    await until(() => connected() > links && lists() > sent, 'a list after the reconnect');
    expect(await storeOf(from)).toEqual([]);
    // the sheet that was waiting when the kind first synced raised none at any time
    expect((await pushesOf(q, start)).filter((p) => p.payload.record === W)).toEqual([]);
  });

  it('5, 15 and the reconnect: the older frame says its cause while the kind syncs; the hub is not needed; one push by each road at a reconnect', async () => {
    const S = session(0x501);
    const q = await machine('question-roads', [held(S)], (m) => m.seed('answer-applied', S, calm), { project: PROJECT_ID, relay: true });
    await copyWhen(q, (c) => c.kind !== undefined, 'the kind’s first list');
    await listed(q, S);
    await baselined(q);

    // 5: on a synced link a new question's older frame says `question`, so the owner, who reads the store, is pushed by it alone
    let from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(1, 'First', 'The first?')));
    await copyWhen(q, (c) => c.records.get(S)?.envelope.notice?.id === 'q1', 'q1 on the copy');
    await until(() => counted(q, S)?.ids.includes('q1'), 'the older frame told and confirmed');
    let pushed = await settledPushes(q, from);
    expect(deliveries(from)).toEqual({ store: 1, phone: 0 });
    expect(pushed).toEqual([notice(q, S, 'q1', 'First', 1)]);
    // the baseline: answered at the Mac, the sheet calm, the hub told so
    q.rewrite(S, closedAnswered('q1', ['Yes'], 'maws-00000001', AT));
    await copyWhen(q, (c) => !c.records.has(S), 'the calm sheet gone from the copy');
    await until(() => ((c) => c === null || c.told === 0)(counted(q, S)), 'the older road told the sheet calm');
    await settled(q);

    // 15: the proxy refuses every connection. While it does, a question is asked and answered through the sheet's own door
    // at the Mac, as today, on a sheet with nothing else waiting
    const lists = () => q.proxy.bodies.filter((b) => b.path === '/machine/store/list').length;
    const connected = () => q.log().split('\n').filter((line) => line.includes('endpoint: connected to the hub')).length;
    const outage = async () => {
      q.proxy.cut();
      await until(() => q.log().lastIndexOf('endpoint: the hub connection') > q.log().lastIndexOf('endpoint: connected to the hub'), 'the hub link down');
      return { uploads: q.proxy.bodies.length, links: connected(), lists: lists() };
    };
    const askedAndAnswered = async (n: number, header: string) => {
      q.rewrite(S, askedAll(storedQuestion(n, header, `${header}?`)));
      const line = { v: 1, key: `maws-0000000${n}`, kind: 'answer', id: `q${n}`, revision: 1, picks: ['Yes'], text: '', images: [], by: 'maws' };
      const put = await q.putAtMac(S, [line]);
      expect(put).toMatchObject({ status: 0 });
      expect(JSON.parse(put.stdout)).toEqual({ session: S, results: [{ key: line.key, state: 'queued' }] });
      const inbox = readFileSync(join(q.record(S), 'inbox.jsonl'));
      q.rewrite(S, (state) => ({ ...closedAnswered(`q${n}`, ['Yes'], line.key, AT)(state), inbox: { offset: inbox.length, skipped: 0 }, verdicts: { ...(state.verdicts as object), [line.key]: { at: AT, id: `q${n}`, kind: 'answer', verdict: 'applied' } } }));
      expect((await q.model(S)).open).toEqual([]);
    };
    const restored = async (before: { uploads: number; links: number; lists: number }) => {
      await sleep(2_000);
      expect(q.proxy.bodies.length).toBe(before.uploads); // nothing reached the hub
      q.proxy.mend();
      await until(() => connected() > before.links && lists() > before.lists, 'the link back, and a list on it');
    };

    // the control: the only question of the outage was asked and answered in it; neither road announces it
    from = hub.pushes.length;
    const control = await outage();
    await askedAndAnswered(2, 'Only meanwhile');
    await restored(control);
    await settledPushes(q, from);
    expect(deliveries(from)).toEqual({ store: 0, phone: 0 });
    expect((await copyOf(owner, q)).records.has(S)).toBe(false);

    // the outage again: one asked and answered meanwhile, then one asked and still waiting when it ends. The copy catches
    // up; the first is announced by neither road, the one still waiting once by the store and once by the older road,
    // whose frame at the welcome precedes the new link's list (Limits)
    from = hub.pushes.length;
    const down = await outage();
    await askedAndAnswered(3, 'Meanwhile');
    q.rewrite(S, askedAll(storedQuestion(4, 'Still waiting', 'Asked during the outage?')));
    await restored(down);
    const copy = await copyWhen(q, (c) => c.records.get(S)?.envelope.notice?.id === 'q4', 'the copy caught up');
    expect(openOf(copy.records.get(S)).map((x) => x.id)).toEqual(['q4']);
    await until(() => counted(q, S)?.ids.includes('q4'), 'the older frame told and confirmed');
    pushed = await settledPushes(q, from);
    expect(deliveries(from)).toEqual({ store: 1, phone: 1 });
    expect(pushed.filter((p) => p.to === 'store')).toEqual([notice(q, S, 'q4', 'Still waiting', 1)]);
    expect(pushed.filter((p) => p.to === 'phone')).toEqual([{ to: 'phone', payload: { project: PROJECT_ID, machine: q.ref, session: S, kind: 'waiting' } }]);
    expect(JSON.stringify(pushed)).not.toContain('Meanwhile');
  });

  it('6: nothing of a private session leaves', async () => {
    const P = fixtureSession('references'); // the record's storage session
    const K = session(0x601); // the session that keeps it, private
    const N = session(0x602); // a sheet whose keeper the endpoint holds no record of
    const Z = session(0x603); // a public sheet, on the copy throughout
    const q = await machine('question-private', [held(K, { access: 'private' }), held(Z)], (m) => {
      m.seed('references', undefined, (state) => ({ ...calm(state), keeper: K, keeperGen: 1 }));
      m.seed('answer-applied', N);
      m.seed('answer-applied', Z, (state) => askedAll(storedQuestion(1, 'Public', 'A public question?'))(calm(state)));
    });
    await copyWhen(q, (c) => c.records.has(Z), 'the public sheet on the copy');
    await settled(q);
    const from = hub.pushes.length;
    // the private session asks a question with references
    const asked = fixtureState('references').questions[0]! as { question: string; header: string; references: Array<{ sha256: string }> };
    q.rewrite(P, (state) => ({ ...state, questions: [asked], nextId: 2 }));
    const counting = await copyWhen(q, (c) => c.kind?.private === 1, 'the private count');
    expect([...counting.records.keys()]).toEqual([Z]); // the public sheet survives beside the absence
    expect(openOf(counting.records.get(Z)).map((x) => x.question)).toEqual(['A public question?']);
    await settled(q);
    const sent = q.proxy.uploaded(); // the settled capture, frozen before it is searched
    const secrets = [P, K, asked.question, asked.header, ...asked.references.map((r) => r.sha256)];
    const absentN = [N, (fixtureState('answer-applied').questions[0] as { question: string }).question];
    for (const text of [...secrets, ...absentN]) expect(sent, text).not.toContain(text);
    expect(sent).toContain(Z);
    // the count is of its waiting questions, for its owners, under QS8's keyed id (computed here with Node's own HMAC,
    // from the secret on disk), and not the unkeyed digest's prefix
    const secretFile = JSON.parse(readFileSync(join(q.fleet.profile, 'mawsd', 'endpoint', 'question-secret.json'), 'utf8')) as { secret: string };
    const keyed = createHmac('sha256', Buffer.from(secretFile.secret, 'hex')).update(`${P}\nq1`).digest('hex').slice(0, 32);
    const unkeyed = createHash('sha256').update(`${P}\nq1`).digest('hex').slice(0, 32);
    expect(keyed).not.toBe(unkeyed);
    const lastList = JSON.parse(q.proxy.bodies.filter((b) => b.path === '/machine/store/list').at(-1)!.body) as { status: { private: unknown } };
    expect(lastList.status.private).toEqual([{ owners: [owner.id], count: 1, notices: [keyed] }]);
    expect(sent).not.toContain(unkeyed);
    // one push, a private count naming the machine and the kind alone
    const pushed = await settledPushes(q, from);
    expect(deliveries(from)).toEqual({ store: 1, phone: 0 });
    // H5's M6: and the owner's count, the private question and the public one
    expect(pushed).toEqual([{ to: 'store', payload: { v: 1, store: 'private', machine: q.ref, name: q.fleet.name, kind: KIND, count: 1, waiting: 2 } }]);

    // The control: the same sheet under the session made public is sent, its reference's body served, and the same
    // search finds each string
    const mark = q.proxy.bodies.length;
    q.put(held(K));
    await copyWhen(q, (c) => c.records.has(P) && c.records.has(Z), 'the public sheet on the copy');
    await settled(q);
    const controlled = q.proxy.uploaded(mark);
    for (const text of secrets) expect(controlled, text).toContain(text);
    const file = storeFilePath(q.ref, asked.references[0]!.sha256 as Hex64, { kind: KIND, record: P });
    await until(async () => (await owner.appFetch(file)).status === 200, 'the reference’s body served while public');
    // turned private again after its sheet was sent: the index names it no more, and its reference's body is not served
    q.put(held(K, { access: 'private' }));
    const gone = await copyWhen(q, (c) => c.kind?.form === 'whole' && !c.kind.records.some((r) => r.id === P) && c.kind.private === 1, 'the sheet gone from the index');
    expect([...gone.records.keys()]).toEqual([Z]);
    expect((await owner.appFetch(file)).status).toBe(404);

    // the sheet whose keeper the endpoint holds no record of was neither sent nor counted; the same search finds it once
    // sminos reports that session
    for (const text of absentN) expect(q.proxy.uploaded(), text).not.toContain(text);
    const before = q.proxy.bodies.length;
    q.put(held(N));
    await copyWhen(q, (c) => c.records.has(N) && c.records.has(Z) && c.kind?.private === 1, 'the reported sheet on the copy');
    await settled(q);
    for (const text of absentN) expect(q.proxy.uploaded(before), text).toContain(text);
  });

  it('9: a Send of three is one press, applied once; handed again after a kill, it is answered the same and the door is not run again', async () => {
    const R = fixtureSession('answer-applied');
    const R2 = session(0x902);
    const third = askedAll(storedQuestion(3, 'Third', 'A third?'));
    const q = await machine('question-send', [held(R), held(R2)], (m) => {
      m.seed('answer-applied', undefined, (state) => askedAll(storedQuestion(4, 'Fourth', 'A fourth, answered by no one?'))(third(state)));
      m.seed('answer-applied', R2, third);
    });
    await copyWhen(q, (c) => c.records.has(R) && c.records.has(R2), 'both sheets on the copy');
    await q.fleet.stop();
    // each answer picks its question's first option and says words of its own
    const labelOf = async (n: number) => (await q.model(R)).open.find((x) => x.id === `q${n}`)!.options[0]!.label;
    const lines = [
      await answer(q, R, 1, { picks: [await labelOf(1)], text: 'the first answer, in its own words' }),
      await answer(q, R, 2, { picks: [await labelOf(2)], text: 'the second answer, in its own words' }),
      await answer(q, R, 3, { picks: [await labelOf(3)], text: 'the third answer, in its own words' }),
    ] as Array<Record<string, unknown> & { key: string; id: string; picks: string[]; text: string }>;
    const key = await press(owner, q, R, lines);
    await sleep(500);
    expect(await fate(owner, q, key)).toEqual({ key, state: 'waiting' });
    const { recorded } = await view(owner, q, key);
    await q.fleet.start();
    const done = await answered(owner, q, key);
    // the door once, three lines on its standard input, the record's own pair, each line the signed one with `by` (signed
    // under a certificate: the hosted page) and the time the hub recorded the press
    expect(q.puts()).toHaveLength(1);
    const run = q.puts()[0]!;
    expect(run.args).toEqual(['sheet', 'put', '--session', R, '--keeper', R, '--keeper-gen', '0']);
    expect(run.stdin.split('\n').filter(Boolean).map((l) => JSON.parse(l) as unknown)).toEqual(lines.map((l) => ({ ...l, by: 'desk', press: { at: recorded } })));
    expect(receipt(done)).toEqual({ sheet: 'appended', lines: 3, running: false, startSet: 4 }); // QS13's evidence beside it
    // each question queued on the copy
    await copyWhen(q, (c) => openOf(c.records.get(R)).filter((x) => x.queued !== undefined).length === 3, 'each queued on the copy');
    expect(openOf((await copyOf(owner, q)).records.get(R)).flatMap((x) => (x.queued !== undefined ? [x.id] : []))).toEqual(['q1', 'q2', 'q3']);
    // the step applies the three: `applied` under each line's key, and each signed answer itself pending, under its own key
    // with its own words and picks
    const judged = Object.fromEntries(lines.map((l) => [l.key, { at: AT, id: l.id, kind: 'answer', verdict: 'applied' }]));
    q.step(R, judged, { edit: (state) => lines.reduce((s, l) => acceptedLine(l, AT, 'desk')(s), state) });
    const pendingOf = (c: Copy) => itemsOf(c.records.get(R)).flatMap((i) => (i.part === 'pending' ? [i.outcome] : []));
    const pending = await copyWhen(q, (c) => pendingOf(c).length === 3, 'each answer pending on the copy');
    for (const l of lines) expect(pendingOf(pending).find((o) => o.key === l.key)).toMatchObject({ id: l.id, kind: 'answer', text: l.text, picks: l.picks, by: 'desk' });
    await until(async () => Object.keys(verdicts(await fate(owner, q, key))).length === 3, 'the three verdicts');
    expect(verdicts(await fate(owner, q, key))).toEqual(judged);
    // the control: the literal search finds each signed answer in the record while it is pending
    const held3 = JSON.stringify(pending.records.get(R));
    for (const l of lines) for (const text of [l.key, l.text]) expect(held3, text).toContain(text);
    // the step delivers them: none of the three in the record
    q.rewrite(R, (state) => lines.reduce((s, l) => delivered(l.key, AT)(s), state));
    const copy = await copyWhen(q, (c) => c.records.has(R) && pendingOf(c).length === 0, 'the three delivered on the copy');
    expect(openOf(copy.records.get(R)).map((x) => x.id)).toEqual(['q4']);
    const left = JSON.stringify(copy.records.get(R));
    for (const l of lines) for (const text of [l.key, l.text]) expect(left, text).not.toContain(text);
    expect(q.pressFile(R)).toHaveLength(3);

    // killed after the door appended and before the hub confirmed the receipt
    const again = [await answer(q, R2, 1), await answer(q, R2, 2), await answer(q, R2, 3)];
    q.hold('print');
    const second = await press(owner, q, R2, again);
    await until(() => q.pressFile(R2).length === 3, 'the door appended');
    await q.fleet.kill();
    q.release('print'); // the door prints to a daemon that is gone
    expect(isAnswered(await fate(owner, q, second))).toBe(false);
    await q.fleet.start();
    expect(receipt(await answered(owner, q, second))).toEqual({ sheet: 'appended', lines: 3 });
    expect(q.puts().filter((r) => r.args.includes(R2))).toHaveLength(1);
    expect(q.pressFile(R2)).toHaveLength(3);
  });

  it('10: a late act loses, and says how', async () => {
    const R = fixtureSession('answer-applied');
    const q = await machine('question-late', [held(R)], (m) => m.seed('answer-applied', undefined, askedAll(storedQuestion(3, 'Third', 'A third?'))));
    await copyWhen(q, (c) => c.records.has(R), 'the sheet on the copy');
    // an answer and a dismissal bound to questions the agent rewrote while the press waited
    await q.fleet.stop();
    const lines = [await answer(q, R, 1), await dismissal(q, R, 2)];
    const key = await press(owner, q, R, lines);
    q.rewrite(R, (state) => revised('q2', 'The second, in other words?')(revised('q1', 'The first, in other words?')(state)));
    await q.fleet.start();
    expect(receipt(await answered(owner, q, key))).toMatchObject({ sheet: 'appended', lines: 2 });
    const stale = { [lines[0]!.key]: { at: AT, current: 2, id: 'q1', kind: 'answer', verdict: 'stale' } };
    const staleDismissal = { [lines[1]!.key]: { at: AT, current: 2, id: 'q2', kind: 'dismiss', verdict: 'stale' } };
    q.step(R, stale);
    q.step(R, staleDismissal, { later: true });
    await until(async () => Object.keys(verdicts(await fate(owner, q, key))).length === 2, 'both verdicts');
    expect(verdicts(await fate(owner, q, key))).toEqual({ ...stale, ...staleDismissal });
    const reworded = (c: Copy) => ['The first, in other words?', 'The second, in other words?'].every((text) => openOf(c.records.get(R)).some((x) => x.question === text));
    const copy = await copyWhen(q, reworded, 'both questions on the copy at their new wording');
    expect(openOf(copy.records.get(R)).find((x) => x.id === 'q1')).toMatchObject({ question: 'The first, in other words?', revision: 2 });
    expect(openOf(copy.records.get(R)).find((x) => x.id === 'q2')).toMatchObject({ question: 'The second, in other words?', revision: 2 });
    // an answer to a question answered at the Mac meanwhile
    await q.fleet.stop();
    const late = await answer(q, R, 3);
    const closedKey = await press(owner, q, R, [late]);
    q.rewrite(R, closedAnswered('q3', ['Yes'], 'maws-00000003', AT));
    await q.fleet.start();
    expect(receipt(await answered(owner, q, closedKey))).toMatchObject({ sheet: 'appended', lines: 1 });
    const closed = { [late.key]: { at: AT, how: 'answered', id: 'q3', kind: 'answer', verdict: 'closed' } };
    q.step(R, closed);
    await until(async () => verdicts(await fate(owner, q, closedKey))[late.key] !== undefined, 'the closed verdict');
    expect(verdicts(await fate(owner, q, closedKey))).toEqual(closed);
  });

  it('11: an earlier door refuses a press old-door; a probe that does not answer keeps it waiting until it does', async () => {
    const R = fixtureSession('answer-applied');
    const earlier = await machine('question-earlier', [held(R)], (m) => {
      m.seed('answer-applied');
      m.door({ version: 'earlier' });
    });
    const synced = await copyWhen(earlier, (c) => c.records.has(R), 'the sheet on the copy');
    expect(synced.kind!.status.set).toBe(3);
    const refused = await press(owner, earlier, R, [await answer(earlier, R, 1)]);
    expect(refusal(await answered(owner, earlier, refused))).toEqual({ refusal: 'old-door', detail: 'set-4' });
    expect(earlier.puts()).toEqual([]);

    const silent = await machine('question-silent', [held(R)], (m) => {
      m.seed('answer-applied');
      m.door({ version: 'silent' });
    });
    const unknown = await copyWhen(silent, (c) => c.records.has(R), 'the sheet on the copy');
    expect(unknown.kind!.status.set).toBeNull();
    const waiting = await press(owner, silent, R, [await answer(silent, R, 1)]);
    await until(() => silent.log().includes(`the store's press ${waiting} waits (kind-wait)`), () => `the press waiting on the door's probe:\n${silent.log()}`);
    await stillWaits(owner, silent, waiting, 12_000); // past the probe's own bound
    expect(silent.puts()).toEqual([]);
    silent.door({});
    expect(receipt(await answered(owner, silent, waiting))).toMatchObject({ sheet: 'appended', lines: 1 });
    expect(silent.puts().map((r) => r.args)).toEqual([['sheet', 'put', '--session', R, '--keeper', R, '--keeper-gen', '0']]);
  });

  it('12: a conversation that moved', async () => {
    const R = fixtureSession('answer-applied');
    const K = session(0xc01); // keeps the record now
    const K2 = session(0xc02); // keeps it after a move under a press
    const K3 = session(0xc03); // the fallback's successor
    const K4 = session(0xc04); // keeps it after a move to a session the signer does not own
    const third = askedAll(storedQuestion(3, 'Third', 'A third?'), storedQuestion(4, 'Fourth', 'A fourth?'), storedQuestion(5, 'Fifth', 'A fifth?'));
    const q = await machine('question-moved', [held(K, { owners: [owner.id] }), held(R, { owners: [other.id] }), held(K3, { owners: [other.id] })], (m) =>
      m.seed('answer-applied', undefined, (state) => ({ ...third(state), keeper: K, keeperGen: 2, formerKeepers: [R] })),
    );
    await copyWhen(q, (c) => c.records.has(R), 'the sheet on the copy');
    const drawn = { keeper: R, keeperGen: 0 }; // what the page drew before the move

    // signed by a member who owns the session that keeps the record now: applied, the door given the record's own pair
    const ok = await press(owner, q, R, [await answer(q, R, 1)], { bound: drawn });
    expect(receipt(await answered(owner, q, ok))).toMatchObject({ sheet: 'appended', lines: 1 });
    expect(q.puts().at(-1)!.args).toEqual(['sheet', 'put', '--session', R, '--keeper', K, '--keeper-gen', '2']);
    // the same press signed by a member who owns only the earlier keeper: refused, the door never run
    const runs = q.puts().length;
    const theirs = await press(other, q, R, [await answer(q, R, 2)], { bound: drawn });
    expect(refusal(await answered(other, q, theirs))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(q.puts()).toHaveLength(runs);

    // the record moves between the judgment and the append: the door exits 6, nothing is answered, the press is judged
    // again and the door run with the new pair
    q.hold('before');
    const movedLine = await answer(q, R, 2);
    const moved = await press(owner, q, R, [movedLine]);
    await until(() => q.puts().length === runs + 1, 'the door run');
    q.put(held(K2, { owners: [owner.id] }));
    q.rewrite(R, (state) => ({ ...state, keeper: K2, keeperGen: 3, formerKeepers: [R, K] }));
    q.release('before');
    await until(() => q.log().includes(`the store's press ${moved} waits (door)`), () => `the door's exit 6:\n${q.log()}`);
    expect(isAnswered(await fate(owner, q, moved))).toBe(false);
    expect(receipt(await answered(owner, q, moved))).toMatchObject({ sheet: 'appended', lines: 1 });
    const pairs = q.puts().slice(runs).map((r) => r.args.slice(4));
    expect(pairs[0]).toEqual(['--keeper', K, '--keeper-gen', '2']);
    expect(pairs.at(-1)).toEqual(['--keeper', K2, '--keeper-gen', '3']);
    expect(q.pressFile(R).filter((l) => l.key === movedLine.key)).toHaveLength(1); // appended once, by the second run

    // a door that exits 5: the receipt says the sheet fell back, and names the successor only to a member who owns it
    q.door({ put: { exit: 5, stdout: `${JSON.stringify({ session: R, fallback: { successor: K3, why: 'asked' } })}\n` } });
    const unnamed = await press(owner, q, R, [await answer(q, R, 3)]);
    expect(receipt(await answered(owner, q, unnamed))).toEqual({ sheet: 'fell-back', fallback: { why: 'asked' } });
    q.put(held(K3, { owners: [owner.id] }));
    await sleep(500);
    const named = await press(owner, q, R, [await answer(q, R, 4)]);
    expect(receipt(await answered(owner, q, named))).toEqual({ sheet: 'fell-back', fallback: { why: 'asked', successor: K3 } });

    // the record moves, between the judgment and the append, to a keeper the signer does not own: exit 6, judged again,
    // refused `not-theirs`, and nothing appended after the move
    q.door({});
    const before = q.puts().length;
    q.hold('before');
    const lostLine = await answer(q, R, 5);
    const lost = await press(owner, q, R, [lostLine]);
    await until(() => q.puts().length === before + 1, 'the door run');
    q.put(held(K4, { owners: [other.id] }));
    q.rewrite(R, (state) => ({ ...state, keeper: K4, keeperGen: 4, formerKeepers: [R, K, K2] }));
    const lines = q.pressFile(R).length;
    q.release('before');
    await until(() => q.log().includes(`the store's press ${lost} waits (door)`), () => `the door's exit 6 under a move to another's keeper:\n${q.log()}`);
    expect(refusal(await answered(owner, q, lost))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(q.puts().slice(before).map((r) => r.args.slice(4))).toEqual([['--keeper', K2, '--keeper-gen', '3']]);
    expect(q.pressFile(R)).toHaveLength(lines);
    expect(q.pressFile(R).some((l) => l.key === lostLine.key)).toBe(false);
  });

  it('13: a pasted picture is staged under its hash before the door runs; bytes that are no picture are refused', async () => {
    const R = fixtureSession('answer-applied');
    const q = await machine('question-picture', [held(R)], (m) => m.seed('answer-applied'));
    await copyWhen(q, (c) => c.records.has(R), 'the sheet on the copy');
    const sha = await upload(owner, q, PNG);
    const name = pressUploadName(sha, 'image/png');
    q.hold('before');
    const key = await press(owner, q, R, [await answer(q, R, 1, { images: [name] })], { bytes: [sha] });
    await until(() => q.puts().length === 1, 'the door run');
    // as the door was entered, the record's uploads held the picture under the literal name, its bytes the ones pressed
    expect(name).toBe(`uploads/store-${sha}.png`);
    expect(q.entries()).toHaveLength(1);
    expect(q.entries()[0]!.args).toEqual(['sheet', 'put', '--session', R, '--keeper', R, '--keeper-gen', '0']);
    expect(q.entries()[0]!.uploads).toContainEqual({ name: `store-${sha}.png`, sha256: sha });
    expect(readFileSync(join(q.record(R), name)).equals(PNG)).toBe(true);
    q.release('before');
    expect(receipt(await answered(owner, q, key))).toMatchObject({ sheet: 'appended', lines: 1 });
    expect(q.pressFile(R).at(-1)).toMatchObject({ images: [name] });

    const text = Buffer.from('these bytes are no picture');
    const textSha = await upload(owner, q, text);
    const named = `uploads/store-${textSha}.png`;
    const refused = await press(owner, q, R, [await answer(q, R, 2, { images: [named] })], { bytes: [textSha] });
    expect(refusal(await answered(owner, q, refused))).toEqual({ refusal: 'malformed', detail: 'image' });
    expect(q.puts()).toHaveLength(1);
    expect(q.staged(R)).toEqual([name.slice('uploads/'.length)]);
  });

  it('14: no standing, nothing written', async () => {
    const R = fixtureSession('answer-applied');
    const q = await machine('question-standing', [held(R, { owners: [owner.id] })], (m) =>
      m.seed('answer-applied', undefined, askedAll(storedQuestion(3, 'Third', 'A third?'), storedQuestion(4, 'Fourth', 'A fourth?'))),
    );
    await copyWhen(q, (c) => c.records.has(R), 'the sheet on the copy');
    const picture = async (member: StoreMember, n: number) => {
      const sha = await upload(member, q, PNG);
      return { line: await answer(q, R, n, { images: [pressUploadName(sha, 'image/png')] }), bytes: [sha] };
    };

    // a member who owns neither the keeper nor the machine
    const theirs = await picture(other, 1);
    const refusedKey = await press(other, q, R, [theirs.line], { bytes: theirs.bytes });
    expect(refusal(await answered(other, q, refusedKey))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(q.staged(R)).toEqual([]);
    expect(q.puts()).toEqual([]);

    // a machine set read-only
    expect((await q.fleet.cli(['endpoint', 'policy', '--read-only', 'on'])).status).toBe(0);
    const readOnly = await press(owner, q, R, [await answer(q, R, 1)]);
    expect(refusal(await answered(owner, q, readOnly))).toEqual({ refusal: 'read-only' });
    expect((await q.fleet.cli(['endpoint', 'policy', '--read-only', 'off'])).status).toBe(0);
    expect(q.puts()).toEqual([]);

    // sminos's link down, the keeper given to another owner meanwhile: the press waits, and is judged on the restatement
    q.fleet.unlink();
    q.fleet.members.set(R, held(R, { owners: [other.id] }));
    const unlinked = await press(owner, q, R, [await answer(q, R, 1)]);
    await until(() => q.log().includes(`the store's press ${unlinked} waits (kind-wait)`), () => `the press waiting on sminos's link:\n${q.log()}`);
    expect((await fate(owner, q, unlinked)).state).toBe('handed');
    await q.fleet.link();
    expect(refusal(await answered(owner, q, unlinked))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(q.puts()).toEqual([]);
    q.put(held(R, { owners: [owner.id] }));

    // pressed, then the session turned private before the press is handed: it waits with nothing staged and no door run,
    // and is applied once the session is public again
    await q.fleet.stop();
    const mine = await picture(owner, 1);
    const privateKey = await press(owner, q, R, [mine.line], { bytes: mine.bytes });
    q.fleet.members.set(R, held(R, { owners: [owner.id], access: 'private' }));
    await q.fleet.start();
    await until(() => q.log().includes(`the store's press ${privateKey} waits (door)`), () => `the press waiting on a private session:\n${q.log()}`);
    await stillWaits(owner, q, privateKey);
    expect((await fate(owner, q, privateKey)).state).toBe('handed');
    expect(q.staged(R)).toEqual([]);
    expect(q.puts()).toEqual([]);
    q.put(held(R, { owners: [owner.id] }));
    expect(receipt(await answered(owner, q, privateKey))).toMatchObject({ sheet: 'appended', lines: 1 });
    expect(q.staged(R)).toHaveLength(1);

    // appended before the daemon was killed, the session made private before the press is handed again: answered
    // `appended`, and its line's verdict sent as the step gives it, never `expired`
    const line = await answer(q, R, 2);
    q.hold('print');
    const killed = await press(owner, q, R, [line]);
    await until(() => q.pressFile(R).some((l) => l.key === line.key), 'the door appended');
    await q.fleet.kill();
    q.release('print');
    q.fleet.members.set(R, held(R, { owners: [owner.id], access: 'private' }));
    await q.fleet.start();
    expect(receipt(await answered(owner, q, killed))).toEqual({ sheet: 'appended', lines: 1 });
    expect(q.puts().filter((r) => r.stdin.includes(line.key))).toHaveLength(1); // no second put
    expect(q.pressFile(R).filter((l) => l.key === line.key)).toHaveLength(1);
    const judged = { [line.key]: { at: AT, id: 'q2', kind: 'answer', verdict: 'applied' } };
    q.step(R, judged);
    await until(async () => verdicts(await fate(owner, q, killed))[line.key] !== undefined, 'the verdict sent');
    expect(await fate(owner, q, killed)).toMatchObject({ receipt: { sheet: 'appended', lines: 1 }, verdicts: judged });
    q.put(held(R, { owners: [owner.id] }));

    // the switch at 0 after a sync: the hub drops the copy, and a press is switched off
    await copyWhen(q, (c) => c.records.has(R), 'the sheet on the copy again');
    await q.fleet.stop();
    q.fleet.env.MAWS_QUESTION_STORE = '0';
    await q.fleet.start();
    await copyWhen(q, (c) => c.kind?.form === 'whole' && c.kind.records.length === 0 && c.kind.status.on === false, 'the copy dropped');
    const off = await press(owner, q, R, [await answer(q, R, 3)]);
    expect(refusal(await answered(owner, q, off))).toEqual({ refusal: 'switched-off' });
  });

  it('H5’s 14: on a link whose hub lists no `store-waits`, the list says no `waits` and the push is the payload of before, byte for byte', async () => {
    const S = session(0x1401);
    const q = await machine('question-before', [held(S)], (m) => m.seed('answer-applied', S, calm));
    await until(() => questionLists(q).some((l) => 'waits' in l.status), 'a list that says what waits');
    expect(questionLists(q).at(-1)!.status.waits).toEqual([]);
    const connected = () => q.log().split('\n').filter((line) => line.includes('endpoint: connected to the hub')).length;
    /** A new link, its welcome as the hub's Store now makes it; settled once the kind's list on it says (or not) what waits. */
    const relink = async (waits: boolean) => {
      const links = connected();
      const sent = questionLists(q).length;
      q.proxy.cut();
      await sleep(1_500);
      q.proxy.mend();
      await until(() => connected() > links && questionLists(q).length > sent && ('waits' in questionLists(q).at(-1)!.status) === waits, 'the kind’s list on the new link');
      await settled(q);
    };

    // the machine's Store as one of before H5: the next welcome lists no `store-waits`, and the list goes as before
    await hub.storeLacks(q.ref, 'reads');
    await relink(false);
    expect(Object.keys(questionLists(q).at(-1)!.status)).toEqual(['on', 'readOnly', 'set', 'private']);
    let from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(1, 'First', 'The first?')));
    await copyWhen(q, (c) => c.records.get(S)?.envelope.notice?.id === 'q1', 'q1 on the copy');
    expect(await storeTexts(q, from)).toEqual([JSON.stringify({ v: 1, machine: q.ref, name: q.fleet.name, store: 'notice', kind: KIND, record: S, notice: 'q1', line: 'First', session: S })]);

    // the control: the Store as deployed, a new link whose welcome lists it, and the next push carries the count
    await hub.storeLacks(q.ref, null);
    await relink(true);
    expect(questionLists(q).at(-1)!.status.waits).toEqual([{ owners: [owner.id], count: 1 }]);
    from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(2, 'Second', 'The second?')));
    await copyWhen(q, (c) => c.records.get(S)?.envelope.notice?.id === 'q2', 'q2 on the copy');
    expect(await storeTexts(q, from)).toEqual([JSON.stringify({ v: 1, machine: q.ref, name: q.fleet.name, store: 'notice', kind: KIND, record: S, notice: 'q2', line: 'Second', session: S, waiting: 2 })]);
  });

  it('16 and 5 with the switch unset: nothing in use changes', async () => {
    const S = session(0x1601);
    const q = await machine('question-unset', [held(S)], (m) => m.seed('answer-applied', S, calm), { question: null, project: PROJECT_ID, relay: true });
    await listed(q, S);
    await baselined(q);
    const from = hub.pushes.length;
    q.rewrite(S, askedAll(storedQuestion(1, 'First', 'The first?')));
    // the older road pushes the owner's phone, though the owner reads the store: the frame carries no cause
    await until(async () => (await pushesOf(q, from)).length > 0, 'the older road’s push');
    await sleep(2_000);
    expect(await pushesOf(q, from)).toEqual([{ to: 'phone', payload: { project: PROJECT_ID, machine: q.ref, session: S, kind: 'waiting' } }]);
    // no store call of any kind: with no kind given the endpoint builds no store engine, and its hello is today's
    expect(q.proxy.bodies).toEqual([]);
  });
});
