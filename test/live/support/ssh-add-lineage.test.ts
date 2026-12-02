// The update proof's lineage, without a VM (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): a published
// pack given an order passes packSource's checks, with its x64 entry the repacked archive's and its arm64 entry as
// published.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import type { Manifest } from '../../../src/main/ssh-add';
import { lineagePack, unpackedBytes } from './ssh-add-lineage';

const SHA = '0123456789abcdef0123456789abcdef01234567';
const RELEASE = '0.0.0-01234567-0f1e2d3c4b5a';
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

it('serves a published pack given an order, through packSource, with its own size, hash and unpacked size', async () => {
  const root = mkdtempSync(join(tmpdir(), 'maws-lineage-'));
  roots.push(root);
  const tree = join(root, 'src', RELEASE);
  mkdirSync(join(tree, 'out', 'main'), { recursive: true });
  writeFileSync(join(tree, 'out', 'main', 'mawsd.js'), '// a pack\n');
  writeFileSync(join(tree, 'package.json'), `${JSON.stringify({ name: 'maws-mawsd', mawsd: { release: RELEASE, sha: SHA, committedAt: '2026-12-01T05:14:09.000Z', order: null } }, null, 2)}\n`);
  const archive = join(root, `mawsd-${SHA}-linux-x64.tar.gz`);
  expect(spawnSync('tar', ['-czf', archive, '-C', join(root, 'src'), RELEASE]).status).toBe(0);
  const bytes = readFileSync(archive);
  const entry = (file: string, data: Buffer) => ({ file, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length, unpackedBytes: unpackedBytes(tree), release: RELEASE, glibc: '2.28' });
  const arm64 = entry(`mawsd-${SHA}-linux-arm64.tar.gz`, Buffer.from('the arm64 pack, as published'));
  const manifest: Manifest = { version: 1, commit: SHA, committedAt: '2026-12-01T05:14:09.000Z', order: null, packs: { 'linux-x64': entry(`mawsd-${SHA}-linux-x64.tar.gz`, bytes), 'linux-arm64': arm64 } };

  const ordered = await lineagePack({ published: { archive, pack: manifest.packs['linux-x64'] }, manifest, order: 2, scratch: root });
  expect(ordered.pack.file).toBe(`mawsd-${SHA}-linux-x64.tar.gz`);
  expect(ordered.manifest).toMatchObject({ commit: SHA, order: 2, packs: { 'linux-x64': ordered.pack, 'linux-arm64': arm64 } });
  expect(ordered.pack.sha256).not.toBe(manifest.packs['linux-x64'].sha256);
  expect(ordered.pack.bytes).toBe(readFileSync(ordered.archive).length);
  const out = join(root, 'out');
  mkdirSync(out);
  expect(spawnSync('tar', ['-xzf', ordered.archive, '-C', out]).status).toBe(0);
  expect(ordered.pack.unpackedBytes).toBe(unpackedBytes(join(out, RELEASE)));
  expect(JSON.parse(readFileSync(join(out, RELEASE, 'package.json'), 'utf8')).mawsd).toMatchObject({ sha: SHA, order: 2 });
});
