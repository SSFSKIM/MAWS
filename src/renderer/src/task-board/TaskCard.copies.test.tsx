// A link's copy on a card (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-linked-files.md §52,
// N17, N21 to N25, K60 to K67; M3's Proves): where the card's read allows linked copies, a link whose path is a record's
// opens that copy wherever the surface cannot open the file itself, and in the app the copy is offered beside a link that
// opens the file; a copy opens by the kind its bytes have; a body's image with a picture's copy is drawn in its place;
// nothing in a copy runs or is drawn as HTML; and a link with no copy, or on a card whose read allows none, is drawn as
// before B9.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileLoad, LinkedCopyLoad } from '@shared/attached-files/host';
import { linkedKindOf } from '@shared/attached-files/linked';
import type { BoardFile, BoardLink, BoardTask } from '@shared/task-board/model';
import { formatDayTime } from '@shared/app/date-format';
import type { TaskBoardHost } from './host';
import { COPY_SHOWN_MAX } from './LinkedCopy';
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
const LOG = record('logs/run.log', 'text/plain', 2);
const SHOT = record('shots/console.png', 'image/png', 3);
const PAPER = record('paper.pdf', 'application/octet-stream', 4);
const ABSOLUTE = record('/scratch/notes.txt', 'text/plain', 5);
const CONSOLE: BoardFile = { id: '9'.repeat(64), name: 'console.png', kind: 'image/png', bytes: 445 };

const BYTES: Record<string, Uint8Array> = {
  [REPORT.id]: encode('# The report\n\nIt **held**. Read [the site](https://docs.example/a), [the plan](plan.md) and [mail](mailto:x@example.com).\n\n<div onclick="alert(1)">a block</div>\n\n![a path](shots/x.png) ![inline](data:image/png;base64,iVBORw0KGgo=)\n'),
  [LOG.id]: encode('line one\n<script>window.ran = true</script>\nline three\n'),
  [PAPER.id]: new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x00, 0xff, 0xfe]),
  [ABSOLUTE.id]: encode('absolute notes'),
};

function hostOf({ openPath = false, here = true, save = true, linked = true }: { openPath?: boolean; here?: boolean; save?: boolean; linked?: boolean } = {}) {
  const asked: string[] = []; // linked copies read
  const files: [string, string][] = []; // files read, with the kind asked
  const saved: [string, number][] = [];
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
    file: (fileId, kind) => (files.push([fileId, kind]), Promise.resolve<AttachedFileLoad>({ ok: true, url: `blob:test/${fileId.slice(0, 2)}`, release: () => {} })),
    ...(linked && {
      linked: (copyId: string) => {
        asked.push(copyId);
        const bytes = BYTES[copyId];
        return Promise.resolve<LinkedCopyLoad>(bytes === undefined ? { ok: false, why: 'gone' } : { ok: true, kind: linkedKindOf(bytes), bytes });
      },
    }),
    ...(save && { save: (name: string, bytes: Uint8Array) => void saved.push([name, bytes.length]) }),
    ...(openPath && { openPath: (path: string, line: number | undefined, session: string) => void opened.push([path, line, session]), writerHere: () => here }),
  };
  return { host, asked, files, saved, opened, links };
}

const props = (host: TaskBoardHost) => ({ memory: taskMemory(EMPTY_BOARD_MEMORY, 't1'), host, current: true, set: 11, updated: false, since: 0, cannot: null, trouble: null, now: Date.parse('2026-12-06T15:00:00.000Z'), onNote: () => {}, onWake: () => {}, onAct: () => {}, onAgain: () => {}, onTag: () => {} });

function draw(task: BoardTask, host: TaskBoardHost, grants: { files?: boolean; links?: boolean } = { files: true, links: true }) {
  return render(<TaskCard task={task} files={grants.files} links={grants.links} {...props(host)} />);
}

const BODY = 'Read [the report](docs/report.md#L3) and [the log](logs/run.log), the [paper](paper.pdf), [the notes](/scratch/notes.txt) and [gone](notes/gone.md).';
const withBody = (body: string, links: BoardLink[], changes: Partial<BoardTask> = {}) => pinTask({ body, files: [], links, comments: [], outcomes: [], ...changes });
const body = (view: ReturnType<typeof render>) => view.container.querySelector<HTMLElement>('[data-task-markdown]')!;
const reader = () => screen.getByRole('dialog');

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
});

describe('on a surface that opens no path (the page)', () => {
  it('draws a link with a copy pressable, its title saying when the copy was made, and asks for nothing before a press', async () => {
    const { host, asked } = hostOf();
    const view = draw(withBody(BODY, [REPORT, LOG, PAPER, ABSOLUTE]), host);
    await act(async () => {});
    const link = within(body(view)).getByRole('button', { name: 'the report' });
    expect(link.getAttribute('title')).toBe(`Opens a copy made ${MADE}`);
    expect(link.getAttribute('data-linked-copy')).toBe(REPORT.id);
    expect(link.getAttribute('href')).toBeNull();
    expect(asked).toEqual([]);
    // a link with no copy is refused as before (K67)
    const gone = body(view).querySelector('[data-link-refused]')!;
    expect(gone.textContent).toBe('gone');
    expect(gone.getAttribute('title')).toBe('Opens in the MAWS app');
  });

  it('opens a Markdown copy in the reader with one read: its name, its size, when it was copied, its Markdown drawn; Escape closes it and the keyboard returns to the link', async () => {
    const { host, asked } = hostOf();
    const view = draw(withBody(BODY, [REPORT]), host);
    await act(async () => {});
    const link = within(body(view)).getByRole('button', { name: 'the report' });
    link.focus();
    fireEvent.click(link);
    await act(async () => {});
    expect(asked).toEqual([REPORT.id]);
    const dialog = reader();
    expect(dialog.getAttribute('data-copy-reader')).toBe('text');
    expect(within(dialog).getByRole('heading', { name: 'report.md' })).toBeTruthy();
    expect(dialog.textContent).toContain(`${BYTES[REPORT.id]!.length} bytes · Copied ${MADE}`);
    expect(dialog.querySelector('[data-copy-markdown] h1')!.textContent).toBe('The report');
    expect(dialog.querySelector('[data-streamdown="strong"]')!.textContent).toBe('held');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await act(async () => {});
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(link);
  });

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

  it('opens a copy that is no Markdown as its text, a script in it as its text', async () => {
    const { host } = hostOf();
    const view = draw(withBody(BODY, [LOG]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the log' }));
    await act(async () => {});
    const text = reader().querySelector('[data-copy-text]')!;
    expect(text.tagName).toBe('PRE');
    expect(text.textContent).toBe('line one\n<script>window.ran = true</script>\nline three\n');
    expect(reader().querySelectorAll('script')).toHaveLength(0);
  });

  it('saves a copy of another kind under its link’s last name, with no reader, and where the surface cannot save says it can’t be shown here (K63)', async () => {
    const saving = hostOf();
    const view = draw(withBody(BODY, [PAPER]), saving.host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'paper' }));
    await act(async () => {});
    expect(saving.saved).toEqual([['paper.pdf', 8]]);
    expect(screen.queryByRole('dialog')).toBeNull();
    view.unmount();
    const unsaving = hostOf({ save: false });
    const again = draw(withBody(BODY, [PAPER]), unsaving.host);
    await act(async () => {});
    fireEvent.click(within(body(again)).getByRole('button', { name: 'paper' }));
    await act(async () => {});
    expect(reader().getAttribute('data-copy-reader')).toBe('unshown');
    expect(reader().textContent).toContain('This copy can’t be shown here.');
  });

  it('says a copy whose bytes are gone is no longer held (K65), and text past the most shown is too long, above Download (K62)', async () => {
    const GONE = record('notes/old.md', 'text/plain', 6);
    const LONG = record('logs/long.log', 'text/plain', 7, COPY_SHOWN_MAX + 1);
    BYTES[LONG.id] = new Uint8Array(COPY_SHOWN_MAX + 1).fill(0x61);
    const { host, saved } = hostOf();
    const view = draw(withBody('[old](notes/old.md) and [long](logs/long.log)', [GONE, LONG]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'old' }));
    await act(async () => {});
    expect(reader().textContent).toContain('This copy is no longer held.');
    fireEvent.keyDown(reader(), { key: 'Escape' });
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'long' }));
    await act(async () => {});
    expect(reader().getAttribute('data-copy-reader')).toBe('too-long');
    expect(reader().textContent).toContain('This copy is too long to show here.');
    expect(reader().querySelector('[data-copy-text]')).toBeNull();
    fireEvent.click(within(reader()).getByRole('button', { name: 'Download' }));
    expect(saved).toEqual([['long.log', COPY_SHOWN_MAX + 1]]);
  });

  it('opens a picture’s copy at full size through the files’ road, never the linked one, its dialog saying when it was copied (K64)', async () => {
    const { host, asked, files } = hostOf();
    const view = draw(withBody('See [the console](shots/console.png).', [SHOT]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the console' }));
    await act(async () => {});
    expect(files).toEqual([[SHOT.id, 'image/png']]);
    expect(asked).toEqual([]);
    expect(reader().textContent).toContain(`300 bytes · Copied ${MADE}`);
    expect(reader().querySelector('img')!.getAttribute('src')).toBe(`blob:test/${SHOT.id.slice(0, 2)}`);
  });

  it('places a body’s image whose source has a picture’s copy, and two of one last name draw their own pictures; the card’s row of files is as it was', async () => {
    const BEFORE = record('before/view.png', 'image/png', 8);
    const AFTER = record('after/view.png', 'image/png', 10);
    const { host, files } = hostOf();
    const view = draw(withBody('![before](before/view.png)\n\n![after](after/view.png)', [BEFORE, AFTER], { files: [CONSOLE] }), host);
    await act(async () => {});
    const placed = [...body(view).querySelectorAll('[data-attached-as="placed"]')];
    expect(placed.map((place) => place.getAttribute('data-attached-file'))).toEqual([BEFORE.id, AFTER.id]);
    expect(placed.map((place) => place.querySelector('img')?.getAttribute('src'))).toEqual([`blob:test/${BEFORE.id.slice(0, 2)}`, `blob:test/${AFTER.id.slice(0, 2)}`]);
    expect(files.map(([fileId]) => fileId).sort()).toEqual([CONSOLE.id, BEFORE.id, AFTER.id].sort());
    const row = view.container.querySelector('[data-attached-files]')!;
    expect([...row.querySelectorAll('[data-attached-file]')].map((tile) => tile.getAttribute('data-attached-file'))).toEqual([CONSOLE.id]);
  });

  it('opens an agent’s comment’s copy from its own records, an image there a chip that opens the copy', async () => {
    const { host, asked, files } = hostOf();
    const task = withBody('', [], { comments: [{ n: 1, seq: 3, by: { session: ASKER, alias: 'importer', agent: null }, at: AT, text: 'the log: [run](logs/run.log) ![shot](shots/console.png)', outcome: null, files: [], links: [LOG, SHOT] }] });
    const view = draw(task, host);
    await act(async () => {});
    const comment = view.container.querySelector('[data-task-event="agent"]')!;
    expect(comment.querySelectorAll('[data-attached-as="placed"]')).toHaveLength(0);
    fireEvent.click(within(comment as HTMLElement).getByRole('button', { name: 'run' }));
    await act(async () => {});
    expect(asked).toEqual([LOG.id]);
    fireEvent.keyDown(reader(), { key: 'Escape' });
    await act(async () => {});
    fireEvent.click(within(comment as HTMLElement).getByRole('button', { name: 'shot' }));
    await act(async () => {});
    expect(files).toEqual([[SHOT.id, 'image/png']]);
  });

  it('gives a `file:` link and image with a copy their path, in a body and in a comment, and leaves one with no copy as the page draws it (N25)', async () => {
    const FILE = record('/scratch/report.md', 'text/plain', 11);
    BYTES[FILE.id] = encode('the scratch report');
    const words = '[r](file:///scratch/report.md) and ![i](file:///scratch/report.md) and [o](file:///scratch/other.md)';
    const { host, asked } = hostOf();
    const task = withBody(words, [FILE], { comments: [{ n: 1, seq: 3, by: { session: ASKER, alias: 'importer', agent: null }, at: AT, text: words, outcome: null, files: [], links: [FILE] }] });
    const view = draw(task, host);
    await act(async () => {});
    for (const holder of [body(view), view.container.querySelector('[data-task-event="agent"]')!]) {
      expect([...holder.querySelectorAll('[data-linked-copy]')].map((link) => link.textContent)).toEqual(['r', 'i']);
      expect(holder.textContent).toContain('o');
    }
    fireEvent.click(within(body(view)).getByRole('button', { name: 'r' }));
    await act(async () => {});
    expect(asked).toEqual([FILE.id]);
    expect(reader().textContent).toContain('the scratch report');
  });

  it('opens an attached file for a link that names it, a record for the same path present', async () => {
    const SAME = record('console.png', 'image/png', 12);
    const { host, files } = hostOf();
    const view = draw(withBody('[it](console.png)', [SAME], { files: [CONSOLE] }), host);
    await act(async () => {});
    const link = within(body(view)).getByRole('button', { name: 'it' });
    expect(link.getAttribute('data-attached-link')).toBe(CONSOLE.id);
    expect(link.hasAttribute('data-linked-copy')).toBe(false);
    fireEvent.click(link);
    await act(async () => {});
    expect(files).toEqual([[CONSOLE.id, 'image/png']]);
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
  it('draws every link as before B9 where the card’s read allows no linked copies, and asks for none', async () => {
    const { host, asked, files } = hostOf();
    const view = draw(withBody(`${BODY} ![s](shots/console.png)`, [REPORT, SHOT]), host, { files: true, links: false });
    await act(async () => {});
    expect(body(view).querySelectorAll('[data-linked-copy]')).toHaveLength(0);
    expect([...body(view).querySelectorAll('[data-link-refused]')].map((link) => link.getAttribute('title'))).toEqual(Array(6).fill('Opens in the MAWS app'));
    expect(asked).toEqual([]);
    expect(files).toEqual([]);
  });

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

  it('on a surface that reads no linked copy says a text copy can’t be shown here, a picture’s still opening through the files’ road', async () => {
    const { host, files } = hostOf({ linked: false, save: false });
    const view = draw(withBody('[the log](logs/run.log) [shot](shots/console.png)', [LOG, SHOT]), host);
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'the log' }));
    await act(async () => {});
    expect(reader().textContent).toContain('This copy can’t be shown here.');
    fireEvent.keyDown(reader(), { key: 'Escape' });
    await act(async () => {});
    fireEvent.click(within(body(view)).getByRole('button', { name: 'shot' }));
    await act(async () => {});
    expect(files).toEqual([[SHOT.id, 'image/png']]);
  });
});
