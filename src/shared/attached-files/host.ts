// What a surface gives the attached-file component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §35, Y18): a file's bytes, read over the surface's own authenticated path and handed back as an object URL
// of the surface's making, which the component draws from and releases. Nothing is loaded by a path, and no address of a
// file exists that a credential does not guard: the URL is the surface's memory. Neutral: the board's host supplies it
// (src/renderer/src/task-board/host.ts) and the question sheet's can too; it names nothing of either.
import type { AttachedKind } from './kinds';

/** Why a file's bytes were not had: `gone`, the surface holds no such bytes, or not of the kind asked; `failed`, they could not be read now. */
export type AttachedFileTrouble = 'gone' | 'failed';

export type AttachedFileLoad = { ok: true; url: string; release(): void } | { ok: false; why: AttachedFileTrouble };

export interface AttachedFileHost {
  /**
   * The bytes of the file `id`, which its record says are of `kind`, as an object URL typed `kind`; `release` revokes it.
   * Bytes the surface reads as another kind, or past the kind's bound, are `gone`. `signal` ends a read still out (a
   * card left before its video arrived); a caller that aborted releases any URL it is handed after all.
   */
  file(id: string, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad>;
}
