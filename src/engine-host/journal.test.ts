import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseJournalRow, type JournalRow } from '@shared/wire/journal';
import { JOURNAL_MAX_BYTES, JOURNAL_PRUNE_EVERY_MS, JournalReader, JournalWriter, numbersReadBack, pruneJournals, scheduleJournalPruning } from './journal';

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'maws-journal-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function readRows(path: string): JournalRow[] {
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => parseJournalRow(JSON.parse(line)));
}

async function collect<T>(iterable: AsyncIterable<T>): Promise<T[]> {
  const out: T[] = [];
  for await (const item of iterable) out.push(item);
  return out;
}

// Writes a launch file with `n` rows whose `at` starts at `startAt`, so ordering and age are content-based.
function seedLaunch(sessionDir: string, launchId: string, startAt: Date, n = 2): void {
  mkdirSync(sessionDir, { recursive: true });
  const lines: string[] = [];
  for (let seq = 1; seq <= n; seq += 1) {
    const at = new Date(startAt.getTime() + seq).toISOString();
    lines.push(JSON.stringify({ seq, direction: 'meta', at, frame: { event: seq === 1 ? 'spawn' : 'exit' } }));
  }
  writeFileSync(join(sessionDir, `${launchId}.jsonl`), lines.join('\n') + '\n');
}

describe('transport frames and journals', () => {
  describe('JournalWriter', () => {
    it('is a faithful record in production: a frame with an e-mail address and a sk-ant token round-trips byte-identical', () => {
      const writer = new JournalWriter(join(root, 'app-1'), 'abcdefgh', { maxBytes: JOURNAL_MAX_BYTES });
      const frame = { type: 'user', message: { role: 'user', content: 'mail owner@example.com the key sk-ant-api03-abcDEF_123 and super-secret-value' } };
      const row = writer.row('out', frame);
      const text = readFileSync(writer.path, 'utf8');
      expect(text).toBe(JSON.stringify(row) + '\n');
      expect(parseJournalRow(JSON.parse(text.trimEnd()))).toEqual(row);
      expect(text).toContain('owner@example.com');
      expect(text).toContain('sk-ant-api03-abcDEF_123');
    });
  });

  // P5 O15 M2b (§L): where the last row ends, for the session stream's checkpoints
  describe('JournalWriter.position', () => {
    it('names the file the last row went to, its rotation index and the bytes written to it, a resumed writer\'s too', async () => {
      const dir = join(root, 'app-1');
      const writer = new JournalWriter(dir, 'L', { maxBytes: 200 });
      writer.row('meta', { event: 'spawn', pad: 'x'.repeat(120) });
      expect(writer.position).toEqual({ file: 'L.jsonl', index: 0, offset: statSync(join(dir, 'L.jsonl')).size });
      writer.row('in', { type: 'system', pad: 'x'.repeat(120) }); // rotates
      expect(writer.position).toEqual({ file: 'L.1.jsonl', index: 1, offset: statSync(join(dir, 'L.1.jsonl')).size });
      await writer.close();
      const resumed = JournalWriter.resume(dir, 'L', { maxBytes: 200 });
      expect(resumed.position).toEqual({ file: 'L.1.jsonl', index: 1, offset: statSync(join(dir, 'L.1.jsonl')).size });
      await resumed.close();
    });
  });

  // P5 O15 M2b (Decision Log 30): whether an engine line's numbers read back from the journal as they were read
  describe('numbersReadBack', () => {
    // what the journal does to a value: JSON.parse of the line, written back with JSON.stringify and read again
    const readsBack = (text: string) => {
      const read = JSON.parse(text) as unknown;
      return Object.is(JSON.parse(JSON.stringify([read]))[0], read);
    };

    it('never looks inside a string: the same texts in a message, a key or an id, escaped quotes and backslashes included', () => {
      for (const text of [
        '{"type":"assistant","text":"index -0 and 1e400, -0.0 and -1e-400"}',
        '{"-0":1,"1e400":2}',
        '{"t":"a \\"-0\\" b","u":"c\\\\","n":1}', // an escaped quote inside, then an escaped backslash before the close
        `{"digits":"${'9'.repeat(400)}","date":"2026-01-05T09:00:00.000Z"}`,
      ]) {
        expect(JSON.parse(text), text).toBeTruthy();
        expect(numbersReadBack(text), text).toBe(true);
      }
      expect(numbersReadBack('{"t":"c\\\\","n":-0}'), 'after a string that ends in a backslash').toBe(false);
    });

    it('trips exactly on the numbers the journal writes otherwise, wherever they are outside a string', () => {
      const tokens = ['-0', '-0.0', '-0.000', '-0e5', '-0E+2', '-1e-400', '-0.5e-330', '1e400', '1E309', '-1e309', '1.8e308', `${'9'.repeat(400)}`, `-${'1'.repeat(320)}.5`,
        '0', '1', '-1', '-0.5', '-10', '1e308', '1.7976931348623157e308', '1e-400', '0.1e-5', '-1.5e-300', '12345678901234567890123', `${'1'.repeat(300)}`, '-5e-324', '4.9e-324'];
      for (const token of tokens) {
        for (const text of [token, `[1,${token},2]`, `{"a":[{"b":${token}}],"c":"x"}`, `{"a" : ${token} }`]) expect(numbersReadBack(text), text).toBe(readsBack(token));
      }
      expect(tokens.filter((t) => !readsBack(t)).length).toBeGreaterThan(5);
      expect(tokens.filter((t) => readsBack(t)).length).toBeGreaterThan(5);
    });
  });

  // P5 O16 (Interfaces §C): an adopter continues the launch's journal where the last writer left it
  describe('JournalWriter.resume', () => {
    it('continues seq and the rotation index from the latest file, truncating a torn last row first', async () => {
      const dir = join(root, 'app-1');
      const first = new JournalWriter(dir, 'L', { maxBytes: 200 });
      first.row('meta', { event: 'spawn', pad: 'x'.repeat(120) });
      first.row('in', { type: 'system', pad: '가'.repeat(40) }); // three bytes a character: the cut is in bytes
      await first.close();
      writeFileSync(join(dir, 'L.1.jsonl'), readFileSync(join(dir, 'L.1.jsonl'), 'utf8') + '{"seq":3,"dire'); // a crash mid-row
      const resumed = JournalWriter.resume(dir, 'L', { maxBytes: 200 });
      expect(resumed.lastSeq).toBe(2);
      expect(resumed.currentPath).toBe(join(dir, 'L.1.jsonl'));
      expect(resumed.path).toBe(join(dir, 'L.jsonl'));
      resumed.row('meta', { event: 'host_attach', pad: 'x'.repeat(120) }); // the file's bytes count: this one rotates on
      await resumed.close();
      expect(readRows(join(dir, 'L.1.jsonl')).map((r) => r.seq)).toEqual([2]);
      expect(readRows(join(dir, 'L.2.jsonl')).map((r) => r.seq)).toEqual([3]);
      expect(statSync(join(dir, 'L.1.jsonl')).mode & 0o777).toBe(0o600);
    });
  });

  describe('JournalReader', () => {
    it('streams parsed rows back and lists a session\'s launch files in launch order with their rotations', async () => {
      const dir = join(root, 'app-1');
      const writer = new JournalWriter(dir, 'launch2b', { maxBytes: 200 });
      writer.row('meta', { event: 'spawn', pad: 'x'.repeat(120) });
      writer.row('in', { type: 'system', pad: 'x'.repeat(120) });
      writer.row('meta', { event: 'exit' });
      await writer.close();
      seedLaunch(dir, 'launch1a', new Date('2026-09-01T00:00:00Z'));

      expect(await collect(JournalReader.rows(writer.path))).toEqual(readRows(writer.path));
      expect(JournalReader.forSession(dir)).toEqual([
        join(dir, 'launch1a.jsonl'),
        join(dir, 'launch2b.jsonl'),
        join(dir, 'launch2b.1.jsonl'),
        join(dir, 'launch2b.2.jsonl'),
      ]);
      expect(JournalReader.forSession(join(root, 'missing'))).toEqual([]);
    });
  });

  describe('pruneJournals', () => {
    it('keeps the 20 most recent launches per session, deletes older ones and anything past 30 days', async () => {
      const now = new Date('2026-09-28T12:00:00Z');
      const sessionA = join(root, 'app-a');
      for (let i = 0; i < 25; i += 1) seedLaunch(sessionA, `launch${String(i).padStart(3, '0')}`, new Date(now.getTime() - (25 - i) * 60_000));
      const sessionB = join(root, 'app-b');
      seedLaunch(sessionB, 'fresh000', new Date(now.getTime() - 3_600_000));
      seedLaunch(sessionB, 'stale000', new Date(now.getTime() - 31 * 86_400_000));
      const sessionC = join(root, 'app-c');
      seedLaunch(sessionC, 'stale111', new Date(now.getTime() - 40 * 86_400_000));
      writeFileSync(join(root, 'README.txt'), 'not a session'); // ignored

      const result = await pruneJournals(root, { keepPerSession: 20, maxAgeDays: 30, now });
      expect(result).toEqual({ removed: 7 });
      const kept = readdirSync(sessionA).sort();
      expect(kept).toHaveLength(20);
      expect(kept[0]).toBe('launch005.jsonl');
      expect(kept.at(-1)).toBe('launch024.jsonl');
      expect(readdirSync(sessionB)).toEqual(['fresh000.jsonl']);
      expect(existsSync(sessionC)).toBe(false); // an emptied session directory goes too
      expect(existsSync(join(root, 'README.txt'))).toBe(true);
      expect(await pruneJournals(join(root, 'nope'), { keepPerSession: 20, maxAgeDays: 30, now })).toEqual({ removed: 0 });
    });

    // P5 O16 M2 (Interfaces §C): a hosted launch's host map goes with its journal files, rotations included
    it('removes a pruned launch\'s host map and scratch checkpoints with its journal files', async () => {
      const now = new Date('2026-09-28T12:00:00Z');
      const session = join(root, 'app-a');
      seedLaunch(session, 'held', new Date(now.getTime() - 40 * 86_400_000));
      seedLaunch(session, 'stale', new Date(now.getTime() - 40 * 86_400_000));
      for (const name of ['held.hseq', 'stale.hseq', 'stale.1.hseq', 'stalex.hseq', 'stale.jsonl.checkpoints', 'held.jsonl.checkpoints']) writeFileSync(join(session, name), '1 1\n');
      expect(await pruneJournals(root, { keepPerSession: 20, maxAgeDays: 30, now, keep: new Set(['held']) })).toEqual({ removed: 1 });
      expect(readdirSync(session).sort()).toEqual(['held.hseq', 'held.jsonl', 'held.jsonl.checkpoints', 'stalex.hseq']);
    });
  });

  // E10 execution document, §Design 1 "Long-lived host hygiene": at host start and every 24 h after
  describe('scheduleJournalPruning', () => {
    afterEach(() => vi.useRealTimers());

    it('prunes at once and every 24 h, keeping the launches the host holds at each run', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
      const start = new Date('2026-09-28T12:00:00Z');
      vi.setSystemTime(start);
      const session = join(root, 'app-a');
      seedLaunch(session, 'old', new Date(start.getTime() - 31 * 86_400_000));
      let held = new Set(['live']);
      const lines: string[] = [];
      const stop = scheduleJournalPruning(root, { keep: () => held, log: (line) => void lines.push(line) });
      await vi.advanceTimersByTimeAsync(0);
      expect(existsSync(join(session, 'old.jsonl'))).toBe(false);
      seedLaunch(session, 'live', new Date(start.getTime() - 29.5 * 86_400_000)); // a launch held across the 30-day mark
      seedLaunch(session, 'done', new Date(start.getTime() - 29.5 * 86_400_000));
      await vi.advanceTimersByTimeAsync(JOURNAL_PRUNE_EVERY_MS);
      expect(readdirSync(session).sort()).toEqual(['live.jsonl']);
      held = new Set();
      await vi.advanceTimersByTimeAsync(JOURNAL_PRUNE_EVERY_MS);
      expect(existsSync(session)).toBe(false);
      stop();
      seedLaunch(session, 'later', new Date(start.getTime() - 40 * 86_400_000));
      await vi.advanceTimersByTimeAsync(JOURNAL_PRUNE_EVERY_MS);
      expect(readdirSync(session)).toEqual(['later.jsonl']); // stopped: no run after it
      expect(JOURNAL_PRUNE_EVERY_MS).toBe(86_400_000);
      expect(lines).toEqual([]);
    });
  });
});
