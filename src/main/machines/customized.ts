// Another machine's setup beside this Mac's (RW10 G11; docs/doperpowers/specs/2026-12-30-rw10-g11-machine-setup-design.md):
// both state theirs now, under a key made here for this one look, and what the two come to goes to the window.
//
// - The key and the marks made under it are in no log, in no answer to the window and in no file. The last look of a machine
//   is held here for what may be changed by it (./setups.ts), and goes with the next one, or once it isn't the person's.
// - This Mac is read first, since the other one is asked about the programs this one's setup starts.
// - It is asked, and told, only while the person owns the machine themselves, and they and the machine are those it was
//   asked under (../keep/binding.ts, which knows no owners).
// - A failure is told by a word of this file. An error's own text can quote what is configured, so it isn't passed on.
import { randomBytes } from 'node:crypto';
import { MACHINE_SETTINGS_CAPABILITY } from '@shared/customized/act-settings';
import { scriptPath } from '@shared/customized/plain';
import { beside, programsOf, type Beside } from '@shared/customized/beside';
import { CustomizedSchema, LOOK_BOUNDS, MACHINE_CUSTOMIZED_CALL, MACHINE_CUSTOMIZED_CAPABILITY, type Customized, type LookInput } from '@shared/customized/contract';
import { marksUnder } from '@shared/customized/marks';
import { mawsOf } from '@shared/customized/maws';
import type { CommandName, CommandOutput, CommandResult } from '@shared/ipc/schema';
import type { BesideAnswer } from '@shared/ipc/schema/customization';
import { readTolerant } from '@shared/ipc/tolerant';
import type { MachineRef } from '@shared/machine/ref';
import type { RemoteLink } from './remote/link';

/** The part of it that runs chats may have to start first, and then has seven seconds for each kind. */
const LOOK_MS = 35_000;
const NOT_THEIRS: readonly string[] = ['owners-only', 'grade', 'class', 'removed' /* it shut this Mac out */];

export interface CustomizedDeps {
  remote(machine: MachineRef): Pick<RemoteLink, 'peerCapabilities' | 'call'> | null;
  boundAt(machine: MachineRef): string | null | Promise<string | null>;
  /** The person owns the machine themselves, as the org's state here has it now. */
  mine(machine: MachineRef): Promise<boolean>;
  ask<N extends CommandName & ('customization.look' | 'machineSettings.get')>(name: N, input: N extends 'customization.look' ? LookInput : undefined): Promise<CommandResult<N>>;
  now(): number;
  log(line: string): void;
}

/** A look as main holds it; `at` is what the window has it by. */
export interface HeldLook { own?: CommandOutput<'machineSettings.get'>; at: string; key: string; binding: string; here: Customized; there: Customized; beside: Beside }
export interface CustomizedLooks {
  look(machine: MachineRef): Promise<BesideAnswer>;
  held(machine: MachineRef): HeldLook | null;
}

export function createCustomized(deps: CustomizedDeps): CustomizedLooks {
  const held = new Map<MachineRef, HeldLook>();
  const under = new Map<string, Promise<BesideAnswer>>(); // two windows on one page make one look
  const unread = (why: Extract<BesideAnswer, { is: 'unread' }>['why']): BesideAnswer => ({ is: 'unread', why });

  const still = async (machine: MachineRef, binding: string): Promise<boolean> => (await deps.mine(machine)) && (await deps.boundAt(machine)) === binding;
  async function mine(key: string): Promise<(Customized & { own?: HeldLook['own'] }) | null> {
    const [look, own] = await Promise.all([deps.ask('customization.look', { key, programs: [] }), deps.ask('machineSettings.get', undefined)]);
    if (!look.ok) { deps.log(`this Mac's own setup could not be read (${look.error.code})`); return null; }
    return { ...(own.ok && { own: own.value }), look: look.value, maws: own.ok ? mawsOf(own.value, marksUnder(key)) : { read: false, rows: [], connectors: [] } };
  }

  async function look(machine: MachineRef, link: Pick<RemoteLink, 'peerCapabilities' | 'call'>, binding: string): Promise<BesideAnswer> {
    const key = randomBytes(32).toString('hex');
    const here = await mine(key);
    if (here === null) return unread('here');
    if (!(await still(machine, binding))) return unread('gone'); // the names of programs here are for a machine of the person's
    const scripts = [...new Set(here.look.settings.runs.flatMap(({ script, file }) => script !== null && file && scriptPath(script) ? [script] : []))].slice(0, LOOK_BOUNDS.programs);
    const input: LookInput = { key, ...(scripts.length > 0 && link.peerCapabilities()?.includes(MACHINE_SETTINGS_CAPABILITY) && { scripts }), programs: programsOf(here, LOOK_BOUNDS.programs) };
    const answer = await link.call(MACHINE_CUSTOMIZED_CALL, input, { oneChannel: true, timeoutMs: LOOK_MS });
    if (!(await still(machine, binding))) {
      if (held.get(machine)?.binding === binding) held.delete(machine);
      return unread('gone');
    }
    if (!answer.ok) {
      const { code } = answer.error;
      return unread(NOT_THEIRS.includes(code) ? 'gone' : code === 'not-offered' ? 'not-offered' : code === 'offline' || code === 'timeout' ? 'offline' : 'there');
    }
    const there = readTolerant(CustomizedSchema, answer.output);
    if (!there.ok) return unread('there');
    const said = beside(here, there.value);
    const at = new Date(deps.now()).toISOString();
    held.set(machine, { at, key, binding, ...(here.own && { own: here.own }), here: { look: here.look, maws: here.maws }, there: there.value, beside: said });
    return { is: 'read', at, beside: said };
  }

  return { held: (machine) => held.get(machine) ?? null, look: async (machine) => {
    const link = deps.remote(machine);
    const peers = link?.peerCapabilities() ?? null;
    if (link === null || peers === null) return unread('offline');
    if (!peers.includes(MACHINE_CUSTOMIZED_CAPABILITY)) return unread('not-offered');
    const binding = await deps.boundAt(machine);
    if (binding === null || !(await deps.mine(machine))) return unread('gone');
    const id = `${machine} ${binding}`;
    const running = under.get(id) ?? look(machine, link, binding).catch(() => {
      deps.log(`how ${machine} is set up could not be read`);
      return unread('there');
    }).finally(() => under.delete(id));
    under.set(id, running);
    return running;
  } };
}
