// The transcript harness's automation surface, `window.__maws_harness` (C6 execution document, "Replay stub, synthetic
// fixtures and harness"); Playwright drives the harness through it. Types only, so the e2e project can import them.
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
  seek(seq: number): void; // releases every event before `seq` as one batch (UX wave U3b, landing 2, M11)
  turnId(n: number): string; // the n-th turn's id (1-based, reading order); rows carry it as `data-turn-id`
  expandAll(options?: { cells?: boolean }): Promise<void>; // every turn and group; with `cells`, every cell's detail too
  expandTurn(n: number): Promise<void>;
  scrollToTurn(n: number): Promise<void>;
  // The list brought to a drawn row by its id, at `align`, the way a jump brings it (`scrollToIndex`), with find closed
  // (UX wave U3b, landing 2, step 1c: where the keystroke scene's jump starts from)
  scrollToRow(id: string, align: 'start' | 'center' | 'end'): Promise<void>;
  // The store's jump to a row or a cell (`jumpTo`), made as find makes it (centred, the keyboard left where it is, `turn` its
  // turn when known), with find closed: it opens what holds the target and the list brings it in. The reference for a find
  // jump's cost (UX wave U3b, landing 2, acceptance 26); not awaited, the scene watches the frames after it
  jumpTo(id: string, turn: string | null): void;
  // The list's top inset (`setTopInset`), as the open find bar sets it, with find closed; 0 takes it away. Resolves once
  // painted (UX wave U3b, landing 2: the jump's reference lands in the band find's jump lands in)
  topInset(px: number): Promise<void>;
  // Find's jump made with find closed: the store's `jumpTo` as above, then, once the row is mounted, find's own reveal
  // (`revealMatch` through the list's handle) of the `nth` occurrence of `query` in the row's searched part `scope`, as
  // find's jump reveals its match. Resolves as the reveal ends (three still frames, or the twelve-frame cap: `steady`
  // false), with the range's top each time the reveal read its rectangle; null when the row was never mounted with the range. Folds
  // count as open: it opens none (UX wave U3b, landing 2, acceptance 26's reference for the jump)
  revealFound(found: { target: string; turn: string | null; row: string; scope: string; nth: number; query: string }): Promise<{ placements: number; steady: boolean; tops: number[] } | null>;
  metrics(): HarnessMetrics;
  // The long-transcript window: the fixture as a long session's disk history, opened on its newest window, each older
  // page `delayMs` away (paged.ts); `turns` how many of its `total` turns the open drew
  loadPaged(fixture: string, delayMs: number): Promise<HarnessLoad & { turns: number; total: number }>;
  // A jump to the first text of the fixture's `n`-th turn, as an attention item's mark makes one (the store's
  // `reachMessage`), or to a message in none of its history (`'missing'`); not awaited
  reach(n: number | 'missing'): void;
  rowOfText(n: number): string | null; // the row the n-th turn's first text is drawn in, null while it is not loaded
  // UX wave U1b (Proof 3, ruling A2): the loaded fixture's question calls in reading order, each with the row it is drawn
  // in, its turn (1-based, as `scrollToTurn` counts) and whether the person dismissed it (else it is an asynchronous
  // question left open); and `raise`, which makes an asynchronous one a waiting request of the transcript's session, as a
  // terminal session's bridge raises it (an `async_input` item with its request), drawn by the real request card from then
  // on, and answers the item's id; `lower` takes that item out of the session's list (it no longer waits)
  questions(): HarnessQuestion[];
  raise(call: string): string;
  lower(id: string): void;
  // UX wave U2b (M6, the labelled variant of the mirrored view's measured scene): the loaded session's record lines read
  // the runs of a to-human folds file's text, as MAWS reads the mod's file (`storedRunsOf`), handed to the transcript as
  // its stored summaries; answers how many runs it read, or null for a file not of the contract's shape (no runs). The
  // next load drops them.
  foldsFile(text: string): number | null;
  // UX wave U3b, landing 2 (M11): the page's one transcript opts into the transcript keys as a session pane's does (its
  // controls registered, its arrows between messages), or out again; off until a scene asks, so a scene that never uses
  // them (the measured anchoring scene, read base against landing) mounts the transcript as before
  transcriptKeys(on: boolean): void; // not `keys`: the #panel page's key counts own that name
  // One of the five keys, as the app's handler runs it once it has picked the session pane (`PANE_KEYS`, with the
  // keyboard's argument), on that transcript; throws while it has not opted in. A scene's keys never reach the menu, so
  // a scene stands for the key through this
  key(id: PaneKey): void;
  // The milliseconds of one derivation of the n-th turn with its work open (`expandedTurnRows`, the unit find's first pass
  // derives a turn by), against the store's state of the moment (acceptance 26's budget for one very large turn)
  deriveTurn(n: number): number;
  // The milliseconds of find's one off-screen drawing of a drawn row (`drawnWordsOf` with no mounted row: the row drawn once
  // in a document of its own), made afresh, against the store's row of the moment (acceptance 26's update budget)
  drawnWords(id: string): Promise<number>;
  // The code highlighter's idle warm-up after launch (UX wave U3b, landing 2; the ruling of 2026-12-04), once every
  // language is warm: its steps, the longest, their total ms, and the JS heap in use before and after
  highlightWarm(): Promise<{ steps: number; longestStepMs: number; totalMs: number; heapBefore: number | null; heapAfter: number | null }>;
}

export interface HarnessQuestion {
  call: string;
  row: string;
  turn: number;
  dismissed: boolean;
}
