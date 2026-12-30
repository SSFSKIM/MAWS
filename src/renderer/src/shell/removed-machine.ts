// RW11 H3: the layout's part when a machine is removed from the org (../ipc/departures.ts): its tabs and folder rows go,
// and the person is told so once. What they wrote stays: a session whose unsent words are in this window alone keeps its
// space, where they are read (../lane-b/left-words.ts), and a file or a page with unsaved edits stays or moves to the home
// space, as when a session is removed.
import { sessionOfSpace } from '@shared/layout/spaces';
import { artifactUnsaved } from '../artifacts/registry';
import type { WindowStore } from '../ipc/departures';
import { wordsLeftHere } from '../lane-b/left-words';
import { useLayout } from '../stores/layout';
import { toast } from '../stores/notices';
import { documentOf } from '../tools/code/files/tabs';
import { useViewer } from '../tools/code/viewer/viewer-store';

export const REMOVED_WORDS = (machine: string): string => `${machine} was removed from your org. Its tabs were closed.`;

export const layoutDepartures: WindowStore = {
  mark: () => useLayout.getState().departed,
  tell(told, mark) {
    const lost = useLayout.getState().tellDepartures(told, mark, (space, tab) => {
      const session = sessionOfSpace(space);
      if (tab === null) return session !== null && wordsLeftHere(session).length > 0;
      if (tab.kind === 'artifact') return artifactUnsaved({ surface: 'main', space, tabId: tab.id });
      if (tab.kind !== 'file') return false;
      const viewer = useViewer.getState();
      if (session !== null && viewer.holdsEdit(session, tab.id)) return true;
      const entry = viewer.entries.get(documentOf(session, tab.id));
      return entry !== undefined && (entry.dirty || entry.theirs !== null || entry.saving);
    });
    for (const machine of lost) toast({ level: 'info', text: REMOVED_WORDS(told.get(machine)!.name), actions: [], dismissible: true });
  },
};
