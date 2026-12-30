// The Subagents drill-in (C8b execution document, M2; K2; mockup 03 study 02): Back, the agent's identity with
// `<model> · <elapsed> · <tokens>`, each value only when known (no effort cell: no source gives a child's effort; the
// word cut, T183, P97, T184: no words for a missing value and no `Dispatched by <session>`, said by the tab already) and
// `Stop agent` behind a confirmation; C6's `Transcript variant: 'child'` over the child's own `ipcSource`, which it
// mounts and never builds (the store's one attachment is shared with C5's agent tab), with the registered actions and
// C7's inline request card, so a child's permission is answered in place; then the relay composer.
// 2026-11-06 (the remote drill-in): another machine's terminal session's child is drawn from that machine's plane, its
// own watch of the agent (`lane-a/view/RemoteAgentTranscript.tsx`, loaded only for such a session), where its machine's
// endpoint carries it; elsewhere its port's gap says why.
import { Popover } from 'radix-ui';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentId, AppSessionId, ToolUseId } from '@shared/graph/ids';
import type { SessionPhase } from '@shared/ipc/schema/session';
import { RESULTS_CAPABILITY } from '@shared/ipc/schema/history';
import { isAddress, machineOf } from '@shared/machine/address';
import { useMachines } from '../../../stores/machines';
import { conversationIn } from '../../../transcript/far/go';
import type { PanelToolContext } from '../../../panel/tool';
import { renderInlineRequest } from '../../../composer';
import { useSessions } from '../../../stores/sessions';
import { useRemoteLaneA } from '../../../lane-a/remote-session';
import { useSessionControls } from '../../../session/controls/controls-for'; // P5 O9 M5
import type { SessionControls } from '../../../session/controls/types'; // P5 O9 M5
import { ipcSource, SubagentGlyph, Transcript, useRegisteredActions, useTranscriptStore, type TranscriptSource } from '../../../transcript';
import { useAgentLookup } from '../../../transcript/view/agent-lookup';
import { useMessageFates } from '../../../transcript/view/message-fates'; // RW10 G7
import { agentTranscriptActions } from '../actions';
import { SUBAGENTS_COPY } from '../copy';
import { elapsedOf, formatElapsed, formatTokens } from '../model/elapsed';
import { isEnded, rowTitle, type TaskNode } from '../model/task-graph';
import { useTaskGraph } from '../store';
import { RelayComposer } from './RelayComposer';
import { agentOfToolUse, refOf, STOP_DOUBT_MS, taskOf, useTicker } from './shared';
import type { SubagentsHandle } from './SubagentsTool';
import { displayTitle } from '../../../sessions/title';
import { QuietSpinner } from '../../../ui/spinner';
import { UNAVAILABLE_LOOK, UnavailableButton } from '../../../ui/tip';

// The child's source: C6's `ipcSource` in the product; the `#panel` harness sets `HarnessSession.childSource(ref)` here
// (as C8a's `child` tool mounts it), so the product path stays `ipcSource`.
type ChildSourceFor = (appSessionId: AppSessionId, agentId: AgentId) => TranscriptSource;
let childSourceOverride: ChildSourceFor | null = null;
export function setChildSourceFor(sourceFor: ChildSourceFor | null): void {
  childSourceOverride = sourceFor;
}
const childSourceFor: ChildSourceFor = (appSessionId, agentId) => childSourceOverride?.(appSessionId, agentId) ?? ipcSource(appSessionId, agentId);

const EndedAgent = lazy(() => import('../../../transcript/far/FarView').then((module) => ({ default: module.EndedAgent })));
const RemoteAgentTranscript = lazy(() => import('../../../lane-a/view/RemoteAgentTranscript').then((module) => ({ default: module.RemoteAgentTranscript })));

// C5's liveness rule as its digest carries it (the one C6's shell transcript applies to its keys): a child runs in its
// parent's process, so the parent's phase says whether the child's key may tick.
const LIVE_PHASES: ReadonlySet<SessionPhase> = new Set(['starting', 'working', 'waiting', 'idle']);

function BackButton({ handle }: { handle: SubagentsHandle }) {
  return (
    <button type="button" onClick={handle.back} className="m-2 mb-0 h-7 self-start rounded-sm px-2 text-ui-sm text-fg-muted outline-accent hover:bg-bg-hover hover:text-fg focus-visible:outline-2">
      {SUBAGENTS_COPY.back}
    </button>
  );
}

interface Props {
  appSessionId: AppSessionId;
  agentId: AgentId;
  handle: SubagentsHandle;
  draft: string;
  ctx: PanelToolContext;
}

export function DrillIn({ appSessionId, agentId, handle, draft, ctx }: Props) {
  const node = useTaskGraph((s) => s.entries.get(appSessionId)?.graph.tasks.get(taskOf(agentId)));
  const sessionTitle = displayTitle(ctx.session);
  const controls = useSessionControls(appSessionId); // P5 O9 M5
  const driven = controls && controls.turn() !== null ? controls : null;
  const title = node ? rowTitle(node) : agentId;

  // P5 O9 M9: a session whose port withholds a subagent's own rows (another machine's) shows why in their place, and no
  // child source is built for it (this machine's reads know nothing of that session); Stop and Tell stay. 2026-11-06:
  // another machine's terminal session's child, where its port carries it, is that machine's plane's (no child source).
  const rowsGap = controls?.capability('subagent-rows') ?? null;
  const gap = rowsGap !== null && !rowsGap.available ? rowsGap.reason : null;
  const listedA = useRemoteLaneA(appSessionId);
  const recorded = useSessions((s) => s.records.has(appSessionId));
  const remote = listedA && !recorded; // controls-for's rule: a listed lane A row with no record here
  const machine = isAddress(appSessionId) ? machineOf(appSessionId) : null;
  const supports = useMachines(s => machine !== null && s.machines.get(machine)?.capabilities?.includes(RESULTS_CAPABILITY));
  // Earlier holds agents known only from their sidecars: no live status, but the same need for bounded history.
  const conversation = node && node.status !== 'running' ? node.conversation ?? conversationIn(appSessionId) : null;
  // A down link loses the peer's capability list, not the reading already on screen. Don't carry that
  // choice to another child or conversation, or past a welcome from a peer without results.
  const identity = conversation && JSON.stringify([appSessionId, conversation, agentId]);
  const [held, hold] = useState(supports ? identity : null);
  const reader = (supports ?? (held === identity)) ? identity : null;
  if (reader !== held) hold(reader);
  const ended = reader ? conversation : null;
  const source = useMemo(() => (gap === null && !remote && !ended ? childSourceFor(appSessionId, agentId) : null), [appSessionId, agentId, gap, remote, ended]);
  useAgentLookup(source?.key ?? null, appSessionId); // a sibling named from the session's task graph (board 951: again after an eviction); `ipcSource` names its key
  useMessageFates(source?.key ?? null, appSessionId); // RW10 G7: an agent's sends stand in its session's listing
  const registered = useRegisteredActions();
  const actions = useMemo(() => ({ ...registered, ...agentTranscriptActions }), [registered]);
  const renderRequest = useMemo(() => renderInlineRequest(appSessionId), [appSessionId]);

  // The key's liveness, as C6's shell transcript tells it for C5's agent tab: an unset key ticks from the wall clock.
  const live = useSessions((s) => LIVE_PHASES.has(s.digests.get(appSessionId)?.phase as SessionPhase));
  useEffect(() => {
    const key = source?.key;
    if (!key) return;
    useTranscriptStore.getState().setLive(key, live);
    return () => useTranscriptStore.getState().setLive(key, null);
  }, [source, live]);

  const ticking = node !== undefined && elapsedOf(node, 0)?.live === true && ctx.visible;
  const now = useTicker(ticking);
  const elapsed = node ? elapsedOf(node, now) : null;
  const meta = SUBAGENTS_COPY.header(
    node?.agent?.model ?? ctx.status?.subagentModel ?? null,
    elapsed ? formatElapsed(elapsed.ms) : null,
    node?.usage ? formatTokens(node.usage.totalTokens) : null,
  );

  return (
    <div data-view="agent" className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col border-b border-border">
        <BackButton handle={handle} />
        <div className="flex items-start gap-2.5 px-4 pt-2 pb-3">
          {node && <SubagentGlyph agent={refOf(node)} className="shrink-0 text-prose text-accent" />}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-ui font-semibold">{title}</h2>
            <p data-part="agent-meta" className="truncate text-ui-sm text-fg-muted tabular-nums">
              {meta}
            </p>
          </div>
          {!driven && node?.status === 'running' && ctx.status !== null && <StopAgent key={node.taskId} appSessionId={appSessionId} node={node} title={title} />}
          {/* P5 O9 M5: a session driven through its bridge stops the agent by its id, while the agent has not ended, whatever
              engine status MAWS kept from an earlier run of the session */}
          {driven && !(node && isEnded(node.status)) && <StopAgent key={agentId} appSessionId={appSessionId} node={node} title={title} driven={{ controls: driven, agentId }} />}
        </div>
      </header>
      {machine && ended ? (
        <Suspense fallback={null}>
          <EndedAgent key={reader} tab={appSessionId} machine={machine} conversation={ended} agent={agentId} />
        </Suspense>
      ) : gap !== null ? (
        <p role="status" data-testid="subagent-rows-gap" className="m-0 min-h-0 flex-1 px-4 py-3 text-ui-sm text-fg-muted">
          {gap}
        </p>
      ) : source === null ? (
        <Suspense fallback={null}>
          <RemoteAgentTranscript key={agentId} appSessionId={appSessionId} agentId={agentId} actions={actions} renderRequest={renderRequest} className="min-h-0 flex-1" />
        </Suspense>
      ) : (
        <Transcript key={source.key ?? agentId} source={source} variant="child" actions={actions} renderRequest={renderRequest} className="min-h-0 flex-1" />
      )}
      <RelayComposer appSessionId={appSessionId} agentId={agentId} node={node} status={ctx.status} sessionTitle={sessionTitle} visible={ctx.visible} draft={draft} onDraft={handle.setDraft} onSent={() => handle.clearDraftFor(agentId)} />
    </div>
  );
}

const ACTION = 'shrink-0 rounded-sm border border-border-strong px-2 py-0.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2 disabled:text-fg-faint disabled:hover:bg-transparent';

// A running agent's stop is irreversible, so it asks first (Codex confirms it); the node reads stopping until the
// engine's terminal frame, and a refused call says why.
// P5 O9 M5: `driven`, the session's bridge stops it (`stop-agent`), the button closed with the control's reason. P5 O9: a
// stop whose outcome is unknown says it may not have stopped, and is offered again after STOP_DOUBT_MS.
function StopAgent({ appSessionId, node, title, driven }: { appSessionId: AppSessionId; node: TaskNode | undefined; title: string; driven?: { controls: SessionControls; agentId: AgentId } }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  const [doubted, setDoubted] = useState(false);
  const doubt = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (doubt.current !== null && clearTimeout(doubt.current)), []);
  const closed = driven ? driven.controls.capability('stop-agent') : null;
  const stop = () => {
    setOpen(false);
    setError(null);
    if (driven) {
      setAsked(true);
      setDoubted(false);
      if (doubt.current !== null) clearTimeout(doubt.current);
      void driven.controls.stopAgent(driven.agentId).then((result) => {
        if (result.state === 'refused') {
          setAsked(false);
          setError(result.message);
        } else if (result.state === 'unknown') {
          setDoubted(true);
          doubt.current = setTimeout(() => {
            doubt.current = null;
            setAsked(false);
          }, STOP_DOUBT_MS);
        }
      });
      return;
    }
    if (!node) return;
    void useTaskGraph
      .getState()
      .stop(appSessionId, node.taskId)
      .then((result) => {
        if (!result.ok) setError(result.message);
      });
  };
  return (
    <div className="flex shrink-0 flex-col items-end gap-1">
      {node?.stopping || asked ? (
        <button type="button" disabled className={ACTION}>
          {SUBAGENTS_COPY.stopping}
        </button>
      ) : closed && !closed.available ? (
        // board ticket 815: greyed, it keeps Tab, its reason the tip and the description
        <UnavailableButton reason={closed.reason}>
          <button type="button" className={`${ACTION} ${UNAVAILABLE_LOOK}`}>
            {SUBAGENTS_COPY.stopAgent}
          </button>
        </UnavailableButton>
      ) : (
        <Popover.Root open={open} onOpenChange={setOpen}>
          <Popover.Trigger asChild>
            <button type="button" className={ACTION}>
              {SUBAGENTS_COPY.stopAgent}
            </button>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 flex w-60 flex-col gap-2 rounded-md border border-border-strong bg-bg-overlay p-3 text-ui text-fg">
              <p>{SUBAGENTS_COPY.stopConfirm(title)}</p>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setOpen(false)} className={ACTION}>
                  {SUBAGENTS_COPY.stopConfirmNo}
                </button>
                <button type="button" onClick={stop} className={`${ACTION} text-danger`}>
                  {SUBAGENTS_COPY.stopConfirmYes}
                </button>
              </div>
            </Popover.Content>
          </Popover.Portal>
        </Popover.Root>
      )}
      {error !== null && <p className="max-w-48 text-right text-ui-sm text-danger">{SUBAGENTS_COPY.stopFailed(error)}</p>}
      {doubted && <p className="max-w-48 text-right text-ui-sm text-warning">{SUBAGENTS_COPY.stopUncertain}</p>}
    </div>
  );
}

// A selection by tool use before `subagent.started` (or the sidecar) names the agent: it becomes the drill-in once one
// does.
export function PendingAgent({ appSessionId, toolUseId, handle }: { appSessionId: AppSessionId; toolUseId: ToolUseId; handle: SubagentsHandle }) {
  const resolved = useTaskGraph((s) => agentOfToolUse(s.entries.get(appSessionId), toolUseId));
  useEffect(() => {
    if (resolved !== null) handle.resolvePending(toolUseId, resolved);
  }, [handle, toolUseId, resolved]);
  return (
    <div data-view="pending" className="flex h-full min-h-0 flex-col">
      <BackButton handle={handle} />
      <p className="flex flex-1 items-center justify-center p-4">
        <QuietSpinner label={SUBAGENTS_COPY.waitingToStart} /* the word cut (T189) */ />
      </p>
    </div>
  );
}
