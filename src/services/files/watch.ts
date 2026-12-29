// The watches behind `files.watch` (C8c execution document, Interfaces "The open-first boundary", `watch`): one
// non-recursive `fs.watch` per confirmed directory realpath, shared by every holder, a holder being one requesting
// window, one session and the path it asked for. `fs.watch` takes a path, not a descriptor (libuv's darwin backend is
// FSEvents, by path), so the service confirms the directory after installing the watcher, and this table confirms it
// again before forwarding every batch: `stat(real)` must still name the object whose `(dev, ino)` the install
// recorded. On a mismatch the batch is dropped unforwarded, the watcher closed, the entry removed, and each holder
// session told once with `invalidated`, so it re-lists and re-watches through the boundary.
// The watch is the fast path; under it every watched directory is listed every LIST_MS, each entry lstat'ed, and an
// entry added, removed or changed since the batches last saw it goes into a batch as its event would have: an event
// FSEvents delayed or dropped (an overloaded fseventsd loses some outright) costs one period. A listing counts only when
// `stat(real)` names the recorded identity both before and after its readdir; otherwise the watch is invalidated, as a
// batch's confirmation would. A directory that can no longer be listed, or can again, goes in as an event naming nothing.
import fs, { type FSWatcher } from 'node:fs';
import { basename, join, sep } from 'node:path';
import { LIST_MS } from '@shared/files/timing';
import { count } from '@shared/perf/load-probe'; // perf-under-load M0
import type { AppSessionId } from '@shared/graph/ids';
import type { FilesChanged } from '@shared/ipc/schema/files';
import type { FolderChanged } from '@shared/ipc/schema/folder';

type Change = Omit<FilesChanged, 'appSessionId'>;

export interface Identity {
  dev: bigint;
  ino: bigint;
}
export const sameIdentity = (a: Identity, b: Identity) => a.dev === b.dev && a.ino === b.ino;

// A holder of a watch: the requesting client (`ClientRef.id`), what it asked for (a session, or RW9 F1 a folder no
// session is in, by its id), and the path it named.
export interface Holder {
  owner: string;
  of: { session: AppSessionId } | { folder: string };
  path: string;
  /** RW9 F1, a folder's: whether it is still that folder, and its files still given. */
  stands?: () => Promise<boolean>;
}

export interface WatchTableOptions {
  emit(payload: FilesChanged): void;
  emitFolder(payload: FolderChanged): void;
  beforeBatch(real: string): Promise<void>; // the `before-batch` boundary point
  debounceMs?: number;
  maxWaitMs?: number;
  createdWithinMs?: number;
}

// C4's watcher's timing (src/services/git/watcher.ts): a 250 ms trailing debounce, capped at 1 s from the window's first
// event so a writer that never pauses cannot hold a batch off.
const DEBOUNCE_MS = 250;
const MAX_WAIT_MS = 1000;
const LIST_CONCURRENCY = 64; // the lstats a listing has out at once (the explicit listing's own bound); directories go one at a time
// A name whose birth time is this recent is reported `created`: long enough that one the listing finds a period late,
// its batch gathered, still is.
const CREATED_WITHIN_MS = LIST_MS + MAX_WAIT_MS;

interface Entry {
  real: string;
  identity: Identity;
  watcher: FSWatcher;
  holders: Map<string, Holder & { count: number }>;
  pending: Set<string>; // filenames since the last batch; '' for an event that named none
  timer: NodeJS.Timeout | null;
  windowStart: number | null;
  closed: boolean;
  listed: Map<string, string> | null; // each entry's stamp (stampOf) as a batch or the listing last saw it; null: none yet
  unlistable: boolean; // the last listing failed
  relisting: Set<string> | null; // while a listing runs, the names a batch classified meanwhile, whose stamps are newer
  baseline: Promise<void>; // the first listing, from adoption
}

// A watcher installed but not yet adopted: the service confirms the directory, then adopts it or closes it.
export interface Installation {
  adopt(holder: Holder): boolean; // false when the watch failed a confirmation before it was adopted
  // once adopted, the listing's baseline taken (a write after it is one the listing can see): whether the watch still
  // stands, since that listing invalidates a directory replaced meanwhile
  listed(): Promise<boolean>;
  close(): void;
}

const nameOf = (of: Holder['of']): string => ('session' in of ? `s ${of.session}` : `f ${of.folder}`);
const holderKey = ({ owner, of, path }: Holder) => `${owner}\u0000${nameOf(of)}\u0000${path}`;

export class WatchTable {
  private readonly entries = new Map<string, Entry>();
  private lister: NodeJS.Timeout | null = null; // while some entry is held
  private listing = false; // a period's listings under way
  private readonly debounceMs: number;
  private readonly maxWaitMs: number;
  private readonly createdWithinMs: number;

  constructor(private readonly options: WatchTableOptions) {
    this.debounceMs = options.debounceMs ?? DEBOUNCE_MS;
    this.maxWaitMs = options.maxWaitMs ?? MAX_WAIT_MS;
    this.createdWithinMs = options.createdWithinMs ?? CREATED_WITHIN_MS;
  }

  identityOf(real: string): Identity | null {
    return this.entries.get(real)?.identity ?? null;
  }

  // The confirmed realpaths being watched, for tests and diagnostics.
  watching(): string[] {
    return [...this.entries.keys()];
  }

  // Joins an existing entry for `real`; the caller has confirmed its own open names the entry's identity. Answers, once
  // the entry's listing baseline is taken, whether the watch still stands (Installation.listed).
  join(real: string, holder: Holder): Promise<boolean> {
    const entry = this.entries.get(real);
    if (!entry) throw new Error(`no watch for ${real}`);
    this.hold(entry, holder);
    return entry.baseline.then(() => !entry.closed);
  }

  // Installs a watcher on `real`, recording the identity the caller's descriptor confirmed. Events that arrive before
  // adoption are batched like any other; a batch with no holder forwards nothing.
  install(real: string, identity: Identity): Installation {
    const entry: Entry = { real, identity, watcher: undefined as unknown as FSWatcher, holders: new Map(), pending: new Set(), timer: null, windowStart: null, closed: false, listed: null, unlistable: false, relisting: null, baseline: Promise.resolve() };
    entry.watcher = fs.watch(real, { persistent: false }, (_event, filename) => this.onEvent(entry, filename));
    entry.watcher.on('error', () => this.invalidate(entry)); // the directory went away under the watcher, or its stream failed
    return {
      adopt: (holder) => {
        if (entry.closed) return false; // a batch confirmation or a watcher error invalidated it while the caller confirmed
        this.entries.set(real, entry);
        this.hold(entry, holder);
        entry.baseline = this.relist(entry);
        if (this.lister === null) {
          this.lister = setInterval(() => void this.relistAll(), LIST_MS);
          this.lister.unref();
        }
        return true;
      },
      listed: () => entry.baseline.then(() => !entry.closed),
      close: () => this.close(entry),
    };
  }

  // The stale entry for `real` gives way, as a failed batch confirmation would.
  invalidateReal(real: string): void {
    const entry = this.entries.get(real);
    if (entry) this.invalidate(entry);
  }

  // Removes one hold on the watch `holder` named; closes the watcher when none remains. Unknown holds are no-ops. The same
  // holder can hold two entries when its path's realpath moved between two watches; the hold on `real`, the entry the
  // path names now, goes first, else the first one found.
  unwatch(holder: Holder, real: string | null): void {
    const key = holderKey(holder);
    const named = real === null ? undefined : this.entries.get(real);
    for (const entry of named?.holders.has(key) ? [named] : this.entries.values()) {
      const held = entry.holders.get(key);
      if (!held) continue;
      if (--held.count === 0) entry.holders.delete(key);
      if (entry.holders.size === 0) this.close(entry);
      return;
    }
  }

  // Everything a client held: its page can no longer unwatch, and a reloaded page watches afresh.
  release(owner: string): void {
    for (const entry of [...this.entries.values()]) {
      for (const [key, held] of entry.holders) if (held.owner === owner) entry.holders.delete(key);
      if (entry.holders.size === 0) this.close(entry);
    }
  }

  dispose(): void {
    for (const entry of [...this.entries.values()]) this.close(entry);
  }

  private hold(entry: Entry, holder: Holder): void {
    const key = holderKey(holder);
    const held = entry.holders.get(key);
    if (held) held.count++;
    else entry.holders.set(key, { ...holder, count: 1 });
  }

  private onEvent(entry: Entry, filename: string | Buffer | null): void {
    if (entry.closed) return;
    const name = typeof filename === 'string' && filename !== '' && !filename.includes(sep) ? filename : '';
    entry.pending.add(name);
    const now = Date.now();
    entry.windowStart ??= now;
    if (entry.timer) clearTimeout(entry.timer);
    const wait = Math.max(0, Math.min(this.debounceMs, entry.windowStart + this.maxWaitMs - now));
    entry.timer = setTimeout(() => void this.fire(entry), wait);
  }

  // One LIST_MS period: the held directories listed one after another.
  private async relistAll(): Promise<void> {
    if (this.listing) return;
    this.listing = true;
    try {
      for (const entry of [...this.entries.values()]) await this.relist(entry);
    } finally {
      this.listing = false;
    }
  }

  // One directory's listing (one at a time): each entry whose stamp differs from what the batches and the last listing
  // saw goes into a batch. A name a batch classified while the listing ran keeps the batch's stamp. The first listing is
  // the baseline and names nothing; one that fails, or succeeds after one failed, is an event naming nothing.
  private async relist(entry: Entry): Promise<void> {
    if (entry.relisting !== null || entry.closed) return;
    const touched = (entry.relisting = new Set());
    try {
      const listed = await listingOf(entry.real, entry.identity);
      if (entry.closed) return;
      if (listed === 'moved') return this.invalidate(entry);
      const before = entry.listed;
      const recovered = entry.unlistable;
      entry.unlistable = listed === null;
      if (listed === null) {
        entry.listed = null;
        if (!recovered && before !== null) this.onEvent(entry, null);
        return;
      }
      entry.listed = listed;
      if (before === null) {
        if (recovered) this.onEvent(entry, null);
        return;
      }
      for (const name of touched) {
        const kept = before.get(name);
        if (kept === undefined) listed.delete(name);
        else listed.set(name, kept);
      }
      for (const name of new Set([...before.keys(), ...listed.keys()])) if (!touched.has(name) && before.get(name) !== listed.get(name)) this.onEvent(entry, name);
    } finally {
      entry.relisting = null;
    }
  }

  private async fire(entry: Entry): Promise<void> {
    entry.timer = null;
    entry.windowStart = null;
    const names = [...entry.pending];
    entry.pending.clear();
    await this.options.beforeBatch(entry.real);
    if (entry.closed) return;
    const confirmed = await fs.promises.stat(entry.real, { bigint: true }).then(
      (stat) => sameIdentity(stat, entry.identity),
      () => false,
    );
    if (entry.closed) return;
    if (!confirmed) {
      this.invalidate(entry);
      return;
    }
    const changes = (await Promise.all(names.map((name) => this.classify(entry, name)))).flat();
    if (entry.closed) return;
    await this.dropMoved(entry);
    if (entry.closed) return;
    for (const change of changes) this.tell(entry, change);
  }

  // RW9 F1: the watched directory is the one it was, and may stand in another folder by now, or in one whose files aren't
  // given any more: a folder's holder hears of nothing in it before that folder is found to stand. A session's, and
  // another folder's, on the same watch go on.
  private async dropMoved(entry: Entry): Promise<void> {
    const asked = [...entry.holders.values()].filter((held) => held.stands !== undefined);
    const stood = await Promise.all(asked.map((held) => held.stands!().catch(() => false)));
    if (entry.closed) return;
    const gone = new Set<string>();
    for (const [key, held] of entry.holders) {
      const at = asked.indexOf(held);
      if (at === -1 || stood[at]) continue;
      entry.holders.delete(key);
      if ('folder' in held.of) gone.add(held.of.folder);
    }
    if (entry.holders.size === 0) this.close(entry);
    for (const id of gone) this.options.emitFolder({ id, path: entry.real, kind: 'invalidated' });
  }

  // Classified by the full path the name gives under the directory: present, it is that child created or changed;
  // absent, that child removed. FSEvents names an event on the watched directory itself by the directory's own basename
  // (measured: a watch installed just after a write replays `change <basename>`), so an absent child bearing that name
  // may be either; both are reported, the child removed and the directory changed, so neither reading is lost.
  // What it lstat'ed is what the listing compares that name against from now on.
  private async classify(entry: Entry, name: string): Promise<Change[]> {
    const real = entry.real;
    if (name === '') return [{ path: real, kind: 'changed' }];
    const path = join(real, name);
    const stat = await fs.promises.lstat(path).catch(() => null);
    entry.relisting?.add(name);
    if (entry.listed !== null) {
      if (stat) entry.listed.set(name, stampOf(stat));
      else entry.listed.delete(name);
    }
    if (stat) return [{ path, kind: stat.birthtimeMs >= Date.now() - this.createdWithinMs ? 'created' : 'changed' }];
    return name === basename(real) ? [{ path, kind: 'removed' }, { path: real, kind: 'changed' }] : [{ path, kind: 'removed' }];
  }

  private invalidate(entry: Entry): void {
    if (entry.closed) return;
    this.close(entry);
    this.tell(entry, { path: entry.real, kind: 'invalidated' });
  }

  // Once per session and per folder that holds the watch, however many windows or paths hold it for it.
  private tell(entry: Entry, change: Change): void {
    for (const of of new Map([...entry.holders.values()].map((held) => [nameOf(held.of), held.of])).values()) {
      if ('session' in of) this.options.emit({ appSessionId: of.session, ...change });
      else this.options.emitFolder({ id: of.folder, ...change });
    }
  }

  private close(entry: Entry): void {
    if (entry.closed) return;
    entry.closed = true;
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = null;
    entry.watcher.close();
    if (this.entries.get(entry.real) === entry) this.entries.delete(entry.real);
    if (this.entries.size === 0 && this.lister !== null) {
      clearInterval(this.lister);
      this.lister = null;
    }
  }
}

// An entry as its inode, size, mtime and ctime: a write in place (ctime too, which no writer can set back), a
// replacement under the same name and a removal each change it.
function stampOf(stat: fs.Stats): string {
  return `${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
}

// A directory's entries by name, each stamped (one unlinked since the readdir is left out); null when it cannot be
// listed; `moved` when `real` names another object than `identity` before or after the readdir, so the names are not
// the watched directory's.
async function listingOf(real: string, identity: Identity): Promise<Map<string, string> | null | 'moved'> {
  const named = () => fs.promises.stat(real, { bigint: true }).then((stat) => sameIdentity(stat, identity), () => null);
  let names: string[];
  try {
    if ((await named()) !== true) return 'moved';
    count('files.list'); // perf-under-load M0: directories listed, at the readdir
    names = await fs.promises.readdir(real);
    if ((await named()) !== true) return 'moved';
  } catch {
    return null;
  }
  const listed = new Map<string, string>();
  for (let at = 0; at < names.length; at += LIST_CONCURRENCY) {
    const slice = names.slice(at, at + LIST_CONCURRENCY);
    const stamps = await Promise.all(slice.map((name) => fs.promises.lstat(join(real, name)).then(stampOf, () => null)));
    slice.forEach((name, i) => stamps[i] !== null && listed.set(name, stamps[i]));
  }
  return listed;
}
