// The ends other machines are owed (RW9 F5): terminals the person closed, or discarded with their chat, on a machine that
// couldn't be told. No tab of theirs is left, so what ran in them would run on there with nothing to find it by. Each is
// kept until its machine has done it, past a relaunch, and sent again whenever the machine is up.
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../ipc/client';
import { useMachines } from '../stores/machines';

/** `tab`: one tab's terminal, by its label under the chat's word or its session; else all of the chat's but the tabs of `keep`, which outlive it. */
export type OwedEnd = { machine: MachineRef } & ({ tab: string; chat: string | null; session: AppSessionId } | { chat: string; keep: string[] });
type Kept = OwedEnd & { at: number };

const KEY = 'maws.terminals.owed-ends';
const KEPT_MS = 30 * 24 * 60 * 60_000; // a machine away for longer has most likely ended them itself

function read(): Kept[] {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '[]') as Kept[];
    return kept.filter(({ at }) => Date.now() - at < KEPT_MS);
  } catch {
    return [];
  }
}
function write(kept: Kept[]): void {
  if (kept.length === 0) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(kept));
}
const same = (a: OwedEnd, b: OwedEnd) => a.machine === b.machine && a.chat === b.chat && ('tab' in a ? a.tab : null) === ('tab' in b ? b.tab : null);

async function send(owed: OwedEnd): Promise<boolean> {
  if (!('tab' in owed)) return (await ipc.invoke('pty.endBefore', { chat: owed.chat, keep: owed.keep }, { machine: owed.machine })).ok;
  const listed = owed.chat !== null ? await ipc.invoke('pty.listBefore', { chat: owed.chat }, { machine: owed.machine }) : await ipc.invoke('pty.listFor', { appSessionId: owed.session });
  if (!listed.ok) return false;
  const ended = await Promise.all(listed.value.ptys.filter((pty) => pty.label === owed.tab && pty.alive).map(({ ptyId }) => ipc.invoke('pty.kill', { ptyId })));
  return ended.every((result) => result.ok || /unknown pty/.test(result.error.message));
}

async function pay(owed: OwedEnd): Promise<boolean> {
  const done = await send(owed).catch(() => false);
  if (done) write(read().filter((kept) => !same(kept, owed)));
  return done;
}

/** Ends them now, or when their machine can next be told; false: it couldn't be told now. */
export function endThere(owed: OwedEnd): Promise<boolean> {
  write([...read().filter((kept) => !same(kept, owed)), { ...owed, at: Date.now() }]); // before the machine is asked: the app may be gone before it answers
  return pay(owed);
}

/** Sends each machine what it is owed whenever it comes up. */
export function connectOwedEnds(): () => void {
  const up = new Set<MachineRef>();
  const look = () => {
    const { machines } = useMachines.getState();
    for (const [machine, { state }] of machines) {
      if (state !== 'up') up.delete(machine);
      else if (!up.has(machine)) {
        up.add(machine);
        for (const owed of read()) if (owed.machine === machine) void pay(owed);
      }
    }
  };
  look();
  return useMachines.subscribe(look);
}
