// The stored index's store (docs/doperpowers/specs/2026-12-19-stored-index-design.md, M2): checkpoints on disk under
// `<userData>/engine-host/index/` (SB-11), in one directory per build (SB-11a), `index/<build>/<keyhash>.idx`, named by
// a digest of the key so no path or id is in a name (SB-5). The sections are opaque here: M1 encodes them, this store
// keeps them byte for byte. A host writes and loads only in its own build's directory; purges reach every build's.
//
// The file (SB-12): MAGIC, the format version (u32 LE), the header's length (u32 LE), the header as UTF-8 JSON, the
// sections back to back in the header's order, and a trailing SHA-256 over everything before it. SHA-256 because Node's
// OpenSSL runs it on the CPU's SHA instructions where there are any (ARMv8 and recent x86), so a ~30 MiB checkpoint
// costs a small part of the read that loads it, and it is far past what a torn write or a bad sector needs.
//
// One serial queue is the only place the catalog and the queued writes change (SB-17). A rename checks the
// service's live ownership synchronously; each bind queues a catalog cleanup behind any rename past that check.
// A purge or remove moves the generations it covers (and for a remove, the key's name), which hides
// what it covers from `lookup` and `read` at once and fences every write produced before it; its deletions then run on
// the queue after every task queued before it, so a write that passed its check renames before a purge removes it, and
// none of them runs while a write of this store has a temp file in the directory. Reads run off the queue: each answers
// from one open handle, so a rename during it cannot mix two files (SB-19).
//
// Cross-build purges and sweeps rely on one writing host: the handover freeze stops writes before detach (SB-17).
// A draining host may still load. Failed erases leave digest-only tombstones in the root for the next open or sweep.
//
// Nothing here logs: every outcome M3 counts goes to `report` (§8), and no report or error names a path or an id (B-17).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants, lstatSync, type Stats } from 'node:fs';
import { chmod, lstat, mkdir, open, readdir, rmdir, statfs, stat, unlink, utimes, type FileHandle } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { atomicWriteChunks } from '@shared/fs/atomic-write';
import { excludeFromBackup } from '@shared/fs/backup-exclusion';

export const STORE_FORMAT_VERSION = 1;
export const STORE_CAP_BYTES = 2 * 2 ** 30; // SI-3: every build's directory together, least recently used out first
export const STORE_FREE_FLOOR_BYTES = 5 * 2 ** 30; // SI-3: no write while the volume has less free
export const STORE_STOP_BOUND_MS = 500; // SI-3: what stop gives a write under way to finish its rename
export const STORE_HANDOVER_WINDOW_MS = 10 * 60_000; // SB-11a: another build's directory is the sweep's once its newest file is this old
export const STORE_EXCLUSION_BOUND_MS = 10_000; // SB-20: osascript's own 5 s timeout twice over, for a hang it does not catch

const MAGIC = Buffer.from('MAWS-IDX', 'latin1');
const PREFIX_BYTES = MAGIC.length + 8;
const CHECKSUM_BYTES = 32;
const MAX_HEADER_BYTES = 16 * 2 ** 20;
const SUFFIX = '.idx';
const STICKY_EXCLUSION = 'com.apple.metadata:com_apple_backup_excludeItem';

export type StoreRole = 'history' | 'events';
/** SB-5's key: the transcript's real path, the session id, the agent and parent tool-use ids (null in stage 1), the role. */
export interface StoreKey {
  path: string;
  sessionId: string;
  agentId: string | null;
  parentToolUseId: string | null;
  role: StoreRole;
}
/** SB-8's stat, from one fstat; the time stamps are bigint nanoseconds as decimal strings, kept verbatim. */
export interface StoreStat {
  dev: number;
  ino: number;
  size: number;
  birthtimeNs: string;
  mtimeNs: string;
  ctimeNs: string;
}
/** SB-7's digest, plain data kept verbatim. */
export interface StoreDigest {
  fn: string;
  segments: { start: number; end: number; hash: string }[];
}
export interface StoreSection {
  name: string;
  bytes: Buffer;
}
/** SB-12's header. */
export interface StoreHeader {
  format: number;
  buildId: string;
  key: StoreKey;
  appSessionId: string;
  stat: StoreStat;
  end: number;
  digest: StoreDigest;
  counts: Record<string, number>;
  sections: { name: string; length: number }[];
}
/** What a put supplies; the store adds the format, the build identity, the key and the section table. */
export type StoreHeaderInput = Pick<StoreHeader, 'appSessionId' | 'stat' | 'end' | 'digest' | 'counts'>;
export interface StoreSnapshot {
  header: StoreHeader;
  /** In the header's order; views into the one buffer the file was read into. */
  sections: StoreSection[];
}
/** The transcript identity the sweep compares with a header's stat (SB-14). */
export interface TranscriptIdentity {
  dev: number;
  ino: number;
  birthtimeNs: string;
}

/** SB-14's causes, plus SB-2 and SB-10's own asks (`refusal`). */
export type StoreDeleteCause = 'gone' | 'replaced' | 'check' | 'owner' | 'rebound' | 'left-listing' | 'stale' | 'unreadable' | 'forgotten' | 'cap' | 'refusal';
export type PutRefusal =
  | 'fence' // SB-17: the generation moved (a forget, a rebind or a stop) before the rename
  | 'stopped'
  | 'disabled' // SB-6: no build identity
  | 'unconfirmed' // SB-20: the exclusion is not confirmed (failed, timed out, or open not yet run)
  | 'floor' // SI-3: under the free-space floor
  | 'unchanged' // SB-13: the stored checkpoint has this E already
  | 'superseded' // SB-13: a newer checkpoint for the key replaced this pending one
  | 'failed'; // the write threw
export type PutOutcome = { kind: 'written'; bytes: number; writeMs: number } | { kind: 'refused'; reason: PutRefusal };
export type StoreReport =
  | { kind: 'written'; bytes: number; writeMs: number } // writeMs: the write off the follower's queue, temp to rename
  | { kind: 'refused'; reason: PutRefusal }
  | { kind: 'deleted'; cause: StoreDeleteCause; bytes: number }
  | { kind: 'temp-removed' }
  | { kind: 'exclusion-failed' | 'tombstone-failed' | 'retry-failed' }
  | { kind: 'miss'; reason: 'replaced' | 'vanished' | 'owner' | 'bad' }; // SB-19: the file changed or went after the catalog saw it

export interface BackupExclusion {
  /** Whether the mark is on `dir`. */
  isExcluded(dir: string): Promise<boolean>;
  /** Sets it; rejects when it could not. */
  exclude(dir: string): Promise<unknown>;
}
export interface IndexStoreOptions {
  /** The store's root, `indexStoreDir(userData)`; this build's files are in `buildDirName(buildId)` under it. */
  dir: string;
  /** The running engine host's build identity (SB-6, SB-6a); null reads and writes nothing. */
  buildId: string | null;
  platform?: NodeJS.Platform;
  exclusion?: BackupExclusion;
  exclusionBoundMs?: number;
  /** The volume's free bytes (statfs). */
  freeBytes?: (dir: string) => Promise<number>;
  report?: (report: StoreReport) => void;
  /** Wall-clock ms, for recency (persisted as each file's modification time) and the handover window. */
  now?: () => number;
  capBytes?: number;
  floorBytes?: number;
  stopBoundMs?: number;
  handoverWindowMs?: number;
  /** The binary atomic write; a test seam. */
  write?: typeof atomicWriteChunks;
}


export const indexStoreDir = (userData: string): string => join(userData, 'engine-host', 'index');
const digestOf = (value: string) => createHash('sha256').update(value).digest('hex');
const marker = (kind: 'owner' | 'path' | 'binding' | 'session' | 'file', value: string) => `.forget-${kind}-${digestOf(value)}`;
const bindingMarker = (header: StoreHeader) => marker('binding', JSON.stringify([header.key.path, header.appSessionId]));
const keyDigest = (key: StoreKey) => createHash('sha256').update(JSON.stringify([key.path, key.sessionId, key.agentId, key.parentToolUseId, key.role])).digest('hex').slice(0, 32);
/** The file name of a key's checkpoint: a digest, never a path or id (SB-5, SB-11). */
export const storeFileName = (key: StoreKey): string => `${keyDigest(key)}${SUFFIX}`;
const SAFE_BUILD = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A build's directory name (SB-11a): the identity itself when it is a safe name, else `~` and a digest of it (no safe name starts with `~`). */
export const buildDirName = (buildId: string): string => (SAFE_BUILD.test(buildId) ? buildId : `~${createHash('sha256').update(buildId).digest('hex').slice(0, 32)}`);

/** An erase that could not finish: how many files or directories it could not remove or read, and their error codes. */
export class IndexStoreEraseError extends Error {
  constructor(readonly failures: number, readonly codes: readonly string[]) {
    super(`index store: ${failures} item(s) could not be erased (${[...new Set(codes)].join(', ')})`);
    this.name = 'IndexStoreEraseError';
  }
}

// `gen`: the generation its content was produced under (a write's own, a scan's tick at its start), so a later forget or
// rebind hides it at once; `stamp`: the tick when it was cataloged, so a later remove hides it at once
type Entry = { header: StoreHeader; bytes: number; ino: number; usedMs: number; gen: number; stamp: number };
type Job = { key: StoreKey; input: StoreHeaderInput; sections: readonly StoreSection[]; generation: number; resolve: (outcome: PutOutcome) => void };
// One queued write task: a newer put for its key replaces its job while it has not started and no barrier (a purge, a
// remove or a stop) was queued after it
type Slot = { job: Job; barrier: number; done: boolean };
type Prefix = { header: StoreHeader; bytes: number; ino: number; mtimeMs: number } | 'unreadable';
type Failures = { count: number; codes: string[] };
type CheckedFile = { file: string; name: string; info: Stats };
const fileMarker = ({ file, info }: CheckedFile) => marker('file', JSON.stringify([file, info.dev, info.ino]));
const failuresOf = (): Failures => ({ count: 0, codes: [] });
const readFlags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code ?? 'EUNKNOWN';
const isGone = (error: unknown) => codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR';

// Only absence means an item is gone. A refusal or transient failure never proves an erase, an empty
// directory or an expired handover window. The queue reports incomplete purges and retries failed sweeps.
function failed(failures: Failures, code: string): undefined {
  failures.count += 1;
  failures.codes.push(code);
  return undefined;
}

async function checked<T>(failures: Failures, operation: () => Promise<T>): Promise<T | null | undefined> {
  try {
    return await operation();
  } catch (error) {
    return isGone(error) ? null : failed(failures, codeOf(error));
  }
}

const mine = (info: Stats) => process.getuid === undefined || info.uid === process.getuid();

export class IndexStore {
  private readonly root: string;
  private readonly own: string | null;
  private readonly buildId: string | null;
  private readonly report: (report: StoreReport) => void;
  private readonly now: () => number;
  private readonly capBytes: number;
  private readonly floorBytes: number;
  private readonly stopBoundMs: number;
  private readonly handoverWindowMs: number;
  private readonly write: typeof atomicWriteChunks;
  private readonly catalog = new Map<string, Entry>(); // this build's files; changed only on the queue
  private readonly slots = new Map<string, Slot>(); // the write task each key may still coalesce into
  // Physical occupancy survives loss of load eligibility. Only a successful deletion, a replacement or
  // confirmed absence lowers it; an error listing a directory leaves its previous charges intact.
  private readonly disk = new Map<string, number>();
  // SB-17's generations: every move takes the next tick; a generation is the last move of its transcript or its app
  // session when its read began, and is stale once either moves again. A stop fences all of them.
  private tick = 0;
  private barrier = 0;
  private readonly sessionMoves = new Map<string, number>();
  private readonly pathMoves = new Map<string, number>();
  private readonly appMoves = new Map<string, number>();
  private readonly removals = new Map<string, number>(); // a key's file name → the tick of its last remove
  private readonly tombstones = new Set<string>();
  private ownership: (key: StoreKey, owner: string) => boolean | null = () => true;
  private stopped = false;
  private opening: Promise<void> | null = null;
  private opened = false;
  private confirmedRoot?: Pick<Stats, 'dev' | 'ino'>;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: IndexStoreOptions) {
    this.root = options.dir;
    this.buildId = options.buildId;
    this.own = options.buildId === null ? null : join(options.dir, buildDirName(options.buildId));
    this.report = options.report ?? (() => {});
    this.now = options.now ?? Date.now;
    this.capBytes = options.capBytes ?? STORE_CAP_BYTES;
    this.floorBytes = options.floorBytes ?? STORE_FREE_FLOOR_BYTES;
    this.stopBoundMs = options.stopBoundMs ?? STORE_STOP_BOUND_MS;
    this.handoverWindowMs = options.handoverWindowMs ?? STORE_HANDOVER_WINDOW_MS;
    this.write = options.write ?? atomicWriteChunks;
  }

  // SB-17: false means a known mismatch or retirement; null means no binding yet. An unknown
  // binding preserves the file across startup, but only a positive answer allows a read or rename.
  checkOwnerWith(check: (key: StoreKey, owner: string) => boolean | null): void {
    this.ownership = check;
  }

  private owns(key: StoreKey, owner: string): boolean {
    return this.ownership(key, owner) === true;
  }

  /** SB-6: without a build identity, there is no reason to resolve a read or write key. */
  get eraseOnly(): boolean {
    return this.own === null;
  }

  /** Every build's files, as the queue last saw them (SI-3's cap counts them all). */
  get totalBytes(): number {
    let total = 0;
    for (const bytes of this.disk.values()) total += bytes;
    return total;
  }

  /**
   * Makes the root and this build's directory (0700), confirms the root's Time Machine exclusion before anything is
   * written (SB-20), retries incomplete purges across builds and catalogs this build's files from their headers
   * alone. With no build identity it reads and makes nothing (SB-6).
   */
  open(): Promise<void> {
    this.opening ??= this.enqueue(async () => {
      if (this.own !== null) {
        for (const dir of [this.root, this.own]) {
          await mkdir(dir, { recursive: true, mode: 0o700 });
          const info = await lstat(dir);
          if (!info.isDirectory() || !mine(info)) return; // never follow a link or write into a file; the store stays closed
          if ((info.mode & 0o777) !== 0o700) await chmod(dir, 0o700);
        }
        // SB-20 gates writes, not the catalog or a read. Writes are queued behind both.
        const root = await this.directory(this.root, failuresOf());
        if (!root) return;
        const confirming = this.confirmExclusion().then((confirmed) => {
          if (confirmed) this.confirmedRoot = { dev: root.dev, ino: root.ino };
          if (!confirmed || !this.writableRoot()) {
            this.confirmedRoot = undefined;
            this.report({ kind: 'exclusion-failed' });
          }
        });
        await this.retryErases();
        await this.scan(null);
        await confirming;
      }
      this.opened = true;
    }).catch(() => {});
    return this.opening;
  }

  /** The catalog's header for `key`, as SI-2's hint only; a load uses `read`'s snapshot (SB-19). */
  lookup(key: StoreKey): StoreHeader | null {
    const entry = this.visible(storeFileName(key));
    return entry?.header ?? null;
  }

  // SI-2 needs only this file's header. Neither it nor the load waits for a catalog walk or the backup
  // exclusion probe. The inode in the hint binds the later snapshot to the same file (SB-19).
  async hint(key: StoreKey, owner: string): Promise<{ stat: StoreStat; ino: number } | null> {
    if (!this.own || !this.owns(key, owner)) return null;
    const item = await this.find(this.own, storeFileName(key), failuresOf(), false);
    if (!item) return null;
    const prefix = await readPrefix(item);
    if (!prefix || prefix === 'unreadable' || prefix.header.appSessionId !== owner || prefix.header.buildId !== this.buildId) return null;
    return { stat: prefix.header.stat, ino: prefix.ino };
  }

  /** SB-19: one verified file, read through one handle. A miss on replacement, never mixed with a hint. */
  async read(key: StoreKey, options: { owner?: string; ino?: number } = {}): Promise<StoreSnapshot | null> {
    if (this.own === null || this.opening === null) return null;
    // A superseded start must not delete the new owner's valid checkpoint.
    if (options.owner !== undefined && !this.owns(key, options.owner)) return null;
    const name = storeFileName(key);
    const entry = this.visible(name);
    if (!entry && (this.catalog.has(name) || this.removals.has(name))) return null;
    const began = this.tick;
    const forget = (reason: 'replaced' | 'vanished') => {
      if (entry || options.ino !== undefined) this.report({ kind: 'miss', reason });
      void this.enqueue(async () => {
        if (entry && this.catalog.get(name) === entry) {
          this.catalog.delete(name);
          if (reason === 'vanished') this.disk.delete(join(this.own!, name));
        }
      });
      return null;
    };
    const failures = failuresOf();
    const item = await this.find(this.own, name, failures, false);
    if (failures.count) {
      this.report({ kind: 'miss', reason: 'bad' });
      return null;
    }
    if (!item) return forget('vanished');
    if (entry && item.info.ino !== entry.ino) return forget('replaced');
    if (options.ino !== undefined && item.info.ino !== options.ino) {
      // Only the SI-2 hint is stale. A newer catalog entry still names the file we found (SB-19).
      this.report({ kind: 'miss', reason: 'replaced' });
      return null;
    }
    const fail = (cause: StoreDeleteCause) => {
      this.report({ kind: 'miss', reason: cause === 'owner' ? 'owner' : 'bad' });
      void this.enqueue(() => this.dropFailed(item, cause));
      return null;
    };
    let raw: Buffer;
    let handle: FileHandle | undefined;
    try {
      handle = await open(item.file, readFlags);
      if ((await handle.stat()).ino !== item.info.ino) return forget('replaced');
      raw = await handle.readFile();
    } catch (error) {
      return isGone(error) ? forget('vanished') : fail('unreadable');
    } finally {
      await handle?.close().catch(() => {});
    }
    if (options.owner !== undefined && !this.owns(key, options.owner)) return null;
    const parsed = verify(raw, name);
    if (parsed === null) return fail('unreadable');
    if (parsed.header.buildId !== this.buildId) return fail('stale');
    if (options.owner !== undefined && parsed.header.appSessionId !== options.owner) return fail('owner');
    if (this.marked(parsed.header) || this.fenced(key, parsed.header.appSessionId, began) || (this.removals.get(name) ?? 0) > began) return null;
    this.touch(item);
    return parsed;
  }

  /** Resolves once everything queued so far has run (a read's deletion and recency touch are queued, not awaited). */
  settled(): Promise<void> {
    return this.tail.then(() => {});
  }

  // A cold open may still be resolving the real path (SB-5). Capture the clock before that first await;
  // only a later move of this owner or its resolved path can fence the producer (SB-17).
  beginRead(): number {
    return this.tick;
  }

  /** The generation of `key` for `appSessionId`, read when the read that will produce a checkpoint begins (SB-17). */
  generation(key: StoreKey, appSessionId: string): number {
    // the latest move of either; any later move takes a larger tick, so it fences this generation
    return Math.max(this.pathMoves.get(key.path) ?? 0, this.appMoves.get(appSessionId) ?? 0, this.sessionMoves.get(key.sessionId) ?? 0);
  }

  /**
   * Queues a checkpoint's write: a temp file in this build's directory, fsynced, the generation checked, then the rename
   * (SB-13, SB-17). A newer put for the key replaces one still waiting; an equal E is not written again.
   */
  put(key: StoreKey, input: StoreHeaderInput, sections: readonly StoreSection[], generation: number): Promise<PutOutcome> {
    const early = this.own === null ? 'disabled' : this.stopped ? 'stopped' : this.opening === null ? 'unconfirmed' : this.fenced(key, input.appSessionId, generation) ? 'fence' : null;
    if (early !== null) return Promise.resolve(this.refused(early));
    const name = storeFileName(key);
    return new Promise<PutOutcome>((resolve) => {
      const job: Job = { key, input, sections, generation, resolve };
      const slot = this.slots.get(name);
      if (slot !== undefined && !slot.done && slot.barrier === this.barrier) {
        const replaced = slot.job;
        slot.job = job;
        replaced.resolve(this.refused('superseded'));
        return;
      }
      const fresh: Slot = { job, barrier: this.barrier, done: false };
      this.slots.set(name, fresh);
      void this.enqueue(() => this.runSlot(name, fresh));
    });
  }

  /** Deletes `key`'s checkpoint (SB-2, SB-10, SB-14: a load's failed check, drift or owner mismatch, a refusal). Rejects with an IndexStoreEraseError when the file could not be removed. */
  remove(key: StoreKey, cause: StoreDeleteCause): Promise<void> {
    const name = storeFileName(key);
    this.removals.set(name, ++this.tick);
    this.barrier += 1;
    return this.enqueue(async () => {
      if (this.own === null) return;
      const failures: Failures = { count: 0, codes: [] };
      this.catalog.delete(name);
      const item = await this.find(this.own, name, failures);
      if (item) await this.erase(item, cause, failures);
      throwIfFailed(failures);
    });
  }

  /** The transcript left the listing (`FsService.forget`): its generations move, then every checkpoint of it goes, under every build. */
  purgeTranscript(path: string | Promise<string> | undefined, sessionId?: string): Promise<void> {
    // A listing can lose the only alias to the real path before this host follows it. The header's engine
    // id still names every role of it, even across builds. Fence that id before resolving any remaining name.
    const targets: (string | Promise<string>)[] = [];
    if (sessionId !== undefined) {
      this.move(this.sessionMoves, sessionId);
      targets.push(marker('session', sessionId));
    }
    if (path !== undefined) targets.push(this.markPath(path));
    return this.purge(targets, 'left-listing');
  }

  private markPath(path: string | Promise<string>): string | Promise<string> {
    const tick = ++this.tick;
    this.barrier += 1;
    const mark = (resolved: string) => {
      if ((this.pathMoves.get(resolved) ?? 0) < tick) this.pathMoves.set(resolved, tick);
      return marker('path', resolved);
    };
    return typeof path === 'string' ? mark(path) : path.then(mark);
  }

  /**
   * `session.forget` (SB-15): the app session's generations and those of its transcripts move, then every checkpoint,
   * under every build, whose header names the app session or whose transcript is one of `paths` goes. Rejects with an
   * IndexStoreEraseError, after trying everything, when anything could not be erased.
   */
  purgeAppSession(appSessionId: string, paths: readonly (string | Promise<string>)[], sessionIds: readonly string[] = []): Promise<void> {
    this.move(this.appMoves, appSessionId);
    for (const id of sessionIds) this.move(this.sessionMoves, id);
    return this.purge([marker('owner', appSessionId), ...sessionIds.map((id) => marker('session', id)), ...paths.map((path) => this.markPath(path))], 'forgotten');
  }

  // SB-17: a bind is a statement of ownership, not a report of a displaced pair. The catalog knows the
  // real paths for these engine ids even before the first listing. One pass per batch, behind any rename
  // already past its owner check; no disk walk of every historical session at each scan.
  rebound(owners: ReadonlyMap<string, string>): Promise<void> {
    this.barrier += 1;
    return this.enqueue(async () => {
      if (this.own === null) return;
      const failures: Failures = { count: 0, codes: [] };
      const failed = new Set<string>();
      for (const [name, { header }] of this.catalog) {
        const owner = owners.get(header.key.sessionId);
        if (owner === undefined || owner === header.appSessionId) continue;
        this.catalog.delete(name);
        const before = failures.count;
        const item = await this.find(this.own, name, failures);
        if (item) await this.erase(item, 'rebound', failures);
        if (failures.count > before) failed.add(bindingMarker(header));
      }
      await this.remember(failed);
      throwIfFailed(failures);
    });
  }

  /**
   * SB-14a: deletes this build's checkpoints whose transcript is gone or replaced (by `identity`; null is gone), its files
   * that cannot be read, and temp files a crash or an abandoned write left; removes another build's directory once its
   * newest file is older than the handover window (SB-11a); then catalogs what remains and applies the cap. Each file is
   * judged by its fixed prefix and header; the checksum is a read's to verify. With no build identity it does nothing.
   */
  sweep(identity: (path: string) => Promise<TranscriptIdentity | null> = statIdentity): Promise<void> {
    return this.enqueue(async () => {
      if (!this.opened || this.own === null) return;
      await this.retryErases();
      await this.scan(identity);
      await this.enforceCap(null);
    });
  }

  /**
   * Fences every generation, refuses what is waiting, and gives a write under way `stopBoundMs` to finish its rename
   * (SB-13). Whatever is still running after that is abandoned: it meets the fence at its rename and removes its own temp
   * file, or the next start's sweep does.
   */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.barrier += 1;
    for (const slot of this.slots.values()) {
      slot.done = true;
      slot.job.resolve(this.refused('stopped'));
    }
    this.slots.clear();
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.tail, new Promise<void>((resolve) => (timer = setTimeout(resolve, this.stopBoundMs)))]);
    clearTimeout(timer);
  }

  // An entry lookup and read may answer from: this build's, and not hidden by a forget, rebind or remove since
  private visible(name: string): Entry | null {
    if (this.own === null) return null;
    const entry = this.catalog.get(name);
    if (entry === undefined || this.marked(entry.header)) return null;
    if ((this.removals.get(name) ?? 0) > entry.stamp || this.fenced(entry.header.key, entry.header.appSessionId, entry.gen)) return null;
    return entry;
  }

  private fenced(key: StoreKey, appSessionId: string, generation: number): boolean {
    return this.generation(key, appSessionId) > generation;
  }

  private move(moves: Map<string, number>, id: string): void {
    moves.set(id, ++this.tick);
    this.barrier += 1;
  }

  private refused(reason: PutRefusal): PutOutcome {
    if (reason !== 'superseded' && reason !== 'unchanged') this.report({ kind: 'refused', reason });
    return { kind: 'refused', reason };
  }

  private enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.tail.then(task, task);
    this.tail = run.catch(() => {});
    return run;
  }

  private async runSlot(name: string, slot: Slot): Promise<void> {
    if (slot.done) return; // refused by a stop while it waited
    slot.done = true;
    if (this.slots.get(name) === slot) this.slots.delete(name);
    slot.job.resolve(await this.writeOne(name, slot.job));
  }

  // The exclusion belongs to the directory, not the name (SB-20). Check inside the synchronous
  // write predicate too, after the helper's parent stat and again at rename.
  private writableRoot(): boolean {
    if (!this.confirmedRoot) return false;
    try {
      const info = lstatSync(this.root);
      return info.isDirectory() && mine(info) && info.dev === this.confirmedRoot.dev && info.ino === this.confirmedRoot.ino;
    } catch {
      return false;
    }
  }

  private async writeOne(name: string, { key, input, sections, generation }: Job): Promise<PutOutcome> {
    const own = this.own!;
    const buildId = this.buildId!;
    const fenced = () => this.stopped || this.fenced(key, input.appSessionId, generation);
    if (this.stopped) return this.refused('stopped');
    if (!this.confirmedRoot) return this.refused('unconfirmed');
    if (fenced()) return this.refused('fence');
    const stored = this.catalog.get(name)?.header;
    if (stored !== undefined && stored.end === input.end && stored.appSessionId === input.appSessionId && sameIdentity(stored.stat, input.stat)) return this.refused('unchanged');
    try {
      if ((await (this.options.freeBytes ?? freeBytesOf)(own)) < this.floorBytes) return this.refused('floor');
      const failures = failuresOf();
      await this.find(own, name, failures);
      if (failures.count) return this.refused('failed');
      const header: StoreHeader = { format: STORE_FORMAT_VERSION, buildId, key, ...input, sections: sections.map((section) => ({ name: section.name, length: section.bytes.byteLength })) };
      // A purge decides from headers alone. Protect the owner separately, as the filename already protects the key,
      // so a damaged owner cannot hide a forgotten session without reading every other session's sections (SB-15).
      const json = Buffer.from(JSON.stringify({ ...header, ownerDigest: digestOf(input.appSessionId) }), 'utf8');
      const prefix = Buffer.alloc(PREFIX_BYTES);
      MAGIC.copy(prefix, 0);
      prefix.writeUInt32LE(STORE_FORMAT_VERSION, MAGIC.length);
      prefix.writeUInt32LE(json.length, MAGIC.length + 4);
      const hash = createHash('sha256').update(prefix).update(json);
      for (const section of sections) hash.update(section.bytes);
      const chunks = [prefix, json, ...sections.map((section) => section.bytes), hash.digest()];
      const bytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const file = join(own, name);
      const started = performance.now();
      // SB-17: no await after this live ownership check and before requesting the rename.
      const permitted = () => !fenced() && this.owns(key, input.appSessionId) && this.writableRoot();
      // A late producer cannot even leave a temporary file behind if the host dies before the rename.
      if (fenced() || !this.owns(key, input.appSessionId)) return this.refused('fence');
      if (!this.writableRoot()) return this.refused('unconfirmed');
      const written = await this.write(file, chunks, permitted);
      const writeMs = performance.now() - started;
      if (written === null) return this.refused('fence');
      this.disk.set(file, bytes);
      this.report({ kind: 'written', bytes, writeMs });
      // A forget queued after the check erases by path/owner even without the catalog. A rebind instead
      // needs this catalog entry: do not recheck owns here and hide the file from the queued cleanup.
      if (this.fenced(key, input.appSessionId, generation)) return { kind: 'written', bytes, writeMs };
      const usedMs = this.now();
      if (!this.stopped && (await this.find(own, name, failures))?.info.ino === written.ino && this.writableRoot()) await utimes(file, usedMs / 1000, usedMs / 1000).catch(() => {}); // recency in the file itself, so the cap survives a restart
      this.catalog.set(name, { header, bytes, ino: written.ino, usedMs, gen: generation, stamp: this.tick });
      await this.enforceCap(name);
      return { kind: 'written', bytes, writeMs };
    } catch {
      return this.refused('failed');
    }
  }

  // A load or a write is a use (SI-3); a load's is persisted on the queue as the file's modification time
  private touch(item: CheckedFile): void {
    const usedMs = this.now();
    void this.enqueue(async () => {
      const entry = this.catalog.get(item.name);
      if (entry?.ino !== item.info.ino) return;
      entry.usedMs = usedMs;
      if (!this.confirmedRoot || this.stopped) return;
      const current = await this.find(this.own!, item.name, failuresOf());
      if (current?.info.ino === entry.ino && this.writableRoot()) await utimes(current.file, usedMs / 1000, usedMs / 1000).catch(() => {});
    });
  }

  // A queued cleanup must never erase a replacement that won the race with the read.
  private async dropFailed(item: CheckedFile, cause: StoreDeleteCause): Promise<void> {
    const failures = failuresOf();
    if (this.catalog.get(item.name)?.ino === item.info.ino) this.catalog.delete(item.name);
    const current = await this.find(this.own!, item.name, failures);
    if (current?.info.ino === item.info.ino) await this.erase(current, cause, failures);
    if (failures.count) await this.remember(new Set([fileMarker(item)]));
  }

  // On the queue, under every build's directory: every checkpoint whose header matches, every checkpoint this build's
  // catalog knows to match (whatever its file now holds), every file whose header cannot be read (it could be anyone's),
  // and every temp file (a write fenced or abandoned). What could not be erased is counted and the purge rejects once it
  // has tried everything (SB-15, SB-17).
  private purge(names: (string | Promise<string>)[], cause: StoreDeleteCause): Promise<void> {
    return this.enqueue(async () => {
      const targets = new Set(await Promise.all(names));
      try {
        await this.purgeHere(targets, cause);
      } catch (error) {
        await this.remember(targets);
        throw error;
      }
    });
  }

  private async remember(targets: ReadonlySet<string>): Promise<void> {
    // A memory retry even when the disk refuses the marker. Never write through a rejected root.
    for (const name of targets) {
      this.tombstones.add(name);
      if (this.stopped || !this.writableRoot()) {
        this.report({ kind: 'tombstone-failed' });
        continue;
      }
      try {
        await (await open(join(this.root, name), 'wx', 0o600)).close();
      } catch (failure) {
        if (codeOf(failure) !== 'EEXIST' || !(await this.find(this.root, name, failuresOf()))) this.report({ kind: 'tombstone-failed' });
      }
    }
  }

  private marked(header: StoreHeader, targets: ReadonlySet<string> = this.tombstones): boolean {
    return targets.size > 0 && (targets.has(marker('owner', header.appSessionId)) || targets.has(marker('path', header.key.path)) || targets.has(marker('session', header.key.sessionId)) || targets.has(bindingMarker(header)));
  }

  private async retryErases(): Promise<void> {
    const failures = failuresOf();
    for (const name of await this.names(this.root, failures) ?? []) {
      if (/^\.forget-(owner|path|binding|session|file)-[a-f0-9]{64}$/.test(name) && await this.find(this.root, name, failures)) this.tombstones.add(name);
    }
    if (this.tombstones.size === 0) return;
    try {
      await this.purgeHere(this.tombstones, 'forgotten');
      for (const name of this.tombstones) {
        const item = await this.find(this.root, name, failures);
        if (item) await this.erase(item, null, failures);
        throwIfFailed(failures);
        this.tombstones.delete(name);
      }
    } catch {
      this.report({ kind: 'retry-failed' });
    }
  }

  private async purgeHere(targets: ReadonlySet<string>, cause: StoreDeleteCause): Promise<void> {
    const failures = failuresOf();
    const known = new Set<string>();
    for (const [name, entry] of this.catalog) {
      if (!this.marked(entry.header, targets)) continue;
      this.catalog.delete(name);
      known.add(name);
    }
    for (const dir of await this.buildDirs(failures)) {
      const mine = dir === this.own;
      for (const item of await this.files(dir, failures)) {
        if (item.name.endsWith('.tmp')) {
          if (await this.erase(item, null, failures)) this.report({ kind: 'temp-removed' });
          continue;
        }
        if (!item.name.endsWith(SUFFIX)) continue;
        if ((mine && known.has(item.name)) || targets.has(fileMarker(item))) {
          await this.erase(item, cause, failures);
          continue;
        }
        const prefix = await readPrefix(item);
        if (prefix === null) this.disk.delete(item.file);
        else if (prefix === 'unreadable') await this.erase(item, 'unreadable', failures);
        else if (this.marked(prefix.header, targets)) await this.erase(item, cause, failures);
      }
    }
    throwIfFailed(failures);
  }

  // Only the load catalog is rebuilt from successful reads. Occupancy is updated by checked
  // listings and successful erases, so an unreadable file or an incomplete pass still counts.
  private async scan(identity: ((path: string) => Promise<TranscriptIdentity | null>) | null): Promise<void> {
    const own = this.own!;
    const at = this.tick;
    const seen = new Set<string>();
    const failures = failuresOf();
    const retry = new Set<string>();
    for (const item of await this.files(own, failures)) {
      const { name, file } = item;
      if (name.endsWith('.tmp')) {
        if (identity !== null && await this.erase(item, null, failures)) this.report({ kind: 'temp-removed' });
        continue;
      }
      if (!name.endsWith(SUFFIX)) continue;
      const prefix = await readPrefix(item);
      if (prefix === null) {
        this.disk.delete(file);
        continue;
      }
      let cause: StoreDeleteCause | null = null;
      if (prefix === 'unreadable') cause = 'unreadable';
      else if (prefix.header.format !== STORE_FORMAT_VERSION || prefix.header.buildId !== this.buildId) cause = 'stale';
      else {
        if (identity !== null) {
          const now = await identity(prefix.header.key.path).catch(() => undefined);
          if (now === undefined) continue; // transcript stat inconclusive: retry, never infer deletion
          if (now === null || !sameIdentity(now, prefix.header.stat)) cause = now === null ? 'gone' : 'replaced';
        }
        // A previous incomplete pass could have hidden this file from a bind. Unbound is not a mismatch.
        if (cause === null && this.ownership(prefix.header.key, prefix.header.appSessionId) === false) cause = 'rebound';
        if (cause === null) {
          seen.add(name);
          const known = this.catalog.get(name);
          const usedMs = known?.ino === prefix.ino ? Math.max(known.usedMs, prefix.mtimeMs) : prefix.mtimeMs;
          this.catalog.set(name, { header: prefix.header, bytes: prefix.bytes, ino: prefix.ino, usedMs, gen: known?.ino === prefix.ino ? known.gen : at, stamp: known?.ino === prefix.ino ? known.stamp : at });
          continue;
        }
      }
      const before = failures.count;
      await this.erase(item, cause, failures);
      if (failures.count > before) retry.add(fileMarker(item));
    }
    for (const name of [...this.catalog.keys()]) if (!seen.has(name)) this.catalog.delete(name);
    await this.remember(retry);
    for (const dir of await this.buildDirs(failures)) {
      if (dir === own) continue;
      const before = failures.count;
      const files = await this.files(dir, failures);
      // SB-11a: a failed listing or even one missing timestamp isn't evidence that this build is old.
      if (identity === null || before !== failures.count || files.some(({ info }) => info.mtimeMs >= this.now() - this.handoverWindowMs)) continue;
      for (const item of files) {
        if (item.name.endsWith(SUFFIX)) await this.erase(item, 'stale', failures);
        else if (item.name.endsWith('.tmp')) await this.erase(item, null, failures);
      }
      // Never recurse into new, unlisted contents. A build that became busy meanwhile keeps its directory.
      if (before === failures.count && await this.directory(dir, failures)) await checked(failures, () => rmdir(dir));
    }
    if (failures.count) this.report({ kind: 'retry-failed' });
  }

  private async enforceCap(justWritten: string | null): Promise<void> {
    if (this.totalBytes <= this.capBytes) return;
    const failures = failuresOf();
    // One pass, oldest first, the new file last. A failed unlink frees no space and can't spin the loop.
    const candidates = [...this.catalog].sort(([a, left], [b, right]) => a === justWritten ? 1 : b === justWritten ? -1 : left.usedMs - right.usedMs);
    for (const [name] of candidates) {
      if (this.totalBytes <= this.capBytes) break;
      const item = await this.find(this.own!, name, failures);
      if (item) await this.erase(item, 'cap', failures);
      if (!this.disk.has(join(this.own!, name))) this.catalog.delete(name);
    }
    if (failures.count) this.report({ kind: 'retry-failed' });
  }

  // SB-11: the only unlink takes a regular file obtained from our own checked listing, never a key,
  // header or caller-supplied path. A failed unlink retains the charge; disappearance is evidence too.
  private async erase(item: CheckedFile, cause: StoreDeleteCause | null, failures: Failures): Promise<boolean> {
    // A purge may have waited for a header, or a sweep for a transcript stat, since the listing.
    // Revalidate the directory chain and the exact listed file before asking for the unlink.
    const dir = dirname(item.file);
    const folder = await this.directory(dir, failures);
    const current = folder && await this.regular(dir, item.name, failures);
    if (!current) {
      if (current === null) this.disk.delete(item.file);
      return false;
    }
    if (current.info.dev !== item.info.dev || current.info.ino !== item.info.ino) {
      failed(failures, 'ESTALE');
      return false;
    }
    const removed = await checked(failures, async () => { await unlink(item.file); return true; });
    if (removed !== undefined) this.disk.delete(item.file);
    if (removed && cause !== null) this.report({ kind: 'deleted', cause, bytes: item.info.size });
    return removed === true;
  }

  // Validate each component before descending, including on an erase-only host with no open or build id.
  // null means absent; undefined means refusal, which must never be counted as a successful empty listing.
  private async directory(dir: string, failures: Failures): Promise<Stats | null | undefined> {
    if (dir !== this.root) {
      const root = await this.directory(this.root, failures);
      if (!root) return root;
      if (dirname(dir) !== this.root) return failed(failures, 'EINVAL');
    }
    const info = await checked(failures, () => lstat(dir));
    if (!info) return info;
    return info.isDirectory() && mine(info) ? info : failed(failures, 'EPERM');
  }

  private async names(dir: string, failures: Failures): Promise<string[] | undefined> {
    const folder = await this.directory(dir, failures);
    if (!folder) return folder === null ? [] : undefined;
    const names = await checked(failures, () => readdir(dir));
    return names === null ? [] : names;
  }

  private async buildDirs(failures: Failures): Promise<string[]> {
    const names = await this.names(this.root, failures);
    if (names === undefined) return [];
    const present = new Set(names);
    for (const file of this.disk.keys()) if (!present.has(basename(dirname(file)))) this.disk.delete(file);
    const dirs: string[] = [];
    for (const name of names) {
      const dir = join(this.root, name);
      const info = await checked(failures, () => lstat(dir));
      if (!info || info.isFile()) continue; // root files are retry markers, not builds
      if (!info.isDirectory() || !mine(info)) failed(failures, 'EPERM');
      else dirs.push(dir);
    }
    return dirs;
  }

  private async regular(dir: string, name: string, failures: Failures): Promise<CheckedFile | null | undefined> {
    const file = join(dir, name);
    const info = await checked(failures, () => lstat(file));
    if (!info) return info;
    return info.isFile() && mine(info) ? { name, file, info } : failed(failures, 'EPERM');
  }

  // A direct lookup still requires the directory's own name, but stats only that file. Reads off
  // the queue do not maintain the physical ledger; the next sweep reconciles them.
  private async find(dir: string, name: string, failures: Failures, account = true): Promise<CheckedFile | null | undefined> {
    const names = await this.names(dir, failures);
    if (names === undefined) return;
    const item = names.includes(name) ? await this.regular(dir, name, failures) : null;
    if (account && dir !== this.root) {
      if (item) this.disk.set(item.file, item.info.size);
      else if (item === null) this.disk.delete(join(dir, name));
    }
    return item;
  }

  private async files(dir: string, failures: Failures): Promise<CheckedFile[]> {
    const names = await this.names(dir, failures);
    if (names === undefined) return [];
    const present = new Set(names);
    for (const file of this.disk.keys()) if (dirname(file) === dir && !present.has(basename(file))) this.disk.delete(file);
    const items: CheckedFile[] = [];
    for (const name of names) {
      const item = await this.regular(dir, name, failures);
      if (item) {
        this.disk.set(item.file, item.info.size);
        items.push(item);
      } else if (item === null) this.disk.delete(join(dir, name));
    }
    return items;
  }

  // SB-20: the root's mark read back, set if absent and read again, all under one bound; on a platform without Time
  // Machine there is nothing to confirm. The sticky mark on the root keeps out everything inside it.
  private async confirmExclusion(): Promise<boolean> {
    if ((this.options.platform ?? process.platform) !== 'darwin') return true;
    const exclusion = this.options.exclusion ?? darwinExclusion;
    const confirm = async () => {
      if (await exclusion.isExcluded(this.root)) return true;
      await exclusion.exclude(this.root);
      return exclusion.isExcluded(this.root);
    };
    let timer: NodeJS.Timeout | undefined;
    const bound = new Promise<boolean>((resolve) => (timer = setTimeout(() => resolve(false), this.options.exclusionBoundMs ?? STORE_EXCLUSION_BOUND_MS)));
    try {
      return await Promise.race([confirm().catch(() => false), bound]);
    } finally {
      clearTimeout(timer);
    }
  }
}

function throwIfFailed(failures: Failures): void {
  if (failures.count > 0) throw new IndexStoreEraseError(failures.count, failures.codes);
}

function sameIdentity(a: TranscriptIdentity, b: TranscriptIdentity): boolean {
  return a.dev === b.dev && a.ino === b.ino && a.birthtimeNs === b.birthtimeNs;
}

async function statIdentity(path: string): Promise<TranscriptIdentity | null> {
  try {
    const info = await stat(path, { bigint: true });
    return { dev: Number(info.dev), ino: Number(info.ino), birthtimeNs: info.birthtimeNs.toString() };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT' || (error as NodeJS.ErrnoException).code === 'ENOTDIR') return null;
    throw error;
  }
}

async function freeBytesOf(dir: string): Promise<number> {
  const info = await statfs(dir);
  return info.bavail * info.bsize;
}

// The mark read back through /usr/bin/xattr (its names listed, the path absolute so it is never read as an option), and
// set through backup-exclusion.ts's osascript
const darwinExclusion: BackupExclusion = {
  isExcluded: (dir) =>
    new Promise((done, fail) =>
      execFile('/usr/bin/xattr', [resolve(dir)], { timeout: 5_000, encoding: 'utf8' }, (error, stdout) => (error ? fail(error) : done(stdout.split('\n').includes(STICKY_EXCLUSION)))),
    ),
  exclude: (dir) => excludeFromBackup(dir),
};

// Only absence is a miss. A file we found but cannot open or stat is unreadable and due for erase.
async function readPrefix({ file, name, info: listed }: CheckedFile): Promise<Prefix | null> {
  let handle: FileHandle | undefined;
  try {
    handle = await open(file, readFlags);
    const info = await handle.stat();
    if (info.dev !== listed.dev || info.ino !== listed.ino) return 'unreadable'; // erase rechecks the listed inode
    if (info.size < PREFIX_BYTES + CHECKSUM_BYTES) return 'unreadable';
    const prefix = Buffer.alloc(PREFIX_BYTES);
    await handle.read(prefix, 0, PREFIX_BYTES, 0);
    const length = prefixLength(prefix, info.size);
    if (length === null) return 'unreadable';
    const json = Buffer.alloc(length);
    const { bytesRead } = await handle.read(json, 0, length, PREFIX_BYTES);
    if (bytesRead !== length) return 'unreadable';
    const header = parseHeader(json, name, info.size - PREFIX_BYTES - length - CHECKSUM_BYTES);
    return header === null ? 'unreadable' : { header, bytes: info.size, ino: info.ino, mtimeMs: info.mtimeMs };
  } catch (error) {
    return isGone(error) ? null : 'unreadable';
  } finally {
    await handle?.close().catch(() => {});
  }
}

// The header's length when the magic and format hold and it fits the file
function prefixLength(prefix: Buffer, size: number): number | null {
  if (!prefix.subarray(0, MAGIC.length).equals(MAGIC)) return null;
  if (prefix.readUInt32LE(MAGIC.length) !== STORE_FORMAT_VERSION) return null;
  const length = prefix.readUInt32LE(MAGIC.length + 4);
  return length > 0 && length <= MAX_HEADER_BYTES && PREFIX_BYTES + length + CHECKSUM_BYTES <= size ? length : null;
}

// A whole file checked (SB-12): magic, format, checksum, header, key against the name, and the sections exactly filling
// the space between the header and the checksum
function verify(raw: Buffer, name: string): StoreSnapshot | null {
  if (raw.length < PREFIX_BYTES + CHECKSUM_BYTES) return null;
  const length = prefixLength(raw.subarray(0, PREFIX_BYTES), raw.length);
  if (length === null) return null;
  const body = raw.subarray(0, raw.length - CHECKSUM_BYTES);
  if (!createHash('sha256').update(body).digest().equals(raw.subarray(raw.length - CHECKSUM_BYTES))) return null;
  const start = PREFIX_BYTES + length;
  const header = parseHeader(raw.subarray(PREFIX_BYTES, start), name, body.length - start);
  if (header === null) return null;
  let at = start;
  const sections = header.sections.map((section) => {
    const bytes = raw.subarray(at, at + section.length);
    at += section.length;
    return { name: section.name, bytes };
  });
  return { header, sections };
}

const isInt = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isStr = (value: unknown): value is string => typeof value === 'string';
const isNullableStr = (value: unknown): value is string | null => value === null || typeof value === 'string';

// The header as JSON, its shape checked, its key the one the file is named for, and its sections exactly `space` bytes
function parseHeader(json: Buffer, name: string, space: number): StoreHeader | null {
  let header: StoreHeader;
  try {
    header = JSON.parse(json.toString('utf8')) as StoreHeader;
  } catch {
    return null;
  }
  if (typeof header !== 'object' || header === null) return null;
  const { key, stat: info, digest, counts, sections } = header;
  const shaped =
    header.format === STORE_FORMAT_VERSION &&
    isStr(header.buildId) &&
    isStr(header.appSessionId) && (header as StoreHeader & { ownerDigest?: unknown }).ownerDigest === digestOf(header.appSessionId) &&
    isInt(header.end) &&
    typeof key === 'object' && key !== null &&
    isStr(key.path) && isStr(key.sessionId) && isNullableStr(key.agentId) && isNullableStr(key.parentToolUseId) && (key.role === 'history' || key.role === 'events') &&
    typeof info === 'object' && info !== null &&
    isInt(info.dev) && isInt(info.ino) && isInt(info.size) && isStr(info.birthtimeNs) && isStr(info.mtimeNs) && isStr(info.ctimeNs) &&
    typeof digest === 'object' && digest !== null && isStr(digest.fn) && Array.isArray(digest.segments) &&
    digest.segments.every((segment) => typeof segment === 'object' && segment !== null && isInt(segment.start) && isInt(segment.end) && isStr(segment.hash)) &&
    typeof counts === 'object' && counts !== null && Object.values(counts).every((count) => typeof count === 'number') &&
    Array.isArray(sections) && sections.every((section) => typeof section === 'object' && section !== null && isStr(section.name) && isInt(section.length));
  if (!shaped) return null;
  if (storeFileName(key) !== name) return null;
  return sections.reduce((sum, section) => sum + section.length, 0) === space ? header : null;
}
