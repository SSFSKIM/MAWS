// The prestart on the pinned engine (ticket 851, M5; docs/doperpowers/plans/2026-11-24-prestart-engine.md, D14 (b), A6): a
// New chat in the product prestarts its engine, and every other gated scene of it runs a stub (e2e/prestart.spec.ts,
// e2e/prestart-latency.spec.ts), so this one launch proves the path on the unmodified engine the Discover group runs
// (e2e/support/real-engine.ts: MAWS_E2E_ENGINE_BIN, which scripts/provision-engine.sh exports in the gate, else the
// installed 2.1.309): typing starts it, Send takes it, and its first turn plays. The engine starts as a person's does: a
// scratch user configuration holding three SessionStart hooks of 200 ms each, which run inside initialize (W1), each
// writing its own marker once its sleep has ended. It spends nothing: the Messages API is the loopback stand-in
// (e2e/support/model-stub.ts) on the gateway route through MAWS_RELAY_URL, which answers the relay's health check
// (GET /api/hello) with 200 and the turn's request with the reply below.
//
// How much sooner the first row comes is e2e/prestart-latency.spec.ts's to bound. In the measured group
// e2e:prestart-engine, whose script sets MAWS_PRESTART_ENGINE_PERF=1 and whose gate job provisions the engine.
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { markerHookCommand } from '../test/support/prestart-latency';
import { invoke } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { startModelStub, type ModelStub } from './support/model-stub';
import { adoptedPrestart, composer, newChatTab } from './support/prestart';
import { killScratchProcesses } from './support/processes';

test.skip(process.env.MAWS_PRESTART_ENGINE_PERF !== '1', 'the prestart on the pinned engine runs under pnpm e2e:prestart-engine (MAWS_PRESTART_ENGINE_PERF=1)');
test.describe.configure({ timeout: 5 * 60_000 });

const HOOK_NUMBERS = [1, 2, 3];
const REPLY = 'The prestart acceptance reply.';

test('a New chat on the pinned engine: typing starts the engine and runs its SessionStart hooks, Send takes that engine, and the first turn plays', async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-pre-')));
  let stub: ModelStub | null = null;
  let maws: MawsLaunch | null = null;
  try {
    stub = await startModelStub(REPLY, { sideText: 'Prestart acceptance' });
    const userData = join(root, 'ud'); // a given profile must exist (launch.ts makes its engine store inside it)
    const hooks = join(root, 'hooks');
    mkdirSync(userData);
    mkdirSync(hooks);
    const marker = (n: number) => join(hooks, `session-start-hook-${n}.done`);
    maws = await launchMaws({
      userData,
      realEngine: { projects: 1 },
      defaultRoute: 'gateway',
      env: { MAWS_RELAY_URL: stub.url, MAWS_E2E_PRESTART: '1' },
      // the user configuration's hooks, and its default mode `default` (no auto-mode fallback); the scratch's
      // `.claude.json` already trusts the project
      prepare: ({ claudeConfigDir }) => {
        const commands = HOOK_NUMBERS.map((n) => ({ type: 'command', command: markerHookCommand(marker(n)) }));
        writeFileSync(join(claudeConfigDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' }, hooks: { SessionStart: [{ hooks: commands }] } }, null, 2)}\n`);
      },
    });
    const { page } = maws;
    const { id } = await newChatTab(page, maws.realEngine!.scratch.projects[0]!);
    await composer(page).click();
    await page.keyboard.type('Please read this folder and tell me what it holds');
    // nothing is sent yet, so the engine these hooks ran in is the prestart
    await expect.poll(() => HOOK_NUMBERS.filter((n) => !existsSync(marker(n))), { timeout: 60_000, message: 'typing starts the engine, whose SessionStart hooks all run before Send' }).toEqual([]);
    await page.keyboard.press('Enter');

    await expect(page.locator('[data-region="main"]').getByText(REPLY).first(), 'the turn’s reply is shown').toBeVisible({ timeout: 60_000 });
    await expect.poll(async () => {
      const status = await invoke(page, 'session.status', { appSessionId: id as never });
      return status.ok ? `${status.value.process}/${status.value.turn === null ? 'idle' : 'turn'}` : status.error.code;
    }, { timeout: 60_000, message: 'the turn ends' }).toBe('ready/idle');
    expect(adoptedPrestart(userData, id), 'Send took the prestarted engine').toBe(true);
  } finally {
    try {
      await maws?.cleanup();
    } finally {
      await stub?.close();
      await killScratchProcesses(root, []);
      rmSync(root, { recursive: true, force: true });
    }
  }
});
