// The editor mount registry (the P3-L execution document, Decision Log 7; the P3 interface ledger §7): the state an
// editor keeps per tab, made once by `createState` and disposed when the tab goes or the surface shows something else,
// and its hand-off between surfaces.
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { addressOf } from '@shared/machine/address';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../test/support/machine';
import type { EditorHostScope } from '../panel/editor-host';
import { useLayout } from '../stores/layout';
import { resetShellStores } from '../test-support/shell-stores';
import {
  adoptStagedArtifactEditorState, artifactEditorFor, carryArtifactStates, heldArtifactEditorState, holdArtifactEditorState, registerArtifactEditor, registerArtifactViewCapture,
  releaseArtifactEditorState, resetArtifactEditors, stageArtifactEditorState, takeCarriedView, useHeldArtifactEditorState,
  type ArtifactEditorHold, type ArtifactEditorProps,
} from './registry';
import { HOME } from '@shared/layout/spaces';

const A = '0b6f7d52-1c1f-4c4e-9a37-5d0e7a0d1a01';
const B = '0b6f7d52-1c1f-4c4e-9a37-5d0e7a0d1a02';
const Panel = (props: ArtifactEditorProps) => <p>panel {props.artifactId}</p>;

beforeEach(() => {
  resetShellStores();
  resetArtifactEditors();
});
afterEach(cleanup);

describe('the state an editor keeps per tab', () => {
  const panel: EditorHostScope = { surface: 'panel', tabId: 'p1' };
  const editor = () => {
    let made = 0;
    const createState = vi.fn((target: { artifactId: string; kind: string; surface: string }) => ({ n: ++made, ...target }));
    const dispose = vi.fn();
    return { Panel, createState, dispose };
  };

  it('is made once per scope and target, whoever asks, and disposed when the surface releases it', () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const first = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    const again = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    expect(again).toBe(first);
    expect(e.createState).toHaveBeenCalledTimes(1);
    expect(e.createState).toHaveBeenCalledWith({ artifactId: A, machine: TEST_MACHINE, kind: 'document', surface: 'panel' });
    expect(first.state).toMatchObject({ n: 1, artifactId: A });
    releaseArtifactEditorState(panel); // the panel went Back
    expect(e.dispose).toHaveBeenCalledWith(first.state);
    releaseArtifactEditorState(panel);
    expect(e.dispose, 'released once').toHaveBeenCalledTimes(1);
  });

  it('a re-target disposes the old state before the new one is made; another scope keeps its own', () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const other: EditorHostScope = { surface: 'panel', tabId: 'p2' };
    const a = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    const elsewhere = holdArtifactEditorState(other, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    expect(elsewhere, 'each tab its own replica state').not.toBe(a);
    const b = holdArtifactEditorState(panel, B, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    expect(e.dispose).toHaveBeenCalledTimes(1);
    expect(e.dispose).toHaveBeenCalledWith(a.state);
    expect(b.state).toMatchObject({ artifactId: B });
    expect(e.createState).toHaveBeenCalledTimes(3);
  });

  it('a main tab’s state is disposed when the tab leaves main, not when it moves between panes or is inactive', () => {
    const e = editor();
    registerArtifactEditor('document', e);
    act(() => useLayout.getState().openTab({ kind: 'artifact', artifactId: A, machine: TEST_MACHINE }));
    const scope: EditorHostScope = { surface: 'main', space: HOME, tabId: `artifact:${TEST_MACHINE}:${A}` };
    const held = holdArtifactEditorState(scope, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' })); // the artifact's tab inactive
    act(() => useLayout.getState().moveTab(scope.tabId, 1, 0)); // to the other pane
    expect(e.dispose).not.toHaveBeenCalled();
    expect(holdArtifactEditorState(scope, A, TEST_MACHINE, 'document', artifactEditorFor('document')!)).toBe(held);
    act(() => useLayout.getState().closeTab(scope.tabId));
    expect(e.dispose).toHaveBeenCalledWith(held.state);
    expect(e.createState).toHaveBeenCalledTimes(1);
  });

  // P3-H (the P3 spec's Decision Log 93): a render reads the scope's hold through the hook, which every hold and release
  // publishes to (made, re-targeted, released by the surface, ended with its main tab), so a compiled render never keeps
  // one it read before.
  it('the scope’s hold, read through useHeldArtifactEditorState, follows every hold and release of that scope', async () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const docEditor = artifactEditorFor('document')!;
    const seen = renderHook(() => useHeldArtifactEditorState(panel));
    expect(seen.result.current).toBeNull();
    let a!: ArtifactEditorHold;
    await act(async () => void (a = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', docEditor)));
    expect(seen.result.current).toBe(a);
    await act(async () => void holdArtifactEditorState({ surface: 'panel', tabId: 'p2' }, A, TEST_MACHINE, 'document', docEditor));
    expect(seen.result.current, 'another scope’s hold is its own').toBe(a);
    let b!: ArtifactEditorHold;
    await act(async () => void (b = holdArtifactEditorState(panel, B, TEST_MACHINE, 'document', docEditor))); // a re-target
    expect(seen.result.current).toBe(b);
    await act(async () => releaseArtifactEditorState(panel));
    expect(seen.result.current).toBeNull();

    act(() => useLayout.getState().openTab({ kind: 'artifact', artifactId: A, machine: TEST_MACHINE }));
    const scope: EditorHostScope = { surface: 'main', space: HOME, tabId: `artifact:${TEST_MACHINE}:${A}` };
    const main = renderHook(() => useHeldArtifactEditorState(scope));
    let held!: ArtifactEditorHold;
    await act(async () => void (held = holdArtifactEditorState(scope, A, TEST_MACHINE, 'document', docEditor)));
    expect(main.result.current).toBe(held);
    await act(async () => useLayout.getState().closeTab(scope.tabId)); // ended with its tab
    expect(main.result.current).toBeNull();
  });
});

// P4-B3 (its Decision Log 19): a move hands the hold over instead of disposing it. The source stages it (detached, kept
// by artifact id) before it lets go; the target adopts it before React renders it, or a hold asked for the same artifact,
// kind and editor takes it; whatever nobody adopted by the end of the move's task is disposed.
describe('the hand-off of a hold between surfaces', () => {
  const panel: EditorHostScope = { surface: 'panel', tabId: 'p1' };
  const main: EditorHostScope = { surface: 'main', space: HOME, tabId: `artifact:${TEST_MACHINE}:${A}` };
  const editor = () => ({ Panel, createState: vi.fn((target: { artifactId: string }) => ({ ...target })), dispose: vi.fn() });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('stages the scope’s hold without disposing it, and the target adopts the same hold', async () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const held = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    expect(stageArtifactEditorState(panel)).toBe(true);
    expect(heldArtifactEditorState(panel), 'the source holds nothing').toBeNull();
    releaseArtifactEditorState(panel); // the source letting go afterwards ends nothing
    expect(adoptStagedArtifactEditorState(A, TEST_MACHINE, main)).toBe(true);
    expect(heldArtifactEditorState(main)).toBe(held);
    expect(holdArtifactEditorState(main, A, TEST_MACHINE, 'document', artifactEditorFor('document')!), 'asked again, the same').toBe(held);
    await tick();
    expect(e.dispose).not.toHaveBeenCalled();
    expect(e.createState).toHaveBeenCalledTimes(1);
  });

  it('goes with an artifact’s tab when its space becomes another session’s', async () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const [from, to] = [at('draft' as AppSessionId), addressOf(OTHER_MACHINE, 'spawned' as AppSessionId)];
    const layout = useLayout.getState();
    layout.openSession(from);
    layout.openTab({ kind: 'artifact', artifactId: A, machine: TEST_MACHINE });
    const held = holdArtifactEditorState({ ...main, space: from }, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    carryArtifactStates(from, to, () => layout.handOver(from, to));
    expect(heldArtifactEditorState({ ...main, space: to })).toBe(held);
    await tick();
    expect(e.dispose).not.toHaveBeenCalled();
  });

  it('tells the editor the surface its state moved to (a state that keeps its surface follows it)', () => {
    const moved = vi.fn();
    registerArtifactEditor('document', { ...editor(), moved });
    const held = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    stageArtifactEditorState(panel);
    adoptStagedArtifactEditorState(A, TEST_MACHINE, main);
    expect(moved).toHaveBeenCalledExactlyOnceWith(held.state, { artifactId: A, machine: TEST_MACHINE, kind: 'document', surface: 'main' });
  });

  it('a hold asked in another scope for the same artifact, kind and editor takes a staged one (the fallback)', () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const held = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    stageArtifactEditorState(panel);
    expect(holdArtifactEditorState(main, A, TEST_MACHINE, 'document', artifactEditorFor('document')!)).toBe(held);
    expect(e.createState).toHaveBeenCalledTimes(1);
    expect(adoptStagedArtifactEditorState(A, TEST_MACHINE, panel), 'taken once').toBe(false);
  });

  it('a staged hold nobody adopts by the end of the move’s task is disposed once', async () => {
    const e = editor();
    registerArtifactEditor('document', e);
    const held = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    stageArtifactEditorState(panel);
    expect(e.dispose).not.toHaveBeenCalled();
    await tick();
    expect(e.dispose).toHaveBeenCalledExactlyOnceWith(held.state);
    expect(adoptStagedArtifactEditorState(A, TEST_MACHINE, main)).toBe(false);
  });

  it('the source’s and the target’s readers follow the hand-off', async () => {
    registerArtifactEditor('document', editor());
    const held = holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    const source = renderHook(() => useHeldArtifactEditorState(panel));
    const target = renderHook(() => useHeldArtifactEditorState(main));
    expect(source.result.current).toBe(held);
    await act(async () => {
      stageArtifactEditorState(panel);
      adoptStagedArtifactEditorState(A, TEST_MACHINE, main);
    });
    expect(source.result.current).toBeNull();
    expect(target.result.current).toBe(held);
  });
});

// P4-B3 M5 (its Decision Log 25): the view carry. A body registers what it would need to come back to the same place
// (`captureView`) under its scope; a move captures it as the source stages its hold, and the target's first mount takes
// it once (`takeCarriedView`).
describe('the view carried with a hold', () => {
  const panel: EditorHostScope = { surface: 'panel', tabId: 'p1' };
  const main: EditorHostScope = { surface: 'main', space: HOME, tabId: `artifact:${TEST_MACHINE}:${A}` };
  const editor = () => ({ Panel, createState: vi.fn((target: { artifactId: string }) => ({ ...target })), dispose: vi.fn() });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
  const held = () => {
    registerArtifactEditor('document', editor());
    return holdArtifactEditorState(panel, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
  };

  it('is captured as the source stages, handed to the target at adoption and taken there once', () => {
    held();
    const capture = vi.fn(() => ({ scroll: 120 }));
    registerArtifactViewCapture(panel, capture);
    expect(takeCarriedView(main), 'nothing before a move').toBeUndefined();
    stageArtifactEditorState(panel);
    expect(capture).toHaveBeenCalledOnce();
    expect(takeCarriedView(main), 'not before the adoption').toBeUndefined();
    adoptStagedArtifactEditorState(A, TEST_MACHINE, main);
    expect(takeCarriedView(panel), 'never the source’s').toBeUndefined();
    expect(takeCarriedView(main)).toEqual({ scroll: 120 });
    expect(takeCarriedView(main), 'once').toBeUndefined();
  });

  it('a view staged and never adopted goes with the sweep; one adopted goes when its scope’s hold ends', async () => {
    held();
    registerArtifactViewCapture(panel, () => 'staged');
    stageArtifactEditorState(panel);
    await tick();
    holdArtifactEditorState(main, A, TEST_MACHINE, 'document', artifactEditorFor('document')!);
    expect(takeCarriedView(main), 'swept with its hold').toBeUndefined();

    registerArtifactViewCapture(main, () => 'adopted');
    stageArtifactEditorState(main);
    adoptStagedArtifactEditorState(A, TEST_MACHINE, panel);
    releaseArtifactEditorState(panel);
    expect(takeCarriedView(panel), 'ended with its hold').toBeUndefined();
  });
});
