// E3's end-to-end spec (E3 execution document, M5, Acceptance 1 to 6): anchored comments, side threads and `/btw`
// against the built product with C3's replay transport (`MAWS_ENGINE_REPLAY=1`) and C10's replay seam
// (`MAWS_E2E_REPLAY_FIXTURES`: each launch, a side thread's fork included, takes the next journal and pins its id), the
// journals built by `support/side-replay.ts` behind C3's handshake prelude. Each case runs over a scratch repository
// holding `src/app.ts`, a temp config home (`CLAUDE_CONFIG_DIR`) trusting it, and a throwaway profile; no engine runs, and
// the owner's `~/.claude`, `~/.claude.json` and checkouts are never read or written. A parent session starts through C10's
// "+" and `session.start` with its first prompt; a comment is made the way a person makes one: on a line of a file beside
// the chat, on a line in Review, on an element of a delivered page.
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { CommandInput, CommandName, CommandResult } from '@shared/ipc/schema';
import { anchoredMessage, commentsMessage, quotedComment } from '../src/shared/anchor/message';
import { pastedTagId } from '@shared/composer/pasted-framing'; // ticket 733a: a segment's id
import { ScratchRepo } from '../test/support/scratch-repo';
import { addressed } from './support/address';
import { showChat } from './support/chat';
import { StoreFixture } from '../test/support/store-fixture';
import { clickRevealed } from './support/hover';
import { launchMaws, type MawsLaunch } from './support/launch';
import { FIRST_CREATED_REVISION } from './support/design-systems'; // Decision Log 67: fresh artifacts follow the seeded defaults.
import { SIDE_FOLLOW_UP, SIDE_FOLLOW_UP_ROWS, SIDE_QUESTION, SIDE_QUESTION_ROWS, SideJournal } from './support/side-replay';
import type { AppSessionId } from '@shared/graph/ids'; // P2-E1
import { frameAt, mcpCalls, mcpResultOf, metaEvents, ofKind, pageUrlOf, resultText } from './support/maws-tools'; // P2-E1; P3-L M6b; P3-F (case 12's evidence)
import { newChatIn, openProject } from './support/sidebar';
import { hideSurfaces, mainTabById, openSurface, sessionCards, sideColumn, surface } from './support/shell';
import { expectNewChatInFront } from './support/screen-reader-only';

// The engine ids the journals pin: the parent, its side thread, a thread promoted from side questions.
const PARENT = 'e3e30000-0000-4000-8000-000000000001';
const CHILD = 'e3e30000-0000-4000-8000-000000000002';
const PROMOTED = 'e3e30000-0000-4000-8000-000000000003';

const APP = 'src/app.ts';
const APP_TEXT = Array.from({ length: 12 }, (_, i) => (i === 2 ? 'export const total = items.reduce((sum, item) => sum + item.price, 0);' : `export const v${i + 1} = ${i + 1};`)).join('\n') + '\n';
const FIRST_PROMPT = 'Remember the word ZEBRA, then tell me what src/app.ts does.';
const FIRST_REPLY = 'Noted: ZEBRA. src/app.ts exports a running total and a few constants.';
const COMMENT = 'Why is the total recomputed here instead of cached?';
const CHILD_REPLY = 'The total is recomputed because items can change between calls. Caching it would need an invalidation hook.';
const CHILD_FOLLOW_UP = 'And would a memo help?';
const CHILD_REPLY_2 = 'A memo keyed on the items array would help. It is cheap to add.';
const PROMOTED_REPLY = 'Continuing from the side questions: the word was ZEBRA.';

// ---- the bridge ------------------------------------------------------------------------------------------------------------

function invoke<N extends CommandName>(page: Page, name: N, input: CommandInput<N>): Promise<CommandResult<N>> {
  return page.evaluate(([n, i]) => window.maws.invoke(n as never, i as never), [name as string, input as unknown] as const) as Promise<CommandResult<N>>;
}
function value<N extends CommandName>(result: CommandResult<N>) {
  if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
  return result.value;
}

type JournalRow = { direction: string; frame: Record<string, unknown> & { type?: string; event?: string; args?: string[]; cwd?: string; priority?: string; message?: { content: unknown }; request?: Record<string, unknown> } };
// Every row the host journaled for a session, oldest file first.
function journal(maws: MawsLaunch, appSessionId: string): JournalRow[] {
  const dir = join(maws.userData, 'engine-host', 'journal', appSessionId);
  return readdirSync(dir)
    .sort()
    .flatMap((file) => readFileSync(join(dir, file), 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as JournalRow));
}
const writtenUsers = (maws: MawsLaunch, id: string) => journal(maws, id).filter((r) => r.direction === 'out' && r.frame.type === 'user');
const writtenControls = (maws: MawsLaunch, id: string, subtype: string) => journal(maws, id).filter((r) => r.direction === 'out' && r.frame.type === 'control_request' && r.frame.request?.subtype === subtype);
const spawnRow = (maws: MawsLaunch, id: string) => journal(maws, id).find((r) => r.direction === 'meta' && r.frame.event === 'spawn')!.frame;

// ---- a case: a scratch repository, a config home trusting it, the journals, the product --------------------------------------

interface Case {
  maws: MawsLaunch;
  page: Page;
  repo: ScratchRepo;
  store: StoreFixture;
  journals: string; // where the case's journals were written
}

let cleanups: (() => Promise<void> | void)[] = [];
test.afterEach(async () => {
  const pending = cleanups.reverse();
  cleanups = [];
  for (const cleanup of pending) await cleanup();
});

async function scratch(): Promise<{ repo: ScratchRepo; store: StoreFixture; journals: string }> {
  const repo = await ScratchRepo.create({ sentinels: false });
  await repo.fixture.write(APP, APP_TEXT);
  await repo.git('add', APP);
  await repo.git('commit', '-q', '-m', 'app');
  const store = await StoreFixture.create();
  const journals = realpathSync(mkdtempSync(join(tmpdir(), 'maws-e3-journals-')));
  cleanups.push(() => rmSync(journals, { recursive: true, force: true }), () => store.dispose(), () => repo.dispose());
  // C10's e2e settings: the directory trusted, and the recordings' default mode as the user's
  writeFileSync(join(store.configHome, '.claude.json'), `${JSON.stringify({ projects: { [repo.root]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
  writeFileSync(join(store.configHome, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
  return { repo, store, journals };
}

async function launch(s: { store: StoreFixture }, fixtures: string[]): Promise<MawsLaunch> {
  const maws = await launchMaws({ env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixtures.join(','), CLAUDE_CONFIG_DIR: s.store.configHome } });
  cleanups.push(() => maws.cleanup());
  await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setSize(1440, 900));
  await expect(maws.page.locator('[data-region="main"]')).toBeVisible();
  return maws;
}

// The parent journal's first turn, which every case's parent starts with.
function parentJournal(cwd: string): SideJournal {
  const journal = new SideJournal(PARENT, cwd);
  journal.turn(FIRST_REPLY);
  return journal;
}

// P3-A (M6): the parent's first turn makes its page through the artifact store, `artifact_create` of the heading page
// (allowed by a rule); `parentPage` finds it in the store by the handle the parent gave it (P3-L M6b: X12's mirrored
// record is gone).
function pageParentJournal(cwd: string): SideJournal {
  const journal = new SideJournal(PARENT, cwd);
  const prompt = journal.prompt();
  journal.mawsToolCall('artifact_create', { id: 'dash', content: HEADING_PAGE, title: 'Dashboard' }, { status: 'created', id: 'dash', version: 1, title: 'Dashboard' }, { asked: false });
  journal.reply(prompt, FIRST_REPLY);
  journal.completed(prompt);
  return journal;
}
async function parentPage(page: Page, parent: string): Promise<{ id: string }> {
  let found: { id: string } | undefined;
  await expect
    .poll(async () => (found = value(await invoke(page, 'artifacts.list', { filter: { appSessionId: parent as AppSessionId } })).artifacts.find((artifact) => artifact.handle === 'dash')) !== undefined, { timeout: 20_000 })
    .toBe(true);
  return found!;
}

// A side thread's journal: its first prompt (the anchored comment), the rename `finishBinding` writes, the reply; then
// one more turn per follow-up.
function threadJournal(sessionId: string, cwd: string, title: string, replies: string[]): SideJournal {
  const journal = new SideJournal(sessionId, cwd);
  const first = journal.prompt();
  journal.rename(title);
  journal.reply(first, replies[0]!);
  journal.completed(first);
  for (const reply of replies.slice(1)) journal.turn(reply);
  return journal;
}

async function begin(build: (cwd: string, dir: string) => string[]): Promise<Case & { parent: string }> {
  const s = await scratch();
  const maws = await launch(s, build(s.repo.root, s.journals));
  const parent = await startParent(maws.page, s.repo);
  return { ...s, maws, page: maws.page, parent };
}

// "+" on the repository's project, the route direct (the replay ignores it; the relay pre-check must not depend on this
// Mac's relay, and the journals' `get_status` verifies it direct, so the side threads forked from it are direct too),
// and the first prompt through C10's start; answers once the first turn's reply is drawn.
async function startParent(page: Page, repo: ScratchRepo): Promise<string> {
  const project = value(await invoke(page, 'session.projects.add', { directory: repo.root }));
  await openProject(page, project.name);
  await newChatIn(page, project.name);
  await expectNewChatInFront(page, project.name); // the word cut (W86): the page's heading for a screen reader alone
  const id = value(await invoke(page, 'session.intent.list', undefined)).intents.at(-1)!.appSessionId;
  value(await invoke(page, 'session.intent.patch', { appSessionId: id, patch: { gateway: 'direct' } }));
  value(await invoke(page, 'session.start', { appSessionId: id, message: { content: FIRST_PROMPT, display: FIRST_PROMPT }, options: {} }));
  await expect(mainRegion(page).locator('[data-transcript-scroller]').getByText(FIRST_REPLY)).toBeVisible({ timeout: 20_000 });
  await expect.poll(async () => value(await invoke(page, 'session.status', { appSessionId: id as never })).turn, { timeout: 10_000 }).toBeNull();
  return id;
}

const mainRegion = (page: Page) => page.locator('[data-region="main"]');
const panelRegion = (page: Page) => page.locator('[data-region="panel"]');

// The session's chat in front in its space, reached through its sidebar row.
async function showSession(page: Page, id: string): Promise<void> {
  await showChat(page, id);
  await page.mouse.move(700, 450); // off the sidebar: its hover card would cover what follows
  await expect(mainTabById(page, `session:${await addressed(page, id)}`)).toHaveAttribute('aria-selected', 'true');
}

// Files in the panel, the repository expanded down to `relative`, and its tab opened; answers the viewer. UX wave U6b-1
// (docs/doperpowers/plans/2026-11-14-ux-wave-U6b-1-file-beside-chat.md, Interfaces §G): the file opens beside the chat,
// as a tab of Files in the side column.
async function openFile(page: Page, repo: ScratchRepo, relative: string): Promise<Locator> {
  await openSurface(page, 'Files');
  const files = surface(page, 'files');
  const row = (path: string) => files.locator(`[data-tool="files"] [role="treeitem"][data-kind][data-path="${path}"]`);
  let at = repo.root;
  for (const segment of ['', ...relative.split('/').slice(0, -1)]) {
    at = segment ? `${at}/${segment}` : at;
    await expect(row(at)).toBeVisible();
    if ((await row(at).getAttribute('aria-expanded')) !== 'true') await row(at).click();
    await expect(row(at)).toHaveAttribute('aria-expanded', 'true');
  }
  await row(repo.path(relative)).click();
  await expect(sideColumn(page).locator(`[data-file-viewer][data-path="${repo.path(relative)}"]`), `${relative} beside the chat`).toBeVisible();
  const viewer = page.locator(`[data-file-viewer][data-path="${repo.path(relative)}"]`);
  await expect(viewer.locator('.cm-line').first()).toBeVisible();
  return viewer;
}

// The comment mark of `line` (shown while its gutter is hovered), clicked; answers E3's sheet.
async function commentOn(page: Page, viewer: Locator, line: number): Promise<Locator> {
  const mark = viewer.locator(`.cm-comment-mark[aria-label="Comment on line ${line}"]`);
  await expect(mark).toBeAttached();
  await clickRevealed(mark.locator('xpath=..'), mark);
  const sheet = page.getByRole('dialog', { name: `Comment on app.ts:${line}` });
  await expect(sheet).toBeVisible();
  return sheet;
}

// The side thread of `parent` whose record exists (its setup creates it before the engine runs).
async function sideThreadOf(page: Page, parent: string, openedBy: 'comment' | 'btw'): Promise<string> {
  let child = '';
  await expect
    .poll(async () => {
      const records = value(await invoke(page, 'session.list', {})).sessions;
      child = records.find((r) => r.lineage?.kind === 'side-thread' && r.lineage.parentAppSessionId === parent && r.lineage.openedBy === openedBy)?.appId ?? '';
      return child;
    }, { timeout: 20_000 })
    .not.toBe('');
  return child;
}

// The gutter's comment on line 3 sent to a side thread, through to the thread's first reply in the pane.
async function openThreadFromGutter(c: Case & { parent: string }): Promise<{ child: string; pane: Locator }> {
  const { page, repo } = c;
  const viewer = await openFile(page, repo, APP);
  const sheet = await commentOn(page, viewer, 3);
  await sheet.getByRole('textbox', { name: 'Comment' }).fill(COMMENT);
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet, 'the sheet closes once the thread starts').toHaveCount(0);
  const child = await sideThreadOf(page, c.parent, 'comment');
  const pane = panelRegion(page).locator(`[data-side-thread-view="${await addressed(page, child)}"]`);
  await expect(pane, 'the Side pane opens on the new thread').toBeVisible();
  // UX wave U8b: the Side pane's tab comes into view in Files' place (one tab in view per group); Files stays a tab
  await expect(surface(page, 'files'), 'Files is out of view').toHaveCount(0);
  await expect(pane.getByText(CHILD_REPLY)).toBeVisible({ timeout: 20_000 });
  return { child, pane };
}

const fileAnchor = (repo: ScratchRepo, line: number) => ({ kind: 'file-line' as const, locator: `${repo.path(APP)}#L${line}`, label: `app.ts:${line}`, path: repo.path(APP), line });

// ---- UX wave U5b (M6): comments on lines in Review ----------------------------------------------------------------------
// docs/doperpowers/plans/2026-11-15-ux-wave-U5b-review-source-control.md, A6: the agent's change over two files of the
// scratch repository (src/app.ts's line 3 rewritten; src/total.ts a line added), commented on in Review's stack.

const TOTAL = 'src/total.ts';
const TOTAL_TEXT = 'export function sumOf(items: { price: number }[]): number {\n  return items.reduce((sum, item) => sum + item.price, 0);\n}\n';
const OLD_TOTAL_LINE = APP_TEXT.split('\n')[2]!; // app.ts's line 3 as committed, removed by the change
const ROUNDING_LINE = 'export const rounding = 2;'; // total.ts's line 4, added
const COMMENT_REMOVED = 'Why was the reduce dropped here?';
const COMMENT_ADDED = 'Should rounding come from the settings?';
const REVIEW_REPLY = 'Read both comments: the reduce moved into sumOf, and rounding will come from the settings.';

// The anchor Review makes for a line (`reviewLineAnchor`): the absolute path and the line, `side: 'old'` for a removed one.
const reviewAnchor = (repo: ScratchRepo, path: string, line: number, side: 'old' | 'new') => ({
  kind: 'file-line' as const,
  locator: `${repo.path(path)}#L${line}`,
  label: `${basename(path)}:${line}`,
  path: repo.path(path),
  line,
  ...(side === 'old' && { side: 'old' as const }),
});

// The add button the diff library draws on a line of Review while the line is hovered, pressed (the library acts on the
// press); answers the comment card it opens under the line.
async function commentOnLine(review: Locator, path: string, side: 'old' | 'new', line: number): Promise<Locator> {
  const body = review.locator(`[data-review-file="${path}"] [data-review-body]`);
  const numbered = `[data-line-${side}-num="${line}"]`;
  const row = body.locator('tr').filter({ has: review.page().locator(numbered) }).first();
  await clickRevealed(body.locator(numbered).first(), row.locator(`[data-add-widget="${side}"] button`));
  const card = review.getByRole('dialog', { name: `Comment on ${basename(path)}:${line}` });
  await expect(card).toBeVisible();
  return card;
}

test.describe('side threads and /btw (E3)', () => {
  test('2. Side thread: a comment on a line forks the parent into the Side pane, answers there and sums itself up in the parent, whose conversation receives nothing; then two comments in Review, one on a removed line, go to main as one message quoting each line', async () => {
    test.setTimeout(150_000);
    const c = await begin((cwd, dir) => {
      const parent = parentJournal(cwd);
      parent.turn(REVIEW_REPLY); // the two Review comments, sent to main as one message
      return [parent.write(dir, 'parent'), threadJournal(CHILD, cwd, 'app.ts:3', [CHILD_REPLY, CHILD_REPLY_2]).write(dir, 'thread')];
    });
    const { page, maws, repo, parent } = c;
    // P4-R8: the app's MCP servers, set after the parent launched, reach the thread's launch (the next one) alone
    value(await invoke(page, 'settings.set', { engine: { mcpServers: [{ name: 'notion', type: 'http', url: 'https://mcp.notion.com/mcp' }] } }));
    const { child, pane } = await openThreadFromGutter(c);

    await test.step('the thread: its line, its comment, and a fork of the parent under the pinned id', async () => {
      await expect(pane.getByRole('button', { name: 'Open app.ts:3' })).toBeVisible();
      await expect(pane.locator('[data-chip="anchor"]')).toHaveText('app.ts:3');
      await expect(pane.getByText(COMMENT, { exact: true })).toBeVisible();
      const record = value(await invoke(page, 'session.get', { appSessionId: child as never }));
      expect(record?.lineage).toEqual({ kind: 'side-thread', parentAppSessionId: parent, parentEngineSessionId: PARENT, anchor: fileAnchor(repo, 3), openedBy: 'comment' });
      const spawn = spawnRow(maws, child);
      expect(spawn.cwd).toBe(repo.root);
      const args = spawn.args!;
      expect(args.slice(args.indexOf('--resume'), args.indexOf('--resume') + 2)).toEqual(['--resume', PARENT]);
      expect(args).toContain('--fork-session');
      expect(args[args.indexOf('--session-id') + 1]).toBe(CHILD);
      expect(args[args.indexOf('--permission-mode') + 1], "the parent's mode").toBe(record!.permissionMode.requested);
      expect(JSON.parse(args[args.indexOf('--mcp-config') + 1]!), "the app's MCP servers (P4-R8)").toEqual({ mcpServers: { notion: { type: 'http', url: 'https://mcp.notion.com/mcp' } } });
      expect(spawnRow(maws, parent).args, 'the parent launched before the setting').not.toContain('--mcp-config');
      const first = writtenUsers(maws, child);
      expect(first).toHaveLength(1);
      expect(first[0]!.frame.message!.content).toEqual([{ type: 'text', text: anchoredMessage({ anchor: fileAnchor(repo, 3), text: COMMENT, destination: 'thread', screenshot: false }) }]);
    });

    await test.step('the thread’s own composer sends to the thread, and the parent’s one row follows it', async () => {
      await showSession(page, parent);
      const row = mainRegion(page).locator(`[data-side-thread="${await addressed(page, child)}"]`);
      await expect(row).toContainText(`Side thread on app.ts:3 finished: ${CHILD_REPLY}`);
      await pane.getByRole('textbox', { name: 'Message' }).click();
      await page.keyboard.type(CHILD_FOLLOW_UP);
      await pane.locator('[data-submit-state]').click();
      await expect(pane.getByText(CHILD_REPLY_2)).toBeVisible({ timeout: 20_000 });
      await expect(row).toContainText(`Side thread on app.ts:3 finished (2 turns): ${CHILD_REPLY_2}`);
      await expect(mainRegion(page).locator('[data-side-thread]'), 'one row per thread').toHaveCount(1);
      expect(writtenUsers(maws, child)).toHaveLength(2);
      expect(writtenUsers(maws, parent), 'the main conversation received no message').toHaveLength(1);
    });

    await test.step('Review: two comments on two files, sent to main as one message', async () => {
      await repo.fixture.write(TOTAL, TOTAL_TEXT);
      await repo.git('add', TOTAL);
      await repo.git('commit', '-q', '-m', 'total');
      writeFileSync(repo.path(APP), APP_TEXT.replace(OLD_TOTAL_LINE, 'export const total = sumOf(items);'));
      writeFileSync(repo.path(TOTAL), `${TOTAL_TEXT}${ROUNDING_LINE}\n`);
      await openSurface(page, 'Review');
      const review = surface(page, 'review').locator('[data-review]');
      await expect(review.locator('[data-chip="uncommitted"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 20_000 });
      for (const path of [APP, TOTAL]) await expect(review.locator(`[data-review-file="${path}"] [data-review-body] table`).first()).toBeVisible({ timeout: 20_000 });

      const first = await commentOnLine(review, APP, 'old', 3);
      await expect(first.getByRole('checkbox', { name: 'Send to main' }), 'Review asks for main').toBeChecked();
      await first.getByRole('textbox', { name: 'Comment' }).fill(COMMENT_REMOVED);
      const second = await commentOnLine(review, TOTAL, 'new', 4);
      await second.getByRole('textbox', { name: 'Comment' }).fill(COMMENT_ADDED);
      await second.getByRole('button', { name: 'Send 2 comments', exact: true }).click();
      await expect.poll(() => writtenUsers(maws, parent).length, { timeout: 20_000 }).toBe(2);
      const removed = reviewAnchor(repo, APP, 3, 'old');
      const added = reviewAnchor(repo, TOTAL, 4, 'new');
      // ticket 733a (S2): each quoted line inside a pasted segment of the session's own id
      const tag = pastedTagId(PARENT);
      expect(writtenUsers(maws, parent)[1]!.frame.message!.content).toEqual([
        {
          type: 'text',
          text: commentsMessage(
            [
              { anchor: removed, text: quotedComment(removed, OLD_TOTAL_LINE, COMMENT_REMOVED, tag), screenshot: false },
              { anchor: added, text: quotedComment(added, ROUNDING_LINE, COMMENT_ADDED, tag), screenshot: false },
            ],
            'main',
          ),
        },
      ]);
      // the transcript: one message, two chips, the two quoted lines as code, the removed one under its caption
      const main = mainRegion(page);
      await expect(main.locator('[data-transcript-scroller]').getByText(REVIEW_REPLY)).toBeVisible({ timeout: 20_000 });
      const bubble = main.locator('[data-bubble]').filter({ hasText: COMMENT_REMOVED });
      await expect(bubble, 'one message').toHaveCount(1);
      await expect(bubble).toContainText(COMMENT_ADDED);
      await expect(bubble.locator('[data-chip="anchor"]')).toHaveText(['app.ts:3', 'total.ts:4']);
      await expect(bubble.locator('code')).toHaveText([OLD_TOTAL_LINE, ROUNDING_LINE]);
      await expect(bubble, 'the removed line under its caption').toContainText(/Before the change:\s*export const total = items\.reduce/);
    });
    expect(maws.consoleErrors()).toEqual([]);
  });

  // The session's side chat card (UX waves U4a and U4b, O-20): with the card column shown for the session, at its foot. Its
  // other place, its size, its fold and its bounds are the unit tests' (Shell.test.tsx, BtwCard.test.tsx, BtwCard.size.test.tsx).
  test('5. /btw: the side question goes to the engine beside the conversation and answers in the session’s side chat card, with history; nothing reaches the main transcript; Continue as a side thread forks one', async () => {
    test.setTimeout(120_000);
    const c = await begin((cwd, dir) => {
      const parent = parentJournal(cwd);
      parent.sideQuestions(SIDE_QUESTION_ROWS);
      parent.sideQuestions(SIDE_FOLLOW_UP_ROWS);
      return [parent.write(dir, 'parent'), threadJournal(PROMOTED, cwd, 'Side question', [PROMOTED_REPLY]).write(dir, 'promoted')];
    });
    const { page, maws, parent } = c;
    const main = mainRegion(page);
    const composer = main.getByRole('textbox', { name: 'Message' });
    await expect(sessionCards(page), 'the card column is drawn for the session at this window’s width').toBeVisible();
    const foot = sessionCards(page).locator('[data-btw-card="foot"]');

    // UX wave U4a (M7's fix; `openSideQuestions`): a bare `/btw` picked from the palette opens the session's side chat
    // card with its field focused, before any question (the widgets harness mounts no card: `e2e/widgets.spec.ts`
    // proves the hand-off there)
    await composer.click();
    await page.keyboard.type('/btw');
    await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/btw');
    await page.keyboard.press('Enter');
    await expect(foot).toBeVisible();
    await expect(main.locator('[data-btw-card="corner"]'), 'the card is drawn once, at the column’s foot').toHaveCount(0);
    await expect(foot.getByRole('textbox', { name: 'Ask a side question' })).toBeFocused();
    expect(writtenControls(maws, parent, 'side_question'), 'nothing asked yet').toEqual([]);
    await composer.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.press('Backspace');
    await expect(composer).toHaveText('');

    // typed: asked, the composer cleared, the session's card shows it answered
    await page.keyboard.type(`/btw ${SIDE_QUESTION}`);
    await page.keyboard.press('Enter');
    await expect(composer).toHaveText('');
    await expect(foot.locator('[data-side-exchange]').first()).toContainText(SIDE_QUESTION);
    await expect(foot.locator('[data-side-exchange="answered"]').first()).toContainText('ZEBRA');
    expect(writtenControls(maws, parent, 'side_question').map((r) => r.frame.request)).toEqual([{ subtype: 'side_question', question: SIDE_QUESTION }]);

    // a second question carries the first exchange as history
    await foot.getByRole('textbox', { name: 'Ask a side question' }).fill(SIDE_FOLLOW_UP);
    await foot.getByRole('textbox', { name: 'Ask a side question' }).press('Enter');
    await expect(foot.locator('[data-side-exchange="answered"]')).toHaveCount(2);
    expect(writtenControls(maws, parent, 'side_question')[1]!.frame.request).toEqual({ subtype: 'side_question', question: SIDE_FOLLOW_UP, history: [{ question: SIDE_QUESTION, response: 'ZEBRA' }] });
    await expect(main.locator('[data-bubble]'), 'the main transcript gained no row').toHaveCount(1);

    // Continue as thread: a fork whose first prompt lists the exchanges, shown in the Side pane
    await foot.getByRole('button', { name: 'Continue as thread' }).click(); // the word cut (P409)
    const promoted = await sideThreadOf(page, parent, 'btw');
    const thread = panelRegion(page).locator(`[data-side-thread-view="${await addressed(page, promoted)}"]`);
    await expect(thread.getByText(PROMOTED_REPLY)).toBeVisible({ timeout: 20_000 });
    await expect(thread.locator('[data-side-question]')).toHaveText(SIDE_QUESTION);
    const record = value(await invoke(page, 'session.get', { appSessionId: promoted as never }));
    expect(record?.lineage).toEqual({ kind: 'side-thread', parentAppSessionId: parent, parentEngineSessionId: PARENT, openedBy: 'btw' });
    expect(spawnRow(maws, promoted).args).toContain('--fork-session');
    const firstPrompt = String((writtenUsers(maws, promoted)[0]!.frame.message!.content as { text: string }[])[0]!.text);
    expect(firstPrompt).toContain(`Q: ${SIDE_QUESTION}\nA: ZEBRA`);
    expect(firstPrompt).toContain(`Q: ${SIDE_FOLLOW_UP}\nA: zebra`);
    expect(writtenUsers(maws, parent), 'nothing written to the main conversation').toHaveLength(1);
    expect(maws.consoleErrors()).toEqual([]);
  });

  // ---- P2-E1 (M5): the thread updates the page it comments on (P2-E1 document, acceptance 7, with 3, 4 and 6) ---------

  test('12. the thread updates the page it comments on: Allow in the card, the parent’s artifact one version longer and nothing under the thread, the viewer on v2 with the card open and pinned; moved to the Side pane, the thread comes back to its card by “Show in artifact”', async () => {
    test.setTimeout(150_000);
    // the thread's journal is written again once the record and the parent's runtime id exist (its launch reads it then)
    // P3-A (M6): the parent made its page through the artifact store (its create allowed by a rule), so the thread can
    // read it and publish over it
    const c = await begin((cwd, dir) => [pageParentJournal(cwd).write(dir, 'parent'), updateJournal(cwd, {}).write(dir, 'thread')]);
    const { page, maws, parent, repo } = c;
    const { card, record } = await commentOnHeading(c);
    const viewer = panelRegion(page).locator('[data-artifact-viewer]');
    const hero = viewer.frameLocator('[data-artifact-frame="html"]').locator('#hero');
    updateJournal(repo.root, { status: 'published', id: 'dash', deliverableId: record.id, version: 2, title: 'Dashboard', changed: ['index.html'], ownerAppSessionId: parent }).write(c.journals, 'thread');
    await card.getByRole('textbox', { name: 'Comment' }).fill(CARD_COMMENT);
    await card.getByRole('button', { name: 'Send' }).click();
    await expect(card).toHaveAttribute('data-card-phase', 'thread', { timeout: 20_000 });
    const child = await sideThreadOf(page, parent, 'comment');

    // the thread reads the page (allowed by a rule) and asks to publish over it: C7's request card inside the card and the
    // strip, then Allow there
    const request = card.locator('[data-request-end] [data-request-card]'); // UX wave U1b: at the thread transcript's end
    await expect(request.getByRole('button', { name: 'Allow once', exact: true }), 'the loaded permission card').toBeVisible({ timeout: 20_000 });
    await expect(card.locator('[data-needs-you]')).toContainText('Waiting for your permission');
    // P3-F (a diagnostic, not a fix): the request's identity and the public pending state are read before the two clicks
    // (so they follow each other as before), and again, collected alongside the poll and never awaited before it, from the
    // one Allow click; a failure below carries both and a third reading, by which the answer's path (card, event,
    // attention item, journal) can be told from where it stopped
    const evidenceFrom = Date.now();
    const pending = await allowEvidence(c, child, request, evidenceFrom);
    await request.getByRole('button', { name: 'Allow once', exact: true }).click();
    // started at the click, not awaited here: the 20 s poll below runs from the click, so these reads (each may take
    // seconds) cannot lengthen it, and a handler keeps a rejection from going unhandled while the poll runs
    const afterAllow = allowEvidence(c, child, request, evidenceFrom).catch((error: unknown) => ({ unreadable: String(error).slice(0, 200) }));

    // the host served the call against the parent's artifact: two versions long, the thread's the second (P3-L M6b: the
    // store's versions)
    const rows = () => journal(maws, child) as unknown as Parameters<typeof mcpCalls>[0];
    const served = () => {
      const call = mcpCalls(rows()).find((entry) => entry.name === 'artifact_publish');
      const result = call ? mcpResultOf(rows(), call.requestId) : null;
      return result ? (JSON.parse(resultText(result)) as Record<string, unknown>) : null;
    };
    try {
      await expect.poll(served, { timeout: 20_000 }).toMatchObject({ status: 'published', id: 'dash', deliverableId: record.id, version: 2, ownerAppSessionId: parent });
    } catch (error) {
      const [afterAllowReading, final] = await Promise.all([afterAllow, allowEvidence(c, child, request, evidenceFrom)]);
      const seen = Object.entries({ pending, afterAllow: afterAllowReading, final }).map(([label, reading]) => `  ${label}: ${JSON.stringify(reading)}`);
      throw new Error(
        `case 12: the thread's artifact_publish was not served as expected within 20 s of its single Allow click (side thread ${child}, engine session ${CHILD}; ids and statuses only; ms counts from just before the first reading to the start of each):\n${seen.join('\n')}\n${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    const { versions } = value(await invoke(page, 'artifacts.versions', { artifactId: record.id }));
    const stored = [...versions].sort((a, b) => a.seq - b.seq);
    expect(await Promise.all(stored.map(async (v) => readFileSync(value(await invoke(page, 'library.content', { artifactId: record.id, revision: v.seq })).path, 'utf8')))).toEqual([HEADING_PAGE, HEADING_PAGE_V2]);
    expect(stored.map((v) => v.actor)).toEqual([{ kind: 'session', appSessionId: parent }, { kind: 'session', appSessionId: child }]);

    // the parent's viewer, on the latest, moves to v2; the card stays open in thread phase, pinned under the heading in the
    // new frame, and the thread's reply arrives in it
    await expect(viewer).toHaveAttribute('data-version', '2', { timeout: 20_000 });
    await expect(hero).toHaveText(HERO_V2);
    await expect(card).toHaveAttribute('data-card-phase', 'thread');
    await expect.poll(() => pinnedUnder(hero, card), { message: 'the card 4 px under the v2 heading, at its left', timeout: 10_000 }).toBe(true);
    await expect(card.getByText(CARD_UPDATED)).toBeVisible({ timeout: 20_000 });

    await expect(card.locator('section.transcript-artifact [data-artifact-heading]')).toHaveText('Updated artifact Dashboard · v2');
    await expect(surface(page, 'artifacts')).toBeVisible();
    await expect(surface(page, 'side'), 'no Side surface').toHaveCount(0);

    // the parent's row opens the thread in the Side pane, in the page's place; "Show in artifact" there brings the page
    // back with the card on the same thread, kept open and pinned at the element found again (`below`: a card not pinned
    // stands in the corner)
    await mainRegion(page).locator(`[data-side-thread="${await addressed(page, child)}"]`).getByRole('button', { name: 'Open' }).click();
    const pane = panelRegion(page).locator(`[data-side-thread-view="${await addressed(page, child)}"]`);
    await expect(pane.getByText(CARD_UPDATED)).toBeVisible({ timeout: 20_000 });
    await expect(card, 'one place draws the thread').toHaveCount(0);
    await pane.getByRole('button', { name: 'Show in artifact' }).click();
    await expect(card.getByText(CARD_UPDATED)).toBeVisible({ timeout: 20_000 });
    await expect(card).toHaveAttribute('data-card-phase', 'thread');
    await expect(card).toHaveAttribute('data-placement', 'below', { timeout: 10_000 });
    await expect(surface(page, 'side'), 'the page in the Side pane’s place').toHaveCount(0);
    expect(writtenUsers(maws, parent), 'the main conversation received nothing').toHaveLength(1);
    expect(maws.consoleErrors()).toEqual([]);
  });
});

// P3-F, case 12's diagnostic: one reading of the thread's permission round, as bounded identities and statuses: the request
// card's own DOM (its request id, busy, the Allow once button's state and place, any alert or status text),
// the thread's status, its permission events, its permission attention items and the host's journal (the engine's asks,
// the host's answers, the `maws` calls and whether each was answered, the troubles the host noted). Never an input or a
// payload. Reads only: nothing here clicks, answers, focuses or waits, and a source that cannot be read says so in its
// place, so the reading cannot fail the case itself. `ms` is the reading's start, counted from `from` (a Date.now()).
async function allowEvidence(c: Case, child: string, request: Locator, from: number): Promise<Record<string, unknown>> {
  const { page, maws } = c;
  const id = child as never;
  const read = async <T>(source: () => T | Promise<T>): Promise<T | { unreadable: string }> => {
    try {
      return await source();
    } catch (error) {
      return { unreadable: String(error).slice(0, 200) };
    }
  };
  type Wire = {
    type?: string;
    request_id?: string;
    request?: { subtype?: string; tool_name?: string; tool_use_id?: string };
    response?: { subtype?: string; request_id?: string; response?: { behavior?: string } };
    event?: string;
    requestId?: string;
    expected?: string;
    got?: string;
    message?: string;
  };
  const wire = (row: JournalRow): Wire => row.frame as unknown as Wire;
  const troubles = new Set(['replay_mismatch', 'write_failed', 'transport_error']);
  return {
    ms: Date.now() - from,
    card: await read(() =>
      request.evaluateAll((roots) =>
        roots.map((root) => {
          // U1a §D: the button by its name, its key hint (hidden from the accessibility tree) left out
          const named = (button: HTMLButtonElement) =>
            Array.from(button.childNodes)
              .filter((node) => !(node instanceof HTMLElement && node.getAttribute('aria-hidden') === 'true'))
              .map((node) => node.textContent ?? '')
              .join('')
              .trim();
          const allow = Array.from(root.querySelectorAll('button')).find((button) => named(button) === 'Allow once');
          const box = allow?.getBoundingClientRect();
          return {
            requestCard: root.getAttribute('data-request-card'),
            busy: root.getAttribute('aria-busy'),
            allow: allow && box ? { disabled: allow.disabled, focused: allow === document.activeElement, x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.width), h: Math.round(box.height) } : null,
            alert: Array.from(root.querySelectorAll('[role="alert"]')).map((node) => `${node.textContent ?? ''} | ${document.getElementById(node.querySelector('[aria-describedby]')?.getAttribute('aria-describedby') ?? '')?.textContent ?? ''}`.slice(0, 200)),
            status: Array.from(root.querySelectorAll('[role="status"]')).map((node) => (node.textContent ?? '').slice(0, 80)),
          };
        }),
      ),
    ),
    status: await read(async () => {
      const s = value(await invoke(page, 'session.status', { appSessionId: id }));
      return { process: s.process, engineState: s.engineState, engineSessionId: s.engineSessionId, launchId: s.launchId, turn: s.turn?.id ?? null, exit: s.exit && { code: s.exit.code, signal: s.exit.signal, reason: s.exit.reason } };
    }),
    events: await read(async () => {
      const snapshot = value(await invoke(page, 'session.events', { appSessionId: id, afterSeq: null, limit: null }));
      return {
        lastSeq: snapshot.lastSeq,
        requested: ofKind(snapshot.events, 'permission.requested').map((e) => ({ requestId: e.requestId, toolUseId: e.toolUseId, tool: e.toolName })),
        resolved: ofKind(snapshot.events, 'permission.resolved').map((e) => ({ requestId: e.requestId, behavior: e.behavior, by: e.resolvedBy })),
      };
    }),
    attention: await read(async () =>
      value(await invoke(page, 'attention.list', undefined))
        .filter((item) => item.appSessionId === child && item.kind === 'permission')
        .map((item) => ({ id: item.id, requestId: item.request.requestId, toolUseId: item.request.toolUseId, state: item.state })),
    ),
    journal: await read(() => {
      const rows = journal(maws, child);
      const shared = rows as unknown as Parameters<typeof mcpCalls>[0];
      return {
        asked: rows.filter((r) => r.direction === 'in' && wire(r).request?.subtype === 'can_use_tool').map((r) => ({ requestId: wire(r).request_id, tool: wire(r).request?.tool_name, toolUseId: wire(r).request?.tool_use_id })),
        answered: rows.filter((r) => r.direction === 'out' && wire(r).type === 'control_response').map((r) => ({ requestId: wire(r).response?.request_id, subtype: wire(r).response?.subtype, behavior: wire(r).response?.response?.behavior })),
        calls: mcpCalls(shared).map((call) => ({ requestId: call.requestId, name: call.name, answered: mcpResultOf(shared, call.requestId) !== null })),
        troubles: rows.filter((r) => r.direction === 'meta' && troubles.has(wire(r).event ?? '')).map((r) => ({ event: wire(r).event, requestId: wire(r).requestId, expected: wire(r).expected, got: wire(r).got, message: wire(r).message?.slice(0, 200) })),
        meta: metaEvents(shared).slice(-8),
      };
    }),
  };
}

// P2-E1 (M5): a side thread that updates its parent's page: the anchored prompt, the rename, the update (P3-A M6:
// `artifact_read` of the page, allowed by a rule, then `artifact_publish` of the new page from the revision the read
// returned, the parent's create following the seeded defaults (Decision Log 67); asked, allowed, served by the host), the reply. `answer`
// is the JSON the engine's tool result carries (the host's own answer is what the replay checks and the test reads).
function updateJournal(cwd: string, answer: Record<string, unknown>): SideJournal {
  const thread = new SideJournal(CHILD, cwd);
  const prompt = thread.prompt();
  thread.rename(HERO);
  thread.mawsToolCall('artifact_read', { artifact: 'dash' }, { status: 'read', id: 'dash', kind: 'html', revision: 1 }, { asked: false });
  thread.mawsToolCall('artifact_publish', { artifact: 'dash', baseRevision: FIRST_CREATED_REVISION, files: { 'index.html': HEADING_PAGE_V2 } }, answer); // Decision Log 67: the real read's fresh base.
  thread.reply(prompt, CARD_UPDATED);
  thread.completed(prompt);
  return thread;
}

// The card 4 px under the element's bottom edge, at its left (D4's below placement).
async function pinnedUnder(element: Locator, card: Locator): Promise<boolean> {
  const [box, placed] = [await element.boundingBox(), await card.boundingBox()];
  return box !== null && placed !== null && Math.abs(placed.y - (box.y + box.height + 4)) <= 1 && Math.abs(placed.x - box.x) <= 1;
}

// P2-E1: the page whose heading a comment is made on, in the parent's Artifacts viewer.
const HEADING_PAGE =
  '<!doctype html><html><head><meta charset="utf-8"><title>Dashboard</title></head><body style="margin:0;font:16px system-ui;background:#ffffff;color:#1b1b1b">' +
  '<h1 id="hero" style="margin:0;padding:32px 24px;background:#e3f2fd">Sales overview</h1>' +
  '<p class="lead" style="padding:0 24px">Revenue by region, third quarter.</p></body></html>';
const HERO = 'Dashboard v1 › h1#hero “Sales overview”';
const HERO_V2 = 'Sales overview, larger';
const HEADING_PAGE_V2 = HEADING_PAGE.replace('padding:32px 24px;', 'padding:32px 24px;font-size:48px;').replace('>Sales overview<', `>${HERO_V2}<`);
const CARD_COMMENT = 'Make the heading larger.';
const CARD_UPDATED = 'The heading now reads “Sales overview, larger” at 48 px: version 2 of the page.';

// The parent's page opened from the Artifacts tool's list, then Comment and the heading clicked: answers the composing
// card and the page.
async function commentOnHeading(c: Case & { parent: string }): Promise<{ card: Locator; record: { id: string } }> {
  const { page, parent } = c;
  const record = await parentPage(page, parent);
  await hideSurfaces(page);
  await openSurface(page, 'Artifacts');
  const panel = surface(page, 'artifacts');
  await panel.locator(`[data-artifacts-list] [data-artifact-row][data-artifact-id="${record.id}"]`).click();
  const viewer = panel.locator('[data-artifact-viewer]');
  const frame = await frameAt(page, await pageUrlOf(page, record.id, 1));
  await expect(frame.locator('#hero')).toHaveText('Sales overview');
  await panel.locator('[data-editor-header]').getByRole('button', { name: 'Comment', exact: true }).click();
  await expect(viewer.locator('[data-picking]')).toBeVisible();
  const box = (await viewer.locator('[data-artifact-frame="html"]').boundingBox())!;
  await page.mouse.click(box.x + 60, box.y + 30);
  const card = viewer.locator('[data-comment-card]');
  await expect(card).toHaveAttribute('data-card-phase', 'composing');
  await expect(card).toHaveAttribute('data-anchor-locator', '#hero');
  return { card, record };
}
