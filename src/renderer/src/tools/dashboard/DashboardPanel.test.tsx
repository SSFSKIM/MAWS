// The dashboard editor registered into L's registry and mounted as L's surfaces mount it (P3-E2 M3; X32, E's Decision
// Log 19): a held legacy dashboard is shown as held (its files and the way forward), never as a blank editable page.
// e2e/dashboard.spec.ts drives a dashboard's charts, its Datasets action and its source sheet.
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryDocumentHost, memoryEditorHost, openMemoryHandle, whenSynced } from '@artifacts/document/editor/memory-host';
import { FILES_ROOT } from '@artifacts/files';
import type { ArtifactHost } from '@artifacts/host';
import type { CommandName, MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import { fakeClient } from '../../../../../test/support/fake-client';
import { artifactEditorFor, holdArtifactEditorState, releaseArtifactEditorState, resetArtifactEditors } from '../../artifacts/registry';
import { resetMarkupSurfaces } from '../../markup/surface';
import { editorHostOf, EditorHostScopeContext, resetEditorHosts, type EditorHostScope } from '../../panel/editor-host';
import { resetShellStores } from '../../test-support/shell-stores';
import type { DocumentTabDeps } from '../document/tab-state';
import { registerDashboardEditor } from './index';
import type { DashboardTabState } from './tab-state';

const A = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1f';
const scope: EditorHostScope = { surface: 'panel', tabId: 'panel-tab-dash' };

let memory: MemoryDocumentHost;
let off = () => {};
beforeEach(() => {
  resetShellStores();
  resetEditorHosts();
  resetMarkupSurfaces();
  resetArtifactEditors();
  window.maws = fakeClient({ 'session.intent.get': null }).client as unknown as PreloadBridge;
  memory = new MemoryDocumentHost();
});
afterEach(() => {
  cleanup();
  releaseArtifactEditorState(scope);
  off();
  memory.destroy();
  delete (window as { maws?: unknown }).maws;
});

const until = async (check: () => boolean, what: string) => {
  const give = Date.now() + 3_000;
  while (!check()) {
    if (Date.now() > give) throw new Error(`timed out waiting for ${what}`);
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  }
};

function deps(): DocumentTabDeps {
  const ipc: Pick<MawsBridge, 'invoke' | 'on'> = {
    invoke: (async (name: CommandName) => ({ ok: true, value: name === 'artifacts.get' ? { artifact: { id: A, kind: 'dashboard', title: 'Old board', lastViewedAt: null, revision: 1 } } : name === 'artifacts.versions' ? { versions: [] } : name === 'artifacts.datasetFiles' ? { revision: 12, files: [] } : undefined })) as unknown as MawsBridge['invoke'],
    on: (() => () => {}) as MawsBridge['on'],
  };
  const editor = memoryEditorHost({ actor: { kind: 'human' }, name: 'Owner', color: '--author-2' });
  const host = {
    ...editor,
    open: async () => {
      const handle = openMemoryHandle(memory, { log: () => {} });
      await whenSynced(handle);
      return handle;
    },
    versionState: async () => new Uint8Array(),
    attributions: async () => new Uint8Array(),
  } as unknown as ArtifactHost;
  return { host, ipc, log: () => {}, confirm: () => false, sessionTitle: () => undefined, sessions: () => [] };
}

function mount() {
  off = registerDashboardEditor(deps);
  const editor = artifactEditorFor('dashboard')!;
  const hold = holdArtifactEditorState<DashboardTabState>(scope, A, TEST_MACHINE, 'dashboard', editor as never);
  const onShown = vi.fn();
  render(
    <EditorHostScopeContext.Provider value={scope}>
      <editor.Panel artifactId={A} machine={TEST_MACHINE} state={hold.state} scope={scope} visible onShown={onShown} />
    </EditorHostScopeContext.Provider>,
  );
  return { onShown };
}

describe('the dashboard editor in L’s registry', () => {
  it('shows a held legacy dashboard as held: its files and the way forward, no editor', async () => {
    memory.write((doc) => {
      const files = doc.get(FILES_ROOT);
      files.setAttr('index.html', '<h1>Old board</h1>');
      files.setAttr('data.csv', 'a,b\n1,2\n');
    });
    const { onShown } = mount();
    // T629: the notice says what it is and the way on, above the files, and nothing below them
    await until(() => screen.queryByText('An older dashboard, kept read-only. To keep working on it, ask an agent to rebuild it from these files:') !== null, 'the held notice');
    expect(screen.getByRole('status').lastElementChild?.tagName).toBe('UL');
    expect(screen.getByText('data.csv')).toBeTruthy();
    expect(screen.getByText('index.html')).toBeTruthy();
    expect(document.querySelector('.ProseMirror')).toBeNull();
    expect(editorHostOf(scope)!.saved ?? null, 'N191: the notice says read-only; the header does not say it again').toBeNull();
    await until(() => onShown.mock.calls.length > 0, 'the owner’s view');
  });
});
