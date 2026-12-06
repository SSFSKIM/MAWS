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

// ---- what both suites expect the lines to read: one table, so that a word the owner changes is changed here once ----

/** t1's asker as the line names it: it has no alias. */
export const PIN_WHO = 'session 5eed0000';
/** Master's line for a notice whose answer was `owed`, which a read with no `delivery` still draws. */
export const OWED_LINE = `A notice to ${PIN_WHO} was recorded; its delivery was not confirmed then`;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A whole line, exactly. */
export const plain = (text: string): RegExp => new RegExp(`^${escaped(text)}$`);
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
export const deliveredLine = (who: string, at: string, now = Date.now()): RegExp => new RegExp(`^Delivered to ${escaped(who)} at ${timeOf(at, now)}$`);
/** K69: `who` woken for it at `at`. */
export const wokenLine = (who: string, at: string, now = Date.now()): RegExp => new RegExp(`^${escaped(who)} was woken for it at ${timeOf(at, now)}$`);
/** K70. */
export const waitingLine = (who: string): RegExp => plain(`A notice to ${who} is waiting to be delivered`);
/** K71, no start having shown the act. */
export const notDeliveredLine = (who: string): RegExp => plain(`Not delivered to ${who}; it reads it at its next start`);
/** K72. */
export const noLongerWaitingLine = (who: string): RegExp => plain(`A notice to ${who} is no longer waiting; what became of it was not recorded`);
/** A not-delivered notice whose act a start showed: today's line. */
export const shownLine = (who: string): RegExp => plain(`Shown to ${who} at its start`);

/**
 * t1's nine lines as the pin's reader judged each notice (`pinDeliveries`): receipts sent, woken and recorded; a sending
 * pushed at once; an answer owed with no event (no delivery: master's line); settled with nothing kept; owed; a session
 * this machine cannot judge (none: master's line); a `tell`, which no delivery bears on.
 */
export function pinLines(pin: Record<string, Delivery>, now = Date.now()): RegExp[] {
  return [
    deliveredLine(PIN_WHO, pin['t1.1']!.at!, now),
    wokenLine(PIN_WHO, pin['t1.2']!.at!, now),
    notDeliveredLine(PIN_WHO),
    deliveredLine(PIN_WHO, pin['t1.4']!.at!, now),
    plain(OWED_LINE),
    noLongerWaitingLine(PIN_WHO),
    waitingLine(PIN_WHO),
    plain(OWED_LINE),
    plain('Sent to a1b2c3d4e5f60718'),
  ];
}

/** t1's nine lines over a sminos of before B10, which prints no `delivery`: master's, word for word. */
export const MASTER_LINES = [OWED_LINE, OWED_LINE, OWED_LINE, `Sent to ${PIN_WHO}`, OWED_LINE, OWED_LINE, OWED_LINE, OWED_LINE, 'Sent to a1b2c3d4e5f60718'].map(plain);

/** The picture tasks' lines (`pictureStore`): t2's delivered, woken and shown at a start; t3's no longer waiting, not delivered and waiting. */
export function pictureLines(receipts: Record<string, Delivery>, now = Date.now()): { t2: RegExp[]; t3: RegExp[] } {
  return {
    t2: [deliveredLine(PICTURE_ASKER, receipts['t2.1']!.at!, now), wokenLine(PICTURE_ASKER, receipts['t2.2']!.at!, now), shownLine(PICTURE_ASKER)],
    t3: [noLongerWaitingLine(PICTURE_ASKER), notDeliveredLine(PICTURE_ASKER), waitingLine(PICTURE_ASKER)],
  };
}
