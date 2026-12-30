// Feeds (P5 O7 M4, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, §R): a device's subscription to a machine's
// events that carry no session cursor. `git.changed`, `files.changed` and `scm.remote.output` are the spine's events
// (owner `machine`), which lane B's plane drops, so a remote pane's diff, file tree and push output follow the machine
// through a session's `checkout` feed.
//
// Every opening is `subbed {mode: 'snapshot', epoch: 'checkout:<this endpoint's boot>', seq: 0}` with nothing to snap,
// whatever cursor the device sent: the feed keeps nothing to replay, and the device, which dedups by `(epoch, seq)`,
// reads a reconnect as a fresh start (its watches replayed or invalidated, src/main/sessions/watch-replay.ts's rules).
// Each later event is `ev {body: {name, payload}}` at the next `seq`: every `files.changed` and `scm.remote.output` naming
// the session, and every `git.changed` whose `repoRoot` lies in the session's checkout bounds, as the `checkout` target
// rule reads them (targets.ts), so the device hears every repository it may watch and no other. Each `session.changed`
// of the session is carried too (O5's landing audit): the record says when the session runs again (its holder `self`, a
// new engine session), which is how a device holding no live stream of it learns so without placing it on the engine
// host or reporting interest, either of which keeps a parked host from parking. The bounds are read at the opening and
// again at each `session.changed` of the session (its roots may move). While a read is out the bounds
// are unknown: a `git.changed` waits for the latest read's answer, the latest per repository, and is sent only if the
// new bounds take it, so a root's change neither leaks the old repository's changes nor drops the new one's (fix wave 1).
// 2026-11-06 (the home-root rule, targets.ts' CheckoutBounds): a `files.changed` under a root the rule dropped (a home of
// the machine, or above it) and within none of the session's roots is not carried, as the files service refuses its path
// to a remote reader, nor an `scm.remote.output` of a session whose checkout is a home's; both are held while the bounds
// are read, as a `git.changed` is, and delivered only against bounds that were read (`reached`).
//
// A feed lives with its channel and its access (the table re-checks it as any subscription), and ends `behind` when the
// device leaves more than its backlog unread: the device opens it again, as after a reconnect.
//
// P5 O7 M6: the machine's `attention` feed is this plane's too, run by attention-feed.ts: it names no session, and cuts
// what it carries to the member's sessions at every change of access the table tells this plane of.
//
// P5 O7 M5a: so is the machine's `artifacts` feed, run by artifacts-feed.ts (artifact and library changes, cut by the
// `artifact` rule), and a session's `checkout` feed carries its `session.capabilitiesChanged` (O5's tools on it), as it
// carries `session.changed`. P5 O7 M5c: the `artifacts` feed carries O4's surfaces' events (artifacts-feed.ts).
//
// P5 O17 M9a: so is a session's `browser.inventory` feed, run by inventory-feed.ts (the agent's tabs on the session).
//
// P5 O8 M7b: so is the machine's `channel` feed, run by channel-feed.ts (a project's to-human entries, cut per entry).
//
// P5 O8 M6a (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, Interfaces §P; the architect's ruling 3): a
// `session.changed` the spine emits carries the owners' reading (pinned, last seen, unread), which goes as it is only to
// a feed whose member is one of the machine's owners. Any other member's carries their own, read again for them from the
// spine (`session.get` as their reader), or none where they have no row; a feed's changes go in the order they came.
// A member's own update takes no spine change, so `readerMoved` tells each feed of that member's on the session (their
// other devices, and the one that asked) the record as they read it now, and nobody else's. Fix wave: a change goes to
// an owner as it is only in a step where the head that made them one still stands (else the owners are read again,
// once, and then it is the member's own); the changes waiting to be told count in the feed's backlog (past it, the feed
// ends `behind`), and one whose feed closed or ended asks the machine nothing.
//
// 2026-12-23 (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md, Binding 5): a terminal session's
// `checkout` feed, opened by the id the machine's index keeps its record under, carries the same, and the engine host's
// `fs.tasksChanged` of the session's own list, which a session MAWS runs hears on its own stream.
//
// RW6 (`rl2.stated`; docs/doperpowers/specs/2026-12-27-rw6-operations-design.md, "What a machine states about a
// session"): to a device that lists it too, a session's `checkout` feed says `session.stated` as it opens and whenever
// that changes: the member's `standing` on the session (standing.ts), null where it can't be told; and of an app session
// `conversation`, where it stands as its transcript shows it, for a reader with no stream of it (a session nothing runs).
// One that has a stream takes the stream's, which comes in order with the rows; the two flows have no order between them.
//
// RW10 G3: so is the machine's `summaries` feed, run by summary-feed.ts (what each session the member views says of itself).
//
// RW10 G7 (`rl2.fates`; docs/doperpowers/specs/2026-12-30-rw10-g7-message-fate-design.md): to a device that lists it too, a
// session's `checkout` feed says `session.fatesChanged` when what is known of the messages it sent moved, to the session's
// owner alone, and once to one who stops being an owner; the device reads `session.fates`.
//
// The question sheet's C6.1 (docs/doperpowers/plans/2026-11-28-question-sheet-c6-1-endpoint.md §P6): so is the machine's
// `sheet` feed, run by sheet-feed.ts (the sheets the member views, cut by the sheet's resolver), served only where both
// sides listed `rl2.sheet`; and the `attention` feed's sheet items are admitted by the same resolver (§P7).
import { randomBytes } from 'node:crypto';
import { sanitiseListId } from '@shared/engine/task-list';
import { BACKLOG_BYTES } from '@shared/host/stream-catchup';
import { ConversationPointSchema, UNSAID, type ConversationPoint } from '@shared/sessions/point';
import type { SessionStated, Standing } from '@shared/sessions/stated';
import type { ArtifactRanks } from './artifacts';
import { ArtifactsFeeds, type ArtifactsFeedsContext } from './artifacts-feed';
import { AttentionFeeds, type AttentionFeedsContext } from './attention-feed';
import { ChannelFeeds, type ChannelFeedsContext } from './channel-feed';
import { FolderFeeds, type FolderFeedsContext } from './folder-feed';
import { InventoryFeeds, type InventoryFeedsContext } from './inventory-feed';
import type { RemoteChannel } from './channels';
import { describedBy, recordStep } from './earlier';
import { readerOf, withReading } from './readers';
import { dispatchAs, type EndpointServices } from './services';
import type { MachineSaysFeeds } from './machine-says';
import { SheetFeeds } from './sheet-feed';
import { SummaryFeeds, type SummaryFeedsContext } from './summary-feed';
import { NO_RECORDS, type RecordSource } from './sources';
import { namesSession, type Plane, type SessionSubscription, type Subscription } from './subscriptions';
import { NO_SHEET_BINDINGS, withinBounds, type Bounds, type CheckoutBounds, type Placement, type SheetBindingSource } from './targets';

export type PlaneFeedsContext = {
  dispatch: EndpointServices['dispatch'];
  bounds: CheckoutBounds;
  /** The member's ranks on the machine's sessions, for the `attention` and `artifacts` feeds' cuts (P5 O7 M6, M5a). */
  ranks: AttentionFeedsContext['ranks'];
  terminalCoverage?: AttentionFeedsContext['terminalCoverage'];
  /** RW10 X8 (earlier.ts): for the `attention` feeds, and what a session's record says. */
  ended?: AttentionFeedsContext['ended'];
  /** The `artifact` rule's placements, per channel (P5 O7 M5a). */
  artifacts: ArtifactRanks;
  /** P5 O7 M5c: the leases each channel holds (the `artifacts` feed's watch updates). */
  leases: ArtifactsFeedsContext['leases'];
  /** P5 O17 M9a: the machine's agent browser (the `browser.inventory` feed's inventories), null before the endpoint starts. */
  browser: InventoryFeedsContext['browser'];
  /** P5 O8 M7b: the cursors the `channel` feed's entries go under. */
  cursors: ChannelFeedsContext['cursors'];
  /**
   * P5 O8 M6a: the machine's owners as the head gives them now, whose reading the spine's records carry, and whether that
   * head (and its certificates) still stands; absent, none (each feed's member is read as their own, so no record goes
   * with the owners' reading).
   */
  owners?(): OwnersRead;
  log(line: string): void;
  /** The most a feed's unread stream may hold before it ends `behind`. */
  backlogBytes?: number;
  /**
   * The question sheet's C6.1: whether both sides listed `rl2.sheet` on a channel (`Endpoint.sheetListed`), the index's
   * bindings and sminos's records (the sheet's resolver), and the backoff a withheld sheet is worked out again on;
   * absent, no channel listed it, and the index binds nothing.
   */
  sheetListed?(channel: RemoteChannel): boolean;
  /** RW9 F1: who may ask for a folder, and this machine's ref (the `folder` feed); absent, nobody. */
  folderAsker?: FolderFeedsContext['folderAsker'];
  machine?: FolderFeedsContext['machine'];
  /** RW10 G3: the engine sessions sminos holds here, for the `summaries` feed. */
  sessions?: SummaryFeedsContext['sessions'];
  summariesPaceMs?: SummaryFeedsContext['paceMs'];
  /** RW11 H1: the `machine` feed's keeper; absent, none is served. */
  says?: MachineSaysFeeds;
  bindings?: SheetBindingSource;
  records?: Pick<RecordSource, 'record'>;
  recheckRetryMs?: readonly number[];
  /** RW10 G7: whether both sides listed `rl2.fates` on a channel; absent, nobody is told of a message's fate. */
  fatesListed?(channel: RemoteChannel): boolean;
  /** RW6: whether both sides listed `rl2.stated` on a channel, and the standing of a feed's member on its session; absent, nothing is stated. */
  stated?: { waits?(): boolean; listed(channel: RemoteChannel): boolean; standing(sub: Subscription): Promise<Standing | null> };
};

/** How many repositories' latest `git.changed` a feed holds while its bounds are read. */
export const HELD_REPOSITORIES = 64;
/** How many `files.changed` a feed holds until its first bounds are read (the latest ones). */
export const HELD_FILE_CHANGES = 256;

type Open = {
  sub: SessionSubscription;
  seq: number;
  /** The session's checkout bounds; null while a read of them is out. */
  bounds: readonly string[] | null;
  /** Each repository's latest `git.changed`, held while the bounds are read. */
  held: Map<string, unknown>;
  /**
   * 2026-11-06: the bounds a file's change and an scm run's output are read against; null while a read of them is out,
   * or the last one couldn't read them (until the next read answers: never delivered against none).
   */
  files: Bounds | null;
  /** The `files.changed` and `scm.remote.output` held while `files` is null, in order (the latest HELD_FILE_CHANGES). */
  heldFiles: { name: string; payload: Record<string, unknown> }[];
  /** Reads of the bounds begun: only the latest one's answer is taken. */
  reads: number;
  /** RW10 G7: the engine session the session's record named last, which is the one the machine follows; absent until it was read. */
  engine?: unknown;
  /** P5 O8 M6a: the feed's records being told, one after another (each as its member reads it). */
  told: Promise<void>;
  /** The bytes of those still waiting to be told, which count in the feed's backlog. */
  telling: number;
  /** RW6: `session.stated`: what was read of it (`said`) and as last sent, and the reads of its two halves. */
  stated: { said: Partial<Pick<SessionStated, 'standing' | 'conversation'>>; last: string; standing: Turn; point: Turn; tries: number; retry?: NodeJS.Timeout };
  /** RW10 G7: whether the member was the session's owner as last judged, whether the machine follows what became of its messages for this feed, and whether a change is still to be told. */
  fates: Turn & { owner: boolean; on: boolean; owed: boolean };
};

/** RW6: a read of one thing, one at a time: whether one is under way, and whether it was asked for again meanwhile. */
type Turn = { working: boolean; again: boolean };
/** RW6: a conversation that couldn't be said is read again after each of these: its engine host closes its file as it exits. */
const POINT_RETRY_MS: readonly number[] = [1000, 5000];

type Changed = { record: Record<string, unknown>; cause?: unknown; revision?: unknown };
/** The machine's owners read under a head, and whether that head still stands (synchronously). */
export type OwnersRead = { owners: Promise<readonly string[]>; stands(): boolean };
const NO_OWNERS: OwnersRead = { owners: Promise.resolve([]), stands: () => true };
/** What a member's own notice is counted as in its feed's backlog while it waits: about a record (its read is yet to come). */
const NOTICE_BYTES = 1024;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
/**
 * 2026-11-06 (the home-root rule): whether a file's change, or an scm run's output, reaches a remote reader. A file's
 * path within the session's roots does; one under a root the rule dropped (a home, or above it) and in no root doesn't,
 * as the files service refuses it to them; any other is as before (a delivered file's, a watch's elsewhere). The path is
 * compared as named, which is canonical up to its last name: the machine's watches name a change under the watched
 * directory's confirmed realpath (src/services/files/watch.ts, `join(entry.real, name)`), the only `files.changed` its
 * services emit. An scm run's output reaches them unless the session's checkout is a home's (scm.ts' rule, the same).
 */
const reached = (bounds: Bounds, name: string, payload: Record<string, unknown>): boolean =>
  name === 'scm.remote.output' ? !bounds.checkoutCovers : typeof payload.path === 'string' && (withinBounds(bounds.roots, payload.path) || !withinBounds(bounds.dropped, payload.path));

export class PlaneFeeds implements Plane {
  readonly #ctx: PlaneFeedsContext;
  /** The epoch of every `checkout` feed this endpoint opens: a restarted endpoint's feeds begin again. */
  readonly #epoch = `checkout:${randomBytes(9).toString('base64url')}`;
  readonly #open = new Map<Subscription, Open>();
  readonly #attention: AttentionFeeds;
  readonly #artifacts: ArtifactsFeeds;
  readonly #inventory: InventoryFeeds;
  readonly #channel: ChannelFeeds;
  readonly #sheet: SheetFeeds;
  readonly #folder: FolderFeeds;
  readonly #summaries: SummaryFeeds;
  readonly #says: MachineSaysFeeds | undefined;
  /** P5 O8 M6a: the index's revision the latest `session.changed` carried, which a member's own update doesn't move. */
  #revision = 0;

  constructor(ctx: PlaneFeedsContext) {
    this.#ctx = ctx;
    // the question sheet's C6.1: the sheet's resolver, one each, for both feeds that carry a sheet
    const sheet = { sheetListed: (channel: RemoteChannel) => ctx.sheetListed?.(channel) === true, bindings: ctx.bindings ?? NO_SHEET_BINDINGS, records: ctx.records ?? NO_RECORDS, recheckRetryMs: ctx.recheckRetryMs };
    this.#attention = new AttentionFeeds({ terminalCoverage: ctx.terminalCoverage, dispatch: ctx.dispatch, ranks: ctx.ranks, ended: ctx.ended, log: ctx.log, backlogBytes: ctx.backlogBytes, ...sheet });
    this.#sheet = new SheetFeeds({ dispatch: ctx.dispatch, ranks: ctx.ranks, log: ctx.log, backlogBytes: ctx.backlogBytes, ...sheet });
    this.#artifacts = new ArtifactsFeeds({ dispatch: ctx.dispatch, ranks: ctx.ranks, artifacts: ctx.artifacts, leases: ctx.leases, log: ctx.log, backlogBytes: ctx.backlogBytes });
    this.#inventory = new InventoryFeeds({ browser: ctx.browser, backlogBytes: ctx.backlogBytes });
    this.#says = ctx.says;
    this.#folder = new FolderFeeds({ folderAsker: ctx.folderAsker, machine: ctx.machine, backlogBytes: ctx.backlogBytes });
    this.#summaries = new SummaryFeeds({ dispatch: ctx.dispatch, ranks: ctx.ranks, sessions: ctx.sessions, log: ctx.log, paceMs: ctx.summariesPaceMs });
    this.#channel = new ChannelFeeds({ dispatch: ctx.dispatch, ranks: ctx.ranks, cursors: ctx.cursors, log: ctx.log, backlogBytes: ctx.backlogBytes });
  }

  open(sub: Subscription): void {
    if (sub.message.feed === 'artifacts') return this.#artifacts.open(sub);
    if (sub.message.feed === 'channel') return this.#channel.open(sub);
    if (sub.message.feed === 'browser.inventory' && namesSession(sub)) return this.#inventory.open(sub);
    if (sub.message.feed === 'sheet') return this.#sheet.open(sub);
    if (sub.message.feed === 'folder') return this.#folder.open(sub);
    if (sub.message.feed === 'summaries') return this.#summaries.open(sub);
    if (sub.message.feed === 'machine') return this.#says === undefined ? sub.end('unavailable') : this.#says.open(sub);
    if (sub.message.feed === 'attention' || !namesSession(sub)) return this.#attention.open(sub);
    const open: Open = { sub, seq: 0, bounds: null, held: new Map(), files: null, heldFiles: [], reads: 0, told: Promise.resolve(), telling: 0, stated: { said: {}, last: '', standing: { working: false, again: false }, point: { working: false, again: false }, tries: 0 }, fates: { working: false, again: false, owner: false, on: false, owed: false } };
    this.#open.set(sub, open);
    sub.subbed('snapshot', { epoch: this.#epoch, seq: 0 });
    void this.#readBounds(open, null);
    this.#state(open);
  }

  close(sub: Subscription): void {
    const open = this.#open.get(sub);
    this.#open.delete(sub);
    if (open?.fates.on === true) void this.#askFates(open, false);
    this.#attention.close(sub);
    this.#artifacts.close(sub);
    this.#inventory.close(sub);
    this.#channel.close(sub);
    this.#sheet.close(sub);
    this.#folder.close(sub);
    this.#summaries.close(sub);
    this.#says?.close(sub);
  }

  stop(): void {
    this.#open.clear();
    this.#attention.stop();
    this.#artifacts.stop();
    this.#inventory.stop();
    this.#channel.stop();
    this.#sheet.stop();
    this.#folder.stop();
    this.#summaries.stop();
  }

  /** P5 O7 M5c: the members' rights were read again (a `caps` refresh): the `artifacts` feeds' ranks read again. */
  rightsMoved(): void {
    this.#artifacts.rightsMoved();
    this.#says?.accessMoved();
  }

  /** A record changed or a new head came (P5 O7 M6): the machine feeds' cuts, worked out again. */
  accessChanged(): void {
    this.#attention.accessChanged();
    this.#artifacts.accessChanged();
    this.#channel.accessChanged();
    this.#sheet.accessChanged();
    this.#folder.accessChanged();
    this.#summaries.accessChanged();
    this.#says?.recordOrHeadMoved();
    this.standingsMoved();
  }

  coverageChanged(): void {
    this.#attention.coverageChanged();
  }

  /** RW6: something a standing rests on may have changed. */
  standingsMoved(): void {
    for (const open of this.#open.values()) {
      this.#readStanding(open);
      this.#followFates(open);
    }
  }

  regranted(sub: Subscription): void {
    const open = this.#open.get(sub);
    if (open === undefined) return;
    this.#state(open);
    this.#followFates(open);
  }

  /** RW6: reads the session's standing and conversation again, each by itself, and states what changed. */
  #state(open: Open): void {
    open.stated.tries = 0;
    clearTimeout(open.stated.retry);
    this.#readStanding(open);
    this.#readPoint(open);
  }

  /** Read again whenever something moved meanwhile; what is no longer "yours" is stated without waiting for that. */
  #readStanding(open: Open): void {
    const { stated } = this.#ctx;
    if (stated === undefined || !stated.listed(open.sub.channel)) return;
    const { standing } = open.stated;
    void this.#latest(open, standing, async () => {
      const value = await stated.standing(open.sub).catch(this.#untold(open, 'the standing'));
      if (standing.again && value?.yours === true) return;
      open.stated.said = { ...open.stated.said, standing: value };
      this.#sayStated(open);
    });
  }

  /** Of an app session alone. One that can't be said yet is asked for again: the engine host may be reading the last of it. */
  #readPoint(open: Open): void {
    const { sub, stated } = open;
    if (sub.target?.lane !== 'B' || this.#ctx.stated?.listed(sub.channel) !== true) return;
    void this.#latest(open, stated.point, async () => {
      const value = await this.#point(sub.session!.id).catch(this.#untold(open, 'the conversation'));
      if (stated.point.again) return;
      stated.said = { ...stated.said, conversation: value ?? UNSAID };
      if (stated.said.standing !== undefined) this.#sayStated(open);
      const wait = (value?.name ?? null) === null ? POINT_RETRY_MS[stated.tries++] : undefined;
      if (wait === undefined) return;
      stated.retry = setTimeout(() => this.#readPoint(open), wait);
      stated.retry.unref();
    });
  }

  /**
   * RW10 G7: the machine follows what became of the session's messages for a feed whose member owns the session, and each
   * change is told only while they do. One is told as the following begins, for what changed before it, and one as the
   * member stops being an owner: the device reads again and is refused, so that nothing only an owner may know stays on
   * its screen. The machine follows by the app session's id, so an engine session the session has gone on to is told
   * nothing of, and what is owed waits, until the feed is granted on it (`regranted`).
   */
  #followFates(open: Open, changed = false): void {
    const { sub, fates } = open;
    if (this.#ctx.fatesListed?.(sub.channel) !== true) return;
    fates.owed ||= changed;
    void this.#latest(open, fates, async () => {
      const ranks = await this.#ctx.ranks(sub.channel.member);
      if (!ranks.current()) return; // a head has moved: asked again as it is told
      const judged = sub.target?.session;
      const placed = () => judged !== undefined && sub.target?.session === judged && open.engine === judged;
      if (!placed()) return void (fates.owed = true);
      const owns = () => placed() && ranks.owns?.({ target: sub.target } as Placement) === true;
      const tell = (stands?: () => boolean) => this.#send(open, 'session.fatesChanged', { appSessionId: sub.session.id }, stands, () => this.#followFates(open, true));
      const owner = owns();
      if (fates.owner && !owner) tell(); // they may view the session still, or the feed would have ended
      fates.owner = owner;
      if (owner !== fates.on) {
        fates.on = fates.owed = owner; // before the ask: another feed of the session letting go meanwhile goes by it
        if (!(await this.#askFates(open, owner))) return void (fates.on = !owner);
        if (owner && !this.#live(open)) return void this.#askFates(open, false); // closed meanwhile
      }
      if (!fates.on || !fates.owed) return;
      fates.owed = false;
      tell(owns);
    }).catch(this.#untold(open, 'what became of the messages'));
  }

  /** Asked as the channel's client, for whom the machine counts a session once: let go with the last of its feeds on it. */
  async #askFates({ sub }: Open, on: boolean): Promise<boolean> {
    if (!on) for (const other of this.#open.values()) if (other.sub !== sub && other.fates.on && other.sub.channel === sub.channel && other.sub.session.id === sub.session.id) return true;
    const answer = await dispatchAs(this.#ctx.dispatch, sub.channel.client)('machine', 'session.fates.follow', { appSessionId: sub.session.id, on }).catch(() => null);
    return answer?.ok === true;
  }

  /** `run` once more after the run under way, however often it was asked for meanwhile. */
  async #latest(open: Open, turn: Turn, run: () => Promise<void>): Promise<void> {
    turn.again = true;
    if (turn.working) return;
    turn.working = true;
    try {
      while (turn.again && this.#live(open)) {
        turn.again = false;
        await run();
      }
    } finally {
      turn.working = false;
    }
    if (this.#live(open) && turn === open.stated.standing) this.#sayStated(open); // one dropped as it lapsed
  }

  /**
   * What is known now, where that is not what the feed was told last. A "yours" goes only while it is the latest; anything
   * else goes in its order, since a "no" followed by "can't say" still means that the session was not the person's.
   */
  #sayStated(open: Open): void {
    const { stated, sub } = open;
    const { standing, conversation } = stated.said;
    if (standing === undefined || !this.#live(open)) return;
    const payload: SessionStated = { appSessionId: sub.session!.id, standing, ...((sub.target?.lane === 'A' || this.#ctx.stated?.waits?.()) && { waits: true as const }), ...(sub.target?.lane === 'B' && { conversation: conversation ?? UNSAID }) };
    const text = JSON.stringify(payload);
    if (text === stated.last) return;
    stated.last = text;
    const current = () => stated.last === text;
    this.#send(open, 'session.stated', payload, () => standing?.yours !== true || (current() && !stated.standing.working), () => void (current() && (stated.last = '')));
  }

  #untold(open: Open, what: string): (error: unknown) => null {
    return (error) => {
      this.#ctx.log(`endpoint: ${what} of ${open.sub.session!.id.slice(0, 64)} could not be told: ${(error as Error).message}`);
      return null;
    };
  }

  async #point(appSessionId: string): Promise<ConversationPoint> {
    const answer = await this.#ctx.dispatch('machine', 'session.point', { appSessionId });
    if (!answer.ok) throw new Error(answer.error.message);
    return ConversationPointSchema.parse(answer.value);
  }

  /** A machine event (`onEvent`; the engine host's `artifacts.changed` too, P5 O7 M5a): to every feed it concerns. */
  event(owner: string, message: { name: string; payload: unknown }): void {
    this.#attention.event(owner, message);
    this.#artifacts.event(owner, message);
    this.#channel.event(owner, message);
    this.#sheet.event(owner, message);
    this.#folder.event(owner, message);
    this.#summaries.event(owner, message);
    if (this.#open.size === 0) return;
    const { name, payload } = message;
    if (!isObject(payload)) return;
    if (owner === 'engine-host' && name === 'fs.tasksChanged') {
      for (const open of this.#open.values()) if (open.sub.target?.lane === 'A' && sanitiseListId(open.sub.target.session) === payload.listId) this.#send(open, name, payload);
    }
    if (owner !== 'machine') return;
    if (name === 'files.changed' || name === 'scm.remote.output') {
      for (const open of this.#open.values()) {
        if (open.sub.session.id !== payload.appSessionId) continue;
        if (open.files !== null) {
          if (reached(open.files, name, payload)) this.#send(open, name, payload);
        } else {
          if (open.heldFiles.length >= HELD_FILE_CHANGES) open.heldFiles.shift();
          open.heldFiles.push({ name, payload });
        }
      }
    } else if (name === 'session.capabilitiesChanged') {
      for (const open of this.#open.values()) if (open.sub.session.id === payload.appSessionId) this.#send(open, name, payload);
    } else if (name === 'session.fatesChanged') {
      for (const open of this.#open.values()) if (open.sub.session.id === payload.appSessionId && open.fates.on) this.#followFates(open, true);
    } else if (name === 'git.changed' && typeof payload.repoRoot === 'string') {
      const repoRoot = payload.repoRoot;
      for (const open of this.#open.values()) {
        if (open.bounds !== null) {
          if (withinBounds(open.bounds, repoRoot)) this.#send(open, name, payload);
        } else {
          open.held.delete(repoRoot);
          if (open.held.size >= HELD_REPOSITORIES) open.held.delete(open.held.keys().next().value!);
          open.held.set(repoRoot, payload);
        }
      }
    } else if (name === 'session.removed') {
      for (const open of this.#open.values()) {
        if (open.sub.target?.lane === 'B' && open.sub.session.id === payload.appSessionId) this.#send(open, name, payload);
      }
    } else if (name === 'session.changed' && isObject(payload.record)) {
      const record = payload.record;
      if (typeof payload.revision === 'number' && payload.revision > this.#revision) this.#revision = payload.revision;
      let owners: OwnersRead | null = null;
      for (const open of this.#open.values()) {
        if (open.sub.session.id !== record.appId) continue;
        // a terminal session's feed was granted on the engine session its record named: a record that names another is
        // not told, and the device asks again whose it is
        if (this.#moved(open, record)) continue;
        owners ??= this.#owners();
        this.#tell(open, { ...payload, record }, owners);
        void this.#readBounds(open, record);
        this.#state(open);
      }
    }
  }

  /**
   * P5 O8 M6a: `member`'s own reading of `appSessionId` changed (their `session.reader.update`, which the spine announces
   * to nobody): each of their feeds on the session is told the record as they read it now.
   */
  readerMoved(member: string, appSessionId: string): void {
    this.#summaries.readerMoved(member, appSessionId);
    for (const open of this.#open.values()) if (open.sub.session.id === appSessionId && open.sub.channel.member === member) this.#tell(open, null, null);
  }

  #owners(): OwnersRead {
    return this.#ctx.owners?.() ?? NO_OWNERS;
  }

  /**
   * A `session.changed` queued on `open`, told after those before it; one past the feed's backlog ends it `behind`
   * instead, as a send past it does.
   */
  #tell(open: Open, changed: Changed | null, owners: OwnersRead | null): void {
    const { sub } = open;
    if (sub.ended) return;
    if (sub.backlog + open.telling > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) return void sub.end('behind');
    const bytes = changed === null ? NOTICE_BYTES : Buffer.byteLength(JSON.stringify(changed));
    open.telling += bytes;
    const told = () => this.#tellNow(open, changed, owners).finally(() => (open.telling -= bytes));
    open.told = open.told.then(told).catch((error: unknown) => this.#ctx.log(`endpoint: a checkout feed's record could not be told: ${(error as Error).message}`));
  }

  /**
   * `changed` as it is to one of the owners, in a step where the head that makes them one stands (the owners read again,
   * once, when it moved), and only if it still stands as it leaves the subscription's queue (else the feed ends `behind`:
   * `Subscription.ev`); else with the member's own reading; with no `changed` (a member's own update), the record as its
   * member reads it now. Nothing is asked of the machine for a feed that closed or ended meanwhile.
   */
  async #tellNow(open: Open, changed: Changed | null, owners: OwnersRead | null): Promise<void> {
    const member = open.sub.channel.member;
    const said = changed === null ? null : await recordStep(changed.record, member, this.#ctx);
    for (let read = owners, attempt = 0; changed !== null && read !== null && attempt < 2; read = this.#owners(), attempt++) {
      const held = await read.owners;
      if (!this.#live(open)) return;
      if (readerOf(member, held) !== 'owner') break;
      const standing = read;
      if (standing.stands()) return this.#told(open, changed, said!, (record) => record, () => standing.stands());
    }
    if (!this.#live(open)) return;
    const reading = await this.#record(open, dispatchAs(this.#ctx.dispatch, open.sub.channel.client, member)).catch((error: unknown) => {
      this.#ctx.log(`endpoint: a member's reading of ${open.sub.session.id.slice(0, 64)} could not be read for its checkout feed: ${(error as Error).message}`);
      return null;
    });
    if (changed !== null) return this.#told(open, changed, said!, (record) => withReading(record, reading));
    if (reading !== null) this.#told(open, { record: reading, cause: 'update', revision: this.#revision }, await recordStep(reading, member, this.#ctx));
  }

  /** Whether `open` is still this plane's and its subscription goes on. */
  #live(open: Open): boolean {
    return this.#open.get(open.sub) === open && !open.sub.ended;
  }

  /** `said`: the record as the member may read it now (earlier.ts): with what is of the conversation before, only while that stands. */
  #told(open: Open, changed: Changed, said: () => Record<string, unknown>, as = (record: Record<string, unknown>) => record, stands?: () => boolean): void {
    if (!this.#live(open)) return;
    const record = said();
    const whole = describedBy(changed.record) !== null && record === changed.record;
    this.#send(open, 'session.changed', { ...changed, record: as(record) }, whole ? () => said() === changed.record && (stands?.() ?? true) : stands);
  }

  /**
   * The session's checkout bounds, from `record` (a `session.changed`'s) or the spine's `session.get`; then what was held.
   * The bounds are unknown from the call on (synchronously, before anything else is delivered), and only the latest
   * read's answer is taken. One that couldn't be read (no record, the spine or git away) takes git's changes nowhere, as
   * before, and keeps the files' and scm's held (2026-11-06: never delivered against bounds it doesn't have), until the
   * session's next change reads them again.
   */
  async #readBounds(open: Open, record: Record<string, unknown> | null): Promise<void> {
    const n = ++open.reads;
    open.bounds = null;
    open.files = null;
    const dispatch = dispatchAs(this.#ctx.dispatch, open.sub.channel.client);
    let bounds: Bounds | null = null;
    try {
      const read = record ?? (await this.#record(open, dispatch));
      if (read !== null && n === open.reads && this.#live(open)) {
        open.engine = read.engineSessionId;
        this.#followFates(open);
      }
      bounds = read === null ? null : await this.#ctx.bounds.of(read, dispatch);
    } catch (error) {
      this.#ctx.log(`endpoint: a checkout feed's bounds could not be read: ${(error as Error).message}`);
    }
    if (n !== open.reads || this.#open.get(open.sub) !== open) return;
    open.bounds = bounds?.within ?? [];
    open.files = bounds;
    const held = [...open.held.entries()];
    open.held.clear();
    for (const [repoRoot, payload] of held) if (withinBounds(open.bounds, repoRoot)) this.#send(open, 'git.changed', payload);
    if (bounds === null) return;
    const heldFiles = open.heldFiles.splice(0);
    for (const { name, payload } of heldFiles) if (reached(bounds, name, payload)) this.#send(open, name, payload);
  }

  async #record(open: Open, dispatch: EndpointServices['dispatch']): Promise<Record<string, unknown> | null> {
    const answer = await dispatch('machine', 'session.get', { appSessionId: open.sub.session.id });
    const record = answer.ok && isObject(answer.value) ? answer.value : null;
    return record === null || this.#moved(open, record) ? null : record;
  }

  /** Whether a terminal session's feed is over because `record` names another engine session now: the feed ends. */
  #moved(open: Open, record: Record<string, unknown>): boolean {
    const target = open.sub.target;
    if (target?.lane !== 'A' || target.session === record.engineSessionId) return false;
    open.sub.end('unavailable');
    return true;
  }

  #send(open: Open, name: string, payload: unknown, stands?: () => boolean, lapsed?: () => void): void {
    const { sub } = open;
    if (sub.ended) return;
    if (sub.backlog > (this.#ctx.backlogBytes ?? BACKLOG_BYTES)) return void sub.end('behind');
    sub.ev({ epoch: this.#epoch, seq: ++open.seq }, { name, payload }, stands, lapsed);
  }
}
