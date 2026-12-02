// UX wave U3b, landing 2 (docs/doperpowers/plans/2026-11-15-ux-wave-U3b-transcript-rows-find.md, decisions 28, 29, 30
// and 33, Interfaces §K, the controller's half): find's controller for one mounted transcript. Given a query it knows
// every match in the loaded session, folded parts included, which one is current, what to open for it and what to
// close after it; it keeps that true while the session streams, and it can walk the older pages.
//
// What it keeps outlives the query and the bar: each turn's rows with its work open (`expandedTurnRows`), by the turn's
// version; each row's parts with their words, a part drawn through a library read once from MAWS's own drawing and kept
// by the row's content; each row's matches for the query of the moment. All of it is filled by one resumable pass
// (`pass.ts`) that starts when the bar opens and runs again, at most every 250 ms, while the session changes; nothing of
// it runs while the bar is closed. A search's states: idle (no bar, or a query under the minimum) → indexing (the pass
// for a query that has no count yet) → ready ⇄ walking (older pages being asked). A new query moves the generation, and
// a pass of an older one stops and drops its count.
import type { Disclosures } from '../context';
import type { PassClock } from './pass';
import type { Row, RowId } from '../../model/rows';
import type { useTranscriptStore } from '../../../stores/transcript';
import type { OlderPagesController } from '../../../lane-a/view/older-pages';
import type { TranscriptListHandle } from '../Transcript';

/** A keystroke's quiet before its query is searched, and the least time between two counts while rows arrive. */
export const QUERY_QUIET_MS = 250;
export const RECOUNT_MS = 250;
/** How often a walk of older pages looks at its pager, which says a failure to no listener. */
export const PAGE_CHECK_MS = 250;
/** Frames a match's row is given to be drawn before the reveal gives up on it. */

export interface FindState {
  open: boolean;
  query: string;
  phase: 'idle' | 'indexing' | 'ready' | 'walking';
  total: number; // matches in what is loaded; every one has a range when its row is drawn by MAWS
  current: number; // 1-based; 0 when total is 0
  earlier: boolean; // the source says older pages remain
}

export interface FindMatch { scope: string; start: number; end: number; current: boolean }

export interface FindController {
  subscribe(listener: () => void): () => void;
  state(): FindState;
  open(): void;
  close(): void; // close keeps the query as the pane's last
  setQuery(query: string): void; // debounced 250 ms inside
  step(direction: -1 | 1): void; // wraps; on a closed bar, opens it on the last query first
  searchEarlier(): void;
  stopEarlier(): void;
  matchesOf(row: RowId): readonly FindMatch[]; // the same array until it changes
}

export interface FindDeps {
  storeKey: string;
  store: Pick<typeof useTranscriptStore, 'getState' | 'subscribe'>;
  disclosures: Disclosures;
  list: () => TranscriptListHandle | null;
  drawn: () => readonly Row[]; // the mount's drawn list, for the first row in view
  mounted: (row: RowId) => Element | null; // the row's element when the virtualiser has it and MAWS draws it
  pages: () => OlderPagesController | null;
  clock: PassClock; // performance.now and a macrotask in the app; stepped by hand in tests
  /** The next frame (the jump scrolls and the row is drawn in it). */
  frame(): Promise<void>;
  /** Brings the current match's range into view through what clips it (M10's `revealMatch`); a clip it opens, it opens
   *  through `open`, so the match holds it and the next one closes it. */
  reveal(range: Range, open: (disclosure: string) => void): Promise<void>;
}

const IDLE: FindState = { open: false, query: '', phase: 'idle', total: 0, current: 0, earlier: false };
const NO_MATCHES: readonly FindMatch[] = [];

export function createFindController(deps: FindDeps): FindController {
  void deps; // tests first: the controller is not built yet
  return {
    subscribe: () => () => {},
    state: () => IDLE,
    open: () => {},
    close: () => {},
    setQuery: () => {},
    step: () => {},
    searchEarlier: () => {},
    stopEarlier: () => {},
    matchesOf: () => NO_MATCHES,
  };
}
