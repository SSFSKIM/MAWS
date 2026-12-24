// What a hub's copy of another Mac says waits there (docs/doperpowers/plans/2026-12-22-hosted-store-h8-app.md, section 6):
// a question record's word, and the board items of the task records, each made by the functions the Mac's own spine makes
// its items with, so an item has one id and one time by either road. Pure.
import { STORE_KINDS, type PressLine, type StoreRead } from 'org-protocol';
import type { AttentionItem } from '../graph/attention';
import type { AppSessionId } from '../graph/ids';
import { waitingQuestions, type SheetModel } from '../sheet/model';
import { newestQuestion, questionLine, QuestionBodySchema, sheetOfRecord } from '../sheet/store';
import type { CopiedBoard } from '../task-board/copied';
import { awaited } from '../task-board/presses';
import type { BoardActLine } from '../task-board/model';
import type { StorePress } from '../store-host/host';
import { boardItemsOf, taskOfItem } from './board-item';
import type { CopyWord } from './offline';
import { sheetItemsOf } from './sheet-item';

export const QUESTION = STORE_KINDS.question;
export const TASK = STORE_KINDS.task;

/** A question record read for its word: whose row it stands on, and its model as the body gives it, no press folded in. */
export type CopiedQuestions = { word: CopyWord; keeper: string; row: string; ownRow: boolean; model: SheetModel; line: string | null };

const readings = new WeakMap<StoreRead, { is: CopiedQuestions | null }>();

/**
 * A question record's word, from its raw body: what is open there is `waitingQuestions`'s alone, never judged by the
 * presses. Null for no word: a stub, a body that does not read, a record the Mac could not read, or one that fell back,
 * which takes no more answers. `row`: the MAWS session its keeper runs as (`ownRow`), else the keeper.
 */
export function copiedQuestions(read: StoreRead): CopiedQuestions | null {
  const before = readings.get(read);
  if (before !== undefined) return before.is;
  const is = questionsOf(read);
  readings.set(read, { is });
  return is;
}

function questionsOf(read: StoreRead): CopiedQuestions | null {
  const sheet = sheetOfRecord(read, []);
  const body = QuestionBodySchema.safeParse(read.body);
  if (sheet === null || sheet.is !== 'sheet' || sheet.fellBack || !body.success || !('items' in body.data)) return null;
  const { mark, appSessionId, archived } = body.data;
  const row = appSessionId ?? sheet.keeper;
  const model: SheetModel = { ...sheet.model, keeper: sheet.keeper };
  // the notice names the newest question ever asked, one closed since included, which the items alone do not
  const newest = Math.max(numberOf(newestQuestion(sheet.model)), numberOf(read.envelope.notice?.id ?? null));
  const [first] = waitingQuestions(sheet.model);
  return {
    word: { mark: mark ?? null, items: sheetItemsOf(row as AppSessionId, model), newest, archived: archived === true },
    keeper: sheet.keeper,
    row,
    ownRow: appSessionId !== undefined,
    model: sheet.model,
    line: first === undefined ? null : questionLine(first),
  };
}

const numberOf = (id: string | null): number => (id !== null && /^q[1-9][0-9]*$/.test(id) ? Number(id.slice(1)) : 0);

/** The questions a press's lines answer or dismiss, by its lines' keys; a take back names none. */
export function questionsNamed(lines: readonly PressLine[]): Map<string, string> {
  const named = new Map<string, string>();
  for (const line of lines) {
    const { kind, id } = line as { kind?: unknown; id?: unknown };
    if ((kind === 'answer' || kind === 'dismiss') && typeof id === 'string') named.set(line.key, id);
  }
  return named;
}

/**
 * The board items a copy's task records give, by the row each stands on, less those whose Done or Decline is under way:
 * the marks agree with the count Tasks draws from the same records. `held`: every task the copy has a record of.
 */
export function copiedBoardItems(records: readonly StoreRead[], { board }: CopiedBoard, presses: readonly StorePress<BoardActLine>[]): { items: AttentionItem[]; held: ReadonlySet<string> } {
  const held = new Set(records.map((read) => read.envelope.id));
  if (!board.ok) return { items: [], held };
  const away = awaited(presses, board.board.tasks);
  const rows = new Map(
    records.flatMap((read) => {
      const { targetAppSessionId } = read.body as { targetAppSessionId?: unknown };
      return typeof targetAppSessionId === 'string' ? [[read.envelope.id, targetAppSessionId as AppSessionId] as const] : [];
    }),
  );
  const items = [...boardItemsOf(board.board, (session) => session as AppSessionId).values()].flat();
  return {
    items: items.filter((item) => !away.has(taskOfItem(item.id)!)).map((item) => {
      const row = rows.get(taskOfItem(item.id)!);
      return row === undefined ? item : { ...item, appSessionId: row };
    }),
    held,
  };
}
