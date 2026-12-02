// The cards registration in a running `mawsd` (the question sheet's C6.4, docs/doperpowers/plans/2026-12-01-question-sheet-c6-4-reach.md
// R6, R7, §S4): the daemon in this process with the product's options (test/support/mawsd-scene.ts) over a scratch profile
// and sminos home, its endpoint module a stand-in made from the extras the daemon gives its own, which hands the daemon's
// sink a registration at its start and withdraws it at its stop, as the endpoint's beat does
// (src/endpoint/sheet-reach.ts; when it judges is the endpoint's suites'). The page registration is written and removed
// as before with the cards registration beside it, and with the page turned off the cards registration is written still.
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, onTestFailed, vi } from 'vitest';
import { MawsdScene, until } from '../../test/support/mawsd-scene';
import { surfaceSchemaErrors } from '../../test/support/surface-schema';
import type { DaemonOptions } from './daemon';
import type { EndpointExtras, EndpointModule } from './endpoint-seam';
import { registrationName } from './sheet-page/registration';
import { remoteRegistrationName } from './sheet-reach';

vi.setConfig({ testTimeout: 20_000 });

const FIXTURE = resolve(__dirname, '../../test/fixtures/sheet-page/bundle');
const CARDS = 'https://desk.example/cards/mref-0000000000000001';
const P1 = '5eed0000-0000-4000-8000-0000000000a1';

let scene: MawsdScene;
let home: string;
beforeEach(() => {
  scene = new MawsdScene('maws-sheet-reach-');
  home = join(scene.root, 'sminos');
  mkdirSync(home, { recursive: true });
  onTestFailed(() => void process.stdout.write(`--- mawsd's log\n${scene.logs.join('\n')}\n`));
  for (const method of ['error', 'warn', 'info', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  await scene.dispose();
  vi.restoreAllMocks();
});

/** The stand-in module: the daemon's sink handed a registration at the start, null at the stop. */
const reaching = (extras: EndpointExtras): EndpointModule => ({
  start: async () => extras.sheetReach?.set({ url: CARDS, projects: [P1] }),
  stop: async () => extras.sheetReach?.set(null),
  status: () => null,
  enrollment: () => null,
  cli: async () => ({ code: 0, out: '' }),
});

function options(page: '0' | '1'): Partial<DaemonOptions> {
  return {
    endpoint: reaching,
    // SMINOS_HOME in the daemon's environment: the home is found with no capture of a login shell
    env: { MAWS_USER_DATA: scene.root, MAWS_SHEET_PAGE: page, MAWS_SHEET_PORT: '0', SMINOS_HOME: home, HOME: join(scene.root, 'home'), CLAUDE_CONFIG_DIR: join(scene.root, 'claude') },
    sheetPage: { bundleDir: FIXTURE, shell: async () => ({ PATH: process.env.PATH ?? '/usr/bin:/bin' }), timing: { heartbeatMs: 100 } },
  };
}

const surfaces = () => join(home, 'sheet', 'surfaces');
const read = (name: string) => JSON.parse(readFileSync(join(surfaces(), `${name}.json`), 'utf8')) as Record<string, unknown>;

describe('the cards registration in a running mawsd', () => {
  it('is written beside the page registration under the page’s name with `-cards`, and both go at a clean stop', async () => {
    const page = registrationName(false, scene.root);
    const cards = remoteRegistrationName(false, scene.root);
    const daemon = await scene.start(options('1'));
    await until(() => daemon.sheetPage.status().state === 'listening', 5_000, 'the sheet page listening');
    await until(() => existsSync(join(surfaces(), `${page}.json`)) && existsSync(join(surfaces(), `${cards}.json`)), 5_000, 'both registrations');
    expect(readdirSync(surfaces()).sort()).toEqual([`${cards}.json`, `${cards}.keepers`, `${page}.json`, `${page}.keepers`]); // the question sheet's C8: the page and (M4) the cards read keepers
    expect(read(page)).toMatchObject({ v: 1, name: page, reach: 'local', pid: process.pid });
    expect(surfaceSchemaErrors(read(page))).toEqual([]);
    expect(read(cards)).toMatchObject({ v: 2, name: cards, pid: process.pid, url: CARDS, reach: 'remote', projects: [P1] });
    expect(surfaceSchemaErrors(read(cards), 'surface.v2.schema.json')).toEqual([]);
    expect(scene.logs).toContainEqual(`[sheet reach] the cards registration: written as ${cards}, at each judgment`);
    await daemon.stop('test over');
    expect(readdirSync(surfaces())).toEqual([]);
  });

  it('is written with the page turned off, which writes nothing of its own', async () => {
    const cards = remoteRegistrationName(false, scene.root);
    const daemon = await scene.start(options('0'));
    await until(() => existsSync(join(surfaces(), `${cards}.json`)), 5_000, 'the cards registration');
    await new Promise((done) => setTimeout(done, 300)); // the page's heartbeat is 100 ms: it would have written by now
    expect(daemon.sheetPage.status().state).not.toBe('listening');
    expect(readdirSync(surfaces()).sort()).toEqual([`${cards}.json`, `${cards}.keepers`]);
    await daemon.stop('test over');
    expect(readdirSync(surfaces())).toEqual([]);
  });
});
