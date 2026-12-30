// The public line, as a pipe, with the release host and the unit manager replaced. The archive is real:
// its runtime leaves evidence of even one instruction executed before an integrity or platform check.
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const sha = '0123456789abcdef0123456789abcdef01234567';
const day = '2026-12-30';
const release = '0.0.0-01234567-afe0';
const script = resolve(__dirname, '../scripts/install-mawsd.sh');
let home: string;
let pack: { file: string; bytes: number; sha256: string; glibc: string; release: string; unpackedBytes: number };
const stub = (name: string, body: string) => writeFileSync(join(home, name), '#!/bin/sh\n' + body + '\n', { mode: 0o700 });

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'maws-line-'));
  stub('uname', 'case "$1" in -m) echo x86_64;; *) echo Linux;; esac');
  stub('getconf', 'case "$1" in LONG_BIT) echo 64;; *) echo glibc 2.31;; esac');
  stub('systemctl', 'exit 0');
  stub('loginctl', 'echo yes');
  stub('flock', 'exit 0');
  stub('setsid', 'shift; exec "$@"');
  stub('curl', `while [ "$#" -gt 0 ]; do case "$1" in -o) shift; dest=$1;; https:*) url=$1;; esac; shift; done
echo "$url" >>"$HOME/requests"
case "$url" in
  */runs?*) echo '{"workflow_runs":[{"head_sha":"${sha}"}]}' ;;
  */git/commits/${sha}) echo '{"author":{"date":"wrong"},"committer":{"date":"${day}T10:00:00Z"}}' ;;
  */mawsd-packs-${day}/mawsd-${sha}.json) cat "$HOME/manifest" ;;
  */mawsd-packs-${day}/mawsd-${sha}-linux-x64.tar.gz) cat "$HOME/pack" ;;
  *) exit 22;;
esac >"$dest"
echo 200`);
  stub('sha256sum', 'shasum -a 256 "$@"');
  mkdirSync(join(home, release, 'runtime/bin'), { recursive: true });
  stub(release + '/runtime/bin/node', `echo "$@" >> "$HOME/ran"
case "$1" in
  -e) exec "${process.execPath}" "$@" ;;
esac
if [ -n "$REFUSE" ]; then printf '{"ok":false,"reason":"%s","detail":"no"}\\n' "$REFUSE"; exit 1; fi
mkdir -p "$HOME/.config/MAWS/mawsd/bin"
cp "$HOME/wrapper" "$HOME/.config/MAWS/mawsd/bin/mawsd"
echo '{"ok":true,"change":"same","release":{"release":"${release}"}}'`);
  stub('wrapper', `case "$1" in status) echo '{"running":true,"build":{"commit":"01234567"}}';; *) echo "unexpected prompt" >&2; exit 9;; esac`);
  execFileSync('tar', ['-czf', join(home, 'pack'), '-C', home, release]);
  const bytes = readFileSync(join(home, 'pack'));
  pack = { file: 'mawsd-' + sha + '-linux-x64.tar.gz', bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), glibc: '2.31', release, unpackedBytes: 4096 };
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

async function run(args = [sha, day], refuse = '', cut = false) {
  const manifest = { version: 1, commit: sha, committedAt: day + 'T10:00:00.000Z', order: 123, packs: { 'linux-x64': pack, 'linux-arm64': { ...pack, file: pack.file.replace('x64', 'arm64'), sha256: 'f'.repeat(64) } } };
  writeFileSync(join(home, 'manifest'), JSON.stringify(manifest, null, 2) + '\n');
  const src = readFileSync(script, 'utf8');
  const child = spawn('/bin/sh', ['-s', '--', ...args], { detached: true, timeout: 5000, env: { HOME: home, PATH: home + ':/usr/bin:/bin', REFUSE: refuse } });
  let text = '';
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { text += String(chunk); });
  child.stdin.end(cut ? src.slice(0, -10) : src);
  const status = await new Promise<number | null>((resolve, reject) => child.once('error', reject).once('close', resolve));
  return { status, text, executed: existsSync(join(home, 'ran')) };
}

it.each([['sha256', '0'.repeat(64)], ['bytes', 4], ['glibc', '2.32'], ['release', '../bad'], ['unpackedBytes', 90000000000000]])('rejects the wrong %s before running any of the download', async (field, value) => {
  Object.assign(pack, { [field]: value });
  const result = await run();
  expect(result.status).toBe(1);
  expect(result.executed).toBe(false);
  expect(result.text).toMatch(/download|space|glibc|manifest/i);
});
it.each([['404', 22, /no Linux package/i], ['000', 6, /connection/i], ['503', 22, /try again/i]] as const)('distinguishes a missing package from a failed connection (HTTP %s)', async (status, exit, expected) => {
  stub('curl', 'echo ' + status + '; exit ' + exit);
  const result = await run();
  expect(result.status).toBe(1);
  expect(result.executed).toBe(false);
  expect(result.text).toMatch(expected);
  if (status !== '000') expect(result.text).not.toMatch(/check the connection/i);
  if (status !== '404') expect(result.text).not.toMatch(/no Linux package/i);
});

it('cuts before the end cannot start even the first download', async () => {
  expect((await run([], '', true)).status).not.toBe(0);
  expect(existsSync(join(home, 'requests'))).toBe(false);
});
it.each([[true], [false]])('installs without sudo and gives the next command without a tty, pinned: %s', async (pinned) => {
  const ran = await run(pinned ? [sha, day] : []);
  expect(ran.text).toContain('mawsd enroll');
  expect(ran.status).toBe(0);
  expect(readFileSync(join(home, 'ran'), 'utf8')).toMatch(/install .*--unprivileged --if-newer/);
  expect(readFileSync(join(home, 'requests'), 'utf8').includes('branch=master')).toBe(!pinned);
});
it('a second run with the right service already active does not restart it or need space for another download', async () => {
  const root = join(home, '.local/share/maws/mawsd');
  mkdirSync(join(root, 'releases'), { recursive: true });
  const rebuild = '0.0.0-01234567-deadbeef';
  writeFileSync(join(home, release, 'package.json'), JSON.stringify({ mawsd: { sha, release: rebuild } }));
  symlinkSync(join(home, release), join(root, 'releases', rebuild));
  symlinkSync('releases/' + rebuild, join(root, 'current'));
  const bin = join(home, '.config/MAWS/mawsd/bin');
  mkdirSync(bin, { recursive: true });
  symlinkSync(join(home, 'wrapper'), join(bin, 'mawsd'));
  stub('df', 'echo 0');
  const ran = await run();
  expect(ran.text).toContain('/mawsd/bin/mawsd enroll');
  expect(ran.status).toBe(0);
  expect(readFileSync(join(home, 'requests'), 'utf8')).not.toContain('.tar.gz');
  stub('loginctl', 'echo no');
  stub('df', 'echo "fs 0 0 9999999 0 home"');
  expect((await run(undefined, 'linger')).text).toContain('enable-linger');
});

it('a newer service that runs is left as it is and goes on to the code', async () => {
  const bin = join(home, '.config/MAWS/mawsd/bin');
  mkdirSync(bin, { recursive: true });
  stub('.config/MAWS/mawsd/bin/mawsd', `echo '{"running":true,"build":{"commit":"fedcba98"}}'`);
  const ran = await run(undefined, 'newer');
  expect(ran.text).toContain('mawsd enroll');
  expect(ran.status).toBe(0);
});
it.each([['newer', /newer/], ['incomparable', /compare/], ['linger', /enable-linger/], ['no-user-manager', /systemd/], ['under-way', /may still be restarting/], ['not-running', /doesn’t run here now/]])('explains an install refusal: %s', async (why, words) => {
  const ran = await run(undefined, why);
  expect(ran.status).toBe(1);
  expect(ran.text).toMatch(words);
});

// RW11 H5: the line of an update, for a machine that is enrolled already
describe('as an update', () => {
  const update = [sha, day, 'update'];
  const older = () => {
    mkdirSync(join(home, '.config/MAWS/mawsd/bin'), { recursive: true });
    stub('.config/MAWS/mawsd/bin/mawsd', `case "$1" in status) echo '{"running":true,"build":{"commit":"fedcba98"}}';; *) echo "unexpected prompt" >&2; exit 9;; esac`);
  };
  it('installs as ever and ends there: no code is asked for, nor told how to', async () => {
    older();
    const ran = await run(update);
    expect(readFileSync(join(home, 'ran'), 'utf8')).toMatch(/install .*--unprivileged --if-newer/);
    expect(ran.text.trim().split('\n').at(-1)).toBe('This machine runs the new MAWS now.');
    expect(ran.text).not.toMatch(/enroll|unexpected/);
    expect(ran.status).toBe(0);
  });
  it('refuses where a newer one runs, rather than passing over it', async () => {
    older();
    const ran = await run(update, 'newer');
    expect(ran.text).toContain('This machine has a newer MAWS; update the other Mac and try again.');
    expect(ran.text).not.toContain('runs the new MAWS now');
    expect(ran.status).toBe(1);
  });
  it('says why it failed as ever', async () => expect((await run(update, 'busy')).text).toContain('Another installation is in progress'));
  it('claims nothing of a build that is there and doesn’t answer, and says what helps', async () => {
    older(); // as a service that hangs and is left alone: it never names the build
    stub('sleep', 'exit 0');
    writeFileSync(join(home, 'wrapper'), readFileSync(join(home, '.config/MAWS/mawsd/bin/mawsd')));
    const ran = await run(update);
    expect(ran.text).toContain('systemctl --user restart mawsd.service');
    expect(ran.text).not.toContain('runs the new MAWS now');
    expect(ran.status).toBe(1);
  });
  it('takes no other word', async () => {
    const other = await run([sha, day, 'enroll']);
    expect([other.status, other.executed]).toEqual([1, false]);
    expect(other.text).toContain('exactly as shown');
  });
});
