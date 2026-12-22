// Pictures of the attention sidebar and the Projects page over invented work (support/attention-profile.ts), in both
// themes, at the usual size and at 900px wide. On a Mac:
//   scripts/e2e-build.sh plain
//   ATTENTION_OUT=/absolute/empty/folder ATTENTION_SET=dense pnpm exec playwright test -c playwright.attention.config.ts
// ATTENTION_ONLY names scenes to take, comma-separated. The profile, the engine config home and the home are scratch.
import { appendFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addProjects, seedAttentionProfile, type AttentionProfile } from './support/attention-profile';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { clearToasts } from './support/maws-tools';

const OUT = process.env.ATTENTION_OUT ?? '';
const SET = process.env.ATTENTION_SET === 'dense' ? 'dense' : 'mockup';
const ONLY = process.env.ATTENTION_ONLY?.split(',') ?? null;
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';

/** Each scene is drawn once, then photographed at every size and theme. */
const SCENES: Record<string, (page: Page) => Promise<void>> = {
  attention: async () => {},
};

async function resize(maws: MawsLaunch, width: number, height: number) {
  await maws.app.evaluate(({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]!.setContentSize(size.width, size.height), { width, height });
  await maws.page.waitForFunction((want) => Math.abs(window.innerWidth - want) < 2, width);
}
async function photograph(maws: MawsLaunch, scene: string) {
  for (const [size, width, height] of [['wide', 1440, 900], ['narrow', 900, 720]] as const) {
    await resize(maws, width, height);
    for (const theme of ['light', 'dark'] as const) {
      value(await invoke(maws.page, 'settings.set', { theme }));
      await maws.page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
      await maws.page.screenshot({ path: join(OUT, `${SET}-${scene}-${size}-${theme}.png`), scale: 'css', animations: 'disabled' });
    }
  }
  await resize(maws, 1440, 900);
  value(await invoke(maws.page, 'settings.set', { theme: 'light' }));
}

test(`attention: ${SET}`, async () => {
  if (!isAbsolute(OUT)) throw new Error('Use an absolute ATTENTION_OUT');
  mkdirSync(OUT, { recursive: true });
  const root = mkdtempSync('/private/tmp/maws-attention-');
  const home = join(root, 'home');
  mkdirSync(home);
  let profile: AttentionProfile | undefined;
  try {
    const maws = await launchMaws({
      env: { HOME: home, PATH, MAWS_MACHINE_NAME: 'workbench', MAWS_SESSION_SOURCE: 'index', MAWS_HARNESS: '0', MAWS_ENGINE_REPLAY: '1', MAWS_E2E_FOREGROUND: '0' },
      prepare: ({ shellHome, claudeConfigDir }) => {
        for (const file of ['.zshrc', '.bash_profile']) appendFileSync(join(shellHome, file), `export PATH='${PATH}'\n`);
        profile = seedAttentionProfile({ home, config: claudeConfigDir, set: SET });
      },
    });
    try {
      await maws.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setFocusable(false));
      await expect.poll(async () => value(await invoke(maws.page, 'session.list', {})).sessions.length, { timeout: 60_000 }).toBe(profile!.ids.size);
      await addProjects(maws.page, profile!);
      await expect.poll(async () => value(await invoke(maws.page, 'triage.list', undefined)).entries.length, { timeout: 30_000, message: 'the hand-over files are applied' }).toBeGreaterThan(0);
      await clearToasts(maws.page);
      for (const [name, draw] of Object.entries(SCENES)) {
        if (ONLY !== null && !ONLY.includes(name)) continue;
        await draw(maws.page);
        await photograph(maws, name);
      }
    } finally {
      await maws.cleanup();
    }
  } finally {
    profile?.stop();
    rmSync(root, { recursive: true, force: true });
  }
});
