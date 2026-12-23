// P5 O15 M2 (docs/doperpowers/plans/2026-11-10-p5-o15-recomposition.md, acceptance 2, Interfaces §B, §C cases 1 and 2):
// the repair window end to end on the built app, a launch `mawsd` cannot start. The failure is the suite's fault file
// (MAWS_E2E_UNIT_FAULT, honoured only under MAWS_E2E=1 on an unpackaged build and a scratch profile), which replaces §A's
// answer with the kind it holds and `why` "e2e fault"; removed, the launch's own row answers again (a private `mawsd`).
// So this case proves the window and what main does and does not compose around it; §A's own rows are
// src/main/hosts/daemon.test.ts's, the window's attempts, Open Login Items and its close src/main/repair/'s tests'. Run
// by `pnpm e2e:supervisor-daemon` (MAWS_SUPERVISOR_E2E=1).
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { RepairState } from '@shared/repair';
import { DAEMON_FILES } from '@shared/daemon/files';
import { invoke } from './support/c7-replay';
import { appWindow, launchMaws, type MawsLaunch } from './support/launch';

test.skip(process.env.MAWS_SUPERVISOR_E2E !== '1', 'the repair window e2e runs under pnpm e2e:supervisor-daemon (MAWS_SUPERVISOR_E2E=1)');

let launch: MawsLaunch | null = null;
test.afterEach(async () => {
  await launch?.cleanup();
  launch = null;
});

// A launch whose first outcome is `kind`: the fault file, in the test's output directory, written before the app starts
async function launchFaulted(kind: RepairState['kind']): Promise<{ maws: MawsLaunch; fault: string }> {
  const fault = test.info().outputPath('unit-fault');
  mkdirSync(dirname(fault), { recursive: true });
  writeFileSync(fault, kind);
  const maws = await launchMaws({ firstWindow: 'repair', env: { MAWS_E2E_UNIT_FAULT: fault } });
  return { maws, fault };
}

const windowCount = (app: ElectronApplication) => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed()).length);
const hasAppBridge = (page: Page) => page.evaluate(() => typeof (window as unknown as { maws?: unknown }).maws !== 'undefined');

test('the daemon cannot start: the repair window and nothing else; once it can, Try Again opens the app', async () => {
  const { maws, fault } = await launchFaulted('not-started');
  launch = maws;
  const page = maws.page;
  await expect(page.getByRole('heading', { name: "MAWS's machine daemon did not start" })).toBeVisible();
  await expect(page.getByText('e2e fault', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try Again' })).toBeFocused(); // a development build's label, the default
  expect(await hasAppBridge(page), 'the repair page has no app bridge').toBe(false);
  expect(await windowCount(maws.app), 'no app window').toBe(1);
  expect(existsSync(join(maws.userData, 'spine.lock')), 'spine.lock is held by no process').toBe(false);
  expect(existsSync(join(maws.userData, DAEMON_FILES.dir, DAEMON_FILES.lock)), 'no mawsd lock under the profile').toBe(false);

  rmSync(fault);
  const closed = page.waitForEvent('close');
  await page.getByRole('button', { name: 'Try Again' }).click();
  await closed;
  const app = await appWindow(maws.app);
  expect(await hasAppBridge(app), 'the app window').toBe(true);
  await expect.poll(async () => (await invoke(app, 'session.list', {})).ok, { timeout: 30_000, message: 'the session list loads' }).toBe(true);
  expect(await windowCount(maws.app), 'the repair window is gone').toBe(1);
});
