// The service of MAWS on a machine this Mac reaches over SSH (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-
// update-design.md, "A silent machine that is linked over SSH"): what is there, read and changed by nothing and waking
// nothing, and the two fixed lines that start or restart it.
//
// - It is read from the disk, the kernel and the system's service manager; no mawsd is needed. Of the machine's own key only
//   the id is read (its file holds the key). `mawsd status` is never asked: its answer wakes the engine host.
// - A process is named by what the system calls it: systemd's invocation of the unit, or a pid with its start on a Mac.
//   Another one is another process, whatever its number.
// - An act is one script over one channel: it reads the ref, the key and the unit's profile again, compares, and runs the one
//   line, holding the installs' own lock, so that two people's presses and an update there take turns. The only words in it
//   that are not this file's are the ref and the keys of the org's state and the process a look named, each held to its
//   grammar before the script is made. It has no line that ends a process: a restart is the service manager's.
import { UNIT_FACTS_SH } from '@shared/daemon/unit-profile';
import { DEFAULT_LABEL } from '../../mawsd/units/unit';
import type { SshSession } from '../ssh';
import { SshTimeout, type SshFailure } from '../ssh';
import { remoteCommand } from '../ssh-add/commands';
import { IDENTITY_JS, identityOf, probeScript, readProbe, PROBE_MS } from '../ssh-add/probe';
import type { Identity, MachineFacts } from '../ssh-add/types';

/** `failing`: the system would start it again by itself, and it ends each time. `elsewhere`: it runs from no release of ours. */
export type Service =
  | { is: 'runs'; process: string; release: string | null; elsewhere: boolean }
  | { is: 'stopped'; failing: boolean }
  | { is: 'none'; why: 'no-service' | 'not-loaded' };
/** `current`: the release that is current. `identity`: of the one that runs, else of that one; null: it can't be read. */
export interface MachineThere { facts: MachineFacts; key: string | null; service: Service; current: string | null; identity: Identity | null }

const RELEASE = /^[0-9A-Za-z][0-9A-Za-z.+_-]{0,127}$/;
const INVOCATION = /^[0-9a-f]{32}$/;
const MAC_PROCESS = /^\d{1,10}@[A-Za-z0-9_]{1,64}$/;
const ID = /^[A-Za-z0-9_-]{1,128}$/;

// Its id alone leaves the file.
const KEY_SH = String.raw`  key=
  key_file="$profile/mawsd/endpoint/machine-key.json"
  if [ -r "$key_file" ]; then key=$(sed -n 's/.*"keyId"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9_-]*\)".*/\1/p' "$key_file" 2>/dev/null | head -n 1); fi`;
const MAC_SH = String.raw`    target="gui/$(id -u)/${DEFAULT_LABEL}"
    mac_process() {
      mac_pid=$(printf '%s\n' "$1" | sed -n 's/^[[:space:]]*pid = \([0-9][0-9]*\)$/\1/p' | head -n 1)
      [ -z "$mac_pid" ] || printf '%s@%s' "$mac_pid" "$(LC_ALL=C ps -o lstart= -p "$mac_pid" 2>/dev/null | tr -c 'A-Za-z0-9\n' '_' | head -n 1)"
    }`;

const SERVICE_SH = `${KEY_SH}
  say key "$key"
  if [ "$os" = Darwin ]; then
${MAC_SH}
    if printed=$(launchctl print "$target" 2>/dev/null); then
      say mac_job loaded
      say mac_profile "$(printf '%s\\n' "$printed" | sed -n 's/^[[:space:]]*MAWS_USER_DATA => //p' | head -n 1)"
      say mac_process "$(mac_process "$printed")"
      say mac_exit "$(printf '%s\\n' "$printed" | sed -n 's/^[[:space:]]*last exit code = \\([0-9][0-9]*\\).*/\\1/p' | head -n 1)"
    elif [ -f "$HOME/Library/LaunchAgents/${DEFAULT_LABEL}.plist" ]; then
      say mac_job unloaded
    else
      say mac_job none
    fi
  elif [ "$os" = Linux ]; then
    show() { systemctl --user show mawsd.service -p "$1" --value 2>/dev/null; }
    say service_state "$(show ActiveState)"
    say service_sub "$(show SubState)"
    say service_invocation "$(show InvocationID)"
    service_pid=$(show MainPID)
    say service_pid "$service_pid"
    releases=$(cd "$HOME/.local/share/maws/mawsd/releases" 2>/dev/null && pwd -P)
    case "$service_pid" in
      ''|0|*[!0-9]*) ;;
      *)
        exe=$(readlink "/proc/$service_pid/exe" 2>/dev/null)
        case "$exe" in "$releases"/*) exe=\${exe#"$releases"/}; [ -z "$releases" ] || {
          release=\${exe%%/*}
          say service_release "$release"
          identity=$("$releases/$release/runtime/bin/node" -e '${IDENTITY_JS}' "$releases/$release/package.json" 2>/dev/null) && say service_identity "$identity"
        } ;; esac
        ;;
    esac
    [ ! -L "$current" ] || say current_release "$(basename "$(readlink "$current")")"
  fi`;
export const SERVICE_SCRIPT = probeScript({ more: SERVICE_SH });

const release = (value: string | undefined): string | null => (value !== undefined && RELEASE.test(value) ? value : null);

export function readService(stdout: string): MachineThere {
  const values = new Map<string, string>();
  for (const line of stdout.split('\n')) if (line.indexOf('=') > 0) values.set(line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1));
  const facts = readProbe(stdout);
  const key = values.get('key') ?? '';
  const there = (service: Service): MachineThere => {
    const lies = facts.installed.state === 'identified' ? facts.installed.identity : null;
    return { facts, key: ID.test(key) ? key : null, service, current: release(values.get('current_release')), identity: service.is === 'runs' ? identityOf(values.get('service_identity')) : lies };
  };
  if (facts.os === 'Darwin') {
    const job = values.get('mac_job');
    if (job !== 'loaded') return there({ is: 'none', why: job === 'unloaded' ? 'not-loaded' : 'no-service' });
    const profile = values.get('mac_profile') ?? '';
    facts.unitProfile = profile === '' ? null : profile;
    if (profile === '') facts.unitUnreadable = 'launchd names no profile for it';
    const process = values.get('mac_process') ?? '';
    if (MAC_PROCESS.test(process)) return there({ is: 'runs', process, release: null, elsewhere: false });
    return there({ is: 'stopped', failing: !['', '0'].includes(values.get('mac_exit') ?? '') }); // launchd starts one again that ended with a fault
  }
  const state = values.get('service_state') ?? '';
  const pid = Number(values.get('service_pid'));
  const invocation = values.get('service_invocation') ?? '';
  const runs = release(values.get('service_release'));
  if (pid > 0 && INVOCATION.test(invocation)) return there({ is: 'runs', process: invocation, release: runs, elsewhere: runs === null });
  if (facts.unitProfile === null && facts.unitUnreadable === null) return there({ is: 'none', why: 'no-service' });
  return there({ is: 'stopped', failing: state === 'failed' || values.get('service_sub') === 'auto-restart' });
}

/** The release that is there: the one whose files the service has open, else the current one; `elsewhere` for a process of none of ours. */
export const releaseThere = ({ service, current }: MachineThere): string | null => (service.is === 'runs' ? (service.elsewhere ? 'elsewhere' : service.release) : current);

/** `<version>-<commit>-<content>`. */
export function buildOfRelease(name: string | null): { version: string; commit: string } | null {
  const read = /^(.+)-([0-9a-f]{7,40})-[0-9A-Za-z]+$/.exec(name ?? '');
  return read === null ? null : { version: read[1]!, commit: read[2]! };
}

export async function readThere(session: SshSession): Promise<MachineThere & { failed: string | null }> {
  try {
    const ran = await session.run({ script: SERVICE_SCRIPT }, { timeoutMs: PROBE_MS });
    return { ...readService(ran.code === 0 ? ran.stdout : ''), failed: ran.code === 0 ? null : `the check exited ${ran.code}: ${ran.stderr.slice(-4_000)}` };
  } catch (error) {
    if (error instanceof SshTimeout) throw { reason: 'connection-lost', technical: `the check of the machine did not finish within ${PROBE_MS / 1000} s` } satisfies SshFailure;
    throw error;
  }
}

/** One that just started opens its socket after a moment; one that hangs never says a word. */
const ANSWERS_WITHIN_MS = 15_000;
const ASK_EVERY_MS = 1_000;

/**
 * Whether the mawsd that runs answers in time: by its own command for its keys, which wakes no other part. Exit 3 is its
 * word for a mawsd that said nothing to a hello, and 1 for a question that was never answered, but for a refusal in
 * another protocol, which is an answer.
 */
export async function answers(session: SshSession, wrapper: string, { now, sleep }: { now(): number; sleep(ms: number): Promise<void> }): Promise<boolean> {
  const until = now() + ANSWERS_WITHIN_MS;
  for (;;) {
    let ran: { code: number; stderr: string } | null = null;
    try {
      ran = await session.run(remoteCommand({ program: wrapper, args: ['keys', '--json'] }), { timeoutMs: ANSWERS_WITHIN_MS });
    } catch (error) {
      if (!(error instanceof SshTimeout)) throw error;
    }
    if (ran !== null && ran.code !== 3 && (ran.code !== 1 || ran.stderr.includes('refused the hello'))) return true;
    if (now() + ASK_EVERY_MS >= until) return false;
    await sleep(ASK_EVERY_MS);
  }
}

// ---- The two lines ------------------------------------------------------------------------------------------------------

export type ServiceAct = { act: 'start' } | { act: 'restart'; process: string };
/** `runs`: a start found it running; `another`: a restart found another process than the one that didn't answer. */
export type Acted = 'started' | 'runs' | 'another' | 'another-ref' | 'another-key' | 'other-profile' | 'busy' | 'failed';
const ACTED: readonly string[] = ['started', 'runs', 'another', 'another-ref', 'another-key', 'other-profile', 'busy', 'failed'];
/** Longer than a stop may take there (systemd waits 90 s for one that hangs), with the wait for the lock. */
export const ACT_MS = 150_000;

const LINUX_ACT_SH = String.raw`    ${UNIT_FACTS_SH}
    show() { systemctl --user show mawsd.service -p "$1" --value 2>/dev/null; }
    locked() {
      flock --exclusive --timeout 20 9 || { did busy; return 0; }
      facts=$(unit_facts)
      printf '%s\n' "$facts" | grep -v '^unit_unreadable=NeedDaemonReload yes ' | grep -q '^unit_unreadable=' && { did other-profile; return 0; }
      running=$(printf '%s\n' "$facts" | sed -n 's/^unit_running_profile=//p')
      [ -z "$running" ] || [ "$running" = "$profile" ] || { did other-profile; return 0; }
      environment=" $(show Environment) "
      case "$environment" in
        *MAWS_USER_DATA=*MAWS_USER_DATA=*) did other-profile; return 0 ;;
        *" MAWS_USER_DATA=$profile "*|*" \"MAWS_USER_DATA=$profile\" "*) ;;
        *) did other-profile; return 0 ;;
      esac
      pid=$(show MainPID)
      case "$pid" in ''|*[!0-9]*) pid=0 ;; esac
      if [ "$act" = start ]; then
        [ "$pid" = 0 ] || { did runs; return 0; }
        [ "$(show ActiveState)" != failed ] || systemctl --user reset-failed mawsd.service
        systemctl --user start mawsd.service 9>&- && did started || did failed
      else
        [ "$pid" != 0 ] && [ "$(show InvocationID)" = "$process" ] || { did another; return 0; }
        systemctl --user restart mawsd.service 9>&- && did started || did failed
      fi
      return 0
    }
    command -v flock >/dev/null 2>&1 || { echo "this machine has no flock" >&2; did failed; return 0; }
    locked 9>>"$HOME/.local/share/maws/mawsd/install.lock" || did failed`;
const MAC_ACT_SH = String.raw`${MAC_SH}
    printed=$(launchctl print "$target" 2>/dev/null) || { did other-profile; return 0; }
    [ "$(printf '%s\n' "$printed" | sed -n 's/^[[:space:]]*MAWS_USER_DATA => //p' | head -n 1)" = "$profile" ] || { did other-profile; return 0; }
    runs=$(mac_process "$printed")
    if [ "$act" = start ]; then
      [ -z "$runs" ] || { did runs; return 0; }
      launchctl kickstart "$target" && did started || did failed
    else
      [ "$runs" = "$process" ] || { did another; return 0; }
      launchctl kickstart -k "$target" && did started || did failed
    fi`;

/** `keys`: the ids of the keys the org has for the machine, one of which must be the one on its disk. */
export function serviceScript(platform: 'linux' | 'darwin', { ref, keys }: { ref: string; keys: readonly string[] }, act: ServiceAct): string {
  const process = act.act === 'restart' ? act.process : '';
  if (!ID.test(ref) || keys.length === 0 || !keys.every((each) => ID.test(each)) || (act.act === 'restart' && !(platform === 'linux' ? INVOCATION : MAC_PROCESS).test(process))) throw new Error('a line for another machine is made of nothing but its ref, its keys and a process of it');
  return `act() {
  say() { printf '%s=%s\\n' "$1" "$2"; }
  did() { say did "$1"; }
  act=${act.act}
  process=${process}
  case "$XDG_CONFIG_HOME" in /*) config=$(printf '%s' "$XDG_CONFIG_HOME" | tr -s /); config=\${config%/} ;; *) config=$HOME/.config ;; esac
  profile="${platform === 'darwin' ? '$HOME/Library/Application Support/MAWS' : '$config/MAWS'}"
  ref=$(sed -n 's/.*"ref"[[:space:]]*:[[:space:]]*"\\([A-Za-z0-9_-]*\\)".*/\\1/p' "$profile/machine.json" 2>/dev/null | head -n 1)
${KEY_SH}
  [ "$ref" = ${ref} ] || { did another-ref; return 0; }
  case "$key" in ${keys.join('|')}) ;; *) did another-key; return 0 ;; esac
${platform === 'linux' ? LINUX_ACT_SH : MAC_ACT_SH}
}
act </dev/null
exit 0
`;
}

/** What the script answered; null: nothing, so nobody knows. */
export function readActed(stdout: string): Acted | null {
  const did = /^did=(.*)$/m.exec(stdout)?.[1] ?? '';
  return ACTED.includes(did) ? (did as Acted) : null;
}
