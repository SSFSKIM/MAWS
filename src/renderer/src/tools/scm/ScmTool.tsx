// The Source control tool (E6 execution document, Design §5, T3.4; UX wave U5b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md,
// M10 and §H): X5's declaration. `id: 'source-control'` (the interface ledger's `show_pane` value), pinnable,
// single-instance; it mounts Source control's page, a page to read that changes nothing, and takes no params (a
// `show_pane` for it that names a file opens Review there, tools/maws/panes/connect.ts). Its state is a store handle (C8a's
// React Compiler rule) holding the page's own two folds, reset when the session or its working folder changes. The git
// watch and the branch read are the mounted page's, so `dispose` has nothing to release. No summary: the summary card's
// row is E6's edit of PushState (Design §6).
import { BranchIcon as ScmIcon } from '../../ui/icons';
import { useEffect } from 'react';
import { useStore } from 'zustand';
import type { StoreApi } from 'zustand/vanilla';
import { useFolderCheckout } from '../../panel/folder-checkout';
import { FolderStanding } from '../../panel/FolderStanding';
import { useSessionStanding } from '../../panel/session-standing';
import type { PanelTool, PanelToolContext, PanelToolInit } from '../../panel/tool';
import { Standing } from '../../ui/standing';
import { SCM_COPY } from './copy';
import { createPageUi, FOLDED, SourceControlPage, type PageUi } from './SourceControlPage';
import { goneNow, useShownFolder } from '../../sessions/gone-folder';
import { GoneNotice, GonePulls, OfferedFolder } from '../../sessions/GoneFolder';
import { workingFolder } from '@shared/sessions/working-folder';

export const SCM_TOOL_ID = 'source-control';

export interface ScmState {
  readonly ui: StoreApi<PageUi>;
}

function createState({ appSessionId, session }: PanelToolInit): ScmState {
  return { ui: createPageUi(appSessionId, (session && goneNow(session) === null && workingFolder(session).path) || null) };
}

export { ScmIcon };

function ScmBody({ state, ctx }: { state: ScmState; ctx: PanelToolContext }) {
  const { ui } = state;
  const shown = ctx.appSessionId;
  const own = useShownFolder(ctx.session); // none once it is gone, until the person takes another
  const { gone, offered } = own;
  const before = useFolderCheckout(shown, SCM_COPY.standing.subject); // RW9 F4: of its folder, before the chat starts
  const directory = before === null ? own.directory : before.directory;
  // A pinned tool shown for another session starts over there, and so does a session whose working folder changed (UX
  // wave U8c-2: the agent moved): the two folds go back to folded. Until then nothing renders, so nothing of the old
  // checkout is shown or read for the new one.
  const standing = useSessionStanding(shown, ctx.session, SCM_COPY.standing); // why there is no folder to show
  const synced = useStore(ui, (s) => s.session === shown && s.directory === directory);
  useEffect(() => {
    if (!synced) ui.setState({ session: shown, directory, ...FOLDED });
  }, [ui, shown, directory, synced]);

  if (shown !== null && before !== null && before.why !== null) return <FolderStanding appSessionId={shown} state={before.why} />;
  if (before === null && standing !== null) return <Standing state={standing} />;
  if (shown !== null && ctx.session !== null && gone !== null && directory === null) {
    return (
      <GoneNotice appSessionId={shown} gone={gone}>
        <GonePulls appSessionId={shown} record={ctx.session} gone={gone} sayNone />
      </GoneNotice>
    );
  }
  if (shown === null || directory === null) return null; // unreachable: no folder always has a standing
  if (!synced) return null;
  return (
    <OfferedFolder appSessionId={shown} offered={offered}>
      <SourceControlPage key={`${shown}\0${directory}`} appSessionId={shown} directory={directory} ui={ui} visible={ctx.visible} folder={before?.path} own={offered === null} />
    </OfferedFolder>
  );
}

export const scmTool: PanelTool<ScmState> = {
  id: SCM_TOOL_ID,
  title: SCM_COPY.title,
  icon: ScmIcon,
  pinnable: true,
  multiInstance: false,
  createState,
  handOver: ({ ui }, { chat, session, was, now }) => void (ui.getState().session === chat && ui.getState().directory === was && ui.setState({ session, directory: now })), // RW9 F6
  beforeClose: async () => true, // the folds are state the host drops with the tab
  dispose: () => {}, // the watch and the branch read are the mounted page's, released when it unmounts
  render: ScmBody,
};
