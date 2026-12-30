// The one ask a far window makes (RW10 X9): `history.window` on the machine a conversation is on. Everything here takes it
// as a `HistoryHost`, so that the tests and the harness stand a synthetic one in its place.
import { HISTORY_WINDOW_MAX_ASK, PLACES_CAPABILITY, type HistoryAnswer, type HistoryFrom, type HistoryOf } from '@shared/graph/history-place';
import type { AgentId } from '@shared/graph/ids';
import { RESULTS_CAPABILITY } from '@shared/ipc/schema/history';
import type { MachineRef } from '@shared/machine/ref';
import { ipc } from '../../ipc/client';
import { useMachines } from '../../stores/machines';

export interface HistoryAsk {
  of: HistoryOf;
  agent?: AgentId; // one of its agents' own transcript; absent: the conversation's
  from: HistoryFrom;
}
/**
 * `away`: no answer came, and another ask may bring one. `older`: the machine's MAWS doesn't serve it. `no-maws`: it is
 * none of the machines MAWS reaches.
 */
export type HistoryHeard = HistoryAnswer | { is: 'away' } | { is: 'older' } | { is: 'no-maws' };

export interface HistoryHost {
  ask(machine: string, ask: HistoryAsk): Promise<HistoryHeard>;
  /** Whether the machine serves the ask; null while only an ask can tell. */
  serves(machine: string): boolean | null;
  /** Tells `then`, once, that an ask that found the machine `away` is worth making again: it is back, or is known not to come back. */
  back(machine: string, then: () => void): () => void;
}

/** One answer: enough to read on for some screens, and across a slow link in a second or two. */
export const WINDOW_BYTES = Math.min(256 * 1024, HISTORY_WINDOW_MAX_ASK);
const AGAIN_MS = 2_000;

/** No machine that MAWS reaches: an answered roster doesn't name it, as it does one whose link is down. */
const isNoMachine = (machine: string): boolean => {
  const { roster, machines } = useMachines.getState();
  return machine !== ipc.localMachine && roster === 'answered' && !machines.has(machine as MachineRef);
};
const refusalOf = (error: { issues?: unknown }) => (error.issues as { refusal?: unknown } | null | undefined)?.refusal;

export const ipcHistory: HistoryHost = {
  async ask(machine, { of, agent, from }) {
    const input = { of, from, maxBytes: WINDOW_BYTES, ...(agent !== undefined && { agent }) };
    const target = { machine: machine as MachineRef };
    const results = machine === ipc.localMachine || useMachines.getState().machines.get(target.machine)?.capabilities?.includes(RESULTS_CAPABILITY);
    let result = await ipc.invoke('history.window', results ? { ...input, results: true } : input, target);
    if (results && !result.ok && (result.error.code === 'invalid_input' || refusalOf(result.error) === 'malformed')) result = await ipc.invoke('history.window', input, target);
    if (result.ok) return result.value;
    if (refusalOf(result.error) === 'not-offered') return { is: 'older' };
    if (isNoMachine(machine)) return { is: useMachines.getState().left.has(machine as MachineRef) ? 'unavailable' : 'no-maws' }; // one that left may well run it
    // This Mac's own host is of another build when it doesn't know the command, and then says no more than that it failed
    return machine === ipc.localMachine && result.error.code !== 'host_unavailable' ? { is: 'older' } : { is: 'away' };
  },
  serves(machine) {
    if (machine === ipc.localMachine) return null;
    const state = useMachines.getState().machines.get(machine as MachineRef);
    return state?.state === 'up' && state.capabilities !== undefined ? state.capabilities.includes(PLACES_CAPABILITY) : null;
  },
  back(machine, then) {
    const up = () => (machine === ipc.localMachine ? 'up' : useMachines.getState().machines.get(machine as MachineRef)?.state);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = useMachines.subscribe(() => look());
    const stop = () => {
      off();
      clearTimeout(timer);
    };
    let called = false;
    const worth = () => up() === 'up' || isNoMachine(machine);
    const look = () => {
      if (called || timer !== undefined || !worth()) return;
      timer = setTimeout(() => {
        timer = undefined;
        if (!worth()) return;
        called = true;
        stop();
        then();
      }, AGAIN_MS);
    };
    look();
    return stop;
  },
};

let host: HistoryHost = ipcHistory;
export const historyHost = (): HistoryHost => host;
/** Another host in its place, for a test or the harness; the returned function puts back the one before it. */
export function setHistoryHost(next: HistoryHost): () => void {
  const before = host;
  host = next;
  return () => {
    if (host === next) host = before;
  };
}
