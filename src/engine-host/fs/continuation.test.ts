// Board 940 (docs/doperpowers/specs/2026-12-01-continued-session-design.md, §1 and M1): the exact reads of a transcript
// that the summary's two windows cannot answer: its last `continued-in` row wherever it lies, whether a conversation row
// begins past an offset, and whether the transcript ends with the row (the registry's `/background` rule, §2).
import { appendFile, chmod, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readContinuation, readConversationPast, readEndingContinuation, storeTranscript } from './continuation';
import type { StorePaths } from './paths';
import { HEAD_TAIL_BYTES, summarize } from './summarize';

// A file's summary from its two windows, as discovery reads them, the tail's start aligned when the byte before it ends a line.
function summarizeFile(path: string) {
  const bytes = readFileSync(path);
  const head = bytes.subarray(0, Math.min(HEAD_TAIL_BYTES, bytes.length));
  const start = Math.max(0, bytes.length - HEAD_TAIL_BYTES);
  return summarize(head, bytes.subarray(start), { size: bytes.length, mtimeMs: 1, birthtimeMs: 0 }, path, '-p', null, { tailStartsLine: start === 0 || bytes[start - 1] === 0x0a });
}

const X = '4bdcf0aa-38c7-44c1-b663-ae13640302dd';
const Y = '37b56526-de2c-47fe-8a32-250a2a2166a2';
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

  it('takes the last counting row anywhere in the file, and passes over rows that do not count', async () => {
    const first = user('u1') + row(X, Y);
    const second = first + user('u2', 'u1') + row(X, OTHER);
    const tail = row(OTHER, Y) + row(X, X) + Array.from({ length: 100 }, (_, i) => costState(i)).join('');
    const path = await file(second + tail);
    expect(await readContinuation(path, 1024)).toEqual({ successor: OTHER, at: Buffer.byteLength(second) });
    expect(await readEndingContinuation(path, 1024)).toBe(OTHER);
    expect(await readConversationPast(path, Buffer.byteLength(first), 1024)).toEqual({ rows: true, size: Buffer.byteLength(first + user('u2', 'u1')) });
    expect(await readConversationPast(path, Buffer.byteLength(second), 1024)).toEqual({ rows: false, size: Buffer.byteLength(second + tail) });
    expect(await readContinuation(await file(user('u1') + user('u2', 'u1')))).toBeNull();
  });

  // The review of M1 (§3, "A negative covers whole lines only"): a row read while it is being appended, before its uuid is
  // written, is not passed over once it is whole, even when it is larger than the tail window.
  it('a torn prefix past the seam, then the row completed larger than the window: the second read finds it', async () => {
    const before = user('u1') + big('u2', 'u1') + row(X, Y);
    const seam = Buffer.byteLength(before);
    const prefix = '{"parentUuid":"u2","type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"';
    const path = await file(before + prefix);
    const summary = summarizeFile(path);
    expect(summary.continuedIn).toBeUndefined(); // the window ends in a torn line past the row: no fact, the exact read is asked
    const first = await readConversationPast(path, seam);
    expect(first).toEqual({ rows: false, size: seam }); // the negative covers whole lines only
    await appendFile(path, 'x'.repeat(114 * 1024) + '"}]},"uuid":"u3","sessionId":"' + X + '"}\n');
    expect(summarizeFile(path).continuedIn).toBeUndefined(); // the marker is out of the window now
    expect(await readConversationPast(path, first.size)).toMatchObject({ rows: true });
  });
});

// Board 940 (M2's review): the exact reads' lookup, whose null the index takes as absence: it never answers null for a
// transcript that is there and was not seen.
describe('where a session\'s transcript lies, for the exact reads', () => {
  let root: string;
  let paths: StorePaths;
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'maws-store-'));
    paths = { configHome: root, projects: join(root, 'projects'), sessions: join(root, 'sessions'), jobs: join(root, 'jobs'), tasks: join(root, 'tasks'), taskOutput: join(root, 'tmp') };
    await mkdir(join(paths.projects, '-a'), { recursive: true });
    await mkdir(join(paths.projects, '-b'), { recursive: true });
  });
  afterEach(async () => {
    await chmod(join(paths.projects, '-b'), 0o755).catch(() => {});
    await rm(root, { recursive: true, force: true });
  });

  it('looks afresh when the listed path is gone: a transcript moved to another folder is found there', async () => {
    const listed = join(paths.projects, '-a', `${X}.jsonl`);
    await writeFile(listed, user('u1'));
    expect(await storeTranscript(paths, X as never, listed)).toBe(listed);
    const moved = join(paths.projects, '-b', `${X}.jsonl`);
    await rename(listed, moved);
    expect(await storeTranscript(paths, X as never, listed)).toBe(moved);
    await rm(moved);
    expect(await storeTranscript(paths, X as never, listed)).toBeNull();
  });

  // root reads a folder whatever its mode
  it.skipIf(process.getuid?.() === 0)('rejects, rather than answering it nowhere, when a project folder cannot be listed', async () => {
    await writeFile(join(paths.projects, '-b', `${X}.jsonl`), user('u1'));
    await chmod(join(paths.projects, '-b'), 0o000);
    await expect(storeTranscript(paths, X as never)).rejects.toThrow(/EACCES|EPERM/);
  });
});
