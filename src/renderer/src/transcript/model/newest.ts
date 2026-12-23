// Which of a transcript's message rows is the newest to name a session or an agent, and how long after a message to it
// an answer came (spec 2026-12-23, bindings 4 and 5). A turn's rows are read once for each time they change, so a row
// asks this of every change of the store.
import { keysOf, partiesOf } from './message';
import type { TranscriptState } from './reduce';
import type { Row } from './rows';

type MessageRow = Extract<Row, { kind: 'agent_message' }>;
interface Naming { id: string; at: string; out: boolean; keys: string[] }

const byRows = new WeakMap<readonly Row[], readonly Naming[]>();
const NONE: readonly Naming[] = [];
function namingsOf(state: TranscriptState, at: number): readonly Naming[] {
  const rows = state.memo.get(state.order[at]!)?.rows;
  if (rows === undefined) return NONE;
  let held = byRows.get(rows);
  if (held === undefined) byRows.set(rows, (held = rows.flatMap((row) => (row.kind === 'agent_message' ? [{ id: row.id, at: row.at, out: row.flow === 'out', keys: partiesOf(row).flatMap(keysOf) }] : []))));
  return held;
}

/** Whether no later row names one of the parties this one does. */
export function newestNaming(state: TranscriptState, row: MessageRow): boolean {
  const keys = new Set(partiesOf(row).flatMap(keysOf));
  for (let at = state.order.length - 1; at >= 0; at -= 1) {
    const found = namingsOf(state, at).findLast((naming) => naming.id === row.id || naming.keys.some((key) => keys.has(key)));
    if (found !== undefined) return found.id === row.id;
  }
  return true;
}

const LOOK_BACK = 20; // turns: a later answer is a message of its own
/** When the last message before this one went to who sent it; null where none did, or an answer came between. */
export function askedAt(state: TranscriptState, row: MessageRow): string | null {
  if (row.flow !== 'in' || row.turnId === null) return null;
  const keys = new Set(partiesOf(row).flatMap(keysOf));
  const own = state.order.indexOf(row.turnId);
  for (let at = own; at >= 0 && at > own - LOOK_BACK; at -= 1) {
    const namings = namingsOf(state, at);
    const before = at === own ? namings.slice(0, namings.findIndex((naming) => naming.id === row.id)) : namings;
    const found = before.findLast((naming) => naming.keys.some((key) => keys.has(key)));
    if (found !== undefined) return found.out ? found.at : null;
  }
  return null;
}
