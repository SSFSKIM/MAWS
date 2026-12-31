// A question's files as B7's file part takes them (the question sheet's C9, Track V; docs/doperpowers/plans/
// 2026-12-06-question-sheet-c9.md E6, E12, §I4, §I5): a file's record for the part, and the part's host made of the
// surface's `file` for the session the card is of (the board's `useFileHost`), with what the card's parts read by.
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { AttachedFileHost, AttachedFileLoad } from '@shared/attached-files/host';
import type { AttachedFile, AttachedKind } from '@shared/attached-files/kinds';
import type { SheetFile } from '@shared/sheet/model';
import { nameOf } from '@shared/sheet/placed';
import type { AttachedFileWords } from '../attached-files';
import { SHEET_WORDS } from './copy';
import type { SheetHost } from './host';

/** A file as the part draws it: `id` its id (its hash, or a retry's, `useCardFiles`), its path's last part its name, drawn as `kind` (`placedKindOf`). */
export const attachedOf = (file: SheetFile, kind: AttachedKind, id: string = file.sha256): AttachedFile => ({ id, name: nameOf(file), kind, bytes: file.bytes });

// A retry's id: the hash, then `#` and the retry's number. The part's scope holds a read by its id, a failed one for the
// scope's life (B7's loads.ts), so a file read again in the same scope is asked for under an id never used in it.
const RETRY = '#';
const hashOf = (id: string): string => (id.includes(RETRY) ? id.slice(0, id.indexOf(RETRY)) : id);

/**
 * What the card's parts drawing a file read by: the scope's generation, which keys each part, and each file's id; and
 * whether a recording can still be played (C11): false on a previous question's card, whose recordings went when it closed.
 */
export interface SheetFiles {
  generation: string;
  idOf(sha256: string): string;
  plays: boolean;
  /** The machine a recording is watched on, where not here. */
  watchOn(sha256: string): string | null;
}
/** The recordings a store holds of a sheet's open questions, by their hashes; another is watched on `mac`. */
export interface StoreRecordings {
  held: ReadonlySet<string>;
  mac: string;
}
const SheetFilesContext = createContext<SheetFiles>({ generation: '', idOf: (sha256) => sha256, plays: true, watchOn: () => null });
export const SheetFilesProvider = SheetFilesContext.Provider;
export const useSheetFiles = (): SheetFiles => useContext(SheetFilesContext);

/** What a card's part drawing `file` is given: the host its bytes come through, none for a recording that is gone, and its words. */
export function useFilePart(file: SheetFile, fileHost: AttachedFileHost | null): { host: AttachedFileHost | null; words: AttachedFileWords } {
  const { plays, watchOn } = useSheetFiles();
  const on = file.kind === 'video' && plays ? watchOn(file.sha256) : null;
  if (on !== null) return { host: null, words: { ...SHEET_WORDS.files, cannotShow: SHEET_WORDS.files.watchOn(on) } };
  return file.kind === 'video' && !plays ? { host: null, words: RECORDING_GONE } : { host: fileHost, words: SHEET_WORDS.files };
}
const RECORDING_GONE: AttachedFileWords = { ...SHEET_WORDS.files, cannotShow: SHEET_WORDS.previous.recording };

const NONE: ReadonlySet<string> = new Set();
const FAILED: AttachedFileLoad = { ok: false, why: 'failed' };
const NO_TRIES: ReadonlyMap<string, number> = new Map();

interface Tries {
  grant: string;
  model: unknown;
  epoch: number;
  counts: ReadonlyMap<string, number>; // each file tried again, by its hash, with its number of tries
  failed: ReadonlySet<string>;
}
// The counts with each of `hashes` tried once more
function retried(counts: ReadonlyMap<string, number>, hashes: ReadonlySet<string>): ReadonlyMap<string, number> {
  if (hashes.size === 0) return counts;
  const next = new Map(counts);
  for (const sha256 of hashes) next.set(sha256, (next.get(sha256) ?? 0) + 1);
  return next;
}

/**
 * The card's file host for the session, or null where the surface reads none (E8), and what its parts read by
 * (`SheetFiles`), for the scope `grant` names (E12). A part keyed by the generation draws a revised question's file
 * afresh. A read that failed (`failed`, not `gone`: a connection down for a moment, a page reconnecting) is tried again
 * once the card is drawn from a fresh model, which proves the surface is connected again: that file alone is asked for
 * under a new id, so its place draws it afresh (a video's tile pressable again) and every read that succeeded stands.
 * The host is the same object while the surface's `file` and the session are the same, so a render reads nothing again.
 */
export function useCardFiles(host: Pick<SheetHost, 'file' | 'elsewhereName'>, session: string, grant: string, model: unknown, plays: boolean, recordings?: StoreRecordings): { fileHost: AttachedFileHost | null; files: SheetFiles } {
  // `epoch` counts the fresh models the card was drawn from under this grant; `failed`, the files whose read failed
  // since the last, each tried again at the next. A read that began before a refresh and fails after it is tried again
  // at once: the refresh that proves the surface back has already come.
  const [tries, setTries] = useState<Tries>({ grant, model, epoch: 0, counts: NO_TRIES, failed: NONE });
  let now = tries;
  if (tries.grant !== grant) now = { grant, model, epoch: tries.epoch + 1, counts: NO_TRIES, failed: NONE };
  else if (tries.model !== model) now = { ...tries, model, epoch: tries.epoch + 1, counts: retried(tries.counts, tries.failed), failed: NONE };
  if (now !== tries) setTries(now);
  // where each read begins: the grant and epoch drawn last (set before the parts' effects, which begin a picture's read)
  const drawn = useRef({ grant, epoch: now.epoch });
  useLayoutEffect(() => {
    drawn.current = { grant, epoch: now.epoch };
  }, [grant, now.epoch]);
  const { file, elsewhereName } = host;
  const fileHost = useMemo((): AttachedFileHost | null => {
    if (file === undefined) return null;
    return {
      file: (id, kind, signal) => {
        const sha256 = hashOf(id);
        const began = drawn.current;
        const failed = (): AttachedFileLoad => {
          if (!signal.aborted)
            setTries((was) =>
              was.grant !== began.grant ? was : was.epoch > began.epoch ? { ...was, counts: retried(was.counts, new Set([sha256])) } : { ...was, failed: new Set(was.failed).add(sha256) },
            );
          return FAILED;
        };
        return file(session, { sha256, kind }, signal).then((load) => (!load.ok && load.why === 'failed' ? failed() : load), failed);
      },
    };
  }, [file, session]);
  const { counts } = now;
  const files = useMemo((): SheetFiles => ({ generation: grant, idOf: (sha256) => (counts.has(sha256) ? `${sha256}${RETRY}${counts.get(sha256)!}` : sha256), plays, watchOn: (sha256) => elsewhereName ?? (recordings === undefined || recordings.held.has(sha256) ? null : recordings.mac) }), [grant, counts, plays, elsewhereName, recordings]);
  return { fileHost, files };
}
