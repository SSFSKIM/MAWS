// The page of another machine, over a real `mawsd` with its real endpoint (RW11 H1; docs/doperpowers/specs/
// 2026-12-30-rw11-h1-machine-page-design.md, "Acceptance"): each fault that can be made there is made, and the page, the
// sidebar, New chat's menu, a session and a folder of it are read as a person reads them. Once over the relay and once
// straight. What a look starts there is read from that machine's own log.
//
// MAWS_MACHINE_PAGE_OLD_ROOT: another build's checkout for the machine of the last test. MAWS_MACHINE_PAGE_REST_S: how long
// the wire is counted at rest. MAWS_MACHINE_PAGE_PICTURES: a folder that gets the pictures as files.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { connect, createServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { MachineState } from '../src/shared/ipc/schema/machines';
import { readLock } from '../src/engine-host/supervisor-files';
import { pipeTo, type LoopbackPipe } from '../test/support/loopback-pipe';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { showView, sidebarOf } from './support/sidebar';

test.skip(process.env.MAWS_MACHINE_PAGE_E2E !== '1', 'runs under pnpm e2e:machine-page (MAWS_MACHINE_PAGE_E2E=1)');

const NAME = 'studio';
const REST_MS = Number(process.env.MAWS_MACHINE_PAGE_REST_S ?? 30) * 1_000;

/** What crosses a way to B, by its bytes and by how often anything came. */
interface Count { bytes: number; times: number }
async function counted(target: string, count: Count): Promise<LoopbackPipe> {
  const port = Number(new URL(target).port);
  const server = createServer((from) => {
    const to = connect(port, '127.0.0.1');
    for (const [a, b] of [[from, to], [to, from]] as const) {
      a.on('data', (chunk) => {
        count.bytes += chunk.length;
        count.times += 1;
        b.write(chunk);
      });
      a.on('error', () => b.destroy());
      a.on('close', () => b.destroy());
    }
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const pipe = await pipeTo(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  return { ...pipe, close: async () => { await pipe.close(); server.close(); } };
}

interface Stage { scene: RemoteScene; a: MawsLaunch; page: Page; home: string; folder: string; count: Count; claude(is: 'signed-in' | 'signed-out' | 'gone'): void; relaunch(): Promise<void>; stop(): Promise<void> }
async function stage(direct: boolean, buildRoot?: string): Promise<Stage> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-page-')));
  const home = realpathSync(mkdtempSync('/tmp/mph-'));
  const folder = join(home, 'code', 'atlas');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'README.md'), 'Atlas\n');
  writeFileSync(join(folder, '.smns'), JSON.stringify({ project: 'atlas', name: 'atlas' }));
  const bin = join(home, '.local', 'bin', 'claude');
  mkdirSync(join(home, '.local', 'bin'), { recursive: true });
  const claude: Stage['claude'] = (is) => {
    rmSync(bin, { force: true });
    if (is === 'gone') return;
    writeFileSync(bin, `#!/bin/sh\ncase "$1" in --version) echo '2.1.358 (Claude Code)';; auth) echo '{"loggedIn": ${is === 'signed-in'}}';; *) exit 1;; esac\n`);
    chmodSync(bin, 0o755);
  };
  claude('signed-in');
  const count: Count = { bytes: 0, times: 0 };
  const undo: (() => Promise<unknown> | void)[] = [() => rmSync(root, { recursive: true, force: true }), () => rmSync(home, { recursive: true, force: true })];
  const stop = async () => {
    for (const step of undo.splice(0).reverse()) await step();
  };
  try {
    const aUserData = join(root, 'a');
    mkdirSync(aUserData);
    const scene = await startRemoteScene({
      scratch: join(root, 'scene'), aUserData,
      route: { direct, pipe: (way, target) => (way === (direct ? 'direct' : 'relay') ? counted(target, count) : pipeTo(target)) },
      b: { root: '/tmp', name: NAME, env: { HOME: home, MAWS_E2E_ENGINE_BIN: bin, DISABLE_AUTOUPDATER: '1' }, ...(buildRoot !== undefined && { buildRoot }) },
    });
    undo.push(() => scene.stop());
    await scene.b.request('machineSettings.set', { patch: { gateway: { defaultRoute: 'direct' } } });
    await scene.b.request('session.projects.add', { directory: folder });
    scene.sminos.laneA('atlas', { engine: '11111111-2222-4333-8444-555555555555', title: 'Import the tide tables', cwd: folder, owners: [scene.member], launch: 'l1', main: [{ uuid: 'aaaaaaaa-0000-4000-8000-000000000001', type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: 'Import the tide tables' } } as never], agents: {}, subagents: [] });
    const launch = async (): Promise<MawsLaunch> => {
      const app = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(direct), MAWS_MACHINE_NAME: 'A' } });
      app.page.setDefaultTimeout(30_000); // a press that finds nothing says so, not the test's own end
      return app;
    };
    let a = await launch();
    undo.push(() => a.cleanup());
    await expect.poll(async () => (await entry(a.page, scene))?.state ?? null, { timeout: 60_000, message: `the link to ${NAME} is up\n${scene.b.log().slice(-3000)}` }).toBe('up');
    await showView(a.page, 'Projects');
    const made: Stage = {
      scene, a, page: a.page, home, folder, count, claude, stop,
      async relaunch() {
        await a.cleanup();
        a = made.a = await launch();
        made.page = a.page;
        await showView(a.page, 'Projects');
      },
    };
    return made;
  } catch (error) {
    await stop();
    throw error;
  }
}
const entry = async (page: Page, scene: RemoteScene): Promise<MachineState | undefined> => value(await invoke(page, 'machines.list', undefined)).machines.find((m) => m.ref === scene.b.ref);
const row = (page: Page) => sidebarOf(page).locator('[data-machine-row]');
const shown = (page: Page) => page.locator('[data-machine-page]').filter({ visible: true });
const head = (page: Page) => shown(page).getByRole('heading', { level: 2 });
const part = (page: Page, name: string) => shown(page).locator(`[data-machine-part="${name}"]`);
const again = (page: Page) => shown(page).locator('[data-machine-said]').getByRole('button', { name: 'Check again' }).click();
const picture = async (page: Page, name: string) => {
  for (const theme of ['light', 'dark'] as const) {
    value(await invoke(page, 'settings.set', { theme }));
    await page.waitForTimeout(250);
    const path = process.env.MAWS_MACHINE_PAGE_PICTURES === undefined ? undefined : join(process.env.MAWS_MACHINE_PAGE_PICTURES, `${name}-${theme}.png`);
    await test.info().attach(`${name}-${theme}`, { body: await page.screenshot({ animations: 'disabled', path }), contentType: 'image/png' });
  }
};
/** What New chat's menu says of the machine, read as a person opens it. */
const inMenu = async (page: Page, name: string): Promise<string> => {
  await sidebarOf(page).getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('button', { name: /^Machine (This Mac|studio)$/ }).filter({ visible: true }).click(); // the last chat's place is the next one's
  await page.getByRole('menu', { name: 'Choose a machine' }).getByRole('menuitem').click();
  const menu = page.getByRole('menu', { name: 'Machines' });
  await expect(menu).toContainText(NAME, { timeout: 15_000 });
  await picture(page, name);
  const said = (await menu.textContent()) ?? '';
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await row(page).click();
  return said;
};
const engineHosts = (scene: RemoteScene) => scene.b.log().split('\n').filter((line) => /engine host/i.test(line) && /wak|spawn|start/i.test(line)).length;

for (const direct of [false, true]) {
  test(`each fault of ${NAME} is told as it is, ${direct ? 'straight' : 'over the relay'}`, async () => {
    test.setTimeout(600_000);
    const s = await stage(direct);
    const { scene } = s;
    let { page } = s;
    const ways = direct ? [scene.aDirect!, scene.aHub] : [scene.aHub]; // one gone, the link takes the other
    try {
      await test.step('well: nothing beside its name, and the page is drawn at once and asks one thing', async () => {
        await expect(row(page)).toHaveText(NAME);
        const hosts = engineHosts(scene);
        const [bytes] = [s.count.bytes];
        const drawn = await page.evaluate(async () => {
          const button = document.querySelector<HTMLElement>('[data-machine-row]')!;
          const from = performance.now();
          button.click();
          while (document.querySelector('[data-machine-page] h2') === null) await new Promise((next) => setTimeout(next, 1));
          return performance.now() - from;
        });
        await expect(head(page)).toHaveText(`You can work on ${NAME}`, { timeout: 30_000 });
        await expect(part(page, 'versions')).toContainText('Claude Code 2.1.358, signed in');
        await expect(part(page, 'folders')).toContainText('atlas', { timeout: 60_000 }); // B states its folders to the org by itself
        await expect(part(page, 'works')).toContainText('Chats, sessions in a terminal, terminals, files and pages.');
        await expect(part(page, 'running')).toContainText('Import the tide tables');
        expect(engineHosts(scene), `a look started nothing there\n${scene.b.log().slice(-3000)}`).toBe(hosts);
        test.info().annotations.push({ type: 'figure', description: `page drawn in ${Math.round(drawn)} ms; ${s.count.bytes - bytes} bytes both ways for its look` });
        await picture(page, 'well');
      });

      await test.step('a folder of it opens before any chat, from its page', async () => {
        await part(page, 'folders').getByRole('button', { name: 'Open atlas' }).click();
        await expect(page.getByText('README.md').first()).toBeVisible({ timeout: 30_000 });
        await row(page).click();
        await expect(head(page)).toBeVisible();
      });

      await test.step('Claude Code signed out, then gone, then well', async () => {
        s.claude('signed-out');
        await again(page);
        await expect(head(page)).toHaveText(`Claude Code on ${NAME} isn’t signed in`, { timeout: 30_000 });
        await expect(row(page)).toContainText('needs a sign-in');
        await expect(part(page, 'works')).toContainText('Not now: chats');
        await picture(page, 'signed-out');
        const said = await inMenu(page, 'menu-signed-out');
        expect(said).toContain(`Claude Code on ${NAME} isn’t signed in`);
        expect(said).toContain('See why');
        s.claude('gone');
        await again(page);
        await expect(head(page)).toHaveText(`Claude Code isn’t installed on ${NAME}`, { timeout: 30_000 });
        await expect(row(page)).toContainText('no Claude Code');
        s.claude('signed-in');
        await again(page);
        await expect(head(page)).toHaveText(`You can work on ${NAME}`, { timeout: 30_000 });
        await expect(row(page)).toHaveText(NAME);
      });

      await test.step('read-only', async () => {
        expect((await scene.b.cli(['endpoint', 'policy', '--read-only', 'on'])).status).toBe(0);
        await expect(row(page)).toContainText('read-only', { timeout: 15_000 });
        await expect(head(page)).toContainText('read-only');
        expect((await scene.b.cli(['endpoint', 'policy', '--read-only', 'off'])).status).toBe(0);
        await expect(row(page)).toHaveText(NAME, { timeout: 15_000 });
      });

      await test.step('sminos ends there: the rest goes on', async () => {
        scene.sminos.away();
        await expect(head(page)).toHaveText(`You can work on ${NAME}, except in terminal sessions`, { timeout: 60_000 });
        await expect(part(page, 'works')).toContainText('control of sessions in a terminal');
        await expect(part(page, 'folders')).toContainText('atlas');
        await picture(page, 'no-sminos');
      });

      await test.step('the part that runs chats stops, is told, and a restart there mends it', async () => {
        const dir = join(scene.b.userData, 'supervisor');
        await expect.poll(async () => {
          await scene.b.request('engine.sessions').catch(() => null); // something needs it
          const pid = readLock(dir)?.pid;
          if (pid !== undefined) try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
          return row(page).textContent();
        }, { timeout: 60_000, intervals: [1_500] }).toContain('chats have stopped');
        await expect(head(page)).toHaveText(`The part of MAWS that runs chats on ${NAME} has stopped`);
        await expect(shown(page).getByRole('button', { name: 'Restart chats', exact: true })).toBeVisible();
        await expect(shown(page).locator('[data-machine-there]')).toHaveCount(0);
        await picture(page, 'chats-stopped');
        await scene.b.restart();
        await expect(head(page)).toHaveText(`You can work on ${NAME}`, { timeout: 60_000 });
        await expect(row(page)).toHaveText(NAME);
      });

      await test.step('silent, told with what was known', async () => {
        ways.forEach((way) => way.cut());
        await expect(row(page)).toContainText('doesn’t answer', { timeout: 90_000 });
        await expect(head(page)).toContainText('answer');
        await expect(part(page, 'folders')).toContainText('atlas');
        await expect(part(page, 'works')).toContainText('Not known now.');
        await picture(page, 'silent');
        expect(await inMenu(page, 'menu-silent')).toContain('Doesn’t answer. Last heard from at');
        await part(page, 'running').getByRole('button', { name: 'Import the tide tables' }).click();
        const line = page.locator('[data-link-words]').filter({ visible: true }).first();
        await expect(line).toContainText(`${NAME} doesn’t answer`);
        await picture(page, 'session-silent');
        await line.getByRole('button', { name: `See ${NAME}` }).click();
        await expect(head(page)).toBeVisible();
      });

      await test.step('still told so after a restart of the app, and the way back mends it', async () => {
        await s.relaunch();
        page = s.page;
        await expect(row(page)).toContainText('doesn’t answer', { timeout: 90_000 });
        await row(page).click();
        await expect(head(page)).toContainText('answer');
        await expect(part(page, 'versions')).toContainText('Claude Code 2.1.358');
        await expect(part(page, 'versions')).toContainText(/MAWS \S+, at /);
        await shown(page).getByRole('button', { name: 'Try now' }).click();
        await expect(shown(page).getByRole('button', { name: 'Trying…' })).toBeVisible();
        ways.forEach((way) => way.restore());
        await expect(head(page)).toHaveText(`You can work on ${NAME}`, { timeout: 60_000 });
      });

      if (!direct) {
        await test.step(`${REST_MS / 1_000} s at rest, with the page and without`, async () => {
          for (const at of ['its page open', 'it closed']) {
            if (at === 'it closed') await sidebarOf(page).getByRole('button', { name: /^Fleet/ }).click();
            await page.waitForTimeout(5_000);
            const from = { ...s.count };
            await page.waitForTimeout(REST_MS);
            test.info().annotations.push({ type: 'figure', description: `at rest ${REST_MS / 1_000} s, ${at}: ${s.count.bytes - from.bytes} bytes, ${s.count.times - from.times} arrivals` });
          }
        });
      }
      expect(s.a.consoleErrors()).toEqual([]);
    } catch (error) {
      console.log(`[machine-page] ${error instanceof Error ? error.message : String(error)}\n[machine-page] shown: ${await shown(page).innerText({ timeout: 2_000 }).catch(() => page.locator('body').innerText())}\n[machine-page] held: ${JSON.stringify(await entry(page, scene).catch(() => null))}\n[machine-page] ${NAME}: ${scene.b.log().slice(-6_000)}`);
      throw error;
    } finally {
      for (const { description } of test.info().annotations) console.log(`[machine-page] ${description}`);
      await test.info().attach('b-mawsd.log', { body: scene.b.log(), contentType: 'text/plain' });
      await s.stop();
    }
  });
}

test('a machine with an older MAWS says so, and what works there is not known', async () => {
  const old = process.env.MAWS_MACHINE_PAGE_OLD_ROOT;
  test.skip(old === undefined || !existsSync(old), 'names no older build (MAWS_MACHINE_PAGE_OLD_ROOT)');
  test.setTimeout(300_000);
  const s = await stage(false, old);
  try {
    await row(s.page).click();
    await expect(head(s.page)).toHaveText(`${NAME} answers`);
    await expect(shown(s.page).locator('[data-machine-said]')).toContainText('too old to say');
    // A peer predating machine statements may also lack folders or pages. Only missing work gets a sidebar warning.
    const capabilities = (await entry(s.page, s.scene))!.capabilities!;
    const offersAll = ['rl2.executor.pty-host', 'rl2.streams', 'rl2.folders', 'rl2.read-open'].every((name) => capabilities.includes(name));
    await expect(row(s.page)).toHaveText(offersAll ? NAME : `${NAME}older MAWS`);
    await expect(part(s.page, 'versions')).toContainText('The rest needs a newer MAWS there');
    await expect(part(s.page, 'folders')).toContainText('atlas');
    await picture(s.page, 'older');
    const from = { ...s.count };
    await s.page.waitForTimeout(REST_MS);
    console.log(`[machine-page] older, at rest ${REST_MS / 1_000} s: ${s.count.bytes - from.bytes} bytes, ${s.count.times - from.times} arrivals`);
  } finally {
    await s.stop();
  }
});
