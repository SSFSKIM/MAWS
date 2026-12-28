// The sheet by the keyboard (docs/doperpowers/specs/2026-12-27-fleet-page-design.md, "Questions"): ↑ ↓ go over a
// question's choices, ↩ picks the one with the keyboard, ← → go to the previous and the next question, ⌘↩ sends. They are
// the keys of the region a sheet is drawn in, `useSheetKeys`'s root, whoever draws it, and only while the keyboard is in
// it. The choice with the keyboard is the one with the focus, so there is no second cursor beside it.
//
// They are taken in the capture phase, before the choices' own: a radio group picks as its arrows move, and here nothing is
// picked but by ↩ (or Space, or a press). A field keeps every key but ⌘↩ and Esc, which leaves it for its question; an
// input method, a menu or dialog drawn in a portal, a preview, a player and the previous questions keep all of theirs. A
// framed preview's keys never come here. In a card with keys of its own (`data-own-keys`) only ← → are the sheet's.
//
// `SheetRound`: the sheet is one of several gone through in turn, and what is past its ends is the surface's.
import { useEffect, useRef, type FocusEvent, type KeyboardEvent, type RefObject } from 'react';
import { SHEET_WORDS } from './copy';

export interface SheetRound {
  enter: 'first' | 'last' | null; // the keyboard is to come to this question of the sheet, once it is drawn; null: it is left where it is
  onEntered(): void;
  onPast(by: 1 | -1): void; // over the sheet's end
  onSent(): void; // a Send made here is on its way
}

const STEPS = '[data-sheet-question], [data-ask-question], [data-sheet-step]'; // `data-sheet-step`: a card of a surface's own beside the questions
const OURS = ':not(:disabled):not([data-own-keys] *)';
const CHOICES = `:is([role="radio"], [role="checkbox"])${OURS}`;
const OWN_KEYS = '[data-sheet-previous], [data-sheet-preview], video, audio, select, input';

const allIn = <T extends HTMLElement>(root: HTMLElement, selector: string): T[] => [...root.querySelectorAll<T>(selector)];
/** Where the keyboard comes to in a question: its picked choice, else its first; in a card of the surface's own, its act; with neither, itself. */
const entryOf = (step: HTMLElement): HTMLElement => {
  const choices = allIn(step, CHOICES);
  return choices.find((choice) => choice.dataset.state === 'checked') ?? choices[0] ?? step.querySelector<HTMLElement>('[data-sheet-entry]') ?? step;
};
function bring(step: HTMLElement, to: HTMLElement): void {
  to.focus({ preventScroll: true });
  step.scrollIntoView?.({ block: 'nearest' });
  if (to !== step) to.scrollIntoView?.({ block: 'nearest' });
}
/** Another question comes: at its start, however long it is, so it is read before it is answered. Where its choices are out of sight then, the keyboard is on the question, and ↓ or ↩ goes to them. */
function goTo(step: HTMLElement): void {
  const room = (step.closest('[data-sheet-scroll]') ?? document.documentElement).getBoundingClientRect();
  step.scrollIntoView?.({ block: step.getBoundingClientRect().height > room.height ? 'start' : 'nearest' });
  const entry = entryOf(step);
  const { top, bottom } = entry.getBoundingClientRect();
  (top >= room.top && bottom <= room.bottom ? entry : step).focus({ preventScroll: true });
}

/** What the region's element is given. `onSend`: the sheet's Send, which says whether it sent anything; null, a region of cards that each send their own. */
export function useSheetKeys(root: RefObject<HTMLElement | null>, { onSend, round = null }: { onSend: (() => boolean) | null; round?: SheetRound | null }) {
  const last = useRef<{ step: HTMLElement; at: number } | null>(null); // the question the keyboard was in last, and its place
  const held = useRef(false); // the keyboard is here, or was when the element that had it went
  const pointed = useRef(false); // the person's last act here was the pointer's

  useEffect(() => {
    const here = root.current;
    if (here === null) return;
    if (round !== null && round.enter !== null) {
      const step = allIn(here, STEPS).at(round.enter === 'first' ? 0 : -1);
      if (step === undefined) here.focus({ preventScroll: true });
      else goTo(step);
      round.onEntered();
      return;
    }
    // an answer that went, a question dismissed: the keyboard goes on from the question that stands there now
    const active = document.activeElement;
    if (!held.current || (active !== null && active !== document.body && !active.matches(':disabled'))) return;
    const { step, at } = last.current ?? { step: null, at: 0 };
    const steps = allIn(here, STEPS);
    const next = step?.isConnected === true ? step : (steps[at] ?? steps.at(-1));
    (next === undefined || pointed.current ? here : entryOf(next)).focus({ preventScroll: true });
  });

  const onKeyDownCapture = (event: KeyboardEvent<HTMLElement>) => {
    const { target, key, nativeEvent } = event;
    const here = root.current;
    pointed.current = false;
    if (here === null || !(target instanceof HTMLElement) || !here.contains(target) || event.defaultPrevented || nativeEvent.isComposing || nativeEvent.keyCode === 229) return;
    const take = () => {
      event.preventDefault();
      event.stopPropagation(); // from the choices, whose arrows pick, and from whatever lists this region
    };
    const step = target.closest<HTMLElement>(STEPS);
    if (target.closest('[data-own-keys]') !== null && ((key !== 'ArrowLeft' && key !== 'ArrowRight') || target.matches('[role="radio"], [role="tab"], [role="slider"]'))) return;

    if (key === 'Enter' && (event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey) {
      take();
      if (event.repeat) return;
      const ask = target.closest('[data-ask]') ?? (onSend === null ? here.querySelector('[data-ask]') : null); // it takes its answer by itself
      if (ask !== null) ask.querySelector<HTMLElement>('[data-ask-send]')?.click();
      else if (onSend?.() === true && step !== null) step.focus({ preventScroll: true }); // the field is about to close
      return;
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
    if (target instanceof HTMLTextAreaElement || target.isContentEditable) {
      if (key !== 'Escape' || step === null) return;
      take();
      return step.focus({ preventScroll: true });
    }
    if (target.closest(OWN_KEYS) !== null) return;

    const steps = allIn(here, STEPS);
    const was = last.current?.step.isConnected === true ? last.current.step : null;
    if (key === 'ArrowDown' || key === 'ArrowUp') {
      const at = step ?? was ?? steps[0];
      const choices = at === undefined ? [] : allIn(at, CHOICES);
      if (at === undefined || choices.length === 0) return; // the arrows scroll, as anywhere
      take();
      const from = choices.indexOf(target.closest<HTMLElement>(CHOICES) ?? target);
      bring(at, from === -1 ? entryOf(at) : choices[(from + (key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length]!);
    } else if (key === 'ArrowRight' || key === 'ArrowLeft') {
      const by = key === 'ArrowRight' ? 1 : -1;
      const at = step ?? was;
      const next = at === null ? steps.at(by === 1 ? 0 : -1) : steps[steps.indexOf(at) + by];
      take();
      if (next !== undefined) goTo(next);
      else round?.onPast(by);
    } else if (key === 'Enter') {
      const choice = target.closest<HTMLElement>(CHOICES);
      if (choice !== null) {
        take();
        if (!event.repeat) choice.click();
      } else if (target === step) {
        const entry = entryOf(step);
        const to = entry === step ? step.querySelector<HTMLElement>(`textarea${OURS}`) : entry; // a question with no choices is answered in its field
        if (to === null) return;
        take();
        bring(step, to);
      }
    }
  };

  return {
    tabIndex: -1, // a press on nothing in it brings the keyboard here
    onKeyDownCapture,
    onPointerDownCapture: () => void (pointed.current = true),
    onFocusCapture: () => {
      const here = root.current;
      const step = document.activeElement?.closest<HTMLElement>(STEPS) ?? null;
      if (here === null || !here.contains(document.activeElement)) return;
      held.current = true;
      if (step !== null && here.contains(step)) last.current = { step, at: allIn(here, STEPS).indexOf(step) };
    },
    // an element that goes says nothing, and one that can have it no more, or a window left, is no going elsewhere
    onBlurCapture: ({ target, relatedTarget }: FocusEvent<HTMLElement>) => {
      if (relatedTarget !== null || (document.hasFocus() && target.isConnected && !target.matches(':disabled'))) held.current = false;
    },
  };
}

const Key = ({ children }: { children: string }) => <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-border-strong px-1 font-ui text-[11px] leading-none text-fg-muted">{children}</kbd>;

/** The keys, at the sheet's foot: where there is a keyboard, and room beside Send. */
export function SheetKeysHint() {
  const W = SHEET_WORDS.keys;
  return (
    <p data-sheet-keys="" className="m-0 mr-auto hidden min-w-0 items-center gap-3 text-ui-sm whitespace-nowrap text-fg-faint @min-[460px]/foot:flex pointer-coarse:hidden">
      <span className="flex items-center gap-1"><Key>↑</Key><Key>↓</Key> {W.choose}</span>
      <span className="flex items-center gap-1"><Key>↩</Key> {W.pick}</span>
      <span className="flex items-center gap-1"><Key>←</Key><Key>→</Key> {W.question}</span>
      <span className="flex items-center gap-1"><Key>⌘↩</Key> {W.send}</span>
    </p>
  );
}
