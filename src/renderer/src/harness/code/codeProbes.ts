// `window.__maws_harness.code` (C8c execution document, Interfaces *Harness API*; the types are `api.ts`): reads what
// Review draws, from its DOM (the stack's sections, the counter) and the stores behind it (the hunk texts), and drives it
// as a reader would (a scroll, the View menu).
import type { AppSessionId } from '@shared/graph/ids';
import { workingFolder } from '@shared/sessions/working-folder';
import { checkoutKey, machineFor } from '../../ipc/machine';
import { instanceOf, shownSession } from '../../panel/host';
import { useGit } from '../../stores/git';
import { useLayout } from '../../stores/layout';
import { activeTab } from '../../stores/layout-model';
import { useSessions } from '../../stores/sessions';
import { gitScopeFiles, parseRef, dividerOf, turnScopeFiles, type ReviewFile, type ReviewScope } from '../../tools/code/review/review-model';
import { diffOf, fileDiffOf, turnKeyOf, useReview, type DiffTarget } from '../../tools/code/review/review-store';
import type { ReviewState } from '../../tools/code/review/ReviewTool';
import { useViewer } from '../../tools/code/viewer/viewer-store';
import { useTranscriptStore, type TurnId } from '../../transcript';
import type { CodeHarnessApi, CodeHarnessReview, ReviewSurface } from './api';

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

async function until<T>(read: () => T | null | undefined, what: string, timeoutMs = 5000): Promise<T> {
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    const value = read();
    if (value !== null && value !== undefined) return value;
    if (performance.now() > deadline) throw new Error(`harness.code: no ${what} within ${timeoutMs} ms`);
    await Promise.race([nextFrame(), new Promise((resolve) => setTimeout(resolve, 50))]); // a hosted Mac's window can go seconds without a frame while the page runs on
  }
}

// ---- Review -------------------------------------------------------------------------------------------------------------

const PANEL_REVIEW = '[data-region="panel"] [data-review]';
const TAB_REVIEW = '[data-diff-tab] [data-review]';

function reviewRoot(surface?: ReviewSurface): HTMLElement | null {
  if (surface === 'panel') return document.querySelector<HTMLElement>(PANEL_REVIEW);
  if (surface === 'tab') return document.querySelector<HTMLElement>(TAB_REVIEW);
  return document.querySelector<HTMLElement>(PANEL_REVIEW) ?? document.querySelector<HTMLElement>(TAB_REVIEW);
}

function mustRoot(surface?: ReviewSurface): HTMLElement {
  const root = reviewRoot(surface);
  if (!root) throw new Error('harness.code: no Review is shown');
  return root;
}

// Which surface a root is, the session and directory it reviews, and its turn (Last turn's hunks come from the store).
interface ReviewTarget {
  appSessionId: AppSessionId;
  directory: string;
  turnId: TurnId | null;
}

function targetOf(root: HTMLElement): ReviewTarget | null {
  const tab = root.closest<HTMLElement>('[data-diff-tab]');
  let appSessionId: AppSessionId | null;
  let turnId: TurnId | null;
  if (tab) {
    const shown = activeTab(useLayout.getState().main);
    appSessionId = shown?.kind === 'diff' ? shown.appSessionId : null;
    turnId = parseRef(tab.dataset.diffTab ?? '')?.turnId ?? null;
  } else {
    appSessionId = shownSession();
    const selected = appSessionId ? useLayout.getState().panelBySession.get(appSessionId)?.activeTabId : null;
    const pinned = useLayout.getState().panelPinned.find((t) => t.toolId === 'review')?.id;
    const tabId = selected && instanceOf(selected)?.tool.id === 'review' ? selected : (pinned ?? null);
    const state = tabId ? (instanceOf(tabId)?.state as ReviewState | undefined) : undefined;
    turnId = state?.ui.getState().turnId ?? null;
  }
  const record = appSessionId ? useSessions.getState().records.get(appSessionId) : undefined;
  if (!appSessionId || !record) return null;
  return { appSessionId, directory: workingFolder(record).path, turnId };
}

// The files Review lists for a scope, from the same stores and the same functions its shell reads.
function filesOf(target: ReviewTarget, scope: ReviewScope): { files: ReviewFile[]; diff: DiffTarget | null } | null {
  if (scope === 'turn') {
    if (target.turnId === null) return null;
    const { entries } = useTranscriptStore.getState();
    const key = turnKeyOf(entries, target.appSessionId, target.turnId);
    if (key === null) return null;
    const activity = useTranscriptStore.getState().activity(key).find((a) => a.turnId === target.turnId) ?? null;
    return { files: turnScopeFiles(dividerOf(entries[key].rows, target.turnId)?.files ?? [], activity), diff: null };
  }
  const machine = machineFor(target.appSessionId);
  const status = useGit.getState().entries.get(checkoutKey(machine, target.directory))?.status ?? null;
  if (!status) return null;
  // UX wave U5b-2: a target's key ends with the read it is made with and what it is against (review-store's `keys`)
  const prefix = `${checkoutKey(machine, target.directory)}\0${scope}\0`;
  const found = [...useReview.getState().diffs.keys()].find((key) => key.startsWith(prefix));
  if (!found) return null;
  const [read, against] = found.slice(prefix.length).split('\0') as [DiffTarget['read'], string];
  const diffTarget: DiffTarget = { machine, directory: target.directory, scope, read, against: against === '' ? null : against };
  const diff = diffOf(useReview.getState(), diffTarget);
  if (diff?.status !== 'ok') return null;
  return { files: gitScopeFiles({ scope, repoRoot: status.repoRoot, files: diff.files, patch: diff.patch, status, untracked: diff.untracked ?? null }), diff: diffTarget };
}

function hunksOf(root: HTMLElement, scope: ReviewScope | null, selected: string | null): string[] | null {
  const target = targetOf(root);
  if (!target || scope === null || selected === null) return null;
  const listed = filesOf(target, scope);
  const file = listed?.files.find((f) => f.path === selected);
  if (!listed || !file) return null;
  if (file.hunks !== null || listed.diff === null) return file.hunks;
  const fetched = fileDiffOf(useReview.getState(), listed.diff, file.path); // a scope past its cap
  return fetched?.status === 'ok' ? (fetched.file?.hunks ?? []) : null;
}

// The stack's sections in order, and the one at the top of its scroller (the first before any has scrolled past).
const sectionsOf = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>('[data-review-file]')];
const stackOf = (root: HTMLElement) => root.querySelector<HTMLElement>('[data-review-stack]');
const offsetIn = (scroller: HTMLElement, el: Element) => el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

function topSection(root: HTMLElement): HTMLElement | null {
  const scroller = stackOf(root);
  const sections = sectionsOf(root);
  if (!scroller) return null;
  let top = sections[0] ?? null;
  for (const section of sections) if (offsetIn(scroller, section) <= scroller.scrollTop + 1) top = section;
  return top;
}

function sectionOf(root: HTMLElement, path: string): HTMLElement | null {
  return sectionsOf(root).find((section) => section.dataset.reviewFile === path) ?? null;
}

function review(surface?: ReviewSurface): CodeHarnessReview | null {
  const root = reviewRoot(surface);
  if (!root) return null;
  const scope = (root.dataset.scope || null) as ReviewScope | null;
  const selected = topSection(root)?.dataset.reviewFile ?? null;
  const counted = root.querySelector<HTMLElement>('[data-review-hunk]'); // its numbers as data, apart from the grouped words
  return {
    hunks: hunksOf(root, scope, selected),
    hunk: counted ? { index: Number(counted.dataset.index), count: Number(counted.dataset.count) } : null,
    mode: root.dataset.mode === 'split' ? 'split' : 'unified',
    wrap: useViewer.getState().wrap,
    header: root.querySelector('[data-review-header]')?.textContent ?? '',
  };
}

// A reader brings a file into view by scrolling its section to the top of the stack: a wheel, then the scroll, so the
// stack reads it as the person's (a scroll with no input before it is a layout change to the stack).
function bringIntoView(root: HTMLElement, path: string): void {
  const scroller = stackOf(root);
  const section = sectionOf(root, path);
  if (!scroller || !section) throw new Error(`harness.code: no section for ${path}`);
  scroller.dispatchEvent(new WheelEvent('wheel', { bubbles: true }));
  scroller.scrollTop = offsetIn(scroller, section);
}

// The View menu's item: the trigger opens on Enter as on a key press (Radix opens it on a pointer down or a key, not on a
// click), then the item, drawn in a portal, is clicked. Answered by what `review()` reads next.
async function viewItem(root: HTMLElement, item: 'unified' | 'split' | 'wrap'): Promise<void> {
  const trigger = root.querySelector<HTMLElement>('[data-review-view]');
  if (!trigger) throw new Error('harness.code: no View menu');
  trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  const found = await until(() => document.querySelector<HTMLElement>(`[data-review-view-item="${item}"]`), `the View menu's ${item}`);
  found.click();
}

// ---- the API ------------------------------------------------------------------------------------------------------------

export const codeProbes: CodeHarnessApi = {
  review,
  selectFile: (path, surface) => bringIntoView(mustRoot(surface), path),
  setMode(mode, surface) {
    const root = mustRoot(surface);
    if ((root.dataset.mode === 'split' ? 'split' : 'unified') === mode) return;
    void viewItem(root, mode).catch((error: unknown) => console.error(error));
  },
  toggleWrap(surface) {
    void viewItem(mustRoot(surface), 'wrap').catch((error: unknown) => console.error(error));
  },
};
