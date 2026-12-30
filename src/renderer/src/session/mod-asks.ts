// What a mod asks of the window its session is shown in (`session.ui.asked`; the mod client repair, U4): the person's
// selection (`$.ui.selection`) and an agent's transcript brought forward (`$.ui.view`). The selection is the last one the
// person made in that session's own pane, and no other's: a key, a press or the message box taking the highlight down
// leaves it, a click on the conversation dismisses it, and it goes once a prompt sent after it has run. A view is opened
// only for a press made in this window.
import type { AgentId, AppSessionId } from '@shared/graph/ids';
import type { SurfaceReply } from '@shared/engine/surface';
import type { MawsBridge } from '@shared/ipc/schema';
import { shownHere } from '../app/plugin-toasts';
import { ASK_ACTIONABLE_MS } from '../engine-surface/asks';
import { pressedHere } from '../engine-surface/presses';
import { ipc } from '../ipc/client';
import { listenToLaunch } from '../lane-b/open-launch'; // RW5
import { remoteUnavailableOf } from '../lane-b/remote-unavailable';
import { panelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { siteOf } from '../transcript/view/menu/target';
import { AGENT_TOOL_IDS } from '../tools/agents/tool-ids';

const TEXT_MAX = 1_000_000; // the wire's
const EDITABLE = 'input, textarea, select, [contenteditable]:not([contenteditable="false"])';
const CONTROL = `${EDITABLE}, button, a, summary, label, [role="button"], [role="menuitem"], [role="tab"]`;

interface Selected {
  text: string;
  instanceId?: string; // the transcript row it lies in, by the id its drawing is asked under
  prompted: boolean; // a prompt has been sent since
}
const elementOf = (node: Node | null): Element | null => (node instanceof Element ? node : (node?.parentElement ?? null));

function trackSelection(client: MawsBridge): { of(appSessionId: AppSessionId): Selected | undefined; stop(): void } {
  const held = new Map<string, Selected>();
  const read = () => {
    const selection = document.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
    const within = elementOf(selection.getRangeAt(0).commonAncestorContainer);
    const pane = within?.closest<HTMLElement>('[data-conversation]');
    if (!within || !pane || within.closest(EDITABLE)) return;
    const text = selection.toString().slice(0, TEXT_MAX);
    if (text.trim() === '') return;
    const instanceId = siteOf(within)?.requestId;
    held.set(pane.dataset.conversation!, { text, ...(instanceId !== undefined && { instanceId }), prompted: false });
  };
  // read as the hand lets go, and never while it drags: a long selection's text is not made at each move
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(read, 120);
  };
  const down = (event: PointerEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const pane = target?.closest<HTMLElement>('[data-conversation]');
    if (event.button === 0 && !event.shiftKey && pane && !target!.closest(CONTROL)) held.delete(pane.dataset.conversation!);
  };
  document.addEventListener('selectionchange', changed);
  document.addEventListener('pointerdown', down, true);
  const offTurns = listenToLaunch(client, { kinds: ['turn.started', 'turn.ended'] }, { events({ how, appSessionId, events }) {
    if (how === 'whole') return; // its turns are from before the selection too
    for (const { kind } of events) {
      const selected = held.get(appSessionId);
      if (selected === undefined) return;
      if (kind === 'turn.started') selected.prompted = true;
      else if (kind === 'turn.ended' && selected.prompted) held.delete(appSessionId);
    }
  }, part() {} /* as the whole */, readAgain(appSessionId) {
    if (held.get(appSessionId)?.prompted) held.delete(appSessionId); // the turn it was for may have ended
  } });
  return {
    of: (appSessionId) => {
      clearTimeout(timer);
      read();
      return held.get(appSessionId);
    },
    stop() {
      clearTimeout(timer);
      document.removeEventListener('selectionchange', changed);
      document.removeEventListener('pointerdown', down, true);
      offTurns();
    },
  };
}

function view(appSessionId: AppSessionId, agentId: string | null): boolean {
  if (!shownHere(appSessionId)) useLayout.getState().openSession(appSessionId);
  // the main conversation stands beside the panel, so going back to it is showing the session
  if (agentId !== null) panelHost.addTool(AGENT_TOOL_IDS.subagents, { appSessionId, params: { agentId: agentId as AgentId, appSessionId } });
  return true;
}

export function connectModAsks(client: MawsBridge = ipc): () => void {
  const selection = trackSelection(client);
  const answerOf = (appSessionId: AppSessionId, ask: string, agentId: string | null, answersPress: string | null): SurfaceReply | null => {
    if (ask === 'view') return pressedHere(answersPress) ? { ask, shown: view(appSessionId, agentId) } : null;
    if (ask !== 'selection' || !shownHere(appSessionId)) return null; // another window's, or the host's to refuse
    const { text, instanceId } = selection.of(appSessionId) ?? {};
    return { ask, ...(text !== undefined && { text }), ...(instanceId !== undefined && { instanceId }) };
  };
  const off = client.on('session.ui.asked', ({ appSessionId, requestId, at, ask, agentId, answersPress }) => {
    const id = appSessionId as AppSessionId;
    if (Date.now() - Date.parse(at) > ASK_ACTIONABLE_MS || remoteUnavailableOf(id, 'session.ui.reply') !== null) return;
    const answer = answerOf(id, ask, agentId, answersPress);
    if (answer === null) return;
    void client.invoke('session.ui.reply', { appSessionId, requestId, answer }).then((result) => {
      if (!result.ok) console.warn(`[mod-asks] ${ask} not answered: ${result.error.message}`);
    });
  });
  return () => {
    off();
    selection.stop();
  };
}
