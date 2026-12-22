// Reopen closed tab (⇧⌘T; session tabs, 2026-12-22): the tab closed last in this space, back where it was, with the
// keyboard. A file has one view in a space, since a document drawn twice there would be two: a tab of the space that shows
// the file meanwhile gives it over, its text, its undo and its scroll with it (`viewer-store.ts` keeps them by the file).
// Another space's tab of the file is that session's, and stays.
import { machineFor } from '../ipc/machine';
import { useLayout } from '../stores/layout';
import { sessionOfSpace, shownKey } from '../stores/spaces';
import { fileKey, fileOfTab, heldFiles } from '../tools/code/files/tabs';
import { focusTabElement } from '../main/pane-dom';
import { openedByPerson } from './transfer';

export function reopenTab(): void {
  const back = useLayout.getState().reopenClosed();
  if (back === null) return;
  const { tab } = back;
  const layout = useLayout.getState();
  const space = shownKey(layout);
  const held = tab.kind === 'tool' ? fileOfTab(layout.panelParams[tab.id]) : null;
  const key = tab.kind === 'file' ? tab.id : held === null ? null : fileKey(machineFor(sessionOfSpace(space)), held.file);
  if (key !== null) {
    const others = heldFiles(layout).filter((file) => file.space === space && file.key === key && file.tabId !== tab.id);
    for (const { tabId, files } of others) {
      if (files === null) layout.closeTab(tabId, { remember: false });
      else layout.removeTools(new Set([tabId]));
    }
    openedByPerson(tab, false); // U6e (decision 19)
  }
  focusTabElement(tab.id);
}
