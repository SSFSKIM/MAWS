// One lane A request as an attention item and the request view a card reads (P5 O9 M6, "The item"; M9: the same for a
// remote session's request, which its pane docks): the item of the kind the bridge's own rule names (`requestKind`; UX
// wave U1a, A5: an asynchronous question, which does not block the agent, is `async_input`, "Question waiting"), and
// the request built from the raised record (tool, input, questions, suggestions) in the shape of the engine's own request
// event, so the card, the hover preview and the docked swap read it as they read a broker item's. Both halves read it:
// the local spine's list (src/services/lane-a/attention.ts) and the renderer's remote pane
// (src/renderer/src/lane-a/remote-connect.ts), which lifts the id to the session's machine (OX2).
import { LANE_A_ITEM_PREFIX } from '@shared/attention/lane-a-item';
import type { AttentionItem } from '@shared/graph/attention';
import type { Question, SessionEvent } from '@shared/graph/events';
import type { AgentId, AppSessionId, AttentionId, EventId, RequestId, SessionId, ToolUseId } from '@shared/graph/ids';
import type { LaneARaised } from '@shared/ipc/schema/lane-a';
import { requestKind } from './answers';

export interface LaneAEntry {
  item: AttentionItem;
  request: SessionEvent;
  raised: LaneARaised;
  launch?: string; // RW10 X8: the launch that raised it, set by the spine's list; absent where its bridge names none
}

const record = (value: unknown): Record<string, unknown> => (value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);

// The engine's question shape (`QuestionSchema`), as the engine host reads a `can_use_tool` request's.
const questionsOf = (input: Record<string, unknown>): Question[] =>
  (Array.isArray(input.questions) ? input.questions : []).map((raw) => {
    const q = record(raw);
    return {
      question: String(q.question ?? ''),
      header: String(q.header ?? ''),
      options: (Array.isArray(q.options) ? q.options : []).map((o) => ({ label: String(record(o).label ?? ''), description: str(record(o).description), preview: str(record(o).preview) })),
      multiSelect: q.multiSelect === true,
    };
  });

// The one line Needs you shows, in the broker's words (`engine-host/broker.ts` `shapeOf`).
function summaryOf(raised: LaneARaised, kind: ReturnType<typeof requestKind>): string {
  if (kind === 'question') return questionsOf(raised.input)[0]?.question || 'Question';
  if (kind === 'plan') return 'Plan ready for review';
  const detail = str(raised.input.command) ?? str(raised.input.description) ?? '';
  return detail.length > 0 ? `${raised.tool}: ${detail.slice(0, 80)}` : raised.tool;
}

// cyrb53 (public domain): 53 bits of a text, read at once where a SHA-256 would have to be awaited
function digestOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i);
    a = Math.imul(a ^ unit, 2654435761);
    b = Math.imul(b ^ unit, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

/**
 * RW6: which request a card shows, as its request view's event id: the item's id with the raise's `appearance`, or, from
 * an sminos that gives none, with a digest of what it asks. A request settled and raised again under its id is another by
 * its appearance; without one, only where it asks something else. `t` tells nothing: a resync restamps the same raise.
 */
export const laneARequestId = (raised: LaneARaised): EventId =>
  `${LANE_A_ITEM_PREFIX}${raised.session}:${raised.request}:${raised.appearance ?? `~${digestOf(JSON.stringify([raised.tool, raised.input, raised.suggestions ?? null]))}`}` as EventId;

/** The request `raised` of session `appId` as an attention item and its request view, first seen at `createdAt`. */
export function laneAEntryOf(appId: AppSessionId, raised: LaneARaised, createdAt: string): LaneAEntry {
  const kind = requestKind(raised); // the shape of the answer, and of the request view
  const requestId = raised.request as RequestId;
  const toolUseId = (raised.toolUseId ?? raised.request) as ToolUseId;
  const agentId = (raised.agentId ?? null) as AgentId | null;
  const id = `${LANE_A_ITEM_PREFIX}${raised.session}:${raised.request}`; // a prompt its terminal shows too
  const item: AttentionItem = {
    id: id as AttentionId,
    appSessionId: appId,
    sessionId: raised.session as SessionId,
    kind: raised.async === true ? 'async_input' : kind, // U1a (A5): no anchor, so it opens its session, never a mark
    request: { requestId, toolUseId, taskId: null, agentId },
    summary: summaryOf(raised, kind),
    createdAt,
    state: 'pending',
    stateChangedAt: createdAt,
    expiresAt: raised.deadline ?? null,
  };
  const base = { id: laneARequestId(raised), sessionId: raised.session as SessionId, at: createdAt, seq: null, agentId, parentToolUseId: null };
  const request: SessionEvent =
    kind === 'question'
      ? { ...base, kind: 'question.requested', requestId, toolUseId, questions: questionsOf(raised.input) }
      : kind === 'plan'
        ? { ...base, kind: 'plan.requested', requestId, toolUseId, plan: str(raised.input.plan) ?? '', input: raised.input }
        : {
            ...base, kind: 'permission.requested', requestId, toolUseId, toolName: raised.tool, displayName: null, input: raised.input,
            description: null, decisionReasonType: null, suggestions: raised.suggestions ?? [], blockedPath: null,
          };
  return { item, request, raised };
}
