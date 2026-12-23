// A framed file beside the chat that is not in view (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md,
// "What a frame keeps and loses", the row "A hide"; Decision Log 29): with the Files tree standing in the file's place, or
// with the panel collapsed, the file's body stays mounted, and its frame's element is not in the document. Shown again, a
// video is at the time it left, paused. The other kinds (a sound, an HTML page, a PDF, a named file) go the same way:
// main-out-of-view.test.tsx holds them to it. Main's commands are the fake disk's (`installDisk`); every path and byte here
// is invented.
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectCodeEvents } from '../../../ipc/events';
import { registerPanelTool } from '../../../panel/host';
import { useLayout } from '../../../stores/layout';
import { installDisk } from '../../../test-support/code-disk';
import { A, resetPanelStores, TestHost } from '../../../test-support/panel';
import { openFile, resetKeptOpens } from '../open-file';
import { useViewer } from '../viewer/viewer-store';
import { filesTool } from './FilesTool';
import { useFiles } from './store';
import { resetTreeState } from './tree-state';

const VIDEO = '/r/tide.webm';

const ELEMENTS = 'iframe, video, audio';
const toggle = () => document.querySelector<HTMLElement>('[data-files-tree-toggle]')!;
const treePlace = () => document.querySelector('[data-files-tree]')?.getAttribute('data-place') ?? null;

// UX wave U6b-2: happy-dom knows no `maws-artifact:` scheme, so a file's frame only takes its URL (child-frame navigation off)
beforeAll(() => void ((window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true));
const offs: (() => void)[] = [];
beforeEach(() => {
  resetPanelStores();
  resetKeptOpens();
  resetTreeState();
  useViewer.getState().reset();
  useFiles.getState().reset();
  installDisk({ [VIDEO]: 'invented clip bytes' });
  offs.push(registerPanelTool(filesTool), connectCodeEvents());
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  resetKeptOpens();
  vi.restoreAllMocks();
});

// The video beside A's chat, its frame drawn
async function openBeside() {
  act(() => void openFile(A, VIDEO, null));
  await waitFor(() => expect(document.querySelector('[data-files-tab]')?.getAttribute('data-file')).toBe(VIDEO));
  await waitFor(() => expect(useViewer.getState().entries.get(`file:${TEST_MACHINE}:${VIDEO}`)?.frame?.status).toBe('ready'));
}

// The two hides that keep the file's body mounted, each with its showing again. A tab of happy-dom measures 0 wide, too
// narrow for the tree and the file both, so the tree's button shows the tree in the file's place.
const HIDES = {
  'the tree in the file’s place': {
    hide: () => {
      fireEvent.click(toggle());
      expect(treePlace()).toBe('instead');
    },
    show: () => {
      fireEvent.click(toggle());
      expect(treePlace()).toBeNull();
    },
  },
  'the panel collapsed': {
    hide: () => act(() => useLayout.getState().setPanel({ collapsed: true })),
    show: () => act(() => useLayout.getState().setPanel({ collapsed: false })),
  },
};
const each = Object.keys(HIDES) as (keyof typeof HIDES)[];

describe('a framed file beside the chat that is not in view', () => {
  it.each(each)('with %s, no element of a video is in the document; shown again it is at the time it left, paused', async (how) => {
    const play = vi.spyOn(window.HTMLMediaElement.prototype, 'play');
    render(<TestHost />);
    await openBeside();
    const media = document.querySelector<HTMLVideoElement>('video')!;
    expect(media).not.toBeNull();
    Object.defineProperty(media, 'currentTime', { value: 12.5, writable: true, configurable: true });
    fireEvent.timeUpdate(media);
    HIDES[how].hide();
    expect(document.querySelector('[data-file-viewer]'), 'the file’s body stays mounted').not.toBeNull();
    expect(document.querySelector(ELEMENTS), 'no frame, video or audio element').toBeNull();
    HIDES[how].show();
    const shown = await waitFor(() => {
      const element = document.querySelector<HTMLVideoElement>('video');
      expect(element).not.toBeNull();
      return element!;
    });
    expect(shown).not.toBe(media);
    Object.defineProperty(shown, 'currentTime', { value: 0, writable: true, configurable: true });
    Object.defineProperties(shown, { videoWidth: { value: 160 }, videoHeight: { value: 120 } });
    fireEvent.loadedMetadata(shown);
    expect(shown.currentTime).toBe(12.5);
    expect(shown.paused).toBe(true);
    expect(play).not.toHaveBeenCalled();
  });
});
