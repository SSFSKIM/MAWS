// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1 and M1): the exact reads of a transcript
// that the summary's two windows cannot answer: its last `continued-in` row wherever it lies, whether a conversation row
// begins past an offset, and whether the transcript ends with the row (the registry's `/background` rule, §2).
import { copyFile, mkdtemp, rm, writeFile, appendFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIXTURE_DIR } from '../../../test/support/fixtures';
import { readContinuation, readConversationPast, readEndingContinuation } from './continuation';

const MOVE = join(FIXTURE_DIR, 'uxwave/bg-move');
const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd';
const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2';
const SLASH_X = '3edde267-d76b-464e-b492-5133d9608ed3';
const SLASH_Y = 'b11688d1-cae1-4c11-b869-f15f26b5a760';
const OTHER = '99999999-9999-4999-8999-999999999999';
const line = (record: object) => JSON.stringify(record) + '\n';
const row = (sessionId: string, successor: string) => line({ type: 'continued-in', timestamp: '2026-12-01T18:00:00.000Z', sessionId, continuedInSessionId: successor });
const user = (uuid: string, parentUuid: string | null = null) => line({ parentUuid, type: 'user', uuid, sessionId: X, cwd: '/w', message: { role: 'user', content: 'hi' } });
const big = (uuid: string, parentUuid: string) => line({ parentUuid, type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(150 * 1024) }] }, uuid, sessionId: X });
const costState = (n: number) => line({ type: 'cost-state', sessionId: X, costUSD: n, pad: 'p'.repeat(1024) });

describe('the exact reads of a transcript', () => {
  let dir: string;
  beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'maws-continuation-'))));
  afterEach(async () => rm(dir, { recursive: true, force: true }));
  const file = async (text: string, id = X) => {
    const path = join(dir, `${id}.jsonl`);
    await writeFile(path, text);
    return path;
  };

  it('M0’s old transcripts (← and /background) continue in their successors, and end with the row', async () => {
    for (const [set, x, y] of [['plain', X, Y], ['slash', SLASH_X, SLASH_Y]] as const) {
      const path = join(dir, `${x}.jsonl`);
      await copyFile(join(MOVE, set, 'config/projects/-scratch-work', `${x}.jsonl`), path);
      const bytes = readFileSync(path);
      const at = bytes.indexOf('\n', bytes.lastIndexOf('"type":"continued-in"')) + 1;
      expect(await readContinuation(path), set).toEqual({ successor: y, at });
      expect(await readEndingContinuation(path), set).toBe(y);
      expect(await readConversationPast(path, at), set).toEqual({ rows: false, size: bytes.length });
      // the successor's own transcript names nothing
      const successor = join(dir, `${y}.jsonl`);
      await copyFile(join(MOVE, set, 'config/projects/-scratch-work', `${y}.jsonl`), successor);
      expect(await readContinuation(successor), set).toBeNull();
      expect(await readEndingContinuation(successor), set).toBeNull();
    }
  });

  it('with a 150 KiB conversation row on both sides of the row: the continuation and its seam, and a conversation row past it', async () => {
    const before = user('u1') + big('u2', 'u1') + row(X, Y);
    const path = await file(before + big('u3', 'u2'));
    const at = Buffer.byteLength(before);
    expect(await readContinuation(path)).toEqual({ successor: Y, at });
    expect(await readConversationPast(path, at)).toMatchObject({ rows: true });
    expect(await readEndingContinuation(path)).toBeNull(); // a resumed X: it no longer ends with the row
  });

  it('with 150 KiB of cost-state rows past the seam: no conversation row, read to the file’s end', async () => {
    const before = user('u1') + big('u2', 'u1') + row(X, Y);
    const bookkeeping = Array.from({ length: 150 }, (_, i) => costState(i)).join('');
    const path = await file(before + bookkeeping);
    const at = Buffer.byteLength(before);
    expect(await readConversationPast(path, at)).toEqual({ rows: false, size: Buffer.byteLength(before + bookkeeping) });
    expect(await readEndingContinuation(path)).toBe(Y);
    // small chunks: lines cut across chunk edges are read whole
    expect(await readConversationPast(path, at, 4096)).toEqual({ rows: false, size: Buffer.byteLength(before + bookkeeping) });
    expect(await readContinuation(path, 4096)).toEqual({ successor: Y, at });
    expect(await readEndingContinuation(path, 4096)).toBe(Y);
  });

  it('takes the last counting row anywhere in the file, and passes over rows that do not count', async () => {
    const first = user('u1') + row(X, Y);
    const second = first + user('u2', 'u1') + row(X, OTHER);
    const tail = row(OTHER, Y) + row(X, X) + Array.from({ length: 100 }, (_, i) => costState(i)).join('');
    const path = await file(second + tail);
    expect(await readContinuation(path, 1024)).toEqual({ successor: OTHER, at: Buffer.byteLength(second) });
    expect(await readEndingContinuation(path, 1024)).toBe(OTHER);
    expect(await readConversationPast(path, Buffer.byteLength(first), 1024)).toMatchObject({ rows: true });
    expect(await readConversationPast(path, Buffer.byteLength(second), 1024)).toEqual({ rows: false, size: Buffer.byteLength(second + tail) });
    expect(await readContinuation(await file(user('u1') + user('u2', 'u1')))).toBeNull();
  });

  it('reads top-level keys only: a uuid inside a tool’s input is no conversation row', async () => {
    const before = user('u1') + row(X, Y);
    const path = await file(before + line({ type: 'attachment-like', sessionId: X, data: { uuid: 'inner', input: { uuid: 'deeper' } } }));
    expect(await readConversationPast(path, Buffer.byteLength(before))).toEqual({ rows: false, size: (await readFileSync(path)).length });
    expect(await readEndingContinuation(path)).toBe(Y);
  });

  it('a torn last line counts by its start, and the size read to stops before it when it holds no uuid', async () => {
    const before = user('u1') + row(X, Y) + costState(1);
    const path = await file(before);
    await appendFile(path, '{"type":"cost-state","sessionId":"x","pad":"unfinish');
    const seam = Buffer.byteLength(user('u1') + row(X, Y));
    expect(await readConversationPast(path, seam)).toEqual({ rows: false, size: Buffer.byteLength(before) });
    await writeFile(path, before + '{"parentUuid":"u1","type":"user","uuid":"u9","message":{"content":"unfinish');
    expect(await readConversationPast(path, seam)).toMatchObject({ rows: true });
    expect(await readEndingContinuation(path)).toBeNull();
  });

  it('counts a row that begins at the offset, not one that began before it', async () => {
    const lead = user('u1');
    const path = await file(lead + user('u2', 'u1') + costState(1));
    expect(await readConversationPast(path, Buffer.byteLength(lead))).toMatchObject({ rows: true });
    // an offset inside the second row: that row began before it, and nothing after it is a conversation row
    expect(await readConversationPast(path, Buffer.byteLength(lead) + 5)).toEqual({ rows: false, size: Buffer.byteLength(lead + user('u2', 'u1') + costState(1)) });
  });

  it('refuses a file that is missing, or shorter than the offset it is asked from', async () => {
    await expect(readContinuation(join(dir, `${OTHER}.jsonl`))).rejects.toThrow();
    await expect(readConversationPast(join(dir, `${OTHER}.jsonl`), 0)).rejects.toThrow();
    const path = await file(user('u1'));
    await expect(readConversationPast(path, 10_000)).rejects.toThrow(/shorter/);
  });
});
