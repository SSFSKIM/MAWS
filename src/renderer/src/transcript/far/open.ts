// The way to a place from outside any session's tab (RW10 P1, P6): a search's hit, a link that names only a conversation.
// Where the lists show its session, that session's tab is brought forward and the place gone to in it. A conversation no
// session is in any more, or one the lists don't show, opens to be read in a tab of its own, in the space in front.
import type { Place } from '@shared/graph/history-place';
import { panelHost, shownSession } from '../../panel/host';
import { useLayout } from '../../stores/layout';
import { goToPlace, listedIn } from './go';

export const READ_TOOL = 'conversation';
export interface ToRead { machine: string; place: Place }

export function openPlace({ machine, place }: ToRead): void {
  const listed = listedIn(place.conversation);
  const found = listed.find((each) => each.machine === machine) ?? listed[0];
  const layout = useLayout.getState();
  if (found !== undefined) {
    layout.goToChat(found.session);
    void goToPlace({ tab: found.session, machine: found.machine, place });
    return;
  }
  panelHost.addTool<ToRead>(READ_TOOL, { appSessionId: shownSession(), params: { machine, place }, at: { place: 'main' } });
  layout.revealMain();
  layout.closeDestination();
}
