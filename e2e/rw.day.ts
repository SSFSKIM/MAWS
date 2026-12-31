// RW10 G12. The same twenty sessions from first launch to restart. scripts/rw-day.sh also plays the
// independent observers of signed peer mail and RPC: none of those messages goes through this window.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { prepareApp } from '../test/support/rw/app-host';
import { record } from '../test/support/rw/observation';
import { startProducer } from '../test/support/rw/x2';
import { expectCurrentInView, findBar, findField, pickTranscriptRow } from './support/find';
import { menu } from './support/menu';
import { invoke, machineOf } from './support/remote-page';
import { listHeading, sidebarOf, waitingRow } from './support/sidebar';
import { approve, create, main, message, primary } from './support/rw/app-session';
import { atRest } from './support/rw/rest';
import { isolated } from './support/rw/source';
import { target } from './support/rw/terminal';
import { TwoMachines, type Session } from './support/rw/two-machines';
import { openWarm } from './support/rw/warm';

const arm = process.env.RW_DAY ?? 'current';
if (!['before', 'old-host', 'old-app', 'current'].includes(arm)) throw new Error('unknown RW_DAY ' + arm);
const prior = arm === 'before';
if (prior && process.env.RW_REST !== '1') throw new Error('before compares ten quiet minutes; set RW_REST=1');
const budget = { timeout: 60_000 };

for (const carrier of ['direct', 'relay'] as const) test('RW10 G12: a day, ' + carrier, async () => {
  test.setTimeout(25 * 60_000);
  const out = join(test.info().project.outputDir, 'rw-day', arm + '-' + carrier);
  mkdirSync(out, { recursive: true });
  await isolated(async (scratch, input) => {
    const home = mkdtempSync('/tmp/mws-');
    const local = join(scratch, 'local');
    mkdirSync(local);
    const config = join(scratch, 'p', 'claude-config');
    const clientEnv = { ...prepareApp(local).env, SMINOS_HOME: home, MAWS_E2E_FOREGROUND: '1' };
    const machine = prior || arm === 'old-host';
    const client = prior || arm === 'old-app';
    if ((client || machine) && !input.oldRoot) throw new Error('missing prior build');
    const producer = machine ? (binding: Parameters<typeof input.attach>[0]) =>
      startProducer(process.env.RW_FATE_OLD_ROOT!, process.env.RW_SMINOS_OLD_PIN!, binding) : input.attach;
    const stage = await TwoMachines.start(scratch, {
      name: carrier, path: `macos/${carrier}/quick`, oldMachine: machine, oldClient: client, clientEnv,
    }, { ...input, attach: producer });
    const { b } = stage;
    const shoot = async (step: string) => {
      console.log('RW_DAY', process.platform, arm, carrier, step);
      await stage.page.screenshot({ path: join(out, step + '.png'), animations: 'disabled' });
    };
    const up = () => expect.poll(async () => {
      const link = await machineOf(stage.page, b.ref);
      return link?.state === 'up' && link.carrier;
    }, budget).toBe(carrier);
    try {
      mkdirSync(config, { recursive: true });
      const here = await (prior ? producer : input.attach)({ userData: join(scratch, 'p'), claudeConfigDir: config, machine: 'A', sminosHome: home, rl10Path: null, member: null });
      try {
        writeFileSync(join(config, '.claude.json'), JSON.stringify({ hasCompletedOnboarding: true, projects: { [here.cwd]: { hasTrustDialogAccepted: true } } }));
        await stage.launch();
        const { page } = stage;
        await up();
        await invoke(page, 'settings.set', { theme: carrier === 'relay' ? 'dark' : 'light' });
        const far = stage.native;
        const near = { ...far, scene: null, producer: here, cwd: here.cwd, project: here.project, scratch: local,
          host: { claudeConfigDir: config, request: <T>(name: string, args?: unknown) => invoke<T>(page, name, args) } };
        const remote: Session[] = [];
        const localIds = new Set<string>();
        let focused = '';
        for (let i = 0; i < 5; ++i) {
          const app = await stage.appSession(i);
          const terminal = await stage.terminal(i + 5);
          remote.push(app, terminal);
          const mine = await create(near, 32, i + 10);
          const other = await target(near, await here.terminal(i + 15, 'small'), 32);
          localIds.add(mine.id);
          localIds.add(other.id);
          if (i < 2) {
            await openWarm(far, app, 'B');
            await openWarm(far, terminal, 'A');
            await openWarm(near, mine, 'B');
            await openWarm(near, other, 'A');
          }
          if (i === 2) {
            await openWarm(far, terminal, 'A');
            await openWarm(near, mine, 'B');
            focused = mine.address;
          }
          console.log('RW_DAY pairs', i + 1);
        }
        expect(localIds.size).toBe(10);
        const count = () => page.evaluate(async ref => {
          const all = await window.maws.invoke('org.rows', undefined);
          if (!all.ok) throw new Error(all.error.message);
          return all.value.rows.filter(r => r.machine === ref).map(r => r.session).sort();
        }, b.ref);
        await expect.poll(count, budget).toEqual(remote.map(s => s.id).sort());
        // Each host has its own five spaces, interleaved by the person opening them.
        await stage.tidy();
        await expect(main(page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', focused, budget);
        await expect(message(page)).toBeEditable();
        await shoot('01-ready');
        if (process.env.RW_REST === '1') {
          const result = await atRest(stage);
          await up();
          expect(await count()).toEqual(remote.map(s => s.id).sort());
          console.log('RW_REST', arm, carrier, JSON.stringify(result));
          writeFileSync(join(out, 'cost.json'), JSON.stringify(result));
        }
        if (prior) return;
        const app = remote[6]!;
        const terminal = remote[7]!;
        const open = async (s: Session) => {
          const row = await stage.row(s);
          const from = Date.now();
          await row.click();
          await stage.rest();
          await expect(main(stage.page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', s.address, budget);
          await expect(main(stage.page).getByText(stage.lastRow(s)).last()).toBeVisible(budget);
          await expect(message(stage.page)).toBeEditable();
          console.log('RW_DAY open', s.lane, Date.now() - from);
          await stage.tidy();
        };
        if (machine || client) {
          await open(terminal);
          await open(app);
          const text = 'Can you start again?';
          if (client) {
            await b.request('session.stop', { appSessionId: app.id, reason: 'stop' });
            await message(page).click();
            await page.keyboard.insertText(text);
            await page.keyboard.press('Enter');
            const line = main(page).locator('[data-intent]:visible');
            await expect(line).toContainText('Update MAWS on this Mac', budget);
            await expect(line).toContainText(text);
            expect(stage.entered(app, text)).toBe(0);
            expect(stage.reached(app, 'launch')).toBe(1);
          } else {
            await open(terminal);
            await main(page).getByRole('button', { name: 'Add files, photos or commands' }).click();
            const item = page.getByRole('menuitem', { name: 'Images and PDFs…' });
            await expect(item).toBeDisabled();
            await item.hover();
            await expect(item).toHaveAccessibleDescription(/Update MAWS on B to attach images or PDFs/);
          }
          await shoot('02-older');
          return;
        }

        const draft = 'I am still writing here.';
        await message(page).click();
        await page.keyboard.insertText(draft);
        const unchanged = async () => {
          await expect(main(page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', focused);
          await expect(message(page)).toHaveText(draft);
          await expect(message(page)).toBeFocused();
          await expect(main(page).getByRole('group', { name: 'Approval needed' })).toHaveCount(0);
        };
        const asks = (s: Session) => waitingRow(stage.page, s.address, 'Needs approval');
        for (const s of [app, terminal]) {
          expect(await stage.openInA(s)).toBe(false);
          const from = Date.now();
          await stage.ask(s);
          await expect.poll(() => asks(s).count(), { ...budget, intervals: [16, 25] }).toBe(1);
          console.log('RW_DAY request', s.lane, Date.now() - from);
          await unchanged();
        }
        const needs = listHeading(page, 'Needs attention');
        await expect(needs).toHaveAccessibleName('Needs attention, 2');
        await shoot('02-both-ask');
        const notices = page.locator('[data-toast-viewport] > li').filter({ hasText: /Bash:/ });
        await expect(notices.first()).toBeVisible();
        expect(await notices.evaluateAll(rows => rows.filter(r => r.scrollWidth > r.clientWidth + 1).length), 'approval words stay inside the toast').toBe(0);
        await b.request('session.answer', { appSessionId: app.id, requestId: 'rw-permission-' + app.ordinal, answer: { kind: 'permission', decision: 'allow', scope: 'once' } });
        await expect(asks(app)).toHaveCount(0, budget);
        await expect.poll(() => stage.reached(app, 'settled'), budget).toBe(1);
        await unchanged();
        await expect(asks(terminal)).toHaveCount(1);
        const other = await stage.second();
        await (await stage.row(terminal, other.page)).click();
        await approve(other.page).click();
        await expect(asks(terminal)).toHaveCount(0, budget);
        expect(await stage.waits(terminal)).toBe(0);
        expect(await stage.openInA(terminal)).toBe(false);
        await expect(needs).toHaveAccessibleName('Needs attention, 0', budget);
        await shoot('03-answered-elsewhere');

        // Answering on C left its window in front. Playwright can click A in the background, but its native
        // Find menu acts only on a focused window (main/menu.ts).
        await stage.a.app.evaluate(({ app, BrowserWindow }) => {
          app.focus({ steal: true });
          BrowserWindow.getAllWindows().find(win => !win.isDestroyed())?.focus();
        });
        await expect.poll(() => stage.a.app.evaluate(({ BrowserWindow }) => BrowserWindow.getFocusedWindow() !== null)).toBe(true);

        // Follow two much older conversations while the rest remain as they were. The real bridge
        // and engine store each have 32,768 rows; the search word is in the eighth and nowhere else.
        for (const lane of ['app', 'terminal'] as const) {
          const ordinal = lane === 'app' ? 20 : 21;
          const one = lane === 'app' ? await create(far, 32768, ordinal) : await target(far, await stage.producer.terminal(ordinal, 'long'), 32768);
          const long: Session = { ...one, ordinal, lane };
          await open(long);
          await shoot(lane + '-latest');
          const query = record(ordinal, 7).slice(0, 16);
          const bar = findBar(main(page));
          await pickTranscriptRow(stage.a.app, 'transcript.find');
          await findField(bar).fill(query);
          const start = Date.now();
          await bar.getByRole('button', { name: 'Search earlier messages' }).click();
          const past = main(page).locator('[data-far]');
          await expect(past.getByText(record(ordinal, 7).trim()).first()).toBeInViewport(budget);
          console.log('RW_DAY Find', lane, Date.now() - start);
          await expectCurrentInView(page, query, 'the matched words are marked on the far row');
          await shoot(lane + '-earlier');
          await page.keyboard.press('Escape');
          await past.getByRole('button', { name: /Back to now/ }).click();
          await expect(main(page).getByText(stage.lastRow(long)).last()).toBeInViewport();
          const palette = page.getByRole('dialog', { name: 'Command palette' });
          await menu(stage.a.app, 'palette.open');
          await palette.getByRole('button', { name: 'Conversations' }).click();
          await palette.getByRole('combobox').fill(query);
          await expect(palette.getByRole('option')).toHaveCount(1, budget);
          await palette.getByRole('option').click();
          await expect(past.locator('[data-landed]').filter({ hasText: query })).toBeInViewport(budget);
          await shoot(lane + '-landed');
          const scroller = past.locator('[data-transcript-scroller]');
          const height = () => scroller.evaluate(el => el.scrollHeight);
          const initial = await height();
          await scroller.hover();
          const from = Date.now();
          await expect.poll(async () => {
            await page.mouse.wheel(0, 30_000);
            return height();
          }, budget).toBeGreaterThan(initial + 1000);
          console.log('RW_DAY next page', lane, Date.now() - from);
          const shown = await scroller.locator('[data-row-id]').evaluateAll(rows => rows.map(r => r.getAttribute('data-row-id')));
          expect(shown.length).toBeGreaterThan(0);
          expect(new Set(shown).size).toBe(shown.length);
          await past.getByRole('button', { name: /Back to now/ }).click();
        }
        const next = remote[8]!;
        const { route } = stage;
        route.cut();
        await expect.poll(async () => (await machineOf(page, b.ref))?.state, budget).not.toBe('up');
        await expect(sidebarOf(page)).not.toContainText('Nothing needs you right now.');
        await stage.ask(next);
        await stage.a.app.evaluate(() => {
          (globalThis as { __maws_wake?: { inject(ms: number): void } }).__maws_wake!.inject(3_600_000);
        });
        await shoot('04-sleep');
        route.restore();
        await up();
        await expect(asks(next)).toHaveCount(1, budget);
        await expect(sidebarOf(page)).toContainText(stage.silentName, budget);
        await shoot('05-wake');
        const previous = b.pid;
        process.kill(previous, 'SIGKILL');
        await b.restart();
        expect(b.pid).not.toBe(previous);
        await up();
        await expect(asks(next)).toHaveCount(1, budget);
        await asks(next).click();
        await stage.rest();
        await approve(page).click();
        await expect.poll(() => stage.waits(next), budget).toBe(0);
        await expect(asks(next)).toHaveCount(0);
        await expect.poll(() => stage.reached(next, 'settled'), budget).toBe(1);
        await shoot('06-mawsd-back');

        await open(app);
        await stage.work(app);
        await expect(primary(page)).toHaveText('Stop');
        const status = () => b.request<{ hosts: { 'engine-host': { pid: number; state: string } } }>('daemon.status').then(r => r.hosts['engine-host']);
        const old = await status();
        expect(old.state).toBe('ready');
        expect(old.pid).toBeGreaterThan(1);
        // During adoption an engine can be seen briefly as a foreign holder. A remote viewer
        // cannot take it over. Press the actual button if it appears, and time that interval.
        const custody = await page.evaluateHandle(() => {
          const reading = { start: 0, end: 0, disabled: false, captured: false };
          const watch = new MutationObserver(() => {
            const button = Array.from(document.querySelectorAll('button')).find(el => el.textContent === 'Take over here' && el.getClientRects().length > 0);
            if (button && !reading.start) {
              reading.start = performance.now();
              reading.disabled = button.getAttribute('aria-disabled') === 'true';
              if (reading.disabled) reading.captured = !button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
            }
            if (!button && reading.start && !reading.end) reading.end = performance.now();
          });
          watch.observe(document.body, { subtree: true, childList: true, attributes: true });
          return { reading, stop: () => watch.disconnect() };
        });
        process.kill(old.pid, 'SIGKILL');
        await expect.poll(async () => { const s = await status(); return s.pid !== old.pid && s.state === 'ready'; }, budget).toBe(true);
        await shoot('06-recovering');
        await expect.poll(async () => (await b.request<{ appSessionId: string }[]>('engine.sessions')).some(s => s.appSessionId === app.id), budget).toBe(true);
        await expect(main(page).locator('[data-link-phase]:visible')).toHaveCount(0, budget);
        await expect(primary(page)).toHaveText('Stop', budget);
        await expect(primary(page)).toBeEnabled();
        await primary(page).click();
        await expect.poll(() => stage.reached(app, 'stop'), budget).toBe(1);
        await expect.poll(() => stage.running(app), budget).toBe(false);
        expect(stage.reached(app, 'launch')).toBe(1);
        await expect(page.getByRole('button', { name: 'Take over here' })).toHaveCount(0, budget);
        const held = await custody.evaluate(({ reading, stop }) => { stop(); return reading; });
        if (held.start) {
          expect(held).toMatchObject({ disabled: true, captured: true });
          expect(held.end).toBeGreaterThan(held.start);
          console.log('RW_DAY takeover disabled and press swallowed for', Math.round(held.end - held.start), 'ms');
        }
        await shoot('07-engine-back');

        await open(terminal);
        const pending = 'Not ready to send.';
        await message(page).click();
        await page.keyboard.insertText(pending);
        await expect.poll(async () => JSON.stringify(await invoke(page, 'session.drafts.get', { appSessionId: terminal.engine }, b.ref)), budget).toContain(pending);
        expect(stage.a.consoleErrors()).toEqual([]);
        await stage.endApp('quit');
        await stage.launch();
        await up();
        await expect(main(stage.page).locator('[data-composer]:visible')).toHaveAttribute('data-composer', terminal.address, budget);
        await expect(message(stage.page)).toHaveText(pending, budget);
        expect(stage.entered(terminal, pending)).toBe(0);
        await shoot('08-reopened');
        expect(stage.a.consoleErrors()).toEqual([]);
      } catch (error) {
        if (stage.a) {
          await shoot('failure').catch(() => undefined);
          console.log(await stage.page.locator('body').innerText().catch(() => ''), b.log().slice(-1500));
        }
        throw error;
      } finally { await here.close(); }
    } finally {
      await stage.stop();
      rmSync(home, { recursive: true, force: true });
    }
  });
});
