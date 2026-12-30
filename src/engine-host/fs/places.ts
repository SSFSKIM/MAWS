// A short lease on one reading per transcript. Borrow a current follow if there is one;
// otherwise make a quiet, unregistered index. Never subscribe, hold a stream or pin a window.
// A reload reconciles the live stream, not the file's order: start cold in that case.
import type { HistoryFindAnswer, HistoryAnswer } from '@shared/graph/history-place';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { ClientRef } from '@shared/ipc/client';
import type { StorePaths } from './paths';
import { ResultBodies, resultPage } from './result';
import type { HistoryFindInput, HistoryWindowInput, ResultRead, ResultAnswer } from '@shared/ipc/schema/history';
import { lineFingerprint, type FileReader, type FileStat } from './chain-follower';
import { QuietFollow, type Follow, type FollowOptions } from './follow';
import { HistoryBranch } from './history-branch';
import { placeFind } from './place-find';
import { placeWindow } from './place-window';
import { sameFile, sameStat } from './prefix-digest';

interface Transcript {
  conversation: SessionId;
  appSessionId: AppSessionId | null;
  path: string;
  open(): FileReader;
  live?: Follow;
  options: Pick<FollowOptions, 'sessionId' | 'appSessionId' | 'agent' | 'holders' | 'cache' | 'subagents' | 'runs'>;
}

type Lease = {
  follow: Follow;
  owned: boolean;
  branch?: HistoryBranch;
  tail?: { end: number; hash: number };
  used: number;
  timer?: NodeJS.Timeout;
  waiting: Set<() => void>;
};

const reading = (share = 0) => ({ is: 'reading', share } as const);
const cleaned = { is: 'gone', why: 'cleaned' } as const;
const stale = { is: 'stale' } as const;
const unavailable = { is: 'unavailable' } as const;
const grows = (old: FileStat, now: FileStat) => sameStat(old, now) || (sameFile(old, now) && now.size > old.size);

// A rewrite in place that grew can look exactly like an append to stat. Check a bounded
// overlap at the former end as well, including when all the requested events are cached.
async function tailHash(reader: FileReader, end: number) {
  const size = Math.min(4096, end);
  const bytes = await reader.read(end - size, size);
  return bytes.length === size ? lineFingerprint(bytes) : -1;
}

export class Places {
  private readonly leases = new Map<string, Lease>();
  private readonly bodies = new ResultBodies();
  private stopped = false;

  constructor(private readonly releaseMs: number) {}

  stop(): void {
    this.stopped = true;
    for (const [key, lease] of this.leases) this.drop(key, lease);
  }

  private drop(key: string, lease: Lease): void {
    if (this.leases.get(key) !== lease) return;
    this.leases.delete(key);
    if (lease.branch) this.bodies.drop(lease.branch.mark);
    for (const wake of lease.waiting) wake();
    clearTimeout(lease.timer);
    if (lease.owned) lease.follow.stop();
  }

  private start(file: Transcript, stat: FileStat, from: HistoryWindowInput['from'] | HistoryFindInput['from']): Lease {
    const { live } = file;
    const now = live?.forPlaces?.follower.foldedFile;
    const borrow = live && live.rest === 'awake' && now && sameStat(now, stat);
    const placesOnly = 'around' in from ? { message: from.around.message } : {};
    const follow = borrow ? live : new QuietFollow({ ...file.options, index: true, placesOnly, reader: file.open(), emit: () => true });
    const lease: Lease = { follow, owned: !borrow, used: 0, waiting: new Set() };
    const ready = () => { for (const wake of lease.waiting) wake(); };
    void follow.started.then(ready, ready);
    return lease;
  }

  // The client backs off after “reading”. Give a quick cold read a chance
  // to answer this ask; a stalled one must not retain any departed waiters.
  private async wait(lease: Lease, client?: ClientRef): Promise<boolean> {
    let wake!: () => void;
    const promise = new Promise<void>(resolve => { wake = resolve; });
    let gone = false;
    lease.waiting.add(wake);
    const timer = setTimeout(wake, 250);
    const off = client?.onGone(() => { gone = true; wake(); });
    await promise;
    off?.();
    clearTimeout(timer);
    lease.waiting.delete(wake);
    return !gone;
  }

  window(ask: HistoryWindowInput, file: Transcript, client?: ClientRef): Promise<HistoryAnswer> {
    return this.read(ask, file, client, async (source, branch, reader) => {
      const result = await placeWindow(source, branch, ask, file.conversation, file.appSessionId, reader);
      return Buffer.byteLength(JSON.stringify(result)) <= ask.maxBytes ? result : unavailable;
    });
  }

  find(ask: HistoryFindInput, file: Transcript, deadline = performance.now() + 150, client?: ClientRef): Promise<HistoryFindAnswer> {
    return this.read(ask, file, client, (source, branch, reader, waited) => placeFind(source, branch, ask, file.conversation, reader, deadline + waited));
  }

  result(ask: HistoryWindowInput, file: Transcript, read: ResultRead, paths: StorePaths, transcript: string, client?: ClientRef): Promise<ResultAnswer> {
    return this.read(ask, file, client, (source, branch) => resultPage(source, branch, read, paths, transcript, this.bodies));
  }

  private async read<T extends HistoryAnswer | HistoryFindAnswer | ResultAnswer>(
    ask: HistoryWindowInput | HistoryFindInput, file: Transcript, client: ClientRef | undefined,
    run: (source: NonNullable<Follow['forPlaces']>, branch: HistoryBranch, reader: FileReader, waited: number) => Promise<T>,
  ): Promise<T | Exclude<HistoryAnswer, { is: 'window' }>> {
    // One physical child can serve two readings across a move. Its events are stamped
    // with the conversation the reader was admitted to, so its lease must be as well.
    const key = JSON.stringify([file.conversation, file.path]);
    const reader = file.open();
    const stat = await reader.stat();
    if (this.stopped) return unavailable;
    let lease = this.leases.get(key);
    if (!stat) {
      if (lease) this.drop(key, lease);
      return cleaned;
    }
    if ('branch' in ask.from && lease?.branch?.mark !== ask.from.branch) return stale;
    if (!lease) {
      lease = this.start(file, stat, ask.from);
      this.leases.set(key, lease);
    }
    const { follow } = lease;
    clearTimeout(lease.timer);
    lease.used++;
    const restart = () => {
      this.drop(key, lease);
      return 'branch' in ask.from ? stale : reading();
    };
    try {
      let waited = 0;
      if (follow.state === 'backfilling') {
        const began = performance.now();
        if (!await this.wait(lease, client) || this.stopped || this.leases.get(key) !== lease) return stale;
        waited = performance.now() - began; // waiting is not Find's scanning budget
      }
      if (follow.state === 'error') {
        this.drop(key, lease);
        return unavailable;
      }
      if (follow.state === 'backfilling') return reading(Math.min(1, follow.bytesRead / Math.max(1, stat.size)));
      let source = follow.forPlaces;
      const old = source?.follower.foldedFile;
      if (!source || !old || !grows(old, stat)) return restart();
      const tail = lease.tail;
      if (tail && tail.end < stat.size && await tailHash(reader, tail.end) !== tail.hash) {
        if (!lease.owned) void source.follower.invalidate(source.follower.epoch);
        return restart();
      }
      if (old.size !== stat.size) {
        if (follow.rest !== 'awake') await follow.wake();
        else await follow.poke();
        source = follow.forPlaces;
        if (!source || (source.follower.foldedFile?.size ?? -1) < stat.size) return restart();
      }
      if (!tail || tail.end !== stat.size) {
        const hash = await tailHash(reader, stat.size);
        if (hash < 0) return restart();
        lease.tail = { end: stat.size, hash };
      }
      if (!lease.branch?.extend()) {
        if (lease.branch) this.bodies.drop(lease.branch.mark);
        lease.branch = new HistoryBranch(source);
      }
      const branch = lease.branch;
      if ('branch' in ask.from && ask.from.branch !== branch.mark) return stale;
      const result = await run(source, branch, reader, waited);
      const after = await reader.stat();
      if (this.stopped || this.leases.get(key) !== lease) return stale;
      if (!after) return cleaned;
      if (!grows(stat, after) || !follow.forPlaces || lease.branch !== branch || !branch.extend()) return restart();
      return result;
    } finally {
      lease.used--;
      if (!lease.used && this.leases.get(key) === lease) lease.timer = setTimeout(() => this.drop(key, lease), this.releaseMs).unref();
    }
  }
}
