// The `gh` of an app run on invented pull requests (./pulls-scene.ts): `node fake-gh.mts <directory> …gh's arguments`
// answers from the stand-in GitHub kept in `<directory>/state.json` and appends each call to `<directory>/calls.log`, one
// JSON line each.
import { appendFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { answer, type FakeState } from '../../test/support/fake-github.ts';

const [directory, ...argv] = process.argv.slice(2) as [string, ...string[]];
const input = argv.includes('--input') ? readFileSync(0, 'utf8') : '';
const lock = join(directory, 'lock');
for (;;) {
  try {
    mkdirSync(lock);
    break;
  } catch {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  }
}
try {
  const file = join(directory, 'state.json');
  const state = JSON.parse(readFileSync(file, 'utf8')) as FakeState;
  const said = answer(state, argv, input);
  writeFileSync(file, JSON.stringify(state));
  appendFileSync(join(directory, 'calls.log'), `${JSON.stringify({ argv, input })}\n`);
  process.stdout.write(said.stdout);
  process.stderr.write(said.stderr);
  process.exitCode = said.code;
} finally {
  rmSync(lock, { recursive: true, force: true });
}
