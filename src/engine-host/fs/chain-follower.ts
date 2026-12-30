// The chain follower (C4 execution document, "Chain follower and backfill"): one per transcript file, it keeps the
// transcript the model sees (root → leaf through `parentUuid`) as lines are appended, and turns the records that join
// the chain into X1 events through the backfill mapping. The tailer keeps a read cursor at the end of what it has read
// plus the trailing partial line; every poke reads `[offset, size)` once. Oversized partials retain only their start
// offset until a newline arrives, then re-read that one complete record for parsing. Rewinds arrive as `last-prompt {rewound: true}` anchors that cut the chain at
// once; the engine then continues from an attachment the cut removed, which the announced `rewind` state recognises.
// An unexplained cut changes conversation history, without proving who wrote it. If contested (W7: a
// foreign process holds it now) and the branch would replace records MAWS wrote with another writer's, in which case
// MAWS's branch stays in view and the other is held back until the holder exits and the follower re-folds. Every
// method is serialised behind one promise chain, so a watcher event, a reconcile tick and a follow request never
// interleave.
import type { SessionEvent } from '@shared/graph/events';
import type { AgentId, EventId, MessageUuid, ParentToolUseId, SessionId } from '@shared/graph/ids';
import { isRingDropRecord } from '@shared/maws/sheet-ring'; // the question sheet's C5 (F39)
import { branchName } from '@shared/sessions/branch';
import type { TranscriptSummary } from '@shared/wire/store';
import { TranscriptRecordSchema, type TranscriptRecord } from '@shared/wire/transcript';
import { crc32 } from 'node:zlib';
import { checkPrefix, PrefixHasher, sameFile, sameStat } from './prefix-digest';
import { CheckpointPass, encodeCheckpoint, STORE_MIN_BYTES, type CheckpointOptions, type CheckpointResult, type FoldCheckpoint, type LoadReport, type StoreFailure } from './fold-checkpoint';
import type { TranscriptIndex } from './transcript-index';
import { continuedSuccessor } from './summarize';
import { arrayBytes, bufferBytes, mapBytes, objectBytes, roughBytes, setBytes, WORD } from './index-footprint';
import { NO_KEY, ROW_DIAGNOSTIC, ROW_ENDS_TURN, ROW_HUMAN_PROMPT, ROW_LOCAL_CAVEAT, ROW_LOCAL_COMMAND, ROW_NO_RESPONSE, ROW_OPENS_TURN, ROW_OWN, ROW_PROGRESS, ROW_SIDECHAIN, ROW_STARTS_TURN, ROW_TOOL_RESULT, RowTable, TYPE_ASSISTANT, TYPE_ATTACHMENT, TYPE_USER, UuidKeys, type Skeleton } from './row-columns';
import { createBackfillContext, endedByExit, eventBase, recordToEvents, isTaskNotification, isHumanPrompt, isNoResponseMarker, localCommandKind, opensTurn, singleText, startsTurn, type BackfillContext, type SubagentLookup } from './backfill';

// A row as the resolver keeps it (the transcript index's spec, M2b): in columns (row-columns.ts), read by its key number;
// `Skeleton` is a row's fields materialised, for a snapshot's and a test's view
export type { Skeleton } from './row-columns';

/** The fingerprint a row records of its line's bytes (B-8): CRC-32, over the whole line, leading NULs included. */
export const lineFingerprint = (lineBytes: Uint8Array): number => crc32(lineBytes);

/**
 * Where the transcript index learns of each delivered event (the index's spec, Design §2): the event as it was sent,
 * and for one a row's mapping made, the row's uuid, its delivery count (`g`, 0 for an event whose id names no delivery:
 * the session's start) and the record the mapping read, its line's parse. Null for an event no row made (K-4).
 */
export interface DeliveryOrigin {
  uuid: MessageUuid;
  g: number;
  record: TranscriptRecord | null;
}
export interface DeliveryRecorder {
  add(event: SessionEvent, origin: DeliveryOrigin | null): void;
  endBatch(): void; // one delivery's events are all told: what it held of their records goes
  // B-9: a reload swapped the rows; `same(uuid)` says whether the fresh read holds a row with the bytes the old one had.
  // Told before the reload delivers anything.
  reloaded?(same: (uuid: MessageUuid) => boolean): void;
}

/** Where a row's line is in the file, and what its bytes were when first read (B-8): what a page reads it again by. */
export type RowPlace = Pick<Skeleton, 'offset' | 'length' | 'fingerprint'>;

/** What a follower holds besides what it delivered, for the index's report (B-16): its rows, and the rest of its state. */
export interface ResolverFootprint {
  rows: number;
  rowBytes: number;
  resolverBytes: number;
}

export type RewindState =
  | null // no anchor outstanding
  | { phase: 'unanchored'; leafUuid: MessageUuid; prefillText: string | null; anchorOffset: number } // anchor seen, its leafUuid not on the chain; waits for the branch
  | { phase: 'announced'; leafUuid: MessageUuid; targetMessageUuid: MessageUuid | null; prefillText: string | null; anchorOffset: number }; // chain cut and boundary.rewind emitted; awaiting the continuation

export interface FollowerState {
  path: string;
  ino: number | null;
  offset: number; // read cursor: the byte position up to which the file has been read
  partial: Buffer; // the bytes of [offset - partial.length, offset): everything after the last '\n' read so far
  skeletons: Map<MessageUuid, Skeleton>; // every uuid-bearing record, chain or not; payloads are not retained
  chain: MessageUuid[]; // root → leaf
  leaf: MessageUuid | null;
  emitted: Set<MessageUuid>; // delivered chain records plus silently retained local history; real cuts remove them
  rewind: RewindState;
  skippedLines: number;
  gap: { parentUuid: string; childUuid: string } | null;
}

// Board 940 (§4): what a transcript read so far says of where its conversation went. `successor`: the session its last
// word names (a counting `continued-in` row with no conversation row after it), or null. `diverged`: each successor a
// counting row named that a conversation row then followed: the session ran again on its own past that edge, so that
// successor's running is no longer its conversation's (a later move's successor still may be).
export interface LastWord {
  successor: SessionId | null;
  diverged: ReadonlySet<SessionId>;
}

export type FollowState = 'backfilling' | 'following' | 'reloading' | 'stopped' | 'error';
export type FollowerFacts = Partial<Pick<TranscriptSummary, 'customTitle' | 'aiTitle' | 'relocatedCwd' | 'gitBranch' | 'engineVersion' | 'leafUuid' | 'lastRecordAt'>>;

export type FollowerEvent =
  | { t: 'events'; events: SessionEvent[] } // in chain order, batched
  | { t: 'facts'; facts: FollowerFacts }
  | { t: 'state'; state: FollowState; chainLength: number; leafUuid: MessageUuid | null; gap: FollowerState['gap']; skippedLines: number; message: string | null };

// SB-8: one fstat, with the timestamps at the filesystem's precision (not rounded through a JS number).
export interface FileStat {
  dev: number;
  ino: number;
  size: number;
  birthtimeNs: string;
  mtimeNs: string;
  ctimeNs: string;
}

export interface FileReader {
  readonly path?: string;
  stat(): Promise<FileStat | null>; // null: the file does not exist (yet)
  read(offset: number, length: number): Promise<Buffer>;
}

export interface ChainFollowerOptions {
  digest?: PrefixHasher; // SB-7: only the sealed bytes of the first pass
  checkpoint?: CheckpointOptions & { index(): TranscriptIndex | null; shadow: boolean; service(): boolean };
  resume?: FoldCheckpoint;
  storeFailed?: (cause: StoreFailure) => void;
  onLoad?: (report: LoadReport) => void;
  subagents?: SubagentLookup; // the sidecar metas the backfill consults for `Agent` tool uses
  // The live holders of this transcript's session now (the registry's live records naming it). Absent: none, so the
  // terminal-rewind reading is decided by the transcript's shape alone.
  holders?: () => number;
  // W7: whether a foreign process holds the session now (charter §4.3 as amended 2026-10-01). While it does, a sibling
  // branch another writer starts does not displace records MAWS wrote; absent, never.
  pinned?: () => boolean;
  // Board 940 (§4): whether the conversation is run now, so no exit is supplied: asked with what this transcript says of
  // where it went (`LastWord`). Absent, `holders` decides (a live holder runs it).
  runs?: (word: LastWord) => boolean;
  isOwnRecord?: (record: TranscriptRecord) => boolean; // holder-backed writer attribution; absent, no ownership evidence
  // Where reading starts: a line's first byte (absent, the file's). A tail-first read (tail-first.ts) maps the transcript
  // from there, every offset and every id derived from one still the file's own, so its events carry the ids the read
  // from the start gives them.
  startAt?: number;
  // The transcript index (its spec, M1a): told of every event delivered, in delivery order, with the record each row's
  // events were mapped from. Absent, no record outlives its mapping.
  index?: DeliveryRecorder;
  // The transcript index (its spec, M2): `false` keeps no list of what was delivered (`materialized()` answers nothing),
  // for a follow that holds the index and no log. Absent, the list is kept, as every follow kept it before the index.
  keepDelivered?: boolean;
  // The transcript index (its spec, §7 and §10): told after each reload that reconciled outside a wake, with its cause,
  // how long its fresh read took and how many bytes it read, so the diagnostics name it a rebuild with that cause. A wake's
  // own reloads are named by its report (`woke`).
  reloaded?: (reload: ReloadReport) => void;
  // The transcript index (its spec, §6 and §10): what each wake did, told once it is done and the follow awake
  woke?: (report: WakeReport & { ms: number }) => void;
  // The transcript index (its spec, §6; IX-29): the agent listing brought up to date (the service's), waited on before a
  // drain maps a row after a sleep, and before a load maps its suffix (SB-4); null when nothing waits
  listing?: () => Promise<void> | null;
  // The transcript index (its spec, M2b): the numbering of the rows' uuids, shared with the index that records this
  // follower's deliveries (TranscriptIndexOptions.keys), so a uuid is held once. Absent, the follower's own.
  keys?: UuidKeys;
}

/**
 * Why a reload read the file again (the transcript index's spec, §7 and §10): another inode (`replaced`), smaller than
 * the read cursor (`shrunk`), a page whose rows failed B-8 with the epoch unmoved (`changed`: a row rewritten in place,
 * or the page's own read cut short or answered by another file), the follower's own catch-up read cut short or
 * answered by another file (`interrupted`), or a held branch folded in (`refold`).
 */
export type ReloadCause = 'replaced' | 'shrunk' | 'changed' | 'interrupted' | 'refold';
export interface ReloadReport {
  cause: ReloadCause;
  ms: number;
  bytesRead: number;
}

/**
 * What a wake did (the transcript index's spec, §6 and §10): `hit`, the file had not changed and nothing was read;
 * `caught-up`, only appended bytes were read; `rebuild`, a reload (with its cause); `absent`, no file was there;
 * `failed`, its sync did not complete (an error, cause null, or every attempt cut short, cause `interrupted`), so it
 * read nothing it can be said to be ready from. `bytesRead`, what the wake's syncs read of the file.
 */
export interface WakeReport {
  kind: 'hit' | 'caught-up' | 'rebuild' | 'absent' | 'failed';
  cause: ReloadCause | null;
  bytesRead: number;
}

// A sync's end (`syncHere`): `failed`, it threw (the follower reports `error`)
type SyncOutcome = 'complete' | 'interrupted' | 'absent' | 'stopped' | 'failed';
export type SyncRecord = { seq: number; outcome: SyncOutcome };

/** A holder change told to a follow (K-10), made as the call it was, in the order told and never merged (IX-14). */
export type OwedCall = 'poke' | 'refold';

/**
 * A follow with an index at rest (the transcript index's spec, Design §6): `awake` (reading, following or reloading as its
 * state says), `dormant` (released, its index kept, poked by nothing, what it is told owed), `waking` (a request or a
 * show took it; its wake's drain is queued or running).
 */
export type FollowRest = 'awake' | 'dormant' | 'waking';

// What an entry point told the follower, kept in the order told until a drain takes it (IX-29): a poke (one sync, merged
// with any other of the drain), a holder change, or a sleep, which closes the drain that takes it
type Told = { t: 'look' } | { t: 'call'; call: OwedCall } | { t: 'sleep'; confirm: () => boolean; slept: () => void };

const PAGE_BYTES = 1024 * 1024;
const MAX_PARTIAL_BYTES = 8 * 1024 * 1024;
const BATCH_SIZE = 500;
const SYNC_ATTEMPTS = 3; // stat-then-read attempts per start or poke when reads meet a replaced or shrunk file
const NEWLINE = 0x0a;

// Non-uuid record types the engine writes that carry nothing for the graph (SPEC 35.5).
const KNOWN_SILENT_TYPES = new Set([
  'last-prompt', 'custom-title', 'ai-title', 'relocated', 'queue-operation', 'mode', 'permission-mode', 'atis-latch',
  'file-history-snapshot', 'file-history-delta', 'cost-state', 'summary', 'tag', 'history-suppression', 'ended-by-model',
  'continued-in', 'attribution-snapshot', 'fork-context-ref', 'observer-ref', 'worktree-state', 'pr-link', 'agent-setting',
  'agent-name', 'bridge-session', // a teammate's display name (SPEC 35 AgentNameRecord); remote-control bridge bookkeeping
  'api-request-shape', 'api-request-blob', 'api-request', // P5 E312: the request-replay records 2.1.312 writes per model request
  'tools-used', // P5 E312: the tool registry's names, stamped once per file and registry generation
  'api-request-route', // P5 E337: the provider and credential kind a session's model requests went by (2.1.337)
  'data-flow-records', 'data-flow-incomplete', 'derived-from', // P5 E337: the data-flow bookkeeping and lineage (2.1.325)
]);

interface Produced {
  source: MessageUuid | null; // the record the event derives from; null for anchor-, branch- and line-derived events
  key: number; // the source's key number (UuidKeys), NO_KEY with no source
  group: number; // one `emit` call: the events of one record mapped once; a re-delivery is a new group
  event: SessionEvent;
  record?: TranscriptRecord; // the source's parse, kept until delivery only for an index (`keepRecord`)
}

// The per-file state and its line dispatch. A reload builds a fresh core over the rewritten file and the follower
// reconciles the two, which is why the state lives apart from the follower's delivery bookkeeping.
class FollowerCore {
  ino: number | null = null;
  offset: number;
  partial: Buffer = Buffer.alloc(0);
  private deferredLine: number | null = null; // oversized unsealed line: keep its offset, not its bytes
  readonly rows: RowTable; // every uuid-bearing record, chain or not, in columns; payloads are not retained
  chain: MessageUuid[] = [];
  onChain = new Set<MessageUuid>();
  leaf: MessageUuid | null = null;
  private leafKey = NO_KEY; // the leaf's key number, beside it (`setLeaf`)
  readonly emitted = new Set<MessageUuid>();
  readonly prior = new Map<number, Int32Array>(); // compaction root → the branch just before it (row numbers)
  cuts = 0; // X9: even a cut with no boundary (an anchor before a reply) changes the reading
  rewind: RewindState = null;
  skippedLines = 0;
  gap: FollowerState['gap'] = null;
  out: Produced[] = [];
  facts: FollowerFacts = {};
  // Unlike the facts delta, these survive a flush. A listing may describe a
  // successor; an ended window asks for the titles of this file alone.
  titles: Pick<FollowerFacts, 'customTitle' | 'aiTitle'> = {};
  groups = 0;
  // 2026-11-24, tail-first: the byte position of the last record the read could not root (its branch walk met a parent
  // it never read, or an anchor named a leaf it never read): -1 when none. A read from the file's start roots everything
  // its file holds; a tail's first record is always one.
  unrootedAt = -1;
  interrupted = false; // a by-offset re-read met another file: this core's picture of the file is incomplete
  held = false; // W7: a sibling branch is being held back while the session is contested (its notice went out once)
  // Board 940 (§4): the successor of the last counting `continued-in` row read while no conversation row has followed
  // it, and each successor whose row one did follow (`LastWord`)
  continued: SessionId | null = null;
  readonly diverged = new Set<SessionId>();
  // The transcript index (its spec, M1a): whether a row's events carry its record to delivery, where the index encodes
  // them. Null: none do. A reload's fresh run keeps only those of records not delivered before, which are the only ones
  // it can deliver (`ChainFollower.reload`).
  keepRecord: ((uuid: MessageUuid) => boolean) | null = null;

  constructor(
    private readonly reader: FileReader,
    readonly ctx: BackfillContext,
    keys: UuidKeys, // the follower's, shared by every reading it makes (a reload's fresh core too)
    private readonly holders: () => number = () => 0,
    private readonly pinned: () => boolean = () => false,
    private readonly isOwnRecord: (record: TranscriptRecord) => boolean = () => false,
    readonly startAt = 0,
    resume?: FoldCheckpoint,
  ) {
    this.offset = resume?.end ?? startAt;
    this.rows = resume?.rows ?? new RowTable(keys);
    if (resume) {
      this.ino = resume.stat.ino;
      const state = resume.core;
      this.chain = state.chain;
      this.onChain = state.onChain;
      this.setLeaf(state.leaf, this.row(state.leaf));
      this.emitted = state.emitted;
      this.prior = state.prior;
      this.rewind = state.rewind;
      this.groups = state.groups;
      this.facts = state.facts;
      this.titles = state.titles;
      this.continued = state.continued;
      this.diverged = state.diverged;
      this.skippedLines = state.skippedLines;
      this.gap = state.gap;
      this.unrootedAt = state.unrootedAt;
    }
  }

  // The row's key number when this reading holds a row for `uuid`, else NO_KEY
  row(uuid: MessageUuid | null): number {
    return this.rows.find(uuid);
  }

  // SB-7: the open line is not part of the fold; a deferred line is refused (SB-2).
  get sealedEnd(): number | null {
    return this.deferredLine === null ? this.offset - this.partial.length : null;
  }

  // Whether this reading holds a row for `uuid` with the ROW_ flag `flag` (a missing row has none)
  rowIs(uuid: MessageUuid | null, flag: number): boolean {
    const id = this.rows.find(uuid);
    return id !== NO_KEY && this.rows.flag(id, flag);
  }

  // Whether this reading holds a row for `uuid` of the record type numbered `code` (row-columns.ts TYPE_)
  private typeIs(uuid: MessageUuid | null, code: number): boolean {
    const id = this.rows.find(uuid);
    return id !== NO_KEY && this.rows.typeCode(id) === code;
  }

  private setLeaf(uuid: MessageUuid | null, key: number): void {
    this.leaf = uuid;
    this.leafKey = key;
  }

  // One chunk read at the cursor: dispatch every complete line, keep the remainder, advance the cursor.
  async consume(chunk: Buffer, digest?: PrefixHasher): Promise<void> {
    const buf = this.partial.length === 0 ? chunk : Buffer.concat([this.partial, chunk]);
    const base = this.offset - this.partial.length;
    let lineStart = 0;
    let hashFrom = 0;
    for (;;) {
      const newline = buf.indexOf(NEWLINE, lineStart);
      if (newline === -1) break;
      if (this.deferredLine !== null) {
        // Only a sealed record is materialised. Retained tail memory stays bounded even if a writer never seals it;
        // parsing a complete record costs O(record size), not O(file size), and never discards valid large documents.
        const length = base + newline - this.deferredLine;
        const line = await this.reader.read(this.deferredLine, length);
        if (line.length !== length) {
          this.interrupted = true;
          return;
        }
        await this.dispatchLine(line, this.deferredLine);
        // The parser already re-read the sealed oversized line. Hash that copy, then its newline and
        // the remaining sealed lines from this page. The open line never enters the digest (SB-7).
        digest?.update(line);
        hashFrom = newline;
        this.deferredLine = null;
      } else {
        await this.dispatchLine(buf.subarray(lineStart, newline), base + lineStart);
      }
      lineStart = newline + 1;
    }
    this.offset += chunk.length;
    if (this.deferredLine !== null) return;
    if (lineStart > hashFrom) digest?.update(buf.subarray(hashFrom, lineStart));
    this.partial = Buffer.from(buf.subarray(lineStart));
    if (this.partial.length > MAX_PARTIAL_BYTES) {
      this.deferredLine = this.offset - this.partial.length;
      this.partial = Buffer.alloc(0);
    }
  }

  private async dispatchLine(lineBytes: Buffer, offset: number): Promise<void> {
    const record = parseLine(lineBytes);
    if (record === null) {
      if (lineBytes.length > 0) this.skippedLines += 1;
      return;
    }
    if (typeof record.uuid !== 'string') {
      this.handleAnonymous(record, offset);
      return;
    }
    if (this.continued !== null) {
      // board 940: a conversation row past the row
      this.diverged.add(this.continued);
      this.continued = null;
    }
    const uuid = record.uuid as MessageUuid;
    const rows = this.rows;
    const keys = rows.keys;
    const id = keys.intern(uuid);
    if (rows.has(id)) return; // the engine's dedup-transcript rule: a uuid is written once
    const message = record.message as { id?: unknown; content?: unknown } | null | undefined;
    const humanPrompt = isHumanPrompt(record);
    const parent = typeof record.parentUuid === 'string' ? keys.intern(record.parentUuid) : NO_KEY;
    const local = localCommandKind(record);
    const isProgress = record.type === 'progress';
    const timestamp = typeof record.timestamp === 'string' ? record.timestamp : null;
    let flags = 0;
    if (record.type === 'user' && Array.isArray(message?.content) && message.content.some((block: unknown) => typeof block === 'object' && block !== null && 'type' in block && block.type === 'tool_result')) flags |= ROW_TOOL_RESULT;
    if (record.isSidechain === true) flags |= ROW_SIDECHAIN;
    if (record.type === 'assistant' && record.isApiErrorMessage === true) flags |= ROW_DIAGNOSTIC;
    if (humanPrompt) flags |= ROW_HUMAN_PROMPT;
    if (isNoResponseMarker(record)) flags |= ROW_NO_RESPONSE;
    if (local === 'caveat') flags |= ROW_LOCAL_CAVEAT;
    // UX wave U3: a command a terminal wrote as a `system` row is its echo now (backfill's `localCommandKind`), and as
    // engine-written local history as when it read as an output, under no caveat
    if (local === 'caveat' || local === 'output'
      || (local === 'echo' && (record.type === 'system' || (parent !== NO_KEY && rows.has(parent) && rows.flag(parent, ROW_LOCAL_CAVEAT))))
      || (record.type === 'user' && singleText(record) === '/compact')) flags |= ROW_LOCAL_COMMAND;
    if (isProgress) flags |= ROW_PROGRESS;
    if (startsTurn(record)) flags |= ROW_STARTS_TURN;
    if (opensTurn(record)) flags |= ROW_OPENS_TURN; // E7
    if (record.type === 'system' && record.subtype === 'turn_duration') flags |= ROW_ENDS_TURN;
    if (this.isOwnRecord(record)) flags |= ROW_OWN;
    rows.add(id, {
      parent,
      type: record.type,
      messageId: record.type === 'assistant' && typeof message?.id === 'string' ? message.id : null,
      sourceToolAssistant: record.type === 'user' && typeof record.sourceToolAssistantUUID === 'string' ? keys.intern(record.sourceToolAssistantUUID) : NO_KEY,
      agentId: typeof record.agentId === 'string' ? record.agentId : null,
      flags,
      delivery: humanPrompt || record.isCompactSummary === true || (record.type === 'system' && record.subtype === 'compact_boundary') ? null
        : record.type === 'attachment' || record.type === 'system' || isTaskNotification(record) ? 'interleave'
        : (record.type === 'user' && record.isMeta === true) || (record.type === 'assistant' && record.isApiErrorMessage === true) ? 'tail' : null,
      timestamp,
      offset,
      length: lineBytes.length,
      fingerprint: lineFingerprint(lineBytes),
    });
    if (typeof record.gitBranch === 'string') this.facts.gitBranch = branchName(record.gitBranch); // W9 (H2): HEAD is no branch
    if (typeof record.version === 'string') this.facts.engineVersion = record.version;
    if (timestamp !== null && !isRingDropRecord(record)) this.facts.lastRecordAt = timestamp; // the question sheet's C5 (F39): a dropped ring is no activity
    if (isProgress) return; // never the leaf, no event; a child naming it as parent walks through it
    await this.handleRecord(record, uuid, id);
  }

  private handleAnonymous(record: TranscriptRecord, offset: number): void {
    switch (record.type) {
      case 'last-prompt':
        this.handleAnchor(record, offset);
        return;
      case 'custom-title':
        if (typeof record.customTitle === 'string') this.titles.customTitle = this.facts.customTitle = record.customTitle === '' ? null : record.customTitle;
        return;
      case 'ai-title':
        if (typeof record.aiTitle === 'string') this.titles.aiTitle = this.facts.aiTitle = record.aiTitle;
        return;
      case 'relocated':
        if (typeof record.relocatedCwd === 'string') this.facts.relocatedCwd = record.relocatedCwd;
        return;
      case 'continued-in': {
        // board 940 (§4): it draws nothing; kept as the transcript's word on where its conversation went
        const successor = continuedSuccessor(record, this.ctx.sessionId);
        if (successor !== null) {
          this.continued = successor;
          this.diverged.delete(successor); // the latest word on an edge stands
        }
        return;
      }
      default:
        if (KNOWN_SILENT_TYPES.has(record.type)) return;
        this.produce(null, { ...eventBase(this.ctx, `line:${offset}`), kind: 'frame.unknown', frameType: `transcript:${record.type}`, subtype: null });
    }
  }

  private handleAnchor(record: TranscriptRecord, offset: number): void {
    const leafUuid = typeof record.leafUuid === 'string' ? (record.leafUuid as MessageUuid) : null;
    if (leafUuid === null) return;
    this.facts.leafUuid = leafUuid;
    if (record.rewound !== true) return;
    if (this.row(leafUuid) === NO_KEY) this.unrootedAt = Math.max(this.unrootedAt, offset);
    // Board ticket 740: no text. The anchor's `lastPrompt` is the session's latest prompt when the rewind was made, not the
    // rewound message (p5-o3-rewind-resume-post: T3 cut, the anchor reads T4; often it is empty), trimmed and on one line;
    // the window reads the rewound message's own row from the branch the rewind hid
    const prefillText = null;
    if (!this.onChain.has(leafUuid)) {
      this.rewind = { phase: 'unanchored', leafUuid, prefillText, anchorOffset: offset };
      return;
    }
    if (leafUuid === this.leaf) {
      this.rewind = null;
      return;
    }
    // Cut: the chain members after leafUuid leave the chain now, before the continuation arrives.
    this.cuts++;
    const segment = this.chain.splice(this.chain.indexOf(leafUuid) + 1);
    for (const uuid of segment) {
      this.onChain.delete(uuid);
      this.emitted.delete(uuid);
    }
    this.setLeaf(leafUuid, this.row(leafUuid));
    const targetMessageUuid = segment.find((uuid) => this.typeIs(uuid, TYPE_USER)) ?? null;
    if (targetMessageUuid !== null) {
      // A cut segment with no user record is attachments only, invisible to consumers: no boundary.
      this.invalidateHiddenLocalHistory(segment);
      this.produce(null, { ...eventBase(this.ctx, `anchor:${offset}`), kind: 'boundary.rewind', targetMessageUuid, precedingAssistantUuid: leafUuid, prefillText });
    }
    this.rewind = { phase: 'announced', leafUuid, targetMessageUuid, prefillText, anchorOffset: offset };
  }

  // `id`, the record's key number (its row in this reading); its parent and every row it reaches are read by number
  private async handleRecord(record: TranscriptRecord, uuid: MessageUuid, id: number): Promise<void> {
    const rows = this.rows;
    const parent = this.throughProgress(rows.parentOf(id));
    if (parent === this.leafKey) {
      const group = parent === NO_KEY ? NO_KEY : this.responseGroup(parent);
      if (group !== NO_KEY && rows.delivery(id) !== null && this.sameScope(id, group)) rows.setOwner(id, group);
      this.extend(record, uuid, id);
      return;
    }
    if (this.rewind?.phase === 'announced') {
      const walked = this.walkToAnnouncedLeaf(parent, rows.keys.find(this.rewind.leafUuid));
      if (walked !== null) {
        await this.rejoin(walked, record, uuid, id);
        return;
      }
    }
    if (parent === NO_KEY && this.chain.length > 0 && record.type === 'system' && record.subtype === 'compact_boundary') {
      // The compaction boundary is written with `parentUuid: null` (SPEC 35.5.13): the chain restarts at it, the
      // history before it stays delivered, and the boundary.compaction event carries `logicalParentUuid`.
      this.restart(record, uuid, id);
      return;
    }
    await this.branch(record, uuid, id, parent);
  }

  private extend(record: TranscriptRecord, uuid: MessageUuid, id: number): void {
    this.chain.push(uuid);
    this.onChain.add(uuid);
    this.setLeaf(uuid, id);
    this.emit(record, uuid, id);
    this.rewind = null;
  }

  // Rewind continuation: the walked records rejoin (mapped again, though attachments carry nothing), then this record.
  private async rejoin(walked: MessageUuid[], record: TranscriptRecord, uuid: MessageUuid, id: number): Promise<void> {
    for (const member of walked) {
      this.chain.push(member);
      this.onChain.add(member);
      if (!this.emitted.has(member)) await this.reemit(member);
      else if (this.rowIs(member, ROW_LOCAL_COMMAND)) await this.reemit(member, false);
    }
    this.extend(record, uuid, id);
  }

  private restart(record: TranscriptRecord, uuid: MessageUuid, id: number): void {
    const prior = new Int32Array(this.chain.length);
    this.prior.set(id, prior);
    let i = 0;
    for (const member of this.chain) {
      prior[i++] = this.row(member);
      this.emitted.delete(member);
    }
    this.chain = [];
    this.onChain = new Set();
    this.gap = null;
    this.extend(record, uuid, id);
  }

  // Branch: walk this record's ancestry through the rows; the walk is the new chain (C1's gap rule: stop at a
  // missing parent, report, never bridge). The old chain's members not on it are retracted.
  private async branch(record: TranscriptRecord, uuid: MessageUuid, id: number, parentKey: number): Promise<void> {
    const rows = this.rows;
    const keys = rows.keys;
    const parent = parentKey === NO_KEY ? null : keys.uuidOf(parentKey);
    let newChain: MessageUuid[] = [uuid];
    const visited = new Set<number>([id]);
    let gap: FollowerState['gap'] = null;
    let child: MessageUuid = uuid;
    let current = parentKey;
    while (current !== NO_KEY) {
      const known = rows.has(current);
      if (!known || visited.has(current)) {
        gap = { parentUuid: keys.uuidOf(current), childUuid: child };
        if (!known) this.unrootedAt = Math.max(this.unrootedAt, rows.offsetOf(id));
        break;
      }
      const ancestor = keys.uuidOf(current);
      if (this.onChain.has(ancestor)) {
        // The adopted prefix can contain recovered parallel results outside raw parentUuid ancestry. Keep it;
        // a fork still removes every member after this ancestor, recovered records included.
        newChain = newChain.concat(this.chain.slice(0, this.chain.indexOf(ancestor) + 1).reverse());
        gap = this.gap;
        break;
      }
      visited.add(current);
      if (!rows.flag(current, ROW_PROGRESS)) newChain.push(ancestor);
      child = ancestor;
      current = rows.parentOf(current);
    }
    newChain.reverse();
    const newSet = new Set(newChain);
    const removed = this.chain.filter((member) => !newSet.has(member));
    // Attachments can be leaf siblings of the next tool result, not another writer's branch. An attachment-only
    // removal swaps silently, even when MAWS wrote the attachments: neither W7 nor the rewind heuristic reads it.
    const leafSibling = removed.length > 0 && removed.every((member) => this.typeIs(member, TYPE_ATTACHMENT));
    // FX6: split assistants share an API message id; each tool result parents on its issuing assistant (SPEC 11.2.2).
    // Like the engine's recovery (SPEC 35.12.3), retain the whole response group, in file order, without a boundary.
    // The incoming record must belong too: a prompt or a different response at an older tool is still a real fork.
    if (!leafSibling && parent !== null && this.onChain.has(parent) && removed.length > 0) {
      const group = this.responseGroup(parentKey);
      const delivery = group !== NO_KEY && rows.delivery(id) === 'interleave' && this.sameScope(id, group)
        // Two delivery tails selecting the same older parent are ambiguous; only core siblings can be crossed.
        && removed.every((member) => {
          const m = this.row(member);
          return m !== NO_KEY && (rows.delivery(m) === null || rows.typeCode(m) === TYPE_ATTACHMENT);
        });
      if (group !== NO_KEY && (this.inResponseGroup(id, group) || delivery) && removed.every((member) => this.inResponseGroup(this.row(member), group))) {
        if (delivery) rows.setOwner(id, group);
        this.extend(record, uuid, id);
        return;
      }
    }
    // FX8 C: these records are local history rather than model conversation; swapping them must not retract
    // their already-delivered output. Attachments may accompany a deferred bare /compact echo.
    const localOnly = removed.length > 0 && removed.every((member) => {
      const m = this.row(member);
      return m !== NO_KEY && (rows.flag(m, ROW_LOCAL_COMMAND) || (rows.typeCode(m) === TYPE_ATTACHMENT && !rows.flag(m, ROW_HUMAN_PROMPT)));
    });
    const noResponseOnly = removed.length > 0 && removed.every((member) => this.rowIs(member, ROW_NO_RESPONSE));
    // FX8 E: a continuation can add previously off-chain ancestry without removing anything. Keep the
    // normal swap/re-delivery path (including a rejected rewind), but there is nothing to retract or announce.
    const silentSwap = removed.length === 0 || leafSibling || localOnly || noResponseOnly;
    // W7: decided before any reading of the branch as a rewind: while a foreign process holds the session, its branch
    // never retracts what MAWS wrote (after MAWS's exit one live holder is left, which the terminal-rewind reading would
    // otherwise accept). MAWS's branch stays in view; this record joins the rows only, and one notice says why.
    if (!silentSwap && this.holdsBack(record, removed)) {
      if (!this.held) this.produce(null, { ...eventBase(this.ctx, `branch:${uuid}:held`), kind: 'notice.posted', level: 'warning', text: HELD_NOTICE, key: 'transcript_branch_held' });
      this.held = true;
      return;
    }
    if (removed.length > 0) this.cuts++;
    const terminal = !silentSwap && this.rewind === null ? this.terminalRewind(record, parent) : null;
    for (const member of removed) {
      // A silent local-history swap leaves these events visible. Keep their delivery identity if the
      // record later rejoins; conversational records removed by a real cut must still be mapped again.
      if (!(silentSwap && this.rowIs(member, ROW_LOCAL_COMMAND))) this.emitted.delete(member);
    }
    if (!silentSwap && this.chain.length > 0) {
      if (terminal !== null) {
        this.invalidateHiddenLocalHistory(removed);
        this.produce(null, { ...eventBase(this.ctx, `branch:${uuid}:rewind`), kind: 'boundary.rewind', ...terminal, prefillText: null });
      } else if (this.rewind?.phase === 'unanchored') {
        const targetMessageUuid = removed.find((member) => this.typeIs(member, TYPE_USER)) ?? null;
        if (targetMessageUuid !== null) {
          this.invalidateHiddenLocalHistory(removed);
          this.produce(null, { ...eventBase(this.ctx, `anchor:${this.rewind.anchorOffset}`), kind: 'boundary.rewind', targetMessageUuid, precedingAssistantUuid: this.rewind.leafUuid, prefillText: this.rewind.prefillText });
        }
      } else {
        // No anchor explains this, or the announced rewind rejected the parent. The cut does not prove contention.
        this.produce(null, { ...eventBase(this.ctx, `branch:${uuid}:retraction`), kind: 'boundary.retraction', retractedMessageUuids: removed, reason: 'transcript_branch', fallbackModel: null });
      }
    }
    const previousChain = this.onChain;
    this.chain = newChain;
    this.onChain = newSet;
    this.setLeaf(uuid, id);
    this.gap = gap;
    this.rewind = null;
    for (const member of newChain) {
      if (member === uuid) this.emit(record, uuid, id);
      else if (!this.emitted.has(member)) await this.reemit(member);
      else if (!previousChain.has(member) && this.rowIs(member, ROW_LOCAL_COMMAND)) await this.reemit(member, false);
    }
  }

  // Rewinds hide whole turns, including local history silently swapped off the chain. Restore its delivery
  // eligibility when its owning turn is hidden. An off-chain command can itself own a turn beneath a cut
  // prompt; follow only that local ownership ancestry, leaving earlier still-visible history delivered.
  private invalidateHiddenLocalHistory(removed: MessageUuid[]): void {
    const rows = this.rows;
    const hiddenTurns = new Set<number>();
    for (const uuid of removed) if (this.rowIs(uuid, ROW_STARTS_TURN)) hiddenTurns.add(this.row(uuid));
    for (const uuid of this.emitted) {
      const local = this.row(uuid);
      if (local === NO_KEY || !rows.flag(local, ROW_LOCAL_COMMAND) || this.onChain.has(uuid)) continue;
      let owner = rows.localTurnOf(local);
      for (let hops = 0; owner !== NO_KEY && hops < rows.size; hops++) {
        if (hiddenTurns.has(owner)) {
          this.emitted.delete(uuid);
          break;
        }
        owner = rows.has(owner) ? rows.parentOf(owner) : NO_KEY;
      }
    }
  }

  // A diagnostic never owns a response. Delivery ownership is recorded only on an unbranched extension or a
  // proved interleave; ancestry alone cannot turn an older prompt or a branched meta tail into a group member.
  // The group's assistant row, by key number, or NO_KEY (rows are read by number: `id` may be NO_KEY, no row)
  private responseGroup(id: number): number {
    const rows = this.rows;
    if (!rows.has(id)) return NO_KEY;
    if (rows.typeCode(id) === TYPE_ASSISTANT && !rows.flag(id, ROW_DIAGNOSTIC)) return rows.messageIdOf(id) === -1 ? NO_KEY : id;
    const tool = rows.sourceToolOf(id);
    const source = rows.flag(id, ROW_TOOL_RESULT) ? (tool !== NO_KEY ? tool : rows.parentOf(id)) : rows.ownerOf(id);
    if (source === NO_KEY || !rows.has(source)) return NO_KEY;
    return rows.typeCode(source) === TYPE_ASSISTANT && !rows.flag(source, ROW_DIAGNOSTIC) && rows.messageIdOf(source) !== -1 && this.sameScope(id, source) ? source : NO_KEY;
  }

  private sameScope(a: number, b: number): boolean {
    return this.rows.agentOf(a) === this.rows.agentOf(b) && this.rows.flag(a, ROW_SIDECHAIN) === this.rows.flag(b, ROW_SIDECHAIN);
  }

  private inResponseGroup(id: number, group: number): boolean {
    const owner = this.responseGroup(id);
    return owner !== NO_KEY && this.rows.messageIdOf(owner) === this.rows.messageIdOf(group) && this.sameScope(owner, group);
  }

  // W7: a second writer's branch that would retract records MAWS wrote, while a foreign process holds the session. A
  // branch MAWS itself writes goes through (its own branch is the one kept in view), and so does any branch that leaves
  // MAWS's records where they are (two foreign writers flip as before).
  private holdsBack(record: TranscriptRecord, removed: MessageUuid[]): boolean {
    if (this.chain.length === 0 || this.isOwnRecord(record) || !this.pinned()) return false;
    return removed.some((member) => this.rowIs(member, ROW_OWN));
  }

  // A terminal `/rewind` (the interactive engine, 2.1.284) writes no anchor: the next prompt simply parents onto the
  // last record of the turn it rewound to. That shape is read as a rewind only when this record opens a turn, its
  // parent is on the current chain with a turn-opening prompt right after it (so the parent ended a turn), an assistant
  // record precedes the parent, and at most one process holds the session now (none: nobody is writing it; two or
  // more: a contested transcript, the second writer's).
  private terminalRewind(record: TranscriptRecord, parent: MessageUuid | null): { targetMessageUuid: MessageUuid; precedingAssistantUuid: MessageUuid } | null {
    if (parent === null || !startsTurn(record) || !this.onChain.has(parent)) return null;
    const at = this.chain.indexOf(parent);
    const next = this.chain[at + 1];
    if (next === undefined || !this.rowIs(next, ROW_STARTS_TURN)) return null;
    const precedingAssistantUuid = this.chain
      .slice(0, at + 1)
      .reverse()
      .find((member) => this.typeIs(member, TYPE_ASSISTANT));
    if (precedingAssistantUuid === undefined || this.holders() > 1) return null;
    return { targetMessageUuid: next, precedingAssistantUuid };
  }

  // Once a re-read has met another file, no record's events from the rest of this pass are delivered or counted as
  // delivered: the reload that follows delivers every chain record not in `emitted`, in chain order, so none is lost or
  // delivered ahead of a record before it. Anchor- and branch-derived boundaries of the pass still go out: the chain
  // keeps their cuts, and the reload reconciles against that chain.
  private emit(record: TranscriptRecord, uuid: MessageUuid, id: number): void {
    if (this.interrupted) return;
    const events = recordToEvents(record, this.ctx);
    const group = ++this.groups;
    const kept = this.keepRecord !== null && this.keepRecord(uuid) ? record : undefined;
    for (const event of events) this.out.push({ source: uuid, key: id, group, event, ...(kept && { record: kept }) });
    const rows = this.rows;
    if (rows.has(id) && rows.flag(id, ROW_LOCAL_COMMAND)) rows.setLocalTurn(id, this.ctx.lastTurnUserUuid === null ? NO_KEY : rows.keys.intern(this.ctx.lastTurnUserUuid));
    this.emitted.add(uuid);
  }

  private produce(source: null, ...events: SessionEvent[]): void {
    const group = ++this.groups;
    for (const event of events) this.out.push({ source, key: NO_KEY, group, event });
  }

  // A record that came onto the chain after its line was read: re-read it by offset (attachments carry no events, so
  // their bytes are not fetched). Silently retained local history restores mapper context on rejoin without
  // publishing its events again: its command turn, not the abandoned branch's turn, owns the continuation.
  private async reemit(uuid: MessageUuid, publish = true): Promise<void> {
    const id = this.row(uuid);
    if (id === NO_KEY || this.interrupted) return;
    if (this.rows.typeCode(id) === TYPE_ATTACHMENT) {
      this.emitted.add(uuid);
      return;
    }
    // checked as a page's row is (B-8; the panel's scalpel-1#1): the bytes read must be the line that was read there, its
    // length and fingerprint, not merely a line with the uuid, or its events would be mapped from (and encoded against)
    // other bytes than the row the index keeps
    const length = this.rows.lengthOf(id);
    const bytes = await this.reader.read(this.rows.offsetOf(id), length);
    const record = bytes.length === length && lineFingerprint(bytes) === this.rows.fingerprintOf(id) ? parseLine(bytes) : null;
    if (record !== null && record.uuid === uuid) {
      if (publish) this.emit(record, uuid, id);
      else recordToEvents(record, this.ctx);
    }
    // The file changed under the read (a rename-over, or a rewrite in place, even one that keeps the uuid): the record
    // stays undelivered and the retry reloads the file, which delivers it (a reload in progress is abandoned and retried
    // at once).
    else this.interrupted = true;
  }

  // The engine re-points a record whose parent is a progress record to that record's parent (SPEC 35.12.3).
  private throughProgress(parent: number): number {
    const rows = this.rows;
    let current = parent;
    for (let hops = 0; current !== NO_KEY && hops < rows.size; hops++) {
      if (!rows.has(current) || !rows.flag(current, ROW_PROGRESS)) break;
      current = rows.parentOf(current);
    }
    return current;
  }

  // The synthesised end of a transcript nobody is writing (C6's ask; X-168): its process is gone and was not seen to go,
  // so `process.exited { reason: 'unknown' }` at the last record's time, where a synthetic `turn.ended` would invent a
  // result. It ends the agents the transcript left running, and an unended last turn by the superseding start's rule,
  // whether or not the last turn ended (X-168's terminal ends after its turn). Null when no turn started on the chain.
  exitAtLeaf(): SessionEvent | null {
    if (!this.chain.some((uuid) => this.rowIs(uuid, ROW_OPENS_TURN))) return null; // E7: a peer message's turn too
    const leaf = this.row(this.leaf);
    const at = (leaf === NO_KEY ? null : this.rows.timestampOf(leaf)) ?? this.ctx.lastAt;
    return {
      ...eventBase(this.ctx, `session:${this.ctx.sessionId}:exited`),
      at,
      agentId: null,
      kind: 'process.exited',
      code: null,
      signal: null,
      reason: 'unknown',
      lostAttentionCount: 0,
      budget: null, // C12
    };
  }

  // The rewind continuation walk: from `parent` up through the rows to the announced leaf without crossing a
  // `user` record; the walked records in root → leaf order, or null when this is not a continuation.
  // By key number: `leaf` the announced leaf's (NO_KEY when no row or parent ever named it, so no walk reaches it)
  private walkToAnnouncedLeaf(parent: number, leaf: number): MessageUuid[] | null {
    const rows = this.rows;
    const walked: MessageUuid[] = [];
    const visited = new Set<number>();
    let current = parent;
    while (current !== NO_KEY && current !== leaf) {
      if (!rows.has(current) || visited.has(current) || rows.typeCode(current) === TYPE_USER) return null;
      visited.add(current);
      if (!rows.flag(current, ROW_PROGRESS)) walked.push(rows.keys.uuidOf(current));
      current = rows.parentOf(current);
    }
    return current === NO_KEY ? null : walked.reverse();
  }
}

export const HELD_NOTICE = 'Another process is writing a sibling branch into this transcript; MAWS keeps its own branch in view until that process exits';
export const REFOLD_NOTICE = 'The other process exited; this transcript now shows the branch a resume continues from';

// The record types the follower drops, known by their first key without parsing them (2026-10-30, the long-transcript
// window: `api-request` and `file-history-snapshot`, 66% of a 625 MB transcript's bytes; 2026-11-24, tail-first: every
// other silent type, `api-request-blob` and `queue-operation` the largest, another 20% of a 636 MB one's parse time).
// None carries a uuid. The engine writes `type` first in each; a line that opens otherwise, or holds these words anywhere
// later, is parsed as any other. The four whose facts the follower reads (`handleAnonymous`) are always parsed.
const PARSED_SILENT = new Set(['last-prompt', 'custom-title', 'ai-title', 'relocated', 'continued-in']);
const SKIPPED: ReadonlyMap<string, TranscriptRecord> = new Map([...KNOWN_SILENT_TYPES].filter((type) => !PARSED_SILENT.has(type)).map((type) => [type, { type }]));
const TYPE_FIRST = Buffer.from('{"type":"');
const QUOTE = 0x22;
const LONGEST_TYPE = Math.max(...[...KNOWN_SILENT_TYPES].map((type) => type.length));

// The dropped record a line that opens with one's type is, without parsing it; null for any other line.
function skipped(lineBytes: Buffer, start: number): TranscriptRecord | null {
  const from = start + TYPE_FIRST.length;
  if (lineBytes.length <= from || lineBytes.compare(TYPE_FIRST, 0, TYPE_FIRST.length, start, from) !== 0) return null;
  const quote = lineBytes.subarray(from, from + LONGEST_TYPE + 1).indexOf(QUOTE);
  // the closing quote, and something after it (a line cut off there is no record)
  if (quote === -1 || from + quote + 1 >= lineBytes.length) return null;
  return SKIPPED.get(lineBytes.toString('latin1', from, from + quote)) ?? null;
}

// One line's bytes to a record: leading NULs stripped, unparseable lines are null (the engine's own reader rule). The
// transcript index materialises an event from the parse this gives of its row's bytes (B-1).
export function parseLine(lineBytes: Buffer): TranscriptRecord | null {
  let start = 0;
  while (start < lineBytes.length && lineBytes[start] === 0) start++;
  if (start === lineBytes.length) return null;
  const known = skipped(lineBytes, start);
  if (known !== null) return known;
  let parsed: unknown;
  try {
    parsed = JSON.parse(lineBytes.subarray(start).toString('utf8'));
  } catch {
    return null;
  }
  const result = TranscriptRecordSchema.safeParse(parsed);
  return result.success ? result.data : null;
}

export class ChainFollower {
  private readonly options: ChainFollowerOptions;
  private resume?: FoldCheckpoint;
  private loadedEnd?: number;
  private pass?: CheckpointPass;
  private digest?: PrefixHasher;
  private core: FollowerCore;
  private queue: Promise<unknown> = Promise.resolve();
  private pending = 0; // tasks queued or running: none, and a sleep is at once (`sleep`)
  private stopped = false;
  private phase: FollowState = 'backfilling';
  private lastReported: string | null = null;
  private lastFactsLeaf: MessageUuid | null = null;
  private readonly delivered: SessionEvent[] = [];
  // The uuids of the rows this follower has read, numbered for its life: every reading's rows (a reload's fresh one too)
  // are held by these numbers, and so are the deliveries per record below
  private readonly keys: UuidKeys;
  // Deliveries per record and per synthesised base id over the follower's life (reset only by `stop`): a record
  // delivered again after a boundary removed it carries `<uuid>@<g>`, a boundary or notice whose base id was already
  // delivered carries `<base>@<g>`, so the delivery log never holds an id twice and a consumer deduplicates by id alone.
  // A record's count by its key number, a byte each (the rare count past 255 beside it); a base id's in a map
  private deliveryCounts = new Uint8Array(0);
  private manyDeliveries = new Map<number, number>();
  private deliveries = new Map<string, number>();
  private startedDelivered = false; // `session.started` goes out at most once per follow
  private backfillEnded = false; // the first complete read of this follow has happened
  private exitArmed = true; // X-168: no exit was supplied since the last record delivered or the last live process seen
  private exitOwed = false; // X-168: a holder's going was told and its decision not yet made (the file could not be read)
  // The transcript index's epoch (its spec, Terms): moved by every reload that swaps the rows, so a page read that began
  // before it knows its rows' byte ranges are another reading's
  private reloads = 0;
  // A reload owed for the reading at `epoch`, until one reconciles (which moves the epoch past it): a page's failed check
  // (`changed`), or an interrupted pass that left records undelivered behind the read cursor (`interrupted`)
  private owedReload: { epoch: number; cause: 'changed' | 'interrupted' } | null = null;
  // IX-29: what the entry points told, for the drain (`drain`); the follow's rest; a wake's report, for the drain that
  // takes it; whether the follow has slept since the agent listing was last caught up, and whether this drain caught it up
  private told: Told[] = [];
  private resting: FollowRest = 'awake';
  private wakeAsked: { started: number; resolve: (report: WakeReport | null) => void } | null = null;
  private waking: Promise<WakeReport | null> | null = null;
  private wakeDrain = false; // a wake's drain is running: its reloads are named by its report
  private retryStat = false; // and its first stat, rejected, is made once more (`statOnce`)
  private listingOwed = false;
  private listingCaughtUp = false;
  private reloadRunning = false; // a reload's fresh read is under way (the state stays `reloading` after one abandoned)
  private fileAbsent = false; // the last sync's stat found no file (`absent`)
  private readonly reloadCauses: ReloadCause[] = []; // each reconciled reload's cause, in order (a wake reads its own)
  private bytesRead = 0; // every byte the follower has read of the file, for a wake's `bytesRead` (`counted`)
  // RW5: the syncs begun (each with a stat of its own), the last one to end and what it came to, and what the last that
  // completed left read (`synced`)
  private syncsBegun = 0;
  private lastSync: SyncRecord | null = null;
  private committed = { records: 0, open: false };
  private folded: FileStat | null = null;
  private changes = 0; // moved by every change to what `footprint` counts (`revision`)

  // The follow's file as this follower and its cores read it: every byte any read returns is counted in `bytesRead`, the
  // pages read forward, a sealed oversized line read again and a rejoining record's re-read alike (the panel's
  // scalpel-4#6). A page of history the index reads is not the resolver's and goes through the follow's own reader
  private readonly reader: FileReader;

  constructor(
    reader: FileReader,
    private readonly sessionId: SessionId,
    private readonly agent: { agentId: AgentId; parentToolUseId: ParentToolUseId | null } | null,
    private readonly sink: (e: FollowerEvent) => void,
    { resume, ...options }: ChainFollowerOptions = {},
  ) {
    this.options = options;
    this.resume = resume;
    if (options.checkpoint) this.pass = new CheckpointPass();
    this.digest = options.digest ?? (this.pass && new PrefixHasher(resume?.digest));
    this.reader = this.counted(reader);
    this.keys = resume?.keys ?? options.keys ?? new UuidKeys();
    this.core = this.freshCore();
  }

  // `following` is reported only once a read completed against a stable inode, so a snapshot never calls an
  // interrupted backfill complete; a start whose every attempt was interrupted stays `backfilling` for the next poke.
  start(): Promise<void> {
    return this.enqueue(async () => {
      if (this.stopped) return;
      this.report('backfilling');
      if (this.resume) {
        // SB-18: the first state came from a fresh, empty core. A failed load never enters sync's
        // reconcile-and-continue path, even if work has already queued behind this task.
        const resume = this.resume;
        this.resume = undefined;
        const result = await this.load(resume).catch(() => 'error' as const);
        if (this.stopped) return;
        if (typeof result === 'string') {
          this.stopped = true;
          this.core = this.freshCore();
          this.options.storeFailed?.(result);
          return;
        }
        this.options.onLoad?.(result);
        this.endBackfill();
        this.report('following');
        return;
      }
      try {
        const outcome = await this.sync(true);
        if (outcome === 'complete' || outcome === 'absent') {
          this.endBackfill(); // a missing file ends it too: a transcript that appears later is being written now
          this.report('following'); // a missing file waits, following
        }
      } catch (error) {
        this.report('error', messageOf(error));
      }
    });
  }

  private async load(fold: FoldCheckpoint): Promise<LoadReport | StoreFailure> {
    const started = performance.now();
    const before = this.bytesRead;
    const s0 = await this.reader.stat();
    if (!s0 || this.stopped) return 'missing';
    if (!sameFile(fold.stat, s0)) return 'replaced';
    if (s0.size < fold.end) return 'shrunk';
    const fast = sameStat(fold.stat, s0);
    if (!fast) {
      const failed = await checkPrefix(this.reader, fold.digest, () => this.stopped);
      if (failed) return failed;
    }
    const cut = await this.reader.stat(); // SB-18 step 3: a new open on both paths
    if (!cut || this.stopped) return 'missing';
    if (!sameFile(s0, cut)) return 'replaced';
    if (cut.size < s0.size) return 'shrunk';
    const checked = performance.now();
    const checkBytes = this.bytesRead - before;
    this.loadedEnd = fold.end;
    if (this.pass) this.pass.stat = cut;
    this.core = this.freshCore(fold);
    this.lastFactsLeaf = this.core.leaf;
    this.deliveryCounts = fold.delivery.deliveryCounts;
    this.manyDeliveries = fold.delivery.manyDeliveries;
    this.deliveries = fold.delivery.deliveries;
    this.startedDelivered = fold.delivery.startedDelivered;
    this.changes += 1;
    if (cut.size > fold.end) {
      // SB-4: a child's meta and its parent's result may both have arrived during the check.
      // Even a new follow (no wake's listing debt) needs a listing current at this cut.
      await this.options.listing?.();
      if (this.stopped || !(await this.readForward(this.core, cut.size, true, true))) return 'short';
      // Beyond SB-18 step 3: a replacement can hide behind the final suffix read's already open
      // handle too. Check the path, without moving the cut; any growth belongs to the next poke.
      const after = await this.reader.stat();
      if (!after) return 'missing';
      if (!sameFile(cut, after)) return 'replaced';
      if (after.size < cut.size) return 'shrunk';
    }
    this.folded = cut;
    this.commitReading(); // RW5: a load leaves the reading at its cut with no sync of its own
    return {
      cause: fast ? 'fast' : 'checked', checkMs: checked - started, checkBytes,
      suffixMs: performance.now() - checked, suffixBytes: cut.size - fold.end, prefixRowBytes: 0,
    };
  }

  // IX-29: every request that may read the file records what it owes, and one drain on the queue owns what happens next
  // and what it came to (`drain`). A dormant follow is poked by nothing (B-10): its wake reads the file.
  poke(): Promise<void> {
    if (this.resting === 'dormant') return Promise.resolve();
    this.told.push({ t: 'look' });
    return this.drained();
  }

  // K-10: the session's holder changed, told once (`refold` when its holder went, `poke` otherwise). Owed while dormant,
  // and made by the next drain as the call it was, in the order told, never merged (IX-14)
  holderChanged(call: OwedCall): Promise<void> {
    this.pass?.refuse('holder');
    this.told.push({ t: 'call', call });
    return this.resting === 'dormant' ? Promise.resolve() : this.drained();
  }

  // The session's foreign holder exited (the registry's holder for it went to none). W7: a follower that held a branch
  // back reads the file again as it stands and reconciles, as a rewrite does: the chain becomes the one the transcript
  // ends on (the branch a resume continues from, pass3/w7-collision), the records it leaves are one retraction, and a
  // notice says why; one that held nothing back has nothing to re-fold. X-168: then, in this follower's own order, the
  // file is read to its end and the registry asked again: with no live process left, the gone process's exit is
  // supplied (`supplyExit`). A read still pending, or a holder back meanwhile, is decided on as it stands then, never on
  // the callback's word. A drain that cannot read the file (absent, interrupted, failed) leaves the decision owed to the
  // next read that completes, since the registry tells a holder's going once.
  refold(): Promise<void> {
    return this.holderChanged('refold');
  }

  // The transcript index (its spec, B-8): a row read again for a page did not match what was read of it, with no reload
  // since (`epoch`, the epoch the failed read saw), so the file changed below the read cursor in a way no stat shows (a
  // rewrite under the same inode, no smaller). A reload is owed for that reading until one reconciles: the next drain's
  // sync reloads whatever the stat says, or finds no file. A reload since has already read the file again, so a failed
  // read of an earlier reading owes nothing (several page reads failing on one change owe one reload, not one each).
  // Owed while dormant, to the wake, whose own sync is then the reload (wave C's review of R4)
  invalidate(epoch: number): Promise<void> {
    if (this.stopped || epoch !== this.reloads) return Promise.resolve();
    this.owedReload = { epoch, cause: 'changed' };
    this.pass?.refuse('owedReload');
    // the reload maps the file's rows again, a child's `Agent` result among them: the agent listing is caught up first,
    // awake or not, as after a sleep (the panel's sweep#5); a drain under way that caught it up already does not settle
    // it for this reload
    this.listingOwed = true;
    this.listingCaughtUp = false;
    if (this.resting === 'dormant') return Promise.resolve();
    this.told.push({ t: 'look' }); // in its place among the holder calls told (the panel's scalpel-1#1)
    return this.drained();
  }

  /**
   * The transcript index's release (its spec, §6): the follow goes dormant once the work already told is through (§6's
   * one writer), at once when there is none. Then `confirm`, asked at that moment, says whether it is still wanted asleep;
   * `slept`, once it is. Work told after the sleep was asked waits behind it and finds it dormant: a poke is let go,
   * holder changes owed to the wake. A reload owed for the current reading is made by the sleep's drain while the follow
   * is still awake.
   * True when it is dormant now or a sleep is asked; false when it cannot (stopped, not awake) or `confirm` said no at once.
   */
  sleep(confirm: () => boolean = () => true, slept: () => void = () => undefined): boolean {
    if (this.stopped || this.resting !== 'awake') return false;
    if (this.sleeping) return true;
    const sleep: Told = { t: 'sleep', confirm, slept };
    if (this.pending === 0) return this.settleSleep(sleep);
    this.told.push(sleep);
    void this.drained();
    return true;
  }

  // A sleep asked and waiting on the follower's queued work (`sleep`)
  get sleeping(): boolean {
    return this.told.some((item) => item.t === 'sleep');
  }

  get rest(): FollowRest {
    return this.resting;
  }

  /**
   * The transcript index's wake (its spec, §6): marked waking at the call, before any await, so the budget never drops a
   * follow a request is waiting on; then a drain: one sync, then each holder change owed while the follow slept, in the
   * order told, as the call it was (IX-14). Answers what it did once the follow is awake (`woke` told first), or null when
   * the follower was stopped meanwhile; at once with null for a follow that is not dormant or waking.
   */
  wake(): Promise<WakeReport | null> {
    if (this.resting === 'waking') return this.waking!;
    if (this.stopped || this.resting !== 'dormant') return Promise.resolve(null);
    this.resting = 'waking';
    const started = performance.now();
    const waking = new Promise<WakeReport | null>((resolve) => (this.wakeAsked = { started, resolve }));
    this.waking = waking;
    void this.drained();
    return waking;
  }

  private drained(): Promise<void> {
    return this.enqueue(() => this.drain());
  }

  // IX-29, the one owner of the follower's syncs: takes what was told before the first sleep asked, and does nothing
  // while dormant but let pokes go (B-10; holder changes and a reload stay owed). Otherwise what was told, in its order: a
  // run of pokes (and of reloads owed, `invalidate`) one sync, each holder call in its place, never merged (IX-14); a wake
  // syncs first, and a reload owed before the drain and made by no step is made last; the agent listing is
  // caught up before any of them maps a row while the follow has slept since it last was (`catchUp`). Its outcome is the
  // last look at the file's (`wakeReport`), which a wake reports and is ready by. Then the sleep, which stays told (so
  // `sleeping`, and no second one is asked) until it is settled here.
  private async drain(): Promise<void> {
    if (this.stopped) return;
    if (this.resting === 'dormant') {
      this.told = this.told.filter((item) => item.t !== 'look');
      return;
    }
    const end = this.told.findIndex((item) => item.t === 'sleep');
    const taken = this.told.splice(0, end === -1 ? this.told.length : end);
    const sleep = end === -1 ? null : (this.told[0] as Extract<Told, { t: 'sleep' }>);
    const wake = this.wakeAsked;
    this.wakeAsked = null;
    // the steps in the order told, a run of looks one sync (the panel's scalpel-1#1: an awake holder call is made in its
    // place, so a reload owed after it is told does not replace the reading the call reconciles; a re-fold's own reload
    // then discharges it, the epoch having moved). A wake's drain syncs first: the debt a dormant follow owes
    const steps: Array<'look' | OwedCall> = wake !== null ? ['look'] : [];
    const owed = this.reloadDue(); // owed before this drain began (one owed during it is told, and is the next drain's)
    for (const item of taken) {
      if (item.t === 'call') steps.push(item.call);
      else if (item.t === 'look' && steps.at(-1) !== 'look') steps.push('look');
    }
    const reloadsBefore = this.reloadCauses.length;
    const bytesBefore = this.bytesRead;
    let outcome: SyncOutcome = 'complete';
    this.wakeDrain = wake !== null;
    this.retryStat = wake !== null;
    this.listingCaughtUp = false;
    try {
      // a wake's sync delivers a page at a time: what was appended while dormant may be a long backlog, delivered as the
      // first read delivers it, so its events and parses are never all held at once
      for (const [i, step] of steps.entries()) {
        if (this.stopped) break;
        outcome = step === 'look' ? await this.syncHere(wake !== null && i === 0) : step === 'refold' ? await this.refoldHere() : await this.syncHere(false);
      }
      // a reload owed before this drain for the reading held now and not made by a step above (owed by an earlier drain,
      // or told after a sleep this drain ends at): made now, while the follow is awake
      if (owed && !this.stopped && this.reloadDue()) outcome = await this.syncHere(false);
    } finally {
      this.wakeDrain = false;
      this.retryStat = false;
      if (this.listingCaughtUp) this.listingOwed = false;
      if (wake !== null) {
        // a drain that failed or was cut short leaves the follow awake all the same, its next poke reading on: never
        // waking for good, which the budget and the release both skip
        let report: WakeReport | null = null;
        try {
          if (!this.stopped) {
            this.resting = 'awake';
            this.waking = null;
            if (outcome !== 'stopped') report = wakeReport(outcome, this.reloadCauses.slice(reloadsBefore), this.bytesRead - bytesBefore);
            if (report !== null) this.options.woke?.({ ...report, ms: Math.round(performance.now() - wake.started) });
          }
        } finally {
          wake.resolve(report);
        }
      }
    }
    if (sleep !== null && this.told[0] === sleep) {
      this.told.shift();
      this.settleSleep(sleep);
    }
  }

  // A sleep's moment: dormant if its owner still wants it, the agent listing owed to the next drain that maps a row, and
  // the pokes told since let go (B-10)
  private settleSleep(sleep: Extract<Told, { t: 'sleep' }>): boolean {
    if (this.stopped || this.resting !== 'awake' || !sleep.confirm()) return false;
    this.resting = 'dormant';
    this.listingOwed = true;
    this.told = this.told.filter((item) => item.t !== 'look');
    sleep.slept();
    return true;
  }

  // A sync attempt's stat. A wake's first is made once more when it is rejected (a null stat is an answer, and stands), as
  // the wake did before the drain: a passing refusal does not leave the follow awake on a suffix it never read
  private statOnce(): Promise<FileStat | null> {
    if (!this.retryStat) return this.reader.stat();
    this.retryStat = false;
    return this.reader.stat().catch(() => this.reader.stat());
  }

  // A reload owed for the reading the follower holds now
  private reloadDue(): boolean {
    return this.owedReload !== null && this.owedReload.epoch === this.reloads;
  }

  // Before a step that maps rows: the agent listing caught up, when the follow has slept since it last was (IX-29; the
  // panel's scalpel-1#3, the confirming review's R3): the engine writes a child's meta before the parent's `Agent` tool
  // result, and the mapping looks the child up once, when it folds that result. Each step of the drain waits on it against
  // its own stat; an awake follow's pokes are caught up by the service (`pokeFollows`), as before the index
  private async catchUp(): Promise<void> {
    if (!this.listingOwed) return;
    const wait = this.options.listing?.() ?? null;
    if (wait !== null) await wait;
    this.listingCaughtUp = true;
  }

  // One poke's work, on the queue: a sync, and once it completes the state it leaves and the holders asked again.
  // `flushEachPage`, a wake's (`drain`). Answers the sync's outcome.
  private async syncHere(flushEachPage: boolean): Promise<SyncOutcome> {
    if (this.stopped) return 'stopped';
    try {
      const outcome = await this.sync(flushEachPage);
      if (outcome === 'complete') {
        this.endBackfill(); // a start whose every read was interrupted ends its backfill here
        this.report('following');
        if (this.exitOwed) this.supplyExit(); // a decision a failed final drain left owed (`refold`)
        else this.noteHolders();
      }
      return outcome;
    } catch (error) {
      this.report('error', messageOf(error));
      return 'failed';
    }
  }

  // A re-fold's work, on the queue (`refold`); its drain's outcome
  private async refoldHere(): Promise<SyncOutcome> {
    if (this.stopped) return 'stopped';
    this.pass?.refuse('refold');
    this.exitOwed = this.agent === null;
    try {
      if (this.core.held) {
        const stat = await this.reader.stat();
        if (this.stopped) return 'stopped';
        if (stat !== null) {
          await this.catchUp();
          if (this.stopped) return 'stopped';
          if (await this.reload(stat, 'refold')) this.report('following');
        }
      }
      const outcome = await this.sync(false);
      if (outcome !== 'complete') return outcome;
      this.endBackfill();
      this.report('following');
      this.supplyExit();
      return outcome;
    } catch (error) {
      this.report('error', messageOf(error));
      return 'failed';
    }
  }

  // Effective across awaits: work in flight finds `stopped` when its read resolves and delivers nothing; the skeleton
  // and the materialised list are discarded. `message` says why, when a reader must know (FOLLOW_RELEASED).
  stop(message: string | null = null): void {
    this.stopped = true;
    this.resume = undefined;
    this.pass = undefined;
    this.digest = undefined;
    this.owedReload = null;
    this.told = [];
    this.wakeAsked?.resolve(null);
    this.wakeAsked = null;
    this.deliveryCounts = new Uint8Array(0);
    this.manyDeliveries.clear();
    this.core = this.freshCore();
    this.delivered.length = 0;
    this.deliveries.clear();
    this.startedDelivered = false;
    this.changes += 1;
    this.report('stopped', message);
  }

  // After the backfill's last record, once per follow: a session's own transcript that no live process holds gets the
  // synthesised exit (`supplyExit`), whether or not its last turn ended (SDK entrypoints write no `turn_duration`, and a
  // terminal's background agents outlive the turn that started them). An agent's transcript carries none: the process
  // is its parent session's.
  private endBackfill(): void {
    if (this.backfillEnded || this.stopped) return;
    this.backfillEnded = true;
    if (this.pass && this.options.checkpoint) this.takeCheckpoint(this.pass, this.options.checkpoint);
    this.pass = undefined;
    this.digest = undefined;
    this.supplyExit();
  }

  // SB-1: on the queue, after the last flush and before any decision this run makes about an exit.
  private takeCheckpoint(pass: CheckpointPass, option: NonNullable<ChainFollowerOptions['checkpoint']>): void {
    const end = this.core.sealedEnd;
    const index = option.index();
    if (end === null) pass.refuse('deferred');
    else if (end < (option.minBytes ?? STORE_MIN_BYTES)) pass.refuse('small');
    if (index === null) pass.refuse(option.oracle ? 'oracle' : 'indexless');
    else if (index.lost > 0) pass.refuse('lost');
    if (option.shadow) pass.refuse('shadow');
    if (option.service()) pass.refuse('service');
    if (this.core.startAt > 0) pass.refuse('tail');
    if (this.agent !== null) pass.refuse('agent');
    if (this.core.held) pass.refuse('held');
    if (pass.reasons.size > 0 || end === null || index === null || pass.stat === null) {
      option.report({ kind: 'refused', reasons: [...pass.reasons] });
      return;
    }
    if (this.loadedEnd === end) {
      option.report({ kind: 'unchanged' }); // SB-13: no copy for a checkpoint we would not write
      return;
    }
    const started = performance.now();
    let result: CheckpointResult;
    try {
      const header = {
        end, stat: pass.stat, digest: this.digest!.finish(end),
        counts: { rows: this.core.rows.size, occurrences: index.occurrences },
      };
      const { subagents: _lookup, ...context } = this.core.ctx;
      void _lookup; // SB-3: the next run supplies this lookup, never the checkpoint
      const delivery = { deliveryCounts: this.deliveryCounts, manyDeliveries: this.manyDeliveries, deliveries: this.deliveries, startedDelivered: this.startedDelivered };
      const sections = encodeCheckpoint({ ...header, keys: this.keys, rows: this.core.rows, index, core: this.core, context, delivery });
      result = { ...header, kind: 'checkpoint', sections, encodeMs: performance.now() - started };
    } catch {
      // A cache that could not be made must not take down the first read or suppress its exit.
      pass.refuse('encode');
      result = { kind: 'refused', reasons: [...pass.reasons] };
    }
    option.report(result);
  }

  // X-168: the exit a gone process leaves, which no transcript holds, made at most once for each stretch of the
  // transcript since the last one: a record delivered after it (`deliver`), or a live process seen since (`noteHolders`),
  // arms it again, so a session resumed in a terminal, working and ending again, ends again, while a holder count that
  // changes twice with nothing written between makes one. "Live" is the registry's count of every live process of the
  // session, MAWS's own included: a session MAWS runs has its exit on the wire, and a holder's going leaves it to that.
  private supplyExit(): void {
    if (this.stopped || this.agent !== null || !this.backfillEnded) return;
    this.exitOwed = false;
    if (this.noteHolders() || !this.exitArmed) return;
    const exit = this.core.exitAtLeaf();
    if (exit === null) return;
    this.deliver([{ source: null, key: NO_KEY, group: 0, event: exit }]);
    // UX wave U3 (the U3a document, M3): the mapping reads what is written after as past the gone process's end, so a
    // fire's meta row written later opens the engine's turn rather than continuing the one the exit closed
    endedByExit(this.core.ctx);
    this.changes += 1;
    this.exitArmed = false;
  }

  // Whether a live process holds the session now; one that does arms the next exit (`supplyExit`). Board 940 (§4): or
  // runs its conversation on, in its successor (`runs`).
  private noteHolders(): boolean {
    const live = this.options.runs ? this.options.runs(this.lastWord()) : (this.options.holders?.() ?? 0) > 0;
    if (live) this.exitArmed = true;
    return live;
  }

  // Board 940 (§4): the session this transcript's last word says its conversation continues in: a counting
  // `continued-in` row with no conversation row after it; else null.
  successor(): SessionId | null {
    return this.lastWord().successor;
  }

  lastWord(): LastWord {
    return { successor: this.core.continued, diverged: new Set(this.core.diverged) };
  }

  // X9: an occurrence belongs to the current history only while its source still stands. A compaction
  // changes what the model sees, not what the person sees.
  retains(uuid: MessageUuid): boolean {
    return this.core.emitted.has(uuid);
  }

  // A flip can leave and later rejoin a compacted branch. Only the compacted stretches
  // preceding THIS root belong, as delivered before each compaction (not a later rejoin).
  compactedBefore(index: TranscriptIndex): Map<MessageUuid, number> {
    const { rows, prior, chain } = this.core;
    const ends = new Map<MessageUuid, number>();
    let root = rows.find(chain[0] ?? null);
    for (let n = 0; n < prior.size; n++) {
      const segment = prior.get(root);
      if (!segment) break;
      const end = index.position(rows.keys.uuidOf(root));
      if (end === undefined) throw new Error('compaction with no delivery');
      for (const id of segment) ends.set(rows.keys.uuidOf(id), end);
      root = segment[0]!;
    }
    return ends;
  }

  get cuts(): number {
    return this.core.cuts;
  }

  get transcriptTitle(): string | null {
    return this.core.titles.customTitle || this.core.titles.aiTitle || null;
  }

  timestampOf(uuid: MessageUuid): string | null {
    const rows = this.core.rows;
    const id = rows.find(uuid);
    return id === NO_KEY ? null : rows.timestampOf(id);
  }

  get foldedFile(): FileStat | null {
    return this.folded;
  }

  snapshot(): FollowerState {
    const core = this.core;
    return {
      path: this.reader.path ?? '',
      ino: core.ino,
      offset: core.offset,
      partial: Buffer.from(core.partial),
      skeletons: core.rows.skeletons(),
      chain: [...core.chain],
      leaf: core.leaf,
      emitted: new Set(core.emitted),
      rewind: core.rewind === null ? null : { ...core.rewind },
      skippedLines: core.skippedLines,
      gap: core.gap === null ? null : { ...core.gap },
    };
  }

  // 2026-11-24, tail-first: the byte position of the last record this read could not root (FollowerCore.unrootedAt);
  // -1 when none.
  unrootedAt(): number {
    return this.core.unrootedAt;
  }

  // 2026-11-24, tail-first: whether the chain holds a record that opens a turn, which a synthesised exit needs
  // (exitAtLeaf): a tail whose chain holds none cannot say whether the chain before it does.
  chainOpensTurn(): boolean {
    return this.core.chain.some((uuid) => this.core.rowIs(uuid, ROW_OPENS_TURN));
  }

  // The byte position of the record `uuid`, when it was read.
  offsetOf(uuid: MessageUuid): number | null {
    const id = this.core.row(uuid);
    return id === NO_KEY ? null : this.core.rows.offsetOf(id);
  }

  // The transcript index (its spec, §5): where the row `uuid` is in the reading the follower holds now, and what its bytes
  // were when read (B-8); undefined when that reading holds no such row.
  rowOf(uuid: MessageUuid): RowPlace | undefined {
    const rows = this.core.rows;
    const id = rows.find(uuid);
    return id === NO_KEY ? undefined : { offset: rows.offsetOf(id), length: rows.lengthOf(id), fingerprint: rows.fingerprintOf(id) };
  }

  // The index's epoch: how many reloads have swapped the rows (its spec, §6's order).
  get epoch(): number {
    return this.reloads;
  }

  // Moved by every change to what `footprint` counts: a page of the file read through the resolver, a delivery, a reload's
  // swap of the rows, a compaction, the supplied exit's mark on the mapping, a stop. A report taken at one revision is the
  // follower's part of the report while it stands (Follow.indexReport; the panel's sweep#6)
  get revision(): number {
    return this.changes;
  }

  // Every byte this follower has read of its file (a first read, a catch-up, a reload)
  get readSoFar(): number {
    return this.bytesRead;
  }

  /**
   * RW5: the follower's reads as a sync commits them, for one that must know the file was read as it stood after a moment
   * (Follow's seam over a follow whose reading holds nothing): `begun`, how many syncs have begun, each with a stat of its
   * own, so a sync numbered past it stat'ed the file after it was taken; `last`, the last sync to end, numbered, and what
   * it came to; and what the last completed sync, or a load of the stored index, left read: `records`, the records of the
   * conversation read whole (those with a uuid: bytes and metadata lines are none), and `open`, whether the reading ends
   * inside a line still being written. What a sync read and abandoned (an interrupted pass) is no part of either.
   */
  get synced(): { begun: number; last: SyncRecord | null; records: number; open: boolean } {
    return { begun: this.syncsBegun, last: this.lastSync, ...this.committed };
  }

  private commitReading(): void {
    this.committed = { records: this.core.rows.size, open: this.core.sealedEnd !== this.core.offset };
  }

  // A reload is reading the file again now (IX-17). Not the state: one abandoned leaves it `reloading` while the rows it
  // would have replaced stand, readable and checked (B-8), until the next sync.
  get reloading(): boolean {
    return this.reloadRunning;
  }

  // Whether the last sync's stat found no file: a reload owed then is not made until it is there again (M4: a first window
  // whose read failed ends its wait here, §5)
  get absent(): boolean {
    return this.fileAbsent;
  }

  // Every event delivered so far, in order, for the snapshot command.
  materialized(): SessionEvent[] {
    return [...this.delivered];
  }

  // The transcript index's report (B-16): the rows this follower holds and what the rest of its state costs, priced as
  // index-footprint.ts states. The rows are the uuid keys and the reading's columns (row-columns.ts), exact. The chain's
  // and the emitted set's uuid strings are their own (the rows hold none), each priced as a one-byte string: a uuid is
  // ASCII. The delivery log (`delivered`, which only tests read) is not the resolver's and is left out.
  footprint(): ResolverFootprint {
    const core = this.core;
    let uuidStrings = 0;
    for (const uuid of core.chain) uuidStrings += oneByteString(uuid.length);
    for (const uuid of core.emitted) if (!core.onChain.has(uuid)) uuidStrings += oneByteString(uuid.length);
    const resolverBytes = objectBytes(26) + roughBytes(core.prior) + arrayBytes(core.chain.length) + setBytes(core.onChain.size) + setBytes(core.emitted.size) + setBytes(core.diverged.size) + uuidStrings
      + bufferBytes(this.deliveryCounts.byteLength) + mapBytes(this.manyDeliveries.size) + mapBytes(this.deliveries.size) + bufferBytes(core.partial.length) + roughBytes(core.ctx, ['subagents']) + roughBytes(core.rewind) + roughBytes(core.gap);
    return { rows: core.rows.size, rowBytes: this.keys.bytes() + core.rows.bytes(), resolverBytes };
  }

  /** Gives back the slack growing leaves in the rows and the delivery counts (a follow going dormant: the index's spec, §6). */
  compact(): void {
    this.keys.compact();
    this.core.rows.compact();
    if (this.deliveryCounts.length > this.keys.size) this.deliveryCounts = this.deliveryCounts.slice(0, this.keys.size);
    this.changes += 1;
  }

  private freshCore(resume?: FoldCheckpoint): FollowerCore {
    const ctx = resume
      ? { ...resume.context, subagents: this.options.subagents ?? null }
      : createBackfillContext({ sessionId: this.sessionId, agent: this.agent, subagents: this.options.subagents });
    const core = new FollowerCore(this.reader, ctx, this.keys, this.options.holders, this.options.pinned, this.options.isOwnRecord, this.options.startAt, resume);
    if (this.options.index) core.keepRecord = () => true;
    return core;
  }

  private counted(reader: FileReader): FileReader {
    return {
      get path() {
        return reader.path;
      },
      stat: () => reader.stat(),
      read: async (offset, length) => {
        const bytes = await reader.read(offset, length);
        if (bytes.length !== length) this.pass?.refuse('short');
        this.bytesRead += bytes.length;
        return bytes;
      },
    };
  }

  /** Resolves once the work queued now is through (a read waiting out a reload: the transcript index's IX-27). */
  settled(): Promise<void> {
    return this.queue.then(() => undefined);
  }

  /**
   * `task` on the queue, after the work queued now and before any queued later, so nothing the follower does falls inside
   * it (the transcript index's IX-35 (a): a first window read and committed as one step). It must not wait on work it
   * queues itself.
   */
  onQueue<T>(task: () => Promise<T>): Promise<T> {
    let result: { value: T } | null = null;
    return this.enqueue(async () => {
      result = { value: await task() };
    }).then(() => result!.value);
  }

  /**
   * Whether the file is there now, by a stat as a sync's (IX-35: a first window's commit is preceded by one, on the queue);
   * one that finds none is remembered as a sync's would be (`absent`).
   */
  async present(): Promise<boolean> {
    const stat = await this.statOnce();
    if (stat === null) this.fileAbsent = true;
    return stat !== null;
  }

  private enqueue(task: () => Promise<void>): Promise<void> {
    this.pending += 1;
    const run = this.queue.then(task).finally(() => void (this.pending -= 1));
    this.queue = run.catch(() => this.pass?.refuse('task'));
    return run;
  }

  // Read [core.offset, toSize) in pages through the line dispatch; the ranges stay contiguous and no byte is read twice.
  // Answers whether the whole range was read: a read that returns no bytes (the file was replaced or shrank since the
  // stat) ends it early, and the caller's next stat sees the new file.
  private async readForward(core: FollowerCore, toSize: number, flushEachPage: boolean, loading = false): Promise<boolean> {
    core.interrupted = false;
    while (core.offset < toSize) {
      const length = Math.min(PAGE_BYTES, toSize - core.offset);
      const chunk = await this.reader.read(core.offset, length);
      if (this.stopped || chunk.length === 0 || (loading && chunk.length !== length)) return false;
      await core.consume(chunk, this.digest);
      if (core.held) this.pass?.refuse('held');
      if (core.interrupted) this.pass?.refuse('interrupted');
      this.changes += 1;
      if (this.stopped || core.interrupted) return false;
      if (flushEachPage) this.flush(core);
    }
    return !core.interrupted;
  }

  // One catch-up: stat, then read what was appended, or reload a rewritten file. A read interrupted by a replacement
  // or a shrink (`readForward` answers false) is retried from a fresh stat, up to SYNC_ATTEMPTS times: what was read
  // whole before the interruption is the old file's and is delivered; nothing of the new file is ever read under the
  // old inode's cursor. 'absent': no file (not there yet, or gone); 'interrupted': every attempt was.
  // An attempt that maps rows (a reload, or bytes past the cursor) catches the agent listing up first, against its own
  // stat, when that is owed (`catchUp`).
  private async sync(flushEachPage: boolean): Promise<'complete' | 'interrupted' | 'absent' | 'stopped'> {
    const seq = ++this.syncsBegun;
    let outcome: SyncOutcome = 'failed'; // what a sync that throws came to
    try {
      outcome = await this.syncAttempts(flushEachPage);
      if (outcome === 'complete') this.commitReading();
      return outcome;
    } finally {
      this.lastSync = { seq, outcome };
    }
  }

  private async syncAttempts(flushEachPage: boolean): Promise<'complete' | 'interrupted' | 'absent' | 'stopped'> {
    // a reload owed for this reading (B-8's failed check, or an interrupted pass never reconciled) is made whatever the
    // stat says, as after an interrupted attempt
    const owed = this.reloadDue() ? this.owedReload!.cause : null;
    let interrupted = owed !== null;
    for (let attempt = 0; attempt < SYNC_ATTEMPTS; attempt++) {
      const stat = await this.statOnce();
      if (this.stopped) return 'stopped';
      this.fileAbsent = stat === null;
      if (this.pass) {
        this.pass.stat = stat;
        if (stat === null) this.pass.refuse('absent');
      }
      if (stat === null) return 'absent';
      const core = this.core;
      // Nothing read yet (a start interrupted before its first byte): the new file is simply the file.
      const nothingRead = core.offset === core.startAt && core.rows.size === 0;
      if (nothingRead) core.ino = stat.ino;
      // After an interrupted attempt the file is reloaded whatever the stat says: a rewrite in place (same inode, same
      // or greater size) looks unchanged to it, and the interrupted pass holds chain records it never delivered.
      let whole: boolean;
      const reloads = core.ino !== null && ((interrupted && !nothingRead) || stat.ino !== core.ino || stat.size < core.offset);
      if (reloads || stat.size > core.offset) {
        await this.catchUp();
        if (this.stopped) return 'stopped';
      }
      if (reloads) {
        // the cause the diagnostics name (§10): what the stat shows first, else the owed reload's (first attempt), else a
        // read cut short
        const cause: ReloadCause = stat.ino !== core.ino ? 'replaced' : stat.size < core.offset ? 'shrunk' : attempt === 0 && owed !== null ? owed : 'interrupted';
        whole = await this.reload(stat, cause);
      } else {
        if (core.ino === null) core.ino = stat.ino;
        whole = stat.size > core.offset ? await this.readForward(core, stat.size, flushEachPage) : true;
        if (this.stopped) return 'stopped';
        // a pass interrupted after reading past records it did not deliver (a re-read that failed its check): its offset
        // has moved on, so only a reload delivers them, and one is owed until one reconciles, whatever fails meanwhile (the
        // confirming review's R2)
        if (!whole && core.interrupted && !this.reloadDue()) {
          this.owedReload = { epoch: this.reloads, cause: 'interrupted' };
          this.pass?.refuse('owedReload');
        }
        this.flush(core);
      }
      if (this.stopped) return 'stopped';
      if (whole) {
        // Keep the stamp of the bytes read, not a later stat that merely saw the same size.
        if (!this.folded || reloads || this.folded.size !== stat.size) this.folded = stat;
        return 'complete';
      }
      this.pass?.refuse('interrupted');
      interrupted = true;
    }
    return 'interrupted';
  }

  // The file was rewritten (GC, tombstone removal, hydration, relocation): run a cold start into a fresh core with
  // delivery suppressed, then reconcile the old delivered state against the fresh final state and nothing else.
  // Old-chain records missing from the fresh chain are one retraction; fresh-chain records the old follower had not
  // delivered are delivered in chain order. The fresh run's own anchor-, branch- and line-derived events describe
  // history the consumer already holds (a rewrite that shifts an anchor's byte offset changes its id, not its
  // meaning) and are never delivered.
  // A fresh run whose own read is interrupted (the file replaced again between the reload's stat and its read, or
  // shrunk) describes no file: it is abandoned, never reconciled — an empty fresh chain would retract everything the
  // consumer holds — the old state stands, and `sync` retries from a fresh stat. Answers whether it reconciled.
  // W7: a re-fold (`refold`) reconciles the same way, its retraction and a notice naming the contest's end.
  private async reload(stat: { ino: number; size: number }, cause: ReloadCause): Promise<boolean> {
    this.reloadRunning = true;
    const started = performance.now();
    const bytesBefore = this.bytesRead;
    let reconciled = false;
    try {
      reconciled = await this.reloadRows(stat, cause);
      return reconciled;
    } finally {
      this.reloadRunning = false;
      if (reconciled && !this.stopped) {
        this.owedReload = null; // the epoch moved past it: the file is read again as it stands
        this.reloadCauses.push(cause);
        if (!this.wakeDrain) this.options.reloaded?.({ cause, ms: Math.round(performance.now() - started), bytesRead: this.bytesRead - bytesBefore });
      }
    }
  }

  private async reloadRows(stat: { ino: number; size: number }, cause: ReloadCause): Promise<boolean> {
    this.report('reloading');
    const fresh = this.freshCore();
    fresh.ino = stat.ino;
    const old = this.core;
    if (fresh.keepRecord !== null) fresh.keepRecord = (uuid) => !old.emitted.has(uuid); // what this reload can deliver
    const whole = await this.readForward(fresh, stat.size, false);
    if (this.stopped || !whole) return false;
    const freshChain = new Set(fresh.chain);
    const retracted = old.chain.filter((uuid) => !freshChain.has(uuid));
    const produced: Produced[] = [];
    if (retracted.length > 0) {
      const id = `${cause === 'refold' ? 'refold' : 'rewrite'}:${fresh.ino}:${fresh.offset}`;
      produced.push({ source: null, key: NO_KEY, group: 0, event: { ...eventBase(fresh.ctx, id), kind: 'boundary.retraction', retractedMessageUuids: retracted, reason: cause === 'refold' ? 'transcript_branch' : 'transcript_rewritten', fallbackModel: null } });
      if (cause === 'refold') produced.push({ source: null, key: NO_KEY, group: 0, event: { ...eventBase(fresh.ctx, `${id}:notice`), kind: 'notice.posted', level: 'info', text: REFOLD_NOTICE, key: 'transcript_refold' } });
    }
    // One event group per record, its final mapping: the suppressed fresh run may have mapped a record more than once
    // while branching away from it and rejoining; only the last group, the one standing on the final chain, counts.
    const byRecord = new Map<MessageUuid, Produced[]>();
    for (const item of fresh.out) {
      if (item.source === null) continue;
      const list = byRecord.get(item.source);
      if (list === undefined || list[0].group !== item.group) byRecord.set(item.source, [item]);
      else list.push(item);
    }
    for (const uuid of fresh.chain) {
      if (!old.emitted.has(uuid)) produced.push(...(byRecord.get(uuid) ?? []));
    }
    // The fresh pass suppresses off-chain events. Only local history actually delivered before the reload
    // may keep its silent-swap delivery identity; an unseen local record must still emit if it rejoins later.
    for (const uuid of fresh.emitted) {
      if (!freshChain.has(uuid) && !old.emitted.has(uuid)) fresh.emitted.delete(uuid);
    }
    fresh.out = [];
    // B-9: the index points what it delivered at the fresh rows before the reload delivers anything
    this.options.index?.reloaded?.((uuid) => sameRow(old.rows, fresh.rows, uuid));
    this.core = fresh;
    this.reloads += 1;
    this.pass?.refuse('reload');
    this.changes += 1;
    this.deliver(produced);
    // Past the reconcile every record may be delivered again (a rewind's continuation, a branch flip back), and the old
    // core must not stay reachable through the predicate
    if (fresh.keepRecord !== null) fresh.keepRecord = () => true;
    this.flush(fresh);
    return true;
  }

  private flush(core: FollowerCore): void {
    if (this.stopped) return;
    if (core.out.length > 0) {
      this.deliver(core.out);
      core.out = [];
    }
    if (core.leaf !== this.lastFactsLeaf) {
      core.facts.leafUuid = core.leaf;
      this.lastFactsLeaf = core.leaf;
    }
    if (Object.keys(core.facts).length > 0) {
      this.sink({ t: 'facts', facts: core.facts });
      core.facts = {};
    }
  }

  // Ids name delivery occurrences: a record's first delivery keeps the backfill's ids; each later one (a rewind
  // continuation, a branch flip, a reload) carries `<uuid>@<g>` / `<uuid>@<g>#<n>` with `g` its delivery count.
  private deliver(produced: Produced[]): void {
    if (this.stopped || produced.length === 0) return;
    this.changes += 1;
    const events: SessionEvent[] = [];
    const index = this.options.index;
    let currentGroup: { source: MessageUuid; group: number; g: number } | null = null;
    for (const item of produced) {
      if (item.event.kind === 'session.started') {
        if (this.startedDelivered) continue;
        this.startedDelivered = true;
        events.push(item.event);
        index?.add(item.event, item.source === null ? null : { uuid: item.source, g: 0, record: item.record ?? null });
        continue;
      }
      if (item.source !== null) this.exitArmed = true; // a record after the last exit (X-168)
      if (item.source === null) {
        // A synthesised boundary or notice: its base id counts as its own occurrence key.
        const g: number = (this.deliveries.get(item.event.id) ?? 0) + 1;
        this.deliveries.set(item.event.id, g);
        const event = g === 1 ? item.event : { ...item.event, id: `${item.event.id}@${g}` as EventId };
        events.push(event);
        index?.add(event, null);
        continue;
      }
      if (currentGroup === null || currentGroup.source !== item.source || currentGroup.group !== item.group) {
        const g = this.deliveryCount(item.key) + 1;
        this.setDeliveryCount(item.key, g);
        currentGroup = { source: item.source, group: item.group, g };
      }
      const event = currentGroup.g === 1 ? item.event : { ...item.event, id: occurrenceId(item.event.id, item.source, currentGroup.g) };
      events.push(event);
      index?.add(event, { uuid: item.source, g: currentGroup.g, record: item.record ?? null });
    }
    index?.endBatch();
    if (this.options.keepDelivered !== false) this.delivered.push(...events);
    for (let i = 0; i < events.length; i += BATCH_SIZE) this.sink({ t: 'events', events: events.slice(i, i + BATCH_SIZE) });
  }

  private deliveryCount(key: number): number {
    const count = key < this.deliveryCounts.length ? this.deliveryCounts[key]! : 0;
    return count === 0xff ? this.manyDeliveries.get(key)! : count;
  }

  private setDeliveryCount(key: number, g: number): void {
    if (key >= this.deliveryCounts.length) {
      const grown = new Uint8Array(Math.max(key + 1, Math.ceil(this.deliveryCounts.length * 1.5), 64));
      grown.set(this.deliveryCounts);
      this.deliveryCounts = grown;
    }
    if (g >= 0xff) {
      this.deliveryCounts[key] = 0xff;
      this.manyDeliveries.set(key, g);
    } else this.deliveryCounts[key] = g;
  }

  // State is reported on every transition and whenever the chain's shape changed since the last report; nothing
  // after `stopped`.
  private report(state: FollowState, message: string | null = null): void {
    if (state === 'error') this.pass?.refuse('task');
    if (this.stopped && state !== 'stopped') return;
    const core = this.core;
    const payload: FollowerEvent = { t: 'state', state, chainLength: core.chain.length, leafUuid: core.leaf, gap: core.gap, skippedLines: core.skippedLines, message };
    const key = JSON.stringify(payload);
    if (state === this.phase && key === this.lastReported) return;
    this.phase = state;
    this.lastReported = key;
    this.sink(payload);
  }
}

// B-9: whether a fresh read holds a row with the bytes the old reading's row had
const sameRow = (old: RowTable, fresh: RowTable, uuid: MessageUuid): boolean => {
  const before = old.find(uuid);
  const after = fresh.find(uuid);
  return before !== NO_KEY && after !== NO_KEY && old.lengthOf(before) === fresh.lengthOf(after) && old.fingerprintOf(before) === fresh.fingerprintOf(after);
};

// A string of `length` one-byte characters, priced as index-footprint.ts prices a string
const oneByteString = (length: number): number => Math.ceil((WORD + 8 + length) / 8) * 8;

// What a wake's drain came to (§10), by the last look at the file (IX-29): one that failed or was cut short is `failed`,
// and one that found no file is `absent` whatever an earlier reload in it did (wave C's review of R9); otherwise a reload
// in it makes it a `rebuild` (with the first one's cause), and any byte read a catch-up
function wakeReport(outcome: SyncOutcome, causes: readonly ReloadCause[], bytesRead: number): WakeReport {
  if (outcome === 'failed' || outcome === 'interrupted') return { kind: 'failed', cause: outcome === 'interrupted' ? 'interrupted' : null, bytesRead };
  if (outcome === 'absent') return { kind: 'absent', cause: null, bytesRead };
  if (causes.length > 0) return { kind: 'rebuild', cause: causes[0]!, bytesRead };
  return { kind: bytesRead > 0 ? 'caught-up' : 'hit', cause: null, bytesRead };
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// `<uuid>` → `<uuid>@<g>`, `<uuid>#<n>` → `<uuid>@<g>#<n>`; an id of another form (the synthetic start) gets `@<g>`.
function occurrenceId(id: EventId, uuid: MessageUuid, g: number): EventId {
  const plain: string = id;
  if (plain === (uuid as string)) return `${uuid}@${g}` as EventId;
  if (plain.startsWith(`${uuid}#`)) return `${uuid}@${g}${plain.slice(uuid.length)}` as EventId;
  return `${plain}@${g}` as EventId;
}
