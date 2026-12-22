// The Design System page's body in the app (M4, Decision Log 16 and 17): its X32 header (title, saved state, the three
// actions and the export, read from the tab's state) and its Mark-up surface, over a real replica.
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactHost, DocumentHandle, DocumentState } from '@artifacts/host';
import { PortProvider } from '@artifacts/provider/port';
import { applyV2, newDoc, stateV2 } from '@artifacts/yjs';
import complete from '@artifacts/design-system/fixtures/complete.tokens.json';
import { setLaw, setToken, writeSystem } from '@artifacts/design-system/model';
import { parseTokens, serializeTokens } from '@artifacts/design-system/tokens';
import { markupSurfaceOf, resetMarkupSurfaces } from '../../markup/surface';
import { askEditorHostClose, editorHostOf, EditorHostScopeContext, resetEditorHosts, type EditorHostScope } from '../../panel/editor-host';
import { EditorHeader } from '../../panel/PanelHeader';
import { closeDialog, useDialogs } from '../../sessions/dialogs';
import { useNotices } from '../../stores/notices';
import type { TabRef } from '@shared/ipc/schema/layout';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { artifactReplaceVerdict } from '../../library/ArtifactTab';
import { DesignSystemBody, savedStateOf } from './DesignSystemBody';
import { OpenedSystem } from './editor';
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
  return { doc, handle, set };
}

const host = { assetUrl: (id: string, ref: string) => `maws-artifact://${id}/live/${ref}`, export: vi.fn(async () => ({ path: '/tmp/harbor-claude' })) };

beforeEach(() => {
  resetEditorHosts();
  resetMarkupSurfaces();
  useNotices.setState({ notices: [] });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function mount(props: Partial<Parameters<typeof DesignSystemBody>[0]> = {}) {
  const { doc, handle, set } = fakeHandle();
  const view = render(
    <EditorHostScopeContext.Provider value={SCOPE}>
      <DesignSystemBody artifactId="ds1" handle={handle} host={host} {...props} />
    </EditorHostScopeContext.Provider>,
  );
  return { doc, handle, set, view };
}

describe('the Design System body (X32, Mark-up)', () => {
  it('registers the header: the system’s name, the saved state, Check against law, Set as my default (disabled without a handler), Export for Claude', async () => {
    const { doc, set } = mount();
    const registration = editorHostOf(SCOPE)!;
    expect(registration.title).toBe('Harbor');
    expect(registration.saved).toBe('saved');
    expect(registration.actions!.map((a) => [a.label, a.disabled ?? false])).toEqual([
      ['Check against law', false],
      ['Set as my default', true],
    ]);
    expect(registration.exports!.map((e) => e.label)).toEqual(['Export for Claude']);
    // the word cut (G558): the header's actions are icons, each named and tipped by its label
    expect(registration.actions!.every((a) => a.icon !== undefined)).toBe(true);
    // P23: the ring waits the quiet half second; the edits do not: a tab whose edits wait is never replaced (replacing
    // skips the closeGuard), the ring drawn or not
    const tab = { id: SCOPE.tabId, kind: 'artifact', artifactId: 'ds1', machine: TEST_MACHINE } as TabRef;
    expect(artifactReplaceVerdict(tab), 'nothing waits: replaceable').toBeNull();
    act(() => set({ unsaved: 2 }));
    expect(editorHostOf(SCOPE)!.saved, 'held back: the header draws saving at once').toBe('saved');
    expect(editorHostOf(SCOPE)!.pendingEdits).toBe(true);
    expect(artifactReplaceVerdict(tab), 'kept before the ring is drawn').toEqual({ keep: expect.stringContaining('being saved') });
    await act(() => new Promise((resolve) => setTimeout(resolve, 550)));
    expect(editorHostOf(SCOPE)!.saved).toBe('saving');
    act(() => set({ unsaved: 0 }));
    expect(editorHostOf(SCOPE)!.saved).toBe('saved');
    expect(editorHostOf(SCOPE)!.pendingEdits).toBe(false);
    expect(artifactReplaceVerdict(tab)).toBeNull();
    act(() => setLaw(doc, '# Harbor Press\n'));
    expect(editorHostOf(SCOPE)!.title).toBe('Harbor Press');
  });

  // Decision Log 29: the page and the header show the artifact's title; the law's title stays in the rendered law
  it('shows the artifact’s title in the header, the Mark-up surface and the page; the law keeps its own', () => {
    const { view } = mount({ title: 'Copy of Harbor' });
    expect(editorHostOf(SCOPE)!.title).toBe('Copy of Harbor');
    expect(markupSurfaceOf(SCOPE)!.label()).toBe('Copy of Harbor');
    expect(view.container.querySelector('.dsp-title')!.textContent).toBe('Copy of Harbor');
    expect(view.container.querySelector('[data-ds-section="law"]')!.textContent).toContain('Harbor');
  });

  it('Check against law brings the page’s check into view, from the registration even after the body has gone', () => {
    const { view } = mount();
    const check = view.container.querySelector('[data-ds-section="check"]');
    act(() => editorHostOf(SCOPE)!.actions![0]!.onSelect());
    expect(document.activeElement).toBe(check);
    view.unmount();
    expect(() => editorHostOf(SCOPE)!.actions![0]!.onSelect()).not.toThrow(); // the tab's store, not the body
  });

  it('Set as my default calls the given handler; Export for Claude exports through the host and says where', async () => {
    const onSetDefault = vi.fn();
    mount({ onSetDefault });
    const registration = editorHostOf(SCOPE)!;
    expect(registration.actions![1]!.disabled).toBe(false);
    registration.actions![1]!.onSelect();
    expect(onSetDefault).toHaveBeenCalledTimes(1);
    await act(async () => registration.exports![0]!.onSelect());
    expect(host.export).toHaveBeenCalledWith('ds1', 'claude');
    expect(useNotices.getState().notices.map((n) => n.text)).toEqual(['Exported for Claude to /tmp/harbor-claude']);
    host.export.mockRejectedValueOnce(new Error('exporting an artifact is not available yet'));
    await act(async () => registration.exports![0]!.onSelect());
    expect(useNotices.getState().notices.at(-1)).toMatchObject({ level: 'danger', text: 'Could not export for Claude: exporting an artifact is not available yet' });
  });

  // The word cut (G558): drawn in the header, each icon's word shows on keyboard focus; the star of the default system
  // stays in the Tab order, greyed, saying why, and does nothing
  it('draws its three icons in the header, each word shown on Tab, the default’s star focusable with its reason', async () => {
    const user = userEvent.setup();
    const onSetDefault = vi.fn();
    const onDelete = vi.fn();
    mount({ onSetDefault, isDefault: true, onDelete });
    const header = render(<EditorHeader title="Harbor" scope={SCOPE} registration={editorHostOf(SCOPE)} />).container;
    const tooltip = () => screen.getByRole('tooltip').textContent;
    act(() => within(header).getByRole('button', { name: 'Check against law' }).focus());
    expect(tooltip()).toBe('Check against law');
    await user.tab();
    const star = within(header).getByRole('button', { name: 'Set as my default', description: 'Already your default' });
    expect(document.activeElement).toBe(star);
    expect(star.getAttribute('aria-disabled')).toBe('true');
    expect(tooltip()).toContain('Already your default');
    await user.keyboard('{Enter}');
    expect(onSetDefault).not.toHaveBeenCalled();
    await user.tab();
    expect(document.activeElement).toBe(within(header).getByRole('button', { name: 'Delete design system…' }));
    expect(tooltip()).toBe('Delete design system…');
  });

  it('registers its Mark-up surface and calls onShown once the system is on screen', () => {
    const onShown = vi.fn();
    const { view } = mount({ onShown });
    expect(markupSurfaceOf(SCOPE)!.element()).toBe(view.container.firstElementChild);
    expect(markupSurfaceOf(SCOPE)!.label()).toBe('Harbor');
    expect(onShown).toHaveBeenCalled();
  });

  it('maps the replica’s state onto the header’s', () => {
    const base: DocumentState = { phase: 'live', synced: true, unsaved: 0, revision: 1, integrated: 0, readOnly: false };
    expect(savedStateOf(base)).toBe('saved');
    expect(savedStateOf({ ...base, unsaved: 1 })).toBe('saving');
    expect(savedStateOf({ ...base, phase: 'handshake' })).toBe('reconnecting');
    expect(savedStateOf({ ...base, phase: 'off' })).toBe('reconnecting');
    expect(savedStateOf({ ...base, readOnly: true })).toBe('readonly');
  });
});

// Whole-branch review F-I1: a showing ends only once its edits are saved or the owner discards them. The guard is the
// tab's (it reads the showing's replica, X32's lifetime rule), asked by a close, Back or a re-target alike.
describe('the close guard (F-I1)', () => {
  afterEach(() => closeDialog());

  it('lets a saved system close at once, asking nothing', async () => {
    mount();
    expect(await askEditorHostClose(SCOPE)).toBe(true);
    expect(useDialogs.getState().open).toBeNull();
  });

  it('waits for a live replica’s edits to be acknowledged, and asks once it loses the host instead', async () => {
    const { set } = mount();
    act(() => set({ unsaved: 1 }));
    const acked = askEditorHostClose(SCOPE)!;
    act(() => set({ unsaved: 0 }));
    expect(await acked).toBe(true);
    expect(useDialogs.getState().open).toBeNull();
    act(() => set({ unsaved: 1 }));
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
