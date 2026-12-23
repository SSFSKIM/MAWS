import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MawsBridge } from '@shared/ipc/schema';
import { SIDEBAR_VIEW_DEFAULT, type SidebarView } from '@shared/ipc/schema/layout';
import { fakeClient } from '../../../../test/support/fake-client';
import { createSidebarViewStore, VIEW_KEY, VIEW_WRITE_DELAY_MS } from './view';

const left: SidebarView = { version: 1, view: 'projects', open: ['attention', 'working'], project: 'remote:github.com/a/orchard', inProject: ['snoozed'] };
const start = (value: unknown) => {
  const fake = fakeClient({ 'layout.get': { value }, 'layout.set': undefined });
  return { fake, store: createSidebarViewStore(fake.client as unknown as MawsBridge) };
};
const written = async (fake: ReturnType<typeof fakeClient>) => {
  await vi.advanceTimersByTimeAsync(VIEW_WRITE_DELAY_MS);
  return fake.invoked('layout.set');
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('how the sidebar was left', () => {
  it('opens on Attention with Needs attention alone open where nothing is stored', async () => {
    const { fake, store } = start(null);
    await store.getState().load();
    expect(store.getState().state).toEqual({ version: 1, view: 'attention', open: ['attention'], project: null, inProject: [] });
    expect(await written(fake)).toEqual([]);
  });

  it('comes back as it was left', async () => {
    const { store } = start(left);
    await store.getState().load();
    expect(store.getState().state).toEqual(left);
  });

  it.each([['another version', { ...left, version: 2 }], ['a list it does not know', { ...left, open: ['later'] }], ['no object', 'projects']])('reads %s as the default', async (_, value) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { store } = start(value);
    await store.getState().load();
    expect(store.getState().state).toEqual(SIDEBAR_VIEW_DEFAULT);
  });

  it('writes the whole state once for several changes, under its own key', async () => {
    const { fake, store } = start(null);
    await store.getState().load();
    store.getState().show('projects');
    store.getState().openProject('p1');
    store.getState().foldInProject('completed', true);
    expect(await written(fake)).toEqual([{ key: VIEW_KEY, value: { version: 1, view: 'projects', open: ['attention'], project: 'p1', inProject: ['completed'] } }]);
  });

  it('closes a project’s lists with it: the next one opens with its own closed', async () => {
    const { store } = start(left);
    await store.getState().load();
    store.getState().openProject('p2');
    expect(store.getState().state).toMatchObject({ project: 'p2', inProject: [] });
    store.getState().openProject(null);
    expect(store.getState().state.project).toBeNull();
  });

  it('makes a change from before the read again over what was stored', async () => {
    const { fake, store } = start(left);
    store.getState().fold('working', false);
    store.getState().fold('completed', true);
    expect(store.getState().state.open).toEqual(['attention', 'completed']);
    await store.getState().load();
    expect(store.getState().state).toEqual({ ...left, open: ['attention', 'completed'] });
    expect(await written(fake)).toHaveLength(1);
  });
});
