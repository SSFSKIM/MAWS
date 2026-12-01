// Installing mawsd on a Linux machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4,
// A27, Interfaces 2 and 5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7): the room checked first, each upload in its own directory and only its own removed, whatever the outcome,
// the install run from the pack with no sudo, `install --json`'s answers mapped to their reasons, and the wait for
// `status` to name this build. Under a scripted session, and under a local one that unpacks a real archive with the
// real tar into a scratch home and runs a stand-in pack's program.
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { installMawsd, type InstallDeps } from './install';
import { readProbe } from './probe';
import { localSession, scriptedSession } from './session.fake';
import type { InstallProgress, ManifestPack } from './types';

const RELEASE = '0.0.0-1a2b3c4d-0f1e2d3c4b5a';
const OLD_RELEASE = '0.0.0-99aa88bb-111111111111';
const HOME = '/home/probe dir';
const PROFILE = `${HOME}/.config/MAWS`;
const WRAPPER = `${PROFILE}/mawsd/bin/mawsd`;
const ARCHIVE_BYTES = Buffer.from('a pack, as gzip would have it');
const PACK: ManifestPack = { file: 'mawsd-x-linux-x64.tar.gz', sha256: '0'.repeat(64), bytes: 50_000_000, unpackedBytes: 150_000_000, release: RELEASE, glibc: '2.28' };
const FACTS = { ...readProbe(`os=Linux\narch=x86_64\nuser=probe\nhome=${HOME}\nhome_writable=yes\nfree_kb=4000000\nprofile=${PROFILE}\nlibc=glibc 2.39\nuser_manager=yes\ninstalled=none\n`) };

const answer = (over: Record<string, unknown> = {}) =>
  JSON.stringify({ ok: true, change: 'installed', release: { release: RELEASE, previous: null, flipped: true, pruned: [] }, unit: { name: 'mawsd.service', change: 'loaded', file: '/x' }, wrapper: WRAPPER, ref: null, ...over });
const running = (commit: string) => JSON.stringify({ running: true, build: { version: '0.0.0', commit, builtAt: 'x', buildId: 'y', engineHostBuildId: 'z' }, machine: 'Qm9hcmQ5MzRidWlsZGJveA', unit: null });

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function archiveFile(bytes = ARCHIVE_BYTES): string {
  const root = mkdtempSync(join(tmpdir(), 'maws-install-'));
  roots.push(root);
  writeFileSync(join(root, 'pack.tar.gz'), bytes);
  return join(root, 'pack.tar.gz');
}

// A clock the wait reads, moved by its sleeps.
function clock(): Required<Pick<InstallDeps, 'now' | 'sleep'>> & { slept: number } {
  let now = 0;
  const state = {
    slept: 0,
    now: () => now,
    sleep: async (ms: number) => {
      now += ms;
      state.slept += ms;
    },
  };
  return state;
}

type Script = { upload?: { code: number; stderr?: string }; install?: { code: number; stdout?: string; stderr?: string }; statuses?: Array<{ code: number; stdout?: string }> };

function machine(script: Script = {}) {
  const statuses = [...(script.statuses ?? [{ code: 0, stdout: running('1a2b3c4d') }])];
  return scriptedSession((command) => {
    if (command.startsWith(`'/bin/sh' '-c' 'set -e`)) return script.upload ?? { code: 0 };
    if (command.includes(`'install' '--json'`)) return script.install ?? { code: 0, stdout: `${answer()}\n` };
    if (command.startsWith(`'/bin/sh' '-c' 'rm -rf`)) return { code: 0 };
    if (command === `'${WRAPPER}' 'status' '--json'`) return statuses.length > 1 ? statuses.shift()! : statuses[0]!;
    return { code: 127, stderr: `unexpected ${command}` };
  });
}

const install = (session: ReturnType<typeof machine>, over: Partial<InstallDeps> = {}, facts = FACTS, onProgress: (progress: InstallProgress) => void = () => undefined) =>
  installMawsd(session, facts, { archive: archiveFile(), pack: PACK }, onProgress, { ...clock(), random: () => 'f'.repeat(32), ...over });

const UPLOAD_DIR = `${HOME}/.local/share/maws/mawsd/upload/${'f'.repeat(32)}`;

describe('installMawsd under a scripted session', () => {
  it('uploads into its own directory, installs from the pack with no sudo, removes its directory, and waits for this build', async () => {
    const session = machine();
    const progress: InstallProgress[] = [];
    expect(await install(session, {}, FACTS, (p) => progress.push(p))).toEqual({ change: 'installed', release: RELEASE });
    const commands = session.ran.map(({ command }) => command);
    expect(commands).toHaveLength(4);
    expect(commands[0]).toContain(`'${HOME}/.local/share/maws/mawsd/upload' '${UPLOAD_DIR}'`);
    expect(session.ran[0]!.stdin).toBe(ARCHIVE_BYTES.toString('latin1'));
    expect(commands[1]).toBe(`'${UPLOAD_DIR}/${RELEASE}/runtime/bin/node' '${UPLOAD_DIR}/${RELEASE}/out/main/mawsd.js' 'install' '--json' '--unprivileged' '--if-newer'`);
    expect(commands[2]).toBe(`'/bin/sh' '-c' 'rm -rf -- "$1"' 'sh' '${UPLOAD_DIR}'`);
    expect(commands[3]).toBe(`'${WRAPPER}' 'status' '--json'`);
    expect(commands.some((command) => /sudo/.test(command))).toBe(false);
    expect(progress[0]).toEqual({ phase: 'copy', done: 0, total: PACK.bytes }); // the manifest's size, which the archive was held to
    expect(progress).toContainEqual({ phase: 'copy', done: ARCHIVE_BYTES.length, total: PACK.bytes });
    expect(progress.at(-1)).toEqual({ phase: 'install', done: 0, total: null });
  });

  it('gives each upload a directory of its own', async () => {
    const session = machine();
    const ids = ['1'.repeat(32), '2'.repeat(32)];
    await install(session, { random: () => ids.shift()! });
    await install(session, { random: () => ids.shift() ?? 'x' });
    const uploads = session.ran.filter(({ command }) => command.startsWith(`'/bin/sh' '-c' 'set -e`)).map(({ command }) => command);
    const removals = session.ran.filter(({ command }) => command.includes('rm -rf')).map(({ command }) => command);
    expect(uploads[0]).toContain(`/upload/${'1'.repeat(32)}'`);
    expect(uploads[1]).toContain(`/upload/${'2'.repeat(32)}'`);
    expect(removals).toEqual([`'/bin/sh' '-c' 'rm -rf -- "$1"' 'sh' '${HOME}/.local/share/maws/mawsd/upload/${'1'.repeat(32)}'`, `'/bin/sh' '-c' 'rm -rf -- "$1"' 'sh' '${HOME}/.local/share/maws/mawsd/upload/${'2'.repeat(32)}'`]);
  });

  it('makes a random name of 32 hex by default', async () => {
    const session = machine();
    await installMawsd(session, FACTS, { archive: archiveFile(), pack: PACK }, () => undefined, clock());
    expect(session.ran[0]!.command).toMatch(/\/upload\/[0-9a-f]{32}'$/);
  });

  it('refuses a home without room for the archive and twice its unpacked size, before it copies anything', async () => {
    const session = machine();
    const tight = { ...FACTS, freeBytes: PACK.bytes + 2 * PACK.unpackedBytes - 1 };
    await expect(install(session, {}, tight)).rejects.toMatchObject({ reason: 'no-room', values: { n: '350' } });
    expect(session.ran).toEqual([]);
    await install(session, {}, { ...FACTS, freeBytes: PACK.bytes + 2 * PACK.unpackedBytes });
    await install(session, {}, { ...FACTS, freeBytes: null }); // unknown: tried
  });

  it('fails `copy` when the upload or the unpack fails, and still removes its directory', async () => {
    const session = machine({ upload: { code: 2, stderr: 'tar: Unexpected EOF in archive\n' } });
    await expect(install(session)).rejects.toMatchObject({ reason: 'copy', technical: expect.stringContaining('Unexpected EOF') });
    expect(session.ran.map(({ command }) => command).at(-1)).toContain('rm -rf');
    expect(session.ran.some(({ command }) => command.includes("'install'"))).toBe(false);
  });

  it.each([
    ['newer', { ok: false, reason: 'newer', detail: '--if-newer: the installed release x is newer' }, { reason: 'newer', values: {} }],
    ['incomparable', { ok: false, reason: 'incomparable', detail: 'd' }, { reason: 'incomparable', values: {} }],
    ['unknown-release', { ok: false, reason: 'unknown-release', detail: 'd' }, { reason: 'unknown-release', values: {} }],
    ['linger', { ok: false, reason: 'linger', detail: 'lingering could not be enabled for probe', user: 'probe' }, { reason: 'linger', values: { user: 'probe' } }],
    ['no-user-manager', { ok: false, reason: 'no-user-manager', detail: 'd' }, { reason: 'no-user-manager', values: {} }],
    ['failed', { ok: false, reason: 'failed', detail: 'EACCES: permission denied' }, { reason: 'install', values: {}, technical: 'EACCES: permission denied' }],
  ])('maps install --json’s %s to its reason, and removes the upload', async (_case, refusal, expected) => {
    const session = machine({ install: { code: 1, stdout: `${JSON.stringify(refusal)}\n` } });
    await expect(install(session)).rejects.toMatchObject(expected);
    expect(session.ran.map(({ command }) => command).at(-1)).toContain('rm -rf');
  });

  it('fails `install` on an answer that is not install --json’s, with what it printed', async () => {
    const session = machine({ install: { code: 1, stdout: '', stderr: 'node: cannot execute binary file\n' } });
    await expect(install(session)).rejects.toMatchObject({ reason: 'install', technical: expect.stringContaining('cannot execute binary file') });
    const odd = machine({ install: { code: 0, stdout: '{"ok":true,"change":"sideways"}\n' } });
    await expect(install(odd)).rejects.toMatchObject({ reason: 'install' });
  });

  it('reads `same` and `replaced`, and waits for the commit of the release that is current', async () => {
    const same = machine({ install: { code: 0, stdout: answer({ change: 'same', release: { release: OLD_RELEASE, previous: OLD_RELEASE, flipped: false, pruned: [] } }) }, statuses: [{ code: 0, stdout: running('99aa88bb') }] });
    expect(await install(same)).toEqual({ change: 'same', release: OLD_RELEASE });
    const replaced = machine({ install: { code: 0, stdout: answer({ change: 'replaced', release: { release: RELEASE, previous: OLD_RELEASE, flipped: true, pruned: [] } }) } });
    expect(await install(replaced)).toEqual({ change: 'replaced', release: RELEASE });
  });

  it('waits up to 30 s for status to name this build: not running, then the old build, then this one', async () => {
    const time = clock();
    const session = machine({ statuses: [{ code: 3, stdout: '{"running":false,"machine":null}' }, { code: 0, stdout: running('99aa88bb') }, { code: 0, stdout: running('1a2b3c4d') }] });
    await install(session, time);
    expect(session.ran.filter(({ command }) => command.includes("'status'"))).toHaveLength(3);
    expect(time.slept).toBeLessThan(30_000);
  });

  it('fails `not-started` when status never names this build within 30 s', async () => {
    const time = clock();
    const session = machine({ statuses: [{ code: 0, stdout: running('99aa88bb') }] });
    await expect(install(session, time)).rejects.toMatchObject({ reason: 'not-started', technical: expect.stringContaining('99aa88bb') });
    expect(time.now()).toBeGreaterThanOrEqual(30_000);
    expect(time.now()).toBeLessThan(32_000);
  });

  it('lets a lost connection through, after trying to remove its upload', async () => {
    const lost = { reason: 'connection-lost', technical: 'gone' };
    const session = scriptedSession((command) => (command.includes("'install'") ? { failure: lost } : { code: 0 }));
    await expect(install(session)).rejects.toBe(lost);
    expect(session.ran.at(-1)!.command).toContain('rm -rf');
  });

  it('refuses a home a quote would break, and a host that is not Linux, before any command', async () => {
    const session = machine();
    await expect(install(session, {}, { ...FACTS, home: "/home/o'neil" })).rejects.toMatchObject({ reason: 'unusual-home' });
    await expect(install(session, {}, { ...FACTS, os: 'Darwin' })).rejects.toThrow(/Linux/);
    expect(session.ran).toEqual([]);
  });
});

describe('installMawsd under a local session: the real tar, a stand-in pack', () => {
  it('unpacks the archive in a scratch home, runs the pack’s program, and leaves no upload behind', async () => {
    const root = mkdtempSync(join(tmpdir(), 'maws-install-local-'));
    roots.push(root);
    const home = join(root, 'home dir');
    const profile = join(home, '.config', 'MAWS');
    const wrapper = join(profile, 'mawsd', 'bin', 'mawsd');
    mkdirSync(home);
    // The stand-in pack: its node writes a wrapper that answers status with this build, records its arguments, and
    // answers install --json as mawsd does.
    const pack = join(root, 'src', RELEASE);
    mkdirSync(join(pack, 'runtime', 'bin'), { recursive: true });
    mkdirSync(join(pack, 'out', 'main'), { recursive: true });
    writeFileSync(join(pack, 'out', 'main', 'mawsd.js'), '// stand-in\n');
    writeFileSync(
      join(pack, 'runtime', 'bin', 'node'),
      [
        '#!/bin/sh',
        `printf '%s\\n' "$@" > '${join(root, 'args')}'`,
        `mkdir -p '${join(profile, 'mawsd', 'bin')}'`,
        `printf '#!/bin/sh\\ncat <<"EOF"\\n%s\\nEOF\\n' '${running('1a2b3c4d')}' > '${wrapper}'`,
        `chmod 700 '${wrapper}'`,
        `echo '${answer({ wrapper })}'`,
        '',
      ].join('\n'),
    );
    chmodSync(join(pack, 'runtime', 'bin', 'node'), 0o755);
    const archive = join(root, 'pack.tar.gz');
    expect(spawnSync('tar', ['-czf', archive, '-C', join(root, 'src'), RELEASE]).status).toBe(0);
    const bytes = readFileSync(archive);

    const upload = join(home, '.local', 'share', 'maws', 'mawsd', 'upload');
    mkdirSync(join(upload, 'b'.repeat(32)), { recursive: true }); // another Mac's upload, under way
    const facts = { ...FACTS, home, profile };
    const session = localSession({ HOME: home, PATH: '/usr/bin:/bin' });
    const done = await installMawsd(session, facts, { archive, pack: { ...PACK, bytes: bytes.length } }, () => undefined, { ...clock(), random: () => 'a'.repeat(32) });
    expect(done).toEqual({ change: 'installed', release: RELEASE });
    expect(readFileSync(join(root, 'args'), 'utf8').split('\n').slice(0, 5)).toEqual([join(upload, 'a'.repeat(32), RELEASE, 'out', 'main', 'mawsd.js'), 'install', '--json', '--unprivileged', '--if-newer']);
    expect(readdirSync(upload)).toEqual(['b'.repeat(32)]); // its own directory removed, and only its own
    expect(existsSync(wrapper)).toBe(true);
  });
});
