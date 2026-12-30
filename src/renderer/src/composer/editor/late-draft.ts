// A session's stored draft comes from its machine a round trip after its box, or much later where the machine is away,
// and the person may have typed, sent, or closed the box by then. A save made before it has come would write over words
// nobody has seen, so none is (./controller.ts). Until it has, the session has one reader, here: it reads until it can,
// hands the draft to the boxes waiting for it, and saves after it the words that a closed box left. It is the session's,
// not a box's, so that however boxes close, open and send meanwhile, one of them or the reader keeps what was typed.
import type { AppSessionId } from '@shared/graph/ids';
import type { Draft } from '@shared/ipc/schema/session';
import { whenKept } from '../../lane-b/remote-drafts';
import { attachmentsOf, docOf, paragraph, type ComposerDoc } from './doc';
import { docOfDraft, draftOf, draftRevision, hasWords, leaveWritten } from './drafts';
import { plainTextOf } from './serialize';
import { UNREAD, type Unread } from './unread';

/** How long after the stored draft could not be read, or taken by a box, it is read again. */
export const DRAFT_REREAD_MS = 2_000;

interface Port { load(): Promise<Draft | null | Unread>; save(draft: Draft | null): Promise<boolean>; took?(loaded: Draft | null): void }
/** A box waiting for the stored draft; `arrive` answers whether it waits no more (false: read again later). */
export interface WaitingBox { arrive(loaded: Draft | null | Unread): boolean }
interface Reader { port: Port; boxes: Set<WaitingBox>; left: ComposerDoc | null; back: Returned[]; newest: Promise<void> | null; timer: ReturnType<typeof setTimeout> | null }

/** RW6: a message's words given back, `draft` the stored version that may hold them still: found there, they are its. `taken`: a box has them, or their session's store has answered that it does. */
export interface Returned { doc: ComposerDoc; draft: string | null; taken?(): void }
/** Whether the draft, now read, is their words. */
const isTheirs = (loaded: Draft | null) => ({ draft }: Returned): boolean => draft !== null && draft === loaded?.updatedAt;

/**
 * Words given back that a version of the draft holds which only this page may have: a save on its way or failed, or this
 * run's memory. They are told as taken once the store has that version, or a box took it in.
 */
const unproven = new Map<AppSessionId, { version: string; held: Returned[] }>();
function untilKept(id: AppSessionId, version: string, held: Returned[]): void {
  if (held.length === 0) return;
  unproven.set(id, { version, held });
  whenKept(id, version, () => proven(id, version));
}
function proven(id: AppSessionId, version: string | undefined): void {
  const waiting = unproven.get(id);
  if (waiting === undefined || waiting.version !== version) return;
  unproven.delete(id);
  waiting.held.forEach(({ taken }) => taken?.());
}
/** A box took the draft in, with the words given back that it holds. Those of `back` that it doesn't. */
export function boxTook(id: AppSessionId, back: readonly Returned[], loaded: Draft | null): Returned[] {
  proven(id, loaded?.updatedAt);
  back.filter(isTheirs(loaded)).forEach(({ taken }) => taken?.());
  return back.filter((returned) => !isTheirs(loaded)(returned));
}

const readers = new Map<AppSessionId, Reader>();
/** A page reload (tests). */
export function forgetReaders(): void {
  for (const { timer } of readers.values()) if (timer !== null) clearTimeout(timer);
  readers.clear();
  unproven.clear();
}

/** The words another person wrote for these sessions are nobody's here any more: neither saved nor given to a box, and a read already out says nothing. */
export function forgetWords(which: (id: AppSessionId) => boolean): void {
  for (const id of [...unproven.keys()]) if (which(id)) unproven.delete(id);
  for (const [id, reader] of [...readers]) {
    if (!which(id)) continue;
    Object.assign(reader, { left: null, back: [], newest: null } satisfies Partial<Reader>);
    if (reader.boxes.size > 0) void read(id, reader);
    else {
      if (reader.timer !== null) clearTimeout(reader.timer);
      readers.delete(id);
    }
  }
}

/** A stored draft that is a take-back's stage: the take-back's to settle, never a draft to load. */
export const isStage = (draft: Draft | null): draft is Draft => (draft?.doc as ComposerDoc | null | undefined)?.attrs?.takeBack !== undefined;

function readerOf(id: AppSessionId, port: Port): Reader {
  const reader = readers.get(id) ?? { port, boxes: new Set(), left: null, back: [], newest: null, timer: null };
  readers.set(id, reader);
  reader.port = port;
  return reader;
}

// A read overtaken by a newer one says nothing of its own: whoever waits on it waits on the newer.
function read(id: AppSessionId, reader: Reader): Promise<void> {
  if (reader.timer !== null) clearTimeout(reader.timer);
  reader.timer = null;
  const reading: Promise<void> = reader.port.load().then(
    (loaded) => (reader.newest === reading ? answered(id, reader, loaded) : (reader.newest ?? undefined)),
    (error: unknown) => {
      if (reader.newest === reading) later(id, reader);
      throw error;
    },
  );
  reading.catch(() => {}); // a wait on it hears it; it is read again all the same
  reader.newest = reading;
  return reading;
}

function answered(id: AppSessionId, reader: Reader, loaded: Draft | null | Unread): void {
  for (const box of [...reader.boxes]) if (box.arrive(loaded)) reader.boxes.delete(box);
  const stored: Draft | null = loaded === UNREAD ? null : loaded; // for its type: to `isStage`, what is no stage is no draft
  if ((reader.left !== null || reader.back.length > 0) && loaded !== UNREAD && !isStage(loaded)) {
    const returned = reader.back.splice(0);
    const back = returned.filter((one) => !isTheirs(stored)(one)).map(({ doc }) => doc);
    const waiting = unproven.get(id);
    // whichever version holds the stored draft from here on holds these too
    const held = [...(waiting !== undefined && waiting.version === stored?.updatedAt ? waiting.held : []), ...returned];
    const { left } = reader;
    reader.left = null;
    if (back.length > 0 || left !== null) {
      const all = [...back, docOfDraft(stored), left].filter((doc) => doc !== null);
      reader.port.took?.(stored);
      // a message's files come back whole, and files alone bring no empty line with them
      const content = all.filter(hasWords).flatMap((doc) => doc.content ?? []);
      const doc = docOf(content.length > 0 ? content : [paragraph()], all.flatMap(attachmentsOf));
      const draft = draftOf(doc, draftRevision(), { whole: back.length > 0 });
      leaveWritten(id, plainTextOf(doc)); // RW11 H3: as the box that closed would have
      void reader.port.save(draft);
      if (draft !== null) untilKept(id, draft.updatedAt, held); // the port's own answer may say only that it took the save in hand
    } else if (stored !== null) untilKept(id, stored.updatedAt, held);
  }
  later(id, reader);
}

function later(id: AppSessionId, reader: Reader): void {
  if (reader.boxes.size > 0 || reader.left !== null || reader.back.length > 0) reader.timer = setTimeout(() => void read(id, reader), DRAFT_REREAD_MS);
  else if (readers.get(id) === reader) readers.delete(id);
}

/** Reads the stored draft now for `box`, and again until it has it; settles with this read (or a newer one). */
export function awaitStored(id: AppSessionId, port: Port, box: WaitingBox): Promise<void> {
  const reader = readerOf(id, port);
  reader.boxes.add(box);
  return read(id, reader);
}
/** The box waits no more: it closed. */
export const stopWaiting = (id: AppSessionId, box: WaitingBox): void => void readers.get(id)?.boxes.delete(box);
/** Whether a box of the session still waits. */
export const isAwaited = (id: AppSessionId): boolean => (readers.get(id)?.boxes.size ?? 0) > 0;

/** What was typed in a box that closed waiting: saved after the stored draft once that is read, unless a box takes it. */
export function leaveWords(id: AppSessionId, port: Port, typed: ComposerDoc): void {
  const under = readers.has(id);
  const reader = readerOf(id, port);
  reader.left = typed;
  if (!under) void read(id, reader);
}
/** RW6: words given back with no box open: kept as `leaveWords` keeps them, before the stored draft. */
export function leaveReturned(id: AppSessionId, port: Port, returned: Returned): void {
  const reader = readerOf(id, port);
  reader.back.push(returned);
  void read(id, reader); // whether the stored draft is theirs is read from now, not by a read already out
}
/** Those, for the session's next box. */
export const takeReturned = (id: AppSessionId): Returned[] => readers.get(id)?.back.splice(0) ?? [];
/** RW9 F6: whether words of the session wait here for its stored draft to be read, or for a box. */
export const holdsWordsHere = (id: AppSessionId): boolean => {
  const reader = readers.get(id);
  return reader !== undefined && (reader.left !== null || reader.back.length > 0);
};
/** RW11 H3: those words, read where they wait. */
export const wordsWaiting = (id: AppSessionId): ComposerDoc[] => {
  const reader = readers.get(id);
  return reader === undefined ? [] : [...reader.back.map(({ doc }) => doc), ...(reader.left === null ? [] : [reader.left])];
};
/** The words left, for the session's next box. */
export function takeLeft(id: AppSessionId): ComposerDoc | null {
  const reader = readers.get(id);
  const left = reader?.left ?? null;
  if (reader !== undefined) reader.left = null;
  return left;
}
