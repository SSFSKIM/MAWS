// The Design System page's body in the app (M4, Decision Log 16 and 17), over a real replica: the header's check, which
// outlives the body (X32), and the close guard.
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactHost, DocumentHandle, DocumentState } from '@artifacts/host';
import { PortProvider } from '@artifacts/provider/port';
import { applyV2, newDoc, stateV2 } from '@artifacts/yjs';
import complete from '@artifacts/design-system/fixtures/complete.tokens.json';
import { setToken, writeSystem } from '@artifacts/design-system/model';
import { parseTokens, serializeTokens } from '@artifacts/design-system/tokens';
import { resetMarkupSurfaces } from '../../markup/surface';
import { askEditorHostClose, editorHostOf, EditorHostScopeContext, resetEditorHosts, type EditorHostScope } from '../../panel/editor-host';
import { closeDialog, useDialogs } from '../../sessions/dialogs';
import { DesignSystemBody } from './DesignSystemBody';
import { createDesignSystemEditor, OpenedSystem } from './editor';
import { HOME } from '@shared/layout/spaces';

const SCOPE: EditorHostScope = { surface: 'main', space: HOME, tabId: 'artifact:ds1' };

function fakeHandle() {
  const doc = newDoc();
  writeSystem(doc, { 'DESIGN.md': '# Harbor\n', 'tokens.tokens.json': serializeTokens(parseTokens(complete).tokens!) }, { route: 'derived', at: 0 });
  let state: DocumentState = { phase: 'live', synced: true, unsaved: 0, revision: 1, integrated: 0, readOnly: false };
  const listeners = new Set<(state: DocumentState) => void>();
  const handle: DocumentHandle = {
    doc,
    awareness: null as never,
    state: () => state,
    subscribe: (listener) => (listeners.add(listener), () => listeners.delete(listener)),
    onRestored: () => () => {},
    onProvisional: () => () => {},
    holdRemote: () => {},
    close: () => {},
  };
  const set = (next: Partial<DocumentState>) => {
    state = { ...state, ...next };
    for (const listener of listeners) listener(state);
  };
  return { handle, set };
}

const host = { assetUrl: (id: string, ref: string) => `maws-artifact://${id}/live/${ref}`, export: vi.fn(async () => ({ path: '/tmp/harbor-claude' })) };

beforeEach(() => {
  resetEditorHosts();
  resetMarkupSurfaces();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount() {
  const { handle, set } = fakeHandle();
  const view = render(
    <EditorHostScopeContext.Provider value={SCOPE}>
      <DesignSystemBody artifactId="ds1" handle={handle} host={host} />
    </EditorHostScopeContext.Provider>,
  );
  return { handle, set, view };
}

describe('the Design System body (X32)', () => {
  it('Check against law brings the page’s check into view, from the registration even after the body has gone', () => {
    const { view } = mount();
    const check = view.container.querySelector('[data-ds-section="check"]');
    act(() => editorHostOf(SCOPE)!.actions![0]!.onSelect());
    expect(document.activeElement).toBe(check);
    view.unmount();
    expect(() => editorHostOf(SCOPE)!.actions![0]!.onSelect()).not.toThrow(); // the tab's store, not the body
  });

  // a newer app wrote the store, or the system was deleted while open: the host takes no write (host.ts's `readOnly`)
  it('a replica that turns read-only, its host gone too, reads so in the header and leaves no field to edit', () => {
    const { set, view } = mount();
    const editable = () => [...view.container.querySelectorAll('input')].filter((input) => !input.disabled).length;
    expect(editable()).toBeGreaterThan(0);
    act(() => set({ readOnly: true, phase: 'off' }));
    expect(editorHostOf(SCOPE)!.saved).toBe('readonly');
    expect(editable()).toBe(0);
  });
});

// Whole-branch review F-I1: a showing ends only once its edits are saved or the owner discards them. The guard is the
// tab's (it reads the showing's replica, X32's lifetime rule), asked by a close, Back or a re-target alike.
describe('the close guard (F-I1)', () => {
  afterEach(() => closeDialog());

  it('waits for a live replica’s edits to be acknowledged, and asks once it loses the host instead', async () => {
    const { set, handle } = mount();
    act(() => set({ unsaved: 1 }));
    const acked = askEditorHostClose(SCOPE)!;
    act(() => set({ unsaved: 0 }));
    expect(await acked).toBe(true);
    expect(useDialogs.getState().open).toBeNull();
    act(() => set({ unsaved: 1 }));
    const { unsaved } = createDesignSystemEditor({ host: () => host as unknown as ArtifactHost });
    expect(unsaved!({ handle: () => handle } as OpenedSystem), 'asked of the replica, not of the header').toBe(true);

    const lost = askEditorHostClose(SCOPE)!;
    act(() => set({ phase: 'off' }));
    await act(async () => {});
    expect(useDialogs.getState().open?.kind).toBe('confirm');
    closeDialog();
    expect(await lost).toBe(false);
  });

  it('keeps an offline replica’s edits until the owner discards them, even with the body gone', async () => {
    const persisted = newDoc();
    writeSystem(persisted, { 'DESIGN.md': '# Harbor\n', 'tokens.tokens.json': serializeTokens(parseTokens(complete).tokens!) }, { route: 'derived', at: 0 });
    // The real provider with no port: an open replica that has lost its host (phase off).
    const replica = (): DocumentHandle => {
      const doc = newDoc();
      applyV2(doc, stateV2(persisted));
      const provider = new PortProvider(doc);
      return {
        doc,
        awareness: provider.awareness,
        state: () => ({ ...provider.state, readOnly: false }),
        subscribe: (listener) => provider.subscribe((s) => listener({ ...s, readOnly: false })),
        onRestored: (listener) => provider.onRestored(listener),
        onProvisional: (listener) => provider.onProvisional(listener),
        holdRemote: (on) => provider.holdRemote(on),
        close: () => provider.destroy(),
      };
    };
    const opened = new OpenedSystem('ds1', { ...host, open: async () => replica() } as unknown as ArtifactHost);
    await act(async () => {});
    const state = opened.get();
    if (state.status !== 'open') throw new Error('not open');
    const view = render(
      <EditorHostScopeContext.Provider value={SCOPE}>
        <DesignSystemBody artifactId="ds1" handle={state.handle} host={host} ended={opened.ended} />
      </EditorHostScopeContext.Provider>,
    );
    act(() => setToken(state.handle.doc, 'color.accent.$root', { $type: 'color', $value: { colorSpace: 'srgb', components: [0.1, 0.2, 0.3] } }));
    expect(state.handle.state().unsaved).toBeGreaterThan(0);
    expect(editorHostOf(SCOPE)!.saved).toBe('reconnecting');
    view.unmount(); // a tab switch: the registration and its guard stay with the tab

    const kept = askEditorHostClose(SCOPE);
    expect(kept).not.toBeNull();
    await act(async () => {});
    const dialog = useDialogs.getState().open;
    expect(dialog).toMatchObject({ kind: 'confirm', title: 'Discard unsaved changes to “Harbor”?', confirmLabel: 'Discard changes', destructive: true });
    closeDialog(); // Cancel: the tab stays open with its edits
    expect(await kept).toBe(false);

    const discarded = askEditorHostClose(SCOPE)!;
    await act(async () => {});
    const confirmDialog = useDialogs.getState().open;
    if (confirmDialog?.kind !== 'confirm') throw new Error('no confirmation');
    confirmDialog.answer(true);
    expect(await discarded).toBe(true);
    opened.dispose();
    persisted.destroy();
  });

  // P3-F (library scalpel-4#1): a showing disposed while its guard waits (the panel's reconciliation, a main tab
  // unmounting) is gone, its edits with it, so nothing is asked about it; a host lost while the guard waits still asks.
  it('asks nothing once the showing is disposed while it waits, and still asks when the host is lost instead', async () => {
    const { handle, set } = fakeHandle();
    act(() => set({ unsaved: 2 }));
    const replica: DocumentHandle = { ...handle, close: () => set({ phase: 'off' }) }; // the replica's close: off, its edits carried
    const opened = new OpenedSystem('ds1', { ...host, open: async () => replica } as unknown as ArtifactHost);
    await act(async () => {});
    if (opened.get().status !== 'open') throw new Error('not open');
    const view = render(
      <EditorHostScopeContext.Provider value={SCOPE}>
        <DesignSystemBody artifactId="ds1" handle={replica} host={host} ended={opened.ended} />
      </EditorHostScopeContext.Provider>,
    );

    const { unsaved } = createDesignSystemEditor({ host: () => host as unknown as ArtifactHost });
    expect(unsaved!(opened), 'asked of the replica, not of the header').toBe(true);

    const lost = askEditorHostClose(SCOPE)!;
    act(() => set({ phase: 'off' })); // the host goes; the showing stays
    await act(async () => {});
    expect(useDialogs.getState().open?.kind).toBe('confirm');
    closeDialog();
    expect(await lost).toBe(false);

    act(() => set({ phase: 'live' }));
    const disposed = askEditorHostClose(SCOPE)!;
    act(() => opened.dispose()); // reconciliation disposes the showing while its guard waits
    await act(async () => {});
    expect(useDialogs.getState().open).toBeNull();
    expect(await disposed).toBe(true);
    view.unmount();
  });
});
