// `mawsd install` and `uninstall` (P5 O2 M6; docs/doperpowers/plans/2026-10-27-p5-o2-mawsd.md, M6 "The units",
// "install --delegation-id", "The wrapper"): the unit for any profile under any label, the LaunchAgent on macOS and the
// systemd user unit on Linux (units/), with its runners, home and paths injected, so a test drives fakes in a scratch
// home and the app (M7) and the Linux package (M8) call the same code with their own program.
//
// An install, in order: the delegation id checked; under the default label, the program checked to be a packaged build
// (residue 21: never a checkout; on Linux a pack, which M8 installs as the release directory's `current`, release.ts,
// and the unit runs `current`); the profile's `mawsd/` directory made private (a symlink, another
// owner or a wider mode refuses the install, writing no unit); with `--delegation-id`, the profile's machine ref minted
// with the delegation's id as its prefix when it has none (before the unit's first start, so the daemon reads it), and
// an existing ref without that prefix kept and the id reported as ignored (O14 residue 9: the CLI warns); the
// wrapper `<profile>/mawsd/bin/mawsd` and, for the default profile, its link `~/.local/bin/mawsd` (the project registry's
// M12: and `maws`'s, `<profile>/mawsd/bin/maws` and `~/.local/bin/maws`); then the unit applied
// (units/unit.ts's `apply`: written when changed, loaded, the daemon restarted when a loaded unit changed, or when
// `current` now names another release). On Linux the release is activated as one transition: a failure after `current`
// flipped (the wrapper, the unit, its restart) puts `current` back, as a failed unit transition puts its file back, so a
// retry sees the flip again and completes it, and what ran before is made sure to run (`runsAsked`); only once it is active
// are older releases pruned. Idempotent.
// An uninstall unloads the unit (which ends `mawsd`; the hosts and their sessions keep running, and the next app
// connects to the engine host in either shape), removes its file, the wrappers and the links that are ours.
//
// The label: `dev.maws.mawsd` (systemd: `mawsd.service`) for the default profile; any other profile, and every test,
// names its own, which the wrapper then carries for the commands run through it.
//
// Board ticket 934 (docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A27): an install that can change the
// Linux `current` release (a pack under the default label, flagged or not) holds `install.lock` beside the releases
// from its comparison to the end of its activation, the rollback of a failed one and the pruning included, so two
// installs at once (two Macs over SSH, `devenv/setup.sh`, a rollback by hand) take turns and the second compares with
// what the first left. No other install takes it: a Mac's has no release to change, and stock macOS has no flock(1).
// `ifNewer` compares the pack's identity with the installed release's under that lock (release.ts's `ifNewer`) and
// refuses what it would downgrade or cannot order, changing nothing; `unprivileged` reaches the systemd unit's
// lingering step, which then never tries sudo.
import { existsSync, lstatSync, mkdirSync, readlinkSync, realpathSync, rmSync, statfsSync, symlinkSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { UPDATE_ROOM_BYTES, type Confirmed } from '@shared/daemon/confirmed';
import { DAEMON_FILES } from '@shared/daemon/files';
import { defaultProfileDir } from '@shared/daemon/profile';
import { readUnitLines, UNIT_PROFILE_SCRIPT, unitProfileOf, unitProfileRefusal } from '@shared/daemon/unit-profile';
import { memoryPoolFlags } from '@shared/host/launch-flags';
import { makePrivateDirectory } from '@shared/host/private-listen';
import { readOrMintMachineRef } from '@shared/machine/identity-file';
import type { MachineRef } from '@shared/machine/ref';
import { flockFile, LockTimeout, type FileLock } from './file-lock';
import { InstallRefusal } from './refusal';
import { ifNewer, installedBuild, installRelease, packOf, pruneReleases, releaseIdentity, releaseProgram, releasesRoot, restoreCurrent, type InstalledBuild, type InstalledRelease, type Pack, type ReleaseFlip } from './release';
import { lastLook, reloadOwn, runningRelease, type LookDeps } from './update';
import { launchdUnit } from './units/launchd';
import { mainPid, systemdUnit } from './units/systemd';
import { DEFAULT_LABEL, LingerError, NotRunningError, UnderWayError, UnitError, writeWhole, type Unit, type UnitChange, type UnitDeps, type UnitProgram, type UnitSpec } from './units/unit';

export interface InstallDeps extends UnitDeps {
  platform: NodeJS.Platform;
  lock?: FileLock; // the install lock (flock(1) unless a test gives its own); taken only by a Linux pack install
  notice?(line: string): void; // a line for the person running the install (the command line's stderr)
  // RW11 H5: what an update looks at, unless a test says it
  now?: LookDeps['now'];
  exeOf?: LookDeps['exeOf'];
  uptime?: LookDeps['uptime'];
  free?(dir: string): number;
}

export const INSTALL_LOCK = 'install.lock'; // beside the releases (release.ts's releasesRoot); never removed, a lock is on the file

// `--if-newer` refused the pack: the installed release is newer, cannot be ordered against it, or has no identity
const IF_NEWER_LOCK_MS = 120_000; // board ticket 934: how long --if-newer waits for another install's lock

export { InstallRefusal };

// The environment variable the wrapper names its profile's label in; read only for MAWS_USER_DATA's own profile.
export const LABEL_ENV = 'MAWS_MAWSD_LABEL';
const LABEL_FORMAT = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const DELEGATION_ID = /^[0-9a-f]{32}$/; // a devcloud delegation's id (RL5; the remote layer's Decision Log 25)

// The unit manager for `label` on this platform; not available (code 2) where there is neither.
export function unitFor(label: string, deps: InstallDeps, { unprivileged = false }: { unprivileged?: boolean } = {}): Unit {
  if (deps.platform === 'darwin') return launchdUnit(label, deps);
  if (deps.platform === 'linux') return systemdUnit(label, deps, { unprivileged });
  throw new UnitError(`mawsd has no unit manager on ${deps.platform}`, 2);
}

// Whether `profileDir` is the platform's default profile, by real path (either may not exist yet).
export function isDefaultProfile(profileDir: string, platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): boolean {
  return real(profileDir) === real(defaultProfileDir(platform, env, home));
}

export interface LabelQuery {
  profileDir: string;
  profileFrom: 'flag' | 'env' | 'default'; // how the profile was named: --profile, MAWS_USER_DATA, or the platform's default
  labelFlag?: string;
  env: NodeJS.ProcessEnv;
  platform: NodeJS.Platform;
  home: string;
}

// The label the profile's unit goes by: `--label`; else the wrapper's MAWS_MAWSD_LABEL when the profile is MAWS_USER_DATA's;
// else the default label for the default profile; else none (a profile that names no unit, as a private daemon's).
export function resolveLabel(query: LabelQuery): string | null {
  const named = query.labelFlag ?? (query.profileFrom === 'env' ? query.env[LABEL_ENV] || undefined : undefined);
  if (named !== undefined) {
    if (!LABEL_FORMAT.test(named)) throw new UnitError(`a unit label is letters, digits, dots, dashes and underscores; refusing ${JSON.stringify(named)}`);
    return named;
  }
  return isDefaultProfile(query.profileDir, query.platform, query.env, query.home) ? DEFAULT_LABEL : null;
}

// The project registry's M12 (Interfaces §K): `maws`, the same program with `maws` as its first argument, is a second
// wrapper beside mawsd's, and for the default profile a second link beside its.
export type Command = 'mawsd' | 'maws';
export const wrapperPath = (profileDir: string, command: Command = 'mawsd'): string => join(profileDir, DAEMON_FILES.dir, DAEMON_FILES.bin, command);

const sh = (value: string) => `'${value.replace(/'/g, `'\\''`)}'`;

// The command line for one profile: the unit's program, with the profile and its label. ELECTRON_RUN_AS_NODE makes the
// app binary Node on a Mac and is inert under a plain Node; the runtime's V8 options are the unit's (MAWS #1048).
export function wrapperText({ label, profileDir, program }: UnitSpec, command: Command = 'mawsd'): string {
  const what = command === 'maws' ? "maws, mawsd's project commands," : "mawsd's command line";
  const flags = ['--disable-sigusr1', ...memoryPoolFlags(program.electron)].join(' ');
  return [
    '#!/bin/sh',
    `# ${what} for the profile ${profileDir.replace(/\n/g, ' ')}, written by \`mawsd install\``,
    `export MAWS_USER_DATA=${sh(profileDir)}`,
    `export ${LABEL_ENV}=${sh(label)}`,
    'export ELECTRON_RUN_AS_NODE=1',
    `exec ${sh(program.runtime)} ${flags} ${sh(program.entry)}${command === 'maws' ? ' maws' : ''} "$@"`,
    '',
  ].join('\n');
}

export interface InstallOptions {
  profileDir: string;
  label: string;
  program: UnitProgram; // the program to run; on Linux under the default label, the pack to install as the release
  delegationId?: string;
  ifNewer?: boolean; // board ticket 934: install the pack only over no release or an older one (A27)
  unprivileged?: boolean; // board ticket 934: never sudo, lingering included
  confirmed?: Confirmed; // RW11 H5: an update asked for on another Mac, with what was confirmed there (update.ts); with `ifNewer`
  since?: number; // and when this machine began to wait for the last piece of the release: seconds of its own running
}

// Residue 21: the canonical unit never runs code from a working checkout. Under the default profile's label, a Mac's
// program is a packaged app (its entry inside an `app.asar`), and a Linux one is a pack (`pnpm mawsd:pack`, release.ts)
// with its runtime, which the install makes the release directory's `current`. Any other label (a scratch profile,
// every test) may run an unpackaged build, and installs no release.
export function unpackagedProgram({ label, program }: UnitSpec, platform: NodeJS.Platform): string | null {
  if (label !== DEFAULT_LABEL) return null;
  if (platform === 'darwin') return /\.asar[/\\]/.test(program.entry) ? null : `${program.entry} is not inside a packaged app's app.asar`;
  const pack = packOf(program.entry);
  if (pack === null) return `${program.entry} is not a mawsd release (pnpm mawsd:pack makes one)`;
  return pack.runtime ? null : `the release ${pack.release} at ${pack.root} has no runtime/bin/node (pnpm mawsd:pack adds it on Linux)`;
}

export interface InstallResult {
  unit: Unit;
  change: UnitChange; // 'updated' too when the unit's text is unchanged but `current` named another release (restarted)
  wrapper: string;
  linked: string | 'other' | null; // the link's path; 'other' when another mawsd is there; null when none is made
  maws: { wrapper: string; linked: string | 'other' | null }; // the project registry's M12: `maws`'s, as mawsd's
  ref: MachineRef | null; // the ref, when --delegation-id asked for one
  // O14 residue 9: the --delegation-id the profile's existing identity did not take (it is never re-minted); null when
  // none was given or the ref already carries it as its prefix
  ignoredDelegationId: string | null;
  release: InstalledRelease | null; // the Linux canonical unit's release (release.ts); null otherwise
}

export async function installDaemon(options: InstallOptions, deps: InstallDeps): Promise<InstallResult> {
  const { label, delegationId } = options;
  if (delegationId !== undefined && !DELEGATION_ID.test(delegationId)) throw new UnitError(`a delegation id is 32 lower-case hex digits; refusing ${JSON.stringify(delegationId)}`);
  const unit = unitFor(label, deps, { unprivileged: options.unprivileged });
  const unpackaged = unpackagedProgram({ label, profileDir: options.profileDir, program: options.program }, deps.platform);
  if (unpackaged !== null) throw new UnitError(`refusing to install ${unit.name} for a build that is not packaged: ${unpackaged}`);
  const pack: Pack | null = deps.platform === 'linux' && label === DEFAULT_LABEL ? packOf(options.program.entry) : null;
  if (options.confirmed !== undefined && (pack === null || releaseIdentity(pack.root)?.sha !== options.confirmed.asked)) throw new UnitError(`--update: ${pack?.release ?? options.program.entry} is not the build that was asked for`);
  if (pack === null) return activate(options, deps, unit, null);
  // its ten minutes began with the wait for the last piece, else here, before the wait for the lock
  const look = options.confirmed === undefined ? null : lastLook(options.confirmed, options.profileDir, unit, deps, options.since);

  mkdirSync(releasesRoot(deps.home), { recursive: true });
  // board ticket 934: --if-newer is the app's install over SSH, whose remote command lives on when its channel closes
  // (OpenSSH signals no command without a terminal): its wait is bounded, so an install a person cancelled cannot take the
  // lock and activate long after; a wait past it is refused `busy`, which changes nothing
  let release: () => void;
  try {
    release = await (deps.lock ?? flockFile)(join(releasesRoot(deps.home), INSTALL_LOCK), () => deps.notice?.('waiting for another mawsd install to finish'), options.ifNewer ? { timeoutMs: IF_NEWER_LOCK_MS } : {});
  } catch (error) {
    if (error instanceof LockTimeout) throw new InstallRefusal('busy', `--if-newer: another mawsd install held the machine for ${Math.ceil(error.timeoutMs / 1000)} s; nothing was changed`);
    throw error;
  }
  try {
    return await activate(options, deps, unit, pack, look);
  } catch (error) {
    // the release that was current is current again (activate's rollback)
    if (look !== null && (error as NodeJS.ErrnoException).code === 'ENOSPC') throw new InstallRefusal('no-room', `--update: ${(error as Error).message}; the installed release stays`);
    throw error;
  } finally {
    release();
  }
}

// The install itself, under the lock when it has a pack: the comparison `--if-newer` asks for, then the release, the
// profile, the wrappers and the unit, activated as one transition.
async function activate(options: InstallOptions, deps: InstallDeps, unit: Unit, pack: Pack | null, look: ReturnType<typeof lastLook> | null = null): Promise<InstallResult> {
  const { profileDir, label, delegationId } = options;
  const spec: UnitSpec = { label, profileDir, program: pack === null ? options.program : releaseProgram(deps.home) };
  if (look !== null) {
    if (look() === 'runs') return upToDate(options, deps, unit);
    reloadOwn(unit, unit.render(spec), deps);
  }
  const installed = pack !== null && options.ifNewer ? installedBuild(deps.home) : null;
  const decision = pack !== null && installed !== null ? ifNewer(releaseIdentity(pack.root), installed) : 'install';
  if (decision !== 'install' && decision !== 'same') throw refusal(decision, pack!, installed!);
  // board ticket 934 (A20): what the app checked over SSH is stale by the time it holds the lock, and an install since may
  // have pointed the canonical unit at another profile, which this one would point back. The unit is established again
  // here, by the probe's own script and rule (src/shared/daemon/unit-profile.ts), before anything changes; whatever is not
  // established is refused, changing nothing. A user manager that does not answer is refused as no-user-manager (exit 2),
  // here too: the unit it would run cannot be established, and nothing is to change before that is known
  if (pack !== null && options.ifNewer) established(deps, profileDir);

  mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  makePrivateDirectory(join(profileDir, DAEMON_FILES.dir));
  const ref = delegationId === undefined ? null : readOrMintMachineRef(profileDir, { prefix: delegationId });
  const ignoredDelegationId = delegationId !== undefined && ref !== null && !ref.startsWith(`${delegationId}_`) ? delegationId : null;
  // `same`: the installed release stays current, whatever this pack's content; the unit is made sure to run it (below)
  const kept = decision === 'same' && installed?.state === 'identified' ? installed.release : null;
  if (look !== null && kept !== null && flipping(deps, profileDir, look) === 'runs') return upToDate(options, deps, unit);
  const flip: ReleaseFlip | null = pack === null ? null : kept !== null ? { release: kept, previous: kept, flipped: false } : installRelease(pack, deps.home, look === null ? {} : { flipping: () => void flipping(deps, profileDir, look), uncopied: (error) => uncopied(deps, profileDir, error) });

  const wrapper = wrapperPath(profileDir);
  const mawsWrapper = wrapperPath(profileDir, 'maws');
  const unitWasInstalled = existsSync(unit.file);
  let linked: InstallResult['linked'] = null;
  let mawsLinked: InstallResult['linked'] = null;
  let change: UnitChange;
  let ran: number | null = null; // the process that ran before
  try {
    ran = pack === null ? null : mainPid(deps.run, unit.name);
    mkdirSync(dirname(wrapper), { recursive: true, mode: 0o700 });
    writeWhole(wrapper, wrapperText(spec), 0o700);
    writeWhole(mawsWrapper, wrapperText(spec, 'maws'), 0o700);
    const linking = isDefaultProfile(profileDir, deps.platform, deps.env, deps.home);
    linked = linking ? link(join(deps.home, '.local', 'bin'), wrapper, 'mawsd') : null;
    mawsLinked = linking ? link(join(deps.home, '.local', 'bin'), mawsWrapper, 'maws') : null;
    // the unit runs `current`, which now names another release, or (board ticket 934) `same`: an interrupted flip left the
    // daemon on the release before, unless it runs this very one, which another install has restarted since anybody looked
    // (RW11 H5) and nobody restarts again. Restarted unless this apply brought up a fresh process (it started one that did
    // not run, or restarted a changed unit); enabling a unit that runs disabled starts none. Its hosts and sessions keep
    // running (KillMode=process)
    const wasRunning = flip !== null && unit.running();
    const applied = await unit.apply(unit.render(spec));
    change = applied.change;
    if (wasRunning && !applied.fresh && (flip!.flipped || (kept !== null && runningRelease(unit, deps) !== kept))) {
      unit.restart();
      change = 'updated';
    }
  } catch (error) {
    // No user manager (2) and no unit file before: a host with no manager (a container), where no unit will run and the
    // command line runs `current` through the wrapper, so it stays. With a unit file, an unreachable manager may be a
    // passing one whose lingering daemon still runs the previous release: put it back, so the retry restarts the unit.
    const noManagerEver = error instanceof UnitError && error.code === 2 && !unitWasInstalled;
    if (flip?.flipped && !noManagerEver && !(error instanceof UnderWayError)) restoreCurrent(deps.home, flip.previous);
    if (flip === null || noManagerEver || !(await runsAsked(error, flip, ran, unit, deps))) throw error;
    change = 'updated';
  }
  const release = flip === null ? null : { ...flip, pruned: pruneReleases(deps.home) };
  return { unit, change, wrapper, linked, maws: { wrapper: mawsWrapper, linked: mawsLinked }, ref, ignoredDelegationId, release };
}

// RW11 H5: what runs once an activation failed and `current` is back, for the failure says that what ran before runs. A
// restart that fails may have stopped the old process and started none, and a `current` put back starts nothing: so it is
// started here, and counts once it has lived a while, for one that ends at once is tried again and again. One that didn't run
// before isn't started. False: the failure stands as it is. True: what was started is the release asked for, whose flip an
// earlier install had made. Anything else is thrown in the failure's place.
const LIVES_MS = 3_000;
async function runsAsked(error: unknown, flip: ReleaseFlip, ran: number | null, unit: Unit, deps: InstallDeps): Promise<boolean> {
  // nobody knows, or the error says itself what is in the way, and came before anything was stopped
  const code = (error as { code?: unknown }).code;
  if (error instanceof UnderWayError || error instanceof LingerError || code === 2 || code === 'ENOSPC') return false;
  const why = (error as Error).message;
  const pid = () => {
    const now = mainPid(deps.run, unit.name);
    if (now === null || ran === null) throw new UnderWayError(`${why}; what runs now could not be told`);
    return now;
  };
  let now = pid();
  if (now !== 0 && now === ran) return false; // it never stopped
  if (now === 0 && ran !== 0) {
    try {
      unit.start();
    } catch (again) {
      if (again instanceof UnderWayError) throw again;
    }
    now = pid();
  }
  // one that ended may be followed by one that stays: the manager tries again
  for (let looks = 0, was = -1; now !== 0 && now !== was; looks++) {
    if (looks === 3) throw new UnderWayError(`${why}; mawsd ends and is started again`);
    await deps.sleep(LIVES_MS);
    [was, now] = [now, pid()];
  }
  if (now === 0) throw new NotRunningError(`${why}; mawsd doesn’t run now`);
  let runs: ReturnType<typeof runningRelease> = 'elsewhere';
  try {
    runs = runningRelease(unit, deps);
  } catch {
    // told below
  }
  if (runs !== (flip.flipped ? flip.previous : flip.release)) throw new UnderWayError(`${why}; which release runs now could not be told`);
  return !flip.flipped;
}

// The canonical unit is this profile's, as the probe reads it; anything else is refused, changing nothing.
function established(deps: InstallDeps, profileDir: string): void {
  const read = deps.run('sh', ['-c', UNIT_PROFILE_SCRIPT]);
  const { values, unreadables } = readUnitLines(read.stdout);
  if (read.status === 0 && values.get('user_manager') !== 'yes') throw new UnitError('--if-newer: systemctl --user reached no user manager, so mawsd.service cannot be established; nothing was changed', 2);
  const refused =
    read.status !== 0
      ? { why: `mawsd.service's profile could not be read: the check exited ${read.status ?? 'on a signal'}${read.stderr.trim() === '' ? '' : `: ${read.stderr.trim()}`}` }
      : unitProfileRefusal(unitProfileOf(values, unreadables), profileDir);
  if (refused !== null) throw new InstallRefusal('other-profile', `--if-newer: ${refused.why}, not ${profileDir}; nothing was changed`);
}

const roomFor = (deps: InstallDeps, profileDir: string): number => {
  const free = deps.free ?? ((dir: string) => { const { bavail, bsize } = statfsSync(dir); return bavail * bsize; });
  return Math.min(free(releasesRoot(deps.home)), free(profileDir));
};

// A copy that filled the disk: Node's cpSync says EIO of it, or another code, so the room that is left tells it.
function uncopied(deps: InstallDeps, profileDir: string, error: unknown): void {
  const room = roomFor(deps, profileDir);
  if (room < UPDATE_ROOM_BYTES) throw new InstallRefusal('no-room', `--update: the copy failed (${(error as Error).message}) with ${room} bytes left; the installed release stays`);
}

// RW11 H5: the release lies there whole, and the next thing is the flip, or the restart that an ended one still owes.
function flipping(deps: InstallDeps, profileDir: string, look: ReturnType<typeof lastLook>): ReturnType<typeof look> {
  established(deps, profileDir);
  const room = roomFor(deps, profileDir);
  const stands = look();
  if (stands !== 'runs' && room < UPDATE_ROOM_BYTES) throw new InstallRefusal('no-room', `--update: ${room} bytes are left beside the release, and ${UPDATE_ROOM_BYTES} are needed; nothing was changed`);
  return stands;
}

// The build asked for runs: somebody else's update was first, and nothing is restarted for this one.
function upToDate({ profileDir }: InstallOptions, deps: InstallDeps, unit: Unit): InstallResult {
  const runs = runningRelease(unit, deps)!;
  return { unit, change: 'unchanged', wrapper: wrapperPath(profileDir), linked: null, maws: { wrapper: wrapperPath(profileDir, 'maws'), linked: null }, ref: null, ignoredDelegationId: null, release: { release: runs, previous: runs, flipped: false, pruned: [] } };
}

function refusal(reason: 'newer' | 'incomparable' | 'unknown-release', pack: Pack, installed: InstalledBuild): InstallRefusal {
  const named = installed.state === 'absent' ? 'none' : installed.release;
  const why = {
    newer: `the installed release ${named} is newer than ${pack.release}`,
    incomparable: `${pack.release} cannot be ordered against the installed release ${named}`,
    'unknown-release': `the installed release ${named} names no build identity that can be read`,
  }[reason];
  return new InstallRefusal(reason, `--if-newer: ${why}; nothing was changed`);
}

export interface UninstallResult {
  unit: Unit;
  removed: boolean; // a unit was loaded or its file was there
}

export async function uninstallDaemon({ profileDir, label }: { profileDir: string; label: string }, deps: InstallDeps): Promise<UninstallResult> {
  const unit = unitFor(label, deps);
  const removed = await unit.remove();
  for (const command of ['mawsd', 'maws'] as const) {
    const wrapper = wrapperPath(profileDir, command);
    const linkPath = join(deps.home, '.local', 'bin', command);
    if (linkTarget(linkPath) === wrapper) rmSync(linkPath, { force: true });
    rmSync(wrapper, { force: true });
  }
  return { unit, removed };
}

// `<bin>/<command>` → the wrapper, when `bin` exists and holds no other `<command>`.
function link(bin: string, wrapper: string, command: Command): string | 'other' | null {
  try {
    if (!lstatSync(bin).isDirectory()) return null;
  } catch {
    return null;
  }
  const path = join(bin, command);
  const target = linkTarget(path);
  if (target === wrapper) return path;
  if (target !== null || exists(path)) return 'other';
  symlinkSync(wrapper, path);
  return path;
}

function linkTarget(path: string): string | null {
  try {
    return lstatSync(path).isSymbolicLink() ? readlinkSync(path) : null;
  } catch {
    return null;
  }
}

function exists(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
}

// The real path of `path`, or of its nearest existing ancestor with the rest appended (so `/var/…` and `/private/var/…`
// compare equal on a Mac whether or not the profile exists yet).
function real(path: string): string {
  const absolute = resolve(path);
  try {
    return realpathSync(absolute);
  } catch {
    const parent = dirname(absolute);
    return parent === absolute ? absolute : join(real(parent), basename(absolute));
  }
}
