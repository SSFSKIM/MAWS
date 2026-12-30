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
// Under a csh-family login shell a '!' is flagged as well (`unusual_path=bang`): csh reads it as history even inside
// single quotes, so every command naming the path would fail there.
// A20's profile is refused unless it is established, by the rule `mawsd install --if-newer` applies again under the
// install lock: the script's unit lines and their reading are src/shared/daemon/unit-profile.ts's (`unit_facts`).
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
import { normalPath, UNIT_FACTS_SH, unitProfileOf, unitProfileRefusal } from '@shared/daemon/unit-profile';
import { compareIdentity } from '../../../scripts/build-identity.mjs';
import { SshTimeout, type SshFailure, type SshSession } from '../ssh';
import { remoteCommand, unquotable } from './commands';
import { machineFailure, type Enrollment, type Identity, type Installed, type MachineFacts, type MachineFailure } from './types';

/** The bound on the login shell's Claude Code lookup, in seconds. */
const LOOKUP_S = 10;

// Whether Claude Code is there, for what an add says of it: it may take the login shell's ten seconds.
const CLAUDE_SH = String.raw`  claude=no
  if [ -x "$HOME/.local/bin/claude" ] || command -v claude >/dev/null 2>&1; then
    claude=yes
  else
    # A csh takes no -l beside -c and has no command -v: it reads .cshrc for -c, and which is its own.
    case "$shell" in csh|tcsh|*/csh|*/tcsh) set -- -c 'which claude' ;; *) set -- -l -c 'command -v claude' ;; esac
    # The lookup runs in a process group of its own, so what its startup files start ends with it: setsid where
    # there is one, else job control (a sh without it, dash with no terminal, leaves only the shell to end).
    if command -v setsid >/dev/null 2>&1; then
      setsid "$shell" "$@" >/dev/null 2>&1 </dev/null &
    else
      set -m 2>/dev/null
      "$shell" "$@" >/dev/null 2>&1 </dev/null &
      set +m 2>/dev/null
    fi
    lookup=$!
    ( sleep ${LOOKUP_S}; kill -9 "-$lookup" || kill -9 "$lookup" ) >/dev/null 2>&1 </dev/null &
    watch=$!
    { wait "$lookup"; } 2>/dev/null
    code=$?
    kill "$watch" 2>/dev/null
    kill -9 "-$lookup" 2>/dev/null
    if [ "$code" -eq 0 ]; then claude=yes; elif [ "$code" -gt 128 ]; then claude=unknown; fi # ended by a signal: the bound
  fi
  say claude "$claude"`;

/** What a release's own node prints of its package.json, for `identityOf`. */
export const IDENTITY_JS = 'let m = null; try { m = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).mawsd ?? null; } catch {} process.stdout.write(JSON.stringify(m))';

/** The script: `more` prints further lines of its own (../upkeep/look.ts), with `say`, `$os`, `$config`, `$profile` and `$current` given. */
export const probeScript = ({ claude = '', more = '' }: { claude?: string; more?: string } = {}): string => String.raw`probe() {
  say() { printf '%s=%s\n' "$1" "$2"; }
  ${UNIT_FACTS_SH}
  os=$(uname -s 2>/dev/null)
  say os "$os"
  say arch "$(uname -m 2>/dev/null)"
  say user "$(id -un 2>/dev/null)"
  case "$XDG_CONFIG_HOME" in /*) config=$XDG_CONFIG_HOME ;; *) config=$HOME/.config ;; esac
  if [ "$os" = Darwin ]; then profile="$HOME/Library/Application Support/MAWS"; else profile="$config/MAWS"; fi
  nl='
'
  case "$HOME$profile" in *"$nl"*|*"'"*) say unusual_path yes; return 0 ;; esac
  shell=$SHELL
  [ -n "$shell" ] || shell=/bin/sh
  case "$shell" in csh|tcsh|*/csh|*/tcsh) case "$HOME$profile" in *!*) say unusual_path bang; return 0 ;; esac ;; esac
  say home "$HOME"
  if [ -d "$HOME" ] && [ -w "$HOME" ]; then say home_writable yes; else say home_writable no; fi
  say free_kb "$(df -Pk "$HOME" 2>/dev/null | awk 'NR == 2 { print $4 }')"
  say profile "$profile"
  current="$HOME/.local/share/maws/mawsd/current"
  wrapper="$profile/mawsd/bin/mawsd"
  if [ -f "$wrapper" ] && [ -x "$wrapper" ]; then say wrapper "$wrapper"; fi
  if [ -f "$profile/machine.json" ]; then
    say identity_ref "$(sed -n 's/.*"ref"[[:space:]]*:[[:space:]]*"\([A-Za-z0-9_-]*\)".*/\1/p' "$profile/machine.json" | head -n 1)"
  fi
${claude}
${more}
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
    unit_facts
  else
    say user_manager no
  fi
  linger=$(loginctl show-user "$(id -un)" --property=Linger --value 2>/dev/null) && say linger "$linger"
  if [ -L "$current" ]; then
    say installed link
    identity=$("$current/runtime/bin/node" -e '${IDENTITY_JS}' "$current/package.json" 2>/dev/null) && say installed_identity "$identity"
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
export const PROBE_SCRIPT = probeScript({ claude: CLAUDE_SH });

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

const UNUSUAL: Readonly<Record<string, string>> = {
  yes: 'the home or the profile holds a newline or a single quote',
  bang: "the home or the profile holds a '!' under a csh login shell, which reads it as history even inside quotes",
};
const yesNo = (value: string | undefined): boolean | null => (value === 'yes' ? true : value === 'no' ? false : null);

export function identityOf(json: string | undefined): Identity | null {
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
    ...unitProfileOf(values, stdout.split('\n').flatMap((line) => (line.startsWith('unit_unreadable=') ? [line.slice('unit_unreadable='.length)] : []))),
    profile: values.has('profile') ? normalPath(values.get('profile')!) : '',
    wrapper: values.get('wrapper') ? normalPath(values.get('wrapper')!) : null,
    unusualPath: UNUSUAL[values.get('unusual_path') ?? ''] ?? null,
    userland32: os === 'Linux' ? userland32Of(values, libc) : null,
    ref: identityRef !== undefined && REF.test(identityRef) ? identityRef : null,
    installed: installedOf(values, os),
    status: null,
    keys: null,
    claude: values.get('claude') === 'yes' ? true : values.get('claude') === 'unknown' ? null : false,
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

// What a command that did not answer as it should printed, its exit first, redacted whole and then bounded.
function diagnose(what: string, ran: { code: number; stdout: string; stderr: string } | null, redact: (text: string) => string): string {
  if (ran === null) return `${what} did not answer within ${STATUS_MS / 1000} s`;
  const printed = redact(`${ran.stderr}\n${ran.stdout}`).trim();
  return `${what} exited ${ran.code}${printed === '' ? '' : `: ${printed.length > DIAGNOSTIC ? `…${printed.slice(-DIAGNOSTIC)}` : printed}`}`;
}

/**
 * The machine's facts. A command that did not answer as it should is read for what it did print, and said in
 * `diagnostic`: the script's exit other than 0 (whose facts are then mostly unknown, and refused as such), a wrapper's
 * status other than 0 or 3 (or a running answer on exit 3), a keys other than 0, or a wrapper that outlived its bound (a mawsd that does not answer is
 * one that is not running). A lost connection is the session's failure, and passes through. The facts are read from the
 * bytes as printed; `redact` applies only to the diagnostic's copy, whole, before it is bounded.
 */
export async function probeMachine(session: SshSession, redact: (text: string) => string = (text) => text): Promise<MachineFacts> {
  let script: { code: number; stdout: string; stderr: string };
  try {
    script = await session.run({ script: PROBE_SCRIPT }, { timeoutMs: PROBE_MS });
  } catch (error) {
    // a machine that stalls the check (a home on a hung mount, say) ends it; ssh's channel failed to finish, said so
    if (error instanceof SshTimeout) throw { reason: 'connection-lost', technical: `the check of the machine did not finish within ${PROBE_MS / 1000} s` } satisfies SshFailure;
    throw error;
  }
  const facts = readProbe(script.code === 0 ? script.stdout : '');
  const notes: string[] = script.code === 0 ? [] : [diagnose('the probe script', script, redact)];
  if (facts.claude === null) notes.push(`the login shell's Claude Code lookup did not finish within ${LOOKUP_S} s`);
  const done = (over: Partial<MachineFacts>) => ({ ...facts, ...over, diagnostic: notes.length === 0 ? null : notes.join('\n') });
  const { wrapper } = facts;
  if (wrapper === null || !wrapper.startsWith('/') || unquotable(wrapper)) return done({});
  const status = await bounded(session, wrapper, 'status');
  // Said when it is not an answer of exit 0 or 3, or is a running answer on another exit than 0.
  const contradicted = status !== null && status.code !== 0 && (lastJson(status.stdout) as { running?: unknown } | null)?.running === true;
  if (status === null || (status.code !== 0 && status.code !== 3) || contradicted) notes.push(diagnose('mawsd status --json', status, redact));
  const read = status === null ? { running: false, commit: null, ref: facts.ref } : readStatus(status, facts.ref);
  if (!read.running) return done({ status: read, ref: read.ref });
  const keys = await bounded(session, wrapper, 'keys');
  if (keys === null || keys.code !== 0) notes.push(diagnose('mawsd keys --json', keys, redact));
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
  if (facts.unusualPath !== null || [facts.home, facts.profile, facts.wrapper ?? ''].some(unquotable)) return machineFailure('unusual-home', { home: facts.home }, facts.unusualPath ?? '');
  if (target.platform === 'darwin') {
    if (facts.wrapper === null) return machineFailure('mac-no-maws');
    if (facts.status?.running !== true) return machineFailure('mac-not-running');
    return null;
  }
  if (facts.libc?.kind === 'musl') return machineFailure('old-glibc', { libc: 'musl' });
  if (pack !== null && (facts.libc === null || !versionAtLeast(facts.libc.version, pack.glibc))) return machineFailure('old-glibc', { found: facts.libc?.version ?? 'unknown', floor: pack.glibc });
  if (facts.userManager !== true) return machineFailure('no-user-manager');
  const unit = unitProfileRefusal(facts, facts.profile);
  if (unit !== null) return unit.profile === null ? machineFailure('other-profile', {}, unit.why) : machineFailure('other-profile', { profile: unit.profile });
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
