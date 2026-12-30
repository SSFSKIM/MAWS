// RW10 G10. A chat MAWS runs on B, used from A: what a local one takes, taken there. The real app, B's real daemon and
// engine host, and a replayed engine that goes on only at the very request each press must become.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { CHECKED_CALL_CAPABILITY, TELL_DELIVERED, TELL_MOD, TELL_TOOL, tellText } from '../src/shared/maws/tell';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { chatText, composerOf, keepMainLines, main, mainSaid, quoting } from './support/remote-page';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openSurface, unfoldSessionCard } from './support/shell';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';
import { SideJournal } from './support/side-replay';

const SESSION = 'b0c0d0e0-0000-4000-8000-0000000000c1';
const AGENT = 'a10c0ffee10c0ffe1'; // the engine's own form of an agent's id: no other is told
const TOLD = 'Also read the second file';
const PLAN = '1. Add the release note.\n2. Bump the version.';

for (const carrier of ['direct', 'relay'] as const) {
  test(`RW10 G10: from A, B’s chat takes Fast, Reload skills, a word to its agent and the mode after a plan, ${carrier}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-controls-')));
    const aUserData = join(root, 'a');
    const cwd = join(root, 'checkout');
    for (const dir of [aUserData, cwd]) mkdirSync(dir);
    const journal = new SideJournal(SESSION, cwd, [], 0, {
      model: 'claude-opus-5-5[1m]',
      mcp_servers: [{ name: TELL_MOD, status: 'connected', source: 'plugin' }],
      capabilities: ['interrupt_receipt_v1', 'interrupt_cancel_queued_v1', 'interrupt_send_now_v1', 'msg_lifecycle_v1', CHECKED_CALL_CAPABILITY],
      fast_mode_state: 'off', fast_mode_disabled_reason: null,
    });
    const first = journal.prompt();
    journal.agent(AGENT, 'Read the notes');
    journal.reply(first, 'An agent is reading the notes.');
    journal.completed(first);
    journal.models(8);
    journal.read({ subtype: 'apply_flag_settings', settings: { fastMode: true } }, {});
    journal.read({ subtype: 'reload_skills' }, { skills: [{ name: 'tidy' }, { name: 'verify' }] });
    journal.refused({ subtype: 'mcp_call', tool: TELL_TOOL, arguments: { agent: AGENT, text: tellText(TOLD) }, check_permissions: true }, TELL_DELIVERED);
    const second = journal.prompt();
    journal.plan(PLAN, 'acceptEdits');
    journal.reply(second, 'Both are done.');
    journal.completed(second);
    const route = new NativeRoute(`macos/${carrier}/quick`);
    let scene: RemoteScene | undefined;
    let client: MawsLaunch | undefined;
    try {
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { root: '/tmp', env: { MAWS_ENGINE_REPLAY: '1', MAWS_E2E_REPLAY_FIXTURES: journal.write(root, 'b-session'), DISABLE_AUTOUPDATER: '1' }, prepare: trust(cwd) } });
      const { b } = scene;
      route.bindTarget(b.ref);
      await b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
      const project = await b.request<{ id: string }>('session.projects.add', { directory: cwd });
      const app = (await b.request<{ appSessionId: string }>('session.create', { projectId: project.id, location: null })).appSessionId;
      await b.request('session.intent.patch', { appSessionId: app, patch: { gateway: 'direct' } });
      await b.request('session.start', { appSessionId: app, message: { content: 'Read the notes.', display: 'Read the notes.' }, options: {} });
      type Status = { process: string; turn: unknown; tell?: true; permissionMode: { effective: string } };
      const status = () => b.request<Status>('session.status', { appSessionId: app }).catch(() => null);
      await expect.poll(async () => { const s = await status(); return s && [s.process, s.turn, s.tell]; }, { timeout: 60_000, message: b.log().slice(-3000) }).toEqual(['ready', null, true]);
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
      await quoting(expect(chatText(page, 'An agent is reading the notes.').first()).toBeVisible({ timeout: 60_000 }), said);
      const theme = carrier === 'relay' ? 'dark' : 'light';
      await page.evaluate<unknown, typeof theme>((t) => window.maws.invoke('settings.set', { theme: t }), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      const picture = (what: string) => page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `${what}-${theme}.png`) });

      await test.step('Fast', async () => {
        await main(page).getByRole('button', { name: /^Model / }).click();
        const fast = page.getByRole('switch', { name: 'Fast mode' });
        await quoting(expect(fast).toBeEnabled({ timeout: 30_000 }), said);
        await expect(fast).not.toHaveAttribute('aria-disabled', 'true');
        await picture('fast');
        // what is left of the lists recorded for whoever asks, so that the replay stands at the press
        while ((await b.request<{ models?: unknown[] }>('session.listModels', { appSessionId: app }).catch(() => ({ models: [] as unknown[] }))).models?.length) await page.waitForTimeout(50);
        await fast.click();
        const confirm = page.getByRole('group', { name: 'Fast mode' }).getByRole('button', { name: /^Turn on/ }); // its cost, said first
        if (await confirm.isVisible({ timeout: 2_000 }).catch(() => false)) await confirm.click();
        await expectWritten(b, app, 'apply_flag_settings', { settings: { fastMode: true } }, said);
        await page.keyboard.press('Escape');
        await page.keyboard.press('Escape');
      });
      await test.step('Reload skills', async () => {
        const card = await unfoldSessionCard(page, 'Environment');
        await card.getByRole('button', { name: 'Reload skills' }).click({ timeout: 30_000 });
        await expectWritten(b, app, 'reload_skills', {}, said);
        await quoting(expect(card.getByRole('status').filter({ hasText: 'Reloaded' })).toBeVisible({ timeout: 30_000 }), said);
        await picture('reload-skills');
      });
      await test.step('a word to its agent, which no turn of the chat carries', async () => {
        await openSurface(page, 'Agents');
        const panel = page.locator('[data-region="panel"]');
        await panel.locator(`[data-agent-row="${AGENT}"]`).click({ timeout: 30_000 });
        const drill = panel.locator('[data-view="agent"]');
        const box = drill.locator('textarea');
        await quoting(expect(box).toBeEnabled({ timeout: 30_000 }), said);
        await expect(drill.locator('[data-key-sink="composer"] label')).toHaveText(/^Message /); // not `Relay via …`
        await box.fill(TOLD);
        await drill.getByRole('button', { name: 'Send', exact: true }).click();
        await quoting(expect(drill.locator('[data-part="relay-line"]')).toHaveText('Sent', { timeout: 30_000 }), said);
        await expect(box).toHaveValue('');
        await picture('agent');
      });
      await test.step('a plan, implemented in the mode chosen for it', async () => {
        await composerOf(page).click();
        await page.keyboard.type('Plan the release.');
        await page.keyboard.press('Enter');
        const card = page.getByRole('group', { name: 'Plan review' });
        await quoting(expect(card.getByRole('button', { name: 'Implement · Manual', exact: true })).toBeVisible({ timeout: 60_000 }), said);
        await expect(card.getByRole('button', { name: 'Clear context and implement' })).not.toHaveAttribute('aria-disabled', 'true');
        await card.getByRole('button', { name: 'More implement options' }).click();
        await expect(page.getByRole('menuitem')).toHaveText(['Implement · Accept edits']);
        await picture('plan');
        await page.getByRole('menuitem', { name: 'Implement · Accept edits' }).click();
        await quoting(expect(chatText(page, 'Both are done.').first()).toBeVisible({ timeout: 60_000 }), said);
        expect((await status())?.permissionMode.effective).toBe('acceptEdits');
      });

      if (carrier === 'direct') await test.step('B from before: each says to update it, or goes the way it went', async () => {
        await b.restart({ env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.run-acts' } });
        await expect.poll(async () => { const link = await linkOf(page, b.ref); return link?.state === 'up' && link.capabilities?.includes('rl2.run-acts') === false; }, { timeout: 60_000 }).toBe(true);
        await main(page).getByRole('button', { name: /^Model / }).click();
        const fast = page.getByRole('switch', { name: 'Fast mode' });
        await quoting(expect(fast).toHaveAttribute('aria-disabled', 'true', { timeout: 30_000 }), said);
        await expect(fast).toHaveAccessibleDescription('Can’t change Fast on B yet. Update MAWS on B and try again.');
        await fast.hover();
        await expect(page.getByRole('tooltip')).toBeVisible();
        await picture('older');
      });
    } catch (error) {
      if (client) {
        await client.page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g10', `failed-${carrier}.png`) }).catch(() => undefined);
        console.log(await client.page.locator('body').ariaSnapshot().catch(() => ''));
      }
      throw error;
    } finally {
      await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => rmSync(root, { recursive: true, force: true })]);
    }
  });
}

type Sent = { type: string; request?: { subtype?: string } & Record<string, unknown> };
/** B's engine host wrote its engine this one control request, as its journal has it. */
async function expectWritten(b: RemoteScene['b'], app: string, subtype: string, request: Record<string, unknown>, said: () => string): Promise<void> {
  const { journalPath } = await b.request<{ journalPath: string }>('session.status', { appSessionId: app });
  const sent = () => readFileSync(journalPath, 'utf8').split('\n').slice(0, -1).map((line) => JSON.parse(line) as { direction: string; frame: Sent }).filter((row) => row.direction === 'out' && row.frame.request?.subtype === subtype).map((row) => row.frame.request);
  await quoting(expect.poll(sent, { timeout: 30_000 }).toEqual([{ subtype, ...request }]), said);
}
