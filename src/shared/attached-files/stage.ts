// What a surface does before and around a staging (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-
// files-html.md §37, Y32; the page server's J1 b): a chosen file is checked before a byte of it is sent, by its first
// bytes' kind and its size against that kind's bound, as sminos checks it again; and a surface's stagings go one at a
// time, a `busy` answer waited out and the file sent again, since the page server reads one body a browser at a time and
// the app's service holds few uploads open. Neutral: it imports nothing of the board or the question sheet.
import type { AttachedStageResult } from './host';
import { ATTACHED_HEAD_BYTES, boundOf, kindOfBytes, type AttachedKind } from './kinds';

/** What the check of a chosen file found: its kind, or why it is refused before anything is sent. */
export type AttachedCheck = { ok: true; kind: AttachedKind } | { ok: false; why: 'kind'; kind: null } | { ok: false; why: 'too-large'; kind: AttachedKind };

/** A file checked on the surface: its first bytes say one of the kinds, and it holds no more than that kind's bound. */
export async function checkAttached(file: Blob): Promise<AttachedCheck> {
  const head = new Uint8Array(await file.slice(0, ATTACHED_HEAD_BYTES).arrayBuffer());
  const kind = kindOfBytes(head);
  if (kind === null) return { ok: false, why: 'kind', kind: null };
  if (file.size > boundOf(kind)) return { ok: false, why: 'too-large', kind };
  return { ok: true, kind };
}

/** A staging's answer as a surface's own path gives it, which may be `busy`: someone else's staging is being read. */
export type StageAnswer = AttachedStageResult | { ok: false; why: 'busy'; message: string };

export const STAGE_BUSY_MS = 500; // how long a `busy` staging waits before it is sent again
export const STAGE_TRIES = 60; // how many times a staging is sent while it is answered `busy`: half a minute

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * A surface's `stage`: each file staged by `once` after the one before it has been answered, and sent again while it is
 * answered `busy`, STAGE_TRIES times at most, after which it is `failed` with the busy answer's message.
 */
export function inTurn(once: (file: Blob) => Promise<StageAnswer>, wait: (ms: number) => Promise<void> = sleep): (file: Blob) => Promise<AttachedStageResult> {
  let last: Promise<unknown> = Promise.resolve();
  const staged = async (file: Blob): Promise<AttachedStageResult> => {
    for (let tries = 1; ; tries += 1) {
      const answer = await once(file);
      if (answer.ok || answer.why !== 'busy') return answer;
      if (tries >= STAGE_TRIES) return { ok: false, why: 'failed', message: answer.message };
      await wait(STAGE_BUSY_MS);
    }
  };
  return (file) => {
    const turn = last.then(() => staged(file));
    last = turn.catch(() => {});
    return turn;
  };
}
