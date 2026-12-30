// RW10 G10: whether a side thread can open beside a session, for the comment's form and the side questions' "Continue as
// thread" alike. On another machine it opens as a Fork does there: for the machine's owners, on a build that offers it, of a
// session MAWS runs. `never` is why it can't whatever the link does next, `now` that or why it can't at this moment; null for
// both on this Mac.
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../ipc/client';
import { useRemoteLaneA } from '../lane-a/remote-session';
import { useRemoteBarred, useRemoteUnavailable } from '../lane-b/remote-unavailable';
import { useMachines } from '../stores/machines';
import { machineName } from '../stores/org-projects';
import { SIDE_COPY } from './copy';

export function useThreadUnavailable(parent: AppSessionId): { never: string | null; now: string | null } {
  const terminal = useRemoteLaneA(parent);
  const machine = useMachines((s) => (isAddress(parent) ? machineName(s.machines, machineOf(parent), ipc.localMachine) : ''));
  const barred = useRemoteBarred(parent, 'side.thread.open');
  const away = useRemoteUnavailable(parent, 'side.thread.open');
  const never = terminal && machine !== '' ? SIDE_COPY.composer.threadTerminal(machine) : barred;
  return { never, now: never ?? away };
}
