import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { seedCheckout, workspaceWitness, type Request } from './depth';

const scratch: string[] = [];
function dir() {
  const cwd = mkdtempSync(join(tmpdir(), 'rw-depth-'));
  scratch.push(cwd);
  return cwd;
}
afterEach(() => { for (const cwd of scratch.splice(0)) rmSync(cwd, { recursive: true, force: true }); });

test('same byte count, stale file, wrong checkout or repeated read cannot pass as a fresh hit', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 1, false);
  const w = workspaceWitness('file', { cwd, session: 's', ordinal: 1 });
  const input = { appSessionId: 's', path: f.file };
  const read = (fields: Request, content: string) => w.begin('files.read', fields)?.({ content });
  read({ ...input, path: '/different' }, f.body);
  expect(w.marks).toEqual([]);
  read(input, f.body.slice(0, -1) + '!');
  expect(w.marks.map(([k]) => k)).toEqual(['receive']);
  read(input, f.body);
  expect(w.marks.map(([k]) => k)).toEqual(['receive', 'snapshot']);
  expect([w.reads, w.repeated]).toEqual([2, 1]);
});

test('a conflict receipt needs a stale base and an unchanged rival version on disk', () => {
  const cwd = dir();
  const f = seedCheckout(cwd, 0, false);
  const w = workspaceWitness('save-race', { cwd, session: 's', ordinal: 0 });
  writeFileSync(f.file, f.rival);
  const end = w.begin('files.write', { appSessionId: 's', path: f.file, expectedHash: f.hash, content: f.edit })!;
  writeFileSync(f.file, f.edit);
  end({ status: 'conflict' });
  expect(w.marks.map(([k]) => k)).not.toContain('verified');
  expect(w.violation).toBe('text-loss');
});
