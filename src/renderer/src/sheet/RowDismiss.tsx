// The Dismiss of a row of the overview (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 3): it
// takes every open question of the row off the list, each by the sheet's own dismissal. One question takes one press;
// several say how many they are and take a second press, which anything else pressed meanwhile takes back. It stands beside
// the row's link. A row that leaves with the keyboard on it hands the keyboard to the row beside it.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { SHEET_WORDS } from './copy';

/** What a surface gives a row it can dismiss. */
export interface RowDismissal {
  ids: readonly string[]; // the row's open questions
  send(): Promise<string | null>; // dismisses them, as they stand drawn; null once sent, else what the row says instead
}

const WORDS = SHEET_WORDS.overview;
const LEAVES_MS = 5_000; // how long a row whose dismissal was sent is waited for to go
const PLACE = 'flex shrink-0 items-center justify-end @min-[520px]:w-26'; // wide, one width whatever it says, so the ages beside it stay in one line
const BUTTON = 'rounded-sm px-2 py-1 text-ui-sm whitespace-nowrap outline-accent hover:bg-bg-hover focus-visible:outline-2 pointer-coarse:min-h-11 pointer-coarse:px-3';
// on a wide window a pointer that hovers finds it on its row, and the keyboard on its way there
const QUIET = '@min-[520px]:pointer-fine:opacity-0 @min-[520px]:pointer-fine:group-hover:opacity-100 @min-[520px]:pointer-fine:group-has-[:focus-visible]:opacity-100';

export function RowDismiss({ dismissal, title, onRefused }: { dismissal: RowDismissal; title: string; onRefused(why: string | null): void }) {
  const button = useRef<HTMLButtonElement>(null);
  const [sending, setSending] = useState(false);
  const [asked, setAsked] = useState<string | null>(null); // the questions a second press dismisses; another's asked since is not among them
  const these = dismissal.ids.join();
  const many = dismissal.ids.length > 1;
  const confirming = asked === these && !sending;
  useLeavesKeyboard(button);
  useEffect(() => {
    if (!confirming) return;
    const elsewhere = (event: PointerEvent) => !button.current?.contains(event.target as Node) && setAsked(null);
    document.addEventListener('pointerdown', elsewhere);
    return () => document.removeEventListener('pointerdown', elsewhere);
  }, [confirming]);
  const press = async () => {
    if (sending) return;
    onRefused(null);
    if (many && !confirming) return setAsked(these);
    setAsked(null);
    setSending(true);
    const why = await dismissal.send().catch((error: unknown) => SHEET_WORDS.notSentNote(error instanceof Error ? error.message : String(error)));
    if (why !== null) {
      setSending(false);
      onRefused(why);
    } else setTimeout(() => setSending(false), LEAVES_MS);
  };
  const words = sending ? WORDS.dismissing : confirming ? WORDS.dismissAll(dismissal.ids.length) : WORDS.dismiss(dismissal.ids.length);
  return (
    <span className={PLACE}>
      <button
        ref={button}
        type="button"
        aria-label={`${words}: ${title}`}
        aria-disabled={sending || undefined}
        data-sheet-row-dismiss={confirming ? 'confirm' : ''}
        onClick={() => void press()}
        onBlur={() => setAsked(null)}
        onKeyDown={(event: KeyboardEvent) => event.key === 'Escape' && setAsked(null)}
        className={`${BUTTON} ${confirming ? 'text-danger' : 'text-fg-muted hover:text-fg'} ${confirming || sending ? '' : QUIET}`}
      >
        {words}
      </button>
    </span>
  );
}

function useLeavesKeyboard(button: { readonly current: HTMLButtonElement | null }) {
  useLayoutEffect(() => {
    const own = button.current;
    return () => {
      if (own === null || document.activeElement !== own) return;
      const row = own.closest('li');
      (row?.nextElementSibling ?? row?.previousElementSibling)?.querySelector<HTMLElement>('a, button')?.focus();
    };
  }, [button]);
}
