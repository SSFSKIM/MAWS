// The store's stamp (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md P7, §8): `-` with no store, a new
// stamp at each replace of the file, and a `stat` that opens nothing. The hosted store's H8 (T1): the same of sminos's
// delivery receipts, one file a session in each project's `delivered/`.
import { chmodSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { boardStamp, receiptsStamp } from './stamp';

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

describe('receiptsStamp', () => {
  const RECEIPT = '{"v":1,"notices":{"w1":{"4":{"outcome":"sent","at":"2026-12-05T10:00:00.000Z"}}}}\n';
  /** A file of `project`'s `delivered/` replaced whole, as sminos replaces one. */
  const delivered = (home: string, project: string, name: string, text: string): void => {
    const dir = join(home, 'projects', project, 'delivered');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '.tmp-step'), text);
    renameSync(join(dir, '.tmp-step'), join(dir, name));
  };

  it('answers `-` with no home, no projects, a project with no deliveries, or deliveries with no receipt', async () => {
    const home = tempDir();
    expect(await receiptsStamp(join(home, 'absent'))).toBe('-');
    expect(await receiptsStamp(home)).toBe('-');
    mkdirSync(join(home, 'projects', 'one'), { recursive: true });
    writeFileSync(join(home, 'projects', 'stray'), ''); // no directory
    expect(await receiptsStamp(home)).toBe('-');
    delivered(home, 'one', 's1.json', '{"w1":4}'); // sminos's delivery record, no receipt
    expect(await receiptsStamp(home)).toBe('-');
  });

  it('moves at each receipt written, whichever project and session it is of, its size unchanged among them, and at nothing else', async () => {
    const home = tempDir();
    const stamps: string[] = [];
    for (const [project, session] of [['one', 's1'], ['one', 's1'], ['one', 's2'], ['two', 's1']] as const) {
      delivered(home, project, `${session}.notices.json`, RECEIPT);
      stamps.push(await receiptsStamp(home));
    }
    expect(new Set(stamps).size).toBe(4);
    delivered(home, 'one', 's1.json', '{"w1":5}'); // a delivery of no notice of the board's keeps no receipt
    expect(await receiptsStamp(home)).toBe(stamps.at(-1));
  });

  it('opens no receipt: one it could not read still has its stamp', async () => {
    const home = tempDir();
    delivered(home, 'one', 's1.notices.json', RECEIPT);
    const readable = await receiptsStamp(home);
    const path = join(home, 'projects', 'one', 'delivered', 's1.notices.json');
    chmodSync(path, 0o000);
    expect(await receiptsStamp(home)).toBe(readable);
    chmodSync(path, 0o600);
  });
});
