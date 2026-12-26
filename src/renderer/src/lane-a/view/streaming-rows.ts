// The streaming layer's blocks as the rows MAWS's transcript view draws after its derived ones (`Transcript`'s `tail`):
// a text block as a live answer with its authored text unchanged (UX1-C: unfinished marks stay literal, only closed
// marks receive ink), a thinking block as live thinking, each through MAWS's own row components and their Markdown.
// Live thinking is its label alone, as MAWS draws a thinking block with no text: the engine's live
// `thinking` chunks carry none (DC2's walk on 2.1.300, composite 2038124c), and where it records thinking as omitted
// the settled row holds none either. A tool call's input is not drawn while it streams, as MAWS draws none: the call's row appears when its
// transcript row lands. Except a message tool's (the to-human plugin's, or MAWS's former one, which MAWS reads alike,
// `@shared/owner/message-call`): its input is the message itself, which the session writes to its owner as it would write a
// `<message>` span, so it is drawn as it streams (`message-input.ts`) as the row MAWS draws for the call once it lands, a
// `to_human` row (P4-R7), its result still to come. Their ids are the block's identity.
//
// The report's bridge (DC9; the composite's §9.1, "Streaming in the report"). MAWS's report reads turns: its projection
// groups rows by `turnId` and reads streaming marks independently of their closed-only ink. DX4's chunks never enter
// its live buffers (DC6's settling decision: the reducer pairs a block with its row only by a message id the chunks
// lack), so these live rows carry their raw text inline. The projection reads that text as it reads a native live
// buffer: even an open mark folds the turn into its working record, without repairing the displayed text. The rows
// belong to the latest stored turn — the prompt or notification the model is answering. A message tool's streaming
// message marks its turn as its landed row does (`to_human`). Without a turn (a subagent's pane, which draws no report)
// the rows belong to no turn, as DC6 drew them.
import type { ToolUseId } from '@shared/graph/ids';
import type { Row, RowId, TurnId } from '../../transcript/model/rows';
import { isMessageTool } from '@shared/owner/message-call';
import { saysTime } from '../../transcript/model/copy';
import { THOUGHT_LINE_MS, withTimeBefore } from '../../transcript/model/groups';
import type { StreamBlock } from '../stream/layer';
import { streamingMessageText } from './message-input';

const rowId = (block: StreamBlock) => `desk-stream:${block.turnId}:${block.agentId ?? 'main'}:${block.step}:${block.index}` as RowId;

/** The turn the model is answering: the latest turn among the rows the store derived, or none before the first. */
export function latestTurn(rows: readonly Row[]): TurnId | null {
  return rows.findLast((row) => row.turnId !== null)?.turnId ?? null;
}

/** Whether what `turn` streams next joins a run of calls still standing at its end (`groups.ts`: a thought after a run's last call is that run's). */
export function joinsRun(rows: readonly Row[], turn: TurnId | null): boolean {
  const last = turn === null ? undefined : rows.findLast((row) => row.turnId === turn && row.kind !== 'divider');
  return last?.kind === 'group' && last.state === 'active';
}

/** The tail under such a run: a finished thought the run will not draw is not drawn either, so no time is shown and taken back. */
export const underRun = (tail: readonly Row[]): Row[] => tail.filter((row) => row.kind !== 'thinking' || row.live || (row.durationMs ?? 0) >= THOUGHT_LINE_MS);

/**
 * `since`: when the overlay first drew each block, on this window's clock, so a live thinking label ticks from it
 * (`clock: 'wall'`). `closedAt` (P5 O7 M10): when it saw a block close, undefined while it streams, null when it first
 * saw it already closed: a closed thinking block reads its final duration, or none it never saw, and the engine's row then
 * says its own; one with neither text nor a second of time leaves, as its row will have nothing to say (`groups.ts`).
 * Thinking blocks with nothing between them are one thought there, and here (`withTimeBefore`).
 * `turn`: the turn the blocks belong to (the report's bridge); absent, they belong to none. `kept` (P5 O9): the blocks
 * of a step that ended before the engine wrote them (an interrupt cut it), settled: the words of an answer and of a
 * message as far as they came; thinking, which streams no words, none. The engine keeps an assistant block only once
 * it completes, so the session holds none of these words and its next turn won't see them (the M10 sitting): each is
 * marked cut off (`cut`), never the turn's answer, and a cut message was never sent, so it is no message row.
 */
export function streamingRows(blocks: readonly StreamBlock[], since: (block: StreamBlock) => string, options: { turn?: TurnId | null; kept?: boolean; closedAt?: (block: StreamBlock) => string | null | undefined } = {}): Row[] {
  const turnId = options.turn ?? null;
  const live = options.kept !== true;
  const cut = (block: StreamBlock, markdown: string): Row => ({ id: rowId(block), turnId, at: since(block), kind: 'assistant_text', messageUuid: null, blockIndex: block.index, markdown, live: false, phase: 'commentary', model: null, cut: true });
  const rows: Row[] = [];
  let thoughts: Extract<Row, { kind: 'thinking' }>[] = [];
  const endThoughts = (said = false) => { // `said`: the last of them had text, so its row stands with or without a time
    const joined = withTimeBefore(thoughts);
    rows.push(...joined.filter((row, i) => row.live || saysTime(row.durationMs) || (said && i === joined.length - 1)));
    thoughts = [];
  };
  for (const block of blocks) {
    if (block.kind !== 'thinking') endThoughts();
    if (block.kind === 'text') {
      if (live) rows.push({ id: rowId(block), turnId, at: since(block), kind: 'assistant_text', messageUuid: null, blockIndex: block.index, markdown: block.text, live, phase: 'answer', model: null });
      else if (block.text.trim() !== '') rows.push(cut(block, block.text));
    } else if (block.kind === 'thinking') {
      const closed = options.closedAt?.(block);
      if (!live) continue;
      const at = since(block);
      const durationMs = typeof closed === 'string' ? Date.parse(closed) - Date.parse(at) : null;
      thoughts.push({ id: rowId(block), turnId, at, kind: 'thinking', messageUuid: null, text: '', live: closed === undefined, durationMs, recordedMs: null, clock: 'wall' });
      if (closed !== undefined && block.text.trim() !== '') endThoughts(true);
    } else if (isMessageTool(block.toolName) && block.toolUseId !== null) {
      const text = streamingMessageText(block.text);
      if (text !== null) rows.push(live ? { id: rowId(block), turnId, at: since(block), kind: 'to_human', toolUseId: block.toolUseId as ToolUseId, text, pending: true } : cut(block, text));
    }
  }
  endThoughts();
  return rows;
}
