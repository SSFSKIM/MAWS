// The parts every card of a session shares (docs/doperpowers/specs/2026-12-23-right-sidebar-design.md; mockups/right-panel.html):
// the frame with its one-line heading, a row, a row's mark, the quiet button that tells how many more there are, and what
// the person has folded or opened this run. A heading that folds is a button; one that does not is text. Whatever it
// says at its right is part of its name, so a folded card still tells what it holds.
import { useId, useState, type ReactNode } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { AttentionSymbol } from '../../ui/AttentionSymbol';
import { Mark } from '../../ui/Mark';
import { SPINNER } from '../../ui/spinner';
import { SUMMARY_COPY } from '../copy';

const HEAD = 'flex h-7 w-full min-w-0 items-center gap-2 rounded-md px-1.5 text-left text-ui-sm text-fg-muted';
export const FOCUS = 'outline-accent focus-visible:outline-2 focus-visible:-outline-offset-2';
export const ROW = `flex min-h-[29px] w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-[3px] text-left text-ui`;
export const SMALL_BUTTON = `h-[26px] shrink-0 rounded-md border border-border-strong bg-bg-raised px-2.5 text-ui-sm text-fg outline-accent hover:bg-bg-hover focus-visible:outline-2`;

export interface CardFrameProps {
  title: string;
  right?: ReactNode; // what it holds, in a few words
  fold?: { open: boolean; onToggle(): void; onAll?(): void } | null; // null: it does not fold; `onAll`: the heading's ⌥-click
  control?: ReactNode; // a button of the card's own, at the heading's end
  onInside?: (inside: boolean) => void; // the pointer is in the card
  children?: ReactNode; // drawn while it is open
  hidden?: boolean;
}

export function CardFrame({ title, right = null, fold = null, control = null, onInside, children, hidden }: CardFrameProps) {
  const contentId = useId();
  const open = fold === null || fold.open;
  const words = (
    <>
      <span className="shrink-0 font-semibold">{title}</span>
      {fold !== null && <Chevron open={fold.open} />}
      {right !== null && right !== undefined && <span data-part="right" className="ml-auto min-w-0 truncate font-normal tabular-nums">{right}</span>}
    </>
  );
  return (
    <section
      aria-label={title}
      hidden={hidden}
      {...(onInside && {
        onPointerEnter: () => onInside(true),
        onPointerLeave: () => onInside(false),
      })}
      className="shrink-0 border-b border-border px-1 pt-1 pb-1.5 text-ui text-fg last:border-b-0"
    >
      <h3 className="m-0 flex min-w-0 items-center">
        {fold === null ? (
          <span className={HEAD}>{words}</span>
        ) : (
          <button type="button" aria-expanded={fold.open} aria-controls={fold.open ? contentId : undefined} onClick={(event) => (event.altKey && fold.onAll ? fold.onAll() : fold.onToggle())} className={`${HEAD} ${FOCUS} hover:bg-bg-hover hover:text-fg`}>
            {words}
          </button>
        )}
        {control}
      </h3>
      {open && children != null && (
        <div id={contentId} className="flex min-w-0 flex-col">
          {children}
        </div>
      )}
    </section>
  );
}

export function Chevron({ open, className = 'size-[11px]' }: { open: boolean; className?: string }) {
  return (
    <Mark className={`${className} opacity-70 motion-safe:transition-transform motion-safe:duration-150 ${open ? 'rotate-90' : ''}`}>
      <path d="m7.7 5.1 4.8 4.9-4.8 4.9" strokeWidth="2" />
    </Mark>
  );
}

/** The quiet line under rows: how many more there are, or how many ended. */
export function MoreButton({ children, expanded, label, onClick }: { children: ReactNode; expanded?: boolean; label?: string; onClick(): void }) {
  return (
    <button type="button" aria-expanded={expanded} aria-label={label} onClick={onClick} className={`flex min-h-6 max-w-full items-center self-start rounded-md pr-2 pl-[29px] text-left text-ui-sm text-fg-muted ${FOCUS} hover:text-fg`}>
      {children}
    </button>
  );
}

export type RunState = 'running' | 'waiting' | 'done' | 'failed' | 'stopped' | 'rest';
const WORD: Record<RunState, string> = { running: 'Running', waiting: 'Waiting for you', done: 'Finished', failed: 'Failed', stopped: 'Stopped', rest: 'At rest' };
/** How a session, an agent or a command stands, as a mark of one size: a ring that turns, a half disc, a check, a cross. */
export function RunMark({ state, tone, named = true }: { state: RunState; tone?: string; named?: boolean }) {
  const name = named ? ({ role: 'img', 'aria-label': WORD[state] } as const) : ({ 'aria-hidden': true } as const);
  return (
    <span {...name} data-run-mark={state} className={`grid size-[15px] shrink-0 place-items-center leading-[15px] ${tone ?? TONE[state]}`}>
      {state === 'running' ? (
        <span className={`${SPINNER} size-2.5!`} />
      ) : state === 'stopped' || state === 'rest' ? (
        <span className={`size-[7px] ${state === 'rest' ? 'rounded-full border border-border-strong' : 'rounded-[2px] bg-border-strong'}`} />
      ) : (
        <AttentionSymbol char={state === 'waiting' ? '◐' : state === 'done' ? '✓' : '✕'} className="size-3" />
      )}
    </span>
  );
}
const TONE: Record<RunState, string> = { running: 'text-accent', waiting: 'text-warning', done: 'text-success', failed: 'text-danger', stopped: 'text-fg-muted', rest: 'text-fg-muted' };

// ---- what the person folded or opened, for this run ----------------------------------------------------------------

interface CardChoices {
  open: ReadonlyMap<string, boolean>;
  choose(session: AppSessionId, what: string, open: boolean): void;
}
/** Their own choice of a fold in a session's cards, kept while the app runs, so a session comes back as it was left. */
export const useCardChoices = create<CardChoices>()((set, get) => ({
  open: new Map(),
  choose: (session, what, open) => set({ open: new Map(get().open).set(`${session}\n${what}`, open) }),
}));
export function useCardChoice(session: AppSessionId, what: string, otherwise: boolean): { open: boolean; onToggle(): void } {
  const open = useCardChoices((s) => s.open.get(`${session}\n${what}`)) ?? otherwise;
  return { open, onToggle: () => useCardChoices.getState().choose(session, what, !open) };
}

/** `value` as it is, or, while `held`, as it was when the hold began: a card does not move what the pointer is on. */
export function useHeldWhile<T>(value: T, held: boolean): T {
  const [kept, setKept] = useState(value);
  if (!held && !Object.is(kept, value)) setKept(value);
  return held ? kept : value;
}

/** A card's counts, joined as its heading says them, each in its tone; those of none are left out. */
export function Counts({ parts }: { parts: readonly { n: number; words: string; tone?: string }[] }) {
  const some = parts.filter(({ n }) => n > 0);
  return some.map(({ n, words, tone }, i) => (
    <span key={words} className={tone}>
      {i > 0 && <span className="text-fg-muted"> · </span>}
      {SUMMARY_COPY.count(n, words)}
    </span>
  ));
}
