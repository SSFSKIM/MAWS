// A Send of the hosted page as a press of the `question` kind (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md,
// M4; acceptance 9 to 14 on H2's double of the hub, and M4's "What it proves"): the store's engine as the endpoint builds
// it, given the kind over the stand-ins of question-support.ts (the endpoint's records, and mawsd's source over a scratch
// sminos home whose press's calls are the sheet service's own, run at the scripted door), its press check over
// StoreSigner's org with the real authorizer's ranks and the sheet's own standing step over bindings the suite edits.
// "Off" is no daemon. "The step" is the suite's: the scripted door appends and prints, and the suite writes the record's
// `state.json` as a step would have. What became of a press is read from the double.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { NO_CERTIFICATES, type Hex64, type PressFate, type Right, type StoreRecord } from 'org-protocol';
import { afterEach, describe, expect, it } from 'vitest';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { questionDigest } from '@shared/sheet/bind';
import { SheetModelSchema, type SheetModel } from '@shared/sheet/model';
import { pressUploadName, type QuestionBody } from '@shared/sheet/store';
import { SIGNER_NOW } from '../../apps/org-protocol/test-support/store-signer.ts';
import { Authorizer, type AuthorizeContext } from '../../src/endpoint/authorize';
import type { PressCheckContext } from '../../src/endpoint/press-check';
import { QuestionKind } from '../../src/endpoint/question/kind';
import type { SessionTarget } from '../../src/endpoint/sources';
import type { SheetIndexed, SheetRecordOf } from '../../src/endpoint/targets';
import { readRecord } from '../../src/services/sheet/reader';
import { applied, asked, closedAnswered, delivered, fixtureSession, revised, rewriteState, seedRecord, type StoredState } from '../support/sheet-records';
import type { FakeMember } from './fleet-support';
import { QuestionRecordsFake, SheetSourceFake } from './question-support';
import { answered, nextKey, SIGNER_OTHER, SIGNER_OWNER, storeSigner } from './store-press-rig';
import { StoreHub } from './store-hub';
import { daemon, ENROLLED, enrolledState, scratch, sleep, until, type DaemonOptions } from './store-rig';

const cleanups: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const KIND = 'question';
const R = fixtureSession('answer-applied'); // the sheet: its storage session, which keeps it
const K = '5eed0000-0000-4000-8000-0000000000e1'; // a session the conversation moved to
const K2 = '5eed0000-0000-4000-8000-0000000000e2'; // another
const AT = '2026-12-05T10:00:00.000Z';
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a pasted picture')]);
const OTHER_PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('a pasted pictur!')]);

const keeper = (session: string, fields: Partial<FakeMember> = {}): FakeMember => ({ session, alias: `seat-${session.slice(-2)}`, project: 'work', lane: 'A', state: 'idle', owners: [SIGNER_OWNER], ...fields });
/** Owners past the store's bound, the signer among them: a session they own is not carried (QS16), and the signer still stands on it. */
const UNCARRIED = [SIGNER_OWNER, ...Array.from({ length: 64 }, (_, i) => (i + 1).toString(16).padStart(32, '0'))];
const receipt = (fate: PressFate | undefined) => (fate !== undefined && 'receipt' in fate ? fate.receipt : undefined);
const verdicts = (fate: PressFate | undefined) => (fate !== undefined && 'verdicts' in fate ? fate.verdicts : undefined);
const refusal = (fate: PressFate | undefined) => (fate !== undefined && 'refusal' in fate ? { refusal: fate.refusal, ...(fate.detail === undefined ? {} : { detail: fate.detail }) } : fate);
const modelOf = async (home: string, session = R): Promise<SheetModel> => {
  const read = await readRecord(home, session);
  if (read === null || !('model' in read)) throw new Error('no model');
  return SheetModelSchema.parse(read.model);
};
const pressFile = (home: string, session = R) => {
  const path = join(home, 'sheet', session, 'press.jsonl');
  return fs.existsSync(path) ? fs.readFileSync(path, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>) : [];
};
const itemsOf = (record: StoreRecord | undefined) => (record?.body as Extract<QuestionBody, { items: unknown }> | undefined)?.items ?? [];
const uploadsOf = (home: string, session = R) => {
  const dir = join(home, 'sheet', session, 'uploads');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((name) => name.startsWith('store-')).sort() : [];
};

/**
 * The machine: a sheet of three open questions under R, kept by R and owned by the owner, with its bindings; the hub's
 * double; no daemon until `start`.
 */
async function world() {
  const s = await storeSigner();
  const root = scratch(cleanups as Array<() => void>, 'maws-question-press-');
  const stateDir = join(root, 'endpoint');
  await enrolledState(stateDir, ENROLLED);
  const home = join(root, 'sminos');
  fs.mkdirSync(home);
  seedRecord(home, 'answer-applied');
  rewriteState(home, R, asked('A third?', AT, 'call-3'));
  fs.mkdirSync(join(home, 'sheet', R, 'uploads'), { recursive: true, mode: 0o700 });
  const hub = new StoreHub();
  const records = new QuestionRecordsFake();
  records.put(keeper(R));
  const source = new SheetSourceFake(home);
  /** The bindings the endpoint holds: each record the service names, and each session the index places. */
  const sheets = new Map<string, SheetRecordOf>([[R, { storage: R, keeper: R, keeperGen: 0 }]]);
  const indexed = new Map<string, NonNullable<SheetIndexed>>();
  const m = { readOnly: false, bindingsReady: true, owners: [SIGNER_OWNER] as string[] };
  const head = { state: s.state, sigs: [] }; // one object: a head adopted anew is a moved judgment
  const began = Date.now();
  const now = () => Date.parse(SIGNER_NOW) + 1_000 + (Date.now() - began);
  const rights: Record<string, Right[]> = { [SIGNER_OWNER]: ['spawn', 'shell', 'machine-admin'] };
  // the authorizer reads the endpoint's records as `rl10.members` gives them, by lane; a lane B session it holds no record of
  // was never handed off, so its spawner's bridge stands
  const held = { record: (target: SessionTarget) => (records.recordOf(target.session)?.lane === target.lane ? records.recordOf(target.session) : null), handedOff: () => false, onChange: () => () => {} };
  const dispatch: AuthorizeContext['dispatch'] = async (owner, name): Promise<HostResponse> =>
    owner === 'machine' && name === 'sheet.session' ? { t: 'res', id: '0', ok: true, value: { placement: null } } : { t: 'res', id: '0', ok: false, error: { code: 'internal', message: 'no index' } };
  const authorizer = new Authorizer({
    ref: () => s.machine,
    org: () => ({ head: s.state, certificates: NO_CERTIFICATES, tooOld: false }),
    rights: async (member) => rights[member] ?? [],
    policy: () => ({ read_only: m.readOnly, ceiling: 'settings' }),
    settingsMode: () => 'default',
    records: held,
    checkouts: { known: () => false },
    dispatch,
    log: () => {},
    webauthn: { origin: () => null, counter: () => 0, setCounter: () => {} },
  });
  const ranks = (member: string) => authorizer.ranks(member, now());
  const bindings = { ready: () => m.bindingsReady, of: (session: string) => indexed.get(session) ?? null, record: (id: string) => sheets.get(id) ?? null };
  const readOnly = {
    get value() {
      return m.readOnly;
    },
    set value(on: boolean) {
      m.readOnly = on;
    },
  };
  const logs: string[] = [];
  const log = (line: string) => void logs.push(line);

  /** One daemon over the state: the kind over the stand-ins, the engine and its press check, sminos linked, the hub's link welcomed. */
  const start = (options: { on?: boolean; daemon?: DaemonOptions; connect?: boolean } = {}) => {
    const kind = new QuestionKind({
      source,
      on: options.on ?? true,
      records,
      machineOwners: () => ({ owners: Promise.resolve(m.owners), stands: () => true }),
      bindings,
      deviceClass: (member, device) => head.state.members.find((x) => x.id === member)?.devices.find((x) => x.id === device)?.class ?? null,
      hubReads: () => true,
      kept: { read: () => null, write: () => {} },
      log,
    });
    const check = (link: PressCheckContext['link']): PressCheckContext => ({
      ref: () => s.machine,
      org: () => ({ head, certificates: NO_CERTIFICATES, tooOld: false }),
      link,
      readOnly: () => m.readOnly,
      ranks,
      sheet: { ranks, dispatch, bindings, records: held },
      kind: (name) => (name === KIND ? kind.kind : null),
      now,
      log,
    });
    const d = daemon(stateDir, hub, [kind.kind], { check, now, readOnly, ...options.daemon });
    const stop = async () => d.stop();
    cleanups.push(() => d.over());
    if (options.connect !== false) {
      records.link();
      d.connect();
    }
    return { d, kind, stop };
  };

  let recorded = Date.parse(SIGNER_NOW);
  /**
   * A press of `lines` on the sheet (`fields` laid over it), recorded at the hub: by default from the owner's paired
   * browser (`web-cards`); `mac`, the owner's Mac; `other`, the other member's Mac.
   */
  const press = async (lines: Array<Record<string, unknown>>, fields: Record<string, unknown> = {}, by: 'page' | 'mac' | 'other' = 'page') => {
    const base = { key: nextKey('press-key'), kind: KIND, record: R, bound: null, bytes: [] as Hex64[], lines: lines as Array<{ key: string }>, ...fields };
    const signed = by === 'page' ? await s.certified(base) : by === 'mac' ? await s.native(base) : await s.native({ ...base, member: SIGNER_OTHER, device: 'dev-other-mac' }, s.keys.otherChannel);
    const at = new Date((recorded += 1)).toISOString();
    hub.record({ press: signed, recorded: at });
    return { key: signed.key, recorded: at, lines };
  };
  /** An answer to question `n` as the page drew it: bound to its revision and digest now. */
  const answer = async (n: number, fields: Record<string, unknown> = {}) => {
    const question = (await modelOf(home)).open.find((q) => q.id === `q${n}`)!;
    return { v: 1, key: nextKey('desk-line'), kind: 'answer', id: question.id, revision: question.revision, text: `answer ${n}`, bound: { id: question.id, revision: question.revision, digest: await questionDigest(question) }, ...fields };
  };
  const dismissal = async (n: number) => {
    const { key, id, bound } = await answer(n);
    return { v: 1, key, kind: 'dismiss', id, bound };
  };
  /** The session's step, as the suite plays it: each key judged as `judged` says, the press file read to its end. */
  const step = (judged: Record<string, Record<string, unknown>>, options: { later?: boolean; edit?: (state: StoredState) => StoredState; session?: string } = {}) => {
    const session = options.session ?? R;
    const size = fs.statSync(join(home, 'sheet', session, 'press.jsonl')).size;
    const map = options.later === true ? 'laterVerdicts' : 'verdicts';
    rewriteState(home, session, (state) => (options.edit ?? ((same) => same))({ ...state, press: { offset: size, skipped: 0 }, [map]: { ...((state[map] as Record<string, unknown>) ?? {}), ...judged } }));
    source.changed();
  };
  const fate = (key: string): PressFate | undefined => hub.fates().find((f) => f.key === key);
  const heldRecord = (): StoreRecord | undefined => hub.records(KIND).find((r) => r.record.envelope.id === R)?.record;
  return { s, root, home, hub, records, source, sheets, indexed, m, head, logs, start, press, answer, dismissal, step, fate, heldRecord };
}
type World = Awaited<ReturnType<typeof world>>;

/** A press is still the hub's to hand, and nothing became of it, after `ms`. */
async function stillHanded(w: World, key: string, ms = 300): Promise<void> {
  await sleep(ms);
  expect(w.fate(key)).toEqual({ key, state: 'handed' });
}

describe('the kind’s status says the door’s set (QS12)', () => {
  for (const [what, knobs, set] of [
    ['a door that knows the set', {}, 4],
    ['an earlier door', { version: 'earlier' }, 3],
    ['a probe that did not answer', { version: 'silent' }, null],
    ['a door naming set 3 with exit 0', { version: 3 }, null],
  ] as const) {
    it(`is ${set} after the first read at ${what}, with no press ever handed`, async () => {
      const w = await world();
      w.source.knobs(knobs);
      w.start();
      await until(() => w.hub.list(KIND) !== null, 'the first list');
      expect(w.hub.list(KIND)!.status.set).toBe(set);
    });
  }
});

describe('acceptance 9: a Send is one press, applied once', () => {
  it('runs the door once with the three lines, stamped and judged as the record’s, and sends each line’s verdict as the step gives it', async () => {
    const w = await world();
    rewriteState(w.home, R, asked('A fourth, answered by no one?', AT, 'call-4')); // keeps the copy listed once the three are delivered
    const lines = [await w.answer(1), await w.answer(2), await w.answer(3)];
    const { key, recorded } = await w.press(lines);
    await sleep(50);
    expect(w.fate(key)).toEqual({ key, state: 'waiting' });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    // the door, once, with three lines on its standard input, the record's own pair, each line the signed one with `by`
    // (a certificate's signer: the hosted page) and the time the hub recorded the press, nothing else changed
    expect(w.source.puts()).toHaveLength(1);
    const run = w.source.puts()[0]!;
    expect(run.args).toEqual(['sheet', 'put', '--session', R, '--keeper', R, '--keeper-gen', '0']);
    expect(run.stdin.split('\n').filter(Boolean).map((line) => JSON.parse(line) as unknown)).toEqual(lines.map((line) => ({ ...line, by: 'desk', press: { at: recorded } })));
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 3, running: false, startSet: 4 });
    // each question reads queued on the copy, and no verdict has come
    await until(() => itemsOf(w.heldRecord()).filter((i) => i.part === 'open' && i.question.queued !== undefined).length === 3, 'each queued on the copy');
    expect(itemsOf(w.heldRecord()).flatMap((i) => (i.part === 'open' && i.question.queued !== undefined ? [i.question.id] : []))).toEqual(['q1', 'q2', 'q3']);
    expect(verdicts(w.fate(key))).toEqual({});
    // the step applies the three: each line's verdict, word for word, under its key, and each answer pending (accepted)
    const model = await modelOf(w.home);
    const keys = lines.map((line) => line.key as string).sort();
    const judged = Object.fromEntries(lines.map((line) => [line.key as string, { at: AT, id: line.id, kind: 'answer', verdict: 'applied' }]));
    const accepted = (state: StoredState) => lines.reduce((s, line) => applied(line.id, [model.open.find((q) => q.id === line.id)!.options[0]!.label], line.key as string, AT, 'desk')(s), state);
    w.step(judged, { edit: accepted });
    const pendingOnCopy = () => itemsOf(w.heldRecord()).flatMap((i) => (i.part === 'pending' ? [i.outcome.key] : [])).sort();
    await until(() => Object.keys(verdicts(w.fate(key)) ?? {}).length === 3 && pendingOnCopy().length === 3, 'the three verdicts, and each answer pending on the copy');
    expect(verdicts(w.fate(key))).toEqual(judged);
    expect(pendingOnCopy()).toEqual(keys);
    expect(itemsOf(w.heldRecord()).flatMap((i) => (i.part === 'open' ? [i.question.id] : []))).toEqual(['q4']);
    // the step delivers them: none of the three is in the record, and the verdicts sent stand
    rewriteState(w.home, R, (state) => lines.reduce((s, line) => delivered(line.key as string, AT)(s), state));
    w.source.changed();
    const ofTheThree = () => itemsOf(w.heldRecord()).filter((i) => keys.some((k) => JSON.stringify(i).includes(k)) || (i.part === 'open' && lines.some((line) => line.id === i.question.id)));
    await until(() => ofTheThree().length === 0 && pendingOnCopy().length === 0, 'the three delivered on the copy');
    expect(itemsOf(w.heldRecord()).map((i) => (i.part === 'open' ? i.question.id : i.part))).toEqual(['q4']); // the copy, at what is left
    expect(verdicts(w.fate(key))).toEqual(judged);
    expect(pressFile(w.home)).toHaveLength(3);
  });

  it('a press whose answer was lost with the daemon after the door appended is answered the same when handed again, the door not run again', async () => {
    const w = await world();
    const lines = [await w.answer(1), await w.answer(2), await w.answer(3)];
    const { key } = await w.press(lines);
    const first = w.start({ daemon: { answeredFaults: { writes: 1 }, timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } } });
    await until(() => w.source.puts().length === 1, 'the door run');
    await first.d.idle();
    expect(w.fate(key)).toEqual({ key, state: 'handed' }); // its answer never written, so never sent
    await first.stop();
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 3 });
    expect(w.source.puts()).toHaveLength(1);
    expect(pressFile(w.home)).toHaveLength(3);
  });

  it('stamps a press under a native device’s key `maws`', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)], {}, 'mac');
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(pressFile(w.home)[0]).toMatchObject({ by: 'maws' });
  });
});

describe('acceptance 10: a late act loses, and says how', () => {
  it('an answer and a dismissal bound to a rewritten question read stale, the dismissal’s from laterVerdicts; the question stays open at its new wording', async () => {
    const w = await world();
    const lines = [await w.answer(1), await w.dismissal(2)];
    const { key } = await w.press(lines);
    rewriteState(w.home, R, revised('q1', 'The first, in other words?'));
    rewriteState(w.home, R, revised('q2', 'The second, in other words?'));
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 2 });
    const stale = { [lines[0]!.key as string]: { at: AT, current: 2, id: 'q1', kind: 'answer', verdict: 'stale' } };
    const staleDismissal = { [lines[1]!.key as string]: { at: AT, current: 2, id: 'q2', kind: 'dismiss', verdict: 'stale' } };
    w.step(stale);
    w.step(staleDismissal, { later: true });
    await until(() => Object.keys(verdicts(w.fate(key)) ?? {}).length === 2, 'both verdicts');
    expect(verdicts(w.fate(key))).toEqual({ ...stale, ...staleDismissal });
    await until(() => JSON.stringify(w.heldRecord()?.body).includes('The first, in other words?'), 'the copy at its new wording');
  });

  it('an answer to a question answered at the Mac meanwhile reads closed', async () => {
    const w = await world();
    const line = await w.answer(1);
    const { key } = await w.press([line]);
    // answered at the Mac before the press is handed: q1 is closed on the disk
    const label = (await modelOf(w.home)).open.find((q) => q.id === 'q1')!.options[0]!.label;
    rewriteState(w.home, R, closedAnswered('q1', [label], nextKey('maws-mac'), AT));
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
    // the step finds q1 closed: its verdict, and the copy, which lists q1 open no more
    const closed = { [line.key]: { at: AT, how: 'answered', id: 'q1', kind: 'answer', verdict: 'closed' } };
    w.step(closed);
    const openOnCopy = () => itemsOf(w.heldRecord()).flatMap((i) => (i.part === 'open' ? [i.question.id] : []));
    await until(() => verdicts(w.fate(key))?.[line.key] !== undefined && w.heldRecord() !== undefined, 'the verdict, and the copy');
    expect(verdicts(w.fate(key))).toEqual(closed);
    expect(openOnCopy()).not.toContain('q1');
    expect(openOnCopy().length).toBeGreaterThan(0);
  });

  it('a retract is a press of one line with no bound, and reads retracted or too-late under its own key', async () => {
    const w = await world();
    const { d } = w.start();
    for (const word of ['retracted', 'too-late']) {
      const retract = { v: 1, key: nextKey('desk-retract'), kind: 'retract', target: nextKey('desk-target') };
      const { key } = await w.press([retract]);
      d.engine.asked(w.hub.ask({ presses: true }));
      await until(() => answered(w.fate(key)), 'the retract answered');
      expect(pressFile(w.home).at(-1)).toMatchObject({ kind: 'retract', target: retract.target, by: 'desk' });
      const judged = { [retract.key]: { at: AT, kind: 'retract', target: retract.target, verdict: word } };
      w.step(judged);
      await until(() => verdicts(w.fate(key))?.[retract.key] !== undefined, `the ${word} verdict`);
      expect(verdicts(w.fate(key))).toEqual(judged);
    }
  });

  it('a line the record no longer lists and never judged reads never', async () => {
    const w = await world();
    const line = await w.answer(1);
    const { key } = await w.press([line]);
    const { kind } = w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    // the record made again at its path, with no press file: the line is in it no more, and no step judged it
    fs.rmSync(join(w.home, 'sheet', R), { recursive: true });
    seedRecord(w.home, 'answer-applied');
    w.source.changed();
    await sleep(400);
    expect(await kind.kind.verdict!({ key, record: R }, line.key)).toBe('never'); // the line the road retires
    expect(verdicts(w.fate(key))).toEqual({}); // `never` sends nothing: the wait for it ends
    expect(w.logs.some((l) => l.includes(line.key))).toBe(false);
  });
});

describe('acceptance 11: an earlier door', () => {
  it('refuses a press old-door (set-4) where `sheet version` exits 2 with nothing printed, and never runs the door', async () => {
    const w = await world();
    w.source.knobs({ version: 'earlier' });
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'old-door', detail: 'set-4' });
    expect(w.source.puts()).toEqual([]);
  });

  it('keeps a press waiting while the probe does not answer, or names set 3 with exit 0, and applies it once the probe answers set 4', async () => {
    const w = await world();
    w.source.knobs({ version: 'silent' });
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key, 1_500);
    w.source.knobs({ version: 3 });
    await stillHanded(w, key);
    w.source.knobs({});
    await until(() => answered(w.fate(key)), 'the press answered', 8_000);
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
  });

  it('runs no door where the installed sminos is no longer the one that admitted the press, and runs it once admitted again', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    let moved = false;
    w.source.beforePut = () => {
      if (moved) return;
      moved = true;
      w.source.reinstall();
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.source.calls.filter((c) => c === 'put')).toHaveLength(2);
    expect(w.source.puts()).toHaveLength(1);
  });
});

describe('acceptance 12: a conversation that moved', () => {
  it('judges a press drawn before a move on the keeper the record names now, and gives the door the record’s own pair', async () => {
    const w = await world();
    rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 2, formerKeepers: [R] }));
    w.sheets.set(R, { storage: R, keeper: K, keeperGen: 2 });
    w.records.put(keeper(K));
    const { key } = await w.press([await w.answer(1)], { bound: { keeper: R, keeperGen: 0 } });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.source.puts()[0]!.args).toEqual(['sheet', 'put', '--session', R, '--keeper', K, '--keeper-gen', '2']);
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
  });

  it('refuses the same press not-theirs (sheet) from a member who owns only the earlier keeper, the door never run', async () => {
    const w = await world();
    rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 2, formerKeepers: [R] }));
    w.sheets.set(R, { storage: R, keeper: K, keeperGen: 2 });
    w.records.put(keeper(K));
    w.records.put(keeper(R, { owners: [SIGNER_OTHER] }));
    const { key } = await w.press([await w.answer(1)], { bound: { keeper: R, keeperGen: 0 } }, 'other');
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(w.source.puts()).toEqual([]);
  });

  it('sends nothing for a door that exits 6, judges the press again, and runs the door with the new pair', async () => {
    const w = await world();
    w.records.put(keeper(K));
    const { key } = await w.press([await w.answer(1)]);
    // the conversation moves on the disk between the judgment and the append, the inventory still naming the pair judged
    // (a binding that moved before the spawn is the launch look's, MAWS #1074): the door is given the pair judged before
    let moved = false;
    w.source.beforePut = () => {
      if (moved) return;
      moved = true;
      rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 1, formerKeepers: [R] }));
    };
    w.source.afterPut = async (ran) => {
      w.sheets.set(R, { storage: R, keeper: K, keeperGen: 1 }); // the inventory catches up
      return ran;
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    const puts = w.source.runs().filter((run) => run.args[1] === 'put');
    expect(puts.map((run) => run.args.slice(4))).toEqual([
      ['--keeper', R, '--keeper-gen', '0'],
      ['--keeper', K, '--keeper-gen', '1'],
    ]);
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
  });

  for (const [whose, successor, named] of [
    ['the pressing member owns', keeper(K2), true],
    ['another member owns', keeper(K2, { owners: [SIGNER_OTHER] }), false],
    ['the pressing member owns, a private one', keeper(K2, { access: 'private' }), true],
    ['the endpoint holds no record of', null, false],
  ] as const) {
    it(`answers a door’s exit 5 fell-back, naming the successor ${named ? 'where' : 'nowhere, where'} it is a session ${whose}`, async () => {
      const w = await world();
      rewriteState(w.home, R, (state) => ({ ...state, fallback: { successor: K2, at: AT, why: 'today' } }));
      if (successor !== null) w.records.put(successor);
      const { key } = await w.press([await w.answer(1)]);
      w.start();
      await until(() => answered(w.fate(key)), 'the press answered');
      expect(receipt(w.fate(key))).toEqual({ sheet: 'fell-back', fallback: named ? { why: 'today', successor: K2 } : { why: 'today' } });
      expect(pressFile(w.home)).toEqual([]);
    });
  }
});

describe('acceptance 13: a pasted picture', () => {
  it('stages the press’s picture under its name in the record’s uploads/ before the door runs', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const name = pressUploadName(sha, 'image/png');
    const { key } = await w.press([await w.answer(1, { images: [name] })], { bytes: [sha] });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(fs.readFileSync(join(w.home, 'sheet', R, name)).equals(PNG)).toBe(true);
    expect(w.source.calls.filter((c) => c === 'stage' || c === 'put')).toEqual(['stage', 'put']);
    expect(pressFile(w.home)[0]).toMatchObject({ images: [name] });
  });

  it('replaces a file under the upload’s name whose bytes are another picture of the same length, before the door runs', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const name = pressUploadName(sha, 'image/png');
    expect(OTHER_PNG.length).toBe(PNG.length);
    fs.writeFileSync(join(w.home, 'sheet', R, name), OTHER_PNG);
    const { key } = await w.press([await w.answer(1, { images: [name] })], { bytes: [sha] });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(fs.readFileSync(join(w.home, 'sheet', R, name)).equals(PNG)).toBe(true);
  });

  it('refuses bytes that are not a PNG malformed (image), the door never run', async () => {
    const w = await world();
    const sha = w.hub.upload('not a picture');
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'malformed', detail: 'image' });
    expect(w.source.puts()).toEqual([]);
    expect(uploadsOf(w.home)).toEqual([]);
  });

  it('refuses a press whose file the hub no longer holds file-missing', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    w.hub.forget(sha);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toMatchObject({ refusal: 'file-missing' });
    expect(w.source.calls).not.toContain('stage');
  });

  it('answers the same press handed again after the door appended it, its file gone from the hub, with its first receipt and nothing staged again', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    const first = w.start({ daemon: { answeredFaults: { writes: 1 }, timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } } });
    await until(() => w.source.puts().length === 1, 'the door run');
    await first.d.idle();
    expect(w.fate(key)).toEqual({ key, state: 'handed' });
    w.hub.forget(sha);
    first.d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 });
    expect(w.source.calls.filter((c) => c === 'stage')).toHaveLength(1);
    expect(w.source.puts()).toHaveLength(1);
  });
});

describe('acceptance 14: no standing, nothing written', () => {
  it('refuses a member who owns neither the keeper nor the machine not-theirs, nothing staged and the door never run', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] }, 'other');
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(w.source.calls).not.toContain('stage');
    expect(w.source.puts()).toEqual([]);
  });

  it('refuses a press read-only on a machine set read-only', async () => {
    const w = await world();
    w.m.readOnly = true;
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'read-only' });
  });

  it('keeps a press waiting while sminos’s link is down or its restatement is not done, and judges it on the records the restatement brings', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    const { d } = w.start({ connect: false });
    w.records.tell('opened'); // a restatement begun, not done
    d.connect();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key);
    // the restatement brings the keeper owned by another member now
    w.records.put(keeper(R, { owners: [SIGNER_OTHER] }));
    w.records.tell('done');
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(w.source.puts()).toEqual([]);
  });

  it('applies its owner’s press for a private session’s sheet, its picture staged, and refuses another member’s not-theirs', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    w.records.put(keeper(R, { access: 'private' }));
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    const { d } = w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
    expect(uploadsOf(w.home)).toEqual([`store-${sha}.png`]);
    const theirs = await w.press([await w.answer(2)], {}, 'other');
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(theirs.key)), 'the other member’s press answered');
    expect(refusal(w.fate(theirs.key))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(w.source.puts()).toHaveLength(1);
  });

  it('keeps a press for a sheet not carried, never appended, waiting with nothing staged or run, and applies it once carried again', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    w.records.put(keeper(R, { owners: UNCARRIED }));
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    const { d } = w.start();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key);
    expect(w.source.puts()).toEqual([]);
    expect(uploadsOf(w.home)).toEqual([]);
    w.records.put(keeper(R));
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
  });

  it('keeps waiting a press for a session the endpoint holds no record of, which its spawner still stands on', async () => {
    const w = await world();
    w.records.drop(R);
    w.indexed.set(R, { appSessionId: 'app-0001', launchedBy: { member: SIGNER_OWNER } });
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key);
    expect(w.source.puts()).toEqual([]);
  });

  it('keeps waiting a press for a keeper whose owners resolve past the store’s bound', async () => {
    const w = await world();
    w.records.put(keeper(R, { owners: UNCARRIED }));
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key);
    expect(w.source.puts()).toEqual([]);
  });

  it('answers a press whose lines were appended before the daemon was killed appended, its sheet not carried since and the step not yet run, from the keys alone', async () => {
    const w = await world();
    const line = await w.answer(1);
    const sha = w.hub.upload(PNG);
    const withPicture = await w.answer(2, { images: [pressUploadName(sha, 'image/png')] });
    const { key } = await w.press([line, withPicture], { bytes: [sha] });
    const first = w.start({ daemon: { answeredFaults: { writes: 1 }, timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } } });
    await until(() => w.source.puts().length === 1, 'the door run');
    await first.d.idle();
    await first.stop();
    w.records.put(keeper(R, { owners: UNCARRIED }));
    const callsBefore = w.source.calls.length;
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 2 });
    expect(w.source.calls.slice(callsBefore).filter((c) => c === 'stage' || c === 'put')).toEqual([]);
    // the step applies them later: each verdict is sent, the sheet carried or not
    const applied = { [line.key]: { at: AT, id: 'q1', kind: 'answer', verdict: 'applied' }, [withPicture.key]: { at: AT, id: 'q2', kind: 'answer', verdict: 'applied' } };
    w.step(applied);
    await until(() => Object.keys(verdicts(w.fate(key)) ?? {}).length === 2, 'both verdicts');
    expect(verdicts(w.fate(key))).toEqual(applied);
  });

  it('answers the same from the verdicts where the step had already run', async () => {
    const w = await world();
    const line = await w.answer(1);
    const { key } = await w.press([line]);
    const first = w.start({ daemon: { answeredFaults: { writes: 1 }, timing: { pressRetry: { firstMs: 60_000, capMs: 60_000 } } } });
    await until(() => w.source.puts().length === 1, 'the door run');
    await first.d.idle();
    await first.stop();
    const applied = { [line.key]: { at: AT, id: 'q1', kind: 'answer', verdict: 'applied' } };
    w.step(applied);
    w.records.put(keeper(R, { owners: UNCARRIED }));
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 });
    await until(() => verdicts(w.fate(key))?.[line.key] !== undefined, 'the verdict');
    expect(verdicts(w.fate(key))).toEqual(applied);
    expect(w.source.puts()).toHaveLength(1);
  });

  it('refuses a press switched-off once the switch is at 0 after a sync, and the hub holds no question record', async () => {
    const w = await world();
    const first = w.start();
    await until(() => w.heldRecord() !== undefined, 'the sheet synced');
    await first.stop();
    const { key } = await w.press([await w.answer(1)]);
    w.start({ on: false });
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'switched-off' });
    await until(() => w.hub.records(KIND).length === 0, 'the copy dropped');
  });
});

describe('M4: what else a press meets', () => {
  it('keeps waiting a press admitted while linked whose door comes after sminos’s link ended, and applies it once linked again', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    let once = false;
    w.source.beforeStage = async () => {
      if (once) return;
      once = true;
      w.records.tell('ended');
    };
    const { d } = w.start();
    await until(() => once, 'the stage begun');
    await stillHanded(w, key);
    expect(w.source.puts()).toEqual([]);
    w.records.link();
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toMatchObject({ sheet: 'appended', lines: 1 });
  });

  for (const [what, change] of [
    ['its sheet is no longer carried', (w: World) => w.records.put(keeper(R, { owners: UNCARRIED }))],
    ['the record moved to a keeper the signer also owns that is not carried', (w: World) => {
      w.records.put(keeper(K, { owners: UNCARRIED }));
      w.sheets.set(R, { storage: R, keeper: K, keeperGen: 1 });
    }],
  ] as const) {
    it(`keeps a press waiting, its file staged nowhere, where ${what} while the file is fetched`, async () => {
      const w = await world();
      const sha = w.hub.upload(PNG);
      const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
      const fetch = w.hub.hold('bytes-get');
      w.start();
      await fetch.reached;
      change(w);
      fetch.release();
      await stillHanded(w, key, 400);
      expect(uploadsOf(w.home)).toEqual([]);
      expect(w.source.puts()).toEqual([]);
    });
  }

  it('keeps waiting where the record’s keys name another keeper than the one judged, the door never run', async () => {
    const w = await world();
    rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 1, formerKeepers: [R] })); // the binding is behind
    w.records.put(keeper(K));
    const { key } = await w.press([await w.answer(1)]);
    w.source.beforePut = () => {
      throw new Error('the door is not run');
    };
    w.start();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key);
    expect(w.source.calls).toContain('keys');
    expect(w.source.calls).not.toContain('put');
  });

  it('keeps waiting, its hub fate handed, a press handed again with nothing appended to a sheet no longer carried', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    w.source.knobs({ put: { exit: 75 } });
    const first = w.start();
    await until(() => w.source.puts().length === 1, 'a busy door');
    await first.stop();
    w.source.knobs({});
    w.records.put(keeper(R, { owners: UNCARRIED }));
    w.start();
    await stillHanded(w, key, 500);
    expect(w.source.puts()).toHaveLength(1);
    expect(pressFile(w.home)).toEqual([]);
  });

  it('answers a door that ran while the sheet stopped being carried by its outcome, with no evidence of the session’s step', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    w.source.afterPut = async (run) => {
      w.records.put(keeper(R, { owners: UNCARRIED }));
      return run;
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 });
    expect(w.source.calls).not.toContain('start');
  });

  it('leaves the receipt with no evidence, and does not probe, where the session became another member’s while the door ran', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    w.source.afterPut = async (run) => {
      w.records.put(keeper(R, { owners: [SIGNER_OTHER] })); // carried still, and the presser's no more
      return run;
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 });
    expect(w.source.calls).not.toContain('start');
  });

  it('leaves the receipt with no evidence where the session became another member’s while it was probed', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    const probe = w.source.start.bind(w.source);
    w.source.start = async (storage) => {
      const start = await probe(storage);
      w.records.put(keeper(R, { owners: [SIGNER_OTHER] }));
      return start;
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 });
    expect(w.source.calls).toContain('start');
  });

  it('leaves the receipt with no evidence where the record moved between the append and the probe', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    w.records.put(keeper(K));
    w.source.afterPut = async (run) => {
      rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 1, formerKeepers: [R] }));
      return run;
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 });
    expect(w.source.calls).toContain('start');
  });

  it('sends the verdict of a record that became unreadable after the append once it reads again, answering nothing meanwhile', async () => {
    const w = await world();
    const line = await w.answer(1);
    const { key } = await w.press([line]);
    const { d } = w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    await d.idle();
    w.source.keysAs = { is: 'unreadable' };
    const applied = { [line.key]: { at: AT, id: 'q1', kind: 'answer', verdict: 'applied' } };
    const asked = w.source.calls.length;
    w.step(applied);
    await sleep(300);
    expect(verdicts(w.fate(key))).toEqual({});
    expect(w.source.calls.slice(asked)).toContain('keys'); // asked, and answered nothing
    // readable again, as a record is by a write of its own: the stamp moves, and the pass reads the verdicts owed
    w.source.keysAs = null;
    rewriteState(w.home, R, (state) => state);
    w.source.changed();
    await until(() => verdicts(w.fate(key))?.[line.key] !== undefined, 'the verdict');
    expect(verdicts(w.fate(key))).toEqual(applied);
  });

  it('refuses a door’s exit 2 on a record that holds a question malformed (door), and answers one on a record made anew and empty none', async () => {
    const w = await world();
    w.source.knobs({ put: { exit: 2 } });
    const first = await w.press([await w.answer(1)]);
    const { d } = w.start();
    await until(() => answered(w.fate(first.key)), 'the first answered');
    expect(refusal(w.fate(first.key))).toEqual({ refusal: 'malformed', detail: 'door' });
    w.source.knobs({});
    const line = await w.answer(1);
    // the sheet removed and a later start made a new, empty record at the same path: the door itself exits 2
    fs.rmSync(join(w.home, 'sheet', R), { recursive: true });
    seedRecord(w.home, 'empty', 'after', R);
    const second = await w.press([line]);
    d.engine.asked(w.hub.ask({ presses: true }));
    await until(() => answered(w.fate(second.key)), 'the second answered');
    expect(receipt(w.fate(second.key))).toEqual({ sheet: 'none' });
  });

  it('answers a door’s exit 3 none', async () => {
    const w = await world();
    w.source.knobs({ put: { exit: 3 } });
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'none' });
  });

  it('waits through an exit 0 that printed something else, said once, and finds the keys by `known` at the next handing', async () => {
    const w = await world();
    w.source.knobs({ put: { stdout: 'not the door’s object\n' } });
    const { key } = await w.press([await w.answer(1)]);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 }); // `known`'s, which carries no evidence
    expect(w.logs.filter((l) => l.includes(`press ${key}`) && l.includes('exit 0'))).toHaveLength(1);
    expect(w.source.puts()).toHaveLength(1);
    expect(w.source.calls.filter((c) => c === 'put')).toHaveLength(1);
  });

  for (const [what, knobs] of [
    ['exit 75', { put: { exit: 75 } }],
    ['exit 1', { put: { exit: 1 } }],
  ] as const) {
    it(`keeps waiting through ${what}, nothing appended`, async () => {
      const w = await world();
      w.source.knobs(knobs);
      const { key } = await w.press([await w.answer(1)]);
      w.start();
      await until(() => w.source.puts().length >= 1, 'the door run');
      await stillHanded(w, key);
      expect(pressFile(w.home)).toEqual([]);
    });
  }

  it('keeps waiting through a run that timed out and one that did not start', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    w.source.knobs({ put: { exit: 1 } }); // nothing appended: what the run is said to be is the stand-in's
    const runs: Array<'timed-out' | 'not-started'> = ['timed-out', 'not-started'];
    w.source.afterPut = async () => (runs.shift() === 'timed-out' ? { started: true, timedOut: true, code: null, stdout: '' } : { started: false });
    w.start();
    await until(() => runs.length === 0, 'both runs');
    await stillHanded(w, key);
  });

  it('answers none for a press whose record is gone and whose address another public sheet now names, nothing staged, run or appended there', async () => {
    const w = await world();
    // S, another public sheet, kept by K, whose former keeper is R; R's own record then goes, and the endpoint's binding
    // for R names S's record (the service prefers a record the session kept)
    const S = fixtureSession('references');
    seedRecord(w.home, 'references', 'before', undefined, (state) => ({ ...state, keeper: K, keeperGen: 1, formerKeepers: [R] }));
    fs.mkdirSync(join(w.home, 'sheet', S, 'uploads'), { recursive: true, mode: 0o700 });
    w.records.put(keeper(K));
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    fs.rmSync(join(w.home, 'sheet', R), { recursive: true });
    w.sheets.set(R, { storage: S, keeper: K, keeperGen: 1 });
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'none' });
    expect(w.source.puts()).toEqual([]);
    expect(pressFile(w.home, S)).toEqual([]);
    expect(uploadsOf(w.home, S)).toEqual([]);
  });

  it('keeps waiting where the binding names another record while the record pressed is there, nothing staged or run', async () => {
    const w = await world();
    const S = fixtureSession('references');
    seedRecord(w.home, 'references', 'before', undefined, (state) => ({ ...state, keeper: K, keeperGen: 1, formerKeepers: [R] }));
    w.records.put(keeper(K));
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    // the record read as R's own keeper K at the keys, so `known` passes it on; the binding names S's record
    rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 1 }));
    w.sheets.set(R, { storage: S, keeper: K, keeperGen: 1 });
    w.start();
    await until(() => w.fate(key)?.state === 'handed', 'the press handed');
    await stillHanded(w, key);
    expect(w.source.puts()).toEqual([]);
    expect(uploadsOf(w.home)).toEqual([]);
    expect(uploadsOf(w.home, S)).toEqual([]);
  });

  it('judges each file’s write again: a keeper no longer carried while the first is written stages no second, and the press waits', async () => {
    const w = await world();
    const first = w.hub.upload(PNG);
    const second = w.hub.upload(OTHER_PNG);
    const images = [pressUploadName(first, 'image/png'), pressUploadName(second, 'image/png')];
    const { key } = await w.press([await w.answer(1, { images })], { bytes: [first, second] });
    let held = 0;
    w.source.beforeStage = async () => {
      held += 1;
      if (held === 1) w.records.put(keeper(R, { owners: UNCARRIED })); // while the first file is held
    };
    w.start();
    await until(() => held >= 1, 'the first file staged');
    await stillHanded(w, key, 400);
    expect(held).toBe(1);
    expect(uploadsOf(w.home)).toEqual([`store-${first}.png`]);
    expect(w.source.puts()).toEqual([]);
  });

  it('writes no picture into a record that moved on the disk to a keeper not carried while the inventory still names the one judged', async () => {
    const w = await world();
    const sha = w.hub.upload(PNG);
    const { key } = await w.press([await w.answer(1, { images: [pressUploadName(sha, 'image/png')] })], { bytes: [sha] });
    let held = 0;
    w.source.beforeStage = async () => {
      held += 1;
      // the record moves on the disk; the endpoint's binding, the service's last inventory, still names R at 0
      rewriteState(w.home, R, (state) => ({ ...state, keeper: K, keeperGen: 1, formerKeepers: [R] }));
      w.records.put(keeper(K, { owners: UNCARRIED }));
    };
    w.start();
    await until(() => held >= 1, 'the stage begun');
    await stillHanded(w, key, 400);
    expect(uploadsOf(w.home)).toEqual([]);
    expect(fs.readdirSync(join(w.home, 'sheet', R, 'uploads')).filter((name) => name.includes('store-'))).toEqual([]); // no temporary file either
    expect(w.source.puts()).toEqual([]);
  });

  it('judges each file’s write again: ownership moved from the signer to another member while the first is written stages no second, and the press is refused not-theirs', async () => {
    const w = await world();
    const first = w.hub.upload(PNG);
    const second = w.hub.upload(OTHER_PNG);
    const images = [pressUploadName(first, 'image/png'), pressUploadName(second, 'image/png')];
    const { key } = await w.press([await w.answer(1, { images })], { bytes: [first, second] });
    let held = 0;
    w.source.beforeStage = async () => {
      held += 1;
      if (held === 1) w.records.put(keeper(R, { owners: [SIGNER_OTHER] })); // its owners in bound
    };
    w.start();
    await until(() => held >= 1, 'the first file staged');
    // the stage waits, and the press judged again is no longer the signer's
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-theirs', detail: 'sheet' });
    expect(held).toBe(1);
    expect(uploadsOf(w.home)).toEqual([`store-${first}.png`]);
    expect(w.source.puts()).toEqual([]);
  });

  it('sends the verdict of a queued press whose record’s state is briefly absent, its directory there, once the state returns', async () => {
    const w = await world();
    const line = await w.answer(1);
    const { key } = await w.press([line]);
    const { d } = w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    await d.idle();
    const state = join(w.home, 'sheet', R, 'state.json');
    fs.renameSync(state, `${state}.away`);
    w.source.changed();
    await sleep(400);
    expect(verdicts(w.fate(key))).toEqual({}); // no verdict, and the line not given up
    fs.renameSync(`${state}.away`, state);
    const judged = { [line.key]: { at: AT, id: 'q1', kind: 'answer', verdict: 'applied' } };
    w.step(judged);
    await until(() => verdicts(w.fate(key))?.[line.key] !== undefined, 'the verdict');
    expect(verdicts(w.fate(key))).toEqual(judged);
  });

  it('waits through an exit 0 whose results are not the door’s, said once, and finds the keys by `known` at the next handing', async () => {
    const w = await world();
    const line = await w.answer(1);
    // the door's object, naming the record and the key, with a verdict that carries none of its fields
    w.source.knobs({ put: { stdout: `${JSON.stringify({ session: R, results: [{ key: line.key, state: 'applied' }] })}\n` } });
    const { key } = await w.press([line]);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(receipt(w.fate(key))).toEqual({ sheet: 'appended', lines: 1 }); // `known`'s, which carries no evidence
    expect(w.logs.filter((l) => l.includes(`press ${key}`) && l.includes('exit 0'))).toHaveLength(1);
    expect(w.source.puts()).toHaveLength(1);
  });

  for (const [what, fallback] of [
    ['whose successor is no session id', { successor: 'not-a-session', why: 'today' }],
    ['that names no successor', { why: 'today' }],
  ] as const) {
    it(`waits through an exit 5 ${what}, said once, nothing appended`, async () => {
      const w = await world();
      w.source.knobs({ put: { exit: 5, stdout: `${JSON.stringify({ session: R, fallback })}\n` } });
      const { key } = await w.press([await w.answer(1)]);
      w.start();
      await until(() => w.source.puts().length >= 2, 'the door run twice');
      await stillHanded(w, key);
      expect(w.logs.filter((l) => l.includes(`press ${key}`) && l.includes('exit 5'))).toHaveLength(1);
      expect(pressFile(w.home)).toEqual([]);
    });
  }

  it('answers an exit 5 consumed after sminos’s link ended fell-back with its why and no successor, the successor last reported owned', async () => {
    const w = await world();
    rewriteState(w.home, R, (state) => ({ ...state, fallback: { successor: K2, at: AT, why: 'today' } }));
    w.records.put(keeper(K2));
    const { key } = await w.press([await w.answer(1)]);
    // the link ends while the door runs, after its launch: its records are kept
    w.source.afterPut = async (ran) => {
      w.records.tell('ended');
      return ran;
    };
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(w.records.recordOf(K2)).not.toBeNull();
    expect(receipt(w.fate(key))).toEqual({ sheet: 'fell-back', fallback: { why: 'today' } });
  });

  it('refuses a press out of the kind’s shape malformed, with no stage and no door', async () => {
    const w = await world();
    const { key } = await w.press([{ ...(await w.answer(1)), by: 'desk' }]);
    w.start();
    await until(() => answered(w.fate(key)), 'the press answered');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'malformed' });
    expect(w.source.calls.filter((c) => c === 'stage' || c === 'put')).toEqual([]);
  });
});

describe('MAWS #1074: the door’s launch look asks the engine’s judgment last', () => {
  it('runs no door where the link stops taking the page’s site while the command is found: it waits, and judged again it is refused', async () => {
    const w = await world();
    const { key } = await w.press([await w.answer(1)]);
    let daemonOf: ReturnType<World['start']> | null = null;
    w.source.beforePut = () => {
      w.hub.sites = [];
      daemonOf!.d.engine.asked(w.hub.ask()); // the same link, its `sites` replaced
    };
    daemonOf = w.start();
    await until(() => refusal(w.fate(key)) !== undefined && 'refusal' in w.fate(key)!, 'the press refused once judged again');
    expect(refusal(w.fate(key))).toEqual({ refusal: 'not-proven', detail: 'origin' });
    expect(w.source.calls.filter((c) => c === 'put')).toHaveLength(1);
    expect(w.source.puts()).toHaveLength(0);
    expect(pressFile(w.home)).toEqual([]);
  });
});
