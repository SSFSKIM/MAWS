// The walk's machinery (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md M4):
// one world of a pair and the phone that walks it, every request the walk makes built from the offer table with an
// input each row's step 2 takes, the route authorization's steps give each one before anything of a session is read,
// the faults a pair is walked under (each counted where it fires), and the comparison of two worlds' transcripts. Its
// suite is sheet-class-walk.test.ts; what it asserts, and why, is said there.
//
// A world's transcript runs from the phone's admission (its `h2` and what came with it) through its teardown (what came
// as the world stopped, and the channel's close): every message the phone received, every request the machine's
// services were asked, every read of the index's bindings and of sminos's records, and each read of the machine's
// owners. Between the admission and the first step, the setup's messages are kept but for the phone's own put on S from
// when its member owned it, which is that owner's and reads its sheet; the setup's reads are not compared, for the same
// reason.
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { Action, ChannelMessage } from 'org-protocol';
import { expect, onTestFailed, vi } from 'vitest';
import { toWire } from '@shared/host/json-bytes';
import { gradeOf as declaredGrade } from '@shared/ipc/grades';
import type { HostResponse } from '@shared/ipc/host-protocol';
import { REGISTRY } from '@shared/ipc/registry';
import { questionDigest } from '@shared/sheet/bind';
import type { SheetBound } from '@shared/sheet/bound';
import type { SheetLine } from '@shared/sheet/model';
import { INPUTS, sampleOf } from '../../e2e/support/cross-build-samples';
import { holdsToSchema } from '../../src/endpoint/authorize';
import { isRoutingClass } from '../../src/endpoint/grades';
import * as grants from '../../src/endpoint/grants';
import { OFFERS, READ_OPENS } from '../../src/endpoint/offers';
import type { SessionRecord } from '../../src/endpoint/sources';
import type { SheetIndexed } from '../../src/endpoint/targets';
import type { SheetService } from '../../src/services/sheet/service';
import type { SheetDevice } from '../support/sheet-device';
import { asked, closedAnswered, rewriteState, seedRecord } from '../support/sheet-records';
import { sheetOrg, sheetWorld, stopSheetWorlds, type Org, type SheetWorld } from './sheet-world';

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** `promise`, or a failure naming `what` once the walk's answer bound passes. */
export function within<T>(promise: Promise<T>, what: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: not within ${ANSWER_MS} ms`)), ANSWER_MS)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}
export const session = (n: number) => `5eed0000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
export const app = (id: string) => `app-${id.slice(-6)}`;
export const AT = '2026-11-23T10:00:00.000Z';
export const README = '636f2a98b78bdd9c206c1a6c89856a968446fcdc89ceaeb78b1e52379d9c7586'; // the references fixture's README, open on q1
export const CARDS = ['rl2.sheet-cards'];
/** The bound the phone sends on a session it does not own: it never holds that sheet, so its bytes are alike in both worlds. */
const DIGEST = '0'.repeat(64);
const ANSWER_MS = 20_000;
const QUIET_MS = 15_000;
/** How long the walk waits after a change of the hidden sheet for anything it moved (the service polls every 40 ms). */
export const HIDDEN_SETTLE_MS = 250;

export const answer = (key: string, id = 'q1'): SheetLine => ({ v: 1, key, kind: 'answer', id, revision: 1, picks: ['Yes'], by: 'desk' });
export const blind = (key: string): SheetBound[] => [{ key, id: 'q1', revision: 1, digest: DIGEST }];
export type Fields = Omit<SessionRecord, 'lane' | 'session'>;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The session whose sheet the two worlds differ in (A's), the phone's member's own (B's), an id nothing names, and no id. */
export const S = session(0x9a1);
export const MINE = session(0x9a2);
export const NOWHERE = session(0x9af);
export const NOT_ID = 'not-a-session';

// The two kinds of session, placed alike in both worlds: a terminal session by sminos's lane A record; a MAWS-run one by
// sminos's lane B record and the index's binding to an app session, which the engine host runs (`running`) or does not.
export type Kind = { kind: string; place(w: SheetWorld, id: string, fields: Fields): void; sub(id: string): { lane: 'A' | 'B'; id: string } };
export const kindOf = (lane: 'A' | 'B', running: boolean): Kind =>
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
export const KINDS: Kind[] = [kindOf('A', false), kindOf('B', true)];

/** Where the walk's reads of the machine's owners are said: the trace of the world being walked (null: none). */
let tracing: string[] | null = null;
/** No world is being walked: the next one's reads are said where its walk says them. */
export const untraced = (): void => void (tracing = null);
export function traceOwners(): void {
  const ownersOf = grants.machineOwnerMembers;
  vi.spyOn(grants, 'machineOwnerMembers').mockImplementation((...args) => {
    tracing?.push('owners');
    return ownersOf(...args);
  });
}

export type Segment = { label: string; word: string; messages: ChannelMessage[]; trace: string[] };
export type Ops = { unknown: Action; others: Action; formerly: Action; own: Action };
const kept = (messages: readonly ChannelMessage[]) => messages.filter((m) => m.t !== 'ping' && m.t !== 'pong');

/**
 * One world and the phone that walks it: the world's trace said with every read of the bindings, requests of the
 * machine that can be made to reject (`failing`) or to answer `timeout` (`timingOut`) for as long as a name is there,
 * each fault counted where it fires (`fired`), and what each request walked left.
 */
export class Walk {
  readonly segments: Segment[] = [];
  readonly failing = new Set<string>();
  readonly timingOut = new Set<string>();
  readonly fired = new Map<string, number>();
  #n = 0;
  #closed: Promise<string>;

  constructor(
    readonly w: SheetWorld,
    readonly phone: SheetDevice,
    readonly org: Org,
    readonly ops: Ops,
    readonly a: SheetDevice,
  ) {
    this.#closed = new Promise<string>((resolve) => phone.channel.onClose(resolve));
  }

  fire(what: string): void {
    this.fired.set(what, (this.fired.get(what) ?? 0) + 1);
  }

  /** The machine's dispatches let through while a gate is set, and those held past it. */
  #gate: { left: number; held: Array<() => void> } | null = null;

  /** From now, `passes` dispatches go to the machine and every later one waits at the gate until `open`. */
  gate(passes: number): void {
    this.#gate = { left: passes, held: [] };
  }

  /** Every dispatch held at the gate let go, and the gate gone. */
  open(): void {
    const gate = this.#gate;
    this.#gate = null;
    for (const release of gate?.held ?? []) release();
  }

  /** A dispatch's turn at the gate (at once where none is set). */
  async pass(): Promise<void> {
    const gate = this.#gate;
    if (gate === null) return;
    if (gate.left > 0) return void (gate.left -= 1);
    await new Promise<void>((resolve) => gate.held.push(resolve));
  }

  /** Until a dispatch waits at the gate, or the world is quiet with none waiting (nothing asked again). */
  async heldOrQuiet(ms: number): Promise<void> {
    let last = [this.phone.inbox.length, this.w.trace.length];
    const by = Date.now() + QUIET_MS;
    for (let still = 0; still < ms && (this.#gate?.held.length ?? 0) === 0; ) {
      if (Date.now() > by) throw new Error(`neither held nor quiet within ${QUIET_MS} ms`);
      await sleep(10);
      const now = [this.phone.inbox.length, this.w.trace.length];
      still = now[0] === last[0] && now[1] === last[1] ? still + 10 : 0;
      last = now;
    }
  }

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
    const segment = { label, word, messages: kept(this.phone.inbox.slice(messages)), trace: this.w.trace.slice(trace) };
    this.segments.push(segment);
    return segment;
  }

  /** The world stopped: what the phone received as it stopped, and the channel's close, as the last segment. */
  async close(): Promise<void> {
    tracing = this.w.trace;
    const [messages, trace] = [this.phone.inbox.length, this.w.trace.length];
    await stopSheetWorlds();
    const reason = await Promise.race([this.#closed, sleep(5000).then(() => 'not closed')]);
    this.segments.push({ label: 'teardown', word: reason, messages: kept(this.phone.inbox.slice(messages)), trace: this.w.trace.slice(trace) });
    tracing = null;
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

  /** Until the phone has received nothing and the world has asked and read nothing for `ms`; a world never quiet is a failure
   * that names what it kept doing, not a test that runs to its timeout. */
  async quiet(ms: number): Promise<void> {
    let last = [this.phone.inbox.length, this.w.trace.length];
    const by = Date.now() + QUIET_MS;
    for (let still = 0; still < ms; ) {
      if (Date.now() > by) {
        const asked = this.w.trace.slice(-6).map((t) => JSON.stringify(t).slice(0, 160));
        const told = this.phone.inbox.slice(-6).map((m) => JSON.stringify(m).slice(0, 160));
        throw new Error(`not quiet within ${QUIET_MS} ms; the world last asked ${asked.join(' ; ')}; the phone last received ${told.join(' ; ')}`);
      }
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

  /** An act sealed with the phone's assertion: its `ack`'s word, and for one accepted its `done`'s outcome, the world quiet after.
   * An action's args are a record on the wire, so a call row's input that is none (`endpoint.grants`) is sent as `{}`: an act of
   * a call row is refused at step 1 whatever its args. */
  async act(name: string, args: unknown): Promise<string> {
    const action = await this.phone.seal(this.phone.device.action({ machine: this.w.ref, action: name, args: isObject(args) ? args : {} }));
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

  /**
   * A `cards` subscription of `ref` opened under `sub` and left open: `subbed` once quiet, or its end's word. `settle`
   * false answers at `subbed` without waiting for quiet (a part under a fault is worked out again on the re-check backoff
   * for as long as the fault lasts, so it is never quiet).
   */
  async cards(ref: { lane: 'A' | 'B'; id: string }, sub: string, settle = true): Promise<string> {
    const from = this.phone.inbox.length;
    await this.phone.channel.send({ t: 'sub', sub, session: ref, view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
    const m = await this.answer<{ t: string; reason?: string }>(from, (x) => (x.t === 'subbed' || x.t === 'ended') && x.sub === sub);
    if (settle) await this.quiet(300);
    return m.t === 'ended' ? (m.reason ?? 'ended') : 'subbed';
  }

  async unsub(sub: string): Promise<string> {
    await this.phone.channel.send({ t: 'unsub', sub } as ChannelMessage);
    await this.quiet(100);
    return 'unsubbed';
  }

  /** A schema-valid `streamOpen` (org-protocol's messages.ts): its refusal's word, or `opened` (then closed). */
  async stream(open: Record<string, unknown>): Promise<string> {
    const id = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString('base64url');
    const from = this.phone.inbox.length;
    await this.phone.channel.send({ t: 'streamOpen', id, credit: 65_536, ...open } as ChannelMessage);
    const m = await this.answer<{ t: string; reason?: string }>(from, (x) => (x.t === 'streamRefused' || x.t === 'streamOpened') && x.id === id);
    if (m.t === 'streamRefused') return m.reason ?? 'refused';
    await this.phone.channel.send({ t: 'streamClose', id, reason: 'walked' } as ChannelMessage);
    await this.quiet(100);
    return 'opened';
  }
}

// ---- The requests, from the tables ---------------------------------------------------------------------------------

/** The class's sets while the endpoint serves the phone's sheet (V3), as the document decides them: past step 3, these alone. */
export const CLASS_SET: ReadonlySet<string> = new Set(['endpoint.listings', 'session.answer', 'sminos.answer', 'sminos.decide', 'sheet.body', 'sheet.put']);
/** The words a request ends with before its session is read (steps 1 and 2), apart from `class`. */
const BEFORE_THE_CLASS: ReadonlySet<string> = new Set(['not-offered', 'act-required', 'malformed', 'ungraded', 'owners-only']);

const manifest = JSON.parse(readFileSync(join(__dirname, '../../src/shared/ipc/wire-manifest.json'), 'utf8')) as { entries: Record<string, { input: unknown }> };

/**
 * An input `name`'s step 2 takes, naming `id` (a lane A or a sheet's session) and `appId` (a lane B one) where its input
 * names a session: the sheet's and the endpoint's own rows as the walk writes them, the cross-build probe's for a row
 * whose schema the sampler cannot meet, else the wire manifest's schema's sample.
 */
export function inputOf(name: string, id: string, appId: string): unknown {
  const key = `${name} ${id} ${appId}`;
  if (!inputs.has(key)) {
    const input = inputFor(name, id, appId);
    // a command that takes none (z.void()) is sent `null`, which step 2 reads as none
    inputs.set(key, !takes(name, input) && takes(name, null) ? null : input);
  }
  return inputs.get(key);
}
const WALK_ARTIFACT = 'a7000000-0000-4000-8000-00000000a1c0';
/**
 * The requests no input the phone can send takes, with why: such a request is refused at step 2 in both worlds, before
 * the class's step. An upload's bytes hold to the schema only as a `Uint8Array`, which a device that lists no
 * `rl2.bytes` has no wire form for; a read open is `malformed` to a device that lists no `rl2.read-open`. A phone that
 * lists them sends each past step 2 (`capableRequests`, `walkCapable`).
 */
const UNSENDABLE: ReadonlyMap<string, string> = new Map([
  ['act artifacts.uploadAsset', 'its bytes: the phone lists no `rl2.bytes`'],
  ['stream http', 'a read open: the phone lists no `rl2.read-open`'],
  ['stream document', 'a read open: the phone lists no `rl2.read-open`'],
  ['stream browser.screencast', 'a read open: the phone lists no `rl2.read-open`'],
]);
/** Each input made once, so both worlds and the routes read the same (a sampled id is fresh each time it is made). */
const inputs = new Map<string, unknown>();
function inputFor(name: string, id: string, appId: string): unknown {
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
    // the rows whose schema refines past what the sampler reads (a version or a seq, an asset's path, an absolute path)
    case 'artifacts.versionState':
      return { artifactId: WALK_ARTIFACT, versionId: 1 };
    case 'artifacts.holdAssets':
      return { artifactId: WALK_ARTIFACT, refs: ['assets/walk.png'] };
    case 'connectors.signIn':
      return { name: 'walk', scope: 'user', cwd: null, path: '/walk', appSessionId: appId };
    // the row takes the archived list alone (`isArchivedList`)
    case 'session.list':
      return { includeArchived: true };
    case 'sheet.put':
      return { session: id, lines: [answer('desk-0000w001')], bound: blind('desk-0000w001') };
    case 'sheet.upload':
      return { session: id, mediaType: 'image/png', data: 'iVBORw0KGgo=' };
    case 'sheet.read':
    case 'sheet.session':
      return { session: id };
    case 'sheet.list':
    case 'endpoint.listings':
    case 'record.policy':
      return {};
    case 'endpoint.grants':
      return null;
    case 'session.answer':
      return { appSessionId: appId, requestId: 'walk-request', answer: { kind: 'permission', decision: 'deny' } };
    case 'forward.open':
      return { port: 1 };
    case 'client.windowShown':
      return { shown: false };
    case 'machine.browserControl':
      return { appSessionId: appId, epoch: 'walk-epoch' };
    case 'session.update':
      return { appSessionId: appId, patch: { archived: false } };
  }
  if (name.startsWith('sminos.') || name.startsWith('record.')) return { session: id };
  const sample = Object.hasOwn(INPUTS, name) ? INPUTS[name] : sampleOf(manifest.entries[`commands.${name}`]?.input);
  if (!isObject(sample)) return sample ?? {};
  return { ...sample, ...('appSessionId' in sample ? { appSessionId: appId } : {}), ...('session' in sample && typeof sample.session === 'string' ? { session: id } : {}) };
}

/** Whether `name`'s step 2 takes `input`, as authorization reads it: its schema for a registered command, else its row's own check. */
export function takes(name: string, input: unknown): boolean {
  const row = OFFERS.commands[name];
  if (row === undefined) return false;
  const registered = Object.hasOwn(REGISTRY.commands, name);
  if (row.grade === undefined || registered ? !holdsToSchema(name, input) : row.accepts?.(input) === false) return false;
  return !(registered && row.accepts?.(input) === false);
}

/**
 * The word authorization's first three steps give a `kind` of `name` with `input` from the phone, before anything of a
 * session is read; `past` for a request the class's set lets past them (decided at step 4 or later).
 */
export function routeOf(name: string, kind: 'call' | 'act' | 'stream', input: unknown): string | 'past' {
  const row = Object.hasOwn(OFFERS.commands, name) ? OFFERS.commands[name] : undefined;
  if (row === undefined) return 'not-offered';
  if (kind === 'act' && row.kind !== 'act') return 'not-offered';
  if (kind === 'call' && row.kind === 'act') return 'act-required';
  if ((kind === 'stream') !== (row.kind === 'stream')) return 'not-offered';
  if (row.sminos !== undefined) return 'unavailable'; // no sminos on the walk's RL10
  if (row.owners === true) return 'owners-only';
  const spec = row.grade === undefined ? declaredGrade(name) : row.grade;
  if (spec === undefined) return 'ungraded';
  const floor = spec === null || typeof spec === 'string' ? spec : spec.floor;
  if (floor !== null && isRoutingClass(floor)) return 'grade';
  if (!takes(name, input)) return 'malformed';
  if (!CLASS_SET.has(name)) return 'class';
  return 'past';
}

export type Request = { label: string; sheet: boolean; route: string | 'past' | null; run(walk: Walk): Promise<string> };

/** The streams a phone may open, each schema-valid: an act's (naming an operation) and a read open's. */
const streamOpens = (appId: string, op: (k: Walk) => string): Array<[string, (k: Walk) => Record<string, unknown>, string]> => [
  ['pty', (k) => ({ kind: 'pty', op: op(k), pty: { ptyId: 'walk-pty', from: 0, inputEpoch: Buffer.alloc(16, 7).toString('base64url'), inputFrom: 0 } }), 'grade'],
  ['tcp', (k) => ({ kind: 'tcp', op: op(k), tcp: { forward: 'walk-forward' } }), 'grade'],
  ...readOpens(appId).map(([kind, fields]): [string, (k: Walk) => Record<string, unknown>, string] => [kind, () => fields, 'malformed']),
];
/** The read opens, each with fields its stream row takes, and the row's input among them (the kind's own fields). */
const readOpens = (appId: string): Array<[keyof typeof READ_OPENS, Record<string, unknown>, unknown]> => {
  const http = { url: `maws-artifact://${WALK_ARTIFACT}/live/index.html`, method: 'GET' };
  const document = { artifactId: WALK_ARTIFACT, mode: 'view' };
  const browser = { appSessionId: appId, epoch: 'walk-epoch', tabId: 'walk-tab' };
  return [
    ['http', { kind: 'http', http }, http],
    ['document', { kind: 'document', document }, document],
    ['browser.screencast', { kind: 'browser.screencast', browser }, browser],
  ];
};

/** Every request the walk makes naming `id` (and `appId` where a lane B session is named), built from the tables. */
export function requests(id: string, appId: string): Request[] {
  const out: Request[] = [];
  const names = [...new Set([...Object.keys(OFFERS.commands), 'sheet.read', 'sheet.upload', 'sheet.session', 'sheet.cards', 'sheet.cardsBody'])];
  for (const name of names) {
    const sheet = name.startsWith('sheet.');
    const input = inputOf(name, id, appId);
    out.push({ label: `call ${name}`, sheet, route: routeOf(name, 'call', input), run: (k) => k.call(name, input) });
    out.push({ label: `act ${name}`, sheet, route: routeOf(name, 'act', input), run: (k) => k.act(name, input) });
  }
  // a query names an operation and the executor it went to, nothing of a row: each executor, each operation
  const ops: Array<[string, (k: Walk) => Action, boolean]> = [
    ['an operation nobody sent', (k) => k.ops.unknown, false],
    ['another member’s put on the session', (k) => k.ops.others, true],
    ['its own put on the session, from when it owned it', (k) => k.ops.formerly, true],
    ['its put on a session it owns', (k) => k.ops.own, false],
  ];
  for (const executor of ['machine', 'engine-host', 'pty-host', 'endpoint', 'sminos'])
    for (const [what, op, sheet] of ops) out.push({ label: `query ${executor}: ${what}`, sheet: sheet && executor === 'machine', route: null, run: (k) => k.query(executor, op(k)) });
  for (const feed of OFFERS.feeds) {
    const named = feed === 'checkout' || feed === 'browser.inventory' ? { session: { lane: 'B', id: appId } } : feed === 'channel' ? { project: 'walk-project' } : {};
    out.push({ label: `sub feed ${feed}`, sheet: false, route: 'class', run: (k) => k.sub({ feed, ...named }) });
  }
  for (const lane of OFFERS.subscriptions)
    for (const view of ['full', 'cards'])
      out.push({ label: `sub ${view} lane ${lane}`, sheet: false, route: view === 'full' ? 'class' : 'past', run: (k) => k.sub({ session: { lane, id: lane === 'A' ? id : appId }, view }) });
  // a stream: an act's is refused before its operation is read; a read open, before authorization, for a device that
  // listed no `rl2.read-open` (the phone lists the sheet's cards alone)
  for (const [kind, open, word] of streamOpens(appId, (k) => k.ops.own.opId)) out.push({ label: `stream ${kind}`, sheet: false, route: word, run: (k) => k.stream(open(k)) });
  return out;
}

/** A phone's capabilities with those the `UNSENDABLE` requests need: bytes on the wire, read opens, the screencast's kind. */
export const CAPABLE = [...CARDS, 'rl2.bytes', 'rl2.read-open', 'rl2.browser-screencast'];

/**
 * The `UNSENDABLE` requests as a phone that lists `CAPABLE` sends them, each with the word the class's step gives it:
 * past step 2 (its input taken), `class` at step 3; a read open says that refusal as streams say every refusal of
 * authorization but `malformed`, `unavailable` and `read-only` (`readRefusal`): `grade`.
 */
export function capableRequests(appId: string): Array<{ label: string; route: string; word: string; run(walk: Walk): Promise<string> }> {
  const upload = { artifactId: WALK_ARTIFACT, name: 'walk.png', mime: 'image/png', bytes: new Uint8Array(8) };
  const out = [{ label: 'act artifacts.uploadAsset', route: routeOf('artifacts.uploadAsset', 'act', upload), word: 'class', run: (k: Walk) => k.act('artifacts.uploadAsset', toWire(upload)) }];
  for (const [kind, fields, input] of readOpens(appId)) out.push({ label: `stream ${kind}`, route: routeOf(READ_OPENS[kind], 'stream', input), word: 'grade', run: (k: Walk) => k.stream(fields) });
  return out;
}

/** Each caller's walk of the `UNSENDABLE` requests from a phone that lists `CAPABLE`, S's record set to its standing first. */
export async function walkCapable(k: Walk, kind: Kind): Promise<void> {
  for (const caller of callers(k.org)) {
    await k.step(`${caller.who}: its standing set`, async () => {
      kind.place(k.w, S, caller.fields);
      await k.quiet(50);
      return 'set';
    });
    for (const request of capableRequests(caller.id === S ? app(S) : app(NOWHERE))) {
      expect(request.route, `${request.label}: its route`).toBe('class');
      const segment = await k.step(`${caller.who}: ${request.label}`, () => request.run(k));
      expect(segment.word, segment.label).toBe(request.word);
    }
  }
}

/** The callers short of ownership: their standing on S (A's), and the id their requests name. */
export const callers = (org: Org): Array<{ who: string; fields: Fields; id: string }> => [
  { who: 'holds nothing on it (private)', fields: { owners: [org.A], access: 'private' }, id: S },
  { who: 'lists it', fields: { owners: [org.A], access: 'listed' }, id: S },
  { who: 'views it', fields: { owners: [org.A], access: 'private', shares: [{ member: org.B, grade: 'view' }] }, id: S },
  { who: 'converses on it', fields: { owners: [org.A], access: 'private', shares: [{ member: org.B, grade: 'converse' }] }, id: S },
  { who: 'approves by a share', fields: { owners: [org.A], access: 'private', shares: [{ member: org.B, grade: 'approve' }] }, id: S },
  { who: 'names an id no record names', fields: { owners: [org.A], access: 'listed' }, id: NOWHERE },
  { who: 'names an id that is no session id', fields: { owners: [org.A], access: 'listed' }, id: NOT_ID },
];

/** What a phone's put says beside its lines on a sheet its member owns: each answer's question as the sheet holds it now. */
export async function bound(w: SheetWorld, id: string, lines: readonly SheetLine[]): Promise<SheetBound[]> {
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
 * One world of a pair: S (A's, of `kind`) with a sheet or none, MINE (B's) with one, and B's phone listing the phone's
 * capability, admitted first. Unless `cold`, the door is located before anything is walked (B's Mac reads its own
 * sheet) and the operations the queries name are made, alike in both worlds; `cold`, nothing reads or puts before the
 * walk, so the door is first located by whatever the walk reads.
 */
export async function openWalk(kind: Kind, hidden: boolean, options: { cold?: boolean; capabilities?: string[] } = {}): Promise<Walk> {
  tracing = null;
  const org = await sheetOrg();
  const { A, B, a1, b1, bw } = org;
  const w = await tracedWorld();
  seedRecord(w.home, 'references', 'before', MINE);
  w.records.set({ lane: 'A', session: MINE, owners: [B] });
  if (hidden) seedRecord(w.home, 'references', 'before', S);
  kind.place(w, S, { owners: [A] });
  const phone = await w.open(bw, B, options.capabilities ?? CARDS);
  const admission = await admitted(phone);
  const [mac, a] = [await w.open(b1, B), await w.open(a1, A)];
  const none = () => phone.device.action({ machine: w.ref, action: 'sheet.put', args: {} });
  let ops: Ops;
  if (options.cold === true) ops = { unknown: none(), others: none(), formerly: none(), own: none() };
  else {
    expect(await mac.whole(MINE)).toMatchObject({ ok: true });
    await doorLocated(w);
    const others = (await a.put(S, [answer('desk-0000a001')])).action;
    kind.place(w, S, { owners: [B] });
    const formerly = (await phone.put(S, [answer('desk-0000b001')], blind('desk-0000b001'))).action;
    kind.place(w, S, { owners: [A] });
    const mine = [answer('desk-0000m001')];
    const own = (await phone.put(MINE, mine, await bound(w, MINE, mine))).action;
    ops = { unknown: none(), others, formerly, own };
  }
  const walk = new Walk(w, phone, org, ops, a);
  walk.segments.push(admission);
  // the walk's faults, read at each request, each counted as it fires
  const dispatch = w.services.dispatch;
  w.services.dispatch = async (owner, name, input, client): Promise<HostResponse> => {
    await walk.pass();
    const answered = await dispatch(owner, name, input, client);
    if (walk.failing.has(name)) {
      walk.fire(`rejects ${name}`);
      throw new Error(`the services' front went away (${name})`);
    }
    if (walk.timingOut.has(name)) {
      walk.fire(`timeout ${name}`);
      return { t: 'res', id: '0', ok: false, error: { code: 'timeout', message: `${name} timed out` } };
    }
    return answered;
  };
  for (const index of [w.index.endpoint, w.index.spine] as Array<{ ready(): boolean; of(session: string): unknown }>) {
    const [ready, of] = [index.ready.bind(index), index.of.bind(index)];
    index.ready = () => {
      const is = ready();
      if (!is) walk.fire('not ready');
      return is;
    };
    index.of = (id) => {
      if (w.index.endpointFails || w.index.spineFails) walk.fire('binding throws');
      return of(id);
    };
  }
  await walk.quiet(300);
  // the setup's messages, but for the phone's own put on S from when its member owned it (that owner's, of its sheet)
  walk.segments.push({ label: 'setup', word: 'set', messages: kept(phone.inbox.slice(admission.messages.length)).filter((m) => (m as { opId?: string }).opId !== ops.formerly.opId), trace: [] });
  return walk;
}

/**
 * The phone's admission: the endpoint's `h2` as it arrived, every field but the handshake's fresh randomness and its
 * proofs (the ephemeral key `e`, the nonce `n`, `sig`, `mac`) and the machine key's id (each world's machine has its
 * own key), and what the phone received with it.
 */
export async function admitted(phone: SheetDevice): Promise<Segment> {
  await sleep(100);
  expect(phone.handshake.map((h) => h.t), 'the endpoint’s handshake, kept').toEqual(['h2']);
  const h2 = phone.handshake.map((h) => {
    expect(typeof h.keyId, 'the machine key’s id').toBe('string');
    return Object.fromEntries(Object.entries(h).flatMap(([field, value]) => (FRESH_IN_HANDSHAKE.has(field) ? [] : [[field, field === 'keyId' ? '<the machine’s key>' : value]])));
  });
  return { label: 'admission', word: JSON.stringify(h2), messages: kept(phone.inbox.slice()), trace: [] };
}
const FRESH_IN_HANDSHAKE: ReadonlySet<string> = new Set(['e', 'n', 'sig', 'mac']);

/** A sheet world whose trace also says each read of the index's bindings the endpoint makes, by the session it names. */
export async function tracedWorld(): Promise<SheetWorld> {
  const w = await sheetWorld({ recheckRetryMs: [50, 50, 50, 50, 50] });
  const of = w.index.endpoint.of.bind(w.index.endpoint);
  (w.index.endpoint as { of(session: string): SheetIndexed }).of = (id) => {
    w.trace.push(`binding ${id}`);
    return of(id);
  };
  return w;
}

/** The door located, as the first read of any answerable sheet locates it (C6.1's N23). */
export async function doorLocated(w: SheetWorld): Promise<void> {
  for (let i = 0; !w.service.door().known; i++) {
    if (i > 500) throw new Error('the door was never located');
    await sleep(10);
  }
}

/** The faults a pair is walked under, beside the bindings ready, each with what counts it as fired. */
export const CONDITIONS: Array<{ what: string; apply(k: Walk): void; fires: string[] }> = [
  { what: 'the bindings not ready', apply: (k) => void (k.w.index.ready = false), fires: ['not ready'] },
  { what: '`sheet.session` rejecting', apply: (k) => void k.failing.add('sheet.session'), fires: ['rejects sheet.session'] },
  { what: '`sheet.cards` rejecting', apply: (k) => void k.failing.add('sheet.cards'), fires: ['rejects sheet.cards'] },
  {
    what: '`sheet.cardsBody` unable to verify the record',
    // C8 (M4's fix round): a body comes of its own verified read (`verifiedBody`), a page of `readVerified`
    apply: (k) =>
      void Object.assign(k.w.service, {
        readVerified: async () => {
          k.fire('not fresh');
          return { fresh: false };
        },
        verifiedBody: async () => {
          k.fire('not fresh');
          return { fresh: false };
        },
      }),
    fires: ['not fresh'],
  },
  { what: 'the session’s binding read throwing after the readiness held', apply: (k) => void ((k.w.index.endpointFails = true), (k.w.index.spineFails = true)), fires: ['binding throws'] },
  // apart: a `sheet.session` that times out leaves the part's check unprepared, so no `sheet.cards` would be asked
  { what: 'the machine answering `timeout` for `sheet.session`', apply: (k) => void k.timingOut.add('sheet.session'), fires: ['timeout sheet.session'] },
  {
    what: 'the machine answering `timeout` for `sheet.cards` and `sheet.cardsBody`',
    apply: (k) => ['sheet.cards', 'sheet.cardsBody'].forEach((name) => k.timingOut.add(name)),
    fires: ['timeout sheet.cards', 'timeout sheet.cardsBody'],
  },
];

/** The hidden sheet's changes, made in the changing world before each caller's walk (and waited out alike in both). */
const CHANGES: Array<[string, (w: SheetWorld) => void]> = [
  ['a question added', (w) => rewriteState(w.home, S, asked('Another question on the hidden sheet?', AT, 'toolu_01Walk0001'))],
  ['a question answered', (w) => rewriteState(w.home, S, closedAnswered('q2', ['Yes'], 'desk-0000c001', AT))],
  ['the record removed', (w) => rmSync(join(w.home, 'sheet', S), { recursive: true, force: true })],
  ['the record written again', (w) => void seedRecord(w.home, 'references', 'before', S)],
];

/**
 * The phone's own sheet read under a fault: its cards opened, read and closed, and a body of it, so a fault on a read
 * only an owner's request makes (`sheet.cards`, `sheet.cardsBody`) fires in both worlds; quiet before the callers walk.
 * Under the fault the part is worked out again on the re-check backoff for as long as the cards are open, so the
 * machine's dispatches pass a gate: the first `OWN_READS` go through and the next waits, so each world's part retries
 * the same number of times whatever the clock does, and a publication or a retry more in one world is a difference.
 * The cards close while that one waits, and it is let go after.
 */
export async function walkOwn(k: Walk): Promise<void> {
  await k.step('its own cards opened under the fault, then closed', async () => {
    k.gate(OWN_READS);
    try {
      const word = await k.cards({ lane: 'A', id: MINE }, 'own-cards', false);
      await k.heldOrQuiet(300);
      await k.unsub('own-cards');
      return word;
    } finally {
      k.open();
      await k.quiet(100);
    }
  });
  await k.step('a body of its own sheet', () => k.call('sheet.body', { session: MINE, of: { ref: README } }));
}
/** The dispatches the phone's own part may make under a fault before the next waits: several of its retries. */
const OWN_READS = 6;

/**
 * Each caller's walk of `which` (every request, or the labels named), S's record set to the caller's standing first; in
 * the world `changing`, the hidden sheet changed before each caller, the time after it a segment of its own.
 */
export async function walkCallers(k: Walk, kind: Kind, which: ReadonlySet<string> | null, changing: boolean | null): Promise<void> {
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

// ---- What is asserted of a walk -------------------------------------------------------------------------------------

/**
 * The two worlds' walks, segment by segment, each normalized for what differs between any two runs (ids, epochs, times).
 * `concurrent`: a segment where two things the device set going answer in an order of their own (a put's `done` and its
 * sheet's part read again; ownership lost while a held read is let go), so each stream's messages are compared in their
 * order, and what was asked and read as a whole, not interleaved.
 */
export function compare(x: Walk, y: Walk, what: string, concurrent = false): void {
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
export function printOnFailure(walks: () => Walk[]): void {
  onTestFailed(() => {
    for (const [i, k] of walks().entries()) process.stdout.write(`--- world ${i}\n${k.segments.map((s) => `${s.label} -> ${s.word}`).join('\n')}\n`);
  });
}

/**
 * V1's rule as words: on a sheet's name, and on the query of a sheet's put, a caller short of ownership hears `class`, a
 * word from its input alone, or the machine's `unavailable`; never another.
 */
const SHORT_OF_OWNERSHIP: ReadonlySet<string> = new Set(['class', 'not-offered', 'act-required', 'malformed', 'unavailable', 'refused class', 'not-received', 'expired']);
export function wordsShortOfOwnership(k: Walk): void {
  const sheet = new Set(requests(S, app(S)).flatMap((r) => (r.sheet ? [r.label] : [])));
  for (const segment of k.segments) {
    const request = segment.label.slice(segment.label.indexOf(': ') + 2);
    if (sheet.has(request)) expect(SHORT_OF_OWNERSHIP.has(segment.word), `${segment.label} -> ${segment.word}`).toBe(true);
  }
}

/**
 * Each request's route as authorization's first steps decide it: a request they end ends with their word (read from
 * the tables and its input, before anything of a session is read: nothing asked, nothing read); one the class's set lets
 * past them is decided later (something read, and not one of their words). Every input a session-naming caller sends
 * is one its step 2 takes.
 */
export function routesAsDecided(k: Walk): void {
  const routes = new Map<string, string | 'past' | null>();
  for (const caller of callers(k.org)) for (const r of requests(caller.id, caller.id === S ? app(S) : app(NOWHERE))) routes.set(`${caller.who}: ${r.label}`, r.route);
  const wrong: string[] = [];
  for (const segment of k.segments) {
    const route = routes.get(segment.label);
    if (route === undefined || route === null) continue;
    if (route === 'past') {
      if (BEFORE_THE_CLASS.has(segment.word) || segment.word === 'class' && segment.trace.length === 0) wrong.push(`${segment.label} -> ${segment.word} (past the class's step, it read ${segment.trace.length})`);
    } else if (segment.word !== route) wrong.push(`${segment.label} -> ${segment.word} (expected ${route})`);
  }
  expect(wrong).toEqual([]);
  // the inputs: none of a session-naming caller's is refused at step 2
  const untaken: string[] = [];
  for (const [id, appId] of [[S, app(S)], [NOWHERE, app(NOWHERE)]] as const)
    for (const r of requests(id, appId)) if (r.route === 'malformed' && !UNSENDABLE.has(r.label)) untaken.push(`${id === S ? 'S' : 'nowhere'}: ${r.label}`);
  expect(untaken).toEqual([]);
}

/** A `cards` subscription opened, its first `sheet.cards` held by the scene; answered by how it ends, once quiet. */
export async function cardsUntilEnded(k: Walk, ref: { lane: 'A' | 'B'; id: string }, sub: string): Promise<string> {
  const from = k.phone.inbox.length;
  await k.phone.channel.send({ t: 'sub', sub, session: ref, view: 'cards', cursor: null, credit: 1024 * 1024 } as ChannelMessage);
  const ended = await k.answer<{ reason: string }>(from, (x) => x.t === 'ended' && x.sub === sub);
  await k.quiet(200);
  return ended.reason;
}
