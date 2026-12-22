// The `artifact` main tab (the P3-L execution document, M3; Decision Log 7, 15): the kind's registered editor mounted
// with the state it made for the tab and the tab's X32 scope; the editor's header registration drawn above it and its
// closeGuard holding a close; the state made once per tab and disposed when the tab closes; `markViewed` once per open;
// the row's title as the tab's label; a gone artifact's notice and a kind with no editor yet.
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import type { AppSessionId } from '@shared/graph/ids';
import type { MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import type { ArtifactRow } from '@shared/ipc/schema/artifacts';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { registerShellActions } from '../app/shell-actions';
import { Shell } from '../app/Shell';
import { resetSlots } from '../app/slots';
import { artifactUnsaved, registerArtifactEditor, resetArtifactEditors, type ArtifactEditorProps } from '../artifacts/registry';
import { requestCloseTab } from '../keymap/actions-runtime';
import { editorHostOf, resetEditorHosts, useEditorHost } from '../panel/editor-host';
import { registerUnsaved, useLayout } from '../stores/layout';
import { unsavedArtifactTab } from '../shell/unsaved';
import { allTabs } from '../stores/layout-model';
import { installFakeMain, ok } from '../test-support/code';
import { resetShellStores } from '../test-support/shell-stores';
import { openArtifactTab } from './actions';
import { connectLibrary, resetLibrary } from './store';
import { noteDeletedReplica, resetDeletedReplicas } from '../artifacts/deleted-replicas'; // UX wave U10b
import { deferred } from '../test-support/code'; // UX wave U10b
import { HOME } from '@shared/layout/spaces';

vi.mock('../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const A = '00000000-0000-4000-8000-000000000001';
const S1 = 'app-s1' as AppSessionId;
const NOW = Date.now();
const TAB = `artifact:${TEST_MACHINE}:${A}`; // P5 O6 M2: an artifact tab names its machine

function row(over: Partial<LibraryRow> = {}): LibraryRow {
  return {
    id: A,
    kind: 'document',
    title: 'Launch notes',
    createdBy: { kind: 'human' },
    createdAt: NOW - 60 * 60_000,
    updatedAt: NOW - 60 * 60_000,
    lastViewedAt: null,
    pinned: false,
    agentEditsAsSuggestions: false,
    revision: 3,
    lastEditor: { kind: 'human' },
    lastEditedAt: NOW - 60 * 60_000,
    sessions: [],
    ...over,
  };
}

// What main answers for the artifact: the index's row (null once gone, or before the index has it) and the host's
// (`artifacts.get`, asked when the index has none); `markViewed` recorded.
let current: LibraryRow | null;
let onHost: ArtifactRow | null | 'refused';
let onHostDeleted: { title: string; kind: 'document'; undoable: boolean } | undefined; // UX wave U10b: `artifacts.get`'s word on a deleted artifact
let onUndelete: () => Promise<unknown> | unknown; // UX wave U10b
const hostRow = (over: Partial<ArtifactRow> = {}): ArtifactRow => {
  const { lastEditor: _e, lastEditedAt: _t, sessions: _s, ...entity } = row();
  void [_e, _t, _s];
  return { ...entity, ...over };
};
let main: ReturnType<typeof installFakeMain>;
const offs: (() => void)[] = [];
const mainRegion = () => document.querySelector<HTMLElement>('[data-region="main"]')!;
const chromeTabs = () => document.querySelector<HTMLElement>('[data-chrome-tabs]')!;
const headerTitle = () => mainRegion().querySelector('[data-editor-header] [data-header-title]')?.textContent ?? null;
// The tab's title keeps “Artifact not found”; its body says deleted where the host says so (G319), else not there (N200)
const LIBRARY_DELETED = 'This artifact was deleted.';
const LIBRARY_ABSENT = 'This artifact isn’t in the library.';
const tabOpen = () => allTabs(useLayout.getState().main).some((t) => t.id === TAB);
const changed = async () => {
  await act(async () => main.emit('library.changed', { revision: 9 }));
};

beforeEach(() => {
  resetShellStores();
  resetEditorHosts();
  resetArtifactEditors();
  resetLibrary();
  current = row();
  onHost = null;
  onHostDeleted = undefined;
  onUndelete = () => ok();
  main = installFakeMain((name) => {
    if (name === 'artifacts.undelete') return onUndelete() as never;
    if (name === 'artifacts.get' && onHostDeleted !== undefined) return ok({ artifact: null, deleted: onHostDeleted });
    if (name === 'library.get') return ok({ row: current });
    if (name === 'artifacts.get') return onHost === 'refused' ? { ok: false, error: { code: 'host_unavailable', message: 'the engine host is restarting' } } : ok({ artifact: onHost });
    if (name === 'artifacts.markViewed') return ok();
    if (name === 'attention.request') return ok({ event: null });
    return new Promise(() => {});
  });
  offs.push(registerShellActions({ invoke: vi.fn(async () => ({ ok: true, value: undefined })), on: vi.fn(() => () => {}) } as unknown as MawsBridge));
  offs.push(connectLibrary());
  offs.push(registerUnsaved(unsavedArtifactTab));
});
afterEach(() => {
  cleanup();
  delete (window as { maws?: PreloadBridge }).maws;
  resetSlots();
  offs.splice(0).forEach((off) => off());
});

// A test editor whose header and closeGuard read the state its tab owns.
type TestState = { allowClose: boolean; artifactId: string; surface: string };
function testEditor() {
  const createState = vi.fn(({ artifactId, surface }: { artifactId: string; surface: string }): TestState => ({ allowClose: false, artifactId, surface }));
  const dispose = vi.fn();
  function Main({ artifactId, state, scope, onShown }: ArtifactEditorProps<TestState>) {
    useEditorHost(scope, { title: `Editing ${artifactId.slice(-1)}`, saved: 'saved', closeGuard: async () => state.allowClose });
    useEffect(() => onShown(), [onShown]); // its content is on screen at mount
    return <p>main editor for {state.artifactId} in {scope.surface}:{scope.tabId}</p>;
  }
  const Panel = () => <p>panel editor</p>;
  return { Panel, Main, createState, dispose };
}

describe('an artifact in a main tab', () => {
  it('mounts the kind’s Main with its tab’s state and scope; the editor’s header shows; its closeGuard holds the close; the state goes with the tab', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText(`main editor for ${A} in main:${TAB}`);
    expect(editor.createState).toHaveBeenCalledTimes(1);
    expect(editor.createState).toHaveBeenCalledWith({ artifactId: A, machine: TEST_MACHINE, kind: 'document', surface: 'main' });
    expect(headerTitle()).toBe('Editing 1');
    expect(within(chromeTabs()).getByRole('tab', { name: 'Launch notes' }), 'the row’s title labels the tab').toBeTruthy();
    expect(document.querySelector('[data-toolbar]')!.textContent).toContain('Launch notes');
    await waitFor(() => expect(main.callsOf('artifacts.markViewed')).toEqual([{ artifactId: A }]));

    // inactive and active again: the body remounts, the tab's state and its open stay one
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' }));
    expect(screen.queryByText(/main editor for/)).toBeNull();
    act(() => openArtifactTab(A));
    await screen.findByText(/main editor for/);
    expect(editor.createState).toHaveBeenCalledTimes(1);
    expect(main.callsOf('artifacts.markViewed'), 'once per open').toHaveLength(1);

    await act(() => requestCloseTab(TAB));
    expect(tabOpen(), 'the editor’s guard keeps the tab').toBe(true);
    expect(editor.dispose).not.toHaveBeenCalled();
    const state = editor.createState.mock.results[0].value as TestState;
    state.allowClose = true;
    await act(() => requestCloseTab(TAB));
    expect(tabOpen()).toBe(false);
    expect(editor.dispose).toHaveBeenCalledWith(state);
    expect(editorHostOf({ surface: 'main', space: HOME, tabId: TAB })).toBeNull();

    // opened again: a new open, a new state
    act(() => openArtifactTab(A));
    await screen.findByText(/main editor for/);
    expect(editor.createState).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(main.callsOf('artifacts.markViewed')).toHaveLength(2));
  });

  // session tabs, 2026-12-22 (Binding 5, which supersedes the replacement rule): a session opened goes to its own space, so
  // an artifact is never closed to make room, saved or not
  it.each(['saved', 'unsaved'] as const)('a session opened from it leaves it in its space, its changes %s, with the same state on return', async (saved) => {
    const editor = testEditor();
    registerArtifactEditor('document', {
      ...editor,
      Main: function Edited({ scope, state }: ArtifactEditorProps<TestState>) {
        useEditorHost(scope, { title: 'Launch notes', saved });
        return <p>editing {state.artifactId}</p>;
      },
    });
    render(<Shell />);
    act(() => useLayout.getState().openSession(at('app-w' as AppSessionId)));
    act(() => openArtifactTab(A));
    await screen.findByText(`editing ${A}`);
    act(() => useLayout.getState().openSession(at('app-x' as AppSessionId)));
    expect(allTabs(useLayout.getState().main).map((t) => t.id)).toEqual([`session:${at('app-x')}`]);
    expect(screen.queryByText(`editing ${A}`)).toBeNull();
    act(() => useLayout.getState().openSession(at('app-w' as AppSessionId)));
    expect(tabOpen()).toBe(true);
    expect(await screen.findByText(`editing ${A}`)).toBeTruthy();
    expect(editor.createState).toHaveBeenCalledTimes(1);
    expect(editor.dispose).not.toHaveBeenCalled();
  });

  // Binding 2 and Acceptance 1: a removal cannot be refused, so what is unsaved goes to the home space, state and all
  it.each(['saved', 'unsaved'] as const)('its session removed with its changes %s: it goes to the home space only while they are not saved', async (saved) => {
    const editor = testEditor();
    registerArtifactEditor('document', {
      ...editor,
      unsaved: () => saved === 'unsaved',
      Main: function Edited({ scope, state }: ArtifactEditorProps<TestState>) {
        useEditorHost(scope, { title: 'Launch notes', saved });
        return <p>editing {state.artifactId}</p>;
      },
    });
    render(<Shell />);
    act(() => useLayout.getState().openSession(at('app-w' as AppSessionId)));
    act(() => openArtifactTab(A));
    await screen.findByText(`editing ${A}`);
    act(() => useLayout.getState().dropSession(at('app-w' as AppSessionId)));
    expect(useLayout.getState().shown).toBeNull();
    expect(tabOpen()).toBe(saved === 'unsaved');
    await act(async () => {});
    if (saved === 'unsaved') {
      expect(await screen.findByText(`editing ${A}`)).toBeTruthy();
      expect(editor.createState).toHaveBeenCalledTimes(1);
      expect(editor.dispose).not.toHaveBeenCalled();
    } else expect(editor.dispose).toHaveBeenCalledTimes(1);
  });

  it('tells the editor whether its tab is on screen: not while the panel takes the main column’s place', async () => {
    registerArtifactEditor('document', {
      Panel: ({ visible }: ArtifactEditorProps) => <p data-visible={String(visible)}>shown editor</p>,
    });
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect((await screen.findByText('shown editor')).dataset.visible).toBe('true');
    const { regions } = useLayout.getState();
    act(() => useLayout.setState({ panelPinned: [{ id: 'terminal:p', toolId: 'terminal', pinned: true }], panelActiveNoSession: 'terminal:p', regions: { ...regions, panel: { ...regions.panel, collapsed: false, maximized: true } } }));
    expect(screen.getByText('shown editor').dataset.visible).toBe('false');
  });

  // UX wave U7b (§N): behind a page the tab is not on screen (a live dashboard's queries stop on it), and is again at Back.
  it('tells the editor its tab is not on screen while a page covers it, and is again at Back', async () => {
    registerArtifactEditor('document', {
      Panel: ({ visible }: ArtifactEditorProps) => <p data-visible={String(visible)}>shown editor</p>,
    });
    render(<Shell />);
    act(() => openArtifactTab(A));
    const editor = await screen.findByText('shown editor');
    expect(editor.dataset.visible).toBe('true');
    act(() => useLayout.getState().openDestination({ kind: 'library' }));
    expect(editor.dataset.visible).toBe('false');
    act(() => useLayout.getState().closeDestination());
    expect(screen.getByText('shown editor')).toBe(editor);
    expect(editor.dataset.visible).toBe('true');
  });

  it('a kind registered with Panel alone mounts Panel in the main tab', async () => {
    const { Panel } = testEditor();
    registerArtifactEditor('document', { Panel });
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect(await screen.findByText('panel editor')).toBeTruthy();
  });

  it('a kind with no editor yet says so quietly with the row’s facts, and mounts the editor once one registers', async () => {
    current = row({ kind: 'presentation', title: 'Q3 deck', lastEditor: { kind: 'session', appSessionId: 'app-s2' as AppSessionId }, lastEditorTitle: 'Deck reviewer', sessions: [{ appSessionId: S1, title: 'Deck builder', roles: ['created'], lastAt: NOW }], space: { id: '00000000-0000-4000-8000-000000000101', name: 'Research' }, project: { id: 'proj-1' as never, name: 'maws' } });
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect(await screen.findByText('No editor for presentations yet')).toBeTruthy();
    const body = within(mainRegion()).getByRole('tabpanel');
    expect(body.textContent).toContain('Q3 deck');
    expect(body.textContent).toContain('Presentation');
    expect(body.textContent).toContain('in Research');
    expect(body.textContent).toContain('maws');
    expect(body.textContent).toMatch(/Edited .+ by Deck reviewer/); // an editor that never linked it, by its title (DL 27f)
    expect(main.callsOf('artifacts.markViewed'), 'nothing of the content was shown').toEqual([]);

    const editor = testEditor();
    act(() => void registerArtifactEditor('presentation', editor));
    expect(await screen.findByText(/main editor for/)).toBeTruthy();
    expect(headerTitle()).toBe('Editing 1');
  });

  it('a gone artifact shows the notice; deleted while open, its editor’s state and header go with it', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText(/main editor for/);
    current = null;
    await changed();
    expect(await screen.findByText(LIBRARY_ABSENT)).toBeTruthy();
    expect(main.callsOf('artifacts.get'), 'the host confirms it is gone').toEqual([{ artifactId: A }]);
    expect(editor.dispose).toHaveBeenCalledTimes(1);
    expect(headerTitle(), 'the stale editor header is replaced').toBe('Artifact not found');
    expect(editorHostOf({ surface: 'main', space: HOME, tabId: TAB })?.closeGuard ?? null, 'no editor guard holds the tab now').toBeNull();
    await act(() => requestCloseTab(TAB));
    expect(tabOpen()).toBe(false);
    expect(editor.dispose).toHaveBeenCalledTimes(1);
  });

  it('an artifact the index has not caught up with (just created) opens from the host’s row, and stays mounted when the index has it', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    current = null;
    onHost = hostRow({ title: 'Untitled document' });
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect(await screen.findByText(/main editor for/)).toBeTruthy();
    expect(main.callsOf('artifacts.get')).toEqual([{ artifactId: A }]);
    expect(screen.queryByText(LIBRARY_ABSENT)).toBeNull();
    current = row({ title: 'Untitled document' });
    await changed();
    expect(within(chromeTabs()).getByRole('tab', { name: 'Untitled document' })).toBeTruthy();
    expect(screen.getByText(/main editor for/)).toBeTruthy();
    expect(editor.createState, 'one showing: the hold is the same').toHaveBeenCalledTimes(1);
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(main.callsOf('artifacts.markViewed')).toHaveLength(1);
  });

  it('a view is recorded when the editor says its content is first on screen, once per showing, not while it loads', async () => {
    let shown: () => void = () => {};
    registerArtifactEditor('document', {
      Panel: function Loading({ onShown }: ArtifactEditorProps) {
        shown = onShown;
        return <p>loading</p>;
      },
    });
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText('loading');
    await act(async () => {});
    expect(main.callsOf('artifacts.markViewed'), 'still loading: no view').toEqual([]);
    await act(async () => {
      shown();
      shown();
    });
    expect(main.callsOf('artifacts.markViewed')).toEqual([{ artifactId: A }]);
    act(() => useLayout.getState().openTab({ kind: 'diagnostics' }));
    act(() => openArtifactTab(A));
    await screen.findByText('loading');
    await act(async () => shown());
    expect(main.callsOf('artifacts.markViewed'), 'the same showing').toHaveLength(1);
  });

  it('a host that cannot answer is not a deletion: the editor, its state and its guard stay, with a quiet Retry; a confirmed absence then shows Gone', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText(/main editor for/);
    current = null;
    onHost = 'refused';
    await changed();
    expect(await screen.findByText('Couldn’t confirm this artifact with its host: the engine host is restarting')).toBeTruthy();
    expect(screen.getByText(/main editor for/), 'still mounted').toBeTruthy();
    expect(editor.dispose).not.toHaveBeenCalled();
    expect(headerTitle()).toBe('Editing 1');
    await act(() => requestCloseTab(TAB));
    expect(tabOpen(), 'its closeGuard still holds the tab').toBe(true);

    onHost = null;
    await act(async () => screen.getByRole('button', { name: 'Try again' }).click());
    expect(await screen.findByText(LIBRARY_ABSENT)).toBeTruthy();
    expect(editor.dispose).toHaveBeenCalledTimes(1);
  });

  it('with no editor shown yet, a refused host read says so quietly and the next change asks again', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    current = null;
    onHost = 'refused';
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect(await screen.findByText('Couldn’t confirm this artifact with its host: the engine host is restarting')).toBeTruthy();
    expect(screen.queryByText(LIBRARY_ABSENT)).toBeNull();
    expect(editor.createState).not.toHaveBeenCalled();
    onHost = hostRow();
    await changed();
    expect(await screen.findByText(/main editor for/)).toBeTruthy();
  });

  // G317: while the tab reads its artifact, a quiet spinner stands where the editor will be
  it('reads its artifact behind a quiet spinner named “Opening…”, no words', async () => {
    main = installFakeMain((name) => (name === 'attention.request' ? ok({ event: null }) : new Promise(() => {})));
    registerArtifactEditor('document', testEditor());
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect(await screen.findByRole('progressbar', { name: 'Opening…' })).toBeTruthy();
    expect(screen.queryByText('Opening…')).toBeNull();
  });

  it('a failed first read says why and reads again on Try again', async () => {
    let refuse = true;
    main = installFakeMain((name) => {
      if (name === 'library.get') return refuse ? { ok: false, error: { code: 'internal', message: 'index unavailable' } } : ok({ row: current });
      if (name === 'attention.request') return ok({ event: null });
      return new Promise(() => {});
    });
    registerArtifactEditor('document', testEditor());
    render(<Shell />);
    act(() => openArtifactTab(A));
    expect(await screen.findByText('Couldn’t read this artifact: index unavailable')).toBeTruthy();
    refuse = false;
    act(() => screen.getByRole('button', { name: 'Try again' }).click());
    expect(await screen.findByText(/main editor for/)).toBeTruthy();
  });
});

// UX wave U10b (M5; docs/doperpowers/plans/2026-11-15-ux-wave-U10b-artifacts.md §C.5): an editor open on an artifact an
// agent deletes stays mounted under a notice with the transcript row's Undo; its kind takes no edit meanwhile (the
// replica's read-only wait, artifacts/host.test.ts). Undo restores it in place, the same editor state. A delete Undo
// cannot take back shows today's notice.
describe('an artifact an agent deleted while it is open', () => {
  const DELETED_BY_AGENT = 'An agent deleted this artifact.'; // N152: the editor already shows it takes no edit
  const UNSENT = 'An agent deleted this artifact. Your last edit is not saved; restoring the artifact saves it.';
  afterEach(() => resetDeletedReplicas());
  async function deletedWhileOpen(over: { unsaved?: () => boolean } = {}) {
    const editor = { ...testEditor(), ...over };
    registerArtifactEditor('document', editor);
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText(/main editor for/);
    current = null;
    onHostDeleted = { title: 'Launch notes', kind: 'document', undoable: true };
    await changed();
    await screen.findByText(DELETED_BY_AGENT);
    return editor;
  }
  const notice = () => document.querySelector<HTMLElement>('[data-artifact-deleted]');

  // Fix wave 4 (the panel's P1): the header says read-only, yet the replica keeps an edit the fence refused, so it counts as
  // unsaved wherever the tab would go unasked (a removed session's: Binding 2): its state is asked, not its header
  it('counts as unsaved while the parked replica holds an edit the host never acknowledged', async () => {
    let unsent = 0;
    await deletedWhileOpen({ unsaved: () => unsent > 0 });
    const scope = { surface: 'main', space: HOME, tabId: TAB } as const;
    expect([editorHostOf(scope)!.saved, artifactUnsaved(scope)]).toEqual(['saved', false]);
    unsent = 1;
    expect([editorHostOf(scope)!.saved, artifactUnsaved(scope)]).toEqual(['saved', true]);
  });

  it('keeps the editor on screen under the notice; Undo restores it in place with the same state, and the notice goes', async () => {
    const editor = await deletedWhileOpen();
    expect(screen.getByText(/main editor for/), 'still mounted').toBeTruthy();
    expect(notice()!.getAttribute('data-artifact-deleted')).toBe(A);
    expect(editor.dispose).not.toHaveBeenCalled();
    const undoing = deferred<unknown>();
    onUndelete = () => undoing.promise;
    const undo = within(notice()!).getByRole<HTMLButtonElement>('button', { name: 'Undo' });
    act(() => undo.click());
    act(() => undo.click());
    expect(main.callsOf('artifacts.undelete')).toEqual([{ artifactId: A }]); // held open: a second press sends nothing
    expect(undo.disabled).toBe(true);
    current = row();
    await act(async () => undoing.resolve(ok()));
    await changed();
    await waitFor(() => expect(notice()).toBeNull());
    expect(screen.getByText(/main editor for/)).toBeTruthy();
    expect(editor.createState, 'the same editor state').toHaveBeenCalledTimes(1);
    expect(editor.dispose).not.toHaveBeenCalled();
  });

  it('says the last edit is not saved while the editor’s replica holds one the host never acknowledged', async () => {
    await deletedWhileOpen();
    const replica = {};
    act(() => noteDeletedReplica(replica, A, TEST_MACHINE, 1));
    expect(notice()!.textContent).toContain(UNSENT);
    act(() => noteDeletedReplica(replica, A, TEST_MACHINE, null));
    expect(notice()!.querySelector('p')!.textContent).toBe(DELETED_BY_AGENT);
  });

  it('an Undo refused here leaves "Not restored: <the store’s sentence>" under the notice, and Undo enabled again', async () => {
    await deletedWhileOpen();
    onUndelete = () => ({ ok: false, error: { code: 'invalid_input', message: 'this artifact was deleted in the Library, not by an agent', issues: { reason: 'invalid', data: {} } } });
    const undo = within(notice()!).getByRole<HTMLButtonElement>('button', { name: 'Undo' });
    await act(async () => undo.click());
    expect(notice()!.querySelector('[data-artifact-line]')!.textContent).toBe('Not restored: this artifact was deleted in the Library, not by an agent');
    expect(undo.disabled).toBe(false);
    expect(screen.getByText(/main editor for/)).toBeTruthy();
  });

  it('a delete Undo cannot take back (the person’s, in the Library) shows today’s notice, and the editor goes', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText(/main editor for/);
    current = null;
    onHostDeleted = { title: 'Launch notes', kind: 'document', undoable: false };
    await changed();
    expect(await screen.findByText(LIBRARY_DELETED)).toBeTruthy();
    expect(screen.queryByText(DELETED_BY_AGENT)).toBeNull();
    expect(editor.dispose).toHaveBeenCalledTimes(1);
  });

  it('opened with no editor held (a tab restored while the artifact is deleted), the notice and Undo stand alone, and the editor mounts once restored', async () => {
    const editor = testEditor();
    registerArtifactEditor('document', editor);
    current = null;
    onHostDeleted = { title: 'Launch notes', kind: 'document', undoable: true };
    render(<Shell />);
    act(() => openArtifactTab(A));
    await screen.findByText(DELETED_BY_AGENT);
    expect(screen.queryByText(/main editor for/)).toBeNull();
    expect(headerTitle()).toBe('Launch notes');
    current = row();
    await act(async () => within(notice()!).getByRole('button', { name: 'Undo' }).click());
    await changed();
    expect(await screen.findByText(/main editor for/)).toBeTruthy();
  });
});
