// Comments on lines in Review (UX wave U5b, M5; the execution document's §B and §G, and M5's proof): the library's add
// button on a line of either side opens the card under that line with "Send to main" ticked; several comments go as one
// message whose comments quote their lines; every other unsent comment is a row under its line; a file under an open card
// holds still and says so; a comment the surface cannot place is a row under the toolbar. The tool runs over C8a's host
// with a fake main; happy-dom lays nothing out, so the library's table wrappers are given a width (it draws a widget or
// an extend row only then) and the stack's measures are stubbed where a case reads them.
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { commentInPlace /* ticket 733a */, commentsMessage, type MessageComment } from '@shared/anchor/message';
import type { GitDiffFile, GitStatus } from '@shared/ipc/schema/git';
import { record, status, T0 } from '../../../../../../test/support/builders';
import { TEST_MACHINE } from '../../../../../../test/support/machine';
import { connectPanelEvents } from '../../../ipc/events';
import { panelHost, registerPanelTool } from '../../../panel/host';
import { openComment } from '../../../side/register';
import { passKey, resetPlaceNotes, useCommentCard } from '../../../side/card/store';
import { useMachines } from '../../../stores/machines';
import { useTranscriptStore, type TurnId } from '../../../transcript';
import { builder, uuid } from '../../../transcript/model/test-events';
import { rowsOf } from '../../../transcript/model/derive';
import { applyEvents, createState } from '../../../transcript/model/reduce';
import { renderRow, rowOf, spyActions } from '../../../transcript/view/rows/test-support';
import { useSessions } from '../../../stores/sessions';
import { fail, answeredAt, installFakeMain, ok } from '../../../test-support/code';
import { A, resetPanelStores, TestHost } from '../../../test-support/panel';
import { commitLineAnchor, registerCommentComposer } from '../anchor/anchor';
import { useViewer } from '../viewer/viewer-store';
import { DiffTab, resetDiffTabs } from './DiffTab';
import { installResizeObserver } from '../../../test-support/resize';
import { reviewLayout, SPLIT_MIN_WIDTH } from './measure';
import { REVIEW_SCOPE_BYTES_CAP } from './review-model';
import { useReview } from './review-store';
import { useBranchReads } from './branch-read';
import { reviewTool } from './ReviewTool';

// Observe the Review → ordinary draft boundary, independent of a mounted composer.
const addLineToChat = vi.hoisted(() => vi.fn<typeof import('../add-line-to-chat').addLineToChat>(() => true));
vi.mock('../add-line-to-chat', () => ({ addLineToChat }));

// The highlighter would load shiki's grammars; the diff paints plain until it is ready, which here is never.
vi.mock('@git-diff-view/shiki', () => ({ getDiffViewHighlighter: () => new Promise(() => {}) }));
// The library measures text on a canvas, which happy-dom does not draw.
HTMLCanvasElement.prototype.getContext = (() => ({ font: '', measureText: (text: string) => ({ width: text.length * 7 }) })) as never;

// Two files of an invented change. In `src/report.ts` line 12 was `return value;` (old side) and is
// `return quoted(value);` (new side); `src/other.ts` gains line 2.
const REPORT = (lead: string[] = []) =>
  [
    'diff --git a/src/report.ts b/src/report.ts',
    'index 1..2 100644',
    '--- a/src/report.ts',
    '+++ b/src/report.ts',
    `@@ -10,5 +10,${5 + lead.length} @@`,
    ...lead.map((line) => `+${line}`),
    ' function cell(value) {',
    " if (value === '') return value;",
    '-return value;',
    '+return quoted(value);',
    ' }',
    ' const end = 1;',
    '',
  ].join('\n');
const OTHER = (added = 'export const b = 2;') => ['diff --git a/src/other.ts b/src/other.ts', 'index 3..4 100644', '--- a/src/other.ts', '+++ b/src/other.ts', '@@ -1,2 +1,3 @@', ' export const a = 1;', `+${added}`, ' export const c = 3;', ''].join('\n');
// The agent's next write: two lines above the commented one, which moves its new line from 12 to 14.
const MOVED = REPORT(['// one', '// two']);
const FILES = (lead = 0): GitDiffFile[] => [
  { path: 'src/report.ts', oldPath: null, insertions: 1 + lead, deletions: 1, binary: false },
  { path: 'src/other.ts', oldPath: null, insertions: 1, deletions: 0, binary: false },
];

const STATUS: GitStatus = {
  repoRoot: '/repo',
  gitDir: '/repo/.git',
  commonDir: '/repo/.git',
  isWorktree: false,
  branch: 'main',
  head: '0123456789abcdef',
  upstream: null,
  remoteUrl: null,
  ahead: 0,
  behind: 0,
  dirty: true,
  files: [
    { path: 'src/report.ts', oldPath: null, index: '.', worktree: 'M', untracked: false },
    { path: 'src/other.ts', oldPath: null, index: '.', worktree: 'M', untracked: false },
  ],
  stashCount: 0,
  checkedAt: '2026-09-29T10:00:00.000Z',
};

const PAST_THE_CAP = ' '.repeat(REVIEW_SCOPE_BYTES_CAP); // what makes a scope's patch too large to keep
const BUILT = [{ type: 'text', text: 'the built message' }];
const SENT = { messageUuid: null, disposition: 'sent', queueId: 'q0' };

function commentsMain() {
  const state = {
    patch: REPORT() + OTHER(),
    pastCap: false, // the scope's patch past REVIEW_SCOPE_BYTES_CAP: its files folded, each read on its own
    perFile: { 'src/report.ts': REPORT(), 'src/other.ts': OTHER() } as Record<string, string>, // a file's own read
    failing: new Set<string>(), // files whose own read fails
    files: FILES(),
    status: STATUS as GitStatus | null, // null: git.watch fails (outside Git, or a failed watch)
    staged: null as null | { patch: string; files: GitDiffFile[] }, // the Staged scope's read; null, Uncommitted's
  };
  const main = installFakeMain((name, input) => {
    switch (name) {
      case 'git.watch':
        return state.status ? ok(answeredAt(state.status, input)) : fail('fatal: not a git repository');
      case 'git.diff':
        if (typeof input.path === 'string') return state.failing.has(input.path) ? fail('the disk is busy') : ok({ patch: state.perFile[input.path] ?? '', files: state.files.filter((file) => file.path === input.path) });
        if (state.pastCap) return ok({ patch: state.patch + PAST_THE_CAP, files: state.files });
        return ok(input.scope === 'staged' && state.staged ? state.staged : { patch: state.patch, files: state.files });
      case 'git.worktree.branch':
        return ok({ repoRoot: '/repo', branch: 'main', head: STATUS.head, checkedOutAt: '/repo', base: 'main', ahead: 0, merged: true });
      case 'layout.get':
        return ok({ value: null });
      case 'fs.workflows':
        return ok({ runs: [] });
      case 'session.queue.list':
        return ok({ entries: [], paused: false });
      case 'session.intent.get':
        return ok(null);
      case 'git.changesSince': // UX wave U5b-2: the reads, asked only where the machine serves them
        return ok({ patch: state.patch, files: state.files, untracked: [] });
      case 'git.branchCommits':
        return ok({ base: { ref: 'origin/main', mergeBase: STATUS.head.padEnd(40, '0') }, upstream: null, commits: [], counts: { all: 0, notPushed: 0, pushed: 0 }, behind: 0 });
      case 'git.commitDiff':
        return ok({ commit: { sha: input.commit, shortSha: String(input.commit).slice(0, 7), author: 'Ada', authoredAt: '2026-11-14T10:00:00.000Z', subject: 'Quote the cells', parents: ['0000000000000000000000000000000000000001'] }, onHead: true, patch: input.patch === false ? '' : state.patch, files: input.patch === false ? [] : state.files });
      case 'side.comment.content':
        return ok({ content: BUILT });
      case 'session.send':
        return ok(SENT);
      default:
        return ok();
    }
  });
  return { ...main, state };
}

let main: ReturnType<typeof commentsMain>;
const KEY = passKey('review', A, A);
const pass = () => useCommentCard.getState().passes.get(KEY) ?? null;

const sectionOf = (path: string) => document.querySelector<HTMLElement>(`[data-review-file="${path}"]`);
const bodyOf = (path: string) => sectionOf(path)?.querySelector<HTMLElement>('[data-review-body]') ?? null;
// The line's row, by its number on a side (unified: its gutter's `data-line-<side>-num`; split: its side's table).
function lineRow(path: string, side: 'old' | 'new', line: number): HTMLElement | null {
  const cells = [...(bodyOf(path)?.querySelectorAll<HTMLElement>(`[data-line-${side}-num="${line}"], [data-side="${side}"] [data-line-num="${line}"]`) ?? [])];
  return cells.map((cell) => cell.closest<HTMLElement>('tr')).find((tr) => tr !== null && tr.dataset.state !== 'widget' && tr.dataset.state !== 'extend') ?? null;
}
// The add button the library draws on a line, pressed as the library listens for it (a mouse press).
function addOn(path: string, side: 'old' | 'new', line: number): void {
  const button = lineRow(path, side, line)?.querySelector<HTMLButtonElement>(`[data-add-widget="${side}"] button`);
  expect(button, `the add button on ${path} ${side} ${line}`).toBeTruthy();
  fireEvent.mouseDown(button!);
}
const card = () => document.querySelector<HTMLElement>('[data-comment-card]');
const cardRow = () => document.querySelector<HTMLElement>('[data-review-card-row]');
const field = () => within(card()!).getByRole('textbox', { name: 'Comment' }) as HTMLTextAreaElement;
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const sendButton = () => within(card()!).getByRole('button', { name: /^(Send|Sending…)/ }) as HTMLButtonElement;
const leave = () => fireEvent.keyDown(field(), { key: 'Escape' }); // a draft is kept: the card goes, its comment stays
const chip = () => document.querySelector<HTMLElement>('[data-review-toolbar] [data-unsent-chip]');
const surfaceChip = () => document.querySelector<HTMLElement>('[data-review] [data-unsent-chip]'); // in the toolbar or where it stands
const lineLeft = () => document.querySelector<HTMLElement>('[data-review-unplaced]'); // the row under the toolbar
const unplacedRows = () => [...document.querySelectorAll<HTMLElement>('[data-review-unplaced-comment]')];
const unplacedEdit = (index: number) => unplacedRows()[index].querySelector<HTMLButtonElement>('[data-review-unplaced-edit]')!;
const unplacedWords = () => [...document.querySelectorAll<HTMLElement>('[data-review-unplaced-words]')];
const stackElement = () => document.querySelector<HTMLElement>('[data-review-stack]');
// Other's line 2 rewritten: a comment on it is on a line no longer in the diff.
const OTHER_GONE = () => OTHER('export const total = 2;');
// Report's line 12, on both its sides, and line 11 rewritten.
const REPORT_GONE = () => REPORT().replace('+return quoted(value);', '+return escaped(value);').replace('-return value;', '-return value ;').replace(" if (value === '') return value;", ' if (value === null) return value;');
const scopeChip = (id: string) => document.querySelector<HTMLButtonElement>(`[data-chip="${id}"]`);
const unsentRows = (path?: string) => [...((path ? bodyOf(path) : document)?.querySelectorAll<HTMLElement>('[data-review-unsent-comment]') ?? [])];
const changedLine = (path: string) => sectionOf(path)?.querySelector<HTMLElement>('[data-review-file-changed]') ?? null;
const openReview = () => act(() => void panelHost.addTool('review', { appSessionId: A }));

// Turns of the event loop (the fake main's answers, the lazy chunk, the library's rows), not a time budget.
async function painted(check: () => boolean): Promise<void> {
  for (let turn = 0; turn < 60 && !check(); turn++) await act(() => new Promise<void>((resolve) => setImmediate(resolve)));
  expect(check()).toBe(true);
}
const drawn = (path: string) => painted(() => (bodyOf(path)?.querySelector('table') ?? null) !== null);
// The scope read again after git.changed (250 ms on).
async function reread(patch: string, files: GitDiffFile[]) {
  const before = main.callsOf('git.diff').length;
  main.state.patch = patch;
  main.state.files = files;
  act(() => main.emit('git.changed', { repoRoot: '/repo', status: STATUS, reason: 'worktree' }));
  await waitFor(() => expect(main.callsOf('git.diff').length).toBeGreaterThan(before));
}

// Two comments, other.ts's line 2 first (the older) and report.ts's line 12, each left as a draft.
async function twoComments() {
  addOn('src/other.ts', 'new', 2);
  await painted(() => card() !== null);
  type('Name it for what it counts.');
  leave();
  await painted(() => card() === null);
  addOn('src/report.ts', 'new', 12);
  await painted(() => card() !== null);
  type('Quote only where a comma is.');
  leave();
  await painted(() => card() === null && chip() !== null);
}

async function mountReview() {
  openReview();
  render(<TestHost />);
  await drawn('src/report.ts');
  await drawn('src/other.ts');
}

// The library draws a widget or an extend row only where its table's wrapper has a width.
const WRAPPERS = '.unified-diff-table-wrapper, .old-diff-table-wrapper, .new-diff-table-wrapper';


// Ticket 733a (docs/doperpowers/plans/2026-11-17-ticket-733a-composed-forms.md, Design 3): a quoted line stands inside a
// pasted segment; a comment's words read in place are what they were before
const wordsInPlace = (input: unknown) => {
  const { comments } = input as { comments: { text: string }[] };
  for (const comment of comments) if (comment.text.includes('`')) expect(comment.text).toMatch(/^(Before the change:\n)?\n\n<pasted_content id="[0-9a-f]{4}">\n/);
  return { ...(input as object), comments: comments.map((comment) => ({ ...comment, text: commentInPlace(comment.text).text })) };
};

describe('comments on lines in Review', () => {
  const offs: (() => void)[] = [];
  beforeAll(async () => {
    await import('./FileBody');
  });
  beforeEach(() => {
    resetPanelStores();
    useReview.getState().reset();
    resetDiffTabs();
    useViewer.getState().reset();
    resetPlaceNotes();
    useCommentCard.setState({ open: null });
    addLineToChat.mockClear();
    main = commentsMain();
    useSessions.setState((s) => ({
      records: new Map(s.records).set(A, record(A, { directory: '/repo', title: { text: 'Berth import', source: 'user' } })),
      engine: new Map(s.engine).set(A, status(A, { process: 'ready' } as never)),
    }));
    offs.push(connectPanelEvents(), registerPanelTool(reviewTool), registerCommentComposer(openComment));
    const rect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      return this.matches(WRAPPERS) ? ({ x: 0, y: 0, top: 0, left: 0, right: 720, bottom: 400, width: 720, height: 400, toJSON: () => ({}) } as DOMRect) : rect.call(this);
    });
  });
  afterEach(() => {
    cleanup();
    offs.splice(0).forEach((off) => off());
    useCommentCard.setState({ open: null });
    resetPlaceNotes();
    useBranchReads.getState().reset(); // UX wave U5b-2: a case that serves the reads holds the branch read
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  // The ordinary comment scenarios below run without a roster, using git.diff.
  function serveGitReads() {
    const before = useMachines.getState();
    offs.push(() => useMachines.setState(before));
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: T0, generation: 0, capabilities: ['rl2.git-reads'] }]));
  }

  function renameReport() {
    main.state.files = [{ ...FILES()[0], oldPath: 'src/plain.ts' }];
    main.state.patch = REPORT().replaceAll('a/src/report.ts', 'a/src/plain.ts').replace('index 1..2 100644', 'rename from src/plain.ts\nrename to src/report.ts');
  }

  it('adds either side of a renamed file in a commit to the draft without opening a comment or sending', async () => {
    serveGitReads();
    const commit = 'abcdef0123456789abcdef0123456789abcdef01';
    renameReport();
    render(<DiffTab tab={{ id: `diff:${A}:commit:${commit}`, kind: 'diff', appSessionId: A, ref: `commit:${commit}`, pinned: false }} />);
    await drawn('src/report.ts');
    const body = bodyOf('src/report.ts')!;
    for (const side of ['old', 'new'] as const) {
      fireEvent.mouseMove(body.querySelector(`[data-line-${side}-num="12"]`)!);
      fireEvent.click(within(body).getByRole('button', { name: 'Add to chat' }));
    }
    expect(addLineToChat.mock.calls).toEqual([
      [A, { path: 'src/plain.ts', from: 12, side: 'old', scope: `Commit ${commit}`, quote: 'return value;' }],
      [A, { path: 'src/report.ts', from: 12, side: 'new', scope: `Commit ${commit}`, quote: 'return quoted(value);' }],
    ]);
    expect(pass()).toBeNull();
    expect(main.callsOf('session.send')).toEqual([]);
  });

  it('names the checkout and renamed side of context lines in This branch even from a subdirectory', async () => {
    serveGitReads();
    renameReport();
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/repo/subdir' })) }));
    render(<DiffTab tab={{ id: `diff:${A}:branch`, kind: 'diff', appSessionId: A, ref: 'branch', pinned: false }} />);
    await drawn('src/report.ts');
    const body = bodyOf('src/report.ts')!;
    for (const side of ['old', 'new'] as const) {
      fireEvent.mouseMove(body.querySelector(`[data-line-${side}-num="10"]`)!);
      fireEvent.click(within(body).getByRole('button', { name: 'Add to chat' }));
    }
    expect(addLineToChat.mock.calls).toEqual([
      [A, { path: '/repo/src/plain.ts', from: 10, side: 'old', scope: 'This branch since origin/main', quote: 'function cell(value) {' }],
      [A, { path: '/repo/src/report.ts', from: 10, side: 'new', scope: 'This branch since origin/main', quote: 'function cell(value) {' }],
    ]);
  });

  it.each([false, true])('lets the keyboard and pointer pick either side in Split, with a single Add to chat stop per block (wrap: %s)', async (wrap) => {
    useViewer.getState().setWrap(wrap);
    const user = userEvent.setup();
    await mountReview();
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Split' }));
    const body = bodyOf('src/report.ts')!;
    await painted(() => body.querySelector('.split-diff-view [data-line-num="12"]') !== null);
    const action = within(body).getByRole('button', { name: 'Add to chat' });
    act(() => sectionOf('src/report.ts')!.querySelector<HTMLButtonElement>('[data-open-file]')!.focus());
    await user.tab();
    expect(document.activeElement).toBe(action);
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowLeft}{Enter}');
    expect(addLineToChat).toHaveBeenLastCalledWith(A, { path: '/repo/src/report.ts', from: 12, side: 'old', scope: 'Uncommitted', quote: 'return value;' });
    await user.keyboard('{ArrowRight}{Enter}');
    expect(addLineToChat).toHaveBeenLastCalledWith(A, { path: '/repo/src/report.ts', from: 12, side: 'new', scope: 'Uncommitted', quote: 'return quoted(value);' });
    act(() => action.blur());
    for (const side of ['old', 'new'] as const) {
      const row = lineRow('src/report.ts', side, 12)!;
      fireEvent.mouseMove(row.querySelector(`.diff-line-${side}-content`)!);
      fireEvent.click(action);
      expect(addLineToChat).toHaveBeenLastCalledWith(A, expect.objectContaining({ side, from: 12 }));
    }
    expect(addLineToChat).toHaveBeenCalledTimes(4);
  });

  it('keeps the focused Add to chat line and navigates the new rows when a narrower panel turns Split to Unified', async () => {
    const user = userEvent.setup();
    const { resize } = installResizeObserver();
    let width = 720;
    vi.spyOn(reviewLayout, 'width').mockImplementation((element) => (element.matches('[data-review]') ? width : 0));
    await mountReview();
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Split' }));
    const body = bodyOf('src/report.ts')!;
    await painted(() => body.querySelector('tr[data-side="old"] [data-line-num="12"]') !== null);
    const action = within(body).getByRole('button', { name: 'Add to chat' });
    act(() => action.focus());
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowLeft}');

    width = SPLIT_MIN_WIDTH - 1;
    resize(document.querySelector('[data-review]')!, { width, height: 600 });
    await painted(() => body.querySelector('[data-line-old-num="12"]') !== null);
    expect(document.activeElement).toBe(action);
    await user.keyboard('{Enter}{ArrowDown}{Enter}');
    // In Unified the addition follows the deletion; Split pairs them on one row.
    expect(addLineToChat.mock.calls).toEqual([
      [A, expect.objectContaining({ side: 'old', from: 12, quote: 'return value;' })],
      [A, expect.objectContaining({ side: 'new', from: 12 })],
    ]);
  });

  it('retires a keyboard target when the diff is replaced, even if the new line has the same number', async () => {
    await mountReview();
    const body = bodyOf('src/report.ts')!;
    const action = within(body).getByRole('button', { name: 'Add to chat' });
    act(() => action.focus());
    await reread(REPORT_GONE() + OTHER(), FILES());
    await painted(() => body.textContent?.includes('escaped(value)') ?? false);
    expect(document.activeElement).not.toBe(action);
    expect(addLineToChat).not.toHaveBeenCalled();
    fireEvent.mouseMove(body.querySelector('[data-line-new-num="12"]')!);
    fireEvent.click(within(body).getByRole('button', { name: 'Add to chat' }));
    expect(addLineToChat).toHaveBeenCalledWith(A, { path: '/repo/src/report.ts', from: 12, side: 'new', scope: 'Uncommitted', quote: 'return escaped(value);' });
  });

  // The gate's Mac run (side scene 13): once a press's handlers have run, the browser moves the keyboard to the button
  // pressed, unless the press is prevented; the library opens the card on the press, and the card with nothing typed is
  // discarded when the keyboard leaves it. The press on the add button leaves the keyboard in the card it opened.
  it('keeps the card a press on the add button opened, its field holding the keyboard after the press', async () => {
    await mountReview();
    const button = lineRow('src/report.ts', 'new', 12)!.querySelector<HTMLButtonElement>('[data-add-widget="new"] button')!;
    const press = createEvent.mouseDown(button);
    fireEvent(button, press);
    await painted(() => card() !== null && document.activeElement === field());
    if (!press.defaultPrevented) act(() => button.focus()); // the press's default action, as a browser takes it
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(card(), 'the card stays open').not.toBeNull();
    expect(document.activeElement, 'the keyboard in its field').toBe(field());
    expect(pass()!.comments.map((comment) => comment.anchor.label)).toEqual(['report.ts:12']);
  });

  it('sends two comments as one message (“Send 2 comments”), each with its quoted line, the removed one under “Before the change:”', async () => {
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    addOn('src/report.ts', 'old', 12);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'old:12');
    type('Why was the plain return dropped?');
    expect(sendButton().textContent).toBe('Send 2 comments');
    fireEvent.click(sendButton());
    await waitFor(() => expect(main.callsOf('session.send')).toHaveLength(1));
    expect(main.callsOf('side.comment.content').map(wordsInPlace)).toEqual([
      {
        comments: [
          { anchor: { kind: 'file-line', locator: '/repo/src/other.ts#L2', label: 'other.ts:2', path: '/repo/src/other.ts', line: 2 }, text: '`export const b = 2;`\nName it for what it counts.', screenshot: null },
          { anchor: { kind: 'file-line', locator: '/repo/src/report.ts#L12', label: 'report.ts:12', path: '/repo/src/report.ts', line: 12, side: 'old' }, text: 'Before the change:\n`return value;`\nWhy was the plain return dropped?', screenshot: null },
        ],
      },
    ]);
    await painted(() => pass() === null && card() === null);
    expect(document.querySelector('[data-review-toolbar] [data-sent-note]')?.textContent).toBe('Sent to Berth import');
  });

  it('draws every other unsent comment as a row under its line: its words, a click that edits it, Remove; with the card closed the toolbar’s chip opens the card on the newest', async () => {
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    addOn('src/report.ts', 'new', 12);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:12');
    type('Quote only where a comma is.');
    await painted(() => unsentRows('src/other.ts').length === 1);
    const [row] = unsentRows('src/other.ts');
    expect(lineRow('src/other.ts', 'new', 2)!.nextElementSibling?.contains(row)).toBe(true);
    expect(row.textContent).toBe('Name it for what it counts.');
    expect(card()!.querySelector('[data-pass-comments]')).toBeNull(); // the rows are the pass's list (D5)

    leave();
    await painted(() => card() === null && unsentRows().length === 2);
    expect(chip()?.textContent).toBe('2 unsent comments');
    fireEvent.click(chip()!);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:12');
    expect(field().value).toBe('Quote only where a comma is.');

    fireEvent.click(within(unsentRows('src/other.ts')[0]).getByText('Name it for what it counts.'));
    await painted(() => bodyOf('src/other.ts')?.contains(card()) ?? false);
    expect(field().value).toBe('Name it for what it counts.');
    expect(unsentRows('src/report.ts').map((each) => each.textContent)).toEqual(['Quote only where a comma is.']);
    fireEvent.click(within(unsentRows('src/report.ts')[0]).getByRole('button', { name: 'Remove comment' }));
    await painted(() => unsentRows().length === 0);
    expect(pass()!.comments.map((c) => c.text)).toEqual(['Name it for what it counts.']);
  });

  it('leaves the card’s node in place when a re-read changes another file (the file’s diff object is the same)', async () => {
    await mountReview();
    addOn('src/report.ts', 'new', 12);
    await painted(() => card() !== null);
    type('Quote only where a comma is.');
    const node = card();
    const text = field();
    await reread(REPORT() + OTHER('export const b = 20;'), FILES());
    await painted(() => bodyOf('src/other.ts')?.textContent?.includes('b = 20') ?? false);
    expect(card()).toBe(node);
    expect(field()).toBe(text);
    expect(changedLine('src/report.ts')).toBeNull();
  });

  it('holds a file under an open card when the agent changes it, saying “This file changed · Refresh”; Refresh draws the card again at the line’s new number with the store’s draft', async () => {
    await mountReview();
    addOn('src/report.ts', 'new', 12);
    await painted(() => card() !== null);
    type('Quote only where a comma is.');
    await reread(MOVED + OTHER(), FILES(2));
    await painted(() => changedLine('src/report.ts') !== null);
    expect(changedLine('src/report.ts')!.textContent).toBe('This file changed·Refresh');
    expect(bodyOf('src/report.ts')!.textContent).not.toContain('// one'); // the drawn hunks hold
    expect(cardRow()?.dataset.reviewCardRow).toBe('new:12');

    fireEvent.click(within(changedLine('src/report.ts')!).getByRole('button', { name: 'Refresh' }));
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:14' && card() !== null);
    expect(bodyOf('src/report.ts')!.textContent).toContain('// one');
    expect(lineRow('src/report.ts', 'new', 14)!.nextElementSibling?.contains(card())).toBe(true);
    expect(field().value).toBe('Quote only where a comma is.');
    expect(document.activeElement).toBe(field());
    expect(changedLine('src/report.ts')).toBeNull();
  });

  it('opens from the chip a comment whose line left the diff in a row under the toolbar, where it is edited, removed and sent', async () => {
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    leave();
    await reread(REPORT() + OTHER_GONE(), FILES());
    await painted(() => (bodyOf('src/other.ts')?.textContent?.includes('total') ?? false) && chip() !== null);
    fireEvent.click(chip()!);
    await painted(() => lineLeft()?.contains(card()) ?? false);
    type('Name it for what it adds up to.');
    expect(pass()!.comments.map((c) => c.text)).toEqual(['Name it for what it adds up to.']);
    fireEvent.click(within(card()!).getByRole('button', { name: 'Close' })); // the card's Close drops the comment
    await painted(() => card() === null && pass() === null);
    expect(lineLeft()).toBeNull();

    addOn('src/report.ts', 'new', 12);
    await painted(() => card() !== null);
    type('Quote only where a comma is.');
    leave();
    await reread(REPORT().replace('+return quoted(value);', '+return escaped(value);') + OTHER_GONE(), FILES());
    await painted(() => (bodyOf('src/report.ts')?.textContent?.includes('escaped') ?? false) && chip() !== null);
    fireEvent.click(chip()!);
    await painted(() => lineLeft()?.contains(card()) ?? false);
    fireEvent.click(sendButton());
    await waitFor(() => expect(main.callsOf('session.send')).toHaveLength(1));
    expect(main.callsOf('side.comment.content').map(wordsInPlace)).toEqual([
      { comments: [{ anchor: { kind: 'file-line', locator: '/repo/src/report.ts#L12', label: 'report.ts:12', path: '/repo/src/report.ts', line: 12 }, text: '`return quoted(value);`\nQuote only where a comma is.', screenshot: null }] },
    ]);
    await painted(() => card() === null && pass() === null && lineLeft() === null);
  });

  it('returns the keyboard on Escape to the stack from a card under a line, and to its row from a card opened in the row under the toolbar', async () => {
    const user = userEvent.setup();
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    field().focus();
    await user.keyboard('{Escape}');
    await painted(() => card() === null);
    expect(document.activeElement).toBe(stackElement());
    expect(stackElement()!.tabIndex).toBe(-1); // focusable for the keyboard's return, and no new tab stop

    await reread(REPORT() + OTHER_GONE(), FILES());
    await painted(() => (bodyOf('src/other.ts')?.textContent?.includes('total') ?? false) && chip() !== null);
    fireEvent.click(chip()!);
    await painted(() => lineLeft()?.contains(card()) ?? false);
    field().focus();
    await user.keyboard('{Escape}');
    await painted(() => card() === null && unplacedRows().length === 1 && document.activeElement === unplacedEdit(0));
    expect(document.activeElement).toBe(unplacedEdit(0)); // its row, not the scroller
  });

  it('reaches an older comment whose line left the diff while the newest is placeable: the chip opens the newest under its line, the row the older one', async () => {
    await mountReview();
    await twoComments(); // other's is the older
    await reread(REPORT() + OTHER_GONE(), FILES());
    await painted(() => unplacedRows().length === 1 && chip() !== null);
    fireEvent.click(chip()!);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:12' && card() !== null);
    expect(field().value).toBe('Quote only where a comma is.');
    expect(unplacedRows().map((row) => row.textContent)).toEqual(['export const b = 2;Name it for what it counts.']); // drawn with a card open elsewhere
    fireEvent.click(unplacedEdit(0));
    await painted(() => (lineLeft()?.contains(card()) ?? false) && field().value === 'Name it for what it counts.');
    await painted(() => unsentRows('src/report.ts').length === 1); // the newest, under its line again
    expect(unsentRows('src/report.ts').map((row) => row.textContent)).toEqual(['Quote only where a comma is.']);
  });

  it('says which comments’ lines left the diff and which comments’ files it does not hold, each sentence over its own', async () => {
    main.state.status = { ...STATUS, files: STATUS.files.map((file) => (file.path === 'src/report.ts' ? { ...file, index: 'M' as const } : file)) };
    main.state.staged = { patch: REPORT_GONE(), files: [FILES()[0]] }; // Staged: report.ts alone, its line 12 rewritten
    offs.push(useReview.getState().hold({ machine: TEST_MACHINE, directory: '/repo', scope: 'staged', read: 'git.diff', against: null }));
    await mountReview();
    await twoComments();
    await painted(() => scopeChip('staged') !== null && !scopeChip('staged')!.disabled);
    fireEvent.click(scopeChip('staged')!);
    await painted(() => unplacedRows().length === 2);
    const order = [...lineLeft()!.querySelectorAll<HTMLElement>('[data-review-unplaced-words], [data-review-unplaced-comment]')].map((each) => each.dataset.reviewUnplacedWords ?? each.textContent);
    expect(order).toEqual(['line-left', 'return quoted(value);Quote only where a comma is.', 'not-in-diff', 'export const b = 2;Name it for what it counts.']);
    expect(unplacedWords().map((words) => words.textContent)).toEqual(['The line this comment was on is no longer in this diff.', 'The file this comment is on is not in this diff.']);
  });

  it('opens from the chip a comment in a folded file of a scope past the cap under its line: the file unfolded and read, its words edited there', async () => {
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    leave();
    await painted(() => card() === null && chip() !== null);
    main.state.pastCap = true;
    await reread(REPORT() + OTHER(), FILES()); // past the cap: every file folded, read on its own
    await painted(() => sectionOf('src/other.ts')?.hasAttribute('data-folded') ?? false);
    expect(lineLeft()).toBeNull(); // not read yet is not unplaceable
    fireEvent.click(chip()!);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:2' && card() !== null);
    expect(bodyOf('src/other.ts')!.contains(card())).toBe(true);
    expect(sectionOf('src/other.ts')!.hasAttribute('data-folded')).toBe(false);
    expect(main.callsOf('git.diff')).toContainEqual(expect.objectContaining({ path: 'src/other.ts' }));
    expect(field().value).toBe('Name it for what it counts.');
    type('Name it for the total.');
    expect(pass()!.comments.map((c) => c.text)).toEqual(['Name it for the total.']);
  });

  it("lists a comment whose file’s own read failed under “This file's diff is not shown here.”, edits it there, and puts it back under its line when Retry succeeds", async () => {
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    leave();
    await painted(() => card() === null && chip() !== null);
    main.state.failing.add('src/other.ts');
    main.state.pastCap = true;
    await reread(REPORT() + OTHER(), FILES());
    await painted(() => sectionOf('src/other.ts')?.hasAttribute('data-folded') ?? false);
    fireEvent.click(sectionOf('src/other.ts')!.querySelector('[data-review-fold]')!);
    await painted(() => unplacedRows().length === 1);
    expect(unplacedWords().map((words) => words.textContent)).toEqual(["This file's diff is not shown here."]);
    fireEvent.click(unplacedEdit(0));
    await painted(() => (lineLeft()?.contains(card()) ?? false) && field().value === 'Name it for what it counts.');
    type('Name it for the total.');
    leave();
    await painted(() => card() === null && unplacedRows().length === 1);

    main.state.failing.clear();
    fireEvent.click(within(sectionOf('src/other.ts')!).getByRole('button', { name: 'Retry' }));
    await painted(() => lineLeft() === null && unsentRows('src/other.ts').length === 1);
    expect(lineRow('src/other.ts', 'new', 2)!.nextElementSibling?.contains(unsentRows('src/other.ts')[0])).toBe(true);
    expect(unsentRows('src/other.ts')[0].textContent).toBe('Name it for the total.');
  });

  it("lists a comment on a file grown too large to draw under “This file's diff is not shown here.”, and opens its card there", async () => {
    await mountReview();
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    leave();
    await painted(() => card() === null && chip() !== null);
    const huge = ['diff --git a/src/other.ts b/src/other.ts', 'index 3..4 100644', '--- a/src/other.ts', '+++ b/src/other.ts', '@@ -1,2 +1,2003 @@', ' export const a = 1;', '+export const b = 2;', ...Array.from({ length: 2000 }, (_, i) => `+export const n${i} = ${i};`), ' export const c = 3;', ''].join('\n');
    await reread(REPORT() + huge, [FILES()[0], { path: 'src/other.ts', oldPath: null, insertions: 2001, deletions: 0, binary: false }]);
    await painted(() => sectionOf('src/other.ts')?.querySelector('[data-review-too-large]') != null && unplacedRows().length === 1);
    expect(unplacedWords().map((words) => words.textContent)).toEqual(["This file's diff is not shown here."]);
    expect(unplacedRows()[0].textContent).toBe('export const b = 2;Name it for what it counts.');
    fireEvent.click(unplacedEdit(0));
    await painted(() => (lineLeft()?.contains(card()) ?? false) && field().value === 'Name it for what it counts.');
  });

  it('keeps the card’s host while the scope has no files: the open card stands where the toolbar stands, under the line that says its line left, and goes back under its line when the file returns; a draft left there is the chip’s', async () => {
    await mountReview();
    addOn('src/report.ts', 'new', 12);
    await painted(() => card() !== null);
    type('Quote only where a comma is.');
    await reread('', []); // the agent reverts everything
    await painted(() => document.querySelector('[data-review-empty]') !== null && (lineLeft()?.contains(card()) ?? false));
    expect(lineLeft()!.textContent).toContain('The file this comment is on is not in this diff.');
    expect(field().value).toBe('Quote only where a comma is.');

    await reread(REPORT() + OTHER(), FILES());
    await drawn('src/report.ts');
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:12' && card() !== null);
    expect(lineLeft()).toBeNull();
    expect(field().value).toBe('Quote only where a comma is.');

    await reread('', []);
    await painted(() => lineLeft()?.contains(card()) ?? false);
    leave();
    await painted(() => card() === null && surfaceChip() !== null);
    expect(surfaceChip()!.textContent).toBe('1 unsent comment');
    expect(unplacedRows().map((row) => row.textContent)).toEqual(['return quoted(value);Quote only where a comma is.']); // and its row stands under the toolbar's place
    expect(pass()!.comments.map((c) => c.text)).toEqual(['Quote only where a comma is.']);
  });

  it('draws each scope’s own hunks for a file under an open card: Uncommitted’s hold is let go when Staged, already read, is chosen', async () => {
    main.state.status = { ...STATUS, files: STATUS.files.map((file) => (file.path === 'src/report.ts' ? { ...file, index: 'M' as const } : file)) };
    main.state.staged = { patch: MOVED, files: [FILES(2)[0]] }; // Staged holds the file with two lines more above the commented one
    // Staged read and kept by another surface (a diff tab of it), so choosing it answers at once and the stack stays
    const release = useReview.getState().hold({ machine: TEST_MACHINE, directory: '/repo', scope: 'staged', read: 'git.diff', against: null });
    offs.push(release);
    await mountReview();
    await painted(() => scopeChip('staged') !== null && !scopeChip('staged')!.disabled);
    addOn('src/report.ts', 'new', 12);
    await painted(() => card() !== null);
    type('Quote only where a comma is.');

    fireEvent.click(scopeChip('staged')!);
    expect(document.querySelector('[data-review-stack]')).not.toBeNull(); // answered at once: no wait between the scopes
    await painted(() => bodyOf('src/other.ts') === null && (bodyOf('src/report.ts')?.querySelector('table') ?? null) !== null);
    expect(bodyOf('src/report.ts')!.textContent).toContain('// one'); // Staged's hunks, not Uncommitted's held ones
    expect(changedLine('src/report.ts')).toBeNull();
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:14' && card() !== null);
    expect(field().value).toBe('Quote only where a comma is.');

    fireEvent.click(scopeChip('uncommitted')!);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:12' && card() !== null);
    expect(bodyOf('src/report.ts')!.textContent).not.toContain('// one');
    expect(changedLine('src/report.ts')).toBeNull();
  });

  it('stands an open card whose file is not in the chosen scope under the toolbar, with the keyboard, and back under its line in the scope that has it', async () => {
    main.state.status = { ...STATUS, files: STATUS.files.map((file) => (file.path === 'src/report.ts' ? { ...file, index: 'M' as const } : file)) };
    main.state.staged = { patch: REPORT(), files: [FILES()[0]] }; // Staged has report.ts alone
    offs.push(useReview.getState().hold({ machine: TEST_MACHINE, directory: '/repo', scope: 'staged', read: 'git.diff', against: null }));
    await mountReview();
    await painted(() => scopeChip('staged') !== null && !scopeChip('staged')!.disabled);
    addOn('src/other.ts', 'new', 2);
    await painted(() => card() !== null);
    type('Name it for what it counts.');
    field().focus();
    fireEvent.click(scopeChip('staged')!);
    await painted(() => bodyOf('src/other.ts') === null && (lineLeft()?.contains(card()) ?? false));
    expect(field().value).toBe('Name it for what it counts.');
    expect(document.activeElement).toBe(field());
    fireEvent.click(scopeChip('uncommitted')!);
    await painted(() => cardRow()?.dataset.reviewCardRow === 'new:2' && card() !== null && lineLeft() === null);
    expect(bodyOf('src/other.ts')!.contains(card())).toBe(true);
  });

  // The library makes a new widget store with each mode, so the open card's row has to be opened again in it.
  it('keeps an open card and its words when the diff turns to Split, drawn under the side that holds the line', async () => {
    const user = userEvent.setup();
    await mountReview();
    addOn('src/report.ts', 'new', 12);
    await painted(() => cardRow() !== null);
    type('Quote only where a comma is.');
    await user.click(screen.getByRole('button', { name: 'View' }));
    await user.click(await screen.findByRole('menuitemradio', { name: 'Split' }));
    const body = bodyOf('src/report.ts')!;
    await painted(() => body.querySelector('.split-diff-view') !== null && cardRow() !== null && card() !== null);
    expect(body.querySelector('.new-diff-table-wrapper')!.contains(cardRow())).toBe(true);
    expect(body.querySelector('.old-diff-table-wrapper')!.contains(cardRow())).toBe(false);
    expect(field().value).toBe('Quote only where a comma is.');
  });

  // Last turn: one file edited twice, each edit a block of its own whose new side shows `l9` at line 9.
  describe('on Last turn', () => {
    afterEach(() => {
      for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
      act(() => useCommentCard.setState({ open: null, passes: new Map() }));
    });

    async function lastTurn(file: string) {
      const b = builder();
      b.turn('u1');
      const edit = (id: string, input: Record<string, unknown>, hunk: { oldStart: number; oldLines: number; newStart: number; newLines: number; lines: string[] }) => {
        b.toolUse(id, 'Edit', { file_path: file, ...input }, `m-${id}`, 0);
        b.result(id, 'ok', { structured: { filePath: file, structuredPatch: [hunk], userModified: false } });
      };
      edit('e1', { old_string: 'l8', new_string: 'EIGHT' }, { oldStart: 7, oldLines: 3, newStart: 7, newLines: 3, lines: [' l7', '-l8', '+EIGHT', ' l9'] });
      edit('e2', { old_string: 'l10', new_string: 'TEN' }, { oldStart: 9, oldLines: 3, newStart: 9, newLines: 3, lines: [' l9', '-l10', '+TEN', ' l11'] });
      b.text('m9', 0, 'Done.');
      b.end(['u1']);
      await act(() => useTranscriptStore.getState().attach(A, { subscribe: () => () => {}, snapshot: () => Promise.resolve(b.events) }));
      const divider = useTranscriptStore.getState().rows(A).find((row) => row.kind === 'divider' && row.files?.length);
      if (divider?.kind !== 'divider') throw new Error('no changed-file divider');
      act(() => void panelHost.addTool('review', { appSessionId: A, params: { scope: 'turn', turnId: divider.turnId as TurnId } }));
      render(<TestHost />);
      await painted(() => (bodyOf(file)?.querySelectorAll('[data-review-block] table').length ?? 0) === 2);
      return divider.turnId;
    }

    it('preserves a recorded relative path and distinguishes identical context lines in successive edits', async () => {
      const path = 'two.ts';
      const turnId = await lastTurn(path);
      for (const block of bodyOf(path)!.querySelectorAll<HTMLElement>('[data-review-block]')) {
        fireEvent.mouseMove(block.querySelector('[data-line-new-num="9"]')!);
        fireEvent.click(within(block).getByRole('button', { name: 'Add to chat' }));
      }
      expect(addLineToChat.mock.calls).toEqual([
        [A, { path, from: 9, side: 'new', scope: `Recorded ${turnId}, edit 1`, quote: 'l9' }],
        [A, { path, from: 9, side: 'new', scope: `Recorded ${turnId}, edit 2`, quote: 'l9' }],
      ]);
    });

    // A line's add button in one block, pressed as the library listens for it.
    function addIn(path: string, block: number, line: number): void {
      const cell = bodyOf(path)?.querySelector(`[data-review-block="${block}"] [data-line-new-num="${line}"]`);
      const button = cell?.closest('tr')?.querySelector<HTMLButtonElement>('[data-add-widget="new"] button');
      expect(button, `the add button on ${path} block ${block} line ${line}`).toBeTruthy();
      fireEvent.mouseDown(button!);
    }

    // The branch panel's sixth finding: Last turn names its files absolutely, which needs no repository's root.
    it('takes a comment on a line of Last turn when Git cannot be read: the add button opens the card, and its draft is drawn under its line', async () => {
      main.state.status = null;
      await lastTurn('/scratch/two.ts');
      addIn('/scratch/two.ts', 0, 8);
      await painted(() => card() !== null);
      expect(pass()!.comments.map((c) => [c.anchor, c.quote])).toEqual([[expect.objectContaining({ kind: 'file-line', path: '/scratch/two.ts', line: 8 }), 'EIGHT']]);
      type('Name the eighth line.');
      leave();
      await painted(() => card() === null && unsentRows('/scratch/two.ts').length === 1);
      expect(lineRow('/scratch/two.ts', 'new', 8)!.nextElementSibling?.contains(unsentRows('/scratch/two.ts')[0])).toBe(true);
    });
  });

  // UX wave U5b-2 (M9, S19): comments on two commits' diffs, made through the card's real store, each drawn only in its own
  // commit; sent together after an amend, each anchor the producer's, and the one message naming both hashes.
  it('keeps each commit’s comments its own on the same path and line, neither under a line in Uncommitted, and sends both after an amend; the message, derived as the transcript derives it, gives each chip its own commit (S19)', async () => {
    const SHA_A = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const SHA_B = 'b2c3d4e5f60718293a4b5c6d7e8f901234567890';
    act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: T0, generation: 0, capabilities: ['rl2.git-reads'] }]));
    const openCommit = (commit: string) => act(() => void panelHost.addTool('review', { appSessionId: A, params: { scope: 'commit', commit } }));
    openCommit(SHA_A);
    render(<TestHost />);
    await drawn('src/report.ts');
    addOn('src/report.ts', 'new', 12);
    await painted(() => card() !== null);
    type('Why quote it in this commit?');
    leave();
    await painted(() => card() === null && unsentRows('src/report.ts').length === 1);

    openCommit(SHA_B);
    await painted(() => scopeChip('commit')?.textContent === 'Commit b2c3d4e');
    await drawn('src/report.ts');
    expect(unsentRows()).toEqual([]); // commit A's comment is not under a line of commit B
    addOn('src/report.ts', 'new', 12); // the same path and line, in commit B
    await painted(() => card() !== null);
    type('Quote only where a comma is.');
    leave();
    await painted(() => card() === null && unsentRows('src/report.ts').length === 1);
    expect(unsentRows('src/report.ts')[0].textContent).toBe('Quote only where a comma is.');

    fireEvent.click(scopeChip('uncommitted')!);
    await painted(() => scopeChip('uncommitted')?.getAttribute('aria-pressed') === 'true');
    await drawn('src/report.ts');
    expect(unsentRows()).toEqual([]);

    const amended = { ...STATUS, head: 'fedcba9876543210' };
    main.state.status = amended;
    act(() => main.emit('git.changed', { repoRoot: '/repo', status: amended, reason: 'head' }));
    await waitFor(() => expect(main.callsOf('git.commitDiff')).toContainEqual({ directory: '/repo', commit: SHA_B, patch: false }));

    fireEvent.click(scopeChip('commit')!);
    await drawn('src/report.ts');
    await painted(() => unsentRows('src/report.ts').length === 1);
    fireEvent.click(within(unsentRows('src/report.ts')[0]).getByText('Quote only where a comma is.'));
    await painted(() => card() !== null);
    expect(sendButton().textContent).toBe('Send 2 comments');
    fireEvent.click(sendButton());
    await waitFor(() => expect(main.callsOf('session.send')).toHaveLength(1));
    const [{ comments }] = main.callsOf('side.comment.content') as { comments: MessageComment[] }[];
    const anchors = [commitLineAnchor('src/report.ts', 12, 'new', SHA_A), commitLineAnchor('src/report.ts', 12, 'new', SHA_B)];
    expect(comments.map((c) => c.anchor)).toEqual(anchors);

    // the message the main conversation receives, as a user event through the transcript's own derivation
    const b = builder();
    b.emit('turn.started', { userMessageUuid: uuid('u1'), origin: 'human' });
    b.emit('user.message', { messageUuid: uuid('u1'), content: commentsMessage(comments, 'main'), isReplay: false, isSynthetic: false, origin: 'human', bash: null });
    const row = rowOf(rowsOf(applyEvents(createState(null, null), b.events)), 'user');
    expect(row.comments?.map((c) => c.anchor)).toEqual(anchors);
    const actions = { ...spyActions(), openCommit: vi.fn() };
    const drawnRow = renderRow(row, { storeKey: A, actions });
    const chips = [...drawnRow.container.querySelectorAll<HTMLButtonElement>('button[data-chip="anchor"]')];
    expect(chips.map((each) => each.textContent)).toEqual(['report.ts:12 · a1b2c3d', 'report.ts:12 · b2c3d4e']);
    chips.forEach((each) => fireEvent.click(each));
    expect(actions.openCommit.mock.calls).toEqual([
      [A, SHA_A, 'src/report.ts'],
      [A, SHA_B, 'src/report.ts'],
    ]);
  });

  // UX wave U5b-2 fix 1 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, §G, Decision Log 37): a
  // comment made on a commit, while Review shows any other scope, is listed in the row under the toolbar under "This comment
  // is on commit <sha7>.", whose hash opens that commit at the comment's file by the act R8's chip uses; comments made
  // through the card's real store and producers.
  describe('a comment made on a commit, while another scope is shown (UX wave U5b-2)', () => {
    const ON = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678';
    const serve = () => act(() => useMachines.getState().applyRoster([{ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up', since: T0, generation: 0, capabilities: ['rl2.git-reads'] }]));
    const openOn = (commit: string) => act(() => void panelHost.addTool('review', { appSessionId: A, params: { scope: 'commit', commit } }));
    const commitButton = () => document.querySelector<HTMLButtonElement>('[data-review-unplaced] [data-review-unplaced-commit]');
    afterEach(() => useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() }));

    // Review on commit ON, and a comment left on report.ts's line 12 there
    async function commentOnCommit() {
      openOn(ON);
      await drawn('src/report.ts');
      await drawn('src/other.ts');
      addOn('src/report.ts', 'new', 12);
      await painted(() => card() !== null);
      type('Quote only where a comma is.');
      leave();
      await painted(() => card() === null && unsentRows('src/report.ts').length === 1);
    }
    async function mounted() {
      serve();
      openReview();
      render(<TestHost />);
      await drawn('src/report.ts');
    }

    // M9 fix 3 (Decision Log 39): a comment made on no commit, while a commit's scope is shown
    it('opens a comment made on no commit from U5a’s chip in the row under “This comment is not on this commit.” while a commit’s scope is shown, and places it under its line again in Uncommitted', async () => {
      await mounted();
      addOn('src/report.ts', 'new', 12); // in Uncommitted
      await painted(() => card() !== null);
      type('Quote only where a comma is.');
      leave();
      await painted(() => card() === null && unsentRows('src/report.ts').length === 1);
      openOn(ON);
      await drawn('src/report.ts');
      const words = () => [...document.querySelectorAll<HTMLElement>('[data-review-unplaced-words="not-on-commit"]')].map((each) => each.textContent);
      await painted(() => words().length === 1);
      expect(words()).toEqual(['This comment is not on this commit.']);
      expect(document.querySelector('[data-review-unplaced] [data-review-unplaced-commit]')).toBeNull(); // no link in it
      expect(unsentRows()).toEqual([]); // not under the commit's line, though its text is the quote
      expect(unplacedRows()).toHaveLength(1);
      expect(within(unplacedRows()[0]).getByRole('button', { name: 'Remove comment' })).toBeTruthy();
      expect(chip()?.textContent).toBe('1 unsent comment');
      fireEvent.click(chip()!);
      await painted(() => card() !== null);
      expect(lineLeft()!.contains(card())).toBe(true);
      expect(cardRow()?.dataset.reviewCardRow).toBe('away');
      expect(field().value).toBe('Quote only where a comma is.');
      leave();
      await painted(() => card() === null && unplacedRows().length === 1);
      fireEvent.click(scopeChip('uncommitted')!);
      await drawn('src/report.ts');
      await painted(() => unsentRows('src/report.ts').length === 1);
      expect(lineLeft()).toBeNull();
      expect(lineRow('src/report.ts', 'new', 12)!.nextElementSibling?.contains(unsentRows('src/report.ts')[0])).toBe(true);
    });

    it('opens Review on that commit at the comment’s file from the hash, by the act R8’s chip uses; there it stands under its line', async () => {
      await mounted();
      await commentOnCommit();
      fireEvent.click(scopeChip('uncommitted')!);
      await painted(() => commitButton() !== null);
      const addTool = vi.spyOn(panelHost, 'addTool');
      fireEvent.click(commitButton()!);
      expect(addTool.mock.calls).toEqual([['review', { appSessionId: A, params: { scope: 'commit', commit: ON, path: 'src/report.ts' } }]]);
      await painted(() => scopeChip('commit')?.getAttribute('aria-pressed') === 'true' && unsentRows('src/report.ts').length === 1);
      expect(lineLeft()).toBeNull();
    });
  });
});
