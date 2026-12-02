// Checking a machine (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M4, A16 to A20 and
// A35; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7): each fact's
// parse from recorded outputs, the probe script run under this machine's own /bin/sh over a scratch home (with stand-in
// commands for a Linux host's), the wrapper's two commands through a fake session, each refusal of A16, A18 and A20, and
// `orderBuilds`.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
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
      unitRunningProfile: null,
      profile: '/home/probe/.config/MAWS',
      wrapper: null,
      ref: null,
      installed: { state: 'absent' },
      status: null,
      keys: null,
      claude: false,
      unusualPath: null,
      unitUnreadable: null,
      userland32: null,
      diagnostic: null,
    } satisfies MachineFacts);
  });

  it('reads the wrapper, the identity file’s ref, lingering, Claude Code and the unit’s profile, plain or quoted', () => {
    const facts = readProbe(linux('wrapper=/home/probe/.config/MAWS/mawsd/bin/mawsd', `identity_ref=${REF}`, 'linger=yes', 'claude=yes', 'unit_load=loaded', 'unit_environment=MAWS_USER_DATA=/home/probe/.config/MAWS'));
    expect(facts).toMatchObject({ wrapper: '/home/probe/.config/MAWS/mawsd/bin/mawsd', ref: REF, linger: true, claude: true, unitProfile: '/home/probe/.config/MAWS' });
  });

  it('reads the unit’s profile from the manager’s merged environment: quoted, several, the last ruling', () => {
    const unit = (environment: string, load = 'loaded') => readProbe(linux(`unit_load=${load}`, `unit_environment=${environment}`)).unitProfile;
    expect(unit('"MAWS_USER_DATA=/home/probe/my files/\\"x\\"/MAWS" PATH=/usr/bin')).toBe('/home/probe/my files/"x"/MAWS');
    expect(unit("'MAWS_USER_DATA=/home/probe/my files/MAWS' OTHER=1")).toBe('/home/probe/my files/MAWS');
    expect(unit('MAWS_USER_DATA=/home/probe/.config/MAWS OTHER=1 MAWS_USER_DATA=/srv/maws/')).toBe('/srv/maws'); // a drop-in's, after the unit's
    expect(unit('OTHER=1')).toBeNull();
    expect(unit('MAWS_USER_DATA=/srv/maws', 'not-found')).toBeNull();
    expect(readProbe(linux('unit_environment=MAWS_USER_DATA=/srv/maws')).unitProfile).toBeNull(); // no load state: no unit known
  });

  it('reads both profiles: the running process’s, and the one the manager’s merged Environment configures', () => {
    const unit = (...more: string[]) => readProbe(linux('unit_load=loaded', 'unit_environment=MAWS_USER_DATA=/a', ...more));
    expect(unit('unit_running_profile=/c/')).toMatchObject({ unitProfile: '/a', unitRunningProfile: '/c', unitUnreadable: null });
    expect(unit()).toMatchObject({ unitProfile: '/a', unitRunningProfile: null });
    expect(unit('unit_unreadable=Environment')).toMatchObject({ unitUnreadable: 'Environment' });
    expect(refuseMachine({ ...unit('unit_unreadable=Environment'), wrapper: null }, null)).toMatchObject({ reason: 'other-profile', technical: expect.stringContaining('Environment') });
  });

  it('says every thing of the unit it could not establish, not only the last', () => {
    expect(readProbe(linux('unit_load=loaded', 'unit_unreadable=EnvironmentFile /x.env', 'unit_unreadable=drop-in /y.conf;')).unitUnreadable).toBe('EnvironmentFile /x.env; drop-in /y.conf;');
    // a drop-in the manager lists is on disk too: said once
    expect(readProbe(linux('unit_load=loaded', 'unit_unreadable=drop-in /y.conf;', 'unit_unreadable=drop-in /y.conf;')).unitUnreadable).toBe('drop-in /y.conf;');
  });

  it('refuses unless the profile is established: an empty assignment is not one, and neither is none at all', () => {
    expect(readProbe(linux('unit_load=loaded', 'unit_environment=OTHER=1 MAWS_USER_DATA=')).unitUnreadable).toContain('empty');
    // a loaded unit that assigns none: its ExecStart may name a profile of its own, which nothing here reads (A20)
    for (const environment of ['OTHER=1', '']) {
      const facts = { ...readProbe(linux('unit_load=loaded', `unit_environment=${environment}`)), wrapper: null };
      expect(facts.unitUnreadable).toContain('not assigned');
      expect(refuseMachine(facts, null)).toMatchObject({ reason: 'other-profile' });
    }
    expect(readProbe(linux('unit_load=not-found')).unitUnreadable).toBeNull(); // no unit: nothing to establish
  });

  it('refuses a daemon still running under the default when its unit now names another profile, and the reverse (A20)', () => {
    const base = { ...readProbe(FRESH_LINUX), wrapper: null };
    expect(refuseMachine({ ...base, unitRunningProfile: base.profile, unitProfile: '/srv/maws' }, null)).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/maws' } });
    expect(refuseMachine({ ...base, unitRunningProfile: '/srv/maws', unitProfile: base.profile }, null)).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/maws' } });
    expect(refuseMachine({ ...base, unitRunningProfile: base.profile, unitProfile: base.profile }, null)).toBeNull();
  });

  it('reads paths as join leaves them, and a path the script would not print', () => {
    expect(readProbe(linux('profile=/home/probe/cfg//MAWS/', 'wrapper=/home/probe/cfg//MAWS/mawsd/bin/mawsd')).profile).toBe('/home/probe/cfg/MAWS');
    expect(readProbe(linux('wrapper=/home/probe/cfg//MAWS/mawsd/bin/mawsd')).wrapper).toBe('/home/probe/cfg/MAWS/mawsd/bin/mawsd');
    expect(readProbe('os=Linux\narch=x86_64\nuser=probe\nunusual_path=yes\n')).toMatchObject({ unusualPath: 'the home or the profile holds a newline or a single quote', home: '', profile: '' });
    expect(readProbe('os=Linux\narch=x86_64\nuser=probe\nunusual_path=bang\n').unusualPath).toContain("a '!' under a csh login shell");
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

  it('reads Claude Code as there, not there, or not known when the login shell’s lookup did not finish', () => {
    expect(readProbe(linux('claude=yes')).claude).toBe(true);
    expect(readProbe(linux('claude=no')).claude).toBe(false);
    expect(readProbe(linux('claude=unknown')).claude).toBeNull();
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
    if (libc === 'glibc') stub(bin, 'getconf', 'case "$1" in GNU_LIBC_VERSION) echo "glibc 2.31" ;; LONG_BIT) echo 64 ;; *) exit 1 ;; esac');
    else {
      stub(bin, 'getconf', 'exit 1');
      stub(bin, 'ldd', 'echo "musl libc (x86_64)" >&2; echo "Version 1.2.4" >&2; exit 1');
    }
    // Each stand-in reads its stdin to the end: were the script read line by line with its commands on the same stdin,
    // the first of them would eat the rest of it and the later facts would be missing.
    systemd(bin, null);
    stub(bin, 'loginctl', 'cat >/dev/null; echo yes');
    stub(bin, 'systemd-analyze', 'cat >/dev/null'); // lists no unit path beyond the probe's own; a test names more
  };
  // The user manager, as `systemctl --user` answers for mawsd.service: none installed, or loaded with the environment
  // systemd merged from the unit and its drop-ins, its environment files as `show` prints them, its main process (0:
  // not running), whether its files changed since they were loaded, and the property queries that fail.
  const systemd = (bin: string, environment: string | null, unit: { files?: string; mainPid?: number; failing?: string[]; load?: string; reload?: string; dropIns?: string } = {}) =>
    stub(
      bin,
      'systemctl',
      [
        'cat >/dev/null',
        'case "$*" in',
        '  "--user show-environment") exit 0 ;;',
        ...(unit.failing ?? []).map((property) => `  "--user show mawsd.service -p ${property} --value") echo "Failed to get properties" >&2; exit 1 ;;`),
        `  "--user show mawsd.service -p LoadState --value") echo ${unit.load ?? (environment === null ? 'not-found' : 'loaded')} ;;`,
        '  "--user show mawsd.service -p Environment --value") cat <<"EOF"',
        environment ?? '',
        'EOF',
        '  ;;',
        '  "--user show mawsd.service -p EnvironmentFiles --value") cat <<"EOF"',
        unit.files ?? '',
        'EOF',
        '  ;;',
        `  "--user show mawsd.service -p MainPID --value") echo ${unit.mainPid ?? 0} ;;`,
        `  "--user show mawsd.service -p NeedDaemonReload --value") echo ${unit.reload ?? 'no'} ;;`,
        `  "--user show mawsd.service -p DropInPaths --value") echo "${unit.dropIns ?? ''}" ;;`,
        '  *) exit 1 ;;',
        'esac',
      ].join('\n'),
    );

  it('reads a Linux host’s facts in a home with a space, with an identified release, and writes nothing', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const profile = join(home, '.config', 'MAWS');
    const wrapper = join(profile, 'mawsd', 'bin', 'mawsd');
    mkdirSync(join(profile, 'mawsd', 'bin'), { recursive: true });
    writeFileSync(wrapper, '#!/bin/sh\nexit 3\n');
    chmodSync(wrapper, 0o700);
    writeFileSync(join(profile, 'machine.json'), JSON.stringify({ version: 1, ref: REF, mintedAt: '2026-12-01T00:00:00.000Z' }, null, 2));
    systemd(bin, `"MAWS_USER_DATA=${profile}"`);
    const releases = join(home, '.local', 'share', 'maws', 'mawsd');
    mkdirSync(join(releases, 'releases', 'r1', 'runtime', 'bin'), { recursive: true });
    symlinkSync(process.execPath, join(releases, 'releases', 'r1', 'runtime', 'bin', 'node'));
    writeFileSync(join(releases, 'releases', 'r1', 'package.json'), JSON.stringify({ name: 'maws-mawsd', mawsd: { release: 'r1', sha: SHA_A, committedAt: '2026-12-01T00:00:00.000Z', order: 7 } }));
    symlinkSync('releases/r1', join(releases, 'current'));
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    writeFileSync(join(home, '.local', 'bin', 'claude'), '#!/bin/sh\n');
    chmodSync(join(home, '.local', 'bin', 'claude'), 0o755);
    const before = tree(home);

    // an XDG_CONFIG_HOME with a trailing slash names the profile `join` makes of it, the unit's own
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, XDG_CONFIG_HOME: `${home}/.config/`, SHELL: '/bin/sh' });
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
      unusualPath: null,
      diagnostic: null,
    });
    expect(facts.freeBytes).toBeGreaterThan(0);
    expect(refuseMachine(facts, { glibc: '2.28' })).toBeNull();
    expect(tree(home)).toEqual(before);
  });

  it('reads the userland’s word size, and looks for the 64-bit loader only where getconf does not say it', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    stub(bin, 'uname', 'case "$1" in -s) echo Linux ;; -m) echo aarch64 ;; esac');
    stub(bin, 'getconf', 'case "$1" in GNU_LIBC_VERSION) echo "glibc 2.31" ;; LONG_BIT) echo 32 ;; *) exit 1 ;; esac'); // armhf's
    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' };
    const armhf = await probeMachine(localSession(env));
    expect(armhf.userland32).toContain('32-bit');
    expect(refuseMachine(armhf, { glibc: '2.28' })).toMatchObject({ reason: 'unsupported', values: { arch: 'aarch64' } });
    stub(bin, 'getconf', 'case "$1" in GNU_LIBC_VERSION) echo "glibc 2.31" ;; *) exit 1 ;; esac');
    const script = await localSession(env).run({ script: PROBE_SCRIPT });
    expect(script.stdout).toMatch(/^loader=(yes|no) \/lib\/ld-linux-aarch64\.so\.1$/m);
  });

  it('refuses a unit whose drop-in points it at another profile, as the manager reports it', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const profile = join(home, '.config', 'MAWS');
    systemd(bin, `"MAWS_USER_DATA=${profile}" MAWS_USER_DATA=/srv/maws`); // the unit's line, then a drop-in's
    const facts = await probeMachine(localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' }));
    expect(facts.unitProfile).toBe('/srv/maws');
    expect(refuseMachine(facts, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/maws' } });
  });

  // MAWS's own unit names its profile in Environment= alone; an EnvironmentFile= is someone else's, and a file systemd
  // reads (quoted values may span lines) is not one this reads.
  it('refuses a unit with any EnvironmentFile entry, naming it, unread', async () => {
    const { root, home, bin } = scratch();
    linuxHost(bin, 'glibc');
    writeFileSync(join(root, 'same.env'), `MAWS_USER_DATA=${join(home, '.config', 'MAWS')}\n`); // even one that names the default
    systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`, { files: `${join(root, 'same.env')} (ignore_errors=no)\n${join(root, 'gone.env')} (ignore_errors=yes)` });
    const facts = await probeMachine(localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' }));
    expect(facts.unitUnreadable).toContain('same.env');
    expect(facts.unitUnreadable).toContain('gone.env');
    expect(refuseMachine(facts, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile', technical: expect.stringContaining('EnvironmentFile') });
  });

  // MAWS's unit has no drop-ins. One the manager lists is refused; so is one on disk it does not list yet (systemd 255
  // misses a first drop-in directory made after the unit loaded, and NeedDaemonReload stays no), which the install's
  // reload would apply. A type-wide `service.d` drop-in, which a distribution ships for every service, is not refused.
  it('refuses a mawsd.service drop-in the manager lists, naming it, and not a type-wide service.d one', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
    const profile = `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`;
    systemd(bin, profile, { dropIns: '/usr/lib/systemd/user/service.d/10-timeout-abort.conf /etc/systemd/user/mawsd.service.d/override.conf' });
    const listed = await probeMachine(session);
    expect(listed.unitUnreadable).toContain('/etc/systemd/user/mawsd.service.d/override.conf');
    expect(listed.unitUnreadable).not.toContain('10-timeout-abort');
    expect(refuseMachine(listed, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile', technical: expect.stringContaining('drop-in') });
    systemd(bin, profile, { dropIns: '/usr/lib/systemd/user/service.d/10-timeout-abort.conf' });
    expect((await probeMachine(session)).unitUnreadable).toBeNull();
  });

  it('refuses a mawsd.service.d/*.conf on disk the manager has not loaded, in the default places and those systemd-analyze lists', async () => {
    const { root, home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
    systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`); // loaded, NeedDaemonReload no, no DropInPaths
    const own = join(home, '.config', 'systemd', 'user', 'mawsd.service.d');
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, 'notes.txt'), 'not a drop-in\n');
    expect((await probeMachine(session)).unitUnreadable).toBeNull();
    writeFileSync(join(own, 'zz.conf'), '[Service]\nEnvironment=MAWS_USER_DATA=/srv/elsewhere\n');
    const unloaded = await probeMachine(session);
    expect(unloaded.unitUnreadable).toContain(join(own, 'zz.conf'));
    expect(refuseMachine(unloaded, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile', technical: expect.stringContaining('zz.conf') });
    rmSync(own, { recursive: true });

    const listed = join(root, 'unit path', 'mawsd.service.d'); // a unit path only systemd-analyze names, with a space
    mkdirSync(listed, { recursive: true });
    writeFileSync(join(listed, 'a.conf'), '[Service]\n');
    stub(bin, 'systemd-analyze', `cat >/dev/null; [ "$*" = "--user unit-paths" ] && printf '%s\\n' "${join(root, 'unit path')}"`);
    expect((await probeMachine(session)).unitUnreadable).toContain(join(listed, 'a.conf'));
    systemd(bin, null); // and for a unit not installed yet: the install would bring it up under the drop-in
    expect((await probeMachine(session)).unitUnreadable).toContain(join(listed, 'a.conf'));
  });

  it('refuses a unit whose files changed since the manager loaded them, and one whose NeedDaemonReload does not answer', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
    systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`, { reload: 'yes' }); // a drop-in edited, not yet reloaded
    const edited = await probeMachine(session);
    expect(edited.unitUnreadable).toContain('NeedDaemonReload yes');
    expect(refuseMachine(edited, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile' });
    systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`, { failing: ['NeedDaemonReload'] });
    expect((await probeMachine(session)).unitUnreadable).toContain('NeedDaemonReload');
    systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`);
    expect((await probeMachine(session)).unitUnreadable).toBeNull();
  });

  it('refuses as another profile a property query that fails, LoadState’s included, and a load state other than loaded or not-found', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
    for (const property of ['Environment', 'EnvironmentFiles', 'MainPID', 'NeedDaemonReload', 'DropInPaths']) {
      systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`, { failing: [property] });
      const facts = await probeMachine(session);
      expect(facts.unitUnreadable).toContain(property);
      expect(refuseMachine(facts, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile' });
    }
    systemd(bin, null, { failing: ['LoadState'] }); // no unit file either: still not established that there is no unit
    const unanswered = await probeMachine(session);
    expect(unanswered.unitUnreadable).toContain('LoadState');
    expect(refuseMachine(unanswered, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile' });
    systemd(bin, null, { load: 'masked' });
    expect((await probeMachine(session)).unitUnreadable).toContain('LoadState masked');
    systemd(bin, null);
    expect((await probeMachine(session)).unitUnreadable).toBeNull(); // not-found, and no file: no unit
    mkdirSync(join(home, '.config', 'systemd', 'user'), { recursive: true });
    writeFileSync(join(home, '.config', 'systemd', 'user', 'mawsd.service'), '[Service]\n');
    const filed = await probeMachine(session); // the unit's file is there, and the manager has not loaded it
    expect(filed.unitUnreadable).toContain('LoadState not-found');
    expect(refuseMachine(filed, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile' });
  });

  // The running daemon's own environment: what the unit started with, whatever its files say now. Both must name the
  // default profile, since the install's reload and restart bring the daemon up under the configured one.
  it.runIf(existsSync('/proc/self/environ'))('reads a running unit’s profile from its main process’s environment, and refuses another', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const daemon = spawn('sleep', ['30'], { env: { PATH: '/usr/bin:/bin', MAWS_USER_DATA: '/srv/running' }, stdio: 'ignore' });
    try {
      systemd(bin, `"MAWS_USER_DATA=${join(home, '.config', 'MAWS')}"`, { mainPid: daemon.pid! });
      const facts = await probeMachine(localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' }));
      expect(facts).toMatchObject({ unitRunningProfile: '/srv/running', unitProfile: join(home, '.config', 'MAWS'), unitUnreadable: null });
      expect(refuseMachine(facts, { glibc: '2.28' })).toMatchObject({ reason: 'other-profile', values: { profile: '/srv/running' } });
    } finally {
      daemon.kill();
    }
  });

  it.each([
    ['a newline', 'home\nline'],
    ['a single quote', "o'home"],
  ])('flags a home with %s before printing any path, and runs nothing through a wrapper', async (_case, name) => {
    const { root, bin } = scratch();
    linuxHost(bin, 'glibc');
    const home = join(root, name);
    mkdirSync(join(home, '.config', 'MAWS', 'mawsd', 'bin'), { recursive: true });
    writeFileSync(join(home, '.config', 'MAWS', 'mawsd', 'bin', 'mawsd'), '#!/bin/sh\nexit 0\n');
    chmodSync(join(home, '.config', 'MAWS', 'mawsd', 'bin', 'mawsd'), 0o700);
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' });
    expect((await session.run({ script: PROBE_SCRIPT })).stdout).toBe('os=Linux\narch=x86_64\nuser=probe\nunusual_path=yes\n');
    const facts = await probeMachine(session);
    expect(facts).toMatchObject({ unusualPath: 'the home or the profile holds a newline or a single quote', wrapper: null, status: null });
    expect(refuseMachine(facts, { glibc: '2.28' })).toMatchObject({ reason: 'unusual-home' });
    expect(session.ran.filter(({ command }) => command !== 'sh')).toEqual([]);
  });

  const tcsh = ['/bin/tcsh', '/usr/bin/tcsh'].find((path) => existsSync(path));
  it.skipIf(tcsh === undefined)('finds Claude Code that only a csh login shell’s startup files put on the PATH', { timeout: 30_000 }, async () => {
    const { root, home, bin } = scratch();
    linuxHost(bin, 'glibc');
    const tools = join(root, 'only-in-cshrc');
    mkdirSync(tools);
    stub(tools, 'claude', 'exit 0');
    writeFileSync(join(home, '.cshrc'), `set path = ( $path ${tools} )\n`);
    const facts = await probeMachine(localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: tcsh! }));
    expect(facts).toMatchObject({ claude: true, diagnostic: null });
  });

  it("flags a home with a '!' under a csh-family login shell, which reads it as history even inside quotes, and not under sh", async () => {
    const { root, bin } = scratch();
    linuxHost(bin, 'glibc');
    const home = join(root, 'bang!home');
    mkdirSync(home);
    for (const shell of ['/bin/csh', '/usr/bin/tcsh']) {
      const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: shell });
      expect((await session.run({ script: PROBE_SCRIPT })).stdout).toBe('os=Linux\narch=x86_64\nuser=probe\nunusual_path=bang\n');
      const facts = await probeMachine(session);
      expect(refuseMachine(facts, { glibc: '2.28' })).toMatchObject({ reason: 'unusual-home', values: { home: '' }, technical: expect.stringContaining("a '!' under a csh login shell") });
    }
    const facts = await probeMachine(localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: '/bin/sh' }));
    expect(facts).toMatchObject({ unusualPath: null, home });
    expect(refuseMachine(facts, { glibc: '2.28' })).toBeNull();
  });

  it('reads musl, a fresh home with nothing of MAWS, and a release whose package.json names no identity', async () => {
    const { home, bin } = scratch();
    linuxHost(bin, 'musl');
    const session = localSession({ HOME: home, PATH: `${bin}:/usr/bin:/bin`, XDG_CONFIG_HOME: 'relative/is/ignored', SHELL: '/bin/sh' });
    expect(await probeMachine(session)).toMatchObject({ profile: join(home, '.config', 'MAWS'), libc: { kind: 'musl' }, wrapper: null, ref: null, installed: { state: 'absent' }, status: null, keys: null, unitProfile: null, claude: false });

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

  // stock macOS has no timeout(1): the optional Claude Code lookup in a login shell is held to 10 s by the script itself
  it('ends a login shell that stalls in its startup files, with all it started, and says the lookup did not finish', { timeout: 40_000 }, async () => {
    const { root, home, bin } = scratch();
    stub(bin, 'stalled-shell', 'sleep 6117 & exec sleep 6118'); // a startup file that leaves a process of its own behind
    // a PATH with the script's tools and no timeout(1), as a stock Mac's
    const tools = join(root, 'tools');
    mkdirSync(tools);
    for (const tool of ['sh', 'uname', 'id', 'df', 'awk', 'sed', 'head', 'tr', 'sleep', 'cat', 'getconf', 'setsid']) {
      const found = spawnSync('/bin/sh', ['-c', `command -v ${tool}`], { encoding: 'utf8', env: { PATH: '/usr/bin:/bin' } }).stdout.trim();
      if (found !== '') symlinkSync(found, join(tools, tool));
    }
    const started = Date.now();
    const facts = await probeMachine(localSession({ HOME: home, PATH: tools, SHELL: join(bin, 'stalled-shell') }));
    expect(facts).toMatchObject({ claude: null, home }); // not known, which is not "not installed"
    expect(facts.diagnostic).toContain('did not finish within 10 s');
    expect(Date.now() - started).toBeLessThan(30_000);
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(spawnSync('pgrep', ['-f', 'sleep 611[78]'], { encoding: 'utf8' }).stdout.trim()).toBe(''); // its whole process group ended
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

  it('reads running only on exit 0: a running answer on exit 3 or 1 is not running, and exit 3 keeps its ref', async () => {
    const other = 'Qm9hcmQ5MzRvdGhlcnJlZg';
    const contradicting = JSON.stringify({ running: true, build: { commit: 'abcd1234' }, machine: other });
    for (const code of [3, 1]) {
      const session = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: MAC } : { code, stdout: `${contradicting}\n` }));
      const facts = await probeMachine(session);
      expect(facts.status).toEqual({ running: false, commit: null, ref: code === 3 ? other : REF });
      expect(facts.keys).toBeNull();
      expect(facts.diagnostic).toContain(`mawsd status --json exited ${code}`);
      expect(session.ran).toHaveLength(2);
    }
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

  it('reads a failing status as not running, and says what it printed', async () => {
    const session = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: MAC } : { code: 1, stderr: 'the daemon speaks another protocol' }));
    const facts = await probeMachine(session);
    expect(facts.status).toEqual({ running: false, commit: null, ref: REF });
    expect(facts.diagnostic).toBe('mawsd status --json exited 1: the daemon speaks another protocol');
  });

  it('checks the script’s exit before reading it, and keeps a bounded account of a failure', async () => {
    const session = scriptedSession(() => ({ code: 127, stdout: 'os=Linux\n', stderr: `sh: not found ${'x'.repeat(10_000)}` }));
    const facts = await probeMachine(session);
    expect(facts.os).toBe(''); // nothing read from a script that did not finish
    expect(facts.diagnostic).toMatch(/^the probe script exited 127: …x+\nos=Linux$/);
    expect(facts.diagnostic!.length).toBeLessThan(4_100);
    expect(refuseMachine(facts, null)).toMatchObject({ reason: 'unsupported' });
  });

  it('says a keys that failed, and leaves keys unread', async () => {
    const session = scriptedSession((command) => (command === 'sh' ? { code: 0, stdout: MAC } : command.includes("'status'") ? { code: 0, stdout: RUNNING } : { code: 1, stderr: 'daemon.endpoint failed' }));
    expect(await probeMachine(session)).toMatchObject({ keys: null, diagnostic: 'mawsd keys --json exited 1: daemon.endpoint failed' });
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
    expect(await probeMachine(session)).toMatchObject({ status: { running: false, commit: null, ref: REF }, keys: null, diagnostic: 'mawsd status --json did not answer within 30 s' });
  });

  it('holds the script to a deadline: one that does not finish fails the check, saying so', async () => {
    const session = scriptedSession(() => new SshTimeout(60_000));
    await expect(probeMachine(session)).rejects.toMatchObject({ reason: 'connection-lost', technical: 'the check of the machine did not finish within 60 s' });
    expect(session.ran[0]!.timeoutMs).toBe(60_000);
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

  it('refuses a 64-bit kernel over a 32-bit userland before anything is copied (A18): getconf LONG_BIT, else the 64-bit loader', () => {
    const armhf = readProbe(linux('arch=aarch64', 'long_bit=32'));
    expect(targetOf(armhf)).toBeNull();
    expect(refuseMachine(armhf, pack)).toMatchObject({ reason: 'unsupported', values: { os: 'Linux', arch: 'aarch64' }, technical: expect.stringContaining('32-bit') });
    const noLoader = readProbe(linux('arch=aarch64', 'long_bit=', 'loader=no /lib/ld-linux-aarch64.so.1'));
    expect(refuseMachine(noLoader, pack)).toMatchObject({ reason: 'unsupported', technical: expect.stringContaining('/lib/ld-linux-aarch64.so.1') });
    expect(refuseMachine(readProbe(linux('arch=aarch64', 'long_bit=64')), pack)).toBeNull();
    expect(refuseMachine(readProbe(linux('arch=aarch64', 'long_bit=', 'loader=yes /lib/ld-linux-aarch64.so.1')), pack)).toBeNull();
    // musl has no glibc loader: it stays musl's refusal
    expect(refuseMachine(readProbe(linux('libc=musl', 'loader=no /lib64/ld-linux-x86-64.so.2')), pack)).toMatchObject({ reason: 'old-glibc', values: { libc: 'musl' } });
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
    expect(refuseMachine({ ...base, home: '/home/cr\rhome', profile: '/home/cr\rhome/.config/MAWS' }, pack)).toMatchObject({ reason: 'unusual-home' }); // M3's renderer refuses a CR too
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
