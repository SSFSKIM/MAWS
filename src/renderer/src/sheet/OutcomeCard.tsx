// An outcome a session accepted and has not delivered yet (the composite's §4.3, "Accepted"; frame 2): read-only, on the
// column's ground, in the receipt's shape, `q4 Clash rule → Keep the earlier sailing`. It leaves when delivered. A
// dismissal is delivered to nobody from the set's version 8 on, so it has no card and goes straight to the previous
// questions; one is drawn here only from a record in which an earlier sminos left it pending. The
// question sheet's C6.1 (N16, Y2): one a remote view sent as too large to show is its header and the sentence that says
// so, with no answer. The question sheet's C8 (N4, N23): under its receipt, an outcome held at a keeper change says that
// it was accepted before the move and is delivered once it is known not to have arrived; one the fallback marked not
// delivered says so, in a subagent's words where it had been one's. Neither reads "not delivered yet". A remote view's
// stub keeps that disposition (H17), so a too-large outcome says it under the sentence that says it is too large.
import type { SheetClosed, SheetOutcome } from '@shared/sheet/model';
import { drawnReceipt, outcomeReceiptCut, receiptOf } from '@shared/sheet/words';
import { SHEET_WORDS } from './copy';

export interface OutcomeCardProps {
  outcome: SheetOutcome;
  tooLarge?: boolean; // a remote view's stub: its header alone
}

export function OutcomeCard({ outcome, tooLarge = false }: OutcomeCardProps) {
  if (tooLarge) {
    const [moved, said] = movedOf(outcome);
    return (
      <div data-sheet-outcome={outcome.id} data-sheet-too-large="" data-sheet-moved={moved} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border px-3 py-2 text-fg">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <span className="shrink-0 text-ui-sm text-fg-faint tabular-nums">{outcome.id}</span>
          {outcome.question.header && <span className="transcript-question-label shrink-0">{outcome.question.header}</span>}
        </div>
        <p className="m-0 text-fg-muted">{SHEET_WORDS.tooLarge}</p>
        {moved !== undefined && <p className="m-0 text-fg-muted">{said}</p>}
      </div>
    );
  }
  const receipt =
    outcome.kind === 'answer' ? drawnReceipt(receiptOf(outcome.picks, outcome.text), outcomeReceiptCut(outcome)) : SHEET_WORDS.dismissed;
  const [moved, said] = movedOf(outcome);
  return (
    <div data-sheet-outcome={outcome.id} data-sheet-moved={moved} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border px-3 py-2 text-fg">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="shrink-0 text-ui-sm text-fg-faint tabular-nums">{outcome.id}</span>
        {outcome.question.header && <span className="transcript-question-label shrink-0">{outcome.question.header}</span>}
        <span aria-hidden="true" className="transcript-question-arrow shrink-0">
          →
        </span>
        <span className="transcript-question-answer min-w-0 flex-1">{receipt}</span>
      </div>
      <p className="m-0 text-fg-muted">{said}</p>
    </div>
  );
}

// C8: what a moved conversation made of the outcome (the card's `data-sheet-moved`), and the sentence under its receipt
function movedOf(outcome: SheetOutcome): [string | undefined, string] {
  if (outcome.notDelivered !== undefined) return outcome.notDelivered.sent === true ? ['not-delivered-sent', SHEET_WORDS.moved.notDeliveredSent] : ['not-delivered', SHEET_WORDS.moved.notDelivered];
  if (outcome.seam !== undefined) return ['held', SHEET_WORDS.moved.held];
  return [undefined, SHEET_WORDS.accepted];
}

/**
 * C8 (N23): a question the fallback withdrew (its closed entry's `reason` is `moved`): read-only, its id and header and
 * the sentence that says the conversation moved to another session. The record keeps it for its life.
 */
export function WithdrawnCard({ id, entry }: { id: string; entry: SheetClosed }) {
  return (
    <div data-sheet-withdrawn={id} className="flex min-w-0 flex-col gap-0.5 rounded-md border border-border px-3 py-2 text-fg">
      <div className="flex min-w-0 items-baseline gap-1.5">
        <span className="shrink-0 text-ui-sm text-fg-faint tabular-nums">{id}</span>
        {entry.header && <span className="transcript-question-label shrink-0">{entry.header}</span>}
      </div>
      <p className="m-0 text-fg-muted">{SHEET_WORDS.moved.withdrawn}</p>
    </div>
  );
}

/** C8: the questions a record's fallback withdrew, in the record's order. */
export const movedAway = (closed: Record<string, SheetClosed>): [string, SheetClosed][] =>
  Object.entries(closed).filter(([, entry]) => entry.how === 'withdrawn' && entry.reason === 'moved');
