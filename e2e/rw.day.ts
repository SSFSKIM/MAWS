// RW10 G12. The same twenty sessions from first launch to restart. scripts/rw-day.sh also plays the
// independent observers of signed peer mail and RPC: none of those messages goes through this window.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { prepareApp } from '../test/support/rw/app-host';
import { startProducer } from '../test/support/rw/x2';
import { invoke, machineOf } from './support/remote-page';
import { create, main, message } from './support/rw/app-session';
import { atRest } from './support/rw/rest';
import { isolated } from './support/rw/source';
import { target } from './support/rw/terminal';
import { TwoMachines, type Session } from './support/rw/two-machines';
import { openWarm } from './support/rw/warm';

const arm = process.env.RW_DAY ?? 'current';
const prior = arm === 'before';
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
    const stage = await TwoMachines.start(scratch, { name: carrier, path: `macos/${carrier}/quick`, oldMachine: machine, clientEnv }, {
      ...input, attach: producer, buildRoot: client && !machine ? input.buildRoot : client ? input.oldRoot! : input.buildRoot,
    });
    const { b } = stage;
    const shoot = async (step: string) => {
      console.log('RW_DAY', arm, carrier, step);
      await stage.page.screenshot({ path: join(out, step + '.png') });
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
