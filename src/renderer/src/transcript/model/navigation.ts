// UX wave U3b, landing 2 (M7), red: the stops and the step, stubbed until the implementation.
import type { Row } from './rows';

export function isPromptStop(_row: Row): boolean {
  return false;
}
export function isMessageStop(_row: Row): boolean {
  return false;
}
export function stepFrom(_rows: readonly Row[], _is: (row: Row) => boolean, _from: number, _direction: -1 | 1): number {
  return -1;
}
