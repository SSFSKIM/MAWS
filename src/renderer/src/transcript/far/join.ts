// Where the far window meets the present (RW10 P4): whether, from a row both draw to a last thing both hold, both sides
// list the same messages with the same blocks in the same order, each finished. Two rows of one name prove nothing by
// themselves: a group is named by its first call alone, and one side can hold a call the other took back.
import type { EventId } from '@shared/graph/ids';
import { lightFrom } from '../model/derive';
import type { TranscriptState } from '../model/reduce';
import type { RowId, TurnId } from '../model/rows';

interface Listed {
  name: string; // the engine's own: what it is, by its message and block, or its call
  turn: TurnId;
  finished: boolean;
}

/** What a side lists from the branch it draws. `part`: the events it holds only a piece of. */
export function listOf(state: TranscriptState, part?: ReadonlyMap<EventId, unknown>): Listed[] {
  const hidden = new Set(state.hidden?.turns ?? []);
  const list: Listed[] = [];
  for (const id of state.order) {
    if (hidden.has(id)) continue;
    const turn = state.turns.get(id)!;
    const back = new Set<string>();
    const results = new Set<string>();
    for (const event of turn.events) {
      if (event.kind === 'boundary.retraction') for (const uuid of event.retractedMessageUuids) back.add(uuid);
      else if (event.kind === 'assistant.block.complete') for (const uuid of event.supersedes) back.add(uuid);
      else if (event.kind === 'tool.result') results.add(event.toolUseId);
    }
    for (const event of turn.events) {
      if (!('messageUuid' in event) || (event.messageUuid !== null && back.has(event.messageUuid))) continue;
      const whole = !(part?.has(event.id) ?? false);
      if (event.kind === 'user.message') {
        if (!event.isSynthetic && event.messageUuid !== null) list.push({ name: `user:${event.messageUuid}`, turn: id, finished: whole });
      } else if (event.kind === 'tool.use') list.push({ name: `call:${event.toolUseId}`, turn: id, finished: results.has(event.toolUseId) });
      else if (event.kind === 'assistant.block.complete') {
        const { block } = event;
        const kind = block.type === 'text' ? 'text' : block.type === 'thinking' ? 'think' : null;
        const text = block.type === 'text' ? block.text : block.thinking;
        if (kind !== null && typeof text === 'string' && text.trim() !== '') list.push({ name: `${kind}:${event.apiMessageId}:${event.blockIndex}`, turn: id, finished: whole });
      }
    }
    for (const [identity, block] of turn.live) {
      if (block.completed || block.buffer.trim() === '' || (block.blockType !== 'text' && block.blockType !== 'thinking')) continue;
      list.push({ name: `${block.blockType === 'text' ? 'text' : 'think'}:${identity}`, turn: id, finished: false });
    }
  }
  return list;
}

const CALLS = /^(?:cell|cell:reads|plan|question|sheet|ask|delivery|to-human|artifact|browser|agents):(?!think:|reads:)(.+)$/;
/** What a row is of, as `listOf` names it; null for a row that isn't the engine's own by name (a boundary, a turn's line). */
export function nameOfRow(id: RowId): string | null {
  const cell = id.startsWith('group:') ? id.slice('group:'.length) : id;
  if (/^(user|text|think):/.test(cell)) return cell;
  if (cell.startsWith('cell:think:')) return cell.slice('cell:'.length);
  const call = CALLS.exec(cell);
  return call === null ? null : `call:${call[1]}`;
}

export type Meeting =
  | { is: 'joined' }
  | { is: 'light'; events: readonly EventId[] } // the same by name, and the present doesn't hold these whole yet
  | { is: 'apart' }; // not the same from there on, or not shown to be

/** Whether the present can take the window's place at `row`, which both draw. */
export function meetingAt(row: RowId, far: { state: TranscriptState; part?: ReadonlyMap<EventId, unknown> }, present: TranscriptState): Meeting {
  const name = nameOfRow(row);
  if (name === null) return { is: 'apart' };
  const window = listOf(far.state, far.part);
  const now = listOf(present);
  const [a, b] = [window.findIndex((item) => item.name === name), now.findIndex((item) => item.name === name)];
  if (a < 0 || b < 0 || !window[a]!.finished || !now[b]!.finished) return { is: 'apart' };
  const rest = window.slice(a);
  if (rest.length > now.length - b || rest.some((item, i) => item.name !== now[b + i]!.name)) return { is: 'apart' };
  const light = lightFrom(present, now[b]!.turn); // of its turn and all after it: rows are drawn only past what is not read yet
  return light.length === 0 ? { is: 'joined' } : { is: 'light', events: light };
}
