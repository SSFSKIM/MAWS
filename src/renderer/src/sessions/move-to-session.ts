// A New chat has started on another machine: all that was opened beside it is the session's from here, as it is, in the
// one change in which its tab is. It may be done again, and does nothing where nothing of the New chat's is left.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { carryArtifactStates } from '../artifacts/registry';
import { ipc } from '../ipc/client';
import { useLayout } from '../stores/layout';
import { handOver } from '../terminal/before-chat';
import { handOverPages } from '../tools/browser/hand-over';
import { handOverDocuments } from '../tools/code/files/documents';
import { useFiles } from '../tools/code/files/store';
import { inOneChange } from '../tools/code/files/tabs';
import { useTreeState } from '../tools/code/files/tree-state';
import { dropTarget } from './spawn-target';

export function moveToSession(from: AppSessionId, to: AppSessionId, client: MawsBridge = ipc): void {
  handOverPages(from, to, client); // RW9 F5: its browser tabs, before anything asks for the session's
  useFiles.getState().handOver(from, to); // its folder's listings, so the tree is drawn as it was while the session's are read
  useTreeState.getState().handOver(from, to);
  carryArtifactStates(from, to, () =>
    // RW9 F3: with the documents its tabs show, unsaved text and all; until both are done no tab holds some of them
    inOneChange(() => {
      handOverDocuments(from, to);
      useLayout.getState().handOver(from, to);
    }),
  );
  void handOver(from, to); // RW9 F5: its terminals there, while the chat's choice still says where
  dropTarget(from);
}

