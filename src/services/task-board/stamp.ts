// The store's stamp (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §8): the identity `stat` gives
// `<sminos home>/tasks/state.json` (its inode, size and modification time), or `-` where there is none. The store is
// replaced whole at each change, so its inode moves with every one: a moved stamp says "read again", and whoever reads
// it never opens the file (X3: the readers are the command's). Node builtins alone, since the page server's run path
// imports it.
//
// The hosted store's H3 (M2; docs/doperpowers/plans/2026-12-06-hosted-store-h3-tasks.md, T7): `boardStampNow`, the same
// words by a synchronous `stat`, for the board kind's look in a step that may not await.
//
// The hosted store's H8 (T1; docs/doperpowers/specs/2026-12-03-hosted-store-design.md, section 9): `receiptsStamp`, the
// same words of sminos's delivery receipts, `<sminos home>/projects/<project>/delivered/<session>.notices.json`, one file
// for each session a notice of the board's was settled for. A delivery writes its receipt and nothing of the store, and a
// reader's `delivery` of an outcome is made from it.
import { statSync, type BigIntStats } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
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

const RECEIPTS = '.notices.json';

/**
 * The stamp of every delivery receipt under `home`, by listing the directories and a `stat` of each receipt, opening
 * none; `-` where there is none. sminos keeps one for a notice of the board's alone, so no other delivery moves it. What
 * cannot be listed is passed over as absent; never rejects.
 */
export async function receiptsStamp(home: string): Promise<string> {
  const projects = join(home, 'projects');
  const found = await Promise.all(
    (await readdir(projects).catch((): string[] => [])).map(async (project) => {
      const dir = join(projects, project, 'delivered');
      const names = (await readdir(dir).catch((): string[] => [])).filter((name) => name.endsWith(RECEIPTS));
      return Promise.all(names.map(async (name) => `${project}/${name}=${worded(await stat(join(dir, name), { bigint: true }).catch(() => null))}`));
    }),
  );
  return found.flat().sort().join(',') || '-';
}
