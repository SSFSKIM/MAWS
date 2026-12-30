// The `files.*` service (C8c execution document, Interfaces "The open-first boundary"; the C8 spec's K1): list, read,
// watch and open a session's own files, every one confined to the session's allowlist (`allowlist.ts`). Beyond it, one
// file at a time and never its folder: a file the session's deliverables name (E2: `read`, `openExternal`, `reveal`), and
// (UX wave U6c, docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, Interfaces §C) a file the session's own
// transcript links, for `read` and `openExternal` asked with `named` by a caller on this machine (`named.ts` decides).
// Either stands as a root of one for the rest of the boundary; `write`, `list` and `watch` take the roots alone.
//
// UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §B, "The write rule"): one
// admission step serves `read`, `openExternal` and `writeOutside`, the save of a file outside the folders, for a request
// on this machine that asks (the key `named`; a save always asks). In order: a grant of the file the person chose
// (`grants`, skipped for an open the agent asked for), the agent's delivery (`sent`), the transcript naming the path by a
// counted form, the grant once more; and, for a request that is no save, a name by a result form only (`result`), then
// any other record of the Library (`added`). The first that holds is the file's mark, which a read answers as `outside`,
// writable for the first three. No write of either command reaches MAWS's own folders (`own`), whatever admits the file.
//
// UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, §B): who asks is a caller
// (`FilesCaller`): this machine's own client; another machine's with no claim, whose roots leave out the machine's home
// (P5's Decision Log 237) and which the outside rule never admits; or another machine's under the claim `machine.op`
// made for one of the four outside acts the terminal's offer row admits (`files.readOutside`, `listOutside`,
// `chooseOutside`, `writeOutside`), which reaches the same admission step as this machine's client, over this machine's
// own evidence. Such a caller's read and save walk the path first and refuse it before anything inside a folder macOS
// protects is touched, unless the person opened it (`open`); its listing and its choice walk the same way. Each of its
// saves and choices is a line of the daemon's log (`outsideLog`). A file the deliveries admit, read by another machine
// with the key and no claim, is answered read-only (`why: 'added'`).
//
// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, R1 to R5, Interfaces §D): a link the
// person clicked in a shown Markdown file, or in one of the session's subagents' transcripts, is followed (`follow`), for
// this machine's own caller alone. The window says only where the link stands; the daemon reads that source itself (a
// Markdown file through the read's own boundary and descriptor, a subagent's transcript by the search, `agentNames`),
// proves the link, resolves the target once more, and records its real path for the session (`links`, ./links.ts), with
// the log's line. From then on the record admits the file as a grant does, for a request of this machine that asks by name
// and that the agent did not ask for: a record that admits a save directly after the grant, a read-only one after the
// transcript's result form. A record is no stronger than what wrote it: a Markdown file the service would never save for
// the session (a tool's result or the Library its only evidence, or MAWS's own) links read-only, and so does a subagent's
// result form.
//
// The boundary opens before it trusts: a pre-check (step 1) resolves the path to its in-root realpath `real0` and
// refuses a path that ends in a symlink; step 3 opens `real0` with `O_RDONLY | O_NONBLOCK` and no link on its way
// (`O_DIRECTORY` too for a directory; ../fs/no-link.ts: `O_NOFOLLOW_ANY` on macOS, where the kernel refuses a symlink
// anywhere on the path; on Linux an lstat of each ancestor, `O_NOFOLLOW`, and the descriptor's own path confirmed as
// `real0`), so the descriptor names an object reached through `real0`'s own directories; it `fstat`s the descriptor
// (4), confirms the opened object again by a fresh realpath under a root whose `stat` names the descriptor's
// `(dev, ino)` (5), and only then judges its type (5b), so no type is ever named for an object outside. `read` serves
// from the descriptor. `list` and `watch` cannot (Node has no `fdopendir`, and `fs.watch` takes a path), so a listing
// stays private until a confirmation after its last metadata read, and a watch is confirmed after its install and
// before every batch.
//
// The recorded limits, per operation (on Linux too, P5 O3-E: there a link the open followed is refused by the
// descriptor's own path before the descriptor is used, rather than by the kernel): `read` none by race, because the
// open cannot traverse a symlink, so no substitution by symlink is ever followed, and step 5 refuses anything else that
// changed between the open and the confirmation (the reading that step 5 alone closed it was wrong: its `realpath` and
// `stat` are two path steps an ancestor flipping symlink, directory, symlink can straddle; M1 review); hard links
// inside a root, and a directory renamed into a root, are in the tree when opened, accepted by design. `list`: a
// swap-and-restore between `readdir` and the final confirmation can let outside names and metadata (never contents)
// into the answer; a substitution that stands is refused by that confirmation, which holds both the request's spelling
// and the realpath the names, the entries' reads and the ignore check were made by (UX wave U6b-3a's branch panel: a
// moved real ancestor, the request's link retargeted to it, can keep the first on the opened directory while the second
// leads elsewhere). `watch`: a swap-and-restore between the install and its confirmation attaches the watcher outside
// until a batch's confirmation catches a standing swap, or forwards outside filenames if it was restored; a swap
// between a batch's confirmation and its per-name `lstat` classifies that batch's kinds from outside metadata.
// `openExternal` is path-checked immediately before `shell.openPath`, with no descriptor guarantee, and hands the OS
// only a regular, non-executable file of a document or media kind (`opensExternally`, an allowlist). E1: `reveal` takes
// the same pre-check and any regular file, since showing a file in Finder runs nothing.
//
// `write` (E5) is `read`'s boundary with a read-write open (and U6e's `writeOutside` shares it): it compares the file's
// hash and writes in place through the confirmed descriptor, never by path, so it shares `read`'s guarantee and never
// creates, renames or replaces a file.
// RW9 F3: the write itself, whole or not at all, and what is left between its compare and it: ./in-place.ts. A save that
// says which checkout its file was read in (./checkout.ts) is refused in another one at the same path.
import { isUtf8 } from 'node:buffer';
import { createHash, randomUUID } from 'node:crypto';
import fs, { type BigIntStats } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { isNoClient, NO_CLIENT_REASON, type ClientPort } from '@shared/client/port';
import type { ClientRef } from '@shared/ipc/client';
import type { AppSessionId } from '@shared/graph/ids';
import {
  BINARY_SNIFF_BYTES,
  FILES_LIST_MAX_ENTRIES,
  FILES_READ_DEFAULT_LENGTH,
  FILES_READ_MAX_LENGTH,
  FILES_WRITE_MAX_BYTES,
  opensExternally,
  type FilesChanged,
  type FilesEntry,
  type FilesListOutput,
  type FilesOpenExternalOutput,
  type FilesReadInput,
  type FilesReadOutput,
  type FilesReadResolvedInput,
  type FilesWriteInput,
  type FilesWriteOutput,
  type FilesRevealOutput, // E1
  type FilesGrantOutput, // U6e
  type FilesWriteOutsideInput, // U6e
  FILES_MOVED, // U6e
  FILES_PROTECTED, // U6f
  type FilesChooseOutsideInput, // U6f
  type FilesChooseOutsideOutput, // U6f
  type FilesListOutsideInput, // U6f
  type FilesListOutsideOutput, // U6f
  type FilesFollowInput, // U6b-4c
  type FilesFollowOutput, // U6b-4c
  type FilesAdmitInput, // U6b-4a
  type FilesAdmitOutput, // U6b-4a
} from '@shared/ipc/schema/files';
import type { FolderChanged } from '@shared/ipc/schema/folder';
import { isMarkdownName, MARKDOWN_RENDER_CAP } from '@shared/files/markdown'; // U6b-4c
import { clickTarget, fileLinkSteps, linkNamesPath, PAUSE } from '@shared/files/named'; // U6b-4c
import { HostCommandError } from '@shared/host/runtime';
import { ipcError } from '@shared/ipc/errors';
import { expandHome, type Home } from '@shared/machine/home-folders';
import { confirmOpened, NO_LINK, walk, WALKED } from '../fs/no-link';
import { ReleaseFences } from '../release-fences';
import { machineHome, machineHomes } from '@shared/machine/machine-home';
import { admittedFolder, rootsOf, under, type AllowlistRecord } from './allowlist';
import type { FileGrants } from './grants';
import type { FileLinks, LinkWhy } from './links';
import { fileMime, isTextMime } from './mime';
import { NAMED_PATH_MAX, NAMED_WAIT_MS, type AgentOf, type Naming } from './named';
import { checkoutOf } from './checkout'; // RW9 F3
import { SaveParts } from './save-parts';
import { createInPlace, type Ending } from './in-place'; // RW9 F3
import { listOutsideFolder, refused as refusedListing, walkOutside } from './outside-list';
import { sameIdentity, WatchTable, type Holder, type Identity, type Installation } from './watch';

export type BoundaryPoint = 'before-open' | 'after-walk' /* Linux: between the ancestors' walk and the open */ | 'after-open' | 'before-still' /* RW9 F1: before a folder's path is asked whether it holds that folder */ | 'after-checkout' /* RW9 F3: between a read's look at its checkout and its last at the path */ | 'after-readdir' | 'after-watch-install' | 'before-batch' | 'before-named' /* U6c: before the transcript is asked */ | 'after-read' /* U6b-2: between a raw read's bytes and its second look at the descriptor */ | 'after-outside-walk' /* U6f: between an outside walk and the step that takes its real path */ | 'before-ignored' /* U6b-3a: between a listing's entries' reads and its ignore check */ | 'after-follow-read' /* U6b-4c: between a followed Markdown file's read and its links' scan */ | 'before-follow-turn' /* U6b-4c: before a follow's Markdown proof takes its place in the line */ | 'before-follow-record' /* U6b-4c: between a follow's proof and the target's last resolution */ | 'before-write' /* RW9 F3: between a save's journal and its last compare */ | 'after-write' /* RW9 F3: between a save's bytes and its last look at the path */;
export interface BoundaryHooks {
  // Test-only: awaited at each named point, at most once per step, with the path as given (`before-batch` with the
  // watched realpath), so a test can substitute the tree there deterministically. Undefined in the product.
  at?(point: BoundaryPoint, path: string): Promise<void>;
}

export interface FilesServiceOptions {
  records: (appSessionId: AppSessionId) => AllowlistRecord | null; // `SessionReadModel.record` in the product
  hooks?: BoundaryHooks;
  emit?: (payload: FilesChanged) => void; // files.changed
  emitFolder?: (payload: FolderChanged) => void; // RW9 F1: folder.changed
  port?: Pick<ClientPort, 'openExternal' | 'reveal'>; // the client port (OX4): open a file in its viewer; E1: show it in Finder
  env?: NodeJS.ProcessEnv; // MAWS_E2E and MAWS_E2E_OPEN_LOG, the e2e's openExternal (and E1's reveal) seam
  // E2: whether the session's deliverable records name this realpath (main's `DeliverableReader.admitted`), consulted for
  // a path outside the roots by `read`, `openExternal` and `reveal` only (Design §3, Decision Log 18)
  admitted?: (appSessionId: AppSessionId, real: string) => Promise<boolean>;
  // 2026-11-06: the machine's homes as the home-root rule reads them for a remote caller (machineHomes; a suite's fake one)
  homes?: () => readonly string[];
  // UX wave U6c: whether the session's transcript names this path, as the request gave it (`createNamedPaths(...).names`).
  // Asked by `read` and `openExternal` alone, for a request that carries `named`, from this machine, for a path outside the
  // roots that no delivered file admits. Absent: nothing is admitted by name. UX wave U6b-4c (the branch panel): `located`,
  // as `agentNames`'s, asked for by a follow whose Markdown source is admitted by name, which keeps its places until then
  named?: (appSessionId: AppSessionId, path: string, signal?: AbortSignal, located?: () => void) => Promise<Naming>;
  // UX wave U6e (docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §B): the grants of chosen files
  // (absent: nothing is chosen, and `grant` is refused); whether the session's agent delivered the file at this real path
  // (absent: nothing is sent); MAWS's own folders, as real paths, which no write reaches (absent: none)
  grants?: Pick<FileGrants, 'add' | 'has'>;
  sent?: (appSessionId: AppSessionId, real: string) => Promise<boolean>;
  own?: () => readonly string[];
  // UX wave U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, decisions 12 and 13): the names among
  // a listed directory's entries that git ignores there (`createIgnoreCheck().names`), asked with the directory's
  // confirmed realpath and the identity of the directory opened there, which git is asked about only while that realpath
  // still names it; null when git gives no answer. Absent: nothing is asked and no entry is marked.
  ignored?: (dir: string, names: readonly string[], opened: Identity) => Promise<ReadonlySet<string> | null>;
  // UX wave U6f (§B): the lines of decision 10, one per ending of a claimed save and choice (absent: none); the daemon
  // user's home and the platform, which the walk of a claimed request reads (only macOS protects folders)
  outsideLog?: (line: string) => void;
  home?: () => string;
  platform?: NodeJS.Platform;
  // UX wave U6b-4c (Interfaces §D): the link records (absent: nothing is followed, and `follow` answers not-linked); the
  // search over one subagent's transcript of one conversation (M3's `namesInAgent`; absent: a subagent source is not-linked),
  // whose `located` is called once, when the request's call of the transcript locator has settled (answered, thrown, or
  // never made); and the log, one line per record written: the session and the time, never a path
  links?: Pick<FileLinks, 'add' | 'get'>;
  agentNames?: (appSessionId: AppSessionId, agent: AgentOf, path: string, signal?: AbortSignal, located?: () => void) => Promise<Naming>;
  log?: (line: string) => void;
  // RW9 F3: MAWS's own folder a save is written down in before it touches its file (./in-place.ts; absent, none is), and
  // what one cut off by the end of an earlier run came to, by its operation
  journal?: string;
  saveEnded?: (ending: Ending) => void;
}

/**
 * RW9 F1: a folder no session is in, as its check gave it (../folders/bindings.ts' `CheckedFolder`). It is its own only
 * root, and nothing outside it is admitted. `still`, whether its path holds that folder now, is asked between a
 * descriptor's open and the confirmation that the path names it, so what is read or written is that folder's.
 */
export type RootFolder = { readonly id: string; readonly path: string; still(): Promise<boolean>; /** Asked before each batch of a watch on it: the whole check again. */ stands?(): Promise<boolean> };
/** Whose files: a session's, or a folder's. */
export type FilesOf = AppSessionId | RootFolder;
const isFolder = (of: FilesOf): of is RootFolder => typeof of !== 'string';
const holdOf = (of: FilesOf): Holder['of'] => (isFolder(of) ? { folder: of.id } : { session: of });

/** Who asks: this machine's own client; another machine's with no claim; another machine's under the claim `machine.op` made for the act it runs. */
export type FilesCaller = { remote: false } | { remote: true; claim: null } | { remote: true; claim: { member: string; device: string; opId: string } };
export type FilesClaim = Extract<FilesCaller, { claim: object }>['claim'];
export const THIS_MACHINE: FilesCaller = { remote: false };
export const UNCLAIMED: FilesCaller = { remote: true, claim: null };
const callerOf = (remote: boolean): FilesCaller => (remote ? UNCLAIMED : THIS_MACHINE);
const claimOf = (caller: FilesCaller): FilesClaim | null => (caller.remote ? caller.claim : null);

// E2: what an operation may reach beyond the roots. Only looking at a file (`read`) and handing it to the OS
// (`openExternal`, `reveal`) admit a delivered file; `write`, `list` and `watch` never do, so a file an agent delivered
// from outside is never written through MAWS and the store's version copies are never edited in place. U6c: a file the
// transcript names, for `read` and `openExternal` alone, when the request asks (`Asked`). U6e: `admitOutside`, the outside
// rule (a grant, a delivery, the transcript), for those two and `writeOutside`, whose request always asks (`save`) and
// is never admitted by a result form or an added record.
interface Purpose {
  admitDelivered: boolean;
  admitOutside: boolean;
  save?: true;
}
const ROOTS_ONLY: Purpose = { admitDelivered: false, admitOutside: false };
const DELIVERED_TOO: Purpose = { admitDelivered: true, admitOutside: false };
const DELIVERED_OR_OUTSIDE: Purpose = { admitDelivered: true, admitOutside: true };
const OUTSIDE_SAVE: Purpose = { admitDelivered: false, admitOutside: true, save: true };

// U6c: what the request itself says about a name: whether it asked (`named`), and the signal its wait ends with (its
// client's end, `register.ts`). U6e: whether the agent asked for the open (`agent`), which no grant admits (decision 19).
// U6f: whether the person opened the protected folder the path lies in (`open`), for a claimed caller's walk.
// UX wave U6b-4c (the branch panel), for a follow's Markdown source: `expired`, whether the follow has ended, read after
// every file system call of the open, so an ended follow starts no further one; and `hold`, a place the follow keeps
// until the search's call of the transcript locator has settled, released by the search's `located`.
interface Asked {
  named?: boolean;
  agent?: boolean;
  signal?: AbortSignal;
  open?: boolean;
  expired?: () => boolean;
  hold?: () => () => void;
}

// U6e: what admitted a file outside the roots by the outside rule: the person chose it, the agent sent it, the
// transcript names it by a counted form, only by a result form, or another record of the Library points at it. The
// last two admit no save. U6b-4c: a link record, `linked` when it admits a save and `link-only` when the file that
// links it admits none (one a subagent's result form wrote is `result`).
type Mark = 'chosen' | 'linked' | 'sent' | 'named' | 'result' | 'link-only' | 'added';
// The marks a Markdown file holds when the service would save it for the session, which a link in it inherits (R4)
const SAVES: ReadonlySet<Mark> = new Set(['chosen', 'linked', 'sent', 'named']);

// 2026-11-06 (the home-root rule, ./allowlist.ts): `remote`, a request from another machine (the handler context's), whose
// roots leave out the machine's home and anything above it. U6f: where U6e took `remote`, `read`, `writeOutside` and
// `grant` take the caller, absent this machine's own client.
export interface FilesService {
  readonly saves: SaveParts;
  // RW9 F1: the same boundary over a checked folder (`RootFolder`), for a caller on another machine alone. `readIn`
  // answers the version of the file its bytes are of; a listing asks nothing of Git
  listIn(folder: RootFolder, path?: string): Promise<FilesListOutput>;
  readIn(folder: RootFolder, input: { path: string; offset?: number; length?: number; hash?: boolean }): Promise<FilesReadOutput & { version: string }>;
  writeIn(folder: RootFolder, input: Omit<FilesWriteInput, 'appSessionId'>, op?: string): Promise<FilesWriteOutput>; // RW9 F3
  watchIn(folder: RootFolder, path: string, owner: string): Promise<void>;
  unwatchIn(folder: Pick<RootFolder, 'id'>, path: string, owner: string): Promise<void>;
  list(input: { appSessionId: AppSessionId; path?: string }, remote?: boolean): Promise<FilesListOutput>;
  read(input: FilesReadInput, caller?: FilesCaller, signal?: AbortSignal): Promise<FilesReadOutput>; // U6c: `input.named`, answered with `named`; U6b-2: `input.raw`, answered with `identity`, for this machine's caller alone
  // P3-L (M6b fix wave 2): a file at a path main itself resolved (a File artifact's stored file, `library.read`), read as
  // `read` reads one: the path's realpath opened with no symlink anywhere on it, a regular file, the same answer. No
  // session and no roots: the caller's resolution is the admission, and a window never names the path.
  // P5 O7 M5a: `linkFree`, the path must be its own real path (no link anywhere on it) or the read is refused, so a caller
  // that resolved a path inside a directory it owns reads that file and nothing a link leads to (`library.read`'s export).
  readResolved(input: FilesReadResolvedInput, options?: { linkFree?: boolean }): Promise<FilesReadOutput>;
  write(input: FilesWriteInput, remote?: boolean, op?: string /* RW9 F3 */, standing?: () => boolean): Promise<FilesWriteOutput>; // E5
  writeOutside(input: FilesWriteOutsideInput, caller?: FilesCaller, signal?: AbortSignal, standing?: () => boolean): Promise<FilesWriteOutput>; // U6e; U6f: another machine's under a claim alone
  grant(appSessionId: AppSessionId, path: string, caller?: FilesCaller): Promise<FilesGrantOutput>; // U6e; U6f: another machine's under a claim alone
  listOutside(input: FilesListOutsideInput, caller: FilesCaller): Promise<FilesListOutsideOutput>; // U6f: another machine's under a claim alone
  chooseOutside(input: FilesChooseOutsideInput, caller: FilesCaller): Promise<FilesChooseOutsideOutput>; // U6f: another machine's under a claim alone
  follow(input: FilesFollowInput, caller?: FilesCaller, signal?: AbortSignal): Promise<FilesFollowOutput>; // U6b-4c: this machine's own caller alone
  admit(input: FilesAdmitInput, remote?: boolean, signal?: AbortSignal): Promise<FilesAdmitOutput>; // U6b-4a
  watch(appSessionId: AppSessionId, path: string, owner: string, remote?: boolean): Promise<void>;
  unwatch(appSessionId: AppSessionId, path: string, owner: string): Promise<void>;
  openExternal(appSessionId: AppSessionId, path: string, client: ClientRef | null, asked?: { named?: boolean; agent?: boolean; remote?: boolean; signal?: AbortSignal }): Promise<FilesOpenExternalOutput>; // U6c; U6e: `agent`
  reveal(appSessionId: AppSessionId, path: string, client: ClientRef | null): Promise<FilesRevealOutput>; // E1
  release(owner: string): void; // everything a client holds, when it ends
  watching(): string[];
  dispose(): void;
}

export const FILES_REFUSAL = "path outside the session's directories";

// UX wave U6b-4c (decision 7): follows in the service at once, each counted before its first file system call
export const FOLLOW_IN_FLIGHT_MAX = 9;
const LINKED: FilesFollowOutput = { status: 'linked' };
const INSIDE: FilesFollowOutput = { status: 'inside' };
const NOT_LINKED: FilesFollowOutput = { status: 'not-linked' };

// How many entries of one listing are read (`lstat`, and `readlink` for a link) at once: a directory of thousands of
// names must not start thousands of filesystem calls together.
const LIST_STAT_CONCURRENCY = 64;

const { O_RDONLY, O_RDWR, O_NONBLOCK, O_DIRECTORY } = fs.constants;
// No link on the way (../fs/no-link.ts). macOS 11 and later: O_NOFOLLOW_ANY refuses a symlink anywhere on the path the
// kernel walks, not only in its last component; Node's fs.constants does not carry it, so it is passed through
// numerically, and a test asserts the kernel honours it. It replaces O_NOFOLLOW rather than joining it: macOS answers
// EINVAL for the two together (measured, Node 22.23.2 on macOS 26.6.2), and O_NOFOLLOW_ANY alone refuses a symlink in
// the last component with ELOOP as well. Linux ignores the bit (P5 O3-E M2 fix round 1: `mawsd` serves files there), so
// there the bits are O_NOFOLLOW and the open is walked and confirmed (`openConfirmed`, below).
export { O_NOFOLLOW_ANY } from '../fs/no-link';
export const OPEN_FLAGS = O_RDONLY | O_NONBLOCK | NO_LINK;
// E5's write: the same open read-write, and nothing else: no O_CREAT (the editor edits a file it opened), no O_TRUNC
// (nothing is destroyed before the compare).
const WRITE_FLAGS = O_RDWR | O_NONBLOCK | NO_LINK;

class Refusal extends Error {
  constructor() {
    super(FILES_REFUSAL);
  }
}
// RW9 F1: another folder stands where the checked one did
export class FolderMoved extends Refusal {}
// U6e (decision 8): a write that would reach one of MAWS's own folders; U6f: told apart from a file the daemon's user
// may not write by the log's word alone, so it reads as the same message
class OwnFolder extends Error {
  constructor(path: string) {
    super(`not writable: ${path}`);
  }
}
const errno = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

// What steps 1 to 5b leave behind: the open descriptor, its fstat, and the confirmed realpath with its roots.
interface Confirmed {
  handle: FileHandle;
  stat: BigIntStats;
  real: string;
  roots: string[];
  mark: Mark | null; // U6e: what admitted it by the outside rule; null for a root's file and for a delivered one read without the key
}

export function createFilesService({ records, hooks, emit = () => {}, emitFolder = () => {} /* RW9 F1 */, port, env = process.env, admitted /* E2 */, homes = machineHomes, named /* U6c */, grants, sent, own /* U6e */, ignored /* U6b-3a */, outsideLog, home = machineHome, platform = process.platform /* U6f */, links, agentNames, log /* U6b-4c */, journal, saveEnded /* RW9 F3 */ }: FilesServiceOptions): FilesService {
  const at = async (point: BoundaryPoint, path: string) => {
    await hooks?.at?.(point, path);
  };
  const saves = new SaveParts();
  const place = createInPlace({ dir: journal, log, at, ended: saveEnded });
  const watches = new WatchTable({ emit, emitFolder, beforeBatch: (real) => at('before-batch', real) });
  // Per confirmed file identity (`dev:ino`), the tail of its writes' chain: two writes of one file (two tabs, two
  // sessions, a hard-link alias) compare and write one after the other. Removed when its chain drains.
  const writing = new Map<string, Promise<void>>();
  const releases = new ReleaseFences<string>(); // per client: an unwatch in flight across its release drops nothing

  // Step 1: absolute, already normal (a `..` is refused before the disk is touched, since the kernel resolves `/X/..`
  // only when `/X` exists) and with no trailing separator (under which `lstat` follows a final-component symlink, so
  // the check below would pass a link to a directory), a known session with at least one resolvable root, and a
  // realpath under one of them. E2: for a purpose that admits delivered files, a realpath outside every root that the
  // session's records name is a root of its own for the rest of the boundary (`under` accepts it as equal), so step 5
  // and every later confirmation hold for exactly that file and nothing beside it. U6c (Interfaces §C) and U6e (§B,
  // `precheck`): for `read`, `openExternal` and `writeOutside` asked by a caller on this machine, a realpath outside every
  // root that the outside rule admits is such a root of one too, with its mark; U6f: for `read` and `writeOutside` asked by
  // another machine's caller under a claim too; any other remote caller never reaches the question, and the transcript is
  // asked at most once, after everything that does not need it.
  async function precheck(appSessionId: AppSessionId, path: string, purpose: Purpose, caller: FilesCaller = THIS_MACHINE, asked: Asked = {}): Promise<{ roots: string[]; real0: string; mark: Mark | null }> {
    if (!isAbsolute(path)) throw new Error('path must be absolute');
    const record = records(appSessionId);
    if (!record) throw new Error(`unknown app session: ${appSessionId}`);
    if (normalize(path) !== path || (path !== sep && path.endsWith(sep))) throw new Refusal();
    // U6b-4c: an ended follow's open starts no further file system call
    const halt = () => {
      if (asked.expired?.() === true) throw new Refusal();
    };
    let roots = await rootsOf(record, caller.remote ? homes() : undefined); // 2026-11-06: a remote caller's, less the home
    halt();
    const delivers = purpose.admitDelivered && admitted !== undefined; // E2
    // U6e step 3: whether the outside rule may admit, settled from the request's own context before a grant, the Library
    // or the transcript is touched; U6f: a remote caller only under a claim, which `register.ts` hands the four acts alone
    const outside = purpose.admitOutside && (purpose.save === true || asked.named === true) && (!caller.remote || caller.claim !== null);
    let naming: Naming | undefined;
    const namesIt = async (): Promise<Naming> => {
      if (naming === undefined) {
        await at('before-named', path);
        halt();
        naming = named === undefined ? false : asked.hold === undefined ? await named(appSessionId, path, asked.signal) : await named(appSessionId, path, asked.signal, asked.hold());
        halt();
      }
      return naming;
    };
    const chosen = (real: string) => asked.agent !== true && grants !== undefined && grants.has(appSessionId, real);
    // U6b-4c (R5): a link record of the file, asked where a grant is asked, never for an open the agent asked for, and for
    // this machine's own caller alone (U6f's claimed caller reaches this question, and a grant admits it; a record must not)
    const followed = (real: string) => (asked.agent !== true && !caller.remote && links !== undefined ? links.get(appSessionId, real) : null);
    // a session with no resolvable root still reaches the evidence it may have (U6c's Decision Log 14 b)
    const evidence = outside && (named !== undefined || grants !== undefined || sent !== undefined || links !== undefined);
    if (roots.length === 0 && !delivers && !evidence) throw new Refusal();
    // U6f (decision 18): another machine's claimed caller touches nothing inside a protected folder the person did not
    // open, before the path is resolved and before any evidence is asked; a path under one of its roots, as written, is
    // the session's own
    const walk = claimOf(caller) !== null && !roots.some((root) => under(root, path)) ? await protectedFirst(path, asked.open === true) : null;
    const walked = walk !== null && 'real' in walk ? walk.real : null;
    if (walked !== null) await at('after-outside-walk', path);
    let real0: string;
    try {
      if (walk !== null && 'gone' in walk) throw walk.gone; // the walk showed the path is not there: nothing resolves it
      real0 = await fs.promises.realpath(path);
    } catch (error) {
      halt();
      const answer = await missing(path, roots, error, halt);
      // U6c (decision 16), U6e: a granted or named path that is gone says so, as one inside the roots does; U6b-4c: a
      // followed one too, by the path as given
      if (answer instanceof Refusal && outside && absent(error) && (chosen(path) || followed(path) !== null || (await namesIt()) !== false)) throw new Error(`not found: ${path}`, { cause: error });
      throw answer;
    }
    // U6f (the architect's ruling on the walk-to-use race): a path that changed between the walk and the resolution is
    // refused as moved, before any evidence is asked and before anything is opened
    if (walked !== null && walked !== real0) throw new Error(FILES_MOVED);
    halt();
    let mark: Mark | null = null;
    if (!roots.some((root) => under(root, real0))) {
      if (outside) {
        mark = await markOf(real0);
        if (mark === null) throw new Refusal();
      } else if (delivers && (await admitted?.(appSessionId, real0))) {
        // E2: without the key, unmarked; U6f (decision 9): another machine's request with the key, which the outside rule
        // does not admit, is told the file is one it cannot save
        if (caller.remote && asked.named === true) mark = 'added';
      } else throw new Refusal();
      roots = [...roots, real0]; // a root of one
    }
    // P0 opens no symlink (K1): a path that ends in one is refused even when its target lies inside, since step 3
    // opens real0, which is the target.
    halt();
    const final = await fs.promises.lstat(path).catch(() => null);
    halt();
    if (!final || final.isSymbolicLink()) throw new Refusal();
    return { roots, real0, mark };

    // U6e step 5: the first evidence that holds, in the order of decision 7. A save whose client ended meanwhile (its
    // signal) is admitted by none of it (S4): the grant asked again after the search would otherwise admit it. U6b-4c
    // (§D): a link record that admits a save beside each ask of the grant; a read-only one after the result form, so a
    // counted name always wins over it.
    async function markOf(real: string): Promise<Mark | null> {
      const mark = await firstEvidence(real);
      return purpose.save === true && asked.signal?.aborted === true ? null : mark;
    }
    async function firstEvidence(real: string): Promise<Mark | null> {
      if (chosen(real)) return 'chosen';
      if (followed(real)?.why === null) return 'linked';
      if (sent !== undefined && (await sent(appSessionId, real))) return 'sent';
      halt();
      const form = await namesIt();
      if (form === 'counted') return 'named';
      if (chosen(real)) return 'chosen'; // a grant made while the transcript was searched
      if (followed(real)?.why === null) return 'linked'; // a link followed meanwhile
      if (purpose.save === true) return null;
      if (form === 'result') return 'result';
      const link = followed(real);
      if (link !== null) return link.why === 'result' ? 'result' : 'link-only';
      halt();
      return delivers && (await admitted?.(appSessionId, real)) ? 'added' : null;
    }
  }

  // U6f (decision 18): the walk of a claimed path that enters no protected folder unopened, answering the real path it
  // ended at. `protected` is refused here, and so, failing closed, is every walk that cannot finish (the branch review,
  // Decision Log 33 (1)): a folder on the way that it cannot list (mode 0111) or a chain of links past its bound leaves
  // what lies beyond unseen, a protected folder included, so nothing resolves the path unchecked after it. One ending
  // alone goes on to the boundary's own steps, with no resolution of its own: a path shown not to be there (`gone`).
  async function protectedFirst(path: string, open: boolean): Promise<{ real: string } | { gone: Error }> {
    const walked = await walkOutside(path, where(), open);
    if (walked.ok) return { real: walked.real };
    const gone = walked.reason === 'protected' ? null : await goneAt(path, open);
    if (gone !== null) return { gone };
    throw new HostCommandError(ipcError('internal', FILES_PROTECTED, { refusal: 'protected' }));
  }
  // Whether `path` is not there, shown by the walk alone: its deepest ancestor the same walk resolves (whose inside the
  // walk found it may touch) holds no entry of the path's next part. The `lstat`'s own failure, or null when the part is
  // there (the walk then could not finish past it) or no ancestor resolves. A protected folder an ancestor's own last link
  // leads into is one the whole path's walk met on its way first, and refused there before this is asked.
  async function goneAt(path: string, open: boolean): Promise<Error | null> {
    const parts = path.split(sep).filter((part) => part !== '');
    for (let depth = parts.length - 1; depth >= 0; depth--) {
      const ancestor = await walkOutside(sep + parts.slice(0, depth).join(sep), where(), open);
      if (!ancestor.ok && ancestor.reason === 'protected') return null;
      if (!ancestor.ok) continue;
      return fs.promises.lstat(join(ancestor.real, parts[depth]!)).then(
        () => null,
        (error: unknown) => (absent(error) ? (error as Error) : null),
      );
    }
    return null;
  }
  const where = (): Home => ({ home: home(), platform });

  // The one open of the service, every descriptor's (`openConfirmed`'s and `readResolved`'s): `real` with no link on
  // its way (../fs/no-link.ts). On Linux its ancestors are walked first, and an ancestor turned into a link between the
  // walk and the open, which the open followed, is refused by the descriptor's own path, closed before anything is read
  // from it or written to it (any failure to confirm it, too). A walk's link is coded ELOOP, a missing ancestor ENOENT,
  // as the open's own would be.
  async function openNoLink(real: string, flags: number, path: string, halt: () => void = () => {}): Promise<FileHandle> {
    if (WALKED) {
      await walk(dirname(real), halt);
      await at('after-walk', path);
      halt();
    }
    const handle = await fs.promises.open(real, flags);
    try {
      halt(); // U6b-4c: an open that answered after its follow ended is closed unconfirmed
      await confirmOpened(handle.fd, real);
    } catch {
      await handle.close();
      throw new Refusal();
    }
    return handle;
  }

  // RW9 F1: step 1 for a checked folder: the path as given, absolute and normal, resolved under the folder's own path. A
  // link that leads out of it is refused as one that leads out of a session's roots.
  async function precheckIn(folder: RootFolder, path: string): Promise<{ roots: string[]; real0: string; mark: null }> {
    if (!isAbsolute(path)) throw new Error('path must be absolute');
    if (normalize(path) !== path || (path !== sep && path.endsWith(sep)) || !under(folder.path, path)) throw new Refusal();
    const roots = [folder.path];
    let real0: string;
    try {
      real0 = await fs.promises.realpath(path);
    } catch (error) {
      throw await missing(path, roots, error);
    }
    if (!under(folder.path, real0) || (await fs.promises.lstat(path).catch(() => null))?.isSymbolicLink() !== false) throw new Refusal();
    return { roots, real0, mark: null };
  }
  // Step 5, and the later confirmations: of a folder, that its path holds it, then that the path given names the object
  // opened. Another folder there with the same bytes, put back in between, has to come and go between the two.
  async function confirmIn(of: FilesOf, path: string, roots: readonly string[], opened: Identity, halt?: () => void): Promise<string> {
    if (isFolder(of)) {
      await at('before-still', path);
      if (!(await of.still())) throw new FolderMoved();
    }
    return confirm(path, roots, opened, halt);
  }

  // Steps 2 to 5b for a regular file (`read`; `write` opens it read-write) or a directory (`list`, `watch`). The caller
  // closes the handle.
  async function openConfirmed(of: FilesOf, path: string, kind: 'file' | 'write' | 'dir', purpose: Purpose = ROOTS_ONLY, caller: FilesCaller = THIS_MACHINE, asked: Asked = {}): Promise<Confirmed> {
    const { roots, real0, mark } = isFolder(of) ? await precheckIn(of, path) : await precheck(of, path, purpose, caller, asked);
    if (kind !== 'dir') await place.ready(real0); // RW9 F3: what a cut save left is mended before anyone is shown it
    await at('before-open', path);
    // U6b-4c: an ended follow's open starts no further file system call (its refusal, which says nothing of the file)
    const halt = () => {
      if (asked.expired?.() === true) throw new Refusal();
    };
    halt();
    let handle: FileHandle;
    try {
      // real0 with no link on its way: the descriptor names an object reached through no symlink at all, beneath a root
      // that is itself a realpath, so the open is a containment check of its own and step 5 a second one.
      handle = await openNoLink(real0, kind === 'dir' ? OPEN_FLAGS | O_DIRECTORY : kind === 'write' ? WRITE_FLAGS : OPEN_FLAGS, path, halt);
    } catch (error) {
      if (error instanceof Refusal) throw error;
      // ELOOP (a component of real0 became a symlink), ENOTDIR, EISDIR and the rest: no descriptor exists to confirm,
      // so no type is named; ENOENT says `not found` only under the leak rule. A write refused permission names the
      // path, which step 1 found in-root, so the message leaks nothing.
      const code = errno(error);
      if (kind === 'write' && (code === 'EACCES' || code === 'EPERM')) throw new Error(`not writable: ${path}`, { cause: error });
      throw code === 'ENOENT' ? await missing(path, roots, error, halt) : new Refusal();
    }
    try {
      halt();
      const stat = await handle.stat({ bigint: true });
      await at('after-open', path);
      halt();
      const real = await confirmIn(of, path, roots, stat, halt);
      halt();
      if (kind !== 'dir' && !stat.isFile()) throw new Error(`not a regular file: ${path}`);
      if (kind === 'dir' && !stat.isDirectory()) throw new Error(`not a directory: ${path}`);
      return { handle, stat, real, roots, mark };
    } catch (error) {
      await handle.close();
      throw error;
    }
  }

  // RW9 F3: an open for a read, with the word for the checkout the opened file is in. The word is looked up by the path, so
  // the path is confirmed once more after it: else the text would be one checkout's and the word that of the one put in its
  // place. Moved meanwhile, it is opened anew, once.
  async function openInCheckout(open: () => Promise<Confirmed>, path: string): Promise<Confirmed & { checkout: string | null }> {
    for (let again = true; ; again = false) {
      const opened = await open();
      try {
        if (opened.mark !== null) return { ...opened, checkout: null };
        const checkout = await checkoutOf(opened.real, opened.roots);
        await at('after-checkout', path);
        await confirm(path, opened.roots, opened.stat);
        return { ...opened, checkout };
      } catch (error) {
        await opened.handle.close();
        if (!again) throw error;
      }
    }
  }

  async function list({ appSessionId, path }: { appSessionId: AppSessionId; path?: string }, remote = false): Promise<FilesListOutput> {
    if (path === undefined) return listRoots(appSessionId, remote);
    return listOf(appSessionId, path, callerOf(remote));
  }

  async function listOf(of: FilesOf, path: string, caller: FilesCaller): Promise<FilesListOutput> {
    const { handle, stat, real, roots } = await openConfirmed(of, path, 'dir', ROOTS_ONLY, caller);
    try {
      const names = await fs.promises.readdir(real).catch(async () => {
        throw await afterConfirmed(path, roots);
      });
      await at('after-readdir', path);
      // Private until the final confirmation below; an entry whose lstat or readlink fails is dropped unnamed.
      const collected = (await mapBounded(names, LIST_STAT_CONCURRENCY, (name) => entryAt(real, name))).filter((entry) => entry !== null);
      const sorted = collected.sort((a, b) => Number(b.kind === 'dir') - Number(a.kind === 'dir') || a.name.localeCompare(b.name));
      const entries = sorted.slice(0, FILES_LIST_MAX_ENTRIES);
      // U6b-3a (decisions 12 and 13): which of the answered entries git ignores, asked in the confirmed directory, of the
      // object opened there, before the last confirmation, so a swap while git runs refuses the listing as a swap after the reads does; no answer marks
      // nothing, and a name the answer holds that the listing does not carry is dropped
      await at('before-ignored', path);
      const marked = ignored === undefined ? null : await ignored(real, entries.map((entry) => entry.name), stat);
      await confirmIn(of, path, roots, stat);
      await confirmSpelling(real, stat); // the spelling every read above, and git, was handed
      const root = roots.filter((candidate) => under(candidate, real)).sort((a, b) => b.length - a.length)[0] ?? null;
      return {
        root,
        path: real,
        entries: marked === null || marked.size === 0 ? entries : entries.map((entry) => (marked.has(entry.name) ? { ...entry, ignored: true as const } : entry)),
        truncated: sorted.length > FILES_LIST_MAX_ENTRIES,
      };
    } finally {
      await handle.close();
    }
  }

  async function listRoots(appSessionId: AppSessionId, remote: boolean): Promise<FilesListOutput> {
    const record = records(appSessionId);
    if (!record) throw new Error(`unknown app session: ${appSessionId}`);
    const roots = await rootsOf(record, remote ? homes() : undefined);
    if (roots.length === 0) throw new Refusal();
    const entries = await Promise.all(
      roots.map(async (root): Promise<FilesEntry | null> => {
        const stat = await fs.promises.stat(root).catch(() => null);
        return stat && { name: basename(root) || root, path: root, kind: kindOf(stat), size: stat.size, mtimeMs: stat.mtimeMs, target: null };
      }),
    );
    return { root: null, path: '', entries: entries.filter((entry) => entry !== null), truncated: false };
  }

  async function read({ appSessionId, path, offset = 0, length = FILES_READ_DEFAULT_LENGTH, hash = false, named: asksNamed, agent, raw: asksRaw, open }: FilesReadInput, caller: FilesCaller = THIS_MACHINE, signal?: AbortSignal): Promise<FilesReadOutput> {
    // E2: a delivered file is read; U6c: a named one too, and its every answer says so; U6e: every file the outside rule
    // admits, its every answer saying what it is (`outside`), and a file of MAWS's own saying so for every caller
    const { handle, stat, real, mark, checkout } = await openInCheckout(() => openConfirmed(appSessionId, path, 'file', DELIVERED_OR_OUTSIDE, caller, { named: asksNamed, agent, signal, open }), path);
    let version = '';
    // U6b-2: a raw read is this machine's caller's alone; another machine's `raw` is passed over, claimed or not
    const answer = await readOpened(handle, stat, real, offset, length, hash, asksRaw === true && !caller.remote ? { path } : null, async () => void (version = await versionRead(handle, stat)));
    return {
      ...answer,
      version,
      ...(checkout === null ? {} : { checkout }),
      ...(mark === null ? {} : { named: true as const, outside: outsideOf(mark, real) }),
      ...(isOwn(real) ? { own: true as const } : {}),
    };
  }

  // U6e: what a read answers of a file the outside rule admitted; U6b-4c (decision 11): a file linked only by one that admits
  // no save says so beside the reason a window from before it reads
  function outsideOf(mark: Mark, real: string): NonNullable<FilesReadOutput['outside']> {
    if (mark === 'link-only') return { real, writable: false, why: 'result', linked: true };
    return mark === 'result' || mark === 'added' ? { real, writable: false, why: mark } : { real, writable: true };
  }

  // U6e (decision 8): a confirmed real path under one of MAWS's own folders
  function isOwn(real: string): boolean {
    return own !== undefined && own().some((folder) => under(folder, real));
  }

  // P3-L (M6b fix wave 2): see `FilesService.readResolved`.
  async function readResolved({ path, offset = 0, length = FILES_READ_DEFAULT_LENGTH, hash = false }: FilesReadResolvedInput, options: { linkFree?: boolean } = {}): Promise<FilesReadOutput> {
    if (!isAbsolute(path)) throw new Error('path must be absolute');
    let real: string;
    try {
      real = await fs.promises.realpath(path);
    } catch (error) {
      throw errno(error) === 'ENOENT' ? new Error(`not found: ${path}`, { cause: error }) : new Refusal();
    }
    if (options.linkFree && real !== path) throw new Refusal(); // P5 O7 M5a: a link on the way; the open below refuses one made after this
    await at('before-open', path);
    let handle: FileHandle;
    try {
      handle = await openNoLink(real, OPEN_FLAGS, path); // P5 O3-E: read's open, walked and confirmed on Linux (§D)
    } catch (error) {
      throw errno(error) === 'ENOENT' ? new Error(`not found: ${path}`, { cause: error }) : new Refusal();
    }
    let stat: BigIntStats;
    try {
      stat = await handle.stat({ bigint: true });
      await at('after-open', path);
      if (!stat.isFile()) throw new Error(`not a regular file: ${path}`);
    } catch (error) {
      await handle.close();
      throw error;
    }
    return readOpened(handle, stat, real, offset, length, hash);
  }

  // The read itself, over a confirmed descriptor it closes. UX wave U6b-2 (its execution document's M2): a raw read
  // (`raw`, with the path as the request gave it) answers the bytes of exactly the range asked as base64, unsettled,
  // with the descriptor's `identity`; the descriptor's state is read again after the bytes, and a read whose file
  // changed between the two is refused, so one answer never holds bytes of two versions. What passes is a write that
  // leaves all five values as they were (a file system whose times did not move between them).
  async function readOpened(handle: FileHandle, stat: BigIntStats, real: string, offset: number, length: number, hash: boolean, raw: { path: string } | null = null, read: () => Promise<void> = async () => {}): Promise<FilesReadOutput> {
    try {
      // A hashed read is one read of the descriptor: the whole file into one buffer, hashed, and every byte answered
      // (the chunk, the sniffed head, the settle step's extra bytes, `bytes` itself) taken from that buffer, so the chunk
      // is always the hashed file's even when the file changes meanwhile; `utf8` is a strict decode of that same buffer.
      // Past the cap no hash is answered.
      const whole = hash && Number(stat.size) <= FILES_READ_MAX_LENGTH ? await readWhole(handle, Number(stat.size), FILES_READ_MAX_LENGTH) : null;
      const bytesAt: ByteSource = whole ? async (count, position) => whole.subarray(position, position + count) : (count, position) => readFully(handle, count, position);
      const size = whole ? whole.length : Number(stat.size);
      let chunk = await bytesAt(Math.max(0, Math.min(length, size - offset)), offset);
      const head = offset === 0 && chunk.length >= Math.min(BINARY_SNIFF_BYTES, size) ? chunk.subarray(0, BINARY_SNIFF_BYTES) : await bytesAt(Math.min(BINARY_SNIFF_BYTES, size), 0);
      const mime = fileMime(basename(real), head);
      const encoding = !raw && isTextMime(mime) ? 'utf8' : 'base64';
      if (encoding === 'utf8') chunk = await settleText(bytesAt, chunk, offset, size);
      const identity = raw ? await sameVersion(handle, stat, raw.path) : null;
      await read(); // RW9 F1: while the descriptor is open
      return {
        encoding,
        content: chunk.toString(encoding),
        bytes: size,
        offset,
        length: chunk.length,
        truncated: offset + chunk.length < size,
        mime,
        hash: whole ? sha256(whole) : null,
        utf8: whole ? isUtf8(whole) : null,
        ...(identity !== null && { identity }),
      };
    } finally {
      await handle.close();
    }
  }

  // U6b-2: the identity of the version a raw read's bytes are of, once its bytes are read: the descriptor's state then is
  // still the one confirmed before them, else the read is refused.
  async function sameVersion(handle: FileHandle, before: BigIntStats, path: string): Promise<string> {
    await at('after-read', path);
    const identity = identityOf(before);
    if (identityOf(await handle.stat({ bigint: true })) !== identity) throw new Error(`changed while reading: ${path}`);
    return identity;
  }

  // RW9 F3: the version a page is of. A file being written while it is read still answers, as a log a program appends to
  // must; that page's version is then of no other page, so pages of one version are of one file.
  async function versionRead(handle: FileHandle, before: BigIntStats): Promise<string> {
    const [was, now] = [identityOf(before), identityOf(await handle.stat({ bigint: true }))];
    return was === now ? was : `${was}~${now}~${randomUUID()}`;
  }

  // E5's hash-checked save (E5 execution document, Interfaces "The write"): `read`'s boundary opened read-write, then,
  // inside the file's critical section, the compare against the bytes read through the descriptor and the write in
  // place through it (./in-place.ts).
  // RW9 F3: `checkout`, the word its read gave of where the file is, compared once the file is open.
  async function write({ appSessionId, ...input }: FilesWriteInput, remote = false, op?: string, standing?: () => boolean): Promise<FilesWriteOutput> {
    return writeOf(appSessionId, input, callerOf(remote), op, standing);
  }

  async function writeOf(of: FilesOf, { path, content, expectedHash, checkout }: Omit<FilesWriteInput, 'appSessionId'>, caller: FilesCaller, op?: string, standing?: () => boolean): Promise<FilesWriteOutput> {
    const bytes = sized(content);
    return save(of, await openConfirmed(of, path, 'write', ROOTS_ONLY, caller), path, bytes, expectedHash, { standing, ...(checkout !== undefined && { checkout }), ...(op !== undefined && { op }) });
  }

  // U6e (§B): the save of a file the outside rule admits for a save (or of a root's file), the real path it was shown
  // compared with the one confirmed at the open (write rule, line 3). U6f: another machine's caller only under a claim,
  // each of whose endings is a line of the log
  async function writeOutside({ appSessionId, path, content, expectedHash, real, open }: FilesWriteOutsideInput, caller: FilesCaller = THIS_MACHINE, signal?: AbortSignal, standing?: () => boolean): Promise<FilesWriteOutput> {
    if (caller.remote && caller.claim === null) throw new Refusal();
    const saved = async (): Promise<{ answer: FilesWriteOutput; real: string; bytes: number }> => {
      const bytes = sized(content);
      const confirmed = await openConfirmed(appSessionId, path, 'write', OUTSIDE_SAVE, caller, { signal, open: open === true });
      return { answer: await save(appSessionId, confirmed, path, bytes, expectedHash, { real, signal, standing, ...(caller.remote && caller.claim !== null && { op: caller.claim.opId }) }), real: confirmed.real, bytes: bytes.length };
    };
    const claim = claimOf(caller);
    if (claim === null) return (await saved()).answer;
    const logged = (ending: string) => logOutside(`outside write: ${askedBy(claim, appSessionId)}: ${ending}`);
    try {
      const done = await saved();
      logged(done.answer.status === 'ok' ? `ok ${done.bytes} bytes ${done.real}` : `conflict ${done.real}`);
      return done.answer;
    } catch (error) {
      logged(`refused (${writeRefusalWord(error)}) ${path}`);
      throw error;
    }
  }

  // U6f (decision 10): the daemon's own record of an outside act from another machine, which no failure of it changes;
  // always one line, whatever the path it names holds
  function logOutside(line: string): void {
    try {
      outsideLog?.(oneLine(line));
    } catch {
      // the act's answer stands; the log is the daemon's, and a line it could not take is not the act's to report
    }
  }

  function sized(content: string): Buffer {
    const bytes = Buffer.from(content, 'utf8');
    if (bytes.length > FILES_WRITE_MAX_BYTES) throw new Error('content too large');
    return bytes;
  }

  // The writes' shared part, over a confirmed read-write descriptor it closes: MAWS's own folders refused (U6e, write
  // rule line 5), what the caller was shown of the place compared when given (`real`, `checkout`), then the file's
  // section. `op`: the operation it runs under, by which its end is asked about. `signal`: the outside save's client end, which refuses the save before the section and again inside it,
  // before anything is written (S4).
  async function save(of: FilesOf, { handle, stat, real, roots }: Confirmed, path: string, bytes: Buffer, expectedHash: string, shown: { real?: string; checkout?: string; signal?: AbortSignal; op?: string; standing?: () => boolean }): Promise<FilesWriteOutput> {
    const tooLarge = () => new Error(`too large to edit: ${path}`);
    const ended = () => {
      if (shown.signal?.aborted === true || shown.standing?.() === false) throw new Refusal();
    };
    const conflict = (found: Buffer): FilesWriteOutput => ({ status: 'conflict', hash: sha256(found) });
    const content = async (opened: FileHandle, size: number): Promise<Buffer> => {
      const whole = size <= FILES_WRITE_MAX_BYTES ? await readWhole(opened, size, FILES_WRITE_MAX_BYTES) : null;
      if (whole === null) throw tooLarge();
      return whole;
    };
    try {
      if (isOwn(real)) throw new OwnFolder(path);
      if (shown.real !== undefined && real !== shown.real) throw new Error(FILES_MOVED);
      if (Number(stat.size) > FILES_WRITE_MAX_BYTES) throw tooLarge();
      ended();
      return await exclusive(`${stat.dev}:${stat.ino}`, async () => {
        ended(); // a write of the same file ahead of it may have kept it waiting
        const current = await content(handle, Number((await handle.stat()).size)); // the cap applies to the size as it is inside the section
        if (sha256(current) !== expectedHash) return conflict(current);
        if (shown.checkout !== undefined && (await checkoutOf(real, roots)) !== shown.checkout) throw new Error(FILES_MOVED);
        if (current.equals(bytes)) return { status: 'ok', hash: sha256(bytes) };
        // The first confirmation immediately precedes the synchronous write. After it the journal must
        // account for the write even if another conversation has since taken over.
        let begun = false;
        const here = () => confirmIn(of, path, roots, stat).then((now) => {
          if (!begun) ended();
          begun = true;
          return now === real;
        }, () => false);
        const saved = await place.write({ handle, stat, real }, current, bytes, here, shown.op);
        if (saved.status === 'ok') return { status: 'ok', hash: sha256(bytes) };
        if (saved.status === 'changed') return conflict(await content(handle, Number((await handle.stat()).size)));
        // The path leads to another file now, or to none, which this says: what it holds is another program's
        const other = await openConfirmed(of, path, 'file');
        try {
          return conflict(await content(other.handle, Number(other.stat.size)));
        } finally {
          await other.handle.close();
        }
      });
    } finally {
      await handle.close();
    }
  }

  // U6e (§B): the record of a file the person chose in main's chooser, by its real path, for this session; a caller on
  // another machine with no claim, and a service given no grants, are refused. U6f: another machine's claimed caller
  // reaches it through `chooseOutside` alone, which hands it the real path its walk ended at.
  async function grant(appSessionId: AppSessionId, path: string, caller: FilesCaller = THIS_MACHINE): Promise<FilesGrantOutput> {
    if (caller.remote && caller.claim === null) throw new Refusal();
    if (!isAbsolute(path)) throw new Error('path must be absolute');
    if (!records(appSessionId)) throw new Error(`unknown app session: ${appSessionId}`);
    if (normalize(path) !== path || (path !== sep && path.endsWith(sep))) throw new Refusal();
    if (grants === undefined) throw new Refusal();
    let real: string;
    try {
      real = await fs.promises.realpath(path);
    } catch (error) {
      throw absent(error) ? new Error(`not found: ${path}`, { cause: error }) : new Refusal();
    }
    const target = await fs.promises.lstat(real).catch(() => null);
    if (!target?.isFile()) return { status: 'refused', reason: 'not-a-file' };
    grants.add(appSessionId, real);
    return { status: 'granted', path: real };
  }

  // U6f (§B, decision 8): one page of one folder of this machine, for another machine's chooser under a claim; this
  // machine's own chooser is the system's
  async function listOutside({ appSessionId, path, open, cursor }: FilesListOutsideInput, caller: FilesCaller): Promise<FilesListOutsideOutput> {
    if (claimOf(caller) === null) throw new Refusal();
    if (!records(appSessionId)) throw new Error(`unknown app session: ${appSessionId}`);
    const named = expandHome(path ?? '~', home());
    if (named === null) return refusedListing('no-folder');
    const walked = await walkOutside(named, where(), open === true);
    if (!walked.ok) return refusedListing(walked.reason === 'protected' ? 'protected' : 'no-folder');
    await at('after-outside-walk', named);
    return listOutsideFolder(walked.real, where(), cursor); // the walk's real path, resolved once
  }

  // U6f (§B, decision 7): the person's pick in another machine's chooser, under a claim: the whole path walked, a last
  // link's target included, then U6e's grant of the real path the walk ended at, and the log's line
  async function chooseOutside({ appSessionId, path, open }: FilesChooseOutsideInput, caller: FilesCaller): Promise<FilesChooseOutsideOutput> {
    const claim = claimOf(caller);
    if (claim === null) throw new Refusal();
    const logged = (ending: string) => logOutside(`outside choice: ${askedBy(claim, appSessionId)}: ${ending}`);
    let answer: FilesChooseOutsideOutput;
    try {
      if (!records(appSessionId)) throw new Error(`unknown app session: ${appSessionId}`);
      const named = expandHome(path, home());
      const walked = named === null ? null : await walkOutside(named, where(), open === true);
      if (walked === null || !walked.ok) answer = { status: 'refused', reason: walked?.ok === false && walked.reason === 'protected' ? 'protected' : 'no-file' };
      else {
        await at('after-outside-walk', path);
        answer = await grant(appSessionId, walked.real, caller); // the walk's real path, not the typed one resolved again
      }
    } catch (error) {
      logged(`refused (other) ${path}`);
      throw error;
    }
    logged(answer.status === 'granted' ? `granted ${answer.path}` : `refused (${answer.reason}) ${path}`);
    return answer;
  }

  // UX wave U6b-4c (Interfaces §D, decision 7): the follows in the service now, and the line of Markdown proofs, one at a time
  let following = 0;
  const proofs = oneAtATime();

  // `files.follow`: the follow of a link the person clicked, in the order of §D. Its patience is NAMED_WAIT_MS from here,
  // and it bounds the answer: once the patience has run out or the client has ended, the follow is ended (one latch, set
  // before the reply is given, which the record's synchronous step reads too), answers not-linked at once, whatever step
  // is under way, and its work starts no further step. A follow is counted from before its first file system call until
  // its own work has ended (its locator's call included, `hold`), not until it answered (decision 7): a step stuck on a
  // mount that stopped answering keeps its place, and its place in the proofs' line where it holds one. A subagent's
  // search that runs on in the search's slot is bounded there and not counted here: an ended follow stops waiting for it.
  async function follow(input: FilesFollowInput, caller: FilesCaller = THIS_MACHINE, signal?: AbortSignal): Promise<FilesFollowOutput> {
    if (caller.remote) throw new Refusal(); // any caller that is not this machine's own, under a claim or not (R1)
    if (links === undefined || following >= FOLLOW_IN_FLIGHT_MAX) return NOT_LINKED;
    following += 1;
    let holds = 1;
    const leave = () => {
      holds -= 1;
      if (holds === 0) following -= 1;
    };
    const hold = (): (() => void) => {
      holds += 1;
      let left = false;
      return () => {
        if (left) return;
        left = true;
        leave();
      };
    };
    const deadline = Date.now() + NAMED_WAIT_MS;
    let ended = false;
    let end!: () => void;
    // the branch panel: what the follow's searches wait with is its own end (its patience, or its client's end), so a
    // search's waiter leaves with the follow and queues nothing for it after
    const stop = new AbortController();
    const ending = new Promise<void>((resolve) => (end = () => ((ended = true), stop.abort(), resolve())));
    const over = () => ended || signal?.aborted === true || Date.now() > deadline;
    const work = followLink(input, links, deadline, stop.signal, over, ending, hold);
    const settled = () => leave();
    void work.then(settled, settled); // the place is the work's, until it has ended
    return Promise.race([work, patience(deadline, signal, work, end).then(() => NOT_LINKED)]);
  }

  async function followLink({ appSessionId, path, from }: FilesFollowInput, store: Pick<FileLinks, 'add'>, deadline: number, signal: AbortSignal | undefined, over: () => boolean, ending: Promise<void>, hold: () => () => void): Promise<FilesFollowOutput> {
    // step 2: what a read refuses, refused as a read refuses it; a path past the search's bound links nothing
    if (!isAbsolute(path)) throw new Error('path must be absolute');
    const record = records(appSessionId);
    if (!record) throw new Error(`unknown app session: ${appSessionId}`);
    if (normalize(path) !== path || (path !== sep && path.endsWith(sep))) throw new Refusal();
    if (Buffer.byteLength(path) > NAMED_PATH_MAX) return NOT_LINKED;
    // step 3, the early answers (decision 4): a path that ends in a link or does not resolve links nothing; one under the
    // session's folders needs no record, whatever it is. After each step the patience is read before the next starts.
    const roots = await rootsOf(record);
    if (over()) return NOT_LINKED;
    const final = await fs.promises.lstat(path).catch(() => null);
    if (over() || final === null || final.isSymbolicLink()) return NOT_LINKED;
    const real0 = await fs.promises.realpath(path).catch(() => null);
    if (over() || real0 === null) return NOT_LINKED;
    if (roots.some((root) => under(root, real0))) return INSIDE;
    // step 4, the proof, by where the link stands
    const proof = 'file' in from ? await provedByFile(appSessionId, from.file, path, deadline, signal, over, hold) : await provedByAgent(appSessionId, from, path, signal, ending, hold);
    if (over() || proof === null) return NOT_LINKED;
    // step 5, the target resolved once more, the last thing learned before the record (as `grant` resolves the file it
    // records): a Markdown source's record is of the real path its second test found, or of none
    await at('before-follow-record', path);
    if (over()) return NOT_LINKED;
    const real = await fs.promises.realpath(path).catch(() => null);
    if (over() || real === null) return NOT_LINKED;
    const last = await fs.promises.lstat(path).catch(() => null);
    if (over() || last === null || last.isSymbolicLink()) return NOT_LINKED;
    const target = await fs.promises.lstat(real).catch(() => null);
    if (over() || !target?.isFile()) return NOT_LINKED;
    if (roots.some((root) => under(root, real))) return INSIDE;
    if (proof.real !== null && proof.real !== real) return NOT_LINKED;
    // one synchronous step after the last await: the latch the reply set, the patience and the client read, then the
    // record and its line
    if (over()) return NOT_LINKED;
    store.add(appSessionId, real, from, proof.why);
    logLink(`a link followed for session ${appSessionId} at ${new Date().toISOString()}`);
    return LINKED;
  }

  // Step 4 for a Markdown file (R2, R3): admitted and opened for the session as a read that asks by name opens it, read
  // whole through that descriptor, and scanned by the window's own reading. A link is the link when its path, as the click
  // reads it from the file's folder as the request spelled it, is the asked path, and when the same written path, resolved
  // from the folder the daemon confirmed the file in, leads to the asked path's real path. Inside the proofs' line, one at
  // a time; the descriptor is closed on every path, and the file never opened again. Answers the real path that second test
  // found, and whether a save is admitted: when the service would save the Markdown file itself for the session (R4).
  // The branch panel: the proof's turn, as the follow's place, is kept until the search the source's admission may ask has
  // had its locator's call settle (`hold`), so a stalled locator holds the proofs' line and not a slot nobody counts; and
  // the open and the read stop at the first file system call after the follow has ended.
  async function provedByFile(appSessionId: AppSessionId, file: string, path: string, deadline: number, signal: AbortSignal | undefined, over: () => boolean, hold: () => () => void): Promise<{ real: string; why?: LinkWhy } | null> {
    if (!isMarkdownName(basename(file))) return null;
    await at('before-follow-turn', file);
    if (over() || !(await proofs.enter(deadline, signal))) return null;
    let turns = 1; // the turn in the proofs' line is the proof's, and the locator's while one is asked
    const leaveTurn = () => {
      turns -= 1;
      if (turns === 0) proofs.leave();
    };
    const holdTurn = () => {
      turns += 1;
      const place = hold();
      let left = false;
      return () => {
        if (left) return;
        left = true;
        place();
        leaveTurn();
      };
    };
    try {
      if (over()) return null;
      let source: Confirmed;
      try {
        source = await openConfirmed(appSessionId, file, 'file', DELIVERED_OR_OUTSIDE, THIS_MACHINE, { named: true, signal, expired: over, hold: holdTurn });
      } catch {
        return null; // not admitted, not there, not a regular file: nothing is said of why
      }
      if (over()) {
        await source.handle.close();
        return null;
      }
      let text: string;
      try {
        if (Number(source.stat.size) > MARKDOWN_RENDER_CAP) return null;
        const whole = await readWhole(source.handle, Number(source.stat.size), MARKDOWN_RENDER_CAP, over);
        if (whole === null || !isTextMime(fileMime(basename(source.real), whole.subarray(0, BINARY_SNIFF_BYTES)))) return null;
        text = whole.toString('utf8'); // as a read decodes it
      } catch {
        return null;
      } finally {
        await source.handle.close();
      }
      await at('after-follow-read', file);
      if (over()) return null;
      const found = await linkedFrom(text, dirname(file), dirname(source.real), path, over);
      if (found === null) return null;
      return !isOwn(source.real) && (source.mark === null || SAVES.has(source.mark)) ? { real: found } : { real: found, why: 'linked' };
    } finally {
      leaveTurn();
    }
  }

  // The home a `~/…` link of a followed file names, by its real path as the window and the transcript's search read it
  // (`machineHome`): read once per service and never synchronously, so a slow mount holds no follow's turn of the loop.
  let realHomeOnce: Promise<string> | null = null;
  const canonicalHome = (): Promise<string> => (realHomeOnce ??= fs.promises.realpath(home()).catch(() => home()));

  // R3's two tests over the links of one text, giving the event loop back at every pause of the rule's scan and ending it
  // once the client has ended or the patience has run out. The second test is run on the link that passed the first, by
  // the path it writes, both resolutions made then. Answers the asked path's real path, or null.
  async function linkedFrom(text: string, spelled: string, confirmed: string, path: string, over: () => boolean): Promise<string | null> {
    const followHome = await canonicalHome();
    if (over()) return null;
    for (const step of fileLinkSteps(text, spelled)) {
      if (step === PAUSE) {
        await nextTurn();
        if (over()) return null;
        continue;
      }
      // a `~/…` link is the file under this machine's home by its real path, as the window and the search expand it
      if (!linkNamesPath(step.path, path, followHome)) continue;
      const [mine, asked] = await Promise.all([realOrNull(clickTarget(step.written, confirmed, followHome)), realOrNull(path)]);
      if (over()) return null;
      if (mine !== null && mine === asked) return mine;
    }
    return null;
  }

  // Step 4 for a subagent's transcript: the search over that one file (M3's), whose counted form admits a save and whose
  // result form a read. The follow keeps its place until the search's call of the transcript locator has settled, also
  // after the search answered (decision 7): the place is given back by `located` alone, which the search calls exactly once
  // when its locator call has settled (answered, thrown, or never made), whether the search itself fulfils or rejects. A
  // search that fails, or throws as it is called, links nothing; once the follow has ended it waits for the search no longer
  // (the search is bounded in its own slot), and keeps only its locator's place, until `located`.
  // The branch panel: the follow names the conversation whose subagent drew the link; one that names none links nothing.
  async function provedByAgent(appSessionId: AppSessionId, from: { agent: string; engineSessionId?: string }, path: string, signal: AbortSignal | undefined, ending: Promise<void>, hold: () => () => void): Promise<{ real: null; why?: LinkWhy } | null> {
    if (agentNames === undefined || from.engineSessionId === undefined) return null;
    let naming: Naming;
    try {
      naming = await Promise.race([agentNames(appSessionId, { id: from.agent, engineSessionId: from.engineSessionId }, path, signal, hold()), ending.then((): Naming => false)]);
    } catch {
      return null;
    }
    if (naming === 'counted') return { real: null };
    return naming === 'result' ? { real: null, why: 'result' } : null;
  }

  // U6b-4c (R1): the daemon's line for each record written, which no failure of it changes
  function logLink(line: string): void {
    try {
      log?.(line);
    } catch {
      // the record stands; the log is the daemon's
    }
  }

  // UX wave U6b-4a (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4a-open-in.md, decision 1; Decision Log 7): "Open in"'s
  // admission of the path main hands another app, main's alone. Without a path, the session's working folder as U8c-2
  // admits it (UC-4): the real path the admission checked, never one of MAWS's own folders. With one, the outside save's
  // admission (an editor writes, so a file is handed to one exactly when MAWS would save it): under a root a regular file
  // or a directory; outside every root, where the evidence is of one file (precheck's mark), a regular file only; never
  // one of MAWS's own. Either way the answer is confirmed as files.read confirms a file: the real path opened with no link
  // on its way, and a fresh resolution of the path naming the opened object. A caller on another machine is refused.
  async function admit({ appSessionId, path }: FilesAdmitInput, remote = false, signal?: AbortSignal): Promise<FilesAdmitOutput> {
    if (remote) throw new Refusal();
    if (path === undefined) {
      const record = records(appSessionId);
      if (!record) throw new Error(`unknown app session: ${appSessionId}`);
      const fact = await admittedFolder(record, 'path');
      if (fact === null) throw new Refusal();
      const real = await fs.promises.realpath(fact.folder).catch(() => null);
      if (real === null || (fact.checked && real !== fact.folder) || isOwn(real)) throw new Refusal();
      await opened(fact.folder, real, [real], 'folder');
      return { path: real, kind: 'folder' };
    }
    const { roots, real0, mark } = await precheck(appSessionId, path, OUTSIDE_SAVE, THIS_MACHINE, { signal });
    if (isOwn(real0)) throw new Refusal();
    const kind = await opened(path, real0, roots, mark === null ? 'any' : 'file');
    return { path: real0, kind };
  }

  // `admit`'s confirmation: `real` opened with no link on its way, its type judged from the descriptor, and `path` resolved
  // again to `real`, under `roots`, naming the opened object (`confirm`); the descriptor is closed before the answer.
  async function opened(path: string, real: string, roots: readonly string[], want: 'file' | 'folder' | 'any'): Promise<'file' | 'folder'> {
    await at('before-open', path);
    let handle: FileHandle;
    try {
      handle = await openNoLink(real, want === 'folder' ? OPEN_FLAGS | O_DIRECTORY : OPEN_FLAGS, path);
    } catch {
      throw new Refusal();
    }
    try {
      const stat = await handle.stat({ bigint: true });
      await at('after-open', path);
      if ((await confirm(path, roots, stat)) !== real) throw new Refusal();
      if (stat.isFile() && want !== 'folder') return 'file';
      if (stat.isDirectory() && want !== 'file') return 'folder';
      throw new Refusal();
    } finally {
      await handle.close();
    }
  }

  // Runs `task` after every earlier task of the same key has settled, and before any later one starts.
  async function exclusive<T>(key: string, task: () => Promise<T>): Promise<T> {
    const before = writing.get(key) ?? Promise.resolve();
    let leave!: () => void;
    const done = new Promise<void>((resolve) => (leave = resolve));
    const tail = before.then(() => done);
    writing.set(key, tail);
    await before;
    try {
      return await task();
    } finally {
      leave();
      if (writing.get(key) === tail) writing.delete(key);
    }
  }

  async function watch(of: FilesOf, path: string, owner: string, remote = false): Promise<void> {
    const { handle, stat, real, roots } = await openConfirmed(of, path, 'dir', ROOTS_ONLY, callerOf(remote));
    const holder: Holder = { owner, of: holdOf(of), path, ...(isFolder(of) && { stands: () => (of.stands ? of.stands() : of.still()) }) };
    try {
      const identity: Identity = { dev: stat.dev, ino: stat.ino };
      const existing = watches.identityOf(real);
      if (existing && sameIdentity(existing, identity)) {
        if (!(await watches.join(real, holder))) throw new Refusal();
        return;
      }
      if (existing) watches.invalidateReal(real); // the directory at this realpath is not the one being watched
      let installation: Installation;
      try {
        installation = watches.install(real, identity);
      } catch {
        throw await afterConfirmed(path, roots);
      }
      try {
        await at('after-watch-install', path);
        await confirmIn(of, path, roots, stat);
      } catch (error) {
        installation.close();
        throw error;
      }
      // Another holder may have installed while this one awaited: join it when it watches the same directory.
      const raced = watches.identityOf(real);
      if (raced && sameIdentity(raced, identity)) {
        installation.close();
        if (!(await watches.join(real, holder))) throw new Refusal();
        return;
      }
      if (raced) watches.invalidateReal(real);
      // #891: what the caller reads next is after the listing's baseline, and a watch that baseline invalidated is none
      if (!installation.adopt(holder) || !(await installation.listed())) throw new Refusal();
    } finally {
      await handle.close();
    }
  }

  async function openExternal(appSessionId: AppSessionId, path: string, client: ClientRef | null, asked: { named?: boolean; agent?: boolean; remote?: boolean; signal?: AbortSignal } = {}): Promise<FilesOpenExternalOutput> {
    // E2: a delivered file opens outside wherever it lives; U6c: a named one too, for a caller on this machine; U6e: every
    // file the outside rule admits for a read
    const { real0 } = await precheck(appSessionId, path, DELIVERED_OR_OUTSIDE, callerOf(asked.remote === true), { named: asked.named, agent: asked.agent, signal: asked.signal });
    // "Open externally" shows a document in its viewer; it never runs a program an agent wrote into the tree. The
    // object is admitted (step 1), so naming it in the message leaks nothing.
    const target = await fs.promises.lstat(real0).catch(() => null);
    if (!target || !target.isFile() || (target.mode & 0o111) !== 0 || !opensExternally(basename(real0))) {
      throw new Error(`not opened outside MAWS: ${path}`);
    }
    if (env.MAWS_E2E === '1' && env.MAWS_E2E_OPEN_LOG) {
      await fs.promises.appendFile(env.MAWS_E2E_OPEN_LOG, `${real0}\n`);
      return { opened: true, message: null };
    }
    if (!port) throw new Error('files.openExternal has no opener');
    const answer = await port.openExternal(client, { path: real0 });
    if (isNoClient(answer)) return { opened: false, message: NO_CLIENT_REASON };
    return answer.opened ? { opened: true, message: null } : { opened: false, message: answer.reason };
  }

  // E1 start: Reveal in Finder for a delivered file. A refusal is an answer (`revealed: false` and why), not a thrown error.
  async function reveal(appSessionId: AppSessionId, path: string, client: ClientRef | null): Promise<FilesRevealOutput> {
    let real0: string;
    try {
      ({ real0 } = await precheck(appSessionId, path, DELIVERED_TOO)); // E2
      const target = await fs.promises.lstat(real0).catch(() => null);
      if (!target?.isFile()) throw new Error(`not a file: ${path}`);
    } catch (error) {
      return { revealed: false, message: error instanceof Error ? error.message : String(error) };
    }
    if (env.MAWS_E2E === '1' && env.MAWS_E2E_OPEN_LOG) {
      await fs.promises.appendFile(env.MAWS_E2E_OPEN_LOG, `reveal ${real0}\n`);
      return { revealed: true, message: null };
    }
    if (!port) throw new Error('files.reveal has no Finder');
    return isNoClient(await port.reveal(client, real0)) ? { revealed: false, message: NO_CLIENT_REASON } : { revealed: true, message: null };
  }
  // E1 end

  function unwatch(of: Holder['of'], path: string, owner: string): Promise<void> {
    return releases.hold(owner, async (released) => {
      const real = isAbsolute(path) ? await fs.promises.realpath(path).catch(() => null) : null;
      if (released()) return;
      watches.unwatch({ owner, of, path }, real);
    });
  }

  // RW9 F1: `version` is the descriptor's before the bytes and must be after them too, so each page says which version of
  // the file it is of, and one page never holds two
  async function readIn(folder: RootFolder, { path, offset = 0, length = FILES_READ_DEFAULT_LENGTH, hash = false }: { path: string; offset?: number; length?: number; hash?: boolean }): Promise<FilesReadOutput & { version: string }> {
    const { handle, stat, real, checkout } = await openInCheckout(() => openConfirmed(folder, path, 'file', ROOTS_ONLY, UNCLAIMED), path);
    let version = '';
    const answer = await readOpened(handle, stat, real, offset, length, hash, null, async () => void (version = await sameVersion(handle, stat, path)));
    return { ...answer, ...(isOwn(real) ? { own: true as const } : {}), ...(checkout === null ? {} : { checkout }), version };
  }

  return {
    list,
    read,
    readResolved, // P3-L (M6b fix wave 2)
    saves,
    write,
    writeOutside, // U6e
    grant, // U6e
    listOutside, // U6f
    chooseOutside, // U6f
    follow, // U6b-4c
    admit, // U6b-4a
    watch,
    // the hold on the directory the path names now (the realpath a watch of it would be keyed by), else the first found;
    // a release of the window meanwhile (a navigation) took the page's holds, and a hold under the same key is the new
    // page's, so an unwatch that straddled it drops nothing
    unwatch: (appSessionId, path, owner) => unwatch({ session: appSessionId }, path, owner),
    listIn: (folder, path = folder.path) => listOf(folder, path, UNCLAIMED),
    readIn,
    writeIn: (folder, input, op) => writeOf(folder, input, UNCLAIMED, op), // RW9 F3
    watchIn: (folder, path, owner) => watch(folder, path, owner, true),
    unwatchIn: ({ id }, path, owner) => unwatch({ folder: id }, path, owner),
    openExternal,
    reveal, // E1
    release: (owner) => {
      releases.release(owner);
      watches.release(owner);
    },
    watching: () => watches.watching(),
    dispose: () => {
      saves.dispose();
      place.dispose();
      watches.dispose();
    },
  };
}

// UX wave U6b-2 (Interfaces §B): the version of a file as an opened descriptor knows it. The change time joins the four
// other values because a writer can set a modification time back and cannot set a change time.
export const identityOf = (stat: BigIntStats): string => `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;

// UX wave U6f (decision 10): a line of the log as one line. A POSIX name may hold any character but `/` and NUL, a line
// ending included, so each control character is escaped (`\n`, `\r`, any other `\xNN`) and a path cannot end its line
// and write one of its own; a line with none reads as written
const oneLine = (line: string): string => line.replace(/\p{Cc}/gu, (char) => (char === '\n' ? '\\n' : char === '\r' ? '\\r' : `\\x${char.charCodeAt(0).toString(16).padStart(2, '0')}`));

// UX wave U6f (decision 10): who a line of the log is for, the claim's own (the member and device the endpoint proved)
const askedBy = (claim: FilesClaim, appSessionId: AppSessionId): string => `member ${claim.member} device ${claim.device} session ${appSessionId} op ${claim.opId}`;

// UX wave U6f (decision 10): the word a refused save's line gives for why: outside the rule, MAWS's own, moved since it
// was shown, gone, not the daemon user's to write, in a protected folder not opened, or anything else
function writeRefusalWord(error: unknown): string {
  if (error instanceof Refusal) return 'outside';
  if (error instanceof OwnFolder) return 'own';
  if (error instanceof HostCommandError) return (error.ipcError.issues as { refusal?: unknown } | undefined)?.refusal === 'protected' ? 'protected' : 'other';
  const message = error instanceof Error ? error.message : '';
  if (message === FILES_MOVED) return 'moved';
  if (message.startsWith('not found: ')) return 'missing';
  if (message.startsWith('not writable: ')) return 'not-writable';
  return 'other';
}

// UX wave U6b-4c (decision 7 (iv)): settles once the deadline has passed or the client has ended, whichever comes first,
// having called `end` (the follow's latch) before it does; its timer and its listener go when `work` settles, and it never
// settles once `work` has
function patience(deadline: number, signal: AbortSignal | undefined, work: Promise<unknown>, end: () => void): Promise<void> {
  return new Promise((resolve) => {
    const expire = () => {
      end();
      resolve();
    };
    if (signal?.aborted === true) return expire();
    const timer = setTimeout(expire, Math.max(0, deadline - Date.now()));
    signal?.addEventListener('abort', expire, { once: true });
    const done = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', expire);
    };
    void work.then(done, done);
  });
}

// UX wave U6b-4c (decision 7 (ii)): one holder at a time, in the order they asked. A waiter whose patience ends (its
// deadline, its client's end) leaves the line holding nothing; the holder passes its turn on when it leaves.
function oneAtATime(): { enter(deadline: number, signal?: AbortSignal): Promise<boolean>; leave(): void } {
  let busy = false;
  const line: (() => void)[] = [];
  return {
    enter(deadline, signal) {
      if (signal?.aborted === true) return Promise.resolve(false);
      if (!busy) {
        busy = true;
        return Promise.resolve(true);
      }
      return new Promise<boolean>((resolve) => {
        const done = (entered: boolean) => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', give);
          resolve(entered);
        };
        const turn = () => done(true);
        const give = () => {
          const place = line.indexOf(turn);
          if (place >= 0) line.splice(place, 1);
          done(false);
        };
        const timer = setTimeout(give, Math.max(0, deadline - Date.now()));
        signal?.addEventListener('abort', give, { once: true });
        line.push(turn);
      });
    },
    leave() {
      const next = line.shift();
      if (next) next();
      else busy = false;
    },
  };
}

const realOrNull = (path: string): Promise<string | null> => fs.promises.realpath(path).catch(() => null);

// Step 5 (and the late confirmations): a fresh realpath of the path as given, under a root, whose `stat` names the
// descriptor's object. Answers the confirmed realpath. UX wave U6b-4c: `halt`, called between its two calls, may end it
// by throwing (an ended follow's confirmation starts no stat).
async function confirm(path: string, roots: readonly string[], opened: Identity, halt: () => void = () => {}): Promise<string> {
  const real = await fs.promises.realpath(path).catch(() => null);
  halt();
  if (real === null || !roots.some((root) => under(root, real))) throw new Refusal();
  const now = await fs.promises.stat(real, { bigint: true }).catch(() => null);
  if (!now || !sameIdentity(now, opened)) throw new Refusal();
  return real;
}

// The last confirmation of a listing, for the spelling its reads were made by: still its own realpath, so no link has
// come onto its way, and still the opened object (UX wave U6b-3a's branch panel, its security findings)
async function confirmSpelling(real: string, opened: Identity): Promise<void> {
  if ((await fs.promises.realpath(real).catch(() => null)) !== real) throw new Refusal();
  const now = await fs.promises.stat(real, { bigint: true }).catch(() => null);
  if (!now || !sameIdentity(now, opened)) throw new Refusal();
}

async function entryAt(real: string, name: string): Promise<FilesEntry | null> {
  const path = join(real, name);
  try {
    const stat = await fs.promises.lstat(path);
    const kind = kindOf(stat);
    const target = kind === 'symlink' ? await fs.promises.readlink(path) : null;
    return { name, path, kind, size: stat.size, mtimeMs: stat.mtimeMs, target };
  } catch {
    return null; // deleted since readdir, or unreadable: dropped, and Node's message (which names it) discarded
  }
}

// `items.map(fn)` with at most `limit` calls of `fn` pending at once, the answers in the items' order.
async function mapBounded<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const answers = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      answers[index] = await fn(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return answers;
}

function kindOf(stat: fs.Stats): FilesEntry['kind'] {
  if (stat.isSymbolicLink()) return 'symlink';
  if (stat.isDirectory()) return 'dir';
  if (stat.isFile()) return 'file';
  return 'other';
}

// The leak rule for a path that does not resolve: `not found` only when the realpath of its deepest existing ancestor
// lies under a root and no component exists without resolving (a dangling symlink could point anywhere); otherwise
// the refusal, so the command says nothing about what exists elsewhere. C4's rule in `readSpill`
// (src/engine-host/fs/artifacts.ts), walked on the path as given so the kernel resolves every link.
// A path-based step after step 5 (`readdir`, `fs.watch`) failed: Node's message names the path and says whether
// something exists there, so it is never surfaced. The path is resolved again: gone, it answers the leak rule (`not
// found` only inside); still resolving, the refusal, whatever it now names.
async function afterConfirmed(path: string, roots: readonly string[]): Promise<Error> {
  try {
    await fs.promises.realpath(path);
  } catch (error) {
    return missing(path, roots, error);
  }
  return new Refusal();
}

async function missing(path: string, roots: readonly string[], error: unknown, halt: () => void = () => {}): Promise<Error> {
  if (absent(error) && (await missingWithin(path, roots, halt))) return new Error(`not found: ${path}`);
  return new Refusal();
}
// A failure that says nothing is there: no such name, or a component of the path that is not a directory
const absent = (error: unknown) => errno(error) === 'ENOENT' || errno(error) === 'ENOTDIR';

// UX wave U6b-4c: `halt`, called before each of its calls, may end it by throwing (an ended follow starts no further one).
async function missingWithin(path: string, roots: readonly string[], halt: () => void): Promise<boolean> {
  let ancestor = path;
  const tail: string[] = [];
  for (;;) {
    const parent = dirname(ancestor);
    if (parent === ancestor) return false;
    tail.unshift(basename(ancestor));
    ancestor = parent;
    halt();
    const real = await fs.promises.realpath(ancestor).then(
      (resolved) => resolved,
      (failure: unknown) => (errno(failure) === 'ENOENT' || errno(failure) === 'ENOTDIR' ? null : false),
    );
    if (real === false) return false;
    if (real === null) continue;
    halt();
    const dangling = await fs.promises.lstat(join(ancestor, tail[0])).then(
      () => true,
      () => false,
    );
    return !dangling && roots.some((root) => under(root, join(real, ...tail)));
  }
}

// Bytes of one file at a position: from the descriptor (`readFully`), or from a buffer a hashed read already holds.
type ByteSource = (length: number, position: number) => Promise<Buffer>;

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

// The whole file from the descriptor's start to its end, `expected` (its fstat size) a hint: a file grown since is read
// to its new end, and one that holds more than `cap` bytes answers null. UX wave U6b-4c (the branch panel): `stopped`,
// read before each read of the descriptor, ends it with the refusal (a follow that has ended starts no further read).
async function readWhole(handle: FileHandle, expected: number, cap: number, stopped?: () => boolean): Promise<Buffer | null> {
  const first = await readFully(handle, expected + 1, 0, stopped);
  if (first.length <= expected) return first;
  const rest = await readFully(handle, cap + 1 - first.length, first.length, stopped);
  const whole = Buffer.concat([first, rest]);
  return whole.length > cap ? null : whole;
}

async function readFully(handle: FileHandle, length: number, position: number, stopped?: () => boolean): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    if (stopped?.() === true) throw new Refusal();
    const { bytesRead } = await handle.read(buffer, filled, length - filled, position + filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return buffer.subarray(0, filled);
}

// A utf8 chunk that does not end the file ends on a character boundary and never between a CRLF's `\r` and `\n`, so
// continuation reads concatenate exactly. Up to three trailing bytes of an incomplete sequence are withheld, then a
// trailing `\r`; a chunk that withholding would leave empty reads forward instead (at most three bytes to finish the
// character, one for the `\n`), so a pager always advances (C4's `readSpill` rule).
async function settleText(bytesAt: ByteSource, chunk: Buffer, offset: number, size: number): Promise<Buffer> {
  const more = (page: Buffer) => offset + page.length < size;
  if (!more(chunk)) return chunk;
  const cut = utf8Cut(chunk);
  if (cut.missing > 0) {
    chunk = cut.end > 0 ? chunk.subarray(0, cut.end) : Buffer.concat([chunk, await bytesAt(Math.min(cut.missing, size - offset - chunk.length), offset + chunk.length)]);
  }
  if (more(chunk) && chunk.at(-1) === 0x0d) {
    if (chunk.length > 1) return chunk.subarray(0, -1);
    const next = await bytesAt(1, offset + 1);
    if (next[0] === 0x0a) return Buffer.concat([chunk, next]); // a lone `\r` not followed by `\n` splits no CRLF
  }
  return chunk;
}

// Where `page` must end so it does not end inside a UTF-8 sequence, and how many bytes that last sequence lacks (0 when
// the page ends on a boundary). Bytes that are not valid UTF-8 are left as they are. C4's `utf8Cut` (artifacts.ts).
function utf8Cut(page: Buffer): { end: number; missing: number } {
  const whole = { end: page.length, missing: 0 };
  let start = page.length - 1;
  while (start >= 0 && page.length - start <= 4 && (page[start] & 0xc0) === 0x80) start--;
  if (start < 0 || page.length - start > 4) return whole;
  const lead = page[start];
  const width = lead < 0x80 ? 1 : (lead & 0xe0) === 0xc0 ? 2 : (lead & 0xf0) === 0xe0 ? 3 : (lead & 0xf8) === 0xf0 ? 4 : 0;
  if (width === 0 || start + width <= page.length) return whole;
  return { end: start, missing: start + width - page.length };
}
