// E6's source control end to end (E6 execution document, acceptance item 2; Plan of Work T6.2), run by `pnpm e2e:scm`
// (MAWS_SCM_E2E=1; the spec skips itself otherwise, so `pnpm e2e` is unchanged). The one scene launches the product app
// in stub mode over a fresh scratch from `buildScmScratch()` (a repository under /tmp, local bare remotes, a fake `gh`
// first on the captured login-shell PATH through the launcher's `prepare` seam, trust written into the launch's own
// config home), selects *Charter + research*, opens the Source control surface and reads it as a person does; what it
// asserts comes from the DOM and from the repository on disk. No engine runs; no remote command reaches a forge.
//
// UX wave U5b-2 (docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, M11; §H): Source control is a
// page to read and changes nothing (the owner's answer of 2026-11-13). The scene reads its four parts over the scratch, a
// part whose first read is still out among them; follows a pull request to the page and the Environment card, and a
// commit and a push made in the checkout; opens a commit in Review from its row; and at 360 and 280 px holds the frames'
// rulings that rest on a drawn width (S4, S6; Decision Log 30, 31 and 44): a line gives way by words measured in the page
// (a span that draws its text by `::before`), which only a real layout makes as wide as the words they stand for.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page } from '@playwright/test';
import { launchMaws, REPO_ROOT, test, type MawsLaunch } from './support/launch';
import { CHARTER } from './support/panel-support';
import { buildScmScratch, prepareScm, type ScmScratch } from './support/scm-scratch';
import { newChatIn, openProject, sidebarRow } from './support/sidebar';
import { cardFold, cardHeading, mainTab, openSurface, sessionCard, sessionCards, showSessionCards, surface, unfoldSessionCard } from './support/shell';

test.skip(process.env.MAWS_SCM_E2E !== '1', 'the source control e2e runs under pnpm e2e:scm (MAWS_SCM_E2E=1)');

// ---- the product over a scratch ----------------------------------------------------------------------------------------------

interface Scm {
  maws: MawsLaunch;
  page: Page;
  scratch: ScmScratch;
}

// `setup` runs over the scratch before the launch
async function withScm(setup: (scratch: ScmScratch) => void, body: (p: Scm) => Promise<void>): Promise<void> {
  const scratch = buildScmScratch();
  let maws: MawsLaunch | null = null;
  try {
    setup(scratch);
    maws = await launchMaws({ env: scratch.env, prepare: prepareScm(scratch) });
    const { page } = maws;
    await expect(page.getByTestId('sidebar-tree')).toBeVisible({ timeout: 10_000 });
    await (await sidebarRow(page, CHARTER)).click();
    await expect(mainTab(page, CHARTER)).toHaveAttribute('aria-selected', 'true');
    const p = { maws, page, scratch };
    // On a fresh profile Environment stands folded, saying where the session works; opened, it stays open.
    await showSessionCards(page);
    await expect(cardFold(sessionCard(page, 'Environment'))).toHaveAttribute('aria-expanded', 'false');
    await expect(cardHeading(sessionCard(page, 'Environment'))).toHaveText(`This Mac · ${scratch.git('branch', '--show-current').trim()}`);
    await showEnvironment(p);
    await expectGh(p);
    await body(p);
    expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  } finally {
    await maws?.cleanup();
    scratch.cleanup();
  }
}

const invoke = (page: Page, name: 'scm.status' | 'session.projects.add', input: Record<string, unknown>) =>
  page.evaluate(([name, input]) => window.maws.invoke(name as never, input as never), [name, input] as const) as Promise<{ ok: boolean; value?: unknown; error?: unknown }>;

// The gh MAWS resolved on the captured PATH: the scratch's fake (by path) before anything asks it about a PR.
async function expectGh({ page, scratch }: Scm): Promise<void> {
  const result = await invoke(page, 'scm.status', { appSessionId: scratch.appSessionId });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  const gh = (result.value as { gh: { state: string; path?: string } }).gh;
  expect(gh.state, JSON.stringify(gh)).toBe('ready');
  expect(gh.path, 'the fake gh, never the owner’s').toBe(scratch.ghPath);
}

// Push and PR state live inside Environment now, not in a separate Push state region.
const environment = (p: Scm) => sessionCards(p.page).getByRole('region', { name: 'Environment', exact: true });
const page = (p: Scm) => surface(p.page, 'source-control').locator('[data-scm-page]');
const part = (p: Scm, name: 'uncommitted' | 'commits' | 'pr') => page(p).locator(`[data-scm-part="${name}"]`);
const where = (p: Scm) => page(p).locator('[data-scm-where]');
const commitsHeading = (p: Scm) => part(p, 'commits').locator('[data-scm-commits-heading]').last();
const commitRows = (p: Scm) => part(p, 'commits').locator('button[data-scm-commit]');
const group = (p: Scm, kind: 'not-pushed' | 'pushed') => part(p, 'commits').locator(`[data-scm-commit-group="${kind}"]`);
// What a locator reads as a person reads it: its text with its pieces' spaces folded (a measured word has no text)
const words = (target: Locator) => target.evaluate((el) => (el.textContent ?? '').replace(/\s+/g, ' ').trim());

async function showEnvironment(p: Scm): Promise<void> {
  await expect(await unfoldSessionCard(p.page, 'Environment')).toBeVisible();
}

async function openPage(p: Scm): Promise<void> {
  await openSurface(p.page, 'Source control');
  await expect(page(p)).toBeVisible();
}

// The side column dragged to `width` by its divider (the column grows as the divider moves left), as
// document-narrow.spec.ts drags it
async function columnAt(p: Scm, width: 360 | 280): Promise<void> {
  const divider = p.page.locator('[data-region="panel"]').getByRole('separator', { name: 'Resize right panel' });
  const now = Number(await divider.getAttribute('aria-valuenow'));
  const grip = (await divider.boundingBox())!;
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await p.page.mouse.move(x, y);
  await p.page.mouse.down();
  await p.page.mouse.move(x - (width - now), y, { steps: 8 });
  await p.page.mouse.up();
  await expect.poll(async () => Number(await divider.getAttribute('aria-valuenow')), `the column at ${width} px`).toBe(width);
}

// The scratch given a branch of its own, so the page has "Not pushed" and "Pushed to" (invented notes): `origin/main`
// first moves one commit past the merge base (the branch one behind), a commit made by `commit-tree` and pushed by its
// id, so neither the checkout's index nor its working tree is touched (a commit there would take the staged file with
// it, and switching back would delete it); then `feature/page` from `main`, carrying the uncommitted entries, its
// upstream `origin/feature/page` at `main`'s commit ahead of the old `origin/main`, and two commits not pushed, each one
// new note. A path-limited commit takes only its own path, so the staged file stays staged.
const NOTES = ['Add the first note', 'Add the second note', 'Add the third note'];
function noteCommit(scratch: ScmScratch, n: number): string {
  const path = `notes/note-${n + 1}.md`;
  mkdirSync(scratch.path('notes'), { recursive: true });
  writeFileSync(scratch.path(path), `# Note ${n + 1}\n\nAn invented note for the page.\n`);
  scratch.git('add', path);
  scratch.git('commit', '--quiet', '--no-verify', '-m', NOTES[n]!, '--', path);
  return scratch.git('rev-parse', 'HEAD');
}
function featureBranch(scratch: ScmScratch): void {
  const upstream = scratch.git('commit-tree', 'origin/main^{tree}', '-p', 'origin/main', '-m', 'An upstream change');
  scratch.git('push', '--quiet', 'origin', `${upstream}:refs/heads/main`);
  scratch.git('fetch', '--quiet', 'origin');
  scratch.git('switch', '--quiet', '-c', 'feature/page');
  scratch.git('push', '--quiet', '-u', 'origin', 'feature/page');
  noteCommit(scratch, 0);
  noteCommit(scratch, 1);
}

// The pull request the scene reads, open on feature/page; the scratch's checks are two passed and one pending
const PAGE_PR = {
  number: 7, url: 'https://github.com/o/r/pull/7', title: 'Page PR', state: 'OPEN', isDraft: false, reviewDecision: '',
  baseRefName: 'main', headRefName: 'feature/page', mergeStateStatus: 'BLOCKED',
};

// ---- the measured rulings (frames' S4 and S6), read off the page as drawn -----------------------------------------------------

interface Box {
  left: number;
  right: number;
}
type Sized = Box & { full: number }; // `full`: the element's scroll width, the width its words take drawn in full
interface Measures {
  where: { line: Box; branch: Sized; branchMin: number; measuredBranch: number };
  uncommitted: { line: Box; conflicts: Sized } | null;
  heading: { line: Box; since: (Sized & { fit: string }) | null; sinceMin: number; measuredSince: number; behind: Sized | null; latest: (Sized & { text: string }) | null; review: boolean };
}

// Everything one width's assertions read, in one pass in the page
function measure(p: Scm): Promise<Measures> {
  return page(p).evaluate((root): Measures => {
    const box = (el: Element): Box => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right };
    };
    const one = (sel: string, scope: Element) => scope.querySelector<HTMLElement>(sel);
    const sized = (el: HTMLElement): Sized => ({ ...box(el), full: el.scrollWidth });
    const measured = (scope: Element, name: string) => one(`[data-scm-measure="${name}"]`, scope)?.getBoundingClientRect().width ?? 0;
    const whereLine = one('[data-scm-where]', root)!;
    const uncommittedLine = one('[data-scm-uncommitted]', root);
    const conflicts = uncommittedLine && one('[data-scm-conflicts]', uncommittedLine);
    const headingLine = Array.from(root.querySelectorAll<HTMLElement>('[data-scm-commits-heading]')).at(-1)!;
    const since = one('[data-scm-since]', headingLine);
    const behind = one('[data-scm-behind]', headingLine);
    const latest = Array.from(headingLine.querySelectorAll<HTMLElement>('span')).find((s) => (s.textContent ?? '').startsWith('· latest'));
    return {
      where: { line: box(whereLine), branch: sized(one('[data-scm-where-branch]', whereLine)!), branchMin: measured(whereLine, 'branch-min'), measuredBranch: measured(whereLine, 'branch') },
      uncommitted: uncommittedLine && conflicts ? { line: box(uncommittedLine), conflicts: sized(conflicts) } : null,
      heading: {
        line: box(headingLine),
        since: since && { ...sized(since), fit: since.getAttribute('data-fit') ?? '' },
        sinceMin: measured(headingLine, 'since-min'),
        measuredSince: measured(headingLine, 'since'),
        behind: behind && sized(behind),
        latest: latest ? { ...sized(latest), text: latest.textContent ?? '' } : null,
        review: Array.from(headingLine.querySelectorAll('button')).some((b) => (b.textContent ?? '').trim() === 'Review ›'),
      },
    };
  });
}

const width = (el: Box) => el.right - el.left;
const inside = (inner: Box, outer: Box) => inner.left >= outer.left - 1 && inner.right <= outer.right + 1;
const drawnWhole = (el: Sized) => el.full <= width(el) + 1; // as wide as its words: nothing of it cut

// The frames' rulings at one width (Decision Log 30, 31 and 44), by rectangles; each holds whichever way the line chose
// to give way
async function expectMeasuredRulings(p: Scm, at: string): Promise<void> {
  const { where, uncommitted, heading } = await measure(p);
  // Decision Log 44: a measured word, drawn by its ::before, is as wide as the words it measures
  expect(Math.abs(where.measuredBranch - where.branch.full), `${at}: the measured branch word (${where.measuredBranch} px) is as wide as the branch drawn in full (${where.branch.full} px)`).toBeLessThanOrEqual(1);
  // S4: the branch inside the Where line and never under eight characters and an ellipsis
  expect(inside(where.branch, where.line), `${at}: the branch inside the Where line`).toBe(true);
  expect(width(where.branch), `${at}: the branch keeps at least eight characters`).toBeGreaterThanOrEqual(Math.min(where.branchMin, where.branch.full) - 1);
  // S6: "· N conflicts" and "· N behind" whole; "since" whole, or the base shortened to eight characters, or left out
  if (uncommitted) expect(drawnWhole(uncommitted.conflicts) && inside(uncommitted.conflicts, uncommitted.line), `${at}: the conflicts whole inside the line`).toBe(true);
  if (heading.behind) expect(drawnWhole(heading.behind) && inside(heading.behind, heading.line), `${at}: "· N behind" whole inside the heading`).toBe(true);
  if (heading.since) {
    if (heading.since.fit === 'shortened') expect(width(heading.since), `${at}: the base keeps eight characters`).toBeGreaterThanOrEqual(heading.sinceMin - 1);
    else expect(drawnWhole(heading.since), `${at}: "since <base>" whole`).toBe(true);
    if (heading.since.fit === 'whole') expect(Math.abs(heading.measuredSince - heading.since.full), `${at}: "since <base>" measured as drawn`).toBeLessThanOrEqual(1);
  }
}

// ---- the scene ---------------------------------------------------------------------------------------------------------------

test('the page: Where, Uncommitted, Commits and Pull request over the scratch; a pull request, a commit and a push followed without a reload; a commit opened in Review from its row; and the lines’ measured rulings at 360 and 280 px', async () => {
  test.setTimeout(180_000);
  const setup = (scratch: ScmScratch) => {
    featureBranch(scratch);
    scratch.gh('view.json', JSON.stringify(PAGE_PR)); // hidden while the scratch's `view.none` stands
    scratch.holdReads();
  };
  await withScm(setup, async (p) => {
    const { scratch } = p;
    await openPage(p);
    await expect(where(p).locator('[data-scm-where-branch]')).toHaveText('⎇ feature/page');
    await expect(where(p), 'the folder’s path, the Where line’s tooltip and description (the word cut, N57)').toHaveAccessibleDescription(scratch.dir);

    // A part whose first read is still out (frames' S9): its heading alone, no count and no rows. The scratch's git
    // (MAWS_GIT, which main's env carries to mawsd's git service) holds the branch read's own `rev-list` until the
    // scene has looked, so the state is staged by construction: a read never held, or a row drawn while it is, fails.
    try {
      await expect.poll(() => scratch.readsHeld(), { timeout: 20_000, message: 'the branch read reaches the scratch’s git and is held' }).toBe(true);
      expect(await words(commitsHeading(p)), 'the first read out: the heading alone').toBe('Commits');
      await expect(commitRows(p), 'no row while the read is held').toHaveCount(0);
      // the word cut (N63): the wait is the quiet spinner under the heading, named by it
      await expect(part(p, 'commits').getByRole('progressbar', { name: 'Commits', exact: true })).toBeVisible();
    } finally {
      scratch.releaseReads(); // a failed step leaves no git process held behind it
    }

    // The parts in order under the Where line
    expect(await page(p).locator('[data-scm-part]').evaluateAll((parts) => parts.map((el) => el.getAttribute('data-scm-part')))).toEqual(['uncommitted', 'commits', 'pr']);
    // Uncommitted: the card's change line (src/app.ts and src/staged.ts a line each; untracked.txt and udir/ listed)
    await expect.poll(() => words(part(p, 'uncommitted'))).toBe('Uncommitted 4 +2 −0 Review ›');
    // Commits: three since origin/main, one behind; two not pushed and one pushed, newest first
    await expect.poll(() => words(commitsHeading(p)), { timeout: 20_000 }).toBe('Commits 3 since origin/main · 1 behind Review ›');
    await expect(commitRows(p)).toHaveCount(3);
    for (const [i, subject] of [NOTES[1]!, NOTES[0]!, 'ahead'].entries()) await expect(commitRows(p).nth(i)).toContainText(subject);
    await expect.poll(() => words(group(p, 'not-pushed'))).toBe('Not pushed 2');
    await expect.poll(() => words(group(p, 'pushed'))).toBe('Pushed to origin/feature/page 1');

    // Pull request: none, then gh has one; the page's Refresh asks again, and the card's row shares its answer by key
    // (the word cut, P43: a branch with no PR draws no row there)
    const pr = part(p, 'pr');
    const line = environment(p).getByTestId('pr-line');
    await expect(pr.locator('[data-scm-pr-line]')).toHaveText('No PR for feature/page', { timeout: 20_000 });
    await expect(line).toHaveCount(0);
    scratch.gh('view.none', null);
    await pr.getByRole('button', { name: 'Refresh PR state' }).click();
    await expect(pr.locator('[data-scm-pr-number]')).toHaveText('#7', { timeout: 20_000 });
    await expect(pr.locator('[data-scm-pr-title]')).toHaveText('Page PR');
    await expect.poll(() => words(pr.locator('[data-scm-pr-state]'))).toBe('into main · Merging is blocked');
    await expect.poll(() => words(pr.locator('[data-scm-checks]'))).toBe('Checks 1 pending');
    await showEnvironment(p); // the card's row, read where it is drawn
    await expect(line).toHaveText('PR #7 · 1 pending');
    await openPage(p);

    // A commit made in the checkout appears first, without a reload; a push moves the branch's commits under
    // "Pushed to …" (one group when the other is empty)
    const third = noteCommit(scratch, 2);
    await expect(commitRows(p).first()).toHaveAccessibleName(`Open commit ${third.slice(0, 7)} in Review`, { timeout: 20_000 });
    await expect(commitRows(p).first()).toContainText(NOTES[2]!);
    await expect.poll(() => words(group(p, 'not-pushed'))).toBe('Not pushed 3');
    scratch.git('push', '--quiet', 'origin', 'feature/page');
    await expect(group(p, 'not-pushed')).toHaveCount(0, { timeout: 20_000 });
    await expect.poll(() => words(group(p, 'pushed'))).toBe('Pushed to origin/feature/page 4');
    await expect.poll(() => words(commitsHeading(p))).toBe('Commits 4 since origin/main · 1 behind Review ›');

    // The commit opens in Review from its row, reached by Tab and acting on Enter (UC-6); This branch and back
    await commitRows(p).first().focus();
    await p.page.keyboard.press('Enter');
    const review = surface(p.page, 'review');
    const chip = review.locator('[data-chip="commit"]');
    await expect(chip).toHaveText(`Commit ${third.slice(0, 7)}`);
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(chip).toHaveAccessibleDescription(NOTES[2]!); // the word cut (T357): its subject
    await expect(review.locator('[data-review-header]')).toHaveText('1 file · +3 −0', { timeout: 20_000 }); // the word cut (T356)
    await expect(review.locator('[data-review-file="notes/note-3.md"]')).toBeVisible();
    // every change since the merge base with origin/main, the working tree included
    const branch = review.locator('[data-chip="branch"]');
    await branch.click();
    await expect(branch, 'what the pressed scope reads, its tooltip and description').toHaveAccessibleDescription('feature/page · Since origin/main', { timeout: 20_000 });
    for (const path of ['notes/note-1.md', 'README.md', 'src/app.ts']) await expect(review.locator(`[data-review-file="${path}"]`), path).toBeVisible();
    await chip.click();
    await expect(chip).toHaveAttribute('aria-pressed', 'true');
    await expect(review.locator('[data-review-header]'), 'the commit, kept').toHaveText('1 file · +3 −0');
    await openPage(p);

    // One conflict in the index (frames' S6 and S14): "· 1 conflict"; the lines' rulings with it, at both widths
    scratch.conflict('conflicted.txt');
    await expect(part(p, 'uncommitted').locator('[data-scm-conflicts]')).toHaveText('· 1 conflict', { timeout: 20_000 });
    for (const px of [360, 280] as const) {
      await columnAt(p, px);
      await expect(commitRows(p).first()).toBeVisible();
      await expectMeasuredRulings(p, `at ${px} px`);
    }

    // "Commits · latest" on a long branch at 280 px (frames' S8): a branch that shares no commit with the default
    // branch has no base. The word cut (N62): the heading no longer names the branch, which the Where line does; its
    // "· latest" stands whole inside the heading, with no "Review ›"; the Where line's branch keeps its eight
    // characters (the rulings again)
    const long = 'feature/an-orphaned-line-of-work-with-a-very-long-name-for-the-narrow-column';
    scratch.git('update-index', '--force-remove', 'conflicted.txt'); // the index resolved, so a branch can start
    scratch.git('checkout', '--quiet', '--orphan', long);
    scratch.git('commit', '--quiet', '--no-verify', '-m', 'A history of its own');
    await expect(where(p).locator('[data-scm-where-branch]')).toHaveText(`⎇ ${long}`, { timeout: 20_000 });
    await expect.poll(async () => (await measure(p)).heading.latest?.text ?? '', { timeout: 20_000 }).toBe('· latest');
    const { heading } = await measure(p);
    expect(heading.review, 'no "Review ›" without a base').toBe(false);
    expect(drawnWhole(heading.latest!) && inside(heading.latest!, heading.line), '"· latest" whole inside the heading').toBe(true);
    await expectMeasuredRulings(p, 'at 280 px, on a long branch');
  });
});

// RW9 F4: the folder a New chat is set to on this Mac has the same page and Review as a session's, before anything is sent
// (on another machine: e2e/remote.spec.ts, "Git in a folder first").
test('a chat that has not started shows its folder’s Git', async () => {
  const scratch = buildScmScratch();
  let maws: MawsLaunch | null = null;
  try {
    featureBranch(scratch);
    // MAWS's own sessions: a scenario's have no setup intent, so none of its new chats has a folder
    maws = await launchMaws({ env: { MAWS_ENGINE_REPLAY: '1', MAWS_GIT: '', MAWS_GH: '' }, prepare: prepareScm(scratch) });
    const p: Scm = { maws, page: maws.page, scratch };
    await expect(p.page.locator('[data-region="main"]')).toBeVisible();
    const added = (await invoke(p.page, 'session.projects.add', { directory: scratch.dir })) as { ok: boolean; value: { name: string } };
    expect(added.ok, JSON.stringify(added)).toBe(true);
    await openProject(p.page, added.value.name);
    await newChatIn(p.page, added.value.name);
    await openPage(p);
    await expect(where(p).locator('[data-scm-where-branch]')).toHaveText('⎇ feature/page', { timeout: 20_000 });
    await expect(commitRows(p)).toHaveCount(3, { timeout: 20_000 });
    await expect(part(p, 'pr'), 'a pull request is a session’s to ask for').toHaveCount(0);
    const third = noteCommit(p.scratch, 2);
    await expect(commitRows(p).first()).toHaveAccessibleName(`Open commit ${third.slice(0, 7)} in Review`, { timeout: 20_000 });
    const shots = join(REPO_ROOT, 'test-results', 'rw9-f4');
    mkdirSync(shots, { recursive: true });
    await p.page.screenshot({ path: join(shots, 'this-mac-source-control.png') });
    await openSurface(p.page, 'Review');
    const review = surface(p.page, 'review');
    await expect(review.locator('[data-review-file="src/app.ts"]')).toBeVisible({ timeout: 20_000 });
    await expect(review.locator('[data-chip="turn"]')).toHaveCount(0);
    await p.page.screenshot({ path: join(shots, 'this-mac-review.png') });
    expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
  } finally {
    await maws?.cleanup();
    scratch.cleanup();
  }
});
