// What a person has under way about each pull request, kept while the window lives, so a view that is closed and opened
// again, or drawn in another place, has it still: the part looked at, what is written and not yet sent,
// and how the page was left.
import { create } from 'zustand';
import { pullKey, type PullRef } from '@shared/graph/pull-request';
import { pageState } from '../pages/place';

export type Part = 'over' | 'talk' | 'checks' | 'files';
interface PullsState {
  parts: ReadonlyMap<string, Part>; // by the place it is looked at in: a tab's id, or the pull request's key for the page
  drafts: ReadonlyMap<string, string>; // by the pull request, or by it and a thread
  posting: ReadonlySet<string>; // the drafts on their way to GitHub, whichever view sent them
}
export const usePulls = create<PullsState>()(() => ({ parts: new Map(), drafts: new Map(), posting: new Set() }));

/** The page as it was left, in each place it is drawn. `open`: the one beside the list, which in a tab is a tab of its own. */
export interface PageLeft { finished: boolean; search: string; open: PullRef | null }
export const [usePage, usePageHere] = pageState<PageLeft>('pulls', 'page', { finished: false, search: '', open: null }, {
  kept: { keep: ({ finished }) => ({ finished }), read: (stored) => ({ finished: (stored as { finished?: unknown } | null)?.finished === true }) },
});

export const draftKey = (pull: PullRef, thread: string | null = null): string => (thread === null ? pullKey(pull) : `${pullKey(pull)}:${thread}`);
export const showPart = (place: string, part: Part): void => usePulls.setState((s) => ({ parts: new Map(s.parts).set(place, part) }));
export const forgetPart = (place: string): void => usePulls.setState((s) => ({ parts: new Map([...s.parts].filter(([key]) => key !== place)) }));
export function writeDraft(key: string, words: string): void {
  usePulls.setState((s) => {
    const drafts = new Map(s.drafts);
    if (words === '') drafts.delete(key);
    else drafts.set(key, words);
    return { drafts };
  });
}
export function setPosting(key: string, on: boolean): void {
  usePulls.setState((s) => {
    const posting = new Set(s.posting);
    if (on) posting.add(key);
    else posting.delete(key);
    return { posting };
  });
}
export function resetPulls(): void {
  usePulls.setState(usePulls.getInitialState(), true);
  usePage.setState(usePage.getInitialState(), true);
}
