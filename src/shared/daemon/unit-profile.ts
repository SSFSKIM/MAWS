// The profile a `mawsd.service` user unit runs, established or not (board ticket 934, Add machine over SSH:
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, A20; the root spec docs/charter.md, parent pin
// 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7). One rule, read in two places: the app's check over SSH (its probe
// script calls `unit_facts`, src/main/ssh-add/probe.ts) and `mawsd install --if-newer` under the install lock, which runs
// UNIT_PROFILE_SCRIPT on the machine itself (src/mawsd/install.ts), since what the check read is stale by then.
//
// Two profiles are read, and both must be the one being installed: the profile a running mawsd.service's main process
// has (`/proc/<MainPID>/environ`), and the one the unit is configured with, which a reload and restart would bring it up
// under: the user manager's own merged Environment (`systemctl --user show`), so a drop-in, another search path or several
// `Environment=` lines count as systemd counts them, the last assignment ruling. Whatever cannot be established prints
// `unit_unreadable` and is refused as of another profile: a query that fails (LoadState's included), a load state other
// than loaded or not-found, a unit file in the default place the manager has not loaded, files changed since it loaded
// them (NeedDaemonReload), any EnvironmentFile= at all, any drop-in of mawsd.service's own (one the manager lists, or a
// `mawsd.service.d/*.conf` on disk in the user unit paths, which a reload would apply even where NeedDaemonReload misses
// it), and a loaded unit that assigns MAWS_USER_DATA empty or not at all. A type-wide `service.d` drop-in is not refused.
// Nothing here reloads. Paths are compared as `join` leaves them. Written for any POSIX sh.
import { posix } from 'node:path';

/** The shell function: `say key value` lines for the unit, given `say` and `$config` (XDG_CONFIG_HOME's or ~/.config). */
export const UNIT_FACTS_SH = String.raw`unit_facts() {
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
}`;

/** A whole script printing the same lines, where a systemd user manager answers; nothing where none does. */
export const UNIT_PROFILE_SCRIPT = String.raw`unit_profile() {
  say() { printf '%s=%s\n' "$1" "$2"; }
  case "$XDG_CONFIG_HOME" in /*) config=$XDG_CONFIG_HOME ;; *) config=$HOME/.config ;; esac
  ${UNIT_FACTS_SH}
  if systemctl --user show-environment >/dev/null 2>&1; then
    say user_manager yes
    unit_facts
  fi
  return 0
}
unit_profile </dev/null
exit 0
`;

/** What the unit's lines establish. `unitProfile`: the configured profile; `unitRunningProfile`: the running process's. */
export type UnitProfileFacts = { unitProfile: string | null; unitRunningProfile: string | null; unitUnreadable: string | null };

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

/** The `key=value` lines read by key, the last of a repeated key ruling; `unit_unreadable` lines kept in order. */
export function readUnitLines(stdout: string): { values: Map<string, string>; unreadables: string[] } {
  const values = new Map<string, string>();
  const unreadables: string[] = [];
  for (const line of stdout.split('\n')) {
    const at = line.indexOf('=');
    if (at <= 0) continue;
    values.set(line.slice(0, at), line.slice(at + 1));
    if (line.slice(0, at) === 'unit_unreadable') unreadables.push(line.slice(at + 1));
  }
  return { values, unreadables };
}

/** The unit's two profiles and every thing of it that could not be established. */
export function unitProfileOf(values: Map<string, string>, unreadables: readonly string[]): UnitProfileFacts {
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

/**
 * A unit whose file was written and not yet read by the manager, and nothing else amiss: what an install killed in between
 * leaves (RW11 H5). What the manager holds, and would start, is established all the same; the installer of an update reads
 * the file again where it is its own (src/mawsd/update.ts).
 */
export const onlyUnread = ({ unitUnreadable }: UnitProfileFacts): boolean => unitUnreadable === 'NeedDaemonReload yes (its files changed since they were loaded)';

/** Why the unit is not established as `profile`'s, or null: `profile` names the other profile it runs, when one is named. */
export function unitProfileRefusal(unit: UnitProfileFacts, profile: string): { profile: string | null; why: string } | null {
  if (unit.unitUnreadable !== null) return { profile: null, why: `mawsd.service's profile could not be read: ${unit.unitUnreadable}` };
  for (const named of [unit.unitRunningProfile, unit.unitProfile]) {
    if (named !== null && named !== normalPath(profile)) return { profile: named, why: `mawsd.service runs the profile ${named}` };
  }
  return null;
}
