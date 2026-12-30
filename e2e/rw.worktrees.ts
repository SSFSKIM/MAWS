// RW10 G10 P6: A asks from a listed row; only B has a session, with its own Git repository and profile.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { NativeRoute } from '../test/support/rw/route';
import { ScratchRepo } from '../test/support/scratch-repo';
import { launchMaws, type MawsLaunch } from './support/launch';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { keepMainLines, mainSaid, quoting } from './support/remote-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { mainTabs } from './support/shell';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';
import { SideJournal, slugOf } from './support/side-replay';

const SOURCE = 'b0c0d0e0-0000-4000-8000-0000000000d1';
const FORK = 'b0c0d0e0-0000-4000-8000-0000000000d2';

for (const carrier of ['direct', 'relay'] as const) {
  for (const action of ['fork to a new worktree', 'delete a conversation', 'remove a worktree'] as const) test(`RW10 G10: ${action} on B, ${carrier}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-worktrees-')));
    const repo = await ScratchRepo.create({ sentinels: false });
    let scene: RemoteScene | undefined;
    let client: MawsLaunch | undefined;
    try {
      const aUserData = join(root, 'a');
      mkdirSync(aUserData);
      const removing = action === 'remove a worktree';
      const cwd = removing ? await repo.addManagedWorktree('existing') : repo.root;
      const data = join(root, 'data');
      const files = join(data, 'Trash', 'files');
      mkdirSync(files, { recursive: true });
      const trash: Record<string, string> = process.platform === 'linux' ? { XDG_DATA_HOME: data } : { MAWS_E2E_TRASH_DIR: files };
      await repo.git('branch', 'only-on-b');
      const target = repo.path('.claude/worktrees/notes');
      const source = new SideJournal(SOURCE, cwd);
      source.turn('The notes are ready.');
      const fork = new SideJournal(FORK, target);
      const fixture = [source.write(root, 'source'), fork.write(root, 'fork')].join(',');
      const route = new NativeRoute(`macos/${carrier}/quick`);
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { root: '/tmp', env: { ...trash, MAWS_E2E: '1', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: fixture, DISABLE_AUTOUPDATER: '1' }, prepare: trust(repo.root) } });
      const { b } = scene;
      route.bindTarget(b.ref);
      await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
      const project = await b.request<{ id: string }>('session.projects.add', { directory: repo.root });
      const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: removing ? { kind: 'existingWorktree', path: cwd, repoRoot: repo.root } : null })).appSessionId;
      await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
      await b.request('session.start', { appSessionId: app, message: { content: 'Read the notes.', display: 'Read the notes.' }, options: {} });
      const status = (appSessionId: string) => b.request<{ process: string; turn: unknown }>('session.status', { appSessionId }).catch(() => null);
      await expect.poll(() => status(app), { timeout: 60_000 }).toMatchObject({ process: 'ready', turn: null });
      await scene.sminos.list({ engine: SOURCE, app, owners: [scene.member], project: 'notes', title: 'Read the notes', cwd });
      client = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A' } });
      keepMainLines(client);
      const { page } = client;
      const said = async () => `${await page.getByRole('dialog').allTextContents()}\n${mainSaid(page)}\nB:\n${b.log().slice(-3000)}`;
      await expect.poll(async () => (await linkOf(page, b.ref))?.carrier, { timeout: 60_000 }).toBe(carrier);
      const theme = carrier === 'relay' ? 'dark' : 'light';
      await page.evaluate<unknown, typeof theme>((t) => window.maws.invoke('settings.set', { theme: t }), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const picture = (what: string) => page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `${what}-${theme}.png`) });
      await showProjectList(page);
      const group = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
      await expect(group).toBeVisible({ timeout: 60_000 });
      if ((await group.getAttribute('aria-expanded')) !== 'true') await group.locator('[data-project-line]').click();
      await openFolds(page, group);
      const row = sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, app)}"]`);
      const menu = async (name: string) => {
        await row.click({ button: 'right', timeout: 30_000 });
        return page.getByRole('menuitem', { name, exact: true });
      };
      const del = 'Delete conversation…';
      if (removing) {
        const remove = 'Remove worktree…';
        let archived = false;
        const open = async () => {
          if (archived) {
            await sidebarOf(page).getByText('Archived sessions…', { exact: true }).click();
            const list = page.getByRole('list', { name: 'Archived sessions on B' });
            await quoting(expect(list).toBeVisible({ timeout: 20_000 }), said);
            await list.getByRole('button', { name: /^Actions for / }).click();
          }
          const item = archived ? page.getByRole('menuitem', { name: remove, exact: true }) : await menu(remove);
          await quoting(expect(item).toBeVisible({ timeout: 20_000 }), said);
          await item.click();
          return page.getByRole('dialog', { name: 'Remove worktree on B?' });
        };
        const held = await open();
        await quoting(expect(held.getByText(/Running here: 1 session/)).toBeVisible({ timeout: 20_000 }), said);
        await expect(held.getByRole('checkbox')).toBeDisabled();
        await held.getByRole('button', { name: 'Cancel' }).click();
        if (carrier === 'direct') {
          await (await menu('Archive')).click();
          await quoting(expect(row).toBeHidden({ timeout: 30_000 }), said);
          archived = true;
        } else await b.request('session.stop', { appSessionId: app, reason: 'stop' });
        const file = join(cwd, 'README.md');
        writeFileSync(file, 'first draft');
        const changed = await open();
        const submit = changed.getByRole('button', { name: 'Discard and remove' });
        await quoting(expect(submit).toBeDisabled({ timeout: 20_000 }), said);
        await changed.getByRole('checkbox').check();
        await picture('remove-worktree');
        writeFileSync(file, 'later draft');
        await submit.click();
        await quoting(expect(changed.getByText(/worktree changed/)).toBeVisible({ timeout: 20_000 }), said);
        expect(readFileSync(file, 'utf8')).toBe('later draft');
        await picture('removal-refused');
        await changed.getByRole('button', { name: 'Cancel' }).click();
        const fresh = await open();
        await fresh.getByRole('checkbox').check();
        if (carrier === 'relay') route.dropReplies();
        await fresh.getByRole('button', { name: 'Discard and remove' }).click();
        if (carrier === 'relay') {
          await expect.poll(() => existsSync(cwd), { timeout: 30_000 }).toBe(false);
          await expect.poll(() => route.droppedBytes).toBeGreaterThan(0);
          await expect(fresh).toBeVisible();
          route.cut();
          route.restore();
        }
        await quoting(expect(fresh).toBeHidden({ timeout: 30_000 }), said);
        expect(existsSync(cwd)).toBe(false);
        expect(await repo.hasBranch('worktree-existing')).toBe(true);
        expect(await b.request('session.get', { appSessionId: app })).toMatchObject({ archived });
        return;
      }
      if (action === 'delete a conversation') {
        await row.click();
        const tab = mainTabs(page).locator(`[role="tab"][data-tab-id="session:${addressOf(b.ref, app)}"]`);
        await expect(tab).toBeVisible({ timeout: 30_000 });
        const path = join(b.claudeConfigDir, 'projects', slugOf(cwd), `${SOURCE}.jsonl`);
        const original = readFileSync(path);
        const dialog = page.getByRole('dialog');
        if (carrier === 'direct' && process.platform === 'linux') {
          const held = join(data, 'saved-files');
          renameSync(files, held);
          writeFileSync(files, 'not a directory');
          await (await menu(del)).click();
          await quoting(expect(dialog.getByText(/can’t use its Trash/)).toBeVisible({ timeout: 30_000 }), said);
          await expect(dialog.getByRole('checkbox')).toBeDisabled();
          await dialog.getByRole('button', { name: 'Cancel' }).click();
          expect(await status(app)).toMatchObject({ process: 'ready' });
          unlinkSync(files);
          renameSync(held, files);
        }
        await (await menu(del)).click();
        const stop = dialog.getByRole('button', { name: 'Stop and delete' });
        await quoting(expect(stop).toBeVisible({ timeout: 30_000 }), said);
        await expect(stop).toBeDisabled();
        await expect(dialog.getByText(/B’s Trash/)).toBeVisible();
        await dialog.getByRole('checkbox').check();
        await picture('delete-conversation');
        if (carrier === 'relay') route.dropReplies();
        await stop.click();
        if (carrier === 'relay') {
          await expect.poll(() => b.request('session.get', { appSessionId: app }), { timeout: 30_000 }).toBeNull();
          await expect.poll(() => route.droppedBytes).toBeGreaterThan(0);
          await expect(dialog).toBeVisible();
          route.cut();
          route.restore();
        }
        await quoting(expect(dialog).toBeHidden({ timeout: 30_000 }), said);
        await expect(tab).toBeHidden();
        await expect(row).toBeHidden();
        expect(await b.request('session.get', { appSessionId: app })).toBeNull();
        expect(existsSync(path)).toBe(false);
        const moved = join(files, `${SOURCE}.jsonl`);
        if (process.platform === 'linux') expect(readFileSync(join(data, 'Trash', 'info', `${SOURCE}.jsonl.trashinfo`), 'utf8')).toContain(`Path=${path}`);
        renameSync(moved, path);
        expect(readFileSync(path)).toEqual(original);
        return;
      }
      const label = 'Fork to a new worktree…';
      await (await menu(label)).click();
      const sheet = page.getByRole('dialog', { name: 'Fork to a new worktree' });
      await sheet.getByLabel('Worktree name').fill('notes', { timeout: 30_000 });
      await sheet.getByLabel('Existing', { exact: true }).check();
      await sheet.getByLabel('Existing branch').selectOption('only-on-b', { timeout: 30_000 });
      const submit = sheet.getByRole('button', { name: 'Fork', exact: true });
      if (carrier === 'direct') {
        await sheet.getByLabel('New', { exact: true }).check();
        await sheet.getByLabel('New branch').fill('only-on-b');
        await submit.click();
        await expect(sheet.getByText(/branch exists/)).toBeVisible({ timeout: 30_000 });
        expect(await repo.worktreePaths()).toEqual([cwd]);
        await sheet.getByLabel('New branch').fill('notes-copy');
        await sheet.getByLabel('Start from').fill('only-on-b');
      }
      await picture('worktree-fork');
      await submit.click();
      await quoting(expect(sheet).toBeHidden({ timeout: 60_000 }), said);
      const tab = mainTabs(page).locator(`[role="tab"][data-tab-id^="session:${b.ref}/"]`);
      await expect(tab).toBeVisible({ timeout: 30_000 });
      const id = (await tab.getAttribute('data-tab-id'))!.split('/')[1]!;
      expect(await b.request('session.get', { appSessionId: id })).toMatchObject({
        directory: target, worktree: { path: target, branch: carrier === 'direct' ? 'notes-copy' : 'only-on-b' }, lineage: { parentAppSessionId: app },
      });
      await expect.poll(() => status(id), { timeout: 30_000 }).toMatchObject({ process: 'ready' });
      expect(await repo.worktreePaths()).toEqual([cwd, target]);

      await b.restart({ env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.worktree-fork,rl2.delete-conversation' } });
      await expect.poll(async () => { const link = await linkOf(page, b.ref); return link?.state === 'up' && link.capabilities?.includes('rl2.worktree-fork') === false; }, { timeout: 60_000 }).toBe(true);
      const older = await menu(label);
      await expect(older).toHaveAttribute('aria-disabled', 'true');
      await expect(older).toHaveAccessibleDescription(/Update MAWS on B/);
      await expect(page.getByRole('menuitem', { name: del, exact: true })).toHaveAccessibleDescription(/Update MAWS on B/);
      await expect(page.getByRole('menuitem', { name: 'Fork', exact: true })).not.toHaveAttribute('aria-disabled', 'true');
    } finally {
      await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => repo.dispose(), () => rmSync(root, { recursive: true, force: true })]);
    }
  });
}
