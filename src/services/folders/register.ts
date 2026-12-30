// The handlers for `folder.*` (RW9 F1; docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md, "The wire"): what a
// member asks of a folder no session is in, handed over by this machine's endpoint, which judged who asks. Each asks the
// one check (./bindings.ts) and then the files service over the folder it gave.
//
// A failure whose folder isn't the one checked any more is told as that; any other is the files service's own.
// Watches are held per asking client, as `files.watch`'s are (../files/register.ts), and end with it.
import { HostCommandError } from '@shared/host/runtime';
import type { ClientId, ClientRef, HandlerOp } from '@shared/ipc/client';
import { ipcError } from '@shared/ipc/errors';
import type { CommandInput, CommandOutput } from '@shared/ipc/schema';
import { commands, FOLDER_ACTS, FOLDER_ASKS, type FolderAct, type FolderAsk, type FolderAsker, type FolderRefused } from '@shared/ipc/schema/folder';
import type { FolderReason } from '@shared/machine/folder-binding';
import { decodeBinding, idOf } from '@shared/machine/folder-statement';
import { SetupReadRefused } from '@shared/machine/git-reads';
import { readableInside, walk } from '@shared/machine/home-folders';
import { setupReadsRefusal } from '@shared/machine/setup-reads';
import type { ServicesBus } from '@shared/spine/bus';
import { FolderMoved, type FilesService } from '../files/service';
import type { GitService } from '../git/service';
import { guardedTrust, type TrustReader } from '../machine/setup';
import { createFolderGit, type FolderGitDeps } from './git';
import { holdsProtected, type CheckedFolder, type FolderBindings, type Opened, type Refused } from './bindings';

export interface FolderHandlerDeps {
  bus: Pick<ServicesBus, 'register' | 'emit' | 'onEmitted'>;
  bindings: FolderBindings;
  sessions?: TrustReader;
  files: Pick<FilesService, 'listIn' | 'readIn' | 'writeIn' | 'saves' | 'watchIn' | 'unwatchIn' | 'release'>;
  git: FolderGitDeps['git'] & Pick<GitService, 'onPass'>;
}

const OF_ANOTHER: ReadonlySet<FolderReason> = new Set(['repository-replaced', 'repository-new']);
const refused = (reason: FolderReason): FolderRefused => ({ status: 'refused', reason });
const opened = (answer: Opened | Refused) => ('refused' in answer ? refused(answer.refused) : { status: 'open' as const, ...answer });
const invalid = (message: string) => new HostCommandError(ipcError('invalid_input', message));

export function registerFolderHandlers({ bus, bindings, files, git: service, sessions }: FolderHandlerDeps): void {
  const { register } = bus;
  const git = createFolderGit({ bindings, git: service, emit: (change) => void bus.emit('folder.git.changed', change) }); // RW9 F4
  bus.onEmitted('git.changed', (change) => git.changed(change));
  service.onPass((root) => git.passed(root));
  const { where } = bindings;
  // A client is followed from its first watch until it ends; a watch still being made when it ended is dropped.
  const followed = new Set<ClientId>();
  const follow = (client: ClientRef) => {
    if (followed.has(client.id)) return;
    followed.add(client.id);
    client.onGone(() => {
      followed.delete(client.id);
      files.release(client.id);
      git.release(client.id);
    });
  };

  /** Whether `path` leads into a protected folder this person hasn't opened: only one that lies in `folder` can, since the check answered for those it is in. */
  async function guarded(folder: CheckedFolder, path: string, by: FolderAsker): Promise<boolean> {
    if (!holdsProtected(folder.path, where)) return false;
    const mayRead = bindings.openedBy(by);
    if (!readableInside(path, where, mayRead)) return true;
    const resolved = await walk(path, where, { opened: mayRead, file: true });
    return !resolved.ok && resolved.reason === 'protected';
  }

  /** `act` on the binding's folder, once that is found to be the folder. */
  async function on<T>(binding: string, path: string | undefined, by: FolderAsker, act: (folder: CheckedFolder) => Promise<T>): Promise<T | FolderRefused> {
    const checked = await bindings.check(binding, by);
    if ('refused' in checked) return refused(checked.refused);
    if (path !== undefined && (await guarded(checked.folder, path, by))) return refused('protected');
    try {
      return await act(checked.folder);
    } catch (error) {
      const now = await bindings.check(binding, by);
      if ('refused' in now) return refused(now.refused);
      if (error instanceof FolderMoved) return refused('unreadable'); // another folder was there, and this one is back
      throw error;
    }
  }

  const answers: { [N in FolderAsk | FolderAct]: (input: CommandInput<N>, by: FolderAsker, client: ClientRef, op?: HandlerOp) => Promise<CommandOutput<N>> } = {
    'folder.open': async ({ path, binding, open }, by) => {
      if (binding !== undefined && path === undefined) return opened(await bindings.reopen(binding, by));
      if (path !== undefined && binding === undefined) return opened(await bindings.open(path, by, { open }));
      throw invalid('folder.open: a path or a binding');
    },
    'folder.list': ({ binding, path }, by) =>
      on(binding, path, by, async (folder) => {
        const listing = { status: 'listed' as const, ...(await files.listIn(folder, path)) };
        const now = await bindings.check(binding, by, { repository: true });
        if (!('refused' in now) || !OF_ANOTHER.has(now.refused)) return listing;
        // RW9 F4: another repository is there: the folder's files are listed, and what that repository ignores isn't said of them
        return { ...listing, entries: listing.entries.map((entry) => ({ ...entry, ignored: undefined })), ignoredUnknown: true as const };
      }),
    'folder.read': ({ binding, ...asked }, by) => on(binding, asked.path, by, async (folder) => ({ status: 'read' as const, ...(await files.readIn(folder, asked)) })),
    'folder.write': ({ binding, ...asked }, by, _client, op) => on(binding, asked.path, by, (folder) => files.writeIn(folder, asked, op?.opId)),
    'folder.writePart': ({ binding, part, ...asked }, by, _client, op) =>
      on(binding, asked.path, by, async (folder) => {
        if (!op) throw invalid('a save requires an operation');
        const content = files.saves.take(op, { binding, enrollment: by.enrollment, ...asked }, part);
        return typeof content === 'string' ? files.writeIn(folder, { ...asked, content }, op.opId) : content;
      }),
    'folder.watch': ({ binding, path }, by, client) =>
      on(binding, path, by, async (folder) => {
        follow(client);
        await files.watchIn({ ...folder, stands: async () => 'folder' in (await bindings.check(binding, by)) }, path, client.id);
        if (!followed.has(client.id)) await files.unwatchIn(folder, path, client.id);
        return { status: 'watching' as const, id: folder.id };
      }),
    'folder.entry': async ({ binding }, by) => {
      const answer = await bindings.entry(binding, by);
      return 'refused' in answer ? refused(answer.refused) : { status: 'stands', word: answer.word };
    },
    'folder.trust': async ({ binding }, by) => {
      const checked = await bindings.check(binding, by, { trust: true });
      if ('refused' in checked) return refused(checked.refused);
      if (!sessions) return refused('unreadable');
      const { path, still } = checked.folder;
      const opened = bindings.openedBy(by);
      const why = await setupReadsRefusal(path, where, opened, { trustFiles: true });
      if (why) return refused(why);
      try {
        const trust = await guardedTrust(sessions, path, where, opened, still);
        const now = await bindings.check(binding, by, { trust: true });
        return 'refused' in now ? refused(now.refused) : { status: 'read', trust };
      } catch (error) {
        if (error instanceof SetupReadRefused) return refused(error.reason);
        throw error;
      }
    },
    // a hold is the client's own, so it is given back whatever became of the folder or of the person's rights
    'folder.unwatch': async ({ binding, path }, _by, client) => {
      const stated = decodeBinding(binding);
      if (stated !== null) await files.unwatchIn({ id: idOf(stated) }, path, client.id);
    },
    'folder.git.diff': git['folder.git.diff'],
    'folder.git.changesSince': git['folder.git.changesSince'],
    'folder.git.commitDiff': git['folder.git.commitDiff'],
    'folder.git.branchCommits': git['folder.git.branchCommits'],
    'folder.git.watch': (input, by, client) => {
      follow(client);
      return git['folder.git.watch'](input, by, client, () => followed.has(client.id));
    },
    'folder.git.unwatch': async (input, by, client) => git['folder.git.unwatch'](input, by, client),
  };

  async function asked<N extends FolderAsk | FolderAct>(name: N, input: unknown, by: FolderAsker, client: ClientRef, op?: HandlerOp): Promise<CommandOutput<N>> {
    const read = commands[name].input.safeParse(input);
    if (!read.success) throw invalid(`${name}: ${read.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
    return answers[name](read.data as CommandInput<N>, by, client, op);
  }
  register('folder.asked', async ({ command, input, by }, { client }) => {
    const name = FOLDER_ASKS.find((ask) => ask === command);
    if (name === undefined) throw invalid(`folder.asked: no such command: ${command.slice(0, 64)}`);
    return asked(name, input, by, client);
  });
  register('folder.acted', async ({ command, input, by }, { client, op }) => {
    const name = FOLDER_ACTS.find((act) => act === command);
    if (name === undefined) throw invalid(`folder.acted: no such command: ${command.slice(0, 64)}`);
    if (op === undefined) throw new HostCommandError(ipcError('internal', 'folder.acted runs under an operation'));
    return asked(name, input, by, client, op);
  });
  // RW9 F5: where a terminal starts, for the endpoint. The start itself compares the folder again (./enter.ts).
  register('folder.place', async ({ binding, by }) => {
    const checked = await bindings.check(binding, by, { start: true });
    return 'refused' in checked ? refused(checked.refused) : { status: 'placed', path: checked.folder.path, anchor: checked.folder.anchor };
  });
  // The names an app calls are its own machine's to send to another one. Here nobody has judged who asks.
  for (const name of [...FOLDER_ASKS, ...FOLDER_ACTS]) {
    register(name, () => {
      throw new HostCommandError(ipcError('internal', `${name} is asked of another machine`));
    });
  }
}
