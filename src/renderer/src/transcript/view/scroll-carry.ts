// Where the reader was in each transcript as its last mount left it (P4-B3's Decision Log 14; RW5, "Coming back to a
// session"). A transcript unmounts when its tab, its space or its card is left, and when a card floats or docks: whoever
// mounts it next brings the reader back. One who followed is at the end, whatever came. One who had scrolled up is at the
// same row, the same distance into it, whatever came after or was read before it, since none of that is theirs to be
// moved by; and at the end where the row is no longer drawn. A row and not an offset: a pane and a card differ in width,
// and a new mount knows no row's size until it measures it. Kept for the window's life, by the transcript's store key,
// for every session: also for one whose rows nobody keeps (stores/transcript.ts keeps some, main some of other machines'),
// whose row may then be older than what is drawn first and is read back to (`useReadBack`, source-pages.ts).

export interface TranscriptScroll {
  following: boolean; // the reader was at the end, following
  anchor: string | null; // the key of the first visible row that keeps it when the session is read anew (`VOLATILE`), else of the first
  within: number; // how far the scroller's top was past that row's; below 0 where it began further down
  above?: number; // and what stood above the scroller in its pane (`aboveIn`): on screen the row stood where both say
}

/** RW5: how long a mount that begins at the end may still bring the reader to the row they left, and how long it holds that row in place while the others settle. */
export const RETURN_MS = 5_000;

const recorded = new Map<string, TranscriptScroll>();

const moved = new Set<(key: string) => void>();
/** Told of each place written down, by its transcript's key. */
export const onTranscriptScroll = (listener: (key: string) => void): (() => void) => (moved.add(listener), () => void moved.delete(listener));

/** A transcript under `key` (its store key: a session's is its app session id) unmounting at `scroll`. */
export function recordTranscriptScroll(key: string, scroll: TranscriptScroll): void {
  recorded.set(key, scroll);
  for (const listener of moved) listener(key);
}

/** Where its next mount brings the reader back to; null: the end. */
export const transcriptScrollOf = (key: string): TranscriptScroll | null => recorded.get(key) ?? null;

/** RW5: a list on screen, by its transcript's key. */
export interface MountedList {
  /** Where its reader is now, which is written down once they rest. */
  now(): TranscriptScroll | null;
  /** Whether it opened at the end for want of a place, a moment ago, and its reader has not moved. */
  opened(): boolean;
  /**
   * RW10 P4: brings the row to stand at `y` on the screen at once, as if the reader had scrolled to it, and says how far
   * off it then stands; null where it isn't drawn. Not to be called while React renders.
   */
  stand(row: string, y: number): number | null;
  /** Goes on from where it stands as the reader's own scroll would: following again, from the end. */
  settle(): void;
  readonly element: HTMLElement | null;
  /** Brings its reader to their place, as if it had been there when it mounted; to the end, where they followed it. */
  bring(place: TranscriptScroll): void;
}
const lists = new Map<string, MountedList>();
export function listMounted(key: string, list: MountedList): () => void {
  lists.set(key, list);
  return () => void (lists.get(key) === list && lists.delete(key));
}
export const mountedList = (key: string): MountedList | null => lists.get(key) ?? null;
/** Where its reader is, on screen or as the last mount left it. */
export const transcriptScrollNow = (key: string): TranscriptScroll | null => lists.get(key)?.now() ?? transcriptScrollOf(key);

/** RW5: the place an earlier run of the app left, kept with its copy (../../lane-b/saved-copy.ts); one of this run stands. */
export function restoreTranscriptScroll(key: string, place: { anchor: string; within: number } | null): void {
  const list = lists.get(key);
  if (place === null || (list === undefined ? recorded.has(key) : !list.opened())) return;
  const at = { following: false, ...place };
  recorded.set(key, at);
  list?.bring(at);
}
export const forgetTranscriptScroll = (key: string): void => void recorded.delete(key);

// Ticket 1046: the heights a transcript's rows had as its last mount measured them, by row id: the next mount's first
// guesses, so it opens with its rows where they stood. Unlike the place, they need no mark: every mount rendered after
// that one left takes them, in a pane of another width too, which measures its rows again as it mounts them and for which
// a height from the other width is still the better guess. A card's float or dock does not: its new mount renders before
// the old one, removed in the same commit, has recorded. Kept for the transcripts left last; one left longer ago opens at
// `estimateRow`'s guesses, as a first open does.
const SIZES_KEPT = 32;
const sizes = new Map<string, ReadonlyMap<string, number>>(); // the least lately left first

export function recordRowSizes(key: string, measured: ReadonlyMap<string, number>): void {
  sizes.delete(key);
  sizes.set(key, measured);
  for (const oldest of sizes.keys()) {
    if (sizes.size <= SIZES_KEPT) break;
    sizes.delete(oldest);
  }
}

export const rowSizesOf = (key: string): ReadonlyMap<string, number> | undefined => sizes.get(key);
