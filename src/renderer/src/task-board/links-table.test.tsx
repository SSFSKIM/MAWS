// The table of the writer's reading held one way (the Task Board's B9, docs/doperpowers/plans/2026-12-06-task-board-b9-
// linked-files.md N6, Q.e): the pin's `examples/links.json` is what sminos reads as a link in each text, and the card
// finds a link's copy by the path the writer recorded, so every link the writer reads must be one MAWS draws. M2 holds
// the first half: each path the writer gave, as the window's click reads it (`clickTarget`, with no folder and no home
// known, the order the window's own test reads it in), is among MAWS's own scan of the text (`linkPaths`). Where the
// writer gives none, nothing is asked: the card may draw a link the writer passed over. M3 adds the second half (Q.e):
// the board's own drawing of each text, as a body (TaskMarkdown) and as a comment (TaskWords), given a record for each
// path the writer gave, offers each record's copy (a link or a chip whose path `linkOf` finds it by, the copy's own
// press or K61's control; or, for an image in a body with a picture's copy, its place), drawn once as the window draws
// (its `file:` reading turned on, a host that opens paths) and once as the page does (neither). Where the writer gives
// none, no copy is offered.
import { act, cleanup, render } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { clickTarget, linkPaths } from '@shared/files/named';
import type { BoardLink } from '@shared/task-board/model';
import { turnFileLinks } from '../transcript/view/context';
import type { TaskBoardHost } from './host';
import { TaskMarkdown, TaskWords } from './TaskMarkdown';

type Case = { text: string; links: { path: string; written: string; image: boolean }[]; why: string };
// read through Vite's glob, as test-support/pin.ts reads the pin's list: the board's half takes no Node builtin
const TABLE = import.meta.glob<string>('../../../../test/fixtures/task-board/set/examples/links.json', { query: '?raw', import: 'default', eager: true });
const CASES = JSON.parse(Object.values(TABLE)[0]!) as Case[];

describe('the table of the writer’s reading, against MAWS’s own scan', () => {
  it('is the pin’s, with cases the writer reads links in and cases it reads none in', () => {
    expect(CASES.filter((entry) => entry.links.length > 0).length).toBeGreaterThan(20);
    expect(CASES.filter((entry) => entry.links.length === 0).length).toBeGreaterThan(20);
  });

  it.each(CASES.filter((entry) => entry.links.length > 0).map((entry) => [entry.why, entry] as const))('%s: every path the writer gives is one MAWS’s scan names', (_why, entry) => {
    const named = linkPaths(entry.text);
    for (const { path } of entry.links) expect(named, `${JSON.stringify(path)} in ${JSON.stringify(entry.text)}`).toContain(clickTarget(path, null, null));
  });
});

// A record for each path the writer gave, in its order: a picture's where any use of it is an image, else text's
function recordsOf(entry: Case): BoardLink[] {
  const records = new Map<string, BoardLink>();
  for (const { path, image } of entry.links) {
    const known = records.get(path);
    const n = records.size + 1;
    const id = (known?.id ?? n.toString(16).padStart(64, '0'));
    records.set(path, { path, id, kind: image || known?.kind === 'image/png' ? 'image/png' : 'text/plain', bytes: 10, at: '2026-12-06T14:02:00.000Z' });
  }
  return [...records.values()];
}

const host = (window: boolean): Pick<TaskBoardHost, 'openLink' | 'openPath' | 'file' | 'frame' | 'open' | 'linked' | 'save'> => ({
  openLink: () => {},
  file: () => Promise.resolve({ ok: false, why: 'failed' }),
  linked: () => Promise.resolve({ ok: false, why: 'failed' }),
  ...(window && { openPath: () => {} }),
});

// The ids of the copies a drawing offers: a copy's press or control, or a placed copy's picture
const offered = (container: HTMLElement): Set<string> =>
  new Set([...container.querySelectorAll('[data-linked-copy], [data-attached-as="placed"][data-attached-file]')].map((element) => element.getAttribute('data-linked-copy') ?? element.getAttribute('data-attached-file')!));

describe('the table of the writer’s reading, against the board’s drawing (Q.e, second half)', () => {
  beforeAll(async () => {
    render(<TaskWords markdown="the chunk is loaded" host={host(false)} session="" />);
    await act(async () => {});
    cleanup();
  });
  beforeEach(() => vi.stubGlobal('IntersectionObserver', undefined));
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  for (const surface of ['window', 'page'] as const) {
    describe(`drawn as the ${surface} draws`, () => {
      beforeAll(() => turnFileLinks(surface === 'window'));
      afterAll(() => turnFileLinks(false));

      it.each(CASES.map((entry) => [entry.why, entry] as const))('%s: each record the writer’s links name is offered, as a body and as a comment', async (_why, entry) => {
        const links = recordsOf(entry);
        const ids = links.map((link) => link.id).sort();
        const asBody = render(<TaskMarkdown markdown={entry.text} host={host(surface === 'window')} session="s" links={links} />);
        await act(async () => {});
        expect([...offered(asBody.container)].sort(), `the body of ${JSON.stringify(entry.text)}`).toEqual(ids);
        cleanup();
        const asComment = render(<TaskWords markdown={entry.text} host={host(surface === 'window')} session="s" links={links} />);
        await act(async () => {});
        expect([...offered(asComment.container)].sort(), `the comment ${JSON.stringify(entry.text)}`).toEqual(ids);
      });
    });
  }
});
