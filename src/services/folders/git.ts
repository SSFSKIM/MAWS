// The checkout a folder with no session is in, read as a session's is (RW9 F4; the wire: docs/protocol/folder-binding.md):
// the one check for a repository, then the machine's one Git service over the checkout's top, then the check again. So an
// answer is of the checkout that is bound, whatever was put in its place meanwhile. Reads change nothing, so they don't
// start through `enter` (./enter.ts), which is for what must not land elsewhere.
//
// A folder's watch is one more hold on the checkout's one watch (../git/watcher.ts), beside a session's there. Each new
// status goes to a folder only while its binding still holds; where it doesn't, that folder's watch ends and is said to.
// That is asked at every read the watch makes (`passed`): the same content in another checkout changes no status. What
// tells of it names the checkout the folder was bound to (`checkoutIdOf`), not the folder alone, which another window may
// have opened again since with another repository in it.
import type { ClientId, ClientRef } from '@shared/ipc/client';
import type { CommandInput } from '@shared/ipc/schema';
import type { FolderAsk, FolderAsker, FolderGitChanged, FolderRefused } from '@shared/ipc/schema/folder';
import type { GitChanged } from '@shared/ipc/schema/git';
import type { FolderReason } from '@shared/machine/folder-binding';
import { checkoutIdOf, decodeBinding } from '@shared/machine/folder-statement';
import { relay } from '../git/register';
import type { GitService } from '../git/service';
import type { FolderBindings } from './bindings';

export interface FolderGitDeps {
  bindings: Pick<FolderBindings, 'check'>;
  git: Pick<GitService, 'diff' | 'changesSince' | 'commitDiff' | 'branchCommits' | 'watch' | 'unwatch' | 'release'>;
  emit(change: FolderGitChanged): void;
}

type Hold = { owner: string; client: ClientId; id: string /* its checkout's */; binding: string; by: FolderAsker; top: string; count: number };
type GitAsk = Extract<FolderAsk, `folder.git.${string}`>;
type ReadAsk = Exclude<GitAsk, 'folder.git.watch' | 'folder.git.unwatch'>;

const refused = (reason: FolderReason): FolderRefused => ({ status: 'refused', reason });

export function createFolderGit({ bindings, git, emit }: FolderGitDeps) {
  const holds = new Map<string, Hold>(); // by owner
  const joining = new Set<{ top: string; change: GitChanged | null }>(); // watches being made, and what their root was found to be since
  const telling = new Map<string, Promise<void>>(); // by checkout: its statuses go in the order they were read
  const ownerOf = (client: ClientId, binding: string) => `${client}\n${binding}`;

  async function on<T>(binding: string, by: FolderAsker, read: (top: string) => Promise<T>): Promise<T | FolderRefused> {
    const checked = await bindings.check(binding, by, { repository: true });
    if ('refused' in checked) return refused(checked.refused);
    const { top } = checked.folder.repository!;
    const [answer] = await Promise.allSettled([relay(() => read(top.path))]);
    const now = await bindings.check(binding, by, { repository: true });
    if ('refused' in now) return refused(now.refused);
    if (answer.status === 'rejected') throw answer.reason;
    return answer.value;
  }

  const read = <I extends { binding: string }, T>(run: (input: Omit<I, 'binding'> & { directory: string }) => Promise<T>) =>
    ({ binding, ...input }: I, by: FolderAsker) =>
      on(binding, by, async (top) => ({ status: 'read' as const, value: await run({ ...input, directory: top }) }));

  function release(owner: string): void {
    holds.delete(owner);
    git.release(owner);
  }

  function giveBack(owner: string): void {
    const held = holds.get(owner);
    if (held === undefined) return;
    held.count -= 1;
    if (held.count === 0) release(owner);
  }

  /** `change` null: only whether the checkout still stands. Told as ended, it ends for each that holds it: whoever still may asks again. */
  async function tell(id: string, change: GitChanged | null): Promise<void> {
    const mine = [...holds.values()].filter((hold) => hold.id === id);
    if (mine.length === 0) return;
    const stand = await Promise.all(mine.map(async (hold) => 'folder' in (await bindings.check(hold.binding, hold.by, { repository: true }))));
    if (stand.every(Boolean)) {
      if (change !== null) emit({ id, status: change.status, reason: change.reason });
      return;
    }
    for (const hold of [...holds.values()]) if (hold.id === id) release(hold.owner);
    emit({ id, status: null, reason: change?.reason ?? 'worktree' });
  }
  function each(root: string, change: GitChanged | null): void {
    if (change !== null) for (const one of joining) if (one.top === root) one.change = change;
    for (const id of new Set([...holds.values()].filter((hold) => hold.top === root).map((hold) => hold.id))) {
      const next = (telling.get(id) ?? Promise.resolve()).then(() => tell(id, change)).catch(() => {});
      telling.set(id, next);
      void next.then(() => telling.get(id) === next && telling.delete(id));
    }
  }

  return {
    'folder.git.diff': read<CommandInput<'folder.git.diff'>, Awaited<ReturnType<GitService['diff']>>>((input) => git.diff(input)),
    'folder.git.changesSince': read<CommandInput<'folder.git.changesSince'>, Awaited<ReturnType<GitService['changesSince']>>>((input) => git.changesSince(input)),
    'folder.git.commitDiff': read<CommandInput<'folder.git.commitDiff'>, Awaited<ReturnType<GitService['commitDiff']>>>((input) => git.commitDiff(input)),
    'folder.git.branchCommits': read<CommandInput<'folder.git.branchCommits'>, Awaited<ReturnType<GitService['branchCommits']>>>((input) => git.branchCommits(input)),

    async 'folder.git.watch'({ binding }: { binding: string }, by: FolderAsker, client: ClientRef, lives: () => boolean) {
      const owner = ownerOf(client.id, binding);
      let made = false;
      const answer = await on(binding, by, async (top) => {
        const id = checkoutIdOf(decodeBinding(binding)!);
        const joined = { top, change: null as GitChanged | null };
        joining.add(joined);
        try {
          const value = await git.watch(top, owner, true, true);
          made = true;
          const held = holds.get(owner);
          if (held === undefined) holds.set(owner, { owner, client: client.id, id, binding, by, top, count: 1 });
          else held.count += 1;
          // told to those who watched the checkout already, while this one's first status was still being read
          const since = joined.change?.status;
          return { status: 'watching' as const, id, value: since !== undefined && since.checkedAt > value.checkedAt ? since : value };
        } finally {
          joining.delete(joined);
        }
      });
      if (made && (answer.status === 'refused' || !lives())) giveBack(owner);
      const others = answer.status === 'refused' ? holds.get(owner) : undefined;
      if (others !== undefined) each(others.top, null); // another window's of the same app: it is told what this one was
      return answer;
    },
    // a hold is the client's own, so it is given back whatever became of the folder or of the person's rights
    'folder.git.unwatch'({ binding }: { binding: string }, _by: FolderAsker, client: ClientRef): void {
      giveBack(ownerOf(client.id, binding));
    },

    /** The Git service's `git.changed`, for each folder that watches its checkout. */
    changed: (change: GitChanged): void => each(change.repoRoot, change),
    /** The watch read the checkout at `root`, whatever it found. */
    passed: (root: string): void => each(root, null),
    /** Everything a client that ended still held. */
    release(client: ClientId): void {
      for (const hold of [...holds.values()]) if (hold.client === client) release(hold.owner);
    },
  } satisfies { [N in ReadAsk]: unknown } & Record<string, unknown>;
}
