// C6's registration into C5's shell (C6 execution document, Public surface and "X2 surface C6 consumes"; C5's Slots):
// the `transcript` slot renders `TranscriptSlot` for a session tab (and, with an agent id, for C5's agent tab), and the
// transcript's path chips open C5's file tab through the layout store. `openExternal` needs no registration: the default
// actions already route links to `layout.openExternal`. Called once from `App.tsx`; a later registration (C8c's
// `openFile`) wins over this one.
import { useEffect } from 'react';
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { SessionPhase } from '@shared/ipc/schema/session';
import type { EngineSessionStatus } from '@shared/engine/status'; // UX wave U3b, landing 2
import { hostHasThisWire } from '@shared/sessions/host-wire'; // doperpowers issue 852
import type { Slots } from '../app/slots';
import { machineFor } from '../ipc/machine';
import { registerSlot } from '../app/slots';
import { useHosts } from '../stores/hosts'; // doperpowers issue 852
import { useLaneA } from '../stores/lane-a'; // doperpowers issue 852
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { useTranscriptStore } from '../stores/transcript';
import { ipcSource } from './source/ipc';
import { TranscriptSlot } from './lazy';
import { registerTranscriptActions } from './view/registry';
import { useForkUnavailable } from '../lane-b/remote-unavailable'; // UX wave U3b
import { forkInPlace } from '../sessions/record-ops'; // UX wave U3b
import { connectCompacting } from '../stores/compacting'; // UX wave U3b (M4)
import { connectTranscriptKeys } from './keys'; // UX wave U3b, landing 2 (M7)
// P2-C start (2026-10-09)
import { registerAction } from '../keymap/actions-runtime';
// P2-C end
// UX wave U2b (M2): the view's switch and Mark all read, the two actions of the to-human view
import { heldWords, sessionControls } from '../session/controls/controls-for'; // doperpowers issue 852
import { SUBAGENT_MESSAGE } from '../owner/view/copy'; // doperpowers issue 852
import { markAllRead } from '../owner/report/answering';
import { toggleView } from '../owner/view/Switch';

// C5's liveness rule, as its digest carries it: main's read model moves a session's phase only while C3's process table
// holds a live process for it (`exiting` included) or a C4 replay run plays it, so a phase of a running process says
// the session is live, and `exited`, `failed`, `foreign` or no digest at all say it is not. A disk-backed session with
// no live process then shows no working divider ticking from the wall clock (the store's `setLive`).
// Edge (2026-09-28, final-pass review): C5 also sets `failed` on a failed `turn.ended` while the process lives
// (`src/services/sessions/digest.ts`, the `turn.ended` case), so a background subagent's detail line still running after a
// failed turn stops ticking until the next phase change; kept, since the turn itself has closed.
const LIVE_PHASES: ReadonlySet<SessionPhase> = new Set(['starting', 'working', 'waiting', 'idle']);
const useLive = (appSessionId: AppSessionId) => useSessions((state) => LIVE_PHASES.has(state.digests.get(appSessionId)?.phase as SessionPhase));

// The slot's props onto TranscriptSlot's (C5 passes `agentId: null` for a session tab), with the session's liveness
// told to the store under the source's key; a child agent runs in its parent's process.
export const ShellTranscript: Slots['transcript'] = ({ appSessionId, agentId, waiting }) => {
  const key = ipcSource(appSessionId, agentId ?? undefined).key!;
  const live = useLive(appSessionId);
  useEffect(() => {
    useTranscriptStore.getState().setLive(key, live);
    return () => useTranscriptStore.getState().setLive(key, null); // a closed tab says nothing more about the key
  }, [key, live]);
  return <TranscriptSlot appSessionId={appSessionId} agentId={agentId ?? undefined} className="h-full" waiting={waiting} />; // UX wave U4a: `waiting`
};

// A path chip: C5's file tab at that line. A file tab's identity is its path and machine (C5's `tabId`; P5 O6 M2), so the
// tab carries no session; its machine is the chip's row's session's (P5 O6 M4), else the local one.
export const openFileInTab = (path: string, line?: number, appSessionId: AppSessionId | null = null) =>
  useLayout.getState().openTab({ kind: 'file', path, line: line ?? null, appSessionId: null, machine: machineFor(appSessionId) });

// UX wave U3b, landing 2 (decision 35, Interfaces §P): the launch of a session's engine process while it runs, from the
// engine status this window holds for it; none for a process that is ending or ended, or a session with no status here
// (a terminal session; another machine's session whose status this window does not hold). An adopted process keeps its
// launch (the launcher's adoption rebuilds the plan under the roster entry's launch id), so a successor engine host
// leaves an Edit above a compaction in place.
export const runningLaunchOf = (status: EngineSessionStatus | undefined): string | null =>
  !status || status.process === 'exiting' || status.process === 'exited' ? null : status.launchId;
export const useRunningLaunch = (appSessionId: AppSessionId): string | null => useSessions((state) => runningLaunchOf(state.engine.get(appSessionId)));

// doperpowers issue 852: inline `[ reply ]` on a subagent's relayed message in the transcript, reusing Lane B's direct
// `tell` control (which records `maws-tell.reply` and journals `to_human_reply` on hosts running this build's wire;
// older hosts and terminal-driven Lane A sessions omit `[ reply ]` so replies are never silently dropped from the transcript).
const subscribeSubagentReply = (listener: () => void): (() => void) => {
  const offSessions = useSessions.subscribe(listener);
  const offLaneA = useLaneA.subscribe(listener);
  const offHosts = useHosts.subscribe(listener);
  return () => {
    offSessions();
    offLaneA();
    offHosts();
  };
};
const isSubagentReplyAvailable = (appSessionId: AppSessionId): boolean => {
  if (!hostHasThisWire(useHosts.getState().supervisor)) return false;
  const controls = sessionControls(appSessionId);
  return controls !== null && controls.turn() === null && controls.capability('tell').available;
};
const sendSubagentReply = async (
  appSessionId: AppSessionId,
  agentId: AgentId,
  text: string,
  reply: { to: string; replyTo: string },
): Promise<{ ok: true } | { ok: false; message: string }> => {
  if (!hostHasThisWire(useHosts.getState().supervisor)) return { ok: false, message: SUBAGENT_MESSAGE.replyUnknown };
  const controls = sessionControls(appSessionId);
  if (controls === null || controls.turn() !== null) return { ok: false, message: heldWords(appSessionId) };
  const result = await controls.tell(agentId, text, reply);
  if (result.state === 'done') return { ok: true };
  if (result.state === 'refused' && result.code !== 'timeout') return { ok: false, message: result.message };
  return { ok: false, message: SUBAGENT_MESSAGE.replyUnknown };
};

export function connectTranscript(): () => void {
  registerSlot('transcript', ShellTranscript);
  const offReport = registerAction('transcript.toggleReport', toggleView); // P2-C (2026-10-09); UX wave U2b: the view's switch
  const offMarkAll = registerAction('transcript.markAllRead', markAllRead); // UX wave U2b
  // UX wave U3b (Interfaces §D): an answer's "Fork from here" is U9's own two names and decides nothing itself; landing 2
  // (Interfaces §P): Edit above a compaction reads the session's running launch from the sessions store
  const offActions = registerTranscriptActions({
    openFile: openFileInTab,
    forkFrom: { useUnavailable: useForkUnavailable, run: forkInPlace },
    useRunningLaunch,
    replyToSubagent: { subscribe: subscribeSubagentReply, isAvailable: isSubagentReplyAvailable, send: sendSubagentReply },
  });
  const offCompacting = connectCompacting(); // UX wave U3b (M4): whether a session compacts, for its row and its hover card
  const offKeys = connectTranscriptKeys(); // UX wave U3b, landing 2 (M7): the five keys' handlers
  return () => {
    offReport();
    offMarkAll();
    offActions();
    offCompacting();
    offKeys();
  };
}
