// UX replacement continuity, an on-demand rehearsal (docs/doperpowers/specs/2026-12-21-file-to-draft-design.md: references
// "after ordinary draft restoration and serialization"). Cold case: one scratch profile, three launches, no send:
//   1. the existing packaged build opens two synthetic sessions as tabs and leaves an unsent draft in one;
//   2. the renewal candidate has each session in a space of its own (docs/doperpowers/specs/2026-12-22-session-tabs-design.md,
//      Binding 8), the drafted one shown with its draft, takes an edit at the caret, and quotes a file line into the same
//      draft as a named reference;
//   3. the existing packaged build again restores the tabs, the draft and the reference as an ordinary text chip, and
//      Backspace removes the chip alone, leaving the typed text whole and the transcripts as seeded.
// A second scratch profile keeps one stub process across both changes of build, waiting on the same permission.
// Neither the default suite nor any e2e group collects *.rig.ts. On a Mac, after `scripts/e2e-build.sh plain` here:
//   UX_BASE=/absolute/MAWS.app pnpm exec playwright test -c playwright.ux-upgrade.config.ts
// UX_CANDIDATE optionally names a packaged candidate (.app or its executable) or another built checkout's root; unset,
// the candidate is this checkout's out/. HOME, the engine store and the profile are scratch under /private/tmp; the
// launches are launchMaws's (MAWS_E2E=1, which refuses the default profile), and every process they start ends with them.
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { AppSessionId } from '../src/shared/graph/ids';
import { isolatedGitEnv } from '../test/support/git-env';
import { addressed } from './support/address';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts, seedTranscripts } from './support/maws-tools';
import { menu } from './support/menu';
import { activeMainTab, mainTabById } from './support/shell';
import { sidebarRow, waitingRowInEither } from './support/sidebar';
import { pendingPermissions, PERMISSION, Scratch as SupervisorScratch, startTurn, statusOf, untilRequested } from './support/supervisor-scratch';

const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
const DRAFT = 'North Quay 노선부터 확인해 주세요. Keep this draft through the upgrade';
const EDIT = ' and back.';
const SOURCE = 'export const rows = [1, 2, 3];\nexport const total = rows.length;\n';

interface Build { label: string; packaged: boolean; executable?: string; root?: string }

// A packaged build named by its bundle or its executable; a directory with out/main/index.js is a built checkout.
function buildOf(label: string, path: string | undefined): Build {
  if (path === undefined) return { label, packaged: false };
  if (!isAbsolute(path) || !existsSync(path)) throw new Error(`${label}: use an absolute path that exists (${path})`);
  if (path.endsWith('.app')) return { label, packaged: true, executable: join(path, 'Contents/MacOS/MAWS') };
  if (statSync(path).isFile()) return { label, packaged: true, executable: path };
  if (existsSync(join(path, 'out/main/index.js'))) return { label, packaged: false, root: path };
  throw new Error(`${label}: ${path} is neither a packaged app nor a built checkout`);
}

interface Scratch { profile: string; config: string; home: string; file: string; transcripts: Map<string, string>; engineIds: string[] }

function seed(root: string): Scratch {
  const [profile, config, home, repo] = [join(root, 'profile'), join(root, 'config'), join(root, 'home'), join(root, 'Harbour')] as const;
  for (const dir of [profile, config, home, repo]) mkdirSync(dir);
  execFileSync('/usr/bin/git', ['init', '-q', '-b', 'main'], { cwd: repo, env: isolatedGitEnv() });
  const file = join(repo, 'store.ts');
  writeFileSync(file, SOURCE);
  writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [repo]: { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true } } }));
  const engineIds = seedTranscripts(config, repo, ['Weekend timetable', 'Clean up route names']);
  const paths = engineIds.map((id) => join(config, 'projects', repo.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`));
  return { profile, config, home, file, transcripts: new Map(paths.map((path) => [path, readFileSync(path, 'utf8')])), engineIds };
}

// launchMaws reads MAWS_E2E_EXECUTABLE at the call, so each phase names its own build there and nowhere else.
async function withExecutable<T>(build: Build, run: () => Promise<T>): Promise<T> {
  if (build.executable) process.env.MAWS_E2E_EXECUTABLE = build.executable;
  try {
    return await run();
  } finally {
    delete process.env.MAWS_E2E_EXECUTABLE;
  }
}

async function checkLaunch(build: Build, maws: MawsLaunch, profile: string) {
  const [userData, packaged, executable] = await maws.app.evaluate(({ app }) => [app.getPath('userData'), app.isPackaged, app.getPath('exe')] as const);
  expect(userData, `${build.label} runs on the scratch profile`).toBe(profile);
  expect(packaged, `${build.label} is the build named`).toBe(build.packaged);
  if (build.executable) expect(realpathSync(executable)).toBe(realpathSync(build.executable));
  // Render and accept Playwright input without taking the Mac's keyboard from another app.
  await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
  maws.page.setDefaultTimeout(15_000);
}

async function launch(build: Build, s: Scratch): Promise<MawsLaunch> {
  const maws = await withExecutable(build, () => launchMaws({
    userData: s.profile,
    ...(build.root !== undefined && { root: build.root }),
    env: { HOME: s.home, PATH, CLAUDE_CONFIG_DIR: s.config, MAWS_MACHINE_NAME: 'studio', MAWS_SESSION_SOURCE: 'index', MAWS_ENGINE_REPLAY: '1', MAWS_HARNESS: '0', MAWS_E2E_FOREGROUND: '0' },
    prepare: ({ shellHome }) => {
      for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
    },
  }));
  try {
    await checkLaunch(build, maws, s.profile);
    return maws;
  } catch (error) {
    await maws.cleanup();
    throw error;
  }
}

// Each phase quits the app (and its private mawsd) before the next build opens the profile; a failure leaves its picture.
async function phase(name: string, build: Build, s: Scratch, body: (maws: MawsLaunch) => Promise<void>) {
  const maws = await launch(build, s);
  try {
    await body(maws);
    expect(maws.consoleErrors().filter((line) => line.startsWith('uncaught')), `${name}: no uncaught error`).toEqual([]);
  } catch (error) {
    await maws.page.screenshot({ path: test.info().outputPath(`${name}-failure.png`) }).catch(() => undefined);
    throw error;
  } finally {
    await maws.cleanup();
  }
  for (const [path, seeded] of s.transcripts) expect(readFileSync(path, 'utf8'), `${name}: ${basename(path)} untouched, nothing sent`).toBe(seeded);
}

const stored = async (page: Page, id: AppSessionId) => JSON.stringify(value(await invoke(page, 'session.drafts.get', { appSessionId: id })));
const composer = async (page: Page, id: AppSessionId) => page.locator(`[data-composer="${await addressed(page, id)}"] [contenteditable="true"]`).first();
const tabId = async (page: Page, id: AppSessionId) => `session:${await addressed(page, id)}`;

// The caret at the very end of the draft, placed through the DOM selection the editor follows (no key a build may bind).
async function caretAtEnd(editor: Locator) {
  await editor.focus();
  await editor.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  });
}

// What the candidate makes of the base's one strip: the drafted session's space shown, its draft in its box, and the other
// session in a space of its own, a click away; the drafted one is shown again after, for the base to restore.
async function expectDivided(page: Page, [drafted, other]: AppSessionId[], text: string) {
  await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', await tabId(page, drafted!));
  await expect(await composer(page, drafted!)).toContainText(text);
  for (const id of [other!, drafted!]) {
    await (await sidebarRow(page, { appSessionId: id })).click();
    await page.mouse.move(2, 2);
    await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', await tabId(page, id));
  }
  await expect(mainTabById(page, await tabId(page, other!)), 'the other session is not a tab of this one’s space').toHaveCount(0);
}

// The workspace the base build must restore: both sessions as tabs, the drafted one in front, its draft in its box.
async function expectRestored(page: Page, [drafted, other]: AppSessionId[], text: string) {
  await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', await tabId(page, drafted!));
  await expect(mainTabById(page, await tabId(page, other!))).toHaveCount(1);
  await expect(await composer(page, drafted!)).toContainText(text);
}

function builds() {
  if (process.env.MAWS_E2E_EXECUTABLE || process.env.MAWS_E2E_ENGINE_BIN) throw new Error('Unset MAWS_E2E_EXECUTABLE and MAWS_E2E_ENGINE_BIN; UX_BASE and UX_CANDIDATE name the builds');
  if (!process.env.UX_BASE) throw new Error('UX_BASE names the existing packaged build (an absolute MAWS.app)');
  const base = buildOf('base', process.env.UX_BASE);
  if (!base.packaged) throw new Error('UX_BASE must be a packaged build');
  const candidate = buildOf('candidate', process.env.UX_CANDIDATE);
  return { base, candidate };
}

test('ux upgrade: an existing build’s workspace and draft survive the renewal and back, with a reference removable there unsent', async () => {
  test.setTimeout(300_000);
  const { base, candidate } = builds();
  const root = mkdtempSync('/private/tmp/maws-ux-upgrade-');
  try {
    const s = seed(root);
    let ids: AppSessionId[] = [];

    await phase('base', base, s, async ({ page }) => {
      await expect.poll(async () => {
        const { sessions } = value(await invoke(page, 'session.list', {}));
        ids = s.engineIds.map((engineId) => (sessions.find((r) => r.engineSessionId === engineId)?.appId ?? '') as AppSessionId);
        return ids.every(Boolean);
      }, { timeout: 30_000, message: 'both synthetic sessions indexed' }).toBe(true);
      for (const id of [...ids].reverse()) {
        await (await sidebarRow(page, { appSessionId: id })).click({ modifiers: id === ids[0] ? ['Meta'] : [] });
        await page.mouse.move(2, 2);
        await expect(activeMainTab(page)).toHaveAttribute('data-tab-id', await tabId(page, id));
      }
      await expect(mainTabById(page, await tabId(page, ids[1]!)), 'opening the second session kept the first one’s tab').toHaveCount(1);
      const editor = await composer(page, ids[0]!);
      await editor.click();
      await page.keyboard.insertText(DRAFT);
      await expect.poll(() => stored(page, ids[0]!), { message: 'the draft is kept' }).toContain(DRAFT);
      const tabs = [await tabId(page, ids[0]!), await tabId(page, ids[1]!)];
      await expect.poll(async () => {
        const kept = JSON.stringify(value(await invoke(page, 'layout.get', { key: 'main.tabs' })).value);
        return tabs.every((tab) => kept.includes(tab));
      }, { message: 'both tabs are kept' }).toBe(true);
    });

    await phase('candidate', candidate, s, async ({ app, page }) => {
      await expectDivided(page, ids, DRAFT);
      const editor = await composer(page, ids[0]!);
      await expect(editor).toHaveText(DRAFT);
      await caretAtEnd(editor);
      await page.keyboard.type(EDIT);
      await expect(editor).toHaveText(DRAFT + EDIT);

      await clearToasts(page);
      await menu(app, 'surface.files');
      const files = page.locator('[data-region="panel"]:not([inert]) [data-surface="files"]');
      const tree = files.locator('[role="treeitem"][data-kind="root"]').first();
      if ((await tree.getAttribute('aria-expanded')) === 'false') await tree.click();
      await files.locator(`[role="treeitem"][data-path="${s.file}"]:not([data-changed-row])`).first().click();
      const viewer = page.locator(`[data-region="panel"] [data-file-viewer][data-path="${s.file}"]`);
      await expect(viewer.locator('.cm-content')).toContainText('export const rows');
      await viewer.locator('.cm-content').click();
      await page.keyboard.press('Meta+ArrowUp');
      const add = viewer.locator('[data-source-to-chat]');
      const chips = editor.locator('[data-pasted]');

      // Files is still interactive beside Overview. Its shortcut must not put Enter in the covered draft.
      await menu(app, 'tab.overview');
      const overview = page.locator('[data-overview-panel]');
      await expect(overview).toBeVisible();
      await add.click();
      await expect(editor).not.toBeFocused();
      await expect(chips).toHaveCount(0);
      await expect(page.getByText(/^Reference not added/).first()).toBeVisible();
      await overview.getByRole('button', { name: 'Close Overview' }).click();
      await expect(overview).toBeHidden();
      await clearToasts(page);
      await add.click();
      await expect(chips).toHaveCount(1);
      await expect(chips.first()).toContainText('store.ts:1');
      await expect(editor).toContainText(DRAFT + EDIT);
      await expect(editor).toBeFocused();
      await expect.poll(async () => { const kept = await stored(page, ids[0]!); return kept.includes('"reference-') && kept.includes('"store.ts:1"'); }, { message: 'the reference is kept with the draft' }).toBe(true);
      const draft = await stored(page, ids[0]!);
      expect(draft).toContain(DRAFT + EDIT);
      expect(draft, 'the line travels as text, not a later read').toContain('export const rows = [1, 2, 3];');
    });

    await phase('base-again', base, s, async ({ page }) => {
      await expectRestored(page, ids, DRAFT + EDIT);
      const editor = await composer(page, ids[0]!);
      const chips = editor.locator('[data-pasted]');
      await expect(chips).toHaveCount(1);
      await expect(chips.first(), 'the reference is an ordinary text chip with its body').toHaveAttribute('data-pasted', 'text');
      await expect(chips.first()).toContainText('store.ts:1');
      expect(await stored(page, ids[0]!), 'restoring kept the reference').toContain('reference-');

      await clearToasts(page);
      await caretAtEnd(editor);
      await page.keyboard.press('Backspace');
      await expect(chips).toHaveCount(0);
      await expect(editor).toHaveText(DRAFT + EDIT);
      await expect.poll(() => stored(page, ids[0]!), { message: 'the draft is kept without the reference' }).not.toContain('reference-');
      expect(await stored(page, ids[0]!)).toContain(DRAFT + EDIT);
    });
    expect(readFileSync(s.file, 'utf8'), 'the quoted file is untouched').toBe(SOURCE);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

// These are window quits, not the cold restarts above. The synthetic engine's process and
// request must survive even when a new build takes over from its predecessor's supervisor.
test('ux upgrade: a pending approval stays on the same session through inspection and rollback', async () => {
  const { base, candidate } = builds();
  const s = new SupervisorScratch('ux-approval', { shortRoot: true });
  try {
    s.trustRepo();
    s.useStub();
    const open = async (build: Build) => {
      const run = await withExecutable(build, () => s.launch({ HOME: s.root, PATH, MAWS_E2E_FOREGROUND: '0', MAWS_E2E_QUIT_ANSWER: 'keep' }, build.root));
      await checkLaunch(build, run.maws, s.userData);
      await s.ready(run.page);
      return run;
    };
    const first = await open(base);
    const id = await s.record(first.page);
    await startTurn(first.page, s, id, s.asOwnSession(PERMISSION));
    const { requestId } = await untilRequested(first.page, id);
    const pid = (await statusOf(first.page, id)).pid;
    expect(pid, 'the stub runs out of process').not.toBeNull();
    const stillPending = async (page: Page) => {
      await expect.poll(async () => (await pendingPermissions(page, id)).map((item) => item.request.requestId),
        { timeout: 60_000, message: 'the original permission, exactly once' }).toEqual([requestId]);
      expect((await statusOf(page, id)).pid, 'the same engine, not a new turn').toBe(pid);
      await expect(await waitingRowInEither(page, await addressed(page, id))).toBeVisible();
    };
    await stillPending(first.page);
    await s.quit(first);

    const next = await open(candidate);
    await stillPending(next.page);
    await clearToasts(next.page);
    await menu(next.maws.app, 'tab.overview');
    const overview = next.page.locator('[data-overview-panel]');
    const key = await addressed(next.page, id);
    await overview.locator(`[data-overview-row="${key}"]`).click();
    await expect(overview.locator(`[data-card="${key}"]`).getByRole('button', { name: 'Allow once', exact: true })).toBeEnabled();
    await stillPending(next.page);
    await s.quit(next);

    const last = await open(base);
    await stillPending(last.page);
    await (await waitingRowInEither(last.page, await addressed(last.page, id))).click();
    await expect(last.page.getByRole('button', { name: 'Allow once', exact: true }).first()).toBeVisible();
    await stillPending(last.page);
    await s.quit(last);
    for (const run of [first, next, last]) expect(run.maws.consoleErrors().filter((line) => line.startsWith('uncaught'))).toEqual([]);
  } finally {
    await s.cleanup();
  }
});
