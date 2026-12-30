// UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, M3): what the notice's classifier is handed
// about a session (`notice.ts` asks no store itself): its machine's display name as the roster gives it, null for a
// session of this Mac (and for no session), and whether the session's listing says it is the person's own (`listed.mine`),
// null with no listing. Followed, so a roster or a listing that arrives draws the notice again. The branch review: a file
// read by its artifact alone (no session the window knows) is read on the artifact's machine, which the place then names.
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import type { MachineRef } from '@shared/machine/ref';
import { useAwayReason } from '../../../app/machine-mark';
import { usePlace } from '../../../ipc/place';
import { ipc } from '../../../ipc/client';
import { useHeldRecord } from '../../../lane-a/terminal-records';
import { useMachines } from '../../../stores/machines';
import { machineName } from '../../../stores/org-projects';
import { useSessions } from '../../../stores/sessions';

export interface NoticePlace {
  machine: string | null;
  mine: boolean | null;
  terminal: boolean; // another machine's session a terminal runs, by its listing, whose machine gave no record of it
  away?: string; // why the machine is away (condition.ts's `awayReason`); undefined while it isn't known to be
}

const elsewhere = (appSessionId: AppSessionId | null): appSessionId is AppSessionId =>
  appSessionId !== null && isAddress(appSessionId) && machineOf(appSessionId) !== ipc.localMachine;

export function useNoticePlace(appSessionId: AppSessionId | null, artifactMachine: MachineRef | null = null): NoticePlace {
  const place = usePlace(appSessionId); // RW9 F1: a chat set to another machine reads its files there before it starts
  const machine = useMachines((s) =>
    place.at !== 'session' ? place.name : elsewhere(appSessionId) ? machineName(s.machines, machineOf(appSessionId), ipc.localMachine) : artifactMachine !== null && artifactMachine !== ipc.localMachine ? machineName(s.machines, artifactMachine, ipc.localMachine) : null,
  );
  const mine = useSessions((s) => (appSessionId === null ? null : (s.listed.get(appSessionId)?.mine ?? null)));
  const held = useHeldRecord(appSessionId) !== null;
  const terminal = useSessions((s) => appSessionId !== null && s.listed.get(appSessionId)?.lane === 'A') && !held;
  const ref = place.at !== 'session' ? place.machine : elsewhere(appSessionId) ? machineOf(appSessionId) : (artifactMachine ?? ipc.localMachine);
  const away = useAwayReason(ref, machine ?? '');
  return { machine, mine, terminal, ...(machine !== null && away !== undefined ? { away } : {}) };
}
