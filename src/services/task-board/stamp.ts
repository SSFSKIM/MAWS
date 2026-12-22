// The store's stamp (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §8): the identity `stat` gives
// `<sminos home>/tasks/state.json` (its inode, size and modification time), or `-` where there is none. The store is
// replaced whole at each change, so its inode moves with every one: a moved stamp says "read again", and whoever reads
// it never opens the file (X3: the readers are the command's). Node builtins alone, since the page server's run path
// imports it.
//
// The hosted store's H3 (M2; docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T7): `boardStampNow`, the same
// words by a synchronous `stat`, for the board kind's look in a step that may not await.
import { statSync, type BigIntStats } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

const storeFile = (home: string) => join(home, 'tasks', 'state.json');
const worded = (st: BigIntStats | null | undefined): string => (st === null || st === undefined || !st.isFile() ? '-' : `${st.ino}:${st.size}:${st.mtimeNs}`);

/** The stamp of the store under `home`; never rejects. */
export async function boardStamp(home: string): Promise<string> {
  return worded(await stat(storeFile(home), { bigint: true }).catch(() => null));
}

/** The stamp of the store under `home`, by a synchronous `stat`; never throws. */
export function boardStampNow(home: string): string {
  try {
    return worded(statSync(storeFile(home), { bigint: true, throwIfNoEntry: false }));
  } catch {
    return '-';
  }
}
