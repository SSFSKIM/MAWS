// The one subscription point that feeds the shell's stores from X2 events (C5 execution document, Renderer stores).
// C1's ordering rule: every event is subscribed before any snapshot command runs; each snapshot then reconciles with
// the events that raced it inside its store (by revision for sessions, projects and digests; by buffer and replay for
// attention). The layout hydrates once the sessions are known, so a persisted tab of a vanished session is dropped (one
// in no list is asked for: an archived session's space is kept, `goneOf`), unless a registered tab retention (C10's) keeps it.
// P5 O6 M4: the subscriptions are made once, and each event goes to the partition of the machine it came from; each
// machine's snapshots are taken when its link comes up, and again for each new generation of it (`connectShell`).
// P5 O8 M2 (docs/doperpowers/plans/2026-10-28-p5-o8-org-interface.md, "The snapshot rule"): the org's rows (`org.rows`,
// `org.rows.changed`) fill the sessions store's listed partition; a machine they cover takes no record snapshot and loads
// when they have.
// P5 O7 M2 (docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, Interfaces §K): `remote.session`, main's word on a
// lane B session it streams from another machine, into that store (lane-b/remote-session.ts). Subscribed here with the
// events main says alongside it, so a remote pane's opening read (lane-b/remote-connect.ts, mounted after) comes after
// them all and what main says again for it is heard.
// P5 O7 M6 (the same document, M6 "The feed"): `remote.attention`, another machine's attention feed, into the attention
// store's partition of that machine; the feed's per-session changes arrive as that machine's `attention.changed`.
// The project registry (docs/doperpowers/plans/2026-11-10-project-registry.md, Interfaces §J): main's `org.projects` and
// `org.projects.changed`, each the whole value, into the sessions store (`applyRegistry`), and a layout key that is no
// row's any more moves whole to its successor (§J.2, `successorOf`), once this Mac's own projects are in.
import type { AppSessionId, ProjectId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import type { EventPayload, MawsBridge, SessionDigest } from '@shared/ipc/schema';
import type { IpcError } from '@shared/ipc/errors';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { OrgProjects, OrgRows } from '@shared/ipc/schema/org';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { currentTabRetention } from '../keymap/actions-runtime';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { useAttention } from '../stores/attention';
import { createFreshness, type Freshness } from '../stores/freshness';
import { useLayout } from '../stores/layout';
import { usePanelHost } from '../panel/host'; // UX wave U8b
import { useMachines } from '../stores/machines';
import { forgetSheets, listSheets } from '../stores/sheet'; // the question sheet's C6.2
import { SHEET_CAPABILITY } from '@shared/ipc/remote-unavailable'; // the question sheet's C6.2
import { useSessions } from '../stores/sessions';
import { startSavedCopies } from '../lane-b/saved-copy'; // RW5
import { startLiveWords } from '../lane-b/live-word'; // the UX wave, U9 (S-05)
import { applyRemoteTerminal } from '../lane-a/terminal-records';
import { resumeRemoteDraft } from '../lane-b/remote-drafts';
import { forgetMachineContent, forgetMoved, forgetSessionContent } from '../lane-b/access-forget'; // RW4
import { applyRemoteSession, applyRemoteView, holdsRemoteStatus, keepsRemoteStatus, remoteViewOf } from '../lane-b/remote-session'; // P5 O7 M2; RW4: a session's view
import { machineOfRow, selectOrgIndex, setKeyOfProject, successorOf, type RowKey } from '../stores/org-projects'; // P5 O6 M5; the project registry: successorOf
import { displayTitle } from '../sessions/title'; // P5 O6 M2: a session tab's last-known title
import type { RekeyOf } from '../stores/layout-model';
import { NO_PROJECT } from '@shared/ipc/schema/layout';
import { ipc } from './client';
import { connectDepartures } from './departures';
import { askUntilAnswered } from './until-answered';
import { followPlaces, tabsOfFolder } from './place'; // RW9 F1
import { connectChosenFolders } from '../sessions/chosen-folder';
import { connectOwedEnds } from '../terminal/owed-ends'; // RW9 F5
import { tellPlaceWork } from '../terminal/before-chat';
import { connectElsewhere } from '../sessions/spawn-target';
// C8a start
import { checkoutsOf } from './git-at';
import { entryOf, onWatchedAgain, useGit } from '../stores/git';
import { queryClient } from './query';
import type { ScmStatus } from '@shared/ipc/schema/scm';
import { workingFolder } from '@shared/sessions/working-folder';
import { invalidateScmQueries, refreshPublishedPrState /* P5 E312 */, resetScmQueries, SCM_STATUS_QUERIES, scmStatusKey } from '../tools/scm/queries';
// C8a end
// C8c start
import { useFiles } from '../tools/code/files/store';
import { useBranchReads } from '../tools/code/review/branch-read'; // UX wave U5b-2
import { useViewer } from '../tools/code/viewer/viewer-store';
// C8c end
// E5 start
import { pushUnsavedFiles, unsavedFailures } from '../tools/code/viewer/viewer-store';
// E5 end
// C8b start
import { agentWorkClient, type AgentWorkClient } from '../tools/agents/client';
// C8b end

export interface ShellStores {
  sessions: typeof useSessions;
  attention: typeof useAttention;
  layout: typeof useLayout;
  machines: typeof useMachines; // P5 O6 M4
}

// Debt wave 5 (the cold first paint): the record side's events (records, removals, projects, digests, the discovery
// pass's progress) are applied together once per window rather than one by one, so a flood of them (a cold index
// announces every session in the store, twice over with its seed digests) costs the page one store write per kind and
// one render per window instead of one render per event. 0 applies each event as it arrives. A snapshot reply applies
// after the window's events that preceded it, and the layout's hydration drains the window once its reads are in and
// before it captures the early changes it replays, so its tab check sees every event received and the removals the
// drain makes are replayed with the rest.
export const SHELL_BATCH_MS = 16;

// P5 O6 M4: each queued event keeps the machine it came from, whose partition it is applied to.
type Queued = { m: MachineRef } & (
  | { t: 'changed'; e: EventPayload<'session.changed'> }
  | { t: 'removed'; e: EventPayload<'session.removed'> }
  | { t: 'projects'; e: EventPayload<'session.projects.changed'> }
  | { t: 'digest'; d: SessionDigest }
);

// P5 O6 M4 (docs/doperpowers/plans/2026-10-27-p5-o6-machine-dimension.md, "`connectShell` per machine"): what the shell
// knows of one machine's link. The local machine's is up for the app's life, generation 0; another's follows
// `machines.changed`.
interface Link {
  up: boolean;
  generation: number | null; // the generation whose snapshot was taken (or is being), null before the first
  freshness: Freshness; // advanced when the link goes down or comes up anew, so a reply from before applies nothing
  hostState: EventPayload<'engine.hostState'>['state'] | null; // E10: its engine host's last state heard (unknown: null)
  departures: number; // E10: how often its engine host was heard leaving ready; a table read before the latest is stale
}

// Another machine's word that this window has nothing to read there: a session it does not have, or does not let it see. Any
// other refusal (its link closing, a machine busy or restarting) says nothing of the session.
const refusedAsGone = (error: IpcError): boolean => (error.issues as { refusal?: unknown } | null | undefined)?.refusal === 'grade';
/** How soon a session nobody could answer for is asked about again. */
export const ASK_AGAIN_MS = 60_000;

export function connectShell(
  client: MawsBridge = ipc,
  stores: ShellStores = { sessions: useSessions, attention: useAttention, layout: useLayout, machines: useMachines },
  { batchMs = SHELL_BATCH_MS }: { batchMs?: number } = {},
): () => void {
  const sessions = () => stores.sessions.getState();
  const attention = () => stores.attention.getState();
  const local = client.localMachine;
  const connection = createFreshness();
  let connected = true;
  const on: MawsBridge['on'] = (name, listener) => client.on(name, (payload, from) => connected && listener(payload, from));
  const rosterFreshness = createFreshness(); // advanced by every `machines.changed`, which a `machines.list` answer must not undo
  const rowsFreshness = createFreshness(); // P5 O8 M2: advanced by every `org.rows.changed`, which an `org.rows` answer must not undo
  const registryFreshness = createFreshness(); // the project registry: advanced by every `org.projects.changed`, as the rows'
  const links = new Map<MachineRef, Link>();
  const linkOf = (machine: MachineRef): Link => {
    let link = links.get(machine);
    if (!link) links.set(machine, (link = { up: machine === local, generation: null, freshness: createFreshness(), hostState: null, departures: 0 }));
    return link;
  };

  // l1-sessions-13: an archive main made on its own (the project command's, the inactivity sweep's) leaves the session's
  // space, which is kept for its return (session tabs, 2026-12-22), as the renderer's own archive does, when the store took
  // the change (a stale one leaves the record) and it is the owner's archive (`update`; a transcript gone from disk archives
  // as `facts`, and stays on screen). Only an archive of a record held unarchived counts, so hydration's snapshot and the
  // archived records it lists change nothing.
  const leaveArchived = (events: EventPayload<'session.changed'>[], before: ReadonlyMap<AppSessionId, { archived: boolean }>) => {
    const after = sessions().records;
    const closed = new Set<AppSessionId>();
    for (const { record, cause } of events) {
      const id = record.appId;
      if (cause !== 'update' || !record.archived || closed.has(id)) continue;
      if (before.get(id)?.archived === false && after.get(id)?.archived === true) {
        closed.add(id);
        stores.layout.getState().goBackFrom(id, (other) => sessions().records.get(other)?.archived === true);
      }
    }
  };

  // UX wave U8c-2 (M4 decision 2): the card's pull-request row and Source control read `scm.status` and `scm.pr.state` by
  // the session alone, so a session whose working folder the store now holds differently has both reset (fix wave 1: an
  // answer or a read still out was the checkout the agent left) and asked again; a change that leaves the folder (a
  // title, the agent's folder inside the same checkout) touches neither. The branch review (finding 7): every path that
  // replaces records runs it, a machine's changes (`ids`, the records they name) and its snapshot (every record held
  // before); the hub's rows hold no folder and replace no record.
  const askAgainWhereMoved = (before: ReadonlyMap<AppSessionId, SessionRecord>, ids: Iterable<AppSessionId> = before.keys()) => {
    const after = sessions().records;
    const moved = new Set<AppSessionId>();
    for (const id of ids) {
      const was = before.get(id);
      const now = after.get(id);
      if (was && now && was !== now && workingFolder(was).path !== workingFolder(now).path) moved.add(id);
    }
    if (moved.size > 0) resetScmQueries((appSessionId) => moved.has(appSessionId));
  };

  // In arrival order; consecutive changes and consecutive digests of one machine go to the store as one call each.
  const apply = (queue: Queued[]) => {
    for (let i = 0; i < queue.length; ) {
      const item = queue[i];
      const { m } = item;
      if (item.t === 'changed' || item.t === 'digest') {
        let j = i;
        while (j < queue.length && queue[j].t === item.t && queue[j].m === m) j++;
        const run = queue.slice(i, j);
        if (item.t === 'changed') {
          const events = run.map((q) => (q as Extract<Queued, { t: 'changed' }>).e);
          const before = sessions().records;
          sessions().applyChangedMany(events, m);
          leaveArchived(events, before);
          askAgainWhereMoved(before, events.map(({ record }) => record.appId));
        } else sessions().applyDigests(run.map((q) => (q as Extract<Queued, { t: 'digest' }>).d), m);
        i = j;
        continue;
      }
      if (item.t === 'removed') {
        // A stale removal (older than what the store knows) leaves the session, so its tabs stay too; so does a tab the
        // registered retention keeps (a rolled-back provisional record, whose tab shows the failure).
        // A session no list names (an archived one) may have a space and no record here.
        const { appSessionId: id } = item.e;
        const applied = sessions().applyRemoved(item.e, m);
        if ((applied || !(sessions().records.has(id) || sessions().listed.has(id))) && !currentTabRetention()?.retains(id)) stores.layout.getState().dropSession(id);
      } else sessions().applyProjects(item.e, m);
      i++;
    }
  };
  let queued: Queued[] = [];
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const queue = queued;
    queued = [];
    if (connected) apply(queue);
  };
  const flushNow = () => {
    if (timer) clearTimeout(timer);
    if (timer || queued.length > 0) flush();
  };
  const enqueue = (item: Queued) => {
    if (batchMs <= 0) return apply([item]);
    queued.push(item);
    timer ??= setTimeout(flush, batchMs);
  };

  const offs = [
    on('session.changed', (e, { machine: m }) => enqueue({ t: 'changed', e, m })),
    on('session.removed', (e, { machine: m }) => enqueue({ t: 'removed', e, m })),
    on('session.projects.changed', (e, { machine: m }) => enqueue({ t: 'projects', e, m })),
    on('session.digest', (d, { machine: m }) => enqueue({ t: 'digest', d, m })),
    on('session.status', (e, { machine }) => sessions().applyStatus(e, machine)),
    // P5 O7 M10 (A): the turns another machine's session streams here, which no digest says (this machine's do)
    listenToLaunch(client, { kinds: ['turn.started', 'turn.ended'] }, {
      events: ({ appSessionId, events }, { machine }) => void (connected && machine !== local && sessions().applyTurnsSeen({ appSessionId, events })),
      part: ({ appSessionId, launch }, { machine }) => void (connected && machine !== local && sessions().applyTurnsSeen({ appSessionId, events: launch.events })),
      readAgain() {}, // the latest turn seen stands until the launch, told next, tells a later one
    }),
    on('attention.changed', (e, { machine }) => attention().applyChanged(e, machine)),
    on('attention.notified', (e) => attention().applyNotified(e)),
    // P5 O7 M6: another machine's attention feed as main holds it, the whole partition and whether it is greyed (main's
    // word alone: an `up` in the roster un-greys nothing before the feed's next snapshot)
    on('remote.attention', (e) => attention().applyRemote(e)),
    on('remote.summaries', (e) => sessions().applyTold(e)), // RW10 G3
    // E10: after a reconnect with windows open (a supervisor's crash and restart, Stop all, Restart now) the process
    // table is read again when the engine host regains ready, once per transition (X13 "Main's resync"). A host leaving
    // ready takes its statuses along, as in main: the successor's table (and its connect burst, which main relays after
    // the ready event) says again what is live, and a session it no longer runs reads not live. P5 O6 M4: per machine,
    // so one machine's host leaving blanks only its own sessions' statuses (the survey's §7.11).
    on('engine.hostState', ({ state }, { machine }) => {
      const link = linkOf(machine);
      const regained = state === 'ready' && link.hostState !== 'ready';
      link.hostState = state;
      if (state !== 'ready') {
        link.departures++;
        sessions().forgetStatuses(machine);
      }
      if (regained && !sessions().listedMachines.has(machine)) readEngineTable(machine);
    }),
    on('machines.changed', ({ machines, reading }) => {
      rosterFreshness.advance();
      takeRoster(machines, reading);
    }),
    on('org.rows.changed', (rows) => {
      rowsFreshness.advance();
      takeRows(rows);
    }),
    on('org.projects.changed', (registry) => {
      registryFreshness.advance();
      takeRegistry(registry);
    }),
    // P5 O7 M2: main's word on a lane B session it streams from another machine; a stream main says idle or ended is one
    // whose status main forgot, so its status here goes too (kept through a link going down, below)
    on('remote.session', (state) => {
      applyRemoteSession(state);
      if (!holdsRemoteStatus(state)) sessions().forgetStatuses(machineOf(state.address), (appSessionId) => appSessionId !== state.address);
    }),
    // 2026-12-23: the record of a session a terminal holds on another machine, or why there is none
    on('remote.terminal', applyRemoteTerminal),
    // RW4: whether what this window shows of a session on another machine is known to be that machine's now
    on('remote.view', (word) => {
      // RW5: what it was doing as it was last seen says nothing of now; its stream brings the status, before the mark
      if (word.view?.kept === true && remoteViewOf(word.appSessionId)?.kept !== true) sessions().forgetStatuses(machineOf(word.appSessionId), (appSessionId) => appSessionId !== word.appSessionId);
      applyRemoteView(word);
      // Only terminal streams name a watch. Both lanes can have a draft stranded by the cut.
      if (word.view?.state === 'current' && word.view.verifies && !word.view.kept) resumeRemoteDraft(client, word.appSessionId);
      if (word.watch !== undefined || word.view?.reason !== 'removed') return;
      flushNow(); // what came before it is not applied after
      forgetSessionContent(word.appSessionId, stores);
    }),
    startSavedCopies(client), // RW5: what this Mac may keep of other machines' conversations, and what it may not any more
    startLiveWords(), // the UX wave, U9 (S-05): a remote row's live word, from its open tab's held status
  ];

  // Replies apply only while this connection and the machine's link generation are live; the stores' own revisions
  // decide against events. Whether the reply applied.
  const answer = async <T>(label: string, live: () => boolean, request: Promise<{ ok: true; value: T } | { ok: false; error: unknown }>, apply: (value: T) => void, failed?: () => void): Promise<boolean> => {
    const result = await request;
    if (!live()) return false;
    // A snapshot nobody answers leaves its store empty and live on events: a degraded start, not a fault in the page.
    // (In launch mode `index` before C3 and C4 land, the record side and attention have no answerer at all.)
    if (!result.ok) {
      console.warn(`[shell] ${label} unavailable; starting empty`, result.error);
      failed?.();
      return false;
    }
    flushNow();
    apply(result.value);
    return true;
  };
  const stampOf = (link: Link) => {
    const live = connection.stamp();
    const linked = link.freshness.stamp();
    return () => live() && linked();
  };

  // C3's process table, so a live session reads live after a reload before its next status (debt wave 3); read again
  // when the machine's engine host regains ready (E10, above).
  const readEngineTable = (machine: MachineRef) => {
    const link = linkOf(machine);
    const asked = link.departures;
    void answer('engine.sessions', stampOf(link), client.invoke('engine.sessions', undefined, { machine }), (statuses) => {
      if (asked === link.departures) sessions().applyStatuses(statuses, machine);
    });
  };

  // Which of these sessions, in no list held here, are gone. A list leaves an archived session out, and its space is kept for
  // its return, so each is asked for by itself: gone is what its machine says it does not have (or, another machine, does
  // not let this window read), and one nobody could answer for (its machine offline, or too slow) is not, and is asked for again. A record answered is held, as that of a session
  // archived in this run is; not for a machine the rows cover, which says nothing here of a change to it.
  const unlisted = new Set<AppSessionId>();
  const asksAgain = new Map<MachineRef, ReturnType<typeof setTimeout>>();
  const askAgain = (machine: MachineRef) => {
    if (asksAgain.has(machine)) return;
    asksAgain.set(machine, setTimeout(() => {
      asksAgain.delete(machine);
      settle(machine);
    }, ASK_AGAIN_MS));
  };
  const goneOf = async (ids: AppSessionId[]): Promise<ReadonlySet<AppSessionId>> => {
    const gone = new Set<AppSessionId>();
    const answered = new Map<MachineRef, SessionRecord[]>();
    await Promise.all(ids.map(async (id) => {
      const machine = machineOf(id);
      const result = await client.invoke('session.get', { appSessionId: id });
      if (result.ok && result.value !== null) answered.set(machine, [...(answered.get(machine) ?? []), result.value]);
      else if (result.ok || (machine !== local && refusedAsGone(result.error))) gone.add(id);
      else if (connected) askAgain(machine);
    }));
    if (!connected) return new Set();
    for (const [machine, records] of answered) {
      if (sessions().listedMachines.has(machine)) records.forEach(({ appId }) => unlisted.add(appId));
      else sessions().holdUnlisted(records, machine);
    }
    return gone;
  };
  const settle = (machine: MachineRef) => void stores.layout.getState().settleMachine(machine, goneOf);

  // One machine's snapshots, under C1's ordering rule (every event is subscribed above, and each store reconciles the
  // events that raced its snapshot). Whether its record side's snapshot applied, so the machine counts as loaded, and
  // whether its attention's did. `refused` hears a refusal of any of the three record reads (UX wave U7, ticket 407).
  const snapshot = (machine: MachineRef, refused?: () => void): { records: Promise<boolean>; attended: Promise<boolean> } => {
    const link = linkOf(machine);
    const live = stampOf(link);
    const opts = { machine };
    readEngineTable(machine);
    attention().beginSnapshot(machine);
    const attended = answer('attention.list', live, client.invoke('attention.list', undefined, opts), (items) => attention().applySnapshot(items, machine), () => attention().cancelSnapshot(machine));
    const records = Promise.all([
      answer('session.list', live, client.invoke('session.list', {}, opts), (value) => {
        const before = sessions().records;
        sessions().applyList(value, machine);
        askAgainWhereMoved(before);
      }, refused),
      answer('session.projects.list', live, client.invoke('session.projects.list', undefined, opts), (value) => sessions().applyProjects(value, machine), refused),
      answer('session.digests', live, client.invoke('session.digests', undefined, opts), ({ digests }) => sessions().applyDigests(digests, machine), refused),
    ]).then((applied) => applied.every(Boolean));
    return { records, attended };
  };

  // Another machine's link, as the roster says: down keeps its records and attention as last known and forgets its
  // statuses; up as a new generation resets what its partition reconciles by, drops its events still queued from the
  // generation before, and takes its snapshot, after which the layout settles its tabs.
  // The question sheet's C6.2 (§Q4): whether a machine serves the sheet is followed by its entry's own listing at every
  // word of the roster, not by its generation alone, since the link can change channels (and so peers and listings)
  // inside one generation. The generation each serving machine was listed at; a machine down keeps its entry (its sheets
  // stay as last known) and is listed again at its next generation. An up machine whose entry omits its listing keeps its
  // sheets too, and is marked to be listed again (`RELIST`) at the next entry that lists the name, whatever its generation:
  // the channel came back, and what went meanwhile is restated only by a list and a read.
  const RELIST = -1; // no generation is negative
  const sheetsListed = new Map<MachineRef, number>();
  const followSheets = (machines: MachineState[]) => {
    const named = new Set(machines.map((m) => m.ref));
    for (const ref of [...sheetsListed.keys()]) {
      if (named.has(ref)) continue;
      sheetsListed.delete(ref);
      forgetSheets(ref); // it left the roster
    }
    for (const m of machines) {
      // An entry with no listing says nothing of it: the link reports up while it clears its channel in a reconnect's
      // grace, and the manager omits the list then. Unknown keeps the partition and asks nothing; only a known listing
      // without the name, or the roster dropping the machine, forgets it.
      if (m.ref === local || m.state !== 'up') continue;
      if (m.capabilities === undefined) {
        if (sheetsListed.has(m.ref)) sheetsListed.set(m.ref, RELIST);
        continue;
      }
      if (m.capabilities.includes(SHEET_CAPABILITY)) {
        if (sheetsListed.get(m.ref) === m.generation) continue;
        sheetsListed.set(m.ref, m.generation);
        listSheets(m.ref);
      } else if (sheetsListed.delete(m.ref)) forgetSheets(m.ref); // it stopped serving the sheet: an older build, or the name withheld
    }
  };
  const takeRoster = (machines: MachineState[], reading?: true) => {
    const before = stores.machines.getState();
    before.applyRoster(machines, reading);
    const now = stores.machines.getState();
    // RW4: a machine that left the roster, or refuses this Mac: what was read of it goes, in every tab
    const lost = [...before.machines.keys()].filter((ref) => ref !== local && now.left.has(ref));
    for (const m of machines) if (m.refusal === 'removed' && before.machines.get(m.ref)?.refusal !== 'removed') lost.push(m.ref);
    if (lost.length > 0) flushNow(); // what came before it is not applied after
    for (const ref of lost) {
      forgetMachineContent(ref, stores);
      if (sheetsListed.delete(ref)) forgetSheets(ref, true);
    }
    followSheets(machines);
    for (const m of machines) {
      if (m.ref === local) continue;
      const link = linkOf(m.ref);
      if (m.state !== 'up') {
        // A machine not up has no live host here, whether or not this page saw it up: its statuses go, those heard
        // before the first roster included (forgetting none is a no-op).
        link.up = false;
        link.hostState = null;
        link.departures++;
        link.freshness.advance();
        sessions().forgetStatuses(m.ref, keepsRemoteStatus); // P5 O7 M2: but a lane B session main still holds there
        continue;
      }
      if (link.up && link.generation === m.generation) continue;
      link.up = true;
      link.hostState = null; // unknown until its first event; counted ready while the link is up
      link.freshness.advance();
      // Every generation the page learns is new to it, the first included: what it heard before (events that came ahead
      // of the first roster) belongs to no generation it has reconciled, and could outrank a restarted machine's counter.
      // The snapshot taken below is newer than all of it.
      queued = queued.filter((q) => q.m !== m.ref);
      sessions().resetMachine(m.ref);
      link.generation = m.generation;
      // P5 O8 M2: a machine the rows cover answers none of the five reads; it loads with its rows (`takeRows`)
      if (sessions().listedMachines.has(m.ref)) continue;
      void snapshot(m.ref).records.then((applied) => {
        if (!applied) return;
        stores.machines.getState().setLoaded(m.ref);
        settle(m.ref);
      });
    }
  };
  // P5 O8 M2 ("The snapshot rule"): the rows replace the listed partition whole. A machine they name loads only once this
  // run's hub snapshot has applied (`complete`) with none of its records awaiting verification (`pending`); until then
  // `knownTab` keeps its restored tabs, and when it loads the layout settles them as a snapshot's machine's.
  let covered = new Set<MachineRef>();
  const takeRows = (rows: OrgRows) => {
    const { listed } = sessions();
    sessions().applyRows(rows);
    forgetMoved(listed, sessions().listed); // RW5
    const pending = new Set(rows.pending);
    const now = new Set(rows.complete ? rows.machines.filter((m) => m !== local && !pending.has(m)) : []);
    for (const m of now) {
      if (covered.has(m)) continue;
      stores.machines.getState().setLoaded(m);
      settle(m);
    }
    covered = now;
  };
  // The local machine's link is the app's own, up for its life: its snapshot is taken now. 2026-10-31: but its daemon
  // restarts under it (an upgrade's mawsd restart answers the page's first reads host_unavailable), and a failed snapshot
  // is unknown, never empty: it is taken again until answered (until-answered.ts, whose `host.status` is subscribed here,
  // before any read), and until its record side is in and the retention's intents are known the local machine is not
  // loaded, so hydration keeps its tabs (and saves none trimmed), as it keeps an unloaded machine's, and they settle
  // when it loads (below).
  let firstLocal!: (applied: boolean) => void;
  const localFirst = new Promise<boolean>((resolve) => (firstLocal = resolve));
  let recordsIn!: () => void;
  const localRecords = new Promise<void>((resolve) => (recordsIn = resolve));
  // UX wave U7, ticket 407: from a refused record read until all three apply, the sidebar says "reconnecting"; a reply for a
  // connection gone is no refusal (`answer`), and a start whose reads answer never says it.
  const stopLocal = askUntilAnswered(client, async () => {
    const { records, attended } = snapshot(local, () => sessions().setReconnecting(true));
    void records.then((applied) => {
      if (applied) sessions().setReconnecting(false);
      firstLocal(applied);
      if (applied) recordsIn();
    });
    const [applied, heard] = await Promise.all([records, attended]);
    return applied && heard;
  });

  // The project registry: the whole value, replaced (signed out, none); its records join the projects map.
  const takeRegistry = (registry: OrgProjects) => sessions().applyRegistry(registry, local);
  const registryLive = registryFreshness.stamp();
  void client.invoke('org.projects', undefined).then((result) => {
    if (!connected) return;
    if (!result.ok) console.warn('[shell] org.projects unavailable; no project registry', result.error);
    else if (registryLive()) takeRegistry(result.value);
  });

  const rowsLive = rowsFreshness.stamp();
  void client.invoke('org.rows', undefined).then((result) => {
    if (!connected) return;
    if (!result.ok) console.warn('[shell] org.rows unavailable; no other machine’s rows', result.error);
    else if (rowsLive()) takeRows(result.value);
  });

  const rosterLive = rosterFreshness.stamp();
  const roster = client.invoke('machines.list', undefined).then((result) => {
    if (!connected) return;
    if (!result.ok) {
      console.warn('[shell] machines.list unavailable; keeping every other machine’s tabs', result.error);
      stores.machines.getState().rosterFailed();
    } else if (rosterLive()) takeRoster(result.value.machines, result.value.reading);
  });

  // P5 O6 M5 ("Migrating project-keyed state"): a layout key that is a project's address is from before M5 (U13a: the
  // sidebar's expanded rows hold such keys; the tabs no longer do). It becomes the row that project's sessions sit under
  // once its machine has loaded and has derived the project's key; a project its loaded machine no longer lists is gone;
  // anything else waits for that machine's next projects. A project not derived yet whose sessions sit under its address
  // meanwhile (a listed checkout's, `setKeyOfProject`) answers that address.
  // The project registry (§J.2): any other key that is no row's now (a label whose project took a key of the table, an
  // `id:` key whose project's locations were linked into another) moves to its successor; until this Mac's own projects
  // are in, nothing moves, since every key reads as no row's then.
  const rekeyOf: RekeyOf = (key) => {
    if (!isAddress(key)) {
      if (key === NO_PROJECT || machineOfRow(key) !== null || !stores.machines.getState().loaded.has(local)) return 'wait';
      return successorOf(selectOrgIndex(sessions(), local), key as RowKey, local);
    }
    const address = key as ProjectId;
    if (!stores.machines.getState().loaded.has(machineOf(address))) return 'wait';
    const project = sessions().projects.get(address);
    if (project === undefined) return 'gone';
    const into = setKeyOfProject(selectOrgIndex(sessions(), local), project);
    return project.org === undefined && into !== address ? 'wait' : into;
  };
  // P5 O6 M2 (M6's scene): a held session's title, which its tabs keep for when it is not held
  const titleOf = (id: AppSessionId): string | undefined => {
    const record = sessions().records.get(id);
    return record === undefined ? undefined : displayTitle(record);
  };
  const offRefile = stores.sessions.subscribe((state, previous) => {
    if (state.projects !== previous.projects) stores.layout.getState().rekeyProjects();
    if (state.records !== previous.records) stores.layout.getState().refreshTabTitles();
  });
  const offRekey = stores.machines.subscribe((state, previous) => {
    if (state.loaded !== previous.loaded) stores.layout.getState().rekeyProjects();
  });

  // P5 O6 M4 ("The layout across machines"): a tab is kept when its session is held or retained; a tab of another
  // machine also while that machine has not loaded this run, or while no roster has answered (a failed or missing roster
  // is never an absence). A machine absent from an answered roster is no longer configured, and its tabs go.
  // P5 O8 M2: and a tab whose address is listed. One it answers false for is not gone yet: `goneOf` asks.
  const knownTab = (id: AppSessionId): boolean => {
    if (sessions().records.has(id) || sessions().listed.has(id) || unlisted.has(id) || (currentTabRetention()?.retains(id) ?? false)) return true;
    const machine = machineOf(id);
    const { roster: state, machines, loaded } = stores.machines.getState();
    if (machine === local) return !loaded.has(local); // 2026-10-31: unknown, not gone (below)
    return state !== 'answered' || (machines.has(machine) && !loaded.has(machine));
  };

  // The local machine's link is the app's own, up for its life (its snapshot, taken first, is below), and the layout
  // hydrates once its first answer is in and the roster has answered or failed.
  const loadLocal = () => {
    if (!connected || stores.machines.getState().loaded.has(local)) return;
    stores.machines.getState().setLoaded(local);
    settle(local); // nothing before hydration, which then finds it loaded
  };
  void localRecords.then(() => currentTabRetention()?.known).then(loadLocal);
  void Promise.all([localFirst, roster]).then(async ([applied]) => {
    if (!connected) return;
    sessions().setLoaded();
    const retention = currentTabRetention();
    const intents = retention ? await retention.ready : true;
    if (!connected) return;
    if (applied && intents) loadLocal();
    // UX wave U8b (its M1, decision 1): the first read of a profile asks which tools take several tabs. Every built-in
    // tool registers in App's effects, which run in the same commit as this connection's, before any read answers.
    const multiInstance = (toolId: string) => usePanelHost.getState().tools.get(toolId)?.multiInstance;
    // The window waits for no answer about a session no list names: it opens with it, and each machine is asked then.
    const mayExist = (id: AppSessionId) => machineOf(id) === local || stores.machines.getState().machines.has(machineOf(id));
    await stores.layout.getState().hydrate(client, knownTab, { settle: flushNow, mayExist, archived: (id) => sessions().records.get(id)?.archived === true, rekeyOf, titleOf, multiInstance });
    if (connected) stores.machines.getState().loaded.forEach(settle);
  });

  return () => {
    connected = false;
    stopLocal();
    for (const again of asksAgain.values()) clearTimeout(again);
    offRefile();
    offRekey();
    if (timer) clearTimeout(timer);
    timer = null;
    queued = [];
    connection.advance();
    offs.forEach((off) => off());
  };
}

// C8a start: the panel summary's pushed facts (C8a execution document, Repository map). A separate connection, mounted
// by App.tsx's C8a block and by the `#panel` harness: C4's `git.changed` into the git store, and `fs.workflowChanged`
// invalidating that session's cached `fs.workflows` (a disk-only session's Background work). E11 W-D: the one listener
// for the scm queries the summary's push row and the Source control tool share (tools/scm/queries.ts): a head or refs
// move re-reads both for every session whose checkout is in that repository, and a session's setup (trust recorded in
// main) re-reads every session's `scm.status`. P5 E312: a session's published change re-asks gh for its PR state.
export function connectPanelEvents(client: MawsBridge = ipc): () => void {
  const offs = [
    client.on('git.changed', (event, { machine }) => {
      useGit.getState().applyChanged(event, machine);
      // P5 O6 M4: a repository is a machine's, so only that machine's sessions in it are read again.
      if (event.reason === 'head' || event.reason === 'refs') invalidateScmQueries((appSessionId) => machineOf(appSessionId) === machine && repoRootOf(appSessionId) === event.repoRoot);
      if (event.reason === 'head' || event.reason === 'refs') useBranchReads.getState().changed(machine, event.repoRoot); // UX wave U5b-2 (§E): the branch read, if held
    }),
    // RW9 F4: the same for the checkout of a folder with no session, told by the checkout's id
    client.on('folder.git.changed', ({ id, status, reason }, { machine }) => {
      for (const directory of checkoutsOf(id)) {
        useGit.getState().applyFolder(machine, directory, status);
        if (status !== null && (reason === 'head' || reason === 'refs')) useBranchReads.getState().changed(machine, directory);
      }
    }),
    // and its commits, once it is watched again after its machine let the watch go: read before that, a commit made between the two would be told by nothing
    onWatchedAgain((machine, directory) => useBranchReads.getState().changed(machine, directory)),
    // P5 O3-E: a machine's host heard again (main's host.status, emitted after it re-reads the daemon at each ready of
    // the machine host): the git watches it could not answer are asked again (stores/git.ts)
    client.on('host.status', (_status, { machine }) => useGit.getState().retryUnanswered(machine)),
    client.on('session.setup', () => invalidateScmQueries(() => true, [SCM_STATUS_QUERIES])),
    client.on('fs.workflowChanged', ({ appSessionId }) => void queryClient.invalidateQueries({ queryKey: ['maws', 'fs.workflows', { appSessionId }] })),
    client.on('session.status', ({ appSessionId, status }) => {
      const checkout = checkoutOf(appSessionId); // P5 E312; UX wave U8c-2: the PR state is its checkout's
      if (checkout !== null) refreshPublishedPrState(appSessionId, checkout, status.published, client);
    }),
  ];
  return () => offs.forEach((off) => off());
}

// The repository a session's checkout is in, as the git store knows it (the surfaces that read the scm queries watch
// the checkout): the checkout from the session's record, else from its `scm.status` answer.
function repoRootOf(appSessionId: AppSessionId): string | null {
  const checkout = checkoutOf(appSessionId);
  return entryOf(useGit.getState(), machineOf(appSessionId), checkout)?.status?.repoRoot ?? null;
}

// The checkout a session works in as the page knows it: its record's working folder, else the folder its `scm.status` answered.
function checkoutOf(appSessionId: AppSessionId): string | null {
  const record = useSessions.getState().records.get(appSessionId);
  return record ? workingFolder(record).path : (queryClient.getQueryData<ScmStatus>(scmStatusKey(appSessionId))?.directory ?? null);
}
// C8a end

// C8c start: the code tools' pushed facts (C8c execution document, Repository map). Mounted by App.tsx's C8c block:
// main's `files.changed` into the Files tool's listings and watches, then into the file viewer's tabs (in that order,
// so an `invalidated` directory is being re-watched before the viewer waits on it).
export function connectCodeEvents(client: MawsBridge = ipc): () => void {
  const offFiles = client.on('files.changed', (event) => {
    useFiles.getState().applyChanged(event);
    useViewer.getState().applyChanged(event);
  });
  // RW9 F1: the same for a folder on another machine, told by its id, to each chat set to it; and a chat whose files are
  // somewhere else now lists and reads them there
  const offFolders = client.on('folder.changed', ({ id, path, kind }, { machine }) => {
    for (const appSessionId of tabsOfFolder(machine, id)) {
      useFiles.getState().applyChanged({ appSessionId, path, kind });
      useViewer.getState().applyChanged({ appSessionId, path, kind });
    }
  });
  const offPlaces = followPlaces((appSessionId) => {
    useFiles.getState().placeMoved(appSessionId);
    useViewer.getState().placeMoved(appSessionId);
  });
  // RW9 F2: read again where a read failed while the machine was away; a tree still drawn is told by its own watch
  const failed = (appSessionId: AppSessionId) =>
    [...useFiles.getState().listings].some(([key, { status }]) => status === 'error' && key.startsWith(`${appSessionId}\n`)) || [...useViewer.getState().entries.values()].some((entry) => entry.appSessionId === appSessionId && entry.status === 'error');
  const offChosen = [
    useFiles.getState().onRewatch((event) => useViewer.getState().applyChanged(event)),
    connectElsewhere(),
    connectChosenFolders(client, {
      returned(appSessionId) {
        if (!failed(appSessionId)) return;
        useFiles.getState().placeMoved(appSessionId);
        useViewer.getState().placeMoved(appSessionId);
      },
    }),
    connectOwedEnds(),
    connectDepartures(client), // RW11 H3
    tellPlaceWork(),
  ];
  // UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M5): main tells this page alone that a
  // read for one of its file frames' tokens failed
  const offFrames = client.on('layout.frameFailed', ({ token }) => useViewer.getState().frameFailed(token));
  // E5 start (M5): the quit guard's unsaved files. The window's dirty file tabs go to main on every change of the set,
  // and main's Save all saves them and is answered with those left unsaved (after the saves' own pushes).
  const offUnsaved = pushUnsavedFiles(client);
  // A Save all that throws still answers (fix wave 1), every dirty tab unsaved (a merge-view tab as its conflict, E11
  // W-D), so main never waits out its bound.
  const offSaveAll = client.on('layout.saveAll', ({ requestId }) =>
    void useViewer
      .getState()
      .saveAll()
      .catch((error: unknown) => {
        console.error('[editor] Save all failed; answering every dirty tab unsaved', error);
        return unsavedFailures(useViewer.getState().entries);
      })
      .then((failed) => client.invoke('layout.saveAllDone', { requestId, failed }))
      .then((result) => {
        if (!result.ok) console.warn('[editor] could not answer Save all', result.error);
      })
      .catch((error: unknown) => console.error('[editor] could not answer Save all', error)),
  );
  return () => {
    offFiles();
    offFolders();
    offPlaces();
    for (const off of offChosen) off();
    offFrames();
    offUnsaved();
    offSaveAll();
  };
  // E5 end
}
// C8c end
// C8b start: the agent tools' one pushed fact outside their stores (C8b execution document, Repository map). A task
// list changed on disk invalidates the checklist's query for that list id (C4 names the list by its sanitised directory,
// the key the checklist queries). Mounted by App.tsx's C8b block and by the `#panel` harness; the task-graph and relay
// stores subscribe to their own inputs, and the status comes from C5's useSessions.
export function connectAgentWorkEvents(client: AgentWorkClient = agentWorkClient()): () => void {
  return client.onTasksChanged(({ listId }) => void queryClient.invalidateQueries({ queryKey: ['fs.tasks', listId] }));
}
// C8b end
