// A task's body with its files (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §35,
// Y8, Y29; M5's Proves), through the transcript's real Markdown: an image that names a file is drawn in its place by the
// file component and by nothing of the agent's markup, every other image as before, and the one reading of the body is
// handed up, its unplaced files the ones no image names.
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { BodyReading } from '@shared/task-board/body';
import type { BoardFile } from '@shared/task-board/model';
import { TaskMarkdown } from './TaskMarkdown';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const RUN: BoardFile = { id: '2'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const FILES = [CONSOLE, RUN];

beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined)); // a picture's bytes asked for at once
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function draw(markdown: string, files: readonly BoardFile[] = FILES, file?: AttachedFileHost['file']) {
  const readings: BodyReading[] = [];
  const asked: string[] = [];
  const host = { openLink: () => {}, file: file ?? ((id: string) => (asked.push(id), Promise.resolve({ ok: true as const, url: `blob:test/${id.slice(0, 1)}`, release: () => {} }))) };
  const view = render(<TaskMarkdown markdown={markdown} host={host} files={files} onRead={(reading) => readings.push(reading)} />);
  return { view, readings, asked };
}

const placedIn = (root: ParentNode) => [...root.querySelectorAll('[data-attached-as="placed"]')].map((element) => element.getAttribute('data-attached-file'));

describe('a body with files (Y8, §35)', () => {
  it('draws a picture where the body’s list holds it, inside the item, and the same file again in a paragraph; the reading’s unplaced is the rest', async () => {
    const { view, readings, asked } = draw('1. Open the console\n\n   ![the console](console.png)\n\n2. Press Rotate\n\nAs it looked: ![again](./console.png)');
    await act(async () => {});
    const items = view.container.querySelectorAll('li');
    expect(placedIn(items[0]!)).toEqual([CONSOLE.id]);
    expect(placedIn(items[1]!)).toEqual([]);
    expect(placedIn(view.container)).toEqual([CONSOLE.id, CONSOLE.id]);
    expect([...view.container.querySelectorAll('img')].map((image) => [image.getAttribute('src'), image.getAttribute('alt')])).toEqual([
      [`blob:test/1`, 'the console'],
      [`blob:test/1`, 'again'],
    ]);
    expect(asked).toEqual([CONSOLE.id, CONSOLE.id]); // no scope here: each place its own read (the card shares one, TaskCard's suite)
    expect(readings.at(-1)!.unplaced).toEqual([RUN]);
    expect(readings.at(-1)!.marks.flatMap((mark) => (mark.kind === 'file' ? [mark.file] : []))).toEqual([CONSOLE, CONSOLE]);
  });

  it('draws a placed video as its tile, which reads nothing before its press', async () => {
    const { view, readings, asked } = draw('The run: ![](run.webm)');
    await act(async () => {});
    expect(placedIn(view.container)).toEqual([RUN.id]);
    expect(view.container.querySelector('button[aria-label="Play run.webm"]')).not.toBeNull();
    expect(asked).toEqual([]);
    expect(readings.at(-1)!.unplaced).toEqual([CONSOLE]);
  });

  it('draws an image that names no file of the task as it is drawn before this child, and one written in code as code', () => {
    const body = 'A shot ![elsewhere](other.png) and ![web](https://example.com/console.png), and `![x](console.png)`.';
    const before = draw(body, []).view.container.innerHTML;
    cleanup();
    const { view, readings } = draw(body);
    expect(placedIn(view.container)).toEqual([]);
    expect(view.container.innerHTML).toBe(before);
    expect(view.container.querySelector('code')!.textContent).toBe('![x](console.png)');
    expect(readings.at(-1)!.unplaced).toEqual(FILES);
  });

  it('is the transcript’s Markdown as it was, and hands nothing up, where the task has no files', () => {
    const { view, readings } = draw('![the console](console.png) and **bold**', []);
    expect(placedIn(view.container)).toEqual([]);
    expect(view.container.querySelector('[data-link-refused]')!.textContent).toBe('the console'); // the image's chip, as before
    expect(readings).toEqual([]);
  });

  it('draws a placed file by its name where the host reads no file (K34)', () => {
    const readings: BodyReading[] = [];
    const view = render(<TaskMarkdown markdown="![the console](console.png)" host={{ openLink: () => {} }} files={FILES} onRead={(reading) => readings.push(reading)} />);
    expect(view.container.querySelector('[data-attached-cannot]')!.textContent).toBe('console.pngThis file can’t be shown here.');
    expect(readings.at(-1)!.unplaced).toEqual([RUN]);
  });

  it('draws a file placed inside a link just after the link, which keeps its words: a press on the picture opens it at full size and follows nothing', async () => {
    const opened: string[] = [];
    const host = { openLink: (url: string) => void opened.push(url), file: (id: string) => Promise.resolve({ ok: true as const, url: `blob:test/${id.slice(0, 1)}`, release: () => {} }) };
    const view = render(<TaskMarkdown markdown="See [![the console](console.png)](https://example.com/run) now." host={host} files={FILES} />);
    await act(async () => {});
    const link = view.getByRole('link', { name: 'the console' });
    const picture = view.getByRole('button', { name: 'the console' });
    expect(link.contains(picture)).toBe(false);
    expect(picture.closest('a')).toBeNull();
    await userEvent.click(picture);
    expect(view.getByRole('dialog')).not.toBeNull();
    expect(opened).toEqual([]);
    await userEvent.keyboard('{Escape}');
    await userEvent.click(link);
    expect(opened).toEqual(['https://example.com/run']);
  });

  it('builds the placed element from the reading alone: the agent’s alternative text is text, and no address reaches it', async () => {
    const { view } = draw('![<img src=x onerror=alert(1)>](console.png)');
    await act(async () => {});
    const image = view.container.querySelector('img')!;
    expect(image.getAttribute('alt')).toBe('<img src=x onerror=alert(1)>');
    expect(image.getAttribute('src')).toBe('blob:test/1');
    expect(view.container.querySelectorAll('img')).toHaveLength(1);
    expect(view.container.querySelector('[onerror]')).toBeNull();
  });
});
