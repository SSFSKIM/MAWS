// What a surface gives the attached-file component (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §35, Y18): a file's bytes, read over the surface's own authenticated path and handed back as an object URL
// of the surface's making, which the component draws from and releases. Nothing is loaded by a path. A video may have an
// address instead, one the surface was given for its credential and that ends with its pairing. Neutral: the board's host supplies it
// (src/renderer/src/task-board/host.ts) and the question sheet's can too; it names nothing of either.
import type { AttachedKind } from './kinds';
import type { LinkedKind } from './linked';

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
  /**
   * A video's address that plays as it loads, where the surface has one (the local page's, docs/doperpowers/specs/
   * 2026-12-25-page-files-design.md); a surface with none has it read whole by `file`.
   */
  stream?(id: string, kind: AttachedKind, signal: AbortSignal): Promise<AttachedFileLoad>;
}

/**
 * Why a staging was refused (the Task Board's B7, §37): the bytes are of no kind the surface takes (`kind`), past their
 * kind's bound (`too-large`), the store's files are full (`full`), or it could not be done now (`failed`).
 */
export type AttachedStageTrouble = 'kind' | 'too-large' | 'full' | 'failed';

export type AttachedStageResult = { ok: true; file: { id: string; kind: AttachedKind; bytes: number } } | { ok: false; why: AttachedStageTrouble; message: string };

/**
 * What a surface gives the attaching component's caller (§37, Y32): a file the person chose, staged in the surface's own
 * store over its own authenticated path, answered with the id its bytes are kept under, the kind the surface read from
 * them and their size. The bytes are sent as they were chosen, never scaled down; a surface stages one file at a time.
 * `admit`, asked at the choice, captures what a file chosen now may be staged under (the surface's pairing, its
 * connection while that takes files) and answers whether that still holds; `stage` sends nothing once it no longer
 * does, so a file is never staged under a pairing or a connection it was not chosen under. A staging keeps to the
 * surface's own grant as it stands when it is handed as well, whatever admission it is handed, or none.
 */
export interface AttachedStageHost {
  admit(): () => boolean;
  stage(file: Blob, admitted?: () => boolean): Promise<AttachedStageResult>;
}

/** A linked copy's bytes (the Task Board's B9, §52), with the kind the surface read from them, or why they were not had. */
export type LinkedCopyLoad = { ok: true; kind: LinkedKind; bytes: Uint8Array } | { ok: false; why: AttachedFileTrouble };

/**
 * What a surface gives a linked copy's opening (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-
 * linked-files.md §52, N22): a copy's bytes, read over the surface's own authenticated path as data and handed back whole,
 * their kind judged from them (`linkedKindOf`), never from a header or a record: `gone` where the surface holds no such
 * copy or its bytes pass their kind's bound, `failed` where they could not be read now. `signal` ends a read still out.
 * And, where the surface can, `save`: the bytes saved as a download under `name`, with no navigation and no type a
 * browser would run. A surface that cannot save gives none.
 */
export interface LinkedCopyHost {
  linked(id: string, signal: AbortSignal): Promise<LinkedCopyLoad>;
  save?(name: string, bytes: Uint8Array): void;
}
