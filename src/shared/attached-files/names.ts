// A stub (the Task Board's B7, M7's red run): the name a chosen file is attached under.
import type { AttachedKind } from './kinds';

export const NAME_MAX = 100;

export function nameFor(given: string | null, _kind: AttachedKind | null, _taken: readonly string[]): string {
  return given ?? '';
}
