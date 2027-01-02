// The Dismiss of a row of the overview (docs/doperpowers/specs/2026-12-31-hosted-page-whole-design.md, section 3): it
// takes every open question of the row off the list, each by the sheet's own dismissal. One question takes one press;
// several say how many they are and take a second press, which anything else pressed meanwhile takes back. It stands beside
// the row's link. A row that leaves with the keyboard on it hands the keyboard to the row beside it. What is being sent is
// kept by the row's sheet and not by the button, which another place or group of the list makes anew.
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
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

const sending = new Set<string>(); // by `sheet`
const listeners = new Set<() => void>();
const subscribe = (changed: () => void) => (listeners.add(changed), () => void listeners.delete(changed));
function setSending(sheet: string, on: boolean) {
  if (on) sending.add(sheet);
  else sending.delete(sheet);
  for (const changed of [...listeners]) changed();
}

/** `sheet`: the row's own, its machine's and its session's names together. */
export function RowDismiss({ sheet, dismissal, title, onRefused }: { sheet: string; dismissal: RowDismissal; title: string; onRefused(why: string | null): void }) {
  const button = useRef<HTMLButtonElement>(null);
  const busy = useSyncExternalStore(subscribe, () => sending.has(sheet));
  const [asked, setAsked] = useState<string | null>(null); // the questions a second press dismisses; another's asked since is not among them
  const these = dismissal.ids.join();
  const many = dismissal.ids.length > 1;
  const confirming = asked === these && !busy;
  useLeavesKeyboard(button);
  useEffect(() => {
    if (!confirming) return;
    const elsewhere = (event: PointerEvent) => !button.current?.contains(event.target as Node) && setAsked(null);
    document.addEventListener('pointerdown', elsewhere);
    return () => document.removeEventListener('pointerdown', elsewhere);
  }, [confirming]);
  const press = async () => {
    if (sending.has(sheet)) return;
    onRefused(null);
    if (many && !confirming) return setAsked(these);
    setAsked(null);
    setSending(sheet, true);
    const why = await dismissal.send().catch((error: unknown) => SHEET_WORDS.notSentNote(error instanceof Error ? error.message : String(error)));
    if (why !== null) {
      setSending(sheet, false);
      onRefused(why);
    } else setTimeout(() => setSending(sheet, false), LEAVES_MS);
  };
  const words = busy ? WORDS.dismissing : confirming ? WORDS.dismissAll(dismissal.ids.length) : WORDS.dismiss(dismissal.ids.length);
  return (
    <span className={PLACE}>
      <button
        ref={button}
        type="button"
        aria-label={`${words}: ${title}`}
        aria-disabled={busy || undefined}
        data-sheet-row-dismiss={confirming ? 'confirm' : ''}
        onClick={() => void press()}
        onBlur={() => setAsked(null)}
        onKeyDown={(event: KeyboardEvent) => {
          if (event.key === 'Escape') setAsked(null);
          if (event.key === 'Enter' && event.repeat) event.preventDefault(); // one held down is one press, never the confirmation too
        }}
        className={`${BUTTON} ${confirming ? 'text-danger' : 'text-fg-muted hover:text-fg'} ${confirming || busy ? '' : QUIET}`}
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
