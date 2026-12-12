// `mawsd install` and `uninstall` (P5 O2 M6; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M6's Proves): the command
// sequence of an install twice (the second changes nothing) and of an uninstall, on each platform, through fake managers
// in a scratch home; the wrapper and its link; the delegation's ref; the label a profile's unit goes by.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { readMachineRef, readOrMintMachineRef } from '@shared/machine/identity-file';
import { MachineRefSchema } from '@shared/machine/ref';
import { fakePack, packProgram, type FakeIdentity } from '../../test/support/fake-pack';
import { FakeManagers } from '../../test/support/fake-units';
import { MemoryLock } from '../../test/support/memory-lock';
import { LockTimeout, type FileLock } from './file-lock';
import { installDaemon, isDefaultProfile, resolveLabel, uninstallDaemon, wrapperPath, wrapperText, type InstallDeps } from './install';
import { LingerError } from './units/unit';

let home: string;
let managers: FakeManagers;
let memory: MemoryLock;
const PROGRAM = { runtime: '/Applications/MAWS.app/Contents/MacOS/MAWS', entry: '/Applications/MAWS.app/Contents/Resources/app.asar/out/main/mawsd.js', electron: true };
const DELEGATION = '0123456789abcdef0123456789abcdef';
// a command line run from a pack (pnpm mawsd:pack's dist/mawsd/<release>), as devenv/setup.sh runs `mawsd install`
const linuxProgram = (commit = 'a1b2c3d4') => packProgram(fakePack(join(home, 'checkout', 'dist', 'mawsd'), commit));
const current = () => join(home, '.local/share/maws/mawsd/current');
const CHECKOUT = { runtime: '/Users/u/src/MAWS/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron', entry: '/Users/u/src/MAWS/out/main/mawsd.js', electron: true };

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), 'maws-in-'));
  managers = new FakeManagers();
  memory = new MemoryLock();
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const deps = (platform: NodeJS.Platform, env: NodeJS.ProcessEnv = {}): InstallDeps => ({ platform, run: managers.run, home, env, uid: 501, user: 'u', sleep: async () => {}, lock: memory.lock });
const darwinProfile = () => join(home, 'Library', 'Application Support', 'MAWS');
const linuxProfile = () => join(home, '.config', 'MAWS');

describe('the label a profile’s unit goes by', () => {
  it('is --label, else MAWS_MAWSD_LABEL for MAWS_USER_DATA’s profile, else dev.maws.mawsd for the default profile, else none', () => {
    const at = { platform: 'darwin' as const, home };
    expect(resolveLabel({ ...at, profileDir: '/p', profileFrom: 'flag', labelFlag: 'dev.maws.mawsd.e2e-1', env: {} })).toBe('dev.maws.mawsd.e2e-1');
    expect(resolveLabel({ ...at, profileDir: '/p', profileFrom: 'env', env: { MAWS_MAWSD_LABEL: 'dev.maws.mawsd.e2e-2' } })).toBe('dev.maws.mawsd.e2e-2');
    expect(resolveLabel({ ...at, profileDir: '/p', profileFrom: 'flag', env: { MAWS_MAWSD_LABEL: 'dev.maws.mawsd.e2e-2' } })).toBeNull(); // the env names MAWS_USER_DATA's unit only
    expect(resolveLabel({ ...at, profileDir: darwinProfile(), profileFrom: 'default', env: {} })).toBe('dev.maws.mawsd');
    expect(resolveLabel({ ...at, profileDir: '/p', profileFrom: 'env', env: {} })).toBeNull();
  });

  it('refuses a label that is no name', () => {
    expect(() => resolveLabel({ platform: 'darwin', home, profileDir: '/p', profileFrom: 'flag', labelFlag: '../x', env: {} })).toThrow(/label/);
  });

  it('knows the default profile by its real path', () => {
    mkdirSync(darwinProfile(), { recursive: true });
    symlinkSync(darwinProfile(), join(home, 'alias'));
    expect(isDefaultProfile(join(home, 'alias'), 'darwin', {}, home)).toBe(true);
    expect(isDefaultProfile(join(home, 'other'), 'darwin', {}, home)).toBe(false);
    expect(isDefaultProfile(linuxProfile(), 'linux', {}, home)).toBe(true); // not yet created
  });
});

describe('the wrapper', () => {
  it('runs the unit’s program with the profile and its label, quoted for sh', () => {
    expect(wrapperText({ label: 'dev.maws.mawsd', profileDir: "/Users/o'k/MAWS", program: PROGRAM })).toBe(
      [
        '#!/bin/sh',
        "# mawsd's command line for the profile /Users/o'k/MAWS, written by `mawsd install`",
        "export MAWS_USER_DATA='/Users/o'\\''k/MAWS'",
        "export MAWS_MAWSD_LABEL='dev.maws.mawsd'",
        'export ELECTRON_RUN_AS_NODE=1',
        `exec '${PROGRAM.runtime}' --disable-sigusr1 --no-memory-pool --max-semi-space-size=8 '${PROGRAM.entry}' "$@"`,
        '',
      ].join('\n'),
    );
  });

  // MAWS #1048: the unit's program, so the unit's runtime decides: a plain Node would refuse the option
  it('runs a plain Node runtime without either V8 option', () => {
    const node = { runtime: '/opt/node/bin/node', entry: '/opt/maws/out/main/mawsd.js', electron: false };
    expect(wrapperText({ label: 'dev.maws.mawsd.e2e-1', profileDir: '/p', program: node })).toContain(`exec '/opt/node/bin/node' --disable-sigusr1 '/opt/maws/out/main/mawsd.js' "$@"\n`);
    const maws = wrapperText({ label: 'dev.maws.mawsd.e2e-1', profileDir: '/p', program: node }, 'maws');
    for (const flag of ['--no-memory-pool', '--max-semi-space-size']) expect(maws).not.toContain(flag);
  });
});

// The project registry's M12 (Interfaces §K): `maws` is the same program with `maws` as its first argument, a second
// wrapper beside mawsd's and, for the default profile, a second link
describe('the maws wrapper', () => {
  it('runs the same program as maws, with the profile and its label', () => {
    expect(wrapperPath('/p', 'maws')).toBe(join('/p', 'mawsd', 'bin', 'maws'));
    expect(wrapperText({ label: 'dev.maws.mawsd', profileDir: '/Users/me/MAWS', program: PROGRAM }, 'maws')).toBe(
      [
        '#!/bin/sh',
        "# maws, mawsd's project commands, for the profile /Users/me/MAWS, written by `mawsd install`",
        "export MAWS_USER_DATA='/Users/me/MAWS'",
        "export MAWS_MAWSD_LABEL='dev.maws.mawsd'",
        'export ELECTRON_RUN_AS_NODE=1',
        `exec '${PROGRAM.runtime}' --disable-sigusr1 --no-memory-pool --max-semi-space-size=8 '${PROGRAM.entry}' maws "$@"`,
        '',
      ].join('\n'),
    );
  });

  it('is installed beside mawsd’s with its own link, and both are removed at uninstall; another maws is left', async () => {
    const bin = join(home, '.local', 'bin');
    mkdirSync(bin, { recursive: true });
    const profileDir = darwinProfile();
    const result = await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'));
    expect(result.maws).toEqual({ wrapper: wrapperPath(profileDir, 'maws'), linked: join(bin, 'maws') });
    expect(lstatSync(wrapperPath(profileDir, 'maws')).mode & 0o777).toBe(0o700);
    expect(readlinkSync(join(bin, 'maws'))).toBe(wrapperPath(profileDir, 'maws'));
    expect(readlinkSync(join(bin, 'mawsd'))).toBe(wrapperPath(profileDir));
    await uninstallDaemon({ profileDir, label: 'dev.maws.mawsd' }, deps('darwin'));
    for (const path of [wrapperPath(profileDir, 'maws'), join(bin, 'maws'), wrapperPath(profileDir), join(bin, 'mawsd')]) expect([path, existsSync(path)]).toEqual([path, false]);

    writeFileSync(join(bin, 'maws'), '#!/bin/sh\n# another maws\n');
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ linked: join(bin, 'mawsd'), maws: { linked: 'other' } });
    await uninstallDaemon({ profileDir, label: 'dev.maws.mawsd' }, deps('darwin'));
    expect(readFileSync(join(bin, 'maws'), 'utf8')).toContain('another maws');
    const scratch = join(home, 'scratch-profile');
    await expect(installDaemon({ profileDir: scratch, label: 'dev.maws.mawsd.e2e-9', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ maws: { wrapper: wrapperPath(scratch, 'maws'), linked: null } });
  });
});

describe('install and uninstall on macOS', () => {
  it('installs: the agent written and bootstrapped, the wrapper, its link; a second install changes nothing', async () => {
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    const profileDir = darwinProfile();
    const first = await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'));
    expect(first).toMatchObject({ change: 'loaded', linked: join(home, '.local', 'bin', 'mawsd'), ref: null });
    const plist = join(home, 'Library', 'LaunchAgents', 'dev.maws.mawsd.plist');
    expect(managers.calls).toEqual(['launchctl print gui/501/dev.maws.mawsd', `launchctl bootstrap gui/501 ${plist}`]);
    expect(lstatSync(join(profileDir, 'mawsd')).mode & 0o777).toBe(0o700);
    expect(readFileSync(wrapperPath(profileDir), 'utf8')).toContain(`exec '${PROGRAM.runtime}'`);
    expect(lstatSync(wrapperPath(profileDir)).mode & 0o777).toBe(0o700);
    expect(readlinkSync(join(home, '.local', 'bin', 'mawsd'))).toBe(wrapperPath(profileDir));

    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ change: 'unchanged' });
    expect(managers.changes()).toEqual([]);

    managers.calls.length = 0;
    const moved = { runtime: '/Volumes/x/MAWS.app/Contents/MacOS/MAWS', entry: '/Volumes/x/MAWS.app/Contents/Resources/app.asar/out/main/mawsd.js', electron: true };
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: moved }, deps('darwin'))).resolves.toMatchObject({ change: 'updated' });
    expect(managers.changes()).toEqual(['launchctl bootout gui/501/dev.maws.mawsd', `launchctl bootstrap gui/501 ${plist}`]);
    expect(readFileSync(plist, 'utf8')).toContain(moved.entry);
    expect(readFileSync(wrapperPath(profileDir), 'utf8')).toContain(moved.entry);

    managers.calls.length = 0;
    await expect(uninstallDaemon({ profileDir, label: 'dev.maws.mawsd' }, deps('darwin'))).resolves.toMatchObject({ removed: true });
    expect(managers.changes()).toEqual(['launchctl bootout gui/501/dev.maws.mawsd']);
    expect(existsSync(plist)).toBe(false);
    expect(existsSync(wrapperPath(profileDir))).toBe(false);
    expect(existsSync(join(home, '.local', 'bin', 'mawsd'))).toBe(false);
    managers.calls.length = 0;
    await expect(uninstallDaemon({ profileDir, label: 'dev.maws.mawsd' }, deps('darwin'))).resolves.toMatchObject({ removed: false });
    expect(managers.changes()).toEqual([]);
  });

  it('links ~/.local/bin/mawsd only for the default profile, only where the directory is, and never over another mawsd', async () => {
    const profileDir = darwinProfile();
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ linked: null }); // no ~/.local/bin

    const bin = join(home, '.local', 'bin');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'mawsd'), '#!/bin/sh\n# someone else’s\n');
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ linked: 'other' });
    expect(readFileSync(join(bin, 'mawsd'), 'utf8')).toContain('someone else');
    await uninstallDaemon({ profileDir, label: 'dev.maws.mawsd' }, deps('darwin'));
    expect(existsSync(join(bin, 'mawsd'))).toBe(true); // not ours, left

    rmSync(join(bin, 'mawsd'));
    const scratch = join(home, 'scratch-profile');
    await expect(installDaemon({ profileDir: scratch, label: 'dev.maws.mawsd.e2e-9', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ linked: null });
    expect(existsSync(join(bin, 'mawsd'))).toBe(false);
    expect(readFileSync(wrapperPath(scratch), 'utf8')).toContain("MAWS_MAWSD_LABEL='dev.maws.mawsd.e2e-9'");
  });

  it('refuses a profile directory whose mawsd directory is not private, writing no unit', async () => {
    const profileDir = join(home, 'p');
    mkdirSync(join(profileDir, 'mawsd'), { recursive: true, mode: 0o755 });
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd.e2e-1', program: PROGRAM }, deps('darwin'))).rejects.toThrow(/more open than 0700/);
    expect(managers.calls).toEqual([]);
  });
});

describe('install and uninstall on Linux', () => {
  it('installs: the unit written, lingering, reloaded, enabled with --now; a second install changes nothing; uninstall', async () => {
    const profileDir = linuxProfile();
    const program = linuxProgram();
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program }, deps('linux'))).resolves.toMatchObject({ change: 'loaded', release: { release: '0.0.0-a1b2c3d4', previous: null, flipped: true } });
    expect(managers.changes()).toEqual(['loginctl enable-linger u', 'systemctl --user daemon-reload', 'systemctl --user enable --now mawsd.service']);
    const unit = readFileSync(join(home, '.config', 'systemd', 'user', 'mawsd.service'), 'utf8');
    expect(unit).toContain(`ExecStart=${current()}/runtime/bin/node --disable-sigusr1 ${current()}/out/main/mawsd.js run --unit --dir ${profileDir}/mawsd`);
    expect(unit).not.toContain('checkout');
    expect(readlinkSync(current())).toBe('releases/0.0.0-a1b2c3d4');
    expect(readFileSync(wrapperPath(profileDir), 'utf8')).toContain('export ELECTRON_RUN_AS_NODE=1');
    expect(readFileSync(wrapperPath(profileDir), 'utf8')).toContain(`exec '${current()}/runtime/bin/node' --disable-sigusr1 '${current()}/out/main/mawsd.js' "$@"`);
    for (const file of [join(home, '.config', 'systemd', 'user', 'mawsd.service'), wrapperPath(profileDir), wrapperPath(profileDir, 'maws')]) for (const flag of ['--no-memory-pool', '--max-semi-space-size']) expect(readFileSync(file, 'utf8'), file).not.toContain(flag); // MAWS #1048: the pack's Node would refuse them

    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program }, deps('linux'))).resolves.toMatchObject({ change: 'unchanged', release: { flipped: false } });
    expect(managers.changes()).toEqual([]);

    managers.calls.length = 0;
    await uninstallDaemon({ profileDir, label: 'dev.maws.mawsd' }, deps('linux'));
    expect(managers.changes()).toEqual(['systemctl --user disable --now mawsd.service', 'systemctl --user daemon-reload']);
  });

  it('a new release flips current and restarts the running unit onto it; the release it runs from installs as current', async () => {
    const profileDir = linuxProfile();
    await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('aaaaaaaa') }, deps('linux'));
    const unitFile = join(home, '.config', 'systemd', 'user', 'mawsd.service');
    const text = readFileSync(unitFile, 'utf8');

    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('bbbbbbbb') }, deps('linux'))).resolves.toMatchObject({ change: 'updated', release: { release: '0.0.0-bbbbbbbb', previous: '0.0.0-aaaaaaaa', flipped: true } });
    expect(managers.changes()).toEqual(['systemctl --user restart mawsd.service']); // the unit's text names current, so only the daemon changes
    expect(readFileSync(unitFile, 'utf8')).toBe(text);
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');

    // a rollback: `mawsd install` run from the previous release's own copy (its real path, as Node runs it)
    managers.calls.length = 0;
    const previous = join(home, '.local/share/maws/mawsd/releases/0.0.0-aaaaaaaa');
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: packProgram(previous) }, deps('linux'))).resolves.toMatchObject({ change: 'updated', release: { release: '0.0.0-aaaaaaaa', flipped: true } });
    expect(managers.changes()).toEqual(['systemctl --user restart mawsd.service']);

    // a unit not running when the release flips is started by the install, not restarted
    managers.active.delete('mawsd.service');
    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('cccccccc') }, deps('linux'))).resolves.toMatchObject({ change: 'loaded' });
    expect(managers.changes()).toEqual(['systemctl --user enable --now mawsd.service']);
    expect(readdirSync(join(home, '.local/share/maws/mawsd/releases')).sort()).toEqual(['0.0.0-aaaaaaaa', '0.0.0-bbbbbbbb', '0.0.0-cccccccc']);
  });

  it('a failed restart after a flip puts current back, so the next install flips and restarts again', async () => {
    const profileDir = linuxProfile();
    await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('aaaaaaaa') }, deps('linux'));
    managers.script('systemctl --user restart mawsd.service', { status: 1, stderr: 'Job for mawsd.service failed.' });
    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('bbbbbbbb') }, deps('linux'))).rejects.toThrow('Job for mawsd.service failed.');
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa'); // the daemon still runs a, and current says so
    expect(readdirSync(join(home, '.local/share/maws/mawsd/releases')).sort()).toEqual(['0.0.0-aaaaaaaa', '0.0.0-bbbbbbbb']); // b stays installed

    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('bbbbbbbb') }, deps('linux'))).resolves.toMatchObject({ change: 'updated', release: { release: '0.0.0-bbbbbbbb', previous: '0.0.0-aaaaaaaa', flipped: true } });
    expect(managers.changes()).toEqual(['systemctl --user restart mawsd.service']);
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');
  });

  it('an installed unit whose user manager is unreachable for one install keeps its release; the reachable retry restarts onto the new one', async () => {
    const profileDir = linuxProfile();
    await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('aaaaaaaa') }, deps('linux'));
    managers.userManager = false; // the lingering unit's daemon runs a; its bus is unreachable for a moment
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('bbbbbbbb') }, deps('linux'))).rejects.toMatchObject({ code: 2 });
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');

    managers.userManager = true;
    managers.calls.length = 0;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('bbbbbbbb') }, deps('linux'))).resolves.toMatchObject({ change: 'updated', release: { release: '0.0.0-bbbbbbbb', previous: '0.0.0-aaaaaaaa', flipped: true } });
    expect(managers.changes()).toEqual(['systemctl --user restart mawsd.service']);
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');
  });

  it('a first install whose unit fails to load leaves no current; with no user manager current stays for the command line', async () => {
    const profileDir = linuxProfile();
    managers.script('systemctl --user enable --now mawsd.service', { status: 1, stderr: 'Failed to enable unit' });
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('aaaaaaaa') }, deps('linux'))).rejects.toThrow('Failed to enable unit');
    expect(existsSync(current())).toBe(false);
    managers.userManager = false;
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram('aaaaaaaa') }, deps('linux'))).rejects.toMatchObject({ code: 2 });
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');
    expect(readFileSync(wrapperPath(profileDir), 'utf8')).toContain(`exec '${current()}/runtime/bin/node'`);
  });

  it('a scratch label installs no release: its unit runs the program it was given', async () => {
    const program = linuxProgram();
    await expect(installDaemon({ profileDir: join(home, 'scratch'), label: 'dev.maws.mawsd.e2e-4', program }, deps('linux'))).resolves.toMatchObject({ release: null });
    expect(readFileSync(join(home, '.config', 'systemd', 'user', 'dev.maws.mawsd.e2e-4.service'), 'utf8')).toContain(`ExecStart=${program.runtime} `);
    expect(existsSync(current())).toBe(false);
  });

  it('is not available on a platform with neither manager', async () => {
    await expect(installDaemon({ profileDir: join(home, 'p'), label: 'dev.maws.mawsd.e2e-1', program: PROGRAM }, deps('win32'))).rejects.toMatchObject({ code: 2 });
    expect(existsSync(join(home, 'p'))).toBe(false);
  });
});

describe('install --delegation-id', () => {
  it('refuses a malformed id before anything is written', async () => {
    const profileDir = linuxProfile();
    for (const id of ['0123', 'G123456789abcdef0123456789abcdef', '0123456789ABCDEF0123456789ABCDEF']) {
      await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram(), delegationId: id }, deps('linux'))).rejects.toThrow(/delegation id/);
    }
    expect(existsSync(profileDir)).toBe(false);
    expect(managers.calls).toEqual([]);
  });

  it('mints a 55-character ref with the delegation’s prefix before the unit’s first start, once', async () => {
    const profileDir = linuxProfile();
    let atFirstStart: unknown = undefined;
    const run = managers.run;
    const watching = { ...deps('linux'), run: (command: string, args: readonly string[]) => {
      if (args.includes('enable')) atFirstStart = readMachineRef(profileDir);
      return run(command, args);
    } };
    const installed = await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram(), delegationId: DELEGATION }, watching);
    const ref = readMachineRef(profileDir);
    expect(ref).toHaveLength(55);
    expect(ref!.startsWith(`${DELEGATION}_`)).toBe(true);
    expect(MachineRefSchema.safeParse(ref).success).toBe(true);
    expect(installed.ref).toBe(ref);
    expect(atFirstStart).toBe(ref);
    expect(lstatSync(join(profileDir, 'machine.json')).mode & 0o777).toBe(0o600);

    const again = await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram(), delegationId: 'fedcba9876543210fedcba9876543210' }, deps('linux'));
    expect(again.ref).toBe(ref); // an existing ref is never rewritten
    expect(readMachineRef(profileDir)).toBe(ref);
    expect(installed.ignoredDelegationId).toBeNull();
    expect(again.ignoredDelegationId).toBe('fedcba9876543210fedcba9876543210'); // O14 residue 9: said, not silent
    const same = await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram(), delegationId: DELEGATION }, deps('linux'));
    expect(same.ignoredDelegationId).toBeNull(); // the existing ref is already this delegation's
  });

  it('names an existing unprefixed identity\'s id as ignored too, and an install without the flag ignores nothing', async () => {
    const profileDir = linuxProfile();
    const plain = readOrMintMachineRef(profileDir);
    const installed = await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram(), delegationId: DELEGATION }, deps('linux'));
    expect(installed).toMatchObject({ ref: plain, ignoredDelegationId: DELEGATION });
    expect((await installDaemon({ profileDir, label: 'dev.maws.mawsd', program: linuxProgram() }, deps('linux'))).ignoredDelegationId).toBeNull();
  });
});

describe('the canonical unit runs a packaged build only (residue 21)', () => {
  it('on macOS, refuses an entry outside an app.asar under the default label, before writing anything', async () => {
    const profileDir = darwinProfile();
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: CHECKOUT }, deps('darwin'))).rejects.toThrow(`${CHECKOUT.entry} is not inside a packaged app's app.asar`);
    expect(existsSync(profileDir)).toBe(false);
    expect(managers.calls).toEqual([]);
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'))).resolves.toMatchObject({ change: 'loaded' });
  });

  it('on Linux, refuses a program that is not a pack, before writing anything', async () => {
    const profileDir = linuxProfile();
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: CHECKOUT }, deps('linux'))).rejects.toThrow(`${CHECKOUT.entry} is not a mawsd release (pnpm mawsd:pack makes one)`);
    const named = { runtime: join(current(), 'runtime/bin/node'), entry: join(current(), 'out/main/mawsd.js'), electron: false }; // current/ with nothing installed there
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: named }, deps('linux'))).rejects.toThrow('is not a mawsd release');
    const bare = packProgram(fakePack(join(home, 'mac-dist'), 'ffffffff', { runtime: false })); // a pack made on a Mac carries no runtime
    await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd', program: bare }, deps('linux'))).rejects.toThrow('has no runtime/bin/node');
    expect(existsSync(profileDir)).toBe(false);
    expect(existsSync(current())).toBe(false);
    expect(managers.calls).toEqual([]);
  });

  it('lets any other label run an unpackaged build', async () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const profileDir = join(home, `scratch-${platform}`);
      await expect(installDaemon({ profileDir, label: 'dev.maws.mawsd.e2e-3', program: CHECKOUT }, deps(platform))).resolves.toMatchObject({ change: 'loaded' });
    }
  });
});

// Board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A27 and M1): `--if-newer` compares the
// pack with the installed release under a lock on the machine and refuses what it cannot order or would downgrade;
// `--unprivileged` never starts sudo.
describe('install --if-newer, under the install lock', () => {
  const releasesDir = () => join(home, '.local/share/maws/mawsd/releases');
  const LOCK = () => join(home, '.local/share/maws/mawsd/install.lock');
  // packs of one committer second: nothing may order them by time
  const at = (commit: string, identity?: FakeIdentity, content?: string) => packProgram(fakePack(join(home, 'packs', commit, content ?? ''), commit, { identity, ...(content !== undefined && { content }) }));
  const install = (program: ReturnType<typeof at>, extra: { ifNewer?: boolean; unprivileged?: boolean } = { ifNewer: true }) => installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program, ...extra }, deps('linux'));
  const refused = (reason: string) => expect.objectContaining({ name: 'InstallRefusal', reason });

  it('two master builds of one second: the higher count replaces the lower, the lower over the higher is refused newer and changes nothing', async () => {
    await expect(install(at('aaaaaaaa', { order: 1 }))).resolves.toMatchObject({ release: { release: '0.0.0-aaaaaaaa', previous: null, flipped: true } });
    await expect(install(at('bbbbbbbb', { order: 2 }))).resolves.toMatchObject({ release: { release: '0.0.0-bbbbbbbb', previous: '0.0.0-aaaaaaaa', flipped: true } });
    managers.calls.length = 0;
    await expect(install(at('cccccccc', { order: 1 }))).rejects.toEqual(refused('newer'));
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');
    expect(readdirSync(releasesDir()).sort()).toEqual(['0.0.0-aaaaaaaa', '0.0.0-bbbbbbbb']); // nothing copied
    expect(managers.calls).toEqual([]); // and no unit touched
  });

  it('the same full commit changes nothing, whatever the content or the orders, and makes sure the unit runs', async () => {
    await install(at('aaaaaaaa', { order: 1 }, '0f0f0f0f'));
    managers.active.delete('mawsd.service');
    managers.calls.length = 0;
    await expect(install(at('aaaaaaaa', { order: null }, '1e1e1e1e'))).resolves.toMatchObject({ release: { release: '0.0.0-aaaaaaaa-0f0f0f0f', previous: '0.0.0-aaaaaaaa-0f0f0f0f', flipped: false } });
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa-0f0f0f0f');
    expect(readdirSync(releasesDir())).toEqual(['0.0.0-aaaaaaaa-0f0f0f0f']);
    expect(managers.changes()).toEqual(['systemctl --user enable --now mawsd.service']);
  });

  it('the same full commit over a running unit restarts it: an interrupted flip left the daemon on the release before', async () => {
    await install(at('aaaaaaaa', { order: 1 }));
    expect(managers.active.has('mawsd.service')).toBe(true);
    managers.calls.length = 0;
    await expect(install(at('aaaaaaaa', { order: 1 }))).resolves.toMatchObject({ change: 'updated', release: { release: '0.0.0-aaaaaaaa', flipped: false } });
    expect(managers.changes()).toEqual(['systemctl --user restart mawsd.service']);
  });

  it('the same full commit over a unit that runs but is disabled re-enables it and restarts it: enabling starts no fresh process', async () => {
    await install(at('aaaaaaaa', { order: 1 }));
    managers.enabled.delete('mawsd.service'); // still active: the daemon an interrupted flip left on the release before
    managers.calls.length = 0;
    await expect(install(at('aaaaaaaa', { order: 1 }))).resolves.toMatchObject({ change: 'updated', release: { flipped: false } });
    expect(managers.changes()).toEqual(['systemctl --user enable --now mawsd.service', 'systemctl --user restart mawsd.service']);
    // one that did not run is started by the apply, fresh, and not restarted after
    managers.active.delete('mawsd.service');
    managers.calls.length = 0;
    await install(at('aaaaaaaa', { order: 1 }));
    expect(managers.changes()).toEqual(['systemctl --user enable --now mawsd.service']);
  });

  it('restarts once: an apply that restarted the daemon itself is not followed by another restart, whatever it names its change', async () => {
    const first = await install(at('aaaaaaaa', { order: 1 }));
    rmSync(first.unit.file); // its file gone while the daemon still runs: the apply writes it, calls it loaded, and restarts
    managers.calls.length = 0;
    await expect(install(at('bbbbbbbb', { order: 2 }))).resolves.toMatchObject({ release: { flipped: true } });
    expect(managers.changes().filter((call) => call.includes('restart'))).toEqual(['systemctl --user restart mawsd.service']);
  });

  it('an unordered pack over an ordered release, and two commits with one count, are refused incomparable', async () => {
    await install(at('aaaaaaaa', { order: 5 }));
    await expect(install(at('bbbbbbbb', { order: null }))).rejects.toEqual(refused('incomparable'));
    await expect(install(at('cccccccc', { order: 5 }))).rejects.toEqual(refused('incomparable'));
    await expect(install(at('dddddddd'))).rejects.toEqual(refused('incomparable')); // a pack with no identity at all
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');
  });

  it('what is installed, in three states: none installs; a release of the pin’s pack script, or a package.json that does not parse, is refused unknown-release and left as it is', async () => {
    await expect(install(at('aaaaaaaa', { order: 3 }))).resolves.toMatchObject({ release: { previous: null, flipped: true } });
    // the package.json `pnpm mawsd:pack` wrote at the pin (scripts/mawsd-pack.mjs blob 6cee6e2098b148831ffb21a787746959005ab62c
    // at master 5fc131cb7, line 276), copied literally: { release, commit, platform, arch, node } and no identity
    const pinned = '{\n  "name": "maws-mawsd",\n  "version": "0.0.0",\n  "private": true,\n  "main": "out/main/mawsd.js",\n  "mawsd": {\n    "release": "0.0.0-aaaaaaaa",\n    "commit": "aaaaaaaa",\n    "platform": "linux",\n    "arch": "x64",\n    "node": "24.21.0"\n  }\n}\n';
    const installedJson = join(releasesDir(), '0.0.0-aaaaaaaa', 'package.json');
    writeFileSync(installedJson, pinned);
    await expect(install(at('bbbbbbbb', { order: 4 }))).rejects.toEqual(refused('unknown-release'));
    await expect(install(at('aaaaaaaa', { order: 3 }, '0f0f0f0f'))).rejects.toEqual(refused('unknown-release')); // its commit can't be read either
    expect(readFileSync(installedJson, 'utf8')).toBe(pinned);
    writeFileSync(installedJson, '{ "mawsd": ');
    await expect(install(at('bbbbbbbb', { order: 4 }))).rejects.toEqual(refused('unknown-release'));
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');
    expect(readdirSync(releasesDir())).toEqual(['0.0.0-aaaaaaaa']);
  });

  it('a current that exists but is no release pointer, a file or a directory, is unknown, and the pointer, the releases and the profile are left as they are', async () => {
    const root = join(home, '.local/share/maws/mawsd');
    const pointer = join(root, 'current');
    mkdirSync(join(root, 'releases', 'kept'), { recursive: true });
    writeFileSync(pointer, 'not a link\n');
    await expect(install(at('aaaaaaaa', { order: 1 }))).rejects.toEqual(refused('unknown-release'));
    expect(readFileSync(pointer, 'utf8')).toBe('not a link\n');
    rmSync(pointer);
    mkdirSync(join(pointer, 'out'), { recursive: true });
    writeFileSync(join(pointer, 'package.json'), JSON.stringify({ mawsd: { sha: 'a'.repeat(40), order: 1 } })); // an identity, but not through a link
    await expect(install(at('bbbbbbbb', { order: 2 }))).rejects.toEqual(refused('unknown-release'));
    expect(lstatSync(pointer).isDirectory()).toBe(true);
    expect(readdirSync(pointer).sort()).toEqual(['out', 'package.json']);
    expect(readdirSync(releasesDir())).toEqual(['kept']);
    expect(existsSync(linuxProfile())).toBe(false);
    expect(managers.calls).toEqual([]);
  });

  it('a release with the pack’s own full commit and no order is the same', async () => {
    await install(at('aaaaaaaa', { order: null }));
    await expect(install(at('aaaaaaaa', { order: 9 }, '0f0f0f0f'))).resolves.toMatchObject({ release: { release: '0.0.0-aaaaaaaa', flipped: false } });
  });

  it('without --if-newer an install replaces as it always has, a downgrade included, under the same lock', async () => {
    await install(at('bbbbbbbb', { order: 2 }));
    await expect(install(at('aaaaaaaa', { order: 1 }), {})).resolves.toMatchObject({ release: { release: '0.0.0-aaaaaaaa', flipped: true } });
    expect(memory.events).toEqual([`take ${LOCK()}`, `release ${LOCK()}`, `take ${LOCK()}`, `release ${LOCK()}`]);
  });

  it('the lock is Linux’s pack install’s alone: a Mac’s install and a scratch label’s take none', async () => {
    await installDaemon({ profileDir: darwinProfile(), label: 'dev.maws.mawsd', program: PROGRAM }, deps('darwin'));
    await installDaemon({ profileDir: join(home, 'scratch'), label: 'dev.maws.mawsd.e2e-4', program: linuxProgram() }, deps('linux'));
    expect(memory.events).toEqual([]);
    await installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program: linuxProgram() }, deps('linux')); // unflagged
    expect(memory.events).toEqual([`take ${LOCK()}`, `release ${LOCK()}`]);
  });

  // board ticket 934: the app's install over SSH lives on when its channel closes, so its wait for the lock is bounded
  it('--if-newer waits 120 s for the lock and is then refused busy, changing nothing; an unflagged install waits as it did', async () => {
    const asked: Array<{ timeoutMs?: number } | undefined> = [];
    const held: FileLock = async (path, _waiting, options) => {
      asked.push(options);
      if (options?.timeoutMs !== undefined) throw new LockTimeout(path, options.timeoutMs);
      return () => undefined;
    };
    const busy = { ...deps('linux'), lock: held };
    await expect(installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program: at('aaaaaaaa', { order: 1 }), ifNewer: true }, busy)).rejects.toEqual(refused('busy'));
    expect(existsSync(current())).toBe(false);
    expect(managers.calls).toEqual([]);
    await installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program: at('aaaaaaaa', { order: 1 }) }, busy);
    expect(asked).toEqual([{ timeoutMs: 120_000 }, {}]);
  });

  it('a refused install and a failed activation each release the lock, after the rollback', async () => {
    await install(at('bbbbbbbb', { order: 2 }));
    await expect(install(at('aaaaaaaa', { order: 1 }))).rejects.toEqual(refused('newer'));
    managers.script('systemctl --user restart mawsd.service', { status: 1, stderr: 'Job for mawsd.service failed.' });
    await expect(install(at('cccccccc', { order: 3 }))).rejects.toThrow('Job for mawsd.service failed.');
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');
    expect(memory.events.filter((event) => event.startsWith('take')).length).toBe(3);
    expect(memory.events.at(-1)).toBe(`release ${LOCK()}`);
  });

  it('two installs started together: the second waits, compares after the first finished, and current names one whole release, never the older', async () => {
    const older = at('aaaaaaaa', { order: 1 });
    const newer = at('bbbbbbbb', { order: 2 });
    const [first, second] = await Promise.allSettled([install(newer), install(older)]);
    expect(first).toMatchObject({ status: 'fulfilled' });
    expect(second).toMatchObject({ status: 'rejected', reason: refused('newer') });
    expect(memory.events).toEqual([`take ${LOCK()}`, `wait ${LOCK()}`, `release ${LOCK()}`, `take ${LOCK()}`, `release ${LOCK()}`]);
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');

    rmSync(join(home, '.local'), { recursive: true, force: true });
    await Promise.all([install(older), install(newer)]); // the other order: the newer replaces the older once it holds the lock
    expect(readlinkSync(current())).toBe('releases/0.0.0-bbbbbbbb');
    expect(readdirSync(releasesDir()).sort()).toEqual(['0.0.0-aaaaaaaa', '0.0.0-bbbbbbbb']);
    expect(existsSync(join(releasesDir(), '0.0.0-bbbbbbbb', 'out', 'main', 'mawsd.js'))).toBe(true);
  });

  // board ticket 934 (A20): what the Mac checked over SSH is stale under the lock; the unit is established again there, by
  // the probe's own rule and script (src/shared/daemon/unit-profile.ts), before current, the wrappers or the unit change
  it('the unit is established again under the lock, by the probe’s rule: anything not established is refused other-profile, changing nothing', async () => {
    await install(at('aaaaaaaa', { order: 1 }));
    const own = linuxProfile();
    const loaded = (environment: string, ...more: string[]) => ['user_manager=yes', 'unit_load=loaded', `unit_environment=${environment}`, ...more, ''].join('\n');
    const refusedWith = [
      loaded('MAWS_USER_DATA=/srv/elsewhere'), // an install since pointed the unit elsewhere
      loaded(`MAWS_USER_DATA=${own} MAWS_USER_DATA=/srv/elsewhere`), // a drop-in's assignment, after the unit's: the last rules
      loaded(`MAWS_USER_DATA=${own}`, 'unit_unreadable=drop-in /home/u/.config/systemd/user/mawsd.service.d/zz.conf;'),
      loaded(`MAWS_USER_DATA=${own}`, 'unit_unreadable=NeedDaemonReload yes (its files changed since they were loaded)'),
      loaded(`MAWS_USER_DATA=${own}`, 'unit_running_profile=/srv/running'), // the daemon still runs another profile
      loaded('OTHER=1'), // none assigned: its ExecStart may name its own
      ['user_manager=yes', 'unit_load=masked', 'unit_unreadable=LoadState masked', ''].join('\n'), // loaded from elsewhere, or not at all
    ];
    for (const lines of refusedWith) {
      managers.unitLines = lines;
      managers.calls.length = 0;
      await expect(install(at('bbbbbbbb', { order: 2 })), lines).rejects.toEqual(refused('other-profile'));
      expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');
      expect(managers.calls.map((call) => call.split(' ')[0])).toEqual(['sh']); // read, and nothing else touched
    }
    // the script not running is nothing established either
    managers.script('sh -c', { status: 2, stderr: 'sh: syntax error' });
    await expect(install(at('bbbbbbbb', { order: 2 }))).rejects.toEqual(refused('other-profile'));
    // its own profile's, configured and running, and no unit at all, pass
    managers.unitLines = loaded(`MAWS_USER_DATA=${own}/`, `unit_running_profile=${own}`);
    await expect(install(at('bbbbbbbb', { order: 2 }))).resolves.toMatchObject({ release: { release: '0.0.0-bbbbbbbb', flipped: true } });
    managers.unitLines = ['user_manager=yes', 'unit_load=not-found', ''].join('\n');
    await expect(install(at('cccccccc', { order: 3 }))).resolves.toMatchObject({ release: { release: '0.0.0-cccccccc', flipped: true } });
  });

  it('a user manager that does not answer under the lock is refused no-user-manager (exit 2), changing nothing', async () => {
    await install(at('aaaaaaaa', { order: 1 }));
    const wrapper = readFileSync(wrapperPath(linuxProfile()), 'utf8');
    managers.userManager = false; // the script's show-environment fails: it prints no user_manager line
    managers.calls.length = 0;
    await expect(install(at('bbbbbbbb', { order: 2 }))).rejects.toMatchObject({ name: 'UnitError', code: 2, message: expect.stringContaining('no user manager') });
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');
    expect(readFileSync(wrapperPath(linuxProfile()), 'utf8')).toBe(wrapper);
    expect(managers.calls.map((call) => call.split(' ')[0])).toEqual(['sh']); // read, and nothing else touched
  });

  it('runs the probe’s own unit script on the machine: the manager’s merged environment, read as the probe reads it', async () => {
    const bin = join(home, 'stub-bin');
    mkdirSync(bin);
    const environment = { value: '' };
    const systemctl = () =>
      writeFileSync(
        join(bin, 'systemctl'),
        ['#!/bin/sh', 'case "$*" in', '  "--user show-environment") exit 0 ;;', '  "--user show mawsd.service -p LoadState --value") echo loaded ;;', `  "--user show mawsd.service -p Environment --value") echo '${environment.value}' ;;`, '  "--user show mawsd.service -p NeedDaemonReload --value") echo no ;;', '  "--user show mawsd.service -p MainPID --value") echo 0 ;;', '  "--user show mawsd.service -p "*) echo ;;', '  *) exit 1 ;;', 'esac', ''].join('\n'),
        { mode: 0o755 },
      );
    const runner: InstallDeps['run'] = (command, args, options) => {
      if (command !== 'sh') return managers.run(command, args, options);
      const ran = spawnSync('sh', args, { encoding: 'utf8', env: { HOME: home, PATH: `${bin}:/usr/bin:/bin` } });
      return { status: ran.status, stdout: ran.stdout, stderr: ran.stderr };
    };
    const real = { ...deps('linux'), run: runner };
    environment.value = `MAWS_USER_DATA=${linuxProfile()} "MAWS_USER_DATA=/srv/else where"`;
    systemctl();
    await expect(installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program: at('aaaaaaaa', { order: 1 }), ifNewer: true }, real)).rejects.toEqual(refused('other-profile'));
    environment.value = `MAWS_USER_DATA=${linuxProfile()}`;
    systemctl();
    await expect(installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program: at('aaaaaaaa', { order: 1 }), ifNewer: true }, real)).resolves.toMatchObject({ release: { flipped: true } });
    writeFileSync(join(bin, 'systemctl'), '#!/bin/sh\necho "Failed to connect to bus" >&2\nexit 1\n', { mode: 0o755 }); // no user manager reached
    await expect(installDaemon({ profileDir: linuxProfile(), label: 'dev.maws.mawsd', program: at('bbbbbbbb', { order: 2 }), ifNewer: true }, real)).rejects.toMatchObject({ name: 'UnitError', code: 2 });
    expect(readlinkSync(current())).toBe('releases/0.0.0-aaaaaaaa');
  });

  it('--unprivileged starts no sudo where sudo -n would succeed, and a lingering it cannot enable answers linger with the user', async () => {
    managers.lingerNeedsSudo = true; // sudoAllowed: sudo -n would work here
    const failed = install(at('aaaaaaaa', { order: 1 }), { ifNewer: true, unprivileged: true });
    await expect(failed).rejects.toBeInstanceOf(LingerError);
    await expect(failed).rejects.toMatchObject({ user: 'u' });
    expect(managers.calls.filter((call) => call.startsWith('sudo'))).toEqual([]);
    expect(managers.linger).toBe(false);
    // nothing new runs after the rollback (board 934): lingering is asked before the unit starts, and current is gone
    expect(managers.active.has('mawsd.service')).toBe(false);
    expect(existsSync(current())).toBe(false);
    // the plain install keeps its sudo -n fallback, and answers the same reason when that fails too
    managers.sudoAllowed = false;
    await expect(install(at('aaaaaaaa', { order: 1 }), {})).rejects.toBeInstanceOf(LingerError);
    expect(managers.calls.filter((call) => call.startsWith('sudo'))).toEqual(['sudo -n loginctl enable-linger u']);
  });
});
