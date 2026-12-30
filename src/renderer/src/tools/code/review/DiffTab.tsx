// The `diffTab` slot (C8c execution document, M3's decisions; K4): Review in the main area for a `ref`
// (`scope [' @ ' path]`, a TurnId its own scope word), beside the transcript. The same shell, the same stack and the same
// data as the panel's Review (one `git.diff` per directory and scope, shared), with its own view state per tab (mode,
// folds, the counter, viewed marks), so the two share data and not scroll. A ref's scope is the tab's identity (C5's
// tab id holds it), so the tab shows no scope chips; its path is brought into view once (UX wave U5b, §F).
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import type { TabRef } from '@shared/ipc/schema/layout';
import { useHeldRecord } from '../../../lane-a/terminal-records';
import { useFolderCheckout } from '../../../panel/folder-checkout';
import { FolderStanding } from '../../../panel/FolderStanding';
import { useSessionStanding } from '../../../panel/session-standing';
import { useShownFolder } from '../../../sessions/gone-folder';
import { GoneNotice, OfferedFolder } from '../../../sessions/GoneFolder';
import { useLayout } from '../../../stores/layout';
import { heldTabs } from '../../../stores/spaces';
import { Standing } from '../../../ui/standing';
import { REVIEW_COPY } from '../copy';
import { parseRef } from './review-model';
import { useReview } from './review-store';
import { ReviewShell } from './ReviewShell';
import { createReviewUi, type ReviewUi } from './view-state';

type DiffTabRef = Extract<TabRef, { kind: 'diff' }>;

// One view state per diff tab, created on first render and dropped as soon as the layout no longer holds the tab, so a
// tab closed and opened again starts from its ref; the commit's read the tab kept goes with it (Decision Log 49).
const views = new Map<string, StoreApi<ReviewUi>>();
let following: (() => void) | null = null;

function prune(): void {
  const open = new Set(heldTabs(useLayout.getState()).map(({ tab }) => tab.id)); // in every space, in either place, shown or not
  for (const [id, view] of views) {
    if (open.has(id)) continue;
    views.delete(id);
    useReview.getState().releaseTab(view);
  }
}

type Ref = NonNullable<ReturnType<typeof parseRef>>;

// A tab's view as its ref starts it in `directory`: the ref's scope and turn, its file to be brought into view.
const fromRef = (ref: Ref, directory: string): Partial<ReviewUi> => ({
  directory,
  scope: ref.scope,
  turnId: ref.turnId,
  commit: ref.commit === null ? null : { sha: ref.commit, subject: null }, // UX wave U5b-2: `commit:<hash>`
  reveal: ref.path === null ? null : { path: ref.path, n: 1 },
  hunk: 0,
  redecide: null,
});

function viewOf(tab: DiffTabRef, ref: Ref, directory: string): StoreApi<ReviewUi> {
  following ??= useLayout.subscribe((state, prev) => {
    if (state.main !== prev.main || state.spaces !== prev.spaces || state.panelBySession !== prev.panelBySession || state.panelHome !== prev.panelHome) prune();
  });
  let view = views.get(tab.id);
  if (!view) {
    view = createReviewUi({ session: tab.appSessionId });
    view.setState(fromRef(ref, directory));
    views.set(tab.id, view);
  }
  return view;
}

// Tests: forget every tab's view state, and what each kept.
export function resetDiffTabs(): void {
  for (const view of views.values()) useReview.getState().releaseTab(view);
  views.clear();
}

function Unavailable({ message, detail }: { message: string; detail: string }) {
  return (
    <div role="status" data-review-unavailable className="flex h-full flex-col items-center justify-center gap-1 p-6 text-center">
      <p className="text-ui text-fg">{message}</p>
      <p className="font-mono text-ui-sm text-fg-muted break-all">{detail}</p>
    </div>
  );
}

export function DiffTab({ tab }: { tab: DiffTabRef }) {
  const ref = parseRef(tab.ref);
  const record = useHeldRecord(tab.appSessionId);
  const own = useShownFolder(record);
  const { gone, offered } = own;
  const before = useFolderCheckout(tab.appSessionId, REVIEW_COPY.standing.subject); // RW9 F4: of its folder, before the chat starts
  const directory = before === null ? own.directory : before.directory;
  const standing = useSessionStanding(tab.appSessionId, record, REVIEW_COPY.standing); // why there is no folder to review
  if (!ref) return <Unavailable message={REVIEW_COPY.unavailable(REVIEW_COPY.unknownRef)} detail={tab.ref} />;
  if (before !== null && before.why !== null) return <FolderStanding appSessionId={tab.appSessionId} state={before.why} />;
  if (before === null && standing !== null) return <Standing state={standing} />;
  if (gone !== null && directory === null) return <GoneNotice appSessionId={tab.appSessionId} gone={gone} />;
  if (directory === null) return null; // unreachable: no folder always has a standing
  return (
    <OfferedFolder appSessionId={tab.appSessionId} offered={offered}>
      <DiffTabBody tab={tab} parsed={ref} directory={directory} folder={before?.path} />
    </OfferedFolder>
  );
}

// UX wave U8c-2 (M4 decision 5): a change of the session's working folder starts the tab again from its ref there, as
// the tool starts over; nothing renders until then, so nothing chosen in the old folder is applied to the new one.
function DiffTabBody({ tab, parsed, directory, folder }: { tab: DiffTabRef; parsed: Ref; directory: string; folder?: string | null }) {
  const ui = viewOf(tab, parsed, directory);
  const synced = useStore(ui, (s) => s.directory === directory);
  useEffect(() => {
    if (!synced) ui.setState(fromRef(parsed, directory));
  }, [ui, parsed, directory, synced]);
  if (!synced) return null;
  return (
    <div data-diff-tab={tab.ref} className="h-full min-h-0">
      <ReviewShell key={`${tab.id}\0${directory}`} appSessionId={tab.appSessionId} directory={directory} folder={folder} ui={ui} hostId={tab.id} hostMode="tab" chips={false} />
    </div>
  );
}
