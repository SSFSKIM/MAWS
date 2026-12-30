// One press that adds a thing on several machines (RW10 G11, P6): the ordinary list and act of each (src/main/machines/
// setups.ts), begun one after another, so that each machine is confirmed by itself and tells its own end. What a machine is
// asked for is what the sheet showed of it; one that is refused, or not confirmed, holds up none of the others. It goes on
// where the sheet that tells of it (./Sent.tsx) is closed: the press was for all of them.
import { create } from 'zustand';
import type { Thing } from '@shared/customized/list';
import type { MachineState } from '@shared/ipc/schema/machines';
import { ipc } from '../../ipc/client';
import { listOf } from './ChangeSheet';
import { freshLook, lookAt } from './looks';
import { lineOf, whyNot } from './change-words';

export interface Going {
  entry: Pick<MachineState, 'ref' | 'name' | 'bound'>;
  thing: Thing;
  /** The item of Discover's. */
  catalog: string;
  /** The list that was shown; null: it says no more than the sheet did, and is made as its turn comes. */
  question: string | null;
  /** The address the person chose for it. */
  address: string | null;
  state: 'waits' | 'asks' | 'sent' | { refused: string; again: boolean };
}
/** `here`: what this Mac's own is told by, where it is one of them. */
interface Sending { name: string; here: string | null; rows: readonly Going[] }
export const useSending = create<{ now: Sending | null }>(() => ({ now: null }));
export const closeSending = (): void => useSending.setState({ now: null });

const lookAgain = (machine: MachineState['ref']) => async (): Promise<string | null> => { const said = await lookAt(machine); return said.is === 'read' ? said.at : null; };

async function ask({ entry, thing, catalog, question, address }: Going): Promise<Going['state']> {
  const { ref: machine, name } = entry;
  const refused = (words: string, again = false): Going['state'] => ({ refused: words, again });
  let options: { at: number; name: string; value: string }[] = [];
  let id = question;
  if (id === null) {
    const look = await freshLook(entry);
    const list = typeof look === 'string' ? null : await listOf(machine, look.at, thing, lookAgain(machine), { catalog });
    if (list?.is !== 'list') return refused(whyNot(typeof look === 'string' ? look : (list?.why ?? 'failed'), name));
    const [line] = list.things;
    if (line === undefined || line.no !== null) return refused(line === undefined ? whyNot('nothing', name) : lineOf(line, name).words);
    if (address !== null && line.options.some((each) => each.address !== undefined)) options = [{ at: line.at, name: 'address', value: address }];
    id = list.question;
  }
  const answer = await ipc.invoke('customization.change', { machine, question: id, ticked: [0], ...(options.length > 0 && { options }) });
  const said = answer.ok ? answer.value : { is: 'refused' as const, why: 'failed' };
  return said.is === 'refused' ? refused(whyNot(said.why, name), said.why === 'step-up-cancelled') : 'sent';
}

/** Those that wait, in their order. */
async function go(sending: Sending): Promise<void> {
  let now = sending;
  const tell = (at: number, state: Going['state']) => {
    const next = { ...now, rows: now.rows.map((row, i) => (i === at ? { ...row, state } : row)) };
    if (useSending.getState().now === now) useSending.setState({ now: next }); // else it was closed
    now = next;
  };
  for (const [at, row] of sending.rows.entries()) {
    if (row.state !== 'waits') continue;
    tell(at, 'asks');
    tell(at, await ask(row));
  }
}
export function send(sending: Sending): void {
  useSending.setState({ now: sending });
  void go(sending);
}
/** Once more for the one that wasn't confirmed. */
export function sendAgain(at: number): void {
  const { now } = useSending.getState();
  if (now === null || now.rows.some(({ state }) => state === 'waits' || state === 'asks')) return;
  send({ ...now, rows: now.rows.map((row, i): Going => (i === at ? { ...row, state: 'waits' } : row)) });
}
