// The prestart's scene (ticket 851, M5; docs/doperpowers/plans/2026-11-24-prestart-engine.md, A1 to A4, D8 to D10): a
// New chat's engine starts at the composer's first keystroke and Send takes it. The app runs with MAWS_E2E_PRESTART=1
// (under MAWS_E2E the prestart is off without it, and it never runs on the replay seam or the stub session source, D9),
// on test/support/latency-engine-stub.mjs through MAWS_E2E_ENGINE_BIN: a real engine process the engine host launches,
// which writes one line per process start to its starts file, so engine starts are counted outside the journal and each
// started engine can be asked whether it still runs. The folder is trusted, the user's default mode `default` and the
// profile's default route direct, so the New chat's start guards pass with no card.
//
// One launch, two chats in turn:
//   1. Typing starts one engine in the chat's folder, which nothing lists; a model picked before Send relaunches it with
//      the pick; Send takes the relaunched engine, the record pinned to its session id, and its turn plays (A1 to A3, D6).
//   2. A chat emptied and closed: its engine ends and leaves no file, the first chat's engine still running (A4, D9).
// A restored draft asking for nothing until it is edited (D10) is Composer.test.tsx's; a launch whose spec differs from
// the prestart's taking no prestart, src/engine-host/prestart.test.ts's; a Tools choice still being written at Send,
// e2e/sessions.spec.ts's. The machine menu's pick of another machine, which withdraws the prestart (D8), needs a second
// machine: it is e2e/remote.spec.ts's scene "ticket 851: a New chat …", on e2e:remote's two profiles.
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { writeLatencyEngine } from '../test/support/latency-engine';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { menu } from './support/menu';
import { killScratchProcesses } from './support/processes';
import { adoptedPrestart, composer, engineRunning, journalFiles, newChatTab, runningEngines, startedEngines } from './support/prestart';

test.describe.configure({ timeout: 180_000 });

const START_MS = 30_000; // a prestart's process appears this soon after the first keystroke, or the case fails
const END_MS = 30_000; // an ended prestart's process is gone within its stop ladder

let maws: MawsLaunch | null = null;
let root: string | null = null;

test.afterEach(async () => {
  await maws?.cleanup().catch((error: unknown) => console.error(error));
  maws = null;
  const scratch = root;
  root = null;
  if (scratch === null) return;
  try {
    await killScratchProcesses(scratch, []);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

// The session's turn played to its end: the stub's last marker in the transcript, then the session ready and idle.
async function turnPlayed(page: Page, id: string): Promise<void> {
  await expect(page.locator('[data-region="main"]').getByText(/⟦t1:300⟧/).first(), 'the reply’s last marker shown').toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => {
    const status = await invoke(page, 'session.status', { appSessionId: id as never });
    return status.ok ? `${status.value.process}/${status.value.turn === null ? 'idle' : 'turn'}` : status.error.code;
  }, { timeout: 30_000 }).toBe('ready/idle');
}

const listed = async (page: Page, id: string) => value(await invoke(page, 'engine.sessions', undefined)).some((row) => row.appSessionId === id);

test('typing in a New chat starts its engine, a model picked before Send relaunches it, and Send takes the relaunched one; a second chat emptied and closed ends its engine and leaves no file (A1 to A4, D6, D9)', async () => {
  root = realpathSync(mkdtempSync(join(tmpdir(), 'maws-prestart-')));
  const repo = join(root, 'repo');
  const userData = join(root, 'ud');
  mkdirSync(repo);
  mkdirSync(userData);
  const startsFile = join(root, 'starts.jsonl');
  const bin = writeLatencyEngine(join(root, 'latency-engine'), join(root, 'samples.jsonl'), { startsFile });
  const launched = await launchMaws({
    userData,
    syntheticEngineBin: bin,
    defaultRoute: 'direct', // the stub's get_status answers a direct launch's
    env: { MAWS_E2E_ENGINE_BIN: bin, MAWS_E2E_PRESTART: '1' },
    prepare: ({ claudeConfigDir }) => {
      writeFileSync(join(claudeConfigDir, '.claude.json'), `${JSON.stringify({ projects: { [repo]: { hasTrustDialogAccepted: true } } }, null, 2)}\n`);
      writeFileSync(join(claudeConfigDir, 'settings.json'), `${JSON.stringify({ permissions: { defaultMode: 'default' } })}\n`);
    },
  });
  maws = launched;
  const { app, page } = launched;
  // The newest prestart's engine, once it is the scene's `count`th start, in the chat's folder.
  const prestarted = async (count: number) => {
    await expect.poll(() => startedEngines(startsFile).length, { timeout: START_MS, message: `engine start ${count} of the scene` }).toBe(count);
    const engine = startedEngines(startsFile).at(-1)!;
    expect(engine.cwd, 'the prestart runs in the chat’s folder').toBe(repo);
    return engine;
  };

  // 1. typed, a model picked, sent
  const { id } = await newChatTab(page, repo);
  await composer(page).click();
  await page.keyboard.type('Plan the change, then wait.');
  const first = await prestarted(1);
  expect(await listed(page, id), 'the prestarted engine is no session anything lists (D2)').toBe(false);
  // the pick, through the command the model chip calls; its patch asks the prestart again with the new spec
  value(await invoke(page, 'session.intent.patch', { appSessionId: id as never, patch: { model: 'opus' } }));
  const second = await prestarted(2);
  expect(second.args.slice(second.args.indexOf('--model'), second.args.indexOf('--model') + 2), 'the relaunch carries the pick').toEqual(['--model', 'opus']);
  await expect.poll(() => engineRunning(first.pid), { timeout: END_MS, message: 'the first prestart ended with its replacement' }).toBe(false);
  await composer(page).click();
  await page.keyboard.press('Enter');
  await turnPlayed(page, id);
  expect(startedEngines(startsFile), 'Send started no engine of its own').toHaveLength(2);
  expect(adoptedPrestart(userData, id), 'the session’s journal says Send took the relaunched prestart').toBe(true);
  expect(value(await invoke(page, 'session.get', { appSessionId: id as never }))!.engineSessionId, 'the record’s pin is the engine’s').toBe(second.sessionId);
  expect(runningEngines(startsFile).map((e) => e.pid), 'one engine runs: the relaunched one, the session’s').toEqual([second.pid]);

  // 2. another New chat, typed in, emptied and closed
  const { id: blank } = await newChatTab(page, repo);
  await composer(page).click();
  await page.keyboard.type('Never mind.');
  const third = await prestarted(3);
  await page.keyboard.press('Meta+a');
  await page.keyboard.press('Backspace');
  await expect(composer(page), 'the chat is blank').toHaveText('');
  expect(engineRunning(third.pid), 'emptying the box does not end the prestart (D9)').toBe(true);
  // ⌘W, the File menu's Close Tab: a blank chat closes with no confirmation, and its intent's discard forgets the id
  await menu(app, 'tab.close');
  await expect.poll(async () => value(await invoke(page, 'session.intent.list', undefined)).intents.some((i) => i.appSessionId === blank), { message: 'the blank chat’s intent discarded' }).toBe(false);
  await expect.poll(() => engineRunning(third.pid), { timeout: END_MS, message: 'the prestarted engine ends with its chat' }).toBe(false);
  expect(journalFiles(userData, blank), 'no journal or host map written for it').toEqual([]);
  expect(await listed(page, blank)).toBe(false);
  expect(startedEngines(startsFile)).toHaveLength(3);
  expect(runningEngines(startsFile).map((e) => e.pid), 'the first chat’s engine runs on').toEqual([second.pid]);
  expect(launched.consoleErrors()).toEqual([]);
});
