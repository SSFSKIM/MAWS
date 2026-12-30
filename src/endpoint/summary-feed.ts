// The machine's `summaries` feed (RW10 G3, behind `rl2.summaries`; docs/protocol/session-summaries.md): what each session
// the member views says of itself (src/shared/sessions/summary.ts), so that another Mac's rows of them read as its own do.
// Its `subbed` is always a `snapshot` with every session's whole summary, `{at, sessions}`; each `ev` then has the parts
// that changed, and the sessions `gone` from the member's view, with no more said of why.
//
// It is made from what the machine's services tell anyway (`session.changed`, `session.digest`) and, for what they don't,
// one read that wakes no engine host (`session.summaries`). So a machine at rest runs nothing for it: no timer, no read,
// no frame. At work, what a person acts on (a turn's end, a failure, an agent begun, something unread) goes at once and
// then no closer together than NOW_MS; what a turn streams (its step, its last line, its context) goes for all sessions
// together no closer than STEPS_MS.
//
// Each row is judged as it goes by whose-session.ts: at the session its record names, and at the one its text is of. A
// frame that no longer stands as its turn on the channel comes is dropped whole and made again; a member who may only
// list a session is told nothing of it, nor that there is something.
import { randomBytes } from 'node:crypto';
import type { SessionRecord } from '@shared/graph/session';
import type { Reader } from '@shared/ipc/client';
import type { SessionDigest } from '@shared/ipc/schema/session';
import { SLOW_PARTS, SUMMARIES_MAX, SUMMARY_PARTS, summaryOf, type SummariesBody, type SummaryPart, type SummaryRow } from '@shared/sessions/summary';
import type { SessionRanks } from './authorize';
import { withReading } from './readers';
import { dispatchAs, type EndpointServices } from './services';
import type { Subscription } from './subscriptions';
import { recordedPlacement, type Placement } from './targets';
import { whose, type Whose } from './whose-session';

export const NOW_MS = 250;
export const STEPS_MS = 5_000;

export type SummaryFeedsContext = {
  dispatch: EndpointServices['dispatch'];
  ranks(member: string): Promise<SessionRanks>;
  /** The engine sessions sminos holds on this machine, of either lane: the ones that are listed, or were. */
  sessions?(): readonly string[];
  log(line: string): void;
  now?(): number;
  /** The suites' seam: `NOW_MS` and `STEPS_MS`. */
  paceMs?: { now: number; steps: number };
};

type Row = {
  record: SessionRecord;
  digest: SessionDigest | null;
  /** The placements of its record since its digest last moved, beside what the digest says it is of (`from`). */
  seen: Placement[];
  /** Each part as it goes on the wire. */
  parts: Record<SummaryPart, string>;
  /** Whose it is, judged under `judged` (Feed). */
  whose: { at: number; is: Whose | null };
};
/** What the device holds of each address: its parts as they went. */
type Given = Map<string, { lane: 'A' | 'B'; parts: Partial<Record<SummaryPart, string>> }>;
/** What a row that is on its way was judged by, and is again as it leaves: the row itself may be another conversation's by then. */
type Judged = { app: string; address: string; seen: Placement[]; of: Of };
/** The engine session a row's record names, and the ones its words are of. */
type Of = { named: string | null; words: string[] };
type Pending = { snapshot: boolean; from: Judged[]; given: Given; gone: string[]; steps: boolean };

type Feed = {
  sub: Subscription;
  seq: number;
  ranks: SessionRanks | null;
  /** Whose reading the rows carry: the machine's owners' together, or the member's own; null before the first ranks. */
  reader: Reader | null;
  /** The rows, by the app's own id; null until the first read answered. */
  rows: Map<string, Row> | null;
  /** Reads begun: one from before the reader changed is no answer. */
  generation: number;
  /** What is to be read: app sessions, and engine sessions no row is of. */
  asks: { sessions: Set<string>; engines: Set<string> };
  /** The engine sessions asked for that the index had no record of: asked again when one comes. */
  unknown: Set<string>;
  reading: boolean;
  /** Raised at each change of access: a row's verdict from before it is taken again. */
  judged: number;
  subbed: boolean;
  snapshotted: boolean;
  given: Given;
  pending: Pending | null;
  /** The next frame's timer, and when it is for. */
  timer: NodeJS.Timeout | null;
  due: number;
  sentAt: number;
  stepsAt: number;
  readTimer: NodeJS.Timeout | null;
  readAt: number;
  /** What was told of each session while a read is out, whose answer may be from before it. */
  since: Map<string, 'changed' | 'removed'>;
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 512;
const SNAPSHOT = 'summaries';
const PARTS_NOW = SUMMARY_PARTS.filter((part) => !SLOW_PARTS.has(part));

export class SummaryFeeds {
  readonly #ctx: SummaryFeedsContext;
  readonly #epoch = `summaries:${randomBytes(9).toString('base64url')}`;
  readonly #feeds = new Map<Subscription, Feed>();
  readonly #pace: { now: number; steps: number };

  constructor(ctx: SummaryFeedsContext) {
    this.#ctx = ctx;
    this.#pace = ctx.paceMs ?? { now: NOW_MS, steps: STEPS_MS };
  }

  open(sub: Subscription): void {
    const feed: Feed = {
      sub, seq: 0, ranks: null, reader: null, rows: null, generation: 0, asks: { sessions: new Set(), engines: new Set() }, unknown: new Set(), reading: false, judged: 0,
      subbed: false, snapshotted: false, given: new Map(), pending: null, timer: null, due: 0, sentAt: 0, stepsAt: 0, readTimer: null, readAt: 0, since: new Map(),
    };
    this.#feeds.set(sub, feed);
    sub.onRoom = () => this.#room(feed);
    void this.#readRanks(feed);
  }

  close(sub: Subscription): void {
    const feed = this.#feeds.get(sub);
    if (feed === undefined) return;
    this.#feeds.delete(sub);
    if (feed.timer !== null) clearTimeout(feed.timer);
    if (feed.readTimer !== null) clearTimeout(feed.readTimer);
  }

  stop(): void {
    for (const sub of [...this.#feeds.keys()]) this.close(sub);
  }

  /** A record of sminos's changed, or a new head came: every verdict is taken again, and sessions new here are read. */
  accessChanged(): void {
    for (const feed of this.#feeds.values()) {
      feed.judged += 1;
      if (feed.ranks !== null && !feed.ranks.current()) void this.#readRanks(feed);
      if (feed.rows === null) continue;
      this.#askNew(feed);
      this.#retell(feed);
    }
  }

  /** The member's own reading of a session changed, which the machine's services announce to nobody. */
  readerMoved(member: string, appSessionId: string): void {
    for (const feed of this.#feeds.values()) if (feed.sub.channel.member === member && feed.rows?.has(appSessionId) === true) this.#ask(feed, appSessionId);
  }

  event(owner: string, message: { name: string; payload: unknown }): void {
    if (owner !== 'machine' || this.#feeds.size === 0 || !isObject(message.payload)) return;
    const { name, payload } = message;
    if (name === 'session.digest' && isId(payload.appSessionId)) {
      for (const feed of this.#feeds.values()) {
        const row = feed.rows?.get(payload.appSessionId);
        if (row !== undefined) this.#changed(feed, row, row.record, payload as unknown as SessionDigest);
        else if (feed.reading) feed.asks.sessions.add(payload.appSessionId); // it may be of what is being read
      }
    } else if (name === 'session.changed' && isObject(payload.record) && isId(payload.record.appId)) {
      const record = payload.record as unknown as SessionRecord;
      for (const feed of this.#feeds.values()) {
        if (feed.reading) feed.since.set(record.appId, 'changed');
        const row = feed.rows?.get(record.appId);
        if (row === undefined) {
          // one the index had no record of, or had under another engine session
          if (feed.reading || (record.engineSessionId !== null && feed.unknown.delete(record.engineSessionId))) this.#ask(feed, record.appId);
          continue;
        }
        // what the services tell of a record has the owners' reading: another member's is read again
        this.#changed(feed, row, feed.reader === 'owner' ? record : (withReading(record as never, row.record as never) as unknown as SessionRecord), row.digest);
        if (feed.reader !== 'owner') this.#ask(feed, record.appId);
      }
    } else if (name === 'session.removed' && isId(payload.appSessionId)) {
      for (const feed of this.#feeds.values()) {
        if (feed.reading) feed.since.set(payload.appSessionId, 'removed');
        if (feed.rows?.delete(payload.appSessionId) === true) this.#retell(feed);
      }
    }
  }

  // ---- what is known ---------------------------------------------------------------------------------------------------

  async #readRanks(feed: Feed): Promise<void> {
    feed.ranks = null;
    const n = ++feed.generation;
    let ranks: SessionRanks;
    try {
      ranks = await this.#ctx.ranks(feed.sub.who.member);
    } catch (error) {
      if (n === feed.generation && this.#live(feed)) this.#lost(feed, 'the member’s ranks', error);
      return;
    }
    if (n !== feed.generation || !this.#live(feed)) return;
    feed.ranks = ranks;
    feed.judged += 1;
    const reader = ranks.ownsMachine() ? 'owner' : feed.sub.channel.member;
    if (reader !== feed.reader) {
      feed.reader = reader;
      feed.rows = null;
      feed.unknown.clear();
      feed.asks = { sessions: new Set(), engines: new Set(this.#ctx.sessions?.() ?? []) };
      if (!feed.reading) void this.#read(feed);
      return;
    }
    if (feed.rows === null) return;
    this.#askNew(feed);
    this.#retell(feed);
  }

  /** The sessions sminos holds that no row is of, asked for once; and the rows sminos holds no session of let go. */
  #askNew(feed: Feed): void {
    const held = new Set(this.#ctx.sessions?.() ?? []);
    const rows = feed.rows!;
    const known = new Set<string>();
    for (const [app, { record }] of rows) {
      if (record.engineSessionId !== null && held.has(record.engineSessionId)) known.add(record.engineSessionId);
      else rows.delete(app);
    }
    for (const session of feed.unknown) if (!held.has(session)) feed.unknown.delete(session);
    let news = false;
    for (const session of held) {
      if (known.has(session) || feed.unknown.has(session) || feed.asks.engines.has(session)) continue;
      feed.asks.engines.add(session);
      news = true;
    }
    if (news) this.#readSoon(feed);
  }

  #ask(feed: Feed, app: string): void {
    feed.asks.sessions.add(app);
    this.#readSoon(feed);
  }

  /** The reads of a feed go one at a time and no closer than its frames do. */
  #readSoon(feed: Feed): void {
    if (feed.reading || feed.readTimer !== null || feed.reader === null) return;
    const wait = Math.max(0, feed.readAt + this.#pace.now - this.#now());
    feed.readTimer = setTimeout(() => {
      feed.readTimer = null;
      if (this.#live(feed) && !feed.reading) void this.#read(feed);
    }, wait);
    feed.readTimer.unref?.();
  }

  async #read(feed: Feed): Promise<void> {
    const { reader, asks } = feed;
    const [sessions, engines] = [[...asks.sessions], [...asks.engines]];
    feed.asks = { sessions: new Set(), engines: new Set() };
    feed.reading = true;
    feed.since.clear();
    const answer = await dispatchAs(this.#ctx.dispatch, feed.sub.channel.client, reader!)('machine', 'session.summaries', { engines, sessions })
      .catch((error: unknown) => ({ ok: false as const, error: { code: 'internal', message: (error as Error).message } }));
    feed.reading = false;
    feed.readAt = this.#now();
    if (!this.#live(feed)) return;
    if (reader !== feed.reader) return void this.#read(feed); // it is of another's reading
    const list = answer.ok && isObject(answer.value) && Array.isArray(answer.value.sessions) ? (answer.value.sessions as Array<{ record: SessionRecord; digest: SessionDigest | null }>) : null;
    if (list === null) return this.#lost(feed, 'the sessions', answer.ok ? 'not a list' : answer.error.message);
    const first = feed.rows === null;
    const rows = (feed.rows ??= new Map<string, Row>());
    const found = new Set<string>(list.flatMap(({ record }) => (record.engineSessionId === null ? [] : [record.engineSessionId])));
    for (const session of engines) if (!found.has(session)) feed.unknown.add(session);
    const apps = new Set(list.map(({ record }) => record.appId as string));
    for (const app of sessions) if (!apps.has(app)) rows.delete(app);
    for (const { record: read, digest } of list) {
      const told = feed.since.get(read.appId);
      if (told === 'removed') continue; // since it was read
      const row = rows.get(read.appId);
      if (told === 'changed' && row === undefined) continue; // asked for again already, as it is now
      const record = told === 'changed' && row !== undefined ? row.record : read; // the row has the newer one
      // a digest told of while this was read may be the newer one (its revision only rises)
      const latest = row?.digest != null && (digest === null || row.digest.revision > digest.revision) ? row.digest : digest;
      if (row !== undefined) this.#changed(feed, row, record, latest);
      else rows.set(record.appId, { record, digest, seen: [recordedPlacement(record.appId, record)], parts: wireOf(record, digest), whose: { at: -1, is: null } });
    }
    if (feed.asks.sessions.size > 0 || feed.asks.engines.size > 0) this.#readSoon(feed);
    if (first) this.#askNew(feed);
    this.#retell(feed);
  }

  #lost(feed: Feed, what: string, error: unknown): void {
    this.#ctx.log(`endpoint: a summaries feed ended: ${what} could not be read: ${error instanceof Error ? error.message : String(error)}`);
    feed.sub.end('unavailable');
  }

  #changed(feed: Feed, row: Row, record: SessionRecord, digest: SessionDigest | null): void {
    const placement = recordedPlacement(record.appId, record);
    if (placement?.target.session !== row.seen.at(-1)?.target.session) row.seen = [...row.seen, placement];
    if (digest !== row.digest) row.seen = [row.seen.at(-1) ?? null];
    const of = JSON.stringify(ofRow(row));
    row.record = record;
    row.digest = digest;
    const another = of !== JSON.stringify(ofRow(row)); // its words are of others now: who may be told of it may be too
    row.whose.at = -1;
    const was = row.parts;
    row.parts = wireOf(record, digest);
    const moved = SUMMARY_PARTS.filter((part) => was[part] !== row.parts[part]);
    if (moved.length === 0 && !another && record.archived === false) return;
    if (this.#whose(feed, row) === null && !this.#told(feed, row)) return; // of a session they are told nothing of
    this.#due(feed, record.archived || another || moved.some((part) => !SLOW_PARTS.has(part)));
  }

  /** Whether the device holds a row that this one may be, or may have been. */
  #told(feed: Feed, { record, seen }: Row): boolean {
    return feed.given.has(record.appId) || seen.some((placement) => placement !== null && feed.given.has(placement.target.session));
  }

  // ---- what is told ----------------------------------------------------------------------------------------------------

  #whose(feed: Feed, row: Row): Whose | null {
    if (row.whose.at === feed.judged) return row.whose.is;
    const { ranks } = feed;
    if (ranks === null) return null;
    const is = row.record.archived ? null : judge(ranks, row.seen, ofRow(row));
    row.whose = { at: feed.judged, is };
    return is;
  }

  /** What the member is to be told now: the latest row of each address, and of those the ones that last did something. */
  #rows(feed: Feed): Map<string, { app: string; lane: 'A' | 'B'; row: Row }> {
    const by = new Map<string, { app: string; lane: 'A' | 'B'; row: Row }>();
    for (const [app, row] of feed.rows!) {
      const of = this.#whose(feed, row);
      if (of === null) continue;
      const other = by.get(of.address);
      if (other === undefined || other.row.record.updatedAt < row.record.updatedAt) by.set(of.address, { app, lane: of.lane, row });
    }
    if (by.size <= SUMMARIES_MAX) return by;
    return new Map([...by].sort(([, a], [, b]) => (a.row.record.updatedAt < b.row.record.updatedAt ? 1 : -1)).slice(0, SUMMARIES_MAX));
  }

  /** Something that isn't a session's own change: whose they are, or which there are. */
  #retell(feed: Feed): void {
    if (feed.pending?.snapshot === true && !feed.sub.midSnapshot) {
      feed.sub.dropSnapshot(SNAPSHOT); // made again as it stands now, under the `subbed` already queued
      feed.pending = null;
      feed.snapshotted = false;
    }
    this.#due(feed, true);
  }

  /** A frame is due: at once where the pace allows, else as soon as it does. */
  #due(feed: Feed, now: boolean): void {
    if (feed.rows === null || feed.ranks === null) return;
    const at = Math.max(feed.sentAt + this.#pace.now, now ? 0 : feed.stepsAt + this.#pace.steps);
    if (feed.timer !== null) {
      if (feed.due <= at) return;
      clearTimeout(feed.timer);
    }
    feed.due = at;
    feed.timer = setTimeout(() => {
      feed.timer = null;
      this.#send(feed);
    }, Math.max(0, at - this.#now()));
    feed.timer.unref?.();
  }

  #send(feed: Feed): void {
    const { sub } = feed;
    if (!this.#live(feed) || feed.rows === null || feed.ranks === null || feed.pending !== null) return; // `#room` sends what waits
    if (!feed.ranks.current()) return void this.#readRanks(feed);
    const now = this.#now();
    const steps = now >= feed.stepsAt + this.#pace.steps;
    const snapshot = !feed.snapshotted;
    const rows = this.#rows(feed);
    const pending: Pending = { snapshot, from: [], given: new Map(), gone: snapshot ? [] : [...feed.given.keys()].filter((address) => !rows.has(address)), steps: steps || snapshot };
    const sessions: SummaryRow[] = [];
    let later = false;
    for (const [address, { app, lane, row }] of rows) {
      const given = snapshot ? undefined : feed.given.get(address);
      const same = given?.lane === lane ? given.parts : {};
      const moved = SUMMARY_PARTS.filter((part) => same[part] !== row.parts[part]);
      if (moved.length === 0) continue;
      // a session's steps go with whatever of it goes at once, and else in their own time
      if (!steps && !moved.some((part) => !SLOW_PARTS.has(part))) {
        later = true;
        continue;
      }
      pending.from.push({ app, address, seen: row.seen, of: ofRow(row) });
      pending.given.set(address, { lane, parts: row.parts });
      sessions.push({ session: address, ...(lane === 'A' && { lane }), ...Object.fromEntries(moved.map((part) => [part, JSON.parse(row.parts[part])])) });
    }
    if (snapshot || sessions.length > 0 || pending.gone.length > 0) {
      const body: SummariesBody = { at: new Date(now).toISOString(), sessions, ...(pending.gone.length > 0 && { gone: pending.gone }) };
      feed.pending = pending;
      feed.sentAt = now;
      if (pending.steps) feed.stepsAt = now;
      if (snapshot) {
        const at = { epoch: this.#epoch, seq: 0 };
        if (!feed.subbed) sub.subbed('snapshot', at);
        feed.subbed = true;
        feed.snapshotted = true;
        sub.snap(at, body, SNAPSHOT, () => this.#stands(feed, pending));
      } else {
        sub.ev({ epoch: this.#epoch, seq: ++feed.seq }, body, () => this.#stands(feed, pending), () => this.#lapsed(feed, pending));
      }
      this.#room(feed);
    }
    if (later) this.#due(feed, false);
  }

  /** Whether each row in it may still go, and is still whose it was. That a session is gone may always be told. */
  #stands(feed: Feed, { from }: Pending): boolean {
    const { ranks } = feed;
    if (ranks === null || !ranks.current()) return false;
    return from.every(({ app, address, seen, of }) => {
      const row = feed.rows?.get(app);
      return row !== undefined && this.#whose(feed, row)?.address === address && judge(ranks, seen, of)?.address === address;
    });
  }

  /** It never left: the next one takes its number. */
  #lapsed(feed: Feed, pending: Pending): void {
    if (feed.pending !== pending) return;
    feed.pending = null;
    feed.seq -= 1;
    queueMicrotask(() => this.#live(feed) && (feed.ranks?.current() === false ? void this.#readRanks(feed) : this.#due(feed, true)));
  }

  /** The device took what was queued: it holds it now, and what came meanwhile is due. */
  #room(feed: Feed): void {
    const { pending, sub } = feed;
    if (pending === null || sub.backlog > 0 || sub.ended) return;
    feed.pending = null;
    if (pending.snapshot) feed.given.clear();
    for (const address of pending.gone) feed.given.delete(address);
    for (const [address, given] of pending.given) feed.given.set(address, given);
    const steps = this.#behind(feed);
    if (steps !== null) this.#due(feed, steps === 'now');
  }

  /** Whether what the device holds is behind: in a part that goes at once, in a step, or in nothing (null). */
  #behind(feed: Feed): 'now' | 'steps' | null {
    if (feed.rows === null || feed.ranks === null) return null;
    const rows = this.#rows(feed);
    if ([...feed.given.keys()].some((address) => !rows.has(address))) return 'now';
    let steps = false;
    for (const [address, { lane, row }] of rows) {
      const given = feed.given.get(address);
      if (given === undefined || given.lane !== lane || PARTS_NOW.some((part) => given.parts[part] !== row.parts[part])) return 'now';
      steps ||= SUMMARY_PARTS.some((part) => given.parts[part] !== row.parts[part]);
    }
    return steps ? 'steps' : null;
  }

  #live(feed: Feed): boolean {
    return this.#feeds.get(feed.sub) === feed && !feed.sub.ended;
  }

  #now(): number {
    return this.#ctx.now?.() ?? Date.now();
  }
}

const ofRow = ({ record: { engineSessionId, describes }, digest }: Row): Of => ({
  named: engineSessionId,
  words: [...new Set([...(describes === undefined ? [] : [describes as string]), ...(digest?.from ?? [])])].filter((session) => session !== engineSessionId),
});

/** Whose it is, where the member views that and every session its words are of. */
function judge(ranks: SessionRanks, seen: readonly Placement[], { named, words }: Of): Whose | null {
  const is = named === null ? null : whose(ranks, seen, { session: named }, 'view');
  return is !== null && words.every((session) => whose(ranks, seen, { session }, 'view') !== null) ? is : null;
}

function wireOf(record: SessionRecord, digest: SessionDigest | null): Record<SummaryPart, string> {
  const parts = summaryOf(record, digest);
  return Object.fromEntries(SUMMARY_PARTS.map((part) => [part, JSON.stringify(parts[part])])) as Record<SummaryPart, string>;
}
