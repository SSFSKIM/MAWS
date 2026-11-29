// The work area's fold as motion (W8, T3). The divider's disclosure is no one element: the work area's rows are rows of
// the virtual list. So each mounted work-area row runs the shared disclosure motion on its own outer element (Row.tsx).
// A divider that opens marks its turn opening for one open motion, and the rows that mount in that window grow from
// nothing; one that closes marks its turn folding, its rows close to nothing, and the store folds the turn once the
// close has run, so no row leaves the list at a height it still had. A second click while a fold runs takes it back,
// and so does a jump into the turn (Transcript.tsx), which must find its target still in the list.
// Only the reader's own clicks move: a turn that folds by itself (it finished while followed) or opens for a jump
// changes at once, as Codex's does (its duration is 0 unless the reader toggled).
import { CLOSE_MOTION, OPEN_MOTION, prefersReducedMotion } from '../../ui/disclosure';
import { staysInView } from '../model/derive';
import type { Row, TurnId } from '../model/rows';

// A row the divider folds away: its turn's rows but the divider, the receipt, time separators and the rows that stay in
// view when the turn folds (the divider's own aria-controls reads the same set off the list), an `Agent` call's while its
// agents work among them. Board ticket 703: a blocked call standing out of the fold (derive.ts `standingOut`) is in
// sight in both states, so it is no row the fold moves.
export const inWorkArea = (row: Row) => row.turnId !== null && row.kind !== 'divider' && row.kind !== 'receipt' && row.kind !== 'time' && !staysInView(row) && !(row.kind === 'cell' && row.outOfFold !== undefined);

// Board ticket 850: the other folds whose body is rows of the list, not one element: a stretch of the to-human view
// (`owner/view/RecordFold.tsx`) and the branch a rewind's boundary hides (`rows/Boundary.tsx`). Each is a set of rows
// the list adds or takes away together, named by a key and told by a test on a row, and moves as a turn's work area does.
type Member = (row: Row) => boolean;

export class WorkMotion {
  private folding = new Map<TurnId, { timer: ReturnType<typeof setTimeout>; settle: () => void }>();
  private opening = new Map<TurnId, number>(); // until, on performance.now()
  private foldingRows = new Map<string, { member: Member; timer: ReturnType<typeof setTimeout>; settle: () => void }>();
  private openingRows = new Map<string, { member: Member; until: number }>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  isFolding = (turn: TurnId) => this.folding.has(turn);
  isOpening = (turn: TurnId) => (this.opening.get(turn) ?? -Infinity) > performance.now();

  // The divider's click. `settle` puts the store's turn in the state the click asked for (open when `expanded` was
  // false, folded when it was true) and leaves it alone if it is there already (a turn that folded by itself while
  // its fold ran).
  toggle(turn: TurnId, expanded: boolean, settle: () => void): void {
    if (this.unfold(turn)) return;
    if (prefersReducedMotion()) return settle();
    if (expanded) {
      const timer = setTimeout(() => {
        this.folding.delete(turn);
        settle();
        this.emit();
      }, CLOSE_MOTION.ms);
      this.folding.set(turn, { timer, settle });
      this.emit();
      return;
    }
    this.opening.set(turn, performance.now() + OPEN_MOTION.ms);
    settle();
  }

  // Board ticket 850: whether the set `key` is folding; a row of a set that is folding, or one that mounts while its
  // set opens.
  isFoldingRows = (key: string) => this.foldingRows.has(key);
  isFoldingRow = (row: Row) => {
    for (const { member } of this.foldingRows.values()) if (member(row)) return true;
    return false;
  };
  isOpeningRow = (row: Row) => {
    const now = performance.now();
    for (const [key, { member, until }] of this.openingRows) {
      if (until <= now) this.openingRows.delete(key);
      else if (member(row)) return true;
    }
    return false;
  };

  // A set's control, as `toggle` is a divider's: `expanded` whether the set's rows are in the list now, `member` which
  // rows they are, `settle` the store's change. A second press while the set folds calls the fold off.
  toggleRows(key: string, member: Member, expanded: boolean, settle: () => void): void {
    if (this.unfoldRows(key)) return;
    if (prefersReducedMotion()) return settle();
    if (expanded) {
      const timer = setTimeout(() => {
        this.foldingRows.delete(key);
        settle();
        this.emit();
      }, CLOSE_MOTION.ms);
      this.foldingRows.set(key, { member, timer, settle });
      this.emit();
      return;
    }
    this.openingRows.set(key, { member, until: performance.now() + OPEN_MOTION.ms });
    settle();
  }

  // Calls off the fold of a set still running; whether there was one.
  unfoldRows(key: string): boolean {
    const running = this.foldingRows.get(key);
    if (running === undefined) return false;
    clearTimeout(running.timer);
    this.foldingRows.delete(key);
    this.emit();
    return true;
  }

  // A jump to `row`: every fold of a set that holds it is called off, or it would take the row away.
  unfoldRowsHolding(row: Row): void {
    for (const [key, { member }] of this.foldingRows) if (member(row)) this.unfoldRows(key);
  }

  // Calls off a fold still running, so the turn's rows open again; whether there was one.
  unfold(turn: TurnId): boolean {
    const running = this.folding.get(turn);
    if (running === undefined) return false;
    clearTimeout(running.timer);
    this.folding.delete(turn);
    this.emit();
    return true;
  }

  // UX wave U2b: every fold still running ends now, where it was going (the store folds its turn), its motion skipped:
  // the to-human view came into force, where no turn folds and nothing may wait on a close.
  settleFolds(): void {
    if (this.folding.size === 0) return;
    const running = [...this.folding.values()];
    this.folding.clear();
    for (const { timer, settle } of running) {
      clearTimeout(timer);
      settle();
    }
    this.emit();
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }
}
