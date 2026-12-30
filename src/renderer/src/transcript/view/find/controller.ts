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
// for a query that has no count yet) → ready ⇄ walking (older pages being asked). A keystroke moves the generation: the
// old query's pass stops and drops its count, and its jump reveals nothing, before the quiet ends.
import { blockedCallsOf } from '../../model/blocked-list';
import { expandedTurnRows } from '../../model/derive';
import { BREAK, findPartsOf, fold, matchesInSlices, searchable, type CallLineOf, type FindPart } from '../../model/find';
import type { TranscriptState } from '../../model/reduce';
import type { CellId, Row, RowId, TurnId } from '../../model/rows';
import { selectWaitingByCall, useAttention } from '../../../stores/attention';
import type { TranscriptEntry, useTranscriptStore } from '../../../stores/transcript';
import type { OlderPagesController } from '../../../lane-a/view/older-pages';
import { sessionOfStoreKey, type Disclosures } from '../context';
import type { FindBeyond, FindDirection } from '../find-beyond';
import type { TranscriptListHandle } from '../Transcript';
import { runPass, type PassClock } from './pass';
import { rangesIn, scopeIn } from './scope';
import { callLineOf, drawnWordsOf } from './words';
import { holdFindBusy } from '../markdown/find-busy'; // UX wave U3b, landing 2 (the ruling of 2026-12-04)

/** A keystroke's quiet before its query is searched, and the least time between two counts while rows arrive. */
export const QUERY_QUIET_MS = 250;
export const RECOUNT_MS = 250;
/** How often a walk of older pages looks at its pager, which says a failure to no listener. */
export const PAGE_CHECK_MS = 250;
/** Frames a match's row is given to be drawn before the reveal gives up on it. */
const REVEAL_FRAMES = 3;
/** About how many characters of kept words one unit of a keystroke's scan reads: a part longer than this (a paste of
 *  100,000 characters) is scanned in slices, between which the pass may yield (decision 29; the panel's scalpel-4#1). */
export const SCAN_SLICE = 4096;

export interface FindState {
  open: boolean;
  query: string;
  phase: 'idle' | 'indexing' | 'ready' | 'walking';
  total: number; // matches in what is loaded; every one has a range when its row is drawn by MAWS
  current: number; // 1-based; 0 when total is 0
  earlier: boolean; // the source says older pages remain
  direction: FindDirection; // of `walking`
  share: number | null; // of the conversation searched so far, while a machine looks through it
  note: { none: FindDirection } | { away: string } | null; // how the last search past what is loaded ended, until the next move
}

/** One match as the marks read it. `closed` is there for a report head whose closed drawing find has read (a match in it
 *  was current): the match's place among the matches that drawing shows, null where it does not show it. While the head
 *  is closed, its drawing's ranges are those matches alone. */
export interface FindMatch { scope: string; start: number; end: number; current: boolean; closed?: number | null }

export interface FindController {
  subscribe(listener: () => void): () => void;
  state(): FindState;
  open(): void;
  close(): void; // close keeps the query as the pane's last
  setQuery(query: string): void; // debounced 250 ms inside
  step(direction: -1 | 1): void; // wraps; on a closed bar, opens it on the last query first
  arrive(query: string, at: { row: RowId; scope: string; nth: number }): void; // a search from another transcript came to this match
  searchEarlier(): void;
  stopEarlier(): void;
  matchesOf(row: RowId): readonly FindMatch[]; // the same array until it changes
  queueChanged(): void; // the mount's queue changed which stored rows it draws (`FindDeps.queueOnly`): count again
  setShown(shown: boolean): void; // the pane is shown or hidden (`useShown`); shown again, a jump made while hidden is revealed once more
}

/** A paged transcript's pager, as find reads it: lane A's plane transcript tells its listeners of each change; a MAWS
 *  source's pager, which no one can listen to, is looked at while a page is on its way. */
export interface FindPages extends OlderPagesController {
  readonly state: OlderPagesController['state'] & { subscribe?(listener: () => void): () => void };
}

export interface FindDeps {
  storeKey: string;
  store: Pick<typeof useTranscriptStore, 'getState' | 'subscribe'>;
  disclosures: Disclosures;
  list: () => TranscriptListHandle | null;
  drawn: () => readonly Row[]; // the mount's drawn list, for the first row in view
  mounted: (row: RowId) => Element | null; // the row's element when the virtualiser has it and MAWS draws it
  pages: () => FindPages | null;
  /** RW10: who looks past what is loaded; null where nobody can, and the pager walks. */
  beyond?: () => FindBeyond | null;
  /** Whether a stored row is one the mount leaves to the queue and does not draw (`queueOnly` in `model/derive.ts`: a
   *  prompt the composer's stack draws while it is unread, one held back into MAWS's queue): no match can be shown in it. */
  queueOnly: (row: Row) => boolean;
  clock: PassClock; // performance.now and a macrotask in the app; stepped by hand in tests
  /** The next frame (the jump scrolls and the row is drawn in it). */
  frame(): Promise<void>;
  /** Brings the current match into view through what clips it (M10's `revealMatch`), its range read from `resolve` at
   *  each of its passes (a drawing can be replaced between frames); a clip it opens, it opens through `open`, so the
   *  match holds it and the next one closes it. `stale` says find moved on since (a keystroke, a step, the bar's close):
   *  the reveal then waits for no frame more and scrolls nothing. */
  reveal(resolve: () => Range | null, open: (disclosure: string) => void, stale: () => boolean): Promise<void>;
}

// One match, where it is in the session: its row, which part and which of that part's matches, its words' offsets, what
// jumpTo is given and the disclosure it is wholly under, and its row's place in the session's order
interface Match {
  row: RowId;
  turnId: TurnId | null;
  target: RowId | CellId;
  scope: string;
  opens: string | null;
  part: number;
  nth: number;
  start: number;
  end: number;
  position: number;
}
// The query a pass counts: its folded words, and which application of it this is
type Search = { folded: string; seq: number } | null;
interface Counted { query: number; folded: string | null; matches: Match[]; positions: Map<RowId, number>; order: RowId[] }
type Found = { part: number; nth: number; start: number; end: number };
type Span = { start: number; end: number };
// A row's parts with their words; its scan for a query, and the scan under way while a very large part is read in slices;
// and, once a match in it was gone to while it headed a closed stretch, where in each part's words that head shows them
interface Indexed {
  row: Row;
  parts: { part: FindPart; words: string }[];
  calls: boolean;
  epoch: number;
  scan?: { folded: string; found: Found[] };
  scanning?: { folded: string; part: number; slices: Generator<void, Span[], void> | null; found: Found[] };
  closedHead?: Map<string, readonly Span[]>;
}

// What find opened for the current match, each closed again when the next match does not need it
type Held =
  | { kind: 'turn'; turn: TurnId }
  | { kind: 'group'; key: RowId; row: RowId }
  | { kind: 'stretch'; key: string; turns: ReadonlySet<TurnId> }
  | { kind: 'disclosure'; id: string };

const NO_MATCHES: readonly FindMatch[] = [];
const NO_SPANS: readonly Span[] = [];

// Whether two rows draw alike: their content is equal, field by field (a turn derived again makes new rows of the same
// words, and a part's drawing is read again only when its row's content changed)
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null || Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length && keys.every((key) => Object.hasOwn(right, key) && same(left[key], right[key]));
}

// Whether a turn's work is open, as the store reads it
const turnOpen = (state: TranscriptState, turn: TurnId) =>
  state.ui.noTurnFold === true || state.ui.expandedTurns.has(turn) || (state.turns.get(turn)?.state === 'open' && !state.ui.collapsedTurns.has(turn));

export function createFindController(deps: FindDeps): FindController {
  const { storeKey, store, disclosures } = deps;
  const listeners = new Set<() => void>();
  let snapshot: FindState = { open: false, query: '', phase: 'idle', total: 0, current: 0, earlier: false, direction: 'earlier', share: null, note: null };

  // What is kept, across queries and bars
  const turns = new Map<TurnId, { memo: object; version: number; rows: Row[] }>();
  const indexed = new Map<RowId, Indexed>();
  const drawings = new Map<RowId, { row: Row; words: Map<string, string> }>();
  let epoch = 0; // moves when what a call's line resolves beside its cell changed (blocked, waiting)
  let queued = 0; // moves when the mount's queue changed which stored rows it draws
  let blocked: unknown = null;
  let waiting: readonly unknown[] | null = null;

  // The search of the moment
  let opened = false;
  let query = '';
  let lastQuery = '';
  let generation = 0;
  let querySeq = 0; // a query applied: its first count picks the current match by the view
  let active: Search = null; // the query the pass counts
  let counted: Counted | null = null; // the count shown
  let assembled: Counted | null = null; // the pass's count, until it is shown
  let assembledFrom: { entry: TranscriptEntry | undefined; search: Search; epoch: number; queued: number } | null = null; // what it was counted over
  let current = -1;
  let pendingStep: -1 | 0 | 1 | null = null; // 0: stay on the match `resume` names
  // the current match when the bar last closed, by row, part and place among the part's matches: a step on a closed bar
  // steps from it (M10's fix wave); `resume` is it while that step's first count is awaited
  let left: { row: RowId; scope: string; nth: number } | null = null;
  let resume: { row: RowId; scope: string; nth: number } | null = null;
  let views = new Map<RowId, readonly FindMatch[]>();
  let hold: Held[] = [];
  let going = 0;
  let shown = true;
  let revealOwed = false; // a jump ran while the pane was hidden: a hidden list does not read it
  let walk: { known: Set<string>; asked: { source: unknown; installed: boolean } | null; counting: boolean; timer: ReturnType<typeof setTimeout> | null } | null = null;
  let asking: { direction: FindDirection; share: number | null; ended: AbortController } | null = null; // the search past what is loaded
  let note: FindState['note'] = null;

  // Timers and the pump
  let quiet: ReturnType<typeof setTimeout> | null = null;
  let recount: ReturnType<typeof setTimeout> | null = null;
  let started: ReturnType<typeof setTimeout> | null = null;
  let pumping = false;
  let again = false;
  let unsubscribe: (() => void)[] = [];

  const entry = (): TranscriptEntry | undefined => store.getState().entries[storeKey];
  const pager = () => deps.pages();
  const earlier = () => pager()?.state.getState().more ?? false;

  function emit(): void {
    const total = counted?.matches.length ?? 0;
    const phase: FindState['phase'] = !opened || active === null ? 'idle' : walk !== null || asking !== null ? 'walking' : counted === null ? 'indexing' : 'ready';
    const next: FindState = { open: opened, query, phase, total: phase === 'idle' || phase === 'indexing' ? 0 : total, current: phase === 'idle' || phase === 'indexing' || current < 0 ? 0 : current + 1, earlier: opened && earlier(), direction: asking?.direction ?? 'earlier', share: asking?.share ?? null, note };
    const was = snapshot;
    if (was.open === next.open && was.query === next.query && was.phase === next.phase && was.total === next.total && was.current === next.current && was.earlier === next.earlier && was.direction === next.direction && was.share === next.share && was.note === next.note) return;
    snapshot = next;
    for (const listener of listeners) listener();
  }

  // The per-row matches the marks read, each the same array until its value changes
  function publishViews(): void {
    const matches = counted?.matches ?? [];
    // a current match in a closed head: what the head shows is read, once while its row is the same
    const at = matches[current];
    const head = at === undefined ? null : closedHeadOf(at.row);
    if (at !== undefined && head !== null) shownByClosedHead(at, head);
    const next = new Map<RowId, FindMatch[]>();
    const shownBefore = new Map<string, number>(); // by row and scope: the matches a closed head shows, so far
    matches.forEach((match, i) => {
      const list = next.get(match.row) ?? [];
      const spans = indexed.get(match.row)?.closedHead?.get(match.scope);
      let closed: number | null | undefined;
      if (spans !== undefined) {
        const key = `${match.row} ${match.scope}`;
        closed = null;
        if (spans.some((span) => span.start <= match.start && match.end <= span.end)) shownBefore.set(key, (closed = shownBefore.get(key) ?? 0) + 1);
      }
      list.push({ scope: match.scope, start: match.start, end: match.end, current: i === current, ...(closed !== undefined && { closed }) });
      next.set(match.row, list);
    });
    const kept = new Map<RowId, readonly FindMatch[]>();
    for (const [row, list] of next) {
      const before = views.get(row);
      kept.set(row, before !== undefined && before.length === list.length && before.every((m, i) => m.scope === list[i].scope && m.start === list[i].start && m.end === list[i].end && m.current === list[i].current && m.closed === list[i].closed) ? before : list);
    }
    const changed = kept.size !== views.size || [...kept].some(([row, list]) => views.get(row) !== list);
    views = kept;
    if (changed) for (const listener of listeners) listener();
  }

  // ---- The pass's units: derive the turns it does not hold, index the rows it does not hold, scan, then count

  // The session's rows in order, each turn with its work open (the turns as `entry.rows` orders them, loose rows where
  // they stand, a rewound branch while its boundary is revealed); a row id once, where it is first drawn
  function orderOf(current: TranscriptEntry): { order: Row[]; seenTurns: Set<TurnId> } {
    const out: Row[] = [];
    const seenTurns = new Set<TurnId>();
    const ids = new Set<RowId>();
    const add = (row: Row) => {
      if (ids.has(row.id) || deps.queueOnly(row)) return; // a row the queue draws, not the transcript, is no place to go
      ids.add(row.id);
      out.push(row);
    };
    for (const row of current.rows) {
      if (row.turnId === null) add(row);
      else if (!seenTurns.has(row.turnId)) {
        seenTurns.add(row.turnId);
        for (const turnRow of turns.get(row.turnId)?.rows ?? []) add(turnRow);
      }
    }
    return { order: out, seenTurns };
  }
  const derived = (state: TranscriptState, turn: TurnId) => {
    const kept = turns.get(turn);
    const now = state.turns.get(turn);
    return now === undefined || (kept !== undefined && kept.memo === state.memo && kept.version === now.version);
  };
  // What a call's line reads of the attention list: the session's waiting calls and, while one waits, the deliveries
  const waitingOf = (attention: ReturnType<typeof useAttention.getState>): readonly unknown[] | null => {
    const session = sessionOfStoreKey(storeKey);
    const calls = session === null ? null : selectWaitingByCall(attention, session);
    return calls === null || calls.size === 0 ? null : [calls, attention.deliveries];
  };
  const changed = (now: readonly unknown[] | null, was: readonly unknown[] | null) => now === null || was === null ? now !== was : now.some((value, i) => value !== was[i]);
  function lineInputs(current: TranscriptEntry): void {
    const nowBlocked = blockedCallsOf(current);
    const nowWaiting = waitingOf(useAttention.getState());
    if (nowBlocked !== blocked || changed(nowWaiting, waiting)) epoch += 1;
    blocked = nowBlocked;
    waiting = nowWaiting;
  }
  function index(row: Row, lineOf: CallLineOf): void {
    const parts = findPartsOf(row, lineOf);
    let drawn: Map<string, string> | null = null;
    if (parts.some((part) => part.words === null)) {
      const kept = drawings.get(row.id);
      if (kept !== undefined && same(kept.row, row)) drawn = kept.words;
      else drawings.set(row.id, { row, words: (drawn = drawnWordsOf(row, null)) });
    }
    const words = parts.map((part) => ({ part, words: part.words ?? drawn?.get(part.scope) ?? '' }));
    const before = indexed.get(row.id);
    const unchanged = before !== undefined && before.parts.length === words.length && before.parts.every((p, i) => p.words === words[i].words && p.part.scope === words[i].part.scope && p.part.target === words[i].part.target && p.part.opens === words[i].part.opens);
    indexed.set(row.id, { row, parts: words, calls: row.kind === 'cell' || row.kind === 'group', epoch, ...(unchanged && before.scan !== undefined && { scan: before.scan }) });
  }
  // One unit of a row's scan: its parts in order until about a slice of words is read, a part longer than a slice one
  // slice at a time (`matchesInSlices`, which never splits a match at a slice's edge), resumed by the next unit
  function scan(entryOf: Indexed, folded: string): void {
    if (entryOf.scanning?.folded !== folded) entryOf.scanning = { folded, part: 0, slices: null, found: [] };
    const at = entryOf.scanning;
    let read = 0;
    while (at.part < entryOf.parts.length) {
      const { words } = entryOf.parts[at.part];
      at.slices ??= matchesInSlices(words, folded, SCAN_SLICE);
      const step = at.slices.next();
      if (!step.done) return; // the rest of this part, in the next unit
      const part = at.part;
      step.value.forEach(({ start, end }, nth) => at.found.push({ part, nth, start, end }));
      at.part += 1;
      at.slices = null;
      read += words.length;
      if (read >= SCAN_SLICE && at.part < entryOf.parts.length) return;
    }
    entryOf.scan = { folded, found: at.found };
    entryOf.scanning = undefined;
  }
  function assemble(order: readonly Row[], present: ReadonlySet<TurnId>, search: Search): void {
    const positions = new Map<RowId, number>();
    const matches: Match[] = [];
    order.forEach((row, position) => {
      positions.set(row.id, position);
      const kept = indexed.get(row.id);
      if (search === null || kept?.scan === undefined) return;
      for (const found of kept.scan.found) {
        const { part } = kept.parts[found.part];
        matches.push({ row: row.id, turnId: row.turnId, target: part.target, scope: part.scope, opens: part.opens, part: found.part, nth: found.nth, start: found.start, end: found.end, position });
      }
    });
    // what no longer stands in the session is let go
    for (const turn of turns.keys()) if (!present.has(turn)) turns.delete(turn);
    for (const id of indexed.keys()) if (!positions.has(id)) indexed.delete(id);
    for (const id of drawings.keys()) if (!positions.has(id)) drawings.delete(id);
    assembled = { query: search?.seq ?? -1, folded: search?.folded ?? null, matches, positions, order: order.map((row) => row.id) };
  }
  function* units(): Generator<() => void> {
    const current = entry();
    const search = active;
    if (current !== undefined) lineInputs(current);
    // counted already over this very state, for this query: nothing left (a pass resumed past its last unit)
    if (assembledFrom !== null && assembledFrom.entry === current && assembledFrom.search === search && assembledFrom.epoch === epoch && assembledFrom.queued === queued) return;
    const counting = () => void (assembledFrom = { entry: current, search, epoch, queued });
    if (current === undefined) {
      yield () => {
        assemble([], new Set(), search);
        counting();
      };
      return;
    }
    const { state } = current;
    for (const row of current.rows) {
      const turn = row.turnId;
      if (turn !== null && !derived(state, turn)) yield () => void turns.set(turn, { memo: state.memo, version: state.turns.get(turn)!.version, rows: expandedTurnRows(state, turn) });
    }
    const { order, seenTurns } = orderOf(current);
    const lineOf = callLineOf({ entry: current, attention: useAttention.getState(), session: sessionOfStoreKey(storeKey), variant: 'session' });
    for (const row of order) {
      const kept = indexed.get(row.id);
      if (kept === undefined || kept.row !== row || (kept.calls && kept.epoch !== epoch)) yield () => index(row, lineOf);
    }
    if (search !== null) {
      for (const row of order) {
        const kept = indexed.get(row.id)!;
        while (kept.parts.length > 0 && kept.scan?.folded !== search.folded) yield () => scan(kept, search.folded);
      }
    }
    yield () => {
      assemble(order, seenTurns, search);
      counting();
    };
  }

  // ---- The pump: one pass at a time; a change while it runs asks for one more

  // A part's drawing is flushed synchronously, so a pass never runs inside a render or an effect: it runs from a timer, a
  // yield, or a handler of the reader's (a key, a press), and `open`, which a mount may call from anywhere, starts it
  // from a timer of its own.
  function pumpSoon(): void {
    if (started !== null) return;
    started = setTimeout(() => {
      started = null;
      pump();
    }, 0);
  }
  function pump(): void {
    void run();
  }
  // The count and the marks run in a task of their own, after a yield that follows the pass's last unit (Proof 14 on a
  // Mac: the task that ran the last unit, a turn's derivation or an answer's drawing, went on into the count and the jump
  // and missed its budget). A keystroke or a close in between moves the generation, and the count is then not shown. A
  // pass asked for while the count ran starts after a yield, so it does not share the count's task either.
  async function run(): Promise<void> {
    if (pumping) {
      again = true;
      return;
    }
    pumping = true;
    const release = holdFindBusy(); // the idle warm-up of the code highlighter waits while a pass runs (acceptance 26)
    try {
      let counting = false; // the last turn of the loop ran a count
      do {
        if (counting) await deps.clock.yield();
        counting = false;
        again = false;
        const pass = generation;
        const stale = () => pass !== generation || !opened;
        const result = await runPass(units, deps.clock, stale);
        if (result !== 'done' || stale() || (assembled === null && !walk?.counting)) continue;
        await deps.clock.yield();
        if (stale()) continue;
        // An older page that landed during the yield must be counted before the walk settles. A walk settled on the rows
        // from before the page would miss the page's matches. A plain count (no walk) is shown as it is: the recount
        // timer corrects it, and checking it too would let a live stream hold the count back forever.
        if (walk?.counting && assembledFrom?.entry !== entry()) {
          again = true;
          continue;
        }
        counting = true;
        if (assembled !== null) show(assembled);
        else if (walk?.counting) settleWalk(); // a recount already showed the page's rows, or it brought none
      } while (again && opened);
    } finally {
      pumping = false;
      release();
    }
  }
  function askRecount(): void {
    if (recount !== null || !opened) return;
    recount = setTimeout(() => {
      recount = null;
      pump();
    }, RECOUNT_MS);
  }

  // ---- The count shown, and the current match

  // The view's top edge in the session's order: its first drawn row's place. A drawn row find does not know (the
  // to-human view's record line, drawn in the place of the first row it folds) stands just after the known row drawn
  // before it, so what a closed line folds is below the edge.
  function topOf(result: Counted): number {
    const drawn = deps.drawn();
    const first = Math.max(0, deps.list()?.firstVisibleIndex() ?? 0);
    if (first >= drawn.length) return Number.POSITIVE_INFINITY;
    for (let i = first; i >= 0; i -= 1) {
      const position = result.positions.get(drawn[i].id);
      if (position !== undefined) return i === first ? position : position + 1;
    }
    return 0;
  }
  // The first match at or below the view's top edge, else the last above it (decision 30)
  function byView(result: Counted): number {
    if (result.matches.length === 0) return -1;
    const top = topOf(result);
    const below = result.matches.findIndex((match) => match.position >= top);
    return below >= 0 ? below : result.matches.length - 1;
  }
  // The same words as before, by row, part and place among the part's matches; when they went, the next match after
  // them, which replaces them (find goes there); with no match before, the view picks one and nothing is gone to
  function keepCurrent(before: Counted, at: number, result: Counted): { index: number; replaced: boolean } {
    if (result.matches.length === 0) return { index: -1, replaced: false };
    const old = before.matches[at];
    if (old === undefined) return { index: byView(result), replaced: false };
    const same = result.matches.findIndex((match) => match.row === old.row && match.scope === old.scope && match.nth === old.nth);
    if (same >= 0) return { index: same, replaced: false };
    for (let i = before.positions.get(old.row) ?? 0; i < before.order.length; i += 1) {
      const id = before.order[i];
      const position = result.positions.get(id);
      if (position === undefined) continue;
      const next = result.matches.findIndex((match) => match.position > position || (match.position === position && (id !== old.row || match.part > old.part || (match.part === old.part && match.nth >= old.nth))));
      return { index: next >= 0 ? next : 0, replaced: true };
    }
    return { index: 0, replaced: true };
  }
  function show(result: Counted): void {
    const before = counted;
    const fresh = before === null || before.query !== result.query;
    counted = result;
    assembled = null;
    let go = fresh;
    if (fresh) {
      const from = resume === null ? -1 : result.matches.findIndex((match) => match.row === resume!.row && match.scope === resume!.scope && match.nth === resume!.nth);
      if (from >= 0 && pendingStep !== null) current = (from + pendingStep + result.matches.length) % result.matches.length;
      else {
        current = byView(result);
        if (pendingStep === -1 && current >= 0) current = (current - 1 + result.matches.length) % result.matches.length;
      }
      pendingStep = null;
      resume = null;
    } else ({ index: current, replaced: go } = keepCurrent(before, current, result));
    if (walk?.counting) return settleWalk(go);
    finish(go, 'later');
  }
  // What a row is known by across a rebuild: its id, and each searched part's target. An older page can give a row
  // another id (the first turn of a window that started mid-turn, a run keyed by its first call when the page brings an
  // earlier one), but a call's id and a message's row stay what they were.
  const identitiesOf = (id: RowId): string[] => [id, ...(indexed.get(id)?.parts.map(({ part }) => part.target) ?? [])];
  // The count that holds a page: the walk stops once one of the page's matches stands, the newest of them then the
  // current one; else it asks the next page. The page's are those before the first row known when it was asked, or in
  // that row (a run the page rebuilt) in a part not known then. A row that streamed in meanwhile, after them all, is not
  // the page's.
  function settleWalk(replaced = false): void {
    if (walk === null || counted === null) return;
    walk.counting = false;
    const known = walk.known;
    const edge = counted.order.findIndex((id) => identitiesOf(id).some((identity) => known.has(identity)));
    const last = edge < 0 ? counted.order.length : edge;
    const newest = counted.matches.findLastIndex((match) => match.position <= last && !known.has(match.target));
    if (newest >= 0 || !earlier()) endWalk();
    if (newest >= 0) {
      current = newest;
      return finish(true, 'later');
    }
    finish(replaced, 'later');
    if (walk !== null) askPage();
  }
  // The count and the marks shown, and the current match gone to when `go`: after a count, in a task of its own (`later`);
  // at a step, whose count is known, in the key's own task
  function finish(go: boolean, when: 'now' | 'later'): void {
    publishViews();
    emit();
    const match = counted?.matches[current];
    if (go && match !== undefined) void goTo(match, when);
  }

  // ---- Going to a match: what it opens is held, and what the last one held is closed unless this one needs it

  const needs = (held: Held, next: Match): boolean => {
    switch (held.kind) {
      case 'turn': return held.turn === next.turnId;
      case 'group': return held.row === next.row;
      case 'stretch': return next.turnId !== null && held.turns.has(next.turnId);
      // a disclosure's id is its kind, then what it is of (`bubble:<row>`, `line:<row>`, `label:<cell>`), and a pasted
      // block's, of its row and its number, is needed only as the next match's own
      case 'disclosure': {
        const of = held.id.slice(held.id.indexOf(':') + 1);
        return held.id === next.opens || of === next.row || of === next.target;
      }
    }
  };
  const ORDER: Held['kind'][] = ['disclosure', 'group', 'stretch', 'turn']; // innermost first
  function shut(held: Held): void {
    if (held.kind === 'disclosure') return disclosures.close(held.id);
    const now = entry(); // read again for each: closing one fold changes the store
    if (now === undefined) return;
    const { ui } = now.state;
    const actions = store.getState();
    // a run's line presses by its row's id, found among the rows while its turn is open; by its key otherwise
    if (held.kind === 'group' && ui.expandedGroups.has(held.key)) actions.toggleGroup(storeKey, now.rows.some((row) => row.id === held.row) ? held.row : held.key);
    if (held.kind === 'stretch' && ui.openStretches?.has(held.key)) actions.toggleStretch(storeKey, held.key);
    if (held.kind === 'turn' && turnOpen(now.state, held.turn)) actions.toggleTurn(storeKey, held.turn);
  }
  function release(next: Match): void {
    const dropped = hold.filter((held) => !needs(held, next));
    hold = hold.filter((held) => needs(held, next));
    for (const kind of ORDER) for (const held of dropped) if (held.kind === kind) shut(held);
  }
  // A fold the reader closed is no longer find's to close; one they open again is theirs
  function dropClosed(): void {
    const state = entry()?.state;
    hold = hold.filter((held) => {
      switch (held.kind) {
        case 'disclosure': return disclosures.isOpen(held.id);
        case 'turn': return state !== undefined && turnOpen(state, held.turn);
        case 'group': return state?.ui.expandedGroups.has(held.key) ?? false;
        case 'stretch': return state?.ui.openStretches?.has(held.key) ?? false;
      }
    });
  }
  const openHeld = (id: string) => {
    if (disclosures.isOpen(id)) return;
    hold.push({ kind: 'disclosure', id });
    disclosures.open(id);
  };
  const foldsOf = (state: TranscriptState | undefined) => ({ groups: new Set(state?.ui.expandedGroups), stretches: new Set(state?.ui.openStretches) });
  // The row as the list draws it when it heads a closed stretch (it then draws its messages alone); null otherwise
  function closedHeadOf(id: RowId): Row | null {
    const head = deps.drawn().find((row) => row.id === id);
    return head?.kind === 'assistant_text' && head.reportOnly === true ? head : null;
  }
  // Where a closed head shows a part's words: a closed head draws its messages alone, each block of whose words (between
  // the walk's breaks) is found in turn in the part's words as the open row draws them. Read from the head's drawing once
  // while its row is the same, the first time a match in it is gone to.
  function shownByClosedHead(match: Match, head: Row): readonly Span[] {
    const kept = indexed.get(match.row);
    if (kept === undefined) return NO_SPANS;
    let spans = kept.closedHead?.get(match.scope);
    if (spans !== undefined) return spans;
    kept.closedHead ??= new Map();
    const words = kept.parts[match.part]?.words ?? '';
    const found: Span[] = [];
    let from = 0;
    for (const block of (drawnWordsOf(head, null).get(match.scope) ?? '').split(BREAK)) {
      const at = block === '' ? -1 : words.indexOf(block, from);
      if (at < 0) continue;
      found.push({ start: at, end: at + block.length });
      from = at + block.length;
    }
    kept.closedHead.set(match.scope, (spans = found));
    return spans;
  }
  // The stretch a closed head text heads, when the match's words are among those it shows only open (outside its
  // messages, which a closed head draws alone): `jumpTo` opens the stretches that hold a row out of sight, never a head's
  function openHeadStretch(match: Match): void {
    const drawn = deps.drawn();
    const at = drawn.findIndex((row) => row.id === match.row);
    const head = drawn[at];
    if (head?.kind !== 'assistant_text' || head.reportOnly !== true) return;
    const line = drawn.slice(at + 1).find((row) => row.kind === 'record_fold');
    if (line?.kind !== 'record_fold' || line.open) return;
    if (shownByClosedHead(match, head).some((span) => span.start <= match.start && match.end <= span.end)) return; // in sight
    const before = foldsOf(entry()?.state).stretches;
    store.getState().toggleStretch(storeKey, line.stretch);
    for (const key of entry()?.state.ui.openStretches ?? []) if (!before.has(key)) hold.push({ kind: 'stretch', key, turns: new Set(match.turnId === null ? [] : [match.turnId]) });
  }
  async function goTo(target: Match, when: 'now' | 'later'): Promise<void> {
    const seq = (going += 1);
    const stale = () => seq !== going || !opened;
    let match = target;
    if (when === 'later') {
      // a jump after a count waits for a task of its own. A keystroke, a step, a close or a recount that went to another
      // match moved `going` meanwhile; a recount may also have left the current match elsewhere, or none, without a jump
      // of its own. It goes only while its words are still the current match, as that recount placed them.
      await deps.clock.yield();
      if (stale()) return;
      const now = counted?.matches[current];
      if (now === undefined || now.row !== target.row || now.scope !== target.scope || now.nth !== target.nth) return;
      match = now;
    }
    const folded = counted?.folded;
    if (folded === null || folded === undefined) return;
    release(match);
    if (match.opens !== null) openHeld(match.opens);
    openHeadStretch(match);
    const before = entry()?.state;
    const wasOpen = match.turnId !== null && before !== undefined && turnOpen(before, match.turnId);
    const folds = foldsOf(before);
    if (!shown) revealOwed = true;
    store.getState().jumpTo(storeKey, match.target, { align: 'center', ...(match.turnId !== null && { turnId: match.turnId }), focus: false });
    const after = entry()?.state;
    if (after !== undefined) {
      if (match.turnId !== null && !wasOpen && turnOpen(after, match.turnId)) hold.push({ kind: 'turn', turn: match.turnId });
      for (const key of after.ui.expandedGroups) if (!folds.groups.has(key)) hold.push({ kind: 'group', key, row: match.row });
      for (const key of after.ui.openStretches ?? []) if (!folds.stretches.has(key)) hold.push({ kind: 'stretch', key, turns: new Set(match.turnId === null ? [] : [match.turnId]) });
    }
    // the match's range in the mounted row as it is drawn now
    // its place among the ranges: the part's own where the row draws all the part's matches, else, in a closed head,
    // its place among the matches the head shows
    const placeIn = (ranges: readonly Range[]) => {
      const part = views.get(match.row)?.filter((view) => view.scope === match.scope) ?? [];
      const closed = part.find((view) => view.current)?.closed;
      return ranges.length !== part.length && typeof closed === 'number' ? closed : match.nth;
    };
    const resolve = () => {
      const element = deps.mounted(match.row);
      const scope = element === null ? null : scopeIn(element, match.scope);
      if (scope === null) return null;
      const ranges = rangesIn(scope, folded);
      return ranges[placeIn(ranges)] ?? null;
    };
    for (let tries = 0; tries < REVEAL_FRAMES; tries += 1) {
      await deps.frame();
      if (stale()) return;
      if (resolve() !== null) {
        await deps.reveal(resolve, (id) => {
          if (!stale()) openHeld(id);
        }, stale);
        return;
      }
    }
  }

  // ---- Earlier messages (decision 33): one page after another until the count grows or none remains

  function askPage(): void {
    const pages = pager();
    const view = pages?.state.getState();
    if (walk === null || pages === null || view === undefined || !view.more || counted === null) {
      endWalk();
      emit();
      return;
    }
    walk.known = new Set(counted.order.flatMap(identitiesOf));
    walk.asked = { source: view.source, installed: false }; // the pager clears its last failure as it starts a page
    pages.loadOlder();
    const asked = pages.state.getState();
    if (!asked.loadingOlder && asked.source === view.source) {
      endWalk(); // the pager would not ask (a page on its way already, or a seek): nothing to wait for
      emit();
      return;
    }
    watchPage();
  }
  function watchPage(): void {
    if (walk === null) return;
    if (walk.timer !== null) clearTimeout(walk.timer);
    walk.timer = setTimeout(() => {
      if (walk !== null) walk.timer = null;
      checkPage();
    }, PAGE_CHECK_MS);
  }
  function checkPage(): void {
    const asked = walk?.asked;
    if (walk === null || asked === undefined || asked === null) return;
    const view = pager()?.state.getState();
    if (view?.loadingOlder === true) return watchPage();
    if (view === undefined || (view.olderFailed !== null && view.source === asked.source)) {
      endWalk(); // a page that fails stops the walk; the pager's own line says why
      emit();
      return;
    }
    if (view.source !== asked.source && !(asked.installed && entry()?.phase === 'live')) return watchPage(); // its rows are not in the store yet
    walk.asked = null;
    walk.counting = true;
    if (walk.timer !== null) clearTimeout(walk.timer);
    walk.timer = null;
    pump();
  }
  function endWalk(): void {
    asking?.ended.abort();
    asking = null;
    if (walk !== null && walk.timer !== null) clearTimeout(walk.timer);
    walk = null;
  }

  // ---- Past what is loaded (RW10 P7): one search at a time, ended by not asking on

  const wrap = (direction: -1 | 1) => {
    if (counted === null || counted.matches.length === 0) return emit();
    current = (current + direction + counted.matches.length) % counted.matches.length;
    finish(true, 'now');
  };
  // `otherwise`: what is done where the machine can't look
  function askBeyond(beyond: FindBeyond, direction: FindDirection, otherwise: () => void): void {
    const mine = (asking = { direction, share: null as number | null, ended: new AbortController() });
    note = null;
    emit();
    const told = (share: number) => {
      if (asking !== mine) return;
      mine.share = share;
      emit();
    };
    void beyond.search(query, direction, told, mine.ended.signal).then((found) => {
      if (asking !== mine) return;
      asking = null;
      if (found === 'there') return close();
      if (found === 'unserved') return otherwise();
      note = found === 'none' ? { none: direction } : found === 'stopped' ? null : found;
      emit();
    });
  }
  function walkEarlier(): void {
    if (!earlier()) return emit();
    walk = { known: new Set(), asked: null, counting: false, timer: null };
    emit();
    askPage();
  }

  // ---- What the controller listens to while the bar is open

  function listen(): void {
    unsubscribe = [
      store.subscribe((next, previous) => {
        const now = next.entries[storeKey];
        const was = previous.entries[storeKey];
        if (now === was) return;
        dropClosed();
        if (walk?.asked && now?.phase !== 'live') walk.asked.installed = true;
        if (walk?.asked) checkPage();
        if (now?.rows !== was?.rows) askRecount();
      }),
      disclosures.subscribe(dropClosed),
      useAttention.subscribe((attention) => {
        if (changed(waitingOf(attention), waiting)) askRecount(); // a call's waiting state is part of its line's words
      }),
      // whether older pages remain, and a page's answer, as the pager says them (a page of rows the transcript holds
      // already changes nothing but `more`)
      pager()?.state.subscribe?.(() => {
        emit();
        if (walk?.asked) checkPage();
      }) ?? (() => {}),
    ];
  }

  function apply(): void {
    if (quiet !== null) clearTimeout(quiet);
    quiet = null;
    generation += 1;
    counted = null;
    assembled = null;
    current = -1;
    if (searchable(query)) {
      querySeq += 1;
      active = { folded: fold(query).folded, seq: querySeq };
      pump();
    } else {
      active = null;
      pendingStep = null;
    }
    publishViews();
    emit();
  }

  function openBar(): void {
    if (opened) return;
    opened = true;
    query = '';
    active = null;
    counted = null;
    current = -1;
    listen();
    pumpSoon(); // the pass starts before a query is typed: only a session's first open pays it whole
    emit();
  }

  function close(): void {
    if (!opened) return;
    lastQuery = query;
    const at = counted?.matches[current];
    if (at !== undefined) left = { row: at.row, scope: at.scope, nth: at.nth };
    else if (resume === null) left = null; // closed again before a resumed step's count: it still steps from there
    opened = false;
    generation += 1;
    for (const stop of unsubscribe) stop();
    unsubscribe = [];
    for (const timer of [quiet, recount, started]) if (timer !== null) clearTimeout(timer);
    quiet = recount = started = null;
    endWalk();
    hold = []; // closing the bar closes nothing
    going += 1;
    active = null;
    note = null;
    counted = null;
    assembled = null;
    current = -1;
    pendingStep = null;
    resume = null;
    publishViews();
    emit();
  }

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    state: () => snapshot,
    open: openBar,
    close,
    setQuery(next) {
      if (!opened) return;
      endWalk(); // a keystroke stops a walk of earlier messages
      note = null;
      query = next;
      // and the old query's work at once: its pass stops at its next yield, a jump waiting for its frame reveals
      // nothing, a step waiting for its first count is dropped, and its count and marks go; the new query is searched
      // when the quiet ends
      generation += 1;
      going += 1;
      pendingStep = null;
      resume = null;
      active = null;
      counted = null;
      assembled = null;
      current = -1;
      if (quiet !== null) clearTimeout(quiet);
      quiet = setTimeout(apply, QUERY_QUIET_MS);
      publishViews();
      emit();
    },
    step(direction) {
      if (!opened) {
        openBar();
        query = lastQuery;
        pendingStep = direction;
        apply();
        resume = left; // this query's first count steps from the match the bar left
        return;
      }
      if (quiet !== null) {
        pendingStep = direction; // Enter before the quiet ends: the query is searched now, and its first match is the step
        apply();
        return;
      }
      if (counted === null) return;
      const { length } = counted.matches;
      const towards = direction === 1 ? 'later' : 'earlier';
      const beyond = deps.beyond?.() ?? null;
      const told = note !== null && 'none' in note && note.none === towards;
      if (beyond?.onward === true && walk === null && !told && (length === 0 || current === (direction === 1 ? length - 1 : 0))) {
        if (asking?.direction === towards) return;
        asking?.ended.abort();
        return askBeyond(beyond, towards, () => wrap(direction));
      }
      if (length === 0) return;
      asking?.ended.abort(); // they went on by themselves
      asking = null;
      note = null;
      wrap(direction);
    },
    arrive(next, at) {
      openBar();
      endWalk();
      query = next;
      note = null;
      pendingStep = 0;
      apply();
      resume = at;
    },
    searchEarlier() {
      if (!opened || counted === null || active === null || walk !== null || asking !== null || !earlier()) return;
      const beyond = deps.beyond?.() ?? null;
      if (beyond === null) walkEarlier();
      else askBeyond(beyond, 'earlier', walkEarlier);
    },
    stopEarlier() {
      if (walk === null && asking === null) return;
      endWalk(); // a page in flight still lands, as any older page does
      emit();
    },
    matchesOf: (row) => views.get(row) ?? NO_MATCHES,
    queueChanged() {
      queued += 1; // a pass while the bar is closed would not see it: the next count is never the cached one
      askRecount();
    },
    setShown(next) {
      shown = next;
      if (!next || !revealOwed) return;
      revealOwed = false;
      const match = counted?.matches[current];
      if (opened && match !== undefined) void goTo(match, 'later');
    },
  };
}
