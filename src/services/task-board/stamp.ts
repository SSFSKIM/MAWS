// The store's stamp (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §8): the identity `stat` gives
// `<sminos home>/tasks/state.json` (its inode, size and modification time), or `-` where there is none. The store is
// replaced whole at each change, so its inode moves with every one: a moved stamp says "read again", and whoever reads
// it never opens the file (X3: the readers are the command's). Node builtins alone, since the page server's run path
// imports it.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';

/** The stamp of the store under `home`; never rejects. */
export async function boardStamp(home: string): Promise<string> {
  const st = await stat(join(home, 'tasks', 'state.json'), { bigint: true }).catch(() => null);
  return st === null || !st.isFile() ? '-' : `${st.ino}:${st.size}:${st.mtimeNs}`;
}
