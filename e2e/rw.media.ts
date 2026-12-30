// X10. The real composer and endpoint, with only the terminal's local sminos socket played.
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { addressOf } from '../src/shared/machine/address';
import { FULL_CAPABILITIES } from '../test/support/fake-bridge';
import { NativeRoute } from '../test/support/rw/route';
import { launchMaws, type MawsLaunch } from './support/launch';
import { cleanupAll, linkOf, trust } from './support/remote-latency-page';
import { startRemoteScene, type RemoteScene } from './support/remote-scene';
import { openFolds, showProjectList, sidebarOf } from './support/sidebar';
import { seedTranscript } from './support/side-replay';

for (const carrier of ['direct', 'relay']) {
  test(`a remote terminal takes four attachments and their caption, ${carrier}`, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-media-')));
    const aUserData = join(root, 'a');
    const cwd = join(root, 'checkout');
    mkdirSync(aUserData);
    mkdirSync(cwd);
    const engine = 'ab12cd34-0000-4000-8000-000000000001';
    const launch = 'terminal-one';
    const row = { parentUuid: null, isSidechain: false, type: 'user', uuid: 'ab12cd34-0000-4000-8000-000000000002', timestamp: new Date().toISOString(), sessionId: engine, cwd, version: '2.1.312', message: { role: 'user', content: 'Check the drawings.' } };
    const route = new NativeRoute(`macos/${carrier}/impaired`);
    const received: { name: string; args: Record<string, unknown> }[] = [];
    let scene: RemoteScene | undefined;
    let client: MawsLaunch | undefined;
    try {
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData, route, b: { env: { HOME: root }, prepare: (paths) => {
        trust(cwd)(paths);
        seedTranscript(paths.claudeConfigDir, cwd, engine, [row]);
      } } });
      const ref = scene.b.ref;
      route.bindTarget(ref);
      scene.sminos.laneA('drawings', {
        engine, title: 'Check the drawings', cwd, owners: [scene.member], launch, main: [row], agents: {}, subagents: [],
        capabilities: FULL_CAPABILITIES,
        rpc({ rpc: name, args }) {
          received.push({ name, args });
          return { state: 'done', result: name === 'media' ? { queued: true, upload: 'upload-1' } : { entered: true, uuid: 'row-2' } };
        },
      });
      client = await launchMaws({ userData: aUserData, env: { MAWS_DEV_ORG: scene.devOrgDir(route.direct), MAWS_MACHINE_NAME: 'A', MAWS_E2E_STEP_UP: 'accept' } });
      const { page } = client;
      await expect.poll(async () => (await linkOf(page, ref))?.carrier, { timeout: 60_000 }).toBe(carrier);
      await showProjectList(page);
      const project = sidebarOf(page).locator(`[data-kind="project"][data-tree-id="p:machine:${ref}"]`);
      await expect(project).toBeVisible({ timeout: 60_000 });
      if ((await project.getAttribute('aria-expanded')) !== 'true') await project.locator('[data-project-line]').click();
      await openFolds(page, project);
      await sidebarOf(page).locator(`[role="treeitem"][data-tree-id="s:${addressOf(ref, engine)}"]`).click({ timeout: 60_000 });
      const main = page.locator('[data-region="main"]');
      const editor = main.getByRole('textbox', { name: 'Message' });
      await expect(editor).toBeEditable({ timeout: 60_000 });
      const theme = carrier === 'relay' ? 'dark' : 'light';
      await page.evaluate<unknown, typeof theme>((t) => window.maws.invoke('settings.set', { theme: t }), theme);
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await main.getByRole('button', { name: 'Add files, photos or commands' }).click();
      await expect(page.getByRole('menuitem', { name: 'Images and PDFs…' })).toBeEnabled({ timeout: 30_000 });
      const picture = (what: string) => page.screenshot({ path: join(process.cwd(), 'test-results', 'rw10-g6', `${what}-${theme}.png`) });
      await picture('picker');
      await page.keyboard.press('Escape');
      await editor.evaluate((target) => {
        const data = new DataTransfer();
        const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), (ch) => ch.charCodeAt(0));
        data.items.add(new File([png], 'detail.png', { type: 'image/png' }));
        for (const name of ['plans', 'inset', 'notes']) data.items.add(new File(['%PDF-1.4\n1 0 obj << >> endobj\n', new Uint8Array(name === 'plans' ? 4 * 1024 ** 2 : 0), '\n%%EOF\n'], name + '.pdf', { type: 'application/pdf' }));
        const box = target.getBoundingClientRect();
        target.dispatchEvent(new DragEvent('drop', { dataTransfer: data, clientX: box.left + 5, clientY: box.top + 5, bubbles: true, cancelable: true }));
      });
      const attached = main.getByRole('list', { name: 'attachments' });
      for (const name of ['detail.png', 'plans.pdf', 'inset.pdf', 'notes.pdf']) await expect(attached.getByText(name)).toBeVisible();
      await editor.click();
      await editor.pressSequentially('Compare these drawings.');
      await picture('attachments');
      const terminal = await page.evaluate(async ([machine, path]) => {
        async function ask<T>(command: string, input: unknown): Promise<T> {
          const result = await window.maws.invoke(command as never, input as never, machine) as { ok: boolean; value?: T; error?: { message: string } };
          if (!result.ok) throw new Error(`${command}: ${result.error?.message}`);
          return result.value as T;
        }
        const opened = await ask<{ binding: string; status: string; reason?: string }>('folder.open', { path });
        if (opened.status !== 'open') throw new Error('folder.open: ' + JSON.stringify(opened));
        const { binding } = opened;
        const { ptyId } = await ask<{ ptyId: string }>('pty.spawnIn', { binding, chat: 'test-chat', label: 'typing', cols: 80, rows: 24 });
        if (!ptyId) throw new Error('the typing terminal did not start');
        await ask('pty.attach', { ptyId });
        const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
        await wait(3000);
        await ask('pty.write', { ptyId, data: 'cat > /dev/null\n' });
        await wait(1000);
        return ptyId;
      }, [ref, cwd] as const);
      const latency = () => page.evaluate(async ([machine, ptyId]) => {
        async function ask<T>(command: string, input: unknown): Promise<T> {
          const result = await window.maws.invoke(command as never, input as never, machine) as { ok: boolean; value?: T; error?: { message: string } };
          if (!result.ok) throw new Error(`${command}: ${result.error?.message}`);
          return result.value as T;
        }
        const wait = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));
        let echo: (() => void) | undefined;
        const off = window.maws.on('pty.data', (event) => {
          if (event.ptyId === ptyId && event.data.includes(120)) echo?.();
        });
        const keys = async () => {
          const ms: number[] = [];
          for (let i = 0; i < 32; i++) {
            const back = new Promise<void>((done) => { echo = done; });
            const start = performance.now();
            await ask('pty.write', { ptyId, data: 'x' });
            await back;
            ms.push(performance.now() - start);
            echo = undefined;
            await wait(20);
          }
          ms.sort((a, b) => a - b);
          return { median: Math.round(ms[15]!), p95: Math.round(ms[30]!) };
        };
        try { return (await keys()).p95; } finally { off(); }
      }, [ref, terminal] as const);
      const quiet = await latency();
      const start = performance.now();
      await editor.press('Enter');
      const loaded = await latency();
      await expect.poll(() => received.map((item) => item.name), { timeout: 60_000 }).toEqual(['media', 'send']);
      const files = received[0]!.args.attachments as { name: string; data: string }[];
      expect(files.map((f) => f.name)).toEqual(['detail.png', 'plans.pdf', 'inset.pdf', 'notes.pdf']);
      expect(Buffer.from(files[1]!.data, 'base64').length).toBeGreaterThan(4 * 1024 ** 2);
      expect(received[1]!.args.text).toBe('Compare these drawings.');
      await expect(attached).toHaveCount(0);
      console.log('X10 media', JSON.stringify({ carrier, quiet, loaded, extra: loaded - quiet, elapsed: performance.now() - start, traffic: route.traffic }));
      expect(loaded - quiet).toBeLessThanOrEqual(100);
      await picture('after-send');
      // A restart into the older offer must withdraw the picker, not just refuse the eventual send.
      await scene.b.restart({ env: { MAWS_E2E: '1', MAWS_E2E_ENDPOINT_WITHOUT: 'rl2.terminal-media' } });
      await expect.poll(async () => {
        const state = await linkOf(page, ref);
        return state?.state === 'up' && state.capabilities?.includes('rl2.terminal-media') === false;
      }, { timeout: 60_000 }).toBe(true);
      await expect(editor).toBeEditable({ timeout: 60_000 });
      await main.getByRole('button', { name: 'Add files, photos or commands' }).click();
      const item = page.getByRole('menuitem', { name: 'Images and PDFs…' });
      await expect(item).toBeDisabled();
      await item.hover();
      await expect(item).toHaveAccessibleDescription(/Update MAWS on .* to attach images or PDFs/);
      await expect(item.locator('[data-row-note][data-open]')).toBeVisible();
      await picture('older-peer');
      expect(received.map(r => r.name)).toEqual(['media', 'send']);
    } finally {
      await cleanupAll([() => client?.cleanup(), () => scene?.stop(), () => rmSync(root, { recursive: true, force: true })]);
    }
  });
}
