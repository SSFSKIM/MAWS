import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import test from 'node:test';
import { URL, fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));

test('a Mac without the font refuses an archive whose sha256 is not the pin, before unpacking it', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'maws-ci-setup-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const bin = join(dir, 'bin'), home = join(dir, 'home'), fonts = join(home, 'Library/Fonts');
  for (const path of [bin, join(home, '.local/bin'), fonts]) mkdirSync(path, { recursive: true });
  const executable = (path, body) => writeFileSync(path, `#!/bin/bash\nset -eu\n${body}\n`, { mode: 0o755 });
  executable(join(bin, 'uname'), 'echo Darwin');
  executable(join(home, '.local/bin/claude'), 'exit 0');
  // The download (curl -o): bytes that are not the pinned release's.
  executable(join(bin, 'curl'), 'out=; prev=; for arg in "$@"; do if [[ $prev == -o ]]; then out=$arg; fi; prev=$arg; done; printf \'not the pinned archive\' >"$out"');
  const result = spawnSync('/bin/bash', [join(root, '.github/ci-setup.sh')], {
    cwd: root, env: { ...process.env, GH_TOKEN: '', GITHUB_TOKEN: '', HOME: home, PATH: `${bin}:/usr/bin:/bin`, CI: 'true' }, encoding: 'utf8',
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /refused: .*Meslo\.tar\.xz.* sha256 [0-9a-f]{64}, not the pinned /);
  assert.deepEqual(readdirSync(fonts), []);
});
