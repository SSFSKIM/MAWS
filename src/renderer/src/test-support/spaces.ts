// The shown space, for suites that write the layout store whole (session tabs, 2026-12-22): a strip put in `main` is some
// space's, so what goes with it is written too, and nothing an earlier test left stays.
import type { AppSessionId } from '@shared/graph/ids';
import type { Strip } from '@shared/ipc/schema/layout';
import type { LayoutState } from '../stores/layout';
import { activeTab, allTabs } from '../stores/layout-model';

const sessionOf = (main: Strip): AppSessionId | null => {
  const chat = [activeTab(main), ...allTabs(main)].find((tab) => tab?.kind === 'session');
  return chat?.kind === 'session' ? chat.appSessionId : null;
};

/** The state that shows `main` as the space of `shown`: by default the session whose chat is in front in it, or the first one there; the home space with none. */
export const showing = (main: Strip, shown: AppSessionId | null = sessionOf(main)): Pick<LayoutState, 'shown' | 'main' | 'spaces' | 'recent' | 'focusedPlace' | 'focusedGroup' | 'mainPins' | 'panelHome'> => ({
  shown, main, spaces: new Map(), recent: shown === null ? [] : [shown], focusedPlace: 'main', focusedGroup: 'upper', mainPins: [], panelHome: [],
});
