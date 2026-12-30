// The stored transcript index (docs/doperpowers/specs/2026-12-19-stored-index-design.md). A checkpoint
// is the fold just before end-of-read decisions, not a sleeping follow (SB-1). The store adds the header,
// section table and checksum; only the fold crosses this boundary (SB-3, SB-12).
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import { count } from '@shared/perf/counters';
import type { BackfillContext } from './backfill';
import type { FileStat, FollowerFacts, FollowerState, RewindState } from './chain-follower';
import { CheckpointFormatError, CheckpointReader, CheckpointWriter } from './checkpoint-bytes';
import { prefixEnd, type PrefixDigest } from './prefix-digest';
import { RowTable, UuidKeys } from './row-columns';
import { TranscriptIndex, type TranscriptIndexOptions } from './transcript-index';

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
  prior: Map<number, Int32Array>;
  onChain: Set<MessageUuid>;
  leaf: MessageUuid | null;
  emitted: Set<MessageUuid>;
  rewind: RewindState;
  groups: number;
  facts: FollowerFacts;
  titles: Pick<FollowerFacts, 'customTitle' | 'aiTitle'>;
  continued: SessionId | null;
  diverged: Set<SessionId>;
  skippedLines: number;
  gap: FollowerState['gap'];
  unrootedAt: number;
}

export interface DeliveryState {
  deliveryCounts: Uint8Array<ArrayBuffer>;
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

export type StoreFailure = 'missing' | 'replaced' | 'shrunk' | 'short' | 'mismatch' | 'error';

export interface LoadReport {
  cause: 'fast' | 'checked';
  checkMs: number;
  checkBytes: number;
  suffixMs: number;
  suffixBytes: number; // forward bytes; excludes ancestors re-read by offset
  prefixRowBytes: number; // updated as the first window is read
}

// Strip the one injected dependency and flatten every map/set, including the nested ones (SB-3).
// No reviver or special key in a record: the transcript may itself contain any JSON.
function plainContext(ctx: FoldCheckpoint['context']) {
  const { round, ring, arrivals, ...rest } = ctx;
  return {
    ...rest,
    seenToolUses: [...ctx.seenToolUses], pendingAgents: [...ctx.pendingAgents],
    notificationSources: [...ctx.notificationSources], notificationTools: [...ctx.notificationTools],
    bridgeRows: [...ctx.bridgeRows], round: { message: round.message, open: [...round.open] },
    ring: ring && { record: ring.record, parents: [...ring.parents] },
    arrivals: { tasks: [...arrivals.tasks], handedBack: [...arrivals.handedBack], handbacks: [...arrivals.handbacks], fire: arrivals.fire },
  };
}

function readContext(r: CheckpointReader): FoldCheckpoint['context'] {
  const ctx = r.json<ReturnType<typeof plainContext>>();
  const { arrivals, ring, round } = ctx;
  return {
    ...ctx,
    seenToolUses: new Map(ctx.seenToolUses), pendingAgents: new Set(ctx.pendingAgents),
    notificationSources: new Set(ctx.notificationSources), notificationTools: new Set(ctx.notificationTools),
    bridgeRows: new Map(ctx.bridgeRows), round: { message: round.message, open: new Set(round.open) },
    ring: ring && { record: ring.record, parents: new Map(ring.parents) },
    arrivals: { tasks: new Map(arrivals.tasks), handedBack: new Set(arrivals.handedBack), handbacks: new Set(arrivals.handbacks), fire: arrivals.fire },
  };
}

function writeResolver(w: CheckpointWriter, fold: FoldCheckpoint): void {
  const { keys, core, context, delivery } = fold;
  // The chain and emitted set can be as long as the file. Store their numbers, not another copy of every uuid.
  w.varint(core.chain.length);
  for (const uuid of core.chain) w.varint(keys.find(uuid));
  w.varint(core.emitted.size);
  for (const uuid of core.emitted) w.varint(keys.find(uuid));
  w.varint(core.prior.size);
  for (const [root, segment] of core.prior) {
    w.varint(root);
    w.i32s(segment);
  }
  w.json({
    leaf: core.leaf, rewind: core.rewind, groups: core.groups, facts: core.facts, titles: core.titles, continued: core.continued,
    diverged: [...core.diverged], skippedLines: core.skippedLines, gap: core.gap, unrootedAt: core.unrootedAt,
  });
  w.json(plainContext(context));
  w.bytes(delivery.deliveryCounts, Math.min(keys.size, delivery.deliveryCounts.length));
  w.json([...delivery.manyDeliveries]);
  w.json([...delivery.deliveries]);
  w.bool(delivery.startedDelivered);
}

function readResolver(r: CheckpointReader, rows: RowTable): Pick<FoldCheckpoint, 'core' | 'context' | 'delivery'> {
  const numbers = new Map<number, MessageUuid>();
  const uuid = () => {
    const key = r.varint();
    if (key >= rows.keys.size || !rows.has(key)) throw new CheckpointFormatError('unknown resolver row');
    const known = numbers.get(key);
    if (known !== undefined) return known;
    const member = rows.keys.uuidOf(key);
    numbers.set(key, member);
    return member;
  };
  const chain: MessageUuid[] = [];
  for (let left = r.varint(); left > 0; left--) chain.push(uuid());
  const emitted = new Set<MessageUuid>();
  for (let left = r.varint(); left > 0; left--) emitted.add(uuid());
  const prior = new Map<number, Int32Array>();
  for (let left = r.varint(); left > 0; left--) {
    const root = r.varint();
    const segment = r.i32s();
    if (!rows.has(root) || prior.has(root) || !segment.length || segment.some(id => !rows.has(id))) throw new CheckpointFormatError('unknown compacted row');
    prior.set(root, segment);
  }
  const state = r.json<Omit<ResolverState, 'prior' | 'chain' | 'onChain' | 'emitted' | 'diverged'> & { diverged: SessionId[] }>();
  const core = { ...state, chain, prior, onChain: new Set(chain), emitted, diverged: new Set(state.diverged) };
  const context = readContext(r);
  const delivery = {
    deliveryCounts: r.bytes(),
    manyDeliveries: new Map(r.json<[number, number][]>()),
    deliveries: new Map(r.json<[string, number][]>()),
    startedDelivered: r.bool(),
  };
  return { core, context, delivery };
}

export function encodeCheckpoint(fold: FoldCheckpoint): CheckpointSection[] {
  const section = (name: string, write: (w: CheckpointWriter) => void) => {
    const w = new CheckpointWriter();
    write(w);
    return { name, bytes: w.finish() };
  };
  return [
    section('keys', (w) => fold.keys.writeState(w)),
    section('rows', (w) => fold.rows.writeState(w)),
    section('index', (w) => fold.index.writeState(w)),
    section('resolver', (w) => writeResolver(w, fold)),
  ];
}

export function decodeCheckpoint(header: CheckpointHeader, sections: readonly CheckpointSection[], options: TranscriptIndexOptions = {}): FoldCheckpoint {
  const { end, stat, digest, counts } = header;
  if (prefixEnd(digest) !== end || end > stat.size || sections.length !== 4) throw new CheckpointFormatError('fold bounds');
  const read = <T>(name: string, decode: (r: CheckpointReader) => T): T => {
    const section = sections.find((s) => s.name === name);
    if (!section) throw new CheckpointFormatError('missing ' + name);
    const r = new CheckpointReader(section.bytes);
    const result = decode(r);
    r.end();
    return result;
  };
  const keys = read('keys', (r) => UuidKeys.readState(r));
  const rows = read('rows', (r) => RowTable.readState(r, keys));
  const index = read('index', (r) => TranscriptIndex.readState(r, { ...options, keys }));
  if (counts.rows !== rows.size || counts.occurrences !== index.occurrences || index.lost !== 0) throw new CheckpointFormatError('fold counts');
  return { end, stat, digest, counts, keys, rows, index, ...read('resolver', (r) => readResolver(r, rows)) };
}
