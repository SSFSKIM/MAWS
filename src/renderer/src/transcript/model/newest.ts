// Which of a transcript's message rows is the newest to name a session or an agent, and how long after a message to it
// an answer came (spec 2026-12-23, bindings 4 and 5). A turn's rows are read once for each time they change, so a row
// asks this of every change of the store. The newest is among the rows drawn, since one a fold hides says nothing; an
// answer's question is looked for among them all.
import { keysOf, partiesOf } from './message';
import type { TranscriptState } from './reduce';
import type { Landed } from './outcome';
import type { Row } from './rows';

type MessageRow = Extract<Row, { kind: 'agent_message' }>;
interface Naming { id: string; at: string; out: boolean; keys: string[] }

const byRows = new WeakMap<readonly Row[], readonly Naming[]>();
const NONE: readonly Naming[] = [];
function namingsOf(state: TranscriptState, at: number, of: 'rows' | 'messages' = 'rows'): readonly Naming[] {
  const rows = state.memo.get(state.order[at]!)?.[of];
  if (rows === undefined) return NONE;
  let held = byRows.get(rows);
  if (held === undefined) byRows.set(rows, (held = rows.flatMap((row): Naming[] => {
    if (row.kind === 'agent_message') return [{ id: row.id, at: row.at, out: row.flow === 'out', keys: partiesOf(row).flatMap(keysOf) }];
    const landed = row.kind === 'cell' && row.outcome?.landed !== undefined ? landedKeyOf(row.outcome.landed) : null;
    return landed === null ? [] : [{ id: row.id, at: row.at, out: false, keys: [landed] }];
  })));
  return held;
}

/** What a pull request or a task a row's call left is known by, apart from every session's name; null for what has no state. */
export const landedKeyOf = ({ url, task }: Landed): string | null => (url !== undefined ? `pull ${url.toLowerCase()}` : task !== undefined ? `task ${task}` : null);

/** Whether no later row names one of the parties this one does. */
export const newestNaming = (state: TranscriptState, row: MessageRow): boolean => newestNamingOf(state, row.id, partiesOf(row).flatMap(keysOf));
export function newestNamingOf(state: TranscriptState, id: string, named: readonly string[]): boolean {
  const keys = new Set(named);
  for (let at = state.order.length - 1; at >= 0; at -= 1) {
    const found = namingsOf(state, at).findLast((naming) => naming.id === id || naming.keys.some((key) => keys.has(key)));
    if (found !== undefined) return found.id === id;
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
    const namings = namingsOf(state, at, 'messages');
    const before = at === own ? namings.slice(0, namings.findIndex((naming) => naming.id === row.id)) : namings;
    const found = before.findLast((naming) => naming.keys.some((key) => keys.has(key)));
    if (found !== undefined) return found.out ? found.at : null;
  }
  return null;
}
