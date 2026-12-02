// Checking a machine (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M4, A16 to A20 and A35, Interfaces 5; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990
// at 5fc131cb7).
//
// One script, sent on stdin to `sh`, reads every fact the decision needs and prints `key=value` lines; it changes
// nothing and runs nothing with sudo. Its output is read by key: a key this does not know is ignored, a missing one is
// read as unknown. Then, where there is a wrapper, two commands through it: `status --json` (exit 3: not running) and,
// for a daemon that runs, `keys --json`.
//
// The script runs whole inside a function called with stdin from /dev/null: `sh` reads its script from the channel's
// stdin as it goes, and a command that read stdin (systemctl, a release's node) would otherwise eat the rest of it.
// It prints no path it cannot carry: a home or profile with a newline or a single quote is flagged (`unusual_path`,
// refused `unusual-home`) before any path is printed, since a line would split and no remote command could quote it.
// A20's profile is refused unless it is established. Two are read, and both must be the default one: the profile a
// running mawsd.service's main process has (`/proc/<MainPID>/environ`), and the one the unit is configured with, which
// the install's reload and restart would bring it up under: the user manager's own merged Environment (`systemctl
// --user show`), so a drop-in, another search path or several `Environment=` lines count as systemd counts them.
// Whatever cannot be established prints `unit_unreadable` and is refused as of another profile: a query that fails
// (LoadState's included), a load state other than loaded or not-found, a unit file in the default place the manager has
// not loaded, files changed since it loaded them (NeedDaemonReload: the install's reload would apply them), any
// EnvironmentFile= at all (MAWS's own unit names its profile in Environment= alone, and a file systemd reads, where a
// quoted value may span lines, is not one this reads), and any drop-in of mawsd.service's own: one the manager lists,
// or a `mawsd.service.d/*.conf` on disk in the user unit paths (the default ones and those `systemd-analyze --user
// unit-paths` lists), which a reload would apply even where NeedDaemonReload misses it (systemd 255 misses a first
// drop-in directory made after the unit loaded). A type-wide `service.d` drop-in, which a distribution may ship for
// every service, is not refused. The probe never reloads. In the reader, a loaded unit's empty or absent assignment is
// not established either. Paths are compared as `join` leaves them, so `XDG_CONFIG_HOME=/x/` names the same profile
// as `/x`.
// It is written for any POSIX sh (dash, a Mac's bash 3.2), and it computes the default profile as mawsd does
// (src/shared/daemon/profile.ts: `${XDG_CONFIG_HOME:-~/.config}/MAWS` on Linux, an absolute XDG_CONFIG_HOME only, and
// `~/Library/Application Support/MAWS` on a Mac). An installed release's identity is read with that release's own Node
// from `current/package.json`, and judged here by the rule `mawsd install` judges it by (`releaseIdentity` in
// src/mawsd/release.ts): `mawsd.sha` 40 lower-case hex, `mawsd.order` present and null or a positive safe integer.
//
// What is supported (A18): Linux on x64 or arm64, its userland 64-bit too, with glibc at or above the pack's floor and a systemd user manager, and
// a Mac that runs MAWS; a unit of another profile is refused (A20), and so is a path no remote command can quote (A16).
// `orderBuilds` is this Mac's early answer to how the machine's build stands to the app's (A35); the one that decides is
// made on the machine, under the install's lock.
import { posix } from 'node:path';
import { compareIdentity } from '../../../scripts/build-identity.mjs';
import { SshTimeout, type SshFailure, type SshSession } from '../ssh';
import { remoteCommand, unquotable } from './commands';
import { machineFailure, type Enrollment, type Identity, type Installed, type MachineFacts, type MachineFailure } from './types';

export const PROBE_SCRIPT = String.raw`probe() {
  say() { printf '%s=%s\n' "$1" "$2"; }
  os=$(uname -s 2>/dev/null)
  say os "$os"
  say arch "$(uname -m 2>/dev/null)"
  say user "$(id -un 2>/dev/null)"
  case "$XDG_CONFIG_HOME" in /*) config=$XDG_CONFIG_HOME ;; *) config=$HOME/.config ;; esac
  if [ "$os" = Darwin ]; then profile="$HOME/Library/Application Support/MAWS"; else profile="$config/MAWS"; fi
  nl='
'
  case "$HOME$profile" in *"$nl"*|*"'"*) say unusual_path yes; return 0 ;; esac
  say home "$HOME"
  if [ -d "$HOME" ] && [ -w "$HOME" ]; then say home_writable yes; else say home_writable no; fi
  say free_kb "$(df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 { print $4 }')"
  say profile "$profile"
  wrapper="$profile/mawsd/bin/mawsd"
  if [ -f "$wrapper" ] && [ -x "$wrapper" ]; then say wrapper "$wrapper"; fi
  if [ -f "$profile/machine.json" ]; then
    say identity_ref "$(sed -n 's/.*"ref"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9_-]*\)".*/\1/p' "$profile/machine.json" | head -n 1)"
  fi
  shell=$SHELL
  [ -n "$shell" ] || shell=/bin/sh
  claude=no
  if [ -x "$HOME/.local/bin/claude" ] || command -v claude >/dev/null 2>&1; then
    claude=yes
  else
    "$shell" -l -c 'command -v claude' >/dev/null 2>&1 </dev/null &
    lookup=$!
    ( sleep 10; kill -9 "$lookup" ) >/dev/null 2>&1 </dev/null &
    watch=$!
    if wait "$lookup"; then claude=yes; fi
    kill "$watch" 2>/dev/null
  fi
  say claude "$claude"
  [ "$os" = Linux ] || return 0
  bits=$(getconf LONG_BIT 2>/dev/null)
  say long_bit "$bits"
  if [ -z "$bits" ]; then
    case "$(uname -m 2>/dev/null)" in
      x86_64|amd64) loader=/lib64/ld-linux-x86-64.so.2 ;;
      aarch64|arm64) loader=/lib/ld-linux-aarch64.so.1 ;;
      *) loader= ;;
    esac
    if [ -n "$loader" ]; then
      if [ -e "$loader" ]; then say loader "yes $loader"; else say loader "no $loader"; fi
    fi
  fi
  libc=$(getconf GNU_LIBC_VERSION 2>/dev/null)
  if [ -n "$libc" ]; then
    say libc "$libc"
  else
    line=$(ldd --version 2>&1 | head -n 1)
    case "$line" in
      *musl*) say libc musl ;;
      *GLIBC*|*"GNU libc"*) say libc "glibc $(printf '%s\n' "$line" | sed -n 's/.* \([0-9][0-9]*\.[0-9][0-9]*\)$/\1/p')" ;;
      *) say libc "" ;;
    esac
  fi
  if systemctl --user show-environment >/dev/null 2>&1; then
    say user_manager yes
    unit() { systemctl --user show mawsd.service -p "$1" --value 2>/dev/null; }
    if load=$(unit LoadState); then say unit_load "$load"; else load=unanswered; fi
    case "$load" in
      loaded) ;;
      not-found) [ ! -e "$config/systemd/user/mawsd.service" ] || say unit_unreadable "LoadState not-found, while its unit file is there" ;;
      *) say unit_unreadable "LoadState $load" ;;
    esac
    if [ "$load" = loaded ]; then
      if environment=$(unit Environment); then say unit_environment "$environment"; else say unit_unreadable Environment; fi
      if files=$(unit EnvironmentFiles); then
        entries=$(printf '%s\n' "$files" | sed '/^[[:space:]]*$/d' | tr '\n' ';')
        [ -z "$entries" ] || say unit_unreadable "EnvironmentFile $entries (MAWS's unit names none)"
      else
        say unit_unreadable EnvironmentFiles
      fi
      if dropins=$(unit DropInPaths); then
        own=$(printf '%s\n' "$dropins" | tr ' ' '\n' | sed -e '/^$/d' -e '/\/service\.d\/[^/]*\.conf$/d' | tr '\n' ';')
        [ -z "$own" ] || say unit_unreadable "drop-in $own (MAWS's unit has none)"
      else
        say unit_unreadable DropInPaths
      fi
      if reload=$(unit NeedDaemonReload); then
        [ "$reload" = no ] || say unit_unreadable "NeedDaemonReload $reload (its files changed since they were loaded)"
      else
        say unit_unreadable NeedDaemonReload
      fi
      if pid=$(unit MainPID); then
        case "$pid" in
          ''|0|*[!0-9]*) ;;
          *)
            if environ=$(tr '\000' '\n' <"/proc/$pid/environ" 2>/dev/null); then
              running=$(printf '%s\n' "$environ" | sed -n 's/^MAWS_USER_DATA=//p' | tail -n 1)
              if [ -n "$running" ]; then say unit_running_profile "$running"; else say unit_unreadable "MAWS_USER_DATA of process $pid"; fi
            else
              say unit_unreadable "/proc/$pid/environ"
            fi
            ;;
        esac
      else
        say unit_unreadable MainPID
      fi
    fi
    ondisk=$({ printf '%s\n' "$config/systemd/user" /etc/systemd/user "$XDG_RUNTIME_DIR/systemd/user" /run/systemd/user "$HOME/.local/share/systemd/user" /usr/local/lib/systemd/user /usr/lib/systemd/user /lib/systemd/user; systemd-analyze --user unit-paths 2>/dev/null; } | awk 'NF && !seen[$0]++' | while IFS= read -r dir; do
      for conf in "$dir/mawsd.service.d"/*.conf; do
        [ ! -e "$conf" ] || printf '%s;' "$conf"
      done
    done)
    [ -z "$ondisk" ] || say unit_unreadable "drop-in $ondisk (MAWS's unit has none)"
  else
    say user_manager no
  fi
  linger=$(loginctl show-user "$(id -un)" --property=Linger --value 2>/dev/null) && say linger "$linger"
  current="$HOME/.local/share/maws/mawsd/current"
  if [ -L "$current" ]; then
    say installed link
    identity=$("$current/runtime/bin/node" -e 'let m = null; try { m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).mawsd ?? null; } catch {} process.stdout.write(JSON.stringify(m))' "$current/package.json" 2>/dev/null) && say installed_identity "$identity"
  elif [ -e "$current" ]; then
    say installed other
  else
    say installed none
  fi
  return 0
}
probe </dev/null
exit 0
`;

const SHA = /^[0-9a-f]{40}$/;
const REF = /^[A-Za-z0-9_-]{16,64}$/; // MachineRefSchema's shape (src/shared/machine/ref.ts)
const ENROLLMENTS: readonly Enrollment[] = ['none', 'hub-confirmed', 'org-listed'];

function lines(stdout: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const at = line.indexOf('=');
    if (at > 0) values.set(line.slice(0, at), line.slice(at + 1));
  }
  return values;
}

const yesNo = (value: string | undefined): boolean | null => (value === 'yes' ? true : value === 'no' ? false : null);

/** A path as `join` leaves it (src/shared/daemon/profile.ts): no doubled or trailing slash, no `.` segment. */
export function normalPath(path: string): string {
  const normal = posix.normalize(path);
  return normal.length > 1 && normal.endsWith('/') ? normal.slice(0, -1) : normal;
}

// The assignments of `systemctl show -p Environment --value`: words separated by spaces, each bare, double-quoted with
// backslash escapes, or single-quoted, as systemd prints a value that holds a space or a quote.
export function environmentWords(text: string): string[] {
  const words: string[] = [];
  const pattern = /\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g;
  for (let match = pattern.exec(text); match !== null && match[0] !== ''; match = pattern.exec(text)) {
    words.push(match[1] !== undefined ? match[1].replace(/\\(.)/g, '$1') : (match[2] ?? match[3]!));
  }
  return words;
}

// The unit's two profiles (A20), and every thing of it that could not be established (each `unit_unreadable` line). The
// configured one is the last assignment of the manager's merged Environment; none for a unit the manager has not loaded.
// A loaded unit that assigns it empty, or not at all (its ExecStart's wrapper may name another), is not established.
function unitOf(values: Map<string, string>, unreadables: readonly string[]): Pick<MachineFacts, 'unitProfile' | 'unitRunningProfile' | 'unitUnreadable'> {
  const running = values.get('unit_running_profile');
  const unitRunningProfile = running === undefined || running === '' ? null : normalPath(running);
  let unreadable = unreadables.length === 0 ? null : [...new Set(unreadables)].join('; ');
  let configured: string | null = null;
  if (values.get('unit_load') === 'loaded') {
    const value = environmentWords(values.get('unit_environment') ?? '')
      .filter((word) => word.startsWith('MAWS_USER_DATA='))
      .at(-1)
      ?.slice('MAWS_USER_DATA='.length);
    if (value === undefined) unreadable ??= 'MAWS_USER_DATA is not assigned (its ExecStart may name a profile of its own)';
    else if (value === '') unreadable ??= 'MAWS_USER_DATA is assigned empty';
    else configured = normalPath(value);
  }
  return { unitProfile: configured, unitRunningProfile, unitUnreadable: unreadable };
}

function identityOf(json: string | undefined): Identity | null {
  if (json === undefined) return null;
  let mawsd: unknown;
  try {
    mawsd = JSON.parse(json);
  } catch {
    return null;
  }
  if (typeof mawsd !== 'object' || mawsd === null || !('order' in mawsd)) return null;
  const { sha, order } = mawsd as { sha?: unknown; order?: unknown };
  if (typeof sha !== 'string' || !SHA.test(sha)) return null;
  if (order !== null && !(typeof order === 'number' && Number.isSafeInteger(order) && order > 0)) return null;
  return { sha, order };
}

function installedOf(values: Map<string, string>, os: string): Installed {
  const installed = values.get('installed');
  if (installed === 'none' || (installed === undefined && os !== 'Linux')) return { state: 'absent' };
  const identity = installed === 'link' ? identityOf(values.get('installed_identity')) : null;
  return identity === null ? { state: 'unknown' } : { state: 'identified', identity };
}

function libcOf(value: string | undefined): MachineFacts['libc'] {
  if (value === 'musl') return { kind: 'musl' };
  const glibc = /^glibc (\d+\.\d+)$/.exec(value ?? '');
  return glibc ? { kind: 'glibc', version: glibc[1]! } : null;
}

/**
 * Why a Linux userland is not 64-bit (A18), or null: a 64-bit kernel may run a 32-bit userland (an armhf one on aarch64),
 * where `uname -m` and glibc both pass and the pack's Node cannot start. `getconf LONG_BIT` is the userland's own word
 * size; only where it says nothing, the glibc 64-bit loader of the kernel's processor must be there (musl has none, and
 * keeps musl's refusal).
 */
function userland32Of(values: Map<string, string>, libc: MachineFacts['libc']): string | null {
  const bits = values.get('long_bit');
  if (bits === '32') return 'the userland is 32-bit (getconf LONG_BIT is 32)';
  if (bits !== undefined && bits !== '') return null;
  const loader = /^no (\/\S+)$/.exec(values.get('loader') ?? '');
  return loader !== null && libc?.kind === 'glibc' ? `the 64-bit loader ${loader[1]} is not there` : null;
}

/** The script's output read as facts; `status` and `keys` are the wrapper's, so null here. */
export function readProbe(stdout: string): MachineFacts {
  const values = lines(stdout);
  const os = values.get('os') ?? '';
  const free = Number(values.get('free_kb'));
  const identityRef = values.get('identity_ref');
  const libc = libcOf(values.get('libc'));
  return {
    os,
    arch: values.get('arch') ?? '',
    user: values.get('user') ?? '',
    home: values.get('home') ?? '',
    homeWritable: values.get('home_writable') === 'yes',
    freeBytes: values.get('free_kb') !== undefined && values.get('free_kb') !== '' && Number.isSafeInteger(free) && free >= 0 ? free * 1024 : null,
    libc,
    userManager: yesNo(values.get('user_manager')),
    linger: yesNo(values.get('linger')),
    ...unitOf(values, stdout.split('\n').flatMap((line) => (line.startsWith('unit_unreadable=') ? [line.slice('unit_unreadable='.length)] : []))),
    profile: values.has('profile') ? normalPath(values.get('profile')!) : '',
    wrapper: values.get('wrapper') ? normalPath(values.get('wrapper')!) : null,
    unusualPath: values.get('unusual_path') === 'yes',
    userland32: os === 'Linux' ? userland32Of(values, libc) : null,
    ref: identityRef !== undefined && REF.test(identityRef) ? identityRef : null,
    installed: installedOf(values, os),
    status: null,
    keys: null,
    claude: values.get('claude') === 'yes',
    diagnostic: null,
  };
}

const STATUS_MS = 30_000;
/** The script's own channel: its slowest part, the login shell's lookup, is held to 10 s inside it. */
export const PROBE_MS = 60_000;

function lastJson(stdout: string): unknown {
  const line = stdout.trim().split('\n').pop() ?? '';
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
}

/**
 * `status --json`'s answer, read with its exit: a running daemon (exit 0) names its build's commit and its ref; exit 3
 * is not running, and names the profile's ref. A running answer on any other exit, and any other exit, is not running.
 */
export function readStatus(ran: { code: number; stdout: string }, fallbackRef: string | null): NonNullable<MachineFacts['status']> {
  const answer = ran.code === 0 || ran.code === 3 ? (lastJson(ran.stdout) as { running?: unknown; build?: { commit?: unknown }; machine?: unknown } | null) : null;
  const ref = typeof answer?.machine === 'string' && REF.test(answer.machine) ? answer.machine : fallbackRef;
  if (ran.code === 0 && answer?.running === true && typeof answer.build?.commit === 'string') return { running: true, commit: answer.build.commit, ref };
  return { running: false, commit: null, ref };
}

function readKeys(stdout: string): MachineFacts['keys'] {
  const answer = lastJson(stdout) as Record<string, unknown> | null;
  if (typeof answer !== 'object' || answer === null) return null;
  const { enrollment, name, org, ref, delegated, keyId } = answer;
  if (!ENROLLMENTS.includes(enrollment as Enrollment) || typeof ref !== 'string' || !REF.test(ref) || typeof delegated !== 'boolean') return null;
  const text = (value: unknown) => (typeof value === 'string' && value !== '' ? value : null);
  return { enrollment: enrollment as Enrollment, name: text(name), org: text(org), ref, delegated, keyId: text(keyId) };
}

const DIAGNOSTIC = 4_000;

// What a command that did not answer as it should printed, its exit first, bounded.
function diagnose(what: string, ran: { code: number; stdout: string; stderr: string } | null): string {
  if (ran === null) return `${what} did not answer within ${STATUS_MS / 1000} s`;
  const printed = `${ran.stderr}\n${ran.stdout}`.trim();
  return `${what} exited ${ran.code}${printed === '' ? '' : `: ${printed.length > DIAGNOSTIC ? `…${printed.slice(-DIAGNOSTIC)}` : printed}`}`;
}

/**
 * The machine's facts. A command that did not answer as it should is read for what it did print, and said in
 * `diagnostic`: the script's exit other than 0 (whose facts are then mostly unknown, and refused as such), a wrapper's
 * status other than 0 or 3 (or a running answer on exit 3), a keys other than 0, or a wrapper that outlived its bound (a mawsd that does not answer is
 * one that is not running). A lost connection is the session's failure, and passes through.
 */
export async function probeMachine(session: SshSession): Promise<MachineFacts> {
  let script: { code: number; stdout: string; stderr: string };
  try {
    script = await session.run({ script: PROBE_SCRIPT }, { timeoutMs: PROBE_MS });
  } catch (error) {
    // a machine that stalls the check (a home on a hung mount, say) ends it; ssh's channel failed to finish, said so
    if (error instanceof SshTimeout) throw { reason: 'connection-lost', technical: `the check of the machine did not finish within ${PROBE_MS / 1000} s` } satisfies SshFailure;
    throw error;
  }
  const facts = readProbe(script.code === 0 ? script.stdout : '');
  const notes: string[] = script.code === 0 ? [] : [diagnose('the probe script', script)];
  const done = (over: Partial<MachineFacts>) => ({ ...facts, ...over, diagnostic: notes.length === 0 ? null : notes.join('\n') });
  const { wrapper } = facts;
  if (wrapper === null || !wrapper.startsWith('/') || unquotable(wrapper)) return done({});
  const status = await bounded(session, wrapper, 'status');
  // Said when it is not an answer of exit 0 or 3, or is a running answer on another exit than 0.
  const contradicted = status !== null && status.code !== 0 && (lastJson(status.stdout) as { running?: unknown } | null)?.running === true;
  if (status === null || (status.code !== 0 && status.code !== 3) || contradicted) notes.push(diagnose('mawsd status --json', status));
  const read = status === null ? { running: false, commit: null, ref: facts.ref } : readStatus(status, facts.ref);
  if (!read.running) return done({ status: read, ref: read.ref });
  const keys = await bounded(session, wrapper, 'keys');
  if (keys === null || keys.code !== 0) notes.push(diagnose('mawsd keys --json', keys));
  return done({ status: read, ref: read.ref, keys: keys !== null && keys.code === 0 ? readKeys(keys.stdout) : null });
}

// A wrapper command, or null when it outlived its bound.
async function bounded(session: SshSession, wrapper: string, command: 'status' | 'keys'): Promise<{ code: number; stdout: string; stderr: string } | null> {
  try {
    return await session.run(remoteCommand({ program: wrapper, args: [command, '--json'] }), { timeoutMs: STATUS_MS });
  } catch (error) {
    if (error instanceof SshTimeout) return null;
    throw error;
  }
}

/** The platform and processor a machine's facts name, in the app's words; null for anything MAWS does not run on. */
export function targetOf(facts: MachineFacts): { platform: 'linux' | 'darwin'; arch: 'x64' | 'arm64' } | null {
  const arch = facts.arch === 'x86_64' || facts.arch === 'amd64' ? 'x64' : facts.arch === 'aarch64' || facts.arch === 'arm64' ? 'arm64' : null;
  if (arch === null) return null;
  if (facts.os === 'Linux') return facts.userland32 === null ? { platform: 'linux', arch } : null;
  if (facts.os === 'Darwin') return { platform: 'darwin', arch };
  return null;
}

const versionAtLeast = (found: string, floor: string): boolean => {
  const [a, b] = [found.split('.').map(Number), floor.split('.').map(Number)];
  return a[0]! !== b[0]! ? a[0]! > b[0]! : (a[1] ?? 0) >= (b[1] ?? 0);
};

/**
 * What the check step refuses (A16, A18, A20), or null. `pack` is the pack the run would install, with its glibc floor;
 * null when nothing is to be installed (or none is known yet), and then the floor is not asked. musl is refused either
 * way: no pack runs there.
 */
export function refuseMachine(facts: MachineFacts, pack: { glibc: string } | null): MachineFailure | null {
  const target = targetOf(facts);
  if (target === null) return machineFailure('unsupported', { os: facts.os, arch: facts.arch }, facts.userland32 ?? '');
  if (facts.unusualPath || [facts.home, facts.profile, facts.wrapper ?? ''].some(unquotable)) return machineFailure('unusual-home', { home: facts.home });
  if (target.platform === 'darwin') {
    if (facts.wrapper === null) return machineFailure('mac-no-maws');
    if (facts.status?.running !== true) return machineFailure('mac-not-running');
    return null;
  }
  if (facts.libc?.kind === 'musl') return machineFailure('old-glibc', { libc: 'musl' });
  if (pack !== null && (facts.libc === null || !versionAtLeast(facts.libc.version, pack.glibc))) return machineFailure('old-glibc', { found: facts.libc?.version ?? 'unknown', floor: pack.glibc });
  if (facts.userManager !== true) return machineFailure('no-user-manager');
  if (facts.unitUnreadable !== null) return machineFailure('other-profile', {}, `mawsd.service's profile could not be read: ${facts.unitUnreadable}`);
  for (const named of [facts.unitRunningProfile, facts.unitProfile]) {
    if (named !== null && named !== facts.profile) return machineFailure('other-profile', { profile: named });
  }
  return null;
}

/**
 * How the machine's build stands to the app's (A35, Interfaces 5): `absent`, `unknown` (no readable identity), `same` for
 * the same full commit before any order is asked, `older` or `newer` by the count on master, and `incomparable`
 * whenever either has no order (the app included) or two different commits share a count.
 */
export function orderBuilds(app: Identity | null, there: Installed): 'absent' | 'unknown' | 'same' | 'older' | 'newer' | 'incomparable' {
  if (there.state === 'absent') return 'absent';
  if (there.state === 'unknown') return 'unknown';
  return compareIdentity(there.identity, app);
}
