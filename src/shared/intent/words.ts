// RW6: what a message's line says, and the sentences of its ends. One module, so the app, main and what comes to draw a
// line elsewhere say the same. `machine` is another machine's name, null for a session of this Mac's.
import { formatClock, formatDayTime } from '../app/date-format';
import type { Intent } from '../ipc/schema/intent';
import { FAILS_AGAIN } from '../sessions/fate';

/** How long a message may wait for its machine, from the press (acts.ts's FOLLOW_MS is the same 5 s, for a copy that was lost). */
export const GRACE_MS = 5_000;
/** A line is drawn only for a message that hasn't ended this long after its press. */
export const LINE_AFTER_MS = 300;

export const SENDING = 'Sending…';
export const checkingWords = (machine: string | null): string => (machine === null ? 'Checking whether this arrived…' : `Checking whether ${machine} got this…`);
export const takenWords = (machine: string | null): string => (machine === null ? 'The terminal has it' : `The terminal on ${machine} has it`);
export const notSentWords = (why: string): string => (/^(not sent|the message wasn’t sent)\b/i.test(why) ? why : `Not sent: ${why}`);
export const noAnswerWords = (machine: string): string => notSentWords(`${machine} doesn’t answer`);
export const awayWords = (machine: string): string => notSentWords(`${machine} was away meanwhile`);
export const unknownWords = (machine: string | null): string => (machine === null ? 'MAWS can’t say whether this arrived' : `${machine} can’t say whether this arrived`);
export const CLEARED_WORDS = notSentWords('the conversation was cleared');
export const UNRECORDED_WORDS = notSentWords('this Mac couldn’t save it before sending');
export const UNKNOWN_MEDIA = 'The images or PDFs may have reached the session: check the transcript before sending them again';
export const wordsAfterFiles = (reason: string) => `The images or PDFs went, but the words were not sent: ${reason}`;
export const WINDOW_GONE_WORDS = notSentWords('the window closed first');
export const CANCEL_LOST_WORDS = 'It had already gone out';
// A message that waits, and what it says when it comes back (2026-12-28-rw6-wait-report.md)
export const BACK_WORDS = (machine: string): string => `${machine} is back. Send this now?`;
export const MOVED_WORDS = 'The conversation may have moved on since you wrote this';
export const STOPPED_WORDS = (machine: string): string => `The session was stopped on ${machine}. Send this now?`;
export const NOT_STARTED_WORDS = (machine: string): string => `${machine} couldn’t start the session. Send this now?`;
export const LATE_WORDS = (machine: string): string => notSentWords(`${machine} wasn’t back within 24 hours`);
/** RW11 H3: the notice for messages that waited for a machine the org removed. */
export const removedWords = (count: number, name: string): string => `${count === 1 ? `Your message to ${name} was` : `${count} messages to ${name} were`} not sent: the machine was removed from your org.`;
export const STANDING_WORDS = notSentWords('who can use this session has changed');
export const NO_LONGER_WORDS = (machine: string): string => notSentWords(`it no longer waits for ${machine}`);
export const UNREADABLE_WORDS = notSentWords('its words can’t be read any more');
export const QUIT_WORDS = notSentWords('MAWS quit before it went');
export const STILL_WAITS_WORDS = 'This Mac couldn’t save that, so the message still waits';
export const UNKEPT_WORDS = notSentWords('this Mac couldn’t keep it');
/** `at`, a time of today or tomorrow, as `now` calls it. */
const soonWords = (at: number, now: number): string => {
  const dayOf = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);
  if (dayOf(at) === dayOf(now)) return formatClock(at);
  return dayOf(at) === dayOf(dayOf(now) + 26 * 3_600_000) ? `tomorrow, ${formatClock(at)}` : formatDayTime(at);
};
export const waitsWords = (machine: string | null, until: number, now: number): string => `Waits for ${machine} until ${soonWords(until, now)}`;
/** The line of a message whose words nobody holds any more. */
export const wordlessLabel = (pressedAt: number): string => `A message from ${formatDayTime(pressedAt)}`;

/** Why a message a terminal has waits there: a panel open in it holds its input until a key closes it, known or most likely. */
const HOLDS = { panel: 'Close the panel open in the terminal (Esc) to send it.', stalled: 'Waiting for the terminal. A panel open there holds it; Esc closes it.' } as const;

/** The line's own sentence, beside the words. */
export function lineWords(intent: Pick<Intent, 'stands' | 'asking' | 'machine' | 'why' | 'hold' | 'until'>, now = Date.now()): string {
  switch (intent.stands) {
    case 'ready':
    case 'landed':
      return SENDING;
    case 'out':
      return intent.asking ? checkingWords(intent.machine) : SENDING;
    case 'taken':
      return intent.hold === null ? takenWords(intent.machine) : HOLDS[intent.hold];
    case 'not-sent':
      return intent.why ?? notSentWords('it didn’t go');
    case 'unknown':
      return intent.why ?? unknownWords(intent.machine);
    case 'waits':
      return waitsWords(intent.machine, intent.until ?? now, now);
    case 'asks':
      return intent.why ?? MOVED_WORDS;
  }
}

export type LineButton = 'cancel' | 'again' | 'resume' | 'send' | 'wait' | 'edit' | 'dismiss';
/** RW10 G2: the code of one its machine kept back because a person stopped the session there; it starts it only for a press that says so. */
export const STOPPED_THERE = 'stopped';
/** A terminal whose end can't be explained may also have been stopped by a person. */
export const needsResume = (code: unknown): boolean => code === STOPPED_THERE || code === 'ended-unexplained';
export const STOPPED_COMMAND = 'Stopped. Send a message to wake it, then run the command';
/** What a person can do with it, in order. One whose words are lost can only be let go. `mayWait`: its words are text alone, which can be sent later as they are. */
export function lineButtons(intent: Pick<Intent, 'stands' | 'text' | 'waitable'> & Partial<Pick<Intent, 'code' | 'why' | 'machine'>>, mayWait: boolean): readonly LineButton[] {
  switch (intent.stands) {
    case 'ready':
      return ['cancel'];
    case 'taken':
      return ['dismiss'];
    case 'not-sent':
      return intent.text === null ? ['dismiss'] : intent.waitable && mayWait ? ['wait', 'edit'] : needsResume(intent.code) ? ['resume', 'edit'] : FAILS_AGAIN.has(intent.code) ? ['edit'] : ['again', 'edit'];
    case 'unknown':
      return intent.text === null ? ['dismiss'] : ['again', 'dismiss'];
    case 'waits':
      return intent.text === null ? ['cancel'] : ['cancel', 'edit'];
    case 'asks':
      if (intent.text === null) return ['dismiss'];
      return [intent.machine != null && intent.why === STOPPED_WORDS(intent.machine) ? 'resume' : 'send', 'edit'];
    default:
      return [];
  }
}
