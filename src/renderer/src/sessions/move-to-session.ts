// A New chat has started on another machine: all that was opened beside it is the session's from here, as it is, in the
// one change in which its tab is. It may be done again, and does nothing where nothing of the New chat's is left.
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge } from '@shared/ipc/schema';
import { workingFolder } from '@shared/sessions/working-folder';
import { carryArtifactStates } from '../artifacts/registry';
import { ipc } from '../ipc/client';
import { folderCheckout } from '../ipc/git-at';
import { checkoutKey } from '../ipc/machine';
import { placeOf } from '../ipc/place';
import { panelHost } from '../panel/host';
import { useGit } from '../stores/git';
import { useLayout } from '../stores/layout';
import { useSessions } from '../stores/sessions';
import { handOver } from '../terminal/before-chat';
import { handOverPages } from '../tools/browser/hand-over';
import { handOverDocuments } from '../tools/code/files/documents';
import { useFiles } from '../tools/code/files/store';
import { inOneChange } from '../tools/code/files/tabs';
import { useTreeState } from '../tools/code/files/tree-state';
import { useBranchReads } from '../tools/code/review/branch-read';
import { useReview } from '../tools/code/review/review-store';
import { dropTarget } from './spawn-target';

export function moveToSession(from: AppSessionId, to: AppSessionId, client: MawsBridge = ipc): void {
  handOverPages(from, to, client); // RW9 F5: its browser tabs, before anything asks for the session's
  useFiles.getState().handOver(from, to); // its folder's listings, so the tree is drawn as it was while the session's are read
  useTreeState.getState().handOver(from, to);
  handOverGit(from, to);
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

// What Git was read of the folder is drawn for the session in it until the session's own answers. One started in another
// checkout (a worktree made for it) is read afresh.
function handOverGit(from: AppSessionId, to: AppSessionId): void {
  const place = placeOf(from);
  const record = useSessions.getState().records.get(to);
  if (place.at !== 'folder' || record === undefined) return;
  const [was, now] = [folderCheckout(place.folder), workingFolder(record).path];
  if (now !== place.folder.path) return;
  const root = useGit.getState().entries.get(checkoutKey(place.machine, was))?.root;
  useGit.getState().handOver(place.machine, was, now);
  if (root != null) useBranchReads.getState().handOver(place.machine, was, root);
  useReview.getState().handOver(place.machine, was, now);
  panelHost.handOver({ chat: from, session: to, was, now });
}
