// The hosted store's `question` kind syncing (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, M3;
// acceptance 3 to 7 on H2's double of the hub, and M3's "What it proves"): the store's engine as the endpoint builds it,
// over a real state directory, given the kind over the stand-ins of question-support.ts (the endpoint's records and
// mawsd's source over a scratch sminos home seeded from the pinned set). "The hub holds" is read from the double; "the
// bytes uploaded" are every list and records body the machine sent it and every file it holds, searched for literal
// strings, each search shown first to find its strings in a control.
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isStoreNotice, type StoreRecord } from 'org-protocol';
import { questionDigest } from '@shared/sheet/bind';
import { SheetModelSchema, type SheetModel } from '@shared/sheet/model';
import { privateNoticeId, type QuestionBody } from '@shared/sheet/store';
import { Notifier } from '../../src/endpoint/notify';
import { QuestionKind } from '../../src/endpoint/question/kind';
import { secretIn } from '../../src/endpoint/question/secret';
import { EndpointState } from '../../src/endpoint/state/store';
import { readRecord } from '../../src/services/sheet/reader';
import { asked, closedAnswered, fixtureSession, revised, rewriteState, seedRecord, withdrawn, type StoredState } from '../support/sheet-records';
import { OTHER, OWNER, type FakeMember } from './fleet-support';
import { QuestionRecordsFake, SheetSourceFake } from './question-support';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const KIND = 'question';
const S = fixtureSession('references'); // two open questions, the first with three references
const A = fixtureSession('answer-applied'); // two open questions, no reference
const P = '5eed0000-0000-4000-8000-0000000000f1'; // a session seeded as a copy of a fixture's record
const AT = '2026-12-05T10:00:00.000Z';
const K = '5eed0000-0000-4000-8000-0000000000d1'; // a keeper that is not the record's storage session
const keptBy = (session: string) => (state: StoredState): StoredState => ({ ...state, keeper: session, keeperGen: 1 });
/** The owners each record a records call carried was sent to. */
const audiences = (hub: StoreHub) => hub.calls('records').flatMap((c) => ((c.body as { records?: StoreRecord[] } | null)?.records ?? []).map((r) => (r.envelope.whose as { owners: string[] }).owners));

const keeper = (session: string, fields: Partial<FakeMember> = {}): FakeMember => ({ session, alias: `seat-${session.slice(-2)}`, project: 'work', lane: 'A', state: 'idle', owners: ['@machine'], ...fields });

type MachineOptions = { hub?: StoreHub; stateDir?: string; home?: string; ref?: string };

/** One machine: its state enrolled, the hub's double, a sminos home and the stand-ins; `start` is one daemon over that state. */
async function machine(options: MachineOptions = {}) {
  const dirs = scratch(cleanups as Array<() => void>, 'maws-question-');
  const stateDir = options.stateDir ?? join(dirs, 'endpoint');
  if (options.stateDir === undefined) await enrolledState(stateDir, { ...ENROLLED, ...(options.ref === undefined ? {} : { ref: options.ref }) });
  const home = options.home ?? join(dirs, 'sminos');
  fs.mkdirSync(home, { recursive: true });
  const hub = options.hub ?? new StoreHub();
  const records = new QuestionRecordsFake();
  const source = new SheetSourceFake(home);
  /** `gate`: where set, the next owner lookup awaits it (a head read still pending), and takes it, so one lookup alone is held. */
  const owners: { value: string[]; stands: boolean; gate: Promise<void> | null } = { value: [OWNER], stands: true, gate: null };
  /** H5 (MS14): whether the hub on the present link reads `waits`; a suite that moves it calls `kind.hubMoved()`. */
  const hubReads = { waits: false };
  const lines: string[] = [];
  const start = (on = true, projection?: number) => {
    let d: ReturnType<typeof daemon> | null = null;
    const kind = new QuestionKind({
      source,
      on,
      records,
      machineOwners: () => {
        const at = owners.value;
        const gate = owners.gate;
        owners.gate = null;
        return { owners: (gate ?? Promise.resolve()).then(() => at), stands: () => owners.stands && owners.value === at };
      },
      secret: secretIn(() => d?.state.current ?? null, (line) => void lines.push(line)),
      bindings: { ready: () => false, record: () => null },
      deviceClass: () => null,
      hubReads: () => hubReads.waits,
      log: (line) => void lines.push(line),
      ...(projection === undefined ? {} : { projection }),
    });
    d = daemon(stateDir, hub, [kind.kind]);
    const stop = async () => d!.stop();
    cleanups.push(stop);
    return { d, kind, stop };
  };
  return { stateDir, home, hub, records, source, owners, hubReads, lines, start };
}
type Machine = Awaited<ReturnType<typeof machine>>;

const held = (hub: StoreHub) => hub.records(KIND).map((r) => r.record);
const heldOf = (hub: StoreHub, id: string) => held(hub).find((r) => r.envelope.id === id);
const bodyOf = (record: StoreRecord | undefined) => record?.body as Extract<QuestionBody, { items: unknown }>;
/** Every list and records body the machine sent, and every file the hub holds, as one text. */
const uploaded = (hub: StoreHub) => JSON.stringify(hub.seen.filter((s) => s.call === 'list' || s.call === 'records').map((s) => s.body)) + [...hub.files.values()].map((b) => b.toString('latin1')).join('');
const modelOf = async (home: string, session: string): Promise<SheetModel> => {
  const read = await readRecord(home, session);
  if (read === null || !('model' in read)) throw new Error('no model');
  return SheetModelSchema.parse(read.model);
};
const lists = (hub: StoreHub) => hub.calls('list').length;
/** The entries of the last list taken of the kind (a whole list's). */
const entries = (hub: StoreHub) => {
  const list = hub.list(KIND);
  return list?.form === 'whole' ? list.entries : [];
};

/** A machine synced once with `seed` done to its home and records: its daemon linked and connected. */
async function synced(m: Machine, what = 'the first list') {
  const started = m.start();
  m.records.link();
  started.d.connect();
  await until(() => m.hub.list(KIND) !== null, what);
  await started.d.idle();
  return started;
}

describe('acceptance 3: a question on a quiet machine reaches the hub', () => {
  it('sends the sheet under its storage session, whose the keeper’s owners, its body, a digest under each question, its files and its notice', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d } = await synced(m);
    await until(() => heldOf(m.hub, S) !== undefined && m.hub.records(KIND)[0]!.whole, 'the record whole');
    const record = heldOf(m.hub, S)!;
    expect(record.envelope.whose).toEqual({ of: 'session', session: S, project: 'work', owners: [OWNER] });
    expect(record.envelope.notice).toEqual({ id: 'q2', line: 'Migration' });
    expect(record.envelope.lapses).toBeNull();
    const model = await modelOf(m.home, S);
    const body = bodyOf(record);
    expect(body.items.filter((i) => i.part === 'open').map((i) => (i.part === 'open' ? i.question.id : ''))).toEqual(['q1', 'q2']);
    expect(body.digests).toEqual({ q1: await questionDigest(model.open[0]!), q2: await questionDigest(model.open[1]!) });
    // each reference's body, by the hash the record keeps it under, with the captured bytes
    expect(record.envelope.bytes.map((b) => b.sha256).sort()).toEqual([...new Set(model.open[0]!.references.map((r) => r.sha256))].sort());
    for (const reference of model.open[0]!.references) {
      const bytes = m.hub.files.get(reference.sha256)!;
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(reference.sha256);
      expect(bytes.equals(fs.readFileSync(join(m.home, 'sheet', S, 'refs', reference.sha256)))).toBe(true);
    }
    expect(m.hub.list(KIND)!.status).toEqual({ on: true, readOnly: false, set: 4, private: [] }); // M4: the door's set, read of the scripted door
    await d.idle();
    // one read for the question, which is one load of the spine as an event (the seam's suite holds a read to one load)
    expect(m.source.reads).toBe(1);
  });
});

describe('acceptance 4 on the double: the notice names the newest question asked', () => {
  it('rises with a new ask, stays for a rewrite, and stays the newest asked when the newest is answered at the Mac', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d } = await synced(m);
    expect(heldOf(m.hub, S)!.envelope.notice?.id).toBe('q2');
    rewriteState(m.home, S, asked('A third?', AT, 'call-3'));
    m.source.changed();
    await until(() => heldOf(m.hub, S)?.envelope.notice?.id === 'q3', 'the new ask announced');
    const digestBefore = bodyOf(heldOf(m.hub, S)).digests.q3;
    rewriteState(m.home, S, revised('q3', 'The third, in other words?'));
    m.source.changed();
    await until(() => bodyOf(heldOf(m.hub, S)).digests.q3 !== digestBefore, 'the rewrite sent');
    expect(heldOf(m.hub, S)!.envelope.notice?.id).toBe('q3');
    rewriteState(m.home, S, closedAnswered('q3', [], 'maws-00000003', AT));
    m.source.changed();
    await until(() => heldOf(m.hub, S)?.envelope.notice?.line === 'Migration', 'the older one the newest waiting');
    expect(heldOf(m.hub, S)!.envelope.notice?.id).toBe('q3');
    await d.idle();
  });
});

describe('acceptance 5 on the double: the older frame’s cause follows the engine’s word', () => {
  it('says `question` only once a list of the kind sent on the present link was answered, and not after the link ends', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d } = m.start();
    const frames: Array<{ cause?: string }> = [];
    const notifier = new Notifier({ send: (frame) => (frames.push(frame), frames.length), listed: () => ({ project: 'work' }), store: { read: () => ({}), write: () => {} }, sheets: { read: () => null, write: () => {} }, storeSyncs: (kind) => d.engine.syncs(kind), log: () => {} });
    notifier.sheetSet(new Set());
    const list = m.hub.hold('list', KIND);
    m.records.link();
    d.connect();
    await list.reached;
    notifier.sheet(S, S, ['q1'], ['q1'], 's1'); // before the list's answer
    list.release();
    await until(() => d.engine.syncs(KIND), 'the list answered');
    notifier.sheet(S, S, ['q1', 'q2'], ['q1', 'q2'], 's2');
    d.drop();
    notifier.sheet(S, S, ['q1', 'q2', 'q3'], ['q1', 'q2', 'q3'], 's3');
    expect(frames.map((f) => f.cause ?? null)).toEqual([null, 'question', null]);
  });
});

describe('acceptance 5 on the double: a question asked while the link was down', () => {
  it('goes in the older frame at the welcome with no cause, before the new link’s list is answered, after the hub’s baseline', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d } = await synced(m);
    expect(d.engine.syncs(KIND)).toBe(true);
    // the older road's notifier over the same link, its sheets past their baseline with the sheet's two questions counted
    const frames: Array<{ kind: string; pending: number; cause?: string }> = [];
    let up = true;
    const notifier = new Notifier({ send: (frame) => (up ? (frames.push(frame), frames.length) : false), listed: () => ({ project: 'work' }), store: { read: () => ({}), write: () => {} }, sheets: { read: () => null, write: () => {} }, storeSyncs: (kind) => d.engine.syncs(kind), log: () => {} });
    notifier.sheet(S, S, ['q1', 'q2'], ['q1', 'q2'], 's1');
    notifier.sheetSet(new Set([S]));
    notifier.confirmed(frames.length);
    frames.length = 0;
    // the link down: a third question asked, which no frame carries yet
    d.drop();
    notifier.ended();
    up = false;
    expect(d.engine.syncs(KIND)).toBe(false);
    rewriteState(m.home, S, asked('A third?', AT, 'call-3'));
    notifier.sheet(S, S, ['q1', 'q2', 'q3'], ['q1', 'q2', 'q3'], 's2');
    expect(frames).toEqual([]);
    // the link back: the new link's list held unanswered at the hub while the welcome tells what was owed
    const list = m.hub.hold('list', KIND);
    up = true;
    d.connect();
    await list.reached;
    notifier.welcome();
    expect(frames).toEqual([{ t: 'notify', session: S, project: 'work', kind: 'waiting', pending: 3 }]);
    list.release();
    await until(() => d.engine.syncs(KIND) && heldOf(m.hub, S)?.envelope.notice?.id === 'q3', 'the list answered, the question on the copy');
    await d.idle();
  });
});

describe('acceptance 6 on the double: nothing of a private session leaves', () => {
  const strings = async (home: string, session: string) => {
    const model = await modelOf(home, session);
    const q = model.open[0]!;
    return [session, q.question, q.header!, ...q.references.map((r) => r.sha256)];
  };

  it('sends no id, text, header or hash of it, and counts its waiting questions under a keyed id; the same search finds them in a public control', async () => {
    // the record kept by a session that is not its storage session, so the search tells either id leaking
    const control = await machine();
    seedRecord(control.home, 'references', 'before', undefined, keptBy(K));
    control.records.put(keeper(K));
    await synced(control);
    await until(() => control.hub.records(KIND)[0]?.whole === true, 'the control whole');
    for (const text of [K, ...(await strings(control.home, S))]) expect(uploaded(control.hub), text).toContain(text);

    const m = await machine();
    seedRecord(m.home, 'references', 'before', undefined, keptBy(K));
    m.records.put(keeper(K, { access: 'private' }));
    await synced(m);
    const sent = uploaded(m.hub);
    for (const text of [K, ...(await strings(m.home, S))]) expect(sent, text).not.toContain(text);
    const secret = EndpointState.open(m.stateDir).questionSecret(EndpointState.open(m.stateDir).storeOf()!)!;
    const id = privateNoticeId(secret, S, 'q2');
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER], count: 2, notices: [id] }]);
    const unkeyed = createHash('sha256').update(`${S}\nq2`).digest('hex').slice(0, 32);
    expect(sent).not.toContain(unkeyed);
    expect(held(m.hub)).toEqual([]);
  });

  it('takes a session that turns private off the hub at the next sync, and neither sends nor counts a sheet whose keeper it holds no record of', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    seedRecord(m.home, 'answer-applied');
    m.records.put(keeper(S));
    await synced(m);
    expect(held(m.hub).map((r) => r.envelope.id)).toEqual([S]); // A's keeper is held nowhere
    m.records.put(keeper(S, { access: 'private' }));
    await until(() => held(m.hub).length === 0, 'the record gone from the copy');
    expect(m.hub.list(KIND)!.status.private).toMatchObject([{ owners: [OWNER], count: 2 }]);
  });

  it('counts two private sheets of one owner set as their waiting questions, with an id for each; the same ids after a restart; another under another enrollment', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    seedRecord(m.home, 'answer-applied', 'before', undefined, asked('A third?', AT, 'call-3'));
    m.records.put(keeper(S, { access: 'private' }));
    m.records.put(keeper(A, { access: 'private' }));
    const first = await synced(m);
    const state = EndpointState.open(m.stateDir);
    const secret = state.questionSecret(state.storeOf()!)!;
    const ids = [privateNoticeId(secret, S, 'q2'), privateNoticeId(secret, A, 'q3')].sort();
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER], count: 5, notices: ids }]);
    for (const id of ids) {
      expect(id).not.toBe(createHash('sha256').update(`${S}\nq2`).digest('hex').slice(0, 32));
      expect(id).not.toBe(createHash('sha256').update(`${A}\nq3`).digest('hex').slice(0, 32));
    }
    await first.stop();
    // a restart under a moved stamp (another session came) reads again and finds the same ids
    m.records.put(keeper(P, { owners: [OTHER] }));
    const reads = m.source.reads;
    const second = m.start();
    m.records.link();
    second.d.connect();
    await until(() => m.source.reads > reads && lists(m.hub) >= 2, 'a read after the restart');
    await second.d.idle();
    expect(m.hub.list(KIND)!.status.private[0]!.notices).toEqual(ids);
    await second.stop();
    // the same sheets under another enrollment: another secret, other ids
    const other = await machine({ home: m.home, ref: 'mref-store-other01' });
    other.records.put(keeper(S, { access: 'private' }));
    other.records.put(keeper(A, { access: 'private' }));
    await synced(other);
    const notices = other.hub.list(KIND)!.status.private[0]!.notices;
    expect(notices).toHaveLength(2);
    expect(notices.some((id) => ids.includes(id))).toBe(false);
  });

  it('keeps a private sheet’s id while its only waiting question has an answer queued and another sheet keeps the count above zero', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    seedRecord(m.home, 'answer-applied', 'before', undefined, withdrawn('q2', AT));
    m.records.put(keeper(S, { access: 'private' }));
    m.records.put(keeper(A, { access: 'private' }));
    const { d } = await synced(m);
    const state = EndpointState.open(m.stateDir);
    const idOfA = privateNoticeId(state.questionSecret(state.storeOf()!)!, A, 'q2');
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER], count: 3, notices: expect.arrayContaining([idOfA]) }]);
    fs.appendFileSync(join(m.home, 'sheet', A, 'inbox.jsonl'), `${JSON.stringify({ v: 1, key: 'page-0000q001', kind: 'answer', id: 'q1', revision: 1, picks: ['OAuth'], text: '', images: [], by: 'page', at: AT })}\n`);
    m.source.changed();
    await until(() => m.hub.list(KIND)!.status.private[0]?.count === 2, 'the queued answer counted out');
    expect(m.hub.list(KIND)!.status.private[0]!.notices).toContain(idOfA);
    await d.idle();
  });
});

describe('acceptance 7 on the double: an answered question leaves, and a calm sheet leaves', () => {
  it('drops a question answered and delivered at the Mac from the items, and the record once nothing is left to act on', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    await synced(m);
    rewriteState(m.home, S, closedAnswered('q2', [], 'maws-00000002', AT));
    m.source.changed();
    await until(() => bodyOf(heldOf(m.hub, S)).items.every((i) => i.part !== 'open' || i.question.id !== 'q2'), 'q2 out of the items');
    rewriteState(m.home, S, closedAnswered('q1', ['Yes'], 'maws-00000001', AT));
    m.source.changed();
    await until(() => held(m.hub).length === 0 && entries(m.hub).length === 0, 'the calm sheet gone');
  });
});

describe('M3: a restart, a restatement, and a read bound to its stamp', () => {
  it('sends its list on a new link with no read where nothing moved, after a restart over the same state', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const first = await synced(m);
    await until(() => m.hub.records(KIND)[0]?.whole === true, 'whole');
    await first.d.idle();
    await first.stop();
    const reads = m.source.reads;
    const before = lists(m.hub);
    const second = m.start();
    second.d.connect();
    await until(() => lists(m.hub) > before, 'the list on the new link');
    await second.d.idle();
    expect(m.source.reads).toBe(reads);
  });

  it('answers no stamp and makes no read while sminos restates', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d, kind } = await synced(m);
    m.records.tell('opened');
    const reads = m.source.reads;
    expect(await kind.stamp()).toBeNull();
    expect(await kind.read()).toBeNull();
    m.source.changed();
    await sleep(100);
    await d.idle();
    expect(m.source.reads).toBe(reads);
    m.records.tell('done');
    expect(await kind.stamp()).not.toBeNull();
  });

  it('leaves out a session that turns private between the source’s read and the step that makes the records', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    let open!: () => void;
    m.source.gate = new Promise<void>((resolve) => (open = resolve));
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.source.reads === 1, 'the read begun');
    await sleep(20);
    m.records.put(keeper(S, { access: 'private' }));
    m.source.gate = null;
    open();
    await until(() => m.hub.list(KIND)?.status.private.length === 1, 'the private count');
    await d.idle();
    expect(JSON.stringify(m.hub.calls('records').map((c) => c.body))).not.toContain(S);
  });

  it('makes a read null where the session was private at its stamp and public in its step, so nothing of it goes when it is private again, the list’s first send failing', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S, { access: 'private' }));
    const { d } = await synced(m);
    let open!: () => void;
    m.source.gate = new Promise<void>((resolve) => (open = resolve));
    const reads = m.source.reads;
    rewriteState(m.home, S, asked('A third?', AT, 'call-3'));
    m.source.changed(); // a pass: its stamp while private, its read held
    await until(() => m.source.reads > reads, 'the read begun');
    await sleep(20);
    m.records.members.set(S, keeper(S)); // public, with no telling: nothing asks for another pass
    // the list's next send fails: a read that had made records would be kept for the stamp and sent again from it
    m.hub.fault('list', 'fail');
    m.source.gate = null;
    const failed = d.lines.length;
    const listed = lists(m.hub);
    open();
    // the step finds the membership its stamp was not made from and gives nothing (where it did not, its list went and
    // failed); either way the next try waits its backoff, and the session is private again before it
    await until(() => d.lines.slice(failed).some((line) => line.includes('its read gave nothing')) || lists(m.hub) > listed, 'the pass ended');
    const answered = m.hub.calls('list').filter((c) => c.status === 200).length;
    m.records.members.set(S, keeper(S, { access: 'private' })); // private again before anything could go
    await until(() => m.hub.calls('list').filter((c) => c.status === 200).length > answered, 'the next list taken');
    await d.idle();
    expect(JSON.stringify(m.hub.calls('records').map((c) => c.body))).not.toContain(S);
    expect(held(m.hub)).toEqual([]);
  });

  it('binds a new link’s read to its own stamp call, whatever a stamp call of the link before does when it is released during that read', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S, { access: 'private' }));
    // the first link's first stamp call is held at its owner lookup
    let releaseOld!: () => void;
    m.owners.gate = new Promise<void>((resolve) => (releaseOld = resolve));
    const { d } = m.start();
    m.records.link();
    d.connect();
    await sleep(50);
    expect(m.hub.calls('list')).toEqual([]); // the pass waits on its stamp
    // the link ends and a new one comes; its pass stamps while the session is private, and its read is held
    let openRead!: () => void;
    m.source.gate = new Promise<void>((resolve) => (openRead = resolve));
    d.drop();
    d.connect();
    await until(() => m.source.reads === 1, 'the new link’s read begun');
    // public, with no telling; the old call is released now, and computes its membership from the session public
    m.records.members.set(S, keeper(S));
    releaseOld();
    await sleep(20);
    // the read's step: public, where its own stamp call took private
    m.hub.fault('list', 'fail');
    const failed = d.lines.length;
    const listed = lists(m.hub);
    m.source.gate = null;
    openRead();
    await until(() => d.lines.slice(failed).some((line) => line.includes('its read gave nothing')) || lists(m.hub) > listed, 'the pass ended');
    expect(d.lines.slice(failed).some((line) => line.includes('its read gave nothing'))).toBe(true);
    m.records.members.set(S, keeper(S, { access: 'private' })); // private again: the stamp the new link's pass was made under
    await until(() => m.hub.list(KIND)?.status.private[0]?.count === 2, 'the next pass, private');
    await d.idle();
    expect(JSON.stringify(m.hub.calls('records').map((c) => c.body))).not.toContain(S);
    expect(JSON.stringify(m.hub.calls('list').map((c) => c.body))).not.toContain(S);
    expect(held(m.hub)).toEqual([]);
  });

  it('makes a read null where the head moved between the owners’ read and the step', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    let open!: () => void;
    m.source.gate = new Promise<void>((resolve) => (open = resolve));
    const { d, kind } = m.start();
    m.records.link();
    expect(await kind.stamp()).not.toBeNull();
    const read = kind.read();
    await until(() => m.source.reads === 1, 'the read begun');
    m.owners.stands = false;
    open();
    expect(await read).toBeNull();
    m.owners.stands = true;
    m.source.gate = null;
    d.connect();
    await until(() => heldOf(m.hub, S) !== undefined, 'sent once the head stands');
  });

  it('answers no stamp where the head moved while it stamped, so the records a list was read for do not go to the owners it narrowed', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const list = m.hub.hold('list', KIND);
    const { d, kind } = m.start();
    m.records.link();
    d.connect();
    await list.reached; // the read made and its list sent; the hub wants the record
    let releaseStamp!: () => void;
    m.source.stampGate = new Promise<void>((resolve) => (releaseStamp = resolve));
    const stamping = new Promise<void>((resolve) => (m.source.onStampHeld = resolve));
    list.release();
    await stamping; // the stamp asked before the records: the owners read under the head as it stood, its disk stats pending
    m.owners.value = [OTHER]; // the head moved: the machine's owners, which the keeper's `@machine` resolves to, are another member
    kind.headMoved();
    releaseStamp();
    await until(() => audiences(m.hub).some((owners) => owners[0] === OTHER), 'the record sent to the owners the head names now');
    await d.idle();
    expect(audiences(m.hub)).not.toContainEqual([OWNER]);
  });

  it('makes a read null where a sheet’s keeper moved after the source read it, so no list names the sheet as it was read', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    m.records.put(keeper(K, { access: 'private' }));
    let open!: () => void;
    m.source.gate = new Promise<void>((resolve) => (open = resolve));
    const gated = new Promise<void>((resolve) => (m.source.onGated = resolve));
    const { d } = m.start();
    m.records.link();
    d.connect();
    await gated; // the first read has read the record kept by S, public
    rewriteState(m.home, S, keptBy(K)); // the conversation moved to a private session
    m.source.gate = null;
    open();
    m.source.changed(); // the watch tells of the move
    await until(() => m.hub.list(KIND)?.status.private[0]?.count === 2, 'a list after the move');
    await d.idle();
    expect(JSON.stringify(m.hub.calls('list').map((c) => c.body))).not.toContain(S);
    expect(JSON.stringify(m.hub.calls('records').map((c) => c.body))).not.toContain(S);
    expect(held(m.hub)).toEqual([]);
  });
});

describe('M3: a root that cannot be listed, and a record that cannot be paired', () => {
  it('sends no list for a root that is no directory, keeps the copy for one replaced by a file after a sync, and sends an empty list for a root never made', async () => {
    const never = await machine();
    never.records.put(keeper(S));
    await synced(never, 'an empty list');
    expect(entries(never.hub)).toEqual([]);

    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d } = await synced(m);
    const root = join(m.home, 'sheet');
    fs.renameSync(root, join(m.home, 'sheet-moved'));
    fs.writeFileSync(root, 'not a directory');
    const before = lists(m.hub);
    m.source.changed();
    await sleep(200);
    await d.idle();
    expect(lists(m.hub)).toBe(before);
    expect(heldOf(m.hub, S)).toBeDefined();

    const file = await machine();
    fs.writeFileSync(join(file.home, 'sheet'), 'not a directory');
    file.records.put(keeper(S));
    const started = file.start();
    file.records.link();
    started.d.connect();
    await sleep(200);
    await started.d.idle();
    expect(file.hub.list(KIND)).toBeNull();
  });

  it('sends no list while a record cannot be paired, and the copy stands', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d } = await synced(m);
    m.source.busy.add(S);
    rewriteState(m.home, S, asked('A third?', AT, 'call-3'));
    const before = lists(m.hub);
    m.source.changed();
    await sleep(200);
    expect(lists(m.hub)).toBe(before);
    expect(heldOf(m.hub, S)!.envelope.notice?.id).toBe('q2');
    m.source.busy.clear();
    await until(() => heldOf(m.hub, S)?.envelope.notice?.id === 'q3', 'sent once it pairs');
    await d.idle();
  });
});

describe('M3: what a record holds', () => {
  it('sends a fallen-back record with its not-delivered outcomes and their `at`, and the successor nowhere in the bytes uploaded', async () => {
    const m = await machine();
    const session = fixtureSession('fallback-asked');
    seedRecord(m.home, 'fallback-asked', 'after');
    const model = await modelOf(m.home, session);
    const successor = model.fallback!.successor;
    m.records.put(keeper(session));
    await synced(m);
    const body = bodyOf(heldOf(m.hub, session));
    expect(body.fellBack).toBe(true);
    const outcomes = body.items.flatMap((i) => (i.part === 'pending' ? [i.outcome] : []));
    expect(outcomes.map((o) => o.notDelivered?.at)).toEqual(model.pending.map((o) => o.notDelivered!.at));
    expect(uploaded(m.hub)).not.toContain(successor);
    expect(JSON.stringify(model)).toContain(successor); // the control: the record names it
  });

  it('sends a line the envelope takes for an empty header and text, and for a long one outside the basic plane, beside an ordinary sheet', async () => {
    const m = await machine();
    const blank = '5eed0000-0000-4000-8000-0000000000b1';
    const long = '5eed0000-0000-4000-8000-0000000000b2';
    const edit = (header: string, question: string) => (state: StoredState): StoredState => ({ ...state, questions: state.questions.map((q) => ({ ...q, header, question })) });
    seedRecord(m.home, 'answer-applied', 'before', blank, edit('', ''));
    seedRecord(m.home, 'answer-applied', 'before', long, edit('\u{1F600}'.repeat(300), 'text'));
    seedRecord(m.home, 'references');
    for (const session of [blank, long, S]) m.records.put(keeper(session));
    await synced(m);
    expect(held(m.hub)).toHaveLength(3);
    expect(heldOf(m.hub, blank)!.envelope.notice).toEqual({ id: 'q2', line: 'Question' });
    expect(heldOf(m.hub, long)!.envelope.notice!.line).toBe('\u{1F600}'.repeat(120));
    for (const record of held(m.hub)) expect(isStoreNotice(record.envelope.notice)).toBe(true);
  });

  it('names 64 of seventy distinct references’ files, and lists all seventy', async () => {
    const m = await machine();
    seedRecord(m.home, 'references', 'before', P, (state) => {
      fs.mkdirSync(join(m.home, 'sheet', `${P}.seed`, 'refs'), { recursive: true });
      const references = Array.from({ length: 70 }, (_, i) => {
        const data = `reference ${i}\n`;
        const sha256 = createHash('sha256').update(data).digest('hex');
        fs.writeFileSync(join(m.home, 'sheet', `${P}.seed`, 'refs', sha256), data);
        return { path: `f${i}.txt`, abs: `/scratch/f${i}.txt`, sha256, bytes: data.length, size: data.length, mtimeMs: 0, kind: 'text', startLine: 1, numLines: 1, totalLines: 1 };
      });
      return { ...state, questions: state.questions.map((q, i) => (i === 0 ? { ...q, references } : q)) };
    });
    m.records.put(keeper(P));
    await synced(m);
    await until(() => m.hub.records(KIND)[0]?.whole === true, 'every named file sent');
    const record = heldOf(m.hub, P)!;
    expect(record.envelope.bytes).toHaveLength(64);
    const open = bodyOf(record).items.find((i) => i.part === 'open');
    expect(open?.part === 'open' && open.question.references).toHaveLength(70);
    expect([...m.hub.files.keys()].sort()).toEqual(record.envelope.bytes.map((b) => b.sha256).sort());
  });

  it('sends a record it cannot read as that alone where its state names its keeper, and none that names no keeper', async () => {
    const m = await machine();
    const named = '5eed0000-0000-4000-8000-0000000000c1';
    const nameless = '5eed0000-0000-4000-8000-0000000000c2';
    seedRecord(m.home, 'references', 'before', named, (state) => ({ ...state, questions: 'not a list' }) as unknown as StoredState);
    seedRecord(m.home, 'references', 'before', nameless, (state) => ({ ...state, v: 2 }));
    m.records.put(keeper(named));
    m.records.put(keeper(nameless));
    await synced(m);
    expect(held(m.hub).map((r) => r.envelope.id)).toEqual([named]);
    expect(heldOf(m.hub, named)!.body).toEqual({ v: 1, session: named, keeper: named, keeperGen: 0, unreadable: true });
    expect(heldOf(m.hub, named)!.envelope.bytes).toEqual([]);
    expect(heldOf(m.hub, named)!.envelope.notice).toBeUndefined();
  });

  it('orders sheets with a notice first, each group by storage session', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    seedRecord(m.home, 'answer-applied');
    fs.appendFileSync(join(m.home, 'sheet', A, 'inbox.jsonl'), ['q1', 'q2'].map((id, i) => `${JSON.stringify({ v: 1, key: `page-0000a00${i}`, kind: 'answer', id, revision: 1, picks: [], text: 'x', images: [], by: 'page', at: AT })}\n`).join(''));
    m.records.put(keeper(S));
    m.records.put(keeper(A));
    await synced(m);
    // A sorts before S, and has nothing waiting: it goes after
    expect(entries(m.hub).map((e) => e.id)).toEqual([S, A]);
  });

  it('sends the body a raised projection makes, read anew, over the one a daemon synced before it; under the same projection the copy stands', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const questions = (hub: StoreHub) => (bodyOf(heldOf(hub, S))?.items ?? []).flatMap((i) => (i.part === 'open' ? [i.question.question] : []));
    // the build before made another body of the same record
    const before = 'What the build before made of it';
    m.source.project = (model) => ({ ...model, open: model.open.map((q) => ({ ...q, question: before })) });
    const first = await synced(m);
    await until(() => questions(m.hub).length > 0, 'the first body held');
    expect(questions(m.hub)).toEqual([before, before]);
    await first.stop();
    m.source.project = null;
    // a new build under the same projection: the files have not moved, so its held list stands, and the old body with it
    let reads = m.source.reads;
    const listed = lists(m.hub);
    const same = m.start();
    m.records.link();
    same.d.connect();
    await until(() => lists(m.hub) > listed, 'the list under the same projection');
    await same.d.idle();
    expect(m.source.reads).toBe(reads);
    expect(questions(m.hub)).toEqual([before, before]);
    await same.stop();
    // the raised projection reads anew and sends the body this build makes
    reads = m.source.reads;
    const raised = m.start(true, 2);
    m.records.link();
    raised.d.connect();
    const model = await modelOf(m.home, S);
    await until(() => questions(m.hub)[0] === model.open[0]!.question, 'the body the raised projection makes');
    await raised.d.idle();
    expect(m.source.reads).toBeGreaterThan(reads);
    expect(questions(m.hub)).toEqual(model.open.map((q) => q.question));
  });
});

describe('a kind that is off (QS2’s 0)', () => {
  it('sends an empty list that says so, so the hub drops what it held, and asks the source for nothing', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const first = await synced(m);
    expect(held(m.hub)).toHaveLength(1);
    await first.stop();
    const reads = m.source.reads;
    const stamps = m.source.stampCalls;
    const off = m.start(false);
    off.d.connect();
    await until(() => m.hub.list(KIND)?.status.on === false, 'the list that says off');
    expect(held(m.hub)).toEqual([]);
    expect(m.source.reads).toBe(reads);
    expect(m.source.stampCalls).toBe(stamps);
    expect(await off.kind.kind.admit({} as never)).toEqual({ ok: false, refusal: 'switched-off' });
  });
});

describe('question-secret.json (QS8), kept as store-synced.json is', () => {
  it('is made at first need under the enrollment held, never written under another, and moved aside at an unenrolment', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S)); // public: no secret is needed
    const { d } = await synced(m);
    const path = join(m.stateDir, 'question-secret.json');
    expect(fs.existsSync(path)).toBe(false);
    m.records.put(keeper(S, { access: 'private' }));
    await until(() => fs.existsSync(path), 'the secret made');
    await d.idle();
    expect(fs.statSync(path).mode & 0o077).toBe(0);
    const state = EndpointState.open(m.stateDir);
    const of = state.storeOf()!;
    expect(state.questionSecret(of)).toHaveLength(32);
    expect(state.questionSecret({ ...of, ref: 'mref-store-other01' })).toBeNull();
    expect(() => state.setQuestionSecret({ ...of, ref: 'mref-store-other01' }, new Uint8Array(32))).toThrow(/another enrollment/);
    const { aside } = await state.unenroll(Date.now());
    expect(fs.existsSync(path)).toBe(false);
    expect(fs.existsSync(join(aside, 'question-secret.json'))).toBe(true);
  });

  it('sends no list from the read that makes the secret under a stamp that held none: the first ids go under the stamp that fingerprints it', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S, { access: 'private' }));
    // the first read, once it has read the records, arms a hold on the next owner lookup: the next pass's stamp
    let release!: () => void;
    m.source.gate = Promise.resolve();
    m.source.onGated = () => {
      m.source.onGated = null;
      m.owners.gate = new Promise<void>((resolve) => (release = resolve));
    };
    const { d } = m.start();
    m.records.link();
    d.connect();
    await until(() => m.owners.gate === null && m.source.onGated === null, 'the next pass’s stamp held');
    expect(fs.existsSync(join(m.stateDir, 'question-secret.json'))).toBe(true);
    expect(m.hub.calls('list')).toEqual([]); // nothing went under the stamp that held no secret
    m.source.gate = null;
    release();
    const secret = EndpointState.open(m.stateDir).questionSecret(EndpointState.open(m.stateDir).storeOf()!)!;
    await until(() => m.hub.list(KIND) !== null, 'the first list');
    await d.idle();
    expect(m.hub.calls('list')[0]!.body).toMatchObject({ status: { private: [{ owners: [OWNER], count: 2, notices: [privateNoticeId(secret, S, 'q2')] }] } });
  });

  it('moves the stamp where the secret is lost across a restart that keeps store-synced.json, so the next list carries the new ids', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S, { access: 'private' }));
    const first = await synced(m);
    const secretPath = join(m.stateDir, 'question-secret.json');
    await until(() => fs.existsSync(secretPath), 'the secret made');
    await until(() => m.hub.list(KIND)?.status.private[0]?.notices.length === 1, 'the first id sent');
    await first.d.idle();
    const was = m.hub.list(KIND)!.status.private[0]!.notices[0]!;
    await first.stop();
    expect(fs.existsSync(join(m.stateDir, 'store-synced.json'))).toBe(true);
    fs.rmSync(secretPath); // the secret lost, the held list and its stamp kept
    const second = m.start();
    m.records.link();
    second.d.connect();
    await until(() => fs.existsSync(secretPath), 'a new secret made');
    const secret = EndpointState.open(m.stateDir).questionSecret(EndpointState.open(m.stateDir).storeOf()!)!;
    const now = privateNoticeId(secret, S, 'q2');
    expect(now).not.toBe(was);
    await until(() => m.hub.list(KIND)?.status.private[0]?.notices[0] === now, 'the list under the new secret');
    await second.d.idle();
    expect(m.hub.list(KIND)!.status.private).toEqual([{ owners: [OWNER], count: 2, notices: [now] }]);
  });
});

describe('H5’s M6: the status says what waits, on a link whose hub reads it (acceptance 14)', () => {
  const X = fixtureSession('keeper-chain'); // a record whose conversation moved twice: kept by Z, Y among its former keepers
  const Y = '5eed0000-0000-4000-8000-000000000223';
  const Z = '5eed0000-0000-4000-8000-000000000323';
  const waitsNow = (m: Machine) => m.hub.list(KIND)?.status.waits;
  /** A machine whose hub reads `waits`, synced once. */
  async function reading(seed: (m: Machine) => void) {
    const m = await machine();
    m.hubReads.waits = true;
    seed(m);
    const started = await synced(m);
    return { m, ...started };
  }

  it('counts each owner set’s waiting questions across sent and private sheets, one entry a set', async () => {
    const { m } = await reading((m) => {
      seedRecord(m.home, 'references'); // q1 and q2 wait
      seedRecord(m.home, 'answer-applied'); // q1 and q2 wait, under a private session of the same owners
      seedRecord(m.home, 'references', 'before', P); // two more, for another member
      m.records.put(keeper(S));
      m.records.put(keeper(A, { access: 'private' }));
      m.records.put(keeper(P, { owners: [OTHER] }));
    });
    expect(waitsNow(m)).toEqual([
      { owners: [OWNER], count: 4 },
      { owners: [OTHER], count: 2 },
    ]);
    expect(m.hub.list(KIND)!.status.private).toEqual([expect.objectContaining({ owners: [OWNER], count: 2 })]);
    // a question answered at the Mac leaves the count at the next list
    rewriteState(m.home, S, closedAnswered('q1', [], 'maws-00000001', AT));
    m.source.changed();
    await until(() => waitsNow(m)?.[0]?.count === 3, 'the answered question no longer counted');
  });

  it('leaves out a question with a queued answer and one a queued dismissal hides, and says `[]` where nothing waits', async () => {
    const { m } = await reading((m) => {
      seedRecord(m.home, 'answer-applied');
      const line = (fields: Record<string, unknown>) => `${JSON.stringify({ v: 1, by: 'page', at: AT, ...fields })}\n`;
      fs.appendFileSync(
        join(m.home, 'sheet', A, 'inbox.jsonl'),
        line({ key: 'page-0000d001', kind: 'dismiss', id: 'q1' }) + line({ key: 'page-0000a002', kind: 'answer', id: 'q2', revision: 1, picks: [], text: 'x', images: [] }),
      );
      m.records.put(keeper(A));
    });
    const model = await modelOf(m.home, A);
    expect(model.hidden.map((h) => h.id)).toEqual(['q1']);
    expect(model.open.map((q) => [q.id, q.queued !== undefined])).toEqual([['q2', true]]);
    expect(entries(m.hub).map((e) => e.id)).toEqual([A]); // the sheet is sent: it holds something to act on
    expect(waitsNow(m)).toEqual([]);
  });

  it('counts a record whose conversation moved twice once, under its keeper’s owners, and a stopped session’s question like any other', async () => {
    const { m } = await reading((m) => {
      seedRecord(m.home, 'keeper-chain', 'after');
      m.records.put(keeper(X, { owners: [OTHER] }));
      m.records.put(keeper(Y, { owners: [OTHER] }));
      m.records.put(keeper(Z, { state: 'stopped' }));
    });
    expect((await modelOf(m.home, X)).formerKeepers).toEqual([Y]);
    expect(entries(m.hub).map((e) => e.id)).toEqual([X]);
    expect(waitsNow(m)).toEqual([{ owners: [OWNER], count: 1 }]);
  });

  it('says no `waits` at all with any sheet it cannot read, whoever it would be counted for, and says the count again once it is gone', async () => {
    const named = '5eed0000-0000-4000-8000-0000000000c1';
    const nameless = '5eed0000-0000-4000-8000-0000000000c2';
    const unheld = '5eed0000-0000-4000-8000-0000000000c3';
    const { m } = await reading((m) => {
      seedRecord(m.home, 'references');
      m.records.put(keeper(S));
    });
    const counted = [{ owners: [OWNER], count: 2 }];
    expect(waitsNow(m)).toEqual(counted);
    const notAList = (state: StoredState) => ({ ...state, questions: 'not a list' }) as unknown as StoredState;
    /** From a list that says the count: `make` adds an unreadable sheet, and a new list says no `waits`, S still sent; then it goes, and the count is said again. */
    const phase = async (what: string, make: () => void, storage: string, sent: boolean) => {
      expect(waitsNow(m)).toEqual(counted);
      const before = lists(m.hub);
      make();
      m.source.changed();
      await until(() => lists(m.hub) > before && m.hub.list(KIND)!.status.waits === undefined, `no waits with ${what}`);
      expect(m.hub.list(KIND)!.status).not.toHaveProperty('waits');
      expect(entries(m.hub).map((e) => e.id)).toEqual(sent ? [S, storage] : [S]);
      fs.rmSync(join(m.home, 'sheet', storage), { recursive: true });
      m.source.changed();
      await until(() => JSON.stringify(waitsNow(m)) === JSON.stringify(counted), `the count again once ${what} is gone`);
    };
    await phase('a sheet whose keeper it holds no record of', () => seedRecord(m.home, 'references', 'before', unheld, notAList), unheld, false);
    await phase('a sheet kept by a session it holds', () => {
      seedRecord(m.home, 'references', 'before', named, notAList);
      m.records.put(keeper(named));
    }, named, true);
    await phase('a sheet kept by a private session', () => {
      seedRecord(m.home, 'references', 'before', named, notAList);
      m.records.put(keeper(named, { access: 'private' }));
    }, named, false);
    expect(m.hub.list(KIND)!.status.private).toEqual([]); // an unreadable private sheet is no private count either
    await phase('a sheet that names no keeper', () => seedRecord(m.home, 'references', 'before', nameless, (state) => ({ ...state, v: 2 })), nameless, false);
  });

  it('says once in the log why it leaves `waits` out, again only after a whole read between, and nothing of a sheet’s content', async () => {
    const named = '5eed0000-0000-4000-8000-0000000000c1';
    const { m } = await reading((m) => {
      seedRecord(m.home, 'references');
      seedRecord(m.home, 'references', 'before', named, (state) => ({ ...state, questions: 'not a list', header: 'Secret words' }) as unknown as StoredState);
      m.records.put(keeper(S));
      m.records.put(keeper(named));
    });
    const said = () => m.lines.filter((line) => line.includes('question store says no waits'));
    expect(m.hub.list(KIND)!.status).not.toHaveProperty('waits');
    expect(said()).toEqual([`endpoint: question store says no waits: 1 sheet(s) cannot be read, among them ${named}`]);
    // a second read with the same sheet still unreadable: said no more
    let before = lists(m.hub);
    rewriteState(m.home, S, closedAnswered('q1', [], 'maws-00000001', AT));
    m.source.changed();
    await until(() => lists(m.hub) > before, 'a second list with the sheet still unreadable');
    expect(m.hub.list(KIND)!.status).not.toHaveProperty('waits');
    expect(said()).toHaveLength(1);
    // a whole read between, and the sheet unreadable again: said again
    fs.rmSync(join(m.home, 'sheet', named), { recursive: true });
    m.source.changed();
    await until(() => m.hub.list(KIND)?.status.waits !== undefined, 'a whole read');
    before = lists(m.hub);
    seedRecord(m.home, 'references', 'before', named, (state) => ({ ...state, questions: 'not a list' }) as unknown as StoredState);
    m.source.changed();
    await until(() => lists(m.hub) > before && m.hub.list(KIND)!.status.waits === undefined, 'the sheet unreadable again');
    expect(said()).toHaveLength(2);
    expect(m.lines.join('\n')).not.toContain('Secret words');
  });

  it('on a link whose hub does not read it, says none, in the bytes of before; the stamp differs, and a change of the hub brings a new list', async () => {
    const m = await machine();
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const { d, kind } = await synced(m);
    const statusText = () => JSON.stringify((m.hub.calls('list').at(-1)!.body as { status: unknown }).status);
    expect(statusText()).toBe('{"on":true,"readOnly":false,"set":4,"private":[]}');
    await d.idle();
    const without = await kind.stamp();
    m.hubReads.waits = true;
    const withWaits = await kind.stamp();
    expect(withWaits).not.toBeNull();
    expect(withWaits).not.toBe(without);
    kind.hubMoved();
    await until(() => waitsNow(m) !== undefined, 'the list that says what waits');
    expect(statusText()).toBe(`{"on":true,"readOnly":false,"set":4,"private":[],"waits":[{"owners":["${OWNER}"],"count":2}]}`);
    // the hub's next link reads it no more: the list goes again as before, byte for byte
    m.hubReads.waits = false;
    kind.hubMoved();
    await until(() => waitsNow(m) === undefined, 'the list of before again');
    expect(statusText()).toBe('{"on":true,"readOnly":false,"set":4,"private":[]}');
  });

  it('says no `waits` where the kind is off', async () => {
    const m = await machine();
    m.hubReads.waits = true;
    seedRecord(m.home, 'references');
    m.records.put(keeper(S));
    const off = m.start(false);
    off.d.connect();
    await until(() => m.hub.list(KIND)?.status.on === false, 'the list that says off');
    expect(m.hub.list(KIND)!.status).toEqual({ on: false, readOnly: false, set: null, private: [] });
  });
});
