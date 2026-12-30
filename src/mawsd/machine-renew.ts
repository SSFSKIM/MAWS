// What a press on this machine's page can do to the two parts that can be pressed, for its endpoint
// (docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md): how each stands, what the terminals' part holds,
// whether a new chats' part could write, and the press itself. Reading starts and wakes nothing. The press is the
// supervisor's `renew`, which can't kill anything that ran before it.
import * as fs from 'node:fs';
import { join } from 'node:path';
import { startedAtKey } from '@shared/host/completion-routes';
import { HOLDER_CAPABILITY } from '@shared/host/socket-protocol';
import type { HostSupervisor, Renewed, RenewLook } from '@shared/host/host-supervisor';
import { tryLedger } from '@shared/host/ledger-file';
import type { RestartPart } from '@shared/machine/restart';
import { everyPty } from '@shared/terminal/every-pty';
import { readLock, SUPERVISOR_FILES } from '../engine-host/supervisor-files';

/**
 * Free space below which no chats' part is started or handed over. A new one writes its ledger whole beside the old and
 * goes on writing each chat's journal; a chat whose journal can't be written ends, though it ran well until then. So
 * there has to be room for the largest file one of them makes before it begins another (journal.ts, JOURNAL_MAX_BYTES).
 */
export const ROOM_BYTES = 128 * 1024 * 1024;
const SETTLE_MS = 3_000;

/** `id` names the process, or the stop: another one makes another. It says nothing of what lives in it. */
export type PartStands =
  | { is: 'runs'; id: string; otherBuild: boolean; handsOver: boolean }
  | { is: 'stopped' | 'refuses'; id: string } // `refuses`: another build's, which nothing can be asked of; by its lock
  | { is: 'rests' | 'moves' | 'held' }; // `held`: also one that refuses and has no lock to name it by
export interface HeldTerminal { ptyId: string; appSessionId: string | null; chat: string | null; cwd: string }
export interface MachineRenew {
  stands(part: RestartPart): PartStands;
  /** A press is under way on it. */
  renewing(part: RestartPart): boolean;
  /** Why a new chats' part couldn't write now, or null. */
  room(): 'no-room' | 'no-write' | null;
  /** The shells of the terminals' part: none in one that rests or stopped; null: it can't be asked, or didn't say. */
  terminals(): Promise<HeldTerminal[] | null>;
  /** The sessions an agent has a page open for in the machine's own browser, which goes with `mawsd`. */
  pages(): readonly string[];
  /** The caller looked for room; it is looked for again before a handover. */
  chats(): Promise<Renewed>;
  /**
   * `id`, from `stands`: that one is ended and no other. `still` is given the shells of one that runs, with no new one let
   * in, and what it answers is asked in the step of the exit.
   */
  endTerminals(id: string, still: (held: HeldTerminal[]) => Promise<() => boolean>): Promise<Renewed>;
}

type Host = 'engine-host' | 'pty-host';
const HOST: Record<RestartPart, Host> = { chats: 'engine-host', terminals: 'pty-host' };
export interface MachineRenewDeps {
  profileDir: string;
  ptyDir: string;
  hosts: Pick<HostSupervisor, 'snapshot' | 'parked' | 'facts' | 'welcome' | 'dispatch' | 'wake' | 'renew' | 'renewing'>;
  builds: Record<Host, () => string>; // this build's id of each
  pages(): readonly string[];
  settleMs?: number;
  free?(dir: string): number;
}

export function createMachineRenew(deps: MachineRenewDeps): MachineRenew {
  const { hosts } = deps;
  const dir = join(deps.profileDir, 'supervisor');
  const free = deps.free ?? ((at: string) => { const { bavail, bsize } = fs.statfsSync(at); return bavail * bsize; });

  const room = (): 'no-room' | 'no-write' | null => {
    try {
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const held = fs.lstatSync(join(dir, SUPERVISOR_FILES.ops), { throwIfNoEntry: false })?.size ?? 0;
      if (free(dir) < ROOM_BYTES + held) return 'no-room';
      tryLedger(dir, SUPERVISOR_FILES.ops);
      return null;
    } catch {
      return 'no-write';
    }
  };

  const heldBy = async (ask: (name: 'pty.all' | 'pty.list') => ReturnType<HostSupervisor['dispatch']>): Promise<HeldTerminal[] | null> => {
    const listed = await everyPty(ask);
    if (!listed.ok) return null;
    return listed.ptys.filter((pty) => pty.alive).map((pty) => ({ ptyId: pty.ptyId, appSessionId: pty.appSessionId, chat: 'chat' in pty ? pty.chat : null, cwd: pty.cwd }));
  };
  const stopped = () => hosts.snapshot('pty-host').state === 'crashed' && hosts.facts('pty-host').reason === null; // its shells ended with it
  const moves = () => !hosts.parked('pty-host') && ['starting', 'restarting'].includes(hosts.snapshot('pty-host').state);
  const runs = () => hosts.snapshot('pty-host').state === 'ready' && !hosts.parked('pty-host') && !hosts.renewing('pty-host');

  const nameOf = (process: { pid: number; procStart: string }) => `${process.pid}@${process.procStart}`;

  const service: MachineRenew = {
    stands(part) {
      const host = HOST[part];
      const { state, revision } = hosts.snapshot(host);
      if (hosts.parked(host)) return { is: 'rests' };
      if (state === 'crashed') {
        const { reason } = hosts.facts(host);
        if (reason === 'held_lock') return { is: 'held' };
        if (reason === null) return { is: 'stopped', id: `stop-${revision}` };
        // by its lock, since the revision moves with the count of what lives in it
        const lock = readLock(part === 'chats' ? dir : deps.ptyDir);
        return lock === null ? { is: 'held' } : { is: 'refuses', id: nameOf(lock) };
      }
      const welcome = state === 'ready' ? hosts.welcome(host) : null;
      if (welcome === null) return { is: 'moves' };
      return { is: 'runs', id: startedAtKey(welcome.pid, welcome.startedAt), otherBuild: welcome.peer.build !== deps.builds[host](), handsOver: welcome.peer.capabilities.includes(HOLDER_CAPABILITY) };
    },
    renewing: (part) => hosts.renewing(HOST[part]),
    room,
    // asked again before each of its questions, since a question wakes one that rests
    async terminals() {
      // One on its way is waited for: that it wakes just now, for somebody, would show in an answer that doesn't know
      for (const until = Date.now() + (deps.settleMs ?? SETTLE_MS); moves() && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 20));
      if (hosts.parked('pty-host') || stopped()) return [];
      return runs() ? heldBy((name) => (runs() ? hosts.dispatch('pty-host', name, undefined) : Promise.resolve({ ok: false, error: { code: 'host_unavailable', message: 'gone meanwhile' } }))) : null;
    },
    pages: deps.pages,
    async chats() {
      if (!hosts.parked('engine-host')) return hosts.renew('engine-host', () => room() === null);
      hosts.wake('engine-host'); // the one that couldn't write is gone: the next one looks for itself
      return 'taken';
    },
    async endTerminals(id, still) {
      const stands = service.stands('terminals');
      if (!('id' in stands) || stands.id !== id) return 'changed';
      const lock = stands.is === 'refuses' ? readLock(deps.ptyDir) : null;
      if (stands.is === 'refuses' && (lock === null || nameOf(lock) !== id)) return 'changed';
      const look: RenewLook['pty-host'] = async (ask) => {
        const held = await heldBy((name) => ask(name, undefined));
        if (held === null) throw new Error('it did not list its terminals');
        return still(held);
      };
      return hosts.renew('pty-host', look, lock && { pid: lock.pid, procStart: lock.procStart });
    },
  };
  return service;
}
