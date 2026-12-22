// The long transcript the pinned engine resumes (docs/doperpowers/specs/2026-12-02-perf-under-load-design.md, M16) and M1's
// scene's stub resumes: its size, the context its last compaction leaves, and a chain the engine can walk and the store
// reads, proved on small files.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { currentChain, TranscriptRecordSchema } from '@shared/wire/transcript';
import { slugOf } from '../../src/engine-host/fs/paths';
import { HEAD_TAIL_BYTES, summarize } from '../../src/engine-host/fs/summarize';
import { appendLoadTurns, loadTranscriptLines, writeLoadTranscript, type LoadTranscriptOptions } from './load-transcript';

const SESSION = '0f0f0f0f-1111-4222-8333-444444444444';
const CWD = '/work/release-cost';
const options = (over: Partial<LoadTranscriptOptions> = {}): LoadTranscriptOptions => ({ sessionId: SESSION, cwd: CWD, title: 'Release cost: a long session', bytes: 300_000, tailBytes: 60_000, segmentBytes: 80_000, ...over });

type Row = { type: string; subtype?: string; uuid?: string; parentUuid?: string | null; logicalParentUuid?: string; sessionId?: string; cwd?: string; isCompactSummary?: boolean; message?: { role: string; content: unknown; stop_reason?: string } };
const rowsOf = (lines: string[]): Row[] => lines.map((line) => JSON.parse(line) as Row);
const bytesOf = (lines: string[]) => lines.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 0);

describe('the long transcript the pinned engine resumes', () => {
  it('is the size asked, to within one turn, and the context after its last compaction is the tail asked', () => {
    const { lines, tailBytes, compactions } = loadTranscriptLines(options());
    const total = bytesOf(lines);
    expect(total).toBeGreaterThanOrEqual(300_000);
    expect(total).toBeLessThan(300_000 + 20_000);
    const lastBoundary = lines.findLastIndex((line) => line.includes('"compact_boundary"'));
    expect(bytesOf(lines.slice(lastBoundary + 1))).toBe(tailBytes);
    expect(tailBytes).toBeGreaterThanOrEqual(60_000);
    expect(tailBytes).toBeLessThan(60_000 + 20_000);
    expect(compactions).toBe(rowsOf(lines).filter((r) => r.subtype === 'compact_boundary').length);
    expect(compactions).toBeGreaterThanOrEqual(2);
  });

  it('opens with the title prompt, and every record belongs to the session and its folder', () => {
    const rows = rowsOf(loadTranscriptLines(options()).lines);
    expect(rows[0]).toMatchObject({ type: 'user', parentUuid: null, message: { role: 'user', content: 'Release cost: a long session' } });
    for (const row of rows) expect(row).toMatchObject({ sessionId: SESSION, cwd: CWD });
  });

  it('chains from its last record back to its last compaction, which a summary follows, with every id unique', () => {
    const rows = rowsOf(loadTranscriptLines(options()).lines);
    const ids = rows.map((r) => r.uuid);
    expect(new Set(ids).size).toBe(rows.length);
    const byId = new Map(rows.map((r) => [r.uuid!, r]));
    let row: Row | undefined = rows.at(-1);
    expect(row).toMatchObject({ type: 'assistant', message: { stop_reason: 'end_turn' } });
    const walked: Row[] = [];
    while (row !== undefined) {
      walked.push(row);
      row = row.parentUuid === null || row.parentUuid === undefined ? undefined : byId.get(row.parentUuid);
    }
    const root = walked.at(-1)!;
    expect(root).toMatchObject({ type: 'system', subtype: 'compact_boundary', parentUuid: null });
    expect(byId.has(root.logicalParentUuid!)).toBe(true); // the compacted history it continues
    expect(walked.at(-2)).toMatchObject({ type: 'user', isCompactSummary: true });
    expect(walked.length).toBe(rows.length - rows.indexOf(root)); // nothing after the boundary is off the chain
  });

  it('answers every tool call in the next record, by its id', () => {
    const rows = rowsOf(loadTranscriptLines(options()).lines);
    let calls = 0;
    rows.forEach((row, i) => {
      const uses = Array.isArray(row.message?.content) ? (row.message!.content as { type: string; id?: string }[]).filter((b) => b.type === 'tool_use') : [];
      for (const use of uses) {
        calls += 1;
        const next = rows[i + 1]!;
        expect(next.parentUuid).toBe(row.uuid);
        expect(next.message!.content).toEqual([expect.objectContaining({ type: 'tool_result', tool_use_id: use.id })]);
      }
    });
    expect(calls).toBeGreaterThan(10);
  });

  it('writes the same lines to a file, and a 1 MB file is 1 MB', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-transcript-'));
    try {
      const file = join(dir, `${SESSION}.jsonl`);
      const written = writeLoadTranscript(file, options({ bytes: 1 << 20, tailBytes: 200_000, segmentBytes: 400_000 }));
      expect(statSync(file).size).toBe(written.bytes);
      expect(written.bytes).toBeGreaterThanOrEqual(1 << 20);
      expect(written.bytes).toBeLessThan((1 << 20) + 20_000);
      expect(readFileSync(file, 'utf8')).toBe(`${loadTranscriptLines(options({ bytes: 1 << 20, tailBytes: 200_000, segmentBytes: 400_000 })).lines.join('\n')}\n`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // M1's scene: a long session for the stub to resume, asked by size, session and folder alone
  it('writes a file of the size asked from the size, session and folder alone, every line a record the store reads, ending on a completed turn', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-transcript-'));
    try {
      const file = join(dir, `${SESSION}.jsonl`);
      const written = writeLoadTranscript(file, { bytes: 2 << 20, sessionId: SESSION, cwd: CWD });
      const text = readFileSync(file, 'utf8');
      const lines = text.split('\n').filter(Boolean);
      expect(statSync(file).size).toBe(written.bytes);
      expect(written.bytes).toBeGreaterThanOrEqual(2 << 20);
      expect(written.records).toBe(lines.length);
      const records = lines.map((line) => TranscriptRecordSchema.parse(JSON.parse(line)));
      expect(records.at(-1)).toMatchObject({ type: 'assistant', message: { stop_reason: 'end_turn' } });
      expect(currentChain(records).gap).toBeNull();
      const head = Buffer.from(text.slice(0, HEAD_TAIL_BYTES));
      const tail = Buffer.from(text.slice(-HEAD_TAIL_BYTES));
      const summary = summarize(head, tail, { size: written.bytes, mtimeMs: 0, birthtimeMs: 0 }, file, slugOf(CWD));
      expect(summary).toMatchObject({ sessionId: SESSION, directory: CWD, leafUuid: records.at(-1)!.uuid, hasMessages: true });
      expect(summary.firstPrompt).toBeTruthy();
      expect(summary.lastAssistantText).toMatch(/is done/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a tail no smaller than the whole', () => {
    expect(() => loadTranscriptLines(options({ bytes: 100_000, tailBytes: 100_000 }))).toThrow(/tail/);
  });
});

// the stored index's M4 (2026-12-19-stored-index-design.md, Acceptance 5): the controlled append before the eviction
// cycle's quiet, whose size the checked load's suffix is held to exactly
describe('a controlled append to a written transcript', () => {
  it('appends whole turns of the size it says, chained onto the leaf, each a record the store reads, with no uuid the file had', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-transcript-'));
    try {
      const file = join(dir, `${SESSION}.jsonl`);
      const written = writeLoadTranscript(file, options());
      const before = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      const appended = appendLoadTurns(file, 20_000);
      expect(appended.sizeBefore).toBe(written.bytes);
      expect(statSync(file).size).toBe(appended.sizeAfter);
      expect(appended.sizeAfter - appended.sizeBefore).toBe(appended.bytes);
      expect(appended.bytes).toBeGreaterThanOrEqual(20_000);
      expect(appended.bytes).toBeLessThan(20_000 + 10_000); // by at most one turn more
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      expect(lines.slice(0, before.length)).toEqual(before);
      const added = lines.slice(before.length);
      expect(added).toHaveLength(appended.records);
      expect(bytesOf(added)).toBe(appended.bytes);
      const records = lines.map((line) => TranscriptRecordSchema.parse(JSON.parse(line)));
      const rows = rowsOf(added);
      expect(rows[0]!.parentUuid).toBe(rowsOf(before).at(-1)!.uuid);
      expect(rows.every((r) => r.sessionId === SESSION && r.cwd === CWD)).toBe(true);
      expect(new Set(rowsOf(lines).map((r) => r.uuid)).size).toBe(lines.length);
      expect(currentChain(records).gap).toBeNull();
      expect(records.at(-1)).toMatchObject({ type: 'assistant', message: { stop_reason: 'end_turn' } });
      // a second append continues from the first's leaf
      const again = appendLoadTurns(file, 5_000);
      expect(again.sizeBefore).toBe(appended.sizeAfter);
      const all = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      expect(rowsOf(all.slice(lines.length))[0]!.parentUuid).toBe(rows.at(-1)!.uuid);
      expect(new Set(rowsOf(all).map((r) => r.uuid)).size).toBe(all.length);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('refuses a file that does not end on a complete record, and a size that is not positive', () => {
    const dir = mkdtempSync(join(tmpdir(), 'load-transcript-'));
    try {
      const file = join(dir, `${SESSION}.jsonl`);
      writeLoadTranscript(file, options());
      expect(() => appendLoadTurns(file, 0)).toThrow(/positive/);
      writeFileSync(file, `${readFileSync(file, 'utf8')}{"partial":`);
      expect(() => appendLoadTurns(file, 1_000)).toThrow(/complete/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

