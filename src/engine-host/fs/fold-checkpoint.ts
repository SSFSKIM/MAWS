// The stored transcript index (docs/doperpowers/specs/2026-12-19-stored-index-design.md). A checkpoint
// is the fold just before end-of-read decisions, not a sleeping follow (SB-1). The store adds the header,
// section table and checksum; only the fold crosses this boundary (SB-3, SB-12).
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { count } from '@shared/perf/counters';
import type { BackfillContext } from './backfill';
import type { FileStat, FollowerFacts, FollowerState, RewindState } from './chain-follower';
import type { PrefixDigest } from './prefix-digest';
import type { RowTable, UuidKeys } from './row-columns';
import type { TranscriptIndex } from './transcript-index';

export const STORE_MIN_BYTES = 4 * 1024 * 1024;

export type CheckpointRefusal =
  | 'task' | 'short' | 'interrupted' | 'absent' | 'reload' | 'refold' | 'held' | 'holder' | 'owedReload'
  | 'deferred' | 'lost' | 'service' | 'indexless' | 'shadow' | 'oracle' | 'tail' | 'agent' | 'small' | 'encode';

export interface CheckpointHeader {
  end: number;
  stat: FileStat;
  digest: PrefixDigest;
  counts: Record<string, number>;
}

export type CheckpointSection = { name: string; bytes: Buffer };
export type CheckpointResult =
  | { kind: 'refused'; reasons: CheckpointRefusal[] }
  | { kind: 'unchanged' }
  | (CheckpointHeader & { kind: 'checkpoint'; sections: CheckpointSection[]; encodeMs: number });

export interface CheckpointOptions {
  report(result: CheckpointResult): void;
  minBytes?: number; // Acceptance 1: small transcripts, in memory
  oracle?: boolean; // test support's log, not an indexless recovery
}

// SB-16: the end flags cannot tell a clean pass from one that stranded a row, or one that later
// reconciled. Remember each cause once even if the first read never gets to its end.
export class CheckpointPass {
  readonly reasons = new Set<CheckpointRefusal>();
  stat: FileStat | null = null;

  refuse(reason: CheckpointRefusal): void {
    if (this.reasons.has(reason)) return;
    this.reasons.add(reason);
    count('fs.store.refused.' + reason);
  }
}

export interface ResolverState {
  chain: MessageUuid[];
  onChain: Set<MessageUuid>;
  leaf: MessageUuid | null;
  emitted: Set<MessageUuid>;
  rewind: RewindState;
  groups: number;
  facts: FollowerFacts;
  continued: SessionId | null;
  diverged: Set<SessionId>;
  skippedLines: number;
  gap: FollowerState['gap'];
  unrootedAt: number;
}

export interface DeliveryState {
  deliveryCounts: Uint8Array;
  manyDeliveries: Map<number, number>;
  deliveries: Map<string, number>;
  startedDelivered: boolean;
}

// Decoding owns the arrays and tables. A single follow takes them over and continues to append to them.
export interface FoldCheckpoint extends CheckpointHeader {
  keys: UuidKeys;
  rows: RowTable;
  index: TranscriptIndex;
  core: ResolverState;
  context: Omit<BackfillContext, 'subagents'>;
  delivery: DeliveryState;
}
