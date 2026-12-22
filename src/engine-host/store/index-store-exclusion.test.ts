// SB-20 against the real mark (docs/doperpowers/specs/2026-12-19-stored-index-design.md, Acceptance 4): the store's open
// reads NSURLIsExcludedFromBackupKey's sticky attribute off its directory through /usr/bin/xattr, sets it through
// osascript when absent, and writes only once it reads it back. macOS only: unit:darwin runs it
// (scripts/darwin-unit-files.sh lists it by its guard).
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { IndexStore, indexStoreDir, type StoreKey } from './index-store';

const STICKY_EXCLUSION = 'com.apple.metadata:com_apple_backup_excludeItem';
const attributes = (path: string) => execFileSync('/usr/bin/xattr', [path], { encoding: 'utf8' }).split('\n');
const key: StoreKey = { path: '/projects/demo/session.jsonl', sessionId: 'session', agentId: null, parentToolUseId: null, role: 'history' };
const header = {
  appSessionId: 'app-A',
  stat: { dev: 1, ino: 2, size: 10, birthtimeNs: '1', mtimeNs: '2', ctimeNs: '3' },
  end: 10,
  digest: { fn: 'sha1', segments: [{ start: 0, end: 10, hash: 'ab' }] },
  counts: {},
};

describe.skipIf(process.platform !== 'darwin')('the store’s Time Machine exclusion, with the real xattr and osascript', () => {
  it('marks a fresh directory at open, reads the mark back, and only then writes; a second open finds it set', async () => {
    const root = await mkdtemp(join(tmpdir(), 'maws-index-store-mark-'));
    try {
      const dir = indexStoreDir(root);
      const make = () => new IndexStore({ dir, buildId: 'build-1', freeBytes: async () => 2 ** 50 });
      const first = make();
      await first.open();
      expect(attributes(dir)).toContain(STICKY_EXCLUSION);
      expect(await first.put(key, header, [{ name: 's', bytes: Buffer.from('bytes') }], first.generation(key, 'app-A'))).toMatchObject({ kind: 'written' });
      const reports: string[] = [];
      const second = new IndexStore({ dir, buildId: 'build-1', freeBytes: async () => 2 ** 50, report: (report) => void reports.push(report.kind) });
      await second.open();
      expect(reports).not.toContain('exclusion-failed');
      expect(await second.read(key)).not.toBeNull();
      expect(await second.put({ ...key, role: 'events' }, header, [{ name: 's', bytes: Buffer.from('bytes') }], second.generation(key, 'app-A'))).toMatchObject({ kind: 'written' });
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
