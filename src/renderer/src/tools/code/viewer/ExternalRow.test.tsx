// P5 O7 M4: the viewer's Open externally on a lane B session on another machine would open the file on that machine's
// desktop. P5 O7 M5a (A10): it opens a copy of the file here instead (`remote.openCopy`), saying where the file is. A
// session on this Mac asks for the file itself (FrameBody.test.tsx).
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import { LAYOUT_DEFAULTS } from '@shared/ipc/schema/layout';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { ipc } from '../../../ipc/client';
import { applyRemoteSession, resetRemoteLaneBStore } from '../../../lane-b/remote-session';
import { remoteSessionState } from '../../../lane-b/test-support/remote-session';
import { useLayout } from '../../../stores/layout';
import { useMachines } from '../../../stores/machines';
import { ok } from '../../../test-support/code';
import { installDisk, leaveRl2, overRl2 } from '../../../test-support/code-disk';
import { accessibleDescription } from '../../../test-support/accessible-text';
import { useFiles } from '../files/store';
import { fileKey } from '../files/tabs';
import { forgetOpenedThere, openedThere } from '../files/elsewhere';
import { ExternalRow, OpenExternally, rowWords } from './ExternalRow';
import { FileViewer } from './FileViewer';
import { useViewer, type EntryFrame, type ViewerEntry } from './viewer-store';
import { showing } from '../../../test-support/spaces';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  resetRemoteLaneBStore();
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
});

describe('Open externally', () => {
  it('opens a copy here of a file of another machine’s lane B session, saying where the file is', () => {
    const invoke = vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { opened: true, message: null } } as never);
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    useMachines.getState().applyRoster([
      { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-31T10:00:00Z', generation: 0 },
      { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00Z', generation: 0 },
    ]);
    applyRemoteSession(remoteSessionState(REMOTE));
    render(<OpenExternally appSessionId={REMOTE} path="/r/doc.pdf" />);
    const button = screen.getByRole<HTMLButtonElement>('button', { name: 'Open externally' });
    expect(button.disabled).toBe(false);
    expect(accessibleDescription(button)).toBe('Opens a copy of this file from mini on this Mac'); // board ticket 815: its tip's words
    expect(screen.getByText('on mini')).toBeTruthy();
    fireEvent.click(button);
    expect(invoke).toHaveBeenCalledExactlyOnceWith('remote.openCopy', { machine: OTHER_MACHINE, source: { appSessionId: REMOTE, path: '/r/doc.pdf' } });
  });

  it('says why a copy was not opened', async () => {
    vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { opened: false, message: 'too large to copy from mini' } } as never);
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    render(<OpenExternally appSessionId={REMOTE} path="/r/big.mov" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open externally' }));
    expect((await screen.findByRole('alert')).textContent).toContain('too large to copy from mini');
  });

  // UX wave U6b-4b (M3; decision 9, L11): the line under the button reads the first sentence of the refusal's cause
  it('a refused open of a local session’s file that is gone reads the first sentence of its cause', async () => {
    vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: false, error: { code: 'internal', message: 'not found: /r/doc.pdf' } } as never);
    render(<OpenExternally appSessionId={addressOf(TEST_MACHINE, 'app-l' as AppSessionId)} path="/r/doc.pdf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open externally' }));
    expect((await screen.findByRole('alert')).textContent).toBe('No file at this path.');
  });

  it('the line is drawn from the failure kept, so a roster that arrives after the click names the machine', async () => {
    const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);
    applyRemoteSession(remoteSessionState(REMOTE));
    vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: false, error: { code: 'host_unavailable', message: 'remote.openCopy: machine mini is not reachable' } } as never);
    render(<OpenExternally appSessionId={REMOTE} path="/r/doc.pdf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open externally' }));
    expect((await screen.findByRole('alert')).textContent).toBe(`${OTHER_MACHINE} is not reachable.`); // no roster yet: the ref
    act(() =>
      useMachines.getState().applyRoster([
        { ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: '2026-10-31T10:00:00Z', generation: 0 },
        { ref: OTHER_MACHINE, name: 'mini', local: false, state: 'up', since: '2026-10-31T10:00:00Z', generation: 0 },
      ]),
    );
    expect(screen.getByRole('alert').textContent).toBe('mini is not reachable.');
  });

  it('asks without named for a session on another machine that MAWS does not run there', () => {
    const invoke = vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { opened: true, message: null } } as never);
    const TERMINAL = addressOf(OTHER_MACHINE, 'app-t' as AppSessionId); // no lane B state for it: not a session MAWS runs there
    render(<OpenExternally appSessionId={TERMINAL} path="/r/doc.pdf" />);
    fireEvent.click(screen.getByRole('button', { name: 'Open externally' }));
    expect(invoke).toHaveBeenCalledExactlyOnceWith('files.openExternal', { appSessionId: TERMINAL, path: '/r/doc.pdf' });
  });
});

// UX wave U6f, the branch review (sweep#1; Decision Log 33 (3)): for a session that takes the remote route, Open externally
// carries `open` under the rule a frame's ask follows: only for a path the person opened on that machine this run
// (`openedThere`), as the tab's own reads carry it.
describe('Open externally on another machine, a protected folder opened there (U6f)', () => {
  const T = addressOf(OTHER_MACHINE, 'app-there' as AppSessionId);
  const DOCS = '/home/someone/Documents';
  afterEach(() => {
    leaveRl2();
    forgetOpenedThere();
  });
  const opensWith = (path: string) => {
    const invoke = vi.spyOn(ipc, 'invoke').mockResolvedValue({ ok: true, value: { opened: true, message: null } } as never);
    render(<OpenExternally appSessionId={T} path={path} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open externally' }));
    return invoke;
  };

  it.each(['A', 'B'] as const)('lane %s sends open on the copy of a path under a folder the person opened on that machine this run', (lane) => {
    overRl2(T, {}, lane);
    openedThere(OTHER_MACHINE).add(DOCS);
    expect(opensWith(`${DOCS}/minutes.pdf`)).toHaveBeenCalledExactlyOnceWith('remote.openCopy', { machine: OTHER_MACHINE, source: { appSessionId: T, path: `${DOCS}/minutes.pdf` }, open: true });
  });

  it('the negative case: no open for a path the person did not open there, nor for one that leaves the opened folder by ".."', () => {
    overRl2(T);
    openedThere(OTHER_MACHINE).add(DOCS);
    for (const path of ['/home/someone/Desktop/minutes.pdf', `${DOCS}/../Desktop/minutes.pdf`]) {
      expect(opensWith(path), path).toHaveBeenCalledExactlyOnceWith('remote.openCopy', { machine: OTHER_MACHINE, source: { appSessionId: T, path } });
      cleanup();
      vi.restoreAllMocks();
    }
  });
});

// UX wave U6b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M5, decision 12; card 3, "True sentences
// now"): a row says why its file is not drawn, and offers Open externally only where the act can work.
describe('what a row says (rowWords)', () => {
  const MiB = 1024 * 1024;
  const LOCAL = addressOf(TEST_MACHINE, 'app-l' as AppSessionId);
  const entryOf = (over: Partial<ViewerEntry> & { frame?: EntryFrame | null } = {}): ViewerEntry => ({
    tabId: 'file:t:/r/tide.mov', appSessionId: LOCAL, artifact: null, path: '/r/tide.mov', status: 'ready', error: null, kind: 'frame', mime: 'video/quicktime', encoding: 'base64',
    bytes: 3 * MiB, loaded: 0, complete: true, text: '', epoch: 1, base64: null, removed: false, updated: 0, sourceView: false, line: null, pendingJump: null, loadingMore: false,
    hash: null, editable: false, dirty: false, saving: false, saveError: null, theirs: null, diskUnusable: null, baseline: 0, loads: 1, pending: 0, readOnly: false, named: false, frame: null,
    locked: null, pin: null, agent: false, textEditable: false, // UX wave U6e's fields of the entry
    said: false, needsOpen: false, offersOpenFile: false, saveSaid: false, checkout: null, // UX wave U6f's
    failure: null, retrying: false, // UX wave U6b-4b's
    ...over,
  });
  const openButton = () => screen.queryByRole('button', { name: 'Open externally' });

  // The word cut (T327, T328): a kind MAWS does not frame reads its kind and its size on one line, above Open externally
  it('a kind MAWS does not frame reads its kind and its size, one line', () => {
    const binary = entryOf({ kind: 'external', path: '/r/data.bin', mime: 'application/octet-stream', bytes: 12 });
    expect(rowWords(binary)).toEqual({ sentence: 'Binary · 12 B', open: true });
    const { unmount } = render(<ExternalRow entry={binary} />);
    expect(screen.getByText('Binary · 12 B')).toBeTruthy();
    expect(document.querySelectorAll('[data-external-row] p')).toHaveLength(1);
    expect(openButton()).toBeNull(); // files.openExternal would not hand it out
    unmount();
    const tiff = entryOf({ kind: 'external', path: '/r/scan.tiff', mime: 'image/tiff', bytes: 2048 });
    expect(rowWords(tiff)).toEqual({ sentence: 'Image · 2.0 KB', open: true });
    render(<ExternalRow entry={tiff} />);
    expect(screen.getByText('Image · 2.0 KB')).toBeTruthy();
    expect(screen.queryByText('2.0 KB')).toBeNull(); // no size line of its own
    expect(screen.queryByText(/open outside MAWS/)).toBeNull();
    expect(openButton()).not.toBeNull();
  });

  it('an ask answered unframed draws the failure body, not a row', async () => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), hydrated: true });
    installDisk({ '/r/ledger.pdf': '%PDF-1.4 invented\n' }, { frames: () => ok({ status: 'row', why: 'unframed' }) });
    render(<FileViewer tab={{ id: fileKey(TEST_MACHINE, '/r/ledger.pdf'), kind: 'file', path: '/r/ledger.pdf', line: null, appSessionId: LOCAL, machine: TEST_MACHINE, pinned: false }} />);
    await waitFor(() => expect(screen.getByText('This file stopped loading.')).toBeTruthy()); // the word cut (N12)
    expect(screen.getByRole('button', { name: 'Open again' })).toBeTruthy();
    expect(document.querySelector('[data-external-row]')).toBeNull();
    useViewer.getState().reset();
  });
});
