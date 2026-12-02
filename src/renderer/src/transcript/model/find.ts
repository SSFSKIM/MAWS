// UX wave U3b, landing 2 (M8): find's pure model. Stub for the tests-first commit.
import type { Cell, CellId, Row, RowId } from './rows';

export function searchable(_query: string): boolean {
  return false;
}
export function fold(text: string): { folded: string; at: Uint32Array } {
  return { folded: text, at: new Uint32Array(text.length) };
}
export function matchesIn(_words: string, _foldedQuery: string): { start: number; end: number }[] {
  return [];
}
export interface FindPart {
  target: RowId | CellId;
  scope: string;
  words: string | null;
  opens: string | null;
}
export type CallLineOf = (cell: Cell, peers: readonly string[], standalone: boolean) => string;
export function findPartsOf(_row: Row, _lineOf: CallLineOf): FindPart[] {
  return [];
}
