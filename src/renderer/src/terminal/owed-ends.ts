// The ends other machines are owed (RW9 F5): terminals the person closed, or discarded with their chat, on a machine that
// couldn't be told. No tab of theirs is left, so what ran in them would run on there with nothing to find it by. Each is
// kept until its machine has done it, past a relaunch, and sent again whenever the machine is up.
import type { AppSessionId } from '@shared/graph/ids';
import { readMark, type DepartureMark, type Departures } from '@shared/machine/departures';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';

/**
 * `tab`: one tab's terminal, by its label under the chat's word or its session, and by `pty` where it is known: a tab
 * opened again has the same label and another shell. Else all of the chat's but the tabs of `keep`, which outlive it.
 */
export type OwedEnd = { machine: MachineRef } & ({ tab: string; pty?: string; chat: string | null; session: AppSessionId } | { chat: string; keep: string[] });

const KEY = 'maws.terminals.owed-ends';

/** RW11 H3: up to where these were told of the org's machines is one of the list, an end of no machine's, which a build from before never sends. */
const MARK = '@departed';
function stored(): { ends: OwedEnd[]; mark: DepartureMark | null } {
  try {
    const all = JSON.parse(localStorage.getItem(KEY) ?? '[]') as OwedEnd[];
    const mark = all.find((one) => one.chat === MARK);
    return { ends: all.filter((one) => one.chat !== MARK), mark: mark !== undefined && 'keep' in mark ? readMark(mark.keep[0]) : null };
  } catch {
    return { ends: [], mark: null };
  }
}
const read = (): OwedEnd[] => stored().ends;
function write(ends: OwedEnd[], mark = stored().mark): void {
  const all: OwedEnd[] = mark === null ? ends : [...ends, { machine: '' as MachineRef, chat: MARK, keep: [JSON.stringify(mark)] }];
  if (all.length === 0) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(all));
}
/** A machine removed, or enrolled again, is owed nothing: what it runs is no longer this window's to end. */
export const owedEnds = {
  mark: (): DepartureMark | null => stored().mark,
  tell: (told: Departures, mark: DepartureMark): void => write(read().filter(({ machine }) => !told.has(machine)), mark),
};
const keyOf = (owed: OwedEnd): string => JSON.stringify([owed.machine, owed.chat, 'tab' in owed ? owed.tab : null]);

async function send(owed: OwedEnd): Promise<boolean> {
  if (!('tab' in owed)) return (await ipc.invoke('pty.endBefore', { chat: owed.chat, keep: owed.keep }, { machine: owed.machine })).ok;
  const listed = owed.chat !== null ? await ipc.invoke('pty.listBefore', { chat: owed.chat }, { machine: owed.machine }) : await ipc.invoke('pty.listFor', { appSessionId: owed.session });
  if (!listed.ok) return false;
  const its = listed.value.ptys.filter((pty) => pty.alive && (owed.pty === undefined ? pty.label === owed.tab : pty.ptyId === owed.pty));
  const ended = await Promise.all(its.map(({ ptyId }) => ipc.invoke('pty.kill', { ptyId })));
  return ended.every((result) => result.ok || /unknown pty/.test(result.error.message));
}

/** What is being sent now, by its key: a tab that starts another shell waits for it. */
const sending = new Map<string, Promise<boolean>>();
function pay(owed: OwedEnd): Promise<boolean> {
  const key = keyOf(owed);
  const before = sending.get(key) ?? Promise.resolve(true);
  const paid = before.then(() => send(owed)).catch(() => false).then((done) => {
    if (done) write(read().filter((kept) => JSON.stringify(kept) !== JSON.stringify(owed)));
    if (sending.get(key) === paid) sending.delete(key);
    return done;
  });
  sending.set(key, paid);
  return paid;
}

/** Kept, and not asked of its machine yet: what a start under way comes to will say what there is to end. */
export function oweEnd(owed: OwedEnd): void {
  write([...read().filter((kept) => keyOf(kept) !== keyOf(owed)), owed]);
}
/** The machine is owed nothing for the tab after all. */
export function forgive(owed: OwedEnd): void {
  write(read().filter((kept) => keyOf(kept) !== keyOf(owed)));
}

/** Ends them now, or when their machine can next be told; false: it couldn't be told now. */
export function endThere(owed: OwedEnd): Promise<boolean> {
  oweEnd(owed); // before the machine is asked: the app may be gone before it answers
  return pay(owed);
}

/** Before a tab looks for its shell on the machine, or starts one: what it is owed there under that label is done first, or the end would take the new one. Null: nothing is owed; false: it couldn't be done. */
export function endedBefore(machine: MachineRef, label: string): Promise<boolean> | null {
  const owed = read().filter((kept) => 'tab' in kept && kept.tab === label && kept.machine === machine);
  return owed.length === 0 ? null : Promise.all(owed.map(pay)).then((done) => done.every(Boolean));
}

/** Sends each machine what it is owed whenever it comes up. */
export function connectOwedEnds(): () => void {
  let up = new Set<MachineRef>();
  const look = () => {
    const now = new Set([...useMachines.getState().machines].flatMap(([machine, { state }]) => (state === 'up' ? [machine] : [])));
    const came = [...now].filter((machine) => !up.has(machine));
    up = now;
    for (const owed of came.length > 0 ? read() : []) if (came.includes(owed.machine)) void pay(owed);
  };
  look();
  return useMachines.subscribe(look);
}
