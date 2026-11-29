// Board ticket 703 (the owner's ruling of 2026-11-29: Approve and retry on the side): every blocked call the transcript
// holds, folded or not, read by the one rule of U1c's Design 3 (`blockedStates`), for the transcript's rows and the card
// column's list alike, so the two never disagree. The rule reads the store's rows; a turn its line folded keeps its calls
// out of them, so each folded turn whose line counts a classifier block is drawn expanded in its place first (the
// approval rows the rule also reads stay in view through every fold, so nothing else changes), one turn's derivation
// remembered per turn version. A call with no name (`blockedCallOf`) has no grant to send and is in neither answer.
import { blockedStates, hiddenTurnsOf, isBlockedCell, type BlockedState } from './blocked';
import { expandedTurnRows } from './derive';
import type { TranscriptState, TurnState } from './reduce';
import type { CellId, Row, TurnId } from './rows';

/** A blocked call the transcript holds, in the rule's reading, with what a list draws of it. */
export interface BlockedEntry extends BlockedState {
  cell: CellId;
  turnId: TurnId | null;
  reason: string | null; // the classifier's own (`classifierReason`), null when it gave none
}
export interface BlockedCalls {
  /** Every named blocked call's state by its cell, the transcript's reading of each of its rows. */
  states: ReadonlyMap<CellId, BlockedState>;
  /** Those no grant approved, newest first. */
  unapproved: readonly BlockedEntry[];
}

const NONE: BlockedCalls = { states: new Map(), unapproved: [] };
const memo = new WeakMap<readonly Row[], { hidden: readonly TurnId[]; calls: BlockedCalls }>();
const expansions = new WeakMap<TurnState, { version: number; rows: Row[] }>();

/** The blocked calls of a transcript the store holds (its state and the rows derived from it); the same answer while its rows are the same. */
export function blockedCallsOf(entry: { state: TranscriptState; rows: readonly Row[] } | undefined): BlockedCalls {
  if (entry === undefined) return NONE;
  const hidden = hiddenTurnsOf(entry.state);
  const known = memo.get(entry.rows);
  if (known !== undefined && known.hidden === hidden) return known.calls;
  const rows = withBlockedTurnsOpen(entry.state, entry.rows);
  const states = blockedStates(rows, hidden);
  const unapproved: BlockedEntry[] = [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    if (row.kind !== 'cell' || !isBlockedCell(row)) continue;
    const state = states.get(row.id);
    if (state === undefined || state.grant === 'read') continue;
    unapproved.push({ ...state, cell: row.id, turnId: row.turnId, reason: row.classification.denial?.reason ?? null });
  }
  const calls = states.size === 0 ? NONE : { states, unapproved };
  memo.set(entry.rows, { hidden, calls });
  return calls;
}

// The store's rows with every folded turn whose line counts a classifier block drawn expanded in its place; the rows
// themselves where there is none. A turn of a hidden branch is left as it is (the rule reads none of its rows). A row the
// store's rows draw outside a folded turn stands where they draw it, and a folded turn's copy of it is left out, so the rule reads
// every drawn row where the transcript draws it (one history can reach the model in two event forms, and the flat
// list's first drawn copy wins: `flatten`).
function withBlockedTurnsOpen(state: TranscriptState, rows: readonly Row[]): readonly Row[] {
  const hidden = new Set(hiddenTurnsOf(state));
  const folded = new Set<TurnId>();
  for (const row of rows) {
    if (row.kind === 'divider' && !row.expanded && row.turnId !== null && !hidden.has(row.turnId) && row.summary.denials.some((denial) => denial.kind === 'automode-blocked')) folded.add(row.turnId);
  }
  if (folded.size === 0) return rows;
  const drawn = new Set<string>(); // what the store's rows draw outside the folded turns, which are drawn anew below
  for (const row of rows) {
    if (row.turnId !== null && folded.has(row.turnId)) continue;
    drawn.add(row.id);
    if (row.kind === 'group') for (const cell of row.cells) drawn.add(cell.id);
  }
  const out: Row[] = [];
  const done = new Set<TurnId>();
  for (const row of rows) {
    const turn = row.turnId;
    if (turn === null || !folded.has(turn)) {
      out.push(row);
      continue;
    }
    if (done.has(turn)) continue;
    done.add(turn);
    for (const expanded of expandedOf(state, turn)) {
      if (drawn.has(expanded.id)) continue;
      drawn.add(expanded.id);
      out.push(expanded);
    }
  }
  return out;
}

function expandedOf(state: TranscriptState, id: TurnId): readonly Row[] {
  const turn = state.turns.get(id);
  if (turn === undefined) return [];
  const known = expansions.get(turn);
  if (known !== undefined && known.version === turn.version) return known.rows;
  const rows = expandedTurnRows(state, id);
  expansions.set(turn, { version: turn.version, rows });
  return rows;
}
