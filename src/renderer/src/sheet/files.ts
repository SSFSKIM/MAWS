// A question's files as B7's file part takes them (the question sheet's C9, Track V; docs/doperpowers/plans/
// 2026-12-06-question-sheet-c9.md E6, E12, §I4, §I5): a file's record for the part, and the part's host made of the
// surface's `file` for the session the card is of (the board's `useFileHost`), with what the card's parts read by.
import { createContext, useContext, useMemo, useState } from 'react';
import type { AttachedFileHost, AttachedFileLoad } from '@shared/attached-files/host';
import type { AttachedFile, AttachedKind } from '@shared/attached-files/kinds';
import type { SheetFile } from '@shared/sheet/model';
import { nameOf } from '@shared/sheet/placed';
import type { SheetHost } from './host';

/** A file as the part draws it: `id` its id (its hash, or a retry's, `useCardFiles`), its path's last part its name, drawn as `kind` (`placedKindOf`). */
export const attachedOf = (file: SheetFile, kind: AttachedKind, id: string = file.sha256): AttachedFile => ({ id, name: nameOf(file), kind, bytes: file.bytes });

// A retry's id: the hash, then `#` and the retry's number. The part's scope holds a read by its id, a failed one for the
// scope's life (B7's loads.ts), so a file read again in the same scope is asked for under an id never used in it.
const RETRY = '#';
const hashOf = (id: string): string => (id.includes(RETRY) ? id.slice(0, id.indexOf(RETRY)) : id);

/** What the card's parts drawing a file read by: the scope's generation, which keys each part, and each file's id. */
export interface SheetFiles {
  generation: string;
  idOf(sha256: string): string;
}
const SheetFilesContext = createContext<SheetFiles>({ generation: '', idOf: (sha256) => sha256 });
export const SheetFilesProvider = SheetFilesContext.Provider;
export const useSheetFiles = (): SheetFiles => useContext(SheetFilesContext);

const NONE: ReadonlySet<string> = new Set();
const FAILED: AttachedFileLoad = { ok: false, why: 'failed' };
const NO_TRIES: ReadonlyMap<string, number> = new Map();

/**
 * The card's file host for the session, or null where the surface reads none (E8), and what its parts read by
 * (`SheetFiles`), for the scope `grant` names (E12). A part keyed by the generation draws a revised question's file
 * afresh. A read that failed (`failed`, not `gone`: a connection down for a moment, a page reconnecting) is tried again
 * once the card is drawn from a fresh model, which proves the surface is connected again: that file alone is asked for
 * under a new id, so its place draws it afresh (a video's tile pressable again) and every read that succeeded stands.
 * The host is the same object while the surface's `file` and the session are the same, so a render reads nothing again.
 */
export function useCardFiles(host: Pick<SheetHost, 'file'>, session: string, grant: string, model: unknown): { fileHost: AttachedFileHost | null; files: SheetFiles } {
  // the files whose read failed since the card was last drawn from a fresh model, under this grant
  const [failed, setFailed] = useState<{ grant: string; hashes: ReadonlySet<string> }>({ grant, hashes: NONE });
  const [tries, setTries] = useState<{ grant: string; model: unknown; counts: ReadonlyMap<string, number> }>({ grant, model, counts: NO_TRIES });
  let counts = tries.counts;
  if (tries.grant !== grant) {
    counts = NO_TRIES;
    setTries({ grant, model, counts });
    setFailed({ grant, hashes: NONE });
  } else if (tries.model !== model) {
    const now = failed.grant === grant ? failed.hashes : NONE;
    if (now.size > 0) {
      const next = new Map(counts);
      for (const sha256 of now) next.set(sha256, (next.get(sha256) ?? 0) + 1);
      counts = next;
      setFailed({ grant, hashes: NONE });
    }
    setTries({ grant, model, counts });
  }
  const { file } = host;
  const fileHost = useMemo((): AttachedFileHost | null => {
    if (file === undefined) return null;
    const heard = (sha256: string) => setFailed((was) => ({ grant: was.grant, hashes: new Set(was.hashes).add(sha256) }));
    return {
      file: (id, kind, signal) => {
        const sha256 = hashOf(id);
        const failed = (): AttachedFileLoad => {
          if (!signal.aborted) heard(sha256);
          return FAILED;
        };
        return file(session, { sha256, kind }, signal).then((load) => (!load.ok && load.why === 'failed' ? failed() : load), failed);
      },
    };
  }, [file, session]);
  const files = useMemo((): SheetFiles => ({ generation: grant, idOf: (sha256) => (counts.has(sha256) ? `${sha256}${RETRY}${counts.get(sha256)!}` : sha256) }), [grant, counts]);
  return { fileHost, files };
}
