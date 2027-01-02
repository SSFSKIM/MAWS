// The numbers beside Questions and Tasks (R36): open questions and blocking tasks, as the sheet's and the board's own
// readings count them, once a copy's snapshot, which the copy replaces whenever anything of it changed.
import { STORE_KINDS } from 'org-protocol';
import { boardCounts } from '@shared/task-board/counts';
import { awaited } from '@shared/task-board/presses';
import type { MachineCopy, StoreCopy } from '@shared/store-client/copy';
import { boardPresses, copiedBoard } from '@shared/store-client/hosts/board';
import { partCopyOf } from '@shared/store-client/parts';
import { copiedSheets, summaryOf } from './questions/sheets';

export type Waiting = { questions: number; tasks: number };
const counted = new WeakMap<readonly MachineCopy[], Waiting>();

export function waitingIn(copy: Pick<StoreCopy, 'records' | 'presses'>, machines: readonly MachineCopy[]): Waiting {
  const held = counted.get(machines);
  if (held !== undefined) return held;
  const waiting: Waiting = { questions: 0, tasks: 0 };
  for (const machine of machines) {
    if (!machine.store) continue;
    const { sheets, presses } = copiedSheets(copy, machine.ref);
    for (const sheet of sheets) if (sheet.is === 'sheet') waiting.questions += summaryOf(sheet, presses).open;
    const { board } = copiedBoard(copy.records(machine.ref, STORE_KINDS.task), partCopyOf(machine, STORE_KINDS.task));
    if (board.ok) waiting.tasks += boardCounts(board.board.tasks, awaited(boardPresses(copy, machine.ref), board.board.tasks)).blocking;
  }
  counted.set(machines, waiting);
  return waiting;
}
