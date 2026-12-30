// Source control's page (UX wave U5b-2, docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, M10, §H
// and §I; A14's S1 to S10; the frames' rulings S1 to S14, Decision Log 30 and 31). Main is a fake X2 bridge behind the
// renderer's validating client; the branch read answers from `git.branchCommits`, and its failures are the answers that
// cause each sentence. Layout facts come through the measure seam Review's toolbar uses (`review/measure.ts`): happy-dom
// lays nothing out, so a layout case gives the widths and the page's decisions follow them.
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppSessionId } from '@shared/graph/ids';
import type { MachineState } from '@shared/ipc/schema/machines';
import { addressOf } from '@shared/machine/address';
import { OTHER_MACHINE, TEST_MACHINE } from '../../../../../test/support/machine';
import { connectPanelEvents } from '../../ipc/events';
import { queryClient } from '../../ipc/query';
import { registerPanelTool } from '../../panel/host';
import { NOT_A_REPOSITORY } from '../../sessions/branch-label';
import { useGit } from '../../stores/git';
import { useMachines } from '../../stores/machines';
import { ok } from '../../test-support/code';
import { probeTool, resetPanelStores } from '../../test-support/panel';
import { branchCommitsOf, DIR, prOf, prStateOf, scmMain, scmStatusOf, statusOf } from '../../test-support/scm';
import { BRANCH_READ_EVERY_MS, useBranchReads } from '../code/review/branch-read';
import { reviewLayout } from '../code/review/measure';
import { createPageUi, SourceControlPage } from './SourceControlPage';
import { setDocumentHidden } from '../../test-support/document-hidden'; // perf-under-load M7

const LOCAL = addressOf(TEST_MACHINE, 'app-a' as AppSessionId);
const REMOTE = addressOf(OTHER_MACHINE, 'app-r' as AppSessionId);

const file = (path: string, index = '.', worktree = 'M') => ({ path, oldPath: null, index, worktree, untracked: false });
const FEATURE = statusOf({ branch: 'feature/x', upstream: 'origin/feature/x', isWorktree: true, files: [file('src/a.ts'), file('src/b.ts'), file('src/c.ts')] });
const diffOf = (insertions: number, deletions: number) => ({ patch: '', files: [{ path: 'src/a.ts', oldPath: null, insertions, deletions, binary: false }] });
const READY_GH = { state: 'ready' as const, path: '/usr/local/bin/gh', version: '2.97.0' };

let main: ReturnType<typeof scmMain>;
let review: ReturnType<typeof probeTool>['probe'];
const offs: (() => void)[] = [];

function roster(machines: Partial<MachineState>[]) {
  useMachines.getState().applyRoster(
    machines.map((m) => ({ ref: TEST_MACHINE, name: 'This Mac', local: true, state: 'up' as const, since: '2026-11-16T10:00:00.000Z', generation: 0, ...m })),
  );
}
const serves = (capabilities = ['rl2.git-reads']) => roster([{ capabilities }]);
const servesRemote = (over: Partial<MachineState> = {}) => roster([{ capabilities: ['rl2.git-reads'] }, { ref: OTHER_MACHINE, name: 'berth-mini', local: false, capabilities: ['rl2.git-reads'], ...over }]);

function mount(appSessionId: AppSessionId = LOCAL) {
  const ui = createPageUi(appSessionId, DIR);
  const page = (visible: boolean) => (
    <QueryClientProvider client={queryClient}>
      <SourceControlPage appSessionId={appSessionId} directory={DIR} ui={ui} visible={visible} />
    </QueryClientProvider>
  );
  const view = render(page(true));
  return { show: (visible: boolean) => view.rerender(page(visible)) };
}

const part = (name: string) => document.querySelector<HTMLElement>(`[data-scm-part="${name}"]`);
const parts = () => [...document.querySelectorAll<HTMLElement>('[data-scm-part]')].map((el) => el.dataset.scmPart);
// What a person reads in an element: its text pieces in order, a space between blocks and pieces, spaces collapsed; a
// hidden piece (a tip's description, board ticket 815) is not read
function text(el: Element | null | undefined): string | null {
  if (!el) return null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const pieces: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (!node.parentElement?.closest('[hidden]')) pieces.push(node.textContent ?? '');
  return pieces.join(' ').replace(/\s+/g, ' ').trim();
}
const commitRows = () => [...(part('commits')?.querySelectorAll<HTMLButtonElement>('[data-scm-commit]') ?? [])];
const branchAsks = () => main.callsOf('git.branchCommits').length;
const flush = () => act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));

// The measure seam: the natural widths by selector, and each line's room by its own selector.
function measures(widths: Record<string, number>, rooms: Record<string, number>) {
  vi.spyOn(reviewLayout, 'width').mockImplementation((element) => {
    for (const [selector, width] of Object.entries(widths)) if (element.matches(selector)) return width;
    return 0;
  });
  vi.spyOn(reviewLayout, 'contentWidth').mockImplementation((element) => {
    for (const [selector, room] of Object.entries(rooms)) if (element.matches(selector)) return room;
    return 0;
  });
}

beforeEach(() => {
  queryClient.clear();
  resetPanelStores();
  useGit.setState({ entries: new Map() });
  useBranchReads.getState().reset();
  main = scmMain({ status: FEATURE, scm: scmStatusOf({ gh: READY_GH }) });
  main.state.diffs.worktree = diffOf(48, 12);
  main.state.answers['scm.pr.state'] = () => ok(prStateOf({ branch: 'feature/x' }));
  const probed = probeTool('review', { title: 'Review', multiInstance: false });
  review = probed.probe;
  offs.push(connectPanelEvents(), registerPanelTool(probed.tool));
});
afterEach(() => {
  cleanup();
  offs.splice(0).forEach((off) => off());
  useMachines.setState({ roster: 'unread', machines: new Map(), loaded: new Set() });
  useBranchReads.getState().reset();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('the page (S1, S2)', () => {
  it('says "Not a git repository" alone outside a repository', async () => {
    serves();
    main.state.watchError = NOT_A_REPOSITORY;
    mount();
    await waitFor(() => expect(text(document.querySelector('[data-scm-page]'))).toBe('Not a git repository'));
    expect(parts()).toEqual([]);
  });
});

describe('when the branch read is asked (S3; S21’s page half)', () => {
  it('on mount, on git.changed with head or refs, every two minutes in view, and when the page comes into view again; never out of view', async () => {
    serves();
    vi.useFakeTimers();
    const page = mount();
    const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    await tick(0);
    expect(branchAsks()).toBe(1);
    act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'head' }));
    await tick(0);
    expect(branchAsks()).toBe(2);
    act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'refs' }));
    await tick(0);
    expect(branchAsks()).toBe(3);
    act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'worktree' }));
    await tick(0);
    expect(branchAsks()).toBe(3);
    await tick(BRANCH_READ_EVERY_MS - 1);
    expect(branchAsks()).toBe(3);
    await tick(1);
    expect(branchAsks()).toBe(4);
    page.show(false);
    await tick(BRANCH_READ_EVERY_MS * 3);
    act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'head' }));
    await tick(0);
    expect(branchAsks()).toBe(4);
    page.show(true);
    await tick(0);
    expect(branchAsks()).toBe(5);
  });

  // perf-under-load M7, review round 1 (board 951): a hidden window stops the poll as a page over the tool does
  it('asks nothing while the window is hidden, and once when it is shown again', async () => {
    serves();
    vi.useFakeTimers();
    mount();
    const tick = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
    await tick(0);
    expect(branchAsks()).toBe(1);
    act(() => setDocumentHidden(true));
    try {
      await tick(BRANCH_READ_EVERY_MS * 3);
      act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'head' }));
      await tick(0);
      expect(branchAsks(), 'no poll and no read while hidden').toBe(1);
    } finally {
      act(() => setDocumentHidden(false));
    }
    await tick(0);
    expect(branchAsks()).toBe(2);
  });
});

// The branch's max panel, ruling 1 (Decision Log 49): what a tab has loaded, it keeps. The list in hand stays shown when
// the machine stops serving the reads; nothing is asked meanwhile, and the read is asked again once they are served
describe('the commit list in hand when the reads are lost (Decision Log 49)', () => {
  it('keeps the list shown through a disconnect, asks nothing meanwhile, and asks once the reads are served again', async () => {
    serves();
    mount();
    await waitFor(() => expect(commitRows()).toHaveLength(4));
    expect(branchAsks()).toBe(1);
    act(() => roster([{ state: 'down' }]));
    await flush();
    expect(commitRows()).toHaveLength(4);
    expect(part('commits')?.querySelector('[data-scm-failure]')).toBeNull();
    act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'head' }));
    await flush();
    expect(branchAsks()).toBe(1);
    act(() => serves());
    await waitFor(() => expect(branchAsks()).toBe(2));
    expect(commitRows()).toHaveLength(4);
  });
});

describe('the commit list and its rows (frames’ S1, S2, S12; S13’s row)', () => {
  it('"Show fewer" folds to eight rows and brings the Commits heading to the top of the scrolling part where the page can scroll that far', async () => {
    serves();
    main.state.branch = branchCommitsOf({ all: 30, notPushed: 2 });
    mount();
    await waitFor(() => expect(commitRows()).toHaveLength(8));
    fireEvent.click(screen.getByRole('button', { name: 'Show all 30 commits' }));
    const scroller = document.querySelector<HTMLElement>('[data-scm-scroll]')!;
    Object.defineProperty(scroller, 'scrollHeight', { configurable: true, value: 2000 });
    Object.defineProperty(scroller, 'clientHeight', { configurable: true, value: 600 });
    scroller.scrollTop = 1400;
    vi.spyOn(reviewLayout, 'offsetWithin').mockImplementation((element) => (element.matches('[data-scm-commits-heading]') ? -1250 : 0)); // 150 px below the content's top
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(commitRows()).toHaveLength(8);
    expect(scroller.scrollTop).toBe(150);
  });
});

describe('the links (S8; frames’ S8)', () => {
  it('opens Review on Uncommitted from Uncommitted’s "Review ›", and on This branch from the Commits heading’s', async () => {
    serves();
    mount();
    await waitFor(() => expect(commitRows()).toHaveLength(4));
    fireEvent.click(within(part('uncommitted')!).getByRole('button', { name: 'Review ›' }));
    fireEvent.click(within(part('commits')!).getByRole('button', { name: 'Review ›' }));
    expect([review.created[0]!.params, review.opens[0]!.params]).toEqual([{ scope: 'uncommitted' }, { scope: 'branch' }]);
  });
});

describe('a failed read, told apart (S9; frames’ S9, S14)', () => {
  const failed = (code: string, message: string, issues?: Record<string, unknown>) => () => ({ ok: false as const, error: { code, message, ...(issues && { issues }) } });
  const sentence = () => text(part('commits')?.querySelector('[data-scm-failure]'));
  const refresh = () => part('commits')?.querySelector<HTMLButtonElement>('[data-scm-refresh]') ?? null;
  const otherParts = () => expect(parts()).toEqual(['uncommitted', 'commits', 'pr']);

  it('host_unavailable with nothing read: "Unavailable while <machine> is offline" (N69), whose refresh asks again', async () => {
    servesRemote();
    main.state.answers['git.branchCommits'] = failed('host_unavailable', 'the link dropped');
    mount(REMOTE);
    await waitFor(() => expect(sentence()).toBe('Unavailable while berth-mini doesn’t answer'));
    expect(branchAsks()).toBe(1);
    fireEvent.click(refresh()!);
    await waitFor(() => expect(branchAsks()).toBe(2));
    otherParts();
  });
});

describe('the pull request (S5, S6, S10; frames’ S11)', () => {
  const check = (name: string, bucket: 'pass' | 'fail' | 'pending' | 'skipping' | 'cancel', link: string | null = `https://github.com/o/r/actions/${name.replace(/\W/g, '-')}`) => ({ name, bucket, state: bucket.toUpperCase(), link, workflow: null });
  const scripted = (over: Parameters<typeof prOf>[0]) => (main.state.answers['scm.pr.state'] = () => ok(prStateOf({ branch: 'feature/x', pr: prOf(over) })));
  const checkRows = () => [...part('pr')!.querySelectorAll<HTMLElement>('[data-scm-check]')];

  it('reads the number, the title, the state line, the counts, the failed check first in the danger colour with its link, and folds the passed', async () => {
    serves();
    scripted({ title: 'Export the berths as CSV', reviewDecision: 'CHANGES_REQUESTED', checks: { summary: 'fail', items: [check('lint', 'pass'), check('integration', 'pending'), check('unit tests', 'fail'), check('types', 'pass'), check('build', 'pass')] } });
    mount();
    await waitFor(() => expect(part('pr')?.querySelector('[data-scm-pr-title]')).toBeTruthy());
    const pr = part('pr')!;
    expect(text(pr.querySelector('[data-scm-pr-heading]'))).toBe('Pull request #7');
    expect(text(pr.querySelector('[data-scm-pr-title]'))).toBe('Export the berths as CSV');
    // the word cut: an open pull request's state is not said (N72), and the counts line counts what it lists (N75)
    expect(text(pr.querySelector('[data-scm-pr-state]'))).toBe('into main · Changes requested');
    expect(text(pr.querySelector('[data-scm-checks]'))).toBe('Checks 1 failed · 1 pending');
    expect(checkRows().map((row) => text(row))).toEqual(['unit tests failed ↗', 'integration pending ↗']);
    expect(checkRows()[0]!.querySelector('[data-scm-check-word]')!.className).toContain('text-danger');
    expect(checkRows()[0]!.querySelector('[data-scm-dot]')!.className).toContain('bg-danger');
    const fold = screen.getByRole('button', { name: '3 passed' });
    expect(fold.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(within(checkRows()[0]!).getByRole('button', { name: 'Open unit tests on GitHub' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open on GitHub ↗' }));
    await waitFor(() => expect(main.callsOf('layout.openExternal')).toEqual([{ url: 'https://github.com/o/r/actions/unit-tests' }, { url: 'https://github.com/o/r/pull/7' }]));
    fireEvent.click(fold);
    expect(checkRows().map((row) => text(row))).toEqual(['unit tests failed ↗', 'integration pending ↗', 'lint passed ↗', 'types passed ↗', 'build passed ↗']);
  });

  it('in an untrusted folder draws the first three parts, says "Trust this folder to see PR state", and asks no PR state', async () => {
    serves();
    main.state.scm = scmStatusOf({ trusted: false, gh: READY_GH });
    mount();
    await waitFor(() => expect(text(part('pr'))).toBe('Pull request Trust this folder to see PR state'));
    expect(parts()).toEqual(['uncommitted', 'commits', 'pr']);
    expect(main.callsOf('scm.pr.state')).toEqual([]);
  });
});

describe('what gives way where a line lacks room (frames’ S4, S6), through the measure seam', () => {
  // The measure seam with a count's badge as wide as its digits (10 px each), so a count that gains a digit widens its
  // line's fixed part at the same room
  const measuresDigits = (widths: Record<string, number>, rooms: Record<string, number>) => {
    measures(widths, rooms);
    vi.spyOn(reviewLayout, 'width').mockImplementation((element) => (element.matches('[data-scm-count]') ? 10 * (element.textContent ?? '').length : (Object.entries(widths).find(([selector]) => element.matches(selector))?.[1] ?? 0)));
  };

  it('measures the Commits heading again when its count gains a digit at the same room: "since <base>" shortened at 9 commits, left out at 10', async () => {
    serves();
    main.state.branch = branchCommitsOf({ all: 9, notPushed: 1, behind: 3 });
    measuresDigits({ '[data-scm-commits-heading] [data-scm-fixed]': 50, '[data-scm-measure="since"]': 120, '[data-scm-measure="since-min"]': 90, '[data-scm-measure="behind"]': 70 }, { '[data-scm-commits-heading]': 275 });
    mount();
    const heading = () => part('commits')!.querySelector('[data-scm-commits-heading]')!;
    await waitFor(() => expect(text(heading().querySelector('[data-scm-count]'))).toBe('9'));
    await flush();
    expect(heading().querySelector<HTMLElement>('[data-scm-since]')?.dataset.fit).toBe('shortened');
    main.state.branch = branchCommitsOf({ all: 10, notPushed: 1, behind: 3 });
    act(() => main.emit('git.changed', { repoRoot: DIR, status: FEATURE, reason: 'head' }));
    await waitFor(() => expect(text(heading().querySelector('[data-scm-count]'))).toBe('10'));
    await flush();
    expect(heading().querySelector('[data-scm-since]')).toBeNull();
    expect(text(heading().querySelector('[data-scm-behind]'))).toBe('· 3 behind');
  });
});
