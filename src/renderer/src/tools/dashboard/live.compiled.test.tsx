// E3 M3 (docs/doperpowers/plans/2026-10-16-p3-e3-live-datasets.md R3, R4; the M3 entry): the dashboard editor's live
// datasets as L's surfaces mount it, under the React Compiler as electron-vite builds it (vitest's `renderer-compiled`
// project) and without it. A shown live dashboard owns its tab's H surface and one watch per scheduled query; the body
// going inactive, its window's document hiding and a history preview hide the surface, never ending the watch; the tab's
// end closes it.
import { TEST_MACHINE } from '../../../../../test/support/machine';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setDataset, type DatasetDescriptor } from '@artifacts/dashboard/datasets';
import { MemoryDocumentHost, memoryEditorHost, openMemoryHandle, whenSynced } from '@artifacts/document/editor/memory-host';
import { schemaFor } from '@artifacts/document/schema';
import { createDocument } from '@artifacts/document/tabs';
import type { ArtifactHost, DatasetPage } from '@artifacts/host';
import type { ConnectorCallOutcome } from '@shared/artifacts/connectors';
import type { CommandName, MawsBridge, PreloadBridge } from '@shared/ipc/schema';
import { fakeClient, type FakeClient } from '../../../../../test/support/fake-client';
import { artifactEditorFor, holdArtifactEditorState, releaseArtifactEditorState, resetArtifactEditors } from '../../artifacts/registry';
import { resetMarkupSurfaces } from '../../markup/surface';
import { EditorHostScopeContext, resetEditorHosts, type EditorHostScope } from '../../panel/editor-host';
import { resetShellStores } from '../../test-support/shell-stores';
import type { DocumentTabDeps } from '../document/tab-state';
import { registerDashboardEditor } from './index';
import type { DashboardTabState } from './tab-state';

const A = '0f1e2d3c-4b5a-4968-8778-695a4b3c2d10';
const scope: EditorHostScope = { surface: 'panel', tabId: 'panel-tab-live' };
const AT = Date.UTC(2026, 9, 17, 9, 0);
const live: DatasetDescriptor = {
  title: 'Live sales',
  source: { kind: 'query', server: 'fixture', tool: 'rows', args: { region: 'north' }, schedule: 30, snapshot: { ref: 'assets/query-1.json', at: AT } },
  columns: [{ name: 'region', type: 'string' }, { name: 'sales', type: 'number' }],
  rows: 2,
  updated: { at: AT, by: { kind: 'human' } },
  state: { status: 'ok', at: AT },
};
const PAGE: DatasetPage = { columns: live.columns, rows: [['North', 12], ['South', 7]], total: 2, truncated: false };

let memory: MemoryDocumentHost;
let off = () => {};
let client: FakeClient;
let surface: ReturnType<typeof fakeSurface>;
beforeEach(() => {
  resetShellStores();
  resetEditorHosts();
  resetMarkupSurfaces();
  resetArtifactEditors();
  client = fakeClient({ 'session.intent.get': null, 'library.get': { row: null }, 'library.spaces': { spaces: [] } });
  window.maws = client.client as unknown as PreloadBridge;
  memory = new MemoryDocumentHost();
  surface = fakeSurface();
});
afterEach(() => {
  cleanup();
  releaseArtifactEditorState(scope);
  off();
  memory.destroy();
  delete (window as { maws?: unknown }).maws;
});

function fakeSurface() {
  const listeners: ((update: ConnectorCallOutcome) => void)[] = [];
  return {
    listeners,
    declareTools: vi.fn(async (tools: unknown[]) => ({ ok: true, declared: tools })),
    callTool: vi.fn(async () => ({ ok: false, state: 'paused', reason: 'noRoute' })),
    watchTool: vi.fn<(request: unknown, listener: (update: ConnectorCallOutcome) => void, options?: unknown) => Promise<unknown>>(async (_request, listener) => {
      listeners.push(listener);
      return { ok: true, watchId: `w${listeners.length}`, intervalMs: 30_000 };
    }),
    unwatchTool: vi.fn(async () => true),
    refreshWatch: vi.fn(async () => true),
    setVisible: vi.fn(),
    close: vi.fn(),
  };
}

const until = async (check: () => boolean, what: string) => {
  const give = Date.now() + 3_000;
  while (!check()) {
    if (Date.now() > give) throw new Error(`timed out waiting for ${what}`);
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
  }
};

function deps(): DocumentTabDeps {
  const ipc: Pick<MawsBridge, 'invoke' | 'on'> = {
    invoke: (async (name: CommandName) => ({ ok: true, value: name === 'artifacts.get' ? { artifact: { id: A, kind: 'dashboard', title: 'Live board', lastViewedAt: null, revision: 1 } } : name === 'artifacts.versions' ? { versions: [] } : undefined })) as unknown as MawsBridge['invoke'],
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
    readDataset: vi.fn(async () => PAGE),
    holdDatasets: async () => ({ release: () => {}, invalidated: new Promise<void>(() => {}) }),
    downloadAsset: vi.fn(async () => ({ path: null })),
    versionState: async () => new Uint8Array(),
    attributions: async () => new Uint8Array(),
    openConnectors: vi.fn(() => surface),
    connectorGrants: vi.fn(async () => [{ server: 'fixture', tool: 'rows', fingerprint: 'fp', mode: 'read', grantedAt: AT }]),
    grantConnectorTool: vi.fn(),
    revokeConnectorTool: vi.fn(async () => true),
  } as unknown as ArtifactHost;
  return { host, ipc, log: () => {}, confirm: () => false, sessionTitle: () => undefined, sessions: () => [] };
}

function mount() {
  memory.write((doc) => {
    createDocument(doc, { title: 'Live board', body: schemaFor().nodeFromJSON({ type: 'doc', content: [{ type: 'chart', attrs: { id: 'c1', source: 'sales', spec: { view: 'bar', x: 'region', y: 'sales', title: 'Sales by region' } } }] }) });
    setDataset(doc, 'sales', live);
  });
  off = registerDashboardEditor(deps);
  const editor = artifactEditorFor('dashboard')!;
  const hold = holdArtifactEditorState<DashboardTabState>(scope, A, TEST_MACHINE, 'dashboard', editor as never);
  const state = hold.state as DashboardTabState;
  const view = (visible: boolean) => (
    <EditorHostScopeContext.Provider value={scope}>
      <editor.Panel artifactId={A} machine={TEST_MACHINE} state={state} scope={scope} visible={visible} onShown={() => {}} />
    </EditorHostScopeContext.Provider>
  );
  const rendered = render(view(true));
  return { state, show: (visible: boolean) => rendered.rerender(view(visible)), unmount: () => rendered.unmount() };
}
const visibility = () => surface.setVisible.mock.calls.map(([shown]) => shown);
const starts = () => client.calls.filter((call) => /session\.(start|acquire|create)/.test(call));

describe('a live dashboard in L’s surfaces (E3 M3)', () => {
  it('owns one watch while shown, hidden by an inactive body, a hidden window document or a history preview, closed with the tab', async () => {
    const m = mount();
    await until(() => surface.watchTool.mock.calls.length > 0, 'the watch');
    expect(surface.watchTool.mock.calls[0]![0]).toEqual({ server: 'fixture', tool: 'rows', args: { region: 'north' }, intervalMs: 30_000 });
    expect(surface.watchTool.mock.calls[0]![2]).toEqual({ dataset: { id: 'sales' } });
    expect(visibility()).toEqual([true]);

    m.show(false); // the tab went inactive or the panel collapsed
    expect(visibility().at(-1)).toBe(false);
    m.show(true);
    expect(visibility().at(-1)).toBe(true);

    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(visibility().at(-1)).toBe(false);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    act(() => void document.dispatchEvent(new Event('visibilitychange')));
    expect(visibility().at(-1)).toBe(true);

    act(() => m.state.document.setPreviewing(true)); // a history preview (or a suggestion review) is read-only
    expect(visibility().at(-1)).toBe(false);
    act(() => m.state.document.setPreviewing(false));
    expect(visibility().at(-1)).toBe(true);

    m.unmount(); // the body unmounted with its tab inactive: suspended, the tab's state kept
    expect(visibility().at(-1)).toBe(false);
    expect(surface.close).not.toHaveBeenCalled();
    expect(surface.watchTool).toHaveBeenCalledTimes(1);
    releaseArtifactEditorState(scope); // the tab closed
    expect(surface.close).toHaveBeenCalledTimes(1);
    expect(starts()).toEqual([]);
  });
});
