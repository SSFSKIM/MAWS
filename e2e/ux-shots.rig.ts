// docs/doperpowers/specs/2026-12-21-workstation-ux-design.md. A photographic walk, not a pixel gate.
// On a Mac, pnpm install and scripts/e2e-build.sh plain in each checkout. From the checkout with this rig:
//   UX_BUILD=/absolute/before-checkout UX_OUT=/absolute/before pnpm exec playwright test -c playwright.ux.config.ts
//   UX_OUT=/absolute/after pnpm exec playwright test -c playwright.ux.config.ts
// UX_BUILD selects another checkout as a before build. UX_CANDIDATE=/absolute/MAWS.app instead runs every
// renewal assertion on the package. Use a fresh output directory for each run.
// One scratch profile, production renderer and index, no live engine. Project names, sidebar titles, extra one-line
// histories, unread marks and unsent draft are staged. Recorded input: the first three turns of sheet-live (including
// the North Quay answer), plus two protocol journals with C7's handshake adaptations. Neither request is answered.
// Disk and journal sessions are independent: the historical questions in the transcript are NOT pending requests.
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { AppSessionId } from '../src/shared/graph/ids';
import { isolatedGitEnv } from '../test/support/git-env';
import { addressed } from './support/address';
import { askWaitJournal, invoke, launchReady, stopPendingJournal, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { clearToasts, fixtureRows, seedTranscripts } from './support/maws-tools';
import { menu } from './support/menu';
import { README } from './support/sheet-live-terminal';
import { activeMainTab, moveSideTab, openSurface } from './support/shell';
import { newChatIn, openProject, sidebarRow } from './support/sidebar';

const OUT = process.env.UX_OUT ?? '';
const BUILD = process.env.UX_BUILD;
const REFERENCES = process.env.UX_REFERENCES === '1';
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const DRAFT = 'North Quay 노선부터 확인해 주세요. Flag missing departures and suggest a test for the CSV importer.';
const REVIEW = 'Choose the beta files';
const QUESTION = 'Pick a fruit for the demo';
const APPROVAL = 'Check workspace writes';

function seed(root: string, config: string) {
  const harbour = join(root, 'Harbour');
  const orchard = join(root, 'Orchard');
  const relay = join(root, 'Relay');
  const directories = [harbour, orchard, relay];
  for (const cwd of directories) {
    mkdirSync(cwd);
    execFileSync('/usr/bin/git', ['init', '-q', '-b', 'main'], { cwd, env: isolatedGitEnv() });
  }
  const projects = Object.fromEntries(directories.map((dir) => [dir, { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true }]));
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects }));
  // Recreate the two project files from support/sheet-live-terminal.ts, not its plugin or live session.
  writeFileSync(join(harbour, 'README.md'), README);
  writeFileSync(join(harbour, 'routes.csv'), 'route,from,to\nR1,North Quay,Isle Pier\n');

  const [timetable, , review] = seedTranscripts(config, harbour, ['Weekend timetable', 'Clean up route names', REVIEW]);
  const [palette, , question] = seedTranscripts(config, orchard, ['Compare label colours', 'Preview the picker', 'Compare picker layouts']);
  const [, , approval] = seedTranscripts(config, relay, ['Retry failed uploads', 'Trace a dropped event', 'Check queue limits']);
  const transcript = readFileSync(join(REPO_ROOT, 'test/fixtures/sheet-live/session.jsonl'), 'utf8').trim().split('\n');
  const end = transcript.findIndex((line) => line.includes('Withdraw q4 from your sheet'));
  if (end < 1) throw new Error('sheet-live: expected the turn boundary before the withdrawal');
  const rows = transcript.slice(0, end).map((line) => {
    const row = JSON.parse(line) as Record<string, unknown>;
    if ('cwd' in row) row.cwd = harbour;
    if ('sessionId' in row) row.sessionId = review;
    return JSON.stringify(row);
  });
  writeFileSync(join(config, 'projects', harbour.replace(/[^a-zA-Z0-9]/g, '-'), `${review}.jsonl`), rows.join('\n') + '\n');
  if (REFERENCES) seedChanges(config, harbour, review);
  return { directories, harbour, orchard, relay, review, question, approval, timetable, palette };
}

// Optional independent walk for #769/12: UX_REFERENCES=1 with the same empty UX_OUT.
// Adapt the synthetic edit journal to the on-disk format read by the production index.
// No command in the fixture is executed. Only the selected file needs a working copy.
function seedChanges(config: string, cwd: string, sessionId: string) {
  const fixture = 'test/fixtures/transcript/edit-and-receipt.jsonl';
  const rows: string[] = [];
  let parentUuid: string | null = null;
  for (const row of fixtureRows(fixture)) {
    const frame = JSON.parse(JSON.stringify(row.frame).replaceAll('/tmp/maws-synth-edit-and-receipt', cwd)) as {
      type: string; message: unknown; tool_use_result?: { filePath?: string; originalFileContents?: string };
    };
    if (frame.type !== 'assistant' && frame.type !== 'user') continue;
    const uuid = randomUUID();
    rows.push(JSON.stringify({ parentUuid, uuid, isSidechain: false, type: frame.type, message: frame.message, toolUseResult: frame.tool_use_result, timestamp: row.at, cwd, sessionId, version: '2.1.283' }));
    parentUuid = uuid;
    if (frame.tool_use_result?.filePath === join(cwd, 'src/store.ts') && frame.tool_use_result.originalFileContents) {
      mkdirSync(join(cwd, 'src'));
      writeFileSync(join(cwd, 'src/store.ts'), frame.tool_use_result.originalFileContents.replaceAll('measure', 'measureRows'));
    }
  }
  writeFileSync(join(config, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), sessionId + '.jsonl'), rows.join('\n') + '\n');
}

async function referenceWalk(maws: MawsLaunch, sessionId: AppSessionId, cwd: string) {
  const { page } = maws;
  const errors: string[] = [];
  page.on('pageerror', (error) => { errors.push(error.message); });
  const file = join(cwd, 'src/store.ts');
  const original = readFileSync(file, 'utf8');
  const question = 'Would this still work with an empty list?';
  await openProject(page, 'Harbour');
  await openSession(page, sessionId);
  const editor = page.locator(`[data-composer="${await addressed(page, sessionId)}"] [contenteditable="true"]`).first();
  await editor.click();
  await page.keyboard.insertText(question);
  await clearToasts(page);
  const review = page.locator(`[data-review-file="${file}"]`);
  const chips = editor.locator('[data-pasted]');
  const capture = async (name: string) => {
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
    });
    await page.screenshot({ path: join(OUT, name + '.png'), scale: 'css', animations: 'disabled' });
  };
  try {
    const entry = page.locator(`button[data-turn-review-path="${file}"]`);
    await expect(entry).toBeVisible();
    await capture('changes');
    await entry.click();
    await expect(review).toBeInViewport();
    await expect(review).toContainText('measureRows');
    await expect(page.locator('[data-review-hunk]:visible')).toHaveText('2 / 3');
    const line = review.locator('[data-line-old-num="3"]').first();
    await line.hover();
    const add = review.locator('[data-review-add-to-chat="old:3"]');
    await expect(add).toBeVisible();
    await capture('review-line');
    await add.click();
    await expect(chips).toHaveCount(1);
    await expect(chips.first()).toContainText('store.ts:3 · before');
    await expect(editor).toBeFocused();
    await review.locator('[data-open-file]').click();
    const viewer = page.locator(`[data-file-viewer][data-path="${file}"]`);
    const code = viewer.locator('.cm-content');
    await expect(code).toContainText('measureRows');
    await code.click();
    await page.keyboard.press('Meta+ArrowUp');
    await page.keyboard.type('// unsaved');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Meta+ArrowUp');
    await page.keyboard.press('Shift+ArrowDown');
    await page.keyboard.press('Shift+ArrowDown');
    await viewer.locator('[data-source-to-chat]').click();
    await expect(chips).toHaveCount(2);
    await expect(chips.last()).toContainText('store.ts:1–2');
    await expect(editor).toContainText(question);
    await expect(editor).toBeFocused();
    await capture('draft-lines');
    await chips.last().getByRole('button').click();
    await expect(page.getByRole('dialog')).toContainText('unsaved');
    await capture('reference');
    await page.keyboard.press('Escape');
    await viewer.locator('[data-back-to-review]').click();
    await expect(review).toBeInViewport();
    await expect(page.locator('[data-review]:visible')).toHaveAttribute('data-scope', 'turn');
    await resize(maws, 960, 760);
    value(await invoke(page, 'settings.set', { theme: 'dark' }));
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(chips).toHaveCount(2);
    const kept = async () => JSON.stringify(value(await invoke(page, 'session.drafts.get', { appSessionId: sessionId })));
    await expect.poll(kept).toContain('// unsaved');
    expect(await kept()).toContain('export const a = measure([1]);');
    await expect.poll(() => entry.evaluate((el) => el.clientWidth >= el.scrollWidth), { message: 'short file names stay readable at 960px' }).toBe(true);
    await capture('review-narrow');
    await review.locator('[data-open-file]').click();
    await expect(code).toContainText('unsaved');
    await chips.first().getByRole('button').click();
    await page.getByRole('button', { name: 'Remove reference' }).click();
    await expect(chips).toHaveCount(1);
    await expect.poll(kept).not.toContain('export const a = measure([1]);');
    const remaining = await kept();
    expect(remaining).toContain('// unsaved');
    expect(remaining).toContain(question);
    expect(readFileSync(file, 'utf8')).toBe(original);
    expect(errors).toEqual([]);
    await expect(editor).toContainText(question);
  } catch (error) {
    await capture('failure');
    if (errors.length) throw new Error(errors.join('; '), { cause: error });
    throw error;
  }
}

async function resize({ app, page }: MawsLaunch, width: number, height: number) {
  // macOS clamps a window to the work area (896 high on a 14-inch display). Keep the exact column widths.
  height = Math.min(height, await page.evaluate(() => screen.availHeight));
  const win = await app.browserWindow(page);
  await win.evaluate((window, size) => window.setContentSize(size.width, size.height), { width, height });
  await win.dispose();
  await expect.poll(() => page.evaluate(() => [innerWidth, innerHeight])).toEqual([width, height]);
}

async function photograph(maws: MawsLaunch, scene: string, check: () => Promise<void>) {
  const { page } = maws;
  await clearToasts(page);
  await page.mouse.move(2, 2);
  for (const [size, width, height] of [['wide', 1440, 900], ['narrow', 960, 760]] as const) {
    await resize(maws, width, height);
    for (const theme of ['light', 'dark'] as const) {
      value(await invoke(page, 'settings.set', { theme }));
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await check();
      await page.evaluate(async () => {
        await document.fonts.ready;
        await new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done())));
      });
      await page.screenshot({ path: join(OUT, `${scene}-${size}-${theme}.png`), scale: 'css', animations: 'disabled' });
    }
  }
  await resize(maws, 1440, 900);
  value(await invoke(page, 'settings.set', { theme: 'light' }));
}

async function openSession(page: Page, appSessionId: AppSessionId) {
  await (await sidebarRow(page, { appSessionId })).click();
  await page.mouse.move(2, 2);
  await expect(page.locator(`[data-composer="${await addressed(page, appSessionId)}"]`)).toBeVisible();
}

async function waitForRequest(page: Page, appSessionId: AppSessionId, kind: 'question' | 'permission') {
  await expect.poll(async () => {
    const items = value(await invoke(page, 'attention.list', undefined));
    return items.some((item) => item.appSessionId === appSessionId && item.kind === kind && ['pending', 'delivered'].includes(item.state));
  }, { message: `the replay still waits for a ${kind}` }).toBe(true);
}

async function journey(maws: MawsLaunch, root: string, data: ReturnType<typeof seed>) {
  const { page, app } = maws;
  page.setDefaultTimeout(15_000);
  await resize(maws, 1440, 900);
  const ids = new Map<string, AppSessionId>();
  await expect.poll(async () => {
    for (const record of value(await invoke(page, 'session.list', {})).sessions) {
      if (record.engineSessionId) ids.set(record.engineSessionId, record.appId);
    }
    return ids.size;
  }, { timeout: 30_000, message: 'all three scratch projects indexed' }).toBe(9);
  for (const directory of data.directories) value(await invoke(page, 'session.projects.add', { directory }));
  for (const id of [data.palette, data.timetable]) {
    value(await invoke(page, 'session.reader.update', { appSessionId: ids.get(id)!, patch: { unread: true } }));
  }

  const approval = ids.get(data.approval)!;
  const question = ids.get(data.question)!;
  const review = ids.get(data.review)!;
  if (REFERENCES) {
    value(await invoke(page, 'session.update', { appSessionId: review, patch: { title: { text: 'Rename measure', source: 'user' } } }));
    return referenceWalk(maws, review, data.harbour);
  }
  for (const [id, kind, cwd, journal, title] of [
    [approval, 'permission', data.relay, stopPendingJournal(root, 'relay'), APPROVAL],
    [question, 'question', data.orchard, askWaitJournal(root, 'orchard'), QUESTION],
  ] as const) {
    await openSession(page, id);
    await launchReady(page, id, journal, { cwd });
    const prompt = fixtureRows(journal).find((r) => r.direction === 'out' && (r.frame as { type?: string }).type === 'user');
    const { message } = prompt!.frame as { message: { content: string } };
    value(await invoke(page, 'session.send', { appSessionId: id, content: message.content }));
    await waitForRequest(page, id, kind);
    // Set the app-side title after replay binds its own engine session id. No write into the held journal.
    value(await invoke(page, 'session.update', { appSessionId: id, patch: { title: { text: title, source: 'user' } } }));
  }
  value(await invoke(page, 'session.update', { appSessionId: review, patch: { title: { text: REVIEW, source: 'user' } } }));
  await openProject(page, 'Harbour');
  await newChatIn(page, 'Harbour');
  const draftTab = await activeMainTab(page).getAttribute('data-tab-id');
  const pane = page.locator('[data-region="main"] [data-pane="0"]');
  const editor = pane.locator('[data-composer] [contenteditable="true"]').first();
  if (!BUILD) await expect(editor).toBeFocused();
  await editor.click();
  await page.keyboard.insertText(DRAFT);
  const checkDraft = async () => {
    await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', draftTab!);
    await expect(pane.locator('[data-project-row]')).toContainText('Harbour');
    await expect(editor).toHaveText(DRAFT);
  };
  await photograph(maws, 'draft', checkDraft);
  if (!BUILD) {
    await pane.getByRole('button', { name: /^Model / }).click();
    await expect(page.locator('[data-model-selector="model"]')).toBeVisible();
    await expect(page.getByRole('menuitemradio').first()).toBeVisible();
    const selected = page.getByRole('menuitemradio', { checked: true });
    await expect(selected).not.toHaveAccessibleName(/1M context\) 1M/);
    await page.screenshot({ path: join(OUT, 'models.png'), scale: 'css', animations: 'disabled' });
    await page.keyboard.press('Escape');
    await pane.getByRole('button', { name: /^Permission mode / }).click();
    await expect(page.getByRole('dialog', { name: 'Permission mode' })).toBeVisible();
    await page.keyboard.press('Escape');
    await checkDraft();
    await editor.focus();
    await page.keyboard.press('ArrowLeft');
  }

  const caret = () => page.evaluate(() => document.getSelection()?.anchorOffset);
  const beforeOverview = await caret();
  await menu(app, 'tab.overview');
  const overview = page.locator('[data-overview-panel]');
  await expect(overview).toBeVisible();
  // On the baseline all cards are mounted. On the redesign, inspect the permission (never its action button).
  const permissionId = await addressed(page, approval);
  const requestRow = overview.locator(`[data-overview-row="${permissionId}"]`);
  await expect(overview).toContainText(APPROVAL);
  if (await requestRow.count()) await requestRow.click();
  await photograph(maws, 'overview', async () => {
    await expect(overview).toContainText(QUESTION);
    await expect(overview).toContainText('Weekend timetable');
    await expect(overview.locator(`[data-card="${permissionId}"]`)).toBeVisible();
    await waitForRequest(page, approval, 'permission');
    await waitForRequest(page, question, 'question');
  });
  if (!BUILD) {
    // Keep the two grant scopes together when both fit on a line.
    const once = await overview.getByRole('button', { name: 'Allow once', exact: true }).boundingBox();
    const lasting = await overview.getByRole('button', { name: 'Always allow in Relay' }).boundingBox();
    if (!once || !lasting || Math.abs(once.y - lasting.y) > 1) throw new Error('Separate deny and allow groups before splitting grant scopes');
    await requestRow.focus();
    await page.keyboard.press('ArrowDown');
    await expect(overview.locator(`[data-card="${await addressed(page, question)}"]`)).toBeVisible();
    await page.keyboard.press('ArrowUp');
    await expect(overview.locator(`[data-card="${permissionId}"]`)).toBeVisible();
  }
  await page.keyboard.press('Escape');
  await expect(overview).toBeHidden();
  await checkDraft();
  if (!BUILD) {
    await expect(editor).toBeFocused();
    await expect.poll(caret).toBe(beforeOverview);
    await waitForRequest(page, approval, 'permission');
    await waitForRequest(page, question, 'question');
  }

  await openSession(page, review);
  const answer = pane.locator('[data-transcript-scroller]').getByText('which files the beta commit should include', { exact: false }).last();
  await expect(answer).toBeVisible();
  if (!BUILD) {
    const call = pane.locator('[data-sheet-call] button[aria-expanded]').last();
    await expect(call).toHaveAttribute('aria-expanded', 'true');
    await call.click();
    await expect(call).toHaveAttribute('aria-expanded', 'false');
    await call.click();
    await expect(call).toHaveAttribute('aria-expanded', 'true');
    await expect(answer).toBeVisible();
  }
  await menu(app, 'surface.files');
  const files = page.locator('[data-region="panel"]:not([inert]) [data-surface="files"]');
  const tree = files.locator('[role="treeitem"][data-kind="root"]').first();
  if (await tree.getAttribute('aria-expanded') === 'false') await tree.click();
  const path = join(data.harbour, 'README.md');
  await files.locator(`[role="treeitem"][data-path="${path}"]:not([data-changed-row])`).first().click();
  const heading = page.locator(`[data-region="panel"] [data-file-viewer][data-path="${path}"] [data-markdown-view] h1`);
  await photograph(maws, 'read', async () => {
    await expect(heading).toHaveText('Harbour timetable');
    await expect(heading).toBeInViewport();
    await expect(answer).toBeInViewport();
    if (!BUILD) {
      const title = activeMainTab(page).getByText(REVIEW, { exact: true });
      await expect.poll(() => title.evaluate((el) => el.clientWidth >= el.scrollWidth), { message: 'active thread title fits beside Files' }).toBe(true);
      const treeBox = await files.locator('[data-files-tree]').boundingBox();
      const fileBox = await heading.boundingBox();
      if (!fileBox || !treeBox || treeBox.x <= fileBox.x) throw new Error('File should be beside the answer, tree on its right');
    }
  });

  if (!BUILD) {
    // Where the two separators meet, the panel edge still adjusts width, not the split.
    await openSurface(page, 'Source control');
    await moveSideTab(page, 'Source control', 'below');
    const edge = page.getByRole('separator', { name: 'Resize right panel' });
    const split = page.getByRole('separator', { name: 'Resize groups' });
    await expect(split).toBeVisible();
    const cross = (await split.boundingBox())!;
    const hit = await edge.evaluate((el, y) => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.left + box.width / 2, y));
    }, cross.y + cross.height / 2);
    expect(hit, 'width handle at the junction').toBe(true);
  }
}

test(REFERENCES ? 'workstation: reference recorded edits and unsaved source in the same draft' : 'workstation: target a project, inspect waits and read beside the file', async () => {
  if (!isAbsolute(OUT) || (BUILD !== undefined && !isAbsolute(BUILD))) throw new Error('Use an absolute UX_OUT and, optionally, absolute UX_BUILD');
  if (process.env.MAWS_E2E_ENGINE_BIN || process.env.MAWS_E2E_EXECUTABLE) throw new Error('Unset executable overrides; this rig uses only the replay stub and a local build');
  const candidate = process.env.UX_CANDIDATE;
  if (candidate !== undefined && (BUILD !== undefined || !isAbsolute(candidate) || !candidate.endsWith('.app'))) {
    throw new Error('UX_CANDIDATE needs an absolute .app path instead of UX_BUILD');
  }
  mkdirSync(OUT, { recursive: true });
  if (readdirSync(OUT).length) throw new Error('Choose an empty UX_OUT so pictures cannot mix builds');
  const root = mkdtempSync('/private/tmp/maws-ux-');
  try {
    const home = join(root, 'home');
    mkdirSync(home);
    let data: ReturnType<typeof seed>;
    if (candidate) process.env.MAWS_E2E_EXECUTABLE = join(candidate, 'Contents/MacOS/MAWS');
    const maws = await launchMaws({
      root: BUILD,
      env: { HOME: home, PATH, MAWS_MACHINE_NAME: 'studio', MAWS_SESSION_SOURCE: 'index', MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_FOREGROUND: '0' },
      prepare: ({ shellHome, claudeConfigDir }) => {
        for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
        data = seed(root, claudeConfigDir);
      },
    });
    try {
      // Render and accept Playwright input without taking the Mac's keyboard from another app.
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
      expect(maws.packaged).toBe(Boolean(candidate));
      await journey(maws, root, data!);
      expect(maws.consoleErrors().filter((line) => line.startsWith('uncaught:'))).toEqual([]);
    } catch (error) {
      await maws.page.screenshot({ path: test.info().outputPath('journey-failure.png'), scale: 'css' }).catch(() => undefined);
      throw error;
    } finally {
      await maws.cleanup();
    }
  } finally {
    if (candidate) delete process.env.MAWS_E2E_EXECUTABLE;
    rmSync(root, { recursive: true, force: true });
  }
});
