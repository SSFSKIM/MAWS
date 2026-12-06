// The Task Board's B10 (docs/doperpowers/plans/2026-12-06-task-board-b10-delivered.md, M2): what the browser suite and
// e2e:lane-a draw the line under an act from. The pin's `show-delivery` step holds one store whose t1 has nine comments,
// each a notice giving one row of the readers' rule, and the delivery the pin's reader printed for each; the stand-in
// prints those through FAKE_SMINOS_BOARD_RECEIPTS (test/support/fake-sminos-board.mjs). For the owner's pictures two
// tasks are added to that store, each a card of three of the person's comments: one whose notices read delivered, woken
// and settled with nothing pushed after a start had shown it, and one whose notices read waiting, not delivered and no
// longer waiting, so that every new line is in one of the two (M2's Decisions).
import { boardStep, storeOf } from './task-board-records';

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

/** The picture tasks' asker, by its alias: the pin's own asker of t1, named so a line reads as the owner's boards do. */
export const PICTURE_ASKER = 'console-setup';

type Store = { seq: number; nextId: number; tasks: Record<string, Record<string, unknown>> };

/**
 * The step's store with the two picture tasks, t2 and t3, made from its t1 and dated from `now` (each comment an hour to
 * ten minutes before), and the deliveries the stand-in is to print for them: t2's delivered and woken at receipts' times
 * of today and its third settled with nothing pushed after a start showed it; t3's still owed, settled with nothing
 * pushed, and settled by an older sminos with nothing kept.
 */
export function pictureStore(now: number): { store: string; receipts: Record<string, Delivery> } {
  const store = JSON.parse(storeOf(DELIVERY_STEP, 'before')!) as Store;
  const t1 = store.tasks.t1!;
  const asker = (t1.askers as Record<string, unknown>[])[0]!;
  const template = (t1.outcomes as Record<string, unknown>[])[0]!;
  const send = template.send as Record<string, unknown>;
  const at = (minutes: number) => new Date(now - minutes * 60_000).toISOString().replace(/\.\d{3}Z$/, '.000Z');
  let seq = store.seq;
  let event = 500;
  const receipts: Record<string, Delivery> = {};
  const task = (id: string, title: string, comments: { text: string; minutes: number; wake?: boolean; shown?: number; delivery: Delivery }[]) => {
    const made = comments.map((comment, i) => {
      seq += 1;
      event += 1;
      const key = `${id}.${i + 1}`;
      receipts[key] = comment.delivery;
      const outcome = {
        ...structuredClone(template),
        key,
        seq,
        at: at(comment.minutes),
        text: comment.text,
        wake: comment.wake === true,
        shown: comment.shown === undefined ? null : { at: at(comment.shown), session: asker.session },
        send: { ...structuredClone(send), at: at(comment.minutes), answer: 'owed', liveOnly: comment.wake !== true, event: { seq: event, writer: 'testhost/human' } },
      };
      return { comment: { at: at(comment.minutes), by: 'human', n: i + 1, outcome: key, seq, text: comment.text }, outcome };
    });
    store.tasks[id] = {
      ...structuredClone(t1),
      id,
      title,
      born: seq - comments.length,
      createdAt: at(90),
      updatedAt: made.at(-1)!.outcome.at,
      askers: [{ ...asker, alias: PICTURE_ASKER }],
      acts: comments.length,
      comments: made.map((entry) => entry.comment),
      outcomes: made.map((entry) => entry.outcome),
    };
  };
  task('t2', 'Pick the account for the console login', [
    { text: 'Use the staging account; the production one is locked until Monday.', minutes: 60, delivery: { state: 'delivered', at: at(58), answer: 'sent' } },
    { text: 'Signed in and the dashboard loads. Carry on with the billing page.', minutes: 40, wake: true, delivery: { state: 'woken', at: at(39), answer: 'woken' } },
    { text: 'The invoice page still asks for a second login.', minutes: 25, shown: 12, delivery: { state: 'not-delivered', at: at(24), answer: 'recorded' } },
  ]);
  task('t3', 'Rotate the signing key before the release', [
    { text: 'The deploy key. Leave the build key as it is.', minutes: 50, delivery: { state: 'unknown', at: null, answer: null } },
    { text: 'I am away tomorrow, so leave the rest for Monday.', minutes: 30, delivery: { state: 'not-delivered', at: at(29), answer: 'recorded' } },
    { text: 'Rotated it by hand in the console; check the release still signs.', minutes: 10, delivery: { state: 'owed', at: null, answer: 'owed' } },
  ]);
  store.seq = seq;
  store.nextId = 4;
  return { store: JSON.stringify(store, null, 1), receipts };
}
