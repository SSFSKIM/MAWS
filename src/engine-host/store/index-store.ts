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
import { chmod, lstat, mkdir, open, readdir, rm, statfs, stat, unlink, utimes, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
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
const marker = (kind: 'owner' | 'path' | 'binding' | 'session', value: string) => `.forget-${kind}-${digestOf(value)}`;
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

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code ?? 'EUNKNOWN';
const isGone = (error: unknown) => codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR';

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
  private foreignBytes = 0; // other builds' files, as the last scan or purge measured them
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
  private confirmed = false;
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

  /** Every build's files, as the queue last saw them (SI-3's cap counts them all). */
  get totalBytes(): number {
    let total = this.foreignBytes;
    for (const entry of this.catalog.values()) total += entry.bytes;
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
          if (!info.isDirectory()) return; // never follow a link or write into a file; the store stays closed
          if ((info.mode & 0o777) !== 0o700) await chmod(dir, 0o700);
        }
        this.confirmed = await this.confirmExclusion();
        if (!this.confirmed) this.report({ kind: 'exclusion-failed' });
        await this.retryErases();
        await this.scan(null);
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

  /**
   * One verified snapshot from one file read (SB-19), or a miss. A file that fails its magic, format, checksum, bounds
   * or key is deleted (SB-12); a file replaced or gone since the catalog saw it is a miss, and its entry dropped. With
   * `owner`, a header naming another app session is deleted and a miss (SB-17).
   */
  async read(key: StoreKey, options: { owner?: string } = {}): Promise<StoreSnapshot | null> {
    if (this.own === null || !this.opened) return null;
    // A start superseded while waiting for its turn must not delete the new owner's valid checkpoint.
    if (options.owner !== undefined && !this.owns(key, options.owner)) return null;
    const name = storeFileName(key);
    const entry = this.visible(name);
    if (entry === null) return null;
    const began = this.tick;
    const generation = this.generation(key, entry.header.appSessionId);
    const forget = (reason: 'replaced' | 'vanished') => {
      this.report({ kind: 'miss', reason });
      void this.enqueue(async () => {
        if (this.catalog.get(name) === entry) this.catalog.delete(name);
      });
      return null;
    };
    let raw: Buffer;
    let handle: FileHandle;
    try {
      handle = await open(join(this.own, name), 'r');
    } catch (error) {
      if (isGone(error)) return forget('vanished');
      this.report({ kind: 'miss', reason: 'bad' });
      return null;
    }
    try {
      if ((await handle.stat()).ino !== entry.ino) return forget('replaced');
      raw = await handle.readFile();
    } catch {
      this.report({ kind: 'miss', reason: 'bad' });
      return null;
    } finally {
      await handle.close().catch(() => {});
    }
    if (options.owner !== undefined && !this.owns(key, options.owner)) return null;
    const parsed = verify(raw, name);
    const fail = (cause: StoreDeleteCause) => {
      this.report({ kind: 'miss', reason: cause === 'owner' ? 'owner' : 'bad' });
      void this.enqueue(() => this.dropFailed(name, entry, cause, raw.length));
      return null;
    };
    if (parsed === null) return fail('unreadable');
    if (parsed.header.buildId !== this.buildId) return fail('stale');
    if (options.owner !== undefined && parsed.header.appSessionId !== options.owner) return fail('owner');
    // a forget, rebind or remove that landed during the read answers for it (SB-17)
    if (this.fenced(key, parsed.header.appSessionId, generation) || (this.removals.get(name) ?? 0) > began) return null;
    this.touch(name, entry);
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
      await this.erase(join(this.own, name), cause, undefined, failures);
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
      for (const [name, { header, bytes }] of this.catalog) {
        const owner = owners.get(header.key.sessionId);
        if (owner === undefined || owner === header.appSessionId) continue;
        await this.eraseRebound(name, header, bytes, failures, failed);
      }
      await this.remember(failed);
      throwIfFailed(failures);
    });
  }

  private async eraseRebound(name: string, header: StoreHeader, bytes: number, failures: Failures, failed: Set<string>): Promise<void> {
    this.catalog.delete(name);
    const before = failures.count;
    await this.erase(join(this.own!, name), 'rebound', bytes, failures);
    if (failures.count > before) failed.add(bindingMarker(header));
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

  private async writeOne(name: string, { key, input, sections, generation }: Job): Promise<PutOutcome> {
    const own = this.own!;
    const buildId = this.buildId!;
    const fenced = () => this.stopped || this.fenced(key, input.appSessionId, generation);
    if (this.stopped) return this.refused('stopped');
    if (!this.confirmed) return this.refused('unconfirmed');
    if (fenced()) return this.refused('fence');
    const stored = this.catalog.get(name)?.header;
    if (stored !== undefined && stored.end === input.end && stored.appSessionId === input.appSessionId && sameIdentity(stored.stat, input.stat)) return this.refused('unchanged');
    try {
      if ((await (this.options.freeBytes ?? freeBytesOf)(own)) < this.floorBytes) return this.refused('floor');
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
      const permitted = () => !fenced() && this.owns(key, input.appSessionId);
      // A late producer cannot even leave a temporary file behind if the host dies before the rename.
      if (!permitted()) return this.refused('fence');
      const written = await this.write(file, chunks, permitted);
      const writeMs = performance.now() - started;
      if (written === null) return this.refused('fence');
      this.report({ kind: 'written', bytes, writeMs });
      // A forget queued after the check erases by path/owner even without the catalog. A rebind instead
      // needs this catalog entry: do not recheck owns here and hide the file from the queued cleanup.
      if (this.fenced(key, input.appSessionId, generation)) return { kind: 'written', bytes, writeMs };
      const usedMs = this.now();
      if (!this.stopped) await utimes(file, usedMs / 1000, usedMs / 1000).catch(() => {}); // recency in the file itself, so the cap survives a restart
      this.catalog.set(name, { header, bytes, ino: written.ino, usedMs, gen: generation, stamp: this.tick });
      await this.enforceCap(name);
      return { kind: 'written', bytes, writeMs };
    } catch {
      return this.refused('failed');
    }
  }

  // A load or a write is a use (SI-3); a load's is persisted on the queue as the file's modification time
  private touch(name: string, entry: Entry): void {
    entry.usedMs = this.now();
    if (!this.confirmed || this.stopped) return;
    const usedMs = entry.usedMs;
    void this.enqueue(async () => {
      if (this.catalog.get(name) === entry) await utimes(join(this.own!, name), usedMs / 1000, usedMs / 1000).catch(() => {});
    });
  }

  // A file a read found bad: deleted only if it is still the file that failed, never one a later write renamed into place
  private async dropFailed(name: string, entry: Entry, cause: StoreDeleteCause, bytes: number): Promise<void> {
    if (this.catalog.get(name) === entry) this.catalog.delete(name);
    const now = await lstat(join(this.own!, name)).catch(() => null);
    if (now?.ino === entry.ino) await this.erase(join(this.own!, name), cause, bytes, null);
  }

  // On the queue, under every build's directory: every checkpoint whose header matches, every checkpoint this build's
  // catalog knows to match (whatever its file now holds), every file whose header cannot be read (it could be anyone's),
  // and every temp file (a write fenced or abandoned). What could not be erased is counted and the purge rejects once it
  // has tried everything (SB-15, SB-17).
  private purge(names: (string | Promise<string>)[], cause: StoreDeleteCause): Promise<void> {
    return this.enqueue(async () => {
      const targets = new Set(await Promise.all(names));
      try {
        await this.purgeHere((header) => this.marked(header, targets), cause);
      } catch (error) {
        await this.remember(targets);
        throw error;
      }
    });
  }

  private async remember(targets: ReadonlySet<string>): Promise<void> {
    // One empty 0600 marker per target. No path or id, no shared list to tear, and an in-memory retry even
    // when the disk refuses the marker too. SB-20 still forbids all writes before exclusion is confirmed.
    for (const name of targets) {
      this.tombstones.add(name);
      if (!this.confirmed || this.stopped) {
        this.report({ kind: 'tombstone-failed' });
        continue;
      }
      try {
        await (await open(join(this.root, name), 'wx', 0o600)).close();
      } catch (failure) {
        if (codeOf(failure) !== 'EEXIST') this.report({ kind: 'tombstone-failed' });
      }
    }
  }

  private marked(header: StoreHeader, targets = this.tombstones): boolean {
    return targets.size > 0 && (targets.has(marker('owner', header.appSessionId)) || targets.has(marker('path', header.key.path)) || targets.has(marker('session', header.key.sessionId)) || targets.has(bindingMarker(header)));
  }

  private async retryErases(): Promise<void> {
    for (const name of await this.listed(this.root, null)) {
      if (/^\.forget-(owner|path|binding|session)-[a-f0-9]{64}$/.test(name)) this.tombstones.add(name);
    }
    if (this.tombstones.size === 0) return;
    try {
      await this.purgeHere((header) => this.marked(header), 'forgotten');
      for (const name of this.tombstones) {
        try {
          await unlink(join(this.root, name));
        } catch (error) {
          if (!isGone(error)) throw error;
        }
        this.tombstones.delete(name);
      }
    } catch {
      this.report({ kind: 'retry-failed' });
    }
  }

  private async purgeHere(matches: (header: StoreHeader) => boolean, cause: StoreDeleteCause): Promise<void> {
    const failures: Failures = { count: 0, codes: [] };
    const known = new Set<string>();
    for (const [name, entry] of this.catalog) {
      if (!matches(entry.header)) continue;
      this.catalog.delete(name);
      known.add(name);
    }
    let foreign = 0;
    for (const dir of await this.buildDirs(failures)) {
      const mine = dir === this.own;
      for (const name of await this.listed(dir, failures)) {
        const file = join(dir, name);
        if (name.endsWith('.tmp')) {
          if (await this.erase(file, null, undefined, failures)) this.report({ kind: 'temp-removed' });
          continue;
        }
        if (!name.endsWith(SUFFIX)) continue;
        if (mine && known.has(name)) {
          await this.erase(file, cause, undefined, failures);
          continue;
        }
        let prefix: Prefix | null;
        try {
          prefix = await readPrefix(file, name);
        } catch {
          prefix = 'unreadable'; // could not be read: erased all the same, since it could hold the session
        }
        if (prefix === null) continue;
        if (prefix === 'unreadable') await this.erase(file, 'unreadable', undefined, failures);
        else if (matches(prefix.header)) await this.erase(file, cause, prefix.bytes, failures);
        else if (!mine) foreign += prefix.bytes;
      }
    }
    this.foreignBytes = foreign;
    throwIfFailed(failures);
  }

  // This build's directory read again: its unreadable and stale-format files deleted, and with `identity` (the sweep)
  // its gone and replaced checkpoints and temp files too; the catalog rebuilt from what remains, keeping the recency it
  // had. Other builds' directories are measured for the cap, and with `identity` removed once past the handover window.
  private async scan(identity: ((path: string) => Promise<TranscriptIdentity | null>) | null): Promise<void> {
    const own = this.own!;
    const at = this.tick;
    const seen = new Set<string>();
    const failures: Failures = { count: 0, codes: [] };
    const failed = new Set<string>();
    for (const name of await this.listed(own, null)) {
      const file = join(own, name);
      if (name.endsWith('.tmp')) {
        if (identity !== null && (await this.erase(file, null, undefined, null))) this.report({ kind: 'temp-removed' });
        continue;
      }
      if (!name.endsWith(SUFFIX)) continue;
      const prefix = await readPrefix(file, name).catch(() => null);
      if (prefix === null) continue;
      if (prefix === 'unreadable') {
        await this.erase(file, 'unreadable', undefined, null);
        continue;
      }
      if (prefix.header.format !== STORE_FORMAT_VERSION || prefix.header.buildId !== this.buildId) {
        await this.erase(file, 'stale', prefix.bytes, null);
        continue;
      }
      if (identity !== null) {
        const now = await identity(prefix.header.key.path).catch(() => undefined);
        if (now === undefined) continue; // could not tell: judged again by the next sweep
        if (now === null || !sameIdentity(now, prefix.header.stat)) {
          await this.erase(file, now === null ? 'gone' : 'replaced', prefix.bytes, null);
          continue;
        }
      }
      // A transient stat failure can leave a file off the catalog through a rebind. Check again
      // at the point of cataloging; an unbound transcript is not evidence of an owner change.
      if (this.ownership(prefix.header.key, prefix.header.appSessionId) === false) {
        await this.eraseRebound(name, prefix.header, prefix.bytes, failures, failed);
        continue;
      }
      seen.add(name);
      const known = this.catalog.get(name);
      const usedMs = known?.ino === prefix.ino ? Math.max(known.usedMs, prefix.mtimeMs) : prefix.mtimeMs;
      this.catalog.set(name, { header: prefix.header, bytes: prefix.bytes, ino: prefix.ino, usedMs, gen: known?.ino === prefix.ino ? known.gen : at, stamp: known?.ino === prefix.ino ? known.stamp : at });
    }
    if (failed.size > 0) {
      await this.remember(failed);
      this.report({ kind: 'retry-failed' });
    }
    for (const name of [...this.catalog.keys()]) if (!seen.has(name)) this.catalog.delete(name);
    let foreign = 0;
    for (const dir of await this.buildDirs(null)) {
      if (dir === own) continue;
      let newest = 0;
      let bytes = 0;
      const files: { name: string; size: number }[] = [];
      for (const name of await this.listed(dir, null)) {
        const info = await lstat(join(dir, name)).catch(() => null);
        if (info === null) continue;
        newest = Math.max(newest, info.mtimeMs);
        bytes += info.size;
        files.push({ name, size: info.size });
      }
      if (identity !== null && newest < this.now() - this.handoverWindowMs) {
        if (await rm(dir, { recursive: true, force: true }).then(() => true, () => false)) {
          for (const file of files) if (file.name.endsWith(SUFFIX)) this.report({ kind: 'deleted', cause: 'stale', bytes: file.size });
          continue;
        }
      }
      foreign += bytes;
    }
    this.foreignBytes = foreign;
  }

  // SI-3's cap over every build's files: this build's least recently used out first, the file just written last; another
  // build's files are never evicted here, since their host may be live (SB-11a)
  private async enforceCap(justWritten: string | null): Promise<void> {
    while (this.totalBytes > this.capBytes && this.catalog.size > 0) {
      let oldest: [string, Entry] | null = null;
      for (const pair of this.catalog) if (pair[0] !== justWritten && (oldest === null || pair[1].usedMs < oldest[1].usedMs)) oldest = pair;
      oldest ??= [justWritten!, this.catalog.get(justWritten!)!];
      this.catalog.delete(oldest[0]);
      await this.erase(join(this.own!, oldest[0]), 'cap', oldest[1].bytes, null);
    }
  }

  // Removes `file`; a file already gone is erased. A deletion is reported under `cause` (none for a temp file). Another
  // failure is counted into `failures`, or ignored when there is none to count into (the sweep tries again).
  private async erase(file: string, cause: StoreDeleteCause | null, bytes: number | undefined, failures: Failures | null): Promise<boolean> {
    const size = bytes ?? (await lstat(file).then((info) => info.size, () => 0));
    try {
      await unlink(file);
    } catch (error) {
      if (!isGone(error) && failures !== null) {
        failures.count += 1;
        failures.codes.push(codeOf(error));
      }
      return false;
    }
    if (cause !== null) this.report({ kind: 'deleted', cause, bytes: size });
    return true;
  }

  // Every build's directory under the root (this build's included, if it exists)
  private async buildDirs(failures: Failures | null): Promise<string[]> {
    const dirs: string[] = [];
    for (const name of await this.listed(this.root, failures)) {
      const dir = join(this.root, name);
      try {
        if ((await lstat(dir)).isDirectory()) dirs.push(dir);
      } catch (error) {
        if (!isGone(error) && failures !== null) {
          failures.count += 1;
          failures.codes.push(codeOf(error));
        }
      }
    }
    return dirs;
  }

  // A directory's names; one that is not there has none, and another failure is counted
  private async listed(dir: string, failures: Failures | null): Promise<string[]> {
    try {
      return await readdir(dir);
    } catch (error) {
      if (!isGone(error) && failures !== null) {
        failures.count += 1;
        failures.codes.push(codeOf(error));
      }
      return [];
    }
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

// The fixed prefix and the header of a file, for the catalog, the sweep and purges: null when it is no longer there,
// 'unreadable' when it is not a regular file or its prefix, header or size fail; rejects when it cannot be opened
async function readPrefix(file: string, name: string): Promise<Prefix | null> {
  let handle: FileHandle;
  try {
    const info = await lstat(file);
    if (!info.isFile()) return 'unreadable';
    handle = await open(file, 'r');
  } catch (error) {
    if (isGone(error)) return null; // a file that vanished is a miss (SB-11a)
    throw error;
  }
  try {
    const info = await handle.stat();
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
  } catch {
    return 'unreadable';
  } finally {
    await handle.close().catch(() => {});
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
