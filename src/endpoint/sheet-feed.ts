// The machine's `sheet` feed (the question sheet's C6.1, docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md
// §P6; the composite's §3, "Live updates"): what `sheet.changed` carries locally, a session's question sheet and its
// summary, for the sheets the member views, cut per session by the sheet's one resolver and checked again as each
// message leaves. Admitted at `list` for any member, never a `web-cards` device's (authorize.ts' `#sub`), it names no
// session and no project; it is served only on a channel where both sides listed `rl2.sheet` (`sheetListed`), and a
// `sub` of it on any other is ended `not-offered` as it opens, with nothing read.
//
// Every opening is `subbed {mode: 'snapshot', epoch: 'sheet:<this endpoint's boot>', seq: 0}` with its `snap`,
// `{sessions}`: the machine's `sheet.list` summaries with something on them (N18) that the member views. Then each change
// goes as `ev {body: {session, summary}}` at the next `seq`: for a session told since it was last given and viewed, its
// latest summary, once, however many announcements came while one waited; an announcement that leaves the summary as
// the device holds it only for a sheet with something answerable on it (an open, queued or hidden question: N23, since
// for any other it can only be the door's, which is the machine's). A session the device holds a summary of that is no
// longer viewed, or whose record went, goes as `{session, summary: null}`. A session the device holds nothing of and
// does not view is never named, and one it holds nothing of with nothing on it is not told (N18; a sheet that drains is
// still told once, to a device that holds it).
//
// How. As the attention feed: one output queued at a time and the next worked out once that one is taken; at every change
// of access and at every hint that a binding moved (`session.changed`, `session.removed`) what is queued is checked again
// now, and taken back when it no longer holds (an `ev` unqueued, its `seq` given to the next; a snapshot none of whose
// pages left replaced; a part sent one ends the feed `behind`). Every message that names a sheet carries the standing check as its `stands`, asked at
// the take (sheet-handover.ts): a binding that moved with no event said, or the bindings gone unreadable while it waited,
// end the stream `behind`, and the device opens the feed again. The standing check is prepared at the opening, whatever
// the machine lists (N4), and again whenever its step answers `moved` (the subscription held meanwhile).
//
// It ends with its channel, `behind` past the backlog bound or for a part-sent snapshot that no longer holds, and
// `unavailable` when the machine cannot answer `sheet.list`, when the bindings cannot be read as the snapshot is worked
// out, or as a change of a session the device holds a summary of is; for a session the device was given nothing of,
// bindings that cannot be read end nothing and send nothing, and it is worked out again later (§P6).
import { randomBytes } from 'node:crypto';
import { BACKLOG_BYTES } from '@shared/host/stream-catchup';
import type { SessionRanks } from './authorize';
import type { RemoteChannel } from './channels';
import { dispatchAs, type EndpointServices } from './services';
import { Deferral, standsAtTake, VIEWED } from './sheet-handover';
import { NO_SESSION, prepareSheetStanding, type SheetStanding } from './sheet-standing';
import type { RecordSource } from './sources';
import type { Subscription } from './subscriptions';
import type { SheetBindingSource } from './targets';

export type SheetFeedsContext = {
  dispatch: EndpointServices['dispatch'];
  /** The member's ranks as the head now gives them (`Authorizer.ranks`). */
  ranks(member: string): Promise<SessionRanks>;
  /** The index's bindings, read in the step of each hand-over, and sminos's records (the resolver's kind). */
  bindings: SheetBindingSource;
  records: Pick<RecordSource, 'record'>;
  /** Both sides listed `rl2.sheet` on this channel (`Endpoint.sheetListed`). */
  sheetListed(channel: RemoteChannel): boolean;
  log(line: string): void;
  /** The most a feed's queued stream may hold before it ends `behind`. */
  backlogBytes?: number;
  /** The backoff a deferred session is worked out again on (the subscriptions' re-check's). */
  recheckRetryMs?: readonly number[];
};

type Summary = Record<string, unknown> & { session: string };
type Pending = { kind: 'snapshot'; sessions: ReadonlyMap<string, Summary> } | { kind: 'change'; session: string; summary: Summary | null };

type Feed = {
  sub: Subscription;
  seq: number;
  subbed: boolean;
  snapshotted: boolean;
  /** The machine's summaries by session; null until `sheet.list` answers. */
  summaries: Map<string, Summary> | null;
  /** The announcements heard while `sheet.list` is out, the latest per session, laid over its answer. */
  early: Map<string, Summary | null>;
  /** The sessions announced since they were last worked out. */
  told: Set<string>;
  /** What the device was given of each session, as taken. */
  given: Map<string, Summary>;
  pending: Pending | null;
  /** The standing check; null while it is prepared. */
  standing: SheetStanding | null;
  /** Preparations begun: only the latest one's answer is taken. */
  preparations: number;
  /** The latest preparation is out. */
  preparing: boolean;
  /** What is deferred, worked out again on the backoff through `#retry`. */
  deferral: Deferral;
};

const SNAPSHOT = 'sheet';
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSession = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 64;
const count = (summary: Summary, field: string) => (typeof summary[field] === 'number' ? (summary[field] as number) : 0);
/** Something on it (N18): an open, queued, pending or hidden count above zero, or unreadable. */
const something = (summary: Summary) => summary.unreadable === true || ['open', 'queued', 'pending', 'hidden'].some((field) => count(summary, field) > 0);
/** Something on it a person can answer (N23): an open, queued or hidden question. */
const answerable = (summary: Summary) => ['open', 'queued', 'hidden'].some((field) => count(summary, field) > 0);
const sorted = (summary: Summary) => JSON.stringify(Object.keys(summary).sort().map((key) => [key, summary[key]]));
const same = (a: Summary, b: Summary) => sorted(a) === sorted(b);

export class SheetFeeds {
  readonly #ctx: SheetFeedsContext;
  readonly #epoch = `sheet:${randomBytes(9).toString('base64url')}`;
  readonly #feeds = new Map<Subscription, Feed>();

  constructor(ctx: SheetFeedsContext) {
    this.#ctx = ctx;
  }

  open(sub: Subscription): void {
    if (!this.#ctx.sheetListed(sub.channel)) return void sub.end('not-offered');
    const feed: Feed = { sub, seq: 0, subbed: false, snapshotted: false, summaries: null, early: new Map(), told: new Set(), given: new Map(), pending: null, standing: null, preparations: 0, preparing: false, deferral: new Deferral(() => this.#retry(feed), this.#ctx.recheckRetryMs) };
    this.#feeds.set(sub, feed);
    sub.onRoom = () => this.#settle(feed);
    void this.#prepare(feed);
    void this.#readList(feed);
  }

  close(sub: Subscription): void {
    this.#feeds.get(sub)?.deferral.clear();
    this.#feeds.delete(sub);
  }

  stop(): void {
    for (const feed of this.#feeds.values()) feed.deferral.clear();
    this.#feeds.clear();
  }

  /** A record changed, or a new head came: every feed's queued output checked again, and what is due worked out again. */
  accessChanged(): void {
    for (const feed of this.#feeds.values()) this.#settle(feed);
  }

  /** A machine event: a sheet's announcement, or a hint that a binding moved (an index record's change or removal). */
  event(owner: string, message: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || this.#feeds.size === 0) return;
    const { name, payload } = message;
    if (!isObject(payload)) return;
    if (name === 'sheet.changed' && isSession(payload.session) && (payload.summary === null || isObject(payload.summary))) {
      const session = payload.session;
      const summary = payload.summary === null ? null : ({ ...payload.summary, session } as Summary);
      for (const feed of this.#feeds.values()) {
        if (feed.summaries === null) feed.early.set(session, summary);
        else if (summary === null) feed.summaries.delete(session);
        else feed.summaries.set(session, summary);
        feed.told.add(session);
        this.#settle(feed);
      }
    } else if (name === 'session.changed' || name === 'session.removed') {
      for (const feed of this.#feeds.values()) this.#settle(feed);
    }
  }

  /**
   * The standing check, prepared (again): the ranks read, then `sheet.session` asked with no session (N4). `keep`: the
   * retry's, while the bindings cannot be read: the check in hand stays (it reads their readiness at every call) and the
   * ask is what may load the spine; one that fails is worked out again as before.
   */
  async #prepare(feed: Feed, keep = false): Promise<void> {
    const n = ++feed.preparations;
    feed.preparing = true;
    if (!keep) feed.standing = null;
    let standing: SheetStanding;
    try {
      standing = await prepareSheetStanding(feed.sub.who.member, { ranks: (member) => this.#ctx.ranks(member), dispatch: dispatchAs(this.#ctx.dispatch, feed.sub.channel.client), bindings: this.#ctx.bindings, records: this.#ctx.records });
    } catch (error) {
      if (n !== feed.preparations || this.#feeds.get(feed.sub) !== feed) return;
      feed.preparing = false;
      if (keep) return this.#settle(feed);
      // for the snapshot, and while the device holds a summary, the feed ends; else nothing is told, and it is tried again
      if (!feed.snapshotted || feed.given.size > 0 || feed.pending !== null) {
        this.#ctx.log(`endpoint: a sheet feed's standing could not be prepared: ${(error as Error).message}`);
        return void feed.sub.end('unavailable');
      }
      return feed.deferral.defer();
    }
    if (n !== feed.preparations || this.#feeds.get(feed.sub) !== feed) return;
    feed.preparing = false;
    feed.standing = standing;
    this.#settle(feed);
  }

  /**
   * The one retry entry point (sheet-handover.ts' `Deferral`): a check that could not be prepared is prepared again; one
   * in hand while the bindings cannot be read is prepared again keeping it (the ask loads a cold spine); else what is
   * due is worked out again.
   */
  #retry(feed: Feed): void {
    if (this.#feeds.get(feed.sub) !== feed || feed.preparing) return;
    if (feed.standing === null) return void this.#prepare(feed);
    if (!this.#ctx.bindings.ready()) return void this.#prepare(feed, true);
    this.#settle(feed);
  }

  async #readList(feed: Feed): Promise<void> {
    const answer = await dispatchAs(this.#ctx.dispatch, feed.sub.channel.client)('machine', 'sheet.list', {}).catch((error: unknown) => ({ ok: false as const, error: { code: 'internal', message: (error as Error).message } }));
    if (this.#feeds.get(feed.sub) !== feed) return;
    if (!answer.ok || !isObject(answer.value) || !Array.isArray(answer.value.sessions)) {
      this.#ctx.log(`endpoint: a sheet feed's snapshot could not be read: ${answer.ok ? 'not a list' : `${answer.error.code} (${answer.error.message})`}`);
      return void feed.sub.end('unavailable');
    }
    const summaries = new Map<string, Summary>();
    for (const summary of answer.value.sessions) if (isObject(summary) && isSession(summary.session)) summaries.set(summary.session, summary as Summary);
    for (const [session, summary] of feed.early) {
      if (summary === null) summaries.delete(session);
      else summaries.set(session, summary);
    }
    feed.early.clear();
    feed.summaries = summaries;
    this.#settle(feed);
  }

  /** The feed against the standing now, in one synchronous step (attention-feed.ts' `#settle`, for sheets). */
  #settle(feed: Feed): void {
    const { sub } = feed;
    for (;;) {
      if (sub.ended || feed.summaries === null) return;
      if (feed.pending !== null && sub.backlog === 0) this.#taken(feed);
      if (feed.standing === null) {
        if (feed.pending !== null) sub.hold();
        return;
      }
      if (feed.pending !== null) {
        const verdict = this.#stands(feed, feed.standing, feed.pending);
        if (verdict === 'moved') return this.#again(feed);
        if (verdict === 'stands') return void sub.unhold();
        if (!this.#takeBack(feed)) return;
      }
      sub.unhold();
      const next = this.#queueNext(feed, feed.standing);
      if (next === 'moved') return this.#again(feed);
      if (next !== 'queued') return;
      if (sub.backlog > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) return void sub.end('behind');
      if (sub.backlog > 0) return; // taken later: `onRoom` settles again
    }
  }

  /** The step answered `moved` (the ranks read under an older head): held while the check is prepared again. */
  #again(feed: Feed): void {
    feed.sub.hold();
    if (feed.standing !== null) void this.#prepare(feed);
  }

  /**
   * The queued output left: the device holds it. An announcement heard while it waited is not told again for itself: a
   * session's latest summary goes once, however many came meanwhile (one that changed it still differs from what is held).
   */
  #taken(feed: Feed): void {
    const pending = feed.pending!;
    feed.pending = null;
    if (pending.kind === 'snapshot') {
      for (const [session, summary] of pending.sessions) {
        feed.given.set(session, summary);
        feed.told.delete(session);
      }
      return;
    }
    feed.told.delete(pending.session);
    if (pending.summary === null) feed.given.delete(pending.session);
    else feed.given.set(pending.session, pending.summary);
  }

  /** Whether the queued output still holds under the standing now. */
  #stands(feed: Feed, step: SheetStanding, pending: Pending): 'stands' | 'withdrawn' | 'moved' {
    if (pending.kind === 'change' && pending.summary === null) return 'stands'; // emptying a session tells nothing
    const sessions = pending.kind === 'snapshot' ? [...pending.sessions.keys()] : [pending.session];
    let stands = true;
    for (const session of sessions) {
      const verdict = step(session, 'view');
      if (verdict.is === 'moved') return 'moved';
      if (verdict.is !== 'holds') stands = false;
    }
    return stands ? 'stands' : 'withdrawn';
  }

  /** The queued output no longer holds: taken back. False when it can't be (a part-sent snapshot): the feed ended. */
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
      feed.told.add(pending.session); // worked out again as it was due
    }
    feed.pending = null;
    return true;
  }

  /** The next output, queued: the snapshot, then one session's change. */
  #queueNext(feed: Feed, step: SheetStanding): 'queued' | 'none' | 'moved' | 'ended' {
    const { sub } = feed;
    const summaries = feed.summaries!;
    // the ranks and the bindings' readiness, before any session: alike whatever the machine lists (N4, N23)
    const first = step(NO_SESSION, 'view');
    if (first.is === 'moved') return 'moved';
    if (!feed.snapshotted) {
      if (first.is === 'unavailable') return this.#unavailable(feed, 'its snapshot');
      const sessions = new Map<string, Summary>();
      let deferred = false;
      for (const [session, summary] of summaries) {
        if (!something(summary)) continue;
        const verdict = step(session, 'view');
        if (verdict.is === 'moved') return 'moved';
        if (verdict.is === 'holds') sessions.set(session, summary);
        // a session whose own binding read failed is withheld, as one not viewed (only the readiness above may end the
        // snapshot, or a member who views nothing could tell a sheet from none), and worked out again as a change
        else if (verdict.is === 'unavailable') deferred = true;
      }
      const at = { epoch: this.#epoch, seq: 0 };
      if (!feed.subbed) sub.subbed('snapshot', at);
      feed.subbed = true;
      feed.snapshotted = true;
      feed.told.clear(); // what was announced so far is in it
      feed.pending = { kind: 'snapshot', sessions };
      const names = [...sessions.keys()];
      sub.snap(at, { sessions: [...sessions.values()] }, SNAPSHOT, names.length === 0 ? undefined : standsAtTake(() => feed.standing, names, VIEWED));
      if (deferred) feed.deferral.defer();
      return 'queued';
    }
    let deferred = false;
    for (const session of new Set([...summaries.keys(), ...feed.given.keys()])) {
      const latest = summaries.get(session) ?? null;
      const held = feed.given.get(session) ?? null;
      const verdict = first.is === 'unavailable' ? first : step(session, 'view');
      if (verdict.is === 'moved') return 'moved';
      if (verdict.is === 'unavailable') {
        if (held !== null) return this.#unavailable(feed, 'a change of a sheet it holds');
        // a session the device was given nothing of: nothing ends and nothing is sent; it stays told, worked out later
        if (feed.told.has(session) || (latest !== null && something(latest))) deferred = true;
        continue;
      }
      let due: Summary | null | undefined;
      if (verdict.is !== 'holds' || latest === null) due = held === null ? undefined : null;
      else if (held === null) due = something(latest) ? latest : undefined;
      else if (!same(latest, held)) due = latest;
      else due = feed.told.has(session) && answerable(latest) ? latest : undefined;
      feed.told.delete(session);
      if (due === undefined) continue;
      feed.pending = { kind: 'change', session, summary: due };
      sub.ev({ epoch: this.#epoch, seq: ++feed.seq }, { session, summary: due }, due === null ? undefined : standsAtTake(() => feed.standing, [session], VIEWED));
      return 'queued';
    }
    if (deferred) feed.deferral.defer();
    else feed.deferral.clear();
    return 'none';
  }

  #unavailable(feed: Feed, what: string): 'ended' {
    this.#ctx.log(`endpoint: a sheet feed ended: the index's bindings could not be read for ${what}`);
    feed.sub.end('unavailable');
    return 'ended';
  }
}
