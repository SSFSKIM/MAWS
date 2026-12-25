// Questions asked with the tool before the sheet, on the page (docs/doperpowers/specs/2026-12-25-other-questions-design.md):
// the built daemon finds a terminal session's bridge, a stand-in here, lists what it raised beside the session's sheet,
// and hands it the person's answer.
import { FULL_CAPABILITIES, startFakeBridge, type FakeBridge } from '../../../test/support/fake-bridge';
import { BAR, expect, test } from './fixtures';
import { copyRecord } from './records';
import { startMawsd, type Mawsd } from './rig';

const SHEET = '5eed0000-0000-4000-8000-0000000000c1';
const ALONE = '5eed0000-0000-4000-8000-0000000000c2';
const option = (label: string, description?: string, preview?: string) => ({ label, description, preview });

async function seeded(): Promise<{ mawsd: Mawsd; bridges: Record<string, FakeBridge>; end(): Promise<void> }> {
  const mawsd = await startMawsd({ sessions: [{ session: SHEET, title: 'Winter timetable import', held: true }, { session: ALONE, title: 'Fare table cleanup', held: true }] });
  copyRecord(mawsd.home, 'references', SHEET);
  const bridges: Record<string, FakeBridge> = {};
  const capabilities = { ...FULL_CAPABILITIES, controls: { ...FULL_CAPABILITIES.controls, 'decide.dismiss': { available: true } } };
  for (const session of [SHEET, ALONE]) {
    const bridge = await startFakeBridge({ home: mawsd.home, session, capabilities });
    // the session takes an answer and says so, as a real one does a moment after the bridge's 200
    bridge.answer('decision', () => {
      const [request] = bridge.requestReads.slice(-1);
      setTimeout(() => bridge.settle(request!, 'web', 'answered'), 50);
      return { status: 200, body: { accepted: true } };
    });
    bridges[session] = bridge;
  }
  bridges[ALONE]!.raise({
    request: 'toolu_scope', tool: 'mcp__sminos__AskUserQuestion', async: true,
    input: { questions: [
      { question: 'Which fares should the cleanup cover?', header: 'Scope', multiSelect: true, options: [option('Zone fares', 'The 14 zones, about 200 rows.'), option('Season tickets', 'Only the winter ones.'), option('Group fares')] },
      { question: 'What should happen to rows with no end date?', header: 'Open rows', multiSelect: false, options: [option('Keep them (Recommended)', 'They stay valid until someone ends them.'), option('End them today')] },
    ] },
  });
  bridges[SHEET]!.raise({
    request: 'toolu_layout', tool: 'AskUserQuestion',
    input: { questions: [{ question: 'Which layout should the printed table have?', header: 'Layout', multiSelect: false, options: [option('By hour', undefined, '```\n06 | 04 24 44\n07 | 04 24 44\n```'), option('By route', undefined, '```\nR1 | 06:04 06:24\nR2 | 06:10 06:40\n```')] }] },
  });
  return { mawsd, bridges, end: async () => {
    for (const bridge of Object.values(bridges)) await bridge.close();
    await mawsd.dispose();
  } };
}

test('lists a session’s questions its sheet does not hold, marked, and hands their answers to the session', async ({ page }) => {
  test.setTimeout(150_000);
  const { mawsd, bridges, end } = await seeded();
  try {
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`${mawsd.url}/`);
    await mawsd.pair(page);
    const running = page.getByRole('list', { name: 'Running' });
    const alone = running.locator(`[data-sheet-session="${ALONE}"]`);
    await expect(alone).toContainText('2 questions', { timeout: 40_000 });
    await expect(running.locator(`[data-sheet-session="${SHEET}"]`)).toContainText('3 questions'); // its sheet's two and this one
    await expect(page).toHaveTitle('(5) Sheet');

    await alone.getByRole('link').click();
    const card = page.locator('[data-ask]');
    await expect(card.getByText('Not a sheet question')).toBeVisible();
    await expect(card.getByText('The session is waiting for this answer.')).toHaveCount(0);
    const send = card.getByRole('button', { name: 'Send answer' });
    await expect(send).toBeDisabled();
    await card.getByRole('checkbox', { name: 'Season tickets' }).click();
    await card.getByRole('checkbox', { name: 'Zone fares' }).click();
    await card.getByLabel('Your answer to Open rows').fill('End the ones older than 2020.');
    // what was written is there again after a look at another place
    await page.getByRole(BAR).getByRole('link', { name: 'All sessions' }).click();
    await alone.getByRole('link').click();
    await expect(card.getByLabel('Your answer to Open rows')).toHaveValue('End the ones older than 2020.');
    await send.click();
    await expect(card.getByText('Sent to the session.')).toBeVisible();
    await expect(page.getByRole(BAR)).toContainText('Fare table cleanup');
    await expect(card.getByText('Zone fares, Season tickets')).toBeVisible();
    expect(bridges[ALONE]!.decisions).toMatchObject([{ request: 'toolu_scope', body: { behavior: 'allow', by: 'maws', updatedInput: { answers: { 'Which fares should the cleanup cover?': 'Zone fares, Season tickets', 'What should happen to rows with no end date?': 'End the ones older than 2020.' } } } }]);
    await page.getByRole(BAR).getByRole('link', { name: 'All sessions' }).click();
    await expect(alone).toHaveCount(0);

    await running.locator(`[data-sheet-session="${SHEET}"]`).getByRole('link').click();
    await expect(card.getByText('The session is waiting for this answer.')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Dismiss' })).toHaveCount(0);
    await expect(page.locator('[data-sheet-question]')).toHaveCount(2); // the sheet's own, under it
    await card.getByRole('radio', { name: 'By hour' }).click();
    await expect(card).toContainText('06 | 04 24 44');
  } finally {
    await end();
  }
});

test('lets one answered in the terminal go, says so of an answer half written, and dismisses one', async ({ page }) => {
  test.setTimeout(150_000);
  const { mawsd, bridges, end } = await seeded();
  try {
    await page.goto(`${mawsd.url}/s/${ALONE}`);
    await mawsd.pair(page);
    const card = page.locator('[data-ask]');
    await expect(card).toHaveCount(1, { timeout: 40_000 });
    await card.getByRole('checkbox', { name: 'Zone fares' }).click();
    bridges[ALONE]!.settle('toolu_scope', 'terminal', 'answered');
    await expect(card).toContainText('This question is no longer waiting in its session. Your answer was not sent.');

    bridges[ALONE]!.raise({ request: 'toolu_name', tool: 'mcp__sminos__AskUserQuestion', async: true, input: { questions: [{ question: 'What should <b>the report</b> be called?', header: 'Name', multiSelect: false, options: [option('Fares'), option('Zones')] }] } });
    const named = card.filter({ hasText: 'What should <b>the report</b> be called?' });
    await expect(named.locator('b')).toHaveCount(0); // an agent's words are text
    await named.getByRole('button', { name: 'Dismiss' }).click();
    await expect(named).toContainText('Dismissed');
    expect(bridges[ALONE]!.decisions.at(-1)).toMatchObject({ request: 'toolu_name', body: { behavior: 'dismiss' } });
  } finally {
    await end();
  }
});
