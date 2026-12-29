// A return address belongs to a particular session's open file, not to its shared editor buffer or the saved layout.
// Capture the comparison at the click: Review may have changed scope (or closed) by the time the person returns.
import { useEffect } from 'react';
import { create } from 'zustand';
import type { AppSessionId } from '@shared/graph/ids';
import { machineFor } from '../../../ipc/machine';
import { panelHost } from '../../../panel/host';
import { useLayout } from '../../../stores/layout';
import { placeOfTab } from '../../../stores/spaces';
import { documentOf, fileKey, heldFiles } from '../files/tabs';
import { prepareFileOpen } from '../open-file';
import { matchesWorkingFile, useViewer, type ViewerEntry } from '../viewer/viewer-store';
import { firstChangedLine, type ReviewFile, type ReviewParams, type ReviewScope } from './review-model';
import type { ReviewUi } from './view-state';

interface Origin {
  session: AppSessionId;
  directory: string;
  file: string;
  hostId?: string;
  recorded: { line: number; text: string } | null;
  params: ReviewParams & { scope: ReviewScope; path: string };
}

const keyOf = (session: AppSessionId, path: string) => `${session}\0${path}`;
const useOrigins = create<ReadonlyMap<string, Origin>>(() => new Map());
let unsubscribe: (() => void) | undefined;

// Closing a file or replacing a preview retires its address. Moving a file's tab keeps it.
function remember(origin: Origin): void {
  useOrigins.setState((links) => new Map(links).set(keyOf(origin.session, origin.file), origin), true);
  unsubscribe ??= useLayout.subscribe((layout, previous) => {
    if (layout.main === previous.main && layout.spaces === previous.spaces && layout.panelBySession === previous.panelBySession && layout.panelParams === previous.panelParams) return;
    const open = new Set(heldFiles(layout).map(({ space, file }) => `${space}|${file}`));
    const links = useOrigins.getState();
    let next: Map<string, Origin> | undefined;
    for (const [key, { session, file }] of links) {
      if (open.has(`${session}|${fileKey(machineFor(session), file)}`)) continue;
      next ??= new Map(links);
      next.delete(key);
    }
    if (next) useOrigins.setState(next, true);
    if (next?.size === 0) {
      unsubscribe?.();
      unsubscribe = undefined;
    }
  });
}

export function openWorkingFile(session: AppSessionId, hostId: string | undefined, ui: ReviewUi, file: ReviewFile, hunk: string | undefined): void {
  const { directory, scope, turnId, commit } = ui;
  if (!file.openPath || !scope || directory === null || session !== ui.session) return;
  const { path, open } = prepareFileOpen(session, file.openPath);
  const entry = useViewer.getState().entries.get(documentOf(session, fileKey(machineFor(session), path)));
  // Only the working tree's new side has working-file coordinates, and even those may not describe the editor.
  const clean = !entry || matchesWorkingFile(entry);
  const added = clean && hunk ? /^\+(.*)$/m.exec(hunk) : null;
  const line = clean && file.kind === 'untracked' ? 1 : added && hunk ? firstChangedLine(hunk) : null;
  const recorded = scope === 'turn' && line !== null && added?.[1].trim() ? { line, text: added[1] } : null;
  const opened = open(scope === 'uncommitted' || scope === 'branch' ? line : null);
  if (!opened) return;
  const params = { scope, path: file.path, ...(scope === 'turn' && turnId && { turnId }), ...(scope === 'commit' && commit && { commit: commit.sha }) };
  remember({ session, directory, file: path, hostId, params, recorded });
}

export function useReviewOrigin(session: AppSessionId, path: string, entry: ViewerEntry | null, tabLine: number | null) {
  const key = keyOf(session, path);
  const origin = useOrigins((links) => links.get(key));
  // A recorded edit's line lives only until the viewer's first answer. Neither a later refresh nor a
  // reopened tab should jump because the working file happens to match that edit again. The answer to take is the one
  // for the tab's own line: an entry still holding an earlier line has not yet applied it (the viewer's mount runs after
  // this hook's effect in the commit that moves the tab), so it waits; a tab at a line of its own never jumps.
  useEffect(() => {
    if (!origin?.recorded || !entry || entry.status === 'loading' || entry.line !== tabLine) return;
    if (entry.status === 'ready' && !entry.complete && entry.kind !== 'head') return;
    const links = useOrigins.getState();
    if (links.get(key) !== origin) return;
    useOrigins.setState(new Map(links).set(key, { ...origin, recorded: null }), true);
    useViewer.getState().jumpIfMatching(entry.tabId, origin.recorded.line, origin.recorded.text);
  }, [key, origin, entry, tabLine]);
  return origin;
}

export function returnToReview({ session, hostId, params }: Origin): void {
  const layout = useLayout.getState();
  // A diff tab has an immutable comparison and its own scroll position; the tool may show another comparison by now, so it
  // is opened again at this one, wherever it stands.
  if (hostId?.startsWith('diff:') && layout.shown === session && placeOfTab(layout, session, hostId) !== null) {
    layout.activateTab(hostId);
    if (placeOfTab(layout, session, hostId) === 'main') layout.revealMain();
    return;
  }
  panelHost.addTool('review', { appSessionId: session, params });
}
