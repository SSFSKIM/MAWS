// Where the conversation of an app session stands as its transcript shows it (`session.point`; RW6, contract X4): for one
// no engine host streams, so nothing is started or woken to say it. It is what the engine host would state of the session
// at rest: both read on from the file the engine host keeps (`@shared/sessions/point`), and this side writes none.
import { join } from 'node:path';
import type { AppSessionId } from '@shared/graph/ids';
import type { SessionRecord } from '@shared/graph/session';
import { advancePoint, beginPoint, pointFileName, pointOf, readPointFile, UNSAID, type ConversationPoint, type PointRead } from '@shared/sessions/point';

/** The latest reads kept: a transcript nothing was kept of is read whole once. */
const READS = 200;

export type SessionPointDeps = {
  userData: string;
  record(id: AppSessionId): Pick<SessionRecord, 'engineSessionId' | 'holder'> | null;
  transcriptOf(id: AppSessionId): Promise<string | null>;
};

export function sessionPoint(deps: SessionPointDeps): (id: AppSessionId) => Promise<ConversationPoint> {
  const reads = new Map<string, PointRead>(); // from where the engine host's file stood
  return async (id) => {
    const record = deps.record(id);
    // another process that has it, a terminal for one, adds what no host here sees wait
    if (record === null || record.engineSessionId === null || (record.holder.kind !== 'self' && record.holder.kind !== 'none') || (record.holder.kind === 'self' && record.holder.contestedBy !== undefined)) return UNSAID;
    const [kept, path] = await Promise.all([readPointFile(join(deps.userData, 'engine-host', 'state', pointFileName(id))), deps.transcriptOf(id)]);
    if (path === null || kept === 'unread' || (kept !== null && (kept.open || kept.read.session !== record.engineSessionId))) return UNSAID;
    const from = kept?.read ?? beginPoint(record.engineSessionId);
    const key = JSON.stringify([id, from]);
    const got = await advancePoint(path, reads.get(key) ?? from);
    if (got === null || got.read.file === '') return UNSAID;
    reads.delete(key);
    reads.set(key, got.read);
    if (reads.size > READS) reads.delete(reads.keys().next().value!);
    return pointOf(got.read, true);
  };
}
