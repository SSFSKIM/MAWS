// A task's body's links to files (the Task Board's B7c, MAWS issue 1055): where the surface's host opens a path (the app's
// `openPath`), a path link is the transcript's own path link and its press hands the host the path and line the
// transcript's chip reads from it, absolute, `file:///`, `#L42` and `:42` alike, and nothing else of the app's actions; a
// link whose path is the name of one of the task's files opens that file; on a surface that opens no path every other path
// link is refused, its title naming the app. Each open names the engine session the words are the asker's. An image the
// body does not place, whose source is a path (absolute or relative), opens as a path link does; one it places inside a link
// is drawn just after that link.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BoardFile } from '@shared/task-board/model';
import { NO_ACTIONS, setHostActions, turnFileLinks, type TranscriptActions } from '../transcript/view/context';
import { TaskMarkdown } from './TaskMarkdown';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const SPACED: BoardFile = { id: '3'.repeat(64), name: 'the run.png', kind: 'image/png', bytes: 512 };
const FILES = [CONSOLE, SPACED];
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

function draw(markdown: string, opts: { openPath?: boolean } = {}) {
  const opened: [string, number | undefined, string][] = [];
  const mains: (boolean | undefined)[] = []; // each open's placement: the main area (a Command-click) or beside the chat
  const host = {
    openLink: () => {},
    file: (id: string) => Promise.resolve({ ok: true as const, url: `blob:test/${id.slice(0, 1)}`, release: () => {} }),
    ...(opts.openPath !== false && { openPath: (path: string, line: number | undefined, session: string, options?: { main?: boolean }) => void (opened.push([path, line, session]), mains.push(options?.main)) }),
  };
  const view = render(<TaskMarkdown markdown={markdown} host={host} session={ASKER} files={FILES} />);
  return { view, opened, mains };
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

describe('a link naming one of the task’s files', () => {
  it('matches the name whole, percent-decoded, or after ./; a path that only ends in it is a path link', async () => {
    const { view, opened } = draw('[a](<the run.png>) [b](./console.png) [c](shots/console.png)');
    expect(screen.getByRole('button', { name: 'a' })).not.toBeNull();
    expect(screen.getByRole('button', { name: 'b' })).not.toBeNull();
    fireEvent.click(pathLink(view.container, 'shots/console.png')!);
    expect(opened).toEqual([['shots/console.png', undefined, ASKER]]);
  });
});

// B7 M5's review: the picture's button nested in the link made one press do both
describe('a file placed inside a link', () => {
  it('is drawn just after the link, which keeps its words: a press on the picture opens it at full size and follows nothing', async () => {
    const opened: string[] = [];
    const host = { openLink: (url: string) => void opened.push(url), file: (id: string) => Promise.resolve({ ok: true as const, url: `blob:test/${id.slice(0, 1)}`, release: () => {} }) };
    render(<TaskMarkdown markdown="See [![the console](console.png)](https://example.com/run) now." host={host} files={FILES} />);
    await act(async () => {});
    const link = screen.getByRole('link', { name: 'the console' });
    const picture = screen.getByRole('button', { name: 'the console' });
    expect(link.contains(picture)).toBe(false);
    await userEvent.click(picture);
    expect(screen.getByRole('dialog')).not.toBeNull();
    expect(opened).toEqual([]);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(link);
    expect(opened).toEqual(['https://example.com/run']);
  });
});
