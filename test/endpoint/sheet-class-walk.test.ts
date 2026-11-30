// The walk (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M4; B4, B17): nothing a
// `web-cards` caller can observe depends on a sheet of a session its member does not own. Two worlds that differ only in
// such a sheet (none against one with open questions; one that stands against the same one changing as the walk goes)
// are walked by the same phone, with the same requests in the same order, and the whole of what the phone and the
// machine saw is compared request by request: every message the phone received (its sub and its body), every request
// the machine's services were asked, every read of the index's bindings and of sminos's records, and each read of the
// machine's owners. A path's time is what it asks and reads, so it is compared as that sequence; no clock is asserted.
//
// The requests are built from the tables, not from a list: every key of the offer table as a call and as an act (sealed
// with the phone's real assertion), the five sheet names no row offers by name, a query on every executor of an
// operation nobody sent, another member's put on the session, the phone's own put on it from when it owned it, and its
// put on a session it owns; every feed of the table as a `sub`, and both views on both lanes. A row added later is walked
// without an edit here. The callers: a member who holds nothing on the session, one for whom it is listed, one who views
// it, one who converses, one who holds the most a share gives (`approve`: `manage` comes by ownership alone), and the
// same requests naming an id no record names and an id that is no session id.
//
// Every request is walked with the bindings ready. Under the other conditions (the bindings not ready, `sheet.session`
// or `sheet.cards` rejecting, `sheet.cardsBody` unable to verify the record, the session's binding read throwing after
// the readiness held) the walk takes the requests that read anything of the machine, the bindings or the records in the
// first walk: a request that read none of them was answered from its input and the caller's class alone (authorization's
// steps 1 to 3), which none of the conditions reaches. A request that differs fails the test with its name; the lines
// walked are printed only then.
//
// Beside the differential, V1's rule as a word: on a sheet's name, and on the query of a sheet's put, a caller short of
// ownership hears `class` or a word from its input alone, or the machine's `unavailable`; never `grade`, never the
// policy's or the assertion's words. And ownership lost while a request waits on the machine (held there, its read made
// to fail or not) is `class` at the hand-over, the same with the sheet and without. And the other direction: an owner's
// whole transcript on its own session is the same whether another member's session beside it has a sheet that appears,
// changes and goes, or none.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Action, ChannelMessage } from 'org-protocol';
import { afterEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetBound } from '@shared/sheet/bound';
import type { SheetLine } from '@shared/sheet/model';
import * as grants from '../../src/endpoint/grants';
import { OFFERS } from '../../src/endpoint/offers';
import type { SessionRecord } from '../../src/endpoint/sources';
import type { SheetIndexed } from '../../src/endpoint/targets';
import type { SheetService } from '../../src/services/sheet/service';
import type { SheetDevice } from '../support/sheet-device';
import { asked, closedAnswered, rewriteState, seedRecord } from '../support/sheet-records';
import { sheetOrg, sheetWorld, stopSheetWorlds, type Held, type Org, type SheetWorld } from './sheet-world';

afterEach(async () => {
  vi.restoreAllMocks();
  await stopSheetWorlds();
});

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
const app = (id: string) => `app-${id.slice(-6)}`;
const AT = '2026-11-23T10:00:00.000Z';
const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
const CARDS = ['rl2.sheet-cards'];
/** The bound the phone sends on a session it does not own: it never holds that sheet, so its bytes are alike in both worlds. */
const DIGEST = '0'.repeat(64);
const ANSWER_MS = 20_000;
/** How long the walk waits after a change of the hidden sheet for anything it moved (the service polls every 40 ms). */
const HIDDEN_SETTLE_MS = 250;

const answer = (key: string, id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'], by: 'desk' });
const blind = (key: string): SheetBound[] => [{ key, id: 'q1', revision: 1, digest: DIGEST }];
type Fields = Omit<SessionRecord, 'lane' | 'session'>;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The session whose sheet the two worlds differ in (A's), the phone's member's own (B's), an id nothing names, and no id. */
const S = session(0x9a1);
const MINE = session(0x9a2);
const NOWHERE = session(0x9af);
const NOT_ID = 'not-a-session';

// The two kinds of session, placed alike in both worlds: a terminal session by sminos's lane A record; a MAWS-run one by
// sminos's lane B record and the index's binding to an app session, which the engine host runs (`running`) or does not.
type Kind = { kind: string; place(w: SheetWorld, id: string, fields: Fields): void; sub(id: string): { lane: 'A' | 'B'; id: string } };
const kindOf = (lane: 'A' | 'B', running: boolean): Kind =>
  lane === 'A'
    ? { kind: 'terminal', place: (w, id, fields) => w.records.set({ lane: 'A', session: id, ...fields }), sub: (id) => ({ lane: 'A', id }) }
    : {
        kind: running ? 'running MAWS-run' : 'stopped MAWS-run',
        place: (w, id, fields) => {
          w.index.bind(id, app(id));
          if (running) w.engine.set(app(id), { launchId: 'launch-1', engineSessionId: id });
          w.records.set({ lane: 'B', session: id, ...fields });
        },
        sub: (id) => ({ lane: 'B', id: app(id) }),
      };
const KINDS: Kind[] = [kindOf('A', false), kindOf('B', true)];

/** Where the walk's reads of the machine's owners are said: the trace of the world being walked (null: none). */
let tracing: string[] | null = null;
function traceOwners(): void {
  const ownersOf = grants.machineOwnerMembers;
  vi.spyOn(grants, 'machineOwnerMembers').mockImplementation((...args) => {
    tracing?.push('owners');
    return ownersOf(...args);
  });
}

type Segment = { label: string; word: string; messages: ChannelMessage[]; trace: string[] };
type Ops = { unknown: Action; others: Action; formerly: Action; own: Action };

/**
 * One world and the phone that walks it: the world's trace said with every read of the bindings, requests of the
 * machine that can be made to reject for as long as a name is in `failing`, and what each request walked left.
 */
class Walk {
  readonly segments: Segment[] = [];
  readonly failing = new Set<string>();
  #n = 0;

  constructor(
    readonly w: SheetWorld,
    readonly phone: SheetDevice,
    readonly org: Org,
    readonly ops: Ops,
  ) {}

  /** `run` walked as `label`: what the phone received and what was asked and read meanwhile, kept with its word. */
  async step(label: string, run: () => Promise<string>): Promise<Segment> {
    tracing = this.w.trace;
    const [messages, trace] = [this.phone.inbox.length, this.w.trace.length];
    let word: string;
    try {
      word = await run();
    } catch (error) {
      throw new Error(`${label}: ${(error as Error).message}`, { cause: error });
    }
    const segment = { label, word, messages: this.phone.inbox.slice(messages).filter((m) => m.t !== 'ping' && m.t !== 'pong'), trace: this.w.trace.slice(trace) };
    this.segments.push(segment);
    return segment;
  }

  /** The first message from `from` that `match` takes, as it arrives. */
  answer<T>(from: number, match: (m: ChannelMessage & Record<string, unknown>) => boolean): Promise<T> {
    const found = this.phone.inbox.slice(from).find((m) => match(m as ChannelMessage & Record<string, unknown>));
    if (found !== undefined) return Promise.resolve(found as unknown as T);
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => (off(), reject(new Error(`no answer within ${ANSWER_MS} ms`))), ANSWER_MS);
      const off = this.phone.channel.onMessage((m) => {
        if (!match(m as ChannelMessage & Record<string, unknown>)) return;
        clearTimeout(timer);
        off();
        resolve(m as unknown as T);
      });
    });
  }

  /** Until the phone has received nothing and the world has asked and read nothing for `ms`. */
  async quiet(ms: number): Promise<void> {
    let last = [this.phone.inbox.length, this.w.trace.length];
    for (let still = 0; still < ms; ) {
      await sleep(10);
      const now = [this.phone.inbox.length, this.w.trace.length];
      still = now[0] === last[0] && now[1] === last[1] ? still + 10 : 0;
      last = now;
    }
  }

  async call(name: string, input: unknown): Promise<string> {
    const id = `walk-${++this.#n}`;
    const from = this.phone.inbox.length;
    await this.phone.channel.send({ t: 'call', id, name, input } as ChannelMessage);
    const m = await this.answer<{ ok: boolean; error?: { code: string } }>(from, (x) => x.t === 'result' && x.id === id);
    return m.ok ? 'ok' : m.error!.code;
  }

  /** An act sealed with the phone's assertion: its `ack`'s word, and for one accepted its `done`'s outcome, the world quiet after. */
  async act(name: string, args: unknown): Promise<string> {
    const action = await this.phone.seal(this.phone.device.action({ machine: this.w.ref, action: name, args: args as Record<string, unknown> }));
    const from = this.phone.inbox.length;
    await this.phone.channel.send({ t: 'act', action } as ChannelMessage);
    const ack = await this.answer<{ state: string; reason?: string }>(from, (x) => x.t === 'ack' && x.opId === action.opId);
    if (ack.state !== 'accepted') return ack.reason ?? ack.state;
    const done = await this.answer<{ outcome: unknown }>(from, (x) => x.t === 'done' && x.opId === action.opId);
    await this.quiet(200);
    const outcome = isObject(done.outcome) ? done.outcome : {};
    return `accepted ${String(outcome.state)}${typeof outcome.reason === 'string' ? ` ${outcome.reason}` : ''}`;
  }

  async query(executor: string, op: Pick<Action, 'opId' | 'opCreated'>): Promise<string> {
    const from = this.phone.inbox.length;
    await this.phone.channel.send({ t: 'query', opId: op.opId, opCreated: op.opCreated, executor } as ChannelMessage);
    const m = await this.answer<{ state: string; reason?: string }>(from, (x) => x.t === 'queried' && x.opId === op.opId);
    return `${m.state}${m.reason === undefined ? '' : ` ${m.reason}`}`;
  }

  /** A `sub`: its refusal's word; or `subbed`, what it then carries until quiet, and its end. */
  async sub(fields: Record<string, unknown>): Promise<string> {
    const sub = `walk-sub-${++this.#n}`;
    const from = this.phone.inbox.length;
    await this.phone.channel.send({ t: 'sub', sub, cursor: null, credit: 1024 * 1024, ...fields } as ChannelMessage);
    const m = await this.answer<{ t: string; reason?: string }>(from, (x) => (x.t === 'subbed' || x.t === 'ended') && x.sub === sub);
    if (m.t === 'ended') return m.reason ?? 'ended';
    await this.quiet(200);
    await this.phone.channel.send({ t: 'unsub', sub } as ChannelMessage);
    await this.quiet(50);
    return 'subbed';
  }
}

type Request = { label: string; sheet: boolean; run(walk: Walk): Promise<string> };

/** Every request the walk makes naming `id` (and `appId` where a lane B session is named), built from the tables. */
function requests(id: string, appId: string): Request[] {
  const out: Request[] = [];
  const inputOf = (name: string): unknown => {
    switch (name) {
      case 'sheet.view':
      case 'sheet.cards':
        return { session: id, page: 0 };
      case 'sheet.lookup':
        return { session: id, keys: ['desk-0000w001'], ids: ['q1'] };
      case 'sheet.body':
        return { session: id, of: { ref: README } };
      case 'sheet.cardsBody':
        return { session: id, ref: README };
      case 'sheet.put':
        return { session: id, lines: [answer('desk-0000w001')], bound: blind('desk-0000w001') };
      case 'sheet.upload':
        return { session: id, mediaType: 'image/png', data: 'iVBORw0KGgo=' };
      case 'sheet.list':
      case 'endpoint.listings':
        return {};
      default:
        return name.startsWith('sheet.') ? { session: id } : { session: id, appSessionId: appId };
    }
  };
  const names = [...new Set([...Object.keys(OFFERS.commands), 'sheet.read', 'sheet.upload', 'sheet.session', 'sheet.cards', 'sheet.cardsBody'])];
  for (const name of names) {
    const sheet = name.startsWith('sheet.');
    out.push({ label: `call ${name}`, sheet, run: (k) => k.call(name, inputOf(name)) });
    out.push({ label: `act ${name}`, sheet, run: (k) => k.act(name, inputOf(name)) });
  }
  // a query names an operation and the executor it went to, nothing of a row: each executor, each operation
  const ops: Array<[string, (k: Walk) => Action, boolean]> = [
    ['an operation nobody sent', (k) => k.ops.unknown, false],
    ['another member’s put on the session', (k) => k.ops.others, true],
    ['its own put on the session, from when it owned it', (k) => k.ops.formerly, true],
    ['its put on a session it owns', (k) => k.ops.own, false],
  ];
  for (const executor of ['machine', 'engine-host', 'pty-host', 'endpoint', 'sminos'])
    for (const [what, op, sheet] of ops) out.push({ label: `query ${executor}: ${what}`, sheet: sheet && executor === 'machine', run: (k) => k.query(executor, op(k)) });
  for (const feed of OFFERS.feeds) {
    const named = feed === 'checkout' || feed === 'browser.inventory' ? { session: { lane: 'B', id: appId } } : feed === 'channel' ? { project: 'walk-project' } : {};
    out.push({ label: `sub feed ${feed}`, sheet: false, run: (k) => k.sub({ feed, ...named }) });
  }
  for (const lane of OFFERS.subscriptions)
    for (const view of ['full', 'cards'])
      out.push({ label: `sub ${view} lane ${lane}`, sheet: false, run: (k) => k.sub({ session: { lane, id: lane === 'A' ? id : appId }, view }) });
  return out;
}

/** The callers short of ownership: their standing on S (A's), and the id their requests name. */
const callers = (org: Org): Array<{ who: string; fields: Fields; id: string }> => [
  { who: 'holds nothing on it (private)', fields: { owners: [org.A], access: 'private' }, id: S },
  { who: 'lists it', fields: { owners: [org.A], access: 'listed' }, id: S },
  { who: 'views it', fields: { owners: [org.A], access: 'private', shares: [{ member: org.B, grade: 'view' }] }, id: S },
  { who: 'converses on it', fields: { owners: [org.A], access: 'private', shares: [{ member: org.B, grade: 'converse' }] }, id: S },
  { who: 'approves by a share', fields: { owners: [org.A], access: 'private', shares: [{ member: org.B, grade: 'approve' }] }, id: S },
  { who: 'names an id no record names', fields: { owners: [org.A], access: 'listed' }, id: NOWHERE },
  { who: 'names an id that is no session id', fields: { owners: [org.A], access: 'listed' }, id: NOT_ID },
];

/** What a phone's put says beside its lines on a sheet its member owns: each answer's question as the sheet holds it now. */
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

/**
 * One world of a pair: S (A's, of `kind`) with a sheet or none, MINE (B's) with one, B's phone listing the phone's
 * capability, the door located before anything is walked (its state is the machine's, moved once by the first read of
 * any answerable sheet: C6.1's N23), and the operations the queries name, made alike in both worlds.
 */
async function openWalk(kind: Kind, hidden: boolean): Promise<Walk> {
  tracing = null;
  const org = await sheetOrg();
  const { A, B, a1, b1, bw } = org;
  const w = await tracedWorld();
  seedRecord(w.home, 'references', 'before', MINE);
  w.records.set({ lane: 'A', session: MINE, owners: [B] });
  if (hidden) seedRecord(w.home, 'references', 'before', S);
  kind.place(w, S, { owners: [A] });
  const [phone, mac, a] = [await w.open(bw, B, CARDS), await w.open(b1, B), await w.open(a1, A)];
  expect(await mac.whole(MINE)).toMatchObject({ ok: true });
  await doorLocated(w);
  const others = (await a.put(S, [answer('desk-0000a001')])).action;
  kind.place(w, S, { owners: [B] });
  const formerly = (await phone.put(S, [answer('desk-0000b001')], blind('desk-0000b001'))).action;
  kind.place(w, S, { owners: [A] });
  const mine = [answer('desk-0000m001')];
  const own = (await phone.put(MINE, mine, await bound(w, MINE, mine))).action;
  const unknown = phone.device.action({ machine: w.ref, action: 'sheet.put', args: {} });
  const walk = new Walk(w, phone, org, { unknown, others, formerly, own });
  // the walk's faults, read at each request: a request of a name in `failing` rejects once its answer is made
  const dispatch = w.services.dispatch;
  w.services.dispatch = async (owner, name, input, client) => {
    const answered = await dispatch(owner, name, input, client);
    if (walk.failing.has(name)) throw new Error(`the services' front went away (${name})`);
    return answered;
  };
  await walk.quiet(300);
  return walk;
}

/** A sheet world whose trace also says each read of the index's bindings the endpoint makes, by the session it names. */
async function tracedWorld(): Promise<SheetWorld> {
  const w = await sheetWorld({ recheckRetryMs: [50, 50, 50, 50, 50] });
  const of = w.index.endpoint.of.bind(w.index.endpoint);
  (w.index.endpoint as { of(session: string): SheetIndexed }).of = (id) => {
    w.trace.push(`binding ${id}`);
    return of(id);
  };
  return w;
}

/** The door located, as the first read of any answerable sheet locates it (C6.1's N23), before anything is walked. */
async function doorLocated(w: SheetWorld): Promise<void> {
  for (let i = 0; !w.service.door().known; i++) {
    if (i > 500) throw new Error('the door was never located');
    await sleep(10);
  }
}

/** The conditions both worlds of a pair are walked under, beside the bindings ready. */
const CONDITIONS: Array<[string, (k: Walk) => void]> = [
  ['the bindings not ready', (k) => void (k.w.index.ready = false)],
  ['`sheet.session` rejecting', (k) => void k.failing.add('sheet.session')],
  ['`sheet.cards` rejecting', (k) => void k.failing.add('sheet.cards')],
  ['`sheet.cardsBody` unable to verify the record', (k) => void ((k.w.service as { readVerified: SheetService['readVerified'] }).readVerified = async () => ({ fresh: false }))],
  ['the session’s binding read throwing after the readiness held', (k) => void ((k.w.index.endpointFails = true), (k.w.index.spineFails = true))],
];

/** The hidden sheet's changes, made in the changing world before each caller's walk (and waited out alike in both). */
const CHANGES: Array<[string, (w: SheetWorld) => void]> = [
  ['a question added', (w) => rewriteState(w.home, S, asked('Another question on the hidden sheet?', AT, 'toolu_01Walk0001'))],
  ['a question answered', (w) => rewriteState(w.home, S, closedAnswered('q2', ['Yes'], 'desk-0000c001', AT))],
  ['the record removed', (w) => rmSync(join(w.home, 'sheet', S), { recursive: true, force: true })],
  ['the record written again', (w) => void seedRecord(w.home, 'references', 'before', S)],
];

/**
 * Each caller's walk of `which` (every request, or the labels named), S's record set to the caller's standing first; in
 * the world `changing`, the hidden sheet changed before each caller, the time after it a segment of its own.
 */
async function walkCallers(k: Walk, kind: Kind, which: ReadonlySet<string> | null, changing: boolean | null): Promise<void> {
  for (const [i, caller] of callers(k.org).entries()) {
    if (changing !== null) {
      const [what, change] = CHANGES[i % CHANGES.length]!;
      await k.step(`the hidden sheet: ${what}`, async () => {
        if (changing) change(k.w);
        await sleep(HIDDEN_SETTLE_MS);
        return 'waited';
      });
    }
    await k.step(`${caller.who}: its standing set`, async () => {
      kind.place(k.w, S, caller.fields);
      await k.quiet(50);
      return 'set';
    });
    const appId = caller.id === S ? app(S) : app(NOWHERE);
    for (const request of requests(caller.id, appId)) {
      if (which !== null && !which.has(request.label)) continue;
      await k.step(`${caller.who}: ${request.label}`, () => request.run(k));
    }
  }
}

/**
 * The two worlds' walks, segment by segment, each normalized for what differs between any two runs (ids, epochs, times).
 * `concurrent`: a segment where two things the device set going answer in an order of their own (a put's `done` and its
 * sheet's part read again; ownership lost while a held read is let go), so each stream's messages are compared in their
 * order, and what was asked and read as a whole, not interleaved.
 */
function compare(x: Walk, y: Walk, what: string, concurrent = false): void {
  expect(y.segments.map((s) => s.label), what).toEqual(x.segments.map((s) => s.label));
  const [nx, ny] = [normalizer(!concurrent), normalizer(!concurrent)];
  const seen = (segment: Segment, normalize: (value: unknown) => unknown) => {
    const messages = normalize(segment.messages) as ChannelMessage[];
    if (!concurrent) return { word: segment.word, messages, trace: segment.trace };
    const streams: Record<string, unknown[]> = {};
    for (const m of messages) (streams[streamOf(m)] ??= []).push(m);
    return { word: segment.word, streams, trace: [...segment.trace].sort() };
  };
  for (const [i, sx] of x.segments.entries()) expect(seen(y.segments[i]!, ny), `${what}: ${sx.label}`).toEqual(seen(sx, nx));
}

/** Which stream a message is of: an answer by its kind, a subscription's by its sub, its sheet part apart from its cards. */
function streamOf(m: ChannelMessage): string {
  const fields = m as ChannelMessage & { sub?: string; body?: unknown };
  if (fields.sub === undefined) return m.t;
  return `${fields.sub} ${m.t === 'snap' && String(fields.body).includes('"sheet"') ? 'part' : 'cards'}`;
}

/**
 * Fields whose values differ between any two runs, each named by its first appearance in a walk (`indexed`), or (where a
 * segment's order is its own) by its field alone. A snapshot's `body` is JSON in a string, read as its value: a line
 * queued on a sheet carries the clock (`at`), and the page's `cut` is a digest of what it holds.
 */
const VOLATILE: ReadonlySet<string> = new Set(['id', 'opId', 'opCreated', 'epoch', 'at', 'nonce', 'created', 'received', 'sent', 'cut']);
function normalizer(indexed: boolean): (value: unknown) => unknown {
  const seen = new Map<string, string>();
  const walk = (value: unknown, key?: string): unknown => {
    if (key === 'body' && typeof value === 'string' && value.startsWith('{')) return JSON.stringify(walk(JSON.parse(value)));
    if (Array.isArray(value)) return value.map((item) => walk(item));
    if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, walk(v, k)]));
    if (key !== undefined && VOLATILE.has(key) && (typeof value === 'string' || typeof value === 'number')) {
      if (!indexed) return `<${key}>`;
      const id = `${key}:${String(value)}`;
      if (!seen.has(id)) seen.set(id, `<${key} ${seen.size}>`);
      return seen.get(id);
    }
    return value;
  };
  return walk;
}

/** On a failure, the lines each world walked: request, then the word it heard. */
function printOnFailure(walks: () => Walk[]): void {
  onTestFailed(() => {
    for (const [i, k] of walks().entries()) process.stdout.write(`--- world ${i}\n${k.segments.map((s) => `${s.label} -> ${s.word}`).join('\n')}\n`);
  });
}

/**
 * V1's rule as words: on a sheet's name, and on the query of a sheet's put, a caller short of ownership hears `class`, a
 * word from its input alone, or the machine's `unavailable`; never another.
 */
const SHORT_OF_OWNERSHIP: ReadonlySet<string> = new Set(['class', 'not-offered', 'act-required', 'malformed', 'unavailable', 'refused class', 'not-received', 'expired']);
function wordsShortOfOwnership(k: Walk): void {
  const sheet = new Set(requests(S, app(S)).flatMap((r) => (r.sheet ? [r.label] : [])));
  for (const segment of k.segments) {
    const request = segment.label.slice(segment.label.indexOf(': ') + 2);
    if (sheet.has(request)) expect(SHORT_OF_OWNERSHIP.has(segment.word), `${segment.label} -> ${segment.word}`).toBe(true);
  }
}

/** Per kind, the requests the first walk found reading anything of the machine, the bindings or the records. */
const reaching = new Map<string, Set<string>>();

describe.each(KINDS)('a $kind session’s sheet the phone’s member does not own (B4, B17)', (kind) => {
  it('every request of the tables reads alike with no sheet and with one, for every caller short of ownership', { timeout: 300_000 }, async () => {
    traceOwners();
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    const inboxes: string[][] = [];
    for (const hidden of [false, true]) {
      const k = await openWalk(kind, hidden);
      walks.push(k);
      await walkCallers(k, kind, null, null);
      inboxes.push(k.w.inbox(S).map((line) => line.key));
      await stopSheetWorlds(); // one world at a time: nothing of one is said in the other's trace
    }
    const [x, y] = walks as [Walk, Walk];
    compare(x, y, 'no sheet against a sheet with open questions');
    const found = new Set<string>();
    for (const k of walks) for (const segment of k.segments) if (segment.trace.length > 0) found.add(segment.label.slice(segment.label.indexOf(': ') + 2));
    reaching.set(kind.kind, found);
    // the walk reached past the class's own step: the sheet's rows, its query and the cards
    for (const label of ['call sheet.body', 'act sheet.put', 'query machine: another member’s put on the session', 'sub cards lane A']) expect(found, label).toContain(label);
    for (const k of walks) wordsShortOfOwnership(k);
    // no line reached the hidden session's inbox from the phone: its owner's alone, where it has a sheet
    expect(inboxes).toEqual([[], ['desk-0000a001']]);
  });

  // the first walk is the bindings ready over no sheet against a sheet; the rest walk the requests it found reaching
  const pairs: Array<[string, (k: Walk) => void, boolean]> = [['the bindings ready', () => {}, true], ...CONDITIONS.flatMap(([condition, apply]): Array<[string, (k: Walk) => void, boolean]> => [[condition, apply, false], [condition, apply, true]])];
  for (const [condition, apply, changing] of pairs) {
    const pair = changing ? 'a sheet against the same sheet changing' : 'no sheet against a sheet';
    it(`reads alike under ${condition}: ${pair}`, { timeout: 180_000 }, async () => {
      const which = reaching.get(kind.kind);
      if (which === undefined) throw new Error('the first walk of this kind did not run');
      traceOwners();
      const walks: Walk[] = [];
      printOnFailure(() => walks);
      for (const hidden of [false, true]) {
        const k = await openWalk(kind, changing || hidden);
        walks.push(k);
        apply(k);
        await walkCallers(k, kind, which, changing ? hidden : null);
        await stopSheetWorlds();
      }
      compare(walks[0]!, walks[1]!, `${pair}, ${condition}`);
      for (const k of walks) wordsShortOfOwnership(k);
    });
  }

  it('is `class` at the hand-over to a member who lost the session while its request waited on the machine, its read failing or not, alike with no sheet and with one (V2)', { timeout: 180_000 }, async () => {
    traceOwners();
    type Scene = { what: string; hold: [string, number]; fail: Array<'none' | 'rejects' | 'not fresh' | 'binding throws'>; word: string; run(k: Walk, tag: string): Promise<string> };
    const SCENES: Scene[] = [
      { what: 'a body on its way', hold: ['sheet.cardsBody', 1], fail: ['none', 'rejects', 'not fresh', 'binding throws'], word: 'class', run: (k) => k.call('sheet.body', { session: S, of: { ref: README } }) },
      { what: 'a put at its admission', hold: ['sheet.session', 2], fail: ['none', 'binding throws'], word: 'class', run: (k) => k.act('sheet.put', { session: S, lines: [answer('desk-0000h001')], bound: blind('desk-0000h001') }) },
      { what: 'a put whose door was asked', hold: ['machine.op', 1], fail: ['none', 'rejects', 'binding throws'], word: 'accepted unknown class', run: (k) => k.act('sheet.put', { session: S, lines: [answer('desk-0000h002')], bound: blind('desk-0000h002') }) },
      { what: 'the query of its put', hold: ['sheet.session', 2], fail: ['none', 'binding throws'], word: 'refused class', run: (k) => k.query('machine', k.ops.formerly) },
      { what: 'its cards and their sheet part', hold: ['sheet.cards', 1], fail: ['none', 'rejects', 'binding throws'], word: 'removed', run: (k, tag) => cardsUntilEnded(k, kind.sub(S), tag) },
    ];
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const hidden of [false, true]) {
      const k = await openWalk(kind, hidden);
      walks.push(k);
      const { A, B } = k.org;
      const verified = k.w.service.readVerified;
      for (const [n, scene] of SCENES.entries()) {
        for (const fail of scene.fail) {
          kind.place(k.w, S, { owners: [B] });
          await k.quiet(50);
          const [name, nth] = scene.hold;
          const held: Held = k.w.hold(name, nth);
          if (fail === 'rejects') k.w.rejects.add(name);
          if (fail === 'not fresh') (k.w.service as { readVerified: SheetService['readVerified'] }).readVerified = async () => ({ fresh: false });
          await k.step(`${scene.what}, ${fail}`, async () => {
            const word = scene.run(k, `held-${n}-${fail.replace(' ', '-')}`);
            await held.reached;
            kind.place(k.w, S, { owners: [A] });
            if (fail === 'binding throws') k.w.index.endpointFails = true;
            held.release();
            try {
              return await word;
            } finally {
              k.w.index.endpointFails = false;
              k.w.rejects.delete(name);
            }
          });
          if (fail === 'not fresh') (k.w.service as { readVerified: SheetService['readVerified'] }).readVerified = verified;
          expect(k.segments.at(-1)!.word, `${scene.what}, ${fail}`).toBe(scene.word);
        }
      }
      // nothing of the hidden sheet reached the phone in any of it: no part, no body
      for (const segment of k.segments) for (const m of segment.messages) expect(m.t === 'snap' && String((m as { body?: unknown }).body).includes('"sheet"'), segment.label).toBe(false);
      await stopSheetWorlds();
    }
    compare(walks[0]!, walks[1]!, 'ownership lost while held', true);
  });
});

/** A `cards` subscription opened, its first `sheet.cards` held by the scene; answered by how it ends, once quiet. */
async function cardsUntilEnded(k: Walk, ref: { lane: 'A' | 'B'; id: string }, sub: string): Promise<string> {
  const from = k.phone.inbox.length;
  await k.phone.channel.send({ t: 'sub', sub, session: ref, view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
  const ended = await k.answer<{ reason: string }>(from, (x) => x.t === 'ended' && x.sub === sub);
  await k.quiet(200);
  return ended.reason;
}

describe.each([kindOf('A', false), kindOf('B', false)])('an owner’s own $kind session beside another member’s sheet (the other direction)', (kind) => {
  it('reads its own sheet, cards, body, put and query alike whether the other session has a sheet that appears, changes and goes, or none', { timeout: 120_000 }, async () => {
    traceOwners();
    const OWN = session(0x9b1);
    const walks: Walk[] = [];
    printOnFailure(() => walks);
    for (const hidden of [false, true]) {
      tracing = null;
      const org = await sheetOrg();
      const w = await tracedWorld();
      seedRecord(w.home, 'references', 'before', OWN);
      kind.place(w, OWN, { owners: [org.B] });
      kind.place(w, S, { owners: [org.A], access: 'private' });
      const [phone, mac, a] = [await w.open(org.bw, org.B, CARDS), await w.open(org.b1, org.B), await w.open(org.a1, org.A)];
      expect(await mac.whole(OWN)).toMatchObject({ ok: true });
      await doorLocated(w);
      const none = () => phone.device.action({ machine: w.ref, action: 'sheet.put', args: {} });
      const k = new Walk(w, phone, org, { unknown: none(), others: none(), formerly: none(), own: none() });
      walks.push(k);
      await k.quiet(300);
      // the other session's sheet changes in one world alone; what its owner does is done in both
      const other = (what: string, change: () => void | Promise<void>, both = false) =>
        k.step(`the other session: ${what}`, async () => {
          if (hidden || both) await change();
          await sleep(HIDDEN_SETTLE_MS);
          return 'waited';
        });
      await other('its sheet appears', () => void seedRecord(w.home, 'references', 'before', S));
      const lines = [answer('desk-0000o001')];
      const put = await phone.seal(phone.putAction(OWN, lines, {}, await bound(w, OWN, lines)));
      await k.step('a put on its own sheet', async () => {
        const from = phone.inbox.length;
        await phone.channel.send({ t: 'act', action: put } as ChannelMessage);
        const done = await k.answer<{ outcome: { state: string } }>(from, (x) => x.t === 'done' && x.opId === put.opId);
        await k.quiet(300);
        return `done ${done.outcome.state}`;
      });
      await other('a question is added', () => rewriteState(w.home, S, asked('Another question beside?', AT, 'toolu_01Beside01')));
      await k.step('the query of its put', () => k.query('machine', put));
      const cards = 'own-cards';
      await k.step('its cards opened', async () => {
        const from = phone.inbox.length;
        await phone.channel.send({ t: 'sub', sub: cards, session: kind.sub(OWN), view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
        const m = await k.answer<{ t: string }>(from, (x) => (x.t === 'subbed' || x.t === 'ended') && x.sub === cards);
        await k.quiet(300);
        return m.t;
      });
      await other('its owner answers from a Mac', async () => void (await a.put(S, [answer('desk-0000a101')])), true);
      await k.step('a body of its own sheet', () => k.call('sheet.body', { session: OWN, of: { ref: README } }));
      await k.step('its own sheet gains a question', async () => {
        rewriteState(w.home, OWN, asked('A question of its own?', AT, 'toolu_01Own00001'));
        await k.quiet(300);
        return 'changed';
      });
      await other('a question is answered', () => rewriteState(w.home, S, closedAnswered('q2', ['No'], 'desk-0000a102', AT)));
      await k.step('a lookup the class may not name', () => k.call('sheet.lookup', { session: OWN, keys: ['desk-0000o001'], ids: [] }));
      await other('its sheet goes', () => rmSync(join(w.home, 'sheet', S), { recursive: true, force: true }));
      await k.step('its cards, still open', async () => {
        await k.quiet(300);
        return phone.ended(cards) ?? 'open';
      });
      expect(phone.part(cards).whole).toMatchObject({ session: OWN, exists: true });
      expect(JSON.stringify(phone.part(cards).whole)).toContain('A question of its own?');
      expect(phone.ended(cards)).toBeNull();
      await stopSheetWorlds();
    }
    compare(walks[0]!, walks[1]!, 'another member’s sheet beside');
  });
});
