// What the sheet's components run for a store's host (the hosted store's H7, Z7:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md, "The sheet"). It is bundled with the components, so
// it imports the protocol package as types alone (test/support/protocol-guard.test.ts); what a host runs to read a
// copy is `./store.ts`, which exports `QUESTION_DOOR_SET` on from here.
import type { PartCopy } from '@shared/store-host/host';

/** S16: what a sheet drew of the body its model was made from, handed back with a Send. Every bound a press signs is
 *  read from it, never from the copy as it is at the moment of signing: the keeper, its generation, and each open
 *  question's revision and digest, by question id. */
export type SheetShown = { keeper: string; keeperGen: number; questions: Readonly<Record<string, { revision: number; digest: string }>> };

/** The sheet's set a door must know to take a press. */
export const QUESTION_DOOR_SET = 4;

/**
 * S14: whether a sheet on a store's part takes a press, and why not: every control that presses (Send, Dismiss, Take
 * back, a paste) reads it. A part the hub dropped takes none, nor one whose kind is off or read-only; a door's set
 * below `QUESTION_DOOR_SET` cannot take one. A set not known (null) takes one: a probe that failed once must not hide
 * Send (H4's QS12), and the machine refuses a press its door cannot take.
 */
export function sheetTakes(copy: Pick<PartCopy, 'gone' | 'on' | 'readOnly' | 'set'>): { takes: true } | { takes: false; why: 'off' | 'read-only' | 'gone' | 'old-door' } {
  if (copy.gone) return { takes: false, why: 'gone' };
  if (!copy.on) return { takes: false, why: 'off' };
  if (copy.readOnly) return { takes: false, why: 'read-only' };
  if (copy.set !== null && copy.set < QUESTION_DOOR_SET) return { takes: false, why: 'old-door' };
  return { takes: true };
}
