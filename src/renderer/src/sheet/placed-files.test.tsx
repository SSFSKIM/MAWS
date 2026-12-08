// A question's files on the card (the question sheet's C9, Track V; docs/doperpowers/plans/2026-12-06-question-sheet-c9.md
// E7, E8, E12, §I5 and M6's Proves): a Markdown image places one of them where it stands, drawn by B7's real file part
// over a stand-in host that answers each read an address of its own; the list beneath the context holds what the context
// did not place; the card is one scope of reads; and a surface with no `file` draws a picture as its chip and a video as
// its name. Every path and word is invented.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AttachedFileHost, AttachedFileLoad } from '@shared/attached-files/host';
import type { SheetQuestion, SheetReference, SheetVideo } from '@shared/sheet/model';
import { turnFileLinks } from '../transcript/view/context';
import { SHEET_WORDS } from './copy';
import { QuestionCard, type QuestionCardProps } from './QuestionCard';
import { placedInkFor } from './placed-ink';
import { ReferenceView } from './ReferenceView';
import { fixtureHost, type RecordingHost } from './test-support/fixture-host';

beforeEach(() => {
  vi.stubGlobal('IntersectionObserver', undefined); // a place is near the view at once (the suite's DOM never says so)
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const SESSION = '5eed0000-0000-4000-8000-0000000000c9';
const at = { size: 68, mtimeMs: 1, changed: null };
const NOTES: SheetReference = { ...at, kind: 'text', path: 'src/login.ts', abs: '/Users/me/work/proj/src/login.ts', sha256: 'c'.repeat(64), bytes: 120, startLine: 1, numLines: 4, totalLines: 4 };
const SHOT: SheetReference = { ...at, kind: 'image', path: 'docs/login.png', abs: '/Users/me/work/proj/docs/login.png', sha256: 'a'.repeat(64), bytes: 68, mediaType: 'image/png' };
const RUN: SheetVideo = { ...at, kind: 'video', place: 2, path: 'recordings/run.mp4', abs: '/Users/me/work/proj/recordings/run.mp4', sha256: 'b'.repeat(64), bytes: 3997, mediaType: 'video/mp4' };
const OTHER: SheetVideo = { ...at, kind: 'video', place: 4, path: 'recordings/other.webm', abs: '/Users/me/work/proj/recordings/other.webm', sha256: 'd'.repeat(64), bytes: 6786, mediaType: 'video/webm' };

// The entry's order (`filesOf`): the text, the placed video, the picture, the video that is not placed
const LOGIN: SheetQuestion = {
  id: 'q1', handle: 'q1', revision: 1, asker: 'main', askedAt: '2026-12-06T09:30:00.000Z', callId: 'toolu_01Placed0001', header: 'Login flow', multiSelect: false,
  question: 'Does the login flow as built match the design?',
  context: 'The design:\n\n![the design](docs/login.png)\n\nAs built: ![as built](recordings/run.mp4) and the design once more ![](login.png).',
  options: [{ label: 'Yes', recommended: true }, { label: 'No' }],
  references: [NOTES, SHOT],
  videos: [RUN, OTHER],
};

function card(question: SheetQuestion, host: RecordingHost, props: Partial<QuestionCardProps> = {}) {
  const element = (more: Partial<QuestionCardProps> = {}) => (
    <QuestionCard session={SESSION} question={question} draft={undefined} mark="none" busy={false} host={host} onDraft={vi.fn()} onDismiss={vi.fn()} onRetract={vi.fn()} onAttach={vi.fn()} {...props} {...more} />
  );
  const view = render(element());
  return { ...view, redraw: (more: Partial<QuestionCardProps>) => view.rerender(element(more)) };
}

const context = () => document.querySelector<HTMLElement>('[data-sheet-markdown]')!;
const rows = () => [...document.querySelectorAll('[data-sheet-reference]')].map((row) => row.getAttribute('data-sheet-reference'));
const answer = (load: AttachedFileLoad): Promise<AttachedFileLoad> => Promise.resolve(load);
const asked = (host: RecordingHost, sha256: string) => host.fileAsks.filter((ask) => ask.sha256 === sha256);

describe('a file placed in the context (E7)', () => {
  it('draws a picture where it stands, from a blob: address the host made, its alternative text its own; its row leaves the list, and the files not placed keep theirs in the entry’s order', async () => {
    const host = fixtureHost({ file: true });
    card(LOGIN, host);
    const pictures = () => [...context().querySelectorAll<HTMLImageElement>('[data-attached-as="placed"] img')];
    await waitFor(() => expect(pictures()).toHaveLength(2));
    expect(pictures().map((image) => [image.getAttribute('src'), image.getAttribute('alt')])).toEqual([
      ['blob:fixture/1', 'the design'],
      ['blob:fixture/1', 'login.png'], // no alternative text written: its name
    ]);
    expect(host.fileAsks).toEqual([{ session: SESSION, sha256: SHOT.sha256, kind: 'image/png' }]); // named twice, read once
    expect(rows()).toEqual([NOTES.sha256, OTHER.sha256]);
    expect(host.bodies).toEqual([]);
  });

  it('draws a video as a tile that asks for nothing before its press; pressed, it is read once and plays from the address the host made', async () => {
    const host = fixtureHost({ file: true });
    card(LOGIN, host);
    const tile = within(context()).getByRole('button', { name: 'Play as built' });
    expect(tile.textContent).toContain('run.mp4');
    expect(tile.textContent).toContain('4 KB');
    expect(tile.closest('[data-sheet-video]')).not.toBeNull(); // the card's compact frame (the e2e measure it)
    expect(context().querySelector('video')).toBeNull();
    await waitFor(() => expect(asked(host, SHOT.sha256)).toHaveLength(1)); // the picture beside it was read: the card is drawn
    expect(asked(host, RUN.sha256)).toEqual([]);
    fireEvent.click(tile);
    await waitFor(() => expect(context().querySelector('video')).not.toBeNull());
    const video = context().querySelector('video')!;
    expect(video.getAttribute('src')).toBe(host.fileUrls.find((entry) => entry.sha256 === RUN.sha256)!.url);
    expect(video.getAttribute('src')).toMatch(/^blob:/);
    expect(video.querySelectorAll('source')).toHaveLength(0);
    expect(asked(host, RUN.sha256)).toEqual([{ session: SESSION, sha256: RUN.sha256, kind: 'video/mp4' }]);
    expect(host.bodies).toEqual([]); // `body` is never asked for a file the part draws
  });

  it('draws an image inside a link’s text just after the link, the link kept with its words, so a press on the picture follows nothing', async () => {
    const host = fixtureHost({ file: true });
    card({ ...LOGIN, context: 'See [![the design](docs/login.png)](https://example.com/design) for the rest.' }, host);
    const link = within(context()).getByRole('link', { name: 'the design' });
    expect(link.getAttribute('href')).toBe('https://example.com/design');
    expect(link.querySelector('[data-attached-file]')).toBeNull();
    const placed = context().querySelector<HTMLElement>('[data-attached-as="placed"]')!;
    expect(link.compareDocumentPosition(placed) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(placed.querySelector('img')?.getAttribute('src')).toBe('blob:fixture/1'));
    fireEvent.click(placed.querySelector('img')!);
    expect(host.links).toEqual([]);
    expect(rows()).toEqual([NOTES.sha256, RUN.sha256, OTHER.sha256]);
  });

  it('never draws a placed file’s row, not even before the context has said what it placed; where there is no context, every file has its row', () => {
    const host = fixtureHost({ file: true });
    // every row ever added to the document and every row taken from it, so a row drawn and taken away again in one
    // drawing is heard both ways
    const added: string[] = [];
    const removed: string[] = [];
    const rowsIn = (nodes: NodeList, into: string[]) => {
      for (const node of nodes)
        if (node instanceof Element) for (const row of [node, ...node.querySelectorAll('[data-sheet-reference]')]) if (row.hasAttribute('data-sheet-reference')) into.push(row.getAttribute('data-sheet-reference')!);
    };
    const heard = (records: MutationRecord[]) => {
      for (const record of records) {
        rowsIn(record.addedNodes, added);
        rowsIn(record.removedNodes, removed);
      }
    };
    const watch = new MutationObserver(heard);
    watch.observe(document.body, { childList: true, subtree: true });
    try {
      card(LOGIN, host);
      heard(watch.takeRecords());
    } finally {
      watch.disconnect();
    }
    expect(rows()).toEqual([NOTES.sha256, OTHER.sha256]);
    expect(added).toContain(NOTES.sha256);
    expect(added).not.toContain(SHOT.sha256);
    expect(added).not.toContain(RUN.sha256);
    expect(removed).toEqual([]);
    cleanup();
    const bare = Object.fromEntries(Object.entries(LOGIN).filter(([member]) => member !== 'context')) as SheetQuestion;
    card(bare, host);
    expect(rows()).toEqual([NOTES.sha256, RUN.sha256, SHOT.sha256, OTHER.sha256]);
  });

  it('keeps the row of a file placed only in a preview, which is shown one at a time', async () => {
    const host = fixtureHost({ file: true });
    const question: SheetQuestion = {
      ...LOGIN,
      context: 'Nothing placed here; [the notes](src/login.ts) are linked.',
      options: [{ label: 'Yes', recommended: true, preview: 'As drawn: ![the design](docs/login.png)' }, { label: 'No', preview: 'Plain words.' }],
    };
    card(question, host);
    const preview = document.querySelector<HTMLElement>('[data-sheet-preview]')!;
    await waitFor(() => expect(preview.querySelector('[data-attached-as="placed"] img')?.getAttribute('src')).toBe('blob:fixture/1'));
    expect(rows()).toEqual([NOTES.sha256, RUN.sha256, SHOT.sha256, OTHER.sha256]);
    // its row, opened, draws the picture the card already read: one read for the card, none of `body`
    fireEvent.click(document.querySelector(`[data-sheet-reference="${SHOT.sha256}"] button`)!);
    const row = document.querySelector<HTMLElement>(`[data-sheet-reference="${SHOT.sha256}"]`)!;
    await waitFor(() => expect(row.querySelector('[data-attached-as="placed"] img')?.getAttribute('src')).toBe('blob:fixture/1'));
    expect(asked(host, SHOT.sha256)).toHaveLength(1);
    expect(host.bodies).toEqual([]);
  });

  it('places only an image, by its destination as written: a `file:` source is no placement (§I5), nor is a link written with the chip’s scheme', async () => {
    turnFileLinks(true); // the window's reading, which reduces a `file:` source naming this machine to its path
    try {
      const host = fixtureHost({ file: true });
      card({ ...LOGIN, context: `As a file: ![the design](file://${SHOT.abs}); as a link: [the design again](maws-image:docs/login.png).` }, host);
      expect(context().querySelector('[data-attached-file]')).toBeNull();
      expect(rows()).toEqual([NOTES.sha256, RUN.sha256, SHOT.sha256, OTHER.sha256]);
      // each is the chip of the captured picture, which opens its row
      fireEvent.click(within(context()).getByText('the design again'));
      expect(document.querySelector(`[data-sheet-reference="${SHOT.sha256}"] button`)!.getAttribute('aria-expanded')).toBe('true');
      await waitFor(() => expect(asked(host, SHOT.sha256)).toHaveLength(1));
    } finally {
      turnFileLinks(false);
    }
  });

  it('brings a placed file into view and gives it the focus where a link names it, and opens no row', async () => {
    const host = fixtureHost({ file: true });
    const scrolled: { on: Element; how: unknown }[] = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, how?: boolean | ScrollIntoViewOptions) {
      scrolled.push({ on: this, how });
    };
    try {
      card({ ...LOGIN, context: 'The design: ![the design](docs/login.png)\n\nAs I said, [see the design](docs/login.png).' }, host);
      const placed = context().querySelector<HTMLElement>(`[data-attached-file="${SHOT.sha256}"]`)!;
      await waitFor(() => expect(placed.querySelector('img')?.getAttribute('src')).toBe('blob:fixture/1'));
      fireEvent.click(within(context()).getByText('see the design'));
      expect(scrolled).toEqual([{ on: placed, how: { block: 'nearest' } }]);
      expect(placed.contains(document.activeElement)).toBe(true);
      expect(rows()).toEqual([NOTES.sha256, RUN.sha256, OTHER.sha256]);
      expect(host.bodies).toEqual([]);
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('brings a placed video into view and gives its tile the focus where a plain link names it: no row, no live file, no read', () => {
    const host = fixtureHost({ file: true, openPath: true });
    const scrolled: { on: Element; how: unknown }[] = [];
    const was = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (this: Element, how?: boolean | ScrollIntoViewOptions) {
      scrolled.push({ on: this, how });
    };
    try {
      card({ ...LOGIN, context: 'As built: ![as built](recordings/run.mp4)\n\nWatch [the run](recordings/run.mp4) once more.' }, host);
      const placed = context().querySelector<HTMLElement>(`[data-attached-file="${RUN.sha256}"]`)!;
      fireEvent.click(within(context()).getByText('the run'));
      expect(scrolled).toEqual([{ on: placed, how: { block: 'nearest' } }]);
      expect(document.activeElement).toBe(within(placed).getByRole('button', { name: 'Play as built' }));
      expect(rows()).toEqual([NOTES.sha256, SHOT.sha256, OTHER.sha256]);
      expect(host.paths).toEqual([]);
      expect(asked(host, RUN.sha256)).toEqual([]);
      expect(host.bodies).toEqual([]);
    } finally {
      Element.prototype.scrollIntoView = was;
    }
  });

  it('keeps a video playing where the context placed it when the question is drawn again from a fresh model, however many other cards’ passes were made meanwhile', async () => {
    const host = fixtureHost({ file: true });
    const { redraw } = card(LOGIN, host);
    fireEvent.click(within(context()).getByRole('button', { name: 'Play as built' }));
    await waitFor(() => expect(context().querySelector('video')).not.toBeNull());
    const video = context().querySelector('video')!;
    // other cards' files, enough to let every kept pair go, this card's among them
    for (let n = 0; n < 40; n += 1) placedInkFor([{ ...NOTES, sha256: n.toString(16).padStart(64, '0') }]);
    redraw({ question: { ...LOGIN, references: LOGIN.references.map((reference) => ({ ...reference })), videos: LOGIN.videos!.map((entry) => ({ ...entry })) } });
    expect(context().querySelector('video')).toBe(video);
    expect(asked(host, RUN.sha256)).toHaveLength(1);
  });

  it('keeps its rows, an open one playing, when the question is drawn again from a fresh model of the same revision', async () => {
    const host = fixtureHost({ file: true });
    const { redraw } = card(LOGIN, host);
    fireEvent.click(document.querySelector(`[data-sheet-reference="${OTHER.sha256}"] button`)!);
    const row = document.querySelector<HTMLElement>(`[data-sheet-reference="${OTHER.sha256}"]`)!;
    fireEvent.click(within(row).getByRole('button', { name: 'Play other.webm' }));
    await waitFor(() => expect(row.querySelector('video')).not.toBeNull());
    const video = row.querySelector('video')!;
    const fresh: SheetQuestion = { ...LOGIN, references: LOGIN.references.map((reference) => ({ ...reference })), videos: LOGIN.videos!.map((entry) => ({ ...entry })) };
    redraw({ question: fresh });
    expect(document.querySelector(`[data-sheet-reference="${OTHER.sha256}"]`)).toBe(row);
    expect(row.querySelector('video')).toBe(video);
    expect(rows()).toEqual([NOTES.sha256, OTHER.sha256]);
    expect(asked(host, OTHER.sha256)).toHaveLength(1);
  });
});

describe('a card is one scope of files (E12)', () => {
  it('releases every address it was handed when it is left', async () => {
    const host = fixtureHost({ file: true });
    const { unmount } = card(LOGIN, host);
    await waitFor(() => expect(host.fileUrls).toHaveLength(1));
    fireEvent.click(within(context()).getByRole('button', { name: 'Play as built' }));
    await waitFor(() => expect(host.fileUrls).toHaveLength(2));
    expect(host.fileUrls.map((entry) => entry.released)).toEqual([false, false]);
    unmount();
    expect(host.fileUrls.map((entry) => entry.released)).toEqual([true, true]);
  });

  it('releases what it read when the question is revised, and reads the revision’s files afresh', async () => {
    const host = fixtureHost({ file: true });
    const { redraw } = card(LOGIN, host);
    await waitFor(() => expect(host.fileUrls).toHaveLength(1));
    redraw({ question: { ...LOGIN, revision: 2, handle: 'q1@2' } });
    expect(host.fileUrls[0]!.released).toBe(true);
    await waitFor(() => expect(host.fileUrls).toHaveLength(2));
    expect(host.fileUrls[1]!.released).toBe(false);
    expect(asked(host, SHOT.sha256)).toHaveLength(2);
  });

  it('draws a video that played as its tile again once the question is revised, read afresh at its next press', async () => {
    const host = fixtureHost({ file: true });
    const { redraw } = card(LOGIN, host);
    fireEvent.click(within(context()).getByRole('button', { name: 'Play as built' }));
    await waitFor(() => expect(context().querySelector('video')).not.toBeNull());
    redraw({ question: { ...LOGIN, revision: 2, handle: 'q1@2' } });
    const tile = within(context()).getByRole('button', { name: 'Play as built' });
    expect(tile.textContent).not.toContain(SHEET_WORDS.files.loading);
    expect(context().querySelector('video')).toBeNull();
    expect(asked(host, RUN.sha256)).toHaveLength(1);
    fireEvent.click(tile);
    await waitFor(() => expect(context().querySelector('video')).not.toBeNull());
    expect(asked(host, RUN.sha256)).toHaveLength(2);
    expect(context().querySelector('video')!.getAttribute('src')).toBe(host.fileUrls.filter((entry) => entry.sha256 === RUN.sha256)[1]!.url);
  });
});

describe('a read that failed (E12)', () => {
  it('is tried again, that file alone, once the card is drawn from a fresh model, so a video pressed while the surface reconnected plays at its next press', async () => {
    let refused = false;
    let made = 0;
    const host = fixtureHost({
      file: (_session, file) => {
        if (file.sha256 === RUN.sha256 && !refused) {
          refused = true;
          return answer({ ok: false, why: 'failed' });
        }
        return answer({ ok: true, url: `blob:fixture/${file.sha256.slice(0, 1)}${(made += 1)}`, release: () => undefined });
      },
    });
    const { redraw } = card(LOGIN, host);
    await waitFor(() => expect(context().querySelector('[data-attached-as="placed"] img')).not.toBeNull());
    const picture = context().querySelector('[data-attached-as="placed"] img')!;
    fireEvent.click(within(context()).getByRole('button', { name: 'Play as built' }));
    const placed = () => context().querySelector<HTMLElement>(`[data-attached-file^="${RUN.sha256}"]`)!;
    await waitFor(() => expect(placed().querySelector('[data-attached-cannot]')).not.toBeNull());
    // the page reconnects and draws the card again, the same revision
    redraw({ question: { ...LOGIN, references: LOGIN.references.map((reference) => ({ ...reference })), videos: LOGIN.videos!.map((entry) => ({ ...entry })) } });
    const tile = within(placed()).getByRole('button', { name: 'Play as built' });
    expect(asked(host, RUN.sha256)).toHaveLength(1); // nothing asked before the press
    fireEvent.click(tile);
    await waitFor(() => expect(placed().querySelector('video')?.getAttribute('src')).toMatch(/^blob:fixture\/b/));
    expect(asked(host, RUN.sha256)).toHaveLength(2);
    // what was read stands: the picture is the same element, read once
    expect(context().querySelector('[data-attached-as="placed"] img')).toBe(picture);
    expect(asked(host, SHOT.sha256)).toHaveLength(1);
  });

  it('is tried again at once where it fails after the refresh that proves the surface back: a read still out when the page lost its connection', async () => {
    let settle: ((load: AttachedFileLoad) => void) | null = null;
    let made = 0;
    const host = fixtureHost({
      file: (_session, file) => {
        if (file.sha256 === RUN.sha256 && settle === null) return new Promise<AttachedFileLoad>((resolve) => {
            settle = resolve;
          });
        return answer({ ok: true, url: `blob:fixture/${file.sha256.slice(0, 1)}${(made += 1)}`, release: () => undefined });
      },
    });
    const { redraw } = card(LOGIN, host);
    await waitFor(() => expect(context().querySelector('[data-attached-as="placed"] img')).not.toBeNull());
    const picture = context().querySelector('[data-attached-as="placed"] img')!;
    fireEvent.click(within(context()).getByRole('button', { name: 'Play as built' }));
    await waitFor(() => expect(settle).not.toBeNull());
    // the page reconnects and draws the card again, the same revision, before the read out on the lost connection ends
    redraw({ question: { ...LOGIN, references: LOGIN.references.map((reference) => ({ ...reference })), videos: LOGIN.videos!.map((entry) => ({ ...entry })) } });
    const placed = () => context().querySelector<HTMLElement>(`[data-attached-file^="${RUN.sha256}"]`)!;
    expect(within(placed()).getByRole('button', { name: 'Play as built' }).textContent).toContain(SHEET_WORDS.files.loading); // still out
    await act(async () => settle!({ ok: false, why: 'failed' }));
    const tile = within(placed()).getByRole('button', { name: 'Play as built' });
    expect(tile.textContent).not.toContain(SHEET_WORDS.files.loading);
    fireEvent.click(tile);
    await waitFor(() => expect(placed().querySelector('video')?.getAttribute('src')).toMatch(/^blob:fixture\/b/));
    expect(asked(host, RUN.sha256)).toHaveLength(2);
    expect(context().querySelector('[data-attached-as="placed"] img')).toBe(picture);
    expect(asked(host, SHOT.sha256)).toHaveLength(1);
  });

  it('is not tried again on a fresh model where nothing failed, nor for a file the surface says is gone', async () => {
    const host = fixtureHost({ file: (_session, file) => answer(file.sha256 === RUN.sha256 ? { ok: false, why: 'gone' } : { ok: true, url: 'blob:fixture/1', release: () => undefined }) });
    const { redraw } = card(LOGIN, host);
    fireEvent.click(within(context()).getByRole('button', { name: 'Play as built' }));
    await waitFor(() => expect(context().querySelector(`[data-attached-file="${RUN.sha256}"] [data-attached-cannot]`)).not.toBeNull());
    redraw({ question: { ...LOGIN, references: LOGIN.references.map((reference) => ({ ...reference })) } });
    expect(context().querySelector(`[data-attached-file="${RUN.sha256}"] [data-attached-cannot]`)).not.toBeNull();
    expect(asked(host, RUN.sha256)).toHaveLength(1);
    expect(asked(host, SHOT.sha256)).toHaveLength(1);
  });
});

describe('a row opened', () => {
  it('asks for a new capture of its file only while it is open: closed, it asks for none; opened again, the new one', async () => {
    const host = fixtureHost({ body: async () => ({ kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }) });
    const bare = Object.fromEntries(Object.entries(LOGIN).filter(([member]) => member !== 'context')) as SheetQuestion;
    const { redraw } = card(bare, host);
    const shot = (sha256: string) => document.querySelector<HTMLElement>(`[data-sheet-reference="${sha256}"] button`)!;
    fireEvent.click(shot(SHOT.sha256));
    await waitFor(() => expect(host.bodies).toEqual([{ ref: SHOT.sha256 }]));
    fireEvent.click(shot(SHOT.sha256)); // closed
    const NEW = 'e'.repeat(64);
    redraw({ question: { ...bare, revision: 2, handle: 'q1@2', references: [NOTES, { ...SHOT, sha256: NEW }] } });
    expect(shot(NEW).getAttribute('aria-expanded')).toBe('false');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.bodies).toEqual([{ ref: SHOT.sha256 }]);
    fireEvent.click(shot(NEW));
    await waitFor(() => expect(host.bodies).toEqual([{ ref: SHOT.sha256 }, { ref: NEW }]));
    // open, a further capture is read at once
    const NEWER = 'f'.repeat(64);
    redraw({ question: { ...bare, revision: 3, handle: 'q1@3', references: [NOTES, { ...SHOT, sha256: NEWER }] } });
    expect(shot(NEWER).getAttribute('aria-expanded')).toBe('true');
    await waitFor(() => expect(host.bodies).toEqual([{ ref: SHOT.sha256 }, { ref: NEW }, { ref: NEWER }]));
  });

  it('stays its file’s: a revise that drops it opens no other, and asks no body of the file that takes its place', async () => {
    const host = fixtureHost({ body: async () => ({ kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }) });
    const bare = Object.fromEntries(Object.entries(LOGIN).filter(([member]) => member !== 'context')) as SheetQuestion;
    const { redraw } = card(bare, host);
    expect(rows()).toEqual([NOTES.sha256, RUN.sha256, SHOT.sha256, OTHER.sha256]);
    const toggle = (sha256: string) => document.querySelector(`[data-sheet-reference="${sha256}"] button`)!;
    fireEvent.click(toggle(RUN.sha256));
    expect(toggle(RUN.sha256).getAttribute('aria-expanded')).toBe('true');
    redraw({ question: { ...bare, revision: 2, handle: 'q1@2', videos: [OTHER] } });
    expect(rows()).toEqual([NOTES.sha256, SHOT.sha256, OTHER.sha256]);
    expect(toggle(SHOT.sha256).getAttribute('aria-expanded')).toBe('false');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(host.bodies).toEqual([]);
    // and a file the revise keeps stays open
    fireEvent.click(toggle(OTHER.sha256));
    redraw({ question: { ...bare, revision: 3, handle: 'q1@3', videos: [{ ...OTHER, place: 2 }] } });
    expect(toggle(OTHER.sha256).getAttribute('aria-expanded')).toBe('true');
  });
});

describe('a surface with no `file` (E8)', () => {
  it('draws a placed picture as the chip it is today, which opens its row, where its body is asked for', async () => {
    const host = fixtureHost({ body: async () => ({ kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }) });
    card(LOGIN, host);
    expect(context().querySelector('[data-attached-file] img, img')).toBeNull();
    expect(rows()).toEqual([NOTES.sha256, SHOT.sha256, OTHER.sha256]); // the picture keeps its row; the placed video stands in the text
    const chip = within(context()).getByText('the design');
    expect(chip.closest('[data-chip="path"]')).not.toBeNull();
    expect(host.bodies).toEqual([]);
    fireEvent.click(chip);
    await waitFor(() => expect(host.bodies).toEqual([{ ref: SHOT.sha256 }]));
    expect(document.querySelector(`[data-sheet-reference="${SHOT.sha256}"] button`)!.getAttribute('aria-expanded')).toBe('true');
  });

  it('draws a picture placed by its name alone as the chip of that file, named for it, which opens its row', async () => {
    const host = fixtureHost({ body: async () => ({ kind: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }) });
    card(LOGIN, host);
    const chip = within(context()).getByText('login.png'); // `![](login.png)`: no alternative text, so its name
    expect(chip.closest('[data-chip="path"]')).not.toBeNull();
    fireEvent.click(chip);
    await waitFor(() => expect(host.bodies).toEqual([{ ref: SHOT.sha256 }]));
    expect(document.querySelector(`[data-sheet-reference="${SHOT.sha256}"] button`)!.getAttribute('aria-expanded')).toBe('true');
  });

  it('draws a video, placed or in the list, as its name and the sentence, and asks no body for it', () => {
    const host = fixtureHost();
    card(LOGIN, host);
    const placed = context().querySelector<HTMLElement>(`[data-attached-file="${RUN.sha256}"]`)!;
    expect(placed.querySelector('[data-attached-cannot]')!.textContent).toBe(`run.mp4${SHEET_WORDS.files.cannotShow}`);
    expect(placed.closest('[data-sheet-video]')).toBeNull(); // its name and the sentence, as before: no frame
    expect(context().querySelector('button[aria-label^="Play"], video')).toBeNull();
    fireEvent.click(document.querySelector(`[data-sheet-reference="${OTHER.sha256}"] button`)!);
    const row = document.querySelector<HTMLElement>(`[data-sheet-reference="${OTHER.sha256}"]`)!;
    expect(row.querySelector('[data-attached-cannot]')!.textContent).toBe(`other.webm${SHEET_WORDS.files.cannotShow}`);
    expect(host.bodies).toEqual([]);
  });
});

describe('a video’s row', () => {
  it('says video where a text says its lines, and opened holds the part, read at its press and never through `body`', async () => {
    const host = fixtureHost({ file: true });
    const fileHost: AttachedFileHost = { file: (id, kind, signal) => host.file!(SESSION, { sha256: id, kind }, signal) };
    render(<ReferenceView session={SESSION} reference={OTHER} host={host} fileHost={fileHost} />);
    const toggle = screen.getByRole('button', { expanded: false });
    expect(toggle.textContent).toBe(`${OTHER.path}${SHEET_WORDS.video}`);
    fireEvent.click(toggle);
    const tile = screen.getByRole('button', { name: 'Play other.webm' });
    expect(host.fileAsks).toEqual([]);
    fireEvent.click(tile);
    await waitFor(() => expect(document.querySelector('video')?.getAttribute('src')).toBe('blob:fixture/1'));
    expect(host.fileAsks).toEqual([{ session: SESSION, sha256: OTHER.sha256, kind: 'video/webm' }]);
    expect(host.bodies).toEqual([]);
  });
});
