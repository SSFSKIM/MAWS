// The machine's sessions as sminos reports them on RL10 (O10 M6): its `member` frames, the machine-held RL6 record of
// every session on this machine in every project it knows here, and each project's `machine` presence. They are the
// records M5's `RecordSource` answers and the checkouts its `CheckoutSource` knows, what the endpoint lists at the hub
// (M3's `Listings`), attests in its own events and decides words from.
//
// A member's `session` is the engine's session id, by which sminos keys its members, and the frame carries no other id. A
// lane B session is addressed by MAWS's `appSessionId`, stable across `/clear`, which the endpoint joins to the member by
// its `session`, matched with the `engineSessionId` `engine.sessions` reports for it (through `dispatch`); a lane B
// session is listed under its `appSessionId` once joined, the id a device subscribes with, and not before.
//
// sminos restates the whole set after each RL10 welcome and closes the restatement with `restated {}`, and the set
// replaces what was held: a session held before the welcome, or listed at the hub, that the restatement left out left
// while sminos or the endpoint was away, and is withdrawn as if it had sent `gone` (M3's note: its listing would
// otherwise stay at the hub for good). A frame restates its held session and the one listing it reports (lane A its
// session id, lane B its appSessionId once joined), so a listing made under the other lane before a restart is left out
// too. A connection that ends before its `restated` withdraws nothing.
//
// A session whose lane changes (a sminos thread reopened under the other lane) leaves and arrives: a `member` frame whose
// lane is not the held one is taken after `gone`, so its old listing, under its session id or its appSessionId, is
// withdrawn then and not left at the hub (docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md, Interfaces §E).
//
// sminos's declared channels (the same document, Interfaces §C and §D). A member frame may carry `channels`, the ids of
// the declared channels its thread is in, which `readMember` neither requires nor checks; what counts of it is
// `memberChannels`'s, read by RL10's one reader of the logs this machine holds a member of (link.ts, `sminosView`). A
// frame whose `project` is a declared channel's id (an older sminos's `join` allows one) is no project's member: the
// session is handled as `gone`, held by nothing and listed nowhere, whatever the hello listed.
//
// P5 O12 M11 (docs/doperpowers/plans/2026-10-27-p5-o12-sminos-owners.md, M11's Decisions): the handed-off mark. Until the
// endpoint first sees a sminos record for a lane B session, authorization ranks the spawner the spine's record names
// (`launchedBy`) as its owner (authorize.ts's bridge); once it has, the record decides, and a missing record fails closed,
// never back to the spawner. The records here are a cache (empty at each start, a record dropped at `gone`, a `/clear`'s
// new engine session's record a few seconds behind it), so that first sight is kept on disk per appSessionId,
// `handed-off.json` in the endpoint's state directory: marked at the lane B join, and at any read of a lane B record
// placed under its appSessionId, before the read answers. No record is used before its mark is durable: a mark that
// can't be written yet withholds the record (`record` answers none) and counts as handed off, so the session is closed
// to everyone until a later write succeeds. A lane B record not yet joined is marked by its engine session before the
// join awaits the engine host (which may be away, or no longer list it), and a placement on that engine session finds it
// and marks its app session in its stead, as the join does once it places the record. The mark is pruned of the app
// sessions the spine no longer holds, once a process, when first read. A first record held early (the prestart panel,
// below) is the exception while it is held.
//
// P5 Decision Log 190, residue (b) (O12's "M11's MAWS half as built"): a `/clear` can replace a lane B session's engine
// session before its first record arrives, or while the join reads `engine.sessions`, so the live rows never name the
// record's engine session. The join then places the record by its spawn: the app session whose spine record's
// `launchedBy.opId` is the opId of the record's `session.spawn` act in `ownersProof` (`#bySpawn`), failing closed when two
// app sessions share it.
//
// The UX wave (U9, M1's listing rule; docs/doperpowers/plans/2026-11-12-ux-wave-U9-other-machines.md): a lane B session's
// listing follows the spine's record, which the member frame does not carry. A joined session whose record is archived
// is withdrawn with the gone record, and listed again when it is unarchived; a record's title replaces the one sminos
// reported (one it holds as a title: its first prompt standing in for none does not). The record is read (`session.get`) when the session is first reported, and judged again at each
// `session.changed` the spine says of it (`recordChanged`), so it holds alike for the listing the hub keeps and for the
// one a channel's `endpoint.listings` signs afresh (`recordSays`). No listing field is added. Each read runs inside an
// operation's hold, so the daemon does not collect over it.
//
// Ticket 851 (docs/doperpowers/plans/2026-11-24-prestart-engine.md, R4-6 and D11): a prestart's member. A New chat's engine
// starts hidden in the engine host at the first keystroke and joins sminos at its SessionStart, before anything is sent.
// A lane B member whose engine session the host holds hidden (`engine.prestart`, hidden-pins.ts) is held apart from the
// members: no handed-off mark, no record, no audience, no project presence, no listing. At `committed` its latest frame is
// processed as a member just arrived, in turn with sminos's frames; at `ended` it is dropped with no trace, and a frame of
// it arriving later too. A member processed before its `hidden` was heard is pulled back (its engine session's mark
// removed, its readers told); a joined one never is, and one processed and gone before its word loses the same traces. At
// each link to the engine host the whole set is read (`restatePrestarts`): a pin it no longer names and no event settled
// is committed when a live row names it, else ended, decided only once the host's start has adopted what it holds
// (`holder.adopting` false in its status) and on rows it answered: a read it cannot answer decides nothing.
// D11: the spine's word that a record changed joins the unjoined lane B member the record names by its engine session,
// when a live row pairs that engine session with the record's app session, so a session the endpoint met unjoined is
// listed from Send on, not first at its next frame.
// The prestart panel (ticket 851's xhigh round): a first lane B member whose engine session is not yet known as public is
// held **early** while the host is asked about it (scalpel-4#6), only its sight marked: a live row naming it makes it
// public (its join takes those rows), the hidden set naming it makes it a hidden pin's, and one that names it not makes
// it ordinary; a host that cannot answer keeps it held until a word, the next whole-set read that answers (a read begun
// after it was held), or EARLY_HOLD_MS. A pin's settlement at a link decides on that link's answers alone (scalpel-5#1),
// and a committed member it replays is joined on the live row that settled it (scalpel-5#2). The hold withholds the
// record's telling, not reading through the bridge (the plan's Decision Log 21): where the sight is its engine session's
// first mark, this process reads that mark, once on disk, and any app session it alone passed to, as not yet made until
// the member is processed or dropped, so its spawner alone reads it meanwhile, as before the record arrived. The mark is
// on disk all the same, so a restart in the hold finds the session handed off until the record decides.
//
// The question sheet's C6.3 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md V21): a stopped MAWS-run
// session with questions waiting on its sheet stays listed. While the spine is loaded, the sheet source places its sheet
// by the resolver and joins a held, unjoined lane B member to the app session it names (`joinPlaced`), as a live row
// would. Across a restart, with the spine cold, nothing is joined and nothing is signed: at `restated`, a listing id the
// notifier keeps for a restated, unjoined lane B member's engine session with a number above zero (`keptListing`) is
// not withdrawn, where `Listings` says the stored listing is what it would sign for that member's frame as to its owners
// and its project and the member qualifies for one now (`listings.holds`). The hold reads nothing of the machine, signs
// nothing, reports nothing. It ends at the first of: the sheet source placing that sheet (by the join, or elsewhere:
// `releaseKept`), a live row or a spawn joining any member under that listing id (theirs is the listing), the sheet
// found gone or with nothing waiting (`releaseKept`), the member gone.
//
// MAWS #974 (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, DL-57): a lane B session MAWS released to save
// memory stays a member, `stopped`, with no engine row; after a restart of the engine host no live row names it, and
// only a spawned one has a spawn act to be placed by. So each lane B join is kept on disk (`joins`, in the state
// directory: engine session to app session, the latest engine session of each app session alone, a member's entry gone
// with it), and a member the live rows and its spawn leave unjoined is joined by the join kept for it, reading nothing of
// the machine to place it. It is then listed as any joined member, and nothing of it waits on the index's bindings (the
// spawners' bridges stay open while the spine is not loaded). One with no kept join either (released before the joins
// were kept, or their file lost) is joined by the index's binding of its engine session where the record names that
// engine session now (a record a /clear moved on is the newer one's), and listed (the L4 panel's scalpel-4#2); while the
// binding cannot be read, a released member (`stopped`, sminos's word for it) closes no spawner's bridge, since it runs
// nothing a /clear could have moved on. And a listing `restated` would withdraw while a first
// member is held early (the engine host not answering at start) waits until no member is held early, then is judged as
// `restated` judges it (the C6.3 hold included), so a member held early is not missed.
import { isChannelId, LISTING_GONE } from 'org-protocol';
import type { EndpointServices } from '../services';
import type { SessionReport } from '../listings';
import type { Access, CheckoutSource, RecordSource, SessionRecord, SessionTarget, Share } from '../sources';
import { AppSessions } from './app-sessions';
import { HiddenPins } from './hidden-pins';

/**
 * The prestart panel (scalpel-4#6): how long a first lane B member is held early when the engine host cannot say whether
 * it holds its engine session hidden. A prestart's `hidden` comes on a live link within moments, and a link's return
 * restates the hidden set at once (`restatePrestarts`), so the bound only meets a host away longer than this; an ordinary
 * member's record is then delayed by it once, at its first sight, its spawner's bridge standing meanwhile (Decision Log
 * 21).
 */
export const EARLY_HOLD_MS = 10_000;

/** RW8: how long sminos is taken to be on its way with whose the sessions are; it restates them in a second or a few. */
export const SETTLING_MS = 60_000;
/** MAWS #1098: how long until a listing a restatement left out, whose withdrawal threw, is judged again. */
export const DEFERRED_RETRY_MS = 5_000;

/** C6.3 (the branch review): `startMarks`' backoff while the mark cannot be read or the spine cannot list its records, and the index's bindings' while they cannot be read. */
const MARKS_RETRY_MS = 1_000;
/** MAWS #974: a released lane B session's member state (doperpowers `sminos/types/released/README.md`). */
const RELEASED = 'stopped';
const MARKS_RETRY_MAX_MS = 30_000;

/** A row of the engine host's `engine.sessions`, naming both its sessions. */
type LiveRow = { appSessionId: string; engineSessionId: string };

/** A `member` frame as RL10 carries it (Interfaces §D). */
export type Member = {
  session: string;
  alias: string;
  project: string;
  lane: 'A' | 'B';
  state: string;
  title?: string;
  cwd: string;
  worktree?: string;
  launch?: string;
  owners: string[];
  ownersProof: unknown[];
  origin: { kind: string; requester?: string; spawnerSession?: string };
  principal?: unknown;
  inference?: unknown;
  access?: Access;
  shares?: Share[];
  /** P5 O18: the record's policy revision, bumped by sminos on each access, share or owner change. */
  policyRev?: number;
  controller?: unknown;
  /** The declared channels the session's thread is in, as sminos states them; absent for a thread in none (`memberChannels` counts it). */
  channels?: unknown;
};

/** The most declared channels one member frame counts for (Interfaces §C): far past any use, a frame's list kept under five kilobytes. */
export const MEMBER_CHANNELS_MAX = 128;

/**
 * The declared channels a member frame states, as the endpoint counts them: one pass in the frame's order, stopped at the
 * MEMBER_CHANNELS_MAXth distinct id, so a long list costs no more than the bound.
 */
export function memberChannels(member: Member): string[] {
  if (!Array.isArray(member.channels)) return [];
  const counted = new Set<string>();
  for (const entry of member.channels) {
    if (!isChannelId(entry)) continue;
    counted.add(entry);
    if (counted.size === MEMBER_CHANNELS_MAX) break;
  }
  return [...counted];
}

/**
 * Whether a held member's listing is withdrawn by its state word (the plan of 2026-11-18, Decision Log 18). A sminos
 * thread whose process ended stays a member (Interfaces §G). With no transcript to reopen, its state word is `gone`,
 * which in a listing is RL6's withdrawal: the member is held and its listing withdrawn by the one path that withdraws,
 * not signed as a listing in that state, here and in `endpoint.listings` alike. `stopped` is listed like any state;
 * lane B is not under the rule.
 */
export const listingWithdrawn = (member: Member): boolean => member.lane === 'A' && member.state === LISTING_GONE;

const ACCESS: ReadonlySet<string> = new Set(['private', 'listed', 'org-view', 'org-converse']);
const SHARE_GRADES: ReadonlySet<string> = new Set(['list', 'view', 'converse', 'approve']);
const isText = (v: unknown, max = 4096): v is string => typeof v === 'string' && v.length <= max;
const isId = (v: unknown): v is string => typeof v === 'string' && v !== '' && v.length <= 512;
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A `member` frame read for what the endpoint relies on, or null when it doesn't hold its shape. */
export function readMember(frame: Record<string, unknown>): Member | null {
  const { session, alias, project, lane, state, title, cwd, worktree, launch, owners, ownersProof, origin, access, shares, policyRev } = frame;
  if (!isId(session) || !isText(alias) || !isId(project) || (lane !== 'A' && lane !== 'B') || !isText(state, 256) || !isText(cwd)) return null;
  if (title !== undefined && !isText(title)) return null;
  if (worktree !== undefined && !isText(worktree)) return null;
  if (launch !== undefined && !isId(launch)) return null;
  if (!Array.isArray(owners) || !owners.every((o) => isId(o))) return null;
  if (!Array.isArray(ownersProof)) return null;
  if (!isObject(origin) || !isText(origin.kind, 256)) return null;
  if (access !== undefined && !(typeof access === 'string' && ACCESS.has(access))) return null;
  if (shares !== undefined && !(Array.isArray(shares) && shares.every((s) => isObject(s) && isId(s.member) && typeof s.grade === 'string' && SHARE_GRADES.has(s.grade)))) return null;
  if (policyRev !== undefined && !(Number.isSafeInteger(policyRev) && (policyRev as number) >= 0)) return null;
  return frame as unknown as Member;
}

/** A project's checkouts, as its `machine` presence lists them (`checkouts: [{path, branch}]`). */
export function presenceCheckouts(body: unknown): string[] | null {
  if (!isObject(body) || !Array.isArray(body.checkouts)) return null;
  return body.checkouts.flatMap((c) => (isObject(c) && typeof c.path === 'string' && c.path !== '' ? [c.path] : []));
}

export type MembersContext = {
  appDir?(): string | null;
  dispatch: EndpointServices['dispatch'];
  /**
   * The listings M3 keeps: a member's report, a session's departure; and (C6.3, V21) whether the listing stored under an
   * id is what would be signed for `report` as to its owners and its project, and the report qualifies for one now
   * (absent: never, so no listing is held).
   */
  listings: {
    report(report: SessionReport): Promise<void>;
    gone(session: string): Promise<void>;
    holds?(listing: string, report: Pick<SessionReport, 'project' | 'owners' | 'access'>): Promise<boolean>;
    /** C6.3's walk (M4): whether a session of this access and project would be listed at the hub now (absent: always). */
    qualifies?(report: Pick<SessionReport, 'project' | 'access'>): boolean;
  };
  /** The sessions listed at the hub now (listings.json's keys): a restatement withdraws those it leaves out. */
  listed(): readonly string[];
  /** A session left: what notify keeps of it goes. */
  forget(session: string): void;
  /** C6.3 (V21): the listing id the notifier keeps confirmed for an engine session's sheet with a part above zero, or null; absent, none. */
  keptListing?(engineSession: string): string | null;
  /**
   * C6.3 (the branch review, round 3): the index's bindings, read synchronously (`sheetSeam`, which loads nothing): which
   * app session an engine session runs under. Absent (a suite's), no member is placed by them.
   */
  bindings?: { ready(): boolean; of(engineSession: string): { appSessionId: string; engineSessionId?: string } | null }; // MAWS #974: `engineSessionId`, the one the record names now
  /** U9: an operation's hold around work outside a call or an act (the listing rule's reads); none in a suite that holds nothing. */
  hold?(reason: string): () => void;
  log(line: string): void;
  now(): number;
  /**
   * P5 O12 M11: the handed-off mark on disk, app sessions and the engine sessions of records the join could not place:
   * `read` null while the state can't be read, `write` throwing when it can't be written. Absent (a suite's), the mark
   * is kept in memory only.
   */
  marks?: { read(): Marks | null; write(marks: Marks): void };
  /**
   * MAWS #974: the lane B joins kept on disk, engine session to app session: `read` null while they can't be read,
   * `write` throwing when they can't be written. Absent (a suite's), they are kept in memory only.
   */
  joins?: { read(): Record<string, string> | null; write(joins: Record<string, string>): void };
  /** Ticket 851 (R4-6): `take` in turn with sminos's frames (RL10's order); absent (a suite's), at once. */
  inTurn?(take: () => Promise<void>): Promise<void>;
  /**
   * Ticket 851 (R4-6): a prestart's member moved: `held`, a member processed before its `hidden` was heard pulled back, or
   * one gone before it (what RL10 kept of its audience goes); `arrived`, a held member processed as one just arrived (its
   * audience follows).
   */
  prestartMoved?(session: string, how: 'held' | 'arrived'): Promise<void> | void;
};

/** Ticket 851 (R4-6): what the engine host says of a prestart's pin. */
export type PrestartWord = 'hidden' | 'committed' | 'ended';
const PRESTART_WORDS: ReadonlySet<string> = new Set(['hidden', 'committed', 'ended']);

/**
 * U9: what a lane B session's spine record says of its listing. `title` null: the record names none (the report's stands),
 * which includes a record whose title is only its first prompt standing in (`source: 'none'`): a rename, the engine's
 * generated title or a tool's is a title the record holds.
 */
export type RecordSays = { archived: boolean; title: string | null; engine?: string };
/**
 * Whether a held member that has an id to be listed under is listed: a lane B session's listing follows its record, as the
 * one the hub keeps (U9: none while it is archived), and a lane A member's state word may withdraw its own.
 */
export const isListed = (member: Member, says: RecordSays | null): boolean => says?.archived !== true && !listingWithdrawn(member);
const recordSaysOf = (record: Record<string, unknown>): RecordSays => {
  const held = isObject(record.title) ? record.title : null;
  const title = held !== null && held.source !== 'none' && isText(held.text) && held.text !== '' ? held.text : null;
  return { archived: record.archived === true, title, ...(isId(record.engineSessionId) && { engine: record.engineSessionId }) };
};

/**
 * Fleet View FV2 (docs/doperpowers/plans/2026-12-04-fleet-view-fv2-threads-kind.md, M2's `watch`): what `onSeen` tells.
 * `frame`, a member frame taken that differs from the one held; `gone`, a session no longer held; `joined`, a lane B
 * session joined to its app session; `ended`, sminos's link ended; `opened`, a restatement opened; `done`, that
 * restatement closed, the last member it left out withdrawn (one it deferred included, MAWS #1098), on the link it opened on.
 */
export type SeenWhat = 'frame' | 'gone' | 'joined' | 'ended' | 'opened' | 'done';

/** P5 O12 M11: the handed-off mark's two lists. */
export type Marks = { appSessionIds: readonly string[]; engineSessionIds: readonly string[] };
type MarkSets = { apps: Set<string>; engines: Set<string> };

export class Members implements RecordSource, CheckoutSource {
  readonly #ctx: MembersContext;
  readonly #standing: AppSessions;
  // A host answer or a session.get in flight before an index change must
  // not undo it, even if no member had joined yet.
  readonly #recordRevision = new Map<string, number>();
  readonly #statusRevision = new Map<string, number>();
  #revision = 0;
  readonly #members = new Map<string, Member>();
  /** Lane B: engine session id → appSessionId, from `engine.sessions` (or, Decision Log 190 (b), by the record's spawn). */
  readonly #apps = new Map<string, string>();
  /** MAWS #974: the lane B joins as on disk, read on first use; null until then. */
  #joins: Map<string, string> | null = null;
  /**
   * MAWS #974: listings a `restated` left to be judged once no first member is held early; MAWS #1098: each kept until its
   * judgment is done, one whose withdrawal threw among them, tried again.
   */
  readonly #deferred = new Set<string>();
  /**
   * P5 Decision Log 190 (b): the engine sessions joined by their spawn while the spine named another engine session for
   * their app session: superseded, so their records never replace its listing (`#report`).
   */
  readonly #superseded = new Set<string>();
  readonly #checkouts = new Map<string, string[]>();
  readonly #listeners = new Set<(target: SessionTarget) => void>();
  readonly #seen = new Set<(what: SeenWhat) => void>();
  /** FV2: the links sminos opened or ended, counted; a restatement's `done` is told only on the link it opened on. */
  #links = 0;
  /** U9: what the spine's record says of each joined lane B app session's listing, by its appSessionId (read, or heard). */
  readonly #records = new Map<string, RecordSays>();
  /** The members held at the latest welcome, by engine session id, not restated since; null outside a restatement. */
  #unrestated: Set<string> | null = null;
  /**
   * The ids listed at the hub at the latest welcome that no restated member has reported under since; null outside a
   * restatement. Kept apart from the held members, so a frame confirms only the listing it reports: a session listed
   * under one lane before a restart and restated under the other leaves its old listing here, to be withdrawn.
   */
  #unreported: Set<string> | null = null;
  /** P5 O12 M11: the handed-off mark as on disk, read on first use (null until then), and the marks not written yet. */
  #durable: MarkSets | null = null;
  readonly #pending: MarkSets = { apps: new Set(), engines: new Set() };
  /**
   * C6.3 (the branch review): the mark read and placed against the index at this start (`startMarks`). Until then a
   * decision's read (`peek`, `peekHandedOff`) reads every lane B session as handed off: it reads only what a trusted
   * transition made, never the file itself.
   */
  #marksPlaced = false;
  #marksTimer: ReturnType<typeof setTimeout> | null = null;
  #marksStopped = false;
  /**
   * C6.3 (the branch review, round 3): the engine sessions of unjoined lane B members whose app session the index's
   * bindings could not be read for yet (not ready, or the read threw). While any is, a decision reads every lane B session
   * as handed off: one of them may be the app session a `/clear` moved that member to. MAWS #974: but for a released
   * member, which is waited for and closes nothing (`#bridgesWait`).
   */
  readonly #unreconciled = new Set<string>();
  #reconcileTimer: ReturnType<typeof setTimeout> | null = null;
  #reconcileTries = 0;
  /** Ticket 851 (R4-6): the hidden pins and their held frames. */
  readonly #pins = new HiddenPins();
  /**
   * Ticket 851 (M4's review, finding 1): the hidden pins the latest whole-set read left out, each with its stamp, not yet
   * settled: waiting on the host's start-up adoptions, or on rows it could not read.
   */
  #awaiting = new Map<string, number>();
  /** The prestart panel (scalpel-4#6): the bound of each first member held early while the host cannot answer. */
  readonly #earlyTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** The prestart panel (scalpel-5#1): the links to the engine host made or lost, counted; a settlement is its link's. */
  #hostLinks = 0;
  /** C6.3 (V21): the listings held across a restart for a sheet that still waits, each with its engine session. */
  readonly #kept = new Map<string, string>();
  /** The hosted store's H4 (QS9): a restatement opened on the link still held is done, and what it deferred judged (`linked()`). */
  #linked = false;
  /** RW8: when the last link was lost, or this process began without one. */
  #unlinkedAt: number;
  readonly #onSettled = new Set<() => void>();
  /** RW10 X8: the sessions leaving one lane for the other in this moment. */
  readonly #turning = new Set<string>();
  /** MAWS #1098: the restatement of the link still held has closed, whatever it deferred. */
  #restated = false;
  /** MAWS #1098: the frames and prestart words being taken, a replay waiting its turn included: a member they place may not be held yet. */
  #placing = 0;
  #deferredTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(ctx: MembersContext) {
    this.#ctx = ctx;
    this.#standing = new AppSessions(ctx.appDir, ctx.log);
    this.#unlinkedAt = ctx.now();
  }

  // ---- What RL10 says ---------------------------------------------------------------------------------------------

  /** A welcome: every session held now, and every session listed at the hub, is to be restated before `restated`. */
  welcome(): void {
    this.#unrestated = new Set([...this.#members.keys(), ...this.#pins.held()]);
    this.#unreported = new Set(this.#ctx.listed());
    this.#deferred.clear(); // MAWS #974: the new restatement judges them again
    this.#unlink();
    this.#see('opened');
  }

  /**
   * sminos's `restated`: what the restatement left out left. A held member not restated is `gone`, its listing with it;
   * a listing no restated member reported under is withdrawn. Nothing outside a restatement (a second `restated`).
   */
  async restated(): Promise<void> {
    // FV2: done is told at the end, not as the flag drops: until the last withdrawal `recordOf` answers for what it left out
    const link = this.#unrestated === null ? null : this.#links;
    const held = this.#unrestated ?? new Set<string>();
    const listed = this.#unreported ?? new Set<string>();
    this.#unrestated = null;
    this.#unreported = null;
    for (const session of held) {
      const listing = this.listingId(session);
      if (listing !== null) listed.delete(listing); // `gone` settles it
      try {
        await this.gone(session);
      } catch (error) {
        if (listing !== null) this.#owe(listing, link, error); // its record is gone already
      }
    }
    this.#forgetUnrestatedJoins(); // MAWS #974
    for (const listing of listed) {
      if (await this.#holdsKept(listing)) continue; // C6.3 (V21)
      if (this.#pins.anyEarly || this.#placing > 0) {
        this.#deferred.add(listing); // MAWS #974: a member held early may report it once its hold ends
        continue;
      }
      try {
        await this.#withdraw(listing);
      } catch (error) {
        this.#owe(listing, link, error);
      }
    }
    if (link === null || link !== this.#links) return;
    this.#restated = true;
    this.#whole();
  }

  /**
   * MAWS #1098: linked, and `done` told, once the link's restatement closed and no listing it deferred is still to be
   * judged or withdrawn. RW8: settled then, or as the last first member held early is placed.
   */
  #whole(): void {
    if (!this.#linked) {
      if (!this.#restated || this.#deferred.size > 0 || this.#placing > 0) return;
      this.#linked = true;
      this.#see('done');
    }
    if (!this.settling()) for (const listener of [...this.#onSettled]) listener();
  }

  /** MAWS #1098: `listing`, whose withdrawal threw on `link`, judged again after DEFERRED_RETRY_MS while that link is held. */
  #owe(listing: string, link: number | null, error: unknown): void {
    this.#ctx.log(`endpoint: listing ${listing.slice(0, 8)} could not be withdrawn, to be tried again: ${(error as Error).message}`);
    if (link !== this.#links) return; // the next restatement judges it
    this.#deferred.add(listing);
    if (this.#deferredTimer !== null) return;
    this.#deferredTimer = setTimeout(() => {
      this.#deferredTimer = null;
      void this.#judgeDeferred();
    }, DEFERRED_RETRY_MS);
    this.#deferredTimer.unref?.();
  }

  /** MAWS #1098: `take`, which may place a member, run with nothing judged gone meanwhile; then what waited is judged, though `take` threw. */
  async #place(take: () => Promise<void>): Promise<void> {
    this.#placing += 1;
    try {
      await take();
    } finally {
      this.#placing -= 1;
      await this.#judgeDeferred();
    }
  }

  /** The link opened or ended: nothing begun on the last one makes this one linked. */
  #unlink(): void {
    this.#links += 1;
    if (this.#linked) this.#unlinkedAt = this.#ctx.now();
    this.#linked = false;
    this.#restated = false;
    if (this.#deferredTimer !== null) clearTimeout(this.#deferredTimer);
    this.#deferredTimer = null;
  }

  /**
   * The hosted store's H4 (docs/doperpowers/plans/2026-12-06-hosted-store-h4-questions.md, QS9): true from the end of a
   * restatement opened on the link still held, false from a link's end or a restatement's opening, the moments `onSeen`
   * tells. While it is false the records held are what a link left behind, and prove nothing of whose a session is now.
   * MAWS #1098: a link ends as a newer connection replaces it (link.ts), not at the newer one's welcome; and a
   * restatement that deferred a listing ends once that listing is judged, and withdrawn where nothing reports it. It
   * speaks of the records held here, not of the hub: a withdrawal `Listings` could not sign or send is `Listings`' to retry.
   */
  linked(): boolean {
    return this.#linked;
  }

  /** RW10 X8 (`RecordSource`). */
  knows(engineSession: string): boolean {
    return this.#linked && !this.#turning.has(engineSession) && !this.#pins.isEarly(engineSession);
  }

  /** RW8 (`RecordSource`): not linked, or a member's first frame still held early or on its turn (whose it is was said, and isn't known here), and not for long. */
  settling(): boolean {
    return (!this.#linked || this.#pins.anyEarly || this.#placing > 0) && this.#ctx.now() - this.#unlinkedAt < SETTLING_MS;
  }

  /** RW8 (`RecordSource`). */
  onSettled(listener: () => void): () => void {
    this.#onSettled.add(listener);
    return () => void this.#onSettled.delete(listener);
  }

  /** MAWS #974: the listings a `restated` deferred, judged as it would have once no first member is held early. */
  async #judgeDeferred(): Promise<void> {
    const link = this.#links;
    for (const listing of [...this.#deferred]) {
      if (link !== this.#links || this.#pins.anyEarly || this.#placing > 0) return; // judged by the next restatement, or as the last of them ends
      try {
        if (!this.#listedBy(listing) && !(await this.#holdsKept(listing))) await this.#withdraw(listing);
      } catch (error) {
        this.#owe(listing, link, error);
        continue;
      }
      if (link !== this.#links) return;
      this.#deferred.delete(listing);
    }
    this.#whole();
  }

  /**
   * C6.3 (V21): a held, unjoined lane B member's engine session, its sheet placed by the resolver under `appSessionId`
   * (the spine loaded), joined to it as a live row would join it, and reported. Nothing for a member joined already or
   * of lane A. False where no member of the engine session is held (not yet restated), or (C6.3's walk, M4) where the
   * member would not be listed at the hub now (private, or of a project not relayed): the source asks again at its next
   * move. A sheet joins its member only where §6's count and push reach: a listing made elsewhere would sign the session
   * into a member's direct listings, which tells a member who may list it that a question waits, where the hub tells
   * no one.
   */
  async joinPlaced(session: string, appSessionId: string): Promise<boolean> {
    const member = this.#members.get(session);
    if (member === undefined) return false;
    if (member.lane !== 'B' || this.#apps.has(session)) return true;
    if (this.#ctx.listings.qualifies?.({ project: member.project, ...(member.access === undefined ? {} : { access: member.access }) }) === false) return false;
    const release = this.#ctx.hold?.('a MAWS-run session joined by its sheet') ?? (() => {});
    try {
      this.#joinTo(session, appSessionId);
      this.#changed(member, undefined);
      await this.#report(member);
      return true;
    } finally {
      release();
    }
  }

  /** C6.3 (V21): a listing held for `session`'s sheet, with no member joined under it, withdrawn as `restated` would have. */
  async releaseKept(session: string): Promise<void> {
    for (const [listing, held] of [...this.#kept]) {
      if (held !== session) continue;
      this.#kept.delete(listing);
      await this.#withdraw(listing);
    }
  }

  /** A `member` frame: the session's record as it stands. */
  async member(frame: Record<string, unknown>): Promise<void> {
    await this.#place(() => this.#take(frame, { restates: true })); // MAWS #974: it may end an early hold (a word of it, `gone`)
  }

  /**
   * A `member` frame taken. `restates`: it restates its session (sminos sent it). `replay`: a held frame processed as a
   * member just arrived (its pin committed, or its early hold released), never held early again; `app`, the app session
   * of the live row that confirmed its commit, which joins it (scalpel-5#2).
   */
  async #take(frame: Record<string, unknown>, how: { restates: boolean; replay?: boolean; app?: string }): Promise<void> {
    const { restates } = how;
    if (frame.gone === true) {
      if (!isId(frame.session)) return;
      if (this.#dropHeld(frame.session)) {
        this.#unrestated?.delete(frame.session); // R4-6: held, so no trace
        return this.#forgetJoin(frame.session); // MAWS #974: but a kept join of a member gone goes, as `gone` forgets it
      }
      return this.gone(frame.session);
    }
    const member = readMember(frame);
    if (member === null) return this.#ctx.log('endpoint: an RL10 member frame that is not one was ignored');
    // Ticket 851 (R4-6): a hidden pin's lane B member is held, untouched, until its commit; one whose prestart ended is
    // dropped. Before the channel rule, which would mark it.
    if (member.lane === 'B' && (this.#pins.isHidden(member.session) || this.#pins.isEnded(member.session))) {
      if (restates) this.#unrestated?.delete(member.session);
      if (this.#pins.isHidden(member.session)) this.#pins.hold(member.session, frame);
      return;
    }
    // The prestart panel (scalpel-4#6): a first lane B member is held early, its sight alone marked, before anything of it
    // is recorded or told (RL10 would send its audience), until the host says whether it is a hidden pin's.
    let rows: LiveRow[] | null = null;
    if (member.lane === 'B' && how.replay !== true && !this.#members.has(member.session)) {
      if (restates) this.#unrestated?.delete(member.session);
      if (this.#pins.isEarly(member.session)) return this.#pins.hold(member.session, frame); // newer than the one held early
      const sight = await this.#firstSight(member.session, frame);
      if (sight === null || !this.#pins.isEarly(member.session)) return; // or settled meanwhile by a word, which took it
      rows = sight.rows;
    }
    // A frame held for a pin committed since is older than this one, and its replay is moot. A first frame held early
    // leaves its hold here, in the step it is processed (Decision Log 21: no decision reads it between the bridge and
    // the record), its readers told with the record (`#changed`), or here when this frame is lane A's.
    if (member.lane === 'A') {
      this.#standing.terminal(member.session);
      this.#dropHeld(member.session);
    } else this.#pins.drop(member.session);
    // A session whose project is a declared channel's id is not held (Interfaces §D): a channel is no project, and its
    // frame is not kept, restates nothing and reports no listing. A lane B frame is still a sminos record seen (P5 O12
    // M11), handed off as the join hands one off (`#refusedSight`), so a spawner's bridge ends at it as at any first
    // record, and the session stays closed with no record to decide on.
    if (isChannelId(member.project)) {
      this.#ctx.log(`endpoint: session ${member.session.slice(0, 8)} names a sminos channel as its project; a channel is no project, and the session is not held`);
      return member.lane === 'B' ? this.#refusedSight(member) : this.gone(member.session);
    }
    // A lane change is the session leaving and then arriving (docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md,
    // Interfaces §E): `gone` withdraws the listing under the old lane and drops what notify and the join kept of it,
    // and the frame is then the session's first.
    const held = this.#members.get(member.session);
    if (held !== undefined && held.lane !== member.lane) {
      this.#turning.add(member.session); // RW10 X8: what is told as it leaves reads no record as none yet
      await this.gone(member.session).finally(() => this.#turning.delete(member.session));
    }
    if (restates) this.#unrestated?.delete(member.session);
    const before = this.#members.get(member.session);
    this.#members.set(member.session, member);
    if (before === undefined || JSON.stringify(before) !== JSON.stringify(member)) this.#see('frame');
    // P5 O12 M11: told before the join, which awaits the engine host, so a subscription the spawner holds by the bridge
    // is held at once (by its engine session) by a first record that grants it nothing; told again once joined
    this.#changed(member, before);
    if (member.lane === 'B' && !this.#apps.has(member.session)) {
      if (how.app !== undefined) this.#joinTo(member.session, how.app); // scalpel-5#2: the live row that confirmed its commit
      else {
        this.#mark('engines', member.session); // P5 O12 M11: seen, on disk before the join, which may never place it
        await this.#join(member.session, rows);
      }
      // C6.3 (round 3): a member the join left unjoined is placed by the index's binding of its engine session, if any,
      // and joined by it where the record names that engine session now (MAWS #974), before its listing is restated
      if (!this.#apps.has(member.session) && this.#members.get(member.session) === member) this.#reconcile(member.session);
      if (this.#apps.has(member.session)) this.#changed(member, undefined);
    }
    // The listing the frame reports is restated: lane A its session id, lane B its appSessionId once the join placed it.
    const listing = this.listingId(member.session);
    if (listing !== null) this.#unreported?.delete(listing);
    // Ticket 851 (R4-6): pulled back while the join was out (its `hidden` heard meanwhile): nothing to report
    if (this.#members.get(member.session) !== member) return;
    await this.#report(member);
    await this.#recheckKept(member.session); // C6.3 (V21): a held listing follows the member as it stands now
  }

  /** A session that left (or wasn't restated): withdrawn, its record gone. */
  async gone(session: string): Promise<void> {
    this.#forgetJoin(session); // MAWS #974: a member gone, joined here or only on disk, is joined by nothing again
    if (this.#dropHeld(session)) return; // ticket 851 (R4-6): a held member leaves no trace
    const member = this.#members.get(session);
    // A session held only as a listing (from before a restart) is gone by its listing's id; read before the member goes.
    const listing = member === undefined ? session : this.listingId(session);
    this.#members.delete(session);
    if (member !== undefined) {
      this.#apps.delete(session);
      this.#superseded.delete(session);
      this.#changed(member, member);
      this.#see('gone');
    }
    // C6.3 (V21): a listing held for its sheet ends with the member
    for (const [kept, held] of [...this.#kept]) {
      if (held !== session) continue;
      this.#kept.delete(kept);
      if (kept !== listing) await this.#withdraw(kept);
    }
    // A lane B app's listing outlives an engine session it superseded: while another member holds the listing (the
    // app's engine session now), retiring the old record withdraws and forgets nothing.
    if (listing !== null && !this.#listedBy(listing)) {
      await this.#withdraw(listing);
    } else if (listing !== null && member !== undefined) {
      // P5 Decision Log 190 (b): a superseded record that deferred to the one that left reports the listing now (the
      // spine's index can lag a `/clear`, so the record it deferred to may have been the older).
      for (const other of this.sessions()) {
        const stays = this.#members.get(other);
        if (stays !== undefined && this.#superseded.has(other) && this.listingId(other) === listing) await this.#report(stays);
      }
    }
  }

  /**
   * Ticket 851 (R4-6): the engine host's `engine.prestart` for a pin: `hidden` holds its member (one processed before it
   * heard is pulled back, unless joined); `committed` processes the held frame as a member just arrived, in turn with
   * sminos's frames; `ended` drops it with no trace. Settles once what it set going is done.
   */
  async prestart(payload: unknown): Promise<void> {
    await this.#place(() => this.#prestartWord(payload)); // MAWS #974: a word ends an early hold, its replay's turn waited for
  }

  async #prestartWord(payload: unknown): Promise<void> {
    if (!isObject(payload) || !isId(payload.engineSessionId) || typeof payload.state !== 'string' || !PRESTART_WORDS.has(payload.state)) return;
    const session = payload.engineSessionId;
    const word = payload.state as PrestartWord;
    this.#awaiting.delete(session); // the host's own word settles it
    // Decision Log 21: where a first frame's sight mark went while it was held early, taken back with it
    const sight = [...(this.#pins.sight(session) ?? [])];
    if (word === 'hidden') {
      this.#pins.hide(session);
      return this.#pullBack(session, sight);
    }
    if (word === 'ended') {
      this.#pins.end(session);
      await this.#pullBack(session, sight); // one processed before any word of it was heard
      this.#pins.drop(session);
      return;
    }
    this.#pins.reveal(session);
    if (this.#pins.isHeld(session)) await this.#arrive(session);
  }

  /**
   * Ticket 851 (R4-6): the engine host's hidden set read whole (`engine.prestarts`), at each link to it: a pin it names
   * that no word told is hidden; a hidden pin it leaves out that no word settled meanwhile is committed when a live row
   * names it, else ended, once the host's start-up adoptions have ended (M4's review, finding 1: a successor lists a
   * promoted engine only once it has adopted it). A read that fails keeps everything as it is.
   */
  async restatePrestarts(): Promise<void> {
    const link = ++this.#hostLinks;
    const read = this.#pins.beginRead();
    const { hidden, why } = await this.#hiddenRead();
    const settled = this.#pins.settle(read, hidden);
    if (settled === null) {
      if (hidden === null && !this.#pins.empty) this.#ctx.log(`endpoint: the engine host's hidden prestarts could not be read (${why}); their members stay held until the next link`);
      return;
    }
    for (const session of settled.added) await this.prestart({ engineSessionId: session, state: 'hidden' });
    // scalpel-4#6: a first member held early before this read began, which its answer leaves out, is no hidden pin's
    const named = new Set(hidden);
    const released = this.#pins.earlyBefore(read).flatMap((session) => (named.has(session) ? [] : [this.#releaseEarly(session)]));
    this.#awaiting = new Map(settled.unsettled);
    await Promise.all([...released, this.#settleAwaiting(false, link)]);
  }

  /**
   * The prestart panel (scalpel-5#1): the link to the engine host was lost. A settlement begun on it reads nothing more,
   * so no answer of a successor (one still adopting) decides on what that link's status said.
   */
  hostLinkLost(): void {
    this.#hostLinks += 1;
  }

  /**
   * Ticket 851 (M4's review, finding 1): the engine host's `host.supervisorStatus`: once it says the start's adoptions have
   * ended, the pins the latest read left out are settled.
   */
  async hostStatus(status: unknown): Promise<void> {
    if (this.#awaiting.size === 0 || !isObject(status) || (isObject(status.holder) && status.holder.adopting === true)) return;
    await this.#settleAwaiting(true, this.#hostLinks);
  }

  /** A project's `machine` presence: its known checkouts here. */
  presence(project: string, body: unknown): void {
    const checkouts = presenceCheckouts(body);
    if (checkouts === null) return this.#ctx.log(`endpoint: a machine presence of project ${project.slice(0, 64)} with no checkouts was ignored`);
    this.#checkouts.set(project, checkouts);
  }

  // ---- What the endpoint reads ------------------------------------------------------------------------------------

  /** Ticket 851 (R4-6): whether `session` is a prestart's pin, hidden or ended, whose member is held apart or dropped. */
  prestartPin(session: string): boolean {
    return this.#pins.isHidden(session) || this.#pins.isEnded(session);
  }

  /** The member frame held for a session (by its engine session id), or null. */
  get(session: string): Member | null {
    return this.#members.get(session) ?? null;
  }

  /** Whether a restatement after a welcome is open (its `restated` not yet come): the set held may be partial. */
  get restating(): boolean {
    return this.#unrestated !== null;
  }

  /** Every session held now, by its engine session id. */
  sessions(): string[] {
    return [...this.#members.keys()];
  }

  /** The id a session is listed under: lane A its session, lane B its appSessionId once joined (null before). */
  listingId(session: string): string | null {
    const member = this.#members.get(session);
    if (member === undefined) return null;
    return member.lane === 'A' ? session : (this.#apps.get(session) ?? null);
  }

  /**
   * U9: what the spine's record says of a lane B app session's listing (archived, its title), as last read or heard;
   * null while nothing is known of it (a lane A session's id, or one not yet read).
   */
  recordSays(listingId: string): RecordSays | null {
    return this.#records.get(listingId) ?? null;
  }

  /**
   * U9: the spine said a record changed (`session.changed`): a joined lane B session's listing is judged again when what
   * it says of the listing moved. Any other record is passed by.
   */
  async recordChanged(record: unknown): Promise<void> {
    if (!isObject(record) || !isId(record.appId)) return;
    const app = record.appId;
    const rev = ++this.#revision;
    this.#recordRevision.set(app, rev);
    // C6.3 (the branch review): the index's word that an engine session runs under this app session passes the engine
    // session's mark to it (as the join does), so a `/clear` after it is covered with no decision's read writing anything
    if (isId(record.engineSessionId)) this.#indexPlaces(record.engineSessionId, app);
    if (this.#unreconciled.size > 0) this.#reconcileAll(); // the index moved: its bindings may read now
    // Ticket 851 (D11): an unjoined lane B member the record names by its engine session is joined to the record's app
    // session when a live row pairs the two (M4's review, finding 5: that member alone), so a session committed after its
    // member arrived is listed from Send on
    const engine = record.engineSessionId;
    const placed = isId(engine) ? this.#members.get(engine) : undefined;
    this.#standing.record(app, record.archived || !isId(engine) ? undefined : engine,
      placed?.lane === 'B' && this.#keptJoins()?.get(placed.session) === app ? placed.project : undefined);
    const joining = isId(engine) && this.#members.get(engine)?.lane === 'B' && !this.#apps.has(engine) ? engine : null;
    const reporting = () => this.sessions().filter((session) => this.#members.get(session)?.lane === 'B' && this.listingId(session) === app);
    if (joining === null && reporting().length === 0) return;
    const release = this.#ctx.hold?.('a listing following its record') ?? (() => {});
    try {
      let joined: string | null = null;
      const live = joining !== null ? await this.#liveRows() : [];
      if (this.#recordRevision.get(app) !== rev) return;
      if (joining !== null && this.#joinNamed(joining, app, live)) {
        this.#changed(this.#members.get(joining)!, undefined);
        joined = joining;
      } else if (joining !== null && this.#members.get(joining)?.lane === 'B' && !this.#apps.has(joining) && this.#reconcile(joining)) {
        // MAWS #974 (the confirming review's C): no live row pairs them (a released member), and a ready index may have
        // answered none for it before it held the record: its binding, read again at the record's own word
        this.#changed(this.#members.get(joining)!, undefined);
        joined = joining;
      }
      const listed = reporting();
      if (listed.length === 0) return;
      const now = recordSaysOf(record);
      const before = this.#records.get(app);
      this.#records.set(app, now);
      const moved = before === undefined || before.archived !== now.archived || before.title !== now.title;
      for (const session of listed) {
        const member = this.#members.get(session);
        if (member !== undefined && (moved || session === joined)) await this.#report(member);
      }
    } finally {
      release();
    }
  }

  // The index is authoritative for a deleted conversation. Withdraw it as for Archive even if the
  // session's last member report is still here. A later discovery will say what stands then.
  async recordRemoved(app: string): Promise<void> {
    this.#recordRevision.set(app, ++this.#revision);
    this.#standing.record(app);
    // A member restated after restart must not rejoin by the old binding, even if sminos was
    // away when the record went. A restored transcript can join again by its new index binding.
    const kept = [...(this.#keptJoins() ?? [])].filter(([, id]) => id === app);
    for (const [engine] of kept) this.#forgetJoin(engine);
    const joined = this.sessions().some((id) => this.#members.get(id)?.lane === 'B' && this.listingId(id) === app);
    if (joined) this.#records.set(app, { archived: true, title: null });
    else if (kept.length === 0) return;
    await this.#ctx.listings.gone(app);
  }

  engineStatus(status: unknown): void {
    if (!isObject(status) || !isId(status.engineSessionId) || !isId(status.appSessionId)) return;
    this.#statusRevision.set(status.appSessionId, ++this.#revision);
    if (status.process === 'exited' && isObject(status.exit)) this.#standing.status(status.appSessionId, status.engineSessionId, status.exit.reason);
    else if (status.process === 'ready') this.#standing.status(status.appSessionId, status.engineSessionId, null);
  }

  /** The appSessionId a lane B member was joined to, or null. */
  appSessionId(session: string): string | null {
    return this.#apps.get(session) ?? null;
  }

  /**
   * P5 O8 M6b: the member a lane B app session's record acts go to, the one keying sminos's record: of the members joined to
   * `appSessionId`, `preferred` (the engine session the spine records for it) when it is one, else the one a superseded
   * record doesn't stand for (Decision Log 190 (b)), else the only one; null when none is joined, or two can't be told
   * apart.
   */
  recordMember(appSessionId: string, preferred?: string): string | null {
    const joined = [...this.#apps].flatMap(([session, app]) => (app === appSessionId && this.#members.get(session)?.lane === 'B' ? [session] : []));
    if (preferred !== undefined && joined.includes(preferred)) return preferred;
    const standing = joined.filter((session) => !this.#superseded.has(session));
    if (standing.length === 1) return standing[0];
    return joined.length === 1 ? joined[0] : null;
  }

  /** The project whose presence lists `checkout`, or null (a spawn's project, Interfaces §D). */
  projectOfCheckout(checkout: string): string | null {
    for (const [project, paths] of this.#checkouts) if (paths.includes(checkout)) return project;
    return null;
  }

  /**
   * P5 O12 M11: a lane B record read under its appSessionId marks that app session handed off first, and is withheld
   * (none) while the mark can't be made durable.
   */
  record(target: SessionTarget): SessionRecord | null {
    const member = this.#members.get(target.session);
    if (member === undefined || member.lane !== target.lane) return null;
    if (target.lane === 'B' && target.appSessionId !== '' && !this.#placed(target.session, target.appSessionId)) return null;
    return this.recordOf(member.session);
  }

  /**
   * C6.3 (the branch review): `record` as a decision reads it, writing nothing. A lane B record read under an app session
   * is answered only where the hand-off it rests on is on disk already: that app session marked, or the engine session's
   * own mark (which `handedOff` passes to the app session, and which a member's sight writes). Else none, as `record`
   * answers while the mark cannot be made durable. So a caller's request never writes `handed-off.json`: the mark is
   * made at a member's sight and moved at its join, which are sminos's and the engine host's transitions, not a read's.
   */
  peek(target: SessionTarget): SessionRecord | null {
    const member = this.#members.get(target.session);
    if (member === undefined || member.lane !== target.lane) return null;
    if (target.lane === 'B' && target.appSessionId !== '') {
      const durable = this.#durable; // as a trusted transition left it: a read never reads the file, nor prunes it
      if (durable === null || !(durable.apps.has(target.appSessionId) || durable.engines.has(target.session))) return null;
    }
    return this.recordOf(member.session);
  }

  /**
   * C6.3 (the branch review): `handedOff` as a decision reads it, writing nothing and reading only what a trusted
   * transition made: true until the mark was placed against the index at this start (`startMarks`), and while it cannot
   * be read. Its engine-to-app passing is that start's, the index's word (`recordChanged`) and the join's, never a read's.
   * A first frame held early reads as `handedOff` says (Decision Log 21).
   */
  peekHandedOff(target: SessionTarget): boolean {
    const durable = this.#durable;
    // a member's engine session whose app session the index has not yet been read for: any bridge may be its successor's
    if (!this.#marksPlaced || this.#bridgesWait() || durable === null || target.lane !== 'B') return true;
    const sighted = this.#sightReads(target, durable);
    if (sighted !== null) return sighted;
    const { appSessionId: app, session } = target;
    return durable.apps.has(app) || this.#pending.apps.has(app) || durable.engines.has(session) || this.#pending.engines.has(session);
  }

  /**
   * C6.3 (the branch review): the hand-off mark at the endpoint's start, a trusted transition. It is read, and where it
   * holds anything it is placed against the index's records (`session.list`): an app session the spine no longer holds
   * loses its mark (P5 O12 M11's prune), and an engine session's mark whose record the index names passes to that app
   * session, so a `/clear` after it is covered though sminos has not restated it. One write, with every mark still
   * waiting (a write that failed before is made again here). Tried again on a backoff while the mark cannot be read or
   * the spine cannot answer; until it is done a decision reads every lane B session as handed off.
   */
  startMarks(): void {
    this.#marksStopped = false;
    void this.#placeMarks(0);
  }

  /** The endpoint stops: no retry of `startMarks` is made. */
  stopMarks(): void {
    this.#marksStopped = true;
    if (this.#marksTimer !== null) clearTimeout(this.#marksTimer);
    this.#marksTimer = null;
    if (this.#reconcileTimer !== null) clearTimeout(this.#reconcileTimer);
    this.#reconcileTimer = null;
  }

  /**
   * C6.3 (the branch review, round 3): an unjoined lane B member's engine session placed under the app session the
   * index's bindings name for it now (the synchronous seam, which loads nothing), as the join would place it, whichever
   * arrived first: the index's binding or sminos's member. So a `/clear` after it is covered though the index announces
   * nothing more of the old engine session. Bindings that cannot be read now leave it pending (the bridge closed, but for
   * a released member: `#bridgesWait`) and are read again on a backoff and at the index's next word. MAWS #974 (the L4
   * panel's scalpel-4#2): a binding whose record names that very engine session now joins the member, as a live row
   * would (a released member after an engine host's restart has none, and may have no kept join); whether it did.
   */
  #reconcile(engine: string): boolean {
    const bindings = this.#ctx.bindings;
    if (bindings === undefined) return false; // an endpoint given no index seam (a suite's): as before
    let bound: { appSessionId: string; engineSessionId?: string } | null | 'unread' = 'unread';
    try {
      if (bindings.ready()) bound = bindings.of(engine);
    } catch {
      bound = 'unread';
    }
    if (bound === 'unread') {
      this.#unreconciled.add(engine);
      this.#reconcileLater();
      return false;
    }
    this.#unreconciled.delete(engine);
    if (bound === null || !isId(bound.appSessionId) || this.#apps.has(engine)) return false;
    if (bound.engineSessionId === engine && this.#members.get(engine)?.lane === 'B' && !this.#pairedElsewhere(engine, bound.appSessionId)) {
      this.#joinTo(engine, bound.appSessionId);
      return true;
    }
    this.#placed(engine, bound.appSessionId);
    return false;
  }

  /**
   * MAWS #974 (the confirming review's A): whether `app` is paired with another engine session on stronger evidence than
   * the index's binding, which can lag a `/clear` (the host names the new engine session while the index still names the
   * old): a member joined to it (by a live row, a spawn or a kept join; one a spawn found superseded is not), or a kept
   * join naming another engine session, or kept joins that cannot be read. A binding recovers a missing pairing only.
   */
  #pairedElsewhere(engine: string, app: string): boolean {
    for (const [other, to] of this.#apps) if (to === app && other !== engine && !this.#superseded.has(other)) return true;
    const joins = this.#keptJoins();
    if (joins === null) return true;
    for (const [other, to] of joins) if (to === app && other !== engine) return true;
    return false;
  }

  /**
   * Whether a member whose binding cannot be read yet may have been moved by a `/clear` to an app session a bridge names:
   * any but a released one (MAWS #974, sminos's `stopped`: no process of it runs until MAWS or a terminal starts one,
   * and then its frame is no longer `stopped`), so a released member waiting on the bindings closes no spawner's bridge
   * (the L4 panel's scalpel-4#2).
   */
  #bridgesWait(): boolean {
    for (const engine of this.#unreconciled) if (this.#members.get(engine)?.state !== RELEASED) return true;
    return false;
  }

  #reconcileLater(): void {
    if (this.#reconcileTimer !== null || this.#marksStopped) return;
    this.#reconcileTimer = setTimeout(() => {
      this.#reconcileTimer = null;
      this.#reconcileTries += 1;
      this.#reconcileAll();
    }, Math.min(MARKS_RETRY_MS * 2 ** this.#reconcileTries, MARKS_RETRY_MAX_MS));
    this.#reconcileTimer.unref?.();
  }

  #reconcileAll(): void {
    for (const engine of [...this.#unreconciled]) if (this.#reconcile(engine)) void this.#joinedLate(engine);
    if (this.#unreconciled.size === 0) this.#reconcileTries = 0;
  }

  /**
   * MAWS #974: a member the index's binding joined after its frame was taken, told and listed as its frame would have
   * been. Its listing is published in turn with sminos's frames, and only while the member and its pairing are still the
   * ones it joined once the record's read answers (the confirming review's B): a `gone` or a newer frame taken meanwhile
   * is the newer word, and this report is not put over it.
   */
  async #joinedLate(engine: string): Promise<void> {
    const member = this.#members.get(engine);
    const app = this.#apps.get(engine);
    if (member === undefined || app === undefined) return;
    this.#changed(member, undefined);
    const current = () => this.#members.get(engine) === member && this.#apps.get(engine) === app;
    try {
      await this.#turn(async () => {
        if (current()) await this.#report(member, current);
      });
    } catch (error) {
      this.#ctx.log(`endpoint: a lane B session joined by its index binding was not listed: ${(error as Error).message}`);
    }
  }

  async #placeMarks(tries: number): Promise<void> {
    this.#marksTimer = null;
    if (this.#marksStopped || this.#marksPlaced) return;
    const durable = this.#marks();
    if (durable === null) return this.#placeMarksLater(tries);
    if (durable.apps.size === 0 && durable.engines.size === 0 && this.#pending.apps.size === 0 && this.#pending.engines.size === 0) {
      this.#marksPlaced = true; // nothing to place: no read of the spine
      return;
    }
    const before = this.#standing.snapshot();
    let response;
    try {
      response = await this.#ctx.dispatch('machine', 'session.list', { includeArchived: true });
    } catch {
      return this.#placeMarksLater(tries);
    }
    if (this.#marksStopped) return;
    // Only a valid list places the mark, or a spine that has no such command (nothing it could list): an error (an
    // unavailable index answers `internal`) or a malformed list proves nothing, and is asked again, the bridge closed
    if (!response.ok) {
      if (response.error.code !== 'unknown_command') return this.#placeMarksLater(tries);
      this.#marksPlaced = true;
      return;
    }
    if (!isObject(response.value) || !Array.isArray(response.value.sessions)) return this.#placeMarksLater(tries);
    const sessions = response.value.sessions.filter(isObject);
    this.#standing.prune(before, new Map(sessions.flatMap(record =>
      isId(record.appId) && isId(record.engineSessionId) && record.archived !== true ? [[record.appId, record.engineSessionId] as const] : [])));
    const held = new Set(sessions.flatMap((record) => (isId(record.appId) ? [record.appId] : [])));
    const gone = [...durable.apps].filter((app) => !held.has(app));
    const passed: string[] = [];
    for (const record of sessions) {
      const engine = record.engineSessionId;
      if (!isId(record.appId) || !isId(engine) || !(durable.engines.has(engine) || this.#pending.engines.has(engine))) continue;
      this.#pins.markPassed(engine, record.appId, !durable.apps.has(record.appId) && !this.#pending.apps.has(record.appId)); // Decision Log 21
      this.#pending.apps.add(record.appId);
      passed.push(engine);
    }
    const changes = gone.length > 0 || passed.length > 0 || this.#pending.apps.size > 0 || this.#pending.engines.size > 0;
    // a write that fails is made again on the backoff (its marks wait, counted, and close their sessions meanwhile)
    if (changes && !this.#persist(durable, { apps: gone, engines: passed })) return this.#placeMarksLater(tries);
    this.#marksPlaced = true;
  }

  #placeMarksLater(tries: number): void {
    if (this.#marksStopped) return;
    this.#marksTimer = setTimeout(() => void this.#placeMarks(tries + 1), Math.min(MARKS_RETRY_MS * 2 ** tries, MARKS_RETRY_MAX_MS));
    this.#marksTimer.unref?.();
  }

  /**
   * P5 O12 M11: whether a sminos record was seen for an engine session of the lane B session `target` (its app session,
   * or the engine session placed, for a record the join could not place), after which the bridge never applies to it.
   * Every session reads as handed off while the mark can't be read, and once marked though not yet on disk. An engine
   * session's mark found under a placement passes to its app session, so the next engine session (a `/clear`) is covered.
   * Ticket 851's panel, Decision Log 21: while a first frame is held early, the mark its sight made, wherever it passed,
   * is no sight yet in this process (`#sightReads`).
   */
  handedOff(target: SessionTarget): boolean {
    const durable = this.#marks();
    if (durable === null || target.lane !== 'B') return true;
    const sighted = this.#sightReads(target, durable);
    if (sighted !== null) return sighted;
    const { appSessionId: app, session } = target;
    if (durable.apps.has(app) || this.#pending.apps.has(app)) return true;
    if (!durable.engines.has(session) && !this.#pending.engines.has(session)) return false;
    if (app !== '') this.#placed(session, app);
    return true;
  }

  /**
   * Ticket 851's panel, Decision Log 21 (docs/doperpowers/plans/2026-11-24-prestart-engine.md): whether `target` reads
   * as handed off while its engine session's first frame is held early, its sight the first mark of that engine session.
   * The hold withholds the record's telling, not reading through it: the mark that sight made counts for nothing in this
   * process, nor any app session it alone passed to, so the spawner's bridge stands as it did before the record arrived.
   * Null when no such sight is held, or while its mark is on disk nowhere (its write failed, a full disk): until then it
   * counts as any mark not yet written does, so nothing is bridged on a sight a restart would forget. A mark older than
   * the sight (a restart in the hold) counts as ever.
   */
  #sightReads(target: Extract<SessionTarget, { lane: 'B' }>, durable: MarkSets): boolean | null {
    const sight = this.#pins.sight(target.session);
    if (sight === null || !(durable.engines.has(target.session) || [...sight].some((passed) => durable.apps.has(passed)))) return null;
    const app = target.appSessionId;
    return app !== '' && !sight.has(app) && (durable.apps.has(app) || this.#pending.apps.has(app));
  }

  /**
   * A held frame of `session` dropped unprocessed (sminos's departure); whether one was. A first frame's sight held
   * early counts from now on (Decision Log 21), so its readers are told.
   */
  #dropHeld(session: string): boolean {
    const sighted = this.#pins.sight(session) !== null;
    if (!this.#pins.drop(session)) return false;
    if (sighted) this.#tell({ lane: 'B', session, appSessionId: '' });
    return true;
  }

  /** The record authorization reads of a session, by its engine session id, whatever its lane; null when none is held. */
  recordOf(session: string): SessionRecord | null {
    const member = this.#members.get(session);
    if (member === undefined) return null;
    return {
      session: member.session,
      lane: member.lane,
      owners: member.owners,
      ...(member.access === undefined ? {} : { access: member.access }),
      ...(member.shares === undefined ? {} : { shares: member.shares }),
      ...(member.launch === undefined ? {} : { launch: member.launch }),
      ...(member.policyRev === undefined ? {} : { policyRev: member.policyRev }),
    };
  }

  onChange(listener: (target: SessionTarget) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * FV2 (M2's `watch`): told of every change of what sminos reported (`SeenWhat`), where `onChange` tells only of what
   * authorization reads. Told synchronously, as the change is made; a listener must not await.
   */
  onSeen(listener: (what: SeenWhat) => void): () => void {
    this.#seen.add(listener);
    return () => this.#seen.delete(listener);
  }

  known(path: string): boolean {
    return this.projectOfCheckout(path) !== null;
  }

  /** The connection ended or was replaced (or the endpoint stops): a restatement it left unfinished withdraws nothing. */
  stop(): void {
    this.#unrestated = null;
    this.#unreported = null;
    this.#deferred.clear(); // MAWS #974: what it deferred is the unfinished restatement's
    this.#unlink();
    this.#see('ended');
  }

  // ---- Inside -----------------------------------------------------------------------------------------------------

  /** Ticket 851 (R4-6): `take` in turn with sminos's frames. */
  #turn(take: () => Promise<void>): Promise<void> {
    return this.#ctx.inTurn?.(take) ?? take();
  }

  /**
   * Ticket 851 (R4-6): a lane B member processed before its pin's word was heard, unjoined, is pulled back: held again,
   * its engine session's handed-off mark removed (a fresh pin's, which nothing else marks), its readers told the record
   * went, and RL10 told. A joined one names a public row, never a hidden pin's, and stays.
   * M4's review, finding 4: one processed unjoined and gone before the word (sminos's `gone`, or left out of a
   * restatement) loses the same lasting traces, the mark and what RL10 kept of its audience. Its engine session's mark
   * tells it: an unjoined lane B member is marked by it, and a placement drops it, so a joined one keeps everything.
   * Decision Log 21: `sight`, the app sessions a first frame's sight mark alone passed to while it was held early (the
   * spine's word of its engine session), whose marks are taken back with it.
   */
  async #pullBack(session: string, sight: readonly string[] = []): Promise<void> {
    const member = this.#members.get(session);
    if (member !== undefined) {
      if (member.lane !== 'B') return;
      if (this.#apps.has(session)) return this.#ctx.log(`endpoint: session ${session.slice(0, 8)} is joined to an app session; a prestart's word of it changes nothing`);
      this.#members.delete(session);
      this.#superseded.delete(session);
      this.#pins.hold(session, member as unknown as Record<string, unknown>);
      this.#see('gone');
    } else if (!this.#pending.engines.has(session) && this.#marks()?.engines.has(session) !== true && sight.length === 0) return; // nothing of it kept
    this.#pending.engines.delete(session);
    for (const app of sight) this.#pending.apps.delete(app);
    const durable = this.#marks();
    if (durable !== null && (durable.engines.has(session) || sight.some((app) => durable.apps.has(app)))) this.#persist(durable, { engines: [session], apps: sight });
    if (member !== undefined) this.#tell({ lane: 'B', session, appSessionId: '' });
    await this.#ctx.prestartMoved?.(session, 'held');
  }

  /**
   * Ticket 851 (R4-6): a committed pin's held frame processed as a member just arrived, taken in its turn (M4's review,
   * finding 3: a departure heard before it drops the frame), unless a frame taken first already was (newer than the held
   * one) or a word since holds or ends it again.
   */
  #arrive(session: string): Promise<void> {
    return this.#turn(async () => {
      if (this.#pins.isHidden(session) || this.#pins.isEnded(session)) return;
      const frame = this.#pins.take(session);
      if (frame === null || this.#members.has(session)) return;
      await this.#arrived(session, frame);
    });
  }

  /**
   * Ticket 851 (R4-6): a held frame processed in this turn as a member just arrived, and RL10 told; `app`, the app session
   * of the live row that confirmed its commit (scalpel-5#2).
   */
  async #arrived(session: string, frame: Record<string, unknown>, app?: string): Promise<void> {
    await this.#take(frame, { restates: false, replay: true, ...(app === undefined ? {} : { app }) });
    if (this.#members.has(session)) await this.#ctx.prestartMoved?.(session, 'arrived');
  }

  /**
   * The prestart panel (scalpel-4#6): `frame`, the first of the lane B member `session`, held early while the engine host
   * is asked: a live row naming it makes it public, the rows answered then; the hidden set naming it makes it a hidden
   * pin's (null: held); one that names it not, an ordinary member (no rows: the join reads them again, a commit may have
   * come between). Public or ordinary, it stays held until it is processed (`#take`). A host that cannot answer leaves it
   * held for a word, the next whole-set read, or the bound (null). A word heard meanwhile settles it (null). Its sight
   * is on disk first (P5 O12 M11: a restart while the host is asked loses nothing), its engine session's handed-off
   * mark; where that is the engine session's first mark, this process reads it, once on disk, as not yet made until the
   * member is processed or dropped (Decision Log 21, `#sightReads`), so nothing any reading rests on moves and nobody is
   * told (a write that fails is told, the mark counting meanwhile). A hidden pin's mark is taken back as at its word
   * (`#pullBack`). Nothing else of it is kept or told: no record, no audience, no project presence, no listing.
   */
  async #firstSight(session: string, frame: Record<string, unknown>): Promise<{ rows: LiveRow[] | null } | null> {
    const durable = this.#marks();
    const first = durable !== null && !durable.engines.has(session) && !this.#pending.engines.has(session);
    this.#pins.holdEarly(session, frame, first);
    // a first mark whose write fails counts as written (`#sightReads`): the reading moved, and its readers are told
    if (!this.#mark('engines', session) && first) this.#tell({ lane: 'B', session, appSessionId: '' });
    const rows = await this.#liveRowsRead();
    const live = rows?.some((row) => row.engineSessionId === session) === true;
    const hidden = live ? false : await this.#hostHides(session);
    if (!this.#pins.isEarly(session)) return null;
    if (hidden === true) {
      await this.prestart({ engineSessionId: session, state: 'hidden' });
      return null;
    }
    if (hidden === null) {
      this.#armEarly(session);
      return null;
    }
    return { rows: live ? rows : null };
  }

  /** Whether the engine host holds `session` hidden; an older host, which refuses `engine.prestarts`, holds none; null when it cannot answer. */
  async #hostHides(session: string): Promise<boolean | null> {
    const { hidden, code } = await this.#hiddenRead();
    if (hidden !== null) return hidden.includes(session);
    return code === 'unknown_command' ? false : null;
  }

  /** The engine host's hidden set (`engine.prestarts`); null with why when it cannot answer, and the error's code when it refused. */
  async #hiddenRead(): Promise<{ hidden: string[] | null; why: string; code: string | null }> {
    try {
      const response = await this.#ctx.dispatch('engine-host', 'engine.prestarts', undefined);
      const value = response.ok && isObject(response.value) && Array.isArray(response.value.hidden) ? response.value.hidden : null;
      if (value !== null) return { hidden: value.flatMap((pin) => (isObject(pin) && isId(pin.engineSessionId) ? [pin.engineSessionId] : [])), why: '', code: null };
      if (!response.ok) return { hidden: null, why: `${response.error.code}: ${response.error.message}`, code: response.error.code };
      return { hidden: null, why: 'an answer with no hidden set', code: null };
    } catch (error) {
      return { hidden: null, why: (error as Error).message, code: null };
    }
  }

  /** The prestart panel (scalpel-4#6): `session`'s early hold released at the bound unless something settles it first. */
  #armEarly(session: string): void {
    clearTimeout(this.#earlyTimers.get(session));
    const timer = setTimeout(() => {
      if (this.#earlyTimers.get(session) !== timer) return;
      this.#releaseEarly(session).catch((error: unknown) => this.#ctx.log(`endpoint: a member held early was not released: ${(error as Error).message}`));
    }, EARLY_HOLD_MS);
    timer.unref?.();
    this.#earlyTimers.set(session, timer);
  }

  /** The prestart panel (scalpel-4#6): a first member held early, still so in its turn, processed as an ordinary member just arrived. */
  #releaseEarly(session: string): Promise<void> {
    clearTimeout(this.#earlyTimers.get(session));
    this.#earlyTimers.delete(session);
    return this.#turn(() =>
      this.#place(async () => {
        if (!this.#pins.isEarly(session)) return;
        const frame = this.#pins.take(session);
        if (frame !== null) await this.#arrived(session, frame);
      }),
    );
  }

  /**
   * Ticket 851 (M4's review, finding 1): the pins the latest read left out, settled once the host's start-up adoptions have
   * ended (`ended`: its status said so); while they run, or while its status cannot be read, they wait, still held.
   */
  async #settleAwaiting(ended: boolean, link: number): Promise<void> {
    if (this.#awaiting.size === 0) return;
    if (!ended) {
      const adopting = await this.#hostAdopting();
      if (link !== this.#hostLinks) return; // scalpel-5#1: answered by a link since replaced
      if (adopting !== false) {
        this.#ctx.log(`endpoint: ${this.#awaiting.size} prestart pin(s) the engine host no longer holds hidden wait, held, ${adopting === null ? 'for a status it can answer' : 'for its adoptions to end'}`);
        return;
      }
    }
    await Promise.all([...this.#awaiting].map(([session, stamp]) => this.#turn(() => this.#place(() => this.#settlePin(session, stamp, link)))));
  }

  /** Whether the engine host's start-up adoptions are under way (`holder.adopting`; absent, an older host's: none); null while it cannot answer. */
  async #hostAdopting(): Promise<boolean | null> {
    try {
      const response = await this.#ctx.dispatch('engine-host', 'host.supervisorStatus', undefined);
      if (!response.ok || !isObject(response.value)) return null;
      return isObject(response.value.holder) && response.value.holder.adopting === true;
    } catch {
      return null;
    }
  }

  /**
   * Ticket 851 (R4-6): a pin the whole set left out, unless a word settled it first: committed when a live row names it,
   * else ended. Rows the host cannot answer decide nothing (M4's review, finding 1): it waits for the next read or status.
   * The prestart panel: decided on the rows of the link whose status said its adoptions had ended (`link`), never a
   * successor's (scalpel-5#1), and a committed member is joined on the row that names it (scalpel-5#2).
   */
  async #settlePin(session: string, stamp: number, link: number): Promise<void> {
    const current = () => this.#hostLinks === link && this.#awaiting.get(session) === stamp && this.#pins.stamp(session) === stamp;
    if (!current()) return;
    const live = await this.#liveRowsRead();
    if (!current() || live === null) return;
    this.#awaiting.delete(session);
    const row = live.find((status) => status.engineSessionId === session);
    if (row === undefined) return this.prestart({ engineSessionId: session, state: 'ended' });
    // in this turn already: the held frame is taken here, not in a turn of its own
    this.#pins.reveal(session);
    const frame = this.#pins.take(session);
    if (frame !== null && !this.#members.has(session)) await this.#arrived(session, frame, row.appSessionId);
  }

  /**
   * C6.3 (V21): whether `listing`, which a restatement left unreported, is held for a restated, unjoined lane B member
   * whose engine session's sheet the notifier keeps under it with a number above zero, the stored listing being what
   * `Listings` would sign for that member now. Reads nothing of the machine.
   */
  async #holdsKept(listing: string): Promise<boolean> {
    for (const session of [...this.#members.keys()]) {
      if (!(await this.#keptStands(listing, session))) continue;
      this.#kept.set(listing, session);
      this.#ctx.log(`endpoint: a stopped session's listing ${listing.slice(0, 8)} is held for its sheet's waiting questions`);
      return true;
    }
    return false;
  }

  /**
   * C6.3 (V21): whether `listing` may be held for the member of `session` as it stands now: a restated, unjoined lane B
   * member whose sheet the notifier keeps under that listing with a number above zero, and the stored listing what
   * `Listings` would sign for that member now (its owners, its project, and it qualifies). Reads nothing of the machine.
   */
  async #keptStands(listing: string, session: string): Promise<boolean> {
    const kept = this.#ctx.keptListing;
    const holds = this.#ctx.listings.holds;
    const member = this.#members.get(session);
    if (kept === undefined || holds === undefined || member === undefined) return false;
    if (member.lane !== 'B' || this.#apps.has(session) || kept(session) !== listing) return false;
    if (!(await holds(listing, { project: member.project, owners: member.owners, ...(member.access === undefined ? {} : { access: member.access }) }))) return false;
    return this.#members.get(session) === member && !this.#apps.has(session) && kept(session) === listing; // gone, changed, joined or its sheet gone meanwhile
  }

  /**
   * C6.3 (V21), the branch review: every listing held for `session`'s sheet judged again against its member as a frame
   * left it, as `restated` judged it. One that no longer stands (the member made private, moved to another project or
   * given other owners, or joined) is withdrawn, so the hub and `Listings.welcome` keep nothing the member no longer says.
   */
  async #recheckKept(session: string): Promise<void> {
    for (const [listing, held] of [...this.#kept]) {
      if (held !== session || (await this.#keptStands(listing, session))) continue;
      if (this.#kept.get(listing) !== session) continue; // released meanwhile
      this.#kept.delete(listing);
      await this.#withdraw(listing);
    }
  }

  /** Whether a member held now is listed under `listing`. */
  #listedBy(listing: string): boolean {
    for (const session of this.#members.keys()) if (this.listingId(session) === listing) return true;
    return false;
  }

  /** A listing no member held now reports under: withdrawn first, which settles what notify told the hub (`settled 0`, or owed), then forgotten. */
  async #withdraw(listing: string): Promise<void> {
    if (this.#listedBy(listing)) return;
    await this.#ctx.listings.gone(listing);
    this.#ctx.forget(listing);
    this.#records.delete(listing); // U9: read again if the session comes back
  }

  /**
   * Joins a lane B member to its appSessionId through `engine.sessions`, once; a host that can't answer leaves it unjoined.
   * P5 O12 M11: each app session joined is marked handed off in its engine session's stead.
   * P5 Decision Log 190 (b): a member the live rows leave unjoined (a `/clear` replaced its engine session before its
   * record arrived, or while `engine.sessions` was in flight; or the host away) is joined by its spawn instead (`#bySpawn`).
   */
  async #join(session: string, rows: readonly LiveRow[] | null = null): Promise<void> {
    if (this.#apps.has(session)) return;
    for (const status of rows ?? (await this.#liveRows())) {
      if (this.#members.get(status.engineSessionId)?.lane !== 'B') continue;
      this.#setApp(status.engineSessionId, status.appSessionId); // MAWS #974: kept
      this.#superseded.delete(status.engineSessionId); // Decision Log 190 (b): the live rows name it now
      this.#placed(status.engineSessionId, status.appSessionId);
    }
    if (!this.#apps.has(session)) await this.#bySpawn(session);
    // MAWS #974: a released member after an engine host's restart: no live row, no spawn act; its join from before
    const kept = this.#apps.has(session) ? undefined : this.#keptJoins()?.get(session);
    if (kept !== undefined && this.#members.get(session)?.lane === 'B' && !this.#apps.has(session)) this.#joinTo(session, kept);
  }

  /**
   * FV2: a lane B member joined to `app`, `onSeen` told where that is new. MAWS #974: the join kept on disk (the app
   * session's latest engine session alone), unless `keep` is false (a superseded engine session's join, `#bySpawn`).
   */
  #setApp(session: string, app: string, keep = true): void {
    const before = this.#apps.get(session);
    this.#apps.set(session, app);
    if (before !== app) this.#see('joined');
    if (!keep) return;
    const joins = this.#keptJoins();
    if (joins === null || (joins.get(session) === app && [...joins].every(([other, to]) => to !== app || other === session))) return;
    for (const [other, to] of [...joins]) if (to === app && other !== session) joins.delete(other);
    joins.set(session, app);
    this.#writeJoins(joins);
  }

  /**
   * MAWS #974: a completed restatement names every member sminos keeps, a released one included, so a kept join for an
   * engine session it left out (ended by `release --end`, or by sminos's 30-day backstop, while the endpoint was away)
   * names nothing any more.
   */
  #forgetUnrestatedJoins(): void {
    const joins = this.#keptJoins();
    if (joins === null) return;
    const held = new Set(this.#pins.held());
    const stale = [...joins.keys()].filter((session) => !this.#members.has(session) && !held.has(session));
    if (stale.length === 0) return;
    for (const session of stale) joins.delete(session);
    this.#writeJoins(joins);
  }

  /** MAWS #974: a member gone: its kept join goes with it. */
  #forgetJoin(session: string): void {
    const joins = this.#keptJoins();
    if (joins === null || !joins.delete(session)) return;
    this.#writeJoins(joins);
  }

  /** MAWS #974: the kept joins, read on first use; null while they can't be read (nothing is kept or joined by them then). */
  #keptJoins(): Map<string, string> | null {
    if (this.#joins !== null) return this.#joins;
    if (this.#ctx.joins === undefined) return (this.#joins = new Map());
    let read: Record<string, string> | null;
    try {
      read = this.#ctx.joins.read();
    } catch (error) {
      this.#ctx.log(`endpoint: the kept lane B joins could not be read: ${(error as Error).message}`);
      return null;
    }
    if (read === null) return null;
    return (this.#joins = new Map(Object.entries(read)));
  }

  #writeJoins(joins: Map<string, string>): void {
    try {
      this.#ctx.joins?.write(Object.fromEntries(joins));
    } catch (error) {
      this.#ctx.log(`endpoint: the kept lane B joins could not be written (${(error as Error).message}); a released session may go unlisted after a restart`);
    }
  }

  /**
   * Ticket 851 (D11; M4's review, finding 5): the member `session` joined to `app` when a live row pairs them and it is
   * still unjoined; no other member is placed. Whether it was.
   */
  #joinNamed(session: string, app: string, live: readonly LiveRow[]): boolean {
    if (!live.some((row) => row.engineSessionId === session && row.appSessionId === app)) return false;
    if (this.#members.get(session)?.lane !== 'B' || this.#apps.has(session)) return false; // gone or joined meanwhile
    this.#joinTo(session, app);
    return true;
  }

  /** The lane B member `session` joined to `app`, a live row's pairing: placed, its app session marked in its stead. */
  #joinTo(session: string, app: string): void {
    this.#setApp(session, app); // MAWS #974: kept
    this.#superseded.delete(session);
    this.#placed(session, app);
  }

  /** The engine host's live rows (`engine.sessions`), each naming both its sessions; none while it can't answer. */
  async #liveRows(): Promise<LiveRow[]> {
    return (await this.#liveRowsRead()) ?? [];
  }

  /** The engine host's live rows; null while it can't answer. */
  async #liveRowsRead(): Promise<LiveRow[] | null> {
    const rev = this.#revision;
    let response;
    try {
      response = await this.#ctx.dispatch('engine-host', 'engine.sessions', undefined);
    } catch (error) {
      this.#ctx.log(`endpoint: engine.sessions could not be read (${(error as Error).message}); a lane B session waits for its appSessionId`);
    }
    if (response?.ok !== true || !Array.isArray(response.value)) return null;
    return response.value.flatMap((status: unknown) => {
      if (!isObject(status) || !isId(status.appSessionId) || !isId(status.engineSessionId) ||
          (this.#recordRevision.get(status.appSessionId) ?? 0) > rev) return [];
      if ((this.#statusRevision.get(status.appSessionId) ?? 0) <= rev) this.engineStatus(status);
      return [{ appSessionId: status.appSessionId, engineSessionId: status.engineSessionId }];
    });
  }

  /**
   * P5 O12 M11 for a lane B record refused, its member held by nothing (docs/doperpowers/plans/2026-11-18-mw-sminos-channels.md,
   * M2's review): the session leaves, and its sight is handed off as the join hands one off. Before anything is awaited,
   * the app session it is joined to keeps its mark (placed again), or else its engine session is marked, authorization is
   * told, and the record held before goes with `gone`'s own steps, its readers told. Then an unjoined session's app
   * session is placed as the join finds it, the live rows' first and else the spawn's (`#bySpawn`, joining nothing, which
   * tells each app session it passes the sight to), so a `/clear` either side of it finds its app session handed off.
   */
  async #refusedSight(member: Member): Promise<void> {
    const { session } = member;
    const joined = this.#apps.get(session);
    if (joined !== undefined) this.#placed(session, joined);
    else this.#mark('engines', session);
    this.#tell({ lane: 'B', session, appSessionId: joined ?? '' });
    const leaving = this.gone(session); // its synchronous part runs now: the held record dropped, its readers told
    if (joined === undefined) {
      const live = (await this.#liveRows()).find((status) => status.engineSessionId === session);
      if (live === undefined) {
        await this.#bySpawn(session, member.ownersProof, false);
      } else {
        this.#placed(session, live.appSessionId);
        this.#tell({ lane: 'B', session, appSessionId: live.appSessionId });
      }
    }
    await leaving;
  }

  /**
   * P5 Decision Log 190 (b): a lane B member joined to the app session whose spine record's `launchedBy.opId` is the opId
   * of its record's spawn act (the `ownersProof` entry whose action is `session.spawn`; sminos appends other acts, such
   * as `record.owners`, after it or to a record that had none), the spawn its session was launched for (sminos takes the proof from the file
   * `session.spawn` writes, and a `/clear` keeps it), which the spine names whatever engine session it runs now. A record
   * with no spawn act, or whose spawn no spine record names, stays unjoined. An opId two app sessions share (reused after the
   * op ledger's `KEPT_S`) joins neither and marks each handed off, the mark's closed side: a spawner's bridge on either
   * ends until that session's own record decides. Every record counts, the archived too, so a reuse is never missed.
   */
  async #bySpawn(session: string, ownersProof: readonly unknown[] | undefined = this.#members.get(session)?.ownersProof, join = true): Promise<void> {
    const proof = ownersProof?.find((act) => isObject(act) && act.action === 'session.spawn');
    const opId = isObject(proof) ? proof.opId : undefined;
    if (!isId(opId)) return;
    let response;
    try {
      response = await this.#ctx.dispatch('machine', 'session.list', { includeArchived: true });
    } catch {
      return;
    }
    const sessions = response.ok && isObject(response.value) && Array.isArray(response.value.sessions) ? response.value.sessions : null;
    if (sessions === null) return;
    const spawned = sessions.filter((record): record is Record<string, unknown> & { appId: string } => isObject(record) && isId(record.appId) && isObject(record.launchedBy) && record.launchedBy.opId === opId);
    const spawns = [...new Set(spawned.map((record) => record.appId))];
    if (spawns.length > 1) this.#ctx.log(`endpoint: a lane B record's spawn ${opId.slice(0, 64)} names ${spawns.length} app sessions; it is placed under none, and each is handed off`);
    // A member gone or joined meanwhile is not joined here, nor any for a refused record (`join` false); its sight is
    // passed on all the same, and each app session it passed to, but not joined under, is told, so a subscription held
    // there by the bridge is decided again.
    if (join && spawns.length === 1 && this.#members.get(session)?.lane === 'B' && !this.#apps.has(session)) {
      const current = spawned[0]!.engineSessionId;
      if (isId(current) && current !== session) {
        this.#setApp(session, spawns[0]!, false);
        this.#superseded.add(session); // MAWS #974: not kept, which is its app session's current engine session's
      } else this.#setApp(session, spawns[0]!); // MAWS #974: kept
    }
    for (const app of spawns) {
      this.#placed(session, app);
      if (this.#apps.get(session) !== app) this.#tell({ lane: 'B', session, appSessionId: app });
    }
  }

  /** P5 O12 M11: the handed-off mark as on disk, read on its first use (then pruned once); null while it can't be read. */
  #marks(): MarkSets | null {
    if (this.#durable !== null) return this.#durable;
    if (this.#ctx.marks === undefined) return (this.#durable = { apps: new Set(), engines: new Set() });
    let read: Marks | null;
    try {
      read = this.#ctx.marks.read();
    } catch (error) {
      this.#ctx.log(`endpoint: the handed-off mark could not be read: ${(error as Error).message}`);
      return null;
    }
    if (read === null) return null;
    // its prune is `startMarks`' (C6.3's branch review: a first read made by a decision must start nothing)
    this.#durable = { apps: new Set(read.appSessionIds), engines: new Set(read.engineSessionIds) };
    return this.#durable;
  }

  /** P5 O12 M11: `id` marked handed off; whether the mark is on disk (else it waits, counted, for the next write). */
  #mark(kind: keyof MarkSets, id: string): boolean {
    const durable = this.#marks();
    if (durable?.[kind].has(id)) return true;
    this.#pending[kind].add(id);
    return durable !== null && this.#persist(durable);
  }

  /**
   * P5 O12 M11: the engine session `session` placed under `app`: the app session marked, the engine session's own mark
   * dropped, in one write; whether the app session's mark is on disk (a write that fails changes nothing on disk, the
   * app session's mark waiting, counted, with the rest).
   */
  /** C6.3 (the branch review): the index names `engine` under `app`: an engine session's own mark passes to that app session. */
  #indexPlaces(engine: string, app: string): void {
    const durable = this.#durable;
    if (durable === null || durable.apps.has(app) || !(durable.engines.has(engine) || this.#pending.engines.has(engine))) return;
    this.#placed(engine, app);
  }

  #placed(session: string, app: string): boolean {
    const durable = this.#marks();
    this.#pins.markPassed(session, app, durable !== null && !durable.apps.has(app) && !this.#pending.apps.has(app)); // Decision Log 21
    this.#pending.apps.add(app);
    if (durable === null) return false;
    if (durable.apps.has(app) && !durable.engines.has(session) && !this.#pending.engines.has(session)) {
      this.#pending.apps.delete(app);
      return true;
    }
    return this.#persist(durable, { engines: [session] }) || durable.apps.has(app);
  }

  /** P5 O12 M11: the mark written whole, the pending marks with it, less `drop`; whether the write held (nothing changes when not). */
  #persist(durable: MarkSets, drop: { apps?: readonly string[]; engines?: readonly string[] } = {}): boolean {
    const apps = new Set([...durable.apps, ...this.#pending.apps]);
    const engines = new Set([...durable.engines, ...this.#pending.engines]);
    for (const app of drop.apps ?? []) apps.delete(app);
    for (const session of drop.engines ?? []) engines.delete(session);
    try {
      this.#ctx.marks?.write({ appSessionIds: [...apps], engineSessionIds: [...engines] });
    } catch (error) {
      this.#ctx.log(`endpoint: the handed-off mark could not be written (${(error as Error).message}); the sessions it would mark stay closed until it is`);
      return false;
    }
    durable.apps = apps;
    durable.engines = engines;
    this.#pending.apps.clear();
    this.#pending.engines.clear();
    return true;
  }

  /** `current` (absent: always): whether what is reported still stands once the record's read answers. */
  async #report(member: Member, current: () => boolean = () => true): Promise<void> {
    const session = this.listingId(member.session);
    if (session === null) return;
    // P5 Decision Log 190 (b): a superseded record never replaces the listing of one that is not.
    if (this.#superseded.has(member.session) && this.sessions().some((other) => other !== member.session && !this.#superseded.has(other) && this.listingId(other) === session)) return;
    // U9: a lane B session's listing follows its record: withdrawn while archived, under the record's title
    const says = member.lane === 'B' ? await this.#recordOf(session) : null;
    if (!current()) return;
    if (says?.archived === true || this.#records.get(session)?.archived) {
      if (member.lane === 'B') this.#standing.record(session);
      return this.#ctx.listings.gone(session);
    }
    if (member.lane === 'B' && this.#members.get(member.session) === member &&
        this.#records.get(session)?.engine === member.session && this.#keptJoins()?.get(member.session) === session) {
      this.#standing.record(session, member.session, member.project);
    }
    if (listingWithdrawn(member)) return this.#ctx.listings.gone(session);
    await this.#ctx.listings.report({
      session,
      project: member.project,
      lane: member.lane,
      state: member.state,
      title: says?.title ?? member.title ?? '',
      owners: member.owners,
      ...(member.access === undefined ? {} : { access: member.access }),
    });
  }

  /** U9: what the spine's record says of `app`'s listing, read once (inside a hold) and then kept current by `recordChanged`. */
  async #recordOf(app: string): Promise<RecordSays | null> {
    const known = this.#records.get(app);
    if (known !== undefined) return known;
    const release = this.#ctx.hold?.('a listing reading its record') ?? (() => {});
    try {
      const rev = this.#recordRevision.get(app);
      const response = await this.#ctx.dispatch('machine', 'session.get', { appSessionId: app });
      if (this.#recordRevision.get(app) !== rev) return this.#records.get(app) ?? null;
      if (!response.ok || !isObject(response.value)) return null; // no record (or no answer): the member's report stands
      // a change heard while the read was out is the newer
      const says = this.#records.get(app) ?? recordSaysOf(response.value);
      this.#records.set(app, says);
      return says;
    } catch (error) {
      this.#ctx.log(`endpoint: a lane B record could not be read for its listing (${(error as Error).message}); its report stands`);
      return null;
    } finally {
      release();
    }
  }

  /** Tells the record's listeners when what authorization reads of it moved (or it came or went). */
  #changed(now: Member, before: Member | undefined): void {
    const same = before !== undefined && before !== now && JSON.stringify([before.owners, before.access, before.shares, before.launch, before.lane]) === JSON.stringify([now.owners, now.access, now.shares, now.launch, now.lane]);
    if (same) return;
    const app = this.#apps.get(now.session);
    this.#tell(now.lane === 'A' ? { lane: 'A', session: now.session } : { lane: 'B', session: now.session, appSessionId: app ?? '' });
  }

  #see(what: SeenWhat): void {
    for (const listener of this.#seen) {
      try {
        listener(what);
      } catch (error) {
        this.#ctx.log(`endpoint: a member listener failed: ${(error as Error).message}`);
      }
    }
  }

  /** Tells the record's listeners that what authorization reads of `target` may have moved. */
  #tell(target: SessionTarget): void {
    for (const listener of this.#listeners) {
      try {
        listener(target);
      } catch (error) {
        this.#ctx.log(`endpoint: a record listener failed: ${(error as Error).message}`);
      }
    }
  }
}
