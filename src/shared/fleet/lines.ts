// The lines the page signs (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md, G10): a channel
// act written through FV2's guards (`isActLine`, the door's set 3), its `session` the one the row drew. Pure.
import { isActLine, THREAD_ACT_FLOOR, type ActLine } from './acts';

/** An act's fields, less the two every line has. */
export type ActFields = ActLine extends infer L ? (L extends ActLine ? Omit<L, 'v' | 'key'> : never) : never;

/** An act's line as the door takes it; null where its fields are not the door's (a thread or a session that is no
 *  uuid, a name out of bounds): the act is then not offered. */
export function actLine(fields: ActFields, key: string): ActLine | null {
  const line = { v: 1, key, ...fields };
  return isActLine(line) ? line : null;
}

/** Whether a machine's channel door takes an act on a thread: its status says set 3 or above (G10). */
export const takesThreadActs = (set: number | null): boolean => set !== null && set >= THREAD_ACT_FLOOR;
/** Whether it takes a pin and an unpin: a door of any set. */
export const takesPins = (set: number | null): boolean => set !== null && set >= 1;
