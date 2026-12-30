// RW11 H4, Acceptance 5. A and C are two devices of the owner; D belongs to somebody else. A is off through the
// removal *and* the return of the same ref. The signer is local-org's admin; the apps read its verified chain as in
// remote.spec.ts (which separately plays a running turn and shell over the change, and unsaved edits and waiting words
// at removal). Here a clean file is beside a New chat, which, unlike the file, belongs to this Mac.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { launchMaws, type MawsLaunch } from './support/launch';
import { entry, exchange, head, NAME, openPage, part, picture, row, Stage } from './support/machine-restart';
import { appEnv, appRoot, buildOf, Machine } from './support/machine-update';
import { composerOf, invoke, main } from './support/remote-page';
import { deviceOf } from './support/remote-scene';
import { sideTab } from './support/shell';
import { showView, sidebarOf } from './support/sidebar';

test.skip(process.env.MAWS_MACHINE_UPDATE_E2E !== '1', 'runs on Linux under e2e/support/machine-update.sh');
test.setTimeout(480_000);

const within = { timeout: 60_000 };
const grants = ['spawn', 'shell'] as const;
const file = (s: Stage) => join(s.folder, 'notes.txt');
const inLayout = (app: MawsLaunch, text: string) => readFileSync(join(app.userData, 'layout.json'), 'utf8').includes(JSON.stringify(text));
const line = (page: Page) => main(page).locator('[data-place-line]:visible');
const viewer = (page: Page) => page.locator('[data-file-viewer]:visible');
const draft = 'Check the map before sending.';
const rows = async (s: Stage, page: Page) => (await invoke<{ rows: { machine: string; session: string }[] }>(page, 'org.rows', undefined)).rows.filter((r) => r.machine === s.b.ref).map((r) => r.session);

async function openDraft(s: Stage, app: MawsLaunch) {
  const { page } = app;
  await openPage(page);
  await part(page, 'folders').getByRole('button', { name: 'Open atlas' }).click(within);
  await expect(line(page)).toHaveAttribute('data-place-line', 'here', within);
  await composerOf(page).click();
  await page.keyboard.type(draft);
  await page.locator(`[role="treeitem"][data-path="${file(s)}"]`).click();
  await expect(viewer(page).locator('.cm-line').first()).toHaveText('Atlas', within);
  await expect(sideTab(page, /notes\.txt/)).toBeVisible();
  await expect.poll(() => inLayout(app, file(s)), within).toBe(true);
}

async function fileGone(s: Stage, app: MawsLaunch) {
  await expect.poll(() => inLayout(app, file(s)), within).toBe(false);
  await expect(sideTab(app.page, /notes\.txt/)).toHaveCount(0);
  await expect(viewer(app.page)).toHaveCount(0);
  await expect(composerOf(app.page)).toContainText(draft, within);
}

async function keys(s: Stage) {
  const { status, stdout, stderr } = await s.b.cli(['endpoint', 'keys', '--json']);
  expect(status, stderr).toBe(0);
  return JSON.parse(stdout) as { enrollment: string; ref: string; name?: string; keyId?: string; attempt?: { keyId: string } };
}
const ledger = (s: Stage) => JSON.parse(readFileSync(join(s.paths.endpoint, 'grants.json'), 'utf8')) as { grants: Record<string, unknown>; highWater: Record<string, number> };

/** A device of another member of the test org, with its own app and a right signed by the owner. */
async function guest(s: Stage) {
  const { scene, b } = s;
  const userData = join(s.root, 'd');
  mkdirSync(userData);
  const { device, channelPub, stepUpPub } = await deviceOf(s.root, userData);
  const who = { member: randomBytes(16).toString('hex'), email: 'guest@example.com', device };
  await scene.org.amend('a member with one device', (state) => {
    state.members.push({ id: who.member, email: who.email, role: 'member', devices: [{ id: device, class: 'native-mac', keyStorage: 'software', channelPub, stepUpPub }] });
  });
  await scene.orgMoved();
  const sync = await b.cli(['endpoint', 'sync', '--json']);
  expect(sync.status, sync.stdout + sync.stderr).toBe(0);
  const signed = await scene.org.grant(b.ref, who.member, [...grants], 1);
  const given = await b.cli(['endpoint', 'grant', '-'], signed);
  expect(given.status, given.stdout + given.stderr).toBe(0);
  const d = await launchMaws({ root: appRoot(), userData, env: { MAWS_DEV_ORG: scene.devOrgDir(false, who), MAWS_MACHINE_NAME: 'D', ...appEnv() } });
  d.page.setDefaultTimeout(30_000);
  return { d, who, signed };
}

test('one machine’s lifetime: an interrupted replacement, another key, then removed and added again while one device was away', async () => {
  const m = new Machine();
  const s = await Stage.start({ direct: true, second: true, appRoot: appRoot(), installed: m.installed(buildOf('newer')), a: { env: appEnv() } });
  const { scene, b, a } = s;
  const c = s.c!;
  let other: MawsLaunch | undefined;
  const times: Record<string, number> = {};
  try {
    const { d, who, signed } = await guest(s);
    other = d;
    await d.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setPosition(600, 0));
    await showView(d.page, 'Projects');
    const guestUp = async (allowed: boolean) => {
      await expect.poll(() => entry(d.page, scene), within).toMatchObject({
        state: 'up', carrier: 'relay', owner: false, rights: allowed ? grants : [],
        said: { heard: { live: true, may: { chat: allowed, terminal: allowed, folder: false, manage: false } } },
      });
      if (allowed) expect(ledger(s).grants).toEqual({ [who.member]: JSON.parse(signed) });
      else {
        expect(ledger(s).grants).toEqual({});
        expect((await entry(d.page, scene))?.said?.heard?.facts).toBeUndefined();
      }
      await openPage(d.page);
      await expect(head(d.page)).toHaveText(allowed ? `You can work on ${NAME}, but not open a folder` : `You can’t start work on ${NAME}`, within);
      if (!allowed) await expect(part(d.page, 'folders')).toHaveCount(0);
    };
    // Both routes in the same scene. A reconnect races them: either is right, and a quick one leaves 'since' unchanged.
    const ownerUp = async (app: MawsLaunch) => {
      await expect.poll(() => entry(app.page, scene), within).toMatchObject({ state: 'up', name: NAME, owner: true, rights: ['spawn', 'shell', 'machine-admin'], said: { heard: { live: true } } });
      await expect(row(app.page)).toHaveCount(1);
    };
    for (const app of [a, c]) {
      await ownerUp(app);
      await expect.poll(async () => (await entry(app.page, scene))?.carrier, { timeout: 90_000 }).toBe('direct');
    }
    await guestUp(true);
    const chat = await s.chat('Tide tables');
    await exchange(s, chat);
    await expect.poll(() => rows(s, a.page), within).toEqual([chat.id]);
    writeFileSync(file(s), 'Atlas\n');
    await openDraft(s, a);
    const before = await keys(s);
    expect(before).toMatchObject({ enrollment: 'org-listed', name: NAME, ref: b.ref, keyId: expect.any(String) });
    const enter = (code: string) => b.cli(['enroll', '--replace', '--json'], `${code}\n`);
    const begin = async () => {
      const attempt = await scene.org.replace(NAME, enter);
      expect(attempt.ran.status, attempt.ran.stdout + attempt.ran.stderr).toBe(4);
      const now = await keys(s);
      expect(now).toMatchObject({ ...before, attempt: { keyId: expect.any(String) } });
      expect(now.attempt!.keyId).not.toBe(before.keyId);
      return { ...attempt, next: now.attempt!.keyId };
    };
    const ended = await test.step('cancel after the key arrives: a chat still answers, the old key and rights stand', async () => {
      const attempt = await begin();
      await exchange(s, chat, c.page);
      const from = Date.now();
      expect(await attempt.end()).toBe('ended');
      await expect.poll(() => keys(s), within).toEqual(before);
      times.cancelToGone = Date.now() - from;
      await guestUp(true);
      await expect(line(a.page)).toHaveAttribute('data-place-line', 'here');
      return attempt.next;
    });
    const replacement = await test.step('the same name right away; the new key keeps the grant and the places but the folder must be reopened', async () => {
      const attempt = await begin();
      expect(attempt.next).not.toBe(ended);
      const follow = scene.sminos.follows();
      const from = Date.now();
      await attempt.list();
      await scene.orgMoved();
      await expect.poll(() => keys(s), within).toMatchObject({ enrollment: 'org-listed', keyId: attempt.next });
      await follow();
      // The guest's rights come from a new authenticated answer, not the last handshake before the switch.
      await expect.poll(() => invoke(d.page, 'machines.check', { machine: b.ref }), within).toEqual({ answered: true });
      await ownerUp(a);
      await ownerUp(c);
      await guestUp(true);
      times.approveToThreeLinks = Date.now() - from;
      await picture(d.page, 'life-kept-grant');
      await s.sameProcesses([chat]);
      await expect(line(a.page)).toContainText(`Who can use ${NAME} changed`, within);
      await expect(sideTab(a.page, /notes\.txt/)).toBeVisible();
      await expect(composerOf(a.page)).toContainText(draft);
      await picture(a.page, 'life-new-key');
      await a.page.getByRole('button', { name: 'Open again', exact: true }).first().click();
      await expect(line(a.page)).toHaveAttribute('data-place-line', 'here', within);
      await expect(viewer(a.page).locator('.cm-line').first()).toHaveText('Atlas', within);
      await exchange(s, chat, c.page);
      await openDraft(s, c);
      await expect.poll(() => rows(s, c.page), within).toEqual([chat.id]);
      await picture(c.page, 'life-before-removal');
      await s.quit();
      return attempt.next;
    });
    await test.step('removed: the machine has no grant or enrollment, C has only the draft and D loses its row', async () => {
      const from = Date.now();
      await scene.org.drop(b.ref);
      await scene.orgMoved();
      await expect.poll(async () => (await keys(s)).enrollment, within).toBe('none');
      expect(ledger(s)).toMatchObject({ highWater: { [who.member]: 1 } });
      expect(ledger(s).grants).toEqual({});
      for (const { page } of [c, d]) {
        await expect.poll(() => entry(page, scene), within).toBeUndefined();
        await expect(row(page)).toHaveCount(0);
        await expect.poll(() => rows(s, page), within).toEqual([]);
      }
      times.dropToGone = Date.now() - from;
      await expect(line(c.page)).toContainText(`${NAME} is no longer one of your machines`, within);
      await expect(line(c.page).getByRole('button', { name: 'Discard' })).toBeVisible();
      await expect(sidebarOf(c.page).getByText(chat.title, { exact: true })).toHaveCount(0);
      await fileGone(s, c);
      await picture(c.page, 'life-removed');
      expect(inLayout(a, file(s)), 'the away device still has the tab').toBe(true);
    });
    const readd = async () => {
      const attempt = await scene.org.attempt(NAME);
      const entered = await b.cli(['enroll', '--json'], `${attempt.code}\n`);
      expect(entered.status, entered.stdout + entered.stderr).toBe(4);
      const posted = await attempt.compare();
      expect(posted).toMatchObject({ name: NAME, ref: b.ref });
      expect([before.keyId, replacement, ended]).not.toContain(posted.keyId);
      expect(await keys(s)).toMatchObject({ enrollment: 'hub-confirmed', keyId: posted.keyId });
      return { attempt, posted };
    };
    const abandoned = await test.step('a fresh add interrupted at comparison leaves no machine or right behind', async () => {
      const { attempt, posted } = await readd();
      const from = Date.now();
      expect(await attempt.end()).toBe('ended');
      await expect.poll(async () => (await keys(s)).enrollment, within).toBe('none');
      times.cancelAddToGone = Date.now() - from;
      expect(ledger(s).grants).toEqual({});
      await expect(row(c.page)).toHaveCount(0);
      return posted.keyId;
    });
    await test.step('the same name and ref, without --replace: only the owner has rights, even after the old grant is presented', async () => {
      const from = Date.now();
      const follow = scene.sminos.follows();
      const { attempt, posted } = await readd();
      expect(posted.keyId).not.toBe(abandoned);
      await attempt.approve();
      await scene.orgMoved();
      await expect.poll(() => keys(s), within).toMatchObject({ enrollment: 'org-listed', keyId: posted.keyId, ref: b.ref });
      await follow();
      await ownerUp(c);
      await guestUp(false);
      times.readdToTwoLinks = Date.now() - from;
      const old = await b.cli(['endpoint', 'grant', '-'], signed);
      expect(old.status).toBe(1);
      expect(old.stdout + old.stderr).toContain('refused: not-listed');
      expect(ledger(s).grants).toEqual({});
      await picture(d.page, 'life-without-grant');
    });
    await test.step('the device away through both sees one machine, no file, and its own words still held for the right folder', async () => {
      const from = Date.now();
      await s.launch();
      await ownerUp(s.a);
      times.return = Date.now() - from;
      for (const app of [s.a, c]) {
        await expect(line(app.page)).toContainText(`Who can use ${NAME} changed`, within);
        await fileGone(s, app);
        await expect.poll(() => rows(s, app.page), within).toEqual([chat.id]); // restated by sminos on the new key, just once
      }
      await picture(s.page, 'life-away-back');
      expect(readFileSync(file(s), 'utf8')).toBe('Atlas\n');
      await s.sameProcesses([chat]);
      const { sessions } = await b.request<{ sessions: { appId: string }[] }>('session.list', { includeArchived: true });
      expect(sessions.map((session) => session.appId), 'neither draft started a chat').toEqual([chat.id]);
      expect(s.said(chat).map(({ text }) => text)).not.toContain(draft);
    });
    console.log(`[machine-lifetime] direct owners, relay guest (at start), ms: ${JSON.stringify(times)}`);
  } catch (error) {
    for (const [who, app] of [['A', s.a], ['C', c], ['D', other]] as const) {
      if (!app || app.page.isClosed()) continue;
      console.log(`[machine-lifetime] ${who}: ${await app.page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}`);
      await app.page.screenshot({ path: test.info().outputPath(`${who}.png`), timeout: 3_000 }).catch(() => undefined);
    }
    console.log(`[machine-lifetime] machine: ${b.log().slice(-3000)}`);
    throw error;
  } finally {
    try { await other?.cleanup(); } finally { await s.stop(); }
  }
});
