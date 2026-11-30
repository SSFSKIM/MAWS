// The store's stamp (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §8): `-` with no store, a new
// stamp at each replace of the file, and a `stat` that opens nothing.
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { boardStamp } from './stamp';

const scratch: string[] = [];
afterEach(() => {
  for (const dir of scratch.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const tempDir = (): string => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-board-stamp-'));
  scratch.push(dir);
  return dir;
};

// A change of the store as the command makes one: the whole file replaced by a rename.
function replace(home: string, text: string): void {
  const temporary = join(home, 'tasks', '.tmp-step');
  writeFileSync(temporary, text);
  renameSync(temporary, join(home, 'tasks', 'state.json'));
}

describe('boardStamp', () => {
  it('answers `-` with no home, no tasks directory, or a tasks directory with no store', async () => {
    const home = tempDir();
    expect(await boardStamp(join(home, 'absent'))).toBe('-');
    expect(await boardStamp(home)).toBe('-');
    mkdirSync(join(home, 'tasks', 'surfaces'), { recursive: true }); // the board's registration alone is still no store
    expect(await boardStamp(home)).toBe('-');
  });

  it('moves at each replace of the store, its size unchanged among them', async () => {
    const home = tempDir();
    mkdirSync(join(home, 'tasks'));
    const stamps: string[] = [];
    for (const text of ['{"seq":1}\n', '{"seq":2}\n', '{"seq":3}\n', '{"seq":4}\n']) {
      replace(home, text);
      stamps.push(await boardStamp(home));
    }
    expect(stamps.every((stamp) => stamp !== '-')).toBe(true);
    for (let i = 1; i < stamps.length; i += 1) expect(stamps[i], `replace ${i + 1}`).not.toBe(stamps[i - 1]);
    expect(await boardStamp(home)).toBe(stamps.at(-1)); // nothing changed: the same stamp
  });

  it('opens nothing: a store it could not read still has its stamp', async () => {
    const home = tempDir();
    mkdirSync(join(home, 'tasks'));
    replace(home, '{"seq":1}\n');
    const readable = await boardStamp(home);
    chmodSync(join(home, 'tasks', 'state.json'), 0o000);
    expect(await boardStamp(home)).toBe(readable);
    chmodSync(join(home, 'tasks', 'state.json'), 0o600);
  });
});
