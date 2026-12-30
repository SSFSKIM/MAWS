// `ssh.*`'s handlers (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M5, §10, Interfaces 6 and 7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7).
//
// The hosts of the person's SSH config, each with the machine this Mac added it as while the org lists that machine, and the
// run's commands, passed to the one run with the asking window. `ssh.add.changed` goes out at every change of the run. A link
// whose machine the org doesn't list any more is dropped as the hosts are read and as the head moves. The answer to one of ssh's
// questions goes to the run and is never logged.
// Without an org session (MAWS_DEV_ORG) there is no run: every start and run command is refused `busy`, and the status
// is null. Electron-free: main injects its register, emit, the config's hosts, the head and the machines.
import { ipcError } from '@shared/ipc/errors';
import type { CommandName } from '@shared/ipc/schema';
import type { MachineRef } from '@shared/machine/ref';
import type { SshAddStatus, SshHosts } from '@shared/ipc/schema/ssh';
import { CommandFailure, type MainHandler } from '../ipc/router';
import type { EnrollHead } from '../org/enroll-port';
import type { ConfigHost } from '../ssh';
import { listedLinks, type LinkRecord, type Links } from './links';
import { TargetRefused, type SshAddRun } from './run';

type Register = <N extends CommandName>(name: N, handler: MainHandler<N>) => void;

export interface SshAddHandlersDeps {
  register: Register;
  emit(name: 'ssh.add.changed', payload: SshAddStatus): void;
  /** The run; null without an org session. */
  run: SshAddRun | null;
  links: Links;
  /** `listConfigHosts` over the person's ~/.ssh/config, read at each ask. */
  hosts(): { hosts: ConfigHost[]; problem: string | null };
  /** The verified head this Mac holds; null signed out. */
  head(): Promise<EnrollHead | null>;
  onHeadChanged(listener: () => void): () => void;
  log(line: string): void;
}

const NO_SESSION = 'MAWS_DEV_ORG is in force';

export function registerSshAddHandlers(deps: SshAddHandlersDeps): { dispose(): void } {
  const { register, run, links } = deps;

  /** The links the org still lists (dropping the rest; none dropped signed out). */
  async function listed(): Promise<{ head: EnrollHead | null; links: LinkRecord[] }> {
    const head = await deps.head();
    return { head, links: listedLinks(links, head) };
  }

  register('ssh.hosts', async (): Promise<SshHosts> => {
    const { hosts, problem } = deps.hosts();
    const { head, links: kept } = await listed();
    return {
      hosts: hosts.map((host) => {
        const link = kept.find((l) => 'alias' in l.host && l.host.alias === host.alias);
        const name = link === undefined || head === null ? null : (head.lists(link.ref)?.name ?? null);
        return { ...host, machine: link === undefined || name === null ? null : { ref: link.ref as MachineRef, name } }; // the links file's schema holds a ref to MachineRefSchema's own grammar
      }),
      problem,
    };
  });

  if (run === null) {
    register('ssh.add.start', () => ({ ok: false, reason: 'busy', detail: NO_SESSION }));
    register('ssh.add.status', () => null);
    register('ssh.add.checkName', () => ({ ok: false, reason: 'busy', detail: NO_SESSION }));
    register('ssh.add.install', () => ({ ok: false, reason: 'busy', detail: NO_SESSION }));
    register('ssh.add.answer', () => undefined);
    register('ssh.add.approve', () => undefined);
    register('ssh.add.cancel', () => undefined);
  } else {
    register('ssh.add.start', async (input, { client }) => {
      try {
        return await run.start(input, client.id);
      } catch (error) {
        if (error instanceof TargetRefused) throw new CommandFailure(ipcError('invalid_input', error.message));
        throw error;
      }
    });
    register('ssh.add.status', () => run.status());
    register('ssh.add.checkName', (input) => run.checkName(input));
    register('ssh.add.install', (input) => run.install(input));
    register('ssh.add.answer', (input) => run.answer(input)); // never logged (A15)
    register('ssh.add.approve', (input) => run.approve(input));
    register('ssh.add.cancel', (input) => run.cancel(input));
  }

  const offs = [
    deps.onHeadChanged(() => void listed().catch((error: unknown) => deps.log(`ssh-add: the links did not read: ${(error as Error).message}`))),
    ...(run === null ? [] : [run.onChanged((status) => deps.emit('ssh.add.changed', status))]),
  ];
  return { dispose: () => offs.forEach((off) => off()) };
}
