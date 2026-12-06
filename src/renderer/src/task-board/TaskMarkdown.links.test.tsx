// A task's body's links to files (the Task Board's B7c, MAWS issue 1055): where the surface's host opens a path (the app's
// `openPath`), a path link is the transcript's own path link and its press hands the host the path and line the
// transcript's chip reads from it, absolute, `file:///`, `#L42` and `:42` alike, and nothing else of the app's actions; a
// link whose path is the name of one of the task's files opens that file as its tile does, on any surface, a picture
// at full size and a video playing; on a surface that opens no path every other path link is refused, its title naming
// the app. Each open names the engine session the words are the asker's. An image the body does not place, whose source
// is a path (absolute or relative), opens as a path link does.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { BoardFile } from '@shared/task-board/model';
import { NO_ACTIONS, setHostActions, turnFileLinks, type TranscriptActions } from '../transcript/view/context';
import { TaskMarkdown } from './TaskMarkdown';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const RUN: BoardFile = { id: '2'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const SPACED: BoardFile = { id: '3'.repeat(64), name: 'the run.png', kind: 'image/png', bytes: 512 };
const FILES = [CONSOLE, RUN, SPACED];
const ASKER = '5eed0000-0000-4000-8000-0000000000a1';

const app: TranscriptActions = { ...NO_ACTIONS, openExternal: vi.fn(), openFile: vi.fn(), openArtifact: vi.fn(), openArtifactTab: vi.fn(), showOpenArtifactTab: vi.fn(() => false) };
beforeAll(() => turnFileLinks(true)); // as the window's entry turns it on: an inline `file:` link with an empty host is a path link
afterAll(() => turnFileLinks(false));
beforeEach(() => {
  setHostActions(app); // the app's own actions, which no task's link may reach
  vi.stubGlobal('IntersectionObserver', undefined);
});
afterEach(() => {
  cleanup();
  setHostActions(NO_ACTIONS);
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function draw(markdown: string, opts: { openPath?: boolean; files?: readonly BoardFile[]; file?: AttachedFileHost['file']; writerHere?: boolean } = {}) {
  const opened: [string, number | undefined, string][] = [];
  const mains: (boolean | undefined)[] = []; // each open's placement: the main area (a Command-click) or beside the chat
  const asked: string[] = [];
  const file: AttachedFileHost['file'] = opts.file ?? ((id) => (asked.push(id), Promise.resolve({ ok: true, url: `blob:test/${id.slice(0, 1)}`, release: () => {} })));
  const host = {
    openLink: () => {},
    file,
    ...(opts.openPath !== false && { openPath: (path: string, line: number | undefined, session: string, options?: { main?: boolean }) => void (opened.push([path, line, session]), mains.push(options?.main)) }),
    ...(opts.writerHere !== undefined && { writerHere: (session: string) => (session === ASKER ? opts.writerHere! : true) }),
  };
  const view = render(<TaskMarkdown markdown={markdown} host={host} session={ASKER} files={opts.files ?? FILES} />);
  return { view, opened, mains, asked };
}

const pathLink = (root: ParentNode, path: string) => root.querySelector(`[data-chip="path"][data-path="${path}"]`) as HTMLElement | null;

describe('a path link where the host opens paths (the app)', () => {
  it('hands the host the path and the line the transcript’s chip reads, absolute, file:///, #L42, :42 and relative, and nothing of the app’s actions', () => {
    const { view, opened } = draw('[a](/abs/x.md) [b](/abs/x.png#L3) [c](file:///abs/x.html) [d](rel/x.md) [e](src/y.ts:42)');
    for (const path of ['/abs/x.md', '/abs/x.png', '/abs/x.html', 'rel/x.md', 'src/y.ts']) fireEvent.click(pathLink(view.container, path)!);
    expect(opened).toEqual([
      ['/abs/x.md', undefined, ASKER],
      ['/abs/x.png', 3, ASKER],
      ['/abs/x.html', undefined, ASKER],
      ['rel/x.md', undefined, ASKER],
      ['src/y.ts', 42, ASKER],
    ]);
    expect(view.container.querySelectorAll('[data-link-refused]')).toHaveLength(0);
    expect(view.container.querySelectorAll('[href]')).toHaveLength(0); // a path link is never an anchor a middle click or a drag could follow
    for (const action of [app.openFile, app.openExternal, app.openArtifact, app.openArtifactTab]) expect(action).not.toHaveBeenCalled();
  });

  it('opens from the keyboard as the transcript’s chip does', () => {
    const { view, opened } = draw('Read [the notes](/abs/notes.md).');
    const link = pathLink(view.container, '/abs/notes.md')!;
    expect(link.getAttribute('role')).toBe('button');
    fireEvent.keyDown(link, { key: 'Enter' });
    expect(opened).toEqual([['/abs/notes.md', undefined, ASKER]]);
  });

  it('opens an image of no file whose source is a path, absolute or relative, as the transcript’s own image chip, its line read; one with a scheme refused', () => {
    const { view, opened } = draw('![the shot](/abs/shots/x.png) ![nearby](shots/my%20y.png) ![lined](/abs/shots/l.png#L3) ![web](https://example.com/z.png)');
    fireEvent.click(screen.getByRole('button', { name: /the shot/ }));
    fireEvent.click(screen.getByRole('button', { name: /nearby/ }));
    fireEvent.click(screen.getByRole('button', { name: /lined/ }));
    expect(opened).toEqual([
      ['/abs/shots/x.png', undefined, ASKER],
      ['shots/my y.png', undefined, ASKER],
      ['/abs/shots/l.png', 3, ASKER],
    ]);
    expect(screen.getByText('web').closest('[data-link-refused]')).not.toBeNull();
    expect(view.container.querySelectorAll('img')).toHaveLength(0); // nothing is loaded
  });

  it('places the open as the transcript’s chip does: beside the chat, and in the main area at a Command-click, a path link and an image alike', () => {
    const { view, opened, mains } = draw('[a](/abs/x.md) ![b](/abs/b.png)');
    fireEvent.click(pathLink(view.container, '/abs/x.md')!);
    fireEvent.click(pathLink(view.container, '/abs/x.md')!, { metaKey: true });
    const image = view.container.querySelector('[data-chip="image"][data-path="/abs/b.png"]')!;
    fireEvent.click(image);
    fireEvent.click(image, { metaKey: true });
    expect(opened.map(([path]) => path)).toEqual(['/abs/x.md', '/abs/x.md', '/abs/b.png', '/abs/b.png']);
    expect(mains).toEqual([false, true, false, true]);
  });

  it('where the writer’s session is not on this machine, opens an absolute path and refuses a relative one, its title saying so', () => {
    const { view, opened } = draw('[abs](/abs/x.md) [rel](docs/notes.md) [line](src/y.ts:42) ![shot](shots/x.png) ![far](/abs/far.png) [home](~/notes/h.md) [console](console.png)', { writerHere: false });
    fireEvent.click(pathLink(view.container, '/abs/x.md')!);
    fireEvent.click(view.container.querySelector('[data-chip="image"][data-path="/abs/far.png"]')!);
    fireEvent.click(pathLink(view.container, '~/notes/h.md')!); // the machine's home, which no session's folder moves
    expect(opened).toEqual([
      ['/abs/x.md', undefined, ASKER],
      ['/abs/far.png', undefined, ASKER],
      ['~/notes/h.md', undefined, ASKER],
    ]);
    for (const name of ['rel', 'line', 'shot']) {
      const link = screen.getByText(name).closest('[data-link-refused]')!;
      expect(link).not.toBeNull();
      expect(link.getAttribute('title')).toBe('Its session isn’t on this Mac');
      fireEvent.click(link);
    }
    expect(opened).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'console' })).not.toBeNull(); // a file of the task opens as ever
  });

  it('leaves a web link and a mailto: as they were', () => {
    const { view, opened } = draw('[web](https://example.com/a) [mail](mailto:someone@example.com)');
    expect(screen.getByRole('link', { name: 'web' }).getAttribute('href')).toBe('https://example.com/a');
    expect(screen.getByText('mail').closest('[data-link-refused]')).not.toBeNull();
    expect(screen.getByText('mail').closest('[data-link-refused]')!.getAttribute('title')).toBeNull();
    expect(view.container.querySelectorAll('[data-chip="path"]')).toHaveLength(0);
    expect(opened).toEqual([]);
  });
});

describe('a path link where the host opens none (the page)', () => {
  it('is refused, with no destination, its title naming the app, an image’s path as well; a press does nothing', () => {
    const { view, opened } = draw('[notes](/abs/notes.md) [rel](docs/notes.md) ![shot](/abs/shot.png)', { openPath: false });
    for (const name of ['notes', 'rel', 'shot']) {
      const link = screen.getByText(name).closest('[data-link-refused]')!;
      expect(link).not.toBeNull();
      expect(link.getAttribute('title')).toMatch(/the MAWS app/);
      fireEvent.click(link);
    }
    expect(view.container.querySelectorAll('[href]')).toHaveLength(0);
    expect(view.container.querySelectorAll('[data-chip="path"]')).toHaveLength(0);
    expect(opened).toEqual([]);
    for (const action of [app.openFile, app.openExternal]) expect(action).not.toHaveBeenCalled();
  });
});

describe.each([
  ['the app', true],
  ['the page', false],
])('a link naming one of the task’s files, on %s', (_, openPath) => {
  it('opens a picture at full size, read through the host, and opens no path', async () => {
    const { view, opened, asked } = draw('As it looked: [console](console.png).', { openPath });
    const link = screen.getByRole('button', { name: 'console' });
    expect(asked).toEqual([]); // nothing is read before the press
    await userEvent.click(link);
    await act(async () => {});
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('console.png');
    expect(dialog.textContent).toContain('445 bytes');
    expect(dialog.querySelector('img')!.getAttribute('src')).toBe('blob:test/1');
    expect(asked).toEqual([CONSOLE.id]);
    expect(opened).toEqual([]);
    expect(view.container.querySelectorAll('[data-link-refused]')).toHaveLength(0);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(link);
  });

  it('plays a video', async () => {
    const { asked } = draw('The run: [run](run.webm)', { openPath });
    await userEvent.click(screen.getByRole('button', { name: 'run' }));
    await act(async () => {});
    const video = screen.getByRole('dialog').querySelector('video')!;
    expect(video.getAttribute('src')).toBe('blob:test/2');
    expect(video.autoplay).toBe(true);
    expect(video.controls).toBe(true);
    expect(asked).toEqual([RUN.id]);
  });

  it('matches the name whole, percent-decoded, or after ./; a path that only ends in it is a path link', async () => {
    const { view, opened } = draw('[a](<the run.png>) [b](./console.png) [c](shots/console.png)', { openPath });
    expect(screen.getByRole('button', { name: 'a' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'b' })).not.toBeNull();
    if (openPath) {
      fireEvent.click(pathLink(view.container, 'shots/console.png')!);
      expect(opened).toEqual([['shots/console.png', undefined, ASKER]]);
    } else expect(screen.getByText('c').closest('[data-link-refused]')).not.toBeNull();
  });

  it('says a file whose bytes cannot be had cannot be shown', async () => {
    draw('[console](console.png)', { openPath, file: () => Promise.resolve({ ok: false, why: 'gone' }) });
    await userEvent.click(screen.getByRole('button', { name: 'console' }));
    await act(async () => {});
    expect(screen.getByRole('dialog').textContent).toContain('This file can’t be shown here.');
    expect(screen.getByRole('dialog').querySelector('img')).toBeNull();
  });
});

it('a name the task has no file of is a path link, as any other', () => {
  const { view, opened } = draw('[console](console.png)', { files: [] });
  fireEvent.click(pathLink(view.container, 'console.png')!);
  expect(opened).toEqual([['console.png', undefined, ASKER]]);
});
