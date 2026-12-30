// RW10 G11 P6. A real second daemon, its engine host and store, a replayed chat, and a test organization.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { chatText, composerOf } from './support/remote-page';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';
import { SideJournal } from './support/side-replay';
import { invoke, value } from './support/c7-replay';

test.skip(process.env.MAWS_REMOTE_SPACES_E2E !== '1', 'MAWS_REMOTE_SPACES_E2E=1');
const SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c6';

async function pictures(page: Page, name: string) {
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    const path = process.env.MAWS_MACHINE_SETUP_PICTURES && join(process.env.MAWS_MACHINE_SETUP_PICTURES, `${name}-${theme}.png`);
    await test.info().attach(`${name}-${theme}`, { body: await page.screenshot({ animations: 'disabled', path }), contentType: 'image/png' });
  }
}

test('changes To-human for one chat and manages Spaces on studio', async () => {
  test.setTimeout(180_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-spaces-')));
  const aUserData = join(root, 'a');
  const home = join(root, 'home');
  const cwd = join(home, 'Field notes');
  mkdirSync(aUserData);
  mkdirSync(cwd, { recursive: true });
  const journal = new SideJournal(SESSION, cwd);
  journal.turn('Ready to take notes.');
  journal.holdAtContextUsage();
  const route = new NativeRoute('macos/direct/quick');
  let scene: RemoteScene | undefined;
  let client: MawsLaunch | undefined;
  try {
    scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { name: 'studio', root: '/tmp', env: { HOME: home, MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(root, 'b-session'), DISABLE_AUTOUPDATER: '1' }, prepare: trust(cwd) } });
    const { b } = scene;
    route.bindTarget(b.ref);
    await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    const project = await b.request<{ id: string }>('session.projects.add', { directory: cwd });
    const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
    await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
    await b.request('session.start', { appSessionId: app, message: { content: 'Read the notes.', display: 'Read the notes.' }, options: {} });
    await expect.poll(() => b.request('session.status', { appSessionId: app }).catch(() => null), { timeout: 60_000 }).toMatchObject({ process: 'ready', turn: null });
    await scene.sminos.list({ engine: SESSION, app, owners: [scene.member], project: 'notes', title: 'Read the notes', cwd });
    client = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
    const { page } = client;
    page.setDefaultTimeout(20_000);
    await expect.poll(async () => (await linkOf(page, b.ref))?.carrier, { timeout: 60_000 }).toBe('direct');
    await showProjectList(page);
    const group = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${b.ref}"]`);
    await expect(group).toBeVisible({ timeout: 60_000 });
    if ((await group.getAttribute('aria-expanded')) !== 'true') await group.locator('[data-project-line]').click();
    await openFolds(page, group);
    await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(b.ref, app)}"]`).click();
    await expect(chatText(page, 'Ready to take notes.').first()).toBeVisible({ timeout: 60_000 });
    await composerOf(page).click();
    await page.keyboard.type('/plugins');
    await expect(page.getByRole('listbox', { name: 'Commands' }).locator('[role="option"][aria-selected="true"]')).toContainText('/plugins');
    await page.keyboard.press('Enter');
    const mod = page.locator('[data-mod-row="maws.to-human"]');
    await expect(mod).toContainText('studio', { timeout: 20_000 });
    await expect(mod.getByRole('switch')).toHaveCount(0);
    for (const choice of ['Off', 'On']) {
      await mod.getByText(choice, { exact: true }).click();
      await expect.poll(() => b.request('mods.list', { appSessionId: app })).toMatchObject([{ perSession: choice.toLowerCase() }]);
      await expect(mod.getByRole('radio', { name: choice, exact: true })).toBeChecked();
    }
    await pictures(page, 'chat-mod');
    await page.keyboard.press('Escape');
    await sidebarOf(page).getByRole('button', { name: 'Artifacts', exact: true }).click();
    const library = page.locator('[data-library]').filter({ visible: true });
    await library.getByRole('button', { name: 'Library on This Mac' }).click();
    await page.getByRole('menuitemradio', { name: 'studio' }).click();
    await library.getByRole('radio', { name: 'By Space' }).click();
    await library.getByRole('button', { name: 'New Space on studio' }).click();
    const sheet = page.getByRole('dialog');
    await sheet.getByRole('textbox').fill('Travel');
    await sheet.getByRole('button', { name: 'Link a folder…' }).click();
    await sheet.getByRole('list', { name: 'Folders on studio' }).getByRole('button', { name: 'Field notes' }).click();
    await expect(sheet.getByText('~/Field notes')).toBeVisible();
    await pictures(page, 'space-folder');
    await sheet.getByRole('button', { name: 'Use this folder' }).click();
    await sheet.getByRole('button', { name: 'Create', exact: true }).click();
    const spaces = () => b.request<{ spaces: { id: string; name: string; linkedDir?: string }[] }>('spaces.list', undefined).then(answer => answer.spaces);
    await expect.poll(spaces).toMatchObject([{ name: 'Travel', linkedDir: cwd }]);
    expect(value(await invoke(page, 'spaces.list', undefined)).spaces).toHaveLength(0);
    const actions = async (space: string, name: string) => {
      await library.getByRole('button', { name: `Actions for the Space ${space}` }).click();
      await page.getByRole('menuitem', { name, exact: true }).click();
    };
    await actions('Travel', 'Rename…');
    await sheet.getByRole('textbox').fill('Expeditions');
    await sheet.getByRole('button', { name: 'Rename' }).click();
    await actions('Expeditions', 'Instructions…');
    const text = 'Use metres for altitude. Cite the field notes.';
    await sheet.getByRole('textbox').fill(text);
    await pictures(page, 'space-instructions');
    await sheet.getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => b.request('spaces.instructions', {})).toMatchObject({ instructions: [{ text }] });
    await expect(library.getByRole('button', { name: 'Instructions' })).toBeVisible();
    await actions('Expeditions', 'Unlink folder');
    await expect.poll(async () => (await spaces())[0]?.linkedDir).toBeUndefined();
    await actions('Expeditions', 'Delete Space…');
    await sheet.getByRole('button', { name: 'Delete' }).click();
    await expect.poll(spaces).toEqual([]);
    await expect.poll(() => b.request('spaces.instructions', {})).toEqual({ instructions: [] });
  } catch (error) {
    if (client) console.log((await client.page.locator('body').ariaSnapshot().catch(() => '')).slice(-3500));
    console.log(scene?.b.log().slice(-1500));
    throw error;
  } finally {
    await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => rmSync(root, { recursive: true, force: true })]);
  }
});
