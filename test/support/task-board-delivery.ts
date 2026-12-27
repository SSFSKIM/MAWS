// The Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2): what the browser suite
// draws the line under an act from. The pin's `show-delivery` step holds one store whose t1 has nine comments, each a
// notice giving one row of the readers' rule, and the delivery the pin's reader printed for each; the stand-in prints
// those through FAKE_SMINOS_BOARD_RECEIPTS (test/support/fake-sminos-board.mjs).
import { boardStep } from './task-board-records';

/** An outcome's `delivery` as a reader of the set's version 10 or more prints it. */
export interface Delivery {
  state: 'delivered' | 'woken' | 'owed' | 'not-delivered' | 'unknown';
  at: string | null;
  answer: string | null;
}

/** The pin's step whose store and reader's answer the cases draw: `sminos task show t1 --json` over nine notices. */
export const DELIVERY_STEP = 'show-delivery';

/** The delivery the pin's reader printed for each outcome of the step's t1 that has one, by its key. */
export function pinDeliveries(): Record<string, Delivery> {
  const printed = JSON.parse(boardStep(DELIVERY_STEP).stdout) as { task: { outcomes: { key: string; delivery: Delivery | null }[] } };
  return Object.fromEntries(printed.task.outcomes.flatMap((outcome) => (outcome.delivery === null ? [] : [[outcome.key, outcome.delivery]])));
}

// ---- what the suite expects the lines to read ----

/** t1's asker as the line names it: it has no alias. */
export const PIN_WHO = 'session 5eed0000';

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A whole line, exactly. */
const plain = (text: string): RegExp => new RegExp(`^${escaped(text)}$`);
/**
 * A time as the line draws it, as a pattern: the clock alone where it is `now`'s day, else its day and clock (en-US, the
 * machine's zone); any space matched by any space, since the one before AM or PM is a narrow one in some ICU builds.
 */
const timeOf = (iso: string, now: number): string => {
  const ms = Date.parse(iso);
  const today = new Date(ms).toDateString() === new Date(now).toDateString();
  const text = new Intl.DateTimeFormat('en-US', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(ms);
  return escaped(text).replace(/\s/g, '\\s');
};

/** K68: delivered to `who` at `at`. */
export const deliveredTo = (who: string, at: string, now = Date.now()): RegExp => new RegExp(`^Delivered to ${escaped(who)} at ${timeOf(at, now)}$`);
/** K70. */
export const waitingLine = (who: string): RegExp => plain(`A notice to ${who} is waiting to be delivered`);
