// The stored index's store (docs/doperpowers/specs/2026-12-19-stored-index-design.md, M2): checkpoints on disk under
// `<userData>/engine-host/index/` (SB-11), one file per key, named by a digest of the key so no path or id is in a name
// (SB-5). The sections are opaque here: M1 encodes them, this store keeps them byte for byte.
//
// The file (SB-12): MAGIC, the format version (u32 LE), the header's length (u32 LE), the header as UTF-8 JSON, the
// sections back to back in the header's order, and a trailing SHA-256 over everything before it. SHA-256 because Node's
// OpenSSL runs it on the CPU's SHA instructions where there are any (ARMv8 and recent x86), so a ~30 MiB checkpoint
// costs a small part of the read that loads it, and it is far past what a torn write or a bad sector needs.
//
// One serial queue carries writes (with their fence check), purges, removes, recency touches and the sweep (SB-17): a
// write that passed its check renames before a purge queued after it removes the file, and none of them runs while a
// write of this store has a temp file in the directory. Reads run off the queue: each answers from one open handle, so
// a rename during it cannot mix two files (SB-19).
//
// Nothing here logs: every outcome M3 counts goes to `report` (§8), and no report names a path or an id (B-17).
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, lstat, mkdir, open, readdir, statfs, stat, unlink, utimes, type FileHandle } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { atomicWriteChunks } from '@shared/fs/atomic-write';
import { excludeFromBackup } from '@shared/fs/backup-exclusion';

export const STORE_FORMAT_VERSION = 1;
export const STORE_MIN_BYTES = 4 * 2 ** 20; // SI-3: an E below this stores nothing, since such a read takes milliseconds (M1's checkpoint options apply it)
export const STORE_CAP_BYTES = 2 * 2 ** 30; // SI-3: the directory's total, least recently used out first
export const STORE_FREE_FLOOR_BYTES = 5 * 2 ** 30; // SI-3: no write while the volume has less free
export const STORE_STOP_BOUND_MS = 500; // SI-3: what stop gives a write under way to finish its rename
export const STORE_EXCLUSION_BOUND_MS = 10_000; // SB-20: osascript's own 5 s timeout twice over, for a hang it does not catch

const MAGIC = Buffer.from('MAWS-IDX', 'latin1');
const PREFIX_BYTES = MAGIC.length + 8;
const CHECKSUM_BYTES = 32;
const MAX_HEADER_BYTES = 16 * 2 ** 20;
const SUFFIX = '.ckpt';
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
  | { kind: 'exclusion-failed' }
  | { kind: 'miss'; reason: 'replaced' }; // SB-19: the file changed after the catalog saw it

export interface BackupExclusion {
  /** Whether the mark is on `dir`. */
  isExcluded(dir: string): Promise<boolean>;
  /** Sets it; rejects when it could not. */
  exclude(dir: string): Promise<unknown>;
}
export interface IndexStoreOptions {
  dir: string;
  /** The running engine host's build identity (SB-6, SB-6a); null reads and writes nothing. */
  buildId: string | null;
  platform?: NodeJS.Platform;
  exclusion?: BackupExclusion;
  exclusionBoundMs?: number;
  /** The volume's free bytes (statfs). */
  freeBytes?: (dir: string) => Promise<number>;
  report?: (report: StoreReport) => void;
  /** Wall-clock ms, for recency (persisted as each file's modification time). */
  now?: () => number;
  capBytes?: number;
  floorBytes?: number;
  stopBoundMs?: number;
  /** The binary atomic write; a test seam. */
  write?: typeof atomicWriteChunks;
}

export const indexStoreDir = (userData: string): string => join(userData, 'engine-host', 'index');
const keyDigest = (key: StoreKey) => createHash('sha256').update(JSON.stringify([key.path, key.sessionId, key.agentId, key.parentToolUseId, key.role])).digest('hex').slice(0, 32);
/** The file name of a key's checkpoint: a digest, never a path or id (SB-5, SB-11). */
export const storeFileName = (key: StoreKey): string => `${keyDigest(key)}${SUFFIX}`;

type Entry = { header: StoreHeader; bytes: number; ino: number; usedMs: number };
type Pending = { key: StoreKey; input: StoreHeaderInput; sections: readonly StoreSection[]; generation: number; resolve: (outcome: PutOutcome) => void };
type Prefix = { header: StoreHeader; bytes: number; ino: number; mtimeMs: number } | 'unreadable';

export class IndexStore {
  private readonly dir: string;
  private readonly buildId: string | null;
  private readonly report: (report: StoreReport) => void;
  private readonly now: () => number;
  private readonly capBytes: number;
  private readonly floorBytes: number;
  private readonly stopBoundMs: number;
  private readonly write: typeof atomicWriteChunks;
  private readonly catalog = new Map<string, Entry>();
  private readonly pending = new Map<string, Pending>();
  // SB-17's generations: every move takes the next tick; a generation is the last move of its transcript or its app
  // session when its read began, and is stale once either moves again. A stop moves all of them.
  private tick = 0;
  private readonly pathMoves = new Map<string, number>();
  private readonly appMoves = new Map<string, number>();
  private stopped = false;
  private opening: Promise<void> | null = null;
  private opened = false;
  private confirmed = false;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: IndexStoreOptions) {
    this.dir = options.dir;
    this.buildId = options.buildId;
    this.report = options.report ?? (() => {});
    this.now = options.now ?? Date.now;
    this.capBytes = options.capBytes ?? STORE_CAP_BYTES;
    this.floorBytes = options.floorBytes ?? STORE_FREE_FLOOR_BYTES;
    this.stopBoundMs = options.stopBoundMs ?? STORE_STOP_BOUND_MS;
    this.write = options.write ?? atomicWriteChunks;
  }

  /** The directory's total bytes, as the catalog knows them. */
  get totalBytes(): number {
    let total = 0;
    for (const entry of this.catalog.values()) total += entry.bytes;
    return total;
  }

  /**
   * Makes the directory (0700), confirms its Time Machine exclusion before anything is written (SB-20), and catalogs the
   * files from their headers alone, deleting those it cannot read or that another build wrote. With no build identity
   * it makes nothing and catalogs what is there only so purges still find it (SB-6).
   */
  open(): Promise<void> {
    this.opening ??= this.enqueue(async () => {
      if (this.buildId !== null) {
        await mkdir(this.dir, { recursive: true, mode: 0o700 });
        const info = await lstat(this.dir);
        if (!info.isDirectory()) return; // never follow a link or write into a file; the store stays closed
        if ((info.mode & 0o777) !== 0o700) await chmod(this.dir, 0o700);
        this.confirmed = await this.confirmExclusion();
        if (!this.confirmed) this.report({ kind: 'exclusion-failed' });
      }
      await this.scan(null);
      this.opened = true;
    }).catch(() => {});
    return this.opening;
  }

  /** The catalog's header for `key`, as SI-2's hint only; a load uses `read`'s snapshot (SB-19). */
  lookup(key: StoreKey): StoreHeader | null {
    if (this.buildId === null) return null;
    const entry = this.catalog.get(storeFileName(key));
    return entry !== undefined && entry.header.buildId === this.buildId ? entry.header : null;
  }

  /**
   * One verified snapshot from one file read (SB-19), or a miss. A file that fails its magic, format, checksum, bounds
   * or key is deleted (SB-12); another build's is deleted as stale (SB-6); a file replaced since the catalog saw it is a
   * miss. With `owner`, a header naming another app session is deleted and a miss (SB-17).
   */
  async read(key: StoreKey, options: { owner?: string } = {}): Promise<StoreSnapshot | null> {
    if (this.buildId === null || !this.opened) return null;
    const name = storeFileName(key);
    const entry = this.catalog.get(name);
    if (entry === undefined || entry.header.buildId !== this.buildId) return null;
    const began = this.generation(key, entry.header.appSessionId);
    let raw: Buffer;
    let handle: FileHandle;
    try {
      handle = await open(join(this.dir, name), 'r');
    } catch {
      this.dropEntry(name, entry);
      return null;
    }
    try {
      const info = await handle.stat();
      if (info.ino !== entry.ino) {
        this.report({ kind: 'miss', reason: 'replaced' });
        return null;
      }
      raw = await handle.readFile();
    } catch {
      return null;
    } finally {
      await handle.close().catch(() => {});
    }
    const parsed = verify(raw, name);
    const fail = (cause: StoreDeleteCause) => {
      void this.removeFile(name, entry.ino, cause, raw.length);
      return null;
    };
    if (parsed === null) return fail('unreadable');
    if (parsed.header.buildId !== this.buildId) return fail('stale');
    if (options.owner !== undefined && parsed.header.appSessionId !== options.owner) return fail('owner');
    // a purge, rebind or remove that landed during the read answers for it (SB-17)
    if (this.catalog.get(name) === undefined || this.fenced(key.path, parsed.header.appSessionId, began)) return null;
    this.touch(name, entry);
    return parsed;
  }

  /** Resolves once everything queued so far has run (a read's deletion and recency touch are queued, not awaited). */
  settled(): Promise<void> {
    return this.tail.then(() => {});
  }

  /** The generation of `key` for `appSessionId`, read when the read that will produce a checkpoint begins (SB-17). */
  generation(key: StoreKey, appSessionId: string): number {
    // the latest move of either; any later move takes a larger tick, so it fences this generation
    return Math.max(this.pathMoves.get(key.path) ?? 0, this.appMoves.get(appSessionId) ?? 0);
  }

  /**
   * Queues a checkpoint's write: a temp file in the store, fsynced, the generation checked, then the rename (SB-13,
   * SB-17). A newer put for the key replaces a pending one; an equal E is not written again.
   */
  put(key: StoreKey, input: StoreHeaderInput, sections: readonly StoreSection[], generation: number): Promise<PutOutcome> {
    const early = this.buildId === null ? 'disabled' : this.stopped ? 'stopped' : this.opening === null ? 'unconfirmed' : this.fenced(key.path, input.appSessionId, generation) ? 'fence' : null;
    if (early !== null) return Promise.resolve(this.refused(early));
    const name = storeFileName(key);
    return new Promise<PutOutcome>((resolve) => {
      const previous = this.pending.get(name);
      this.pending.set(name, { key, input, sections, generation, resolve });
      if (previous !== undefined) previous.resolve(this.refused('superseded'));
      else void this.enqueue(() => this.writeNext(name));
    });
  }

  /** Deletes `key`'s checkpoint (SB-2, SB-10, SB-14: a load's failed check, drift or owner mismatch, a refusal). */
  remove(key: StoreKey, cause: StoreDeleteCause): Promise<void> {
    const name = storeFileName(key);
    this.catalog.delete(name);
    return this.enqueue(() => this.unlinkReported(name, cause));
  }

  /** The transcript left the listing (`FsService.forget`): its generations move, then every checkpoint of it goes. */
  purgeTranscript(path: string): Promise<void> {
    this.move(this.pathMoves, path);
    return this.purge((header) => header.key.path === path, 'left-listing');
  }

  /**
   * `session.forget` (SB-15): the app session's generations and those of its transcripts move, then every checkpoint
   * whose header names the app session, or whose transcript is one of `paths`, goes.
   */
  purgeAppSession(appSessionId: string, paths: readonly string[]): Promise<void> {
    this.move(this.appMoves, appSessionId);
    for (const path of paths) this.move(this.pathMoves, path);
    const bound = new Set(paths);
    return this.purge((header) => header.appSessionId === appSessionId || bound.has(header.key.path), 'forgotten');
  }

  /** The transcript was bound to another app session (SB-17): its generations move and every checkpoint of it, in every role, goes. */
  rebound(path: string): Promise<void> {
    this.move(this.pathMoves, path);
    return this.purge((header) => header.key.path === path, 'rebound');
  }

  /**
   * SB-14a: deletes checkpoints whose transcript is gone or replaced (by `identity`; null is gone), files another build
   * wrote or that cannot be read, and temp files a crash or an abandoned write left; then catalogs what remains and
   * applies the cap. Each file is judged by its fixed prefix and header; the checksum is a read's to verify.
   */
  sweep(identity: (path: string) => Promise<TranscriptIdentity | null> = statIdentity): Promise<void> {
    return this.enqueue(async () => {
      if (!this.opened) return;
      await this.scan(identity);
      await this.enforceCap(null);
    });
  }

  /**
   * Moves every generation, refuses what is pending, and gives a write under way `stopBoundMs` to finish its rename
   * (SB-13). Whatever is still running after that is abandoned: it meets the fence at its rename and removes its own temp
   * file, or the next start's sweep does.
   */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true; // fences every generation (`fenced`)
    for (const [name, job] of this.pending) {
      this.pending.delete(name);
      job.resolve(this.refused('stopped'));
    }
    let timer: NodeJS.Timeout | undefined;
    await Promise.race([this.tail, new Promise<void>((resolve) => (timer = setTimeout(resolve, this.stopBoundMs)))]);
    clearTimeout(timer);
  }

  private fenced(path: string, appSessionId: string, generation: number): boolean {
    return this.stopped || (this.pathMoves.get(path) ?? 0) > generation || (this.appMoves.get(appSessionId) ?? 0) > generation;
  }

  private move(moves: Map<string, number>, id: string): void {
    this.tick += 1;
    moves.set(id, this.tick);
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

  private async writeNext(name: string): Promise<void> {
    const job = this.pending.get(name);
    if (job === undefined) return; // refused by a stop or a purge while it waited
    this.pending.delete(name);
    job.resolve(await this.writeOne(name, job));
  }

  private async writeOne(name: string, { key, input, sections, generation }: Pending): Promise<PutOutcome> {
    const buildId = this.buildId!;
    if (this.stopped) return this.refused('stopped');
    if (!this.confirmed) return this.refused('unconfirmed');
    if (this.fenced(key.path, input.appSessionId, generation)) return this.refused('fence');
    const stored = this.catalog.get(name)?.header;
    if (stored !== undefined && stored.buildId === buildId && stored.end === input.end && stored.appSessionId === input.appSessionId && sameIdentity(stored.stat, input.stat)) return this.refused('unchanged');
    try {
      if ((await (this.options.freeBytes ?? freeBytesOf)(this.dir)) < this.floorBytes) return this.refused('floor');
      const header: StoreHeader = { format: STORE_FORMAT_VERSION, buildId, key, ...input, sections: sections.map((section) => ({ name: section.name, length: section.bytes.byteLength })) };
      const json = Buffer.from(JSON.stringify(header), 'utf8');
      const prefix = Buffer.alloc(PREFIX_BYTES);
      MAGIC.copy(prefix, 0);
      prefix.writeUInt32LE(STORE_FORMAT_VERSION, MAGIC.length);
      prefix.writeUInt32LE(json.length, MAGIC.length + 4);
      const hash = createHash('sha256').update(prefix).update(json);
      for (const section of sections) hash.update(section.bytes);
      const chunks = [prefix, json, ...sections.map((section) => section.bytes), hash.digest()];
      const bytes = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0);
      const file = join(this.dir, name);
      const started = performance.now();
      const written = await this.write(file, chunks, () => !this.fenced(key.path, input.appSessionId, generation));
      const writeMs = performance.now() - started;
      if (written === null) return this.refused('fence');
      const usedMs = this.now();
      await utimes(file, usedMs / 1000, usedMs / 1000).catch(() => {}); // recency in the file itself, so the cap survives a restart
      this.catalog.set(name, { header, bytes, ino: written.ino, usedMs });
      this.report({ kind: 'written', bytes, writeMs });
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
      if (this.catalog.get(name) === entry) await utimes(join(this.dir, name), usedMs / 1000, usedMs / 1000).catch(() => {});
    });
  }

  private dropEntry(name: string, entry: Entry): void {
    if (this.catalog.get(name) === entry) this.catalog.delete(name);
  }

  // Drops the matching entries now, so no lookup or read answers from them (SB-17), refuses matching pending writes, then
  // on the queue removes every matching file in the directory, the catalog's and any another engine host wrote since
  private purge(matches: (header: StoreHeader) => boolean, cause: StoreDeleteCause): Promise<void> {
    for (const [name, entry] of this.catalog) if (matches(entry.header)) this.catalog.delete(name);
    for (const [name, job] of this.pending) {
      if (!matches({ key: job.key, appSessionId: job.input.appSessionId } as StoreHeader)) continue;
      this.pending.delete(name);
      job.resolve(this.refused('fence'));
    }
    return this.enqueue(async () => {
      for (const name of await this.listed()) {
        if (!name.endsWith(SUFFIX)) continue;
        const prefix = await readPrefix(join(this.dir, name), name);
        if (prefix !== 'unreadable' && prefix !== null && matches(prefix.header)) await this.unlinkReported(name, cause, prefix.bytes);
      }
    });
  }

  // The directory read again: unreadable and (with a build identity) stale files deleted, and with `identity` the gone
  // and replaced ones and every temp file; the catalog rebuilt from what remains, keeping the recency it already had
  private async scan(identity: ((path: string) => Promise<TranscriptIdentity | null>) | null): Promise<void> {
    const seen = new Set<string>();
    for (const name of await this.listed()) {
      if (name.endsWith('.tmp')) {
        if (identity !== null && (await unlink(join(this.dir, name)).then(() => true, () => false))) this.report({ kind: 'temp-removed' });
        continue;
      }
      if (!name.endsWith(SUFFIX)) continue;
      const prefix = await readPrefix(join(this.dir, name), name);
      if (prefix === null) continue;
      if (prefix === 'unreadable') {
        await this.unlinkReported(name, 'unreadable');
        continue;
      }
      if (this.buildId !== null && (prefix.header.format !== STORE_FORMAT_VERSION || prefix.header.buildId !== this.buildId)) {
        await this.unlinkReported(name, 'stale', prefix.bytes);
        continue;
      }
      if (identity !== null) {
        const now = await identity(prefix.header.key.path).catch(() => undefined);
        if (now === undefined) continue; // could not tell: judged again by the next sweep
        if (now === null || !sameIdentity(now, prefix.header.stat)) {
          await this.unlinkReported(name, now === null ? 'gone' : 'replaced', prefix.bytes);
          continue;
        }
      }
      const known = this.catalog.get(name);
      seen.add(name);
      this.catalog.set(name, { header: prefix.header, bytes: prefix.bytes, ino: prefix.ino, usedMs: known?.ino === prefix.ino ? Math.max(known.usedMs, prefix.mtimeMs) : prefix.mtimeMs });
    }
    for (const name of this.catalog.keys()) if (!seen.has(name)) this.catalog.delete(name);
  }

  // SI-3's cap: least recently used out first; the file just written goes last
  private async enforceCap(justWritten: string | null): Promise<void> {
    let total = this.totalBytes;
    while (total > this.capBytes && this.catalog.size > 0) {
      let oldest: [string, Entry] | null = null;
      for (const pair of this.catalog) if (pair[0] !== justWritten && (oldest === null || pair[1].usedMs < oldest[1].usedMs)) oldest = pair;
      oldest ??= [justWritten!, this.catalog.get(justWritten!)!];
      this.catalog.delete(oldest[0]);
      await this.unlinkReported(oldest[0], 'cap', oldest[1].bytes);
      total -= oldest[1].bytes;
    }
  }

  private async removeFile(name: string, ino: number, cause: StoreDeleteCause, bytes: number): Promise<void> {
    const entry = this.catalog.get(name);
    if (entry?.ino === ino) this.catalog.delete(name);
    await this.enqueue(async () => {
      // only the file that failed, never one a later write renamed into its place
      const now = await lstat(join(this.dir, name)).catch(() => null);
      if (now?.ino === ino) await this.unlinkReported(name, cause, bytes);
    });
  }

  private async unlinkReported(name: string, cause: StoreDeleteCause, bytes?: number): Promise<void> {
    const file = join(this.dir, name);
    const size = bytes ?? (await lstat(file).then((info) => info.size, () => 0));
    if (await unlink(file).then(() => true, () => false)) this.report({ kind: 'deleted', cause, bytes: size });
  }

  private async listed(): Promise<string[]> {
    return readdir(this.dir).catch(() => []);
  }

  // SB-20: the mark read back, set if absent and read again, all under one bound; on a platform without Time Machine
  // there is nothing to confirm
  private async confirmExclusion(): Promise<boolean> {
    if ((this.options.platform ?? process.platform) !== 'darwin') return true;
    const exclusion = this.options.exclusion ?? darwinExclusion;
    const confirm = async () => {
      if (await exclusion.isExcluded(this.dir)) return true;
      await exclusion.exclude(this.dir);
      return exclusion.isExcluded(this.dir);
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

// The fixed prefix and the header of a file, for the catalog and the sweep: null when it is no longer there (or not a
// regular file we can open), 'unreadable' when its prefix, header or size fail
async function readPrefix(file: string, name: string): Promise<Prefix | null> {
  let handle: FileHandle;
  try {
    const info = await lstat(file);
    if (!info.isFile()) return 'unreadable';
    handle = await open(file, 'r');
  } catch {
    return null;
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
    isStr(header.appSessionId) &&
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
