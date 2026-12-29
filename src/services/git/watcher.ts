// The repository watcher (C4 execution document, Interfaces "Git service" and M6): per repository root, one recursive
// `fs.watch` on the root and one on the git dir when it lies outside the root (a linked worktree's lives under the
// common dir's `worktrees/<name>/`), and for a linked worktree one on the common dir for the refs, packed-refs and
// config it shares. Paths are classified (writes inside a linked worktree nested under the root are that worktree's, so
// are those inside a repository nested in an untracked directory, a submodule's git dir counts as the worktree, and a ref
// counts only when it can move this root's status), a 250 ms trailing debounce capped at 1 s gathers them, at most one
// `git status` runs per root with one re-run for whatever arrived meanwhile, and `git.changed` carries the fresh status
// only when the compared projection moved. The projection is the status's own facts plus the size and mtime of every
// listed file, so a second content write to an already-dirty file emits although its porcelain line is unchanged (C8a's
// ask), while a save that leaves bytes and mtime as they were is silent. An untracked directory is one porcelain line
// (`dir/`) whose own mtime moves only when its entries do, so each file an event touched beneath it joins the
// projection too, for as long as the directory stays listed untracked, up to INNER_CAP files per root; a touched file
// beyond the cap is not kept and counts as a change. Watches are ref-counted per root by the
// directories each owner (the requesting window) passed, and an owner's are released together when it goes; the first
// watch of a root emits its status as `initial`.
// P5 O3-E M1 (Interfaces §B): the recursive watch is the platform's (`recursiveWatch`): on Linux the watch tree, each
// call given a prune (the root's: what git ignores, its git dir's object stores and the checkouts nested in it; a git
// dir or common dir outside it: the object stores alone). A tree that runs out of inotify's watches or instances puts
// its root in `polling`: its watches closed, `git status` read every POLL_MS (twice that after a timeout) until the
// root is unwatched. An event with no filename (the tree's reconcile, a poll) also re-reads the cached facts of the
// files beneath untracked directories, which no porcelain line shows a content write to.
// #908: the watch is the fast path; under it a root no pass has read for RECHECK_MS is read again, as an event with no
// filename would have it read (FSEvents drops some events outright, and no stat cheaper than `git status` sees a write
// anywhere in a worktree). One timer for the watcher while it holds a root, every RECHECK_TICK_MS: the roots due are read
// one at a time (none in flight, none with a pass pending, none polling or backed off after a timeout), and the next tick
// waits at least RECHECK_SHARE times as long as that sweep took, so these reads take at most about a thirtieth of the time however
// many roots are held. A lost event costs RECHECK_MS and a tick or so; a root that events keep fresh is not re-read.
// perf-under-load M19 (board 951; docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, Design §7a, DL-53): the
// re-read follows what can be seen, and whether this Mac's file events arrive. Each hold says whether its holder is shown
// (a request that says nothing is shown); a root is shown while any of its holds is. A shown root is re-read every
// SHOWN_RECHECK_MS, a root only listed never. While the Mac has missed a file event within MISS_WINDOW_MS, #908's timings
// return: a shown root every RECHECK_MS, a listed one every LISTED_RECHECK_MS. A miss is a timed re-read that finds the
// projection moved with no event for the root since the read before, nor within MISS_GRACE_MS after (an event that is
// only late is no miss); its time is kept by `misses` (mawsd's directory, so
// a restart remembers it), and the first of each day (UTC) is a line of the log. A root is read at once when it becomes
// shown, and once when a session whose folder is in it ends a turn (`turnEnded`), at most once per TURN_READ_MS.
// What git ignores is read when the root's tree first asks and rebuilt when its inputs change (the final review's
// finding 3): a `.gitignore` anywhere in the tree, the common dir's `info/exclude` and the git dir's HEAD rebuild it at
// once, then ask the tree for one pass, which watches every directory the new rules admit; a rebuild is one in flight
// and one more for whatever changed during it. The index (a force-add, a switch's other half) only marks it stale: the
// slow timer's next pass rebuilds it once before it walks, since an agent running git in a loop rewrites the index
// all the time: at most one rebuild per period, whoever writes it (MAWS's own scm.stage and scm.commit included). This
// watcher's own reads write no index (the runner's GIT_OPTIONAL_LOCKS=0, which `git status` honours, and the diffs'
// diff.autoRefreshIndex=false), so status → index → rebuild → pass → status cannot start on its own. A directory the
// new rules ignore stays watched.
import { constants } from 'node:fs';
import { access, readdir, readFile, readlink, realpath, stat } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { isExhaustion, recursiveWatch } from '@shared/fs/watch-tree';
import type { GitChangeReason, GitChanged, GitStatus } from '@shared/ipc/schema/git';
import { count } from '@shared/perf/load-probe'; // perf-under-load M19: `git.missed`, the counted scene's reading
import { ReleaseFences } from '../release-fences';
import { inMemoryMisses, type MissMemory } from './miss-memory';
import { GIT_TIMEOUT_MS, GitTimeoutError } from './runner';

export type WatchFn = (
  path: string,
  options: {
    recursive: boolean;
    prune?: (dir: string) => boolean | Promise<boolean>; // `dir` relative to `path`; true: never walk it
    beforeReconcile?: () => Promise<void> | void; // the tree's slow pass waits on it (the root's rules rebuilt when stale)
  },
  listener: (event: string, filename: string | null) => void,
) => { close(): void; on(event: 'error', listener: (error: Error) => void): unknown; reconcileNow?(): void };

export interface FileFacts {
  size: number;
  mtimeMs: number;
}

export interface GitWatcherDeps {
  status(directory: string): Promise<GitStatus>;
  emit(change: GitChanged): void;
  watch?: WatchFn;
  statFile?(path: string): Promise<FileFacts | null>;
  linkedWorktrees?(commonDir: string): Promise<string[]>; // absolute paths; the common dir's `worktrees/*/gitdir` by default
  isRepository?(directory: string): Promise<boolean>; // whether git reads the directory as a repository of its own; isNestedRepository by default
  ignored?(root: string): Promise<(dir: string) => Promise<boolean>>; // what git ignores under the root (`gitIgnored`); nothing without it
  // P5 O3-E M2: a root's first watch and its last release, one line each (`[git] watching <root>`, `[git] released
  // <root>`), so an operator sees the checkouts working in mawsd's log; none unless given
  log?(line: string): void;
  misses?: MissMemory; // M19: when this Mac last missed a file event; kept in memory alone by default
}

const DEBOUNCE_MS = 250;
export const INNER_CAP = 2_000; // files beneath untracked directories whose facts a root keeps (an unignored node_modules)
const MAX_WAIT_MS = 1000; // the longest a debounce window runs from its first event
const BACKOFF_MS = 5000; // after a status timeout, until a status succeeds
export const POLL_MS = 5_000; // a polling root's status period, doubled after a timeout until a status succeeds
export const RECHECK_MS = 5_000; // after a recent miss, a shown root no pass has read for this long is read again
export const SHOWN_RECHECK_MS = 60_000; // M19: a shown root's re-read on a Mac with no recent miss
export const LISTED_RECHECK_MS = 60_000; // M19: a listed root's re-read after a recent miss (none otherwise)
export const MISS_WINDOW_MS = 24 * 3_600_000; // M19: how long a miss keeps #908's timings
export const TURN_READ_MS = 5_000; // M19: a turn's end reads a root at most once per this
export const MISS_GRACE_MS = 2_000; // M19: a change a timed re-read found is a miss only if no event for the root follows within this
export const RECHECK_TICK_MS = 1_000; // how often the roots due are looked for
const RECHECK_SHARE = 30; // after a sweep, the next waits at least this many times as long as it took
// When several kinds of path changed in one window, the event names the weightiest; HEAD moving outranks them all.
const WEIGHT: Record<Exclude<GitChangeReason, 'initial'>, number> = { worktree: 0, index: 1, refs: 2, head: 3 };

// A path inside the git dir, relative to it. `config` holds the upstream and the remote URL (`branch -u`,
// `remote set-url`), so it counts as `refs`, and so does a reftable repository's `reftable/`, where every ref lives,
// HEAD's too. Git's own `*.lock` files are ignored here, and only here; so are the object stores, git's and git-lfs's
// (whose clean filter runs under `git status` and writes under `lfs/`).
export function classifyGitPath(sub: string): Exclude<GitChangeReason, 'initial'> | null {
  if (sub.endsWith('.lock') || under(sub, 'objects') || under(sub, 'lfs')) return null;
  if (sub === 'HEAD' || sub === 'ORIG_HEAD' || sub === 'MERGE_HEAD') return 'head';
  if (sub === 'index') return 'index';
  if (sub === 'packed-refs' || sub.startsWith('refs/') || sub === 'config' || under(sub, 'reftable')) return 'refs';
  if (SUBMODULE.test(sub)) return 'worktree';
  return null;
}

// P4 W2-B (tracker 2026-09-30, git watcher blind spots): a submodule's git dir is `modules/<name>/`, the name possibly
// holding '/', and a nested submodule's lies under its parent's own `modules/`. The parent's status reads each one's HEAD,
// index and refs for the gitlink's line, so its HEAD, its reflog's `logs/HEAD` (which a commit on a branch moves while the
// HEAD file stays), its index and its reftable count, as the worktree: the gitlink is a worktree entry of the parent's.
const SUBMODULE = /^modules\/.+\/(?:HEAD|index|reftable(?:\/.*)?)$/;

// A path inside a linked worktree's common dir, relative to it: only what the worktree shares — branch and
// remote-tracking refs, packed-refs, config. The main worktree's own HEAD and index there are not this worktree's.
function classifyCommonPath(sub: string): 'refs' | null {
  return classifyGitPath(sub) === 'refs' ? 'refs' : null;
}

// A path under the root, relative to it; `gitDirRel` is the git dir relative to the root when it lies inside (`.git`).
// Everything outside the git dir is the worktree, a tracked `Cargo.lock` or `yarn.lock` included.
export function classifyRootPath(rel: string, gitDirRel: string | null): Exclude<GitChangeReason, 'initial'> | null {
  if (gitDirRel !== null && (rel === gitDirRel || rel.startsWith(`${gitDirRel}/`))) return rel === gitDirRel ? null : classifyGitPath(rel.slice(gitDirRel.length + 1));
  if (rel === '.git') return null; // a linked worktree's `.git` pointer file
  return 'worktree';
}

// Whether a ref event (a path in the common dir, relative to it) can move this status: the branch's own ref, the
// upstream's, the stash; `packed-refs` and `config` may hold any of them. A directory above one of them (an event
// naming `refs/heads`) counts. The upstream is git's short name, which drops `refs/remotes/` or `refs/heads/`, or only
// `refs/` for a ref elsewhere (a remote fetched into `refs/custom/<remote>/*` tracks as `custom/<remote>/main`), so all
// three readings count. Only the namespaces that cannot hold a status's ref under another name (other branches, other
// remote-tracking refs, tags, notes) are ruled out; a ref anywhere else counts. The per-worktree HEAD and index are not refs.
// A reftable repository's tables may hold any ref and their names carry none, so they always count.
const RULED_OUT = ['refs/heads', 'refs/remotes', 'refs/tags', 'refs/notes'];
export function refMatters(sub: string, status: Pick<GitStatus, 'branch' | 'upstream'>): boolean {
  if (sub === 'packed-refs' || sub === 'config' || under(sub, 'reftable')) return true;
  const refs = ['refs/stash'];
  if (status.branch !== null) refs.push(`refs/heads/${status.branch}`);
  if (status.upstream !== null) refs.push(`refs/remotes/${status.upstream}`, `refs/heads/${status.upstream}`, `refs/${status.upstream}`);
  if (refs.some((ref) => under(ref, sub))) return true;
  return sub.startsWith('refs/') && !RULED_OUT.some((ns) => under(sub, ns));
}

// The engine's linked worktrees, and MAWS's, live at `<root>/.claude/worktrees/<name>` (its runtime exclude reads
// `**/.claude/worktrees/`, at any depth).
const ENGINE_WORKTREE = /(^|\/)\.claude\/worktrees\/[^/]+\//;

// Whether a root-relative path lies inside another checkout nested under the root, whose files git never reads as the
// root's: a linked worktree of the engine's layout (known before git has registered it), one the common dir lists
// (`nested`, root-relative), a repository a pass found in an untracked directory (`clones`, root-relative), or a nested
// checkout's own `.git`. The nested checkout's directory itself appearing or going stays the root's.
export function insideNestedCheckout(rel: string, nested: readonly string[], clones: readonly string[]): boolean {
  return ENGINE_WORKTREE.test(rel) || rel.endsWith('/.git') || within(rel, nested) || within(rel, clones);
}

function within(rel: string, dirs: readonly string[]): boolean {
  return dirs.some((dir) => rel.startsWith(`${dir}/`));
}

// Whether an event's path names the directory itself, its `.git`, or a directory above it.
function names(rel: string, dir: string): boolean {
  return rel === dir || rel === `${dir}/.git` || dir.startsWith(`${rel}/`);
}

// The common dir's `worktrees/<name>/gitdir` names each linked worktree's `.git`: its registration, which `worktree
// add` writes and `remove` and `prune` delete, and what an event re-reads the list on.
function registration(sub: string): boolean {
  return /^worktrees(\/[^/]+(\/gitdir)?)?$/.test(sub);
}

// Every linked worktree the common dir registers, by absolute path (a relative `gitdir`, `worktree.useRelativePaths`,
// resolved against its own directory); none when the common dir has no `worktrees/`.
async function readLinkedWorktrees(commonDir: string): Promise<string[]> {
  const dir = join(commonDir, 'worktrees');
  const names = await readdir(dir).catch(() => [] as string[]);
  const paths = await Promise.all(
    names.map(async (name) => {
      const pointer = await readFile(join(dir, name, 'gitdir'), 'utf8').catch(() => null);
      if (pointer === null || pointer.trim() === '') return null;
      const path = dirname(resolve(dir, name, pointer.trim()));
      return realpath(path).catch(() => path);
    }),
  );
  return paths.filter((path): path is string => path !== null);
}

// P4 W2-B review fix: whether git reads the directory as a repository of its own while it lists untracked files, as
// dir.c's is_nonbare_repository_dir does: its `.git` is a git directory, or a gitfile (`gitdir: <path>`, relative to
// the gitfile's directory) naming one; a `.git` file git cannot read counts too, the side git takes. An empty `.git`
// directory, a junk file or a repository not yet given its HEAD is not one: git enters the directory as any other.
export async function isNestedRepository(directory: string): Promise<boolean> {
  const dotGit = join(directory, '.git');
  const kind = await stat(dotGit).catch(() => null);
  if (kind === null) return false;
  if (kind.isDirectory()) return isGitDirectory(dotGit);
  if (!kind.isFile()) return false;
  const text = await readFile(dotGit, 'utf8').catch(() => null);
  if (text === null) return true;
  if (!text.startsWith('gitdir: ')) return false;
  return isGitDirectory(resolve(directory, text.slice('gitdir: '.length).replace(/[\r\n]+$/, '')));
}

// setup.c's is_git_directory: a HEAD that is a symlink into `refs/`, a `ref: refs/…` or an object name, and `objects/`
// and `refs/` in the common dir (the one `commondir` names, for a linked worktree's git dir).
async function isGitDirectory(dir: string): Promise<boolean> {
  const head = join(dir, 'HEAD');
  const link = await readlink(head).catch(() => null);
  const text = link === null ? await readFile(head, 'utf8').catch(() => null) : null;
  const valid = link !== null ? link.startsWith('refs/') : text !== null && (/^ref:\s*refs\//.test(text) || /^(?:[0-9a-f]{40})/i.test(text));
  if (!valid) return false;
  const common = await readFile(join(dir, 'commondir'), 'utf8').then((path) => resolve(dir, path.replace(/[\r\n]+$/, '')), () => dir);
  const searchable = (path: string) => access(path, constants.X_OK).then(() => true, () => false);
  const [objects, refs] = await Promise.all([searchable(join(common, 'objects')), searchable(join(common, 'refs'))]);
  return objects && refs;
}

function under(path: string, dir: string): boolean {
  return path === dir || path.startsWith(`${dir}/`);
}

// A git dir's object stores, relative to it: git's and git-lfs's, whose every path classifies null.
function objectStore(sub: string): boolean {
  return sub === 'objects' || sub === 'lfs';
}

// Who holds a watch: main passes the requesting client's id (`ClientRef.id`); '' is a caller without a client.
export type WatchOwner = string;

interface Root {
  root: string;
  name: string; // RW9 F4: as the log says it; a folder no session is in isn't named there
  count: number;
  closed: boolean;
  handles: { close(): void }[];
  timer: NodeJS.Timeout | null;
  windowStart: number | null; // when the pending debounce window's first event arrived
  inFlight: boolean;
  again: boolean;
  pending: Set<Exclude<GitChangeReason, 'initial'>>;
  touched: Set<string>; // worktree paths (root-relative) the pending events named
  inner: Map<string, FileFacts | null>; // touched files beneath an untracked directory, as last read
  last: { status: GitStatus; projection: string };
  backoff: boolean;
  failing: boolean;
  retry: boolean; // the pending pass is the one automatic retry after a timeout; a new event clears it
  nested: string[]; // the linked worktrees under the root, root-relative
  nestedRead: 'idle' | 'reading' | 'again';
  clones: string[]; // the repositories nested in the status's untracked directories that a pass found, root-relative
  state: 'events' | 'polling'; // polling once a watch ran out of inotify's budget, until the root closes
  pollTimer: NodeJS.Timeout | null;
  active: Promise<void> | null; // the status pass running now
  rescan: boolean; // the pending pass re-reads every cached fact beneath untracked directories
  tree: { reconcileNow?(): void } | null; // the root's own watch, asked for a pass once its rules are rebuilt
  ignores: Ignores;
  readAt: number; // when the last pass (or the watch's own status) began reading
  shown: number; // M19: of `count`, the holds whose holder is shown
  timed: boolean; // M19: the pending pass is a timed re-read (the sweep's)
  heard: boolean; // M19: an event arrived for the root since the last pass began
  turnAt: number; // M19: when a turn's end last read it (0: never)
  turnTimer: NodeJS.Timeout | null; // M19: the trailing read for turn ends within TURN_READ_MS of the last
  suspect: NodeJS.Timeout | null; // M19: a timed re-read found a change no event told; a miss unless an event comes within MISS_GRACE_MS
}

// what the log says of a failure; the words of one can name the folder
const why = ({ name, root }: Pick<Root, 'name' | 'root'>, error: unknown): string => (name === root ? `: ${error instanceof Error ? error.message : String(error)}` : '');

type Prune = (dir: string) => Promise<boolean>;

// What git ignores under a root, as its tree's prune reads it.
interface Ignores {
  snapshot: Promise<Prune> | null; // null until the tree first asks (never on macOS, whose watch takes no prune)
  building: Promise<void> | null; // a rebuild in flight, swapped in once read
  again: boolean; // an input changed during it: one more read follows
  stale: boolean; // the index moved since the snapshot was read: rebuilt before the slow timer's next pass
  pass: boolean; // a rule changed: the tree asked for one pass once the reads end
}

export class GitWatcher {
  private readonly roots = new Map<string, Root>();
  private readonly owners = new Map<WatchOwner, Map<string, { root: string; count: number; shown: number }>>(); // by directory; `shown` of `count`
  private readonly releases = new ReleaseFences<WatchOwner>(); // a watch in flight across its owner's release holds nothing
  private readonly watchFn: WatchFn;
  private readonly statFile: (path: string) => Promise<FileFacts | null>;
  private readonly linkedWorktrees: (commonDir: string) => Promise<string[]>;
  private readonly isRepository: (directory: string) => Promise<boolean>;
  private recheck: NodeJS.Timeout | null = null; // while some root is held and no sweep runs
  private sweeping = false;
  private readonly misses: MissMemory;

  constructor(private readonly deps: GitWatcherDeps) {
    this.misses = deps.misses ?? inMemoryMisses();
    this.watchFn = deps.watch ?? recursiveWatch();
    this.statFile = deps.statFile ?? ((path) => stat(path).then((s) => ({ size: s.size, mtimeMs: s.mtimeMs }), () => null));
    this.linkedWorktrees = deps.linkedWorktrees ?? readLinkedWorktrees;
    this.isRepository = deps.isRepository ?? isNestedRepository;
  }

  // Resolves the directory's status (failing as `status` fails, with nothing registered), then counts one more watcher
  // on its root, opening the root's watches when it is the first.
  // A watch whose owner was released while its status was being read (the window navigated or closed meanwhile) answers
  // the status and holds nothing: its page is gone and could never unwatch.
  // The owner's release fence is taken at once, before the first await (registerGitHandlers relies on it).
  // M19: `shown`, whether the holder is shown (a request that says nothing is); a held root that becomes shown is read at once.
  // RW9 F4: `unnamed`, a watch for a folder no session is in: where it opens the root, no log says which.
  watch(directory: string, owner: WatchOwner = '', shown = true, unnamed = false): Promise<GitStatus> {
    return this.releases.hold(owner, async (released) => {
      const status = await this.deps.status(directory);
      const [projection, nested] = await Promise.all([this.project(status, new Map()), this.nestedUnder(status)]);
      if (released()) return status;
      this.adopt(directory, owner, status, projection, nested, shown, unnamed);
      return status;
    });
  }

  private adopt(directory: string, owner: WatchOwner, status: GitStatus, projection: string, nested: string[], shown: boolean, unnamed: boolean): void {
    let root = this.roots.get(status.repoRoot);
    const held = root !== undefined;
    if (!root) {
      root = this.open(status, projection, nested, unnamed);
      this.deps.emit({ repoRoot: root.root, status, reason: 'initial' });
    }
    root.count++;
    if (shown && root.shown++ === 0 && held) this.rescanNow(root); // M19: it becomes shown
    let directories = this.owners.get(owner);
    if (!directories) this.owners.set(owner, (directories = new Map()));
    const entry = directories.get(directory);
    directories.set(directory, { root: status.repoRoot, count: (entry?.count ?? 0) + 1, shown: (entry?.shown ?? 0) + (shown ? 1 : 0) });
  }

  // One watcher fewer for the directory's root; the last closes the root's watches. A directory the owner never
  // watched, or already released as often as it watched it, is a no-op. M19: the hold given back is one of `shown`'s
  // kind; an owner holding none of that kind gives back nothing.
  unwatch(directory: string, owner: WatchOwner = '', shown = true): void {
    const directories = this.owners.get(owner);
    const entry = directories?.get(directory);
    if (!directories || !entry) return;
    if (shown ? entry.shown === 0 : entry.count === entry.shown) return; // none of that kind: nothing to give back
    if (shown) entry.shown--;
    if (--entry.count === 0) directories.delete(directory);
    this.drop(entry.root, 1, shown ? 1 : 0);
  }

  // Everything the owner still holds (its window closed or reloaded without unwatching).
  release(owner: WatchOwner): void {
    this.releases.release(owner);
    const directories = this.owners.get(owner);
    this.owners.delete(owner);
    for (const entry of directories?.values() ?? []) this.drop(entry.root, entry.count, entry.shown);
  }

  // M19: a session whose folder is one of `directories` ended a turn: each held root they lie in is read once, unless a
  // turn's end read it less than TURN_READ_MS ago; those within it are read once when it ends. A folder is matched to the innermost held root that holds it, or to the
  // root a watch of that very spelling found (a symlinked spelling); a folder in no held root reads nothing.
  turnEnded(directories: readonly string[]): void {
    const now = Date.now();
    const roots = new Set<Root>();
    for (const directory of directories) {
      const spelled = [...this.owners.values()].map((held) => held.get(directory)?.root).find((root) => root !== undefined);
      const inside = [...this.roots.values()].filter((root) => directory === root.root || directory.startsWith(`${root.root}/`)).sort((a, b) => b.root.length - a.root.length)[0];
      const root = (spelled !== undefined ? this.roots.get(spelled) : undefined) ?? inside;
      if (root) roots.add(root);
    }
    for (const root of roots) {
      if (root.turnAt !== 0 && now - root.turnAt < TURN_READ_MS) {
        // within the limit: one trailing read when it ends, for however many ends came meanwhile
        root.turnTimer ??= setTimeout(() => {
          root.turnTimer = null;
          if (root.closed) return;
          root.turnAt = Date.now();
          this.rescanNow(root);
        }, root.turnAt + TURN_READ_MS - now);
        continue;
      }
      root.turnAt = now;
      this.rescanNow(root);
    }
  }

  // M19: a read now that also re-reads the facts of the known files beneath untracked directories, as a timed re-read
  // does (no porcelain line shows a content write to one)
  private rescanNow(root: Root): void {
    root.rescan = true;
    this.refreshNow(root.root);
  }

  // E6: re-read a watched root now rather than after the debounce (a mutation from the panel just moved it). The pending
  // window is cancelled and its reasons ride this pass; a status in flight is followed by exactly one more. The pass is
  // the ordinary one, so it emits only when the projection moved and `last` stays the watcher's alone. A root nobody
  // watches has nobody to tell: nothing runs.
  refreshNow(repoRoot: string): void {
    const root = this.roots.get(repoRoot);
    if (!root || root.closed) return;
    if (root.timer) clearTimeout(root.timer);
    root.timer = null;
    root.windowStart = null;
    root.retry = false; // as an event does: this pass replaces a pending retry after a timeout
    if (root.inFlight) root.again = true;
    else void this.refresh(root);
  }

  dispose(): void {
    for (const root of [...this.roots.values()]) this.close(root);
    this.owners.clear();
  }

  private drop(repoRoot: string, count: number, shown: number): void {
    const root = this.roots.get(repoRoot);
    if (root) root.shown -= shown;
    if (!root || (root.count -= count) > 0) return;
    this.close(root);
    this.deps.log?.(`[git] released ${root.name}`);
  }

  private open(status: GitStatus, projection: string, nested: string[], unnamed: boolean): Root {
    const root: Root = {
      root: status.repoRoot,
      name: unnamed ? 'a folder' : status.repoRoot,
      count: 0,
      closed: false,
      handles: [],
      timer: null,
      windowStart: null,
      inFlight: false,
      again: false,
      pending: new Set(),
      touched: new Set(),
      inner: new Map(),
      last: { status, projection },
      backoff: false,
      failing: false,
      retry: false,
      nested,
      nestedRead: 'idle',
      clones: [],
      state: 'events',
      pollTimer: null,
      active: null,
      rescan: false,
      tree: null,
      ignores: { snapshot: null, building: null, again: false, stale: false, pass: false },
      readAt: Date.now(),
      shown: 0,
      timed: false,
      heard: false,
      turnAt: 0,
      turnTimer: null,
      suspect: null,
    };
    const inside = relative(root.root, status.gitDir);
    const gitDirRel = inside !== '' && !inside.startsWith('..') && !isAbsolute(inside) ? inside.split(sep).join('/') : null;
    const onError = (error: Error) => {
      if (isExhaustion(error)) return this.poll(root, error.code);
      console.warn(`[git] watch failed under ${root.name}${why(root, error)}`);
    };
    // A path in the git dir or the common dir, relative to it; `common`: the directory is the common dir, where the
    // linked worktrees are registered.
    // `own`: the directory is this root's git dir (its HEAD and index are the root's).
    const onGitPath = (sub: string, reason: Exclude<GitChangeReason, 'initial'> | null, common: boolean, own: boolean) => {
      if (common && registration(sub)) this.readNested(root, status);
      if ((own && sub === 'HEAD') || (common && sub === 'info/exclude')) this.ignoresChanged(root);
      else if (own && sub === 'index') root.ignores.stale = true;
      this.changed(root, reason, null, sub);
    };
    const gitDirIsCommon = status.gitDir === status.commonDir;
    const ignored = this.ignoredUnder(root);
    // The root's prune: inside its git dir only the object stores (refs/, worktrees/ and logs/ are read), elsewhere the
    // nested checkouts, whose every event is dropped below and which git lists as one untracked entry rather than as
    // ignored, and then what git ignores.
    const rootPrune = (rel: string): boolean | Promise<boolean> => {
      if (gitDirRel !== null && under(rel, gitDirRel)) return rel !== gitDirRel && objectStore(rel.slice(gitDirRel.length + 1));
      if (ENGINE_WORKTREE.test(`${rel}/`) || root.nested.includes(rel)) return true;
      return ignored(rel);
    };
    // A watch that cannot open (the directory vanished since its status was read) fails this call and leaves no root.
    try {
      const beforeReconcile = () => this.ignoresBeforePass(root);
      const rootWatch = this.watchFn(root.root, { recursive: true, prune: rootPrune, beforeReconcile }, (_event, filename) => {
        if (filename === null) return this.rescan(root, 'worktree');
        const rel = filename.split(sep).join('/');
        if (gitDirRel !== null && rel.startsWith(`${gitDirRel}/`)) return onGitPath(rel.slice(gitDirRel.length + 1), classifyRootPath(rel, gitDirRel), gitDirIsCommon, true);
        // An event naming a found repository's directory, its `.git` or a directory above it (a rename names only what
        // moved, never what lay beneath) forgets it, so a replacement's writes count at once; a pass finds a repository
        // still there again from the next write beneath it, for one status.
        if (root.clones.some((dir) => names(rel, dir))) root.clones = root.clones.filter((dir) => !names(rel, dir));
        if (insideNestedCheckout(rel, root.nested, root.clones)) return;
        if (rel === '.gitignore' || rel.endsWith('/.gitignore')) this.ignoresChanged(root);
        this.changed(root, classifyRootPath(rel, gitDirRel), rel);
      });
      root.handles.push(rootWatch);
      root.tree = rootWatch;
      rootWatch.on('error', onError);
      if (gitDirRel === null) {
        const gitDirWatch = this.watchFn(status.gitDir, { recursive: true, prune: objectStore }, (_event, filename) => {
          if (filename === null) return this.rescan(root, 'index');
          const sub = filename.split(sep).join('/');
          onGitPath(sub, classifyGitPath(sub), gitDirIsCommon, true);
        });
        root.handles.push(gitDirWatch);
        gitDirWatch.on('error', onError);
      }
      // A linked worktree's branch and remote-tracking refs, packed-refs and config live in the common dir: a push from
      // the worktree or a fetch anywhere moves ahead/behind there and nowhere else. One recursive watch filtered to
      // those paths, rather than separate watches on `refs/` and `packed-refs`, since `packed-refs` may not exist yet
      // (a watch on a missing file cannot open) and `config` sits beside them.
      if (status.isWorktree) {
        const commonWatch = this.watchFn(status.commonDir, { recursive: true, prune: objectStore }, (_event, filename) => {
          if (filename === null) return this.rescan(root, 'refs');
          const sub = filename.split(sep).join('/');
          onGitPath(sub, classifyCommonPath(sub), true, false);
        });
        root.handles.push(commonWatch);
        commonWatch.on('error', onError);
      }
    } catch (error) {
      for (const handle of root.handles) handle.close();
      throw error;
    }
    this.roots.set(root.root, root);
    this.deps.log?.(`[git] watching ${root.name}`);
    this.armRecheck(RECHECK_TICK_MS);
    // FSEvents starts its stream asynchronously, and the status above was read before the watch opened: one pass after
    // the debounce closes both gaps (the store watcher's settle rescan, M2, for the same reason).
    this.schedule(root);
    return root;
  }

  // What git ignores under the root, read the first time the root's tree asks (never, where the watch takes no prune),
  // and answered from the latest snapshot from then on. A root whose listings fail is watched whole rather than missed.
  private ignoredUnder(root: Root): Prune {
    return async (dir) => {
      if (!this.deps.ignored) return false;
      if (root.ignores.snapshot === null) void this.rebuildIgnores(root, true);
      return (await root.ignores.snapshot!)(dir);
    };
  }

  private readIgnores(repoRoot: string): Promise<Prune> {
    return this.deps.ignored!(repoRoot).catch((): Prune => async () => false);
  }

  // A rule changed: rebuilt now, then one pass of the tree. Nothing to rebuild while the tree never asked.
  private ignoresChanged(root: Root): void {
    const ignores = root.ignores;
    if (ignores.snapshot === null || root.closed) return;
    ignores.pass = true;
    if (ignores.building) ignores.again = true;
    else void this.rebuildIgnores(root);
  }

  // The tree's slow pass is about to walk: a snapshot the index made stale is rebuilt first (a rebuild under way is
  // waited for).
  private ignoresBeforePass(root: Root): Promise<void> | undefined {
    const ignores = root.ignores;
    if (ignores.building) return ignores.building;
    if (ignores.stale && ignores.snapshot !== null && !root.closed) return this.rebuildIgnores(root);
    return undefined;
  }

  // One read in flight, and one more for whatever changed during it; a later read is swapped in once read, so the tree
  // never waits on git for it (`first`, the tree's first ask, waits on its own). A rule changed meanwhile asks the tree
  // for one pass at the end.
  private rebuildIgnores(root: Root, first = false): Promise<void> {
    const ignores = root.ignores;
    const build = async () => {
      do {
        ignores.again = false;
        ignores.stale = false; // what moves from here on is after this read began
        const next = this.readIgnores(root.root);
        if (first) ignores.snapshot = next;
        first = false;
        await next;
        if (root.closed) return;
        ignores.snapshot = next;
      } while (ignores.again);
    };
    const building = build().finally(() => {
      if (ignores.building === building) ignores.building = null;
      if (!ignores.pass || root.closed) return;
      ignores.pass = false;
      root.tree?.reconcileNow?.();
    });
    ignores.building = building;
    return building;
  }

  // The root's tree ran out of inotify's budget: its watches closed, its status read on a timer from now on. Kept
  // until the root closes (no re-attempt: a budget that was short stays short while the other trees hold it).
  private poll(root: Root, code: string): void {
    if (root.closed || root.state === 'polling') return;
    root.state = 'polling';
    for (const handle of root.handles) handle.close();
    console.warn(`[git] watch exhausted under ${root.name} (${code}): polling`);
    this.schedulePoll(root);
  }

  private schedulePoll(root: Root): void {
    root.pollTimer = setTimeout(() => void this.pollOnce(root), root.backoff ? 2 * POLL_MS : POLL_MS);
  }

  // A pass already running stands for this poll; the next is timed from the end of whichever ran, so a timeout's
  // back-off holds from where it was learnt.
  private async pollOnce(root: Root): Promise<void> {
    root.pollTimer = null;
    if (root.closed) return;
    root.rescan = true;
    await (root.active ?? this.refresh(root));
    if (!root.closed && root.pollTimer === null) this.schedulePoll(root);
  }

  // An event with no filename: the tree reconciled, or the platform dropped what changed.
  private rescan(root: Root, reason: Exclude<GitChangeReason, 'initial'>): void {
    root.rescan = true;
    this.changed(root, reason);
  }

  private close(root: Root): void {
    root.closed = true;
    if (root.timer) clearTimeout(root.timer);
    if (root.suspect) clearTimeout(root.suspect);
    if (root.turnTimer) clearTimeout(root.turnTimer);
    if (root.pollTimer) clearTimeout(root.pollTimer);
    for (const handle of root.handles) handle.close();
    this.roots.delete(root.root);
    if (this.roots.size === 0 && this.recheck !== null) {
      clearTimeout(this.recheck);
      this.recheck = null;
    }
    for (const directories of this.owners.values()) {
      for (const [directory, entry] of directories) if (entry.root === root.root) directories.delete(directory);
    }
  }

  // `sub`: the path of a git dir event, relative to that dir. A ref is judged by the last status's branch and upstream,
  // unless a status is in flight, which may be about to move them.
  private changed(root: Root, reason: Exclude<GitChangeReason, 'initial'> | null, rel: string | null = null, sub: string | null = null): void {
    if (reason === null || root.closed) return;
    if (reason === 'refs' && sub !== null && !root.inFlight && !refMatters(sub, root.last.status)) return;
    root.heard = true; // M19: whatever this event's pass finds is no miss
    if (root.suspect !== null) {
      clearTimeout(root.suspect); // M19: the change a timed re-read found was told after all, only late
      root.suspect = null;
    }
    root.pending.add(reason);
    if (reason === 'worktree' && rel !== null) root.touched.add(rel);
    if (root.retry) {
      root.retry = false; // the event's own window replaces the pending retry
      root.windowStart = null;
    }
    this.schedule(root);
  }

  // The linked worktrees under the status's root, root-relative (the root itself, and those outside it, are not).
  private async nestedUnder(status: GitStatus): Promise<string[]> {
    const paths = await this.linkedWorktrees(status.commonDir).catch(() => []);
    return paths
      .map((path) => relative(status.repoRoot, path))
      .filter((rel) => rel !== '' && !rel.startsWith('..') && !isAbsolute(rel))
      .map((rel) => rel.split(sep).join('/'));
  }

  // Re-reads them after a registration moved: one read at a time, and one more for whatever moved meanwhile. Until it
  // lands, a write in a worktree being added still counts, costing one status that finds nothing new.
  private readNested(root: Root, status: GitStatus): void {
    if (root.nestedRead !== 'idle') {
      root.nestedRead = 'again';
      return;
    }
    root.nestedRead = 'reading';
    void this.nestedUnder(status).then((nested) => {
      root.nested = nested;
      const again = root.nestedRead === 'again';
      root.nestedRead = 'idle';
      if (again && !root.closed) this.readNested(root, status);
    });
  }

  // Trailing debounce, capped from the window's first event so a writer that never pauses cannot hold the status off
  // forever: 250 ms after the last event but at most 1 s after the first; under back-off, 5 s both ways.
  private schedule(root: Root): void {
    if (root.timer) clearTimeout(root.timer);
    const now = Date.now();
    root.windowStart ??= now;
    const wait = root.backoff ? BACKOFF_MS : DEBOUNCE_MS;
    const cap = root.backoff ? BACKOFF_MS : MAX_WAIT_MS;
    root.timer = setTimeout(
      () => {
        root.timer = null;
        root.windowStart = null;
        if (root.inFlight) root.again = true;
        else void this.refresh(root);
      },
      Math.max(0, Math.min(wait, root.windowStart + cap - now)),
    );
  }

  private sweepSoon(): void {
    if (this.recheck === null) return; // a sweep runs now, and the next is timed from its end
    clearTimeout(this.recheck);
    this.recheck = null;
    this.armRecheck(RECHECK_TICK_MS);
  }

  private armRecheck(wait: number): void {
    if (this.recheck !== null || this.sweeping || this.roots.size === 0) return;
    this.recheck = setTimeout(() => void this.sweep(), wait);
    this.recheck.unref?.();
  }

  // One tick: each root due read in turn, as a rescan; the next tick timed from the sweep's end. A pass is waited for at
  // most GIT_TIMEOUT_MS (its file stats have no timeout of their own), so one stalled root holds up none of the others.
  private async sweep(): Promise<void> {
    this.recheck = null;
    this.sweeping = true;
    const started = Date.now();
    try {
      for (const root of [...this.roots.values()]) {
        const every = this.recheckEvery(root);
        const due = every !== null && !root.closed && root.state === 'events' && !root.inFlight && root.timer === null && !root.backoff && Date.now() - root.readAt >= every;
        if (!due) continue;
        root.rescan = true;
        root.timed = true;
        let bound: NodeJS.Timeout | undefined;
        await Promise.race([this.refresh(root), new Promise<void>((resolve) => (bound = setTimeout(resolve, GIT_TIMEOUT_MS)))]);
        clearTimeout(bound);
      }
    } finally {
      this.sweeping = false;
    }
    this.armRecheck(Math.max(RECHECK_TICK_MS, Math.min(RECHECK_SHARE * (Date.now() - started), this.untilDue())));
  }

  // M19: how long until a root is due on the 60 s a shown root is promised on a Mac with no recent miss, so the share
  // rule's wait never carries it past that (none due: no bound). #908's 5 s after a miss keeps the share rule's wait,
  // which its pin holds; the switch to it is read at once (`missed`).
  private untilDue(): number {
    const now = Date.now();
    let soonest = Infinity;
    for (const root of this.roots.values()) {
      const every = this.recheckEvery(root);
      if (every !== SHOWN_RECHECK_MS || root.closed || root.state !== 'events') continue;
      soonest = Math.min(soonest, root.readAt + every - now);
    }
    return soonest;
  }

  // M19: how long a root may go unread before the sweep reads it; null: never (a listed root on a Mac with no recent miss).
  private recheckEvery(root: Root): number | null {
    const last = this.misses.last();
    const recent = last !== null && Date.now() - last < MISS_WINDOW_MS;
    if (root.shown > 0) return recent ? RECHECK_MS : SHOWN_RECHECK_MS;
    return recent ? LISTED_RECHECK_MS : null;
  }

  // M19: a timed re-read found what no event told: remembered (mawsd's directory), counted for the load probe, and the
  // first of each day (UTC) written to the log.
  private missed(root: Root): void {
    const now = Date.now();
    const before = this.misses.last();
    this.misses.record(now);
    count('git.missed');
    // the Mac moves to #908's timings: the next sweep looks at once, not after the last one's share wait
    if (before === null || now - before >= MISS_WINDOW_MS) this.sweepSoon();
    const day = (time: number) => new Date(time).toISOString().slice(0, 10);
    if (before === null || day(before) !== day(now)) {
      this.deps.log?.(`[git] missed a file event under ${root.name}: re-reading shown roots every ${RECHECK_MS / 1000} s and listed ones every ${LISTED_RECHECK_MS / 1000} s for ${MISS_WINDOW_MS / 3_600_000} h`);
    }
  }

  private refresh(root: Root): Promise<void> {
    const pass = this.read(root);
    root.active = pass;
    void pass.finally(() => {
      if (root.active === pass) root.active = null;
    });
    return pass;
  }

  private async read(root: Root): Promise<void> {
    root.inFlight = true;
    root.readAt = Date.now();
    const timed = root.timed; // M19: what a timed re-read finds that no event told is a miss
    const heard = root.heard;
    root.timed = false;
    root.heard = false;
    const retrying = root.retry;
    root.retry = false;
    const reasons = root.pending;
    const touched = root.touched;
    root.pending = new Set();
    root.touched = new Set();
    if (root.rescan) for (const rel of root.inner.keys()) touched.add(rel); // the re-stat pass
    root.rescan = false;
    try {
      const status = await this.deps.status(root.root);
      const { inner, overflow } = await this.innerFacts(root, status, touched);
      const projection = await this.project(status, inner);
      root.inner = inner;
      root.backoff = false;
      root.failing = false;
      if (root.closed || (projection === root.last.projection && !overflow)) return;
      if (timed && !heard && !root.heard && root.suspect === null) { // M19: an event during the read told it too
        // M19: FSEvents delivers late as well as never; a change whose event comes within the grace was only late
        root.suspect = setTimeout(() => {
          root.suspect = null;
          if (!root.closed) this.missed(root);
        }, MISS_GRACE_MS);
        root.suspect.unref?.();
      }
      const previous = root.last.status;
      const headMoved = status.head !== previous.head || status.branch !== previous.branch;
      // A pass no ref event started (a re-check) that finds the refs' facts moved says so, since the ref event's own pass
      // will then find nothing new and the branch reads listen for `refs`.
      const refsMoved = status.upstream !== previous.upstream || status.remoteUrl !== previous.remoteUrl || status.ahead !== previous.ahead || status.behind !== previous.behind;
      if (refsMoved) reasons.add('refs');
      root.last = { status, projection };
      this.deps.emit({ repoRoot: root.root, status, reason: headMoved ? 'head' : weightiest(reasons) });
    } catch (error) {
      for (const reason of reasons) root.pending.add(reason); // carried to the next pass
      for (const rel of touched) root.touched.add(rel);
      const timedOut = error instanceof GitTimeoutError;
      if (timedOut) root.backoff = true;
      // The failed change may be the last one: retry once after the back-off rather than wait for the next event,
      // unless this pass was that retry, so a repository whose status always times out is not polled.
      if (timedOut && !retrying && !root.again && !root.timer && !root.closed && root.state === 'events') {
        root.retry = true;
        this.schedule(root);
      }
      if (!root.failing) console.warn(`[git] status failed under ${root.name}${timedOut ? '; debouncing at 5 s until it succeeds' : ''}${why(root, error)}`);
      root.failing = true;
    } finally {
      root.inFlight = false;
      if (root.again && !root.closed) {
        root.again = false;
        // A polling root's period is the poll's alone: a timed-out one leaves what asked meanwhile to the next poll.
        if (root.state === 'polling') {
          if (!root.backoff) void this.refresh(root);
        } else if (root.backoff) this.schedule(root); // a timed-out root waits out the long debounce first
        else void this.refresh(root);
      }
    }
  }

  // The files beneath the status's untracked directories: those already known that are still beneath one, and those
  // the events touched, read afresh (in parallel), while the root keeps fewer than INNER_CAP. `overflow`: a touched file
  // beyond the cap, whose change cannot be judged, so the pass emits.
  // P4 W2-B (tracker 2026-09-30, git watcher blind spots): git never enters a repository nested in a directory it lists
  // untracked (isNestedRepository: the repository is one `dir/` line, or lies inside an untracked parent's), nor any
  // `.git` entry, so a file beneath either is not the root's. A touched file's repository is found here, asked once per
  // directory per pass (a known file is asked again whenever it is touched, so a repository caught half-created is found
  // by a later pass), and joins `clones`, whose writes the watch drops from then on. Each pass asks the found ones again
  // and forgets those no longer a repository beneath an untracked directory (gone, renamed away, added to the index). A
  // gitlink, a submodule's or an embedded clone's, is tracked, never beneath one, and stays the root's.
  private async innerFacts(root: Root, status: GitStatus, touched: Set<string>): Promise<{ inner: Map<string, FileFacts | null>; overflow: boolean }> {
    const dirs = status.files.filter((file) => file.untracked && file.path.endsWith('/')).map((file) => file.path);
    const beneath = (rel: string) => dirs.some((dir) => rel.startsWith(dir));
    const ask = this.asker(status.repoRoot);
    const stale = await Promise.all(root.clones.map(async (dir) => (!beneath(`${dir}/`) || !(await ask(dir)) ? dir : null)));
    root.clones = root.clones.filter((dir) => !stale.includes(dir)); // the watch may have forgotten some meanwhile
    const counts = (rel: string) => beneath(rel) && !within(rel, root.clones);
    const inner = new Map([...root.inner].filter(([rel]) => counts(rel)));
    const room = INNER_CAP - inner.size;
    const known: string[] = [];
    const fresh: string[] = [];
    const beyond: string[] = [];
    const asked = new Set<string>(); // the directories whose repository is in question
    for (const rel of touched) {
      if (!counts(rel)) continue;
      const dotGit = rel.indexOf('/.git/');
      if (dotGit >= 0) asked.add(rel.slice(0, dotGit)); // never the root's file: only a sign of where a repository may be
      else {
        if (inner.has(rel)) known.push(rel);
        else if (fresh.length < room) fresh.push(rel);
        else {
          beyond.push(rel);
          continue;
        }
        asked.add(dirname(rel));
      }
    }
    const found = await this.nestedRepositories(ask, dirs, [...asked]);
    root.clones.push(...found);
    for (const rel of inner.keys()) if (within(rel, found)) inner.delete(rel); // a repository created over known files
    const read = [...known, ...fresh].filter((rel) => !within(rel, found));
    const overflow = beyond.some((rel) => !within(rel, found));
    const facts = await Promise.all(read.map((rel) => this.statFile(join(status.repoRoot, rel))));
    read.forEach((rel, i) => inner.set(rel, facts[i]));
    return { inner, overflow };
  }

  // Whether a root-relative directory is a repository of its own, each directory asked at most once by the one asker.
  private asker(repoRoot: string): (dir: string) => Promise<boolean> {
    const answers = new Map<string, Promise<boolean>>();
    return (dir) => {
      let answer = answers.get(dir);
      if (!answer) answers.set(dir, (answer = this.isRepository(join(repoRoot, dir))));
      return answer;
    };
  }

  // The repositories the given directories lie in: for each, the outermost from its untracked directory down to itself
  // that is one. Bounded as the touched files are, by INNER_CAP.
  private async nestedRepositories(ask: (dir: string) => Promise<boolean>, dirs: string[], paths: string[]): Promise<string[]> {
    const found = await Promise.all(
      paths.map(async (path) => {
        const top = dirs.find((dir) => `${path}/`.startsWith(dir));
        if (top === undefined) return null;
        let dir = top.slice(0, -1);
        const below = path === dir ? [] : path.slice(top.length).split('/');
        if (await ask(dir)) return dir;
        for (const name of below) {
          dir = `${dir}/${name}`;
          if (await ask(dir)) return dir;
        }
        return null;
      }),
    );
    return [...new Set(found.filter((dir): dir is string => dir !== null))];
  }

  // What a change is judged by: every status fact except the time it was read, plus each listed file's size and mtime
  // (a deleted file is null), and the facts of the touched files beneath an untracked directory.
  private async project(status: GitStatus, inner: Map<string, FileFacts | null>): Promise<string> {
    const stats = await Promise.all(
      status.files.map(async (file) => {
        const facts = await this.statFile(join(status.repoRoot, file.path));
        return facts === null ? null : [facts.size, facts.mtimeMs];
      }),
    );
    const { files, branch, head, upstream, remoteUrl, ahead, behind, stashCount } = status;
    const beneath = [...inner].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return JSON.stringify({ files, branch, head, upstream, remoteUrl, ahead, behind, stashCount, stats, beneath });
  }
}

function weightiest(reasons: Set<Exclude<GitChangeReason, 'initial'>>): Exclude<GitChangeReason, 'initial'> {
  let best: Exclude<GitChangeReason, 'initial'> = 'worktree';
  for (const reason of reasons) if (WEIGHT[reason] > WEIGHT[best]) best = reason;
  return best;
}
