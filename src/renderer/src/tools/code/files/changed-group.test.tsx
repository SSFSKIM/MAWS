// UX wave U6b-3a (docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3a-what-changed.md, M2; acceptance B1 to B5 in unit
// tests; sequences S2 to S5): the Files tab's Changed group, the marks in its tree and the dimmed entries, over C8a's
// host with main as a fake bridge that answers `git.watch` with a status a test sets. Every name is invented.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilesEntry } from '@shared/ipc/schema/files';
import type { GitFileStatus, GitStatus } from '@shared/ipc/schema/git';
import type { SessionRecord } from '@shared/graph/session';
import { record } from '../../../../../../test/support/builders';
import { ShownProvider } from '../../../app/shown'; // perf-under-load M7
import { connectCodeEvents, connectPanelEvents } from '../../../ipc/events';
import { machineFor } from '../../../ipc/machine';
import { panelHost, registerPanelTool } from '../../../panel/host';
import { useGit } from '../../../stores/git';
import { useLayout } from '../../../stores/layout';
import { currentSet } from '../../../stores/layout-model';
import { useSessions } from '../../../stores/sessions';
import { deferred, fail, installFakeMain, ok as answer } from '../../../test-support/code';
import { A, B, panelOf, resetPanelStores, TestHost } from '../../../test-support/panel';
import { installResizeObserver } from '../../../test-support/resize';
import { REVIEW_COPY } from '../copy';
import { resetKeptOpens } from '../open-file';
import { useViewer } from '../viewer/viewer-store';
import { filesTool, FILES_ROW_HEIGHT } from './FilesTool';
import { measureWith } from './path-cut';
import { useFiles } from './store';
import { resetTreeState, treeOf, useTreeState } from './tree-state';
import { accessibleDescription } from '../../../test-support/accessible-text';

// A row's tip (board ticket 815), as keyboard focus opens it; the focus given back after
async function tipOf(row: HTMLElement): Promise<string> {
  act(() => row.focus());
  const tip = (await screen.findByRole('tooltip')).textContent ?? '';
  act(() => row.blur());
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  return tip;
}

const flush = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

const dir = (path: string, more: Partial<FilesEntry> = {}): FilesEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'dir', size: 0, mtimeMs: 0, target: null, ...more });
const file = (path: string, more: Partial<FilesEntry> = {}): FilesEntry => ({ ...dir(path), kind: 'file', size: 10, ...more });

type Entry = Pick<GitFileStatus, 'path'> & Partial<GitFileStatus>;
const entry = (path: string, xy: string, more: Partial<GitFileStatus> = {}): Entry =>
  xy === '??' ? { path, index: '?', worktree: '?', untracked: true, ...more } : { path, index: xy[0], worktree: xy[1], untracked: false, ...more };
function statusOf(files: readonly Entry[], repoRoot = '/r', checkedAt = '2026-11-17T10:00:00.000Z'): GitStatus {
  return {
    repoRoot,
    gitDir: `${repoRoot}/.git`,
    commonDir: `${repoRoot}/.git`,
    isWorktree: false,
    branch: 'main',
    head: 'c0ffee',
    upstream: null,
    remoteUrl: null,
    ahead: 0,
    behind: 0,
    dirty: files.length > 0,
    files: files.map((f) => ({ oldPath: null, index: '.', worktree: '.', untracked: false, ...f })),
    stashCount: 0,
    checkedAt,
  };
}

// The repository of B1: a modified, an added, an untracked, a deleted, a renamed and a conflicted file and an untracked
// folder; two ignored entries beside a plain one.
const TREE: Record<string, FilesEntry[] | string> = {
  '': [dir('/r')],
  '/r': [dir('/r/node_modules', { ignored: true }), dir('/r/notes'), dir('/r/src'), file('/r/README.md'), file('/r/debug.log', { ignored: true })],
  '/r/src': [file('/r/src/cart.ts'), file('/r/src/fresh.ts'), file('/r/src/merge.ts'), file('/r/src/port.ts'), file('/r/src/rates.ts')],
  '/r/notes': [file('/r/notes/idea.md')],
  '/r/node_modules': [],
};
const SEVEN = [
  entry('src/cart.ts', '.M'),
  entry('src/rates.ts', 'A.'),
  entry('src/port.ts', 'R.', { oldPath: 'src/harbor-port.ts' }),
  entry('src/old.ts', '.D'),
  entry('src/merge.ts', 'UU'),
  entry('src/fresh.ts', '??'),
  entry('notes/', '??'),
];

// Main as Files and the git store read it. `lists` and `watches` hold a gate per path a test wants to hold open.
function changedMain(tree: Record<string, FilesEntry[] | string>, statuses: Record<string, GitStatus | string>) {
  const lists = new Map<string, Promise<void>>();
  const watches = new Map<string, Promise<void>>();
  const main = installFakeMain(async (name, input) => {
    if (name === 'layout.get') return answer({ value: null });
    if (name === 'layout.set' || name === 'git.unwatch' || name === 'files.watch' || name === 'files.unwatch') return answer();
    if (name === 'git.diff') return answer({ patch: '', files: [] });
    if (name === 'fs.workflows') return answer({ runs: [] });
    if (name === 'git.watch') {
      const directory = input.directory as string;
      await watches.get(directory);
      const found = statuses[directory];
      if (found === undefined) return fail('not a git repository');
      return typeof found === 'string' ? fail(found) : answer(found);
    }
    if (name === 'files.list') {
      const path = (input.path as string | undefined) ?? '';
      await lists.get(path);
      const found = tree[path];
      if (found === undefined) return fail(`not found: ${path}`);
      return typeof found === 'string' ? fail(found) : answer({ root: path === '' ? null : '/r', path, entries: found, truncated: false });
    }
    if (name === 'files.read') {
      const content = `// ${String(input.path)}\n`;
      return answer({ encoding: 'utf8', content, bytes: content.length, offset: 0, length: content.length, truncated: false, mime: 'text/plain', hash: null, utf8: null });
    }
    return fail(`unexpected ${name}`);
  });
  const hold = (gates: Map<string, Promise<void>>, path: string) => {
    const gate = deferred<void>();
    gates.set(path, gate.promise);
    return () => {
      gates.delete(path);
      gate.resolve();
    };
  };
  return {
    ...main,
    holdList: (path: string) => hold(lists, path),
    holdWatch: (directory: string) => hold(watches, directory),
    listed: (path: string | undefined) => main.callsOf('files.list').filter((input) => input.path === path).length,
  };
}

// happy-dom has no layout: give the tree's scroller a viewport of 600 px so the virtualiser mounts rows.
const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get(this: HTMLElement) {
      return this.hasAttribute('data-files-scroller') ? 600 : 0;
    },
  });
});
afterAll(() => Object.defineProperty(HTMLElement.prototype, 'offsetHeight', offsetHeight));

const heading = () => document.querySelector<HTMLElement>('[data-files-changed]');
const changedPaths = () => [...document.querySelectorAll<HTMLElement>('[data-changed-row]')].map((row) => row.getAttribute('data-path'));
const changedRow = (path: string) => document.querySelector<HTMLElement>(`[data-changed-row][data-path="${path}"]`);
const treeRow = (path: string) => document.querySelector<HTMLElement>(`[role="treeitem"][data-kind][data-path="${path}"]`);
const scroller = () => document.querySelector<HTMLElement>('[data-files-scroller]')!;
const filesTab = () => document.querySelector<HTMLElement>('[data-files-tab]')!;
const fileTabs = () => currentSet(useLayout.getState().main).panes.flatMap((pane) => pane.tabs).filter((tab) => tab.kind === 'file');
// The path of the row whose box holds the scroller's offset: the first row in view.
const firstInView = () => {
  const top = Math.floor(scroller().scrollTop / FILES_ROW_HEIGHT) * FILES_ROW_HEIGHT;
  const box = [...scroller().querySelectorAll<HTMLElement>('[role="tree"] > div')].find((element) => element.style.top === `${top}px`);
  return box?.querySelector('[role="treeitem"]')?.getAttribute('data-path') ?? null;
};
// The status's count as the git store holds it: the heading is not drawn while the list is scrolled past it.
const heldCount = () => [...useGit.getState().entries.values()].find((held) => held.status !== null)?.status?.files.length ?? null;
// happy-dom does not clamp a scroller's offset to its content. The browser does, also when the content shrinks under it
// (the task review's first finding): this scroller reads and writes its offset within 0 and the content's height less
// the 600 px viewport the suite gives it, the content's height being the tree's own (`[role="tree"]`'s style height).
const clampScroller = () => {
  const el = scroller();
  let offset = el.scrollTop;
  const max = () => Math.max(0, Number.parseFloat(el.querySelector<HTMLElement>('[role="tree"]')!.style.height) - 600);
  Object.defineProperty(el, 'scrollTop', {
    configurable: true,
    get: () => (offset = Math.min(offset, max())),
    set: (value: number) => void (offset = Math.max(0, Math.min(value, max()))),
  });
};
const scrollTo = (top: number) => {
  scroller().scrollTop = top;
  fireEvent.scroll(scroller());
};

describe('the Changed group (U6b-3a)', () => {
  const offs: (() => void)[] = [];
  let reviews: unknown[];

  const setRecord = (over: Partial<SessionRecord> = {}) =>
    act(() => useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/r', ...over })) })));
  const openTree = async () => {
    render(<TestHost />);
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    await waitFor(() => expect(treeRow('/r')).not.toBeNull());
  };
  const expand = async (path: string) => {
    fireEvent.click(treeRow(path)!);
    await waitFor(() => expect(treeRow(path)!.getAttribute('aria-expanded')).toBe('true'));
    await flush();
  };
  const changed = (main: { emit: ReturnType<typeof installFakeMain>['emit'] }, status: GitStatus) =>
    act(() => main.emit('git.changed', { repoRoot: status.repoRoot, status, reason: 'worktree' }));

  beforeEach(() => {
    resetPanelStores();
    resetKeptOpens();
    resetTreeState();
    useFiles.getState().reset();
    useViewer.getState().reset();
    reviews = [];
    const add = panelHost.addTool.bind(panelHost);
    vi.spyOn(panelHost, 'addTool').mockImplementation(((toolId: string, options: unknown) => {
      if (toolId !== 'review') return add(toolId, options as never);
      reviews.push(options);
      return 'review-tab';
    }) as typeof panelHost.addTool);
    setRecord();
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    measureWith(null);
  });
  const connect = () => offs.push(connectCodeEvents(), connectPanelEvents(), registerPanelTool(filesTool));

  it('a click opens what each kind of row says: a folder in the tree, Review at a deleted file, a file beside the chat, ⌘ a main tab', async () => {
    changedMain(TREE, { '/r': statusOf(SEVEN) });
    connect();
    await openTree();
    await waitFor(() => expect(heading()).not.toBeNull());
    fireEvent.click(changedRow('/r/notes')!);
    await waitFor(() => expect(treeRow('/r/notes')!.getAttribute('aria-expanded')).toBe('true'));
    expect(treeRow('/r/notes')!.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(changedRow('/r/src/old.ts')!);
    expect(reviews).toEqual([{ appSessionId: A, params: { scope: 'uncommitted', path: 'src/old.ts' } }]);
    expect(filesTab().getAttribute('data-file')).toBe(''); // no file's tab for a file that is not on disk
    fireEvent.click(changedRow('/r/src/rates.ts')!, { metaKey: true });
    await waitFor(() => expect(fileTabs().map((tab) => tab.kind === 'file' && tab.path)).toEqual(['/r/src/rates.ts']));
    expect(filesTab().getAttribute('data-file')).toBe(''); // ⌘: a main tab, the tree's tab as it was
    fireEvent.click(changedRow('/r/src/cart.ts')!);
    await waitFor(() => expect(filesTab().getAttribute('data-file')).toBe('/r/src/cart.ts'));
    expect(useLayout.getState().panelParams[panelOf(A)!.tabs[0].id]).toEqual({ file: '/r/src/cart.ts', line: null, preview: true });
    expect(reviews).toHaveLength(1);
  });

  // The panel's scalpel 3, first finding: a staged rename whose new path the working tree has lost (`git mv`, then the
  // new file deleted) is RD at the new path, and `git diff HEAD`, Review's list, lists only its source, as deleted
  it('opens Review at a renamed file’s source when the working tree has lost the new path, as git diff HEAD lists it', async () => {
    changedMain(TREE, { '/r': statusOf([entry('src/berth.ts', 'RD', { oldPath: 'src/dock.ts' }), entry('src/cart.ts', '.M')]) });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('2'));
    expect(changedRow('/r/src/berth.ts')!.getAttribute('data-letter')).toBe('D');
    fireEvent.click(changedRow('/r/src/berth.ts')!);
    expect(reviews).toEqual([{ appSessionId: A, params: { scope: 'uncommitted', path: 'src/dock.ts' } }]);
    expect(filesTab().getAttribute('data-file')).toBe('');
  });

  // The ruling on the panel's sweep 1 and scalpel 3's second finding: the viewer refuses a path whose last part is a link,
  // and a conflicted file the work tree has lost has nothing to open. (A) the status says so for a tracked path; (B) for
  // an untracked link, the folder's listing the store holds says so.
  it('opens Review and no viewer for a tracked link, a conflict deleted from the work tree and an untracked link whose folder is listed; a file beside them opens its tab', async () => {
    // the tracked link in a folder the tree has not listed, so the status alone can say it is one
    const linked = { ...TREE, '/r/src': [file('/r/src/cart.ts'), file('/r/src/fresh.ts'), file('/r/src/merge.ts'), { ...file('/r/src/latest.ts'), kind: 'symlink' as const, target: 'cart.ts' }] };
    changedMain(linked, {
      '/r': statusOf([entry('notes/today.md', '.M', { worktreeKind: 'link' }), entry('src/merge.ts', 'UU', { worktreeKind: 'none' }), entry('src/latest.ts', '??'), entry('src/fresh.ts', '??')]),
    });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('4'));
    await expand('/r/src'); // the folder's listing, which says latest.ts is a link
    expect(useFiles.getState().listing(A, '/r/notes')).toBeUndefined();
    for (const path of ['/r/notes/today.md', '/r/src/merge.ts', '/r/src/latest.ts']) fireEvent.click(changedRow(path)!);
    expect(reviews).toEqual(['notes/today.md', 'src/merge.ts', 'src/latest.ts'].map((path) => ({ appSessionId: A, params: { scope: 'uncommitted', path } })));
    await flush();
    expect(filesTab().getAttribute('data-file')).toBe(''); // no viewer onto a refusal
    fireEvent.click(changedRow('/r/src/fresh.ts')!); // the control: an untracked file in the same listed folder
    await waitFor(() => expect(filesTab().getAttribute('data-file')).toBe('/r/src/fresh.ts'));
    expect(reviews).toHaveLength(3);
  });

  it('a row outside the session’s folders opens Review at its entry, a file and a folder alike; the file inside opens its tab', async () => {
    setRecord({ directory: '/coast/harbor' });
    changedMain(
      { '': [dir('/coast/harbor')], '/coast/harbor': [dir('/coast/harbor/src')], '/coast/harbor/src': [file('/coast/harbor/src/gauge.ts')] },
      { '/coast/harbor': statusOf([entry('lighthouse/beacon.ts', '.M'), entry('harbor/src/gauge.ts', '.M'), entry('lighthouse/charts/', '??')], '/coast') },
    );
    connect();
    render(<TestHost />);
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('3'));
    expect(changedPaths()).toEqual(['/coast/harbor/src/gauge.ts', '/coast/lighthouse/beacon.ts', '/coast/lighthouse/charts']);
    const outside = (path: string) => changedRow(path)!.hasAttribute('data-outside');
    expect(changedPaths().map((path) => outside(path!))).toEqual([false, true, true]);
    expect(accessibleDescription(changedRow('/coast/lighthouse/beacon.ts')!)).toBe('lighthouse/beacon.ts · Outside the folders this session works in'); // board ticket 815
    expect((await tipOf(changedRow('/coast/harbor/src/gauge.ts')!)).startsWith('src/gauge.ts')).toBe(true); // from the working folder
    expect(changedRow('/coast/harbor/src/gauge.ts')!.textContent).toContain('src/');
    expect(changedRow('/coast/harbor/src/gauge.ts')!.textContent).not.toContain('harbor/');
    expect(changedRow('/coast/lighthouse/beacon.ts')!.textContent).toContain('lighthouse/'); // from the repository's root
    fireEvent.click(changedRow('/coast/lighthouse/beacon.ts')!);
    fireEvent.click(changedRow('/coast/lighthouse/charts')!);
    expect(reviews).toEqual([
      { appSessionId: A, params: { scope: 'uncommitted', path: 'lighthouse/beacon.ts' } },
      { appSessionId: A, params: { scope: 'uncommitted', path: 'lighthouse/charts/' } },
    ]);
    await flush();
    expect(filesTab().getAttribute('data-file')).toBe(''); // no file's tab, no viewer onto a refusal
    fireEvent.click(changedRow('/coast/harbor/src/gauge.ts')!); // the control: inside, the file's tab
    await waitFor(() => expect(filesTab().getAttribute('data-file')).toBe('/coast/harbor/src/gauge.ts'));
    expect(reviews).toHaveLength(2);
  });

  it('keeps the group drawn when a later read of the status fails (S2)', async () => {
    const statuses: Record<string, GitStatus | string> = { '/r': statusOf(SEVEN) };
    const main = changedMain(TREE, statuses);
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('7'));
    statuses['/r'] = 'the link to the machine dropped';
    const release = useGit.getState().watch(machineFor(A), '/r', B); // another surface's read, which fails
    await waitFor(() => expect(main.callsOf('git.watch')).toHaveLength(2));
    await flush();
    expect(heading()?.getAttribute('data-count')).toBe('7');
    expect(changedPaths()).toHaveLength(7);
    release();
  });

  it('keeps the first tree row in view where it was when the group grows, and leaves a list at its top where it is (S2)', async () => {
    const many = Array.from({ length: 60 }, (_, i) => file(`/r/src/f${String(i).padStart(2, '0')}.ts`));
    const main = changedMain({ ...TREE, '/r/src': many }, { '/r': statusOf([entry('src/f00.ts', '.M')]) });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('1'));
    await expand('/r/src');
    scrollTo(30 * FILES_ROW_HEIGHT + 5);
    const before = firstInView();
    expect(before).toMatch(/^\/r\/src\/f/); // a tree row
    changed(main, statusOf([entry('src/f00.ts', '.M'), entry('src/f01.ts', '.M'), entry('src/f02.ts', '.M'), entry('src/f03.ts', '.M')]));
    await waitFor(() => expect(heldCount()).toBe(4));
    fireEvent.scroll(scroller());
    expect(scroller().scrollTop).toBe(33 * FILES_ROW_HEIGHT + 5);
    expect(firstInView()).toBe(before);
    changed(main, statusOf([entry('src/f00.ts', '.M')])); // and back: the group loses three rows
    await waitFor(() => expect(heldCount()).toBe(1));
    fireEvent.scroll(scroller());
    expect(scroller().scrollTop).toBe(30 * FILES_ROW_HEIGHT + 5);
    expect(firstInView()).toBe(before);
    scrollTo(0); // at the list's top the group grows in view
    changed(main, statusOf([entry('src/f00.ts', '.M'), entry('src/f01.ts', '.M')]));
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('2'));
    expect(scroller().scrollTop).toBe(0);
  });

  // The task review's first finding: near the list's end a shrinking group lowers the most the offset can be, so the
  // browser has clamped it before the correction runs; the correction starts from the offset before the change.
  it('keeps the first tree row in view when the group shrinks with the list scrolled to its end, the offset clamped (S2)', async () => {
    const many = Array.from({ length: 60 }, (_, i) => file(`/r/src/f${String(i).padStart(2, '0')}.ts`));
    const three = [entry('src/f00.ts', '.M'), entry('src/f01.ts', '.M'), entry('src/f02.ts', '.M')];
    const main = changedMain({ ...TREE, '/r/src': many }, { '/r': statusOf(three) });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('3'));
    await expand('/r/src');
    clampScroller();
    scrollTo(100_000);
    const end = scroller().scrollTop;
    expect(end).toBe(70 * FILES_ROW_HEIGHT - 600); // four rows of the group, the root, three folders, sixty files, two files
    const before = firstInView();
    expect(before).toMatch(/^\/r\/src\/f/);
    changed(main, statusOf(three.slice(0, 1))); // the group loses two rows
    await waitFor(() => expect(heldCount()).toBe(1));
    fireEvent.scroll(scroller());
    expect(scroller().scrollTop).toBe(end - 2 * FILES_ROW_HEIGHT);
    expect(firstInView()).toBe(before);
  });

  // The re-review's finding: the browser moves the offset of a person's scroll before it delivers the scroll's event, so
  // a status that lands in between must be corrected from the offset the list really has before the change.
  it('keeps the first tree row in view when the group grows after a scroll whose event has not come yet (S2)', async () => {
    const many = Array.from({ length: 60 }, (_, i) => file(`/r/src/f${String(i).padStart(2, '0')}.ts`));
    const main = changedMain({ ...TREE, '/r/src': many }, { '/r': statusOf([entry('src/f00.ts', '.M')]) });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('1'));
    await expand('/r/src');
    scroller().scrollTop = 30 * FILES_ROW_HEIGHT + 5; // the person's scroll, its event not yet delivered
    changed(main, statusOf([entry('src/f00.ts', '.M'), entry('src/f01.ts', '.M'), entry('src/f02.ts', '.M')]));
    await waitFor(() => expect(heldCount()).toBe(3));
    expect(scroller().scrollTop).toBe(32 * FILES_ROW_HEIGHT + 5);
    fireEvent.scroll(scroller()); // only now: the list draws the rows at its offset
    const first = firstInView();
    expect(first).toMatch(/^\/r\/src\/f/);
    expect(first).toBe(`/r/src/f${String(30 - 6).padStart(2, '0')}.ts`); // the row that was first at the scroll: two of the group, the root, three folders above it
  });

  // The panel's scalpel 4, first finding (an accessibility regression): a group that grows above the row the keyboard is
  // in moves that row out of the drawn range before the offset is corrected; it must keep the keyboard
  it('keeps the keyboard on a focused tree row when a hundred Changed rows arrive above it, the row in view where it was (S2)', async () => {
    const many = Array.from({ length: 60 }, (_, i) => file(`/r/src/f${String(i).padStart(2, '0')}.ts`));
    const main = changedMain({ ...TREE, '/r/src': many }, { '/r': statusOf([entry('src/f00.ts', '.M')]) });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('1'));
    await expand('/r/src');
    scrollTo(30 * FILES_ROW_HEIGHT);
    const path = firstInView()!;
    expect(path).toMatch(/^\/r\/src\/f/); // a tree row
    act(() => treeRow(path)!.focus());
    expect(document.activeElement).toBe(treeRow(path)); // the control: the keyboard is in the row
    const hundred = Array.from({ length: 100 }, (_, i) => entry(`src/new${String(i).padStart(3, '0')}.ts`, '??'));
    changed(main, statusOf([entry('src/f00.ts', '.M'), ...hundred]));
    await waitFor(() => expect(heldCount()).toBe(101));
    fireEvent.scroll(scroller()); // the list draws the rows at its corrected offset
    expect(firstInView()).toBe(path);
    expect(document.activeElement).toBe(treeRow(path));
  });

  // Decision 14 (b), S3: the tree remembers the set of the last status it drew from
  describe('a status that changes what is ignored', () => {
    const TWO_ROOTS = { ...TREE, '': [dir('/r'), dir('/docs')], '/docs': [file('/docs/guide.md')] };
    const first = statusOf([entry('src/cart.ts', '.M')]);
    const moved = statusOf([entry('src/cart.ts', '.M'), entry('src/rates.ts', 'A.')]);
    beforeEach(() => setRecord({ additionalDirectories: ['/docs'] }));
    const ready = async (main: ReturnType<typeof changedMain>) => {
      await openTree();
      await expand('/r/src');
      fireEvent.click(treeRow('/docs')!);
      await waitFor(() => expect(main.listed('/docs')).toBe(1));
      await flush();
    };
    const counts = (main: ReturnType<typeof changedMain>) => ['/r', '/r/src', '/docs'].map((path) => main.listed(path));

    it('lists nothing again for a status that differs only in when it was read, nor for a same set rewritten', async () => {
      const main = changedMain(TWO_ROOTS, { '/r': first });
      connect();
      await ready(main);
      const before = counts(main);
      changed(main, statusOf([entry('src/cart.ts', '.M')], '/r', '2026-11-17T10:05:00.000Z'));
      changed(main, { ...first, ahead: 2 });
      await flush();
      expect(counts(main)).toEqual(before);
      changed(main, moved); // the control: a set that changed
      await flush();
      expect(counts(main)).toEqual([before[0] + 1, before[1] + 1, before[2]]);
    });

    // The panel's sweep, second finding: the listings are the session's, shared by every Files view of it
    it('lists each drawn directory again once when two Files views of the session see the same set change', async () => {
      const main = changedMain(TWO_ROOTS, { '/r': first });
      connect();
      render(
        <>
          <TestHost />
          <TestHost />
        </>,
      );
      act(() => void panelHost.addTool('files', { appSessionId: A }));
      await waitFor(() => expect(document.querySelectorAll('[role="treeitem"][data-kind][data-path="/r"]')).toHaveLength(2));
      await expand('/r/src');
      await waitFor(() => expect(document.querySelectorAll('[role="treeitem"][data-kind][data-path="/r/src/cart.ts"]')).toHaveLength(2));
      await flush();
      const before = counts(main);
      changed(main, moved);
      await flush();
      await flush();
      expect(counts(main)).toEqual([before[0] + 1, before[1] + 1, before[2]]);
    });
  });

  // S4: a folder opened in the tree from its Changed row is scrolled into view once its row exists
  describe('a folder opened in the tree', () => {
    const DEEP: Record<string, FilesEntry[] | string> = {
      '': [dir('/r')],
      '/r': [dir('/r/a'), file('/r/README.md')],
      '/r/a': [...Array.from({ length: 40 }, (_, i) => dir(`/r/a/c${String(i).padStart(2, '0')}`)), dir('/r/a/b')],
      '/r/a/b': [dir('/r/a/b/new'), file('/r/a/b/z.ts')],
      '/r/a/b/new': [file('/r/a/b/new/tide.md')],
    };
    const status = statusOf([entry('a/b/new/', '??')]);

    it('scrolls the folder into view when its row arrives two listings later, selected, and forgets the note', async () => {
      const main = changedMain(DEEP, { '/r': status });
      connect();
      await openTree();
      await waitFor(() => expect(heading()).not.toBeNull());
      const releaseA = main.holdList('/r/a');
      const releaseB = main.holdList('/r/a/b');
      fireEvent.click(changedRow('/r/a/b/new')!);
      expect(treeOf(useTreeState.getState(), A).reveal).toBe('/r/a/b/new');
      releaseA();
      await waitFor(() => expect(useFiles.getState().listing(A, '/r/a')?.status).toBe('ok')); // its row out of view, below
      await flush();
      expect(treeOf(useTreeState.getState(), A).reveal).toBe('/r/a/b/new'); // not there yet
      expect(scroller().scrollTop).toBe(0);
      releaseB();
      await waitFor(() => expect(treeOf(useTreeState.getState(), A).reveal).toBeNull());
      fireEvent.scroll(scroller());
      await waitFor(() => expect(treeRow('/r/a/b/new')).not.toBeNull());
      const top = Number.parseFloat(treeRow('/r/a/b/new')!.closest<HTMLElement>('[style*="top"]')!.style.top);
      expect(top).toBeGreaterThan(600); // out of the first view
      expect(top).toBeGreaterThanOrEqual(scroller().scrollTop);
      expect(top + FILES_ROW_HEIGHT).toBeLessThanOrEqual(scroller().scrollTop + 600);
      expect(treeRow('/r/a/b/new')!.getAttribute('aria-selected')).toBe('true');
      expect(treeRow('/r/a/b/new')!.getAttribute('aria-expanded')).toBe('true');
    });

    // The panel's scalpel 4, second finding: a folder on the way whose listing failed is asked again, as a tree row's
    // expansion asks it, so the folder opened from its Changed row can arrive
    it('asks again for a folder on the way whose listing failed, and the folder arrives selected', async () => {
      const tree: Record<string, FilesEntry[] | string> = { ...TREE, '/r/notes': 'could not read the folder', '/r/notes/drafts': [file('/r/notes/drafts/plan.md')] };
      const main = changedMain(tree, { '/r': statusOf([entry('notes/drafts/', '??')]) });
      connect();
      await openTree();
      await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('1'));
      await expand('/r/notes');
      expect(useFiles.getState().listing(A, '/r/notes')?.status).toBe('error');
      tree['/r/notes'] = [dir('/r/notes/drafts')];
      fireEvent.click(changedRow('/r/notes/drafts')!);
      await waitFor(() => expect(treeRow('/r/notes/drafts')?.getAttribute('aria-selected')).toBe('true'));
      expect(main.listed('/r/notes')).toBe(2);
    });

    it('drops the note when the person scrolls first, and the list stays where it is', async () => {
      const main = changedMain(DEEP, { '/r': status });
      connect();
      await openTree();
      await waitFor(() => expect(heading()).not.toBeNull());
      const releaseA = main.holdList('/r/a');
      fireEvent.click(changedRow('/r/a/b/new')!);
      fireEvent.wheel(scroller());
      expect(treeOf(useTreeState.getState(), A).reveal).toBeNull();
      releaseA();
      await waitFor(() => expect(useFiles.getState().listing(A, '/r/a/b/new')?.status).toBe('ok')); // its row exists, out of view
      await flush();
      expect(scroller().scrollTop).toBe(0);
      expect(treeRow('/r/a/b/new')).toBeNull();
    });
  });

  // perf-under-load M7, group C fix (board 951): Files hidden (the side column collapsed, a page over it) lists nothing,
  // whatever it hears, and lists every expanded folder it no longer holds a listing of when it is shown again
  describe('hidden', () => {
    const renderShown = (shown: boolean) => <ShownProvider shown={shown}><TestHost /></ShownProvider>;
    const ready = async (main: ReturnType<typeof changedMain>) => {
      const view = render(renderShown(true));
      act(() => void panelHost.addTool('files', { appSessionId: A }));
      await waitFor(() => expect(treeRow('/r')).not.toBeNull());
      await expand('/r/src');
      await waitFor(() => expect(main.listed('/r/src')).toBe(1));
      await flush();
      return view;
    };

    // Landing 2 confirming review (board 951): the tree asks nothing while it is hidden, whoever else holds its folders,
    // and catches up once when it is shown again
    it('lists nothing for a new status while hidden though a shown viewer holds the folder, and catches up when shown', async () => {
      const main = changedMain(TREE, { '/r': statusOf([entry('src/cart.ts', '.M')]) });
      connect();
      const cards = useGit.getState().watch(machineFor(A), '/r', A, 'cards', { diff: false });
      const viewer = useFiles.getState().watch(A, '/r/src', 'viewer'); // a file viewer, shown, holds the folder
      offs.push(() => cards(), () => viewer.release());
      const view = await ready(main);
      await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('1'));
      const before = ['/r', '/r/src'].map((path) => main.listed(path));
      view.rerender(renderShown(false));
      await flush();
      changed(main, statusOf([entry('src/cart.ts', '.M'), entry('src/rates.ts', 'A.')]));
      await flush();
      expect(['/r', '/r/src'].map((path) => main.listed(path)), 'hidden: nothing listed').toEqual(before);
      view.rerender(renderShown(true));
      await waitFor(() => expect(['/r', '/r/src'].map((path) => main.listed(path))).toEqual([before[0] + 1, before[1] + 1]));
      expect(treeRow('/r/src/cart.ts')).not.toBeNull();
    });

    it('lists the roots nothing while hidden when the session’s directories change, and once when shown again', async () => {
      const main = changedMain({ ...TREE, '': [dir('/r'), dir('/docs')], '/docs': [file('/docs/guide.md')] }, { '/r': statusOf([]) });
      connect();
      const view = await ready(main);
      const roots = main.listed(undefined);
      view.rerender(renderShown(false));
      await flush();
      setRecord({ additionalDirectories: ['/docs'] });
      await flush();
      expect(main.listed(undefined), 'hidden: the roots not listed').toBe(roots);
      view.rerender(renderShown(true));
      await waitFor(() => expect(treeRow('/docs')).not.toBeNull());
      expect(main.listed(undefined)).toBe(roots + 1);
      view.rerender(renderShown(false));
      view.rerender(renderShown(true));
      await flush();
      expect(main.listed(undefined), 'shown again with nothing changed: not listed again').toBe(roots + 1);
    });

    // scalpel-2#4: a folder invalidated in the grace is listed when it is shown again, drawn as it was until then
    it('lists an expanded folder again when shown, after its watch was dropped while hidden', async () => {
      const main = changedMain(TREE, { '/r': statusOf([]) });
      connect();
      const view = await ready(main);
      expect(treeRow('/r/src/cart.ts')).not.toBeNull();
      view.rerender(renderShown(false));
      await flush();
      act(() => useFiles.getState().applyChanged({ appSessionId: A, path: '/r/src', kind: 'invalidated' }));
      expect(useFiles.getState().listing(A, '/r/src'), 'the hidden tree’s own').toMatchObject({ status: 'ok' });
      expect(main.listed('/r/src')).toBe(1);
      view.rerender(renderShown(true));
      expect(treeRow('/r/src/cart.ts')).not.toBeNull();
      await waitFor(() => expect(main.listed('/r/src')).toBe(2));
      await flush();
      expect(treeRow('/r/src/cart.ts')).not.toBeNull();
    });
  });

  // S5: the watch is keyed on the working folder
  it('follows the working folder when it moves: the new folder’s group once its status comes, and that first status lists nothing', async () => {
    const tree = { ...TREE, '': [dir('/r'), dir('/wt')], '/wt': [file('/wt/w.ts')] };
    const main = changedMain(tree, { '/r': statusOf(SEVEN), '/wt': statusOf([entry('w.ts', '.M')], '/wt') });
    connect();
    await openTree();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('7'));
    const release = main.holdWatch('/wt');
    setRecord({ agentFolder: { checkout: '/wt', cwd: '/wt', branch: 'w', linked: true } });
    await waitFor(() => expect(main.callsOf('git.watch').map((input) => input.directory)).toEqual(['/r', '/wt']));
    await waitFor(() => expect(heading()).toBeNull()); // no rows until the new folder's status comes
    await waitFor(() => expect(main.callsOf('git.unwatch').map((input) => input.directory)).toEqual(['/r']));
    await waitFor(() => expect(treeRow('/wt')?.getAttribute('aria-expanded')).toBe('true'));
    await flush();
    const before = ['/r', '/wt'].map((path) => main.listed(path));
    release();
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('1'));
    expect(changedPaths()).toEqual(['/wt/w.ts']);
    await flush();
    expect(['/r', '/wt'].map((path) => main.listed(path))).toEqual(before);
  });

  // Board ticket 815 (once the row's title): where a narrow list cuts a row's folder, or leaves it out, the whole path is
  // the row's description, beside a rename's words; a row drawn whole has none
  it('describes a Changed row by its whole path where its folder is cut or left out', async () => {
    const observer = installResizeObserver();
    measureWith((_font, text) => text.length * 7);
    const long = `n/${'x'.repeat(30)}.ts`;
    changedMain(TREE, { '/r': statusOf([entry('deep/folder-000/sub/file-000.ts', '.M'), entry('a/b.ts', '.M'), entry(long, '.M'), entry('deep/harbor-folder/sub/port.ts', 'R.', { oldPath: 'deep/old.ts' })]) });
    connect();
    render(<TestHost />);
    act(() => void panelHost.addTool('files', { appSessionId: A }));
    await waitFor(() => expect(heading()?.getAttribute('data-count')).toBe('4'));
    observer.resize(scroller().firstElementChild!, { width: 220, height: 600 });
    await waitFor(() => expect(changedRow('/r/deep/folder-000/sub/file-000.ts')!.textContent).toContain('…sub/'));
    const named = (path: string) => changedRow(path)!.textContent ?? '';
    expect(named('/r/deep/folder-000/sub/file-000.ts')).not.toContain('deep/');
    expect(accessibleDescription(changedRow('/r/deep/folder-000/sub/file-000.ts')!)).toBe('deep/folder-000/sub/file-000.ts');
    expect(named(`/r/${long}`)).not.toContain('n/');
    expect(accessibleDescription(changedRow(`/r/${long}`)!)).toBe(long);
    expect(named('/r/deep/harbor-folder/sub/port.ts')).not.toContain('harbor-folder');
    expect(accessibleDescription(changedRow('/r/deep/harbor-folder/sub/port.ts')!)).toBe(`deep/harbor-folder/sub/port.ts · ${REVIEW_COPY.renamedFrom('deep/old.ts')}`);
    expect(named('/r/a/b.ts')).toContain('a/');
    expect(accessibleDescription(changedRow('/r/a/b.ts')!)).toBe('');
  });
});
