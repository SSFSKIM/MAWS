// How a pull request or a task that a transcript's row names stands now, from what the app holds of it already: a row
// asks for no read of its own (spec 2026-12-23, binding 5), so what nothing on screen keeps read is not said. ./landed-feed.ts
// fills it; the desk's page has none and every row there says only what its call did.
import { create } from 'zustand';
import type { KnownState } from './read';

export interface LandedNow { state: Exclude<KnownState, 'unknown'> | 'on' | 'bad'; words: string }
export interface LandedState {
  pulls: ReadonlyMap<string, LandedNow>; // by `pullKey`
  tasks: ReadonlyMap<string, LandedNow>; // by its number, `t12`
}

export const useLanded = create<LandedState>(() => ({ pulls: new Map(), tasks: new Map() }));
