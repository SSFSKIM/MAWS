// `mawsd`'s systemd user unit (P5 O2 M6, M8; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M6 "The units", M8
// "Surviving logout and restart", Interfaces "The systemd user unit"): `${XDG_CONFIG_HOME:-~/.config}/systemd/user/<unit>`,
// `mawsd.service` for the default label and `<label>.service` for any other. `KillMode=process`, so stopping or
// restarting the unit ends `mawsd` alone and the hosts and their sessions stay; `Restart=on-failure`, so 75 or a crash
// restarts it and 0 does not; lingering, so the user manager outlives the last logout. Every `systemctl --user`,
// `loginctl` and `sudo -n` call goes through the injected runner. Board ticket 934: `unprivileged` (`mawsd install
// --unprivileged`, the app's install over SSH) never tries `sudo -n` for lingering: an install on someone's server does
// not find out whether it has root there by trying.
//
// The program and runtime paths are the caller's: M8 installs a release directory and passes its `current` paths.
import { mkdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DAEMON_FILES } from '@shared/daemon/files';
import { configHome } from '@shared/daemon/profile';
import { memoryPoolFlags } from '@shared/host/launch-flags';
import { DEFAULT_LABEL, LingerError, must, readIfPresent, restoreFile, UnderWayError, UnitError, writeWhole, type Unit, type UnitDeps, type UnitSpec } from './unit';

// How long a restart is waited for: systemd gives one that hangs 90 s to stop, kills it, and gives the next as long to start.
const RESTARTS_MS = 200_000;

export function systemdUnitName(label: string): string {
  return label === DEFAULT_LABEL ? 'mawsd.service' : `${label}.service`;
}

// One word of a unit file: `%` and `$` doubled (systemd's specifiers and variables), and the word double-quoted, with
// its backslashes and quotes escaped, when it holds anything that would split or end it.
function word(value: string, expandsVariables: boolean): string {
  let text = value.replace(/%/g, '%%');
  if (expandsVariables) text = text.replace(/\$/g, '$$$$');
  return /[\s"'\\]/.test(text) ? `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : text;
}

export function systemdUnitText({ profileDir, program }: UnitSpec): string {
  // MAWS #1048: none for a release's pinned Node, which would refuse it; the runtime decides, not the platform
  const exec = [program.runtime, '--disable-sigusr1', ...memoryPoolFlags(program.electron), program.entry, 'run', '--unit', '--dir', join(profileDir, DAEMON_FILES.dir)];
  return [
    '[Unit]',
    'Description=MAWS machine daemon (mawsd)',
    '',
    '[Service]',
    `ExecStart=${exec.map((arg) => word(arg, true)).join(' ')}`,
    `Environment=${word(`MAWS_USER_DATA=${profileDir}`, false)}`,
    'Restart=on-failure',
    'RestartSec=2',
    'KillMode=process',
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n');
}

/** The unit's main process; 0: it has none; null: the manager didn't say. */
export function mainPid(run: UnitDeps['run'], name: string): number | null {
  const shown = run('systemctl', ['--user', 'show', name, '-p', 'MainPID', '--value']);
  const pid = shown.stdout.trim();
  return shown.status === 0 && /^\d+$/.test(pid) ? Number(pid) : null;
}

export function systemdUnit(label: string, deps: UnitDeps, { unprivileged = false }: { unprivileged?: boolean } = {}): Unit {
  const name = systemdUnitName(label);
  const file = join(configHome(deps.env, deps.home), 'systemd', 'user', name);
  const ctl = (...args: string[]) => deps.run('systemctl', ['--user', ...args]);
  const enabled = () => ctl('is-enabled', name).stdout.trim() === 'enabled';
  const active = () => ctl('is-active', name).stdout.trim() === 'active';
  // The client's end is not the job's: one that gave up, or was ended, leaves the manager at it. So where the client failed, the
  // manager is asked: what doesn't say that no job is left leaves it under way, and it has done it only where `done` sees that
  const moves = (args: string[], done: () => boolean) => {
    const ran = deps.run('systemctl', ['--user', ...args], { timeoutMs: RESTARTS_MS });
    if (ran.status === 0) return;
    const said = `systemctl --user ${args.join(' ')} failed (${ran.status ?? 'signal'}): ${(ran.stderr || ran.stdout).trim()}`;
    const shown = ctl('show', name, '-p', 'Job', '--value');
    const job = shown.stdout.trim();
    if (shown.status !== 0 || !/^\d*$/.test(job)) throw new UnderWayError(`${said}; whether ${name} is still being restarted could not be told`);
    if (Number(job) > 0) throw new UnderWayError(`${said}; ${name} is still being restarted`);
    if (!done()) throw new UnitError(said);
  };
  const restart = () => {
    const before = mainPid(deps.run, name);
    moves(['restart', name], () => {
      const now = mainPid(deps.run, name);
      return before !== null && now !== null && now > 0 && now !== before && active();
    });
  };
  const reachable = () => {
    const shown = ctl('show-environment');
    if (shown.status !== 0) throw new UnitError(`systemctl --user has no user manager here, so no unit is installed: ${(shown.stderr || shown.stdout).trim()}`, 2);
  };
  const linger = () => {
    const shown = deps.run('loginctl', ['show-user', deps.user, '--property=Linger', '--value']);
    if (shown.status === 0 && shown.stdout.trim() === 'yes') return;
    const plain = deps.run('loginctl', ['enable-linger', deps.user]);
    if (plain.status === 0) return;
    const last = unprivileged ? plain : deps.run('sudo', ['-n', 'loginctl', 'enable-linger', deps.user]);
    if (last.status !== 0) throw new LingerError(`lingering could not be enabled for ${deps.user}, so mawsd stops at logout: ${(last.stderr || last.stdout).trim()}`, deps.user);
  };
  return {
    label,
    name,
    file,
    render: systemdUnitText,
    state: () => ({ installed: readIfPresent(file) !== null, loaded: enabled() }),
    async apply(text) {
      reachable();
      const before = readIfPresent(file);
      const wasEnabled = enabled();
      const wasActive = active();
      const changed = before !== text;
      if (changed) {
        mkdirSync(dirname(file), { recursive: true });
        writeWhole(file, text); // its temporary name never ends in `.service`, so systemd never reads it
      }
      try {
        // checked at every apply, so a failure here is retried by the next; and before anything starts or restarts, so a
        // failure leaves no new daemon running (board ticket 934: the install's rollback of `current` then holds whole)
        linger();
        if (changed) must(deps.run, 'systemctl', ['--user', 'daemon-reload']);
        if (!wasEnabled || !wasActive) moves(['enable', '--now', name], () => enabled() && active());
        if (changed && wasActive) restart();
      } catch (error) {
        if (changed && !(error instanceof UnderWayError)) {
          // so a retry sees the change and completes it; the manager reloads the file as it was, best effort
          restoreFile(file, before);
          deps.run('systemctl', ['--user', 'daemon-reload']);
        }
        throw error;
      }
      // a daemon that was not active is started by `enable --now`, and a changed one that was is restarted; enabling one that
      // runs starts nothing
      const fresh = !wasActive || changed;
      if (changed) return { change: before === null || !wasActive ? 'loaded' : 'updated', fresh };
      return { change: wasEnabled && wasActive ? 'unchanged' : 'loaded', fresh };
    },
    async remove() {
      const present = readIfPresent(file) !== null;
      const wasEnabled = enabled();
      const wasActive = active();
      if (wasEnabled || wasActive) must(deps.run, 'systemctl', ['--user', 'disable', '--now', name]);
      if (present) {
        rmSync(file, { force: true });
        must(deps.run, 'systemctl', ['--user', 'daemon-reload']);
      }
      return present || wasEnabled || wasActive;
    },
    restart,
    running: () => active(),
    start() {
      moves(['start', name], active); // P5 O2 M7
    },
  };
}
