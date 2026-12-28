// Peers in main (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §3, §5; M1's Decisions): the reader's
// projection of the machine's listing, its revision, the hold it keeps in `mawsd`, and the arrival signal.
//
// - `peers.list` answers a window's ask for one session by its `appSessionId` (bare, with the machine the command went to):
//   the kept listing from `mawsd` (`peers.listing`), and this machine's history (`peers.history`) only where the shown
//   session is this Mac's and has no live row, or its spawner ran here and is in no live row; then the projection
//   (./projection.ts). It reads only while some window watches (the hold), answering `not-watching` otherwise, and looks
//   again before the history read: a read nobody holds is `peers.fresh`'s, which a window does not send. Nor is a read
//   sent while `mawsd` does not stream: the link would keep it for the next, where it would go out ahead of a hold's
//   release and read with nobody watching; the ask waits for the streaming, whose raise drops its answer and has the
//   window ask again. `mawsd`'s own words for a failed route stay in
//   main's log; a window is told a fixed sentence. Each
//   answer is stamped with the revision as it stood when the ask began, so an answer whose inputs moved under it is
//   stamped below the raise that said so, and the window drops it and asks again.
// - The revision rises whenever an answer could differ: the listing changed (`peers.listingChanged`), a record entered or
//   left the mirror or changed the ids it joins by, the reader's held listings changed (a share granted or withdrawn for
//   the same member as much as another member's sign-in), the org state changed, main's remote records changed, or
//   `mawsd` streams again. `peers.changed` says each rise with `reader` set where what the reader may see could have
//   shrunk: a reader changed, a held listing or a remote record left, the names changed, or a listing main reads has a
//   row that no longer publishes the spawner it did (a spawner made private: no held listing need leave for it).
// - The hold: while some window watches some session (`peers.watch`), main holds the listing in `mawsd` under its own
//   client (`peers.hold`), and asks again each time `mawsd` streams; at the last window's watch let go, or its page's end,
//   main lets it go.
// - The arrival signal: an engine id new to the mirror, or a listing new to the reader's held ones, whose session the
//   kept listing has no row for, marks the listing dirty (`peers.dirty`), while main holds it. A turn's end a window says
//   (`peers.touch`) marks it dirty too.
// - Where a thread stands (`peers.standing`, M3): a read made for the ask, with no hold, for the renderer's guard before
//   it starts an engine for a thread Peers showed (§9).
// - The wake (`peers.wake`, M4; §9): a window names a stopped peer by its target and gives the text. Main finds the
//   record by that target in its mirror, which must hold the engine session the window drew the peer with (a `/clear`
//   since binds it to another conversation), as it still does after every read; the kept listing must hold that session
//   as a row of this Mac with `thread` set whose target, as this reader may see it, is that record; only then does main
//   send `peers.send` to `mawsd`, naming the row's session. No window names a session to sminos. The receipt
//   (`peers.receipt`) asks `mawsd` whether a message the wake recorded is in that session's conversation yet, by the
//   session main sent it to.
import type { ClientRef } from '@shared/ipc/client';
import type { CommandInput, CommandOutput, CommandResult } from '@shared/ipc/schema';
import type { OrgRows } from '@shared/ipc/schema/org';
import type { MachineRef } from '@shared/machine/ref';
import { addressOf } from '@shared/machine/address';
import { type PeersRead, type SminosRow, type WireListingRead } from '@shared/peers/model';
import type { SpineView } from '@shared/spine/view';
import type { OrgSession } from '../org/session';
import { namesOf, NO_NAMES, type RefOf } from './names';
import { joinsOf, type Joins, project, shownOf, targetOf, wantsHistory, withHistory, type RemoteRecord } from './projection';

type MachineCommand = 'peers.listing' | 'peers.fresh' | 'peers.history' | 'peers.hold' | 'peers.dirty' | 'peers.send' | 'peers.seen';
type WindowCommand = 'peers.list' | 'peers.watch' | 'peers.touch' | 'peers.standing' | 'peers.wake' | 'peers.receipt';
type Standing = CommandOutput<'peers.standing'>['standing'];
type Woken = CommandOutput<'peers.wake'>;
type Context = { client: ClientRef; target: MachineRef };

export interface PeersDeps {
  local: MachineRef;
  /** main's own route to this machine's `mawsd`, as main's own client (`bus.invoke` with `mainClient`). */
  invoke<N extends MachineCommand>(name: N, input: CommandInput<N>): Promise<CommandResult<N>>;
  onListingChanged(listener: () => void): () => void;
  /** Each time `mawsd` streams again (the `machine` host's `onStreaming`). */
  onStreaming(listener: () => void): () => void;
  /** Whether `mawsd` streams now (the `machine` host's `streaming`). */
  streaming(): boolean;
  /** How long an ask waits for `mawsd` to stream before it is answered as a failure: the listing read's own budget. */
  streamWaitMs: number;
  view: Pick<SpineView, 'records' | 'on'>;
  rows: { rows(): OrgRows; onRows(listener: () => void): () => void };
  session: Pick<OrgSession, 'current' | 'onChanged'>;
  remote: { records(): readonly RemoteRecord[]; onRecords(listener: () => void): () => void };
  emit(payload: { revision: number; reader: boolean }): void;
  register<N extends WindowCommand>(name: N, handler: (input: CommandInput<N>, context: Context) => CommandOutput<N> | Promise<CommandOutput<N>>): void;
  now?(): Date;
  log(line: string): void;
}

export interface Peers {
  /** The answer `peers.list` gives, for the session `bare` names on `machine`. */
  list(machine: MachineRef, bare: string): Promise<PeersRead>;
  /** The answer `peers.standing` gives, for the remote lane B adapter's resume of a thread (§9). */
  standing(machine: MachineRef, bare: string): Promise<Standing>;
  revision(): number;
  holding(): boolean;
  /** What the Fleet page's projection reads through (../fleet/index.ts), so one listing and one hold serve both. */
  shared: SharedListing;
  stop(): void;
}

export interface SharedListing {
  /** Holds the listing for a window that shows sessions, by its client, or lets it go. */
  watch(client: ClientRef, on: boolean): void;
  /** The kept listing, read first where it is stale; null where `mawsd` did not answer or does not stream. */
  listing(): Promise<WireListingRead | null>;
  /** What a projection joins rows with now, but for the names of the org's machines (`refOf`), which are read once a change. */
  joins(refOf: RefOf): Joins;
  refOf(): Promise<RefOf>;
  /** What the listing says may have moved: `rows`, the listing itself (or `mawsd` streams again), else what it is joined with. */
  onRaised(listener: (moved: { rows: boolean; reader: boolean }) => void): () => void;
}

const joinKey = (record: { appId: string; engineSessionId: string | null; continuedFrom?: readonly string[] }) => `${record.engineSessionId ?? ''}\0${(record.continuedFrom ?? []).join(',')}`;

export function startPeers(deps: PeersDeps): Peers {
  const now = deps.now ?? (() => new Date());
  const offs: (() => void)[] = [];
  let stopped = false;
  let revision = 0;
  const raisedListeners = new Set<(moved: { rows: boolean; reader: boolean }) => void>();
  const raise = (reader: boolean, rows = false) => {
    if (stopped) return;
    revision += 1;
    deps.emit({ revision, reader });
    for (const listener of [...raisedListeners]) listener({ rows, reader });
  };

  // ---- what the kept listing holds, for the arrival signal ----

  let listed = new Set<string>(); // the sessions of the last listing main was handed
  let published = new Map<string, string>(); // its rows, by machine name and session, to the spawner each publishes
  const rowKey = (row: SminosRow) => `${row.machine}\0${row.session}`;
  const heard = (read: WireListingRead) => {
    if (!read.ok) return;
    listed = new Set(read.rows.map((row) => row.session));
    const next = new Map<string, string>();
    for (const row of read.rows) {
      const spawner = row.origin?.spawnerSession;
      if (typeof spawner === 'string') next.set(rowKey(row), `${row.by_machine ?? ''}\0${spawner}`);
    }
    // a row still listed that no longer publishes the spawner it did: an edge a window holds may be one the reader may
    // no longer see, though no held listing left
    const present = new Set(read.rows.map(rowKey));
    const withdrawn = [...published].some(([key, spawner]) => present.has(key) && next.get(key) !== spawner);
    published = next;
    if (withdrawn) raise(true);
  };

  // ---- the hold ----

  const watches = new Map<string, { sessions: Set<string>; unfollow(): void }>(); // by window client
  const showing = new Map<string, () => void>(); // window clients that show sessions, to what stops following each
  let held = false;
  const hold = (on: boolean) => {
    void deps.invoke('peers.hold', { on }).then((answer) => {
      if (!answer.ok) deps.log(`peers: the hold (${on ? 'on' : 'off'}) was not taken: ${answer.error.code}`);
    });
  };
  const holdChanged = () => {
    const want = !stopped && (showing.size > 0 || [...watches.values()].some((watch) => watch.sessions.size > 0));
    if (want === held) return;
    held = want;
    hold(want);
  };
  const dirty = (why: 'turn-ended' | 'arrival', session?: string) => {
    if (!held) return;
    void deps.invoke('peers.dirty', session === undefined ? { why } : { why, session });
  };

  // ---- the revision's sources ----

  // asks that came while `mawsd` did not stream, each answered once it streams again (after its raise), its wait runs
  // out, or main stops
  const unstreamed = new Set<() => void>();
  const streamed = () => {
    for (const answer of [...unstreamed]) answer();
  };
  offs.push(deps.onListingChanged(() => raise(false, true)));
  offs.push(
    deps.onStreaming(() => {
      if (held) hold(true); // a `mawsd` that streams again holds nothing of main's until asked
      raise(false, true);
      streamed();
    }),
  );

  const joins = new Map<string, string>(deps.view.records().map((record) => [record.appId, joinKey(record)]));
  const engines = new Set<string>(deps.view.records().flatMap((record) => (record.engineSessionId === null ? [] : [record.engineSessionId])));
  offs.push(
    deps.view.on('record', (appSessionId, record) => {
      const was = joins.get(appSessionId);
      const next = record === null ? undefined : joinKey(record);
      if (was === next) return;
      if (next === undefined) joins.delete(appSessionId);
      else joins.set(appSessionId, next);
      const engine = record?.engineSessionId ?? null;
      if (engine !== null && !engines.has(engine)) {
        engines.add(engine);
        if (!listed.has(engine)) dirty('arrival', engine);
      }
      raise(false); // this Mac's own records: what the reader may see of them is no reader's choice
    }),
  );

  const heldKeys = (rows: OrgRows) => new Map(rows.rows.map((row) => [`${row.machine}/${row.session}`, row] as const));
  let lastRows = heldKeys(deps.rows.rows());
  let lastMember = deps.rows.rows().member;
  offs.push(
    deps.rows.onRows(() => {
      const rows = deps.rows.rows();
      const next = heldKeys(rows);
      const shrunk = rows.member !== lastMember || [...lastRows.entries()].some(([key, row]) => next.get(key)?.lane !== row.lane);
      const grew = [...next.keys()].filter((key) => !lastRows.has(key));
      if (!shrunk && grew.length === 0) return;
      for (const key of grew) {
        const row = next.get(key)!;
        if (row.lane === 'A' && !listed.has(row.session)) dirty('arrival', row.session);
        else if (row.lane === 'B') dirty('arrival');
      }
      lastRows = next;
      lastMember = rows.member;
      raise(shrunk);
    }),
  );

  const remoteKey = (record: RemoteRecord) => `${record.machine}/${record.appSessionId}\0${record.engineSessionId ?? ''}\0${record.continuedFrom.join(',')}`;
  let lastRemote = new Set(deps.remote.records().map(remoteKey));
  offs.push(
    deps.remote.onRecords(() => {
      const next = new Set(deps.remote.records().map(remoteKey));
      const shrunk = [...lastRemote].some((key) => !next.has(key));
      const grew = [...next].some((key) => !lastRemote.has(key));
      lastRemote = next;
      if (shrunk || grew) raise(shrunk);
    }),
  );

  // the org state's names, worked out again at each change of the session (a sign-in, a head adopted)
  let names: { head: unknown; certificates: unknown; refOf: Promise<RefOf> } | null = null;
  const refOf = (): Promise<RefOf> => {
    const current = deps.session.current();
    if (current === null) return Promise.resolve(NO_NAMES); // signed out: only this Mac's rows
    const head = current.view.head();
    const certificates = current.view.certificates();
    if (names === null || names.head !== head || names.certificates !== certificates) names = { head, certificates, refOf: namesOf(head.state, certificates, now()).catch(() => NO_NAMES) };
    return names.refOf;
  };
  offs.push(deps.session.onChanged(() => raise(true)));

  // ---- the answer ----

  const failure = (at: number, detail: string): PeersRead => ({ ok: false, revision: at, why: 'failed', detail });
  // An ask while `mawsd` does not stream sends nothing: the link would keep the read for the next, where it would go out
  // ahead of a hold's release. It is answered when `mawsd` streams again, below the raise that streaming makes, so the
  // window drops it and asks again, and draws no failure meanwhile, as it drew none for a read the link kept. A `mawsd`
  // that does not stream within the listing read's own budget, the bound that read had, is a failure the window draws
  // with Try again (the streaming, when it comes, raises and the window asks again).
  const unstreamedAnswer = (at: number): Promise<PeersRead> =>
    new Promise((resolve) => {
      const answer = () => {
        clearTimeout(timer);
        unstreamed.delete(answer);
        resolve(failure(at, 'MAWS could not reach the listing.'));
      };
      const timer = setTimeout(answer, deps.streamWaitMs);
      unstreamed.add(answer);
    });

  async function list(machine: MachineRef, bare: string): Promise<PeersRead> {
    const at = revision; // the inputs read below are the ones of this revision or a later one: a later raise drops this answer
    if (!held) return { ok: false, revision: at, why: 'not-watching', detail: 'Peers are read only for a session a window watches.' };
    if (!deps.streaming()) return unstreamedAnswer(at);
    const answer = await deps.invoke('peers.listing', undefined);
    if (!answer.ok) {
      deps.log(`peers: the listing was not answered: ${answer.error.code}`); // the code alone: the message may name a path
      return failure(at, 'MAWS could not reach the listing.');
    }
    const listing = answer.value;
    heard(listing);
    if (!listing.ok) return { ok: false, revision: at, why: listing.why, detail: listing.detail };
    const resolve = await refOf();
    const read = () => joinsOf({ local: deps.local, records: deps.view.records(), held: deps.rows.rows().rows, remote: deps.remote.records(), refOf: resolve });
    let rows: readonly SminosRow[] = listing.rows;
    let made = read();
    let shown = shownOf(made, machine, bare, rows);
    if (shown !== null && held && wantsHistory(rows, shown)) {
      if (!deps.streaming()) return unstreamedAnswer(at);
      const history = await deps.invoke('peers.history', undefined);
      if (history.ok && history.value.ok) rows = withHistory(listing.rows, history.value.rows);
      made = read();
      shown = shownOf(made, machine, bare, rows);
    }
    if (shown === null) return { ok: true, revision: at, readAt: listing.readAt, spawner: null, spawned: [] };
    return { ok: true, revision: at, readAt: listing.readAt, ...project(made, rows, shown) };
  }

  // ---- where a thread stands, before the renderer starts an engine for it (M3; §9) ----

  // sminos's state words MAWS knows, as a standing; any other is unknown
  const STANDING: ReadonlyMap<string, Standing> = new Map<string, Standing>([
    ['busy', 'live'],
    ['idle', 'live'],
    ['waiting', 'live'],
    ['stopped', 'stopped'],
    ['retired', 'ended'],
    ['gone', 'ended'],
  ]);

  // From a read made for the ask (`peers.fresh`, which needs no hold), never the kept listing however new: a thread
  // retired a second before the owner types in its tab is ended. This Mac's session by its record's engine id, or a
  // continued one; another machine's by the one row whose target, as this reader may see it, is the address asked. A
  // session the read has no row of is ended; a read that failed, or a local id main has no record of, is unknown.
  async function standing(machine: MachineRef, bare: string): Promise<Standing> {
    const answer = await deps.invoke('peers.fresh', undefined);
    if (!answer.ok) {
      deps.log(`peers: the standing's read was not answered: ${answer.error.code}`);
      return 'unknown';
    }
    const listing = answer.value;
    heard(listing);
    if (!listing.ok) return 'unknown';
    let row: SminosRow | undefined;
    if (machine === deps.local) {
      const records = deps.view.records();
      const record = records.find((r) => r.appId === bare);
      if (record === undefined || record.engineSessionId === null) return 'unknown';
      // a continued id another record holds as its current session is that record's conversation, never this one's
      const continued = (record.continuedFrom ?? []).filter((id) => !records.some((r) => r.appId !== bare && r.engineSessionId === id));
      for (const id of [record.engineSessionId, ...continued]) {
        row ??= listing.rows.find((r) => r.local && r.session === id);
      }
    } else {
      const joins = joinsOf({ local: deps.local, records: deps.view.records(), held: deps.rows.rows().rows, remote: deps.remote.records(), refOf: await refOf() });
      const address = addressOf(machine, bare);
      row = listing.rows.find((r) => targetOf(joins, r)?.target === address);
    }
    if (row === undefined) return 'ended';
    return STANDING.get(row.state) ?? 'unknown'; // a word newer than this MAWS admits no launch
  }

  // ---- the wake, and its receipt (M4; §9) ----

  const WAKE = {
    notHere: 'Peers wakes only a session of this Mac; nothing was sent.',
    noRecord: 'MAWS holds no record of this session; nothing was sent.',
    unread: 'Peers could not read sminos’s listing; nothing was sent.',
    notThread: 'sminos does not list it as a thread of this Mac; nothing was sent.',
    moved: 'This session moved to another conversation since it was shown; nothing was sent.',
    unreached: 'MAWS lost its way to sminos while it sent; the message may already be recorded.',
  } as const;
  const refusedWake = (words: string): Woken => ({ outcome: 'refused', words, id: null });
  const sentTo = new Map<string, { appId: string; session: string }>(); // a recorded message's id: the session it went to

  // `drawn`: the engine session the window drew the peer with; main sends to no other.
  async function wake(machine: MachineRef, bare: string, drawn: string, text: string): Promise<Woken> {
    if (machine !== deps.local) return refusedWake(WAKE.notHere);
    const record = deps.view.records().find((r) => r.appId === bare);
    if (record === undefined || record.engineSessionId === null) return refusedWake(WAKE.noRecord);
    if (record.engineSessionId !== drawn) return refusedWake(WAKE.moved); // a `/clear` bound it to another before main heard the ask
    const answer = await deps.invoke('peers.listing', undefined);
    if (!answer.ok) deps.log(`peers: the wake's listing was not answered: ${answer.error.code}`);
    const listing = answer.ok ? answer.value : null;
    if (listing === null || !listing.ok) return refusedWake(WAKE.unread);
    heard(listing);
    const resolve = await refOf();
    // after every read, the record still holds the session the owner asked for: never one it continued from, which can
    // be reopened as a record of its own before main hears of it, nor another a `/clear` bound it to (§9)
    const session = drawn;
    if (deps.view.records().find((r) => r.appId === bare)?.engineSessionId !== session) return refusedWake(WAKE.notThread);
    const joins = joinsOf({ local: deps.local, records: deps.view.records(), held: deps.rows.rows().rows, remote: deps.remote.records(), refOf: resolve });
    const row = listing.rows.find((r) => r.local && r.session === session);
    if (row === undefined || row.thread === null || targetOf(joins, row)?.target !== addressOf(deps.local, bare)) return refusedWake(WAKE.notThread);
    const sent = await deps.invoke('peers.send', { session: row.session, text });
    if (!sent.ok) {
      deps.log(`peers: the wake's send was not answered: ${sent.error.code}`);
      return { outcome: 'unknown', words: WAKE.unreached, id: null };
    }
    if (sent.value.id !== null) {
      sentTo.set(sent.value.id, { appId: bare, session: row.session });
      if (sentTo.size > 200) sentTo.delete(sentTo.keys().next().value!);
    }
    return sent.value;
  }

  // The record a session belongs to now: the one that holds it, else the one that continued from it.
  const holderOf = (session: string): string | null => {
    const records = deps.view.records();
    return (records.find((r) => r.engineSessionId === session) ?? records.find((r) => r.continuedFrom?.some((id) => id === session)))?.appId ?? null;
  };

  // Only for a message main's wake sent to this peer, while its session still belongs to it: a window cannot ask of any
  // other id, nor of a session that has since become another record's.
  async function receipt(machine: MachineRef, bare: string, id: string): Promise<boolean> {
    if (machine !== deps.local) return false;
    const sent = sentTo.get(id);
    const stands = () => sent !== undefined && sentTo.get(id) === sent && sent.appId === bare && holderOf(sent.session) === bare;
    if (!stands()) return false;
    const answer = await deps.invoke('peers.seen', { session: sent!.session, id });
    if (!answer.ok) deps.log(`peers: the receipt was not answered: ${answer.error.code}`);
    return answer.ok && answer.value.seen && stands(); // and still so once the transcript was read
  }

  // ---- the window's commands ----

  deps.register('peers.list', ({ appSessionId }, { target }) => list(target, appSessionId));
  deps.register('peers.watch', ({ on, appSessionId }, { client, target }) => {
    const key = `${target}/${appSessionId}`;
    let watch = watches.get(client.id);
    if (watch === undefined) {
      if (!on) return;
      const made = { sessions: new Set<string>(), unfollow: () => {} };
      watches.set(client.id, made);
      made.unfollow = client.onGone(() => {
        if (watches.get(client.id) !== made) return;
        watches.delete(client.id);
        holdChanged();
      });
      if (!watches.has(client.id)) return; // a client already gone holds nothing
      watch = made;
    }
    if (on) watch.sessions.add(key);
    else watch.sessions.delete(key);
    holdChanged();
  });
  deps.register('peers.touch', () => dirty('turn-ended'));
  deps.register('peers.standing', async ({ appSessionId }, { target }) => ({ standing: await standing(target, appSessionId) }));
  deps.register('peers.wake', ({ appSessionId, session, text }, { target }) => wake(target, appSessionId, session, text));
  deps.register('peers.receipt', async ({ appSessionId, id }, { target }) => ({ seen: await receipt(target, appSessionId, id) }));

  const inputs = (resolve: RefOf) => joinsOf({ local: deps.local, records: deps.view.records(), held: deps.rows.rows().rows, remote: deps.remote.records(), refOf: resolve });
  const shared: SharedListing = {
    watch(client, on) {
      if (!on) {
        const unfollow = showing.get(client.id);
        showing.delete(client.id);
        unfollow?.();
      } else if (!showing.has(client.id)) {
        showing.set(client.id, () => {});
        const unfollow = client.onGone(() => {
          if (showing.delete(client.id)) holdChanged();
        });
        if (showing.has(client.id)) showing.set(client.id, unfollow); // a client already gone shows nothing
      }
      holdChanged();
    },
    async listing() {
      if (!deps.streaming()) return null; // the link would keep the read for the next (`list`)
      const answer = await deps.invoke('peers.listing', undefined);
      if (!answer.ok) {
        deps.log(`peers: the listing was not answered: ${answer.error.code}`);
        return null;
      }
      heard(answer.value);
      return answer.value;
    },
    joins: inputs,
    refOf,
    onRaised: (listener) => (raisedListeners.add(listener), () => void raisedListeners.delete(listener)),
  };

  return {
    shared,
    list,
    standing,
    revision: () => revision,
    holding: () => held,
    stop() {
      if (stopped) return;
      for (const off of offs) off();
      for (const watch of watches.values()) watch.unfollow();
      watches.clear();
      for (const unfollow of showing.values()) unfollow();
      showing.clear();
      raisedListeners.clear();
      if (held) hold(false);
      held = false;
      stopped = true;
      streamed();
    },
  };
}
