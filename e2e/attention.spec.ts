// The attention sidebar over transcripts, the registry of live terminals and a terminal's hand-over files, as the engine
// leaves them (support/attention-profile.ts), never over seeded answers
// (docs/doperpowers/specs/2026-12-22-attention-sidebar-design.md, "Acceptance & Verification"): who needs the person, by
// their transcripts; the same counts in the sidebar, on the Projects page and in a project's list; what a message read,
// moved or snoozed becomes; what a terminal did, and what failed, while MAWS was closed; and that a mark which turns has
// the page draw nothing.
import { randomUUID } from 'node:crypto';
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { addProjects, seedAttentionProfile, type AttentionProfile, type SeedSession } from './support/attention-profile';
import { invoke, value } from './support/c7-replay';
import { launchMaws, type MawsLaunch } from './support/launch';
import { composer } from './support/prestart';
import { listHeading, showView, sidebarOf } from './support/sidebar';

const MIN = 60_000;
const HOUR = 60 * MIN;
const PATH = '/usr/bin:/bin:/usr/sbin:/sbin';
type List = Parameters<typeof listHeading>[1];

const SESSIONS: SeedSession[] = [
  { project: 'orchard', title: 'asks-first', standing: 'asks', ago: 4 * MIN, says: 'permission prompt' },
  { project: 'orchard', title: 'wrote-to-you', standing: 'wrote', ago: 20 * MIN, says: 'Ready to try.' },
  { project: 'orchard', title: 'wrote-again', standing: 'wrote', ago: 30 * MIN, says: 'And this one.' },
  { project: 'orchard', title: 'peers-only', standing: 'silent', ago: 10 * MIN, says: 'Noted.' },
  { project: 'orchard', title: 'long-ago', standing: 'open', ago: 5 * 24 * HOUR },
  { project: 'orchard', title: 'by-a-program', standing: 'script', ago: 12 * MIN, says: 'Looks fine.' },
  { project: 'harbour', title: 'stopped-on-error', standing: 'failed', ago: 2 * HOUR },
  { project: 'harbour', title: 'will-fail-later', standing: 'open', ago: 3 * HOUR },
  { project: 'harbour', title: 'done-in-terminal', standing: 'answered', ago: 90 * MIN },
  { project: 'harbour', title: 'put-off-in-terminal', standing: 'answered', ago: 80 * MIN },
];

interface Scene { userData: string; config: string; profile: AttentionProfile; launch(): Promise<MawsLaunch>; end(): void }
function scene(sessions = SESSIONS): Scene {
  const root = mkdtempSync(join(tmpdir(), 'maws-attention-e2e-'));
  const [home, userData, config] = ['home', 'profile', 'claude'].map((name) => join(root, name)) as [string, string, string];
  for (const folder of [home, userData, config]) mkdirSync(folder);
  const profile = seedAttentionProfile({ home, config, sessions });
  return {
    userData, config, profile,
    launch: () => launchMaws({ userData, env: { HOME: home, PATH, CLAUDE_CONFIG_DIR: config, MAWS_HARNESS: '0', MAWS_SESSION_SOURCE: 'index', MAWS_ENGINE_REPLAY: '1' } }),
    end: () => {
      profile.stop();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

const row = (page: Page, title: string) => page.getByTestId('sidebar-tree').getByRole('treeitem', { name: title, exact: true });
const placed = (page: Page, title: string) =>
  expect.poll(async () => ((await row(page, title).count()) === 0 ? null : row(page, title).getAttribute('data-place')), { message: `${title}'s list`, timeout: 20_000 });
async function open(page: Page, ...lists: List[]) {
  for (const list of lists) if ((await listHeading(page, list).getAttribute('aria-expanded')) !== 'true') await listHeading(page, list).click();
}
const countIn = async (page: Page, list: List) => Number(/, (\d+)/.exec((await listHeading(page, list).getAttribute('aria-label'))!)![1]);
async function ready(page: Page, profile: AttentionProfile) {
  await expect.poll(async () => value(await invoke(page, 'session.list', {})).sessions.length, { timeout: 60_000, message: 'the seeded sessions are indexed' }).toBe(profile.ids.size);
  await showView(page, 'Attention');
}
const idOf = async (page: Page, { profile }: Scene, title: string) =>
  value(await invoke(page, 'session.list', {})).sessions.find(({ engineSessionId }) => engineSessionId === profile.ids.get(title))!.appId;
const acts = (config: string) => readdirSync(join(config, 'maws', 'triage')).filter((name) => name.endsWith('.json'));

test('who needs the person, from the transcripts, and the same counts on every surface', async () => {
  test.setTimeout(180_000);
  const s = scene();
  try {
    const maws = await s.launch();
    try {
      const { page } = maws;
      await ready(page, s.profile);
      await addProjects(page, s.profile);

      for (const title of ['asks-first', 'wrote-to-you', 'wrote-again', 'stopped-on-error', 'done-in-terminal', 'put-off-in-terminal']) await placed(page, title).toBe('attention');
      await expect.poll(() => countIn(page, 'Needs attention')).toBe(6);
      await open(page, 'Working', 'Snoozed');
      await placed(page, 'peers-only').toBe('working');
      await placed(page, 'will-fail-later').toBe('working');
      await page.getByTestId('sidebar-tree').locator('[data-tree-id="list:quiet"]').click();
      await placed(page, 'long-ago').toBe('snoozed');
      await expect(row(page, 'by-a-program'), 'a program’s session is in its project’s list alone').toHaveCount(0);

      // Grid and block: orchard asks once and wrote twice; two work, the program's among them
      await page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name: 'Projects', exact: true }).click();
      const orchard = page.getByRole('button', { name: /^orchard,/ });
      await expect(orchard).toHaveAccessibleName(/3 need you/);
      await expect(page.getByRole('button', { name: /^harbour,/ })).toHaveAccessibleName(/3 need you/);
      await orchard.click();
      const list = page.locator('[data-block]');
      await expect(list).toHaveCount(1);
      await expect(list.getByRole('grid', { name: 'Needs attention' }).getByRole('row')).toHaveCount(3);
      const still = list.getByRole('button', { name: /^Show \d+ not running$/ });
      if ((await still.count()) > 0) await still.click();
      await expect(list.getByRole('grid', { name: 'Working' }).getByRole('row')).toHaveCount(2);

      // A start that needs an answer opens its chat, which asks it and holds the words (no folder here is trusted yet)
      await page.getByRole('textbox', { name: 'Start a session in orchard' }).fill('Tidy the shed');
      await page.keyboard.press('Enter');
      const card = page.getByRole('group', { name: 'Trust this folder?' });
      await expect(card).toBeVisible({ timeout: 20_000 });
      await card.getByRole('button', { name: 'Cancel', exact: true }).click();
      await expect(composer(page)).toHaveText('Tidy the shed');
      await page.getByRole('navigation', { name: 'App destinations' }).getByRole('button', { name: 'Projects', exact: true }).click();
      await orchard.click();

      // Looking at a session's status reads nothing; opening it does, and it moves once another is shown
      await list.getByRole('grid', { name: 'Needs attention' }).getByRole('row', { name: /wrote-to-you/ }).click();
      await expect(page.locator('[data-fleet-status] [data-unread]')).toContainText('Ready to try.');
      await page.getByRole('button', { name: 'Toggle sidebar', exact: true }).click(); // the page had folded it
      await placed(page, 'wrote-to-you').toBe('attention');
      await row(page, 'wrote-to-you').click();
      await expect(page.locator('[data-block]')).toHaveCount(0);
      await placed(page, 'wrote-to-you').toBe('attention');
      await row(page, 'asks-first').click();
      await page.mouse.move(700, 400);
      await placed(page, 'wrote-to-you').toBe('working');
      await placed(page, 'asks-first').toBe('attention');

      // A row's own acts stay under the pointer while its card is open
      const pointed = row(page, 'wrote-again');
      await pointed.hover();
      await expect(page.getByRole('dialog', { name: 'wrote-again' })).toBeVisible();
      for (const act of [/^Snooze/, /^Complete/]) await expect(pointed.getByRole('button', { name: act })).toBeVisible();
      await page.mouse.move(700, 400);

      // Moved to Working unread, it stays there; what waits for an answer is refused, and says why
      await row(page, 'wrote-again').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Move to Working', exact: true }).click();
      await page.mouse.move(700, 400);
      await placed(page, 'wrote-again').toBe('working');
      await expect.poll(() => countIn(page, 'Needs attention')).toBe(4);

      // An undo after another window's newer act changes nothing, and says so
      const id = await idOf(page, s, 'wrote-again');
      const covers = { waits: [], addressedAt: null, errorAt: null };
      value(await invoke(page, 'triage.act', { session: id, state: 'completed', until: null, covers }));
      await page.getByRole('button', { name: /^Undo/ }).last().click();
      await expect(page.getByText(/wrote-again.*has changed since, so nothing was undone/).first()).toBeVisible();
      await open(page, 'Completed');
      await placed(page, 'wrote-again').toBe('completed');

      // A snooze whose time comes brings it back, read or not
      value(await invoke(page, 'triage.act', { session: await idOf(page, s, 'wrote-to-you'), state: 'snoozed', until: new Date(Date.now() + 6_000).toISOString(), covers }));
      await placed(page, 'wrote-to-you').toBe('snoozed');
      await placed(page, 'wrote-to-you').toBe('attention');
      expect(maws.consoleErrors(), 'the console stays free of errors').toEqual([]);
    } finally {
      await maws.cleanup();
    }
  } finally {
    s.end();
  }
});

test('what a terminal did, and what failed, while MAWS was closed', async () => {
  test.setTimeout(180_000);
  const s = scene();
  try {
    const first = await s.launch();
    try {
      const { page } = first;
      await ready(page, s.profile);
      const covers = { waits: [], addressedAt: null, errorAt: null };
      value(await invoke(page, 'triage.act', { session: await idOf(page, s, 'will-fail-later'), state: 'snoozed', until: null, covers }));
      value(await invoke(page, 'triage.act', { session: await idOf(page, s, 'peers-only'), state: 'snoozed', until: new Date(Date.now() + 8_000).toISOString(), covers }));
      await placed(page, 'done-in-terminal').toBe('attention');
    } finally {
      await first.cleanup();
    }

    // As the mod writes them (mods/maws-triage), one with a time of its own making far ahead
    const hand = (title: string, act: 'complete' | 'snooze', until: number | null, at: number) =>
      writeFileSync(join(s.config, 'maws', 'triage', `${randomUUID()}.json`), JSON.stringify({ v: 1, sessionId: s.profile.ids.get(title), act, until: until === null ? null : new Date(until).toISOString(), at: new Date(at).toISOString() }));
    hand('done-in-terminal', 'complete', null, Date.now() + 48 * HOUR);
    hand('put-off-in-terminal', 'snooze', Date.now() + 2 * HOUR, Date.now());
    // The snoozed terminal session fails, in no tab
    const failing = s.profile.ids.get('will-fail-later')!;
    const folder = readdirSync(join(s.config, 'projects')).map((name) => join(s.config, 'projects', name)).find((path) => readdirSync(path).includes(`${failing}.jsonl`))!;
    const at = () => new Date().toISOString();
    const base = { isSidechain: false, sessionId: failing, cwd: s.profile.directories.find((path) => path.endsWith('harbour')), version: '2.1.337', entrypoint: 'cli' };
    const [asked, failed] = [randomUUID(), randomUUID()];
    appendFileSync(join(folder, `${failing}.jsonl`), [
      { ...base, parentUuid: null, uuid: asked, timestamp: at(), type: 'user', isMeta: true, origin: { kind: 'peer', from: 'scout' }, message: { role: 'user', content: '<agent-message from="scout">Go on.</agent-message>' } },
      { ...base, parentUuid: asked, uuid: failed, timestamp: at(), type: 'assistant', isApiErrorMessage: true, error: 'server_error', message: { id: 'msg_failed', type: 'message', role: 'assistant', model: 'claude-opus-5-5', content: [{ type: 'text', text: 'API Error: 529 Overloaded' }], stop_reason: 'stop_sequence' } },
    ].map((entry) => `${JSON.stringify(entry)}\n`).join(''));
    expect(statSync(join(folder, `${failing}.jsonl`)).size).toBeGreaterThan(0);

    const second = await s.launch();
    try {
      const { page } = second;
      await ready(page, s.profile);
      await open(page, 'Snoozed', 'Completed');
      await placed(page, 'done-in-terminal').toBe('completed');
      await placed(page, 'put-off-in-terminal').toBe('snoozed');
      await placed(page, 'will-fail-later').toBe('attention');
      await placed(page, 'peers-only').toBe('attention'); // its time came while MAWS was closed
      await expect.poll(() => acts(s.config), { message: 'each act is applied once and its file removed' }).toEqual([]);

      // The time the terminal made up does not outlast what the person does now
      const done = row(page, 'done-in-terminal');
      await done.focus();
      await done.click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'Reopen', exact: true }).click();
      await sidebarOf(page).getByTestId('sidebar-tree').evaluate((tree) => tree.scrollTo(0, 0));
      await page.mouse.move(700, 400);
      await placed(page, 'done-in-terminal').toBe('attention');
      expect(second.consoleErrors(), 'the relaunched console stays free of errors').toEqual([]);
    } finally {
      await second.cleanup();
    }
  } finally {
    s.end();
  }
});

// Counted in the page, not timed: a mark that Chromium cannot turn on its compositor has the page's styles read and its
// layers made again at every frame of the display, for as long as any session runs
test('a session that runs turns its mark without the page drawing', async () => {
  test.setTimeout(120_000);
  const s = scene([...SESSIONS, { project: 'orchard', title: 'runs-on', standing: 'runs', ago: MIN }]);
  try {
    const maws = await s.launch();
    try {
      const { page } = maws;
      await ready(page, s.profile);
      await open(page, 'Working');
      const mark = row(page, 'runs-on').getByRole('img', { name: 'Running', exact: true });
      await expect(mark).toBeVisible();
      await page.mouse.move(700, 400);
      const turned = () => mark.evaluate((node) => Number(node.getAnimations({ subtree: true })[0]?.currentTime));
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');
      const styles = async () => (await cdp.send('Performance.getMetrics')).metrics.find(({ name }) => name === 'RecalcStyleCount')!.value;
      await expect.poll(async () => {
        const [from, before] = [await turned(), await styles()];
        await expect.poll(turned).toBeGreaterThan(from + 1_000);
        return (await styles()) - before;
      }, { timeout: 60_000, message: 'how often the page read its styles while the mark turned once' }).toBeLessThan(10);
    } finally {
      await maws.cleanup();
    }
  } finally {
    s.end();
  }
});
