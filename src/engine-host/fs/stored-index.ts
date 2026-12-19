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

export interface Producer {
  key: StoreKey;
  owner: AppSessionId;
  generation: number;
  at: number;
  started: number;
}

export class StoredIndex {
  private readonly paths = new Map<string, string>(); // last real path, even after the file went
  private readonly pending = new Map<string, Promise<void>>(); // deletions still resolving the listing's lexical path
  private enabled = true;

  constructor(readonly store: IndexStore, private readonly log: (line: string) => void, readonly minBytes?: number) {}

  // SB-5, SB-17: before even the tail decision, which may itself wait for a stat. The snapshot is
  // read later, never here: no restored fold is held during the head start.
  async begin(path: string, sessionId: SessionId, owner: AppSessionId, role: StoreRole): Promise<Producer | undefined> {
    if (!this.enabled) return;
    const at = Date.now();
    const started = performance.now();
    const generation = this.store.beginRead();
    const change = this.pending.get(path);
    if (change) await change; // a displacement this host had never read may still be resolving its real name
    // A name lost since the listing can still have a checkpoint. Let the queued check see it gone
    // and take SB-18's missing path, rather than silently orphaning the last copy.
    const resolved = await realpath(path).catch(() => this.lastPath(path));
    this.paths.set(path, resolved);
    const key = { path: resolved, sessionId, role, agentId: null, parentToolUseId: null };
    return { at, started, key, owner, generation };
  }

  async fast(producer: Producer, reader: FileReader): Promise<boolean> {
    await this.store.open();
    const hint = this.store.lookup(producer.key);
    if (hint === null || hint.appSessionId !== producer.owner) return false;
    const stat = await reader.stat().catch(() => null);
    return stat !== null && sameStat(stat, hint.stat);
  }

  async load(producer: Producer): Promise<FoldCheckpoint | undefined> {
    const { key, owner, generation } = producer;
    await this.store.open();
    if (!this.enabled || this.store.generation(key, owner) > generation) return;
    const snapshot = await this.store.read(key, { owner });
    if (snapshot === null) return;
    try {
      return decodeCheckpoint(snapshot.header, snapshot.sections);
    } catch {
      count('fs.store.miss.bad');
      this.remove(producer, 'unreadable');
      return;
    }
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

  purge(path: string, rebound: boolean): void {
    const resolved = this.erasedPath(path);
    if (!rebound) this.paths.delete(path);
    const fence = (name: string) => {
      void (rebound ? this.store.rebound(name) : this.store.purgeTranscript(name)).catch(() => this.eraseFailed());
    };
    if (typeof resolved === 'string') return fence(resolved); // a producer exists: move the generation synchronously
    const before = this.pending.get(path);
    const change = Promise.all([before, resolved]).then(([, name]) => fence(name)).finally(() => {
      if (this.pending.get(path) === change) this.pending.delete(path);
    });
    this.pending.set(path, change);
  }

  // A bind or scan waits for its path resolutions, not for disk erases queued behind the fences.
  async fenced(): Promise<void> {
    if (this.pending.size > 0) await Promise.all(this.pending.values());
  }

  async forget(owner: AppSessionId, paths: string[]): Promise<void> {
    const names = paths.map((path) => this.erasedPath(path));
    const resolved = names.every((name) => typeof name === 'string') ? names : await Promise.all(names);
    await this.store.purgeAppSession(owner, resolved);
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
