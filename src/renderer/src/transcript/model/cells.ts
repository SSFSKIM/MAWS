// The window supplies the turn's live context and handles cut and merged cells.
// A history search uses the same pure call and line projections.
import type { SessionEvent } from '@shared/graph/events';
import type { EventId, ToolUseId } from '@shared/graph/ids';
import { truncationOf, type ToolRecord, type TurnContext } from '@shared/transcript/cells';
import { headLength, isLeftOut, isRanThen } from './cut';
import { classifyTool, continuedAfter, isAbortedReason } from './classify';
import { cellLabel, thinkingLabel } from './copy';
import { cellId } from './keys';
import type { TurnState } from './reduce';
import type { Cell, CellDetail } from './rows';
export * from '@shared/transcript/cells';

// UX wave U2 (decision 23): a closed turn whose line reads stopped (derive.ts's divider state): closed as stopped by the
// reader (a file's interrupt marker, a process's exit), else by an aborted terminal reason (the wire's, and the end
// another machine's rows get synthesised), else closed with no recorded end.
export const closedAsStopped = (turn: TurnState): boolean =>
  turn.state === 'closed' && (turn.closedBy !== null ? turn.closedBy === 'stopped' : turn.ended === null || isAbortedReason(turn.ended.terminalReason));

// The one place a turn's context is made, for its derivation and for the mods' asks (surface/adapters.ts), so the two
// cannot read a call differently. Made once per revision of the turn: the reducer clones a turn on its first change in a
// batch and bumps its version on every structural one, and a mounted cell's ask must not pass over the turn's events again
const contexts = new WeakMap<TurnState, { version: number; events: number; state: TurnState['state']; closedBy: TurnState['closedBy']; ended: TurnState['ended']; context: TurnContext }>();
export function turnContextOf(turn: TurnState): TurnContext {
  const known = contexts.get(turn);
  if (known && known.version === turn.version && known.events === turn.events.length && known.state === turn.state && known.closedBy === turn.closedBy && known.ended === turn.ended) return known.context;
  const context = { closed: turn.state === 'closed', stopped: closedAsStopped(turn), continued: continuedAfter(turn.events, turn.agentId), lastAt: turn.events.at(-1)?.at ?? turn.startedAt };
  contexts.set(turn, { version: turn.version, events: turn.events.length, state: turn.state, closedBy: turn.closedBy, ended: turn.ended, context });
  return context;
}

/**
 * RW5: a call the state holds a head of (cut.ts), its input or its result being too large to have come whole: what is
 * worked out from the cut words, and could be wrong, is not on the cell.
 */
export function headCell(cell: Cell, rec: ToolRecord, heads: ReadonlySet<EventId> | undefined): Cell {
  const events = [rec.use, rec.result].filter((event) => event !== null && heads?.has(event.id) === true) as SessionEvent[];
  if (events.length === 0) return cell;
  const { detail } = cell;
  const large: Cell = {
    ...cell, large: { events: events.map((event) => event.id), length: events.reduce((sum, event) => sum + headLength(event), 0), ...(events.some(isLeftOut) && { leftOut: true }), ...(events.some(isRanThen) && { ranThen: true }) },
    detail: detail.kind === 'edit' ? { ...detail, hunks: [], added: 0, removed: 0 } : detail.kind === 'image' ? { ...detail, images: [] } : detail,
  };
  delete large.outcome;
  delete large.error; // read from its text, whose end can say another thing; that the engine called it a failure stands
  delete large.blocked; // a grant names the whole call
  return large;
}

// Consecutive read cells merge into one: every path, the first cell's id under the `cell:reads:` prefix.
export const MERGEABLE_READS = new Set(['Read', 'NotebookRead', 'LS']);

export function mergeReads(into: Cell, next: Cell): Cell {
  const a = into.detail.kind === 'read' ? into.detail : null;
  const b = next.detail.kind === 'read' ? next.detail : null;
  if (!a || !b) return into;
  const files = [...a.files, ...b.files];
  const merged: Cell = {
    ...into, id: into.id.startsWith('cell:reads:') ? into.id : cellId.reads(into.toolUseId as ToolUseId), paths: files.map((file) => file.path),
    // UX wave U2b (M7; §M): every member read's id, which a stored run's bounds can name (the cell's own id is unchanged)
    reads: [...(into.reads ?? [into.toolUseId as ToolUseId]), ...(next.reads ?? [next.toolUseId as ToolUseId])],
    detail: { kind: 'read', files, preview: [a.preview, b.preview].filter((p) => p !== null).join('\n') || null, truncated: null },
    status: into.status === 'error' || next.status === 'error' ? 'error' : next.status === 'running' ? 'running' : into.status, endedAt: next.endedAt ?? into.endedAt,
  };
  merged.detail = { ...merged.detail, truncated: merged.detail.kind === 'read' ? truncationOf(merged.detail.preview ?? '') : null } as CellDetail;
  merged.label = cellLabel({ kind: 'read', paths: merged.paths });
  return merged;
}

export function thinkingCell(id: string, text: string, live: boolean, at: string, durationMs: number | null, recordedMs: number | null, expanded: boolean): Cell {
  const classification = classifyTool('thinking', null, { denial: null, turn: { closed: false, stopped: false }, continued: false, humanDecision: false, safeguard: 'not_evaluated', imageResult: false, isError: false });
  return {
    id: id as Cell['id'], toolUseId: null, toolName: 'thinking', category: 'other', classification, status: live ? 'running' : 'done',
    label: thinkingLabel(live, durationMs), paths: [], startedAt: at, endedAt: live ? null : at, detail: { kind: 'thinking', text, durationMs, recordedMs }, expanded, agent: null, background: false,
  };
}
