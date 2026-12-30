// Installing mawsd on a Linux machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4,
// A27, Interfaces 2 and 5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7): the room checked first; one script that owns its upload directory unpacks, installs from the pack with no
// sudo and removes the directory on its way out, by its trap, a hang-up and a failed remove included; `install --json`'s
// answers mapped to their reasons only with the exit codes their contract gives; and the wait for `status` to name this
// build, held to 30 s. Under a scripted session, and under a local one that runs the real script with the real tar in a
// scratch home and a stand-in pack's program.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Confirmed } from '@shared/daemon/confirmed';
import { renderRemoteCommand } from '../ssh/args';
import { remoteCommand } from './commands';
import { installMawsd, sendAndInstall, UPLOAD_AND_INSTALL, type InstallDeps } from './install';
import { readProbe } from './probe';
import type { SshSession } from '../ssh';
import { localSession, scriptedSession } from './session.fake';
import type { ManifestPack } from './types';

const RELEASE = '0.0.0-1a2b3c4d-0f1e2d3c4b5a';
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

type Reply = { code: number; stdout?: string; stderr?: string };
const UNPACKED = 'maws-upload-unpacked\n';
const installed = (stdout = answer(), code = 0, stderr = UNPACKED): Reply => ({ code, stdout: `${stdout}\n`, stderr });

// The machine: the one upload-and-install channel answers `channel`; status answers in turn, or by the clock.
function machine(channel: Reply = installed(), statuses: Array<Reply> | ((now: number) => Reply) = [{ code: 0, stdout: running('1a2b3c4d') }], time?: { now(): number }) {
  const queue = Array.isArray(statuses) ? [...statuses] : null;
  return scriptedSession((command) => {
    if (command.startsWith(`'/bin/sh' '-c' 'set -u`)) return channel;
    if (command === `'${WRAPPER}' 'status' '--json'`) return queue === null ? (statuses as (now: number) => Reply)(time!.now()) : queue.length > 1 ? queue.shift()! : queue[0]!;
    return { code: 127, stderr: `unexpected ${command}` };
  });
}

const install = (session: ReturnType<typeof machine>, over: Partial<InstallDeps> = {}, facts = FACTS) =>
  installMawsd(session, facts, { archive: archiveFile(), pack: PACK }, () => undefined, { ...clock(), random: () => 'f'.repeat(32), ...over });

describe('installMawsd under a scripted session', () => {
  it('refuses a home without room for the archive and twice its unpacked size, before it copies anything', async () => {
    const session = scriptedSession(() => ({ code: 0, stdout: 'free=300000\n' })); // what is free once what others left is gone
    const tight = { ...FACTS, freeBytes: PACK.bytes + 2 * PACK.unpackedBytes - 1 };
    await expect(install(session, {}, tight)).rejects.toMatchObject({ reason: 'no-room', values: { n: '350' } });
    expect(session.ran).toHaveLength(1);
    expect(session.ran[0]!.command).not.toContain('tar ');
    await install(machine(), {}, { ...FACTS, freeBytes: PACK.bytes + 2 * PACK.unpackedBytes });
    await install(machine(), {}, { ...FACTS, freeBytes: null }); // unknown: tried
  });

  it('fails `copy` when the directory or the unpack fails, before anything was installed', async () => {
    await expect(install(machine({ code: 91, stderr: 'tar: Unexpected EOF in archive\n' }))).rejects.toMatchObject({ reason: 'copy', technical: 'tar: Unexpected EOF in archive' });
    await expect(install(machine({ code: 90, stderr: 'mkdir: Permission denied\n' }))).rejects.toMatchObject({ reason: 'copy' });
  });

  it('reads the answer from the bytes, and redacts only the copy it clips: whole, before the cut', async () => {
    const redact = (text: string) => text.split('correct-horse-staple-77').join('[an answer]').split('probe dir').join('[an answer]');
    const straddling = `${'x'.repeat(5_000)}correct-horse-staple-77${'y'.repeat(3_990)}\n`;
    const copy = await install(machine({ code: 91, stderr: straddling }), { redact }).catch((failure: { technical: string }) => failure);
    expect((copy as { technical: string }).technical).not.toContain('staple');
    expect((copy as { technical: string }).technical).toContain('answer]'); // the clip may cut the mark, never the answer
    // an answer that is part of the machine's real paths: the wrapper the answer names is still read as printed
    await expect(install(machine(), { redact })).resolves.toMatchObject({ change: 'installed' });
  });

  it.each([
    ['newer', 1, { ok: false, reason: 'newer', detail: '--if-newer: the installed release x is newer' }, { reason: 'newer', values: {} }],
    ['linger', 1, { ok: false, reason: 'linger', detail: 'lingering could not be enabled for probe', user: 'probe' }, { reason: 'linger', values: { user: 'probe' } }],
    ['no-user-manager', 2, { ok: false, reason: 'no-user-manager', detail: 'd' }, { reason: 'no-user-manager', values: {} }],
    ['failed', 1, { ok: false, reason: 'failed', detail: 'EACCES: permission denied' }, { reason: 'install', values: {}, technical: 'EACCES: permission denied' }],
  ])('maps install --json’s %s to its reason', async (_case, code, refusal, expected) => {
    await expect(install(machine(installed(JSON.stringify(refusal), code)))).rejects.toMatchObject(expected);
  });

  it('redacts what a refusal carries from the machine: its detail and its user, whatever the reason', async () => {
    const redact = (text: string) => text.split('correct-horse-staple-77').join('[an answer]');
    for (const refusal of [
      { ok: false, reason: 'other-profile', detail: 'mawsd.service runs /home/correct-horse-staple-77/maws' },
      { ok: false, reason: 'linger', detail: 'lingering failed: correct-horse-staple-77', user: 'correct-horse-staple-77' },
      { ok: false, reason: 'failed', detail: 'EACCES correct-horse-staple-77' },
      { ok: false, reason: 'busy', detail: 'held by correct-horse-staple-77' },
    ]) {
      const failure: { technical: string } = await install(machine(installed(JSON.stringify(refusal), 1)), { redact }).then(
        () => ({ technical: 'installed' }),
        (error: { technical: string }) => error,
      );
      expect(JSON.stringify(failure), refusal.reason).not.toContain('correct-horse-staple-77');
      expect(failure.technical, refusal.reason).toContain('[an answer]');
    }
  });

  it('counts an answer only with the exit code its contract gives', async () => {
    await expect(install(machine(installed(answer(), 1)))).rejects.toMatchObject({ reason: 'install', technical: expect.stringContaining('a success with exit 1') });
    await expect(install(machine(installed(JSON.stringify({ ok: false, reason: 'newer', detail: 'd' }), 0)))).rejects.toMatchObject({ reason: 'install', technical: expect.stringContaining('a refusal with exit 0') });
    await expect(install(machine(installed(JSON.stringify({ ok: false, reason: 'newer', detail: 'd' }), 143)))).rejects.toMatchObject({ reason: 'install' });
  });

  it('fails `install` on an answer that is not install --json’s, with what it printed', async () => {
    await expect(install(machine(installed('', 126, `${UNPACKED}node: cannot execute binary file\n`)))).rejects.toMatchObject({ reason: 'install', technical: expect.stringContaining('cannot execute binary file') });
    await expect(install(machine(installed('{"ok":true,"change":"sideways"}')))).rejects.toMatchObject({ reason: 'install' });
  });

  it('waits for status to name this build: not running, then the old build, then this one', async () => {
    const time = clock();
    const session = machine(installed(), [{ code: 3, stdout: '{"running":false,"machine":null}' }, { code: 0, stdout: running('99aa88bb') }, { code: 0, stdout: running('1a2b3c4d') }]);
    await install(session, time);
    expect(session.ran.filter(({ command }) => command.includes("'status'"))).toHaveLength(3);
  });

  it('fails `not-started` when this build answers only after the 30 s, and holds each read and wait to what is left', async () => {
    const time = clock();
    const session = machine(installed(), (now) => ({ code: 0, stdout: running(now >= 30_000 ? '1a2b3c4d' : '99aa88bb') }), time);
    await expect(install(session, time)).rejects.toMatchObject({ reason: 'not-started', technical: expect.stringContaining('99aa88bb') });
    expect(time.now()).toBe(30_000);
    const reads = session.ran.filter(({ command }) => command.includes("'status'"));
    expect(reads.every(({ timeoutMs }, i) => timeoutMs! <= 30_000 - i * 1_000)).toBe(true);
    expect(reads).toHaveLength(30);
  });

  // A session whose upload channel writes the archive as `pace` says, then answers when `answer` resolves; closing the
  // session ends the channel as a closed master does
  function paced(pace: (sent: (bytes: number) => void) => Promise<void>, answer: Promise<Reply>) {
    let closed = false;
    let end: (() => void) | null = null;
    const session = {
      ...machine(),
      get closed() {
        return closed;
      },
      async run(command: Parameters<SshSession['run']>[0], options: Parameters<SshSession['run']>[1] = {}) {
        if (!renderRemoteCommand(command).command.startsWith(`'/bin/sh'`)) return { code: 0, stdout: running('1a2b3c4d'), stderr: '' };
        (options.stdin as { destroy?: () => void } | undefined)?.destroy?.(); // the archive is not read: `pace` stands for it
        const ended = new Promise<never>((_, reject) => (end = () => reject({ reason: 'connection-lost', technical: 'the session is closed' })));
        const answered = (async () => {
          await pace((bytes) => options.onProgress?.(bytes));
          const reply = await answer;
          return { code: reply.code, stdout: reply.stdout ?? '', stderr: reply.stderr ?? '' };
        })();
        return Promise.race([ended, answered]);
      },
      async close() {
        closed = true;
        end?.();
      },
    };
    return session;
  }
  const ticks = (n: number, ms: number) => async (sent: (bytes: number) => void) => {
    for (let i = 1; i <= n; i++) {
      await new Promise((resolve) => setTimeout(resolve, ms));
      sent(Math.round((PACK.bytes * i) / n));
    }
  };
  const never = new Promise<Reply>(() => {});
  const budgets = { uploadIdleMs: 60, activateMs: 120 };

  it('holds the upload to its progress, not to a total: a steady copy longer than the idle bound finishes', async () => {
    const session = paced(ticks(8, 25), Promise.resolve(installed()));
    expect(await install(session as never, budgets)).toMatchObject({ change: 'installed' });
    expect(session.closed).toBe(false);
  });

  it('ends an upload that stops moving: `copy`, said so, the connection closed', async () => {
    const session = paced(async (sent) => {
      sent(1_000);
      await new Promise(() => {});
    }, never);
    await expect(install(session as never, budgets)).rejects.toMatchObject({ reason: 'copy', technical: expect.stringContaining('no progress') });
    expect(session.closed).toBe(true);
  });

  it('gives the install after the upload its own budget: one that outlives it fails `install`', async () => {
    const session = paced(ticks(2, 5), never);
    await expect(install(session as never, budgets)).rejects.toMatchObject({ reason: 'install', technical: expect.stringContaining('did not finish') });
    expect(session.closed).toBe(true);
  });
});

describe('installMawsd under a local session: the real script and tar, a stand-in pack', () => {
  // A stand-in pack whose node runs `body` before it answers as mawsd does; packed with the real tar.
  function standIn(root: string, wrapper: string, body: string[] = []): string {
    const pack = join(root, 'src', RELEASE);
    mkdirSync(join(pack, 'runtime', 'bin'), { recursive: true });
    mkdirSync(join(pack, 'out', 'main'), { recursive: true });
    writeFileSync(join(pack, 'out', 'main', 'mawsd.js'), '// stand-in\n');
    writeFileSync(
      join(pack, 'runtime', 'bin', 'node'),
      [
        '#!/bin/sh',
        ...body,
        `mkdir -p '${dirname(wrapper)}'`,
        `printf '#!/bin/sh\\ncat <<"EOF"\\n%s\\nEOF\\n' '${running('1a2b3c4d')}' > '${wrapper}'`,
        `chmod 700 '${wrapper}'`,
        `echo '${answer({ wrapper })}'`,
        '',
      ].join('\n'),
    );
    chmodSync(join(pack, 'runtime', 'bin', 'node'), 0o755);
    const archive = join(root, 'pack.tar.gz');
    expect(spawnSync('tar', ['-czf', archive, '-C', join(root, 'src'), RELEASE]).status).toBe(0);
    return archive;
  }
  function scratchHome() {
    const root = mkdtempSync(join(tmpdir(), 'maws-install-local-'));
    roots.push(root);
    const home = join(root, 'home dir');
    mkdirSync(home);
    const profile = join(home, '.config', 'MAWS');
    return { root, home, profile, wrapper: join(profile, 'mawsd', 'bin', 'mawsd'), upload: join(home, '.local', 'share', 'maws', 'mawsd', 'upload') };
  }

  it('reports a directory its trap could not remove, and still answers the install', async () => {
    const { root, home, profile, wrapper, upload } = scratchHome();
    // the stand-in leaves a directory rm cannot empty: a file under a directory with no write permission
    const archive = standIn(root, wrapper, ['locked="$(dirname "$0")/../../locked"', 'mkdir -p "$locked/x"', 'chmod 500 "$locked"']);
    const session = localSession({ HOME: home, PATH: '/usr/bin:/bin' });
    const done = await installMawsd(session, { ...FACTS, home, profile }, { archive, pack: { ...PACK, bytes: readFileSync(archive).length } }, () => undefined, { ...clock(), random: () => 'c'.repeat(32) });
    const dir = join(upload, 'c'.repeat(32));
    expect(done).toEqual({ change: 'installed', release: RELEASE, leftover: dir });
    expect(existsSync(dir)).toBe(true);
    chmodSync(join(dir, RELEASE, 'locked'), 0o700); // for the scratch's own removal
  });

  // The remote login shell is unknown (A16): the rendered command, as ssh sends it, runs alike under sh and csh. A csh
  // refuses a newline inside single quotes, so this is what keeps the command one physical line.
  it.each(['/bin/sh', '/bin/csh'].filter((shell) => existsSync(shell)))('runs the rendered upload command whole under %s -c', async (shell) => {
    const { root, home, profile, wrapper, upload } = scratchHome();
    const archive = standIn(root, wrapper);
    const dir = join(upload, 'e'.repeat(32));
    const { command } = renderRemoteCommand(remoteCommand({ sh: UPLOAD_AND_INSTALL, args: [upload, dir, RELEASE, profile, '1', '-'] }));
    const ran = spawnSync(shell, ['-c', command], { input: readFileSync(archive), encoding: 'utf8', env: { HOME: home, PATH: '/usr/bin:/bin' } });
    expect(ran.stderr).toBe('maws-upload-unpacked\n');
    expect(ran.status).toBe(0);
    expect(JSON.parse(ran.stdout)).toMatchObject({ ok: true, change: 'installed', wrapper });
    expect(readdirSync(upload)).toEqual([]);
  });

  // A dropped connection hangs up on the command, if anything does, and ends its stdin: tar then ends, and whichever
  // comes first (the hang-up's trap or tar's failure) the script exits through its EXIT trap, which removes the directory.
  // (A hang-up that lands while the shell forks tar is held until tar ends, which the ended stdin makes it do.)
  it('removes its own directory when it is hung up on mid-upload, as a dropped connection would', async () => {
    const { root, upload } = scratchHome();
    const archive = readFileSync(standIn(root, join(root, 'w')));
    for (let attempt = 0; attempt < 5; attempt++) {
      const dir = join(upload, String(attempt).repeat(32));
      const child = spawn('/bin/sh', ['-c', UPLOAD_AND_INSTALL, 'sh', upload, dir, RELEASE, join(root, 'profile'), '1', '-'], { detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
      child.stdin.on('error', () => undefined);
      child.stdin.write(archive.subarray(0, Math.floor(archive.length / 2))); // half of it, the stream held open
      const exit = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)));
      for (let i = 0; i < 200 && !existsSync(dir); i++) await new Promise((resolve) => setTimeout(resolve, 10));
      expect(existsSync(dir)).toBe(true);
      process.kill(-child.pid!, 'SIGHUP');
      child.stdin.end();
      expect([129, 91]).toContain(await exit);
      expect(readdirSync(upload)).toEqual([]);
    }
  });

  it('unpacks the archive in a scratch home, runs the pack’s program, and leaves no upload behind', async () => {
    const { root, home, profile, wrapper, upload } = scratchHome();
    const archive = standIn(root, wrapper, [`printf '%s\\n' "$@" "env: \${MAWS_USER_DATA:-}\${MAWS_MAWSD_LABEL:-}" > '${join(root, 'args')}'`]);
    const bytes = readFileSync(archive);
    mkdirSync(join(upload, 'b'.repeat(32)), { recursive: true }); // another Mac's upload, under way
    const facts = { ...FACTS, home, profile };
    // a login environment that names another profile and a scratch label reaches nothing of the install
    const session = localSession({ HOME: home, PATH: '/usr/bin:/bin', MAWS_USER_DATA: join(root, 'other profile'), MAWS_MAWSD_LABEL: 'scratch.label' });
    const done = await installMawsd(session, facts, { archive, pack: { ...PACK, bytes: bytes.length } }, () => undefined, { ...clock(), random: () => 'a'.repeat(32) });
    expect(done).toEqual({ change: 'installed', release: RELEASE, leftover: null });
    expect(readFileSync(join(root, 'args'), 'utf8').split('\n').slice(0, 10)).toEqual([join(upload, 'a'.repeat(32), RELEASE, 'out', 'main', 'mawsd.js'), '--profile', profile, '--label', 'dev.maws.mawsd', 'install', '--json', '--unprivileged', '--if-newer', 'env: ']);
    expect(readdirSync(upload)).toEqual(['b'.repeat(32)]); // its own directory removed, and only its own
    expect(existsSync(wrapper)).toBe(true);
  });

  // RW11 H5: an update asks again, before the last piece leaves, whether it may still go
  describe('with the last piece held back', () => {
    const here = (home: string) => localSession({ HOME: home, PATH: '/usr/bin:/bin' });
    const CONFIRMED = { ref: 'Qm9hcmQ5MzRidWlsZGJveA', key: 'k1', ran: 'r1', asked: '1'.repeat(40) } as unknown as Confirmed;

    it('nothing begins there where it may not go, though every other byte lies there; and it goes with what was confirmed', async () => {
      const { root, home, profile, wrapper, upload } = scratchHome();
      mkdirSync(join(root, 'src', RELEASE), { recursive: true });
      writeFileSync(join(root, 'src', RELEASE, 'ballast'), randomBytes(300_000)); // longer than what is held back
      const archive = standIn(root, wrapper, [`printf '%s\n' "$@" > '${join(root, 'args')}'`]);
      const bytes = readFileSync(archive).length;
      expect(bytes).toBeGreaterThan(3 * 64 * 1024);
      const send = (session: SshSession, lettingGo: () => Promise<void>) =>
        sendAndInstall(session, { ...FACTS, home, profile }, { archive, pack: { ...PACK, bytes } }, () => undefined, { confirmed: CONFIRMED, lettingGo });
      const barred = here(home);
      let before = 0;
      const refusal = { reason: 'no-right' };
      await expect(send(barred, async () => ((before = barred.ran[0]!.bytes), Promise.reject(refusal)))).rejects.toBe(refusal);
      expect(before).toBe(bytes - 64 * 1024);
      expect(barred.ran[0]!.bytes).toBe(before);
      expect(existsSync(join(root, 'args'))).toBe(false);
      expect(readdirSync(upload)).toEqual([]);

      const sent = await send(here(home), async () => undefined);
      expect(sent).toMatchObject({ code: 0, answer: { ok: true, release: { release: RELEASE } } });
      expect(readFileSync(join(root, 'args'), 'utf8').split('\n').slice(8, 11)).toEqual(['--if-newer', '--update', JSON.stringify(CONFIRMED)]);
    });

    it('says when that machine began to wait for it, by its own running, so that an unpacking counts too', async () => {
      const { root, home, profile, wrapper } = scratchHome();
      mkdirSync(join(root, 'src', RELEASE), { recursive: true });
      writeFileSync(join(root, 'src', RELEASE, 'ballast'), randomBytes(300_000));
      const archive = standIn(root, wrapper, [`printf '%s\n' "$@" > '${join(root, 'args')}'`]);
      const session = withProcesses(root, here(home), [], '1000.25 1.0');
      const at = (uptime: string) => writeFileSync(join(session.proc, 'uptime'), `${uptime} 1.0\n`);
      const lettingGo = async () => {
        await new Promise((resolve) => setTimeout(resolve, 1_500)); // all the rest is there, and the machine waits
        at('1777.99');
      };
      async function* slowly(stdin: AsyncIterable<Uint8Array>) {
        let first = true;
        for await (const piece of stdin) {
          yield piece;
          if (first) await new Promise((resolve) => setTimeout(resolve, 500));
          if (first) at('1300.50'); // the copy took that long
          first = false;
        }
      }
      const slow: SshSession = { ...session, run: (command, options) => session.run(command, { ...options, stdin: slowly(options!.stdin as AsyncIterable<Uint8Array>) }) };
      await sendAndInstall(slow, { ...FACTS, home, profile }, { archive, pack: { ...PACK, bytes: readFileSync(archive).length } }, () => undefined, { confirmed: CONFIRMED, lettingGo });
      const args = readFileSync(join(root, 'args'), 'utf8').split('\n');
      expect(args.slice(args.indexOf('--update'), -1)).toEqual(['--update', JSON.stringify(CONFIRMED), '--since', '1300']);
    });

    it('a small archive is held back whole', async () => {
      const { root, home, profile, wrapper } = scratchHome();
      const archive = standIn(root, wrapper);
      const session = here(home);
      await expect(sendAndInstall(session, { ...FACTS, home, profile }, { archive, pack: { ...PACK, bytes: readFileSync(archive).length } }, () => undefined, { lettingGo: () => Promise.reject({ reason: 'no-right' }) })).rejects.toEqual({ reason: 'no-right' });
      expect(session.ran[0]!.bytes).toBe(0);
    });
  });

  /** The machine's processes, as its /proc has them: each by its command line. */
  function withProcesses(root: string, session: ReturnType<typeof localSession>, lines: readonly string[], uptime = '5000.25 9000.00') {
    const proc = join(root, 'proc');
    rmSync(proc, { recursive: true, force: true });
    for (const [at, line] of [['self', 'sh'] as const, ...lines.map((line, n) => [String(100 + n), line] as const)]) {
      mkdirSync(join(proc, at), { recursive: true });
      writeFileSync(join(proc, at, 'cmdline'), line.replaceAll(' ', '\0'));
    }
    writeFileSync(join(proc, 'uptime'), `${uptime}\n`);
    const run: SshSession['run'] = (command, options) => session.run('args' in command ? { ...command, args: command.args.map((arg) => arg.replaceAll('/proc/', `${proc}/`)) } : command, options);
    return { ...session, proc, run };
  }

  it('clears what an ended upload left, however young, and none that somebody is at, however old', async () => {
    const { root, home, profile, wrapper, upload } = scratchHome();
    const [ended, going, theirs] = [join(upload, '1'.repeat(32)), join(upload, '2'.repeat(32)), join(upload, 'notes')];
    for (const dir of [ended, going, theirs]) mkdirSync(join(dir, 'x'), { recursive: true });
    const days = new Date(Date.now() - 2 * 86_400_000);
    utimesSync(going, days, days);
    const archive = standIn(root, wrapper);
    const session = withProcesses(root, localSession({ HOME: home, PATH: '/usr/bin:/bin' }), ['init', `/bin/sh -c x sh ${upload} ${going} ${RELEASE}`]);
    await installMawsd(session, { ...FACTS, home, profile }, { archive, pack: { ...PACK, bytes: readFileSync(archive).length } }, () => undefined, clock());
    expect(readdirSync(upload)).toEqual(['2'.repeat(32), 'notes']);
    await installMawsd(localSession({ HOME: home, PATH: '/usr/bin:/bin' }), { ...FACTS, home, profile, os: 'Linux' }, { archive, pack: { ...PACK, bytes: readFileSync(archive).length } }, () => undefined, clock());
    if (!existsSync('/proc/self/cmdline')) expect(readdirSync(upload)).toEqual(['2'.repeat(32), 'notes']); // who is at it can't be told: it stays
  });

  describe('where too little is free', () => {
    const NEEDS = PACK.bytes + 2 * PACK.unpackedBytes;
    async function short(free: string, make: (at: { mawsd: string; upload: string }) => void = () => undefined, taken = false) {
      const { root, home, profile, wrapper, upload } = scratchHome();
      const mawsd = dirname(upload);
      mkdirSync(join(mawsd, 'releases'), { recursive: true });
      make({ mawsd, upload });
      const bin = join(root, 'bin');
      mkdirSync(bin);
      writeFileSync(join(bin, 'df'), `#!/bin/sh\n${free}\nprintf 'Filesystem 1024-blocks Used Available Capacity Mounted\\nx 1 1 %s 1%% /\\n' "$free"\n`.replaceAll('$M', mawsd), { mode: 0o755 });
      writeFileSync(join(bin, 'flock'), `#!/bin/sh\n${taken ? 'exit 1' : 'exit 0'}\n`, { mode: 0o755 });
      const archive = standIn(root, wrapper);
      const session = withProcesses(root, localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin` }), []);
      const ran = await sendAndInstall(session, { ...FACTS, home, profile, freeBytes: NEEDS - 1 }, { archive, pack: PACK }, () => undefined).then(({ answer }) => (answer?.ok === true ? 'installed' : 'refused'), (error: { reason: string }) => error.reason);
      return { ran, releases: readdirSync(join(mawsd, 'releases')) };
    }
    const kib = (bytes: number) => Math.ceil(bytes / 1024);
    it('what an ended install left is cleared first, and it goes on with the room that gives', async () => {
      const free = `free=${kib(NEEDS)}; [ ! -e '$M/releases/.x.7.staged' ] && [ ! -e '$M/upload/${'1'.repeat(32)}' ] || free=1000`;
      const left = ({ mawsd, upload }: { mawsd: string; upload: string }) => {
        mkdirSync(join(mawsd, 'releases', '.x.7.staged', 'a'), { recursive: true });
        mkdirSync(join(upload, '1'.repeat(32), 'a'), { recursive: true });
      };
      expect(await short(free, left)).toEqual({ ran: 'installed', releases: [] });
    });
    it('a copy another install is at now stays, and it is refused', async () => {
      expect(await short('free=1000', ({ mawsd }) => mkdirSync(join(mawsd, 'releases', '.x.7.staged'), { recursive: true }), true)).toEqual({ ran: 'no-room', releases: ['.x.7.staged'] });
    });
    it('the release that lies there already needs no second room', async () => {
      const lies = ({ mawsd }: { mawsd: string }) => {
        mkdirSync(join(mawsd, 'releases', RELEASE), { recursive: true });
        writeFileSync(join(mawsd, 'releases', RELEASE, 'package.json'), '{}');
      };
      const free = `free=${kib(NEEDS - PACK.unpackedBytes)}`;
      expect(await short(free)).toMatchObject({ ran: 'no-room' });
      expect(await short(free, lies)).toMatchObject({ ran: 'installed' });
    });
  });

  // a tar says it in its own words and its machine's language, and GNU's not at all where a write came out short
  it.each([['a disk that is full by then', 140_000, 'no-room'], ['another failure of it', 9_000_000, 'copy']])('tells %s from the space that is left', async (_name, free, reason) => {
    const { root, home, profile, wrapper, upload } = scratchHome();
    const archive = standIn(root, wrapper);
    const bin = join(root, 'bin');
    mkdirSync(bin);
    for (const [name, body] of [['tar', 'cat >/dev/null; echo "tar: x: Wrote only 2048 of 10240 bytes" >&2; exit 2'], ['df', `printf 'Filesystem 1024-blocks Used Available Capacity Mounted\\nx 1 1 ${free} 1%% /\\n'`]] as const) writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    const sent = sendAndInstall(localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin` }), { ...FACTS, home, profile }, { archive, pack: PACK }, () => undefined);
    await expect(sent).rejects.toMatchObject({ reason, technical: expect.stringContaining('Wrote only'), values: reason === 'no-room' ? { n: '350' } : {} });
    expect(readdirSync(upload)).toEqual([]);
  });

  it('asks for room beside the pack’s own', async () => {
    const session = machine();
    const facts = { ...FACTS, freeBytes: PACK.bytes + 2 * PACK.unpackedBytes + 9 };
    await expect(sendAndInstall(session, facts, { archive: archiveFile(), pack: PACK }, () => undefined, { room: 10 })).rejects.toMatchObject({ reason: 'no-room' });
    expect(session.ran.filter(({ command }) => command.includes('tar '))).toEqual([]);
  });
});
