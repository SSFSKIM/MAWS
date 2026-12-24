import { lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { saveTextFile } from './save-text';
import { openSettingsFile } from '@shared/settings/file-store';
import { clientSettingsRules } from '../client/settings-store'; // P5 O3-A: the client file's rules

vi.mock('node:crypto', async (original) => ({ ...await original<typeof import('node:crypto')>(), randomUUID: () => 'fixed-random-id' }));
vi.mock('../ipc/router', () => ({ registerMainHandler: vi.fn(), CommandFailure: Error }));
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'maws-atomic-')); });
afterEach(() => rmSync(dir, { recursive: true, force: true }));

// The asynchronous and the synchronous write (@shared/fs/atomic-write.ts), each by one of its callers
it.each(['export', 'settings'])('%s never follows or removes a pre-created temporary symlink', async (writer) => {
  const parent = join(dir, 'chosen');
  mkdirSync(parent);
  const victim = join(dir, 'unrelated.txt');
  writeFileSync(victim, 'keep me');
  const file = join(parent, 'target.json');
  const traps = [join(parent, `.target.json.${process.pid}.tmp`), `${file}.${process.pid}.tmp`, join(parent, '.target.fixed-random-id.tmp'), join(parent, '.target.json.fixed-random-id.tmp'), join(parent, '.fixed-random-id.tmp')];
  for (const trap of traps) symlinkSync(victim, trap);
  await expect(Promise.resolve().then(async () => {
    if (writer === 'export') await saveTextFile({ defaultName: 'target.json', text: 'replacement' }, null, { downloads: parent, port: { save: async () => ({ path: file }) } });
    if (writer === 'settings') openSettingsFile(file, clientSettingsRules).update((settings) => ({ ...settings, theme: 'dark' }));
  })).rejects.toMatchObject({ code: 'EEXIST' });
  expect(readFileSync(victim, 'utf8')).toBe('keep me');
  for (const trap of traps) expect(lstatSync(trap).isSymbolicLink()).toBe(true);
});
