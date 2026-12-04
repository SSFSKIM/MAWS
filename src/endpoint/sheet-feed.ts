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
// pages left replaced; a part sent one ends the feed `behind`), and every session is worked out again. An announcement
// is about its own session alone: it works out that session, and checks again only a queued output that names it, so
// what any other subscriber sees (whether its feed ends, and how) never depends on a sheet it does not view (N23). A
// change still waiting when its session is announced again is replaced by the latest, under its `seq`. The sessions are
// worked out in the order of their ids, so the order of what a device out of credit is told is the visible sessions'
// alone. Every message that names a sheet carries the standing check as its `stands`, asked at
// the take (sheet-handover.ts): a binding that moved with no event said, or the bindings gone unreadable while it waited,
// end the stream `behind`, and the device opens the feed again. The standing check is prepared at the opening, whatever
// the machine lists (N4), and again whenever its step answers `moved` (the subscription held meanwhile).
//
// It ends with its channel, `behind` past the backlog bound or for a part-sent snapshot that no longer holds, and
// `unavailable` when the machine cannot answer `sheet.list`, when the bindings cannot be read as the snapshot is worked
// out, or as a change of a session the device holds a summary of is; for a session the device was given nothing of,
// bindings that cannot be read end nothing and send nothing, and it is worked out again later (§P6).
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, M4): a sheet is
// judged on its record's keeper (sheet-standing.ts); a record that fell back, or holds answers not delivered, has
// something on it for its life, as `sheet.list` keeps it; and a summary names the session the conversation moved to only
// to a member who views that session's sheet (`successorsAsSeen`), saying `moved` to any other; and (M4's fix round) a
// queued summary is taken only while that still holds.
import { randomBytes } from 'node:crypto';
import { BACKLOG_BYTES } from '@shared/host/stream-catchup';
import type { SessionRanks } from './authorize';
import type { RemoteChannel } from './channels';
import { dispatchAs, type EndpointServices } from './services';
import { Deferral, standsAtTake, successorsAsSeen, VIEWED } from './sheet-handover';
import { NO_SESSION, prepareSheetStanding, unavailableWhy, type SheetStanding, type SheetVerdict } from './sheet-standing';
import type { RecordSource } from './sources';
import type { Subscription } from './subscriptions';
import { verifiedSheet, type SheetBindingSource } from './targets';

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
/**
 * What a settling is about: `ALL`, a signal that does not come from any one sheet (a change of access, a hint that a
 * binding moved, a check prepared again): what is queued is checked again and every session worked out; a session, an
 * announcement of that sheet: what is queued is checked again only where it names it; null, the stream's own room or
 * the retry: nothing new is known.
 */
const ALL = Symbol('all');
type Scope = typeof ALL | string | null;
/**
 * C8 (M4's fix round): the sessions a queued output's standing is judged on at its take: those it is of, and each
 * successor a summary of it names (`movedTo`), told only while the member viewed that sheet.
 */
const named = (sessions: readonly string[], summaries: ReadonlyArray<Summary | null | undefined>): string[] => {
  const successors = summaries.flatMap((summary) => (summary !== null && summary !== undefined && typeof summary.movedTo === 'string' ? [summary.movedTo] : []));
  return [...new Set([...sessions, ...successors])];
};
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
  /** The sessions announced since they were last worked out (and those withheld, the bindings unreadable, to work out again). */
  told: Set<string>;
  /** A signal of `ALL` since every session was last worked out: until then, every session is, not only those told. */
  full: boolean;
  /** What the device was given of each session, as taken. */
  given: Map<string, Summary>;
  pending: Pending | null;
  /** The standing check; null while it is prepared. */
  standing: SheetStanding | null;
  /** Preparations begun: only the latest one's answer is taken. */
  preparations: number;
  /** The latest preparation is out. */
  preparing: boolean;
  /** M4's fix round 2: the stream is held while records the disk moved past at a take are read again. */
  verifying?: boolean;
  /**
   * M4's fix round 3: the records a take's verification could not read: each withheld, as a session the step cannot
   * judge, until the backoff's retry works it out again (its output taken back meanwhile).
   */
  unverified: Set<string>;
  /** What is deferred, worked out again on the backoff through `#retry`. */
  deferral: Deferral;
};

const SNAPSHOT = 'sheet';
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isSession = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 64;
const count = (summary: Summary, field: string) => (typeof summary[field] === 'number' ? (summary[field] as number) : 0);
/** Something on it (N18): an open, queued, pending or hidden count above zero, or unreadable. */
const something = (summary: Summary) => summary.unreadable === true || typeof summary.movedTo === 'string' || ['open', 'queued', 'pending', 'hidden', 'notDelivered'].some((field) => count(summary, field) > 0);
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
    const feed: Feed = { sub, seq: 0, subbed: false, snapshotted: false, summaries: null, early: new Map(), told: new Set(), full: true, given: new Map(), pending: null, unverified: new Set(), standing: null, preparations: 0, preparing: false, deferral: new Deferral(() => this.#retry(feed), this.#ctx.recheckRetryMs) };
    this.#feeds.set(sub, feed);
    sub.onRoom = () => this.#settle(feed, null);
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
    for (const feed of this.#feeds.values()) this.#settle(feed, ALL);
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
        this.#settle(feed, session);
      }
    } else if (name === 'session.changed' || name === 'session.removed') {
      for (const feed of this.#feeds.values()) this.#settle(feed, ALL);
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
      if (keep) return this.#settle(feed, null);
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
    // a check prepared again for a new head is an access signal; the retry's, while the bindings could not be read, is not
    this.#settle(feed, keep ? null : ALL);
  }

  /**
   * The one retry entry point (sheet-handover.ts' `Deferral`): a check that could not be prepared is prepared again; one
   * in hand while the bindings cannot be read is prepared again keeping it (the ask loads a cold spine); else what is
   * due is worked out again.
   */
  #retry(feed: Feed): void {
    if (this.#feeds.get(feed.sub) !== feed) return;
    feed.unverified.clear(); // M4's fix round 3: each read again at its next take
    if (feed.preparing) return;
    if (feed.standing === null) return void this.#prepare(feed);
    if (!this.#ctx.bindings.ready()) return void this.#prepare(feed, true);
    this.#settle(feed, null);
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
    this.#settle(feed, ALL);
  }

  /**
   * The feed against the standing now, in one synchronous step (attention-feed.ts' `#settle`, for sheets), as far as
   * `scope` says something may have moved: a queued output is checked again only for a signal about it.
   */
  #settle(feed: Feed, scope: Scope): void {
    const { sub } = feed;
    if (scope === ALL) feed.full = true;
    for (;;) {
      if (sub.ended || feed.summaries === null) return;
      if (feed.pending !== null && sub.backlog === 0) this.#taken(feed);
      if (feed.standing === null) {
        if (feed.pending !== null) sub.hold();
        return;
      }
      if (feed.pending !== null) {
        const pending = feed.pending;
        // a signal of another sheet's says nothing of this output: it waits as it was, judged at its take
        if (scope !== ALL && (scope === null || !this.#names(pending, scope))) return;
        const verdict = this.#stands(feed, feed.standing, pending);
        if (verdict === 'moved') return this.#again(feed);
        if (verdict === 'stands') {
          if (pending.kind === 'change' && scope === pending.session) {
            const refreshed = this.#refresh(feed, feed.standing, pending);
            if (refreshed === 'moved') return this.#again(feed);
            if (refreshed === 'replaced') {
              // the latest may be larger than what it replaced: held to the bound as any output queued
              if (sub.backlog > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) return void sub.end('behind');
              if (sub.backlog === 0) continue; // taken at once: the next is due
            }
            if (refreshed !== 'withdrawn') return;
          } else return void sub.unhold();
        } else if (!this.#takeBack(feed)) return;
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
   * The queued output left: the device holds it. What stays told is what was announced after the output was worked out
   * (its construction cleared what it took in, and a replacement what it replaced): it is worked out next, against what
   * the device now holds, so an announcement heard while the output waited for credit is never lost (A3).
   */
  #taken(feed: Feed): void {
    const pending = feed.pending!;
    feed.pending = null;
    if (pending.kind === 'snapshot') {
      for (const [session, summary] of pending.sessions) feed.given.set(session, summary);
      return;
    }
    if (pending.summary === null) feed.given.delete(pending.session);
    else feed.given.set(pending.session, pending.summary);
  }

  /** Whether a queued output names `session`. */
  #names(pending: Pending, session: string): boolean {
    return pending.kind === 'snapshot' ? pending.sessions.has(session) : pending.session === session;
  }

  /**
   * A change still waiting when its session was announced again: what is due of the session now replaces it under its
   * `seq` (§P6: its latest summary, once), stays where it is the same, and is withdrawn (its `seq` given back) where
   * nothing is due now. Held to the same check as any change: a session the step cannot judge now is withdrawn and
   * worked out again, or, held by the device, ends the feed.
   */
  #refresh(feed: Feed, step: SheetStanding, pending: Extract<Pending, { kind: 'change' }>): 'kept' | 'replaced' | 'withdrawn' | 'moved' | 'ended' {
    const first = step(NO_SESSION, 'view');
    if (first.is === 'moved') return 'moved';
    const due = this.#due(feed, step, first, pending.session);
    if (due.is === 'moved' || due.is === 'ended') return due.is;
    const { sub } = feed;
    if (due.is === 'due' && due.due !== undefined) {
      feed.told.delete(pending.session);
      if (due.due === pending.summary || (due.due !== null && pending.summary !== null && same(due.due, pending.summary))) return 'kept';
      sub.clear();
      feed.pending = { kind: 'change', session: pending.session, summary: due.due };
      sub.ev({ epoch: this.#epoch, seq: feed.seq }, { session: pending.session, summary: due.due }, due.due === null ? undefined : this.#takes(feed, named([pending.session], [due.due])));
      return 'replaced';
    }
    // nothing is due of it now (or it cannot be judged): withdrawn as a change that no longer holds is
    this.#takeBack(feed);
    if (due.is === 'due') feed.told.delete(pending.session);
    return 'withdrawn';
  }

  /**
   * The condition a queued output carries to its take (`standsAtTake` over the sessions it names). M4's fix round 2:
   * where the disk moved past the service's read of one of those records, nothing is taken: the stream is held while
   * they are read again, which announces what changed (and so replaces a change that waits) before it goes on. M4's fix
   * round 3: a snapshot that waits is worked out again from the summaries read (or, part-sent, ends the feed `behind`);
   * a record that could not be read takes back what waits, its session withheld until the backoff's retry.
   */
  #takes(feed: Feed, sessions: readonly string[]): () => boolean {
    const stands = standsAtTake(() => feed.standing, sessions, VIEWED);
    return () => {
      const moved = sessions.filter((session) => this.#ctx.bindings.stale?.(session) === true);
      if (moved.length === 0) return stands();
      this.#reverify(feed, moved);
      return false;
    };
  }

  #reverify(feed: Feed, sessions: readonly string[]): void {
    if (feed.verifying === true) return;
    feed.verifying = true;
    feed.sub.hold('verify');
    const dispatch = dispatchAs(this.#ctx.dispatch, feed.sub.channel.client);
    void Promise.all(sessions.map((session) => verifiedSheet(session, dispatch).then(() => true, () => false))).then((read) => {
      feed.verifying = false;
      if (this.#feeds.get(feed.sub) !== feed || feed.sub.ended) return;
      const failed = sessions.filter((_, i) => !read[i]);
      const pending = feed.pending;
      if (failed.length > 0) {
        for (const session of failed) feed.unverified.add(session);
        if (pending !== null && !this.#takeBack(feed)) return;
        feed.deferral.defer();
      } else if (pending?.kind === 'snapshot' && sessions.some((session) => !this.#asQueued(feed, pending, session)) && !this.#takeBack(feed)) return;
      feed.sub.unhold('verify');
      this.#settle(feed, null);
    });
  }

  /**
   * M4's fix round 3: a session withheld until the retry, its own record or (the branch review) the successor its summary
   * names unread at a take: told then, the successor would be read again at once.
   */
  #unverified(feed: Feed, session: string, summary: Summary | null): boolean {
    return feed.unverified.has(session) || (summary !== null && typeof summary.movedTo === 'string' && feed.unverified.has(summary.movedTo));
  }

  /** M4's fix round 3: whether a waiting snapshot holds `session` as what is due of it now (true for one it does not name). */
  #asQueued(feed: Feed, pending: Extract<Pending, { kind: 'snapshot' }>, session: string): boolean {
    const was = pending.sessions.get(session);
    if (was === undefined || feed.standing === null) return true;
    const latest = feed.summaries?.get(session);
    return latest !== undefined && something(latest) && same(successorsAsSeen(feed.standing, latest), was);
  }

  /** Whether the queued output still holds under the standing now. */
  #stands(feed: Feed, step: SheetStanding, pending: Pending): 'stands' | 'withdrawn' | 'moved' {
    if (pending.kind === 'change' && pending.summary === null) return 'stands'; // emptying a session tells nothing
    // M4's fix round: and every successor a queued summary names, which it was told only while its sheet was viewed
    const sessions = pending.kind === 'snapshot' ? named([...pending.sessions.keys()], [...pending.sessions.values()]) : named([pending.session], [pending.summary]);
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
      if (first.is === 'unavailable') return this.#unavailable(feed, `its snapshot: ${unavailableWhy(first)}`);
      const sessions = new Map<string, Summary>();
      const deferred: string[] = [];
      for (const session of [...summaries.keys()].sort()) {
        const summary = summaries.get(session)!;
        if (!something(summary)) continue;
        if (this.#unverified(feed, session, summary)) {
          deferred.push(session); // M4's fix round 3: its record could not be read at a take: worked out again later
          continue;
        }
        const verdict = step(session, 'view');
        if (verdict.is === 'moved') return 'moved';
        if (verdict.is === 'holds') sessions.set(session, successorsAsSeen(step, summary));
        // a session whose own binding read failed is withheld, as one not viewed (only the readiness above may end the
        // snapshot, or a member who views nothing could tell a sheet from none), and worked out again as a change
        else if (verdict.is === 'unavailable') deferred.push(session);
      }
      const at = { epoch: this.#epoch, seq: 0 };
      if (!feed.subbed) sub.subbed('snapshot', at);
      feed.subbed = true;
      feed.snapshotted = true;
      feed.told = new Set(deferred); // what was announced so far is in it, but for what it withheld
      feed.full = false;
      feed.pending = { kind: 'snapshot', sessions };
      const names = named([...sessions.keys()], [...sessions.values()]);
      sub.snap(at, { sessions: [...sessions.values()] }, SNAPSHOT, names.length === 0 ? undefined : this.#takes(feed, names));
      if (deferred.length > 0) feed.deferral.defer();
      return 'queued';
    }
    let deferred = false;
    // every session after a signal of `ALL`, else those told; in the order of their ids, never the maps' (whose order a
    // sheet the device does not view can move)
    const candidates = feed.full ? new Set([...summaries.keys(), ...feed.given.keys(), ...feed.told]) : new Set(feed.told);
    for (const session of [...candidates].sort()) {
      const due = this.#due(feed, step, first, session);
      if (due.is === 'moved') return 'moved';
      if (due.is === 'ended') return 'ended';
      if (due.is === 'deferred') {
        deferred = true;
        continue;
      }
      feed.told.delete(session);
      if (due.due === undefined) continue;
      feed.pending = { kind: 'change', session, summary: due.due };
      sub.ev({ epoch: this.#epoch, seq: ++feed.seq }, { session, summary: due.due }, due.due === null ? undefined : this.#takes(feed, named([session], [due.due])));
      return 'queued';
    }
    feed.full = false;
    if (deferred) feed.deferral.defer();
    else feed.deferral.clear();
    return 'none';
  }

  /**
   * What is due of one session now: its latest summary, null, or nothing (undefined); `deferred` where the step cannot
   * judge it and the device was given nothing of it (it stays told, worked out again later); `ended` where the device
   * holds it (the feed ended `unavailable`).
   */
  #due(feed: Feed, step: SheetStanding, first: SheetVerdict, session: string): { is: 'moved' } | { is: 'ended' } | { is: 'deferred' } | { is: 'due'; due: Summary | null | undefined } {
    const latest = feed.summaries!.get(session) ?? null;
    const held = feed.given.get(session) ?? null;
    // M4's fix round 3: a record a take could not read is withheld, the device's summary of it standing, until the retry
    if (this.#unverified(feed, session, latest)) {
      feed.told.add(session);
      return { is: 'deferred' };
    }
    const verdict = first.is === 'unavailable' ? first : step(session, 'view');
    if (verdict.is === 'moved') return { is: 'moved' };
    if (verdict.is === 'unavailable') {
      if (held !== null) {
        this.#unavailable(feed, `a change of a sheet it holds: ${unavailableWhy(verdict)}`);
        return { is: 'ended' };
      }
      // a session the device was given nothing of: nothing ends and nothing is sent; it stays told, worked out later
      if (feed.told.has(session) || (latest !== null && something(latest))) {
        feed.told.add(session);
        return { is: 'deferred' };
      }
      return { is: 'due', due: undefined };
    }
    if (verdict.is !== 'holds' || latest === null) return { is: 'due', due: held === null ? undefined : null };
    const seen = successorsAsSeen(step, latest); // C8: as this member may be told it
    if (held === null) return { is: 'due', due: something(latest) ? seen : undefined };
    if (!same(seen, held)) return { is: 'due', due: seen };
    return { is: 'due', due: feed.told.has(session) && answerable(latest) ? seen : undefined };
  }

  #unavailable(feed: Feed, what: string): 'ended' {
    this.#ctx.log(`endpoint: a sheet feed ended: ${what}`);
    feed.sub.end('unavailable');
    return 'ended';
  }
}
