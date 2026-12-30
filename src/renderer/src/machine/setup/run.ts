// A line run on another machine by the person (RW11 H2; the owner's ruling q15): a terminal in their home folder there, with
// the line typed and not sent. They press Return, and may as well change it, or run something else first. MAWS follows what
// runs in front and looks at the machine again when that has ended; it reads nothing of what is printed or typed.
//
// The terminal is one of RW9's from before a chat (../../terminal/before-chat.ts), held under a word of this profile's own.
// So one that outlived the app is found again by it: what still runs there is shown again, and a shell left alone is ended.
//
// Every window of the profile has the same word, so one at a time holds a machine's setup (`hold`): another neither types
// there nor ends what is typed in this one. What a window does with it goes in turn (`inTurn`), and closing the sheet calls
// off what hasn't begun.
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
 * `ended`: it came to its end. `untyped`: no prompt came in time, or they typed first, so nothing was typed for them.
 */
export type RunAt = 'starting' | 'typed' | 'running' | 'ended' | 'untyped';
export interface SetupRun {
  press: Press;
  /** '' for one an earlier run of the app began. */
  line: string;
  terminal: TerminalId;
  at: RunAt;
  /** When it ended last; null: it hasn't yet. */
  endedAt: number | null;
  /** The terminal's own end, asked for: on its way, or refused, when it is still there. */
  closing: 'going' | 'refused' | null;
}
/** `elsewhere`: another window holds the machine's setup. */
export const useSetupRuns = create<{ runs: ReadonlyMap<MachineRef, SetupRun>; elsewhere: ReadonlySet<MachineRef> }>()(() => ({ runs: new Map(), elsewhere: new Set() }));

/** A shell that said nothing for this long stands at its prompt. */
export const QUIET_MS = 300;
/** One that says nothing at all is typed into after this. */
const SILENT_MS = 3_000;
/** Without a prompt until then, the line is theirs to paste. */
const NO_PROMPT_MS = 15_000;
const TICK_MS = 250;
/** A shell that is still starting is asked again this long after. */
const START_ASK_MS = 1_000;
/** These ask for bracketed paste at every prompt, and at no question their own start asks (oh-my-zsh's, to update). Another shell may never. */
const TELLS_ITS_PROMPT = /(^|\/)-?(zsh|fish)$/;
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
const holderOn = (machine: MachineRef, chat = word()): Holder => {
  const name = useMachines.getState().machines.get(machine)?.name ?? '';
  return { appSessionId: addressOf(ipc.localMachine, chat) as AppSessionId, machine, chat, start: () => homeOn(machine, name) };
};

const change = (machine: MachineRef, run: SetupRun | null): void =>
  useSetupRuns.setState(({ runs }) => {
    const next = new Map(runs);
    if (run === null) next.delete(machine);
    else next.set(machine, run);
    return { runs: next };
  });
const runOn = (machine: MachineRef): SetupRun | undefined => useSetupRuns.getState().runs.get(machine);

/** An open sheet's part in it: `latest` is the last begin asked for, the only one that counts. */
interface Setup { ended(): void; closed: boolean; latest: object | null }
const setups = new Map<MachineRef, Setup>();
/** By machine, how this window lets go of its setup. */
const holds = new Map<MachineRef, () => Promise<unknown>>();
const turns = new Map<MachineRef, Promise<void>>();
function inTurn(machine: MachineRef, act: () => Promise<void>): Promise<void> {
  const turn = (turns.get(machine) ?? Promise.resolve()).then(act).catch((error: unknown) => console.warn('[machine] a setup step came to nothing', (error as Error).message));
  turns.set(machine, turn);
  return turn;
}

/** Whether this window has the machine's setup, taking it where no other has. The browser gives it back if the window goes. */
function hold(machine: MachineRef): Promise<boolean> {
  if (holds.has(machine)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const alone = () => (holds.set(machine, async () => {}), resolve(true));
    const locks = navigator.locks as LockManager | null | undefined; // none in a page without a secure origin
    if (locks == null) return alone();
    const held: Promise<void> = locks.request(`maws.machine-setup ${machine}`, { ifAvailable: true }, async (lock) => {
      if (lock === null) return resolve(false);
      await new Promise<void>((letGo) => {
        holds.set(machine, () => (letGo(), held));
        resolve(true);
      });
    }).then(() => {});
    held.catch(alone);
  });
}

const follows = new Map<TerminalId, () => void>();
/** Follows the terminal from its prompt on: types the line once, and tells when what was sent has ended. */
function follow(machine: MachineRef, terminal: TerminalId): void {
  const mine = () => {
    const run = runOn(machine);
    return run?.terminal === terminal ? run : undefined;
  };
  const move = (at: RunAt) => {
    const run = mine();
    if (run === undefined || run.at === at) return;
    change(machine, { ...run, at, ...(at === 'ended' && { endedAt: Date.now() }) });
    if (at === 'ended') setups.get(machine)?.ended();
  };
  followLine(machine, terminal, word(), mine, move);
}

export type TerminalLine = Pick<SetupRun, 'terminal' | 'at' | 'line' | 'closing'>;

/** A short-lived setup in another sheet. Give it its own word: it must never type into or end a machine setup. */
export function openSetupLine(machine: MachineRef, label: string, line: string, show: (run: TerminalLine) => void): () => void {
  const chat = `setup-${crypto.randomUUID()}`;
  const holder = holderOn(machine, chat);
  const terminal = terminals.open({ appSessionId: holder.appSessionId, holder, label, cwd: '~' });
  let run: TerminalLine | undefined = { terminal, at: 'starting', line, closing: null };
  show(run);
  followLine(machine, terminal, chat, () => run, (at) => {
    if (run && run.at !== at) show(run = { ...run, at });
  });
  return () => {
    run = undefined;
    follows.get(terminal)?.();
    void terminals.close(terminal).catch(() => console.warn('[machine] a setup terminal could not be ended'));
  };
}

function followLine(machine: MachineRef, terminal: TerminalId, chat: string, mine: () => TerminalLine | undefined, move: (at: RunAt) => void): void {
  const began = Date.now();
  let heardAt = 0;
  let sentAt = 0; // their last Return
  let askedAt = 0;
  let asking = false;
  const offs = [
    ipc.on('pty.data', ({ ptyId }) => {
      if (ptyId === terminals.get(terminal)?.info.ptyId) heardAt = Date.now();
    }),
    terminals.onInput(terminal, (what) => {
      if (what === 'return') sentAt = Date.now();
      if (mine()?.at === 'starting') move('untyped'); // theirs is there already: a line typed now would be added to it
      else if (what === 'sent') move('running');
    }),
  ];
  const tick = async () => {
    const run = mine();
    const info = terminals.get(terminal)?.info;
    if (run === undefined || info === undefined) return follows.get(terminal)?.();
    if (asking || run.closing === 'going') return;
    if (info.status === 'exited' || info.status === 'lost') return run.at === 'running' || run.at === 'typed' ? move('ended') : undefined;
    if (info.status !== 'running' || info.ptyId === null) return;
    const now = Date.now();
    const quiet = heardAt === 0 ? now - began >= SILENT_MS : now - heardAt >= QUIET_MS;
    const said = quiet && heardAt > askedAt; // something new, and then nothing more
    if (run.at === 'starting' && now - began >= NO_PROMPT_MS) return move('untyped');
    const due =
      run.at === 'starting' ? said || (quiet && now - askedAt >= START_ASK_MS)
      : run.at === 'running' ? (said && heardAt >= sentAt) || now - Math.max(askedAt, sentAt) >= ASK_MS
      : run.at !== 'untyped' && said;
    if (!due) return;
    asking = true;
    askedAt = now;
    const listed = await ipc.invoke('pty.listBefore', { chat }, { machine });
    asking = false;
    if (!listed.ok || mine()?.at !== run.at) return; // it can't say, and is asked again
    const shell = listed.value.ptys.find((pty) => pty.ptyId === info.ptyId && pty.alive);
    const busy = shell?.idle === false;
    if (run.at !== 'starting') return busy ? move('running') : run.at === 'running' && sentAt <= askedAt ? move('ended') : undefined;
    if (busy || heardAt > askedAt) return; // it wasn't at its prompt yet
    if (TELLS_ITS_PROMPT.test(shell?.shell ?? '') && terminals.get(terminal)?.renderer?.probe().modes().bracketedPaste !== true) return; // nor is it at a question
    move('typed'); // before it leaves: a write that isn't answered is never made again
    const written = await ipc.invoke('pty.write', { ptyId: info.ptyId, data: run.line });
    if (!written.ok && mine()?.at === 'typed') move('untyped');
  };
  const timer = setInterval(() => void tick(), TICK_MS);
  follows.set(terminal, () => {
    offs.forEach((off) => off());
    clearInterval(timer);
    follows.delete(terminal);
  });
}

/** Ends the terminal, and what runs in it; false where its machine refused that, and it is still there. */
async function endNow(machine: MachineRef): Promise<boolean> {
  const run = runOn(machine);
  if (run === undefined) return true;
  change(machine, { ...run, closing: 'going' });
  try {
    await terminals.close(run.terminal);
  } catch (error) {
    console.warn('[machine] a setup terminal could not be ended', (error as Error).message);
    change(machine, { ...(runOn(machine) ?? run), closing: 'refused' });
    return false;
  }
  follows.get(run.terminal)?.();
  change(machine, null);
  return true;
}

/** Takes up what an earlier run of the app left running there; a shell with nothing in it is ended. */
async function resume(machine: MachineRef, setup: Setup): Promise<void> {
  if (runOn(machine) !== undefined || localStorage.getItem(WORD) === null) return;
  const listed = await ipc.invoke('pty.listBefore', { chat: word() }, { machine });
  if (!listed.ok || setup.closed) return;
  const alive = listed.value.ptys.filter((pty) => pty.alive);
  await Promise.all(alive.filter((pty) => pty.idle).map((pty) => ipc.invoke('pty.kill', { ptyId: pty.ptyId })));
  const left = alive.find((pty) => !pty.idle);
  if (left === undefined) return;
  const [terminal] = await terminals.adopt((pty) => pty.ptyId === left.ptyId, undefined, holderOn(machine));
  if (terminal === undefined) return;
  if (setup.closed) return terminals.release(terminal); // it goes on there, for the next time
  change(machine, { press: left.label as Press, line: '', terminal, at: 'running', endedAt: null, closing: null });
  follow(machine, terminal);
}

/** The sheet is open: this window takes the machine's setup, if no other has it, with what runs there. `ended`: what was sent there has ended, however often. */
export function openSetup(machine: MachineRef, ended: () => void): Promise<void> {
  const setup: Setup = { ended, closed: false, latest: null };
  setups.set(machine, setup);
  return inTurn(machine, async () => {
    if (setup.closed) return;
    const mine = await hold(machine);
    useSetupRuns.setState(({ elsewhere }) => ({ elsewhere: new Set(mine ? [...elsewhere].filter((each) => each !== machine) : [...elsewhere, machine]) }));
    if (mine) await resume(machine, setup);
  });
}

/** The sheet has gone, and what runs with it; `keep`: it was put away for another, and what runs goes on in this window. */
export function closeSetup(machine: MachineRef, { keep = false } = {}): Promise<void> {
  const setup = setups.get(machine);
  if (setup === undefined) return Promise.resolve();
  setup.closed = true;
  setups.delete(machine);
  return inTurn(machine, async () => {
    if (!(keep && (setups.has(machine) || runOn(machine)?.at === 'running'))) await endNow(machine);
    if (runOn(machine) !== undefined || setups.has(machine)) return;
    await holds.get(machine)?.();
    holds.delete(machine);
  });
}

/** Opens a terminal there with the line typed, in the place of the one that was in sight, but not of one found or begun since, nor of one in which something runs. */
export function beginRun(machine: MachineRef, press: Press, line: string): Promise<void> {
  const setup = setups.get(machine);
  if (setup === undefined) return Promise.resolve();
  const begin = (setup.latest = {});
  const seen = runOn(machine)?.terminal;
  return inTurn(machine, async () => {
    const stale = () => setup.closed || setup.latest !== begin || !holds.has(machine);
    if (stale() || runOn(machine)?.terminal !== seen || runOn(machine)?.at === 'running' || !(await endNow(machine)) || stale()) return;
    const terminal = terminals.open({ appSessionId: addressOf(ipc.localMachine, word()) as AppSessionId, holder: holderOn(machine), label: press, cwd: '~' });
    change(machine, { press, line, terminal, at: 'starting', endedAt: null, closing: null });
    follow(machine, terminal);
  });
}

/** Ends the terminal, and what runs in it. */
export function endRun(machine: MachineRef): Promise<void> {
  const setup = setups.get(machine);
  if (setup !== undefined) setup.latest = null;
  return inTurn(machine, async () => void (await endNow(machine)));
}
