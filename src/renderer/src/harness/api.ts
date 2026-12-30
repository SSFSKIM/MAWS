// The transcript harness's automation surface, `window.__maws_harness` (C6 execution document, "Replay stub, synthetic
// fixtures and harness"); Playwright drives the harness through it. Types only, so the e2e project can import them.
import type { PlaceGone } from '@shared/graph/history-place';
import type { PaneKey } from '../transcript/view/pane-controls';

export interface HarnessMetrics {
  frameIntervals: number[]; // requestAnimationFrame intervals (ms) since the last play()
  longTasks: { start: number; duration: number }[]; // PerformanceObserver 'longtask' entries since the last play()
  rows: number; // rows in the list
  domRows: number; // row elements in the DOM
  deriveMs: number; // the last derivation of the row list
  lastBatchMs: number; // applying the last released batch
  batches: number; // batches applied since load
  following: boolean;
}

export interface HarnessLoad {
  ms: number; // from the call until the list has painted
  rows: number;
  events: number;
}

export interface HarnessApi {
  load(fixture: string): Promise<HarnessLoad>;
  play(speed?: number): void;
  pause(): void;
  step(): void; // releases the next event, one batch
  turnId(n: number): string; // the n-th turn's id (1-based, reading order); rows carry it as `data-turn-id`
  expandAll(options?: { cells?: boolean }): Promise<void>; // every turn and group; with `cells`, every cell's detail too
  expandTurn(n: number): Promise<void>;
  scrollToTurn(n: number): Promise<void>;
  metrics(): HarnessMetrics;
  // The long-transcript window: the fixture as a long session's disk history, opened on its newest window, each older
  // page `delayMs` away (paged.ts); `turns` how many of its `total` turns the open drew
  loadPaged(fixture: string, delayMs: number): Promise<HarnessLoad & { turns: number; total: number }>;
  // The one way to a place (RW10), to the first text of the fixture's `n`-th turn, as an attention item's mark makes one, or
  // to a message in none of its history (`'missing'`), or to the last one `places` wrote (`'written'`); not awaited. The page's machine is an older peer, whose present is
  // walked back, until `places`. `words`: said in it, to be marked
  reach(n: number | 'missing' | 'written', words?: string): void;
  // RW10 P2 and P6, after `places`: to the n-th turn's first text in the conversation the session was in before it started
  // over, which is the fixture again and has ended; and to the same place from outside any session, which is read in a tab
  // of its own, drawn in the transcript's stead while it is open. `of: 'nobody'`: in one that isn't the reader's
  reachEarlier(n: number): void;
  readEarlier(n: number, of?: 'nobody'): void;
  rowOfText(n: number): string | null; // the row the n-th turn's first text is drawn in, null while it is not loaded
  // RW10: from the first call on, the session shown is in a conversation its machine serves places of (harness/places.ts),
  // and the transcript stands in what a tab wraps it in; each call then changes what is so there
  places(state?: PlaceState): Promise<void>;
  // UX wave U1b (Proof 3, ruling A2): the loaded fixture's question calls in reading order, each with the row it is drawn
  // in, its turn (1-based, as `scrollToTurn` counts) and whether the person dismissed it (else it is an asynchronous
  // question left open); and `raise`, which makes an asynchronous one a waiting request of the transcript's session, as a
  // terminal session's bridge raises it (an `async_input` item with its request), drawn by the real request card from then
  // on, and answers the item's id
  questions(): HarnessQuestion[];
  raise(call: string): string;
  // UX wave U3b, landing 2 (M11): the page's one transcript opts into the transcript keys as a session pane's does (its
  // controls registered, its arrows between messages), or out again; off until a scene asks, so a scene that never uses
  // them mounts the transcript without them
  transcriptKeys(on: boolean): void; // not `keys`: the #panel page's key counts own that name
  // One of the five keys, as the app's handler runs it once it has picked the session pane (`PANE_KEYS`, with the
  // keyboard's argument), on that transcript; throws while it has not opted in. A scene's keys never reach the menu, so
  // a scene stands for the key through this
  key(id: PaneKey): void;
}

export interface PlaceState {
  picture?: number; // one prompt in the next answer has an omitted picture, its size in bytes
  /** What the next asks get, one each, before the conversation's own answer. */
  answers?: (PlaceGone['why'] | 'unavailable' | { reading: number })[];
  up?: boolean; // whether the machine answers at all
  ended?: { at: string; title: string } | null;
  /** A turn written now: in the session, which hears it, or in the conversation's record alone. */
  wrote?: { words: string; heard: boolean };
  waits?: boolean; // a question of the session's
  /** Words said at the end of a turn's first text, or thought before it, in every conversation kept. */
  planted?: { turn: number; words: string; thought?: boolean }[];
  /** How far one ask to find looks (in events) and how long it takes; whether the machine looks at all, and serves places. */
  finds?: { step?: number; delayMs?: number; served?: boolean };
  served?: boolean;
  /** Whether the session's earlier conversation is listed on another machine by now, and this one has nothing of it. */
  moved?: boolean;
}

export interface HarnessQuestion {
  call: string;
  row: string;
  turn: number;
  dismissed: boolean;
}
