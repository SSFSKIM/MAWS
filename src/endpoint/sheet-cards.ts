// The sheet part of a `cards` subscription (the question sheet's C6.3, docs/doperpowers/plans/2026-11-30-question-sheet-c6-3-phone.md
// §Q4; V11, V12; the composite's §6, "What it reads"): the phone names neither the view nor a feed, so its `cards` view
// of a session its member owns carries that session's sheet beside the plane's cards, as a stream of its own on the same
// subscription. It is sent only on a channel where both sides listed `rl2.sheet-cards` (`sheetCardsListed`): today's page
// would read a sheet part as an empty card set.
//
// Its session is the engine session the subscription is of: a lane A subscription's own id, a lane B one's engine session
// as authorization placed it (`sub.target.session`). Its step is the standing check (sheet-standing.ts) at ownership,
// admitting only that placement: lane A for a lane A subscription, lane B on the subscription's own app session for a
// lane B one, so after a `/clear` the old engine session's sheet is never sent on the app session's subscription.
//
// What it sends, each a `snap` at a position of its own (`epoch: 'sheet:<boot>'`, its own `seq`), the body a
// `SheetCardsBody`: one snapshot per page of the phone's cut (`sheet.cards`), keyed `sheet:<n>`, read from page 0 until one
// cut is held whole, each carrying the step at the take as its `stands`; and, under `sheet:state`, the `unavailable` state:
// with no predicate where the bindings cannot be read (nothing of any session was read: the step asked with no session),
// with the step where a read of the session's pages failed (that is something of its sheet). Before a cut is queued every
// snapshot of the part not yet begun is dropped, so only the latest waits for credit; nothing is queued before the
// subscription's `subbed`, and until then only the latest publication waits (one dropped meanwhile, none). A binding
// read that throws for this session after the readiness held sends nothing and is deferred. Whatever cannot be worked
// out now is worked out again on the subscriptions' re-check backoff (`Deferral`), each retry preparing the check
// again, so asking `sheet.session` with no session (a load trigger).
//
// At each change of access and each hint that a binding moved, what is queued is judged now: what no longer stands is
// unqueued, and where the device was already given something of the sheet the subscription ends `behind`, which the
// page answers by opening it again, authorized afresh. A step that answers `moved` (ranks read under an older head)
// unqueues what waits and is prepared again under a hold of the subscription (`hold('sheet')`, beside its access
// re-check's own), so a snapshot already begun is judged at its next page by the fresh check, not the stale one.
// The subscription is never ended `unavailable` for the sheet's sake (the page reads that as final, and today's cards
// ride on it).
//
// The question sheet's C8 (docs/doperpowers/plans/2026-12-02-question-sheet-c8-moved-conversation.md, N21): the part's
// session may keep a record stored under another session's directory. It is worked when a `sheet.changed` names its
// session as the record's storage session or as its keeper (the summary's `keeper`), and the storage session so learnt
// is kept for a later announcement that names it alone (a removal). Each page names the keeper and generation of the
// record it was read from; a cut is read under one pair (a page under another starts it over), judged on the newer of it
// and the record's now, and a page that names none is a failed read. What is queued carries that pair to its take.
//
// M4's fix round: a cut rests on its own provenance (the pair, and whether the record fell back). Read whole, it is
// checked against the record as the disk holds it (`verifiedSheet`): one the record moved past since is not queued, and
// is worked out again; at its take it goes only where the step judges that same provenance. A cut names no successor
// (an outcome's `notDelivered` keeps its disposition without the id): the phone draws none.
import { randomBytes } from 'node:crypto';
import { SHEET_WITHDRAWN, type SheetCardsBody } from '@shared/sheet/cards';
import type { SheetViewItem, SheetViewPage } from '@shared/sheet/view';
import type { SessionRanks } from './authorize';
import type { RemoteChannel } from './channels';
import { dispatchAs, type EndpointServices } from './services';
import { Deferral, successorsAsSeen } from './sheet-handover';
import { keptOfAnswer, NO_SESSION, prepareSheetStanding, sameKept, type SheetKept, type SheetStanding, type SheetVerdict } from './sheet-standing';
import type { RecordSource } from './sources';
import type { CardsParts, SessionSubscription } from './subscriptions';
import { SheetUnavailable, verifiedSheet, type SheetBindingSource } from './targets';

export type SheetCardsContext = {
  dispatch: EndpointServices['dispatch'];
  ranks(member: string): Promise<SessionRanks>;
  bindings: SheetBindingSource;
  records: Pick<RecordSource, 'record'>;
  /** Both sides listed `rl2.sheet-cards` on this channel (`Endpoint.sheetCardsListed`). */
  sheetCardsListed(channel: RemoteChannel): boolean;
  log(line: string): void;
  /** The backoff the part is worked out again on (the subscriptions' re-check's). */
  recheckRetryMs?: readonly number[];
};

/**
 * A cut's read starts over at most this many times (its pages naming another cut, or a page that adds nothing); then it
 * is deferred. Pages read forward are not counted: a cut of any length arrives.
 */
const RESTARTS_MAX = 64;
const STATE = 'sheet:state';
const UNAVAILABLE: SheetCardsBody = { sheet: { state: 'unavailable' } };

/** What the device has, or will have once what is queued is taken. */
type Last = { kind: 'cut'; bodies: SheetCardsBody[]; json: string; kept: SheetKept } | { kind: 'failed' } | { kind: 'unavailable' };

type Part = {
  sub: SessionSubscription;
  /** The engine session the part is of, and (lane B) the app session the subscription is of. */
  session: string;
  lane: 'A' | 'B';
  appSessionId: string | null;
  standing: SheetStanding | null;
  /** C8: the storage session of the record the part's session keeps, as an announcement or the record read last named it. */
  storage: string | null;
  /** C8: the pair the cut last read was read under, judged at the take of what is queued. */
  kept: SheetKept | undefined;
  preparations: number;
  preparing: boolean;
  reading: boolean;
  /** Something asked for a read while one was out: it is worked out again when that one ends. */
  again: boolean;
  last: Last | null;
  /** Every key the part queued under. */
  keys: Set<string>;
  /** What is to be queued once the subscription's `subbed` is (the latest only), and whether its run waits for it. */
  pending: { entries: ReadonlyArray<readonly [string, SheetCardsBody]>; judged: boolean; kept?: SheetKept } | null;
  waiting: boolean;
  /** The part holds the subscription while its check is prepared again (`moved`). */
  holding: boolean;
  /** M4's fix round 2: the part holds the subscription while a cut the disk moved past at its take is read again. */
  verifying: boolean;
  /** The device took a message holding something of this session's sheet. */
  given: boolean;
  seq: number;
  deferral: Deferral;
  closed: boolean;
};

/** M4's fix round: a page as the phone is given it: no successor named (the step that admits none). */
const withoutSuccessors = <T>(value: T): T => successorsAsSeen(() => ({ is: 'lost' }), value);
/**
 * C8 (the branch review): a page as this channel's phone reads it. A phone that did not list `rl2.sheet-withdrawn` is a
 * build from before C8, whose page schema is strict throughout and refuses a whole page that holds a field it does not
 * know. So it gets page 0 without `withdrawn` and, the C6 recomposition (B-F1), each pending stub without `seam` and
 * `notDelivered`. The build that lists the name is the one that reads all three.
 */
const pageFor = (channel: { capabilities: readonly string[] }, page: SheetViewPage): SheetViewPage => {
  if (channel.capabilities.includes(SHEET_WITHDRAWN)) return page;
  const { withdrawn: _withdrawn, ...older } = page;
  void _withdrawn;
  return { ...older, items: page.items.map(olderItem) };
};
/** B-F1: a pending stub as a phone from before C8 reads it: without the move's disposition. Any other item as it is. */
const olderItem = (item: SheetViewItem): SheetViewItem => {
  if (item.part !== 'stub' || item.of !== 'pending' || (item.seam === undefined && item.notDelivered === undefined)) return item;
  const { seam: _seam, notDelivered: _notDelivered, ...older } = item;
  void _seam;
  void _notDelivered;
  return older;
};
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isCount = (value: unknown, min: number): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= min;
/** A `sheet.cards` answer as the part reads it; C8: one that names no keeper is none. */
function pageOf(value: unknown): { page: SheetViewPage; unreadable: boolean; fresh: boolean; kept: SheetKept } | null {
  if (!isObject(value) || !isObject(value.page) || typeof value.unreadable !== 'boolean') return null;
  const page = value.page;
  if (typeof page.cut !== 'string' || !isCount(page.page, 0) || !isCount(page.pages, 1) || !Array.isArray(page.items)) return null;
  const kept = keptOfAnswer(value);
  if (kept === null) return null;
  // the branch review: a page the machine drew from a model it did not verify by that read is not fresh, nor is a spine's that does not say
  return { page: page as unknown as SheetViewPage, unreadable: value.unreadable, fresh: value.fresh === true, kept };
}

export class SheetCards implements CardsParts {
  readonly #ctx: SheetCardsContext;
  readonly #epoch = `sheet:${randomBytes(9).toString('base64url')}`;
  readonly #parts = new Map<SessionSubscription, Part>();

  constructor(ctx: SheetCardsContext) {
    this.#ctx = ctx;
  }

  open(sub: SessionSubscription): void {
    if (this.#parts.has(sub) || !this.#ctx.sheetCardsListed(sub.channel)) return;
    const target = sub.target;
    if (target === null || target.lane !== sub.session.lane) return;
    const part: Part = {
      sub,
      session: target.session,
      lane: target.lane,
      appSessionId: target.lane === 'B' ? sub.session.id : null,
      standing: null,
      storage: null,
      kept: undefined,
      preparations: 0,
      preparing: false,
      reading: false,
      again: false,
      last: null,
      keys: new Set(),
      pending: null,
      waiting: false,
      holding: false,
      verifying: false,
      given: false,
      seq: 0,
      deferral: new Deferral(() => void this.#prepare(part), this.#ctx.recheckRetryMs),
      closed: false,
    };
    this.#parts.set(sub, part);
    // both planes clear a stream that outgrew its backlog, which drops what the part queued: its state goes again
    sub.onCleared = () => this.#requeue(part);
    void this.#prepare(part);
  }

  close(sub: SessionSubscription): void {
    const part = this.#parts.get(sub);
    if (part === undefined) return;
    this.#parts.delete(sub);
    part.closed = true;
    part.deferral.clear();
    part.pending = null;
    this.#release(part);
    if (sub.onCleared !== null) sub.onCleared = null;
  }

  stop(): void {
    for (const sub of [...this.#parts.keys()]) this.close(sub);
  }

  accessChanged(): void {
    for (const part of this.#parts.values()) this.#recheck(part);
  }

  /** A machine event: a sheet's announcement (its session's part is read again), or a hint that a binding moved. */
  event(owner: string, message: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || this.#parts.size === 0 || !isObject(message.payload)) return;
    if (message.name === 'sheet.changed') {
      const session = message.payload.session;
      const keeper = isObject(message.payload.summary) ? message.payload.summary.keeper : undefined;
      for (const part of this.#parts.values()) {
        if (keeper === part.session && typeof session === 'string') part.storage = session;
        if (part.session === session || part.storage === session || keeper === part.session) this.#work(part);
      }
    } else if (message.name === 'session.changed' || message.name === 'session.removed') this.accessChanged();
  }

  /** The step's verdict admits this part's own placement. */
  #admits(part: Part, verdict: SheetVerdict): boolean {
    if (verdict.is !== 'holds') return false;
    return part.lane === 'A' ? verdict.lane === 'A' : verdict.lane === 'B' && verdict.appSessionId === part.appSessionId;
  }

  /**
   * The predicate a message holding something of the sheet carries: the step at the take; a take marks the device given.
   * M4's fix round 2: a cut (`kept`, its provenance) goes only where the step judges that same provenance, and only while
   * the record has not moved on the disk since the inventory read it: else the stream is held while the record is read
   * again (`#reverify`), and the cut it then gives replaces this one. The `unavailable` state of a failed read carries no
   * content and no provenance: the step's admission alone.
   */
  #stands(part: Part, kept?: SheetKept): () => boolean {
    return () => {
      if (kept !== undefined && this.#ctx.bindings.stale?.(part.session) === true) {
        this.#reverify(part);
        return false;
      }
      const verdict = part.standing?.(part.session, 'own', kept);
      const stands = verdict !== undefined && this.#admits(part, verdict) && (kept === undefined || (verdict.is === 'holds' && sameKept(verdict, kept)));
      if (stands) part.given = true;
      return stands;
    };
  }

  /** M4's fix round 2: the stream held while the record is verified on the disk; then what waits is dropped and read again. */
  #reverify(part: Part): void {
    if (part.verifying) return;
    part.verifying = true;
    part.sub.hold('verify');
    void verifiedSheet(part.session, dispatchAs(this.#ctx.dispatch, part.sub.channel.client))
      .catch(() => null)
      .then(() => {
        part.verifying = false;
        if (part.closed) return;
        this.#drop(part);
        if (!part.sub.ended) part.sub.unhold('verify');
        this.#work(part);
      });
  }

  /** The check prepared (again): the ranks, then `sheet.session` with no session, which loads a cold spine. */
  async #prepare(part: Part): Promise<void> {
    const n = ++part.preparations;
    part.preparing = true;
    let standing: SheetStanding;
    try {
      standing = await prepareSheetStanding(part.sub.who.member, { ranks: (member) => this.#ctx.ranks(member), dispatch: dispatchAs(this.#ctx.dispatch, part.sub.channel.client), bindings: this.#ctx.bindings, records: this.#ctx.records });
    } catch (error) {
      if (n !== part.preparations || part.closed) return;
      part.preparing = false;
      if (!(error instanceof SheetUnavailable)) this.#ctx.log(`endpoint: a cards subscription's sheet check could not be prepared: ${(error as Error).message}`);
      // the machine's condition, read before any session: said as the part's state, and worked out again later
      this.#unavailable(part);
      part.deferral.defer();
      return this.#release(part);
    }
    if (n !== part.preparations || part.closed) return;
    part.preparing = false;
    part.standing = standing;
    // a placement the step no longer admits is what is queued judged again; anything else is worked out as at the opening
    const verdict = standing(part.session, 'own');
    if (verdict.is === 'lost' || (verdict.is === 'holds' && !this.#admits(part, verdict))) this.#recheck(part);
    else this.#work(part);
    // judged under the fresh check, what waits goes on (or the subscription ended); unless that judging found the check
    // moved again, and prepares it once more under the same hold
    if (!part.preparing) this.#release(part);
  }

  /**
   * What the part sends now: the bindings' readiness first (alike for every session), then this session; read where the
   * step admits it in this turn, nothing where it does not.
   */
  #work(part: Part): void {
    if (part.closed || part.sub.ended) return;
    const standing = part.standing;
    if (standing === null) return; // prepared, then worked out
    const first = standing(NO_SESSION, 'own');
    if (first.is === 'moved') return this.#again(part);
    if (first.is === 'unavailable') {
      this.#unavailable(part);
      return part.deferral.defer();
    }
    const verdict = standing(part.session, 'own');
    if (verdict.is === 'moved') return this.#again(part);
    if (verdict.is === 'unavailable') return part.deferral.defer(); // this session's binding read failed: nothing said
    if (!this.#admits(part, verdict)) return; // the subscription's own re-check decides it
    // C8: the record the session has a role on, remembered for an announcement that names its storage session alone
    try {
      part.storage = this.#ctx.bindings.record?.(part.session)?.storage ?? part.storage;
    } catch {
      // read again at the next work; the verdict above stands for this one
    }
    void this.#read(part);
  }

  /**
   * The step answered `moved`: nothing waits on the stale check, which is prepared again with the subscription held, so
   * the next page of a snapshot already begun is judged by the fresh check (V11's predicate), never by the stale one.
   */
  #again(part: Part): void {
    if (part.preparing) return;
    part.standing = null;
    this.#drop(part);
    part.holding = true;
    part.sub.hold('sheet');
    void this.#prepare(part);
  }

  /** The part's hold of the subscription, if it holds it, let go. */
  #release(part: Part): void {
    if (!part.holding) return;
    part.holding = false;
    if (!part.sub.ended) part.sub.unhold('sheet');
  }

  /** What is queued, judged now: unqueued where it no longer stands, and the subscription ended where the device holds some. */
  #recheck(part: Part): void {
    if (part.closed || part.sub.ended) return;
    const standing = part.standing;
    if (standing === null) return;
    const verdict = standing(part.session, 'own');
    if (verdict.is === 'moved') return this.#again(part);
    if (this.#admits(part, verdict)) {
      if (part.last === null || part.last.kind !== 'cut') this.#work(part);
      return;
    }
    // what cannot be judged now waits as it is, judged at its take, and is worked out again (the state, or a deferral)
    if (verdict.is === 'unavailable') return this.#work(part);
    if (part.given) return void part.sub.end('behind');
    this.#drop(part);
  }

  /** Every snapshot of the part not yet begun, unqueued (and what waits for `subbed`, dropped); the device was given nothing of it. */
  #drop(part: Part): void {
    for (const key of part.keys) part.sub.dropSnapshot(key);
    part.pending = null;
    part.last = null;
  }

  /** The `unavailable` state, once, with no predicate: nothing of any session was read. */
  #unavailable(part: Part): void {
    if (part.last?.kind === 'unavailable') return;
    part.last = { kind: 'unavailable' };
    this.#queue(part, [[STATE, UNAVAILABLE]], false);
  }

  /**
   * `entries` queued once the subscription's `subbed` is, every snapshot of the part not yet begun dropped first. Before
   * it, one publication waits, the latest: a newer one replaces it, and a drop takes it.
   */
  #queue(part: Part, entries: ReadonlyArray<readonly [string, SheetCardsBody]>, judged: boolean, kept?: SheetKept): void {
    part.pending = { entries, judged, ...(kept === undefined ? {} : { kept }) };
    if (part.waiting) return;
    part.waiting = true;
    part.sub.whenSubbed(() => {
      part.waiting = false;
      const pending = part.pending;
      part.pending = null;
      if (part.closed || pending === null) return;
      for (const key of part.keys) part.sub.dropSnapshot(key);
      for (const [key, body] of pending.entries) {
        part.keys.add(key);
        part.sub.snap({ epoch: this.#epoch, seq: ++part.seq }, body, key, pending.judged ? this.#stands(part, pending.kept) : undefined);
      }
    });
  }

  /** A plane cleared what was queued: what the device is to have goes again. */
  #requeue(part: Part): void {
    const last = part.last;
    if (part.closed || last === null) return;
    if (last.kind === 'cut') this.#queue(part, last.bodies.map((body, n) => [`sheet:${n}`, body] as const), true, last.kept);
    else this.#queue(part, [[STATE, UNAVAILABLE]], last.kind === 'failed');
  }

  /** The session's pages read whole and queued where they differ from what the device is to have. One read at a time. */
  async #read(part: Part): Promise<void> {
    if (part.reading) {
      part.again = true;
      return;
    }
    part.reading = true;
    part.again = false;
    let read: { bodies: SheetCardsBody[]; kept: SheetKept } | 'failed' | 'judge' | 'deferred';
    try {
      read = await this.#readCut(part);
    } finally {
      part.reading = false;
    }
    if (typeof read === 'object') part.kept = read.kept;
    const cut = typeof read === 'object' ? read.bodies : read;
    if (part.closed || part.sub.ended) return;
    if (cut === 'failed') {
      // a read of this session's sheet failed: said under the step, as a page would be, and worked out again later
      part.last = { kind: 'failed' };
      this.#queue(part, [[STATE, UNAVAILABLE]], true);
      part.deferral.defer();
    } else if (cut === 'deferred') part.deferral.defer();
    else if (cut !== 'judge') {
      part.deferral.clear();
      const json = JSON.stringify(cut);
      // a cut whose provenance moved goes again, the same bodies or not: what waits is taken on its own provenance
      if (part.last?.kind !== 'cut' || part.last.json !== json || !sameKept(part.last.kept, part.kept!)) {
        part.last = { kind: 'cut', bodies: cut, json, kept: part.kept! };
        this.#queue(part, cut.map((body, n) => [`sheet:${n}`, body] as const), true, part.kept);
      }
    }
    if (part.again || cut === 'judge') {
      part.again = false;
      this.#work(part);
    }
  }

  /**
   * Pages from 0 until every page of one cut is held, each asked only where the step admits it as it is dispatched, and
   * (C8) every page read under one pair, which the step admits.
   */
  async #readCut(part: Part): Promise<{ bodies: SheetCardsBody[]; kept: SheetKept } | 'failed' | 'judge' | 'deferred'> {
    const dispatch = dispatchAs(this.#ctx.dispatch, part.sub.channel.client);
    let cut: string | null = null;
    let kept: SheetKept | null = null;
    const got = new Map<number, { page: SheetViewPage; unreadable: boolean }>();
    // the cut is fresh only where every page of it was (the branch review): its pages say it alike
    let fresh = true;
    let page = 0;
    for (let restarts = 0; restarts <= RESTARTS_MAX; ) {
      const standing = part.standing;
      if (standing === null || !this.#admits(part, standing(part.session, 'own'))) return 'judge';
      let answer: { page: SheetViewPage; unreadable: boolean; fresh: boolean; kept: SheetKept } | null;
      try {
        const response = await dispatch('machine', 'sheet.cards', { session: part.session, page });
        answer = response.ok ? pageOf(response.value) : null;
        if (!response.ok) this.#ctx.log(`endpoint: a cards subscription's sheet was not read: ${response.error.code}`);
      } catch (error) {
        this.#ctx.log(`endpoint: a cards subscription's sheet was not read: ${(error as Error).message}`);
        answer = null;
      }
      if (part.closed) return 'judge';
      if (answer === null) return 'failed';
      // C8: a page read under a keeper the step does not admit (the record's moved past what the inventory held) is not
      // kept, and worked out again later, by when the subscription's own re-check has judged the keeper change; a page of
      // the record under another keeper than the cut's is another cut
      const judged = standing(part.session, 'own', answer.kept);
      if (!this.#admits(part, judged) || judged.is !== 'holds' || !sameKept(judged, answer.kept)) return 'deferred';
      const read = answer.page;
      if (read.cut !== cut || kept === null || kept.keeper !== answer.kept.keeper || kept.keeperGen !== answer.kept.keeperGen) {
        kept = answer.kept;
        // another cut: what was held of the last is of no use, and a page past 0 of it starts the read over
        if (got.size > 0) restarts += 1;
        got.clear();
        fresh = true;
        if (read.page !== 0) {
          cut = null;
          page = 0;
          restarts += 1;
          continue;
        }
        cut = read.cut;
      }
      if (read.page < read.pages && !got.has(read.page)) {
        got.set(read.page, { page: pageFor(part.sub.channel, read), unreadable: answer.unreadable });
        fresh &&= answer.fresh;
      } else restarts += 1; // a page that adds nothing
      if (got.size === read.pages) {
        // M4's fix round: the cut, as the record still is on the disk; else worked out again
        try {
          if (!sameKept(await verifiedSheet(part.session, dispatch), kept!)) return 'deferred';
        } catch (error) {
          if (!(error instanceof SheetUnavailable)) throw error;
          this.#ctx.log(`endpoint: a cards subscription's sheet was not verified: ${error.message}`);
          return 'failed';
        }
        if (part.closed) return 'judge';
        return { bodies: [...got.keys()].sort((a, b) => a - b).map((n) => ({ sheet: { state: 'page' as const, ...withoutSuccessors(got.get(n)!), fresh } })), kept: kept! };
      }
      page = 0;
      while (got.has(page)) page += 1;
    }
    this.#ctx.log(`endpoint: a cards subscription's sheet kept changing while it was read: worked out again later`);
    return 'deferred';
  }
}
