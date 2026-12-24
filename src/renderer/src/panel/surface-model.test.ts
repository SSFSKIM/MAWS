import { describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { EMPTY_STRIP, LAYOUT_DEFAULTS, NO_PROJECT, storedMain, type LayoutMain, type PanelSurfaces, type TabRef } from '@shared/ipc/schema/layout';
import { fakeClient } from '../../../../test/support/fake-client';
import { at, TEST_MACHINE } from '../../../../test/support/machine';
import { createLayoutStore } from '../stores/layout';
import { LAYOUT_WRITE_DELAY_MS, persistLayout } from '../stores/layout-persist';
import { surfaceSession, surfaceTabs } from './surface-model';

const A = at('app-a' as AppSessionId);
const files = { id: 'files-1', toolId: 'files', pinned: false };
const terminal = { id: 'terminal-1', toolId: 'terminal', pinned: false };
const browser = { id: 'browser-1', toolId: 'browser', pinned: false };

const B = at('app-b' as AppSessionId);
const doc: TabRef = { id: `artifact:${TEST_MACHINE}:doc`, kind: 'artifact', artifactId: 'doc', machine: TEST_MACHINE, pinned: false };
const session = (id: AppSessionId): TabRef => ({ id: `session:${id}`, kind: 'session', appSessionId: id, pinned: false });
const mainWith = (tabs: TabRef[], activeTabId: string): LayoutMain => storedMain({ ...EMPTY_STRIP, panes: [{ tabs, activeTabId }] });
async function restored(values: Record<string, unknown>, known: (id: AppSessionId) => boolean = () => true) {
  const fake = fakeClient({
    'layout.list': { keys: Object.keys(values) },
    'layout.get': ({ key }: { key: string }) => ({ value: values[key] ?? null }),
    'layout.commit': undefined,
  });
  const store = createLayoutStore();
  await store.getState().hydrate(fake.client, known);
  return { store, fake };
}

// What the writes so far left in `layout.json`, the last value of each key.
const written = (fake: { invoked(name: 'layout.commit'): unknown[] }): Record<string, unknown> =>
  Object.fromEntries((fake.invoked('layout.commit') as { entries: { key: string; value: unknown }[] }[]).flatMap(({ entries }) => entries.map(({ key, value }) => [key, value])));

describe('surface context and restore', () => {
  it('upgrades a saved single-tool layout by deriving its active id, preserving refs, pins, params and saved width', async () => {
    const pin = { ...terminal, pinned: true };
    const values = {
      'main.tabs': mainWith([session(A)], session(A).id),
      regions: { ...LAYOUT_DEFAULTS.regions, sidebar: { ...LAYOUT_DEFAULTS.regions.sidebar, width: 317 } },
      'panel.pinned': [pin],
      [`panel.${A}`]: { tabs: [files, browser], activeTabId: browser.id },
      'panelTools.params': { version: 1, params: { [browser.id]: { url: 'https://example.test' } } },
      'panelTools.activeNoSession': { version: 1, activeTabId: terminal.id },
    };
    const { store } = await restored(values);
    const state = store.getState();
    expect(surfaceTabs(state, A)).toEqual([browser]);
    expect(surfaceTabs(state, null)).toEqual([pin]);
    expect(state.panelSurfaces.stacks).toEqual({});
    expect(state.effectivePanelTabs(A)).toEqual([pin, files, browser]);
    expect(state.panelParams).toEqual({ [browser.id]: { url: 'https://example.test' } });
    expect(state.regions.sidebar.width).toBe(317);
  });

  it('ignores a stale context and stale stack ids, without resetting other stored scopes', async () => {
    const saved: PanelSurfaces = {
      version: 2,
      stacks: { [A]: ['gone', files.id], [B]: [browser.id], '@none': [] },
      pinnedTools: ['files', 'not-registered-yet'],
      contexts: { [NO_PROJECT]: 'gone' as AppSessionId },
    };
    const { store } = await restored({
      'main.tabs': mainWith([session(A), doc], doc.id),
      [`panel.${A}`]: { tabs: [files], activeTabId: files.id },
      'panelTools.surfaces': saved,
    }, (id) => id === A);
    expect(surfaceSession(store.getState())).toBe(A);
    expect(surfaceTabs(store.getState(), A)).toEqual([files]);
    expect(surfaceTabs(store.getState(), null)).toEqual([]);
    expect(store.getState().panelSurfaces).toEqual({ ...saved, contexts: {} }); // read once, for the space to show; written from it since
    // A known session with no tab in the strip is not its context either.
    const { store: other } = await restored({
      'main.tabs': mainWith([session(A), doc], doc.id),
      'panelTools.surfaces': { ...saved, contexts: { [NO_PROJECT]: B } },
    });
    expect(surfaceSession(other.getState())).toBe(A);
  });

  it('replays an early icon preference over saved preferences rather than replacing the saved surface state', async () => {
    const saved: PanelSurfaces = { version: 2, stacks: { [B]: [browser.id] }, pinnedTools: ['terminal'], contexts: { [NO_PROJECT]: B } };
    const fake = fakeClient({
      'layout.list': { keys: ['panelTools.surfaces'] },
      'layout.get': ({ key }: { key: string }) => ({ value: key === 'panelTools.surfaces' ? saved : null }),
      'layout.commit': undefined,
    });
    const store = createLayoutStore();
    const pending = store.getState().hydrate(fake.client, () => true);
    store.getState().toggleSurfacePin('files');
    await pending;
    const replayed = { ...saved, pinnedTools: ['terminal', 'files'], contexts: {} };
    expect(store.getState().panelSurfaces).toEqual(replayed);
    expect(written(fake)['panelTools.surfaces']).toEqual(replayed); // no tab was open, so no session's space is shown
  });

  it('writes and restores two groups in view, a hidden column, tool preferences and project context', async () => {
    vi.useFakeTimers();
    let stop: (() => void) | undefined;
    try {
      const { store, fake } = await restored({});
      stop = persistLayout(fake.client, store);
      const s = () => store.getState();
      s().openSession(A);
      s().setPanelTabs(A, { tabs: [files, terminal, browser], activeTabId: files.id });
      s().showSurfaceTab(A, files.id);
      s().moveSurfaceTab(A, terminal.id, 'lower');
      s().toggleSurfacePin('browser');
      s().hideSurfaces(null);
      await vi.advanceTimersByTimeAsync(LAYOUT_WRITE_DELAY_MS);
      const values = written(fake);
      expect(values['panelTools.surfaces']).toEqual({
        version: 2, stacks: { [A]: [files.id, terminal.id], '@none': [] }, pinnedTools: ['browser'], contexts: { [NO_PROJECT]: A },
      });
      const { store: again } = await restored(Object.fromEntries(Object.entries(values).filter(([, value]) => value !== null)));
      expect(surfaceSession(again.getState())).toBe(A);
      expect(surfaceTabs(again.getState(), A)).toEqual([files, terminal]);
      expect(again.getState().panelSurfaces).toEqual(s().panelSurfaces);
    } finally {
      stop?.();
      vi.useRealTimers();
    }
  });
});
