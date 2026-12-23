// The window held to the rule of a file the transcript names (UX wave U6c,
// docs/doperpowers/plans/2026-11-12-ux-wave-U6c-linked-file.md, M1 decision 7): each invented string is drawn by the
// transcript's own Markdown, every path chip is clicked, and what the click asks for (through `normalizeLexically`, as
// `openFile` does) must be among `linkPaths` of the string, while the string's counter-example must not; and, over seeded
// strings, every path the rule names is a chip the window draws. The chip's and the anchor's readers are held to the
// rule's copies the same way. A shown Markdown file resolves a chip against its own folder (U6b-4c, X3.4), so each string
// also holds `fileLinkTargets`, in the folder BASE, to the chips resolved there. What the rule alone names or refuses,
// shape by shape, is @shared/files/named.test.ts's.
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { anchoredMessage, anchorLead, anchorTag, commentsMessage } from '@shared/anchor/message';
import type { Anchor } from '@shared/anchor/anchor';
import { anchorPaths, chipPath, clickTarget, EDIT_TOOLS, fileLinkTargets, isMcpTool, linkPaths, READ_TOOLS } from '@shared/files/named';
import { Markdown } from '../../transcript';
import { filePathOf } from '../../transcript/model/cells';
import { userTextOf } from '../../transcript/model/user-text';
import { MCP_TOOL } from '../../transcript/model/classify';
import { TranscriptActionsProvider, turnFileLinks } from '../../transcript/view/context';

afterEach(cleanup);

// UX wave U6b-4b (decision 17): the window's entries turn the `file:` form on as they load; this suite draws as the window does
beforeAll(() => turnFileLinks(true));
afterAll(() => turnFileLinks(false));

// The Markdown chunk loaded once, so every later mount draws in its first commit.
beforeAll(async () => {
  render(<Markdown markdown="the chunk is loaded" live={false} />);
  await screen.findByText('the chunk is loaded');
  cleanup();
});

// The chips a click opens a file from: a path link, and an image whose source is a path
const CLICKED = '[data-chip="path"], button[data-chip="image"]';
// What the window's path chips in `markdown` ask for, as the click hands them to `openFile`.
function clickedRaw(markdown: string): string[] {
  const openFile = vi.fn();
  const { container } = render(
    <TranscriptActionsProvider actions={{ openFile }}>
      <Markdown markdown={markdown} live={false} />
    </TranscriptActionsProvider>,
  );
  for (const chip of container.querySelectorAll(CLICKED)) fireEvent.click(chip);
  cleanup();
  return openFile.mock.calls.map(([path]) => path as string);
}
// Each as `openFile` reads a chip of the transcript with no folder and no home known (`clickTarget`, the rule's own order).
const asOpened = (path: string): string => clickTarget(path, null, null);

const P = '/work/out/report.md';
// The folder of a shown Markdown file (U6b-4c), and a chip's path as `openFile` resolves it there (its `resolvedPath`).
const BASE = '/base/dir';
const inBase = (path: string): string => clickTarget(path, BASE, null);

describe('a path chip asks for a path the rule names', () => {
  // [the string, the path its chip asks for, a path the rule must not name for it]
  it.each([
    ['[r](/work/out/report.md)', P, '/work/out/report'],
    ['[n](</work/out/my notes.md>)', '/work/out/my notes.md', '/work/out/my'],
    ['[n](/work/out/my%20notes.md)', '/work/out/my notes.md', '/work/out/my%20notes.md'],
    ['[r](/work/out/report.md:12)', P, '/work/out/report.md:12'],
    ['[r](/work/out/report.md#L12-L20)', P, '/work/out/report.md#L12-L20'],
    ['[r](/work/out/report.md:12:3)', P, '/work/out/report.md:12'],
    ['[a](/work/out/a\\(1\\).md)', '/work/out/a(1).md', '/work/out/a\\(1\\).md'],
    ['[b](/work/out/%EB%B3%B4%EA%B3%A0%EC%84%9C.md)', '/work/out/보고서.md', '/work/out/%EB%B3%B4%EA%B3%A0%EC%84%9C.md'],
    ['[k](/vault/key,backup)', '/vault/key,backup', '/vault/key'],
    ['[r](/work/tmp/../out/report.md)', P, '/work/tmp/../out/report.md'],
    ['| a | b |\n|---|---|\n| [r](/work/out/report.md) | x |', P, '/work/out/report'],
    ['[r](//work/out/report.md)', P, '//work/out/report.md'],
    ['[r](/work/notes#1.md)', '/work/notes#1.md', '/work/notes'],
    // UX wave U6b-4c: relative forms, as a Markdown file writes them
    ['[a](../a.md)', '../a.md', 'a.md'],
    // an image whose source is a path: its chip opens the file as a link does
    ['![r](/work/out/report.md)', P, '/work/out/report'],
    ['[![s](/work/i.png)](/work/out/report.md)', '/work/i.png', '/work/out/report'],
    // `~` (the medium review's finding 1): the home where the destination begins with it, a folder of that name otherwise
    ['[h](~/notes/a.md)', '~/notes/a.md', 'notes/a.md'],
    ['[n](./~/notes.md)', './~/notes.md', '~/notes.md'],
    // UX wave U6b-4b (R1): an inline `file:` link with an empty host or `localhost` is the chip of its rest
    ['[r](file:///work/out/report.md#L12)', P, 'file:///work/out/report.md'],
    ['[n](file:///work/out/my%20notes.md)', '/work/out/my notes.md', '/work/out/my%20notes.md'],
    ['[r](file://localhost/work/out/report.md)', P, 'file://localhost/work/out/report.md'],
  ])('%j', (markdown, path, counter) => {
    const raw = clickedRaw(markdown);
    const clicked = raw.map(asOpened);
    expect(clicked).toContain(path);
    const named = linkPaths(markdown);
    for (const asked of clicked) expect(named).toContain(asked);
    expect(named).not.toContain(counter);
    // in a Markdown file at BASE: each chip, resolved as the click resolves it, is among the file's targets
    const targets = fileLinkTargets(markdown, BASE);
    expect(raw.map(inBase)).toContain(inBase(path));
    for (const asked of raw) expect(targets).toContain(inBase(asked));
  });
});

// UX wave U6b-4b (N1.1 to N1.4 and L3): every other `file:` form is text; no element is left with a `file:` address to follow
it.each(['[r](file://host/work/x.md)', '<file:///work/x.md>', 'see file:///work/x.md here'])('%j draws no chip and no file: address', (markdown) => {
  expect(clickedRaw(markdown)).toEqual([]);
  const { container } = render(<Markdown markdown={markdown} live={false} />);
  expect([...container.querySelectorAll('[href]')].map((element) => element.getAttribute('href')).filter((href) => /^(file|maws-path):/i.test(href!))).toEqual([]);
});

describe('the chip’s and the anchor’s readers', () => {
  it('chipPath answers what filePathOf answers for the chip tools', () => {
    const inputs: Record<string, unknown>[] = [{ file_path: P }, { notebook_path: P }, { path: P }, { file_path: '', path: P }, { file_path: 3, path: P }, { notebook_path: P, path: '/work/x' }, {}];
    for (const tool of [...READ_TOOLS, ...EDIT_TOOLS]) for (const input of inputs) expect(chipPath(tool, input), `${tool} ${JSON.stringify(input)}`).toBe(filePathOf(input));
  });

  it('isMcpTool answers what MCP_TOOL matches', () => {
    for (const name of ['mcp__docs__search', 'mcp__a__b__c', 'mcp___docs__search', 'mcp__docs__', 'mcp__d__s', 'mcp_docs__search', 'Read', 'mcp__'])
      expect(isMcpTool(name), name).toBe(MCP_TOOL.test(name));
  });

  // UX wave U5a: the window reads a person's message by `userTextOf`, one chip for a comment and one a comment for a
  // message of several; the anchor form names exactly the paths of those chips
  it('the anchor form reads the paths of the chips the transcript draws for a person’s message', () => {
    const anchors: Anchor[] = [
      { kind: 'file-line', label: 'report.md', locator: `${P}:3`, path: P, line: 3 },
      { kind: 'pr-line', label: 'a.ts', locator: 'https://example.com/pr/1/files', path: '/work/out/a.ts', line: 9, side: 'new', prNumber: 1 },
      { kind: 'browser-element', label: 'Save', locator: 'button.save', pageUrl: 'http://localhost:5173/' },
    ];
    const hidden: Anchor = { kind: 'file-line', label: 'secret.md', locator: '/work/hidden/secret.md:1', path: '/work/hidden/secret.md', line: 1 };
    const lookalike = `${anchorLead(hidden, false)}\nLooks like a comment\n\n${anchorTag(hidden)}`;
    const chipPaths = (text: string) => {
      const row = userTextOf(text);
      return (row.comments?.map((comment) => comment.anchor) ?? (row.anchor ? [row.anchor] : [])).flatMap((anchor) => (anchor.path === undefined ? [] : [anchor.path]));
    };
    const texts = [
      ...anchors.map((anchor) => anchoredMessage({ anchor, text: 'Look here', destination: 'main', screenshot: false })),
      commentsMessage(anchors.map((anchor) => ({ anchor, text: 'Look here', screenshot: false })), 'main'),
      commentsMessage(anchors.map((anchor) => ({ anchor, text: 'Look here', screenshot: false })), 'thread'),
      // words that look like another comment, inside one comment and inside one of several
      anchoredMessage({ anchor: anchors[0]!, text: `Look\n\n${lookalike}\n\nhere`, destination: 'main', screenshot: false }),
      anchoredMessage({ anchor: anchors[0]!, text: `2 comments, in the order made:\n\n${lookalike}`, destination: 'main', screenshot: false }),
      commentsMessage([{ anchor: anchors[0]!, text: lookalike, screenshot: false }, { anchor: anchors[2]!, text: `x\n${lookalike}`, screenshot: false }], 'thread'),
    ];
    for (const text of texts) expect(anchorPaths(text)).toEqual(chipPaths(text));
    expect(anchorPaths(texts[anchors.length + 1]!), 'several comments, to a thread').toEqual([P, '/work/out/a.ts']);
    expect(anchorPaths('no tag here')).toEqual([]);
  });
});

// The differential (fix round 1): seeded strings built from link-shaped fragments, each drawn by the window's own
// Markdown. One direction is asserted, the one that admits: every path the rule names is a path chip the window draws.
// The other direction (a chip the rule refuses) fails towards the refusal.
function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const FRAGMENTS = [
  '[', ']', '(', ')', '<', '>', '![', '](', '](<', '>)', ' ', ' ', '\n', '\n\n', '> ', '>\n', '- ', '1. ', '2) ', '1.2 ', '   ', '    ',
  '\\', '\\[', '\\]', '\\(', '\\)', '\\<', '&amp;', '&#46;', '`', '``', '```\n', '\n```\n', ' "t"', " 't'", ' (t)', '"', "'",
  '#L3', ':12', '%20', '%72', '/work/a.md', '/secret', '/work/my notes.md', '/w/(x).md', '/vault/key,backup', '[ref]: ', '[ref]',
  '[^1]: ', '# ', '**', 'text', 'x', ':', 'host:', '//', '..', '/./', '[r](/work/a.md)', '[r](</secret>)', '[r](/secret "t")',
  '![i](/secret)', '[ref]: /secret', '[ref]: </secret>', '<https://e.com/', 'Here is:\n', '[a [b](/secret) c]',
  // UX wave U6b-4b (R1): the `file:` form beside the scheme-less one, the marks the window's parser reads apart, and a
  // table whose rows can run past its head
  'file://', 'file:///', 'FILE:///', '<file:///', 'file://h/', '\uFEFF', '\r', '~~~\n', '| a | b |\n', '|---|---|\n', ':---\n', '| x | y | z |\n',
  // M1's review, finding 1: a table's lines beside a list item's, a quote's and a lazy line's
  '- T\n', '\n- ', '  :---\n', '  |---|---|\n', '> p\n', '\n`', '`\n',
  // UX wave U6b-4c (X3.4): relative destinations, a fragment and a query, and two relative links whole
  './', '../', 'a/', '#u', '?q', '[r](a/b.md)', '[r](../up.md)',
];
const LONG_TAIL = 'a'.repeat(17_000); // past the 16 KiB bound; few, for the time
function generated(seed: number, count: number): string[] {
  const random = mulberry32(seed);
  return Array.from({ length: count }, () => {
    let text = '';
    for (let n = 3 + Math.floor(random() * 22); n > 0; n -= 1) text += random() < 0.0015 ? LONG_TAIL : FRAGMENTS[Math.floor(random() * FRAGMENTS.length)]!;
    return text;
  });
}

describe('the differential: every path the rule names is a chip the window draws', () => {
  it('over seeded strings of link-shaped fragments', { timeout: 120_000 }, () => {
    const faults: { markdown: string; path: string }[] = [];
    for (const markdown of generated(0x6c696e6b, 800)) {
      const raw = clickedRaw(markdown);
      const chips = raw.map(asOpened);
      for (const path of linkPaths(markdown)) if (!chips.includes(path)) faults.push({ markdown, path });
      // U6b-4c: the same string as a Markdown file at BASE, each chip resolved as the click resolves it there
      const resolved = raw.map(inBase);
      for (const path of fileLinkTargets(markdown, BASE)) if (!resolved.includes(path)) faults.push({ markdown, path: `${path} (in ${BASE})` });
    }
    expect(faults.slice(0, 10).map(({ markdown, path }) => `${JSON.stringify(path)} in ${JSON.stringify(markdown.slice(0, 200))}`)).toEqual([]);
    expect(faults).toHaveLength(0);
  });

  // M1's review, finding 1: strings of whole lines, a table's beside a list item's, a quote's, an indented one's and a
  // code span's that runs from one line to the next, so the class a table in a container belongs to is met often
  it('over seeded lines of tables, containers and code spans', { timeout: 120_000 }, () => {
    const seed = 0x7461626c;
    const count = 600;
    const LINES = [
      '- T', '1. T', '> p', '> p `x', '> - T', 'T', 'T | u', '| a | b |', '  | a | b |', ':---', '  :---', '-|-', '|---|---|', '  |---|---|', '> |---|---|',
      '`a', 'x `y', '[r](/secret)`', '[r](/secret) `', '| [r](/secret) | x |', '| x | y | [r](/secret) |', '  [r](/secret)', '> [r](/secret)', '- [r](/secret)', '',
      // lines whose interrupting a paragraph the two readings may judge apart: an ordered item that does not start at
      // one, an item with nothing after its marker, indented code, a setext underline and a thematic break
      // (no line indented four columns: after a table, or under an empty list item, the window reads such a line as code
      // or as the item's content where this scanner does not; M1's report lists the two, a structural fix's to close)
      '2. [r](/secret) `', '2) [r](/secret)`', '2. x `y', '1.', '1. ', '-', '*', '+', '- ', '---', '===', '***', '- - -',
      '  2. [r](/secret) `', '  - x `y', '   2) x', '1. x `y', '3) [r](/secret)', '* [r](/secret)', '10. x',
      // M1's re-review: block starts after a marker the rule cannot place
      '# [r](/secret)', '2. # [r](/secret) `', '  2.\t# [r](/secret) `', '>   2. # [r](/secret) `', '2. ```', '  2.\t```', '```', '> - a', '>', '>   x `y',
    ];
    const random = mulberry32(seed);
    const faults: string[] = [];
    for (let k = 0; k < count; k += 1) {
      const markdown = Array.from({ length: 2 + Math.floor(random() * 6) }, () => LINES[Math.floor(random() * LINES.length)]!).join('\n');
      const raw = clickedRaw(markdown);
      const chips = raw.map(asOpened);
      for (const path of linkPaths(markdown)) if (!chips.includes(path)) faults.push(`${JSON.stringify(path)} in ${JSON.stringify(markdown)}`);
      const resolved = raw.map(inBase);
      for (const path of fileLinkTargets(markdown, BASE)) if (!resolved.includes(path)) faults.push(`${JSON.stringify(path)} (in ${BASE}) in ${JSON.stringify(markdown)}`);
    }
    expect(faults.slice(0, 10)).toEqual([]);
  });
});
