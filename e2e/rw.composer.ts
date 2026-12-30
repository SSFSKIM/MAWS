// RW10 G10. A chat MAWS runs on B, used from A: what a local one takes, taken there. The real app, B's real daemon and
// engine host, and a replayed engine that goes on only at the very request each press must become.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { chatText, composerOf, keepMainLines, main, mainSaid, quoting } from './support/remote-page';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openSurface } from './support/shell';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';
import { SideJournal } from './support/side-replay';

const SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c1';

for (const carrier of ['direct', 'relay'] as const) {
  test(`RW10 G10: from A, B’s chat takes commands and memory notes, ${carrier}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-controls-')));
    const aUserData = join(root, 'a');
    const cwd = join(root, 'checkout');
    for (const dir of [aUserData, cwd]) mkdirSync(dir);
    const home = join(root, 'home');
    const extra = join(home, 'Reference');
    mkdirSync(extra, { recursive: true });
    writeFileSync(join(extra, 'glossary.md'), 'Notes for this chat');
    const journal = new SideJournal(SESSION, cwd);
    journal.turn('Ready for commands.');
    journal.bash();
    const projectFile = join(cwd, 'CLAUDE.md');
    const userFile = join(root, 'user', 'CLAUDE.md');
    const files = [
      { kind: 'user', label: 'User instructions', path: userFile, exists: false, description: '' },
      { kind: 'project', label: 'Project instructions', path: projectFile, exists: false, description: '' },
    ];
    for (let i = 0; i < 3; i++) journal.read({ subtype: 'get_memory_dialog' }, { files, folders: [] });
    const rules = (workspaceDirectories: string[]) => journal.read({ subtype: 'list_permission_rules' }, { state: { rules: [], workspaceDirectories, originalCwd: cwd, managedOnly: false } });
    rules([]);
    journal.read({ subtype: 'apply_flag_settings', settings: { permissions: { additionalDirectories: [extra] } } }, {});
    rules([extra]);
    const route = new NativeRoute(`macos/${carrier}/quick`);
    let scene: RemoteScene | undefined;
    let client: MawsLaunch | undefined;
    try {
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { root: '/tmp', env: { HOME: home, MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(root, 'b-session'), DISABLE_AUTOUPDATER: '1' }, prepare: trust(cwd) } });
      const { b } = scene;
      route.bindTarget(b.ref);
      await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
      const project = await b.request<{ id: string }>('session.projects.add', { directory: cwd });
      const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
      await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
      await b.request('session.start', { appSessionId: app, message: { content: 'Read the notes.', display: 'Read the notes.' }, options: {} });
      type Status = { process: string; turn: unknown; journalPath: string };
      const status = () => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
      await expect.poll(async () => { const s = await status(); return s && [s.process, s.turn]; }, { timeout: 60_000, message: b.log().slice(-3000) }).toEqual(['ready', null]);
      await scene.sminos.list({ engine: SESSION, app, owners: [scene.member], project: 'notes', title: 'Read the notes', cwd });
      client = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A' } });
      keepMainLines(client);
      const { page } = client;
      const said = () => `${mainSaid(page)}\nB:\n${b.log().slice(-3000)}`;
      await expect.poll(async () => (await linkOf(page, b.ref))?.carrier, { timeout: 60_000 }).toBe(carrier);
      await showProjectList(page);
      const group = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
      await expect(group).toBeVisible({ timeout: 60_000 });
      if ((await group.getAttribute('aria-expanded')) !== 'true') await group.locator('[data-project-line]').click();
      await openFolds(page, group);
      await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, app)}"]`).click({ timeout: 60_000 });
      await quoting(expect(chatText(page, 'Ready for commands.').first()).toBeVisible({ timeout: 60_000 }), said);
      const theme = carrier === 'relay' ? 'dark' : 'light';
      await page.evaluate<unknown, typeof theme>((t) => window.maws.invoke('settings.set', { theme: t }), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const picture = (what: string) => page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `${what}-${theme}.png`) });

      await test.step('Run, losing the answer after the command reached the engine', async () => {
        const { journalPath } = (await status())!;
        const writes = () => readFileSync(journalPath, 'utf8').split('\n').slice(0, -1)
          .map((line) => JSON.parse(line) as { direction: string; frame: { type: string; shouldQuery?: boolean } })
          .filter((row) => row.direction === 'out').map((row) => row.frame);
        const commands = () => writes().filter((frame) => frame.type === 'bash_command');
        const editor = composerOf(page);
        await editor.click();
        await page.keyboard.type('!printf MAWS_BASH_8823');
        await expect(main(page).getByText('Bash · B')).toBeVisible();
        await expect(main(page).getByText(cwd, { exact: true }).first()).toBeVisible();
        await picture('command');
        route.dropReplies();
        await page.keyboard.press('Enter');
        await quoting(expect.poll(commands, { timeout: 30_000 }).toMatchObject([{ command: 'printf MAWS_BASH_8823', cwd }]), said);
        await expect.poll(() => route.droppedBytes).toBeGreaterThan(0);
        route.cut();
        await expect.poll(async () => (await linkOf(page, b.ref))?.state).not.toBe('up');
        route.restore();
        await expect.poll(async () => (await linkOf(page, b.ref))?.state, { timeout: 60_000 }).toBe('up');
        await quoting(expect(editor).toHaveText('', { timeout: 60_000 }), said);
        await quoting(expect(main(page).getByText('MAWS_BASH_8823', { exact: true }).first()).toBeVisible({ timeout: 30_000 }), said);
        expect(writes().filter((frame) => frame.type === 'user' && frame.shouldQuery === false)).toMatchObject([{ message: { content: expect.stringContaining('MAWS_BASH_8823') } }]);
        expect(commands()).toHaveLength(1);
        await picture('command-output');
      });

      await test.step('/memory, Add a note, and the target menu read B’s files', async () => {
        await composerOf(page).click();
        await page.keyboard.type('/memory');
        await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/memory');
        await page.keyboard.press('Enter');
        await quoting(page.getByRole('button', { name: 'Add a note' }).click({ timeout: 30_000 }), said);
        await expect(composerOf(page)).toContainText('#');
        await page.keyboard.type('Use the project formatter.');
        await main(page).getByRole('button', { name: /Memory ·/ }).click();
        await expect(page.getByRole('menuitem', { name: /User instructions/ })).toBeVisible();
        await picture('memory');
        await page.getByRole('menuitem', { name: /Project instructions/ }).click();
        await main(page).getByRole('button', { name: 'Save to memory' }).click();
        await quoting(expect.poll(() => { try { return readFileSync(projectFile, 'utf8'); } catch { return ''; } }, { timeout: 30_000 }).toBe('\n- Use the project formatter.\n'), said);
      });
      await test.step('Add directory chooses on B, and its record, Files and @ all gain the folder', async () => {
        await main(page).getByRole('button', { name: 'Add files, photos or commands' }).click();
        await page.getByRole('menuitem', { name: 'Add directory…', exact: true }).click();
        const sheet = page.getByRole('dialog', { name: 'Add a folder on B' });
        await sheet.getByRole('button', { name: 'Reference' }).click();
        await expect(sheet.getByText('~/Reference')).toBeVisible();
        await picture('directory');
        await sheet.getByRole('button', { name: 'Use this folder' }).click();
        const record = () => b.request<{ additionalDirectories: string[] }>('session.get', { appSessionId: app });
        await quoting(expect.poll(async () => (await record()).additionalDirectories, { timeout: 30_000 }).toEqual([extra]), async () => `${said()}\n${await page.locator('body').innerText()}`);
        await openSurface(page, 'Files');
        await quoting(expect(page.locator(`[data-files-tree] [data-path="${extra}"]`).first()).toBeVisible({ timeout: 30_000 }), said);
        await composerOf(page).click();
        await page.keyboard.type('@/glossary');
        await quoting(expect(page.getByRole('option', { name: join(extra, 'glossary.md'), exact: true })).toBeVisible({ timeout: 30_000 }), said);
        await picture('directory-files');
        await page.keyboard.press('Escape');
        await page.keyboard.press('ControlOrMeta+a');
        await page.keyboard.press('Backspace');
      });
      if (carrier === 'direct') {
        await b.restart({ env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.composer-acts' } });
        await expect.poll(async () => { const link = await linkOf(page, b.ref); return link?.state === 'up' && link.capabilities?.includes('rl2.composer-acts') === false; }, { timeout: 60_000 }).toBe(true);
        await composerOf(page).click();
        await page.keyboard.type('!pwd');
        await expect(main(page).getByRole('button', { name: 'Run', exact: true })).toHaveAccessibleDescription(/Update MAWS on B/);
        await picture('command-older');
      }
    } finally {
      await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => rmSync(root, { recursive: true, force: true })]);
    }
  });
}
