// RW10's recomposition (docs/doperpowers/specs/2026-12-30-rw10-supervision-depth-peers-design.md): two paths no child was
// given. scripts/rw-cuts.sh plays them on the Linux pool, each over both routes, and keeps what the window showed.
// A person's own acts go through the window; what is left to B's owner is typed there.
import { expect, test, type Page } from '@playwright/test';
import { withCleanup } from '../test/support/rw/paired';
import { expectCurrentInView, findBar, findField, pickTranscriptRow } from './support/find';
import { rowOf as fleetRow } from './support/fleet-scene';
import { invoke } from './support/remote-page';
import { backToTabs, openSurface } from './support/shell';
import { listHeading, openEveryList, showView, waitingRow } from './support/sidebar';
import { main, message } from './support/rw/app-session';
import { until } from './support/rw/life-machine';
import { Recomposed, within, type Carrier } from './support/rw/recomposed';
import { isolated } from './support/rw/source';

const OLD = 'The north pile of the breakwater is cracked below the waterline.';
const NEWS = 'Please check the north pile again.';
const DONE = 'The north pile holds for this winter.';

const reading = (page: Page) => main(page).locator('[data-transcript-scroller]:visible');
const drawn = (page: Page) => reading(page).locator('[data-row-id]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-row-id')!));
async function onceEach(page: Page) {
  const rows = await drawn(page);
  expect(rows.length).toBeGreaterThan(0);
  expect(new Set(rows).size, rows.join(' ')).toBe(rows.length);
}

/** Every row of a conversation in the order it is read, from where it stands down to its end; `twice`: those drawn again, in one view or after a later one. */
const readOn = (page: Page) => main(page).locator('[data-far]:visible [data-transcript-scroller]').evaluate(async (el) => {
  const met: string[] = [];
  const twice: string[] = [];
  let [still, was] = [0, -1];
  while (still < 60) {
    const view = Array.from(el.querySelectorAll('[data-row-id]')).map((row) => row.getAttribute('data-row-id')!);
    const first = view.findIndex((id) => !met.includes(id));
    twice.push(...view.filter((id, at) => view.indexOf(id) !== at || (first !== -1 && at > first && met.includes(id))));
    for (const id of view) if (!met.includes(id)) met.push(id);
    el.scrollTop += el.clientHeight;
    await new Promise((done) => setTimeout(done, 40));
    still = el.scrollTop === was ? still + 1 : 0;
    was = el.scrollTop;
  }
  return { met, twice };
});

async function again(s: Recomposed) {
  const { b, stage } = s;
  s.plan({
    'Look at the breakwater': [{ say: OLD }, { fill: 500, of: 8192 }, { say: 'That is the whole survey.' }],
    'Draw the harbour': [{ say: 'The harbour is drawn.' }],
    'Paint the buoys': [{ say: 'The buoys are painted.' }],
    [NEWS]: [{ say: 'I will measure it.' }, { permit: 'survey pile north --depth 6', why: 'Measure the north pile' }, { job: 'bpiles01', command: 'survey piles --all', why: 'Check every pile', lines: 60000 }, { wait: 'working' }, { say: DONE }],
    'Close the survey': [{ end: 'bpiles01' }, { say: 'It is closed.' }],
  });
  const other = await s.session('Draw the harbour.');
  const old = await s.session('Look at the breakwater.');
  await b.personStops(old);
  await s.ended(old);
  await stage.launch();
  const { page } = stage;
  await s.up();
  await invoke(page, 'settings.set', { theme: s.carrier === 'relay' ? 'dark' : 'light' });
  await expect.poll(() => s.listed(other), within).toBeTruthy();
  await expect.poll(() => s.listed(old), within).toBeNull();
  await (await stage.row({ lane: 'terminal', id: other, address: s.address(other) } as never)).click();
  await expect(main(page).getByText('The harbour is drawn.')).toBeVisible(within);
  await stage.tidy();
  await s.shoot('before');

  await test.step('its words are found, and it is read where they are', async () => {
    const palette = await s.search('cracked below the waterline');
    const hit = palette.getByRole('option').filter({ hasText: 'cracked below' });
    await expect(hit).toContainText('Ended', within);
    await s.shoot('found');
    await hit.click();
    await expect(main(page).locator('[data-landed]').filter({ hasText: 'cracked below' })).toBeInViewport(within);
    await expect(main(page).getByText('It can go on in a terminal on B, in its folder')).toBeInViewport();
    await s.shoot('read');
  });
  const reader = main(page).locator('[data-far]:visible [data-transcript-scroller]');
  const place = () => reader.evaluate((el) => el.scrollTop);
  await test.step('the link goes and comes back', async () => {
    await reader.hover();
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(500);
    const at = await place();
    const rows = await drawn(page);
    stage.route.cut();
    await s.down();
    await page.waitForTimeout(1500);
    await s.shoot('read-away');
    expect(await place()).toBe(at);
    stage.route.restore();
    await s.up();
    await page.waitForTimeout(3000);
    expect(await place()).toBe(at);
    expect(await drawn(page)).toEqual(rows);
    await onceEach(page);
    await s.shoot('read-back');
  });

  await test.step('the person takes it up at B while it is read here', async () => {
    await b.types(['--bg', '--resume', old]);
    await expect.poll(() => s.listed(old), within).toBeTruthy();
    const heading = main(page).locator('.far-heading:visible');
    await expect(heading.getByRole('button', { name: 'Open the session' })).toBeVisible(within);
    await expect(heading).not.toContainText(/Ended|can go on/);
    await expect(heading).toContainText('Look at the breakwater');
    await page.waitForTimeout(3000);
    await s.shoot('taken-up-there');
    await reader.hover();
    for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 20_000); await page.waitForTimeout(250); }
    await onceEach(page);
    await s.shoot('read-on');
    await b.personStops(old);
    await expect.poll(async () => (await s.listed(old))?.state, within).toBe('stopped');
  });

  await test.step('found again it opens in its own tab, and a message takes it up', async () => {
    const palette = await s.search('cracked below the waterline');
    const hit = palette.getByRole('option').filter({ hasText: 'cracked below' });
    await expect(hit).toHaveCount(1, within);
    await expect(hit).not.toContainText('Ended', within);
    await s.shoot('found-again');
    await hit.click();
    await expect(main(page).locator(`[data-composer="${s.address(old)}"]:visible`)).toBeVisible(within);
    await expect(main(page).locator('[data-landed]').filter({ hasText: 'cracked below' })).toBeInViewport(within);
    await expect(message(page)).toBeEditable(within);
    await s.shoot('stopped-tab');
    await message(page).click();
    await page.keyboard.insertText(NEWS);
    await page.keyboard.press('Enter');
    const line = main(page).locator('[data-intent]:visible');
    await expect(line).toContainText('Not sent: the session was stopped on B', within);
    await s.shoot('asks-to-resume');
    expect(s.launches().filter((argv) => argv.includes(old))).toHaveLength(1);
    await line.getByRole('button', { name: 'Resume & send' }).click();
  });

  await test.step('the person is elsewhere, and it asks', async () => {
    await (await stage.row({ lane: 'terminal', id: other, address: s.address(other) } as never)).click();
    await stage.tidy();
    await until('it asks', () => s.did(old).some((each) => each.did === 'raised'));
    await expect(waitingRow(page, s.address(old), 'Needs approval')).toHaveCount(1, { timeout: 15_000 }).catch(async (error) => {
      console.log('RW10 on B', await s.onB(old));
      throw error;
    });
    await expect(listHeading(page, 'Needs attention')).toHaveAccessibleName('Needs attention, 1');
    await s.shoot('asks');
    await waitingRow(page, s.address(old)).hover();
    const card = page.locator('[data-hover-card]');
    await expect(card.getByRole('button', { name: 'Allow once', exact: true })).toBeEnabled(within);
    await s.shoot('card');
    await page.mouse.move(700, 20);
    await fleetRow(page).click();
    await page.waitForTimeout(1500);
    await s.shoot('fleet-asks');
    await page.locator(`[data-fleet-session="${s.address(old)}"]:visible`).first().click();
    const status = page.locator(`[data-fleet-status="${s.address(old)}"]:visible`);
    await expect(status).toBeVisible();
    await page.waitForTimeout(1000);
    await s.shoot('fleet-status');
    // the message has long been taken: nothing says that it is on its way
    await expect(status.locator('[data-intent]')).toHaveCount(0, { timeout: 15_000 });
    await page.keyboard.press('Escape');
    await page.locator(`[data-fleet-session="${s.address(old)}"]:visible`).first().hover();
    await page.waitForTimeout(1000);
    await s.shoot('fleet-card');
    // Fleet tells what is asked and opens it; the sidebar's card takes the answer, the session still in no tab
    await backToTabs(page);
    await waitingRow(page, s.address(old)).hover();
    await card.getByRole('button', { name: 'Allow once', exact: true }).click();
    await until('it was answered', () => s.did(old).some((each) => each.did === 'settled'));
    expect(s.did(old).filter((each) => each.did === 'settled').map((each) => each.decision?.behavior)).toEqual(['allow']);
    await expect(waitingRow(page, s.address(old))).toHaveCount(0, within);
    await until('the job runs', () => s.did(old).some((each) => each.did === 'job'));
    await page.mouse.move(700, 20);
    await fleetRow(page).click();
    await page.waitForTimeout(3000);
    await s.shoot('fleet-works');
    s.go('working');
    await s.rests(old, 2);
    await page.waitForTimeout(3000);
    await page.mouse.move(700, 500);
    await page.locator(`[data-fleet-session="${s.address(old)}"]:visible`).first().hover();
    await page.waitForTimeout(1000);
    await s.shoot('fleet-job-alone');
    await backToTabs(page);
  });

  const job = page.locator('[data-task-id="bpiles01"]:visible');
  await test.step('what the job printed, to its end', async () => {
    await (await stage.row({ lane: 'terminal', id: old, address: s.address(old) } as never)).click();
    await stage.tidy();
    await expect(main(page).getByText(DONE).last()).toBeInViewport(within);
    await onceEach(page);
    await s.shoot('tab-again');
    await openSurface(page, 'Background');
    await expect(job).toBeVisible(within);
    await s.shoot('job');
    await job.getByRole('button', { name: 'Stop', exact: true }).hover();
    await page.waitForTimeout(800);
    await s.shoot('job-stop');
    await job.getByRole('button', { name: 'Output', exact: true }).click();
    await expect(page.getByText('pile 000000 checked').first()).toBeVisible(within);
    await s.shoot('output');
    const log = page.locator('[data-log]:visible');
    await log.getByRole('button', { name: 'Go to the end' }).first().click();
    await expect(log.getByText('End of file')).toBeInViewport(within);
    await expect(log).toContainText('The last pile is done.');
    await expect(log.locator('[data-log-page]'), 'nothing between is kept').toHaveCount(1);
    await s.shoot('output-end');
    const pages = log.locator('[data-log-page]');
    const earlier = log.getByRole('button', { name: 'Show earlier' });
    await earlier.scrollIntoViewIfNeeded();
    const [first, top] = [await pages.first().textContent(), (await pages.first().boundingBox())!.y];
    await earlier.click();
    await expect(pages).toHaveCount(2, within);
    expect((await pages.nth(1).textContent()) === first).toBe(true);
    expect(Math.abs((await pages.nth(1).boundingBox())!.y - top), 'what was read stands where it stood').toBeLessThan(3);
    await s.shoot('output-earlier');
  });

  await test.step('the job ends there', async () => {
    s.typed(old, 'Close the survey.');
    await s.rests(old, 3);
    await expect(main(page).getByText('It is closed.').last()).toBeInViewport(within);
    await openSurface(page, 'Background');
    await expect(job).toHaveCount(0, within);
    await s.shoot('ended-there');
  });

  await test.step('the old words again, and back to now', async () => {
    await main(page).getByText(DONE).last().click();
    await pickTranscriptRow(stage.a.app, 'transcript.find');
    const bar = findBar(main(page));
    await findField(bar).fill('cracked below the waterline');
    await bar.getByRole('button', { name: 'Search earlier messages' }).click();
    await expect(main(page).locator('[data-far]:visible').getByText('cracked below').first()).toBeInViewport(within);
    await expectCurrentInView(page, 'cracked below the waterline', 'the words are marked');
    await s.shoot('old-words');
    await page.keyboard.press('Escape');
    const { met, twice } = await readOn(page);
    expect(twice).toEqual([]);
    const read = met.flatMap((id) => /^text:(msg_\w+)/.exec(id)?.[1] ?? []);
    const said = s.rows(old).flatMap(({ type, message }) => (type === 'assistant' && (message?.content as { type: string }[])[0]?.type === 'text' ? [message!.id!] : []));
    const from = said.indexOf(read[0]!);
    // what a finished turn folds away is not in the way of a reader: the two ends of the second launch stand for it
    expect(read.slice(0, 500), 'the first launch, each row once and in its order').toEqual(said.slice(from, from + 500));
    expect(read.at(-1), 'and on to the newest').toBe(said.at(-1));
    await s.shoot('read-through');
    await main(page).getByRole('button', { name: /Back to now/ }).click();
    await expect(main(page).getByText('It is closed.').last()).toBeInViewport(within);
    await onceEach(page);
    await s.shoot('now');
  });

  await test.step('one that would only stop to ask is not offered the same press again', async () => {
    const asking = await s.session('Paint the buoys.', 'default');
    await b.personStops(asking);
    await expect.poll(async () => (await s.listed(asking))?.state, within).toBe('stopped');
    await (await stage.row({ lane: 'terminal', id: asking, address: s.address(asking) } as never)).click();
    await stage.tidy();
    await expect(message(page)).toBeEditable(within);
    await message(page).click();
    await page.keyboard.insertText('Paint them red.');
    await expect(main(page).getByRole('button', { name: 'Send', exact: true }).filter({ visible: true })).toBeEnabled(within); // how it stands is known a moment after its tab opens
    await page.keyboard.press('Enter');
    const line = main(page).locator('[data-intent]:visible');
    await expect(line).toContainText('would stop to ask for approval as soon as it starts', within);
    await expect(line.getByRole('button')).toHaveText(['Edit']);
    await s.shoot('would-ask');
  });

  const texts = s.rows(old).filter((row) => row.type === 'user' && row.message?.content === NEWS);
  expect(texts, 'the message is there once').toHaveLength(1);
  expect(s.launches().filter((argv) => argv.includes(old)), 'taken up once there and once from here').toHaveLength(2);
}

const FIRST = 'Which pier does the late ferry use?';
const SECOND = 'Also note the fog bell in the timetable.';
const KEPT = 'The late ferry uses the pier you chose.';

/** What each of the person's two windows lists of B, row by row. */
async function listedAlike(s: Recomposed, c: Page) {
  const rows = async (page: Page) => {
    await openEveryList(page);
    return page.locator(`[data-region="sidebar"] [data-menu^="session:${s.stage.b.ref}/"]`).evaluateAll((all) => all.map((row) => `${row.getAttribute('data-place')} ${row.getAttribute('data-menu')} ${row.getAttribute('aria-label') ?? row.textContent}`).sort());
  };
  let both: string[][] = [];
  await expect(async () => {
    both = [await rows(s.page), await rows(c)];
    expect(both[0]!.length).toBeGreaterThan(0);
    expect(both[0]).toEqual(both[1]);
  }).toPass(within);
}

async function between(s: Recomposed) {
  const { b, stage } = s;
  s.plan({
    'Keep the ferry timetable': [{ say: 'The timetable is kept.' }],
    [FIRST]: [{ say: 'I will ask.' }, { ask: 'Which pier should the late ferry use?', header: 'Pier', options: ['North pier', 'South pier'] }, { say: KEPT }, { wait: 'over' }, { say: 'The timetable is done.' }],
    [SECOND]: [{ say: 'The fog bell is noted.' }],
  });
  const { session: seat, by } = await s.spawned('timetable', 'Keep the ferry timetable.');
  s.seat = seat;
  await b.ask(['halt', '@timetable'], by);
  s.signedOut();
  const { tell, fate } = await s.agent();
  await stage.launch();
  const { page } = stage;
  await s.up();
  const other = await stage.second();
  const c = other.page;
  // each in sight: a window that another covers draws no frame, and takes no press before its next one
  for (const [app, at] of [[stage.a, 0], [other, 400]] as const) await app.app.evaluate(({ BrowserWindow }, to) => BrowserWindow.getAllWindows().forEach((window) => window.setPosition(to, to)), at);
  await invoke(page, 'settings.set', { theme: s.carrier === 'relay' ? 'dark' : 'light' });
  await expect.poll(async () => (await s.listed(seat))?.state, within).toBe('stopped');
  const machine = page.locator('[data-machine-page]:visible');
  const acts = machine.locator('[data-machine-acts]');
  const sheet = page.locator('[data-machine-ready]');

  await test.step('A has B’s page open, whose setup needs terminals that have stopped', async () => {
    await showView(page, 'Projects');
    const row = page.locator('[data-region="sidebar"] [data-machine-row]').filter({ hasText: /^B/ });
    await row.click();
    await expect(machine.getByRole('heading', { level: 2 })).toBeVisible();
    await s.terminalsStop(async () => (await row.textContent())!.includes('terminals have stopped') || (await machine.innerText()).includes('runs terminals on B has stopped'));
    await machine.locator('[data-machine-said]').getByRole('button', { name: 'Check again' }).click();
    await expect(machine.getByRole('heading', { level: 2 })).toContainText('isn’t signed in', within);
    await expect(acts.getByRole('button', { name: 'Restart terminals', exact: true })).toBeVisible(within);
    await expect(acts.getByRole('button', { name: 'Sign in…' })).toHaveCount(0);
    await showView(page, 'Attention');
    await s.shoot('page');
  });
  // the other agent on B has said something, and stands under Needs attention for that
  const before = await page.locator('[data-region="sidebar"] [data-place="attention"][data-menu^="session:"]').count();
  const need = async (each: Page, n: number) => expect(listHeading(each, 'Needs attention')).toHaveAccessibleName(`Needs attention, ${n}`, within);

  let first = '';
  await test.step('the agent writes, B wakes the session, and it asks', async () => {
    first = await tell(FIRST);
    await until('it asks', () => s.did(seat).some((each) => each.did === 'raised'));
    for (const each of [page, c]) {
      await showView(each, 'Attention');
      await expect(waitingRow(each, s.address(seat), 'Question')).toHaveCount(1, within).catch(async (error) => { console.log('RW10 on B', await s.onB(seat)); throw error; });
      await need(each, before + 1);
    }
    await s.shoot('asks-A');
    await s.shoot('asks-C', c);
  });

  await test.step('the person answers it on C as A restarts the terminals', async () => {
    await waitingRow(c, s.address(seat)).click();
    await c.getByRole('radio', { name: /North pier/ }).filter({ visible: true }).first().click();
    await s.shoot('answer-C', c);
    await Promise.all([
      c.getByRole('button', { name: 'Submit', exact: true }).filter({ visible: true }).first().click(),
      acts.getByRole('button', { name: 'Restart terminals', exact: true }).click(),
    ]);
    await until('it was answered', () => s.did(seat).some((each) => each.did === 'settled'));
    expect(JSON.stringify(s.did(seat).filter((each) => each.did === 'settled').map((each) => each.decision))).toContain('North pier');
    await s.shoot('restarting-A');
    for (const each of [page, c]) await expect(waitingRow(each, s.address(seat))).toHaveCount(0, within);
    await expect(acts.getByRole('button', { name: 'Sign in…' })).toBeVisible(within);
    expect(s.restarts(), 'one restart reached B').toBe(1);
    await s.shoot('restarted-A');
    await s.shoot('answered-C', c);
    await expect.poll(async () => (await fate(first)).map((each) => each.step), within).toEqual(['entered']);
  });

  await test.step('a sign-in is begun there, and B’s MAWS starts again with a second message on its way', async () => {
    await acts.getByRole('button', { name: 'Sign in…' }).click();
    await expect(sheet.locator('[data-setup-terminal]')).toHaveAttribute('data-setup-terminal', 'typed', within);
    await s.shoot('sign-in');
    let second = '';
    if (s.carrier === 'direct') {
      const told = tell(SECOND);
      await stage.b.restart();
      second = await told;
    } else await stage.b.restart({ between: async () => { second = await tell(SECOND); await s.shoot('away-A'); await s.shoot('away-C', c); } });
    await Promise.all([b.online(), s.up(), s.up(c)]);
    await page.waitForTimeout(3000);
    await s.shoot('back-A');
    await expect(sheet.locator('[data-setup-terminal]')).toHaveAttribute('data-setup-terminal', 'typed', within);
    await sheet.locator('[data-setup-terminal] [data-terminal-id]').click();
    await page.keyboard.press('Enter');
    await expect(sheet.locator('[data-setup-terminal]')).toHaveCount(0, within);
    await s.shoot('signed-in');
    await sheet.getByRole('button', { name: 'Done', exact: true }).click();
    expect((await fate(second)).map((each) => each.step), 'it waits for the turn that works').not.toContain('entered');
    s.go('over');
    await s.rests(seat, 3);
    await expect.poll(async () => (await fate(second)).map((each) => each.step), within).toEqual(['entered']);
    await expect.poll(async () => (await fate(first)).map((each) => each.step), within).toEqual(['entered']);
  });

  await test.step('both say the same of it', async () => {
    await page.waitForTimeout(3000);
    await listedAlike(s, c);
    await (await stage.row({ lane: 'terminal', id: seat, address: s.address(seat) } as never)).click();
    await stage.tidy();
    for (const each of [page, c]) {
      await expect(reading(each).getByText('The fog bell is noted.')).toBeInViewport(within);
      await onceEach(each);
      // each of the agent's messages is folded into the turn it opened
      const turns = reading(each).getByRole('button', { name: /^Peer session · / });
      await expect(turns).toHaveCount(2);
      for (const turn of await turns.all()) await turn.click();
      for (const text of [FIRST, SECOND, KEPT]) await expect(reading(each).getByText(text)).toHaveCount(1);
    }
    expect(await drawn(page)).toEqual(await drawn(c));
    await s.shoot('end-A');
    await s.shoot('end-C', c);
  });

  for (const text of [FIRST, SECOND]) expect(s.rows(seat).filter((row) => row.type === 'user' && JSON.stringify(row.message?.content ?? '').includes(text)), text).toHaveLength(1);
  expect(s.launches().filter((argv) => argv.includes(seat)), 'woken once').toHaveLength(1);
  expect(s.did(seat).filter((each) => each.did === 'raised')).toHaveLength(1);
  expect(s.restarts()).toBe(1);
}

for (const [name, play] of Object.entries({ again, between })) for (const carrier of ['direct', 'relay'] as Carrier[]) test(`RW10 ${name}: ${carrier}`, async () => {
  test.setTimeout(12 * 60_000);
  await isolated((scratch, input) => withCleanup(async (add) => {
    const s = await Recomposed.start(scratch, input, name, carrier, add, { clientEnv: { MAWS_E2E_STEP_UP: 'accept' } });
    try {
      await play(s);
      expect(s.stage.a.consoleErrors()).toEqual([]);
    } catch (error) {
      if (s.stage.a) {
        await s.shoot('failure').catch(() => undefined);
        console.log(await s.page.locator('body').innerText().catch(() => ''));
      }
      s.stage.keepLogs(process.env.RW_PICTURES ?? scratch);
      console.log(s.logs());
      throw error;
    }
  }));
});
