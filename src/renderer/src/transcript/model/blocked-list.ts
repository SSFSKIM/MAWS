// Board ticket 703 (the owner's ruling of 2026-11-29: Approve and retry on the side): every blocked call the transcript
// holds, folded or not, read by the one rule of U1c's Design 3 (`blockedStates`), for the transcript's rows and the card
// column's list alike, so the two never disagree. The rule reads the store's rows; a turn its line folded keeps its calls
// out of them, so each folded turn whose line counts a classifier block is drawn expanded in its place first (the
// approval rows the rule also reads stay in view through every fold, so nothing else changes), one turn's derivation
// remembered per turn version. RW10 G13: of a launch that isn't all here, or whose older content isn't, it reads the rows
// as the events tell them (`factRows`), those before the first row drawn too; a call cut there is named by a part of what
// a grant would quote, so its entry says which event to bring whole before anything is offered or said of it (`cut`), and
// one a grant of that whole length and beginning approved is approved. A call with no name (`blockedCallOf`) has no grant to send and is in neither answer.
import { blockedStates, hiddenTurnsOf, isBlockedCell, type BlockedState } from './blocked';
import { isLight } from '@shared/graph/light-event';
import type { EventId } from '@shared/graph/ids';
import { expandedTurnRows, factRows, factsOf } from './derive';
import type { TranscriptState, TurnState } from './reduce';
import type { CellId, Row, TurnId } from './rows';

/** A blocked call the transcript holds, in the rule's reading, with what a list draws of it. */
export interface BlockedEntry extends BlockedState {
  cell: CellId;
  turnId: TurnId | null;
  reason: string | null; // the classifier's own (`classifierReason`), null when it gave none
  cut?: EventId; // its call isn't here whole: `call` is the beginning of it
}
export interface BlockedCalls {
  /** Every named blocked call's state by its cell, the transcript's reading of each of its rows. */
  states: ReadonlyMap<CellId, BlockedState>;
  /** Those no grant approved, newest first. */
  unapproved: readonly BlockedEntry[];
}

const NONE: BlockedCalls = { states: new Map(), unapproved: [] };
const memo = new WeakMap<readonly Row[], { hidden: readonly TurnId[]; calls: BlockedCalls }>();
const inFacts = new WeakMap<TranscriptState, BlockedCalls>();
const [expansions, factExpansions] = [new WeakMap<TurnState, { version: number; rows: Row[] }>(), new WeakMap<TurnState, { version: number; rows: Row[] }>()];

/** The blocked calls of a transcript the store holds (its state and the rows derived from it); the same answer while its rows are the same. */
export function blockedCallsOf(entry: { state: TranscriptState; rows: readonly Row[] } | undefined): BlockedCalls {
  if (entry === undefined) return NONE;
  const isAllHere = entry.state.from === undefined && (entry.state.cut?.unread.size ?? 0) === 0;
  if (isAllHere) return callsOf(entry.state, entry.rows, expansions);
  let calls = inFacts.get(entry.state);
  if (calls === undefined) inFacts.set(entry.state, (calls = callsOf(factsOf(entry.state), factRows(entry.state), factExpansions)));
  return calls;
}

function callsOf(state: TranscriptState, base: readonly Row[], expanded: typeof expansions): BlockedCalls {
  const hidden = hiddenTurnsOf(state);
  const known = memo.get(base);
  if (known !== undefined && known.hidden === hidden) return known.calls;
  const rows = withBlockedTurnsOpen(state, base, expanded);
  const states = blockedStates(rows, hidden);
  const unapproved: BlockedEntry[] = [];
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    if (row.kind !== 'cell' || !isBlockedCell(row)) continue;
    const of = states.get(row.id);
    if (of === undefined || of.grant === 'read') continue;
    const use = expanded === factExpansions && row.turnId !== null ? state.turns.get(row.turnId)?.events.find((event) => event.kind === 'tool.use' && `cell:${event.toolUseId}` === row.id) : undefined;
    const cut = use !== undefined && isLight(use) ? use : null;
    if (cut !== null && approvedAsCut(rows.slice(i + 1), new Set(hidden), of.call, Math.max(...cut.light.map(([, length]) => length)))) continue;
    unapproved.push({ ...of, cell: row.id, turnId: row.turnId, reason: row.classification.denial?.reason ?? null, ...(cut !== null && { cut: cut.id }) });
  }
  const calls = states.size === 0 ? NONE : { states, unapproved };
  memo.set(base, { hidden, calls });
  return calls;
}

// A grant is never cut (light-event.ts): it is the call's where it is as long as the call was, and begins as what is left of it
function approvedAsCut(after: readonly Row[], hidden: ReadonlySet<TurnId>, { kind, subject }: BlockedState['call'], length: number): boolean {
  return after.some((row) => row.kind === 'user' && row.consent !== undefined && !row.dropped && row.started === true && row.pending === undefined && row.unread !== true && (row.turnId === null || !hidden.has(row.turnId))
    && row.consent.kind === kind && row.consent.subject.length === length && row.consent.subject.startsWith(subject));
}

// The store's rows with every folded turn whose line counts a classifier block drawn expanded in its place; the rows
// themselves where there is none. A turn of a hidden branch is left as it is (the rule reads none of its rows). A row the
// store's rows draw outside a folded turn stands where they draw it, and a folded turn's copy of it is left out, so the rule reads
// every drawn row where the transcript draws it (one history can reach the model in two event forms, and the flat
// list's first drawn copy wins: `flatten`).
function withBlockedTurnsOpen(state: TranscriptState, rows: readonly Row[], known: typeof expansions): readonly Row[] {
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
    for (const expanded of expandedOf(state, turn, known)) {
      if (drawn.has(expanded.id)) continue;
      drawn.add(expanded.id);
      out.push(expanded);
    }
  }
  return out;
}

function expandedOf(state: TranscriptState, id: TurnId, expansions: WeakMap<TurnState, { version: number; rows: Row[] }>): readonly Row[] {
  const turn = state.turns.get(id);
  if (turn === undefined) return [];
  const known = expansions.get(turn);
  if (known !== undefined && known.version === turn.version) return known.rows;
  const rows = expandedTurnRows(state, id);
  expansions.set(turn, { version: turn.version, rows });
  return rows;
}
