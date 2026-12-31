// Parent-Level Acceptance, not an X1 sample. One profile all the way through;
// no step restarts a failed fixture or turns a missing wait into a timing.
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { appTrace, resumedLaunch } from '../test/support/rw/app';
import { withCleanup } from '../test/support/rw/paired';
import { NativeRoute } from '../test/support/rw/route';
import { hereGround, q, type Ground } from './support/remote-folder';
import { chooseMachine, invoke, machineOf, newChatInNoProject, placeItem, projectChip, shownTerminal, terminalRows, typeInTerminal } from './support/remote-page';
import { openSurface, surface } from './support/shell';
import { sidebarOf, waitingRow } from './support/sidebar';
import { commandGate, main, message, primary, state } from './support/rw/app-session';
import { writer } from './support/rw/busy-peer';
import { copyEnv, localExchange } from './support/rw/cuts-copy';
import { echoProbe } from './support/rw/echo';
import { painted } from './support/rw/native';
import { calibrate } from './support/rw/route';
import { isolated } from './support/rw/source';
import { TwoMachines, type Session } from './support/rw/two-machines';

type Carrier = 'direct' | 'relay';
const within = { timeout: 45_000, intervals: [10, 20, 40] };
const mark = (name: string, at: number) => console.log('RW_BUSY', name, Math.ceil(performance.now() - at), 'ms');
const line = (page: Page) => main(page).locator('[data-intent]:visible');

async function up(stage: TwoMachines, carrier: Carrier) {
  await expect.poll(async () => {
    const link = await machineOf(stage.page, stage.b.ref);
    return link?.state === 'up' && link.carrier;
  }, { ...within, message: 'A → B on ' + carrier }).toBe(carrier);
}

async function coverage(page: Page, name: string) {
  const guard = await page.evaluateHandle((name) => {
    const seen = { frames: 0, named: 0, clear: 0, stopped: false };
    const inspect = () => {
      const panel = document.querySelector<HTMLElement>('[data-region="sidebar"]');
      if (panel?.offsetHeight) {
        seen.frames++;
        if (panel.innerText.includes('Nothing needs you right now.')) seen.clear++;
        if (panel.querySelector<HTMLElement>('[data-unreported]')?.innerText.includes(name)) seen.named++;
      }
      if (!seen.stopped) requestAnimationFrame(inspect);
    };
    requestAnimationFrame(inspect);
    return seen;
  }, name);
  return async (stop = false) => {
    const notice = sidebarOf(page).locator('[data-unreported]').filter({ hasText: name });
    await painted(notice);
    const record = await guard.evaluate((seen, stop) => { seen.stopped = stop; return seen; }, stop);
    expect(record.named).toBeGreaterThan(0);
    expect(record.clear).toBe(0);
    if (stop) console.log('RW_BUSY checked sidebar frames', record);
  };
}

async function folder(stage: TwoMachines, ground: Ground) {
  const { page, producer: { cwd } } = stage;
  const file = join(cwd, 'notes.txt');
  const from = performance.now();
  await newChatInNoProject(page);
  await chooseMachine(page, 'B');
  await projectChip(page, null).click();
  await placeItem(page, 'work').first().click();
  await painted(main(page).locator('[data-place-line="here"]'));
  await openSurface(page, 'Files');
  const row = (path: string) => surface(page, 'files').locator(`[role="treeitem"]:not([data-changed-row])[data-path="${path}"]`);
  await expect(row(cwd)).toBeVisible(within);
  if ((await row(cwd).getAttribute('aria-expanded')) !== 'true') await row(cwd).click();
  await row(file).click();
  const viewer = page.locator(`[data-file-viewer][data-path="${file}"]:visible`).first();
  await expect(viewer).toHaveAttribute('data-editable', 'true', within);
  const first = viewer.locator('.cm-content .cm-line').first();
  await painted(first);
  expect(await first.innerText()).toBe(ground.read(file)!.split('\n')[0]);
  mark('new chat → folder and first file', from);
  return {
    viewer, file, first,
    async edit(text: string) {
      await first.click({ position: { x: 3, y: 4 } });
      await page.keyboard.press('Home');
      await page.keyboard.type(text);
      await page.keyboard.press('Enter');
      await expect(first).toHaveText(text);
      await expect(viewer).toHaveAttribute('data-dirty', 'true');
    },
    save: () => viewer.getByRole('button', { name: 'Save', exact: true }).click(),
  };
}

async function beforeChat(stage: TwoMachines, ground: Ground) {
  const { page, b, producer: { cwd } } = stage;
  ground.sh(`cd ${q(cwd)}; echo original > notes.txt; git add notes.txt; git commit -qm Initial`);
  await b.request('session.projects.add', { directory: cwd });
  const d = await folder(stage, ground);
  await d.edit('first edit');
  const save = performance.now();
  await d.save();
  await expect(d.viewer).toHaveAttribute('data-dirty', 'false', within);
  expect(ground.read(d.file)).toEqual('first edit\noriginal\n');
  mark('Save → clean and persisted', save);
  await openSurface(page, 'Terminal');
  const terminal = await shownTerminal(page);
  await expect.poll(async () => (await terminalRows(page, terminal)).join('').trim(), within).not.toBe('');
  const at = performance.now();
  await typeInTerminal(page, terminal, 'pwd -P | tee chosen.txt');
  await expect.poll(async () => (await terminalRows(page, terminal)).map(row => row.trim()), within).toContain(cwd);
  expect(ground.read(join(cwd, 'chosen.txt'))).toBe(cwd + '\n');
  expect(await b.request('engine.sessions')).toEqual([]);
  expect((await b.request<{ sessions: unknown[] }>('session.list', {})).sessions).toHaveLength(0);
  mark('terminal command → output and B file, no session', at);
}

async function controls(page: Page, s: Session) {
  await expect(main(page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', s.address, within);
  await expect(main(page).locator('[data-link-phase]:visible, .transcript-saved:visible')).toHaveCount(0, within);
  await expect(message(page)).toBeEditable(within);
  await expect(primary(page)).toHaveAttribute('data-submit-state', /send|stop/, within);
}

async function current(stage: TwoMachines, s: Session, page = stage.page) {
  const newest = stage.history(s).reverse().flatMap(row => {
    const content = row.message?.content;
    if (row.type === 'user' && typeof content === 'string') return [{ id: 'user:' + row.uuid, text: content }];
    if (row.type !== 'assistant' || !Array.isArray(content) || content[0]?.type !== 'text') return [];
    return [{ id: 'text:' + row.message?.id + ':0', text: String(content[0].text) }];
  })[0];
  if (!newest) throw new Error('no host text');
  const tail = main(page).locator(`[data-transcript-scroller]:visible [data-row-id="${newest.id}"]`);
  await expect(tail).toContainText(newest.text.trim(), within);
  await painted(tail);
  await controls(page, s);
}

async function open(stage: TwoMachines, s: Session, page = stage.page) {
  const row = await stage.row(s, page);
  const at = performance.now();
  await row.click();
  await stage.rest(page);
  await current(stage, s, page);
  mark((page === stage.page ? 'A' : 'C') + ' open ' + s.lane + ' → latest and editable', at);
  await stage.tidy(page);
}

for (const carrier of ['direct', 'relay'] as const) test('RW12 busy: ' + carrier, async () => {
  test.setTimeout(600_000);
  await isolated(async (scratch, input) => withCleanup(async add => {
    const ground = hereGround(scratch);
    const other = new NativeRoute(carrier === 'relay' ? 'macos/direct/impaired' : 'macos/relay/impaired');
    const stage = await TwoMachines.start(scratch, {
      name: carrier, path: `macos/${carrier}/impaired`, independentSecond: true, clientEnv: copyEnv(scratch),
      releaseCli: join(process.env.RW_SMINOS_ROOT!, 'sminos/bin/sminos'), busy: { other },
    }, input);
    add(() => stage.stop());
    try {
      const start = performance.now();
      await stage.launch();
      await up(stage, carrier);
      const first = await coverage(stage.page, stage.silentName);
      await first(true);
      mark(carrier + ' first launch → up, silence named', start);
      await stage.endApp('quit');
      const restart = performance.now();
      await stage.launch();
      const { page } = stage;
      const check = await coverage(page, stage.silentName);
      await up(stage, carrier);
      await check();
      mark(carrier + ' relaunch → up, silence named', restart);
      await beforeChat(stage, ground);
      const agent = await writer(stage, ground, add, process.env.RW_SMINOS_ROOT!);
      const stream = await stage.appSession(0);
      const asks = await stage.terminal(1);
      const terminal = await stage.terminal(2);
      const app = await stage.appSession(3);
      await open(stage, stream);
      await check();
      await agent(mark);
    } catch (error) {
      if (stage.a && !stage.page.isClosed()) console.log('RW_BUSY last view:', (await stage.page.locator('body').innerText()).slice(-1200));
      throw error;
    }
  }));
});
