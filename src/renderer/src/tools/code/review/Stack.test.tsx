// The mounted stack with stubbed measures (UX wave U5b, M4; the execution document's §F and M4's proof): only the bodies
// near the scroll position are drawn, the place the person reads is kept through a resize, a zoom and late drawing and is
// returned to after Review was hidden, and the hunk counter counts and moves across the whole stack. The page is laid out
// by `fakeStackLayout`: happy-dom lays nothing out.
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitDiffFile, GitStatus } from '@shared/ipc/schema/git';
import { record } from '../../../../../../test/support/builders';
import { connectPanelEvents } from '../../../ipc/events';
import { panelHost, registerPanelTool } from '../../../panel/host';
import { useSessions } from '../../../stores/sessions';
import { deferred, installFakeMain, ok } from '../../../test-support/code';
import { A, panelOf, resetPanelStores, TestHost } from '../../../test-support/panel';
import { fakeStackLayout, type FakeStackLayout } from '../../../test-support/review-layout';
import { useTranscriptStore } from '../../../transcript';
import { openComment } from '../../../side/register';
import { resetPlaceNotes, useCommentCard } from '../../../side/card/store';
import { registerCommentComposer } from '../anchor/anchor';
import { useViewer } from '../viewer/viewer-store';
import { resetDiffTabs } from './DiffTab';
import { REVIEW_SCOPE_BYTES_CAP, type ReviewFile } from './review-model';
import { useReview } from './review-store';
import { reviewTool } from './ReviewTool';
import { useStack, type HeldFile } from './Stack';
import { createReviewUi } from './view-state';

// The highlighter would load shiki's grammars; the diff paints plain until it is ready, which here is never.
vi.mock('@git-diff-view/shiki', () => ({ getDiffViewHighlighter: () => new Promise(() => {}) }));
// What the stack prepares, counted (UX wave U5b-1's branch panel, its ninth finding): each block's data for the diff
// library, and each section's blocks (a section made again).
const prepared = vi.hoisted(() => ({ diffs: 0, sections: 0 }));
vi.mock('./review-model', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./review-model')>();
  return {
    ...actual,
    diffViewHunks: (...args: Parameters<typeof actual.diffViewHunks>) => {
      prepared.diffs += 1;
      return actual.diffViewHunks(...args);
    },
    blocksOf: (...args: Parameters<typeof actual.blocksOf>) => {
      prepared.sections += 1;
      return actual.blocksOf(...args);
    },
  };
});
// The library measures text on a canvas, which happy-dom does not draw.
HTMLCanvasElement.prototype.getContext = (() => ({ font: '', measureText: (text: string) => ({ width: text.length * 7 }) })) as never;

const VIEWPORT = 400;
const HEADER = 30;
const ROW = 20;
// The runner's time-out for this suite: happy-dom draws a diff slowly, a stack that draws every body (no band) takes
// seconds, and the suite runs beside the others. A bound on the run, not an assertion.
const SUITE_TIMEOUT = 60_000;

// A file of the stack: `hunks` hunks, each `lines` context lines around one added line, 40 lines apart.
interface Made {
  path: string;
  patch: string;
  added: number[]; // each hunk's added line, in the new file
  starts: number[]; // each hunk's first row, in the new file: where a jump to it opens (`hunkAnchor`)
}
function made(index: number, hunks: number, lines: number): Made {
  const path = `src/part-${String(index).padStart(3, '0')}.ts`;
  const out = [`diff --git a/${path} b/${path}`, 'index 1..2 100644', `--- a/${path}`, `+++ b/${path}`];
  const added: number[] = [];
  const starts: number[] = [];
  for (let h = 0; h < hunks; h++) {
    const start = 1 + h * 40;
    const half = Math.floor(lines / 2);
    starts.push(start + h);
    out.push(`@@ -${start},${lines} +${start + h},${lines + 1} @@`);
    for (let i = 0; i < lines; i++) {
      if (i === half) {
        out.push(`+export const added${h} = ${index};`);
        added.push(start + h + half);
      }
      out.push(` const line${h}x${i} = ${i};`);
    }
  }
  return { path, patch: `${out.join('\n')}\n`, added, starts };
}

// `staged`: the first file has a change in the index too, so Staged is listed.
function statusOf(files: readonly Made[], options: { staged?: boolean } = {}): GitStatus {
  return {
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
    files: files.map((file, i) => ({ path: file.path, oldPath: null, index: options.staged && i === 0 ? 'M' : '.', worktree: 'M', untracked: false })),
    stashCount: 0,
    checkedAt: '2026-09-29T10:00:00.000Z',
  };
}

const numstat = (file: Made): GitDiffFile => ({ path: file.path, oldPath: null, insertions: file.added.length, deletions: 0, binary: false });

// Main over a scope of `files`, the whole patch in one answer, or past the scope's cap with each file read alone; `hold`
// keeps a file's own read open until the test releases it.
interface StackMainOptions {
  pastCap?: boolean;
  staged?: boolean;
}
function stackMain(files: readonly Made[], options: StackMainOptions = {}) {
  const held = new Map<string, ReturnType<typeof deferred<void>>>();
  const state = { hold: null as string | null };
  const main = installFakeMain((name, input) => {
    switch (name) {
      case 'git.watch':
        return ok(statusOf(files, options));
      case 'git.diff': {
        if (typeof input.path === 'string') {
          const file = files.find((f) => f.path === input.path);
          const answer = ok(file ? { patch: file.patch, files: [numstat(file)] } : { patch: '', files: [] });
          if (state.hold === input.path) {
            const late = deferred<void>();
            held.set(input.path, late);
            return late.promise.then(() => answer);
          }
          return answer;
        }
        const patch = files.map((file) => file.patch).join('');
        return ok({ patch: options.pastCap ? patch + 'x'.repeat(REVIEW_SCOPE_BYTES_CAP) : patch, files: files.map(numstat) });
      }
      case 'layout.get':
        return ok({ value: null });
      case 'fs.workflows':
        return ok({ runs: [] });
      case 'git.worktree.branch':
        return ok({ repoRoot: input.repoRoot, branch: input.branch, head: '0123456789abcdef', checkedOutAt: '/repo', base: 'main', ahead: 0, merged: true });
      default:
        return ok();
    }
  });
  return { ...main, state, release: (path: string) => held.get(path)?.resolve() };
}

const scroller = () => document.querySelector<HTMLElement>('[data-review-stack]')!;
const sections = () => [...document.querySelectorAll<HTMLElement>('[data-review-file]')];
const sectionOf = (path: string) => sections().find((section) => section.dataset.reviewFile === path)!;
const drawnBodies = () => sections().filter((section) => section.querySelector(':scope > [data-review-body]'));
const spacers = () => [...document.querySelectorAll<HTMLElement>('[data-review-spacer]')];
const hunkLabel = () => document.querySelector('[data-review-hunk]')?.textContent ?? null;
const ownReads = (main: ReturnType<typeof stackMain>) => main.callsOf('git.diff').filter((input) => typeof input.path === 'string');
const hide = () => act(() => panelHost.showSummary());
const show = () => act(() => panelHost.selectTab(panelOf(A)!.tabs[0].id));
const request = (path: string) => act(() => void panelHost.addTool('review', { appSessionId: A, params: { path } }));
const next = () => fireEvent.click(screen.getByLabelText('Next hunk'));
const chipOf = (id: string) => document.querySelector<HTMLButtonElement>(`[data-chip="${id}"]`)!;
const card = () => document.querySelector<HTMLElement>('[data-comment-card]');
// The add button on a line of the new side, pressed as a pointer does (the library opens the card on the mouse press).
function addOn(path: string, line: number): void {
  const add = sectionOf(path).querySelector(`[data-line-new-num="${line}"]`)!.closest('tr')!.querySelector<HTMLButtonElement>('[data-add-widget="new"] button')!;
  fireEvent.pointerDown(add);
  fireEvent.mouseDown(add);
  fireEvent.pointerUp(window);
}
// A line's row on the new side.
const lineRow = (path: string, line: number) => sectionOf(path).querySelector(`[data-line-new-num="${line}"]`)!.closest('tr')!;

describe('the stack laid out', { timeout: SUITE_TIMEOUT }, () => {
  const offs: (() => void)[] = [];
  let page: FakeStackLayout;
  beforeAll(async () => {
    await import('./FileBody');
  });
  beforeEach(() => {
    resetPanelStores();
    useReview.getState().reset();
    resetDiffTabs();
    useViewer.getState().reset();
    useSessions.setState((s) => ({ records: new Map(s.records).set(A, record(A, { directory: '/repo' })) }));
    offs.push(connectPanelEvents(), registerPanelTool(reviewTool));
    page = fakeStackLayout({ viewport: VIEWPORT, header: HEADER, row: ROW });
  });
  afterEach(() => {
    cleanup();
    act(() => {
      useCommentCard.setState({ open: null, passes: new Map() });
      resetPlaceNotes();
    });
    page.restore();
    offs.splice(0).forEach((off) => off());
    for (const key of Object.keys(useTranscriptStore.getState().entries)) useTranscriptStore.getState().drop(key);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function mount(files: readonly Made[], options: StackMainOptions = {}) {
    const main = stackMain(files, options);
    act(() => void panelHost.addTool('review', { appSessionId: A }));
    render(<TestHost />);
    await page.settle();
    expect(sections()).toHaveLength(files.length);
    return main;
  }

  // Each drawn body lies within two viewports of the scroll position.
  function expectBand() {
    const top = scroller().scrollTop;
    for (const section of drawnBodies()) {
      const from = page.topOf(section);
      const to = from + page.height(section);
      expect(to).toBeGreaterThanOrEqual(top - 2 * VIEWPORT);
      expect(from).toBeLessThanOrEqual(top + 3 * VIEWPORT);
    }
  }

  it('draws only the bodies within two viewports of the scroll position, at the top, in the middle and at the last file', async () => {
    const files = Array.from({ length: 40 }, (_, i) => made(i, 1, 6));
    await mount(files);
    const atTop = drawnBodies().length;
    expect(atTop).toBeGreaterThan(0);
    expect(atTop).toBeLessThan(20);
    expectBand();
    const first = sectionOf(files[0].path);
    const measured = page.height(first.querySelector('[data-review-body]')!);

    page.scrollTo(1400); // by hand: the first body leaves the band
    await page.settle();
    expect(first.querySelector('[data-review-body]')).toBeNull();
    expect(first.querySelector<HTMLElement>('[data-review-spacer]')?.style.height).toBe(`${measured}px`);
    // One viewport further, bodies leave the band above and enter it below: the scroll position does not jump.
    const step = scroller().scrollTop + VIEWPORT;
    page.scrollTo(step);
    const reading = page.rowAtTop();
    await page.settle();
    expect(scroller().scrollTop).toBe(step);
    expect(page.rowAtTop()).toEqual(reading);

    page.scrollTo(Math.round(scroller().scrollHeight / 2));
    await page.settle();
    expect(drawnBodies().length).toBeGreaterThan(0);
    expect(drawnBodies().length).toBeLessThan(20);
    expectBand();

    page.scrollTo(scroller().scrollHeight);
    await page.settle();
    expect(drawnBodies().length).toBeLessThan(20);
    expectBand();
    expect(sectionOf(files[39].path).querySelector('[data-review-body]')).not.toBeNull();
  });

  it('past the scope cap, first paints its headers alone, and Expand all reads the files near the scroll position and no more', async () => {
    const files = Array.from({ length: 80 }, (_, i) => made(i, 1, 6));
    const main = await mount(files, { pastCap: true });
    expect(scroller().scrollHeight).toBe(80 * HEADER);
    expect(spacers()).toEqual([]);
    expect(ownReads(main)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    await page.settle();
    const read = ownReads(main).map((input) => input.path);
    expect(read.length).toBeGreaterThan(0);
    // A section unread is estimated by its counts (one line here): about 45 fit in the band's five viewports.
    expect(read.length).toBeLessThan(50);
    expect(read).toContain(files[0].path);
    expect(read).not.toContain(files[60].path);
  });

  // The branch panel's ninth finding: a section that draws no diff prepares none. Counts of
  // preparations, over two hundred files.
  it('prepares the diff data of the bodies it draws and of no other file: of two hundred, those near the scroll position', async () => {
    const files = Array.from({ length: 200 }, (_, i) => made(i, 1, 6));
    prepared.diffs = 0;
    await mount(files);
    // The bodies the band drew on its way to rest, each once: those drawn under an estimate before their measure moved
    // the band, and those it draws at rest; at most twice the latter, and nothing like the scope's 200.
    const drawn = drawnBodies().length;
    expect(drawn).toBeGreaterThan(0);
    expect(prepared.diffs).toBeGreaterThanOrEqual(drawn);
    expect(prepared.diffs).toBeLessThanOrEqual(2 * drawn);
    prepared.diffs = 0;
    page.scrollTo(Math.round(scroller().scrollHeight / 2));
    await page.settle();
    expect(prepared.diffs).toBeGreaterThan(0); // the bodies that came into the band
    expect(prepared.diffs).toBeLessThanOrEqual(2 * drawnBodies().length);
  });

  // The branch's task review: each mounted stack makes its own sections, from its own folds, marks and hold, so another
  // surface over the same files remakes none of them.
  it('makes again, of two hundred files that two stacks show, only the section whose hold changed in one of them', () => {
    const files: ReviewFile[] = Array.from({ length: 200 }, (_, i) => {
      const file = made(i, 1, 6);
      return { path: file.path, displayPath: file.path, oldPath: null, openPath: `/repo/${file.path}`, kind: 'modified', added: 1, removed: 0, hunks: [file.patch.slice(file.patch.indexOf('@@'))], blocks: [1], header: null };
    });
    const open = createReviewUi({ session: A });
    const shut = createReviewUi({ session: A });
    shut.setState({ folds: new Map([['key', new Map(files.map((file) => [file.path, 'closed' as const]))]]) });
    const heldOf = (file: ReviewFile): HeldFile => ({ placeKey: 'key', path: file.path, hunks: file.hunks!, blocks: [file.hunks!] });
    const first = renderHook(({ held }: { held: HeldFile | null }) => useStack({ files, target: null, placeKey: 'key', pastCap: false, ui: open, held }), { initialProps: { held: null as HeldFile | null } });
    const second = renderHook(({ held }: { held: HeldFile | null }) => useStack({ files, target: null, placeKey: 'key', pastCap: false, ui: shut, held }), { initialProps: { held: null as HeldFile | null } });
    expect(first.result.current.sections.every((section) => !section.folded)).toBe(true);
    expect(second.result.current.sections.every((section) => section.folded)).toBe(true);
    prepared.sections = 0;
    first.rerender({ held: heldOf(files[7]) });
    expect(first.result.current.sections[7].hunks).toBe(heldOf(files[7]).hunks);
    expect(prepared.sections).toBeLessThanOrEqual(2); // the held file's section (not 200)
    prepared.sections = 0;
    second.rerender({ held: heldOf(files[9]) });
    expect(prepared.sections).toBeLessThanOrEqual(2); // and in the other stack, its own held file's (not 200)
    first.unmount();
    second.unmount();
  });

  it('keeps the file and row the person reads at the top through a change of width and a zoom', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
    await mount(files);
    const third = sectionOf(files[2].path);
    page.scrollTo(page.topOf(third) + HEADER + 15 * ROW + 5); // by hand, into the middle of the third file
    await page.settle();
    const reading = page.rowAtTop();
    expect(reading).toEqual(expect.objectContaining({ path: files[2].path }));

    // Narrower: the rows of the files above wrap onto two lines.
    page.setRows((path, width) => (width < 600 && path < files[2].path ? 2 * ROW : ROW));
    page.setWidth(480);
    await page.settle();
    expect(page.rowAtTop()).toEqual(reading);

    page.setZoom(1.25); // every height scales
    await page.settle();
    expect(page.rowAtTop()).toEqual(reading);
  });

  it('restores the place saved in the middle of the third file after a remount, and again when a body above it grows', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
    await mount(files);
    page.scrollTo(page.topOf(sectionOf(files[2].path)) + HEADER + 20 * ROW + 3);
    await page.settle();
    const reading = page.rowAtTop();
    expect(reading).toEqual(expect.objectContaining({ path: files[2].path }));
    hide();
    show();
    await page.settle();
    expect(page.rowAtTop()).toEqual(reading);
    page.setRows((path) => (path === files[0].path ? 1.5 * ROW : ROW)); // late highlighting: the first file's rows grow
    await page.settle();
    expect(page.rowAtTop()).toEqual(reading);
  });

  // §F, the late answer: a reveal into a file whose read is still out stands at the section by its estimate; the
  // person's input first cancels it, and the answer then moves nothing; with no input it lands on its row once.
  async function revealIntoUnread(files: readonly Made[]) {
    const main = await mount(files, { pastCap: true });
    fireEvent.click(screen.getByRole('button', { name: 'Expand all' }));
    await page.settle();
    page.scrollTo(page.topOf(sectionOf(files[2].path)) + HEADER + 20 * ROW + 3);
    await page.settle();
    const reading = page.rowAtTop();
    expect(reading).toEqual(expect.objectContaining({ path: files[2].path }));
    hide();
    main.state.hold = files[2].path; // shown again, the scope reads afresh and the third file's own read stays out
    show();
    await page.settle();
    const third = sectionOf(files[2].path);
    expect(third.querySelector('[data-review-body] [data-review-loading]')).not.toBeNull(); // the wait's line (the quiet spinner)
    expect(scroller().scrollTop).toBe(page.topOf(third)); // the section, by its estimate
    return { main, reading, third };
  }

  it('cancels a reveal into a file still being read at the person’s input; the answer then moves nothing', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
    const { main, third } = await revealIntoUnread(files);
    const at = scroller().scrollTop;
    fireEvent.wheel(scroller());
    main.release(files[2].path);
    await page.settle();
    expect(third.querySelector('[data-review-body] table')).not.toBeNull();
    expect(scroller().scrollTop).toBe(at);
  });

  it('brings the same file to the top again on a second request after the person scrolled away', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
    await mount(files);
    request(files[3].path);
    await page.settle();
    expect(scroller().scrollTop).toBe(page.topOf(sectionOf(files[3].path)));
    page.scrollTo(0);
    await page.settle();
    expect(scroller().scrollTop).toBe(0);
    request(files[3].path);
    await page.settle();
    expect(scroller().scrollTop).toBe(page.topOf(sectionOf(files[3].path)));
  });

  it('counts the hunk at the reading edge after a long scroll into a file that was not drawn, once its rows draw', async () => {
    const files = Array.from({ length: 20 }, (_, i) => made(i, 2, 10));
    await mount(files);
    const sixth = sectionOf(files[5].path);
    expect(sixth.querySelector('[data-review-body]')).toBeNull(); // outside the band: a spacer
    page.scrollTo(page.topOf(sixth) + HEADER + 2 * ROW); // by hand, into the sixth file's first hunk
    await page.settle();
    expect(sixth.querySelector('[data-review-body] table')).not.toBeNull();
    expect(page.rowAtTop()).toEqual({ path: files[5].path, side: 'new', line: files[5].starts[0] + 2 }); // the place kept
    expect(hunkLabel()).toBe('11 / 40');
  });

  it('lands a reveal into a file still being read on its row once the read answers, and keeps that place', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
    const { main, reading } = await revealIntoUnread(files);
    main.release(files[2].path);
    await page.settle();
    expect(page.rowAtTop()).toEqual(reading);
    main.state.hold = null;
    hide();
    show();
    await page.settle();
    expect(page.rowAtTop()).toEqual(reading); // the saved place
  });

  it('counts every hunk of the stack; ↑ and ↓ cross files and unfold a folded file they land in; a hand scroll moves the count; a hunk in the last screenful stands', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 2, 10));
    await mount(files);
    fireEvent.click(sectionOf(files[1].path).querySelector('[data-review-fold]')!);
    await page.settle();
    expect(hunkLabel()).toBe('1 / 10'); // the folded file's hunks are counted
    for (let n = 0; n < 3; n++) fireEvent.click(screen.getByLabelText('Next hunk')); // into the folded file's second hunk
    await page.settle();
    expect(hunkLabel()).toBe('4 / 10');
    expect(sectionOf(files[1].path).hasAttribute('data-folded')).toBe(false); // unfolded where it landed
    expect(page.rowAtTop()).toEqual({ path: files[1].path, side: 'new', line: files[1].starts[1] });

    page.scrollTo(page.topOf(sectionOf(files[3].path)) + HEADER + 8 * ROW); // by hand, past the fourth file's first hunk
    await page.settle();
    expect(hunkLabel()).toBe('7 / 10');

    for (let n = 0; n < 3; n++) fireEvent.click(screen.getByLabelText('Next hunk'));
    await page.settle();
    expect(scroller().scrollTop).toBe(scroller().scrollHeight - VIEWPORT); // the last hunk cannot reach the top
    expect(hunkLabel()).toBe('10 / 10');
    expect(screen.getByLabelText('Next hunk')).toHaveProperty('disabled', true);
  });

  it('counts the hunk at the saved place when a scope is chosen again, and moves on from it', async () => {
    const files = Array.from({ length: 5 }, (_, i) => made(i, 2, 10));
    await mount(files, { staged: true });
    for (let n = 0; n < 5; n++) next(); // to the third file's second hunk
    await page.settle();
    expect(hunkLabel()).toBe('6 / 10');
    const jumped = { path: files[2].path, side: 'new', line: files[2].starts[1] };
    expect(page.rowAtTop()).toEqual(jumped);
    fireEvent.click(chipOf('staged')); // another scope: its counter starts at its first hunk; this scope's place is kept
    await page.settle();
    expect(hunkLabel()).toBe('1 / 10');
    fireEvent.click(chipOf('uncommitted'));
    await page.settle();
    expect(page.rowAtTop()).toEqual(jumped); // the saved place
    expect(hunkLabel()).toBe('6 / 10'); // and the counter read there
    next();
    await page.settle();
    expect(hunkLabel()).toBe('7 / 10');
    expect(page.rowAtTop()).toEqual({ path: files[3].path, side: 'new', line: files[3].starts[0] });
  });

  // The branch panel's fifth finding: whether a card's line is revealed is decided by whether its row is in view.
  it('brings into view the line of a card opened from the chip while that line is drawn above the viewport', async () => {
    const files = [made(0, 1, 10), ...Array.from({ length: 4 }, (_, i) => made(i + 1, 1, 40))];
    offs.push(registerCommentComposer(openComment));
    await mount(files);
    addOn(files[0].path, files[0].added[0]); // in view at the top
    await page.settle();
    const field = within(card()!).getByRole('textbox', { name: 'Comment' });
    fireEvent.change(field, { target: { value: 'Say what this counts.' } });
    fireEvent.keyDown(field, { key: 'Escape' }); // a draft: the card goes, the chip stands for it
    await page.settle();
    expect(card()).toBeNull();
    page.scrollTo(page.topOf(sectionOf(files[1].path)) + HEADER + 10 * ROW); // by hand, into the second file
    await page.settle();
    expect(sectionOf(files[0].path).querySelector('[data-review-body] table')).not.toBeNull(); // drawn, in the band
    expect(page.topOf(lineRow(files[0].path, files[0].added[0]))).toBeLessThan(scroller().scrollTop); // and out of view
    fireEvent.click(document.querySelector<HTMLElement>('[data-review-toolbar] [data-unsent-chip]')!);
    await page.settle();
    expect(card()).not.toBeNull();
    expect(page.rowAtTop()).toEqual({ path: files[0].path, side: 'new', line: files[0].added[0] });
  });

  // §F's gesture (Decision Log 17 b): a scroll event the stack did not make is the person's while a pointer is held in the
  // scroller or within GESTURE_MS (500) of their last wheel, touch, key or pointer release there, and a layout change
  // otherwise; a reveal starting ends the window. The clock is the test's: `performance.now` answers `clock`, so each
  // boundary is exact and nothing waits.
  describe('the person’s gesture', () => {
    let clock = 0;
    beforeEach(() => {
      clock = 1_000;
      vi.spyOn(performance, 'now').mockImplementation(() => clock);
    });
    // A scroll event with no input before it, as the browser sends for a scroll it makes itself.
    const scrollWithoutInput = (top: number) => act(() => void (scroller().scrollTop = top));

    // Five files of 40 lines; the person reads the third by hand at `clock`, and the offset one step further on.
    async function reading() {
      const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
      await mount(files);
      const at = page.topOf(sectionOf(files[2].path)) + HEADER + 10 * ROW;
      page.scrollTo(at);
      await page.settle();
      expect(page.rowAtTop()).toEqual(expect.objectContaining({ path: files[2].path }));
      return { further: at + 5 * ROW };
    }

    it('takes every scroll while a pointer is held in the scroller for the person’s, however long the hold', async () => {
      const { further } = await reading();
      fireEvent.pointerDown(scroller());
      clock += 60_000;
      scrollWithoutInput(further);
      await page.settle();
      expect(scroller().scrollTop).toBe(further);
    });

    it('ends the held pointer’s gesture 500 ms after its release: a scroll then is the person’s, a scroll one millisecond later is a layout change', async () => {
      const { further } = await reading();
      fireEvent.pointerDown(scroller());
      clock += 60_000;
      fireEvent.pointerUp(window); // released over anything, as a drag of the scroll bar may end outside the scroller
      clock += 500;
      scrollWithoutInput(further);
      await page.settle();
      expect(scroller().scrollTop).toBe(further);
      const row = page.rowAtTop();
      clock += 1;
      scrollWithoutInput(further + 5 * ROW);
      await page.settle();
      expect(scroller().scrollTop).toBe(further);
      expect(page.rowAtTop()).toEqual(row);
    });

    // The branch panel's third finding: a scroll under a layout not measured yet is that layout change first.
    it('holds the place the person read when the page shrinks inside their gesture: the browser’s clamp is a layout change', async () => {
      const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 10)); // every body drawn: no spacer keeps the page tall
      await mount(files);
      page.scrollTo(page.topOf(sectionOf(files[1].path)) + HEADER + 4 * ROW); // by hand, into the second file
      await page.settle();
      const row = page.rowAtTop();
      expect(row).toEqual(expect.objectContaining({ path: files[1].path }));
      clock += 100; // inside the wheel's window
      page.setZoom(0.5); // the page shrinks under the scroller: the browser clamps it, into the third file, before the observers report
      await page.settle();
      expect(page.clamped()).toBeGreaterThan(0);
      expect(page.rowAtTop()).toEqual(row);
    });

    // The architect's re-review (X-072): a card left open is the surface's, not the stack mount's. Review hidden and shown
    // again stands the place the person left at the top, and leaves the card where it is; a chip's reopening still
    // reveals it (“brings into view the line of a card opened from the chip…”).
    it('stands the place the person left at the top when Review is shown again with a card open elsewhere', async () => {
      const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
      offs.push(registerCommentComposer(openComment));
      await mount(files);
      addOn(files[0].path, files[0].added[0]); // in view at the top; the card stays open
      await page.settle();
      expect(card()).not.toBeNull();
      page.scrollTo(page.topOf(sectionOf(files[2].path)) + HEADER + 15 * ROW + 5); // by hand, into the third file
      await page.settle();
      const reading = page.rowAtTop();
      expect(reading).toEqual(expect.objectContaining({ path: files[2].path }));
      hide();
      show();
      await page.settle();
      expect(useCommentCard.getState().open).not.toBeNull(); // still open
      expect(page.rowAtTop()).toEqual(reading);
    });

    // The branch's re-review (finding 5): a card opened by the person's press on a line drawn wholly in view near the
    // viewport's bottom: the stack stands the card wholly in view itself, its line kept in view.
    it('stands wholly in view the card a press opened near the bottom when the field’s focus scroll comes 501 ms after the release', async () => {
      const files = Array.from({ length: 5 }, (_, i) => made(i, 1, 40));
      offs.push(registerCommentComposer(openComment));
      await mount(files);
      const line = () => lineRow(files[0].path, files[0].added[0]);
      page.scrollTo(page.topOf(line()) + ROW + 10 - VIEWPORT); // by hand: the line wholly in view, ten pixels above the bottom
      await page.settle();
      addOn(files[0].path, files[0].added[0]); // pressed and released
      await page.settle();
      const row = () => card()!.closest('tr')!;
      const focusTop = page.topOf(row()) + page.height(row()) - VIEWPORT; // where the field's focus scroll goes: the card's bottom to the viewport's
      clock += 501;
      if (focusTop > scroller().scrollTop) scrollWithoutInput(focusTop);
      await page.settle();
      const top = scroller().scrollTop;
      expect({ cardTop: page.topOf(row()) >= top + HEADER, cardBottom: page.topOf(row()) + page.height(row()) <= top + VIEWPORT, line: page.topOf(line()) >= top + HEADER }).toEqual({ cardTop: true, cardBottom: true, line: true });
    });
  });
});
