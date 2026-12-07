// The kinds of a linked copy (the Task Board's B9, M2; docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md
// §48, §51, N19): a file an agent's words linked, copied to the board as it was then. Its kind is read from its bytes at
// each read, never from its link, its record or a name: one of the seven an attached file may be, by its signature;
// else text, where the whole decodes as UTF-8 and holds no NUL byte; else other. An image and a video keep their bound;
// text and other are held to LINKED_MAX. One function a side: sminos's `linked_kind` and this, held to the pin's fixture
// files. Neutral: it imports nothing of the board or of the question sheet.
import { ATTACHED_HEAD_BYTES, ATTACHED_KINDS, boundOf, kindOfBytes, type AttachedKind } from './kinds';

export const LINKED_KINDS = [...ATTACHED_KINDS, 'text/plain', 'application/octet-stream'] as const;
export type LinkedKind = (typeof LINKED_KINDS)[number];

/** The most bytes a linked copy of text or of another kind may hold: an image's bound, for the same reason. */
export const LINKED_MAX = 16 * 1024 * 1024;

/** A linked copy's record, as a reader gives it on a task and on an agent's comment. */
export interface LinkedCopy {
  path: string; // the link's path, as the writer read it
  id: string; // the SHA-256 of the copy's bytes
  kind: LinkedKind; // what the writer read of them; never what decides how they are drawn
  bytes: number;
  at: string; // when the copy was made
}

/** Whether a kind is one of the seven an attached file may be. */
export const isAttachedKind = (kind: string): kind is AttachedKind => (ATTACHED_KINDS as readonly string[]).includes(kind);

/** The most bytes a linked copy of the kind may hold: an attached kind's own bound, else LINKED_MAX. */
export const linkedBoundOf = (kind: LinkedKind): number => (isAttachedKind(kind) ? boundOf(kind) : LINKED_MAX);

/**
 * Whether bytes handed piece by piece are text: they decode as UTF-8 (fatal: a malformed sequence, an encoded surrogate,
 * or a sequence cut short at the end is none) and hold no NUL byte. `push` each piece in order, then `done`.
 */
export function textJudge(): { push(piece: Uint8Array): void; done(): boolean } {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let text = true;
  return {
    push(piece) {
      if (!text) return;
      if (piece.includes(0)) {
        text = false;
        return;
      }
      try {
        decoder.decode(piece, { stream: true });
      } catch {
        text = false;
      }
    },
    done() {
      if (!text) return false;
      try {
        decoder.decode();
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** A linked copy's kind, read from its bytes whole (§48's `linked_kind`). */
export function linkedKindOf(bytes: Uint8Array): LinkedKind {
  const kind = kindOfBytes(bytes.subarray(0, ATTACHED_HEAD_BYTES));
  if (kind !== null) return kind;
  const judge = textJudge();
  judge.push(bytes);
  return judge.done() ? 'text/plain' : 'application/octet-stream';
}
