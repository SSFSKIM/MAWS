// Where a question's Markdown places one of its files (the question sheet's C9, Track V; docs/doperpowers/plans/
// 2026-12-06-question-sheet-c9.md E7, §I5; the composite's §8, "A reference is placed by a Markdown image"): a Markdown
// image whose destination names one of the question's files, by its path or its absolute path, or by its name alone
// where one file only has that name. The destination is matched against the files the question captured and against
// nothing on disk, and only a picture of the four raster types or a video is placed: a text named by an image keeps the
// chip it is today, as does every destination with a scheme (a web image loads nothing; a `data:image/` one is the
// transcript's own). The sheet's own reading, not the board's (`fileOfImage` reads a task's distinct names).
import type { AttachedKind } from '@shared/attached-files/kinds';
import type { SheetFile } from './model';

/** The kind a placed file is drawn as: an image of the four raster types or a video, by its stored type; null for any other file. */
export function placedKindOf(_file: SheetFile): AttachedKind | null {
  return null; // RED: not yet
}

/** A file's name: its path's last part. */
export const nameOf = (file: Pick<SheetFile, 'path'>): string => file.path.slice(file.path.lastIndexOf('/') + 1);

/**
 * The file a Markdown image's destination places, or null: the destination decoded once (a malformed escape as written)
 * and a leading `./` dropped, equal to a file's `path` or `abs`; else, holding no `/`, the name of exactly one file's
 * `path`. A destination with a scheme names nothing, and a file that is no picture or video (`placedKindOf`) is not placed.
 */
export function placedOf(_destination: string, _files: readonly SheetFile[]): SheetFile | null {
  return null; // RED: not yet
}
