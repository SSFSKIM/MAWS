// RW11 H4: from the weekly reminder through the day every machine refuses acts. Real app signer,
// hub, relay and mawsd. Only the admin making the initial chain dates it in the past.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchMaws, type MawsLaunch } from './support/launch';
import { acts, entry, head, openPage, picture, row, said } from './support/machine-restart';
import { appRoot } from './support/machine-update';
import { menu } from './support/menu';
import { endProfileProcesses } from './support/processes';
import { invoke } from './support/remote-page';
import { deviceOf, startRemoteScene, type RemoteScene } from './support/remote-scene';
import { settingsDialog } from './support/shell';
import { showView } from './support/sidebar';

test.skip(process.env.MAWS_MACHINE_JOURNEY !== '1', 'RW11 H4 on the Linux pool');
test.use({ trace: 'off', video: 'off', screenshot: 'off', actionTimeout: 30_000 });

// Cancel automatic prompts, count Touch ID calls and capture notifications at the native boundary.
// Shorten the one-hour checks without changing the clock of the app, the hub or the machine.
const native = `
const { dialog, systemPreferences, Notification } = require('electron');
const facts = globalThis.renewal = { allow: false, asks: 0, notices: [] };
dialog.showMessageBox = async () => ({ response: 0, checkboxChecked: false });
systemPreferences.promptTouchID = async () => {
  facts.asks++;
  if (!facts.allow) throw new Error('cancelled');
};
Notification.isSupported = () => true;
Notification.prototype.show = function () { facts.notices.push(this.body); };
const interval = globalThis.setInterval;
globalThis.setInterval = (fn, ms, ...args) => interval(fn, ms === 3600000 ? 500 : ms, ...args);
`;
type Native = { renewal: { allow: boolean; asks: number; notices: string[] } };

for (const days of [7, 21, 31]) test(`org state ${days} days old on the signing Mac`, async () => {
  test.setTimeout(180_000);
  const root = mkdtempSync('/tmp/rworg-');
  const profile = join(root, 'app');
  const first = join(root, 'first');
  mkdirSync(profile);
  mkdirSync(first);
  const requireFirst = join(root, 'native.cjs');
  writeFileSync(requireFirst, native);
  let scene: RemoteScene | undefined;
  let a: MawsLaunch | undefined;
  try {
    const clock = Date;
    globalThis.Date = new Proxy(clock, {
      construct: (ctor, args) => Reflect.construct(ctor, args.length ? args : [clock.now() - days * 86_400_000]),
    });
    try {
      scene = await startRemoteScene({ scratch: join(root, 'scene'), aUserData: first, b: { root: '/tmp', buildRoot: appRoot(), name: 'studio', env: { HOME: root } } });
      await scene.org.signIn(profile, await deviceOf(root, profile));
    } finally {
      globalThis.Date = clock;
    }
    const { org, b } = scene;
    const before = (await org.chain()).chain.at(-1)!.state;
    a = await launchMaws({ root: appRoot(), userData: profile, privateEvidence: true, requireFirst, env: { HOME: root, MAWS_E2E_FOREGROUND: '1', MAWS_DEV_STANDIN_USER: org.admin.email } });
    const { page, app } = a;
    const nativeCalls = () => app.evaluate(() => (globalThis as unknown as Native).renewal);
    await showView(page, 'Projects');
    await openPage(page);
    await expect.poll(async () => (await entry(page, scene!))?.carrier, { timeout: 30_000 }).toBe('relay');
    const settings = settingsDialog(page);
    const renew = settings.getByRole('button', { name: 'Re-sign now', exact: true });
    if (days === 7) {
      await menu(app, 'settings.open');
      await expect(renew).toBeEnabled();
      await expect(settings.getByText('Org state is 7 days old')).toBeVisible();
      await renew.scrollIntoViewIfNeeded();
      await picture(page, 'org-weekly');
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().forEach(w => w.blur()));
      await expect.poll(async () => (await nativeCalls()).notices).toContainEqual(expect.stringMatching(/org state is 7 days old.*Touch ID/));
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.focus());
      await expect.poll(async () => (await nativeCalls()).asks).toBe(1);
      expect((await nativeCalls()).notices.filter(text => text.includes('org state'))).toHaveLength(1);
      console.log('[org] day 7', await nativeCalls());
      return;
    }
    if (days === 21) {
      const warning = page.getByTestId('org-warning');
      await expect(warning).toBeInViewport();
      await expect(warning).toContainText('Remote requests stop on');
      await expect(warning.getByRole('button', { name: 'Open Org settings' })).toBeEnabled();
      await expect.poll(async () => (await entry(page, scene!))?.said?.heard?.may?.chat).toBe(true);
      await picture(page, 'org-warning');
      await menu(app, 'sidebar.toggle');
      await picture(page, 'org-collapsed');
      console.log('[org] warning visible with sidebar collapsed:', await warning.isVisible());
      return;
    }
    await expect(head(page)).toHaveText('The org’s state is over a month old, so studio takes nothing from here', { timeout: 30_000 });
    await expect(said(page)).toContainText(/Re-sign now.*Org settings/);
    await expect(page.getByTestId('org-warning')).toContainText('Remote requests stopped');
    await picture(page, 'org-stopped');
    await acts(page).getByRole('button', { name: 'Open Org settings' }).click();
    await expect(renew).toBeInViewport();
    await picture(page, 'org-renew');
    await app.evaluate(() => { (globalThis as unknown as Native).renewal.allow = true; });
    const prompts = (await nativeCalls()).asks;
    const start = performance.now();
    await renew.click();
    await expect(renew).toHaveCount(0, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await expect(row(page)).not.toContainText('org state too old', { timeout: 10_000 });
    await expect.poll(async () => (await entry(page, scene!))?.said?.heard?.may?.chat, { intervals: [50], timeout: 10_000 }).toBe(true);
    console.log(`[org] Re-sign now to the machine accepting acts: ${Math.round(performance.now() - start)} ms`);
    expect((await nativeCalls()).asks).toBe(prompts + 1);
    const folder = join(root, 'atlas');
    mkdirSync(folder);
    await invoke(page, 'session.projects.addFolder', { directory: folder }, b.ref);
    console.log(`[org] Re-sign now to successful project add on studio: ${Math.round(performance.now() - start)} ms`);
    expect((await org.chain()).chain.at(-1)!.state.version).toBe(before.version + 1);
    await expect(page.getByTestId('org-warning')).toHaveCount(0);
  } finally {
    try {
      if (a) {
        a.app.process().once('exit', () => void endProfileProcesses(profile));
        await a.cleanup();
      }
    } finally {
      await scene?.stop();
      rmSync(root, { recursive: true, force: true });
    }
  }
});
