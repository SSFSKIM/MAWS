import { mkdtempSync, readdirSync, rmSync, statSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ModDrawings } from './mod-drawings';

vi.mock('../ipc/router', () => ({ registerMainHandler: () => {} }));

describe('the files of what the mods last drew', () => {
  let dir: string;
  let folder: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'maws-drawings-'));
    folder = join(dir, 'mod-drawings');
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('the last text asked for stands, a read waits for it, and nobody else can read the file', async () => {
    const drawings = new ModDrawings(folder);
    expect(await drawings.read('m/a')).toBeNull();
    for (const text of ['one', 'two', 'three']) void drawings.write('m/a', text);
    expect(await drawings.read('m/a')).toBe('three');
    expect(statSync(join(folder, readdirSync(folder)[0]!)).mode & 0o077).toBe(0);
    void drawings.write('m/a', null);
    await drawings.settled();
    expect(readdirSync(folder)).toEqual([]);
    await drawings.write('m/a', null); // none there is no failure
  });

  it('lets the oldest go past the bound', async () => {
    const drawings = new ModDrawings(folder, 2);
    await drawings.write('m/a', 'a');
    utimesSync(join(folder, readdirSync(folder)[0]!), 1, 1);
    await drawings.write('m/b', 'b');
    await drawings.write('m/c', 'c');
    expect(await Promise.all(['m/a', 'm/b', 'm/c'].map((session) => drawings.read(session)))).toEqual([null, 'b', 'c']);
  });
});
