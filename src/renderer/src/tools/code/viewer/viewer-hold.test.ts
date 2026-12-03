// The viewer's hold on a key in transfer (UX wave U6b-1, docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-
// chat.md, Decision 20b; sequence 11): a held key is out of the 20-entry cap until it is next mounted, or until no tab
// holds it; after either, a prune treats it like any other key.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { useLayout } from '../../../stores/layout';
import { installDisk } from '../../../test-support/code-disk';
import { A, resetPanelStores } from '../../../test-support/panel';
import { useFiles, WATCH_GRACE_MS } from '../files/store';
import { useViewer, VIEWER_ENTRIES_MAX } from './viewer-store';

const path = (i: number) => `/r/f${i}.ts`;
const KEY = (i: number) => `file:${TEST_MACHINE}:${path(i)}`;
const has = (i: number) => useViewer.getState().entries.has(KEY(i));

beforeEach(() => {
  resetPanelStores();
  useViewer.getState().reset();
  useFiles.getState().reset();
  installDisk(Object.fromEntries(Array.from({ length: VIEWER_ENTRIES_MAX + 2 }, (_, i) => [path(i), `${i}\n`])));
});
afterEach(() => useViewer.getState().reset());

// The file in a main tab not in front, mounted once and unmounted: a clean entry the cap may take, the newest used.
function shown(i: number): void {
  act(() => useLayout.getState().openTab({ kind: 'file', path: path(i), line: null, appSessionId: A, machine: TEST_MACHINE }, { activate: false }));
  const off = useViewer.getState().mount(KEY(i), { appSessionId: A, path: path(i), line: null });
  act(off);
}

describe('a held key', () => {
  it('is passed over by the cap until its next mount, after which the cap takes it like any other', () => {
    for (let i = 0; i < VIEWER_ENTRIES_MAX; i++) shown(i); // f0 the least recently used
    act(() => useViewer.getState().holdKey(KEY(0)));
    shown(VIEWER_ENTRIES_MAX); // one past the cap: the least recently used entry not held goes
    expect([has(0), has(1)]).toEqual([true, false]);
    shown(0); // its next mount ends the hold
    for (let i = 2; i <= VIEWER_ENTRIES_MAX; i++) shown(i); // f0 the least recently used again
    shown(VIEWER_ENTRIES_MAX + 1);
    expect(has(0)).toBe(false);
  });

  it('whose destination never mounts ends its hold when no tab holds the key', () => {
    for (let i = 0; i < 3; i++) shown(i);
    act(() => useViewer.getState().holdKey(KEY(0)));
    act(() => useLayout.getState().closeTab(KEY(0), { remember: false }));
    expect(has(0)).toBe(false);
    expect([has(1), has(2)]).toEqual([true, true]);
  });
});

// perf-under-load M7 (board 951; the spec's Design §6): a file tab's watch follows what is shown. A tab not shown gives
// its folder's watch back, which goes after the Files tree's grace; shown again, it watches the folder and reads its file
// once, since a change made meanwhile was not heard. Shown again within the grace, nothing was missed and nothing is read.
describe('a file tab not shown', () => {
  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  const text = () => useViewer.getState().entries.get(KEY(0))?.text;
  function open() {
    act(() => useLayout.getState().openTab({ kind: 'file', path: path(0), line: null, appSessionId: A, machine: TEST_MACHINE }, { activate: false }));
    return useViewer.getState().mount(KEY(0), { appSessionId: A, path: path(0), line: null });
  }
  beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }));
  afterEach(() => vi.useRealTimers());

  it('holds no directory after the grace, and reads its file once when shown again', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    const off = open();
    await settle();
    expect(text()).toBe('0\n');
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 1 });
    act(off);
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 0 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(WATCH_GRACE_MS)));
    expect(disk.callsOf('files.unwatch')).toEqual([expect.objectContaining({ path: '/r' })]);
    disk.files[path(0)] = 'changed\n'; // unheard: nothing watches the folder
    const reads = disk.callsOf('files.read').length;
    const calls = disk.calls.length;
    act(() => void useViewer.getState().mount(KEY(0), { appSessionId: A, path: path(0), line: null }));
    await settle();
    expect(disk.calls.slice(calls).map((call) => call.name)).toEqual(['files.watch', 'files.read']); // the watch first, then the read
    expect(disk.callsOf('files.read')).toHaveLength(reads + 1);
    expect(text()).toBe('changed\n');
  });

  it('kept mounted but not shown (`hide`), gives its watch back, and reads once when shown again after the grace', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    open();
    await settle();
    const shown = useViewer.getState().hide(KEY(0));
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 0 });
    await act(async () => void (await vi.advanceTimersByTimeAsync(WATCH_GRACE_MS)));
    expect(disk.callsOf('files.unwatch')).toEqual([expect.objectContaining({ path: '/r' })]);
    disk.files[path(0)] = 'changed\n';
    const calls = disk.calls.length;
    act(shown);
    await settle();
    expect(disk.calls.slice(calls).map((call) => call.name)).toEqual(['files.watch', 'files.read']);
    expect(text()).toBe('changed\n');
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 1 });
  });

  // review round 1 (finding 1): the folder watched again by someone else first, a change made while nobody watched it
  // still has to be read, though the tab's own watch starts nothing
  it('reads once when shown again after another holder watched the folder again first', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    const off = open();
    await settle();
    act(off);
    await act(async () => void (await vi.advanceTimersByTimeAsync(WATCH_GRACE_MS)));
    expect(disk.callsOf('files.unwatch')).toEqual([expect.objectContaining({ path: '/r' })]);
    disk.files[path(0)] = 'changed\n'; // unheard: nothing watches the folder
    const tree = useFiles.getState().watch(A, '/r', 'files'); // the Files tree watches it again first
    await settle();
    act(() => void useViewer.getState().mount(KEY(0), { appSessionId: A, path: path(0), line: null }));
    await settle();
    expect(text()).toBe('changed\n');
    tree.release();
  });

  it('shown again within the grace, reads nothing and keeps the watch', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    act(open());
    await settle();
    const calls = disk.calls.length;
    act(() => void useViewer.getState().mount(KEY(0), { appSessionId: A, path: path(0), line: null }));
    await act(async () => void (await vi.advanceTimersByTimeAsync(WATCH_GRACE_MS)));
    expect(disk.calls.slice(calls).map((call) => call.name)).toEqual([]);
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 1 });
  });
});
