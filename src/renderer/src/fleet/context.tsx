// What every view of the package reads beside its props (docs/doperpowers/specs/2026-12-06-fleet-view-fv4-fleet-and-inbox-design.md,
// G1): the host, the data, and the one way an act is sent. A store part's act is a press, which the host's presses then
// hold; a local part's goes to its own door, and its answer is drawn here as an answered press of the same shape until
// the view is left, since nothing waits for it (V5).
import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import type { FleetPart, FleetPress } from '@shared/fleet/parts';
import type { FleetData, FleetHost } from './host';

export type SendAct = (part: FleetPart, kind: 'channel' | 'message', line: Record<string, unknown> & { key: string }, record: string | null) => Promise<string | null>;

type Fleet = { host: FleetHost; data: FleetData; presses: readonly FleetPress[]; send: SendAct };

const FleetContext = createContext<Fleet | null>(null);

export function useFleet(): Fleet {
  const fleet = useContext(FleetContext);
  if (fleet === null) throw new Error('a Fleet View view is drawn inside FleetProvider');
  return fleet;
}

export function FleetProvider({ host, data, children }: { host: FleetHost; data: FleetData; children: ReactNode }) {
  const [answered, setAnswered] = useState<readonly FleetPress[]>([]);
  const presses = useMemo(() => (answered.length === 0 ? data.presses : [...data.presses, ...answered]), [data.presses, answered]);
  const send: SendAct = async (part, kind, line, record) => {
    if (part.sort === 'store') {
      const pressed = await host.press(part.machine.ref, kind, line, record);
      return pressed.sent === 'no' ? pressed.message : null;
    }
    const answer = await part.door(kind, line);
    if ('refused' in answer) return answer.refused;
    const at = new Date().toISOString();
    setAnswered((held) => [...held, { machine: part.machine.ref, kind, key: line.key, record, recorded: at, lines: [line], standing: { key: line.key, state: 'answered', at, receipt: answer.verdict, verdicts: {} } }]);
    return null;
  };
  return <FleetContext.Provider value={{ host, data, presses, send }}>{children}</FleetContext.Provider>;
}
