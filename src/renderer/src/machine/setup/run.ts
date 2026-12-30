// A line run on another machine by the person (RW11 H2; the owner's ruling q15): a terminal in their home folder there, with
// the line typed and not sent. They press Return, and may as well change it, or run something else first. MAWS follows what
// runs in front and looks at the machine again when that has ended; it reads nothing of what is printed or typed.
//
// The terminal is one of RW9's from before a chat (../../terminal/before-chat.ts), held under a word of this profile's own.
// So one that outlived the app is found again by it: what still runs there is shown again, and a shell left alone is ended.
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import type { Press } from '@shared/machine/condition';
import { addressOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { useMachines } from '../../stores/machines';
import { homeOn } from '../../terminal/before-chat';
import { terminals, type Holder, type TerminalId } from '../../terminal/registry';

/**
 * `starting`: the shell is on its way to its prompt. `typed`: the line stands there. `running`: something they sent runs.
 * `ended`: it came to its end. `untyped`: no prompt came in time, so nothing was typed.
 */
export type RunAt = 'starting' | 'typed' | 'running' | 'ended' | 'untyped';
export interface SetupRun {
  press: Press;
  line: string;
  terminal: TerminalId;
  at: RunAt;
  /** When it ended last; null: it hasn't yet. */
  endedAt: number | null;
}
export const useSetupRuns = create<{ runs: ReadonlyMap<MachineRef, SetupRun> }>()(() => ({ runs: new Map() }));

/** A shell that said nothing for this long stands at its prompt. */
export const QUIET_MS = 300;
/** One that says nothing at all is typed into after this. */
const SILENT_MS = 3_000;
/** Without a prompt until then, the line is theirs to paste. */
const NO_PROMPT_MS = 15_000;
const TICK_MS = 250;
/** How often what runs in front is asked for while nothing is printed. */
const ASK_MS = 3_000;

const WORD = 'maws.machine-setup.word';
function word(): string {
  const kept = localStorage.getItem(WORD);
  if (kept !== null) return kept;
  const made = `setup-${crypto.randomUUID()}`;
  localStorage.setItem(WORD, made);
  return made;
}
const holderOn = (machine: MachineRef): Holder => {
  const name = useMachines.getState().machines.get(machine)?.name ?? '';
  return { appSessionId: addressOf(ipc.localMachine, word()) as AppSessionId, machine, chat: word(), start: () => homeOn(machine, name) };
};

const change = (machine: MachineRef, run: SetupRun | null): void =>
  useSetupRuns.setState(({ runs }) => {
    const next = new Map(runs);
    if (run === null) next.delete(machine);
    else next.set(machine, run);
    return { runs: next };
  });
const runOn = (machine: MachineRef): SetupRun | undefined => useSetupRuns.getState().runs.get(machine);
const stops = new Map<MachineRef, () => void>();

/** Follows the terminal from its prompt on: types the line once, and tells when what was sent has ended. */
function follow(machine: MachineRef, terminal: TerminalId, ended: () => void): void {
  const began = Date.now();
  let heardAt: number | null = null;
  let sent = false; // a line went: the cursor came to another one
  let askedAt = 0;
  let asking = false;
  const mine = () => {
    const run = runOn(machine);
    return run?.terminal === terminal ? run : undefined;
  };
  const move = (at: RunAt) => {
    const run = mine();
    if (run !== undefined && run.at !== at) change(machine, { ...run, at, ...(at === 'ended' && { endedAt: Date.now() }) });
  };
  const off = ipc.on('pty.data', ({ ptyId, data }) => {
    if (ptyId !== terminals.get(terminal)?.info.ptyId) return;
    heardAt = Date.now();
    const at = mine()?.at;
    if (data.includes(10) && at !== 'starting' && at !== 'running') sent = true;
  });
  const tick = async () => {
    const run = mine();
    const info = terminals.get(terminal)?.info;
    if (run === undefined || info === undefined) return stops.get(machine)?.();
    if (asking) return;
    if (info.status === 'exited' || info.status === 'lost') {
      if (run.at === 'running' || run.at === 'typed') {
        move('ended');
        ended();
      }
      return;
    }
    if (info.status !== 'running') return;
    const now = Date.now();
    const quiet = heardAt === null ? now - began >= SILENT_MS : now - heardAt >= QUIET_MS;
    if (run.at === 'starting' && now - began >= NO_PROMPT_MS) return move('untyped');
    if (run.at !== 'starting' && sent) {
      sent = false;
      askedAt = 0;
      return move('running');
    }
    const due = run.at === 'starting' ? quiet : run.at === 'running' && quiet && ((heardAt ?? 0) > askedAt || now - askedAt >= ASK_MS);
    if (!due) return;
    asking = true;
    askedAt = now;
    const busy = await terminals.foreground(terminal).then((front) => front.busy, () => true); // it can't say: it is asked again
    asking = false;
    if (busy || mine()?.at !== run.at) return;
    if (run.at === 'running') {
      move('ended');
      ended();
      return;
    }
    const { ptyId } = info;
    if (ptyId === null) return;
    move('typed'); // before it leaves: a write that isn't answered is never made again
    void ipc.invoke('pty.write', { ptyId, data: run.line }).then((result) => !result.ok && move('untyped'));
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  stops.set(machine, () => {
    off();
    clearInterval(timer);
    stops.delete(machine);
  });
}

/** Opens a terminal there with the line typed. `ended`: what was sent there has ended, however often. */
export async function beginRun(machine: MachineRef, press: Press, line: string, ended: () => void): Promise<void> {
  await endRun(machine);
  const terminal = terminals.open({ appSessionId: addressOf(ipc.localMachine, word()) as AppSessionId, holder: holderOn(machine), label: press, cwd: '~' });
  change(machine, { press, line, terminal, at: 'starting', endedAt: null });
  follow(machine, terminal, ended);
}

/** Ends the terminal, and what runs in it. */
export async function endRun(machine: MachineRef): Promise<void> {
  const run = runOn(machine);
  if (run === undefined) return;
  stops.get(machine)?.();
  change(machine, null);
  await terminals.close(run.terminal).catch((error: unknown) => console.warn('[machine] a setup terminal could not be ended', (error as Error).message));
}

/** Takes up what an earlier run of the app left running there, which `lines` still offers; a shell with nothing in it is ended. */
export async function resumeRun(machine: MachineRef, lines: Partial<Record<Press, string>>, ended: () => void): Promise<void> {
  if (runOn(machine) !== undefined || localStorage.getItem(WORD) === null) return;
  const listed = await ipc.invoke('pty.listBefore', { chat: word() }, { machine });
  if (!listed.ok) return;
  const alive = listed.value.ptys.filter((pty) => pty.alive);
  const left = alive.find((pty) => !pty.idle && lines[pty.label as Press] !== undefined);
  for (const pty of alive) if (pty !== left && pty.idle) void ipc.invoke('pty.kill', { ptyId: pty.ptyId });
  if (left === undefined || runOn(machine) !== undefined) return;
  const [terminal] = await terminals.adopt((pty) => pty.ptyId === left.ptyId, undefined, holderOn(machine));
  if (terminal === undefined || runOn(machine) !== undefined) return;
  const press = left.label as Press;
  change(machine, { press, line: lines[press]!, terminal, at: 'running', endedAt: null });
  follow(machine, terminal, ended);
}
