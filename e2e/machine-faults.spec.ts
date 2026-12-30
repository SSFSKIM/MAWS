// RW11 H4: faults of a real Linux service and the cost of leaving its page open. Same machine, signed test org and
// isolated system as machine-update.spec.ts (e2e/support/machine-update.sh). MAWS_MACHINE_IDLE_SECONDS shortens each
// ten-minute window for rehearsals, not for a measurement.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { startFakeSminos } from './support/fake-sminos';
import { acts, entry, exchange, head, NAME, openPage, part, picture, row, said, shown, Stage } from './support/machine-restart';
import { appRoot, buildOf, Machine, sleep } from './support/machine-update';
import { invoke } from './support/remote-page';
import { openSurface } from './support/shell';
import { sidebarOf } from './support/sidebar';

test.skip(process.env.MAWS_MACHINE_UPDATE_E2E !== '1', 'runs in the Linux system of e2e/support/machine-update.sh');

const WELL = `You can work on ${NAME}`;
const again = (page: Page) => said(page).getByRole('button', { name: 'Check again' }).click();
const well = (page: Page) => expect(head(page)).toHaveText(WELL, { timeout: 60_000 });
async function settings(page: Page): Promise<void> {
  await acts(page).getByRole('button', { name: 'Open Org settings' }).click();
  await expect(page.locator('#settings-org')).toBeInViewport();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-org')).toHaveCount(0);
}

/** A machine closed to chats is still in the menu, and its row goes back to its page. */
async function seeWhy(page: Page, name: string): Promise<void> {
  const why = await head(page).innerText();
  await sidebarOf(page).getByRole('button', { name: 'New chat', exact: true }).click();
  await page.getByRole('button', { name: /^Machine (This Mac|studio)$/ }).filter({ visible: true }).click();
  await page.getByRole('menu', { name: 'Choose a machine' }).getByRole('menuitem').click();
  const item = page.getByRole('menu', { name: 'Machines' }).getByRole('menuitem', { name: NAME, exact: true });
  await expect(item).toHaveAccessibleDescription(why);
  await expect(item).toContainText('See why');
  await picture(page, name);
  await item.click();
  await expect(head(page)).toHaveText(why);
}

async function journey(direct: boolean, play: (s: Stage, m: Machine) => Promise<void>, aged = false): Promise<void> {
  const m = new Machine();
  let s: Stage | null = null;
  try {
    // The signer (desk-hub/deploy/org-admin.ts) dates genesis and every successor with new Date(). Issue the
    // whole chain last month in this test worker alone. The hub, the app and mawsd use their real clocks.
    const clock = Date;
    if (aged) globalThis.Date = new Proxy(clock, {
      construct: (ctor, args) => Reflect.construct(ctor, args.length ? args : [clock.now() - 31 * 86_400_000]),
    });
    try {
      s = await Stage.start({ direct, appRoot: appRoot(), installed: m.installed(buildOf('newer')) });
    } finally {
      globalThis.Date = clock;
    }
    await openPage(s.page);
    await expect.poll(async () => (await entry(s!.page, s!.scene))?.carrier, { timeout: 30_000 }).toBe(direct ? 'direct' : 'relay');
    if (!aged) {
      await well(s.page);
      await expect(part(s.page, 'versions')).toContainText('Claude Code 2.1.358, signed in');
    }
    await play(s, m);
  } catch (error) {
    if (s !== null) {
      console.log(`[machine-faults] shown: ${await s.page.locator('body').innerText({ timeout: 2_000 }).catch(() => 'nothing')}\nheld: ${JSON.stringify(await entry(s.page, s.scene).catch(() => null))}\nthere: ${s.b.log().slice(-4_000)}`);
      await s.page.screenshot({ path: test.info().outputPath('failed.png') }).catch(() => undefined);
    }
    throw error;
  } finally {
    await s?.stop();
    await m.stop();
  }
}

test('a lost check does not make studio a silent machine; removing this device does take the facts away', async () => {
  test.setTimeout(300_000);
  await journey(true, async (s) => {
    const { page, scene } = s;
    await test.step('a person checking again wakes neither the chats nor the terminal service', async () => {
      await s.b.request('host.exitWhenIdle', { armed: true });
      await expect.poll(() => [s.chatsPart(), s.terminalsPart()], { timeout: 30_000 }).toEqual([null, null]);
      const launches = () => s.b.log().match(/spawned a supervisor/g)?.length ?? 0;
      const was = launches();
      const looked = async () => {
        const last = (await entry(page, scene))?.said;
        return last?.check === undefined ? Date.parse(last?.heard?.facts?.parts.claude?.looked ?? '') : NaN;
      };
      await expect.poll(looked).toBeGreaterThan(0);
      for (let i = 0; i < 20; i++) {
        const before = await looked();
        await again(page);
        await expect.poll(looked).toBeGreaterThan(before);
      }
      expect(launches()).toBe(was);
    });
    await test.step('the answer to one look is lost; the link comes back', async () => {
      s.ear.deaf = true;
      await again(page);
      await expect.poll(async () => (await entry(page, scene))?.said?.check).toBe('asking');
      s.cut();
      await expect.poll(async () => (await entry(page, scene))?.said?.check, { timeout: 45_000 }).toBe('failed');
      s.restore();
      await expect(said(page)).toContainText(`${NAME} answers, but not the last check`, { timeout: 60_000 });
      await expect(head(page)).toHaveText(`${NAME} answers`);
      await expect(row(page)).toHaveText(NAME);
      await picture(page, 'fault-check-lost');
      await again(page);
      await well(page);
      await expect(said(page)).not.toContainText('not the last check');
    });

    await test.step('this device removed, by a successor the admin signs, not by taking the machine away', async () => {
      const kept = () => (JSON.parse(readFileSync(join(s.a.userData, 'machine-said.json'), 'utf8')) as { machines: { ref: string }[] }).machines.map(({ ref }) => ref);
      expect(kept()).toContain(scene.b.ref);
      await scene.org.revokeClient();
      await expect(head(page)).toHaveText(`This Mac is no longer allowed on ${NAME}`, { timeout: 60_000 });
      await expect(row(page)).toContainText('not allowed');
      await expect(part(page, 'versions')).toHaveCount(0);
      await expect(part(page, 'folders')).toHaveCount(0);
      expect((await entry(page, scene))?.said?.heard).toBeUndefined();
      expect(kept()).not.toContain(scene.b.ref);
      await picture(page, 'fault-device-removed');
      await seeWhy(page, 'fault-menu-removed');
      await settings(page);
    });
  });
});

test('a signed org state past its age, and the next state arriving', async () => {
  test.setTimeout(240_000);
  await journey(false, async (s) => {
    const { page, scene } = s;
    const issued = (await scene.org.chain()).chain.at(-1)!.state.issued;
    expect(Date.now() - Date.parse(issued)).toBeGreaterThan(30 * 86_400_000);
    await expect(head(page)).toHaveText(`The org’s state on ${NAME} is over a month old, so it takes nothing from here`, { timeout: 60_000 });
    await expect(said(page)).not.toContainText('reaches the hub again');
    await expect(acts(page).getByRole('button', { name: 'Open Org settings' })).toHaveCount(0); // no signer in this development profile
    await expect(row(page)).toContainText('org state too old');
    await expect(part(page, 'works')).toContainText('Not now: chats');
    expect((await entry(page, scene))?.said?.heard?.may).toMatchObject({ closed: 'org-old', chat: false, terminal: false, manage: false });
    await picture(page, 'fault-old-org');
    await seeWhy(page, 'fault-menu-old-org');
    const began = performance.now();
    await scene.org.amend('renew the org state', () => true);
    await expect(row(page)).toHaveText(NAME, { timeout: 60_000 });
    await well(page);
    console.log(`[machine-faults] signed renewal to working on ${NAME}: ${Math.round(performance.now() - began)} ms`);
  }, true);
});

test('the terminal service stops; a chat goes on, and one press starts terminals again', async () => {
  test.setTimeout(300_000);
  await journey(false, async (s) => {
    const { page } = s;
    const chat = await s.chat('Map the coast');
    await exchange(s, chat);
    const stopped = new Set<number>();
    await expect.poll(async () => {
      if ((await row(page).textContent())?.includes('terminals have stopped')) return 'stopped';
      // An empty service parks at once. Start a shell through the app to keep it running until the crash.
      await invoke(page, 'pty.spawn', { appSessionId: chat.id, label: 'terminal', cwd: s.folder, cols: 80, rows: 24 }, s.b.ref);
      const { pid } = s.terminalsPart()!;
      stopped.add(pid);
      process.kill(pid, 'SIGKILL');
      return 'crashed';
    }, { timeout: 60_000, intervals: [1_500] }).toBe('stopped');
    expect(s.terminalsPart()).toBeNull();
    await expect(head(page)).toHaveText(`${WELL}, but not open a terminal`);
    await expect(said(page)).toContainText(`The part of MAWS that runs terminals on ${NAME} has stopped`);
    await expect(part(page, 'works')).toContainText('Not now: terminals');
    await picture(page, 'fault-terminals-stopped');
    await exchange(s, chat);
    expect(s.terminalsPart()).toBeNull();
    // The setup line needs terminals. Keep the sign-in fault visible, but repair what it depends on first.
    const bin = join(s.home, '.local', 'bin', 'claude');
    const signedIn = readFileSync(bin, 'utf8');
    writeFileSync(bin, signedIn.replace('"loggedIn": true', '"loggedIn": false'));
    await again(page);
    await expect(head(page)).toContainText('isn’t signed in', { timeout: 30_000 });
    await expect(acts(page).getByRole('button', { name: 'Sign in…' })).toHaveCount(0);
    await picture(page, 'fault-terminals-before-sign-in');
    await acts(page).getByRole('button', { name: 'Restart terminals', exact: true }).click();
    await expect(acts(page).getByRole('button', { name: 'Sign in…' })).toBeVisible({ timeout: 30_000 });
    writeFileSync(bin, signedIn);
    await again(page);
    await well(page);
    await expect(row(page)).toHaveText(NAME);
    expect(s.arrived(), 'one restart reached studio').toBe(1);
    await part(page, 'folders').getByRole('button', { name: 'Open atlas' }).click();
    await expect(page.getByText('README.md').first()).toBeVisible({ timeout: 30_000 });
    await openSurface(page, 'Terminal');
    await expect.poll(async () => (await s.b.request<{ ptys: { alive: boolean }[] }>('pty.all')).ptys.filter((pty) => pty.alive).length, { timeout: 30_000 }).toBe(1);
    const started = s.terminalsPart();
    expect(started).not.toBeNull();
    expect(stopped.has(started!.pid)).toBe(false);
    await s.sameProcesses([chat]);
  });
});

test('a session with an old sminos needs it updated there, not a restart of MAWS', async () => {
  test.setTimeout(180_000);
  await journey(true, async (s) => {
    const { page, scene } = s;
    const title = 'Import the tide tables';
    scene.sminos.laneA('atlas', {
      engine: '11111111-2222-4333-8444-555555555555', title, cwd: s.folder, owners: [scene.member], launch: 'l1',
      main: [{ uuid: 'aaaaaaaa-0000-4000-8000-000000000001', type: 'user', timestamp: new Date().toISOString(), message: { role: 'user', content: title } }],
      agents: {}, subagents: [], capabilities: { sminos: '1.10.0' }, // no controls before 1.11
    });
    await part(page, 'running').getByRole('button', { name: title }).click({ timeout: 60_000 });
    const stop = page.locator('[data-region="main"] [data-submit-state="stop"]');
    const why = /sminos \(1\.10\.0\) predates MAWS’s controls: update sminos, then run \/reload-plugins in the terminal/;
    await expect(stop).toHaveAccessibleDescription(why, { timeout: 30_000 });
    await expect(stop).toHaveAttribute('aria-disabled', 'true');
    await stop.hover();
    await expect(page.getByRole('tooltip')).toContainText(why);
    await expect(row(page)).toHaveText(NAME);
    await picture(page, 'fault-session-old-sminos');
    await openPage(page);
    await well(page);
  });
});

test('sminos stopped, running but disconnected, and finally connected', async () => {
  test.setTimeout(240_000);
  await journey(true, async (s, m) => {
    const { page, scene } = s;
    // A service which starts but never comes to MAWS. Keep its service state and its RL10 link independent.
    const unit = 'sminos-daemon.service';
    const dir = join(m.home, '.config', 'systemd', 'user');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, unit), '[Service]\nExecStart=/bin/sleep infinity\n[Install]\nWantedBy=default.target\n');
    expect(m.ctl('daemon-reload').code).toBe(0);
    scene.sminos.away();
    await again(page);
    await expect(row(page)).toContainText('sminos isn’t running', { timeout: 60_000 });
    await expect(said(page)).toContainText(`sminos isn’t running on ${NAME}`);
    await expect(part(page, 'works')).toContainText('Not now: control of sessions in a terminal');
    await picture(page, 'fault-sminos-stopped');
    const sheet = page.locator('[data-machine-ready]');
    const terminal = sheet.locator('[data-setup-terminal]');
    await acts(page).getByRole('button', { name: 'Start sminos…' }).click();
    await expect(terminal).toHaveAttribute('data-setup-terminal', 'typed', { timeout: 30_000 });
    expect(m.ctl('is-active', unit).out).toBe('inactive');
    await picture(page, 'fault-sminos-typed');
    await terminal.locator('textarea').focus();
    await page.keyboard.press('Enter');
    await expect.poll(() => m.ctl('is-active', unit).out, { timeout: 30_000 }).toBe('active');
    await expect(row(page)).toContainText('sminos isn’t connected', { timeout: 30_000 });
    await expect(terminal).toHaveAttribute('data-setup-terminal', 'ended', { timeout: 30_000 });
    await sheet.getByRole('button', { name: 'Done' }).click();
    await expect(sheet).toHaveCount(0);
    await expect(said(page)).toContainText(`sminos on ${NAME} isn’t connected to MAWS there`);
    await expect(head(page)).toHaveText(`${WELL}, except in terminal sessions`);
    await expect(acts(page).getByRole('button', { name: 'Restart sminos…' })).toBeVisible();
    await picture(page, 'fault-sminos-disconnected');
    const descriptor = JSON.parse(readFileSync(join(s.paths.endpoint, 'rl10.json'), 'utf8')) as { socket: string; token: string };
    const back = await startFakeSminos(s.root, descriptor, NAME);
    try {
      await well(page);
      await expect(row(page)).toHaveText(NAME);
    } finally {
      back.close();
    }
  });
});

// Linux has no Mac idle-wakeup counter. Voluntary switches per thread approximate sleeps followed by wakes, not
// hardware interrupts. Count deltas on threads still present at the next reading (short-lived threads can be missed).
// CPU is process-wide utime + stime, including its exited threads, in ticks of getconf CLK_TCK.
function read(pid: number) {
  const dir = `/proc/${pid}`;
  const stat = readFileSync(join(dir, 'stat'), 'utf8');
  const fields = stat.slice(stat.lastIndexOf(') ') + 2).split(' '); // field 3 onwards; comm can have spaces
  const sleeps = new Map<string, number>();
  for (const tid of readdirSync(join(dir, 'task'))) {
    try {
      const status = readFileSync(join(dir, 'task', tid, 'status'), 'utf8');
      sleeps.set(tid, Number(/^voluntary_ctxt_switches:\s+(\d+)/m.exec(status)![1]));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  return { start: fields[19], ticks: Number(fields[11]) + Number(fields[12]), sleeps };
}

test('idle with the machine page open and closed', async () => {
  const seconds = Number(process.env.MAWS_MACHINE_IDLE_SECONDS ?? 600);
  expect(Number.isFinite(seconds) && seconds > 0).toBe(true);
  test.setTimeout(180_000 + 2_000 * seconds);
  await journey(false, async (s, m) => {
    const hz = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
    const { page } = s;
    for (const state of ['open', 'closed']) {
      if (state === 'closed') {
        await sidebarOf(page).getByRole('button', { name: /^Fleet/ }).click();
        await expect(page.locator('[data-machine-page]')).toHaveCount(0);
      }
      await sleep(10_000); // let the change of page settle
      console.log(`[machine-faults] page ${state}, MAWS_E2E_FOREGROUND=${process.env.MAWS_E2E_FOREGROUND ?? 'unset'}, document ${await page.evaluate(() => document.visibilityState)}`);
      const before = (await entry(page, s.scene))?.said?.heard;
      expect(before?.live && before.facts?.parts.claude?.looked).toBeTruthy();
      const app = await s.a.app.evaluate(({ app }) => app.getAppMetrics().map(({ pid }) => pid));
      expect(app.length).toBeGreaterThan(1);
      const local = JSON.parse(readFileSync(join(s.a.userData, 'mawsd', 'mawsd.lock'), 'utf8')) as { pid: number };
      const groups = { electron: app, localMawsd: [local.pid], studioMawsd: [m.pid] };
      const pids = Object.values(groups).flat();
      const sample = () => new Map(pids.map((pid) => [pid, read(pid)]));
      const start = performance.now();
      const first = sample();
      let last = first;
      const switches = new Map<number, number>();
      while (performance.now() - start < seconds * 1_000) {
        await sleep(Math.min(30_000, seconds * 1_000 - (performance.now() - start)));
        const next = sample();
        for (const [pid, now] of next) {
          const previous = last.get(pid)!;
          expect(now.start).toBe(previous.start);
          let count = switches.get(pid) ?? 0;
          for (const [tid, n] of now.sleeps) count += Math.max(0, n - (previous.sleeps.get(tid) ?? 0));
          switches.set(pid, count);
        }
        last = next;
      }
      const duration = (performance.now() - start) / 1_000;
      for (const [name, ids] of Object.entries(groups)) {
        const cpu = ids.reduce((sum, pid) => sum + last.get(pid)!.ticks - first.get(pid)!.ticks, 0) / hz;
        const wakes = ids.reduce((sum, pid) => sum + switches.get(pid)!, 0);
        console.log(`[machine-faults] page ${state} ${duration.toFixed(2)}s ${name} (${ids.length} processes): ${cpu.toFixed(2)} CPU s, ${wakes} voluntary switches (${(wakes / duration).toFixed(2)}/s)`);
      }
      expect(m.pid).toBe(groups.studioMawsd[0]);
      await expect(row(page)).toHaveText(NAME);
      await expect(shown(page)).toHaveCount(state === 'open' ? 1 : 0);
      expect.soft((await entry(page, s.scene))?.said?.heard, 'no new statement or background check').toEqual(before);
    }
  });
});
