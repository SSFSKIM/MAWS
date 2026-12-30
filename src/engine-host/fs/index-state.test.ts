// The index side's fold state as plain bytes (docs/doperpowers/specs/2026-12-19-stored-index-design.md, SB-3 and SB-3a;
// M1): the index's state is written to a checkpoint and restored from it, and the restored object, given the same further
// input a load's suffix gives it (SB-4), ends in the state and gives the answers the original does given that input. The
// strongest cheap proof is the state's bytes: those of (original + continuation) equal those of (restored + the same
// continuation), and the answers the index serves match. A state carries only bytes the fold wrote, never an allocation's
// unused tail (SB-3a), and a truncated one throws rather than restoring half an object. The rows and the whole fold, over
// real follows of the recorded transcripts, are index-store-differential.test.ts's. Synthetic content only.
import { describe, expect, it } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { CRON_HISTORY_BYTES } from '@shared/graph/history-window';
import type { MessageUuid, SessionId } from '@shared/graph/ids';
import type { TranscriptRecord } from '@shared/wire/transcript';
import { seeded } from '../../../test/support/index-shadow';
import type { DeliveryOrigin } from './chain-follower';
import { CheckpointFormatError, CheckpointReader, CheckpointWriter } from './checkpoint-bytes';
import { derivedId, type ByteWriter } from './index-form';
import { NO_KEY, RowTable, UuidKeys, type RowFields } from './row-columns';
import { TranscriptIndex, type TranscriptIndexOptions } from './transcript-index';

const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;
const sizeOf = (i: number) => 40 + ((i * 7919) % 600);

// What a follow does to its index, in order: a delivered event, the end of a delivery, a dormant follow's compaction, and
// the follower numbering a uuid that is no source (a parent it read), which a shared numbering holds beside the sources
type Op = { add: SessionEvent; origin: DeliveryOrigin | null } | { end: true } | { compact: true } | { intern: string };

function apply(index: TranscriptIndex, keys: UuidKeys | null, ops: readonly Op[]): void {
  for (const op of ops) {
    if ('add' in op) index.add(op.add, op.origin);
    else if ('end' in op) index.endBatch();
    else if ('compact' in op) index.compact();
    else keys?.intern(op.intern);
  }
}

// The state of an index, with its shared numbering first when it has one (M2b: the keys are restored before what names them)
function stateOf(index: TranscriptIndex, keys: UuidKeys | null): Buffer {
  const w = new CheckpointWriter();
  keys?.writeState(w);
  index.writeState(w);
  return w.finish();
}

function restored(bytes: Buffer, shared: boolean, options: TranscriptIndexOptions = {}): { index: TranscriptIndex; keys: UuidKeys | null } {
  const r = new CheckpointReader(bytes);
  const keys = shared ? UuidKeys.readState(r) : null;
  const index = TranscriptIndex.readState(r, { ...options, ...(keys !== null && { keys }) });
  r.end();
  return { index, keys };
}

// Everything the index answers, over every occurrence: what a page, a cursor, a seek and the two lookups read
function answers(index: TranscriptIndex, records: Map<string, TranscriptRecord>, agents: readonly string[]): unknown {
  const n = index.occurrences;
  const ids = new Set<string>(['no-such-id']);
  const messages = new Set<string>(['no-such-message']);
  const per = [];
  for (let p = 0; p < n; p++) {
    const fields = index.fields(p);
    ids.add(fields.id);
    for (const uuid of [fields.messageUuid, fields.userMessageUuid, fields.targetMessageUuid]) if (uuid !== null) messages.add(uuid);
    const source = index.sourceOf(p);
    const record = source === null ? null : (records.get(source) ?? null);
    per.push({ fields, id: index.idAt(p), source, formBytes: index.formBytes(p), run: index.rowRun(p, n), lost: index.lostAt(p), event: JSON.stringify(index.decode(p, record)) });
  }
  const lookups = [];
  for (const count of new Set([0, 1, n >> 2, n >> 1, n - 1, n].filter((c) => c >= 0 && c <= n))) {
    for (const start of new Set([0, Math.min(1, count), count >> 1, count])) for (const bytes of [CRON_HISTORY_BYTES, 1200]) lookups.push(index.cronHistoryAt(count, start, sizeOf, bytes));
    for (const agent of agents) for (const hard of [null, 1500]) lookups.push(index.agentSliceAt(count, agent, hard, sizeOf));
  }
  return {
    n,
    lost: index.lost,
    stats: index.formStats(),
    per,
    positions: [...ids].map((id) => [id, index.position(id), index.position(`${id}@7`), index.position(`${id}#3`)]),
    firsts: [...messages].map((uuid) => [uuid, index.firstMessage(uuid)]),
    lookups,
  };
}

// The round trip at `cut`: the original takes the first `cut` ops and is written; a restore of it writes the same bytes;
// both then take the rest, and end in the same state and the same answers
function expectContinues(ops: readonly Op[], cut: number, options: { shared: boolean; agents: readonly string[]; records: Map<string, TranscriptRecord>; check?: boolean }): void {
  const keysA = options.shared ? new UuidKeys() : null;
  const a = new TranscriptIndex({ check: options.check ?? false, ...(keysA !== null && { keys: keysA }) });
  apply(a, keysA, ops.slice(0, cut));
  const written = stateOf(a, keysA);
  const b = restored(written, options.shared, { check: options.check ?? false });
  expect(stateOf(b.index, b.keys).equals(written), 'a restore writes what it read').toBe(true);
  expect(answers(b.index, options.records, options.agents)).toEqual(answers(a, options.records, options.agents));
  apply(a, keysA, ops.slice(cut));
  apply(b.index, b.keys, ops.slice(cut));
  expect(stateOf(b.index, b.keys).equals(stateOf(a, keysA)), `the state after continuing from ${cut} of ${ops.length}`).toBe(true);
  expect(answers(b.index, options.records, options.agents)).toEqual(answers(a, options.records, options.agents));
}

// A seeded sequence of what a follow delivers: rows (often new, now and then one delivered again under a later delivery
// count, with gaps in the counts), ids derived from their row and ids that are not, events with no row, every placement
// field the lookups read (turns with and without prompts, rewinds, retractions, supersessions, cron calls and results,
// agents by task and by agent id, exits), seqs, times that are not their row's, tool use ids in two-byte text, a uuid
// named before its row exists, the shared numbering's other keys, and the odd compaction
function generated(seed: number, steps: number): { ops: Op[]; records: Map<string, TranscriptRecord>; agents: string[] } {
  const random = seeded(seed);
  const pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const chance = (p: number) => random() < p;
  const ops: Op[] = [];
  const records = new Map<string, TranscriptRecord>();
  const messages: string[] = ['m-free-0'];
  const toolIds: string[] = ['toolu-0'];
  const agents = ['agent-a', 'agent-b', 'task-c'];
  const turnIds: string[] = [];
  const rowUuids: string[] = [];
  const groups = new Map<string, number>(); // each row's last delivery count
  let row: { uuid: string; record: TranscriptRecord | null; g: number; n: number } | null = null;
  let rows = 0;
  for (let p = 0; p < steps; p++) {
    if (chance(0.25)) row = null;
    else if (row === null || chance(0.35)) {
      if (rowUuids.length > 3 && chance(0.12)) {
        // a row delivered again, under a later delivery count (a gap in the counts now and then)
        const uuid = pick(rowUuids);
        const g = (groups.get(uuid) ?? 1) + (chance(0.7) ? 1 : 2); // a later count each time, one skipped now and then
        groups.set(uuid, g);
        row = { uuid, record: chance(0.05) ? null : records.get(uuid)!, g, n: 0 }; // now and then a run whose record did not reach delivery
      } else {
        rows += 1;
        const uuid = chance(0.7) ? randomFrom(random) : `row-${seed}-${rows}`;
        const at = chance(0.1) ? 'not a time' : `2026-12-01T00:${String(rows % 60).padStart(2, '0')}:00.000Z`;
        const record = { type: chance(0.5) ? 'assistant' : 'user', uuid, parentUuid: rowUuids.at(-1) ?? null, timestamp: at, message: { content: `text of ${uuid} ${'t'.repeat(Math.floor(random() * 80))}`, items: [{ a: uuid }, { b: `${uuid}-item` }] } } as unknown as TranscriptRecord;
        records.set(uuid, record);
        rowUuids.push(uuid);
        messages.push(uuid);
        row = { uuid, record: chance(0.05) ? null : record, g: 1, n: 0 };
        if (typeof record.parentUuid === 'string') ops.push({ intern: record.parentUuid });
        if (chance(0.2)) ops.push({ intern: `parent-only-${seed}-${p}` });
      }
    }
    if (chance(0.1)) messages.push(`m-free-${p}`);
    if (chance(0.05)) messages.push(`row-${seed}-${rows + 1 + Math.floor(random() * 3)}`); // a row to come
    if (chance(0.3)) toolIds.push(chance(0.2) ? `ツール-${p}` : `toolu-${p}`);
    const message = (): string | null => (chance(0.1) ? null : row !== null && chance(0.6) ? row.uuid : pick(messages));
    const lane = chance(0.15) ? { agentId: pick(agents) } : chance(0.05) ? { parentToolUseId: pick(toolIds) } : {};
    const roll = random();
    const body: Record<string, unknown> =
      roll < 0.16
        ? { kind: 'turn.started', userMessageUuid: chance(0.15) ? null : chance(0.2) ? pick(messages) : (row?.uuid ?? pick(messages)), ...lane }
        : roll < 0.32
          ? { kind: 'tool.use', toolName: pick(['CronCreate', 'CronDelete', 'Read', `Tool${Math.floor(random() * 30)}`]), toolUseId: chance(0.1) ? null : chance(0.6) ? toolIds.at(-1) : pick(toolIds), messageUuid: message(), ...lane }
          : roll < 0.46
            ? { kind: 'tool.result', toolUseId: pick(toolIds), messageUuid: message(), structured: p % 2 ? { backgroundTaskId: `job-${p}` } : null, ...(chance(0.15) ? lane : {}) }
            : roll < 0.52
              ? { kind: 'boundary.rewind', targetMessageUuid: chance(0.15) && turnIds.length > 0 ? `e${pick(turnIds)}` : pick(messages) }
              : roll < 0.56
                ? { kind: 'boundary.retraction', retractedMessageUuids: messages.filter(() => chance(0.08)) }
                : roll < 0.62
                  ? { kind: 'assistant.block.complete', messageUuid: message(), supersedes: chance(0.3) ? [pick(messages)] : [], ...lane }
                  : roll < 0.68
                    ? { kind: 'process.exited', ...(chance(0.2) ? { agentId: pick(agents) } : {}), ...(chance(0.3) ? { taskId: pick(agents) } : {}) }
                    : roll < 0.76
                      ? { kind: 'task.notification', taskId: pick(agents), ...lane }
                      : { kind: 'assistant.text', messageUuid: message(), ...lane };
    // the payload: values placed from the row (its text, an item, an id), values kept, and a number or two
    const shown = row === null ? null : (records.get(row.uuid) as unknown as { message: { content: string; items: unknown[] } });
    if (shown !== null && chance(0.7)) Object.assign(body, { text: shown.message.content, item: shown.message.items[chance(0.5) ? 0 : 1] });
    if (chance(0.3)) Object.assign(body, { note: pick(['short', 'kept inline because it is somewhat longer than forty characters', `n${p}`]), count: chance(0.5) ? p : p + 0.5 });
    const promptless = body.kind === 'turn.started' && body.userMessageUuid === null;
    let id: string;
    if (row !== null && !promptless && chance(0.85)) id = derivedId(row.uuid, row.g, row.n++);
    else id = promptless && turnIds.length > 0 && chance(0.4) ? pick(turnIds) : `ev-${seed}-${p}`;
    if (promptless) turnIds.push(id);
    const at = row !== null && chance(0.85) ? (records.get(row.uuid)!.timestamp as string) : `2026-12-02T00:00:${String(p % 60).padStart(2, '0')}.000Z`;
    const event = { id, sessionId: SESSION, at, seq: chance(0.2) ? p : null, agentId: null, parentToolUseId: null, ...body } as unknown as SessionEvent;
    ops.push({ add: event, origin: row === null ? null : { uuid: row.uuid as MessageUuid, g: row.g, record: row.record } });
    if (chance(0.3)) ops.push({ end: true });
    if (chance(0.02)) ops.push({ compact: true });
  }
  ops.push({ end: true });
  return { ops, records, agents: [...agents, 'no-such-agent'] };
}

// A canonical uuid from the seeded stream, so a run is the same every time
function randomFrom(random: () => number): string {
  const hex = Array.from({ length: 32 }, () => Math.floor(random() * 16).toString(16)).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const cutsOf = (ops: readonly Op[]) => [...new Set([0, 1, Math.floor(ops.length / 3), Math.floor(ops.length / 2), ops.length - 1, ops.length])];

describe('the index state, restored, continues as the original does (SB-3, SB-4)', () => {
  it.each([3, 4])('over a seeded delivery sequence, own numbering and shared (seed %i)', (seed) => {
    const { ops, records, agents } = generated(seed, 260);
    for (const shared of [false, true]) for (const cut of cutsOf(ops)) expectContinues(ops, cut, { shared, records, agents, check: seed % 4 === 0 });
  });
});

describe('a state carries only the bytes the fold wrote (SB-3a)', () => {
  // A marker no field writes: a run of 0xF7 (no UTF-8 starts with it, and a run of it is no number the fold keeps)
  const MARK = 0xf7;
  const marked = (view: ArrayBufferView, from: number) => new Uint8Array(view.buffer, view.byteOffset + from, view.byteLength - from).fill(MARK);
  const holdsMark = (bytes: Buffer) => bytes.includes(Buffer.alloc(12, MARK));

  it("writes no allocation's spare capacity: arenas to their used length, columns to their used count", () => {
    const { ops } = generated(3, 200);
    const keys = new UuidKeys();
    const index = new TranscriptIndex({ keys });
    apply(index, keys, ops);
    const inside = index as unknown as { arena: ByteWriter; idArena: ByteWriter; cols: Record<string, ArrayBufferView & { BYTES_PER_ELEMENT: number }>; count: number; numbered: Uint8Array; sourceSpan: number; sourceFirst: Int32Array; sourceMessage: Int32Array; lookups: { messageTurns: Int32Array; exits: { buf: Int32Array; length: number } } };
    expect(inside.arena.capacity).toBeGreaterThan(inside.arena.length);
    marked(inside.arena.buf, inside.arena.length);
    marked(inside.idArena.buf, inside.idArena.length);
    for (const column of Object.values(inside.cols)) {
      expect(column.byteLength).toBeGreaterThan(inside.count * column.BYTES_PER_ELEMENT);
      marked(column, inside.count * column.BYTES_PER_ELEMENT);
    }
    marked(inside.numbered, inside.sourceSpan);
    marked(inside.sourceFirst, inside.sourceSpan * 4);
    marked(inside.sourceMessage, inside.sourceSpan * 4);
    marked(inside.lookups.exits.buf, inside.lookups.exits.length * 4);
    marked(inside.lookups.messageTurns, Math.min(inside.sourceSpan, inside.lookups.messageTurns.length) * 4);
    const keysInside = keys as unknown as { words: Int32Array; count: number };
    marked(keysInside.words, keysInside.count * 16);
    const w = new CheckpointWriter();
    keys.writeState(w);
    index.writeState(w);
    expect(holdsMark(w.finish())).toBe(false);
  });

  it('writes no spare capacity of the row table or its string arena', () => {
    const keys = new UuidKeys();
    const table = new RowTable(keys);
    for (let i = 0; i < 100; i++) table.add(keys.intern(`row-${i}`), { ...rowFields(seeded(i)), messageId: `msg_${i}`, agentId: i % 3 === 0 ? `agent-${i}` : null });
    const inside = table as unknown as { capacity: number; parent: Int32Array; fingerprints: Uint32Array; strings: { bytes: Buffer; used: number; starts: Uint32Array; count: number } };
    expect(inside.capacity).toBeGreaterThan(100);
    // (`lengths` is left as it is: a key number with no row is one whose length is 0, which is how the used count is found)
    for (const column of [inside.parent, inside.fingerprints]) marked(column, 100 * 4);
    expect(inside.strings.bytes.length).toBeGreaterThan(inside.strings.used);
    marked(inside.strings.bytes, inside.strings.used);
    marked(inside.strings.starts, (inside.strings.count + 1) * 4);
    const w = new CheckpointWriter();
    table.writeState(w);
    expect(holdsMark(w.finish())).toBe(false);
  });
});

// A row's fields from a seeded stream (row-columns.test.ts's mix), its links left to the caller
function rowFields(random: () => number): RowFields {
  return {
    parent: NO_KEY,
    type: random() < 0.05 ? `custom-${Math.floor(random() * 5)}` : (['user', 'assistant', 'attachment', 'system', 'progress'] as const)[Math.floor(random() * 5)]!,
    messageId: random() < 0.4 ? `msg_${Math.floor(random() * 50)}` : null,
    sourceToolAssistant: NO_KEY,
    agentId: random() < 0.1 ? `agent-${Math.floor(random() * 3)}` : null,
    flags: Math.floor(random() * 0x1000),
    delivery: ([null, 'tail', 'interleave'] as const)[Math.floor(random() * 3)]!,
    timestamp: random() < 0.05 ? null : random() < 0.05 ? 'not a time' : new Date(Date.UTC(2026, 0, 1) + Math.floor(random() * 1e10)).toISOString(),
    offset: Math.floor(random() * 2 ** 31),
    length: 10 + Math.floor(random() * 5000),
    fingerprint: Math.floor(random() * 2 ** 32),
  };
}

describe('a malformed state throws, never restores half an object (fails closed)', () => {
  const { ops } = generated(7, 160);
  const build = () => {
    const keys = new UuidKeys();
    const index = new TranscriptIndex({ keys });
    apply(index, keys, ops);
    return { keys, index };
  };

  it('a truncated state, cut anywhere', () => {
    const { keys, index } = build();
    const bytes = stateOf(index, keys);
    const random = seeded(11);
    const cuts = new Set([0, 1, bytes.length - 1, ...Array.from({ length: 150 }, () => Math.floor(random() * bytes.length))]);
    for (const cut of cuts) expect(() => restored(bytes.subarray(0, cut), true), `cut at ${cut} of ${bytes.length}`).toThrow(CheckpointFormatError);
    expect(() => restored(Buffer.concat([bytes, Buffer.from([0])]), true)).toThrow(CheckpointFormatError); // a byte left over
  });
});

