// The Review tool (C8c execution document, Interfaces *Tools, slots and the open-file seam*; M3's decisions): what
// changed under the scope that fits, in the right panel. X5: `id: 'review'`, pinnable, single-instance,
// `params { scope?, path?, turnId? }`, `open` re-targeting, and a `summary` for Environment's diff stats. Its state is a
// store handle (C8a's React Compiler rule): the scope, the turn, the hunk, the mode, the viewed marks and (UX wave U5b)
// the stack's folds and places. The git watch and the scope's diff are the mounted body's (the host unmounts an
// unselected tool); a listed commit's read is the tab's (Decision Log 49), released by `dispose`.
import { ReviewIcon } from '../../../ui/workspace-icons';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import { useFolderCheckout } from '../../../panel/folder-checkout';
import { FolderStanding } from '../../../panel/FolderStanding';
import { useSessionStanding } from '../../../panel/session-standing';
import type { PanelTool, PanelToolContext, PanelToolInit } from '../../../panel/tool';
import { Standing } from '../../../ui/standing';
import { REVIEW_COPY } from '../copy';
import type { ReviewParams } from './review-model';
import { useReview } from './review-store';
import { ReviewShell } from './ReviewShell';
import { ReviewSummary } from './ReviewSummary';
import { applyRequest, createReviewUi, forSession, handedOver, type ReviewUi } from './view-state';
import { goneNow, useShownFolder } from '../../../sessions/gone-folder';
import { GoneNotice, OfferedFolder } from '../../../sessions/GoneFolder';
import { workingFolder } from '@shared/sessions/working-folder';

export const REVIEW_TOOL_ID = 'review';

export interface ReviewState {
  readonly ui: StoreApi<ReviewUi>;
}

// `params` is undefined for a tab restored from layout.json (X5); a request is applied against the shown session.
function createState({ appSessionId, session, params }: PanelToolInit<ReviewParams>): ReviewState {
  const directory = session && goneNow(session) === null ? workingFolder(session).path : null;
  return { ui: createReviewUi({ session: appSessionId, directory: directory || null, params: params ?? null }) };
}

// Re-targeting (X5): a receipt's `{ scope: 'turn', turnId, path }`, C11's `{}` or `{ scope, path }`. Applied by the
// body against the session it then shows, since `addTool` activates the target session with the tab.
function open(state: ReviewState, params: ReviewParams | undefined): void {
  state.ui.setState({ request: params ?? {} });
}

export { ReviewIcon };

function ReviewBody({ state, ctx }: { state: ReviewState; ctx: PanelToolContext }) {
  const { ui } = state;
  const shown = ctx.appSessionId;
  const own = useShownFolder(ctx.session); // none once it is gone, until the person takes another
  const { gone, offered } = own;
  const before = useFolderCheckout(shown, REVIEW_COPY.standing.subject); // RW9 F4: of its folder, before the chat starts
  const directory = before === null ? own.directory : before.directory;
  // A pinned tool shown for another session starts over there, and so does a session whose working folder changed (UX
  // wave U8c-2: the agent moved); an open() waiting is applied after that. Until then nothing renders, so no read is made
  // for the old scope and nothing chosen in the old folder is applied to the new one; the same session in the same folder
  // keeps its shell mounted while an open() re-targets it (the shell decides no default while the request waits).
  const standing = useSessionStanding(shown, ctx.session, REVIEW_COPY.standing); // why there is no folder to review
  const synced = useStore(ui, (s) => s.session === shown && s.directory === directory);
  const requested = useStore(ui, (s) => s.request !== null);
  useEffect(() => {
    const current = ui.getState();
    const next: Partial<ReviewUi> = current.session === shown && current.directory === directory ? {} : forSession(shown, directory);
    const merged = { ...current, ...next };
    if (merged.request) Object.assign(next, applyRequest(merged, merged.request));
    if (Object.keys(next).length > 0) ui.setState(next);
  }, [ui, shown, directory, synced, requested]);

  if (shown !== null && before !== null && before.why !== null) return <FolderStanding appSessionId={shown} state={before.why} />;
  if (before === null && standing !== null) return <Standing state={standing} />;
  if (shown !== null && gone !== null && directory === null) return <GoneNotice appSessionId={shown} gone={gone} />;
  if (shown === null || directory === null) return null; // unreachable: no folder always has a standing
  if (!synced) return null;
  return (
    <OfferedFolder appSessionId={shown} offered={offered}>
      <ReviewShell key={`${shown}\0${directory}`} appSessionId={shown} directory={directory} folder={before?.path} ui={ui} hostId={ctx.editorHost.tabId} hostMode="panel" chips focusRequest={ctx.focusRequest} visible={ctx.visible} />
    </OfferedFolder>
  );
}

export const reviewTool: PanelTool<ReviewState, ReviewParams> = {
  id: REVIEW_TOOL_ID,
  title: REVIEW_COPY.title,
  icon: ReviewIcon,
  pinnable: true,
  multiInstance: false,
  createState,
  open,
  handOver: ({ ui }, { chat, session, was, now }) => void (ui.getState().session === chat && ui.getState().directory === was && ui.setState(handedOver(ui.getState(), session, was, now))), // RW9 F6
  beforeClose: async () => true, // read-only: nothing to lose
  dispose: (state) => useReview.getState().releaseTab(state.ui), // the listed commit's read; the watch and the scopes' diffs go with the mounted body
  render: ReviewBody,
  summary: ReviewSummary,
};
