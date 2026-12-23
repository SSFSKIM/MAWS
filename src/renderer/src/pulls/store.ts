// What a person has under way about each pull request, kept while the window lives, so a view that is closed and opened
// again, or drawn in another place, has it still: the part looked at, what is written and not yet sent,
// and how the page was left.
import { create } from 'zustand';
import { pullKey, type PullRef } from '@shared/graph/pull-request';

export type Part = 'over' | 'talk' | 'checks' | 'files';
interface PullsState {
  parts: ReadonlyMap<string, Part>; // by the place it is looked at in: a tab's id, or the pull request's key for the page
  drafts: ReadonlyMap<string, string>; // by the pull request, or by it and a thread
  posting: ReadonlySet<string>; // the drafts on their way to GitHub, whichever view sent them
  page: { finished: boolean; search: string; open: PullRef | null }; // the page as it was left
}
export const usePulls = create<PullsState>()(() => ({ parts: new Map(), drafts: new Map(), posting: new Set(), page: { finished: false, search: '', open: null } }));
export const setPage = (patch: Partial<PullsState['page']>): void => usePulls.setState((s) => ({ page: { ...s.page, ...patch } }));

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
export const resetPulls = (): void => usePulls.setState(usePulls.getInitialState(), true);
