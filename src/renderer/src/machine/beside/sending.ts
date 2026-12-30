// One press that adds a thing on several machines (RW10 G11, P6): the ordinary list and act of each (src/main/machines/
// setups.ts), begun one after another, so that each machine is confirmed by itself and tells its own end. What a machine is
// asked for is what the sheet showed of it; one that is refused, or not confirmed, holds up none of the others. It goes on
// where the sheet that tells of it (./Sent.tsx) is closed: the press was for all of them.
import { create } from 'zustand';
import type { OnTarget, Thing } from '@shared/customized/list';
import type { MachineState } from '@shared/ipc/schema/machines';
import { ipc } from '../../ipc/client';
import { useMachines } from '../../stores/machines';
import { listOf } from './ChangeSheet';
import { freshLook, lookAt, stillOwn } from './looks';
import { ON } from './on-words';
import { lineOf, whyNot } from './change-words';

export interface Going {
  entry: Pick<MachineState, 'ref' | 'name' | 'bound' | 'setupChannel'>;
  thing: Thing;
  /** The item of Discover's. */
  catalog: string;
  /** The list that was shown; null: it says no more than the sheet did, and is made as its turn comes. */
  question: string | null;
  on: OnTarget;
  state: 'waits' | 'asks' | { op: string } | { refused: string; again: boolean };
}
/** `here`: what this Mac's own is told by, where it is one of them. */
interface Sending { name: string; here: string | null; rows: readonly Going[] }
export const useSending = create<{ now: Sending | null }>(() => ({ now: null }));
export const closeSending = (): void => useSending.setState({ now: null });

export function stillThere(entry: Going['entry'], machines = useMachines.getState().machines): boolean {
  const now = machines.get(entry.ref);
  return entry.bound !== undefined && entry.setupChannel !== undefined && stillOwn(entry, machines) && now?.state === 'up' && now.setupChannel === entry.setupChannel;
}

const away = (name: string) => ({ refused: whyNot('offline', name), again: false });
// Nothing of a machine stays in the result sheet for its next owner. A lost channel ends only what hasn't left.
useMachines.subscribe(({ machines }) => {
  const { now } = useSending.getState();
  if (now === null) return;
  const rows = now.rows.filter(({ entry }) => stillOwn(entry, machines)).map((row) =>
    (row.state === 'waits' || (typeof row.state === 'object' && 'again' in row.state && row.state.again)) && !stillThere(row.entry, machines) ? { ...row, state: away(row.entry.name) } : row);
  if (rows.length !== now.rows.length || rows.some((row, i) => row !== now.rows[i])) useSending.setState({ now: rows.length === 0 && now.here === null ? null : { ...now, rows } });
});

async function ask({ entry, thing, catalog, question, on }: Going, current: () => boolean): Promise<Going['state']> {
  const { ref: machine, name } = entry;
  const refused = (words: string, again = false): Going['state'] => ({ refused: words, again });
  if (!current()) return away(name);
  let id = question;
  if (id === null) {
    const look = await freshLook(entry);
    if (!current()) return away(name);
    const list = typeof look === 'string' ? null : await listOf(machine, look.at, thing, async () => {
      if (!current()) return null;
      const said = await lookAt(machine, entry);
      return current() && said.is === 'read' ? said.at : null;
    }, { catalog, on });
    if (list?.is !== 'list') return refused(whyNot(typeof look === 'string' ? look : (list?.why ?? 'failed'), name));
    const [line] = list.things;
    if (line === undefined || line.no !== null) return refused(line === undefined ? whyNot('nothing', name) : lineOf(line, name).words);
    id = list.question;
  }
  if (!current()) return away(name);
  const answer = await ipc.invoke('customization.change', { machine, question: id, ticked: [0] });
  if (!answer.ok) return refused(ON.unknown);
  const said = answer.value;
  return said.is === 'refused' ? refused(whyNot(said.why, name), said.why === 'step-up-cancelled' && current()) : { op: said.op };
}

/** Those that wait, in their order. */
async function go(sending: Sending): Promise<void> {
  // The press outlives its sheet. Even a brief loss while another machine waits for a touch ends that turn.
  const left = new Set<Going>();
  const off = useMachines.subscribe(({ machines }) => {
    for (const row of sending.rows) if (!stillThere(row.entry, machines)) left.add(row);
  });
  try {
    for (const row of sending.rows) {
      if (row.state !== 'waits') continue;
      const current = () => !left.has(row) && stillThere(row.entry);
      const tell = (state: Going['state']) => {
        const { now } = useSending.getState();
        if (now?.rows.some((each) => each.on === row.on)) useSending.setState({ now: { ...now, rows: now.rows.map((each) => each.on === row.on ? { ...each, state } : each) } });
      };
      if (current()) tell('asks');
      tell(await ask(row, current));
    }
  } finally {
    off();
  }
}
export function send(sending: Sending): void {
  useSending.setState({ now: sending });
  void go(sending);
}
/** Once more for the one that wasn't confirmed. */
export function sendAgain(at: number): void {
  const { now } = useSending.getState();
  const previous = now?.rows[at]?.state;
  if (now === null || typeof previous !== 'object' || !('again' in previous) || !previous.again || now.rows.some(({ state }) => state === 'waits' || state === 'asks')) return;
  send({ ...now, rows: now.rows.map((row, i): Going => (i === at ? { ...row, state: 'waits' } : row)) });
}
