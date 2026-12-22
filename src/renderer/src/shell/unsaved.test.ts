// Session tabs (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 2; Acceptance 1): removing a session cannot be
// refused, so an artifact its space holds with edits the host has not acknowledged becomes a tab of the home space, the
// editor's state with it; what is saved goes with the space.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRef } from '@shared/ipc/schema/layout';
import { tabId } from '@shared/ipc/schema/layout';
import { artifactEditorFor, heldArtifactEditorState, holdArtifactEditorState, registerArtifactEditor, resetArtifactEditors, type ArtifactEditorTarget } from '../artifacts/registry';
import { registerEditorHost, type EditorHostScope } from '../panel/editor-host';
import { panelHost, registerPanelTool } from '../panel/host';
import { registerUnsaved, useLayout } from '../stores/layout';
import { allTabs } from '../stores/layout-model';
import { HOME, stripOfSpace } from '../stores/spaces';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, B, resetPanelStores } from '../test-support/panel';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { ARTIFACTS_TOOL_ID, artifactsTool } from '../tools/artifacts/ArtifactsTool';
import { unsavedArtifactTab } from './unsaved';

const DOC = 'doc-1';
const DOC_ID = tabId({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE });
const own = (space: typeof A | typeof HOME): EditorHostScope => ({ surface: 'main', space, tabId: DOC_ID });
const layout = () => useLayout.getState();
const homeIds = () => allTabs(stripOfSpace(layout(), HOME)!).map((tab: TabRef) => tab.id);

const offs: (() => void)[] = [];
let dispose: ReturnType<typeof vi.fn<(state: unknown) => void>>;
beforeEach(() => {
  resetPanelStores();
  resetArtifactEditors();
  installFakeMain((name) => (name === 'layout.get' ? ok({ value: null }) : fail(`not answered here: ${name}`)));
  dispose = vi.fn<(state: unknown) => void>();
  offs.push(
    registerPanelTool(artifactsTool),
    registerArtifactEditor('document', { Panel: () => null, createState: ({ artifactId }: ArtifactEditorTarget) => ({ artifactId }), dispose }),
    registerUnsaved(unsavedArtifactTab),
  );
});
afterEach(() => offs.splice(0).forEach((off) => off()));

const held = (scope: EditorHostScope) => holdArtifactEditorState(scope, DOC, TEST_MACHINE, 'document', artifactEditorFor('document')!);
const header = (scope: EditorHostScope, saved: 'saved' | 'unsaved', pendingEdits = false) => void registerEditorHost(scope, { title: 'Doc', saved, pendingEdits });
const openDoc = (space: typeof A | typeof HOME) => layout().openTab({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }, { space });
const remove = async (session: typeof A) => {
  act(() => layout().dropSession(session));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};

describe('a session removed with an artifact open', () => {
  it.each(['main', 'side'] as const)('unsaved, in the %s place: a tab of the home space, the same editor’s state in it', async (place) => {
    openDoc(A);
    layout().moveTo(DOC_ID, { place });
    const state = held(own(A));
    header(own(A), 'unsaved');
    await remove(A);
    expect([layout().shown, homeIds()]).toEqual([null, [DOC_ID]]);
    expect(heldArtifactEditorState(own(HOME))).toBe(state);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('whose header still holds “Saving…” back counts as unsaved', async () => {
    openDoc(A);
    held(own(A));
    header(own(A), 'saved', true);
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
  });

  it('saved: it goes with its space, its state ended', async () => {
    openDoc(A);
    const { state } = held(own(A));
    header(own(A), 'saved');
    await remove(A);
    expect(homeIds()).toEqual([]);
    expect(dispose).toHaveBeenCalledExactlyOnceWith(state);
  });

  it('unsaved in the Artifacts tool: the record becomes a tab of its own in the home space', async () => {
    let id = '';
    act(() => void (id = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: { target: DOC } })));
    const scope: EditorHostScope = { surface: 'panel', tabId: id };
    const state = held(scope);
    header(scope, 'unsaved');
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
    expect(heldArtifactEditorState(own(HOME))).toBe(state);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('unsaved, with a tab of it in the home space that was never drawn: that tab takes the state', async () => {
    openDoc(HOME);
    layout().goTo(A);
    openDoc(A);
    const state = held(own(A));
    header(own(A), 'unsaved');
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
    expect(heldArtifactEditorState(own(HOME))).toBe(state);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('another session’s tab of the artifact keeps its own state', async () => {
    openDoc(A);
    held(own(A));
    header(own(A), 'saved');
    layout().openTab({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }, { space: B, activate: false });
    const theirs = holdArtifactEditorState({ surface: 'main', space: B, tabId: DOC_ID }, DOC, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    await remove(A);
    expect(heldArtifactEditorState({ surface: 'main', space: B, tabId: DOC_ID })).toBe(theirs);
    expect(dispose).toHaveBeenCalledTimes(1);
  });
});
