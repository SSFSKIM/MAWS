// The transcript index beside its answers (docs/doperpowers/specs/2026-12-12-transcript-index-design.md): its rows'
// fingerprints (B-8), its report, which moves with what it holds and not with a transcript's payload (B-16), and a wake's
// catch-up (M2b). The index's answers against the log are the index-differential suites'.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId, SessionId } from '@shared/graph/ids';
import { TRANSCRIPT_FIXTURE_DIR } from '../../../test/support/fixtures';
import { sessionOf } from '../../../test/support/index-differential';
import { loadTranscriptLines } from '../../../test/support/load-transcript';
import { MemoryFileReader } from '../../../test/support/memory-reader';
import { ChainFollower } from './chain-follower';
import { Follow, QuietFollow } from './follow';
import type { TranscriptIndex } from './transcript-index';

const SESSION = 'bdb23713-2f6c-40f3-8b18-b41a667a64e3' as SessionId;

describe('rows carry a fingerprint of their line (B-8)', () => {
  it('records CRC-32 of each row\'s whole line, leading NULs included', async () => {
    const bytes = readFileSync(join(TRANSCRIPT_FIXTURE_DIR, 'w1-compact.jsonl'));
    const nul = Buffer.concat([Buffer.from([0, 0]), Buffer.from(`${JSON.stringify({ type: 'system', subtype: 'informational', uuid: 'nul-led-row-uuid-0001', parentUuid: null, content: 'x' })}\n`)]);
    const reader = new MemoryFileReader(Buffer.concat([bytes, nul]));
    const follower = new ChainFollower(reader, sessionOf(bytes), null, () => {});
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
  it('moves with what the index holds, not with the payload: ten times the text changes no term', async () => {
    const reports = [];
    for (const payload of [200, 2_000]) {
      const f = new Follow({ appSessionId: 'app-index' as AppSessionId, sessionId: SESSION, agent: null, reader: new MemoryFileReader(transcript(40, payload)), emit: () => true, index: { check: true }, shadow: 'throw' });
      await f.started;
      reports.push(f.indexReport()!);
      f.stop();
    }
    expect(reports[0]!.occurrences).toBeGreaterThan(200);
    expect(reports[1]).toEqual(reports[0]);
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
