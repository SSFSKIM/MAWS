// E9's push-to-talk dictation end to end (E9 execution document, M5 and Acceptance items 2 and 4). No case ever opens
// the microphone or raises a consent dialog:
// - The scripted case launches with MAWS_E2E_VOICE set, so main chooses the scripted recognizer (Design §3), and
//   scripts its next answer on main's `process.env` before the hold, reading what main asked from the stub's log
//   (`globalThis.__mawsVoiceScript`). It drives the `#composer` harness page (C7's, with the app's DictationKeys
//   mounted) over an unstarted session and the page's stub of C10's intent, so an unstarted composer is shown to take
//   dictation. `pnpm e2e:voice` builds the harness and runs this file; under a plain build that case skips. Where the words
//   land, ⌥ let go first and Enter while finishing are the unit suites' (composer/editor/dictation.test.tsx,
//   keymap/key-dispatch.test.tsx).
// - The packaged case runs only against `MAWS_E2E_EXECUTABLE` and launches without MAWS_E2E_VOICE, so main runs the
//   bundled helper probe-only: `voice.status` is answered by the real helper and `voice.start` is refused.
// `composer.dictate` is unbound by default (M6), so the hold case binds it to ⌥Space first through the app's own
// `settings.set`, as Settings › Keyboard would. The hold is ⌥Space as Playwright presses it: Alt down, Space down (a
// second Space down carries `repeat`), Space up, Alt up. Interim text is the editor's `.text-fg-muted` span; settled text
// is the editor's text. With MAWS_E9_SHOTS naming a directory the hold case leaves dictation-listening.png there.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test as base, type ElectronApplication, type Page } from '@playwright/test';
import type { CardsHarnessApi, HarnessIntent, HarnessPane } from '../src/renderer/src/harness/composer/api';
import { invoke, value } from './support/c7-replay';
import { launchMaws, REPO_ROOT, type MawsLaunch } from './support/launch';

const PACKAGED = Boolean(process.env.MAWS_E2E_EXECUTABLE);
// A packaged app is built without the harness (`pnpm build:app`), whatever `out/` holds now.
const HARNESS_BUILT = !PACKAGED && existsSync(join(REPO_ROOT, 'out/renderer/harness.html'));
const SHOTS = process.env.MAWS_E9_SHOTS ? resolve(REPO_ROOT, process.env.MAWS_E9_SHOTS) : null;

// The scripted recognizer's script (src/main/voice/scripted-backend.ts); every field optional.
interface VoiceScript {
  permission?: { microphone: string; speech: string };
  startedDelayMs?: number;
  partials?: string[];
  partialDelayMs?: number;
  final?: string;
  lateAfterFinal?: boolean;
  error?: { code: string; message: string } | null;
  helper?: 'ready' | 'missing';
}
interface VoiceLog {
  starts: { captureId: string; locale: string | null }[];
  stops: string[];
  cancels: string[];
  privacyPanes: string[];
}

const backendOf = (app: ElectronApplication) => app.evaluate(() => (globalThis as { __mawsVoiceBackend?: string }).__mawsVoiceBackend ?? null);

async function launchScripted(env: Record<string, string>): Promise<MawsLaunch> {
  const maws = await launchMaws({ env: { MAWS_E2E_VOICE: '{}', ...env } });
  try {
    expect(await backendOf(maws.app), 'the backend is chosen at startup from MAWS_E2E_VOICE').toBe('scripted');
  } catch (error) {
    await maws.cleanup();
    throw error;
  }
  return maws;
}

const test = base.extend<{ voice: MawsLaunch; packagedVoice: MawsLaunch }>({
  // The `#composer` harness page over the scripted recognizer.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  voice: async ({}, use, testInfo) => {
    testInfo.skip(!HARNESS_BUILT, 'the composer page needs a harness build (pnpm e2e:voice)');
    const maws = await launchScripted({ MAWS_HARNESS: '1' });
    try {
      await use(maws);
    } finally {
      await maws.cleanup();
    }
  },
  // The packaged app without a script: the bundled helper, probe-only. The launcher copies the runner's environment,
  // so a MAWS_E2E_VOICE the runner's shell carries is taken out of it for the launch.
  // eslint-disable-next-line no-empty-pattern -- Playwright requires the fixtures argument to be destructured
  packagedVoice: async ({}, use, testInfo) => {
    testInfo.skip(!PACKAGED, 'the probe-only case runs against the packaged app (MAWS_E2E_EXECUTABLE)');
    const inherited = process.env.MAWS_E2E_VOICE;
    delete process.env.MAWS_E2E_VOICE;
    let maws: MawsLaunch;
    try {
      maws = await launchMaws();
    } finally {
      if (inherited !== undefined) process.env.MAWS_E2E_VOICE = inherited;
    }
    try {
      await use(maws);
    } finally {
      await maws.cleanup();
    }
  },
});

let scratch: string;
test.beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'maws-e9-voice-')));
  if (SHOTS) mkdirSync(SHOTS, { recursive: true });
});
test.afterAll(() => rmSync(scratch, { recursive: true, force: true }));

// ---- the harness page and the stub's log -------------------------------------------------------------------------

type CardsWindow = Window & { __maws_cards: CardsHarnessApi };

const cards = <K extends keyof CardsHarnessApi>(page: Page, name: K, ...args: Parameters<CardsHarnessApi[K]>) =>
  page.evaluate(([n, a]) => ((window as unknown as CardsWindow).__maws_cards[n] as (...x: unknown[]) => unknown)(...(a as unknown[])), [name, args] as const) as Promise<ReturnType<CardsHarnessApi[K]>>;
const pane = (page: Page, index: 0 | 1) => page.getByRole('region', { name: `pane ${index}` });
const messageIn = (page: Page, index: 0 | 1) => pane(page, index).getByRole('textbox', { name: 'Message', exact: true });
const interimIn = (page: Page, index: 0 | 1) => messageIn(page, index).locator('.text-fg-muted');
const statusIn = (page: Page, index: 0 | 1) => pane(page, index).getByRole('status', { name: 'Dictation' });

const script = (app: ElectronApplication, next: VoiceScript) => app.evaluate((_electron, json) => void (process.env.MAWS_E2E_VOICE = json), JSON.stringify(next));
const voiceLog = (app: ElectronApplication) => app.evaluate(() => (globalThis as unknown as { __mawsVoiceScript: VoiceLog }).__mawsVoiceScript);

function intentAt(path: string): HarnessIntent {
  return { location: { kind: 'directory', path }, additionalDirectories: [], model: null, effort: null, permissionMode: null, message: null, draft: null };
}

// Binds the dictation hold to ⌥Space through the app's settings, and waits until the page's settings store has it (the
// toolbar microphone's tooltip names the chord; the word cut, C32: so does its description, "hold ⌥Space").
async function bindDictate(page: Page): Promise<void> {
  const result = await page.evaluate(() => window.maws.invoke('settings.set', { keymap: { 'composer.dictate': 'Alt+Space' } }));
  expect(result.ok, JSON.stringify(result)).toBe(true);
  await expect(pane(page, 0).getByRole('button', { name: 'Dictate' })).toHaveAccessibleDescription('hold ⌥Space');
}

// The `#composer` page with unstarted sessions' composers (C10's intent stubbed), the dictation hold bound, focus in the
// first one's editor.
async function showComposers(page: Page, ids: [string] | [string, string]): Promise<void> {
  await page.evaluate(() => void (location.hash = 'composer'));
  await page.waitForFunction(() => (window as unknown as Partial<CardsWindow>).__maws_cards !== undefined);
  for (const id of ids) await cards(page, 'intent', id, intentAt(scratch));
  const panes: [HarnessPane, HarnessPane] = [{ composer: ids[0] }, ids[1] === undefined ? null : { composer: ids[1] }];
  await cards(page, 'show', panes);
  await expect(messageIn(page, 0)).toBeVisible();
  await bindDictate(page);
  await messageIn(page, 0).click();
}

const holdDown = async (page: Page) => {
  await page.keyboard.down('Alt');
  await page.keyboard.down('Space');
};
const holdUp = async (page: Page) => {
  await page.keyboard.up('Space');
  await page.keyboard.up('Alt');
};
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name) });
};

// ---- the scripted recognizer over the composer ----------------------------------------------------------------------

test('a hold shows Listening…, draws the partials greyed in place, settles the final on release, and ⌘Z removes it whole', async ({ voice }) => {
  const { page, app } = voice;
  await showComposers(page, ['e9-hold']);
  await script(app, { partials: ['hello', 'hello world'], partialDelayMs: 600, final: 'Hello world.' });

  await holdDown(page);
  await page.keyboard.down('Space'); // the key's repeat: still one capture
  await expect(statusIn(page, 0)).toHaveText('Listening…'); // the word cut (C33): for a screen reader; drawn, the pulsing dot
  await expect(statusIn(page, 0).locator('[data-dictation-dot="listening"]')).toBeVisible();
  await expect(interimIn(page, 0)).toHaveText('hello');
  await expect(interimIn(page, 0)).toHaveText('hello world');
  await expect(interimIn(page, 0)).toHaveCount(1);
  await expect(messageIn(page, 0)).toHaveText('hello world'); // replaced, not appended; no space typed by the hold
  expect(await cards(page, 'dictation')).toEqual({ phase: 'listening', appSessionId: 'e9-hold' });
  await shot(page, 'dictation-listening.png');
  await holdUp(page);

  await expect(messageIn(page, 0)).toHaveText('Hello world.');
  await expect(interimIn(page, 0)).toHaveCount(0);
  await expect(statusIn(page, 0)).toHaveCount(0);
  expect(await cards(page, 'dictation')).toBeNull();
  const log = await voiceLog(app);
  expect(log.starts).toHaveLength(1);
  expect(log.stops).toEqual([log.starts[0]!.captureId]);
  expect(log.cancels).toEqual([]);

  await page.keyboard.press('Meta+z');
  await expect(messageIn(page, 0)).toHaveText('');
  await page.keyboard.press('Meta+z'); // nothing of the dictation is left to undo, no partial comes back
  await expect(messageIn(page, 0)).toHaveText('');
  expect(voice.consoleErrors()).toEqual([]);
});

// ---- the packaged app: the bundled helper, probe-only ----------------------------------------------------------------

test('packaged: the bundled helper answers voice.status from Contents/Resources and voice.start is refused under the harness', async ({ packagedVoice }) => {
  const { page, app } = packagedVoice;
  expect(packagedVoice.packaged).toBe(true);
  expect(await backendOf(app)).toBe('helper-probe-only');

  const status = value(await invoke(page, 'voice.status', { locale: null }));
  expect(status.backend).toBe('helper');
  expect(status.helper.state, JSON.stringify(status.helper)).toBe('ready');
  expect(status.helper.path).toMatch(/\/MAWS\.app\/Contents\/Resources\/voice-helper\/maws-voice-helper$/);
  // The probe reads this Mac's states for MAWS without asking; which they are is the owner's, so only their shape.
  const states = ['notDetermined', 'authorized', 'denied', 'restricted'];
  expect(states).toContain(status.permission?.microphone);
  expect(states).toContain(status.permission?.speech);
  expect(status.locales.length).toBeGreaterThan(0);
  expect(status.systemLocale).toMatch(/^[a-z]{2,3}(-[A-Za-z0-9]+)*$/);
  expect(typeof status.supportsOnDevice).toBe('boolean');

  expect(value(await invoke(page, 'voice.start', { captureId: randomUUID(), locale: null }))).toEqual({ accepted: false, reason: 'e2e_refused', path: null });
  expect(packagedVoice.consoleErrors()).toEqual([]);
});
