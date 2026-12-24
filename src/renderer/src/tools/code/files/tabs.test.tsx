// A file beside the chat (UX wave U6b-1, docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, M1): where an
// open goes (`placeOpen` as a table, then `openFile` over the panel host and the layout store), the preview tab, a file's
// tab in the strip, the ways of pinning, the opens made before the layout is read, the read of a stored layout, and the
// viewer's prune. Invented paths under `/r` and invented text throughout.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { FILES_READ_DEFAULT_LENGTH } from '@shared/ipc/schema/files';
import { EMPTY_STRIP, storedMain, type PanelTabRef, type Strip } from '@shared/ipc/schema/layout';
import { addressOf, bareOf } from '@shared/machine/address';
import { record } from '../../../../../../test/support/builders';
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { QueryClientProvider } from '@tanstack/react-query';
import { registerSlot, resetSlots } from '../../../app/slots';
import { queryClient } from '../../../ipc/query';
import { connectPanelHost, panelHost, registerPanelTool, togglePinned } from '../../../panel/host';
import { PanelHost } from '../../../panel/PanelHost';
import { PanelRegion } from '../../../panel/PanelRegion';
import { SurfaceRow } from '../../../panel/SurfaceRow';
import { surfaceTabs } from '../../../panel/surface-model';
import { registerElsewhere, useLayout } from '../../../stores/layout';
import { persistLayout } from '../../../stores/layout-persist';
import { activeTab, allTabs, openTab } from '../../../stores/layout-model';
import { useMachines } from '../../../stores/machines';
import { useSessions } from '../../../stores/sessions';
import { deferred, fail, installFakeMain, ok } from '../../../test-support/code';
import { frameToken } from '../../../test-support/code-disk';
import { frameUrl } from '@shared/files/framed';
import { moveTab } from '../../../shell/transfer';
import { TabBodies } from '../../../shell/tab-bodies';
import { MainArea } from '../../../main/MainArea';
import { A, B, heldBridge, hydrateHeld, mainShowing, panelOf, persisted, pinIds, resetPanelStores, TestHost } from '../../../test-support/panel';
import { sideFilesViewer } from '../editor/register';
import { codeTranscriptActions, openFile, resetKeptOpens, resolveRelative } from '../open-file';
import { FileViewer } from '../viewer/FileViewer';
import { Tab as MainTab } from '../../../main/Tab';
import { useViewer } from '../viewer/viewer-store';
import { filesTool } from './FilesTool';
import { useFiles } from './store';
import { connectSideFiles, fileKey, fileOfTab, heldFiles, keep, placeOpen, type OpenRequest, type Placement } from './tabs';
import { showing } from '../../../test-support/spaces';

const KEY = (path: string, machine = TEST_MACHINE) => `file:${machine}:${path}`;
const R = addressOf(OTHER_MACHINE, 'app-remote') as AppSessionId; // a session of another machine
const filesOf = (id: AppSessionId) => (panelOf(id)?.tabs ?? []).filter((tab) => tab.toolId === 'files');
const paramsOf = (tabId: string) => useLayout.getState().panelParams[tabId];
const mainFiles = () => allTabs(useLayout.getState().main).filter((tab) => tab.kind === 'file').map((tab) => tab.id);
// The Files tabs of the shown space's main area, and the keys of every file some space holds
const filesInMain = () => allTabs(useLayout.getState().main).flatMap((tab) => (tab.kind === 'tool' && tab.toolId === 'files' ? [tab.id] : []));
const heldKeys = () => new Set(heldFiles(useLayout.getState()).map((held) => held.key));
const inView = (id: AppSessionId) => surfaceTabs(useLayout.getState(), id).map((tab) => tab.id);
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 0)));

// Main as the files service answers for a session's folders: the roots, their listings and the files' bytes; a path
// named in `refused` is refused, and `held` holds the first read of a path until released. A relative path is refused as
// the service refuses it (its `path must be absolute`, which main's router answers with the error's message).
// UX wave U6e (`outside`): a path under `/elsewhere` is outside the folders, read only with `named`, when the session chose
// it (`granted`, which a read with `agent` skips) or its transcript names it (`named`), and answered with `outside`.
const REFUSAL = "path outside the session's directories";
function mainFor(files: Record<string, string>, opts: { refused?: string[]; held?: Map<string, Promise<void>>; outside?: { granted: Set<string>; named: Set<string> } } = {}) {
  let frames = 0;
  return installFakeMain(async (name, input) => {
    if (name === 'files.watch' || name === 'files.unwatch' || name === 'layout.set' || name === 'git.unwatch') return ok();
    if (name === 'git.watch') return fail('not a git repository'); // the summary's reads, as the panel suites answer them
    if (name === 'fs.workflows') return ok({ runs: [] });
    if (name === 'layout.get') return ok({ value: null });
    if (name === 'files.list') {
      if (input.path === undefined) return ok({ root: null, path: null, entries: [{ name: 'r', path: '/r', kind: 'dir', size: 0, mtimeMs: 0, target: null }], truncated: false });
      return ok({ root: '/r', path: input.path, entries: [], truncated: false });
    }
    if (name === 'files.read') {
      const path = input.path as string;
      await opts.held?.get(path);
      if (!path.startsWith('/')) return fail('path must be absolute');
      if (opts.refused?.includes(path)) return fail(REFUSAL);
      const outside = opts.outside && path.startsWith('/elsewhere/');
      if (outside && !(input.named === true && ((opts.outside!.granted.has(path) && input.agent !== true) || opts.outside!.named.has(path)))) return fail(REFUSAL);
      const text = files[path];
      if (text === undefined) return fail(`not found: ${path}`);
      const mime = path.endsWith('.pdf') ? 'application/pdf' : 'text/plain'; // UX wave U6b-2: a PDF is a framed kind
      return ok({ encoding: 'utf8', content: text, bytes: text.length, offset: 0, length: text.length, truncated: false, mime, hash: null, utf8: null, ...(outside ? { named: true, outside: { real: path, writable: true } } : {}) });
    }
    // UX wave U6b-2: main's file frames, one token per ask
    if (name === 'layout.frameFile') {
      const token = frameToken(++frames);
      return ok({ status: 'ready', token, url: frameUrl(token, (input.path as string).slice((input.path as string).lastIndexOf('/') + 1)), framed: 'pdf' });
    }
    if (name === 'layout.releaseFrame') return ok();
    if (name === 'files.follow') return ok({ status: 'inside' }); // UX wave U6b-4c: every path here is inside the folders
    return fail(`unexpected ${name}`);
  });
}

// UX wave U6b-2: happy-dom knows no `maws-artifact:` scheme, so a file's frame only takes its URL (child-frame navigation off)
beforeAll(() => void ((window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true));
const offs: (() => void)[] = [];
let unregisterFiles: () => void;
beforeEach(() => {
  resetPanelStores();
  resetKeptOpens();
  useViewer.getState().reset();
  useFiles.getState().reset();
  mainFor({ '/r/a.ts': 'a\n', '/r/b.ts': 'b\n', '/r/c.ts': 'c\n' });
  unregisterFiles = registerPanelTool(filesTool);
  offs.push(connectSideFiles(sideFilesViewer));
  useSessions.setState((s) => ({ records: new Map(s.records).set(R, record(R, { directory: '/r' })) }));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  unregisterFiles();
  resetKeptOpens();
});

// ---- placeOpen ---------------------------------------------------------------------------------------------------------

describe('where an open goes (placeOpen)', () => {
  type Tab = { id: string; file?: string; preview?: boolean; pinned?: boolean };
  interface Row {
    name: string;
    mainFile?: string; // a main tab of this file
    own?: Tab[]; // A's own list, in order
    pins?: Tab[];
    twoGroups?: 'files below' | 'files above'; // the column in two groups, Review in the other
    request?: Partial<OpenRequest>;
    expected: Placement;
  }
  const tab = (id: string, file?: string, preview = false): Tab => ({ id: `files:${id}`, file, preview });
  const ROWS: Row[] = [
    { name: 'no session: the main area', request: { appSessionId: null }, expected: { to: 'file' } },
    { name: '⌘ with a tab of the file: that tab, moved to the main area', own: [tab('a', '/r/a.ts')], request: { main: true }, expected: { to: 'files', tabId: 'files:a', how: 'move' } },
    { name: '⌘ with none: a main tab, a preview beside the chat or not', own: [tab('p', '/r/b.ts', true)], request: { main: true }, expected: { to: 'file' } },
    { name: 'a main tab shows the file: the main area', mainFile: '/r/a.ts', own: [tab('t')], expected: { to: 'file' } },
    { name: 'a main tab of another file changes nothing', mainFile: '/r/b.ts', expected: { to: 'files', tabId: null, group: 'upper' } },
    { name: 'a tab of the file: selected, even beside a preview', own: [tab('p', '/r/b.ts', true), tab('a', '/r/a.ts')], expected: { to: 'files', tabId: 'files:a', how: 'select' } },
    { name: 'the preview tab, before the tree-only one: reused', own: [tab('t'), tab('k', '/r/k.ts'), tab('p', '/r/b.ts', true)], expected: { to: 'files', tabId: 'files:p', how: 'reuse' } },
    { name: 'the tree-only tab: reused (the first file takes it)', own: [tab('t'), tab('k', '/r/k.ts')], expected: { to: 'files', tabId: 'files:t', how: 'reuse' } },
    { name: 'a kept tab of another file only: a new tab', own: [tab('k', '/r/k.ts')], expected: { to: 'files', tabId: null, group: 'upper' } },
    { name: 'a pinned tree-only tab is never taken: a new tab', pins: [{ ...tab('t'), pinned: true }], expected: { to: 'files', tabId: null, group: 'upper' } },
    { name: 'keep does not move where it goes', own: [tab('p', '/r/b.ts', true)], request: { keep: true }, expected: { to: 'files', tabId: 'files:p', how: 'reuse' } },
    // the owner, 2026-12-01 (U6b-1's Decision Log 27): a kept open apart from the preview tab, the transcript's
    { name: 'apart: the preview tab is passed over for a new tab', own: [tab('p', '/r/b.ts', true)], request: { keep: true, apart: true }, expected: { to: 'files', tabId: null, group: 'upper' } },
    { name: 'apart: the tree-only tab is still taken, the preview passed over', own: [tab('t'), tab('p', '/r/b.ts', true)], request: { keep: true, apart: true }, expected: { to: 'files', tabId: 'files:t', how: 'reuse' } },
    { name: 'apart: a tab of the file is still selected, the preview one too', own: [tab('p', '/r/a.ts', true)], request: { keep: true, apart: true }, expected: { to: 'files', tabId: 'files:p', how: 'select' } },
    { name: 'two groups, Files below: a new tab below', own: [tab('k', '/r/k.ts')], twoGroups: 'files below', expected: { to: 'files', tabId: null, group: 'lower' } },
    { name: 'two groups, Files above: a new tab above', own: [tab('k', '/r/k.ts')], twoGroups: 'files above', expected: { to: 'files', tabId: null, group: 'upper' } },
    { name: 'another session’s tab of the file is not this one’s', expected: { to: 'files', tabId: null, group: 'upper' } },
  ];

  it.each(ROWS)('$name', ({ mainFile, own = [], pins = [], twoGroups, request, expected }) => {
    const ref = (t: Tab): PanelTabRef => ({ id: t.id, toolId: 'files', pinned: t.pinned ?? false });
    const review: PanelTabRef = { id: 'review:r', toolId: 'review', pinned: false };
    const ownRefs = [...own.map(ref), ...(twoGroups ? [review] : [])];
    const params = Object.fromEntries([...own, ...pins].flatMap((t) => (t.file ? [[t.id, { file: t.file, line: null, ...(t.preview ? { preview: true } : {}) }]] : [])));
    const filesTab = own.at(-1)?.id ?? '';
    const stacks = twoGroups === 'files below' ? { [A]: ['review:r', filesTab] } : twoGroups === 'files above' ? { [A]: [filesTab, 'review:r'] } : {};
    const main: Strip = mainFile ? openTab(mainShowing(A), { kind: 'file', path: mainFile, line: null, appSessionId: A, machine: TEST_MACHINE }) : mainShowing(A);
    useLayout.setState({
      main,
      panelPinned: pins.map(ref),
      panelBySession: new Map([[A, { tabs: ownRefs, activeTabId: null }], [B, { tabs: [ref(tab('b', '/r/a.ts'))], activeTabId: null }]]),
      panelParams: { ...params, 'files:b': { file: '/r/a.ts', line: null } },
      panelSurfaces: { version: 2, stacks, pinnedTools: [], contexts: {} },
    });
    expect(placeOpen(useLayout.getState(), { appSessionId: A, path: '/r/a.ts', main: false, keep: false, ...request })).toEqual(expected);
  });
});

describe('what a tab of Files holds (fileOfTab)', () => {
  it('reads a file, its line and the preview mark; anything else is the tree alone', () => {
    expect(fileOfTab({ file: '/r/a.ts', line: 3, preview: true })).toEqual({ file: '/r/a.ts', line: 3, preview: true });
    expect(fileOfTab({ file: '/r/./src/../a.ts' })).toEqual({ file: '/r/a.ts', line: null });
    expect(fileOfTab({ file: '/r/a.ts', line: 0, preview: 'yes' })).toEqual({ file: '/r/a.ts', line: null });
    expect(fileOfTab({ file: '/r/a.ts', line: 2.5 })).toEqual({ file: '/r/a.ts', line: null });
    expect(fileOfTab({ file: 'src/./a.ts', line: 4 })).toEqual({ file: 'src/a.ts', line: 4 }); // a relative path chip's: the viewer answers for it
    for (const tree of [undefined, null, {}, { path: '/r/a.ts' }, { file: '' }, { file: 7 }, 'x', []]) expect(fileOfTab(tree), JSON.stringify(tree)).toBeNull();
    // UX wave U6e (decision 19): the mark of an open the agent asked for, read back as stored
    expect(fileOfTab({ file: '/r/a.ts', line: 2, preview: true, agent: true })).toEqual({ file: '/r/a.ts', line: 2, preview: true, agent: true });
    expect(fileOfTab({ file: '/r/a.ts', line: null, agent: 'yes' })).toEqual({ file: '/r/a.ts', line: null });
    expect(fileKey(OTHER_MACHINE, '/r/a.ts')).toBe(KEY('/r/a.ts', OTHER_MACHINE));
  });
});

// ---- openFile ------------------------------------------------------------------------------------------------------------

describe('opening a file beside the chat (openFile)', () => {
  it('opens a tab of Files beside the chat, the preview tab at the line, in view; the main strip gains nothing', () => {
    const before = useLayout.getState().main;
    let opened: ReturnType<typeof openFile> = null;
    act(() => void (opened = openFile(A, '/r/src/../a.ts', 3)));
    const [tab] = filesOf(A);
    expect(opened).toEqual({ surface: 'side', tabId: tab.id });
    expect(tab.pinned).toBe(false);
    expect(paramsOf(tab.id)).toEqual({ file: '/r/a.ts', line: 3, preview: true });
    expect(inView(A)).toEqual([tab.id]);
    expect(useLayout.getState().regions.panel.collapsed).toBe(false);
    expect(useLayout.getState().main).toEqual(before);
  });

  it('reuses the preview tab for the next open; a kept tab is never reused, so the open after it adds a tab', () => {
    act(() => void openFile(A, '/r/a.ts'));
    const [preview] = filesOf(A);
    act(() => void openFile(A, '/r/b.ts'));
    expect(filesOf(A).map((tab) => tab.id)).toEqual([preview.id]);
    expect(paramsOf(preview.id)).toEqual({ file: '/r/b.ts', line: null, preview: true });
    act(() => keep(preview.id));
    expect(paramsOf(preview.id)).toEqual({ file: '/r/b.ts', line: null });
    act(() => void openFile(A, '/r/c.ts'));
    expect(filesOf(A)).toHaveLength(2);
    expect(paramsOf(filesOf(A)[1].id)).toEqual({ file: '/r/c.ts', line: null, preview: true });
  });

  it('an opener that keeps opens a kept tab; a tab of the file is selected at the new line and stays what it was unless kept', () => {
    act(() => void openFile(A, '/r/a.ts', 1, { keep: true }));
    const [kept] = filesOf(A);
    expect(paramsOf(kept.id)).toEqual({ file: '/r/a.ts', line: 1 });
    act(() => void openFile(A, '/r/b.ts'));
    const preview = filesOf(A)[1];
    act(() => void openFile(A, '/r/a.ts', 9));
    expect(paramsOf(kept.id)).toEqual({ file: '/r/a.ts', line: 9 });
    expect(inView(A)).toEqual([kept.id]);
    act(() => void openFile(A, '/r/b.ts'));
    expect(paramsOf(preview.id)).toEqual({ file: '/r/b.ts', line: null, preview: true });
    act(() => void openFile(A, '/r/b.ts', null, { keep: true }));
    expect(paramsOf(preview.id)).toEqual({ file: '/r/b.ts', line: null });
    expect(filesOf(A)).toHaveLength(2);
  });

  it('the first file opened takes the session’s tree-only tab', () => {
    let tree = '';
    act(() => void (tree = panelHost.addTool('files', { appSessionId: A })));
    expect(paramsOf(tree)).toBeUndefined();
    act(() => void openFile(A, '/r/a.ts'));
    expect(filesOf(A).map((tab) => tab.id)).toEqual([tree]);
    expect(paramsOf(tree)).toEqual({ file: '/r/a.ts', line: null, preview: true });
  });

  it('adds beside a pinned tree-only tab, which stays pinned and holds no file; the open asks no pin', () => {
    let pinned = '';
    act(() => void (pinned = panelHost.addTool('files', { appSessionId: A, pin: true })));
    act(() => void openFile(A, '/r/a.ts'));
    expect(pinIds()).toEqual([pinned]);
    expect(paramsOf(pinned)).toBeUndefined();
    const [tab] = filesOf(A);
    expect(tab).toMatchObject({ pinned: false });
    expect(paramsOf(tab.id)).toMatchObject({ file: '/r/a.ts' });
  });

  it('with a main tab of the file, the open selects it and adds nothing beside the chat', () => {
    act(() => useLayout.getState().openTab({ kind: 'file', path: '/r/a.ts', line: null, appSessionId: A, machine: TEST_MACHINE }));
    act(() => useLayout.getState().openSession(A));
    let opened: ReturnType<typeof openFile> = null;
    act(() => void (opened = openFile(A, '/r/a.ts', 4)));
    expect(opened).toEqual({ surface: 'main', tabId: KEY('/r/a.ts') });
    expect(filesOf(A)).toEqual([]);
    expect(allTabs(useLayout.getState().main).find((tab) => tab.id === KEY('/r/a.ts'))).toMatchObject({ line: 4 });
    expect(useLayout.getState().main.panes[0].activeTabId).toBe(KEY('/r/a.ts'));
  });

  // Session tabs (2026-12-22, Bindings 1 and 2): the tab that holds the file is the one that goes, and another session's stays
  it('⌘ moves the tab that holds the file to the main area, and another session’s tab of the file stays where it is', () => {
    act(() => void openFile(A, '/r/a.ts'));
    act(() => void openFile(B, '/r/a.ts', null, { keep: true }));
    act(() => void openFile(B, '/r/b.ts'));
    expect(filesOf(A)).toHaveLength(1);
    expect(filesOf(B)).toHaveLength(2);
    const [held] = filesOf(A);
    const others = filesOf(B);
    act(() => void openFile(A, '/r/a.ts', 2, { main: true }));
    expect(filesInMain()).toEqual([held.id]);
    expect(paramsOf(held.id)).toMatchObject({ file: '/r/a.ts', line: 2 });
    expect(mainFiles(), 'no second tab of the file').toEqual([]);
    expect(filesOf(A)).toEqual([]);
    expect(filesOf(B)).toEqual(others);
    expect(filesOf(B).map((tab) => fileOfTab(paramsOf(tab.id))?.file)).toEqual(['/r/a.ts', '/r/b.ts']);
  });

  it('the transcript’s path link opens beside the shown session’s chat, and its ⌘-click takes that tab to the main area, leaving no side tab', () => {
    act(() => codeTranscriptActions.openFile('/r/a.ts', 2));
    expect(filesOf(A).map((tab) => paramsOf(tab.id))).toEqual([{ file: '/r/a.ts', line: 2 }]); // kept (Decision Log 27)
    const [held] = filesOf(A);
    act(() => codeTranscriptActions.openFile('/r/a.ts', 2, A, { main: true }));
    expect(filesInMain()).toEqual([held.id]);
    expect(filesOf(A)).toEqual([]);
    act(() => codeTranscriptActions.openFile('/r/b.ts', 5, A, { main: true })); // none holds it: a tab of its own there
    expect(mainFiles()).toEqual([KEY('/r/b.ts')]);
    expect(filesOf(A)).toEqual([]);
  });

  // Session tabs (2026-12-22, Binding 6): what is opened from a guest's conversation is its own session's
  it.each([['beside the chat', false], ['in the main area on ⌘-click', true]] as const)('from a guest’s conversation, the file opens %s of its own session’s space, and the space shown stays as it was', (_, main) => {
    act(() => useLayout.getState().openSession(B, { here: true }));
    const { main: strip, regions } = useLayout.getState();
    const said = vi.fn();
    offs.push(registerElsewhere(said));
    act(() => codeTranscriptActions.openFile('/r/a.ts', 3, B, { main }));
    expect(useLayout.getState()).toMatchObject({ shown: A, main: strip });
    expect(useLayout.getState().regions.panel).toEqual(regions.panel);
    expect(filesOf(A)).toEqual([]);
    expect(said, 'and says where it went').toHaveBeenCalledWith(B);
    act(() => useLayout.getState().goTo(B));
    if (main) expect(allTabs(useLayout.getState().main).find((tab) => tab.id === KEY('/r/a.ts'))).toMatchObject({ line: 3, appSessionId: B });
    else expect(filesOf(B).map((tab) => paramsOf(tab.id))).toEqual([{ file: '/r/a.ts', line: 3 }]);
  });

  // The owner, 2026-12-01 (U6b-1's Decision Log 27): a file opened from the transcript opens as a kept tab of its own; the
  // tree's single click and the agent's open keep the preview tab, which never takes a transcript's file.
  describe('a file opened from the transcript is a kept tab (Decision Log 27)', () => {
    const held = () => filesOf(A).map((tab) => paramsOf(tab.id));

    it('two transcript opens of different files leave two kept tabs, beside the preview tab, which keeps its file', () => {
      act(() => void openFile(A, '/r/c.ts')); // the tree's single click: the preview tab
      act(() => codeTranscriptActions.openFile('/r/a.ts', 3));
      act(() => codeTranscriptActions.openFile('/r/b.ts'));
      expect(held()).toEqual([{ file: '/r/c.ts', line: null, preview: true }, { file: '/r/a.ts', line: 3 }, { file: '/r/b.ts', line: null }]);
      expect(inView(A)).toEqual([filesOf(A)[2].id]);
      // a file that has a tab: that tab selected, no second one
      act(() => codeTranscriptActions.openFile('/r/a.ts', 7));
      expect(held()).toEqual([{ file: '/r/c.ts', line: null, preview: true }, { file: '/r/a.ts', line: 7 }, { file: '/r/b.ts', line: null }]);
      expect(inView(A)).toEqual([filesOf(A)[1].id]);
    });

    it('after a transcript open, the tree’s single click still opens the preview tab and the next one replaces it', () => {
      act(() => codeTranscriptActions.openFile('/r/a.ts'));
      act(() => void openFile(A, '/r/b.ts'));
      act(() => void openFile(A, '/r/c.ts'));
      expect(held()).toEqual([{ file: '/r/a.ts', line: null }, { file: '/r/c.ts', line: null, preview: true }]);
    });

    it('after a transcript open, an open the agent asked for is the preview tab, marked, and the next one reuses it', () => {
      act(() => codeTranscriptActions.openFile('/r/a.ts'));
      act(() => void openFile(A, '/r/b.ts', null, { asked: 'agent' }));
      expect(held()).toEqual([{ file: '/r/a.ts', line: null }, { file: '/r/b.ts', line: null, preview: true, agent: true }]);
      act(() => void openFile(A, '/r/c.ts', null, { asked: 'agent' }));
      expect(held()).toEqual([{ file: '/r/a.ts', line: null }, { file: '/r/c.ts', line: null, preview: true, agent: true }]);
    });
  });

  it('with no session the file opens as a main tab, as today', () => {
    act(() => void openFile(null, '/r/a.ts', 3));
    expect(allTabs(useLayout.getState().main).filter((tab) => tab.kind === 'file')).toEqual([expect.objectContaining({ path: '/r/a.ts', line: 3, appSessionId: null })]);
  });

  it('a person’s open leaves an open page first; an agent’s leaves it open', () => {
    useLayout.setState({ destination: { kind: 'projects' } });
    act(() => void openFile(A, '/r/a.ts'));
    expect(useLayout.getState().destination).toBeNull();
    useLayout.setState({ destination: { kind: 'projects' } });
    act(() => void openFile(A, '/r/b.ts', null, { asked: 'agent' }));
    expect(useLayout.getState().destination).toEqual({ kind: 'projects' });
    expect(paramsOf(filesOf(A)[0].id)).toMatchObject({ file: '/r/b.ts' });
  });

  it('a person’s open from a page goes to the session it lands in; over a session’s space it leaves that one shown', () => {
    act(() => void openFile(B, '/r/a.ts'));
    expect(useLayout.getState().shown).toBe(A);
    useLayout.setState({ destination: { kind: 'projects' } });
    act(() => void openFile(B, '/r/b.ts', null, { asked: 'agent' }));
    expect(useLayout.getState().shown).toBe(A);
    act(() => void openFile(B, '/r/b.ts'));
    expect(useLayout.getState()).toMatchObject({ shown: B, destination: null });
    expect(paramsOf(filesOf(B)[0].id)).toMatchObject({ file: '/r/b.ts' });
  });

  it('a session on another machine: its own list, the file keyed and read on that machine with no named key; this Mac’s with it', async () => {
    const main = mainFor({ '/r/a.ts': 'a\n' });
    render(<TestHost />);
    act(() => void openFile(R, '/r/a.ts'));
    expect(useLayout.getState().shown, 'its space is not brought forward (session tabs, Binding 6)').toBe(A);
    expect(filesOf(R)).toHaveLength(1);
    act(() => useLayout.getState().goTo(R));
    expect(heldKeys()).toEqual(new Set([KEY('/r/a.ts', OTHER_MACHINE)]));
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(1));
    expect(main.callsOf('files.read')[0]).toMatchObject({ appSessionId: bareOf(R), path: '/r/a.ts' });
    expect(main.callsOf('files.read')[0]).not.toHaveProperty('named');
    act(() => void openFile(A, '/r/b.ts'));
    act(() => useLayout.getState().goTo(A));
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(2));
    expect(main.callsOf('files.read')[1]).toMatchObject({ appSessionId: bareOf(A), path: '/r/b.ts', named: true });
  });
});

// ---- a relative path (UX wave U6b-4b, R2) ----------------------------------------------------------------------------------

describe('a relative path opens against the session’s working folder (U6b-4b, R2)', () => {
  // docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, R2 and S2: `openFile` resolves a path that does not begin
  // with `/` against the opener's base, else the working folder of the session the read is made for, lexically; with
  // neither the path stays relative and the read's refusal is drawn in the preview's place, never the tree.
  const withRecord = (id: AppSessionId, over: Parameters<typeof record>[1]) => useSessions.setState((s) => ({ records: new Map(s.records).set(id, record(id, over)) }));
  const withoutRecord = (id: AppSessionId) =>
    useSessions.setState((s) => {
      const records = new Map(s.records);
      records.delete(id);
      return { records };
    });

  it('resolveRelative joins a relative path to an absolute base, lexically, and leaves every other path as it is', () => {
    expect(resolveRelative('/r', 'docs/./notes.md')).toBe('/r/docs/notes.md');
    expect(resolveRelative('/r/sub', '../../elsewhere/x.md')).toBe('/elsewhere/x.md');
    expect(resolveRelative('/r', '~/x.md')).toBe('~/x.md'); // `~` is the home of the file's machine, which openFile expands
    expect(resolveRelative('/', 'x.md')).toBe('/x.md');
    expect(resolveRelative('/r', '/abs/./x.md')).toBe('/abs/./x.md'); // absolute: the opener's own normalisation follows
    expect(resolveRelative(null, 'docs/x.md')).toBe('docs/x.md');
    expect(resolveRelative('', 'docs/x.md')).toBe('docs/x.md');
    expect(resolveRelative('work/r', 'docs/x.md')).toBe('docs/x.md');
  });

  // `~` is the home of the machine whose daemon reads the file, as the roster says it (main's, for this Mac): a session of
  // another machine expands it with that machine's home, and a machine whose home is not known leaves it as written,
  // never the working folder's `~`
  it('a `~` path opens under the home of the session’s machine; where that home is not known it stays as written', () => {
    const machine = (ref: typeof TEST_MACHINE, home?: string) => ({ ref, name: ref, local: ref === TEST_MACHINE, state: 'up' as const, since: '2026-12-04T00:00:00.000Z', generation: 0, ...(home !== undefined && { home }) });
    withRecord(A, { directory: '/r' });
    withRecord(R, { directory: '/there' });
    const before = useMachines.getState().machines;
    try {
      useMachines.setState({ machines: new Map([[TEST_MACHINE, machine(TEST_MACHINE, '/Users/me')], [OTHER_MACHINE, machine(OTHER_MACHINE, '/home/user')]]) });
      act(() => codeTranscriptActions.openFile('~/notes/./a.md', 3, A));
      expect(filesOf(A).map((tab) => paramsOf(tab.id))).toEqual([{ file: '/Users/me/notes/a.md', line: 3 }]);
      act(() => void openFile(R, '~'));
      expect(paramsOf(filesOf(R)[0].id)).toEqual({ file: '/home/user', line: null, preview: true });
      act(() => void openFile(A, '~/b.md', null, { base: '/r/docs' })); // a shown Markdown file's folder is no home
      expect(paramsOf(filesOf(A).at(-1)!.id)).toMatchObject({ file: '/Users/me/b.md' });
      useMachines.setState({ machines: new Map([[TEST_MACHINE, machine(TEST_MACHINE, '/Users/me')], [OTHER_MACHINE, machine(OTHER_MACHINE)]]) });
      act(() => void openFile(R, '~/c.md'));
      expect(paramsOf(filesOf(R)[0].id)).toEqual({ file: '~/c.md', line: null, preview: true });
    } finally {
      useMachines.setState({ machines: before });
    }
  });

  it('a relative chip opens the file in the working folder, the same tab an absolute open made; ⌘ takes that tab to the main area (L4)', async () => {
    withRecord(A, { directory: '/r' });
    const main = mainFor({ '/r/a.ts': 'a\n' });
    render(<TestHost />);
    act(() => void openFile(A, '/r/a.ts'));
    const [preview] = filesOf(A);
    await waitFor(() => expect(document.querySelector('[data-files-tab]')?.getAttribute('data-file')).toBe('/r/a.ts'));
    act(() => codeTranscriptActions.openFile('src/../a.ts', 4, A));
    expect(filesOf(A).map((tab) => [tab.id, paramsOf(tab.id)])).toEqual([[preview.id, { file: '/r/a.ts', line: 4 }]]); // kept by the transcript's open (Decision Log 27)
    expect(heldKeys()).toEqual(new Set([KEY('/r/a.ts')]));
    expect(main.callsOf('files.read').map((input) => input.path)).toEqual(['/r/a.ts']);
    expect(document.querySelector('[data-refusal]')).toBeNull();
    act(() => codeTranscriptActions.openFile('./a.ts', 9, A, { main: true }));
    expect(filesInMain()).toEqual([preview.id]);
    expect(paramsOf(preview.id)).toEqual({ file: '/r/a.ts', line: 9 });
    expect(mainFiles()).toEqual([]);
    expect(filesOf(A)).toEqual([]);
  });

  it('the folder is the working folder the record says now (its worktree), and a session on another machine’s own', () => {
    withRecord(A, { directory: '/r/sub', worktree: { path: '/r/wt', branch: 'feature' } });
    act(() => void openFile(A, 'a.ts'));
    expect(paramsOf(filesOf(A)[0].id)).toEqual({ file: '/r/wt/a.ts', line: null, preview: true });
    withRecord(R, { directory: '/there' });
    act(() => void openFile(R, 'docs/b.ts', 2));
    expect(paramsOf(filesOf(R)[0].id)).toEqual({ file: '/there/docs/b.ts', line: 2, preview: true });
    expect(heldKeys()).toContain(KEY('/there/docs/b.ts', OTHER_MACHINE));
  });

  it('an absolute path given a base is never re-based; a relative one given `base: null` is left relative (N2.4)', () => {
    withRecord(A, { directory: '/r' });
    act(() => void openFile(A, '/r/./a.ts', null, { base: '/elsewhere' }));
    expect(paramsOf(filesOf(A)[0].id)).toEqual({ file: '/r/a.ts', line: null, preview: true });
    act(() => void openFile(A, 'b.ts', null, { base: '/elsewhere/docs' }));
    expect(paramsOf(filesOf(A)[0].id)).toEqual({ file: '/elsewhere/docs/b.ts', line: null, preview: true });
    act(() => void openFile(A, 'src/./c.ts', null, { base: null }));
    expect(paramsOf(filesOf(A)[0].id)).toEqual({ file: 'src/c.ts', line: null, preview: true }); // the control above: the same session, resolved
  });

  it('with no session the path is left relative and the main tab says no session grants it, reading nothing (N2.5)', () => {
    const main = mainFor({ '/r/a.ts': 'a\n' });
    act(() => void openFile(null, 'src/./a.ts', 3));
    const [tab] = allTabs(useLayout.getState().main).filter((t): t is Extract<typeof t, { kind: 'file' }> => t.kind === 'file');
    expect(tab).toMatchObject({ path: 'src/a.ts', line: 3, appSessionId: null });
    render(<FileViewer tab={tab} />);
    expect(screen.getByText('No session grants access to this file')).toBeTruthy();
    expect(main.callsOf('files.read')).toEqual([]);
  });

  it('a session whose record is not loaded leaves the path relative: one read for that session, refused; the session in front lends no folder (N2.6)', async () => {
    const X = at('app-unlisted' as AppSessionId);
    withoutRecord(X);
    withRecord(B, { directory: '/r' });
    useLayout.setState({ ...showing(mainShowing(B)) });
    const main = mainFor({ '/r/a.ts': 'a\n' });
    render(<TestHost />);
    act(() => codeTranscriptActions.openFile('src/./a.ts', 4, X));
    act(() => useLayout.getState().goTo(X)); // its own space, which the open did not bring forward
    expect(filesOf(X).map((tab) => paramsOf(tab.id))).toEqual([{ file: 'src/a.ts', line: 4 }]);
    // UX wave U6b-4b (M3): the notice's last row, the command's words under it
    await waitFor(() => expect([...document.querySelectorAll('[data-refusal] p')].map((p) => p.textContent)).toEqual(['This file could not be opened.', 'src/a.ts', 'path must be absolute']));
    expect(main.callsOf('files.read')).toEqual([expect.objectContaining({ appSessionId: bareOf(X), path: 'src/a.ts' })]);
    expect(screen.queryByRole('tree')).toBeNull(); // the preview's place, never the tree
    // the control: the same chip for the session in front is resolved against its folder
    act(() => codeTranscriptActions.openFile('src/./a.ts', 4, B));
    expect(filesOf(B).map((tab) => paramsOf(tab.id))).toEqual([{ file: '/r/src/a.ts', line: 4 }]);
  });
});

// ---- the strip -----------------------------------------------------------------------------------------------------------

describe('a file’s tab in the strip', () => {
  const strip = () => document.querySelector('[data-side-strip]') as HTMLElement;
  const tabEl = (id: string) => strip().querySelector(`[data-tab-id="${id}"]`) as HTMLElement;

  it('is titled by the file’s name, in italics while it is the preview; a double-click keeps it', () => {
    render(<TestHost />);
    act(() => void openFile(A, '/r/a.ts'));
    const [tab] = filesOf(A);
    const button = within(tabEl(tab.id)).getByRole('tab');
    expect(button.textContent).toBe('a.ts');
    expect(tabEl(tab.id).getAttribute('data-preview')).toBe('true');
    expect(button.querySelector('span')!.className).toContain('italic');
    fireEvent.doubleClick(button);
    expect(paramsOf(tab.id)).toEqual({ file: '/r/a.ts', line: null });
    expect(tabEl(tab.id).hasAttribute('data-preview')).toBe(false);
    expect(button.querySelector('span')!.className).not.toContain('italic');
  });

  it('has no pin glyph, and togglePinned on it changes nothing; the tree-only tab keeps its glyph', () => {
    render(<TestHost />);
    let tree = '';
    act(() => void (tree = panelHost.addTool('files', { appSessionId: A })));
    act(() => void openFile(A, '/r/a.ts', null, { keep: true }));
    expect(filesOf(A)).toHaveLength(1); // the tree-only tab took the file
    act(() => void (tree = panelHost.addTool('files', { appSessionId: A })));
    const file = filesOf(A).find((tab) => tab.id !== tree)!;
    expect(within(tabEl(file.id)).queryByRole('button', { name: /^Pin / })).toBeNull();
    act(() => togglePinned(file.id));
    expect(pinIds()).toEqual([]);
    expect(within(tabEl(tree)).getByRole('button', { name: 'Pin Files' })).toBeTruthy();
  });

  it('"+ ▸ Files" shows the tree-only tab there is, before the files’ tabs, and adds one only when there is none', async () => {
    const user = userEvent.setup();
    render(<TestHost />);
    act(() => void openFile(A, '/r/a.ts', null, { keep: true }));
    act(() => void openFile(A, '/r/b.ts'));
    const files = filesOf(A).map((tab) => tab.id);
    const add = async () => {
      await user.click(within(strip()).getByRole('button', { name: 'Add a tool' }));
      await user.click(await screen.findByRole('menuitem', { name: 'Files' }));
    };
    await add();
    const tree = filesOf(A).find((tab) => !files.includes(tab.id))!.id;
    expect(filesOf(A).map((tab) => tab.id)).toEqual([tree, ...files]);
    expect(inView(A)).toEqual([tree]);
    act(() => void panelHost.selectTab(files[0]));
    await add();
    expect(filesOf(A).map((tab) => tab.id)).toEqual([tree, ...files]);
    expect(inView(A)).toEqual([tree]);
  });

  it('a tree-only tab unpinned joins the list before the files’ tabs', () => {
    let tree = '';
    act(() => void (tree = panelHost.addTool('files', { appSessionId: A, pin: true })));
    act(() => void openFile(A, '/r/a.ts'));
    act(() => useLayout.getState().setPanelTabPinned(A, tree, false));
    expect(filesOf(A).map((tab) => tab.id)[0]).toBe(tree);
    expect(filesOf(A)).toHaveLength(2);
  });
});

// ---- the pin (L10, Decision 16) ------------------------------------------------------------------------------------------

describe('no way of pinning pins a file’s tab', () => {
  const surfaceRow = () => screen.getByRole('toolbar', { name: 'Session surfaces' });

  it('the store refuses to pin a tab that holds a file, pins the tree-only tab, and never refuses an unpin', () => {
    let tree = '';
    act(() => void openFile(A, '/r/a.ts'));
    act(() => void (tree = panelHost.addTool('files', { appSessionId: A })));
    const file = filesOf(A).find((tab) => tab.id !== tree)!.id;
    act(() => useLayout.getState().setPanelTabPinned(A, file, true));
    expect(pinIds()).toEqual([]);
    act(() => useLayout.getState().setPanelTabPinned(A, tree, true));
    expect(pinIds()).toEqual([tree]);
    act(() => useLayout.getState().setPanelTabPinned(A, tree, false));
    expect(pinIds()).toEqual([]);
  });

  it('the Files icon’s menu keeps the tree-only tab for every session, not the file’s before it, and offers nothing without one', async () => {
    const user = userEvent.setup();
    (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width: 1440 });
    render(<><SurfaceRow /><TestHost /></>);
    act(() => void openFile(A, '/r/a.ts', null, { keep: true }));
    const file = filesOf(A)[0].id;
    fireEvent.contextMenu(within(surfaceRow()).getByRole('button', { name: 'Files' }));
    expect(await screen.findByRole('menuitem', { name: /^(?:Open|Hide) surface$/ })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Show in every session' })).toBeNull(); // the only Files tab holds a file
    await user.keyboard('{Escape}');
    let tree = '';
    act(() => void (tree = panelHost.addTool('files', { appSessionId: A })));
    fireEvent.contextMenu(within(surfaceRow()).getByRole('button', { name: 'Files' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Show in every session' }));
    expect(pinIds()).toEqual([tree]);
    expect(filesOf(A).map((tab) => tab.id)).toEqual([file]);
  });

  it('the overflow’s item on a saved Files tab of a build that has no Files reaches the gate', async () => {
    const user = userEvent.setup();
    unregisterFiles();
    const saved: PanelTabRef = { id: 'files:saved', toolId: 'files', pinned: false };
    useLayout.setState({ panelBySession: new Map([[A, { tabs: [saved], activeTabId: null }]]), panelParams: { [saved.id]: { file: '/r/a.ts', line: null } } });
    render(<><SurfaceRow /><TestHost /></>);
    await user.click(within(surfaceRow()).getByRole('button', { name: 'More surfaces' }));
    const trigger = await screen.findByRole('menuitem', { name: 'files (unavailable)' });
    act(() => trigger.focus());
    await user.keyboard('{ArrowRight}');
    const action = await screen.findByRole('menuitem', { name: 'Show in every session' });
    act(() => action.focus());
    await user.keyboard('{Enter}');
    expect(pinIds()).toEqual([]);
    expect(panelOf(A)!.tabs).toEqual([saved]);
    unregisterFiles = registerPanelTool(filesTool);
  });
});

// ---- before the layout is read (sequence 4; Decisions 10, 16, 21) ---------------------------------------------------------

describe('before the layout is read', () => {
  const FILES_T = { id: 'files:tree', toolId: 'files', pinned: true };
  async function launch(values: Record<string, unknown>, before: (main: ReturnType<typeof mainFor>) => void) {
    resetPanelStores({ hydrated: false });
    unregisterFiles = registerPanelTool(filesTool); // the reset forgot every registration
    const main = mainFor({ '/r/a.ts': 'a\n' });
    const bridge = heldBridge(persisted(values));
    offs.push(connectPanelHost());
    await hydrateHeld(bridge, () => before(main));
    await settle();
    return { ...bridge, main };
  }

  it('the barrier: a file’s add reserved beside a restored pinned tree-only tab gets its own unpinned tab; the pin stays the tree', async () => {
    let id = '';
    await launch({ 'panel.pinned': [FILES_T] }, () => void (id = panelHost.addTool('files', { appSessionId: A, params: { file: '/r/a.ts', line: null } })));
    expect(pinIds()).toEqual([FILES_T.id]);
    expect(paramsOf(FILES_T.id)).toBeUndefined();
    expect(filesOf(A)).toEqual([{ id, toolId: 'files', pinned: false }]);
    expect(paramsOf(id)).toEqual({ file: '/r/a.ts', line: null });
  });

  it.each([1, 2])('a tree-only add reserved %i time(s) before the read leaves the one restored tree-only tab, brought into view', async (times) => {
    const own = { ...FILES_T, id: 'files:own', pinned: false };
    await launch({ [`panel.${A}`]: { tabs: [own], activeTabId: null } }, () => {
      for (let i = 0; i < times; i++) panelHost.addTool('files', { appSessionId: A });
    });
    expect(filesOf(A)).toEqual([own]);
    expect(inView(A)).toEqual([own.id]);
  });

  it('an open made before the read selects the stored tab of its file; opens are made once each, in call order', async () => {
    const kept = { id: 'files:kept', toolId: 'files', pinned: false };
    const preview = { id: 'files:preview', toolId: 'files', pinned: false };
    const answers: unknown[] = [];
    await launch({
      [`panel.${A}`]: { tabs: [kept, preview], activeTabId: kept.id },
      'panelTools.params': { version: 1, params: { [kept.id]: { file: '/r/a.ts', line: null }, [preview.id]: { file: '/r/b.ts', line: null, preview: true } } },
    }, () => {
      answers.push(openFile(A, '/r/c.ts'), openFile(A, '/r/d.ts'), openFile(A, '/r/a.ts', 7));
    });
    expect(answers).toEqual([null, null, null]);
    expect(filesOf(A).map((tab) => tab.id)).toEqual([kept.id, preview.id]);
    expect(paramsOf(preview.id)).toEqual({ file: '/r/d.ts', line: null, preview: true }); // c, then d, in the preview tab
    expect(paramsOf(kept.id)).toEqual({ file: '/r/a.ts', line: 7 });
    expect(inView(A)).toEqual([kept.id]);
  });

  // UX wave U6b-4c (W1 e): the follow of a link's open is sent when the open is made, so the read the made tab starts waits
  // for it, and never for an open withdrawn before then
  it('an open through a link made before the read sends its follow when it is made, not when it is kept (W1 e)', async () => {
    let answer: ReturnType<typeof openFile> | undefined;
    let whenKept: unknown[] = [];
    const { main } = await launch({}, (served) => {
      answer = openFile(A, '/r/a.ts', null, { from: { file: '/r/doc.md' } });
      whenKept = served.callsOf('files.follow');
    });
    expect(answer).toBeNull();
    expect(whenKept).toEqual([]);
    expect(main.callsOf('files.follow')).toEqual([{ appSessionId: bareOf(A), path: '/r/a.ts', from: { file: '/r/doc.md' } }]);
    expect(paramsOf(filesOf(A)[0].id)).toEqual({ file: '/r/a.ts', line: null, preview: true }); // nothing of the source on the tab
  });

  // UX wave U6b-4b (S2): a relative path is resolved when the open is asked, with the record known then; an open kept with
  // its path still relative is resolved again when it is made, with the record that arrived in between
  it('a relative open made before the read resolves with the record it finds: then, or when it is made (S2)', async () => {
    await launch({}, () => {
      const records = new Map(useSessions.getState().records);
      records.delete(A);
      records.set(B, record(B, { directory: '/b' }));
      useSessions.setState({ records });
      expect(openFile(A, 'docs/./a.ts', 2)).toBeNull();
      expect(openFile(B, 'x.ts')).toBeNull();
      useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/r' })).set(B, record(B, { directory: '/moved' })) }));
    });
    expect(filesOf(A).map((tab) => paramsOf(tab.id))).toEqual([{ file: '/r/docs/a.ts', line: 2, preview: true }]);
    expect(filesOf(B).map((tab) => paramsOf(tab.id))).toEqual([{ file: '/b/x.ts', line: null, preview: true }]);
  });
});

// ---- the read of a layout (sequences 5 and 8) ----------------------------------------------------------------------------

describe('the read of a stored layout', () => {
  async function launch(values: Record<string, unknown>) {
    resetPanelStores({ hydrated: false });
    unregisterFiles = registerPanelTool(filesTool); // the reset forgot every registration
    const bridge = heldBridge(persisted(values));
    offs.push(connectPanelHost());
    await hydrateHeld(bridge);
    await settle();
    return bridge;
  }

  it('a pinned tab that holds a file (the older build’s pin) is the pinned tree-only tab, and what the read changed is written back', async () => {
    const pinned = { id: 'files:pinned', toolId: 'files', pinned: true };
    const bridge = await launch({ 'panel.pinned': [pinned], 'panelTools.params': { version: 1, params: { [pinned.id]: { file: '/r/a.ts', line: 2 } } } });
    expect(pinIds()).toEqual([pinned.id]);
    expect(paramsOf(pinned.id)).toBeUndefined();
    expect(bridge.written('panelTools.params')).toEqual({ version: 1, params: {} });
  });

  it('a side tab whose file a main tab holds is dropped and the main tab kept; the list is written back', async () => {
    const side = { id: 'files:side', toolId: 'files', pinned: false };
    const strip = openTab(mainShowing(A), { kind: 'file', path: '/r/a.ts', line: null, appSessionId: A, machine: TEST_MACHINE });
    const bridge = await launch({ 'main.tabs': storedMain(strip), [`panel.${A}`]: { tabs: [side], activeTabId: side.id }, 'panelTools.params': { version: 1, params: { [side.id]: { file: '/r/a.ts', line: null } } } });
    expect(mainFiles()).toEqual([KEY('/r/a.ts')]);
    expect(filesOf(A)).toEqual([]);
    expect(bridge.sets.map((set) => set.key)).toContain(`panel.${A}`);
    expect(bridge.written(`panel.${A}`)).toBeNull(); // no list is stored for a session with none
  });

  it('a restored tab whose params this build cannot read is the tree; one whose file is refused shows the refusal and stays', async () => {
    const odd = { id: 'files:odd', toolId: 'files', pinned: false };
    const refused = { id: 'files:refused', toolId: 'files', pinned: false };
    await launch({ [`panel.${A}`]: { tabs: [odd, refused], activeTabId: odd.id }, 'panelTools.params': { version: 1, params: { [odd.id]: { path: '/r/a.ts', other: true }, [refused.id]: { file: '/r/x.ts', line: null } } } });
    mainFor({}, { refused: ['/r/x.ts'] });
    render(<TestHost />);
    await waitFor(() => expect(document.querySelector('[data-files-tab]')?.getAttribute('data-file')).toBe(''));
    expect(screen.getByRole('tree')).toBeTruthy();
    act(() => panelHost.selectTab(refused.id));
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    expect(document.querySelector('[data-files-tab]')!.getAttribute('data-file')).toBe('/r/x.ts');
    expect(filesOf(A).map((tab) => tab.id)).toEqual([odd.id, refused.id]);
  });
});

// ---- an open the agent asked for (UX wave U6e, decision 19; sequence W9) --------------------------------------------------

// UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, K2; UC-14): the source of a link is
// held in memory alone, so what layout.json holds after an open through a link is what a plain open of the path leaves.
describe('an open through a link stores what a plain open stores (U6b-4c, K2)', () => {
  // A launch over an empty layout, one open, and the quit: every key as layout.json then holds it, the file's tab id named
  async function stored(open: () => void) {
    resetPanelStores({ hydrated: false });
    unregisterFiles = registerPanelTool(filesTool); // the reset forgot every registration
    const main = mainFor({ '/r/a.ts': 'a\n' });
    const bridge = heldBridge(persisted({}));
    const stop = persistLayout(bridge.client);
    const off = connectPanelHost();
    await hydrateHeld(bridge);
    await settle();
    act(open);
    await settle();
    const [tab] = filesOf(A);
    stop(); // the quit: what is pending is written
    off();
    const written = Object.fromEntries(bridge.sets.map((set) => [set.key, set.value]));
    return { main, tab, layout: JSON.stringify(written).split(tab.id).join('files:the-tab') };
  }

  it('main.tabs, the session’s side list and panelTools.params hold after a followed open what they hold after a plain one', async () => {
    const followed = await stored(() => void openFile(A, '/r/a.ts', 3, { from: { file: '/r/docs/guide.md' } }));
    expect(followed.main.callsOf('files.follow')).toEqual([{ appSessionId: bareOf(A), path: '/r/a.ts', from: { file: '/r/docs/guide.md' } }]);
    const plain = await stored(() => void openFile(A, '/r/a.ts', 3));
    expect(plain.main.callsOf('files.follow')).toEqual([]);
    expect(followed.layout).toContain('files:the-tab'); // the file's tab was written
    expect(followed.layout).toBe(plain.layout);
    expect(followed.layout).not.toContain('guide.md');
  });
});

describe('an open the agent asked for (U6e)', () => {
  const OUT = '/elsewhere/chosen.txt';
  const granted = new Set<string>();
  const named = new Set<string>();
  let main: ReturnType<typeof mainFor>;
  beforeEach(() => {
    granted.clear();
    named.clear();
    main = mainFor({ [OUT]: 'chosen\n', '/r/a.ts': 'a\n' }, { outside: { granted, named } });
  });
  const entry = () => useViewer.getState().entries.get(KEY(OUT));
  const readsOf = (path: string) => main.callsOf('files.read').filter((input) => input.path === path);

  it('W9: marks the tab it opens; its reads carry agent, and a file only chosen shows the refusal; the person’s open removes the mark and shows it', async () => {
    granted.add(OUT);
    render(<TestHost />);
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    const [tab] = filesOf(A);
    expect(paramsOf(tab.id)).toEqual({ file: OUT, line: null, preview: true, agent: true });
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    expect(readsOf(OUT).length).toBeGreaterThan(0);
    expect(readsOf(OUT).every((input) => input.agent === true && input.named === true)).toBe(true);
    act(() => void openFile(A, OUT)); // the person's click
    expect(paramsOf(tab.id)).toEqual({ file: OUT, line: null, preview: true });
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', text: 'chosen\n' }));
    expect(readsOf(OUT).at(-1)).not.toHaveProperty('agent');
  });

  it('W9: a file the transcript names opens under the mark', async () => {
    named.add(OUT);
    render(<TestHost />);
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', agent: true }));
  });

  it('W9: with a tab of the file open, the agent’s show brings it into view at its line, writes no mark and reads nothing', async () => {
    granted.add(OUT);
    render(<TestHost />);
    act(() => void openFile(A, OUT, 2, { keep: true }));
    const [tab] = filesOf(A);
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    act(() => void openFile(A, '/r/a.ts')); // another tab in view
    expect(inView(A)).not.toContain(tab.id);
    await settle();
    const reads = readsOf(OUT).length;
    act(() => void openFile(A, OUT, 5, { asked: 'agent' }));
    expect(inView(A)).toEqual([tab.id]);
    expect(paramsOf(tab.id)).toEqual({ file: OUT, line: 5 });
    await settle();
    expect(readsOf(OUT)).toHaveLength(reads);
    expect(entry()).toMatchObject({ status: 'ready', agent: false });
  });

  it('W9: with a main tab of the file, the agent’s show selects it and reads nothing', async () => {
    granted.add(OUT);
    act(() => void openFile(A, OUT, null, { main: true }));
    act(() => useViewer.getState().mount(KEY(OUT), { appSessionId: A, path: OUT, line: null }));
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    act(() => useLayout.getState().activateTab(`session:${A}`));
    const reads = readsOf(OUT).length;
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    expect(activeTab(useLayout.getState().main)?.id).toBe(KEY(OUT));
    await settle();
    expect(readsOf(OUT)).toHaveLength(reads);
    expect(filesOf(A)).toEqual([]);
  });

  // Review finding 2 (a): the agent's show of a tab drawn again at the line it had sends no read either, for a tab beside
  // the chat and a main tab alike; a person's open of it afterwards reads it again, as today.
  it('W9: the agent’s show of a hidden side tab at its own line reads nothing when the tab is drawn again; the person’s open then reads', async () => {
    granted.add(OUT);
    render(<TestHost />);
    act(() => void openFile(A, OUT, null, { keep: true }));
    const [tab] = filesOf(A);
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    act(() => void openFile(A, '/r/a.ts')); // another tab in view
    expect(inView(A)).not.toContain(tab.id);
    await settle();
    const reads = readsOf(OUT).length;
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    expect(inView(A)).toEqual([tab.id]);
    await settle();
    expect(document.querySelector(`[data-file-viewer][data-path="${OUT}"]`)).not.toBeNull(); // drawn again
    expect(readsOf(OUT)).toHaveLength(reads);
    act(() => void openFile(A, '/r/a.ts'));
    await settle();
    act(() => void openFile(A, OUT)); // the person's open
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(reads + 1));
  });

  it('W9: the agent’s show of a main tab drawn again reads nothing', async () => {
    granted.add(OUT);
    function MainFile() {
      const tab = useLayout((s) => activeTab(s.main));
      return tab?.kind === 'file' ? <FileViewer tab={tab} /> : null;
    }
    render(<MainFile />);
    act(() => void openFile(A, OUT, null, { main: true }));
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    act(() => useLayout.getState().activateTab(`session:${A}`));
    await settle();
    expect(document.querySelector('[data-file-viewer]')).toBeNull();
    const reads = readsOf(OUT).length;
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    expect(activeTab(useLayout.getState().main)?.id).toBe(KEY(OUT));
    await settle();
    expect(document.querySelector('[data-file-viewer]')).not.toBeNull(); // drawn again
    expect(readsOf(OUT)).toHaveLength(reads);
  });

  // The panel's finding 1 (decision 19): where the agent's show makes a view read fresh bytes (a tab with no entry, a
  // restored one or one whose entry was evicted; a main tab it retargets to its own session), the read carries `agent`, so
  // a grant alone admits nothing. Each asserts the request the daemon receives.
  const MAIN_FILE = () => {
    const tab = useLayout((s) => activeTab(s.main));
    return tab?.kind === 'file' ? <FileViewer tab={tab} /> : null;
  };
  const agentsRead = (appSessionId: AppSessionId) => ({ appSessionId: bareOf(appSessionId), path: OUT, offset: 0, length: FILES_READ_DEFAULT_LENGTH, hash: true, named: true, agent: true });

  // A main tab restored with the layout, its entry not read yet, drawn by the main area; `held` gates every read of OUT.
  const restoredMain = async (held?: Promise<void>) => {
    resetPanelStores({ hydrated: false });
    unregisterFiles = registerPanelTool(filesTool);
    const strip = openTab(openTab(mainShowing(A), { kind: 'file', path: OUT, line: null, appSessionId: A, machine: TEST_MACHINE }), { kind: 'session', appSessionId: A });
    const bridge = heldBridge(persisted({ 'main.tabs': storedMain(strip) }));
    offs.push(connectPanelHost());
    await hydrateHeld(bridge);
    await settle();
    granted.add(OUT);
    main = mainFor({ [OUT]: 'chosen\n' }, { outside: { granted, named }, ...(held ? { held: new Map([[OUT, held]]) } : {}) });
    render(<MAIN_FILE />);
    expect(entry()).toBeUndefined();
  };
  // The person's open of the tab still drawn at its line: the entry's reads become the person's (the task review's
  // finding 1), so the person's grant admits the file.
  const personsOpenTakesItBack = async (open: () => void) => {
    const reads = readsOf(OUT).length;
    act(open);
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(reads + 1));
    expect(readsOf(OUT).at(-1)).not.toHaveProperty('agent');
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', text: 'chosen\n', agent: false }));
    expect(document.querySelector('[data-refusal]')).toBeNull();
  };

  it('W9: the agent’s show of a restored main tab with no entry reads with agent; its show at another line keeps the refusal; the person’s open then admits it', async () => {
    await restoredMain();
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    expect(activeTab(useLayout.getState().main)?.id).toBe(KEY(OUT));
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(1));
    expect(readsOf(OUT)[0]).toEqual(agentsRead(A));
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull()); // a grant alone admits nothing
    // the task review's finding 2: the agent's show again, at another line, is still the agent's
    act(() => void openFile(A, OUT, 7, { asked: 'agent' }));
    expect(activeTab(useLayout.getState().main)).toMatchObject({ id: KEY(OUT), line: 7 });
    await settle();
    await settle();
    expect(readsOf(OUT).every((input) => input.agent === true)).toBe(true);
    expect(entry()).toMatchObject({ status: 'error', agent: true, line: 7 });
    expect(document.querySelector('[data-refusal]')).not.toBeNull();
    await personsOpenTakesItBack(() => void openFile(A, OUT, 7, { main: true }));
  });

  it('W9: the person’s open of a restored main tab while the agent’s first read is out supersedes it and admits the file', async () => {
    const gate = deferred<void>();
    await restoredMain(gate.promise);
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(1));
    expect(readsOf(OUT)[0]).toEqual(agentsRead(A));
    act(() => void openFile(A, OUT, null, { main: true })); // the person's open, the agent's read still out
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(2));
    expect(readsOf(OUT)[1]).not.toHaveProperty('agent');
    gate.resolve();
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', text: 'chosen\n', agent: false }));
    await settle();
    expect(document.querySelector('[data-refusal]')).toBeNull();
  });

  // An evicted side entry of the person's kept tab; `held` gates every read of OUT from the agent's show on.
  const evictedSide = async (held?: Promise<void>) => {
    granted.add(OUT);
    render(<TestHost />);
    act(() => void openFile(A, OUT, null, { keep: true })); // the person's tab
    const [tab] = filesOf(A);
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    act(() => void openFile(A, '/r/a.ts')); // another tab in view
    await settle();
    // the cap's eviction: the tab stays, its entry goes
    act(() => useViewer.setState((s) => ({ entries: new Map([...s.entries].filter(([key]) => key !== KEY(OUT))) })));
    expect(entry()).toBeUndefined();
    if (held) main = mainFor({ [OUT]: 'chosen\n', '/r/a.ts': 'a\n' }, { outside: { granted, named }, held: new Map([[OUT, held]]) });
    return tab;
  };

  it('W9: the agent’s show of a side tab whose entry was evicted reads with agent; the person’s open then admits it', async () => {
    const tab = await evictedSide();
    const reads = readsOf(OUT).length;
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    expect(inView(A)).toEqual([tab.id]);
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(reads + 1));
    expect(readsOf(OUT).at(-1)).toEqual(agentsRead(A));
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    await personsOpenTakesItBack(() => void openFile(A, OUT));
  });

  it('W9: the person’s open of a side tab whose entry was evicted, while the agent’s read is out, supersedes it and admits the file', async () => {
    const gate = deferred<void>();
    await evictedSide(gate.promise);
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    await waitFor(() => expect(readsOf(OUT).at(-1)).toEqual(agentsRead(A)));
    const reads = readsOf(OUT).length;
    act(() => void openFile(A, OUT)); // the person's open, the agent's read still out
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(reads + 1));
    expect(readsOf(OUT).at(-1)).not.toHaveProperty('agent');
    gate.resolve();
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', text: 'chosen\n', agent: false }));
    await settle();
    expect(document.querySelector('[data-refusal]')).toBeNull();
  });

  // The task review's finding 2: an agent's show that draws nothing again leaves no mark for a later mount.
  it('W9: the agent’s show of a main tab drawn at its line leaves no mark: the person’s return to it after its entry goes reads as the person’s', async () => {
    granted.add(OUT);
    render(<MAIN_FILE />);
    act(() => void openFile(A, OUT, null, { main: true }));
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    act(() => void openFile(A, OUT, null, { asked: 'agent' })); // drawn already, at its line: no mount follows
    await settle();
    act(() => useLayout.getState().activateTab(`session:${A}`));
    await settle();
    act(() => useViewer.setState((s) => ({ entries: new Map([...s.entries].filter(([key]) => key !== KEY(OUT))) })));
    const reads = readsOf(OUT).length;
    act(() => useLayout.getState().activateTab(KEY(OUT))); // the person's click on the tab
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(reads + 1));
    expect(readsOf(OUT).at(-1)).not.toHaveProperty('agent');
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', agent: false }));
  });

  // The task review's fix wave 2 (decision 19: "the first open of that file by the person (a click, Open File…, a move of
  // the tab) removes the mark and reads again"): a person's click on the file's tab, in either strip, is that open.
  it('W9: the person’s click on a main file tab the agent’s show marked, its entry kept, reads as the person’s and admits it', async () => {
    await restoredMain();
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    expect(readsOf(OUT).every((input) => input.agent === true)).toBe(true);
    act(() => useLayout.getState().activateTab(`session:${A}`)); // the person goes to the chat
    await settle();
    expect(document.querySelector('[data-file-viewer]')).toBeNull();
    expect(entry()).toMatchObject({ status: 'error', agent: true }); // kept
    const fileTab = allTabs(useLayout.getState().main).find((tab) => tab.id === KEY(OUT))!;
    render(<MainTab tab={fileTab} pane={0} domId="tab-out" active={false} stop onKeyDown={() => {}} />);
    await personsOpenTakesItBack(() => fireEvent.click(screen.getByRole('tab', { name: /chosen\.txt/ })));
  });

  it('W9: the person’s click on a side tab the agent’s open marked, its entry kept, removes the mark, reads as the person’s and admits it', async () => {
    granted.add(OUT);
    render(<TestHost />);
    act(() => void openFile(A, '/r/a.ts', null, { keep: true })); // the person's own tab
    const [mine] = filesOf(A);
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    const marked = filesOf(A).find((tab) => tab.id !== mine.id)!;
    expect(paramsOf(marked.id)).toMatchObject({ agent: true });
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    act(() => panelHost.selectTab(mine.id)); // the person's own tab in view; the marked one's entry is kept
    await settle();
    expect(entry()).toMatchObject({ status: 'error', agent: true });
    const strip = document.querySelector('[data-side-strip]') as HTMLElement;
    await personsOpenTakesItBack(() => fireEvent.click(within(strip.querySelector(`[data-tab-id="${marked.id}"]`) as HTMLElement).getByRole('tab')));
    expect(paramsOf(marked.id)).not.toHaveProperty('agent');
  });

  // Session tabs (2026-12-22, Bindings 2 and 6): the show of another session's agent is a tab of that session's space
  it('W9: another session’s agent showing the file touches no main tab of this one’s, and is read with agent once its own space is shown', async () => {
    granted.add(OUT);
    render(<><MAIN_FILE /><TestHost /></>);
    act(() => void openFile(A, OUT, null, { main: true })); // the person's main tab, under session A
    await waitFor(() => expect(entry()?.status).toBe('ready'));
    const reads = readsOf(OUT).length;
    act(() => void openFile(B, OUT, null, { asked: 'agent' })); // session B's agent shows the same file
    expect(activeTab(useLayout.getState().main)).toMatchObject({ id: KEY(OUT), appSessionId: A });
    await settle();
    expect(readsOf(OUT)).toHaveLength(reads);
    expect(entry()).toMatchObject({ status: 'ready', appSessionId: A, agent: false });
    act(() => useLayout.getState().goTo(B));
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(reads + 1));
    expect(readsOf(OUT).at(-1)).toEqual(agentsRead(B));
  });

  // Review finding 2 (b): the mark removed while the marked first read is out: that read lands nowhere, and the file is read
  // again without the mark.
  it('W9: the person’s open while the marked first read is in flight reads again without the mark and shows the file', async () => {
    granted.add(OUT);
    const gate = deferred<void>();
    main = mainFor({ [OUT]: 'chosen\n' }, { outside: { granted, named }, held: new Map([[OUT, gate.promise]]) });
    render(<TestHost />);
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(1));
    expect(readsOf(OUT)[0].agent).toBe(true);
    act(() => void openFile(A, OUT)); // the person's click, the marked read still out
    await waitFor(() => expect(readsOf(OUT)).toHaveLength(2));
    expect(readsOf(OUT)[1]).not.toHaveProperty('agent');
    gate.resolve();
    await waitFor(() => expect(entry()).toMatchObject({ status: 'ready', text: 'chosen\n', agent: false }));
    await settle();
    expect(entry()?.status).toBe('ready');
    expect(document.querySelector('[data-refusal]')).toBeNull();
  });

  it('the mark goes with keep, with a person’s open that reuses the tab, and is never written on a person’s open', () => {
    act(() => void openFile(A, OUT, null, { asked: 'agent' }));
    const [tab] = filesOf(A);
    act(() => keep(tab.id));
    expect(paramsOf(tab.id)).toEqual({ file: OUT, line: null });
    act(() => void openFile(A, '/r/a.ts')); // a new preview tab
    const preview = filesOf(A)[1];
    act(() => void openFile(A, '/elsewhere/other.txt', null, { asked: 'agent' })); // the agent's open reuses the preview tab
    expect(paramsOf(preview.id)).toEqual({ file: '/elsewhere/other.txt', line: null, preview: true, agent: true });
    act(() => void openFile(A, '/r/b.ts')); // the person's open reuses it in turn
    expect(paramsOf(preview.id)).toEqual({ file: '/r/b.ts', line: null, preview: true });
    act(() => void openFile(A, '/elsewhere/third.txt', null, { asked: 'agent', keep: true }));
    expect(paramsOf(filesOf(A).at(-1)!.id)).not.toHaveProperty('agent');
  });

  it('the mark is kept by a relaunch, and the restored tab’s reads carry it', async () => {
    const side = { id: 'files:agent', toolId: 'files', pinned: false };
    resetPanelStores({ hydrated: false });
    unregisterFiles = registerPanelTool(filesTool);
    const bridge = heldBridge(persisted({ [`panel.${A}`]: { tabs: [side], activeTabId: side.id }, 'panelTools.params': { version: 1, params: { [side.id]: { file: OUT, line: null, agent: true } } } }));
    offs.push(connectPanelHost());
    await hydrateHeld(bridge);
    await settle();
    expect(paramsOf(side.id)).toEqual({ file: OUT, line: null, agent: true });
    granted.add(OUT);
    main = mainFor({ [OUT]: 'chosen\n' }, { outside: { granted, named } });
    render(<TestHost />);
    await waitFor(() => expect(document.querySelector('[data-refusal]')).not.toBeNull());
    expect(readsOf(OUT).every((input) => input.agent === true)).toBe(true);
  });
});

// ---- the viewer's prune (Decision 20a; sequence 3) -----------------------------------------------------------------------

describe('the viewer’s prune counts the files beside the chat', () => {
  it('keeps the entry of a file a side tab holds while another tab is in view, and drops it when the tab goes', async () => {
    render(<TestHost />);
    act(() => void openFile(A, '/r/a.ts', null, { keep: true }));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY('/r/a.ts'))?.status).toBe('ready'));
    const [first] = filesOf(A);
    act(() => void openFile(A, '/r/b.ts'));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY('/r/b.ts'))?.status).toBe('ready'));
    expect(inView(A)).not.toContain(first.id);
    expect(useViewer.getState().entries.has(KEY('/r/a.ts'))).toBe(true);
    act(() => useLayout.getState().updatePanelTabs(A, (refs) => refs.filter((ref) => ref.id !== first.id)));
    expect(useViewer.getState().entries.has(KEY('/r/a.ts'))).toBe(false);
    expect(useViewer.getState().entries.has(KEY('/r/b.ts'))).toBe(true);
  });

  it('a preview tab replaced while its first file loads: the late answer lands nowhere and no entry of it stays', async () => {
    const gate = deferred<void>();
    mainFor({ '/r/a.ts': 'a\n', '/r/b.ts': 'b\n' }, { held: new Map([['/r/a.ts', gate.promise]]) });
    render(<TestHost />);
    act(() => void openFile(A, '/r/a.ts'));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY('/r/a.ts'))?.status).toBe('loading'));
    act(() => void openFile(A, '/r/b.ts'));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY('/r/b.ts'))?.status).toBe('ready'));
    gate.resolve();
    await settle();
    expect(document.querySelector('[data-file-viewer]')!.getAttribute('data-path')).toBe('/r/b.ts');
    expect(useViewer.getState().entries.has(KEY('/r/a.ts'))).toBe(false);
  });
});

// ---- a framed file's move (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, sequence 8) ---

describe('a framed file moved to the main area', () => {
  it('a move keeps the token, and the file is not read again', async () => {
    const main = mainFor({ '/r/ledger.pdf': '%PDF-1.4 invented\n' });
    useLayout.setState({ ...showing(EMPTY_STRIP, A) }); // no chat to draw: the main area is the file's alone
    registerSlot('panelHost', PanelHost);
    offs.push(resetSlots);
    render(<QueryClientProvider client={queryClient}><TabBodies><MainArea /><PanelRegion /></TabBodies></QueryClientProvider>);
    act(() => void openFile(A, '/r/ledger.pdf'));
    await waitFor(() => expect(useViewer.getState().entries.get(KEY('/r/ledger.pdf'))?.frame?.status).toBe('ready'));
    const url = frameUrl(frameToken(1), 'ledger.pdf');
    const frame = () => document.querySelector('[data-artifact-frame="pdf"]');
    expect(frame()!.getAttribute('src')).toContain(url);
    const [side] = filesOf(A);
    const beside = frame()!;
    act(() => void moveTab(side!.id, { place: 'main' }));
    await settle();
    expect(filesInMain()).toEqual([side!.id]);
    expect(frame(), 'the same element, in the main area').toBe(beside);
    expect(main.callsOf('layout.frameFile')).toHaveLength(1);
    expect(main.callsOf('layout.releaseFrame')).toEqual([]);
    expect(main.callsOf('files.read')).toHaveLength(1);
  });
});
