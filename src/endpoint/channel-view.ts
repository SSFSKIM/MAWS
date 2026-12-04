// The project channel's to-human entries as a remote member may read them (P5 O8 M7b,
// docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces §O): the `channel.history` row's cut (calls.ts)
// and the `channel` feed's. To-human text is its session's content, so an entry goes to a member only for a session they
// hold `view` on, ranked lane by lane, since an entry names its session in its own lane's id:
//   - a lane A entry by its engine session, through sminos's member record (the `session` rule's target): a lane A
//     session sminos holds no record of, or one whose record is lane B's, is nobody's to rank;
//   - a lane B entry by its app session's placement in the spine's record (`placeRecorded`, targets.ts), and by every
//     placement a reader saw of it, none of which may widen the member's rights (the `each-session` rule's).
// An entry of neither shape is nobody's. The rank is read from the records as they stand when the entry goes.
//
// The journal answers a project's history whole, newest first, a page of HISTORY_LIMIT_MAX at a time and at most
// CHANNEL_PAGE_BYTES of them (src/services/channel/). A member's page is cut from as many journal pages as fill it
// (`readViewable`): each journal page is ranked as it comes and only what the member views is kept, the one entry past
// the page too, so `more` says exactly whether a viewable older entry remains, and a member who views few of a busy
// project's sessions still pages on from the last entry they were given. What a read holds is bounded by what it keeps
// (a page and one entry), not by what it scans, so it reads on to the journal's end, which holds at most 2,000 entries a
// project: a read past SCAN_ENTRIES is of a journal it can't page exactly, and is no read (thrown: `unavailable`), never a
// page that says `more: false` with a viewable entry left. A page is bounded by its bytes too (CHANNEL_PAGE_BYTES of JSON),
// within the channel's message limit and a feed's backlog; an entry is at most ~640 KiB (the journal's cuts), so a page
// always holds its first.
//
// A sheet entry (a sheet question or its outcome, `sheetOfSrc`; the question sheet's C7, the rule in
// docs/doperpowers/ledgers/2026-12-04-question-sheet-c7.md, "A pair's visibility") is ranked by its pair, never by the lane
// of the row the journal kept (it keeps the first lane's row of each half): by the pair's session S, the src's, and the
// spine's binding of S (`sheet.session`: the record's keeper K, S where it never moved; the app session X the index joins
// K to), looked up after the reader's mark. Its identities are S and K on lane A (and a lane A row's own writer), X on lane B
// (and a lane B row's own app session). A lane's rule applies on an identity where a record ranks it (`ranks.placed`, a
// lane B record withheld for its hand-off mark included); the entry is viewable iff some identity applies and the member
// passes every applying one, each by that lane's rule as below. So both rows of a pair get one answer whenever their
// identities agree (a record that never moved, a binding that did not move between them), and no row is ever shown past
// its own lane's rule where that rule has a record to rank on. A binding not yet looked up, or a lane B identity not yet
// placed, can't be said (null): history reads both first (`prepare`), the feed holds the entry and reads (`waitsOn`).
//
// A lane B session is ranked at every placement a reader saw of it from its mark on (`PlacementBook`): the spine's record
// read after the mark, and every record heard since the mark, before that read too, a removed record placing nobody.
// Placements only narrow within a read: none heard can widen what the member views. A page is published only while
// everything its read kept still stands, the entry past it too, and no session it passed by is viewable now (`publish`):
// else it is read again, since what it passed by may belong on the page.
//
// The reach (2026-11-08, M7b's live check): a member reads any project's channel on this machine, the feed admitted and
// `channel.history` answered for every project id, and the `view` rank above is the only gate. A project's channel is no
// wider than its sessions: an entry goes only for a session whose transcript the member may read already, and no rank
// reads the project (grades.ts' `sessionRank`). An id the machine holds nothing of is answered as a project whose
// sessions the member views none of: the same empty page, the same empty snapshot and `more`, then only what they view.
// The time an answer takes is not the same. A project the machine holds entries of is read whole before its empty page
// goes, every journal page scanned and each lane B session placed, where an unknown id costs one empty journal read; and
// a placement read that fails answers `unavailable` where an unknown id answers an empty page. So a reader can tell
// whether the machine holds entries of an id, and roughly how many. That is org-internal metadata, not content; it takes
// an org member with a channel to the machine; and M7b as landed scanned hidden entries the same way for every org
// project. Closing it needs a per-viewer index or constant-work paging: design work, tracked as tech debt. Rejected:
//   - the project in the org head's `projects`, as M7b landed: no production code writes that list (genesis writes it
//     empty and nothing adds to it), so every member's read was refused for every project;
//   - that, or a project this machine knows (its index joins a checkout to it, or its journal holds entries of it): its
//     refusal withholds no entry, since a project the machine knows nothing of has none to send. What it adds is an
//     explicit signal: refused or not tells the member whether the machine knows the id, entries of sessions they may not
//     view counting toward it. Decided as the feed opens, while main takes a refusal as final on its channel, it would also
//     keep out a project the machine first comes to know after the tab opened (a session's first question there); and
//     the index and the journal answer only asynchronously, where the feed asks its reach at every step;
//   - the hub's registry, which admits a member to a project's socket: a hub read on the machine's path, and where the
//     org's project list comes from is still open (MAWS board #521).
import { HISTORY_LIMIT_MAX, sheetOfSrc, type HostEntry } from '@shared/ipc/schema/channel';
import { isSheetSession } from '@shared/sheet/model';
import type { LaneASession, SessionRanks } from './authorize';
import type { EndpointServices } from './services';
import { askSheetSession, placeRecorded, type Placement } from './targets';

/** The most a page of entries is, in bytes of JSON: within RL2's message limit and plane B's backlog. */
export const CHANNEL_PAGE_BYTES = 1024 * 1024;

/** A page as a member reads it: newest first, and whether a viewable older entry remains. */
export type ChannelPage = { entries: HostEntry[]; more: boolean };

/** The most entries the journal holds of a project (CHANNEL_BOUNDS.perProject): it lets go of the oldest past it. */
export const JOURNAL_ENTRIES = 2_000;
/**
 * The most entries one read of a member's page scans: twice what the journal holds of a project, for what is recorded
 * while the read goes. Past it the read is no read.
 */
export const SCAN_ENTRIES = 2 * JOURNAL_ENTRIES;
/** The most distinct placements heard of one session a book holds; past it the session is placed nowhere (nobody views it). */
export const HEARD_MAX = 32;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 512;

type Read = { start: number; placement: Placement; landed: boolean; promise: Promise<void> };
// `overflow`: past HEARD_MAX distinct placements: the session is placed nowhere for every reader since, which a sheet
// pair counts as lane B applying and failing, never as lane B absent
type Heard = { at: number; placement: Placement; overflow?: true };
/**
 * The question sheet's C7: the spine's binding of a sheet pair's session S (`sheet.session`): the keeper of the record S
 * has a role on (S where it never moved), and the app session the index joins that keeper to, or null.
 */
export type SheetBinding = { keeper: string; app: string | null };
// What may move a binding: a record naming an engine session under an app session (`session.changed`), or a sheet record
// announced with its keeper, null when it went (`sheet.changed`)
type Rebinding = { kind: 'record'; app: string; engine: string } | { kind: 'kept'; session: string; keeper: string | null };
// A lookup of a binding: out (`landed` false, what was heard meanwhile kept to check its answer against), or landed with it
type Bound = { start: number; landed: boolean; binding: SheetBinding | null; heard: Rebinding[]; promise: Promise<void> };

/**
 * Whether `event` may have moved sheet session `session`'s `binding`: a record naming the session or its keeper under
 * another app session; a record announced gone (any binding: a gone record's former keepers are not told); one announced
 * kept by its own session, of a binding of that session naming another keeper; one announced kept by another session (a
 * moved record), of any binding naming another keeper, since which sessions were its keepers before is not told.
 */
function moves(event: Rebinding, session: string, binding: SheetBinding): boolean {
  if (event.kind === 'record') return (event.engine === session || event.engine === binding.keeper) && event.app !== binding.app;
  if (event.keeper === null) return true;
  if (event.keeper === event.session) return session === event.session && binding.keeper !== event.session;
  return binding.keeper !== event.keeper;
}

const samePlacement = (a: Placement, b: Placement): boolean =>
  a === null || b === null ? a === b : a.target.session === b.target.session && a.target.appSessionId === b.target.appSessionId && a.launchedBy?.member === b.launchedBy?.member;

/**
 * Every placement a reader saw of each lane B session. A reader takes a mark (`mark`) before it ranks; a session is
 * ranked for it by the reads of its record begun after the mark (`ensure`) and by every record heard after the mark
 * (`heard`: a `session.changed`, or a `session.removed` placing nobody), before or after the read began, every one of
 * which the member must view (`seen`). A placement heard again is kept once, at its latest hearing; past HEARD_MAX
 * distinct ones the session is placed nowhere. A read is begun only when none begun after the mark is held or out; while
 * one is out, every later reader waits on one more, begun once it lands, so a burst of entries costs a read a round
 * trip. What no reader still needs is let go of (`prune`).
 *
 * The question sheet's C7: it keeps a sheet pair session's binding too (`ensureSheet`, `sheet`), looked up as a record is
 * read; one that a record heard may have moved (`rebound`: a record naming its session or keeper under another app
 * session; `rekept`: its record announced kept by another session, or gone) is let go of, and one out when such a record
 * is heard installs nothing. While a binding is out, the session it will name is not known, so a reader keeps every
 * hearing from its mark on (`looking`, `prune`).
 */
export class PlacementBook {
  #clock = 0;
  readonly #reads = new Map<string, Read[]>();
  readonly #heard = new Map<string, Heard[]>();
  readonly #next = new Map<string, Promise<void>>();
  readonly #bound = new Map<string, Bound[]>();
  readonly #nextBound = new Map<string, Promise<void>>();

  /** A reader's mark: what it ranks by is read, or heard, after it. */
  mark(): number {
    return ++this.#clock;
  }

  /** A read of the session's record begun after `after`, held or out, or one begun for it; throws as `placeRecorded` does. */
  ensure(appSessionId: string, after: number, dispatch: EndpointServices['dispatch']): Promise<void> {
    const reads = this.#reads.get(appSessionId);
    const fresh = reads?.find((read) => read.start > after);
    if (fresh !== undefined) return fresh.promise;
    const next = this.#next.get(appSessionId);
    if (next !== undefined) return next;
    const out = reads?.find((read) => !read.landed);
    if (out === undefined) return this.#begin(appSessionId, dispatch);
    const queued = out.promise
      .catch(() => {})
      .then(() => {
        this.#next.delete(appSessionId);
        return this.#begin(appSessionId, dispatch);
      });
    this.#next.set(appSessionId, queued);
    return queued;
  }

  /** A record of the session heard (null: removed, or placing no engine session): one more placement its readers since are held to. */
  heard(appSessionId: string, placement: Placement): void {
    const at = ++this.#clock;
    const heard = (this.#heard.get(appSessionId) ?? []).filter((h) => h.overflow === true || !samePlacement(h.placement, placement));
    heard.push({ at, placement });
    this.#heard.set(appSessionId, heard.filter((h) => h.overflow !== true).length > HEARD_MAX ? [{ at, placement: null, overflow: true }] : heard);
  }

  /** Whether the session's placements heard since `after` ran past HEARD_MAX (it is placed nowhere for that reader). */
  overflowed(appSessionId: string, after: number): boolean {
    return (this.#heard.get(appSessionId) ?? []).some((h) => h.overflow === true && h.at > after);
  }

  /** Every placement seen of the session from `after` on: its reads begun since and what was heard since; undefined while none of the reads landed. */
  seen(appSessionId: string, after: number): readonly Placement[] | undefined {
    const landed = (this.#reads.get(appSessionId) ?? []).filter((read) => read.landed && read.start > after);
    if (landed.length === 0) return undefined;
    return [...landed.map((read) => read.placement), ...(this.#heard.get(appSessionId) ?? []).filter((h) => h.at > after).map((h) => h.placement)];
  }

  /**
   * A lookup of sheet session `session`'s binding begun after `after`, held or out, or one begun for it; throws as
   * `askSheetSession` does. Coalesced as `ensure` is: while one is out, every later reader waits on one more, begun once it
   * lands. One that lands after a record heard meanwhile may have moved its answer (`moves`) installs nothing, and is
   * looked up again when next asked.
   */
  ensureSheet(session: string, after: number, dispatch: EndpointServices['dispatch']): Promise<void> {
    const reads = this.#bound.get(session);
    const fresh = reads?.find((read) => read.start > after);
    if (fresh !== undefined) return fresh.promise;
    const next = this.#nextBound.get(session);
    if (next !== undefined) return next;
    const out = reads?.find((read) => !read.landed);
    if (out === undefined) return this.#lookUp(session, dispatch);
    const queued = out.promise
      .catch(() => {})
      .then(() => {
        this.#nextBound.delete(session);
        return this.#lookUp(session, dispatch);
      });
    this.#nextBound.set(session, queued);
    return queued;
  }

  /** The binding of sheet session `session` its newest lookup landed since `after` gave; undefined while none did. */
  sheet(session: string, after: number): SheetBinding | undefined {
    const landed = (this.#bound.get(session) ?? []).filter((read) => read.binding !== null && read.start > after);
    return landed[landed.length - 1]?.binding ?? undefined;
  }

  /** Whether a lookup of any binding is out or waits to begin: what is heard of any session may come to rank a reader. */
  looking(): boolean {
    return this.#nextBound.size > 0 || [...this.#bound.values()].some((reads) => reads.some((read) => !read.landed));
  }

  /** A record heard naming engine session `engineSessionId` under app session `appSessionId` (`session.changed`); true when it let a binding go. */
  rebound(appSessionId: string, engineSessionId: string): boolean {
    return this.#rebind({ kind: 'record', app: appSessionId, engine: engineSessionId });
  }

  /** A sheet record announced (`sheet.changed`) under its storage session, kept by `keeper` (null: gone); true when it let a binding go. */
  rekept(session: string, keeper: string | null): boolean {
    return this.#rebind({ kind: 'kept', session, keeper });
  }

  /**
   * Lets go of every landed read and every hearing but those a reader still ranks by: per session, those after its oldest
   * mark; and of every landed binding but those after the oldest mark of a reader that ranks a pair of that sheet session.
   * While a reader's pair binding is not landed since its mark, the session it will name is not known: every hearing after
   * that mark is kept.
   */
  prune(needs: Iterable<readonly [string, number]>, sheets: Iterable<readonly [string, number]> = []): void {
    const bound = new Map<string, number>();
    let unbound = Infinity;
    for (const [session, after] of sheets) {
      bound.set(session, Math.min(bound.get(session) ?? Infinity, after));
      if (this.sheet(session, after) === undefined) unbound = Math.min(unbound, after);
    }
    for (const [session, reads] of this.#bound) {
      const after = bound.get(session);
      const kept = reads.filter((read) => !read.landed || (after !== undefined && read.start > after));
      if (kept.length === 0) this.#bound.delete(session);
      else this.#bound.set(session, kept);
    }
    const oldest = new Map<string, number>();
    for (const [id, after] of needs) oldest.set(id, Math.min(oldest.get(id) ?? Infinity, after));
    for (const [id, reads] of this.#reads) {
      const after = oldest.get(id);
      const kept = reads.filter((read) => !read.landed || (after !== undefined && read.start > after));
      if (kept.length === 0) this.#reads.delete(id);
      else this.#reads.set(id, kept);
    }
    for (const [id, heard] of this.#heard) {
      const after = Math.min(oldest.get(id) ?? Infinity, unbound);
      const kept = heard.filter((h) => h.at > after);
      if (kept.length === 0) this.#heard.delete(id);
      else this.#heard.set(id, kept);
    }
  }

  /** Whether it holds a read of the session, landed or out. */
  has(appSessionId: string): boolean {
    return this.#reads.has(appSessionId);
  }

  /** The sessions it holds reads or hearings of. */
  get size(): number {
    return new Set([...this.#reads.keys(), ...this.#heard.keys()]).size;
  }

  #lookUp(session: string, dispatch: EndpointServices['dispatch']): Promise<void> {
    const read: Bound = { start: ++this.#clock, landed: false, binding: null, heard: [], promise: Promise.resolve() };
    this.#bound.set(session, [...(this.#bound.get(session) ?? []), read]);
    const drop = () => {
      const left = (this.#bound.get(session) ?? []).filter((r) => r !== read);
      if (left.length === 0) this.#bound.delete(session);
      else this.#bound.set(session, left);
    };
    read.promise = askSheetSession(session, dispatch).then(
      ({ indexed, keeper }) => {
        const binding: SheetBinding = { keeper, app: indexed?.appSessionId ?? null };
        read.landed = true;
        if (read.heard.some((event) => moves(event, session, binding))) drop();
        else read.binding = binding;
        read.heard = [];
      },
      (error: unknown) => {
        drop();
        throw error;
      },
    );
    return read.promise;
  }

  // A rebinding heard: every landed binding it may have moved is let go of; every lookup out keeps it, to check its answer
  #rebind(event: Rebinding): boolean {
    let dropped = false;
    for (const [session, reads] of this.#bound) {
      for (const read of reads) if (!read.landed) read.heard.push(event);
      const kept = reads.filter((read) => !read.landed || read.binding === null || !moves(event, session, read.binding));
      if (kept.length === reads.length) continue;
      dropped = true;
      if (kept.length === 0) this.#bound.delete(session);
      else this.#bound.set(session, kept);
    }
    return dropped;
  }

  #begin(appSessionId: string, dispatch: EndpointServices['dispatch']): Promise<void> {
    const read: Read = { start: ++this.#clock, placement: null, landed: false, promise: Promise.resolve() };
    this.#reads.set(appSessionId, [...(this.#reads.get(appSessionId) ?? []), read]);
    read.promise = placeRecorded(appSessionId, dispatch).then(
      (placement) => {
        read.placement = placement;
        read.landed = true;
      },
      (error: unknown) => {
        const left = (this.#reads.get(appSessionId) ?? []).filter((r) => r !== read);
        if (left.length === 0) this.#reads.delete(appSessionId);
        else this.#reads.set(appSessionId, left);
        throw error;
      },
    );
    return read.promise;
  }
}

/**
 * What names an entry's session: its lane, and that lane's id (an entry's, or a cursor's: channel-cursors.ts); and, for a
 * sheet entry, its pair's session (`sheet`, the src's S: an entry carries it in its `src`).
 */
export type EntrySession = { lane: string; appSessionId: string | null; engineSessionId: string | null; sheet?: string };

/** A sheet entry's pair session S (its src's, or the `sheet` a cursor or a passed-by session carries); null for any other. */
export function sheetSessionOf(entry: EntrySession): string | null {
  if ('src' in entry && typeof entry.src === 'string') return sheetOfSrc(entry.src)?.engineSessionId ?? null;
  return entry.sheet ?? null;
}

/** The lane B app sessions an entry is ranked on: a lane B row's own, and its pair's bound one where it has a binding. */
function laneBOn(entry: EntrySession, binding: SheetBinding | undefined): string[] {
  const own = entry.lane === 'B' && isId(entry.appSessionId) ? [entry.appSessionId] : [];
  return [...new Set([...own, ...(binding !== undefined && binding.app !== null && isId(binding.app) ? [binding.app] : [])])];
}

/** What ranking `entry` since `after` rests on in `book`: its pair's sheet session (null for none) and its lane B sessions. */
export function rankedOn(entry: EntrySession, book: PlacementBook, after: number): { sheet: string | null; apps: string[] } {
  const sheet = sheetSessionOf(entry);
  const pair = sheet !== null && isSheetSession(sheet) ? sheet : null;
  return { sheet: pair, apps: laneBOn(entry, pair === null ? undefined : book.sheet(pair, after)) };
}

/**
 * Everything ranking `entries` since `after` needs read: the binding of each sheet entry's pair session, then the placement
 * of every lane B session they are ranked on, a pair's bound app session included (lane A rows too). Throws as a lookup
 * or a placement read does.
 */
export async function prepare(book: PlacementBook, entries: readonly EntrySession[], after: number, dispatch: EndpointServices['dispatch']): Promise<void> {
  const sheets = new Set(entries.flatMap((entry) => (rankedOn(entry, book, after).sheet ?? [])));
  await Promise.all([...sheets].map((session) => book.ensureSheet(session, after, dispatch)));
  const apps = new Set(entries.flatMap((entry) => rankedOn(entry, book, after).apps));
  await Promise.all([...apps].map((app) => book.ensure(app, after, dispatch)));
}

/**
 * The reads `entry`'s rank since `after` waits on: its pair's binding while it isn't looked up, and each lane B session it
 * is ranked on that isn't placed since (its own at once, beside the binding; the one the binding names once it lands).
 */
export function waitsOn(book: PlacementBook, entry: EntrySession, after: number, dispatch: EndpointServices['dispatch']): Promise<void>[] {
  const { sheet, apps } = rankedOn(entry, book, after);
  const binding = sheet !== null && book.sheet(sheet, after) === undefined ? [book.ensureSheet(sheet, after, dispatch)] : [];
  return [...binding, ...apps.filter((app) => book.seen(app, after) === undefined).map((app) => book.ensure(app, after, dispatch))];
}

/**
 * Whether `ranks`' member views `entry`'s session now: a sheet entry by its pair (`pairViewable`), a lane A one by sminos's
 * record, a lane B one at every placement `book` saw of it since `after`. Null where that can't be said yet: a lane B
 * session not placed since `after`, a pair's binding not looked up.
 */
export function viewableNow(entry: EntrySession, ranks: SessionRanks, book: PlacementBook, after: number): boolean | null {
  const sheet = sheetSessionOf(entry);
  if (sheet !== null) return pairViewable(entry, sheet, ranks, book, after);
  if (entry.lane === 'A') return isId(entry.engineSessionId) && ranks.holds({ target: { lane: 'A', session: entry.engineSessionId } }, 'view');
  if (entry.lane !== 'B' || !isId(entry.appSessionId)) return false;
  const placements = book.seen(entry.appSessionId, after);
  if (placements === undefined) return null;
  return placements.length > 0 && placements.every((placement) => ranks.holds(placement, 'view'));
}

/** `viewableNow`, what can't be said yet not viewable. */
export function viewable(entry: EntrySession, ranks: SessionRanks, book: PlacementBook, after: number): boolean {
  return viewableNow(entry, ranks, book, after) === true;
}

/**
 * A sheet entry of pair session `sheet`, by the pair (the question sheet's C7, the header): false for a session that is no
 * sheet session's and where no lane applies; null while its binding or a lane B identity's placement since `after` is unread.
 */
function pairViewable(entry: EntrySession, sheet: string, ranks: SessionRanks, book: PlacementBook, after: number): boolean | null {
  if (!isSheetSession(sheet)) return false;
  const binding = book.sheet(sheet, after);
  if (binding === undefined) return null;
  // every lane B session it is ranked on placed since `after` before any verdict
  const laneB: Array<[app: string, placements: readonly Placement[]]> = [];
  for (const app of laneBOn(entry, binding)) {
    const placements = book.seen(app, after);
    if (placements === undefined) return null;
    laneB.push([app, placements]);
  }
  const placed = (placement: Placement | LaneASession) => ranks.placed?.(placement) === true;
  const laneA = new Set([sheet, binding.keeper, ...(entry.lane === 'A' && isId(entry.engineSessionId) ? [entry.engineSessionId] : [])]);
  let applies = false;
  for (const session of laneA) {
    const placement: LaneASession = { target: { lane: 'A', session } };
    if (!placed(placement)) continue;
    applies = true;
    if (!ranks.holds(placement, 'view')) return false;
  }
  for (const [app, placements] of laneB) {
    if (book.overflowed(app, after)) return false; // past HEARD_MAX: lane B applies, and fails
    if (!placements.some(placed)) continue;
    applies = true;
    if (!placements.every((placement) => ranks.holds(placement, 'view'))) return false;
  }
  return applies;
}

/** A journal page, read for what the cut relies on: an entry is kept as the spine's schema gave it, an id and a lane present. */
function journalPage(value: unknown): { entries: HostEntry[]; more: boolean } | null {
  if (!isObject(value) || !Array.isArray(value.entries) || typeof value.more !== 'boolean') return null;
  const entries = value.entries.filter((entry): entry is HostEntry => isObject(entry) && isId(entry.id) && (entry.lane === 'A' || entry.lane === 'B'));
  return { entries, more: value.more };
}

/**
 * What a member's read kept, newest first (the page's entries and the one past them), and the sessions of what it passed
 * by, each once: what `publish` checks again; `undecided`, the entries it passed by because their rank could not be said
 * (a binding let go of under the read), which a reader that must not lose an entry reads again. `full`: it stopped at the
 * page's bound, not the journal's end.
 */
export type ViewableRead = { kept: HostEntry[]; skipped: EntrySession[]; undecided: HostEntry[]; full: boolean };

/**
 * A project's journal from before `before` (a journal id; none: the newest), ranked page by page as it is read: `place`
 * reads what ranking a journal page's entries needs (`prepare`), then `views` keeps what the member views of it. It
 * stops once one entry past `limit` (or past `pageBytes` of them, CHANNEL_PAGE_BYTES unless given) is kept, or at the
 * journal's end. Given `among`, an entry outside it is passed over: neither placed, ranked nor counted as passed by.
 * Throws when the spine can't answer, answers no page, or the journal runs past SCAN_ENTRIES.
 */
export async function readViewable(
  dispatch: EndpointServices['dispatch'],
  ask: { project: string; before?: string; limit: number; pageBytes?: number; among?: (entry: HostEntry) => boolean },
  views: (entry: HostEntry) => boolean | null,
  place: (entries: readonly HostEntry[]) => Promise<void>,
): Promise<ViewableRead> {
  const kept: HostEntry[] = [];
  const undecided: HostEntry[] = [];
  const skipped = new Map<string, EntrySession>();
  const pageBytes = ask.pageBytes ?? CHANNEL_PAGE_BYTES;
  let keptBytes = 0;
  for await (const all of journalPages(dispatch, ask.project, ask.before)) {
    const entries = ask.among === undefined ? all : all.filter(ask.among);
    await place(entries);
    for (const entry of entries) {
      const verdict = views(entry);
      if (verdict !== true) {
        if (verdict === null) undecided.push(entry);
        const sheet = sheetSessionOf(entry);
        const session: EntrySession = { lane: entry.lane, appSessionId: entry.lane === 'B' ? entry.appSessionId : null, engineSessionId: entry.lane === 'A' ? entry.engineSessionId : null, ...(sheet === null ? {} : { sheet }) };
        skipped.set(`${session.lane}\n${session.appSessionId ?? session.engineSessionId ?? ''}${sheet === null ? '' : `\n${sheet}`}`, session);
        continue;
      }
      kept.push(entry);
      keptBytes += Buffer.byteLength(JSON.stringify(entry));
      if (kept.length > ask.limit || (kept.length > 1 && keptBytes > pageBytes)) return { kept, skipped: [...skipped.values()], undecided, full: true };
    }
  }
  return { kept, skipped: [...skipped.values()], undecided, full: false };
}

/** Every id the journal holds of a project, read to its end. Throws as `readViewable` does. */
export async function journalIds(dispatch: EndpointServices['dispatch'], project: string): Promise<Set<string>> {
  const ids = new Set<string>();
  for await (const entries of journalPages(dispatch, project)) for (const entry of entries) ids.add(entry.id);
  return ids;
}

/** A project's journal from before `before`, newest first, page by page to its end; throws past SCAN_ENTRIES. */
async function* journalPages(dispatch: EndpointServices['dispatch'], project: string, from?: string): AsyncGenerator<HostEntry[]> {
  let scanned = 0;
  let before = from;
  for (;;) {
    const answer = await dispatch('machine', 'channel.history', { project, ...(before === undefined ? {} : { before }), limit: HISTORY_LIMIT_MAX });
    if (!answer.ok) throw new Error(`the spine answered ${answer.error.code} for the history of ${project.slice(0, 64)}`);
    const page = journalPage(answer.value);
    if (page === null) throw new Error(`the spine's history of ${project.slice(0, 64)} is not a page`);
    yield page.entries;
    if (!page.more || page.entries.length === 0) return;
    scanned += page.entries.length;
    if (scanned >= SCAN_ENTRIES) throw new Error(`the history of ${project.slice(0, 64)} runs past the scan's bound (${SCAN_ENTRIES} entries)`);
    before = page.entries[page.entries.length - 1].id;
  }
}

/** At most `limit` of `entries` and CHANNEL_PAGE_BYTES of their JSON, each as `seal` names it, `more` when one is left past them. */
function page(entries: readonly HostEntry[], limit: number, seal: (entry: HostEntry) => HostEntry): ChannelPage {
  const out: HostEntry[] = [];
  let bytes = 0;
  for (const entry of entries) {
    if (out.length === limit) break;
    const sealed = seal(entry);
    bytes += Buffer.byteLength(JSON.stringify(sealed));
    if (out.length > 0 && bytes > CHANNEL_PAGE_BYTES) break;
    out.push(sealed);
  }
  return { entries: out, more: out.length < entries.length };
}

/**
 * The page a read kept, as it goes: null (read it again) when anything it kept, the entry past the page too, is no
 * longer viewable, or a session it passed by is viewable now, or either can't be said now (`views` null); else at most
 * `limit` entries and CHANNEL_PAGE_BYTES of their JSON, each as `seal` names it, `more` when a kept entry is left past them.
 */
export function publish(read: { kept: readonly HostEntry[]; skipped: readonly EntrySession[] }, limit: number, views: (entry: EntrySession) => boolean | null, seal: (entry: HostEntry) => HostEntry): ChannelPage | null {
  if (!read.kept.every((entry) => views(entry) === true) || read.skipped.some((session) => views(session) !== false)) return null;
  return page(read.kept, limit, seal);
}
