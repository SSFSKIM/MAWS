// The agent tools' hand-offs from the transcript (C8b execution document, Interfaces *Tools*, K3): the callbacks C8b
// registers into C6's `TranscriptActions` from its App.tsx block. `openSubagent` opens Subagents on the agent (or on its
// pending view before `subagent.started` named it) and a workflow's row on Background work's widget for the run (E7);
// `openFullLog` opens the Log on the file the engine reported for a cell, or an Edit cell's file (K4). Kept apart from
// the tools so a tool's own view (the drill-in) can merge them without importing the registration.
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import { panelHost, shownSession } from '../../panel/host';
import { registeredActions, useTranscriptStore, type Cell, type SubagentRef, type TranscriptActions } from '../../transcript';
import { openLog } from './log/LogTool';
import { AGENT_TOOL_IDS } from './tool-ids';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions'; // E7
import { conversationsInView, frontIn } from '../../stores/spaces';
import type { PeerAddress, PeerReplies } from '../../transcript'; // E7
import { peerRelayKey, useRelays } from './relay-store'; // E7
import type { BackgroundParams } from './background/BackgroundTool'; // E7
import { ipc } from '../../ipc/client';
import { machineFor } from '../../ipc/machine';
import { jobRef } from './model/task-graph';

export { AGENT_TOOL_IDS } from './tool-ids';

// The session a hand-off acts on: the one whose transcript holds what was clicked (a child's key `<app>:<agent>` names its
// parent's session), a guest's as the space's own (session tabs, 2026-12-22, Binding 6). A fork holds what its parent holds,
// so of several the conversation in front in the focused place comes first (a press focuses its place), then the others in
// view. With no transcript to say (a drill-in's row the page has not loaded), the session shown.
const sessionOfKey = (key: string) => (key.includes(':') ? key.slice(0, key.lastIndexOf(':')) : key) as AppSessionId;
function sessionAtClick(holds: (key: string) => boolean): AppSessionId | null {
  const state = useLayout.getState();
  const shown = shownSession();
  const front = frontIn(state, state.focusedPlace);
  const keys = Object.keys(useTranscriptStore.getState().entries).filter(holds);
  const holders = [...keys.filter((key) => !key.includes(':')), ...keys].map(sessionOfKey);
  const order = [front?.kind === 'session' ? front.appSessionId : null, ...conversationsInView(state), shown, ...holders];
  return order.find((session) => session !== null && holders.includes(session)) ?? shown;
}

// C6 leaves `agentId` null and puts the agent id in `taskId` once `subagent.started` arrived; before that `taskId` is
// the tool-use id (the placeholder), which the tool shows as its pending view until the start names the agent.
export function openSubagent(ref: SubagentRef): void {
  const store = useTranscriptStore.getState();
  const appSessionId = sessionAtClick((key) => store.activity(key).some((turn) => turn.subagents.some((r) => r.taskId === ref.taskId)));
  if (appSessionId !== null) openSubagentOf(appSessionId, ref);
}

/** Subagents (or Background work's widget) on the agent `ref` names in `appSessionId`: a mount that knows its session (Peers M3). */
export function openSubagentOf(appSessionId: AppSessionId, ref: SubagentRef): void {
  if (ref.kind === 'workflow') {
    // a pinned tab still on another session follows this one first, as Subagents does. E7 (Design §2): the run's widget,
    // by the ref's task id and, when the Workflow result named it, its run id
    const params: BackgroundParams = { taskId: ref.taskId as string, ...(ref.runId === undefined ? {} : { runId: ref.runId }), view: 'run', appSessionId };
    panelHost.addTool(AGENT_TOOL_IDS.background, { appSessionId, params });
    return;
  }
  const id = (ref.agentId ?? ref.taskId) as string;
  const selection = ref.toolUseId !== null && id === (ref.toolUseId as string) ? { toolUseId: ref.toolUseId } : { agentId: id as AgentId };
  const params = { ...selection, appSessionId }; // a pinned tab still on another session follows this one first
  panelHost.addTool(AGENT_TOOL_IDS.subagents, { appSessionId, params });
}

// "Open full log" by the cell's kind: a shell, MCP or generic cell's spill (the path the engine reported, §4.3); an
// Edit cell's file through the registered `openFile` (K4: the whole diff lives in the file); and, when the engine
// reported no file (truncated output kept in the transcript only), the Log's "no file reported" state, so a click
// always shows something and never reads a derived path.
export function openFullLog(cell: Cell, session?: AppSessionId | null): void {
  if (session !== undefined) {
    if (session !== null) openFullLogOf(session, cell, session !== shownSession());
    return;
  }
  const store = useTranscriptStore.getState();
  const appSessionId = sessionAtClick((key) => cell.toolUseId !== null && (store.entries[key]?.state.index.toolUses.has(cell.toolUseId) ?? false));
  if (appSessionId !== null) openFullLogOf(appSessionId, cell, appSessionId !== shownSession());
}

/** "Open full log" for a cell of `appSessionId`; `named`, its Edit cell's file opens on that session too (Peers M3). */
export function openFullLogOf(appSessionId: AppSessionId, cell: Cell, named = true): void {
  const detail = cell.detail;
  if (detail.kind === 'edit') {
    if (named) registeredActions().openFile(detail.filePath, detail.hunks[0]?.newStart, appSessionId);
    else registeredActions().openFile(detail.filePath, detail.hunks[0]?.newStart);
    return;
  }
  const spill = detail.kind === 'shell' || detail.kind === 'mcp' || detail.kind === 'generic' ? detail.spill : null;
  if (spill?.ref && machineFor(appSessionId) !== ipc.localMachine) openLog(appSessionId, spill.path, cell.label, spill.ref);
  else openLog(appSessionId, spill?.path ?? null, cell.label);
}

// E7 start: the transcript's Reply under a message from another session, and its Message on a listing row (E7
// execution document, Design §4): the relay store asks the row's session, by one `'next'` steer, to SendMessage the
// text to the address; the row reads that ask back through `peerReplies` (the store's relay for the address, the same
// object until it changes). Whether the session had a turn open when asked is the line's clause, as the drill-in's.
export async function replyToPeer(appSessionId: AppSessionId, target: PeerAddress, text: string): Promise<void> {
  const turnOpen = (useSessions.getState().engine.get(appSessionId)?.turn ?? null) !== null;
  await useRelays.getState().send(appSessionId, { kind: 'peer', ...target }, text, turnOpen);
}

export const peerReplies: PeerReplies = {
  subscribe: (listener) => useRelays.subscribe(listener),
  get: (appSessionId, address) => useRelays.getState().peers.get(peerRelayKey(appSessionId, address)),
  dismiss: (appSessionId, address) => useRelays.getState().dismiss(peerRelayKey(appSessionId, address)),
};
// E7 end

// Open output on a task notice uses the very same identity as Output on the job, not the tab's current launch.
export const outputAction: NonNullable<TranscriptActions['outputAction']> = (appSessionId) => {
  if (appSessionId === null) return null;
  if (machineFor(appSessionId) !== ipc.localMachine) return (output) => {
    const ref = jobRef(output);
    if (ref) openLog(appSessionId, output.path, output.title, ref);
    else openLog(appSessionId, output.path, output.title); // no origin: Log refuses the unbound path
  };
  const holder = useSessions.getState().records.get(appSessionId)?.holder.kind;
  if (holder === 'terminal' || holder === 'background_job') return null;
  return (output) => void openLog(appSessionId, output.path, output.title);
};

export const agentTranscriptActions: Pick<TranscriptActions, 'openSubagent' | 'openFullLog' | /* E7 */ 'replyToPeer' | 'peerReplies' | /* U3 */ 'outputAction'> = { openSubagent, openFullLog, replyToPeer, peerReplies, outputAction };
