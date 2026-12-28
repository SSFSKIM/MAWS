// RW6: what a message's line says, and the sentences of its ends. One module, so the app, main and what comes to draw a
// line elsewhere say the same. `machine` is another machine's name, null for a session of this Mac's.
import { formatDayTime } from '../app/date-format';
import type { Intent } from '../ipc/schema/intent';

/** How long a message may wait for its machine, from the press (acts.ts's FOLLOW_MS is the same 5 s, for a copy that was lost). */
export const GRACE_MS = 5_000;
/** A line is drawn only for a message that hasn't ended this long after its press. */
export const LINE_AFTER_MS = 300;

export const SENDING = 'Sending…';
export const checkingWords = (machine: string | null): string => (machine === null ? 'Checking whether this arrived…' : `Checking whether ${machine} got this…`);
export const takenWords = (machine: string | null): string => (machine === null ? 'The terminal has it' : `The terminal on ${machine} has it`);
export const notSentWords = (why: string): string => (/^(not sent|the message wasn’t sent)\b/i.test(why) ? why : `Not sent: ${why}`);
export const noAnswerWords = (machine: string): string => notSentWords(`${machine} doesn’t answer`);
export const unknownWords = (machine: string | null): string => (machine === null ? 'MAWS can’t say whether this arrived' : `${machine} can’t say whether this arrived`);
export const CLEARED_WORDS = notSentWords('the conversation was cleared');
export const UNRECORDED_WORDS = notSentWords('this Mac couldn’t save it before sending');
export const WINDOW_GONE_WORDS = notSentWords('the window closed first');
export const CANCEL_LOST_WORDS = 'It had already gone out';
/** The line of a message whose words nobody holds any more. */
export const wordlessLabel = (pressedAt: number): string => `A message from ${formatDayTime(pressedAt)}`;

/** Why a message a terminal has waits there: a panel open in it holds its input until a key closes it, known or most likely. */
const HOLDS = { panel: 'Close the panel open in the terminal (Esc) to send it.', stalled: 'Waiting for the terminal. A panel open there holds it; Esc closes it.' } as const;

/** The line's own sentence, beside the words. */
export function lineWords(intent: Pick<Intent, 'stands' | 'asking' | 'machine' | 'why' | 'hold'>): string {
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
  }
}

export type LineButton = 'cancel' | 'again' | 'edit' | 'dismiss';
/** What a person can do with it, in order. One whose words are lost can only be let go. */
export function lineButtons(intent: Pick<Intent, 'stands' | 'text'>): readonly LineButton[] {
  switch (intent.stands) {
    case 'ready':
      return ['cancel'];
    case 'taken':
      return ['dismiss'];
    case 'not-sent':
      return intent.text === null ? ['dismiss'] : ['again', 'edit'];
    case 'unknown':
      return intent.text === null ? ['dismiss'] : ['again', 'dismiss'];
    default:
      return [];
  }
}
