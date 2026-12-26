// What keeps a file's entry (session tabs, 2026-12-22, Binding 1; UX wave U6b-1's sequence 11 before it): a tab of some
// space, wherever it stands, and past the 20-entry cap its view, which a move between places never takes down.
import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { useLayout } from '../../../stores/layout';
import { installDisk } from '../../../test-support/code-disk';
import { A, resetPanelStores } from '../../../test-support/panel';
import { placeOfTab } from '../../../stores/spaces';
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

describe('a file whose tab moves between the main area and the right sidebar', () => {
  const place = (i: number) => placeOfTab(useLayout.getState(), A, KEY(i));

  it('is passed over by the cap while it is in view, moves included, after which the cap takes it like any other', () => {
    act(() => useLayout.getState().openTab({ kind: 'file', path: path(0), line: null, appSessionId: A, machine: TEST_MACHINE }));
    const off = useViewer.getState().mount(KEY(0), { appSessionId: A, path: path(0), line: null });
    const incarnation = useViewer.getState().entries.get(KEY(0))!.epoch;
    for (let i = 1; i <= VIEWER_ENTRIES_MAX; i++) shown(i); // one past the cap, f0 the least recently used
    act(() => void useLayout.getState().moveTo(KEY(0), { place: 'side' }));
    expect(place(0)).toBe('side');
    act(() => useViewer.getState().prune());
    act(() => void useLayout.getState().moveTo(KEY(0), { place: 'main' }));
    expect(place(0)).toBe('main');
    shown(VIEWER_ENTRIES_MAX + 1);
    expect([has(0), has(1)]).toEqual([true, false]);
    expect(useViewer.getState().entries.get(KEY(0))!.epoch, 'the same entry, read once').toBe(incarnation);
    act(off); // out of view
    for (let i = 2; i <= VIEWER_ENTRIES_MAX + 1; i++) shown(i); // f0 the least recently used
    act(() => useViewer.getState().prune());
    expect(has(0)).toBe(false);
  });
});

// RW4: access to the session was taken away
it('forgets what it read of a session’s files, a read on its way included, and keeps a document with unsaved edits', async () => {
  const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
  for (const i of [0, 1]) shown(i);
  await settle();
  const text = (i: number) => useViewer.getState().entries.get(KEY(i))!.text;
  expect([text(0), text(1)]).toEqual(['0\n', '1\n']);
  act(() => useViewer.getState().setDirty(KEY(1), true));
  shown(2); // its read is on its way
  act(() => useViewer.getState().forget((id) => id === A, 'mini no longer lets you open this session'));
  await settle();
  expect([text(0), text(1), text(2)]).toEqual(['', '1\n', '']);
  expect(useViewer.getState().entries.get(KEY(1))).toMatchObject({ dirty: true, error: 'mini no longer lets you open this session' });
  act(() => useViewer.getState().forget((id) => id === A, '', true)); // another member signed in: the edits are not theirs
  expect(useViewer.getState().entries.get(KEY(1))).toMatchObject({ dirty: false, text: '' });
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

  // perf-under-load M7, group C fix (board 951; sweep#3): a change heard while the tab is hidden (another holder, the
  // Files tree, still watches the folder) is read when the tab is shown again, not while nobody sees it
  it('reads a change heard while hidden only when shown again', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    open();
    await settle();
    const tree = useFiles.getState().watch(A, '/r', 'files'); // the tree keeps the folder watched
    const shown = useViewer.getState().hide(KEY(0));
    disk.files[path(0)] = 'changed\n';
    const reads = disk.callsOf('files.read').length;
    act(() => useViewer.getState().applyChanged({ appSessionId: A, path: path(0), kind: 'changed' } as never));
    await settle();
    expect(disk.callsOf('files.read'), 'hidden: nothing read').toHaveLength(reads);
    act(shown);
    await settle();
    expect(disk.callsOf('files.read')).toHaveLength(reads + 1);
    expect(text()).toBe('changed\n');
    tree.release();
  });

  // scalpel-2#5: a read sent before the watch went may carry the bytes from before the gap
  it('reads again after the watch answers when shown, though a read sent before the gap is still out', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    open();
    await settle();
    const slow = disk.hold('files.read');
    act(() => useViewer.getState().applyChanged({ appSessionId: A, path: path(0), kind: 'changed' } as never)); // a read now, answered late
    await settle();
    const shown = useViewer.getState().hide(KEY(0));
    await act(async () => void (await vi.advanceTimersByTimeAsync(WATCH_GRACE_MS)));
    expect(disk.callsOf('files.unwatch')).toEqual([expect.objectContaining({ path: '/r' })]);
    disk.files[path(0)] = 'changed\n'; // unheard
    act(shown);
    await settle();
    slow.release(); // the old read lands its old bytes
    await settle();
    expect(text()).toBe('changed\n');
  });

  // scalpel-4#2: hidden and shown again while the new watch installs: the same watch, and the read it owes still made
  it('still reads once after a gap when hidden and shown again before the new watch answers', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    open();
    await settle();
    const first = useViewer.getState().hide(KEY(0));
    await act(async () => void (await vi.advanceTimersByTimeAsync(WATCH_GRACE_MS)));
    disk.files[path(0)] = 'changed\n'; // unheard
    const installing = disk.hold('files.watch');
    act(first); // shown: a new watch, which has not answered yet
    const second = useViewer.getState().hide(KEY(0)); // hidden again at once
    act(second); // and shown, the same watch taken again
    await settle();
    installing.release();
    await settle();
    expect(text()).toBe('changed\n');
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 1 });
  });

  // Landing 2 confirming review (board 951): a hide and show inside the grace takes another handle of the same watch.
  // A read waiting on the handle given back carries on with the new one: a fresh tab's first read, and the read an
  // invalidated folder owes once its watch is installed again.
  it('reads a fresh tab once its first watch answers, though it was hidden and shown again meanwhile', async () => {
    const installing = installDisk({ [path(0)]: '0\n' }).hold('files.watch');
    open();
    const shown = useViewer.getState().hide(KEY(0));
    act(shown); // shown again inside the grace: the same watch
    installing.release();
    await settle();
    expect(useViewer.getState().entries.get(KEY(0))?.status).toBe('ready');
    expect(text()).toBe('0\n');
  });

  it('reads an invalidated folder’s file once its watch is installed again, though the tab was hidden and shown again meanwhile', async () => {
    const disk = installDisk({ [path(0)]: '0\n' });
    open();
    await settle();
    expect(text()).toBe('0\n');
    disk.files[path(0)] = 'changed\n';
    const reinstalling = disk.hold('files.watch');
    const invalidated = { appSessionId: A, path: '/r', kind: 'invalidated' } as never;
    act(() => {
      useFiles.getState().applyChanged(invalidated); // main dropped the watch: the store installs it again
      useViewer.getState().applyChanged(invalidated);
    });
    const shown = useViewer.getState().hide(KEY(0));
    act(shown); // inside the grace: the same watch
    reinstalling.release();
    await settle();
    expect(text()).toBe('changed\n');
  });

  // scalpel-4#3: a line update mounts the view again while it is still hidden
  it('takes no watch back when mounted again while hidden', async () => {
    installDisk({ [path(0)]: '0\n' });
    const off = open();
    await settle();
    const shown = useViewer.getState().hide(KEY(0));
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 0 });
    act(off); // the line changed: the view unmounts and mounts again, its hide still standing
    const again = useViewer.getState().mount(KEY(0), { appSessionId: A, path: path(0), line: 3 });
    await settle();
    expect(useFiles.getState().holds(), 'hidden: no watch').toMatchObject({ viewer: 0 });
    act(shown);
    await settle();
    expect(useFiles.getState().holds()).toMatchObject({ viewer: 1 });
    act(again);
  });
});
