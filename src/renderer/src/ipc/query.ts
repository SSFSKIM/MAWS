// Request/response data through TanStack Query (charter §12 C1 *State wiring*): `useCommand` is a cached query over
// one X2 *read* command. Queries refetch on focus and remount and cannot hold `undefined`, so the hook takes only the
// commands in QUERY_COMMANDS: reads without side effects whose output is a value. Writes and every other command go
// through `ipc.invoke` (or a store action built on it, like `useSettings().setTheme`). Pushed state (events) lives in
// Zustand stores; see `stores/settings.ts`.
import { QueryClient, useQuery, type UseQueryOptions } from '@tanstack/react-query';
import type { CommandInput, CommandName, CommandOutput, InvokeOptions, InvokeRest, IpcError } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from './client';
import { busyPause } from './busy';

// Commands whose output is not `void` (a `z.void()` output infers `void`, which nothing else extends).
type ValueCommand = { [N in CommandName]: CommandOutput<N> extends void ? never : N }[CommandName];

// The read commands, listed on purpose: whether a command is side-effect free is not visible in its schema. A child
// adding a read command adds its name here; the `satisfies` refuses one whose output is void.
export const QUERY_COMMANDS = [
  'settings.get',
  'engine.ping',
  'engine.hostState',
  'pty.ping',
  'pty.hostState',
  'fs.workflows', // C8a: a disk-only session's workflow runs (the summary's Background work), invalidated on fs.workflowChanged
  // C7 start: the composer's, the request card's and the status line's reads (C7 execution document, Repository map)
  'attention.request',
  'session.catalog',
  'session.listModels',
  'session.getContextUsage',
  'session.getUsage',
  'session.getMemoryDialog',
  'session.getSessionCost',
  'settings.usage',
  'git.lsFiles',
  'session.history.list',
  'session.listPermissionRules', // M4: the workspace directories (the location popover; W10: Add directory… re-reads them)
  'git.branches', // M4: the location chip's branch picker
  'git.worktree.list', // debt wave 4: the location popover's existing worktrees and their branches
  // C7 end
  // C11 start: the widgets' engine reads, Session info's and the Settings tab's (C11 execution document, Repository map),
  // and C10's model catalogue, which the Direct model choice and Session info's lane read before any process
  'session.getSettings',
  'session.getHooksListing',
  'session.getSandboxDialog',
  'session.getSkillsDialog',
  'session.getWorkspaceDiff',
  'session.exportConversation',
  'session.getStatus',
  'session.mcpStatus',
  'engine.binaryInfo',
  'engine.relayHealth',
  'engine.models',
  'settings.claudeUsage.status',
  'fs.state', // M5: the Settings tab's config home, as the engine host resolves it
  // C11 end
  'settings.userEngineDefaults', // W3: what an unstarted tab's model chip and the mode seed show
  'voice.status', // E9: the dictation helper, its permissions and locales (Settings › Voice; never prompts)
  // E6 start: the Source control tool's trust, remotes and gh state, and the PR state the tool and the push-state row share
  'scm.status',
  'scm.pr.state',
  // E6 end
  // E4a start: the browser's tab list, the address field's history suggestions, the imported profiles
  'browser.tabs.list',
  'browser.history.suggest',
  'browser.profiles.list',
  // E4a end
  // E4b start: the import sheet's profile picker (a read of Chrome's Local State) and the imported records
  'browser.import.profiles',
  'browser.import.list',
  // E4b end
  'browser.bookmarks.tree', // cua #90: the bookmarks bar's tree
  'browser.bookmarks.favicons', // cua #90: the bar's icons, from the partition's favicon cache
  'browser.extensions.actions', // cua #90: the extensions action bar's list
  // Pull requests in the app: GitHub's own answers
  'pulls.list',
  'pulls.states',
  'pulls.projects',
  'pulls.read',
  'pulls.files',
  'pulls.patch',
  'pulls.log',
  'pulls.picture',
  'pulls.choices',
  'pulls.tells',
  'pulls.account',
] as const satisfies readonly ValueCommand[];
export type QueryCommand = (typeof QUERY_COMMANDS)[number];

// An IPC failure is an answer from main (invalid input, host unavailable, …), not a flaky network: no retries.
export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

export class IpcCommandError extends Error {
  constructor(readonly error: IpcError) {
    super(error.message);
    this.name = 'IpcCommandError';
  }
}

const failed = new WeakMap<object, { answers: number; before: number }>(); // each query's failures before the present run of them
/** A list's `refetchInterval`: one its machine was too busy to answer is asked again while it is on screen, ever less often. */
export function againWhenBusy(query: { state: { error: unknown; errorUpdateCount: number; dataUpdateCount: number } }): number | false {
  const { error, errorUpdateCount: errors, dataUpdateCount: answers } = query.state;
  if (!(error instanceof IpcCommandError) || error.error.code !== 'timeout') return false;
  let run = failed.get(query);
  if (run?.answers !== answers) failed.set(query, (run = { answers, before: errors - 1 }));
  return busyPause(errors - run!.before);
}

// P5 O6 M2 (OX2): the end of a read's query key that names its machine. A read of this machine's keeps the key it had
// before O6 (so the keys a test or an invalidation names stay as they are); another machine's read is cached apart. A
// command whose input holds addresses is keyed by them already.
export const machineKey = (machine: MachineRef | undefined): [] | [{ machine: MachineRef }] => (machine === undefined || machine === ipc.localMachine ? [] : [{ machine }]);

export function useCommand<N extends QueryCommand>(
  name: N,
  input: CommandInput<N>,
  options?: Omit<UseQueryOptions<CommandOutput<N>, IpcCommandError>, 'queryKey' | 'queryFn'>,
  ...opts: InvokeRest<N> // P5 O6 M4: a path command's machine
) {
  return useQuery<CommandOutput<N>, IpcCommandError>({
    queryKey: ['maws', name, input, ...machineKey((opts[0] as InvokeOptions | undefined)?.machine)],
    queryFn: async () => {
      const result = await ipc.invoke(name, input, ...opts);
      if (!result.ok) throw new IpcCommandError(result.error);
      return result.value;
    },
    ...options,
  });
}
