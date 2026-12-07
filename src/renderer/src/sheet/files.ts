// A question's files as B7's file part takes them (the question sheet's C9, Track V; docs/doperpowers/plans/
// 2026-12-06-question-sheet-c9.md E6, E12, §I4, §I5): a file's record for the part, and the part's host made of the
// surface's `file` for the session the card is of. The host is the same object while the surface's `file` and the
// session are the same, so a surface's host made again by a render reads nothing again (the board's `useFileHost`).
import { createContext, useContext, useMemo } from 'react';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { AttachedFile, AttachedKind } from '@shared/attached-files/kinds';
import type { SheetFile } from '@shared/sheet/model';
import { nameOf } from '@shared/sheet/placed';
import type { SheetHost } from './host';

/** A file as the part draws it: its hash its id, its path's last part its name, drawn as `kind` (`placedKindOf`). */
export const attachedOf = (file: SheetFile, kind: AttachedKind): AttachedFile => ({ id: file.sha256, name: nameOf(file), kind, bytes: file.bytes });

/** The part's host for the session's files, or null where the surface reads none (E8). */
export function useSheetFileHost(host: Pick<SheetHost, 'file'>, session: string): AttachedFileHost | null {
  const { file } = host;
  return useMemo(() => (file === undefined ? null : { file: (id: string, kind: AttachedKind, signal: AbortSignal) => file(session, { sha256: id, kind }, signal) }), [file, session]);
}

// The card's generation of files: its scope's grant, which a revise changes. A part drawing a file is keyed by it, so a
// revised question's file is drawn afresh (its press, its playing, its read) under the scope's new reads, and nothing
// else of the card is reset (E12).
const FilesGeneration = createContext('');
export const FilesGenerationProvider = FilesGeneration.Provider;
export const useFilesGeneration = (): string => useContext(FilesGeneration);
