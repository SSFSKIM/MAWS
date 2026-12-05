// When this Mac last missed a file event (perf-under-load M19, board 951; the spec's Design §7a, DL-53). A miss is a timed
// re-read of a watched root that found its status changed with no file event for that root since the read before
// (./watcher.ts). For 24 hours after one, the watcher re-reads as #908 did: shown roots every 5 s, listed ones every 60 s.
// The time is kept in mawsd's own directory (`<profile>/mawsd/git-missed.json`), so a restart remembers it.
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { dirname } from 'node:path';

export const GIT_MISS_FILE = 'git-missed.json';

export interface MissMemory {
  last(): number | null; // the last miss's time (ms since the epoch); null: none known
  record(at: number): void;
}

/** A memory that lasts as long as the process: the watcher's default, and a test's. */
export function inMemoryMisses(at: number | null = null): MissMemory {
  let last = at;
  return { last: () => last, record: (time) => void (last = time) };
}

/**
 * A memory kept in `file`: read once now, written after each miss (one write at a time, the latest time winning). A file
 * that cannot be read is no miss; a write that fails is warned once and leaves the time in memory.
 */
export function fileMisses(file: string, warn: (line: string) => void = (line) => console.warn(line)): MissMemory {
  let last = readLast(file);
  let writing: Promise<void> = Promise.resolve();
  let warned = false;
  return {
    last: () => last,
    record(at) {
      last = at;
      writing = writing.then(async () => {
        try {
          await mkdir(dirname(file), { recursive: true, mode: 0o700 });
          const partial = `${file}.partial`;
          await writeFile(partial, `${JSON.stringify({ lastMissAt: last })}\n`, { mode: 0o600 });
          await rename(partial, file);
        } catch (error) {
          if (!warned) warn(`[git] could not save the last missed file event: ${error instanceof Error ? error.message : String(error)}`);
          warned = true;
        }
      });
    },
  };
}

function readLast(file: string): number | null {
  try {
    const value = (JSON.parse(readFileSync(file, 'utf8')) as { lastMissAt?: unknown }).lastMissAt;
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
  } catch {
    return null;
  }
}
