// The same check for the machine's restart question and a handover at a quiet moment, automatic or asked for.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { SUPERVISOR_FILES } from '../../engine-host/supervisor-files';
import { tryLedger } from './ledger-file';

/**
 * Free space below which no chats' part is started or handed over. A new one writes its ledger whole beside the old and
 * goes on writing each chat's journal; a chat whose journal can't be written ends, though it ran well until then. So
 * there has to be room for the largest file one of them makes before it begins another (journal.ts, JOURNAL_MAX_BYTES).
 */
export const ROOM_BYTES = 128 * 1024 * 1024;

function freeSpace(dir: string): number {
  const { bavail, bsize } = fs.statfsSync(dir);
  return bavail * bsize;
}

export function engineRoom(profileDir: string, free = freeSpace): 'no-room' | 'no-write' | null {
  const dir = join(profileDir, 'supervisor');
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const held = fs.lstatSync(join(dir, SUPERVISOR_FILES.ops), { throwIfNoEntry: false })?.size ?? 0;
    if (free(dir) < ROOM_BYTES + held) return 'no-room';
    tryLedger(dir, SUPERVISOR_FILES.ops);
    return null;
  } catch {
    return 'no-write';
  }
}
