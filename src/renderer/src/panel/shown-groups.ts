// The right sidebar's groups as they are drawn: none while it is hidden for the scope, one, or two, each with its tab in
// view.
import type { AppSessionId } from '@shared/graph/ids';
import type { PanelTabRef } from '@shared/ipc/schema/layout';
import type { LayoutState } from '../stores/layout';
import { sideGroups, type SideGroupName } from './surface-model';

export interface ShownGroup { name: SideGroupName; tabs: PanelTabRef[]; shown: PanelTabRef }

export function shownGroups(state: LayoutState, appSessionId: AppSessionId | null): ShownGroup[] {
  const groups = sideGroups(state, appSessionId);
  if (groups.hidden) return [];
  return ([['upper', groups.upper], ['lower', groups.lower]] as const).flatMap(([name, group]) =>
    group === null || group.shown === null ? [] : [{ name, tabs: group.tabs, shown: group.shown }]);
}
