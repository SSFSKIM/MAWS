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
// 8); a host that echoes the code (7); a mismatch and what was left (9); a Mac with no MAWS (11); an update from the
// picker and the Org row's action (12); two windows over one seeded enrollment (10); the greyed menu for a member (13),
// over the registry fixture, which seeds the RL2 machine the chip needs to show for them.
// `pnpm e2e:ssh-add` builds the harness; under any other build the group skips.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { LINKS_FILE } from '../src/main/ssh-add/links';
import { readOrMintMachineRef } from '../src/shared/machine/identity-file';
import { ADD } from '../src/renderer/src/machines-add/copy';
import { ORG, SECTIONS } from '../src/renderer/src/settings-tab/copy';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';
import { seamReady } from './support/documents';
import { menu } from './support/menu';
import { settingsDialog } from './support/shell';
import { BUILD_BOX_KEY, BUILD_BOX_REF, buildBoxLink, freshLinuxHost, makeSshAddScene, memberRegistry, OLD_BUILD, sceneOrg, type FakeHost, type SceneEnroll, type SshAddScene } from './support/ssh-add-scene';

const HARNESS_BUILT = !process.env.MAWS_E2E_EXECUTABLE && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));
test.skip(!HARNESS_BUILT, "the SSH run's scene needs a harness build's main (pnpm e2e:ssh-add)");

const CODE = 'e2e-code-Zx81Q0p4vT3kRm7Y';
const MATCH = { ref: BUILD_BOX_REF, keyId: BUILD_BOX_KEY };
const MACHINE_MENU = { chip: 'Machine This Mac', menu: 'Choose a machine', remote: 'Remote machine', machines: 'Machines', add: 'Add machine…' } as const;

type Opened = { maws: MawsLaunch; scene: SshAddScene; root: string };

/** A launch over its own scene: the profile, the fake host, the org, the scripted enrollment and the links file. */
async function opened(options: { host: FakeHost; enroll?: SceneEnroll | null; buildBox?: boolean; enrolling?: unknown; links?: unknown; machines?: Array<{ ref: string; build: string }> }): Promise<Opened> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-ssh-add-')));
  const userData = join(root, 'profile');
  const local = readOrMintMachineRef(userData);
  const scene = await makeSshAddScene(join(root, 'scene'), {
    host: options.host,
    org: sceneOrg({ local, buildBox: options.buildBox, enrolling: options.enrolling }),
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

test('a host without Claude Code, added: a first contact and a password, the note on the name step and on Done, the code in one stdin and no argument, and the picker then reads Enrolled as build-box', async () => {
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
    await expect(run.getByText(ADD.claudeCommand, { exact: true })).toBeVisible();
    await test.info().attach('ssh-add-ready', { body: await run.screenshot(), contentType: 'image/png' });
    await run.getByRole('button', { name: ADD.install, exact: true }).click();
    await ended(page);
    await expect(run.getByText(ADD.added('build-box'), { exact: true })).toBeVisible();
    await expect(run.getByText(ADD.noClaude('build-box'), { exact: true })).toBeVisible();
    await expect(run.getByText(ADD.claudeCommand, { exact: true }), 'the command on Done as at Ready').toBeVisible();
    await test.info().attach('ssh-add-done', { body: await run.screenshot(), contentType: 'image/png' });
    // Acceptance 7: the code in the bytes of one channel's stdin, and in no argument of any process the fake was
    const log = o.scene.log();
    expect(log.filter((entry) => entry.stdin?.includes(CODE)).map((entry) => entry.command)).toEqual([`'/home/dev/.config/MAWS/mawsd/bin/mawsd' 'enroll' '--name' 'build-box' '--json'`]);
    expect(log.filter((entry) => entry.argv?.some((arg) => arg.includes(CODE)))).toEqual([]);
    expect(log.filter((entry) => entry.asked !== undefined).map((entry) => entry.answered)).toEqual([true, true]);
    expect(await page.locator('body').innerText()).not.toContain(CODE);
    await run.getByRole('button', { name: ADD.done, exact: true }).click();
    await expect(sheet(page)).toHaveCount(0);
    await openPicker(app, page);
    await expect(hostRow(page, 'build-box')).toContainText(ADD.enrolledAs('build-box'));
  } finally {
    await closed(o);
  }
});

test('a host that echoes the code into its output and its JSON: the sheet never shows it', async () => {
  test.setTimeout(180_000);
  const o = await opened({ host: freshLinuxHost({ echo: true }) });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    const run = await toNameStep(page);
    await run.getByRole('button', { name: ADD.install, exact: true }).click();
    await ended(page);
    await expect(run.getByText(ADD.added('build-box'), { exact: true })).toBeVisible();
    expect(await page.locator('body').innerText()).not.toContain(CODE);
    expect(await sheet(page).innerHTML()).not.toContain(CODE);
  } finally {
    await closed(o);
  }
});

test('a typed target starts: its sheet is named as it was typed, and ssh is given its port', async () => {
  test.setTimeout(120_000);
  const o = await opened({ host: freshLinuxHost({ questions: [] }) });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    await picker(page).getByRole('option', { name: ADD.connect, exact: true }).click();
    await picker(page).getByRole('textbox', { name: ADD.typedPlaceholder }).fill('dev@build-box.example.com:2222');
    await picker(page).getByRole('button', { name: ADD.connectButton, exact: true }).click();
    await expect(sheet(page).getByText(ADD.addTitle('dev@build-box.example.com:2222'), { exact: true }).first()).toBeVisible({ timeout: 15_000 });
    await expect(sheet(page)).toHaveAttribute('data-ssh-add-step', 'ready', { timeout: 30_000 });
    const masters = o.scene.log().filter((entry) => entry.argv?.includes('-M') === true && !entry.argv.includes('-G'));
    expect(masters.length, 'a master was started').toBeGreaterThan(0);
    for (const master of masters) expect(master.argv!.some((arg, at, argv) => arg === '-p' && argv[at + 1] === '2222'), 'the master is given -p 2222').toBe(true);
  } finally {
    await closed(o);
  }
});

test('keys that do not match: the run ends saying the machine is enrolled with the hub, not in the org, and nothing was signed', async () => {
  test.setTimeout(180_000);
  const o = await opened({ host: freshLinuxHost(), enroll: { code: CODE, candidate: { ref: BUILD_BOX_REF, keyId: 'AnotherKeyId0000000001' } } });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    const run = await toNameStep(page);
    await run.getByRole('button', { name: ADD.install, exact: true }).click();
    await ended(page);
    const card = run.locator('[data-failure="keys-mismatch"]');
    await expect(card.getByText('The keys don’t match', { exact: true })).toBeVisible();
    await expect(card.locator('[data-left="unsigned"]')).toContainText('build-box is enrolled with the hub as build-box, but it isn’t in your org. Nothing was signed.');
    expect((await run.innerText()).toLowerCase()).not.toContain('unenroll');
    expect(o.scene.log().some((entry) => entry.command?.includes("'unenroll'") || entry.command?.includes("'endpoint' 'unenroll'"))).toBe(false);
    await test.info().attach('ssh-add-keys-mismatch', { body: await run.screenshot(), contentType: 'image/png' });
  } finally {
    await closed(o);
  }
});

test('a Mac that has no MAWS: Install MAWS on build-box, then try again, and nothing copied', async () => {
  test.setTimeout(120_000);
  const o = await opened({ host: freshLinuxHost({ facts: { os: 'Darwin', arch: 'arm64', user: 'dev', home: '/Users/dev' } }) });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    await toNameStep(page);
    await expect(sheet(page).locator('[data-failure="mac-no-maws"]')).toContainText('Install MAWS on build-box, then try again');
    expect(o.scene.log().some((entry) => entry.command?.startsWith("'/bin/sh'"))).toBe(false);
  } finally {
    await closed(o);
  }
});

test('an update: Update mawsd on the picker’s row and on the Org row; the update installs this build and the mark goes', async () => {
  test.setTimeout(180_000);
  const host = freshLinuxHost({
    questions: [],
    mawsd: { ref: BUILD_BOX_REF, running: true, commit: OLD_BUILD.sha.slice(0, 9), installed: { sha: OLD_BUILD.sha, order: OLD_BUILD.order }, keys: { enrollment: 'org-listed', name: 'build-box', org: 'e2e-org', ref: BUILD_BOX_REF, delegated: false, keyId: BUILD_BOX_KEY } },
    install: { ok: true, change: 'replaced' },
  });
  const o = await opened({ host, buildBox: true, links: buildBoxLink(), machines: [{ ref: BUILD_BOX_REF, build: `0.0.0+${OLD_BUILD.sha.slice(0, 9)}` }] });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    await expect(hostRow(page, 'build-box')).toContainText(ADD.enrolledAs('build-box'));
    await expect(hostRow(page, 'build-box').getByRole('option', { name: ADD.update, exact: true })).toBeVisible();
    await page.keyboard.press('Escape');
    // the Org row's visible action
    await menu(app, 'settings.open');
    const settings = settingsDialog(page);
    await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
    const row = settings.locator(`#org-machine-${BUILD_BOX_REF}`);
    await row.getByRole('button', { name: ADD.update, exact: true }).click();
    await expect(sheet(page).getByText(ADD.updateTitle('build-box'), { exact: true })).toBeVisible();
    await ended(page);
    await expect(sheet(page).getByText(ADD.updated('build-box'), { exact: true })).toBeVisible();
    await sheet(page).getByRole('button', { name: ADD.done, exact: true }).click();
    await expect(row.getByRole('button', { name: ADD.update, exact: true }), 'the mark gone').toHaveCount(0, { timeout: 15_000 });
  } finally {
    await closed(o);
  }
});

// The picker opens in the first window before the second exists, since a menu item runs in the first window when none is
// focused (src/main/menu.ts); the second window reaches Settings by its sidebar's gear.
test('two windows over one seeded enrollment: one window’s sheet takes it up, the other’s run is refused busy, and the sheet still shows its candidate', async () => {
  test.setTimeout(180_000);
  const candidate = { name: 'gpu-box-02', ref: 'gpuBox02Ref0000000000x', keyId: 'gpuBox02Key00000000001', digest: 'seeded-digest' };
  const enrolling = { generation: 2, name: 'gpu-box-02', replace: null, expires: new Date(Date.now() + 50 * 60_000).toISOString(), candidate, problem: null, owner: 'sheet' };
  const o = await opened({ host: freshLinuxHost(), enrolling });
  try {
    const { app, page } = o.maws;
    await openPicker(app, page);
    const [second] = await Promise.all([app.waitForEvent('window'), app.evaluate(() => (globalThis as unknown as { __maws_documents: { openWindow(): number } }).__maws_documents.openWindow())]);
    await seamReady(second);
    await second.locator('[data-region="sidebar"]').getByRole('button', { name: 'Workspace settings', exact: true }).click();
    const settings = settingsDialog(second);
    await settings.getByRole('navigation', { name: 'Settings sections' }).getByRole('button', { name: SECTIONS.org, exact: true }).click();
    await settings.locator('[data-org-enroll]').getByRole('button', { name: ORG.enrollShow, exact: true }).click();
    const enrollSheet = second.getByRole('dialog', { name: ORG.enrollTitle, exact: true });
    await expect(enrollSheet.getByText(candidate.keyId, { exact: true })).toBeVisible();
    await hostRow(page, 'build-box').getByRole('option').first().click();
    await expect(picker(page).getByText(ORG.enrollRefusals.busy, { exact: true })).toBeVisible();
    expect(o.scene.log(), 'no ssh process started').toEqual([]);
    await expect(enrollSheet.getByText(candidate.keyId, { exact: true }), 'the second window’s sheet still shows its candidate').toBeVisible();
  } finally {
    await closed(o);
  }
});

// A member reaches gpu-1 over RL2, so the chip shows for them as it does today; the registry fixture (MAWS_E2E_REGISTRY,
// src/main/org/registry-fixture.ts) seeds the org and the machines, and no SSH scene is needed: the picker never opens.
test('a member who may not enroll: Add machine… greyed with its reason, and it opens nothing', async () => {
  test.setTimeout(120_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-ssh-add-member-')));
  const userData = join(root, 'profile');
  const fixture = memberRegistry(root, readOrMintMachineRef(userData));
  const maws = await launchMaws({ userData, env: { MAWS_E2E: '1', MAWS_E2E_REGISTRY: fixture } });
  try {
    const { app, page } = maws;
    const add = await addMachineItem(app, page);
    await expect(add, 'Add machine…, greyed for a member').toHaveAttribute('aria-disabled', 'true');
    await expect(add).toHaveAccessibleDescription(ORG.enrollAdmins);
    await add.click({ force: true });
    await expect(picker(page)).toHaveCount(0);
  } finally {
    await maws.cleanup();
    rmSync(root, { recursive: true, force: true });
  }
});
