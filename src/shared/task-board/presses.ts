// The board's rules for a press and a copy (the hosted store's H7, Z7, S3, S6; docs/doperpowers/plans/2026-12-06-hosted-
// store-h7-components.md, "The board's rules for a press and a copy"), kept here so that no host holds one. The
// components run this module, and it is bundled into the local page and the hosted page, so it imports the protocol
// package as types alone (test/support/protocol-guard.test.ts), and not `@shared/machine/address`, whose imports are the
// wire's schemas: `taskKey` spells a key as `addressOf` does, which presses.test.ts holds.
import type { PressFate } from 'org-protocol';
import type { StorePress } from '@shared/store-host/host';
import {
  BoardDeferVerdictSchema,
  BoardDismissVerdictSchema,
  BoardFileMissingSchema,
  BoardReopenVerdictSchema,
  BoardUndeferStaleSchema,
  BoardVerdictSchema,
  type BoardActLine,
  type BoardActResult,
  type BoardDeferVerdict,
  type BoardDismissVerdict,
  type BoardFileMissing,
  type BoardReopenVerdict,
  type BoardTask,
  type BoardUndeferStale,
  type BoardVerdict,
} from './model';

/** S3: a task's key among several machines', `<ref>/<id>`, as an address is spelled; a task of one board with no machine
 *  by its id alone, so what a surface of one board keeps reads as it did. A ref holds no `/`, so the split is exact. */
export const taskKey = (machine: string | null, task: string): string => (machine === null ? task : `${machine}/${task}`);

/** S3: a key's machine (null for a board with no machine) and the task's own id, which every line names. */
export const refOfKey = (key: string): { machine: string | null; task: string } => {
  const at = key.indexOf('/');
  return at < 0 ? { machine: null, task: key } : { machine: key.slice(0, at), task: key.slice(at + 1) };
};

/** A record too large to send (the composite's section 3; `StoreStub`). `blocking`: its envelope carries a notice (S13).
 *  Declared here, beside the rules, so that a host's reading of a copy (./copied.ts) and the components name one type. */
export type BoardStub = { id: string; title: string; state: string; blocking: boolean };

/** One verdict the board's door prints, of any act, as a receipt carries it. */
export type ReceiptVerdict = BoardVerdict | BoardReopenVerdict | BoardDeferVerdict | BoardUndeferStale | BoardDismissVerdict | BoardFileMissing;

/** A press's receipt read as the door's verdict (the composite's section 4: for a task, the object the door printed), by
 *  the model's own schema for each act; null where it is no verdict this build reads. */
export function verdictOfReceipt(receipt: Record<string, unknown>): ReceiptVerdict | null {
  for (const schema of [BoardVerdictSchema, BoardReopenVerdictSchema, BoardDeferVerdictSchema, BoardUndeferStaleSchema, BoardDismissVerdictSchema, BoardFileMissingSchema]) {
    const read = schema.safeParse(receipt);
    if (read.success) return read.data;
  }
  return null;
}

const closes = (act: string): boolean => act === 'done' || act === 'decline';

type Answered = Extract<PressFate, { state: 'answered' }>;

// A receipt's verdict held to what it answers: the line's key and act where the line is held, and the task the press
// names where the verdict names one; null where the fate is no receipt, or no verdict this build reads for it
function heldVerdict(line: BoardActLine | null, fate: Answered, record: string | null): ReceiptVerdict | null {
  if (!('receipt' in fate)) return null;
  const verdict = verdictOfReceipt(fate.receipt);
  if (verdict === null || (line !== null && (verdict.key !== line.key || verdict.act !== line.act))) return null;
  return record !== null && 'task' in verdict && verdict.task !== record ? null : verdict;
}

/**
 * M3: the verdict an answered press's receipt reads as, the one reading that folding, drawing and counting share: by the
 * model's own schemas, held to the press's line where the host holds it (its key and act) and to the task the press
 * names. Null where the press is not answered by a receipt, or the receipt reads as no verdict for this press: such a
 * receipt is one this build cannot read, which may have applied it, and is drawn so.
 */
export function receiptOf(press: StorePress<BoardActLine>): ReceiptVerdict | null {
  return press.standing.state === 'answered' ? heldVerdict(press.lines?.[0] ?? null, press.standing, press.record) : null;
}

/**
 * S6, as a row draws it: each task of `open` the owner's `done` or `decline` keeps out of the counts, `waiting` or
 * `handed` where its press is open so and its line is held, `applied` where its press was answered by a receipt that reads
 * `applied` for one while the task stands open without the outcome that receipt names. A press of unknown arrival, an
 * open press whose lines the host does not hold, and every other answer keep nothing out.
 */
export function awaiting(presses: readonly StorePress<BoardActLine>[], open: readonly Pick<BoardTask, 'id' | 'state' | 'outcomes'>[]): ReadonlyMap<string, 'waiting' | 'handed' | 'applied'> {
  const found = new Map<string, 'waiting' | 'handed' | 'applied'>();
  const openOf = (id: string) => open.find((task) => task.id === id && task.state === 'open');
  for (const press of presses) {
    const { standing } = press;
    if (standing.state === 'waiting' || standing.state === 'handed') {
      for (const line of press.lines ?? []) if (closes(line.act) && openOf(line.task) !== undefined) found.set(line.task, standing.state);
    } else {
      const verdict = receiptOf(press);
      if (verdict === null || verdict.verdict !== 'applied' || !closes(verdict.act) || !('outcome' in verdict)) continue;
      const task = openOf(verdict.task);
      if (task !== undefined && !task.outcomes.some((outcome) => outcome.key === verdict.outcome) && !found.has(task.id)) found.set(task.id, 'applied');
    }
  }
  return found;
}

/** Z7's M2, S6: the tasks of a part the owner's `done` or `decline` keeps out of the counts (`awaiting`'s), which
 *  `boardCounts` takes as its second argument. */
export function awaited(presses: readonly StorePress<BoardActLine>[], open: readonly Pick<BoardTask, 'id' | 'state' | 'outcomes'>[]): ReadonlySet<string> {
  return new Set(awaiting(presses, open).keys());
}

/**
 * M3, S5: a door's receipt as a `BoardActResult`, its one verdict in the list its act rides (`verdicts`, `reopened`,
 * `deferred`, `undeferStale`, `dismissed`, or its key in `fileMissing`), so that it is read as a door's answer is; null where the fate is
 * no receipt, or the receipt is no verdict this build reads. `line`: the line it was pressed with, to which the receipt's
 * key and act are held (a verdict for another line answers nothing of this one); or null where the host holds none, when
 * the receipt's own are read.
 */
export function resultOfFate(line: BoardActLine | null, fate: Answered): BoardActResult | null {
  const verdict = heldVerdict(line, fate, line?.task ?? null);
  if (verdict === null) return null;
  if (verdict.verdict === 'refused' && verdict.reason === 'file-missing') return { ok: true, verdicts: [], fileMissing: [verdict.key] };
  switch (verdict.act) {
    case 'reopen':
      return { ok: true, verdicts: [], reopened: [verdict as BoardReopenVerdict] };
    case 'undefer':
      if (verdict.verdict === 'stale') return { ok: true, verdicts: [], undeferStale: [verdict as BoardUndeferStale] };
      return { ok: true, verdicts: [], deferred: [verdict as BoardDeferVerdict] };
    case 'defer':
      return { ok: true, verdicts: [], deferred: [verdict as BoardDeferVerdict] };
    case 'dismiss':
      return { ok: true, verdicts: [], dismissed: [verdict as BoardDismissVerdict] };
    default:
      return { ok: true, verdicts: [verdict as BoardVerdict] };
  }
}
