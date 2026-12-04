// A stub (the Task Board's B7, M7's red run): the check of a chosen file, and a surface's stagings in turn.
import type { AttachedStageResult } from './host';
import type { AttachedKind } from './kinds';

export type AttachedCheck = { ok: true; kind: AttachedKind } | { ok: false; why: 'kind'; kind: null } | { ok: false; why: 'too-large'; kind: AttachedKind };

export function checkAttached(_file: Blob): Promise<AttachedCheck> {
  return Promise.resolve({ ok: false, why: 'kind', kind: null });
}

export type StageAnswer = AttachedStageResult | { ok: false; why: 'busy'; message: string };

export const STAGE_BUSY_MS = 500;
export const STAGE_TRIES = 60;

export function inTurn(once: (file: Blob) => Promise<StageAnswer>, _wait?: (ms: number) => Promise<void>): (file: Blob) => Promise<AttachedStageResult> {
  return async (file) => {
    const answer = await once(file);
    return answer.ok || answer.why !== 'busy' ? answer : { ok: false, why: 'failed', message: answer.message };
  };
}
