// A link's copy on a card (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52,
// N17, N19, K61, K66): where the card's read allows linked copies, a link whose path is a record's opens that copy
// wherever the surface cannot open the file itself, and in the app the copy is offered beside a link that opens the file;
// a copy opens by the kind its bytes have; and nothing in a copy runs or is drawn as HTML. The rest (the reader's words, a
// saved copy, placed pictures, a copy no longer held) is apps/sheet-page/e2e/board-drawn.spec.ts's, and a recording's copy
// e2e/lane-a.spec.ts's.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileLoad, LinkedCopyLoad } from '@shared/attached-files/host';
import { linkedKindOf } from '@shared/attached-files/linked';
import type { BoardLink, BoardTask } from '@shared/task-board/model';
import { formatDayTime } from '@shared/app/date-format';
import type { TaskBoardHost } from './host';
import { EMPTY_BOARD_MEMORY, taskMemory } from './memory';
import { TaskCard } from './TaskCard';
import { pinTask } from './test-support/pin';

const ASKER = '5eed0000-0000-4000-8000-0000000000a1'; // the pin's t1's asker
const AT = '2026-12-06T14:02:00.000Z';
const MADE = formatDayTime(Date.parse(AT));
const id = (n: number) => n.toString(16).repeat(64).slice(0, 64);
const record = (path: string, kind: BoardLink['kind'], n: number, bytes = 100 * n): BoardLink => ({ path, id: id(n), kind, bytes, at: AT });
const encode = (text: string) => new TextEncoder().encode(text);

const REPORT = record('docs/report.md', 'text/plain', 1);
const ABSOLUTE = record('/scratch/notes.txt', 'text/plain', 5);

const BYTES: Record<string, Uint8Array> = {
  [REPORT.id]: encode('# The report\n\nIt **held**. Read [the site](https://docs.example/a), [the plan](plan.md) and [mail](mailto:x@example.com).\n\n<div onclick="alert(1)">a block</div>\n\n![a path](shots/x.png) ![inline](data:image/png;base64,iVBORw0KGgo=)\n'),
  [ABSOLUTE.id]: encode('absolute notes'),
};

// The files' road's answer for a file whose bytes it holds not (none, or none of the kind asked)
const FILE_TROUBLE: Record<string, 'gone'> = {};
// A PNG's head: bytes the kind of a picture
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

function hostOf({ openPath = false, here = true }: { openPath?: boolean; here?: boolean } = {}) {
  const asked: string[] = []; // linked copies read
  const files: [string, string][] = []; // files read, with the kind asked
  const opened: [string, number | undefined, string][] = [];
  const links: string[] = [];
  const host: TaskBoardHost = {
    newKey: () => '00000000-0000-4000-8000-000000000001',
    act: () => Promise.resolve({ ok: false, why: 'failed', message: 'not in this test' }),
    current: () => true,
    wakesMawsSessions: false,
    takesReopen: false,
    takesFiles: false,
    openLink: (url) => void links.push(url),
    file: (fileId, kind) => {
      files.push([fileId, kind]);
      const trouble = FILE_TROUBLE[fileId];
      return Promise.resolve<AttachedFileLoad>(trouble === undefined ? { ok: true, url: `blob:test/${fileId.slice(0, 2)}`, release: () => {} } : { ok: false, why: trouble });
    },
    linked: (copyId) => {
      asked.push(copyId);
      const bytes = BYTES[copyId];
      return Promise.resolve<LinkedCopyLoad>(bytes === undefined ? { ok: false, why: 'gone' } : { ok: true, kind: linkedKindOf(bytes), bytes });
    },
    save: () => {},
    ...(openPath && { openPath: (path: string, line: number | undefined, session: string) => void opened.push([path, line, session]), writerHere: () => here }),
  };
  return { host, asked, files, opened, links };
}

const props = (host: TaskBoardHost) => ({ memory: taskMemory(EMPTY_BOARD_MEMORY, 't1'), host, current: true, set: 11, updated: false, since: 0, cannot: null, trouble: null, now: Date.parse('2026-12-06T15:00:00.000Z'), onNote: () => {}, onWake: () => {}, onAct: () => {}, onAgain: () => {}, onTag: () => {} });

function draw(task: BoardTask, host: TaskBoardHost) {
  return render(<TaskCard task={task} files links {...props(host)} />);
}

const BODY = 'Read [the report](docs/report.md#L3) and [the log](logs/run.log), the [paper](paper.pdf), [the notes](/scratch/notes.txt) and [gone](notes/gone.md).';
const withBody = (body: string, links: BoardLink[]) => pinTask({ body, files: [], links, comments: [], outcomes: [] });
const body = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>('[data-task-markdown]')!;
const reader = () => screen.getByRole('dialog');
// every read out answered: a press whose read leads to another (the files' road, then the copy whole) settles in turns
const settled = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

// The Markdown chunk loaded once, so every later mount draws in its first commit
beforeAll(async () => {
  const view = draw(withBody('loaded', []), hostOf().host);
  await act(async () => {});
  view.unmount();
});
beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const key of Object.keys(FILE_TROUBLE)) delete FILE_TROUBLE[key];
});

describe('on a surface that opens no path (the page)', () => {
  it('draws nothing of a copy as HTML: a block as its text, an image by a path and an inline data image as their alternative text with no img, a path link and a mail link as text with K66’s title, a web link through the host', async () => {
    const { host, links } = hostOf();
    const view = draw(withBody(BODY, [REPORT]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the report' }));
    await act(async () => {});
    const dialog = reader();
    expect(dialog.textContent).toContain('<div onclick="alert(1)">a block</div>');
    expect(dialog.querySelectorAll('img, iframe, script, [onclick]')).toHaveLength(0);
    expect([...dialog.querySelectorAll('[data-copy-image]')].map((image) => image.textContent)).toEqual(['a path', 'inline']);
    const refused = [...dialog.querySelectorAll('[data-link-refused]')];
    expect(refused.map((link) => [link.textContent, link.getAttribute('title'), link.getAttribute('href')])).toEqual([
      ['the plan', 'Links inside a copy don’t open here.', null],
      ['mail', 'Links inside a copy don’t open here.', null],
    ]);
    fireEvent.click(within(dialog).getByRole('link', { name: 'the site' }));
    expect(links).toEqual(['https://docs.example/a']);
    expect(dialog.querySelector('[data-link-host]')!.textContent).toBe('(docs.example)');
  });

  it('draws every fence of a Markdown copy as its code: a diagram holding a link and an image is its source, never a diagram, and nothing of it loads or links', async () => {
    const DIAGRAM = record('docs/flow.md', 'text/plain', 21);
    const source = ['graph TD', '  A["<img src=\'https://pics.example/a.png\'>"] --> B', '  click A "https://away.example/go"'].join('\n');
    BYTES[DIAGRAM.id] = encode(`# The flow\n\n\`\`\`mermaid\n${source}\n\`\`\`\n`);
    const { host, links } = hostOf();
    const view = draw(withBody('[the flow](docs/flow.md)', [DIAGRAM]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the flow' }));
    await settled();
    const notes = reader().querySelector('[data-copy-markdown]')!;
    expect(notes.querySelector('h1')!.textContent).toBe('The flow');
    expect(notes.querySelectorAll('[data-streamdown="code-block"][data-language="mermaid"]')).toHaveLength(1);
    expect(notes.textContent).toContain('click A "https://away.example/go"');
    expect(notes.querySelectorAll('.transcript-mermaid, [data-streamdown="mermaid-block"], img, a[href], iframe, foreignObject')).toHaveLength(0);
    expect(links).toEqual([]);
  });

  it('opens a copy as its bytes are, not as its record says (N19): a picture recorded as text at full size from its own bytes, let go on close; a picture’s record whose bytes are text in the reader, after the files’ road holds no picture of them', async () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:test/own');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const AS_TEXT = record('shots/said-text.txt', 'text/plain', 13);
    const AS_PICTURE = record('notes/said-picture.png', 'image/png', 14);
    BYTES[AS_TEXT.id] = PNG;
    BYTES[AS_PICTURE.id] = encode('only words');
    FILE_TROUBLE[AS_PICTURE.id] = 'gone';
    const { host, asked, files } = hostOf();
    const view = draw(withBody('[as text](shots/said-text.txt) and [as picture](notes/said-picture.png)', [AS_TEXT, AS_PICTURE]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'as text' }));
    await settled();
    expect(asked).toEqual([AS_TEXT.id]);
    expect(files).toEqual([]);
    expect((create.mock.calls[0]![0] as Blob).type).toBe('image/png');
    expect(reader().querySelector('img')!.getAttribute('src')).toBe('blob:test/own');
    expect(reader().textContent).toContain(`${PNG.length} bytes · Copied ${MADE}`);
    expect(reader().getAttribute('data-attached-full-size')).toBe(AS_TEXT.id);
    fireEvent.keyDown(reader(), { key: 'Escape' });
    await settled();
    expect(revoke).toHaveBeenCalledWith('blob:test/own');
    expect(document.activeElement, 'the keyboard back on the link the bytes moved into another dialog').toBe(within(body(view)).getByRole('button', { name: 'as text' }));
    fireEvent.click(within(body(view)).getByRole('button', { name: 'as picture' }));
    await settled();
    expect(files).toEqual([[AS_PICTURE.id, 'image/png']]);
    expect(asked).toEqual([AS_TEXT.id, AS_PICTURE.id]);
    expect(reader().getAttribute('data-copy-reader')).toBe('text');
    expect(reader().querySelector('[data-copy-text]')!.textContent).toBe('only words');
    fireEvent.keyDown(reader(), { key: 'Escape' });
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement, 'the keyboard back on the picture’s link, its bytes text').toBe(within(body(view)).getByRole('button', { name: 'as picture' }));
    // pressed again, each opens as its bytes are, its keyboard returned to it again
    for (const name of ['as text', 'as picture']) {
      fireEvent.click(within(body(view)).getByRole('button', { name }));
      await settled();
      expect(reader().querySelector(name === 'as text' ? 'img' : '[data-copy-text]'), name).not.toBeNull();
      fireEvent.keyDown(reader(), { key: 'Escape' });
      await settled();
      expect(document.activeElement, name).toBe(within(body(view)).getByRole('button', { name }));
    }
  });
});

describe('in the app (a host that opens paths)', () => {
  it('opens the file itself on the link’s own press, and K61’s control beside it opens the copy', async () => {
    const { host, opened, asked } = hostOf({ openPath: true });
    const view = draw(withBody(BODY, [REPORT, ABSOLUTE]), host);
    await act(async () => {});
    fireEvent.click(body(view).querySelector('[data-chip="path"][data-path="docs/report.md"]')!);
    expect(opened).toEqual([['docs/report.md', 3, ASKER]]);
    expect(asked).toEqual([]);
    const control = body(view).querySelector<HTMLElement>(`[data-linked-copy="${REPORT.id}"]`)!;
    expect(control.getAttribute('data-linked-copy-control')).toBe('');
    expect(control.getAttribute('aria-label')).toBe(`Open the copy made ${MADE}`);
    fireEvent.click(control);
    await act(async () => {});
    expect(asked).toEqual([REPORT.id]);
    expect(reader().querySelector('[data-copy-markdown] h1')!.textContent).toBe('The report');
  });

  it('opens the copy on a relative link’s own press where its writer’s session is not here, with no control beside it; an absolute one still opens the file', async () => {
    const { host, opened, asked } = hostOf({ openPath: true, here: false });
    const view = draw(withBody(BODY, [REPORT, ABSOLUTE]), host);
    await act(async () => {});
    expect(body(view).querySelectorAll('[data-linked-copy-control]')).toHaveLength(1); // the absolute link's alone
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the report' }));
    await act(async () => {});
    expect(asked).toEqual([REPORT.id]);
    expect(opened).toEqual([]);
    fireEvent.keyDown(reader(), { key: 'Escape' });
    await act(async () => {});
    fireEvent.click(body(view).querySelector('[data-chip="path"][data-path="/scratch/notes.txt"]')!);
    expect(opened).toEqual([['/scratch/notes.txt', undefined, ASKER]]);
  });
});

describe('both must give linked copies (N17)', () => {
  it('closes an open reader, and offers no copy, once the card’s read no longer allows them (a reconnection to a service that gives none)', async () => {
    const { host, asked } = hostOf();
    const task = withBody(BODY, [REPORT]);
    const view = draw(task, host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the report' }));
    await act(async () => {});
    expect(screen.getByRole('dialog')).toBeTruthy();
    view.rerender(<TaskCard task={task} files links={false} {...props(host)} />);
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(body(view).querySelectorAll('[data-linked-copy]')).toHaveLength(0);
    expect(asked).toEqual([REPORT.id]);
  });
});
