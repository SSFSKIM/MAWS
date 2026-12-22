// What an artifact's tab holds that its host has not, when its session is removed (session tabs, 2026-12-22, Binding 2): a
// removal cannot be refused, so the artifact becomes a tab of the home space, its editor's state with it. A file's unsaved
// edits do the same (`tools/code/files/tabs.ts`).
import type { AppSessionId } from '@shared/graph/ids';
import type { TabRef } from '@shared/ipc/schema/layout';
import type { MachineRef } from '@shared/machine/ref';
import { ARTIFACTS_TOOL_ID } from '@shared/maws/panes';
import { unsentWhileDeleted } from '../artifacts/deleted-replicas';
import { adoptStagedArtifactEditorState, heldArtifactEditorState, stageArtifactEditorState } from '../artifacts/registry';
import { editorHostOf, type EditorHostScope } from '../panel/editor-host';
import { instanceOf } from '../panel/host';
import { useLayout } from '../stores/layout';
import { toRef } from '../stores/layout-model';
import { HOME, placeOfTab } from '../stores/spaces';
import type { ArtifactsHandle } from '../tools/artifacts/ArtifactsTool';

/** Whether an editor holds edits its host has not acknowledged: its header says so (its pending edits, while it holds "Saving…" back), or a replica parked by an agent's delete keeps one. */
export function artifactUnsaved(scope: EditorHostScope, artifactId: string, machine: MachineRef): boolean {
  const header = editorHostOf(scope);
  return header?.pendingEdits === true || header?.saved === 'saving' || header?.saved === 'unsaved' || header?.saved === 'reconnecting' || unsentWhileDeleted(artifactId, machine);
}

function shownIn(tab: TabRef, session: AppSessionId): { scope: EditorHostScope; artifactId: string; machine: MachineRef } | null {
  if (tab.kind === 'artifact') return { scope: { surface: 'main', space: session, tabId: tab.id }, artifactId: tab.artifactId, machine: tab.machine };
  if (tab.kind !== 'tool' || tab.toolId !== ARTIFACTS_TOOL_ID) return null;
  const view = (instanceOf(tab.id)?.state as ArtifactsHandle | undefined)?.snapshot().view;
  return view?.kind === 'record' ? { scope: { surface: 'panel', tabId: tab.id }, artifactId: view.artifactId, machine: view.machine } : null;
}

/**
 * The home space's tab for what a removed session's tab leaves unsaved, or null. The state waits (staged) for that tab,
 * which takes it as it lands; a tab of the artifact already there that holds none takes it at once.
 */
export function unsavedArtifactTab(tab: TabRef, session: AppSessionId): TabRef | null {
  const shown = shownIn(tab, session);
  if (shown === null || !artifactUnsaved(shown.scope, shown.artifactId, shown.machine)) return null;
  const ref = toRef({ kind: 'artifact', artifactId: shown.artifactId, machine: shown.machine });
  const home: EditorHostScope = { surface: 'main', space: HOME, tabId: ref.id };
  const open = placeOfTab(useLayout.getState(), HOME, ref.id) !== null;
  if (open && heldArtifactEditorState(home) !== null) return null;
  stageArtifactEditorState(shown.scope);
  if (open) adoptStagedArtifactEditorState(shown.artifactId, shown.machine, home);
  return open ? null : ref;
}
