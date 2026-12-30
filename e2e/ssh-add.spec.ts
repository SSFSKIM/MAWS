// Add machine… over SSH in the built app (board ticket 934: docs/doperpowers/specs/2026-12-01-ssh-add-machine-design.md,
// M6, "The e2e group ssh-add walks"; the root spec docs/charter.md, parent pin 254d00aa419ca4504aa17c4582d583837fca6990
// at 5fc131cb7). A harness build with the Org page's fixture (an admin whose Mac signs, or a member) and the SSH run's
// scene beside it (src/main/ssh-add/e2e-scene.ts): the app's own session module drives a fake `ssh` that plays one host
// (e2e/support/fake-ssh.mjs), the packs come from a local server, and the enrollment is a scripted port, since no e2e
// lane has an org that can sign. Everything between, the picker, the sheet, ssh's questions, the run in main and its
// commands, is the product's. The picker lists a scratch home's ~/.ssh/config, never the runner's. Hosts are made up.
//
// The walks: the picker from the machine menu and from the Org page (Acceptance 1); a first contact and a password, a
// host without Claude Code added, the code in one stdin and no argument, and the picker opened again (Acceptance 3, 4, 7,
// 8); an update asked about from the picker's row and the Org row, and told on the machine's page (12). A host that echoes the code, a run beside another
// enrollment, the typed target, the failure cards and the member's greyed menu are the unit suites'
// (src/main/ssh-add/run.test.ts, machines-add.test.tsx, MachineMenu.test.tsx).
// `pnpm e2e:ssh-add` builds the harness; under any other build the group skips.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { LINKS_FILE } from '../src/main/ssh-add/links';
import type { MachineState } from '../src/shared/ipc/schema/machines';
import { readOrMintMachineRef } from '../src/shared/machine/identity-file';
import type { MachineRef } from '../src/shared/machine/ref';
import type { Begun, UpdateAsked, Upkeep, UpkeepRun, UpkeepStatus } from '../src/shared/machine/update';
import { PRESS_LABELS } from '../src/shared/machine/update-words';
import { READY } from '../src/renderer/src/machine/setup/copy';
import { ADD } from '../src/renderer/src/machines-add/copy';
import { ORG, SECTIONS } from '../src/renderer/src/settings-tab/copy';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { settingsDialog } from './support/shell';
import { BUILD_BOX_KEY, BUILD_BOX_REF, buildBoxLink, freshLinuxHost, makeSshAddScene, OLD_BUILD, SCENE_BUILD, sceneOrg, type FakeHost, type SceneEnroll, type SshAddScene } from './support/ssh-add-scene';

const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));
test.skip(!HARNESS_BUILT, "the SSH run's scene needs a harness build's main (pnpm e2e:ssh-add)");

const CODE = 'e2e-code-Zx81Q0p4vT3kRm7Y';
const MATCH = { ref: BUILD_BOX_REF, keyId: BUILD_BOX_KEY };
const MACHINE_MENU = { chip: 'Machine This Mac', menu: 'Choose a machine', remote: 'Remote machine', machines: 'Machines', add: 'Add machine…' } as const;

type Opened = { maws: MawsLaunch; scene: SshAddScene; root: string };

/** A launch over its own scene: the profile, the fake host, the org, the scripted enrollment and the links file. */
async function opened(options: { host: FakeHost; enroll?: SceneEnroll | null; buildBox?: boolean; links?: unknown; machines?: Array<{ ref: string; build: string }> }): Promise<Opened> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-ssh-add-')));
  const userData = join(root, 'profile');
  const local = readOrMintMachineRef(userData);
  const scene = await makeSshAddScene(join(root, 'scene'), {
    host: options.host,
    org: sceneOrg({ local, buildBox: options.buildBox }),
    enroll: options.enroll === undefined ? { code: CODE, candidate: MATCH } : options.enroll,
    machines: options.machines,
  });
  if (options.links !== undefined) writeFileSync(join(userData, LINKS_FILE), JSON.stringify(options.links));
  const maws = await launchMaws({ userData, env: scene.env });
  return { maws, scene, root };
}
async function closed({ maws, scene, root }: Opened): Promise<void> {
  await maws.cleanup();
  await scene.close();
  rmSync(root, { recursive: true, force: true });
}

const picker = (page: Page) => page.getByRole('dialog', { name: ADD.pickerTitle, exact: true });
const sheet = (page: Page) => page.locator('[data-ssh-add-sheet]');
const hostRow = (page: Page, alias: string) => picker(page).locator(`[data-ssh-host="${alias}"]`);

/** New chat, its machine chip, Remote machine ›, and the submenu's last row. */
async function addMachineItem(app: ElectronApplication, page: Page): Promise<Locator> {
  await menu(app, 'session.new');
  const chip = page.getByRole('button', { name: MACHINE_MENU.chip, exact: true }).first();
  await expect(chip, 'the new chat’s machine chip').toBeVisible({ timeout: 30_000 });
  await chip.click();
  const first = page.getByRole('menu', { name: MACHINE_MENU.menu });
  await first.getByRole('menuitem', { name: MACHINE_MENU.remote, exact: true }).click();
  return page.getByRole('menu', { name: MACHINE_MENU.machines }).getByRole('menuitem', { name: MACHINE_MENU.add, exact: true });
}
async function openPicker(app: ElectronApplication, page: Page): Promise<Locator> {
  await (await addMachineItem(app, page)).click();
  await expect(picker(page)).toBeVisible();
  await expect(hostRow(page, 'build-box')).toBeVisible({ timeout: 15_000 });
  return picker(page);
}
/** Picks `alias`, answers the first contact and the password, and waits for the name step. */
async function toNameStep(page: Page, alias = 'build-box', questions = true): Promise<Locator> {
  await hostRow(page, alias).getByRole('option').first().click();
  await expect(sheet(page)).toBeVisible();
  if (questions) {
    const hostKey = page.getByRole('dialog', { name: ADD.hostKeyTitle('build-box.example.com'), exact: true });
    await expect(hostKey.getByText('SHA256:Qm9vdEJveEhvc3RLZXlGaW5nZXJwcmludDAwMDAwMDA')).toBeVisible({ timeout: 20_000 });
    await test.info().attach('ssh-add-host-key', { body: await hostKey.screenshot(), contentType: 'image/png' });
    await hostKey.getByRole('button', { name: ADD.trust, exact: true }).click();
    const password = page.getByRole('dialog', { name: ADD.passwordTitle('build-box.example.com'), exact: true });
    await expect(password).toBeVisible({ timeout: 20_000 });
    await password.getByLabel(ADD.passwordTitle('build-box.example.com')).fill('e2e-password');
    await password.getByRole('button', { name: ADD.connectButton, exact: true }).click();
  }
  await expect(sheet(page)).toHaveAttribute('data-ssh-add-step', /ready|failed|done/, { timeout: 30_000 });
  return sheet(page);
}
const ended = (page: Page) => expect(sheet(page)).toHaveAttribute('data-ssh-add-step', /^(done|failed)$/, { timeout: 60_000 });

test('the picker from the machine menu and from the Org page: the config’s aliases, run nothing, searched', async () => {
  test.setTimeout(120_000);
  const o = await opened({ host: freshLinuxHost() });
  try {
    const { app, page } = o.maws;
    const config = readFileSync(join(o.scene.dir, 'home', '.ssh', 'config'));
    const dialog = await openPicker(app, page);
    // Acceptance 1: build-box with its literal user@hostname:port, gpu-1, gpu-2 and the included jump-1; no pattern, no catch-all
    await expect(dialog.locator('[data-ssh-host]')).toHaveText(['build-boxdev@build-box.example.com:2222', 'gpu-1', 'gpu-2', 'jump-1jump-1.example.com']);
    expect(existsSync(join(o.scene.dir, 'match-exec-ran')), 'no Match exec ran').toBe(false);
    expect(o.scene.log(), 'no ssh process started').toEqual([]);
    await test.info().attach('ssh-add-picker', { body: await dialog.screenshot(), contentType: 'image/png' });
    await page.keyboard.type('gpu');
    await expect(dialog.locator('[data-ssh-host]')).toHaveText(['gpu-1', 'gpu-2']);
    await page.keyboard.press('Escape');
    await expect(dialog.getByRole('textbox', { name: ADD.search })).toHaveValue('');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    expect(readFileSync(join(o.scene.dir, 'home', '.ssh', 'config')).equals(config), '~/.ssh/config untouched').toBe(true);
    // Acceptance 2: a typed target that is not one is refused in the field, and nothing starts
    await openPicker(app, page);
    await picker(page).getByRole('option', { name: ADD.connect, exact: true }).click();
    await page.keyboard.type('-oProxyCommand=x');
    await page.keyboard.press('Enter');
    await expect(picker(page).getByText(ADD.typedRefused, { exact: true })).toBeVisible();
    expect(o.scene.log()).toEqual([]);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    // the Org page's Enroll a machine… opens the same picker
    await menu(app, 'settings.open');
    const settings = settingsDialog(page);
    await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
    await settings.locator('[data-org-enroll]').getByRole('button', { name: ORG.enrollAction, exact: true }).click();
    await expect(picker(page)).toBeVisible();
    await expect(hostRow(page, 'jump-1')).toBeVisible();
  } finally {
    await closed(o);
  }
});

test('a host without Claude Code, added: a first contact and a password, the note on the name step, its last step waiting for the machine, the code in one stdin and no argument, and the picker then reads Enrolled as build-box', async () => {
  test.setTimeout(180_000);
  const o = await opened({ host: freshLinuxHost({ facts: { os: 'Linux', arch: 'x86_64', user: 'dev', home: '/home/dev', claude: false } }) });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    const run = await toNameStep(page);
    await expect(run).toHaveAttribute('data-ssh-add-step', 'ready');
    await expect(run.getByRole('textbox', { name: ORG.machineName })).toHaveValue('build-box');
    await expect(run.getByText(ADD.willInstall('build-box'), { exact: true })).toBeVisible();
    await expect(run.getByText(ADD.noClaude('build-box'), { exact: true })).toBeVisible();
    await test.info().attach('ssh-add-ready', { body: await run.screenshot(), contentType: 'image/png' });
    await run.getByRole('button', { name: ADD.install, exact: true }).click();
    // RW11 H2: signed isn't its end: the last step waits for the machine, which no scene here has, and can be closed
    const last = page.getByRole('dialog', { name: READY.addTitle('build-box'), exact: true });
    await expect(last).toHaveAttribute('data-machine-ready', 'waiting', { timeout: 60_000 });
    await expect(last.getByText(`${READY.added}${READY.waiting('build-box')}`, { exact: true })).toBeVisible();
    await expect(last.getByText(READY.goesOn('build-box'), { exact: true })).toBeVisible({ timeout: 45_000 });
    await test.info().attach('ssh-add-done', { body: await last.screenshot(), contentType: 'image/png' });
    // Acceptance 7: the code in the bytes of one channel's stdin, and in no argument of any process the fake was
    const log = o.scene.log();
    expect(log.filter((entry) => entry.stdin?.includes(CODE)).map((entry) => entry.command)).toEqual([`'/home/dev/.config/MAWS/mawsd/bin/mawsd' 'enroll' '--name' 'build-box' '--json'`]);
    expect(log.filter((entry) => entry.argv?.some((arg) => arg.includes(CODE)))).toEqual([]);
    expect(log.filter((entry) => entry.asked !== undefined).map((entry) => entry.answered)).toEqual([true, true]);
    expect(await page.locator('body').innerText()).not.toContain(CODE);
    await last.getByRole('button', { name: READY.done, exact: true }).click();
    await expect(last).toHaveCount(0);
    await openPicker(app, page);
    await expect(hostRow(page, 'build-box')).toContainText(ADD.enrolledAs('build-box'));
  } finally {
    await closed(o);
  }
});

// RW11 H5: an update is ssh.upkeep's (src/shared/machine/update.ts). No e2e lane has an org that can sign nor a machine that is
// up, and main offers an update only under both, so what main says is scripted here at its commands and events: the windows'
// walk is the product's, and main's own part is src/main/upkeep's suites'.
test('an update: asked about from the picker’s row and from the Org row, told on the machine’s page as it goes, and what became of it', async () => {
  test.setTimeout(180_000);
  const o = await opened({ host: freshLinuxHost({ questions: [] }), buildBox: true, links: buildBoxLink() });
  try {
    const { app, page } = o.maws;
    const from = { version: '1.21.3', commit: OLD_BUILD.sha };
    const to = { version: '1.24.0', commit: SCENE_BUILD.sha };
    const way = { by: 'ssh', host: 'build-box' } as const;
    const offers: UpkeepStatus['offers'] = [{ machine: BUILD_BOX_REF as MachineRef, update: { from, to, way }, look: null }];
    const at = () => new Date().toISOString();
    const answers = {
      'ssh.upkeep.status': { offers, runs: [] } satisfies UpkeepStatus,
      'ssh.upkeep.ask': { answered: true, question: 'q1', facts: { from, to, way, ends: { stops: [], goesOn: [], known: { stops: true, goesOn: true } }, asOf: at() } } satisfies UpdateAsked,
      'ssh.upkeep.begin': { is: 'begun', run: 1 } satisfies Begun,
      'ssh.upkeep.dismiss': null,
    };
    await app.evaluate(({ ipcMain }, given) => {
      const handlers = (ipcMain as unknown as { _invokeHandlers: Map<string, (event: unknown, input: unknown) => unknown> })._invokeHandlers;
      const sent: unknown[] = ((globalThis as { __upkeepSent?: unknown[] }).__upkeepSent = []);
      for (const [name, value] of Object.entries(given))
        handlers.set(`maws:cmd:${name}`, async (_, input) => {
          sent.push([name, input]);
          return { ok: true, value: value ?? undefined };
        });
    }, answers);
    const sent = () => app.evaluate(() => (globalThis as unknown as { __upkeepSent: Array<[string, unknown]> }).__upkeepSent);
    const tell = (name: string, value: unknown) =>
      app.evaluate(({ BrowserWindow }, [channel, payload]) => {
        for (const win of BrowserWindow.getAllWindows()) if (!win.isDestroyed()) win.webContents.send(channel as string, payload);
      }, [`maws:evt:${name}`, value] as const);
    const here = await page.evaluate(() => (window as unknown as { maws: { invoke(name: string): Promise<{ value: { machines: MachineState[] } }> } }).maws.invoke('machines.list')).then((result) => result.value.machines.filter((machine) => machine.local));
    const buildBox = (more: Partial<MachineState>) => tell('machines.changed', { machines: [...here, { ref: BUILD_BOX_REF, name: 'build-box', local: false, state: 'up', since: at(), generation: 1, carrier: 'relay', ...more }] });
    const run = (more: Partial<UpkeepRun>) => tell('ssh.upkeep.changed', { offers: [], runs: [{ run: 1, machine: BUILD_BOX_REF, host: 'build-box', act: 'update', step: 'connecting', progress: null, prompt: null, stoppable: true, end: null, ...more }] });
    const question = page.getByRole('dialog', { name: 'Update MAWS on build-box?', exact: true });
    const update = (within: Locator) => within.getByText(PRESS_LABELS.update, { exact: true });

    await buildBox({});
    await tell('ssh.upkeep.changed', { offers, runs: [] });
    // the picker's row
    await openPicker(app, page);
    await expect(hostRow(page, 'build-box')).toContainText(ADD.enrolledAs('build-box'));
    await update(hostRow(page, 'build-box')).click();
    await expect(question).toBeVisible();
    await expect(question).toContainText('From 1.21.3 to 1.24.0');
    await test.info().attach('update-question', { body: await question.screenshot(), contentType: 'image/png' });
    await page.keyboard.press('Escape');
    await expect(question).toHaveCount(0);
    expect((await sent()).filter(([name]) => name === 'ssh.upkeep.begin'), 'asked about, not begun').toEqual([]);
    // the Org row's visible action, confirmed by the keyboard
    await menu(app, 'settings.open');
    const settings = settingsDialog(page);
    await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
    await update(settings.locator(`#org-machine-${BUILD_BOX_REF}`)).click();
    await expect(question.getByRole('button', { name: 'Update MAWS', exact: true })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(question).toHaveCount(0);
    expect((await sent()).filter(([name]) => name === 'ssh.upkeep.begin')).toEqual([['ssh.upkeep.begin', { machine: BUILD_BOX_REF, question: 'q1' }]]);
    // the machine's page, in place of the settings: the run, then what became of it
    const machinePage = page.locator('[data-machine-page]');
    await expect(machinePage).toBeVisible();
    await expect(settings).toHaveCount(0);
    const asked = at();
    const upkeep = (more: Partial<Upkeep>): Partial<MachineState> => ({ upkeep: { act: 'update', at: asked, to, stands: 'going', build: null, quiet: null, until: null, ...more } });
    await buildBox(upkeep({}));
    await run({ step: 'copying', progress: { done: 12e6, total: 48e6 } });
    await expect(machinePage.getByText('Copying MAWS 1.24.0 to build-box, 12 of 48 MB', { exact: true })).toBeVisible();
    await expect(machinePage.getByRole('button', { name: 'Stop', exact: true })).toBeVisible();
    await buildBox({ ...upkeep({ quiet: at() }), state: 'down' });
    await run({ step: 'acting', stoppable: false });
    await expect(machinePage.getByRole('heading', { level: 2 })).toHaveText(/build-box is being updated/);
    await expect(machinePage.getByRole('button', { name: 'Stop', exact: true })).toHaveCount(0);
    await test.info().attach('update-run', { body: await page.screenshot(), contentType: 'image/png' });
    await buildBox(upkeep({ stands: 'done', build: to }));
    await run({ step: 'acting', stoppable: false, end: { is: 'in' } });
    await expect(machinePage.getByText(/^build-box runs MAWS 1\.24\.0 now, as you asked at /)).toBeVisible();
    await expect(update(machinePage), 'nothing more to update').toHaveCount(0);
  } finally {
    await closed(o);
  }
});
