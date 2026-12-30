// The way to a place from outside any session's tab (RW10 P1, P6): a search's hit, a link that names only a conversation.
// Where the lists show its session on that machine, that session's tab is brought forward and the place gone to in it. A
// conversation no session is in there any more, or one the lists don't show, opens to be read in a tab of its own, in the
// space in front.
import type { Place } from '@shared/graph/history-place';
import type { AppSessionId } from '@shared/graph/ids';
import { isAddress, machineOf } from '@shared/machine/address';
import { ipc } from '../../ipc/client';
import { panelHost, shownSession } from '../../panel/host';
import { useLayout } from '../../stores/layout';
import { useSessions } from '../../stores/sessions';
import { conversationIn, goToPlace, listedIn } from './go';

export const READ_TOOL = 'conversation';
export interface ToRead { machine: string; place: Place }
/** `here`: in the space in front, its session's tab too. `session`: the one the caller was given with the place. */
// A title from a result is private. The fresh open alone can lend it to an
// authorized answer that lacks one, never the layout or a restored tab.
export const pickedTitles = new WeakMap<object, string>();
export interface ToOpen extends ToRead { title?: string; here?: boolean; session?: AppSessionId }

/** The session's tab a place of its machine is gone to in: never one on another machine, which would be somewhere else without a word. */
function tabFor({ machine, place: { conversation }, session }: ToOpen): AppSessionId | undefined {
  const { records, listed } = useSessions.getState();
  if (session !== undefined && (isAddress(session) ? machineOf(session) : ipc.localMachine) === machine && (records.has(session) || listed.has(session))) {
    const named = conversationIn(session); // null: the lists don't say, and the caller does
    if (named === null || named === conversation) return session;
  }
  return listedIn(conversation).find((each) => each.machine === machine)?.session;
}

export function openPlace(to: ToOpen): void {
  const { machine, place, here = false } = to;
  const session = tabFor(to);
  const layout = useLayout.getState();
  if (session !== undefined) {
    if (here) layout.openSession(session, { here: true });
    else layout.goToChat(session);
    void goToPlace({ tab: session, machine, place });
    return;
  }
  const params = { machine, place };
  if (to.title) pickedTitles.set(params, to.title);
  panelHost.addTool<ToRead>(READ_TOOL, { appSessionId: shownSession(), params, at: { place: 'main' } });
  layout.revealMain();
  layout.closeDestination();
}
