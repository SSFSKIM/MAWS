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

// The indices of the list's compaction boundaries, in drawn order; read once per list
const compactionsOfList = new WeakMap<readonly Row[], readonly number[]>();
function compactions(rows: readonly Row[]): readonly number[] {
  let at = compactionsOfList.get(rows);
  if (at === undefined) {
    at = rows.flatMap((row, i) => (row.kind === 'boundary' && row.boundaryKind === 'compaction' ? [i] : []));
    compactionsOfList.set(rows, at);
  }
  return at;
}

/**
 * The compaction boundaries a rewind to the drawn row at `index` crosses: every one drawn after it, but the one in its own
 * turn when it is that turn's typed `/compact` bubble (the engine writes the command after the compaction it made, and
 * accepts a rewind to it). UX wave U3b, landing 2 (decision 35, Interfaces §P): asked by `aboveLastCompaction` for Fork,
 * and by Edit's rule, which needs to know which processes made them.
 */
export function compactionsCrossed(rows: readonly Row[], index: number): RowId[] {
  const row = rows[index]!;
  const ownCompact = row.kind === 'user' && row.turnId !== null && commandLineOf(row.text)?.command === 'compact';
  return compactions(rows).flatMap((at) => (at > index && !(ownCompact && rows[at]!.turnId === row.turnId) ? [rows[at]!.id] : []));
}

/**
 * Whether the drawn row at `index` lies above a compaction boundary that a rewind to it would cross, where a new process's
 * rewind no longer reaches (Engine facts, 20 and 23: it refuses any message from before a compaction). Asked by
 * `answerActionsOf` for Fork; one reading with `compactionsCrossed`, which Edit's rule asks.
 */
export function aboveLastCompaction(rows: readonly Row[], index: number): boolean {
  return compactionsCrossed(rows, index).length > 0;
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
  if (compactions(rows).length === 0) return out;
  rows.forEach((row, i) => {
    if (row.kind !== 'user') return;
    const crossed = compactionsCrossed(rows, i);
    if (crossed.length > 0) out.set(row.id, crossed.map(launchOfBoundary));
  });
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
