// Pull requests in the app: the reads, the acts and the pictures behind `pulls.*`, composed in main, on the Mac whose
// `gh` and login they use. The router answers these names for a live page of the app's window alone.
import type { ShellSource } from '@shared/host/shell-env';
import type { ServicesBus } from '@shared/spine/bus';
import type { SpineView } from '@shared/spine/view';
import { ipcError } from '@shared/ipc/errors';
import type { AppSessionId } from '@shared/graph/ids';
import { pullOfUrl, type PullRef } from '@shared/graph/pull-request';
import type { CommandInput, CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import { CommandFailure } from '../ipc/router';
import { findEngine, missingEngine, type HostCall } from './account-engine';
import { PullAccounts } from './accounts';
import { PullActs, QuestionGone } from './acts';
import { Gh } from './gh';
import { LocalGit } from './git';
import { PullPictures } from './pictures';
import { projectFolders, repositoriesOf } from './repositories';
import type { SpawnFn } from './run';
import { PullReads } from './service';
import { PullTells } from './tell';
import { openWorktree } from './worktree';

export interface PullsDeps {
  register<N extends CommandName>(name: N, handler: (input: CommandInput<N>) => CommandOutput<N> | Promise<CommandOutput<N>>): void;
  emit: ServicesBus['emit'];
  view: Pick<SpineView, 'projects' | 'record' | 'triage' | 'engineStatuses' | 'visibleSessions' | 'on' | 'unavailable'>;
  invoke<N extends 'git.worktree.add' | 'session.acquire'>(name: N, input: CommandInput<N>): Promise<CommandResult<N>>; // the machine's own
  send(appSessionId: AppSessionId, text: string): Promise<boolean>; // a message to a session that is ready; false: whether it arrived is not known
  file: string; // which sessions are told of which pull requests
  accounts: string; // the accounts of what pull requests change
  hosts: HostCall; // this Mac's: which engine its sessions run, and by which route
  shell(): ShellSource; // the login shell's environment: gh's and git's
  env: NodeJS.ProcessEnv;
  spawn?: SpawnFn;
}

export function startPulls({ register, emit, view, invoke, send, file, accounts: accountsFile, hosts, shell, env, spawn }: PullsDeps): { stop(): Promise<void> } {
  const captured = () => shell().read();
  const git = new LocalGit({ captured, env });
  const gh = new Gh({ captured, shellAnswered: () => shell().answered(), env, ...(spawn !== undefined && { spawn }) });
  const folders = projectFolders({ projects: () => view.projects(), git: git.read });
  const repositories = async () => repositoriesOf(await folders());
  const reads = new PullReads({ gh, repositories });
  const changed = (pulls: readonly PullRef[]) => {
    const refs = pulls.map(({ repository, number }) => ({ repository, number }));
    reads.forget(refs);
    emit('pulls.changed', { pulls: refs });
  };
  // what was asked without the shell's own PATH and sign-in is asked again, of all that is on screen
  const offShell = shell().onAnswer(() => {
    reads.askAfresh();
    emit('pulls.changed', { pulls: null });
  });
  // a session's engine reported a push to one, or opened, edited or merged it: what is on screen of it is read again
  const reported = new Map<AppSessionId, string>();
  const since = Date.now();
  const off = view.on('engine', (id, status) => {
    const sent = status?.published;
    if (sent === undefined || reported.get(id) === sent.at || !(Date.parse(sent.at) >= since)) return;
    reported.set(id, sent.at);
    const pull = pullOfUrl(sent.url);
    if (pull !== null) changed([pull]);
  });
  const wake = async (appSessionId: AppSessionId) => {
    // `requireEmptyMessage`: a prompt the person left waiting in it is theirs to send
    const end = await invoke('session.acquire', { appSessionId, reason: 'peer', options: { requireEmptyMessage: true } });
    if (!end.ok) throw new Error(end.error.message);
    return end.value;
  };
  const tells: PullTells = new PullTells({ file, gh, view, wake, send, acting: (pull) => acts.acting(pull), changed: (now) => emit('pulls.tellChanged', { tells: now }) });
  const acts: PullActs = new PullActs({
    gh,
    posted: (pull, id, since) => tells.posted(pull, id, since),
    ended: changed,
  });
  const pictures = new PullPictures(env);
  const accounts = new PullAccounts({ file: accountsFile, reads, engine: () => findEngine(hosts), missing: () => missingEngine(hosts), captured, changed: (pull) => emit('pulls.accountChanged', pull), ...(spawn !== undefined && { spawn }) });

  register('pulls.list', ({ finished, also, again }) => reads.list(finished, also, again));
  register('pulls.projects', async () => ({ projects: [...(await repositories()).projects] }));
  register('pulls.states', ({ pulls }) => reads.states(pulls));
  register('pulls.read', ({ repository, number, again }) => {
    tells.lookedAt({ repository, number }); // a page reads it only while the person has it on screen
    return reads.view({ repository, number }, again);
  });
  register('pulls.files', (input) => reads.files(input));
  register('pulls.patch', async (input) => ({ patch: await reads.patch(input) }));
  register('pulls.log', (input) => reads.log(input));
  register('pulls.picture', async ({ url }) => ({ dataUrl: await pictures.dataUrl(url) }));
  register('pulls.choices', ({ pull, of, like }) => reads.choices(pull, of, like));
  register('pulls.ask', (question) => acts.ask(question));
  register('pulls.answer', async ({ token }) => {
    try {
      return { outcomes: await acts.answer(token) };
    } catch (error) {
      if (error instanceof QuestionGone) throw new CommandFailure(ipcError('invalid_input', error.message));
      throw error;
    }
  });
  register('pulls.act', (act) => acts.act(act));
  register('pulls.tells', async () => ({ tells: await tells.list() }));
  register('pulls.tell', async ({ pull, appSessionId }) => ({ tells: await tells.set(pull, appSessionId as AppSessionId | null) })); // parsed by the router; the input type has no brand
  register('pulls.account', (pull) => accounts.read(pull));
  register('pulls.writeAccount', (shown) => accounts.write(shown));
  register('pulls.stopAccount', (pull) => accounts.stop(pull));
  register('pulls.worktree', (input) =>
    openWorktree(
      {
        reads,
        folders,
        git: git.read,
        fetch: (directory, remote, ref) => git.fetch(directory, remote, ref),
        add: async ({ repoRoot, name, base }) => {
          const made = await invoke('git.worktree.add', { repoRoot, name, branch: { kind: 'new', name, base } });
          if (made.ok) return { ok: true, made: made.value };
          return { ok: false, taken: /worktree path exists|branch exists/.test(made.error.message), detail: made.error.message };
        },
      },
      input,
    ),
  );
  return {
    stop: async () => {
      off();
      offShell();
      await accounts.close();
      gh.close();
      git.close();
      await tells.close();
    },
  };
}
