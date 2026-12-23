// The hosted store's H4 on the hub's local runtime (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M5):
// the two whole paths a person uses. A question asked on a quiet machine reaches the hub and is pushed (its Acceptance,
// clauses 3 and 8), and a Send pressed in the page while the machine is off is applied once, a kill included (clause 9).
// Built `mawsd` daemons with `MAWS_QUESTION_STORE=1`, enrolled and listed on desk-hub's Worker in Miniflare with the
// hosted store on (miniflare-hub.ts), each with a sminos home seeded from the pinned set and the scripted sminos behind it
// (question-machine.ts, over FV2's machine: its sheet verbs the stand-in door, its side of RL10 the members the suite
// holds), and the store's scripted member in front (apps/desk-hub/test/support/store-member.ts), which reads through the
// store's member routes and presses as the hosted page does. "The bytes uploaded" are every body a daemon sent under
// `/machine/store/`, captured at its proxy. "Off" is the daemon stopped; "killed" is its process ended between the door's
// append and its print, at the door's barrier. "The step" is the suite's. A push is read as its subscription decrypts it,
// by road: the store's subscription of the owner's browser, and the older road's of the owner's phone.
// Skipped without a build, as the endpoint's process scene is; class 1a builds first.
//
// The other clauses are held on the hub's double (question-sync.test.ts, question-press.test.ts, notify-cause.test.ts) and,
// for what the hub pushes, in apps/desk-hub/test/store-push.test.ts and store-waiting.test.ts.
//
// H5's M6 (its acceptance 14): the hub reads a status's `waits`, so each push to the owner carries `waiting`, the sum of
// what the `question` lists of the owner's machines say; each case's machines leave the org at its end, as an admin
// retires a machine, so the count a later case reads is its own machines' alone.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { keyId, storeFilePath, storeIndexPath, storeRecordsPath, type Hex64, type PressFate, type StoreIndex, type StoreIndexKind, type StoreRead } from 'org-protocol';
import { afterAll, afterEach, beforeAll, describe, expect, it, onTestFailed, vi } from 'vitest';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetQuestion } from '@shared/sheet/model';
import type { QuestionBody } from '@shared/sheet/store';
import type { LocalHub } from '../../apps/desk-hub/test/support/local';
import { decrypt, userAgent, type UserAgent } from '../../apps/desk-hub/test/support/push';
import { TestOrg } from '../../apps/desk-hub/test/support/rl1';
import { StoreMember } from '../../apps/desk-hub/test/support/store-member';
import { readLock } from '../../src/engine-host/supervisor-files';
import { delivered, fixtureSession, SHEET_FIXTURES, type StoredState } from '../support/sheet-records';
import { MAWSD, sleep, until, writeFakeTailnet, type HeldMember } from './fleet-machine';
import { startMiniflareHub } from './miniflare-hub';
import { acceptedLine, askedAll, QuestionMachine, storedQuestion, type QuestionMachineOptions } from './question-machine';

vi.setConfig({ testTimeout: 6 * 60_000, hookTimeout: 180_000 });

const KIND = 'question';
const AT = '2026-12-05T11:00:00.000Z';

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
/** The pushes from `from` on, once the uploads settled and a beat more passed for a push still on its way. */
async function settledPushes(q: QuestionMachine, from: number): Promise<Pushed[]> {
  await settled(q);
  await sleep(1_000);
  return pushesOf(q, from);
}
/** A notice's push to the owner's store subscription; `waiting` the owner's count it carries (H5's M6). */
const notice = (q: QuestionMachine, record: string, id: string, line: string, waiting: number, keeper: string): Pushed => ({
  to: 'store',
  payload: { v: 1, store: 'notice', machine: q.ref, name: q.fleet.name, kind: KIND, record, notice: id, line, session: keeper, waiting },
});
/** The `question` lists machine `q` sent, in order. */
const questionLists = (q: QuestionMachine) =>
  q.proxy.bodies
    .filter((b) => b.path === '/machine/store/list')
    .map((b) => JSON.parse(b.body) as { kind: string; status: Record<string, unknown> })
    .filter((l) => l.kind === KIND);

/** The last thing the daemon's log says of the spine is that it was released. */
const spineCold = (q: QuestionMachine) => q.log().split('\n').filter((line) => /\[spine\] (loading|released)/.test(line)).at(-1)?.includes('[spine] released') === true;

// --- presses ------------------------------------------------------------------------------------------------------

/** An answer to question `n` of `sheet` as the page drew it: bound to its revision and digest now. */
async function answer(q: QuestionMachine, sheet: string, n: number, fields: Record<string, unknown> = {}): Promise<Record<string, unknown> & { key: string; id: string }> {
  const question = (await q.model(sheet)).open.find((x) => x.id === `q${n}`)!;
  return { v: 1, key: `desk-${crypto.randomUUID()}`, kind: 'answer', id: question.id, revision: question.revision, text: `answer ${n}`, bound: { id: question.id, revision: question.revision, digest: await questionDigest(question) }, ...fields };
}

/** A press of kind `question` on `record`, signed by `member`'s browser and sent as the hosted page sends it; its key. */
async function press(member: StoreMember, q: QuestionMachine, record: string, lines: Array<Record<string, unknown>>): Promise<string> {
  const signed = await member.press('browser', q.ref, { kind: KIND, record, bound: null, bytes: [], lines: lines as never });
  const sent = await member.send('browser', signed);
  if (sent.status !== 201) throw new Error(`the press: ${sent.status} ${JSON.stringify(sent.body)}`);
  return signed.key;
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
});
