// The shared confinement's removal policy (docs/doperpowers/plans/2026-11-28-task-board-b2-local-page.md H6): the
// sheet's registration reads its file whole and answers `left` for one it cannot read, as before the confinement was
// shared; only the board's removal is bounded. The sheet's own cases are registration.test.ts's, which stands unedited.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boardSurfacesDir, removeBoardRegistration } from './board-registration';
import { CONFINED_FILE_MAX } from './confined-file';
import { removeRegistration, surfacesDir } from './registration';

// A read that fails after the file opened (an I/O error under it), told by the case that wants one
const failing = vi.hoisted(() => ({ reads: false }));
vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>();
  const fail = () => {
    throw Object.assign(new Error('i/o error'), { code: 'EIO' });
  };
  return {
    ...actual,
    readFileSync: ((...args: Parameters<typeof actual.readFileSync>) => (failing.reads && typeof args[0] === 'number' ? fail() : actual.readFileSync(...args))) as unknown as typeof actual.readFileSync,
    readSync: ((...args: Parameters<typeof actual.readSync>) => (failing.reads ? fail() : actual.readSync(...args))) as unknown as typeof actual.readSync,
  };
});

let scratch: string;
let home: string;
beforeEach(() => {
  scratch = mkdtempSync(join(tmpdir(), 'maws-confined-'));
  home = join(scratch, 'sminos');
  mkdirSync(home);
  failing.reads = false;
});
afterEach(() => {
  failing.reads = false;
  rmSync(scratch, { recursive: true, force: true });
});

const padded = () => JSON.stringify({ v: 1, name: 'mawsd', pid: process.pid, pad: 'x'.repeat(CONFINED_FILE_MAX * 2) });

describe('the sheet’s removal, as it was', () => {
  it('removes a file naming this process however large it is', () => {
    mkdirSync(surfacesDir(home), { recursive: true });
    writeFileSync(join(surfacesDir(home), 'mawsd.json'), padded());
    expect(removeRegistration(home, 'mawsd', process.pid)).toBe('removed');
    expect(existsSync(join(surfacesDir(home), 'mawsd.json'))).toBe(false);
  });

  it('answers left, and removes nothing, for a file it cannot read', () => {
    mkdirSync(surfacesDir(home), { recursive: true });
    writeFileSync(join(surfacesDir(home), 'mawsd.json'), JSON.stringify({ v: 1, name: 'mawsd', pid: process.pid }));
    failing.reads = true;
    expect(removeRegistration(home, 'mawsd', process.pid)).toBe('left');
    failing.reads = false;
    expect(existsSync(join(surfacesDir(home), 'mawsd.json'))).toBe(true);
  });
});

describe('the board’s removal, bounded', () => {
  it('leaves unread a file past the bound naming this process, and answers left for one it cannot read', () => {
    mkdirSync(boardSurfacesDir(home), { recursive: true });
    const file = join(boardSurfacesDir(home), 'mawsd.json');
    writeFileSync(file, padded());
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('left');
    expect(readFileSync(file, 'utf8')).toBe(padded());
    writeFileSync(file, JSON.stringify({ v: 1, name: 'mawsd', pid: process.pid }));
    failing.reads = true;
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('left');
    failing.reads = false;
    expect(existsSync(file)).toBe(true);
    expect(removeBoardRegistration(home, 'mawsd', process.pid)).toBe('removed');
  });
});
