// The attention of every RL2 machine (P5 O7 M6, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The feed" and
// "Counting without a record"; Interfaces §K's `remote.attention`, §R's `attention`): the items of the sessions this
// member views on each machine, which the sidebar's Needs you, ⌘⇧J, the dock's badge and the notifier read beside this
// Mac's own.
//
// - One feed per link, machine-wide (`sub {feed: 'attention'}`, no session), opened while the link is `up` and its
//   channel's peer listed `rl2.feeds`. The link keeps the subscription across its channels and sends it again on each, so
//   every reconnect opens from a snapshot; the link drops a repeated `ev` by `(epoch, seq)`. A feed the endpoint ended
//   `behind` is opened again at once (a reconnect), one ended `unavailable` on a doubling backoff, or at the next channel
//   (the link's owner, ../machines/remote/owner.ts), ahead of what is not on screen: a waiting request is heard on it.
// - Each snapshot (the endpoint's `attention.list`, filtered to the member's sessions) replaces the machine's items and is
//   said as `remote.attention {machine, items, greyed: false}`; each `ev {appSessionId, items}` replaces one session's
//   and is said as that session's `attention.changed`, from the machine (`emitFrom`).
// - A machine shown offline keeps its items greyed: said again as `remote.attention {…, greyed: true}`, left out of the
//   badge and raising no notification, until its next snapshot. The UX wave, U9 (docs/doperpowers/plans/2026-11-12-ux-
//   wave-U9-other-machines.md, the Decision Log's ruling of 2026-11-13): "shown offline" is O-39's phase, the one rule the
//   window reads too (src/shared/machine/link-phase.ts), as the link's owner holds it (`phase`, `onPhase`): a link `down`
//   after `up` greys a minute on (the hold an act gets), unless it returns before; a first attempt that failed, or a
//   machine that removed this Mac, greys at once; a link connecting or reconnecting greys nothing, so a short loss keeps
//   a pending approval counted and in the badge. A link the roster makes again carries what the old one said, greyed
//   or not, and greys by its own phase, its old feed closed and whatever it still says ignored.
// - An endpoint older than M6 answers the feed `not-offered` (and one without `rl2.feeds` is asked for none): that
//   channel has no feed. Nothing is retried on it and nothing surfaced; the machine's items are said gone, and the next
//   channel (a different peer's `h2` list, or a new one after the link had none) asks again. Any other end but `behind`
//   and `unavailable` is taken the same way.
// - A machine the roster dropped is said gone: no items.
// - Fix wave 1: while a machine's feed follows (open, or opening again), it is its sessions' attention: their streams
//   (./remote-session.ts) say none of theirs, which are the broker's items alone and would overwrite the feed's whole
//   list, and a page's `session.get` is told the session's items from here. When the channel has no feed, the streams
//   say theirs again (`unfed`). A page that announces itself is told every machine's state again (`sayAgain`). A machine
//   whose feed ended is said by its sessions' streams' items (`streamItems`), greyed at `down` and live again at `up`,
//   never by the ended feed's emptied cache (fix wave 3). A change or a snapshot the channel couldn't carry (`omitted`)
//   ends the feed on that channel the same way.
// - Fix wave 5: who speaks is one predicate, `fed` (the feed's snapshot came on its current opening): while it holds, the
//   feed alone speaks for the machine's sessions (the renderer, a page's replay, the badge, the notifier); before it, and
//   whenever no feed follows, their streams do, a feed that is opening (or reopening after a channel had none) included.
// - The question sheet's C6.2 (docs/doperpowers/plans/2026-11-30-question-sheet-c6-2-app-remote.md, §Q1, Z7 to Z9): this
//   device lists `rl2.sheet`, so an endpoint that lists it too words the feed's bodies `{items, silent}` and
//   `{appSessionId, items, silent}`, each read by its own shape (an array is today's snapshot); nothing is inferred from
//   the capability lists, since the link moves the subscription across channels by itself. The feed keeps what the wire
//   said (each wire group under the app session the machine's index joins its items to, in the wire's order, and the ids
//   the machine holds silent) and derives from it, in one place (`place`), what it says: in the listed shape each sheet
//   item goes under the row the org's listings give its session (`rowOfItem`; a terminal session's row is its engine
//   session id, which no wire group names), and one with no row yet is held back (`unplaced`), told nowhere and counted
//   nowhere, until the rows change (`rowsChanged`). A snapshot, a change and a move of the rows all go through that one
//   derivation, and each row whose list moved is said as its `attention.changed`, every row's removals before any row's
//   additions, so no item is said under two rows at once; a move of the held items alone is told the notifier (`held`),
//   which meets them there. A body in today's shape places nothing and holds nothing back.
// - The hosted store's H8 (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6): what a machine's copy at
//   the hub adds is laid over the link's items here, in the one place the two meet (`over`, by src/main/store/waits.ts,
//   given at `join`): while the machine is greyed, its questions that wait by the later word, and which of its items can be
//   answered all the same (`answerable`); and after it is back, a record whose answer is still under way. What the feed
//   holds is never changed by it. While it adds nothing, everything is said as before; while it adds something the whole
//   of the machine is said (`remote.attention`), a change of one session included.
// - RW10 G1 (docs/protocol/whose-session.md): an endpoint that can say what a terminal session asks is asked for those
//   sessions' items too (../machines/remote/subs.ts), and words its bodies so (`terminal`): each item then names the
//   row it stands on itself, and a change replaces the machine's group, which no row need be named by. What such an item
//   asks is read from the machine when a card wants it (`terminalRequest`), and kept while the item waits: it is what an
//   answer from a window with no view of the session is held against (../lane-a/remote.ts).
// - RW10 G1, coverage: a machine is said to have `reported` only while its feed's word is that of the channel that stands:
//   from the snapshot on it, to its loss. What it said before is still drawn and counted for as long as it isn't greyed.
import { taskOfItem } from '@shared/attention/board-item';
import { isLaneAItem } from '@shared/attention/lane-a-item'; // RW10 G1
import { questionOfItem } from '@shared/attention/sheet-item';
import { isSheetSession } from '@shared/sheet/model';
import type { AttentionItem } from '@shared/graph/attention';
import type { AppSessionId, AttentionId } from '@shared/graph/ids';
import { REGISTRY } from '@shared/ipc/registry';
import type { CommandOutput, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import { codecOf } from '@shared/ipc/validate';
import { showsOffline } from '@shared/machine/link-phase';
import type { MachineRef } from '@shared/machine/ref';
import type { StoredSheet, StoreWaits, Waiting } from '../store/waits';
import { dispatchOverLink } from '../machines/remote/dispatch';
import type { RemoteLink, Subscription } from '../machines/remote/link';
import { ownerOf, type MachineOwner, type Retry } from '../machines/remote/owner';
import type { RemoteCheckoutTiming } from './remote-checkout';

/** One machine's attention as its feed last said it. */
export interface RemoteMachineAttention {
  readonly machine: MachineRef;
  /** The link's name for the machine, for a notification's title. */
  readonly name: string;
  /** Offline (its link `down`, or made again) since its last snapshot: out of the badge, raising nothing. */
  readonly greyed: boolean;
  /**
   * Each session's items, by its bare id; a session with none is absent. Fix wave 4: the machine's effective items, the
   * feed's once its snapshot came on the current opening (`fed`), else its sessions' streams' (`streamItems`).
   */
  readonly sessions: ReadonlyMap<string, readonly AttentionItem[]>;
  /**
   * The question sheet's C6.2 (Z8): the bare ids the machine holds silent, of the items in `sessions` and in `unplaced`
   * (a snapshot's replace them whole, a change's its wire group's); empty for a body in today's shape and while unfed.
   */
  readonly silent: ReadonlySet<string>;
  /** C6.2 (Z9): the sheet items no row places yet: in no session, counted nowhere, told nowhere, met by the notifier. */
  readonly unplaced: readonly AttentionItem[];
  /** C6.2 (Z8): the items came in the listed shape on the current opening: only such a body makes the machine's record of questions accounted for. */
  readonly listed: boolean;
  /** H8: of a greyed machine's items, the bare ids of those that can be answered now: they count as an awake machine's. */
  readonly answerable?: ReadonlySet<string>;
  /** H8: the question records whose sheet the store draws now. */
  readonly stored?: readonly StoredSheet[];
}
/** H8: whether an item of the machine's is greyed: one that can be answered now is not, though its machine is offline. */
export const isGreyed = (machine: Pick<RemoteMachineAttention, 'greyed' | 'answerable'>, item: Pick<AttentionItem, 'id'>): boolean => machine.greyed && machine.answerable?.has(item.id) !== true;
/**
 * What changed: every session of the machine (a snapshot), one session (an `ev`), its greying, the machine left, or (the
 * question sheet's C6.2) the items no row places, or their silence, moved (`held`: for the notifier to meet them).
 */
export type RemoteAttentionChange = { machine: MachineRef; kind: 'snapshot' | 'greyed' | 'gone' | 'held' } | { machine: MachineRef; kind: 'session'; app: string };

export interface RemoteAttention {
  machines(): readonly RemoteMachineAttention[];
  machine(machine: MachineRef): RemoteMachineAttention | null;
  /**
   * Fix wave 1: whether the machine's feed is its sessions' attention now (open, or opening again), so a session's
   * stream says none of its own: the feed's items are the machine's whole list, the stream's the broker's alone.
   */
  follows(machine: MachineRef): boolean;
  /**
   * Fix wave 5: the one predicate for who speaks for the machine's sessions: its feed once its snapshot came on the
   * current opening (true), else their streams (false). The streams' `attention.changed` is suppressed, a page's replay
   * told, the badge and the notifier counted, and `sayAgain` said, all by it.
   */
  fed(machine: MachineRef): boolean;
  /**
   * RW4: what the machine's items are worth on the channel now, for a session whose own stream has caught up: `current`,
   * the feed's snapshot came on it; `opening`, it is waited for and the items are of before; `failed`, the machine
   * couldn't give it; `streams` while the sessions' streams speak for themselves.
   */
  standing(machine: MachineRef): 'streams' | 'current' | 'opening' | 'failed';
  /** Fix wave 1: a session's items said again from the feed (a page's `session.get`), while it is fed (fix wave 5). */
  replay(machine: MachineRef, app: string): void;
  /** Fix wave 4: a session's stream's items changed (its parts, or its lane let go): heard while they are the machine's. */
  streamsChanged(machine: MachineRef, app: string): void;
  /** Fix wave 1: every machine's state said again (a page that just announced itself): the feed's once fed, else its streams'. */
  sayAgain(): void;
  /** Heard after each change has been said to the renderer. */
  onChange(listener: (change: RemoteAttentionChange) => void): () => void;
  /** The question sheet's C6.2 (Z9): the org's rows or the app's lanes moved, so every fed machine's sheet items are placed again. */
  rowsChanged(): void;
  /**
   * RW10 G1: what a waiting request of a terminal session's asks, as the machine says it now, or null where the feed lists
   * none such for the session; `kept`, as it was last read, and read only where it wasn't.
   */
  terminalRequest(machine: MachineRef, session: string, request: string, kept?: 'kept'): Promise<CommandResult<'attention.request'>> | null;
  /** H8: what each machine's copy at the hub adds, from here on. */
  join(waits: StoreWaits): void;
  /** Every feed closed and every link let go. */
  stop(): void;
}

export interface RemoteAttentionDeps {
  /** Machines.remote. */
  remote(machine: MachineRef): RemoteLink | null;
  /** Machines.onRemote: the roster, each time links are made or closed. */
  onRemote(listener: (machines: readonly MachineRef[]) => void): () => void;
  /** emitFrom. */
  emit<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  timing?: Partial<Pick<RemoteCheckoutTiming, 'feedRetryMs'>>;
  /** RW4: `standing` may have moved. */
  stood?(machine: MachineRef): void;
  /** Fix wave 1: the machine's feed stopped following (no feed on this channel): its sessions' streams speak again. */
  unfed?(machine: MachineRef): void;
  /**
   * Fix wave 3: the items the machine's sessions' streams hold (the broker's), which are the machine's attention while its
   * feed doesn't follow: what `remote.attention` says for it then, greyed at `down`.
   */
  streamItems(machine: MachineRef): AttentionItem[];
  /** The question sheet's C6.2 (Z9): the lane the org's listed row of the machine's session is in, or null for none listed. */
  laneOf(machine: MachineRef, session: string): 'A' | 'B' | null;
  /** C6.2 (Z9): whether this app holds a lane open for the machine's app session (one it just spawned or resumed). */
  holds(machine: MachineRef, app: string): boolean;
  log(line: string): void;
}

/**
 * The question sheet's C6.2, Z9's table for one item of a body in the listed shape, sent in the wire group `group`: the
 * row it is said under, or null where none places it yet (held back). Only a sheet item and a blocking task's mark move
 * (H8: the mark by the session its task asks from, as the copy's is placed offline, ../store/waits.ts): a terminal session listed
 * at its engine session takes it (the machine names a terminal session's item by its index's app session, which no
 * listing carries); else the wire group's app session, where a MAWS-run session is listed there or this app holds it.
 * Every other item stays in its wire group. C8 (N21): a moved conversation's item names the session that keeps its
 * record (`sessionId`): its row, where it is listed in lane A, else the wire group's as above (the machine groups the
 * item under the keeper's app session), and never the storage session's its id names, which no longer keeps it; until
 * then it is held back, as any item no row places, under the key its id gives.
 */
export function rowOfItem(item: AttentionItem, group: string, placed: { laneOf(session: string): 'A' | 'B' | null; holds(app: string): boolean }): string | null {
  const question = questionOfItem(item.id);
  if (question === null) {
    if (taskOfItem(item.id) === null) return group;
    if (typeof item.sessionId === 'string' && placed.laneOf(item.sessionId) === 'A') return item.sessionId;
    return placed.laneOf(group) === 'B' || placed.holds(group) ? group : null;
  }
  const keeper = typeof item.sessionId === 'string' && isSheetSession(item.sessionId) ? item.sessionId : question.session;
  if (keeper !== question.session) {
    if (placed.laneOf(keeper) === 'A') return keeper;
  } else if (placed.laneOf(question.session) === 'A') return question.session;
  if (placed.laneOf(group) === 'B' || placed.holds(group)) return group;
  return null;
}

/**
 * RW10 G1: the same for a body in which each item names its own row: a sheet's and a blocking task's wait for that row to
 * be listed, as there; any other stands on it at once.
 */
const rowOfNamed = (item: AttentionItem, placed: Parameters<typeof rowOfItem>[2]): string | null =>
  (questionOfItem(item.id) === null && taskOfItem(item.id) === null) || placed.laneOf(item.appSessionId) !== null || placed.holds(item.appSessionId) ? item.appSessionId : null;

type Feed = {
  link: RemoteLink;
  owner: MachineOwner;
  sub: Subscription | null;
  /** Its next opening, after an end that is not final. */
  again: Retry;
  /** The `h2` list of the channel that has no feed (an endpoint older than M6): not asked again while it is current. */
  refusedOn: readonly string[] | null;
  /** What was said, by row: derived from `groups` (`place`), and in today's shape the wire groups themselves. */
  sessions: Map<string, AttentionItem[]>;
  /** C6.2: what the feed sent, each wire group by its app session in the wire's order; the silent ids per wire group. */
  groups: Map<string, AttentionItem[]>;
  quiet: Map<string, ReadonlySet<string>>;
  /** C6.2: the opening's snapshot came in the listed shape (`{items, silent}`). */
  listed: boolean;
  /** C6.2: the sheet items no row places (Z9), and every id of `quiet`. */
  unplaced: AttentionItem[];
  silent: ReadonlySet<string>;
  greyed: boolean;
  /** A `remote.attention` was said for the machine: its state goes on being said. */
  said: boolean;
  /** H8: what the store added when the machine's state was last said, as one string to compare; '' for nothing. */
  added: string;
  /**
   * Fix wave 4: the feed's cache is the machine's items: a snapshot came on its current opening. Until then (an opening
   * after a channel with no feed), and whenever no feed follows, the streams' items are.
   */
  fed: boolean;
  /** H8: a snapshot came since the link last came up. */
  heard: boolean;
  /** RW4: a snapshot came on this channel and the feed goes on; `failed`: the machine ended it, and is asked again. */
  here: boolean;
  failed: boolean;
  /** RW10 G1: whether it was last said to have reported. */
  covered: boolean;
  awaitingTerminals?: boolean; // a ready mark is owed even for an empty snapshot
  /** RW10 G1: its bodies say terminal sessions' items too; and what was read of those requests, by item. */
  terminal: boolean;
  asked: Map<string, CommandOutput<'attention.request'>>;
  off(): void;
};

/** Ends after which the feed is opened again on the same channel. */
const REOPENS: ReadonlySet<string> = new Set(['behind', 'unavailable']);
const events = codecOf(REGISTRY);
const isObject = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value);
const NONE_SILENT: ReadonlySet<string> = new Set();
const addedOf = (over: Waiting | null) => (over === null ? '' : JSON.stringify([[...over.sessions], [...over.answerable], over.stored]));
const sameList = (a: readonly AttentionItem[] | undefined, b: readonly AttentionItem[] | undefined) => JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
/**
 * C6.2 (Z7): a snapshot's body by its own shape: today's array, or the listed `{items, silent}` (`silent` then the ids the
 * machine holds silent; RW10 G1: `terminal`, and by item the group a change will replace it with); null for anything else. Its items are read per session by `readAttentionChange`. Exported for
 * test/lane-b/sheet-wire.test.ts, which hands it what the real endpoint sends.
 */
export function readAttentionSnapshot(value: unknown): { items: unknown[]; silent: ReadonlySet<string> | null; terminal: boolean; groupOf(item: unknown): unknown } | null {
  const own = (item: unknown) => (isObject(item) ? item.appSessionId : undefined);
  if (Array.isArray(value)) return { items: value, silent: null, terminal: false, groupOf: own };
  if (isObject(value) && Array.isArray(value.items) && Array.isArray(value.silent)) {
    const terminal = value.terminal === true;
    const groups = terminal && isObject(value.groups) ? value.groups : {};
    return { items: value.items, silent: new Set(value.silent.filter((id): id is string => typeof id === 'string')), terminal, groupOf: (item) => (isObject(item) && typeof item.id === 'string' && Object.hasOwn(groups, item.id) ? groups[item.id] : own(item)) };
  }
  return null;
}

/**
 * A session's items as the `attention.changed` schema reads them, its `silent` empty where the body carries none (today's
 * shape); null for a body that doesn't read. Exported for test/lane-b/sheet-wire.test.ts.
 */
export function readAttentionChange(body: unknown): { app: string; items: AttentionItem[]; silent: readonly string[] } | null {
  const payload = events.readEventPayload('attention.changed', body);
  return payload.ok ? { app: payload.value.appSessionId, items: payload.value.items, silent: payload.value.silent ?? [] } : null;
}

export function createRemoteAttention(deps: RemoteAttentionDeps): RemoteAttention {
  const retryMs = deps.timing?.feedRetryMs ?? [1000, 30_000];
  const feeds = new Map<MachineRef, Feed>();
  const listeners = new Set<(change: RemoteAttentionChange) => void>();
  let stopped = false;

  const changed = (change: RemoteAttentionChange) => {
    for (const listener of [...listeners]) listener(change);
  };
  /** The streams' items, by session. */
  const streamSessions = (machine: MachineRef): Map<string, AttentionItem[]> => {
    const sessions = new Map<string, AttentionItem[]>();
    for (const item of deps.streamItems(machine)) sessions.set(item.appSessionId, [...(sessions.get(item.appSessionId) ?? []), item]);
    return sessions;
  };
  const effective = (machine: MachineRef, feed: Feed) => (feed.fed ? feed.sessions : streamSessions(machine));
  let waits: StoreWaits | null = null;
  let offWaits = () => {};
  /** H8: the link stands and has said since it came up what waits, or its channel has no feed to say it. */
  const spoke = (feed: Feed): boolean => feed.link.state() === 'up' && (feed.heard || (feed.refusedOn !== null && feed.refusedOn === feed.link.peerCapabilities()));
  /** H8: what the machine's copy at the hub adds to what its link says; null for nothing. */
  const over = (machine: MachineRef, feed: Feed): Waiting | null => {
    const added = waits?.over(machine, { greyed: feed.greyed, up: spoke(feed), sessions: effective(machine, feed), unplaced: feed.fed ? feed.unplaced : [] }) ?? null;
    if (added === null) return null;
    const open = (row: string) => !feed.owner.barred(row); // RW4: the hub's copy says nothing of a session closed to this person
    return { ...added, sessions: new Map([...added.sessions].filter(([row]) => open(row))), stored: added.stored.filter((sheet) => open(sheet.row)) };
  };
  const viewOf = (machine: MachineRef, feed: Feed): RemoteMachineAttention => {
    const added = over(machine, feed);
    return {
      machine, name: feed.link.name, greyed: feed.greyed, sessions: added?.sessions ?? effective(machine, feed), silent: feed.fed ? feed.silent : NONE_SILENT, unplaced: feed.fed ? feed.unplaced : [], listed: feed.fed && feed.listed,
      ...(added !== null && { answerable: added.answerable, stored: added.stored }),
    };
  };
  /** The machine's state as it stands: the feed's cache once fed, else its streams' items (fix waves 3 and 4). */
  const say = (machine: MachineRef, feed: Feed) => (feed.fed ? sayAll(machine, feed) : sayStreams(machine, feed));

  /** The machine's whole state to the renderer: `items`, or with what the store adds in their place. */
  function sayWhole(machine: MachineRef, feed: Feed, items: AttentionItem[]): void {
    const added = over(machine, feed);
    feed.said = true;
    feed.added = addedOf(added);
    feed.covered = covers(feed);
    const standing = { greyed: feed.greyed, ...(feed.covered && { reported: true as const }) };
    if (added === null) return deps.emit(machine, 'remote.attention', { machine, items, ...standing });
    deps.emit(machine, 'remote.attention', {
      machine,
      items: [...added.sessions.values()].flat(),
      ...standing,
      answerable: [...added.answerable] as AttentionId[],
      stored: added.stored.map((sheet) => ({ ...sheet, row: sheet.row as AppSessionId })),
    });
  }
  const sayAll = (machine: MachineRef, feed: Feed) => sayWhole(machine, feed, [...feed.sessions.values()].flat());

  /** RW10 G1: whether what waits on the machine is its own word on the channel that stands. */
  const covers = (feed: Feed) => feed.fed && !feed.greyed && feed.here && !feed.awaitingTerminals && feed.link.state() === 'up';
  /** The machine's state said again where only that moved. */
  function cover(machine: MachineRef, feed: Feed): void {
    if (!stopped && feeds.get(machine) === feed && feed.said && covers(feed) !== feed.covered) say(machine, feed);
  }

  /** H8: whether a session's change is said with the whole machine: the store adds something, or did until now. */
  const adds = (machine: MachineRef, feed: Feed) => feed.added !== '' || over(machine, feed) !== null;
  /** H8: the machine's state said again where what the store adds is not what it was. */
  function refresh(machine: MachineRef, feed: Feed): void {
    if (stopped || feeds.get(machine) !== feed || addedOf(over(machine, feed)) === feed.added) return;
    say(machine, feed);
    changed({ machine, kind: 'greyed' });
  }

  /** A session's items as this build reads them, or null (logged) when they don't read. */
  function read(feed: Feed, body: unknown): { app: string; items: AttentionItem[]; silent: readonly string[] } | null {
    const session = readAttentionChange(body);
    if (session === null) deps.log(`lane B: ${feed.link.name}: an attention change doesn’t read; left out`);
    return session;
  }

  /**
   * C6.2 (Z9): what the feed says, derived from what the wire said: in the listed shape each sheet item under its row, in
   * the order each row first appears in the wire's, and the items no row places held back; in today's shape the wire
   * groups as they are. RW4: nothing of a session closed to this person is said, or held back, while it is; where each
   * item names its own row, its group is only what a change replaces, and says nothing of whose it is.
   */
  function place(machine: MachineRef, feed: Feed): void {
    feed.silent = new Set([...feed.quiet.values()].flatMap((ids) => [...ids]));
    const groups = feed.terminal ? feed.groups : new Map([...feed.groups].filter(([group]) => !feed.owner.barred(group)));
    if (!feed.listed) {
      feed.sessions = groups;
      feed.unplaced = [];
      return;
    }
    const placed = { laneOf: (session: string) => deps.laneOf(machine, session), holds: (app: string) => deps.holds(machine, app) };
    const sessions = new Map<string, AttentionItem[]>();
    const unplaced: AttentionItem[] = [];
    for (const [group, items] of groups) {
      for (const item of items) {
        const row = feed.terminal ? rowOfNamed(item, placed) : rowOfItem(item, group, placed);
        if (feed.owner.barred(row ?? item.appSessionId)) continue;
        if (row === null) unplaced.push(item);
        else sessions.set(row, [...(sessions.get(row) ?? []), row === item.appSessionId ? item : { ...item, appSessionId: row as AppSessionId }]);
      }
    }
    feed.sessions = sessions;
    feed.unplaced = unplaced;
    const waiting = new Set([...groups.values()].flat().map(({ id }) => id as string));
    for (const id of feed.asked.keys()) if (!waiting.has(id)) feed.asked.delete(id);
  }

  /** C6.2: the held items and which of them are silent, as one string to compare. */
  const heldOf = (feed: Feed) => JSON.stringify(feed.unplaced.map((item) => [item.id, feed.silent.has(item.id)]));
  /**
   * C6.2: placed again after the wire or the rows moved, each row whose list differs from what was said for it said as its
   * `attention.changed`. Every row's removals go before any row's additions: a row that lost an item is said first, as it
   * ends where it gained nothing, else as what it held less what it lost; then every row that gained or changed an item is
   * said as it ends. So an item that changes rows is taken before it is given, also when its new row gives up another item
   * at the same time. The notifier hears each row once, after its final list. Then the held items, where they or their
   * silence moved, are told the notifier (`held`).
   */
  function placeAgain(machine: MachineRef, feed: Feed): void {
    const before = feed.sessions;
    const heldBefore = heldOf(feed);
    place(machine, feed);
    const after = feed.sessions;
    const ids = (row: string, of: Map<string, AttentionItem[]>) => new Set((of.get(row) ?? []).map((item) => item.id));
    const moved = [...new Set([...before.keys(), ...after.keys()])].filter((row) => !sameList(before.get(row), after.get(row)));
    const lost = (row: string) => [...ids(row, before)].some((id) => !ids(row, after).has(id));
    const gained = (row: string) => [...ids(row, after)].some((id) => !ids(row, before).has(id));
    // the notifier hears a row once, at its final list: a fresh item of a row that also gave one up is told after it is said
    if (moved.length > 0 && adds(machine, feed)) {
      sayAll(machine, feed); // H8: with what the store adds, in one word
      for (const row of moved) changed({ machine, kind: 'session', app: row });
      if (heldOf(feed) !== heldBefore) changed({ machine, kind: 'held' });
      return;
    }
    const say = (row: string, items: AttentionItem[], final: boolean) => {
      deps.emit(machine, 'attention.changed', { appSessionId: row as AppSessionId, items });
      if (final) changed({ machine, kind: 'session', app: row });
    };
    for (const row of moved.filter(lost)) {
      if (gained(row)) say(row, (before.get(row) ?? []).filter((item) => ids(row, after).has(item.id)), false);
      else say(row, after.get(row) ?? [], true);
    }
    for (const row of moved.filter((row) => !lost(row) || gained(row))) say(row, after.get(row) ?? [], true);
    if (heldOf(feed) !== heldBefore) changed({ machine, kind: 'held' });
  }

  /** The machine's items, as a snapshot says them: each session's read on its own, one that doesn't read left out. */
  function snapshot(machine: MachineRef, feed: Feed, value: unknown): void {
    const body = readAttentionSnapshot(value);
    if (body === null) return deps.log(`lane B: ${feed.link.name}: an attention snapshot doesn’t read; left out`);
    const grouped = new Map<unknown, unknown[]>();
    for (const raw of body.items) {
      const app = body.groupOf(raw);
      grouped.set(app, [...(grouped.get(app) ?? []), raw]);
    }
    feed.groups = new Map();
    feed.quiet = new Map();
    feed.listed = body.silent !== null;
    feed.terminal = body.terminal;
    const peers = feed.link.peerCapabilities();
    feed.awaitingTerminals = body.terminal && peers?.includes('rl2.ready-mark') && peers.includes('rl2.terminal-coverage');
    feed.asked = new Map(); // of a launch before, maybe
    for (const [app, items] of grouped) {
      const session = read(feed, { appSessionId: app, items });
      if (session === null || session.items.length === 0) continue;
      feed.groups.set(session.app, session.items);
      if (body.silent !== null) feed.quiet.set(session.app, new Set(session.items.map((item) => item.id).filter((id) => body.silent!.has(id))));
    }
    feed.greyed = false;
    feed.fed = true;
    feed.heard = true;
    place(machine, feed);
    sayAll(machine, feed);
    changed({ machine, kind: 'snapshot' });
  }

  /** Whether the feed speaks for its machine: open, or opening again. */
  const following = (feed: Feed) => feed.sub !== null || feed.again.waiting;

  /**
   * Fix wave 3: a machine whose feed doesn't follow, once a `remote.attention` was said for it (the renderer's partition is
   * the feed's for the page's life): its state is its sessions' streams' items, never the ended feed's emptied cache.
   */
  function sayStreams(machine: MachineRef, feed: Feed): void {
    sayWhole(machine, feed, deps.streamItems(machine));
  }

  /** The channel has no feed: the feed's items can't be followed, so the sessions' streams speak for the machine again. */
  function noFeed(machine: MachineRef, feed: Feed): void {
    feed.refusedOn = feed.link.peerCapabilities();
    feed.greyed = false;
    feed.fed = false;
    const had = feed.sessions.size > 0;
    Object.assign(feed, { groups: new Map(), quiet: new Map(), listed: false, terminal: false, asked: new Map(), unplaced: [], silent: NONE_SILENT });
    if (feed.said || had) {
      feed.sessions = new Map();
      sayStreams(machine, feed);
      changed({ machine, kind: 'snapshot' });
    }
    deps.unfed?.(machine);
    deps.stood?.(machine); // RW4: what the sessions' views stood on moved with it
  }

  /**
   * Fix wave 3: an item the channel couldn't carry (`{omitted: 'too-large'}` in place of a change or a snapshot) leaves the
   * feed's list unknowable: the feed is let go for this channel and the streams speak again, as for an endpoint without it.
   */
  function lost(machine: MachineRef, feed: Feed, what: string): void {
    deps.log(`lane B: the attention feed of ${feed.link.name} lost ${what} too large to carry: no feed on this channel`);
    const sub = feed.sub;
    feed.sub = null;
    sub?.close();
    noFeed(machine, feed);
  }
  const omitted = (value: unknown) => isObject(value) && value.omitted !== undefined;

  function subscribe(machine: MachineRef, feed: Feed): void {
    const { link } = feed;
    const mine = () => !stopped && feeds.get(machine) === feed && feed.sub === sub;
    const sub: Subscription = link.subscribe(
      { feed: 'attention' },
      {
        subbed: () => {
          if (mine()) feed.again.reset();
        },
        snapshot: (_at, value) => {
          if (!mine()) return;
          if (omitted(value)) return lost(machine, feed, 'a snapshot');
          feed.here = true;
          feed.failed = false;
          snapshot(machine, feed, value);
          deps.stood?.(machine);
        },
        event: (_at, body) => {
          if (!mine()) return;
          if (omitted(body)) return lost(machine, feed, 'a change');
          const session = read(feed, body);
          if (session === null) return;
          if (session.items.length > 0) feed.groups.set(session.app, session.items);
          else feed.groups.delete(session.app);
          if (!feed.listed) {
            // today's shape: the wire group is the row, said as it came
            place(machine, feed);
            if (adds(machine, feed)) sayAll(machine, feed); // H8
            else deps.emit(machine, 'attention.changed', { appSessionId: session.app as AppSessionId, items: feed.sessions.get(session.app) ?? [] });
            changed({ machine, kind: 'session', app: session.app });
            return;
          }
          // C6.2: the change's silent ids replace its wire group's and no other's
          if (session.items.length > 0) feed.quiet.set(session.app, new Set(session.silent));
          else feed.quiet.delete(session.app);
          placeAgain(machine, feed);
        },
        ready: () => {
          if (!mine()) return;
          feed.awaitingTerminals = false;
          cover(machine, feed);
        },
        paused: (why) => {
          if (!mine() || why !== 'service') return;
          feed.awaitingTerminals = true;
          cover(machine, feed);
        },
        resumed: () => {},
        ended: (reason) => {
          if (!mine()) return;
          feed.sub = null;
          if (link.ended() !== null) return; // RW4: the link itself went (`moved`, `roster`): no stream speaks in its place
          if (REOPENS.has(reason)) {
            feed.here = false;
            feed.failed = reason !== 'behind';
            cover(machine, feed);
            deps.stood?.(machine);
            const reopen = () => ensure(machine, feed);
            return reason === 'behind' ? feed.again.after(0, reopen) : feed.again.later(reopen);
          }
          deps.log(`lane B: the attention feed of ${link.name} ended ${reason}: no feed on this channel`);
          noFeed(machine, feed);
        },
      },
    );
    feed.sub = sub;
  }

  /** The feed opened if the link is up, its peer reads feeds and this channel hasn't refused one. */
  function ensure(machine: MachineRef, feed: Feed): void {
    if (stopped || feeds.get(machine) !== feed || following(feed)) return;
    const peers = feed.link.peerCapabilities();
    if (feed.link.state() !== 'up' || peers === null || peers === feed.refusedOn) return;
    if (!peers.includes('rl2.feeds')) return noFeed(machine, feed); // asked for none
    subscribe(machine, feed);
  }

  /** The link's phase or caps moved: greyed when its phase says offline, a channel gone forgets its refusal, and the feed opened if it can be. */
  function moved(machine: MachineRef, feed: Feed): void {
    if (stopped || feeds.get(machine) !== feed) return;
    if (feed.link.ended() === 'removed') {
      // RW4: this Mac's access there was taken away: nothing its feed said stays, greyed or not
      const had = feed.said || feed.sessions.size > 0;
      Object.assign(feed, { sessions: new Map(), groups: new Map(), quiet: new Map(), listed: false, terminal: false, asked: new Map(), unplaced: [], silent: NONE_SILENT, fed: false, greyed: true });
      if (had) sayStreams(machine, feed);
      changed({ machine, kind: 'greyed' });
      return;
    }
    if (feed.link.peerCapabilities() === null) feed.refusedOn = null;
    if (showsOffline(feed.owner.phase()) && !feed.greyed) {
      feed.greyed = true;
      if (feed.said || feed.sessions.size > 0 || over(machine, feed) !== null) say(machine, feed); // the feed's, or (fix waves 3, 4) the streams', greyed
      changed({ machine, kind: 'greyed' });
    }
    ensure(machine, feed);
    cover(machine, feed);
    if (feed.link.state() === 'up' && feed.greyed && !following(feed) && feeds.get(machine) === feed && !stopped) {
      // fix wave 3: up with no feed on its channel, no snapshot will come to lift the grey: the streams' items are live again
      feed.greyed = false;
      if (feed.said) sayStreams(machine, feed);
      changed({ machine, kind: 'greyed' });
    }
    refresh(machine, feed); // H8: a press's minute counts from the link's return
  }

  function close(feed: Feed): void {
    feed.off();
    feed.again.stop();
    const sub = feed.sub;
    feed.sub = null;
    sub?.close();
  }

  function attach(machine: MachineRef, link: RemoteLink, was: Feed | undefined): void {
    const owner = ownerOf(link);
    const feed: Feed = {
      link, owner, sub: null, again: owner.retry({ backoffMs: retryMs, first: () => true }), refusedOn: null, sessions: was?.sessions ?? new Map(), greyed: was?.greyed ?? false, said: was?.said ?? false, added: was?.added ?? '', fed: was?.fed ?? false, heard: false, here: false, failed: false, covered: false, terminal: was?.terminal ?? false, asked: new Map(),
      groups: was?.groups ?? new Map(), quiet: was?.quiet ?? new Map(), listed: was?.listed ?? false, unplaced: was?.unplaced ?? [], silent: was?.silent ?? NONE_SILENT,
      off: () => {},
    };
    feeds.set(machine, feed);
    const phased = () => {
      feed.heard = false;
      moved(machine, feed);
    };
    const channel = () => {
      feed.here = feed.failed = false;
      cover(machine, feed);
    };
    // RW4: a session closed to this person, or open again. Said after the session's own word (`remote.view`), on which a
    // window keeps what the person wrote there and lets go of the rest
    const barred = () => queueMicrotask(() => {
      if (stopped || feeds.get(machine) !== feed) return;
      if (feed.fed) placeAgain(machine, feed);
      refresh(machine, feed);
    });
    const offs = [owner.onPhase(phased), link.onCaps(() => moved(machine, feed)), link.onChannel(channel), owner.onBarred(barred)];
    feed.off = () => offs.forEach((off) => off());
    // A link made again: what the old one said stands, greyed as it was, until the new one's snapshot; its phase greys it
    if (was !== undefined && (was.said || was.sessions.size > 0)) say(machine, feed);
    moved(machine, feed);
  }

  function roster(machines: readonly MachineRef[]): void {
    if (stopped) return;
    for (const [machine, feed] of [...feeds]) {
      const link = machines.includes(machine) ? deps.remote(machine) : null;
      if (link === feed.link) continue;
      close(feed);
      feeds.delete(machine);
      if (link !== null) {
        attach(machine, link, feed);
        continue;
      }
      waits?.forget(machine);
      if (feed.said || feed.sessions.size > 0) deps.emit(machine, 'remote.attention', { machine, items: [], greyed: false });
      changed({ machine, kind: 'gone' });
    }
    for (const machine of machines) {
      const link = deps.remote(machine);
      if (link !== null && !feeds.has(machine)) attach(machine, link, undefined);
    }
  }
  const offRemote = deps.onRemote(roster);

  return {
    machines: () => [...feeds].map(([machine, feed]) => viewOf(machine, feed)),
    machine(machine) {
      const feed = feeds.get(machine);
      return feed === undefined ? null : viewOf(machine, feed);
    },
    follows(machine) {
      const feed = feeds.get(machine);
      return !stopped && feed !== undefined && following(feed);
    },
    standing(machine) {
      const feed = feeds.get(machine);
      if (feed === undefined || !feed.fed) return 'streams';
      return feed.here ? 'current' : feed.failed ? 'failed' : 'opening';
    },
    fed(machine) {
      const feed = feeds.get(machine);
      return !stopped && feed !== undefined && feed.fed;
    },
    replay(machine, app) {
      const feed = feeds.get(machine);
      if (stopped || feed === undefined || !feed.fed) return; // the stream says its own (fix wave 5: by the same predicate)
      deps.emit(machine, 'attention.changed', { appSessionId: app as AppSessionId, items: [...((over(machine, feed)?.sessions ?? effective(machine, feed)).get(app) ?? [])] });
    },
    streamsChanged(machine, app) {
      const feed = feeds.get(machine);
      if (!stopped && feed !== undefined && !feed.fed) changed({ machine, kind: 'session', app });
    },
    sayAgain() {
      if (stopped) return;
      // a feed that follows speaks for its machine; one that ended has given its sessions back to their streams, whose
      // items are said in its place (fix wave 3), never its emptied cache
      for (const [machine, feed] of feeds) if (feed.said) say(machine, feed); // fix wave 4: a returning feed is fed only at its snapshot
    },
    onChange(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    rowsChanged() {
      if (stopped) return;
      for (const [machine, feed] of feeds) if (feed.fed && feed.listed) placeAgain(machine, feed); // a body in today's shape places nothing
      for (const [machine, feed] of feeds) refresh(machine, feed); // H8: a row the copy's questions stand on
    },
    terminalRequest(machine, session, request, kept) {
      const feed = feeds.get(machine);
      if (feed === undefined || !feed.terminal || feed.owner.barred(session)) return null;
      for (const [group, items] of feed.groups) {
        const item = items.find((one) => one.appSessionId === session && one.request.requestId === request && isLaneAItem(one.id));
        if (item === undefined) continue;
        const held = kept === undefined ? undefined : feed.asked.get(item.id);
        if (held !== undefined) return Promise.resolve({ ok: true, value: held });
        return (dispatchOverLink(feed.link, 'attention.request', { appSessionId: group, requestId: request }) as Promise<CommandResult<'attention.request'>>).then((answer) => {
          if (answer.ok && answer.value.asked !== undefined && feed.groups.get(group)?.some(({ id }) => id === item.id) === true) feed.asked.set(item.id, answer.value);
          return answer;
        });
      }
      return null;
    },
    join(joined) {
      offWaits();
      waits = joined;
      offWaits = joined.onChanged(() => {
        for (const [machine, feed] of feeds) refresh(machine, feed);
      });
      for (const [machine, feed] of feeds) refresh(machine, feed);
    },
    stop() {
      stopped = true;
      offRemote();
      offWaits();
      for (const feed of feeds.values()) close(feed);
      feeds.clear();
      listeners.clear();
    },
  };
}
