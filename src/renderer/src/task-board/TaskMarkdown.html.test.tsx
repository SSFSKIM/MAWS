// HTML in a task's body (the Task Board's B7, docs/doperpowers/plans/2026-12-02-task-board-b7-files-html.md §36, Y28 to
// Y31, K35 to K37; M6's Proves), through the transcript's real Markdown with its HTML constructs on: a block that opens a
// frame is drawn as a sealed frame at its place and reaches the board's document only as that frame's document; a pair
// of the listed tags in a sentence is that element with its listed style; every other tag is its text, and a block the
// board does not take is given back to Markdown, as the transcript draws it.
import { act, cleanup, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileHost } from '@shared/attached-files/host';
import type { SealedFrameHost } from '@shared/sealed-frame/host';
import type { BodyReading } from '@shared/task-board/body';
import type { BoardFile } from '@shared/task-board/model';
import { BOARD_WORDS } from './copy';
import { FRAMES_MAX, TaskMarkdown } from './TaskMarkdown';

const CONSOLE: BoardFile = { id: '1'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };
const RUN: BoardFile = { id: '2'.repeat(64), name: 'run.webm', kind: 'video/webm', bytes: 6786 };
const LATER: BoardFile = { id: '3'.repeat(64), name: 'later.png', kind: 'image/png', bytes: 900 };

// A frame's address is taken, never loaded: happy-dom's child frames do not navigate (no network, no other scheme)
beforeAll(() => {
  (window as unknown as { happyDOM: { settings: { navigation: { disableChildFrameNavigation: boolean } } } }).happyDOM.settings.navigation.disableChildFrameNavigation = true;
});
beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined)); // every place near the view at once
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function hostOf(frames = true) {
  const minted: string[] = [];
  const released: string[] = [];
  const asked: string[] = [];
  const frame: SealedFrameHost['frame'] = (document) => {
    minted.push(document);
    const url = `https://frame.test/ticket-${minted.length}`;
    return Promise.resolve({ ok: true as const, url, release: () => void released.push(url) });
  };
  const file: AttachedFileHost['file'] = (id) => (asked.push(id), Promise.resolve({ ok: true as const, url: `blob:test/${id.slice(0, 1)}`, release: () => {} }));
  const host = { openLink: () => {}, file, ...(frames ? { frame, open: () => {} } : {}) };
  return { host, minted, released, asked };
}

async function draw(markdown: string, options: { files?: readonly BoardFile[]; frames?: boolean } = {}) {
  const { host, minted, released, asked } = hostOf(options.frames);
  const readings: BodyReading[] = [];
  const view = render(<TaskMarkdown markdown={markdown} host={host} files={options.files ?? []} onRead={(reading) => readings.push(reading)} />);
  await act(async () => {});
  return { view, host, minted, released, asked, readings };
}

const frames = (root: ParentNode) => [...root.querySelectorAll('iframe')];
const notRun = (root: ParentNode) => [...root.querySelectorAll('[data-frame-not-run]')];

describe('a block of HTML (Y28, Y29, K35)', () => {
  it('is a sealed frame where it stands, given its block byte for byte, and the board’s document holds nothing of it', async () => {
    const block = '<div id="from-the-agent" onclick="parent.x = 1">\n  <b>ok</b> <img src="https://example.com/x.png">\n  <script>window.top.ranInTheBoard = true</script>\n</div>';
    const { view, minted } = await draw(`Before.\n\n${block}\n\nAfter **this**.`);
    expect(frames(view.container)).toHaveLength(1);
    const frame = frames(view.container)[0]!;
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('src')).toBe('https://frame.test/ticket-1');
    expect(frame.hasAttribute('srcdoc')).toBe(false);
    expect(minted).toHaveLength(1);
    expect(minted[0]!.endsWith(block)).toBe(true);
    expect(view.container.querySelector('#from-the-agent')).toBeNull();
    expect(view.container.querySelectorAll('script, [onclick], img')).toHaveLength(0);
    expect((window as { ranInTheBoard?: boolean }).ranInTheBoard).toBeUndefined();
    expect(view.container.textContent).not.toContain('ok'); // the block's text is the frame's, not the board's
    expect(view.container.querySelector('[data-streamdown="strong"]')!.textContent).toBe('this'); // what follows the blank line is Markdown
    const paragraphs = [...view.container.querySelectorAll('p')].map((p) => p.textContent);
    expect(paragraphs).toEqual(['Before.', 'After this.']);
  });

  it('is a frame inside the list item it stands in', async () => {
    const { view } = await draw('1. Open the console\n\n   <table><tr><td>green</td></tr></table>\n\n2. Press Rotate');
    const items = view.container.querySelectorAll('li');
    expect(frames(items[0]!)).toHaveLength(1);
    expect(frames(items[1]!)).toHaveLength(0);
  });

  it('runs a frame to its blank line, and what follows is Markdown', async () => {
    const { view, minted } = await draw('<div>\nrow **one**\n\n**after**');
    expect(minted.map((document) => document.endsWith('<div>\nrow **one**'))).toEqual([true]);
    expect([...view.container.querySelectorAll('[data-streamdown="strong"]')].map((strong) => strong.textContent)).toEqual(['after']);
  });

  it(`draws ${FRAMES_MAX} frames a body, and a further block as its source under "Not run here." (K37)`, async () => {
    expect(FRAMES_MAX).toBe(12);
    const blocks = Array.from({ length: 13 }, (_, i) => `<div>block ${i + 1}</div>`);
    const { view, minted } = await draw(blocks.join('\n\n'));
    expect(frames(view.container)).toHaveLength(12);
    expect(minted).toHaveLength(12);
    const [last] = notRun(view.container);
    expect(notRun(view.container)).toHaveLength(1);
    expect(last!.textContent).toContain(BOARD_WORDS.frames.notRun);
    expect(last!.querySelector('code')!.textContent).toBe('<div>block 13</div>');
    expect(last!.querySelector('div div')).toBeNull(); // its source is text
  });

  it('is its source under "Not run here." where the host has no way to frame (K37)', async () => {
    const { view } = await draw('<div>one</div>\n\n<svg viewBox="0 0 2 2">\n<circle r="1"/>\n</svg>', { frames: false }); // an svg's open tag alone on its line: CommonMark's block of the seventh kind
    expect(frames(view.container)).toHaveLength(0);
    expect(notRun(view.container).map((element) => element.querySelector('code')!.textContent)).toEqual(['<div>one</div>', '<svg viewBox="0 0 2 2">\n<circle r="1"/>\n</svg>']);
    expect(view.container.querySelector('svg circle')).toBeNull();
  });
});

describe('what is not a frame (Y28)', () => {
  it('draws a placeholder, a comment and a tag of no element as their text', async () => {
    const { view, minted } = await draw('<your-token>\n\n<!-- a note -->\n\n<x-thing>a</x-thing>');
    expect(minted).toEqual([]);
    expect(frames(view.container)).toHaveLength(0);
    for (const text of ['<your-token>', '<!-- a note -->', '<x-thing>a</x-thing>']) expect(view.container.textContent).toContain(text);
    expect(view.container.querySelector('x-thing, your-token')).toBeNull();
  });

  it('keeps the Markdown of a block it does not take: the transcript’s two cases', async () => {
    const one = await draw('<to-human>\nOne paragraph with **bold**\n</to-human>');
    expect(one.view.container.textContent).toContain('<to-human>');
    expect(one.view.container.textContent).toContain('</to-human>');
    expect(one.view.container.querySelector('[data-streamdown="strong"]')!.textContent).toBe('bold');
    cleanup();
    const two = await draw('<to-human>\nPara1\n\nPara2\n</to-human>');
    const paragraphs = [...two.view.container.querySelectorAll('p')].map((p) => p.textContent);
    expect(paragraphs).toHaveLength(2);
    expect(paragraphs[0]).toContain('<to-human>');
    expect(paragraphs[0]).toContain('Para1');
    expect(paragraphs[1]).toContain('Para2');
    expect(paragraphs[1]).toContain('</to-human>');
  });

  it('resolves a reference in a block it gives back to its definition elsewhere in the body, as the transcript does', async () => {
    const { view } = await draw('<your-token>\nsee [the docs][docs]\n\n[docs]: https://example.com/docs');
    expect(view.container.querySelector('a[href="https://example.com/docs"]')!.textContent).toBe('the docs');
    expect(view.container.textContent).not.toContain('[the docs]');
    expect(view.container.textContent).toContain('<your-token>');
  });

  it('gives back a placeholder followed by a list item and a picture: the tag as text, the item a list, the picture placed and not in the row', async () => {
    const { view, readings } = await draw('<your-token>\n- the item\n![the console](console.png)', { files: [CONSOLE, RUN] });
    expect(view.container.textContent).toContain('<your-token>');
    expect(view.container.querySelectorAll('li')).toHaveLength(1);
    expect(view.container.querySelector(`[data-attached-as="placed"][data-attached-file="${CONSOLE.id}"]`)).not.toBeNull();
    expect(readings.at(-1)!.unplaced).toEqual([RUN]);
  });
});

describe('a tag in a sentence (Y28, Y29, K36)', () => {
  it('draws a listed pair as its element, with its listed style alone', async () => {
    const { view } = await draw('Text with <span style="color: crimson; position: fixed">red</span> and <b>bold</b>,<br>then <kbd>K</kbd>.');
    const span = view.container.querySelector('p span[style]') as HTMLElement;
    expect(span.textContent).toBe('red');
    expect(span.style.color).not.toBe('');
    expect(span.style.position).toBe('');
    expect(span.getAttribute('style')).not.toContain('position');
    expect(view.container.querySelector('p b')!.textContent).toBe('bold');
    expect(view.container.querySelector('p br')).not.toBeNull();
    expect(view.container.querySelector('p kbd')!.textContent).toBe('K');
    expect(view.container.textContent).not.toContain('<');
  });

  it('draws a tag with an attribute other than style, an image and a link as their text, and asks for nothing', async () => {
    const { view, minted } = await draw('a <span onclick="alert(1)">b</span> <img src="https://example.com/x.png"> <a href="https://example.com">c</a>');
    expect(view.container.querySelectorAll('[onclick], img, a[href], iframe')).toHaveLength(0);
    for (const text of ['<span onclick="alert(1)">', '<img src="https://example.com/x.png">', '<a href="https://example.com">']) expect(view.container.textContent).toContain(text);
    expect(minted).toEqual([]);
  });
});

describe('a new list of files under the same body (§35’s As built, for M6)', () => {
  it('keeps an unchanged placed control and a frame where they were: the video still playing, the frame not minted again', async () => {
    const body = 'The run: ![](run.webm)\n\n<div>a frame</div>';
    const { host, minted, released } = hostOf();
    const view = render(<TaskMarkdown markdown={body} host={host} files={[CONSOLE, RUN]} />);
    await act(async () => {});
    await userEvent.click(view.getByRole('button', { name: 'Play run.webm' }));
    await act(async () => {});
    const video = view.container.querySelector('video')!;
    const frame = frames(view.container)[0]!;
    expect(video).not.toBeNull();
    view.rerender(<TaskMarkdown markdown={body} host={host} files={[CONSOLE, RUN, LATER]} />);
    await act(async () => {});
    expect(view.container.querySelector('video')).toBe(video);
    expect(frames(view.container)[0]).toBe(frame);
    expect(minted).toHaveLength(1);
    expect(released).toEqual([]);
  });

  it('still reads the body again for the new list: a file newly named is placed and leaves the row', async () => {
    const readings: BodyReading[] = [];
    const { host } = hostOf();
    const body = 'Now: ![](later.png)';
    const view = render(<TaskMarkdown markdown={body} host={host} files={[CONSOLE]} onRead={(reading) => readings.push(reading)} />);
    await act(async () => {});
    expect(view.container.querySelector('[data-attached-as="placed"]')).toBeNull();
    view.rerender(<TaskMarkdown markdown={body} host={host} files={[CONSOLE, LATER]} onRead={(reading) => readings.push(reading)} />);
    await act(async () => {});
    expect(view.container.querySelector(`[data-attached-as="placed"][data-attached-file="${LATER.id}"]`)).not.toBeNull();
    expect(readings.at(-1)!.unplaced).toEqual([CONSOLE]);
  });
});
