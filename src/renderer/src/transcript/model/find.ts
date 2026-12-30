// Drawn words stay in view/find/words.ts; the host uses the same selector and matching.
import { partsOf, type FindPart as Part } from '@shared/transcript/find';
import { noticeLine } from './copy';
import { messageWhole, type Cell, type CellId, type Row, type RowId } from './rows';

export { BREAK, fold, matchesIn, matchesInSlices, searchable } from '@shared/transcript/find';
export type FindPart = Part<RowId | CellId>;
export type CallLineOf = (cell: Cell, peers: readonly string[], standalone: boolean) => string;

export function findPartsOf(row: Row, lineOf: CallLineOf): FindPart[] {
  return partsOf<RowId | CellId, Cell>(
    row.kind === 'agent_message' ? { ...row, whole: messageWhole(row) }
      : row.kind === 'notice' ? { ...row, sentence: noticeLine(row) } : row,
    lineOf,
  );
}
