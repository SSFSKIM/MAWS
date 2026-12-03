// The phone's class on a question sheet (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// M2; §Q3, V1 to V5): a `web-cards` device with a virtual passkey, on a sealed channel, reads a body of an open question's
// reference, puts lines under an assertion bound to what the sheet holds, and reads its put's fate again by query, on a
// session its member owns, for a terminal session and for a MAWS-run session; anything short of ownership is `class`,
// by the same reads. The machine is the real sheet service behind the stand-in door and the services' real ledger
// (test/endpoint/sheet-world.ts); the phone's put crosses the machine side's binding check (`admitPut`, M1).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetBound } from '@shared/sheet/bound';
import { BOUND_REFUSED } from '@shared/sheet/bind';
import type { SheetLine } from '@shared/sheet/model';
import * as grants from '../../src/endpoint/grants';
import type { SessionRecord } from '../../src/endpoint/sources';
import { asked, revised, rewriteState, seedRecord, withdrawn } from '../support/sheet-records';
import { sheetWorld, stopSheetWorlds, type SheetWorld } from './sheet-world';

afterEach(async () => {
  vi.restoreAllMocks();
  await stopSheetWorlds();
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const AT = '2026-11-23T10:00:00.000Z';
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const PNG = '36c907715b80d7cdad0e196256966a3353b771387aefb1116d8769dacc81b675'; // and its image
const answer = (key: string, id = 'q1', revision = 1): SheetLine => ({ v: 1, key, kind: 'answer', id, revision, picks: ['Yes'], by: 'cli' });
const dismiss = (key: string, id: string): SheetLine => ({ v: 1, key, kind: 'dismiss', id, by: 'cli' });
const retract = (key: string, target: string): SheetLine => ({ v: 1, key, kind: 'retract', target, by: 'cli' });
type Fields = Omit<SessionRecord, 'lane' | 'session'>;

/** The record of the fixture `fixture` (references: q1 and q2 open, q1 referencing the README and an image), as `id`. */
const seed = (w: SheetWorld, id: string, fixture = 'references') => seedRecord(w.home, fixture, 'before', id);
async function until(check: () => boolean, what: string, ms = 10_000): Promise<void> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(10)) if (check()) return;
  throw new Error(`never: ${what}`);
}

/** What a phone's put says beside its lines: each answer and dismissal's question as the sheet holds it now (Y4). */
async function bound(w: SheetWorld, id: string, lines: readonly SheetLine[]): Promise<SheetBound[]> {
  const model = await w.service.read(id);
  const out: SheetBound[] = [];
  for (const line of lines) {
    if (line.kind === 'retract') continue;
    const question = model!.open.find((q) => q.id === line.id)!;
    out.push({ key: line.key, id: question.id, revision: question.revision, digest: await questionDigest(question) });
  }
  return out;
}

// The two kinds of session, placed alike: a terminal session by sminos's lane A record; a MAWS-run one by sminos's lane B
// record of the engine session and the index's binding of it to an app session.
const KINDS = [
  { kind: 'terminal', place: (w: SheetWorld, id: string, fields: Fields) => w.records.set({ lane: 'A', session: id, ...fields }), move: (w: SheetWorld, id: string) => w.records.drop('A', id) },
  {
    kind: 'MAWS-run',
    place: (w: SheetWorld, id: string, fields: Fields) => {
      w.index.bind(id, `app-${id.slice(-6)}`);
      w.records.set({ lane: 'B', session: id, ...fields });
    },
    // the binding moved (the app session rebound), the shares unchanged and no event said
    move: (w: SheetWorld, id: string) => void w.index.rows.delete(id),
  },
];

describe.each(KINDS)('the phone on a $kind session’s sheet its member owns (B2, B9, V8)', ({ place }) => {
  it('puts lines under one assertion, stamped `desk`, and reads the put’s fate by query (the first tests: `class` on master)', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x801);
    seed(w, S);
    place(w, S, { owners: [B] });
    const phone = await w.open(bw, B);
    const lines = [answer('desk-00000801')];
    const put = await phone.put(S, lines, await bound(w, S, lines));
    expect(put.ack).toEqual({ state: 'accepted' });
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true, results: [{ key: 'desk-00000801', state: 'queued' }] } });
    expect(w.inbox(S).map((line) => [line.key, line.by])).toEqual([['desk-00000801', 'desk']]);
    expect(await phone.query(put.action)).toEqual({ state: 'done', outcome: put.outcome });
  });

  it('carries one act of three answers under one assertion and one run of the door; a lone dismissal and a lone retraction are each their own act', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x802);
    seed(w, S);
    rewriteState(w.home, S, asked('A third?', AT, 'toolu_01Third'));
    place(w, S, { owners: [B] });
    const phone = await w.open(bw, B);
    const assert = vi.spyOn(w.org.passkey, 'assert');
    const three = [answer('desk-00000802', 'q1'), answer('desk-00000803', 'q2'), answer('desk-00000804', 'q3')];
    const runs = () => w.asked.filter((a) => a === 'machine machine.op').length;
    const before = runs();
    const put = await phone.put(S, three, await bound(w, S, three));
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true } });
    expect(assert).toHaveBeenCalledTimes(1);
    expect(runs() - before).toBe(1);
    expect(w.inbox(S).map((line) => [line.key, line.by])).toEqual(three.map((line) => [line.key, 'desk']));
    // a lone retraction of a queued answer, then (the question waiting again) a lone dismissal: one act and one assertion each
    const back = await phone.put(S, [retract('desk-00000805', 'desk-00000802')], []);
    expect(back.outcome).toMatchObject({ state: 'done', result: { ok: true } });
    expect(assert).toHaveBeenCalledTimes(2);
    const gone = [dismiss('desk-00000806', 'q3')];
    expect((await phone.put(S, gone, await bound(w, S, gone))).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    expect(assert).toHaveBeenCalledTimes(3);
    expect(w.inbox(S).map((line) => line.key).slice(3)).toEqual(['desk-00000805', 'desk-00000806']);
  });

  it('refuses whole, before the door, an act with one line the sheet no longer holds; and passes lines the record knows unchecked', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x803);
    seed(w, S);
    place(w, S, { owners: [B] });
    const phone = await w.open(bw, B);
    const lines = [answer('desk-00000810', 'q1'), answer('desk-00000811', 'q2')];
    const shown = await bound(w, S, lines);
    rewriteState(w.home, S, revised('q2', 'Rewritten since?'));
    const runs = w.asked.filter((a) => a === 'machine machine.op').length;
    const refused = await phone.put(S, lines, shown);
    expect(refused.ack).toEqual({ state: 'accepted' });
    expect(refused.outcome).toMatchObject({ state: 'done', result: { ok: false, why: 'refused', message: BOUND_REFUSED } });
    expect(w.inbox(S)).toEqual([]);
    expect(w.asked.filter((a) => a === 'machine machine.op').length).toBe(runs + 1); // the act ran; the door did not
    // replaced under the same id: the same revision, other words
    const again = [answer('desk-00000812', 'q1')];
    const q1 = await bound(w, S, again);
    rewriteState(w.home, S, (state) => ({ ...state, questions: state.questions.map((q) => (q.id === 'q1' ? { ...q, question: 'Another question, same id?' } : q)) }));
    expect((await phone.put(S, again, q1)).outcome).toMatchObject({ state: 'done', result: { ok: false, message: BOUND_REFUSED } });
    // a retraction of a key the record does not hold
    expect((await phone.put(S, [retract('desk-00000813', 'desk-0000dead')], [])).outcome).toMatchObject({ state: 'done', result: { ok: false, message: BOUND_REFUSED } });
    expect(w.inbox(S)).toEqual([]);
    // applied, then the same lines again under a new operation id, the question rewritten since: no bound check (the key is known)
    const fresh = await bound(w, S, again);
    expect((await phone.put(S, again, fresh)).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    rewriteState(w.home, S, revised('q1', 'Rewritten after the answer?'));
    expect((await phone.put(S, again, fresh)).outcome).toMatchObject({ state: 'done', result: { ok: true } });
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000812', 'desk-00000812']);
    // a dismissal, under its own assertion, of a question rewritten since it was shown: refused whole, the door not run
    const gone = [dismiss('desk-00000814', 'q2')];
    const shownGone = await bound(w, S, gone);
    rewriteState(w.home, S, revised('q2', 'Rewritten once more?'));
    const assert = vi.spyOn(w.org.passkey, 'assert');
    const dismissal = await phone.put(S, gone, shownGone);
    expect(assert).toHaveBeenCalledTimes(1);
    expect(dismissal.ack).toEqual({ state: 'accepted' });
    expect(dismissal.outcome).toMatchObject({ state: 'done', result: { ok: false, why: 'refused', message: BOUND_REFUSED } });
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000812', 'desk-00000812']);
  });

  it('is `step-up` for an assertion over another action, and for none', async () => {
    const w = await sheetWorld();
    const { B, bw } = w.org;
    const S = session(0x804);
    seed(w, S);
    place(w, S, { owners: [B] });
    const phone = await w.open(bw, B);
    const lines = [answer('desk-00000820')];
    const signed = await phone.seal(phone.putAction(S, lines, {}, await bound(w, S, lines)));
    const other = { ...phone.putAction(S, [answer('desk-00000821')], {}, await bound(w, S, [answer('desk-00000821')])), webauthn: signed.webauthn };
    expect((await phone.act(other)).ack).toEqual({ state: 'refused', reason: 'step-up' });
    expect((await phone.act(phone.putAction(S, lines, {}, await bound(w, S, lines)))).ack).toEqual({ state: 'refused', reason: 'step-up' });
    expect((await phone.act(signed)).ack).toEqual({ state: 'accepted' });
    await until(() => w.inbox(S).length === 1, 'the signed put applied');
  });
});

describe.each(KINDS)('every answer short of ownership on a $kind session is `class`, by the same reads (V1)', ({ place }) => {
  it('refuses a body and a put to each caller who does not own it, asking the machine `sheet.session` once and reading no binding; an owner is answered', async () => {
    const w = await sheetWorld();
    const { A, B, bw } = w.org;
    const S = session(0x811);
    const NOWHERE = session(0x8ff);
    seed(w, S);
    const phone = await w.open(bw, B);
    const callers: Array<[string, Fields | null]> = [
      ['holds nothing (private)', { owners: [A], access: 'private' }],
      ['views', { owners: [A], shares: [{ member: B, grade: 'view' }] }],
      ['converses', { owners: [A], shares: [{ member: B, grade: 'converse' }] }],
      ['approves by a share', { owners: [A], shares: [{ member: B, grade: 'approve' }] }],
      ['names an id that places nowhere', null],
    ];
    for (const [who, fields] of callers) {
      const id = fields === null ? NOWHERE : S;
      if (fields !== null) place(w, S, fields);
      const reads = w.index.endpointReads;
      let from = w.asked.length;
      expect(await phone.body(id, { ref: README }), who).toEqual({ ok: false, code: 'class' });
      expect(w.asked.slice(from), who).toEqual(['machine sheet.session']);
      from = w.asked.length;
      const lines = [answer(`desk-0000c${callers.findIndex(([w2]) => w2 === who)}00`)];
      expect((await phone.put(id, lines, await bound(w, S, lines))).ack, who).toEqual({ state: 'refused', reason: 'class' });
      expect(w.asked.slice(from), who).toEqual(['machine sheet.session']);
      expect(w.index.endpointReads, who).toBe(reads);
    }
    place(w, S, { owners: [B] });
    expect(await phone.body(S, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text', text: expect.any(String) } });
    // the bindings not readable: every one of them, the owner included, hears `unavailable`
    w.index.ready = false;
    for (const id of [S, NOWHERE]) {
      expect(await phone.body(id, { ref: README }), id).toEqual({ ok: false, code: 'unavailable' });
      expect((await phone.put(id, [answer('desk-0000u001')], [])).ack, id).toEqual({ state: 'refused', reason: 'unavailable' });
    }
    place(w, S, { owners: [A], access: 'private' });
    expect(await phone.body(S, { ref: README })).toEqual({ ok: false, code: 'unavailable' });
    // from the input alone, the machine asked nothing: a session that is no session id
    w.index.ready = true;
    const from = w.asked.length;
    expect(await phone.body('not-a-session', { ref: README })).toEqual({ ok: false, code: 'malformed' });
    expect(w.asked.slice(from)).toEqual([]);
    expect(w.inbox(S)).toEqual([]);
  });

  it('refuses a put on a read-only machine `read-only` to an owner alone; one who converses and does not own hears `class`', async () => {
    const w = await sheetWorld();
    const { A, B, bw } = w.org;
    const [MINE, THEIRS] = [session(0x812), session(0x813)];
    seed(w, MINE);
    seed(w, THEIRS);
    place(w, MINE, { owners: [B] });
    place(w, THEIRS, { owners: [A], shares: [{ member: B, grade: 'converse' }] });
    expect((await w.endpoint.cli('policy', ['--read-only', 'on'])).code).toBe(0);
    const phone = await w.open(bw, B);
    expect((await phone.put(MINE, [answer('desk-00000830')], await bound(w, MINE, [answer('desk-00000830')]))).ack).toEqual({ state: 'refused', reason: 'read-only' });
    expect((await phone.put(THEIRS, [answer('desk-00000831')], await bound(w, THEIRS, [answer('desk-00000831')]))).ack).toEqual({ state: 'refused', reason: 'class' });
  });

  it('is `class` to an owner for a body, a put and a query once its session’s binding cannot be read, the bindings ready; a native device hears `unavailable`', async () => {
    const w = await sheetWorld();
    const { B, b1, bw } = w.org;
    const S = session(0x815);
    seed(w, S);
    place(w, S, { owners: [B] });
    const [phone, mac] = [await w.open(bw, B), await w.open(b1, B)];
    const lines = [answer('desk-00000880')];
    const put = await phone.put(S, lines, await bound(w, S, lines));
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true } });
    w.index.endpointFails = true; // the index's synchronous read fails while it says it is ready
    expect(await phone.body(S, { ref: README })).toEqual({ ok: false, code: 'class' });
    const more = [answer('desk-00000881', 'q2')];
    expect((await phone.put(S, more, await bound(w, S, more))).ack).toEqual({ state: 'refused', reason: 'class' });
    expect(await phone.query(put.action)).toEqual({ state: 'refused', reason: 'class' });
    expect(await mac.body(S, { ref: README })).toEqual({ ok: false, code: 'unavailable' });
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000880']);
  });

  it('is `class` to an owner for a body, a put and a query once the machine cannot read its session’s binding, its readiness holding; `unavailable` once the readiness fails, and to a native device', async () => {
    const w = await sheetWorld();
    const { B, b1, bw } = w.org;
    const S = session(0x816);
    seed(w, S);
    place(w, S, { owners: [B] });
    const [phone, mac] = [await w.open(bw, B), await w.open(b1, B)];
    const lines = [answer('desk-00000890')];
    const put = await phone.put(S, lines, await bound(w, S, lines));
    expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true } });
    w.index.spineFails = true; // `sheet.session` for a session fails at the machine while it still says it is ready
    expect(await phone.body(S, { ref: README })).toEqual({ ok: false, code: 'class' });
    const more = [answer('desk-00000891', 'q2')];
    expect((await phone.put(S, more, await bound(w, S, more))).ack).toEqual({ state: 'refused', reason: 'class' });
    expect(await phone.query(put.action)).toEqual({ state: 'refused', reason: 'class' });
    // a native device's paths stay C6.1's
    expect(await mac.body(S, { ref: README })).toEqual({ ok: false, code: 'unavailable' });
    expect(await mac.query(put.action)).toEqual({ state: 'unavailable' });
    // the readiness itself failing is the machine's condition, to the class too
    w.index.ready = false;
    expect(await phone.body(S, { ref: README })).toEqual({ ok: false, code: 'unavailable' });
    expect((await phone.put(S, more, await bound(w, S, more))).ack).toEqual({ state: 'refused', reason: 'unavailable' });
    expect(await phone.query(put.action)).toEqual({ state: 'unavailable' });
    expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000890']);
  });

  it('judges a refusal reached past the floor again at ownership as it is sent', async () => {
    const w = await sheetWorld();
    const { A, B, bw } = w.org;
    const S = session(0x814);
    seed(w, S);
    place(w, S, { owners: [B] });
    expect((await w.endpoint.cli('policy', ['--read-only', 'on'])).code).toBe(0);
    const phone = await w.open(bw, B);
    // the refusal's own check (the second `sheet.session`, after the decision's) held; the record made another member's
    const held = w.hold('sheet.session', 2);
    const lines = [answer('desk-00000840')];
    const sent = phone.put(S, lines, await bound(w, S, lines));
    await held.reached;
    place(w, S, { owners: [A] });
    held.release();
    expect((await sent).ack).toEqual({ state: 'refused', reason: 'class' });
  });

  it('is `class` by the same requests and reads for an id placed nowhere, a session not owned and one whose binding the machine cannot read: a body, a put, and the query of a put whose session no longer places', async () => {
    const w = await sheetWorld();
    const { A, B, bw } = w.org;
    const [ABSENT, THEIRS, UNREADABLE] = [session(0x817), session(0x818), session(0x819)];
    const ids = [ABSENT, THEIRS, UNREADABLE];
    const phone = await w.open(bw, B);
    // each put while B owned its session: the queries' operations; each refused put's assertion read beforehand
    const puts: Array<Awaited<ReturnType<typeof phone.put>>> = [];
    const later: Array<{ lines: SheetLine[]; bound: SheetBound[] }> = [];
    for (const [i, id] of ids.entries()) {
      seed(w, id);
      place(w, id, { owners: [B] });
      const lines = [answer(`desk-000008a${i}`)];
      const put = await phone.put(id, lines, await bound(w, id, lines));
      expect(put.outcome).toMatchObject({ state: 'done', result: { ok: true } });
      puts.push(put);
      const more = [answer(`desk-000008b${i}`, 'q2')];
      later.push({ lines: more, bound: await bound(w, id, more) });
    }
    // placed nowhere now (no record names it, no binding); another member's; its binding unreadable at the machine, the
    // bindings ready (set for its requests alone: `sheet.session` fails for every named session while it is)
    w.records.drop('A', ABSENT);
    w.records.drop('B', ABSENT);
    w.index.rows.delete(ABSENT);
    place(w, THEIRS, { owners: [A] });
    // the machine's owners read, said in the world's trace beside its requests and its record reads (a record's read is
    // one lookup of the source whatever its lane: said as `record`)
    const ownersOf = grants.machineOwnerMembers;
    vi.spyOn(grants, 'machineOwnerMembers').mockImplementation((...args) => {
      w.trace.push('owners');
      return ownersOf(...args);
    });
    const traced = async (id: string, run: () => Promise<unknown>): Promise<{ word: unknown; trace: string[] }> => {
      const from = w.trace.length;
      w.index.spineFails = id === UNREADABLE;
      const word = await run();
      w.index.spineFails = false;
      return { word, trace: w.trace.slice(from).map((line) => line.replace(/^record [AB]$/, 'record')) };
    };
    const paths = {
      body: (i: number) => phone.body(ids[i]!, { ref: README }),
      put: async (i: number) => (await phone.put(ids[i]!, later[i]!.lines, later[i]!.bound)).ack,
      query: (i: number) => phone.query(puts[i]!.action),
    };
    const words = { body: { ok: false, code: 'class' }, put: { state: 'refused', reason: 'class' }, query: { state: 'refused', reason: 'class' } };
    const machine = { body: ['machine sheet.session'], put: ['machine sheet.session'], query: ['machine machine.opQuery', 'machine sheet.session'] };
    for (const path of ['body', 'put', 'query'] as const) {
      const seen: Array<{ word: unknown; trace: string[] }> = [];
      for (const [i, id] of ids.entries()) seen.push(await traced(id, () => paths[path](i)));
      for (const [i, { word }] of seen.entries()) expect(word, `${path} ${i}`).toEqual(words[path]);
      // one `sheet.session` and nothing asked after it; the owners read, and the same record reads in the same order
      expect(seen[0]!.trace.filter((line) => line.startsWith('machine ')), path).toEqual(machine[path]);
      expect(seen[0]!.trace, path).toContain('owners');
      expect(seen[1]!.trace, `${path}: not owned`).toEqual(seen[0]!.trace);
      expect(seen[2]!.trace, `${path}: binding unreadable`).toEqual(seen[0]!.trace);
    }
    for (const id of ids) expect(w.inbox(id), id).toHaveLength(1); // each put's first line alone
  });
});

describe.each(KINDS)('ownership lost at each hand-over of a $kind session’s sheet (V2)', ({ place, move }) => {
  for (const how of ['the record made another member’s', 'the binding moved, the shares unchanged'] as const) {
    it(`is \`class\` for a body on its way, a put at admission, a put whose door runs and a query: ${how}`, async () => {
      const w = await sheetWorld();
      const { A, B, bw } = w.org;
      const S = session(how.startsWith('the record') ? 0x821 : 0x822);
      seed(w, S);
      const own = () => place(w, S, { owners: [B] });
      const lose = () => (how.startsWith('the record') ? place(w, S, { owners: [A] }) : move(w, S));
      own();
      const phone = await w.open(bw, B);

      // a body on its way
      const body = w.hold('sheet.cardsBody');
      const asking = phone.body(S, { ref: README });
      await body.reached;
      lose();
      body.release();
      expect(await asking).toEqual({ ok: false, code: 'class' });

      // a put at its admission (the admission's own `sheet.session`, after the decision's)
      own();
      const admission = w.hold('sheet.session', 2);
      const lines = [answer('desk-00000850')];
      const admitted = phone.put(S, lines, await bound(w, S, lines));
      await admission.reached;
      lose();
      admission.release();
      expect((await admitted).ack).toEqual({ state: 'refused', reason: 'class' });
      expect(w.inbox(S)).toEqual([]);

      // a put while the door runs
      own();
      w.door.hold();
      const ops = w.asked.filter((a) => a === 'machine machine.op').length;
      const running = [answer('desk-00000851')];
      const action = await phone.seal(phone.putAction(S, running, {}, await bound(w, S, running)));
      const { ack, done } = await phone.act(action);
      expect(ack).toEqual({ state: 'accepted' });
      await until(() => w.asked.filter((a) => a === 'machine machine.op').length > ops, 'the op handed on');
      lose();
      w.door.release();
      expect(await done).toEqual({ state: 'unknown', reason: 'class' });
      await sleep(200);
      expect(w.inbox(S).map((line) => line.key)).toEqual(['desk-00000851']);

      // its query, the query's second `sheet.session` (its reply's check) held
      own();
      expect(await phone.query(action)).toMatchObject({ state: 'done' });
      const reply = w.hold('sheet.session', 2);
      const queried = phone.query(action);
      await reply.reached;
      lose();
      reply.release();
      expect(await queried).toEqual({ state: 'refused', reason: 'class' });
    });
  }
});

// The question sheet's C8 (the branch review): a put's outcome names another session only where the phone's own floor,
// ownership, admits that session's sheet; a shared grant on it is not enough
describe('a session a phone’s put outcome names (C8)', () => {
  it('leaves out of `done` and of its query a session the phone views by a share but does not own', async () => {
    const [X, Y] = [session(0x8c1), session(0x8c2)];
    const dir = mkdtempSync(join(tmpdir(), 'sheet-door-results-'));
    try {
      const results = join(dir, 'results.json');
      // the door's result names the session that keeps the record, as a loose field beside the key's state
      writeFileSync(results, `${JSON.stringify({ session: X, results: [{ key: 'desk-000008c1', state: 'queued', keeper: Y }] })}\n`);
      const w = await sheetWorld({ doorResults: results });
      const { A, B, bw } = w.org;
      seed(w, X);
      w.records.set({ lane: 'A', session: X, owners: [B] });
      w.records.set({ lane: 'A', session: Y, owners: [A], shares: [{ member: B, grade: 'view' }] });
      const phone = await w.open(bw, B);
      const lines = [answer('desk-000008c1')];
      const put = await phone.put(X, lines, await bound(w, X, lines));
      expect(put.outcome).toEqual({ state: 'done', result: { ok: true, results: [{ key: 'desk-000008c1', state: 'queued' }] } });
      expect(await phone.query(put.action)).toEqual({ state: 'done', outcome: put.outcome });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the phone’s query of a sheet put (V5)', () => {
  it('reads its member’s put to an owner, and is `class` for another member’s operation, an id no record names now and a session no longer owned, by the same requests', async () => {
    const w = await sheetWorld();
    const { A, B, a1, b1, bw } = w.org;
    const [MINE, SHARED, GONE] = [session(0x831), session(0x832), session(0x833)];
    for (const id of [MINE, SHARED, GONE]) seed(w, id);
    w.records.set({ lane: 'A', session: MINE, owners: [B] });
    w.records.set({ lane: 'A', session: SHARED, owners: [B], shares: [{ member: A, grade: 'converse' }] });
    w.index.bind(GONE, 'app-833');
    w.records.set({ lane: 'B', session: GONE, owners: [B] });
    const [phone, mac, a] = [await w.open(bw, B), await w.open(b1, B), await w.open(a1, A)];
    const mine = [answer('desk-00000860')];
    const own = await phone.put(MINE, mine, await bound(w, MINE, mine));
    expect(await phone.query(own.action)).toEqual({ state: 'done', outcome: own.outcome });
    // the member's put from another of their devices is theirs too
    const fromMac = await mac.put(MINE, [answer('desk-00000861', 'q2')]);
    expect(await phone.query(fromMac.action)).toEqual({ state: 'done', outcome: fromMac.outcome });

    const others = await a.put(SHARED, [answer('desk-00000862')]); // another member's operation, on a session B owns
    const gone = await mac.put(GONE, [answer('desk-00000863')]);
    w.index.rows.delete(GONE); // an engine session no record names now
    const disowned = own.action;
    w.records.set({ lane: 'A', session: MINE, owners: [A] }); // a session no longer owned
    // the machine's owners read, said in the world's trace beside its requests and its record reads
    const ownersOf = grants.machineOwnerMembers;
    vi.spyOn(grants, 'machineOwnerMembers').mockImplementation((...args) => {
      w.trace.push('owners');
      return ownersOf(...args);
    });
    const asked: string[][] = [];
    const reads: string[][] = [];
    for (const [what, action] of [['another member’s', others.action], ['no record names it', gone.action], ['no longer owned', disowned]] as const) {
      const [from, traced] = [w.asked.length, w.trace.length];
      expect(await phone.query(action), what).toEqual({ state: 'refused', reason: 'class' });
      asked.push(w.asked.slice(from));
      reads.push(w.trace.slice(traced));
    }
    expect(asked[0]).toEqual(['machine machine.opQuery', 'machine sheet.session']);
    expect(asked[1]).toEqual(asked[0]);
    expect(asked[2]).toEqual(asked[0]);
    // the local reads too: the placement's record, then the owners, for every one of them alike
    expect(reads[0].slice(0, 3)).toEqual(['machine machine.opQuery', 'machine sheet.session', 'record A']);
    expect(reads[0].indexOf('owners')).toBeGreaterThan(2);
    expect(reads[1]).toEqual(reads[0]);
    expect(reads[2]).toEqual(reads[0]);
    // a native asker's stay C6.1's
    expect(await mac.query(others.action)).toEqual({ state: 'refused', reason: 'grade' });
    expect(await mac.query(gone.action)).toEqual({ state: 'refused', reason: 'grade' });
    w.index.ready = false;
    expect(await phone.query(others.action)).toEqual({ state: 'unavailable' });
  });
});

describe('the phone’s body (V4, B5)', () => {
  it('is `class` from the input alone for an upload or a text file; serves an open question’s reference through `sheet.cardsBody`; refuses a closed question’s alone', async () => {
    const w = await sheetWorld();
    const { A, B, a1, bw } = w.org;
    const S = session(0x841);
    seed(w, S);
    w.records.set({ lane: 'A', session: S, owners: [B], shares: [{ member: A, grade: 'view' }] });
    const phone = await w.open(bw, B);
    const upload = { upload: 'uploads/u0000000000000000000000000.png' };
    const text = { text: 'a'.repeat(64) };
    for (const of of [upload, text]) {
      const from = w.asked.length;
      expect(await phone.body(S, of), JSON.stringify(of)).toEqual({ ok: false, code: 'class' });
      expect(await phone.body(session(0x8fe), of), JSON.stringify(of)).toEqual({ ok: false, code: 'class' });
      expect(w.asked.slice(from)).toEqual([]);
    }
    const from = w.asked.length;
    expect(await phone.body(S, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text', text: expect.any(String) } });
    expect(w.asked.slice(from)).toContain('machine sheet.cardsBody');
    expect(w.asked.slice(from)).not.toContain('machine sheet.body');
    // the native device's body is the machine's `sheet.body`, as C6.1 built it
    const mac = await w.open(a1, A);
    const macFrom = w.asked.length;
    expect(await mac.body(S, { ref: README })).toMatchObject({ ok: true, output: { kind: 'text' } });
    expect(w.asked.slice(macFrom)).toContain('machine sheet.body');
    // a reference over the channel's bound answers too large
    const png = (bytes: number) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(bytes - 8, 7)]);
    writeFileSync(join(w.home, 'sheet', S, 'refs', PNG), png(3.5 * 1024 * 1024));
    expect(await phone.body(S, { ref: PNG })).toEqual({ ok: true, output: { kind: 'too-large' } });
    // its question closed: the hash is a closed question's reference alone
    rewriteState(w.home, S, withdrawn('q1', AT));
    await sleep(100);
    expect(await phone.body(S, { ref: README })).toEqual({ ok: false, code: 'class' });
    expect(w.asked.filter((a) => a === 'machine sheet.body')).toHaveLength(1); // the Mac's alone
  });
});

describe('an endpoint without the phone’s sheet (V10, B16)', () => {
  it('with `rl2.sheet-cards` withheld: the body, the put and its query are `class`, and `h2` lacks the name; with `rl2.sheet` withheld, both', async () => {
    for (const [withheld, lacks] of [['rl2.sheet-cards', ['rl2.sheet-cards']], ['rl2.sheet', ['rl2.sheet', 'rl2.sheet-cards']]] as const) {
      const w = await sheetWorld({ env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: withheld } });
      const { B, b1, bw } = w.org;
      const S = session(withheld === 'rl2.sheet' ? 0x852 : 0x851);
      seed(w, S);
      w.records.set({ lane: 'A', session: S, owners: [B] });
      const phone = await w.open(bw, B, ['rl2.sheet-cards']);
      for (const name of lacks) expect(phone.channel.peer.capabilities, withheld).not.toContain(name);
      if (withheld === 'rl2.sheet-cards') expect(phone.channel.peer.capabilities).toContain('rl2.sheet');
      phone.regardless = true;
      const want = withheld === 'rl2.sheet' ? 'not-offered' : 'class';
      expect(await phone.body(S, { ref: README }), withheld).toEqual({ ok: false, code: want });
      expect((await phone.put(S, [answer('desk-00000870')], await bound(w, S, [answer('desk-00000870')]))).ack, withheld).toEqual({ state: 'refused', reason: want });
      if (withheld === 'rl2.sheet-cards') {
        const mac = await w.open(b1, B);
        const put = await mac.put(S, [answer('desk-00000871')]);
        expect(await phone.query(put.action)).toEqual({ state: 'refused', reason: 'class' });
        // C6.1's path exactly: `class` from the ledger's answer alone, the index not asked, so its being down changes nothing
        w.index.ready = false;
        const from = w.asked.length;
        expect(await phone.query(put.action)).toEqual({ state: 'refused', reason: 'class' });
        expect(w.asked.slice(from)).toEqual(['machine machine.opQuery']);
      }
      await stopSheetWorlds();
    }
  });
});
