// Whether a folder is still the one this machine opened, and still that person's (RW9 F1, contract X7;
// docs/doperpowers/specs/2026-12-30-rw9-f1-binding-design.md, "The one check"). Every tool on a folder with no session
// asks `check` and acts on the `CheckedFolder` it gives, never on a path: the files service opens through its `still`
// (../files/service.ts), a process starts in it through `enter` (./enter.ts).
//
// Who asks is the endpoint's to judge, before any of this. Here, in order: the enrollment, the place (from the path
// alone, so a protected folder raises no prompt), then what stands there. An answer keeps nothing for the next one.
//
// Where the file system has no birth times, a folder removed and another made in its place may get its inode. While
// this process has held the folder open that can't be, since an inode in use isn't used again; it holds those on the
// machine's own disk (another disk it would keep from ejecting). A folder without a birth time that this run of the host
// hasn't opened for anyone is the same place and unproven: `unconfirmed`, until the person opens it again.
import { createHash, randomUUID } from 'node:crypto';
import { constants, realpathSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { lstat, open, realpath } from 'node:fs/promises';
import { basename, dirname, join, sep } from 'node:path';
import type { FolderAsker, FolderRepository } from '@shared/ipc/schema/folder';
import type { Binding, FolderReason, Placed } from '@shared/machine/folder-binding';
import { decodeBinding, digest, encodeBinding, idOf } from '@shared/machine/folder-statement';
import { discoverRepo, GitLayoutError, guardedFiles, POINTER_MAX, SetupReadRefused, type GitFiles, type GitRepo } from '@shared/machine/git-reads';
import { expandHome, isProtected, readableInside, walk, within, type Home } from '@shared/machine/home-folders';
import { coversHome } from '@shared/machine/machine-home';
import type { Anchor } from '@shared/machine/registry';
import { confirmOpened, NO_LINK, walk as walkNoLink, WALKED } from '../fs/no-link';
import { anchorOf } from '../index/anchor';

export interface FolderBindingsDeps {
  /** This machine's ref. */
  machine: string;
  where: Home;
  /** The machine's homes as the home-root rule reads them (`machineHomes`). */
  homes: () => readonly string[];
  /** The folders of the projects registered here: one outside the home can be opened by its own path. */
  projects: () => readonly string[];
  /** MAWS's own folders (../files/own.ts). */
  own: () => readonly string[];
  /** The anchor of what `stat` answers of a folder; a suite's file system with no birth times. */
  anchor?: (stat: Awaited<ReturnType<typeof statOf>>) => Anchor;
}

/** The checkout a checked folder is in, each of its three folders compared with what stood there when it was opened. */
export interface CheckedRepository {
  readonly top: Placed;
  readonly gitDir: Placed;
  readonly commonDir: Placed;
  readonly linked: boolean;
}

/** The folder a binding names, found to be that folder now. */
export interface CheckedFolder {
  readonly id: string;
  readonly path: string;
  /** What stands at `path`, as it was compared: an effect compares again with it, exactly. */
  readonly anchor: Anchor;
  /** Whether the folder at `path` is still that one: asked by an effect between what it opened and what it does. */
  still(): Promise<boolean>;
  /** Present where the check asked for it. */
  readonly repository?: CheckedRepository;
}

/** What a start needs of one: nothing of its files is read. */
export type StandingFolder = Pick<CheckedFolder, 'path' | 'anchor' | 'still'>;

export type Refused = { refused: FolderReason };
export type Checked = { folder: CheckedFolder } | Refused;
export type Opened = { binding: string; id: string; path: string; name: string; repository: FolderRepository | null; tools: boolean };

const statOf = (path: string) => lstat(path, { bigint: true });
const same = (a: Anchor, b: Anchor): boolean => a.dev === b.dev && a.ino === b.ino && a.birth === b.birth;
/** The folders held open where there are no birth times, at most. */
const HELD_MAX = 256;
const INDEX_MAX = 64 * 1024 * 1024;

export class FolderBindings {
  readonly #deps: FolderBindingsDeps;
  /** The home by its real path, as every binding and every descriptor names it. */
  readonly where: Home;
  readonly #anchor: (stat: Awaited<ReturnType<typeof statOf>>) => Anchor;
  /** The statements this run of the host made of folders with no birth time: the person isn't asked again in it. */
  readonly #made = new Set<string>();
  readonly #held = new Map<string, FileHandle>();
  /** Stands in a start's word for a birth time that isn't there: what this run found, it alone can find again. */
  readonly #run = randomUUID();

  constructor(deps: FolderBindingsDeps) {
    this.#deps = deps;
    this.where = { ...deps.where, home: realOf(deps.where.home) };
    this.#anchor = deps.anchor ?? anchorOf;
  }

  /** The folder at `path`, chosen by the person: opened and stated. This is what confirms an `unconfirmed` one. */
  async open(path: string, by: FolderAsker, options: { open?: boolean } = {}): Promise<Opened | Refused> {
    const place = await this.#resolve(path, by, options.open === true);
    if ('refused' in place) return place;
    const opened = this.openedBy(by, place.real);
    const at = await this.#at(place.real);
    if (typeof at === 'string') return { refused: at === 'nothing' ? 'no-folder' : at };
    let repository: { placed: NonNullable<Binding['repository']>; said: FolderRepository } | null;
    try {
      repository = await this.#repository(place.real, opened);
    } catch (error) {
      if (!(error instanceof SetupReadRefused || error instanceof GitLayoutError)) return { refused: 'unreadable' };
      repository = null; // a layout Git refuses, or one that leads into a folder not opened: the folder without its checkout
    }
    const binding: Binding = { machine: this.#deps.machine, enrollment: by.enrollment, folder: { path: place.real, anchor: at }, mount: await mountOf(place.real), ...(repository && { repository: repository.placed }) };
    const text = encodeBinding(binding);
    if (text === null) return { refused: 'unreadable' };
    if (at.birth === '0') this.#made.add(digest(text));
    for (const placed of [binding.folder, ...Object.values(binding.repository ?? {})]) await this.#hold(placed);
    return { binding: text, id: idOf(binding), path: place.real, name: basename(place.real) || place.real, repository: repository?.said ?? null, tools: !(await this.#outOfReach(place.real, opened)) };
  }

  /** `binding` asked about by the person's app: what `open` said of it, said again, where it is still so. */
  async reopen(text: string, by: FolderAsker): Promise<Opened | Refused> {
    const found = await this.#find(text, by);
    if ('refused' in found) return found;
    const { binding, path, id, opened } = found;
    const repository = await this.#repository(path, opened).catch(() => null);
    return { binding: text, id, path, name: basename(path) || path, repository: binding.repository && repository && this.#sameRepository(binding.repository, repository.placed) ? repository.said : null, tools: !(await this.#outOfReach(path, opened)) };
  }

  /**
   * The one check before a tool acts on a folder no session is in. `repository`: the act is Git's, so the checkout must
   * be the one it was too. `start`: nothing of the folder is read, a terminal starts there, which it may in a home too.
   * `trust`: inside home the setup card is already allowed even where tools aren't; elsewhere it gets no such exception.
   */
  async check(text: string, by: FolderAsker, options: { repository?: boolean; start?: boolean; trust?: boolean } = {}): Promise<Checked> {
    const found = await this.#find(text, by);
    if ('refused' in found) return found;
    const { binding, path, anchor, id, opened } = found;
    const setup = options.trust === true && within(path, this.where.home);
    if (!setup && options.start !== true && (await this.#outOfReach(path, opened))) return { refused: 'out-of-reach' };
    // The engine's reader normalizes the directory. That spelling must lead to this very folder too.
    if (options.trust && path !== path.normalize('NFC') && !(await this.#still(path.normalize('NFC'), anchor)())) return { refused: 'replaced' };
    let repository: CheckedRepository | undefined;
    if (options.repository === true) {
      const now = await this.#placed(path, opened).catch(() => null);
      if (binding.repository === undefined || now === null || !this.#sameRepository(binding.repository, now.placed)) {
        // the folder itself may have gone meanwhile, and then what was found is no word on its repository
        const again = await this.#find(text, by);
        if ('refused' in again) return again;
        return { refused: binding.repository !== undefined ? 'repository-replaced' : now === null ? 'no-repository' : 'repository-new' };
      }
      repository = { ...now.placed, linked: now.repo.gitDir !== now.repo.commonDir };
    }
    return { folder: { id, path, anchor, still: this.#still(path, anchor), ...(repository && { repository }) } };
  }

  /**
   * The word a chat's start in `text`'s folder names it by (RW9 F6). The start is an act the caller signs, and what is
   * signed is shown to others as the proof of who started the chat, so it carries this and no binding: a hash, which says
   * nothing of the folder and which `standing` alone compares, with the folder that is there.
   */
  async entry(text: string, by: FolderAsker): Promise<{ word: string } | Refused> {
    const checked = await this.check(text, by, { start: true });
    return 'refused' in checked ? checked : { word: await this.#wordOf(this.#who(by), checked.folder.path, checked.folder.anchor) };
  }

  /** A path-only spawn or a worktree just made for one. This word stays on the host; it can't open a folder. */
  async forLaunch(path: string): Promise<{ word: string; folder: StandingFolder } | null> {
    const anchor = await this.#at(path);
    if (typeof anchor === 'string') return null;
    await this.#hold({ path, anchor });
    const word = await this.#wordOf('launch', path, anchor);
    return { word, folder: { path, anchor, still: this.#still(path, anchor) } };
  }

  /** The folder at `path`, where it is the one `word` was given for: what `check` answers, for a start. */
  async standing(word: string, path: string, by: FolderAsker): Promise<{ folder: StandingFolder } | Refused> {
    if (!word.startsWith(`${this.#who(by)}.`)) return { refused: 'enrollment' };
    if (!this.#allowed(path)) return { refused: 'outside-home' };
    if (!readableInside(path, this.where, this.openedBy(by))) return { refused: 'protected' };
    const at = await this.#at(path);
    if (typeof at === 'string') return { refused: at === 'nothing' ? 'gone' : at };
    if (word !== (await this.#wordOf(this.#who(by), path, at))) return { refused: at.birth === '0' ? 'unconfirmed' : 'replaced' };
    return { folder: { path, anchor: at, still: this.#still(path, at) } };
  }

  /**
   * The folder at `path`, where it is still the one `word` was given for: a chat's that `standing` let start in it, whose
   * rights are a session's by now.
   */
  async again(word: string, path: string, signedPath = path): Promise<{ folder: StandingFolder } | Refused> {
    const at = await this.#at(path);
    if (typeof at === 'string') return { refused: at === 'nothing' ? 'gone' : at };
    // The launch record uses NFC. Hash the spelling the person opened, but only with the actual launch folder's
    // identity, and refuse a rename even where two different names would give the same NFC.
    if (path !== signedPath) {
      if (path !== signedPath.normalize('NFC') || !(await this.#still(signedPath, at)())) return { refused: 'replaced' };
    }
    if (word !== (await this.#wordOf(word.slice(0, word.indexOf('.')), signedPath, at))) return { refused: at.birth === '0' ? 'unconfirmed' : 'replaced' };
    return { folder: { path, anchor: at, still: this.#still(path, at) } };
  }

  /** Of a disk other than the home's its number too: another disk may be mounted in its place. */
  async #wordOf(who: string, path: string, { dev, ino, birth }: Anchor): Promise<string> {
    const disk = dev === (await this.#homeDevice()) ? 'home' : dev;
    return `${who}.${digest([path, disk, ino, birth === '0' ? this.#run : birth])}`;
  }

  #who(by: FolderAsker): string {
    return digest([this.#deps.machine, by.enrollment]).slice(0, 16);
  }

  #still = (path: string, anchor: Anchor) => async (): Promise<boolean> => {
    const at = await this.#at(path);
    return typeof at !== 'string' && same(at, anchor);
  };

  async dispose(): Promise<void> {
    const held = [...this.#held.values()];
    this.#held.clear();
    await Promise.all(held.map((handle) => handle.close().catch(() => {})));
  }

  /** The binding read, and what stands at its path found to be its folder. */
  async #find(text: string, by: FolderAsker): Promise<Refused | { binding: Binding; path: string; anchor: Anchor; id: string; opened: (folder: string) => boolean }> {
    const binding = decodeBinding(text);
    if (binding === null || binding.machine !== this.#deps.machine || binding.enrollment !== by.enrollment) return { refused: 'enrollment' };
    const { path, anchor } = binding.folder;
    const opened = this.openedBy(by);
    if (!this.#allowed(path)) return { refused: 'outside-home' };
    if (!readableInside(path, this.where, opened)) return { refused: 'protected' };
    const at = await this.#at(path);
    if (typeof at === 'string') return { refused: at === 'nothing' && (await this.#unmounted(binding)) ? 'unreadable' : at === 'nothing' ? 'gone' : at };
    const found = { binding, path, anchor: at, id: idOf(binding), opened };
    if (same(at, anchor)) return anchor.birth !== '0' || this.#made.has(digest(text)) ? found : { refused: 'unconfirmed' };
    if (await this.#unmounted(binding)) return { refused: 'unreadable' }; // the empty folder its disk mounts on
    const dated = at.birth !== '0' && anchor.birth !== '0';
    if (at.ino !== anchor.ino || (dated && at.birth !== anchor.birth)) return { refused: 'replaced' };
    // The device's number differs, as it may for a disk mounted again, or one of the two has no birth time. The disk the
    // home is on is the one this host runs from: no other can have come in its place, so there the rest is proof.
    return dated && at.dev === (await this.#homeDevice()) ? found : { refused: 'unconfirmed' };
  }

  /** What stands at `path`: a directory reached through no link, and one this process may read. */
  async #at(path: string): Promise<Anchor | 'nothing' | 'replaced' | 'unreadable'> {
    let handle: FileHandle | undefined;
    try {
      if (WALKED) await walkNoLink(path);
      handle = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | NO_LINK);
      await confirmOpened(handle.fd, path);
      return this.#anchor(await handle.stat({ bigint: true }));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      return code === 'ENOENT' || code === 'ENOTDIR' ? 'nothing' : code === 'ELOOP' ? 'replaced' : 'unreadable';
    } finally {
      await handle?.close();
    }
  }

  /** A folder under the home, or a registered project's own. */
  #allowed(path: string): boolean {
    return within(path, this.where.home) || this.#deps.projects().includes(path);
  }

  async #resolve(path: string, by: FolderAsker, open: boolean): Promise<Refused | { real: string }> {
    const named = this.#named(expandHome(path, this.where.home));
    if (named === null) return { refused: 'outside-home' };
    const resolved = await walk(named, this.where, { opened: this.openedBy(by), open });
    if (resolved.ok) return { real: resolved.real };
    if (resolved.reason !== 'outside-home' || !this.#deps.projects().includes(named)) return { refused: resolved.reason };
    const real = await realpath(named).catch(() => null);
    return real === null ? { refused: 'no-folder' } : real === named ? { real } : { refused: 'symlink-escape' };
  }

  /** The protected folders this person may read in: those they opened, and those `chosen` (just resolved for them) is in. */
  openedBy(by: FolderAsker, chosen?: string): (folder: string) => boolean {
    const listed = by.opened.map((folder) => this.#named(folder)!);
    return (folder) => (chosen !== undefined && within(chosen, folder)) || listed.some((at) => within(at, folder));
  }

  /** A path given by the home's own name (the folder browser's), which may be a link, by its real one. */
  #named(path: string | null): string | null {
    const { home } = this.#deps.where;
    return path !== null && home !== this.where.home && within(path, home) ? join(this.where.home, path.slice(home.length)) : path;
  }

  /**
   * The folders a chat or a terminal can start in and a tool of another machine gets nothing from, as for a session: a
   * home or what holds one, a chat's own folder, MAWS's own; and a folder in a repository whose top is one of these.
   */
  async #outOfReach(path: string, opened: (folder: string) => boolean): Promise<boolean> {
    const covered = (folder: string) => coversHome(folder, this.#deps.homes()) || this.#deps.own().some((own) => within(folder, own));
    if (covered(path)) return true;
    const repo = await discoverRepo(path, this.#files(opened)).catch((error: unknown) => (error instanceof GitLayoutError ? null : undefined));
    if (repo === undefined) return true; // its repository can't be told: read in a folder not opened, or not readable
    return repo !== null && repo.workTree !== null && covered(repo.workTree);
  }

  #files(opened: (folder: string) => boolean): GitFiles {
    return guardedFiles(this.where, opened);
  }

  async #repository(path: string, opened: (folder: string) => boolean): Promise<{ placed: NonNullable<Binding['repository']>; said: FolderRepository } | null> {
    const found = await this.#placed(path, opened);
    return found && { placed: found.placed, said: await repositorySaid(found.repo, found.placed.top.path, this.#files(opened)) };
  }

  /** Which checkout `path` is in. It reads none of its branch, commit or index (up to 64 MB): `check` asks before and after every read. */
  async #placed(path: string, opened: (folder: string) => boolean): Promise<{ repo: GitRepo; placed: NonNullable<Binding['repository']> } | null> {
    const repo = await discoverRepo(path, this.#files(opened));
    if (repo === null || repo.workTree === null) return null; // none, or a bare one: nothing is checked out
    // a work tree elsewhere (`core.worktree`) that doesn't lead back to it: Git run there reads another repository, or none
    if (repo.workTree !== path && (await discoverRepo(repo.workTree, this.#files(opened)))?.gitDir !== repo.gitDir) return null;
    const placed = async (at: string): Promise<Placed> => {
      const anchor = await this.#at(at);
      if (typeof anchor === 'string') throw new GitLayoutError(`not there: ${at}`);
      return { path: at, anchor };
    };
    const [top, gitDir, commonDir] = await Promise.all([placed(repo.workTree), placed(repo.gitDir), placed(repo.commonDir)]);
    return { repo, placed: { top, gitDir, commonDir } };
  }

  /** Whether a checkout is the one it was: each folder by its path and its device, inode and birth time, as the folder itself. */
  #sameRepository(was: NonNullable<Binding['repository']>, now: NonNullable<Binding['repository']>): boolean {
    return (['top', 'gitDir', 'commonDir'] as const).every((part) => {
      const [a, b] = [was[part], now[part]];
      return a.path === b.path && a.anchor.ino === b.anchor.ino && a.anchor.birth === b.anchor.birth && (a.anchor.birth !== '0' || a.anchor.dev === b.anchor.dev);
    });
  }

  /** Whether the disk the folder was on isn't mounted: its mount point is gone, or is a folder of the disk above it. */
  async #unmounted({ mount, folder }: Binding): Promise<boolean> {
    if (mount === sep) return false;
    const [at, above] = await Promise.all([statOf(mount).catch(() => null), statOf(dirname(mount)).catch(() => null)]);
    return at === null || (above !== null && at.dev === above.dev && String(at.dev) !== folder.anchor.dev);
  }

  #homeDevice(): Promise<string | null> {
    return statOf(this.where.home).then((stat) => String(stat.dev), () => null);
  }

  async #hold({ path, anchor }: Placed): Promise<void> {
    const key = `${anchor.dev}:${anchor.ino}`;
    if (anchor.birth !== '0' || this.#held.has(key) || this.#held.size >= HELD_MAX || anchor.dev !== (await this.#homeDevice())) return;
    const handle = await open(path, 'r').catch(() => null);
    if (handle === null) return;
    const stat = await handle.stat({ bigint: true }).catch(() => null);
    if (stat === null || `${stat.dev}:${stat.ino}` !== key || this.#held.has(key)) return handle.close();
    this.#held.set(key, handle);
  }
}

const realOf = (path: string): string => {
  try {
    return realpathSync.native(path);
  } catch {
    return path;
  }
};

/** The highest folder above `path`, or itself, on the same device: where its disk is mounted. */
async function mountOf(path: string): Promise<string> {
  let at = path;
  const { dev } = await statOf(path);
  while (at !== sep && (await statOf(dirname(at))).dev === dev) at = dirname(at);
  return at;
}

/** Where a checkout stands, from Git's own files: Git would read a config the person hasn't trusted yet. */
async function repositorySaid(repo: GitRepo, top: string, files: GitFiles): Promise<FolderRepository> {
  const line = async (path: string) => (await files.read(path, POINTER_MAX))?.toString('utf8').trim() ?? null;
  const pointed = await line(join(repo.gitDir, 'HEAD'));
  const ref = pointed === null ? null : (/^ref:\s*(.+)$/.exec(pointed)?.[1] ?? null);
  const head = ref === null ? pointed : !ref.startsWith('refs/') || ref.includes('..') ? null : ((await line(join(repo.gitDir, ref))) ?? (await line(join(repo.commonDir, ref))) ?? (await packedRef(repo, ref, files)));
  const index = await files.read(join(repo.gitDir, 'index'), INDEX_MAX);
  return {
    top,
    branch: ref?.startsWith('refs/heads/') === true ? ref.slice('refs/heads/'.length) : null,
    head: head !== null && /^[0-9a-f]{40,64}$/.test(head) ? head : null,
    index: index === null ? null : createHash('sha256').update(index).digest('hex'),
    linked: repo.gitDir !== repo.commonDir,
  };
}

async function packedRef(repo: GitRepo, ref: string, files: GitFiles): Promise<string | null> {
  const packed = (await files.read(join(repo.commonDir, 'packed-refs'), INDEX_MAX))?.toString('utf8') ?? '';
  for (const row of packed.split('\n')) if (row.endsWith(` ${ref}`)) return row.slice(0, row.indexOf(' '));
  return null;
}

/** Whether a protected folder other than those `folder` is in lies in it: `~/Library`, which holds the iCloud folders. */
export const holdsProtected = (folder: string, where: Home): boolean => isProtected(join(folder, 'Mobile Documents'), where);
