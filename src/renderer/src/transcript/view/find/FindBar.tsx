// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 32 and 33,
// card 1's place A, Interfaces §K's bar and §L's words): the find bar over a session's transcript, a box at its top right
// with the parts of the in-app browser's bar. Its field reads "Find in session…"; the count shows its numbers and says its
// words to a screen reader, in a slot of its own sized for its widest value, so the field keeps one width while a person
// types and while results arrive; then Previous, Next and Close, each with its key in its tooltip. Under them, while the
// session has older pages not loaded, "Search earlier messages", which reads "Searching earlier messages…" while it asks,
// with the share searched where a machine looks through them; and how a search that found nothing ended.
// Enter and ⇧Enter step (not while an input method composes); Esc, which the pane handles wherever its keyboard is
// (`find-host.tsx`), stops a search of earlier messages, then closes the bar.
// The bar's bottom edge is the list's top inset while it is open, so a match is never brought under it. It is no dialog
// and is not portalled: it stands in the transcript's own top dock, under the pager's line when one shows.
import { useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react';
import { ChevronDownIcon, CloseIcon } from '../../../ui/icons';
import { NamedGlyph } from '../../../ui/glyph';
import { FIND } from '../../model/copy';
import type { TranscriptListHandle } from '../Transcript';
import type { FindController, FindState } from './controller';

export interface FindBarProps {
  controller: FindController;
  /** Bumped by each ⌘F: the bar takes the keyboard when `takeFocus` says it was asked to, and selects its text for a ⌘F. */
  focusRequest: number;
  takeFocus(): 'select' | 'keep' | null;
  list(): TranscriptListHandle | null;
  /** Closes the bar and gives the keyboard back to where it was (the host's). */
  onClose(): void;
}

// What the count shows and says: nothing below the minimum, "Searching…" while the first pass runs, then the numbers
function countOf(state: FindState): { shown: string; spoken: string } {
  if (state.phase === 'idle') return { shown: '', spoken: '' };
  if (state.phase === 'indexing') return { shown: FIND.searching, spoken: FIND.searching };
  return state.total === 0 ? { shown: FIND.noResults, spoken: FIND.noResultsSpoken } : { shown: FIND.results(state.current, state.total), spoken: FIND.resultsSpoken(state.current, state.total) };
}

export function FindBar(props: FindBarProps) {
  const state = useSyncExternalStore(props.controller.subscribe, props.controller.state);
  return state.open ? <OpenBar {...props} state={state} /> : null;
}

function OpenBar({ controller, focusRequest, takeFocus, list, onClose, state }: FindBarProps & { state: FindState }) {
  const root = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  // The field's words are the person's; a query set from outside (⌘G reopening the bar on its last one) replaces them
  const [text, setText] = useState(state.query);
  const [query, setQuery] = useState(state.query);
  if (state.query !== query) {
    setQuery(state.query);
    setText(state.query);
  }

  useLayoutEffect(() => {
    const asked = takeFocus();
    if (asked === null) return;
    field.current?.focus();
    if (asked === 'select') field.current?.select();
  }, [focusRequest, takeFocus]);

  // The list's top inset: from the list's top to the bar's bottom edge, followed as the bar grows a row or the pager's
  // line shows above it
  useLayoutEffect(() => {
    const element = root.current;
    const handle = list();
    if (element === null || handle === null) return;
    const measure = () => handle.setTopInset(Math.max(0, element.getBoundingClientRect().bottom - (handle.scrollElement?.getBoundingClientRect().top ?? 0)));
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(element);
    if (element.parentElement) observer?.observe(element.parentElement);
    return () => {
      observer?.disconnect();
      handle.setTopInset(0);
    };
  }, [list]);

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    controller.step(event.shiftKey ? -1 : 1);
  };

  const count = countOf(state);
  const more = state.earlier && !(state.note !== null && 'none' in state.note && state.note.none === 'earlier');
  const told = count.shown !== count.spoken;
  return (
    // `data-phase`: the search's state as drawn, which a measured scene reads to bound a pass (no style reads it)
    <div ref={root} role="search" aria-label={FIND.label} data-transcript-find="" data-phase={state.phase} className="transcript-find">
      <div className="transcript-find-row">
        <input
          ref={field}
          className="transcript-find-field"
          aria-label={FIND.label}
          placeholder={FIND.label}
          value={text}
          spellCheck={false}
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            controller.setQuery(event.target.value);
          }}
          onKeyDown={onFieldKey}
        />
        <span role="status" className="transcript-find-count" data-widest={FIND.widest} data-searching={FIND.searching}>
          <span aria-hidden={told ? true : undefined}>{count.shown}</span>
          {told && <span className="sr-only">{count.spoken}</span>}
        </span>
        <NamedGlyph label={FIND.previous} tip={FIND.previousTip} onClick={() => controller.step(-1)}>
          <ChevronDownIcon className="size-4 rotate-180" />
        </NamedGlyph>
        <NamedGlyph label={FIND.next} tip={FIND.nextTip} onClick={() => controller.step(1)}>
          <ChevronDownIcon className="size-4" />
        </NamedGlyph>
        <NamedGlyph label={FIND.close} tip={FIND.closeTip} onClick={onClose}>
          <CloseIcon className="size-4" />
        </NamedGlyph>
      </div>
      {state.phase === 'walking' ? (
        <div className="transcript-find-more">
          <span className="transcript-find-searching">{state.direction === 'earlier' ? FIND.searchingEarlier : FIND.searchingLater}</span>
          {state.share !== null && <span className="transcript-find-share">{FIND.searched(state.share)}</span>}
        </div>
      ) : state.phase === 'ready' && (more || state.note !== null) ? (
        <div className="transcript-find-more">
          {state.note !== null && <span className="transcript-find-searching" role="status">{'away' in state.note ? FIND.away(state.note.away) : state.note.none === 'earlier' ? FIND.noneEarlier : FIND.noneLater}</span>}
          {more && (
            <button
              type="button"
              className="transcript-find-earlier"
              onClick={() => {
                // the words take the button's place: the keyboard goes to the field, where Esc still reaches the bar
                field.current?.focus();
                controller.searchEarlier();
              }}
            >
              {FIND.earlier}
            </button>
          )}
        </div>
      ) : null}
    </div>
  );
}
