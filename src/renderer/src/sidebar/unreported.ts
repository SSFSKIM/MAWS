// Which machines the Attention view can't speak for (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md:
// "nothing waiting" is not "two machines haven't reported"). A machine has reported while what waits there is its own word
// (stores/attention.ts's `reported`), which main takes back once it is shown offline. Silence says nothing of why, so
// neither do the words. Left out: a machine that took this Mac's access away, and another person's with no session of this
// person's listed on it, where nobody knows whether anything there is theirs to see.
import { useEffect, useState } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import { machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { selectShownOffline, usePhaseClock } from '../app/machine-mark';
import { readable, useWhileShown } from '../app/shown';
import { useAttention } from '../stores/attention';
import { useMachines, type MachinesStore } from '../stores/machines';
import { sameValue } from '../stores/same';
import { useSessions, type SessionsState } from '../stores/sessions';

/** How long a machine has to report after the roster first names it: links come up within seconds of a start. */
export const FIRST_WORD_MS = 10_000;

const attentionStore = readable(useAttention);
const sessionsStore = readable(useSessions);
type Roster = Pick<MachinesStore, 'machines' | 'named'>;
const waitsUntil = ({ named }: Roster, machine: MachineRef): number => (named.get(machine) ?? 0) + FIRST_WORD_MS;

/** `reported`: the machines whose word stands; `listed`: other machines' sessions. */
export function unreported(roster: Roster, reported: ReadonlySet<MachineRef>, listed: SessionsState['listed'], now: number): MachineState[] {
  const matters = ({ ref, owner }: MachineState) => owner !== false || [...listed].some(([id, session]) => session.mine && machineOf(id) === ref);
  return [...roster.machines.values()].filter((machine) => {
    const { ref, local, refusal } = machine;
    if (local || refusal !== undefined || now < waitsUntil(roster, ref)) return false;
    return (!reported.has(ref) || selectShownOffline(roster, ref, now)) && matters(machine);
  });
}

export type Silent = Pick<MachineState, 'ref' | 'name'>;
/** Those machines, followed in a render; `still`: no line comes or goes, since it would move the rows under a pointer. */
export function useUnreported(still: boolean): readonly Silent[] {
  const machines = useMachines((s) => s.machines);
  const named = useMachines((s) => s.named);
  const reported = useWhileShown(attentionStore, (s) => s.reported);
  const listed = useWhileShown(sessionsStore, (s) => s.listed);
  const phases = usePhaseClock();
  const [clock, setClock] = useState(Date.now);
  const now = Math.max(phases, clock);
  const next = Math.min(...[...machines.keys()].map((ref) => waitsUntil({ machines, named }, ref)).filter((at) => at > now));
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  const names = unreported({ machines, named }, reported, listed, now).map(({ ref, name }): Silent => ({ ref, name }));
  const [drawn, setDrawn] = useState<readonly Silent[]>(names);
  if (sameValue(names, drawn) || (still && (names.length === 0) !== (drawn.length === 0))) return drawn;
  setDrawn(names);
  return names;
}
