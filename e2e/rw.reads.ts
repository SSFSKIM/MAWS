// RW10 G10. A opens a listed chat on B. Only B has the prompts, the mod's file and the engine that takes consent.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { markerOf, writeLatencyEngine } from '../test/support/latency-engine';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { chatText, composerOf, invoke, main } from './support/remote-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';
import { SideJournal } from './support/side-replay';

const SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c5';
const READY = 'The release is ready to check.';
const SUMMARY = 'Checked the release notes';
type Carrier = 'direct' | 'relay';
type Chat = { page: Page; b: RemoteScene['b']; app: string; openLog: string; picture(name: string): Promise<unknown> };

async function chat(carrier: Carrier, kind: 'history' | 'folds' | 'sign-in', check: (chat: Chat) => Promise<void>) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-reads-')));
  let scene: RemoteScene | undefined;
  let client: MawsLaunch | undefined;
  try {
    const aUserData = join(root, 'a');
    const cwd = join(root, 'checkout');
    const openLog = join(root, 'open.log');
    for (const dir of [aUserData, cwd]) mkdirSync(dir);
    const route = new NativeRoute(`macos/${carrier}/quick`);
    const env: Record<string, string> = { DISABLE_AUTOUPDATER: '1' };
    let tool: string | undefined;
    if (kind === 'sign-in') {
      // The redirect includes A's ephemeral port. Answer it on the stub's real pipes, not from a fixed recording.
      env.MAWS_E2E_ENGINE_BIN = writeLatencyEngine(join(root, 'b-engine'), join(root, 'samples'), { surface: join(__dirname, 'support/rw/sign-in.mjs') });
    } else {
      const journal = new SideJournal(SESSION, cwd);
      journal.turn(READY);
      if (kind === 'history') journal.turn('I found the change.');
      else {
        const prompt = journal.prompt();
        tool = journal.permission(prompt, 'Bash', { command: 'cat notes.txt' }, 'The release notes.', { asked: false });
        journal.reply(prompt, '<message>The notes are complete.</message>');
        journal.completed(prompt);
      }
      env.MAWS_ENGINE_REPLAY = '1';
      env.MAWS_E2E_REPLAY_FIXTURES = journal.write(root, 'b-session');
    }
    scene = await startRemoteScene({
      scratch: join(root, 'scene'), aUserData, route,
      b: { root: '/tmp', env, prepare: (paths) => {
        trust(cwd)(paths);
        if (!tool) return;
        const folds = join(paths.claudeConfigDir, 'to-human', 'folds');
        mkdirSync(folds, { recursive: true });
        writeFileSync(join(folds, SESSION + '.json'), JSON.stringify({ shape: 2, runs: [[tool, tool, SUMMARY]] }));
      } },
    });
    const { b } = scene;
    route.bindTarget(b.ref);
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: cwd });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    const title = 'Review the release.';
    await b.request('session.start', { appSessionId: app, message: { content: title, display: title }, options: {} });
    const status = () => b.request<{ process: string; turn: unknown; engineSessionId: string }>('session.status', { appSessionId: app });
    await expect.poll(async () => {
      const s = await status().catch(() => null);
      return s && [s.process, s.turn, !!s.engineSessionId];
    }, { timeout: 60_000 }).toEqual(['ready', null, true]);
    await scene.sminos.list({ engine: (await status()).engineSessionId, app, owners: [scene.member], project: 'notes', title, cwd });
    client = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_OPEN_LOG: openLog, MAWS_E2E_STEP_UP: 'accept' } });
    const { page } = client;
    await expect.poll(async () => (await linkOf(page, b.ref))?.carrier, { timeout: 60_000 }).toBe(carrier);
    const theme = carrier === 'direct' ? 'light' : 'dark';
    await invoke(page, 'settings.set', { theme, ...(kind === 'folds' && { mods: { toHuman: { enabled: true } } }) });
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await showProjectList(page);
    const group = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
    await expect(group).toBeVisible({ timeout: 60_000 });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.locator('[data-project-line]').click();
    await openFolds(page, group);
    await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, app)}"]`).click({ timeout: 60_000 });
    await expect(chatText(page, kind === 'sign-in' ? markerOf(1, 1).trim() : READY).first()).toBeVisible({ timeout: 60_000 });
    const picture = (name: string) => page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `${name}-${theme}.png`) });
    await check({ page, app, b, picture, openLog });
  } finally {
    await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => rmSync(root, { recursive: true, force: true })]);
  }
}

async function send(page: Page, text: string) {
  await composerOf(page).click();
  await page.keyboard.type(text);
  await page.keyboard.press('Enter');
}

for (const carrier of ['direct', 'relay'] as const) {
  test(`RW10 G10: a prompt sent from A is in B’s history and recalled on A, ${carrier}`, async () => {
    await chat(carrier, 'history', async ({ page, b, app, picture }) => {
      const text = 'What changed since last week?';
      await send(page, text);
      await expect(chatText(page, 'I found the change.').first()).toBeVisible({ timeout: 30_000 });
      // ArrowUp can also find the words in the transcript. Check the actual history file through B's own service.
      await expect.poll(async () => (await b.request<{ entries: { display: string }[] }>('session.history.list', { appSessionId: app, limit: 10 })).entries.map((e) => e.display)).toContain(text);
      await composerOf(page).click();
      await page.keyboard.press('ArrowUp');
      await expect(composerOf(page)).toContainText(text);
      await picture('prompt-history');
    });
  });

  test(`RW10 G10: A reads the fold summary stored only on B, ${carrier}`, async () => {
    await chat(carrier, 'folds', async ({ page, picture }) => {
      await send(page, 'Check the release notes.');
      await expect(main(page).getByText(SUMMARY, { exact: false })).toBeVisible({ timeout: 30_000 });
      await picture('folds');
    });
  });

  test(`RW10 G10: A answers a plugin’s sign-in and cancels a second dynamic sign-in on B, ${carrier}`, async () => {
    await chat(carrier, 'sign-in', async ({ page, openLog, picture }) => {
      await composerOf(page).click();
      await page.keyboard.type('/mcp');
      await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/mcp');
      await page.keyboard.press('Enter');
      const widget = page.locator('[data-widget="mcp"]');
      const opened = () => existsSync(openLog) ? readFileSync(openLog, 'utf8').split('\n').filter((line) => line.startsWith('openExternal https://notes.example/')) : [];
      for (const [index, name] of ['plugin:docs:notes', 'tasks'].entries()) {
        const row = widget.locator(`[data-mcp-server="${name}"]`);
        await row.getByRole('button', { name: 'Sign in to ' + name }).click({ timeout: 30_000 });
        const cancel = row.getByRole('button', { name: 'Cancel' });
        await expect(cancel).toBeVisible({ timeout: 15_000 });
        await expect.poll(() => opened().length).toBe(index + 1);
        const redirect = new URL(new URL(opened()[index].split(' ')[1]).searchParams.get('redirect_uri')!);
        expect([redirect.protocol, redirect.hostname, redirect.pathname]).toEqual(['http:', '127.0.0.1', '/callback']);
        if (index === 0) {
          await picture('dynamic-consent');
          expect((await fetch(redirect.href + '?code=fixture&state=fixture', { redirect: 'error' })).status).toBe(200);
          await expect(row).toContainText('Signed in · connected here', { timeout: 15_000 });
        } else {
          await cancel.click();
          await expect(row).toContainText(/cancelled/i, { timeout: 15_000 });
          await picture('dynamic-cancel');
        }
      }
    });
  });
}
