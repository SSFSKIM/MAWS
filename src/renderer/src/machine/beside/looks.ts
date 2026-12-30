// What was seen of the person's other machines in this run of the app, for what is said of them elsewhere than on their own
// page (RW10 G11, P6): the page of a thing, the sheet that adds one. It is written by every look this window makes and
// starts none by itself, since each asks a machine for about a second; whoever asks for one was pressed to.
//
// A look is a person's and a machine's (MachineState's `bound`), as on that machine's page: it is shown to nobody else, and
// goes with the right to it. It ends with the app.
import { create } from 'zustand';
import type { BesideAnswer } from '@shared/ipc/schema/customization';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { isListed, useMachines } from '../../stores/machines';
import { LOOK_AGAIN_MS } from '../look-again';
import { setsUp } from './SetupRow';
import type { Why } from './words';

export type Read = Extract<BesideAnswer, { is: 'read' }>;
interface Seen { read: Read; at: number; under: string | undefined }
interface Looks {
  seen: ReadonlyMap<MachineRef, Seen>;
  /** Those that are being looked at. */
  out: ReadonlyMap<MachineRef, Promise<BesideAnswer>>;
  /** Why the last look of one saw nothing. */
  why: ReadonlyMap<MachineRef, Why>;
}
export const useLooks = create<Looks>(() => ({ seen: new Map(), out: new Map(), why: new Map() }));

type Owner = Pick<MachineState, 'ref' | 'bound'>;
export function stillOwn({ ref, bound }: Owner, machines = useMachines.getState().machines): boolean {
  const entry = machines.get(ref);
  return entry !== undefined && isListed(entry) && setsUp(entry) && entry.bound === bound;
}
const without = <T,>(of: ReadonlyMap<MachineRef, T>, machine: MachineRef): ReadonlyMap<MachineRef, T> => new Map([...of].filter(([each]) => each !== machine));

/** One look at both, and what came of it. */
export async function lookAt(machine: MachineRef, entry: Owner | undefined = useMachines.getState().machines.get(machine)): Promise<BesideAnswer> {
  const gone = { is: 'unread', why: 'gone' } as const;
  if (entry === undefined || !stillOwn(entry)) return gone;
  const pending = useLooks.getState().out.get(machine);
  if (pending !== undefined) return pending;
  const under = entry.bound;
  const request = ipc.invoke('customization.beside', { machine, bound: under }).then((answer): BesideAnswer => {
    if (useLooks.getState().out.get(machine) !== request || !stillOwn(entry)) return gone;
    const said: BesideAnswer = answer.ok ? answer.value : { is: 'unread', why: 'there' };
    useLooks.setState(({ seen, out, why }) => ({
      out: without(out, machine),
      ...(said.is === 'read' ? { seen: new Map([...seen, [machine, { read: said, at: Date.now(), under }]]), why: without(why, machine) }
        : { why: new Map([...why, [machine, said.why]]), ...((said.why === 'gone' || said.why === 'not-offered') && { seen: without(seen, machine) }) }),
    }));
    return said;
  });
  useLooks.setState(({ out }) => ({ out: new Map([...out, [machine, request]]) }));
  return request;
}
useMachines.subscribe(({ machines }, before) => {
  if (machines === before.machines) return;
  const { seen, out, why } = useLooks.getState();
  const gone = new Set([...before.machines.values()].filter((entry) => !stillOwn(entry, machines)).map(({ ref }) => ref));
  const keep = <T,>(all: ReadonlyMap<MachineRef, T>) => new Map([...all].filter(([ref]) => !gone.has(ref)));
  if ([...gone].some((ref) => seen.has(ref) || out.has(ref) || why.has(ref))) useLooks.setState({ seen: keep(seen), out: keep(out), why: keep(why) });
});

export const seenOf = ({ ref, bound }: Pick<MachineState, 'ref' | 'bound'>, { seen }: Looks = useLooks.getState()): Seen | null => { const one = seen.get(ref); return one !== undefined && one.under === bound ? one : null; };
/** The last look, where it is recent enough to begin a change with, else a new one: when it was, or why there is none. */
export async function freshLook(entry: Pick<MachineState, 'ref' | 'bound'>): Promise<Read | Why> {
  if (!stillOwn(entry)) return 'gone';
  const seen = seenOf(entry);
  if (seen !== null && Date.now() - seen.at < LOOK_AGAIN_MS) return seen.read;
  const said = await lookAt(entry.ref, entry);
  return said.is === 'read' ? said : said.why;
}
