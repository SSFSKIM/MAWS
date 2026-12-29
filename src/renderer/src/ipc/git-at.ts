// The reads of the window's Git stores (stores/git.ts, tools/code/review/), asked where the checkout is (RW9 F4).
//
// A session's checkout is its working folder's path on its machine. A New chat set to a folder of another machine has no
// session, and its checkout is the one that folder is bound to (./place.ts): there the stores' `directory` is
// `folderCheckout(folder)`, which stands for the binding. So the stores hold one entry a checkout as they always do, a
// folder opened again after its repository was replaced is another entry, and a session in the same folder shares none
// with it: what a folder shows was checked against its binding by the machine (docs/protocol/folder-binding.md).
//
// A refusal of the folder is said for the whole chat, as Files says it (`hearFolder`). One of its repository alone is the
// Git tools' (`useRepositoryRefusal`): the folder is still the one that was opened, and its files are still there.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { ipcError } from '@shared/ipc/errors';
import type { CommandInput, CommandResult, MawsBridge } from '@shared/ipc/schema';
import type { ChosenFolder, FolderReason } from '@shared/machine/folder-binding';
import type { MachineRef } from '@shared/machine/ref';
import { NOT_A_REPOSITORY } from '../sessions/branch-label';
import { hearFolder, placeOf, reasonOf, refusal } from './place';

const FOLDER = 'folder:'; // no path begins so: a session's working folder is absolute
export const folderCheckout = (folder: Pick<ChosenFolder, 'binding'>): string => `${FOLDER}${folder.binding}`;
export const isFolderCheckout = (directory: string): boolean => directory.startsWith(FOLDER);
/** What stands for the checkout's repository beside its machine: its root, or the folder it was reached by. */
export const repositoryOf = (directory: string, repoRoot: string | null): string | null => (isFolderCheckout(directory) ? directory : repoRoot);

type RepositoryReason = Extract<FolderReason, 'repository-replaced' | 'repository-new'>;
const OF_REPOSITORY: ReadonlySet<string> = new Set<RepositoryReason>(['repository-replaced', 'repository-new']);
const useRefusals = create<{ said: ReadonlyMap<AppSessionId, { binding: string; reason: RepositoryReason }> }>()(() => ({ said: new Map() }));

function sayRepository(tab: AppSessionId, binding: string, reason: RepositoryReason | null): void {
  const { said } = useRefusals.getState();
  const held = said.get(tab);
  if (reason === null ? held === undefined : held?.binding === binding && held.reason === reason) return;
  const next = new Map(said);
  if (reason === null) next.delete(tab);
  else next.set(tab, { binding, reason });
  useRefusals.setState({ said: next });
}

/** The folder was opened again, or its machine let go: what was said of its repository is asked anew. */
export function forgetRepository(tab?: AppSessionId): void {
  if (tab === undefined) useRefusals.setState({ said: new Map() });
  else sayRepository(tab, '', null);
}

/** What its machine said of the repository of the folder a chat is set to; null: nothing against it. */
export function useRepositoryRefusal(tab: AppSessionId | null, folder: ChosenFolder | null): RepositoryReason | null {
  return useRefusals((s) => {
    const held = tab === null ? undefined : s.said.get(tab);
    return held !== undefined && held.binding === folder?.binding ? held.reason : null;
  });
}

export type GitRead = 'git.watch' | 'git.unwatch' | 'git.diff' | 'git.changesSince' | 'git.commitDiff' | 'git.branchCommits';

export async function gitAt<N extends GitRead>(client: MawsBridge, name: N, input: CommandInput<N>, target: { machine: MachineRef; session?: AppSessionId }): Promise<CommandResult<N>> {
  const { directory, ...rest } = input;
  if (!isFolderCheckout(directory)) return client.invoke(name, input, target);
  const binding = directory.slice(FOLDER.length);
  const { machine, session: tab } = target;
  const result = await client.invoke(`folder.${name}` as 'folder.git.diff', { ...rest, binding } as unknown as CommandInput<'folder.git.diff'>, { machine });
  if (!result.ok) return result as CommandResult<N>;
  if (name === 'git.unwatch') return result as unknown as CommandResult<N>;
  const answer = result.value;
  if (answer.status === 'watching') checkoutIds.set(directory, (answer as { id: string }).id);
  const place = placeOf(tab ?? null);
  const current = tab !== undefined && place.at === 'folder' && place.machine === machine && place.folder.binding === binding;
  if (answer.status !== 'refused') {
    if (current) {
      hearFolder(tab, binding, answer);
      sayRepository(tab, binding, null);
    }
    return { ok: true, value: answer.value } as unknown as CommandResult<N>;
  }
  const reason = reasonOf(answer.reason);
  if (reason === 'no-repository') return { ok: false, error: ipcError('internal', NOT_A_REPOSITORY) };
  if (current) {
    if (OF_REPOSITORY.has(reason)) sayRepository(tab, binding, reason as RepositoryReason);
    else hearFolder(tab, binding, answer);
  }
  return refusal(reason);
}

/** What each folder's checkout is called in its machine's events, as the answer of its watch said. */
const checkoutIds = new Map<string, string>();
/** The stores' keys of the checkouts a machine's event names by `id`. */
export const checkoutsOf = (id: string): string[] => [...checkoutIds].flatMap(([directory, said]) => (said === id ? [directory] : []));
