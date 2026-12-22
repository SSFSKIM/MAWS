// The service's side of the stored index (2026-12-19-stored-index-design.md). A producer belongs to a
// first read, not to a particular Follow instance: read-again carries its fence, never its restored state.
import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { count, lineEntry, probing, sessionTag } from '@shared/perf/counters';
import type { IndexStore, StoreDeleteCause, StoreKey, StoreReport, StoreRole } from '../store/index-store';
import type { FileReader } from './chain-follower';
import { decodeCheckpoint, type CheckpointResult, type FoldCheckpoint, type LoadReport } from './fold-checkpoint';
import { sameStat } from './prefix-digest';

// B-17: only fixed categories, never an exception's text or the name of a file.
export function reportStore(report: StoreReport): void {
  switch (report.kind) {
    case 'written': count('fs.store.written', 1, report.bytes); break;
    case 'refused': count('fs.store.put.' + report.reason); break;
    case 'deleted': count('fs.store.deleted.' + report.cause, 1, report.bytes); break;
    case 'miss': count('fs.store.miss.' + report.reason); break;
    case 'temp-removed': count('fs.store.tempRemoved'); break;
    default:
      count('fs.store.' + report.kind);
      console.error('[fs] transcript index: ' + report.kind);
  }
}

// A launch reads only the requested file. Neither the catalog nor exclusion blocks a read; safety
// bounds apply to that file's own directory checks and I/O, not to the tail's head start (SI-2).
const STORE_READ_WAIT_MS = 500;

async function bounded<T>(read: Promise<T>): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([read, new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), STORE_READ_WAIT_MS)))]);
  } finally {
    clearTimeout(timer);
  }
}

export interface Producer {
  hintIno?: number;
  unavailable?: boolean;
  key: StoreKey;
  owner: AppSessionId;
  generation: number;
  at: number;
  started: number;
}

export class StoredIndex {
  private readonly paths = new Map<string, string>(); // last real path, even after the file went
  private enabled = true;

  constructor(readonly store: IndexStore, private readonly log: (line: string) => void, readonly minBytes?: number) {}

  get active(): boolean {
    return this.enabled && !this.store.eraseOnly;
  }

  // SB-5, SB-17: before even the tail decision, which may itself wait for a stat. The snapshot is
  // read later, never here: no restored fold is held during the head start.
  async begin(path: string, sessionId: SessionId, owner: AppSessionId, role: StoreRole): Promise<Producer | undefined> {
    if (!this.active) return;
    const at = Date.now();
    const started = performance.now();
    const generation = this.store.beginRead();
    // A name lost since the listing can still have a checkpoint. Let the queued check see it gone
    // and take SB-18's missing path, rather than silently orphaning the last copy.
    // One deadline covers both the file and its parent fallback. A stalled lookup leaves the ordinary
    // lexical-path follow alone: neither load nor write under an unverified alias (SB-5).
    const resolved = await bounded(realpath(path).catch(() => this.lastPath(path)));
    if (resolved === undefined) {
      count('fs.store.realpathTimeout');
      return;
    }
    this.paths.set(path, resolved);
    const key = { path: resolved, sessionId, role, agentId: null, parentToolUseId: null };
    return { at, started, key, owner, generation };
  }

  async fast(producer: Producer, reader: FileReader): Promise<boolean> {
    const hint = await bounded(this.store.hint(producer.key, producer.owner));
    if (hint === undefined) producer.unavailable = true;
    if (!hint) return false;
    producer.hintIno = hint.ino;
    const stat = await bounded(reader.stat().catch(() => null));
    return !!stat && sameStat(stat, hint.stat);
  }

  async load(producer: Producer): Promise<FoldCheckpoint | undefined> {
    const { key, owner, generation } = producer;
    if (producer.unavailable || !this.enabled || this.store.generation(key, owner) > generation) return;
    const snapshot = await bounded(this.store.read(key, { owner, ino: producer.hintIno }));
    if (!snapshot) return;
    try {
      return decodeCheckpoint(snapshot.header, snapshot.sections);
    } catch {
      count('fs.store.miss.bad');
      this.remove(producer, 'unreadable');
      return;
    }
  }

  // SI-5: where a cold open of this follow would start parsing, 0 with no checkpoint it could load. The catalog's word, so
  // a hint: the open that follows checks the file itself.
  storedEnd({ key, owner }: Producer): number {
    const header = this.active ? this.store.lookup(key) : null;
    return header?.appSessionId === owner ? header.end : 0;
  }

  checkpoint(producer: Producer, result: CheckpointResult): void {
    if (result.kind === 'refused') {
      if (result.reasons.some((why) => ['reload', 'lost', 'short', 'interrupted', 'absent'].includes(why))) this.remove(producer, 'refusal');
      return;
    }
    if (result.kind !== 'checkpoint' || !this.enabled) return;
    const { key, owner, generation } = producer;
    const { stat, end, digest, counts, sections, encodeMs } = result;
    void this.store.put(key, { appSessionId: owner, stat, end, digest, counts }, sections, generation).then((outcome) => {
      if (outcome.kind !== 'written') return;
      count('fs.store.encodeMs', encodeMs);
      count('fs.store.writeMs', outcome.writeMs);
      if (probing()) lineEntry('storeWrites', { session: sessionTag(owner), role: key.role, at: Date.now(), encodeMs, writeMs: outcome.writeMs, bytes: outcome.bytes });
    });
  }

  // §8: onLoad precedes the first window. Its report accumulates prefix row reads through the actual commit.
  usable(producer: Producer, report: LoadReport, bytesRead: number, usable: 'prime' | 'window' | 'answer'): void {
    count('fs.index.wake.load');
    count('fs.store.load.' + report.cause);
    if (probing()) lineEntry('wakes', { session: sessionTag(producer.owner), role: producer.key.role, at: producer.at, ms: performance.now() - producer.started, kind: 'load', usable, bytesRead, ...report });
  }

  remove(producer: Producer, cause: StoreDeleteCause): void {
    void this.store.remove(producer.key, cause).catch(() => this.eraseFailed());
  }

  // The listing names paths lexically. If a file we never opened has vanished, its parent can still
  // resolve a symlink in the config home. A prior read's name wins even when that too has gone.
  private async lastPath(path: string): Promise<string> {
    return this.paths.get(path) ?? join(await realpath(dirname(path)).catch(() => dirname(path)), basename(path));
  }

  private erasedPath(path: string): string | Promise<string> {
    return this.paths.get(path) ?? realpath(path).catch(() => this.lastPath(path));
  }

  bound(owners: ReadonlyMap<string, string>): void {
    void this.store.open(); // even a bind before the first listing must look through the catalog
    void this.store.rebound(owners).catch(() => this.eraseFailed());
  }

  purge(path: string | undefined, sessionId?: SessionId): void {
    const resolved = path === undefined ? undefined : this.erasedPath(path);
    if (path !== undefined) this.paths.delete(path);
    void this.store.purgeTranscript(resolved, sessionId).catch(() => this.eraseFailed());
  }

  forget(owner: AppSessionId, paths: string[], sessions: SessionId[]): Promise<void> {
    return this.store.purgeAppSession(owner, paths.map((path) => this.erasedPath(path)), sessions);
  }

  private eraseFailed(): void {
    count('fs.store.eraseFailed');
    this.log('[fs] transcript index: incomplete erase');
  }

  // A probe-only seam. Off means no new checkpoint or load, not a suspension of privacy work.
  async switch(enabled: boolean): Promise<void> {
    this.enabled = enabled;
    await this.store.settled();
    lineEntry('storeSwitches', { at: Date.now(), enabled });
  }
}
