// What a sheet's cards draw of the presses its store's host holds (the hosted store's H7, "The look", KS6, KS11 and
// KS12, S4, S7: docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). A press is drawn from where it stands
// and from its lines where the host holds them, whoever made it; a press with no lines draws nothing on a card. Each of
// its answer and dismissal lines names its question, whose card it stands on:
//
// - open: KS11's "Sent · waiting for ‹Mac›" (`waiting`) or "Sent · ‹Mac› has it" (`handed`) in the place of "Queued…", with Take back;
// - of unknown arrival: KS6's sentence, with Send again and no other act;
// - answered by a receipt that appended its lines, where the line has no verdict yet: queued, in the words H4's table
//   gives for the receipt's evidence (KS12), with Take back, and Edit where the copy shows the line queued too.
//
// A line with a verdict, and a press that ended with nothing appended, draw nothing here: the verdict is the model's and
// the memory's (M4), and between a verdict and the copy that shows it the card reads `settling` (KS11), which offers
// neither Take back nor Edit. A later press on a question stands over an earlier one. A part's presses are the whole
// kind's, so only those of this sheet's record are read.
//
// A press the copy already shows queued (`edit`) is drawn as the copy's queued answer is, conflict and Edit and all, in
// its receipt's words. Any other stands over the card's answer: its draft is kept and not drawn, and Send leaves it out
// (`standsOver`, the one rule the card and the Send plan read).
import { dateFormats, formatDateTime } from '@shared/app/date-format';
import type { SheetLine, SheetModel } from '@shared/sheet/model';
import { QUESTION_DOOR_SET } from '@shared/sheet/store-host';
import { copyBehind, type PartCopy, type StorePress } from '@shared/store-host/host';
import { SHEET_WORDS } from './copy';

const W = SHEET_WORDS.store;

/** What a question's card draws in the place of its queued answer. `key`: the line's, which Take back names; `again`:
 *  the press Send again names. */
export type CardPress = {
  key: string;
  answer: { picks: readonly string[]; text: string } | 'dismiss';
  words: string;
  takeBack: boolean;
  edit: boolean;
  again: string | null;
};

export interface SheetPresses {
  presses: readonly StorePress<SheetLine>[];
  settling: ReadonlyMap<string, 'applied' | 'other'>;
  mac: string;
  live: boolean | null; // the session's process, as the sheet's queued words read it today
}

/** A queued line's words by the receipt's evidence (H4's table): stopped; running on a step that cannot apply a
 *  press's line; else as the sheet says a queued line today. */
export function queuedWords(receipt: Record<string, unknown>, mac: string, live: boolean | null): string {
  if (receipt.running === false) return SHEET_WORDS.queuedStopped;
  if (receipt.running === true && (receipt.startSet === null || (typeof receipt.startSet === 'number' && receipt.startSet < QUESTION_DOOR_SET))) return W.startWait(mac);
  return live === false ? SHEET_WORDS.queuedStopped : SHEET_WORDS.queued;
}

/** Whether a press stands over its card's answer, so that the card draws no draft and Send takes none for it. */
export const standsOver = (press: CardPress | undefined): press is CardPress => press !== undefined && !press.edit;

const answerOf = (line: SheetLine): CardPress['answer'] => (line.kind === 'dismiss' ? 'dismiss' : { picks: line.picks ?? [], text: line.text ?? '' });

/** What each open question's card draws of the presses, by question id; a question absent draws as the copy has it. */
export function cardPresses(model: Pick<SheetModel, 'session' | 'open'>, { presses, settling, mac, live }: SheetPresses): ReadonlyMap<string, CardPress> {
  const cards = new Map<string, CardPress>();
  const open = new Map(model.open.map((question) => [question.id, question]));
  for (const [id, verdict] of settling) {
    if (open.get(id)?.queued === undefined) continue; // nothing of the line is drawn to say it of
    const queued = open.get(id)!.queued!;
    cards.set(id, { key: queued.key, answer: { picks: queued.picks, text: queued.text }, words: verdict === 'applied' ? W.appliedUpdating(mac) : W.updatingFrom(mac), takeBack: false, edit: false, again: null });
  }
  for (const press of presses) {
    if (press.record !== model.session) continue; // another sheet's, whose question ids are its own
    const { standing } = press;
    for (const line of press.lines ?? []) {
      if (line.kind === 'retract' || line.id === undefined || !open.has(line.id)) continue;
      const answer = answerOf(line);
      if (standing.state === 'waiting' || standing.state === 'handed') cards.set(line.id, { key: line.key, answer, words: standing.state === 'waiting' ? W.waitingFor(mac) : W.handedTo(mac), takeBack: true, edit: false, again: null });
      else if (standing.state === 'unknown') cards.set(line.id, { key: line.key, answer, words: W.notKnown, takeBack: false, edit: false, again: press.key });
      else if ('receipt' in standing && standing.receipt.sheet === 'appended' && !Object.hasOwn(standing.verdicts, line.key) && !settling.has(line.id)) {
        const shown = open.get(line.id)!.queued?.key === line.key;
        cards.set(line.id, { key: line.key, answer, words: queuedWords(standing.receipt, mac, live), takeBack: true, edit: shown, again: null });
      }
    }
  }
  return cards;
}

/** KS11: the words of a hidden row whose dismissal has a verdict the copy does not show yet, by question id. */
export function hiddenSettling(model: Pick<SheetModel, 'hidden'>, settling: ReadonlyMap<string, 'applied' | 'other'>, mac: string): ReadonlyMap<string, string> {
  return new Map(model.hidden.filter((hidden) => settling.has(hidden.id)).map((hidden) => [hidden.id, W.updatingFrom(mac)]));
}

/** KS3: the line a part whose copy is behind draws, at the sheet's head and the overview's, or null. The time it
 *  claims is the copy's (S9), its exact time `exact`; a part the hub dropped says that instead (KS10). */
export function behindLine(copy: PartCopy, mac: string, now: number): { text: string; exact?: string } | null {
  if (copy.gone || !copyBehind(copy, now)) return null;
  if (copy.listed === null) return { text: W.noCopy(mac) };
  const age = now - Date.parse(copy.listed);
  return { text: age < 60_000 ? W.copyJustNow(mac) : W.copyFrom(mac, dateFormats().age(age)), exact: formatDateTime(Date.parse(copy.listed)) };
}
