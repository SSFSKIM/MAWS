// Which machines the Attention view can't speak for (docs/doperpowers/specs/2026-12-20-remote-workstation-design.md:
// "nothing waiting" is not "two machines haven't reported"). A machine has reported once its attention came in this run
// (stores/attention.ts's `heard`) and it is not shown offline since. Silence says nothing of why, so neither do the words.
// Left out: a machine that took this Mac's access away, and another person's that never answered here, where nobody knows
// whether anything on it is this person's to see.
import { useEffect, useState } from 'react';
import type { MachineState } from '@shared/ipc/schema/machines';
import type { MachineRef } from '@shared/machine/ref';
import { readable, useWhileShown } from '../app/shown';
import { selectShownOffline, usePhaseClock } from '../app/machine-mark';
import { useAttention, type AttentionState } from '../stores/attention';
import { useMachines, type MachinesStore } from '../stores/machines';

/** How long a machine has to report after the roster first names it: links come up within seconds of a start. */
export const FIRST_WORD_MS = 10_000;

const attentionStore = readable(useAttention);
type Roster = Pick<MachinesStore, 'machines' | 'named'>;
type Heard = Pick<AttentionState, 'heard' | 'offline'>;
const waitsUntil = ({ named }: Roster, machine: MachineRef): number => (named.get(machine) ?? 0) + FIRST_WORD_MS;

export function unreported(roster: Roster, { heard, offline }: Heard, now: number): MachineState[] {
  return [...roster.machines.values()].filter((machine) => {
    const { ref, local, refusal, owner } = machine;
    if (local || refusal !== undefined) return false;
    if (heard.has(ref)) return offline.has(ref) || selectShownOffline(roster, ref, now);
    return owner !== false && now >= waitsUntil(roster, ref);
  });
}

/** The names of those machines, followed in a render; `still`, as they were: their line stands above rows a pointer is on. */
export function useUnreported(still: boolean): readonly string[] {
  const machines = useMachines((s) => s.machines);
  const named = useMachines((s) => s.named);
  const heard = useWhileShown(attentionStore, (s) => s.heard);
  const offline = useWhileShown(attentionStore, (s) => s.offline);
  const phases = usePhaseClock();
  const [clock, setClock] = useState(Date.now);
  const now = Math.max(phases, clock);
  const next = Math.min(...[...machines.keys()].filter((ref) => !heard.has(ref)).map((ref) => waitsUntil({ machines, named }, ref)).filter((at) => at > now));
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [next]);
  const names = unreported({ machines, named }, { heard, offline }, now).map((machine) => machine.name);
  const [kept, setKept] = useState<readonly string[]>(names);
  if (still || names.join('\n') === kept.join('\n')) return kept;
  setKept(names);
  return names;
}
