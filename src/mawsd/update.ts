// The last look of an update asked for on another Mac (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-
// design.md, "Update"), made on the machine by the installer that came with the release: under the install lock, first of
// all and again directly before the flip, since the lock and the copy each take their time. It asks the machine's own files
// and its service manager, and no mawsd: one that hangs is updated too.
//
// Which build runs is told by the release whose runtime the service's main process has open. `current` may name another
// one: an update killed between the flip and the restart leaves the older one running, and the next completes it.
import { readFileSync, readlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import { DAEMON_FILES } from '@shared/daemon/files';
import { UPDATE_LASTS_MS, type Confirmed } from '@shared/daemon/confirmed';
import { IDENTITY_FILE, readMachineRef } from '@shared/machine/identity-file';
import { keyOnDisk } from '../endpoint/presence';
import { currentRelease, installedBuild, realOr, releaseIdentity, releasesRoot } from './release';
import { InstallRefusal } from './refusal';
import { mainPid } from './units/systemd';
import { must, readIfPresent, UnitError, type Unit, type UnitDeps } from './units/unit';

/** `runs`: the build asked for runs already; `lies`: it is the current one and doesn't run; `differs`: what was confirmed is there. */
export type Stands = 'runs' | 'lies' | 'differs';

export interface LookDeps extends Pick<UnitDeps, 'run' | 'home'> {
  now?(): number;
  exeOf?(pid: number): string | null;
  uptime?(): number | null;
}

/** Seconds this machine has run, asleep too, whatever its clock is set to. */
const procUptime = (): number | null => {
  try {
    return Number.parseFloat(readFileSync('/proc/uptime', 'utf8'));
  } catch {
    return null;
  }
};

const procExe = (pid: number): string | null => {
  try {
    return readlinkSync(join('/proc', String(pid), 'exe')).replace(/ \(deleted\)$/, '');
  } catch {
    return null;
  }
};

/** The release the unit's main process runs from; null: it has none; `elsewhere`: from none of ours. */
export function runningRelease(unit: Pick<Unit, 'name'>, { run, home, exeOf = procExe }: LookDeps): string | null | 'elsewhere' {
  const pid = mainPid(run, unit.name);
  if (pid === null) throw new UnitError(`systemctl --user names no main process of ${unit.name}, nor says that it has none`);
  if (pid === 0) return null;
  const releases = join(releasesRoot(home), 'releases');
  const exe = exeOf(pid);
  // the kernel names the real path, where a home may be reached through a link
  const under = [releases, realOr(releases)].map((dir) => `${dir}${sep}`).find((dir) => exe?.startsWith(dir));
  return under === undefined ? 'elsewhere' : exe!.slice(under.length).split(sep)[0]!;
}

const changed = (what: 'ref' | 'key' | 'build', why: string, there: string | null = null) => new InstallRefusal('changed', `--update: ${why}; nothing was changed`, { what, there });

/**
 * A look at the machine against what was confirmed, as often as it is asked. Its ten minutes began at `since`, by the
 * machine's own running, which each look reads anew: one that can't be read, or is less, is no word that there is time left.
 * Without `since` they begin now.
 */
export function lastLook(confirmed: Confirmed, profileDir: string, unit: Unit, deps: LookDeps, since?: number): () => Stands {
  const now = deps.now ?? Date.now;
  const [began, ticked] = [now(), performance.now()]; // the clock may be set, and the ticks stand still while a machine sleeps
  const spent = (): number => {
    if (since === undefined) return Math.max(now() - began, performance.now() - ticked);
    const up = (deps.uptime ?? procUptime)();
    return up !== null && up >= since ? (up - since) * 1_000 : Infinity;
  };
  return () => {
    let ref: string | null = null;
    try {
      ref = readMachineRef(profileDir);
    } catch {
      // one that can't be read is not the one that was confirmed
    }
    if (ref !== confirmed.ref) throw changed('ref', `${join(profileDir, IDENTITY_FILE)} names another machine`);
    if (keyOnDisk(join(profileDir, DAEMON_FILES.dir, DAEMON_FILES.endpoint)) !== confirmed.key) throw changed('key', 'the machine has another key');
    const runs = runningRelease(unit, deps);
    const shaOf = (release: string) => releaseIdentity(join(releasesRoot(deps.home), 'releases', release))?.sha;
    if (runs !== null && shaOf(runs) === confirmed.asked) return 'runs';
    if (runs !== null && runs !== confirmed.ran) throw changed('build', `${runs === 'elsewhere' ? 'something else' : `the release ${runs}`} runs`, runs);
    const installed = installedBuild(deps.home);
    const lies = installed.state === 'identified' && installed.identity.sha === confirmed.asked;
    const current = currentRelease(deps.home);
    if (runs === null && !lies && current !== confirmed.ran) throw changed('build', `the current release is ${current ?? 'none'}`, current);
    if (spent() > UPDATE_LASTS_MS) throw new InstallRefusal('late', '--update: it began too long ago, or how long ago can’t be told; nothing was changed');
    return lies ? 'lies' : 'differs';
  };
}

/**
 * A unit file an install wrote and was killed before the manager read it: every later one would be refused, since what the
 * manager holds isn't what lies there. Read again where the file is one this program writes for this very profile; what the
 * manager makes of it is judged afterwards as ever.
 */
export function reloadOwn(unit: Unit, rendered: string, { run }: LookDeps): void {
  if (run('systemctl', ['--user', 'show', unit.name, '-p', 'NeedDaemonReload', '--value']).stdout.trim() !== 'yes') return;
  const lines = (text: string, start: string) => text.split('\n').filter((line) => line.startsWith(start));
  const [environment] = lines(rendered, 'Environment=');
  const runs = lines(rendered, 'ExecStart=')[0]!.split(' run --unit ')[1]!;
  const there = readIfPresent(unit.file);
  if (there === null || lines(there, 'Environment=').join() !== environment || !lines(there, 'ExecStart=').every((line) => line.endsWith(` run --unit ${runs}`)) || lines(there, 'ExecStart=').length !== 1) return;
  must(run, 'systemctl', ['--user', 'daemon-reload']);
}
