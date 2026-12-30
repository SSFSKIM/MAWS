// Another machine's setup beside this Mac's (RW10 G11; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md):
// both state theirs now, under a key made here for this one look, and what the two come to goes to the window.
//
// - The key and the marks made under it are in no log, in no answer to the window and in nothing kept: they go with the look.
// - This Mac is read first, since the other one is asked about the programs this one's setup starts.
// - What came back is told only while the person and the machine are those it was asked under (../keep/binding.ts).
// - A failure is told by a word of this file. An error's own text can quote what is configured, so it isn't passed on.
import { randomBytes } from 'node:crypto';
import { beside, programsOf } from '@shared/customized/beside';
import { CustomizedSchema, LOOK_BOUNDS, MACHINE_CUSTOMIZED_CALL, MACHINE_CUSTOMIZED_CAPABILITY, type Customized, type LookInput } from '@shared/customized/contract';
import { marksUnder } from '@shared/customized/marks';
import { mawsOf } from '@shared/customized/maws';
import type { CommandName, CommandResult } from '@shared/ipc/schema';
import type { BesideAnswer } from '@shared/ipc/schema/customization';
import { readTolerant } from '@shared/ipc/tolerant';
import type { MachineRef } from '@shared/machine/ref';
import type { RemoteLink } from './remote/link';

/** The part of it that runs chats may have to start first, and then has seven seconds for each kind. */
const LOOK_MS = 35_000;
const NOT_THEIRS: readonly string[] = ['owners-only', 'grade', 'class'];

export interface CustomizedDeps {
  remote(machine: MachineRef): Pick<RemoteLink, 'peerCapabilities' | 'call'> | null;
  boundAt(machine: MachineRef): string | null | Promise<string | null>;
  ask<N extends CommandName & ('customization.look' | 'machineSettings.get')>(name: N, input: N extends 'customization.look' ? LookInput : undefined): Promise<CommandResult<N>>;
  now(): number;
  log(line: string): void;
}

export function createCustomized(deps: CustomizedDeps): (machine: MachineRef) => Promise<BesideAnswer> {
  const under = new Map<string, Promise<BesideAnswer>>(); // two windows on one page make one look
  const unread = (why: Extract<BesideAnswer, { is: 'unread' }>['why']): BesideAnswer => ({ is: 'unread', why });

  async function mine(key: string): Promise<Customized | null> {
    const [look, own] = await Promise.all([deps.ask('customization.look', { key, programs: [] }), deps.ask('machineSettings.get', undefined)]);
    if (!look.ok) { deps.log(`this Mac's own setup could not be read (${look.error.code})`); return null; }
    return { look: look.value, maws: own.ok ? mawsOf(own.value, marksUnder(key)) : { read: false, rows: [], connectors: [] } };
  }

  async function look(machine: MachineRef, link: Pick<RemoteLink, 'peerCapabilities' | 'call'>, binding: string): Promise<BesideAnswer> {
    const key = randomBytes(32).toString('hex');
    const here = await mine(key);
    if (here === null) return unread('here');
    const input: LookInput = { key, programs: programsOf(here, LOOK_BOUNDS.programs) };
    const answer = await link.call(MACHINE_CUSTOMIZED_CALL, input, { oneChannel: true, timeoutMs: LOOK_MS });
    if ((await deps.boundAt(machine)) !== binding) return unread('gone');
    if (!answer.ok) {
      const { code } = answer.error;
      return unread(NOT_THEIRS.includes(code) ? 'gone' : code === 'not-offered' ? 'not-offered' : code === 'offline' || code === 'timeout' ? 'offline' : 'there');
    }
    const there = readTolerant(CustomizedSchema, answer.output);
    return there.ok ? { is: 'read', at: new Date(deps.now()).toISOString(), beside: beside(here, there.value) } : unread('there');
  }

  return async (machine) => {
    const link = deps.remote(machine);
    const peers = link?.peerCapabilities() ?? null;
    if (link === null || peers === null) return unread('offline');
    if (!peers.includes(MACHINE_CUSTOMIZED_CAPABILITY)) return unread('not-offered');
    const binding = await deps.boundAt(machine);
    if (binding === null) return unread('gone');
    const id = `${machine} ${binding}`;
    const running = under.get(id) ?? look(machine, link, binding).catch(() => {
      deps.log(`how ${machine} is set up could not be read`);
      return unread('there');
    }).finally(() => under.delete(id));
    under.set(id, running);
    return running;
  };
}
