// What the prompt chords (⌥⌘↑, ⌥⌘↓) and the message arrows (↑, ↓) stop on in a drawn list, and the step between stops
// (UX wave U3b, landing 2, M7; docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 23 and
// 25, Interfaces §I). Pure: the view asks them over the rows it draws.
import type { Row } from './rows';

/** A prompt for the two chords (decision 23): the owner's bubble, a steer included; not MAWS's "You approved" line, a
 *  message still waiting, an approval drawn beside its message, or one of MAWS's answer envelopes. Desktop's test (a user
 *  entry that is not synthetic and has text) in this model's terms. */
export function isPromptStop(row: Row): boolean {
  return row.kind === 'user' && row.consent === undefined && row.pending === undefined && row.unread === undefined && row.beside === undefined && row.answer === undefined;
}

/** A message for the arrows: a prompt stop, or an answer or a message to the person that is not streaming. */
export function isMessageStop(row: Row): boolean {
  return isPromptStop(row) || (row.kind === 'assistant_text' && (row.phase === 'answer' || row.forHuman === true) && !row.live);
}

/** The index of the next (`direction` 1) or previous (-1) row past `from` that `is` holds for; -1 past either end. A
 *  `from` of -1 starts before the first row. */
export function stepFrom(rows: readonly Row[], is: (row: Row) => boolean, from: number, direction: -1 | 1): number {
  for (let at = from + direction; at >= 0 && at < rows.length; at += direction) if (is(rows[at]!)) return at;
  return -1;
}
