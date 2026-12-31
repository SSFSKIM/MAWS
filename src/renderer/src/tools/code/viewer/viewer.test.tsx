// The file viewer (C8c execution document, M2): the kind decision and its caps, the data URL by encoding, the line jump's
// target, and the `fileTab` slot over a fake X2 client (a refusal in words, continuation reads, the line jump, Source,
// the follow-the-file refresh, the no-session tab).
import { EditorView } from '@codemirror/view';
import { isolateHistory } from '@codemirror/commands';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mimeOf } from '@shared/files/mime';
import type { AppSessionId } from '@shared/graph/ids';
import { FILES_READ_DEFAULT_LENGTH } from '@shared/ipc/schema/files';
import { LAYOUT_DEFAULTS, type TabRef } from '@shared/ipc/schema/layout';
import { addressOf, bareOf, machineOf } from '@shared/machine/address';
import { resetRemoteLaneBStore } from '../../../lane-b/remote-session'; // UX wave U6f
import { recordArtifactMachine, resetArtifactMachines } from '../../../artifacts/machines'; // UX wave U6b-4b, the branch review
import { forgetOpenedThere, openedThere } from '../files/elsewhere'; // UX wave U6f
import { forgetStarts } from '../files/remote-chooser'; // UX wave U6f
import { at, OTHER_MACHINE, TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectCodeEvents } from '../../../ipc/events';
import { useLayout } from '../../../stores/layout';
import { useSessions } from '../../../stores/sessions';
import { deferred, fail, installFakeMain, ok } from '../../../test-support/code';
import { openChosen } from '../files/open-chosen';
import { useFiles } from '../files/store';
import { codeTranscriptActions, openFile } from '../open-file';
import { follow, resetFollows } from '../follow'; // UX wave U6b-4c
import { MarkdownView } from './MarkdownView'; // UX wave U6b-4c
import { FLASH_CLASS } from './CodeView';
import { FileBody, FileViewer } from './FileViewer';
import { fakeHash, installDisk, leaveRl2, OUTSIDE_REFUSAL, overRl2, refused, rosterSays, type DiskLink } from '../../../test-support/code-disk';
import { frameUrl } from '@shared/files/framed';
import { installResizeObserver } from '../../../test-support/resize';
import { CODE_CAP, dataUrl, IMAGE_CAP, jumpTarget, kindOf, MARKDOWN_RENDER_CAP } from './kinds';
import { existingViewState, readOnlyReason, useViewer } from './viewer-store';
import { registerPanelTool } from '../../../panel/host'; // UX wave U6b-1: a link opens beside the chat, in a Files tab
import { filesTool } from '../files/FilesTool';
import { currentSet } from '../../../stores/layout-model';
import { accessibleDescription } from '../../../test-support/accessible-text';
import { showing } from '../../../test-support/spaces';
import { mainShowing } from '../../../test-support/panel';
import './CodeView'; // a lazy chunk: loaded with the file, which no limit times (test/support/dom-settled-setup.ts)

// UX wave U6b-2: happy-dom knows no `maws-artifact:` scheme, so a file's frame only takes its URL (child-frame navigation off)
beforeAll(() => void ((window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true));
const text = { encoding: 'utf8' as const };
const binary = { encoding: 'base64' as const };

describe('viewer kinds', () => {
  it('decides every row of the table', () => {
    expect(kindOf({ name: '/r/README.md', mime: 'text/markdown', bytes: 10, ...text })).toBe('markdown');
    expect(kindOf({ name: '/r/a.mdx', mime: 'text/markdown', bytes: 10, ...text })).toBe('markdown');
    expect(kindOf({ name: '/r/a.markdown', mime: 'text/plain', bytes: 10, ...text })).toBe('markdown');
    expect(kindOf({ name: '/r/dot.png', mime: 'image/png', bytes: 70, ...binary })).toBe('image');
    expect(kindOf({ name: '/r/label.svg', mime: 'image/svg+xml', bytes: 300, ...text })).toBe('image');
    // UX wave U6b-2: a PDF, an HTML page, a sound and a video are drawn in a frame, whatever their size
    expect(kindOf({ name: '/r/doc.pdf', mime: 'application/pdf', bytes: 30, ...binary })).toBe('frame');
    expect(kindOf({ name: '/r/page.html', mime: 'text/html', bytes: 30, ...text })).toBe('frame');
    expect(kindOf({ name: '/r/a.mp3', mime: 'audio/mpeg', bytes: 30, ...binary })).toBe('frame');
    expect(kindOf({ name: '/r/a.mov', mime: 'video/quicktime', bytes: 30, ...binary })).toBe('frame');
    expect(kindOf({ name: '/r/long.mp4', mime: 'video/mp4', bytes: CODE_CAP * 40, ...binary })).toBe('frame');
    expect(kindOf({ name: '/r/big.html', mime: 'text/html', bytes: CODE_CAP + 1, ...text })).toBe('frame');
    expect(kindOf({ name: '/r/data.bin', mime: 'application/octet-stream', bytes: 12, ...binary })).toBe('external');
    expect(kindOf({ name: '/r/scan.tiff', mime: 'image/tiff', bytes: 30, ...binary })).toBe('external'); // not drawable inline
    expect(kindOf({ name: '/r/huge.png', mime: 'image/png', bytes: IMAGE_CAP + 1, ...binary })).toBe('external'); // past the image cap
    expect(kindOf({ name: '/r/big.log', mime: 'text/plain', bytes: 20 * 1024 * 1024, ...text })).toBe('head');
    expect(kindOf({ name: '/r/app.ts', mime: 'text/x-typescript', bytes: 900, ...text })).toBe('code');
    expect(kindOf({ name: '/r/long.md', mime: 'text/markdown', bytes: MARKDOWN_RENDER_CAP + 1, ...text })).toBe('code'); // past the render cap
  });

  it('builds the data URL from the read encoding: base64 as is, utf8 base64-encoded from its UTF-8 bytes', () => {
    expect(dataUrl('image/png', 'base64', 'iVBORw0KGgo=')).toBe('data:image/png;base64,iVBORw0KGgo=');
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><text>Ünïcødé — 日本語 é</text></svg>';
    const url = dataUrl('image/svg+xml', 'utf8', svg);
    expect(url.startsWith('data:image/svg+xml;base64,')).toBe(true);
    const bytes = Uint8Array.from(atob(url.slice('data:image/svg+xml;base64,'.length)), (c) => c.charCodeAt(0));
    expect(bytes).toEqual(new TextEncoder().encode(svg));
    expect(new TextDecoder().decode(bytes)).toBe(svg);
  });

  it('jumps to a loaded line, waits for one not yet loaded, and scrolls to the end past a complete document', () => {
    expect(jumpTarget({ line: null, lines: 10, complete: true })).toEqual({ kind: 'none' });
    expect(jumpTarget({ line: 5, lines: 10, complete: false })).toEqual({ kind: 'line', line: 5 });
    expect(jumpTarget({ line: 30_000, lines: 19_000, complete: false })).toEqual({ kind: 'wait' });
    expect(jumpTarget({ line: 30_000, lines: 40_001, complete: true })).toEqual({ kind: 'line', line: 30_000 });
    expect(jumpTarget({ line: 99, lines: 10, complete: true })).toEqual({ kind: 'end' });
    expect(jumpTarget({ line: 0, lines: 10, complete: true })).toEqual({ kind: 'line', line: 1 });
  });
});

// ---- the viewer over a fake main ------------------------------------------------------------------------------------

// P5 O6 M2: the page's ids are addresses and its file tabs name their machine; the fake main is asked and emits with
// the bare MAIN_A.
const MAIN_A = 'app-a' as AppSessionId;
const A = at(MAIN_A);
const B = at('app-b' as AppSessionId);
const FILE = (path: string) => `file:${TEST_MACHINE}:${path}`;
const MiB = 1024 * 1024;
const CHUNK = 4 * 1024; // what `serve` answers a read with at most, for a file read in several

// A file main serves: text (ASCII, so a byte is a character), a binary image, a file generated on demand (too large to
// hold), or a refusal message. A read is answered with at most CHUNK bytes, truncated, so a few KB cross the boundary
// between two reads; the one-MiB reads themselves are editor.test.tsx's.
type Served = string | { text: string } | { base64: string; bytes: number } | { refusal: string } | { generated: number; line: string };

function serve(files: Record<string, Served>, gate?: (offset: number) => Promise<void>) {
  return installFakeMain(async (name, input) => {
    if (name === 'files.watch' || name === 'files.unwatch') return ok();
    if (name !== 'files.read') return fail(`unexpected ${name}`);
    const path = input.path as string;
    const offset = (input.offset as number | undefined) ?? 0;
    const length = Math.min(CHUNK, (input.length as number | undefined) ?? FILES_READ_DEFAULT_LENGTH);
    await gate?.(offset);
    const file = files[path];
    if (file === undefined) return fail(`not found: ${path}`);
    const served = typeof file === 'string' ? { text: file } : file;
    if ('refusal' in served) return fail(served.refusal);
    const mime = mimeOf(path);
    if ('base64' in served) return ok({ encoding: 'base64', content: served.base64, bytes: served.bytes, offset: 0, length: served.bytes, truncated: false, mime, hash: null, utf8: null });
    const bytes = 'text' in served ? served.text.length : served.generated;
    const end = Math.min(bytes, offset + length);
    const content = 'text' in served ? served.text.slice(offset, end) : served.line.repeat(Math.ceil((end - offset) / served.line.length)).slice(0, end - offset);
    return ok({ encoding: 'utf8', content, bytes, offset, length: end - offset, truncated: end < bytes, mime, hash: null, utf8: null });
  });
}

const fileTab = (path: string, line: number | null = null, appSessionId: AppSessionId | null = A): Extract<TabRef, { kind: 'file' }> => ({
  id: FILE(path),
  kind: 'file',
  path,
  line,
  appSessionId,
  machine: TEST_MACHINE,
  pinned: false,
});

const lines = (count: number, at: (n: number) => string) => Array.from({ length: count }, (_, i) => `${at(i + 1)}\n`).join('');
const notice = () => document.querySelector('[data-notice]')?.getAttribute('data-notice') ?? null;
const flashed = () => document.querySelector(`.${FLASH_CLASS}`)?.textContent ?? null;
const codeText = () => document.querySelector('.cm-content')?.textContent ?? null;
// UX wave U6b-4b (M3): the notice of a file that cannot be read, as a person reads it: its paragraphs in order (the
// sentences, the path, the command's own words), and its cause
const noticeLines = () => [...document.querySelectorAll('[data-refusal] p')].map((p) => p.textContent);
const noticeCause = () => document.querySelector('[data-refusal]')?.getAttribute('data-notice-cause') ?? null;
const THREE_WAYS = 'Choose it with File ▸ Open File…'; // the word cut (N7): the way in alone
const ASK_AGENT = 'Ask the agent to copy the file into this session’s folders to see it here.';
// The first notice, as this Mac says it, for `path`; the word cut (N11): the command's own words are not drawn under a
// notice that names its cause
const outsideHere = (path: string) => ['This file is outside the folders this session works in.', THREE_WAYS, ASK_AGENT, path];

describe('viewer', () => {
  const offs: (() => void)[] = [];
  // Main's pushed events into the stores, as App.tsx connects them; after `serve`, which installs the bridge.
  const connect = () => offs.push(connectCodeEvents());
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    vi.unstubAllGlobals();
  });

  it.each(['new text', 'invalid UTF-8'])('does not jump to a recorded line in an obsolete baseline after undo: %s', async (replacement) => {
    const path = '/r/app.ts';
    const id = FILE(path);
    const disk = installDisk({ [path]: 'title\nrecorded\n' });
    const viewer = useViewer.getState();
    const entry = () => useViewer.getState().entries.get(id);
    offs.push(viewer.mount(id, { appSessionId: A, path, line: null }));
    await waitFor(() => expect(entry()?.editable).toBe(true));
    viewer.setDirty(id, true);
    disk.files[path] = replacement === 'new text' ? 'changed' : { text: '�', bytes: 1, utf8: false };
    viewer.applyChanged({ appSessionId: A, path, kind: 'changed' });
    await waitFor(() => expect(entry()).toMatchObject(replacement === 'new text' ? { theirs: { text: 'changed' } } : { diskUnusable: 'encoding' }));
    viewer.setDirty(id, false);
    viewer.jumpIfMatching(id, 2, 'recorded');
    expect(entry()?.pendingJump).toBeNull();
  });

  it('opens code at the line, centred and flashed, and jumps again when the line changes', async () => {
    serve({ '/r/app.ts': lines(60, (n) => `export const line${n} = ${n};`) });
    const { rerender } = render(<FileViewer tab={fileTab('/r/app.ts', 25)} />);
    await waitFor(() => expect(flashed()).toBe('export const line25 = 25;'));
    expect(document.querySelector('[data-code-view]')?.getAttribute('data-language')).toBe('TypeScript');
    rerender(<FileViewer tab={fileTab('/r/app.ts', 40)} />);
    await waitFor(() => expect(flashed()).toBe('export const line40 = 40;'));
    expect(useViewer.getState().entries.get(FILE('/r/app.ts'))?.pendingJump).toBeNull();
  });

  it('completes a long text by continuation reads before presenting it complete, the line landing after its chunk', async () => {
    const text = lines(160, (n) => (n === 100 ? "export const MARKER_100 = 'target';" : `export const v${n} = 'x';`).padEnd(63, ' '));
    expect(text.length).toBe(2.5 * CHUNK);
    const gates = new Map<number, ReturnType<typeof deferred<void>>>();
    const gateAt = (offset: number) => {
      if (!gates.has(offset)) gates.set(offset, deferred<void>());
      return gates.get(offset)!;
    };
    const main = serve({ '/r/generated.ts': text }, (offset) => gateAt(offset).promise);
    render(<FileViewer tab={fileTab('/r/generated.ts', 100)} />);
    await act(async () => gateAt(0).resolve());
    await waitFor(() => expect(notice()).toBe('Loading 4.0 KB of 10.0 KB'));
    expect(flashed()).toBeNull(); // line 100 is in the second chunk
    await act(async () => gateAt(CHUNK).resolve());
    await waitFor(() => expect(flashed()?.trim()).toBe("export const MARKER_100 = 'target';"));
    expect(notice()).toBe('Loading 8.0 KB of 10.0 KB');
    await act(async () => gateAt(2 * CHUNK).resolve());
    await waitFor(() => expect(notice()).toBeNull());
    expect(main.callsOf('files.read').map((input) => input.offset)).toEqual([0, CHUNK, 2 * CHUNK]);
    const entry = useViewer.getState().entries.get(FILE('/r/generated.ts'))!;
    expect(entry.text).toBe(text);
    expect(entry.complete).toBe(true);
  });

  it('drops what it loaded when a continuation read is refused mid-file', async () => {
    const files: Record<string, Served> = { '/r/half.txt': 'a'.repeat(CHUNK + 10) };
    serve(files, async (offset) => {
      if (offset > 0) files['/r/half.txt'] = { refusal: "path outside the session's directories" };
    });
    render(<FileViewer tab={fileTab('/r/half.txt')} />);
    await screen.findByRole('alert');
    expect(noticeLines()).toEqual(outsideHere('/r/half.txt'));
    expect(useViewer.getState().entries.get(FILE('/r/half.txt'))?.text).toBe('');
    expect(document.querySelector('.cm-content')).toBeNull();
  });

  it('opens a markdown file sent to a line as its Source, where the line exists', async () => {
    serve({ '/r/README.md': '# Title\n\n- one\n- two\n' });
    render(<FileViewer tab={fileTab('/r/README.md', 3)} />);
    await waitFor(() => expect(flashed()).toBe('- one'));
    expect(screen.getByRole('button', { name: 'Rendered' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows an image inline from a data URL, and an svg by its UTF-8 bytes with a Source', async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><text>Ünïcødé — 日本語</text></svg>';
    serve({ '/r/dot.png': { base64: 'iVBORw0KGgo=', bytes: 8 }, '/r/label.svg': { text: svg } });
    const { unmount } = render(<FileViewer tab={fileTab('/r/dot.png')} />);
    expect((await screen.findByRole('img')).getAttribute('src')).toBe('data:image/png;base64,iVBORw0KGgo=');
    unmount();
    render(<FileViewer tab={fileTab('/r/label.svg')} />);
    const src = (await screen.findByRole('img')).getAttribute('src')!;
    expect(src).toBe(dataUrl('image/svg+xml', 'utf8', svg));
    fireEvent.click(screen.getByRole('button', { name: 'Source' }));
    await waitFor(() => expect(codeText()).toContain('Ünïcødé — 日本語'));
  });

  // P2-F W-V (L95, §2 item 6): fit to the pane is the default; the zoom steps, actual size and fit are the bar's controls
  it('fits an image to the pane with its aspect, small grown and the fit following the pane, and a click on it toggles actual size', async () => {
    const { resize } = installResizeObserver();
    serve({ '/r/dot.png': { base64: 'iVBORw0KGgo=', bytes: 8 } });
    render(<FileViewer tab={fileTab('/r/dot.png')} />);
    const img = (await screen.findByRole('img')) as HTMLImageElement;
    Object.defineProperties(img, { naturalWidth: { value: 64 }, naturalHeight: { value: 48 } });
    fireEvent.load(img);
    const stage = document.querySelector('[data-zoom-stage]')!;
    resize(stage, { width: 600, height: 400 });
    const drawn = () => [img.style.width, img.style.height];
    expect(drawn()).toEqual(['533px', '400px']); // 400 / 48 of 64 × 48: grown by the tighter side
    resize(stage, { width: 300, height: 400 }); // the pane narrows: the fit follows it
    expect(drawn()).toEqual(['300px', '225px']);
    fireEvent.click(img); // a click on the image toggles actual size and fit
    expect(drawn()).toEqual(['64px', '48px']);
    fireEvent.click(img);
    expect(drawn()).toEqual(['300px', '225px']);
  });

  it('opens a 20 MB text as a bounded head that grows by Load more', async () => {
    const main = serve({ '/r/big.log': { generated: 20 * MiB, line: 'log line\n' } });
    render(<FileViewer tab={fileTab('/r/big.log')} />);
    await waitFor(() => expect(notice()).toBe('4.0 KB of 20.0 MB'));
    expect(screen.getByRole('button', { name: 'Open externally' })).toBeTruthy();
    const loadMore = screen.getByRole<HTMLButtonElement>('button', { name: 'Load more' });
    fireEvent.click(loadMore);
    expect(loadMore.disabled).toBe(true); // `loadMore` sets `loadingMore` inside the click's act, before its read answers
    await waitFor(() => expect(notice()).toBe('8.0 KB of 20.0 MB'));
    expect(loadMore.disabled).toBe(false); // the read that grew the head cleared `loadingMore` in the same patch
    expect(main.callsOf('files.read').map((input) => [input.offset, input.length])).toEqual([
      [0, MiB],
      [CHUNK, MiB],
    ]);
  });

  it('follows an edit to its file, and keeps the last content under File removed', async () => {
    const files: Record<string, Served> = { '/r/app.ts': 'const a = 1;\n' };
    const main = serve(files);
    connect();
    render(<FileViewer tab={fileTab('/r/app.ts')} />);
    await waitFor(() => expect(codeText()).toBe('const a = 1;'));
    files['/r/app.ts'] = 'const a = 2;\n';
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: '/private/r/app.ts', kind: 'changed' })); // realpath spelling
    await waitFor(() => expect(codeText()).toBe('const a = 2;'));
    expect(document.querySelector('[data-updated]')?.textContent).toBe('Updated');
    expect(flashed()).toBeNull();
    delete files['/r/app.ts'];
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: '/r/app.ts', kind: 'removed' }));
    await waitFor(() => expect(notice()).toBe('File removed'));
    expect(codeText()).toBe('const a = 2;');
  });

  it('a follow-the-file re-read of a head keeps what Load more had reached', async () => {
    const main = serve({ '/r/big.log': { generated: 20 * MiB, line: 'log line\n' } });
    connect();
    render(<FileViewer tab={fileTab('/r/big.log')} />);
    await waitFor(() => expect(notice()).toBe('4.0 KB of 20.0 MB'));
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(notice()).toBe('8.0 KB of 20.0 MB'));
    main.calls.splice(0);
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: '/r/big.log', kind: 'changed' }));
    await waitFor(() => expect(main.callsOf('files.read').map((input) => input.offset)).toEqual([0, CHUNK]));
    await waitFor(() => expect(document.querySelector('[data-updated]')).not.toBeNull());
    expect(notice()).toBe('8.0 KB of 20.0 MB');
  });

  // Gates the reads of a head at an offset, one call at a time, in the order they are asked for.
  function gatedHead() {
    const gates = new Map<number, ReturnType<typeof deferred<void>>[]>();
    const gated = (offset: number) => {
      const gate = deferred<void>();
      gates.set(offset, [...(gates.get(offset) ?? []), gate]);
      return gate;
    };
    const main = serve({ '/r/big.log': { generated: 20 * MiB, line: 'log line\n' } }, async (offset) => {
      const gate = gates.get(offset)?.shift();
      if (gate) await gate.promise;
    });
    return { main, gated };
  }
  const BIG_LOG = FILE('/r/big.log');
  const bigLog = () => useViewer.getState().entries.get(BIG_LOG)!;
  // The two supersede cases drive the store the viewer mounts, not the rendered tab (the button is
  // `disabled={entry.loadingMore}`, which the 20 MB Load more case asserts through the tab). Each wait is on the store's
  // own change, and `drained` lets an answer released by hand run its course before the case checks it landed nowhere.
  const mountBigLog = () => offs.push(useViewer.getState().mount(BIG_LOG, { appSessionId: A, path: '/r/big.log', line: null }));
  const until = (holds: (entry: ReturnType<typeof bigLog>) => boolean) =>
    new Promise<void>((resolve) => {
      const check = () => {
        const entry = useViewer.getState().entries.get(BIG_LOG);
        if (entry && holds(entry)) {
          off();
          resolve();
        }
      };
      const off = useViewer.subscribe(check);
      check();
    });
  const drained = () => new Promise<void>((resolve) => setImmediate(resolve));

  it('enables Load more again when a follow-the-file re-read supersedes its read, and the next Load more lands once', async () => {
    const { main, gated } = gatedHead();
    connect();
    mountBigLog();
    await until((entry) => entry.status === 'ready' && entry.loaded === CHUNK);
    const superseded = gated(CHUNK);
    useViewer.getState().loadMore(BIG_LOG);
    expect(bigLog().loadingMore).toBe(true);
    main.emit('files.changed', { appSessionId: MAIN_A, path: '/r/big.log', kind: 'changed' });
    await until((entry) => entry.updated === 1);
    expect(bigLog().loadingMore).toBe(false);
    useViewer.getState().loadMore(BIG_LOG);
    await until((entry) => entry.loaded === 2 * CHUNK);
    superseded.resolve(); // its answer lands nowhere
    await drained();
    expect(bigLog()).toMatchObject({ loaded: 2 * CHUNK, loadingMore: false });
    expect(bigLog().text).toHaveLength(2 * CHUNK);
  });

  it('drops a Load more answer whose text a re-read replaced while it was in flight', async () => {
    const { main, gated } = gatedHead();
    connect();
    mountBigLog();
    await until((entry) => entry.status === 'ready' && entry.loaded === CHUNK);
    const reread = gated(0);
    main.emit('files.changed', { appSessionId: MAIN_A, path: '/r/big.log', kind: 'changed' });
    await drained();
    expect(main.callsOf('files.read')).toHaveLength(2);
    const outrun = gated(CHUNK);
    useViewer.getState().loadMore(BIG_LOG); // asked while the re-read is in flight: the same load, the old text
    expect(bigLog().loadingMore).toBe(true);
    reread.resolve();
    await until((entry) => entry.updated === 1);
    expect(bigLog().loadingMore).toBe(false);
    useViewer.getState().loadMore(BIG_LOG);
    await until((entry) => entry.loaded === 2 * CHUNK);
    outrun.resolve();
    await drained();
    expect(bigLog().text).toHaveLength(2 * CHUNK); // appended once, not twice
  });

  it('lets no load of a pruned tab land in the entry that replaced it', async () => {
    const gates = [deferred<void>(), deferred<void>()];
    let reads = 0;
    const answers = ['old\n', 'new\n'];
    installFakeMain(async (name) => {
      if (name !== 'files.read') return ok();
      const n = reads;
      reads++;
      await gates[n].promise;
      return ok({ encoding: 'utf8', content: answers[n], bytes: 4, offset: 0, length: 4, truncated: false, mime: 'text/plain', hash: null, utf8: null });
    });
    openFile(A, '/r/a.txt', null, { main: true });
    const first = render(<FileViewer tab={fileTab('/r/a.txt')} />);
    await waitFor(() => expect(reads).toBe(1));
    first.unmount();
    act(() => useLayout.getState().closeTab(FILE('/r/a.txt'))); // pruned while its read is in flight
    expect(useViewer.getState().entries.has(FILE('/r/a.txt'))).toBe(false);
    openFile(A, '/r/a.txt', null, { main: true });
    render(<FileViewer tab={fileTab('/r/a.txt')} />);
    await waitFor(() => expect(reads).toBe(2));
    await act(async () => gates[1].resolve());
    await waitFor(() => expect(codeText()).toBe('new'));
    await act(async () => gates[0].resolve());
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(useViewer.getState().entries.get(FILE('/r/a.txt'))?.text).toBe('new\n');
  });

  it("takes CodeMirror's dark theme with the page's, so none of its light base colours apply in dark", async () => {
    serve({ '/r/app.ts': 'x\n' });
    document.documentElement.dataset.theme = 'dark';
    try {
      render(<FileViewer tab={fileTab('/r/app.ts')} />);
      await waitFor(() => expect(codeText()).toBe('x'));
      const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
      expect(view().state.facet(EditorView.darkTheme)).toBe(true);
      act(() => void (document.documentElement.dataset.theme = 'light'));
      await waitFor(() => expect(view().state.facet(EditorView.darkTheme)).toBe(false));
    } finally {
      delete document.documentElement.dataset.theme;
    }
  });

  it('a tab of a session main does not know says so', async () => {
    serve({ '/r/a.ts': { refusal: 'unknown app session: app-z' } });
    render(<FileViewer tab={fileTab('/r/a.ts', null, at('app-z' as AppSessionId))} />);
    expect(await screen.findByText('No session grants access to this file')).toBeTruthy();
  });
});

// E2 (M4): the deliverables viewer draws markdown and code through the same body, read-only (Decision Log 7): the entry
// is never editable whatever the file is, the bar holds no editor controls, and the file tab of the same file still edits.
describe('a read-only mount (E2)', () => {
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
  });
  afterEach(() => cleanup());

  it('reports editable: false for a file a file tab would edit, and the code view takes no typing', async () => {
    installDisk({ '/r/app.ts': 'const a = 1;\n' });
    render(<FileBody tabId="deliverable:d1:v1" appSessionId={A} path="/r/app.ts" readOnly />);
    await waitFor(() => expect(useViewer.getState().entries.get('deliverable:d1:v1')).toMatchObject({ status: 'ready', kind: 'code', complete: true, editable: false, readOnly: true }));
    expect(useViewer.getState().entries.get('deliverable:d1:v1')!.hash).not.toBeNull(); // everything isEditable asks for is there
    await waitFor(() => expect(document.querySelector('.cm-editor')).not.toBeNull());
    expect(EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!.state.facet(EditorView.editable)).toBe(false);
    expect(document.querySelector('[data-file-viewer]')!.getAttribute('data-editable')).toBe('false');
    cleanup();

    openFile(A, '/r/app.ts', null, { main: true });
    render(<FileViewer tab={fileTab('/r/app.ts')} />);
    await waitFor(() => expect(useViewer.getState().entries.get(FILE('/r/app.ts'))).toMatchObject({ editable: true, readOnly: false }));
  });
});

// UX wave U6c (M3; docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, Interfaces §E and sequences W1 to W6):
// a file outside the session's folders that its transcript names is read with `named`, held read-only with the reason
// as the editor's title, and read again when it is asked for again, since no watch keeps it current. UX wave U6e (W6): these are now a daemon of the parent pin's answers (`older`), which
// say `named` with no `outside`, so the page holds the file read-only as U6c built it; this build's daemon is the suite
// below.
describe('a file the transcript names (U6c), from a daemon of the parent pin', () => {
  const OUT = '/elsewhere/notes.txt';
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
  });
  afterEach(() => cleanup());

  const shown = (path = OUT) => useViewer.getState().entries.get(FILE(path));
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  // The disk as the service answers it: `/elsewhere` outside the session's folders, and `named` the paths session A's
  // transcript names there (no other session's names any).
  function disk(files: Record<string, string>, named: string[] = []) {
    const names = new Set(named);
    const served = installDisk(files, { outside: ['/elsewhere'], names: (appSessionId, path) => appSessionId === MAIN_A && names.has(path), older: true });
    return { ...served, names };
  }
  // A file tab the layout holds (so a remount finds its entry), shown.
  const show = (path = OUT) => {
    act(() => void openFile(A, path, null, { main: true }));
    return render(<FileViewer tab={fileTab(path)} />);
  };

  it('W3: reads a refused file again when its link is clicked again, and when its tab is shown again', async () => {
    const main = disk({ [OUT]: 'written later\n', '/elsewhere/other.txt': 'other\n' });
    show();
    await screen.findByRole('alert');
    expect(noticeLines()).toEqual(outsideHere(OUT));
    await settle();
    expect(main.callsOf('files.read')).toHaveLength(1);
    main.names.add(OUT); // the row that links it is written
    act(() => void openFile(A, OUT)); // the link clicked again, its tab already shown
    await waitFor(() => expect(codeText()).toBe('written later'));
    expect(shown()).toMatchObject({ status: 'ready', named: true, editable: false });
    expect(main.callsOf('files.read')).toHaveLength(2);

    const OTHER = '/elsewhere/other.txt';
    const first = show(OTHER);
    expect((await screen.findByRole('alert')).textContent).toContain('This file is outside the folders this session works in.'); // the word cut (N11): the headline, no command's words
    first.unmount();
    main.names.add(OTHER);
    render(<FileViewer tab={fileTab(OTHER)} />); // shown again
    await waitFor(() => expect(shown(OTHER)).toMatchObject({ status: 'ready', named: true, text: 'other\n' }));
  });

  // The branch review's finding 4, with the two real stores: a file opened before its folder exists fails its watch
  // and its read; read again once it exists, it takes its watch again too (the Files store installs a refused watch
  // again only for a new holder), so a later change shows Updated. Main's events follow only an installed watch.
  it('a failed tab read again when its link is clicked again is watched again, and shows a later change', async () => {
    const PATH = '/r/gen/file.ts';
    const files: Record<string, string> = {};
    const installed = new Set<string>();
    const main = installFakeMain(async (name, input) => {
      const path = input.path as string;
      if (name === 'files.watch') {
        if (!Object.keys(files).some((file) => file.startsWith(`${path}/`))) return fail(`not found: ${path}`);
        installed.add(path);
        return ok();
      }
      if (name === 'files.unwatch') {
        installed.delete(path);
        return ok();
      }
      if (name !== 'files.read') return fail(`unexpected ${name}`);
      const content = files[path];
      if (content === undefined) return fail(`not found: ${path}`);
      const hashed = input.hash === true;
      return ok({ encoding: 'utf8', content, bytes: content.length, offset: 0, length: content.length, truncated: false, mime: 'text/plain', hash: hashed ? fakeHash(content) : null, utf8: hashed ? true : null });
    });
    const offs = [connectCodeEvents()];
    show(PATH);
    expect((await screen.findByRole('alert')).textContent).toContain('No file at this path.'); // the word cut (N11)
    files[PATH] = 'one\n'; // the folder and the file are made
    act(() => void openFile(A, PATH));
    await waitFor(() => expect(codeText()).toBe('one'));
    files[PATH] = 'two\n';
    act(() => {
      if (installed.has('/r/gen')) main.emit('files.changed', { appSessionId: MAIN_A, path: PATH, kind: 'changed' });
    });
    await waitFor(() => expect(codeText()).toBe('two'));
    expect(document.querySelector('[data-updated]')?.textContent).toBe('Updated');
    offs.forEach((off) => off());
  });

  it('W4: reads a named file again each time its tab is shown, Updated only when its bytes changed', async () => {
    const main = disk({ [OUT]: 'one\n' }, [OUT]);
    const first = show();
    await waitFor(() => expect(codeText()).toBe('one'));
    first.unmount();
    const again = render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(2));
    await waitFor(() => expect(shown()!.pending).toBe(0));
    expect(document.querySelector('[data-updated]')).toBeNull(); // the same bytes land nothing
    again.unmount();
    main.files[OUT] = 'two\n';
    render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(codeText()).toBe('two'));
    expect(document.querySelector('[data-updated]')?.textContent).toBe('Updated');
    expect(shown()).toMatchObject({ named: true, editable: false });
  });

  it('W5: a named file whose later read is refused shows the refusal and none of its content', async () => {
    const main = disk({ [OUT]: 'was named\n' }, [OUT]);
    show();
    await waitFor(() => expect(codeText()).toBe('was named'));
    main.names.delete(OUT); // the transcript no longer names it
    act(() => void openFile(A, OUT));
    expect((await screen.findByRole('alert')).textContent).toContain('This file is outside the folders this session works in.'); // the word cut (N11): the headline, no command's words
    expect(shown()).toMatchObject({ status: 'error', named: false, text: '', kind: null, hash: null, editable: false });
    expect(codeText()).toBeNull();
  });

  it('W2: a read in flight when another session opens the same path lands nowhere, and the refusal under it shows none of the file', async () => {
    const main = disk({ [OUT]: 'session a’s\n' }, [OUT]);
    const gate = main.hold('files.read');
    const { rerender } = show();
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(1));
    act(() => void openFile(B, OUT, null, { main: true })); // a tab of B's space; what is read of a path is one per machine, and B's from now on
    act(() => useLayout.getState().goTo(B));
    rerender(<FileViewer tab={fileTab(OUT, null, B)} />);
    expect((await screen.findByRole('alert')).textContent).toContain('This file is outside the folders this session works in.'); // the word cut (N11): the headline, no command's words
    gate.release(); // session A's answer, the file's text
    await settle();
    expect(shown()).toMatchObject({ appSessionId: B, status: 'error', named: false, text: '' });
    expect(codeText()).toBeNull();
    expect(main.callsOf('files.read').map((input) => input.appSessionId)).toEqual([MAIN_A, 'app-b']);
  });
});

// UX wave U6e (M3; docs/doperpowers/plans/2026-11-14-ux-wave-U6e-outside-file-editable.md, §D and sequences W2 to W8, W10):
// a file from outside the session's folders that this build's daemon admits for a save (a counted name, a grant or the
// agent's delivery) is editable, its path saying where Save writes, and is saved by `files.writeOutside` with the real
// path the page pinned when it showed the document; a file the daemon admits for a read alone (MAWS's own, only added to
// the Library, named only by a tool's result) reads "Read-only", a button whose panel gives the reason. Invented paths
// under `/elsewhere` and `/r`, invented text.
describe('a file from outside the folders edits and saves (U6e)', () => {
  const OUT = '/elsewhere/notes.txt';
  const REAL = '/elsewhere/real/notes.txt'; // OUT's real path: a link on the way
  const SWAPPED = '/elsewhere/swapped/notes.txt';
  // The editor's title, and (the word cut, N16 to N18, N20) the panel's sentence under "Read-only", which says it already
  const TITLES = {
    maws: 'Read-only: MAWS does not edit its own files',
    result: 'Read-only: only a tool’s output names this file in this conversation. Choose it with File ▸ Open File… to edit it',
    outside: 'Read-only: the file is outside the folders this session works in',
  } as const;
  const SENTENCES = {
    maws: 'MAWS does not edit its own files',
    result: 'Only a tool’s output names this file in this conversation.',
  } as const;
  const MOVED = 'Could not save: the path no longer leads to the file that was opened';
  const REFUSED = 'Could not save: MAWS may no longer write this file for this session. Choose it with File ▸ Open File… to save it';
  const UNAVAILABLE = 'Could not save: a file outside the session’s folders can’t be saved yet. Try again in a moment'; // the word cut (N25)
  const offs: (() => void)[] = [];
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
  });

  const shown = (path = OUT) => useViewer.getState().entries.get(FILE(path))!;
  const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
  const typed = (text: string) => act(() => view().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const lead = () => document.querySelector<HTMLElement>('[data-path-lead]')!;
  const label = () => document.querySelector<HTMLElement>('[data-read-only]');
  const saveButton = () => screen.queryByRole('button', { name: 'Save' });
  const title = () => document.querySelector('.cm-content')?.getAttribute('title') ?? null;
  const editorEditable = () => view().state.facet(EditorView.editable);
  // The disk as this build's daemon answers it: `/elsewhere` outside session A's folders; what admits a file there for A
  // (a counted name, a result-only name, an added record), and MAWS's own folders.
  function disk(files: Record<string, string>, how: { names?: readonly string[]; results?: readonly string[]; added?: readonly string[]; own?: readonly string[]; older?: boolean } = {}) {
    const names = new Set(how.names ?? []);
    const results = new Set(how.results ?? []);
    const forA = (set: Set<string>) => (appSessionId: string, path: string) => appSessionId === MAIN_A && set.has(path);
    const served = installDisk(files, { outside: ['/elsewhere'], names: forA(names), results: forA(results), added: how.added, own: how.own, older: how.older });
    return { ...served, names, saves: () => [...served.callsOf('files.write'), ...served.callsOf('files.writeOutside')] };
  }
  const show = (path = OUT) => {
    act(() => void openFile(A, path, null, { main: true }));
    return render(<FileViewer tab={fileTab(path)} />);
  };
  const editable = async () => {
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', editable: true }));
    await waitFor(() => expect(editorEditable()).toBe(true));
  };

  it('copies the open file text including unsaved edits, without writing the file or its path', async () => {
    const main = disk({ [OUT]: 'one\r\n' }, { names: [OUT] });
    const writeText = vi.fn(async () => {});
    const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      show();
      await editable();
      typed('two ');
      await waitFor(() => expect(shown().dirty).toBe(true));
      fireEvent.click(screen.getByRole('button', { name: 'Copy file contents' }));
      await waitFor(() => expect(writeText).toHaveBeenCalledWith('two one\r\n'));
      expect(main.saves()).toEqual([]);
      expect(shown().dirty).toBe(true);
    } finally {
      if (before) Object.defineProperty(navigator, 'clipboard', before);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('A1: a linked file opens editable, no label, its path saying where Save writes; typing writes nothing; Save writes it by files.writeOutside with its real path', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
    main.reals[OUT] = REAL;
    show();
    await editable();
    expect(shown()).toMatchObject({ named: true, locked: null, pin: REAL });
    expect(readOnlyReason(shown())).toBeNull();
    expect(label()).toBeNull();
    expect(lead().getAttribute('data-outside')).toBe('writable');
    expect([lead().hasAttribute('title'), lead().tabIndex, accessibleDescription(lead())]).toEqual([false, 0, `Save writes to ${REAL}`]); // board ticket 815: a tip on the path, which takes Tab
    expect(title()).toBeNull(); // the editor's title is gone for a file that can be saved
    expect(document.querySelector('[data-file-viewer]')!.getAttribute('data-editable')).toBe('true');
    typed('two ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    await settle();
    expect(main.saves()).toEqual([]);
    expect(main.files[OUT]).toBe('one\n');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.files[OUT]).toBe('two one\n'));
    expect(main.callsOf('files.writeOutside')).toEqual([{ appSessionId: MAIN_A, path: OUT, content: 'two one\n', expectedHash: fakeHash('one\n'), real: REAL }]);
    expect(main.callsOf('files.write')).toEqual([]);
    expect(shown()).toMatchObject({ dirty: false, saving: false, saveError: null });
  });

  // §D's "Read-only": its sentence is its accessible description and the editor's title; a press opens the panel with the
  // sentence, and "Open File…" where choosing the file makes it editable.
  const READ_ONLY = [
    { reason: 'maws', path: '/elsewhere/profile/key.txt', how: { own: ['/elsewhere/profile'], names: ['/elsewhere/profile/key.txt'] }, button: false },
    { reason: 'result', path: OUT, how: { results: [OUT] }, button: true },
  ] as const;
  it.each(READ_ONLY)('“Read-only” for $reason: its sentence, a panel on a press, and no save', async ({ reason, path, how, button }) => {
    const main = disk({ [path]: 'held\n' }, how);
    show(path);
    await waitFor(() => expect(shown(path)?.status).toBe('ready'));
    expect(readOnlyReason(shown(path))).toBe(reason);
    expect(shown(path).editable).toBe(false);
    const at = screen.getByRole('button', { name: 'Read-only' });
    expect(at.getAttribute('aria-description')).toBe(SENTENCES[reason]);
    await waitFor(() => expect(title()).toBe(TITLES[reason]));
    expect(saveButton()).toBeNull();
    fireEvent.click(at);
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText(SENTENCES[reason])).toBeTruthy();
    const open = within(panel).queryByRole('button', { name: 'Open File…' });
    expect(open !== null).toBe(button);
    if (open) {
      fireEvent.click(open);
      await waitFor(() => expect(main.callsOf('layout.openFile')).toEqual([{ appSessionId: MAIN_A }]));
    }
    expect(await useViewer.getState().save(FILE(path))).toBe('noop');
    expect(main.saves()).toEqual([]);
  });

  it('W3: a conflict’s read that answers another real path leaves the pin; the next save sends it and is refused; Reload pins the version taken', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
    show();
    await editable();
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    main.files[OUT] = 'theirs\n'; // changed on disk: the save conflicts
    const write = main.hold('files.writeOutside');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.callsOf('files.writeOutside')).toHaveLength(1));
    main.reals[OUT] = SWAPPED; // a folder on the path swapped before the conflict reads the file
    await act(async () => write.release());
    await waitFor(() => expect(shown()).toMatchObject({ saving: false, theirs: { view: 'merge', real: SWAPPED } }));
    expect(shown().pin).toBe(OUT);
    expect(document.querySelector('[data-file-viewer]')!.getAttribute('data-theirs')).toBe('merge');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.callsOf('files.writeOutside')).toHaveLength(2));
    expect(main.callsOf('files.writeOutside')[1]).toMatchObject({ real: OUT, expectedHash: fakeHash('theirs\n') });
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(MOVED));
    expect(main.files[OUT]).toBe('theirs\n');
    expect(main.callsOf('files.write')).toEqual([]);
    act(() => useViewer.getState().reload(FILE(OUT)));
    expect(shown()).toMatchObject({ pin: SWAPPED, dirty: false, text: 'theirs\n' });
  });

  it('W4: under unsaved edits a read without named keeps the pin and the outside save; own or not writable stop it at once, the document standing; a later read gives it back', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
    offs.push(connectCodeEvents());
    const changed = () => act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: OUT, kind: 'changed' }));
    show();
    await editable();
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    main.outside.delete('/elsewhere'); // the folder is the session's now
    changed();
    await waitFor(() => expect(shown().loads).toBe(2));
    expect(shown()).toMatchObject({ named: false, pin: OUT, locked: null, editable: true, dirty: true });
    main.own.add('/elsewhere'); // and MAWS's own
    changed();
    await waitFor(() => expect(shown()).toMatchObject({ locked: 'maws', editable: false, dirty: true }));
    await waitFor(() => expect(editorEditable()).toBe(false));
    expect(view().state.doc.toString()).toBe('mine one\n');
    expect(saveButton()).toBeNull();
    expect(label()?.getAttribute('data-read-only')).toBe('maws');
    expect(await useViewer.getState().save(FILE(OUT))).toBe('noop');
    expect(main.saves()).toEqual([]);
    main.own.delete('/elsewhere');
    changed();
    await waitFor(() => expect(shown()).toMatchObject({ locked: null, editable: true }));
    expect(label()).toBeNull();
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.files[OUT]).toBe('mine one\n'));
    expect(main.callsOf('files.writeOutside')).toEqual([{ appSessionId: MAIN_A, path: OUT, content: 'mine one\n', expectedHash: fakeHash('one\n'), real: OUT }]);
    expect(main.callsOf('files.write')).toEqual([]);
  });

  it('W6: named with no outside (a daemon of the parent pin) is read-only with U6c’s title, and Save sends nothing', async () => {
    const main = disk({ [OUT]: 'held\n' }, { names: [OUT], older: true });
    show();
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', named: true, pin: null, locked: null, editable: false }));
    expect(readOnlyReason(shown())).toBe('outside');
    await waitFor(() => expect(title()).toBe(TITLES.outside));
    expect(lead().getAttribute('title')).toBe(OUT);
    expect(await useViewer.getState().save(FILE(OUT))).toBe('noop');
    expect(main.saves()).toEqual([]);
  });

  it('W7: a save refused with the service’s sentence asks for Open File…; choosing the file selects the tab with the edits, reads nothing over them, and the save lands', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
    show();
    await editable();
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    main.names.delete(OUT); // the conversation was cleared
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(REFUSED));
    expect(main.files[OUT]).toBe('one\n');
    expect(main.callsOf('files.write')).toEqual([]);
    main.picks(() => ({ status: 'opened', path: OUT }));
    const reads = main.callsOf('files.read').length;
    await act(() => openChosen(A));
    await settle();
    // nothing read over the edits: the one read after the choice asks the admission alone (review finding 3), and the
    // document, its baseline and the pin stand
    expect(main.callsOf('files.read').slice(reads)).toEqual([{ appSessionId: MAIN_A, path: OUT, offset: 0, length: 1, named: true }]);
    expect(shown()).toMatchObject({ text: 'one\n', hash: fakeHash('one\n'), pin: OUT, dirty: true });
    expect(view().state.doc.toString()).toBe('mine one\n');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.files[OUT]).toBe('mine one\n'));
    expect(main.callsOf('files.write')).toEqual([]);
  });

  it('W8: a daemon replaced by one that does not know files.writeOutside answers unknown_command; no files.write follows; both files unchanged', async () => {
    const INSIDE = '/r/notes.txt';
    const main = disk({ [OUT]: 'one\n', [INSIDE]: 'one\n' }, { names: [OUT] });
    show();
    await editable();
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    main.daemon.older = true; // the daemon replaced by one of the parent pin
    main.reals[OUT] = INSIDE; // a folder on the path retargeted to a file of the same bytes inside the folders
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(UNAVAILABLE));
    expect(main.callsOf('files.writeOutside')).toHaveLength(1);
    await settle();
    expect(main.callsOf('files.write')).toEqual([]);
    expect(main.files).toMatchObject({ [OUT]: 'one\n', [INSIDE]: 'one\n' });
  });

  // Review finding 1 (decision 6): every answer that comes back sets the latest admission from itself alone, a later
  // chunk's included, whether or not its content is taken; the pin moves by the document and dirty rule. Driven through
  // the store with continuations held (a file of two chunks).
  const BIG = 'a line of the notes\n'.repeat(80_000);
  const mountOut = () => offs.push(useViewer.getState().mount(FILE(OUT), { appSessionId: A, path: OUT, line: null }));
  const readsSoFar = (main: { callsOf: (name: 'files.read') => unknown[] }) => main.callsOf('files.read').length;

  it('decision 6: a downgrade to MAWS’s own in a chunk whose hash differs stops a dirty entry’s save, its content not taken', async () => {
    const main = disk({ [OUT]: BIG }, { names: [OUT] });
    offs.push(connectCodeEvents());
    mountOut();
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', editable: true, pin: OUT }));
    act(() => useViewer.getState().setDirty(FILE(OUT), true));
    const before = readsSoFar(main);
    const head = main.hold('files.read');
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: OUT, kind: 'changed' }));
    await waitFor(() => expect(readsSoFar(main)).toBe(before + 1));
    main.files[OUT] = `${BIG}one more line\n`; // changed between the head and the next chunk
    main.own.add('/elsewhere');
    head.release();
    await waitFor(() => expect(shown()).toMatchObject({ locked: 'maws', editable: false, dirty: true, pin: OUT }));
    expect(shown().text).toBe(BIG);
    expect(await useViewer.getState().save(FILE(OUT))).toBe('noop');
    expect(main.saves()).toEqual([]);
  });

  // Re-review residual 1: an admission-only answer lands only on the entry it was asked for, and only while no newer read
  // has spoken: a move to another session, or a newer read, leaves it nowhere.
  const lockedDirty = async (main: ReturnType<typeof disk>) => {
    offs.push(connectCodeEvents());
    mountOut();
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', editable: true, pin: OUT }));
    act(() => useViewer.getState().setDirty(FILE(OUT), true));
    main.names.delete(OUT);
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: OUT, kind: 'changed' }));
    await waitFor(() => expect(shown()).toMatchObject({ locked: 'added', editable: false, dirty: true, pin: OUT, pending: 0 }));
    main.grant(MAIN_A, OUT); // the person chose the file
  };

  // Fix round 3: one order for the admission. Every read that can set it draws a number when it is sent; an answer sets
  // it only above the last number that did, and a refused answer sets and records nothing. So the read sent after the
  // grant wins whatever order the answers land in.
  const lastRead = (main: ReturnType<typeof disk>) => main.callsOf('files.read').at(-1);

  it('one order (b): a save’s conflict read sent before an admission-only read lands after it and does not override it', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT], added: [OUT] });
    show();
    await editable();
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    main.files[OUT] = 'theirs\n'; // the save conflicts
    const write = main.hold('files.writeOutside');
    const conflictRead = main.hold('files.read');
    const saving = useViewer.getState().save(FILE(OUT));
    await waitFor(() => expect(main.callsOf('files.writeOutside')).toHaveLength(1));
    main.names.delete(OUT); // the conflict read, sent now, answers: only added
    write.release();
    await waitFor(() => expect(lastRead(main)).toMatchObject({ hash: true, offset: 0 }));
    const count = main.callsOf('files.read').length;
    main.names.add(OUT); // the admission-only read, sent after it, answers: named, writable
    act(() => useViewer.getState().readAdmission(A, OUT));
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(count + 1));
    await settle();
    conflictRead.release();
    expect(await act(() => saving)).toBe('conflict');
    expect(shown()).toMatchObject({ locked: null, editable: true, pin: OUT, theirs: { view: 'merge', text: 'theirs\n' } });
  });

  it('one order (c): Open File… recovers a dirty tab locked as added when an older read’s answer lands after the post-grant one', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT], added: [OUT] });
    offs.push(connectCodeEvents());
    show();
    await editable();
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    main.names.delete(OUT);
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: OUT, kind: 'changed' }));
    await waitFor(() => expect(shown()).toMatchObject({ locked: 'added', editable: false, dirty: true, pin: OUT, pending: 0 }));
    const older = main.hold('files.read');
    const count = main.callsOf('files.read').length;
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: OUT, kind: 'changed' })); // sent before the grant: only added
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(count + 1));
    main.picks(() => ({ status: 'opened', path: OUT }));
    fireEvent.click(label()!);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Open File…' }));
    await waitFor(() => expect(lastRead(main)).toMatchObject({ offset: 0, length: 1 }));
    await waitFor(() => expect(shown()).toMatchObject({ locked: null, editable: true }));
    older.release();
    await waitFor(() => expect(shown().pending).toBe(0));
    await settle();
    expect(shown()).toMatchObject({ locked: null, editable: true, dirty: true, pin: OUT, text: 'one\n', hash: fakeHash('one\n') });
    expect(view().state.doc.toString()).toBe('mine one\n');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.files[OUT]).toBe('mine one\n'));
    expect(main.callsOf('files.writeOutside')).toEqual([{ appSessionId: MAIN_A, path: OUT, content: 'mine one\n', expectedHash: fakeHash('one\n'), real: OUT }]);
    expect(main.callsOf('files.write')).toEqual([]);
  });

  it('an admission-only answer that lands after the entry moved to another session changes nothing', async () => {
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT], added: [OUT] });
    await lockedDirty(main);
    const asked = main.hold('files.read');
    act(() => useViewer.getState().readAdmission(A, OUT));
    await waitFor(() => expect(main.callsOf('files.read').at(-1)).toMatchObject({ offset: 0, length: 1 }));
    offs.push(useViewer.getState().mount(FILE(OUT), { appSessionId: B, path: OUT, line: null })); // the edits move to session B
    await waitFor(() => expect(shown()).toMatchObject({ appSessionId: B, pending: 0 }));
    asked.release();
    await settle();
    expect(shown()).toMatchObject({ appSessionId: B, locked: 'added', editable: false, dirty: true });
    expect(await useViewer.getState().save(FILE(OUT))).toBe('noop');
  });

  it('W10: a file named only by a tool’s result, once the agent links it in its own text, is editable when shown again, and Save writes', async () => {
    const main = disk({ [OUT]: 'from a tool\n' }, { results: [OUT] });
    const first = show();
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', locked: 'result', editable: false }));
    expect(lead().getAttribute('data-outside')).toBe('result');
    expect(label()?.getAttribute('data-read-only')).toBe('result');
    main.names.add(OUT); // the agent's own text links it
    first.unmount();
    render(<FileViewer tab={fileTab(OUT)} />); // shown again
    await editable();
    expect(shown()).toMatchObject({ locked: null, named: true, pin: OUT });
    expect(label()).toBeNull();
    expect(lead().getAttribute('data-outside')).toBe('writable');
    typed('mine ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.files[OUT]).toBe('mine from a tool\n'));
  });
});

// ---- a framed file (UX wave U6b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U6b-2-file-frames.md, M5) ------------------
// The entry asks main for a token once a read of a PDF, an HTML page, a video or a sound lands, keeps one ask in flight,
// swaps the frame only when the new token is ready, and releases every token it no longer shows. Main's two commands
// and its event are the fake disk's (`installDisk`); every path and byte here is invented.

describe('a framed file (UX wave U6b-2)', () => {
  const PDF = '/r/ledger.pdf';
  const NAMED = '/elsewhere/ledger.pdf';
  const offs: (() => void)[] = [];
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    vi.useRealTimers();
  });

  const entry = (path = PDF) => useViewer.getState().entries.get(FILE(path));
  const tokenOf = () => {
    const frame = entry()?.frame;
    return frame?.status === 'ready' ? frame.token : frame?.status === 'asking' ? (frame.shown?.token ?? null) : null;
  };
  const frameSrc = () => document.querySelector('[data-artifact-frame="pdf"]')?.getAttribute('src') ?? null;
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  // A main tab of the file the layout holds, so the prune keeps its entry while it is not shown; drawn.
  const show = () => {
    act(() => void openFile(A, PDF, null, { main: true }));
    return render(<FileViewer tab={fileTab(PDF)} />);
  };
  const changed = (main: { emit: ReturnType<typeof installDisk>['emit'] }) => act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: PDF, kind: 'changed' }));

  // UX wave U6e arrived with the chain ("What this document assumes of landings in flight"): a tab that holds the agent's
  // mark reads with `agent`, so its frame is asked with it too, at `frameAsk`; a person's tab asks without it. A named file
  // (outside the folders) is read again when the mark changes (U6e's `readUnderMark`), so its frame is asked again under it.
  it('a tab that holds the agent’s mark asks its frame with agent, and a person’s tab asks without it', async () => {
    const main = installDisk({ [NAMED]: '%PDF-1.4 invented\n' }, { outside: ['/elsewhere'], names: (appSessionId, path) => appSessionId === MAIN_A && path === NAMED });
    act(() => void openFile(A, NAMED, null, { main: true }));
    const { rerender } = render(<FileViewer tab={fileTab(NAMED)} agent />);
    await waitFor(() => expect(entry(NAMED)?.frame?.status).toBe('ready'));
    expect(main.callsOf('files.read')).toEqual([expect.objectContaining({ path: NAMED, named: true, agent: true })]);
    expect(main.callsOf('layout.frameFile')).toEqual([{ appSessionId: MAIN_A, path: NAMED, agent: true }]);
    rerender(<FileViewer tab={fileTab(NAMED)} />); // the person's open removes the mark, and the file is read again under it
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(2));
    expect(main.callsOf('files.read').at(-1)).not.toHaveProperty('agent');
    expect(main.callsOf('layout.frameFile')[1]).toEqual({ appSessionId: MAIN_A, path: NAMED });
  });

  it('the bar’s Open externally of a drawn file the agent’s tab holds passes agent', async () => {
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' });
    act(() => void openFile(A, PDF, null, { main: true }));
    render(<FileViewer tab={fileTab(PDF)} agent />);
    await waitFor(() => expect(entry()?.frame?.status).toBe('ready'));
    fireEvent.click(await screen.findByRole('button', { name: 'Open externally' }));
    await waitFor(() => expect(main.callsOf('files.openExternal')).toEqual([{ appSessionId: MAIN_A, path: PDF, named: true, agent: true }]));
  });

  it('an entry read by its artifact asks nothing and draws the row', async () => {
    const main = installFakeMain(async (name) =>
      name === 'library.read'
        ? ok({ encoding: 'base64', content: 'JVBERi0xLjQ=', bytes: 8, offset: 0, length: 8, truncated: false, mime: 'application/pdf', hash: null, utf8: null })
        : fail(`unexpected ${name}`),
    );
    const ID = '00000000-0000-4000-8000-0000000000aa';
    render(<FileBody tabId={`artifact:${ID}:1`} appSessionId={null} path="/w/ledger.pdf" readOnly artifact={{ artifactId: ID, machine: TEST_MACHINE, revision: 1 }} />);
    expect((await screen.findByText('PDF · 8 B')).tagName).toBe('P'); // the word cut (T327): the kind and the size, one line
    await settle();
    expect(main.callsOf('layout.frameFile')).toEqual([]);
    expect(document.querySelector('iframe')).toBeNull();
  });

  it('an ask that fails makes the entry an error that revisit reads again', async () => {
    let connected = false;
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' }, { frames: (_, issue) => (connected ? issue() : fail('layout.frameFile: machine mini is not connected')) });
    show();
    await screen.findByRole('alert');
    expect(noticeLines()).toEqual(['This file could not be opened.', PDF, 'layout.frameFile: machine mini is not connected']); // UX wave U6b-4b
    expect(entry()).toMatchObject({ status: 'error', frame: null });
    connected = true;
    act(() => useViewer.getState().revisit(FILE(PDF)));
    await waitFor(() => expect(entry()?.frame?.status).toBe('ready'));
    expect(main.callsOf('files.read')).toHaveLength(2);
    expect(main.callsOf('layout.frameFile')).toHaveLength(2);
  });

  it('a row for a daemon that does not serve asks again when the entry is mounted again', async () => {
    let served = false;
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' }, { frames: (_, issue) => (served ? issue() : ok({ status: 'row', why: 'unserved' })) });
    const first = show();
    expect((await screen.findByText('This file can’t be shown here yet.')).tagName).toBe('P'); // the word cut (N15)
    expect(entry()!.frame).toEqual({ status: 'row', why: 'unserved' });
    first.unmount();
    served = true;
    render(<FileViewer tab={fileTab(PDF)} />);
    await waitFor(() => expect(entry()?.frame?.status).toBe('ready'));
    expect(main.callsOf('files.read')).toHaveLength(1);
    expect(main.callsOf('layout.frameFile')).toHaveLength(2);
  });

  // Ticket 775: an event in the folder (one naming the folder alone, or the file itself) that leaves the file as it was keeps
  // the frame, its token and the page's state; a change of the file asks a new one, as before.
  it('an event that leaves the framed file as it was keeps its frame and token; a change asks a new one', async () => {
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' });
    offs.push(connectCodeEvents());
    show();
    await waitFor(() => expect(frameSrc()).toBe(`${frameUrl(main.issued[0]!, 'ledger.pdf')}#navpanes=0`));
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: '/r', kind: 'changed' })); // the folder alone
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(2));
    await waitFor(() => expect(entry()!.pending).toBe(0));
    changed(main); // the file itself, its bytes as they were
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(3));
    await waitFor(() => expect(entry()!.pending).toBe(0));
    await settle();
    expect(main.callsOf('layout.frameFile')).toHaveLength(1);
    expect(entry()!.frame).toMatchObject({ status: 'ready', token: main.issued[0] });
    expect(frameSrc()).toBe(`${frameUrl(main.issued[0]!, 'ledger.pdf')}#navpanes=0`);
    expect(main.released()).toEqual([]);
    expect(document.querySelector('[data-updated]')).toBeNull();
    main.files[PDF] = '%PDF-1.4 invented, revised\n';
    changed(main);
    await waitFor(() => expect(frameSrc()).toBe(`${frameUrl(main.issued[1]!, 'ledger.pdf')}#navpanes=0`));
    await waitFor(() => expect(main.released()).toEqual([main.issued[0]]));
  });

  // The branch's third review: an ask in flight may answer from a moment the file was briefly something else (main read
  // it mid-write and found it unframed). A read that lands during that ask, even one that finds the file as it was, asks
  // once more after the answer, so the tab does not end failed with no retry.
  it('an unchanged event read that lands while an ask is out asks once more after it; an unframed answer is retried', async () => {
    let frameCalls = 0;
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' }, { frames: (_input, issue) => (++frameCalls === 1 ? ok({ status: 'row', why: 'unframed' }) : issue()) });
    offs.push(connectCodeEvents());
    const first = main.hold('layout.frameFile');
    show();
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(1));
    changed(main); // the file as it was
    await waitFor(() => expect(main.callsOf('files.read')).toHaveLength(2));
    await waitFor(() => expect(entry()!.pending).toBe(0));
    first.release();
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(2));
    await waitFor(() => expect(entry()!.frame).toMatchObject({ status: 'ready', token: main.issued[0] }));
  });

  it('the removal of an entry releases its token', async () => {
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' });
    const view = show();
    await waitFor(() => expect(entry()?.frame?.status).toBe('ready'));
    view.unmount();
    expect(main.released()).toEqual([]);
    act(() => useLayout.getState().closeTab(FILE(PDF), { remember: false }));
    expect(entry()).toBeUndefined();
    await waitFor(() => expect(main.released()).toEqual([main.issued[0]]));
  });

  it('a read refused during an ask keeps one ask in flight: the read again waits for the first answer, whose token is released', async () => {
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' });
    offs.push(connectCodeEvents());
    const first = main.hold('layout.frameFile');
    show();
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(1));
    main.outside.add('/r'); // the folder leaves the session's: the re-read is refused
    changed(main);
    await waitFor(() => expect(entry()).toMatchObject({ status: 'error', frame: null }));
    main.outside.delete('/r');
    act(() => useViewer.getState().revisit(FILE(PDF)));
    await waitFor(() => expect(entry()).toMatchObject({ kind: 'frame', frame: { status: 'asking', shown: null } }));
    await settle();
    expect(main.callsOf('layout.frameFile')).toHaveLength(1);
    first.release();
    await waitFor(() => expect(entry()!.frame).toMatchObject({ status: 'ready', token: main.issued[1] }));
    expect(main.callsOf('layout.frameFile')).toHaveLength(2);
    await waitFor(() => expect(main.released()).toEqual([main.issued[0]]));
  });

  it('a closed entry’s answer that arrives before the reopened entry’s is released and leaves the new one asking until its own', async () => {
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' });
    const first = main.hold('layout.frameFile');
    const second = main.hold('layout.frameFile');
    const view = show();
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(1));
    view.unmount();
    act(() => useLayout.getState().closeTab(FILE(PDF), { remember: false }));
    show();
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(2));
    first.release();
    await waitFor(() => expect(main.released()).toEqual([main.issued[0]]));
    await settle();
    expect(entry()!.frame).toEqual({ status: 'asking', shown: null });
    second.release();
    await waitFor(() => expect(entry()!.frame).toMatchObject({ status: 'ready', token: main.issued[1] }));
    expect(main.released()).toEqual([main.issued[0]]);
  });

  // Sequence 3: the swap.
  it('the frame drawn stays until the new token is ready, and the old one is released after', async () => {
    const main = installDisk({ [PDF]: '%PDF-1.4 invented\n' });
    offs.push(connectCodeEvents());
    show();
    await waitFor(() => expect(frameSrc()).toBe(`${frameUrl(main.issued[0]!, 'ledger.pdf')}#navpanes=0`));
    // what the store shows when it releases a token
    const invoke = main.bridge.invoke.bind(main.bridge);
    const drawnAtRelease: (string | null)[] = [];
    (main.bridge as { invoke: typeof invoke }).invoke = ((name, input, ...rest) => {
      if (name === 'layout.releaseFrame') drawnAtRelease.push(tokenOf());
      return invoke(name, input, ...rest);
    }) as typeof invoke;
    const next = main.hold('layout.frameFile');
    main.files[PDF] = '%PDF-1.4 invented, revised\n'; // ticket 775: a change of the file
    changed(main);
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(2));
    expect(frameSrc()).toBe(`${frameUrl(main.issued[0]!, 'ledger.pdf')}#navpanes=0`);
    expect(main.released()).toEqual([]);
    next.release();
    await waitFor(() => expect(frameSrc()).toBe(`${frameUrl(main.issued[1]!, 'ledger.pdf')}#navpanes=0`));
    await waitFor(() => expect(main.released()).toEqual([main.issued[0]]));
    expect(drawnAtRelease).toEqual([main.issued[1]]);
    expect(document.querySelector('[data-updated]')?.textContent).toBe('Updated');
  });
});

// ---- UX wave U6f (docs/doperpowers/plans/2026-11-15-ux-wave-U6f-outside-file-another-machine.md, M4; §E; decisions 11 to
// 14 and 18; sequences W1 to W3, R7 and R9) ----------------------------------------------------------------------------
// A session main runs on another machine over RL2 (studio, for which the person is one of the owners unless a case says
// otherwise). The fake main stands for main's adapter: it answers a keyed read of an outside file as the act there does
// (`named` and `outside`), and, where a case gives `answers`, in UC-7's words with `issues.refusal`.
describe('a file outside the folders on another machine (U6f)', () => {
  const THERE = 'app-there';
  const T = addressOf(OTHER_MACHINE, THERE as AppSessionId);
  const P = addressOf('ThirdMachineRef0000000' as typeof OTHER_MACHINE, 'app-profile' as AppSessionId); // another profile of this Mac: no RL2 roster entry, its sessions take the manager's path
  const OUT = '/elsewhere/notes.txt';
  const REAL = '/elsewhere/real/notes.txt';
  const PRIVATE = '/elsewhere/Documents';
  const INSIDE = `${PRIVATE}/rota.txt`;
  const offs: (() => void)[] = [];
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(LAYOUT_DEFAULTS.main), hydrated: true });
    resetRemoteLaneBStore();
    forgetOpenedThere();
    forgetStarts();
    overRl2(T);
  });
  afterEach(() => {
    document.querySelectorAll('[data-remote-chooser]').forEach((sheet) => fireEvent.click(within(sheet as HTMLElement).getByRole('button', { name: 'Cancel' })));
    cleanup();
    offs.splice(0).forEach((off) => off());
    leaveRl2();
  });

  const tab = (path: string, appSessionId: AppSessionId = T): Extract<TabRef, { kind: 'file' }> => ({ id: `file:${machineOf(appSessionId)}:${path}`, kind: 'file', path, line: null, appSessionId, machine: machineOf(appSessionId), pinned: false });
  const shown = (path = OUT, appSessionId: AppSessionId = T) => useViewer.getState().entries.get(tab(path, appSessionId).id)!;
  const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
  const typed = (text: string) => act(() => view().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const lead = () => document.querySelector<HTMLElement>('[data-path-lead]')!;
  const label = () => document.querySelector<HTMLElement>('[data-read-only]');
  const body = () => document.querySelector<HTMLElement>('[data-refusal]');
  const saveFailure = () => document.querySelector<HTMLElement>('span[role="alert"]')?.textContent ?? null; // the bar's line below the path
  const reads = (main: { callsOf: ReturnType<typeof installDisk>['callsOf'] }) => main.callsOf('files.read');
  // The disk as studio's daemon answers it for an owner: `/elsewhere` outside the session's folders, and what admits a file
  // there for the session (a counted name, an added record).
  function disk(files: Record<string, string>, how: { names?: readonly string[]; added?: readonly string[] } = {}) {
    const names = new Set(how.names ?? []);
    const served = installDisk(files, { outside: ['/elsewhere'], names: (appSessionId, path) => appSessionId === THERE && names.has(path), added: how.added });
    offs.push(connectCodeEvents()); // main's pushed events into the stores, once the bridge is installed
    return served;
  }
  const show = (path = OUT, appSessionId: AppSessionId = T, agent = false) => {
    act(() => void openFile(appSessionId, path, null, { main: true }));
    return render(<FileViewer tab={tab(path, appSessionId)} agent={agent} />);
  };
  const editable = async (path = OUT) => {
    await waitFor(() => expect(shown(path)).toMatchObject({ status: 'ready', editable: true }));
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
  };
  it.each(['watch', 'click'])('retries a cut Load more from the beginning so it cannot append to an old head (%s)', async (by) => {
    const path = '/r/big.log';
    const main = disk({ [path]: 'one\n' });
    const part = (content: string, offset: number) => ok({ encoding: 'utf8', mime: 'text/plain', bytes: CODE_CAP + 1, offset, length: content.length, content, truncated: true, hash: null, utf8: null });
    main.answers.by = (name) => name === 'files.read' ? part('one\n', 0) : null;
    show(path);
    await waitFor(() => expect(codeText()).toBe('one'));
    const gate = main.hold('files.read');
    main.answers.by = (name) => name === 'files.read' ? fail('studio is not reachable', 'host_unavailable') : null;
    fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    await waitFor(() => expect(reads(main)).toHaveLength(2));
    act(() => rosterSays(T, { state: 'down' }));
    await act(async () => gate.release());
    expect(codeText()).toBe('one');
    main.answers.by = (name, input) => name !== 'files.read' ? null : input.offset === 0 ? part('new\n', 0) : part(input.offset === 4 ? 'two\n' : '', Number(input.offset));
    act(() => rosterSays(T, { state: 'up', generation: 2 }));
    if (by === 'click') fireEvent.click(screen.getByRole('button', { name: 'Load more' }));
    else act(() => main.emit('files.changed', { appSessionId: THERE as AppSessionId, path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
    await waitFor(() => expect(codeText()).toBe('newtwo'));
  });

  it('retries a named file even when the link comes back inside the grace and the roster stays up', async () => {
    const main = disk({ [OUT]: 'first\n' }, { names: [OUT] });
    show();
    await editable();
    const gate = main.hold('files.read');
    main.answers.by = (name) => name === 'files.read' ? fail('studio is not reachable', 'host_unavailable') : null;
    act(() => useViewer.getState().revisit(tab(OUT).id));
    await waitFor(() => expect(reads(main)).toHaveLength(2));
    await act(async () => gate.release());
    expect(codeText()).toBe('first');
    main.answers.by = () => null;
    main.files[OUT] = 'new\n';
    await waitFor(() => expect(codeText()).toBe('new'), { timeout: 5000 });
  });

  it('keeps a PDF and its token across a cut during the new preview, and replaces it on return', async () => {
    const path = '/r/ledger.pdf';
    const main = disk({ [path]: '%PDF-1.4 first\n' });
    show(path);
    await waitFor(() => expect(shown(path).frame?.status).toBe('ready'));
    const frame = document.querySelector('iframe');
    const gate = main.hold('layout.frameFile');
    main.files[path] = '%PDF-1.4 rewritten\n';
    main.answers.by = (name) => name === 'layout.frameFile' ? fail('studio is not reachable', 'host_unavailable') : null;
    const changed = () => act(() => main.emit('files.changed', { appSessionId: THERE as AppSessionId, path, kind: 'changed' }, OTHER_MACHINE));
    changed();
    await waitFor(() => expect(main.callsOf('layout.frameFile')).toHaveLength(2));
    act(() => rosterSays(T, { state: 'down' }));
    await act(async () => gate.release());
    expect(shown(path).frame).toMatchObject({ status: 'ready', token: main.issued[0] });
    expect(main.released()).toEqual([]);
    expect(document.querySelector('iframe')).toBe(frame);
    main.answers.by = () => null;
    act(() => rosterSays(T, { state: 'up', generation: 2 }));
    changed();
    await waitFor(() => expect(main.released()).toEqual([main.issued[0]]));
    expect(shown(path).frame).toMatchObject({ status: 'ready', token: main.issued[1] });
  });

  const protectedThere = 'This file is in a folder macOS protects on studio. Opening it may show a privacy prompt on studio’s own screen.';
  const protectedThrough = 'This path goes through a link into another folder macOS protects on studio. Choose the file with Open File… to open it.';
  // studio's answer to a read inside a private folder that did not carry `open`, as main's adapter words it
  const asksOpen = (only: (input: Record<string, unknown>) => boolean = () => true) => (name: string, input: Record<string, unknown>) =>
    name === 'files.read' && input.open !== true && (input.path as string).startsWith(`${PRIVATE}/`) && only(input) ? refused('Not opened: the file is in a folder macOS protects on studio', 'protected') : null;

  it.each(['A', 'B'] as const)('lane %s: every read carries named; an entry with a pin saves by one files.writeOutside, never files.write; its path says where Save writes on studio, with no label', async (lane) => {
    overRl2(T, {}, lane);
    const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
    main.reals[OUT] = REAL;
    show();
    await editable();
    expect(reads(main).length).toBeGreaterThan(0);
    expect(reads(main).every((input) => input.named === true && !('open' in input) && !('agent' in input))).toBe(true);
    expect(shown()).toMatchObject({ named: true, locked: null, pin: REAL });
    expect(label()).toBeNull();
    expect(lead().getAttribute('data-outside')).toBe('writable');
    expect([lead().hasAttribute('title'), lead().tabIndex, accessibleDescription(lead())]).toEqual([false, 0, `Save writes to ${REAL} on studio`]); // board ticket 815: a tip on the path, which takes Tab
    typed('two ');
    await waitFor(() => expect(shown().dirty).toBe(true));
    await settle();
    expect(main.callsOf('files.writeOutside')).toEqual([]); // typing sends no save
    expect(await act(() => useViewer.getState().save(shown().tabId))).toBe('ok');
    expect(main.callsOf('files.writeOutside')).toEqual([{ appSessionId: THERE, path: OUT, content: 'two one\n', expectedHash: fakeHash('one\n'), real: REAL }]);
    expect(main.callsOf('files.write')).toEqual([]);
  });

  // Decision 11's two kinds (Decision Log 25: the property the renderer guard's old entry held, in a test of its own)
  it.each([
    ['a session of another profile of this Mac', P, () => {}],
  ] as const)('%s is read without named, agent or open and never answered outside; its save is files.write', async (_, session, arrange) => {
    arrange();
    const main = disk({ '/r/a.ts': 'theirs\n', [OUT]: 'outside\n' }, { names: [OUT] });
    openedThere(OTHER_MACHINE).add('/r');
    show('/r/a.ts', session, true);
    await waitFor(() => expect(shown('/r/a.ts', session)).toMatchObject({ status: 'ready', editable: true }));
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
    typed('+');
    await waitFor(() => expect(shown('/r/a.ts', session).dirty).toBe(true));
    expect(await act(() => useViewer.getState().save(shown('/r/a.ts', session).tabId))).toBe('ok');
    cleanup();
    show(OUT, session);
    await waitFor(() => expect(shown(OUT, session).status).toBe('error'));
    expect(reads(main).length).toBeGreaterThan(0);
    expect(reads(main).every((input) => !('named' in input) && !('agent' in input) && !('open' in input))).toBe(true);
    expect(shown('/r/a.ts', session)).toMatchObject({ named: false, pin: null, locked: null });
    expect(shown(OUT, session)).toMatchObject({ named: false, pin: null, error: OUTSIDE_REFUSAL });
    expect(main.callsOf('files.write')).toEqual([{ appSessionId: bareOf(session), path: '/r/a.ts', content: '+theirs\n', expectedHash: fakeHash('theirs\n') }]);
    expect(main.callsOf('files.writeOutside')).toEqual([]);
  });

  describe('“Read-only” (decision 12’s third column)', () => {
    it('an added file whose standing has a sentence reads elsewhere: its panel holds the sentence and no Open File…', async () => {
      disk({ [OUT]: 'added\n' }, { added: [OUT] });
      rosterSays(T, { owner: false });
      show();
      await waitFor(() => expect(label()).not.toBeNull());
      expect(readOnlyReason(shown())).toBe('elsewhere');
      expect(label()!.getAttribute('data-read-only')).toBe('elsewhere');
      expect(label()!.getAttribute('aria-description')).toBe('Only studio’s owners can save this file there.');
      fireEvent.click(label()!);
      const panel = await waitFor(() => document.querySelector<HTMLElement>('[data-read-only-panel]')!);
      expect(panel.textContent).toBe('Only studio’s owners can save this file there.'); // the word cut (N16)
      expect(within(panel).queryByRole('button')).toBeNull();
      expect(document.querySelector('.cm-content')?.getAttribute('title')).toBe('Read-only: Only studio’s owners can save this file there.');
    });

    it('with no sentence it reads added, and the panel’s Open File… opens the chooser on that machine', async () => {
      const main = disk({ [OUT]: 'added\n' }, { added: [OUT] });
      show();
      await waitFor(() => expect(label()).not.toBeNull());
      expect(readOnlyReason(shown())).toBe('added');
      fireEvent.click(label()!);
      const panel = await waitFor(() => document.querySelector<HTMLElement>('[data-read-only-panel]')!);
      fireEvent.click(within(panel).getByRole('button', { name: 'Open File…' }));
      await waitFor(() => expect(document.querySelector('[data-remote-chooser]')).not.toBeNull());
      expect(main.callsOf('layout.openFile')).toEqual([]);
      expect(main.callsOf('files.listOutside')).toEqual([{ appSessionId: THERE }]);
    });

    it('W1: an edited outside file whose read answers the ownership refusal keeps its document, stops being editable with the sentence, and Save sends nothing', async () => {
      const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
      show();
      await editable();
      typed('mine ');
      await waitFor(() => expect(shown().dirty).toBe(true));
      rosterSays(T, { owner: false });
      main.answers.by = (name) => (name === 'files.read' ? refused('Not opened: only studio’s owners can', 'owners-only') : null);
      act(() => main.emit('files.changed', { appSessionId: THERE as AppSessionId, path: OUT, kind: 'changed' }, OTHER_MACHINE)); // from studio, its bare id lifted with it
      await waitFor(() => expect(shown().status).toBe('error'));
      expect(shown()).toMatchObject({ dirty: true, editable: false, pin: OUT });
      expect(readOnlyReason(shown())).toBe('elsewhere');
      expect(existingViewState(shown().tabId)?.docOf?.()).toBe('mine one\n');
      expect(label()!.getAttribute('aria-description')).toBe('Only studio’s owners can save this file there.');
      await act(() => useViewer.getState().save(shown().tabId));
      expect(saveFailure()).toBe('Not saved: only studio’s owners can'); // UC-7's sentence, said once (Decision Log 30 d)
      expect(main.callsOf('files.writeOutside')).toEqual([]);
      expect(main.callsOf('files.write')).toEqual([]);
    });

    it('offline, the edited document stays savable: its save waits for the machine, as decision 14 says', async () => {
      const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
      show();
      await editable();
      typed('mine ');
      await waitFor(() => expect(shown().dirty).toBe(true));
      act(() => rosterSays(T, { state: 'down', since: '2026-01-01T00:00:00.000Z', capabilities: undefined }));
      expect(readOnlyReason(shown())).toBeNull();
      expect(await act(() => useViewer.getState().save(shown().tabId))).toBe('ok');
      expect(main.callsOf('files.writeOutside')).toHaveLength(1);
    });

    // Fix wave (review finding 2): waiting offline is the owners'; a person known not to own the machine sends nothing
    it('offline, an edited file of a person who does not own the machine sends no save and says why', async () => {
      const main = disk({ [OUT]: 'one\n' }, { names: [OUT] });
      show();
      await editable();
      typed('mine ');
      await waitFor(() => expect(shown().dirty).toBe(true));
      act(() => rosterSays(T, { state: 'down', since: '2026-01-01T00:00:00.000Z', capabilities: undefined, owner: false }));
      expect(readOnlyReason(shown())).toBe('elsewhere');
      await act(() => useViewer.getState().save(shown().tabId));
      expect(saveFailure()).toBe('Not saved: only studio’s owners can');
      expect(main.callsOf('files.writeOutside')).toEqual([]);
      expect(main.callsOf('files.write')).toEqual([]);
    });
  });

  describe('a private folder there (decision 18; W3)', () => {
    it('shows the sentence and Open it with no document; the press sends one read with open, and every later read and save of that entry carries it', async () => {
      const main = disk({ [INSIDE]: 'rota\n' }, { names: [INSIDE] });
      main.answers.by = asksOpen();
      show(INSIDE);
      await waitFor(() => expect(body()).not.toBeNull());
      expect(body()!.querySelector('p')!.textContent).toBe(protectedThere);
      expect(shown(INSIDE)).toMatchObject({ needsOpen: true, said: true, kind: null, text: '' });
      expect(reads(main).every((input) => !('open' in input))).toBe(true);
      const before = reads(main).length;
      fireEvent.click(within(body()!).getByRole('button', { name: 'Open it' }));
      fireEvent.click(within(body()!).getByRole('button', { name: 'Open it' })); // a second press while it reads sends nothing more
      await editable(INSIDE);
      expect(reads(main).slice(before)).toEqual([{ appSessionId: THERE, path: INSIDE, offset: 0, length: FILES_READ_DEFAULT_LENGTH, hash: true, named: true, open: true }]);
      expect(openedThere(OTHER_MACHINE).has(INSIDE)).toBe(true);
      expect(openedThere(OTHER_MACHINE).has(`${PRIVATE}/minutes.txt`)).toBe(false); // the file alone: another one in that folder still asks
      typed('+');
      await waitFor(() => expect(shown(INSIDE).dirty).toBe(true));
      expect(await act(() => useViewer.getState().save(shown(INSIDE).tabId))).toBe('ok');
      expect(main.callsOf('files.writeOutside')).toEqual([{ appSessionId: THERE, path: INSIDE, content: '+rota\n', expectedHash: fakeHash('rota\n'), real: INSIDE, open: true }]);
      const sent = reads(main).length;
      act(() => main.emit('files.changed', { appSessionId: THERE as AppSessionId, path: INSIDE, kind: 'changed' }, OTHER_MACHINE));
      await waitFor(() => expect(reads(main).length).toBeGreaterThan(sent)); // the change is read again
      await settle();
      expect(reads(main).slice(before).every((input) => input.open === true)).toBe(true);
    });

    it('a read that carried open and answers protected again draws the second sentence with Open File… and no Open it (Decision Log 20)', async () => {
      const main = disk({ [INSIDE]: 'rota\n' }, { names: [INSIDE] });
      main.answers.by = (name, input) => (name === 'files.read' && input.path === INSIDE ? refused('Not opened: the file is in a folder macOS protects on studio', 'protected') : null);
      show(INSIDE);
      await waitFor(() => expect(within(body()!).queryByRole('button', { name: 'Open it' })).not.toBeNull());
      fireEvent.click(within(body()!).getByRole('button', { name: 'Open it' }));
      await waitFor(() => expect(body()!.querySelector('p')!.textContent).toBe(protectedThrough));
      expect(within(body()!).queryByRole('button', { name: 'Open it' })).toBeNull();
      expect(shown(INSIDE)).toMatchObject({ needsOpen: false });
      fireEvent.click(within(body()!).getByRole('button', { name: 'Open File…' }));
      await waitFor(() => expect(document.querySelector('[data-remote-chooser]')).not.toBeNull());
      expect(main.callsOf('layout.openFile')).toEqual([]);
    });

    it('a framed file there asks layout.frameFile with the tab’s agent, and with open only for an entry in openedThere (Decision Log 26)', async () => {
      const PDF = '/elsewhere/ledger.pdf';
      const PRIVATE_PDF = `${PRIVATE}/minutes.pdf`;
      const main = disk({ [PDF]: '%PDF-1.4 invented\n', [PRIVATE_PDF]: '%PDF-1.4 invented\n' }, { names: [PDF, PRIVATE_PDF] });
      main.answers.by = asksOpen();
      show(PDF, T, true);
      await waitFor(() => expect(shown(PDF).frame?.status).toBe('ready'));
      expect(main.callsOf('layout.frameFile')).toEqual([{ appSessionId: THERE, path: PDF, agent: true }]);
      cleanup();
      show(PRIVATE_PDF);
      await waitFor(() => expect(within(body()!).queryByRole('button', { name: 'Open it' })).not.toBeNull());
      expect(main.callsOf('layout.frameFile')).toHaveLength(1);
      fireEvent.click(within(body()!).getByRole('button', { name: 'Open it' }));
      await waitFor(() => expect(shown(PRIVATE_PDF).frame?.status).toBe('ready'));
      expect(main.callsOf('layout.frameFile')[1]).toEqual({ appSessionId: THERE, path: PRIVATE_PDF, open: true });
    });
  });
});

// ---- UX wave U6b-4c (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4c-markdown-links.md, M4; W1, Interfaces §F) -------
// A click on a link in a shown Markdown file, or on a link or a chip in a subagent's transcript, of a session on this Mac
// asks the daemon to follow it (`files.follow`) before the tab is placed, and the tab's read waits for the follow; a read
// sent before the click that lands refused, or read-only, after a follow that found the link is read once more. The fake
// disk's daemon finds the links each case gives (`links`). Invented paths under `/elsewhere` (outside session A's folders)
// and `/r`, invented text.
describe('a link followed from a shown Markdown file, or from a subagent’s transcript (U6b-4c)', () => {
  const OUT = '/elsewhere/notes.txt';
  const DOC = '/r/docs/guide.md';
  const LINKED = `[the notes](${OUT})`;
  const FROM_DOC = { appSessionId: MAIN_A, path: OUT, from: { file: DOC } };
  // The panel's sentence under "Read-only" and the button's description (the word cut, N19)
  const LINKED_ONLY = 'The file that links this one is read-only in this conversation.';
  const offs: (() => void)[] = [];
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    resetFollows();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
    offs.push(registerPanelTool(filesTool));
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
  });

  // `/elsewhere` is outside the folders; what admits a file there for A: a result-only name; `links` what the daemon's
  // follow finds
  function disk(files: Record<string, string>, how: { links?: DiskLink[]; results?: string[]; older?: boolean } = {}) {
    const results = (appSessionId: string, path: string) => appSessionId === MAIN_A && (how.results ?? []).includes(path);
    return installDisk(files, { outside: ['/elsewhere'], results, links: how.links ?? [{ from: { file: DOC }, path: OUT }], older: how.older });
  }
  const shown = (path = OUT) => useViewer.getState().entries.get(FILE(path));
  const reads = (main: ReturnType<typeof installDisk>, path = OUT) => main.callsOf('files.read').filter((input) => input.path === path);
  const asked = (path: string, extra: Record<string, unknown> = {}) => ({ appSessionId: MAIN_A, path, offset: 0, length: FILES_READ_DEFAULT_LENGTH, hash: true, named: true, ...extra });
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
  const typed = (text: string) => act(() => view().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));
  const saveButton = () => screen.queryByRole('button', { name: 'Save' });
  const label = () => document.querySelector<HTMLElement>('[data-read-only]');
  const retryButton = () => document.querySelector<HTMLButtonElement>('[data-notice-retry]');
  const sideFiles = () => (useLayout.getState().panelBySession.get(A)?.tabs ?? []).filter((tab) => tab.toolId === 'files').map((tab) => useLayout.getState().panelParams[tab.id]);
  const mainFile = (path: string) => currentSet(useLayout.getState().main).panes.flatMap((pane) => pane.tabs).find((tab) => tab.kind === 'file' && tab.path === path);
  // A file's main tab and its viewer, as an open from the main area makes them
  const showFile = (path: string) => {
    act(() => void openFile(A, path, null, { main: true }));
    return render(<FileViewer tab={fileTab(path)} />);
  };
  // The shown Markdown file `DOC` and its link to `path`, found before anything else is drawn with that title
  const linkIn = async (path = OUT, doc = DOC) => {
    showFile(doc);
    await waitFor(() => expect(shown(doc)?.status).toBe('ready'));
    return screen.findByRole('button', { description: path });
  };
  const click = (chip: HTMLElement, main = true) => act(() => void fireEvent.click(chip, { metaKey: main }));
  const unreachable = () => fail('files.read: no answer within 10 s', 'timeout');

  it('a relative link opens against the shown file’s folder beside the chat, and on ⌘ in the main area (L4)', async () => {
    disk({ '/r/docs/guide.md': '[setup](setup.md) and [the app](../app.ts#L3)', '/r/docs/setup.md': 's\n', '/r/app.ts': 'a\n' });
    click(await linkIn('setup.md'), false);
    expect(sideFiles()).toEqual([{ file: '/r/docs/setup.md', line: null, preview: true }]);
    click(screen.getByRole('button', { description: '../app.ts' }));
    expect(mainFile('/r/app.ts')).toMatchObject({ line: 3, appSessionId: A });
  });

  it('K1: the click follows from the shown file before its one read; the file opens beside the chat, and on ⌘ in the main area editable, with no label, and Save writes it', async () => {
    const main = disk({ [DOC]: `Notes: ${LINKED}`, [OUT]: 'one\n' });
    const chip = await linkIn();
    click(chip, false);
    expect(main.callsOf('files.follow')).toEqual([FROM_DOC]);
    expect(sideFiles()).toEqual([{ file: OUT, line: null, preview: true }]); // nothing of the source on the tab
    await settle(); // that follow answered
    click(chip);
    expect(main.callsOf('files.follow')).toHaveLength(2); // the first had settled, so this is a follow of its own
    render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', editable: true, named: true, locked: null, pin: OUT }));
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
    expect(label()).toBeNull();
    expect(reads(main)).toEqual([asked(OUT)]);
    const order = main.calls.filter((call) => call.input.path === OUT && call.name !== 'files.watch').map((call) => call.name);
    expect(order).toEqual(['files.follow', 'files.follow', 'files.read']);
    typed('two ');
    await waitFor(() => expect(shown()!.dirty).toBe(true));
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.files[OUT]).toBe('two one\n'));
    expect(main.callsOf('files.writeOutside')).toEqual([{ appSessionId: MAIN_A, path: OUT, content: 'two one\n', expectedHash: fakeHash('one\n'), real: OUT }]);
  });

  it('X3.4 (M4): a relative chip of a file at /base/dir/doc.md follows with the entry’s path as its source and the path the read then asks; an artifact’s view follows nothing', async () => {
    const main = disk({ '/base/dir/doc.md': '[a](sub/a.md) and [out](/elsewhere/notes.txt)', '/base/dir/sub/a.md': 'a\n', [OUT]: 'the notes\n' });
    click(await linkIn('sub/a.md', '/base/dir/doc.md'));
    render(<FileViewer tab={fileTab('/base/dir/sub/a.md')} />);
    await waitFor(() => expect(shown('/base/dir/sub/a.md')?.status).toBe('ready'));
    const [followed] = main.callsOf('files.follow');
    expect(followed).toEqual({ appSessionId: MAIN_A, path: '/base/dir/sub/a.md', from: { file: '/base/dir/doc.md' } });
    expect(reads(main, '/base/dir/sub/a.md').map((input) => input.path)).toEqual([followed.path]);
    cleanup();
    // an artifact's view names no source: an absolute link, which a follow could take, follows nothing
    render(<MarkdownView entry={shown('/base/dir/doc.md')!} artifactView />);
    click(screen.getByRole('button', { description: OUT }));
    expect(mainFile(OUT)).toBeDefined(); // the open was made
    expect(main.callsOf('files.follow')).toHaveLength(1);
  });

  it('W1 (a): while the follow is under way the tab shows its loading state and sends no files.read; when it is answered, exactly one', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    const held = main.hold('files.follow');
    click(chip);
    render(<FileViewer tab={fileTab(OUT)} />);
    await settle();
    expect(main.callsOf('files.watch')).toContainEqual({ appSessionId: MAIN_A, path: '/elsewhere' }); // the watch was asked; the read waits
    expect(shown()).toMatchObject({ status: 'loading', pending: 1 });
    expect(reads(main)).toEqual([]);
    await act(async () => held.release());
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', text: 'the notes\n', editable: true }));
    await settle();
    expect(reads(main)).toEqual([asked(OUT)]); // one read: it noted the count after the wait, so nothing reads again
  });

  it('W1 (b), K11: a follow a daemon of an older build refuses settles the wait: the read is sent and its refusal draws the notice', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' }, { older: true });
    click(await linkIn());
    render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(noticeLines()).toEqual(outsideHere(OUT)));
    expect(main.callsOf('files.follow')).toEqual([FROM_DOC]);
    expect(reads(main)).toEqual([asked(OUT)]);
  });

  it('W1 (f): a tab that shows the file’s refusal is read again after the follow, and then shows the file', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    showFile(OUT);
    await waitFor(() => expect(noticeLines()).toEqual(outsideHere(OUT)));
    click(chip);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', text: 'the notes\n', editable: true }));
    expect(reads(main)).toEqual([asked(OUT), asked(OUT)]);
  });

  it('W1 (g): a read sent before the click that lands refused after the follow found the link is read once more: two reads in all', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    const before = main.hold('files.read'); // answered as the disk is when it arrives: refused, no record yet
    showFile(OUT);
    await waitFor(() => expect(reads(main)).toHaveLength(1));
    click(chip); // the read is pending, so the open itself reads nothing
    await waitFor(() => expect(main.linked(MAIN_A, OUT)).toEqual({ why: null }));
    await settle();
    expect(reads(main)).toHaveLength(1);
    await act(async () => before.release());
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', text: 'the notes\n', editable: true }));
    await settle();
    expect(reads(main)).toEqual([asked(OUT), asked(OUT)]);
  });

  it('W1 (g): a file that opened read-only before the click is read once more after the follow, and is editable', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' }, { results: [OUT] });
    const chip = await linkIn();
    const before = main.hold('files.read');
    showFile(OUT);
    await waitFor(() => expect(reads(main)).toHaveLength(1));
    click(chip);
    await waitFor(() => expect(main.linked(MAIN_A, OUT)).not.toBeNull());
    await act(async () => before.release());
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', locked: null, editable: true }));
    await settle();
    expect(reads(main)).toHaveLength(2);
  });

  it('W1 (g): the held read landing refused before the follow answers waits for it, then reads once more: two reads in all', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    const before = main.hold('files.read');
    showFile(OUT);
    await waitFor(() => expect(reads(main)).toHaveLength(1));
    const followed = main.hold('files.follow');
    click(chip);
    await act(async () => before.release());
    await waitFor(() => expect(noticeLines()).toEqual(outsideHere(OUT))); // drawn as it is
    await settle();
    expect(reads(main)).toHaveLength(1);
    await act(async () => followed.release());
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', text: 'the notes\n' }));
    await settle();
    expect(reads(main)).toHaveLength(2);
  });

  it('W1 (g) and Retry: a Retry’s read out when the follow found the link starts nothing meanwhile; landing refused it is read once more, the guard held to the end', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    main.answers.by = (name, input) => (name === 'files.read' && input.path === OUT ? unreachable() : null);
    showFile(OUT);
    await waitFor(() => expect(retryButton()?.disabled).toBe(false));
    main.answers.by = () => null;
    const retried = main.hold('files.read'); // Retry's read, answered refused: no record yet
    fireEvent.click(retryButton()!);
    await waitFor(() => expect(reads(main)).toHaveLength(2));
    click(chip);
    await waitFor(() => expect(main.linked(MAIN_A, OUT)).not.toBeNull());
    await settle();
    expect(reads(main)).toHaveLength(2); // nothing read while Retry's read is out
    const again = main.hold('files.read');
    await act(async () => retried.release());
    await waitFor(() => expect(reads(main)).toHaveLength(3));
    expect(shown()).toMatchObject({ retrying: true }); // the read again holds the guard Retry took
    await act(async () => again.release());
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', retrying: false }));
    await settle();
    expect(reads(main)).toHaveLength(3);
  });

  it('K4: a file a read-only Markdown file links opens read-only with its own sentence and Open File…; once the Markdown file is chosen, the same link opens it editable', async () => {
    const SOURCE = '/elsewhere/docs/guide.md';
    const main = disk({ [SOURCE]: LINKED, [OUT]: 'the notes\n' }, { results: [SOURCE], links: [{ from: { file: SOURCE }, path: OUT }] });
    const chip = await linkIn(OUT, SOURCE);
    expect(shown(SOURCE)).toMatchObject({ locked: 'result' });
    click(chip);
    render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', named: true, locked: 'linked', editable: false }));
    expect(readOnlyReason(shown()!)).toBe('linked');
    const at = [...document.querySelectorAll<HTMLElement>('[data-read-only]')].find((node) => node.getAttribute('data-read-only') === 'linked')!;
    expect(at.getAttribute('aria-description')).toBe(LINKED_ONLY);
    fireEvent.click(at);
    const panel = await screen.findByRole('dialog');
    expect(within(panel).getByText(LINKED_ONLY)).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Open File…' })).not.toBeNull();
    main.grant(MAIN_A, SOURCE); // the person chose the Markdown file
    click(chip);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', locked: null, editable: true }));
    expect(main.linked(MAIN_A, OUT)).toEqual({ why: null });
  });

  it('K5: a subagent’s link follows from its transcript, and a file its counted text names opens editable', async () => {
    const main = disk({ [OUT]: 'the notes\n' }, { links: [{ from: { agent: 'agent-1' }, path: OUT }] });
    act(() => codeTranscriptActions.openFile(OUT, undefined, A, { main: true, agent: 'agent-1' })); // a subagent's chip, as the child's mount opens it (Transcript.tsx gives `agent`)
    render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', locked: null, editable: true }));
    expect(main.callsOf('files.follow')).toEqual([{ appSessionId: MAIN_A, path: OUT, from: { agent: 'agent-1' } }]);
  });

  it('K8: an open the agent asked for never follows, and a file only a link record admits is refused to it; the person’s own click then opens it', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    act(() => void openFile(A, OUT, null, { main: true, asked: 'agent', from: { file: DOC } }));
    expect(main.callsOf('files.follow')).toEqual([]);
    click(chip); // the person's click records the link; the agent's mark on the tab still reads as the agent's
    await waitFor(() => expect(main.linked(MAIN_A, OUT)).not.toBeNull());
    const agentTab = render(<FileViewer tab={fileTab(OUT)} agent />);
    await waitFor(() => expect(noticeLines()).toEqual(outsideHere(OUT)));
    expect(reads(main).at(-1)).toEqual(asked(OUT, { agent: true }));
    agentTab.unmount();
    render(<FileViewer tab={fileTab(OUT)} />); // the person's tab: read without the mark
    click(chip);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', agent: false, editable: true }));
    expect(reads(main).at(-1)).toEqual(asked(OUT));
  });

  // The branch panel (scalpel-4, finding 1): the agent's open still reading when the person's own open takes the tab back
  // and that read refuses; the click's open then finds only the agent's superseded read pending, which lands nowhere
  it('W1 (f): a click whose open finds only a superseded read pending reads the file after the follow (the branch panel)', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'the notes\n' });
    const chip = await linkIn();
    const agentsRead = main.hold('files.read'); // the agent's open, its read held
    render(<FileViewer tab={fileTab(OUT)} agent />);
    await waitFor(() => expect(reads(main)).toHaveLength(1));
    act(() => void openFile(A, OUT, null, { main: true })); // the person's own open: the agent's mark goes, and the file is read again
    await waitFor(() => expect(noticeLines()).toEqual(outsideHere(OUT))); // that read refused, the agent's still out
    click(chip);
    await waitFor(() => expect(main.linked(MAIN_A, OUT)).toEqual({ why: null }));
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', text: 'the notes\n', editable: true }));
    await act(async () => agentsRead.release());
    await settle();
    expect(shown()).toMatchObject({ status: 'ready', text: 'the notes\n', editable: true });
  });

  // The branch panel (scalpel-4, finding 3): a Save made under session A answers after the tab moved to B, whose read waits
  // on a follow of B's own: that read lands, and the tab shows B's answer, not A's writable state
  it('a Save of the tab’s earlier session that answers while the tab’s read for its new session waits on a follow leaves that read to land (the branch panel)', async () => {
    const main = disk({ [DOC]: LINKED, [OUT]: 'one\n' });
    const chip = await linkIn();
    click(chip);
    const { rerender } = render(<FileViewer tab={fileTab(OUT)} />);
    await waitFor(() => expect(shown()).toMatchObject({ status: 'ready', editable: true }));
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
    typed('two ');
    await waitFor(() => expect(shown()!.dirty).toBe(true));
    const write = main.hold('files.writeOutside');
    fireEvent.click(saveButton()!);
    await waitFor(() => expect(main.callsOf('files.writeOutside')).toHaveLength(1));
    const followed = main.hold('files.follow');
    act(() => follow(B, OUT, { file: '/r/docs/other.md' })); // B's click on a link that holds nothing for it
    rerender(<FileViewer tab={fileTab(OUT, null, B)} />); // the tab moves to B, its save out
    await waitFor(() => expect(shown()).toMatchObject({ appSessionId: B, pending: 1 })); // B's read, waiting on the follow
    await act(async () => write.release());
    await waitFor(() => expect(shown()).toMatchObject({ saving: false, dirty: false }));
    await act(async () => followed.release());
    await waitFor(() => expect(shown()).toMatchObject({ appSessionId: B, status: 'error', editable: false }));
    expect(noticeLines()).toEqual(outsideHere(OUT));
    expect(main.files[OUT]).toBe('two one\n');
  });
});

// ---- UX wave U6b-4b (docs/doperpowers/plans/2026-11-18-ux-wave-U6b-4b-links.md, M3; Interfaces §C, S1, "The look") ------
// A file that cannot be read shows the notice of its cause where "Refused: " and the command's words stood: its sentences,
// the path (with Copy path where the path is outside the folders), Retry where reading again can help, and the command's
// own words last. Retry is the store's `retry`: one read per press, held from the press until that read has settled, and
// none while a save is out; under unsaved edits it reads as a watch's event does, the edits standing. Invented paths under
// `/elsewhere` (outside session A's folders) and `/r`, invented text.
describe('the notice of a file that cannot be read (U6b-4b)', () => {
  const OUT = '/elsewhere/notes.txt';
  const CODE = '/r/a.ts';
  const T = addressOf(OTHER_MACHINE, 'app-notice' as AppSessionId); // a session MAWS runs on studio
  const offs: (() => void)[] = [];
  beforeEach(() => {
    useViewer.getState().reset();
    useFiles.getState().reset();
    useLayout.setState({ ...showing(mainShowing(A)), hydrated: true });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    leaveRl2();
    resetRemoteLaneBStore();
  });

  const unreachable = (message = 'files.read: the files service is not running') => fail(message, 'host_unavailable');
  function disk(files: Record<string, string>) {
    const served = installDisk(files, { outside: ['/elsewhere'], names: () => false });
    offs.push(connectCodeEvents());
    return served;
  }
  const tabOf = (path: string, appSessionId: AppSessionId = A): Extract<TabRef, { kind: 'file' }> => ({ id: `file:${machineOf(appSessionId)}:${path}`, kind: 'file', path, line: null, appSessionId, machine: machineOf(appSessionId), pinned: false });
  const shown = (path: string, appSessionId: AppSessionId = A) => useViewer.getState().entries.get(tabOf(path, appSessionId).id);
  const show = (path: string, appSessionId: AppSessionId = A) => {
    act(() => void openFile(appSessionId, path, null, { main: true }));
    return render(<FileViewer tab={tabOf(path, appSessionId)} />);
  };
  const block = () => document.querySelector<HTMLElement>('[data-refusal]');
  const retry = () => block()?.querySelector<HTMLButtonElement>('[data-notice-retry]') ?? null;
  const reads = (main: { callsOf: ReturnType<typeof installDisk>['callsOf'] }, path: string) => main.callsOf('files.read').filter((input) => input.path === path);
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  const view = () => EditorView.findFromDOM(document.querySelector('.cm-editor') as HTMLElement)!;
  const typed = (text: string) => act(() => view().dispatch({ changes: { from: 0, insert: text }, userEvent: 'input.type', annotations: isolateHistory.of('full') }));

  it('L7: on this Mac a path outside the folders the session has no evidence for reads the first notice: three sentences, the path with Copy path, the command’s words small, and no Retry', async () => {
    disk({ [OUT]: 'secret\n' });
    const writeText = vi.fn(async () => {});
    const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    try {
      show(OUT);
      await waitFor(() => expect(block()).not.toBeNull());
      expect(block()!.getAttribute('role')).toBe('alert');
      expect(noticeCause()).toBe('outside');
      expect(noticeLines()).toEqual(outsideHere(OUT));
      expect(block()!.querySelector('p')!.textContent).toBe('This file is outside the folders this session works in.'); // the headline, first
      expect(block()!.querySelector('[data-notice-detail]')).toBeNull(); // the word cut (N11): the headline names the cause
      for (const line of noticeLines()) expect(line).not.toMatch(/^(Refused|files\.)/);
      expect(retry()).toBeNull();
      await act(async () => void fireEvent.click(within(block()!).getByRole('button', { name: 'Copy path' })));
      expect(writeText).toHaveBeenCalledExactlyOnceWith(OUT);
      expect(block()!.querySelector('[data-notice-copy]')!.textContent).toBe('Copied');
      expect(document.body.textContent).not.toContain('secret\n');
    } finally {
      if (before) Object.defineProperty(navigator, 'clipboard', before);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('L10 and S1 (b): with this Mac’s daemon not answering the notice offers Retry, which reads the file and shows it', async () => {
    const main = disk({ [CODE]: 'export const a = 1;\n' });
    main.answers.by = (name) => (name === 'files.read' ? unreachable() : null);
    show(CODE);
    await waitFor(() => expect(noticeCause()).toBe('unreachable'));
    expect(noticeLines()).toEqual(["MAWS's service on this Mac is not answering.", CODE]);
    expect(retry()!.disabled).toBe(false);
    main.answers.by = () => null; // the daemon answers again
    fireEvent.click(retry()!);
    await waitFor(() => expect(codeText()).toBe('export const a = 1;'));
    expect(block()).toBeNull();
    expect(shown(CODE)).toMatchObject({ status: 'ready', error: null, failure: null, retrying: false });
  });

  it('S1 (a): a second press while the file’s watch has not answered starts nothing, the button drawn disabled; one read follows the watch', async () => {
    const main = disk({ [CODE]: 'a\n' });
    // the first watch is refused, so a read again takes the watch again first (the Files store installs a refused watch again)
    let watches = 0;
    main.answers.by = (name) => (name === 'files.watch' && ++watches === 1 ? fail('files.watch: the files service is not running', 'host_unavailable') : name === 'files.read' ? unreachable() : null);
    show(CODE);
    await waitFor(() => expect(noticeCause()).toBe('unreachable'));
    main.answers.by = (name) => (name === 'files.read' ? unreachable() : null);
    const watch = main.hold('files.watch');
    fireEvent.click(retry()!);
    await waitFor(() => expect(retry()!.disabled).toBe(true));
    fireEvent.click(retry()!);
    act(() => useViewer.getState().retry(tabOf(CODE).id)); // the act itself refuses too, not only the button
    await settle();
    expect(main.callsOf('files.watch')).toHaveLength(2);
    expect(reads(main, CODE)).toHaveLength(1); // none yet: the read waits for the watch
    watch.release();
    await waitFor(() => expect(reads(main, CODE)).toHaveLength(2));
    await waitFor(() => expect(retry()!.disabled).toBe(false));
    await settle();
    expect(reads(main, CODE)).toHaveLength(2);
  });

  it('S1 (e): under unsaved edits a re-read that failed shows the notice over them; Retry keeps the edit while held, and lands the file with the edit standing', async () => {
    const main = disk({ [CODE]: 'one\n' });
    show(CODE);
    await waitFor(() => expect(shown(CODE)).toMatchObject({ status: 'ready', editable: true }));
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
    typed('mine ');
    await waitFor(() => expect(shown(CODE)!.dirty).toBe(true));
    main.answers.by = (name) => (name === 'files.read' ? unreachable() : null);
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: CODE, kind: 'changed' }));
    await waitFor(() => expect(noticeCause()).toBe('unreachable'));
    expect(shown(CODE)).toMatchObject({ status: 'error', dirty: true });
    expect(existingViewState(tabOf(CODE).id)?.docOf?.()).toBe('mine one\n');
    expect(view().state.doc.toString(), 'in view below the notice').toBe('mine one\n'); // RW9 F3
    expect(view().state.facet(EditorView.editable)).toBe(true);

    // held: the notice stands and so does the edit
    main.answers.by = () => null;
    const read = main.hold('files.read');
    fireEvent.click(retry()!);
    await waitFor(() => expect(shown(CODE)!.pending).toBe(1));
    expect(noticeCause()).toBe('unreachable');
    expect(retry()!.disabled).toBe(true);
    expect(shown(CODE)).toMatchObject({ dirty: true });
    read.release();
    // answered with the file: the notice goes, the entry still unsaved, the edited text in the editor
    await waitFor(() => expect(block()).toBeNull());
    expect(shown(CODE)).toMatchObject({ status: 'ready', dirty: true, sourceView: false, failure: null });
    await waitFor(() => expect(codeText()).toBe('mine one'));
  });

  it('S1 (f), the other order: Retry pressed while the watch is held, then a save whose conflict read is out when the watch answers: Retry reads nothing, and the conflict view stands', async () => {
    const main = disk({ [CODE]: 'one\n' });
    let watches = 0; // the first watch is refused, so Retry takes the watch again and waits for it
    main.answers.by = (name) => (name === 'files.watch' && ++watches === 1 ? fail('files.watch: the files service is not running', 'host_unavailable') : null);
    show(CODE);
    await waitFor(() => expect(view().state.facet(EditorView.editable)).toBe(true));
    typed('mine ');
    await waitFor(() => expect(shown(CODE)!.dirty).toBe(true));
    main.files[CODE] = 'theirs\n'; // changed on disk: the save will conflict
    main.answers.by = (name) => (name === 'files.read' ? unreachable() : null);
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: CODE, kind: 'changed' }));
    await waitFor(() => expect(noticeCause()).toBe('unreachable'));
    main.answers.by = () => null;
    const watch = main.hold('files.watch');
    fireEvent.click(retry()!);
    await waitFor(() => expect(main.callsOf('files.watch')).toHaveLength(2));
    const before = reads(main, CODE).length;
    const conflictRead = main.hold('files.read');
    let saved: Promise<unknown> = Promise.resolve();
    act(() => void (saved = useViewer.getState().save(tabOf(CODE).id)));
    await waitFor(() => expect(reads(main, CODE)).toHaveLength(before + 1)); // the save's conflict read, out
    watch.release();
    await settle();
    conflictRead.release();
    expect(await act(() => saved)).toBe('conflict');
    await settle();
    expect(reads(main, CODE)).toHaveLength(before + 1); // Retry read nothing
    expect(shown(CODE)).toMatchObject({ saving: false, retrying: false, dirty: true, theirs: { view: 'merge', text: 'theirs\n' } });
  });

  // The branch review: the folder's watch invalidated while Retry waits for it is read by Retry's own read, once the watch
  // installed again has answered: one read, whose file is shown
  it('S1 (a): an invalidation while Retry waits for the watch starts no second read; Retry’s read shows the file', async () => {
    const main = disk({ [CODE]: 'a\n' });
    let watches = 0; // the first watch is refused, so Retry takes the watch again and waits for it
    main.answers.by = (name) => (name === 'files.watch' && ++watches === 1 ? fail('files.watch: the files service is not running', 'host_unavailable') : name === 'files.read' ? unreachable() : null);
    show(CODE);
    await waitFor(() => expect(noticeCause()).toBe('unreachable'));
    main.answers.by = () => null; // the daemon answers again
    const watch = main.hold('files.watch');
    fireEvent.click(retry()!);
    await waitFor(() => expect(main.callsOf('files.watch')).toHaveLength(2));
    const before = reads(main, CODE).length;
    act(() => main.emit('files.changed', { appSessionId: MAIN_A, path: '/r', kind: 'invalidated' }));
    watch.release();
    await waitFor(() => expect(codeText()).toBe('a'));
    await settle();
    expect(reads(main, CODE)).toHaveLength(before + 1);
    expect(shown(CODE)).toMatchObject({ status: 'ready', error: null, failure: null, retrying: false, pending: 0 });
    expect(block()).toBeNull();
  });

  it('keeps a File artifact’s drawn first page when the next loses the link, then completes it without a session watch', async () => {
    const artifactId = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
    const tabId = `artifact:${artifactId}:3`;
    overRl2(T);
    recordArtifactMachine(artifactId, OTHER_MACHINE, TEST_MACHINE);
    const pending = deferred<ReturnType<typeof fail>>();
    const page = (content: string, offset: number, truncated: boolean) => ok({ encoding: 'utf8', content, bytes: 8, offset, length: content.length, truncated, mime: 'text/plain', hash: null, utf8: null });
    let back = false;
    installFakeMain((name, input) => {
      if (name !== 'library.read') return fail(`unexpected ${name}`);
      if (back) return page('one\ntwo\n', 0, false);
      return input.offset === 0 ? page('one\n', 0, true) : pending.promise;
    });
    try {
      render(<FileBody tabId={tabId} appSessionId={null} path="/r/notes.txt" readOnly artifactView artifact={{ artifactId, machine: OTHER_MACHINE, revision: 3 }} />);
      await waitFor(() => expect(codeText()).toBe('one'));
      act(() => rosterSays(T, { state: 'down' }));
      await act(async () => pending.resolve(unreachable()));
      expect(codeText()).toBe('one');
      back = true;
      act(() => rosterSays(T, { state: 'up', generation: 2 }));
      await waitFor(() => expect(codeText()).toBe('onetwo'));
    } finally {
      resetArtifactMachines();
    }
  });

  // The branch review: a File artifact of another machine, read by the artifact alone (its session not in the window),
  // names the artifact's machine when the read fails, not this Mac's service
  it('a Library File artifact of another machine whose session the window does not know names that machine', async () => {
    const ARTIFACT = '6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b';
    const main = disk({});
    overRl2(T); // the roster names the other machine studio
    main.answers.by = (name) => (name === 'library.read' ? unreachable('library.read: machine studio is not reachable') : null);
    const artifactView = (tabId: string, machine: typeof TEST_MACHINE) => render(<FileBody tabId={tabId} appSessionId={null} path="/r/notes.txt" readOnly artifactView artifact={{ artifactId: ARTIFACT, machine, revision: 3 }} />);
    try {
      recordArtifactMachine(ARTIFACT, OTHER_MACHINE, TEST_MACHINE);
      artifactView(`artifact:${ARTIFACT}:3`, OTHER_MACHINE);
      await waitFor(() => expect(noticeCause()).toBe('unreachable'));
      expect(noticeLines()[0]).toBe('studio doesn’t answer.');
      expect(retry()).not.toBeNull();
      // the control: the same artifact of this Mac
      cleanup();
      useViewer.getState().reset();
      resetArtifactMachines();
      artifactView(`artifact:${ARTIFACT}:3:r1`, TEST_MACHINE);
      await waitFor(() => expect(noticeCause()).toBe('unreachable'));
      expect(noticeLines()[0]).toBe("MAWS's service on this Mac is not answering.");
    } finally {
      resetArtifactMachines();
    }
  });

  describe('a session on another machine', () => {
    beforeEach(() => overRl2(T));
    const listed = (mine: boolean | null) =>
      useSessions.setState((s) => {
        const next = new Map(s.listed);
        if (mine === null) next.delete(T);
        else next.set(T, { ...s.listed.get(T)!, mine });
        return { listed: next };
      });
    const grade = () => refused('files.read: refused grade by machine studio', 'grade');

    it.each([
      [true, 'not-on-record', 'studio does not have this session on record right now.', true],
      [false, 'no-access', 'Your access to this session on studio does not include its files.', false],
      [null, 'other', 'This file could not be opened.', true],
    ] as const)('L9: a grade refusal of the read, the listing’s mine %s, reads %s', async (mine, cause, headline, offersRetry) => {
      const main = disk({ '/r/a.ts': 'a\n' });
      main.answers.by = (name) => (name === 'files.read' ? grade() : null);
      listed(mine);
      show('/r/a.ts', T);
      await waitFor(() => expect(noticeCause()).toBe(cause));
      expect(noticeLines()).toEqual(cause === 'other' ? [headline, '/r/a.ts', 'files.read: refused grade by machine studio'] : [headline, '/r/a.ts']); // N11
      expect(retry() !== null).toBe(offersRetry);
    });

    it('L9: Retry pressed while the invalidation’s read is held is drawn disabled and starts nothing; the held read shows the file', async () => {
      const main = disk({ '/r/a.ts': 'from studio\n' });
      main.answers.by = (name) => (name === 'files.read' ? unreachable('files.read: machine studio is not reachable') : null);
      show('/r/a.ts', T);
      await waitFor(() => expect(noticeCause()).toBe('unreachable'));
      main.answers.by = () => null;
      const before = reads(main, '/r/a.ts').length;
      const read = main.hold('files.read');
      act(() => main.emit('files.changed', { appSessionId: bareOf(T), path: '/r', kind: 'invalidated' }, OTHER_MACHINE));
      await waitFor(() => expect(reads(main, '/r/a.ts')).toHaveLength(before + 1));
      await waitFor(() => expect(retry()?.disabled).toBe(true)); // the notice stands while the read is out
      expect(noticeCause()).toBe('unreachable');
      fireEvent.click(retry()!);
      act(() => useViewer.getState().retry(tabOf('/r/a.ts', T).id));
      await settle();
      expect(reads(main, '/r/a.ts')).toHaveLength(before + 1);
      read.release();
      await waitFor(() => expect(codeText()).toBe('from studio'));
      await settle();
      expect(reads(main, '/r/a.ts')).toHaveLength(before + 1);
      expect(shown('/r/a.ts', T)).toMatchObject({ status: 'ready', retrying: false, pending: 0 });
      expect(block()).toBeNull();
    });
  });
});
