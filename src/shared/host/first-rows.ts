// RW10 G13 (docs/doperpowers/specs/2026-12-30-rw10-g13-first-answer-design.md, "The bound"): of the app's own rows (side
// threads), those a first answer has room for. They stand in no launch, so they go by their time: from that of the
// answer's first whole place on, the newest first where there are more. The older ones come with the pages of their time.
import type { SessionEvent } from '../graph/events';
import { beforePlace } from '../graph/event-id';
import { FIRST_ROWS_BYTES } from '../graph/light-event';
import type { OpeningAnswer } from '../ipc/schema/session';

/** When what the opening has every event of begins; null where it has all, or nothing after its place yet. */
export function beginsAt({ kind, from, events }: Pick<OpeningAnswer, 'kind' | 'from' | 'events'>): number | null {
  if (kind !== 'first' || from === undefined) return null;
  const first = events.find((event) => !beforePlace(event, from));
  return first === undefined ? null : Date.parse(first.at);
}

/** Providers need not be chronological: a thread opened long ago can have the very newest summary. */
export function firstRows(rows: readonly SessionEvent[], since: number | null, maxBytes = FIRST_ROWS_BYTES): SessionEvent[] {
  const eligible = rows.filter((row) => since === null || Date.parse(row.at) >= since);
  eligible.sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  let left = maxBytes - 1; // each row pays for a comma, the first for the opening bracket
  const from = eligible.findLastIndex((row) => (left -= Buffer.byteLength(JSON.stringify(row)) + 1) < 0);
  return eligible.slice(from + 1);
}
