// Checking a machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4, A16 to A20 and
// A35; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): each fact's
// parse from recorded outputs, the probe script run under this machine's own /bin/sh over a scratch home (with stand-in
// commands for a Linux host's), the wrapper's two commands through a fake session, each refusal of A16, A18 and A20, and
// `orderBuilds`.
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawnSync } from 'node:child_process';
import { afterEach, describe, expect, it } from 'vitest';
import { orderBuilds, PROBE_SCRIPT, probeMachine, readProbe, refuseMachine, targetOf } from './probe';
import { SshTimeout } from '../ssh';
import { localSession, scriptedSession } from './session.fake';
import type { MachineFacts } from './types';

const SHA_A = 'a'.repeat(40);
const SHA_B = 'b'.repeat(40);
const REF = 'Qm9hcmQ5MzRidWlsZGJveA';

// What the script prints on a Linux account that never ran MAWS (the shape the live test records on its VM).
const FRESH_LINUX = [
  'os=Linux',
  'arch=x86_64',
  'user=probe',
  'home=/home/probe',
  'home_writable=yes',
  'free_kb=41234567',
  'profile=/home/probe/.config/MAWS',
  'claude=no',
  'libc=glibc 2.39',
  'user_manager=yes',
  'linger=no',
  'installed=none',
  '',
].join('\n');

const linux = (...lines: string[]) => `${FRESH_LINUX}${lines.join('\n')}\n`;

describe('readProbe: each fact, by key (A17)', () => {
  it('reads a fresh Linux account', () => {
    expect(readProbe(FRESH_LINUX)).toEqual({
      os: 'Linux',
      arch: 'x86_64',
      user: 'probe',
      home: '/home/probe',
      homeWritable: true,
      freeBytes: 41234567 * 1024,
      libc: { kind: 'glibc', version: '2.39' },
      userManager: true,
      linger: false,
      unitProfile: null,
      profile: '/home/probe/.config/MAWS',
      wrapper: null,
      ref: null,
      installed: { state: 'absent' },
      status: null,
      keys: null,
      claude: false,
    } satisfies MachineFacts);
  });

  it('reads the wrapper, the identity file’s ref, lingering, Claude Code and the unit’s profile, plain or quoted', () => {
    const facts = readProbe(linux('wrapper=/home/probe/.config/MAWS/mawsd/bin/mawsd', `identity_ref=${REF}`, 'linger=yes', 'claude=yes', 'unit_env=MAWS_USER_DATA=/home/probe/.config/MAWS'));
    expect(facts).toMatchObject({ wrapper: '/home/probe/.config/MAWS/mawsd/bin/mawsd', ref: REF, linger: true, claude: true, unitProfile: '/home/probe/.config/MAWS' });
    // systemd's quoted word, as src/mawsd/units/systemd.ts writes a path with a space, a quote or a `%`
    expect(readProbe(linux('unit_env="MAWS_USER_DATA=/home/probe/my files/100%%/\\"x\\"/MAWS"')).unitProfile).toBe('/home/probe/my files/100%/"x"/MAWS');
    expect(readProbe(linux('unit_env=OTHER=1')).unitProfile).toBeNull();
  });

  it('reads the three states of what is installed', () => {
    expect(readProbe(FRESH_LINUX).installed).toEqual({ state: 'absent' });
    expect(readProbe(linux('installed=link', `installed_identity={"release":"0.0.0-abcd1234-0f","sha":"${SHA_A}","committedAt":"2026-12-01T05:14:09.000Z","order":12}`)).installed).toEqual({
      state: 'identified',
      identity: { sha: SHA_A, order: 12 },
    });
    expect(readProbe(linux('installed=link', `installed_identity={"sha":"${SHA_A}","order":null}`)).installed).toEqual({ state: 'identified', identity: { sha: SHA_A, order: null } });
    // the package.json the pack script at the pin writes (scripts/mawsd-pack.mjs at 5fc131cb7): no full commit, no order
    expect(readProbe(linux('installed=link', 'installed_identity={"release":"0.0.0-5fc131cb-1a2b3c4d5e6f","commit":"5fc131cb","platform":"linux","arch":"x64","node":"24.11.1"}')).installed).toEqual({ state: 'unknown' });
    expect(readProbe(linux('installed=link', 'installed_identity=null')).installed).toEqual({ state: 'unknown' }); // a package.json that does not parse
    expect(readProbe(linux('installed=link')).installed).toEqual({ state: 'unknown' }); // its node did not answer
    expect(readProbe(linux('installed=link', `installed_identity={"sha":"${SHA_A}"}`)).installed).toEqual({ state: 'unknown' }); // no order key
    expect(readProbe(linux('installed=link', `installed_identity={"sha":"${SHA_A.toUpperCase()}","order":1}`)).installed).toEqual({ state: 'unknown' });
    expect(readProbe(linux('installed=link', `installed_identity={"sha":"${SHA_A}","order":0}`)).installed).toEqual({ state: 'unknown' });
    expect(readProbe(linux('installed=other')).installed).toEqual({ state: 'unknown' }); // a `current` that is no link
  });

  it('reads the C library: glibc, musl, or not known', () => {
    expect(readProbe(linux('libc=musl')).libc).toEqual({ kind: 'musl' });
    expect(readProbe(linux('libc=glibc 2.28')).libc).toEqual({ kind: 'glibc', version: '2.28' });
    expect(readProbe(linux('libc=')).libc).toBeNull();
  });

  it('ignores a key it does not know and reads a missing one as unknown', () => {
    const facts = readProbe('os=Linux\narch=aarch64\nsomething=else\nnot a line\n');
    expect(facts).toMatchObject({ os: 'Linux', arch: 'aarch64', user: '', home: '', homeWritable: false, freeBytes: null, libc: null, userManager: null, linger: null, installed: { state: 'unknown' }, claude: false });
    expect(readProbe('os=Darwin\n').installed).toEqual({ state: 'absent' }); // a Mac has no Linux release
  });

  it('takes the last value of a repeated key, and splits a line at its first `=`', () => {
    expect(readProbe(linux('home=/home/a=b', 'home=/home/c=d')).home).toBe('/home/c=d');
  });
});

describe('the probe script under this machine’s /bin/sh', () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  });

  function scratch(): { root: string; home: string; bin: string } {
    const root = mkdtempSync(join(tmpdir(), 'maws-probe-'));
    roots.push(root);
    const home = join(root, 'home dir'); // a space, as a Mac's default profile has
    const bin = join(root, 'bin');
    mkdirSync(home);
    mkdirSync(bin);
    return { root, home, bin };
  }
  const stub = (bin: string, name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  // Every file under a directory with its size and modification time: what "nothing was written" is checked against.
  function tree(dir: string): string[] {
    const out: string[] = [];
    const walk = (at: string) => {
      for (const name of readdirSync(at).sort()) {
        const path = join(at, name);
        const stat = statSync(path, { throwIfNoEntry: false });
        out.push(`${relative(dir, path)} ${stat?.size ?? 'link'} ${stat?.mtimeMs ?? ''}`);
        if (stat?.isDirectory()) walk(path);
      }
    };
    walk(dir);
    return out;
  }
  const linuxHost = (bin: string, libc: 'glibc' | 'musl') => {
    stub(bin, 'uname', 'case "$1" in -s) echo Linux ;; -m) echo x86_64 ;; esac');
    stub(bin, 'id', 'echo probe');
    if (libc === 'glibc') stub(bin, 'getconf', '[ "$1" = GNU_LIBC_VERSION ] && echo "glibc 2.31"');
    else {
      stub(bin, 'getconf', 'exit 1');
      stub(bin, 'ldd', 'echo "musl libc (x86_64)" >&2; echo "Version 1.2.4" >&2; exit 1');
    }
    // Each stand-in reads its stdin to the end: were the script read line by line with its commands on the same stdin,
    // the first of them would eat the rest of it and the later facts would be missing.
    stub(bin, 'systemctl', 'cat >/dev/null; [ "$1 $2" = "--user show-environment" ]');
    stub(bin, 'loginctl', 'cat >/dev/null; echo yes');
  };

  it('reads a Linux host’s facts in a home with a space, with an identified release, and writes nothing', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const profile = join(home, '.config', 'MAWS');
    const wrapper = join(profile, 'mawsd', 'bin', 'mawsd');
    mkdirSync(join(profile, 'mawsd', 'bin'), { recursive: true });
    writeFileSync(wrapper, '#!/bin/sh\nexit 3\n');
    chmodSync(wrapper, 0o700);
    writeFileSync(join(profile, 'machine.json'), JSON.stringify({ version: 1, ref: REF, mintedAt: '2026-12-01T00:00:00.000Z' }, null, 2));
    mkdirSync(join(home, '.config', 'systemd', 'user'), { recursive: true });
    writeFileSync(join(home, '.config', 'systemd', 'user', 'mawsd.service'), `[Service]\nExecStart=/x run\nEnvironment="MAWS_USER_DATA=${profile}"\n`);
    const releases = join(home, '.local', 'share', 'maws', 'mawsd');
    mkdirSync(join(releases, 'releases', 'r1', 'runtime', 'bin'), { recursive: true });
    symlinkSync(process.execPath, join(releases, 'releases', 'r1', 'runtime', 'bin', 'node'));
    writeFileSync(join(releases, 'releases', 'r1', 'package.json'), JSON.stringify({ name: 'maws-mawsd', mawsd: { release: 'r1', sha: SHA_A, committedAt: '2026-12-01T00:00:00.000Z', order: 7 } }));
    symlinkSync('releases/r1', join(releases, 'current'));
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    writeFileSync(join(home, '.local', 'bin', 'claude'), '#!/bin/sh\n');
    chmodSync(join(home, '.local', 'bin', 'claude'), 0o755);
    const before = tree(home);

    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, XDG_CONFIG_HOME: 'relative/is/ignored', SHELL: '/bin/sh' });
    const facts = await probeMachine(session);
    expect(facts).toMatchObject({
      os: 'Linux',
      arch: 'x86_64',
      user: 'probe',
      home,
      homeWritable: true,
      libc: { kind: 'glibc', version: '2.31' },
      userManager: true,
      linger: true,
      unitProfile: profile,
      profile,
      wrapper,
      ref: REF,
      installed: { state: 'identified', identity: { sha: SHA_A, order: 7 } },
      status: { running: false, commit: null, ref: REF },
      keys: null,
      claude: true,
    });
    expect(facts.freeBytes).toBeGreaterThan(0);
    expect(tree(home)).toEqual(before);
  });

  it('reads musl, a fresh home with nothing of MAWS, and a release whose package.json names no identity', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'musl');
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
    expect(await probeMachine(session)).toMatchObject({ libc: { kind: 'musl' }, wrapper: null, ref: null, installed: { state: 'absent' }, status: null, keys: null, unitProfile: null, claude: false });

    const releases = join(home, '.local', 'share', 'maws', 'mawsd');
    mkdirSync(join(releases, 'releases', 'old', 'runtime', 'bin'), { recursive: true });
    symlinkSync(process.execPath, join(releases, 'releases', 'old', 'runtime', 'bin', 'node'));
    writeFileSync(join(releases, 'releases', 'old', 'package.json'), JSON.stringify({ mawsd: { release: 'old', commit: '5fc131cb', platform: 'linux', arch: 'x64', node: '24.11.1' } }));
    symlinkSync('releases/old', join(releases, 'current'));
    expect((await probeMachine(session)).installed).toEqual({ state: 'unknown' });
    rmSync(join(releases, 'current'));
    mkdirSync(join(releases, 'current'));
    expect((await probeMachine(session)).installed).toEqual({ state: 'unknown' });
  });

  it('reads this machine itself, unstubbed', async () => {
    const { home } = scratch();
    const facts = await probeMachine(localSession({ HOME: home, PATH: '/usr/bin:/bin', SHELL: '/bin/sh' }));
    expect(facts.os).toBe(spawnSync('uname', ['-s'], { encoding: 'utf8' }).stdout.trim());
    expect(facts.home).toBe(home);
    expect(facts.homeWritable).toBe(true);
    expect(facts.profile).toBe(facts.os === 'Darwin' ? join(home, 'Library', 'Application Support', 'MAWS') : join(home, '.config', 'MAWS'));
  });

  it('parses as a POSIX sh script, and is wrapped whole in a function before any command runs', () => {
    expect(spawnSync('/bin/sh', ['-n'], { input: PROBE_SCRIPT }).status).toBe(0);
    expect(PROBE_SCRIPT.startsWith('probe() {')).toBe(true);
  });
});

describe('probeMachine through a session', () => {
  const WRAPPER = '/Users/dev/Library/Application Support/MAWS/mawsd/bin/mawsd';
  const MAC = ['os=Darwin', 'arch=arm64', 'user=dev', 'home=/Users/dev', 'home_writable=yes', 'free_kb=100', 'profile=/Users/dev/Library/Application Support/MAWS', `wrapper=${WRAPPER}`, `identity_ref=${REF}`, 'claude=yes', ''].join('\n');
  const RUNNING = JSON.stringify({ running: true, pid: 1, build: { version: '0.0.0', commit: 'abcd1234', builtAt: 'x', buildId: 'y', engineHostBuildId: 'z' }, machine: REF, unit: null, more: 'ignored' });
  const KEYS = JSON.stringify({ enrollment: 'org-listed', name: 'build-box', org: 'org-1', ref: REF, delegated: false, keyId: 'k1', heldKeys: 1 });

  it('runs the script on stdin, then status and keys through the wrapper, quoted whole', async () => {
    const session = scriptedSession((command) => {
      if (command === 'sh') return { code: 0, stdout: MAC };
      if (command === `'${WRAPPER}' 'status' '--json'`) return { code: 0, stdout: `${RUNNING}\n` };
      if (command === `'${WRAPPER}' 'keys' '--json'`) return { code: 0, stdout: `${KEYS}\n` };
      return { code: 127, stderr: `unexpected ${command}` };
    });
    const facts = await probeMachine(session);
    expect(session.ran.map(({ command }) => command)).toEqual(['sh', `'${WRAPPER}' 'status' '--json'`, `'${WRAPPER}' 'keys' '--json'`]);
    expect(session.ran[0]!.stdin).toBe(PROBE_SCRIPT);
    expect(facts.status).toEqual({ running: true, commit: 'abcd1234', ref: REF });
    expect(facts.keys).toEqual({ enrollment: 'org-listed', name: 'build-box', org: 'org-1', ref: REF, delegated: false, keyId: 'k1' });
    expect(facts.ref).toBe(REF);
  });

  it('reads a daemon that is not running (exit 3) and asks it for no keys', async () => {
    const other = 'Qm9hcmQ5MzRvdGhlcnJlZg';
    const session = scriptedSession((command) =>
      command === 'sh' ? { code: 0, stdout: MAC } : { code: 3, stdout: `${JSON.stringify({ running: false, unit: null, logPath: '/x', machine: other })}\n` },
    );
    const facts = await probeMachine(session);
    expect(facts.status).toEqual({ running: false, commit: null, ref: other });
    expect(facts.ref).toBe(other); // status's before the identity file's
    expect(facts.keys).toBeNull();
    expect(session.ran).toHaveLength(2);
  });

  it('reads keys of a machine with no enrollment, and leaves keys unread when they do not parse', async () => {
    let keys = JSON.stringify({ enrollment: 'none', ref: REF, delegated: false });
    const session = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: MAC } : command.includes("'status'") ? { code: 0, stdout: RUNNING } : { code: 0, stdout: keys }));
    expect((await probeMachine(session)).keys).toEqual({ enrollment: 'none', name: null, org: null, ref: REF, delegated: false, keyId: null });
    keys = '{"enrollment":"someday"}';
    expect((await probeMachine(session)).keys).toBeNull();
    keys = 'mawsd is not running';
    expect((await probeMachine(session)).keys).toBeNull();
  });

  it('reads a status it cannot parse, or a failing one, as not running', async () => {
    const session = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: MAC } : { code: 1, stderr: 'the daemon speaks another protocol' }));
    expect((await probeMachine(session)).status).toEqual({ running: false, commit: null, ref: REF });
  });

  it('runs no wrapper command whose path a quote would break, and runs none where there is no wrapper', async () => {
    const quoted = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: `${MAC}home=/Users/o'dev\nwrapper=/Users/o'dev/MAWS/mawsd/bin/mawsd\n` } : { code: 0, stdout: RUNNING }));
    expect((await probeMachine(quoted)).status).toBeNull();
    expect(quoted.ran).toHaveLength(1);
    const fresh = scriptedSession(() => ({ code: 0, stdout: FRESH_LINUX }));
    await probeMachine(fresh);
    expect(fresh.ran).toHaveLength(1);
  });

  it('reads a wrapper that outlives its bound as not running', async () => {
    const session = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: MAC } : new SshTimeout(30_000)));
    expect(await probeMachine(session)).toMatchObject({ status: { running: false, commit: null, ref: REF }, keys: null });
  });

  it('lets a lost connection through', async () => {
    const lost = { reason: 'connection-lost', technical: 'gone' };
    await expect(probeMachine(scriptedSession(() => ({ failure: lost })))).rejects.toBe(lost);
  });
});

describe('refuseMachine (A16, A18, A20)', () => {
  const base = readProbe(FRESH_LINUX);
  const mac = (over: Partial<MachineFacts>): MachineFacts => ({ ...readProbe('os=Darwin\narch=arm64\nuser=dev\nhome=/Users/dev\nprofile=/Users/dev/Library/Application Support/MAWS\n'), ...over });
  const pack = { glibc: '2.28' };

  it('admits a supported Linux host, x64 and arm64', () => {
    expect(refuseMachine(base, pack)).toBeNull();
    expect(refuseMachine({ ...base, arch: 'aarch64' }, pack)).toBeNull();
    expect(refuseMachine({ ...base, arch: 'arm64' }, pack)).toBeNull();
    expect(targetOf(base)).toEqual({ platform: 'linux', arch: 'x64' });
    expect(targetOf({ ...base, arch: 'aarch64' })).toEqual({ platform: 'linux', arch: 'arm64' });
  });

  it('refuses another OS or processor, with what it is', () => {
    expect(refuseMachine({ ...base, arch: 'riscv64' }, pack)).toEqual({ reason: 'unsupported', values: { os: 'Linux', arch: 'riscv64' }, technical: '' });
    expect(refuseMachine({ ...base, os: 'FreeBSD', arch: 'amd64' }, pack)).toMatchObject({ reason: 'unsupported', values: { os: 'FreeBSD', arch: 'amd64' } });
    expect(targetOf({ ...base, os: 'FreeBSD' })).toBeNull();
  });

  it('refuses glibc below the pack’s floor, compared by number, and musl', () => {
    expect(refuseMachine({ ...base, libc: { kind: 'glibc', version: '2.27' } }, pack)).toMatchObject({ reason: 'old-glibc', values: { found: '2.27', floor: '2.28' } });
    expect(refuseMachine({ ...base, libc: { kind: 'glibc', version: '2.4' } }, pack)).toMatchObject({ reason: 'old-glibc' });
    expect(refuseMachine({ ...base, libc: { kind: 'glibc', version: '2.28' } }, pack)).toBeNull();
    expect(refuseMachine({ ...base, libc: { kind: 'glibc', version: '3.0' } }, pack)).toBeNull();
    expect(refuseMachine({ ...base, libc: { kind: 'musl' } }, pack)).toMatchObject({ reason: 'old-glibc', values: { libc: 'musl' } });
    expect(refuseMachine({ ...base, libc: null }, pack)).toMatchObject({ reason: 'old-glibc', values: { found: 'unknown', floor: '2.28' } });
    // no pack to install: the floor is not asked, musl still is
    expect(refuseMachine({ ...base, libc: { kind: 'glibc', version: '2.17' } }, null)).toBeNull();
    expect(refuseMachine({ ...base, libc: { kind: 'musl' } }, null)).toMatchObject({ reason: 'old-glibc' });
  });

  it('refuses a host with no systemd user manager, or none that answered', () => {
    expect(refuseMachine({ ...base, userManager: false }, pack)).toMatchObject({ reason: 'no-user-manager' });
    expect(refuseMachine({ ...base, userManager: null }, pack)).toMatchObject({ reason: 'no-user-manager' });
  });

  it('refuses a mawsd.service that names another profile (A20)', () => {
    expect(refuseMachine({ ...base, unitProfile: '/srv/maws' }, pack)).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/maws' } });
    expect(refuseMachine({ ...base, unitProfile: base.profile }, pack)).toBeNull();
  });

  it('refuses a home, profile or wrapper a quote would break (A16)', () => {
    expect(refuseMachine({ ...base, home: "/home/o'neil" }, pack)).toMatchObject({ reason: 'unusual-home' });
    expect(refuseMachine({ ...base, profile: "/home/x/.config/o'MAWS" }, pack)).toMatchObject({ reason: 'unusual-home' });
    expect(refuseMachine(mac({ home: "/Users/o'neil", wrapper: "/Users/o'neil/x" }), null)).toMatchObject({ reason: 'unusual-home' });
  });

  it('enrolls a Mac only if it runs MAWS (A18)', () => {
    expect(refuseMachine(mac({ wrapper: null, status: null }), null)).toMatchObject({ reason: 'mac-no-maws' });
    expect(refuseMachine(mac({ wrapper: '/w', status: { running: false, commit: null, ref: null } }), null)).toMatchObject({ reason: 'mac-not-running' });
    expect(refuseMachine(mac({ wrapper: '/w', status: { running: true, commit: 'abcd1234', ref: REF } }), null)).toBeNull();
    expect(targetOf(mac({}))).toEqual({ platform: 'darwin', arch: 'arm64' });
    expect(targetOf(mac({ arch: 'x86_64' }))).toEqual({ platform: 'darwin', arch: 'x64' });
  });
});

describe('orderBuilds (A35): how the machine’s build stands to the app’s', () => {
  const app = { sha: SHA_A, order: 10 };
  const there = (sha: string, order: number | null) => ({ state: 'identified' as const, identity: { sha, order } });

  it.each([
    ['nothing installed', app, { state: 'absent' as const }, 'absent'],
    ['no readable identity', app, { state: 'unknown' as const }, 'unknown'],
    ['the same commit, both ordered', app, there(SHA_A, 10), 'same'],
    ['the same commit before any order: its own order missing', app, there(SHA_A, null), 'same'],
    ['the same commit before any order: the app’s missing', { sha: SHA_A, order: null }, there(SHA_A, 10), 'same'],
    ['an older one', app, there(SHA_B, 9), 'older'],
    ['a newer one', app, there(SHA_B, 11), 'newer'],
    ['one with no order', app, there(SHA_B, null), 'incomparable'],
    ['an app with no order', { sha: SHA_A, order: null }, there(SHA_B, 3), 'incomparable'],
    ['two commits with one count', app, there(SHA_B, 10), 'incomparable'],
    ['an app with no identity', null, there(SHA_B, 3), 'incomparable'],
    ['an app with no identity, nothing installed', null, { state: 'absent' as const }, 'absent'],
  ])('%s', (_case, appIdentity, installed, expected) => {
    expect(orderBuilds(appIdentity, installed)).toBe(expected);
  });

  // Two commits of master carried one committer second (4348b94e4 and b88a4a959); time orders nothing here, the count does.
  it('orders two builds with equal commit times by their count, in both directions', () => {
    expect(orderBuilds({ sha: SHA_A, order: 5 }, there(SHA_B, 6))).toBe('newer');
    expect(orderBuilds({ sha: SHA_B, order: 6 }, there(SHA_A, 5))).toBe('older');
  });
});
