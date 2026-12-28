// The transcript as the shell mounts it (C8's ask, Public surface): one Transcript over the session's IPC source (a
// child agent's when `agentId` is given), with the actions every child registered merged over the defaults and the
// latest registered request-card renderer (C7's), re-rendered when either changes. A session transcript gets the
// receipt's rewind over `session.rewindFiles`; a child's does not (its turns are not the session's prompts, so there is
// nothing to rewind to). C5's `transcript` slot renders it through `transcript/shell.tsx`, registered from `App.tsx`.
// W1: a session's transcript also shows the messages held in MAWS's queue at its tail, dimmed with "Sends when this
// turn ends", and hides the bubble of a steer held back into that queue. It attaches C7's queue store itself, as the
// composer does, so a session transcript shown without its composer reads the live queue.
// P2-E1: three additive options for a mount that shows a session in a smaller place (the comment card's thread): the
// first row to show (`startAt`), actions overriding the registered ones for this mount, and the presentation forced
// local (`Transcript`'s). Absent, the slot draws as before.
// P2-C (2026-10-09): a session's slot follows its owner channel (`stores/owner-channel.ts`) and tells the transcript
// whether the lane is on, which the report view and the report module read.
// P5 O9 M5: a terminal session driven through its bridge streams its reply into the tail (`lane-a/stream/overlay.ts`),
// keeps what an interrupt cut of it in its turn, and is at rest while its controls port says no main turn runs.
// L197: the slot gives the transcript the session's agents from its task graph (agent-lookup.ts), so a message to an
// agent no loaded turn launched names it.
// P5 O9 M9: another machine's terminal session (a listed lane A row) draws through `lane-a/view/RemoteTranscriptSlot.tsx`,
// from its machine's plane. 2026-11-06: a subagent's own transcript there draws through
// `lane-a/view/RemoteAgentTranscript.tsx`, where its machine's endpoint carries it; elsewhere its port's gap is said in
// its place.
// UX wave U2b (M7): a session's slot hands its transcript what the record lines read (`useSummaries`, below).
// Peers M3 (docs/doperpowers/specs/2026-12-04-peer-sessions-design.md §7): one additive option for a peer's
// conversation drawn in the Peers tool (`mount`), which says what the mount may do to the session rather than leaving it
// to the defaults. Either mount installs no rewind interface (no Restore files on a receipt) and draws no Edit on a
// bubble, no Reply or Message, no blocked call's control, no Fork from here and no Edit above a compaction: those are
// the tab's. A live peer's mount ('peer-live') keeps one act, a waiting request answered in its card; a read-only one
// ('peer-read-only') draws a waiting request as a line, without its answer controls. Absent, the slot draws as before.
// A peer's mount of another machine's session draws only while it was served for the reader and policy now (`PeerWaiting`).
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { useWorkingFolder } from '../../sessions/working-folder';
import { lazy, Suspense, useEffect, useMemo, useState, type ComponentType } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { isAddress, machineOf } from '@shared/machine/address'; // UX wave U2b
import type { OwnerChannelState } from '@shared/owner/state'; // UX wave U2b
import type { StoredRun } from '@shared/owner/folds'; // UX wave U2b (M7)
import { ipc } from '../../ipc/client'; // UX wave U2b
import { useOwnerChannel, useOwnerChannelStore } from '../../stores/owner-channel'; // P2-C; UX wave U2b (M5): the store, for who draws
import { useSurfaceLive } from '../../engine-surface/site'; // UX wave U2b (M5)
import { useSettings } from '../../stores/settings'; // UX wave U2b
import { attachQueue, EMPTY_QUEUE, useQueueStore } from '../../stores/queue';
import { usePromptAuthor } from '../../sessions/share/reader'; // board 525
import { useTranscriptStore } from '../../stores/transcript'; // L276
import { useCompactingSince } from '../../stores/compacting'; // UX wave U3b (M4)
import { foldsMoved, useStoredFolds } from '../../stores/folds'; // UX wave U2b (M7)
import { mirrorsView } from '../../owner/view/mirror'; // UX wave U2b (M7)
import { askAnsweredHere, askSteerOf, heldRow } from '../model/derive';
import type { Row } from '../model/rows';
import { ipcRewind, ipcSource } from '../source/ipc';
import { useAgentLookup } from './agent-lookup'; // L197
import type { TranscriptActions } from './context';
import { useLaneAStreaming } from '../../lane-a/stream/use-overlay'; // P5 O9 M5
import { useRemoteLaneA } from '../../lane-a/remote-session'; // P5 O9 M9
import { useRemoteView } from '../../lane-b/remote-session'; // RW5
import { useSavedCopy } from '../../lane-b/saved-copy'; // RW5
import { useSessionControls } from '../../session/controls/controls-for'; // P5 O9 M5
import { turnAtRest } from '../../session/controls/types'; // board 940
import { useRegisteredActions, useRegisteredRequestRenderer, type RegisteredRequestRenderer } from './registry';
import { useSheetKnown } from '../../tools/sheet/known'; // the question sheet's C6.2
import { storeKeyOf, Transcript, type TranscriptProps } from './Transcript';
import { readable, useWhileShown } from '../../app/shown'; // perf-under-load M7
import { useServedNow } from '../../sessions/share/served-for'; // Peers, scalpel-1#1
import { QuietSpinner } from '../../ui/spinner'; // Peers, scalpel-1#1
import { HYDRATION } from '../model/copy'; // Peers, scalpel-1#1
const queueStore = readable(useQueueStore); // perf-under-load M7: read while shown (`useWhileShown`)
const transcriptStore = readable(useTranscriptStore); // perf-under-load M7: read while shown (`useWhileShown`)

// P5 O9 M9: loaded only when another machine's session is shown, so the plane transcript it draws through stays out of
// the chunk every local transcript loads.
// RW5: once loaded it is drawn as it is, where React.lazy shows nothing for a frame at each first draw.
let remoteView: ComponentType<TranscriptSlotProps> | null = null;
export const loadRemoteView = async (): Promise<ComponentType<TranscriptSlotProps>> => (remoteView ??= (await import('../../lane-a/view/RemoteTranscriptSlot')).RemoteTranscriptSlot);
const LazyRemoteView = lazy(async () => ({ default: await loadRemoteView() }));
function RemoteTranscriptSlot(props: TranscriptSlotProps) {
  const [View] = useState(() => remoteView ?? LazyRemoteView);
  return <View {...props} />;
}
const SavedTranscript = lazy(() => import('../../lane-b/SavedTranscript').then((module) => ({ default: module.SavedTranscript }))); // RW5
const RemoteAgentTranscript = lazy(() => import('../../lane-a/view/RemoteAgentTranscript').then((module) => ({ default: module.RemoteAgentTranscript }))); // 2026-11-06

// UX wave U2b (M2; card 4, "This app's switch"): the lane the to-human view follows, from one of three sources: the
// session's owner channel when it answers; for a session on another machine, whose channel cannot be read over the
// machine link, this app's own switch (`mods.toHuman.enabled`); else off. A child's transcript has none.
function viewLaneOf(owner: Pick<OwnerChannelState, 'lane'> | null, elsewhere: boolean, appSwitch: boolean): boolean {
  if (owner !== null) return owner.lane.on;
  return elsewhere && appSwitch;
}

export function useViewLane(appSessionId: AppSessionId | null): boolean {
  const owner = useOwnerChannel(appSessionId);
  const appSwitch = useSettings((s) => s.state?.settings.mods.toHuman.enabled ?? false);
  const elsewhere = appSessionId !== null && isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;
  return appSessionId !== null && viewLaneOf(owner, elsewhere, appSwitch);
}

// UX wave U2b (M5; the execution document, §A "What a window draws", §E): the to-human mod draws the session's view in
// this window exactly when the lane's published `drawnBy` is `mod` and the session's surface is attached here. A session
// on another machine never has it (its site asks do not cross the machine link); with no surface attached here, a `mod`
// session is drawn by the mirror; an earlier daemon publishes no `drawnBy`, which reads `maws`.
export function modDrawsOf(owner: Pick<OwnerChannelState, 'lane'> | null, elsewhere: boolean, attached: boolean): boolean {
  return !elsewhere && attached && owner?.lane.drawnBy === 'mod';
}

export function useModDraws(appSessionId: AppSessionId | null): boolean {
  const owner = useOwnerChannelStore((s) => (appSessionId === null ? null : (s.bySession.get(appSessionId) ?? null)));
  const attached = useSurfaceLive(appSessionId); // mod client repair, U3: at rest the mirror draws the view, the kept marks on its rows
  const elsewhere = appSessionId !== null && isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;
  return appSessionId !== null && modDrawsOf(owner, elsewhere, attached);
}

// Peers M3: a peer's mount (`TranscriptSlotProps.mount`)
export type PeerMount = 'peer-live' | 'peer-read-only';
const ACTS_OF: Record<PeerMount, 'answers' | 'none'> = { 'peer-live': 'answers', 'peer-read-only': 'none' };
/** What a peer's mount withholds of the actions: every one that changes the session but an answer, and an artifact's Undo. */
export function peerActions(actions: Partial<TranscriptActions>): Partial<TranscriptActions> {
  const kept: Partial<TranscriptActions> = { ...actions, editAndResubmit: () => {}, editPrompt: () => {} };
  delete kept.forkFrom;
  delete kept.useRunningLaunch;
  delete kept.renderBlockedCall;
  delete kept.undeleteArtifact; // §7: a peer's artifacts open from its conversation; none is restored from it
  return kept;
}
/** The registered request renderer for a mount: a peer's looks in the peer's session alone, read only as words. */
export function useMountRequestRenderer(appSessionId: AppSessionId, mount: PeerMount | undefined): TranscriptProps['renderRequest'] {
  const registered = useRegisteredRequestRenderer(); // C7's card; the placeholder until it registers
  return useMemo(() => (registered === undefined || mount === undefined ? registered : (slot: Parameters<RegisteredRequestRenderer>[0]) => registered(slot, { appSessionId, readOnly: mount === 'peer-read-only' })), [registered, appSessionId, mount]);
}
export const actsOf = (mount: PeerMount | undefined): 'answers' | 'none' | undefined => (mount === undefined ? undefined : ACTS_OF[mount]);

export interface TranscriptSlotProps {
  appSessionId: AppSessionId;
  agentId?: AgentId;
  className?: string;
  startAt?: (rows: readonly Row[], loaded: boolean) => number | null; // P2-E1: the first row shown; null: none yet
  presentation?: 'local'; // P2-E1: the owner channel through MAWS's presenter, whatever the surface's attachment
  actions?: Partial<TranscriptActions>; // P2-E1: merged over the registered actions, for this mount only
  // UX wave U4a (decision 12): the mount has a stack (the session's pane, where it mounts the composer), which draws the
  // held messages and a message while it is unread: no held rows at the tail, and no row marked unread. Absent (the
  // side thread's card, which mounts no composer), the held bubble is its only drawing of a reply that waits.
  waiting?: 'stacked';
  mount?: PeerMount; // Peers M3: a peer's conversation in the Peers tool; absent, the slot draws as before
}

/**
 * Peers (the closing review's scalpel-1#1): a peer's mount of another machine's session, in the place of its transcript
 * while that session was not served for the reader and its policy as they are now (`sessions/share/served-for.ts`).
 */
export function PeerWaiting({ className }: { className: string | undefined }) {
  return (
    <div role="status" aria-busy="true" data-hydration="loading" className={`flex items-center justify-center ${className ?? ''}`}>
      <QuietSpinner label={HYDRATION.loading} />
    </div>
  );
}

export function TranscriptSlot(props: TranscriptSlotProps) {
  const remote = useRemoteLaneA(props.appSessionId); // P5 O9 M9
  // Peers: another machine's session MAWS runs there draws from main's read of its record, which a tab of it keeps;
  // a peer's mount of it waits for one made for the reader and policy now (a lane A one waits in its own slot, which
  // holds its watch)
  const served = useServedNow(props.appSessionId, 'reader'); // a record is reread for a member, not for a policy
  const elsewhere = isAddress(props.appSessionId) && machineOf(props.appSessionId) !== ipc.localMachine;
  const saved = useSavedCopy(props.mount === undefined && props.agentId === undefined ? props.appSessionId : null); // RW5
  if (!remote && props.mount !== undefined && elsewhere && !served) return <PeerWaiting className={props.className} />;
  // RW5: until the session's own transcript has something to draw, the copy this Mac kept of it, where it has one
  if (saved !== null) {
    return (
      <Suspense fallback={null}>
        <SavedTranscript appSessionId={props.appSessionId} copy={saved} className={props.className} />
      </Suspense>
    );
  }
  if (!remote) return <LocalTranscriptSlot {...props} />;
  if (props.agentId !== undefined) return <RemoteAgentSlot {...props} agentId={props.agentId} />;
  return (
    <Suspense fallback={null}>
      <RemoteTranscriptSlot {...props} />
    </Suspense>
  );
}

// 2026-11-06: a subagent's own transcript of another machine's terminal session, where its port carries it.
function RemoteAgentSlot({ appSessionId, agentId, className, actions: overrides }: TranscriptSlotProps & { agentId: AgentId }) {
  const registered = useRegisteredActions();
  const actions = useMemo(() => (overrides ? { ...registered, ...overrides } : registered), [registered, overrides]);
  const renderRequest = useRegisteredRequestRenderer();
  const gap = useSessionControls(appSessionId)?.capability('subagent-rows') ?? null;
  if (gap !== null && !gap.available) {
    return <p className={`m-0 px-4 py-3 text-ui-sm text-fg-muted ${className ?? ''}`} role="status" data-testid="remote-subagent-gap">{gap.reason}</p>;
  }
  return (
    <Suspense fallback={null}>
      <RemoteAgentTranscript appSessionId={appSessionId} agentId={agentId} actions={actions} renderRequest={renderRequest} className={className} />
    </Suspense>
  );
}

function LocalTranscriptSlot({ appSessionId, agentId, className, startAt, presentation, actions: overrides, waiting, mount }: TranscriptSlotProps) {
  const registered = useRegisteredActions();
  const actions = useMemo(() => {
    const merged = overrides ? { ...registered, ...overrides } : registered;
    return mount === undefined ? merged : peerActions(merged); // Peers M3
  }, [registered, overrides, mount]);
  const renderRequest = useMountRequestRenderer(appSessionId, mount); // Peers M3: a peer's scoped to it
  const source = ipcSource(appSessionId, agentId); // memoised per key
  const storeKey = storeKeyOf(source);
  useAgentLookup(storeKey, appSessionId); // L197: an agent no loaded turn launched, named from the session's task graph
  // P5 O9 M5: a session driven through its bridge keeps Restore files in place, disabled with its reason (acceptance 2)
  const controls = useSessionControls(appSessionId);
  const filesGap = controls !== null && controls.turn() !== null ? controls.capability('rewind-files') : null;
  // P5 O9 (the M8 sitting): such a session runs exactly while its port says a main turn is open, the one source custody
  // reads. Its disk rows leave turns open that nothing there ends (a turn the bridge interrupted), so while the port
  // says none runs those draw closed, as the desk draws a session its host calls idle.
  const kept = useRemoteView(appSessionId)?.kept === true; // RW5: drawn from before the session was last let go: nothing of it runs as far as is known
  const atRest = kept || (agentId === undefined && turnAtRest(controls?.turn())); // board 940: a turn not known (the move) is not at rest
  const filesReason = filesGap !== null && !filesGap.available ? filesGap.reason : null;
  const rewind = useMemo(() => (agentId === undefined && mount === undefined ? { ...ipcRewind(appSessionId), unavailable: filesReason } : undefined), [appSessionId, agentId, filesReason, mount]); // Peers M3: none in a peer's mount
  // Where the session runs, from the selector: the engine's Bash input names no cwd, so a shell call shows the launch
  // folder, labelled as the session's directory. UX wave U8c-2 (§K): the launch folder and the agent's folder are handed
  // down only while the session is in its launch folder, and neither while it reads moved, so a live call never names a
  // folder its command may not have run in (a call read from rows names its own). Not for a child agent's transcript: a
  // worktree-isolated subagent's shell ran elsewhere.
  const folder = useWorkingFolder(appSessionId);
  const here = agentId === undefined && folder !== null && !folder.moved ? folder : null;
  const sessionDirectory = here?.launch ?? null;
  const sessionCwd = here?.cwd ?? null;
  useEffect(() => (agentId === undefined ? attachQueue(appSessionId) : undefined), [appSessionId, agentId]);
  const queue = useWhileShown(queueStore, (state) => (agentId === undefined ? (state.bySession.get(appSessionId) ?? EMPTY_QUEUE) : EMPTY_QUEUE));
  const held = useMemo(() => queue.entries.filter((entry) => entry.state === 'queued' && !entry.uncertain), [queue.entries]);
  // L276: an async ask's answer a Stop held back into the queue (its steer waited for the turn's next tool boundary) is
  // no bubble once the transcript recorded it answering the ask's capsule, as derive draws none for the steer; it stays
  // queued and sends as it is
  const askIds = useMemo(() => held.map((entry) => askSteerOf(entry.content)), [held]);
  const answered = useWhileShown(transcriptStore, 
    useShallow((store) => {
      const state = store.entries[storeKey]?.state;
      return askIds.map((askId) => askId !== null && state !== undefined && askAnsweredHere(state, askId));
    }),
  );
  // P5 O9 M5: a terminal session driven through its bridge draws its reply as it is written, after the rows on disk
  const streaming = useLaneAStreaming(agentId === undefined ? appSessionId : null, storeKey);
  const tail = useMemo(() => [...streaming.tail, ...(waiting === 'stacked' ? [] : held.filter((_, i) => !answered[i]).map(heldRow))], [streaming.tail, held, answered, waiting]); // UX wave U4a: a stack draws the held ones
  const withdrawn = useMemo(() => new Set<string>(queue.withdrawn), [queue.withdrawn]);
  const ownerLane = useViewLane(agentId === undefined ? appSessionId : null); // P2-C: a session's, never a child's; UX wave U2b: its three sources
  const modDraws = useModDraws(agentId === undefined ? appSessionId : null); // UX wave U2b (M5): a session's, never a child's
  const promptAuthor = usePromptAuthor(agentId === undefined ? appSessionId : null); // board 525: another member's session names its prompts' authors
  const compacting = useCompactingSince(agentId === undefined ? appSessionId : null); // UX wave U3b (M4): a session's, never a child's
  const summaries = useSummaries(agentId === undefined ? appSessionId : null, storeKey);
  const sheetSession = useSheetKnown(appSessionId); // the question sheet's C6.2 (Z13): a child's rows read the session's sheet too
  return (
    <Transcript
      source={source}
      variant={agentId === undefined ? 'session' : 'child'}
      actions={actions}
      rewind={rewind}
      renderRequest={renderRequest}
      className={className}
      sessionDirectory={sessionDirectory}
      sessionCwd={sessionCwd}
      tail={tail}
      withdrawn={withdrawn}
      startAt={startAt}
      presentation={presentation}
      ownerLane={agentId === undefined ? ownerLane : undefined}
      modDraws={agentId === undefined ? modDraws : undefined}
      atRest={atRest}
      placed={streaming.kept}
      promptAuthor={promptAuthor}
      waiting={waiting}
      compacting={compacting}
      summaries={summaries}
      sheetSession={sheetSession}
      navigationKeys={agentId === undefined} // UX wave U3b, landing 2 (M7): a session pane's keys, never a child's
      acts={actsOf(mount)} // Peers M3
    />
  );
}

const NO_RUNS: readonly StoredRun[] = [];
/** What the record lines of a session on another machine read: no stored summary, each growing line its newest call. */
export const LIVE_LINE_ALONE: { stored: readonly StoredRun[] } = { stored: NO_RUNS };

// UX wave U2b (M7; §M, "The reads"; decisions 28 and 32): what a session's record lines read. This machine's session
// reads the mod's stored summaries while the mirror is in force for the tab (the reads end when it is not), and starts
// a round at each close of a stretch and end of a turn; a session on another machine reads its live line alone (no
// summary is read from another machine in this landing); a child's transcript reads none.
function useSummaries(appSessionId: AppSessionId | null, storeKey: string): { stored: readonly StoredRun[]; moved?: () => void } | undefined {
  const elsewhere = appSessionId !== null && isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;
  const mirrored = useWhileShown(transcriptStore, (state) => mirrorsView(state.entries[storeKey]?.state.ui));
  const stored = useStoredFolds(elsewhere ? null : appSessionId, mirrored);
  return useMemo(() => {
    if (appSessionId === null) return undefined;
    if (elsewhere) return LIVE_LINE_ALONE;
    return { stored: stored ?? NO_RUNS, moved: () => foldsMoved(appSessionId) };
  }, [appSessionId, elsewhere, stored]);
}
