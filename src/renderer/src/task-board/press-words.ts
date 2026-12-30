// What a card draws of a press made at a store's hub (the hosted store's H7, "The look", KS5 to KS7, S4, S7, S11:
// docs/doperpowers/plans/2026-12-06-hosted-store-h7-components.md). A press is drawn from where its part says it stands
// and from its line where the host holds it, whoever made it; the memory adds only what was done with its answer. A
// board's press carries one line. A `seen` is never drawn (S11).
//
// Open (waiting or handed) with its line, until the copy shows what it did: KS5, a Take back while it waits. Of unknown arrival with its line: KS6, and no
// other act on the task until it is known. Answered and applied, with its line, while the copy does not show it yet: the
// same line in the door's word (M3, clause 5), "Applied on ‹Mac› · updating". Answered and not applied, once folded and
// until its note is closed: KS7, with the reason and, where the line is held, what was sent. With no line (a press
// another page made): an open one is not drawn, an applied one only by the counts (S6), and one not applied only where
// its receipt reads as a door's verdict, since nothing else of it names its act. A receipt is read once, by
// `receiptOf`, which the fold and the counts read too.
import type { StorePress } from '@shared/store-host/host';
import { isDeferred, type BoardActLine, type BoardTask } from '@shared/task-board/model';
import { receiptOf } from '@shared/task-board/presses';
import { BOARD_WORDS as W } from './copy';
import type { PressKept } from './memory';
import { shortDayOf } from './words';

/** One press of a task as its card draws it. `open`: waiting (a Take back offered), handed, or applied and not yet in
 *  the copy. */
export type DrawnPress =
  | { is: 'open'; key: string; line: BoardActLine; standing: 'waiting' | 'handed' | 'applied' }
  | { is: 'unknown'; key: string; line: BoardActLine }
  | { is: 'not-applied'; key: string; line: BoardActLine | null; reason: string; unread?: true }; // `unread`: an answer this build cannot read, which may have applied it

/** Why an answered press was not applied, in KS7's words for `mac`, each leading with "Not applied:"; `applied` where it
 *  was (an undefer's `open` among them, which says nothing); null where it is not answered, or the answer names no act
 *  this card can draw it for. `now`: what a day the line names is written against. */
export function notAppliedWhy(press: StorePress<BoardActLine>, mac: string, now: number = Date.now()): string | 'applied' | null {
  const words = W.notApplied;
  const { standing } = press;
  if (standing.state === 'lost') return words.neverArrived(mac); // H8: an act this surface kept, which the hub never took
  if (standing.state !== 'answered') return null;
  const line = press.lines?.[0] ?? null;
  if ('end' in standing) {
    if (line === null) return null; // the hub's end names no act (S7)
    return standing.end === 'cancelled' ? words.cancelled : standing.end === 'expired' ? words['too-old'](mac) : words['machine-gone'](mac);
  }
  if ('refusal' in standing) {
    if (line === null) return null; // a machine's refusal names no act (S7)
    switch (standing.refusal) {
      case 'malformed':
      case 'not-here':
        return words.unread(mac);
      case 'switched-off':
        return standing.detail === 'no-record' ? words['no-record'](mac) : words['switched-off'](mac);
      case 'file-missing':
        return standing.detail === 'full' ? words.full(mac) : words.fileMissing;
      default:
        return words[standing.refusal](mac);
    }
  }
  const verdict = receiptOf(press);
  if (verdict === null) return line === null ? null : words.unreadable(mac);
  if (verdict.act === 'seen' || verdict.act === 'shown' || verdict.act === 'tell') return null;
  if (verdict.verdict === 'applied' || (verdict.act === 'undefer' && verdict.verdict === 'open')) return 'applied';
  switch (verdict.verdict) {
    case 'stale':
      return words.stale[verdict.act];
    case 'closed':
      return words.closed(mac);
    case 'unknown':
      return words.unknownTask(mac);
    case 'open':
      return words.open(press.record); // a reopen of a task already open
    case 'refused':
      if (verdict.reason === 'until-past') return words.untilPast(line?.act === 'defer' && line.until !== null ? shortDayOf(line.until, now) : null);
      return verdict.reason === 'file-missing' ? words.fileMissing : verdict.reason === 'too-many-open' ? words.tooManyOpen : words.keyReused;
  }
}

/** The task as the copy has it, as far as an act is judged against it. */
export type ShownTask = Pick<BoardTask, 'state' | 'revision' | 'outcomes'> & Partial<Pick<BoardTask, 'deferred' | 'closed' | 'closings' | 'reopens' | 'comments'>>;

/**
 * Whether the copy already shows what an open press did: a Mac sends its list and its answers apart, so a task can come
 * back "Done by you" while the hub still says that its Mac has the press. By the time it was pressed, which the board keeps
 * with whatever the press made (the set's version 12); and from a board that keeps none, a closing by the person's own act
 * of the same kind and words, at the revision its card showed, which a closing leaves.
 */
function alreadyShown(press: StorePress<BoardActLine>, line: BoardActLine, shown: ShownTask | null): boolean {
  if (shown === null) return false;
  const made = [...shown.outcomes, ...(shown.closings ?? []), ...(shown.reopens ?? []), shown.closed, shown.deferred];
  if (press.recorded !== null && made.some((record) => record?.press?.at === press.recorded)) return true;
  if (!closesTask(line) || shown.state === 'open') return false;
  const { closed } = shown;
  const how = line.act === 'decline' ? 'declined' : 'done';
  return closed !== null && closed !== undefined && closed.press == null && closed.by === undefined && closed.how === how && (closed.dismissed === true) === (line.act === 'dismiss') && closed.text === sentText(line) && 'revision' in line && shown.revision === line.revision;
}

/**
 * Whether the copy shows what an applied verdict did, read from the copy alone (no date of the Mac's is held against one
 * of the hub's: their clocks differ). Where the verdict names the outcome it made (a done, a decline, a comment, a
 * deferral), that outcome among the task's, which a task keeps. A reopen advances the revision, so the task at its
 * revision or later, whatever has closed it since. A dismissal and a Move to Open: a revision past the verdict's, or the
 * task in the state the verdict names at its revision, and for a Move to Open its deferral gone too, since it clears
 * `deferred` without moving the revision (B8; the pin's applied undefer). That last can flip back once the task's next
 * act is copied (a deferral after it keeps the revision), which is why the board marks the press `shown` the first time
 * this holds (memory.ts's `settlePress`). `shown` null: not known, not shown.
 */
function inCopy(verdict: NonNullable<ReturnType<typeof receiptOf>>, shown: ShownTask | null): boolean {
  if (shown === null) return false;
  if ('outcome' in verdict) return shown.outcomes.some((outcome) => outcome.key === verdict.outcome);
  if (!('revision' in verdict) || !('state' in verdict)) return false;
  if (verdict.act === 'reopen' || shown.revision > verdict.revision) return shown.revision >= verdict.revision;
  return shown.state === verdict.state && shown.revision >= verdict.revision && (verdict.act !== 'undefer' || !isDeferred(shown));
}

// The verdict of a press its Mac applied, with its line held; null for any other, and for every `seen`, which is never
// kept (S11)
function appliedOf(press: StorePress<BoardActLine>) {
  const line = press.lines?.[0] ?? null;
  const verdict = line === null || line.act === 'seen' ? null : receiptOf(press);
  return verdict !== null && verdict.act !== 'seen' && (verdict.verdict === 'applied' || (verdict.act === 'undefer' && verdict.verdict === 'open')) ? verdict : null;
}

/** M3: whether an applied press whose line is held is shown by the copy now, so that its acknowledgment retires. */
export function appliedInCopy(press: StorePress<BoardActLine>, shown: ShownTask | null): boolean {
  const verdict = appliedOf(press);
  return verdict !== null && inCopy(verdict, shown);
}

/** What a card draws of `press`, or null for nothing. `kept`: what the memory keeps of it (S4); `shown`: the task as the
 *  copy has it, which an applied act is drawn until it shows. */
export function drawnPress(press: StorePress<BoardActLine>, mac: string, kept: PressKept | undefined, shown: ShownTask | null, now: number = Date.now()): DrawnPress | null {
  const line = press.lines?.[0] ?? null;
  if (line?.act === 'seen') return null;
  const { standing } = press;
  if (standing.state === 'waiting' || standing.state === 'handed') return line === null || alreadyShown(press, line, shown) ? null : { is: 'open', key: press.key, line, standing: standing.state };
  if (standing.state === 'unknown') return line === null ? null : { is: 'unknown', key: press.key, line };
  const reason = notAppliedWhy(press, mac, now);
  if (reason === 'applied') return line === null || kept === 'shown' || appliedInCopy(press, shown) ? null : { is: 'open', key: press.key, line, standing: 'applied' };
  if (kept !== 'folded' || reason === null) return null;
  const unread = 'receipt' in standing && receiptOf(press) === null;
  return { is: 'not-applied', key: press.key, line, reason, ...(unread && { unread: true as const }) };
}

/** Where an open press stands, in the card's words for `mac`. */
export const standingWords = (press: Extract<DrawnPress, { is: 'open' }>, mac: string): string => (press.standing === 'waiting' ? W.waitingFor(mac) : press.standing === 'handed' ? W.handedTo(mac) : W.appliedUpdating(mac));

/** A done, a decline or a dismissal that waits holds the card's closing acts (KS5); any other is a line of its history. */
export const closesTask = (line: BoardActLine): boolean => line.act === 'done' || line.act === 'decline' || line.act === 'dismiss';

/** H8 (T7): whether a task's press withholds Defer and Move to Open from its card: a deferral or a Move to Open that is out,
 *  or applied and not yet in the copy (`drawn`), since a second would name the same deferral the copy shows, and lose to
 *  the first. An open press whose line is not held may be either. */
export function holdsDeferral({ lines, standing: { state } }: StorePress<BoardActLine>, drawn: DrawnPress | null): boolean {
  if (drawn === null) return (lines?.[0] ?? null) === null && (state === 'waiting' || state === 'handed' || state === 'unknown');
  return drawn.is !== 'not-applied' && (drawn.line.act === 'defer' || drawn.line.act === 'undefer');
}

/** The act a line is, as the card's buttons name it. */
export function actWord(line: BoardActLine): string {
  switch (line.act) {
    case 'done':
      return W.done;
    case 'decline':
      return W.decline;
    case 'comment':
      return W.comment;
    case 'reopen':
      return W.reopen;
    case 'defer':
      return W.defer;
    case 'undefer':
      return W.moveToOpen;
    case 'dismiss':
      return W.dismiss;
    case 'seen':
      return '';
  }
}

/** The note a line carried, where it carried one. */
export const sentText = (line: BoardActLine | null): string => (line !== null && 'text' in line ? line.text : '');

/** Whether a line carried files. */
export const sentFiles = (line: BoardActLine | null): boolean => line !== null && 'files' in line && line.files !== undefined && line.files.length > 0;
