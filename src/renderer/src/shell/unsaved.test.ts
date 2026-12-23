// Session tabs (docs/doperpowers/specs/2026-12-22-session-tabs-design.md, Binding 2; Acceptance 1): removing a session cannot be
// refused, so an artifact its space holds with edits the host has not acknowledged becomes a tab of the home space, the
// editor's state with it; what is saved goes with the space. One the person asks for asks first.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TabRef } from '@shared/ipc/schema/layout';
import { tabId } from '@shared/ipc/schema/layout';
import { artifactEditorFor, heldArtifactEditorState, holdArtifactEditorState, registerArtifactEditor, resetArtifactEditors, type ArtifactEditorTarget } from '../artifacts/registry';
import { requestCloseTab } from '../keymap/actions-runtime';
import { registerEditorHost, resetEditorHosts, type EditorHostScope } from '../panel/editor-host';
import { panelHost, registerPanelTool } from '../panel/host';
import { useLayout } from '../stores/layout';
import { allTabs } from '../stores/layout-model';
import { HOME, stripOfSpace } from '../stores/spaces';
import { fail, installFakeMain, ok } from '../test-support/code';
import { A, B, resetPanelStores } from '../test-support/panel';
import { TEST_MACHINE } from '../../../../test/support/machine';
import { ARTIFACTS_TOOL_ID, artifactsTool } from '../tools/artifacts/ArtifactsTool';
import { askBeforeRemoval } from './removal';
import { registerArtifactRemoval } from './unsaved';

const DOC = 'doc-1';
const DOC_ID = tabId({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE });
const own = (space: typeof A | typeof HOME): EditorHostScope => ({ surface: 'main', space, tabId: DOC_ID });
const layout = () => useLayout.getState();
const homeIds = () => allTabs(stripOfSpace(layout(), HOME)!).map((tab: TabRef) => tab.id);

// An editor's state as the registry sees it: what is typed in it and not at its host yet; `alone`, some of it that no other
// editor can take.
interface Typed {
  artifactId: string;
  typed: string[];
  alone?: boolean;
}

const offs: (() => void)[] = [];
let dispose: ReturnType<typeof vi.fn<(state: Typed) => void>>;
beforeEach(() => {
  resetPanelStores();
  resetArtifactEditors();
  resetEditorHosts();
  installFakeMain((name) => (name === 'layout.get' ? ok({ value: null }) : fail(`not answered here: ${name}`)));
  dispose = vi.fn<(state: Typed) => void>();
  offs.push(
    registerPanelTool(artifactsTool),
    registerArtifactEditor<Typed>('document', {
      Panel: () => null,
      createState: ({ artifactId }: ArtifactEditorTarget) => ({ artifactId, typed: [] }),
      dispose,
      unsaved: ({ typed }) => typed.length > 0,
      take(state, from) {
        if (from.alone) return false;
        state.typed.push(...from.typed);
        return true;
      },
    }),
    registerArtifactRemoval(),
  );
});
afterEach(() => offs.splice(0).forEach((off) => off()));

const held = (scope: EditorHostScope, ...typed: string[]) => {
  const hold = holdArtifactEditorState(scope, DOC, TEST_MACHINE, 'document', artifactEditorFor('document')!);
  (hold.state as Typed).typed.push(...typed);
  return hold as { state: Typed };
};
const inHome = () => heldArtifactEditorState(own(HOME))?.state as Typed | undefined;
const openDoc = (space: typeof A | typeof HOME) => layout().openTab({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }, { space });
const remove = async (session: typeof A) => {
  act(() => layout().dropSession(session));
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
};

describe('a session removed with an artifact open', () => {
  it.each(['main', 'side'] as const)('unsaved, in the %s place: a tab of the home space, the same editor’s state in it', async (place) => {
    openDoc(A);
    layout().moveTo(DOC_ID, { place });
    const { state } = held(own(A), 'mine');
    await remove(A);
    expect([layout().shown, homeIds()]).toEqual([null, [DOC_ID]]);
    expect(inHome()).toBe(state);
    expect(dispose).not.toHaveBeenCalled();
  });

  // a header follows with a delay, and not at all while its tab is not drawn
  it('the editor is asked what it holds now, whatever its header last said', async () => {
    openDoc(A);
    held(own(A), 'mine');
    registerEditorHost(own(A), { title: 'Doc', saved: 'saved' });
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
  });

  it('saved: it goes with its space, its state ended', async () => {
    openDoc(A);
    const { state } = held(own(A));
    registerEditorHost(own(A), { title: 'Doc', saved: 'reconnecting' });
    await remove(A);
    expect(homeIds()).toEqual([]);
    expect(dispose).toHaveBeenCalledExactlyOnceWith(state);
  });

  it('unsaved in the Artifacts tool: the record becomes a tab of its own in the home space', async () => {
    let id = '';
    act(() => void (id = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: { target: DOC } })));
    const { state } = held({ surface: 'panel', tabId: id }, 'mine');
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
    expect(inHome()).toBe(state);
    expect(dispose).not.toHaveBeenCalled();
  });

  it('its close question goes with it: the tab asks before it was ever drawn there', async () => {
    openDoc(A);
    held(own(A), 'mine');
    const closeGuard = vi.fn(async () => false);
    registerEditorHost(own(A), { title: 'Doc', saved: 'unsaved', closeGuard });
    await remove(A);
    await act(() => requestCloseTab(DOC_ID));
    expect(closeGuard).toHaveBeenCalledOnce();
    expect(homeIds()).toEqual([DOC_ID]);
  });

  it('with a tab of it in the home space that was never drawn: that tab takes the state', async () => {
    openDoc(HOME);
    layout().goTo(A);
    openDoc(A);
    const { state } = held(own(A), 'mine');
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
    expect(inHome()).toBe(state);
    expect(dispose).not.toHaveBeenCalled();
  });

  it.each([[[]], [['theirs']]])('with an editor of it in the home space that holds %j: that one takes the edits, and both are kept', async (typed) => {
    openDoc(HOME);
    const home = held(own(HOME), ...typed);
    layout().goTo(A);
    openDoc(A);
    const { state } = held(own(A), 'mine');
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
    expect(inHome()).toBe(home.state);
    expect(home.state.typed).toEqual([...typed, 'mine']);
    expect(dispose).toHaveBeenCalledExactlyOnceWith(state);
  });

  it('holding work the home space’s editor cannot take: it takes that one’s edits, and its place', async () => {
    openDoc(HOME);
    const home = held(own(HOME), 'theirs');
    layout().goTo(A);
    openDoc(A);
    const { state } = held(own(A), 'mine');
    state.alone = true;
    await remove(A);
    expect(inHome()).toBe(state);
    expect(state.typed).toEqual(['mine', 'theirs']);
    expect(dispose).toHaveBeenCalledExactlyOnceWith(home.state);
  });

  it('another session’s tab of the artifact keeps its own state', async () => {
    openDoc(A);
    held(own(A));
    layout().openTab({ kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE }, { space: B, activate: false });
    const { state } = held({ surface: 'main', space: B, tabId: DOC_ID });
    await remove(A);
    expect(heldArtifactEditorState({ surface: 'main', space: B, tabId: DOC_ID })?.state).toBe(state);
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  // one shown in every session stays where it is
  it('a tool shown in every session keeps the artifact in it', async () => {
    let id = '';
    act(() => void (id = panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: { target: DOC } })));
    act(() => layout().setPanelTabPinned(A, id, true));
    const { state } = held({ surface: 'panel', tabId: id }, 'mine');
    await remove(A);
    expect(homeIds()).toEqual([]);
    expect(heldArtifactEditorState({ surface: 'panel', tabId: id })?.state).toBe(state);
  });
});

describe('a session the person removes', () => {
  const guarded = (answer: boolean) => {
    openDoc(A);
    const hold = held(own(A), 'mine');
    const closeGuard = vi.fn(async () => answer);
    registerEditorHost(own(A), { title: 'Doc', saved: 'unsaved', closeGuard });
    return { ...hold, closeGuard };
  };

  it('is asked about first, shown or not; kept, nothing is removed', async () => {
    const { closeGuard } = guarded(false);
    layout().goTo(B);
    expect(await askBeforeRemoval(A)).toBeNull();
    expect(closeGuard).toHaveBeenCalledOnce();
  });

  it('let go, the work goes with it and the home space takes nothing', async () => {
    const { state } = guarded(true);
    const removal = await askBeforeRemoval(A);
    await remove(A);
    removal!.end();
    expect(homeIds()).toEqual([]);
    expect(dispose).toHaveBeenCalledExactlyOnceWith(state);
  });

  it('let go, and the removal did not happen: one from elsewhere later keeps the work', async () => {
    guarded(true);
    (await askBeforeRemoval(A))!.end();
    await remove(A);
    expect(homeIds()).toEqual([DOC_ID]);
  });
});
