// UX wave U3b (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 12 to 14, Interfaces §C;
// ruled R17 and the pre-flight's point (a)): which drawn answer carries Copy, "Fork from here" and its time, the message
// its Fork passes, and what its Copy takes. Placement reads the drawn list, once per change of it; Copy reads the store's
// whole turn at the press, never what is drawn, folded or mounted (ruled, F4).
import { liveEventIdOf } from '@shared/graph/event-id'; // UX wave U3b, landing 2 (decision 35)
import type { MessageUuid } from '@shared/graph/ids';
import { expandedTurnRows } from './derive';
import { rowId } from './keys';
import type { TranscriptState } from './reduce';
import type { Row, RowId, TurnId } from './rows';
import { serializeRows } from './serialize';
import { commandLineOf } from './user-text';

/** One answer's action row: its turn (what Copy reads), the message its Fork rewinds to, and whether it offers Fork. */
export interface AnswerAction {
  turnId: TurnId;
  rewindTo: MessageUuid | null;
  fork: boolean;
}

type UserRow = Extract<Row, { kind: 'user' }>;

/**
 * A turn-opening prompt of the owner's: a bubble that opened its turn (a typed command's included) or the consent line;
 * not a steer, a message still waiting or unread, or one the engine dropped, and never a row drawn beside its message
 * (U1c's approval row, which carries `beside`). A command's output is a row of its own kind, so it is never one, wherever
 * it is drawn.
 */
function opensOwnersTurn(row: Row): row is UserRow {
  return row.kind === 'user' && !row.steer && row.pending === undefined && row.unread !== true && !row.dropped && (row as { beside?: unknown }).beside === undefined;
}

const isAnswer = (row: Row): row is Extract<Row, { kind: 'assistant_text' }> & { turnId: TurnId } =>
  row.kind === 'assistant_text' && row.phase === 'answer' && !row.live && row.cut !== true && row.turnId !== null;

// A closed stretch's head text in U2b's to-human view (the mirror's `reportOnly`), of a turn with an answer block among
// the rows before the view's fold: the turn's answer may be folded under it whole (statement 13)
const isAnswersHead = (row: Row, answered: ReadonlySet<TurnId>): row is Extract<Row, { kind: 'assistant_text' }> & { turnId: TurnId } =>
  row.kind === 'assistant_text' && row.reportOnly === true && !row.live && row.cut !== true && row.turnId !== null && answered.has(row.turnId);

// A list's compaction boundaries, read once per list (the landing 2 panel, scalpel-4#8: Edit's rule asks for every
// prompt, Fork's for every placed answer): in drawn order, their indices, row ids, turns and the launches that made them,
// the last of each turn, and the last whose turn is not the last boundary's (Fork's constant-time check).
interface Compactions {
  at: readonly number[];
  ids: readonly RowId[];
  turns: readonly (TurnId | null)[];
  launches: readonly (string | null)[];
  lastOfTurn: ReadonlyMap<TurnId | null, number>;
  lastOther: number; // -1: every boundary is of the last one's turn
  suffixes: (readonly (string | null)[] | undefined)[]; // launches from the nth on, made when first asked
}
const compactionsOfList = new WeakMap<readonly Row[], Compactions>();
function compactions(rows: readonly Row[]): Compactions {
  let list = compactionsOfList.get(rows);
  if (list === undefined) {
    const at: number[] = [];
    const ids: RowId[] = [];
    const turns: (TurnId | null)[] = [];
    const lastOfTurn = new Map<TurnId | null, number>();
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i]!;
      if (row.kind !== 'boundary' || row.boundaryKind !== 'compaction') continue;
      lastOfTurn.set(row.turnId, at.length);
      at.push(i);
      ids.push(row.id);
      turns.push(row.turnId);
    }
    const lastTurn = turns.at(-1);
    list = { at, ids, turns, launches: ids.map(launchOfBoundary), lastOfTurn, lastOther: turns.findLastIndex((turn) => turn !== lastTurn), suffixes: [] };
    compactionsOfList.set(rows, list);
  }
  return list;
}

// A typed `/compact` bubble's turn: a rewind to it does not cross the boundary its own turn drew (the engine writes the
// command after the compaction it made); null for any other row
const compactTurnOf = (row: Row): TurnId | null => (row.kind === 'user' && row.turnId !== null && commandLineOf(row.text)?.command === 'compact' ? row.turnId : null);

/**
 * The boundaries (by their place in `list`) a rewind to `row` crosses, `from` the first drawn after it: every one from a
 * start on, as that start; or, for a `/compact` bubble whose own turn has a boundary after one of another turn (no route
 * draws that today), those listed.
 */
function crossedFrom(list: Compactions, row: Row, from: number): number | readonly number[] {
  const own = compactTurnOf(row);
  if (own === null) return from;
  let start = from;
  while (start < list.at.length && list.turns[start] === own) start++;
  if ((list.lastOfTurn.get(own) ?? -1) < start) return start;
  return list.turns.flatMap((turn, nth) => (nth >= start && turn !== own ? [nth] : []));
}

// The place in `list` of the first boundary drawn after `index`
function firstAfter(list: Compactions, index: number): number {
  let [low, high] = [0, list.at.length];
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list.at[mid]! > index) high = mid;
    else low = mid + 1;
  }
  return low;
}

/**
 * The compaction boundaries a rewind to the drawn row at `index` crosses: every one drawn after it, but the one in its own
 * turn when it is that turn's typed `/compact` bubble (the engine writes the command after the compaction it made, and
 * accepts a rewind to it). UX wave U3b, landing 2 (decision 35, Interfaces §P): the one reading of `aboveLastCompaction`,
 * Fork's, and of `compactionLaunchesOf`, Edit's, which needs to know which processes made them.
 */
export function compactionsCrossed(rows: readonly Row[], index: number): RowId[] {
  const list = compactions(rows);
  const crossed = crossedFrom(list, rows[index]!, firstAfter(list, index));
  return typeof crossed === 'number' ? list.ids.slice(crossed) : crossed.map((nth) => list.ids[nth]!);
}

/**
 * Whether the drawn row at `index` lies above a compaction boundary that a rewind to it would cross, where a new process's
 * rewind no longer reaches (Engine facts, 20 and 23: it refuses any message from before a compaction). Asked by
 * `answerActionsOf` for Fork: `compactionsCrossed` is not empty, read in constant time once the list's boundaries are.
 */
export function aboveLastCompaction(rows: readonly Row[], index: number): boolean {
  const list = compactions(rows);
  const last = list.at.length - 1;
  if (last < 0 || list.at[last]! <= index) return false;
  const own = compactTurnOf(rows[index]!);
  // a /compact bubble of the last boundary's turn crosses one only where a boundary of another turn is drawn after it
  return own === null || own !== list.turns[last] || (list.lastOther >= 0 && list.at[list.lastOther]! > index);
}

/**
 * What a rewound (discarded) branch draws, while its rewind is revealed: its turns' rows, and the boundaries that landed
 * between its turns, which the store keeps as loose events placed after one of those turns and the view draws with no
 * turn of their own. The placement and Edit's rule read both as if they were not in the list (the branch panel's finding
 * 1; M7a's review, finding 1), so revealing an old branch never moves an action row or an Edit on the live one.
 */
export interface DiscardedBranch {
  turns: readonly TurnId[];
  boundaries: ReadonlySet<RowId>;
}
const NO_BOUNDARIES: ReadonlySet<RowId> = new Set();
const NO_BRANCH: DiscardedBranch = { turns: [], boundaries: NO_BOUNDARIES };

/** The store's rewound branches as the placement reads them: their turns, and the boundary rows placed after one of them. */
export function discardedBranchOf(state: Pick<TranscriptState, 'hidden' | 'loose' | 'placement'> | undefined): DiscardedBranch {
  const turns = state?.hidden?.turns ?? [];
  if (state === undefined || turns.length === 0) return NO_BRANCH;
  const gone = new Set(turns);
  const boundaries = new Set<RowId>();
  for (const event of state.loose) {
    if (!event.kind.startsWith('boundary.')) continue;
    const after = state.placement.get(event.id);
    if (after !== undefined && after !== null && gone.has(after)) boundaries.add(rowId.boundary(event.id));
  }
  return { turns, boundaries };
}

// The rows of the live branch: those of a discarded branch (a rewound branch, drawn muted while its rewind is revealed)
// are read as if they were not in the list. A bare list of turns is a branch with no boundaries between them.
function liveBranch(rows: readonly Row[], discarded: readonly TurnId[] | DiscardedBranch): readonly Row[] {
  const { turns, boundaries } = 'turns' in discarded ? discarded : { turns: discarded, boundaries: NO_BOUNDARIES };
  if (turns.length === 0 && boundaries.size === 0) return rows;
  const gone = new Set(turns);
  return rows.filter((row) => (row.turnId === null ? !boundaries.has(row.id) : !gone.has(row.turnId)));
}

const BOUNDARY = 'boundary:';
// The launch that made a compaction boundary, from its row id (`boundary:<event id>`) in the engine host's form of a live
// event's id; null where the window cannot tell: a boundary read from the transcript file, whose ids are of another form
const launchOfBoundary = (id: RowId): string | null => liveEventIdOf(id.slice(BOUNDARY.length))?.launchId ?? null;

/**
 * UX wave U3b, landing 2 (decision 35, Interfaces §P; ticket 698): for each owner's message a rewind to which crosses a
 * compaction boundary, the launch that made each boundary it crosses (null for one the window cannot place). A message
 * below every compaction has no entry. Read over the rows before the view's own fold, so a closed stretch of the to-human
 * view never hides a boundary, and on the live branch only, as `answerActionsOf` reads it.
 */
export function compactionLaunchesOf(allRows: readonly Row[], discarded: readonly TurnId[] | DiscardedBranch = NO_BRANCH): Map<RowId, readonly (string | null)[]> {
  const rows = liveBranch(allRows, discarded);
  const out = new Map<RowId, readonly (string | null)[]>();
  const list = compactions(rows);
  // one pass: `next` follows the first boundary after the row, and the messages between two boundaries share one list
  let next = 0;
  for (let i = 0; i < rows.length && next < list.at.length; i++) {
    if (list.at[next] === i) next++;
    const row = rows[i]!;
    if (row.kind !== 'user') continue;
    const crossed = crossedFrom(list, row, next);
    const launches = typeof crossed === 'number' ? (list.suffixes[crossed] ??= list.launches.slice(crossed)) : crossed.map((nth) => list.launches[nth]!);
    if (launches.length > 0) out.set(row.id, launches);
  }
  return out;
}

/**
 * Whether Edit may be drawn on a message whose rewind crosses boundaries made by `launches`: only while the session's
 * engine process is running (`running`, its launch) and made every one of them. In that process the engine restores the
 * conversation from before the boundaries; any later process refuses the rewind (Engine facts, 22 and 23).
 */
export function editCrossing(launches: readonly (string | null)[], running: string | null): boolean {
  return running !== null && launches.every((launch) => launch === running);
}

/**
 * Placement only: for each drawn answer row that gets the action row, its turn and the message to fork from (the id of
 * the owner's next turn-opening prompt, or null under the list's last answer). Rows not in the map get none.
 *
 * For each turn-opening prompt, and for the list's end, the last answer drawn before it and after the prompt before,
 * unless a running turn (its turn line working, or a row of it live) has a row from that answer on. Fork is off where the
 * next prompt has no message id, and where it lies above the list's last compaction boundary: so the answer directly above
 * that boundary keeps Fork only against a typed `/compact` bubble (`aboveLastCompaction`'s one exception); the prompt that
 * set off an automatic compaction is written before it, and the answer before that prompt draws none (ruled, M3-4).
 *
 * The branch panel's finding 1: the rows of a `discarded` branch (a rewound branch, drawn muted while its rewind is
 * revealed: its turns, and the boundaries between them) are read as if they were not in the list: they get no action
 * row, are never a target, and a boundary of theirs takes no Fork from a live answer.
 *
 * Statement 13: in U2b's to-human view a turn's answer blocks can be folded under a closed stretch whose head text is
 * drawn; given the rows before the view's fold (`unfolded`), a closed head text of a turn that has an answer block there
 * is placed as an answer block is. Without them no head text is.
 */
export function answerActionsOf(allRows: readonly Row[], discarded: readonly TurnId[] | DiscardedBranch = NO_BRANCH, unfolded?: readonly Row[]): Map<RowId, AnswerAction> {
  const rows = liveBranch(allRows, discarded);
  const answered = new Set<TurnId>();
  for (const row of unfolded ?? []) if (isAnswer(row)) answered.add(row.turnId);
  const running = new Set<TurnId>();
  // a turn runs while its turn line says working or a row of it is live: on every projection, an answer of a turn not
  // ended gets none (the branch panel's finding 5). U2b's to-human view always draws the running turn's line, beside the
  // record line that covers its place, and each record line (`record_fold`) carries a turn of what it folds, so a record
  // line of a running turn holds an answer back as the turn's other rows do.
  for (const row of rows) {
    if (row.turnId !== null && ((row.kind === 'divider' && row.state === 'working') || ('live' in row && row.live))) running.add(row.turnId);
  }
  const runsFrom = (from: number, to: number) => rows.slice(from, to).some((row) => row.turnId !== null && running.has(row.turnId));
  const placed: { at: number; next: number }[] = []; // the answer's index, its next prompt's (rows.length: the list's end)
  let answer = -1;
  rows.forEach((row, i) => {
    if (opensOwnersTurn(row)) {
      if (answer >= 0) placed.push({ at: answer, next: i });
      answer = -1;
    } else if (isAnswer(row) || isAnswersHead(row, answered)) answer = i;
  });
  if (answer >= 0) placed.push({ at: answer, next: rows.length });

  const out = new Map<RowId, AnswerAction>();
  for (const { at, next } of placed) {
    if (runsFrom(at, next)) continue;
    const answerRow = rows[at] as Extract<Row, { kind: 'assistant_text' }> & { turnId: TurnId };
    const prompt = next < rows.length ? (rows[next] as UserRow) : null;
    out.set(answerRow.id, { turnId: answerRow.turnId, rewindTo: prompt?.messageUuid ?? null, fork: prompt === null || (prompt.messageUuid !== null && !aboveLastCompaction(rows, next)) });
  }
  return out;
}

/**
 * What Copy takes: the markdown of every answer block of the turn, from the turn's complete projection, joined as a copy
 * joins rows. Never reads what is drawn, folded or mounted. '' when the store holds no such turn.
 */
export function answerMarkdownOf(state: TranscriptState, turnId: TurnId): string {
  return serializeRows(expandedTurnRows(state, turnId).filter((row) => row.kind === 'assistant_text' && row.phase === 'answer' && row.cut !== true));
}
