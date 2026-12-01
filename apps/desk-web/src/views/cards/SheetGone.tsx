// A session's address (`/cards/<machine ref>/s/<engine session id>`, the question sheet's C6.3 V24) whose session the
// member's listings do not name on that machine: it is not on this person's cards, and its questions are answered in its
// terminal. The address carries no secret, so this says nothing of whether the session exists.
import { SHEET_CARDS_WORDS } from '../../cards/sheet-words';

export function SheetGone() {
  const hint = SHEET_CARDS_WORDS.notOnCardsHint;
  return (
    <div className="flex flex-col gap-1" data-testid="sheet-gone">
      <h2 className="m-0 text-ui font-semibold">{SHEET_CARDS_WORDS.notOnCards}</h2>
      <p className="m-0 text-ui-sm text-fg-muted">
        {hint.before}
        <code className="rounded-sm bg-bg-hover px-1 font-mono text-ui-sm">{hint.command}</code>
        {hint.after}
      </p>
    </div>
  );
}
