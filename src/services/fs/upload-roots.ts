// An upload's root under a session's working directory, and what is written there: lane A's rules (P5 O9 M7,
// docs/doperpowers/plans/2026-10-28-p5-o9-lane-a.md, M7 and Interfaces §B, §H), lifted for lane B's `files.upload` (P5
// O3-E M3, docs/doperpowers/plans/2026-10-30-p5-o3-e-checkout.md, Interfaces §F; D7). Each lane names its own files
// (`owned`, a pattern over a file's name): a rollback or a sweep removes only names its lane's pattern owns, so a file
// it did not write survives, and one lane's sweep never reads the other's record. The rules follow sminos's own for a
// desk upload (doperpowers `sminos/skills/sminos/scripts/sminos_media.py`, read for its rules; nothing of it runs here):
//
// - the files go under `<cwd>/.claude/desk-uploads/<session>/`, `cwd` the session's working directory, resolved, and are
//   reached from `/` following no link: a link anywhere on the way (an ancestor that became one since, `.claude`,
//   `desk-uploads`, the session's directory, a file's own name) refuses the upload rather than redirect the write;
// - each is created exclusively, mode 0600 (directories 0700), under the name its lane gives it; a name already there
//   refuses the upload, and only the files this upload made are taken back;
// - the repository's common `info/exclude` gains `**/.claude/desk-uploads/`, reached the same way, so an upload never
//   shows in `git status`; a linked or irregular exclude refuses the upload (sminos only logs it);
// - each root is recorded in its lane's record before anything is written under it, and swept once no upload has gone
//   to it for a day, its recorded path walked the same way.
//
// Node has no `openat`, so the walk is made per open (./no-link.ts, shared with the files service): on macOS every open
// carries `O_NOFOLLOW_ANY`, which fails the open if any component of the path is a link, atomically; elsewhere (Linux)
// each ancestor is `lstat`ed first, the open carries `O_NOFOLLOW`, which refuses every link present when it looks, and
// the opened descriptor's own path must be the walked one, so a link put above it since is refused at the open (an
// exclusive create through it has made its empty file where the link pointed by then: O3-E's D23(g) residual). Nor has
// it `mkdirat` or `unlinkat`, so each directory the walk reaches is pinned by its `dev` and `ino`, and every mutation (a
// mkdir, an unlink, an rmdir) first reopens what it touches the same way and checks it is still that directory, or a
// regular file (`mutate`, below).
import { randomBytes } from 'node:crypto';
import { closeSync, constants, fstatSync, ftruncateSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmdirSync, unlinkSync, writeSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, sep } from 'node:path';
import { atomicWriteFileSync } from '@shared/fs/atomic-write';
import { UPLOAD_KEPT_MS } from '@shared/ipc/schema/files';
import type { Anchor } from '@shared/machine/registry';
import { NotARepositoryError, type GitRun } from '../git/runner';
import { anchorOf, readAnchor } from '../index/anchor';
import { confirmOpenedSync, LinkOnTheWay, NO_LINK, OPENS_CONFIRMED, walkSync, WALKED } from './no-link';

export const UPLOADS = ['.claude', 'desk-uploads'] as const; // under the working directory; the session's directory below
export const EXCLUDE_LINE = '**/.claude/desk-uploads/'; // unanchored: a session in a subdirectory of the checkout matches too
export const SWEEP_AFTER_MS = UPLOAD_KEPT_MS;
// P5 O7 M4: a remote upload's parts, staged under its root until the last arrives (`stagePart`, `promoteStaged`)
export const STAGING = '.staging';

// A lane's own file names: the only names a rollback or a sweep of its roots ever removes.
export type OwnedFiles = RegExp;

// A component of an upload's path that is a link or not a directory, or a file there already: nothing goes through it.
export class Unsafe extends Error {}
// P5 O7 M8: this machine can't confirm an open followed no link (no O_NOFOLLOW_ANY, no `/proc/self/fd`): no upload is read.
export class Unconfirmed extends Unsafe {
  constructor() {
    super('this machine can’t confirm that an open follows no link (it has neither macOS’s O_NOFOLLOW_ANY nor /proc/self/fd), so no upload is read or written there');
  }
}
// P5 O7 M8: Unconfirmed where no open can be confirmed to have followed no link (./no-link.ts `OPENS_CONFIRMED`). A
// send's upload read and `files.upload`'s write ask it before anything, so neither runs where a link an ancestor became
// after the walk would be followed unseen.
export function confirmOpens(): void {
  if (!OPENS_CONFIRMED) throw new Unconfirmed();
}
// The name a file of the upload was to take is there already (a link included): nothing is written over it.
export class AlreadyThere extends Unsafe {
  constructor(readonly file: string) {
    super(`${file} is already there: nothing is written over it`);
  }
}

// MAWS's upload id: 16 random bytes, base64url (lane A's bridge takes `[A-Za-z0-9_-]{1,128}`).
export const uploadId = (): string => randomBytes(16).toString('base64url');

export const rootOf = (base: string, session: string): string => join(base, ...UPLOADS, session);

// ---- the walk ---------------------------------------------------------------------------------------------------------
const code = (error: unknown) => (error as NodeJS.ErrnoException).code;

function partsOf(path: string): string[] {
  const parts = path.split(sep).filter((p) => p !== '');
  if (!isAbsolute(path) || parts.some((p) => p === '.' || p === '..')) throw new Unsafe(`${path} is not an absolute path`);
  return parts;
}

const linked = (path: string) => new Unsafe(`${path} has a link or a file on its way: nothing is written through it`);

// `path` opened with no link anywhere on its way; a link, or a component that is no directory, is Unsafe.
function openNoLink(path: string, flags: number, mode?: number): number {
  partsOf(path);
  try {
    if (WALKED) walkSync(dirname(path)); // without O_NOFOLLOW_ANY: every directory from `/` a directory, none a link, now
  } catch (error) {
    if (error instanceof LinkOnTheWay) throw new Unsafe(`${error.part} is a link or not a directory: nothing is written through it`);
    throw error;
  }
  let fd: number;
  try {
    fd = openSync(path, flags | NO_LINK, mode);
  } catch (error) {
    if (code(error) === 'ELOOP' || code(error) === 'ENOTDIR') throw linked(path);
    if (code(error) === 'EISDIR') throw new Unsafe(`${path} is a directory, not a regular file`);
    throw error;
  }
  try {
    confirmOpenedSync(fd, path);
  } catch (error) {
    closeSync(fd);
    throw error instanceof LinkOnTheWay ? linked(path) : error;
  }
  return fd;
}

// A directory the walk reached with no link on its way, pinned by its device and inode.
interface Pinned {
  path: string;
  dev: number;
  ino: number;
  check?: Check;
}

type Check = () => void;

// RW10 G6: until the first message, each walk answers to the same folder the host launched in. Check again after
// opening a file, before using its descriptor: a move during the open may leave an empty file, never the attachment.
export function checkStart(path: string, expected: Anchor): Check {
  return () => {
    const fd = openNoLink(path, constants.O_RDONLY | constants.O_DIRECTORY);
    try {
      const at = anchorOf(fstatSync(fd, { bigint: true }));
      if (at.dev !== expected.dev || at.ino !== expected.ino || at.birth !== expected.birth) throw new Unsafe('the chat’s starting folder has changed');
    } finally {
      closeSync(fd);
    }
  };
}

// `path`, reached with no link on its way, if it is a directory: pinned.
function pin(path: string, check?: Check): Pinned {
  check?.();
  const fd = openNoLink(path, constants.O_RDONLY | constants.O_DIRECTORY);
  try {
    const { dev, ino } = fstatSync(fd);
    return { path, dev, ino, check };
  } finally {
    closeSync(fd);
  }
}

// Still the pinned directory, reached with no link on its way; Unsafe otherwise.
function still(dir: Pinned): void {
  const now = pin(dir.path, dir.check);
  if (now.dev !== dir.dev || now.ino !== dir.ino) throw new Unsafe(`${dir.path} is no longer the directory the upload walked: nothing is changed through it`);
}

// Every mutation goes through here: `under` (and the directory to remove, when one is) checked to be the very directories the walk pinned,
// reached with no link, and a file to unlink checked to be a regular file reached with no link, immediately before the
// call. What remains is the window between that check and the syscall, which Node cannot close (it has no `mkdirat`,
// `unlinkat` or `unlinkat(AT_REMOVEDIR)`). Its bound: a racer that wins it changes only what is asked here, which is
// the removal of one non-directory entry with a name its lane owns (`clear` filters every name by the lane's pattern),
// checked as a regular file just before but of a type not guaranteed at the syscall (a link, a FIFO or a socket swapped
// in is removed, never followed, its target intact), or of an empty directory; so the worst it reaches is another
// tree's upload-named entries, which the sweep would remove anyway. The uid boundary (RL §5.11) alone would not cover
// it: an engine running sandboxed writes only inside its tree, yet can plant a link there and race; the naming filter is
// what bounds that case. Accepted (the O9 document's Decision Log); rejected: a native or Python helper for the `*at`
// calls, a runtime dependency for this bounded race.
function mutate(under: Pinned, change: { mkdir: string } | { unlink: string } | { rmdir: Pinned }): void {
  still(under);
  if ('mkdir' in change) {
    mkdirSync(join(under.path, change.mkdir), 0o700);
  } else if ('unlink' in change) {
    const path = join(under.path, change.unlink);
    const fd = openNoLink(path, constants.O_RDONLY | constants.O_NONBLOCK);
    try {
      if (!fstatSync(fd).isFile()) throw new Unsafe(`${path} is not a regular file: it is left`);
    } finally {
      closeSync(fd);
    }
    unlinkSync(path);
  } else {
    still(change.rmdir);
    rmdirSync(change.rmdir.path);
  }
}

// The directory `path` and `below` it, each reached with no link on its way and pinned, `below` created 0700 where
// missing when `create`: the pins, `path`'s first.
function walk(path: string, below: readonly string[] = [], create = false, check?: Check): Pinned[] {
  const pins = [pin(path, check)];
  for (const name of below) {
    const parent = pins.at(-1)!;
    if (create) {
      try {
        mutate(parent, { mkdir: name });
      } catch (error) {
        if (code(error) !== 'EEXIST') throw error;
      }
    }
    pins.push(pin(join(parent.path, name), check));
  }
  return pins;
}

// `name` under `dir`, created exclusively, 0600; a name already there (a link included) is AlreadyThere.
function writeNew(dir: Pinned, name: string, bytes: Buffer): void {
  still(dir);
  const path = join(dir.path, name);
  let fd: number;
  try {
    fd = openNoLink(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    if (code(error) === 'EEXIST') throw new AlreadyThere(name);
    throw error;
  }
  try {
    dir.check?.();
    for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
  } catch (error) {
    closeSync(fd);
    mutate(dir, { unlink: name }); // created by this upload: not left half written
    throw error;
  }
  closeSync(fd);
}

// The files written under `base`, the session's resolved working directory, each under its given name (one `owned`
// owns, so a rollback or a sweep can take it back): the root and the names in order. When one cannot be saved, the files this upload made are removed and
// nothing else. Throws Unsafe (AlreadyThere for a name already there), or an OSError.
export function saveFiles(base: string, session: string, files: readonly { name: string; bytes: Buffer }[], owned: OwnedFiles, check?: Check): { root: string; names: string[] } {
  const pins = walk(base, [...UPLOADS, session], true, check);
  const [parent, root] = pins.slice(-2) as [Pinned, Pinned];
  const names: string[] = [];
  try {
    for (const file of files) {
      writeNew(root, file.name, file.bytes);
      names.push(file.name);
    }
  } catch (error) {
    clear(parent, root, names, owned);
    throw error;
  }
  return { root: root.path, names };
}

// The owned files `names` (every owned file the root lists, when none are named) removed from the pinned `root`, then
// `root` from its pinned `parent` once it is empty; nothing else, nothing recursed into. Whether everything was taken:
// false when a mutation was refused (a pin that no longer holds, a file that is no regular file).
function clear(parent: Pinned, root: Pinned, names: readonly string[] | undefined, owned: OwnedFiles, staged?: OwnedFiles): boolean {
  let clean = true;
  if (staged !== undefined && !clearStaging(root, staged, null)) clean = false; // P5 O7 M4: its staging first, whole
  let listed: string[];
  try {
    listed = names === undefined ? readdirSync(root.path) : [...names];
  } catch {
    return false;
  }
  for (const name of listed.filter((n) => owned.test(n))) {
    try {
      mutate(root, { unlink: name });
    } catch (error) {
      if (code(error) !== 'ENOENT') clean = false; // gone already is taken
    }
  }
  try {
    still(root);
    if (readdirSync(root.path).length === 0) mutate(parent, { rmdir: root });
  } catch (error) {
    if (code(error) !== 'ENOENT') clean = false;
  }
  return clean;
}

// An upload's files removed (every file its lane owns, when none are named), its recorded path walked from `/` without
// following a link, so a link an ancestor became since leads nowhere: whether it is done (a root already gone is). False
// when anything on the way could not be reached safely or a mutation was refused, everything there left.
export function removeFiles(root: string, owned: OwnedFiles, names?: readonly string[], staged?: OwnedFiles, check?: Check): boolean {
  let pins: Pinned[];
  try {
    pins = walk(dirname(root), [basename(root)], false, check);
  } catch (error) {
    return code(error) === 'ENOENT';
  }
  return clear(pins[0]!, pins[1]!, names, owned, staged);
}

// ---- an upload read back (P5 O7 M8, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "The attachment") ------
// A send names a file of its session's root for the machine to attach: it is reached as every write here is, from `/`
// with no link on its way, and opened with no link, a regular file with no other link (a hard link is no symbolic one,
// so the open passes it; it could name a file outside the root), read whole by that descriptor alone. Where an open
// cannot be confirmed to have followed no link (./no-link.ts `OPENS_CONFIRMED`), nothing is read: the read would leave the
// root through an ancestor turned into a link after the walk, unseen (`confirmOpens`, which `files.upload` asks too).

/** What `readUpload` found: the bytes and when the file was last written, or why nothing was read. */
export type UploadRead = { bytes: Buffer; writtenAt: number } | { missing: true } | { tooLarge: number };

// The file `name` of `session`'s root under `base` (the session's resolved working directory), read whole when it is at
// most `max` bytes. A root or a file that is not there is missing; a file past `max` is not read. Throws Unsafe for a
// link on the way, a link or anything but a regular file of its own at the name; Unconfirmed, before anything, where no
// open can be confirmed.
export function readUpload(base: string, session: string, name: string, max: number, check?: Check): UploadRead {
  confirmOpens();
  let root: Pinned;
  try {
    root = walk(base, [...UPLOADS, session], false, check).at(-1)!;
  } catch (error) {
    if (code(error) === 'ENOENT') return { missing: true };
    throw error;
  }
  if (name !== basename(name) || name === '.' || name === '..') throw new Unsafe(`${name} is not a name in the root: nothing is read`);
  still(root);
  const path = join(root.path, name);
  let fd: number;
  try {
    fd = openNoLink(path, constants.O_RDONLY | constants.O_NONBLOCK);
  } catch (error) {
    if (code(error) === 'ENOENT') return { missing: true };
    throw error;
  }
  try {
    check?.();
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Unsafe(`${path} is not a regular file: nothing is read from it`);
    if (stat.nlink !== 1) throw new Unsafe(`${path} has other links: nothing is read through one`);
    if (stat.size > max) return { tooLarge: stat.size };
    const bytes = Buffer.alloc(stat.size);
    for (let at = 0; at < stat.size; ) {
      const read = readSync(fd, bytes, at, stat.size - at, at);
      if (read === 0) throw new Error(`${path} ended at ${at} of ${stat.size} bytes`);
      at += read;
    }
    return { bytes, writtenAt: stat.mtimeMs };
  } finally {
    closeSync(fd);
  }
}

// ---- staged parts (P5 O7 M4, docs/doperpowers/plans/2026-10-28-p5-o7-remote-lane-b.md, "Uploads in parts") -------------
// A remote upload crosses its channel in parts, each its own act: the parts of upload `upload` are appended in order to
// `<root>/.staging/<upload>` (`.staging` 0700, the file 0600 and created exclusively by the first part), and the last
// moves the whole into the root under the name its lane gives it. The walk and the mutations are the ones above; a
// staged name is `staged`'s, so the sweep takes back only what a staging made.

// The part at byte `offset` of upload `upload` appended to its staging: 'staged'; 'out-of-order' when what is staged
// does not end at `offset` (nothing written); 'too-large' when the whole would pass `max` (the staging removed: it can
// never complete). A write that fails is cut back to `offset` and thrown. Throws Unsafe for a link on the way.
export function stagePart(base: string, session: string, upload: string, offset: number, bytes: Buffer, max: number, check?: Check): 'staged' | 'out-of-order' | 'too-large' {
  const staging = walk(base, [...UPLOADS, session, STAGING], true, check).at(-1)!;
  still(staging);
  const path = join(staging.path, upload);
  let fd: number;
  try {
    fd = offset === 0 ? openNoLink(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600) : openNoLink(path, constants.O_WRONLY | constants.O_APPEND | constants.O_NONBLOCK);
  } catch (error) {
    if (code(error) === 'EEXIST' || code(error) === 'ENOENT') return 'out-of-order'; // a first part again, or a later one with none before it
    throw error;
  }
  try {
    check?.();
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Unsafe(`${path} is not a regular file`);
    if (stat.nlink !== 1) throw new Unsafe(`${path} has other links: a part is never appended through one`); // a hard link to another file passes the no-link open
    if (stat.size !== offset) return 'out-of-order';
    if (offset + bytes.length > max) {
      closeSync(fd);
      fd = -1;
      mutate(staging, { unlink: upload });
      return 'too-large';
    }
    try {
      for (let at = 0; at < bytes.length; ) at += writeSync(fd, bytes, at);
    } catch (error) {
      ftruncateSync(fd, offset); // the part is not left half staged
      throw error;
    }
    return 'staged';
  } finally {
    if (fd !== -1) closeSync(fd);
  }
}

// Upload `upload`'s staging published into the root under `nameOf(its first bytes)`: the name. The staging is opened with
// no link on its way and checked a regular file with no other link (a hard link is no symlink, so the open passes it), and that descriptor alone is read from then on, so a leaf or an
// ancestor swapped after the check changes nothing published; the destination is created exclusively with no link on
// its way under the root still pinned (`writeNew`'s rule: a name already there is AlreadyThere, nothing written over
// it), filled from the descriptor and checked whole, and removed when anything fails. Once the file is published the
// staging's removal is best effort: a staging that cannot be removed now is the sweep's, and the upload stands. Throws
// Unsafe for a link on the way, a staging that is not a regular file, or a root that is no longer the one walked.
export function promoteStaged(base: string, session: string, upload: string, nameOf: (head: Buffer) => string, check?: Check): string {
  const [root, staging] = walk(base, [...UPLOADS, session, STAGING], false, check).slice(-2) as [Pinned, Pinned];
  const from = openNoLink(join(staging.path, upload), constants.O_RDONLY | constants.O_NONBLOCK);
  const name = ((): string => {
    try {
      check?.();
      const stat = fstatSync(from);
      if (!stat.isFile()) throw new Unsafe(`${join(staging.path, upload)} is not a regular file`);
      if (stat.nlink !== 1) throw new Unsafe(`${join(staging.path, upload)} has other links: nothing is published from one`);
      const head = Buffer.alloc(Math.min(16, stat.size));
      const named = nameOf(head.subarray(0, readSync(from, head, 0, head.length, 0)));
      publishFrom(root, named, from, stat.size);
      return named;
    } finally {
      closeSync(from);
    }
  })();
  try {
    mutate(staging, { unlink: upload });
    still(staging);
    if (readdirSync(staging.path).length === 0) mutate(root, { rmdir: staging });
  } catch {
    // the staging moved, or another upload's is beside it: the sweep takes it later
  }
  return name;
}

// `name` under the pinned `dir`, created exclusively, 0600, and filled with the `size` bytes the open descriptor `from`
// holds, read by position; removed again when the copy fails or comes out short.
function publishFrom(dir: Pinned, name: string, from: number, size: number): void {
  still(dir);
  const path = join(dir.path, name);
  let to: number;
  try {
    to = openNoLink(path, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    if (code(error) === 'EEXIST') throw new AlreadyThere(name);
    throw error;
  }
  try {
    dir.check?.();
    const chunk = Buffer.alloc(Math.min(size, 1024 * 1024));
    let at = 0;
    while (at < size) {
      const read = readSync(from, chunk, 0, Math.min(chunk.length, size - at), at);
      if (read === 0) throw new Error(`the staging ended at ${at} of ${size} bytes`);
      for (let written = 0; written < read; ) written += writeSync(to, chunk, written, read - written);
      at += read;
    }
  } catch (error) {
    closeSync(to);
    try {
      mutate(dir, { unlink: name }); // created by this promotion: never left half written
    } catch {
      // the root moved since: nothing more is done through it
    }
    throw error;
  }
  closeSync(to);
}

// The staged files under `root` that `staged` names, each older than `cutoff` (every one, for null), removed, and the
// staging directory once empty; whether everything due was taken (a staging already gone is).
function clearStaging(root: Pinned, staged: OwnedFiles, cutoff: number | null): boolean {
  let staging: Pinned;
  try {
    staging = walk(root.path, [STAGING], false, root.check).at(-1)!;
  } catch (error) {
    return code(error) === 'ENOENT';
  }
  let clean = true;
  let listed: string[];
  try {
    listed = readdirSync(staging.path);
  } catch {
    return false;
  }
  for (const name of listed.filter((n) => staged.test(n))) {
    try {
      if (cutoff !== null && lstatSync(join(staging.path, name)).mtimeMs > cutoff) continue;
      mutate(staging, { unlink: name });
    } catch (error) {
      if (code(error) !== 'ENOENT') clean = false;
    }
  }
  try {
    still(staging);
    if (readdirSync(staging.path).length === 0) mutate(root, { rmdir: staging });
  } catch (error) {
    if (code(error) !== 'ENOENT' && cutoff === null) clean = false;
  }
  return clean;
}

// The stagings under the recorded `root` untouched since `cutoff` removed, the root itself left: whether it is done.
function removeStaleStaging(root: string, staged: OwnedFiles, cutoff: number, check?: Check): boolean {
  let pins: Pinned[];
  try {
    pins = walk(dirname(root), [basename(root)], false, check);
  } catch (error) {
    return code(error) === 'ENOENT';
  }
  return clearStaging(pins[1]!, staged, cutoff);
}

// The upload directories excluded from the repository `base` is in (its common `info/exclude`, which every worktree of
// it reads): true once the line is there, false when `base` is in no repository. Unsafe when `info` or the exclude is a
// link or the exclude no regular file.
export async function excludeUploads(base: string, git: GitRun, check?: Check): Promise<boolean> {
  let common: string;
  try {
    common = (await git(base, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).trim();
  } catch (error) {
    if (error instanceof NotARepositoryError) return false;
    throw error;
  }
  if (!isAbsolute(common)) return false;
  const info = walk(realpathSync(common), ['info'], true, check).at(-1)!;
  // What is there is looked at before it is opened: a socket or a FIFO fails the open itself with an error that is no
  // refusal, so an exclude that is anything but a regular file (or missing) is refused here.
  still(info);
  const there = lstatSync(join(info.path, 'exclude'), { throwIfNoEntry: false });
  if (there !== undefined && (there.isSymbolicLink() || !there.isFile())) throw new Unsafe('the repository’s info/exclude is a link or not a regular file');
  const fd = openNoLink(join(info.path, 'exclude'), constants.O_RDWR | constants.O_CREAT | constants.O_APPEND | constants.O_NONBLOCK, 0o644);
  try {
    check?.();
    if (!fstatSync(fd).isFile()) throw new Unsafe('the repository’s info/exclude is not a regular file');
    const text = readFileSync(fd, 'utf8');
    if (!text.split('\n').includes(EXCLUDE_LINE)) writeSync(fd, `${text === '' || text.endsWith('\n') ? '' : '\n'}${EXCLUDE_LINE}\n`);
  } finally {
    closeSync(fd);
  }
  return true;
}

// ---- the records ------------------------------------------------------------------------------------------------------
type Root = { path: string; session: string; at: string; start?: Anchor; run?: string };
const run = uploadId();
const baseOfRoot = (root: string) => dirname(dirname(dirname(root)));

// A record can outlive its folder. Never remove a replacement's files, including old staged parts of an active root.
function sweepCheck(root: Root): Check | undefined {
  if (!root.start) return undefined;
  if (root.start.birth === '0' && root.run !== run) return () => { throw new Unsafe('the starting folder can’t be confirmed after restart'); };
  return checkStart(baseOfRoot(root.path), root.start);
}

export interface UploadRecords {
  // Before any write. A refreshed proof returns its check for the write to use too.
  record(session: string, root: string, start?: Anchor): void | Check;
  sweep(): number; // the roots no upload went to for a day removed, and their records: how many (one refused stays)
}

// A lane's record: `{version: 1, roots: [{path, session, at}]}`, 0600, written whole; `at` the last upload to the root.
// Its sweep removes the files `owned` names and nothing else; with `staged` (P5 O7 M4), the stagings it names too: every
// one of a root it removes, and in a root still in use each staging untouched for a day.
export function uploadRecords(file: string, owned: OwnedFiles, { now = Date.now, log, staged }: { now?: () => number; log: (line: string) => void; staged?: OwnedFiles }): UploadRecords {
  const read = (): Root[] => {
    try {
      const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown; roots?: unknown };
      if (parsed.version !== 1 || !Array.isArray(parsed.roots)) throw new Error('not version 1');
      return parsed.roots.filter((r): r is Root => typeof r?.path === 'string' && isAbsolute(r.path) && typeof r.session === 'string' && typeof r.at === 'string');
    } catch (error) {
      if (code(error) !== 'ENOENT') log(`${file} could not be read (${error instanceof Error ? error.message : String(error)}); its uploads are not swept`);
      return [];
    }
  };
  const write = (roots: Root[]) => {
    mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    atomicWriteFileSync(file, JSON.stringify({ version: 1, roots }));
  };
  return {
    record(session, root, start) {
      const roots = read();
      // Once the conversation has begun, another upload at this path can be in a different working folder.
      // Keep checking the sweep, against the folder this upload will use rather than the first one's.
      let check: Check | undefined;
      if (!start && roots.some((r) => r.path === root && r.session === session && r.start)) {
        const base = baseOfRoot(root);
        const current = readAnchor(base);
        if (!current) throw new Unsafe('the working folder can’t be confirmed');
        start = current;
        check = checkStart(base, current);
        check();
      }
      write([...roots.filter((r) => r.path !== root), { path: root, session, at: new Date(now()).toISOString(), ...(start && { start }), ...(start?.birth === '0' && { run }) }]);
      return check;
    },
    sweep() {
      const roots = read();
      const old = roots.filter((r) => now() - Date.parse(r.at) >= SWEEP_AFTER_MS);
      if (staged !== undefined) {
        for (const r of roots.filter((root) => !old.includes(root))) {
          if (!removeStaleStaging(r.path, staged, now() - SWEEP_AFTER_MS, sweepCheck(r))) log('a staging was not swept: it could not be reached safely; it is tried again later');
        }
      }
      if (old.length === 0) return 0;
      // a root that could not be reached safely, or whose removal was refused, keeps its record for a later pass
      const swept = old.filter((r) => {
        const done = removeFiles(r.path, owned, undefined, staged, sweepCheck(r));
        if (!done) log('an upload root was not swept: it could not be reached safely, or held what is not its own; it is tried again later');
        return done;
      });
      if (swept.length > 0) write(roots.filter((r) => !swept.includes(r)));
      return swept.length;
    },
  };
}
