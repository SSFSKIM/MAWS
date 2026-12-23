// The source sheet's Download (P3-E2 M3; parent Decision Log 18, ledger X23's `downloadAsset` amendment): main resolves
// the artifact's own immutable asset through the host's `artifacts.content`, shows Save under Downloads with a
// basename-only suggestion, copies the bytes and answers the path.
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { createAssetDownload, safeDownloadName, type AssetDownloadDeps } from './download';

const ID = '00000000-0000-4000-8000-000000000001';
let dir: string;
let blob: string;
const BYTES = new Uint8Array([0x72, 0x65, 0x67, 0x69, 0x6f, 0x6e, 0x0a, 0xff, 0x00, 0xea, 0xb0, 0x80]); // not UTF-8 clean on purpose

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'maws-dashboard-download-'));
  mkdirSync(join(dir, 'Downloads'));
  blob = join(dir, 'blob');
  writeFileSync(blob, BYTES);
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function deps(): AssetDownloadDeps & { asked: CommandInput<'artifacts.content'>[] } {
  const asked: CommandInput<'artifacts.content'>[] = [];
  const call = async <N extends CommandName>(name: N, input: CommandInput<N>): Promise<CommandResult<N>> => {
    if (name !== 'artifacts.content') throw new Error(`unexpected ${name}`);
    const content = input as CommandInput<'artifacts.content'>;
    asked.push(content);
    return { ok: true, value: { revision: 4, kind: 'dashboard', name: 'sales.csv', size: BYTES.length, sha256: 'x', path: blob } } as never;
  };
  return { call, downloads: () => join(dir, 'Downloads'), port: { save: vi.fn(async (_client: unknown, options: { defaultPath: string }) => ({ path: options.defaultPath })) }, env: {}, asked };
}

describe('downloadAsset', () => {
  it('saves the artifact\'s own asset byte for byte where the owner chose, suggesting the descriptor\'s name under Downloads', async () => {
    const d = deps();
    const { path } = await createAssetDownload(d).downloadAsset({ artifactId: ID, ref: 'assets/sales.csv', name: 'sales.tsv' }, null);
    expect(d.port.save).toHaveBeenCalledWith(null, { defaultPath: join(dir, 'Downloads', 'sales.tsv') });
    expect(path).toBe(join(dir, 'Downloads', 'sales.tsv'));
    expect(new Uint8Array(readFileSync(path!))).toEqual(BYTES);
    expect(readdirSync(join(dir, 'Downloads'))).toEqual(['sales.tsv']); // no temporary file left beside it
    expect(d.asked).toEqual([{ artifactId: ID, path: 'assets/sales.csv' }]);
  });
});

describe('safeDownloadName', () => {
  it('keeps a basename only: no separator, no dot-directory, no control character', () => {
    expect(safeDownloadName('../../etc/passwd', 'sales.csv')).toBe('passwd');
    expect(safeDownloadName('C:\\Users\\x\\data.tsv', 'sales.csv')).toBe('data.tsv');
    expect(safeDownloadName('..', 'sales.csv')).toBe('sales.csv');
    expect(safeDownloadName('a/..', 'sales.csv')).toBe('sales.csv');
    expect(safeDownloadName('.', 'sales.csv')).toBe('sales.csv');
    expect(safeDownloadName('.hidden.csv', 'sales.csv')).toBe('hidden.csv');
    expect(safeDownloadName('re\u0000port\u0007:1.csv', 'sales.csv')).toBe('report-1.csv');
    expect(safeDownloadName('   ', 'sales.csv')).toBe('sales.csv');
    expect(safeDownloadName(undefined, '../x/..')).toBe('dataset');
    expect(safeDownloadName('매출 2026.csv', 'sales.csv')).toBe('매출 2026.csv');
    expect(safeDownloadName(`${'a'.repeat(300)}.csv`, 'sales.csv')).toHaveLength(200);
  });
});
