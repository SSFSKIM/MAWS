// The zip writer the `claude` export packs Claude's files with: a standard archive (text deflated where that is smaller,
// bytes stored; UTF-8 names), read back by the system's `unzip` (export.test.ts reads its entries back).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { zipFiles } from './zip';

describe('zipFiles', () => {
  const files = {
    'tokens.json': `${JSON.stringify({ name: 'Harbor', color: { tokens: Array.from({ length: 40 }, (_, i) => ({ name: `c${i}`, value: '#123456' })) } }, null, 2)}\n`,
    'README.md': '# Harbor — 항구\n',
    'fonts/face.woff2': new Uint8Array([0x77, 0x4f, 0x46, 0x32, ...new Array<number>(64).fill(0)]), // would deflate: stored all the same
  };

  it.skipIf(!existsSync('/usr/bin/unzip'))('is an archive the system’s unzip tests clean', () => {
    const dir = mkdtempSync(join(tmpdir(), 'maws-zip-'));
    try {
      const path = join(dir, 'export.zip');
      writeFileSync(path, zipFiles(files));
      expect(execFileSync('/usr/bin/unzip', ['-t', path], { encoding: 'utf8' })).toContain('No errors detected');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
