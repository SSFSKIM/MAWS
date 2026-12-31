// Remote reads (O10 M8; RL3, RL §6.2; Interfaces §G): the gate's `call` executor. What reaches it is authorized: offered
// as a call, graded `list` or `view` (anything higher is an act, `act-required`), held by the caller on its target.
//   - Lane B's engine-host reads (`session.status`, `.events`, `.pendingRequest`, `.pendingItems`, `.queue.list`,
//     `.catalog`, and from P5 O7 M2 a remote pane's: the context, usage, settings, models, rules, MCP and cost reads) go
//     through `dispatch` to the engine host, and its answer is the result. A host error `host_unavailable` or `timeout`
//     is `unavailable`; any other code passes through. P5 O7 M8: `fs.unfollow` goes only to an engine host whose
//     welcome lists `host.followOwners`, which lets go of the caller's own hold alone; an older one, which stops the
//     named follow whoever asks, is not asked (`unavailable`).
//   - Lane A's `sminos.rows`, `.diff`, `.output` and `.read` go down RL10 as DX2's frames on the caller's own upstream
//     subscription (named by the caller's `sub` on that session), as the hub carried a browser's: sminos answers on that
//     subscription, so the answer comes in its stream at its place in the sequence, and the result says it was asked.
//   - `endpoint.listings` answers the signed listing of every session on the machine the member holds `list` or more
//     on: the one the hub holds when it is current, else one signed for the asker alone. A `private` session's listing
//     leaves the machine only so, to its owners and shares (RL §6.2).
//   - `machine.check` (RW11 H1): what the machine says of its parts, looked at first where the caller may (machine-says.ts).
//   - A `machine` row (P5 O7 M2: a lane B session's record, app
//     events and history; O6's `machine.identity`) goes through `dispatch` to the machine's services as an engine-host
//     row goes to the engine host; anything else answers `unavailable`.
//   - P5 O7 M6: an `each-session` row (`attention.list`, `session.search`), admitted at `list` for the machine, answers for
//     every session: its input is held to the registry's schema here (authorization's step 2 skips a row that carries its
//     own grade), the machine's services answer it, and the answer keeps only the sessions the caller holds the
//     registry's grade on (`view`), each placed by its record. The cut is made as the answer goes, in one synchronous
//     step, against the records as they stand then. No placement widens a caller's rights (fix wave 2): a session is kept
//     only when the caller holds the grade on every placement the call saw of it, `session.get`'s answer and each one a
//     `session.changed` gave while the call was out, since neither is known to be the newer (the index publishes its
//     changes on a coalescing tick, so its live read can be ahead of what was heard). A caller below the floor learns
//     nothing of another session. A session the spine can't place answers `unavailable`. `session.search` answers at most
//     SESSION_SEARCH_LIMIT hits, so its input names the sessions the caller views (`sessions`, from `session.list`'s
//     records), applied by the store before its limit; a full page the cut still took hits from says `incomplete`.
//     RW10 X8: for a device that asked for terminal sessions it names pairs instead (`within`): a record, and whose words of it.
//   - P5 O8 M7b: `channel.history` takes the same shape over a project's to-human entries, its cut lane-aware
//     (channel-view.ts): a lane A entry ranked by its engine session's sminos record, a lane B one by its app session's
//     placements, a sheet entry by its pair (the question sheet's C7: its session's binding, looked up with the
//     placements, and every lane that applies to it); the journal is read until the caller's page is full of entries they
//     view, or it ends. Fix wave: a
//     project that isn't the org's answers no entries (asked, and as it goes); each entry goes under its opaque cursor
//     (channel-cursors.ts), and a `before` is one: one the endpoint didn't seal for the project, or of an entry the
//     caller doesn't view, answers no entries, after the one placement read either takes; the page goes only while all it
//     read still stands and nothing it passed by is viewable (else it is read again, `unavailable` past HISTORY_READS),
//     and a read goes on to the journal's end (or is `unavailable` past its bound), so `more` is exact.
//   - P5 O7 M5a: `library.list` takes the same shape over its rows: each row's own sessions (`LibraryRowSchema.sessions`,
//     the index's view of the artifact's links) are what it names, and a row is kept when the caller holds `view` on its
//     artifact by the `artifact` rule's predicate (artifacts.ts' `holdsArtifact`): on any one of its sessions, at every
//     placement the call saw of that session; a row with no session is the machine owners' alone. A machine owner holds
//     every artifact, so keeps every row. The listing is asked without its `kind`, so the counts per kind a caller is
//     answered are those of the rows it keeps, never of the machine's. The artifact rule's reads (`artifacts.get` and its kin) are answered as
//     their executor answers, their decision having placed the artifact.
//   - P5 O7 M5a2 fix wave 1: what an artifact answer says of sessions the caller doesn't view is withheld as it goes
//     (session-safe.ts): the reads that name sessions (SESSION_NAMING) through `SessionSafe`, `library.list`'s kept rows
//     through the same projection over its own placements; a listing filtered by a session the caller doesn't view
//     lists nothing, as one by a session nobody minted does (an id is never a capability). Fix wave 2: the machine's
//     owners too, whose rows are kept whole but told nothing of a member's private session.
//   - P5 O7 M5c: a page's lease reads go to the machine's services as any `machine` row; an open is kept with its artifact
//     in the channel's table (leases.ts), which holds at most LEASES_KEPT (an open past it `busy`, before the machine
//     hears it), and a close the machine answered drops it. `delivery.receipts`, admitted at `list`, keeps each receipt
//     whose artifact the member holds `view` on by the `artifact` rule's predicate, decided as the answer goes against the
//     placements the channel's cache holds then (a placement dropped meanwhile withholds its rows). `client.windowShown`
//     is the endpoint's own: the device's window report, `connectors.windowShown` under the channel's ref.
//   - P5 O7 M5c round 3: `artifacts.holdAssets` and `artifacts.releaseAssets` are the endpoint's own too: a remote
//     dashboard's snapshot holds, taken on the engine host and kept per channel (asset-holds.ts).
//   - P5 O7 M9: `machine.folders.list` goes to the machine's services as any `machine` row; one with `open: true` that
//     they answered keeps the protected folder it read in as opened by the caller (policy.ts' `MachineSetup`), which the
//     setup policy then lets them register a folder in. `session.trust.check` is asked of the machine as
//     `machine.setupTrust` on the directory the setup policy resolved and checked (`Granted.setup`), never the input.
//   - P5 O7 M5c review 1: an acquisition (`connectors.open`, `artifacts.holdAssets`) is bounded from the call's arrival
//     under the device's call deadline (acquire.ts): past it the call answers `timeout`, and what the machine answers
//     after it is let go of at once (the lease closed, the hold released) under the channel's ref.
//   - P5 O8 M6a: every `machine` request a call makes is read and written as the decision's reader (readers.ts), so
//     `session.get` answers the caller's own reading and `session.reader.update` writes and answers it. A member's
//     update that the machine took tells that member's other devices (`readerMoved`), as the spine's own change tells
//     the owners'. Fix wave F1: a reader's own request (READER_ROUTED) goes to the machine only while the decision that
//     named its reader stands, asked in the step it goes (the machine's owners may have changed since: an ex-owner must
//     never read or write as the owners); one that moved is decided again, once, through the gate, then `unavailable`.
//   - P5 O8 M6b: `record.policy` is the endpoint's own: the policies of the sessions the caller owns (`manage`), or of the
//     one named, read from sminos's member frames (record-policy.ts), decided as the answer goes against the ranks then;
//     `{supported: false}` while the connected sminos doesn't advertise `record`, `unavailable` with none connected.
//   - P5 O8 M4b: `endpoint.grants` is the endpoint's own: the machine's grant ledger read back, the caller's own entry, or
//     every member's for an owner of the machine (an admin, for an org-owned one), made as the answer goes from the head
//     the owners were read under (grants.ts' `grantsAnswer`), `unavailable` once that head moved.
//   - The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P5): `sheet.view`,
//     `sheet.lookup` and `sheet.body`, placed by the `sheet` rule, go to the machine's services as any `machine` row, and
//     their answer goes only while the caller still holds `view` on the session in the step it is sent (sheet-standing.ts:
//     the binding, the kind and the rank read then), else `grade`; a body whose encoding passes the channel's bound
//     answers `{kind: 'too-large'}` (N17). `sheet.list`, admitted at `list`, keeps the summaries with something on them
//     (N18) that the caller views in that step, and says the neutral door (N23).
//   - The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md §Q3, V4): the phone's
//     class reads a body as an owner of the session, at the admission and at the hand-over (`classFloor`, `class` for one
//     who lost it or whose session's binding could not be read: `refusedAs`), and its call goes to the machine as `sheet.cardsBody`, never `sheet.body`: the machine serves only a
//     reference of a question open now, and anything else, which it calls not allowed, is `class`; a failed read is
//     `unavailable`, its message not told.
//   - The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21): a sheet is
//     judged on its record's keeper (sheet-standing.ts). The machine's answer names the keeper and generation of the
//     record as it was read for it, and is handed over judged on the newer of that pair and the record's now, its pair
//     taken off; an answer that names none is `unavailable`. `sheet.list` keeps a record that fell back, or holds answers
//     not delivered, and names the session the conversation moved to only to a caller who views that session's sheet:
//     to any other it says `moved` and names nobody.
// Every dispatch carries the asking channel's `ClientRef` (P5 O7 M2). A result over the channel's message limit answers
// `too-large`. For a device that listed `rl2.bytes` (P5 O7 M5a), the input came decoded (gate.ts) and the output goes in the
// bytes codec's tagged form (bytes.ts), measured so. An acquisition so refused is given back here (GIVEN_BACK): the device
// holds nothing it could give back, and the hold, the channel client's, would stand while the channel does.
import { sendHistory } from './history-window';
import { randomUUID } from 'node:crypto';
import { MACHINE_CUSTOMIZED_CALL, type Customized, type Look, type LookInput } from '@shared/customized/contract';
import { marksUnder } from '@shared/customized/marks';
import { mawsOf } from '@shared/customized/maws';
import { MACHINE_CUSTOMIZED_TEXT_CALL, type TextInput } from '@shared/customized/act-files';
import { MACHINE_CUSTOMIZING_CALL, type CustomizingInput } from '@shared/customized/act';
import { MACHINE_STOPS_CALL, type StopsInput } from '@shared/machine/restart';
import { MACHINE_CHECK_CALL } from '@shared/machine/says';
import { STATED_CALL, StatedCallSchema } from '@shared/sessions/waited';
import { ConversationPointSchema, UNSAID } from '@shared/sessions/point';
import { standingOf, type StandingContext } from './standing';
import { MESSAGE_MAX_BYTES, packMessage, type CallMessage, type Listing, type SendAs, type Signed } from 'org-protocol';
import { ACQUIRE_WITHIN_MS, LATE, within } from './acquire';
import { ENGINE_CUSTOMIZE_FILES_CAPABILITY, ENGINE_LOOK_CAPABILITY, ENGINE_SPACES_CAPABILITY, FOLLOW_OWNERS_CAPABILITY } from '@shared/host/socket-protocol';
import type { CommandOutput } from '@shared/ipc/schema';
import type { LegacyRoute, Route } from '@shared/engine/route';
import { gradeOf, type SessionRank } from '@shared/ipc/grades';
import { SESSION_SEARCH_LIMIT, SESSION_SEARCH_SESSIONS_MAX } from '@shared/ipc/schema/session';
import { HISTORY_LIMIT_MAX, type HostEntry } from '@shared/ipc/schema/channel';
import { NEUTRAL_DOOR } from '@shared/sheet/view';
import { holdsArtifact, type ArtifactRanks, type CachedPlacement } from './artifacts';
import { holdsToSchema, type SessionRanks } from './authorize';
import { SearchOwners, type EndedScope } from './search-owners';
import { marksFor } from './board-mark';
import type { ChannelCursors } from './channel-cursors';
import { Epoch, judgeSheetsWithin, PlacementBook, prepare, publish, readViewable, SHEET_ATTEMPTS, verdictKey, viewableNow, type EntrySession } from './channel-view';
import { writeBytes } from './bytes';
import type { RemoteChannel } from './channels';
import type { Granted } from './gate';
import { isSessionRank, rankAtLeast, sessionRank } from './grades';
import type { AssetHolds } from './asset-holds';
import type { Leases } from './leases';
import type { SessionReport } from './listings';
import { OFFERS, type Offers } from './offers';
import { READER_ROUTED } from './readers';
import { placeListings, policies, unsupported, type HeldSession } from './record-policy';
import type { MachineSetup } from './policy';
import { isListed, listingWithdrawn, type Member, type RecordSays } from './rl10/members';
import { dispatchAs, type EndpointServices } from './services';
import type { RecordSource, SessionTarget } from './sources';
import { namedSessions, projectSessions, SESSION_NAMING, type SessionSafe } from './session-safe';
import { admitsItem, firstAsked, inAskedOrder, prepareOver, sheetSessionOf, successorsAsSeen, VIEWED, VIEWED_RUN } from './sheet-handover';
import { judgedOnce } from './judged-once';
import { classFloor, keptOfAnswer, NO_SESSION, prepareSheetStanding, refusedAs, sameKept, withoutKept, type SheetKept, type SheetStanding, type SheetStandingContext } from './sheet-standing';
import { namesSession, type SessionSubscription, type Subscription } from './subscriptions';
import { placeRecorded, recordedPlacement, SheetUnavailable, verifiedSheet, type Placement, type RecordPlacement, type SheetBindingSource } from './targets';
import { describedBy, Earlier, recordStep, withoutEarlier, type EndedReads } from './earlier';
import { cameOf, goesUnasked, holdsEarlier, holdsSession, whose, type Came, type Whose } from './whose-session';

/**
 * board 951, Landing 3's xhigh review: the calls that acquire a hold for the channel's client, by the call that gives it
 * back. `git.watch` answers the root's status, which a large working tree can take past the channel's bound.
 */
const GIVEN_BACK: Readonly<Record<string, string>> = { 'git.watch': 'git.unwatch' };

export type CallsContext = {
  stillAdmitted?(channel: RemoteChannel): boolean;
  standings?: StandingContext;
  waits?(): boolean;
  dispatch: EndpointServices['dispatch'];
  /** The caller's subscription by its id, and the upstream it holds (lane A). */
  subscription(channel: RemoteChannel, sub: string): Subscription | null;
  /** RW5: once the channel's view of a lane B session has its opening, whether it came; at once where there is no such view. */
  opened(channel: RemoteChannel, appSessionId: string): Promise<boolean>;
  upstreamOf(sub: SessionSubscription): { epoch: string; project: string; session: string; agentId: string | null } | null;
  /** A frame down RL10 to sminos. */
  toSminos(frame: object): void;
  /** The machine's sessions as sminos reports them, each with the id it is listed under (null: not yet). */
  members(): Array<{ member: Member; listingId: string | null; target: SessionTarget }>;
  records: RecordSource;
  machineOwners(): Promise<string[]>;
  recordFor(report: SessionReport): Promise<Signed<Listing> | null>;
  /** U9: what a lane B session's spine record says of its listing (rl10/members.ts' `recordSays`); absent in a suite. */
  recordSays?(listingId: string): RecordSays | null;
  /** P5 O7 M6: the member's ranks on the machine's sessions (`Authorizer.ranks`), for the `each-session` cut. */
  ranks(member: string, earlier?: boolean): Promise<SessionRanks>;
  ownership?(session: string, afterPacking: boolean): Promise<import('./rl10/ownership').OwnershipRead | null>;
  engineParked?(): boolean;
  searchOwners?(): 'many' | 'single' | null;
  ownerships?(sessions: readonly string[]): Promise<import('./rl10/ownership').OwnershipGroup | null>;
  watchEngine?(session: string | ReadonlySet<string>, changed: () => void): () => void;
  /** RW10 X8 (earlier.ts): sminos's statements of the sessions it dropped; absent, it makes none. */
  ended?: EndedReads;
  /** P5 O7 M5a2 fix wave 1: what an artifact answer says of sessions (session-safe.ts). */
  sessionSafe: SessionSafe;
  /** P5 O7 M5c: the leases each channel holds (leases.ts), and the `artifact` rule's placements (`delivery.receipts`' cut). */
  leases: Leases;
  artifacts: ArtifactRanks;
  /** P5 O7 M5c round 3: each channel's snapshot holds (asset-holds.ts). */
  assetHolds: Pick<AssetHolds, 'hold' | 'release'>;
  offers?: Offers;
  /** P5 O7 M5c review 1: the clock an acquisition's bound is read on (the gate's), and the bound (acquire.ts). */
  now(): number;
  acquireWithinMs?: number;
  /** P5 O7 M8: whether the engine host's welcome lists `capability` now (EndpointServices.engineHostLists). */
  engineHostLists(capability: string): boolean;
  /** RW10 X9: the same of the one a request would wake (EndpointServices.engineHostOffers). */
  engineHostOffers(capability: string): boolean;
  /** P5 O7 M9: the folders each member opened (the authorizer's own); absent, none is kept. */
  setup?: Pick<MachineSetup, 'listed' | 'opening'>;
  /** RW11 H1: `machine.check` for who is on the channel; absent, `unavailable`. */
  machineCheck?(channel: RemoteChannel): Promise<Step>;
  /** RW10 G11: `machine.customizing` (customize.ts), whose list it is asked in the step the answer goes in. */
  customizing?(member: string, input: CustomizingInput): Promise<Step>;
  /** RW11 H5: `machine.stops` (machine-restart.ts), its right asked in the step the answer goes in. */
  machineStops?(member: string, input: StopsInput): Promise<Step>;
  /** P5 O8 M7b fix wave: `channel.history`'s entries' cursors. */
  cursors: Pick<ChannelCursors, 'seal' | 'open'>;
  /** P5 O8 M6a: a member's own reading of a session changed (their `session.reader.update`), for their other devices. */
  readerMoved?(member: string, appSessionId: string): void;
  /**
   * P5 O8 M6b: what the connected sminos's hello advertised (null: none connected), and where a lane B listing's record is,
   * as the record acts place it (targets.ts' `placeRecord`), for `record.policy`.
   */
  sminos?(): readonly string[] | null;
  /** H8: whether the members held say what sessions there are: false from this process's start until sminos has restated them. */
  restated?(): boolean;
  placeRecord?(appSessionId: string): Promise<RecordPlacement>;
  /** P5 O8 M4b: `endpoint.grants` for `member`, the step that makes its answer as it goes (grants.ts' `grantsAnswer`). */
  grants?(member: string): Promise<() => Result>;
  /** The question sheet's C6.1: the index's bindings as read in a hand-over's step (the sheet's standing check). */
  sheetBindings: SheetBindingSource;
  /** The question sheet's C6.1 (§P7): both sides listed `rl2.sheet` on the channel (`Endpoint.sheetListed`); absent, never. */
  sheetListed?(channel: RemoteChannel): boolean;
  log(line: string): void;
};

/** RW7 (X6): an answer larger than this is bulk, where the device didn't say (a page, a diff, a file). */
const BULK_ANSWER_BYTES = 64 * 1024;
const OUTPUT_MAX_BYTES = MESSAGE_MAX_BYTES - 1024; // leave room for the result envelope
/** A launch's events go packed, including the journal read that competes with the replay when a host has no opening. */
const PACKED_ANSWERS: ReadonlySet<string> = new Set(['session.events', 'session.content', 'session.recentContent', 'session.earlier']);
/** How many reads a `channel.history` answer may take, what one read moving before it went, before it answers `unavailable`. */
export const HISTORY_READS = 3;

type Fields = Record<string, unknown>;
type Result = { ok: true; output: unknown; current?: () => boolean } | { ok: false; code: string; message?: string };
/**
 * What a run answers when its answer is made as it goes: the step taken as it is sent, which answers the result, or (the
 * question sheet's standing check, prepared again: sheet-standing.ts) a promise of the next such step.
 */
type Step = () => Result | Promise<Step>;
/**
 * P5 O7 M8: a forwarded failure's message reaches the device as the local IPC carries it (a missing file's `not found:
 * <path>` and the files service's refusal answer one code, `internal`, told apart by the message), at most this many
 * characters of it.
 */
export const FAILURE_MESSAGE_MAX = 512;
/** `message` within FAILURE_MESSAGE_MAX UTF-16 units, never cut between a surrogate pair's halves. */
export function failureMessage(message: string): string {
  if (message.length <= FAILURE_MESSAGE_MAX) return message;
  const end = /[\uD800-\uDBFF]/.test(message[FAILURE_MESSAGE_MAX - 1]) ? FAILURE_MESSAGE_MAX - 1 : FAILURE_MESSAGE_MAX;
  return message.slice(0, end);
}
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max = 256): v is string => typeof v === 'string' && v !== '' && v.length <= max;
const isInt = (v: unknown, min: number, max: number): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;

/**
 * Lane A's reads: each one's fields beside `session` and `sub`, and their checks (DX2's frames), held to the limits
 * sminos's plane holds them to (`sminos_plane.py`: TASK_ID, OUTPUT_TAIL_MAX, READ_ID_MAX, READ_WHAT, READ_ARGS_MAX). A
 * frame past them sminos passes by unanswered, so it is refused here, `malformed`, rather than said to be asked.
 */
const TASK_ID = /^[A-Za-z0-9_-]{1,64}$/;
const READ_WHAT = /^[a-z-]{1,32}$/;
const LANE_A: Record<string, { fields: Record<string, (v: unknown) => boolean>; optional?: Record<string, (v: unknown) => boolean>; agent: boolean }> = {
  'sminos.rows': { fields: { before: (v) => isText(v), limit: (v) => isInt(v, 1, 1000) }, agent: true },
  'sminos.diff': { fields: {}, agent: false },
  'sminos.output': { fields: { taskId: (v) => typeof v === 'string' && TASK_ID.test(v), tail: (v) => isInt(v, 1, 524_288) }, agent: true },
  'sminos.read': { fields: { id: (v) => isText(v, 64), what: (v) => typeof v === 'string' && READ_WHAT.test(v) }, optional: { args: (v) => isObject(v) && pythonJsonLength(v) <= 4096 }, agent: true },
};

/**
 * The length of `json.dumps(value)` in Python, as sminos measures a read's args (`len(json.dumps(args))`): `", "` and
 * `": "` between items, every character outside space..tilde escaped (`\u007f` and non-ASCII as `\uXXXX`, an astral
 * one as two), and a float as Python's repr writes it (`1e-07`, `1e-05`, where JavaScript writes `1e-7`, `0.00001`).
 */
function pythonJsonLength(value: unknown): number {
  if (typeof value === 'string') return pythonStringLength(value);
  if (typeof value === 'number') return pythonNumber(value).length;
  if (value === null || typeof value !== 'object') return (JSON.stringify(value) ?? 'null').length;
  const items = Array.isArray(value) ? value.map((v) => pythonJsonLength(v)) : Object.entries(value).map(([k, v]) => pythonStringLength(k) + 2 + pythonJsonLength(v));
  return 2 + items.reduce((a, b) => a + b, 0) + Math.max(0, items.length - 1) * 2;
}

function pythonStringLength(text: string): number {
  let n = 2;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x22 || c === 0x5c || c === 0x08 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d) n += 2;
    else n += c >= 0x20 && c <= 0x7e ? 1 : 6;
  }
  return n;
}

/** A JSON number as Python reads and writes it back: an integer as is; a float in repr's form. */
function pythonNumber(v: number): string {
  if (Number.isInteger(v)) return String(v);
  const [mantissa, exponent] = v.toExponential().split('e');
  const e = Number(exponent);
  return e < -4 || e >= 16 ? `${mantissa}e${e < 0 ? '-' : '+'}${String(Math.abs(e)).padStart(2, '0')}` : String(v);
}

/** The question sheet's C7: a `channel.history` read's ranks went stale under a sheet row's verdict: it is read again. */
class RanksStale extends Error {}

/** A reader's own request whose decision moved before it went (fix wave F1): the call is decided again. */
class DecisionMoved extends Error {}

/** A spine may know a later conversation than the one we judged. Scope before spending the budget,
 * newest first, and never return a prompt without its complete pasted bodies. */
function promptHistory(channel: RemoteChannel, decision: Granted, output: unknown): { entries: unknown[] } {
  const entries: unknown[] = [];
  const rows = isObject(output) && Array.isArray(output.entries) ? output.entries : [];
  let left = OUTPUT_MAX_BYTES - Buffer.byteLength('{"entries":[]}');
  for (let i = rows.length - 1; i >= 0; i--) {
    const row: unknown = rows[i];
    if (!isObject(row) || (decision.reader !== 'owner' && row.sessionId !== decision.target?.session)) continue;
    const bytes = Buffer.byteLength(JSON.stringify(writeBytes(channel, row))) + (entries.length ? 1 : 0);
    if (bytes > left) continue;
    left -= bytes;
    entries.push(row);
  }
  return { entries: entries.reverse() };
}

const sessionOf = (v: unknown): string | null => (isObject(v) && isText(v.appSessionId, 512) ? v.appSessionId : null);
/**
 * Items by their app sessions in attention's order (sheet-handover.ts' `firstAsked`: the earliest of the items given,
 * ties by the session's id), each session's in the order given (a stable sort).
 */
function bySession(items: unknown[]): unknown[] {
  const groups = new Map<string, unknown[]>();
  for (const item of items) {
    const id = sessionOf(item) ?? '';
    const group = groups.get(id);
    if (group === undefined) groups.set(id, [item]);
    else group.push(item);
  }
  return [...groups].map(([id, group]) => ({ id, key: firstAsked(group), group })).sort(inAskedOrder).flatMap(({ group }) => group);
}

/**
 * P5 O7 M6: each `each-session` row's answer, by the sessions it names: `attention.list`'s items, `session.search`'s
 * hits, each by its `appSessionId`; `keep` answers it with only what `kept` holds (a part naming no session is dropped).
 * `narrow`: the input naming the sessions the caller views, for a read that answers at most a limit of them, so the
 * limit is spent on those (milestone fix: `session.search`'s 50 hits); the cut stays the authorization.
 * P5 O7 M5a: `ask`, the input the machine is asked for; `keep` is told whether the caller owns the machine (the `artifact`
 * rule's short cut, which holds every row for them), and what they asked.
 * The UX wave (U9): `grade`, the rank the cut holds the caller to when it is not the command's own declared grade (the
 * archived sessions' read, `session.list`, admitted and declared at `list`, keeps only the archived records they hold
 * `manage` on).
 */
/** RW10 X8: the cuts by whose a thing is (whose-session.ts). */
type Cut = {
  spaces: boolean;
  hits(found: unknown[]): unknown[];
  /** Whose `came` is, of the record under the app session `id`, where the caller holds the grade on that. */
  whose(id: string, came: Came): Whose | null;
  /** A record, without what it says of an earlier conversation that isn't the caller's (earlier.ts). */
  record(record: Fields): Fields;
};
type EachSession = {
  grade?: SessionRank;
  sessions(output: unknown, input: unknown): string[];
  keep(output: unknown, kept: (id: string | null) => boolean, ownsMachine: boolean, input: unknown, cut: Cut): unknown;
  narrow?(input: Fields, sessions: string[]): Fields;
  ask?(input: unknown): unknown;
};
const rowsOf = (output: unknown): Fields[] => (isObject(output) && Array.isArray(output.rows) ? output.rows.filter(isObject) : []);
const rowSessions = (row: Fields): string[] => (Array.isArray(row.sessions) ? row.sessions.map(sessionOf).filter((id) => id !== null) : []);
/**
 * A caller's library listing, asked without its `kind` (`ask`): the counts are the kept rows', and the rows the kind's.
 */
/** The session a library listing is filtered by (`filter.appSessionId`), if any. */
const filteredBy = (input: unknown): string | null => (isObject(input) && isObject(input.filter) && isText(input.filter.appSessionId, 512) ? input.filter.appSessionId : null);

function keptByKind(output: Fields, input: unknown): Fields {
  const rows = rowsOf(output);
  const kind = isObject(input) && isObject(input.filter) ? input.filter.kind : undefined;
  const counts = Object.fromEntries(Object.keys(isObject(output.counts) ? output.counts : {}).map((k) => [k, rows.filter((row) => row.kind === k).length]));
  return { ...output, rows: kind === undefined ? rows : rows.filter((row) => row.kind === kind), counts };
}

/** The archived records of a `session.list` answer, each naming its app session. */
const archivedOf = (output: unknown): Array<Fields & { appId: string }> =>
  isObject(output) && Array.isArray(output.sessions) ? output.sessions.filter((record): record is Fields & { appId: string } => isObject(record) && isText(record.appId, 512) && record.archived === true) : [];

const EACH_SESSION: Record<string, EachSession> = {
  // The UX wave (U9, UC-7.4): the archived sessions' read behind Unarchive, each record kept for a caller who may manage
  // it, as its owners alone may unarchive it; the machine answers it under the caller's reader, so each kept record
  // carries their own reading. The read exists for Unarchive alone, so only archived records are kept: an unarchived one
  // never leaves the machine through it, and a machine's unarchived records (a remote spawn's carries its signed action)
  // never push the archived ones past the channel's ceiling (the whole-branch review's fix).
  'session.list': {
    grade: 'manage',
    sessions: (output) => archivedOf(output).map((record) => record.appId),
    keep: (output, kept, _owns, _input, { record: read }) => (isObject(output) ? { ...output, sessions: archivedOf(output).filter((record) => kept(record.appId)).map(read) } : output),
  },
  'attention.list': {
    sessions: (output) => (Array.isArray(output) ? output.map(sessionOf).filter((id) => id !== null) : []),
    keep: (output, kept) => (Array.isArray(output) ? output.filter((item) => kept(sessionOf(item))) : []),
  },
  'session.search': {
    sessions: (output) => (isObject(output) && Array.isArray(output.hits) ? output.hits.map(sessionOf).filter((id) => id !== null) : []),
    // A full page the cut took hits from may have left matches of the caller's own unsearched: said `incomplete`.
    // RW10 X8: `#eachSession` cuts and names the hits (each by the session its text is of), and this counts them.
    keep: (output, _kept, _owns, input, { hits }) => {
      if (!isObject(output)) return output;
      const found = Array.isArray(output.hits) ? output.hits : [];
      const shown = hits(found);
      if (isObject(input) && input.terminal === true) return { ...output, hits: shown }; // searched for the caller's alone
      return { ...output, hits: shown, incomplete: output.incomplete === true || (found.length >= SESSION_SEARCH_LIMIT && shown.length < found.length) };
    },
    narrow: (input, sessions) => ({ ...input, sessions }),
  },
  // RW10 G1: one waiting request of a terminal session, by the app session the attention feed groups it under. No such
  // request, one the caller may not view and one raised by another launch than the one there now read alike.
  'attention.request': {
    sessions: (_output, input) => (isObject(input) && isText(input.appSessionId, 512) ? [input.appSessionId] : []),
    keep: (output, _kept, _owns, input, { whose }) => {
      const { event, asked } = isObject(output) ? output : ({} as Fields);
      if (!isObject(event) || !isText(event.sessionId, 512) || !isObject(asked) || !isObject(input) || !isText(input.appSessionId, 512)) return { event: null };
      const found = whose(input.appSessionId, { session: event.sessionId, by: { launch: isText(asked.launch, 512) ? asked.launch : null } });
      return found?.lane === 'A' ? { event, asked } : { event: null };
    },
  },
  // P5 O7 M5a: the library's rows, each kept by the `artifact` rule over its own sessions.
  'library.list': {
    // A row's own sessions (its cut), every other it names (its creator, its last editor), each placed for the
    // projection, and the session the listing is filtered by.
    sessions: (output, input) => [...namedSessions('library.list', output), ...(filteredBy(input) === null ? [] : [filteredBy(input)!])],
    keep: (output, kept, ownsMachine, input, { spaces }) => {
      if (!isObject(output)) return output;
      // A listing by a session the caller doesn't view lists nothing, as one by a session nobody minted, whoever asks:
      // an id is no way to learn what a hidden session touched.
      const by = filteredBy(input);
      const listed = by === null || kept(by) ? rowsOf(output) : [];
      // A machine owner holds every artifact, so keeps every row; what any row says of a session the caller doesn't
      // view is withheld, theirs too (session-safe.ts).
      const rows = listed.filter((row) => holdsArtifact({ sessions: rowSessions(row), orphan: rowSessions(row).length === 0 }, ownsMachine, (id) => kept(id)));
      const projected = projectSessions('library.list', { ...output, rows }, (id) => kept(id), spaces);
      return isObject(projected) ? keptByKind(projected, input) : projected;
    },
    ask: (input) => {
      if (!isObject(input) || !isObject(input.filter) || input.filter.kind === undefined) return input;
      const filter: Fields = { ...input.filter };
      delete filter.kind;
      return { ...input, filter };
    },
  },
};

/** The folders and the sessions are read again at once only within this: a read may have waited for the machine's discovery. */
const FOLDERS_AGAIN_MS = 1000;

export class Calls {
  readonly #owners = new SearchOwners();
  readonly #finds = new Set<string>();
  /** Each `each-session` call in flight: every placement its sessions' records gave since its reads began. */
  readonly #heard = new Set<Map<string, Placement[]>>();
  /** RW10: each call for the folders in flight, every record told of a session since its reads began; null, removed. */
  readonly #moved = new Set<Map<string, (Fields | null)[]>>();
  /** P5 O8 M7b fix wave: each `channel.history` call in flight, its placements read by read (channel-view.ts). */
  readonly #books = new Set<PlacementBook>();
  /** The question sheet's C7: each `channel.history` call's epoch, which its verdicts on sheet rows are taken against. */
  readonly #epochs = new Set<Epoch>();

  constructor(private readonly ctx: CallsContext) {}

  /**
   * A machine event (`onEvent`): a session's record moved, which every `each-session` call in flight places it by; or,
   * for a `channel.history` call, was removed (placing the session nowhere).
   */
  event(owner: string, message: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || !isObject(message.payload)) return;
    // the question sheet's C7: an event that could move what a sheet row is ranked on spoils every verdict on one a
    // `channel.history` call took before it, and every attempt out (channel-view.ts' `Epoch`)
    if (message.name === 'session.changed' || message.name === 'session.removed' || message.name === 'sheet.changed') for (const epoch of this.#epochs) epoch.move();
    if (message.name === 'session.removed' && isText(message.payload.appSessionId, 512)) {
      for (const heard of this.#heard) heard.set(message.payload.appSessionId, [...(heard.get(message.payload.appSessionId) ?? []), null]);
      for (const book of this.#books) book.heard(message.payload.appSessionId, null);
      for (const moved of this.#moved) moved.set(message.payload.appSessionId, [...(moved.get(message.payload.appSessionId) ?? []), null]);
      return;
    }
    if (message.name !== 'session.changed' || (this.#heard.size === 0 && this.#books.size === 0)) return;
    const record = message.payload.record;
    if (!isObject(record) || !isText(record.appId, 512)) return;
    const placement = recordedPlacement(record.appId, record);
    for (const heard of this.#heard) heard.set(record.appId, [...(heard.get(record.appId) ?? []), placement]);
    for (const moved of this.#moved) moved.set(record.appId, [...(moved.get(record.appId) ?? []), record]);
    for (const book of this.#books) book.heard(record.appId, placement);
  }

  /**
   * The question sheet's C7: a session's record changed (an access record's, which need move no head and raise no
   * `session.changed`): every verdict on a sheet row a `channel.history` call took before it is spoiled.
   */
  accessChanged(session?: string): void {
    if (session) this.#owners.moved(session);
    for (const epoch of this.#epochs) epoch.move();
  }

  // Asked without a feed, including while this machine is still gathering records. Only a known session
  // can give a no. Check the records again as the answer goes: a no deletes the words on the other Mac.
  async #stated(dispatch: EndpointServices['dispatch'], member: string, input: unknown): Promise<Step> {
    const { sessions } = StatedCallSchema.parse(input);
    const { standings, records } = this.ctx;
    const ranks = await this.ctx.ranks(member);
    const heard = new Map<string, Placement[]>();
    this.#heard.add(heard);
    const reads = await Promise.all(sessions.map(async ({ lane, id }) => {
      const placed = lane === 'A' ? { target: { lane, session: id } } : await placeRecorded(id, dispatch).catch(() => null);
      if (!placed || !standings?.linked()) return () => null;
      const read = () => records.peek ? records.peek(placed.target) : records.record(placed.target);
      const record = read();
      if (!record) return () => null;
      const standing = await standingOf(standings, record, member).catch(() => null);
      const point = lane === 'B' && ranks.holds(placed, 'view') ? await dispatch('machine', 'session.point', { appSessionId: id }).catch(() => null) : null;
      return () => {
        if (lane === 'B' && heard.get(id)?.some((p) => p?.target.session !== placed.target.session)) return null;
        if (!ranks.current() || !standings.linked() || JSON.stringify(read()) !== JSON.stringify(record)) return null;
        if (!ranks.holds(placed, 'view')) return { appSessionId: id, standing: { yours: false, mark: null } };
        const conversation = point?.ok ? ConversationPointSchema.safeParse(point.value).data : null;
        return { appSessionId: id, standing, ...((lane === 'A' || this.ctx.waits?.()) && { waits: true }), ...(lane === 'B' && { conversation: conversation ?? UNSAID }) };
      };
    })).catch((error: unknown) => {
      this.#heard.delete(heard);
      throw error;
    });
    return () => {
      this.#heard.delete(heard);
      return { ok: true, output: { stated: reads.map((read) => read()) } };
    };
  }

  /** An authorized call, answered by its executor; `decision.askedAt`, its arrival, bounds an acquisition (acquire.ts). */
  execute(channel: RemoteChannel, m: CallMessage, decision: Granted = {}): void {
    const offers = this.ctx.offers ?? OFFERS;
    const row = Object.hasOwn(offers.commands, m.name) ? offers.commands[m.name] : undefined;
    // A record can survive the link that attested to it. Even on a live link a new statement may be on its way in.
    const sessionCurrent = () => decision.target !== undefined && decision.stands?.() === true && this.ctx.records.linked?.() !== false && this.ctx.records.knows?.(decision.target.session) !== false;
    const answer = (result: Result, current?: () => boolean) => {
      if (channel.closed) return;
      if (!result.ok) return void channel.send({ t: 'result', id: m.id, ok: false, error: { code: result.code, ...(result.message === undefined ? {} : { message: result.message }) } });
      const output = writeBytes(channel, result.output);
      // the question sheet's C6.1 (N17): a sheet's body past the bound is the remote result's own `too-large`
      const bytes = Buffer.byteLength(JSON.stringify(output ?? null));
      if (bytes > OUTPUT_MAX_BYTES) {
        const release = Object.hasOwn(GIVEN_BACK, m.name) && row?.executor === 'machine' ? GIVEN_BACK[m.name] : undefined;
        const [name, input] = m.name === 'folder.git.watch' && decision.folder !== undefined ? ['folder.asked', { command: 'folder.git.unwatch', input: m.input, by: decision.folder }] : [release, m.input === null ? undefined : m.input]; // RW9 F4
        if (name !== undefined) {
          const failed = (why: string) => this.ctx.log(`endpoint: a \`${m.name}\` refused too-large was not given back: ${why}`);
          asReader('machine', name, input).then((given) => given.ok || failed(given.error.message), (error: unknown) => failed((error as Error).message));
        }
        return void channel.send(m.name === 'sheet.body' && row?.target === 'sheet' ? { t: 'result', id: m.id, ok: true, output: { kind: 'too-large' } } : { t: 'result', id: m.id, ok: false, error: { code: 'too-large' } });
      }
      const answered = { t: 'result' as const, id: m.id, ok: true as const, output };
      // RW7 (X6): the device says whether it is for the screen; else a large one is bulk
      const as: SendAs = { flow: `call:${m.id}`, as: m.as ?? (bytes > BULK_ANSWER_BYTES ? 'bulk' : 'live') };
      if (current) as.start = () => {
        try {
          if (current()) return true;
        } catch { /* no proof, no answer */ }
        // The answer waited for its turn. Let the scheduler finish dropping it before sending the refusal.
        queueMicrotask(() => answer({ ok: false, code: 'unavailable' }));
        return false;
      };
      // RW5: what a launch was opened without goes packed, to a device that reads it so
      if (!PACKED_ANSWERS.has(m.name) || !channel.capabilities.includes('rl2.light-opening')) return void channel.send(answered, as);
      packMessage(answered).then((packed) => void channel.send(packed, as), () => void channel.send({ t: 'result', id: m.id, ok: false, error: { code: 'too-large' } }));
    };
    const asReader = dispatchAs(this.ctx.dispatch, channel.client, decision.reader);
    const dispatch: EndpointServices['dispatch'] = (owner, name, input) => (owner === 'machine' && READER_ROUTED.has(name) && decision.stands?.() === false ? Promise.reject(new DecisionMoved()) : asReader(owner, name, input));
    if ((m.name === 'history.window' || m.name === 'history.find' || m.name === 'history.result') && row?.executor === 'endpoint') {
      const heard = new Map<string, Placement[]>();
      this.#heard.add(heard);
      void sendHistory(this.ctx, channel, m, decision, dispatch, heard, this.#finds).finally(() => this.#heard.delete(heard));
      return;
    }
    // an acquisition's bound, from the call's arrival (acquire.ts), read by the two rows that acquire
    const by = () => (decision.askedAt ?? this.ctx.now()) + (this.ctx.acquireWithinMs ?? ACQUIRE_WITHIN_MS);
    // What runs answers a result, or (an `each-session` row) the step that makes it, taken as the answer goes.
    let run: Promise<Result | Step>;
    if (decision.missing === true) run = Promise.resolve({ ok: false, code: 'internal', message: failureMessage(`cannot change to '${(m.input as { directory: string }).directory}': No such file or directory`) }); // git's own words there, git not run
    else if (m.name === 'sheet.list' && row?.target === 'each-session') run = this.#sheetList(dispatch, channel.member, m);
    else if (row?.target === 'sheet') run = this.#sheet(dispatch, channel, m);
    else if (row?.target === 'each-session' && m.name === 'channel.history') run = this.#channelHistory(dispatch, channel.member, m);
    else if (row?.target === 'each-session') run = this.#eachSession(dispatch, channel, m);
    else if (m.name === 'connectors.open' && row?.executor === 'machine') run = this.#open(dispatch, channel, m, by());
    else if (m.name === 'connectors.close' && row?.executor === 'machine') run = this.#close(dispatch, channel, m);
    else if (m.name === 'delivery.receipts' && row?.executor === 'machine') run = this.#receipts(dispatch, channel, m);
    else if (m.name === 'client.windowShown' && row?.executor === 'endpoint') run = this.#windowShown(dispatch, m);
    else if (m.name === 'artifacts.holdAssets' && row?.executor === 'endpoint') run = this.ctx.assetHolds.hold(channel, m.input, by());
    else if (m.name === 'artifacts.releaseAssets' && row?.executor === 'endpoint') run = this.ctx.assetHolds.release(channel, m.input);
    else if ((row?.executor === 'engine-host' || row?.executor === 'machine') && row.target === 'artifact' && SESSION_NAMING.has(m.name)) run = this.#sessionSafe(dispatch, row.executor, channel.member, m);
    else if (m.name === 'fs.unfollow' && row?.executor === 'engine-host' && !this.ctx.engineHostLists(FOLLOW_OWNERS_CAPABILITY)) run = Promise.resolve(this.#unownedUnfollow());
    else if (m.name === 'machine.folders.list' && row?.executor === 'machine') run = this.#folders(dispatch, channel.member, m);
    else if (m.name === 'session.projects.list' && row?.executor === 'machine') run = this.#projects(dispatch, channel.member, m);
    else if (m.name === MACHINE_CUSTOMIZING_CALL) run = this.ctx.customizing?.(channel.member, m.input as CustomizingInput) ?? Promise.resolve({ ok: false, code: 'unavailable' });
    else if (m.name === MACHINE_CUSTOMIZED_TEXT_CALL) run = this.#customizedText(dispatch, m, decision);
    else if (m.name === MACHINE_CUSTOMIZED_CALL) run = this.#customized(dispatch, m, decision);
    else if (m.name === 'spaces.instructions' && !this.ctx.engineHostOffers(ENGINE_SPACES_CAPABILITY)) run = Promise.resolve({ ok: false, code: 'not-offered' });
    else if (row?.owners === 'member' && m.name.startsWith('folder.')) run = this.#folder(dispatch, channel.member, m, decision); // RW9 F1
    else if (m.name === 'session.trust.check' && row?.executor === 'machine') run = this.#setupTrust(dispatch, m, decision);
    else if (m.name === 'session.projects.resolve' && row?.executor === 'machine') run = this.#resolve(dispatch, m, decision);
    else if (m.name === 'session.reader.update' && row?.executor === 'machine') run = this.#readerUpdate(dispatch, channel.member, m, decision);
    else if (m.name === 'engine.models' && row?.executor === 'engine-host') run = this.#launchModels(dispatch, m);
    else if (m.name === 'ownerChannel.folds' && row?.executor === 'machine') {
      const conversation = decision.target?.session;
      run = conversation === undefined ? Promise.resolve({ ok: false, code: 'unavailable' }) : this.#forward(dispatch, 'machine', { ...m, input: { ...(m.input as object), conversation } });
    } else if ((m.name === 'session.fates' || m.name === 'session.worktree.preview' || m.name === 'session.deletions.preview') && row?.executor === 'machine') run = this.#ownerRead(dispatch, channel.member, m, decision);
    else if (m.name === 'session.get' && decision.target?.lane === 'A') run = this.#terminalRecord(dispatch, channel.member, m, decision.target.session, decision);
    else if (m.name === 'session.get' || m.name === 'session.terminalRecord') run = this.#forward(dispatch, 'machine', m).then((result) => this.#recordOf(channel.member, result, decision));
    else if (m.name === 'session.recentContent' && row?.executor === 'engine-host') run = this.ctx.opened(channel, (m.input as { appSessionId: string }).appSessionId).then((went) => (went ? this.#forward(dispatch, 'engine-host', m) : { ok: true, output: { recent: null } })); // RW5
    else if (row?.executor === 'engine-host' || row?.executor === 'machine') run = this.#forward(dispatch, row.executor, m);
    else if (row?.executor === 'sminos' && Object.hasOwn(LANE_A, m.name)) run = Promise.resolve(this.#laneA(channel, m));
    else if (m.name === 'record.policy' && row?.executor === 'endpoint') run = this.#recordPolicy(channel.member, m.input);
    else if (m.name === MACHINE_CHECK_CALL) run = this.ctx.machineCheck?.(channel) ?? Promise.resolve({ ok: false, code: 'unavailable' });
    else if (m.name === MACHINE_STOPS_CALL) run = this.ctx.machineStops?.(channel.member, m.input as StopsInput) ?? Promise.resolve({ ok: false, code: 'unavailable' });
    else if (m.name === STATED_CALL) run = this.#stated(dispatch, channel.member, m.input);
    else if (m.name === 'endpoint.grants' && row?.executor === 'endpoint') run = this.ctx.grants?.(channel.member) ?? Promise.resolve({ ok: false, code: 'unavailable' });
    else if (m.name === 'endpoint.listings') run = this.ctx.restated?.() === false ? Promise.resolve({ ok: false, code: 'unavailable' }) : this.#listings(channel.member).then((listings) => ({ ok: true as const, output: { listings } }));
    else run = Promise.resolve({ ok: false, code: 'unavailable' });
    const failed = (error: unknown) => {
      if (error instanceof DecisionMoved) return channel.closed ? undefined : decision.again === undefined ? answer({ ok: false, code: 'unavailable' }) : decision.again();
      this.ctx.log(`endpoint: a \`${m.name.slice(0, 64)}\` call failed: ${(error as Error).message}`);
      answer({ ok: false, code: 'unavailable' });
    };
    // A step is taken in the step its answer is sent; one that hands back a later step is taken again when that is ready.
    const settle = (result: Result | Step): void => {
      let made: Result | Promise<Step>;
      try {
        made = typeof result === 'function' ? result() : result;
      } catch (error) {
        return failed(error);
      }
      if (made instanceof Promise) return void made.then(settle, failed);
      // A draft may be the owners' private words. A share or ownership change while the index read it
      // invalidates the answer as well as admission. Decide again with the current reader (at most once).
      if ((m.name === 'session.terminalDraft.get' || m.name === 'session.drafts.get' || m.name === 'session.history.list') && decision.stands?.() === false) return failed(new DecisionMoved());
      // Private setup and Space fields must still be theirs after waiting for a turn on the channel.
      const library = m.name === 'library.list' || m.name === 'library.get' || m.name === 'artifacts.get' || m.name === 'artifacts.list';
      if ((library || m.name === MACHINE_CUSTOMIZED_CALL || m.name === MACHINE_CUSTOMIZING_CALL || m.name === 'library.spaces' || m.name === 'spaces.instructions') && made.ok) return answer(made, () => decision.stands?.() !== false);
      if (m.name === 'ownerChannel.folds' && made.ok) return answer(made, sessionCurrent);
      if (m.name === 'mods.list' && made.ok) {
        // Only this chat's override and its default, never the machine's summaries or style names.
        const rows = Array.isArray(made.output) ? made.output.filter(r => r.id === 'maws.to-human').map(({ id, name, description, version, enabled, source, perSession, pending }) =>
          ({ id, name, description, version, enabled, source, perSession, pending })) : [];
        return answer({ ok: true, output: rows }, sessionCurrent);
      }
      if (m.name === 'session.history.list' && made.ok) return answer({ ok: true, output: promptHistory(channel, decision, made.output) }, sessionCurrent);
      answer(made, made.ok ? made.current : undefined);
    };
    run.then(settle, failed);
  }

  /** The sheet's standing check for `member` (sheet-standing.ts), over the call's own dispatch. */
  #standing(member: string, dispatch: EndpointServices['dispatch']): () => Promise<SheetStanding> {
    const ctx: SheetStandingContext = { ranks: (who) => this.ctx.ranks(who), dispatch, bindings: this.ctx.sheetBindings, records: this.ctx.records };
    return () => prepareSheetStanding(member, ctx);
  }

  /**
   * The question sheet's C6.1 (§P5): a sheet's view, lookup or body. The standing check is prepared first and judged in
   * the step the read goes to the machine, so a caller who is below `view` by then (the binding moved while the gate
   * decided) starts no read of the record, and no read that would move the door (N23); then the read, forwarded as any
   * `machine` read; then the answer made in the step it is sent, judged again: the machine's answer (a failure too, one
   * whose dispatch rejected among them) only while the caller holds `view` on the session then, else `grade`. A body over
   * the channel's bound is `too-large` as the remote result's own answer (N17, `execute`'s one bound), so the registry's
   * `sheet.body` never meets it.
   */
  async #sheet(dispatch: EndpointServices['dispatch'], channel: RemoteChannel, m: CallMessage): Promise<Result | Step> {
    const session = isObject(m.input) && typeof m.input.session === 'string' ? m.input.session : null;
    if (session === null) return { ok: false, code: 'malformed' };
    const prepare = this.#standing(channel.member, dispatch);
    const unavailable = (): Result => ({ ok: false, code: 'unavailable' });
    const ready = async (): Promise<SheetStanding | null> => {
      try {
        return await prepare();
      } catch (error) {
        if (!(error instanceof SheetUnavailable)) throw error;
        this.ctx.log(`endpoint: a \`${m.name}\` read not started: ${error.message}`);
        return null;
      }
    };
    const floor = classFloor(channel.clientClass, 'view');
    const verdictOf = (step: SheetStanding, answered?: SheetKept): Result | null => {
      const verdict = step(session, floor, answered);
      if (verdict.is === 'moved') return null;
      if (verdict.is === 'holds') return { ok: true, output: undefined };
      const word = refusedAs(channel.clientClass, verdict);
      return word === 'unavailable' ? unavailable() : { ok: false, code: word };
    };
    // the admission, in the step the read is dispatched (rule 2: `moved` prepares again, once): a refusal here is the
    // answer, and nothing is read
    let standing = await ready();
    if (standing === null) return unavailable();
    let admission = verdictOf(standing);
    if (admission === null) {
      standing = await ready();
      if (standing === null) return unavailable();
      admission = verdictOf(standing) ?? unavailable();
    }
    if (!admission.ok) return admission;
    // a machine that failed to answer is a failure as any other, told only to a caller who still views the session
    const read = () => (channel.clientClass === 'web-cards' && m.name === 'sheet.body' ? this.#cardsBody(dispatch, session, m) : this.#forward(dispatch, 'machine', m)).catch((error: unknown) => this.#unanswered(m, error));
    // C8 (N21; M4's fix round): an answer rests on its own provenance, the record's as that read found it. At its hand-over
    // the record is verified on the disk (`verifiedSheet`): an answer the record moved past since it was read (another
    // keeper, or a fallback that changed what its outcomes say) is judged on the record now, refused where the caller no
    // longer stands, else read again, once; one that still differs, or names no provenance, is `unavailable`. A failure
    // names nothing of a record, and goes as any.
    let result: Result;
    let answered: SheetKept | undefined;
    for (let reads = 0; ; reads++) {
      result = await read();
      // asked whatever the read answered, so what the machine is asked does not tell a sheet from none (N23)
      let now: SheetKept | SheetUnavailable;
      try {
        now = await verifiedSheet(session, dispatch);
      } catch (error) {
        if (!(error instanceof SheetUnavailable)) throw error;
        now = error;
      }
      if (!result.ok) break;
      const named = keptOfAnswer(result.output);
      if (named === null || now instanceof SheetUnavailable) {
        this.ctx.log(`endpoint: a \`${m.name}\` answer not handed over: ${now instanceof SheetUnavailable ? now.message : 'it named no keeper'}`);
        return unavailable();
      }
      answered = named;
      if (sameKept(named, now)) break;
      const moved = verdictOf(standing, now) ?? unavailable();
      if (!moved.ok || reads >= 1) return moved.ok ? unavailable() : moved;
    }
    // handed over only where the step judges the answer's own provenance, its pair taken off and every successor it names
    // as the caller may see it
    const told = result;
    const kept = answered;
    const judge = (step: SheetStanding): Result | null => {
      const verdict = step(session, floor, kept);
      if (verdict.is === 'moved') return null;
      if (verdict.is !== 'holds') {
        const word = refusedAs(channel.clientClass, verdict);
        return word === 'unavailable' ? unavailable() : { ok: false, code: word };
      }
      if (!told.ok) return told;
      return kept !== undefined && sameKept(verdict, kept) ? { ok: true, output: successorsAsSeen(step, withoutKept(told.output)) } : unavailable();
    };
    return judgedOnce(standing, prepare, judge, unavailable, SheetUnavailable);
  }

  /**
   * The question sheet's C6.1 (§P5): the machine's sheets, cut per session as the answer goes. The summaries with
   * something on them are kept (N18); the standing check is prepared whatever was kept (N4); in the step the answer is
   * sent, bindings that cannot be read are `unavailable` whatever was kept, and each summary goes only where the caller
   * views its session then (one whose own binding read fails is withheld). The door is always the neutral one: its state is the machine's, moved by anyone's read (N23).
   */
  async #sheetList(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage): Promise<Result | Step> {
    if (!holdsToSchema(m.name, m.input)) return { ok: false, code: 'malformed' };
    // the machine's failure, told after the bindings' readiness as its list would be
    let failure: Result | null = null;
    let listed: Fields[] = [];
    try {
      const response = await dispatch('machine', 'sheet.list', {});
      if (!response.ok) failure = { ok: false, code: response.error.code === 'host_unavailable' || response.error.code === 'timeout' ? 'unavailable' : response.error.code };
      else listed = isObject(response.value) && Array.isArray(response.value.sessions) ? response.value.sessions.filter(isObject) : [];
    } catch (error) {
      failure = this.#unanswered(m, error);
    }
    // C8 (M4): a record that fell back, or holds answers not delivered, is kept for its life, as the local overview lists it
    const something = (summary: Fields) => summary.unreadable === true || typeof summary.movedTo === 'string' || [summary.open, summary.queued, summary.pending, summary.hidden, summary.notDelivered].some((count) => typeof count === 'number' && count > 0);
    const kept = listed.filter(something);
    const prepare = this.#standing(member, dispatch);
    const unavailable = (): Result => ({ ok: false, code: 'unavailable' });
    let standing: SheetStanding;
    try {
      standing = await prepare();
    } catch (error) {
      if (!(error instanceof SheetUnavailable)) throw error;
      this.ctx.log(`endpoint: a \`sheet.list\` answer not sent: ${error.message}`);
      return unavailable();
    }
    const judge = (step: SheetStanding): Result | null => {
      // the bindings' readiness and the ranks, before any session: alike whatever the machine lists
      const first = step(NO_SESSION, 'view');
      if (first.is === 'moved') return null;
      if (first.is === 'unavailable') return unavailable();
      if (failure !== null) return failure;
      const sessions: Fields[] = [];
      for (const summary of kept) {
        if (typeof summary.session !== 'string') continue;
        const verdict = step(summary.session, 'view');
        if (verdict.is === 'moved') return null;
        // a summary whose binding cannot be read is withheld, as one not viewed: only the source-wide readiness above may
        // answer the whole list `unavailable`, or a caller who views nothing could tell a sheet from no sheet (N23)
        if (verdict.is === 'holds') sessions.push(successorsAsSeen(step, summary));
      }
      return { ok: true, output: { sessions, door: NEUTRAL_DOOR } };
    };
    return judgedOnce(standing, prepare, judge, unavailable, SheetUnavailable);
  }

  /**
   * The question sheet's C6.3 (V4): the phone's body, asked of the machine as `sheet.cardsBody` with the reference's hash
   * (step 3 let only that form through): the body where the machine allows it, `class` where it does not, and any failure
   * `unavailable` with nothing of its message.
   */
  async #cardsBody(dispatch: EndpointServices['dispatch'], session: string, m: CallMessage): Promise<Result> {
    const of = isObject(m.input) && isObject(m.input.of) ? m.input.of : null;
    if (of === null || typeof of.ref !== 'string') return { ok: false, code: 'class' };
    const response = await dispatch('machine', 'sheet.cardsBody', { session, ref: of.ref });
    if (!response.ok) {
      this.ctx.log(`endpoint: a phone's \`sheet.body\` was not read: ${response.error.code}`);
      return { ok: false, code: 'unavailable' };
    }
    const answer = response.value;
    // C8 (N21): the body with the pair of the record that gave it, which the hand-over judges and takes off
    if (isObject(answer) && answer.allowed === true && isObject(answer.body)) return { ok: true, output: { ...answer.body, ...(keptOfAnswer(answer) ?? {}) } };
    return { ok: false, code: 'class' };
  }

  /** The question sheet's C6.1: a sheet read the machine never answered (its dispatch rejected), as the failure it is answered by. */
  #unanswered(m: CallMessage, error: unknown): Result {
    if (error instanceof DecisionMoved) throw error;
    this.ctx.log(`endpoint: a \`${m.name}\` call failed: ${(error as Error).message}`);
    return { ok: false, code: 'unavailable' };
  }

  /** P5 O7 M8: a remote unfollow an engine host without follow ownership would apply to every client's follow. */
  #unownedUnfollow(): Result {
    this.ctx.log(`endpoint: the engine host does not list \`${FOLLOW_OWNERS_CAPABILITY}\`: a remote \`fs.unfollow\` answered unavailable, since it would stop another client's follow`);
    return { ok: false, code: 'unavailable' };
  }

  /** P5 O8 M6a: a reader's update, which a member's other devices hear of once the machine took it (an owner's, the spine says). */
  async #readerUpdate(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage, decision: Granted): Promise<Result> {
    const result = await this.#forward(dispatch, 'machine', m);
    const appSessionId = result.ok ? sessionOf(result.output) : null;
    if (appSessionId !== null && decision.reader !== undefined && decision.reader !== 'owner') this.ctx.readerMoved?.(member, appSessionId);
    return result;
  }

  /**
   * RW10 X8: the machine's folders whole for who owns it or may start work here; for any other member those a session they
   * may list is in, by the rule the listing itself goes by. The answer says nothing of the rest: `order` is counted anew,
   * `revision`, which every change of the index moves, is 0, and a read that failed says only that. Both reads are asked
   * together (they share one discovery wake, discovery-wake.ts) and must tell of one revision of the index: a folder's id
   * can be given another place (`session.projects.relocate`). A session that is told of otherwise while they are out counts
   * for no folder: which came first isn't known, and the next list has it.
   */
  async #projects(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage): Promise<Result | (() => Result)> {
    const unavailable = (): Result => ({ ok: false, code: 'unavailable' });
    const heard = new Map<string, Placement[]>();
    const moved = new Map<string, (Fields | null)[]>();
    const asked = Date.now();
    this.#heard.add(heard);
    this.#moved.add(moved);
    const stop = () => (this.#heard.delete(heard), this.#moved.delete(moved));
    const done = (result: Result): Result => (stop(), result);
    try {
      const ranks = await this.ctx.ranks(member);
      if (ranks.ownsMachine() || ranks.holdsRight('spawn')) {
        const whole = await this.#forward(dispatch, 'machine', m);
        return () => done(ranks.current() ? whole : unavailable());
      }
      let read: { folders: Fields; sessions: Fields[] } | null = null;
      for (let tries = 0; read === null && tries < 3 && Date.now() - asked < FOLDERS_AGAIN_MS; tries += 1) {
        const [folders, listed] = await Promise.all([this.#forward(dispatch, 'machine', m), dispatch('machine', 'session.list', { includeArchived: true })]);
        if (!folders.ok || !isObject(folders.output) || !listed.ok || !isObject(listed.value) || !Array.isArray(listed.value.sessions)) return done(unavailable());
        if (folders.output.revision === listed.value.revision) read = { folders: folders.output, sessions: listed.value.sessions.filter(isObject) };
      }
      if (read === null) return done(unavailable());
      const { folders, sessions } = read;
      return () => {
        stop();
        if (!ranks.current() || this.ctx.records.linked?.() === false) return unavailable();
        const gone = new Set<string>();
        const terminals = new Set<string>();
        for (const { member: reported, target } of this.ctx.members()) {
          if (listingWithdrawn(reported)) gone.add(target.session);
          else if (target.lane === 'A') terminals.add(target.session);
        }
        const theirs = new Set<unknown>();
        for (const record of sessions) {
          if (!isText(record.appId, 512) || !isText(record.engineSessionId, 512) || theirs.has(record.projectId) || gone.has(record.engineSessionId)) continue;
          const told = moved.get(record.appId) ?? [];
          if (told.some((one) => one === null || one.projectId !== record.projectId)) continue;
          // An archived session is listed to nobody but who manages it (`session.list`); a terminal by its state alone.
          const archived = [record, ...told].some((one) => one?.archived === true);
          const grade = archived && !terminals.has(record.engineSessionId) ? 'manage' : 'list';
          if ([recordedPlacement(record.appId, record), ...(heard.get(record.appId) ?? [])].every((placement) => holdsSession(ranks, placement, grade))) theirs.add(record.projectId);
        }
        const kept = (rows: unknown) => (Array.isArray(rows) ? rows.filter((row) => isObject(row) && theirs.has(row.id)).map((row: Fields, order) => ({ ...row, order })) : []);
        return { ok: true, output: { projects: kept(folders.projects), revision: 0, ...(folders.rows !== undefined && { rows: kept(folders.rows) }) } };
      };
    } catch (error) {
      this.ctx.log(`endpoint: the list of folders could not be cut: ${(error as Error).message}`);
      return done(unavailable());
    }
  }

  /** P5 O7 M9: the folder list, an answered open kept as the caller's. */
  async #folders(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage): Promise<Result> {
    const result = await this.#forward(dispatch, 'machine', m);
    if (result.ok) await this.ctx.setup?.listed(member, m.input);
    return result;
  }

  /**
   * RW9 F1: a call on a folder no session is in, handed to the services with who asks. It goes, and its answer goes back,
   * only while the decision stands: an owner who stopped being one meanwhile hears that and nothing of the folder. A watch
   * made under a decision that moved is let go before the call is decided again.
   */
  async #folder(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage, decision: Granted): Promise<Result | Step> {
    const by = decision.folder;
    if (by === undefined) return { ok: false, code: 'unavailable' };
    const ask = (command: string) => this.#forward(dispatch, 'machine', { ...m, name: 'folder.asked', input: { command, input: m.input, by } });
    const moved = () => decision.stands?.() === false;
    if (m.name === 'folder.unwatch' || m.name === 'folder.git.unwatch') return ask(m.name);
    if (moved()) throw new DecisionMoved();
    const result = await ask(m.name);
    if (moved()) {
      if (result.ok && (m.name === 'folder.watch' || m.name === 'folder.git.watch')) await ask(m.name.replace('watch', 'unwatch'));
      throw new DecisionMoved();
    }
    if (!result.ok || m.name !== 'folder.open' || !isObject(result.output) || result.output.status !== 'open') return result;
    const keep = (await this.ctx.setup?.opening(m.input)) ?? null;
    return () => {
      if (moved()) throw new DecisionMoved(); // while the protected folder was looked up
      keep?.(member);
      return result;
    };
  }

  /**
   * RW10 G11: how the machine is set up, as its engine host states it, with MAWS's own settings beside it. It goes only
   * while the decision stands, asked again in the step the answer is sent. What failed is named by no word of its own: an
   * error of a program there can quote what is configured.
   */
  async #customized(dispatch: EndpointServices['dispatch'], m: CallMessage, decision: Granted): Promise<Result | Step> {
    const stands = () => { if (decision.stands?.() === false) throw new DecisionMoved(); };
    stands();
    if (!this.ctx.engineHostOffers(ENGINE_LOOK_CAPABILITY)) return { ok: false, code: 'not-offered' };
    const input = m.input as LookInput;
    const [look, own] = await Promise.all([dispatch('engine-host', 'customization.look', input), dispatch('machine', 'machineSettings.get', undefined).catch(() => null)]);
    const maws = own?.ok === true ? mawsOf(own.value as CommandOutput<'machineSettings.get'>, marksUnder(input.key)) : { read: false, rows: [], connectors: [] };
    return () => {
      stands();
      return look.ok ? { ok: true, output: { look: look.value as Look, maws } satisfies Customized } : { ok: false, code: 'unavailable' };
    };
  }

  /** RW10 G11, P4: one instruction's text as it is here, by the rule of the look; what holds a key is said and not sent. */
  async #customizedText(dispatch: EndpointServices['dispatch'], m: CallMessage, decision: Granted): Promise<Result | Step> {
    const stands = () => { if (decision.stands?.() === false) throw new DecisionMoved(); };
    stands();
    if (!this.ctx.engineHostOffers(ENGINE_CUSTOMIZE_FILES_CAPABILITY)) return { ok: false, code: 'not-offered' };
    const read = await dispatch('engine-host', 'customization.text', m.input as TextInput);
    return () => {
      stands();
      return read.ok ? { ok: true, output: read.value } : { ok: false, code: 'unavailable' };
    };
  }

  /** P5 O7 M9: a remote trust read, on the directory the setup policy checked (`machine.setupTrust`, guarded again there). */
  #setupTrust(dispatch: EndpointServices['dispatch'], m: CallMessage, decision: Granted): Promise<Result> {
    if (decision.setup === undefined) return Promise.resolve({ ok: false, code: 'unavailable' });
    return this.#forward(dispatch, 'machine', { ...m, name: 'machine.setupTrust', input: { directory: decision.setup.directory, opened: decision.setup.opened } });
  }

  /**
   * The project registry: the rule's answer for a directory, on the directory the setup policy resolved and checked, read
   * there through the asking member's opens (M9's review 1, F1).
   */
  #resolve(dispatch: EndpointServices['dispatch'], m: CallMessage, decision: Granted): Promise<Result> {
    if (decision.setup === undefined) return Promise.resolve({ ok: false, code: 'unavailable' });
    return this.#forward(dispatch, 'machine', { ...m, input: { directory: decision.setup.directory, opened: decision.setup.opened } });
  }

  /**
   * The UX wave (obs 4): the model list of a spawn here. `session.spawn` names no route, so its intent takes the machine's
   * default as the session service seeds one (the resolved default beside the legacy field, machineSettings.get); the
   * catalogue is that route's, asked as a New chat on this machine asks its own (renderer's useSetupIntent.ts).
   */
  async #launchModels(dispatch: EndpointServices['dispatch'], m: CallMessage): Promise<Result> {
    const read = await dispatch('machine', 'machineSettings.get', undefined);
    if (!read.ok) return { ok: false, code: 'unavailable' };
    const answer = read.value as { settings: { gateway: { defaultRoute: LegacyRoute } }; defaultRoute?: Route };
    const legacy = answer.settings.gateway.defaultRoute;
    const route = answer.defaultRoute ?? legacy;
    return this.#forward(dispatch, 'engine-host', { ...m, input: { ...(m.input as object), ...(route === 'machine' ? { gateway: legacy, route } : { gateway: route }) } });
  }

  /** 2026-12-23: a terminal session's record, while it is still that session's: one that moved on after the decision is not answered. */
  async #terminalRecord(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage, session: string, decision: Granted): Promise<Result | Step> {
    const result = await this.#forward(dispatch, 'machine', m);
    return result.ok && isObject(result.output) && result.output.engineSessionId !== session ? { ok: false, code: 'unavailable' } : this.#recordOf(member, result, decision);
  }

  /** RW10 X8: a session's record as `member` may read it, which can still speak of the conversation before (earlier.ts). */
  async #recordOf(member: string, result: Result, decision: Granted): Promise<Result | Step> {
    if (!result.ok || !isObject(result.output)) return result;
    const step = await recordStep(result.output, member, this.ctx);
    return () => {
      if (decision.stands?.() === false) throw new DecisionMoved(); // the right to the session itself, while sminos was asked
      return { ok: true, output: step() };
    };
  }

  /** RW10 G7: read and answered only while the asker owns the session, and only for the engine session that was judged. */
  async #ownerRead(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage, { target }: Granted): Promise<Result | Step> {
    const ranks = await this.ctx.ranks(member);
    const refusal = (): Result | null => {
      if (!ranks.current()) throw new DecisionMoved();
      return target !== undefined && ranks.owns?.({ target } as Placement) === true ? null : { ok: false, code: 'grade' };
    };
    const refused = refusal();
    if (refused !== null) return refused;
    const result = await this.#forward(dispatch, 'machine', m);
    const output = result.ok && isObject(result.output) ? result.output : null;
    const named = m.name === 'session.fates' ? output?.session : m.name === 'session.worktree.preview' ? output?.conversation : isObject(output?.shown) ? output.shown.conversation : null;
    const other = result.ok && named !== target?.session;
    return () => refusal() ?? (other ? { ok: false, code: 'unavailable' } : result);
  }

  /** A read its executor answers raw: the engine host's, or the machine's services', a failure with its message (M8). */
  async #forward(dispatch: EndpointServices['dispatch'], owner: 'engine-host' | 'machine', m: CallMessage): Promise<Result> {
    const response = await dispatch(owner, m.name, m.input === null ? undefined : m.input);
    if (response.ok) return { ok: true, output: response.value ?? null };
    // RW8: a git watch git took too long over says so: one that is `unavailable` is asked again (the window's stores/git.ts)
    const slow = response.error.code === 'timeout' && m.name !== 'git.watch';
    const code = response.error.code === 'host_unavailable' || slow ? 'unavailable' : response.error.code;
    const message = response.error.message;
    return { ok: false, code, ...(typeof message === 'string' && message !== '' ? { message: failureMessage(message) } : {}) };
  }

  /**
   * P5 O7 M5c: a page's lease, opened for this channel's ref and kept with its artifact (leases.ts); `busy` past the bound.
   * Review 1: answered `timeout` past `by`, a lease the machine opens after it closed at once (`openedLate`).
   */
  async #open(dispatch: EndpointServices['dispatch'], channel: RemoteChannel, m: CallMessage, by: number): Promise<Result> {
    if (!this.ctx.leases.reserve(channel)) return { ok: false, code: 'busy' };
    const leaseOf = (result: Result | null) => (result?.ok === true && isObject(result.output) && isText(result.output.leaseId, 128) ? result.output.leaseId : null);
    let answer: Result | typeof LATE;
    try {
      answer = await within(by, () => this.ctx.now(), () => this.#forward(dispatch, 'machine', m), (late) => this.ctx.leases.openedLate(channel, leaseOf(late)));
    } catch (error) {
      this.ctx.leases.unopened(channel);
      throw error;
    }
    if (answer === LATE) return { ok: false, code: 'timeout' };
    const leaseId = leaseOf(answer);
    const artifactId = isObject(m.input) ? m.input.artifactId : undefined;
    if (leaseId !== null && isText(artifactId, 128)) this.ctx.leases.opened(channel, artifactId, leaseId);
    else this.ctx.leases.unopened(channel);
    return answer;
  }

  /** P5 O7 M5c: a lease the device closed, its mapping dropped once the machine answered the close. */
  async #close(dispatch: EndpointServices['dispatch'], channel: RemoteChannel, m: CallMessage): Promise<Result> {
    const result = await this.#forward(dispatch, 'machine', m);
    const leaseId = isObject(m.input) ? m.input.leaseId : undefined;
    if (result.ok && isText(leaseId, 128)) this.ctx.leases.closed(channel.client, leaseId);
    return result;
  }

  /**
   * P5 O7 M5c (A14): the latest receipts, each kept for a member who holds `view` on its artifact, by the `artifact` rule's
   * predicate over the channel's placements (the machine's owners every one). Every read is made first; the cut is the
   * step the answer goes in, against the ranks and placements as they stand then: a placement dropped since withholds its
   * receipts, and ranks that moved answer `unavailable`.
   */
  async #receipts(dispatch: EndpointServices['dispatch'], channel: RemoteChannel, m: CallMessage): Promise<Result | (() => Result)> {
    if (!holdsToSchema(m.name, m.input)) return { ok: false, code: 'malformed' };
    const result = await this.#forward(dispatch, 'machine', m);
    if (!result.ok) return result;
    const receipts = isObject(result.output) && Array.isArray(result.output.receipts) ? result.output.receipts : [];
    const ranks = await this.ctx.ranks(channel.member);
    const placed = new Map<string, CachedPlacement>();
    if (!ranks.ownsMachine()) {
      const ids = [...new Set(receipts.map((receipt) => (isObject(receipt) ? receipt.artifactId : undefined)).filter((id): id is string => isText(id, 128)))];
      const placing = { dispatch, log: (line: string) => this.ctx.log(line) };
      for (const [id, placement] of await Promise.all(ids.map(async (id) => [id, await this.ctx.artifacts.of(channel.client, id, placing)] as const))) placed.set(id, placement);
    }
    return () => {
      if (!ranks.current()) return { ok: false, code: 'unavailable' };
      const owner = ranks.ownsMachine();
      const viewable = (receipt: unknown): boolean => {
        if (owner) return true;
        const placement = isObject(receipt) && isText(receipt.artifactId, 128) ? placed.get(receipt.artifactId) : undefined;
        if (placement === undefined || !placement.current() || placement.resolved.kind !== 'artifact') return false;
        return holdsArtifact(placement.resolved, false, (session) => holdsSession(ranks, session, 'view'));
      };
      return { ok: true, output: { ...(result.output as Fields), receipts: receipts.filter(viewable) } };
    };
  }

  /** P5 O7 M5c: the device's report of whether a page holding a lease here is shown, as the machine's own client's report. */
  async #windowShown(dispatch: EndpointServices['dispatch'], m: CallMessage): Promise<Result> {
    const shown = isObject(m.input) && typeof m.input.shown === 'boolean' ? m.input.shown : null;
    if (shown === null) return { ok: false, code: 'malformed' };
    const response = await dispatch('machine', 'connectors.windowShown', { shown });
    if (!response.ok) return { ok: false, code: response.error.code === 'host_unavailable' || response.error.code === 'timeout' ? 'unavailable' : response.error.code };
    return { ok: true, output: { ok: true } };
  }

  /**
   * P5 O7 M5a2 fix wave 1: an artifact read whose answer names sessions, forwarded raw and projected as it goes to what the
   * caller may be told of them (session-safe.ts).
   */
  async #sessionSafe(dispatch: EndpointServices['dispatch'], owner: 'engine-host' | 'machine', member: string, m: CallMessage): Promise<Result | (() => Result)> {
    const result = await this.#forward(dispatch, owner, m);
    // A failure goes with its code alone: its message is the store's words, which no projection reads (it could name a
    // session the caller doesn't view).
    return result.ok ? this.ctx.sessionSafe.prepare(member, m.name, result.output, dispatch) : { ok: false, code: result.code };
  }

  /**
   * P5 O7 M6: an `each-session` read, answered by the machine's services and cut to the sessions `member` holds the
   * registry's grade on. Every read is made first (the answer, each session's placement by its record, the member's
   * ranks); what it resolves to is the cut, which `execute` takes in the same synchronous step as it sends the answer.
   */
  async #eachSession(dispatch: EndpointServices['dispatch'], channel: RemoteChannel, m: CallMessage, again = true): Promise<Result | Step> {
    const member = channel.member;
    const filter = Object.hasOwn(EACH_SESSION, m.name) ? EACH_SESSION[m.name] : undefined;
    const grade = filter?.grade ?? gradeOf(m.name);
    if (filter === undefined || typeof grade !== 'string' || !isSessionRank(grade)) return { ok: false, code: 'unavailable' };
    if (!holdsToSchema(m.name, m.input)) return { ok: false, code: 'malformed' };
    const unavailable = (code: string) => ({ ok: false as const, code: code === 'host_unavailable' || code === 'timeout' ? 'unavailable' : code });
    // Every placement the call sees of a session is one the caller must hold the grade on: the narrowing read's
    // (`session.list`), `session.get`'s, and each record heard from here on. None may widen the caller's rights.
    const heard = new Map<string, Placement[]>();
    this.#heard.add(heard);
    let ended: EndedScope | undefined;
    const done = (result: Result): Result => (ended?.close(), this.#heard.delete(heard), result);
    let ranks: SessionRanks;
    const asked = m.input === null ? undefined : m.input;
    let input: unknown = asked;
    // RW10 X8: each hit is judged on the session its words are of for a device that asked for terminal sessions; one that
    // didn't is answered as before it could, by its record's placements
    const terminals = isObject(asked) && asked.terminal === true;
    const places = isObject(asked) && asked.places === true;
    if (isObject(asked) && ((places && !terminals) || (asked.locate !== undefined && !places))) return done({ ok: false, code: 'malformed' });
    const includeEnded = m.name === 'session.search' && isObject(asked) && asked.ended === true && typeof asked.query === 'string' && !!asked.query.trim();
    if (includeEnded && !places) return done({ ok: false, code: 'malformed' });
    const launches = new Map<string, string | null | undefined>();
    let scopeStands: (now: SessionRanks) => boolean = () => true;
    if (isObject(asked) && asked.within !== undefined) return done({ ok: false, code: 'malformed' }); // said here alone
    let listed = new Map<string, Placement>();
    const earlier = new Earlier(this.ctx.ended);
    try {
      ranks = await this.ctx.ranks(member, m.name !== 'library.list');
      if (filter.ask !== undefined) input = filter.ask(input);
      if (filter.narrow !== undefined && isObject(input)) {
        const read = await this.#listed(dispatch);
        if (read === null) return done({ ok: false, code: 'unavailable' });
        listed = new Map([...read].map(([id, { placement }]) => [id, placement]));
        if (terminals || this.ctx.ended?.given() === true) {
          // RW10 X8: each record searched for the words the caller may view alone, by whose they are, so that what else
          // matches takes no place among the hits and shows in no answer
          await earlier.gather(ranks, [...read.values()].flatMap(({ placement, texts }) => texts.map((session) => earlier.of(ranks, [placement], { session }, grade))));
          const known = earlier.over(ranks, member);
          const reads = (now: SessionRanks, seen: Placement[], session: string | null) =>
            terminals ? whose(now, seen, { session }, grade) !== null : seen.every((placement) => placement !== null && ranks.holds(placement, grade)) && holdsEarlier(now, seen.at(-1)!, session, grade);
          const pairs = [...read].flatMap(([app, { placement, texts }]) => texts.filter((session) => reads(known, [placement], session)).map((session) => ({ app, session })));
          if (terminals) for (const { session } of pairs) if (session !== null) launches.set(session, ranks.terminal?.(session)?.launch);
          const live = [...pairs];
          scopeStands = (now) => live.every(({ app, session }) =>
            (!terminals || session === null || launches.get(session) === ranks.terminal?.(session)?.launch) && reads(now, [listed.get(app) ?? null, ...(heard.get(app) ?? [])], session));
          if (includeEnded) {
            ended = await this.#owners.narrow(this.ctx, read, ranks, member, dispatch);
            for (const [app, { session }] of ended.choices) pairs.push({ app, session });
          }
          input = { ...input, within: pairs.slice(0, 20 * SESSION_SEARCH_SESSIONS_MAX) };
        } else {
          const viewed = [...read].filter(([, { placement }]) => ranks.holds(placement, grade)).map(([id]) => id);
          scopeStands = () => viewed.every((id) => [listed.get(id) ?? null, ...(heard.get(id) ?? [])].every((p) => ranks.holds(p, grade)));
          if (viewed.length <= SESSION_SEARCH_SESSIONS_MAX) input = filter.narrow(input, viewed);
        }
      }
    } catch (error) {
      this.ctx.log(`endpoint: a \`${m.name}\` call could not be narrowed: ${(error as Error).message}`);
      return done({ ok: false, code: 'unavailable' });
    }
    const response = await dispatch('machine', m.name, input).catch((error: unknown) => ({ ok: false as const, error: { code: 'internal', message: (error as Error).message } }));
    if (!response.ok) return done(unavailable(response.error.code));
    const output = ended && isObject(response.value) ? { ...response.value, ended: ended.coverage } : response.value ?? null;
    // the question sheet's C6.1 (N23): a sheet item is placed on its own engine session, so `attention.list`'s app
    // sessions are read only for its other items, and a sheet the caller cannot view costs no read and fails none; nor
    // does a blocking task's mark the caller is not sent (MAWS #994: board-mark.ts)
    const placing = m.name === 'attention.list' && Array.isArray(output) ? marksFor(output, ranks.ownsMachine()).filter((item) => sheetSessionOf(item) === null) : output;
    const sessions = [...new Set(filter.sessions(placing, asked))];
    let placed: Map<string, Placement>;
    try {
      placed = new Map(await Promise.all(sessions.map(async (id): Promise<[string, Placement]> => [id, await placeRecorded(id, dispatch)])));
    } catch (error) {
      this.ctx.log(`endpoint: a \`${m.name}\` answer could not be cut: ${(error as Error).message}`);
      return done({ ok: false, code: 'unavailable' });
    }
    // RW10 X8 (earlier.ts): whose the engine sessions were that sminos has dropped and something here is still of
    const fromOf = (thing: Fields): string | null => {
      const at = placed.get(String(m.name === 'session.list' ? thing.appId : thing.appSessionId)) ?? null;
      if (m.name === 'session.list') return ranks.holds(at, grade) ? describedBy(thing) : null;
      return earlier.of(ranks, [at], m.name === 'attention.list' ? cameOf(thing, undefined) : { session: isText(thing.sessionId, 512) ? thing.sessionId : null }, grade);
    };
    const things = m.name === 'session.list' ? archivedOf(output) : m.name === 'attention.list' && Array.isArray(placing) ? placing : m.name === 'session.search' && isObject(output) && Array.isArray(output.hits) ? output.hits : [];
    await earlier.gather(ranks, things.filter(isObject).map(fromOf));
    if (ended) {
      // G1’s check on a different row may itself wait for sminos. The fresh
      // reading of our winners belongs after it, right before the send step.
      try { await ended.confirm(sessions, dispatch); }
      catch { return done({ ok: false, code: 'unavailable' }); }
    }
    // the question sheet's C6.1 (§P7): `attention.list`'s sheet items by the sheet's standing check, prepared over these
    // ranks whatever the answer holds (N4)
    const sheetStep = m.name === 'attention.list' ? await prepareOver(ranks, member, { dispatch, bindings: this.ctx.sheetBindings, records: this.ctx.records }, (line) => this.ctx.log(line)) : null;
    const admits = this.ctx.sheetListed?.(channel) === true ? VIEWED : VIEWED_RUN;
    return () => {
      ended?.close();
      this.#heard.delete(heard);
      if (ended && !this.ctx.stillAdmitted?.(channel)) return { ok: false, code: 'unavailable' };
      if (!ranks.current()) return { ok: false, code: 'unavailable' };
      const known = earlier.over(ranks, member);
      // Index status describes the whole narrowed scope, even on an empty page. Ended rows can
      // also have spent a ready page's slots. Ask anew once rather than flag a private match.
      const bound = (app: string, session: string) => (!placed.has(app) || placed.get(app)?.target.session === session) &&
        !heard.get(app)?.some(p => p?.target.session !== session);
      if (ended?.stands(ranks, bound) === false ||
          (m.name === 'session.search' && isObject(output) && (output.indexing || output.incomplete) && !scopeStands(known))) {
        if (!again) return { ok: false, code: 'unavailable' };
        return this.#eachSession(dispatch, channel, m, false).then((result): Step => typeof result === 'function' ? result : () => result);
      }
      const seen = (id: string): Placement[] => [...(listed.has(id) ? [listed.get(id)!] : []), placed.get(id) ?? null, ...(heard.get(id) ?? [])];
      const kept = (id: string | null) => id !== null && seen(id).every((placement) => (m.name === 'library.list' ? holdsSession(ranks, placement, grade) : ranks.holds(placement, grade)));
      // RW10 X8: each hit named by its session's listing, a session once; what names that session at the machine stays there
      const hits = (found: unknown[]): unknown[] => {
        const named = new Map<string, unknown>();
        for (const hit of found) {
          const id = sessionOf(hit);
          if (id === null || !isObject(hit)) continue;
          if (ended?.choices.has(id)) {
            const from = hit.sessionId;
            if (!isText(from, 512) || !ended.confirmed(id, from) || named.has(from) ||
                (isObject(hit.place) && hit.place.conversation !== from)) continue;
            named.set(from, {
              appSessionId: from, ended: true, snippet: hit.snippet, ...(isText(hit.title, 512) && { title: hit.title }),
              ...(isText(hit.lastAt, 64) && { lastAt: hit.lastAt }),
              ...(isObject(hit.place) && { place: hit.place }), ...(isText(hit.locate, 64) && { locate: hit.locate }),
            });
            continue;
          }
          const from = isText(hit.sessionId, 512) ? hit.sessionId : null;
          const session: Whose | null = terminals ? whose(known, seen(id), { session: from }, grade) : kept(id) && (known.ended === undefined || holdsEarlier(known, seen(id).at(-1)!, from, grade)) ? { lane: 'B', address: id } : null;
          if (session === null || named.has(session.address)) continue;
          if (terminals && from !== null && launches.get(from) !== ranks.terminal?.(from)?.launch) continue;
          // A title alone opens a listed session normally. A first message is
          // supplied for the read-only tab of a dropped conversation only.
          const atWords = places && hit.snippet !== null;
          if (atWords && isObject(hit.place) && hit.place.conversation !== hit.sessionId) continue;
          named.set(session.address, {
            appSessionId: session.address, snippet: hit.snippet, ...(session.lane === 'A' && { lane: 'A' }),
            ...(atWords && isObject(hit.place) && { place: hit.place }),
            ...(atWords && isText(hit.locate, 64) && { locate: hit.locate }),
          });
        }
        return [...named.values()];
      };
      const keptItem = (item: unknown) => sessionOf(item) !== null && goesUnasked(known, seen(sessionOf(item)!), item, admits === VIEWED);
      // a sheet item goes where the check admits it on its own engine session in this step, and only on the keeper the
      // item names (A-F2, `admitsItem`); one the check cannot judge (the bindings unreadable) is withheld (N23). Any other
      // item goes by its app session's placements, a blocking task's mark only to one of the machine's owners (MAWS
      // #994). The sessions go by the earliest item of each kept, ties by their ids, each one's items in the machine's
      // order (`bySession`)
      if (sheetStep !== null) return { ok: true, output: Array.isArray(output) ? bySession(marksFor(output, ranks.ownsMachine()).filter((item) => (sheetSessionOf(item) === null ? keptItem(item) : admitsItem(admits, sheetStep(sheetSessionOf(item)!, 'view'), item)))) : [] };
      return { ok: true, output: filter.keep(output, kept, ranks.ownsMachine(), asked, { spaces: ranks.ownsItself?.() === true, hits, whose: (id, came) => whose(known, seen(id), came, grade), record: (record) => withoutEarlier(record, known) }) };
    };
  }

  /**
   * P5 O8 M7b: a project's to-human entries (`channel.history`, the `each-session` shape, its cut lane-aware:
   * channel-view.ts), answered for the sessions `member` holds `view` on: the journal read until the page is filled with
   * such entries or it ends, each lane B session ranked at every placement the read saw of it, a lane A one by sminos's
   * record, a sheet entry by its pair (C7). Any project's (channel-view.ts' reach). Fix wave: `before` is a cursor the
   * endpoint sealed, of an entry the member views, else no entries (one placement read taken either way: the same answer
   * in the same time; a sheet entry's cursor, which only its viewers were given, reads what its pair is ranked on); the page
   * goes, in the step its answer goes in, only while the ranks are current and all the read kept still stands, else it
   * is read again.
   */
  async #channelHistory(dispatch: EndpointServices['dispatch'], member: string, m: CallMessage): Promise<Result | (() => Result)> {
    if (!holdsToSchema(m.name, m.input) || !isObject(m.input)) return { ok: false, code: 'malformed' };
    const input = m.input as { project: string; before?: string; limit?: number };
    const limit = input.limit ?? HISTORY_LIMIT_MAX;
    const none: Result = { ok: true, output: { entries: [], more: false } };
    const book = new PlacementBook();
    const epoch = new Epoch();
    this.#books.add(book);
    this.#epochs.add(epoch);
    const done = (result: Result): Result => (this.#books.delete(book), this.#epochs.delete(epoch), result);
    const seal = (entry: HostEntry): HostEntry => ({ ...entry, id: this.ctx.cursors.seal(entry) });
    try {
      for (let attempt = 0; attempt < HISTORY_READS; attempt++) {
        try {
          const ranks = await this.ctx.ranks(member);
          const after = book.mark();
          // the question sheet's C7: the verdicts of this read's last attempt on sheet rows, good while its epoch stands
          let verdicts = new Map<string, boolean>();
          let judgedAt = -1;
          const verdict = (row: EntrySession) => {
            const key = verdictKey(row);
            return key === null || epoch.now !== judgedAt ? null : (verdicts.get(key) ?? null);
          };
          const views = (entry: EntrySession) => viewableNow(entry, ranks, book, after, verdict);
          // a fresh attempt at the verdicts of `entries`' sheet rows; spoiled SHEET_ATTEMPTS times in a row, `unavailable`
          const judge = async (entries: readonly EntrySession[]) => {
            const rows = entries.filter((entry) => verdictKey(entry) !== null);
            if (rows.length === 0) return;
            const judged = await judgeSheetsWithin(rows, ranks, dispatch, epoch);
            if (judged.kind === 'stale') throw new RanksStale(); // read again, under ranks read afresh
            if (judged.kind === 'moved') throw new Error(`a sheet row's verdict was spoiled under each of its ${SHEET_ATTEMPTS} attempts`);
            verdicts = judged.verdicts;
            judgedAt = judged.epoch; // compared where they are used: a move since is no verdict
          };
          let before: string | undefined;
          let named: EntrySession | null = null; // the entry `before` names, held to the member's view of it until the page goes
          if (input.before !== undefined) {
            const at = this.ctx.cursors.open(input.before, input.project);
            named = at === null ? null : { lane: at.lane, appSessionId: at.lane === 'B' ? at.session : null, engineSessionId: at.lane === 'A' ? at.session : null, ...(at.sheet === undefined ? {} : { sheet: at.sheet }) };
            // one placement read whatever a cursor that names no sheet entry names; a sheet entry's ranked by its pair (C7)
            if (named?.sheet === undefined) await book.ensure(at?.lane === 'B' ? at.session : randomUUID(), after, dispatch);
            else await judge([named]);
            const from = at === null || named === null ? false : views(named);
            if (at === null || from === false) return done(none);
            if (from === null) continue; // its rank moved under the read: read again
            before = at.id;
          }
          const from = named;
          const stands = () => from === null || views(from) === true;
          const place = async (entries: readonly EntrySession[]) => {
            await prepare(book, entries, after, dispatch);
            await judge(entries);
          };
          const read = await readViewable(dispatch, { project: input.project, ...(before === undefined ? {} : { before }), limit }, views, place);
          // the page goes on a fresh attempt at every sheet row it kept or passed by, and the one `before` names
          await judge([...read.kept, ...read.skipped, ...(from === null ? [] : [from])]);
          if (!ranks.current() || !stands() || publish(read, limit, views, seal) === null) continue;
          return () => {
            this.#books.delete(book);
            this.#epochs.delete(epoch);
            const page = ranks.current() && stands() ? publish(read, limit, views, seal) : null;
            return page === null ? { ok: false, code: 'unavailable' } : { ok: true, output: page };
          };
        } catch (error) {
          if (error instanceof RanksStale) continue; // the question sheet's C7: its ranks went stale under a sheet row's verdict
          throw error;
        }
      }
      this.ctx.log(`endpoint: a \`channel.history\` read of ${input.project.slice(0, 64)} moved under each of its ${HISTORY_READS} reads`);
      return done({ ok: false, code: 'unavailable' });
    } catch (error) {
      this.ctx.log(`endpoint: a \`channel.history\` call could not be answered: ${(error as Error).message}`);
      return done({ ok: false, code: 'unavailable' });
    }
  }

  /**
   * The machine's sessions (`session.list`, the archived left out as search leaves them), each placed by its record:
   * the ones the caller holds the grade on are which rows a narrowed read searches, and every placement is one more the
   * cut holds the caller to (milestone re-check). Null when the spine can't answer.
   */
  async #listed(dispatch: EndpointServices['dispatch']): Promise<Map<string, { placement: Placement; texts: Array<string | null> }> | null> {
    const listed = await dispatch('machine', 'session.list', {});
    if (!listed.ok || !isObject(listed.value) || !Array.isArray(listed.value.sessions)) return null;
    const placements = new Map<string, { placement: Placement; texts: Array<string | null> }>();
    for (const record of listed.value.sessions as unknown[]) {
      if (!isObject(record) || !isText(record.appId, 512)) continue;
      placements.set(record.appId, { placement: recordedPlacement(record.appId, record), texts: [null, record.engineSessionId, record.describes].filter((session): session is string | null => session === null || isText(session, 512)) });
    }
    return placements;
  }

  /** A lane A read down RL10 on the caller's own upstream subscription of that session. */
  #laneA(channel: RemoteChannel, m: CallMessage): { ok: true; output: unknown } | { ok: false; code: string } {
    const spec = LANE_A[m.name];
    const input = m.input;
    if (!isObject(input) || !isText(input.session, 512) || !isText(input.sub, 128)) return { ok: false, code: 'malformed' };
    const known = new Set(['session', 'sub', ...Object.keys(spec.fields), ...Object.keys(spec.optional ?? {})]);
    if (Object.keys(input).some((k) => !known.has(k))) return { ok: false, code: 'malformed' };
    for (const [name, check] of Object.entries(spec.fields)) if (!check(input[name])) return { ok: false, code: 'malformed' };
    for (const [name, check] of Object.entries(spec.optional ?? {})) if (input[name] !== undefined && !check(input[name])) return { ok: false, code: 'malformed' };
    const sub = this.ctx.subscription(channel, input.sub);
    const up = sub === null || sub.ended || !namesSession(sub) ? null : this.ctx.upstreamOf(sub);
    if (up === null) return { ok: false, code: 'unavailable' };
    if (up.session !== input.session) return { ok: false, code: 'malformed' };
    // 2026-11-06 (`rl2.agent-scope`): a read follows its subscription's scope; a diff is the session's, asked on the main
    // transcript's (sminos passes one on an agent's by unanswered)
    if (!spec.agent && up.agentId !== null) return { ok: false, code: 'malformed' };
    const rest: Fields = { ...input };
    delete rest.session;
    delete rest.sub;
    this.ctx.toSminos({ t: m.name.slice('sminos.'.length), project: up.project, session: up.session, ...(spec.agent ? { agentId: up.agentId } : {}), sub: up.epoch, ...rest });
    return { ok: true, output: { requested: true } };
  }

  /** P5 O8 M6b: `record.policy`, for the sessions `member` owns, cut as the answer goes (record-policy.ts). */
  async #recordPolicy(member: string, input: unknown): Promise<Result | (() => Result)> {
    const before = unsupported(this.ctx.sminos?.() ?? null);
    if (before !== null) return before;
    const named = isObject(input) && typeof input.session === 'string' ? input.session : undefined;
    const records = await placeListings(this.ctx.members(), (app) => this.ctx.placeRecord?.(app) ?? Promise.resolve({ kind: 'unknown' }), named);
    const [ranks, machineOwners] = await Promise.all([this.ctx.ranks(member), isObject(input) && input.coOwners === true ? this.ctx.machineOwners() : undefined]);
    return () => {
      const now = unsupported(this.ctx.sminos?.() ?? null);
      if (now !== null) return now;
      if (!ranks.current()) return { ok: false, code: 'unavailable' };
      const held: readonly HeldSession[] = this.ctx.members();
      // split by lane so each arm is one of `holds`' placements (a lane A one, a lane B one), which the union is not
      const owns = (target: SessionTarget) => ranks.holds(target.lane === 'A' ? { target } : { target }, 'manage');
      return { ok: true, output: { supported: true, policies: policies(held, records, owns, named, machineOwners) } };
    };
  }

  /** The signed listings of every session `member` holds `list` or more on. */
  async #listings(member: string): Promise<Signed<Listing>[]> {
    const owners = await this.ctx.machineOwners();
    const out: Signed<Listing>[] = [];
    for (const { member: m, listingId, target } of this.ctx.members()) {
      if (listingId === null || !rankAtLeast(sessionRank(this.ctx.records.record(target), member, owners), 'list')) continue;
      const says = m.lane === 'B' ? (this.ctx.recordSays?.(listingId) ?? null) : null;
      if (!isListed(m, says)) continue;
      const record = await this.ctx.recordFor({
        session: listingId,
        project: m.project,
        lane: m.lane,
        state: m.state,
        title: says?.title ?? m.title ?? '',
        owners: m.owners,
        ...(m.access === undefined ? {} : { access: m.access }),
        ...(m.shares === undefined ? {} : { shares: m.shares.map((share) => share.member) }),
        ...(m.policyRev === undefined ? {} : { policyRev: m.policyRev }),
      });
      if (record !== null) out.push(record);
    }
    return out;
  }
}
