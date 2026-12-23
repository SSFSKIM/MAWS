// Reopen closed tab (⇧⌘T; session tabs, 2026-12-22): the tab closed last in this space, back where it was, with the
// keyboard. A file has one view in a space, since a document drawn twice there would be two: a tab of the space that shows
// the file meanwhile gives it over, its text, its undo and its scroll with it (`viewer-store.ts` keeps them by the file).
// Another space's tab of the file is that session's, and stays.
import { machineFor } from '../ipc/machine';
import { useLayout } from '../stores/layout';
import { sessionOfSpace, shownKey } from '../stores/spaces';
import { fileKey, fileOfTab, heldFiles, inOneChange } from '../tools/code/files/tabs';
import { focusTabElement } from '../main/pane-dom';
import { openedByPerson } from './transfer';

export function reopenTab(): void {
  const layout = useLayout.getState();
  const closed = layout.main.closedTabs.at(-1);
  if (closed === undefined) return;
  const space = shownKey(layout);
  const held = closed.tab.kind === 'tool' ? fileOfTab(closed.params) : null;
  const key = closed.tab.kind === 'file' ? closed.tab.id : held === null ? null : fileKey(machineFor(sessionOfSpace(space)), held.file);
  // one change: the text typed in it is held by the tab that goes, then by the one that returns, and between them by neither
  const back = inOneChange(() => {
    for (const { space: where, key: file, tabId, files } of key === null ? [] : heldFiles(layout)) {
      if (where !== space || file !== key || tabId === closed.tab.id) continue;
      if (files === null) layout.closeTab(tabId, { remember: false });
      else layout.removeTools(new Set([tabId]));
    }
    return layout.reopenClosed();
  });
  if (back === null) return;
  if (key !== null) openedByPerson(back.tab, false); // U6e (decision 19)
  focusTabElement(back.tab.id);
}
