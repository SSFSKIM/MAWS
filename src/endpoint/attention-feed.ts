// The machine's `attention` feed (P5 O7 M6, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §R, M6's "The
// feed"): a device's Needs-you rows, badge and notifications for every session on this machine the member views, with
// no tab open and no subscription per session. Admitted at `list` for any member (authorize.ts), it names no session;
// what it carries is cut per session to the ones the member holds `view` on, as their rights stand when it goes.
//
// Every opening is `subbed {mode: 'snapshot', epoch: 'attention:<this endpoint's boot>', seq: 0}` with its `snap`, the
// machine's `attention.list` cut so; then each change of what the member should hold of a session goes as `ev {body:
// {appSessionId, items}}` at the next `seq`, the session's whole list (replace). The cut follows the member's rights: at
// every record change and every new head (`accessChanged`) the feed works out again which sessions the member views, and
// a session that left the set goes as `{appSessionId, items: []}`, one that joined as its items now, so a permission
// already waiting on a session shared a moment ago shows at once. A member who views nothing holds an open, empty feed,
// which fills at the first share: it lives with its channel, never ending for being empty.
//
// How. The feed keeps the machine's items as `attention.list` answered them and each `attention.changed` replaced them
// since (the changes heard while that read is out are laid over its answer), each session's placement by its record
// (`session.get`, then each `session.changed`; targets.ts' `recordedPlacement`, never the engine host, which a read would
// wake; whose each item is from there is whose-session.ts', RW10 X8: a device that asks, `sub {terminal: true}`, is given
// a terminal session's items too, each under the id the machine lists its session by; a read during which records were heard keeps all of them, each of which must allow the member: fix wave 2), what the device was given of each session, and the one output queued and not yet taken (`pending`).
//
// Output crosses no change of rights (fix wave 1). The device's credit can hold what is queued for as long as it likes, so
// a decision made when a message was queued is not one about when it leaves. The feed queues one output at a time (the
// snapshot, or one session's change) and works out the next only once that one was taken; and at every change of
// rights it checks the queued output again against the rights now, before anything more of it can leave: while it can't
// (the member's ranks or a session's placement being read) the subscription is held; one that no longer stands is taken
// back (an `ev` unqueued, a snapshot replaced whole) and what the device should hold is worked out afresh. A snapshot of
// which some pages already left can't be taken back: the feed ends `behind`, and the device opens it again. Since only
// one output waits, a device that reads slowly gets each session's latest state, not every change on the way.
//
// It ends with its channel, `removed` with the device (the channel's), `behind` once what it queued passes plane B's
// backlog bound (as the `checkout` feed) or a part-sent snapshot no longer stands, and `unavailable` when the machine
// can't answer `attention.list` or a session's placement (`session.get`): the device opens it again on its backoff.
//
// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P7, N20): a sheet item
// ("Question waiting", `sheet:<engine session>:<question>`) is admitted by the sheet's one resolver on its own engine
// session, at `view`, through the feed's standing check (sheet-standing.ts, prepared with the feed's ranks at every read
// of them), for every device; any other item on its app session's placements, as before, which are read only for a
// session whose list holds such an item. So an app session's list is cut item by item, and what the device was given is
// compared as it went on the wire (a fresh copy of the same items is no change). An output that holds a sheet item is handed
// over as sheet-handover.ts says (its messages carry the check, asked at the take); one that holds none goes as before.
// Where both sides listed `rl2.sheet` (`sheetListed`) a terminal session's item goes to a viewer, the feed reads
// `attention.snapshot` and its bodies are `{items, silent}` and `{appSessionId, items, silent}`, `silent` being, of the
// items given, those the machine holds silent (A14); on any other channel a sheet item goes only while the check admits
// it as a MAWS-run session's, and the bodies are as before. A sheet item the check cannot judge (the bindings cannot be
// read) ends the feed `unavailable` if the device holds it, and is otherwise withheld and worked out again later (N23).
// So that nothing a device sees depends on what it may not view: a session's change is about that session alone (it is
// worked out, and a queued output checked again only where it names it), while a change of access, a new head, a hint
// that a binding moved and the snapshot's read work out every session. A change confined to sheets the device was not
// given (its list alike with their items left out) is about none of what it holds: its session is worked out, but one
// with an item the device holds that the check cannot judge now ends nothing and republishes nothing, and is worked out
// again on the backoff, as is a session with an item withheld (what was judged of it goes meanwhile). The snapshot's sessions, and which of several due changes goes first, are in
// attention's order (sheet-handover.ts' `firstAsked`: the earliest item the device is sent, ties by the session's id),
// never the order the machine first heard of each, which a hidden item can set.
//
// A blocking task's mark (MAWS #994, board-mark.ts) goes only to one of the machine's owners, as the ranks in hand say
// (none in hand: nobody's). For anyone else every list is read without its marks before anything is judged of it: what
// is cut, which sessions need a placement, and whether a change is about anything the device holds. A change that moved
// only marks is, to them, about nothing at all: no frame, nothing ended, and nothing of the session worked out sooner
// (a sheet item held back goes on its retry). A queued output holding a mark is taken back once the member no longer
// owns the machine, and a placement read only a mark needed, failing after that, ends nothing.
//
// RW10 X8 (docs/protocol/whose-session.md): for a device that asks, every item that is not of a sheet is judged on the session it came from
// (whose-session.ts' `whoseItem`), not on the one its group's record names now. A device that asks with `terminal: true`
// is told what waits in terminal sessions too: its bodies are `{items, silent, terminal: true, launches, groups}`
// and `{appSessionId, items, silent, launches}`. Each item then names its session by the id it is listed under, a sheet's and
// a mark included. A change's own `appSessionId` stays the machine's group, which its items replace (`groups`: a snapshot's):
// one group can hold items of two sessions while one moves on to the other.
import { randomBytes } from 'node:crypto';
import { isMachineFeedSub } from 'org-protocol';
import { BACKLOG_BYTES } from '@shared/host/stream-catchup';
import type { SessionRanks } from './authorize';
import { isMark, marksFor } from './board-mark';
import type { RemoteChannel } from './channels';
import { dispatchAs, type EndpointServices } from './services';
import { admitsItem, Deferral, firstAsked, inAskedOrder, prepareOver, sheetSessionOf, standsAtTake, VIEWED, VIEWED_RUN, type Admits } from './sheet-handover';
import { prepareSheetStanding, unavailableWhy, type SheetStanding, type SheetVerdict } from './sheet-standing';
import { NO_RECORDS, type RecordSource } from './sources';
import type { Subscription } from './subscriptions';
import { NO_SHEET_BINDINGS, placeRecorded, recordedPlacement, type Placement, type SheetBindingSource } from './targets';
import { Earlier, type EndedReads } from './earlier';
import { cameOf, earlierOf, goesUnasked, whoseItem } from './whose-session';

export type AttentionFeedsContext = {
  dispatch: EndpointServices['dispatch'];
  /** null for an older peer: the snapshot alone is its report. */
  terminalCoverage?(channel: RemoteChannel): boolean | null;
  /** The member's ranks on the machine's sessions as the head now gives them (`Authorizer.ranks`). */
  ranks(member: string, earlier?: boolean): Promise<SessionRanks>;
  /** RW10 X8 (earlier.ts): sminos's statements of the sessions it dropped; absent, it makes none. */
  ended?: EndedReads;
  log(line: string): void;
  /** The most a feed's queued stream may hold before it ends `behind`. */
  backlogBytes?: number;
  /** The question sheet's C6.1: both sides listed `rl2.sheet` on this channel (`Endpoint.sheetListed`); absent, never. */
  sheetListed?(channel: RemoteChannel): boolean;
  /** The question sheet's C6.1: the index's bindings and sminos's records, a sheet item's resolver; absent, none. */
  bindings?: SheetBindingSource;
  records?: Pick<RecordSource, 'record'>;
  /** The backoff a withheld sheet item is worked out again on (the subscriptions' re-check's). */
  recheckRetryMs?: readonly number[];
};

type Items = readonly unknown[];
/**
 * What a settling is about (sheet-feed.ts' `Scope`): `ALL`, a signal no one session's items give (a change of access, a
 * new head, a hint that a binding moved, the snapshot's read); an app session, its items or its placement; null, the
 * stream's own room or the retry.
 */
const ALL = Symbol('all');
type Scope = typeof ALL | string | null;

/** What is queued on the subscription and not yet taken: the snapshot (each session's items in it), or one session's change. */
/** The queued output, with each session's items as they go on the wire (`wire`, compared with what the device holds). */
type Pending = { kind: 'snapshot'; sessions: ReadonlyMap<string, Items>; wire: ReadonlyMap<string, string> } | { kind: 'change'; appSessionId: string; items: Items | null; wire: string | null };

type Feed = {
  sub: Subscription;
  /** The question sheet's C6.1: both sides listed `rl2.sheet` on its channel. */
  listed: boolean;
  /** RW10 X8: it asked for terminal sessions' items. */
  asked: boolean;
  reported?: boolean; // ready has gone or is queued; stalled takes that back even ahead of queued items
  seq: number;
  /** Its `subbed` was queued (once: a snapshot taken back is replaced under it). */
  subbed: boolean;
  /** The snapshot was queued (it is `pending`, or was taken): what changes goes as `ev`s after it. */
  snapshotted: boolean;
  /** The machine's items by session (a session with none is absent); null until `attention.list` answers. */
  items: Map<string, Items> | null;
  /** The changes heard while `attention.list` is out, the latest per session, laid over its answer. */
  early: Map<string, Items>;
  /**
   * Each session's placements once read or heard, every one of which the member must view (a null one: nobody's to
   * rank): the latest record heard, or, for a read during which records were heard, the read's and theirs, since neither
   * is known to be the newer (fix wave 2: the index's live read can be ahead of its coalesced notifications).
   */
  placed: Map<string, readonly Placement[]>;
  /** The placement read out per session (only the latest one's answer is taken), with the placements heard meanwhile. */
  placing: Map<string, { heard: Placement[] }>;
  /** RW10 X8: the dropped engine sessions sminos is asked of for it, each with the app sessions whose items wait on that. */
  asking: Map<string, Set<string>>;
  /** What the device was given of each session, as taken (a session it holds none of is absent). */
  given: Map<string, Items>;
  pending: Pending | null;
  /** The member's ranks; null while they are read. */
  ranks: SessionRanks | null;
  /** The question sheet's C6.1: the sheet's standing check over those ranks, set with them. */
  standing: SheetStanding | null;
  /** Reads of the ranks begun: only the latest one's answer is taken. */
  rankReads: number;
  /** The question sheet's C6.1: the ids the machine holds silent, per session (`attention.snapshot`, each change's). */
  silent: Map<string, ReadonlySet<string>>;
  /** And the ones heard while the snapshot's read is out. */
  earlySilent: Map<string, ReadonlySet<string>>;
  /** A sheet item withheld because the bindings could not be read, worked out again on the backoff (`#retry`). */
  deferral: Deferral;
  /**
   * The ranks read (`rankReads`) whose check is being prepared again (the retry's, while the bindings cannot be read), or
   * null: one per read of the ranks, so an ask left over from older ranks never stands in for the current ones' retry.
   */
  preparingFor: number | null;
  /** What the device was given of each session as it went on the wire (its items and, where listed, their silent ids). */
  givenWire: Map<string, string>;
  /** The sessions whose items or placement changed since they were last worked out. */
  told: Set<string>;
  /**
   * The sessions to work out again for sheets the device was not given alone: a change confined to them, or an item of
   * one withheld (the bindings unreadable). While the check cannot judge an item of such a session that the device
   * holds, it ends nothing and is republished nothing (N23); a session also told is worked out as told.
   */
  unheld: Set<string>;
  /** A signal of `ALL` since every session was last worked out: until then, every session is, not only those told. */
  full: boolean;
};

/** How one session's items are cut now: what is due, and what the sheet's check could not judge (`why`, A-T5: for the log). */
type Cut = { due: Items | null; deferred: boolean; heldUnjudged: boolean; moved: boolean; why?: string };

/**
 * RW10 X8: the launch each lane A item was raised under, kept with the item itself: a list queued under one launch is judged
 * on that one, whatever the machine has said since.
 */
const raisedUnder = new WeakMap<object, string>();
const withLaunches = (items: Items, launches: unknown): Items => {
  if (isObject(launches)) for (const item of items) if (isObject(item) && typeof item.id === 'string' && Object.hasOwn(launches, item.id) && isId(launches[item.id])) raisedUnder.set(item, launches[item.id] as string);
  return items;
};
const launchOf = (item: unknown): string | undefined => (isObject(item) ? raisedUnder.get(item) : undefined);
/** An item as it is sent to a device that asked, under the id its session is listed by. */
const named = (item: unknown, address: string): unknown => {
  if (!isObject(item) || item.appSessionId === address) return item;
  const sent = { ...item, appSessionId: address };
  const launch = raisedUnder.get(item);
  if (launch !== undefined) raisedUnder.set(sent, launch);
  return sent;
};

/** By item, the group a change will replace it with, where the item's own session doesn't say it. */
const groupsOf = (sessions: ReadonlyMap<string, Items>): Record<string, string> => Object.fromEntries([...sessions].flatMap(([group, items]) => items.flatMap((item) => (isObject(item) && item.appSessionId !== group ? [[idOf(item)!, group]] : []))));
const launchesOf = (items: Items): Record<string, string> => Object.fromEntries(items.flatMap((item) => (launchOf(item) === undefined ? [] : [[idOf(item)!, launchOf(item)!]])));

const SNAPSHOT = 'attention';
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 512;
const addressOf = (item: unknown): unknown => (isObject(item) ? item.appSessionId : undefined);
const idOf = (item: unknown): string | null => (isObject(item) && typeof item.id === 'string' ? item.id : null);
const holdsSheet = (items: Items): boolean => items.some((item) => sheetSessionOf(item) !== null);
/** Items not of a sheet: what an app session's placement is read for (a sheet item is placed on its own engine session). */
const holdsOrdinary = (items: Items | null | undefined): boolean => items !== null && items !== undefined && items.some((item) => sheetSessionOf(item) === null);
const silentOf = (value: unknown): ReadonlySet<string> => new Set(Array.isArray(value) ? value.filter((id): id is string => typeof id === 'string') : []);

export class AttentionFeeds {
  readonly #ctx: AttentionFeedsContext;
  readonly #epoch = `attention:${randomBytes(9).toString('base64url')}`;
  readonly #feeds = new Map<Subscription, Feed>();
  readonly #earlier: Earlier;

  constructor(ctx: AttentionFeedsContext) {
    this.#ctx = ctx;
    this.#earlier = new Earlier(ctx.ended);
  }

  open(sub: Subscription): void {
    const listed = this.#ctx.sheetListed?.(sub.channel) === true;
    const asked = isMachineFeedSub(sub.message) && sub.message.terminal === true;
    const feed: Feed = { sub, listed, asked, seq: 0, subbed: false, snapshotted: false, items: null, early: new Map(), placed: new Map(), placing: new Map(), asking: new Map(), given: new Map(), pending: null, ranks: null, standing: null, rankReads: 0, silent: new Map(), earlySilent: new Map(), deferral: new Deferral(() => this.#retry(feed), this.#ctx.recheckRetryMs), preparingFor: null, givenWire: new Map(), told: new Set(), unheld: new Set(), full: true };
    this.#feeds.set(sub, feed);
    // The device took some of the stream, or credit came: the queued output may be taken, and the next one due.
    sub.onRoom = () => this.#settle(feed, null);
    void this.#readRanks(feed);
    void this.#readItems(feed);
  }

  close(sub: Subscription): void {
    this.#feeds.get(sub)?.deferral.clear();
    this.#feeds.delete(sub);
  }

  stop(): void {
    for (const feed of this.#feeds.values()) feed.deferral.clear();
    this.#feeds.clear();
  }

  /** A restatement covers even sessions that have no item. Take back a ready mark at once on loss,
   * and put it after the new cut on return, so no all-clear can get ahead of a withheld request. */
  coverageChanged(): void {
    for (const feed of this.#feeds.values()) {
      if (!feed.asked || !feed.sub.marked) continue;
      const covers = this.#ctx.terminalCoverage?.(feed.sub.channel);
      if (covers === false && feed.reported) {
        feed.reported = false;
        feed.sub.stalled();
      } else if (covers && !feed.reported) this.#settle(feed, ALL);
    }
  }

  /** A record changed, or a new head came: every feed's cut is worked out again (its ranks read again where they moved). */
  accessChanged(): void {
    for (const feed of this.#feeds.values()) this.#settle(feed, ALL);
  }

  /** A machine event (`onEvent`, owner `machine`): a session's items, or its record (its placement). */
  event(owner: string, message: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || this.#feeds.size === 0) return;
    const { name, payload } = message;
    if (!isObject(payload)) return;
    if (name === 'attention.changed' && isId(payload.appSessionId) && Array.isArray(payload.items)) {
      const id = payload.appSessionId;
      const items: Items = withLaunches(payload.items, payload.launches);
      const silent = silentOf(payload.silent);
      for (const feed of this.#feeds.values()) {
        const before: [Items, ReadonlySet<string>] = [feed.items?.get(id) ?? [], feed.silent.get(id) ?? new Set<string>()];
        const marksAlone = feed.items !== null && this.#marksAlone(feed, before, [items, silent]);
        const confined = feed.items !== null && this.#confined(feed, before, [items, silent]);
        if (feed.items === null) {
          feed.early.set(id, items);
          feed.earlySilent.set(id, silent);
        } else if (items.length === 0) {
          feed.items.delete(id);
          feed.silent.delete(id);
        } else {
          feed.items.set(id, items);
          feed.silent.set(id, silent);
        }
        // MAWS #994: only marks this member is not sent moved: kept for a later change of ownership, and nothing worked out
        if (marksAlone) continue;
        // A session nobody could rank is placed again at its next change (its record may name its engine session now).
        if (feed.placed.get(id)?.includes(null) === true) feed.placed.delete(id);
        if (confined) {
          // about nothing the device holds or is about to: what is queued waits as it was
          feed.unheld.add(id);
          this.#settle(feed, null);
        } else {
          feed.told.add(id);
          this.#settle(feed, id);
        }
      }
    } else if (name === 'session.changed' && isObject(payload.record) && isId(payload.record.appId)) {
      const id = payload.record.appId;
      const placement = recordedPlacement(id, payload.record);
      for (const feed of this.#feeds.values()) {
        const reading = feed.placing.get(id);
        if (reading !== undefined) reading.heard.push(placement); // weighed with the read's answer when it lands
        else if (feed.placed.has(id)) feed.placed.set(id, [placement]);
        // the question sheet's C6.1: for a feed that judges a sheet item, a hint that its binding moved: looked at now
        if ((reading === undefined && feed.placed.has(id)) || this.#judgesSheets(feed)) this.#settle(feed, ALL);
      }
    } else if (name === 'session.removed') {
      for (const feed of this.#feeds.values()) if (this.#judgesSheets(feed)) this.#settle(feed, ALL);
    }
  }

  /**
   * Whether a change of one session's items (`[items, silent ids]`, before and after) is confined to sheets the device
   * was not given: alike once every sheet item of a sheet it holds nothing of, and nothing queued names, is left out.
   * Before the snapshot is queued, never (the snapshot works out every session).
   */
  #confined(feed: Feed, before: [Items, ReadonlySet<string>], after: [Items, ReadonlySet<string>]): boolean {
    if (!feed.snapshotted) return false;
    const pending = feed.pending;
    const queued: Items[] = pending === null ? [] : pending.kind === 'snapshot' ? [...pending.sessions.values()] : pending.items === null ? [] : [pending.items];
    const held = new Set<string>();
    for (const list of [...feed.given.values(), ...queued]) {
      for (const item of list) {
        const session = sheetSessionOf(item);
        if (session !== null) held.add(session);
      }
    }
    const kept = (item: unknown) => {
      const session = sheetSessionOf(item);
      return session === null || held.has(session);
    };
    const shown = ([items, quiet]: [Items, ReadonlySet<string>]) => JSON.stringify(this.#sent(feed, items).filter(kept).map((item) => [item, quiet.has(idOf(item) ?? ''), launchOf(item)]));
    return shown(before) === shown(after);
  }

  /**
   * MAWS #994: whether a change of one session's items (`[items, silent ids]`, before and after) moved only marks this
   * member is not sent: the ranks in hand current and not an owner's, a mark on either side, and alike once the marks are
   * left out. A list with no mark is never so, so a change without marks is judged as before.
   */
  #marksAlone(feed: Feed, before: [Items, ReadonlySet<string>], after: [Items, ReadonlySet<string>]): boolean {
    const ranks = feed.ranks;
    if (!feed.snapshotted || ranks === null || !ranks.current() || ranks.ownsMachine()) return false;
    if (!before[0].some(isMark) && !after[0].some(isMark)) return false;
    const shown = ([items, quiet]: [Items, ReadonlySet<string>]) => JSON.stringify(marksFor(items, false).map((item) => [item, quiet.has(idOf(item) ?? ''), launchOf(item)]));
    return shown(before) === shown(after);
  }

  /** The question sheet's C6.1: what is queued, or what the machine lists, holds a sheet item: a hint is worth a look now. */
  #judgesSheets(feed: Feed): boolean {
    const pending = feed.pending;
    if (pending !== null && (pending.kind === 'snapshot' ? [...pending.sessions.values()].some(holdsSheet) : pending.items !== null && holdsSheet(pending.items))) return true;
    return feed.items !== null && [...feed.items.values()].some(holdsSheet);
  }

  async #readItems(feed: Feed): Promise<void> {
    // the question sheet's C6.1: where both sides listed `rl2.sheet`, the items with the ids the machine holds silent
    const whole = feed.listed || feed.asked;
    const read = whole ? 'attention.snapshot' : 'attention.list';
    const answer = await dispatchAs(this.#ctx.dispatch, feed.sub.channel.client)('machine', read, whole ? {} : undefined).catch((error: unknown) => ({ ok: false as const, error: { code: 'internal', message: (error as Error).message } }));
    if (this.#feeds.get(feed.sub) !== feed) return;
    const list = !answer.ok ? null : whole ? (isObject(answer.value) && Array.isArray(answer.value.items) ? answer.value.items : null) : Array.isArray(answer.value) ? answer.value : null;
    if (!answer.ok || list === null) {
      this.#ctx.log(`endpoint: an attention feed's snapshot could not be read: ${answer.ok ? 'not a list' : `${answer.error.code} (${answer.error.message})`}`);
      return void feed.sub.end('unavailable');
    }
    const quiet = whole && isObject(answer.value) ? silentOf(answer.value.silent) : new Set<string>();
    if (whole && isObject(answer.value)) withLaunches(list, answer.value.launches);
    const items = new Map<string, Items>();
    const grouped = new Map<string, unknown[]>();
    for (const item of list as unknown[]) {
      const id = isObject(item) ? item.appSessionId : undefined;
      if (!isId(id)) continue;
      const list = grouped.get(id);
      if (list === undefined) grouped.set(id, [item]);
      else list.push(item);
    }
    for (const [id, list] of grouped) {
      items.set(id, list);
      feed.silent.set(id, new Set(list.map(idOf).filter((itemId): itemId is string => itemId !== null && quiet.has(itemId))));
    }
    for (const [id, list] of feed.early) {
      if (list.length === 0) items.delete(id);
      else items.set(id, list);
      if (list.length === 0) feed.silent.delete(id);
      else feed.silent.set(id, feed.earlySilent.get(id) ?? new Set());
    }
    feed.early.clear();
    feed.earlySilent.clear();
    feed.items = items;
    this.#settle(feed, ALL);
  }

  /**
   * The member's ranks, and (the question sheet's C6.1) the sheet's standing check over them, prepared whatever the
   * machine lists (N4): `sheet.session` with no session. Its step answers `moved` exactly when these ranks are no longer
   * current, which is when they are read again.
   */
  async #readRanks(feed: Feed): Promise<void> {
    const n = ++feed.rankReads;
    feed.ranks = null;
    feed.standing = null;
    let ranks: SessionRanks;
    let standing: SheetStanding;
    try {
      ranks = await this.#ctx.ranks(feed.sub.who.member, true);
      const dispatch = dispatchAs(this.#ctx.dispatch, feed.sub.channel.client);
      standing = await prepareOver(ranks, feed.sub.who.member, { dispatch, bindings: this.#ctx.bindings ?? NO_SHEET_BINDINGS, records: this.#ctx.records ?? NO_RECORDS }, this.#ctx.log);
    } catch (error) {
      if (n !== feed.rankReads || this.#feeds.get(feed.sub) !== feed) return;
      this.#ctx.log(`endpoint: an attention feed's ranks could not be read: ${(error as Error).message}`);
      return void feed.sub.end('unavailable');
    }
    if (n !== feed.rankReads || this.#feeds.get(feed.sub) !== feed) return;
    feed.ranks = ranks;
    feed.standing = standing;
    this.#settle(feed, ALL);
  }

  /**
   * The session's placement by its record, read for this feed's channel; settled again when it lands. A spine that
   * can't answer ends the feed `unavailable` (fix wave 1): a session it can't place is not one nobody may rank, and the
   * device's reopening reads it again.
   */
  async #place(feed: Feed, id: string): Promise<void> {
    const reading = { heard: [] as Placement[] };
    feed.placing.set(id, reading);
    let placement: Placement;
    try {
      placement = await placeRecorded(id, dispatchAs(this.#ctx.dispatch, feed.sub.channel.client));
    } catch (error) {
      if (feed.placing.get(id) !== reading || this.#feeds.get(feed.sub) !== feed) return;
      // MAWS #994: a read only a mark needed, begun for an owner of the machine who no longer is one: placed again if they are
      if (!this.#needsPlacement(feed).has(id) && this.#needsPlacement(feed, true).has(id)) return void feed.placing.delete(id);
      this.#ctx.log(`endpoint: an attention feed could not place a session: ${(error as Error).message}`);
      return void feed.sub.end('unavailable');
    }
    if (feed.placing.get(id) !== reading || this.#feeds.get(feed.sub) !== feed) return;
    feed.placing.delete(id);
    feed.placed.set(id, [...reading.heard, placement]);
    feed.told.add(id);
    this.#settle(feed, id);
  }

  /**
   * The feed against the rights now, in one synchronous step: the queued output is checked again (held while it can't
   * be, taken back once it no longer stands), and once nothing waits, the next output is queued, so what leaves was
   * allowed under the rights that stand when it is taken. A queued output is checked again only for a signal about it
   * (`scope`): one about another session waits as it was, judged at its take.
   */
  #settle(feed: Feed, scope: Scope): void {
    const { sub } = feed;
    if (scope === ALL) feed.full = true;
    for (;;) {
      if (sub.ended || feed.items === null) return;
      if (feed.pending !== null && sub.backlog === 0) this.#taken(feed);
      this.#placeMissing(feed);
      if (feed.ranks !== null && !feed.ranks.current()) void this.#readRanks(feed);
      if (feed.pending !== null) {
        // a signal about another session says nothing of it, but what it is held for (its ranks read again) holds it still
        const about = scope === ALL || (scope !== null && this.#names(feed.pending, scope));
        if (!about && feed.ranks !== null && feed.standing !== null) return;
        const verdict = this.#stands(feed, feed.pending);
        if (verdict === 'unknown') return void sub.hold();
        if (verdict === 'stands') return void sub.unhold();
        if (!this.#takeBack(feed)) return;
      }
      if (feed.ranks === null || feed.standing === null) return;
      sub.unhold();
      const queued = this.#queueNext(feed);
      if (!queued) return this.#prune(feed);
      if (sub.backlog > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) return void sub.end('behind');
      if (sub.backlog > 0) return; // taken later: `onRoom` settles again
    }
  }

  /** The queued output left: the device holds it. */
  #taken(feed: Feed): void {
    const pending = feed.pending!;
    feed.pending = null;
    if (pending.kind === 'snapshot') {
      for (const [id, items] of pending.sessions) feed.given.set(id, items);
      for (const [id, wire] of pending.wire) feed.givenWire.set(id, wire);
    } else if (pending.items === null) {
      feed.given.delete(pending.appSessionId);
      feed.givenWire.delete(pending.appSessionId);
    } else {
      feed.given.set(pending.appSessionId, pending.items);
      feed.givenWire.set(pending.appSessionId, pending.wire!);
    }
  }

  /** Whether a queued output names the app session `id`. */
  #names(pending: Pending, id: string): boolean {
    return pending.kind === 'snapshot' ? pending.sessions.has(id) : pending.appSessionId === id;
  }

  /**
   * RW10 X8: an item of the group `id` that is not of a sheet, as the device is sent it now, or null: where the member views
   * the session it came from (false while its record is read), and the device is told of its kind.
   */
  #sees(feed: Feed, id: string, item: unknown): unknown {
    const seen = feed.placed.get(id);
    if (feed.ranks === null || seen === undefined) return null;
    const ranks = this.#earlier.over(feed.ranks, feed.sub.who.member);
    if (!feed.asked) return goesUnasked(ranks, seen, item, feed.listed) ? item : null;
    const found = whoseItem(ranks, seen, item, launchOf(item));
    return found === null ? null : named(item, found.address);
  }

  /**
   * Whether the queued output still stands under the rights now: `unknown` while the ranks or a placement are read. The
   * question sheet's C6.1: a sheet item in it stands while the sheet's check admits it now, on the keeper it names
   * (`admitsItem`); any other item while its session's placements do.
   */
  #stands(feed: Feed, pending: Pending): 'stands' | 'withdrawn' | 'unknown' {
    if (pending.kind === 'change' && pending.items === null) return 'stands'; // emptying a session tells nothing
    if (feed.ranks === null || feed.standing === null) return 'unknown';
    const entries: Array<[string, Items]> = pending.kind === 'snapshot' ? [...pending.sessions] : [[pending.appSessionId, pending.items!]];
    // MAWS #994: a mark queued for one of the machine's owners, who no longer is one
    if (!feed.ranks.ownsMachine() && entries.some(([, items]) => items.some(isMark))) return 'withdrawn';
    if (entries.some(([id, items]) => !feed.placed.has(id) && !items.every((item) => sheetSessionOf(item) !== null))) return 'unknown';
    if (entries.filter(([id, items]) => this.#asksOf(feed, id, items)).length > 0) return 'unknown'; // each asked for
    const admits = this.#admits(feed);
    let stands = true;
    for (const [id, items] of entries) {
      for (const item of items) {
        const session = sheetSessionOf(item);
        if (session === null) {
          const now = this.#sees(feed, id, item);
          if (now === null || addressOf(now) !== addressOf(item)) stands = false;
          continue;
        }
        const verdict = feed.standing(session, 'view');
        if (verdict.is === 'moved') return 'unknown';
        // the branch review: on the keeper the item names, as a cut judges it, so an item queued under the old keeper's
        // group is taken back at a keeper change
        if (!admitsItem(admits, verdict, item) || addressOf(this.#ofSheet(feed, verdict, item)) !== addressOf(item)) stands = false;
      }
    }
    return stands ? 'stands' : 'withdrawn';
  }

  /** RW10 X8: a sheet's item as the device is sent it, once admitted: to one that asked, under its keeper's listing. */
  #ofSheet(feed: Feed, verdict: SheetVerdict, item: unknown): unknown {
    return !feed.asked || verdict.is !== 'holds' ? item : named(item, verdict.lane === 'A' ? verdict.keeper : verdict.appSessionId);
  }

  /** The question sheet's C6.1: what a sheet item's verdict must be to go on this feed's channel (§P7's two columns). */
  #admits(feed: Feed): Admits {
    return feed.listed ? VIEWED : VIEWED_RUN;
  }

  /**
   * One session's items cut now: a sheet item where the sheet's check admits it on the item's own keeper (`admitsItem`),
   * any other as `#sees` says. A sheet
   * item the check cannot judge (the bindings cannot be read) is withheld: `heldUnjudged` where the device holds it,
   * `deferred` where it does not. So is one sminos gave no statement for when asked (`deferred`: it is asked again).
   */
  #cut(feed: Feed, id: string, listed: Items): Cut {
    const items = this.#sent(feed, listed);
    const step = feed.standing!;
    const admits = this.#admits(feed);
    const held = new Set((feed.given.get(id) ?? []).map(idOf));
    const kept: unknown[] = [];
    const cut: Cut = { due: null, deferred: false, heldUnjudged: false, moved: false };
    for (const item of items) {
      const session = sheetSessionOf(item);
      if (session === null) {
        const sent = this.#sees(feed, id, item);
        if (sent !== null) kept.push(sent);
        else {
          const from = this.#earlierOf(feed, id, item);
          if (from !== null && this.#earlier.refused(from)) cut.deferred = true;
        }
        continue;
      }
      const verdict = step(session, 'view');
      if (verdict.is === 'moved') cut.moved = true;
      else if (admitsItem(admits, verdict, item)) kept.push(this.#ofSheet(feed, verdict, item));
      else if (verdict.is === 'unavailable') {
        if (held.has(idOf(item))) {
          cut.heldUnjudged = true;
          cut.why ??= unavailableWhy(verdict);
        } else cut.deferred = true;
      }
    }
    cut.due = kept.length === 0 ? null : kept;
    return cut;
  }

  /**
   * The predicate an output's messages carry: while its sheet items stand (sheet-handover.ts), and none of the others is of
   * a session sminos has dropped by then, but as its statement says; one whose statement ran out in the queue waits there
   * for the next (`#settle` lets it go, or takes it back). None for sheets alone where there is no sheet item.
   */
  #predicate(feed: Feed, groups: ReadonlyArray<readonly [string, Items]>): (() => boolean) | undefined {
    const sessions = [...new Set(groups.flatMap(([, items]) => items.map(sheetSessionOf)).filter((session): session is string => session !== null))];
    const sheets = sessions.length === 0 ? null : standsAtTake(() => feed.standing, sessions, this.#admits(feed));
    const others = this.#ctx.ended === undefined ? [] : groups.flatMap(([id, items]) => items.filter((item) => sheetSessionOf(item) === null).map((item) => [id, item] as const));
    if (sheets === null && others.length === 0) return undefined;
    return () => {
      if (sheets?.() === false) return false;
      const earlier = others.filter(([id, item]) => earlierOf(feed.placed.get(id) ?? [], cameOf(item, launchOf(item))) !== null);
      if (earlier.length === 0 || !this.#ctx.ended!.given()) return true;
      if (feed.ranks?.current() !== true) {
        if (feed.ranks !== null) void this.#readRanks(feed); // it settles the feed
        feed.sub.hold();
        return true;
      }
      if (groups.filter(([id, items]) => this.#asksOf(feed, id, items)).length > 0) {
        feed.sub.hold();
        return true;
      }
      return earlier.every(([id, item]) => this.#sees(feed, id, item) !== null);
    };
  }

  /** The question sheet's C6.1: of `items` (one session's), the ids the machine holds silent. */
  #silentOf(feed: Feed, id: string, items: Items): string[] {
    const quiet = feed.silent.get(id);
    return quiet === undefined ? [] : items.map(idOf).filter((itemId): itemId is string => itemId !== null && quiet.has(itemId));
  }

  /** The queued output no longer stands: taken back. False when it can't be (a part-sent snapshot): the feed ended. */
  #takeBack(feed: Feed): boolean {
    const { sub } = feed;
    const pending = feed.pending!;
    if (pending.kind === 'snapshot') {
      if (sub.midSnapshot) {
        sub.end('behind');
        return false;
      }
      sub.dropSnapshot(SNAPSHOT); // its `subbed`, already queued, stands: the snapshot queued next replaces it
      feed.snapshotted = false;
    } else {
      sub.clear();
      feed.seq -= 1; // its frame never left: the next one takes its number, so the device sees no gap
      feed.told.add(pending.appSessionId); // worked out again as it was due
    }
    feed.pending = null;
    return true;
  }

  /** The next output, queued: the snapshot, then the first session whose due items differ from the device's. False: none. */
  #queueNext(feed: Feed): boolean {
    const { sub } = feed;
    const items = feed.items!;
    if (!feed.snapshotted) {
      if ([...items.keys()].filter((id) => this.#unplaced(feed, id)).length > 0) return false; // each asked for at once
      const cuts: Array<{ id: string; key: string; due: Items }> = [];
      const deferred: string[] = [];
      for (const id of items.keys()) {
        const cut = this.#cut(feed, id, items.get(id)!);
        if (cut.moved) return this.#rankAgain(feed);
        if (cut.deferred) deferred.push(id);
        if (cut.due !== null) cuts.push({ id, key: firstAsked(cut.due), due: cut.due });
      }
      // in attention's order, never the machine's (the order it first heard of each, which an item the member cannot
      // view can set)
      const sessions = new Map(cuts.sort(inAskedOrder).map(({ id, due }): [string, Items] => [id, due]));
      const at = { epoch: this.#epoch, seq: 0 };
      if (!feed.subbed) sub.subbed('snapshot', at);
      feed.subbed = true;
      feed.snapshotted = true;
      // what changed so far is in it, but for the sheet items it withheld, worked out again on the backoff
      feed.told = new Set();
      feed.unheld = new Set(deferred);
      feed.full = false;
      feed.pending = { kind: 'snapshot', sessions, wire: new Map([...sessions].map(([id, list]) => [id, this.#wire(feed, id, list)])) };
      const flat = [...sessions.values()].flat();
      // the question sheet's C6.1: where both sides listed `rl2.sheet`, the items with those of them the machine holds silent
      const body = feed.listed || feed.asked ? { items: flat, silent: [...sessions].flatMap(([id, list]) => this.#silentOf(feed, id, list)), ...(feed.asked && { terminal: true, launches: launchesOf(flat), groups: groupsOf(sessions) }) } : flat;
      sub.snap(at, body, SNAPSHOT, this.#predicate(feed, [...sessions]));
      if (deferred.length > 0) feed.deferral.defer();
      return true;
    }
    let deferred = false;
    // every session after a signal of `ALL`, else those told or unheld, each worked out before any goes; the first in
    // attention's order goes, never the first in the maps' (an item the member cannot view can set where a session's key
    // stands in them: an order side channel under backpressure)
    const candidates = feed.full ? new Set([...items.keys(), ...feed.given.keys(), ...feed.told, ...feed.unheld]) : new Set([...feed.told, ...feed.unheld]);
    let next: { id: string; key: string; due: Items | null; wire: string | null; deferred: boolean } | null = null;
    for (const id of [...candidates].sort()) {
      if (this.#unplaced(feed, id)) continue; // its placement is read: settled again when it lands
      const cut = this.#cut(feed, id, items.get(id) ?? []);
      if (cut.moved) return this.#rankAgain(feed);
      // worked out for sheets the device was not given alone, and an item it holds cannot be judged now: replacing the
      // list is not safe, and nothing ends either; it stays unheld, worked out again on the backoff (N23). An item it
      // was not given that cannot be judged (`deferred` alone) holds nothing back: what was judged goes, as for any
      // session, and the session stays unheld for that item
      if (!feed.full && !feed.told.has(id) && cut.heldUnjudged) {
        deferred = true;
        continue;
      }
      if (cut.heldUnjudged) {
        this.#ctx.log(`endpoint: an attention feed ended: a sheet item it holds cannot be judged: ${cut.why}`);
        sub.end('unavailable');
        return false;
      }
      deferred ||= cut.deferred;
      const due = cut.due;
      // compared as it goes on the wire, so a fresh copy of what the device holds (a change of an item it is not given
      // re-emits the whole session's list) tells nothing (N23)
      const wire = due === null ? null : this.#wire(feed, id, due);
      if (wire === (feed.givenWire.get(id) ?? null)) {
        this.#workedOut(feed, id, cut.deferred);
        continue;
      }
      // due: it stays told (or unheld) until it goes. An emptied session stands where what the device holds of it does
      const key = firstAsked(due ?? feed.given.get(id) ?? []);
      if (next === null || inAskedOrder({ key, id }, next) < 0) next = { id, key, due, wire, deferred: cut.deferred };
    }
    if (next !== null) {
      const { id, due, wire } = next;
      this.#workedOut(feed, id, next.deferred);
      feed.pending = { kind: 'change', appSessionId: id, items: due, wire };
      const body = { appSessionId: id, ...this.#told(feed, id, due ?? []) };
      sub.ev({ epoch: this.#epoch, seq: ++feed.seq }, body, this.#predicate(feed, [[id, due ?? []]]));
      return true;
    }
    feed.full = false;
    if (feed.asked && sub.marked && !feed.reported && feed.placing.size === 0 && feed.asking.size === 0 && this.#ctx.terminalCoverage?.(sub.channel)) {
      feed.reported = true;
      sub.ready({ epoch: this.#epoch, seq: feed.seq });
    }
    if (deferred) feed.deferral.defer();
    else if (feed.asking.size === 0) feed.deferral.clear(); // with sminos being asked, what it says decides
    return false;
  }

  /** A session worked out: no longer told; unheld while a sheet item of it is withheld (`deferred`), worked out again then. */
  #workedOut(feed: Feed, id: string, deferred: boolean): void {
    feed.told.delete(id);
    if (deferred) feed.unheld.add(id);
    else feed.unheld.delete(id);
  }

  /** The sheet's step answered `moved` (its ranks no longer current): they are read again, and nothing is queued meanwhile. */
  #rankAgain(feed: Feed): false {
    void this.#readRanks(feed);
    return false;
  }

  /**
   * Starts a placement read for every session the feed needs and hasn't placed: one whose listed or queued items hold an
   * item not of a sheet. A session that holds only sheet items is never placed (each is judged on its own engine session),
   * so a sheet the member cannot view never waits for, nor fails on, a read the same list without it would not make (N23).
   */
  #placeMissing(feed: Feed): void {
    for (const id of this.#needsPlacement(feed)) if (!feed.placed.has(id) && !feed.placing.has(id)) void this.#place(feed, id);
  }

  /** The sessions whose listed or queued items hold an item not of a sheet, of those the member is sent (`marks`: and their marks). */
  #needsPlacement(feed: Feed, marks = false): Set<string> {
    const pending = feed.pending;
    const queued: Array<[string, Items | null]> = pending === null ? [] : pending.kind === 'snapshot' ? [...pending.sessions] : [[pending.appSessionId, pending.items]];
    const wanted = new Set<string>();
    for (const [id, items] of [...feed.items!, ...queued]) if (items !== null && holdsOrdinary(marks ? items : this.#sent(feed, items))) wanted.add(id);
    return wanted;
  }

  /** The session's listed items need its placement, or what sminos says of one it dropped, and that is not read yet. */
  #unplaced(feed: Feed, id: string): boolean {
    const items = feed.items!.get(id);
    return items !== undefined && ((holdsOrdinary(this.#sent(feed, items)) && !feed.placed.has(id)) || this.#asksOf(feed, id, items));
  }

  /** RW10 X8: the engine session sminos has dropped that an item of the group `id` turns on, if it does. */
  #earlierOf(feed: Feed, id: string, item: unknown): string | null {
    const seen = feed.placed.get(id);
    return feed.ranks === null || seen === undefined || sheetSessionOf(item) !== null ? null : this.#earlier.of(feed.ranks, seen, cameOf(item, launchOf(item)), 'view');
  }

  /** RW10 X8: whether an item of the group `id` is of an engine session sminos has dropped and must first say whose it was: asked then. */
  #asksOf(feed: Feed, id: string, items: Items): boolean {
    const { ranks } = feed;
    if (ranks === null) return false;
    const wanted = new Set(this.#sent(feed, items).map((item) => this.#earlierOf(feed, id, item)).filter((session) => session !== null && this.#earlier.lacks(ranks, session)) as string[]);
    for (const session of wanted) {
      const waiting = feed.asking.get(session);
      if (waiting !== undefined) waiting.add(id);
      else {
        feed.asking.set(session, new Set([id]));
        void this.#earlier.ask(session).then(() => {
          const groups = feed.asking.get(session)!;
          feed.asking.delete(session);
          if (this.#feeds.get(feed.sub) !== feed) return;
          for (const group of groups) {
            feed.told.add(group);
            this.#settle(feed, group);
          }
        });
      }
    }
    return wanted.size > 0;
  }

  /** A list as the member may be sent it: without its marks, unless the ranks in hand say they own the machine (MAWS #994). */
  #sent(feed: Feed, items: Items): Items {
    return marksFor(items, feed.ranks?.ownsMachine() === true);
  }

  /** One session's items as a change says them: where both sides listed `rl2.sheet`, or the device asked, with their silent ids. */
  #told(feed: Feed, id: string, items: Items): { items: Items; silent?: string[]; launches?: Record<string, string> } {
    return { items, ...((feed.listed || feed.asked) && { silent: this.#silentOf(feed, id, items) }), ...(feed.asked && { launches: launchesOf(items) }) };
  }

  /** The same as one string to compare. */
  #wire(feed: Feed, id: string, items: Items): string {
    return JSON.stringify(this.#told(feed, id, items));
  }

  /**
   * The one retry entry point (sheet-handover.ts' `Deferral`): while the bindings cannot be read, the standing check is
   * prepared again over the ranks in hand (its `sheet.session` loads a cold spine); else what is due is worked out again.
   */
  #retry(feed: Feed): void {
    if (this.#feeds.get(feed.sub) !== feed) return;
    if (feed.ranks !== null && feed.standing !== null && (this.#ctx.bindings ?? NO_SHEET_BINDINGS).ready() !== true) return void this.#prepareAgain(feed);
    this.#settle(feed, null);
  }

  /** `sheet.session` asked again over the ranks in hand; the check kept meanwhile, and replaced once it answers. */
  async #prepareAgain(feed: Feed): Promise<void> {
    if (feed.preparingFor === feed.rankReads) return;
    const [n, ranks] = [feed.rankReads, feed.ranks!];
    feed.preparingFor = n;
    let standing: SheetStanding | null = null;
    try {
      standing = await prepareSheetStanding(feed.sub.who.member, { ranks: () => Promise.resolve(ranks), dispatch: dispatchAs(this.#ctx.dispatch, feed.sub.channel.client), bindings: this.#ctx.bindings ?? NO_SHEET_BINDINGS, records: this.#ctx.records ?? NO_RECORDS });
    } catch {
      // still unanswered (SheetUnavailable): the check in hand reads the bindings' readiness at every call, and the
      // backoff asks again
    }
    if (feed.preparingFor === n) feed.preparingFor = null;
    if (this.#feeds.get(feed.sub) !== feed) return;
    // an ask of older ranks replaces nothing, and what is deferred is worked out again all the same
    if (n === feed.rankReads && standing !== null) feed.standing = standing;
    this.#settle(feed, null);
  }

  /** A session the device holds nothing of, the machine lists nothing for and nothing queued names needs no placement kept. */
  #prune(feed: Feed): void {
    for (const id of feed.placed.keys()) if (!feed.items!.has(id) && !feed.given.has(id)) feed.placed.delete(id);
  }
}
