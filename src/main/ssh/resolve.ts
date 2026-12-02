// ssh's own evaluation of the picked host, and the floor under the host check (board ticket 934,
// docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md, M3, A11; the root spec docs/charter.md, parent pin
// 254d00aa419ca4504aa17c4582d583837fca6990 at 5fc131cb7).
//
// Run once, after the person picks a host, as the first act of Connecting: the master's own argument list with `-G`
// (args.ts), so a `Match` on the session type or the port resolves as it will for the master. A `Match exec` command
// runs here, as it would a moment later when ssh connects. The floor: `yes` where ssh says `true`, `ask` for anything
// weaker (`ask`, `accept-new`, `false`, `off`), always passed to the master explicitly. A known_hosts that keeps nothing
// (every user file `/dev/null`) is reported, since nothing ssh "accepts" there is ever recognised again.
import { evaluationArgs, readSshVersion, takesForkAfterAuthentication, type HostCheck } from './args';
import { classifySshFailure } from './failures';
import { collect, endProcess, failure, holdGroup, isSshFailure } from './process';
import type { ResolvedHost, SshDeps, SshTarget } from './types';

/**
 * The evaluation with the names ssh uses for the destination in its questions (its HostName and HostKeyAlias), and the
 * host check the master is given: its floor, and whether this ssh knows Apple's proxy exemption (`-G` lists every
 * option the client knows, so a listed `nohostauthenticationforproxycommand` is one it will take).
 */
export type Evaluation = { resolved: ResolvedHost; names: string[]; check: HostCheck };

export function readEvaluation(stdout: string): Evaluation | null {
  const values = new Map<string, string>();
  for (const line of stdout.split('\n')) {
    const space = line.indexOf(' ');
    if (space > 0 && !values.has(line.slice(0, space))) values.set(line.slice(0, space), line.slice(space + 1).trim());
  }
  const hostname = values.get('hostname');
  const user = values.get('user');
  const port = Number(values.get('port'));
  if (!hostname || !user || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  const proxyJump = values.get('proxyjump');
  const knownHosts = (values.get('userknownhostsfile') ?? '').split(/\s+/).filter(Boolean);
  const alias = values.get('hostkeyalias');
  const floor = values.get('stricthostkeychecking') === 'true' ? 'yes' : 'ask';
  return {
    resolved: {
      hostname,
      user,
      port,
      proxyJump: proxyJump === undefined || proxyJump === 'none' ? null : proxyJump,
      floor,
      keepsHostKeys: knownHosts.some((file) => file !== '/dev/null'),
    },
    names: alias === undefined || alias === 'none' ? [hostname] : [hostname, alias],
    check: { floor, proxyCommandExemption: values.has('nohostauthenticationforproxycommand') },
  };
}

/** The evaluation for a session's master on `socket` (the session passes its own; alone, no control path). */
export async function evaluate(target: SshTarget, deps: SshDeps, place: { socket: string; forkAfterAuthentication: boolean }, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Evaluation> {
  const child = deps.spawn(deps.program, evaluationArgs(target, { ...place, configFile: deps.configFile ?? null }), {
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: true,
  });
  holdGroup(child);
  const stop = () => void endProcess(child, true);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  try { // collect() returns only once the child is gone (bounded), so a stopped evaluation is joined, not left running
    const { code, stdout, stderr, error } = await collect(child);
    if (signal?.aborted) throw failure('cancelled', '');
    if (error !== null) throw failure('connection-lost', error.message);
    if (code !== 0) throw classifySshFailure(stderr, null);
    const evaluation = readEvaluation(stdout);
    if (evaluation === null) throw failure('connection-lost', `ssh -G gave no host, user and port\n${stderr}`.trim());
    return evaluation;
  } catch (error) {
    throw isSshFailure(error) ? error : failure('connection-lost', String(error));
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

/**
 * Whether this ssh takes ForkAfterAuthentication, read once from `ssh -V` through the same spawner, joined as the
 * evaluation is when stopped. A version it cannot read, or a `-V` that fails, counts as older: the option is left out.
 */
export async function takesForkOption(deps: SshDeps, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<boolean> {
  const child = deps.spawn(deps.program, ['-V'], { env, stdio: ['ignore', 'ignore', 'pipe'], detached: true });
  holdGroup(child);
  const stop = () => void endProcess(child, true);
  signal?.addEventListener('abort', stop, { once: true });
  if (signal?.aborted) stop();
  try {
    const { code, stderr, error } = await collect(child);
    if (signal?.aborted) throw failure('cancelled', '');
    if (error !== null || code !== 0) return false; // a -V that failed says nothing of the version
    return takesForkAfterAuthentication(readSshVersion(stderr));
  } finally {
    signal?.removeEventListener('abort', stop);
  }
}

export async function resolveHost(target: SshTarget, deps: SshDeps, signal?: AbortSignal): Promise<ResolvedHost> {
  const forkAfterAuthentication = await takesForkOption(deps, deps.env, signal);
  return (await evaluate(target, deps, { socket: 'none', forkAfterAuthentication }, deps.env, signal)).resolved;
}
