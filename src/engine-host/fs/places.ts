// A short lease on one reading per transcript. Borrow a current follow if there is one;
// otherwise make a quiet, unregistered index. Never subscribe, hold a stream or pin a window.
// A reload reconciles the live stream, not the file's order: start cold in that case.
import type { HistoryAnswer } from '@shared/graph/history-place';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import type { StorePaths } from './paths';
import { ResultBodies, resultPage } from './result';
import type { HistoryWindowInput, ResultRead, ResultAnswer } from '@shared/ipc/schema/history';
import { lineFingerprint, type FileReader, type FileStat } from './chain-follower';
import { QuietFollow, type Follow, type FollowOptions } from './follow';
import { HistoryBranch } from './history-branch';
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
    clearTimeout(lease.timer);
    if (lease.owned) lease.follow.stop();
  }

  private start(file: Transcript, stat: FileStat, from: HistoryWindowInput['from']): Lease {
    const { live } = file;
    const now = live?.forPlaces?.follower.foldedFile;
    const borrow = live && live.rest === 'awake' && now && sameStat(now, stat);
    const placesOnly = 'around' in from ? { message: from.around.message } : {};
    const follow = borrow ? live : new QuietFollow({ ...file.options, index: true, placesOnly, reader: file.open(), emit: () => true });
    return { follow, owned: !borrow, used: 0 };
  }

  window(ask: HistoryWindowInput, file: Transcript): Promise<HistoryAnswer>;
  window(ask: HistoryWindowInput, file: Transcript, result: { read: ResultRead; paths: StorePaths; transcript: string }): Promise<ResultAnswer>;
  async window(ask: HistoryWindowInput, file: Transcript, resultOf?: { read: ResultRead; paths: StorePaths; transcript: string }): Promise<HistoryAnswer | ResultAnswer> {
    // One physical child file may serve two readings across a continuation. Each follow stamps
    // its events with the conversation it was opened for.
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
      const result = resultOf ? await resultPage(source, branch, resultOf.read, resultOf.paths, resultOf.transcript, this.bodies)
        : await placeWindow(source, branch, ask, file.conversation, file.appSessionId);
      const after = await reader.stat();
      if (this.stopped || this.leases.get(key) !== lease) return stale;
      if (!after) return cleaned;
      if (!grows(stat, after) || !follow.forPlaces || lease.branch !== branch || !branch.extend()) return restart();
      return resultOf || Buffer.byteLength(JSON.stringify(result)) <= ask.maxBytes ? result : unavailable;
    } finally {
      lease.used--;
      if (!lease.used && this.leases.get(key) === lease) lease.timer = setTimeout(() => this.drop(key, lease), this.releaseMs).unref();
    }
  }
}
