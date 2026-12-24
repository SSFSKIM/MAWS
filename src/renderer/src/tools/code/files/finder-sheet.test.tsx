// Esc in Go to file's field at full width (UX wave U6b-3b, docs/doperpowers/plans/2026-11-17-ux-wave-U6b-3b-go-to-file.md,
// Decision Log 15, the branch review's findings): with nothing to give the keyboard back to, the key is still the field's,
// so nothing else in the page that listens for Esc takes it. In a narrow window, where the side column is a sheet, the
// scenes G8 and G9 of e2e/code-tools.spec.ts hold Esc and Enter to the rest of it. The shell drawn whole, with the real
// Files. Invented paths.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FilesEntry } from '@shared/ipc/schema/files';
import { record } from '../../../../../../test/support/builders';
import { Shell } from '../../../app/Shell';
import { registerSlot, resetSlots } from '../../../app/slots';
import { connectCodeEvents } from '../../../ipc/events';
import { queryClient } from '../../../ipc/query';
import { connectPanelHost, registerPanelTool } from '../../../panel/host';
import { PanelHost } from '../../../panel/PanelHost';
import { resetMarkup, startMarkup, useMarkup } from '../../../markup/session';
import { registerMarkupSurface } from '../../../markup/surface';
import { useLayout } from '../../../stores/layout';
import { useSessions } from '../../../stores/sessions';
import { fail, installFakeMain, ok } from '../../../test-support/code';
import { A, resetPanelStores } from '../../../test-support/panel';
import { installResizeObserver } from '../../../test-support/resize';
import { resetKeptOpens } from '../open-file';
import { FileViewer } from '../viewer/FileViewer';
import { useViewer } from '../viewer/viewer-store';
import { filesTool } from './FilesTool';
import { connectGoToFile } from './finder';
import { showFiles } from './tabs';
import { useFiles } from './store';
import { resetTreeState } from './tree-state';

vi.mock('../../../app/Diagnostics', () => ({ Diagnostics: () => <section aria-label="Diagnostics">diagnostics</section> }));

const APP = '/r/src/app.ts';
const dir = (path: string): FilesEntry => ({ name: path.slice(path.lastIndexOf('/') + 1), path, kind: 'dir', size: 0, mtimeMs: 0, target: null });
const file = (path: string): FilesEntry => ({ ...dir(path), kind: 'file', size: 10 });
const REPO: Record<string, FilesEntry[]> = { '': [dir('/r')], '/r': [dir('/r/src')], '/r/src': [file(APP)] };

// The calls Files makes, answered over the invented folder; the shell's own, answered quietly.
function openMain() {
  return installFakeMain(async (name, input) => {
    if (name === 'layout.get') return ok({ value: null });
    if (name === 'git.watch') return fail('not a git repository');
    if (name === 'fs.workflows') return ok({ runs: [] });
    if (name === 'files.list') {
      const path = (input.path as string | undefined) ?? '';
      const found = REPO[path];
      return found === undefined ? fail(`not found: ${path}`) : ok({ root: path === '' ? null : '/r', path, entries: found, truncated: false });
    }
    return ok();
  });
}

const setWidth = (width: number) => (window as unknown as { happyDOM: { setWindowSize(size: { width: number }): void } }).happyDOM.setWindowSize({ width });

// The virtual list draws rows only in a scroller with a height (happy-dom lays nothing out).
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

const offs: (() => void)[] = [];
beforeEach(() => {
  resetPanelStores();
  resetKeptOpens();
  resetTreeState();
  useFiles.getState().reset();
  useViewer.getState().reset();
  useLayout.setState({ overviewOpen: false });
  installResizeObserver();
  openMain();
  offs.push(connectCodeEvents(), connectPanelHost(), registerPanelTool(filesTool), connectGoToFile());
  registerSlot('panelHost', PanelHost);
  registerSlot('fileTab', FileViewer);
  registerSlot('transcript', () => <div>an invented transcript</div>);
  registerSlot('composer', () => <textarea aria-label="Composer" />);
  registerSlot('newSession', () => <h2>setup</h2>);
  useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/r' })) }));
});
afterEach(() => {
  cleanup();
  resetSlots();
  offs.splice(0).forEach((off) => off());
  vi.unstubAllGlobals();
  resetKeptOpens();
  useViewer.getState().reset();
  resetMarkup(); // no mark-up session held over into the next case
  setWidth(1024);
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Shift' })); // no request held over into the next case
});

function renderShell() {
  return render(
    <QueryClientProvider client={queryClient}>
      <Shell />
    </QueryClientProvider>,
  );
}

const field = () => document.querySelector<HTMLInputElement>('[data-files-filter]');
const esc = () => fireEvent.keyDown(field()!, { key: 'Escape' }); // false when the key was the field's (prevented)

describe('Esc in Go to file’s field (Decision Log 15)', () => {
  it('at full width, a live mark-up session survives an Esc in the empty field with nothing to give the keyboard back to; the same Esc from outside the field ends it', async () => {
    setWidth(1280);
    renderShell();
    let tabId = '';
    act(() => void (tabId = showFiles(A)));
    await waitFor(() => expect(field()).not.toBeNull());
    // a stand-in surface for the side column's tab, registered and started by the mark-up layer's own path
    const scope = { surface: 'panel', tabId } as const;
    const region = document.body.appendChild(document.createElement('div'));
    vi.spyOn(region, 'getBoundingClientRect').mockReturnValue({ left: 300, top: 120, width: 800, height: 500, x: 300, y: 120, right: 1100, bottom: 620, toJSON: () => ({}) } as DOMRect);
    offs.push(registerMarkupSurface(scope, { element: () => region, label: () => 'an invented page', begin: async () => ({ mediaType: 'image/png', data: 'c3RpbGw=', width: 1600, height: 1000 }), end: () => {} }));
    await act(() => startMarkup(scope));
    await waitFor(() => expect(document.querySelector('[data-markup-layer]')).not.toBeNull());
    expect(useMarkup.getState().session).not.toBeNull();
    act(() => field()!.focus()); // no ⌘P: nothing recorded
    expect(document.activeElement).toBe(field());
    expect(esc()).toBe(false); // the field's
    expect(useMarkup.getState().session, 'the mark-up session survives the field’s Esc').not.toBeNull();
    expect(document.activeElement).toBe(field());
    fireEvent.keyDown(document.body, { key: 'Escape' }); // the control: the same key, not from the field
    expect(useMarkup.getState().session).toBeNull();
    region.remove();
  });
});
