// The systemd user unit (P5 O2 M6; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, Interfaces "The systemd user unit"):
// its exact text for a profile, a label and a program, and what `apply`, `remove` and `restart` ask of fake `systemctl
// --user`, `loginctl` and `sudo -n` in a scratch home. Nothing here reaches the machine's systemd.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeManagers } from '../../../test/support/fake-units';
import { systemdUnit, systemdUnitText } from './systemd';
import type { UnitSpec } from './unit';

const SPEC: UnitSpec = {
  label: 'dev.maws.mawsd',
  profileDir: '/home/user/.config/MAWS',
  program: { runtime: '/home/user/.local/share/maws/mawsd/current/runtime/bin/node', entry: '/home/user/.local/share/maws/mawsd/current/out/main/mawsd.js', electron: false },
};

const UNIT = `[Unit]
Description=MAWS machine daemon (mawsd)

[Service]
ExecStart=/home/user/.local/share/maws/mawsd/current/runtime/bin/node --disable-sigusr1 /home/user/.local/share/maws/mawsd/current/out/main/mawsd.js run --unit --dir /home/user/.config/MAWS/mawsd
Environment=MAWS_USER_DATA=/home/user/.config/MAWS
Restart=on-failure
RestartSec=2
KillMode=process

[Install]
WantedBy=default.target
`;

describe('the systemd user unit’s text', () => {
  it('is exactly the Interfaces block for a profile, a label and a program', () => {
    expect(systemdUnitText(SPEC)).toBe(UNIT);
  });

  it('quotes a path with a space and escapes what systemd would expand', () => {
    const text = systemdUnitText({ ...SPEC, profileDir: '/home/u/My Profile 100%', program: { runtime: '/opt/n"ode', entry: '/opt/$x/mawsd.js', electron: false } });
    expect(text).toContain('ExecStart="/opt/n\\"ode" --disable-sigusr1 /opt/$$x/mawsd.js run --unit --dir "/home/u/My Profile 100%%/mawsd"\n');
    expect(text).toContain('Environment="MAWS_USER_DATA=/home/u/My Profile 100%%"\n');
  });
});

describe('the systemd user unit through fake managers', () => {
  let home: string;
  let managers: FakeManagers;
  const deps = (env: NodeJS.ProcessEnv = {}) => ({ run: managers.run, home, env, uid: 1000, user: 'user', sleep: async () => {} });
  const unitPath = (name = 'mawsd.service') => join(home, '.config', 'systemd', 'user', name);

  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), 'maws-sd-'));
    managers = new FakeManagers();
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  it('writes, enables lingering, reloads and enables with --now; a second apply changes nothing', async () => {
    const unit = systemdUnit(SPEC.label, deps());
    expect(unit.file).toBe(unitPath());
    await expect(unit.apply(systemdUnitText(SPEC))).resolves.toEqual({ change: 'loaded', fresh: true });
    expect(readFileSync(unitPath(), 'utf8')).toBe(UNIT);
    // lingering before anything starts (board 934): a refusal of it leaves no new daemon running
    expect(managers.calls).toEqual([
      'systemctl --user show-environment',
      'systemctl --user is-enabled mawsd.service',
      'systemctl --user is-active mawsd.service',
      'loginctl show-user user --property=Linger --value',
      'loginctl enable-linger user',
      'systemctl --user daemon-reload',
      'systemctl --user enable --now mawsd.service',
    ]);
    expect(unit.state()).toEqual({ installed: true, loaded: true });

    managers.calls.length = 0;
    await expect(unit.apply(systemdUnitText(SPEC))).resolves.toEqual({ change: 'unchanged', fresh: false });
    expect(managers.changes()).toEqual([]);
  });

  it('rewrites a stale program path and restarts the daemon', async () => {
    const unit = systemdUnit(SPEC.label, deps());
    await unit.apply(systemdUnitText({ ...SPEC, program: { runtime: '/old/node', entry: '/old/mawsd.js', electron: false } }));
    managers.calls.length = 0;
    await expect(unit.apply(systemdUnitText(SPEC))).resolves.toEqual({ change: 'updated', fresh: true });
    expect(readFileSync(unitPath(), 'utf8')).toBe(UNIT);
    expect(managers.changes()).toEqual(['systemctl --user daemon-reload', 'systemctl --user restart mawsd.service']);
  });

  it('a failed restart puts the old file back and reloads it, so the retry completes the update', async () => {
    const old = systemdUnitText({ ...SPEC, program: { runtime: '/old/node', entry: '/old/mawsd.js', electron: false } });
    const unit = systemdUnit(SPEC.label, deps());
    await unit.apply(old);
    managers.calls.length = 0;
    managers.script('systemctl --user restart', { status: 1, stderr: 'Job for mawsd.service failed' });
    await expect(unit.apply(systemdUnitText(SPEC))).rejects.toThrow(/Job for mawsd.service failed/);
    expect(readFileSync(unitPath(), 'utf8')).toBe(old);
    expect(managers.changes()).toEqual(['systemctl --user daemon-reload', 'systemctl --user restart mawsd.service', 'systemctl --user daemon-reload']);

    managers.calls.length = 0;
    await expect(unit.apply(systemdUnitText(SPEC))).resolves.toMatchObject({ change: 'updated' });
    expect(readFileSync(unitPath(), 'utf8')).toBe(UNIT);
    expect(managers.changes()).toEqual(['systemctl --user daemon-reload', 'systemctl --user restart mawsd.service']);
  });

  // RW11 H5: what a client that failed leaves behind is asked of the manager, and only its own word is taken
  describe('a restart whose client fails', () => {
    const RESTART = 'systemctl --user restart mawsd.service';
    const JOB = 'systemctl --user show mawsd.service -p Job --value';
    const restarts = async (status: number | null) => {
      const unit = systemdUnit(SPEC.label, deps());
      await unit.apply(systemdUnitText(SPEC));
      managers.script(RESTART, { status, stderr: 'said' });
      return () => unit.restart();
    };
    it.each([
      ['fails', { status: 1, stderr: 'Failed to connect to bus' }],
      ['is ended', { status: null }],
      ['can’t be read', { status: 0, stdout: 'n/a\n' }],
    ])('is under way as far as anybody knows where the look for its job %s', async (_, job) => {
      for (const status of [1, null]) {
        const restart = await restarts(status);
        managers.script(JOB, job);
        expect(restart).toThrow(expect.objectContaining({ name: 'UnderWayError', message: expect.stringMatching(/couldn’t be told|could not be told/) }));
      }
    });
    it.each([['nothing', ''], ['0', '0\n']])('has failed where the manager says %s of a job and the process is the one of before', async (_, stdout) => {
      for (const status of [1, null]) {
        const restart = await restarts(status);
        managers.script(JOB, { status: 0, stdout });
        expect(restart).toThrow(expect.objectContaining({ name: 'UnitError' }));
      }
    });
  });

  it('enables lingering through sudo -n when the plain call is refused, and fails when neither may', async () => {
    managers.lingerNeedsSudo = true;
    const unit = systemdUnit(SPEC.label, deps());
    await unit.apply(systemdUnitText(SPEC));
    expect(managers.changes().slice(0, 2)).toEqual(['loginctl enable-linger user', 'sudo -n loginctl enable-linger user']);
    expect(managers.linger).toBe(true);

    managers.linger = false;
    managers.sudoAllowed = false;
    await expect(unit.apply(systemdUnitText(SPEC))).rejects.toThrow(/lingering .* stops at logout/);
  });

  it('a lingering it cannot enable starts nothing: a first unit is not left behind, a changed one is put back and not restarted', async () => {
    managers.lingerNeedsSudo = true;
    managers.sudoAllowed = false;
    const unit = systemdUnit(SPEC.label, deps());
    await expect(unit.apply(systemdUnitText(SPEC))).rejects.toThrow(/lingering .* stops at logout/);
    expect(managers.active.has('mawsd.service')).toBe(false);
    expect(existsSync(unitPath())).toBe(false);
    expect(managers.changes().filter((call) => call.startsWith('systemctl'))).not.toContainEqual(expect.stringMatching(/enable|start|restart/));

    managers.sudoAllowed = true;
    const old = systemdUnitText({ ...SPEC, program: { runtime: '/old/node', entry: '/old/mawsd.js', electron: false } });
    await unit.apply(old);
    managers.linger = false;
    managers.sudoAllowed = false;
    managers.calls.length = 0;
    await expect(unit.apply(systemdUnitText(SPEC))).rejects.toThrow(/lingering .* stops at logout/);
    expect(readFileSync(unitPath(), 'utf8')).toBe(old);
    expect(managers.changes()).not.toContain('systemctl --user restart mawsd.service');
  });

  it('is not available where systemctl --user reaches no user manager, and writes nothing', async () => {
    managers.userManager = false;
    const unit = systemdUnit(SPEC.label, deps());
    await expect(unit.apply(systemdUnitText(SPEC))).rejects.toMatchObject({ code: 2, message: expect.stringMatching(/no user manager/) });
    expect(existsSync(unitPath())).toBe(false);
  });

  it('removes: disable --now, the file, a reload; lingering stays; a second remove does nothing', async () => {
    const unit = systemdUnit(SPEC.label, deps());
    await unit.apply(systemdUnitText(SPEC));
    managers.calls.length = 0;
    await expect(unit.remove()).resolves.toBe(true);
    expect(existsSync(unitPath())).toBe(false);
    expect(managers.changes()).toEqual(['systemctl --user disable --now mawsd.service', 'systemctl --user daemon-reload']);
    expect(managers.linger).toBe(true);
    managers.calls.length = 0;
    await expect(unit.remove()).resolves.toBe(false);
    expect(managers.changes()).toEqual([]);
  });
});
