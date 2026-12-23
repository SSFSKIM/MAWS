// What an artifact's tab holds that its host has not, when its session is removed (session tabs, 2026-12-22, Binding 2). A
// removal the person makes asks the editor first, as closing the tab does. One that cannot be refused makes the artifact a
// tab of the home space, its editor's state with it. A file's unsaved edits do the same (`tools/code/editor/register.ts`,
// `tools/code/files/tabs.ts`).
import type { AppSessionId } from '@shared/graph/ids';
import type { TabRef } from '@shared/ipc/schema/layout';
import type { MachineRef } from '@shared/machine/ref';
import { ARTIFACTS_TOOL_ID } from '@shared/maws/panes';
import { adoptStagedArtifactEditorState, artifactUnsaved, heldArtifactEditorState, stageArtifactEditorState, takeArtifactEdits } from '../artifacts/registry';
import { askEditorHostClose, type EditorHostScope } from '../panel/editor-host';
import { instanceOf } from '../panel/host';
import { registerUnsaved, useLayout } from '../stores/layout';
import { toRef } from '../stores/layout-model';
import { HOME, placeOfTab } from '../stores/spaces';
import type { ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';
import { goingWith, letGo, registerRemovalAsk, type RemovalAnswer } from './removal';

function shownIn(tab: TabRef, session: AppSessionId): { scope: EditorHostScope; artifactId: string; machine: MachineRef } | null {
  if (tab.kind === 'artifact') return { scope: { surface: 'main', space: session, tabId: tab.id }, artifactId: tab.artifactId, machine: tab.machine };
  if (tab.kind !== 'tool' || tab.toolId !== ARTIFACTS_TOOL_ID) return null;
  const view = (instanceOf(tab.id)?.state as ArtifactsHandle | undefined)?.snapshot().view;
  return view?.kind === 'record' ? { scope: { surface: 'panel', tabId: tab.id }, artifactId: view.artifactId, machine: view.machine } : null;
}

function askArtifact(tab: TabRef, session: AppSessionId): Promise<RemovalAnswer> | null {
  const shown = shownIn(tab, session);
  const allowed = shown === null ? null : askEditorHostClose(shown.scope);
  if (shown === null || allowed === null) return null;
  return allowed.then((yes) => (!yes ? 'stay' : artifactUnsaved(shown.scope) ? 'drop' : 'go'));
}

/**
 * The home space's tab for what a removed session's tab leaves unsaved, or null. The state waits (staged) for that tab,
 * which takes it as it lands. Where the home space shows the artifact already, one editor takes the other's edits, so what
 * was typed in either is kept.
 */
export function unsavedArtifactTab(tab: TabRef, session: AppSessionId): TabRef | null {
  if (letGo(session, tab.id) || !goingWith(session).some((going) => going.id === tab.id)) return null;
  const shown = shownIn(tab, session);
  if (shown === null || !artifactUnsaved(shown.scope)) return null;
  const ref = toRef({ kind: 'artifact', artifactId: shown.artifactId, machine: shown.machine });
  const home: EditorHostScope = { surface: 'main', space: HOME, tabId: ref.id };
  const open = placeOfTab(useLayout.getState(), HOME, ref.id) !== null;
  if (open && heldArtifactEditorState(home) !== null) {
    if (takeArtifactEdits(home, shown.scope)) return null;
    // the home space's goes for this one only once nothing it holds is lost by it
    if (artifactUnsaved(home) && !takeArtifactEdits(shown.scope, home)) {
      console.warn(`[session tabs] ${ref.id}: two editors each hold work the other cannot take; the home space keeps its own`);
      return null;
    }
  }
  stageArtifactEditorState(shown.scope);
  if (open) adoptStagedArtifactEditorState(shown.artifactId, shown.machine, home);
  return open ? null : ref;
}

/** Artifacts in a session that is removed: asked about first, else kept in the home space. */
export function registerArtifactRemoval(): () => void {
  const offs = [registerRemovalAsk(askArtifact), registerUnsaved(unsavedArtifactTab)];
  return () => offs.forEach((off) => off());
}
