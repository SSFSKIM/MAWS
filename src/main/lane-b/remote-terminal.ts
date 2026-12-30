// The record of a session a terminal holds on another machine
// (docs/doperpowers/specs/2026-12-23-remote-terminal-records-design.md). Its conversation is remote lane A's, under the
// engine session id its tab is named by (`E` here); its files, git, tasks and artifacts are that machine's services',
// under the app session id its index keeps the record by (`P`). This module, per session a tab holds:
//
// - asks the machine which record is `E`'s (`session.terminalRecord`), only of one whose handshake lists
//   `rl2.terminal-records`, and tells the window what came of it (`remote.terminal`): the record, or which of the reasons
//   there is none. An answer that may change by itself (not known there yet, a failure) is asked again, slower each time,
//   and at the next channel; one that changes with the link or the machine's build is asked again there alone.
// - opens the session's `checkout` feed under `P` (./remote-checkout.ts), which carries the record's changes; a record
//   that names another engine session is not `E`'s any more, and the machine is asked again.
// - keeps the two ids apart: what a window asks about `E` goes to the machine about `P` (`inward`), and what the machine
//   says about `P` reaches the window about `E` (`outward`), so the window has one name for the session. Only the names
//   the record serves go inward; everything else keeps `E`, which the machine's sminos knows it by. A pair outlives its
//   tab (a terminal opened from it goes on), until the org's rows list `P` as a session MAWS runs there: then the machine's
//   MAWS took the session over, and `P` is that session's own name.
//
// Nothing is asked or opened for a session no tab holds (./remote-interest.ts' linger as for one MAWS runs).
import { sanitiseListId } from '@shared/engine/task-list';
import type { SessionRecord } from '@shared/graph/session';
import type { AppSessionId } from '@shared/graph/ids';
import { REGISTRY } from '@shared/ipc/registry';
import { TERMINAL_RECORDS_CAPABILITY, servedByTerminalRecord } from '@shared/ipc/remote-unavailable';
import type { CommandName, CommandResult, EventName, EventPayload } from '@shared/ipc/schema';
import type { TerminalStanding } from '@shared/ipc/schema/remote';
import { renamingOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import type { MainContext } from '../ipc/router';
import { dispatchOverLink } from '../machines/remote/dispatch';
import type { RemoteLink } from '../machines/remote/link';
import { ownerOf, type Retry } from '../machines/remote/owner';
import type { RemoteCheckout } from './remote-checkout';
import { createRemoteInterest } from './remote-interest';
import type { LayoutFileStore } from '../layout/store';

const renaming = renamingOf(REGISTRY);

export interface RemoteTerminalsDeps {
  local: MachineRef;
  layout: Pick<LayoutFileStore, 'get' | 'onChange'>;
  remote(machine: MachineRef): RemoteLink | null;
  /** The lane the org rows list a machine's session in, null for one they don't. */
  laneOf(machine: MachineRef, session: string): 'A' | 'B' | null;
  checkout: Pick<RemoteCheckout, 'open' | 'close'>;
  /** Told to the windows as it is: the ids here are the window's own. */
  emit<N extends 'remote.terminal' | 'fs.tasksChanged'>(machine: MachineRef, name: N, payload: EventPayload<N>): void;
  lingerMs: number;
  /** An answer that may change by itself is asked again after the first, doubling to the second. */
  retryMs?: readonly [number, number];
  log(line: string): void;
}

export interface RemoteTerminals {
  /** The tabs read again: the machines reached, or the org's rows, changed. */
  refresh(): void;
  /** The checkout feed's words on `app` (`P`); each says whether the session is one of these. */
  recordChanged(machine: MachineRef, app: string, record: SessionRecord): boolean;
  /** The feed ended for good: what the machine says of the session now is asked. */
  stopped(machine: MachineRef, app: string): boolean;
  /** The feed opened, or opened again: what changed of the session's own tasks meanwhile went untold. */
  following(machine: MachineRef, app: string): boolean;
  /**
   * The record held for `session`, null while there is none, and its word (`remote.terminal`) said again, for a page that
   * has just subscribed; undefined for a session that is not one of these.
   */
  held(machine: MachineRef, session: string): SessionRecord | null | undefined;
  /** A draft uses the terminal's address even before the index record arrives. */
  terminal(machine: MachineRef, session: string): boolean;
  /** A window's request as its machine is asked it: about `P` where it named an `E` the record serves. */
  inward(machine: MachineRef, name: CommandName, input: unknown, ctx: MainContext): { input: unknown; ctx: MainContext };
  /** The machine's answer, or event, as the window has it: about `E` where it named its `P`. */
  answer(machine: MachineRef, name: CommandName, result: CommandResult<CommandName>): CommandResult<CommandName>;
  outward<N extends EventName>(machine: MachineRef, name: N, payload: EventPayload<N>): EventPayload<N>;
  /** The terminal session whose record `app` is, as its windows name it; null for no such record. */
  sessionOf(machine: MachineRef, app: string): string | null;
  /** `session` as its machine names it. */
  machineId<T extends string>(machine: MachineRef, session: T): T;
  stop(): void;
}

type Entry = {
  machine: MachineRef;
  session: string;
  link: RemoteLink;
  standing: TerminalStanding;
  record: SessionRecord | null;
  /** The app session its feed is open under. */
  fed: string | null;
  asks: number;
  /** The next ask, after an answer that may change by itself. */
  again: Retry;
  off(): void;
};

export function createRemoteTerminals(deps: RemoteTerminalsDeps): RemoteTerminals {
  const retryMs = deps.retryMs ?? [2_000, 60_000];
  const entries = new Map<string, Entry>();
  /** Per machine, `P` by `E` and `E` by `P`. */
  const pairs = new Map<MachineRef, { app: Map<string, string>; session: Map<string, string> }>();
  let stopped = false;
  const keyOf = (machine: MachineRef, session: string) => `${machine}/${session}`;

  function pair(machine: MachineRef, session: string, app: string): void {
    let held = pairs.get(machine);
    if (held === undefined) pairs.set(machine, (held = { app: new Map(), session: new Map() }));
    unpair(machine, session);
    held.app.set(session, app);
    held.session.set(app, session);
  }
  function unpair(machine: MachineRef, session: string): void {
    const held = pairs.get(machine);
    const app = held?.app.get(session);
    if (held === undefined || app === undefined) return;
    held.app.delete(session);
    held.session.delete(app);
  }
  const appOf = (machine: MachineRef, session: string): string | null => pairs.get(machine)?.app.get(session) ?? null;
  /** `E` for a `P` that is still a terminal session's. */
  const sessionOf = (machine: MachineRef, app: string): string | null => {
    const session = pairs.get(machine)?.session.get(app);
    return session === undefined || deps.laneOf(machine, app) === 'B' ? null : session;
  };
  const hasPairs = (machine: MachineRef) => (pairs.get(machine)?.app.size ?? 0) > 0;

  /** The record as the window has it, under the session's own id. */
  const said = ({ record, session }: Entry): SessionRecord | null => (record === null ? null : { ...record, appId: session as AppSessionId });
  function tell(entry: Entry): void {
    deps.emit(entry.machine, 'remote.terminal', { appSessionId: entry.session as AppSessionId, standing: entry.standing, record: said(entry) });
  }
  function stand(entry: Entry, standing: TerminalStanding, record: SessionRecord | null): void {
    if (entry.standing === standing && entry.record === record) return;
    entry.standing = standing;
    entry.record = record;
    tell(entry);
  }
  const live = (entry: Entry) => !stopped && entries.get(keyOf(entry.machine, entry.session)) === entry;

  function unfeed(entry: Entry): void {
    if (entry.fed !== null) deps.checkout.close(entry.machine, entry.fed);
    entry.fed = null;
  }
  /** No record any more, whatever the machine said last. */
  function without(entry: Entry, standing: Exclude<TerminalStanding, 'held' | 'away'>): void {
    unfeed(entry);
    unpair(entry.machine, entry.session);
    stand(entry, standing, null);
  }
  const later = (entry: Entry) => entry.again.later(() => void ask(entry));

  async function ask(entry: Entry): Promise<void> {
    const { machine, session, link } = entry;
    const mine = ++entry.asks;
    entry.again.stop();
    const peers = link.peerCapabilities();
    if (peers === null) return void (link.state() !== 'up' && stand(entry, 'away', entry.record)); // the next channel asks
    if (!peers.includes(TERMINAL_RECORDS_CAPABILITY)) return without(entry, 'too-old');
    const result = await dispatchOverLink(link, 'session.terminalRecord', { session });
    if (!live(entry) || entry.asks !== mine) return;
    if (!result.ok) {
      const refusal = (result.error.issues as { refusal?: unknown } | undefined)?.refusal;
      if (refusal === 'grade') return without(entry, 'no-access');
      if (refusal === 'not-offered') return without(entry, 'too-old'); // the channel changed to an older one meanwhile
      deps.log(`remote terminal ${link.name}/${session}: its record could not be read (asked again): ${result.error.message}`);
      if (entry.record === null) stand(entry, link.state() === 'up' ? 'failed' : 'away', null);
      return later(entry);
    }
    const record = result.value as SessionRecord | null;
    if (record === null || record.engineSessionId !== session) {
      without(entry, 'not-known'); // its machine has not discovered it yet, or its record went on to another engine session
      return later(entry);
    }
    entry.again.reset();
    if (entry.fed !== null && entry.fed !== record.appId) unfeed(entry);
    pair(machine, session, record.appId);
    ownerOf(link).alias(record.appId, session); // RW4
    stand(entry, 'held', record);
    entry.fed = record.appId;
    deps.checkout.open(link, record.appId);
  }

  function open(machine: MachineRef, session: string): void {
    const key = keyOf(machine, session);
    const link = deps.remote(machine);
    if (link === null || entries.has(key)) return;
    const entry: Entry = { machine, session, link, standing: 'reading', record: null, fed: null, asks: 0, again: ownerOf(link).retry({ backoffMs: retryMs }), off: () => {} };
    entries.set(key, entry);
    const offState = link.onState((state) => {
      if (!live(entry) || state === 'up') return;
      if (link.ended() === 'removed') without(entry, 'no-access'); // RW4: this Mac's access there was taken away
      else stand(entry, 'away', entry.record);
    });
    // A channel's peer may be another build than the last one's. While the record is held the feed, opened again on
    // the channel, reads it afresh.
    const offChannel = link.onChannel((event) => {
      if (event !== 'current' || !live(entry)) return;
      if (entry.standing === 'held' && link.peerCapabilities()?.includes(TERMINAL_RECORDS_CAPABILITY) === true) return;
      entry.again.reset();
      void ask(entry);
    });
    // RW4: the person's access to the session was taken away, as its conversation's own stream said (lane A's), or given back
    const offBarred = ownerOf(link).onBarred((of, barred) => {
      if (of !== session || !live(entry)) return;
      entry.asks += 1; // what was asked is not taken
      if (barred) without(entry, 'no-access');
      else void ask(entry);
    });
    entry.off = () => {
      offState();
      offChannel();
      offBarred();
    };
    tell(entry);
    void ask(entry);
  }

  function close(machine: MachineRef, session: string): void {
    const key = keyOf(machine, session);
    const entry = entries.get(key);
    if (entry === undefined) return;
    entries.delete(key);
    entry.off();
    entry.again.stop();
    unfeed(entry);
    if (deps.remote(machine) === entry.link) return;
    // RW4: its machine left the roster (signed out, or this Mac's access there ended): nothing of it is kept
    unpair(machine, session);
    entry.record = null;
    entry.standing = 'away';
    tell(entry);
  }

  /** Every session the rows have listed as a terminal's here: rows that are away for a moment let none of them go. */
  const terminals = new Set<string>();
  const interest = createRemoteInterest({
    layout: deps.layout,
    local: deps.local,
    isRemote: (machine) => deps.remote(machine) !== null,
    // read the other way round: what this interest leaves alone is every session that is not a terminal's
    isLaneA: (machine, session) => {
      const key = keyOf(machine, session);
      const lane = deps.laneOf(machine, session);
      if (lane === 'A') terminals.add(key);
      else if (lane === 'B') terminals.delete(key);
      return !terminals.has(key);
    },
    lingerMs: deps.lingerMs,
    open,
    close,
  });

  /** The entry whose record `app` is, by the pair. */
  const entryOf = (machine: MachineRef, app: string): Entry | null => {
    const session = pairs.get(machine)?.session.get(app);
    const entry = session === undefined ? undefined : entries.get(keyOf(machine, session));
    return entry?.fed === app ? entry : null;
  };

  return {
    refresh: () => interest.refresh(),
    recordChanged(machine, app, record) {
      const entry = entryOf(machine, app);
      if (entry === null) return false;
      if (record.engineSessionId === entry.session) stand(entry, 'held', record);
      else void ask(entry);
      return true;
    },
    stopped(machine, app) {
      const entry = entryOf(machine, app);
      if (entry === null) return false;
      entry.fed = null;
      void ask(entry);
      return true;
    },
    following(machine, app) {
      const entry = entryOf(machine, app);
      if (entry === null) return false;
      deps.emit(machine, 'fs.tasksChanged', { listId: sanitiseListId(entry.session) });
      return true;
    },
    held(machine, session) {
      const entry = entries.get(keyOf(machine, session));
      // listed as a terminal's, and its tab not followed yet: opening it says the word
      if (entry === undefined) return deps.laneOf(machine, session) === 'A' ? null : undefined;
      tell(entry);
      return said(entry);
    },
    terminal(machine, session) {
      return deps.laneOf(machine, session) === 'A' || terminals.has(keyOf(machine, session));
    },
    inward(machine, name, input, ctx) {
      if (!hasPairs(machine) || !servedByTerminalRecord(name)) return { input, ctx };
      const to = (id: string) => appOf(machine, id) ?? id;
      return { input: renaming.input(name)(input, to), ctx: ctx.session === undefined ? ctx : { ...ctx, session: to(ctx.session) as AppSessionId } };
    },
    answer(machine, name, result) {
      if (!result.ok || !hasPairs(machine) || !servedByTerminalRecord(name)) return result;
      return { ...result, value: renaming.output(name)(result.value, (id) => sessionOf(machine, id) ?? id) } as CommandResult<CommandName>;
    },
    outward(machine, name, payload) {
      if (!hasPairs(machine)) return payload;
      return renaming.event(name)(payload, (id) => sessionOf(machine, id) ?? id);
    },
    sessionOf,
    machineId: (machine, session) => (appOf(machine, session) ?? session) as typeof session,
    stop() {
      stopped = true;
      interest.stop();
      for (const entry of entries.values()) {
        entry.off();
        entry.again.stop();
      }
      entries.clear();
      pairs.clear();
    },
  };
}
