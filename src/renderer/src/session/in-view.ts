// Which conversations the person can see, and which one has the keyboard (session tabs, 2026-12-22, Binding 4). One answer
// for the keys (`../composer/ComposerAppKeys`), the prompts' own keys (`../request-card/prompt-guard`) and what main is
// told of the conversation being looked at (`./visibility`).
import type { AppSessionId } from '@shared/graph/ids';
import { mainAreaOnScreen } from '../app/shell-view';
import { OPEN_OVERLAY } from '../keymap/dispatcher';
import { cardHost, cardSession, chatPresentation, useFloatingCard } from '../shell/floating';
import { SIDE_TOOL_ID } from '../side/actions';
import { sideChildrenShown } from '../side/store';
import { pageOpen, useLayout, type LayoutState } from '../stores/layout';
import { currentSet, floatingPane } from '../stores/layout-model';
import { frontIn, sideInView, type PlaceName } from '../stores/spaces';
import type { TabRef } from '@shared/ipc/schema/layout';

export interface ConversationInView {
  session: AppSessionId;
  place: PlaceName; // the floating chat stands for the main area, whose conversation it draws
  used: boolean; // in the pane or the group its place used last
  covered: boolean; // mounted under the open Overview, which lies over the main area alone
  bar: boolean; // its message box alone (the floating chat closed to its bar)
}

/** The conversations drawn now: a session's tab, the side thread a Side pane draws, and the floating chat; none under a page. `sideChildren`: each parent's thread its Side pane draws. */
export function conversationsDrawn(state: LayoutState, sideChildren: ReadonlyMap<AppSessionId, AppSessionId> = sideChildrenShown()): ConversationInView[] {
  if (pageOpen(state)) return [];
  const mainShown = mainAreaOnScreen(state, window.innerWidth);
  const child = state.shown === null ? undefined : sideChildren.get(state.shown);
  const drawnIn = (place: PlaceName, tabs: readonly TabRef[]): ConversationInView[] => {
    const front = frontIn(state, place)?.id;
    return tabs.flatMap((tab) => {
      const session = tab.kind === 'session' ? tab.appSessionId : tab.kind === 'tool' && tab.toolId === SIDE_TOOL_ID ? child : undefined;
      return session === undefined ? [] : [{ session, place, used: tab.id === front, covered: place === 'main' && state.overviewOpen, bar: false }];
    });
  };
  const set = currentSet(state.main);
  const floated = floatingPane(set); // the card draws that pane's conversation
  const docked = set.panes.flatMap((pane, index) => (index === floated ? [] : pane.tabs.filter((tab) => tab.id === pane.activeTabId)));
  const drawn = [...(mainShown ? drawnIn('main', docked) : []), ...drawnIn('side', sideInView(state))];
  const host = cardHost(state);
  const session = cardSession(state);
  const presentation = chatPresentation(useFloatingCard.getState());
  if (session === null || presentation === 'hidden' || (host === 'split' && !mainShown)) return drawn;
  const front = frontIn(state, 'main');
  const used = host === 'panel' || (front?.kind === 'session' && front.appSessionId === session);
  return [...drawn, { session, place: 'main', used, covered: host === 'split' && state.overviewOpen, bar: presentation === 'bar' }];
}

const SIDEBAR = '#region-panel, [data-pane="side"]';
const PLACES = `#region-main, [data-chrome-pane], [data-pane], ${SIDEBAR}`;

/** Whether the open Overview lies over this element: it covers the main area, not the right sidebar. */
export const underOverview = (element: Element): boolean => useLayout.getState().overviewOpen && element.closest(SIDEBAR) === null;

// The conversation in front in the place used last, where it can be seen.
const usedLast = (state: LayoutState, inView: readonly ConversationInView[]): AppSessionId | null => inView.find(({ place, used }) => used && place === state.focusedPlace)?.session ?? null;
const uncovered = (state: LayoutState) => conversationsDrawn(state).filter(({ covered }) => !covered);

/**
 * The conversation that has the keyboard, which a key that stops or answers something acts on: the one the keyboard is
 * in, else the one in front where the keyboard is. A press on a transcript's text leaves nothing focused, and a menu or a
 * dialog holds the keyboard for what opened it: both count as the place used last. With the keyboard anywhere else (the
 * session list, the toolbar), or in a place that shows no conversation, the only one in view, and none when two are. While
 * the Overview is open the keyboard is the Overview's, but where the right sidebar has it.
 */
export const conversationWithKeyboard = (state: LayoutState = useLayout.getState()): AppSessionId | null => holding(state, true);

/** Whether a press that nothing on screen holds is for this conversation: only where it is in front in the place used last, however few are in view. */
export const takesLoosePress = (session: AppSessionId): boolean => holding(useLayout.getState(), false) === session;

function holding(state: LayoutState, onlyOne: boolean): AppSessionId | null {
  if (pageOpen(state)) return null;
  const active = document.activeElement;
  const holder = active === null || active === document.body || active.closest('[inert], [hidden], [aria-hidden="true"]') !== null ? null : active;
  if (state.overviewOpen && !holder?.closest(SIDEBAR)) return null;
  const own = holder?.closest<HTMLElement>('[data-composer], [data-conversation]')?.dataset;
  if (own !== undefined) return (own.composer ?? own.conversation) as AppSessionId;
  const inView = uncovered(state);
  const inPlace = holder === null || holder.closest(PLACES) !== null || holder.closest(OPEN_OVERLAY) !== null;
  return (inPlace ? usedLast(state, inView) : null) ?? (onlyOne && inView.length === 1 ? inView[0]!.session : null);
}

/** The conversation an act that stops and answers nothing is for (its message box, its menus, its find): the one with the keyboard, else the one in front in the place used last. */
export function focusedSession(): AppSessionId | null {
  const state = useLayout.getState();
  return conversationWithKeyboard(state) ?? usedLast(state, uncovered(state));
}
