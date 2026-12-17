// The transcript index's occurrence table (docs/doperpowers/specs/2026-12-12-transcript-index-design.md, M1a): filled as a
// follow delivers, beside its log, it answers each occurrence's placement fields, an id's position and a message's first
// position from the table alone, and each event from its form and its row's bytes read again (B-1), over every recorded
// transcript, appended in pieces and reloaded. Its report (B-16) moves with what it holds, not with a transcript's payload.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { SessionEvent } from '@shared/graph/events';
import { CRON_HISTORY_BYTES, cronHistoryAt } from '@shared/graph/history-window';
import type { AgentId, AppSessionId, EventId, SessionId } from '@shared/graph/ids';
import { holdProbe, readProbe } from '@shared/perf/counters';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { loadTranscriptLines } from '../../../test/support/load-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { ChainFollower, parseLine, type FollowerEvent } from './chain-follower';
import { Follow, messageOf, QuietFollow } from './follow';
import { agentSliceAt } from './history-answer';
import { placementFieldsOf, type TranscriptIndex } from './transcript-index';

const FIXTURES = readdirSync(TRANSCRIPT_FIXTURE_DIR).filter((name) => name.endsWith('.jsonl')).sort();
const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;

function sessionOf(bytes: Buffer): SessionId {
  for (const line of bytes.toString('utf8').split('\n')) {
    const match = /"sessionId":"([^"]+)"/.exec(line);
    if (match) return match[1] as SessionId;
  }
  return SESSION;
}

// Each uuid's line, as the follower keeps it: the first line that carries it (a uuid is written once)
function linesByUuid(...versions: Buffer[]): Map<string, Buffer> {
  const lines = new Map<string, Buffer>();
  for (const bytes of versions) {
    let start = 0;
    for (let end = bytes.indexOf(0x0a); end !== -1; start = end + 1, end = bytes.indexOf(0x0a, start)) {
      const line = bytes.subarray(start, end);
      const record = parseLine(line);
      if (typeof record?.uuid === 'string' && !lines.has(record.uuid)) lines.set(record.uuid, Buffer.from(line));
    }
  }
  return lines;
}

// A follow that keeps its log beside the index (one that sends events: M2's history follow keeps none), so the table is
// compared with it
function follow(reader: MemoryFileReader, sessionId: SessionId): Follow {
  return new Follow({ appSessionId: 'app-index' as AppSessionId, sessionId, agent: null, reader, emit: () => true, index: { check: true }, shadow: 'throw' }); // its log kept beside the index, as only the shadow keeps one (M4)
}

// Every occurrence of the table against the log: its fields, its id and the id's position, the first position of each
// message, and the event rebuilt from its form and a fresh parse of its row's line
function expectTableMatchesLog(index: TranscriptIndex, log: readonly SessionEvent[], lines: Map<string, Buffer>): void {
  expect(index.occurrences).toBe(log.length);
  const last = new Map<string, number>();
  log.forEach((event, p) => last.set(event.id, p));
  const firstMessage = new Map<string, number>();
  for (let p = 0; p < log.length; p++) {
    const event = log[p]!;
    expect(index.fields(p)).toEqual(placementFieldsOf(event));
    expect(index.idAt(p)).toBe(event.id);
    expect(index.position(event.id)).toBe(last.get(event.id));
    const message = messageOf(event);
    if (message !== null && !firstMessage.has(message)) firstMessage.set(message, p);
    const source = index.sourceOf(p);
    const line = source === null ? null : lines.get(source);
    if (source !== null) expect(line, `${event.kind} ${event.id}`).toBeDefined();
    const record = line === null || line === undefined ? null : parseLine(line);
    expect(JSON.stringify(index.decode(p, record))).toBe(JSON.stringify(event));
  }
  for (const [message, p] of firstMessage) expect(index.firstMessage(message)).toBe(p);
  expect(index.firstMessage('no-such-message')).toBe(-1);
  for (const unknown of ['no-such-id', `${log.at(-1)?.id ?? 'x'}@999`, `${log.at(-1)?.id ?? 'x'}#999`]) expect(index.position(unknown)).toBeUndefined();
  expectLookupsMatchWalks(index, log);
}

// The table's two whole-history lookups against the walks they stand for (cronHistoryAt, agentSliceAt), over prefixes of
// the log as placement asks them (the index as it stood when a request was taken), each event sized alike on both sides
function expectLookupsMatchWalks(index: TranscriptIndex, log: readonly SessionEvent[]): void {
  const sizeOf = (i: number) => 40 + ((i * 7919) % 600);
  const agents = new Set<string>(['no-such-agent']);
  for (const event of log) for (const id of [event.agentId, (event as { taskId?: unknown }).taskId]) if (typeof id === 'string') agents.add(id);
  const n = log.length;
  for (const count of new Set([0, 1, Math.floor(n / 3), Math.floor(n / 2), n - 1, n].filter((c) => c >= 0 && c <= n))) {
    const prefix = log.slice(0, count);
    for (const start of new Set([0, Math.min(1, count), Math.floor(count / 2), count])) {
      for (const bytes of [CRON_HISTORY_BYTES, 1500]) expect(index.cronHistoryAt(count, start, sizeOf, bytes), `crons of ${count} before ${start}`).toEqual(cronHistoryAt(prefix, start, sizeOf, bytes));
    }
    for (const agent of agents) for (const hard of [null, 2500]) expect(index.agentSliceAt(count, agent, hard, sizeOf), `${agent}'s slice of ${count}`).toEqual(agentSliceAt(prefix, agent as AgentId, hard, sizeOf));
  }
}

describe('the occurrence table, filled at delivery (M1a)', () => {
  it.each(FIXTURES)('answers %s from the table as the log does', async (name) => {
    const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name));
    const reader = new MemoryFileReader(bytes);
    const f = follow(reader, sessionOf(bytes));
    await f.started;
    expect(f.log.length).toBeGreaterThan(0);
    expect(f.log.every((event) => Object.isFrozen(event))).toBe(true); // the check froze what it encoded (B-18), and nothing wrote to it after
    expectTableMatchesLog(f.transcriptIndex!, f.log, linesByUuid(bytes));
  });

  it('stays in step with the log through appends in pieces and a reload, ids of later deliveries included', async () => {
    for (const name of ['rewind-real.jsonl', 'w1-compact.jsonl', 'w1-steer-next-disk.jsonl']) {
      const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, name));
      const reader = new MemoryFileReader(bytes.subarray(0, Math.floor(bytes.length / 3)));
      const f = follow(reader, sessionOf(bytes));
      await f.started;
      // the rest in uneven pieces, a line torn across two of them
      for (let at = Math.floor(bytes.length / 3), step = 997; at < bytes.length; at += step, step = step * 3 + 1) {
        reader.append(bytes.subarray(at, Math.min(bytes.length, at + step)));
        await f.poke();
      }
      // the engine's rewrite: a new file without a run of records in the middle, so the reload retracts them and later
      // records come again under ids that carry their delivery count
      const lines = bytes.toString('utf8').split('\n');
      const cut = Math.floor(lines.length / 2);
      const rewritten = Buffer.from([...lines.slice(0, cut), ...lines.slice(cut + 3)].join('\n'));
      reader.replace(rewritten);
      await f.poke();
      expect(f.state).toBe('following');
      expectTableMatchesLog(f.transcriptIndex!, f.log, linesByUuid(bytes, rewritten));
      f.stop();
    }
  });

  it('after a reload, records reach the index again: an appended row and a row delivered again both have their source', async () => {
    const at = (n: number) => new Date(Date.UTC(2026, 11, 1, 0, 0, n)).toISOString();
    const row = (uuid: string, parentUuid: string | null, type: 'user' | 'assistant', n: number) => JSON.stringify(type === 'user'
      ? { type, uuid, parentUuid, cwd: '/work/a', sessionId: SESSION, timestamp: at(n), message: { role: 'user', content: `prompt ${uuid}` } }
      : { type, uuid, parentUuid, sessionId: SESSION, timestamp: at(n), message: { id: `msg-${uuid}`, role: 'assistant', content: [{ type: 'text', text: `reply ${uuid}` }] } });
    const head = [row('u1-0000000000', null, 'user', 1), row('a1-0000000000', 'u1-0000000000', 'assistant', 2), row('u2-0000000000', 'a1-0000000000', 'user', 3), row('a2-0000000000', 'u2-0000000000', 'assistant', 4)];
    const bytes = Buffer.from(`${head.join('\n')}\n`);
    const reader = new MemoryFileReader(bytes);
    const f = follow(reader, SESSION);
    await f.started;
    reader.replace(bytes); // another inode, the same rows: a reload that delivers nothing new
    await f.poke();
    const reloadedAt = f.log.length;
    // a sibling of u2 (it branches away from u2 and a2), then a child of a2 (it flips back, delivering u2 and a2 again)
    const more = [row('u3-0000000000', 'a1-0000000000', 'user', 5), row('a3-0000000000', 'a2-0000000000', 'assistant', 6)];
    for (const line of more) {
      reader.append(`${line}\n`);
      await f.poke();
    }
    const index = f.transcriptIndex!;
    const after = f.log.slice(reloadedAt).map((event, i) => ({ event, p: reloadedAt + i }));
    const rowEvents = after.filter(({ event }) => /^(u|a)\d-/.test(event.id));
    expect(rowEvents.map(({ event }) => event.id)).toEqual(expect.arrayContaining(['u3-0000000000', 'u2-0000000000@2', 'a2-0000000000@2', 'a3-0000000000']));
    for (const { event, p } of rowEvents) expect(index.sourceOf(p), event.id).not.toBeNull();
    expect(index.holdsRecord).toBe(false); // no parse outlives its delivery
    expectTableMatchesLog(index, f.log, linesByUuid(bytes, Buffer.from(`${more.join('\n')}\n`)));
  });

  it('keeps the service\'s own events, which have no row, whole and in the log\'s order', async () => {
    const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, 'sdk-unended.jsonl'));
    const reader = new MemoryFileReader(bytes);
    const f = follow(reader, sessionOf(bytes));
    await f.started;
    const progress = { id: 'workflow:task-1:progress' as EventId, sessionId: SESSION, at: '2026-12-12T00:00:00.000Z', seq: null, agentId: null, parentToolUseId: null, kind: 'workflow.progress', taskId: 'task-1', workflowName: null, progress: { step: 2 } } as unknown as SessionEvent;
    f.deliver([progress]);
    const index = f.transcriptIndex!;
    expect(index.occurrences).toBe(f.log.length);
    const p = index.position('workflow:task-1:progress')!;
    expect(f.log[p]).toBe(progress);
    expect(index.sourceOf(p)).toBeNull();
    expect(index.decode(p, null)).toEqual(progress);
    expect(index.fields(p).taskId).toBe('task-1');
  });

  it('is let go, outside a check, when it cannot take an event, and the follow goes on from its log', async () => {
    const reader = new MemoryFileReader(readFileSync(join(TRANSCRIPT_FIXTURE_DIR, 'sdk-unended.jsonl')));
    const f = new Follow({ appSessionId: 'app-unchecked' as AppSessionId, sessionId: SESSION, agent: null, reader, emit: () => true, index: true, shadow: 'throw' }); // one that keeps its log (the shadow's, M4)
    await f.started;
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const release = holdProbe();
    const odd = { id: 'workflow:odd' as EventId, sessionId: SESSION, at: '2026-12-12T00:00:00.000Z', seq: null, agentId: null, parentToolUseId: null, kind: 'workflow.progress', taskId: 'task-2', workflowName: null, progress: { count: 1n } } as unknown as SessionEvent;
    f.deliver([odd]);
    expect(f.transcriptIndex).toBeNull();
    expect(f.log.at(-1)).toBe(odd);
    expect(said).toHaveBeenCalledWith('[fs] transcript index let go taking an event: TypeError');
    expect(readProbe()?.counters['fs.index.dropped']?.n).toBe(1); // IX-18
    release();
    said.mockRestore();
  });

  it('is let go when its follow stops, and built only where asked', async () => {
    const reader = new MemoryFileReader(readFileSync(join(TRANSCRIPT_FIXTURE_DIR, 'sdk-unended.jsonl')));
    const indexed = follow(reader, SESSION);
    const plain = new Follow({ appSessionId: 'app-plain' as AppSessionId, sessionId: SESSION, agent: null, reader, emit: () => true, quiet: true });
    await Promise.all([indexed.started, plain.started]);
    expect(plain.transcriptIndex).toBeNull();
    expect(plain.indexReport()).toBeNull();
    expect(indexed.indexReport()?.occurrences).toBe(indexed.log.length);
    indexed.stop();
    expect(indexed.transcriptIndex).toBeNull();
  });
});

describe('rows carry a fingerprint of their line (B-8)', () => {
  it('records CRC-32 of each row\'s whole line, leading NULs included', async () => {
    const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, 'w1-compact.jsonl'));
    const nul = Buffer.concat([Buffer.from([0, 0]), Buffer.from(`${JSON.stringify({ type: 'system', subtype: 'informational', uuid: 'nul-led-row-uuid-0001', parentUuid: null, content: 'x' })}\n`)]);
    const reader = new MemoryFileReader(Buffer.concat([bytes, nul]));
    const out: FollowerEvent[] = [];
    const follower = new ChainFollower(reader, sessionOf(bytes), null, (event) => out.push(event));
    await follower.start();
    const skeletons = follower.snapshot().skeletons;
    expect(skeletons.size).toBeGreaterThan(10);
    const all = Buffer.concat([bytes, nul]);
    for (const skeleton of skeletons.values()) expect(skeleton.fingerprint).toBe(crc32(all.subarray(skeleton.offset, skeleton.offset + skeleton.length)));
    expect(skeletons.get('nul-led-row-uuid-0001' as never)?.length).toBe(nul.length - 1);
  });
});

// A transcript of `turns` turns whose prompts, replies and tool output are `payload` bytes each
function transcript(turns: number, payload: number): Buffer {
  const lines: string[] = [];
  const text = (seed: number) => 'word '.repeat(Math.ceil(payload / 5)).slice(0, payload - 6) + String(seed).padStart(6, '0');
  let parent: string | null = null;
  const uuid = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, '0')}`;
  let n = 0;
  for (let t = 0; t < turns; t++) {
    const at = new Date(Date.UTC(2026, 11, 1, 0, 0, t)).toISOString();
    const base = { isSidechain: false, userType: 'external', cwd: '/work/a', sessionId: SESSION, version: '2.1.309', timestamp: at };
    const prompt = uuid(++n);
    lines.push(JSON.stringify({ ...base, parentUuid: parent, type: 'user', uuid: prompt, message: { role: 'user', content: text(n) } }));
    const call = uuid(++n);
    lines.push(JSON.stringify({ ...base, parentUuid: prompt, type: 'assistant', uuid: call, message: { id: `msg_${t}`, role: 'assistant', content: [{ type: 'tool_use', id: `toolu_${t}`, name: 'Bash', input: { command: text(n) } }] } }));
    const result = uuid(++n);
    lines.push(JSON.stringify({ ...base, parentUuid: call, type: 'user', uuid: result, sourceToolAssistantUUID: call, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: `toolu_${t}`, content: text(n) }] }, toolUseResult: { stdout: text(n), stderr: '' } }));
    const reply = uuid(++n);
    lines.push(JSON.stringify({ ...base, parentUuid: result, type: 'assistant', uuid: reply, message: { id: `msg_${t}b`, role: 'assistant', content: [{ type: 'text', text: text(n) }], stop_reason: 'end_turn' } }));
    parent = reply;
  }
  return Buffer.from(`${lines.join('\n')}\n`);
}

describe('the index\'s report (B-16)', () => {
  it('gives back the doubling slack when compacted, answering as before and growing again', async () => {
    const f = follow(new MemoryFileReader(transcript(40, 500)), SESSION);
    await f.started;
    const index = f.transcriptIndex!;
    const before = f.indexReport()!;
    const fields = f.log.map((_, p) => index.fields(p));
    index.compact();
    const after = f.indexReport()!;
    expect(after.bytes.occurrences).toBeLessThan(before.bytes.occurrences);
    expect(after.bytes.literal).toBe(before.bytes.literal);
    expect(f.log.map((_, p) => index.fields(p))).toEqual(fields);
    const extra = { id: 'workflow:after-compact' as EventId, sessionId: SESSION, at: '2026-12-12T00:00:00.000Z', seq: null, agentId: null, parentToolUseId: null, kind: 'workflow.progress', taskId: 'task-3', workflowName: null, progress: {} } as unknown as SessionEvent;
    f.deliver([extra]);
    expect(index.position('workflow:after-compact')).toBe(f.log.length - 1);
    expect(index.decode(f.log.length - 1, null)).toEqual(extra);
  });

  it('moves with what the index holds, not with the payload: ten times the text changes no term', async () => {
    const reports = [];
    for (const payload of [200, 2_000]) {
      const f = follow(new MemoryFileReader(transcript(40, payload)), SESSION);
      await f.started;
      reports.push(f.indexReport()!);
      f.stop();
    }
    expect(reports[0]!.occurrences).toBeGreaterThan(200);
    expect(reports[1]).toEqual(reports[0]);
  });

  it('counts each term, and literal as what the forms kept', async () => {
    const f = follow(new MemoryFileReader(transcript(40, 500)), SESSION);
    await f.started;
    const report = f.indexReport()!;
    expect(report.rows).toBe(160);
    expect(report.lost).toBe(0);
    for (const term of Object.values(report.bytes)) expect(term).toBeGreaterThan(0);
    expect(report.bytes.literal).toBe(f.transcriptIndex!.formStats().literal);
  });
});

// M2b: the index numbers its source rows by the follower's uuid keys (row-columns.ts UuidKeys, shared through Follow).
// A key, once given, is never freed or renumbered for the follow's life: a reload's fresh core reads into the same keys,
// a dormant follow and its wake keep them, and a stop leaves them as they were (the follow's index goes with the stop, and
// a follow made again has keys and an index of its own). So every occurrence's source and id read the same before and
// after each of those, and each id still places where it did.
describe("the index's source numbers are the follower's keys, and outlive what the follower does (M2b)", () => {
  it('across a reload into a fresh core, a sleep and its wake, and a stop', async () => {
    const lines = loadTranscriptLines({ sessionId: SESSION, cwd: '/work/load', bytes: 256 * 1024 }).lines;
    const half = Math.floor(lines.length / 2);
    const text = (from: number, to: number) => `${lines.slice(from, to).join('\n')}\n`;
    const reader = new MemoryFileReader(text(0, half));
    const follow = new QuietFollow({ appSessionId: 'app-keys' as AppSessionId, sessionId: SESSION, agent: null, emit: () => true, index: true, reader });
    await follow.started;
    const index = follow.transcriptIndex!;
    const follower = (follow as unknown as { follower: { rowOf(uuid: string): unknown; epoch: number; keys: unknown } }).follower;
    expect((index as unknown as { sources: unknown }).sources).toBe(follower.keys); // one numbering, held once
    const seen = (n: number) => Array.from({ length: n }, (_, p) => ({ id: index.idAt(p), source: index.sourceOf(p), position: index.position(index.idAt(p)) }));
    const holds = (before: ReturnType<typeof seen>) => {
      expect(seen(before.length)).toEqual(before);
      for (const { source } of before) if (source !== null) expect(follower.rowOf(source)).toBeDefined();
    };
    const first = seen(index.occurrences);
    expect(first.filter((o) => o.source !== null).length).toBeGreaterThan(100);

    reader.replace(text(0, half + 40)); // another inode: a reload reads the file into a fresh core
    const epoch = follower.epoch;
    await follow.poke();
    expect(follower.epoch).toBe(epoch + 1);
    expect(index.lost).toBe(0);
    holds(first);
    const reloaded = seen(index.occurrences);

    expect(follow.sleep()).toBe(true); // the rows' columns and the keys compacted
    reader.append(text(half + 40, lines.length));
    await follow.wake();
    holds(reloaded);
    const woken = seen(index.occurrences);
    expect(woken.length).toBeGreaterThan(reloaded.length);
    for (const { source } of woken) if (source !== null) expect(follower.rowOf(source)).toBeDefined();

    follow.stop();
    expect(seen(woken.length)).toEqual(woken); // the stop renumbered nothing the index held
  });
});

// The wake's catch-up (the branch's xhigh review): what a dormant follow's agent appended is read page by page and each
// page delivered (rows into the index) before the next is read, as the first read does, so a wake after a long dormancy
// never holds the whole backlog's events and parses at once, nor blocks the host for one delivery of all of it.
describe("a wake's catch-up delivers page by page (M2b)", () => {
  it('a multi-page suffix is delivered in pieces of at most a page, into the index an awake poke of it makes in one', async () => {
    const PAGE = 1024 * 1024; // chain-follower.ts PAGE_BYTES
    const lines = loadTranscriptLines({ sessionId: SESSION, cwd: '/work/load', bytes: 4 * PAGE }).lines;
    const text = (from: number, to: number) => `${lines.slice(from, to).join('\n')}\n`;
    let cut = 0;
    for (let bytes = 0; bytes < PAGE / 2; cut++) bytes += Buffer.byteLength(lines[cut]!) + 1;
    const reader = new MemoryFileReader(text(0, cut));
    const follow = new QuietFollow({ appSessionId: 'app-wake-pages' as AppSessionId, sessionId: SESSION, agent: null, emit: () => true, index: true, reader });
    const awakeReader = new MemoryFileReader(text(0, cut));
    const awake = new QuietFollow({ appSessionId: 'app-wake-awake' as AppSessionId, sessionId: SESSION, agent: null, emit: () => true, index: true, reader: awakeReader });
    try {
      await Promise.all([follow.started, awake.started]);
      expect(follow.sleep()).toBe(true);
      const suffix = text(cut, lines.length);
      reader.append(suffix);
      const follower = (follow as unknown as { follower: { deliver(produced: unknown[]): void } }).follower;
      const deliver = vi.spyOn(follower as never as { deliver(produced: unknown[]): void }, 'deliver');
      const before = follow.transcriptIndex!.occurrences;
      await follow.wake();
      awakeReader.append(suffix);
      await awake.poke(); // the same bytes, read by an awake follow's catch-up (one delivery)
      const batches = deliver.mock.calls.map(([produced]) => produced.length).filter((n) => n > 0);
      const pages = Math.ceil(Buffer.byteLength(suffix) / PAGE);
      expect(pages).toBeGreaterThanOrEqual(3);
      expect(batches.length).toBeGreaterThanOrEqual(pages); // a delivery a page, not one for the backlog
      const total = batches.reduce((a, b) => a + b, 0);
      expect(Math.max(...batches)).toBeLessThan((total * 2) / pages); // none near the whole backlog
      const index = follow.transcriptIndex!;
      const other = awake.transcriptIndex!;
      expect(index.occurrences).toBeGreaterThan(before);
      const occurrences = (i: TranscriptIndex) => Array.from({ length: i.occurrences }, (_, p) => ({ id: i.idAt(p), source: i.sourceOf(p) }));
      expect(occurrences(index)).toEqual(occurrences(other));
    } finally {
      follow.stop();
      awake.stop();
    }
  });
});
