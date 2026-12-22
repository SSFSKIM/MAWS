// Which area a browser stands in (session tabs, 2026-12-22, Binding 1). `surface` says what draws it, the tool or a page's
// own tab, and either can stand in either place; what lies over the page (a sheet, a maximized sidebar, the floating chat)
// goes by the place.
import { useEditorHostScope } from '../../panel/editor-host';
import { useLayout, type LayoutState } from '../../stores/layout';
import { placeOfTab, shownKey } from '../../stores/spaces';

type Surface = 'panel' | 'main';

/** `tabId`: the tab the browser is drawn in; null (outside the shell) or a tab the shown space has not: by its surface. */
export function regionOf(state: LayoutState, tabId: string | null, surface: Surface): Surface {
  const place = tabId === null ? null : placeOfTab(state, shownKey(state), tabId);
  return place === null ? surface : place === 'side' ? 'panel' : 'main';
}

export function useRegion(surface: Surface): Surface {
  const tabId = useEditorHostScope()?.tabId ?? null;
  return useLayout((state) => regionOf(state, tabId, surface));
}
