// The machine's `channel` feed (P5 O8 M7b, docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, M7b, Interfaces §O,
// Decision Log "M7b's channel feed"): one org project's to-human entries on this machine, live, for a device's Channel tab.
// The sub names the project (`{t: 'sub', feed: 'channel', project, cursor, credit}`, behind `rl2.channel`); it is admitted
// at `list` for a member, whatever the project (authorize.ts; channel-view.ts' reach), and what it carries is cut entry by
// entry to the sessions the member views, ranked lane by lane as `channel.history` cuts them (channel-view.ts).
//
// Every opening is `subbed {mode: 'snapshot', epoch: 'channel:<this endpoint's boot>', seq: 0}` with its `snap`, the
// project's newest page the member views (`{entries, more}`, `channel.history {project}`'s first page as the member would be
// answered it); then each new entry of the project the member views goes as `ev {body: {entry}}` at the next `seq`, in the
// order the journal recorded them (`channel.changed`), `seq` without gaps. Another project's entries never go on this
// feed. An entry the snapshot holds is not sent again. Every entry goes under its cursor (channel-cursors.ts), as
// history's do. Older entries are the device's to page with `channel.history`.
//
// Output crosses no change of rights, as the `attention` feed's doesn't: one output is queued at a time (the snapshot, or
// one entry) and the next is worked out only once it was taken; at every change of rights (a record change, a new head:
// `accessChanged`; a lane B session's record heard, or its removal) the queued output is checked again before anything more
// of it can leave. An entry that no longer stands is taken back and dropped (the member no longer views its session), its
// `seq` given to the next; a snapshot is read again (never cut again: its `more` is exact only for the read it came of),
// or, once a page of it left, the feed ends `behind` and the device opens it again. The member's ranks are read again once
// they are no longer current, and a snapshot read out under ranks since replaced is read again under the new ones; one
// read is published only while nothing it kept is hidden now and nothing it passed by is viewable now (channel-view.ts'
// `publish`), and a queued snapshot is held to both until it is taken. After SNAPSHOT_READS reads in a row that moved so,
// it waits for the next change of rights and reads once more, or ends `unavailable` past SNAPSHOT_SETTLE_MS or a read that
// moved again: no page whose `more` it can't vouch for goes.
//
// A sheet entry is ranked by its pair (the question sheet's C7, channel-view.ts), its verdict always a fresh read: an
// attempt (`judgeSheets`) begins with its own mark, reads the pair's binding and every lane B record after it, and counts
// only if nothing moved the feed's epoch meanwhile (any `session.changed`, `session.removed`, `sheet.changed`, a change of
// rights, a refresh of its ranks). Wherever a sheet row is ranked (as it comes, at its delivery, queued, in the snapshot
// and its catch-up) it goes by a verdict of an attempt begun after that point and in the current epoch, so no verdict
// taken as it came is reused at its delivery, and each move of the epoch lets every verdict go and holds what is queued
// of one until it is judged again. Nothing of a sheet row is kept between attempts. Its attempts an event spoiled
// SHEET_ATTEMPTS times in a row, a row is held and judged again after a backoff (SHEET_BACKOFF_MS, doubling).
//
// A lane B entry is ranked by its session's record as read after the entry came, and every record of it heard since
// (channel-view.ts' `PlacementBook`); one that waited behind another output is read again when its turn comes, so what
// goes is ranked by the record as it stood then, not a placement read before the record moved. An entry the member
// doesn't view is dropped once ranked, before it counts toward what the feed holds; past CHANGES_HELD waiting to be ranked
// (their placements slow to come), those not yet ranked are let go of and their journal ids kept, and only theirs: what
// was ranked stays queued, and an entry dropped as hidden is never read again. Once the snapshot is queued and nothing
// else is, the journal is read again for exactly those ids: what the member views of them goes as `ev`s, merged with what
// came since in the journal's arrival order (its AUTOINCREMENT id), nothing when they view none, and past CHANGES_HELD
// of them the feed ends `behind` as it does for live entries. An id is forgotten once that read decided its entry, or
// once the journal no longer holds it: past what the journal holds of a project (JOURNAL_ENTRIES), the ids are cut to
// those it still holds. Recovery never sends a snapshot. No entry the member can't be shown to view ends the feed or
// sends a frame. What the feed holds is what it still has to send: the snapshot's read until it is taken, the entries
// waiting, the reads ranking them, the ids let go of, the ids of the snapshot's page (an entry it holds that
// `channel.changed` brings again goes once).
//
// It ends with its channel, `behind` past plane B's backlog or past CHANGES_HELD entries the member views waiting, and
// `unavailable` when the spine can't answer the snapshot's read (or the journal runs past the scan's bound), a session's
// placement or the member's ranks, or the snapshot could not be vouched for (above): the device opens it again on its
// backoff.
import { randomBytes } from 'node:crypto';
import type { HostEntry } from '@shared/ipc/schema/channel';
import { HISTORY_LIMIT_MAX } from '@shared/ipc/schema/channel';
import { BACKLOG_BYTES } from '@shared/host/stream-catchup';
import type { SessionRanks } from './authorize';
import type { ChannelCursors } from './channel-cursors';
import { Epoch, JOURNAL_ENTRIES, journalIds, judgeSheets, judgeSheetsWithin, PlacementBook, prepare, publish, readViewable, SHEET_ATTEMPTS, sheetSessionOf, verdictKey, viewableNow, waitsOn, type EntrySession, type ViewableRead } from './channel-view';
import { dispatchAs, type EndpointServices } from './services';
import type { Subscription } from './subscriptions';
import { recordedPlacement, type Placement } from './targets';

export type ChannelFeedsContext = {
  dispatch: EndpointServices['dispatch'];
  /** The member's ranks on the machine's sessions as the head now gives them (`Authorizer.ranks`). */
  ranks(member: string): Promise<SessionRanks>;
  /** The cursor each entry goes under (channel-cursors.ts). */
  cursors: Pick<ChannelCursors, 'seal'>;
  log(line: string): void;
  /** The most a feed's queued stream may hold before it ends `behind`. */
  backlogBytes?: number;
  /** How long a snapshot past its reads waits for a change of rights before the feed ends `unavailable` (SNAPSHOT_SETTLE_MS). */
  settleMs?: number;
};

/** How many of the project's new entries the member views a feed holds unsent before it ends `behind`; as many unranked before it reads the project again. */
export const CHANGES_HELD = 1_000;
/** How many reads in a row a snapshot may take, what each read moving under it, before it waits on a change of rights. */
export const SNAPSHOT_READS = 3;
/**
 * How long a snapshot past SNAPSHOT_READS waits for the next change of rights (one more read then) before the feed ends
 * `unavailable`. Rights that moved under three reads in a row are mid-churn (a head and its records arriving); a change
 * usually lands within a second or two. Past that, the device's own reopen (its backoff from about a second) does as well.
 */
export const SNAPSHOT_SETTLE_MS = 2_000;
/**
 * The question sheet's C7: how long a sheet row whose verdict's attempts an event spoiled SHEET_ATTEMPTS times in a row
 * waits before its next attempt, doubling with each attempt spoiled past them, to SHEET_BACKOFF_MAX_MS: it is held
 * meanwhile, and no attempt is begun but by the timer.
 */
export const SHEET_BACKOFF_MS = 250;
export const SHEET_BACKOFF_MAX_MS = 8_000;


/**
 * A new entry: its mark (`after`), what ranks it once its session's record read after it landed; whether the member viewed
 * it then (`ranked`); and the mark it goes by (`deliverAfter`): the same, when it came with nothing ahead of it, else one
 * taken when its turn came.
 */
type Change = { entry: HostEntry; after: number; ranked: boolean; deliverAfter: number | null };
/**
 * The question sheet's C7: what a queued output carrying a sheet row needs to go at its sending: a verdict on each of its
 * sheet rows newer than `after`, asked for at a sending found it none (`asked`), and the epoch it was cleared to go in
 * (-1: not cleared; each message it sends spends its clearance).
 */
type SendCheck = { after: number; asked: boolean; cleared: number };
type Pending = { kind: 'snapshot'; kept: readonly HostEntry[]; skipped: readonly EntrySession[]; after: number; send: SendCheck } | { kind: 'change'; change: Change; after: number; send: SendCheck };

type Feed = {
  sub: Subscription;
  project: string;
  seq: number;
  subbed: boolean;
  book: PlacementBook;
  /** The snapshot's read, under the ranks it began with: out (`read` null) or landed and not yet queued; null once queued, or before it is begun. */
  snapshot: { after: number; ranks: SessionRanks; read: ViewableRead | null; publishAfter: number | null } | null;
  /** The snapshot was queued: what the project records goes as `ev`s after it. */
  snapshotted: boolean;
  /**
   * The journal ids of the new entries let go of unranked (more than CHANGES_HELD waiting to be ranked), not yet read
   * again: once the snapshot is queued and nothing else is, the journal is read for them (`catchUp`), and what the member
   * views of them goes as `ev`s.
   */
  letGo: Set<string>;
  /** That read, of the ids let go of when it began: out (`read` null) or landed; null before it is begun. */
  catchUp: { after: number; ids: ReadonlySet<string>; read: ViewableRead | null } | null;
  /** How many reads in a row stopped full under moved rights. */
  catchUpReads: number;
  /** A read of which ids the journal still holds is out (`#trim`). */
  trimming: boolean;
  /** Reads of the snapshot since one was last queued. */
  reads: number;
  /** A snapshot past SNAPSHOT_READS waiting on a change of rights (`waited`: it did, once, since one was last queued). */
  stall: ReturnType<typeof setTimeout> | null;
  waited: boolean;
  /** The journal ids of the snapshot's page as queued: an entry it holds goes once. */
  known: Set<string>;
  /** The project's new entries, in order, not yet sent. */
  changes: Change[];
  pending: Pending | null;
  /** The reads a ranking waits on, each settling the feed once when it lands. */
  waiting: Set<Promise<void>>;
  ranks: SessionRanks | null;
  rankReads: number;
  /**
   * The question sheet's C7: what its verdicts on sheet rows are taken against, moved by every event that could move what
   * one is ranked on and by every refresh of its ranks; the verdicts of the current epoch by verdict key, each with the mark
   * its attempt began after (cleared as the epoch moves); the rows that want one now; whether an attempt is out or about to
   * be begun; the attempts in a row an event spoiled, by key (only the last attempt's rows); and the backoff past them.
   */
  epoch: Epoch;
  verdicts: Map<string, { verdict: boolean; from: number; epoch: number }>;
  wanted: Map<string, EntrySession>;
  judging: boolean;
  judgeSoon: boolean;
  spoiled: Map<string, number>;
  backoff: ReturnType<typeof setTimeout> | null;
  /** The backoff ran out: the next attempt is made whatever the rows' counts. */
  retry: boolean;
};

const SNAPSHOT = 'channel';
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 512;

export class ChannelFeeds {
  readonly #ctx: ChannelFeedsContext;
  readonly #epoch = `channel:${randomBytes(9).toString('base64url')}`;
  readonly #feeds = new Map<Subscription, Feed>();

  constructor(ctx: ChannelFeedsContext) {
    this.#ctx = ctx;
  }

  open(sub: Subscription): void {
    const project = sub.message.feed === 'channel' && 'project' in sub.message ? sub.message.project : undefined;
    if (!isId(project)) return void sub.end('no-target');
    const feed: Feed = { sub, project, seq: 0, subbed: false, book: new PlacementBook(), snapshot: null, snapshotted: false, letGo: new Set(), catchUp: null, catchUpReads: 0, trimming: false, reads: 0, stall: null, waited: false, known: new Set(), changes: [], pending: null, waiting: new Set(), ranks: null, rankReads: 0, epoch: new Epoch(), verdicts: new Map(), wanted: new Map(), judging: false, judgeSoon: false, spoiled: new Map(), backoff: null, retry: false };
    this.#feeds.set(sub, feed);
    sub.onRoom = () => this.#settle(feed);
    void this.#readRanks(feed);
  }

  close(sub: Subscription): void {
    const feed = this.#feeds.get(sub);
    if (feed?.stall != null) clearTimeout(feed.stall);
    if (feed?.backoff != null) clearTimeout(feed.backoff);
    this.#feeds.delete(sub);
  }

  stop(): void {
    for (const feed of this.#feeds.values()) {
      if (feed.stall !== null) clearTimeout(feed.stall);
      if (feed.backoff !== null) clearTimeout(feed.backoff);
    }
    this.#feeds.clear();
  }

  /**
   * A record changed, or a new head came: every feed's queued output is checked again, its ranks read again where they
   * moved; a snapshot waiting on a change of rights takes its one more read.
   */
  accessChanged(): void {
    for (const feed of this.#feeds.values()) {
      this.#moved(feed); // the question sheet's C7: a verdict taken before a change of rights is none
      if (feed.stall !== null) {
        clearTimeout(feed.stall);
        feed.stall = null;
        feed.reads = SNAPSHOT_READS - 1;
      }
      this.#settle(feed);
    }
  }

  /** What a feed holds (the suites' measure of its bounds): entries for its snapshot, entries waiting, sessions placed, ids known, ids let go of. */
  held(sub: Subscription): { snapshot: number; changes: number; placements: number; known: number; letGo: number } | null {
    const feed = this.#feeds.get(sub);
    if (feed === undefined) return null;
    const snapshot = (feed.snapshot?.read?.kept.length ?? 0) + (feed.pending?.kind === 'snapshot' ? feed.pending.kept.length : 0);
    return { snapshot, changes: feed.changes.length + (feed.pending?.kind === 'change' ? 1 : 0), placements: feed.book.size, known: feed.known.size, letGo: feed.letGo.size };
  }

  /** A machine event: a project's new entry (`channel.changed`), or a lane B session's record (`session.changed`, `.removed`). */
  event(owner: string, message: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || this.#feeds.size === 0) return;
    const { name, payload } = message;
    if (!isObject(payload)) return;
    if (name === 'channel.changed' && isId(payload.project) && isObject(payload.entry) && isId(payload.entry.id)) {
      const entry = payload.entry as HostEntry;
      for (const feed of this.#feeds.values()) if (feed.project === payload.project) this.#arrive(feed, entry);
      return;
    }
    if (name !== 'session.changed' && name !== 'session.removed' && name !== 'sheet.changed') return;
    // the question sheet's C7: an event that could move what a sheet row is ranked on spoils every verdict on one taken
    // before it, and every attempt out, first, so no verdict in this step is taken on what it may have moved
    for (const feed of this.#feeds.values()) this.#moved(feed);
    if (name === 'session.changed' && isObject(payload.record) && isId(payload.record.appId)) {
      this.#heard(payload.record.appId, recordedPlacement(payload.record.appId, payload.record));
    } else if (name === 'session.removed' && isId(payload.appSessionId)) {
      this.#heard(payload.appSessionId, null); // a removed record places the session nowhere: nobody views it
    }
    // a feed holding a sheet row judges again what it queued of one, or what of one waits
    for (const feed of this.#feeds.values()) if (this.#holdsSheet(feed)) this.#settle(feed);
  }

  /**
   * A lane B session's record heard: one more placement every reader of it since their mark is held to, for each feed
   * that reads it or whose snapshot's read is out (it may come to read it); a feed reading it is settled.
   */
  #heard(appSessionId: string, placement: Placement): void {
    for (const feed of this.#feeds.values()) {
      const reads = feed.book.has(appSessionId);
      if (!reads && !this.#readOut(feed)) continue;
      feed.book.heard(appSessionId, placement);
      if (reads) this.#settle(feed);
    }
  }

  /** The question sheet's C7: the feed's epoch moved; every verdict on a sheet row taken before it is let go of. */
  #moved(feed: Feed): void {
    feed.epoch.move();
    feed.verdicts.clear();
  }

  /** The verdict keys of the sheet rows the feed holds at any stage: waiting, queued, its snapshot's or its catch-up's. */
  #sheetKeys(feed: Feed): Set<string> {
    const keys = new Set<string>();
    const hold = (entries: readonly EntrySession[]) => {
      for (const entry of entries) {
        const key = verdictKey(entry);
        if (key !== null) keys.add(key);
      }
    };
    hold(feed.changes.map((change) => change.entry));
    if (feed.pending?.kind === 'change') hold([feed.pending.change.entry]);
    if (feed.pending?.kind === 'snapshot') hold([...feed.pending.kept, ...feed.pending.skipped]);
    if (feed.snapshot?.read != null) hold([...feed.snapshot.read.kept, ...feed.snapshot.read.skipped]);
    if (feed.catchUp?.read != null) hold([...feed.catchUp.read.kept, ...feed.catchUp.read.skipped, ...feed.catchUp.read.undecided]);
    return keys;
  }

  #holdsSheet(feed: Feed): boolean {
    return this.#sheetKeys(feed).size > 0;
  }

  #arrive(feed: Feed, entry: HostEntry): void {
    if (feed.known.has(entry.id)) return;
    const idle = feed.snapshotted && feed.pending === null && feed.changes.length === 0 && feed.letGo.size === 0 && feed.catchUp === null;
    const after = feed.book.mark();
    feed.changes.push({ entry, after, ranked: false, deliverAfter: idle ? after : null });
    this.#settle(feed);
  }

  #live(feed: Feed): boolean {
    return !feed.sub.ended && this.#feeds.get(feed.sub) === feed;
  }

  /** Whether a read of the journal is out for the feed (its snapshot's, or its read past its place), whose sessions aren't known yet. */
  #readOut(feed: Feed): boolean {
    return (feed.snapshot !== null && feed.snapshot.read === null) || (feed.catchUp !== null && feed.catchUp.read === null);
  }

  async #readRanks(feed: Feed): Promise<void> {
    const n = ++feed.rankReads;
    feed.ranks = null;
    this.#moved(feed); // the question sheet's C7: a refresh of the ranks spoils every verdict on a sheet row
    let ranks: SessionRanks;
    try {
      ranks = await this.#ctx.ranks(feed.sub.who.member);
    } catch (error) {
      if (n !== feed.rankReads || !this.#live(feed)) return;
      this.#ctx.log(`endpoint: a channel feed's ranks could not be read: ${(error as Error).message}`);
      return void feed.sub.end('unavailable');
    }
    if (n !== feed.rankReads || !this.#live(feed)) return;
    feed.ranks = ranks;
    // A snapshot read out under other ranks is read again under these, a few times at most (SNAPSHOT_READS): one landed
    // is checked against them as it goes (`publish`).
    if (feed.snapshot !== null && feed.snapshot.read === null && feed.snapshot.ranks !== ranks && feed.reads < SNAPSHOT_READS) feed.snapshot = null;
    this.#settle(feed);
  }

  /** The project's newest page the member views, read from the journal (channel-view.ts' `readViewable`), then the feed settled. */
  #readSnapshot(feed: Feed, ranks: SessionRanks): void {
    const snapshot: NonNullable<Feed['snapshot']> = { after: feed.book.mark(), ranks, read: null, publishAfter: null };
    feed.snapshot = snapshot;
    feed.reads++;
    const dispatch = dispatchAs(this.#ctx.dispatch, feed.sub.channel.client);
    const place = (entries: readonly HostEntry[]) => this.#prepare(feed, entries, snapshot.after, ranks, dispatch);
    // Each page ranked by the member's ranks as they stand then (those it began with while they are re-read); what ranks
    // no longer current can't say is not said
    const views = (entry: HostEntry) => {
      const now = feed.ranks ?? ranks;
      return now.current() ? viewableNow(entry, now, feed.book, snapshot.after, (row) => this.#verdict(feed, row, snapshot.after)) : null;
    };
    readViewable(dispatch, { project: feed.project, limit: HISTORY_LIMIT_MAX }, views, place).then(
      (read) => {
        if (!this.#live(feed) || feed.snapshot !== snapshot) return;
        snapshot.read = read;
        this.#settle(feed);
      },
      (error: unknown) => {
        if (!this.#live(feed) || feed.snapshot !== snapshot) return;
        this.#ctx.log(`endpoint: a channel feed's snapshot could not be read: ${(error as Error).message}`);
        feed.sub.end('unavailable');
      },
    );
  }

  /**
   * The entries let go of, read again from the journal (to its end, the snapshot's page passed over): what the member
   * views of them (at most one past CHANGES_HELD, `full` then), each ranked as a snapshot's page is; then the feed settled.
   */
  #readCatchUp(feed: Feed, ranks: SessionRanks): void {
    const catchUp: NonNullable<Feed['catchUp']> = { after: feed.book.mark(), ids: new Set(feed.letGo), read: null };
    feed.catchUp = catchUp;
    const dispatch = dispatchAs(this.#ctx.dispatch, feed.sub.channel.client);
    const place = (entries: readonly HostEntry[]) => this.#prepare(feed, entries, catchUp.after, ranks, dispatch);
    const among = (entry: HostEntry) => catchUp.ids.has(entry.id) && !feed.known.has(entry.id);
    const views = (entry: HostEntry) => {
      const now = feed.ranks ?? ranks;
      return now.current() ? viewableNow(entry, now, feed.book, catchUp.after, (row) => this.#verdict(feed, row, catchUp.after)) : null;
    };
    readViewable(dispatch, { project: feed.project, limit: CHANGES_HELD, pageBytes: Infinity, among }, views, place).then(
      (read) => {
        if (!this.#live(feed) || feed.catchUp !== catchUp) return;
        catchUp.read = read;
        this.#settle(feed);
      },
      (error: unknown) => {
        if (!this.#live(feed) || feed.catchUp !== catchUp) return;
        this.#ctx.log(`endpoint: a channel feed could not read again the entries it let go of: ${(error as Error).message}`);
        feed.sub.end('unavailable');
      },
    );
  }

  /**
   * Past what the journal holds of the project, the ids let go of are cut to those of entries it still holds: an id the
   * journal let go of names nothing to recover.
   */
  #trim(feed: Feed): void {
    if (feed.trimming || feed.letGo.size <= JOURNAL_ENTRIES) return;
    feed.trimming = true;
    const listed = [...feed.letGo];
    journalIds(dispatchAs(this.#ctx.dispatch, feed.sub.channel.client), feed.project).then(
      (held) => {
        feed.trimming = false;
        if (!this.#live(feed)) return;
        for (const id of listed) if (!held.has(id)) feed.letGo.delete(id);
      },
      (error: unknown) => {
        feed.trimming = false;
        if (!this.#live(feed)) return;
        this.#ctx.log(`endpoint: a channel feed could not read which entries the journal holds: ${(error as Error).message}`);
        feed.sub.end('unavailable');
      },
    );
  }

  /**
   * What a journal read's page needs to be ranked: the placements of what is not a sheet row, read after `after`; and the
   * verdicts of its sheet rows, by an attempt begun now (retried while an event spoils it, SHEET_ATTEMPTS times at most:
   * past them its rows can't be said, and the read is read again as for any moved read).
   */
  async #prepare(feed: Feed, entries: readonly HostEntry[], after: number, ranks: SessionRanks, dispatch: EndpointServices['dispatch']): Promise<void> {
    await prepare(feed.book, entries, after, dispatch);
    const rows = entries.filter((entry) => sheetSessionOf(entry) !== null);
    if (rows.length === 0) return;
    const from = feed.book.mark();
    const judged = await judgeSheetsWithin(rows, feed.ranks ?? ranks, dispatch, feed.epoch);
    if (judged.kind === 'verdicts') for (const [key, verdict] of judged.verdicts) feed.verdicts.set(key, { verdict, from, epoch: judged.epoch });
  }

  /** A non-sheet entry's placement, read after `after` for the feed; settled again once it lands. */
  #place(feed: Feed, entry: EntrySession, after: number): void {
    for (const read of waitsOn(feed.book, entry, after, dispatchAs(this.#ctx.dispatch, feed.sub.channel.client))) {
      if (feed.waiting.has(read)) continue;
      feed.waiting.add(read);
      read.then(
        () => {
          feed.waiting.delete(read);
          if (this.#live(feed)) this.#settle(feed);
        },
        (error: unknown) => {
          feed.waiting.delete(read);
          if (!this.#live(feed)) return;
          this.#ctx.log(`endpoint: a channel feed could not place a session: ${(error as Error).message}`);
          feed.sub.end('unavailable');
        },
      );
    }
  }

  /**
   * Whether the member views `entry` by what was seen since `after` (a sheet row: by a verdict newer than `sheetAfter`);
   * null while that can't be said (no ranks, its read out, no such verdict).
   */
  #views(feed: Feed, entry: EntrySession, after: number, sheetAfter = after): boolean | null {
    if (feed.ranks === null) return null;
    return viewableNow(entry, feed.ranks, feed.book, after, (row) => this.#verdict(feed, row, sheetAfter));
  }

  /** The question sheet's C7: a sheet row's verdict, of an attempt begun after `after` in the epoch that stands, under current ranks; else none. */
  #verdict(feed: Feed, entry: EntrySession, after: number): boolean | null {
    if (feed.ranks?.current() !== true) return null;
    const key = verdictKey(entry);
    const taken = key === null ? undefined : feed.verdicts.get(key);
    return taken !== undefined && taken.epoch === feed.epoch.now && taken.from > after ? taken.verdict : null;
  }

  /** `#views`, and what can't be said for want of a read (not of ranks) read: the feed settled again once it lands. */
  #ranked(feed: Feed, entry: EntrySession, after: number, sheetAfter = after): boolean | null {
    const views = this.#views(feed, entry, after, sheetAfter);
    if (views === null && feed.ranks !== null) {
      if (sheetSessionOf(entry) === null) this.#place(feed, entry, after);
      else this.#want(feed, entry);
    }
    return views;
  }

  /** The question sheet's C7: a sheet row wants a verdict; an attempt is begun for every row that wants one, once this step is done. */
  #want(feed: Feed, entry: EntrySession): void {
    // what its verdict follows from, not the entry (its text stays the queue's)
    feed.wanted.set(verdictKey(entry)!, { lane: entry.lane, appSessionId: entry.appSessionId, engineSessionId: entry.engineSessionId, sheet: sheetSessionOf(entry)! });
    if (feed.judgeSoon) return;
    feed.judgeSoon = true;
    queueMicrotask(() => {
      feed.judgeSoon = false;
      this.#judge(feed);
    });
  }

  /**
   * The question sheet's C7: one attempt at the verdicts of the sheet rows that want one and the feed still holds
   * (`judgeSheets`): its verdicts kept with their epoch; spoiled by a move of the epoch, each row's count of attempts
   * spoiled in a row moved on; under ranks no longer current, nothing counted (they are read again); the feed settled again
   * either way. A row past SHEET_ATTEMPTS is held, and its next attempt waits a backoff (SHEET_BACKOFF_MS, doubling with
   * each attempt spoiled past them, to SHEET_BACKOFF_MAX_MS) whose end makes one real attempt.
   */
  #judge(feed: Feed): void {
    if (!this.#live(feed) || feed.judging || feed.backoff !== null || feed.ranks === null) return;
    const held = this.#sheetKeys(feed);
    for (const key of feed.wanted.keys()) if (!held.has(key)) feed.wanted.delete(key);
    if (feed.wanted.size === 0) return;
    const rows = [...feed.wanted];
    const past = Math.max(...rows.map(([key]) => feed.spoiled.get(key) ?? 0)) - SHEET_ATTEMPTS;
    if (past >= 0 && !feed.retry) {
      feed.backoff = setTimeout(() => {
        feed.backoff = null;
        feed.retry = true;
        this.#judge(feed);
      }, Math.min(SHEET_BACKOFF_MAX_MS, SHEET_BACKOFF_MS * 2 ** past));
      feed.backoff.unref?.();
      return;
    }
    feed.retry = false;
    feed.wanted.clear();
    feed.judging = true;
    const from = feed.book.mark();
    judgeSheets(rows.map(([, entry]) => entry), feed.ranks, dispatchAs(this.#ctx.dispatch, feed.sub.channel.client), feed.epoch).then(
      (judged) => {
        feed.judging = false;
        if (!this.#live(feed)) return;
        for (const key of feed.spoiled.keys()) if (!rows.some(([row]) => row === key)) feed.spoiled.delete(key);
        if (judged.kind === 'moved') for (const [key] of rows) feed.spoiled.set(key, (feed.spoiled.get(key) ?? 0) + 1);
        if (judged.kind === 'verdicts') {
          for (const [key, verdict] of judged.verdicts) {
            feed.verdicts.set(key, { verdict, from, epoch: judged.epoch });
            feed.spoiled.delete(key);
          }
        }
        this.#settle(feed);
      },
      (error: unknown) => {
        feed.judging = false;
        if (!this.#live(feed)) return;
        this.#ctx.log(`endpoint: a channel feed could not judge a sheet row: ${(error as Error).message}`);
        feed.sub.end('unavailable');
      },
    );
  }

  /**
   * The question sheet's C7: the condition a queued output carrying a sheet row goes on, asked at each of its sendings (the
   * subscription's `stands`): cleared in the epoch that stands, it goes, spending the clearance; else it is held while each
   * of its sheet rows is judged afresh (an attempt begun after this sending), and the settle that follows clears it to go or
   * takes it back. A clearance not spent in the turn it was granted (the transport window had no room) is let go of. So no
   * sheet row goes on a verdict older than its sending's ask.
   */
  #sendCheck(feed: Feed, pending: Pending): () => boolean {
    return () => {
      const { send } = pending;
      if (send.cleared === feed.epoch.now && feed.ranks?.current() === true) {
        send.cleared = -1;
        return true;
      }
      send.after = feed.book.mark();
      send.asked = true;
      feed.sub.hold();
      queueMicrotask(() => {
        if (this.#live(feed)) this.#settle(feed);
      });
      return true;
    };
  }

  /**
   * The feed against the rights now, in one synchronous step: the entries waiting ranked (the hidden dropped), the queued
   * output checked again (held while it can't be, taken back once it no longer stands), and once nothing waits, the next
   * output queued.
   */
  #settle(feed: Feed): void {
    const { sub } = feed;
    for (;;) {
      if (!this.#live(feed)) return;
      if (feed.pending !== null && sub.backlog === 0) feed.pending = null; // taken: the device holds it
      if (feed.ranks !== null && !feed.ranks.current()) void this.#readRanks(feed);
      if (!this.#rank(feed)) return;
      if (feed.pending !== null) {
        const pending = feed.pending;
        const stands = pending.kind === 'snapshot' ? this.#snapshotStands(feed, pending) : this.#ranked(feed, pending.change.entry, pending.after, pending.send.after);
        if (stands === null) return void sub.hold();
        if (stands) {
          if (pending.send.asked) {
            // judged afresh since its sending asked: cleared to go in this epoch, in this turn
            pending.send.asked = false;
            pending.send.cleared = feed.epoch.now;
          }
          sub.unhold();
          // a clearance is spent in the turn it is granted, or not at all: still queued (another subscription filled the
          // transport window), its next sending asks afresh
          if (sub.backlog > 0) pending.send.cleared = -1;
          return void this.#prune(feed);
        }
        if (!this.#takeBack(feed)) return;
        continue;
      }
      if (feed.ranks === null) return;
      sub.unhold();
      let queued: boolean;
      try {
        queued = this.#queueNext(feed, feed.ranks);
      } catch (error) {
        this.#ctx.log(`endpoint: a channel feed could not seal its entries' cursors: ${(error as Error).message}`);
        return void sub.end('unavailable');
      }
      if (!queued) return void this.#prune(feed);
      if (sub.backlog > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) return void sub.end('behind');
      if (sub.backlog > 0) return void this.#prune(feed); // taken later: `onRoom` settles again
    }
  }

  /**
   * Whether a queued snapshot still stands: the member views every entry it holds (the one past it too) and none of the
   * sessions its read passed by, whose entries would belong on it (null: one can't be said yet).
   */
  #snapshotStands(feed: Feed, pending: Extract<Pending, { kind: 'snapshot' }>): boolean | null {
    let stands: boolean | null = true;
    for (const entry of pending.kept) {
      const views = this.#ranked(feed, entry, pending.after, pending.send.after);
      if (views === false) return false;
      if (views === null) stands = null;
    }
    for (const session of pending.skipped) {
      const views = this.#ranked(feed, session, pending.after, pending.send.after);
      if (views === true) return false;
      if (views === null) stands = null;
    }
    return stands;
  }

  /** Each new entry not yet ranked, ranked: dropped when the member doesn't view it. False when the feed ended `behind`. */
  #rank(feed: Feed): boolean {
    if (feed.ranks !== null) {
      feed.changes = feed.changes.filter((change) => {
        if (change.ranked) return true;
        const views = this.#ranked(feed, change.entry, change.after);
        if (views === false) return false;
        if (views !== null) change.ranked = true;
        return true;
      });
    }
    const ranked = feed.changes.filter((change) => change.ranked).length;
    if (ranked > CHANGES_HELD) {
      feed.sub.end('behind');
      return false;
    }
    if (feed.changes.length - ranked > CHANGES_HELD) {
      // Past CHANGES_HELD waiting to be ranked, whether the member views any of them is unknown: none ends the feed. Those
      // are let go of, their ids kept, and read again from the journal once the snapshot is queued and nothing else is:
      // what goes of them is only what the member views. What was ranked stays queued.
      this.#ctx.log(`endpoint: a channel feed let go of ${feed.changes.length - ranked} entries waiting to be ranked; it reads them again from the journal`);
      for (const change of feed.changes) {
        if (change.ranked) continue;
        feed.letGo.add(change.entry.id);
        const key = verdictKey(change.entry);
        if (key !== null) feed.wanted.delete(key);
      }
      feed.changes = feed.changes.filter((change) => change.ranked);
      this.#trim(feed);
    }
    return true;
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
      sub.dropSnapshot(SNAPSHOT); // its `subbed`, already queued, stands: the snapshot read next replaces it
      feed.known.clear();
      feed.snapshotted = false;
    } else {
      sub.clear(); // the entry is dropped: the member no longer views its session
      feed.seq--; // and its `seq` is the next entry's
    }
    feed.pending = null;
    return true;
  }

  /** The next output, queued: the snapshot, then the first new entry the member views. False: none (or one waits on a read). */
  #queueNext(feed: Feed, ranks: SessionRanks): boolean {
    const { sub } = feed;
    while (!feed.snapshotted) {
      if (feed.stall !== null) return false; // waiting on a change of rights
      const snapshot = feed.snapshot;
      if (snapshot === null) {
        this.#readSnapshot(feed, ranks);
        return false;
      }
      if (snapshot.read === null) return false;
      const read = snapshot.read;
      // the question sheet's C7: published on a fresh verdict for each sheet row it carries, taken after this point
      const sheetRows = [...read.kept, ...read.skipped].filter((entry) => sheetSessionOf(entry) !== null);
      if (sheetRows.length > 0) {
        const publishAfter = (snapshot.publishAfter ??= feed.book.mark());
        let unsaid = false;
        for (const row of sheetRows) {
          if (this.#verdict(feed, row, publishAfter) !== null) continue;
          unsaid = true;
          this.#want(feed, row);
        }
        if (unsaid) return false;
      }
      const sheetAfter = snapshot.publishAfter ?? snapshot.after;
      const views = (entry: EntrySession) => this.#views(feed, entry, snapshot.after, sheetAfter);
      const seal = (entry: HostEntry) => this.#sealed(entry);
      feed.snapshot = null;
      const page = publish(read, HISTORY_LIMIT_MAX, views, seal);
      const kept = read.kept;
      if (page === null && feed.reads < SNAPSHOT_READS) continue; // what it read moved since: read again
      if (page === null && !feed.waited) {
        // Rights mid-churn: one more read once they change again, or none past a short wait.
        feed.waited = true;
        feed.stall = setTimeout(() => {
          feed.stall = null;
          if (!this.#live(feed)) return;
          this.#ctx.log(`endpoint: a channel feed's snapshot of ${feed.project.slice(0, 64)} moved under each of its reads and no change of rights came`);
          sub.end('unavailable');
        }, this.#ctx.settleMs ?? SNAPSHOT_SETTLE_MS);
        feed.stall.unref?.();
        return false;
      }
      if (page === null) {
        // No page it can vouch for (its `more` exact): the device opens the feed again on its backoff, as history answers.
        this.#ctx.log(`endpoint: a channel feed's snapshot of ${feed.project.slice(0, 64)} moved under each of its reads, and again after a change of rights`);
        sub.end('unavailable');
        return false;
      }
      // A snapshot again (taken back) is at the stream's place: what follows goes on from its `seq`.
      const at = { epoch: this.#epoch, seq: feed.seq };
      if (!feed.subbed) sub.subbed('snapshot', at);
      feed.subbed = true;
      feed.snapshotted = true;
      feed.reads = 0;
      feed.waited = false;
      feed.known = new Set(kept.slice(0, page.entries.length).map((entry) => entry.id));
      feed.changes = feed.changes.filter((change) => !feed.known.has(change.entry.id));
      const pending: Pending = { kind: 'snapshot', kept, skipped: read.skipped, after: snapshot.after, send: { after: sheetAfter, asked: false, cleared: feed.epoch.now } };
      feed.pending = pending;
      sub.snap(at, page, SNAPSHOT, sheetRows.length > 0 ? this.#sendCheck(feed, pending) : undefined);
      if (sub.backlog > 0) pending.send.cleared = -1; // a page waits for the device's credit: judged again at its sending
      return true;
    }
    if (feed.letGo.size > 0 || feed.catchUp !== null) {
      const catchUp = feed.catchUp;
      if (catchUp === null) {
        this.#readCatchUp(feed, ranks);
        return false;
      }
      if (catchUp.read === null) return false;
      feed.catchUp = null;
      const read = catchUp.read;
      if (read.full) {
        // It stopped one past CHANGES_HELD by the rights as each page was read: ranked again as they stand now. Still past
        // it, the member has that many waiting (`behind`, as live entries); else the rights moved under it and what it left
        // unread may hold more: read again, a few times at most.
        const viewed = read.kept.filter((entry) => this.#views(feed, entry, catchUp.after) === true).length;
        if (viewed > CHANGES_HELD) {
          sub.end('behind');
          return false;
        }
        if (++feed.catchUpReads >= SNAPSHOT_READS) {
          this.#ctx.log(`endpoint: a channel feed's read of the entries it let go of in ${feed.project.slice(0, 64)} moved under each of its reads`);
          sub.end('unavailable');
          return false;
        }
        return this.#queueNext(feed, ranks);
      }
      // Each id it read for is decided (its entry found, or no longer held): forgotten. What the member views of them,
      // ranked again as the rights stand when each goes, merged with what came since, all in the journal's arrival order;
      // nothing, when they view none.
      for (const id of catchUp.ids) feed.letGo.delete(id);
      feed.catchUpReads = 0;
      // what it could not rank (a binding let go of under the read) is ranked again as a new entry is, not forgotten
      const found = new Map([...read.kept, ...read.undecided].map((entry): [string, Change] => [entry.id, { entry, after: catchUp.after, ranked: false, deliverAfter: null }]));
      for (const change of feed.changes) if (!found.has(change.entry.id)) found.set(change.entry.id, change);
      feed.changes = [...found.values()].sort((a, b) => Number(a.entry.id) - Number(b.entry.id));
      if (!this.#rank(feed)) return false;
    }
    while (feed.changes.length > 0) {
      const change = feed.changes[0];
      if (!change.ranked) return false; // its read is out (`#rank` began it)
      change.deliverAfter ??= feed.book.mark();
      const views = this.#ranked(feed, change.entry, change.deliverAfter);
      if (views === null) return false;
      feed.changes.shift();
      if (!views) continue;
      const pending: Pending = { kind: 'change', change, after: change.deliverAfter, send: { after: change.deliverAfter, asked: false, cleared: feed.epoch.now } };
      feed.pending = pending;
      sub.ev({ epoch: this.#epoch, seq: ++feed.seq }, { entry: this.#sealed(change.entry) }, sheetSessionOf(change.entry) === null ? undefined : this.#sendCheck(feed, pending));
      if (sub.backlog > 0) pending.send.cleared = -1; // waits for the device's credit: judged again at its sending
      return true;
    }
    return false;
  }

  #sealed(entry: HostEntry): HostEntry {
    return { ...entry, id: this.#ctx.cursors.seal(entry) };
  }

  /** Lets go of the placements nothing the feed holds is ranked by; none while the snapshot's read is out. A sheet row holds none. */
  #prune(feed: Feed): void {
    if (this.#readOut(feed)) return;
    const needs: Array<readonly [string, number]> = [];
    const need = (entries: readonly EntrySession[], after: number) => {
      for (const entry of entries) if (sheetSessionOf(entry) === null && entry.lane === 'B' && isId(entry.appSessionId)) needs.push([entry.appSessionId, after]);
    };
    if (feed.snapshot?.read != null) need([...feed.snapshot.read.kept, ...feed.snapshot.read.skipped], feed.snapshot.after);
    if (feed.pending?.kind === 'snapshot') need([...feed.pending.kept, ...feed.pending.skipped], feed.pending.after);
    if (feed.pending?.kind === 'change') need([feed.pending.change.entry], feed.pending.after);
    for (const change of feed.changes) need([change.entry], change.after);
    feed.book.prune(needs);
  }
}
