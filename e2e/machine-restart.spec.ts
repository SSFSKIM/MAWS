// A part of MAWS on another machine restarted from its page, over a real `mawsd` with its real engine host, terminal
// service and session hosts (RW11 H5; docs/doperpowers/specs/2026-12-30-rw11-h5-restart-update-design.md, "Acceptance" 1 to
// 5, 8 and 9 for the restart). What a press did is read from the processes there and from the conversations on its disk;
// what it is said to have done, from the page. The rights, and two machines' answers beside each other, are
// test/endpoint/machine-restart.test.ts's.
//
// MAWS_MACHINE_RESTART_SMALL_DIR: a folder with a short path on a filesystem of its own, of 400 MB or more, for the
// journey about a full disk. MAWS_MACHINE_RESTART_OLD_ROOT: a checkout, built, from before `rl2.machine-restart`.
// MAWS_MACHINE_RESTART_PICTURES: a folder that gets the pictures as files.
import { existsSync, rmSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { isAlive } from './support/processes';
import { acts, entry, exchange, fill, head, NAME, olderBuild, openChat, openPage, part, picture, pressed, question, roomIn, row, said, shown, Stage, FOLDER, write, type StageOptions } from './support/machine-restart';
import { openSurface } from './support/shell';
import { shownTerminal, terminalRows } from './support/remote-page';

test.skip(process.env.MAWS_MACHINE_RESTART_E2E !== '1', 'runs under pnpm e2e:machine-restart (MAWS_MACHINE_RESTART_E2E=1)');
test.afterEach(() => rmSync(test.info().outputPath('older'), { recursive: true, force: true })); // olderBuild's: a whole build, which no report needs

const WELL = `You can work on ${NAME}`;
const STOPPED = `The part of MAWS that runs chats on ${NAME} has stopped`;
const CLOSED = `The part of MAWS that runs chats on ${NAME} takes nothing from here until it is restarted`;
const AT = String.raw`\d+:\d\d\s[AP]M`;
const WAITS = new RegExp(`You asked to restart chats at ${AT}. It happens at the next moment when none of MAWS’s tools is at work there. Chats that run there go on.`);
const NO_ROOM = `The disk of ${NAME} is too full for it. Nothing was done. Free some space on ${NAME}, then try again.`;
const restart = (page: Page) => acts(page).getByRole('button', { name: /^Restart chats/ });
/** The part that can't write is asked about, and the person says yes. */
const confirm = (page: Page, act = 'Restart chats') => question(page).getByRole('button', { name: act, exact: true }).click();
const well = (page: Page) => expect(head(page)).toHaveText(WELL, { timeout: 90_000 });

async function journey(options: StageOptions, play: (s: Stage) => Promise<void>): Promise<void> {
  const s = await Stage.start(options);
  try {
    await play(s);
  } catch (error) {
    console.log(`[machine-restart] ${error instanceof Error ? error.message : String(error)}\n[machine-restart] shown: ${await s.page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-restart] held: ${JSON.stringify(await entry(s.page, s.scene).catch(() => null))}\n[machine-restart] chats’ parts: ${s.chatsParts.join(', ')}\n[machine-restart] ${NAME}: ${s.b.log().slice(-8_000)}`);
    await s.page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    if (s.c) {
      console.log(`[machine-restart] the other shows: ${await s.c.page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\n[machine-restart] the other held: ${JSON.stringify((await entry(s.c.page, s.scene).catch(() => null)) ?? null)}`);
      await s.c.page.screenshot({ path: test.info().outputPath('failed-other.png') }).catch(() => undefined);
    }
    throw error;
  } finally {
    await test.info().attach('b-mawsd.log', { body: s.b.log(), contentType: 'text/plain' });
    await s.stop();
  }
}

for (const direct of [false, true]) {
  test(`chats’ part that stopped, and one that can’t write, are restarted from the page, ${direct ? 'straight' : 'over the relay'}`, async () => {
    test.setTimeout(600_000);
    await journey({ direct }, async (s) => {
      const { page } = s;
      const kept = await s.chat('Tide tables');
      const busy = await s.chat('Harbour map', true);
      const chats = [kept, busy];
      await openPage(page);
      await well(page);
      await exchange(s, kept);

      await test.step('stopped: one press, no question, and it runs again', async () => {
        await s.stopChats();
        await expect(head(page)).toHaveText(STOPPED);
        await expect(restart(page)).toHaveText('Restart chats');
        await picture(page, 'stopped');
        await page.waitForTimeout(6_000);
        expect(s.chatsParts, 'nobody starts it unasked').toEqual([]);
        for (const { pids } of chats) expect([isAlive(pids.host), isAlive(pids.engine)], 'the chats go on without it').toEqual([true, true]);
        await restart(page).click();
        await expect.poll(async () => ({ question: await question(page).count(), runs: s.chatsParts.length }), { intervals: [50], timeout: 30_000 }).toEqual({ question: 0, runs: 1 });
        await well(page);
        await expect(row(page)).toHaveText(NAME);
        await s.sameProcesses(chats);
        await exchange(s, kept);
        expect(s.arrived(), 'one press').toBe(1);
        expect(s.chatsParts).toHaveLength(1);
      });

      await test.step('it can’t write, and couldn’t after a restart either: refused, and the chats run on', async () => {
        await s.closeLedger(kept, false);
        await expect(head(page)).toHaveText(CLOSED);
        await picture(page, 'closed');
        await restart(page).click();
        await expect(acts(page)).toContainText(`MAWS can’t write on ${NAME} now. Its disk may be full. Nothing was done. Free some space on ${NAME}, then try again.`);
        await expect(question(page)).toHaveCount(0);
        await picture(page, 'refused-page');
        await s.sameProcesses(chats);
      });

      let done!: () => Promise<void>;
      await test.step('it could: the question, and the wait while one of MAWS’s tools is at work', async () => {
        s.ledger(true);
        done = await s.tool(busy);
        await restart(page).click();
        await expect(question(page)).toContainText(`Restart chats on ${NAME}?`);
        await expect(question(page).getByRole('group', { name: 'Stops' })).toContainText('No chat.');
        const goesOn = question(page).getByRole('group', { name: 'Goes on' });
        await expect(goesOn).toContainText('Tide tables');
        await expect(goesOn, 'the one this person isn’t told of').not.toContainText('Harbour map');
        await picture(page, 'chats');
        await confirm(page);
        await expect(question(page)).toHaveCount(0);
        await expect(said(page)).toContainText(WAITS);
        await expect(head(page), 'the fault stands meanwhile').toHaveText(CLOSED);
        await expect(restart(page)).toHaveCount(0);
        await picture(page, 'waits');
        await page.waitForTimeout(12_000); // it is asked every five seconds whether it is quiet
        expect(s.chatsParts, 'the same one serves on').toHaveLength(1);
        await s.onB(kept, 'meanwhile');
        await s.sameProcesses(chats);
        expect((await s.status(busy.id)).turn, 'the chat with the tool is at it').not.toBeNull();
      });

      await test.step('the tool ends: the handover, told by the machine itself, and every chat in its own processes', async () => {
        await done();
        await well(page);
        await expect(row(page)).toHaveText(NAME);
        expect(s.chatsParts, 'another one, once').toHaveLength(2);
        expect(isAlive(s.chatsParts[0]!)).toBe(false);
        await expect.poll(() => pressed(s)).toEqual([]);
        await s.sameProcesses(chats);
        await exchange(s, kept);
        await s.atRest(busy.id);
        await s.onB(busy, 'afterwards');
        expect(s.arrived(), 'two presses in all').toBe(2);
        await picture(page, 'well');
      });
      expect(s.a.consoleErrors()).toEqual([]);
    });
  });
}

test('a disk with no room: nothing is restarted and the chats run on, also where it fills up while the restart waits', async () => {
  const small = process.env.MAWS_MACHINE_RESTART_SMALL_DIR;
  test.skip(small === undefined || !existsSync(small), 'names no small filesystem (MAWS_MACHINE_RESTART_SMALL_DIR)');
  test.setTimeout(600_000);
  const SMALL = 60 * 1024 * 1024; // room for a small file, and none for what taking up the chats needs
  await journey({ under: small! }, async (s) => {
    const { page } = s;
    const chat = await s.chat('Tide tables');
    const busy = await s.chat('Harbour map', true);
    const chats = [chat, busy];
    await openPage(page);
    await well(page);
    await exchange(s, chat);
    const files = s.b.userData;
    expect(roomIn(files), 'there is room to begin with').toBeGreaterThan(160 * 1024 * 1024);

    await test.step('one that stopped isn’t started where there is no room', async () => {
      await s.stopChats();
      const free = fill(files, SMALL);
      await restart(page).click();
      await expect(acts(page)).toContainText(NO_ROOM);
      await page.waitForTimeout(3_000);
      expect(s.chatsParts).toEqual([]);
      free();
      await restart(page).click();
      await well(page);
      await s.sameProcesses(chats);
    });

    await test.step('nor is one handed over; the question that stood open is refused too', async () => {
      await s.closeLedger(chat);
      let free = fill(files, SMALL);
      await restart(page).click();
      await expect(acts(page)).toContainText(NO_ROOM);
      await expect(question(page)).toHaveCount(0);
      free();
      await restart(page).click();
      await expect(question(page)).toContainText(`Restart chats on ${NAME}?`);
      free = fill(files, SMALL);
      await confirm(page);
      await expect(question(page).getByRole('alert')).toHaveText(NO_ROOM);
      await picture(page, 'refused-chats');
      await question(page).getByRole('button', { name: 'Close', exact: true }).last().click();
      free();
      expect(s.chatsParts, 'the same one serves on').toHaveLength(1);
      await s.sameProcesses(chats);
    });

    await test.step('it fills up while the restart waits: it doesn’t happen, and is said so', async () => {
      const done = await s.tool(busy);
      await restart(page).click();
      await confirm(page);
      await expect(said(page)).toContainText(WAITS);
      const free = fill(files, SMALL);
      await done();
      await expect(said(page)).toContainText(new RegExp(`The restart of chats you asked for at ${AT} didn’t happen: the disk of ${NAME} is too full for it. Chats that run there go on. Free some space on ${NAME}, then it can be asked for again.`), { timeout: 150_000 });
      await expect(restart(page), 'not offered while it could do nothing').toHaveCount(0);
      await picture(page, 'given-up');
      expect(s.chatsParts, 'the same one serves on').toHaveLength(1);
      await s.sameProcesses(chats);
      await s.onB(chat, 'without room');
      free();
      await expect(restart(page)).toBeVisible({ timeout: 150_000 });
      await picture(page, 'given-up-room');
      await restart(page).click();
      await confirm(page);
      await well(page);
      expect(s.chatsParts).toHaveLength(2);
      await s.sameProcesses(chats);
      await exchange(s, chat);
    });
  });
});

test('terminals of an older service are told on the page, named, and ended', async () => {
  test.setTimeout(600_000);
  const build = olderBuild(test.info().outputPath());
  await journey({ buildRoot: build.root }, async (s) => {
    const { page, b } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    type Pty = { ptyId: string; pid: number; alive: boolean };
    const spawn = (label: string) => b.request<{ ptyId: string; pid: number }>('pty.spawn', { appSessionId: chat.id, label, cwd: s.folder, cols: 80, rows: 24 });
    const ptys = async () => (await b.request<{ ptys: Pty[] }>('pty.all')).ptys.filter((pty) => pty.alive);
    let older!: { pid: number; buildId: string };
    let shells!: Pty[];

    await test.step('one in a folder before any chat, one in a chat, and MAWS there is updated', async () => {
      await part(page, 'folders').getByRole('button', { name: 'Open atlas' }).click();
      await expect(page.getByText('README.md').first()).toBeVisible({ timeout: 30_000 });
      await openSurface(page, 'Terminal');
      const id = await shownTerminal(page);
      await expect.poll(async () => (await terminalRows(page, id)).some((line) => line.trim() !== ''), { timeout: 60_000, message: 'the shell draws its prompt' }).toBe(true);
      await openChat(page, chat);
      await openSurface(page, 'Terminal');
      await expect.poll(async () => (await ptys()).length, { timeout: 60_000, message: 'both run' }).toBe(2);
      await spawn('tides');
      await openPage(page);
      await expect(part(page, 'older'), 'none is older yet').toHaveCount(0);
      older = s.terminalsPart()!;
      expect(older.buildId, 'it is the other build’s').toBe(build.id);
      await b.restart({ between: () => build.update() });
      await s.linkIs('up');
      shells = await ptys();
      expect(shells).toHaveLength(3);
      expect(s.terminalsPart()!.pid, 'the older one serves on').toBe(older.pid);
      await s.scene.sminos.list({ app: chat.id, engine: chat.engine, project: FOLDER, cwd: s.folder, owners: [s.scene.member], title: chat.title });
    });

    await test.step('the page tells of them, and they work', async () => {
      await said(page).getByRole('button', { name: 'Check again' }).click();
      await expect(part(page, 'older')).toContainText(`Some terminals on ${NAME} still run in the older version of MAWS they were opened with.`, { timeout: 90_000 });
      await expect(head(page), 'which is no fault').toHaveText(WELL);
      await picture(page, 'older-page');
    });

    const ask = async () => {
      await part(page, 'older').getByRole('button', { name: 'End older terminals…' }).click();
      await expect(question(page)).toContainText(`End the older terminals on ${NAME}?`);
    };
    const stops = () => question(page).getByRole('list', { name: 'Stops' }).getByRole('listitem');

    await test.step('the question names each; Cancel ends none', async () => {
      await ask();
      await expect(stops()).toHaveCount(3);
      for (const [words, times] of [['in atlas, opened in Tide tables', 2], ['in atlas, opened in a chat that isn’t started', 1]] as const) await expect(stops().filter({ hasText: words })).toHaveCount(times);
      await expect(question(page)).toContainText('What runs in them ends with them.');
      await expect(question(page)).toContainText('Terminals other people opened there may be among them.');
      await expect(question(page).getByRole('button', { name: 'Cancel' })).toBeFocused();
      console.log(`[machine-restart] named: ${(await stops().allTextContents()).join(' | ')}`);
      await picture(page, 'older');
      await question(page).getByRole('button', { name: 'Cancel' }).click();
      expect(await ptys()).toHaveLength(3);
    });

    await test.step('one closed and another opened since the question: nothing ends, and it is asked anew', async () => {
      await ask();
      const gone = shells.at(-1)!;
      await b.request('pty.kill', { ptyId: gone.ptyId, signal: 'SIGKILL' });
      await expect.poll(async () => (await ptys()).length).toBe(2);
      await spawn('harbour');
      const now = await ptys();
      expect(now, 'as many as before').toHaveLength(3);
      await confirm(page, 'End terminals');
      await expect(question(page).getByRole('alert')).toHaveText('What is there has changed since you were asked, so nothing was done. This is what is there now.');
      await expect(stops()).toHaveCount(3);
      expect((await ptys()).map((each) => each.pid).sort()).toEqual(now.map((each) => each.pid).sort());
      await picture(page, 'older-changed');
      shells = now;
    });

    await test.step('said yes to: that service and its shells are gone, and nothing else', async () => {
      await confirm(page, 'End terminals');
      await expect(question(page)).toHaveCount(0);
      await expect(part(page, 'older')).toHaveCount(0, { timeout: 90_000 });
      expect(isAlive(older.pid)).toBe(false);
      for (const { pid } of shells) expect(isAlive(pid)).toBe(false);
      await well(page);
      await s.sameProcesses([chat]);
      await picture(page, 'older-ended');
    });

    await test.step('a new terminal runs in the new service', async () => {
      await openChat(page, chat);
      await openSurface(page, 'Terminal');
      await picture(page, 'older-in-the-chat');
      await page.getByRole('button', { name: /^New terminal/ }).filter({ visible: true }).first().click();
      await expect.poll(async () => (await ptys()).length, { timeout: 60_000, message: 'it runs' }).toBe(1);
      const id = await shownTerminal(page);
      await expect.poll(async () => (await terminalRows(page, id)).some((line) => line.trim() !== ''), { timeout: 60_000, message: 'its shell draws its prompt' }).toBe(true);
      await openPage(page);
      const now = s.terminalsPart()!;
      expect(now.pid).not.toBe(older.pid);
      expect(now.buildId).not.toBe(older.buildId);
      await said(page).getByRole('button', { name: 'Check again' }).click();
      await page.waitForTimeout(3_000);
      await expect(part(page, 'older')).toHaveCount(0);
      await exchange(s, chat);
    });
  });
});

test('a restart that is broken off happens once at most, and the page says what became of it', async () => {
  test.setTimeout(900_000);
  await journey({}, async (s) => {
    let { page } = s;
    const chat = await s.chat('Tide tables');
    const busy = await s.chat('Harbour map', true);
    const chats = [chat, busy];
    await openPage(page);
    await well(page);
    await exchange(s, chat);

    await test.step('the link goes before the act leaves: nothing was done', async () => {
      await s.closeLedger(chat);
      await restart(page).click();
      await expect(question(page)).toBeVisible();
      s.cut();
      await s.linkIs('down');
      await confirm(page);
      await expect(question(page).getByRole('alert')).toContainText('Nothing was done');
      await picture(page, 'refused-offline');
      await question(page).getByRole('button', { name: 'Close', exact: true }).last().click();
      s.restore();
      await s.linkIs('up');
      await expect(head(page)).toHaveText(CLOSED, { timeout: 60_000 });
      await page.waitForTimeout(8_000);
      expect(s.arrived()).toBe(0);
      expect(s.chatsParts, 'the same one serves on').toHaveLength(1);
    });

    await test.step('it goes before the answer: asked about at the next link, and not sent again', async () => {
      await restart(page).click();
      await expect(question(page)).toBeVisible();
      s.ear.deaf = true;
      await confirm(page);
      await expect.poll(() => s.arrived(), { timeout: 20_000, message: 'it arrived' }).toBe(1);
      await expect.poll(() => s.chatsParts.length, { timeout: 60_000, message: 'it happens there' }).toBe(2);
      s.cut();
      await expect(question(page), 'the question is over once it is known that it left').toHaveCount(0, { timeout: 90_000 });
      await s.linkIs('down');
      await picture(page, 'silent');
      await expect(said(page)).toContainText(new RegExp(`You asked to restart chats at ${AT}.`));
      s.restore();
      await s.linkIs('up');
      await well(page);
      await expect.poll(() => pressed(s), { timeout: 30_000 }).toEqual([]);
      await s.sameProcesses(chats);
      await exchange(s, chat);
      expect(s.arrived()).toBe(1);
      expect(s.chatsParts).toHaveLength(2);
    });

    await test.step('the app goes before the answer, and is started again while the restart waits there', async () => {
      await s.closeLedger(chat);
      const done = await s.tool(busy);
      await restart(page).click();
      await expect(question(page)).toBeVisible();
      s.ear.deaf = true;
      await confirm(page);
      await expect.poll(() => s.arrived(), { timeout: 20_000, message: 'it arrived' }).toBe(2);
      await s.killApp();
      s.cut();
      s.restore();
      await s.launch();
      ({ page } = s);
      await openPage(page);
      await expect(said(page)).toContainText(WAITS, { timeout: 60_000 });
      await picture(page, 'waits-after-quit');
      expect(s.chatsParts).toHaveLength(1);
      await done();
      await well(page);
      expect(s.chatsParts).toHaveLength(2);
      expect(s.arrived()).toBe(2);
      await s.sameProcesses(chats);
      await exchange(s, chat);
    });

    await test.step('MAWS there is killed while the restart waits: it didn’t happen, and is offered again', async () => {
      await s.closeLedger(chat);
      const done = await s.tool(busy);
      await restart(page).click();
      await confirm(page);
      await expect(said(page)).toContainText(WAITS);
      process.kill(s.b.pid, 'SIGKILL');
      await s.b.restart();
      await expect(said(page)).toContainText(new RegExp(`The restart of chats you asked for at ${AT} didn’t happen: MAWS on ${NAME} itself was restarted first.`), { timeout: 90_000 });
      await picture(page, 'forgotten');
      expect(s.arrived()).toBe(3);
      expect(s.chatsParts, 'the same chats’ part serves on').toHaveLength(1);
      await done().catch(() => undefined); // the attached app went with that `mawsd`
      await page.waitForTimeout(8_000);
      expect(s.chatsParts, 'also once it is quiet').toHaveLength(1);
      await restart(page).click();
      await confirm(page);
      await well(page);
      expect(s.arrived()).toBe(4);
      expect(s.chatsParts).toHaveLength(2);
      await s.sameProcesses(chats);
      await exchange(s, chat);
    });

    await test.step('one that stopped, the link gone before the answer, the app quit and started again', async () => {
      await s.stopChats();
      s.ear.deaf = false;
      await restart(page).click();
      await expect.poll(() => s.arrived(), { timeout: 20_000, intervals: [10] }).toBe(5);
      s.cut();
      await s.killApp();
      s.restore();
      await s.launch();
      ({ page } = s);
      await openPage(page);
      await well(page);
      await expect.poll(() => pressed(s), { timeout: 30_000 }).toEqual([]);
      expect(s.arrived()).toBe(5);
      expect(s.chatsParts).toHaveLength(1);
      await s.sameProcesses(chats);
      await exchange(s, chat);
    });
  });
});

test('two Macs press at once: one restart, and the other is told', async () => {
  test.setTimeout(600_000);
  await journey({ second: true }, async (s) => {
    const { page } = s;
    const other = s.c!.page;
    const chat = await s.chat('Tide tables');
    const busy = await s.chat('Harbour map', true);
    const both = [page, other];
    for (const each of both) {
      await openPage(each);
      await well(each);
    }
    await exchange(s, chat);

    await test.step('chats that stopped', async () => {
      await s.stopChats();
      await expect(head(other)).toHaveText(STOPPED, { timeout: 30_000 });
      // in the same moment: a pointer's press waits for frames that stand still, and the late one finds it mended
      const before = s.arrived();
      await Promise.all(both.map((each) => restart(each).evaluate((button: HTMLElement) => button.click())));
      await Promise.all(both.map(well));
      await page.waitForTimeout(3_000);
      expect(s.chatsParts, 'started once').toHaveLength(1);
      for (const each of both) await expect(question(each)).toHaveCount(0);
      expect(s.arrived() - before, 'both presses went out').toBe(2);
      await s.sameProcesses([chat, busy]);
    });

    await test.step('chats that can’t write: both read the question and say yes', async () => {
      const before = s.arrived();
      await s.closeLedger(chat);
      await expect(head(other)).toHaveText(CLOSED, { timeout: 30_000 });
      const done = await s.tool(busy);
      for (const each of both) {
        await restart(each).click();
        await expect(question(each)).toBeVisible();
      }
      await Promise.all(both.map((each) => confirm(each)));
      await expect.poll(() => s.arrived(), { timeout: 30_000 }).toBe(before + 2);
      const alerts = both.map((each) => question(each).getByRole('alert').filter({ hasText: 'It is being restarted already.' }));
      await expect.poll(async () => (await Promise.all(alerts.map((each) => each.count()))).sort(), { timeout: 30_000 }).toEqual([0, 1]);
      const refused = (await alerts[0]!.count()) === 1 ? page : other;
      await expect(said(refused === page ? other : page)).toContainText(WAITS);
      await picture(refused, 'refused-busy');
      await question(refused).getByRole('button', { name: 'Close', exact: true }).last().click();
      await done();
      await Promise.all(both.map(well));
      expect(s.chatsParts, 'handed over once').toHaveLength(2);
      await s.sameProcesses([chat, busy]);
      await exchange(s, chat);
      await exchange(s, chat, other);
    });
  });
});

const old = process.env.MAWS_MACHINE_RESTART_OLD_ROOT;
const noOld = old === undefined || !existsSync(old);
test('a machine with an older MAWS offers no restart and is told of as before', async () => {
  test.skip(noOld, 'names no older build (MAWS_MACHINE_RESTART_OLD_ROOT)');
  test.setTimeout(600_000);
  await journey({ buildRoot: old! }, async (s) => {
    const { page } = s;
    const chat = await s.chat('Tide tables');
    await openPage(page);
    await well(page);
    expect((await entry(page, s.scene))!.capabilities).not.toContain('rl2.machine-restart');
    await exchange(s, chat);
    await s.closeLedger(chat);
    await expect(head(page)).toHaveText(CLOSED);
    await expect(shown(page).locator('[data-machine-there] code')).toHaveText('mawsd restart --engine-host');
    await expect(restart(page)).toHaveCount(0);
    await picture(page, 'older-host-closed');
    await s.stopChats();
    await expect(head(page)).toHaveText(STOPPED);
    await expect(shown(page).locator('[data-machine-there] code')).toHaveText('mawsd restart');
    await expect(restart(page)).toHaveCount(0);
    await picture(page, 'older-host-stopped');
    expect(isAlive(chat.pids.engine)).toBe(true);
  });
});

test('an older app beside this machine offers no restart, and changes nothing there', async () => {
  test.skip(noOld, 'names no older build (MAWS_MACHINE_RESTART_OLD_ROOT)');
  test.setTimeout(600_000);
  await journey({ appRoot: old! }, async (s) => {
    const { page } = s;
    const chat = await s.chat('Tide tables');
    expect((await entry(page, s.scene))!.capabilities, 'the machine offers it').toContain('rl2.machine-restart');
    await exchange(s, chat);
    const before = s.chatsPart()!.pid;
    s.ledger(false);
    await write(page, chat, 'to a part that can’t write');
    await expect.poll(() => s.ledgerClosed(), { timeout: 60_000, message: 'the part can’t write' }).toBe(true);
    s.ledger(true);
    await page.waitForTimeout(10_000);
    await picture(page, 'older-app-closed');
    await expect(page.getByRole('button', { name: /^Restart chats/ })).toHaveCount(0);
    expect(s.arrived()).toBe(0);
    expect(s.chatsPart()?.pid, 'the same one serves on').toBe(before);
    expect(s.took(chat, 'to a part that can’t write'), 'which takes nothing from here').toBe(0);
    await s.sameProcesses([chat]);
    await s.onB(chat, 'there');
  });
});
