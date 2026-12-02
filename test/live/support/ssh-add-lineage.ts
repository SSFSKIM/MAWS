// The update proof's lineage (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4, "The
// two packs of the update proof"; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7). A pack published off master has no order, and by A35 two such packs are incomparable; the live test
// gives two of them a lineage it states. `lineagePack` unpacks a published x64 pack, writes `mawsd.order` into its
// package.json (its `mawsd.sha` left as it is), packs it again with the real tar, and serves it from a pack source of the
// test's own: a manifest like the published one, its arm64 entry as published, its x64 entry the repacked archive's
// size, sha256 and unpacked size (the sum of its regular files' sizes, as the publisher counts it). The pack is then
// fetched through `packSource`, so the manifest and the archive are held to the same checks the app's are.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packSource, tagFor, type FetchedPack, type Manifest } from '../../../src/main/ssh-add';

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** The sum of the sizes of the regular files under `dir` (.github/scripts/mawsd-packs-publish.mjs's `unpackedBytes`). */
export function unpackedBytes(dir: string): number {
  let sum = 0;
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    const stat = lstatSync(path);
    if (stat.isDirectory()) sum += unpackedBytes(path);
    else if (stat.isFile()) sum += stat.size;
  }
  return sum;
}

export async function lineagePack(input: { published: FetchedPack; manifest: Manifest; order: number; scratch: string }): Promise<FetchedPack & { manifest: Manifest }> {
  const { published, manifest, order } = input;
  const dir = mkdtempSync(join(input.scratch, `order-${order}-`));
  const tree = join(dir, 'tree');
  mkdirSync(tree);
  const unpack = spawnSync('tar', ['-xzf', published.archive, '-C', tree], { encoding: 'utf8' });
  if (unpack.status !== 0) throw new Error(`tar -x: ${unpack.stderr}`);
  const packageJson = join(tree, published.pack.release, 'package.json');
  const json = JSON.parse(readFileSync(packageJson, 'utf8')) as { mawsd: { sha: string; order: number | null } };
  if (json.mawsd.sha !== manifest.commit) throw new Error(`the pack names ${json.mawsd.sha}, not ${manifest.commit}`);
  json.mawsd.order = order;
  writeFileSync(packageJson, `${JSON.stringify(json, null, 2)}\n`);
  const archive = join(dir, published.pack.file);
  // no extended attributes or AppleDouble files from a Mac's tar, which the machine's GNU tar would warn about
  const pack = spawnSync('tar', ['--no-xattrs', '-czf', archive, '-C', tree, published.pack.release], { encoding: 'utf8', env: { ...process.env, COPYFILE_DISABLE: '1' } });
  if (pack.status !== 0) throw new Error(`tar -c: ${pack.stderr}`);
  const bytes = readFileSync(archive);
  const x64 = { ...published.pack, sha256: sha256(bytes), bytes: statSync(archive).size, unpackedBytes: unpackedBytes(join(tree, published.pack.release)) };
  const served: Manifest = { ...manifest, order, packs: { 'linux-x64': x64, 'linux-arm64': manifest.packs['linux-arm64'] } };
  const at = `lineage:/${tagFor(manifest.committedAt)}`;
  const files = new Map<string, Buffer>([
    [`${at}/mawsd-${manifest.commit}.json`, Buffer.from(JSON.stringify(served))],
    [`${at}/${x64.file}`, bytes],
  ]);
  const fetch = (async (url: string | URL | Request) => {
    const body = files.get(String(url));
    return body === undefined ? new Response('Not Found', { status: 404 }) : new Response(new Uint8Array(body));
  }) as typeof globalThis.fetch;
  const source = packSource({ base: 'lineage:', fetch, build: { sha: manifest.commit, order, committedAt: manifest.committedAt }, cacheDir: join(dir, 'cache'), retryDelaysMs: [] });
  const fetched = await source.fetch('x64');
  return { ...fetched, manifest: await source.manifest() };
}
