import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClientPort } from '@shared/client/port';
import { saveTextFile } from './save-text';

type SaveDialog = ClientPort['save'];

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'maws-save-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('layout.saveTextFile writes then renames', () => {
  it('opens the save dialog at Downloads/<defaultName> and saves the text without temporary leftovers', async () => {
    const target = join(dir, 'a.txt');
    const save = vi.fn<SaveDialog>(async () => ({ path: target }));
    const result = await saveTextFile({ defaultName: 'a.txt', text: 'Reply with exactly OK\n' }, null, { port: { save }, downloads: '/Users/new/Downloads' });
    expect(save).toHaveBeenCalledExactlyOnceWith(null, { defaultPath: '/Users/new/Downloads/a.txt' });
    expect(result).toEqual({ saved: true, path: target });
    expect(readFileSync(target, 'utf8')).toBe('Reply with exactly OK\n');
    expect(readdirSync(dir)).toEqual(['a.txt']);
  });

  it('refuses a defaultName with a path separator before opening any dialog', async () => {
    const save = vi.fn<SaveDialog>();
    for (const defaultName of ['../x.txt', 'a/b.txt', 'a\\b.txt']) {
      await expect(saveTextFile({ defaultName, text: 'x' }, null, { port: { save }, downloads: dir })).rejects.toMatchObject({
        error: { code: 'invalid_input' },
      });
    }
    expect(save).not.toHaveBeenCalled();
  });
});
