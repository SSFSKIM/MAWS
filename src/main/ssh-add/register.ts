// `ssh.*`'s handlers (board ticket 934, Add machine over SSH: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M5, §10, Interfaces 6 and 7; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990 at
// 5fc131cb7).
//
// The hosts of the person's SSH config, each with the machine this Mac added it as while the org lists that machine; the
// links, each with whether to offer Update mawsd (§10's rule, links.ts, computed here so the window holds none of it);
// and the run's commands, passed to the one run with the asking window. `ssh.add.changed` goes out at every change of the
// run; `ssh.links.changed` whenever what `ssh.links` says moves: a link written or dropped, the held head moved, or a
// machine's connection or build changed. The answer to one of ssh's questions goes to the run and is never logged.
// Without an org session (MAWS_DEV_ORG) there is no run: every start and run command is refused `busy`, and the status
// is null. Electron-free: main injects its register, emit, the config's hosts, the head and the machines.
import { ipcError } from '@shared/ipc/errors';
import type { CommandName } from '@shared/ipc/schema';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import type { SshAddStatus, SshHosts, SshLinks } from '@shared/ipc/schema/ssh';
import { CommandFailure, type MainHandler } from '../ipc/router';
import type { EnrollHead } from '../org/enroll-port';
import type { ConfigHost } from '../ssh';
import { hostText, updateOffered, type LinkRecord, type Links } from './links';
import { TargetRefused, type SshAddRun } from './run';

type Machine = Pick<MachineState, 'ref' | 'state' | 'build'>;
type Register = <N extends CommandName>(name: N, handler: MainHandler<N>) => void;

export interface SshAddHandlersDeps {
  register: Register;
  emit(name: 'ssh.add.changed', payload: SshAddStatus): void;
  emit(name: 'ssh.links.changed', payload: SshLinks): void;
  /** The run; null without an org session. */
  run: SshAddRun | null;
  links: Links;
  /** `listConfigHosts` over the person's ~/.ssh/config, read at each ask. */
  hosts(): { hosts: ConfigHost[]; problem: string | null };
  /** The verified head this Mac holds; null signed out. */
  head(): Promise<EnrollHead | null>;
  onHeadChanged(listener: () => void): () => void;
  /** The machines as `machines.list` says them (what §10's rule reads of each), and their changes. */
  machines(): readonly Machine[];
  onMachines(listener: (machines: readonly Machine[]) => void): () => void;
  /** This app's build: its full commit (null for a tree with no git) and the abbreviated one its build text carries. */
  app: { sha: string | null; commit: string };
  log(line: string): void;
}

const NO_SESSION = 'MAWS_DEV_ORG is in force';

export function registerSshAddHandlers(deps: SshAddHandlersDeps): { dispose(): void } {
  const { register, run, links } = deps;

  /** The links the org still lists (dropping the rest; none dropped signed out), each with its Update mawsd. */
  async function described(): Promise<{ head: EnrollHead | null; links: Array<LinkRecord & { ref: MachineRef; update: boolean }> }> {
    const head = await deps.head();
    const machines = deps.machines();
    const kept = links.read(head === null ? null : (ref) => head.lists(ref) !== null);
    return {
      head,
      links: kept.map((link) => ({
        ...link,
        ref: link.ref as MachineRef, // the links file's schema holds a ref to RL5's grammar, MachineRefSchema's own
        update:
          head !== null &&
          updateOffered({ link, machine: machines.find((m) => m.ref === link.ref) ?? null, certified: head.certified(link.ref), app: deps.app }),
      })),
    };
  }

  async function linksNow(): Promise<SshLinks> {
    return { links: (await described()).links.map((link) => ({ ref: link.ref, host: hostText(link.host), update: link.update })) };
  }

  register('ssh.hosts', async (): Promise<SshHosts> => {
    const { hosts, problem } = deps.hosts();
    const { head, links: kept } = await described();
    return {
      hosts: hosts.map((host) => {
        const link = kept.find((l) => 'alias' in l.host && l.host.alias === host.alias);
        const name = link === undefined || head === null ? null : (head.lists(link.ref)?.name ?? null);
        return { ...host, machine: link === undefined || name === null ? null : { ref: link.ref, name, update: link.update } };
      }),
      problem,
    };
  });
  register('ssh.links', () => linksNow());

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

  // ssh.links.changed: whenever what ssh.links says moves, once per change
  let said: string | null = null;
  let asked = Promise.resolve();
  const publishLinks = () => {
    asked = asked
      .then(async () => {
        const now = await linksNow();
        const text = JSON.stringify(now);
        if (text === said) return;
        said = text;
        deps.emit('ssh.links.changed', now);
      })
      .catch((error: unknown) => deps.log(`ssh-add: the links did not read: ${(error as Error).message}`));
  };
  const offs = [
    links.onChanged(publishLinks),
    deps.onHeadChanged(publishLinks),
    deps.onMachines(publishLinks),
    ...(run === null ? [] : [run.onChanged((status) => deps.emit('ssh.add.changed', status))]),
  ];
  return { dispose: () => offs.forEach((off) => off()) };
}
