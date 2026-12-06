// perf-under-load M0 (Interfaces §A): the board's CLI call is counted as `spawn.sminos` with its wall milliseconds while the
// probe is on, whatever its path, and only when it started; off, the call reads no clock.
import { closeSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { collectCounts } from '@shared/perf/load-probe';
import { runBoard, type BoardSink } from './cli';

afterEach(() => vi.restoreAllMocks());

describe("the board CLI's spawn count", () => {
  it('counts a started run as spawn.sminos, not one that could not start', async () => {
    const stop = collectCounts();
    await expect(runBoard({ path: '/bin/cat', env: {} }, [], 'board', 5_000)).resolves.toMatchObject({ started: true, code: 0, stdout: 'board' });
    await expect(runBoard({ path: '/nonexistent/sminos', env: {} }, [], '', 5_000)).resolves.toEqual({ started: false });
    const counted = stop();
    expect(counted['spawn.sminos']).toEqual({ n: 1, bytes: null });
    expect(counted['spawn.sminos.ms']!.n).toBeGreaterThanOrEqual(0);
  });

  it('reads no clock while the probe is off', async () => {
    const now = vi.spyOn(performance, 'now');
    await expect(runBoard({ path: '/bin/cat', env: {} }, [], 'board', 5_000)).resolves.toMatchObject({ started: true });
    expect(now).not.toHaveBeenCalled();
  });
});

// The Task Board's B7 (M2; docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §32, Y19, Y20): the command's
// input may be a descriptor of the service's own, and its output may go to a sink, written in order and bounded.
describe('the board CLI with bytes', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });
  const fileOf = (bytes: Buffer): number => {
    const dir = mkdtempSync(join(tmpdir(), 'board-cli-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'in'), bytes);
    return openSync(join(dir, 'in'), 'r');
  };
  const collect = (max: number, fail = false) => {
    const pieces: [number, Buffer][] = [];
    const sink: BoardSink = { max, write: async (piece, at) => (fail ? Promise.reject(new Error('no room')) : void pieces.push([at, Buffer.from(piece)])) };
    return { sink, bytes: () => Buffer.concat(pieces.map(([, piece]) => piece)), offsets: () => pieces.map(([at]) => at) };
  };

  it('hands the command a descriptor as its standard input, and keeps its output as text', async () => {
    const fd = fileOf(Buffer.from('staged bytes'));
    try {
      await expect(runBoard({ path: '/bin/cat', env: {} }, [], { fd }, 5_000)).resolves.toMatchObject({ started: true, code: 0, overflowed: false, stdout: 'staged bytes' });
    } finally {
      closeSync(fd);
    }
  });

  it('writes the output into a sink, each piece at the offset after the last, and says how many bytes it wrote', async () => {
    const bytes = Buffer.alloc(300_000);
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = i % 251;
    const fd = fileOf(bytes);
    const at = collect(1_000_000);
    try {
      const ran = await runBoard({ path: '/bin/cat', env: {} }, [], { fd }, 5_000, at.sink);
      expect(ran).toMatchObject({ started: true, code: 0, overflowed: false, stdout: '', written: bytes.length });
    } finally {
      closeSync(fd);
    }
    expect(at.bytes().equals(bytes)).toBe(true);
    const offsets = at.offsets();
    expect(offsets[0]).toBe(0);
    expect(offsets.every((offset, i) => i === 0 || offset > offsets[i - 1]!)).toBe(true);
  });

  it('ends a command whose output passes the sink’s bound, answered overflowed', async () => {
    const fd = fileOf(Buffer.alloc(200_000, 1));
    try {
      await expect(runBoard({ path: '/bin/cat', env: {} }, [], { fd }, 5_000, collect(1_000).sink)).resolves.toMatchObject({ started: true, code: null, overflowed: true });
    } finally {
      closeSync(fd);
    }
  });

  it('answers no exit code where the sink could not take a piece, and keeps the command’s standard error', async () => {
    await expect(runBoard({ path: '/bin/sh', env: {} }, ['-c', 'printf bytes; printf refused >&2'], '', 5_000, collect(100, true).sink)).resolves.toMatchObject({ started: true, code: null, overflowed: false });
    await expect(runBoard({ path: '/bin/sh', env: {} }, ['-c', 'printf refused >&2; exit 3'], '', 5_000, collect(100).sink)).resolves.toMatchObject({ started: true, code: 3, stderr: 'refused', written: 0 });
  });

  it('answers a command that could not start, and one past its bound, as the text runs are', async () => {
    await expect(runBoard({ path: '/nonexistent/sminos', env: {} }, [], '', 5_000, collect(100).sink)).resolves.toEqual({ started: false });
    await expect(runBoard({ path: '/bin/sleep', env: {} }, ['5'], '', 200, collect(100).sink)).resolves.toMatchObject({ started: true, timedOut: true });
  });
});

// The Peers branch's closing review (scalpel-2#6): the machine's listing ends a read nobody awaits at its last release.
describe('the board CLI, aborted', () => {
  it('ends a running command when its abort fires, answered aborted at once, and starts none for one already fired', async () => {
    const abort = new AbortController();
    const began = Date.now();
    const run = runBoard({ path: '/bin/sleep', env: {} }, ['5'], '', 10_000, undefined, abort.signal);
    setTimeout(() => abort.abort(), 50);
    await expect(run).resolves.toMatchObject({ started: true, code: null, timedOut: false, aborted: true });
    expect(Date.now() - began).toBeLessThan(4_000);
    await expect(runBoard({ path: '/bin/cat', env: {} }, [], 'board', 5_000, undefined, abort.signal)).resolves.toEqual({ started: false });
  });
});
