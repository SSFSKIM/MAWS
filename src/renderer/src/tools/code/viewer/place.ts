// Whether a tab of a file's or an artifact's own is on screen where it stands (session tabs, 2026-12-22, Binding 1; UX wave
// U6b-2, Decision Log 35): in the main area as the shell says of that area, in the right sidebar while it is open, whether
// or not it is maximized over the main area. A framed file draws no element while its tab is off screen.
import { useWindowWidth } from '../../../app/regions';
import { mainAreaOnScreen } from '../../../app/shell-view';
import { pageOpen, useLayout } from '../../../stores/layout';
import { placeOfTab, shownKey } from '../../../stores/spaces';

export function useTabOnScreen(tabId: string): boolean {
  const width = useWindowWidth();
  return useLayout((state) => (placeOfTab(state, shownKey(state), tabId) === 'side' ? !state.regions.panel.collapsed && !pageOpen(state) : mainAreaOnScreen(state, width)));
}
