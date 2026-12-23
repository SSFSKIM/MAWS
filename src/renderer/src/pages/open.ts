// A page of the sidebar as a tab of the session in front, beside its conversation: one tab for each page in a space, in the
// right sidebar unless it is moved. With no session in front there is no space to put one in, and no way in is offered.
import type { Destination } from '@shared/ipc/schema/layout';
import { useShellView } from '../app/shell-view';
import { panelHost, shownSession, usePanelHost } from '../panel/host';
import { useLayout } from '../stores/layout';
import { placeOfTab } from '../stores/spaces';
import { boardOnOf, useTaskBoard } from '../stores/task-board';
import { useOtherMacs } from '../task-board-app/other-macs';
import type { PageKind } from './place';

export const PAGE_KINDS: readonly PageKind[] = ['taskBoard', 'projects', 'pulls', 'library', 'customize']; // in the sidebar's order
export const pageToolId = (kind: PageKind): string => `page-${kind}`;

/** What a page shows when it is opened at nothing in particular. */
export const START: { [K in PageKind]: Extract<Destination, { kind: K }> } = {
  taskBoard: { kind: 'taskBoard', task: null },
  projects: { kind: 'projects' },
  pulls: { kind: 'pulls' },
  library: { kind: 'library' },
  customize: { kind: 'customize', view: 'mine', show: 'all' },
};

/** What an open hands the tab: where its page goes (none: as it was left), and whether it takes the page's filters. */
export interface PageOpen { at?: Destination; like?: 'page' }

/** Whether the page is there to open, as its row in the sidebar is: the task board can be switched off here, with another Mac's tasks on. */
export const pageOffered = (kind: PageKind): boolean => kind !== 'taskBoard' || boardOnOf(useTaskBoard.getState()) || useOtherMacs.getState().counts !== null;

/** Opens the page as a tab of the session in front, or brings its tab forward there; an open page gives way to it. False: no session is in front. */
export function openPageTab(kind: PageKind, open?: PageOpen): boolean {
  const session = shownSession();
  if (session === null || !usePanelHost.getState().tools.has(pageToolId(kind))) return false;
  const tab = panelHost.addTool<PageOpen>(pageToolId(kind), { appSessionId: session, params: open });
  const layout = useLayout.getState();
  if (placeOfTab(layout, session, tab) === 'main') layout.revealMain();
  layout.closeDestination();
  useShellView.setState({ sidebarOverlay: false }); // in a narrow window the sidebar it was asked from stands over it
  return true;
}
