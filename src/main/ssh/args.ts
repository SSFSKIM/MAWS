// The command lines of the SSH connection (board ticket 934, docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M3, A11 and A16; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// - The master holds the connection and is the only process that may ask a question. Nothing is forwarded, whatever the
//   person's configuration says for their own terminals; a configured RemoteCommand would make ssh refuse any command.
//   The host check's floor is always on its command line, never left to the configuration, and so is everything that
//   would let the destination's key past known_hosts unchecked: a loopback exemption, an SSHFP record taken from DNS,
//   and Apple's proxy exemption (which covers ProxyJump, an implicit ProxyCommand there).
// - The evaluation is the master's own list with `-G` added and the host check's block left out: ssh evaluates `Match` against
//   the command it is given (`Match sessiontype none` applies to `-N`, a typed port changes what a `Match` sees), so
//   there is one list and no second, hand-written one to drift from it.
// - A channel fails closed: `-F /dev/null` keeps the person's configuration out of it and `ProxyCommand=/usr/bin/false`
//   kills any connection it would open itself, so with the master gone it exits 255 instead of signing in afresh. The
//   path is absolute: ssh runs a ProxyCommand through the shell, where a bare `false` is whatever PATH finds first.
// - A remote command is one of A16's three forms: the remote login shell is unknown (fish, csh), so nothing else.
import { destinationOf } from './target';
import type { RemoteCommand, SshTarget } from './types';

// `forkAfterAuthentication`: whether this ssh knows the option (OpenSSH 8.7 on; takesForkAfterAuthentication), which an
// older one refuses as fatal on the command line and in a config alike, so leaving it out there loses nothing.
type MasterPlace = { socket: string; configFile: string | null; forkAfterAuthentication: boolean };

const MASTER_OPTIONS = [
  'ControlPersist=no',
  'ConnectTimeout=20',
  'ServerAliveInterval=15',
  'ServerAliveCountMax=3',
  'RemoteCommand=none',
  'ClearAllForwardings=yes',
  'ForwardAgent=no',
  'ForwardX11=no',
  'PermitLocalCommand=no',
  'BatchMode=no', // a configured BatchMode yes would turn every question into a refusal
];
const NO_FORK = 'ForkAfterAuthentication=no'; // a configured fork (-f) would leave no master of ours to wait on or end

/**
 * The destination's host check: the floor (A11), and `proxyCommandExemption`, whether this ssh knows Apple's
 * NoHostAuthenticationForProxyCommand (its evaluation lists it), which any other ssh refuses as fatal.
 */
export type HostCheck = { floor: 'yes' | 'ask'; proxyCommandExemption: boolean };

// Each returns before ssh looks at known_hosts when the configuration turns it on (probed against a scratch sshd, Apple's
// OpenSSH 10.5: "Forcing accepting of host key for loopback/localhost", "… for ProxyCommand", a ProxyJump included).
const CHECK_OPTIONS = ['NoHostAuthenticationForLocalhost=no', 'VerifyHostKeyDNS=no'];
const PROXY_EXEMPTION = 'NoHostAuthenticationForProxyCommand=no';

function masterList(target: SshTarget, place: MasterPlace, check: HostCheck | null): string[] {
  const args: string[] = [];
  if (place.configFile !== null) args.push('-F', place.configFile);
  args.push('-M', '-S', place.socket, '-N', '-T');
  if (target.kind === 'typed' && target.port !== null) args.push('-p', String(target.port));
  for (const option of MASTER_OPTIONS) args.push('-o', option);
  if (place.forkAfterAuthentication) args.push('-o', NO_FORK);
  if (check !== null) {
    args.push('-o', `StrictHostKeyChecking=${check.floor}`);
    for (const option of CHECK_OPTIONS) args.push('-o', option);
    if (check.proxyCommandExemption) args.push('-o', PROXY_EXEMPTION);
  }
  args.push('--', destinationOf(target));
  return args;
}

export function masterArgs(target: SshTarget, place: MasterPlace, check: HostCheck): string[] {
  return masterList(target, place, check);
}

export function evaluationArgs(target: SshTarget, place: MasterPlace): string[] {
  return ['-G', ...masterList(target, place, null)];
}

/** `ssh -V`'s version (it prints to stderr), or null for a line it cannot read. */
export function readSshVersion(text: string): { major: number; minor: number } | null {
  const match = /OpenSSH_(\d+)\.(\d+)/.exec(text);
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : null;
}

/** Whether ssh knows ForkAfterAuthentication (OpenSSH 8.7 on); a version it cannot read counts as older. */
export function takesForkAfterAuthentication(version: { major: number; minor: number } | null): boolean {
  return version !== null && (version.major > 8 || (version.major === 8 && version.minor >= 7));
}

const CHANNEL_OPTIONS = ['ControlMaster=no', 'BatchMode=yes', 'ProxyCommand=/usr/bin/false', 'ForwardAgent=no', 'ForwardX11=no'];

export function channelArgs(target: SshTarget, socket: string, command: string): string[] {
  return ['-F', '/dev/null', '-S', socket, ...CHANNEL_OPTIONS.flatMap((option) => ['-o', option]), '-T', '--', destinationOf(target), command];
}

/** A request to the master (`-O exit`, `-O check`), read with no configuration so no `Match exec` runs again. */
export function controlArgs(target: SshTarget, socket: string, request: 'exit' | 'check'): string[] {
  return ['-F', '/dev/null', '-S', socket, '-O', request, '--', destinationOf(target)];
}

// A word in single quotes. A quote would end it, and a newline inside single quotes is refused by a csh login shell
// (`Unmatched '.`), so neither is carried: every remote command is one physical line.
function quoted(value: string): string {
  if (value.includes("'")) throw new Error('a remote command cannot carry a quote inside a quote (A16)');
  if (/[\n\r\0]/.test(value)) throw new Error('a remote command is one line: a csh login shell refuses a newline inside a quote (A16)');
  return `'${value}'`;
}

/** The one command string ssh sends, and the script for sh's stdin when the command is the third form. */
export function renderRemoteCommand(command: RemoteCommand): { command: string; stdin: string | null } {
  if ('script' in command) return { command: 'sh', stdin: command.script };
  if ('sh' in command) return { command: `sh -c ${quoted(command.sh)}`, stdin: null };
  if (!command.program.startsWith('/')) throw new Error('a remote program is named by its absolute path (A16)');
  return { command: [command.program, ...command.args].map(quoted).join(' '), stdin: null };
}
