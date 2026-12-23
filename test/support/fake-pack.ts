// A `mawsd` pack as `pnpm mawsd:pack` assembles it (P5 O2 M8; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M8 "The
// pack"), for the Linux release directory's tests (src/mawsd/release.ts) and the installer's: `out/main/mawsd.js`, a
// stand-in of the externals' closure, its package.json naming the release, and, unless asked not to, `runtime/bin/node`.
// The release is `0.0.0-<commit>`, with `-<content>` when given: the pack's own names end in its content's hash.
// Board ticket 934: with `identity`, its package.json carries the build's identity as the pack script now writes it
// (`sha`, the commit's 8 digits followed by 32 more unless given; `committedAt`; `order`); without, it is the shape the
// pack script wrote before builds carried one, which has no identity.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FakeIdentity {
  sha?: string;
  order: number | null;
  committedAt?: string;
}

export const fakeSha = (commit: string): string => `${commit}${'0'.repeat(40 - commit.length)}`;

export function fakePack(where: string, commit: string, { runtime = true, content, identity }: { runtime?: boolean; content?: string; identity?: FakeIdentity } = {}): string {
  const release = `0.0.0-${commit}${content === undefined ? '' : `-${content}`}`;
  const root = join(where, release);
  mkdirSync(join(root, 'out', 'main'), { recursive: true });
  writeFileSync(join(root, 'out', 'main', 'mawsd.js'), `// mawsd ${commit}${content === undefined ? '' : ` ${content}`}\n`);
  mkdirSync(join(root, 'out', 'main', 'assets'), { recursive: true });
  writeFileSync(join(root, 'out', 'main', 'assets', `asset-${content ?? commit}.css`), `/* ${release} */\n`); // a hashed ?asset file, as the engine host reads at run time
  mkdirSync(join(root, 'node_modules', 'zod'), { recursive: true });
  writeFileSync(join(root, 'node_modules', 'zod', 'package.json'), '{"name":"zod"}');
  if (runtime) {
    mkdirSync(join(root, 'runtime', 'bin'), { recursive: true });
    writeFileSync(join(root, 'runtime', 'bin', 'node'), '#!/bin/sh\n', { mode: 0o755 });
  }
  const known = identity === undefined ? {} : { sha: identity.sha ?? fakeSha(commit), committedAt: identity.committedAt ?? '2026-12-01T05:14:09.000Z', order: identity.order };
  const manifest = { name: 'maws-mawsd', version: '0.0.0', private: true, main: 'out/main/mawsd.js', mawsd: { release, commit, platform: 'linux', arch: 'x64', node: runtime ? '24.21.0' : null, ...known } };
  writeFileSync(join(root, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return root;
}

// The program a command line run from `root` is: its runtime (the pack's own, where it has one: a plain Node) and its
// entry.
export const packProgram = (root: string) => ({ runtime: join(root, 'runtime', 'bin', 'node'), entry: join(root, 'out', 'main', 'mawsd.js'), electron: false });
