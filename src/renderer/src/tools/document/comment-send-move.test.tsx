// P4-B3 M6's review (its Decision Log 37): a document's comment sent and, before the answer, the document moved: to the
// other main pane (the body remounts over the same tab state) or from the Artifacts tool to a tab of its own (the hold
// handed over). The card stays (its host id is the tab state's), so its composer is drawn
// again by a new form: it starts sending, a second Enter opens no second thread, and the answer reaches it.
// Session tabs (2026-12-22, Binding 1): a comment typed and not sent when its document moves. Its tab goes over as it is, so
// the one card stays; a record opened in a tab the space has already leaves the card with the view it was typed in; neither
// asks anything. The real document editor over the memory host, with the real layer of bodies, the
// real card host and the real transfer; happy-dom lays nothing out, so the page has a box.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryDocumentHost, memoryEditorHost, openMemoryHandle, whenSynced } from '@artifacts/document/editor/memory-host';
import { createDocument } from '@artifacts/document/tabs';
import { listThreads } from '@artifacts/document/threads';
import type { ArtifactHost } from '@artifacts/host';
import type { CommandName, MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import type { TabRef, TabSet } from '@shared/ipc/schema/layout';
import type { LibraryRow } from '@shared/ipc/schema/library';
import { registerSlot, resetSlots } from '../../app/slots';
import { queryClient } from '../../ipc/query';
import { library, resetLibrary, rowKey } from '../../library/store';
import { EMPTY_TAB_SET, LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { record, status } from '../../../../../test/support/builders';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { adoptStagedArtifactEditorState, artifactEditorFor, holdArtifactEditorState, releaseArtifactEditorState, resetArtifactEditors, stageArtifactEditorState } from '../../artifacts/registry';
import { resetMarkupSurfaces } from '../../markup/surface';
import { askEditorHostClose, EditorHostScopeContext, registerEditorHost, resetEditorHosts, type EditorHostScope } from '../../panel/editor-host';
import { panelHost, registerPanelTool, resetPanelHost, usePanelHost } from '../../panel/host';
import { MainArea } from '../../main/MainArea';
import { PanelHost } from '../../panel/PanelHost';
import { PanelRegion } from '../../panel/PanelRegion';
import { TabBodies } from '../../shell/tab-bodies';
import { moveTab, openRecordInTab } from '../../shell/transfer';
import { useCommentCard } from '../../side/card/store';
import { openComment } from '../../side/register';
import { useLayout } from '../../stores/layout';
import { activeTab } from '../../stores/layout-model';
import { placeOfTab } from '../../stores/spaces';
import { useSessions } from '../../stores/sessions';
import { A, sessionTab } from '../../test-support/panel';
import { resetShellStores } from '../../test-support/shell-stores';
import { ARTIFACTS_TOOL_ID, artifactsTool } from '../artifacts/ArtifactsTool';
import { registerCommentComposer } from '../code/anchor/anchor';
import { commentDraftOf } from './comment-drafts';
import { registerDocumentEditor } from './index';
import type { DocumentTabDeps, DocumentTabState } from './tab-state';
import { showing } from '../../test-support/spaces';

const DOC = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e';
const panel: EditorHostScope = { surface: 'panel', tabId: 'panel-tab-1' };
const main: EditorHostScope = { surface: 'main', space: A, tabId: `artifact:${TEST_MACHINE}:${DOC}` };
const HOST_BOX = { width: 900, height: 900 };

let memory: MemoryDocumentHost;
let fake: FakeClient;
let offs: Array<() => void> = [];
let asked: string[] = []; // what a close guard asked the owner

const clientSize = { width: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth')!, height: Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight')! };
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => HOST_BOX.width });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => HOST_BOX.height });
});
afterAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', clientSize.width);
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', clientSize.height);
});

beforeEach(() => {
  resetShellStores();
  resetLibrary();
  resetEditorHosts();
  resetMarkupSurfaces();
  resetArtifactEditors();
  asked = [];
  fake = fakeClient({ 'session.intent.get': null });
  window.maws = fake.client as unknown as PreloadBridge;
  memory = new MemoryDocumentHost();
  memory.write((doc) => createDocument(doc, { title: 'Launch plan' }));
  offs = [registerDocumentEditor(deps), registerCommentComposer(openComment)];
  // the main area shows session A, ready: the document's comments go to it
  useLayout.setState(showing({ ...LAYOUT_DEFAULTS.main, panes: [{ tabs: [sessionTab(A)], activeTabId: sessionTab(A).id }] }));
  const s = useSessions.getState();
  useSessions.setState({ records: new Map([[A, record(A)]]), engine: new Map([[A, status(A, { process: 'ready' } as never)]]), recordsVersion: s.recordsVersion + 1 });
});
afterEach(() => {
  cleanup();
  releaseArtifactEditorState(panel);
  releaseArtifactEditorState(main);
  for (const off of offs) off();
  useCommentCard.setState({ open: null });
  memory.destroy();
  delete (window as { maws?: unknown }).maws;
});

function deps(): DocumentTabDeps {
  const ipc: Pick<MawsBridge, 'invoke' | 'on'> = {
    invoke: (async (name: CommandName) => ({ ok: true, value: name === 'artifacts.get' ? { artifact: { id: DOC, kind: 'document', title: 'Launch plan', lastViewedAt: null, revision: 1 } } : name === 'artifacts.versions' ? { versions: [] } : undefined })) as unknown as MawsBridge['invoke'],
    on: (() => () => {}) as MawsBridge['on'],
  };
  const host = {
    ...memoryEditorHost({ actor: { kind: 'human' }, name: 'Owner', color: '--author-2' }),
    open: async () => {
      const handle = openMemoryHandle(memory, { log: () => {} });
      await whenSynced(handle);
      return handle;
    },
  } as unknown as ArtifactHost;
  return { host, ipc, log: () => {}, confirm: (message) => {
      asked.push(message);
      return false;
    },
    sessionTitle: () => undefined, sessions: () => [] };
}

// A body of the kind's surface in `scope` over the state that scope holds; `slot` keys its element, so a new slot is
// another body over the same state (a pane move's remount).
function mountIn(scope: EditorHostScope) {
  const editor = artifactEditorFor('document')!;
  const hold = holdArtifactEditorState<DocumentTabState>(scope, DOC, TEST_MACHINE, 'document', editor as never);
  const Body = scope.surface === 'panel' ? editor.Panel : editor.Main;
  const tree = (slot: string) => (
    <EditorHostScopeContext.Provider value={scope}>
      <div key={slot}>
        <Body artifactId={DOC} machine={TEST_MACHINE} state={hold.state} scope={scope} visible onShown={() => {}} />
      </div>
    </EditorHostScopeContext.Provider>
  );
  const view = render(tree('a'));
  return { view, remount: () => view.rerender(tree('b')) };
}

const editorOn = () => (document.querySelector('.ds-doc .ProseMirror') as (HTMLElement & { editor?: Editor }) | null)?.editor ?? null;
const field = () => screen.getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement;
async function ready(): Promise<Editor> {
  await waitFor(() => expect(editorOn()?.state.doc.childCount ?? 0).toBeGreaterThan(0));
  return editorOn()!;
}

// A comment on the first words, sent as a Side thread: its request on its way (unanswered).
async function commentSent(): Promise<void> {
  const editor = await ready();
  act(() => {
    editor.commands.insertContent('Quarterly plans ship on time.');
    editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 10)));
  });
  await userEvent.click(screen.getByRole('button', { name: 'Add comment' }));
  await waitFor(() => expect(field()).toBeTruthy());
  await userEvent.type(field(), 'Monthly?{Enter}');
  expect(fake.invoked('side.thread.open')).toHaveLength(1);
}

async function replacementFormSendsNothing(before: HTMLTextAreaElement): Promise<void> {
  await waitFor(() => expect(field()).not.toBe(before));
  expect(field().disabled, 'the new form starts sending').toBe(true);
  fireEvent.keyDown(field(), { key: 'Enter' });
  await act(async () => {});
  expect(fake.invoked('side.thread.open'), 'no second thread').toHaveLength(1);
  await act(() => fake.fail('side.thread.open', 'The session is gone'));
  await waitFor(() => expect(field().disabled, 'the refusal reaches the new form').toBe(false));
  expect(document.querySelector('[data-comment-card] [role="alert"]')?.textContent).toContain('The session is gone');
}

describe('a comment being sent when its document moves', () => {
  it('to the other main pane: the body remounts over the same state', async () => {
    const body = mountIn(main);
    await commentSent();
    const before = field();
    body.remount();
    await replacementFormSendsNothing(before);
  });

  // The way back is the tab's own move, which keeps the body and its form (the next describe): no hand-over into the tool
  it('from the Artifacts tool to a tab of its own: the hold handed over', async () => {
    const source = mountIn(panel);
    await commentSent();
    const before = field();
    act(() => {
      stageArtifactEditorState(panel);
      source.view.unmount();
      adoptStagedArtifactEditorState(DOC, TEST_MACHINE, main);
    });
    mountIn(main);
    await replacementFormSendsNothing(before);

    // the refused comment kept in the card; sent again
    await userEvent.type(field(), '{Enter}');
    expect(fake.invoked('side.thread.open')).toHaveLength(2);
  });
});

describe('a comment not yet answered or not yet sent when its document moves', () => {
  const DOC_TAB: TabRef = { id: main.tabId, kind: 'artifact', artifactId: DOC, machine: TEST_MACHINE, pinned: false };
  const TEXT = 'Keep this unsent comment';

  beforeEach(() => {
    resetPanelHost();
    const row: LibraryRow = { id: DOC, kind: 'document', title: 'Launch plan', createdBy: { kind: 'human' }, createdAt: 0, updatedAt: 0, lastViewedAt: null, pinned: false, agentEditsAsSuggestions: false, revision: 1, lastEditor: { kind: 'human' }, lastEditedAt: 0, sessions: [] };
    library.setState({ reads: new Map([[rowKey(DOC, TEST_MACHINE), { status: 'ready', value: row, error: null }]]) });
    offs.push(registerPanelTool(artifactsTool));
  });

  // A's space: `left` in the main area beside A's chat, which has the focus.
  function mainWith(left: TabRef[]): void {
    const set: TabSet = { ...EMPTY_TAB_SET, focusedPane: 1, panes: [{ tabs: left, activeTabId: left.at(-1)!.id }, { tabs: [sessionTab(A)], activeTabId: sessionTab(A).id }] };
    useLayout.setState({ hydrated: true, ...showing({ ...LAYOUT_DEFAULTS.main, ...set }) });
  }
  // A's Artifacts tab showing the document as a record.
  const recordInPanel = (): EditorHostScope => ({ surface: 'panel', tabId: panelHost.addTool(ARTIFACTS_TOOL_ID, { appSessionId: A, params: { target: DOC }, activate: false }) });
  const placeOf = () => placeOfTab(useLayout.getState(), A, main.tabId);
  // The shell's two areas over the one layer of bodies
  function areas(): void {
    registerSlot('panelHost', PanelHost);
    offs.push(resetSlots);
    render(<QueryClientProvider client={queryClient}><TabBodies><MainArea /><PanelRegion /></TabBodies></QueryClientProvider>);
  }

  // A comment started on the first words and typed, not sent: its thread made, its text the artifact's draft.
  async function typedUnsent(): Promise<string> {
    const editor = await ready();
    act(() => {
      editor.commands.insertContent('Quarterly plans ship on time.');
      editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, 1, 10)));
    });
    await userEvent.click(screen.getByRole('button', { name: 'Add comment' }));
    await waitFor(() => expect(field()).toBeTruthy());
    await userEvent.type(field(), TEXT);
    expect(commentDraftOf(DOC, TEST_MACHINE)?.text).toBe(TEXT);
    return commentDraftOf(DOC, TEST_MACHINE)!.threadId;
  }

  // The card drawn in `container` with the text typed, the draft and its thread kept, nothing asked.
  function keptIn(container: HTMLElement, threadId: string): void {
    expect(container.contains(field()), 'the card is drawn by that view').toBe(true);
    expect(field().value).toBe(TEXT);
    expect(commentDraftOf(DOC, TEST_MACHINE)).toEqual({ threadId, text: TEXT });
    expect(listThreads(memory.doc).map((t) => t.id), 'the thread is not withdrawn').toContain(threadId);
    expect(asked, 'no guard asked about the comment').toEqual([]);
  }

  it('its tab moved to the right sidebar and back: the same card with its text, nothing asked', async () => {
    mainWith([DOC_TAB]);
    areas();
    const threadId = await typedUnsent();
    const card = field();
    for (const place of ['side', 'main'] as const) {
      let moved = false;
      act(() => void (moved = moveTab(main.tabId, { place })));
      await act(async () => {});
      expect([moved, placeOf()]).toEqual([true, place]);
      expect(field(), 'the same form').toBe(card);
      keptIn(document.body, threadId);
    }
  });

  it('its tab moved while the comment is sent: the same form, still sending; the answer reaches it', async () => {
    mainWith([DOC_TAB]);
    areas();
    await commentSent();
    const form = field();
    act(() => void moveTab(main.tabId, { place: 'side' }));
    await act(async () => {});
    expect(field()).toBe(form);
    expect(form.disabled).toBe(true);
    fireEvent.keyDown(form, { key: 'Enter' });
    await act(() => fake.fail('side.thread.open', 'The session is gone'));
    await waitFor(() => expect(form.disabled).toBe(false));
    expect(fake.invoked('side.thread.open'), 'no second thread').toHaveLength(1);
    expect(document.querySelector('[data-comment-card] [role="alert"]')?.textContent).toContain('The session is gone');
  });

  // The space has the document's tab already: it comes into view, and the tool keeps its record and what was typed there
  it('the tool’s record opened in the tab the space has already: the card and its text stay with the record, nothing asked', async () => {
    mainWith([DOC_TAB]);
    const source = recordInPanel();
    const record = mountIn(source);
    const threadId = await typedUnsent();
    let opened = false;
    act(() => void (opened = openRecordInTab(source.tabId)));
    await act(async () => {});
    expect(opened).toBe(true);
    expect(activeTab(useLayout.getState().main)?.id).toBe(main.tabId);
    keptIn(record.view.container, threadId);
  });

  // UX wave U5a (M3): the comment is the artifact's pass's, which outlives the source's close while the panel's view
  // still shows the document, so that close asks nothing and the comment stays
  it('a record not opened in a tab while its tool closes keeps the card; the tab’s close, with the tool’s view still open, loses nothing and asks nothing', async () => {
    mainWith([DOC_TAB]);
    const kept = recordInPanel();
    const source = mountIn(main);
    const threadId = await typedUnsent();
    mountIn(kept);
    usePanelHost.setState({ closing: new Set([kept.tabId]) });
    expect(openRecordInTab(kept.tabId)).toBe(false);
    keptIn(source.view.container, threadId);
    let closes = false;
    await act(async () => void (closes = await askEditorHostClose(main)!));
    expect(closes).toBe(true);
    expect(asked).toEqual([]);
    expect(commentDraftOf(DOC, TEST_MACHINE)).toEqual({ threadId, text: TEXT });
  });

  it('a record whose guard would refuse a close is not asked when it opens in a tab, and the comment typed there stays there', async () => {
    mainWith([DOC_TAB]);
    const source = recordInPanel();
    const kept = mountIn(main);
    const threadId = await typedUnsent(); // typed in the tab's card
    holdArtifactEditorState(source, DOC, TEST_MACHINE, 'document', artifactEditorFor('document') as never);
    const closeGuard = vi.fn(async () => false);
    act(() => void registerEditorHost(source, { title: 'Launch plan', closeGuard }));
    let opened = false;
    act(() => void (opened = openRecordInTab(source.tabId)));
    await act(async () => {});
    expect(opened).toBe(true);
    expect(closeGuard).not.toHaveBeenCalled();
    keptIn(kept.view.container, threadId);
  });
});
